import { describe, expect, test } from "vitest";
import * as contracts from "./contracts";

describe("grading feedback audio contracts (backward-compatible .strict())", () => {
	test("quizAttemptGradeSchema chấp nhận cả payload cũ lẫn payload có feedbackAudio", () => {
		const legacyGrade = {
			scores: { task: 6.5, coherence: 7, lexical: 6, grammar: 6.5 },
			band: 6.5,
			feedback: "Bài viết mạch lạc.",
			gradedAt: "2026-12-16T10:00:00.000Z",
		};
		expect(
			contracts.quizAttemptGradeSchema.safeParse(legacyGrade).success,
		).toBe(true);

		const withAudio = {
			...legacyGrade,
			feedbackAudio: {
				type: "audio/mp4",
				size: 4096,
				durationSec: 45,
				uploadedAt: "2026-12-16T09:59:00.000Z",
			},
		};
		expect(contracts.quizAttemptGradeSchema.safeParse(withAudio).success).toBe(
			true,
		);

		const unknownKey = {
			...withAudio,
			extraField: "nope",
		};
		expect(contracts.quizAttemptGradeSchema.safeParse(unknownKey).success).toBe(
			false,
		);
	});

	test("gradingFeedbackAudioSchema chặn durationSec > 300, số âm và key lạ", () => {
		expect(
			contracts.gradingFeedbackAudioSchema.safeParse({
				type: "audio/webm",
				size: 1024,
				durationSec: 300,
				uploadedAt: "2026-12-16T10:00:00.000Z",
			}).success,
		).toBe(true);

		expect(
			contracts.gradingFeedbackAudioSchema.safeParse({
				type: "audio/webm",
				size: 1024,
				durationSec: null,
				uploadedAt: "2026-12-16T10:00:00.000Z",
			}).success,
		).toBe(true);

		expect(
			contracts.gradingFeedbackAudioSchema.safeParse({
				type: "audio/webm",
				size: 1024,
				durationSec: 301,
				uploadedAt: "2026-12-16T10:00:00.000Z",
			}).success,
		).toBe(false);

		expect(
			contracts.gradingFeedbackAudioSchema.safeParse({
				type: "audio/webm",
				size: -1,
				durationSec: 10,
				uploadedAt: "2026-12-16T10:00:00.000Z",
			}).success,
		).toBe(false);

		expect(
			contracts.gradingFeedbackAudioSchema.safeParse({
				type: "audio/webm",
				size: 100,
				durationSec: -1,
				uploadedAt: "2026-12-16T10:00:00.000Z",
			}).success,
		).toBe(false);

		expect(
			contracts.gradingFeedbackAudioSchema.safeParse({
				type: "audio/webm",
				size: 100,
				durationSec: 10,
				uploadedAt: "2026-12-16T10:00:00.000Z",
				key: "must-not-leak",
			}).success,
		).toBe(false);
	});

	test("quizGradeInputSchema chấp nhận payload cũ và feedbackAudioAction/feedbackAudioVersion", () => {
		const legacyInput = {
			scores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
			feedback: "Good",
		};
		expect(contracts.quizGradeInputSchema.safeParse(legacyInput).success).toBe(
			true,
		);

		expect(
			contracts.quizGradeInputSchema.safeParse({
				...legacyInput,
				version: 2,
				feedbackAudioAction: "commit_draft",
				feedbackAudioVersion: 3,
			}).success,
		).toBe(true);

		expect(
			contracts.quizGradeInputSchema.safeParse({
				...legacyInput,
				feedbackAudioAction: "delete",
				feedbackAudioVersion: null,
			}).success,
		).toBe(true);

		expect(
			contracts.quizGradeInputSchema.safeParse({
				...legacyInput,
				feedbackAudioAction: "invalid_action",
			}).success,
		).toBe(false);
	});

	test("teacherSubmissionSchema chấp nhận có hoặc không có feedbackAudioDraft", () => {
		const baseSub = {
			attemptId: "att-1",
			classAssignmentId: "ca-1",
			classId: "cls-1",
			className: "IELTS 6.0",
			title: "Writing Task 2",
			due: "2026-12-20",
			student: { id: "stu-1", name: "Minh Anh" },
			skill: "writing" as const,
			part: "task2",
			prompt: {
				prompt: "<p>Prompt</p>",
				imageUrl: "",
				cueTopic: "",
				cuePoints: "",
				note: "",
			},
			startedAt: "2026-12-16T08:00:00.000Z",
			submittedAt: "2026-12-16T09:00:00.000Z",
			essay: "Sample essay",
			media: null,
			grade: null,
		};
		expect(contracts.teacherSubmissionSchema.safeParse(baseSub).success).toBe(
			true,
		);
		expect(
			contracts.teacherSubmissionSchema.safeParse({
				...baseSub,
				feedbackAudioDraft: {
					action: "replace",
					audio: {
						type: "audio/webm",
						size: 2048,
						durationSec: 12,
						uploadedAt: "2026-12-16T09:30:00.000Z",
					},
					version: 1,
					updatedAt: "2026-12-16T09:30:00.000Z",
				},
			}).success,
		).toBe(true);
	});
});

