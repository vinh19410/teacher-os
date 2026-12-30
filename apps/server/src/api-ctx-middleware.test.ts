import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	ACCOUNT_ERROR_CODES,
	STUDENT_ERROR_CODES,
} from "@teacher-os/api/contracts";
import { createAuth } from "@teacher-os/auth";
import { createLogMailer } from "@teacher-os/auth/mail/mailer";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { afterEach, describe, expect, test, vi } from "vitest";
import { buildApp, type Db } from "./app";
import {
	API_CTX_TTL_SECONDS,
	type ApiCtxCookieConfig,
	readExactCookie,
	resolveApiCtxCookieNames,
	signApiCtxToken,
	verifyApiCtxCookie,
} from "./lib/api-ctx-cookie";
import type { SessionUser } from "./session";
import { getSessionUser } from "./session";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);
const ORIGIN = "https://lms.msmy.io.vn";
const SECRET = "middleware-test-secret-0123456789abcdef0123456789";

const PROD_COOKIE_CFG: ApiCtxCookieConfig = {
	secret: SECRET,
	cookieDomain: ".msmy.io.vn",
	secure: true,
};

const STAGING_COOKIE_CFG: ApiCtxCookieConfig = {
	secret: SECRET,
	cookieDomain: ".staging.teacheros.io.vn",
	cookiePrefix: "teacheros-staging",
	secure: true,
};

interface HarnessOptions {
	sessionsByToken?: Record<string, SessionUser | null>;
	apiCtxCookie?: ApiCtxCookieConfig;
	teacherEmails?: string[];
	adminEmails?: string[];
	authHandler?: (req: Request) => Response | Promise<Response>;
	nowMs?: () => number;
}

async function setupHarness(opts: HarnessOptions = {}) {
	const client = createClient({ url: "file::memory:" });
	const rawDb = drizzle(client, { schema });
	await migrateTestDb(rawDb, { migrationsFolder: MIGRATIONS_DIR });
	const db = rawDb as unknown as Db;

	const apiCtxConfig = opts.apiCtxCookie ?? PROD_COOKIE_CFG;
	const { sessionCookieName } = resolveApiCtxCookieNames(apiCtxConfig);
	const teacherEmails = opts.teacherEmails ?? [];
	const adminEmails = opts.adminEmails ?? [];
	const sessionsByToken = opts.sessionsByToken ?? {};

	let getSessionCalls = 0;
	let membershipSelectCalls = 0;
	const origSelect = rawDb.select.bind(rawDb);
	const wrappedDb = new Proxy(rawDb, {
		get(target, prop, receiver) {
			if (prop === "select") {
				return (...args: unknown[]) => {
					const builder = origSelect(
						...(args as Parameters<typeof origSelect>),
					);
					const origFrom = builder.from.bind(builder);
					builder.from = ((table: unknown) => {
						if (table === schema.membership) {
							membershipSelectCalls += 1;
						}
						return origFrom(table as Parameters<typeof origFrom>[0]);
					}) as typeof builder.from;
					return builder;
				};
			}
			return Reflect.get(target, prop, receiver);
		},
	}) as unknown as Db;

	const app = buildApp({
		getDb: () => wrappedDb,
		corsOrigin: ORIGIN,
		adminOrigins: [ORIGIN],
		teacherEmails,
		adminEmails,
		apiCtxCookie:
			opts.apiCtxCookie === undefined ? PROD_COOKIE_CFG : opts.apiCtxCookie,
		now: opts.nowMs ? () => new Date(opts.nowMs?.() ?? Date.now()) : undefined,
		getSessionUser: async (headers) => {
			getSessionCalls += 1;
			const token = readExactCookie(headers, sessionCookieName);
			if (!token) return null;
			return sessionsByToken[token] ?? null;
		},
		authHandler:
			opts.authHandler ??
			(() => new Response(JSON.stringify({ ok: true }), { status: 200 })),
	});

	return {
		app,
		db,
		rawDb,
		client,
		teacherEmails,
		adminEmails,
		sessionsByToken,
		getSessionCalls: () => getSessionCalls,
		membershipSelectCalls: () => membershipSelectCalls,
		resetCounts: () => {
			getSessionCalls = 0;
			membershipSelectCalls = 0;
		},
		close: () => client.close(),
	};
}

function extractCookiePair(res: Response, cookieName: string): string | null {
	for (const header of res.headers.getSetCookie()) {
		if (header.startsWith(`${cookieName}=`)) {
			return header.split(";")[0] ?? null;
		}
	}
	return null;
}

const openClients: Array<{ close: () => void }> = [];

afterEach(() => {
	while (openClients.length > 0) {
		openClients.pop()?.close();
	}
	vi.restoreAllMocks();
});

