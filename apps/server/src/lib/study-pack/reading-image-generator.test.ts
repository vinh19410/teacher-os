import { describe, expect, test } from "vitest";
import { createGlmReadingIllustrationGenerator } from "./reading-image-generator";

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
