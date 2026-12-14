import { describe, expect, test } from "vitest";
import { resolveDefaultStudyPackStartDate } from "./study-pack-start-date";

describe("resolveDefaultStudyPackStartDate", () => {
	test("covers all 7 weekdays: adds 1 day, and shifts Sunday to Monday (+2 days)", () => {
		// 2026-11-02 is Monday -> +1 = Tuesday 2026-11-03
		expect(
			resolveDefaultStudyPackStartDate("2026-11-02", "2026-12-01"),
		).toEqual({
			startDate: "2026-11-03",
			source: "class-opening",
			openingDate: "2026-11-02",
			shiftedFromSunday: false,
		});

		// Tuesday -> Wednesday
		expect(
			resolveDefaultStudyPackStartDate("2026-11-03", "2026-12-01"),
		).toEqual({
			startDate: "2026-11-04",
			source: "class-opening",
			openingDate: "2026-11-03",
			shiftedFromSunday: false,
		});

		// Wednesday -> Thursday
		expect(
			resolveDefaultStudyPackStartDate("2026-11-04", "2026-12-01"),
		).toEqual({
			startDate: "2026-11-05",
			source: "class-opening",
			openingDate: "2026-11-04",
			shiftedFromSunday: false,
		});

		// Thursday -> Friday
		expect(
			resolveDefaultStudyPackStartDate("2026-11-05", "2026-12-01"),
		).toEqual({
			startDate: "2026-11-06",
			source: "class-opening",
			openingDate: "2026-11-05",
			shiftedFromSunday: false,
		});

		// Friday -> Saturday
		expect(
			resolveDefaultStudyPackStartDate("2026-11-06", "2026-12-01"),
		).toEqual({
			startDate: "2026-11-07",
			source: "class-opening",
			openingDate: "2026-11-06",
			shiftedFromSunday: false,
		});

		// Saturday 2026-11-07 -> +1 is Sunday 2026-11-08 -> shifted to Monday 2026-11-09
		expect(
			resolveDefaultStudyPackStartDate("2026-11-07", "2026-12-01"),
		).toEqual({
			startDate: "2026-11-09",
			source: "class-opening",
			openingDate: "2026-11-07",
			shiftedFromSunday: true,
		});

		// Sunday 2026-11-08 -> +1 is Monday 2026-11-09 (not shifted)
		expect(
			resolveDefaultStudyPackStartDate("2026-11-08", "2026-12-01"),
		).toEqual({
			startDate: "2026-11-09",
			source: "class-opening",
			openingDate: "2026-11-08",
			shiftedFromSunday: false,
		});
	});

	test("handles month-end, year-end, leap-year boundaries, and surrounding whitespace", () => {
		// Saturday month-end: 2026-10-31 -> Sunday 2026-11-01 -> Monday 2026-11-02
		expect(
			resolveDefaultStudyPackStartDate(" 2026-10-31 ", "2026-12-01"),
		).toEqual({
			startDate: "2026-11-02",
			source: "class-opening",
			openingDate: "2026-10-31",
			shiftedFromSunday: true,
		});

		// Saturday year-end: 2028-12-30 -> Sunday 2028-12-31 -> Monday 2029-01-01
		expect(
			resolveDefaultStudyPackStartDate("2028-12-30", "2026-12-01"),
		).toEqual({
			startDate: "2029-01-01",
			source: "class-opening",
			openingDate: "2028-12-30",
			shiftedFromSunday: true,
		});

		// Leap day Saturday 2020-02-29 -> Sunday 2020-03-01 -> Monday 2020-03-02
		expect(
			resolveDefaultStudyPackStartDate("2020-02-29", "2026-12-01"),
		).toEqual({
			startDate: "2020-03-02",
			source: "class-opening",
			openingDate: "2020-02-29",
			shiftedFromSunday: true,
		});

		// Leap day Tuesday 2028-02-29 -> Wednesday 2028-03-01
		expect(
			resolveDefaultStudyPackStartDate("2028-02-29", "2026-12-01"),
		).toEqual({
			startDate: "2028-03-01",
			source: "class-opening",
			openingDate: "2028-02-29",
			shiftedFromSunday: false,
		});
	});

	test("falls back to fallbackTodayISO without shifting Sunday when opening date is missing or invalid", () => {
		for (const invalid of [
			"",
			"   ",
			null,
			undefined,
			"19/08",
			"07/11/2026",
			"2026-02-30",
		]) {
			// Even when fallbackTodayISO is a Sunday (2026-11-08), it must NOT shift
			expect(resolveDefaultStudyPackStartDate(invalid, "2026-11-08")).toEqual({
				startDate: "2026-11-08",
				source: "fallback-today",
				openingDate: null,
				shiftedFromSunday: false,
			});
		}
	});
});
