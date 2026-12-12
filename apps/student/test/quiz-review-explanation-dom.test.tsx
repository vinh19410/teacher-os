// @vitest-environment jsdom
import { QuizQuestionItem } from "@teacher-os/ui/components/quiz/quiz-question-item";
import {
	type QuizReviewInfo,
	QuizReviewItem,
} from "@teacher-os/ui/components/quiz/quiz-review-item";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
	cleanup();
});

const info = (overrides: Partial<QuizReviewInfo> = {}): QuizReviewInfo => ({
	verdict: "wrong",
	key: "Paris",
	alts: "",
	answer: "London",
	note: "",
	...overrides,
});

describe("QuizReviewItem — giải thích rich text trong DOM (#358)", () => {
	it("render HTML đã sanitize: giữ định dạng, bỏ script/handler", () => {
		render(
			<QuizReviewItem
				info={info({
					explanation:
						'<p>Đoạn 2 nêu rõ <strong>Paris</strong>.</p><script>window.__x=1</script><img src="x" onerror="window.__y=1">',
				})}
			/>,
		);
		const disclosure = screen.getByTestId("quiz-review-explanation");
		expect(disclosure.querySelector("strong")?.textContent).toBe("Paris");
		expect(disclosure.querySelector("script")).toBeNull();
		expect(disclosure.innerHTML).not.toContain("onerror");
		expect(disclosure.textContent).not.toContain("<p>");
	});

	it("giải thích HTML kèm dẫn chứng vẫn render HTML và giữ chip dẫn chứng", () => {
		render(
			<QuizReviewItem
				info={info({
					explanation:
						"<p>Speaker explains.</p><blockquote>Only this summer.</blockquote>",
					explanationRefs: [
						{ quote: "Only this summer.", source: "transcript" },
					],
				})}
			/>,
		);
		const disclosure = screen.getByTestId("quiz-review-explanation");
		expect(disclosure.querySelector("blockquote")?.textContent).toBe(
			"Only this summer.",
		);
		expect(disclosure.textContent).not.toContain("<p>");
		expect(screen.getByTestId("quiz-review-evidence-ref")).toBeTruthy();
	});

	it("HTML mở đầu bằng thẻ inline kèm dẫn chứng không lộ thẻ nguyên văn", () => {
		render(
			<QuizReviewItem
				info={info({
					explanation: '<strong>Đáp án B</strong>: "Only this summer."',
					explanationRefs: [
						{ quote: "Only this summer.", source: "transcript" },
					],
				})}
			/>,
		);
		const disclosure = screen.getByTestId("quiz-review-explanation");
		expect(disclosure.querySelector("strong")?.textContent).toBe("Đáp án B");
		expect(disclosure.textContent).not.toContain("<strong>");
	});

	it("không fallback note HTML hay URL nguồn ngoài vào DOM", () => {
		render(
			<QuizReviewItem
				info={info({
					note: "<p>Nguồn: https://mini-ielts.com/test</p>",
				})}
			/>,
		);
		expect(screen.queryByTestId("quiz-review-explanation")).toBeNull();
		expect(document.body.textContent).not.toContain("mini-ielts.com");
	});

	it("hiển thị trạng thái chờ khi explanationGenerating=true", () => {
		render(<QuizReviewItem info={info({ explanationGenerating: true })} />);
		const pendingText =
			screen.getByTestId("quiz-review-explanation-pending").textContent ?? "";
		expect(pendingText).toBe("Đang tải phần giải thích…");
		expect(pendingText).not.toMatch(/\bAI\b/i);
	});

	it("disclosure đóng mặc định, mở bằng summary 'Giải thích'", () => {
		render(<QuizReviewItem info={info({ explanation: "<p>Vì vậy</p>" })} />);
		const disclosure = screen.getByTestId(
			"quiz-review-explanation",
		) as HTMLDetailsElement;
		expect(disclosure.open).toBe(false);
		fireEvent.click(screen.getByText("Giải thích"));
		expect(disclosure.open).toBe(true);
	});

	it("highlight cụm tiếng Anh trong giải thích AI, render an toàn không inject HTML và nút ref trong QuizQuestionItem mode=review bấm được", () => {
		const onFocusEvidence = vi.fn();
		render(
			<QuizQuestionItem
				question={{
					q: 0,
					number: 1,
					stem: "Realistic sounds help scenes feel authentic.",
					opts: ["True", "False"],
					type: "mcq",
					pin: null,
				}}
				choiceRows={[
					{ label: "A", text: "True", value: "A" },
					{ label: "B", text: "False", value: "B" },
				]}
				type="mcq"
				answers={{ 0: "A" }}
				onAnswer={vi.fn()}
				current={false}
				mode="review"
				review={info({
					questionIndex: 0,
					questionNumber: 1,
					explanation:
						'Đáp án đúng dựa vào cụm "Realistic sounds help" và giữ literal <tag>.',
					explanationRefs: [
						{ quote: "Realistic sounds help", source: "question" },
					],
					onFocusEvidence,
				})}
			/>,
		);

		const refBtn = screen.getByTestId(
			"quiz-review-evidence-ref",
		) as HTMLButtonElement;
		expect(refBtn.disabled).toBe(false);
		fireEvent.click(refBtn);
		expect(onFocusEvidence).toHaveBeenCalledWith({
			id: "ev-question-q0-r0",
			source: "question",
			questionIndex: 0,
			quote: "Realistic sounds help",
		});

		const disclosure = screen.getByTestId("quiz-review-explanation");
		expect(disclosure.querySelector("mark.evidence-hl")?.textContent).toBe(
			"Realistic sounds help",
		);
		expect(disclosure.textContent).toContain("<tag>");
	});
});
