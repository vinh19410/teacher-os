import { describe, expect, test } from "vitest";
import {
	CLASS_ASSIGNMENT_ERROR_CODES,
	classAssignmentDeadlineUpdateResponseSchema,
	classAssignmentDeadlineUpdateSchema,
	NOTIFICATION_EVENT_GROUP_BY_TYPE,
	NOTIFICATION_EVENT_TYPES,
} from "./contracts";

describe("classAssignmentDeadline contracts (INIT-EAD)", () => {
	test("exports INVALID_DATE and PAST_TIME in CLASS_ASSIGNMENT_ERROR_CODES", () => {
		expect(CLASS_ASSIGNMENT_ERROR_CODES).toMatchObject({
			INVALID_DATE: "INVALID_DATE",
			PAST_TIME: "PAST_TIME",
			HAS_SUBMISSIONS: "ASSIGNMENT_HAS_SUBMISSIONS",
			NOT_FOUND: "ASSIGNMENT_NOT_FOUND",
		});
	});

	test("registers assignment_deadline_updated in NOTIFICATION_EVENT_TYPES and maps to assignment group", () => {
		expect(NOTIFICATION_EVENT_TYPES).toContain("assignment_deadline_updated");
		expect(NOTIFICATION_EVENT_GROUP_BY_TYPE.assignment_deadline_updated).toBe(
			"assignment",
		);
	});

	test("classAssignmentDeadlineUpdateSchema accepts valid payloads and enforces .strict()", () => {
		expect(
			classAssignmentDeadlineUpdateSchema.safeParse({
				due: "2026-12-20",
			}).success,
		).toBe(true);

		const full = classAssignmentDeadlineUpdateSchema.safeParse({
			due: "2026-12-20",
			dueTime: "21:30",
			notifyStudents: false,
		});
		expect(full.success).toBe(true);
		if (full.success) {
			expect(full.data).toEqual({
				due: "2026-12-20",
				dueTime: "21:30",
				notifyStudents: false,
			});
		}

		// Missing due
		expect(
			classAssignmentDeadlineUpdateSchema.safeParse({
				dueTime: "21:30",
			}).success,
		).toBe(false);

		// Invalid date format
		expect(
			classAssignmentDeadlineUpdateSchema.safeParse({
				due: "20/12/2026",
			}).success,
		).toBe(false);

		// Invalid dueTime (24:00 or empty)
		expect(
			classAssignmentDeadlineUpdateSchema.safeParse({
				due: "2026-12-20",
				dueTime: "24:00",
			}).success,
		).toBe(false);
		expect(
			classAssignmentDeadlineUpdateSchema.safeParse({
				due: "2026-12-20",
				dueTime: "",
			}).success,
		).toBe(false);

		// Unknown extra key rejected by .strict()
		expect(
			classAssignmentDeadlineUpdateSchema.safeParse({
				due: "2026-12-20",
				note: "extra",
			}).success,
		).toBe(false);
	});

	test("classAssignmentDeadlineUpdateResponseSchema validates strictly", () => {
		const valid = classAssignmentDeadlineUpdateResponseSchema.safeParse({
			id: "ca-1",
			classId: "cl-1",
			due: "2026-12-20",
			dueAt: "2026-12-20T14:30:00.000Z",
			previousDue: "2026-12-10",
			previousDueAt: null,
			changed: true,
			notifiedStudentCount: 2,
		});
		expect(valid.success).toBe(true);

		expect(
			classAssignmentDeadlineUpdateResponseSchema.safeParse({
				id: "ca-1",
				classId: "cl-1",
				due: "2026-12-20",
				dueAt: "2026-12-20T14:30:00.000Z",
				previousDue: "2026-12-10",
				previousDueAt: null,
				changed: true,
				notifiedStudentCount: -1,
			}).success,
		).toBe(false);

		expect(
			classAssignmentDeadlineUpdateResponseSchema.safeParse({
				id: "ca-1",
				classId: "cl-1",
				due: "2026-12-20",
				dueAt: "2026-12-20T14:30:00.000Z",
				previousDue: "2026-12-10",
				previousDueAt: null,
				changed: true,
				notifiedStudentCount: 0,
				extra: true,
			}).success,
		).toBe(false);
	});
});
