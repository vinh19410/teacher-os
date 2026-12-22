// @vitest-environment jsdom

import { QueryClientProvider } from "@tanstack/react-query";
import {
	createEmptyWeeklyReportSummary,
	WEEKLY_REPORT_ERROR_CODES,
	type WeeklyReportConfigResponse,
	type WeeklyReportPreviewResponse,
	type WeeklyReportRunItem,
	type WeeklyReportRunsResponse,
	type WeeklyReportStudentItem,
} from "@teacher-os/api/weekly-student-report-contracts";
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
import { createKernelQueryClient } from "@/lib/query-client";
import { resetRouterState } from "@/test/router-mock";
import type { WeeklyReportFilterState } from "./weekly-report-search";
import { WeeklyReportSendAction, WeeklyReportTab } from "./weekly-report-tab";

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

class StubResizeObserver {
	observe() {}
	unobserve() {}
	disconnect() {}
}

const toastMocks = vi.hoisted(() => ({
	success: vi.fn(),
	error: vi.fn(),
}));
vi.mock("sonner", () => ({
	toast: toastMocks,
}));

function makeConfig(
	overrides: Partial<WeeklyReportConfigResponse> = {},
): WeeklyReportConfigResponse {
	return {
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
		...overrides,
	};
}

function makeStudent(
	overrides: Partial<WeeklyReportStudentItem> = {},
): WeeklyReportStudentItem {
	return {
		studentId: "st-1",
		studentName: "Nguyễn Minh An",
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
			dueCount: 2,
			submittedCount: 2,
			submittedLateCount: 0,
			overdueUnsubmittedCount: 0,
			homeworkDueCount: 1,
			homeworkSubmittedCount: 1,
			studyPackDueCount: 1,
			studyPackSubmittedCount: 1,
		},
		attempts: {
			totalSubmitted: 2,
			assignmentSubmitted: 2,
			practiceSubmitted: 0,
			pendingGradingCount: 0,
			gradedInPeriodCount: 1,
			recentGrades: [
				{
					attemptId: "att-1",
					title: "Writing Task 2",
					skill: "Writing",
					badge: "Band 6.5",
					gradedAt: "2026-12-21T08:00:00.000Z",
				},
			],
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
			topWeakestTypes: [
				{
					key: "reading:tfng",
					skill: "reading",
					skillLabel: "Reading",
					questionType: "tfng",
					label: "True/False/Not Given",
					totalQuestions: 10,
					incorrectCount: 2,
					wrongCount: 2,
					skippedCount: 0,
					errorRate: 20,
					priority: "stable",
				},
			],
		},
		vocab: {
			totalReviews: 12,
			goodReviews: 10,
			newWordsLearned: 3,
			uniqueCards: 8,
			totalDurationMs: 120_000,
			retentionRate: 83,
		},
		...overrides,
	};
}

