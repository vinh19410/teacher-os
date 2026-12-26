import type { KernelSnapshot } from "@teacher-os/api/contracts";
import { type Auth, createAuth } from "@teacher-os/auth";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { acceptStaffInvitation } from "./lib/access/staff-invitation-acceptance";
import {
	ADMIN_EMAIL,
	type CenterHarness,
	createCenterHarness,
	LMS_ORIGIN,
} from "./lib/center-test-fixtures";
import { getSessionUser } from "./session";

const EMAIL = "guest@example.com";
const ATTACKER_PASSWORD = "attacker-password";

/** Trình duyệt tối giản: giữ mọi cookie mà máy chủ đặt. */
class Browser {
	readonly jar = new Map<string, string>();
	private readonly harness: CenterHarness;

	constructor(harness: CenterHarness) {
		this.harness = harness;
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
		const body = (await res.json()) as { user?: { email: string } } | null;
		return body?.user?.email ?? null;
	}

	signIn(password: string) {
		return this.send("/api/auth/sign-in/email", { email: EMAIL, password });
	}
}

let h: CenterHarness;
let auth: Auth;

beforeEach(async () => {
	h = await createCenterHarness({
		now: undefined,
		authHandler: (req) => auth.handler(req),
		getSessionUser: (headers) => getSessionUser(auth, headers),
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
		googleClientId: "test-dummy",
		googleClientSecret: "test-dummy",
		mailer: h.mailer,
	});
	await h.addCenter("center-a");
	await h.db
		.insert(schema.classTable)
		.values({ id: "class-a", orgId: "center-a", name: "Lớp của trung tâm" });
});
afterEach(() => {
	vi.unstubAllGlobals();
	h.close();
});

/** Link mới nhất trong hộp thư có đoạn `part`; chỉ chủ hộp thư đọc được. */
function mailedLink(part: string): string {
	const text = h.mails.findLast((mail) => mail.text.includes(part))?.text ?? "";
	const link = text.match(/https:\/\/\S+/)?.[0];
	if (!link) throw new Error(`không có email chứa ${part}`);
	return link;
}

function requestReset(browser: Browser) {
	return browser.send("/api/auth/request-password-reset", {
		email: EMAIL,
		redirectTo: `${LMS_ORIGIN}/reset-password`,
	});
}

function resetWith(browser: Browser, link: string, newPassword: string) {
	return browser.send("/api/auth/reset-password", {
		token: new URL(link).pathname.split("/").at(-1),
		newPassword,
	});
}

/**
 * Kẻ khác đăng ký trước bằng email được mời; chủ hộp thư xác minh rồi nhận lời
 * mời. Trả về hai trình duyệt và các link đã có từ trước khi nhận.
 */
async function acceptAfterSquatting() {
	const attacker = new Browser(h);
	const signUp = await attacker.send("/api/auth/sign-up/email", {
		name: "Kẻ chiếm chỗ",
		email: EMAIL,
		password: ATTACKER_PASSWORD,
		callbackURL: `${LMS_ORIGIN}/`,
	});
	expect(signUp.status).toBe(200);
	expect(await attacker.signedInAs()).toBe(EMAIL);
	// Nạp sẵn bản lưu tạm của phiên này.
	await attacker.send("/api/student/me");
	const verifyLink = mailedLink("verify-email");
	await requestReset(new Browser(h));
	const oldReset = mailedLink("reset-password");

	const { token } = await h.invite(EMAIL, "center-a", { role: "owner" });
	const denied = await attacker.send("/api/staff-invitations/accept", {
		token,
	});
	expect(denied.status).toBe(403);

	const owner = new Browser(h);
	await owner.send(verifyLink);
	expect(await owner.signedInAs()).toBe(EMAIL);
	const accepted = await owner.send("/api/staff-invitations/accept", { token });
	expect(accepted.status).toBe(200);
	return { attacker, owner, verifyLink, oldReset };
}

async function centerOf(browser: Browser): Promise<string | null> {
	const res = await browser.send("/api/kernel");
	if (res.status !== 200) return null;
	return ((await res.json()) as KernelSnapshot).viewer?.centerName ?? null;
}

