import { describe, expect, test } from "vitest";
import {
	QUIZ_EXPLANATION_ERROR_CODES,
	QUIZ_EXPLANATION_MAX_LENGTH,
	QuizExplanationError,
	type QuizExplanationPartInput,
} from "./generator";
import {
	createOpenAiQuizExplanationGenerator,
	createQuizExplanationGenerator,
	DEFAULT_OPENAI_EXPLANATION_MODEL,
	OPENAI_EXPLANATION_CALL_TIMEOUT_MS,
} from "./openai-generator";

function samplePart(
	overrides: Partial<QuizExplanationPartInput> = {},
): QuizExplanationPartInput {
	return {
		skill: "reading",
		part: "p1",
		type: "mcq",
		title: "An Introduction to Film Sound",
		intro: "<p>Choose the correct letter, A, B, C or D.</p>",
		passage:
			"<p>In <em>Bringing Up Baby</em>, the rapid-fire dialogue underscores the film's central comic tensions.</p>",
		transcript: "",
		optionBank: [],
		questions: [
			{
				index: 0,
				number: 4,
				stem: "What does the writer suggest about Bringing Up Baby?",
				type: "mcq",
				opts: ["Option A", "Option B", "Option C", "Option D"],
				answer: "D",
				alts: "",
			},
		],
		missingIndices: [0],
		...overrides,
	};
}

function completedResponse(content: unknown): Response {
	return Response.json({
		id: "resp_exp_1",
		status: "completed",
		output: [
			{ type: "reasoning", summary: [] },
			{
				type: "message",
				role: "assistant",
				content: [
					{
						type: "output_text",
						text:
							typeof content === "string" ? content : JSON.stringify(content),
					},
				],
			},
		],
	});
}

function recordingFetch(respond: (url: string, init: RequestInit) => Response) {
	const calls: Array<{ url: string; init: RequestInit }> = [];
	const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		calls.push({ url, init: init ?? {} });
		return respond(url, init ?? {});
	}) as typeof fetch;
	return { calls, fetchImpl };
}

const hangingFetch = (async (_input: RequestInfo | URL, init?: RequestInit) =>
	new Promise<Response>((_resolve, reject) => {
		init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
	})) as typeof fetch;

describe("createQuizExplanationGenerator gate", () => {
	test("key rỗng → undefined; có key → dùng model mặc định gpt-6-luna hoặc override", () => {
		expect(createQuizExplanationGenerator({})).toBeUndefined();
		expect(
			createQuizExplanationGenerator({ OPENAI_API_KEY: "  " }),
		).toBeUndefined();

		const def = createQuizExplanationGenerator({ OPENAI_API_KEY: "sk-test" });
		expect(def?.model).toBe("gpt-6-luna");
		expect(def?.model).toBe(DEFAULT_OPENAI_EXPLANATION_MODEL);

		const custom = createQuizExplanationGenerator({
			OPENAI_API_KEY: "sk-test",
			OPENAI_EXPLANATION_MODEL: "gpt-6-luna-custom",
		});
		expect(custom?.model).toBe("gpt-6-luna-custom");
	});
});

