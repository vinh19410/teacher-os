import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import { Hono } from "hono";
import type { Db } from "../app";
import { admitStaff } from "../lib/access/write-admission";
import { buildTeacherMcpServer } from "../lib/mcp/server";
import {
	type McpPrincipal,
	verifyMcpBearerToken,
} from "../lib/mcp/token-service";
import type { MediaStore } from "../lib/media-store";
import type { VocabAudioGenerator } from "../lib/vocab/audio-generator";

const MAX_MCP_BODY_BYTES = 512 * 1024;
const NO_STORE = { "cache-control": "no-store" };
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

export function buildMcpNoStoreResponse(response: Response): Response {
	const headers = new Headers(response.headers);
	const existingCacheControl = headers.get("cache-control") ?? "";
	const hasNoTransform = /\bno-transform\b/i.test(existingCacheControl);
	headers.set(
		"cache-control",
		hasNoTransform ? "no-store, no-transform" : "no-store",
	);
	const isNullBody = NULL_BODY_STATUSES.has(response.status);
	if (isNullBody) {
		void response.body?.cancel().catch(() => {});
	}
	return new Response(isNullBody ? null : response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

function parseBearerToken(headerValue: string | undefined): string | null {
	if (!headerValue) return null;
	const match = /^Bearer\s+(\S+)$/i.exec(headerValue.trim());
	return match?.[1] ?? null;
}

function normalizeOrigins(corsOrigin: string | string[]): string[] {
	const raw = Array.isArray(corsOrigin) ? corsOrigin : [corsOrigin];
	return raw.map((origin) => origin.trim().toLowerCase()).filter(Boolean);
}

/**
 * Remote Streamable HTTP MCP endpoint (`/mcp` and `/mcp/`), mounted outside `/api/*` so
 * cookie-based `bootstrapMiddleware` never runs. Enforces strict Origin checks
 * when an `Origin` header is sent (DNS-rebinding defense) and authenticates
 * every request via SHA-256-hashed teacher Personal Access Tokens.
 */
export function mcpRoutes(deps: {
	getDb(): Db;
	corsOrigin: string | string[];
	teacherEmails?: string[];
	assumeEmailVerified?: boolean;
	appOrigin?: string;
	mailer?: Mailer;
	studentOrigin?: string;
	getMediaStore?(): MediaStore | undefined;
	getVocabAudioGenerator?(): VocabAudioGenerator | undefined;
	notificationRetryDelaysMs?: number[];
	notificationSendIntervalMs?: number;
	runInBackground?: (promise: Promise<unknown>) => void;
	now?: () => Date;
}) {
	const router = new Hono();
	const allowedOrigins = normalizeOrigins(deps.corsOrigin);

	const handler = createMcpHandler(
		({ authInfo }) => {
			const principal = authInfo?.extra?.principal as McpPrincipal | undefined;
			if (!principal) {
				throw new Error("missing verified MCP principal");
			}
			return buildTeacherMcpServer(principal, {
				getDb: deps.getDb,
				appOrigin: deps.appOrigin,
				now: deps.now,
				studentOrigin: deps.studentOrigin,
				getMediaStore: deps.getMediaStore,
				getVocabAudioGenerator: deps.getVocabAudioGenerator,
				runInBackground: deps.runInBackground,
				notificationRetryDelaysMs: deps.notificationRetryDelaysMs,
				notificationSendIntervalMs: deps.notificationSendIntervalMs,
				// Giữ getter lười để các tool đọc và kiểm tra lỗi không kích hoạt getMailer().
				get mailer() {
					return deps.mailer;
				},
			});
		},
		{
			legacy: "stateless",
			maxRequestBodySize: MAX_MCP_BODY_BYTES,
		},
	);

	router.all("/", async (c) => {
		const origin = c.req.header("Origin");
		if (origin !== undefined) {
			const normalizedOrigin = origin.trim().toLowerCase();
			if (!normalizedOrigin || !allowedOrigins.includes(normalizedOrigin)) {
				return c.json({ error: "origin not allowed" }, 403, NO_STORE);
			}
		}

		const contentLength = Number(c.req.header("Content-Length") ?? "0");
		if (Number.isFinite(contentLength) && contentLength > MAX_MCP_BODY_BYTES) {
			return c.json({ error: "request body too large" }, 413, NO_STORE);
		}

		const rawToken = parseBearerToken(c.req.header("Authorization"));
		if (!rawToken) {
			c.header("WWW-Authenticate", 'Bearer realm="teacher-os-mcp"');
			return c.json({ error: "unauthorized" }, 401, NO_STORE);
		}

		const authResult = await verifyMcpBearerToken(deps.getDb(), rawToken, {
			teacherEmails: deps.teacherEmails,
			assumeEmailVerified: deps.assumeEmailVerified,
			now: deps.now,
			runInBackground: deps.runInBackground,
		});
		if (!authResult.ok) {
			if (authResult.status === 401) {
				c.header("WWW-Authenticate", 'Bearer realm="teacher-os-mcp"');
			}
			return c.json({ error: authResult.error }, authResult.status, NO_STORE);
		}

		admitStaff(authResult.principal);
		const response = await handler.fetch(c.req.raw, {
			authInfo: {
				token: rawToken,
				clientId: authResult.principal.userId,
				scopes: ["assignments:write", "vocab:write", "classes:assign"],
				...(authResult.principal.expiresAtSeconds !== undefined
					? { expiresAt: authResult.principal.expiresAtSeconds }
					: {}),
				extra: { principal: authResult.principal },
			},
		});
		return buildMcpNoStoreResponse(response);
	});

	return router;
}
