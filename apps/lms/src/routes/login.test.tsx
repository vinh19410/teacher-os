// @vitest-environment jsdom

import { WRONG_ROLE_NOTICE_STORAGE_KEY } from "@teacher-os/auth/wrong-role-notice";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const navMock = vi.hoisted(() => ({
	redirectReplace: vi.fn(),
	redirectAssign: vi.fn(),
	reloadPage: vi.fn(),
}));
vi.mock("@/lib/navigation", () => navMock);

const authMock = vi.hoisted(() => ({
	session: null as {
		user?: {
			id: string;
			email?: string;
			role?: string | null;
			emailVerified?: boolean;
		};
	} | null,
	isPending: false,
	signInEmail: vi.fn(),
	signInSocial: vi.fn(),
	signUpEmail: vi.fn(),
	getSession: vi.fn(),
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
				isPending: authMock.isPending,
			}),
			signIn: {
				email: authMock.signInEmail,
				social: authMock.signInSocial,
			},
			signUp: {
				email: authMock.signUpEmail,
			},
			getSession: authMock.getSession,
			signOut: authMock.signOut,
			sendVerificationEmail: authMock.sendVerificationEmail,
		},
	};
});

import { Route as LoginRoute } from "./login";

const LoginPage = (LoginRoute as unknown as { component: () => ReactNode })
	.component;
const validateSearch = (
	LoginRoute as unknown as {
		validateSearch: (
			search: Record<string, unknown>,
		) => Record<string, unknown>;
	}
).validateSearch;

beforeEach(() => {
	resetRouterState();
	sessionStorage.clear();
	authMock.session = null;
	authMock.isPending = false;
	authMock.signInEmail.mockReset();
	authMock.signInSocial.mockReset();
	authMock.signUpEmail.mockReset();
	authMock.getSession.mockReset();
	authMock.signOut.mockReset();
	authMock.sendVerificationEmail.mockReset();
});

afterEach(() => {
	cleanup();
	sessionStorage.clear();
	vi.clearAllMocks();
});

function requireElement(selector: string): Element {
	const el = document.querySelector(selector);
	if (!el) {
		throw new Error(`Expected element matching ${selector}`);
	}
	return el;
}

