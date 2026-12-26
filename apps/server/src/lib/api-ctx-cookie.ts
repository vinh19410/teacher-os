import {
	authCookiePrefix,
	crossSubDomainCookieDomain,
} from "@teacher-os/auth/topology";
import type { SessionUser } from "../session";
import { safeEqual } from "./safe-equal";

export const API_CTX_TTL_SECONDS = 300;
export const MAX_CLOCK_SKEW_SECONDS = 5;
const DEFAULT_AUTH_COOKIE_PREFIX = "better-auth";
const DOMAIN_SEPARATION_LABEL = "teacher-os:api-ctx:v1";

export interface ApiCtxCookieConfig {
	secret: string;
	cookieDomain?: string;
	cookiePrefix?: string;
	secure: boolean;
}

export interface ApiCtxPayload {
	v: 1;
	th: string;
	uid: string;
	un: string;
	em?: string;
	ev?: boolean;
	ur: "teacher" | "student" | "admin";
	oid?: string;
	mr?: string;
	/** Có mặt khi `oid` là một trung tâm đang hoạt động lúc ký. */
	ct?: 1;
	sid?: string;
	exp: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
const derivedKeyCache = new Map<string, Promise<CryptoKey>>();

function toBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 1) {
		binary += String.fromCharCode(bytes[i] ?? 0);
	}
	return btoa(binary)
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/g, "");
}

function fromBase64Url(input: string): Uint8Array<ArrayBuffer> | null {
	if (!input || !/^[A-Za-z0-9_-]+$/.test(input) || input.length % 4 === 1) {
		return null;
	}
	const padded = input
		.replace(/-/g, "+")
		.replace(/_/g, "/")
		.padEnd(Math.ceil(input.length / 4) * 4, "=");
	let binary: string;
	try {
		binary = atob(padded);
	} catch {
		return null;
	}
	const buffer = new ArrayBuffer(binary.length);
	const bytes = new Uint8Array(buffer);
	for (let i = 0; i < binary.length; i += 1) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

async function deriveApiCtxKey(secret: string): Promise<CryptoKey> {
	const existing = derivedKeyCache.get(secret);
	if (existing) {
		return existing;
	}
	if (derivedKeyCache.size > 32) {
		derivedKeyCache.clear();
	}
	const promise = (async () => {
		const baseKey = await crypto.subtle.importKey(
			"raw",
			encoder.encode(secret),
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign"],
		);
		const derivedBits = await crypto.subtle.sign(
			"HMAC",
			baseKey,
			encoder.encode(DOMAIN_SEPARATION_LABEL),
		);
		return crypto.subtle.importKey(
			"raw",
			derivedBits,
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign", "verify"],
		);
	})().catch((err) => {
		derivedKeyCache.delete(secret);
		throw err;
	});
	derivedKeyCache.set(secret, promise);
	return promise;
}

/**
 * Derive exact session & api_ctx cookie names matching Better-Auth's
 * namespace (`advanced.cookiePrefix` and `__Secure-` prefix).
 */
export function resolveApiCtxCookieNames(
	config: Pick<ApiCtxCookieConfig, "cookiePrefix" | "secure">,
): { sessionCookieName: string; apiCtxCookieName: string } {
	const prefix =
		authCookiePrefix(config.cookiePrefix) ?? DEFAULT_AUTH_COOKIE_PREFIX;
	const securePrefix = config.secure ? "__Secure-" : "";
	return {
		sessionCookieName: `${securePrefix}${prefix}.session_token`,
		apiCtxCookieName: `${securePrefix}${prefix}.api_ctx`,
	};
}

/**
 * Read a cookie value by exact name using first-wins semantics (matching
 * Better-Auth so foreign prod-zone cookies cannot shadow staging cookies).
 */
export function readExactCookie(
	headers: Headers,
	cookieName: string,
): string | null {
	const raw = headers.get("cookie");
	if (!raw) {
		return null;
	}
	const parts = raw.split(";");
	for (const part of parts) {
		const eqIdx = part.indexOf("=");
		if (eqIdx === -1) {
			continue;
		}
		const name = part.slice(0, eqIdx).trim();
		if (name === cookieName) {
			const val = part.slice(eqIdx + 1).trim();
			return val.length > 0 ? val : null;
		}
	}
	return null;
}

export async function computeSessionTokenHash(
	rawSessionToken: string,
): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		encoder.encode(rawSessionToken),
	);
	return toBase64Url(new Uint8Array(digest));
}

export async function signApiCtxToken(
	input: {
		session: SessionUser;
		orgId?: string;
		memberRole?: string;
		inActiveCenter?: boolean;
	},
	rawSessionToken: string,
	config: ApiCtxCookieConfig,
	nowMs: number = Date.now(),
): Promise<string> {
	if (!config.secret) {
		throw new Error("api_ctx secret must not be empty");
	}
	const th = await computeSessionTokenHash(rawSessionToken);
	const exp = Math.floor(nowMs / 1000) + API_CTX_TTL_SECONDS;
	const payload: ApiCtxPayload = {
		v: 1,
		th,
		uid: input.session.userId,
		un: input.session.userName,
		...(input.session.email !== undefined ? { em: input.session.email } : {}),
		...(input.session.emailVerified !== undefined
			? { ev: input.session.emailVerified }
			: {}),
		ur: input.session.role,
		...(input.orgId ? { oid: input.orgId } : {}),
		...(input.memberRole ? { mr: input.memberRole } : {}),
		...(input.inActiveCenter ? { ct: 1 as const } : {}),
		...(input.session.sessionId ? { sid: input.session.sessionId } : {}),
		exp,
	};
	const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)));
	const key = await deriveApiCtxKey(config.secret);
	const sigBuffer = await crypto.subtle.sign(
		"HMAC",
		key,
		encoder.encode(payloadB64),
	);
	return `${payloadB64}.${toBase64Url(new Uint8Array(sigBuffer))}`;
}

