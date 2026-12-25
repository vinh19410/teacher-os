// @vitest-environment jsdom

import type { QuestionTypeStatItem } from "@teacher-os/api/question-type-stats-contracts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { cloneElement, isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("recharts", async (importOriginal) => {
	const actual = await importOriginal<typeof import("recharts")>();
	return {
		...actual,
		ResponsiveContainer: ({
			height,
			children,
		}: {
			height?: number;
			children: ReactElement;
		}) => (
			<div style={{ width: 800, height: height ?? 300 }}>
				{isValidElement(children)
					? cloneElement(
							children as ReactElement<{ width?: number; height?: number }>,
							{ width: 800, height: height ?? 300 },
						)
					: children}
			</div>
		),
	};
});

import { QuestionTypeAccuracyChart } from "./question-type-accuracy-chart";

function makeStatItem(
	index: number,
	overrides: Partial<QuestionTypeStatItem> = {},
): QuestionTypeStatItem {
	const wrongCount = overrides.wrongCount ?? Math.max(0, 12 - index);
	const skippedCount = overrides.skippedCount ?? 1;
	const correctCount = overrides.correctCount ?? 5;
	const totalQuestions = wrongCount + skippedCount + correctCount;
	const incorrectCount = wrongCount + skippedCount;
	const accuracyRate =
		totalQuestions > 0
			? Math.round((correctCount / totalQuestions) * 1000) / 10
			: 0;
	const errorRate =
		totalQuestions > 0 ? Math.round((100 - accuracyRate) * 10) / 10 : 0;

	return {
		key: `reading:type-${index}`,
		skill: "reading",
		skillLabel: "Reading",
		questionType: `type-${index}`,
		label: `Dạng bài ${index}`,
		totalQuestions,
		correctCount,
		wrongCount,
		skippedCount,
		incorrectCount,
		accuracyRate,
		errorRate,
		skipRate:
			totalQuestions > 0
				? Math.round((skippedCount / totalQuestions) * 1000) / 10
				: 0,
		skippedShare:
			incorrectCount > 0
				? Math.round((skippedCount / incorrectCount) * 1000) / 1000
				: 0,
		errorPattern: incorrectCount === 0 ? "none" : "wrong_dominant",
		attemptCount: 3,
		studentCount: 2,
		priority: totalQuestions < 5 ? "insufficient_data" : "urgent",
		isReliable: totalQuestions >= 5,
		remediationHint: "Ôn lại dạng bài.",
		recentAttempts: [],
		...overrides,
	};
}

class StubResizeObserver {
	observe() {}
	unobserve() {}
	disconnect() {}
}

beforeEach(() => {
	vi.stubGlobal("ResizeObserver", StubResizeObserver);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("QuestionTypeAccuracyChart", () => {
	it("isolates role=img to chart SVG only and renders legend outside it", () => {
		const items = Array.from({ length: 12 }, (_, idx) => makeStatItem(idx + 1));
		render(
			<QuestionTypeAccuracyChart
				items={items}
				metric="count"
				sortBy="incorrect_desc"
				period="30d"
				activeSkill="all"
			/>,
		);

		const chartImg = screen.getByTestId("stats-chart-img");
		expect(chartImg.getAttribute("role")).toBe("img");
		expect(chartImg.getAttribute("aria-label")).toContain("10 trên 12 dạng");
		expect(chartImg.querySelectorAll("button")).toHaveLength(0);

		const legend = screen.getByTestId("stats-chart-legend");
		expect(chartImg.contains(legend)).toBe(false);
		expect(legend.textContent).toContain("Sai");
		expect(legend.textContent).toContain("Bỏ trống");
		expect(legend.textContent).toContain("Đúng");

		const toggleBtn = screen.getByTestId("stats-chart-toggle-all");
		expect(chartImg.contains(toggleBtn)).toBe(false);
		expect(toggleBtn.textContent).toBe("Xem tất cả 12 dạng bài");
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");

		// Shows Top 10 initially
		expect(screen.getByText("Dạng bài 1")).toBeTruthy();
		expect(screen.getByText("Dạng bài 10")).toBeTruthy();
		expect(screen.queryByText("Dạng bài 11")).toBeNull();

		// Expands to all 12
		fireEvent.click(toggleBtn);
		expect(toggleBtn.textContent).toBe("Thu gọn về Top 10");
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
		expect(screen.getByText("Dạng bài 11")).toBeTruthy();
		expect(screen.getByText("Dạng bài 12")).toBeTruthy();
	});

	it("renders skillLabel secondary text only when activeSkill is all", () => {
		const items = [makeStatItem(1, { skillLabel: "Reading" })];
		const { rerender } = render(
			<QuestionTypeAccuracyChart
				items={items}
				metric="count"
				sortBy="incorrect_desc"
				period="30d"
				activeSkill="all"
			/>,
		);
		expect(screen.getByTestId("stats-chart-img").textContent).toContain(
			"Reading",
		);

		rerender(
			<QuestionTypeAccuracyChart
				items={items}
				metric="count"
				sortBy="incorrect_desc"
				period="30d"
				activeSkill="reading"
			/>,
		);
		// Both SVG <title> and <text> render "Dạng bài 1"; secondary "Reading" line disappears.
		expect(screen.getAllByText("Dạng bài 1").length).toBeGreaterThanOrEqual(1);
		expect(screen.queryByText("Reading")).toBeNull();
		expect(screen.getByTestId("stats-chart-img").textContent).not.toContain(
			"Reading",
		);
	});

	it("handles 100% skipped and 100% correct bars cleanly in percent mode without NaN", () => {
		const items = [
			makeStatItem(1, {
				key: "reading:skip-all",
				label: "Bỏ trống 100%",
				wrongCount: 0,
				skippedCount: 6,
				correctCount: 0,
				totalQuestions: 6,
				incorrectCount: 6,
				accuracyRate: 0,
				errorRate: 100,
			}),
			makeStatItem(2, {
				key: "reading:correct-all",
				label: "Đúng 100%",
				wrongCount: 0,
				skippedCount: 0,
				correctCount: 6,
				totalQuestions: 6,
				incorrectCount: 0,
				accuracyRate: 100,
				errorRate: 0,
			}),
		];

		const { container } = render(
			<QuestionTypeAccuracyChart
				items={items}
				metric="percent"
				sortBy="error_rate_desc"
				period="7d"
				activeSkill="reading"
			/>,
		);

		expect(container.innerHTML).not.toContain("NaN");
		expect(screen.getByText("100,0% sai")).toBeTruthy();
		expect(screen.getByText("0,0% sai")).toBeTruthy();
	});

	it("triggers onSelectItem when clicking a bar segment", () => {
		const onSelectItem = vi.fn();
		const items = [
			makeStatItem(1, {
				key: "reading:tfng",
				label: "True / False / Not Given",
				wrongCount: 5,
				skippedCount: 2,
				correctCount: 3,
				totalQuestions: 10,
				incorrectCount: 7,
			}),
		];
		render(
			<QuestionTypeAccuracyChart
				items={items}
				metric="count"
				sortBy="incorrect_desc"
				period="30d"
				activeSkill="reading"
				onSelectItem={onSelectItem}
			/>,
		);

		const barRect = screen
			.getByTestId("stats-chart-img")
			.querySelector(".recharts-bar-rectangle");
		expect(barRect).not.toBeNull();
		fireEvent.click(barRect as Element);
		expect(onSelectItem).toHaveBeenCalledWith("reading:tfng");
	});
});
