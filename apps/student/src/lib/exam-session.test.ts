import type { StudentSessionDetailResponse } from "@teacher-os/api/contracts";
import { describe, expect, test } from "vitest";
import { examPaperRefetchDelay, upcomingExamStartMs } from "./exam-session";

const START = Date.parse("2026-11-30T12:00:00.000Z");

function detail(
	patch: { kind?: string; status?: string; papers?: number } = {},
) {
	return {
		session: {
			date: "2026-11-30",
			time: "19:00",
			status: patch.status ?? "upcoming",
		},
		curriculum: { kind: patch.kind ?? "midterm" },
		assignments: Array.from({ length: patch.papers ?? 0 }, () => ({})),
	} as unknown as StudentSessionDetailResponse;
}

describe("upcomingExamStartMs", () => {
	test("reads the start in Vietnam time for midterm and final sessions only", () => {
		expect(upcomingExamStartMs(detail())).toBe(START);
		expect(upcomingExamStartMs(detail({ kind: "final" }))).toBe(START);
		expect(upcomingExamStartMs(detail({ kind: "lesson" }))).toBeNull();
		expect(upcomingExamStartMs(detail({ status: "cancelled" }))).toBeNull();
	});
});

describe("examPaperRefetchDelay", () => {
	test("waits until just after the start, then retries for a few minutes", () => {
		expect(examPaperRefetchDelay(detail(), START - 5 * 60_000)).toBe(301_000);
		expect(examPaperRefetchDelay(detail(), START)).toBe(60_000);
		expect(examPaperRefetchDelay(detail(), START + 10 * 60_000)).toBe(false);
	});

	test("does not poll when there is nothing to wait for", () => {
		expect(examPaperRefetchDelay(undefined, START - 1000)).toBe(false);
		expect(examPaperRefetchDelay(detail({ papers: 1 }), START - 1000)).toBe(
			false,
		);
		expect(
			examPaperRefetchDelay(detail({ kind: "lesson" }), START - 1000),
		).toBe(false);
		expect(examPaperRefetchDelay(detail(), START - 25 * 3_600_000)).toBe(false);
	});
});
