import { describe, expect, test } from "vitest";
import {
	ASSIGNMENT_ANSWER_CHOICES,
	ASSIGNMENT_OPTION_BANK_MAX,
	allowsOptionBankReuse,
	answerKindByType,
	assignmentPromptCreateSchema,
	assignmentPromptUpdateSchema,
	assignmentQuestionSchema,
	EXERCISE_AUDIO_ERROR_CODES,
	EXERCISE_IMAGE_ERROR_CODES,
	EXERCISE_STATUS_ERROR_CODES,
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
	libraryExerciseStatusPatchSchema,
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
			"classify",
		]);
		expect(libraryExerciseAllowedTypes("vocabulary")).toEqual([
			"mcq",
			"match",
			"gap",
			"classify",
		]);
		expect(answerKindByType.classify).toBe("letter");
		expect(QUIZ_TYPE_DISPLAY.classify).toEqual({
			label: "Classify into columns",
			instruction: "Drag and drop each word into the correct column.",
		});
		expect(allowsOptionBankReuse("classify")).toBe(true);
		expect(allowsOptionBankReuse("match")).toBe(false);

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

	test("libraryExerciseCreateSchema & UpdateSchema validate IELTS groups, provenance, mcq_many answerSet, and listening matching bank", () => {
		const validGrouped = libraryExerciseCreateSchema.safeParse({
			skill: "reading" as const,
			part: "p2",
			type: "tfng" as const,
			title: "Neuroaesthetics",
			level: "IELTS Bridge",
			passage: "<p>Passage about art and neuroscience.</p>",
			optionBank: [],
			sourceUrl: "https://mini-ielts.com/1191/reading/neuroaesthetics",
			sourceChecksum: "sha256:abc123",
			contentVersion: 2,
			groups: [
				{
					id: "g1",
					type: "tfng",
					instruction: "Questions 1-2: TRUE, FALSE, or NOT GIVEN.",
					startIndex: 0,
					count: 2,
					optionBank: [],
				},
				{
					id: "g2",
					type: "mcq_many",
					instruction: "Questions 3-4: Choose TWO letters, A-E.",
					startIndex: 2,
					count: 2,
					optionBank: [],
				},
			],
			questions: [
				{ stem: "Statement 1", opts: null, answer: "TRUE", type: "tfng" },
				{ stem: "Statement 2", opts: null, answer: "FALSE", type: "tfng" },
				{
					stem: "Choose TWO factors.",
					opts: ["A1", "B1", "C1", "D1", "E1"],
					answer: "A",
					type: "mcq_many",
					answerSet: "g2-set-1",
				},
				{
					stem: "Choose TWO factors.",
					opts: ["A1", "B1", "C1", "D1", "E1"],
					answer: "D",
					type: "mcq_many",
					answerSet: "g2-set-1",
				},
			],
			status: "ready" as const,
		});
		expect(validGrouped.success).toBe(true);

		// Rejects non-contiguous groups
		const nonContiguous = libraryExerciseCreateSchema.safeParse({
			skill: "reading" as const,
			part: "p2",
			type: "tfng" as const,
			title: "Broken groups",
			passage: "<p>Passage</p>",
			groups: [
				{
					id: "g1",
					type: "tfng",
					instruction: "Q1",
					startIndex: 0,
					count: 1,
					optionBank: [],
				},
				{
					id: "g2",
					type: "mcq",
					instruction: "Q3",
					startIndex: 2,
					count: 1,
					optionBank: [],
				},
			],
			questions: [
				{ stem: "S1", opts: null, answer: "TRUE", type: "tfng" },
				{ stem: "S2", opts: ["A", "B"], answer: "A", type: "mcq" },
			],
			status: "ready" as const,
		});
		expect(nonContiguous.success).toBe(false);

		// Rejects top-level optionBank when groups exist
		const topBankWithGroups = libraryExerciseUpdateSchema.safeParse({
			skill: "reading" as const,
			part: "p2",
			type: "matching" as const,
			title: "Bank conflict",
			passage: "<p>Passage</p>",
			optionBank: ["A", "B"],
			groups: [
				{
					id: "g1",
					type: "matching",
					instruction: "Match",
					startIndex: 0,
					count: 1,
					optionBank: ["A", "B"],
				},
			],
			questions: [{ stem: "S1", opts: null, answer: "A", type: "matching" }],
			status: "ready" as const,
		});
		expect(topBankWithGroups.success).toBe(false);

		// Supports listening matching with 11-item optionBank + answerSet (e.g., b32)
		const listening11Bank = libraryExerciseUpdateSchema.safeParse({
			skill: "listening" as const,
			part: "s2",
			type: "matching" as const,
			title: "Choose FOUR letters A-K",
			audioUrl: "",
			groups: [
				{
					id: "g1",
					type: "matching",
					instruction: "Choose FOUR letters, A-K.",
					startIndex: 0,
					count: 4,
					optionBank: [
						"Opt A",
						"Opt B",
						"Opt C",
						"Opt D",
						"Opt E",
						"Opt F",
						"Opt G",
						"Opt H",
						"Opt I",
						"Opt J",
						"Opt K",
					],
				},
			],
			questions: [
				{
					stem: "Item 1",
					opts: null,
					answer: "B",
					type: "matching",
					answerSet: "g1-set-1",
				},
				{
					stem: "Item 2",
					opts: null,
					answer: "E",
					type: "matching",
					answerSet: "g1-set-1",
				},
				{
					stem: "Item 3",
					opts: null,
					answer: "H",
					type: "matching",
					answerSet: "g1-set-1",
				},
				{
					stem: "Item 4",
					opts: null,
					answer: "K",
					type: "matching",
					answerSet: "g1-set-1",
				},
			],
			status: "ready" as const,
		});
		expect(listening11Bank.success).toBe(true);

		// Rejects invalid sourceUrl
		const badSourceUrl = libraryExerciseUpdateSchema.safeParse({
			skill: "reading" as const,
			part: "p1",
			type: "tfng" as const,
			title: "Bad URL",
			passage: "<p>Passage</p>",
			sourceUrl: "javascript:alert(1)",
			questions: [{ stem: "S1", opts: null, answer: "TRUE" }],
			status: "ready" as const,
		});
		expect(badSourceUrl.success).toBe(false);
	});
});

