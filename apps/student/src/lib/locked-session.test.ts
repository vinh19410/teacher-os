import type { StudentClassLesson } from "@teacher-os/api/contracts";
import { describe, expect, test } from "vitest";
import { isMilestoneNoticeDue } from "./locked-session";

function lesson(
	date: string,
	overrides: Partial<StudentClassLesson> = {},
): StudentClassLesson {
	return {
		id: `l-${date}`,
		date,
		day: 5,
		time: "19:00",
		dur: 90,
		status: "upcoming",
		topic: "Writing Task 2",
		...overrides,
	};
}

const first = lesson("2026-11-06", { status: "completed" });
const before = lesson("2026-11-13");
const midterm = lesson("2026-11-20", { lessonKind: "midterm" });
const after = lesson("2026-11-27", { locked: true });
const later = lesson("2026-12-04", { locked: true });
const course = [first, before, midterm, after, later];

// Buổi 13/11 kết thúc lúc 20:30 giờ Việt Nam.
const DURING_BEFORE = new Date("2026-11-13T13:29:00Z");
const BEFORE_ENDED = new Date("2026-11-13T13:30:00Z");

const isDue = (
	lessons: StudentClassLesson[],
	now: Date,
	isPaused = false,
): boolean => isMilestoneNoticeDue(lessons, now, isPaused);

describe("isMilestoneNoticeDue", () => {
	test("waits until the session before the midterm is over", () => {
		expect(isDue(course, new Date("2026-11-07T03:00:00Z"))).toBe(false);
		expect(isDue(course, DURING_BEFORE)).toBe(false);
		expect(isDue(course, BEFORE_ENDED)).toBe(true);
	});

	test("stays after the midterm for as long as sessions are locked", () => {
		const now = new Date("2026-11-28T03:00:00Z");
		expect(isDue(course, now)).toBe(true);
		const opened = course.map((l) => ({ ...l, locked: undefined }));
		expect(isDue(opened, now)).toBe(false);
	});

	test.each([
		["cancelled", { status: "cancelled" }],
		["holiday", { status: "holiday" }],
		["moved to a makeup", { status: "absent", attendance: "excused_shift" }],
	] as const)(
		"looks past a %s session to the one before it",
		(_name, skipped) => {
			const lessons = [first, { ...before, ...skipped }, midterm, after];
			expect(isDue(lessons, new Date("2026-11-06T13:29:00Z"))).toBe(false);
			expect(isDue(lessons, new Date("2026-11-06T13:30:00Z"))).toBe(true);
		},
	);

	test("counts a missed session as over", () => {
		const missed = {
			...before,
			status: "absent",
			attendance: "unexcused",
		} as const;
		expect(isDue([first, missed, midterm, after], BEFORE_ENDED)).toBe(true);
	});

	test("shows at once when the student has no session before the midterm", () => {
		const now = new Date("2026-11-01T03:00:00Z");
		expect(isDue([midterm, after], now)).toBe(true);
		expect(isDue([after, later], now)).toBe(true);
	});

	test("does not depend on the order of the list", () => {
		expect(isDue([...course].reverse(), DURING_BEFORE)).toBe(false);
		expect(isDue([...course].reverse(), BEFORE_ENDED)).toBe(true);
	});

	test("keeps its timing when the student's midterm moved to a makeup", () => {
		// Buổi giữa kỳ vắng có lịch bù không còn mang `lessonKind`.
		const shifted = {
			...midterm,
			lessonKind: undefined,
			status: "absent",
			attendance: "excused_shift",
		} as const;
		const lessons = [first, before, shifted, after, later];
		expect(isDue(lessons, DURING_BEFORE)).toBe(false);
		expect(isDue(lessons, BEFORE_ENDED)).toBe(true);
		// Giáo trình có buổi giữa kỳ thứ hai, nằm trong phần đang khóa.
		const second = { ...later, lessonKind: "midterm" };
		expect(isDue([first, before, shifted, after, second], BEFORE_ENDED)).toBe(
			true,
		);
	});

	test("a paused class has not held the session its date has passed", () => {
		const now = new Date("2026-11-28T03:00:00Z");
		expect(isDue(course, now, true)).toBe(false);
		const held = { ...before, status: "completed" };
		expect(isDue([first, held, midterm, after], now, true)).toBe(true);
		// Quên điểm danh buổi trước, nhưng lớp đã học tới buổi giữa kỳ.
		const satMidterm = { ...midterm, status: "completed" };
		expect(isDue([first, before, satMidterm, after], now, true)).toBe(true);
	});

	test("always explains the lock once the next session is a locked one", () => {
		for (const at of ["2026-11-20T13:30:00Z", "2026-11-27T12:30:00Z"]) {
			expect(isDue(course, new Date(at))).toBe(true);
		}
	});
});
