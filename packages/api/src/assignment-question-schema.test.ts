import { describe, expect, test } from "vitest";
import {
	ASSIGNMENT_ANSWER_CHOICES,
	ASSIGNMENT_OPTION_BANK_MAX,
	answerKindByType,
	assignmentPromptCreateSchema,
	assignmentPromptUpdateSchema,
	assignmentQuestionSchema,
	EXERCISE_AUDIO_ERROR_CODES,
	EXERCISE_IMAGE_ERROR_CODES,
	extendedAnswerChoices,
	isAssignmentImageUrl,
	isExternalAssignmentImageUrl,
	isPublicLibraryImagePath,
	isReadingExerciseIllustrationEligible,
	isStudyPackImagePath,
	LIBRARY_ANSWER_CHOICES,
	LIBRARY_OPTION_BANK_MAX,
	libraryExerciseAllowedTypes,
	libraryExerciseCreateSchema,
	libraryExerciseImageGenerateSchema,
	libraryExerciseImagePatchSchema,
	libraryExerciseUpdateSchema,
	QUIZ_TYPE_DISPLAY,
} from "./contracts";

describe("assignmentQuestionSchema — explanation/answerSet", () => {
	test("câu cũ parse ok và KHÔNG sinh key explanation/answerSet", () => {
		const parsed = assignmentQuestionSchema.safeParse({
			stem: "a",
			answer: "b",
		});
		expect(parsed.success).toBe(true);
		if (!parsed.success) return;
		expect(Object.keys(parsed.data)).not.toContain("explanation");
		expect(Object.keys(parsed.data)).not.toContain("answerSet");
	});

	test("explanation + answerSet parse ok, giữ nguyên giá trị", () => {
		const parsed = assignmentQuestionSchema.safeParse({
			stem: "a",
			answer: "b",
			explanation: "<p>vì…</p>",
			answerSet: "q21-22",
		});
		expect(parsed.success).toBe(true);
		if (!parsed.success) return;
		expect(parsed.data.explanation).toBe("<p>vì…</p>");
		expect(parsed.data.answerSet).toBe("q21-22");
	});

	test("answerSet rỗng bị từ chối", () => {
		const parsed = assignmentQuestionSchema.safeParse({
			stem: "a",
			answer: "b",
			answerSet: "",
		});
		expect(parsed.success).toBe(false);
	});

	test("field lạ vẫn bị từ chối (.strict())", () => {
		const parsed = assignmentQuestionSchema.safeParse({
			stem: "a",
			answer: "b",
			feedback: "x",
		});
		expect(parsed.success).toBe(false);
	});

	test("opts hỗ trợ tối đa 8 lựa chọn (A–H cho mcq_many), từ chối 9 lựa chọn", () => {
		const eightOpts = ["A", "B", "C", "D", "E", "F", "G", "H"];
		expect(
			assignmentQuestionSchema.safeParse({
				stem: "Choose TWO",
				opts: eightOpts,
				answer: "H",
			}).success,
		).toBe(true);

		expect(
			assignmentQuestionSchema.safeParse({
				stem: "Too many",
				opts: [...eightOpts, "I"],
				answer: "A",
			}).success,
		).toBe(false);
	});
});