describe("someone else signed up first with the invited email", () => {
	test("their password, session and cached context are dead after acceptance", async () => {
		const { attacker, owner } = await acceptAfterSquatting();

		expect(await centerOf(attacker)).toBeNull();
		expect(await attacker.signedInAs()).toBeNull();
		expect((await attacker.signIn(ATTACKER_PASSWORD)).status).toBe(401);
		expect(await attacker.signedInAs()).toBeNull();
		expect(await centerOf(attacker)).toBeNull();

		expect(await centerOf(owner)).toBe("Trung tâm center-a");
		expect(await h.db.select().from(schema.session)).toHaveLength(1);
		expect(await h.db.select().from(schema.account)).toEqual([]);
	});

	test("links mailed before acceptance no longer open the account", async () => {
		const { verifyLink, oldReset } = await acceptAfterSquatting();

		const replay = new Browser(h);
		await replay.send(verifyLink);
		expect(await replay.signedInAs()).toBeNull();

		const reset = await resetWith(replay, oldReset, "password-from-old-link");
		expect(reset.status).toBe(400);
		expect((await replay.signIn("password-from-old-link")).status).toBe(401);
	});

	test("the owner sets a new password by email and keeps the center", async () => {
		const { attacker } = await acceptAfterSquatting();
		const later = new Browser(h);
		await requestReset(later);
		const reset = await resetWith(
			later,
			mailedLink("reset-password"),
			"owner-new-password",
		);
		expect(reset.status).toBe(200);
		expect((await later.signIn("owner-new-password")).status).toBe(200);
		expect(await centerOf(later)).toBe("Trung tâm center-a");
		expect((await attacker.signIn(ATTACKER_PASSWORD)).status).toBe(401);
	});

	test("the owner signs in with Google into the same account", async () => {
		await acceptAfterSquatting();
		const browser = new Browser(h);
		const init = await browser.send("/api/auth/sign-in/social", {
			provider: "google",
			callbackURL: `${LMS_ORIGIN}/`,
		});
		const { url } = (await init.json()) as { url: string };
		const state = new URL(url).searchParams.get("state") ?? "";
		const part = (value: unknown) =>
			Buffer.from(JSON.stringify(value)).toString("base64url");
		const now = Math.floor(Date.now() / 1000);
		const profile = {
			iss: "https://accounts.google.com",
			aud: "test-dummy",
			sub: "google-guest",
			email: EMAIL,
			email_verified: true,
			name: "Chủ hộp thư",
			iat: now,
			exp: now + 3600,
		};
		vi.stubGlobal("fetch", async () =>
			Response.json({
				access_token: "fake",
				id_token: `${part({ alg: "RS256", typ: "JWT" })}.${part(profile)}.sig`,
				token_type: "Bearer",
				expires_in: 3600,
				scope: "openid email profile",
			}),
		);
		await browser.send(
			`/api/auth/callback/google?code=fake&state=${encodeURIComponent(state)}`,
		);
		vi.unstubAllGlobals();

		expect(await browser.signedInAs()).toBe(EMAIL);
		expect(await centerOf(browser)).toBe("Trung tâm center-a");
		expect(
			await h.db.select().from(schema.user).where(eq(schema.user.email, EMAIL)),
		).toHaveLength(1);
	});
});

test("earlier Google links, MCP tokens and pending codes are removed for that account only", async () => {
	await h.addUser("guest");
	await h.addUser("bystander");
	await h.addOrg("own");
	await h.addMember("guest", "own", "teacher");
	await h.db.insert(schema.account).values([
		{
			id: "guest-google",
			accountId: "google-other",
			providerId: "google",
			userId: "guest",
		},
		{
			id: "bystander-google",
			accountId: "google-bystander",
			providerId: "google",
			userId: "bystander",
		},
	]);
	await h.db.insert(schema.mcpToken).values({
		id: "pat",
		orgId: "own",
		userId: "guest",
		name: "pat",
		tokenHash: "hash",
		tokenPrefix: "tos_mcp_x",
	});
	const expiresAt = new Date(h.clock.now + 60_000);
	await h.db.insert(schema.verification).values([
		{
			id: "guest-link-state",
			identifier: "state",
			value: JSON.stringify({ link: { userId: "guest" } }),
			expiresAt,
		},
		{
			id: "other-reset",
			identifier: "reset-password:x",
			value: "bystander",
			expiresAt,
		},
	]);
	const { token } = await h.invite(EMAIL, "center-a");

	const result = await acceptStaffInvitation(h.db, {
		token,
		viewer: { userId: "guest", sessionId: "session-guest" },
		adminEmails: [],
		now: new Date(h.clock.now),
	});

	expect(result.ok).toBe(true);
	const accounts = await h.db.select().from(schema.account);
	expect(accounts.map((row) => row.id)).toEqual(["bystander-google"]);
	const [pat] = await h.db.select().from(schema.mcpToken);
	expect(pat?.revokedAt).not.toBeNull();
	const codes = await h.db.select().from(schema.verification);
	expect(codes.map((row) => row.id)).toEqual(["other-reset"]);
	const sessions = await h.db.select().from(schema.session);
	expect(sessions.map((row) => row.id).sort()).toEqual([
		"session-bystander",
		"session-guest",
	]);
});
