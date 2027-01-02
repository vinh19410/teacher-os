import { describe, expect, test } from "vitest";
import {
	computeStudentSessionProgress,
	isExcusedShiftLesson,
} from "./student-session-progress";

describe("isExcusedShiftLesson", () => {
	test("returns true only when status is absent and attendance is excused_shift", () => {
		expect(
			isExcusedShiftLesson({ status: "absent", attendance: "excused_shift" }),
		).toBe(true);
		expect(
			isExcusedShiftLesson({ status: "absent", attendance: "excused" }),
		).toBe(false);
		expect(isExcusedShiftLesson({ status: "absent", attendance: null })).toBe(
			false,
		);
		expect(
			isExcusedShiftLesson({
				status: "completed",
				attendance: "excused_shift",
			}),
		).toBe(false);
		expect(isExcusedShiftLesson({ status: "upcoming" })).toBe(false);
	});
});

describe("computeStudentSessionProgress", () => {
	test("returns 0/N when all lessons are upcoming", () => {
		expect(
			computeStudentSessionProgress([
				{ status: "upcoming" },
				{ status: "upcoming" },
				{ status: "upcoming" },
			]),
		).toEqual({ held: 0, attended: 0, total: 3 });
	});

	test("counts completed present, late, null, undefined as held and attended; unexcused as held only", () => {
		expect(
			computeStudentSessionProgress([
				{ status: "completed", attendance: "present" },
				{ status: "completed", attendance: "late" },
				{ status: "completed", attendance: null },
				{ status: "completed" },
				{ status: "completed", attendance: "unexcused" },
			]),
		).toEqual({ held: 5, attended: 4, total: 5 });
	});

	test("counts non-shifted absent lessons as held and total, never attended", () => {
		expect(
			computeStudentSessionProgress([
				{ status: "absent", attendance: "excused" },
				{ status: "absent", attendance: null },
				{ status: "absent" },
			]),
		).toEqual({ held: 3, attended: 0, total: 3 });
	});

	test("excludes excused_shift from held, attended, and total while counting its makeup", () => {
		expect(
			computeStudentSessionProgress([
				{ status: "absent", attendance: "excused_shift" },
				{ status: "upcoming" },
				{ status: "completed", attendance: "present" },
			]),
		).toEqual({ held: 1, attended: 1, total: 2 });
	});

	test("excludes holiday from held, attended, and total while counting its makeup", () => {
		expect(
			computeStudentSessionProgress([
				{ status: "holiday" },
				{ status: "upcoming" },
				{ status: "completed", attendance: "present" },
			]),
		).toEqual({ held: 1, attended: 1, total: 2 });
	});

	test("keeps cancelled lessons in total and excludes them from held and attended", () => {
		// Matches design-seed.ts (2 completed, 2 upcoming, 1 cancelled => 2/5).
		expect(
			computeStudentSessionProgress([
				{ status: "completed", attendance: "present" },
				{ status: "completed", attendance: "late" },
				{ status: "upcoming" },
				{ status: "upcoming" },
				{ status: "cancelled" },
			]),
		).toEqual({ held: 2, attended: 2, total: 5 });
	});

	test("computes realistic mixed lesson schedule accurately", () => {
		expect(
			computeStudentSessionProgress([
				{ status: "completed", attendance: "present" },
				{ status: "completed", attendance: "unexcused" },
				{ status: "absent", attendance: "excused" },
				{ status: "absent", attendance: "excused_shift" },
				{ status: "holiday" },
				{ status: "cancelled" },
				{ status: "upcoming" }, // makeup for holiday
				{ status: "completed", attendance: "late" }, // makeup for excused_shift
			]),
		).toEqual({ held: 4, attended: 2, total: 6 });
	});

	test("uses sanitized fallbackTotal only when lessons array is empty", () => {
		expect(computeStudentSessionProgress([], 8)).toEqual({
			held: 0,
			attended: 0,
			total: 8,
		});
		expect(computeStudentSessionProgress([], 8.9)).toEqual({
			held: 0,
			attended: 0,
			total: 8,
		});
		expect(computeStudentSessionProgress([], 0)).toEqual({
			held: 0,
			attended: 0,
			total: 0,
		});
		expect(computeStudentSessionProgress([], -5)).toEqual({
			held: 0,
			attended: 0,
			total: 0,
		});
		expect(computeStudentSessionProgress([], Number.NaN)).toEqual({
			held: 0,
			attended: 0,
			total: 0,
		});
		expect(computeStudentSessionProgress([], Number.POSITIVE_INFINITY)).toEqual(
			{
				held: 0,
				attended: 0,
				total: 0,
			},
		);
		expect(computeStudentSessionProgress([])).toEqual({
			held: 0,
			attended: 0,
			total: 0,
		});
	});

	test("returns 0/0 without falling back when all existing lessons are holiday or excused_shift", () => {
		expect(
			computeStudentSessionProgress(
				[
					{ status: "holiday" },
					{ status: "absent", attendance: "excused_shift" },
				],
				12,
			),
		).toEqual({ held: 0, attended: 0, total: 0 });
	});
});
