import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { WrongRoleNotice } from "./wrong-role-notice";

const KEY = "teacher-os:wrong-role-notice";

afterEach(() => {
	cleanup();
	sessionStorage.clear();
});

describe("WrongRoleNotice", () => {
	it("stays hidden when the flag is absent", () => {
		render(<WrongRoleNotice storageKey={KEY} />);
		expect(screen.queryByTestId("wrong-role-notice")).toBeNull();
	});

	it("stays hidden when the flag contains an unrecognized value", () => {
		sessionStorage.setItem(KEY, "unknown");
		render(<WrongRoleNotice storageKey={KEY} />);
		expect(screen.queryByTestId("wrong-role-notice")).toBeNull();
	});

	it("shows legacy banner once for '1', then clears the flag", () => {
		sessionStorage.setItem(KEY, "1");
		render(<WrongRoleNotice storageKey={KEY} />);
		expect(screen.getByRole("status").textContent).toContain(
			"Tài khoản này không mở được trang vừa rồi. Đã chuyển về đúng cổng.",
		);
		expect(sessionStorage.getItem(KEY)).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Đã hiểu" }));
		expect(screen.queryByTestId("wrong-role-notice")).toBeNull();
	});

	it.each([
		[
			"teacher",
			"Tài khoản của bạn không có quyền truy cập khu vực giáo viên. Đã chuyển về đúng cổng.",
		],
		[
			"student",
			"Tài khoản của bạn không có quyền truy cập khu vực học viên. Đã chuyển về đúng cổng.",
		],
		[
			"admin",
			"Tài khoản của bạn không có quyền truy cập khu vực quản trị. Đã chuyển về đúng cổng.",
		],
	])(
		"shows area-specific permission message for '%s' and clears the flag",
		(area, expected) => {
			sessionStorage.setItem(KEY, area);
			render(<WrongRoleNotice storageKey={KEY} />);
			expect(screen.getByTestId("wrong-role-notice").textContent).toContain(
				expected,
			);
			expect(sessionStorage.getItem(KEY)).toBeNull();
		},
	);
});
