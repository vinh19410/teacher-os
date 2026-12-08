import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { desc, eq, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import {
	type Auth,
	createAuth,
	REMEMBER_ME_SESSION_EXPIRES_IN_SECONDS,
	SESSION_EXPIRES_IN_SECONDS,
	SESSION_UPDATE_AGE_SECONDS,
} from "./index";
import type { Mailer, MailInput } from "./mail/mailer";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);

const API_ORIGIN = "https://api.msmy.io.vn";
const LMS_ORIGIN = "https://lms.msmy.io.vn";
const STANDALONE_TEACHER_ORIGIN = "https://app.msmy.io.vn";
const COOKIE_DOMAIN = ".msmy.io.vn";
const DAY_MS = 24 * 60 * 60 * 1000;
const EXPECTED_EXPIRES_IN_SEC = 30 * 24 * 60 * 60; // 2_592_000 (30 days)
const EXPECTED_EXPIRES_IN_MS = EXPECTED_EXPIRES_IN_SEC * 1000;
const EXPECTED_REMEMBER_EXPIRES_IN_SEC = 400 * 24 * 60 * 60; // 34_560_000 (400 days)
const EXPECTED_REMEMBER_EXPIRES_IN_MS = EXPECTED_REMEMBER_EXPIRES_IN_SEC * 1000;

let rawClient: Client;
let db: ReturnType<typeof drizzle<typeof schema>>;
let sendMock: ReturnType<typeof vi.fn<(input: MailInput) => Promise<void>>>;
let auth: Auth;

beforeAll(async () => {
	rawClient = createClient({ url: "file::memory:" });
	db = drizzle(rawClient, { schema });
	await migrate(db, { migrationsFolder: MIGRATIONS_DIR });

	sendMock = vi.fn<(input: MailInput) => Promise<void>>(async () => undefined);
	auth = createAuth({
		db,
		corsOrigin: [LMS_ORIGIN],
		unifiedOrigins: [LMS_ORIGIN],
		secret: "session-lifetime-test-secret-0123456789abcdef0123456789",
		baseURL: API_ORIGIN,
		cookieDomain: COOKIE_DOMAIN,
		googleClientId: "test-dummy",
		googleClientSecret: "test-dummy",
		mailer: { send: sendMock } satisfies Mailer,
	});
}, 30_000);

afterAll(() => {
	rawClient?.close();
});

function extractSessionCookiePair(res: Response): {
	cookieHeader: string;
	rawSetCookie: string;
} {
	const entries = res.headers.getSetCookie();
	const rawSetCookie = entries.find((c) =>
		c.startsWith("__Secure-better-auth.session_token="),
	);
	if (!rawSetCookie) {
		throw new Error(
			`Missing __Secure-better-auth.session_token Set-Cookie in: ${entries.join(" | ")}`,
		);
	}
	const cookieHeader = rawSetCookie.split(";")[0] ?? "";
	return { cookieHeader, rawSetCookie };
}

async function signUpStudent(email: string, password = "password-8chars") {
	const res = await auth.handler(
		new Request(`${API_ORIGIN}/api/auth/sign-up/email`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: LMS_ORIGIN,
			},
			body: JSON.stringify({
				name: "Session User",
				email,
				password,
			}),
		}),
	);
	expect(res.status).toBe(200);
	return res;
}

async function findUserAndSession(email: string) {
	const [userRow] = await db
		.select()
		.from(schema.user)
		.where(eq(schema.user.email, email));
	if (!userRow) throw new Error(`Missing user row for ${email}`);

	const sessions = await db
		.select()
		.from(schema.session)
		.where(eq(schema.session.userId, userRow.id));
	const sessionRow = sessions[0];
	if (!sessionRow) throw new Error(`Missing session row for ${email}`);
	return { userRow, sessionRow, sessions };
}

