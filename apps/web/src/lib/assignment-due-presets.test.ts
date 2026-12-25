import { describe, expect, test } from "vitest";
import {
	defaultDueChoice,
	defaultDueForSession,
	dueChoiceForPreset,
	nextSessionDue,
} from "./assignment-due-presets";

const mondayEvening = {
	days: [0],
	start: "19:00",
	end: "20:30",
};

describe("assignment due presets (#983)", () => {
	test("default due is the end of today, not a week out", () => {
		expect(defaultDueChoice("2026-11-28")).toEqual({
			date: "2026-11-28",
			time: "23:59",
		});
		expect(dueChoiceForPreset("tomorrow", "2026-11-28")).toEqual({
			date: "2026-11-29",
			time: "21:00",
		});
		expect(dueChoiceForPreset("week", "2026-11-28")).toEqual({
			date: "2026-12-05",
			time: "21:00",
		});
	});

	test("default due for a session is the end of the following day", () => {
		expect(defaultDueForSession("2026-12-31", "2026-12-25")).toEqual({
			date: "2027-01-01",
			time: "23:59",
			preset: null,
		});
		expect(defaultDueForSession("2026-12-25", "2026-12-25").date).toBe(
			"2026-12-26",
		);
	});

	test("default due falls back to today without a session or for a past one", () => {
		const today = { date: "2026-12-25", time: "23:59", preset: "today" };
		for (const session of ["", "2026-12-24", "2026-12-10"]) {
			expect(defaultDueForSession(session, "2026-12-25")).toEqual(today);
		}
	});

	test("cuối buổi is the next session end still in the future", () => {
		// 2026-11-28 is Saturday. Next Monday session ends 20:30.
		const saturdayMorning = Date.parse("2026-11-28T03:00:00+07:00");
		expect(
			nextSessionDue([mondayEvening], "2026-11-28", saturdayMorning),
		).toEqual({ date: "2026-11-30", time: "20:30" });
	});

	test("cuối buổi skips a session that already ended today", () => {
		const mondayNight = Date.parse("2026-11-30T21:00:00+07:00");
		expect(nextSessionDue([mondayEvening], "2026-11-30", mondayNight)).toEqual({
			date: "2026-12-07",
			time: "20:30",
		});
	});

	test("cuối buổi is unavailable without a structured schedule", () => {
		expect(
			nextSessionDue([], "2026-11-28", Date.parse("2026-11-28T03:00:00+07:00")),
		).toBeNull();
	});
});
