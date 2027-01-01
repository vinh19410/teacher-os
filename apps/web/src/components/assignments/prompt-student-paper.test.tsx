// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { AssignmentPrompt } from "@/lib/mock-data";
import { PromptStudentPaper } from "./prompt-student-paper";

afterEach(cleanup);

function prompt(overrides: Partial<AssignmentPrompt> = {}): AssignmentPrompt {
	return {
		id: "ap1",
		skill: "reading",
		part: "p3",
		type: "features",
		task: "p3",
		genre: "features",
		title: "Features",
		band: "7.0",
		source: "",
		prompt: "",
		intro: "Match each feature with the correct person.",
		passage: "The canal builders changed the landscape forever.",
		optionBank: ["Isambard Kingdom Brunel", "Charles Darwin"],
		questions: [
			{ stem: "The first boat", opts: null, answer: "SECRET_KEY", alts: "" },
		],
		note: "SECRET_NOTE",
		status: "ready",
		createdAt: "2026-09-25T00:00:00.000Z",
		...overrides,
	};
}

describe("PromptStudentPaper", () => {
	it("shows the passage, option bank and question without the key or teacher note", () => {
		const { container } = render(<PromptStudentPaper prompt={prompt()} />);
		expect(container.textContent).toContain("The canal builders");
		expect(container.textContent).toContain("Isambard Kingdom Brunel");
		expect(container.textContent).toContain("The first boat");
		expect(container.innerHTML).not.toContain("SECRET");
	});

	it("warns when a matching prompt has no option bank", () => {
		render(<PromptStudentPaper prompt={prompt({ optionBank: [] })} />);
		expect(screen.getByText(/Thiếu ngân hàng lựa chọn/)).toBeTruthy();
	});

	it("lets the teacher type an answer and clears it when another prompt is selected", () => {
		const cloze = (id: string) =>
			prompt({
				id,
				part: "p1",
				type: "note",
				optionBank: [],
				questions: [
					{ stem: "Made of ____.", opts: null, answer: "iron", alts: "" },
				],
			});
		const { rerender } = render(<PromptStudentPaper prompt={cloze("a")} />);
		const field = () =>
			screen.getByLabelText("Điền đáp án câu 1") as HTMLInputElement;
		fireEvent.change(field(), { target: { value: "steel" } });
		expect(field().value).toBe("steel");
		rerender(<PromptStudentPaper prompt={cloze("b")} />);
		expect(field().value).toBe("");
	});

	it("adds the draft note only when asked", () => {
		const { rerender } = render(<PromptStudentPaper prompt={prompt()} />);
		expect(screen.queryByText(/Bản nháp chỉ bạn nhìn thấy/)).toBeNull();
		rerender(<PromptStudentPaper prompt={prompt()} showDraftNote />);
		expect(screen.getByText(/Bản nháp chỉ bạn nhìn thấy/)).toBeTruthy();
	});

	it("plays the saved audio of a listening prompt", () => {
		render(
			<PromptStudentPaper
				prompt={prompt({
					skill: "listening",
					part: "s1",
					type: "form",
					passage: "",
					hasAudio: true,
				})}
			/>,
		);
		expect(screen.getByTestId("quiz-audio-player").getAttribute("src")).toMatch(
			/ap1/,
		);
	});
});