export async function verifyApiCtxCookie(
	rawApiCtx: string,
	rawSessionToken: string,
	config: ApiCtxCookieConfig,
	nowMs: number = Date.now(),
): Promise<ApiCtxPayload | null> {
	if (!config.secret || !rawApiCtx || !rawSessionToken) {
		return null;
	}
	const parts = rawApiCtx.split(".");
	if (parts.length !== 2) {
		return null;
	}
	const [payloadB64, sigB64] = parts;
	if (!payloadB64 || !sigB64) {
		return null;
	}
	const sigBytes = fromBase64Url(sigB64);
	if (sigBytes?.byteLength !== 32) {
		return null;
	}
	const key = await deriveApiCtxKey(config.secret);
	const valid = await crypto.subtle.verify(
		"HMAC",
		key,
		sigBytes,
		encoder.encode(payloadB64),
	);
	if (!valid) {
		return null;
	}
	const payloadBytes = fromBase64Url(payloadB64);
	if (!payloadBytes) {
		return null;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(decoder.decode(payloadBytes));
	} catch {
		return null;
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		return null;
	}
	const record = parsed as Record<string, unknown>;
	if (record.v !== 1) return null;
	if (typeof record.th !== "string" || record.th.length !== 43) return null;
	if (typeof record.uid !== "string" || record.uid.length === 0) return null;
	if (typeof record.un !== "string") return null;
	if (record.em !== undefined && typeof record.em !== "string") return null;
	if (record.ev !== undefined && typeof record.ev !== "boolean") return null;
	if (
		record.ur !== "teacher" &&
		record.ur !== "student" &&
		record.ur !== "admin"
	) {
		return null;
	}
	if (
		record.oid !== undefined &&
		(typeof record.oid !== "string" || record.oid.length === 0)
	) {
		return null;
	}
	if (
		record.mr !== undefined &&
		(typeof record.mr !== "string" || record.mr.length === 0)
	) {
		return null;
	}
	if (record.ct !== undefined && record.ct !== 1) return null;
	if (
		record.sid !== undefined &&
		(typeof record.sid !== "string" || record.sid.length === 0)
	) {
		return null;
	}
	const nowSec = Math.floor(nowMs / 1000);
	if (
		typeof record.exp !== "number" ||
		!Number.isInteger(record.exp) ||
		record.exp <= nowSec ||
		record.exp > nowSec + API_CTX_TTL_SECONDS + MAX_CLOCK_SKEW_SECONDS
	) {
		return null;
	}
	const expectedTh = await computeSessionTokenHash(rawSessionToken);
	if (!safeEqual(record.th, expectedTh)) {
		return null;
	}
	return {
		v: 1,
		th: record.th,
		uid: record.uid,
		un: record.un,
		...(record.em !== undefined ? { em: record.em } : {}),
		...(record.ev !== undefined ? { ev: record.ev } : {}),
		ur: record.ur,
		...(record.oid !== undefined ? { oid: record.oid } : {}),
		...(record.mr !== undefined ? { mr: record.mr } : {}),
		...(record.ct !== undefined ? { ct: record.ct } : {}),
		...(record.sid !== undefined ? { sid: record.sid } : {}),
		exp: record.exp,
	};
}

export function serializeApiCtxSetCookie(
	value: string,
	config: ApiCtxCookieConfig,
	maxAgeSeconds: number = API_CTX_TTL_SECONDS,
): string {
	const { apiCtxCookieName } = resolveApiCtxCookieNames(config);
	const domain = crossSubDomainCookieDomain(config.cookieDomain);
	const parts = [
		`${apiCtxCookieName}=${value}`,
		"HttpOnly",
		"SameSite=None",
		"Secure",
		"Path=/",
		`Max-Age=${maxAgeSeconds}`,
	];
	if (domain) {
		parts.push(`Domain=${domain}`);
	}
	return parts.join("; ");
}

export async function buildApiCtxSetCookie(
	input: {
		session: SessionUser;
		orgId?: string;
		memberRole?: string;
		inActiveCenter?: boolean;
	},
	rawSessionToken: string,
	config: ApiCtxCookieConfig,
	nowMs: number = Date.now(),
): Promise<string> {
	const token = await signApiCtxToken(input, rawSessionToken, config, nowMs);
	return serializeApiCtxSetCookie(token, config, API_CTX_TTL_SECONDS);
}

export function serializeClearApiCtxCookie(config: ApiCtxCookieConfig): string {
	return serializeApiCtxSetCookie("", config, 0);
}

export function payloadToSessionUser(payload: ApiCtxPayload): SessionUser {
	return {
		userId: payload.uid,
		userName: payload.un,
		...(payload.em !== undefined ? { email: payload.em } : {}),
		...(payload.ev !== undefined ? { emailVerified: payload.ev } : {}),
		role: payload.ur,
		sessionId: payload.sid ?? payload.th,
	};
}
