import { describe, expect, test } from "vitest";
import {
	buildPlanDigest,
	computeCurriculumSessionSyncHash,
	computeSessionSyncDrift,
	hasPreservedRecording,
	isNonTeachingBucket,
	type PlanCurriculumSessionSyncInput,
	planCurriculumSessionSync,
	type SyncHashPayloadInput,
} from "./curriculum-session-sync";
import { vietnamDateTimeMs, vietnamSessionEndMs } from "./vietnam-date";

const SCHEDULE_TUE_THU = JSON.stringify({
	days: [1, 3],
	start: "19:00",
	end: "20:30",
});

function targetLessons(count: number, prefix = "tl") {
	return Array.from({ length: count }, (_, i) => ({
		id: `${prefix}-${i + 1}`,
		title: `Bài ${i + 1}`,
		currentStatus: "upcoming" as const,
	}));
}

function baseInput(
	overrides: Partial<PlanCurriculumSessionSyncInput> = {},
): PlanCurriculumSessionSyncInput {
	return {
		classId: "cl-demo-1",
		schedule: SCHEDULE_TUE_THU,
		startDate: "2027-01-05",
		currentSessionsTotal: 4,
		targetLessons: targetLessons(4),
		activeEnrollments: [
			{
				id: "enr-a",
				studentId: "stu-a",
				currentPackageTotal: 4,
				hasLessons: true,
			},
		],
		activeLessons: [
			{
				id: "l-1",
				enrollmentId: "enr-a",
				date: "2027-01-05",
				day: 2,
				time: "19:00",
				dur: 90,
				status: "upcoming",
				attendance: null,
				attendanceNote: null,
				topic: "",
			},
			{
				id: "l-2",
				enrollmentId: "enr-a",
				date: "2027-01-07",
				day: 4,
				time: "19:00",
				dur: 90,
				status: "upcoming",
				attendance: null,
				attendanceNote: null,
				topic: "",
			},
			{
				id: "l-3",
				enrollmentId: "enr-a",
				date: "2027-01-12",
				day: 2,
				time: "19:00",
				dur: 90,
				status: "upcoming",
				attendance: null,
				attendanceNote: null,
				topic: "",
			},
			{
				id: "l-4",
				enrollmentId: "enr-a",
				date: "2027-01-14",
				day: 4,
				time: "19:00",
				dur: 90,
				status: "upcoming",
				attendance: null,
				attendanceNote: null,
				topic: "",
			},
		],
		allOccupiedDates: [],
		holidays: [],
		holidayShifts: [],
		holidayCancels: [],
		absenceShifts: [],
		meetings: [],
		materialCountsByDate: new Map(),
		assignmentCountsByDate: new Map(),
		markPastCompleted: true,
		nowMs: vietnamDateTimeMs("2027-01-08", "10:00"),
		todayVN: "2027-01-08",
		...overrides,
	};
}

describe("curriculum-session-sync helpers", () => {
	test("isNonTeachingBucket handles holiday, excused_shift, mixed, and empty", () => {
		expect(isNonTeachingBucket([])).toBe(false);
		expect(isNonTeachingBucket([{ status: "holiday", attendance: null }])).toBe(
			true,
		);
		expect(
			isNonTeachingBucket([
				{ status: "holiday", attendance: null },
				{ status: "absent", attendance: "excused_shift" },
			]),
		).toBe(true);
		expect(
			isNonTeachingBucket([
				{ status: "completed", attendance: "present" },
				{ status: "absent", attendance: "excused_shift" },
			]),
		).toBe(false);
		expect(
			isNonTeachingBucket([{ status: "absent", attendance: "excused" }]),
		).toBe(false);
	});

	test("hasPreservedRecording matches R2, external URL, and expired", () => {
		expect(
			hasPreservedRecording({
				recordingUrl: "",
				recordingStorageKey: null,
				recordingStatus: "none",
			}),
		).toBe(false);
		expect(
			hasPreservedRecording({
				recordingUrl: "",
				recordingStorageKey: "org/cl/rec.mp4",
				recordingStatus: "ready",
			}),
		).toBe(true);
		expect(
			hasPreservedRecording({
				recordingUrl: "https://example.com/rec",
				recordingStorageKey: null,
				recordingStatus: "ready",
			}),
		).toBe(true);
		expect(
			hasPreservedRecording({
				recordingUrl: "",
				recordingStorageKey: null,
				recordingStatus: "expired",
			}),
		).toBe(true);
	});
});

