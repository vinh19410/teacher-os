// @vitest-environment jsdom

import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);

import { validateChangelogSearch } from "@/lib/changelog-search";
import { ChangelogPage } from "./changelog-page";

const SAMPLE_MD = [
	"# Changelog",
	"",
	"## 2026-12-05",
	"### Added",
	"- **Tính năng mới (`apps/web`):** thêm bộ từ vựng (#1154)",
	"  - Hỗ trợ `apps/student/src/components/placement/placement-test-runner.tsx`",
	"### Removed",
	"- Gỡ bỏ cờ cũ không còn dùng (#1150)",
	"",
	"## 2026-11-28",
	"### Fixed",
	"- Sửa lỗi Zoom API không tạo được link (#1031) <script>alert(1)</script>",
].join("\n");

function buildManyDaysMarkdown(dayCount: number): string {
	const lines = ["# Changelog"];
	for (let i = 0; i < dayCount; i++) {
		const day = String(25 - i).padStart(2, "0");
		lines.push(`## 2026-11-${day}`);
		lines.push("### Added");
		lines.push(`- Thay đổi ngày ${day} (#${900 + i})`);
	}
	return lines.join("\n");
}

describe("validateChangelogSearch", () => {
	it("normalizes q, type, and month and drops invalid or default values", () => {
		expect(validateChangelogSearch({})).toEqual({
			q: undefined,
			type: undefined,
			month: undefined,
		});
		expect(
			validateChangelogSearch({
				q: "  zoom link  ",
				type: "fixed",
				month: "2026-11",
			}),
		).toEqual({
			q: "zoom link",
			type: "fixed",
			month: "2026-11",
		});
		expect(
			validateChangelogSearch({
				q: "   ",
				type: "all",
				month: "2026-13",
			}),
		).toEqual({
			q: undefined,
			type: undefined,
			month: undefined,
		});
		expect(
			validateChangelogSearch({
				type: "unknown",
				month: "invalid",
				q: "a".repeat(250),
			}),
		).toEqual({
			q: "a".repeat(200),
			type: undefined,
			month: undefined,
		});
	});
});