describe("classify type contracts — bank reuse, column bounds, \\t guard, alts & AC-8 isolation", () => {
	const baseClassifyPrompt = {
		skill: "listening" as const,
		part: "s1",
		type: "classify",
		title: "4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/",
		band: "6.0" as const,
		source: "Track 1.1",
		prompt: "",
		passage: "",
		intro: "<p>Drag and drop each word into the correct column.</p>",
		transcript: "",
		cueTopic: "",
		cuePoints: "",
		audioName: "Track 1.1.mp3",
		audioUrl: "https://listenaminute.com/a/track-1.1.mp3",
		imageUrl: "",
		optionBank: ["/eɪ/\tplace", "/ɒ/\thot", "/ɪ/\tquick", "/ʌ/\tup"],
		questions: [
			{ stem: "built", opts: null, answer: "C", alts: "", pin: null },
			{ stem: "hundreds", opts: null, answer: "D", alts: "", pin: null },
			{ stem: "long", opts: null, answer: "B", alts: "", pin: null },
			{ stem: "say", opts: null, answer: "A", alts: "", pin: null },
			{ stem: "under", opts: null, answer: "D", alts: "", pin: null },
			{ stem: "space", opts: null, answer: "A", alts: "", pin: null },
			{ stem: "rock", opts: null, answer: "B", alts: "", pin: null },
			{ stem: "bridge", opts: null, answer: "C", alts: "", pin: null },
			{ stem: "lunch", opts: null, answer: "D", alts: "", pin: null },
			{ stem: "strange", opts: null, answer: "A", alts: "", pin: null },
		],
		note: "",
		status: "ready" as const,
	};

	test("accepts 4 columns with 10 words, up to 40 words, 0-answer distractor column, and valid alts across all 4 auto-gradable skills", () => {
		expect(
			assignmentPromptCreateSchema.safeParse(baseClassifyPrompt).success,
		).toBe(true);

		const fortyQuestions = Array.from({ length: 40 }, (_, i) => ({
			stem: `word-${i + 1}`,
			opts: null,
			answer: i % 2 === 0 ? "A" : "B",
			alts: i === 0 ? "C" : "",
			pin: null,
		}));
		const grammar40 = assignmentPromptCreateSchema.safeParse({
			...baseClassifyPrompt,
			skill: "grammar",
			part: "g1",
			audioName: "",
			audioUrl: undefined,
			// Column D has 0 answers (distractor column)
			optionBank: ["Col A", "Col B", "Col C", "Distractor D"],
			questions: fortyQuestions,
		});
		expect(grammar40.success).toBe(true);

		const vocabValid = assignmentPromptCreateSchema.safeParse({
			...baseClassifyPrompt,
			skill: "vocabulary",
			part: "v1",
			audioName: "",
			audioUrl: undefined,
		});
		expect(vocabValid.success).toBe(true);

		const readingValid = assignmentPromptCreateSchema.safeParse({
			...baseClassifyPrompt,
			skill: "reading",
			part: "p1",
			passage: "<p>Reading passage</p>",
			audioName: "",
			audioUrl: undefined,
		});
		expect(readingValid.success).toBe(true);
	});

	test("rejects <2 columns, >8 columns, leading empty title before tab, duplicate NFC titles, and invalid answer/alts", () => {
		expect(
			assignmentPromptCreateSchema.safeParse({
				...baseClassifyPrompt,
				optionBank: ["/eɪ/\tplace"],
				questions: [{ stem: "say", opts: null, answer: "A", alts: "" }],
			}).success,
		).toBe(false);

		expect(
			assignmentPromptCreateSchema.safeParse({
				...baseClassifyPrompt,
				optionBank: Array.from({ length: 9 }, (_, i) => `Col ${i + 1}`),
			}).success,
		).toBe(false);

		// Leading tab must be rejected BEFORE Zod .trim() strips leading whitespace/tab
		expect(
			assignmentPromptCreateSchema.safeParse({
				...baseClassifyPrompt,
				optionBank: ["\tplace", "/ɒ/\thot"],
				status: "draft",
			}).success,
		).toBe(false);

		// Duplicate NFC column title rejected when ready
		expect(
			assignmentPromptCreateSchema.safeParse({
				...baseClassifyPrompt,
				optionBank: ["Tie\u0302\u0301ng Vie\u0323\u0302t", "tiếng   việt"],
				questions: [{ stem: "nhà", opts: null, answer: "A", alts: "" }],
			}).success,
		).toBe(false);

		// Out-of-range answer
		expect(
			assignmentPromptCreateSchema.safeParse({
				...baseClassifyPrompt,
				questions: [{ stem: "say", opts: null, answer: "E", alts: "" }],
			}).success,
		).toBe(false);

		// Invalid alts (out-of-range, duplicates primary, duplicate inside alts, wrong separator)
		for (const badAlt of ["E", "A", "B / B", "B/C"]) {
			expect(
				assignmentPromptCreateSchema.safeParse({
					...baseClassifyPrompt,
					questions: [{ stem: "say", opts: null, answer: "A", alts: badAlt }],
				}).success,
			).toBe(false);
		}
	});

	test("enforces AC-8 mixed-type isolation on assignmentPromptCreateSchema and libraryExerciseCreateSchema", () => {
		expect(
			assignmentPromptCreateSchema.safeParse({
				...baseClassifyPrompt,
				questions: [
					{ stem: "say", opts: null, answer: "A", alts: "", type: "mcq1" },
				],
			}).success,
		).toBe(false);

		expect(
			assignmentPromptCreateSchema.safeParse({
				...baseClassifyPrompt,
				type: "mcq1",
				optionBank: [],
				questions: [
					{
						stem: "say",
						opts: ["A", "B", "C"],
						answer: "A",
						alts: "",
						type: "classify",
					},
				],
			}).success,
		).toBe(false);

		// Library exercise allows 10 questions on 4 columns, caps columns at 8, and validates alts
		expect(
			libraryExerciseCreateSchema.safeParse({
				skill: "grammar",
				part: "g1",
				type: "classify",
				title: "Past vs Present",
				optionBank: ["Present", "Past"],
				questions: Array.from({ length: 10 }, (_, i) => ({
					stem: `Verb ${i + 1}`,
					opts: null,
					answer: i % 2 === 0 ? "A" : "B",
					alts: i === 0 ? "B" : "",
				})),
				status: "ready",
			}).success,
		).toBe(true);

		expect(
			libraryExerciseCreateSchema.safeParse({
				skill: "reading",
				part: "p1",
				type: "classify",
				title: "Too many columns",
				passage: "<p>Passage</p>",
				optionBank: Array.from({ length: 9 }, (_, i) => `Col ${i + 1}`),
				questions: [{ stem: "Item", opts: null, answer: "A", alts: "" }],
				status: "draft",
			}).success,
		).toBe(false);
	});
});

