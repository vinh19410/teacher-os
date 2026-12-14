// @vitest-environment jsdom

import { estimateObjectiveIeltsBand } from "@teacher-os/api/lib/ielts-band";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AttemptScoreCard } from "./attempt-score-card";

afterEach(cleanup);

describe("AttemptScoreCard", () => {
	it("renders legacy 1-column layout without Band when ieltsBand is omitted", () => {
		const { container } = render(
			<AttemptScoreCard
				correctCount={11}
				wrongCount={2}
				skippedCount={0}
				totalCount={13}
			/>,
		);

		expect(screen.getByTestId("attempt-correct-count").textContent).toBe("11");
		expect(screen.getByTestId("attempt-correct").textContent).toBe("11");
		expect(screen.getByTestId("attempt-wrong").textContent).toBe("2");
		expect(screen.getByTestId("attempt-skipped").textContent).toBe("0");
		expect(screen.queryByTestId("attempt-estimated-band")).toBeNull();
		expect(container.innerHTML).not.toContain("@[440px]:grid-cols-2");
		expect(container.textContent).not.toContain("%");
	});

	it("renders estimated Band 7.5 with scaled score 34/40 for 11/13", () => {
		const ieltsBand = estimateObjectiveIeltsBand({
			skill: "reading",
			correctCount: 11,
			totalCount: 13,
		});
		const { container } = render(
			<AttemptScoreCard
				correctCount={11}
				wrongCount={2}
				skippedCount={0}
				totalCount={13}
				ieltsBand={ieltsBand}
			/>,
		);

		expect(screen.getByTestId("attempt-correct-count").textContent).toBe("11");
		expect(screen.getByTestId("attempt-estimated-band").textContent).toBe(
			"7.5",
		);
		expect(screen.queryByTestId("attempt-band-short-note")).toBeNull();
		expect(container.textContent).toContain("Band ước tính");
		expect(container.textContent).toContain("Quy đổi 34/40");
		expect(container.textContent).not.toContain("Mang tính tham khảo");
		expect(container.innerHTML).toContain("@container");
		expect(container.innerHTML).toContain("@[440px]:grid-cols-2");
		expect(container.textContent).not.toContain("%");
	});

	it("renders exact Band IELTS without Quy đổi subtitle for 34/40", () => {
		const ieltsBand = estimateObjectiveIeltsBand({
			skill: "listening",
			correctCount: 34,
			totalCount: 40,
		});
		const { container } = render(
			<AttemptScoreCard
				correctCount={34}
				wrongCount={6}
				skippedCount={0}
				totalCount={40}
				ieltsBand={ieltsBand}
			/>,
		);

		expect(screen.getByTestId("attempt-estimated-band").textContent).toBe(
			"7.5",
		);
		expect(container.textContent).toContain("Band IELTS");
		expect(container.textContent).not.toContain("Band ước tính");
		expect(container.textContent).not.toContain("Quy đổi");
		expect(container.textContent).not.toContain("%");
	});

	it("renders short-quiz caveat when totalCount < 10 (5/6)", () => {
		const ieltsBand = estimateObjectiveIeltsBand({
			skill: "reading",
			correctCount: 5,
			totalCount: 6,
		});
		const { container } = render(
			<AttemptScoreCard
				correctCount={5}
				wrongCount={1}
				skippedCount={0}
				totalCount={6}
				ieltsBand={ieltsBand}
			/>,
		);

		expect(screen.getByTestId("attempt-estimated-band").textContent).toBe(
			"7.5",
		);
		expect(screen.getByTestId("attempt-band-short-note").textContent).toContain(
			"Mang tính tham khảo",
		);
		expect(container.textContent).toContain("Band ước tính");
		expect(container.textContent).toContain("Quy đổi 33/40");
		expect(container.textContent).toContain(
			"Mang tính tham khảo — bài ngắn dưới 10 câu có độ chênh lệch lớn theo từng câu.",
		);
	});

	it("renders < 4.0 when scaledScore is below 10", () => {
		const ieltsBand = estimateObjectiveIeltsBand({
			skill: "reading",
			correctCount: 2,
			totalCount: 13,
		});
		const { container } = render(
			<AttemptScoreCard
				correctCount={2}
				wrongCount={11}
				skippedCount={0}
				totalCount={13}
				ieltsBand={ieltsBand}
			/>,
		);

		expect(screen.getByTestId("attempt-estimated-band").textContent).toBe(
			"< 4.0",
		);
		expect(container.textContent).toContain("Quy đổi 6/40");
	});
});
