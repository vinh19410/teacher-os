import { describe, expect, it } from "vitest";
import { VOCAB_ERROR_CODES } from "../contracts";
import { GlmVocabImageError } from "./glm-vocab-image";
import {
	buildWorkersAiReadingPrompt,
	buildWorkersAiVocabPrompt,
	generateWorkersAiImage,
	generateWorkersAiReadingIllustration,
	generateWorkersAiVocabImage,
	parseWorkersAiImageDimensions,
	WORKERS_AI_IMAGE_DEFAULT_MODEL,
	WORKERS_AI_READING_DEFAULT_SIZE,
	WORKERS_AI_VOCAB_DEFAULT_SIZE,
	type WorkersAiImageBinding,
	WorkersAiImageError,
} from "./workers-ai-image";

const PNG_BYTES = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const WEBP_BYTES = new TextEncoder().encode("RIFF\x10\x00\x00\x00WEBPVP8 ");

function toBase64(bytes: Uint8Array): string {
	return Buffer.from(bytes).toString("base64");
}

function makeStream(
	chunks: Uint8Array[],
	onCancel?: () => void,
): ReadableStream<Uint8Array> {
	let idx = 0;
	return new ReadableStream<Uint8Array>({
		pull(controller) {
			const chunk = chunks[idx];
			idx += 1;
			if (!chunk) {
				controller.close();
				return;
			}
			controller.enqueue(chunk);
		},
		cancel() {
			onCancel?.();
		},
	});
}

async function parseMultipartCall(
	inputs: Record<string, unknown>,
): Promise<FormData> {
	const multipart = inputs.multipart as {
		body: ReadableStream<Uint8Array>;
		contentType: string;
	};
	expect(multipart).toBeDefined();
	expect(multipart.contentType).toContain("multipart/form-data");
	const req = new Request("http://localhost/ai", {
		method: "POST",
		headers: { "content-type": multipart.contentType },
		body: multipart.body,
		// @ts-expect-error duplex required by Node undici Request for ReadableStream body
		duplex: "half",
	});
	return req.formData();
}

