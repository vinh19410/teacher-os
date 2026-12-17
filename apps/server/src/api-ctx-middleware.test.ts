import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { ACCOUNT_ERROR_CODES } from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterEach, describe, expect, test, vi } from "vitest";
import { buildApp, type Db } from "./app";
import {
	API_CTX_TTL_SECONDS,
	type ApiCtxCookieConfig,
	readExactCookie,
	resolveApiCtxCookieNames,
	signApiCtxToken,
} from "./lib/api-ctx-cookie";
import type { SessionUser } from "./session";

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
	await migrate(rawDb, { migrationsFolder: MIGRATIONS_DIR });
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
			/^auth;dur=\d+\.\d+, membership;dur=\d+\.\d+, total;dur=\d+\.\d+$/,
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
			/^auth;dur=\d+\.\d+, membership;dur=0\.0, total;dur=\d+\.\d+$/,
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
			"__Secure-better-auth.api_ctx=; HttpOnly; SameSite=None; Path=/; Max-Age=0",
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
			{ method: "POST", path: "/api/auth/change-password" },
			{ method: "POST", path: "/api/auth/update-user" },
			{ method: "POST", path: "/api/auth/verify-email" },
			{ method: "GET", path: "/api/auth/verify-email" },
			{ method: "POST", path: "/api/auth/revoke-session" },
			{ method: "POST", path: "/api/auth/revoke-sessions" },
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
			expect(apiCtxCookies[0]).toContain(
				"__Secure-better-auth.api_ctx=; HttpOnly; SameSite=None; Path=/; Max-Age=0",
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
});
