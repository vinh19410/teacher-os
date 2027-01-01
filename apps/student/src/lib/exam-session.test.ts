import type { StudentSessionDetailResponse } from "@teacher-os/api/contracts";
import { describe, expect, test } from "vitest";
import { examPaperRefetchDelay, examStartMs } from "./exam-session";

const START = Date.parse("2026-11-30T12:00:00.000Z");

function detail(
	patch: { kind?: string; status?: string; attendance?: string } = {},
) {
	return {
		session: {
			date: "2026-11-30",
			time: "19:00",
			status: patch.status ?? "upcoming",
			attendance: patch.attendance ?? null,
		},
		curriculum: { kind: patch.kind ?? "midterm" },
	} as unknown as StudentSessionDetailResponse;
}

describe("examStartMs", () => {
	test("reads the start in Vietnam time for midterm and final sessions only", () => {
		expect(examStartMs(detail())).toBe(START);
		expect(examStartMs(detail({ kind: "final" }))).toBe(START);
		expect(examStartMs(detail({ kind: "lesson" }))).toBeNull();
		expect(examStartMs(detail({ status: "cancelled" }))).toBeNull();
		expect(
			examStartMs(detail({ status: "absent", attendance: "excused_shift" })),
		).toBeNull();
	});
});

describe("examPaperRefetchDelay", () => {
	test("waits until just after the start, then retries for a few minutes", () => {
		expect(examPaperRefetchDelay(detail(), START - 5 * 60_000)).toBe(301_000);
		expect(examPaperRefetchDelay(detail(), START)).toBe(60_000);
		expect(examPaperRefetchDelay(detail(), START + 10 * 60_000)).toBe(false);
	});

	test("still waits when attendance was taken before the start", () => {
		const early = detail({ status: "completed", attendance: "present" });
		expect(examPaperRefetchDelay(early, START - 5 * 60_000)).toBe(301_000);
	});

	test("does not poll when there is nothing to wait for", () => {
		expect(examPaperRefetchDelay(undefined, START - 1000)).toBe(false);
		expect(
			examPaperRefetchDelay(detail({ kind: "lesson" }), START - 1000),
		).toBe(false);
		expect(examPaperRefetchDelay(detail(), START - 25 * 3_600_000)).toBe(false);
	});
});