describe("workers-ai-image", () => {
	it("parses dimensions within 256..1920 divisible by 16 and falls back otherwise", () => {
		expect(parseWorkersAiImageDimensions(undefined)).toEqual({
			width: 1024,
			height: 1024,
		});
		expect(
			parseWorkersAiImageDimensions(undefined, WORKERS_AI_READING_DEFAULT_SIZE),
		).toEqual({
			width: 1024,
			height: 576,
		});
		expect(parseWorkersAiImageDimensions("1920x1088")).toEqual({
			width: 1920,
			height: 1088,
		});
		expect(parseWorkersAiImageDimensions("256x256")).toEqual({
			width: 256,
			height: 256,
		});

		// Exceeds Cloudflare Workers AI 1920 limit or invalid step/syntax
		for (const invalid of [
			"2048x1024",
			"128x128",
			"1000x1000",
			"1024x570",
			"bad",
			"",
		]) {
			expect(
				parseWorkersAiImageDimensions(invalid, WORKERS_AI_VOCAB_DEFAULT_SIZE),
			).toEqual({ width: 1024, height: 1024 });
		}
	});

	it("builds concise affirmative prompts for FLUX.2 without negative lists", () => {
		const vocabPrompt = buildWorkersAiVocabPrompt({
			word: "resilient",
			entryType: "word",
			pos: "adj.",
			translation: "kiên cường",
			example: "The bamboo stood firm after the storm.",
			topic: "Environment",
		});
		expect(vocabPrompt).toContain('"resilient" (adj.)');
		expect(vocabPrompt).toContain("kiên cường");
		expect(vocabPrompt).toContain("Environment");
		expect(vocabPrompt).not.toContain("NO text");
		expect(vocabPrompt.length).toBeLessThan(800);

		const chunkPrompt = buildWorkersAiVocabPrompt({
			word: "make ends meet",
			entryType: "chunk",
		});
		expect(chunkPrompt).toContain('English phrase "make ends meet"');

		const readingPrompt = buildWorkersAiReadingPrompt({
			title: "Buổi 1 — Urban Farming Revolution",
			passage: "<p>Rooftop gardens feed neighborhoods cleanly.</p>",
			customPrompt: "Sunny rooftop farm with volunteers harvesting greens",
		});
		expect(readingPrompt).toContain('"Urban Farming Revolution"');
		expect(readingPrompt).not.toContain("Buổi 1");
		expect(readingPrompt).toContain("Sunny rooftop farm");
		expect(readingPrompt).not.toContain("<p>");
		expect(readingPrompt.length).toBeLessThan(800);
	});

	it("preserves binding `this` and serializes multipart FormData for flux-2-klein-4b", async () => {
		const seen: Array<{
			model: string;
			prompt: unknown;
			width: unknown;
			height: unknown;
			steps: unknown;
		}> = [];

		const binding: WorkersAiImageBinding = {
			async run(model, inputs) {
				if (this !== binding) {
					throw new TypeError("Illegal invocation: wrong this binding");
				}
				const form = await parseMultipartCall(inputs);
				seen.push({
					model,
					prompt: form.get("prompt"),
					width: form.get("width"),
					height: form.get("height"),
					steps: form.get("steps"),
				});
				return { image: toBase64(PNG_BYTES) };
			},
		};

		const vocabResult = await generateWorkersAiVocabImage({
			ai: binding,
			input: { word: "lantern", translation: "đèn lồng" },
		});
		expect(vocabResult.contentType).toBe("image/png");
		expect(vocabResult.bytes).toEqual(PNG_BYTES);

		const readingResult = await generateWorkersAiReadingIllustration({
			ai: binding,
			input: {
				title: "Unit 2 — Ocean Currents",
				passage: "<p>Deep currents regulate climate.</p>",
			},
		});
		expect(readingResult.contentType).toBe("image/png");
		expect(readingResult.bytes).toEqual(PNG_BYTES);

		expect(seen).toHaveLength(2);
		expect(seen[0]).toMatchObject({
			model: WORKERS_AI_IMAGE_DEFAULT_MODEL,
			width: "1024",
			height: "1024",
			steps: null,
		});
		expect(seen[1]).toMatchObject({
			model: WORKERS_AI_IMAGE_DEFAULT_MODEL,
			width: "1024",
			height: "576",
			steps: null,
		});
	});

	it("supports flux-1-schnell JSON schema and generic models", async () => {
		const calls: Array<{ model: string; inputs: Record<string, unknown> }> = [];
		const binding: WorkersAiImageBinding = {
			async run(model, inputs) {
				calls.push({ model, inputs });
				return { image: `data:image/jpeg;base64,${toBase64(JPEG_BYTES)}` };
			},
		};

		const schnellRes = await generateWorkersAiImage({
			ai: binding,
			prompt: "Calm library desk",
			model: "@cf/black-forest-labs/flux-1-schnell",
			size: "1024x576",
		});
		expect(schnellRes.contentType).toBe("image/jpeg");
		expect(schnellRes.bytes).toEqual(JPEG_BYTES);
		expect(calls[0]).toEqual({
			model: "@cf/black-forest-labs/flux-1-schnell",
			inputs: { prompt: "Calm library desk", steps: 4 },
		});

		const sdxlRes = await generateWorkersAiImage({
			ai: binding,
			prompt: "Botanical garden",
			model: "@cf/stabilityai/stable-diffusion-xl-base-1.0",
			size: "768x512",
		});
		expect(sdxlRes.contentType).toBe("image/jpeg");
		expect(calls[1]).toEqual({
			model: "@cf/stabilityai/stable-diffusion-xl-base-1.0",
			inputs: { prompt: "Botanical garden", width: 768, height: 512 },
		});
	});

	it("decodes ReadableStream, Response, Uint8Array, and ArrayBuffer outputs and validates magic/size", async () => {
		const streamAi: WorkersAiImageBinding = {
			async run() {
				return makeStream([WEBP_BYTES.subarray(0, 6), WEBP_BYTES.subarray(6)]);
			},
		};
		const res1 = await generateWorkersAiImage({ ai: streamAi, prompt: "p" });
		expect(res1.contentType).toBe("image/webp");
		expect(res1.bytes).toEqual(WEBP_BYTES);

		const responseAi: WorkersAiImageBinding = {
			async run() {
				return new Response(PNG_BYTES, {
					status: 200,
					headers: { "Content-Type": "image/png" },
				});
			},
		};
		const res2 = await generateWorkersAiImage({ ai: responseAi, prompt: "p" });
		expect(res2.contentType).toBe("image/png");
		expect(res2.bytes).toEqual(PNG_BYTES);

		const bufferAi: WorkersAiImageBinding = {
			async run() {
				return JPEG_BYTES.buffer.slice(0);
			},
		};
		const res3 = await generateWorkersAiImage({ ai: bufferAi, prompt: "p" });
		expect(res3.contentType).toBe("image/jpeg");

		// Reject unsupported magic bytes
		const badMagicAi: WorkersAiImageBinding = {
			async run() {
				return { image: toBase64(new TextEncoder().encode("<svg></svg>")) };
			},
		};
		await expect(
			generateWorkersAiImage({ ai: badMagicAi, prompt: "p" }),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
		});

		// Reject oversized base64 before decoding & oversized stream with cancel
		const bigBase64Ai: WorkersAiImageBinding = {
			async run() {
				return { image: "A".repeat(400) };
			},
		};
		await expect(
			generateWorkersAiImage({ ai: bigBase64Ai, prompt: "p", maxBytes: 128 }),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
		});

		let cancelled = false;
		const bigStreamAi: WorkersAiImageBinding = {
			async run() {
				return makeStream(
					[new Uint8Array(64), new Uint8Array(64), new Uint8Array(64)],
					() => {
						cancelled = true;
					},
				);
			},
		};
		await expect(
			generateWorkersAiImage({ ai: bigStreamAi, prompt: "p", maxBytes: 100 }),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
		});
		expect(cancelled).toBe(true);
	});

	it("retries once with a fresh FormData on 3030 safety block unless customPrompt is provided", async () => {
		const promptsSeen: string[] = [];
		let attempt = 0;
		const retryingAi: WorkersAiImageBinding = {
			async run(_model, inputs) {
				attempt += 1;
				const form = await parseMultipartCall(inputs);
				promptsSeen.push(String(form.get("prompt")));
				if (attempt === 1) {
					throw Object.assign(new Error("NSFW content blocked (3030)"), {
						code: 3030,
					});
				}
				return { image: toBase64(PNG_BYTES) };
			},
		};

		const ok = await generateWorkersAiReadingIllustration({
			ai: retryingAi,
			input: {
				title: "Conflict Resolution",
				passage: "<p>Dialogue helps.</p>",
			},
		});
		expect(ok.bytes).toEqual(PNG_BYTES);
		expect(promptsSeen).toHaveLength(2);
		expect(promptsSeen[0]).not.toEqual(promptsSeen[1]);

		// Custom prompt must NOT fall back silently
		let customCalls = 0;
		const blockingAi: WorkersAiImageBinding = {
			async run(_model, inputs) {
				customCalls += 1;
				await parseMultipartCall(inputs);
				throw new Error("Input flagged by safety checker: code 3030");
			},
		};
		let caught: unknown;
		try {
			await generateWorkersAiReadingIllustration({
				ai: blockingAi,
				input: {
					title: "Safe title",
					passage: "<p>Safe text</p>",
					customPrompt: "Blocked custom prompt",
				},
			});
		} catch (err) {
			caught = err;
		}
		expect(customCalls).toBe(1);
		expect(caught).toBeInstanceOf(GlmVocabImageError);
		expect(caught).toBeInstanceOf(WorkersAiImageError);
		expect((caught as WorkersAiImageError).code).toBe(
			VOCAB_ERROR_CODES.IMAGE_GEN_CONTENT_BLOCKED,
		);
	});

	it("maps Workers AI error codes 3036/4006, 5035, 5004 accurately", async () => {
		const quotaAi: WorkersAiImageBinding = {
			async run() {
				throw new Error("Daily free allocation exceeded (3036)");
			},
		};
		await expect(
			generateWorkersAiImage({ ai: quotaAi, prompt: "p" }),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED,
			status: 429,
		});

		const status429MsgAi: WorkersAiImageBinding = {
			async run() {
				throw new Error("Upstream returned status 429");
			},
		};
		await expect(
			generateWorkersAiImage({ ai: status429MsgAi, prompt: "p" }),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED,
			status: 429,
		});

		const paidPlanAi: WorkersAiImageBinding = {
			async run() {
				throw new Error("Error 5035: Paid Workers plan required");
			},
		};
		await expect(
			generateWorkersAiImage({ ai: paidPlanAi, prompt: "p" }),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			status: 502,
		});

		const badInputAi: WorkersAiImageBinding = {
			async run() {
				throw new Error("Error 5004: invalid prompt");
			},
		};
		await expect(
			generateWorkersAiImage({ ai: badInputAi, prompt: "p" }),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			status: 502,
		});
	});

	it("times out, cancels late dangling streams, and respects AbortSignal", async () => {
		let lateCancelled = false;
		const slowAi: WorkersAiImageBinding = {
			run() {
				return new Promise((resolve) => {
					setTimeout(() => {
						resolve(
							makeStream([PNG_BYTES], () => {
								lateCancelled = true;
							}),
						);
					}, 30);
				});
			},
		};

		await expect(
			generateWorkersAiImage({ ai: slowAi, prompt: "p", timeoutMs: 10 }),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT,
			status: 504,
		});
		// Let the late promise resolve and verify its dangling stream gets canceled
		await new Promise((r) => setTimeout(r, 45));
		expect(lateCancelled).toBe(true);

		const abortController = new AbortController();
		const hangAi: WorkersAiImageBinding = {
			run() {
				return new Promise(() => undefined);
			},
		};
		const reason = new Error("caller-cancelled");
		setTimeout(() => abortController.abort(reason), 10);
		await expect(
			generateWorkersAiImage({
				ai: hangAi,
				prompt: "p",
				timeoutMs: 5_000,
				signal: abortController.signal,
			}),
		).rejects.toBe(reason);
	});

	it("never returns truncated image when timeout or abort interrupts mid-stream", async () => {
		const midTimeoutAi: WorkersAiImageBinding = {
			async run() {
				let chunkIdx = 0;
				return new ReadableStream<Uint8Array>({
					pull(controller) {
						chunkIdx += 1;
						if (chunkIdx === 1) {
							controller.enqueue(PNG_BYTES);
							return;
						}
						return new Promise(() => undefined);
					},
				});
			},
		};
		await expect(
			generateWorkersAiImage({ ai: midTimeoutAi, prompt: "p", timeoutMs: 20 }),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT,
			status: 504,
		});

		const abortController = new AbortController();
		const abortReason = new Error("mid-stream-abort");
		const midAbortAi: WorkersAiImageBinding = {
			async run() {
				let chunkIdx = 0;
				return new ReadableStream<Uint8Array>({
					pull(controller) {
						chunkIdx += 1;
						if (chunkIdx === 1) {
							controller.enqueue(PNG_BYTES);
							setTimeout(() => abortController.abort(abortReason), 10);
							return;
						}
						return new Promise(() => undefined);
					},
				});
			},
		};
		await expect(
			generateWorkersAiImage({
				ai: midAbortAi,
				prompt: "p",
				timeoutMs: 5_000,
				signal: abortController.signal,
			}),
		).rejects.toBe(abortReason);
	});

	it("rejects non-ok HTTP Response and oversized Content-Length Response", async () => {
		const rateLimitResAi: WorkersAiImageBinding = {
			async run() {
				return new Response("Rate limit reached", { status: 429 });
			},
		};
		await expect(
			generateWorkersAiImage({ ai: rateLimitResAi, prompt: "p" }),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED,
			status: 429,
		});

		const tooLargeResAi: WorkersAiImageBinding = {
			async run() {
				return new Response(PNG_BYTES, {
					status: 200,
					headers: {
						"Content-Type": "image/png",
						"Content-Length": "99999999",
					},
				});
			},
		};
		await expect(
			generateWorkersAiImage({
				ai: tooLargeResAi,
				prompt: "p",
				maxBytes: 1024,
			}),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
		});
	});
});
