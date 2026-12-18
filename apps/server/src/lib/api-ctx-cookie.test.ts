import { describe, expect, test } from "vitest";
import type { SessionUser } from "../session";
import {
	API_CTX_TTL_SECONDS,
	type ApiCtxCookieConfig,
	buildApiCtxSetCookie,
	computeSessionTokenHash,
	MAX_CLOCK_SKEW_SECONDS,
	payloadToSessionUser,
	readExactCookie,
	resolveApiCtxCookieNames,
	serializeClearApiCtxCookie,
	signApiCtxToken,
	verifyApiCtxCookie,
} from "./api-ctx-cookie";

async function signArbitraryPayload(
	rawPayloadText: string,
	secret: string,
): Promise<string> {
	const enc = new TextEncoder();
	const toB64Url = (bytes: Uint8Array) => {
		let binary = "";
		for (const byte of bytes) {
			binary += String.fromCharCode(byte);
		}
		return btoa(binary)
			.replace(/\+/g, "-")
			.replace(/\//g, "_")
			.replace(/=+$/g, "");
	};
	const baseKey = await crypto.subtle.importKey(
		"raw",
		enc.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const derivedBits = await crypto.subtle.sign(
		"HMAC",
		baseKey,
		enc.encode("teacher-os:api-ctx:v1"),
	);
	const signingKey = await crypto.subtle.importKey(
		"raw",
		derivedBits,
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const payloadB64 = toB64Url(enc.encode(rawPayloadText));
	const sig = new Uint8Array(
		await crypto.subtle.sign("HMAC", signingKey, enc.encode(payloadB64)),
	);
	return `${payloadB64}.${toB64Url(sig)}`;
}

const SECRET = "test-api-ctx-secret-0123456789abcdef0123456789";

const PROD_CONFIG: ApiCtxCookieConfig = {
	secret: SECRET,
	cookieDomain: ".msmy.io.vn",
	secure: true,
};

const STAGING_CONFIG: ApiCtxCookieConfig = {
	secret: SECRET,
	cookieDomain: ".staging.teacheros.io.vn",
	cookiePrefix: "teacheros-staging",
	secure: true,
};

const LOCAL_CONFIG: ApiCtxCookieConfig = {
	secret: SECRET,
	secure: false,
};

const TEACHER_SESSION: SessionUser = {
	userId: "user-teacher-1",
	userName: "Cô Mỹ Dạy Tiếng Anh",
	email: "teacher@msmy.io.vn",
	emailVerified: true,
	role: "teacher",
};

const STUDENT_SESSION: SessionUser = {
	userId: "user-student-1",
	userName: "Nguyễn Minh Anh",
	email: "student@msmy.io.vn",
	emailVerified: true,
	role: "student",
};

describe("api-ctx-cookie", () => {
	test("derives exact cookie names for default, staging, and insecure configs", () => {
		expect(resolveApiCtxCookieNames(PROD_CONFIG)).toEqual({
			sessionCookieName: "__Secure-better-auth.session_token",
			apiCtxCookieName: "__Secure-better-auth.api_ctx",
		});
		expect(resolveApiCtxCookieNames(STAGING_CONFIG)).toEqual({
			sessionCookieName: "__Secure-teacheros-staging.session_token",
			apiCtxCookieName: "__Secure-teacheros-staging.api_ctx",
		});
		expect(resolveApiCtxCookieNames(LOCAL_CONFIG)).toEqual({
			sessionCookieName: "better-auth.session_token",
			apiCtxCookieName: "better-auth.api_ctx",
		});
	});

	test("readExactCookie uses exact name match and first-wins semantics", () => {
		const headers = new Headers({
			cookie:
				"__Secure-better-auth.api_ctx=prod-val; __Secure-teacheros-staging.api_ctx=staging-first; __Secure-teacheros-staging.api_ctx=staging-second",
		});
		expect(readExactCookie(headers, "__Secure-teacheros-staging.api_ctx")).toBe(
			"staging-first",
		);
		expect(readExactCookie(headers, "__Secure-better-auth.api_ctx")).toBe(
			"prod-val",
		);
		expect(readExactCookie(headers, "better-auth.api_ctx")).toBeNull();

		const emptyFirst = new Headers({
			cookie: "better-auth.api_ctx=; better-auth.api_ctx=later",
		});
		expect(readExactCookie(emptyFirst, "better-auth.api_ctx")).toBeNull();

		// Suffix collision: evil_teacheros-staging.api_ctx must NOT match
		const suffixCollisionStaging = new Headers({
			cookie:
				"evil_teacheros-staging.api_ctx=forged; __Secure-teacheros-staging.api_ctx=real",
		});
		expect(
			readExactCookie(
				suffixCollisionStaging,
				"__Secure-teacheros-staging.api_ctx",
			),
		).toBe("real");

		const suffixCollisionInsecure = new Headers({
			cookie: "evil_better-auth.api_ctx=forged; better-auth.api_ctx=real",
		});
		expect(
			readExactCookie(suffixCollisionInsecure, "better-auth.api_ctx"),
		).toBe("real");
	});

	test("computeSessionTokenHash returns 43-char SHA-256 base64url digest", async () => {
		const digest = await computeSessionTokenHash("sample-session-token");
		expect(digest).toMatch(/^[A-Za-z0-9_-]{43}$/);
	});

	test("signs and verifies teacher and student payloads including Unicode names", async () => {
		const nowMs = 1_750_000_000_000;
		const sessionToken = "raw-session-token.sig-part";

		const teacherToken = await signApiCtxToken(
			{
				session: TEACHER_SESSION,
				orgId: "org-1",
				memberRole: "teacher",
			},
			sessionToken,
			PROD_CONFIG,
			nowMs,
		);
		const verifiedTeacher = await verifyApiCtxCookie(
			teacherToken,
			sessionToken,
			PROD_CONFIG,
			nowMs + 10_000,
		);
		expect(verifiedTeacher).toEqual({
			v: 1,
			th: await computeSessionTokenHash(sessionToken),
			uid: "user-teacher-1",
			un: "Cô Mỹ Dạy Tiếng Anh",
			em: "teacher@msmy.io.vn",
			ev: true,
			ur: "teacher",
			oid: "org-1",
			mr: "teacher",
			exp: Math.floor(nowMs / 1000) + API_CTX_TTL_SECONDS,
		});
		if (!verifiedTeacher) {
			throw new Error("expected verified teacher payload");
		}
		expect(payloadToSessionUser(verifiedTeacher)).toEqual({
			...TEACHER_SESSION,
			sessionId: verifiedTeacher.th,
		});

		const studentToken = await signApiCtxToken(
			{ session: STUDENT_SESSION },
			sessionToken,
			PROD_CONFIG,
			nowMs,
		);
		const verifiedStudent = await verifyApiCtxCookie(
			studentToken,
			sessionToken,
			PROD_CONFIG,
			nowMs,
		);
		expect(verifiedStudent?.oid).toBeUndefined();
		expect(verifiedStudent?.mr).toBeUndefined();
		if (!verifiedStudent) {
			throw new Error("expected verified student payload");
		}
		expect(payloadToSessionUser(verifiedStudent)).toEqual({
			...STUDENT_SESSION,
			sessionId: verifiedStudent.th,
		});
	});

	test("round-trips optional sid and falls back to th when legacy cookie omits sid", async () => {
		const nowMs = 1_750_000_000_000;
		const sessionToken = "raw-session-token.sid-test";
		const withSid: SessionUser = {
			...STUDENT_SESSION,
			sessionId: "better-auth-session-42",
		};
		const token = await signApiCtxToken(
			{ session: withSid },
			sessionToken,
			PROD_CONFIG,
			nowMs,
		);
		const verified = await verifyApiCtxCookie(
			token,
			sessionToken,
			PROD_CONFIG,
			nowMs + 1000,
		);
		expect(verified?.sid).toBe("better-auth-session-42");
		if (!verified) throw new Error("expected verified payload");
		expect(payloadToSessionUser(verified)).toEqual(withSid);

		const nowSec = Math.floor(nowMs / 1000);
		const th = await computeSessionTokenHash(sessionToken);
		const emptySidToken = await signArbitraryPayload(
			JSON.stringify({
				v: 1,
				th,
				uid: "u-1",
				un: "User",
				ur: "student",
				sid: "",
				exp: nowSec + 60,
			}),
			SECRET,
		);
		expect(
			await verifyApiCtxCookie(emptySidToken, sessionToken, PROD_CONFIG, nowMs),
		).toBeNull();

		const numericSidToken = await signArbitraryPayload(
			JSON.stringify({
				v: 1,
				th,
				uid: "u-1",
				un: "User",
				ur: "student",
				sid: 12345,
				exp: nowSec + 60,
			}),
			SECRET,
		);
		expect(
			await verifyApiCtxCookie(
				numericSidToken,
				sessionToken,
				PROD_CONFIG,
				nowMs,
			),
		).toBeNull();
	});

	test("uses domain-separated key derivation (raw secret HMAC is rejected)", async () => {
		const nowMs = 1_750_000_000_000;
		const sessionToken = "session-token-abc";
		const token = await signApiCtxToken(
			{ session: TEACHER_SESSION, orgId: "org-1", memberRole: "teacher" },
			sessionToken,
			PROD_CONFIG,
			nowMs,
		);
		const [payloadB64] = token.split(".");
		if (!payloadB64) throw new Error("missing payload part");

		const rawKey = await crypto.subtle.importKey(
			"raw",
			new TextEncoder().encode(SECRET),
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign"],
		);
		const rawSig = new Uint8Array(
			await crypto.subtle.sign(
				"HMAC",
				rawKey,
				new TextEncoder().encode(payloadB64),
			),
		);
		let binary = "";
		for (const byte of rawSig) {
			binary += String.fromCharCode(byte);
		}
		const rawSigB64Url = btoa(binary)
			.replace(/\+/g, "-")
			.replace(/\//g, "_")
			.replace(/=+$/g, "");
		const forged = `${payloadB64}.${rawSigB64Url}`;

		expect(
			await verifyApiCtxCookie(forged, sessionToken, PROD_CONFIG, nowMs),
		).toBeNull();
		expect(
			await verifyApiCtxCookie(
				token,
				sessionToken,
				{ ...PROD_CONFIG, secret: "different-secret-0123456789abcdef" },
				nowMs,
			),
		).toBeNull();
	});

	test("rejects tampered payloads, malformed tokens, expired cookies, and mismatched session tokens", async () => {
		const nowMs = 1_750_000_000_000;
		const sessionToken = "session-token-1";
		const token = await signApiCtxToken(
			{ session: TEACHER_SESSION, orgId: "org-1", memberRole: "teacher" },
			sessionToken,
			PROD_CONFIG,
			nowMs,
		);
		const [payloadB64, sigB64] = token.split(".");
		if (!payloadB64 || !sigB64) throw new Error("invalid signed token shape");

		const flippedPayload = `${payloadB64.slice(0, -1)}${payloadB64.endsWith("A") ? "B" : "A"}.${sigB64}`;
		const flippedSig = `${payloadB64}.${sigB64.slice(0, -1)}${sigB64.endsWith("A") ? "B" : "A"}`;
		expect(
			await verifyApiCtxCookie(
				flippedPayload,
				sessionToken,
				PROD_CONFIG,
				nowMs,
			),
		).toBeNull();
		expect(
			await verifyApiCtxCookie(flippedSig, sessionToken, PROD_CONFIG, nowMs),
		).toBeNull();
		expect(
			await verifyApiCtxCookie(
				`${token}.extra`,
				sessionToken,
				PROD_CONFIG,
				nowMs,
			),
		).toBeNull();
		expect(
			await verifyApiCtxCookie(
				`${payloadB64}.short`,
				sessionToken,
				PROD_CONFIG,
				nowMs,
			),
		).toBeNull();

		// Mismatched session_token -> th mismatch
		expect(
			await verifyApiCtxCookie(token, "session-token-2", PROD_CONFIG, nowMs),
		).toBeNull();

		// Expired at exact exp second
		expect(
			await verifyApiCtxCookie(
				token,
				sessionToken,
				PROD_CONFIG,
				nowMs + API_CTX_TTL_SECONDS * 1000,
			),
		).toBeNull();
		expect(
			await verifyApiCtxCookie(
				token,
				sessionToken,
				PROD_CONFIG,
				nowMs + API_CTX_TTL_SECONDS * 1000 - 1000,
			),
		).not.toBeNull();
	});

	test("rejects validly signed payloads with bad version, non-integer/excessive exp, malformed JSON, or missing fields", async () => {
		const nowMs = 1_750_000_000_000;
		const nowSec = Math.floor(nowMs / 1000);
		const sessionToken = "session-token-valid";
		const th = await computeSessionTokenHash(sessionToken);

		const badVersion = await signArbitraryPayload(
			JSON.stringify({
				v: 2,
				th,
				uid: "u-1",
				un: "User",
				ur: "teacher",
				exp: nowSec + 60,
			}),
			SECRET,
		);
		expect(
			await verifyApiCtxCookie(badVersion, sessionToken, PROD_CONFIG, nowMs),
		).toBeNull();

		const floatExp = await signArbitraryPayload(
			JSON.stringify({
				v: 1,
				th,
				uid: "u-1",
				un: "User",
				ur: "teacher",
				exp: nowSec + 60.5,
			}),
			SECRET,
		);
		expect(
			await verifyApiCtxCookie(floatExp, sessionToken, PROD_CONFIG, nowMs),
		).toBeNull();

		const tooFarExp = await signArbitraryPayload(
			JSON.stringify({
				v: 1,
				th,
				uid: "u-1",
				un: "User",
				ur: "teacher",
				exp: nowSec + API_CTX_TTL_SECONDS + MAX_CLOCK_SKEW_SECONDS + 1,
			}),
			SECRET,
		);
		expect(
			await verifyApiCtxCookie(tooFarExp, sessionToken, PROD_CONFIG, nowMs),
		).toBeNull();

		const boundarySkewExp = await signArbitraryPayload(
			JSON.stringify({
				v: 1,
				th,
				uid: "u-1",
				un: "User",
				ur: "teacher",
				exp: nowSec + API_CTX_TTL_SECONDS + MAX_CLOCK_SKEW_SECONDS,
			}),
			SECRET,
		);
		expect(
			await verifyApiCtxCookie(
				boundarySkewExp,
				sessionToken,
				PROD_CONFIG,
				nowMs,
			),
		).not.toBeNull();

		const badJson = await signArbitraryPayload("{broken-json", SECRET);
		expect(
			await verifyApiCtxCookie(badJson, sessionToken, PROD_CONFIG, nowMs),
		).toBeNull();

		const missingUid = await signArbitraryPayload(
			JSON.stringify({
				v: 1,
				th,
				un: "User",
				ur: "teacher",
				exp: nowSec + 60,
			}),
			SECRET,
		);
		expect(
			await verifyApiCtxCookie(missingUid, sessionToken, PROD_CONFIG, nowMs),
		).toBeNull();

		const invalidRole = await signArbitraryPayload(
			JSON.stringify({
				v: 1,
				th,
				uid: "u-1",
				un: "User",
				ur: "superadmin",
				exp: nowSec + 60,
			}),
			SECRET,
		);
		expect(
			await verifyApiCtxCookie(invalidRole, sessionToken, PROD_CONFIG, nowMs),
		).toBeNull();
	});

	test("serializes Set-Cookie attributes and Max-Age=0 clear cookie cleanly", async () => {
		const nowMs = 1_750_000_000_000;
		const prodCookie = await buildApiCtxSetCookie(
			{ session: TEACHER_SESSION, orgId: "org-1", memberRole: "teacher" },
			"tok-1",
			PROD_CONFIG,
			nowMs,
		);
		expect(prodCookie).toContain("__Secure-better-auth.api_ctx=");
		expect(prodCookie).toContain("HttpOnly");
		expect(prodCookie).toContain("SameSite=None");
		expect(prodCookie).toContain("Path=/");
		expect(prodCookie).toContain(`Max-Age=${API_CTX_TTL_SECONDS}`);
		expect(prodCookie).toContain("Secure");
		expect(prodCookie).toContain("Domain=.msmy.io.vn");

		const localCookie = await buildApiCtxSetCookie(
			{ session: STUDENT_SESSION },
			"tok-2",
			LOCAL_CONFIG,
			nowMs,
		);
		expect(localCookie).toContain("better-auth.api_ctx=");
		expect(localCookie).not.toContain("__Secure-");
		expect(localCookie).toContain("HttpOnly");
		expect(localCookie).toContain("SameSite=None");
		expect(localCookie).toContain("Secure");
		expect(localCookie).toContain(`Max-Age=${API_CTX_TTL_SECONDS}`);
		expect(localCookie).not.toContain("Domain=");

		const clearStaging = serializeClearApiCtxCookie(STAGING_CONFIG);
		expect(clearStaging).toBe(
			"__Secure-teacheros-staging.api_ctx=; HttpOnly; SameSite=None; Secure; Path=/; Max-Age=0; Domain=.staging.teacheros.io.vn",
		);
	});
});
