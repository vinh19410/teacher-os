// @vitest-environment jsdom

import type { QuestionTypeStatsResponse } from "@teacher-os/api/question-type-stats-contracts";
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { cloneElement, isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	classRow,
	enrollmentRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	studentRow,
} from "@/test/kernel-harness";
import { resetRouterState, routerState } from "@/test/router-mock";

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

import { Route, validateAnalyticsSearch } from "./analytics";

const AnalyticsPage = (Route as unknown as { component: () => React.ReactNode })
	.component;

class StubResizeObserver {
	observe() {}
	unobserve() {}
	disconnect() {}
}

function emptyStatsResponse(): QuestionTypeStatsResponse {
	return {
		scope: {
			kind: "org",
			studentId: null,
			studentName: null,
			classId: null,
			className: null,
			classPracticeRule: null,
			periodFrom: null,
		},
		filters: {
			skill: "all",
			mode: "all",
			period: "30d",
			sortBy: "incorrect_desc",
		},
		scannedAttempts: 0,
		truncated: false,
		scanLimit: 500,
		excludedAttempts: {
			shadowing: 0,
			corrupt: 0,
			unresolvedDeletedTest: 0,
		},
		summary: {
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

describe("/analytics route", () => {
	it("validates search params safely and drops invalid values", () => {
		expect(
			validateAnalyticsSearch({
				period: "7d",
				skill: "reading",
				mode: "practice",
				sortBy: "error_rate_desc",
				metric: "percent",
				classId: "cl-1",
				studentId: "st-1",
			}),
		).toEqual({
			period: "7d",
			skill: "reading",
			mode: "practice",
			sortBy: "error_rate_desc",
			metric: "percent",
			classId: "cl-1",
			studentId: "st-1",
		});

		expect(
			validateAnalyticsSearch({
				period: "invalid",
				skill: "writing",
				sortBy: "bad",
				metric: "bad",
			}),
		).toEqual({});
	});

	it("narrows students to active enrollees and resets studentId when switching class", async () => {
		routerState.search = { studentId: "st-1" };
		startKernelServer(
			snapshotFixture({
				classes: [
					classRow({ id: "cl-1", name: "Lớp A" }),
					classRow({ id: "cl-2", name: "Lớp B" }),
				],
				students: [
					studentRow({ id: "st-1", name: "An Active A" }),
					studentRow({ id: "st-2", name: "Bình Active B" }),
					studentRow({ id: "st-3", name: "Chi Invited B" }),
				],
				enrollments: [
					enrollmentRow({
						id: "en-1",
						classId: "cl-1",
						studentId: "st-1",
						status: "active",
					}),
					enrollmentRow({
						id: "en-2",
						classId: "cl-2",
						studentId: "st-2",
						status: "active",
					}),
					enrollmentRow({
						id: "en-3",
						classId: "cl-2",
						studentId: "st-3",
						status: "invited",
					}),
				],
			}),
			(req) => {
				if (req.path.startsWith("/api/analytics/question-types")) {
					return { status: 200, body: emptyStatsResponse() };
				}
				return undefined;
			},
		);

		renderWithKernel(<AnalyticsPage />);

		expect(
			await screen.findByRole("heading", { name: "Thống kê dạng bài" }),
		).toBeTruthy();

		const classSelect = screen.getByTestId(
			"stats-filter-class",
		) as HTMLSelectElement;
		const studentSelect = screen.getByTestId(
			"stats-filter-student",
		) as HTMLSelectElement;

		expect(studentSelect.value).toBe("st-1");

		// Switch to Lớp B where st-1 is NOT active and st-3 is only invited
		fireEvent.change(classSelect, { target: { value: "cl-2" } });

		await waitFor(() => {
			expect(routerState.navigate).toHaveBeenCalledWith({
				to: "/analytics",
				search: { classId: "cl-2" },
				replace: true,
				resetScroll: false,
			});
		});

		expect(studentSelect.value).toBe("");
		const studentOptions = within(studentSelect)
			.getAllByRole("option")
			.map((opt) => opt.textContent);
		expect(studentOptions).toEqual(["Tất cả học viên", "Bình Active B"]);
	});

	it("validates weekly-report search params and drops invalid/stale fields", () => {
		expect(
			validateAnalyticsSearch({
				tab: "weekly-report",
				filter: "attention",
				classId: "cl-1",
				q: "Minh An",
				historyPage: "3",
				period: "7d",
				skill: "reading",
			}),
		).toEqual({
			tab: "weekly-report",
			filter: "attention",
			classId: "cl-1",
			q: "Minh An",
			historyPage: 3,
		});

		expect(
			validateAnalyticsSearch({
				tab: "weekly-report",
				filter: "invalid",
				historyPage: 1,
			}),
		).toEqual({ tab: "weekly-report" });

		// Unknown tab falls back cleanly to default question-types schema
		expect(
			validateAnalyticsSearch({
				tab: "unknown",
				filter: "attention",
				historyPage: 4,
			}),
		).toEqual({});
	});

	it("switches cleanly between question-types and weekly-report tabs", async () => {
		routerState.search = { tab: "weekly-report" };
		startKernelServer(snapshotFixture(), (req) => {
			if (req.path.startsWith("/api/analytics/question-types")) {
				return { status: 200, body: emptyStatsResponse() };
			}
			if (req.path === "/api/weekly-reports/config") {
				return {
					status: 200,
					body: {
						enabled: true,
						recipientEmail: "teacher@example.com",
						fallbackEmail: "owner@example.com",
						effectiveRecipientEmail: "teacher@example.com",
						sendHourVn: 18,
						sendMinuteVn: 0,
						deliveryMode: "digest",
						canManage: true,
						mailerConfigured: true,
						lastManualSendAt: null,
						nextScheduledAtIso: "2026-12-26T11:00:00.000Z",
					},
				};
			}
			if (req.path.startsWith("/api/weekly-reports/preview")) {
				return {
					status: 200,
					body: {
						window: {
							weekStartISO: "2026-12-21",
							weekEndISO: "2026-12-26",
							effectiveEndDateISO: "2026-12-21",
							periodStartAt: "2026-12-20T17:00:00.000Z",
							periodEndAt: "2026-12-21T10:00:00.000Z",
							isPartialWeek: true,
						},
						effectiveRecipientEmail: "teacher@example.com",
						deliveryMode: "digest",
						summary: {
							totalStudents: 0,
							attentionCount: 0,
							urgentCount: 0,
							watchCount: 0,
							stableCount: 0,
							inactiveCount: 0,
							totalSessionsAttendedDenominator: 0,
							totalSessionsPresentOrLate: 0,
							totalSessionsLate: 0,
							totalSessionsAbsent: 0,
							totalSessionsUnexcused: 0,
							overallAttendanceRate: null,
							totalAssignmentsDue: 0,
							totalAssignmentsSubmitted: 0,
							totalAssignmentsOverdue: 0,
							overallCompletionRate: null,
							totalAttemptsSubmitted: 0,
							totalPendingGrading: 0,
							totalVocabReviews: 0,
						},
						students: [],
						estimatedBatches: [],
						truncated: false,
						excludedCorruptAttempts: 0,
					},
				};
			}
			if (req.path.startsWith("/api/weekly-reports/runs")) {
				return {
					status: 200,
					body: { rows: [], total: 0, page: 1, pageSize: 20 },
				};
			}
			return undefined;
		});

		renderWithKernel(<AnalyticsPage />);

		expect(
			await screen.findByRole("heading", { name: "Báo cáo học tập hằng tuần" }),
		).toBeTruthy();
		expect(
			await screen.findByTestId("weekly-report-send-now-btn"),
		).toBeTruthy();

		fireEvent.click(screen.getByTestId("analytics-tab-question-types"));
		await waitFor(() => {
			expect(routerState.navigate).toHaveBeenCalledWith({
				to: "/analytics",
				search: {},
				replace: true,
				resetScroll: false,
			});
		});

		fireEvent.click(screen.getByTestId("analytics-tab-weekly-report"));
		await waitFor(() => {
			expect(routerState.navigate).toHaveBeenCalledWith({
				to: "/analytics",
				search: { tab: "weekly-report" },
				replace: true,
				resetScroll: false,
			});
		});
	});
});
