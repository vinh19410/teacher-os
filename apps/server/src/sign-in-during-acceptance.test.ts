import * as schema from "@teacher-os/db/schema/index";
import { and, eq, isNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
	Browser,
	createSignInHarness,
	latestMailedLink,
	stubGoogle,
} from "./lib/center-sign-in-test-fixtures";
import {
	type CenterHarness,
	createCenterHarness,
} from "./lib/center-test-fixtures";

const EMAIL = "guest@example.com";
const SQUATTER_PASSWORD = "squatter-password";
const SESSION_INSERT = /^insert into "session"/i;

let h: CenterHarness;

afterEach(() => {
	vi.unstubAllGlobals();
	h.close();
});

/** Lời mời làm chủ trung tâm, quyền cao nhất mà người đến trước có thể cướp. */
async function prepare(): Promise<{ token: string }> {
	h = await createSignInHarness();
	await h.addCenter("center-a");
	return h.invite(EMAIL, "center-a", { role: "owner" });
}

/** Người đến trước đăng ký bằng email được mời, chủ hộp thư xác minh email đó. */
async function squat() {
	const { token } = await prepare();
	const squatter = new Browser(h, EMAIL);
	expect((await squatter.signUp(SQUATTER_PASSWORD)).status).toBe(200);
	const owner = new Browser(h, EMAIL);
	await owner.send(latestMailedLink(h, "verify-email"));
	expect(await owner.signedInAs()).toBe(EMAIL);
	return { token, squatter, owner };
}

function accept(browser: Browser, token: string): Promise<Response> {
	return browser.send("/api/staff-invitations/accept", { token });
}

async function guestId(): Promise<string> {
	const [row] = await h.db.select().from(schema.user);
	if (!row) throw new Error("chưa có tài khoản");
	return row.id;
}

/** Đúng một phiên còn sống và nó thuộc về người đã nhận lời mời. */
async function expectOnlyOwnerInside(owner: Browser, others: Browser[]) {
	expect(await h.db.select().from(schema.session)).toHaveLength(1);
	expect(await owner.signedInAs()).toBe(EMAIL);
	expect((await owner.send("/api/kernel")).status).toBe(200);
	for (const browser of others) {
		expect(await browser.signedInAs()).toBeNull();
		expect((await browser.send("/api/kernel")).status).toBe(401);
		const pat = await browser.send("/api/mcp-tokens", {
			name: "pat",
			expiresInDays: null,
		});
		expect(pat.status).toBe(401);
	}
	expect(await h.db.select().from(schema.mcpToken)).toEqual([]);
}

