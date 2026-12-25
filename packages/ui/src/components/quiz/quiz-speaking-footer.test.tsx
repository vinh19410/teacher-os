// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { QuizSpeakingFooter } from "./quiz-speaking-footer";

afterEach(cleanup);

describe("QuizSpeakingFooter", () => {
	it("preserves legacy copy when mediaCount is omitted and formats multi-file/in-flight copy", () => {
		const { getByTestId, rerender } = render(
			<QuizSpeakingFooter hasMedia={false} />,
		);
		expect(getByTestId("navigator-progress").textContent).toBe(
			"Chưa tải file bài nói",
		);

		rerender(<QuizSpeakingFooter hasMedia />);
		expect(getByTestId("navigator-progress").textContent).toBe(
			"Đã tải file bài nói",
		);

		rerender(<QuizSpeakingFooter hasMedia mediaCount={3} />);
		expect(getByTestId("navigator-progress").textContent).toBe(
			"Đã tải file bài nói (3/10)",
		);

		rerender(
			<QuizSpeakingFooter hasMedia={false} mediaCount={0} inFlightCount={2} />,
		);
		expect(getByTestId("navigator-progress").textContent).toBe(
			"Đang tải lên 2 file…",
		);

		rerender(<QuizSpeakingFooter hasMedia mediaCount={3} inFlightCount={2} />);
		expect(getByTestId("navigator-progress").textContent).toBe(
			"Đang tải lên (3/10 file đã xong)…",
		);

		rerender(
			<QuizSpeakingFooter hasMedia={false} mediaCount={0} inFlightCount={0} />,
		);
		expect(getByTestId("navigator-progress").textContent).toBe(
			"Chưa tải file bài nói",
		);
	});
});