function makePreview(
	overrides: Partial<WeeklyReportPreviewResponse> = {},
): WeeklyReportPreviewResponse {
	const students = overrides.students ?? [
		makeStudent({
			studentId: "st-attn",
			studentName: "Trần Gia Bảo",
			group: "attention",
			attentionSeverity: "urgent",
			attentionReasons: [
				{
					code: "unexcused_absence",
					severity: "urgent",
					label: "Vắng không bù (1 buổi)",
				},
				{
					code: "overdue_assignments",
					severity: "watch",
					label: "Quá hạn chưa nộp (1 bài)",
				},
			],
			attendance: {
				presentCount: 1,
				lateCount: 0,
				excusedCount: 0,
				excusedShiftCount: 0,
				unexcusedCount: 1,
				unmarkedCount: 0,
				upcomingRemainingCount: 0,
				attendedDenominator: 2,
				scheduledCount: 2,
				attendanceRate: 50,
				notes: [],
			},
			assignments: {
				dueCount: 2,
				submittedCount: 1,
				submittedLateCount: 0,
				overdueUnsubmittedCount: 1,
				homeworkDueCount: 1,
				homeworkSubmittedCount: 1,
				studyPackDueCount: 1,
				studyPackSubmittedCount: 0,
			},
			attempts: {
				totalSubmitted: 1,
				assignmentSubmitted: 1,
				practiceSubmitted: 0,
				pendingGradingCount: 2,
				gradedInPeriodCount: 0,
				recentGrades: [],
				extraGradedCount: 0,
			},
		}),
		makeStudent({
			studentId: "st-stable",
			studentName: "Lê Thu Hà",
			classes: [
				{ classId: "cl-2", className: "Foundation A", classType: "ielts" },
			],
			group: "stable",
		}),
		makeStudent({
			studentId: "st-inactive",
			studentName: "Phạm Khánh Linh",
			group: "inactive",
			attendance: {
				presentCount: 0,
				lateCount: 0,
				excusedCount: 0,
				excusedShiftCount: 0,
				unexcusedCount: 0,
				unmarkedCount: 0,
				upcomingRemainingCount: 0,
				attendedDenominator: 0,
				scheduledCount: 0,
				attendanceRate: null,
				notes: [],
			},
			assignments: {
				dueCount: 0,
				submittedCount: 0,
				submittedLateCount: 0,
				overdueUnsubmittedCount: 0,
				homeworkDueCount: 0,
				homeworkSubmittedCount: 0,
				studyPackDueCount: 0,
				studyPackSubmittedCount: 0,
			},
			attempts: {
				totalSubmitted: 0,
				assignmentSubmitted: 0,
				practiceSubmitted: 0,
				pendingGradingCount: 0,
				gradedInPeriodCount: 0,
				recentGrades: [],
				extraGradedCount: 0,
			},
			objectiveQuiz: {
				totalQuestions: 0,
				correctCount: 0,
				wrongCount: 0,
				skippedCount: 0,
				incorrectCount: 0,
				accuracyRate: null,
				errorRate: null,
				hasUrgentQuestionType: false,
				topWeakestTypes: [],
			},
			vocab: {
				totalReviews: 0,
				goodReviews: 0,
				newWordsLearned: 0,
				uniqueCards: 0,
				totalDurationMs: 0,
				retentionRate: null,
			},
		}),
	];
	const totalQuizQuestions = students.reduce(
		(acc, s) => acc + s.objectiveQuiz.totalQuestions,
		0,
	);
	const totalQuizCorrect = students.reduce(
		(acc, s) => acc + s.objectiveQuiz.correctCount,
		0,
	);
	const totalQuizWrong = students.reduce(
		(acc, s) => acc + s.objectiveQuiz.wrongCount,
		0,
	);
	const totalQuizSkipped = students.reduce(
		(acc, s) => acc + s.objectiveQuiz.skippedCount,
		0,
	);
	const totalVocabReviews = students.reduce(
		(acc, s) => acc + s.vocab.totalReviews,
		0,
	);
	const totalVocabGoodReviews = students.reduce(
		(acc, s) => acc + s.vocab.goodReviews,
		0,
	);
	const orgWeakMap = new Map<
		string,
		WeeklyReportPreviewResponse["summary"]["topWeakestTypes"][number]
	>();
	for (const s of students) {
		for (const wt of s.objectiveQuiz.topWeakestTypes) {
			const existing = orgWeakMap.get(wt.key);
			if (!existing) {
				orgWeakMap.set(wt.key, { ...wt });
			} else {
				const totalQuestions = existing.totalQuestions + wt.totalQuestions;
				const wrongCount = existing.wrongCount + wt.wrongCount;
				const skippedCount = existing.skippedCount + wt.skippedCount;
				const incorrectCount = wrongCount + skippedCount;
				existing.totalQuestions = totalQuestions;
				existing.wrongCount = wrongCount;
				existing.skippedCount = skippedCount;
				existing.incorrectCount = incorrectCount;
				existing.errorRate =
					totalQuestions > 0
						? Math.round((incorrectCount / totalQuestions) * 1000) / 10
						: 0;
			}
		}
	}
	return {
		window: {
			weekStartISO: "2026-12-21",
			weekEndISO: "2026-12-26",
			effectiveEndDateISO: "2026-12-21",
			periodStartAt: "2026-12-20T17:00:00.000Z",
			periodEndAt: "2026-12-21T10:30:00.000Z",
			isPartialWeek: true,
		},
		effectiveRecipientEmail: "teacher@example.com",
		deliveryMode: "digest",
		summary: {
			...createEmptyWeeklyReportSummary(),
			totalStudents: students.length,
			attentionCount: students.filter((s) => s.group === "attention").length,
			urgentCount: students.filter((s) => s.attentionSeverity === "urgent")
				.length,
			watchCount: 0,
			stableCount: students.filter((s) => s.group === "stable").length,
			inactiveCount: students.filter((s) => s.group === "inactive").length,
			totalSessionsAttendedDenominator: 4,
			totalSessionsPresentOrLate: 3,
			totalSessionsLate: 0,
			totalSessionsAbsent: 1,
			totalSessionsUnexcused: 1,
			overallAttendanceRate: 75,
			totalAssignmentsDue: 4,
			totalAssignmentsSubmitted: 3,
			totalAssignmentsOverdue: 1,
			overallCompletionRate: 75,
			totalAttemptsSubmitted: 3,
			totalPendingGrading: 2,
			totalVocabReviews,
			totalQuizQuestions,
			totalQuizCorrect,
			totalQuizWrong,
			totalQuizSkipped,
			overallQuizAccuracyRate:
				totalQuizQuestions > 0
					? Math.round((totalQuizCorrect / totalQuizQuestions) * 1000) / 10
					: null,
			totalVocabGoodReviews,
			overallVocabRetentionRate:
				totalVocabReviews > 0
					? Math.round((totalVocabGoodReviews / totalVocabReviews) * 100)
					: null,
			topWeakestTypes: Array.from(orgWeakMap.values()).slice(0, 6),
		},
		students,
		estimatedBatches: [
			{
				partIndex: 1,
				partTotal: 1,
				studentCount: students.length,
				htmlBytes: 24_000,
			},
		],
		truncated: false,
		excludedCorruptAttempts: 0,
		...overrides,
	};
}