describe("an invitation accepted right before a session is written", () => {
	/** Nhận lời mời trọn vẹn ngay trước lúc phiên của request kia được ghi. */
	function acceptBeforeSession(
		owner: Browser,
		token: string,
		then: () => Promise<unknown> = async () => {},
	) {
		h.interruptBefore(SESSION_INSERT, async () => {
			expect((await accept(owner, token)).status).toBe(200);
			await then();
		});
	}

	test("password sign-in gets no session", async () => {
		const { token, owner } = await squat();
		const late = new Browser(h, EMAIL);
		acceptBeforeSession(owner, token);
		const res = await late.signIn(SQUATTER_PASSWORD);
		expect(h.isInterruptionPending()).toBe(false);
		expect(res.status).toBe(401);
		expect(await res.json()).toMatchObject({
			code: "INVALID_EMAIL_OR_PASSWORD",
		});
		await expectOnlyOwnerInside(owner, [late]);
	});

	test("password sign-in gets no session even if a new password exists by then", async () => {
		const { token, owner } = await squat();
		const late = new Browser(h, EMAIL);
		acceptBeforeSession(owner, token, async () => {
			const at = new Date();
			await h.db.insert(schema.account).values({
				id: "new-password",
				accountId: "new-password",
				providerId: "credential",
				userId: await guestId(),
				password: "hash-of-the-new-password",
				createdAt: at,
				updatedAt: at,
			});
			// Lúc kiểm lại, mật khẩu mới đã cũ hơn hiện tại; mốc đúng là lúc bắt đầu.
			await new Promise((resolve) => setTimeout(resolve, 15));
		});
		expect((await late.signIn(SQUATTER_PASSWORD)).status).toBe(401);
		expect(h.isInterruptionPending()).toBe(false);
		await expectOnlyOwnerInside(owner, [late]);
	});

	test("sign-up gets no session", async () => {
		const { token } = await prepare();
		const squatter = new Browser(h, EMAIL);
		const owner = new Browser(h, EMAIL);
		h.interruptBefore(SESSION_INSERT, async () => {
			await owner.send(latestMailedLink(h, "verify-email"));
			expect((await accept(owner, token)).status).toBe(200);
		});
		expect((await squatter.signUp(SQUATTER_PASSWORD)).status).toBe(401);
		expect(h.isInterruptionPending()).toBe(false);
		await expectOnlyOwnerInside(owner, [squatter]);
	});

	test("Google callback gets no session", async () => {
		const { token, owner } = await squat();
		await stubGoogle({ email: EMAIL, sub: "google-squatter" });
		const late = new Browser(h, EMAIL);
		const callback = await late.startGoogle();
		acceptBeforeSession(owner, token);
		const res = await late.send(callback);
		expect(h.isInterruptionPending()).toBe(false);
		expect(res.status).toBe(302);
		const target = new URL(res.headers.get("location") ?? "");
		expect(target.pathname).toBe("/login");
		expect(target.searchParams.get("error")).toBe("SESSION_EXPIRED");
		await expectOnlyOwnerInside(owner, [late]);
	});

	test("Google callback gets no session when another Google account was linked meanwhile", async () => {
		const { token, owner } = await squat();
		await stubGoogle({ email: EMAIL, sub: "google-squatter" });
		const late = new Browser(h, EMAIL);
		const callback = await late.startGoogle();
		acceptBeforeSession(owner, token, async () => {
			await h.db.insert(schema.account).values({
				id: "owner-google",
				accountId: "google-owner",
				providerId: "google",
				userId: await guestId(),
			});
		});
		await late.send(callback);
		expect(h.isInterruptionPending()).toBe(false);
		await expectOnlyOwnerInside(owner, [late]);
	});

	test("sign-in with a Google id_token gets no session", async () => {
		const { token, owner } = await squat();
		const idToken = await stubGoogle({ email: EMAIL, sub: "google-squatter" });
		const send = (browser: Browser) =>
			browser.send("/api/auth/sign-in/social", {
				provider: "google",
				idToken: { token: idToken },
			});
		// Khi không ai chen ngang thì chính lệnh này đăng nhập được.
		expect((await send(new Browser(h, EMAIL))).status).toBe(200);

		const late = new Browser(h, EMAIL);
		acceptBeforeSession(owner, token);
		expect((await send(late)).status).toBe(401);
		expect(h.isInterruptionPending()).toBe(false);
		await expectOnlyOwnerInside(owner, [late]);
	});

	test("a verification link gets no session", async () => {
		const { token } = await prepare();
		const first = new Browser(h, EMAIL);
		expect((await first.signUp(SQUATTER_PASSWORD)).status).toBe(200);
		const late = new Browser(h, EMAIL);
		acceptBeforeSession(first, token);
		const res = await late.send(latestMailedLink(h, "verify-email"));
		expect(h.isInterruptionPending()).toBe(false);
		expect(res.status).toBe(302);
		expect(res.headers.get("location")).toContain("error=SESSION_EXPIRED");
		await expectOnlyOwnerInside(first, [late]);
	});

	test("refreshing an old session does not bring it back", async () => {
		const { token, squatter, owner } = await squat();
		// Phiên đủ cũ để lần đọc tới phải gia hạn.
		await h.db
			.update(schema.session)
			.set({ expiresAt: new Date(Date.now() + 86_400_000) });
		h.interruptBefore(/^update "session"/i, async () => {
			expect((await accept(owner, token)).status).toBe(200);
		});
		expect(await squatter.signedInAs()).toBeNull();
		expect(h.isInterruptionPending()).toBe(false);
		await expectOnlyOwnerInside(owner, [squatter]);
	});
});

test("changing the password while signed in is switched off", async () => {
	const { squatter } = await squat();
	const before = await h.db.select().from(schema.session);
	for (const path of [
		"/api/auth/change-password",
		"/api/auth/change-password/",
	]) {
		const res = await squatter.send(path, {
			currentPassword: SQUATTER_PASSWORD,
			newPassword: "another-password",
			revokeOtherSessions: true,
		});
		expect([path, res.status]).toEqual([path, 404]);
	}
	expect(await h.db.select().from(schema.session)).toEqual(before);
	expect((await squatter.signIn(SQUATTER_PASSWORD)).status).toBe(200);
});

