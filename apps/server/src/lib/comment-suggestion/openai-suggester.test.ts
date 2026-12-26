import { COMMENT_SUGGESTION_ERROR_CODES } from "@teacher-os/api/contracts";
import { describe, expect, test, vi } from "vitest";
import {
	COMMENT_SUGGESTION_MAX_OUTPUT_TOKENS,
	createCommentSuggester,
	createOpenAiCommentSuggester,
} from "./openai-suggester";
import { createCommentSuggestionRateLimiter } from "./rate-limit";
import {
	CommentSuggestionError,
	type GradingCommentSuggestionContext,
	type PlacementCommentSuggestionContext,
} from "./suggester";

function samplePlacementContext(): PlacementCommentSuggestionContext {
	return {
		kind: "placement",
		tone: "encouraging",
		language: "bilingual",
		maxLength: 2000,
		objective: {
			listeningPct: 75,
			vocabGrammarPct: 60,
			readingPct: 80,
			averagePct: 72,
			provisionalCefr: "B1",
		},
		writing: {
			wordCount: 145,
			excerpt: "Learning English opens many opportunities for young people.",
			overallBand: 6,
			rubric: { task: 6, coherence: 6, lexical: 6, grammar: 5.5 },
			criterionComments: { grammar: "Cần chú ý thì quá khứ đơn." },
			errorHighlights: [
				{
					category: "grammar",
					correction: "went",
					explanation: "Động từ go ở quá khứ đơn là went.",
				},
			],
		},
		speaking: {
			included: true,
			status: "uploaded",
			overallBand: 5.5,
			rubric: { fluency: 5.5, lexical: 5.5, grammar: 5, pronunciation: 6 },
			criterionComments: { fluency: "Nói tương đối trôi chảy." },
			transcriptExcerpt: "I enjoy reading books in my free time.",
			errorHighlights: [],
		},
		computedSummary: {
			cefr: "B1",
			averagePct: 68,
			recommendedCourse: "IELTS Foundation",
			speakingFloorNote: null,
		},
		existingFeedback: "",
	};
}

function sampleGradingContext(): GradingCommentSuggestionContext {
	return {
		kind: "grading",
		tone: "detailed",
		language: "vi",
		maxLength: 5000,
		skill: "speaking",
		part: "part2",
		gradingScale: "communication_100",
		promptTitle: "Ordering at a cafe",
		promptSummary: "Role-play ordering drinks politely.",
		essayExcerpt: "",
		hasSpeakingMedia: true,
		scores: { fluency: 82, lexical: 78, grammar: 75, pronunciation: 85 },
		overallFormatted: "80/100",
		teacherAnnotations: [],
		aiDraftFeedbackExcerpt: "",
		existingFeedback: "",
	};
}

