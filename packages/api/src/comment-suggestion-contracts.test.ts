import { describe, expect, test } from "vitest";
import {
	commentSuggestionResponseSchema,
	gradingCommentSuggestInputSchema,
	normalizeSuggestedComment,
	placementCommentSuggestInputSchema,
	QUIZ_FEEDBACK_MAX,
} from "./contracts";
import { PLACEMENT_TEACHER_FEEDBACK_MAX } from "./placement-test-contracts";

describe("comment suggestion contracts (#1180)", () => {
	test("placementCommentSuggestInputSchema defaults tone=concise, language=vi and accepts draft snapshot", () => {
		expect(placementCommentSuggestInputSchema.parse({})).toEqual({
			tone: "concise",
			language: "vi",
		});

		const parsed = placementCommentSuggestInputSchema.parse({
			tone: "encouraging",
			language: "bilingual",
			writingRubric: { task: 6, coherence: 6.5, lexical: 6, grammar: 5.5 },
			writingScore: 6,
			writingCriterionComments: {
				task: "Đủ ý nhưng cần ví dụ cụ thể hơn.",
			},
			includeSpeaking: true,
			speakingRubric: {
				fluency: 5.5,
				lexical: 5.5,
				grammar: 5,
				pronunciation: 6,
			},
			speakingScore: 5.5,
			recommendedCourse: "IELTS Foundation",
			existingFeedback: "Nháp hiện tại",
		});

		expect(parsed.tone).toBe("encouraging");
		expect(parsed.language).toBe("bilingual");
		expect(parsed.writingScore).toBe(6);
		expect(parsed.speakingScore).toBe(5.5);
	});

	test("placementCommentSuggestInputSchema rejects unknown keys and out-of-range scores", () => {
		expect(
			placementCommentSuggestInputSchema.safeParse({
				tone: "friendly",
			}).success,
		).toBe(false);
		expect(
			placementCommentSuggestInputSchema.safeParse({
				writingScore: 10,
			}).success,
		).toBe(false);
		expect(
			placementCommentSuggestInputSchema.safeParse({
				studentName: "PII should not be accepted",
			}).success,
		).toBe(false);
	});

	test("gradingCommentSuggestInputSchema supports both IELTS and communication_100 scores", () => {
		expect(gradingCommentSuggestInputSchema.parse({})).toEqual({
			tone: "concise",
			language: "vi",
		});

		const comm = gradingCommentSuggestInputSchema.parse({
			tone: "detailed",
			language: "vi",
			scores: {
				fluency: 82,
				lexical: 78,
				grammar: 75,
				pronunciation: null,
			},
		});
		expect(comm.scores?.fluency).toBe(82);
		expect(comm.scores?.pronunciation).toBeNull();

		expect(
			gradingCommentSuggestInputSchema.safeParse({
				scores: { fluency: 101 },
			}).success,
		).toBe(false);
		expect(
			gradingCommentSuggestInputSchema.safeParse({
				existingFeedback: "x".repeat(QUIZ_FEEDBACK_MAX + 1),
			}).success,
		).toBe(false);
	});

	test("commentSuggestionResponseSchema validates output shape", () => {
		const valid = commentSuggestionResponseSchema.parse({
			comment: "Bài viết có bố cục rõ ràng.",
			tone: "concise",
			language: "vi",
			model: "gpt-6-luna",
			truncated: false,
		});
		expect(valid.comment).toBe("Bài viết có bố cục rõ ràng.");
		expect(
			commentSuggestionResponseSchema.safeParse({
				comment: "",
				tone: "concise",
				language: "vi",
			}).success,
		).toBe(false);
	});

	test("normalizeSuggestedComment cleans control characters and truncates within maxLength", () => {
		const clean = normalizeSuggestedComment(
			"  Điểm mạnh:\r\n\r\n\r\n- Bố cục rõ.\u0000\u0007  \n",
			PLACEMENT_TEACHER_FEEDBACK_MAX,
		);
		expect(clean).toEqual({
			comment: "Điểm mạnh:\n\n- Bố cục rõ.",
			truncated: false,
		});

		const longSentence =
			"Học viên viết rõ ý nhưng cần chú ý chia động từ. ".repeat(60);
		const cut = normalizeSuggestedComment(
			longSentence,
			PLACEMENT_TEACHER_FEEDBACK_MAX,
		);
		expect(cut.truncated).toBe(true);
		expect(cut.comment.length).toBeLessThanOrEqual(
			PLACEMENT_TEACHER_FEEDBACK_MAX,
		);
		expect(cut.comment.endsWith("…")).toBe(true);
	});
});