describe("libraryExerciseStatusPatchSchema", () => {
	test("accepts draft and ready status values and rejects invalid values or extra fields", () => {
		expect(
			libraryExerciseStatusPatchSchema.safeParse({ status: "ready" }).success,
		).toBe(true);
		expect(
			libraryExerciseStatusPatchSchema.safeParse({ status: "draft" }).success,
		).toBe(true);
		expect(
			libraryExerciseStatusPatchSchema.safeParse({ status: "published" })
				.success,
		).toBe(false);
		expect(
			libraryExerciseStatusPatchSchema.safeParse({
				status: "ready",
				extra: true,
			}).success,
		).toBe(false);
		expect(EXERCISE_STATUS_ERROR_CODES.EXERCISE_NOT_READY).toBe(
			"EXERCISE_NOT_READY",
		);
		expect(EXERCISE_STATUS_ERROR_CODES.EXERCISE_REFERENCED_BY_PACK).toBe(
			"EXERCISE_REFERENCED_BY_PACK",
		);
	});
});

describe("assignmentQuestionSchema — mốc thời gian của câu", () => {
	const base = { stem: "Look at this city!", answer: "PASS" };

	test("nhận đủ cặp mốc và giữ nguyên câu không có mốc", () => {
		expect(
			assignmentQuestionSchema.parse({ ...base, startMs: 0, endMs: 1500 }),
		).toMatchObject({ startMs: 0, endMs: 1500 });
		const plain = assignmentQuestionSchema.parse(base);
		expect(Object.keys(plain)).not.toContain("startMs");
		expect(Object.keys(plain)).not.toContain("endMs");
	});

	test.each([
		[{ startMs: 10 }],
		[{ endMs: 10 }],
		[{ startMs: -1, endMs: 10 }],
		[{ startMs: 10, endMs: 10 }],
		[{ startMs: 11, endMs: 10 }],
		[{ startMs: 1.5, endMs: 10 }],
	])("từ chối mốc sai %j", (marks) => {
		expect(
			assignmentQuestionSchema.safeParse({ ...base, ...marks }).success,
		).toBe(false);
	});

	test("nhận hai câu có mốc chồng nhau", () => {
		expect(
			assignmentQuestionSchema.array().safeParse([
				{ ...base, startMs: 0, endMs: 2000 },
				{ ...base, startMs: 1500, endMs: 3000 },
			]).success,
		).toBe(true);
	});
});