describe("planCurriculumSessionSync — cutoff, mixed bucket & markPastCompleted", () => {
	test("handles exact endMs === nowMs, in-progress, midnight wrap, and invalid time fail-closed", () => {
		const res = planCurriculumSessionSync(
			baseInput({
				nowMs: vietnamSessionEndMs("2027-01-05", "19:00", 90) as number,
				todayVN: "2027-01-05",
				activeLessons: [
					{
						id: "l-end",
						enrollmentId: "enr-a",
						date: "2027-01-05",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-mid-wrap",
						enrollmentId: "enr-a",
						date: "2027-01-04",
						day: 1,
						time: "23:30",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-live",
						enrollmentId: "enr-a",
						date: "2027-01-05",
						day: 2,
						time: "19:30",
						dur: 120,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-bad-time",
						enrollmentId: "enr-a",
						date: "2027-01-12",
						day: 2,
						time: "25:99",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
				],
				targetLessons: targetLessons(3),
				currentSessionsTotal: 3,
			}),
		);
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.plan.pastUpcomingSessions.map((s) => s.date)).toEqual([
			"2027-01-04",
		]);
		expect(res.plan.protectedSessions).toEqual([
			{ date: "2027-01-04", reason: "past-ended" },
			{ date: "2027-01-05", reason: "in-progress" },
			{ date: "2027-01-12", reason: "invalid-time" },
		]);
		expect(res.plan.pastCompletions.map((p) => p.date)).toEqual(["2027-01-04"]);
	});

	test("midnight wrap ending after now is in-progress and not marked completed", () => {
		const res = planCurriculumSessionSync(
			baseInput({
				nowMs: vietnamDateTimeMs("2027-01-06", "00:30"),
				todayVN: "2027-01-06",
				targetLessons: targetLessons(1),
				currentSessionsTotal: 1,
				activeLessons: [
					{
						id: "l-wrap",
						enrollmentId: "enr-a",
						date: "2027-01-05",
						day: 2,
						time: "23:30",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
				],
			}),
		);
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.plan.pastCompletions).toEqual([]);
		expect(res.plan.protectedSessions).toEqual([
			{ date: "2027-01-05", reason: "in-progress" },
		]);
		expect(res.plan.syllabusLessonStatuses.map((s) => s.nextStatus)).toEqual([
			"upcoming",
		]);
	});

	test("mixed bucket marks only unmarked active upcoming student and sets completedAtMs = endMs", () => {
		const res = planCurriculumSessionSync(
			baseInput({
				activeEnrollments: [
					{
						id: "enr-a",
						studentId: "stu-a",
						currentPackageTotal: 2,
						hasLessons: true,
					},
					{
						id: "enr-b",
						studentId: "stu-b",
						currentPackageTotal: 2,
						hasLessons: true,
					},
				],
				targetLessons: targetLessons(2).map((l, i) => ({
					...l,
					currentStatus: i === 0 ? "current" : "upcoming",
				})),
				currentSessionsTotal: 2,
				activeLessons: [
					{
						id: "l-a1",
						enrollmentId: "enr-a",
						date: "2027-01-05",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "absent",
						attendance: "excused",
						attendanceNote: "Ốm",
						topic: "",
					},
					{
						id: "l-b1",
						enrollmentId: "enr-b",
						date: "2027-01-05",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-a2",
						enrollmentId: "enr-a",
						date: "2027-01-07",
						day: 4,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-b2",
						enrollmentId: "enr-b",
						date: "2027-01-07",
						day: 4,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
				],
			}),
		);
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.plan.pastCompletions).toEqual([
			{
				date: "2027-01-05",
				completedAtMs: vietnamSessionEndMs("2027-01-05", "19:00", 90),
				lessonIds: ["l-b1"],
			},
			{
				date: "2027-01-07",
				completedAtMs: vietnamSessionEndMs("2027-01-07", "19:00", 90),
				lessonIds: ["l-a2", "l-b2"],
			},
		]);
		expect(res.plan.syllabusLessonStatuses.map((s) => s.nextStatus)).toEqual([
			"done",
			"done",
		]);
	});

	test("markPastCompleted=false protects past-ended sessions and marks syllabus upcoming", () => {
		const res = planCurriculumSessionSync(
			baseInput({
				markPastCompleted: false,
				targetLessons: targetLessons(1),
			}),
		);
		expect(res.ok).toBe(false);
		if (res.ok) return;
		expect(res.reason).toBe("target-below-protected");
		expect(res.protectedCount).toBe(2);
		expect(res.settledCount).toBe(0);
		expect(res.pastUnmarkedCount).toBe(2);

		const okRes = planCurriculumSessionSync(
			baseInput({
				markPastCompleted: false,
				targetLessons: targetLessons(3),
			}),
		);
		expect(okRes.ok).toBe(true);
		if (!okRes.ok) return;
		expect(okRes.plan.pastCompletions).toEqual([]);
		expect(
			okRes.plan.pastUpcomingSessions.every((s) => !s.willMarkCompleted),
		).toBe(true);
		expect(okRes.plan.syllabusLessonStatuses.map((s) => s.nextStatus)).toEqual([
			"upcoming",
			"upcoming",
			"upcoming",
		]);
	});
});

