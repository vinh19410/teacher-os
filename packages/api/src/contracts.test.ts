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
