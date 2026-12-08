/**
 * Real Better-Auth round-trip under plain node (issue #59, plan phase 1).
 *
 * Unlike kernel.test.ts / readiness.test.ts — which stub the auth seam — this
 * suite boots the REAL better-auth instance over an in-memory libsql database
 * with the real migrations, wired through the same DI seams the E2E boot shim
 * will use: `createAuth(input)` + `getSessionUser(auth, headers)` +
 * `buildApp(deps)`. Proves sign-up → session cookie → org bootstrap persist
 * end-to-end before any browser E2E is written.
 */

import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	createAuth,
	REMEMBER_ME_SESSION_EXPIRES_IN_SECONDS,
} from "@teacher-os/auth";
import { createLogMailer } from "@teacher-os/auth/mail/mailer";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeAll, describe, expect, test } from "vitest";
import { buildApp, type Db } from "./app";
import { getSessionUser } from "./session";

const CORS_ORIGIN = "http://localhost:8001";
const EXPECTED_MAX_AGE_SEC = 30 * 24 * 60 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);

describe("real better-auth round-trip under node", () => {
	let app: ReturnType<typeof buildApp>;
	let libsql: ReturnType<typeof drizzle<typeof schema>>;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		libsql = drizzle(client, { schema });
		await migrate(libsql, { migrationsFolder: MIGRATIONS_DIR });

		const auth = createAuth({
			db: libsql,
			corsOrigin: CORS_ORIGIN,
			studentOrigins: [],
			secret: "test-secret-0123456789abcdef0123456789abcdef",
			baseURL: "http://localhost:8000",
			googleClientId: "test-dummy",
			googleClientSecret: "test-dummy",
			mailer: createLogMailer(),
		});

		app = buildApp({
			getDb: () => libsql as unknown as Db,
			corsOrigin: CORS_ORIGIN,
			getSessionUser: (headers) => getSessionUser(auth, headers),
			authHandler: (req) => auth.handler(req),
		});
	});

	test("sign-up/email returns a better-auth session cookie", async () => {
		const res = await app.request("/api/auth/sign-up/email", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: CORS_ORIGIN,
			},
			body: JSON.stringify({
				name: "E2E Teacher",
				email: `t-${crypto.randomUUID()}@test.local`,
				password: "password-8chars",
			}),
		});
		expect(res.status).toBe(200);

		const setCookies = res.headers.getSetCookie().join("\n");
		expect(setCookies).toContain("better-auth.session_token");
	});

	test("signed-up session reaches /api/kernel and bootstraps an org", async () => {
		const email = `t-${crypto.randomUUID()}@test.local`;
		const signUp = await app.request("/api/auth/sign-up/email", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: CORS_ORIGIN,
			},
			body: JSON.stringify({
				name: "E2E Teacher",
				email,
				password: "password-8chars",
			}),
		});
		expect(signUp.status).toBe(200);

		const token = /better-auth\.session_token=([^;]+)/.exec(
			signUp.headers.getSetCookie().join("\n"),
		)?.[1];
		expect(token).toBeTruthy();

		const kernel = await app.request("/api/kernel", {
			headers: {
				origin: CORS_ORIGIN,
				cookie: `better-auth.session_token=${token}`,
			},
		});
		expect(kernel.status).toBe(200);
		const snapshot = (await kernel.json()) as { classes: unknown[] };
		expect(Array.isArray(snapshot.classes)).toBe(true);
	});

	test("kernel without a session cookie still answers 401", async () => {
		const res = await app.request("/api/kernel", {
			headers: { origin: CORS_ORIGIN },
		});
		expect(res.status).toBe(401);
	});

	test("API call via getSessionUser past updateAge does not silently refresh DB or starve /api/auth/get-session of Set-Cookie", async () => {
		const email = `t-refresh-${crypto.randomUUID()}@test.local`;
		const signUp = await app.request("/api/auth/sign-up/email", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: CORS_ORIGIN,
			},
			body: JSON.stringify({
				name: "Refresh Teacher",
				email,
				password: "password-8chars",
			}),
		});
		expect(signUp.status).toBe(200);

		const signUpSetCookies = signUp.headers.getSetCookie().join("\n");
		expect(signUpSetCookies).toContain(`Max-Age=${EXPECTED_MAX_AGE_SEC}`);
		const token = /better-auth\.session_token=([^;]+)/.exec(
			signUpSetCookies,
		)?.[1];
		expect(token).toBeTruthy();

		const [userRow] = await libsql
			.select()
			.from(schema.user)
			.where(eq(schema.user.email, email));
		if (!userRow) throw new Error("Missing user row");
		const [sessionRow] = await libsql
			.select()
			.from(schema.session)
			.where(eq(schema.session.userId, userRow.id));
		if (!sessionRow) throw new Error("Missing session row");

		// Shift DB expiresAt back by 2 days (> 24h updateAge)
		const shiftedExpiresAt = new Date(
			sessionRow.expiresAt.getTime() - 2 * DAY_MS,
		);
		await libsql
			.update(schema.session)
			.set({ expiresAt: shiftedExpiresAt })
			.where(eq(schema.session.id, sessionRow.id));

		// Speculative or warm /api/kernel call goes through getSessionUser
		const kernelRes = await app.request("/api/kernel", {
			headers: {
				origin: CORS_ORIGIN,
				cookie: `better-auth.session_token=${token}`,
			},
		});
		expect(kernelRes.status).toBe(200);

		const [afterKernel] = await libsql
			.select()
			.from(schema.session)
			.where(eq(schema.session.id, sessionRow.id));
		if (!afterKernel) throw new Error("Missing session row after kernel");
		expect(afterKernel.expiresAt.getTime()).toBe(shiftedExpiresAt.getTime());

		// Subsequent /api/auth/get-session must refresh DB AND emit Set-Cookie
		const beforeGetSession = Date.now();
		const getSessionRes = await app.request("/api/auth/get-session", {
			headers: {
				origin: CORS_ORIGIN,
				cookie: `better-auth.session_token=${token}`,
			},
		});
		expect(getSessionRes.status).toBe(200);

		const getSessionCookies = getSessionRes.headers.getSetCookie().join("\n");
		expect(getSessionCookies).toContain("better-auth.session_token=");
		expect(getSessionCookies).toContain(`Max-Age=${EXPECTED_MAX_AGE_SEC}`);

		const [afterGetSession] = await libsql
			.select()
			.from(schema.session)
			.where(eq(schema.session.id, sessionRow.id));
		if (!afterGetSession) {
			throw new Error("Missing session row after get-session");
		}
		expect(afterGetSession.expiresAt.getTime()).toBeGreaterThanOrEqual(
			beforeGetSession + EXPECTED_MAX_AGE_SEC * 1000 - 5_000,
		);
	});

	test("expired session still receives 401 on /api/kernel with disableRefresh enabled", async () => {
		const email = `t-expired-${crypto.randomUUID()}@test.local`;
		const signUp = await app.request("/api/auth/sign-up/email", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: CORS_ORIGIN,
			},
			body: JSON.stringify({
				name: "Expired Teacher",
				email,
				password: "password-8chars",
			}),
		});
		expect(signUp.status).toBe(200);

		const token = /better-auth\.session_token=([^;]+)/.exec(
			signUp.headers.getSetCookie().join("\n"),
		)?.[1];
		expect(token).toBeTruthy();

		const [userRow] = await libsql
			.select()
			.from(schema.user)
			.where(eq(schema.user.email, email));
		if (!userRow) throw new Error("Missing user row");
		await libsql
			.update(schema.session)
			.set({ expiresAt: new Date(Date.now() - 60_000) })
			.where(eq(schema.session.userId, userRow.id));

		const kernelRes = await app.request("/api/kernel", {
			headers: {
				origin: CORS_ORIGIN,
				cookie: `better-auth.session_token=${token}`,
			},
		});
		expect(kernelRes.status).toBe(401);
	});

	test("rememberMe=true session is untouched by /api/kernel and slides to 400d on /api/auth/get-session", async () => {
		const email = `t-remember-${crypto.randomUUID()}@test.local`;
		const signUp = await app.request("/api/auth/sign-up/email", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: CORS_ORIGIN,
			},
			body: JSON.stringify({
				name: "Remember Teacher",
				email,
				password: "password-8chars",
			}),
		});
		expect(signUp.status).toBe(200);

		const signIn = await app.request("/api/auth/sign-in/email", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: CORS_ORIGIN,
			},
			body: JSON.stringify({
				email,
				password: "password-8chars",
				rememberMe: true,
			}),
		});
		expect(signIn.status).toBe(200);
		const signInSetCookies = signIn.headers.getSetCookie().join("\n");
		expect(signInSetCookies).toContain(
			`Max-Age=${REMEMBER_ME_SESSION_EXPIRES_IN_SECONDS}`,
		);
		const token = /better-auth\.session_token=([^;]+)/.exec(
			signInSetCookies,
		)?.[1];
		expect(token).toBeTruthy();

		const [userRow] = await libsql
			.select()
			.from(schema.user)
			.where(eq(schema.user.email, email));
		if (!userRow) throw new Error("Missing user row");
		const sessions = await libsql
			.select()
			.from(schema.session)
			.where(eq(schema.session.userId, userRow.id));
		const rememberedRow = sessions.find((s) => s.rememberMe);
		if (!rememberedRow) throw new Error("Missing rememberMe session row");

		const shiftedExpiresAt = new Date(
			rememberedRow.expiresAt.getTime() - 2 * DAY_MS,
		);
		await libsql
			.update(schema.session)
			.set({ expiresAt: shiftedExpiresAt })
			.where(eq(schema.session.id, rememberedRow.id));

		const kernelRes = await app.request("/api/kernel", {
			headers: {
				origin: CORS_ORIGIN,
				cookie: `better-auth.session_token=${token}`,
			},
		});
		expect(kernelRes.status).toBe(200);
		const [afterKernel] = await libsql
			.select()
			.from(schema.session)
			.where(eq(schema.session.id, rememberedRow.id));
		expect(afterKernel?.expiresAt.getTime()).toBe(shiftedExpiresAt.getTime());

		const beforeGetSession = Date.now();
		const getSessionRes = await app.request("/api/auth/get-session", {
			headers: {
				origin: CORS_ORIGIN,
				cookie: `better-auth.session_token=${token}`,
			},
		});
		expect(getSessionRes.status).toBe(200);
		const gsCookies = getSessionRes.headers.getSetCookie().join("\n");
		expect(gsCookies).toContain(
			`Max-Age=${REMEMBER_ME_SESSION_EXPIRES_IN_SECONDS}`,
		);

		const [afterGetSession] = await libsql
			.select()
			.from(schema.session)
			.where(eq(schema.session.id, rememberedRow.id));
		expect(afterGetSession?.expiresAt.getTime()).toBeGreaterThanOrEqual(
			beforeGetSession + REMEMBER_ME_SESSION_EXPIRES_IN_SECONDS * 1000 - 5_000,
		);
	});
});
