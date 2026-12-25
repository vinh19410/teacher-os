// @vitest-environment jsdom

import {
	createEmptyWeeklyReportSummary,
	type WeeklyReportStudentItem,
	type WeeklyReportSummary,
	type WeeklyReportWeakQuestionType,
	type WeeklyReportWindowDto,
} from "@teacher-os/api/weekly-student-report-contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { cloneElement, isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRouterState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);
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
			<div style={{ width: 640, height: height ?? 240 }}>
				{isValidElement(children)
					? cloneElement(
							children as ReactElement<{ width?: number; height?: number }>,
							{ width: 640, height: height ?? 240 },
						)
					: children}
			</div>
		),
	};
});

import { WeeklyReportChartsSection } from "./weekly-report-charts-section";
import { WeeklyReportChartsSkeleton } from "./weekly-report-preview-section";
import { WeeklyReportStudentCard } from "./weekly-report-student-card";

class StubResizeObserver {
	observe() {}
	unobserve() {}
	disconnect() {}
}

const DEFAULT_WINDOW: WeeklyReportWindowDto = {
	weekStartISO: "2026-12-14",
	weekEndISO: "2026-12-19",
	effectiveEndDateISO: "2026-12-19",
	periodStartAt: "2026-12-13T17:00:00.000Z",
	periodEndAt: "2026-12-19T11:00:00.000Z",
	isPartialWeek: false,
};

function makeWeakType(
	index: number,
	overrides: Partial<WeeklyReportWeakQuestionType> = {},
): WeeklyReportWeakQuestionType {
	return {
		key: `reading:wt-${index}`,
		skill: "reading",
		skillLabel: "Reading",
		questionType: `wt-${index}`,
		label: `Dạng bài ${index}`,
		totalQuestions: 10,
		incorrectCount: 5,
		wrongCount: 4,
		skippedCount: 1,
		errorRate: 50,
		priority: "urgent",
		...overrides,
	};
}

function makeStudent(
	index: number,
	overrides: Partial<WeeklyReportStudentItem> = {},
): WeeklyReportStudentItem {
	return {
		studentId: `st-${index}`,
		studentName: `Học viên ${String(index).padStart(2, "0")}`,
		classes: [
			{ classId: "cl-1", className: "IELTS 6.5 Tối", classType: "ielts" },
		],
		group: "stable",
		attentionSeverity: null,
		attentionReasons: [],
		attendance: {
			presentCount: 2,
			lateCount: 0,
			excusedCount: 0,
			excusedShiftCount: 0,
			unexcusedCount: 0,
			unmarkedCount: 0,
			upcomingRemainingCount: 0,
			attendedDenominator: 2,
			scheduledCount: 2,
			attendanceRate: 100,
			notes: [],
		},
		assignments: {
			dueCount: 4,
			submittedCount: 3,
			submittedLateCount: 0,
			overdueUnsubmittedCount: 0,
			homeworkDueCount: 2,
			homeworkSubmittedCount: 2,
			studyPackDueCount: 2,
			studyPackSubmittedCount: 1,
		},
		attempts: {
			totalSubmitted: 3,
			assignmentSubmitted: 3,
			practiceSubmitted: 0,
			pendingGradingCount: 0,
			gradedInPeriodCount: 0,
			recentGrades: [],
			extraGradedCount: 0,
		},
		objectiveQuiz: {
			totalQuestions: 10,
			correctCount: 8,
			wrongCount: 2,
			skippedCount: 0,
			incorrectCount: 2,
			accuracyRate: 80,
			errorRate: 20,
			hasUrgentQuestionType: false,
			topWeakestTypes: [],
		},
		vocab: {
			totalReviews: 10,
			goodReviews: 9,
			newWordsLearned: 2,
			uniqueCards: 5,
			totalDurationMs: 30_000,
			retentionRate: 90,
		},
		...overrides,
	};
}