describe("planCurriculumSessionSync — shrink, guardrails, holiday cleanup & recordings", () => {
	test("shrink trims from end, cleans chained trailing holiday shifts, keeps mid-course holiday, preserves recordings", () => {
		const res = planCurriculumSessionSync(
			baseInput({
				currentSessionsTotal: 4,
				targetLessons: targetLessons(2),
				activeEnrollments: [
					{
						id: "enr-a",
						studentId: "stu-a",
						currentPackageTotal: 4,
						hasLessons: true,
					},
				],
				activeLessons: [
					{
						id: "l-1",
						enrollmentId: "enr-a",
						date: "2027-01-05",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "completed",
						attendance: "present",
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-h-mid",
						enrollmentId: "enr-a",
						date: "2027-01-07",
						day: 4,
						time: "19:00",
						dur: 90,
						status: "holiday",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-2",
						enrollmentId: "enr-a",
						date: "2027-01-12",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-h-tail-1",
						enrollmentId: "enr-a",
						date: "2027-01-14",
						day: 4,
						time: "19:00",
						dur: 90,
						status: "holiday",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-h-tail-2",
						enrollmentId: "enr-a",
						date: "2027-01-19",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "holiday",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-3",
						enrollmentId: "enr-a",
						date: "2027-01-21",
						day: 4,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-4",
						enrollmentId: "enr-a",
						date: "2027-01-26",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
				],
				holidayShifts: [
					{
						id: "sh-mid",
						holidayId: "hol-1",
						originalDate: "2027-01-07",
						makeupDate: "2027-01-12",
					},
					{
						id: "sh-tail-1",
						holidayId: "hol-2",
						originalDate: "2027-01-14",
						makeupDate: "2027-01-19",
					},
					{
						id: "sh-tail-2",
						holidayId: "hol-2",
						originalDate: "2027-01-19",
						makeupDate: "2027-01-26",
					},
				],
				meetings: [
					{
						id: "m-r2",
						date: "2027-01-21",
						joinUrl: "https://zoom.us/j/1",
						zoomMeetingId: "z-1",
						zoomAccountId: "acc-1",
						recordingUrl: "",
						recordingStorageKey: "org/cl/rec.mp4",
						recordingStatus: "ready",
					},
					{
						id: "m-pending",
						date: "2027-01-26",
						joinUrl: "https://zoom.us/j/2",
						zoomMeetingId: "z-2",
						zoomAccountId: "acc-1",
						recordingUrl: "",
						recordingStorageKey: null,
						recordingStatus: "pending",
					},
					{
						id: "m-plain",
						date: "2027-01-19",
						joinUrl: "https://zoom.us/j/3",
						zoomMeetingId: "z-3",
						zoomAccountId: "acc-1",
						recordingUrl: "",
						recordingStorageKey: null,
						recordingStatus: "none",
					},
				],
			}),
		);
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.plan.trimmedTeachingDates).toEqual(["2027-01-21", "2027-01-26"]);
		expect(res.plan.trimmedTrailingHolidayDates).toEqual([
			"2027-01-14",
			"2027-01-19",
		]);
		expect(res.plan.deletedHolidayShiftIds).toEqual(["sh-tail-1", "sh-tail-2"]);
		expect(res.plan.preservedRecordingDates).toEqual(["2027-01-21"]);
		expect(res.plan.meetingDatesToClearJoin).toEqual(["2027-01-21"]);
		expect(res.plan.meetingDatesToDelete).toEqual(["2027-01-19", "2027-01-26"]);
		expect(res.plan.zoomDeletedMeetings.map((z) => z.zoomMeetingId)).toEqual([
			"z-3",
			"z-1",
		]);
		expect(res.plan.packageImpact.items).toEqual([
			{ enrollmentId: "enr-a", beforeTotal: 4, afterTotal: 2 },
		]);
	});

	test("future holiday_session_cancel is trimmable while manual cancel is protected", () => {
		const res = planCurriculumSessionSync(
			baseInput({
				targetLessons: targetLessons(3),
				activeLessons: [
					{
						id: "l-1",
						enrollmentId: "enr-a",
						date: "2027-01-12",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "cancelled",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-2",
						enrollmentId: "enr-a",
						date: "2027-01-14",
						day: 4,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-3",
						enrollmentId: "enr-a",
						date: "2027-01-19",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-4",
						enrollmentId: "enr-a",
						date: "2027-01-21",
						day: 4,
						time: "19:00",
						dur: 90,
						status: "cancelled",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
				],
				holidayCancels: [
					{ id: "hc-4", holidayId: "hol-1", date: "2027-01-21" },
				],
			}),
		);
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.plan.protectedSessions).toEqual([
			{ date: "2027-01-12", reason: "cancelled-manual" },
		]);
		expect(res.plan.trimmedTeachingDates).toEqual(["2027-01-21"]);
		expect(res.plan.deletedHolidayCancelIds).toEqual(["hc-4"]);
	});

	test("enforces absence-shift, assignment, and material guardrails in order", () => {
		const withAbsence = planCurriculumSessionSync(
			baseInput({
				targetLessons: targetLessons(3),
				absenceShifts: [
					{
						id: "as-1",
						enrollmentId: "enr-a",
						sourceLessonId: "l-4",
						makeupLessonId: "l-m",
						originalDate: "2027-01-14",
						makeupDate: "2027-01-21",
					},
				],
				assignmentCountsByDate: new Map([["2027-01-14", 1]]),
				materialCountsByDate: new Map([["2027-01-14", 1]]),
			}),
		);
		expect(withAbsence).toMatchObject({
			ok: false,
			reason: "trim-has-absence-shift",
			blockingDates: ["2027-01-14"],
		});

		const withAssignment = planCurriculumSessionSync(
			baseInput({
				targetLessons: targetLessons(3),
				assignmentCountsByDate: new Map([["2027-01-14", 2]]),
				materialCountsByDate: new Map([["2027-01-14", 1]]),
			}),
		);
		expect(withAssignment).toMatchObject({
			ok: false,
			reason: "trim-has-assignments",
			blockingDates: ["2027-01-14"],
		});

		const withMaterial = planCurriculumSessionSync(
			baseInput({
				targetLessons: targetLessons(3),
				materialCountsByDate: new Map([["2027-01-14", 1]]),
			}),
		);
		expect(withMaterial).toMatchObject({
			ok: false,
			reason: "trim-has-materials",
			blockingDates: ["2027-01-14"],
		});
	});

	test("group personal makeup does not consume a teaching slot", () => {
		const res = planCurriculumSessionSync(
			baseInput({
				targetLessons: targetLessons(2),
				currentSessionsTotal: 2,
				activeEnrollments: [
					{
						id: "enr-a",
						studentId: "stu-a",
						currentPackageTotal: 2,
						hasLessons: true,
					},
					{
						id: "enr-b",
						studentId: "stu-b",
						currentPackageTotal: 2,
						hasLessons: true,
					},
				],
				activeLessons: [
					{
						id: "l-a1",
						enrollmentId: "enr-a",
						date: "2027-01-05",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "absent",
						attendance: "excused_shift",
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-b1",
						enrollmentId: "enr-b",
						date: "2027-01-05",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "completed",
						attendance: "present",
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-a2",
						enrollmentId: "enr-a",
						date: "2027-01-12",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-b2",
						enrollmentId: "enr-b",
						date: "2027-01-12",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "l-a-mk",
						enrollmentId: "enr-a",
						date: "2027-01-14",
						day: 4,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
				],
				absenceShifts: [
					{
						id: "as-1",
						enrollmentId: "enr-a",
						sourceLessonId: "l-a1",
						makeupLessonId: "l-a-mk",
						originalDate: "2027-01-05",
						makeupDate: "2027-01-14",
					},
				],
			}),
		);
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.plan.currentTeachingCount).toBe(2);
		expect(res.plan.direction).toBe("same");
		expect(res.plan.packageImpact.items).toEqual([
			{ enrollmentId: "enr-a", beforeTotal: 2, afterTotal: 2 },
			{ enrollmentId: "enr-b", beforeTotal: 2, afterTotal: 2 },
		]);
	});
});

