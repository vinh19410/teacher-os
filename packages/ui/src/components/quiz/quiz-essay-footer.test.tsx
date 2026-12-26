// @vitest-environment jsdom
import { buildQuizParts } from "@teacher-os/api/lib/quiz-parts";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { QuizEssayFooter } from "./quiz-essay-footer";
import { QuizNavigator } from "./quiz-navigator";

afterEach(cleanup);

function words(count: number): string {
	return Array.from({ length: count }, (_, i) => `word${i + 1}`).join(" ");
}

describe("QuizEssayFooter & QuizNavigator — sr-only milestone clearing (#1065)", () => {
	it("clears stale 50-word milestone from sr-only status when essay progresses to 83 words or drops to 49", () => {
		const { container, getByTestId, rerender } = render(
			<QuizEssayFooter text={words(50)} minWords={250} />,
		);
		const srStatus = container.querySelector('span[role="status"].sr-only');
		expect(srStatus?.textContent).toBe("50 từ — chưa đạt tối thiểu 250 từ");

		rerender(<QuizEssayFooter text={words(83)} minWords={250} />);
		expect(getByTestId("essay-word-count").textContent).toBe("83");
		expect(srStatus?.textContent).toBe("");

		rerender(<QuizEssayFooter text={words(250)} minWords={250} />);
		expect(srStatus?.textContent).toBe("Đã đạt tối thiểu 250 từ");

		rerender(<QuizEssayFooter text={words(251)} minWords={250} />);
		expect(srStatus?.textContent).toBe("");

		rerender(<QuizEssayFooter text={words(49)} minWords={250} />);
		expect(srStatus?.textContent).toBe("");
	});

	it("clears stale hybrid writing milestone in QuizNavigator sr-only status when wordCount leaves 50", () => {
		const parts = buildQuizParts(
			[{ stem: "Q1", opts: null, pin: null }],
			"tfng",
		);
		const { container, getByTestId, rerender } = render(
			<QuizNavigator
				parts={parts}
				answers={{}}
				current={null}
				onSelect={() => undefined}
				writingProgress={{ wordCount: 50, minWords: 250 }}
			/>,
		);
		const srStatus = container.querySelector('span[role="status"].sr-only');
		expect(srStatus?.textContent).toBe("50 từ — chưa đạt tối thiểu 250 từ");

		rerender(
			<QuizNavigator
				parts={parts}
				answers={{}}
				current={null}
				onSelect={() => undefined}
				writingProgress={{ wordCount: 83, minWords: 250 }}
			/>,
		);
		expect(getByTestId("hybrid-essay-word-count").textContent).toContain(
			"83 từ",
		);
		expect(srStatus?.textContent).toBe("");
	});
});
