import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
	normalizeVocabGroupName,
	VOCAB_DECK_BULK_DELETE_MAX,
	VOCAB_DECK_BULK_GROUP_MAX,
	VOCAB_DURATION_MAX_MS,
	VOCAB_ERROR_CODES,
	vocabAnswerSchema,
	vocabDeckBulkDeleteResponseSchema,
	vocabDeckBulkDeleteSchema,
	vocabDeckBulkGroupResponseSchema,
	vocabDeckBulkGroupSchema,
	vocabDeckCloneSchema,
	vocabDeckCreateSchema,
	vocabDeckCsvImportSchema,
	vocabDeckRenameSchema,
	vocabDeckWordsImportSchema,
	vocabGroupCreateSchema,
	vocabGroupDeleteSchema,
	vocabGroupRenameSchema,
	vocabLearnCommitSchema,
	vocabLibraryCloneSchema,
	vocabLibraryCourseSchema,
	vocabLibraryDeckSchema,
	vocabLibraryWordsResponseSchema,
	vocabOverviewSchema,
	vocabProgressOverviewResponseSchema,
	vocabRevokeSuggestionSchema,
	vocabSessionCardSchema,
	vocabSessionDataSchema,
	vocabStudentLibraryCoursesResponseSchema,
	vocabStudentLibraryDecksResponseSchema,
	vocabStudentProgressResponseSchema,
	vocabSuggestDeckSchema,
	vocabSuggestionItemSchema,
	vocabTeacherWordSchema,
	vocabWordImageGenerateSchema,
	vocabWordUpsertSchema,
} from "./contracts";

