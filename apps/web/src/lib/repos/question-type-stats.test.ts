import { keepPreviousData } from "@tanstack/react-query";
import type { QuestionTypeStatsResponse } from "@teacher-os/api/question-type-stats-contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/kernel-load-state";
import {
	buildQuestionTypeStatsSearchString,
	fetchQuestionTypeStats,
	questionTypeStatsBaseQueryKey,
	questionTypeStatsQueryKey,
	questionTypeStatsQueryOptions,
} from "./question-type-stats";

function emptyResponseFixture(): QuestionTypeStatsResponse {
	return {
		scope: {
			kind: "org",
			studentId: null,
			studentName: null,
			classId: null,
			className: null,
			classPracticeRule: null,
			periodFrom: "2026-11-21T17:00:00.000Z",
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

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("question-type-stats repo", () => {
	it("normalizes defaults and trims ids in questionTypeStatsQueryKey", () => {
		expect(questionTypeStatsQueryKey({})).toEqual([
			...questionTypeStatsBaseQueryKey,
			{
				studentId: null,
				classId: null,
				skill: "all",
				mode: "all",
				period: "30d",
				sortBy: "incorrect_desc",
			},
		]);

		expect(
			questionTypeStatsQueryKey({
				studentId: "  st-1  ",
				classId: "   ",
				skill: "reading",
				mode: "assignment",
				period: "90d",
				sortBy: "error_rate_desc",
			}),
		).toEqual([
			...questionTypeStatsBaseQueryKey,
			{
				studentId: "st-1",
				classId: null,
				skill: "reading",
				mode: "assignment",
				period: "90d",
				sortBy: "error_rate_desc",
			},
		]);
	});

	it("omits defaults and serializes non-default query params cleanly", () => {
		expect(
			buildQuestionTypeStatsSearchString({
				skill: "all",
				mode: "all",
				period: "30d",
				sortBy: "incorrect_desc",
			}),
		).toBe("");

		expect(
			buildQuestionTypeStatsSearchString({
				studentId: "  st-2 ",
				classId: " cl-9 ",
				skill: "listening",
				mode: "practice",
				period: "7d",
				sortBy: "error_rate_desc",
			}),
		).toBe(
			"?studentId=st-2&classId=cl-9&skill=listening&mode=practice&period=7d&sortBy=error_rate_desc",
		);
	});

	it("fetches with credentials: include and validates payload via Zod", async () => {
		const payload = emptyResponseFixture();
		const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
			new Response(JSON.stringify(payload), {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
		);
		vi.stubGlobal("fetch", fetchSpy);

		const controller = new AbortController();
		const result = await fetchQuestionTypeStats(
			{ classId: "cl-1", mode: "assignment" },
			"http://localhost:8000",
			controller.signal,
		);

		expect(result).toEqual(payload);
		expect(fetchSpy).toHaveBeenCalledWith(
			"http://localhost:8000/api/analytics/question-types?classId=cl-1&mode=assignment",
			{
				credentials: "include",
				signal: controller.signal,
			},
		);
	});

	it.each([401, 403, 404, 500])(
		"throws HttpError(%i) when server returns error status",
		async (status) => {
			vi.stubGlobal(
				"fetch",
				vi.fn<typeof fetch>().mockResolvedValue(
					new Response(JSON.stringify({ error: "boom" }), {
						status,
						headers: { "content-type": "application/json" },
					}),
				),
			);

			await expect(
				fetchQuestionTypeStats({}, "http://localhost:8000"),
			).rejects.toSatisfy(
				(err: unknown) => err instanceof HttpError && err.status === status,
			);
		},
	);

	it("rejects malformed JSON payload failing schema validation", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn<typeof fetch>().mockResolvedValue(
				new Response(JSON.stringify({ bad: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			),
		);

		await expect(
			fetchQuestionTypeStats({}, "http://localhost:8000"),
		).rejects.toThrow();
	});

	it("configures staleTime: 60_000, keepPreviousData and enabled flag", () => {
		const opts = questionTypeStatsQueryOptions(
			{ studentId: "st-1" },
			{ enabled: false, baseUrl: "http://localhost:8000" },
		);
		expect(opts.staleTime).toBe(60_000);
		expect(opts.placeholderData).toBe(keepPreviousData);
		expect(opts.enabled).toBe(false);
		expect(opts.queryKey).toEqual(
			questionTypeStatsQueryKey({ studentId: "st-1" }),
		);
	});
});
