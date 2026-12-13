import {
	WORKERS_AI_IMAGE_DEFAULT_MODEL,
	type WorkersAiImageBinding,
} from "@teacher-os/api/lib/workers-ai-image";
import { describe, expect, test } from "vitest";
import {
	createGlmReadingIllustrationGenerator,
	createReadingIllustrationGenerator,
} from "./reading-image-generator";

function toBase64(bytes: Uint8Array): string {
	return Buffer.from(bytes).toString("base64");
}

const PNG_BYTES = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe("createGlmReadingIllustrationGenerator", () => {
	test("returns undefined when GLM_API_KEY is missing or blank", () => {
		expect(createGlmReadingIllustrationGenerator({})).toBeUndefined();
		expect(
			createGlmReadingIllustrationGenerator({ GLM_API_KEY: "   " }),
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
						data: [{ url: "https://sfile.chatglm.cn/generated/reading.png" }],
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

		const generator = createGlmReadingIllustrationGenerator({
			GLM_API_KEY: "glm-secret",
		});
		expect(generator).toBeDefined();
		if (!generator) throw new Error("expected generator");

		const controller = new AbortController();
		globalThis.fetch = strictWorkersFetch as typeof fetch;
		try {
			const res = await generator.generate(
				{
					title: "Buổi 1 — IELTS Bridge",
					passage: "<p>Passage text.</p>",
				},
				controller.signal,
			);
			expect(res.contentType).toBe("image/png");
			expect(res.bytes).toEqual(PNG_BYTES);
			expect(calls).toEqual([
				{
					method: "POST",
					url: "https://api.z.ai/api/paas/v4/images/generations",
					size: "1728x960",
					hasAbortSignal: true,
				},
				{
					method: "GET",
					url: "https://sfile.chatglm.cn/generated/reading.png",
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
				generator.generate({ title: "Reading" }, abortController.signal),
			).rejects.toThrow("caller-cancelled");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});

describe("createReadingIllustrationGenerator", () => {
	test("auto mode prefers GLM when GLM_API_KEY exists and Workers AI uses 1024x576 / WORKERS_AI_READING_IMAGE_SIZE independently", async () => {
		const seenSizes: Array<[unknown, unknown]> = [];
		const binding: WorkersAiImageBinding = {
			async run(model, inputs) {
				if (this !== binding) {
					throw new TypeError("Illegal invocation");
				}
				expect(model).toBe(WORKERS_AI_IMAGE_DEFAULT_MODEL);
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
				seenSizes.push([form.get("width"), form.get("height")]);
				return { image: toBase64(PNG_BYTES) };
			},
		};

		// Explicit workers-ai or auto fallback without GLM_API_KEY ignores WORKERS_AI_IMAGE_SIZE
		const mergedEnv = {
			AI: binding,
			IMAGE_GEN_PROVIDER: "workers-ai",
			GLM_API_KEY: "glm-secret",
			WORKERS_AI_IMAGE_SIZE: "1024x1024",
		};
		const defaultGen = createReadingIllustrationGenerator(mergedEnv);
		expect(defaultGen).toBeDefined();
		const res1 = await defaultGen?.generate({
			title: "Buổi 1 — Coastal Wetlands",
			passage: "<p>Mangroves shelter young fish.</p>",
		});
		expect(res1?.bytes).toEqual(PNG_BYTES);

		const customSizeGen = createReadingIllustrationGenerator({
			AI: binding,
			WORKERS_AI_READING_IMAGE_SIZE: "1280x720",
		});
		const res2 = await customSizeGen?.generate({
			title: "Renewable Grids",
			passage: "<p>Solar parks power towns.</p>",
		});
		expect(res2?.bytes).toEqual(PNG_BYTES);

		expect(seenSizes).toEqual([
			["1024", "576"],
			["1280", "720"],
		]);

		// Auto mode with GLM_API_KEY selects GLM 1728x960 without calling Workers AI
		const originalFetch = globalThis.fetch;
		let glmSizeSeen: unknown;
		globalThis.fetch = (async (
			input: RequestInfo | URL,
			init?: RequestInit,
		) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				glmSizeSeen = (JSON.parse(String(init?.body)) as { size?: unknown })
					.size;
				return new Response(
					JSON.stringify({
						data: [
							{ url: "https://sfile.chatglm.cn/generated/reading-auto.png" },
						],
					}),
					{ status: 200 },
				);
			}
			return new Response(PNG_BYTES, {
				status: 200,
				headers: { "Content-Type": "image/png" },
			});
		}) as typeof fetch;
		try {
			const autoGlmGen = createReadingIllustrationGenerator({
				AI: binding,
				GLM_API_KEY: "glm-secret",
			});
			const glmRes = await autoGlmGen?.generate({
				title: "Urban Farms",
				passage: "<p>Green roofs.</p>",
			});
			expect(glmRes?.bytes).toEqual(PNG_BYTES);
			expect(glmSizeSeen).toBe("1728x960");
			expect(seenSizes).toHaveLength(2);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("handles provider selection, fail-closed workers-ai without AI, and AbortSignal", async () => {
		expect(
			createReadingIllustrationGenerator({ GLM_API_KEY: "glm-secret" }),
		).toBeDefined();
		expect(
			createReadingIllustrationGenerator({
				IMAGE_GEN_PROVIDER: "workers-ai",
				GLM_API_KEY: "glm-secret",
			}),
		).toBeUndefined();

		const unusedAi: WorkersAiImageBinding = {
			async run() {
				return { image: toBase64(PNG_BYTES) };
			},
		};
		expect(
			createReadingIllustrationGenerator({
				AI: unusedAi,
				IMAGE_GEN_PROVIDER: "disabled",
				GLM_API_KEY: "glm-secret",
			}),
		).toBeUndefined();
		expect(
			createReadingIllustrationGenerator({
				AI: unusedAi,
				IMAGE_GEN_PROVIDER: "off",
			}),
		).toBeUndefined();
		expect(
			createReadingIllustrationGenerator({
				AI: unusedAi,
				IMAGE_GEN_PROVIDER: "glm",
			}),
		).toBeUndefined();

		const abortController = new AbortController();
		const hangingAi: WorkersAiImageBinding = {
			run() {
				return new Promise(() => undefined);
			},
		};
		const abortGen = createReadingIllustrationGenerator({ AI: hangingAi });
		const abortReason = new Error("reading-abort");
		setTimeout(() => abortController.abort(abortReason), 10);
		await expect(
			abortGen?.generate({ title: "Reading" }, abortController.signal),
		).rejects.toBe(abortReason);
	});
});