describe("manual zoom reset contracts (.strict())", () => {
	test("zoomManualResetRequestSchema validates topic, durMinutes, boundaries, and rejects unknown fields", () => {
		expect(contracts.ZOOM_MANUAL_TOPIC_MAX).toBe(120);
		expect(contracts.ZOOM_MANUAL_DURATION_MIN).toBe(15);
		expect(contracts.ZOOM_MANUAL_DURATION_MAX).toBe(240);
		expect(contracts.ZOOM_MANUAL_DEFAULT_DURATION).toBe(90);

		expect(contracts.zoomManualResetRequestSchema.parse({})).toEqual({});
		expect(
			contracts.zoomManualResetRequestSchema.parse({
				topic: "  Phòng học bổ trợ  ",
				durMinutes: 60,
			}),
		).toEqual({ topic: "Phòng học bổ trợ", durMinutes: 60 });
		expect(
			contracts.zoomManualResetRequestSchema.safeParse({
				topic: "a".repeat(120),
				durMinutes: 15,
			}).success,
		).toBe(true);
		expect(
			contracts.zoomManualResetRequestSchema.safeParse({
				durMinutes: 240,
			}).success,
		).toBe(true);

		for (const bad of [
			{ topic: "" },
			{ topic: "   " },
			{ topic: "a".repeat(121) },
			{ topic: "abc\n" },
			{ topic: "a\nb" },
			{ topic: "a\rb" },
			{ topic: "a\0b" },
			{ durMinutes: 14 },
			{ durMinutes: 241 },
			{ durMinutes: 90.5 },
			{ extra: true },
		]) {
			expect(
				contracts.zoomManualResetRequestSchema.safeParse(bad).success,
				JSON.stringify(bad),
			).toBe(false);
		}
	});

	test("sessionZoomResetRequestSchema only accepts an empty strict object", () => {
		expect(contracts.sessionZoomResetRequestSchema.safeParse({}).success).toBe(
			true,
		);
		expect(
			contracts.sessionZoomResetRequestSchema.safeParse({ extra: 1 }).success,
		).toBe(false);
	});

	test("zoomManualResetResponseSchema accepts valid payloads and blocks internal/unknown fields", () => {
		expect(
			contracts.zoomManualResetResponseSchema.safeParse({
				joinUrl: "https://zoom.us/j/123456",
				zoomMeetingId: "123456",
				topic: "Phòng học Zoom thủ công — 22/12 20:00",
				endedMeetingsCount: 2,
				warning: "Cảnh báo",
				warnings: ["Cảnh báo"],
				scopeMissing: true,
				outOfScopeLiveCount: 2,
			}).success,
		).toBe(true);

		expect(
			contracts.zoomManualResetResponseSchema.safeParse({
				joinUrl: "https://zoom.us/j/123456",
				zoomMeetingId: null,
				endedMeetingsCount: 0,
				warning: null,
			}).success,
		).toBe(true);

		for (const bad of [
			{
				joinUrl: "https://zoom.us/j/123456",
				zoomMeetingId: "123456",
				endedMeetingsCount: -1,
				warning: null,
			},
			{
				joinUrl: "https://zoom.us/j/123456",
				zoomMeetingId: "123456",
				endedMeetingsCount: 0,
				warning: null,
				zoomAccountId: "acc-internal",
			},
			{
				joinUrl: "https://zoom.us/j/123456",
				zoomMeetingId: "123456",
				endedMeetingsCount: 0,
				warning: null,
				clientSecret: "secret",
			},
			{
				joinUrl: "https://zoom.us/j/123456",
				zoomMeetingId: "123456",
				endedCount: 0,
				warning: null,
			},
		]) {
			expect(
				contracts.zoomManualResetResponseSchema.safeParse(bad).success,
				JSON.stringify(bad),
			).toBe(false);
		}
	});
});

describe("bộ đề Other", () => {
	const part = (slot: string) => ({ part: slot, promptId: `p-${slot}` });

	test("nhận tối đa 10 phần, mã phần không trùng với preset nào", () => {
		const slots = contracts.ASSIGNMENT_TEST_OTHER_SLOTS;
		expect(slots).toHaveLength(10);
		const presetSlots = Object.values(
			contracts.ASSIGNMENT_TEST_PRESETS,
		).flatMap((preset) => preset.slots.map((slot) => slot.part));
		expect(slots.filter((slot) => presetSlots.includes(slot))).toEqual([]);
		const schema = contracts.assignmentTestPartsSetSchema;
		expect(schema.safeParse(slots.map(part)).success).toBe(true);
		expect(schema.safeParse([part("o11")]).success).toBe(false);
		expect(schema.safeParse([part("o1"), part("o1")]).success).toBe(false);
	});

	test("bộ theo kỹ năng vẫn tối đa 4 phần", () => {
		const schema = contracts.assignmentTestPartsSetSchema;
		expect(schema.safeParse(["s1", "s2", "s3", "s4"].map(part)).success).toBe(
			true,
		);
		expect(
			schema.safeParse(["s1", "s2", "s3", "s4", "p1"].map(part)).success,
		).toBe(false);
	});

	test("nhãn phần theo preset, riêng Other theo vị trí", () => {
		expect(contracts.assignmentTestPartLabel("listening", "s2", 1)).toBe(
			"Section 2",
		);
		expect(contracts.assignmentTestPartLabel("other", "o7", 1)).toBe("Part 2");
		expect(contracts.assignmentTestPartLabel("unknown", "x1", 0)).toBe("x1");
	});
});