function makeRichSummary(
	overrides: Partial<WeeklyReportSummary> = {},
): WeeklyReportSummary {
	return {
		...createEmptyWeeklyReportSummary(),
		totalStudents: 12,
		attentionCount: 2,
		urgentCount: 2,
		watchCount: 0,
		stableCount: 8,
		inactiveCount: 2,
		totalSessionsAttendedDenominator: 20,
		totalSessionsPresentOrLate: 17,
		overallAttendanceRate: 85,
		totalAssignmentsDue: 20,
		totalAssignmentsSubmitted: 14,
		overallCompletionRate: 70,
		totalQuizQuestions: 40,
		totalQuizCorrect: 0,
		totalQuizWrong: 30,
		totalQuizSkipped: 10,
		overallQuizAccuracyRate: 0,
		totalVocabReviews: 0,
		totalVocabGoodReviews: 0,
		overallVocabRetentionRate: null,
		topWeakestTypes: [
			makeWeakType(1, { label: "True/False/Not Given" }),
			makeWeakType(2, {
				label: "Matching Headings",
				totalQuestions: 4,
				incorrectCount: 2,
				wrongCount: 2,
				skippedCount: 0,
				priority: "insufficient_data",
			}),
			makeWeakType(3),
			makeWeakType(4),
			makeWeakType(5),
			makeWeakType(6),
			makeWeakType(7, { label: "Bị cắt bỏ" }),
		],
		...overrides,
	};
}

