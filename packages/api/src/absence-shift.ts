/**
 * Pure makeup-slot planner for `#948` (`excused_shift` — Vắng dời buổi, ≤ 3/enrollment).
 *
 * No DB/server/web imports; all dates are UTC-anchored `yyyy-mm-dd` strings so
 * server and tests stay deterministic across timezones.
 *
 * - For standard scheduled classes (`schedulingMode !== "manual"`), uses
 *   `parseStoredSchedule(classSchedule)` (`days` 0-6 Mon-first, `start`, duration).
 * - For manual classes (`schedulingMode === "manual"`) or legacy text schedules
 *   where `parseStoredSchedule` returns null, falls back to the source lesson's
 *   weekday (`sourceLesson.day` 1-7 Mon-first), `time`, and `dur`.
 * - Starts scanning from `max(...enrollmentLessonDates, sourceLesson.date, todayISO) + 1`
 *   and picks the earliest matching weekday (up to 364 days) that is neither in
 *   `holidayDates` nor already occupied in `enrollmentLessonDates`.
 */

import {
	isoToLessonWeekday,
	parseStoredSchedule,
	scheduleDurationMinutes,
} from "./skeleton";
import { addDaysISO } from "./vietnam-date";

export interface AbsenceMakeupSlot {
	date: string;
	/** Lesson-day convention: 1 = Monday … 7 = Sunday. */
	day: number;
	time: string;
	dur: number;
}

export interface PlanAbsenceMakeupInput {
	classSchedule: string;
	schedulingMode?: "auto" | "manual" | string | null;
	sourceLesson: {
		date: string;
		day: number;
		time: string;
		dur: number;
	};
	enrollmentLessonDates: readonly string[];
	holidayDates: ReadonlySet<string> | readonly string[];
	todayISO: string;
}

const SCAN_CAP_DAYS = 364;

function compareISO(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

export function planAbsenceMakeupSlot(
	input: PlanAbsenceMakeupInput,
): AbsenceMakeupSlot | null {
	const parsed =
		input.schedulingMode === "manual"
			? null
			: parseStoredSchedule(input.classSchedule);

	const fallbackDay0 = Math.min(6, Math.max(0, input.sourceLesson.day - 1));
	const days = parsed && parsed.days.length > 0 ? parsed.days : [fallbackDay0];
	const daySet = new Set(days);
	const time = parsed ? parsed.start : input.sourceLesson.time;
	const dur = parsed
		? scheduleDurationMinutes(parsed) || input.sourceLesson.dur
		: input.sourceLesson.dur;

	const occupied = new Set<string>(input.enrollmentLessonDates);
	occupied.add(input.sourceLesson.date);

	const holidaySet =
		input.holidayDates instanceof Set
			? input.holidayDates
			: new Set(input.holidayDates);

	let maxDate = input.todayISO;
	if (compareISO(input.sourceLesson.date, maxDate) > 0) {
		maxDate = input.sourceLesson.date;
	}
	for (const d of occupied) {
		if (compareISO(d, maxDate) > 0) {
			maxDate = d;
		}
	}

	let cursor = addDaysISO(maxDate, 1);
	for (let step = 0; step < SCAN_CAP_DAYS; step += 1) {
		const weekday = isoToLessonWeekday(cursor);
		const day0 = weekday - 1;
		if (daySet.has(day0) && !holidaySet.has(cursor) && !occupied.has(cursor)) {
			return { date: cursor, day: weekday, time, dur };
		}
		cursor = addDaysISO(cursor, 1);
	}

	return null;
}
