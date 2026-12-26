// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);

const authMock = vi.hoisted(() => ({
	requestPasswordReset: vi.fn(),
	resetPassword: vi.fn(),
}));
vi.mock("@/lib/auth-client", () => ({ authClient: authMock }));

import { Route as ForgotRoute } from "./forgot-password";
import { Route as ResetRoute } from "./reset-password";

type TestRoute = {
	component: () => ReactNode;
	validateSearch: (search: Record<string, unknown>) => {
		returnUrl?: string;
	};
};
const forgot = ForgotRoute as unknown as TestRoute;
const reset = ResetRoute as unknown as TestRoute;

beforeEach(() => resetRouterState());
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

it("carries only the invitation page through the reset email", async () => {
	for (const route of [forgot, reset]) {
		expect(
			route.validateSearch({ returnUrl: "/staff-invitation" }).returnUrl,
		).toBe("/staff-invitation");
		expect(
			route.validateSearch({ returnUrl: "//evil.example" }).returnUrl,
		).toBeUndefined();
	}

	authMock.requestPasswordReset.mockResolvedValue({ error: null });
	routerState.search = { returnUrl: "/staff-invitation" };
	const ForgotPage = forgot.component;
	render(<ForgotPage />);
	fireEvent.change(screen.getByLabelText(/^Email/), {
		target: { value: "guest@example.com" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Gửi liên kết đặt lại" }));
	await waitFor(() =>
		expect(authMock.requestPasswordReset).toHaveBeenCalledWith({
			email: "guest@example.com",
			redirectTo: `${window.location.origin}/reset-password?returnUrl=%2Fstaff-invitation`,
		}),
	);
});

it("returns to the invitation after a new password is set", async () => {
	authMock.resetPassword.mockResolvedValue({ error: null });
	routerState.search = { token: "reset-1", returnUrl: "/staff-invitation" };
	const ResetPage = reset.component;
	const { container, rerender } = render(<ResetPage />);
	// Trang tự xóa query ngay khi mở; dấu hiệu vẫn phải còn.
	routerState.search = {};
	rerender(<ResetPage />);
	const backToLogin = () =>
		container.querySelector('a[href^="/login"]')?.getAttribute("href");
	expect(backToLogin()).toBe("/login?returnUrl=%2Fstaff-invitation");
	for (const input of container.querySelectorAll("input")) {
		fireEvent.change(input, { target: { value: "Password123!" } });
	}
	fireEvent.submit(container.querySelector("form") as HTMLFormElement);
	expect(await screen.findByText("Đã đổi mật khẩu.")).toBeTruthy();
	expect(backToLogin()).toBe("/login?returnUrl=%2Fstaff-invitation");
});