describe("ChangelogPage", () => {
	beforeEach(() => {
		resetRouterState();
		vi.useFakeTimers();
	});

	afterEach(() => {
		cleanup();
		vi.useRealTimers();
	});

	it("renders formatted dates, newest badge, sub-bullets, safe rich text without destructive badge or XSS", () => {
		const { container } = render(<ChangelogPage rawContent={SAMPLE_MD} />);

		expect(
			screen.getByRole("heading", { level: 1, name: "Nhật ký cập nhật" }),
		).toBeTruthy();
		expect(screen.getByText("05/12/2026")).toBeTruthy();
		expect(screen.getByText("28/11/2026")).toBeTruthy();
		expect(screen.getAllByText("Mới nhất")).toHaveLength(1);

		const codeEl = screen.getByText(
			"apps/student/src/components/placement/placement-test-runner.tsx",
		);
		expect(codeEl.tagName).toBe("CODE");
		expect(codeEl.className).toContain("[overflow-wrap:anywhere]");

		// Removed section must never use destructive red badge.
		expect(container.querySelector(".bg-destructive")).toBeNull();
		// XSS script tag must render as literal text, never executable <script>.
		expect(container.querySelector("script")).toBeNull();
		expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeTruthy();
		// Single aria-live="polite" region.
		expect(container.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
	});

	it("debounces search input by 300ms before navigating to /changelog", () => {
		render(<ChangelogPage rawContent={SAMPLE_MD} />);
		const input = screen.getByLabelText("Tìm trong nhật ký cập nhật");

		fireEvent.change(input, { target: { value: "zoom" } });
		expect(routerState.navigate).not.toHaveBeenCalled();

		act(() => {
			vi.advanceTimersByTime(299);
		});
		expect(routerState.navigate).not.toHaveBeenCalled();

		act(() => {
			vi.advanceTimersByTime(1);
		});
		expect(routerState.navigate).toHaveBeenCalledTimes(1);
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/changelog",
			search: { q: "zoom" },
			replace: true,
			resetScroll: false,
		});
	});

	it("updates URL on category ChipFilter click and shows accurate cross-filtered counts", () => {
		routerState.search = { month: "2026-12" };
		render(<ChangelogPage rawContent={SAMPLE_MD} />);

		const addedChip = screen.getByRole("button", { name: "Tính năng mới" });
		expect(addedChip.textContent).toContain("1");
		const fixedChip = screen.getByRole("button", { name: "Sửa lỗi" });
		expect(fixedChip.textContent).toContain("0");

		fireEvent.click(screen.getByRole("button", { name: "Đã gỡ bỏ" }));
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/changelog",
			search: { type: "removed", month: "2026-12" },
			replace: true,
			resetScroll: false,
		});
	});

	it("updates URL on month Select change, preserves unknown valid YYYY-MM month option, and clears all filters", () => {
		routerState.search = { q: "zoom", type: "fixed", month: "2025-01" };
		render(<ChangelogPage rawContent={SAMPLE_MD} />);

		const select = screen.getByLabelText("Lọc theo tháng") as HTMLSelectElement;
		expect(select.value).toBe("2025-01");
		expect(
			screen.getByText("Không có thay đổi nào phù hợp với bộ lọc."),
		).toBeTruthy();

		fireEvent.change(select, { target: { value: "2026-11" } });
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/changelog",
			search: { q: "zoom", type: "fixed", month: "2026-11" },
			replace: true,
			resetScroll: false,
		});

		const clearButtons = screen.getAllByRole("button", { name: "Xóa bộ lọc" });
		fireEvent.click(clearButtons[0] as HTMLElement);
		expect(
			(screen.getByLabelText("Tìm trong nhật ký cập nhật") as HTMLInputElement)
				.value,
		).toBe("");
		expect(routerState.navigate).toHaveBeenLastCalledWith({
			to: "/changelog",
			search: {},
			replace: true,
			resetScroll: false,
		});
	});

	it("batches 10 days per page, reveals more on Xem thêm, and resets batch when filter changes", () => {
		const md15 = buildManyDaysMarkdown(15);
		const { rerender } = render(<ChangelogPage rawContent={md15} />);

		expect(screen.getByText("25/11/2026")).toBeTruthy();
		expect(screen.getByText("16/11/2026")).toBeTruthy();
		expect(screen.queryByText("15/11/2026")).toBeNull();

		fireEvent.click(
			screen.getByRole("button", { name: /Xem thêm \(5 ngày còn lại\)/ }),
		);
		expect(screen.getByText("15/11/2026")).toBeTruthy();
		expect(screen.getByText("11/11/2026")).toBeTruthy();

		// Changing URL filter resets visible days back to 10.
		routerState.search = { type: "added" };
		rerender(<ChangelogPage rawContent={md15} />);
		expect(screen.queryByText("15/11/2026")).toBeNull();
	});

	it("toggles mobile filter collapse state via aria-expanded", () => {
		routerState.search = { type: "fixed" };
		render(<ChangelogPage rawContent={SAMPLE_MD} />);

		const toggleBtn = screen.getByRole("button", { name: /Bộ lọc/ });
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
		fireEvent.click(toggleBtn);
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
	});

	it("focuses the search input on `/` except when typing in an input or open dialog", () => {
		const { container } = render(<ChangelogPage rawContent={SAMPLE_MD} />);
		const searchInput = screen.getByRole("textbox", {
			name: "Tìm trong nhật ký cập nhật",
		});

		expect(searchInput.getAttribute("maxLength")).toBe("200");

		fireEvent.keyDown(document, { key: "/" });
		expect(document.activeElement).toBe(searchInput);

		// Ignore `/` when focused inside another input or open dialog.
		const extraInput = document.createElement("input");
		container.appendChild(extraInput);
		extraInput.focus();
		fireEvent.keyDown(extraInput, { key: "/" });
		expect(document.activeElement).toBe(extraInput);

		const dialog = document.createElement("div");
		dialog.setAttribute("role", "dialog");
		const outsideTarget = document.createElement("button");
		container.appendChild(dialog);
		container.appendChild(outsideTarget);
		outsideTarget.focus();
		fireEvent.keyDown(outsideTarget, { key: "/" });
		expect(document.activeElement).toBe(outsideTarget);
	});
});
