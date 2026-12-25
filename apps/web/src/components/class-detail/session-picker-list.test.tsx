// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClassSession } from "@/lib/class-sessions";
import { SessionPickerList } from "./session-picker-list";

afterEach(cleanup);

function item(day: number, group: "upcoming" | "past") {
	return {
		session: {
			dateISO: `2026-10-${String(day).padStart(2, "0")}`,
			index: day,
			time: "19:00",
		} as unknown as ClassSession,
		group,
		title: `Bài ${day}`,
		note: "",
		tone: "muted" as const,
	};
}

function renderList(
	items: ReturnType<typeof item>[],
	selectedDateISO: string | null = null,
) {
	const onSelect = vi.fn();
	render(
		<SessionPickerList
			items={items}
			total={items.length}
			selectedDateISO={selectedDateISO}
			onSelect={onSelect}
			selectedRef={createRef()}
		/>,
	);
	return onSelect;
}

const rows = () =>
	screen.getAllByTestId("session-row").map((r) => r.textContent ?? "");

describe("SessionPickerList", () => {
	it("previews long groups, keeps the full count, and expands on demand", () => {
		renderList([1, 2, 3, 4, 5, 6].map((d) => item(d, "upcoming")));
		expect(rows()).toHaveLength(3);
		expect(screen.getByRole("heading").textContent).toBe("Sắp tới (6)");
		fireEvent.click(screen.getByRole("button", { name: "Xem thêm 3 buổi" }));
		expect(rows()).toHaveLength(6);
	});

	it("never hides just one or two sessions behind a button", () => {
		renderList([1, 2, 3, 4, 5].map((d) => item(d, "upcoming")));
		expect(rows()).toHaveLength(5);
		expect(screen.queryByTestId("session-group-toggle-upcoming")).toBeNull();
	});

	it("keeps the selected session visible when its group is collapsed", () => {
		renderList(
			[1, 2, 3, 4, 5, 6, 7].map((d) => item(d, "upcoming")),
			"2026-10-07",
		);
		expect(rows().at(-1)).toContain("Bài 7");
		expect(
			screen
				.getByTestId("session-select-2026-10-07")
				.getAttribute("aria-current"),
		).toBe("true");
	});

	it("lists the most recent past session first and reports the picked date", () => {
		const onSelect = renderList([1, 2].map((d) => item(d, "past")));
		expect(rows()[0]).toContain("Bài 2");
		fireEvent.click(screen.getByTestId("session-select-2026-10-01"));
		expect(onSelect).toHaveBeenCalledWith("2026-10-01");
	});
});
