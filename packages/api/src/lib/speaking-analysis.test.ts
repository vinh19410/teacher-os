import { describe, expect, test } from "vitest";
import {
	isSpeakingAnalysisRetryableError,
	QUIZ_MEDIA_MAX_BYTES,
	quizAttemptMediaItemSchema,
	quizAttemptSummarySchema,
	quizMediaItemDeleteResponseSchema,
	quizMediaItemUploadResponseSchema,
	SPEAKING_ANALYSIS_ERROR_CODES,
	SPEAKING_AUDIO_MAX_BYTES,
	SPEAKING_CORRECTION_MAX,
	SPEAKING_EXPLANATION_MAX,
	SPEAKING_GRAMMAR_ISSUES_MAX,
	SPEAKING_IDEA_GAP_MAX,
	SPEAKING_IDEA_SAMPLE_MAX,
	SPEAKING_IDEA_SUGGESTION_MAX,
	SPEAKING_IDEA_SUGGESTIONS_MAX,
	SPEAKING_IDEA_TITLE_MAX,
	SPEAKING_MEDIA_MAX_FILES,
	SPEAKING_QUOTE_MAX,
	SPEAKING_STT_MAX_BYTES,
	SPEAKING_TRANSCRIPT_MAX,
	SPEAKING_VIDEO_INPUT_MAX_BYTES,
	SPEAKING_VIDEO_WEBAUDIO_FALLBACK_MAX_BYTES,
	type SpeakingGrammarIssue,
	type SpeakingIdeaSuggestion,
	STUDENT_MEDIA_ERROR_CODES,
	speakingAnalysisPatchInputSchema,
	speakingAnalysisSkippedFileSchema,
	speakingGrammarIssueSchema,
	speakingIdeaSuggestionSchema,
	speakingTranscriptAnalysisViewSchema,
	studentQuizDetailSchema,
	teacherSubmissionSchema,
} from "../contracts";
import {
	formatSpeakingGrammarFeedback,
	formatSpeakingIdeaFeedback,
	locateSpeakingGrammarIssues,
	locateSpeakingIdeaSuggestions,
	mergeTeacherAndAiGrammarIssues,
	mergeTeacherAndAiIdeaSuggestions,
	segmentSpeakingTranscript,
} from "./speaking-analysis";

function makeGrammar(
	overrides: Partial<SpeakingGrammarIssue> & { id: string; quote: string },
): SpeakingGrammarIssue {
	return {
		category: "grammar",
		start: null,
		end: null,
		correction: "corrected",
		explanation: "giải thích",
		source: "ai",
		...overrides,
	};
}

function makeIdea(
	overrides: Partial<SpeakingIdeaSuggestion> & { id: string; title: string },
): SpeakingIdeaSuggestion {
	return {
		category: "expand",
		currentGap: "còn ngắn",
		suggestion: "nên mở rộng thêm ví dụ cụ thể",
		samplePhrase: "",
		targetQuote: null,
		start: null,
		end: null,
		source: "ai",
		...overrides,
	};
}

