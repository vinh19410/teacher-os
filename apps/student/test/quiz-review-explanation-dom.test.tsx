// @vitest-environment jsdom
import {
	type QuizReviewInfo,
	QuizReviewItem,
} from "@teacher-os/ui/components/quiz/quiz-review-item";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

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
		expect(
			screen.getByTestId("quiz-review-explanation-pending").textContent,
		).toContain("Đang tạo giải thích bằng AI");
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
});