describe("CORS maxAge, Server-Timing, and api_ctx middleware", () => {
	test("CORS preflight returns Max-Age=86400 and responses expose Server-Timing", async () => {
		const h = await setupHarness();
		openClients.push(h);

		const preflight = await h.app.request("/api/teacher-notifications", {
			method: "OPTIONS",
			headers: {
				Origin: ORIGIN,
				"Access-Control-Request-Method": "GET",
			},
		});
		expect(preflight.status).toBe(204);
		expect(preflight.headers.get("access-control-max-age")).toBe("86400");

		const res = await h.app.request("/api/teacher-notifications", {
			headers: { Origin: ORIGIN },
		});
		expect(res.status).toBe(401);
		expect(
			res.headers.get("access-control-expose-headers")?.toLowerCase(),
		).toContain("server-timing");
		const serverTiming = res.headers.get("server-timing") ?? "";
		expect(serverTiming).toMatch(/auth;dur=\d+(\.\d+)?/);
		expect(serverTiming).toMatch(/total;dur=\d+(\.\d+)?/);
	});

	test("teacher fast path: miss emits api_ctx; hit uses 0 auth and 0 membership DB calls and keeps Server-Timing free of PII", async () => {
		let nowMs = 1_750_000_000_000;
		const teacherUser: SessionUser = {
			userId: "u-teacher-fast",
			userName: "Cô Mỹ",
			email: "teacher@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		};
		const h = await setupHarness({
			sessionsByToken: { "tok-teacher-1": teacherUser },
			teacherEmails: ["teacher@msmy.io.vn"],
			nowMs: () => nowMs,
		});
		openClients.push(h);

		await h.rawDb.insert(schema.user).values({
			id: teacherUser.userId,
			name: teacherUser.userName,
			email: teacherUser.email ?? "",
			emailVerified: true,
			role: "teacher",
		});
		await h.rawDb.insert(schema.organization).values({
			id: "org-fast-1",
			name: "Ms My Org",
		});
		await h.rawDb.insert(schema.membership).values({
			id: "mem-fast-1",
			orgId: "org-fast-1",
			userId: teacherUser.userId,
			role: "teacher",
		});

		// 1. Cache miss: queries auth + membership, emits api_ctx
		const missRes = await h.app.request("/api/teacher-notifications", {
			headers: {
				Origin: ORIGIN,
				cookie: "__Secure-better-auth.session_token=tok-teacher-1",
			},
		});
		expect(missRes.status).toBe(200);
		expect(h.getSessionCalls()).toBe(1);
		expect(h.membershipSelectCalls()).toBe(1);

		const apiCtxPair = extractCookiePair(
			missRes,
			"__Secure-better-auth.api_ctx",
		);
		expect(apiCtxPair).toBeTruthy();
		expect(missRes.headers.getSetCookie().join("\n")).toContain("Max-Age=300");

		// Server-Timing contains only numeric durations, never PII/secret
		const missTiming = missRes.headers.get("server-timing") ?? "";
		expect(missTiming).toMatch(
			/^auth;dur=\d+\.\d+, membership;dur=\d+\.\d+, maintenance;dur=\d+\.\d+, total;dur=\d+\.\d+$/,
		);
		expect(missTiming).not.toContain("teacher@msmy.io.vn");
		expect(missTiming).not.toContain(teacherUser.userId);
		expect(missTiming).not.toContain(SECRET);

		// 2. Cache hit: 0 auth calls, 0 membership DB calls, no redundant Set-Cookie
		h.resetCounts();
		const hitRes = await h.app.request("/api/teacher-notifications", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-teacher-1; ${apiCtxPair}`,
			},
		});
		expect(hitRes.status).toBe(200);
		expect(h.getSessionCalls()).toBe(0);
		expect(h.membershipSelectCalls()).toBe(0);
		expect(
			extractCookiePair(hitRes, "__Secure-better-auth.api_ctx"),
		).toBeNull();
		const hitTiming = hitRes.headers.get("server-timing") ?? "";
		expect(hitTiming).toMatch(
			/^auth;dur=\d+\.\d+, membership;dur=0\.0, maintenance;dur=\d+\.\d+, total;dur=\d+\.\d+$/,
		);

		// 3. Expired api_ctx falls back to live auth + membership and re-mints cookie
		h.resetCounts();
		nowMs += API_CTX_TTL_SECONDS * 1000 + 1_000;
		const expiredRes = await h.app.request("/api/teacher-notifications", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-teacher-1; ${apiCtxPair}`,
			},
		});
		expect(expiredRes.status).toBe(200);
		expect(h.getSessionCalls()).toBe(1);
		expect(h.membershipSelectCalls()).toBe(1);
		const refreshedPair = extractCookiePair(
			expiredRes,
			"__Secure-better-auth.api_ctx",
		);
		expect(refreshedPair).toBeTruthy();
		expect(refreshedPair).not.toBe(apiCtxPair);
	});

	test("missing session_token skips getSessionUser (0 calls) and clears orphan api_ctx", async () => {
		const h = await setupHarness();
		openClients.push(h);

		const res = await h.app.request("/api/teacher-notifications", {
			headers: {
				Origin: ORIGIN,
				cookie: "__Secure-better-auth.api_ctx=stale.sig",
			},
		});
		expect(res.status).toBe(401);
		expect(h.getSessionCalls()).toBe(0);
		expect(h.membershipSelectCalls()).toBe(0);
		expect(res.headers.getSetCookie().join("\n")).toContain(
			"__Secure-better-auth.api_ctx=; HttpOnly; SameSite=None; Secure; Path=/; Max-Age=0; Domain=.msmy.io.vn",
		);
	});

	test("tampered or session-mismatched api_ctx falls back and clears cookie if session is null", async () => {
		const teacherUser: SessionUser = {
			userId: "u-1",
			userName: "Teacher",
			email: "teacher@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		};
		const h = await setupHarness({
			sessionsByToken: { "tok-1": teacherUser, "tok-dead": null },
		});
		openClients.push(h);

		const validForTok1 = await signApiCtxToken(
			{ session: teacherUser, orgId: "org-1", memberRole: "teacher" },
			"tok-1",
			PROD_COOKIE_CFG,
		);

		// Mismatched session_token (tok-dead) -> verify fails -> live getSessionUser -> null -> 401 + Max-Age=0
		const deadRes = await h.app.request("/api/teacher-notifications", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-dead; __Secure-better-auth.api_ctx=${validForTok1}`,
			},
		});
		expect(deadRes.status).toBe(401);
		expect(h.getSessionCalls()).toBe(1);
		expect(deadRes.headers.getSetCookie().join("\n")).toContain(
			"__Secure-better-auth.api_ctx=;",
		);
		expect(deadRes.headers.getSetCookie().join("\n")).toContain("Max-Age=0");
	});

	test("enforces live teacherEmails and role guards in RAM even on valid api_ctx cache hit", async () => {
		const teacherUser: SessionUser = {
			userId: "u-teacher-guard",
			userName: "Cô Mỹ",
			email: "teacher@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		};
		const studentUser: SessionUser = {
			userId: "u-student-guard",
			userName: "Student",
			email: "student@msmy.io.vn",
			emailVerified: true,
			role: "student",
		};
		const h = await setupHarness({
			sessionsByToken: { "tok-t": teacherUser },
			teacherEmails: ["teacher@msmy.io.vn"],
		});
		openClients.push(h);

		const teacherCtx = await signApiCtxToken(
			{ session: teacherUser, orgId: "org-1", memberRole: "teacher" },
			"tok-t",
			PROD_COOKIE_CFG,
		);
		// Remove teacher email live without rotating cookie
		h.teacherEmails.length = 0;
		h.teacherEmails.push("other-teacher@msmy.io.vn");

		const blockedTeacher = await h.app.request("/api/teacher-notifications", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-t; __Secure-better-auth.api_ctx=${teacherCtx}`,
			},
		});
		expect(blockedTeacher.status).toBe(403);
		expect(await blockedTeacher.json()).toMatchObject({
			code: ACCOUNT_ERROR_CODES.TEACHER_NOT_ALLOWED,
		});
		expect(h.getSessionCalls()).toBe(0);
		expect(h.membershipSelectCalls()).toBe(0);

		const studentCtx = await signApiCtxToken(
			{ session: studentUser, orgId: "org-1", memberRole: "teacher" },
			"tok-s",
			PROD_COOKIE_CFG,
		);
		const blockedStudent = await h.app.request("/api/teacher-notifications", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-s; __Secure-better-auth.api_ctx=${studentCtx}`,
			},
		});
		expect(blockedStudent.status).toBe(403);
		expect(await blockedStudent.json()).toMatchObject({
			code: ACCOUNT_ERROR_CODES.STUDENT_ON_TEACHER_APP,
		});
		expect(h.getSessionCalls()).toBe(0);
	});

	test("/api/student/* and /api/admin/* use api_ctx fast path and live adminEmails check", async () => {
		const studentUser: SessionUser = {
			userId: "u-stu-fast",
			userName: "Minh Anh",
			email: "minhanh@student.test",
			emailVerified: true,
			role: "student",
		};
		const adminUser: SessionUser = {
			userId: "u-adm-fast",
			userName: "Admin",
			email: "admin@msmy.io.vn",
			emailVerified: true,
			role: "admin",
		};
		const h = await setupHarness({
			sessionsByToken: {
				"tok-stu": studentUser,
				"tok-adm": adminUser,
			},
			adminEmails: ["admin@msmy.io.vn"],
		});
		openClients.push(h);

		// Student miss -> emits api_ctx (without oid/mr)
		const stuMiss = await h.app.request("/api/student/orgs", {
			headers: {
				Origin: ORIGIN,
				cookie: "__Secure-better-auth.session_token=tok-stu",
			},
		});
		expect(stuMiss.status).toBe(200);
		expect(h.getSessionCalls()).toBe(1);
		const stuCtxPair = extractCookiePair(
			stuMiss,
			"__Secure-better-auth.api_ctx",
		);
		expect(stuCtxPair).toBeTruthy();

		// Student hit -> 0 getSessionUser calls
		h.resetCounts();
		const stuHit = await h.app.request("/api/student/orgs", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-stu; ${stuCtxPair}`,
			},
		});
		expect(stuHit.status).toBe(200);
		expect(h.getSessionCalls()).toBe(0);

		// Admin miss -> emits api_ctx; hit -> 0 getSessionUser calls (even though /admin/me calls deps.getSessionUser twice!)
		h.resetCounts();
		const admMiss = await h.app.request("/api/admin/me", {
			headers: {
				Origin: ORIGIN,
				cookie: "__Secure-better-auth.session_token=tok-adm",
			},
		});
		expect(admMiss.status).toBe(200);
		expect(h.getSessionCalls()).toBe(1);
		const admCtxPair = extractCookiePair(
			admMiss,
			"__Secure-better-auth.api_ctx",
		);
		expect(admCtxPair).toBeTruthy();

		h.resetCounts();
		const admHit = await h.app.request("/api/admin/me", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-adm; ${admCtxPair}`,
			},
		});
		expect(admHit.status).toBe(200);
		expect(h.getSessionCalls()).toBe(0);

		// Removing admin email takes effect immediately even with valid api_ctx
		h.adminEmails.length = 0;
		const admRevoked = await h.app.request("/api/admin/me", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-adm; ${admCtxPair}`,
			},
		});
		expect(admRevoked.status).toBe(403);
		expect(h.getSessionCalls()).toBe(0);
	});

	test("/api/mcp-tokens always bypasses api_ctx and reads live auth + membership", async () => {
		const teacherUser: SessionUser = {
			userId: "u-mcp-1",
			userName: "Cô Mỹ",
			email: "teacher@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		};
		const h = await setupHarness({
			sessionsByToken: { "tok-mcp": teacherUser },
		});
		openClients.push(h);

		await h.rawDb.insert(schema.user).values({
			id: teacherUser.userId,
			name: teacherUser.userName,
			email: teacherUser.email ?? "",
			emailVerified: true,
			role: "teacher",
		});
		await h.rawDb.insert(schema.organization).values({
			id: "org-mcp-1",
			name: "Org MCP",
		});
		await h.rawDb.insert(schema.membership).values({
			id: "mem-mcp-1",
			orgId: "org-mcp-1",
			userId: teacherUser.userId,
			role: "teacher",
		});

		const apiCtx = await signApiCtxToken(
			{ session: teacherUser, orgId: "org-mcp-1", memberRole: "teacher" },
			"tok-mcp",
			PROD_COOKIE_CFG,
		);
		const res = await h.app.request("/api/mcp-tokens", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-mcp; __Secure-better-auth.api_ctx=${apiCtx}`,
			},
		});
		expect(res.status).toBe(200);
		expect(h.getSessionCalls()).toBe(1);
		expect(h.membershipSelectCalls()).toBe(1);
		expect(extractCookiePair(res, "__Secure-better-auth.api_ctx")).toBeNull();
	});

	test("/api/auth/* clears api_ctx on sign-out, password/user updates, verify-email (immutable redirect), revocations, and null/401 get-session; keeps 0 Set-Cookie on 200 get-session", async () => {
		const h = await setupHarness({
			authHandler: (req) => {
				const url = new URL(req.url);
				if (url.pathname === "/api/auth/verify-email" && req.method === "GET") {
					return Response.redirect("https://lms.msmy.io.vn/", 302);
				}
				if (url.pathname === "/api/auth/get-session") {
					const mode = url.searchParams.get("mode");
					if (mode === "401") {
						return new Response(JSON.stringify({ error: "unauthorized" }), {
							status: 401,
							headers: { "content-type": "application/json" },
						});
					}
					if (mode === "null") {
						return new Response("null", {
							status: 200,
							headers: { "content-type": "application/json" },
						});
					}
					return new Response(
						JSON.stringify({
							session: { id: "s-1" },
							user: { id: "u-1" },
						}),
						{
							status: 200,
							headers: { "content-type": "application/json" },
						},
					);
				}
				const headers = new Headers({ "content-type": "application/json" });
				headers.append(
					"Set-Cookie",
					"__Secure-better-auth.session_token=; Max-Age=0; Path=/",
				);
				return new Response(JSON.stringify({ ok: true }), {
					status: 200,
					headers,
				});
			},
		});
		openClients.push(h);

		const clearEndpoints: Array<{ method: "POST" | "GET"; path: string }> = [
			{ method: "POST", path: "/api/auth/sign-out" },
			{ method: "POST", path: "/api/auth/reset-password" },
			{ method: "POST", path: "/api/auth/reset-password/tok-123" },
			{ method: "GET", path: "/api/auth/reset-password/tok-123" },
			{ method: "POST", path: "/api/auth/change-password" },
			{ method: "POST", path: "/api/auth/update-user" },
			{ method: "POST", path: "/api/auth/verify-email" },
			{ method: "GET", path: "/api/auth/verify-email" },
			{ method: "POST", path: "/api/auth/revoke-session" },
			{ method: "POST", path: "/api/auth/revoke-sessions" },
			{ method: "POST", path: "/api/auth/revoke-other-sessions" },
			{ method: "POST", path: "/api/auth/delete-user" },
			{ method: "POST", path: "/api/auth/change-email" },
			{ method: "GET", path: "/api/auth/get-session?mode=null" },
			{ method: "GET", path: "/api/auth/get-session?mode=401" },
		];

		for (const ep of clearEndpoints) {
			const res = await h.app.request(ep.path, {
				method: ep.method,
				headers: {
					Origin: ORIGIN,
					cookie: "__Secure-better-auth.api_ctx=old.sig",
				},
			});
			const cookies = res.headers.getSetCookie();
			const apiCtxCookies = cookies.filter((c) =>
				c.startsWith("__Secure-better-auth.api_ctx="),
			);
			expect(
				apiCtxCookies,
				`Expected single Max-Age=0 api_ctx clear cookie on ${ep.method} ${ep.path}, got: ${cookies.join(" | ")}`,
			).toHaveLength(1);
			expect(apiCtxCookies[0]).toBe(
				"__Secure-better-auth.api_ctx=; HttpOnly; SameSite=None; Secure; Path=/; Max-Age=0; Domain=.msmy.io.vn",
			);
		}

		// Verify 200 valid get-session emits ZERO Set-Cookie headers
		const validGetSession = await h.app.request(
			"/api/auth/get-session?mode=valid",
			{ headers: { Origin: ORIGIN } },
		);
		expect(validGetSession.status).toBe(200);
		expect(validGetSession.headers.getSetCookie()).toHaveLength(0);
		expect(await validGetSession.json()).toEqual({
			session: { id: "s-1" },
			user: { id: "u-1" },
		});
	});

	test("staging cookie prefix isolates api_ctx from foreign prod-zone cookies", async () => {
		const stagingTeacher: SessionUser = {
			userId: "u-staging-1",
			userName: "Staging Teacher",
			email: "teacher@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		};
		const prodImpostor: SessionUser = {
			userId: "u-prod-impostor",
			userName: "Prod Impostor",
			email: "impostor@other.test",
			emailVerified: true,
			role: "teacher",
		};
		const h = await setupHarness({
			apiCtxCookie: STAGING_COOKIE_CFG,
			sessionsByToken: {
				"tok-staging": stagingTeacher,
			},
			teacherEmails: ["teacher@msmy.io.vn"],
		});
		openClients.push(h);

		await h.rawDb.insert(schema.user).values({
			id: stagingTeacher.userId,
			name: stagingTeacher.userName,
			email: stagingTeacher.email ?? "",
			emailVerified: true,
			role: "teacher",
		});
		await h.rawDb.insert(schema.organization).values({
			id: "org-staging-1",
			name: "Staging Org",
		});
		await h.rawDb.insert(schema.membership).values({
			id: "mem-staging-1",
			orgId: "org-staging-1",
			userId: stagingTeacher.userId,
			role: "teacher",
		});

		const foreignProdApiCtx = await signApiCtxToken(
			{ session: prodImpostor, orgId: "org-prod", memberRole: "teacher" },
			"tok-prod",
			PROD_COOKIE_CFG,
		);
		const stagingApiCtx = await signApiCtxToken(
			{
				session: stagingTeacher,
				orgId: "org-staging-1",
				memberRole: "teacher",
			},
			"tok-staging",
			STAGING_COOKIE_CFG,
		);

		// Foreign prod cookies appear FIRST in header (seasoned browser jar)
		const res = await h.app.request("/api/teacher-notifications", {
			headers: {
				Origin: ORIGIN,
				cookie: [
					"__Secure-better-auth.session_token=tok-prod",
					`__Secure-better-auth.api_ctx=${foreignProdApiCtx}`,
					"__Secure-teacheros-staging.session_token=tok-staging",
					`__Secure-teacheros-staging.api_ctx=${stagingApiCtx}`,
				].join("; "),
			},
		});
		expect(res.status).toBe(200);
		expect(h.getSessionCalls()).toBe(0);
		expect(h.membershipSelectCalls()).toBe(0);

		// With only prod cookies (no staging session_token), staging rejects with 401 and 0 D1 calls
		const prodOnlyRes = await h.app.request("/api/teacher-notifications", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-prod; __Secure-better-auth.api_ctx=${foreignProdApiCtx}`,
			},
		});
		expect(prodOnlyRes.status).toBe(401);
		expect(h.getSessionCalls()).toBe(0);
	});

	test("AC-SEC-02: Test B (cross-user session_token swap) & Test C (token rotation invalidates old api_ctx)", async () => {
		const userA: SessionUser = {
			userId: "u-swap-a",
			userName: "Teacher A",
			email: "teacher-a@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		};
		const userB: SessionUser = {
			userId: "u-swap-b",
			userName: "Teacher B",
			email: "teacher-b@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		};
		const h = await setupHarness({
			sessionsByToken: {
				"tok-a-1": userA,
				"tok-b-1": userB,
				"tok-a-rotated": userA,
			},
			teacherEmails: ["teacher-a@msmy.io.vn", "teacher-b@msmy.io.vn"],
		});
		openClients.push(h);

		await h.rawDb.insert(schema.user).values([
			{
				id: userA.userId,
				name: userA.userName,
				email: userA.email ?? "",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: userB.userId,
				name: userB.userName,
				email: userB.email ?? "",
				emailVerified: true,
				role: "teacher",
			},
		]);
		await h.rawDb.insert(schema.organization).values([
			{ id: "org-swap-a", name: "Org A" },
			{ id: "org-swap-b", name: "Org B" },
		]);
		await h.rawDb.insert(schema.membership).values([
			{
				id: "mem-swap-a",
				orgId: "org-swap-a",
				userId: userA.userId,
				role: "teacher",
			},
			{
				id: "mem-swap-b",
				orgId: "org-swap-b",
				userId: userB.userId,
				role: "teacher",
			},
		]);
		await h.rawDb.insert(schema.teacherNotification).values([
			{
				id: "notif-a",
				orgId: "org-swap-a",
				eventType: "assignment_submitted",
				idempotencyKey: "idem-notif-a",
				title: "Only Org A",
				body: "A",
				linkPath: "/grading/a",
				refType: "quiz_attempt",
				refId: "a",
				dot: "warn",
			},
			{
				id: "notif-b",
				orgId: "org-swap-b",
				eventType: "assignment_submitted",
				idempotencyKey: "idem-notif-b",
				title: "Only Org B",
				body: "B",
				linkPath: "/grading/b",
				refType: "quiz_attempt",
				refId: "b",
				dot: "warn",
			},
		]);

		const ctxA = await signApiCtxToken(
			{ session: userA, orgId: "org-swap-a", memberRole: "teacher" },
			"tok-a-1",
			PROD_COOKIE_CFG,
		);

		// Test B: User A's api_ctx + User B's valid session_token -> miss, resolves User B, emits new api_ctx for B
		const swapRes = await h.app.request("/api/teacher-notifications", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-b-1; __Secure-better-auth.api_ctx=${ctxA}`,
			},
		});
		expect(swapRes.status).toBe(200);
		expect(h.getSessionCalls()).toBe(1);
		expect(h.membershipSelectCalls()).toBe(1);
		const swapBody = (await swapRes.json()) as {
			items: Array<{ title: string }>;
		};
		expect(swapBody.items.map((i) => i.title)).toEqual(["Only Org B"]);
		const newCtxB = extractCookiePair(swapRes, "__Secure-better-auth.api_ctx");
		expect(newCtxB).toBeTruthy();
		const verifiedNewB = await verifyApiCtxCookie(
			(newCtxB ?? "").split("=")[1] ?? "",
			"tok-b-1",
			PROD_COOKIE_CFG,
		);
		expect(verifiedNewB?.uid).toBe(userB.userId);
		expect(verifiedNewB?.oid).toBe("org-swap-b");

		// Test C: session_token rotated from tok-a-1 -> tok-a-rotated => old ctxA cannot hit cache
		h.resetCounts();
		const rotatedRes = await h.app.request("/api/teacher-notifications", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-a-rotated; __Secure-better-auth.api_ctx=${ctxA}`,
			},
		});
		expect(rotatedRes.status).toBe(200);
		expect(h.getSessionCalls()).toBe(1);
		expect(h.membershipSelectCalls()).toBe(1);
		const rotatedCtxPair = extractCookiePair(
			rotatedRes,
			"__Secure-better-auth.api_ctx",
		);
		expect(rotatedCtxPair).toBeTruthy();
		expect(rotatedCtxPair).not.toContain(ctxA);
	});

	test("AC-SEC-04: 403 auth/role/allowlist/unverified gates never mint api_ctx on miss and clear existing api_ctx on both hit & miss, while business 403 keeps valid api_ctx", async () => {
		const teacherUser: SessionUser = {
			userId: "u-403-teacher",
			userName: "Teacher",
			email: "teacher@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		};
		const taTeacher: SessionUser = {
			userId: "u-403-ta",
			userName: "TA",
			email: "ta@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		};
		const unverifiedStudent: SessionUser = {
			userId: "u-403-unverified",
			userName: "Unverified",
			email: "unverified@student.test",
			emailVerified: false,
			role: "student",
		};
		const h = await setupHarness({
			sessionsByToken: {
				"tok-teacher": teacherUser,
				"tok-ta": taTeacher,
				"tok-unverified": unverifiedStudent,
			},
			teacherEmails: ["teacher@msmy.io.vn", "ta@msmy.io.vn"],
			adminEmails: ["admin-only@msmy.io.vn"],
		});
		openClients.push(h);

		await h.rawDb.insert(schema.user).values({
			id: taTeacher.userId,
			name: taTeacher.userName,
			email: taTeacher.email ?? "",
			emailVerified: true,
			role: "teacher",
		});
		await h.rawDb.insert(schema.organization).values({
			id: "org-403",
			name: "Org 403",
		});
		await h.rawDb.insert(schema.membership).values({
			id: "mem-403-ta",
			orgId: "org-403",
			userId: taTeacher.userId,
			role: "ta",
		});

		// 1. Cache miss returning 403 on Student (unverified) & Admin (teacher on admin) & Teacher (student on teacher) -> NEVER mint api_ctx
		const stuMiss403 = await h.app.request("/api/student/orgs", {
			headers: {
				Origin: ORIGIN,
				cookie: "__Secure-better-auth.session_token=tok-unverified",
			},
		});
		expect(stuMiss403.status).toBe(403);
		expect(
			extractCookiePair(stuMiss403, "__Secure-better-auth.api_ctx"),
		).toBeNull();

		const admMiss403 = await h.app.request("/api/admin/me", {
			headers: {
				Origin: ORIGIN,
				cookie: "__Secure-better-auth.session_token=tok-teacher",
			},
		});
		expect(admMiss403.status).toBe(403);
		expect(
			extractCookiePair(admMiss403, "__Secure-better-auth.api_ctx"),
		).toBeNull();

		// 2. Cache miss WITH stale api_ctx returning 403 -> clears api_ctx (does NOT re-mint!)
		const staleCtxMiss403 = await h.app.request("/api/admin/me", {
			headers: {
				Origin: ORIGIN,
				cookie:
					"__Secure-better-auth.session_token=tok-teacher; __Secure-better-auth.api_ctx=stale.invalid",
			},
		});
		expect(staleCtxMiss403.status).toBe(403);
		expect(staleCtxMiss403.headers.getSetCookie().join("\n")).toContain(
			"__Secure-better-auth.api_ctx=; HttpOnly; SameSite=None; Secure; Path=/; Max-Age=0; Domain=.msmy.io.vn",
		);

		// 3. Cache HIT returning 403 on Student (unverified), Admin (not admin), and Teacher (allowlist revoked) -> MUST clear api_ctx
		const unverifiedCtx = await signApiCtxToken(
			{ session: unverifiedStudent },
			"tok-unverified",
			PROD_COOKIE_CFG,
		);
		const stuHit403 = await h.app.request("/api/student/orgs", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-unverified; __Secure-better-auth.api_ctx=${unverifiedCtx}`,
			},
		});
		expect(stuHit403.status).toBe(403);
		expect(stuHit403.headers.getSetCookie().join("\n")).toContain("Max-Age=0");

		const teacherAsAdminCtx = await signApiCtxToken(
			{ session: teacherUser },
			"tok-teacher",
			PROD_COOKIE_CFG,
		);
		const admHit403 = await h.app.request("/api/admin/me", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-teacher; __Secure-better-auth.api_ctx=${teacherAsAdminCtx}`,
			},
		});
		expect(admHit403.status).toBe(403);
		expect(admHit403.headers.getSetCookie().join("\n")).toContain("Max-Age=0");

		const teacherCtx = await signApiCtxToken(
			{ session: teacherUser, orgId: "org-403", memberRole: "teacher" },
			"tok-teacher",
			PROD_COOKIE_CFG,
		);
		const prevEmails = [...h.teacherEmails];
		h.teacherEmails.length = 0;
		h.teacherEmails.push("someone-else@msmy.io.vn");
		const teacherHit403 = await h.app.request("/api/teacher-notifications", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-teacher; __Secure-better-auth.api_ctx=${teacherCtx}`,
			},
		});
		expect(teacherHit403.status).toBe(403);
		expect(teacherHit403.headers.getSetCookie().join("\n")).toContain(
			"Max-Age=0",
		);
		h.teacherEmails.splice(0, h.teacherEmails.length, ...prevEmails);

		// 4. Business-logic 403 (TA calling finance-restricted /api/leads) must NOT wipe valid api_ctx
		const taCtx = await signApiCtxToken(
			{ session: taTeacher, orgId: "org-403", memberRole: "ta" },
			"tok-ta",
			PROD_COOKIE_CFG,
		);
		const taLeads403 = await h.app.request("/api/leads", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-ta; __Secure-better-auth.api_ctx=${taCtx}`,
			},
		});
		expect(taLeads403.status).toBe(403);
		expect(
			extractCookiePair(taLeads403, "__Secure-better-auth.api_ctx"),
		).toBeNull();
	});

	test("AC-SEC-05: GET & POST /api/mcp-tokens with valid api_ctx but deleted session return 401 and clear api_ctx", async () => {
		const teacherUser: SessionUser = {
			userId: "u-mcp-revoked",
			userName: "Teacher",
			email: "teacher@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		};
		const h = await setupHarness({
			sessionsByToken: {
				"tok-mcp-revoked": null,
			},
		});
		openClients.push(h);

		const validLookingCtx = await signApiCtxToken(
			{ session: teacherUser, orgId: "org-1", memberRole: "teacher" },
			"tok-mcp-revoked",
			PROD_COOKIE_CFG,
		);

		const getRes = await h.app.request("/api/mcp-tokens", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-mcp-revoked; __Secure-better-auth.api_ctx=${validLookingCtx}`,
			},
		});
		expect(getRes.status).toBe(401);
		expect(h.getSessionCalls()).toBe(1);
		expect(getRes.headers.getSetCookie().join("\n")).toContain("Max-Age=0");

		const postRes = await h.app.request("/api/mcp-tokens", {
			method: "POST",
			headers: {
				Origin: ORIGIN,
				"content-type": "application/json",
				cookie: `__Secure-better-auth.session_token=tok-mcp-revoked; __Secure-better-auth.api_ctx=${validLookingCtx}`,
			},
			body: JSON.stringify({ name: "My Token" }),
		});
		expect(postRes.status).toBe(401);
		expect(h.getSessionCalls()).toBe(2);
		expect(postRes.headers.getSetCookie().join("\n")).toContain("Max-Age=0");
	});

	test("AC-SEC-06: logs leak no secrets/tokens/PII, Cache-Control is private no-store on Set-Cookie api_ctx, and public Cache-Control skips Set-Cookie", async () => {
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const teacherUser: SessionUser = {
			userId: "u-sec06",
			userName: "Cô Mỹ",
			email: "secret-teacher@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		};
		const rawToken = "super-sensitive-session-token-value";
		const h = await setupHarness({
			sessionsByToken: { [rawToken]: teacherUser },
		});
		openClients.push(h);

		await h.rawDb.insert(schema.user).values({
			id: teacherUser.userId,
			name: teacherUser.userName,
			email: teacherUser.email ?? "",
			emailVerified: true,
			role: "teacher",
		});
		await h.rawDb.insert(schema.organization).values({
			id: "org-sec06",
			name: "Org Sec06",
		});
		await h.rawDb.insert(schema.membership).values({
			id: "mem-sec06",
			orgId: "org-sec06",
			userId: teacherUser.userId,
			role: "teacher",
		});

		h.app.get("/api/_test-public-cache", (c) =>
			c.json({ ok: true }, 200, { "Cache-Control": "public, max-age=60" }),
		);

		const missRes = await h.app.request("/api/teacher-notifications", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=${rawToken}`,
			},
		});
		expect(missRes.status).toBe(200);
		expect(missRes.headers.get("cache-control")).toBe("private, no-store");
		const apiCtxPair = extractCookiePair(
			missRes,
			"__Secure-better-auth.api_ctx",
		);
		expect(apiCtxPair).toBeTruthy();

		// Route returning Cache-Control: public must NEVER attach Set-Cookie: api_ctx
		const publicRes = await h.app.request("/api/_test-public-cache", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=${rawToken}`,
			},
		});
		expect(publicRes.status).toBe(200);
		expect(publicRes.headers.get("cache-control")).toBe("public, max-age=60");
		expect(
			extractCookiePair(publicRes, "__Secure-better-auth.api_ctx"),
		).toBeNull();

		const allLogs = [...logSpy.mock.calls, ...errSpy.mock.calls]
			.flat()
			.map((v) => String(v))
			.join("\n");
		expect(allLogs).not.toContain(SECRET);
		expect(allLogs).not.toContain(rawToken);
		expect(allLogs).not.toContain(apiCtxPair ?? "api_ctx");
		expect(allLogs).not.toContain("secret-teacher@msmy.io.vn");
	});

	test("AC-SEC-08: missing oid/mr on teacher api_ctx re-verifies DB, concurrent Promise.all isolates users, and multi-org student honors x-student-org-id on hit", async () => {
		const teacherA: SessionUser = {
			userId: "u-conc-a",
			userName: "Teacher A",
			email: "a@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		};
		const teacherB: SessionUser = {
			userId: "u-conc-b",
			userName: "Teacher B",
			email: "b@msmy.io.vn",
			emailVerified: true,
			role: "teacher",
		};
		const studentMulti: SessionUser = {
			userId: "u-stu-multi",
			userName: "Multi Student",
			email: "multi@student.test",
			emailVerified: true,
			role: "student",
		};

		const h = await setupHarness({
			sessionsByToken: {
				"tok-a": teacherA,
				"tok-b": teacherB,
				"tok-no-oid": teacherA,
				"tok-multi": studentMulti,
			},
			teacherEmails: ["a@msmy.io.vn", "b@msmy.io.vn"],
		});
		openClients.push(h);

		await h.rawDb.insert(schema.user).values([
			{
				id: teacherA.userId,
				name: teacherA.userName,
				email: teacherA.email ?? "",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: teacherB.userId,
				name: teacherB.userName,
				email: teacherB.email ?? "",
				emailVerified: true,
				role: "teacher",
			},
			{
				id: studentMulti.userId,
				name: studentMulti.userName,
				email: studentMulti.email ?? "",
				emailVerified: true,
				role: "student",
			},
		]);
		await h.rawDb.insert(schema.organization).values([
			{ id: "org-conc-a", name: "Org Alpha" },
			{ id: "org-conc-b", name: "Org Beta" },
		]);
		await h.rawDb.insert(schema.membership).values([
			{
				id: "mem-conc-a",
				orgId: "org-conc-a",
				userId: teacherA.userId,
				role: "teacher",
			},
			{
				id: "mem-conc-b",
				orgId: "org-conc-b",
				userId: teacherB.userId,
				role: "teacher",
			},
		]);
		await h.rawDb.insert(schema.teacherNotification).values([
			{
				id: "n-conc-a",
				orgId: "org-conc-a",
				eventType: "assignment_submitted",
				idempotencyKey: "idem-conc-a",
				title: "Alpha Only",
				body: "Alpha",
				linkPath: "/grading/1",
				refType: "quiz_attempt",
				refId: "1",
				dot: "warn",
			},
			{
				id: "n-conc-b",
				orgId: "org-conc-b",
				eventType: "assignment_submitted",
				idempotencyKey: "idem-conc-b",
				title: "Beta Only",
				body: "Beta",
				linkPath: "/grading/2",
				refType: "quiz_attempt",
				refId: "2",
				dot: "warn",
			},
		]);
		await h.rawDb.insert(schema.student).values([
			{
				id: "stu-m-1",
				orgId: "org-conc-a",
				name: "Multi Student",
				email: "multi@student.test",
				phone: "",
			},
			{
				id: "stu-m-2",
				orgId: "org-conc-b",
				name: "Multi Student",
				email: "multi@student.test",
				phone: "",
			},
		]);

		// 1. Teacher api_ctx without oid/mr must re-verify session via getSessionUser (AC-SEC-08)
		const teacherNoOidCtx = await signApiCtxToken(
			{ session: teacherA },
			"tok-no-oid",
			PROD_COOKIE_CFG,
		);
		const noOidRes = await h.app.request("/api/teacher-notifications", {
			headers: {
				Origin: ORIGIN,
				cookie: `__Secure-better-auth.session_token=tok-no-oid; __Secure-better-auth.api_ctx=${teacherNoOidCtx}`,
			},
		});
		expect(noOidRes.status).toBe(200);
		expect(h.getSessionCalls()).toBe(1);
		expect(
			extractCookiePair(noOidRes, "__Secure-better-auth.api_ctx"),
		).toBeTruthy();

		// 2. Concurrent Promise.all mixing miss & hit for User A & User B
		const ctxA = await signApiCtxToken(
			{ session: teacherA, orgId: "org-conc-a", memberRole: "teacher" },
			"tok-a",
			PROD_COOKIE_CFG,
		);
		const ctxB = await signApiCtxToken(
			{ session: teacherB, orgId: "org-conc-b", memberRole: "teacher" },
			"tok-b",
			PROD_COOKIE_CFG,
		);
		const concurrentTasks = Array.from({ length: 20 }, async (_, idx) => {
			const isA = idx % 2 === 0;
			const isHit = idx % 4 < 2;
			const cookie = isA
				? `__Secure-better-auth.session_token=tok-a${isHit ? `; __Secure-better-auth.api_ctx=${ctxA}` : ""}`
				: `__Secure-better-auth.session_token=tok-b${isHit ? `; __Secure-better-auth.api_ctx=${ctxB}` : ""}`;
			const res = await h.app.request("/api/teacher-notifications", {
				headers: { Origin: ORIGIN, cookie },
			});
			return {
				isA,
				isHit,
				status: res.status,
				body: (await res.json()) as { items: Array<{ title: string }> },
				emittedCtx: extractCookiePair(res, "__Secure-better-auth.api_ctx"),
			};
		});
		const results = await Promise.all(concurrentTasks);
		for (const item of results) {
			expect(item.status).toBe(200);
			expect(item.body.items.map((x) => x.title)).toEqual([
				item.isA ? "Alpha Only" : "Beta Only",
			]);
			if (!item.isHit && item.emittedCtx) {
				const rawVal = item.emittedCtx.split("=")[1] ?? "";
				const verified = await verifyApiCtxCookie(
					rawVal,
					item.isA ? "tok-a" : "tok-b",
					PROD_COOKIE_CFG,
				);
				expect(verified?.uid).toBe(
					item.isA ? teacherA.userId : teacherB.userId,
				);
			}
		}

		// 3. Multi-org student switches x-student-org-id on cache hit
		h.resetCounts();
		const stuCtx = await signApiCtxToken(
			{ session: studentMulti },
			"tok-multi",
			PROD_COOKIE_CFG,
		);
		const org1Res = await h.app.request("/api/student/orgs", {
			headers: {
				Origin: ORIGIN,
				"x-student-org-id": "org-conc-a",
				cookie: `__Secure-better-auth.session_token=tok-multi; __Secure-better-auth.api_ctx=${stuCtx}`,
			},
		});
		expect(org1Res.status).toBe(200);
		expect(h.getSessionCalls()).toBe(0);
		const org1List = (await org1Res.json()) as Array<{
			id: string;
			isCurrent: boolean;
		}>;
		expect(org1List.find((o) => o.id === "org-conc-a")?.isCurrent).toBe(true);
		expect(org1List.find((o) => o.id === "org-conc-b")?.isCurrent).toBe(false);

		const org2Res = await h.app.request("/api/student/orgs", {
			headers: {
				Origin: ORIGIN,
				"x-student-org-id": "org-conc-b",
				cookie: `__Secure-better-auth.session_token=tok-multi; __Secure-better-auth.api_ctx=${stuCtx}`,
			},
		});
		expect(org2Res.status).toBe(200);
		expect(h.getSessionCalls()).toBe(0);
		const org2List = (await org2Res.json()) as Array<{
			id: string;
			isCurrent: boolean;
		}>;
		expect(org2List.find((o) => o.id === "org-conc-b")?.isCurrent).toBe(true);
		expect(org2List.find((o) => o.id === "org-conc-a")?.isCurrent).toBe(false);

		const foreignOrgRes = await h.app.request("/api/student/me", {
			headers: {
				Origin: ORIGIN,
				"x-student-org-id": "org-foreign",
				cookie: `__Secure-better-auth.session_token=tok-multi; __Secure-better-auth.api_ctx=${stuCtx}`,
			},
		});
		expect(foreignOrgRes.status).toBe(403);
		expect(await foreignOrgRes.json()).toMatchObject({
			code: STUDENT_ERROR_CODES.ORG_MISMATCH,
		});
		expect(h.getSessionCalls()).toBe(0);
		expect(
			extractCookiePair(foreignOrgRes, "__Secure-better-auth.api_ctx"),
		).toBeNull();
	});

	test("AC-SEC-07 + AC-SEC-05 (real createAuth + instrumented libsql): proves 0 auth/membership DB queries on hit & identical payloads across Teacher, Student, and Admin", async () => {
		const rawClient = createClient({ url: "file::memory:" });
		let dbExecuteCount = 0;
		let executedSqls: string[] = [];
		const resetDbMetrics = () => {
			dbExecuteCount = 0;
			executedSqls = [];
		};

		const origExecute = rawClient.execute.bind(rawClient);
		const origBatch = rawClient.batch.bind(rawClient);
		rawClient.execute = ((...args: Parameters<typeof origExecute>) => {
			dbExecuteCount += 1;
			const first = args[0];
			executedSqls.push(
				typeof first === "string"
					? first
					: ((first as { sql?: string } | undefined)?.sql ?? ""),
			);
			return origExecute(...args);
		}) as typeof rawClient.execute;
		rawClient.batch = ((...args: Parameters<typeof origBatch>) => {
			const stmts = Array.isArray(args[0]) ? args[0] : [];
			dbExecuteCount += Math.max(1, stmts.length);
			for (const stmt of stmts) {
				executedSqls.push(
					typeof stmt === "string"
						? stmt
						: ((stmt as { sql?: string } | undefined)?.sql ?? ""),
				);
			}
			return origBatch(...args);
		}) as typeof rawClient.batch;

		const libsql = drizzle(rawClient, { schema });
		openClients.push({ close: () => rawClient.close() });
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });

		const teacherOrigin = "https://teacher.msmy.io.vn";
		const studentOrigin = "https://student.msmy.io.vn";
		const adminOrigin = "https://admin.msmy.io.vn";
		const teacherEmail = "real-teacher@msmy.io.vn";
		const studentEmail = "real-student@msmy.io.vn";
		const adminEmail = "real-admin@msmy.io.vn";

		const auth = createAuth({
			db: libsql,
			corsOrigin: [teacherOrigin, studentOrigin, adminOrigin],
			studentOrigins: [studentOrigin],
			adminOrigins: [adminOrigin],
			teacherEmails: [teacherEmail],
			adminEmails: [adminEmail],
			secret: SECRET,
			baseURL: "https://api.msmy.io.vn",
			cookieDomain: ".msmy.io.vn",
			googleClientId: "test-dummy",
			googleClientSecret: "test-dummy",
			mailer: createLogMailer(),
		});

		let authGetSessionCalls = 0;
		const app = buildApp({
			getDb: () => libsql as unknown as Db,
			corsOrigin: [teacherOrigin, studentOrigin, adminOrigin],
			adminOrigins: [adminOrigin],
			teacherEmails: [teacherEmail],
			adminEmails: [adminEmail],
			apiCtxCookie: PROD_COOKIE_CFG,
			getSessionUser: async (headers) => {
				authGetSessionCalls += 1;
				return getSessionUser(auth, headers);
			},
			authHandler: (req) => auth.handler(req),
		});

		const signUpWithOrigin = async (
			origin: string,
			name: string,
			email: string,
		) => {
			const res = await app.request("/api/auth/sign-up/email", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin,
				},
				body: JSON.stringify({
					name,
					email,
					password: "password-8chars",
				}),
			});
			expect(res.status).toBe(200);
			const tokenPair = extractCookiePair(
				res,
				"__Secure-better-auth.session_token",
			);
			if (!tokenPair) {
				throw new Error(`Missing session_token for ${email}`);
			}
			return tokenPair;
		};

		const teacherSessionCookie = await signUpWithOrigin(
			teacherOrigin,
			"Real Teacher",
			teacherEmail,
		);
		const studentSessionCookie = await signUpWithOrigin(
			studentOrigin,
			"Real Student",
			studentEmail,
		);
		const adminSessionCookie = await signUpWithOrigin(
			adminOrigin,
			"Real Admin",
			adminEmail,
		);

		// Mark emails verified and seed org/student row for deterministic multi-surface checks
		await libsql.update(schema.user).set({ emailVerified: true });
		const [teacherRow] = await libsql
			.select()
			.from(schema.user)
			.where(eq(schema.user.email, teacherEmail));
		if (!teacherRow) throw new Error("Missing signed up teacher");

		await libsql
			.insert(schema.organization)
			.values({ id: "org-real-1", name: "Real Academy" });
		await libsql.insert(schema.membership).values({
			id: "mem-real-1",
			orgId: "org-real-1",
			userId: teacherRow.id,
			role: "teacher",
		});
		await libsql.insert(schema.student).values({
			id: "stu-real-1",
			orgId: "org-real-1",
			name: "Real Student",
			email: studentEmail,
			phone: "",
		});

		// 1. Teacher surface: /api/dashboard/reminders
		resetDbMetrics();
		authGetSessionCalls = 0;
		const tMiss = await app.request("/api/dashboard/reminders", {
			headers: { origin: teacherOrigin, cookie: teacherSessionCookie },
		});
		expect(tMiss.status).toBe(200);
		expect(authGetSessionCalls).toBe(1);
		const tMissDbCount = dbExecuteCount;
		expect(tMissDbCount).toBeGreaterThan(0);
		expect(tMiss.headers.get("cache-control")).toBe("private, no-store");
		const tBody1 = await tMiss.json();
		const tCtxCookie = extractCookiePair(tMiss, "__Secure-better-auth.api_ctx");
		expect(tCtxCookie).toBeTruthy();

		resetDbMetrics();
		authGetSessionCalls = 0;
		const tHit = await app.request("/api/dashboard/reminders", {
			headers: {
				origin: teacherOrigin,
				cookie: `${teacherSessionCookie}; ${tCtxCookie}`,
			},
		});
		expect(tHit.status).toBe(200);
		expect(authGetSessionCalls).toBe(0);
		expect(dbExecuteCount).toBeLessThan(tMissDbCount);
		expect(
			executedSqls.some((s) =>
				/\bfrom\s+"?(?:session|user|membership)"?\b/i.test(s),
			),
		).toBe(false);
		expect(await tHit.json()).toEqual(tBody1);

		// 2. Student surface: /api/student/orgs
		resetDbMetrics();
		authGetSessionCalls = 0;
		const sMiss = await app.request("/api/student/orgs", {
			headers: { origin: studentOrigin, cookie: studentSessionCookie },
		});
		expect(sMiss.status).toBe(200);
		expect(authGetSessionCalls).toBe(1);
		const sMissDbCount = dbExecuteCount;
		expect(sMissDbCount).toBeGreaterThan(0);
		expect(sMiss.headers.get("cache-control")).toBe("private, no-store");
		const sBody1 = await sMiss.json();
		const sCtxCookie = extractCookiePair(sMiss, "__Secure-better-auth.api_ctx");
		expect(sCtxCookie).toBeTruthy();

		resetDbMetrics();
		authGetSessionCalls = 0;
		const sHit = await app.request("/api/student/orgs", {
			headers: {
				origin: studentOrigin,
				cookie: `${studentSessionCookie}; ${sCtxCookie}`,
			},
		});
		expect(sHit.status).toBe(200);
		expect(authGetSessionCalls).toBe(0);
		expect(dbExecuteCount).toBeLessThan(sMissDbCount);
		expect(
			executedSqls.some((s) => /\bfrom\s+"?(?:session|user)"?\b/i.test(s)),
		).toBe(false);
		expect(await sHit.json()).toEqual(sBody1);

		// 3. Admin surface: /api/admin/me -> 0 SQL queries on cache hit!
		resetDbMetrics();
		authGetSessionCalls = 0;
		const aMiss = await app.request("/api/admin/me", {
			headers: { origin: adminOrigin, cookie: adminSessionCookie },
		});
		expect(aMiss.status).toBe(200);
		expect(authGetSessionCalls).toBe(1);
		expect(dbExecuteCount).toBeGreaterThan(0);
		expect(aMiss.headers.get("cache-control")).toBe("private, no-store");
		const aBody1 = await aMiss.json();
		const aCtxCookie = extractCookiePair(aMiss, "__Secure-better-auth.api_ctx");
		expect(aCtxCookie).toBeTruthy();

		resetDbMetrics();
		authGetSessionCalls = 0;
		const aHit = await app.request("/api/admin/me", {
			headers: {
				origin: adminOrigin,
				cookie: `${adminSessionCookie}; ${aCtxCookie}`,
			},
		});
		expect(aHit.status).toBe(200);
		expect(authGetSessionCalls).toBe(0);
		expect(dbExecuteCount).toBe(0);
		expect(await aHit.json()).toEqual(aBody1);

		// 4. Real AC-SEC-05: delete teacher session row in DB -> GET & POST /api/mcp-tokens ignore valid api_ctx, return 401 + clear cookie
		await libsql
			.delete(schema.session)
			.where(eq(schema.session.userId, teacherRow.id));
		const mcpGetAfterDelete = await app.request("/api/mcp-tokens", {
			headers: {
				origin: teacherOrigin,
				cookie: `${teacherSessionCookie}; ${tCtxCookie}`,
			},
		});
		expect(mcpGetAfterDelete.status).toBe(401);
		expect(mcpGetAfterDelete.headers.getSetCookie().join("\n")).toContain(
			"Max-Age=0",
		);
		const mcpPostAfterDelete = await app.request("/api/mcp-tokens", {
			method: "POST",
			headers: {
				origin: teacherOrigin,
				"content-type": "application/json",
				cookie: `${teacherSessionCookie}; ${tCtxCookie}`,
			},
			body: JSON.stringify({ name: "Revoked Session Token" }),
		});
		expect(mcpPostAfterDelete.status).toBe(401);
		expect(mcpPostAfterDelete.headers.getSetCookie().join("\n")).toContain(
			"Max-Age=0",
		);
	});
});
