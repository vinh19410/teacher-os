// @vitest-environment jsdom
import {
	STAFF_INVITATION_ERROR_CODES,
	STAFF_INVITATION_ERROR_MESSAGES,
	STAFF_INVITATION_PATH,
	type StaffInvitationErrorCode,
	type StaffInvitationState,
} from "@teacher-os/api/center-contracts";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	captureStaffInvitationToken,
	clearStaffInvitationToken,
	readStaffInvitationToken,
} from "@/lib/staff-invitation";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);

const navMock = vi.hoisted(() => ({
	redirectReplace: vi.fn(),
	redirectAssign: vi.fn(),
	reloadPage: vi.fn(),
}));
vi.mock("@/lib/navigation", () => navMock);

const authMock = vi.hoisted(() => ({
	session: null as {
		user: { id: string; name: string; email: string };
	} | null,
	refetch: vi.fn(async () => {}),
	signOut: vi.fn(),
	sendVerificationEmail: vi.fn(),
}));
vi.mock("@/lib/auth-client", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/auth-client")>();
	return {
		...actual,
		authClient: {
			useSession: () => ({
				data: authMock.session,
				isPending: false,
				refetch: authMock.refetch,
			}),
			signOut: authMock.signOut,
			sendVerificationEmail: authMock.sendVerificationEmail,
		},
	};
});

import { Route } from "./staff-invitation";

const Page = (Route as unknown as { component: () => ReactNode }).component;

const CODES = STAFF_INVITATION_ERROR_CODES;
const TOKEN = "AbC-123_xyz-secret";
const NEXT_SIGN_IN = /hãy dùng Google với đúng email này.*«Quên mật khẩu»/;

type Reply = { status: number; body: unknown; retryAfter?: number };

let replies: Record<
	"lookup" | "accept",
	Array<Reply | "offline" | Promise<Reply>>
>;
const fetchMock = vi.fn(
	async (input: RequestInfo | URL, init?: RequestInit) => {
		const action = String(input).split("/").at(-1) as "lookup" | "accept";
		const queue = replies[action];
		const reply = await (queue.length > 1 ? queue.shift() : queue[0]);
		if (!reply) throw new Error(`unexpected ${action} ${init?.method}`);
		if (reply === "offline") throw new TypeError("offline");
		return new Response(JSON.stringify(reply.body), {
			status: reply.status,
			headers: reply.retryAfter
				? { "Retry-After": String(reply.retryAfter) }
				: undefined,
		});
	},
);

function found(
	state: StaffInvitationState,
	code: StaffInvitationErrorCode | null = null,
): Reply {
	return {
		status: 200,
		body: {
			centerName: "Trung tâm Thử Nghiệm",
			role: "owner",
			emailHint: "g•••@example.com",
			expiresAt: "2026-12-31T05:00:00.000Z",
			state,
			reason: code && { code, message: STAFF_INVITATION_ERROR_MESSAGES[code] },
		},
	};
}

function refused(
	status: number,
	code: StaffInvitationErrorCode,
	retryAfter?: number,
): Reply {
	return {
		status,
		retryAfter,
		body: { error: STAFF_INVITATION_ERROR_MESSAGES[code], code },
	};
}

const accepted: Reply = {
	status: 200,
	body: {
		orgId: "org-1",
		centerName: "Trung tâm Thử Nghiệm",
		role: "owner",
		redirectTo: "/teacher",
		signInMethodsCleared: true,
	},
};

/** Câu trả lời chỉ tới khi test cho phép. */
function later() {
	let send: (reply: Reply) => void = () => {};
	const reply = new Promise<Reply>((resolve) => {
		send = resolve;
	});
	return { reply, send };
}

function openLink(token: string | null = TOKEN) {
	window.history.replaceState(
		null,
		"",
		token ? `${STAFF_INVITATION_PATH}#token=${token}` : STAFF_INVITATION_PATH,
	);
	captureStaffInvitationToken();
	return render(<Page />);
}

function signIn() {
	authMock.session = {
		user: { id: "u-1", name: "Khách Mời", email: "guest@example.com" },
	};
}

const button = (name: string | RegExp) =>
	screen.getByRole("button", { name }) as HTMLButtonElement;

function requestsTo(action: "lookup" | "accept") {
	return fetchMock.mock.calls.filter(([url]) => String(url).endsWith(action));
}

