import { describe, expect, it } from "vitest";
import {
	ASSIGNMENT_WORD_BANK_MAX,
	assignmentPromptCreateSchema,
	assignmentPromptUpdateSchema,
	studentQuizDetailSchema,
	teacherSubmissionSchema,
} from "./contracts";

function baseSpeakingPrompt(overrides: Record<string, unknown> = {}) {
	return {
		skill: "speaking",
		part: "part1",
		type: "hometown",
		title: "Speaking Part 1",
		band: "6.5",
		source: "Friends & Introductions",
		prompt: "<p>Where are you from?</p>",
		passage: "",
		intro: "",
		transcript: "",
		cueTopic: "",
		cuePoints: "",
		audioName: "",
		imageUrl: "",
		questions: [],
		optionBank: [],
		note: "",
		status: "ready",
		...overrides,
	};
}

describe("Speaking Word Bank contracts", () => {
	it("accepts up to 40 chunks for speaking prompts and rejects non-speaking prompts", () => {
		const valid = assignmentPromptCreateSchema.safeParse(
			baseSpeakingPrompt({
				wordBank: ["come from + city/country", "live in + city/area"],
			}),
		);
		expect(valid.success).toBe(true);

		const overLimit = assignmentPromptCreateSchema.safeParse(
			baseSpeakingPrompt({
				wordBank: Array.from(
					{ length: ASSIGNMENT_WORD_BANK_MAX + 1 },
					(_, i) => `chunk-${i + 1}`,
				),
			}),
		);
		expect(overLimit.success).toBe(false);

		const wrongSkill = assignmentPromptCreateSchema.safeParse({
			...baseSpeakingPrompt(),
			skill: "writing",
			part: "task2",
			type: "discuss",
			wordBank: ["chunk 1"],
		});
		expect(wrongSkill.success).toBe(false);
	});

	it("keeps wordBank undefined on metadata-only PATCH (never injects [])", () => {
		const parsed = assignmentPromptUpdateSchema.parse({ title: "Renamed" });
		expect(parsed.wordBank).toBeUndefined();
		expect("wordBank" in parsed).toBe(false);
		expect(assignmentPromptUpdateSchema.parse({ status: "draft" })).toEqual({
			status: "draft",
		});
	});

	it("accepts studentQuizDetailSchema and teacherSubmissionSchema with and without optional wordBank/intro", () => {
		const quizBase = {
			assignmentId: "a1",
			title: "Speaking",
			due: "2026-12-10",
			skill: "speaking",
			part: "part1",
			type: "hometown",
			band: "6.5",
			intro: "",
			prompt: "<p>Q1</p>",
			passage: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			optionBank: [],
			questions: [],
			attempt: null,
		};
		expect(studentQuizDetailSchema.safeParse(quizBase).success).toBe(true);
		expect(
			studentQuizDetailSchema.safeParse({
				...quizBase,
				wordBank: ["come from + city/country"],
			}).success,
		).toBe(true);

		const subBase = {
			attemptId: "att-1",
			classAssignmentId: "ca-1",
			classId: "c-1",
			className: "IELTS",
			title: "Speaking",
			due: "2026-12-10",
			student: { id: "s-1", name: "Minh" },
			skill: "speaking",
			part: "part1",
			prompt: {
				prompt: "<p>Q1</p>",
				imageUrl: "",
				cueTopic: "",
				cuePoints: "",
				note: "",
			},
			startedAt: "2026-12-01T00:00:00.000Z",
			submittedAt: "2026-12-01T00:05:00.000Z",
			essay: null,
			media: null,
			grade: null,
		};
		expect(teacherSubmissionSchema.safeParse(subBase).success).toBe(true);
		expect(
			teacherSubmissionSchema.safeParse({
				...subBase,
				prompt: {
					...subBase.prompt,
					intro: "<p>Chunks gợi ý: a · b</p>",
					wordBank: ["a", "b"],
				},
			}).success,
		).toBe(true);
	});
});