describe("OpenAI quiz explanation generator", () => {
	test("phần và dạng Khác không gửi id nội bộ; phần và dạng chuẩn giữ nguyên", async () => {
		const { calls, fetchImpl } = recordingFetch(() =>
			Response.json({ id: "resp_abc", status: "queued" }),
		);
		const generator = createOpenAiQuizExplanationGenerator({
			apiKey: "sk-secret",
			fetch: fetchImpl,
		});
		await generator.start(samplePart());
		await generator.start(
			samplePart({
				part: "reading_other",
				type: "other",
				questions: samplePart().questions.map((question) => ({
					...question,
					type: "other",
				})),
			}),
		);
		const [standard, other] = calls.map((call) => {
			const body = JSON.parse(String(call.init.body)) as {
				input: Array<{ content: string }>;
			};
			return body.input.map((message) => message.content).join("\n");
		});
		expect(standard).toContain("Phần: p1 · Dạng chính: mcq");
		expect(standard).toContain("dạng: mcq");
		expect(other).not.toContain("reading_other");
		expect(other).not.toContain("Dạng chính:");
		expect(other).not.toContain("dạng: other");
	});

	test("start gửi Responses API background mode với strict json_schema và model mặc định gpt-6-luna", async () => {
		const { calls, fetchImpl } = recordingFetch(() =>
			Response.json({ id: "resp_abc", status: "queued" }),
		);
		const generator = createOpenAiQuizExplanationGenerator({
			apiKey: "sk-secret",
			fetch: fetchImpl,
		});
		const id = await generator.start(samplePart());
		expect(id).toBe("resp_abc");
		expect(calls).toHaveLength(1);
		expect(calls[0]?.url).toBe("https://api.openai.com/v1/responses");
		expect(OPENAI_EXPLANATION_CALL_TIMEOUT_MS).toBe(25_000);

		const body = JSON.parse(String(calls[0]?.init.body)) as {
			model: string;
			background: boolean;
			store: boolean;
			input: Array<{ role: string; content: string }>;
			text: {
				format: {
					type: string;
					strict: boolean;
					name: string;
					schema: {
						properties: {
							explanations: {
								items: {
									required: string[];
									additionalProperties: boolean;
									properties: {
										refs: {
											items: {
												required: string[];
												additionalProperties: boolean;
												properties: {
													quote: { type: string; maxLength?: number };
													source: { enum: string[] };
												};
											};
											maxItems?: number;
										};
									};
								};
							};
						};
					};
				};
			};
		};
		expect(body.model).toBe("gpt-6-luna");
		expect(body.background).toBe(true);
		expect(body.store).toBe(true);
		expect(body.text.format.type).toBe("json_schema");
		expect(body.text.format.strict).toBe(true);
		expect(body.text.format.name).toBe("quiz_question_explanations");
		const itemSchema = body.text.format.schema.properties.explanations.items;
		expect(itemSchema.additionalProperties).toBe(false);
		expect(itemSchema.required).toEqual(["index", "explanation", "refs"]);
		expect(itemSchema.properties.refs.maxItems).toBeUndefined();
		expect(itemSchema.properties.refs.items.additionalProperties).toBe(false);
		expect(itemSchema.properties.refs.items.required).toEqual([
			"quote",
			"source",
		]);
		expect(
			itemSchema.properties.refs.items.properties.quote.maxLength,
		).toBeUndefined();
		expect(itemSchema.properties.refs.items.properties.source.enum).toEqual([
			"passage",
			"transcript",
			"question",
		]);
		const serializedPrompt = JSON.stringify(body.input);
		expect(serializedPrompt).toContain("Bringing Up Baby");
		expect(serializedPrompt).toContain("KHÔNG đưa đường link URL");
	});

	test("start gửi ngữ cảnh groups (hướng dẫn nhóm & optionBank) cho đề tổng hợp nhiều nhóm", async () => {
		const { calls, fetchImpl } = recordingFetch(() =>
			Response.json({ id: "resp_grp", status: "queued" }),
		);
		const generator = createOpenAiQuizExplanationGenerator({
			apiKey: "sk-secret",
			fetch: fetchImpl,
		});
		await generator.start(
			samplePart({
				groups: [
					{
						id: "grp-1",
						startIndex: 0,
						count: 1,
						type: "matching",
						instruction: "<p>Match each film to the director listed below.</p>",
						optionBank: ["Howard Hawks", "Billy Wilder"],
					},
				],
			}),
		);
		const serializedPrompt = String(calls[0]?.init.body);
		expect(serializedPrompt).toContain("CÁC NHÓM CÂU HỎI");
		expect(serializedPrompt).toContain("Match each film to the director");
		expect(serializedPrompt).toContain("Howard Hawks");
	});

	test("start gửi đoạn nguồn tiếng Anh của đề thư viện làm gợi ý dẫn chứng", async () => {
		const { calls, fetchImpl } = recordingFetch(() =>
			Response.json({ id: "resp_hint", status: "queued" }),
		);
		const generator = createOpenAiQuizExplanationGenerator({
			apiKey: "sk-secret",
			fetch: fetchImpl,
		});
		const input = samplePart();
		await generator.start({
			...input,
			questions: input.questions.map((q) => ({
				...q,
				sourceHint: "Foley artists record footsteps.",
			})),
		});
		expect(String(calls[0]?.init.body)).toContain(
			"Đoạn nguồn liên quan (tiếng Anh): Foley artists record footsteps.",
		);
	});

	test("poll từ chối payload thiếu câu trong expectedIndices thay vì chốt ready thiếu dữ liệu", async () => {
		const { fetchImpl } = recordingFetch(() =>
			completedResponse({
				explanations: [{ index: 0, explanation: "Chỉ trả 1 câu." }],
			}),
		);
		const generator = createOpenAiQuizExplanationGenerator({
			apiKey: "sk-secret",
			fetch: fetchImpl,
		});
		expect(await generator.poll("resp_partial", [0, 1])).toEqual({
			state: "error",
			code: QUIZ_EXPLANATION_ERROR_CODES.FAILED,
		});
	});

	test("poll chuẩn hóa kết quả, sanitize HTML/URL, lọc index ngoài danh sách, cắt tối đa độ dài và lọc ref sai", async () => {
		const longText = "a".repeat(QUIZ_EXPLANATION_MAX_LENGTH + 200);
		const { fetchImpl } = recordingFetch(() =>
			completedResponse({
				explanations: [
					{
						index: 0,
						explanation: `  <strong>${longText}</strong>  `,
						refs: [
							{ quote: "rapid-fire dialogue", source: "passage" },
							{ quote: "https://evil.example/leak", source: "passage" },
							{ quote: "bài đọc khác", source: "invalid_source" },
							{ quote: "dialogue 2", source: "passage" },
							{ quote: "dialogue 3", source: "question" },
							{ quote: "overflow ref 4", source: "passage" },
						],
					},
					{
						index: 1,
						explanation:
							'Đáp án đúng vì <a href="https://spam.example">xem thêm</a> mini-ielts.com nói "central comic tensions".',
						refs: [{ quote: "central comic tensions", source: "passage" }],
					},
					{ index: 99, explanation: "Index không hợp lệ", refs: [] },
					{ index: 2, explanation: "   ", refs: [] },
				],
			}),
		);
		const generator = createOpenAiQuizExplanationGenerator({
			apiKey: "sk-secret",
			fetch: fetchImpl,
		});
		const result = await generator.poll("resp_exp_1", [0, 1]);
		expect(result.state).toBe("ready");
		if (result.state === "ready") {
			expect(Object.keys(result.explanations)).toEqual(["0", "1"]);
			expect(result.explanations["0"]?.explanation.length).toBe(
				QUIZ_EXPLANATION_MAX_LENGTH,
			);
			expect(result.explanations["0"]?.explanation).not.toContain("<strong>");
			expect(result.explanations["0"]?.refs).toEqual([
				{ quote: "rapid-fire dialogue", source: "passage" },
				{ quote: "dialogue 2", source: "passage" },
				{ quote: "dialogue 3", source: "question" },
			]);
			expect(result.explanations["1"]?.explanation).not.toContain("<a");
			expect(result.explanations["1"]?.explanation).not.toContain(
				"spam.example",
			);
			expect(result.explanations["1"]?.explanation).not.toContain(
				"mini-ielts.com",
			);
			expect(result.explanations["1"]?.refs).toEqual([
				{ quote: "central comic tensions", source: "passage" },
			]);
		}
	});

	test("poll phân biệt lỗi tạm thời (429/500/timeout) với lỗi vĩnh viễn (400/failed)", async () => {
		const transient = createOpenAiQuizExplanationGenerator({
			apiKey: "sk",
			fetch: recordingFetch(() => new Response("rate limit", { status: 429 }))
				.fetchImpl,
		});
		expect(await transient.poll("r1", [0])).toEqual({
			state: "pending",
			transient: true,
		});

		const timedOut = createOpenAiQuizExplanationGenerator({
			apiKey: "sk",
			fetch: hangingFetch,
			timeoutMs: 10,
		});
		expect(await timedOut.poll("r1", [0])).toEqual({
			state: "pending",
			transient: true,
		});

		const badReq = createOpenAiQuizExplanationGenerator({
			apiKey: "sk",
			fetch: recordingFetch(() => new Response("bad request", { status: 400 }))
				.fetchImpl,
		});
		expect(await badReq.poll("r1", [0])).toEqual({
			state: "error",
			code: QUIZ_EXPLANATION_ERROR_CODES.FAILED,
		});

		const failedStatus = createOpenAiQuizExplanationGenerator({
			apiKey: "sk",
			fetch: recordingFetch(() => Response.json({ id: "r1", status: "failed" }))
				.fetchImpl,
		});
		expect(await failedStatus.poll("r1", [0])).toEqual({
			state: "error",
			code: QUIZ_EXPLANATION_ERROR_CODES.FAILED,
		});
	});

	test("start lỗi timeout ném QuizExplanationError TIMEOUT, không lộ key", async () => {
		const generator = createOpenAiQuizExplanationGenerator({
			apiKey: "sk-super-secret",
			fetch: hangingFetch,
			timeoutMs: 10,
		});
		const error = await generator.start(samplePart()).then(
			() => null,
			(e: unknown) => e,
		);
		expect(error).toBeInstanceOf(QuizExplanationError);
		expect((error as QuizExplanationError).code).toBe(
			QUIZ_EXPLANATION_ERROR_CODES.TIMEOUT,
		);
		expect((error as Error).message).not.toContain("sk-super-secret");
	});

	test("classify prompt và classify group format cột A, B, C... kèm ví dụ mẫu sạch, không lộ raw \\t", async () => {
		const { calls, fetchImpl } = recordingFetch(() =>
			Response.json({ id: "resp_cls", status: "queued" }),
		);
		const generator = createOpenAiQuizExplanationGenerator({
			apiKey: "sk-cls",
			fetch: fetchImpl,
		});
		await generator.start(
			samplePart({
				skill: "listening",
				part: "s1",
				type: "classify",
				transcript: "<p>say, rock</p>",
				optionBank: ["/eɪ/\tplace", "/ɒ/\thot", "/ʌ/"],
				groups: [
					{
						id: "g1",
						type: "classify",
						instruction: "<p>Sort words</p>",
						startIndex: 0,
						count: 1,
						optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
					},
				],
				questions: [
					{
						index: 0,
						number: 1,
						stem: "say",
						type: "classify",
						opts: null,
						answer: "A",
						alts: "",
					},
				],
			}),
		);
		const body = JSON.parse(String(calls[0]?.init.body)) as {
			input: Array<{ role: string; content: string }>;
		};
		const userPrompt = body.input[1]?.content ?? "";
		expect(userPrompt).toContain("A. /eɪ/ (ví dụ mẫu: place)");
		expect(userPrompt).toContain("B. /ɒ/ (ví dụ mẫu: hot)");
		expect(userPrompt).toContain("C. /ʌ/");
		expect(userPrompt).not.toContain("\t");
	});
});