beforeEach(() => {
	resetRouterState();
	vi.stubGlobal("ResizeObserver", StubResizeObserver);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("WeeklyReportChartsSection", () => {
	it("renders all 4 charts, isolates role=img to SVG only, adds 4 sr-only tables, and avoids aria-live & NaN", () => {
		const students = Array.from({ length: 12 }, (_, idx) =>
			makeStudent(idx + 1, {
				group: idx < 2 ? "attention" : idx >= 10 ? "inactive" : "stable",
				attentionSeverity: idx < 2 ? "urgent" : null,
				assignments: {
					...makeStudent(idx + 1).assignments,
					dueCount: 4,
					submittedCount: idx === 0 ? 0 : 3,
				},
			}),
		);

		const { container } = render(
			<WeeklyReportChartsSection
				summary={makeRichSummary()}
				students={students}
				window={{ ...DEFAULT_WINDOW, isPartialWeek: true }}
			/>,
		);

		const section = screen.getByTestId("weekly-report-charts-section");
		expect(container.innerHTML).not.toContain("NaN");
		expect(section.querySelectorAll('[aria-live="polite"]')).toHaveLength(0);
		expect(section.textContent).toContain("Số liệu tạm tính đến");
		expect(section.querySelectorAll("table.sr-only")).toHaveLength(4);

		// Every role="img" strictly wraps SVG only (no buttons, links, legends)
		for (const imgId of [
			"weekly-report-chart-status-img",
			"weekly-report-chart-metrics-img",
			"weekly-report-chart-weak-types-img",
			"weekly-report-chart-student-progress-img",
		]) {
			const img = screen.getByTestId(imgId);
			expect(img.getAttribute("role")).toBe("img");
			expect(img.querySelectorAll("button, a")).toHaveLength(0);
		}

		// BD1: center total + fixed 4 legend rows (watch = 0 HV (0%))
		const statusCard = screen.getByTestId("weekly-report-chart-status");
		const statusLegend = screen.getByTestId(
			"weekly-report-chart-status-legend",
		);
		expect(statusCard.textContent).toContain("12");
		expect(statusCard.textContent).toContain("học viên");
		expect(statusCard.contains(statusLegend)).toBe(true);
		expect(
			screen
				.getByTestId("weekly-report-chart-status-img")
				.contains(statusLegend),
		).toBe(false);
		expect(within(statusLegend).getAllByRole("listitem")).toHaveLength(4);
		expect(statusLegend.textContent).toContain("Cần theo dõi");
		expect(statusLegend.textContent).toContain("0 HV (0%)");

		// BD2: real 0% vs null "Chưa có dữ liệu" + 3-threshold legend
		const metricsImg = screen.getByTestId("weekly-report-chart-metrics-img");
		expect(metricsImg.textContent).toContain("0%");
		expect(metricsImg.textContent).toContain("Chưa có dữ liệu");
		const metricsLegend = screen.getByTestId(
			"weekly-report-chart-metrics-legend",
		);
		expect(metricsLegend.textContent).toContain("≥ 80% Tốt");
		expect(metricsLegend.textContent).toContain("60–79% Trung bình");
		expect(metricsLegend.textContent).toContain("< 60% Cần chú ý");

		// BD3: analytics link + max 6 items + low-sample footnote
		const weakLink = screen.getByTestId("weekly-report-chart-weak-types-link");
		expect(weakLink.getAttribute("href")).toBe("/analytics?period=7d");
		const weakCard = screen.getByTestId("weekly-report-chart-weak-types");
		expect(weakCard.textContent).toContain("Dạng bài 6");
		expect(weakCard.textContent).not.toContain("Bị cắt bỏ");
		expect(weakCard.textContent).toContain("dưới 5 câu hỏi");

		// BD4: completion default, Top 10 default, expand all 12 with scroll wrapper
		const compBtn = screen.getByTestId(
			"weekly-report-chart-student-progress-metric-completion",
		);
		const attBtn = screen.getByTestId(
			"weekly-report-chart-student-progress-metric-attendance",
		);
		const quizBtn = screen.getByTestId(
			"weekly-report-chart-student-progress-metric-quiz",
		);
		expect(compBtn.getAttribute("aria-pressed")).toBe("true");
		expect(attBtn.getAttribute("aria-pressed")).toBe("false");
		expect(quizBtn.getAttribute("aria-pressed")).toBe("false");

		const toggleAll = screen.getByTestId(
			"weekly-report-chart-student-progress-toggle-all",
		);
		expect(toggleAll.getAttribute("aria-expanded")).toBe("false");
		expect(toggleAll.textContent).toBe("Xem tất cả 12 học viên");
		fireEvent.click(toggleAll);
		expect(toggleAll.getAttribute("aria-expanded")).toBe("true");
		expect(toggleAll.textContent).toBe("Thu gọn về Top 10");
		const progressImg = screen.getByTestId(
			"weekly-report-chart-student-progress-img",
		);
		expect(progressImg.parentElement?.className).toContain("max-h-[520px]");

		// Switch metric updates aria-pressed
		fireEvent.click(attBtn);
		expect(attBtn.getAttribute("aria-pressed")).toBe("true");
		expect(compBtn.getAttribute("aria-pressed")).toBe("false");
		fireEvent.click(quizBtn);
		expect(quizBtn.getAttribute("aria-pressed")).toBe("true");
	});

	it("returns null when totalStudents === 0 and renders empty states for 0 quiz, 100% correct, all-inactive, and missing metric data", () => {
		const { container, rerender } = render(
			<WeeklyReportChartsSection
				summary={createEmptyWeeklyReportSummary()}
				students={[]}
				window={DEFAULT_WINDOW}
			/>,
		);
		expect(container.innerHTML).toBe("");

		// 0 quiz questions + all inactive students
		const inactiveStudents = [
			makeStudent(1, {
				group: "inactive",
				attendance: {
					...makeStudent(1).attendance,
					attendedDenominator: 0,
					attendanceRate: null,
				},
				assignments: { ...makeStudent(1).assignments, dueCount: 0 },
				objectiveQuiz: {
					...makeStudent(1).objectiveQuiz,
					totalQuestions: 0,
					accuracyRate: null,
				},
			}),
		];
		rerender(
			<WeeklyReportChartsSection
				summary={{
					...createEmptyWeeklyReportSummary(),
					totalStudents: 1,
					inactiveCount: 1,
				}}
				students={inactiveStudents}
				window={DEFAULT_WINDOW}
			/>,
		);
		expect(
			screen.getByTestId("weekly-report-chart-status").textContent,
		).toContain("100% học viên chưa có hoạt động tuần này");
		expect(
			screen.getByTestId("weekly-report-chart-weak-types-empty").textContent,
		).toContain("Chưa có dữ liệu bài tự chấm tuần này");
		expect(
			screen.getByTestId("weekly-report-chart-student-progress-empty")
				.textContent,
		).toContain("Chưa có hoạt động để so sánh giữa các học viên");

		// 100% correct quiz + active student missing quiz metric
		rerender(
			<WeeklyReportChartsSection
				summary={{
					...createEmptyWeeklyReportSummary(),
					totalStudents: 1,
					stableCount: 1,
					totalQuizQuestions: 12,
					totalQuizCorrect: 12,
					overallQuizAccuracyRate: 100,
					topWeakestTypes: [],
				}}
				students={[
					makeStudent(1, {
						group: "stable",
						objectiveQuiz: {
							...makeStudent(1).objectiveQuiz,
							totalQuestions: 0,
							accuracyRate: null,
						},
					}),
				]}
				window={DEFAULT_WINDOW}
			/>,
		);
		expect(
			screen.getByTestId("weekly-report-chart-weak-types-empty").textContent,
		).toContain("100% câu tự chấm đúng trong tuần này");

		fireEvent.click(
			screen.getByTestId("weekly-report-chart-student-progress-metric-quiz"),
		);
		expect(
			screen.getByTestId("weekly-report-chart-student-progress-empty")
				.textContent,
		).toContain(
			"Chưa có học viên nào có dữ liệu Độ chính xác Quiz trong tuần này",
		);
	});

	it("renders WeeklyReportChartsSkeleton and WeeklyReportStudentCard progressbar rules", () => {
		render(<WeeklyReportChartsSkeleton />);
		expect(screen.getByTestId("weekly-report-charts-skeleton")).toBeTruthy();

		const activeStudent = makeStudent(9, {
			studentId: "st-9",
			studentName: "Nguyễn Minh An",
			group: "attention",
			attentionSeverity: "urgent",
			attendance: {
				...makeStudent(9).attendance,
				attendedDenominator: 2,
				presentCount: 0,
				lateCount: 0,
				attendanceRate: 0,
			},
			assignments: {
				...makeStudent(9).assignments,
				dueCount: 0,
				submittedCount: 0,
			},
			objectiveQuiz: {
				...makeStudent(9).objectiveQuiz,
				totalQuestions: 10,
				correctCount: 9,
				accuracyRate: 90,
			},
		});
		render(<WeeklyReportStudentCard student={activeStudent} />);

		const attBar = screen.getByTestId(
			"weekly-report-student-bar-attendance-st-9",
		);
		const attProgress = within(attBar).getByRole("progressbar");
		expect(attProgress.getAttribute("aria-valuenow")).toBe("0");
		expect(attProgress.getAttribute("aria-valuemin")).toBe("0");
		expect(attProgress.getAttribute("aria-valuemax")).toBe("100");
		expect(attProgress.firstElementChild?.className).toContain("min-w-[3px]");
		expect(attProgress.firstElementChild?.className).toContain(
			"bg-destructive",
		);

		expect(
			screen.queryByTestId("weekly-report-student-bar-assignments-st-9"),
		).toBeNull();

		const quizBar = screen.getByTestId("weekly-report-student-bar-quiz-st-9");
		const quizProgress = within(quizBar).getByRole("progressbar");
		expect(quizProgress.getAttribute("aria-valuenow")).toBe("90");
		expect(quizProgress.firstElementChild?.className).toContain("bg-success");
	});
});