describe("libraryExercise schemas — video YouTube của bài shadowing", () => {
	const lesson = {
		skill: "listening",
		part: "s1",
		type: "shadowing",
		title: "Trailer",
		status: "ready",
		youtubeId: "t6-fT0hjTvc",
		questions: [
			{
				stem: "Look at this city!",
				answer: "PASS",
				type: "shadowing",
				startMs: 10,
				endMs: 20,
			},
		],
	};

	test("bài shadowing có video không cần audio", () => {
		expect(libraryExerciseCreateSchema.safeParse(lesson).success).toBe(true);
		expect(libraryExerciseUpdateSchema.safeParse(lesson).success).toBe(true);
	});

	test("bài shadowing không có video vẫn cần audio khi tạo sẵn sàng", () => {
		const { youtubeId: _dropped, ...withoutVideo } = lesson;
		expect(libraryExerciseCreateSchema.safeParse(withoutVideo).success).toBe(
			false,
		);
	});

	test.each([
		["https://youtu.be/t6-fT0hjTvc"],
		["short"],
		[""],
		["t6-fT0hjTvc1"],
	])("từ chối mã video %s", (youtubeId) => {
		expect(
			libraryExerciseUpdateSchema.safeParse({ ...lesson, youtubeId }).success,
		).toBe(false);
	});

	test("từ chối video ở dạng bài khác", () => {
		expect(
			libraryExerciseUpdateSchema.safeParse({
				...lesson,
				type: "note",
				questions: [{ stem: "a ____", answer: "b" }],
			}).success,
		).toBe(false);
	});

	test("phân biệt không gửi và xóa video", () => {
		const { youtubeId: _dropped, ...absent } = lesson;
		const parsedAbsent = libraryExerciseUpdateSchema.parse(absent);
		expect("youtubeId" in parsedAbsent).toBe(false);
		expect(
			libraryExerciseUpdateSchema.parse({ ...absent, youtubeId: null })
				.youtubeId,
		).toBeNull();
	});
});
