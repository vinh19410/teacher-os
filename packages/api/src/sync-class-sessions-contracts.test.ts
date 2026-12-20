import { describe, expect, test } from "vitest";
import {
	CURRICULUM_SESSION_SYNC_ERROR_CODES,
	syncClassSessionsApplyResponseSchema,
	syncClassSessionsPreviewResponseSchema,
	syncClassSessionsSchema,
	syncCurriculumResponseSchema,
	syncCurriculumSchema,
} from "./contracts";

const HASH_64 = "a".repeat(64);

describe("sync-class-sessions contracts", () => {
	test("CURRICULUM_SESSION_SYNC_ERROR_CODES exports canonical codes", () => {
		expect(CURRICULUM_SESSION_SYNC_ERROR_CODES.CLASS_PAUSED).toBe(
			"CLASS_PAUSED",
		);
		expect(
			CURRICULUM_SESSION_SYNC_ERROR_CODES.SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS,
		).toBe("SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS");
		expect(CURRICULUM_SESSION_SYNC_ERROR_CODES.LEGACY_UNDATED_CLASS).toBe(
			"LEGACY_UNDATED_CLASS",
		);
		expect(CURRICULUM_SESSION_SYNC_ERROR_CODES.SYNC_HASH_MISMATCH).toBe(
			"SYNC_HASH_MISMATCH",
		);
	});

	test("syncClassSessionsSchema enforces preview/apply/source/hash rules strictly", () => {
		expect(syncClassSessionsSchema.parse({ mode: "preview" })).toEqual({
			mode: "preview",
			source: "class-copy",
			markPastCompleted: true,
		});
		expect(
			syncClassSessionsSchema.safeParse({
				mode: "preview",
				source: "template",
				templateId: "tpl-demo-1",
				markPastCompleted: false,
			}).success,
		).toBe(true);
		expect(
			syncClassSessionsSchema.safeParse({
				mode: "apply",
				source: "class-copy",
				syncHash: HASH_64,
			}).success,
		).toBe(true);

		expect(
			syncClassSessionsSchema.safeParse({
				mode: "apply",
				source: "template",
				templateId: "tpl-demo-1",
				syncHash: HASH_64,
			}).success,
		).toBe(false);
		expect(
			syncClassSessionsSchema.safeParse({
				mode: "apply",
				source: "class-copy",
			}).success,
		).toBe(false);
		expect(
			syncClassSessionsSchema.safeParse({
				mode: "apply",
				source: "class-copy",
				syncHash: "not-a-hash",
			}).success,
		).toBe(false);
		expect(
			syncClassSessionsSchema.safeParse({
				mode: "preview",
				source: "class-copy",
				syncHash: HASH_64,
			}).success,
		).toBe(false);
		expect(
			syncClassSessionsSchema.safeParse({
				mode: "preview",
				source: "class-copy",
				templateId: "tpl-demo-1",
			}).success,
		).toBe(false);
		expect(
			syncClassSessionsSchema.safeParse({
				mode: "preview",
				extra: true,
			}).success,
		).toBe(false);
	});

	test("syncCurriculumSchema stays backward-compatible with #700 and validates syncSessions", () => {
		expect(syncCurriculumSchema.safeParse({}).success).toBe(true);
		expect(
			syncCurriculumSchema.safeParse({ templateId: "tpl-demo-1" }).success,
		).toBe(true);
		expect(
			syncCurriculumSchema.safeParse({
				templateId: "tpl-demo-1",
				syncSessions: true,
				markPastCompleted: false,
				syncHash: HASH_64,
			}).success,
		).toBe(true);

		expect(
			syncCurriculumSchema.safeParse({
				syncSessions: true,
			}).success,
		).toBe(false);
		expect(
			syncCurriculumSchema.safeParse({
				syncHash: HASH_64,
			}).success,
		).toBe(false);
		expect(
			syncCurriculumSchema.safeParse({
				syncSessions: false,
				markPastCompleted: true,
			}).success,
		).toBe(false);
		expect(
			syncCurriculumSchema.safeParse({
				markPastCompleted: true,
			}).success,
		).toBe(false);
	});

	test("response schemas validate preview, apply, and sync envelopes", () => {
		expect(
			syncClassSessionsPreviewResponseSchema.safeParse({
				ok: true,
				mode: "preview",
				markPastCompleted: true,
				todayVN: "2027-01-08",
				cutoffAtISO: "2027-01-08T03:00:00.000Z",
				syncHash: HASH_64,
				preview: {
					source: "class-copy",
					targetSyllabusId: "sy-1",
					targetSyllabusName: "Giáo trình mẫu",
					isZeroLessonClass: false,
					direction: "same",
					beforeSessionsTotal: 2,
					afterSessionsTotal: 2,
					beforeTeachingCount: 2,
					afterTeachingCount: 2,
					nonTeachingCount: 0,
					protectedTeachingCount: 1,
					syllabusProgress: {
						doneBefore: 0,
						doneAfter: 1,
						currentBefore: 0,
						currentAfter: 0,
						upcomingBefore: 2,
						upcomingAfter: 1,
					},
					packageImpact: {
						affectedEnrollmentCount: 1,
						beforeMin: 2,
						beforeMax: 2,
						afterMin: 2,
						afterMax: 2,
					},
					addedSessions: [],
					trimmedTeachingDates: [],
					trimmedTrailingHolidayDates: [],
					pastUpcomingSessions: [],
					protectedSessions: [],
					preservedRecordingDates: [],
					zoomDeletedDates: [],
					zoomUpdatedCount: 0,
					surplusProjectedDates: [],
					isNoOp: false,
				},
			}).success,
		).toBe(true);

		expect(
			syncClassSessionsApplyResponseSchema.safeParse({
				ok: true,
				mode: "apply",
				applied: true,
				sessionsTotal: 2,
				markedCompletedLessonCount: 1,
				addedTeachingCount: 0,
				trimmedTeachingCount: 0,
				preservedRecordingDates: [],
				updatedPackageCount: 1,
			}).success,
		).toBe(true);

		expect(
			syncCurriculumResponseSchema.safeParse({ ok: true, id: "sy-copy" })
				.success,
		).toBe(true);
	});
});