describe("library extended choices & new IELTS reading types metadata", () => {
	test("giữ nguyên hằng số assignment bank (8 mục)", () => {
		expect(ASSIGNMENT_OPTION_BANK_MAX).toBe(8);
		expect(ASSIGNMENT_ANSWER_CHOICES.letter).toHaveLength(8);
		expect(ASSIGNMENT_ANSWER_CHOICES.roman).toHaveLength(8);
	});

	test("LIBRARY_OPTION_BANK_MAX = 20 và LIBRARY_ANSWER_CHOICES đủ A..T và i..xx", () => {
		expect(LIBRARY_OPTION_BANK_MAX).toBe(20);
		expect(LIBRARY_ANSWER_CHOICES.letter).toHaveLength(20);
		expect(LIBRARY_ANSWER_CHOICES.letter[0]).toBe("A");
		expect(LIBRARY_ANSWER_CHOICES.letter[19]).toBe("T");
		expect(LIBRARY_ANSWER_CHOICES.roman).toHaveLength(20);
		expect(LIBRARY_ANSWER_CHOICES.roman[0]).toBe("i");
		expect(LIBRARY_ANSWER_CHOICES.roman[19]).toBe("xx");
	});

	test("extendedAnswerChoices trả về 20 nhãn cho letter/roman và fallback assignment cho kind khác", () => {
		expect(extendedAnswerChoices("letter")).toEqual(
			LIBRARY_ANSWER_CHOICES.letter,
		);
		expect(extendedAnswerChoices("roman")).toEqual(
			LIBRARY_ANSWER_CHOICES.roman,
		);
		expect(extendedAnswerChoices("tfng")).toEqual(
			ASSIGNMENT_ANSWER_CHOICES.tfng,
		);
		expect(extendedAnswerChoices("ynng")).toEqual(
			ASSIGNMENT_ANSWER_CHOICES.ynng,
		);
		expect(extendedAnswerChoices("mcq4")).toEqual(
			ASSIGNMENT_ANSWER_CHOICES.mcq4,
		);
		expect(extendedAnswerChoices("mcq3")).toEqual(
			ASSIGNMENT_ANSWER_CHOICES.mcq3,
		);
	});

	test("answerKindByType và QUIZ_TYPE_DISPLAY phủ 4 dạng mới + giữ legacy", () => {
		expect(answerKindByType.mcq_many).toBe("letter");
		expect(answerKindByType.match_names).toBe("letter");
		expect(answerKindByType.matching).toBe("letter");
		expect(answerKindByType.fill_blank).toBeUndefined();

		expect(QUIZ_TYPE_DISPLAY.mcq?.label).toBe("Multiple choice (One answer)");
		expect(QUIZ_TYPE_DISPLAY.mcq_many?.label).toBe(
			"Multiple choice (Multiple answers)",
		);
		expect(QUIZ_TYPE_DISPLAY.diagram?.label).toBe("Map / Diagram labelling");
		for (const id of [
			"mcq_many",
			"match_names",
			"matching",
			"fill_blank",
			"note",
			"tablecomp",
			"flowchart",
		]) {
			expect(QUIZ_TYPE_DISPLAY[id]?.label).toBeTruthy();
			expect(QUIZ_TYPE_DISPLAY[id]?.instruction).toBeTruthy();
		}
	});
});

describe("mcq 3 or 4 options validation", () => {
	function readingPrompt(
		questions: Array<{ stem: string; opts?: string[] | null; answer: string }>,
	) {
		return {
			skill: "reading" as const,
			part: "p3",
			type: "mcq",
			title: "Reading MCQ",
			band: "6.5" as const,
			source: "",
			prompt: "",
			passage: "<p>Passage text</p>",
			intro: "",
			transcript: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			questions,
			note: "",
			status: "ready" as const,
		};
	}

	test("chấp nhận mcq 3 lựa chọn (A–C) và từ chối đáp án D khi opts chỉ có 3 mục", () => {
		expect(
			assignmentPromptCreateSchema.safeParse(
				readingPrompt([
					{ stem: "Q1", opts: ["Opt A", "Opt B", "Opt C"], answer: "C" },
				]),
			).success,
		).toBe(true);

		const invalidAnswer = assignmentPromptCreateSchema.safeParse(
			readingPrompt([
				{ stem: "Q1", opts: ["Opt A", "Opt B", "Opt C"], answer: "D" },
			]),
		);
		expect(invalidAnswer.success).toBe(false);

		const invalidPatch = assignmentPromptUpdateSchema.safeParse({
			type: "mcq",
			questions: [
				{ stem: "Q1", opts: ["Opt A", "Opt B", "Opt C"], answer: "D" },
			],
		});
		expect(invalidPatch.success).toBe(false);

		const invalidExercise = libraryExerciseCreateSchema.safeParse({
			skill: "grammar",
			part: "g1",
			type: "mcq",
			title: "Grammar MCQ",
			questions: [
				{ stem: "Q1", opts: ["Opt A", "Opt B", "Opt C"], answer: "D" },
			],
			status: "ready",
		});
		expect(invalidExercise.success).toBe(false);
	});

	test("từ chối mcq có ít hơn 2 hoặc nhiều hơn 4 lựa chọn khi đã khai opts", () => {
		expect(
			assignmentPromptCreateSchema.safeParse(
				readingPrompt([{ stem: "Q1", opts: ["Only one"], answer: "A" }]),
			).success,
		).toBe(false);

		expect(
			assignmentPromptCreateSchema.safeParse(
				readingPrompt([
					{ stem: "Q1", opts: ["1", "2", "3", "4", "5"], answer: "A" },
				]),
			).success,
		).toBe(false);
	});

	test("giữ tương thích ngược cho opts null hoặc 4 lựa chọn trống khi ready", () => {
		expect(
			assignmentPromptCreateSchema.safeParse(
				readingPrompt([{ stem: "Q1", opts: null, answer: "D" }]),
			).success,
		).toBe(true);
		expect(
			assignmentPromptCreateSchema.safeParse(
				readingPrompt([{ stem: "Q1", opts: ["", "", "", ""], answer: "A" }]),
			).success,
		).toBe(true);
	});
});

