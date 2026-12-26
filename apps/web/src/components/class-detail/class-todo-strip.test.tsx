// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClassTodoStrip } from "./class-todo-strip";

afterEach(cleanup);

function renderStrip(
	props: Partial<Parameters<typeof ClassTodoStrip>[0]> = {},
) {
	const handlers = {
		onOpenSession: vi.fn(),
		onOpenToGrade: vi.fn(),
		onOpenMissing: vi.fn(),
	};
	render(
		<ClassTodoStrip
			unmarkedSessionDates={[]}
			awaitingGradeCount={0}
			missingSubmissionCount={0}
			{...handlers}
			{...props}
		/>,
	);
	return handlers;
}

describe("ClassTodoStrip", () => {
	it("renders nothing when no work is waiting", () => {
		renderStrip();
		expect(screen.queryByTestId("class-todo-strip")).toBeNull();
	});

	it("opens the latest unmarked session", () => {
		const { onOpenSession } = renderStrip({
			unmarkedSessionDates: ["2026-10-05", "2026-10-12"],
		});
		fireEvent.click(
			screen.getByRole("button", { name: "2 buổi chưa điểm danh" }),
		);
		expect(onOpenSession).toHaveBeenCalledWith("2026-10-12");
	});

	it("routes grading and missing work to their own destinations", () => {
		const { onOpenToGrade, onOpenMissing } = renderStrip({
			awaitingGradeCount: 2,
			missingSubmissionCount: 1,
		});
		fireEvent.click(screen.getByRole("button", { name: "Chấm 2 bài đã nộp" }));
		expect(onOpenToGrade).toHaveBeenCalledOnce();
		expect(onOpenMissing).not.toHaveBeenCalled();
		fireEvent.click(
			screen.getByRole("button", {
				name: "1 bài hết hạn còn thiếu người nộp",
			}),
		);
		expect(onOpenMissing).toHaveBeenCalledOnce();
	});
});
