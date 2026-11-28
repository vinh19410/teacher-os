import { describe, expect, test } from "vitest";
import {
	defaultDueChoice,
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