describe("planCurriculumSessionSync — grow, holidays, zero-lesson, drift & hash", () => {
	test("grow starts after max(maxOccupiedDate, todayVN), applies shift & cancel holidays, reuses joinUrl", () => {
		const res = planCurriculumSessionSync(
			baseInput({
				targetLessons: targetLessons(6),
				holidays: [
					{
						id: "hol-shift",
						name: "Nghỉ dời",
						fromDate: "2027-01-19",
						toDate: "2027-01-19",
						mode: "shift",
					},
					{
						id: "hol-cancel",
						name: "Nghỉ hủy",
						fromDate: "2027-01-21",
						toDate: "2027-01-21",
						mode: "cancel",
					},
				],
				meetings: [
					{
						id: "m-reuse",
						date: "2027-01-26",
						joinUrl: "https://zoom.us/j/reuse",
						zoomMeetingId: null,
						zoomAccountId: null,
						recordingUrl: "",
						recordingStorageKey: null,
						recordingStatus: "none",
					},
				],
			}),
		);
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.plan.addedSlots).toEqual([
			{
				date: "2027-01-19",
				day: 2,
				time: "19:00",
				dur: 90,
				status: "holiday",
				joinUrl: "",
			},
			{
				date: "2027-01-21",
				day: 4,
				time: "19:00",
				dur: 90,
				status: "cancelled",
				joinUrl: "",
			},
			{
				date: "2027-01-26",
				day: 2,
				time: "19:00",
				dur: 90,
				status: "upcoming",
				joinUrl: "https://zoom.us/j/reuse",
			},
		]);
		expect(res.plan.newHolidayShifts).toEqual([
			{
				holidayId: "hol-shift",
				originalDate: "2027-01-19",
				makeupDate: "2027-01-26",
			},
		]);
		expect(res.plan.newHolidayCancels).toEqual([
			{ holidayId: "hol-cancel", date: "2027-01-21" },
		]);
	});

	test("grow fails cleanly with holiday-scan-cap when schedule is covered", () => {
		const res = planCurriculumSessionSync(
			baseInput({
				targetLessons: targetLessons(5),
				holidays: [
					{
						id: "hol-all",
						name: "Nghỉ dài",
						fromDate: "2027-01-01",
						toDate: "2029-12-31",
						mode: "shift",
					},
				],
			}),
		);
		expect(res).toEqual({ ok: false, reason: "holiday-scan-cap" });
	});

	test("zero-lesson class preserves syllabus_lesson.status and sets isZeroLessonClass", () => {
		const res = planCurriculumSessionSync(
			baseInput({
				currentSessionsTotal: 3,
				activeLessons: [],
				activeEnrollments: [],
				targetLessons: [
					{ id: "tl-1", title: "Bài 1", currentStatus: "done" },
					{ id: "tl-2", title: "Bài 2", currentStatus: "upcoming" },
				],
			}),
		);
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.plan.isZeroLessonClass).toBe(true);
		expect(res.plan.direction).toBe("shrink");
		expect(res.plan.syllabusLessonStatuses.every((s) => !s.changed)).toBe(true);
		expect(res.plan.surplusProjectedDates).toEqual(["2027-01-12"]);
		expect(res.plan.isNoOp).toBe(false);
	});

	test("rejects empty, >52, and legacy-undated inputs", () => {
		expect(planCurriculumSessionSync(baseInput({ targetLessons: [] }))).toEqual(
			{ ok: false, reason: "empty-template" },
		);
		expect(
			planCurriculumSessionSync(
				baseInput({ targetLessons: targetLessons(53) }),
			),
		).toEqual({ ok: false, reason: "too-many-lessons" });
		expect(
			planCurriculumSessionSync(
				baseInput({
					activeLessons: [
						{
							id: "l-null",
							enrollmentId: "enr-a",
							date: null,
							day: 2,
							time: "19:00",
							dur: 90,
							status: "upcoming",
							attendance: null,
							attendanceNote: null,
							topic: "",
						},
					],
				}),
			),
		).toEqual({ ok: false, reason: "legacy-undated" });
	});

	test("syncHash is deterministic and changes when recordingStatus or plan changes", async () => {
		const planned = planCurriculumSessionSync(baseInput());
		expect(planned.ok).toBe(true);
		if (!planned.ok) return;
		const hashInput: SyncHashPayloadInput = {
			classId: "cl-demo-1",
			classStatus: "active",
			schedulingMode: "auto",
			schedule: SCHEDULE_TUE_THU,
			startDate: "2027-01-05",
			sessionsTotal: 4,
			source: "class-copy",
			targetSyllabusId: "sy-1",
			targetSyllabusDigest: "abc",
			copySyllabusId: "sy-1",
			copyLessonStatusesDigest: "def",
			markPastCompleted: true,
			manualSessionCount: 0,
			activeEnrollmentFingerprints: ["enr-a:4"],
			activeLessonFingerprints: ["l-1"],
			holidayFingerprints: [],
			holidayShiftFingerprints: [],
			holidayCancelFingerprints: [],
			absenceShiftFingerprints: [],
			meetingFingerprints: ["m-1:2027-01-14:::none:"],
			materialDateFingerprints: [],
			assignmentDateFingerprints: [],
			planDigest: buildPlanDigest(planned.plan),
		};
		const h1 = await computeCurriculumSessionSyncHash(hashInput);
		const h2 = await computeCurriculumSessionSyncHash(hashInput);
		const h3 = await computeCurriculumSessionSyncHash({
			...hashInput,
			meetingFingerprints: ["m-1:2027-01-14::org/r2.mp4:ready:1790000000000"],
		});
		expect(h1).toMatch(/^[a-f0-9]{64}$/);
		expect(h1).toBe(h2);
		expect(h3).not.toBe(h1);
	});

	test("computeSessionSyncDrift suppresses false drift on zero-lesson done status", () => {
		const noDrift = computeSessionSyncDrift({
			schedulingMode: "auto",
			schedule: SCHEDULE_TUE_THU,
			startDate: "2027-01-05",
			sessionsTotal: 2,
			lessons: [],
			classSessionsCount: 0,
			curriculumLessons: [{ status: "done" }, { status: "upcoming" }],
			nowMs: vietnamDateTimeMs("2027-01-10", "10:00"),
			todayVN: "2027-01-10",
		});
		expect(noDrift.hasSessionDrift).toBe(false);
		expect(noDrift.lessonStatusMismatch).toBe(false);
		expect(noDrift.pastUpcomingCount).toBe(0);

		const withDrift = computeSessionSyncDrift({
			schedulingMode: "auto",
			schedule: SCHEDULE_TUE_THU,
			startDate: "2027-01-05",
			sessionsTotal: 2,
			lessons: [
				{
					id: "l-1",
					date: "2027-01-05",
					time: "19:00",
					dur: 90,
					status: "upcoming",
					attendance: null,
					attendanceNote: null,
				},
				{
					id: "l-2",
					date: "2027-01-07",
					time: "19:00",
					dur: 90,
					status: "upcoming",
					attendance: null,
					attendanceNote: null,
				},
			],
			classSessionsCount: 0,
			curriculumLessons: [{ status: "current" }, { status: "upcoming" }],
			nowMs: vietnamDateTimeMs("2027-01-10", "10:00"),
			todayVN: "2027-01-10",
		});
		expect(withDrift.hasSessionDrift).toBe(true);
		expect(withDrift.pastUpcomingCount).toBe(2);
		expect(withDrift.lessonStatusMismatch).toBe(true);
	});

	test("P0-2: handles scattered multi-student absence shifts via bipartite matching without inflating teaching count", () => {
		const activeEnrollments = [
			{
				id: "enr-a",
				studentId: "stu-a",
				currentPackageTotal: 3,
				hasLessons: true,
			},
			{
				id: "enr-b",
				studentId: "stu-b",
				currentPackageTotal: 3,
				hasLessons: true,
			},
		];
		const activeLessons = [
			{
				id: "l-a1",
				enrollmentId: "enr-a",
				date: "2027-01-05",
				day: 2,
				time: "19:00",
				dur: 90,
				status: "absent",
				attendance: "excused_shift",
				attendanceNote: null,
				topic: "",
			},
			{
				id: "l-b1",
				enrollmentId: "enr-b",
				date: "2027-01-05",
				day: 2,
				time: "19:00",
				dur: 90,
				status: "completed",
				attendance: "present",
				attendanceNote: null,
				topic: "",
			},
			{
				id: "l-a2",
				enrollmentId: "enr-a",
				date: "2027-01-07",
				day: 4,
				time: "19:00",
				dur: 90,
				status: "absent",
				attendance: "excused_shift",
				attendanceNote: null,
				topic: "",
			},
			{
				id: "l-b2",
				enrollmentId: "enr-b",
				date: "2027-01-07",
				day: 4,
				time: "19:00",
				dur: 90,
				status: "absent",
				attendance: "excused_shift",
				attendanceNote: null,
				topic: "",
			},
			{
				id: "l-a3",
				enrollmentId: "enr-a",
				date: "2027-01-12",
				day: 2,
				time: "19:00",
				dur: 90,
				status: "upcoming",
				attendance: null,
				attendanceNote: null,
				topic: "",
			},
			{
				id: "l-b3",
				enrollmentId: "enr-b",
				date: "2027-01-12",
				day: 2,
				time: "19:00",
				dur: 90,
				status: "upcoming",
				attendance: null,
				attendanceNote: null,
				topic: "",
			},
			{
				id: "l-a-mk1",
				enrollmentId: "enr-a",
				date: "2027-01-14",
				day: 4,
				time: "19:00",
				dur: 90,
				status: "upcoming",
				attendance: null,
				attendanceNote: null,
				topic: "",
			},
			{
				id: "l-b-mk2",
				enrollmentId: "enr-b",
				date: "2027-01-14",
				day: 4,
				time: "19:00",
				dur: 90,
				status: "upcoming",
				attendance: null,
				attendanceNote: null,
				topic: "",
			},
			{
				id: "l-a-mk2",
				enrollmentId: "enr-a",
				date: "2027-01-19",
				day: 2,
				time: "19:00",
				dur: 90,
				status: "upcoming",
				attendance: null,
				attendanceNote: null,
				topic: "",
			},
		];
		const absenceShifts = [
			{
				id: "as-1",
				enrollmentId: "enr-a",
				sourceLessonId: "l-a1",
				makeupLessonId: "l-a-mk1",
				originalDate: "2027-01-05",
				makeupDate: "2027-01-14",
			},
			{
				id: "as-2",
				enrollmentId: "enr-b",
				sourceLessonId: "l-b2",
				makeupLessonId: "l-b-mk2",
				originalDate: "2027-01-07",
				makeupDate: "2027-01-14",
			},
			{
				id: "as-3",
				enrollmentId: "enr-a",
				sourceLessonId: "l-a2",
				makeupLessonId: "l-a-mk2",
				originalDate: "2027-01-07",
				makeupDate: "2027-01-19",
			},
		];

		const growRes = planCurriculumSessionSync(
			baseInput({
				currentSessionsTotal: 3,
				targetLessons: targetLessons(5),
				activeEnrollments,
				activeLessons,
				absenceShifts,
			}),
		);
		expect(growRes.ok).toBe(true);
		if (!growRes.ok) return;
		expect(growRes.plan.currentTeachingCount).toBe(3);
		expect(growRes.plan.direction).toBe("grow");
		expect(growRes.plan.addedSlots).toHaveLength(2);
		expect(growRes.plan.packageImpact.items).toEqual([
			{ enrollmentId: "enr-a", beforeTotal: 3, afterTotal: 5 },
			{ enrollmentId: "enr-b", beforeTotal: 3, afterTotal: 5 },
		]);

		const sameRes = planCurriculumSessionSync(
			baseInput({
				currentSessionsTotal: 3,
				targetLessons: targetLessons(3).map((l, i) => ({
					...l,
					currentStatus: i === 0 ? "done" : "upcoming",
				})),
				activeEnrollments,
				activeLessons,
				absenceShifts,
			}),
		);
		expect(sameRes.ok).toBe(true);
		if (!sameRes.ok) return;
		expect(sameRes.plan.currentTeachingCount).toBe(3);
		expect(sameRes.plan.direction).toBe("same");
		expect(sameRes.plan.trimmedTeachingDates).toEqual([]);
		expect(sameRes.plan.isNoOp).toBe(true);

		const drift = computeSessionSyncDrift({
			schedulingMode: "auto",
			schedule: SCHEDULE_TUE_THU,
			startDate: "2027-01-05",
			sessionsTotal: 3,
			lessons: activeLessons,
			classSessionsCount: 0,
			curriculumLessons: [
				{ status: "done" },
				{ status: "upcoming" },
				{ status: "upcoming" },
			],
			absenceShifts,
			nowMs: vietnamDateTimeMs("2027-01-08", "10:00"),
			todayVN: "2027-01-08",
		});
		expect(drift.currentTeachingCount).toBe(3);
		expect(drift.countMismatch).toBe(false);
		expect(drift.hasSessionDrift).toBe(false);

		// Crossed 2-non-teaching-date matching: D1 & D2 both non-teaching; D4 has [orig=D1, orig=D2], D5 has [orig=D1], D3 regular.
		const crossedRes = planCurriculumSessionSync(
			baseInput({
				currentSessionsTotal: 3,
				targetLessons: targetLessons(3),
				activeEnrollments,
				activeLessons: [
					{
						id: "c-a1",
						enrollmentId: "enr-a",
						date: "2027-01-05",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "absent",
						attendance: "excused_shift",
						attendanceNote: null,
						topic: "",
					},
					{
						id: "c-b1",
						enrollmentId: "enr-b",
						date: "2027-01-05",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "absent",
						attendance: "excused_shift",
						attendanceNote: null,
						topic: "",
					},
					{
						id: "c-a2",
						enrollmentId: "enr-a",
						date: "2027-01-07",
						day: 4,
						time: "19:00",
						dur: 90,
						status: "absent",
						attendance: "excused_shift",
						attendanceNote: null,
						topic: "",
					},
					{
						id: "c-b2",
						enrollmentId: "enr-b",
						date: "2027-01-07",
						day: 4,
						time: "19:00",
						dur: 90,
						status: "absent",
						attendance: "excused_shift",
						attendanceNote: null,
						topic: "",
					},
					{
						id: "c-a3",
						enrollmentId: "enr-a",
						date: "2027-01-12",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "c-b3",
						enrollmentId: "enr-b",
						date: "2027-01-12",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "c-a-mk1",
						enrollmentId: "enr-a",
						date: "2027-01-14",
						day: 4,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "c-b-mk2",
						enrollmentId: "enr-b",
						date: "2027-01-14",
						day: 4,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
					{
						id: "c-b-mk1",
						enrollmentId: "enr-b",
						date: "2027-01-19",
						day: 2,
						time: "19:00",
						dur: 90,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
					},
				],
				absenceShifts: [
					{
						id: "cas-1",
						enrollmentId: "enr-a",
						sourceLessonId: "c-a1",
						makeupLessonId: "c-a-mk1",
						originalDate: "2027-01-05",
						makeupDate: "2027-01-14",
					},
					{
						id: "cas-2",
						enrollmentId: "enr-b",
						sourceLessonId: "c-b2",
						makeupLessonId: "c-b-mk2",
						originalDate: "2027-01-07",
						makeupDate: "2027-01-14",
					},
					{
						id: "cas-3",
						enrollmentId: "enr-b",
						sourceLessonId: "c-b1",
						makeupLessonId: "c-b-mk1",
						originalDate: "2027-01-05",
						makeupDate: "2027-01-19",
					},
				],
			}),
		);
		expect(crossedRes.ok).toBe(true);
		if (!crossedRes.ok) return;
		expect(crossedRes.plan.currentTeachingCount).toBe(3);
		expect(crossedRes.plan.direction).toBe("same");
	});

	test("P2-4: zero-lesson class preserves current syllabus lesson status", () => {
		const res = planCurriculumSessionSync(
			baseInput({
				currentSessionsTotal: 2,
				activeLessons: [],
				activeEnrollments: [],
				targetLessons: [
					{ id: "tl-1", title: "Bài 1", currentStatus: "done" },
					{ id: "tl-2", title: "Bài 2", currentStatus: "current" },
					{ id: "tl-3", title: "Bài 3", currentStatus: "upcoming" },
				],
			}),
		);
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.plan.isZeroLessonClass).toBe(true);
		expect(res.plan.syllabusLessonStatuses.map((s) => s.nextStatus)).toEqual([
			"done",
			"current",
			"upcoming",
		]);
		expect(res.plan.syllabusLessonStatuses.every((s) => !s.changed)).toBe(true);
	});

	test("P2-7: past-ended group personal makeup participates in pastCompletions and drift without consuming teaching slot", () => {
		const activeEnrollments = [
			{
				id: "enr-a",
				studentId: "stu-a",
				currentPackageTotal: 2,
				hasLessons: true,
			},
			{
				id: "enr-b",
				studentId: "stu-b",
				currentPackageTotal: 2,
				hasLessons: true,
			},
		];
		const activeLessons = [
			{
				id: "p-a1",
				enrollmentId: "enr-a",
				date: "2027-01-05",
				day: 2,
				time: "19:00",
				dur: 90,
				status: "absent",
				attendance: "excused_shift",
				attendanceNote: null,
				topic: "",
			},
			{
				id: "p-b1",
				enrollmentId: "enr-b",
				date: "2027-01-05",
				day: 2,
				time: "19:00",
				dur: 90,
				status: "completed",
				attendance: "present",
				attendanceNote: null,
				topic: "",
			},
			{
				id: "p-a-mk",
				enrollmentId: "enr-a",
				date: "2027-01-07",
				day: 4,
				time: "19:00",
				dur: 90,
				status: "upcoming",
				attendance: null,
				attendanceNote: null,
				topic: "",
			},
			{
				id: "p-a2",
				enrollmentId: "enr-a",
				date: "2027-01-12",
				day: 2,
				time: "19:00",
				dur: 90,
				status: "upcoming",
				attendance: null,
				attendanceNote: null,
				topic: "",
			},
			{
				id: "p-b2",
				enrollmentId: "enr-b",
				date: "2027-01-12",
				day: 2,
				time: "19:00",
				dur: 90,
				status: "upcoming",
				attendance: null,
				attendanceNote: null,
				topic: "",
			},
		];
		const absenceShifts = [
			{
				id: "pas-1",
				enrollmentId: "enr-a",
				sourceLessonId: "p-a1",
				makeupLessonId: "p-a-mk",
				originalDate: "2027-01-05",
				makeupDate: "2027-01-07",
			},
		];

		const resOn = planCurriculumSessionSync(
			baseInput({
				currentSessionsTotal: 2,
				targetLessons: targetLessons(2).map((l, i) => ({
					...l,
					currentStatus: i === 0 ? "done" : "upcoming",
				})),
				activeEnrollments,
				activeLessons,
				absenceShifts,
				markPastCompleted: true,
			}),
		);
		expect(resOn.ok).toBe(true);
		if (!resOn.ok) return;
		expect(resOn.plan.currentTeachingCount).toBe(2);
		expect(resOn.plan.pastUpcomingSessions).toEqual([
			{
				date: "2027-01-07",
				time: "19:00",
				dur: 90,
				unmarkedActiveCount: 1,
				willMarkCompleted: true,
				completedAtMs: vietnamSessionEndMs("2027-01-07", "19:00", 90),
			},
		]);
		expect(resOn.plan.pastCompletions).toEqual([
			{
				date: "2027-01-07",
				completedAtMs: vietnamSessionEndMs("2027-01-07", "19:00", 90),
				lessonIds: ["p-a-mk"],
			},
		]);
		expect(resOn.plan.isNoOp).toBe(false);

		const resOff = planCurriculumSessionSync(
			baseInput({
				currentSessionsTotal: 2,
				targetLessons: targetLessons(2).map((l, i) => ({
					...l,
					currentStatus: i === 0 ? "done" : "upcoming",
				})),
				activeEnrollments,
				activeLessons,
				absenceShifts,
				markPastCompleted: false,
			}),
		);
		expect(resOff.ok).toBe(true);
		if (!resOff.ok) return;
		expect(resOff.plan.pastUpcomingSessions).toEqual([
			{
				date: "2027-01-07",
				time: "19:00",
				dur: 90,
				unmarkedActiveCount: 1,
				willMarkCompleted: false,
				completedAtMs: vietnamSessionEndMs("2027-01-07", "19:00", 90),
			},
		]);
		expect(resOff.plan.pastCompletions).toEqual([]);

		const drift = computeSessionSyncDrift({
			schedulingMode: "auto",
			schedule: SCHEDULE_TUE_THU,
			startDate: "2027-01-05",
			sessionsTotal: 2,
			lessons: activeLessons,
			classSessionsCount: 0,
			curriculumLessons: [{ status: "done" }, { status: "upcoming" }],
			absenceShifts,
			nowMs: vietnamDateTimeMs("2027-01-08", "10:00"),
			todayVN: "2027-01-08",
		});
		expect(drift.currentTeachingCount).toBe(2);
		expect(drift.pastUpcomingCount).toBe(1);
		expect(drift.hasSessionDrift).toBe(true);
	});
});