describe("an invitation accepted while a sign-in is running", () => {
	test.each([0, 5, 10, 20, 30, 40, 50, 60, 80, 100, 130, 160])(
		"password sign-in, %i ms after it started",
		async (delay) => {
			const { token, owner } = await squat();
			const late = new Browser(h, EMAIL);
			const signingIn = late.signIn(SQUATTER_PASSWORD);
			await new Promise((resolve) => setTimeout(resolve, delay));
			const accepted = accept(owner, token);
			await signingIn;
			expect((await accepted).status).toBe(200);
			await expectOnlyOwnerInside(owner, [late]);
		},
	);

	const signIns: [string, (b: Browser, idToken: string) => Promise<unknown>][] =
		[
			["password", (browser) => browser.signIn(SQUATTER_PASSWORD)],
			[
				"Google callback",
				async (browser) => browser.send(await browser.startGoogle()),
			],
			[
				"Google id_token",
				(browser, idToken) =>
					browser.send("/api/auth/sign-in/social", {
						provider: "google",
						idToken: { token: idToken },
					}),
			],
		];

	test.each(signIns)(
		"%s, started together with each of its database statements in turn",
		async (_label, signIn) => {
			let step = 0;
			for (; ; step += 1) {
				const { token, owner } = await squat();
				const idToken = await stubGoogle({
					email: EMAIL,
					sub: "google-squatter",
				});
				let seen = 0;
				let acceptance: Promise<Response> | undefined;
				const arm = (): void =>
					h.interruptBefore(/./, async () => {
						// Không chờ: hai request chạy song song từ đây.
						if (seen === step) acceptance = accept(owner, token);
						else arm();
						seen += 1;
					});
				arm();
				const late = new Browser(h, EMAIL);
				await signIn(late, idToken);
				if (!acceptance) break;
				expect((await acceptance).status).toBe(200);
				await expectOnlyOwnerInside(owner, [late]);
				h.close();
			}
			expect(step).toBeGreaterThan(2);
		},
		60_000,
	);
});

describe("a request that authenticated before the acceptance", () => {
	beforeEach(async () => {
		// Phiên thứ hai của cùng tài khoản là của người đến trước.
		h = await createCenterHarness({ teacherEmails: [EMAIL] });
		await h.addCenter("center-a");
		await h.addUser("guest");
		await h.addSession("guest", "session-squatter");
		await h.addOrg("own");
		await h.addMember("guest", "own", "teacher");
	});

	const activeTokens = () =>
		h.db
			.select({ orgId: schema.mcpToken.orgId })
			.from(schema.mcpToken)
			.where(
				and(
					eq(schema.mcpToken.userId, "guest"),
					isNull(schema.mcpToken.revokedAt),
				),
			);
	const createToken = (who: string) =>
		h.request(who, "/api/mcp-tokens", {
			body: { name: "pat", expiresInDays: null },
		});

	test.each([
		["its membership is read", /from "membership"/i],
		["the token is written", /^insert into "mcp_token"/i],
	])(
		"cannot create an MCP token when the acceptance lands before %s",
		async (_label, statement) => {
			const { token } = await h.invite(EMAIL, "center-a", { role: "owner" });
			h.interruptBefore(statement, async () => {
				expect((await h.accept("guest", token)).status).toBe(200);
			});
			expect((await createToken("squatter")).status).toBe(401);
			expect(h.isInterruptionPending()).toBe(false);
			expect(await activeTokens()).toEqual([]);

			// Người đã nhận lời mời thì tạo được.
			expect((await createToken("guest")).status).toBe(201);
			expect(await activeTokens()).toEqual([{ orgId: "center-a" }]);
		},
	);

	test.each([
		[
			"the session ends",
			() =>
				h.db
					.delete(schema.session)
					.where(eq(schema.session.id, "session-squatter")),
		],
		[
			"the membership ends",
			() =>
				h.db
					.delete(schema.membership)
					.where(eq(schema.membership.userId, "guest")),
		],
	])("cannot create an MCP token once %s", async (_label, change) => {
		await h.addUser("colleague");
		await h.addMember("colleague", "own", "teacher");
		h.interruptBefore(/^insert into "mcp_token"/i, async () => {
			await change();
		});
		expect((await createToken("squatter")).status).toBe(401);
		expect(h.isInterruptionPending()).toBe(false);
		expect(await activeTokens()).toEqual([]);
	});

	test("neither sees the center nor gets a cached context for it", async () => {
		const { token } = await h.invite(EMAIL, "center-a", { role: "owner" });
		h.interruptBefore(/from "membership"/i, async () => {
			expect((await h.accept("guest", token)).status).toBe(200);
		});
		const res = await h.request("squatter", "/api/kernel");
		expect(h.isInterruptionPending()).toBe(false);
		expect(res.status).toBe(401);
		expect(h.apiCtxFrom(res)).toBeNull();
		expect((await h.request("guest", "/api/kernel")).status).toBe(200);
	});

	test("without an acceptance, creating a token still works", async () => {
		expect((await createToken("squatter")).status).toBe(201);
		expect(await activeTokens()).toEqual([{ orgId: "own" }]);
	});
});