function makeRun(
	overrides: Partial<WeeklyReportRunItem> = {},
): WeeklyReportRunItem {
	return {
		id: "run-1",
		triggerSource: "cron",
		weekStartIso: "2026-12-21",
		weekEndIso: "2026-12-26",
		periodStartAt: "2026-12-20T17:00:00.000Z",
		periodEndAt: "2026-12-21T10:30:00.000Z",
		recipientEmail: "teacher@example.com",
		deliveryMode: "digest",
		status: "sent",
		studentCount: 3,
		attentionCount: 1,
		batchCount: 1,
		batchesSent: 1,
		batches: [],
		summary: {},
		retryCount: 0,
		retryEpoch: 0,
		lastError: null,
		startedAt: "2026-12-21T11:00:00.000Z",
		sentAt: "2026-12-21T11:01:00.000Z",
		finishedAt: "2026-12-21T11:01:00.000Z",
		createdAt: "2026-12-21T11:00:00.000Z",
		updatedAt: "2026-12-21T11:01:00.000Z",
		...overrides,
	};
}

function jsonResponse(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function Harness({
	initialFilter = { filter: "all", classId: "", q: "", historyPage: 1 },
}: {
	initialFilter?: WeeklyReportFilterState;
}) {
	const [filterState, setFilterState] =
		useState<WeeklyReportFilterState>(initialFilter);
	const [sendOpen, setSendOpen] = useState(false);
	return (
		<div>
			<WeeklyReportSendAction onOpenSendNow={() => setSendOpen(true)} />
			<WeeklyReportTab
				filterState={filterState}
				onFilterStateChange={setFilterState}
				sendModalOpen={sendOpen}
				onOpenSendModal={() => setSendOpen(true)}
				onCloseSendModal={() => setSendOpen(false)}
			/>
		</div>
	);
}

function renderHarness(initialFilter?: WeeklyReportFilterState) {
	const client = createKernelQueryClient();
	return render(
		<QueryClientProvider client={client}>
			<Harness initialFilter={initialFilter} />
		</QueryClientProvider>,
	);
}

beforeEach(() => {
	resetRouterState();
	toastMocks.success.mockClear();
	toastMocks.error.mockClear();
	vi.stubGlobal("ResizeObserver", StubResizeObserver);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("WeeklyReportTab", () => {
	it("renders 4 sections, enforces single aria-live, validates config and saves PUT JSON", async () => {
		const calls: {
			method: string;
			path: string;
			body: string | null;
			headers: HeadersInit | undefined;
		}[] = [];
		let savedConfig = makeConfig({ sendHourVn: 7, sendMinuteVn: 30 });

		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = new URL(String(input));
				const method = (init?.method ?? "GET").toUpperCase();
				const path = url.pathname + url.search;
				calls.push({
					method,
					path,
					body: typeof init?.body === "string" ? init.body : null,
					headers: init?.headers,
				});
				if (method === "GET" && url.pathname === "/api/weekly-reports/config") {
					return jsonResponse(savedConfig);
				}
				if (method === "PUT" && url.pathname === "/api/weekly-reports/config") {
					const payload = JSON.parse(String(init?.body)) as Record<
						string,
						unknown
					>;
					savedConfig = makeConfig({
						enabled: Boolean(payload.enabled),
						recipientEmail: (payload.recipientEmail as string | null) ?? null,
						effectiveRecipientEmail:
							(payload.recipientEmail as string | null) ??
							savedConfig.fallbackEmail,
						sendHourVn: Number(payload.sendHourVn),
						sendMinuteVn: Number(payload.sendMinuteVn) as 0,
					});
					return jsonResponse(savedConfig);
				}
				if (
					method === "GET" &&
					url.pathname === "/api/weekly-reports/preview"
				) {
					return jsonResponse(makePreview());
				}
				if (method === "GET" && url.pathname === "/api/weekly-reports/runs") {
					return jsonResponse({
						rows: [makeRun()],
						total: 1,
						page: 1,
						pageSize: 20,
					} satisfies WeeklyReportRunsResponse);
				}
				return jsonResponse({});
			}),
		);

		renderHarness();

		expect(await screen.findByTestId("weekly-report-config-card")).toBeTruthy();
		expect(
			await screen.findByTestId("weekly-report-student-list"),
		).toBeTruthy();
		expect(
			await screen.findByTestId("weekly-report-history-section"),
		).toBeTruthy();

		// Lazy Recharts overview section mounts with all 4 charts & single aria-live
		expect(
			await screen.findByTestId(
				"weekly-report-charts-section",
				{},
				{ timeout: 10_000 },
			),
		).toBeTruthy();
		expect(screen.getByTestId("weekly-report-chart-status")).toBeTruthy();
		expect(screen.getByTestId("weekly-report-chart-metrics")).toBeTruthy();
		expect(screen.getByTestId("weekly-report-chart-weak-types")).toBeTruthy();
		expect(
			screen.getByTestId("weekly-report-chart-student-progress"),
		).toBeTruthy();
		expect(document.querySelectorAll('[aria-live="polite"]').length).toBe(1);

		// Student mini progress bars show for active cards and hide for inactive
		expect(
			screen.getByTestId("weekly-report-student-bar-attendance-st-attn"),
		).toBeTruthy();
		expect(
			screen.getByTestId("weekly-report-student-bar-assignments-st-attn"),
		).toBeTruthy();
		expect(
			screen.getByTestId("weekly-report-student-bar-quiz-st-attn"),
		).toBeTruthy();
		expect(
			screen.getByTestId("weekly-report-student-bar-attendance-st-stable"),
		).toBeTruthy();
		expect(
			screen.queryByTestId("weekly-report-student-bar-attendance-st-inactive"),
		).toBeNull();
		expect(
			screen.queryByTestId("weekly-report-student-bar-assignments-st-inactive"),
		).toBeNull();
		expect(
			screen.queryByTestId("weekly-report-student-bar-quiz-st-inactive"),
		).toBeNull();

		// Static delivery mode info (R-02) - no <select> inside
		const modeInfo = screen.getByTestId("weekly-report-delivery-mode-info");
		expect(modeInfo.textContent).toContain("80 KB");
		expect(modeInfo.querySelector("select")).toBeNull();

		// Non-standard server time fallback option rendered
		const hourSelect = screen.getByTestId(
			"weekly-report-send-hour-select",
		) as HTMLSelectElement;
		expect(hourSelect.value).toBe("07:30");

		// Partial week badge
		expect(
			screen.getByTestId("weekly-report-period-badge").textContent,
		).toContain("Tạm tính đến");

		// Attention reason + pending grading info badge + deep links
		expect(
			screen.getByTestId("weekly-report-student-attention-st-attn").textContent,
		).toContain("Vắng không bù (1 buổi)");
		expect(
			screen.getByTestId("weekly-report-student-card-st-attn").textContent,
		).toContain("Chờ chấm: 2");
		expect(
			screen
				.getByTestId("weekly-report-student-profile-link-st-attn")
				.getAttribute("href"),
		).toBe("/students/st-attn");
		expect(
			screen
				.getByTestId("weekly-report-student-stats-link-st-attn")
				.getAttribute("href"),
		).toBe("/students/st-attn?tab=stats&period=7d");

		// Inline email validation does NOT introduce duplicate aria-live="polite"
		const emailInput = screen.getByTestId(
			"weekly-report-recipient-input",
		) as HTMLInputElement;
		fireEvent.change(emailInput, { target: { value: "invalid-email" } });
		fireEvent.click(screen.getByTestId("weekly-report-config-save-btn"));
		expect(screen.getByRole("alert").textContent).toContain("không hợp lệ");
		expect(document.activeElement).toBe(emailInput);
		expect(document.querySelectorAll('[aria-live="polite"]').length).toBe(1);

		// Revert restores saved email
		fireEvent.click(screen.getByTestId("weekly-report-config-revert-btn"));
		expect(emailInput.value).toBe("teacher@example.com");

		// Reset default clears to empty and saves PUT with Content-Type: application/json
		fireEvent.click(
			screen.getByTestId("weekly-report-recipient-reset-default"),
		);
		expect(emailInput.value).toBe("");
		fireEvent.change(hourSelect, { target: { value: "20:00" } });
		fireEvent.click(screen.getByTestId("weekly-report-config-save-btn"));

		await waitFor(() => {
			const putCall = calls.find((c) => c.method === "PUT");
			expect(putCall).toBeTruthy();
			expect(putCall?.headers).toEqual({ "Content-Type": "application/json" });
			expect(JSON.parse(putCall?.body ?? "{}")).toEqual({
				enabled: true,
				recipientEmail: null,
				sendHourVn: 20,
				sendMinuteVn: 0,
				deliveryMode: "digest",
			});
		});

		// IncludeHtml=1 must NOT have been fetched yet
		expect(calls.some((c) => c.path.includes("includeHtml=1"))).toBe(false);
	});

	it("blocks saving when enabled=true and neither custom email nor fallback email exists", async () => {
		const putSpy = vi.fn();
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = new URL(String(input));
				if (init?.method === "PUT") putSpy();
				if (url.pathname === "/api/weekly-reports/config") {
					return jsonResponse(
						makeConfig({
							enabled: false,
							recipientEmail: null,
							fallbackEmail: null,
							effectiveRecipientEmail: null,
						}),
					);
				}
				if (url.pathname === "/api/weekly-reports/preview") {
					return jsonResponse(makePreview({ effectiveRecipientEmail: null }));
				}
				return jsonResponse({ rows: [], total: 0, page: 1, pageSize: 20 });
			}),
		);

		renderHarness();
		const toggle = await screen.findByTestId("weekly-report-enabled-switch");
		fireEvent.click(toggle);
		fireEvent.click(screen.getByTestId("weekly-report-config-save-btn"));

		expect(screen.getByRole("alert").textContent).toContain(
			"Cần nhập email nhận báo cáo",
		);
		expect(document.activeElement).toBe(
			screen.getByTestId("weekly-report-recipient-input"),
		);
		expect(putSpy).not.toHaveBeenCalled();
	});

	it("lazily fetches includeHtml=1 on preview modal, enforces sandbox='', and toggles parts/format/viewport", async () => {
		const paths: string[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) => {
				const url = new URL(String(input));
				paths.push(url.pathname + url.search);
				if (url.pathname === "/api/weekly-reports/config") {
					return jsonResponse(makeConfig());
				}
				if (url.pathname === "/api/weekly-reports/preview") {
					if (url.searchParams.get("includeHtml") === "1") {
						return jsonResponse(
							makePreview({
								emailParts: [
									{
										partIndex: 1,
										partTotal: 2,
										subject: "Báo cáo tuần [Phần 1/2]",
										htmlBytes: 82_000,
										html: "<table><tr><td>Part 1 HTML</td></tr></table>",
										text: "Part 1 plain text",
									},
									{
										partIndex: 2,
										partTotal: 2,
										subject: "Báo cáo tuần [Phần 2/2]",
										htmlBytes: 18_000,
										html: "<table><tr><td>Part 2 HTML</td></tr></table>",
										text: "Part 2 plain text",
									},
								],
							}),
						);
					}
					return jsonResponse(makePreview());
				}
				return jsonResponse({ rows: [], total: 0, page: 1, pageSize: 20 });
			}),
		);

		renderHarness();
		await screen.findByTestId("weekly-report-student-list");
		const openBtn = screen.getByTestId("weekly-report-open-email-preview-btn");
		expect(paths.some((p) => p.includes("includeHtml=1"))).toBe(false);

		fireEvent.click(openBtn);
		const iframe = (await screen.findByTestId(
			"weekly-report-email-preview-iframe",
		)) as HTMLIFrameElement;
		expect(iframe.getAttribute("sandbox")).toBe("");
		expect(iframe.getAttribute("srcdoc")).toContain("Part 1 HTML");
		expect(paths.some((p) => p.includes("includeHtml=1"))).toBe(true);
		expect(screen.getByTestId("weekly-report-email-size-warning")).toBeTruthy();

		// Switch to mobile viewport
		fireEvent.click(screen.getByTestId("weekly-report-email-viewport-mobile"));
		expect(iframe.className).toContain("max-w-[375px]");

		// Switch to Part 2 and plain text
		fireEvent.click(screen.getByTestId("weekly-report-email-part-tab-2"));
		fireEvent.click(screen.getByTestId("weekly-report-email-format-text"));
		expect(
			screen.getByTestId("weekly-report-email-preview-text").textContent,
		).toBe("Part 2 plain text");
	});

	it("handles send-now warnings, 200 sync, 202 queued, and 429 cooldown", async () => {
		let sendCall = 0;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = new URL(String(input));
				if (url.pathname === "/api/weekly-reports/config") {
					return jsonResponse(makeConfig());
				}
				if (url.pathname === "/api/weekly-reports/preview") {
					return jsonResponse(makePreview());
				}
				if (url.pathname === "/api/weekly-reports/runs") {
					return jsonResponse({
						rows: [makeRun({ status: "sent" })],
						total: 1,
						page: 1,
						pageSize: 20,
					});
				}
				if (url.pathname === "/api/weekly-reports/send-now") {
					expect(init?.headers).toEqual({ "Content-Type": "application/json" });
					expect(init?.body).toBe("{}");
					sendCall += 1;
					if (sendCall === 1) {
						return jsonResponse(
							{
								error: "Vui lòng đợi 30 giây",
								code: WEEKLY_REPORT_ERROR_CODES.SEND_COOLDOWN,
								retryAfterSec: 30,
							},
							429,
						);
					}
					if (sendCall === 2) {
						return jsonResponse(
							{
								runId: "run-q",
								status: "running",
								recipientEmail: "teacher@example.com",
								studentCount: 3,
								attentionCount: 1,
								batchCount: 4,
								batchesSent: 0,
							},
							202,
						);
					}
					return jsonResponse({
						runId: "run-s",
						status: "sent",
						recipientEmail: "teacher@example.com",
						studentCount: 3,
						attentionCount: 1,
						batchCount: 1,
						batchesSent: 1,
					});
				}
				return jsonResponse({});
			}),
		);

		renderHarness();
		const sendBtn = await screen.findByTestId("weekly-report-send-now-btn");
		// Make config dirty so dirty warning appears
		fireEvent.change(screen.getByTestId("weekly-report-send-hour-select"), {
			target: { value: "21:00" },
		});
		fireEvent.click(sendBtn);

		await screen.findByTestId("weekly-report-send-modal");
		expect(
			screen.getByTestId("weekly-report-send-modal-dirty-warning"),
		).toBeTruthy();
		expect(
			screen.getByTestId("weekly-report-send-modal-duplicate-warning"),
		).toBeTruthy();

		// 1st attempt: 429 cooldown keeps modal open
		fireEvent.click(screen.getByTestId("weekly-report-send-confirm-btn"));
		expect((await screen.findByRole("alert")).textContent).toContain("30 giây");
		expect(screen.getByTestId("weekly-report-send-modal")).toBeTruthy();

		// 2nd attempt: 202 queued closes modal & toasts
		fireEvent.click(screen.getByTestId("weekly-report-send-confirm-btn"));
		await waitFor(() => {
			expect(screen.queryByTestId("weekly-report-send-modal")).toBeNull();
		});
		expect(toastMocks.success).toHaveBeenCalledWith(
			expect.stringContaining("Đã xếp hàng gửi 4 phần"),
		);

		// 3rd attempt: 200 sync closes modal & toasts
		fireEvent.click(screen.getByTestId("weekly-report-send-now-btn"));
		await screen.findByTestId("weekly-report-send-modal");
		fireEvent.click(screen.getByTestId("weekly-report-send-confirm-btn"));
		await waitFor(() => {
			expect(screen.queryByTestId("weekly-report-send-modal")).toBeNull();
		});
		expect(toastMocks.success).toHaveBeenCalledWith(
			expect.stringContaining("Đã gửi báo cáo tuần"),
		);
	});

	it("renders all 5 history statuses, truncates errors, retries with current email, and paginates", async () => {
		const retryCalls: {
			path: string;
			body: string | null;
			headers: HeadersInit | undefined;
		}[] = [];
		const longError = "X".repeat(100);
		const runs: WeeklyReportRunItem[] = [
			makeRun({ id: "r-sent", status: "sent" }),
			makeRun({ id: "r-run", status: "running" }),
			makeRun({
				id: "r-part",
				status: "partial_failed",
				batchCount: 2,
				batchesSent: 1,
				lastError: "Partial SMTP error",
			}),
			makeRun({
				id: "r-fail",
				status: "failed",
				recipientEmail: "old@example.com",
				lastError: longError,
			}),
			makeRun({ id: "r-skip", status: "skipped", studentCount: 0 }),
		];

		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = new URL(String(input));
				if (url.pathname === "/api/weekly-reports/config") {
					return jsonResponse(
						makeConfig({
							recipientEmail: "new@example.com",
							effectiveRecipientEmail: "new@example.com",
						}),
					);
				}
				if (url.pathname === "/api/weekly-reports/preview") {
					return jsonResponse(makePreview());
				}
				if (url.pathname === "/api/weekly-reports/runs") {
					return jsonResponse({
						rows: runs,
						total: 25,
						page: Number(url.searchParams.get("page") ?? 1),
						pageSize: 20,
					});
				}
				if (url.pathname.endsWith("/retry")) {
					retryCalls.push({
						path: url.pathname,
						body: typeof init?.body === "string" ? init.body : null,
						headers: init?.headers,
					});
					return jsonResponse({
						runId: "r-fail",
						status: "sent",
						recipientEmail: "new@example.com",
						retryCount: 1,
						retryEpoch: 1,
						batchCount: 1,
						batchesSent: 1,
					});
				}
				return jsonResponse({});
			}),
		);

		renderHarness();
		const table = await screen.findByTestId("weekly-report-history-table");
		expect(within(table).getByText("Đã gửi")).toBeTruthy();
		expect(within(table).getByText("Đang gửi")).toBeTruthy();
		expect(within(table).getByText("Gửi một phần")).toBeTruthy();
		expect(within(table).getByText("Lỗi gửi")).toBeTruthy();
		expect(within(table).getByText("Bỏ qua")).toBeTruthy();

		// Retry buttons ONLY on failed / partial_failed
		expect(
			screen.queryByTestId("weekly-report-history-retry-r-sent"),
		).toBeNull();
		expect(
			screen.queryByTestId("weekly-report-history-retry-r-run"),
		).toBeNull();
		expect(
			screen.queryByTestId("weekly-report-history-retry-r-skip"),
		).toBeNull();
		expect(
			screen.getByTestId("weekly-report-history-retry-r-part"),
		).toBeTruthy();

		// Truncated error <= 81 chars (80 + ellipsis)
		const errEl = screen.getByTestId("weekly-report-history-error-r-fail");
		expect(errEl.textContent).toBe(`${"X".repeat(80)}…`);
		expect(errEl.getAttribute("title")).toBe(longError);

		// Pagination shown (25 / 20 = 2 pages)
		expect(
			screen.getByTestId("weekly-report-history-pagination").textContent,
		).toContain("Trang 1 / 2");

		// Open retry confirm dialog and verify current effectiveRecipientEmail (R-11)
		fireEvent.click(screen.getByTestId("weekly-report-history-retry-r-fail"));
		const dialog = await screen.findByRole("dialog");
		expect(dialog.textContent).toContain("new@example.com");
		expect(dialog.textContent).toContain("old@example.com");

		fireEvent.click(screen.getByTestId("weekly-report-retry-confirm-btn"));
		await waitFor(() => {
			expect(retryCalls).toHaveLength(1);
			expect(retryCalls[0]?.path).toBe("/api/weekly-reports/runs/r-fail/retry");
			expect(retryCalls[0]?.headers).toEqual({
				"Content-Type": "application/json",
			});
			expect(retryCalls[0]?.body).toBe("{}");
		});
	});

	it("enforces load-more for > 15 students and empty/filter states", async () => {
		const manyStudents = Array.from({ length: 18 }, (_, i) =>
			makeStudent({
				studentId: `st-${i + 1}`,
				studentName: `Học viên ${i + 1}`,
				group: i === 0 ? "attention" : "stable",
			}),
		);
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) => {
				const url = new URL(String(input));
				if (url.pathname === "/api/weekly-reports/config") {
					return jsonResponse(makeConfig());
				}
				if (url.pathname === "/api/weekly-reports/preview") {
					return jsonResponse(makePreview({ students: manyStudents }));
				}
				return jsonResponse({ rows: [], total: 0, page: 1, pageSize: 20 });
			}),
		);

		renderHarness();
		await screen.findByTestId("weekly-report-student-list");
		expect(screen.getAllByRole("article")).toHaveLength(15);
		expect(
			await screen.findByTestId("weekly-report-history-empty"),
		).toBeTruthy();

		fireEvent.click(screen.getByTestId("weekly-report-load-more-btn"));
		expect(screen.getAllByRole("article")).toHaveLength(18);
		expect(screen.queryByTestId("weekly-report-load-more-btn")).toBeNull();

		// Debounced search resulting in filtered empty state
		const searchInput = screen.getByTestId("weekly-report-filter-search");
		fireEvent.change(searchInput, { target: { value: "khong-ton-tai-xyz" } });
		expect(
			await screen.findByTestId("weekly-report-empty-filtered"),
		).toBeTruthy();
	});

	it("shows no-students and no-activity empty states and isolated error cards", async () => {
		let mode: "no-students" | "no-activity" | "error" = "no-students";
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) => {
				const url = new URL(String(input));
				if (url.pathname === "/api/weekly-reports/config") {
					if (mode === "error") return jsonResponse({ error: "fail" }, 500);
					return jsonResponse(makeConfig());
				}
				if (url.pathname === "/api/weekly-reports/preview") {
					if (mode === "error") return jsonResponse({ error: "fail" }, 500);
					if (mode === "no-students") {
						return jsonResponse(makePreview({ students: [] }));
					}
					const inactive = makeStudent({
						studentId: "st-only",
						group: "inactive",
					});
					return jsonResponse(makePreview({ students: [inactive] }));
				}
				return jsonResponse({ rows: [], total: 0, page: 1, pageSize: 20 });
			}),
		);

		const { unmount } = renderHarness();
		expect(
			await screen.findByTestId("weekly-report-empty-no-students"),
		).toBeTruthy();
		expect(screen.queryByTestId("weekly-report-charts-section")).toBeNull();
		expect(
			(
				screen.getByTestId(
					"weekly-report-open-email-preview-btn",
				) as HTMLButtonElement
			).disabled,
		).toBe(true);
		unmount();

		mode = "no-activity";
		const r2 = renderHarness();
		expect(
			await screen.findByTestId("weekly-report-empty-no-activity"),
		).toBeTruthy();
		expect(
			await screen.findByTestId(
				"weekly-report-charts-section",
				{},
				{ timeout: 10_000 },
			),
		).toBeTruthy();
		r2.unmount();

		mode = "error";
		renderHarness();
		expect(
			await screen.findByTestId("weekly-report-config-error"),
		).toBeTruthy();
		expect(
			await screen.findByTestId("weekly-report-preview-error"),
		).toBeTruthy();
	});

	it("enforces R-10 read-only mode when canManage=false (0 calls to /runs, hides history & emails)", async () => {
		const requestedPaths: string[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) => {
				const url = new URL(String(input));
				requestedPaths.push(url.pathname + url.search);
				if (url.pathname === "/api/weekly-reports/config") {
					return jsonResponse(
						makeConfig({
							canManage: false,
							recipientEmail: null,
							fallbackEmail: null,
							effectiveRecipientEmail: null,
						}),
					);
				}
				if (url.pathname === "/api/weekly-reports/preview") {
					return jsonResponse(
						makePreview({
							effectiveRecipientEmail: null,
							emailParts:
								url.searchParams.get("includeHtml") === "1"
									? [
											{
												partIndex: 1,
												partTotal: 1,
												subject: "Báo cáo tuần",
												htmlBytes: 12_000,
												html: "<p>Safe preview</p>",
												text: "Safe preview text",
											},
										]
									: undefined,
						}),
					);
				}
				return jsonResponse({ error: "should not be called" }, 403);
			}),
		);

		renderHarness();
		expect(
			await screen.findByTestId("weekly-report-permission-banner"),
		).toBeTruthy();
		expect(
			(screen.getByTestId("weekly-report-enabled-switch") as HTMLButtonElement)
				.disabled,
		).toBe(true);
		expect(
			(screen.getByTestId("weekly-report-recipient-input") as HTMLInputElement)
				.disabled,
		).toBe(true);
		expect(screen.queryByTestId("weekly-report-config-save-btn")).toBeNull();
		expect(screen.queryByTestId("weekly-report-send-now-btn")).toBeNull();
		expect(screen.queryByTestId("weekly-report-history-section")).toBeNull();

		// Open email preview modal and verify recipient row is omitted after load
		await screen.findByTestId("weekly-report-student-list");
		fireEvent.click(screen.getByTestId("weekly-report-open-email-preview-btn"));
		const modal = await screen.findByTestId(
			"weekly-report-email-preview-modal",
		);
		await screen.findByTestId("weekly-report-email-preview-iframe");
		expect(modal.textContent).not.toContain("Người nhận");
		expect(modal.textContent).not.toContain("teacher@example.com");

		// Strictly ZERO requests to /api/weekly-reports/runs
		expect(requestedPaths.some((p) => p.includes("/runs"))).toBe(false);
	});
});