beforeEach(() => {
	authMock.session = null;
	replies = { lookup: [], accept: [] };
	vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
	cleanup();
	clearStaffInvitationToken();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
	window.history.replaceState(null, "", "/");
});

describe("/staff-invitation", () => {
	it("asks a signed-out person to sign in and never puts the token in a URL", async () => {
		const logs = (["log", "info", "warn", "error"] as const).map((level) =>
			vi.spyOn(console, level).mockImplementation(() => {}),
		);
		replies.lookup = [found("sign_in_required", CODES.SIGN_IN_REQUIRED)];
		openLink();

		expect(
			await screen.findByRole("heading", {
				name: "Lời mời vào Trung tâm Thử Nghiệm",
			}),
		).toBeTruthy();
		expect(screen.getByText("Chủ trung tâm")).toBeTruthy();
		expect(screen.getByText("g•••@example.com")).toBeTruthy();
		fireEvent.click(button("Đăng nhập"));
		fireEvent.click(button("Tạo tài khoản"));

		expect(navMock.redirectAssign.mock.calls).toEqual([
			["/login?returnUrl=%2Fstaff-invitation"],
			["/login?tab=signup&returnUrl=%2Fstaff-invitation"],
		]);
		expect(window.location.href).not.toContain(TOKEN);
		expect(document.documentElement.innerHTML).not.toContain(TOKEN);
		for (const [url, init] of fetchMock.mock.calls) {
			expect(String(url)).not.toContain(TOKEN);
			expect(init).toMatchObject({
				method: "POST",
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ token: TOKEN }),
			});
		}
		for (const log of logs) {
			expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
		}
		expect(readStaffInvitationToken()).toBe(TOKEN);
	});

	it("accepts only after a click, warns before and repeats after", async () => {
		signIn();
		replies.lookup = [found("ready")];
		replies.accept = [accepted];
		openLink();

		await screen.findByRole("button", { name: "Nhận lời mời" });
		expect(screen.getByText("guest@example.com")).toBeTruthy();
		expect(screen.getByText(NEXT_SIGN_IN)).toBeTruthy();
		expect(requestsTo("accept")).toHaveLength(0);

		fireEvent.click(button("Nhận lời mời"));

		const heading = await screen.findByRole("heading", {
			name: "Bạn đã vào Trung tâm Thử Nghiệm",
		});
		await waitFor(() => expect(document.activeElement).toBe(heading));
		expect(screen.getByText(NEXT_SIGN_IN).textContent).toContain("đã bị gỡ");
		expect(readStaffInvitationToken()).toBeNull();
		expect(authMock.refetch).toHaveBeenCalled();
		expect(navMock.redirectAssign).not.toHaveBeenCalled();

		fireEvent.click(button("Vào trung tâm"));
		expect(navMock.redirectAssign).toHaveBeenCalledWith("/teacher");
	});

	it.each([
		["session gone", refused(401, CODES.SIGN_IN_REQUIRED), "sign_in_required"],
		["other account", refused(403, CODES.WRONG_ACCOUNT), "wrong_account"],
		["blocked", refused(409, CODES.OTHER_CENTER), "blocked"],
	] as const)(
		"looks up again when accept is refused: %s",
		async (_name, refusal, next) => {
			signIn();
			const code = (refusal.body as { code: StaffInvitationErrorCode }).code;
			replies.lookup = [found("ready"), found(next, code)];
			replies.accept = [refusal];
			openLink();
			fireEvent.click(
				await screen.findByRole("button", { name: "Nhận lời mời" }),
			);

			expect(
				await screen.findByText(STAFF_INVITATION_ERROR_MESSAGES[code]),
			).toBeTruthy();
			expect(requestsTo("lookup")).toHaveLength(2);
			expect(screen.queryByRole("button", { name: "Nhận lời mời" })).toBeNull();
			expect(readStaffInvitationToken()).toBe(TOKEN);
		},
	);

	it("finds out that a lost accept answer did go through", async () => {
		signIn();
		replies.lookup = [found("ready"), refused(410, CODES.USED)];
		replies.accept = ["offline"];
		openLink();
		fireEvent.click(
			await screen.findByRole("button", { name: "Nhận lời mời" }),
		);

		expect(
			await screen.findByText(STAFF_INVITATION_ERROR_MESSAGES[CODES.USED]),
		).toBeTruthy();
		expect(screen.getByText(NEXT_SIGN_IN)).toBeTruthy();
	});

	it.each([
		[404, CODES.INVALID, false],
		[410, CODES.EXPIRED, false],
		[410, CODES.USED, false],
		[410, CODES.REVOKED, false],
		[409, CODES.CENTER_INACTIVE, true],
	] as const)(
		"explains a link refused with %i %s",
		async (status, code, retry) => {
			replies.lookup = [refused(status, code)];
			openLink();
			expect(
				await screen.findByText(STAFF_INVITATION_ERROR_MESSAGES[code]),
			).toBeTruthy();
			expect(screen.queryByRole("button", { name: "Thử lại" }) !== null).toBe(
				retry,
			);
			fireEvent.click(button("Về trang chính"));
			expect(navMock.redirectAssign).toHaveBeenCalledWith("/");
		},
	);

	it("waits as long as the server asks after too many requests", async () => {
		replies.lookup = [refused(429, CODES.RATE_LIMITED, 2), found("ready")];
		openLink();
		const wait = await screen.findByRole("button", {
			name: "Thử lại sau 2 giây",
		});
		expect((wait as HTMLButtonElement).disabled).toBe(true);
		const retry = await screen.findByRole(
			"button",
			{ name: "Thử lại" },
			{ timeout: 4000 },
		);
		fireEvent.click(retry);
		expect(
			await screen.findByRole("heading", { name: /^Lời mời vào/ }),
		).toBeTruthy();
	});

	it("lets the wrong account sign out and come back here", async () => {
		signIn();
		authMock.signOut.mockResolvedValue({ error: null });
		replies.lookup = [found("wrong_account", CODES.WRONG_ACCOUNT)];
		openLink();
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Đăng xuất để dùng email khác",
			}),
		);
		await waitFor(() =>
			expect(navMock.redirectAssign).toHaveBeenCalledWith(
				"/login?returnUrl=%2Fstaff-invitation",
			),
		);
	});

	it("sends a verification link that returns here and rechecks on focus", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		signIn();
		authMock.sendVerificationEmail.mockResolvedValue({ error: null });
		replies.lookup = [
			found("email_unverified", CODES.EMAIL_UNVERIFIED),
			found("email_unverified", CODES.EMAIL_UNVERIFIED),
			found("ready"),
		];
		openLink();
		fireEvent.click(
			await screen.findByRole("button", { name: "Gửi lại email xác minh" }),
		);
		await screen.findByText("Đã gửi email xác minh tới guest@example.com.");
		expect(authMock.sendVerificationEmail).toHaveBeenCalledWith({
			email: "guest@example.com",
			callbackURL: `${window.location.origin}/verify-email?verified=ok&returnUrl=%2Fstaff-invitation`,
		});

		fireEvent.click(button("Tôi đã xác minh"));
		expect(
			await screen.findByText(/Email vẫn chưa được xác minh/),
		).toBeTruthy();

		// Quay lại ngay thì chưa hỏi máy chủ, quay lại sau một lúc thì có.
		window.dispatchEvent(new Event("focus"));
		expect(requestsTo("lookup")).toHaveLength(2);
		vi.advanceTimersByTime(6_000);
		window.dispatchEvent(new Event("focus"));
		expect(
			await screen.findByRole("button", { name: "Nhận lời mời" }),
		).toBeTruthy();
	});

	it("shows why an account cannot accept", async () => {
		signIn();
		replies.lookup = [found("blocked", CODES.STUDENT_STUDYING)];
		openLink();
		expect(
			await screen.findByText(
				STAFF_INVITATION_ERROR_MESSAGES[CODES.STUDENT_STUDYING],
			),
		).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Nhận lời mời" })).toBeNull();
	});

	it("explains a tab without the token, without calling the API", async () => {
		signIn();
		openLink(null);
		expect(
			await screen.findByRole("heading", {
				name: "Mở lại link trong email lời mời",
			}),
		).toBeTruthy();
		expect(screen.getByText("Quay lại tab đang mở lời mời.")).toBeTruthy();
		expect(screen.getByText("guest@example.com")).toBeTruthy();
		// Người vừa nhận xong rồi tải lại trang cũng tới đây.
		expect(screen.getByText(/Nếu bạn đã nhận lời mời rồi/)).toBeTruthy();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("reads another invitation pasted into the open tab", async () => {
		replies.lookup = [refused(410, CODES.EXPIRED), found("ready")];
		openLink();
		await screen.findByText(STAFF_INVITATION_ERROR_MESSAGES[CODES.EXPIRED]);
		window.location.hash = "#token=second-token";
		expect(
			await screen.findByRole("heading", { name: /^Lời mời vào/ }),
		).toBeTruthy();
		expect(requestsTo("lookup").at(-1)?.[1]?.body).toBe(
			JSON.stringify({ token: "second-token" }),
		);
		expect(window.location.hash).toBe("");
	});

	it.each([[{}], [[]], [null], [{ centerName: "Trung tâm Thử Nghiệm" }]])(
		"offers a retry when a lookup answers 200 with %j",
		async (body) => {
			replies.lookup = [{ status: 200, body }, found("ready")];
			openLink();
			const retry = await screen.findByRole("button", { name: "Thử lại" });
			expect(
				screen.getByRole("heading", { name: "Chưa mở được lời mời" }),
			).toBeTruthy();
			expect(readStaffInvitationToken()).toBe(TOKEN);
			fireEvent.click(retry);
			expect(
				await screen.findByRole("heading", {
					name: "Lời mời vào Trung tâm Thử Nghiệm",
				}),
			).toBeTruthy();
		},
	);

	it.each([[{}], [[]], [null]])(
		"keeps the token and looks up again when accept answers 200 with %j",
		async (body) => {
			signIn();
			replies.lookup = [found("ready")];
			replies.accept = [{ status: 200, body }];
			const { container } = openLink();
			fireEvent.click(
				await screen.findByRole("button", { name: "Nhận lời mời" }),
			);
			expect(await screen.findByText(/Chưa kết nối được/)).toBeTruthy();
			await waitFor(() => expect(requestsTo("lookup")).toHaveLength(2));
			expect(container.textContent).not.toContain("undefined");
			expect(readStaffInvitationToken()).toBe(TOKEN);
		},
	);

	it("moves focus to the heading once the email turns out to be verified", async () => {
		signIn();
		replies.lookup = [
			found("email_unverified", CODES.EMAIL_UNVERIFIED),
			found("ready"),
		];
		openLink();
		const verified = await screen.findByRole("button", {
			name: "Tôi đã xác minh",
		});
		verified.focus();
		fireEvent.click(verified);
		await screen.findByRole("button", { name: "Nhận lời mời" });
		await waitFor(() =>
			expect(document.activeElement).toBe(
				screen.getByRole("heading", { level: 1 }),
			),
		);
	});

	it("moves focus to the heading when the button is pressed as soon as it appears", async () => {
		signIn();
		replies.lookup = [
			found("email_unverified", CODES.EMAIL_UNVERIFIED),
			found("ready"),
		];
		// Bấm ngay khi nút vừa được vẽ, trước khi React chạy các effect còn chờ.
		const observer = new MutationObserver(() => {
			const verified = screen.queryByRole("button", {
				name: "Tôi đã xác minh",
			});
			if (!verified) return;
			observer.disconnect();
			verified.focus();
			verified.click();
		});
		observer.observe(document.body, { childList: true, subtree: true });
		openLink();
		await screen.findByRole("button", { name: "Nhận lời mời" });
		await waitFor(() =>
			expect(document.activeElement).toBe(
				screen.getByRole("heading", { level: 1 }),
			),
		);
	});

	it("announces an automatic recheck without moving focus, even after a press", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		signIn();
		replies.lookup = [
			found("email_unverified", CODES.EMAIL_UNVERIFIED),
			found("email_unverified", CODES.EMAIL_UNVERIFIED),
			found("ready"),
		];
		openLink();
		const verified = await screen.findByRole("button", {
			name: "Tôi đã xác minh",
		});
		const status = screen.getByRole("status");
		expect(status.textContent).toBe(
			STAFF_INVITATION_ERROR_MESSAGES[CODES.EMAIL_UNVERIFIED],
		);
		fireEvent.click(verified);
		await screen.findByText(/Email vẫn chưa được xác minh/);
		await waitFor(() => expect(button("Tôi đã xác minh").disabled).toBe(false));

		vi.advanceTimersByTime(6_000);
		window.dispatchEvent(new Event("focus"));
		await screen.findByRole("button", { name: "Nhận lời mời" });
		await act(async () => {});
		expect(status.isConnected).toBe(true);
		expect(status.textContent).toMatch(/nhận lời mời/);
		expect(document.activeElement).not.toBe(
			screen.getByRole("heading", { level: 1 }),
		);
	});

	it.each([
		["Thử lại", "offline"],
		["Kiểm tra lại", found("blocked", CODES.OTHER_CENTER)],
	] as const)("locks «%s» while it is checking", async (name, first) => {
		signIn();
		const answer = later();
		replies.lookup = [first, answer.reply, found("ready")];
		openLink();
		const press = await screen.findByRole("button", { name });
		fireEvent.click(press);
		fireEvent.click(press);
		expect(
			(
				(await screen.findByRole("button", {
					name: "Đang kiểm tra…",
				})) as HTMLButtonElement
			).disabled,
		).toBe(true);
		await waitFor(() => expect(requestsTo("lookup")).toHaveLength(2));
		answer.send(found("ready"));
		await screen.findByRole("button", { name: "Nhận lời mời" });
		expect(requestsTo("lookup")).toHaveLength(2);
		expect(authMock.refetch).toHaveBeenCalledTimes(1);
	});

	it("shares one lookup when returning to the tab by pressing the button", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		signIn();
		const answer = later();
		replies.lookup = [
			found("email_unverified", CODES.EMAIL_UNVERIFIED),
			answer.reply,
			found("ready"),
		];
		openLink();
		await screen.findByRole("button", { name: "Tôi đã xác minh" });
		// Chờ trang gắn xong phần lắng nghe lúc quay lại tab.
		await act(async () => {});
		vi.advanceTimersByTime(6_000);
		window.dispatchEvent(new Event("focus"));
		fireEvent.click(button("Tôi đã xác minh"));
		await screen.findByRole("button", { name: "Đang kiểm tra…" });
		answer.send(found("ready"));
		await screen.findByRole("button", { name: "Nhận lời mời" });
		expect(requestsTo("lookup")).toHaveLength(2);
	});

	it.each([
		[404, CODES.INVALID],
		[410, CODES.EXPIRED],
		[410, CODES.USED],
		[410, CODES.REVOKED],
	] as const)(
		"forgets a token that is refused for good: %i %s",
		async (status, code) => {
			replies.lookup = [refused(status, code)];
			openLink();
			await screen.findByText(STAFF_INVITATION_ERROR_MESSAGES[code]);
			expect(readStaffInvitationToken()).toBeNull();
		},
	);

	it("shows why accept is refused for good and forgets the token", async () => {
		signIn();
		replies.lookup = [found("ready"), refused(410, CODES.REVOKED)];
		replies.accept = [refused(410, CODES.REVOKED)];
		openLink();
		fireEvent.click(
			await screen.findByRole("button", { name: "Nhận lời mời" }),
		);
		expect(
			await screen.findByText(STAFF_INVITATION_ERROR_MESSAGES[CODES.REVOKED]),
		).toBeTruthy();
		await waitFor(() => expect(readStaffInvitationToken()).toBeNull());
	});

	it("keeps the token when the refusal can pass", async () => {
		replies.lookup = [refused(409, CODES.CENTER_INACTIVE)];
		openLink();
		await screen.findByRole("button", { name: "Thử lại" });
		expect(readStaffInvitationToken()).toBe(TOKEN);
	});

	it.each([
		["accepted", accepted],
		["refused for good", refused(410, CODES.REVOKED)],
	] as const)(
		"keeps a link pasted while the previous one is being %s",
		async (_name, outcome) => {
			signIn();
			const answer = later();
			replies.lookup = [found("ready")];
			replies.accept = [answer.reply];
			openLink();
			fireEvent.click(
				await screen.findByRole("button", { name: "Nhận lời mời" }),
			);
			window.location.hash = "#token=second-token";
			await waitFor(() => expect(requestsTo("lookup")).toHaveLength(2));
			answer.send(outcome);
			await waitFor(() =>
				expect(
					screen.queryByRole("button", { name: "Đang nhận lời mời…" }),
				).toBeNull(),
			);
			expect(readStaffInvitationToken()).toBe("second-token");
			expect(
				screen.queryByText(STAFF_INVITATION_ERROR_MESSAGES[CODES.REVOKED]),
			).toBeNull();
		},
	);

	it("lets an unverified person reload the account when the session is unreadable", async () => {
		replies.lookup = [found("email_unverified", CODES.EMAIL_UNVERIFIED)];
		openLink();
		const reload = await screen.findByRole("button", {
			name: "Tải lại tài khoản đang đăng nhập",
		});
		authMock.refetch.mockImplementationOnce(async () => signIn());
		fireEvent.click(reload);
		expect(
			await screen.findByRole("button", { name: "Tôi đã xác minh" }),
		).toBeTruthy();
	});
});
