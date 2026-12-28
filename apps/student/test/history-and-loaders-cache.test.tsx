// @vitest-environment jsdom
import { keepPreviousData } from "@tanstack/react-query";
import {
	addDaysISO,
	addMonthsISO,
	mondayOfISO,
	vietnamTodayISO,
} from "@teacher-os/api/vietnam-date";
import { describe, expect, it } from "vitest";
import {
	historyListQueryOptions,
	historyMonthQueryOptions,
	historyWeekQueryOptions,
	STUDENT_BELL_REFETCH_MIN_AGE_MS,
	STUDENT_HISTORY_CURRENT_STALE_MS,
	STUDENT_HISTORY_PAST_STALE_MS,
	STUDENT_INBOX_POLL_MS,
	STUDENT_INBOX_STALE_MS,
	studentMeQueryOptions,
	studentOverviewQueryOptions,
	studentScheduleQueryOptions,
} from "@/lib/repos/student";

describe("Student history caching, inbox polling constants & query options (#1235)", () => {
	it("uses longer staleTime (10m) for past months/weeks and 30s for current month/week, with keepPreviousData", () => {
		const today = vietnamTodayISO();
		const thisYm = today.slice(0, 7);
		const prevYm = addMonthsISO(thisYm, -1);
		const thisMonday = mondayOfISO(today);
		const prevMonday = addDaysISO(thisMonday, -7);

		expect(historyMonthQueryOptions(thisYm).staleTime).toBe(
			STUDENT_HISTORY_CURRENT_STALE_MS,
		);
		expect(historyMonthQueryOptions(prevYm).staleTime).toBe(
			STUDENT_HISTORY_PAST_STALE_MS,
		);

		const thisWeekOpts = historyWeekQueryOptions(thisMonday);
		const prevWeekOpts = historyWeekQueryOptions(prevMonday);
		expect(thisWeekOpts.staleTime).toBe(STUDENT_HISTORY_CURRENT_STALE_MS);
		expect(prevWeekOpts.staleTime).toBe(STUDENT_HISTORY_PAST_STALE_MS);
		expect(thisWeekOpts.placeholderData).toBe(keepPreviousData);
		expect(prevWeekOpts.placeholderData).toBe(keepPreviousData);

		const listOpts = historyListQueryOptions({ skill: "reading", page: 2 });
		expect(listOpts.staleTime).toBe(STUDENT_HISTORY_CURRENT_STALE_MS);
		expect(listOpts.placeholderData).toBe(keepPreviousData);
	});

	it("tunes student inbox polling to 60s (30s stale, 5s bell-open refetch threshold)", () => {
		expect(STUDENT_INBOX_STALE_MS).toBe(30_000);
		expect(STUDENT_INBOX_POLL_MS).toBe(60_000);
		expect(STUDENT_BELL_REFETCH_MIN_AGE_MS).toBe(5_000);
	});

	it("exports canonical queryOptions for non-blocking route loaders", () => {
		expect(studentMeQueryOptions().queryKey).toEqual(["student", "me"]);
		expect(studentOverviewQueryOptions().queryKey).toEqual([
			"student",
			"overview",
		]);
		expect(studentScheduleQueryOptions("org-1").queryKey).toEqual([
			"student",
			"schedule",
			"org-1",
		]);
	});
});