describe("vocab contracts (.strict() and boundary validation)", () => {
	it("rejects client-supplied audioKey on vocabWordUpsertSchema (red-team F3)", () => {
		const valid = vocabWordUpsertSchema.safeParse({
			deckId: "deck-1",
			word: "resilient",
			ipa: "/rɪˈzɪl.i.ənt/",
			translation: "kiên cường",
			sortOrder: 0,
		});
		expect(valid.success).toBe(true);

		const withAudioKey = vocabWordUpsertSchema.safeParse({
			deckId: "deck-1",
			word: "resilient",
			translation: "kiên cường",
			audioKey: "vocab/other-org/word/123",
		});
		expect(withAudioKey.success).toBe(false);
	});

	it("enforces strictness on vocabDeckCreateSchema", () => {
		expect(
			vocabDeckCreateSchema.safeParse({
				classId: "class-1",
				title: "Unit 1: Environment",
			}).success,
		).toBe(true);

		expect(
			vocabDeckCreateSchema.safeParse({
				classId: "class-1",
				title: "Unit 1",
				extraField: "nope",
			}).success,
		).toBe(false);
	});

	it("validates vocabOverviewSchema with strict nested decks", () => {
		const payload = {
			dueCount: 2,
			nextDueAt: 1_700_000_000_000,
			upcomingCount: 1,
			learnedCount: 10,
			matureCount: 3,
			levelDistribution: [4, 3, 2, 1, 3],
			streak: 5,
			retention: 88,
			forecast: [2, 1, 0, 3, 0, 0, 4],
			decks: [
				{
					deckId: "d1",
					title: "Academic Verbs",
					className: "IELTS 6.5",
					total: 20,
					newCount: 5,
					dueCount: 2,
				},
			],
		};
		expect(vocabOverviewSchema.safeParse(payload).success).toBe(true);
		expect(
			vocabOverviewSchema.safeParse({ ...payload, unknownKey: 1 }).success,
		).toBe(false);
	});

	it("validates vocabSessionDataSchema and rejects level out of 1..5 or pool hasAudio", () => {
		const base = {
			deck: { id: "d1", title: "Deck 1", lang: "en" },
			cards: [
				{
					id: "c1",
					wordId: "w1",
					word: "café",
					translation: "quán cà phê",
					ipa: null,
					audioKey: "vocab/org-1/w1/uuid",
					level: 1,
					isWarning: false,
					state: "new",
					intervalDays: 0,
					dueAt: 1_700_000_000_000,
					lapses: 0,
				},
			],
			pool: [
				{
					wordId: "w1",
					word: "café",
					translation: "quán cà phê",
					lang: "en",
					deckId: "d1",
				},
			],
		};
		expect(vocabSessionDataSchema.safeParse(base).success).toBe(true);

		expect(
			vocabSessionDataSchema.safeParse({
				...base,
				cards: [{ ...base.cards[0], level: 0 }],
			}).success,
		).toBe(false);

		expect(
			vocabSessionDataSchema.safeParse({
				...base,
				cards: [{ ...base.cards[0], level: 6 }],
			}).success,
		).toBe(false);

		expect(
			vocabSessionDataSchema.safeParse({
				...base,
				pool: [{ ...base.pool[0], hasAudio: true }],
			}).success,
		).toBe(false);
	});

	it("accepts large non-negative durationMs on answer and learn-commit (server clamps at VOCAB_DURATION_MAX_MS)", () => {
		const clientLogId = "550e8400-e29b-41d4-a716-446655440000";
		expect(
			vocabAnswerSchema.safeParse({
				clientLogId,
				cardId: "c1",
				correct: true,
				durationMs: 4_000_000,
			}).success,
		).toBe(true);

		expect(
			vocabLearnCommitSchema.safeParse({
				clientLogId,
				cardId: "c1",
				gradeGood: false,
				durationMs: 4_000_000,
			}).success,
		).toBe(true);

		expect(
			vocabAnswerSchema.safeParse({
				clientLogId,
				cardId: "c1",
				correct: true,
				durationMs: -1,
			}).success,
		).toBe(false);

		expect(VOCAB_DURATION_MAX_MS).toBe(3_600_000);
	});

	it("defaults hasAudio to false on vocabSessionCardSchema and documents reverse release-train strictness (#361)", () => {
		const legacyPayload = {
			id: "c1",
			wordId: "w1",
			word: "café",
			translation: "quán cà phê",
			ipa: null,
			audioKey: null,
			level: 1,
			isWarning: false,
			state: "new" as const,
			intervalDays: 0,
			dueAt: 1_700_000_000_000,
			lapses: 0,
		};
		const parsedLegacy = vocabSessionCardSchema.safeParse(legacyPayload);
		expect(parsedLegacy.success).toBe(true);
		if (parsedLegacy.success) {
			expect(parsedLegacy.data.hasAudio).toBe(false);
		}

		const parsedWithAudio = vocabSessionCardSchema.safeParse({
			...legacyPayload,
			hasAudio: true,
		});
		expect(parsedWithAudio.success).toBe(true);
		if (parsedWithAudio.success) {
			expect(parsedWithAudio.data.hasAudio).toBe(true);
		}

		// Reverse direction (#304, #361 release-train note): an older client schema
		// without `hasAudio` using `.strict()` rejects payloads containing `hasAudio`.
		const simulatedLegacyStrictSchema = z
			.object({
				id: z.string().min(1),
				wordId: z.string().min(1),
				word: z.string(),
				translation: z.string(),
				ipa: z.string().nullable(),
				audioKey: z.string().nullable(),
				level: z.number().int().min(1).max(5),
				isWarning: z.boolean(),
				state: z.enum(["new", "review"]),
				intervalDays: z.number().int().min(0),
				dueAt: z.number().int(),
				lapses: z.number().int().min(0),
			})
			.strict();
		expect(
			simulatedLegacyStrictSchema.safeParse({
				...legacyPayload,
				hasAudio: true,
			}).success,
		).toBe(false);
	});

	it("validates vocabLibraryCloneSchema boundaries (1..50 deckIds) and strictness (#361)", () => {
		expect(
			vocabLibraryCloneSchema.safeParse({
				classId: "class-1",
				deckIds: ["libdeck-1", "libdeck-2"],
			}).success,
		).toBe(true);

		expect(
			vocabLibraryCloneSchema.safeParse({
				classId: "class-1",
				deckIds: [],
			}).success,
		).toBe(false);

		const sixtyOneDecks = Array.from(
			{ length: 61 },
			(_, idx) => `libdeck-${idx + 1}`,
		);
		expect(
			vocabLibraryCloneSchema.safeParse({
				classId: "class-1",
				deckIds: sixtyOneDecks,
			}).success,
		).toBe(false);

		expect(
			vocabLibraryCloneSchema.safeParse({
				classId: "class-1",
				deckIds: ["libdeck-1"],
				groupByCourse: true,
				skipDuplicates: true,
			}).success,
		).toBe(true);

		expect(
			vocabLibraryCloneSchema.safeParse({
				classId: "class-1",
				deckIds: ["libdeck-1"],
				groupByCourse: "yes",
			}).success,
		).toBe(false);

		expect(
			vocabLibraryCloneSchema.safeParse({
				classId: "class-1",
				deckIds: ["libdeck-1"],
				extraField: true,
			}).success,
		).toBe(false);

		expect(
			vocabDeckCloneSchema.safeParse({
				classId: "class-1",
				deckIds: ["deck-1"],
				skipDuplicates: true,
			}).success,
		).toBe(true);

		expect(
			vocabDeckCloneSchema.safeParse({
				classId: "class-1",
				deckIds: ["deck-1"],
				skipDuplicates: "true",
			}).success,
		).toBe(false);

		expect(
			vocabDeckCloneSchema.safeParse({
				classId: "class-1",
				deckIds: ["deck-1"],
				groupByCourse: true,
			}).success,
		).toBe(false);
	});

	it("validates library browse schemas, teacher word audioUrl, and error codes (#361)", () => {
		expect(
			vocabLibraryCourseSchema.safeParse({
				id: "libcourse-6",
				name: "1000 TỪ CƠ BẢN",
				description: "Từ vựng thông dụng",
				target: "Mất gốc",
				deckCount: 50,
				sortOrder: 1,
			}).success,
		).toBe(true);
		expect(
			vocabLibraryCourseSchema.safeParse({
				id: "libcourse-6",
				name: "1000 TỪ CƠ BẢN",
				description: null,
				target: null,
				deckCount: 50,
				sortOrder: 1,
				extra: 1,
			}).success,
		).toBe(false);

		expect(
			vocabLibraryDeckSchema.safeParse({
				id: "libdeck-10",
				courseId: "libcourse-6",
				title: "School",
				description: "1.Trường học",
				imageUrl: null,
				wordCount: 12,
				sortOrder: 1,
			}).success,
		).toBe(true);

		expect(
			vocabLibraryWordsResponseSchema.safeParse({
				deck: { id: "libdeck-10", title: "School" },
				words: [
					{
						id: "libword-44753",
						word: "teacher",
						ipa: "/ˈtiːtʃər/",
						pos: "n",
						translation: "Giáo viên",
						sentenceVi: "Cô ấy là giáo viên",
						sentenceEn: "She is a teacher",
						pictureUrl: null,
						audioUrl:
							"https://mochien3.1-api.mochidemy.com/v3.1/audios/teacher.mp3",
						sortOrder: 1,
					},
				],
			}).success,
		).toBe(true);

		expect(
			vocabTeacherWordSchema.safeParse({
				id: "w1",
				deckId: "d1",
				word: "teacher",
				ipa: "/ˈtiːtʃər/",
				translation: "Giáo viên",
				audioKey: null,
				audioUrl:
					"https://mochien3.1-api.mochidemy.com/v3.1/audios/teacher.mp3",
				sortOrder: 0,
			}).success,
		).toBe(true);

		expect(VOCAB_ERROR_CODES.LIBRARY_COURSE_NOT_FOUND).toBe(
			"LIBRARY_COURSE_NOT_FOUND",
		);
		expect(VOCAB_ERROR_CODES.LIBRARY_DECK_NOT_FOUND).toBe(
			"LIBRARY_DECK_NOT_FOUND",
		);
		expect(VOCAB_ERROR_CODES.LIBRARY_CLONE_TOO_LARGE).toBe(
			"LIBRARY_CLONE_TOO_LARGE",
		);
	});

	it("validates independent deck creation, suggestion lifecycle, progress, and 2-way wire compatibility (#363)", () => {
		// 1) Independent deck creation & library clone (classId null or omitted -> null)
		const indepCreate = vocabDeckCreateSchema.parse({
			title: "TOEIC Essential",
		});
		expect(indepCreate.classId).toBeNull();
		expect(
			vocabDeckCreateSchema.parse({
				classId: null,
				title: "TOEIC Essential",
			}).classId,
		).toBeNull();
		expect(
			vocabLibraryCloneSchema.parse({
				deckIds: ["libdeck-10"],
			}).classId,
		).toBeNull();

		// 2) Suggest & revoke schemas
		expect(
			vocabSuggestDeckSchema.safeParse({
				deckId: "d1",
				studentId: "s1",
				note: "  Ôn trước thứ 7 nhé  ",
			}),
		).toMatchObject({
			success: true,
			data: {
				deckId: "d1",
				studentId: "s1",
				note: "Ôn trước thứ 7 nhé",
			},
		});
		expect(
			vocabSuggestDeckSchema.safeParse({
				deckId: "d1",
				studentId: "s1",
				note: "x".repeat(501),
			}).success,
		).toBe(false);
		expect(
			vocabRevokeSuggestionSchema.safeParse({ suggestionId: "sug-1" }).success,
		).toBe(true);

		// 3) 2-way compatibility on vocabOverviewSchema (RT-F4)
		const legacyOverviewPayload = {
			dueCount: 1,
			nextDueAt: null,
			upcomingCount: 0,
			learnedCount: 5,
			matureCount: 1,
			levelDistribution: [1, 2, 1, 0, 1],
			streak: 2,
			retention: 90,
			forecast: [1, 0, 0, 0, 0, 0, 0],
			decks: [
				{
					deckId: "d1",
					title: "Class Deck",
					className: "IELTS A1",
					total: 10,
					newCount: 5,
					dueCount: 1,
				},
			],
		};
		// New client schema parses old server payload using .catch() defaults
		const parsedFromLegacy = vocabOverviewSchema.parse(legacyOverviewPayload);
		expect(parsedFromLegacy.suggestions).toEqual([]);
		expect(parsedFromLegacy.streakDays).toEqual([
			false,
			false,
			false,
			false,
			false,
			false,
			false,
		]);
		expect(parsedFromLegacy.decks[0]?.source).toBe("class");
		expect(parsedFromLegacy.decks[0]?.className).toBe("IELTS A1");
		expect(parsedFromLegacy.decks[0]?.levelDistribution).toEqual([
			0, 0, 0, 0, 0,
		]);
		expect(parsedFromLegacy.decks[0]?.groupId).toBeNull();
		expect(parsedFromLegacy.decks[0]?.groupName).toBeNull();
		expect(parsedFromLegacy.decks[0]?.courseId).toBeNull();

		// Factory .catch(() => [...]) must return fresh tuple instances per parse
		const parsedFromLegacy2 = vocabOverviewSchema.parse(legacyOverviewPayload);
		expect(parsedFromLegacy2.streakDays).not.toBe(parsedFromLegacy.streakDays);
		expect(parsedFromLegacy2.decks[0]?.levelDistribution).not.toBe(
			parsedFromLegacy.decks[0]?.levelDistribution,
		);

		// New server payload with suggested deck (className: "") and suggestions[]
		// Note on single-PR release train: serverWorker deploys before lmsWorker in
		// packages/infra/alchemy.run.ts, so open legacy client bundles with .strict()
		// reject streakDays / decks[].levelDistribution until reload (accepted for --ship --beta).
		const newOverviewPayload = {
			...legacyOverviewPayload,
			streakDays: [false, true, false, true, true, false, true],
			decks: [
				{
					deckId: "d-indep",
					title: "TOEIC 600",
					className: "",
					source: "suggested" as const,
					groupId: "grp-1",
					groupName: "TOEIC Foundation",
					courseId: null,
					total: 15,
					newCount: 15,
					dueCount: 0,
					levelDistribution: [1, 2, 0, 0, 0],
				},
			],
			suggestions: [
				{
					id: "sug-1",
					deckId: "d-pending",
					title: "Academic Collocations",
					wordCount: 20,
					groupName: "IELTS Speaking",
					note: "Làm thử nhé",
					createdAt: "2026-10-19T00:00:00.000Z",
				},
			],
		};
		const parsedNew = vocabOverviewSchema.parse(newOverviewPayload);
		expect(parsedNew.streakDays).toEqual([
			false,
			true,
			false,
			true,
			true,
			false,
			true,
		]);
		expect(parsedNew.decks[0]?.source).toBe("suggested");
		expect(parsedNew.decks[0]?.className).toBe("");
		expect(parsedNew.decks[0]?.groupId).toBe("grp-1");
		expect(parsedNew.decks[0]?.groupName).toBe("TOEIC Foundation");
		expect(parsedNew.decks[0]?.courseId).toBeNull();
		expect(parsedNew.decks[0]?.levelDistribution).toEqual([1, 2, 0, 0, 0]);
		expect(parsedNew.suggestions).toHaveLength(1);
		expect(parsedNew.suggestions[0]?.groupName).toBe("IELTS Speaking");
		expect(
			vocabSuggestionItemSchema.parse({
				id: "sug-legacy",
				deckId: "d-legacy",
				title: "Legacy Suggestion",
				wordCount: 10,
				note: null,
				createdAt: "2026-10-19T00:00:00.000Z",
			}).groupName,
		).toBeNull();
		expect(
			vocabSuggestionItemSchema.parse(newOverviewPayload.suggestions[0])
				.wordCount,
		).toBe(20);

		// Document why release train matters: old strict client schema rejects unknown top-level suggestions key
		const legacyClientOverviewSchema = z
			.object({
				dueCount: z.number(),
				nextDueAt: z.number().nullable(),
				upcomingCount: z.number().nullable(),
				learnedCount: z.number(),
				matureCount: z.number(),
				levelDistribution: z.tuple([
					z.number(),
					z.number(),
					z.number(),
					z.number(),
					z.number(),
				]),
				streak: z.number(),
				retention: z.number().nullable(),
				forecast: z.tuple([
					z.number(),
					z.number(),
					z.number(),
					z.number(),
					z.number(),
					z.number(),
					z.number(),
				]),
				decks: z.array(
					z
						.object({
							deckId: z.string(),
							title: z.string(),
							className: z.string(),
							total: z.number(),
							newCount: z.number(),
							dueCount: z.number(),
						})
						.strict(),
				),
			})
			.strict();
		expect(
			legacyClientOverviewSchema.safeParse(newOverviewPayload).success,
		).toBe(false);

		// 4) Progress per-student schema
		expect(
			vocabStudentProgressResponseSchema.safeParse({
				studentId: "s1",
				decks: [
					{
						deckId: "d-indep",
						title: "TOEIC 600",
						classId: null,
						source: "suggested",
						total: 15,
						byLevel: [2, 5, 0, 0, 0],
						dueToday: 2,
						stateNew: 8,
						stateReview: 7,
						lastActivityAt: "2026-10-19T03:00:00.000Z",
					},
				],
				activity7Days: [
					{
						dateISO: "2026-10-19",
						sessions: 5,
						correct: 4,
					},
				],
			}).success,
		).toBe(true);
	});

	it("validates student library course/deck contracts, source='library' with fallback, and blocks reserved lib* prefixes on teacher create/upsert (#366)", () => {
		// 1) Block reserved prefixes on teacher deck create & word upsert
		for (const badId of [
			"libcourse-1",
			"libdeck-10",
			"libword-99",
			"LIBWORD-1",
			"LibDeck-2",
		]) {
			expect(
				vocabDeckCreateSchema.safeParse({
					id: badId,
					title: "Shadow Attempt",
				}).success,
			).toBe(false);
			expect(
				vocabWordUpsertSchema.safeParse({
					id: badId,
					deckId: "deck-1",
					word: "hello",
					translation: "xin chào",
				}).success,
			).toBe(false);
		}

		// Normal custom IDs remain valid
		expect(
			vocabDeckCreateSchema.safeParse({
				id: "deck-custom-1",
				title: "Valid Deck",
			}).success,
		).toBe(true);
		expect(
			vocabWordUpsertSchema.safeParse({
				id: "word-custom-1",
				deckId: "deck-custom-1",
				word: "hello",
				translation: "xin chào",
			}).success,
		).toBe(true);

		// 2) Student library courses response schema
		const coursesParsed = vocabStudentLibraryCoursesResponseSchema.safeParse({
			courses: [
				{
					id: "libcourse-1",
					name: "1000 Từ Cơ Bản",
					description: "Từ vựng nền tảng",
					target: "Mất gốc",
					deckCount: 50,
					wordCount: 1000,
					reviewWordCount: 20,
					learnedWordCount: 5,
					dueWordCount: 3,
					sortOrder: 0,
				},
			],
		});
		expect(coursesParsed.success).toBe(true);

		// 3) Student library decks response schema
		const decksParsed = vocabStudentLibraryDecksResponseSchema.safeParse({
			course: {
				id: "libcourse-1",
				name: "1000 Từ Cơ Bản",
				description: "Từ vựng nền tảng",
				target: "Mất gốc",
			},
			decks: [
				{
					id: "libdeck-1",
					courseId: "libcourse-1",
					title: "Bài 1: Chào hỏi",
					description: "1.Chào hỏi",
					imageUrl: null,
					wordCount: 20,
					newCount: 15,
					reviewCount: 5,
					dueCount: 2,
					learnedCount: 1,
					sortOrder: 0,
				},
			],
		});
		expect(decksParsed.success).toBe(true);

		// 4) Overview & teacher progress accept source="library" and className
		const overviewParsed = vocabOverviewSchema.safeParse({
			dueCount: 2,
			nextDueAt: 1_700_000_000_000,
			upcomingCount: 0,
			learnedCount: 1,
			matureCount: 0,
			levelDistribution: [4, 1, 0, 0, 0],
			streak: 1,
			retention: 100,
			forecast: [2, 0, 0, 0, 0, 0, 0],
			decks: [
				{
					deckId: "libdeck-1",
					title: "Bài 1: Chào hỏi",
					className: "1000 Từ Cơ Bản",
					source: "library",
					total: 20,
					newCount: 15,
					dueCount: 2,
				},
			],
			suggestions: [],
		});
		expect(overviewParsed.success).toBe(true);

		const progressParsed = vocabStudentProgressResponseSchema.safeParse({
			studentId: "s1",
			decks: [
				{
					deckId: "libdeck-1",
					title: "Bài 1: Chào hỏi",
					classId: null,
					className: "1000 Từ Cơ Bản",
					source: "library",
					total: 20,
					byLevel: [4, 1, 0, 0, 0],
					dueToday: 2,
					stateNew: 15,
					stateReview: 5,
					lastActivityAt: "2026-10-19T03:00:00.000Z",
				},
			],
			activity7Days: [],
		});
		expect(progressParsed.success).toBe(true);
		if (progressParsed.success) {
			expect(progressParsed.data.decks[0]?.className).toBe("1000 Từ Cơ Bản");
			expect(progressParsed.data.decks[0]?.source).toBe("library");
		}
	});

	it("validates lessonNumber/topic on deck create, entryType/pos/example on word upsert, and strict CSV bulk import limits", () => {
		expect(
			vocabDeckCreateSchema.safeParse({
				classId: null,
				title: "Lesson 01 – Friends & Introductions",
				lessonNumber: 1,
				topic: "Friends & Introductions",
			}).success,
		).toBe(true);

		const upsertedChunk = vocabWordUpsertSchema.safeParse({
			deckId: "deck-1",
			word: "hang out",
			entryType: "chunk",
			ipa: "/hæŋ ˈaʊt/",
			pos: "phr. v.",
			translation: "đi chơi, tụ tập",
			example: "We hang out at a café on Sundays.",
			sortOrder: 0,
		});
		expect(upsertedChunk.success).toBe(true);

		expect(
			vocabWordUpsertSchema.safeParse({
				deckId: "deck-1",
				word: "bad",
				entryType: "idiom",
			}).success,
		).toBe(false);

		expect(
			vocabDeckCsvImportSchema.safeParse({
				classId: "cl-1",
				decks: [
					{
						title: "Lesson 01 – Friends & Introductions",
						lessonNumber: 1,
						topic: "Friends & Introductions",
						words: [
							{
								word: "introduce",
								entryType: "word",
								ipa: "/ˌɪntrəˈdjuːs/",
								pos: "v.",
								translation: "giới thiệu",
								example: "Can I introduce my friend Nam?",
							},
						],
					},
				],
			}).success,
		).toBe(true);

		expect(
			vocabDeckWordsImportSchema.safeParse({
				words: [
					{
						word: "make friends with sb",
						entryType: "chunk",
						translation: "kết bạn với ai",
					},
				],
			}).success,
		).toBe(true);

		// Reject >500 total words across decks
		const bigWords = Array.from({ length: 251 }, (_, i) => ({
			word: `word${i}`,
			translation: "nghĩa",
		}));
		expect(
			vocabDeckCsvImportSchema.safeParse({
				decks: [
					{ title: "D1", words: bigWords },
					{ title: "D2", words: bigWords },
				],
			}).success,
		).toBe(false);
	});

	it("validates vocabDeckCloneSchema boundaries (1..50 deckIds), classId default, strictness, and deck clone error codes", () => {
		const defaultClass = vocabDeckCloneSchema.safeParse({
			deckIds: ["deck-1", "deck-2"],
		});
		expect(defaultClass.success).toBe(true);
		if (defaultClass.success) {
			expect(defaultClass.data.classId).toBeNull();
			expect(defaultClass.data.deckIds).toEqual(["deck-1", "deck-2"]);
		}

		expect(
			vocabDeckCloneSchema.safeParse({
				classId: "class-1",
				deckIds: ["deck-1"],
			}).success,
		).toBe(true);

		expect(
			vocabDeckCloneSchema.safeParse({
				classId: null,
				deckIds: ["deck-1"],
			}).success,
		).toBe(true);

		expect(
			vocabDeckCloneSchema.safeParse({
				classId: "",
				deckIds: ["deck-1"],
			}).success,
		).toBe(false);

		expect(
			vocabDeckCloneSchema.safeParse({
				classId: "class-1",
				deckIds: [],
			}).success,
		).toBe(false);

		expect(
			vocabDeckCloneSchema.safeParse({
				classId: "class-1",
				deckIds: [""],
			}).success,
		).toBe(false);

		const fiftyDecks = Array.from(
			{ length: 50 },
			(_, idx) => `deck-${idx + 1}`,
		);
		expect(
			vocabDeckCloneSchema.safeParse({
				classId: "class-1",
				deckIds: fiftyDecks,
			}).success,
		).toBe(true);

		const fiftyOneDecks = Array.from(
			{ length: 51 },
			(_, idx) => `deck-${idx + 1}`,
		);
		expect(
			vocabDeckCloneSchema.safeParse({
				classId: "class-1",
				deckIds: fiftyOneDecks,
			}).success,
		).toBe(false);

		expect(
			vocabDeckCloneSchema.safeParse({
				classId: "class-1",
				deckIds: ["deck-1"],
				extraField: true,
			}).success,
		).toBe(false);

		expect(VOCAB_ERROR_CODES.DECK_CLONE_TOO_LARGE).toBe(
			"VOCAB_DECK_CLONE_TOO_LARGE",
		);
		expect(VOCAB_ERROR_CODES.DECK_CLONE_DUPLICATE_DECK).toBe(
			"VOCAB_DECK_CLONE_DUPLICATE_DECK",
		);
	});

	it("validates vocab group schemas, strictness, normalizeVocabGroupName, and groupId on deck schemas", () => {
		expect(VOCAB_ERROR_CODES.GROUP_NOT_FOUND).toBe("VOCAB_GROUP_NOT_FOUND");
		expect(VOCAB_ERROR_CODES.GROUP_NAME_EXISTS).toBe("VOCAB_GROUP_NAME_EXISTS");

		// normalizeVocabGroupName handles trimming, Vietnamese casing, and NFD/NFC equivalence
		expect(normalizeVocabGroupName("  Giao Tiếp  ")).toBe("giao tiếp");
		expect(normalizeVocabGroupName("GIAO TIẾP")).toBe(
			normalizeVocabGroupName("giao tiếp"),
		);
		const nfdName = "Tiếng Việt".normalize("NFD");
		const nfcName = "TIẾNG VIỆT".normalize("NFC");
		expect(normalizeVocabGroupName(nfdName)).toBe(
			normalizeVocabGroupName(nfcName),
		);
		expect(normalizeVocabGroupName("ĐẶC BIỆT")).toBe("đặc biệt");

		// vocabGroupCreateSchema
		const created = vocabGroupCreateSchema.safeParse({
			name: "  IELTS Speaking  ",
		});
		expect(created.success).toBe(true);
		if (created.success) {
			expect(created.data.name).toBe("IELTS Speaking");
		}
		expect(
			vocabGroupCreateSchema.safeParse({ id: "grp-1", name: "TOEIC" }).success,
		).toBe(true);
		expect(vocabGroupCreateSchema.safeParse({ name: "   " }).success).toBe(
			false,
		);
		expect(
			vocabGroupCreateSchema.safeParse({ name: "a".repeat(101) }).success,
		).toBe(false);
		expect(
			vocabGroupCreateSchema.safeParse({ id: "", name: "TOEIC" }).success,
		).toBe(false);
		expect(
			vocabGroupCreateSchema.safeParse({ id: "x".repeat(129), name: "TOEIC" })
				.success,
		).toBe(false);
		expect(
			vocabGroupCreateSchema.safeParse({ name: "TOEIC", extra: true }).success,
		).toBe(false);

		// vocabGroupRenameSchema
		const renamed = vocabGroupRenameSchema.safeParse({
			groupId: "grp-1",
			name: "  Giao tiếp nâng cao  ",
		});
		expect(renamed.success).toBe(true);
		if (renamed.success) {
			expect(renamed.data.name).toBe("Giao tiếp nâng cao");
		}
		expect(
			vocabGroupRenameSchema.safeParse({ groupId: "", name: "Valid" }).success,
		).toBe(false);
		expect(
			vocabGroupRenameSchema.safeParse({ groupId: "grp-1", name: "   " })
				.success,
		).toBe(false);
		expect(
			vocabGroupRenameSchema.safeParse({
				groupId: "grp-1",
				name: "a".repeat(101),
			}).success,
		).toBe(false);
		expect(
			vocabGroupRenameSchema.safeParse({
				groupId: "grp-1",
				name: "Valid",
				extra: 1,
			}).success,
		).toBe(false);

		// vocabGroupDeleteSchema
		expect(vocabGroupDeleteSchema.safeParse({ groupId: "grp-1" }).success).toBe(
			true,
		);
		expect(vocabGroupDeleteSchema.safeParse({ groupId: "" }).success).toBe(
			false,
		);
		expect(
			vocabGroupDeleteSchema.safeParse({ groupId: "grp-1", extra: 1 }).success,
		).toBe(false);

		// groupId on vocabDeckCreateSchema
		expect(
			vocabDeckCreateSchema.safeParse({
				title: "Deck A",
				groupId: "grp-1",
			}).success,
		).toBe(true);
		expect(
			vocabDeckCreateSchema.safeParse({
				title: "Deck A",
				groupId: null,
			}).success,
		).toBe(true);
		expect(
			vocabDeckCreateSchema.safeParse({
				title: "Deck A",
				groupId: "",
			}).success,
		).toBe(false);

		// groupId on vocabDeckRenameSchema
		expect(
			vocabDeckRenameSchema.safeParse({
				deckId: "deck-1",
				title: "Deck A",
				groupId: "grp-1",
			}).success,
		).toBe(true);
		expect(
			vocabDeckRenameSchema.safeParse({
				deckId: "deck-1",
				title: "Deck A",
				groupId: null,
			}).success,
		).toBe(true);
		expect(
			vocabDeckRenameSchema.safeParse({
				deckId: "deck-1",
				title: "Deck A",
			}).success,
		).toBe(true);
		expect(
			vocabDeckRenameSchema.safeParse({
				deckId: "deck-1",
				title: "Deck A",
				groupId: "",
			}).success,
		).toBe(false);

		// groupId on vocabDeckCsvImportSchema
		expect(
			vocabDeckCsvImportSchema.safeParse({
				classId: null,
				groupId: "grp-1",
				decks: [
					{
						title: "Lesson 1",
						words: [{ word: "hello", translation: "xin chào" }],
					},
				],
			}).success,
		).toBe(true);
		expect(
			vocabDeckCsvImportSchema.safeParse({
				classId: null,
				groupId: null,
				decks: [
					{
						title: "Lesson 1",
						words: [{ word: "hello", translation: "xin chào" }],
					},
				],
			}).success,
		).toBe(true);
		expect(
			vocabDeckCsvImportSchema.safeParse({
				classId: null,
				groupId: "",
				decks: [
					{
						title: "Lesson 1",
						words: [{ word: "hello", translation: "xin chào" }],
					},
				],
			}).success,
		).toBe(false);
	});

	it("validates vocabProgressOverviewResponseSchema strictness and 30-day activity length", () => {
		const activity30Days = Array.from({ length: 30 }, (_, i) => ({
			dateISO: `2026-11-${String(i + 1).padStart(2, "0")}`,
			sessions: i % 3,
			correct: i % 3,
		}));
		const validPayload = {
			todayISO: "2026-12-01",
			scope: "class" as const,
			classId: "class-1",
			students: [
				{
					studentId: "st-1",
					name: "Nguyễn Minh Anh",
					phone: "0912345678",
					email: "anh@test.local",
					streak: 5,
					lastActivityAt: "2026-12-01T01:00:00.000Z",
					decks: [
						{
							deckId: "d-1",
							title: "IELTS Environment",
							classId: "class-1",
							className: "IELTS 6.5",
							source: "class" as const,
							total: 20,
							byLevel: [2, 3, 1, 4, 2] as [
								number,
								number,
								number,
								number,
								number,
							],
							dueToday: 3,
							stateNew: 8,
							stateReview: 12,
							lastActivityAt: "2026-12-01T01:00:00.000Z",
						},
					],
					activity30Days,
				},
			],
		};

		expect(
			vocabProgressOverviewResponseSchema.safeParse(validPayload).success,
		).toBe(true);
		expect(
			vocabProgressOverviewResponseSchema.safeParse({
				...validPayload,
				scope: "unassigned",
				classId: null,
			}).success,
		).toBe(true);
		expect(
			vocabProgressOverviewResponseSchema.safeParse({
				...validPayload,
				extraField: true,
			}).success,
		).toBe(false);
		expect(
			vocabProgressOverviewResponseSchema.safeParse({
				...validPayload,
				students: [
					{
						...validPayload.students[0],
						activity30Days: activity30Days.slice(0, 29),
					},
				],
			}).success,
		).toBe(false);
		expect(
			vocabProgressOverviewResponseSchema.safeParse({
				...validPayload,
				students: [
					{
						...validPayload.students[0],
						streak: -1,
					},
				],
			}).success,
		).toBe(false);
	});

	it("rejects client imageKey/imageUrl on vocabWordUpsertSchema and validates synonyms limits (#1149)", () => {
		const valid = vocabWordUpsertSchema.parse({
			deckId: "deck-1",
			word: "resilient",
			translation: "kiên cường",
			synonyms: ["  tough ", "TOUGH", "adaptable"],
		});
		expect(valid.synonyms).toEqual(["tough", "adaptable"]);

		expect(
			vocabWordUpsertSchema.safeParse({
				deckId: "deck-1",
				word: "resilient",
				translation: "kiên cường",
				imageKey: "vocab-img/org/w/uuid",
			}).success,
		).toBe(false);

		expect(
			vocabWordUpsertSchema.safeParse({
				deckId: "deck-1",
				word: "resilient",
				translation: "kiên cường",
				imageUrl: "https://evil.example/a.png",
			}).success,
		).toBe(false);

		expect(
			vocabWordUpsertSchema.safeParse({
				deckId: "deck-1",
				word: "resilient",
				translation: "kiên cường",
				synonyms: Array.from({ length: 11 }, (_, i) => `syn-${i}`),
			}).success,
		).toBe(false);

		expect(
			vocabWordUpsertSchema.safeParse({
				deckId: "deck-1",
				word: "resilient",
				translation: "kiên cường",
				synonyms: ["a".repeat(101)],
			}).success,
		).toBe(false);

		expect(VOCAB_ERROR_CODES.IMAGE_NOT_FOUND).toBe("VOCAB_IMAGE_NOT_FOUND");
		expect(VOCAB_ERROR_CODES.INVALID_IMAGE).toBe("VOCAB_INVALID_IMAGE");
	});

	it("validates paraphrasePairs on vocabWordUpsertSchema, vocabSessionCardSchema, and vocabTeacherWordSchema (STORY-4.1a)", () => {
		const valid = vocabWordUpsertSchema.parse({
			deckId: "deck-1",
			word: "surge",
			translation: "tăng vọt",
			paraphrasePairs: [
				{
					source: "  increase   sharply ",
					target: " surge ",
					note: "  Writing Task 1 ",
				},
				{ source: "INCREASE SHARPLY", target: "SURGE", note: "dup" },
				{ source: "rise fast", target: "soar", note: "   " },
			],
		});
		expect(valid.paraphrasePairs).toEqual([
			{
				source: "increase sharply",
				target: "surge",
				note: "Writing Task 1",
			},
			{ source: "rise fast", target: "soar" },
		]);
		expect("note" in (valid.paraphrasePairs[1] ?? {})).toBe(false);

		// Rejects self-pair A ⇄ A (case-insensitive + whitespace-collapsed)
		expect(
			vocabWordUpsertSchema.safeParse({
				deckId: "deck-1",
				word: "surge",
				translation: "tăng vọt",
				paraphrasePairs: [{ source: "big  change", target: "BIG CHANGE" }],
			}).success,
		).toBe(false);

		// Rejects > 8 pairs
		expect(
			vocabWordUpsertSchema.safeParse({
				deckId: "deck-1",
				word: "surge",
				translation: "tăng vọt",
				paraphrasePairs: Array.from({ length: 9 }, (_, i) => ({
					source: `src ${i}`,
					target: `tgt ${i}`,
				})),
			}).success,
		).toBe(false);

		// Rejects > 160 chars on source/target or > 120 chars on note
		expect(
			vocabWordUpsertSchema.safeParse({
				deckId: "deck-1",
				word: "surge",
				translation: "tăng vọt",
				paraphrasePairs: [{ source: "a".repeat(161), target: "short" }],
			}).success,
		).toBe(false);
		expect(
			vocabWordUpsertSchema.safeParse({
				deckId: "deck-1",
				word: "surge",
				translation: "tăng vọt",
				paraphrasePairs: [
					{ source: "rise", target: "climb", note: "n".repeat(121) },
				],
			}).success,
		).toBe(false);

		expect(
			vocabSessionCardSchema.safeParse({
				id: "c1",
				wordId: "w1",
				word: "surge",
				translation: "tăng vọt",
				ipa: null,
				audioKey: null,
				paraphrasePairs: [
					{ source: "increase sharply", target: "surge", note: "Task 1" },
				],
				level: 1,
				isWarning: false,
				state: "new",
				intervalDays: 0,
				dueAt: 1_700_000_000_000,
				lapses: 0,
			}).success,
		).toBe(true);
	});

	it("validates vocabDeckBulkGroupSchema and vocabDeckBulkGroupResponseSchema", () => {
		expect(VOCAB_DECK_BULK_GROUP_MAX).toBe(50);

		const parsedMove = vocabDeckBulkGroupSchema.safeParse({
			deckIds: [" deck-1 ", "deck-2"],
			groupId: " grp-1 ",
		});
		expect(parsedMove.success).toBe(true);
		if (parsedMove.success) {
			expect(parsedMove.data).toEqual({
				deckIds: ["deck-1", "deck-2"],
				groupId: "grp-1",
			});
		}

		expect(
			vocabDeckBulkGroupSchema.safeParse({
				deckIds: Array.from({ length: 50 }, (_, i) => `deck-${i}`),
				groupId: null,
			}).success,
		).toBe(true);

		expect(
			vocabDeckBulkGroupSchema.safeParse({
				deckIds: [],
				groupId: "grp-1",
			}).success,
		).toBe(false);

		expect(
			vocabDeckBulkGroupSchema.safeParse({
				deckIds: Array.from({ length: 51 }, (_, i) => `deck-${i}`),
				groupId: "grp-1",
			}).success,
		).toBe(false);

		expect(
			vocabDeckBulkGroupSchema.safeParse({
				deckIds: ["   "],
				groupId: "grp-1",
			}).success,
		).toBe(false);

		expect(
			vocabDeckBulkGroupSchema.safeParse({
				deckIds: ["a".repeat(129)],
				groupId: "grp-1",
			}).success,
		).toBe(false);

		expect(
			vocabDeckBulkGroupSchema.safeParse({
				deckIds: ["deck-1"],
				groupId: "",
			}).success,
		).toBe(false);

		expect(
			vocabDeckBulkGroupSchema.safeParse({
				deckIds: ["deck-1"],
				groupId: "b".repeat(129),
			}).success,
		).toBe(false);

		expect(
			vocabDeckBulkGroupSchema.safeParse({
				deckIds: ["deck-1"],
				groupId: null,
				extra: true,
			}).success,
		).toBe(false);

		expect(
			vocabDeckBulkGroupResponseSchema.safeParse({
				updated: 3,
				groupId: "grp-1",
			}).success,
		).toBe(true);
		expect(
			vocabDeckBulkGroupResponseSchema.safeParse({
				updated: 3,
				groupId: "grp-1",
				patch: {
					kind: "vocab-decks-group-moved",
					deckIds: ["deck-1", "deck-2", "deck-3"],
					groupId: "grp-1",
				},
			}).success,
		).toBe(true);
		expect(
			vocabDeckBulkGroupResponseSchema.safeParse({
				updated: 3,
				groupId: "grp-1",
				patch: {
					kind: "vocab-decks-group-moved",
					deckIds: [""],
					groupId: "grp-1",
				},
			}).success,
		).toBe(false);
		expect(
			vocabDeckBulkGroupResponseSchema.safeParse({
				updated: -1,
				groupId: null,
			}).success,
		).toBe(false);
		expect(
			vocabDeckBulkGroupResponseSchema.safeParse({
				updated: 1,
				groupId: null,
				extra: 1,
			}).success,
		).toBe(false);
	});

	it("validates vocabWordImageGenerateSchema and new image generation error codes (#1171)", () => {
		expect(vocabWordImageGenerateSchema.parse({})).toEqual({ force: false });
		expect(vocabWordImageGenerateSchema.parse({ force: true })).toEqual({
			force: true,
		});
		expect(
			vocabWordImageGenerateSchema.safeParse({ force: "yes" }).success,
		).toBe(false);
		expect(
			vocabWordImageGenerateSchema.safeParse({ force: false, extra: 1 })
				.success,
		).toBe(false);

		expect(VOCAB_ERROR_CODES.IMAGE_GEN_DISABLED).toBe(
			"VOCAB_IMAGE_GEN_DISABLED",
		);
		expect(VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED).toBe(
			"VOCAB_IMAGE_GEN_RATE_LIMITED",
		);
		expect(VOCAB_ERROR_CODES.IMAGE_GEN_CONTENT_BLOCKED).toBe(
			"VOCAB_IMAGE_GEN_CONTENT_BLOCKED",
		);
		expect(VOCAB_ERROR_CODES.IMAGE_GEN_FAILED).toBe("VOCAB_IMAGE_GEN_FAILED");
		expect(VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT).toBe("VOCAB_IMAGE_GEN_TIMEOUT");
		expect(VOCAB_ERROR_CODES.IMAGE_ALREADY_EXISTS).toBe(
			"VOCAB_IMAGE_ALREADY_EXISTS",
		);
	});

	it("validates vocabDeckBulkDeleteSchema and vocabDeckBulkDeleteResponseSchema", () => {
		expect(VOCAB_DECK_BULK_DELETE_MAX).toBe(50);

		const parsed = vocabDeckBulkDeleteSchema.safeParse({
			deckIds: [" deck-1 ", "deck-2"],
		});
		expect(parsed.success).toBe(true);
		if (parsed.success) {
			expect(parsed.data).toEqual({
				deckIds: ["deck-1", "deck-2"],
			});
		}

		expect(
			vocabDeckBulkDeleteSchema.safeParse({
				deckIds: Array.from({ length: 50 }, (_, i) => `deck-${i}`),
			}).success,
		).toBe(true);

		expect(vocabDeckBulkDeleteSchema.safeParse({ deckIds: [] }).success).toBe(
			false,
		);
		expect(
			vocabDeckBulkDeleteSchema.safeParse({
				deckIds: Array.from({ length: 51 }, (_, i) => `deck-${i}`),
			}).success,
		).toBe(false);
		expect(
			vocabDeckBulkDeleteSchema.safeParse({ deckIds: ["   "] }).success,
		).toBe(false);
		expect(
			vocabDeckBulkDeleteSchema.safeParse({ deckIds: ["a".repeat(129)] })
				.success,
		).toBe(false);
		expect(
			vocabDeckBulkDeleteSchema.safeParse({
				deckIds: ["deck-1"],
				extra: true,
			}).success,
		).toBe(false);

		expect(
			vocabDeckBulkDeleteResponseSchema.safeParse({ deleted: 0 }).success,
		).toBe(true);
		expect(
			vocabDeckBulkDeleteResponseSchema.safeParse({
				deleted: 2,
				patch: {
					kind: "vocab-decks-deleted",
					deckIds: ["deck-1", "deck-2"],
				},
			}).success,
		).toBe(true);
		expect(
			vocabDeckBulkDeleteResponseSchema.safeParse({
				deleted: 1,
				patch: {
					kind: "vocab-decks-deleted",
					deckIds: ["deck-1"],
					extra: true,
				},
			}).success,
		).toBe(false);
		expect(
			vocabDeckBulkDeleteResponseSchema.safeParse({ deleted: 50 }).success,
		).toBe(true);
		expect(
			vocabDeckBulkDeleteResponseSchema.safeParse({ deleted: -1 }).success,
		).toBe(false);
		expect(
			vocabDeckBulkDeleteResponseSchema.safeParse({ deleted: 1.5 }).success,
		).toBe(false);
		expect(
			vocabDeckBulkDeleteResponseSchema.safeParse({ deleted: 1, extra: true })
				.success,
		).toBe(false);
	});
});
