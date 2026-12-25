import { SPEAKING_ANALYSIS_ERROR_CODES } from "@teacher-os/api/contracts";
import { describe, expect, test, vi } from "vitest";
import { SpeakingAnalysisError } from "./analyzer";
import {
	createOpenAiSpeakingAnalyzer,
	createSpeakingTranscriptAnalyzer,
} from "./openai-analyzer";

describe("openai speaking transcript analyzer", () => {
	test("createSpeakingTranscriptAnalyzer gate chỉ theo OPENAI_API_KEY (độc lập AI_ENABLED) & dùng model mặc định gpt-4o-transcribe / gpt-6-luna", () => {
		expect(createSpeakingTranscriptAnalyzer({})).toBeUndefined();
		expect(
			createSpeakingTranscriptAnalyzer({ OPENAI_API_KEY: "   " }),
		).toBeUndefined();

		const defaultAnalyzer = createSpeakingTranscriptAnalyzer({
			OPENAI_API_KEY: "sk-test-key",
		});
		expect(defaultAnalyzer).toBeDefined();
		expect(defaultAnalyzer?.transcribeModel).toBe("gpt-4o-transcribe");
		expect(defaultAnalyzer?.analysisModel).toBe("gpt-6-luna");

		const customAnalyzer = createSpeakingTranscriptAnalyzer({
			OPENAI_API_KEY: "sk-test-key",
			OPENAI_TRANSCRIBE_MODEL: "whisper-custom",
			OPENAI_GRADING_MODEL: "gpt-custom",
		});
		expect(customAnalyzer?.transcribeModel).toBe("whisper-custom");
		expect(customAnalyzer?.analysisModel).toBe("gpt-custom");
	});

	test("transcribe gửi multipart FormData với filename ẩn danh, trả transcript chuẩn và map rỗng -> NO_TRANSCRIPT", async () => {
		let capturedUrl = "";
		let capturedAuth = "";
		const captured: { form: FormData | null } = { form: null };

		const fakeFetch: typeof fetch = vi.fn(async (input, init) => {
			capturedUrl = String(input);
			capturedAuth =
				(init?.headers as Record<string, string>)?.Authorization ?? "";
			captured.form = (init?.body as FormData) ?? null;
			return new Response(
				JSON.stringify({ text: "  Hello I go to coffee shop.  " }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});

		const analyzer = createOpenAiSpeakingAnalyzer({
			apiKey: "sk-secret",
			fetch: fakeFetch,
		});
		const text = await analyzer.transcribe({
			bytes: new Uint8Array([1, 2, 3]),
			mime: "audio/mpeg",
			filename: "speaking.mp3",
		});

		expect(text).toBe("Hello I go to coffee shop.");
		expect(capturedUrl).toBe("https://api.openai.com/v1/audio/transcriptions");
		expect(capturedAuth).toBe("Bearer sk-secret");
		expect(captured.form).toBeInstanceOf(FormData);
		const fileField = captured.form?.get("file") as File | null;
		expect(fileField?.name).toBe("speaking.mp3");
		expect(captured.form?.get("model")).toBe("gpt-4o-transcribe");
		expect(captured.form?.get("language")).toBe("en");

		// Empty transcript -> NO_TRANSCRIPT
		const emptyFetch: typeof fetch = vi.fn(async () => {
			return new Response(JSON.stringify({ text: "   " }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		});
		const emptyAnalyzer = createOpenAiSpeakingAnalyzer({
			apiKey: "sk-secret",
			fetch: emptyFetch,
		});
		await expect(
			emptyAnalyzer.transcribe({
				bytes: new Uint8Array([1, 2, 3]),
				mime: "audio/webm",
				filename: "speaking.webm",
			}),
		).rejects.toMatchObject({
			code: SPEAKING_ANALYSIS_ERROR_CODES.NO_TRANSCRIPT,
		});
	});

	test("transcribe hủy error body & không leak API key khi HTTP error hoặc timeout", async () => {
		const secretKey = "sk-very-secret-openai-key";
		let cancelCalled = false;
		const errorStream = new ReadableStream<Uint8Array>({
			cancel() {
				cancelCalled = true;
			},
		});
		const errRes = new Response(errorStream, { status: 500 });
		const fakeFetch: typeof fetch = vi.fn(async () => errRes);

		const analyzer = createOpenAiSpeakingAnalyzer({
			apiKey: secretKey,
			fetch: fakeFetch,
		});
		let caught: unknown;
		try {
			await analyzer.transcribe({
				bytes: new Uint8Array([1, 2]),
				mime: "audio/mpeg",
				filename: "speaking.mp3",
			});
		} catch (err) {
			caught = err;
		}
		expect(cancelCalled).toBe(true);
		expect(caught).toBeInstanceOf(SpeakingAnalysisError);
		expect((caught as SpeakingAnalysisError).code).toBe(
			SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
		);
		expect((caught as Error).message).not.toContain(secretKey);

		// Timeout -> TIMEOUT
		const slowFetch: typeof fetch = vi.fn(async (_input, init) => {
			return await new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => {
					const err = new Error("Timeout");
					err.name = "TimeoutError";
					reject(err);
				});
			});
		});
		const timeoutAnalyzer = createOpenAiSpeakingAnalyzer({
			apiKey: secretKey,
			fetch: slowFetch,
			timeoutMs: 15,
		});
		await expect(
			timeoutAnalyzer.transcribe({
				bytes: new Uint8Array([1, 2]),
				mime: "audio/mpeg",
				filename: "speaking.mp3",
			}),
		).rejects.toMatchObject({
			code: SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT,
		});
	});

	test("startAnalysis gửi Responses API background=true store=true, strict json_schema đủ 6 field idea, 0 PII cho cả IELTS & communication_100", async () => {
		let capturedBody: Record<string, unknown> = {};
		const fakeFetch: typeof fetch = vi.fn(async (_input, init) => {
			capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<
				string,
				unknown
			>;
			return new Response(
				JSON.stringify({ id: "resp_spk_1", status: "queued" }),
				{
					status: 200,
					headers: { "Content-Type": "application/json" },
				},
			);
		});

		const analyzer = createOpenAiSpeakingAnalyzer({
			apiKey: "sk-test",
			fetch: fakeFetch,
		});
		const id = await analyzer.startAnalysis({
			gradingScale: "communication_100",
			title: "Ordering coffee",
			part: "part2",
			promptParts: [
				{
					part: "part2",
					title: "Cafe roleplay",
					prompt: "Order drinks politely",
					cueTopic: "At a coffee shop",
					cuePoints: "Size; sugar",
					wordBank: ["iced latte", "less sugar"],
				},
			],
			transcript: "Hello I would like order a coffee please.",
		});

		expect(id).toBe("resp_spk_1");
		expect(capturedBody.background).toBe(true);
		expect(capturedBody.store).toBe(true);
		expect(capturedBody.model).toBe("gpt-6-luna");

		const textFmt = (
			capturedBody.text as {
				format: {
					strict: boolean;
					name: string;
					schema: {
						properties: {
							ideaSuggestions: {
								items: { required: string[] };
							};
						};
					};
				};
			}
		).format;
		expect(textFmt.strict).toBe(true);
		expect(textFmt.name).toBe("speaking_transcript_analysis");
		expect(textFmt.schema.properties.ideaSuggestions.items.required).toEqual([
			"category",
			"title",
			"currentGap",
			"suggestion",
			"samplePhrase",
			"targetQuote",
		]);

		const messages = capturedBody.input as Array<{
			role: string;
			content: string;
		}>;
		expect(messages[0]?.content).toContain("Thang chấm Giao tiếp (0–100)");
		expect(messages[1]?.content).toContain("iced latte");
		expect(messages[1]?.content).toContain(
			"Hello I would like order a coffee please.",
		);

		// Verify IELTS context too (zero PII)
		await analyzer.startAnalysis({
			gradingScale: "ielts",
			title: "Describe a park",
			part: "part2",
			promptParts: [
				{
					part: "part2",
					prompt: "Describe a park you enjoy visiting.",
					cueTopic: "A public park",
					cuePoints: "Where; Why",
					wordBank: [],
				},
			],
			transcript: "I visit a park near my house.",
		});
		const ieltsMessages = capturedBody.input as Array<{
			role: string;
			content: string;
		}>;
		expect(ieltsMessages[0]?.content).toContain("Thang chấm IELTS Speaking");
		expect(ieltsMessages[1]?.content).toContain("A public park");
		expect(ieltsMessages[1]?.content).toContain("Phần mặc định: part2");

		// Phần "Khác" không gửi id nội bộ.
		await analyzer.startAnalysis({
			gradingScale: "ielts",
			title: "Introduce your school",
			part: "speaking_other",
			promptParts: [
				{
					part: "speaking_other",
					prompt: "Introduce your school.",
					cueTopic: "",
					cuePoints: "",
					wordBank: [],
				},
			],
			transcript: "My school is big.",
		});
		const otherMessages = JSON.stringify(capturedBody.input);
		expect(otherMessages).toContain("Introduce your school.");
		expect(otherMessages).not.toContain("speaking_other");
	});

	test("poll xử lý đủ queued/in_progress -> pending, 429/5xx -> transient pending, 400/failed/invalid JSON -> error, completed -> result đã locate", async () => {
		const transcript = "I really enjoy go to the coffee shop yesterday.";
		let scenario:
			| "queued"
			| "http429"
			| "http500"
			| "http400"
			| "failed"
			| "badjson"
			| "completed" = "queued";

		const fakeFetch: typeof fetch = vi.fn(async () => {
			if (scenario === "queued") {
				return new Response(JSON.stringify({ status: "in_progress" }), {
					status: 200,
				});
			}
			if (scenario === "http429") {
				return new Response("rate limit", { status: 429 });
			}
			if (scenario === "http500") {
				return new Response("upstream error", { status: 500 });
			}
			if (scenario === "http400") {
				return new Response("bad request", { status: 400 });
			}
			if (scenario === "failed") {
				return new Response(JSON.stringify({ status: "failed" }), {
					status: 200,
				});
			}
			if (scenario === "badjson") {
				return new Response(
					JSON.stringify({
						status: "completed",
						output: [{ content: [{ type: "output_text", text: "not-json" }] }],
					}),
					{ status: 200 },
				);
			}
			return new Response(
				JSON.stringify({
					status: "completed",
					output: [
						{
							content: [
								{
									type: "output_text",
									text: JSON.stringify({
										grammarIssues: [
											{
												category: "grammar",
												quote: "go",
												correction: "going",
												explanation: "Sau enjoy dùng V-ing.",
											},
										],
										ideaSuggestions: [
											{
												category: "expand",
												title: "Thêm chi tiết",
												currentGap: "Chưa nói uống món gì.",
												suggestion: "Kể tên đồ uống yêu thích.",
												samplePhrase: "I usually order an iced latte.",
												targetQuote: "the coffee shop",
											},
										],
									}),
								},
							],
						},
					],
				}),
				{ status: 200 },
			);
		});

		const analyzer = createOpenAiSpeakingAnalyzer({
			apiKey: "sk-test",
			fetch: fakeFetch,
		});

		scenario = "queued";
		expect(await analyzer.poll("resp-1", transcript)).toEqual({
			state: "pending",
		});

		scenario = "http429";
		expect(await analyzer.poll("resp-1", transcript)).toEqual({
			state: "pending",
			transient: true,
		});

		scenario = "http500";
		expect(await analyzer.poll("resp-1", transcript)).toEqual({
			state: "pending",
			transient: true,
		});

		scenario = "http400";
		expect(await analyzer.poll("resp-1", transcript)).toEqual({
			state: "error",
			code: SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
		});

		scenario = "failed";
		expect(await analyzer.poll("resp-1", transcript)).toEqual({
			state: "error",
			code: SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
		});

		scenario = "badjson";
		expect(await analyzer.poll("resp-1", transcript)).toEqual({
			state: "error",
			code: SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
		});

		scenario = "completed";
		const done = await analyzer.poll("resp-1", transcript);
		expect(done.state).toBe("ready");
		if (done.state === "ready") {
			expect(done.result.grammarIssues[0]?.start).toBe(15);
			expect(done.result.grammarIssues[0]?.end).toBe(17);
			expect(done.result.ideaSuggestions[0]?.start).toBe(21);
			expect(done.result.ideaSuggestions[0]?.end).toBe(36);
			expect(done.result.ideaSuggestions[0]?.samplePhrase).toBe(
				"I usually order an iced latte.",
			);
		}
	});
});
