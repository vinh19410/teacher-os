// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { QuestionTypeStatsResponse } from "@teacher-os/api/question-type-stats-contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import {
	cloneElement,
	isValidElement,
	type ReactElement,
	useState,
} from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRouterState, routerMock } from "@/test/router-mock";
import type { QuestionTypeStatsFilterState } from "./question-type-stats-search";

const reauthMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/reauth", () => ({ reauth: reauthMock }));
vi.mock("@tanstack/react-router", () => routerMock());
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

import type { StatsReturnSource } from "./question-type-stats-detail";
import {
	QuestionTypeStatsPanel,
	type QuestionTypeStatsScopeProp,
} from "./question-type-stats-panel";

class StubResizeObserver {
	observe() {}
	unobserve() {}
	disconnect() {}
}

function makeResponseFixture(
	overrides: Partial<QuestionTypeStatsResponse> = {},
): QuestionTypeStatsResponse {
	return {
		scope: {
			kind: "class",
			studentId: null,
			studentName: null,
			classId: "cl-1",
			className: "IELTS 6.0",
			classPracticeRule: null,
			periodFrom: "2026-11-21T17:00:00.000Z",
		},
		filters: {
			classId: "cl-1",
			skill: "all",
			mode: "assignment",
			period: "30d",
			sortBy: "incorrect_desc",
		},
		scannedAttempts: 12,
		truncated: false,
		scanLimit: 500,
		excludedAttempts: {
			shadowing: 1,
			corrupt: 0,
			unresolvedDeletedTest: 0,
		},
		summary: {
			totalAttempts: 11,
			assignmentAttempts: 11,
			practiceAttempts: 0,
			totalStudents: 4,
			totalQuestions: 40,
			correctCount: 22,
			wrongCount: 15,
			skippedCount: 3,
			incorrectCount: 18,
			overallAccuracyRate: 55,
			overallErrorRate: 45,
			overallSkipRate: 7.5,
			urgentTypeCount: 1,
			watchTypeCount: 1,
			atRiskStudentCount: 1,
			topWeakness: {
				key: "reading:tfng",
				skill: "reading",
				skillLabel: "Reading",
				questionType: "tfng",
				label: "True / False / Not Given",
				incorrectCount: 12,
				wrongCount: 10,
				skippedCount: 2,
				totalQuestions: 20,
				errorRate: 60,
				priority: "urgent",
				isReliable: true,
			},
			skillBreakdown: [
				{
					skill: "reading",
					label: "Reading",
					totalQuestions: 25,
					correctCount: 12,
					wrongCount: 11,
					skippedCount: 2,
					incorrectCount: 13,
					accuracyRate: 48,
					errorRate: 52,
					attemptCount: 7,
				},
				{
					skill: "listening",
					label: "Listening",
					totalQuestions: 15,
					correctCount: 10,
					wrongCount: 4,
					skippedCount: 1,
					incorrectCount: 5,
					accuracyRate: 66.7,
					errorRate: 33.3,
					attemptCount: 4,
				},
			],
		},
		items: [
			{
				key: "reading:tfng",
				skill: "reading",
				skillLabel: "Reading",
				questionType: "tfng",
				label: "True / False / Not Given",
				totalQuestions: 20,
				correctCount: 8,
				wrongCount: 10,
				skippedCount: 2,
				incorrectCount: 12,
				accuracyRate: 40,
				errorRate: 60,
				skipRate: 10,
				skippedShare: 0.167,
				errorPattern: "wrong_dominant",
				attemptCount: 6,
				studentCount: 4,
				priority: "urgent",
				isReliable: true,
				remediationHint: "Phân biệt False và Not Given.",
				recentAttempts: [
					{
						attemptId: "att-live",
						mode: "practice",
						isStudyPack: false,
						title: "Practice TFNG",
						studentId: "st-1",
						studentName: "Nguyễn Minh Anh",
						classId: null,
						className: null,
						submittedAt: "2026-12-20T14:20:00.000Z",
						correctCount: 2,
						wrongCount: 3,
						skippedCount: 0,
						incorrectCount: 3,
						totalQuestions: 5,
						errorRate: 60,
						canOpenReview: true,
					},
					{
						attemptId: "att-deleted",
						mode: "practice",
						isStudyPack: false,
						title: "Đề đã xóa",
						studentId: "st-1",
						studentName: "Nguyễn Minh Anh",
						classId: null,
						className: null,
						submittedAt: "2026-12-19T10:00:00.000Z",
						correctCount: 1,
						wrongCount: 2,
						skippedCount: 0,
						incorrectCount: 2,
						totalQuestions: 3,
						errorRate: 66.7,
						canOpenReview: false,
					},
				],
			},
			{
				key: "listening:form",
				skill: "listening",
				skillLabel: "Listening",
				questionType: "form",
				label: "Form completion",
				totalQuestions: 20,
				correctCount: 14,
				wrongCount: 5,
				skippedCount: 1,
				incorrectCount: 6,
				accuracyRate: 70,
				errorRate: 30,
				skipRate: 5,
				skippedShare: 0.167,
				errorPattern: "wrong_dominant",
				attemptCount: 5,
				studentCount: 3,
				priority: "watch",
				isReliable: true,
				remediationHint: "Luyện nghe số liệu.",
				recentAttempts: [],
			},
		],
		insights: {
			status: "action_needed",
			headline: "Phát hiện 1 dạng cần ôn ngay và 1 dạng cần theo dõi.",
			recommendations: [
				{
					key: "reading:tfng",
					skill: "reading",
					skillLabel: "Reading",
					questionType: "tfng",
					label: "True / False / Not Given",
					priority: "urgent",
					errorPattern: "wrong_dominant",
					diagnosisLabel: "Sai đáp án / vướng bẫy",
					wrongCount: 10,
					skippedCount: 2,
					incorrectCount: 12,
					totalQuestions: 20,
					errorRate: 60,
					actionHint: "Mở bài làm sai gần nhất để phân tích bẫy.",
				},
			],
		},
		atRiskStudents: [
			{
				studentId: "st-1",
				studentName: "Nguyễn Minh Anh",
				classNames: ["IELTS 6.0"],
				severity: "urgent",
				totalQuestions: 15,
				correctCount: 6,
				wrongCount: 8,
				skippedCount: 1,
				incorrectCount: 9,
				accuracyRate: 40,
				errorRate: 60,
				attemptCount: 3,
				lastSubmittedAt: "2026-12-20T14:20:00.000Z",
				weakestType: {
					key: "reading:tfng",
					skill: "reading",
					skillLabel: "Reading",
					questionType: "tfng",
					label: "True / False / Not Given",
					incorrectCount: 6,
					totalQuestions: 10,
					errorRate: 60,
					errorPattern: "wrong_dominant",
				},
			},
		],
		...overrides,
	};
}