describe("openai comment suggester (#1180)", () => {
	test("createCommentSuggester returns undefined when OPENAI_API_KEY is missing", () => {
		expect(createCommentSuggester({})).toBeUndefined();
		expect(createCommentSuggester({ OPENAI_API_KEY: "   " })).toBeUndefined();
		expect(
			createCommentSuggester({ OPENAI_API_KEY: "sk-test-secret" }),
		).toBeDefined();
	});

	test("sends synchronous Responses request with store=false, max_output_tokens=450, strict json_schema", async () => {
		let capturedUrl = "";
		let capturedBody: Record<string, unknown> = {};
		let capturedAuth = "";

		const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
			capturedUrl = String(input);
			capturedAuth =
				(init?.headers as Record<string, string>)?.Authorization ?? "";
			capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<
				string,
				unknown
			>;
			return new Response(
				JSON.stringify({
					id: "resp_123",
					status: "completed",
					model: "gpt-6-luna",
					output: [
						{
							type: "message",
							content: [
								{
									type: "output_text",
									text: JSON.stringify({
										comment:
											"Học viên có nền tảng Reading tốt, cần củng cố ngữ pháp.",
									}),
								},
							],
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});

		const suggester = createOpenAiCommentSuggester({
			apiKey: "sk-secret-key-never-log",
			fetch: fakeFetch,
		});

		const result = await suggester.suggest(samplePlacementContext());
		expect(result).toEqual({
			comment: "Học viên có nền tảng Reading tốt, cần củng cố ngữ pháp.",
			model: "gpt-6-luna",
		});
		expect(capturedUrl).toBe("https://api.openai.com/v1/responses");
		expect(capturedAuth).toBe("Bearer sk-secret-key-never-log");
		expect(capturedBody.store).toBe(false);
		expect(capturedBody.background).toBeUndefined();
		expect(capturedBody.max_output_tokens).toBe(
			COMMENT_SUGGESTION_MAX_OUTPUT_TOKENS,
		);
		expect(capturedBody.max_output_tokens).toBe(450);

		const messages = capturedBody.input as Array<{
			role: string;
			content: string;
		}>;
		expect(messages).toHaveLength(2);
		expect(messages[0]?.content).toContain("KHÍCH LỆ");
		expect(messages[0]?.content).toContain("SONG NGỮ");
		expect(messages[1]?.content).toContain("IELTS Foundation");
	});

	test("includes communication_100 scale details for grading context", async () => {
		let capturedUserContent = "";
		const fakeFetch: typeof fetch = vi.fn(async (_input, init) => {
			const body = JSON.parse(String(init?.body ?? "{}")) as {
				input: Array<{ role: string; content: string }>;
			};
			capturedUserContent = body.input[1]?.content ?? "";
			return new Response(
				JSON.stringify({
					status: "completed",
					model: "gpt-6-luna",
					output: [
						{
							content: [
								{
									type: "output_text",
									text: JSON.stringify({ comment: "Phát âm rõ, đạt 80/100." }),
								},
							],
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});

		const suggester = createOpenAiCommentSuggester({
			apiKey: "sk-test",
			fetch: fakeFetch,
		});
		const result = await suggester.suggest(sampleGradingContext());
		expect(result.comment).toBe("Phát âm rõ, đạt 80/100.");
		expect(capturedUserContent).toContain("Giao tiếp (thang điểm 0–100)");
		expect(capturedUserContent).toContain("80/100");
		expect(capturedUserContent).toContain("AI không nghe audio trực tiếp");
	});

	test("phần Khác không gửi id nội bộ; phần chuẩn giữ nguyên", async () => {
		const contents: string[] = [];
		const suggester = createOpenAiCommentSuggester({
			apiKey: "sk-test",
			fetch: vi.fn(async (_input, init) => {
				const body = JSON.parse(String(init?.body ?? "{}")) as {
					input: Array<{ content: string }>;
				};
				contents.push(body.input[1]?.content ?? "");
				return Response.json({
					status: "completed",
					output: [
						{
							content: [
								{
									type: "output_text",
									text: JSON.stringify({ comment: "Tốt." }),
								},
							],
						},
					],
				});
			}) as typeof fetch,
		});
		await suggester.suggest(sampleGradingContext());
		await suggester.suggest({
			...sampleGradingContext(),
			part: "speaking_other",
		});
		expect(contents[0]).toContain("Phần: part2");
		expect(contents[1]).toContain("Kỹ năng: Speaking");
		expect(contents[1]).not.toContain("speaking_other");
	});

	test("speaking grading context có transcript nạp Speaking transcript + grammar + idea và bỏ câu fallback không nghe audio", async () => {
		let capturedUserContent = "";
		const fakeFetch: typeof fetch = vi.fn(async (_input, init) => {
			const body = JSON.parse(String(init?.body ?? "{}")) as {
				input: Array<{ role: string; content: string }>;
			};
			capturedUserContent = body.input[1]?.content ?? "";
			return new Response(
				JSON.stringify({
					status: "completed",
					model: "gpt-6-luna",
					output: [
						{
							content: [
								{
									type: "output_text",
									text: JSON.stringify({
										comment: "Bài nói có ý rõ, chú ý thì quá khứ.",
									}),
								},
							],
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});

		const suggester = createOpenAiCommentSuggester({
			apiKey: "sk-test",
			fetch: fakeFetch,
		});
		const ctx: GradingCommentSuggestionContext = {
			...sampleGradingContext(),
			speakingTranscriptExcerpt:
				"I enjoy go to the coffee shop with my friends yesterday.",
			speakingGrammarIssues: [
				{
					category: "grammar",
					quote: "enjoy go",
					correction: "enjoy going",
					explanation: "Sau enjoy dùng V-ing.",
				},
			],
			speakingIdeaSuggestions: [
				{
					category: "expand",
					title: "Thêm lý do",
					suggestion: "Giải thích vì sao thích không khí quán cà phê.",
				},
			],
		};

		const result = await suggester.suggest(ctx);
		expect(result.comment).toBe("Bài nói có ý rõ, chú ý thì quá khứ.");
		expect(capturedUserContent).toContain("Transcript bài nói của học viên");
		expect(capturedUserContent).toContain("enjoy go");
		expect(capturedUserContent).toContain("enjoy going");
		expect(capturedUserContent).toContain("Thêm lý do");
		expect(capturedUserContent).not.toContain("AI không nghe audio trực tiếp");
		expect(capturedUserContent).toContain(
			"AI phân tích dựa trên transcript văn bản",
		);
	});

	test("maps upstream HTTP failure without leaking API key or raw body", async () => {
		const secretKey = "sk-super-secret-value-12345";
		const fakeFetch: typeof fetch = vi.fn(async () => {
			return new Response(
				`upstream error containing ${secretKey} and raw essay text`,
				{ status: 500 },
			);
		});
		const suggester = createOpenAiCommentSuggester({
			apiKey: secretKey,
			fetch: fakeFetch,
		});

		let caught: unknown;
		try {
			await suggester.suggest(samplePlacementContext());
		} catch (err) {
			caught = err;
		}
		expect(caught).toBeInstanceOf(CommentSuggestionError);
		expect((caught as CommentSuggestionError).code).toBe(
			COMMENT_SUGGESTION_ERROR_CODES.FAILED,
		);
		expect((caught as Error).message).not.toContain(secretKey);
		expect((caught as Error).message).not.toContain("raw essay text");
	});

	test("maps AbortError / TimeoutError to AI_COMMENT_TIMEOUT", async () => {
		const fakeFetch: typeof fetch = vi.fn(async (_input, init) => {
			return await new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => {
					const err = new Error("Aborted");
					err.name = "TimeoutError";
					reject(err);
				});
			});
		});

		const suggester = createOpenAiCommentSuggester({
			apiKey: "sk-test",
			fetch: fakeFetch,
			timeoutMs: 15,
		});

		await expect(
			suggester.suggest(samplePlacementContext()),
		).rejects.toMatchObject({
			code: COMMENT_SUGGESTION_ERROR_CODES.TIMEOUT,
		});
	});
});

describe("comment suggestion rate limiter (#1180)", () => {
	test("enforces 10 req/min/user and 30 req/hour/target with accurate Retry-After", () => {
		let nowMs = 1_000_000;
		const limiter = createCommentSuggestionRateLimiter({
			now: () => nowMs,
		});

		for (let i = 0; i < 10; i += 1) {
			expect(
				limiter.consume({ userId: "u-1", targetKey: "placement:sub-1" }),
			).toEqual({ allowed: true });
			nowMs += 1_000;
		}

		// 11th request within 60s blocked by user limit
		const userBlocked = limiter.consume({
			userId: "u-1",
			targetKey: "placement:sub-2",
		});
		expect(userBlocked).toEqual({
			allowed: false,
			scope: "user",
			retryAfterSeconds: 50,
		});

		// Advance past 60s window -> user can make more requests
		nowMs += 51_000;
		expect(
			limiter.consume({ userId: "u-1", targetKey: "placement:sub-1" }),
		).toEqual({ allowed: true });

		// Fill up target limit (already has 11 hits on placement:sub-1) using different users
		for (let i = 0; i < 19; i += 1) {
			expect(
				limiter.consume({
					userId: `u-other-${i}`,
					targetKey: "placement:sub-1",
				}),
			).toEqual({ allowed: true });
		}

		// 31st request on placement:sub-1 within 1 hour blocked by target limit
		const targetBlocked = limiter.consume({
			userId: "u-fresh",
			targetKey: "placement:sub-1",
		});
		expect(targetBlocked.allowed).toBe(false);
		if (!targetBlocked.allowed) {
			expect(targetBlocked.scope).toBe("target");
			expect(targetBlocked.retryAfterSeconds).toBeGreaterThan(3000);
		}
	});
});
