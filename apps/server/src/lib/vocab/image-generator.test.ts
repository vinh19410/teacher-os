import {
	WORKERS_AI_IMAGE_DEFAULT_MODEL,
	type WorkersAiImageBinding,
} from "@teacher-os/api/lib/workers-ai-image";
import { describe, expect, test } from "vitest";
import {
	createGlmVocabImageGenerator,
	createVocabImageGenerator,
} from "./image-generator";

function toBase64(bytes: Uint8Array): string {
	return Buffer.from(bytes).toString("base64");
}

const PNG_BYTES = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe("createGlmVocabImageGenerator", () => {
	test("returns undefined when GLM_API_KEY is missing or blank", () => {
		expect(createGlmVocabImageGenerator({})).toBeUndefined();
		expect(
			createGlmVocabImageGenerator({ GLM_API_KEY: "   " }),
		).toBeUndefined();
	});

	test("invokes globalThis.fetch with globalThis receiver and propagates AbortSignal", async () => {
		const originalFetch = globalThis.fetch;
		const calls: Array<{
			method: string;
			url: string;
			size?: unknown;
			hasAbortSignal: boolean;
		}> = [];

		async function strictWorkersFetch(
			this: unknown,
			input: RequestInfo | URL,
			init?: RequestInit,
		): Promise<Response> {
			if (this !== globalThis) {
				throw new TypeError(
					"Illegal invocation: function called with incorrect `this` reference. See https://developers.cloudflare.com/workers/observability/errors/#illegal-invocation-errors for details.",
				);
			}
			const url = typeof input === "string" ? input : input.toString();
			const method = init?.method ?? "GET";
			const hasAbortSignal = init?.signal instanceof AbortSignal;
			if (url.endsWith("/images/generations")) {
				const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
				calls.push({ method, url, size: body.size, hasAbortSignal });
				return new Response(
					JSON.stringify({
						data: [{ url: "https://sfile.chatglm.cn/generated/vocab.png" }],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			calls.push({ method, url, hasAbortSignal });
			return new Response(PNG_BYTES, {
				status: 200,
				headers: {
					"Content-Type": "image/png",
					"Content-Length": String(PNG_BYTES.byteLength),
				},
			});
		}

		const generator = createGlmVocabImageGenerator({
			GLM_API_KEY: "glm-secret",
		});
		expect(generator).toBeDefined();
		if (!generator) throw new Error("expected generator");

		const controller = new AbortController();
		globalThis.fetch = strictWorkersFetch as typeof fetch;
		try {
			const res = await generator.generate(
				{ word: "resilient", translation: "kiên cường" },
				controller.signal,
			);
			expect(res.contentType).toBe("image/png");
			expect(res.bytes).toEqual(PNG_BYTES);
			expect(calls).toEqual([
				{
					method: "POST",
					url: "https://api.z.ai/api/paas/v4/images/generations",
					size: "1280x1280",
					hasAbortSignal: true,
				},
				{
					method: "GET",
					url: "https://sfile.chatglm.cn/generated/vocab.png",
					hasAbortSignal: true,
				},
			]);

			const abortController = new AbortController();
			async function abortingFetch(
				this: unknown,
				_input: RequestInfo | URL,
				init?: RequestInit,
			): Promise<Response> {
				if (this !== globalThis) {
					throw new TypeError("Illegal invocation");
				}
				return new Promise((_resolve, reject) => {
					init?.signal?.addEventListener("abort", () => {
						reject(init.signal?.reason ?? new Error("aborted"));
					});
					abortController.abort(new Error("caller-cancelled"));
				});
			}
			globalThis.fetch = abortingFetch as typeof fetch;
			await expect(
				generator.generate({ word: "resilient" }, abortController.signal),
			).rejects.toThrow("caller-cancelled");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});

describe("createVocabImageGenerator", () => {
	test("auto mode prioritizes GLM when GLM_API_KEY exists and falls back to Workers AI when GLM_API_KEY is missing", async () => {
		let aiCalls = 0;
		let seenModel = "";
		let seenDimensions: [unknown, unknown] = [null, null];
		const binding: WorkersAiImageBinding = {
			async run(model, inputs) {
				if (this !== binding) {
					throw new TypeError("Illegal invocation");
				}
				aiCalls += 1;
				seenModel = model;
				const multipart = inputs.multipart as {
					body: ReadableStream<Uint8Array>;
					contentType: string;
				};
				const form = await new Request("http://localhost/ai", {
					method: "POST",
					headers: { "content-type": multipart.contentType },
					body: multipart.body,
					// @ts-expect-error duplex required by Node undici Request
					duplex: "half",
				}).formData();
				seenDimensions = [form.get("width"), form.get("height")];
				return { image: toBase64(PNG_BYTES) };
			},
		};

		// 1. Auto mode with both GLM_API_KEY and AI uses GLM by default
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				return new Response(
					JSON.stringify({
						data: [
							{ url: "https://sfile.chatglm.cn/generated/vocab-auto.png" },
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(PNG_BYTES, {
				status: 200,
				headers: {
					"Content-Type": "image/png",
					"Content-Length": String(PNG_BYTES.byteLength),
				},
			});
		}) as typeof fetch;
		try {
			for (const provider of [undefined, "", "  ", "auto"]) {
				const autoGlmGen = createVocabImageGenerator({
					AI: binding,
					IMAGE_GEN_PROVIDER: provider,
					GLM_API_KEY: "glm-secret",
				});
				expect(autoGlmGen).toBeDefined();
				const glmRes = await autoGlmGen?.generate({ word: "harvest" });
				expect(glmRes?.bytes).toEqual(PNG_BYTES);
				expect(aiCalls).toBe(0);
			}
		} finally {
			globalThis.fetch = originalFetch;
		}

		// 2. Auto mode without GLM_API_KEY falls back to Workers AI (independent of AI_ENABLED)
		const fallbackAiGen = createVocabImageGenerator({
			AI: binding,
			IMAGE_GEN_PROVIDER: "auto",
		});
		expect(fallbackAiGen).toBeDefined();
		const aiRes = await fallbackAiGen?.generate({
			word: "harvest",
			translation: "mùa gặt",
		});
		expect(aiRes?.contentType).toBe("image/png");
		expect(aiRes?.bytes).toEqual(PNG_BYTES);
		expect(aiCalls).toBe(1);
		expect(seenModel).toBe(WORKERS_AI_IMAGE_DEFAULT_MODEL);
		expect(seenDimensions).toEqual(["1024", "1024"]);

		// 3. Explicit workers-ai overrides GLM_API_KEY and preserves AbortSignal
		const abortController = new AbortController();
		const hangingAi: WorkersAiImageBinding = {
			run() {
				return new Promise(() => undefined);
			},
		};
		const abortReason = new Error("vocab-abort");
		const explicitAiGen = createVocabImageGenerator({
			AI: hangingAi,
			IMAGE_GEN_PROVIDER: "workers-ai",
			GLM_API_KEY: "glm-secret",
		});
		expect(explicitAiGen).toBeDefined();
		setTimeout(() => abortController.abort(abortReason), 10);
		await expect(
			explicitAiGen?.generate({ word: "calm" }, abortController.signal),
		).rejects.toBe(abortReason);
	});

	test("returns undefined when both providers missing or workers-ai fails closed without AI", () => {
		expect(
			createVocabImageGenerator({ GLM_API_KEY: "glm-secret" }),
		).toBeDefined();
		expect(createVocabImageGenerator({})).toBeUndefined();

		expect(
			createVocabImageGenerator({
				IMAGE_GEN_PROVIDER: "workers-ai",
				GLM_API_KEY: "glm-secret",
			}),
		).toBeUndefined();
	});

	test("respects explicit glm, disabled/off, and invalid provider values", async () => {
		let aiCalled = false;
		const unusedAi: WorkersAiImageBinding = {
			async run() {
				aiCalled = true;
				return { image: toBase64(PNG_BYTES) };
			},
		};

		expect(
			createVocabImageGenerator({
				AI: unusedAi,
				IMAGE_GEN_PROVIDER: "glm",
			}),
		).toBeUndefined();

		expect(
			createVocabImageGenerator({
				AI: unusedAi,
				IMAGE_GEN_PROVIDER: "disabled",
				GLM_API_KEY: "glm-secret",
			}),
		).toBeUndefined();

		expect(
			createVocabImageGenerator({
				AI: unusedAi,
				IMAGE_GEN_PROVIDER: "off",
				GLM_API_KEY: "glm-secret",
			}),
		).toBeUndefined();

		expect(
			createVocabImageGenerator({
				AI: unusedAi,
				IMAGE_GEN_PROVIDER: "deepseek",
				GLM_API_KEY: "glm-secret",
			}),
		).toBeUndefined();

		// Explicit glm when both AI and GLM_API_KEY exist routes to GLM
		const originalFetch = globalThis.fetch;
		const glmGen = createVocabImageGenerator({
			AI: unusedAi,
			IMAGE_GEN_PROVIDER: "glm",
			GLM_API_KEY: "glm-secret",
		});
		expect(glmGen).toBeDefined();
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				return new Response(
					JSON.stringify({
						data: [
							{ url: "https://sfile.chatglm.cn/generated/vocab-explicit.png" },
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(PNG_BYTES, {
				status: 200,
				headers: {
					"Content-Type": "image/png",
					"Content-Length": String(PNG_BYTES.byteLength),
				},
			});
		}) as typeof fetch;
		try {
			const res = await glmGen?.generate({ word: "bridge" });
			expect(res?.bytes).toEqual(PNG_BYTES);
			expect(aiCalled).toBe(false);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
