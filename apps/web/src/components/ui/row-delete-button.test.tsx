// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RowDeleteButton } from "./row-delete-button";

vi.mock("sonner", () => ({ toast: { info: vi.fn() } }));

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe("RowDeleteButton", () => {
	it("names the object, shows Xóa, and never uses a solid red fill", () => {
		const onClick = vi.fn();
		render(<RowDeleteButton label="Xóa giáo trình A" onClick={onClick} />);
		const button = screen.getByRole("button", { name: "Xóa giáo trình A" });
		expect(button.textContent).toBe("Xóa");
		const classes = button.className.split(" ");
		expect(classes).toContain("text-destructive");
		expect(classes).not.toContain("bg-destructive");
		// Nền hover xám của ghost phải bị thay, không đứng cạnh nền đỏ nhạt.
		expect(classes).not.toContain("hover:bg-accent");
		expect(classes).not.toContain("hover:text-accent-foreground");
		expect(classes).not.toContain("dark:hover:bg-accent/50");
		fireEvent.click(button);
		expect(onClick).toHaveBeenCalledTimes(1);
	});

	it("keeps the accessible name when only the icon is shown", () => {
		render(<RowDeleteButton iconOnly label="Xóa mẫu A" onClick={vi.fn()} />);
		expect(screen.getByRole("button", { name: "Xóa mẫu A" }).textContent).toBe(
			"",
		);
	});

	it("stays focusable when locked and tells why instead of deleting", () => {
		const onClick = vi.fn();
		const reason = "Đang dùng 2 lớp";
		render(
			<RowDeleteButton label="Xóa A" lockedReason={reason} onClick={onClick} />,
		);
		const button = screen.getByRole("button", {
			name: "Xóa A",
		}) as HTMLButtonElement;
		expect(button.disabled).toBe(false);
		expect(button.getAttribute("aria-disabled")).toBe("true");
		expect(button.title).toBe(reason);
		const describedBy = button.getAttribute("aria-describedby") ?? "";
		expect(document.getElementById(describedBy)?.textContent).toBe(reason);
		button.focus();
		expect(document.activeElement).toBe(button);

		fireEvent.click(button);
		expect(onClick).not.toHaveBeenCalled();
		expect(toast.info).toHaveBeenCalledWith(reason, expect.anything());
	});

	it("blocks clicks while the row is busy", () => {
		const onClick = vi.fn();
		render(<RowDeleteButton disabled label="Xóa A" onClick={onClick} />);
		fireEvent.click(screen.getByRole("button", { name: "Xóa A" }));
		expect(onClick).not.toHaveBeenCalled();
	});
});