describe("imageUrl policy & libraryExercise create/update schemas", () => {
	test("isExternalAssignmentImageUrl, isStudyPackImagePath, isPublicLibraryImagePath và isAssignmentImageUrl phân tách đúng HTTPS vs internal path", () => {
		const validPath =
			"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp";
		const validPublicImg = "/public/library-images/hw-abc123.webp";
		const validHttps = "https://cdn.example.com/map.png";

		expect(isExternalAssignmentImageUrl(validHttps)).toBe(true);
		expect(isExternalAssignmentImageUrl(validPath)).toBe(false);
		expect(isExternalAssignmentImageUrl(validPublicImg)).toBe(false);
		expect(isStudyPackImagePath(validPath)).toBe(true);
		expect(isStudyPackImagePath(validHttps)).toBe(false);
		expect(isStudyPackImagePath(validPublicImg)).toBe(false);
		expect(isPublicLibraryImagePath(validPublicImg)).toBe(true);
		expect(isPublicLibraryImagePath(validPath)).toBe(false);
		expect(isPublicLibraryImagePath(validHttps)).toBe(false);

		expect(isAssignmentImageUrl(validHttps)).toBe(true);
		expect(isAssignmentImageUrl(validPath)).toBe(true);
		expect(isAssignmentImageUrl(validPublicImg)).toBe(true);

		for (const bad of [
			"",
			"http://example.com/a.png",
			"javascript:alert(1)",
			"data:image/png;base64,AAA",
			"//evil.example.com/a.webp",
			"/study-pack-images/../secret.webp",
			"/study-pack-images/first-step-gt2/b01.svg",
			"/public/library-images/../secret.webp",
			"/public/library-images/hw-bad.svg",
			"/public/library-images/hw-bad.gif",
			"/public/library-images/hw-123.webp?v=1",
			`/public/library-images/${"a".repeat(129)}.webp`,
			"/other-folder/image.webp",
		]) {
			expect(isAssignmentImageUrl(bad), bad).toBe(false);
		}
	});

	test("libraryExerciseCreateSchema mặc định imageUrl rỗng; libraryExerciseUpdateSchema giữ undefined khi omitted", () => {
		const basePayload = {
			skill: "reading" as const,
			part: "p1",
			type: "mcq",
			title: "Reading 1",
			passage: "<p>Text</p>",
			questions: [{ stem: "Q1?", opts: ["A", "B"], answer: "A" }],
			status: "ready" as const,
		};

		const created = libraryExerciseCreateSchema.parse(basePayload);
		expect(created.imageUrl).toBe("");

		const updatedOmitted = libraryExerciseUpdateSchema.parse(basePayload);
		expect(updatedOmitted.imageUrl).toBeUndefined();

		const updatedCleared = libraryExerciseUpdateSchema.parse({
			...basePayload,
			imageUrl: "",
		});
		expect(updatedCleared.imageUrl).toBe("");

		const updatedValidPath = libraryExerciseUpdateSchema.parse({
			...basePayload,
			imageUrl: "/study-pack-images/first-step-gt2/b01-disney-middle-east.webp",
		});
		expect(updatedValidPath.imageUrl).toBe(
			"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp",
		);

		expect(
			libraryExerciseUpdateSchema.safeParse({
				...basePayload,
				imageUrl: "http://insecure.example.com/a.png",
			}).success,
		).toBe(false);
	});

	test("isReadingExerciseIllustrationEligible và image patch/generate schemas hoạt động đúng", () => {
		expect(EXERCISE_IMAGE_ERROR_CODES.NOT_SUPPORTED).toBe(
			"EXERCISE_IMAGE_NOT_SUPPORTED",
		);
		expect(EXERCISE_IMAGE_ERROR_CODES.GEN_CONTENT_BLOCKED).toBe(
			"EXERCISE_IMAGE_GEN_CONTENT_BLOCKED",
		);

		expect(
			isReadingExerciseIllustrationEligible({
				skill: "reading",
				type: "mcq",
				questions: [{ type: "mcq", pin: null }],
			}),
		).toBe(true);
		expect(
			isReadingExerciseIllustrationEligible({
				skill: "listening",
				type: "mcq",
			}),
		).toBe(false);
		expect(
			isReadingExerciseIllustrationEligible({
				skill: "grammar",
				type: "gap",
			}),
		).toBe(false);
		expect(
			isReadingExerciseIllustrationEligible({
				skill: "reading",
				type: "diagram",
			}),
		).toBe(false);
		expect(
			isReadingExerciseIllustrationEligible({
				skill: "reading",
				type: "mcq",
				questions: [{ type: "diagram" }],
			}),
		).toBe(false);
		expect(
			isReadingExerciseIllustrationEligible({
				skill: "reading",
				type: "mcq",
				questions: [{ pin: { x: 10, y: 20 } }],
			}),
		).toBe(false);
		expect(
			isReadingExerciseIllustrationEligible({
				skill: "reading",
				type: "mcq",
				groups: [{ type: "diagram" }],
			}),
		).toBe(false);

		expect(
			libraryExerciseImagePatchSchema.parse({ imageUrl: "" }).imageUrl,
		).toBe("");
		expect(
			libraryExerciseImagePatchSchema.parse({
				imageUrl: "  https://cdn.example.com/pic.webp  ",
			}).imageUrl,
		).toBe("https://cdn.example.com/pic.webp");
		expect(
			libraryExerciseImagePatchSchema.parse({
				imageUrl: "/public/library-images/spex-123.png",
			}).imageUrl,
		).toBe("/public/library-images/spex-123.png");
		expect(
			libraryExerciseImagePatchSchema.safeParse({
				imageUrl: "http://insecure.example.com/a.png",
			}).success,
		).toBe(false);
		expect(
			libraryExerciseImagePatchSchema.safeParse({
				imageUrl: "",
				extra: true,
			}).success,
		).toBe(false);

		expect(libraryExerciseImageGenerateSchema.parse({})).toEqual({
			force: false,
		});
		expect(
			libraryExerciseImageGenerateSchema.parse({
				prompt: "  Warm editorial beach scene  ",
				force: true,
			}),
		).toEqual({
			prompt: "Warm editorial beach scene",
			force: true,
		});
		expect(
			libraryExerciseImageGenerateSchema.safeParse({
				prompt: "a".repeat(601),
			}).success,
		).toBe(false);
		expect(
			libraryExerciseImageGenerateSchema.safeParse({
				force: true,
				extra: 1,
			}).success,
		).toBe(false);
	});

	test("libraryExerciseAllowedTypes, EXERCISE_AUDIO_ERROR_CODES và nới audioUrl trên libraryExerciseUpdateSchema", () => {
		expect(EXERCISE_AUDIO_ERROR_CODES.EXERCISE_AUDIO_READY_LOCKED).toBe(
			"EXERCISE_AUDIO_READY_LOCKED",
		);
		expect(libraryExerciseAllowedTypes("reading")).toContain("mcq_many");
		expect(libraryExerciseAllowedTypes("reading")).toContain("fill_blank");
		expect(libraryExerciseAllowedTypes("listening")).toContain("shadowing");
		expect(libraryExerciseAllowedTypes("grammar")).toEqual([
			"mcq",
			"gap",
			"transform",
		]);
		expect(libraryExerciseAllowedTypes("vocabulary")).toEqual([
			"mcq",
			"match",
			"gap",
		]);

		const listeningWithoutUrl = {
			skill: "listening" as const,
			part: "s1",
			type: "mcq1",
			title: "Listening R2",
			audioUrl: "",
			questions: [
				{
					stem: "Q1?",
					opts: ["A", "B", "C"],
					answer: "A",
					alts: "",
				},
			],
			status: "ready" as const,
		};
		expect(
			libraryExerciseCreateSchema.safeParse(listeningWithoutUrl).success,
		).toBe(false);
		expect(
			libraryExerciseUpdateSchema.safeParse(listeningWithoutUrl).success,
		).toBe(true);
		expect(
			libraryExerciseUpdateSchema.safeParse({
				...listeningWithoutUrl,
				audioUrl: "https://evil.example.com/a.mp3",
			}).success,
		).toBe(false);
		expect(
			libraryExerciseUpdateSchema.safeParse({
				skill: "reading" as const,
				part: "p1",
				type: "mcq",
				title: "Reading with audioUrl",
				passage: "<p>Passage</p>",
				audioUrl: "https://listenaminute.com/a/test.mp3",
				questions: [{ stem: "Q1?", opts: ["A", "B"], answer: "A" }],
				status: "ready" as const,
			}).success,
		).toBe(false);
	});

	test("validateLibraryExercise cho phép optionBank trên match_names/matching và word bank tuỳ chọn trên summary/listening flow", () => {
		const readingMatching = libraryExerciseUpdateSchema.safeParse({
			skill: "reading" as const,
			part: "p2",
			type: "match_names" as const,
			title: "Match researchers",
			passage: "<p>Passage content</p>",
			optionBank: ["Smith", "Jones"],
			questions: [{ stem: "Claim 1", opts: null, answer: "A", alts: "" }],
			status: "ready" as const,
		});
		expect(readingMatching.success).toBe(true);

		const readingSummaryWithBank = libraryExerciseUpdateSchema.safeParse({
			skill: "reading" as const,
			part: "p1",
			type: "summary" as const,
			title: "Summary with word bank",
			passage: "<p>Passage content</p>",
			optionBank: ["alpha", "beta", "gamma"],
			questions: [
				{ stem: "The ____ grows.", opts: null, answer: "B", alts: "" },
			],
			status: "ready" as const,
		});
		expect(readingSummaryWithBank.success).toBe(true);

		const readingSummaryInvalidLabel = libraryExerciseUpdateSchema.safeParse({
			skill: "reading" as const,
			part: "p1",
			type: "summary" as const,
			title: "Summary bad bank answer",
			passage: "<p>Passage content</p>",
			optionBank: ["alpha", "beta"],
			questions: [
				{ stem: "The ____ grows.", opts: null, answer: "D", alts: "" },
			],
			status: "ready" as const,
		});
		expect(readingSummaryInvalidLabel.success).toBe(false);

		const listeningFlowWithBank = libraryExerciseUpdateSchema.safeParse({
			skill: "listening" as const,
			part: "s2",
			type: "flow" as const,
			title: "Listening flow with word bank",
			audioUrl: "",
			optionBank: ["first", "second"],
			questions: [{ stem: "Step 1 ____", opts: null, answer: "A", alts: "" }],
			status: "ready" as const,
		});
		expect(listeningFlowWithBank.success).toBe(true);

		const readingSummaryWithoutBank = libraryExerciseUpdateSchema.safeParse({
			skill: "reading" as const,
			part: "p1",
			type: "summary" as const,
			title: "Summary no bank",
			passage: "<p>Passage content</p>",
			optionBank: [],
			questions: [
				{ stem: "The ____ grows.", opts: null, answer: "tree", alts: "" },
			],
			status: "ready" as const,
		});
		expect(readingSummaryWithoutBank.success).toBe(true);
	});
});