describe("session lifetime & sliding cookie refresh", () => {
	test("exports 30d expiresIn and 24h updateAge constants", () => {
		expect(SESSION_EXPIRES_IN_SECONDS).toBe(EXPECTED_EXPIRES_IN_SEC);
		expect(SESSION_UPDATE_AGE_SECONDS).toBe(24 * 60 * 60);
	});

	test("sign-up and sign-in emit 30-day Max-Age=2592000 cookie and persist ~30d DB expiresAt", async () => {
		const email = `session-30d-${crypto.randomUUID()}@example.com`;
		const beforeSignUp = Date.now();
		const signUpRes = await signUpStudent(email);
		const afterSignUp = Date.now();

		const { rawSetCookie } = extractSessionCookiePair(signUpRes);
		expect(rawSetCookie).toContain(`Max-Age=${EXPECTED_EXPIRES_IN_SEC}`);

		const { sessionRow, sessions } = await findUserAndSession(email);
		expect(sessions).toHaveLength(1);
		const dbExpiresMs = sessionRow.expiresAt.getTime();
		expect(dbExpiresMs).toBeGreaterThanOrEqual(
			beforeSignUp + EXPECTED_EXPIRES_IN_MS - 5_000,
		);
		expect(dbExpiresMs).toBeLessThanOrEqual(
			afterSignUp + EXPECTED_EXPIRES_IN_MS + 5_000,
		);

		const signInRes = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: LMS_ORIGIN,
				},
				body: JSON.stringify({
					email,
					password: "password-8chars",
				}),
			}),
		);
		expect(signInRes.status).toBe(200);
		const { rawSetCookie: signInSetCookie } =
			extractSessionCookiePair(signInRes);
		expect(signInSetCookie).toContain(`Max-Age=${EXPECTED_EXPIRES_IN_SEC}`);
	});

	test("GET /api/auth/get-session within 24h updateAge does not write DB or emit Set-Cookie", async () => {
		const email = `within-24h-${crypto.randomUUID()}@example.com`;
		const signUpRes = await signUpStudent(email);
		const { cookieHeader } = extractSessionCookiePair(signUpRes);
		const { userRow, sessionRow } = await findUserAndSession(email);

		// Simulate 12 hours elapsed since creation (12h elapsed < 24h updateAge)
		const twelveHoursBack = new Date(
			sessionRow.expiresAt.getTime() - 12 * 60 * 60 * 1000,
		);
		await db
			.update(schema.session)
			.set({ expiresAt: twelveHoursBack })
			.where(eq(schema.session.id, sessionRow.id));

		const getSessionRes = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/get-session`, {
				headers: {
					origin: LMS_ORIGIN,
					cookie: cookieHeader,
				},
			}),
		);
		expect(getSessionRes.status).toBe(200);
		const body = (await getSessionRes.json()) as {
			user?: { id: string };
		} | null;
		expect(body?.user?.id).toBe(userRow.id);
		expect(getSessionRes.headers.getSetCookie()).toHaveLength(0);

		const [afterRow] = await db
			.select()
			.from(schema.session)
			.where(eq(schema.session.id, sessionRow.id));
		if (!afterRow) throw new Error("Expected session row to remain");
		expect(afterRow.expiresAt.getTime()).toBe(twelveHoursBack.getTime());
	});

	test("GET /api/auth/get-session past 24h updateAge extends DB expiresAt to ~30d and emits Set-Cookie", async () => {
		const email = `past-24h-${crypto.randomUUID()}@example.com`;
		const signUpRes = await signUpStudent(email);
		const { cookieHeader } = extractSessionCookiePair(signUpRes);
		const { sessionRow } = await findUserAndSession(email);

		// Simulate 2 days elapsed (2 days elapsed > 24h updateAge)
		const twoDaysBack = new Date(sessionRow.expiresAt.getTime() - 2 * DAY_MS);
		await db
			.update(schema.session)
			.set({ expiresAt: twoDaysBack })
			.where(eq(schema.session.id, sessionRow.id));

		const beforeRefresh = Date.now();
		const getSessionRes = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/get-session`, {
				headers: {
					origin: LMS_ORIGIN,
					cookie: cookieHeader,
				},
			}),
		);
		const afterRefresh = Date.now();
		expect(getSessionRes.status).toBe(200);

		const { rawSetCookie } = extractSessionCookiePair(getSessionRes);
		expect(rawSetCookie).toContain(`Max-Age=${EXPECTED_EXPIRES_IN_SEC}`);

		const [afterRow] = await db
			.select()
			.from(schema.session)
			.where(eq(schema.session.id, sessionRow.id));
		if (!afterRow) throw new Error("Expected session row after refresh");
		expect(afterRow.expiresAt.getTime()).toBeGreaterThanOrEqual(
			beforeRefresh + EXPECTED_EXPIRES_IN_MS - 5_000,
		);
		expect(afterRow.expiresAt.getTime()).toBeLessThanOrEqual(
			afterRefresh + EXPECTED_EXPIRES_IN_MS + 5_000,
		);
	});

	test("legacy 7-day session upgrades seamlessly to 30d DB expiresAt and cookie Max-Age on first get-session", async () => {
		const email = `legacy-7d-${crypto.randomUUID()}@example.com`;
		const signUpRes = await signUpStudent(email);
		const { cookieHeader } = extractSessionCookiePair(signUpRes);
		const { sessionRow } = await findUserAndSession(email);

		// Simulate a legacy 7-day session with ~6.9 days remaining
		const legacyExpiresAt = new Date(Date.now() + 6.9 * DAY_MS);
		await db
			.update(schema.session)
			.set({ expiresAt: legacyExpiresAt })
			.where(eq(schema.session.id, sessionRow.id));

		const beforeRefresh = Date.now();
		const getSessionRes = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/get-session`, {
				headers: {
					origin: LMS_ORIGIN,
					cookie: cookieHeader,
				},
			}),
		);
		expect(getSessionRes.status).toBe(200);

		const { rawSetCookie } = extractSessionCookiePair(getSessionRes);
		expect(rawSetCookie).toContain(`Max-Age=${EXPECTED_EXPIRES_IN_SEC}`);

		const [upgradedRow] = await db
			.select()
			.from(schema.session)
			.where(eq(schema.session.id, sessionRow.id));
		if (!upgradedRow) throw new Error("Expected upgraded session row");
		expect(upgradedRow.expiresAt.getTime()).toBeGreaterThanOrEqual(
			beforeRefresh + EXPECTED_EXPIRES_IN_MS - 5_000,
		);
	});

	test("expired session returns null, deletes DB session row, and expires browser cookie", async () => {
		const email = `expired-${crypto.randomUUID()}@example.com`;
		const signUpRes = await signUpStudent(email);
		const { cookieHeader } = extractSessionCookiePair(signUpRes);
		const { sessionRow } = await findUserAndSession(email);

		await db
			.update(schema.session)
			.set({ expiresAt: new Date(Date.now() - 60_000) })
			.where(eq(schema.session.id, sessionRow.id));

		const getSessionRes = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/get-session`, {
				headers: {
					origin: LMS_ORIGIN,
					cookie: cookieHeader,
				},
			}),
		);
		expect(getSessionRes.status).toBe(200);
		expect(await getSessionRes.json()).toBeNull();

		const setCookies = getSessionRes.headers.getSetCookie().join("\n");
		expect(setCookies).toContain("__Secure-better-auth.session_token=;");
		expect(setCookies).toContain("Max-Age=0");

		const remaining = await db
			.select()
			.from(schema.session)
			.where(eq(schema.session.id, sessionRow.id));
		expect(remaining).toHaveLength(0);
	});

	test("email verification and password reset tokens remain 1 hour (3600s)", async () => {
		sendMock.mockClear();
		const email = `short-tokens-${crypto.randomUUID()}@example.com`;
		await signUpStudent(email);

		const verifyMail = sendMock.mock.calls
			.map((c) => c[0])
			.find((m) => m.to === email);
		if (!verifyMail) throw new Error("Expected verification email");
		const verifyTokenMatch = /token=([^&\s]+)/.exec(verifyMail.text);
		const rawVerifyToken = verifyTokenMatch?.[1];
		if (!rawVerifyToken) throw new Error("Expected verification JWT token");
		const payloadB64 = rawVerifyToken.split(".")[1];
		if (!payloadB64) throw new Error("Expected JWT payload segment");
		const payload = JSON.parse(
			Buffer.from(payloadB64, "base64url").toString("utf8"),
		) as { iat: number; exp: number };
		expect(payload.exp - payload.iat).toBe(3600);

		const beforeReset = Date.now();
		const resetRes = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/request-password-reset`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: LMS_ORIGIN,
				},
				body: JSON.stringify({
					email,
					redirectTo: `${LMS_ORIGIN}/reset-password`,
				}),
			}),
		);
		const afterReset = Date.now();
		expect(resetRes.status).toBe(200);

		const [resetRow] = await db
			.select()
			.from(schema.verification)
			.where(like(schema.verification.identifier, "reset-password:%"))
			.orderBy(desc(schema.verification.createdAt))
			.limit(1);
		if (!resetRow) throw new Error("Expected reset-password verification row");
		const resetExpiresMs = resetRow.expiresAt.getTime();
		expect(resetExpiresMs).toBeGreaterThanOrEqual(
			beforeReset + 3600_000 - 5_000,
		);
		expect(resetExpiresMs).toBeLessThanOrEqual(afterReset + 3600_000 + 5_000);
	});
});

function extractAllSessionTokenCookies(res: Response): string[] {
	return res.headers
		.getSetCookie()
		.filter((c) => c.startsWith("__Secure-better-auth.session_token="));
}

function createAuthForTest(opts?: {
	unifiedOrigins?: string[];
	corsOrigin?: string[];
	studentOrigins?: string[];
}) {
	return createAuth({
		db,
		corsOrigin: opts?.corsOrigin ?? [LMS_ORIGIN],
		unifiedOrigins: opts?.unifiedOrigins ?? [LMS_ORIGIN],
		studentOrigins: opts?.studentOrigins ?? [],
		secret: "session-lifetime-test-secret-0123456789abcdef0123456789",
		baseURL: API_ORIGIN,
		cookieDomain: COOKIE_DOMAIN,
		googleClientId: "test-dummy",
		googleClientSecret: "test-dummy",
		mailer: { send: sendMock } satisfies Mailer,
	});
}

async function runGoogleOAuthSignIn(
	targetAuth: Auth,
	opts: {
		email: string;
		origin?: string;
		additionalData?: Record<string, unknown>;
	},
): Promise<Response> {
	const origin = opts.origin ?? LMS_ORIGIN;
	const initRes = await targetAuth.handler(
		new Request(`${API_ORIGIN}/api/auth/sign-in/social`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin,
			},
			body: JSON.stringify({
				provider: "google",
				callbackURL: `${origin}/`,
				...(opts.additionalData ? { additionalData: opts.additionalData } : {}),
			}),
		}),
	);
	expect(initRes.status).toBe(200);
	const initBody = (await initRes.json()) as { url?: string };
	const state = new URL(initBody.url ?? "").searchParams.get("state");
	expect(state).toBeTruthy();
	const initCookies = initRes.headers
		.getSetCookie()
		.map((c) => c.split(";")[0])
		.filter(Boolean)
		.join("; ");

	const originalFetch = globalThis.fetch;
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			if (url.includes("oauth2.googleapis.com/token")) {
				const header = Buffer.from(
					JSON.stringify({ alg: "RS256", typ: "JWT" }),
				).toString("base64url");
				const payload = Buffer.from(
					JSON.stringify({
						iss: "https://accounts.google.com",
						aud: "test-dummy",
						sub: `google-${opts.email.toLowerCase()}`,
						email: opts.email,
						email_verified: true,
						name: "Google Remember User",
						iat: Math.floor(Date.now() / 1000),
						exp: Math.floor(Date.now() / 1000) + 3600,
					}),
				).toString("base64url");
				return new Response(
					JSON.stringify({
						access_token: "fake-google-access-token",
						id_token: `${header}.${payload}.fake-signature`,
						token_type: "Bearer",
						expires_in: 3600,
						scope: "openid email profile",
					}),
					{
						status: 200,
						headers: { "content-type": "application/json" },
					},
				);
			}
			if (url.includes("userinfo")) {
				return new Response(
					JSON.stringify({
						sub: `google-${opts.email.toLowerCase()}`,
						id: `google-${opts.email.toLowerCase()}`,
						email: opts.email,
						email_verified: true,
						verified_email: true,
						name: "Google Remember User",
					}),
					{
						status: 200,
						headers: { "content-type": "application/json" },
					},
				);
			}
			return originalFetch(input);
		}),
	);

	try {
		return await targetAuth.handler(
			new Request(
				`${API_ORIGIN}/api/auth/callback/google?code=fake-code&state=${encodeURIComponent(state as string)}`,
				{
					method: "GET",
					headers: initCookies ? { cookie: initCookies } : {},
				},
			),
		);
	} finally {
		vi.unstubAllGlobals();
	}
}

describe("rememberMe dual session lifetime (400d vs 30d)", () => {
	test("exports 400d REMEMBER_ME_SESSION_EXPIRES_IN_SECONDS constant", () => {
		expect(REMEMBER_ME_SESSION_EXPIRES_IN_SECONDS).toBe(
			EXPECTED_REMEMBER_EXPIRES_IN_SEC,
		);
	});

	test("email sign-in with rememberMe=true sets 400d cookie & DB on unified and standalone origins", async () => {
		const email = `rem-email-true-${crypto.randomUUID()}@example.com`;
		await signUpStudent(email);

		// Sign-up itself stays 30d with rememberMe=false
		const afterSignUp = await findUserAndSession(email);
		expect(afterSignUp.sessionRow.rememberMe).toBe(false);

		// Unified origin
		const beforeTrue = Date.now();
		const resTrue = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: LMS_ORIGIN,
				},
				body: JSON.stringify({
					email,
					password: "password-8chars",
					rememberMe: true,
				}),
			}),
		);
		const afterTrue = Date.now();
		expect(resTrue.status).toBe(200);
		const tokenCookies = extractAllSessionTokenCookies(resTrue);
		expect(tokenCookies).toHaveLength(1);
		expect(tokenCookies[0]).toContain(
			`Max-Age=${EXPECTED_REMEMBER_EXPIRES_IN_SEC}`,
		);
		expect(resTrue.headers.getSetCookie().join("\n")).not.toContain(
			"dont_remember",
		);

		const { sessions } = await findUserAndSession(email);
		const rememberedRows = sessions.filter((s) => s.rememberMe);
		expect(rememberedRows).toHaveLength(1);
		const remMs = rememberedRows[0]?.expiresAt.getTime() ?? 0;
		expect(remMs).toBeGreaterThanOrEqual(
			beforeTrue + EXPECTED_REMEMBER_EXPIRES_IN_MS - 5_000,
		);
		expect(remMs).toBeLessThanOrEqual(
			afterTrue + EXPECTED_REMEMBER_EXPIRES_IN_MS + 5_000,
		);

		// Standalone origin
		const standaloneAuth = createAuthForTest({
			corsOrigin: [STANDALONE_TEACHER_ORIGIN],
			unifiedOrigins: [],
			studentOrigins: [],
		});
		const teacherEmail = `rem-standalone-${crypto.randomUUID()}@example.com`;
		const suTeacher = await standaloneAuth.handler(
			new Request(`${API_ORIGIN}/api/auth/sign-up/email`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: STANDALONE_TEACHER_ORIGIN,
				},
				body: JSON.stringify({
					name: "Standalone Teacher",
					email: teacherEmail,
					password: "password-8chars",
				}),
			}),
		);
		expect(suTeacher.status).toBe(200);

		const siStandalone = await standaloneAuth.handler(
			new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: STANDALONE_TEACHER_ORIGIN,
				},
				body: JSON.stringify({
					email: teacherEmail,
					password: "password-8chars",
					rememberMe: true,
				}),
			}),
		);
		expect(siStandalone.status).toBe(200);
		const standaloneCookies = extractAllSessionTokenCookies(siStandalone);
		expect(standaloneCookies).toHaveLength(1);
		expect(standaloneCookies[0]).toContain(
			`Max-Age=${EXPECTED_REMEMBER_EXPIRES_IN_SEC}`,
		);
	});

	test("email sign-in with rememberMe=false or omitted keeps 30d cookie & DB without dont_remember", async () => {
		const email = `rem-email-false-${crypto.randomUUID()}@example.com`;
		await signUpStudent(email);

		for (const payload of [
			{ email, password: "password-8chars", rememberMe: false },
			{ email, password: "password-8chars" },
		]) {
			const before = Date.now();
			const res = await auth.handler(
				new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
					method: "POST",
					headers: {
						"content-type": "application/json",
						origin: LMS_ORIGIN,
					},
					body: JSON.stringify(payload),
				}),
			);
			const after = Date.now();
			expect(res.status).toBe(200);
			const tokenCookies = extractAllSessionTokenCookies(res);
			expect(tokenCookies).toHaveLength(1);
			expect(tokenCookies[0]).toContain(`Max-Age=${EXPECTED_EXPIRES_IN_SEC}`);
			expect(res.headers.getSetCookie().join("\n")).not.toContain(
				"dont_remember",
			);

			const { sessions } = await findUserAndSession(email);
			const latest = sessions.at(-1);
			expect(latest?.rememberMe).toBe(false);
			const expMs = latest?.expiresAt.getTime() ?? 0;
			expect(expMs).toBeGreaterThanOrEqual(
				before + EXPECTED_EXPIRES_IN_MS - 5_000,
			);
			expect(expMs).toBeLessThanOrEqual(after + EXPECTED_EXPIRES_IN_MS + 5_000);
		}
	});

	test("Google OAuth sign-in honors boolean additionalData.rememberMe and preserves cleared state cookie", async () => {
		const emailTrue = `rem-oauth-true-${crypto.randomUUID()}@example.com`;
		const beforeTrue = Date.now();
		const cbTrue = await runGoogleOAuthSignIn(auth, {
			email: emailTrue,
			additionalData: { rememberMe: true },
		});
		expect(cbTrue.status).toBe(302);
		const cbTrueCookies = cbTrue.headers.getSetCookie();
		expect(
			cbTrueCookies.some((c) =>
				c.startsWith("__Secure-better-auth.state=; Max-Age=0"),
			),
		).toBe(true);
		const trueSessionCookies = extractAllSessionTokenCookies(cbTrue);
		expect(trueSessionCookies).toHaveLength(1);
		expect(trueSessionCookies[0]).toContain(
			`Max-Age=${EXPECTED_REMEMBER_EXPIRES_IN_SEC}`,
		);
		const trueRow = (await findUserAndSession(emailTrue)).sessionRow;
		expect(trueRow.rememberMe).toBe(true);
		expect(trueRow.expiresAt.getTime()).toBeGreaterThanOrEqual(
			beforeTrue + EXPECTED_REMEMBER_EXPIRES_IN_MS - 5_000,
		);

		const emailFalse = `rem-oauth-false-${crypto.randomUUID()}@example.com`;
		const cbFalse = await runGoogleOAuthSignIn(auth, {
			email: emailFalse,
			additionalData: { rememberMe: false },
		});
		expect(cbFalse.status).toBe(302);
		const falseSessionCookies = extractAllSessionTokenCookies(cbFalse);
		expect(falseSessionCookies).toHaveLength(1);
		expect(falseSessionCookies[0]).toContain(
			`Max-Age=${EXPECTED_EXPIRES_IN_SEC}`,
		);
		expect((await findUserAndSession(emailFalse)).sessionRow.rememberMe).toBe(
			false,
		);

		// Non-boolean truthy string fails safe to false (30d)
		const emailSpoof = `rem-oauth-spoof-${crypto.randomUUID()}@example.com`;
		const cbSpoof = await runGoogleOAuthSignIn(auth, {
			email: emailSpoof,
			additionalData: { rememberMe: "true" },
		});
		expect(cbSpoof.status).toBe(302);
		const spoofSessionCookies = extractAllSessionTokenCookies(cbSpoof);
		expect(spoofSessionCookies).toHaveLength(1);
		expect(spoofSessionCookies[0]).toContain(
			`Max-Age=${EXPECTED_EXPIRES_IN_SEC}`,
		);
		expect((await findUserAndSession(emailSpoof)).sessionRow.rememberMe).toBe(
			false,
		);
	});

	test("sliding refresh for rememberMe=true skips <24h, slides >24h & Day 375 to 400d, and respects disableRefresh", async () => {
		const email = `rem-slide-${crypto.randomUUID()}@example.com`;
		await signUpStudent(email);
		const signInRes = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: LMS_ORIGIN,
				},
				body: JSON.stringify({
					email,
					password: "password-8chars",
					rememberMe: true,
				}),
			}),
		);
		expect(signInRes.status).toBe(200);
		const { cookieHeader } = extractSessionCookiePair(signInRes);
		const { sessions } = await findUserAndSession(email);
		const sessionRow = sessions.find((s) => s.rememberMe);
		if (!sessionRow) throw new Error("Expected rememberMe session row");

		// 1. Within 24h (12h elapsed) -> 0 Set-Cookie, 0 DB write
		const twelveHoursBack = new Date(
			sessionRow.expiresAt.getTime() - 12 * 60 * 60 * 1000,
		);
		await db
			.update(schema.session)
			.set({ expiresAt: twelveHoursBack })
			.where(eq(schema.session.id, sessionRow.id));

		const gsWithin = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/get-session`, {
				headers: { origin: LMS_ORIGIN, cookie: cookieHeader },
			}),
		);
		expect(gsWithin.status).toBe(200);
		expect(gsWithin.headers.getSetCookie()).toHaveLength(0);
		const [afterWithin] = await db
			.select()
			.from(schema.session)
			.where(eq(schema.session.id, sessionRow.id));
		expect(afterWithin?.expiresAt.getTime()).toBe(twelveHoursBack.getTime());

		// 2. Past 24h (2 days elapsed) -> disableRefresh=true (both query param and API) does NOT write DB
		const twoDaysBack = new Date(sessionRow.expiresAt.getTime() - 2 * DAY_MS);
		await db
			.update(schema.session)
			.set({ expiresAt: twoDaysBack })
			.where(eq(schema.session.id, sessionRow.id));

		const gsNoRefreshHttp = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/get-session?disableRefresh=true`, {
				headers: { origin: LMS_ORIGIN, cookie: cookieHeader },
			}),
		);
		expect(gsNoRefreshHttp.status).toBe(200);
		expect(gsNoRefreshHttp.headers.getSetCookie()).toHaveLength(0);
		const apiNoRefresh = await auth.api.getSession({
			headers: new Headers({ origin: LMS_ORIGIN, cookie: cookieHeader }),
			query: { disableRefresh: true },
		});
		expect(apiNoRefresh?.session?.id).toBe(sessionRow.id);
		const [afterNoRefresh] = await db
			.select()
			.from(schema.session)
			.where(eq(schema.session.id, sessionRow.id));
		expect(afterNoRefresh?.expiresAt.getTime()).toBe(twoDaysBack.getTime());

		// 3. Normal GET /api/auth/get-session past 24h slides DB + JSON + Set-Cookie to ~400d
		const beforeSlide = Date.now();
		const gsSlide = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/get-session`, {
				headers: { origin: LMS_ORIGIN, cookie: cookieHeader },
			}),
		);
		expect(gsSlide.status).toBe(200);
		const slideCookies = extractAllSessionTokenCookies(gsSlide);
		expect(slideCookies).toHaveLength(1);
		expect(slideCookies[0]).toContain(
			`Max-Age=${EXPECTED_REMEMBER_EXPIRES_IN_SEC}`,
		);
		const slideJson = (await gsSlide.json()) as {
			session?: { expiresAt?: string };
		};
		expect(
			new Date(slideJson.session?.expiresAt ?? 0).getTime(),
		).toBeGreaterThanOrEqual(
			beforeSlide + EXPECTED_REMEMBER_EXPIRES_IN_MS - 5_000,
		);

		// 4. Day 375 recovery (25 days remaining triggers Better-Auth 30d window too) -> stays single 400d cookie & DB
		await db
			.update(schema.session)
			.set({ expiresAt: new Date(Date.now() + 25 * DAY_MS) })
			.where(eq(schema.session.id, sessionRow.id));

		const beforeDay375 = Date.now();
		const gsDay375 = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/get-session`, {
				headers: { origin: LMS_ORIGIN, cookie: cookieHeader },
			}),
		);
		expect(gsDay375.status).toBe(200);
		const day375Cookies = extractAllSessionTokenCookies(gsDay375);
		expect(day375Cookies).toHaveLength(1);
		expect(day375Cookies[0]).toContain(
			`Max-Age=${EXPECTED_REMEMBER_EXPIRES_IN_SEC}`,
		);
		const [afterDay375] = await db
			.select()
			.from(schema.session)
			.where(eq(schema.session.id, sessionRow.id));
		expect(afterDay375?.expiresAt.getTime()).toBeGreaterThanOrEqual(
			beforeDay375 + EXPECTED_REMEMBER_EXPIRES_IN_MS - 5_000,
		);
	});

	test("sign-out and password reset immediately revoke rememberMe=true sessions", async () => {
		const email = `rem-revoke-${crypto.randomUUID()}@example.com`;
		await signUpStudent(email);

		const si1 = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
				method: "POST",
				headers: { "content-type": "application/json", origin: LMS_ORIGIN },
				body: JSON.stringify({
					email,
					password: "password-8chars",
					rememberMe: true,
				}),
			}),
		);
		const { cookieHeader: cookie1 } = extractSessionCookiePair(si1);

		const signOutRes = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/sign-out`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: LMS_ORIGIN,
					cookie: cookie1,
				},
				body: "{}",
			}),
		);
		expect(signOutRes.status).toBe(200);
		expect(signOutRes.headers.getSetCookie().join("\n")).toContain("Max-Age=0");
		const afterSignOut = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/get-session`, {
				headers: { origin: LMS_ORIGIN, cookie: cookie1 },
			}),
		);
		expect(await afterSignOut.json()).toBeNull();

		// Now sign in again with rememberMe=true and reset password
		const si2 = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
				method: "POST",
				headers: { "content-type": "application/json", origin: LMS_ORIGIN },
				body: JSON.stringify({
					email,
					password: "password-8chars",
					rememberMe: true,
				}),
			}),
		);
		const { cookieHeader: cookie2 } = extractSessionCookiePair(si2);

		sendMock.mockClear();
		const reqReset = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/request-password-reset`, {
				method: "POST",
				headers: { "content-type": "application/json", origin: LMS_ORIGIN },
				body: JSON.stringify({
					email,
					redirectTo: `${LMS_ORIGIN}/reset-password`,
				}),
			}),
		);
		expect(reqReset.status).toBe(200);
		const resetMail = sendMock.mock.calls
			.map((c) => c[0])
			.find((m) => m.to === email);
		const mailedUrl = resetMail?.text.match(/^https?:\/\/\S+$/m)?.[0];
		expect(mailedUrl).toBeTruthy();
		const resetCallback = await auth.handler(new Request(mailedUrl as string));
		expect(resetCallback.status).toBe(302);
		const resetToken = new URL(
			resetCallback.headers.get("location") as string,
		).searchParams.get("token");
		expect(resetToken).toBeTruthy();

		const resetRes = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/reset-password`, {
				method: "POST",
				headers: { "content-type": "application/json", origin: LMS_ORIGIN },
				body: JSON.stringify({
					token: resetToken,
					newPassword: "new-password-8chars",
				}),
			}),
		);
		expect(resetRes.status).toBe(200);

		const afterReset = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/get-session`, {
				headers: { origin: LMS_ORIGIN, cookie: cookie2 },
			}),
		);
		expect(await afterReset.json()).toBeNull();
	});

	test("concurrent sign-in requests with rememberMe=true and rememberMe=false remain isolated", async () => {
		const emailA = `rem-conc-a-${crypto.randomUUID()}@example.com`;
		const emailB = `rem-conc-b-${crypto.randomUUID()}@example.com`;
		await signUpStudent(emailA);
		await signUpStudent(emailB);

		const [resTrue, resFalse] = await Promise.all([
			auth.handler(
				new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
					method: "POST",
					headers: { "content-type": "application/json", origin: LMS_ORIGIN },
					body: JSON.stringify({
						email: emailA,
						password: "password-8chars",
						rememberMe: true,
					}),
				}),
			),
			auth.handler(
				new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
					method: "POST",
					headers: { "content-type": "application/json", origin: LMS_ORIGIN },
					body: JSON.stringify({
						email: emailB,
						password: "password-8chars",
						rememberMe: false,
					}),
				}),
			),
		]);

		expect(resTrue.status).toBe(200);
		expect(resFalse.status).toBe(200);
		expect(extractAllSessionTokenCookies(resTrue)[0]).toContain(
			`Max-Age=${EXPECTED_REMEMBER_EXPIRES_IN_SEC}`,
		);
		expect(extractAllSessionTokenCookies(resFalse)[0]).toContain(
			`Max-Age=${EXPECTED_EXPIRES_IN_SEC}`,
		);
	});

	test("role mismatch on standalone origin still rejects rememberMe=true with 403 ROLE_MISMATCH", async () => {
		const studentEmail = `rem-mismatch-${crypto.randomUUID()}@example.com`;
		await signUpStudent(studentEmail);

		const standaloneAuth = createAuthForTest({
			corsOrigin: [STANDALONE_TEACHER_ORIGIN],
			unifiedOrigins: [],
			studentOrigins: [],
		});
		const res = await standaloneAuth.handler(
			new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: STANDALONE_TEACHER_ORIGIN,
				},
				body: JSON.stringify({
					email: studentEmail,
					password: "password-8chars",
					rememberMe: true,
				}),
			}),
		);
		expect(res.status).toBe(403);
		const body = (await res.json()) as { code?: string };
		expect(body.code).toBe("ROLE_MISMATCH");
	});

	test("get-session skips Set-Cookie when session row is deleted concurrently before updateSession", async () => {
		const email = `rem-race-${crypto.randomUUID()}@example.com`;
		await signUpStudent(email);
		const siRes = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
				method: "POST",
				headers: { "content-type": "application/json", origin: LMS_ORIGIN },
				body: JSON.stringify({
					email,
					password: "password-8chars",
					rememberMe: true,
				}),
			}),
		);
		expect(siRes.status).toBe(200);
		const { cookieHeader } = extractSessionCookiePair(siRes);
		const { sessions } = await findUserAndSession(email);
		const rememberedRow = sessions.find((s) => s.rememberMe);
		if (!rememberedRow) throw new Error("Expected remembered session");

		await db
			.update(schema.session)
			.set({
				expiresAt: new Date(rememberedRow.expiresAt.getTime() - 2 * DAY_MS),
			})
			.where(eq(schema.session.id, rememberedRow.id));

		const ctx = await auth.$context;
		const origUpdate = ctx.internalAdapter.updateSession.bind(
			ctx.internalAdapter,
		);
		const updateSpy = vi
			.spyOn(ctx.internalAdapter, "updateSession")
			.mockResolvedValueOnce(null);
		try {
			const gsRes = await auth.handler(
				new Request(`${API_ORIGIN}/api/auth/get-session`, {
					headers: { origin: LMS_ORIGIN, cookie: cookieHeader },
				}),
			);
			expect(gsRes.status).toBe(200);
			expect(updateSpy).toHaveBeenCalledTimes(1);
			expect(extractAllSessionTokenCookies(gsRes)).toHaveLength(0);
		} finally {
			updateSpy.mockRestore();
			void origUpdate;
		}
	});
});
