import { type Auth, createAuth } from "@teacher-os/auth";
import { vi } from "vitest";
import { getSessionUser } from "../session";
import {
	ADMIN_EMAIL,
	type CenterHarness,
	createCenterHarness,
	LMS_ORIGIN,
} from "./center-test-fixtures";

const GOOGLE_CLIENT_ID = "test-dummy";
const GOOGLE_KEY_ID = "test-key";

/** Máy chủ với better-auth thật; phiên đọc từ cookie như trên môi trường thật. */
export async function createSignInHarness(): Promise<CenterHarness> {
	let auth: Auth | undefined;
	const getAuth = (): Auth => {
		if (!auth) throw new Error("auth chưa được dựng");
		return auth;
	};
	const h = await createCenterHarness({
		now: undefined,
		authHandler: (req) => getAuth().handler(req),
		getSessionUser: (headers) => getSessionUser(getAuth(), headers),
	});
	h.clock.now = Date.now();
	auth = createAuth({
		db: h.db,
		corsOrigin: [LMS_ORIGIN],
		unifiedOrigins: [LMS_ORIGIN],
		adminOrigins: [LMS_ORIGIN],
		adminEmails: [ADMIN_EMAIL],
		teacherEmails: ["legacy@example.com"],
		secret: "takeover-test-secret-0123456789abcdef0123456789",
		baseURL: LMS_ORIGIN,
		googleClientId: GOOGLE_CLIENT_ID,
		googleClientSecret: "test-dummy",
		mailer: h.mailer,
	});
	return h;
}

/** Trình duyệt tối giản: giữ mọi cookie mà máy chủ đặt. */
export class Browser {
	readonly jar = new Map<string, string>();
	private readonly harness: CenterHarness;
	private readonly email: string;

	constructor(harness: CenterHarness, email: string) {
		this.harness = harness;
		this.email = email;
	}

	async send(path: string, body?: unknown): Promise<Response> {
		const url = new URL(path, LMS_ORIGIN);
		const res = await this.harness.app.request(url.toString(), {
			method: body === undefined ? "GET" : "POST",
			headers: {
				Origin: LMS_ORIGIN,
				"Content-Type": "application/json",
				Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join("; "),
			},
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		for (const header of res.headers.getSetCookie()) {
			const pair = header.split(";")[0] ?? "";
			const at = pair.indexOf("=");
			const value = pair.slice(at + 1);
			if (value) this.jar.set(pair.slice(0, at), value);
			else this.jar.delete(pair.slice(0, at));
		}
		return res;
	}

	async signedInAs(): Promise<string | null> {
		const res = await this.send("/api/auth/get-session");
		if (!res.ok) return null;
		const body = (await res.json()) as { user?: { email: string } } | null;
		return body?.user?.email ?? null;
	}

	signUp(password: string): Promise<Response> {
		return this.send("/api/auth/sign-up/email", {
			name: "Người đăng ký",
			email: this.email,
			password,
			callbackURL: `${LMS_ORIGIN}/`,
		});
	}

	signIn(password: string): Promise<Response> {
		return this.send("/api/auth/sign-in/email", {
			email: this.email,
			password,
		});
	}

	/** Bắt đầu đăng nhập Google; trả về đường dẫn mà Google sẽ chuyển người dùng về. */
	async startGoogle(): Promise<string> {
		const res = await this.send("/api/auth/sign-in/social", {
			provider: "google",
			callbackURL: `${LMS_ORIGIN}/`,
			errorCallbackURL: `${LMS_ORIGIN}/login`,
		});
		const { url } = (await res.json()) as { url: string };
		const state = new URL(url).searchParams.get("state") ?? "";
		return `/api/auth/callback/google?code=fake&state=${encodeURIComponent(state)}`;
	}
}

/** Link mới nhất trong hộp thư có đoạn `part`; chỉ chủ hộp thư đọc được. */
export function latestMailedLink(h: CenterHarness, part: string): string {
	const text = h.mails.findLast((mail) => mail.text.includes(part))?.text ?? "";
	const link = text.match(/https:\/\/\S+/)?.[0];
	if (!link) throw new Error(`không có email chứa ${part}`);
	return link;
}

/**
 * Thay Google bằng một máy chủ giả có khóa ký thật, nên `id_token` trả về vẫn
 * qua được bước kiểm chữ ký. Trả về chính `id_token` đó.
 */
export async function stubGoogle(person: {
	email: string;
	sub: string;
}): Promise<string> {
	const keys = await crypto.subtle.generateKey(
		{
			name: "RSASSA-PKCS1-v1_5",
			hash: "SHA-256",
			modulusLength: 2048,
			publicExponent: new Uint8Array([1, 0, 1]),
		},
		true,
		["sign", "verify"],
	);
	if (!("privateKey" in keys)) throw new Error("không tạo được cặp khóa");
	const encode = (value: unknown) =>
		Buffer.from(JSON.stringify(value)).toString("base64url");
	const now = Math.floor(Date.now() / 1000);
	const header = encode({ alg: "RS256", typ: "JWT", kid: GOOGLE_KEY_ID });
	const payload = encode({
		iss: "https://accounts.google.com",
		aud: GOOGLE_CLIENT_ID,
		sub: person.sub,
		email: person.email,
		email_verified: true,
		name: "Tài khoản Google",
		iat: now,
		exp: now + 3600,
	});
	const signature = await crypto.subtle.sign(
		"RSASSA-PKCS1-v1_5",
		keys.privateKey,
		new TextEncoder().encode(`${header}.${payload}`),
	);
	const idToken = `${header}.${payload}.${Buffer.from(signature).toString("base64url")}`;
	const publicKey = await crypto.subtle.exportKey("jwk", keys.publicKey);
	vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
		const url = input instanceof Request ? input.url : String(input);
		if (url.includes("/certs")) {
			return Response.json({
				keys: [{ ...publicKey, kid: GOOGLE_KEY_ID, alg: "RS256", use: "sig" }],
			});
		}
		return Response.json({
			access_token: "fake",
			id_token: idToken,
			token_type: "Bearer",
			expires_in: 3600,
			scope: "openid email profile",
		});
	});
	return idToken;
}