describe("speaking-analysis pure helpers & contracts", () => {
	test("locateSpeakingGrammarIssues khớp chính xác, fallback không phân biệt hoa/thường, giữ thứ tự xuất hiện và lọc chồng lấn", () => {
		const transcript = "I go there yesterday and I go again today.";
		const res = locateSpeakingGrammarIssues(transcript, [
			makeGrammar({ id: "g-2", quote: "i go", correction: "I went" }),
			makeGrammar({ id: "g-1", quote: "I go", correction: "I went" }),
			makeGrammar({ id: "g-missing", quote: "never said this" }),
			makeGrammar({ id: "g-empty", quote: "   " }),
			// Chồng lấn lên span đầu tiên "I go" -> fallback tìm lần xuất hiện thứ 2 hoặc bỏ nếu trùng hết
			makeGrammar({ id: "g-overlap", quote: "go there", start: 2, end: 10 }),
		]);

		expect(res.find((i) => i.id === "g-2")?.start).toBe(0);
		expect(res.find((i) => i.id === "g-2")?.end).toBe(4);
		expect(res.find((i) => i.id === "g-1")?.start).toBe(25);
		expect(res.find((i) => i.id === "g-1")?.end).toBe(29);
		expect(res.find((i) => i.id === "g-missing")?.start).toBeNull();
		expect(res.find((i) => i.id === "g-empty")?.start).toBeNull();
		// "go there" trùng với "I go" [0, 4) trong resolve? 2 < 4 nên chồng lấn span 1, không có lần 2 -> null
		expect(res.find((i) => i.id === "g-overlap")?.start).toBeNull();
	});

	test("locateSpeakingGrammarIssues an toàn với Unicode case-folding đổi độ dài (İ / ß)", () => {
		const transcript = "İstanbul is big and I go there.";
		const res = locateSpeakingGrammarIssues(transcript, [
			makeGrammar({ id: "g-exact", quote: "I go" }),
			makeGrammar({ id: "g-case-diff", quote: "i go" }),
		]);
		expect(res.find((i) => i.id === "g-exact")?.start).toBe(20);
		expect(res.find((i) => i.id === "g-exact")?.end).toBe(24);
		// Khi lower.length !== transcript.length, không dùng fallback lower để tránh lệch UTF-16 offset
		expect(res.find((i) => i.id === "g-case-diff")?.start).toBeNull();
	});

	test("locateSpeakingIdeaSuggestions neo đúng targetQuote và giữ nguyên toàn bài khi targetQuote=null hoặc không khớp", () => {
		const transcript = "I like coffee in the morning. It wakes me up.";
		const located = locateSpeakingIdeaSuggestions(transcript, [
			makeIdea({
				id: "i-whole",
				title: "Mở rộng kết bài",
				targetQuote: null,
			}),
			makeIdea({
				id: "i-anchored",
				title: "Thêm lý do uống cà phê",
				targetQuote: "in the morning",
			}),
			makeIdea({
				id: "i-overlap",
				title: "Trùng một phần",
				targetQuote: "morning",
			}),
			makeIdea({
				id: "i-unmatched",
				title: "Không khớp trong transcript",
				targetQuote: "late at night",
			}),
		]);

		expect(located.map((i) => i.id)).toEqual([
			"i-anchored",
			"i-whole",
			"i-overlap",
			"i-unmatched",
		]);
		expect(located[0]?.start).toBe(14);
		expect(located[0]?.end).toBe(28);
		expect(located[1]?.start).toBeNull();
		expect(located[2]?.start).toBeNull();
		expect(located[3]?.start).toBeNull();
	});

	test("mergeTeacherAndAiGrammarIssues & Ideas giữ nguyên source='teacher', loại AI trùng/chồng lấn và tôn trọng giới hạn tối đa", () => {
		const transcript =
			"First sentence goes here. Second sentence talks here. Third sentence ends here.";
		const teacherGrammar = [
			makeGrammar({
				id: "g-t-1",
				quote: "First sentence goes",
				start: 0,
				end: 19,
				source: "teacher",
			}),
		];
		const aiGrammar = [
			makeGrammar({
				id: "g-ai-overlap",
				quote: "sentence goes",
				source: "ai",
			}),
			makeGrammar({
				id: "g-ai-same-quote",
				quote: "first sentence goes",
				source: "ai",
			}),
			makeGrammar({
				id: "g-ai-valid",
				quote: "Second sentence talks",
				source: "ai",
			}),
		];

		const mergedGrammar = mergeTeacherAndAiGrammarIssues(
			transcript,
			teacherGrammar,
			aiGrammar,
		);
		expect(mergedGrammar.map((g) => g.id)).toEqual(["g-t-1", "g-ai-valid"]);

		const teacherIdeas = [
			makeIdea({
				id: "i-t-1",
				title: "Ý giáo viên 1",
				targetQuote: "Second sentence",
				start: 26,
				end: 41,
				source: "teacher",
			}),
		];
		const aiIdeas = [
			makeIdea({
				id: "i-ai-dup-title",
				title: "  ý giáo viên 1 ",
				targetQuote: null,
				source: "ai",
			}),
			makeIdea({
				id: "i-ai-overlap-span",
				title: "Khác tên nhưng trùng span",
				targetQuote: "sentence talks",
				source: "ai",
			}),
			makeIdea({
				id: "i-ai-ok",
				title: "Thêm chi tiết câu 3",
				targetQuote: "Third sentence",
				source: "ai",
			}),
		];
		const mergedIdeas = mergeTeacherAndAiIdeaSuggestions(
			transcript,
			teacherIdeas,
			aiIdeas,
		);
		expect(mergedIdeas.map((i) => i.id)).toEqual(["i-t-1", "i-ai-ok"]);
	});

	test("mergeTeacherAndAiGrammarIssues bảo toàn 100% mục source='teacher' ở cuối transcript khi tổng vượt trần 60", () => {
		const words = Array.from(
			{ length: 65 },
			(_, i) => `word${String(i).padStart(2, "0")}`,
		);
		const transcript = words.join(" ");

		const aiGrammar = words.slice(0, 60).map((word, i) =>
			makeGrammar({
				id: `g-ai-${i}`,
				quote: word,
				source: "ai",
			}),
		);
		const teacherGrammar: SpeakingGrammarIssue[] = [
			...words.slice(60, 64).map((word, i) =>
				makeGrammar({
					id: `g-teacher-tail-${i}`,
					quote: word,
					source: "teacher",
				}),
			),
			makeGrammar({
				id: "g-teacher-unanchored",
				quote: "missing quote not in transcript",
				source: "teacher",
			}),
		];

		const merged = mergeTeacherAndAiGrammarIssues(
			transcript,
			teacherGrammar,
			aiGrammar,
		);

		expect(merged.length).toBe(SPEAKING_GRAMMAR_ISSUES_MAX);
		expect(merged.length).toBeLessThanOrEqual(SPEAKING_GRAMMAR_ISSUES_MAX);

		for (const t of teacherGrammar) {
			expect(merged.some((item) => item.id === t.id)).toBe(true);
		}
		const keptAi = merged.filter((item) => item.source === "ai");
		expect(keptAi).toHaveLength(
			SPEAKING_GRAMMAR_ISSUES_MAX - teacherGrammar.length,
		);
		expect(keptAi.map((item) => item.id)).toEqual(
			Array.from(
				{ length: SPEAKING_GRAMMAR_ISSUES_MAX - teacherGrammar.length },
				(_, i) => `g-ai-${i}`,
			),
		);

		const anchoredStarts = merged
			.map((item) => item.start)
			.filter((s): s is number => s !== null);
		for (let i = 1; i < anchoredStarts.length; i += 1) {
			const prev = anchoredStarts[i - 1];
			const curr = anchoredStarts[i];
			if (prev === undefined || curr === undefined) {
				throw new Error("unexpected undefined start");
			}
			expect(curr).toBeGreaterThanOrEqual(prev);
		}
		expect(merged.at(-1)?.id).toBe("g-teacher-unanchored");
		expect(merged.at(-1)?.start).toBeNull();
	});

	test("mergeTeacherAndAiIdeaSuggestions bảo toàn 100% mục source='teacher' (kể cả whole-answer targetQuote=null) khi tổng vượt trần 20", () => {
		const phrases = Array.from(
			{ length: 25 },
			(_, i) => `phrase${String(i).padStart(2, "0")}`,
		);
		const transcript = phrases.join(" ");

		const aiIdeas = phrases.slice(0, 20).map((phrase, i) =>
			makeIdea({
				id: `i-ai-${i}`,
				title: `AI Idea ${i}`,
				targetQuote: phrase,
				source: "ai",
			}),
		);
		const teacherIdeas: SpeakingIdeaSuggestion[] = [
			makeIdea({
				id: "i-teacher-tail",
				title: "Teacher Tail Note",
				targetQuote: phrases[24] ?? null,
				source: "teacher",
			}),
			makeIdea({
				id: "i-teacher-whole-1",
				title: "Whole Answer Note 1",
				targetQuote: null,
				start: null,
				end: null,
				source: "teacher",
			}),
			makeIdea({
				id: "i-teacher-whole-2",
				title: "Whole Answer Note 2",
				targetQuote: null,
				start: null,
				end: null,
				source: "teacher",
			}),
			makeIdea({
				id: "i-teacher-whole-3",
				title: "Whole Answer Note 3",
				targetQuote: null,
				start: null,
				end: null,
				source: "teacher",
			}),
		];

		const merged = mergeTeacherAndAiIdeaSuggestions(
			transcript,
			teacherIdeas,
			aiIdeas,
		);

		expect(merged.length).toBe(SPEAKING_IDEA_SUGGESTIONS_MAX);
		expect(merged.length).toBeLessThanOrEqual(SPEAKING_IDEA_SUGGESTIONS_MAX);

		for (const t of teacherIdeas) {
			expect(merged.some((item) => item.id === t.id)).toBe(true);
		}
		const keptAi = merged.filter((item) => item.source === "ai");
		expect(keptAi).toHaveLength(
			SPEAKING_IDEA_SUGGESTIONS_MAX - teacherIdeas.length,
		);
		expect(keptAi.map((item) => item.id)).toEqual(
			Array.from(
				{ length: SPEAKING_IDEA_SUGGESTIONS_MAX - teacherIdeas.length },
				(_, i) => `i-ai-${i}`,
			),
		);

		const anchoredStarts = merged
			.map((item) => item.start)
			.filter((s): s is number => s !== null);
		for (let i = 1; i < anchoredStarts.length; i += 1) {
			const prev = anchoredStarts[i - 1];
			const curr = anchoredStarts[i];
			if (prev === undefined || curr === undefined) {
				throw new Error("unexpected undefined start");
			}
			expect(curr).toBeGreaterThanOrEqual(prev);
		}
		expect(merged.slice(-3).map((item) => item.id)).toEqual([
			"i-teacher-whole-1",
			"i-teacher-whole-2",
			"i-teacher-whole-3",
		]);
		expect(merged.slice(-3).every((item) => item.start === null)).toBe(true);
	});

	test("segmentSpeakingTranscript chia phân đoạn atomic hỗ trợ giao cắt grammar + idea và gắn badge cuối span", () => {
		const transcript = "I go to school with my friend yesterday.";
		// grammar: "go to school" [2, 14)
		// idea: "school with my friend" [8, 29)
		const grammar = [
			makeGrammar({ id: "g-1", quote: "go to school", start: 2, end: 14 }),
			makeGrammar({ id: "g-bad", quote: "bad", start: 99, end: 120 }),
		];
		const ideas = [
			makeIdea({
				id: "i-1",
				title: "Chi tiết về bạn",
				targetQuote: "school with my friend",
				start: 8,
				end: 29,
			}),
		];

		const segments = segmentSpeakingTranscript(transcript, grammar, ideas);
		expect(segments.map((s) => s.text).join("")).toBe(transcript);

		const atomicTexts = segments.map((s) => ({
			text: s.text,
			hasG: s.grammar !== null,
			hasI: s.idea !== null,
			overlap: s.overlap,
			gEnd: s.grammarEnd?.n ?? null,
			iEnd: s.ideaEnd?.n ?? null,
		}));

		expect(atomicTexts).toEqual([
			{
				text: "I ",
				hasG: false,
				hasI: false,
				overlap: false,
				gEnd: null,
				iEnd: null,
			},
			{
				text: "go to ",
				hasG: true,
				hasI: false,
				overlap: false,
				gEnd: null,
				iEnd: null,
			},
			{
				text: "school",
				hasG: true,
				hasI: true,
				overlap: true,
				gEnd: 1,
				iEnd: null,
			},
			{
				text: " with my friend",
				hasG: false,
				hasI: true,
				overlap: false,
				gEnd: null,
				iEnd: 1,
			},
			{
				text: " yesterday.",
				hasG: false,
				hasI: false,
				overlap: false,
				gEnd: null,
				iEnd: null,
			},
		]);
	});

	test("formatSpeakingGrammarFeedback & formatSpeakingIdeaFeedback theo đúng định dạng ux-spec §3.4", () => {
		expect(
			formatSpeakingGrammarFeedback({
				quote: "I go",
				correction: "I went",
				explanation: "Quá khứ đơn",
			}),
		).toBe('- Ngữ pháp: "I go" → "I went" (Quá khứ đơn)');

		expect(
			formatSpeakingGrammarFeedback({
				quote: "I go",
				correction: "I went",
				explanation: "",
			}),
		).toBe('- Ngữ pháp: "I go" → "I went"');

		expect(
			formatSpeakingGrammarFeedback({
				quote: "I go",
				correction: "",
				explanation: "Cần chia thì phù hợp.",
			}),
		).toBe('- Ngữ pháp ("I go"): Cần chia thì phù hợp.');

		expect(
			formatSpeakingIdeaFeedback({
				title: "Thêm lý do",
				suggestion: "Nêu cảm xúc cá nhân.",
				samplePhrase: "It helps me unwind.",
			}),
		).toBe(
			'- Mở rộng ý (Thêm lý do): Nêu cảm xúc cá nhân.\n  Mẫu câu gợi ý: "It helps me unwind."',
		);

		expect(
			formatSpeakingIdeaFeedback({
				title: "Thêm ví dụ",
				suggestion: "Kể 1 kỷ niệm cụ thể.",
				samplePhrase: "",
			}),
		).toBe("- Mở rộng ý (Thêm ví dụ): Kể 1 kỷ niệm cụ thể.");
	});

	test("isSpeakingAnalysisRetryableError & Zod contracts", () => {
		expect(
			isSpeakingAnalysisRetryableError(SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT),
		).toBe(true);
		expect(
			isSpeakingAnalysisRetryableError(SPEAKING_ANALYSIS_ERROR_CODES.FAILED),
		).toBe(true);
		expect(
			isSpeakingAnalysisRetryableError(
				SPEAKING_ANALYSIS_ERROR_CODES.RATE_LIMITED,
			),
		).toBe(true);
		expect(
			isSpeakingAnalysisRetryableError(
				SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING,
			),
		).toBe(true);
		expect(
			isSpeakingAnalysisRetryableError(
				SPEAKING_ANALYSIS_ERROR_CODES.NO_TRANSCRIPT,
			),
		).toBe(true);
		expect(
			isSpeakingAnalysisRetryableError(
				SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
			),
		).toBe(false);
		expect(
			isSpeakingAnalysisRetryableError(
				SPEAKING_ANALYSIS_ERROR_CODES.UNSUPPORTED_MEDIA,
			),
		).toBe(false);
		expect(
			isSpeakingAnalysisRetryableError(
				SPEAKING_ANALYSIS_ERROR_CODES.NO_AUDIO_TRACK,
			),
		).toBe(false);
		expect(
			isSpeakingAnalysisRetryableError(
				SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED,
			),
		).toBe(false);
		expect(
			isSpeakingAnalysisRetryableError(
				SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_TOO_LARGE,
			),
		).toBe(false);
		expect(
			isSpeakingAnalysisRetryableError(SPEAKING_ANALYSIS_ERROR_CODES.DISABLED),
		).toBe(false);
		expect(
			isSpeakingAnalysisRetryableError(SPEAKING_ANALYSIS_ERROR_CODES.LOCKED),
		).toBe(false);
		expect(isSpeakingAnalysisRetryableError(null)).toBe(false);

		// Strict unknown key & empty correction+explanation rejected
		expect(
			speakingAnalysisPatchInputSchema.safeParse({
				grammarIssues: [
					makeGrammar({
						id: "g-1",
						quote: "I go",
						correction: "",
						explanation: "",
					}),
				],
			}).success,
		).toBe(false);

		expect(
			speakingAnalysisPatchInputSchema.safeParse({
				grammarIssues: [
					makeGrammar({
						id: "g-1",
						quote: "I go",
						correction: "I went",
						explanation: "",
					}),
				],
			}).success,
		).toBe(true);

		expect(
			speakingAnalysisPatchInputSchema.safeParse({
				grammarIssues: [
					makeGrammar({
						id: "g-1",
						quote: "I go",
						correction: "",
						explanation: "Sai thì",
					}),
				],
			}).success,
		).toBe(true);

		expect(speakingAnalysisPatchInputSchema.safeParse({}).success).toBe(false);

		// Idea cannot have offsets when targetQuote is null
		expect(
			speakingIdeaSuggestionSchema.safeParse({
				id: "i-1",
				title: "Ý tưởng",
				suggestion: "Mở rộng",
				targetQuote: null,
				start: 0,
				end: 5,
			}).success,
		).toBe(false);

		// Strict mode rejects unknown keys
		expect(
			speakingGrammarIssueSchema.safeParse({
				...makeGrammar({ id: "g-1", quote: "go" }),
				extraField: 123,
			}).success,
		).toBe(false);

		// Enforce character & array max limits
		expect(
			speakingGrammarIssueSchema.safeParse(
				makeGrammar({
					id: "g-1",
					quote: "a".repeat(SPEAKING_QUOTE_MAX + 1),
				}),
			).success,
		).toBe(false);
		expect(
			speakingGrammarIssueSchema.safeParse(
				makeGrammar({
					id: "g-1",
					quote: "a",
					correction: "b".repeat(SPEAKING_CORRECTION_MAX + 1),
				}),
			).success,
		).toBe(false);
		expect(
			speakingGrammarIssueSchema.safeParse(
				makeGrammar({
					id: "g-1",
					quote: "a",
					explanation: "c".repeat(SPEAKING_EXPLANATION_MAX + 1),
				}),
			).success,
		).toBe(false);
		expect(
			speakingIdeaSuggestionSchema.safeParse(
				makeIdea({
					id: "i-1",
					title: "t".repeat(SPEAKING_IDEA_TITLE_MAX + 1),
				}),
			).success,
		).toBe(false);
		expect(
			speakingIdeaSuggestionSchema.safeParse(
				makeIdea({
					id: "i-1",
					title: "t",
					currentGap: "g".repeat(SPEAKING_IDEA_GAP_MAX + 1),
				}),
			).success,
		).toBe(false);
		expect(
			speakingIdeaSuggestionSchema.safeParse(
				makeIdea({
					id: "i-1",
					title: "t",
					suggestion: "s".repeat(SPEAKING_IDEA_SUGGESTION_MAX + 1),
				}),
			).success,
		).toBe(false);
		expect(
			speakingIdeaSuggestionSchema.safeParse(
				makeIdea({
					id: "i-1",
					title: "t",
					samplePhrase: "p".repeat(SPEAKING_IDEA_SAMPLE_MAX + 1),
				}),
			).success,
		).toBe(false);

		expect(
			speakingAnalysisPatchInputSchema.safeParse({
				grammarIssues: Array.from(
					{ length: SPEAKING_GRAMMAR_ISSUES_MAX + 1 },
					(_, i) => makeGrammar({ id: `g-${i}`, quote: "go" }),
				),
			}).success,
		).toBe(false);

		expect(
			speakingAnalysisPatchInputSchema.safeParse({
				ideaSuggestions: Array.from(
					{ length: SPEAKING_IDEA_SUGGESTIONS_MAX + 1 },
					(_, i) => makeIdea({ id: `i-${i}`, title: "T" }),
				),
			}).success,
		).toBe(false);
	});

	test("speaking multi-upload constants & wire contracts match reconciled-decisions", () => {
		expect(SPEAKING_MEDIA_MAX_FILES).toBe(10);
		expect(SPEAKING_AUDIO_MAX_BYTES).toBe(50 * 1024 * 1024);
		expect(SPEAKING_STT_MAX_BYTES).toBe(25 * 1024 * 1024);
		expect(SPEAKING_VIDEO_INPUT_MAX_BYTES).toBe(200 * 1024 * 1024);
		expect(SPEAKING_VIDEO_WEBAUDIO_FALLBACK_MAX_BYTES).toBe(100 * 1024 * 1024);
		expect(QUIZ_MEDIA_MAX_BYTES).toBe(50 * 1024 * 1024);
		expect(SPEAKING_TRANSCRIPT_MAX).toBe(40_000);
		expect(STUDENT_MEDIA_ERROR_CODES).toEqual({
			ATTEMPT_SUBMITTED: "ATTEMPT_SUBMITTED",
			MEDIA_CONFLICT: "MEDIA_CONFLICT",
			MEDIA_LIMIT_EXCEEDED: "MEDIA_LIMIT_EXCEEDED",
			MEDIA_REQUIRED: "MEDIA_REQUIRED",
		});

		const item = {
			id: "m-1",
			position: 1,
			name: "part1.mp3",
			type: "audio/mpeg",
			size: 1024,
			uploadedAt: "2026-12-17T00:00:00.000Z",
		};
		expect(quizAttemptMediaItemSchema.safeParse(item).success).toBe(true);
		expect(
			quizAttemptMediaItemSchema.safeParse({ ...item, position: 0 }).success,
		).toBe(false);

		expect(
			quizMediaItemUploadResponseSchema.safeParse({
				item,
				media: {
					name: item.name,
					type: item.type,
					size: item.size,
					uploadedAt: item.uploadedAt,
				},
				count: 1,
			}).success,
		).toBe(true);
		expect(
			quizMediaItemDeleteResponseSchema.safeParse({
				ok: true,
				media: null,
				count: 0,
			}).success,
		).toBe(true);

		const skipped = {
			mediaId: "m-2",
			position: 3,
			ordinal: 2,
			name: "big.wav",
			size: 35 * 1024 * 1024,
			reason: "media_too_large" as const,
		};
		expect(speakingAnalysisSkippedFileSchema.safeParse(skipped).success).toBe(
			true,
		);
		expect(
			speakingAnalysisSkippedFileSchema.safeParse({
				mediaId: "m-2",
				position: 3,
				name: "big.wav",
				size: 100,
				reason: "media_too_large",
			}).success,
		).toBe(false);

		const viewOk = speakingTranscriptAnalysisViewSchema.safeParse({
			status: "ready",
			transcript: "[File 1]\nHello",
			wordCount: 1,
			grammarIssues: [],
			ideaSuggestions: [],
			errorCode: null,
			startedAt: "2026-12-17T00:00:00.000Z",
			completedAt: "2026-12-17T00:00:05.000Z",
			updatedAt: "2026-12-17T00:00:05.000Z",
			skippedFiles: [skipped],
		});
		expect(viewOk.success).toBe(true);

		// Confirm optional mediaItems accepted on all DTOs
		expect(
			studentQuizDetailSchema.shape.attempt.safeParse({
				id: "att-1",
				status: "in_progress",
				answers: {},
				media: null,
				mediaItems: [item],
			}).success,
		).toBe(true);
		expect(
			quizAttemptSummarySchema.shape.mediaItems.safeParse([item]).success,
		).toBe(true);
		expect(
			teacherSubmissionSchema.shape.mediaItems.safeParse([item]).success,
		).toBe(true);
	});
});
