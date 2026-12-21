import { keepPreviousData } from "@tanstack/react-query";
import {
	WEEKLY_REPORT_ERROR_CODES,
	type WeeklyReportConfigResponse,
	type WeeklyReportPreviewResponse,
	type WeeklyReportRunsResponse,
} from "@teacher-os/api/weekly-student-report-contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/kernel-load-state";
import {
	formatWeeklyReportApiError,
	getWeeklyReportConfig,
	getWeeklyReportPreview,
	getWeeklyReportRuns,
	retryWeeklyReportRun,
	sendWeeklyReportNow,
	updateWeeklyReportConfig,
	weeklyReportBaseQueryKey,
	weeklyReportConfigQueryKey,
	weeklyReportConfigQueryOptions,
	weeklyReportPreviewBaseQueryKey,
	weeklyReportPreviewQueryKey,
	weeklyReportPreviewQueryOptions,
	weeklyReportRunsAllQueryKey,
	weeklyReportRunsQueryKey,
	weeklyReportRunsQueryOptions,
} from "./weekly-reports";

const BASE = "http://localhost:8000";

function configFixture(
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

function previewFixture(
	overrides: Partial<WeeklyReportPreviewResponse> = {},
): WeeklyReportPreviewResponse {
	return {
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
		...overrides,
	};
}

function runsFixture(
	overrides: Partial<WeeklyReportRunsResponse> = {},
): WeeklyReportRunsResponse {
	return {
		rows: [],
		total: 0,
		page: 1,
		pageSize: 20,
		...overrides,
	};
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("weekly-reports repo query keys and options", () => {
	it("normalizes query keys and overrides infinite staleTime", () => {
		expect(weeklyReportConfigQueryKey).toEqual([
			...weeklyReportBaseQueryKey,
			"config",
		]);
		expect(
			weeklyReportPreviewQueryKey({ weekStart: "  ", includeHtml: false }),
		).toEqual([
			...weeklyReportPreviewBaseQueryKey,
			{ weekStart: null, includeHtml: false },
		]);
		expect(
			weeklyReportPreviewQueryKey({
				weekStart: " 2026-12-14 ",
				includeHtml: true,
			}),
		).toEqual([
			...weeklyReportPreviewBaseQueryKey,
			{ weekStart: "2026-12-14", includeHtml: true },
		]);
		expect(weeklyReportRunsQueryKey({ page: 1 })).toEqual([
			...weeklyReportRunsAllQueryKey,
			{ page: 1, status: null, triggerSource: null },
		]);
		expect(
			weeklyReportRunsQueryKey({
				page: 3,
				status: "failed",
				triggerSource: "cron",
			}),
		).toEqual([
			...weeklyReportRunsAllQueryKey,
			{ page: 3, status: "failed", triggerSource: "cron" },
		]);

		const cfgOpts = weeklyReportConfigQueryOptions({ enabled: false });
		expect(cfgOpts.staleTime).toBe(30_000);
		expect(cfgOpts.enabled).toBe(false);

		const prevOpts = weeklyReportPreviewQueryOptions({ includeHtml: true });
		expect(prevOpts.staleTime).toBe(30_000);
		expect(prevOpts.enabled).toBe(true);

		const runsOpts = weeklyReportRunsQueryOptions({ page: 2 });
		expect(runsOpts.staleTime).toBe(10_000);
		expect(runsOpts.placeholderData).toBe(keepPreviousData);
	});
});

describe("weekly-reports repo HTTP endpoints", () => {
	it("getWeeklyReportConfig fetches with credentials: include", async () => {
		const payload = configFixture();
		const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
			new Response(JSON.stringify(payload), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			}),
		);
		vi.stubGlobal("fetch", fetchSpy);

		const controller = new AbortController();
		const result = await getWeeklyReportConfig(BASE, controller.signal);
		expect(result).toEqual(payload);
		expect(fetchSpy).toHaveBeenCalledWith(`${BASE}/api/weekly-reports/config`, {
			credentials: "include",
			signal: controller.signal,
		});
	});

	it("updateWeeklyReportConfig sends PUT with JSON Content-Type header", async () => {
		const payload = configFixture({ sendHourVn: 20 });
		const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
			new Response(JSON.stringify(payload), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			}),
		);
		vi.stubGlobal("fetch", fetchSpy);

		const body = {
			enabled: true,
			recipientEmail: "teacher@example.com",
			sendHourVn: 20,
			sendMinuteVn: 0 as const,
			deliveryMode: "digest" as const,
		};
		const result = await updateWeeklyReportConfig(body, BASE);
		expect(result.sendHourVn).toBe(20);
		expect(fetchSpy).toHaveBeenCalledWith(`${BASE}/api/weekly-reports/config`, {
			method: "PUT",
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
	});

	it("getWeeklyReportPreview omits defaults and sets includeHtml=1 when requested", async () => {
		const fetchSpy = vi
			.fn<typeof fetch>()
			.mockImplementation(
				async () =>
					new Response(JSON.stringify(previewFixture()), { status: 200 }),
			);
		vi.stubGlobal("fetch", fetchSpy);

		await getWeeklyReportPreview(undefined, BASE);
		expect(fetchSpy).toHaveBeenNthCalledWith(
			1,
			`${BASE}/api/weekly-reports/preview`,
			{ credentials: "include", signal: undefined },
		);

		await getWeeklyReportPreview(
			{ weekStart: "2026-12-14", includeHtml: true },
			BASE,
		);
		expect(fetchSpy).toHaveBeenNthCalledWith(
			2,
			`${BASE}/api/weekly-reports/preview?weekStart=2026-12-14&includeHtml=1`,
			{ credentials: "include", signal: undefined },
		);
	});

	it("sendWeeklyReportNow sends JSON '{}' when empty and maps 200 vs 202", async () => {
		const fetchSpy = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						runId: "run-sync",
						status: "sent",
						recipientEmail: "teacher@example.com",
						studentCount: 4,
						attentionCount: 1,
						batchCount: 1,
						batchesSent: 1,
					}),
					{ status: 200 },
				),
			)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						runId: "run-async",
						status: "running",
						recipientEmail: "teacher@example.com",
						studentCount: 90,
						attentionCount: 5,
						batchCount: 4,
						batchesSent: 0,
					}),
					{ status: 202 },
				),
			);
		vi.stubGlobal("fetch", fetchSpy);

		const syncRes = await sendWeeklyReportNow(undefined, BASE);
		expect(syncRes.queued).toBe(false);
		expect(syncRes.httpStatus).toBe(200);
		expect(fetchSpy).toHaveBeenNthCalledWith(
			1,
			`${BASE}/api/weekly-reports/send-now`,
			{
				method: "POST",
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				body: "{}",
			},
		);

		const asyncRes = await sendWeeklyReportNow(
			{ weekStart: "2026-12-14" },
			BASE,
		);
		expect(asyncRes.queued).toBe(true);
		expect(asyncRes.httpStatus).toBe(202);
		expect(fetchSpy).toHaveBeenNthCalledWith(
			2,
			`${BASE}/api/weekly-reports/send-now`,
			{
				method: "POST",
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ weekStart: "2026-12-14" }),
			},
		);
	});

	it("getWeeklyReportRuns omits page 1 and encodes filters", async () => {
		const fetchSpy = vi
			.fn<typeof fetch>()
			.mockImplementation(
				async () =>
					new Response(JSON.stringify(runsFixture()), { status: 200 }),
			);
		vi.stubGlobal("fetch", fetchSpy);

		await getWeeklyReportRuns({ page: 1 }, BASE);
		expect(fetchSpy).toHaveBeenNthCalledWith(
			1,
			`${BASE}/api/weekly-reports/runs`,
			{ credentials: "include", signal: undefined },
		);

		await getWeeklyReportRuns(
			{ page: 2, status: "partial_failed", triggerSource: "manual" },
			BASE,
		);
		expect(fetchSpy).toHaveBeenNthCalledWith(
			2,
			`${BASE}/api/weekly-reports/runs?page=2&status=partial_failed&triggerSource=manual`,
			{ credentials: "include", signal: undefined },
		);
	});

	it("retryWeeklyReportRun sends POST with '{}' and Content-Type header for 200/202", async () => {
		const fetchSpy = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						runId: "run/1",
						status: "sent",
						recipientEmail: "teacher@example.com",
						retryCount: 1,
						retryEpoch: 1,
						batchCount: 1,
						batchesSent: 1,
					}),
					{ status: 200 },
				),
			)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						runId: "run-2",
						status: "running",
						recipientEmail: "teacher@example.com",
						retryCount: 2,
						retryEpoch: 2,
						batchCount: 5,
						batchesSent: 1,
					}),
					{ status: 202 },
				),
			);
		vi.stubGlobal("fetch", fetchSpy);

		const syncRes = await retryWeeklyReportRun("run/1", BASE);
		expect(syncRes.queued).toBe(false);
		expect(fetchSpy).toHaveBeenNthCalledWith(
			1,
			`${BASE}/api/weekly-reports/runs/run%2F1/retry`,
			{
				method: "POST",
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				body: "{}",
			},
		);

		const asyncRes = await retryWeeklyReportRun("run-2", BASE);
		expect(asyncRes.queued).toBe(true);
		expect(asyncRes.httpStatus).toBe(202);
	});

	it("parses 401, 403, 409, 422, 429 (JSON & Retry-After header), and 503", async () => {
		vi.stubGlobal(
			"fetch",
			vi
				.fn<typeof fetch>()
				.mockResolvedValueOnce(
					new Response(JSON.stringify({ error: "unauthorized" }), {
						status: 401,
					}),
				)
				.mockResolvedValueOnce(
					new Response(JSON.stringify({ error: "forbidden" }), {
						status: 403,
					}),
				)
				.mockResolvedValueOnce(
					new Response(
						JSON.stringify({
							error: "Một lượt gửi khác đang chạy",
							code: WEEKLY_REPORT_ERROR_CODES.SEND_IN_PROGRESS,
						}),
						{ status: 409 },
					),
				)
				.mockResolvedValueOnce(
					new Response(
						JSON.stringify({
							error: "Chưa có học viên",
							code: WEEKLY_REPORT_ERROR_CODES.NO_ACTIVE_STUDENTS,
						}),
						{ status: 422 },
					),
				)
				.mockResolvedValueOnce(
					new Response(
						JSON.stringify({
							error: "Vui lòng đợi 45 giây",
							code: WEEKLY_REPORT_ERROR_CODES.SEND_COOLDOWN,
							retryAfterSec: 45,
						}),
						{ status: 429 },
					),
				)
				.mockResolvedValueOnce(
					new Response(
						JSON.stringify({
							error: "cooldown",
							code: WEEKLY_REPORT_ERROR_CODES.SEND_COOLDOWN,
						}),
						{ status: 429, headers: { "Retry-After": "30" } },
					),
				)
				.mockResolvedValueOnce(
					new Response(
						JSON.stringify({
							error: "Đã đạt giới hạn gửi lại",
							code: WEEKLY_REPORT_ERROR_CODES.RETRY_LIMIT_REACHED,
						}),
						{ status: 429 },
					),
				)
				.mockResolvedValueOnce(
					new Response(
						JSON.stringify({
							error: "Hệ thống mail chưa sẵn sàng",
							code: WEEKLY_REPORT_ERROR_CODES.MAILER_UNAVAILABLE,
						}),
						{ status: 503 },
					),
				),
		);

		await expect(getWeeklyReportConfig(BASE)).rejects.toSatisfy(
			(err: unknown) =>
				err instanceof HttpError &&
				err.status === 401 &&
				formatWeeklyReportApiError(err, "fallback").includes("hết hạn"),
		);
		await expect(getWeeklyReportRuns({}, BASE)).rejects.toSatisfy(
			(err: unknown) =>
				err instanceof HttpError &&
				err.status === 403 &&
				formatWeeklyReportApiError(err, "fallback").includes("không có quyền"),
		);
		await expect(sendWeeklyReportNow({}, BASE)).rejects.toSatisfy(
			(err: unknown) =>
				err instanceof HttpError &&
				err.status === 409 &&
				err.code === WEEKLY_REPORT_ERROR_CODES.SEND_IN_PROGRESS &&
				formatWeeklyReportApiError(err, "fallback").includes("đang được xử lý"),
		);
		await expect(sendWeeklyReportNow({}, BASE)).rejects.toSatisfy(
			(err: unknown) =>
				err instanceof HttpError &&
				err.status === 422 &&
				err.code === WEEKLY_REPORT_ERROR_CODES.NO_ACTIVE_STUDENTS &&
				formatWeeklyReportApiError(err, "fallback").includes(
					"Chưa có học viên",
				),
		);
		await expect(sendWeeklyReportNow({}, BASE)).rejects.toSatisfy(
			(err: unknown) =>
				err instanceof HttpError &&
				err.status === 429 &&
				err.retryAfterSeconds === 45 &&
				formatWeeklyReportApiError(err, "fallback").includes("45 giây"),
		);
		await expect(sendWeeklyReportNow({}, BASE)).rejects.toSatisfy(
			(err: unknown) =>
				err instanceof HttpError &&
				err.status === 429 &&
				err.retryAfterSeconds === 30 &&
				formatWeeklyReportApiError(err, "fallback").includes("30 giây"),
		);
		await expect(retryWeeklyReportRun("run-1", BASE)).rejects.toSatisfy(
			(err: unknown) =>
				err instanceof HttpError &&
				err.status === 429 &&
				err.code === WEEKLY_REPORT_ERROR_CODES.RETRY_LIMIT_REACHED &&
				formatWeeklyReportApiError(err, "fallback").includes("5 lần"),
		);
		await expect(sendWeeklyReportNow({}, BASE)).rejects.toSatisfy(
			(err: unknown) =>
				err instanceof HttpError &&
				err.status === 503 &&
				formatWeeklyReportApiError(err, "fallback").includes("chưa sẵn sàng"),
		);
	});
});