describe("Unified /login route", () => {
	it("normalizes numeric blocked=1 and gateStatus from TanStack Router search parser", () => {
		expect(
			validateSearch({
				blocked: 1,
				gateStatus: 403,
				error: "NOT_ADMIN",
				tab: "signup",
			}),
		).toEqual({
			returnUrl: undefined,
			error: "NOT_ADMIN",
			error_description: undefined,
			blocked: 1,
			gateStatus: 403,
			tab: "signup",
		});
	});

	it("renders signin tab by default and switches cleanly to student signup tab", () => {
		render(<LoginPage />);

		const signInTab = screen.getByRole("tab", { name: "Đăng nhập" });
		const signUpTab = screen.getByRole("tab", { name: "Đăng ký" });
		expect(signInTab.getAttribute("aria-selected")).toBe("true");
		expect(signUpTab.getAttribute("aria-selected")).toBe("false");
		expect(document.querySelector("#signin-email")).not.toBeNull();
		expect(document.querySelector("#signin-password")).not.toBeNull();
		expect(screen.getByRole("switch", { name: "Giao diện tối" })).toBeDefined();

		fireEvent.click(signUpTab);
		expect(signUpTab.getAttribute("aria-selected")).toBe("true");
		expect(
			screen.getByRole("heading", { name: "Tạo tài khoản học viên" }),
		).toBeDefined();
		expect(document.querySelector("#signup-name")).not.toBeNull();
		expect(document.querySelector("#signup-email")).not.toBeNull();
		expect(document.querySelector("#signup-password")).not.toBeNull();
		expect(document.querySelector("#signup-confirm-password")).not.toBeNull();
		expect(document.querySelector("#signup-accept-terms")).not.toBeNull();
	});

	it("auto-redirects already authenticated user to role home when blocked !== '1'", () => {
		authMock.session = {
			user: { id: "u1", email: "t@example.com", role: "teacher" },
		};
		routerState.search = { returnUrl: "/teacher/schedule" };

		render(<LoginPage />);
		expect(navMock.redirectReplace).toHaveBeenCalledWith("/teacher/schedule");
	});

	it("blocks auto-redirect loop when blocked=1 and shows sign-out action for NOT_ADMIN", async () => {
		authMock.session = {
			user: { id: "u2", email: "student@example.com", role: "student" },
		};
		authMock.signOut.mockResolvedValue({
			data: { success: true },
			error: null,
		});
		routerState.search = {
			blocked: 1,
			error: "NOT_ADMIN",
			returnUrl: "/platform",
		};

		render(<LoginPage />);

		expect(navMock.redirectReplace).not.toHaveBeenCalled();
		const alert = screen.getByRole("alert");
		expect(alert.textContent).toContain(
			"Tài khoản của bạn không có quyền quản trị.",
		);
		expect(alert.textContent).toContain("student@example.com");
		expect(
			screen.queryByRole("button", { name: /Gửi lại email xác thực/i }),
		).toBeNull();

		fireEvent.click(
			screen.getByRole("button", { name: /Đăng xuất để đổi tài khoản/i }),
		);
		await waitFor(() => {
			expect(authMock.signOut).toHaveBeenCalledTimes(1);
			expect(navMock.redirectAssign).toHaveBeenCalledWith("/login");
		});
	});

	it("shows resend verification button in blocked state for TEACHER_EMAIL_UNVERIFIED", async () => {
		authMock.session = {
			user: {
				id: "u3",
				email: "teacher@example.com",
				role: "teacher",
				emailVerified: false,
			},
		};
		authMock.sendVerificationEmail.mockResolvedValue({
			data: { status: true },
			error: null,
		});
		routerState.search = {
			blocked: 1,
			error: "TEACHER_EMAIL_UNVERIFIED",
		};

		render(<LoginPage />);

		expect(navMock.redirectReplace).not.toHaveBeenCalled();
		expect(screen.getByRole("alert").textContent).toContain(
			"Email tài khoản giáo viên chưa được xác thực",
		);

		fireEvent.click(
			screen.getByRole("button", { name: /Gửi lại email xác thực/i }),
		);
		expect(await screen.findByText(/Đã gửi lại email xác thực/i)).toBeDefined();
		expect(authMock.sendVerificationEmail).toHaveBeenCalledWith({
			email: "teacher@example.com",
			callbackURL: `${window.location.origin}/verify-email?verified=ok`,
		});
	});

	it("exits blocked state to root / when resend reports EMAIL_ALREADY_VERIFIED", async () => {
		authMock.session = {
			user: {
				id: "u3b",
				email: "teacher@example.com",
				role: "teacher",
				emailVerified: false,
			},
		};
		authMock.sendVerificationEmail.mockResolvedValue({
			data: null,
			error: {
				code: "EMAIL_ALREADY_VERIFIED",
				message: "EMAIL_ALREADY_VERIFIED",
			},
		});
		routerState.search = {
			blocked: 1,
			error: "TEACHER_EMAIL_UNVERIFIED",
		};

		render(<LoginPage />);
		fireEvent.click(
			screen.getByRole("button", { name: /Gửi lại email xác thực/i }),
		);

		await waitFor(() => {
			expect(navMock.redirectReplace).toHaveBeenCalledWith("/");
		});
		expect(navMock.reloadPage).not.toHaveBeenCalled();
	});

	it("initiates Google OAuth with /?returnUrl=... callbackURL and /login errorCallbackURL", async () => {
		authMock.signInSocial.mockResolvedValue({ data: {}, error: null });
		routerState.search = { returnUrl: "/teacher/classes/c-1" };

		render(<LoginPage />);
		fireEvent.click(
			screen.getByRole("button", { name: /Tiếp tục với Google/i }),
		);

		await waitFor(() => {
			expect(authMock.signInSocial).toHaveBeenCalledWith({
				provider: "google",
				callbackURL: `${window.location.origin}/?returnUrl=%2Fteacher%2Fclasses%2Fc-1`,
				errorCallbackURL: `${window.location.origin}/login`,
				additionalData: { rememberMe: true },
			});
		});
	});

	it("redirects to role home after email/password sign-in when session cookie verifies", async () => {
		authMock.signInEmail.mockResolvedValue({
			data: { user: { id: "u4", role: "admin" } },
			error: null,
		});
		authMock.getSession.mockResolvedValue({
			data: { user: { id: "u4", role: "admin" } },
			error: null,
		});
		routerState.search = { returnUrl: "/platform/library" };

		render(<LoginPage />);
		fireEvent.change(requireElement("#signin-email"), {
			target: { value: "admin@example.com" },
		});
		fireEvent.change(requireElement("#signin-password"), {
			target: { value: "Password123!" },
		});
		fireEvent.submit(requireElement("#panel-signin"));

		await waitFor(() => {
			expect(authMock.signInEmail).toHaveBeenCalledWith({
				email: "admin@example.com",
				password: "Password123!",
				rememberMe: true,
			});
			expect(authMock.getSession).toHaveBeenCalledTimes(1);
			expect(navMock.redirectAssign).toHaveBeenCalledWith("/platform/library");
		});
	});

	it("defaults Ghi nhớ đăng nhập to checked and propagates unchecked state to both email and Google OAuth", async () => {
		authMock.signInSocial.mockResolvedValue({ data: {}, error: null });
		authMock.signInEmail.mockResolvedValue({
			data: { user: { id: "u4c", role: "student" } },
			error: null,
		});
		authMock.getSession.mockResolvedValue({
			data: { user: { id: "u4c", role: "student" } },
			error: null,
		});

		render(<LoginPage />);
		const checkbox = requireElement("#signin-remember-me") as HTMLInputElement;
		expect(checkbox.checked).toBe(true);

		fireEvent.click(checkbox);
		expect(checkbox.checked).toBe(false);

		fireEvent.click(
			screen.getByRole("button", { name: /Tiếp tục với Google/i }),
		);
		await waitFor(() => {
			expect(authMock.signInSocial).toHaveBeenCalledWith(
				expect.objectContaining({
					provider: "google",
					additionalData: { rememberMe: false },
				}),
			);
		});

		fireEvent.change(requireElement("#signin-email"), {
			target: { value: "student@example.com" },
		});
		fireEvent.change(requireElement("#signin-password"), {
			target: { value: "Password123!" },
		});
		fireEvent.submit(requireElement("#panel-signin"));

		await waitFor(() => {
			expect(authMock.signInEmail).toHaveBeenCalledWith({
				email: "student@example.com",
				password: "Password123!",
				rememberMe: false,
			});
		});
	});

	it("surfaces a session error and does not redirect when sign-in returns role without a live session cookie", async () => {
		authMock.signInEmail.mockResolvedValue({
			data: { user: { id: "u4b", role: "teacher" } },
			error: null,
		});
		authMock.getSession.mockResolvedValue({ data: null, error: null });

		render(<LoginPage />);
		fireEvent.change(requireElement("#signin-email"), {
			target: { value: "teacher@example.com" },
		});
		fireEvent.change(requireElement("#signin-password"), {
			target: { value: "Password123!" },
		});
		fireEvent.submit(requireElement("#panel-signin"));

		await waitFor(() => {
			expect(authMock.getSession).toHaveBeenCalledTimes(1);
			expect(toast.error).toHaveBeenCalledWith(
				"Không thể khởi tạo phiên đăng nhập. Vui lòng thử lại.",
			);
			expect(
				(
					screen.getByRole("button", {
						name: /Tiếp tục với Google/i,
					}) as HTMLButtonElement
				).disabled,
			).toBe(false);
			expect(
				(screen.getByRole("button", { name: "Đăng nhập" }) as HTMLButtonElement)
					.disabled,
			).toBe(false);
		});
		expect(navMock.redirectAssign).not.toHaveBeenCalled();
		expect(screen.queryByText("Đăng nhập thành công")).toBeNull();
	});

	it("surfaces a session error and does not redirect when sign-up returns role without a live session cookie", async () => {
		authMock.signUpEmail.mockResolvedValue({
			data: { user: { id: "u5b", role: "student" } },
			error: null,
		});
		authMock.getSession.mockResolvedValue({ data: null, error: null });
		routerState.search = { tab: "signup" };

		render(<LoginPage />);
		fireEvent.change(requireElement("#signup-name"), {
			target: { value: "Nguyễn Minh Anh" },
		});
		fireEvent.change(requireElement("#signup-email"), {
			target: { value: "student@example.com" },
		});
		fireEvent.change(requireElement("#signup-password"), {
			target: { value: "Password123!" },
		});
		fireEvent.change(requireElement("#signup-confirm-password"), {
			target: { value: "Password123!" },
		});
		fireEvent.click(requireElement("#signup-accept-terms"));
		fireEvent.submit(requireElement("#panel-signup"));

		await waitFor(() => {
			expect(authMock.getSession).toHaveBeenCalledTimes(1);
			expect(toast.error).toHaveBeenCalledWith(
				"Tài khoản đã tạo nhưng chưa thể bắt đầu phiên đăng nhập. Vui lòng đăng nhập lại.",
			);
			expect(
				(
					screen.getByRole("button", {
						name: /Tiếp tục với Google/i,
					}) as HTMLButtonElement
				).disabled,
			).toBe(false);
			expect(
				(
					screen.getByRole("button", {
						name: "Tạo tài khoản học viên",
					}) as HTMLButtonElement
				).disabled,
			).toBe(false);
		});
		expect(navMock.redirectAssign).not.toHaveBeenCalled();
		expect(screen.queryByText("Tài khoản đã tạo")).toBeNull();
	});

	it("renders normal login form when ?blocked=1 is opened without an active session and does not strip blocked while session is pending", () => {
		authMock.isPending = true;
		authMock.session = null;
		routerState.search = { blocked: 1, error: "NOT_ADMIN" };

		const { rerender } = render(<LoginPage />);
		expect(routerState.navigate).not.toHaveBeenCalled();

		authMock.isPending = false;
		authMock.session = {
			user: { id: "u-blocked", email: "blocked@example.com", role: "admin" },
		};
		rerender(<LoginPage />);
		expect(routerState.navigate).not.toHaveBeenCalled();
		expect(navMock.redirectReplace).not.toHaveBeenCalled();
		expect(screen.getByRole("alert").textContent).toContain(
			"Tài khoản của bạn không có quyền quản trị.",
		);

		authMock.session = null;
		rerender(<LoginPage />);
		expect(document.querySelector("#signin-email")).not.toBeNull();
		expect(screen.queryByText("Không thể truy cập trang này")).toBeNull();
	});

	it("verifies session cookie on email/password sign-up and redirects by assigned role", async () => {
		authMock.signUpEmail.mockResolvedValue({
			data: { user: { id: "u5" } },
			error: null,
		});
		authMock.getSession.mockResolvedValue({
			data: { user: { id: "u5", role: "student" } },
			error: null,
		});
		routerState.search = { tab: "signup" };

		render(<LoginPage />);
		fireEvent.change(requireElement("#signup-name"), {
			target: { value: "Nguyễn Minh Anh" },
		});
		fireEvent.change(requireElement("#signup-email"), {
			target: { value: "student@example.com" },
		});
		fireEvent.change(requireElement("#signup-password"), {
			target: { value: "Password123!" },
		});
		fireEvent.change(requireElement("#signup-confirm-password"), {
			target: { value: "Password123!" },
		});
		fireEvent.click(requireElement("#signup-accept-terms"));
		fireEvent.submit(requireElement("#panel-signup"));

		await waitFor(() => {
			expect(authMock.signUpEmail).toHaveBeenCalledWith({
				name: "Nguyễn Minh Anh",
				email: "student@example.com",
				password: "Password123!",
				callbackURL: `${window.location.origin}/verify-email?verified=ok`,
			});
			expect(authMock.getSession).toHaveBeenCalledTimes(1);
			expect(navMock.redirectAssign).toHaveBeenCalledWith("/student");
		});
	});

	it.each(["teacher", "student", "admin"])(
		"sends a signed-in %s back to the invitation instead of the role home",
		(role) => {
			authMock.session = { user: { id: "u-inv", role } };
			routerState.search = { returnUrl: "/staff-invitation" };
			render(<LoginPage />);
			expect(navMock.redirectReplace).toHaveBeenCalledWith("/staff-invitation");
			expect(
				window.sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY),
			).toBeNull();
		},
	);

	it("keeps the invitation through sign-up, Google, its error page and Quên mật khẩu", async () => {
		authMock.signUpEmail.mockResolvedValue({
			data: { user: { id: "u-inv" } },
			error: null,
		});
		authMock.getSession.mockResolvedValue({
			data: { user: { id: "u-inv", role: "student" } },
			error: null,
		});
		authMock.signInSocial.mockResolvedValue({ data: {}, error: null });
		routerState.search = { tab: "signup", returnUrl: "/staff-invitation" };
		const { origin } = window.location;

		render(<LoginPage />);
		expect(screen.getByRole("heading", { name: "Tạo tài khoản" })).toBeTruthy();
		expect(screen.getByText(/Dùng đúng email đã nhận lời mời/)).toBeTruthy();
		expect(
			requireElement('a[href^="/forgot-password"]').getAttribute("href"),
		).toBe("/forgot-password?returnUrl=%2Fstaff-invitation");
		const forgotLink = requireElement('a[href^="/forgot-password"]');
		expect(forgotLink.className).toContain("inline-flex");
		expect(forgotLink.className).toContain("min-h-6");

		fireEvent.click(
			screen.getByRole("button", { name: /Tiếp tục với Google/i }),
		);
		await waitFor(() =>
			expect(authMock.signInSocial).toHaveBeenCalledWith(
				expect.objectContaining({
					callbackURL: `${origin}/?returnUrl=%2Fstaff-invitation`,
					errorCallbackURL: `${origin}/login?returnUrl=%2Fstaff-invitation`,
				}),
			),
		);

		for (const [id, value] of [
			["#signup-name", "Khách Mời"],
			["#signup-email", "guest@example.com"],
			["#signup-password", "Password123!"],
			["#signup-confirm-password", "Password123!"],
		] as const) {
			fireEvent.change(requireElement(id), { target: { value } });
		}
		fireEvent.click(requireElement("#signup-accept-terms"));
		fireEvent.submit(requireElement("#panel-signup"));
		await waitFor(() =>
			expect(navMock.redirectAssign).toHaveBeenCalledWith("/staff-invitation"),
		);
		expect(authMock.signUpEmail).toHaveBeenCalledWith(
			expect.objectContaining({
				callbackURL: `${origin}/verify-email?verified=ok&returnUrl=%2Fstaff-invitation`,
			}),
		);
	});

	it("shows an invited person how to get in when Google meets an unverified password account", () => {
		routerState.search = {
			returnUrl: "/staff-invitation",
			error: "account_not_linked",
		};
		const { rerender } = render(<LoginPage />);
		// Trang tự xóa lỗi khỏi địa chỉ; hướng dẫn vẫn phải còn.
		routerState.search = { returnUrl: "/staff-invitation" };
		rerender(<LoginPage />);

		const notice = screen.getByRole("alert");
		expect(notice.textContent).toContain("chưa đăng nhập bằng Google được");
		expect(
			within(notice)
				.getByRole("link", { name: "Quên mật khẩu" })
				.getAttribute("href"),
		).toBe("/forgot-password?returnUrl=%2Fstaff-invitation");
		expect(toast.error).not.toHaveBeenCalled();
	});

	it.each([
		["account_not_linked", undefined],
		["account_not_linked", "/teacher"],
		["access_denied", "/staff-invitation"],
	])(
		"keeps the usual Google error for %s with returnUrl %s",
		(error, returnUrl) => {
			routerState.search = { returnUrl, error };
			render(<LoginPage />);
			expect(toast.error).toHaveBeenCalledExactlyOnceWith(
				"Đăng nhập Google thất bại. Vui lòng thử lại.",
			);
			expect(screen.queryByRole("alert")).toBeNull();
		},
	);

	it("blocks sign-up when the confirmation does not match or terms are unchecked", async () => {
		routerState.search = { tab: "signup" };
		render(<LoginPage />);
		fireEvent.change(requireElement("#signup-name"), {
			target: { value: "Nguyễn Minh Anh" },
		});
		fireEvent.change(requireElement("#signup-email"), {
			target: { value: "student@example.com" },
		});
		fireEvent.change(requireElement("#signup-password"), {
			target: { value: "Password123!" },
		});
		fireEvent.change(requireElement("#signup-confirm-password"), {
			target: { value: "Password456!" },
		});
		fireEvent.submit(requireElement("#panel-signup"));

		await waitFor(() => {
			expect(
				document.querySelector("#signup-confirm-password-error")?.textContent,
			).toContain("Mật khẩu nhập lại chưa khớp");
		});
		expect(
			document.querySelector("#signup-accept-terms-error")?.textContent,
		).toContain("Vui lòng đồng ý với điều khoản sử dụng");
		expect(authMock.signUpEmail).not.toHaveBeenCalled();

		fireEvent.change(requireElement("#signup-password"), {
			target: { value: "Password456!" },
		});
		expect(document.querySelector("#signup-confirm-password-error")).toBeNull();
	});

	it("marks teacher notice when student signs in via /login?returnUrl=%2Fteacher%2Fdashboard and redirects to /student", async () => {
		authMock.signInEmail.mockResolvedValue({
			data: { user: { id: "u-stu", role: "student" } },
			error: null,
		});
		authMock.getSession.mockResolvedValue({
			data: { user: { id: "u-stu", role: "student" } },
			error: null,
		});
		routerState.search = { returnUrl: "/teacher/dashboard" };

		render(<LoginPage />);
		fireEvent.change(requireElement("#signin-email"), {
			target: { value: "student@example.com" },
		});
		fireEvent.change(requireElement("#signin-password"), {
			target: { value: "Password123!" },
		});
		fireEvent.submit(requireElement("#panel-signin"));

		await waitFor(() => {
			expect(navMock.redirectAssign).toHaveBeenCalledWith("/student");
		});
		expect(sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe(
			"teacher",
		);
	});

	it("marks teacher notice when already-authenticated student lands on /login?returnUrl=%2Fteacher", () => {
		authMock.session = {
			user: { id: "u-stu-2", email: "s2@example.com", role: "student" },
		};
		routerState.search = { returnUrl: "/teacher" };

		render(<LoginPage />);
		expect(navMock.redirectReplace).toHaveBeenCalledWith("/student");
		expect(sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe(
			"teacher",
		);
	});

	it("preserves class material deep-link returnUrl for student and denies teacher with wrong-role notice", async () => {
		const deepLink = "/student/classes/c-1/materials/m-1";
		authMock.signInEmail.mockResolvedValue({
			data: { user: { id: "u-stu-deep", role: "student" } },
			error: null,
		});
		authMock.getSession.mockResolvedValue({
			data: { user: { id: "u-stu-deep", role: "student" } },
			error: null,
		});
		routerState.search = { returnUrl: deepLink };

		const { unmount } = render(<LoginPage />);
		fireEvent.change(requireElement("#signin-email"), {
			target: { value: "student@example.com" },
		});
		fireEvent.change(requireElement("#signin-password"), {
			target: { value: "Password123!" },
		});
		fireEvent.submit(requireElement("#panel-signin"));

		await waitFor(() => {
			expect(navMock.redirectAssign).toHaveBeenCalledWith(deepLink);
		});
		unmount();

		navMock.redirectAssign.mockReset();
		sessionStorage.clear();
		authMock.signInEmail.mockResolvedValue({
			data: { user: { id: "u-tch-deep", role: "teacher" } },
			error: null,
		});
		authMock.getSession.mockResolvedValue({
			data: { user: { id: "u-tch-deep", role: "teacher" } },
			error: null,
		});
		routerState.search = { returnUrl: deepLink };

		render(<LoginPage />);
		fireEvent.change(requireElement("#signin-email"), {
			target: { value: "teacher@example.com" },
		});
		fireEvent.change(requireElement("#signin-password"), {
			target: { value: "Password123!" },
		});
		fireEvent.submit(requireElement("#panel-signin"));

		await waitFor(() => {
			expect(navMock.redirectAssign).toHaveBeenCalledWith("/teacher");
		});
		expect(sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe(
			"student",
		);
	});
});
