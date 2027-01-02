import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
	QuizRuntimeExitContent,
	QuizRuntimeHeaderBar,
	quizRuntimeExitClassName,
} from "./quiz-runtime-header-bar";

afterEach(() => {
	cleanup();
});

describe("quizRuntimeExitClassName", () => {
	it("returns compact icon-only classes below sm and restores text button from sm upward", () => {
		const classes = quizRuntimeExitClassName();
		expect(classes).toContain("group/back");
		expect(classes).toContain("border-input");
		expect(classes).toContain("focus-visible:shadow-[var(--focus-ring)]");
		expect(classes).toContain("relative");
		expect(classes).toContain("min-h-10");
		expect(classes).toContain("min-w-10");
		expect(classes).toContain("px-0");
		expect(classes).toContain("sm:min-h-9");
		expect(classes).toContain("sm:min-w-0");
		expect(classes).toContain("sm:px-3");
		expect(/(?:^|\s)px-3(?:\s|$)/.test(classes)).toBe(false);
	});

	it("forwards custom className overrides", () => {
		const classes = quizRuntimeExitClassName("ml-2");
		expect(classes).toContain("ml-2");
		expect(classes).toContain("min-w-10");
	});
});

describe("QuizRuntimeExitContent", () => {
	it("keeps decorative arrow icon and full accessible label hidden visually below sm", () => {
		render(
			<button type="button" className={quizRuntimeExitClassName()}>
				<QuizRuntimeExitContent label="Danh sách bài tập" />
			</button>,
		);

		const button = screen.getByRole("button", { name: "Danh sách bài tập" });
		expect(button.getAttribute("title")).toBeNull();

		const svg = button.querySelector("svg");
		expect(svg).not.toBeNull();
		expect(svg?.getAttribute("aria-hidden")).toBe("true");

		const span = button.querySelector("span");
		expect(span).not.toBeNull();
		expect(span?.textContent).toBe("Danh sách bài tập");
		expect(span?.className).toContain("sr-only");
		expect(span?.className).toContain("sm:not-sr-only");
		expect(span?.className).toContain("sm:whitespace-nowrap");
	});
});

describe("QuizRuntimeHeaderBar", () => {
	it("truncates dueText so narrow viewports do not overlap the right cluster", () => {
		render(
			<QuizRuntimeHeaderBar
				title="Nghe điền từ: Trái cây lạ"
				dueText="Hạn: 17:00 15/11"
				saveState="saved"
				onSubmitClick={() => undefined}
				exitControl={
					<button type="button" className={quizRuntimeExitClassName()}>
						<QuizRuntimeExitContent label="Danh sách bài tập" />
					</button>
				}
			/>,
		);

		const due = screen.getByTestId("quiz-runtime-due");
		expect(due.className).toContain("truncate");
		expect(due.className).toContain("shrink-0");
		expect(due.className).toContain("whitespace-nowrap");
	});
});
