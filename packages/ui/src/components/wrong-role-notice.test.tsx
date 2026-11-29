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

	it("shows the banner once, then clears the flag", () => {
		sessionStorage.setItem(KEY, "1");
		render(<WrongRoleNotice storageKey={KEY} />);
		expect(screen.getByRole("status").textContent).toContain(
			"Đã chuyển về đúng cổng",
		);
		expect(sessionStorage.getItem(KEY)).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Đã hiểu" }));
		expect(screen.queryByTestId("wrong-role-notice")).toBeNull();
	});
});
