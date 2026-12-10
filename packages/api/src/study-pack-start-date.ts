import { isoToLessonWeekday, parseStartDateStrict } from "./skeleton";
import { addDaysISO, vietnamTodayISO } from "./vietnam-date";

export interface DefaultStudyPackStartDateResult {
	startDate: string;
	source: "class-opening" | "fallback-today";
	openingDate: string | null;
	shiftedFromSunday: boolean;
}

/**
 * Computes the default Self Study Plan Day 1 start date from a class opening
 * date (`openingDate + 1 day`, shifted to Monday `+ 2 days` if that lands on
 * Sunday). Falls back to `fallbackTodayISO` without shifting when the class has
 * no valid ISO opening date.
 */
export function resolveDefaultStudyPackStartDate(
	classStartDate: string | null | undefined,
	fallbackTodayISO: string = vietnamTodayISO(),
): DefaultStudyPackStartDateResult {
	const trimmed =
		typeof classStartDate === "string" ? classStartDate.trim() : "";
	const parsedOpening = parseStartDateStrict(trimmed);
	if (!parsedOpening) {
		return {
			startDate: fallbackTodayISO,
			source: "fallback-today",
			openingDate: null,
			shiftedFromSunday: false,
		};
	}

	const nextDay = addDaysISO(parsedOpening, 1);
	if (isoToLessonWeekday(nextDay) === 7) {
		return {
			startDate: addDaysISO(nextDay, 1),
			source: "class-opening",
			openingDate: parsedOpening,
			shiftedFromSunday: true,
		};
	}

	return {
		startDate: nextDay,
		source: "class-opening",
		openingDate: parsedOpening,
		shiftedFromSunday: false,
	};
}
