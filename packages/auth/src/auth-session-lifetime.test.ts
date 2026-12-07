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
	SESSION_EXPIRES_IN_SECONDS,
	SESSION_UPDATE_AGE_SECONDS,
} from "./index";
import type { Mailer, MailInput } from "./mail/mailer";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);

const API_ORIGIN = "https://api.msmy.io.vn";
const LMS_ORIGIN = "https://lms.msmy.io.vn";
const COOKIE_DOMAIN = ".msmy.io.vn";
const DAY_MS = 24 * 60 * 60 * 1000;
const EXPECTED_EXPIRES_IN_SEC = 30 * 24 * 60 * 60; // 2_592_000 (30 days)
const EXPECTED_EXPIRES_IN_MS = EXPECTED_EXPIRES_IN_SEC * 1000;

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