function renderPanel({
	scope = { kind: "class", classId: "cl-1" },
	returnSource = "class-stats",
	initialFilters = {
		period: "30d",
		skill: "all",
		mode: scope.kind === "class" ? "assignment" : "all",
		sortBy: "incorrect_desc",
		metric: "count",
		classId: "",
		studentId: "",
	},
}: {
	scope?: QuestionTypeStatsScopeProp;
	returnSource?: StatsReturnSource;
	initialFilters?: QuestionTypeStatsFilterState;
} = {}) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	function Wrapper() {
		const [filters, setFilters] =
			useState<QuestionTypeStatsFilterState>(initialFilters);
		return (
			<QueryClientProvider client={client}>
				<QuestionTypeStatsPanel
					scope={scope}
					filters={filters}
					onFiltersChange={setFilters}
					returnSource={returnSource}
					classes={[{ id: "cl-1", name: "IELTS 6.0" }]}
					students={[{ id: "st-1", name: "Nguyễn Minh Anh" }]}
				/>
			</QueryClientProvider>
		);
	}
	return render(<Wrapper />);
}

beforeEach(() => {
	resetRouterState();
	reauthMock.mockReset();
	vi.stubGlobal("ResizeObserver", StubResizeObserver);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("QuestionTypeStatsPanel", () => {
	it("shows loading skeleton initially and renders KPIs, insights, attention list, distinct desktop/mobile testids, and drill-down", async () => {
		let release!: () => void;
		const blocker = new Promise<void>((resolve) => {
			release = resolve;
		});
		vi.stubGlobal(
			"fetch",
			vi.fn<typeof fetch>().mockImplementation(async () => {
				await blocker;
				return new Response(JSON.stringify(makeResponseFixture()), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}),
		);

		renderPanel({
			scope: { kind: "class", classId: "cl-1" },
			returnSource: "class-stats",
		});

		expect(screen.getByTestId("stats-loading-skeleton")).toBeTruthy();
		release();

		expect(await screen.findByTestId("stats-kpi-total-questions")).toBeTruthy();
		expect(
			screen.getByTestId("stats-kpi-total-questions").textContent,
		).toContain("40");
		expect(screen.getByTestId("stats-kpi-accuracy").textContent).toContain(
			"55,0%",
		);
		expect(screen.getByTestId("stats-kpi-top-weakness").textContent).toContain(
			"True / False / Not Given",
		);
		expect(screen.getByTestId("stats-kpi-priority").textContent).toContain(
			"1 HV cần hỗ trợ sớm",
		);

		// Exactly 1 aria-live="polite" region
		const liveRegions = document.querySelectorAll('[aria-live="polite"]');
		expect(liveRegions).toHaveLength(1);
		expect(liveRegions[0]?.getAttribute("data-testid")).toBe(
			"stats-live-region",
		);

		// Unique data-testid across desktop & mobile detail rows
		expect(screen.getAllByTestId("stats-detail-row-reading:tfng")).toHaveLength(
			1,
		);
		expect(
			screen.getAllByTestId("stats-detail-mobile-row-reading:tfng"),
		).toHaveLength(1);

		// Attention block visible in class scope
		expect(screen.getByTestId("stats-students-attention")).toBeTruthy();
		expect(screen.getByTestId("stats-attention-filter-st-1")).toBeTruthy();
		expect(
			screen.getByTestId("stats-attention-link-st-1").getAttribute("href"),
		).toBe("/students/st-1?tab=stats&mode=assignment");

		// Expand desktop row -> check live practice link carries classId + deleted test locked
		fireEvent.click(screen.getByTestId("stats-detail-expand-reading:tfng"));
		const attemptsPanel = screen.getByTestId(
			"stats-detail-attempts-reading:tfng",
		);
		const reviewLink = within(attemptsPanel).getByTestId(
			"stats-attempt-link-att-live",
		);
		expect(reviewLink.getAttribute("href")).toBe(
			"/grading/att-live?from=class-stats&classId=cl-1",
		);
		expect(
			within(attemptsPanel).queryByTestId("stats-attempt-link-att-deleted"),
		).toBeNull();
		expect(attemptsPanel.textContent).toContain("Đề đã xóa");

		// Lazy chart mounts (first dynamic import of recharts in jsdom can exceed default 1s timeout)
		expect(
			await screen.findByTestId("stats-chart-img", {}, { timeout: 10_000 }),
		).toBeTruthy();

		// Collapsible filter toggle
		const toggleBtn = screen.getByTestId("stats-filter-toggle");
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
		fireEvent.click(toggleBtn);
		expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
	});

	it("renders empty state for both default and filtered branches", async () => {
		const emptyData = makeResponseFixture({
			summary: {
				...makeResponseFixture().summary,
				totalAttempts: 0,
				assignmentAttempts: 0,
				practiceAttempts: 0,
				totalStudents: 0,
				totalQuestions: 0,
				correctCount: 0,
				wrongCount: 0,
				skippedCount: 0,
				incorrectCount: 0,
				overallAccuracyRate: 0,
				overallErrorRate: 0,
				overallSkipRate: 0,
				urgentTypeCount: 0,
				watchTypeCount: 0,
				atRiskStudentCount: 0,
				topWeakness: null,
				skillBreakdown: [],
			},
			items: [],
			insights: {
				status: "insufficient_data",
				headline: "Chưa có dữ liệu.",
				recommendations: [],
			},
			atRiskStudents: [],
		});

		vi.stubGlobal(
			"fetch",
			vi.fn<typeof fetch>().mockImplementation(async () => {
				return new Response(JSON.stringify(emptyData), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}),
		);

		renderPanel({ scope: { kind: "org" }, returnSource: "analytics" });

		const emptyState = await screen.findByTestId("stats-empty-state");
		expect(emptyState.textContent).toContain("Chưa có dữ liệu bài tự chấm");
		expect(screen.getByTestId("stats-kpi-accuracy").textContent).toContain("—");
		expect(screen.queryByTestId("stats-filter-reset")).toBeNull();

		cleanup();
		renderPanel({
			scope: { kind: "org" },
			returnSource: "analytics",
			initialFilters: {
				period: "7d",
				skill: "reading",
				mode: "all",
				sortBy: "incorrect_desc",
				metric: "count",
				classId: "",
				studentId: "",
			},
		});
		const filteredEmpty = await screen.findByTestId("stats-empty-state");
		expect(filteredEmpty.textContent).toContain(
			"Không có bài làm phù hợp bộ lọc",
		);
		expect(screen.getByTestId("stats-filter-reset")).toBeTruthy();
	});

	it("renders zero-errors banner, low-sample banner, and cap banner when applicable", async () => {
		const baseFixture = makeResponseFixture();
		const firstItem = baseFixture.items[0];
		if (!firstItem) throw new Error("expected first item");
		const fixture = makeResponseFixture({
			truncated: true,
			summary: {
				...baseFixture.summary,
				totalQuestions: 4,
				correctCount: 4,
				wrongCount: 0,
				skippedCount: 0,
				incorrectCount: 0,
				overallAccuracyRate: 100,
				overallErrorRate: 0,
				urgentTypeCount: 0,
				watchTypeCount: 0,
				atRiskStudentCount: 0,
				topWeakness: null,
			},
			items: [
				{
					...firstItem,
					totalQuestions: 4,
					correctCount: 4,
					wrongCount: 0,
					skippedCount: 0,
					incorrectCount: 0,
					accuracyRate: 100,
					errorRate: 0,
					errorPattern: "none",
					priority: "insufficient_data",
					isReliable: false,
				},
			],
			insights: {
				status: "all_stable",
				headline: "Ổn định.",
				recommendations: [],
			},
			atRiskStudents: [],
		});

		vi.stubGlobal(
			"fetch",
			vi.fn<typeof fetch>().mockResolvedValue(
				new Response(JSON.stringify(fixture), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			),
		);

		renderPanel({
			scope: { kind: "student", studentId: "st-1" },
			returnSource: "student-stats",
		});

		expect(await screen.findByTestId("stats-cap-banner")).toBeTruthy();
		expect(screen.getByTestId("stats-low-sample-banner")).toBeTruthy();
		expect(screen.getByTestId("stats-zero-errors-banner")).toBeTruthy();
		expect(screen.getByTestId("stats-kpi-top-weakness").textContent).toContain(
			"Không có lỗi",
		);
		expect(screen.getByTestId("stats-kpi-top-weakness").textContent).toContain(
			"100% chính xác",
		);
		// Hidden for single-student scope
		expect(screen.queryByTestId("stats-students-attention")).toBeNull();
	});

	it("handles 401 reauth, 403/404 messages, and 500 retry button", async () => {
		vi.stubGlobal(
			"fetch",
			vi
				.fn<typeof fetch>()
				.mockResolvedValue(
					new Response(JSON.stringify({ error: "unauth" }), { status: 401 }),
				),
		);
		renderPanel();
		await waitFor(() => expect(reauthMock).toHaveBeenCalledTimes(1));

		cleanup();
		vi.stubGlobal(
			"fetch",
			vi
				.fn<typeof fetch>()
				.mockResolvedValue(
					new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }),
				),
		);
		renderPanel();
		const err403 = await screen.findByTestId("stats-error-state");
		expect(err403.textContent).toContain(
			"Bạn không có quyền xem thống kê này.",
		);
		expect(screen.queryByTestId("stats-retry-btn")).toBeNull();

		cleanup();
		vi.stubGlobal(
			"fetch",
			vi
				.fn<typeof fetch>()
				.mockResolvedValue(
					new Response(JSON.stringify({ error: "not found" }), { status: 404 }),
				),
		);
		renderPanel();
		expect(
			(await screen.findByTestId("stats-error-state")).textContent,
		).toContain("Không tìm thấy học viên hoặc lớp học.");

		cleanup();
		let calls = 0;
		vi.stubGlobal(
			"fetch",
			vi.fn<typeof fetch>().mockImplementation(async () => {
				calls += 1;
				if (calls === 1) {
					return new Response(JSON.stringify({ error: "boom" }), {
						status: 500,
					});
				}
				return new Response(JSON.stringify(makeResponseFixture()), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}),
		);
		renderPanel();
		const retryBtn = await screen.findByTestId("stats-retry-btn");
		fireEvent.click(retryBtn);
		expect(await screen.findByTestId("stats-kpi-total-questions")).toBeTruthy();
		expect(calls).toBe(2);
	});
});
