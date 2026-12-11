import { describe, expect, it } from "vitest";
import { VOCAB_ERROR_CODES } from "../contracts";
import {
	buildReadingIllustrationPrompt,
	buildSafeFallbackReadingPrompt,
	GLM_READING_IMAGE_DEFAULT_SIZE,
	GLM_READING_IMAGE_MAX_BYTES,
	generateGlmReadingIllustration,
	stripReadingTitlePrefix,
} from "./glm-reading-image";
import { GlmVocabImageError, parseGlmImageSize } from "./glm-vocab-image";

const PNG_BYTES = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe("glm-reading-image", () => {
	it("uses 1728x960 (16:9 widescreen) default size and preserves valid overrides", () => {
		expect(GLM_READING_IMAGE_DEFAULT_SIZE).toBe("1728x960");
		expect(parseGlmImageSize(undefined, GLM_READING_IMAGE_DEFAULT_SIZE)).toBe(
			"1728x960",
		);
		expect(parseGlmImageSize("invalid", GLM_READING_IMAGE_DEFAULT_SIZE)).toBe(
			"1728x960",
		);
		expect(parseGlmImageSize("1000x500", GLM_READING_IMAGE_DEFAULT_SIZE)).toBe(
			"1728x960",
		);
		expect(parseGlmImageSize("1568x1056", GLM_READING_IMAGE_DEFAULT_SIZE)).toBe(
			"1568x1056",
		);
	});

	it("strips lesson/day prefixes cleanly", () => {
		expect(
			stripReadingTitlePrefix(
				"Buổi 1 — Disney will open theme park in Middle East",
			),
		).toBe("Disney will open theme park in Middle East");
		expect(stripReadingTitlePrefix("Day 12: Italy's new train")).toBe(
			"Italy's new train",
		);
		expect(stripReadingTitlePrefix("Lesson 4 - Solar energy")).toBe(
			"Solar energy",
		);
		expect(stripReadingTitlePrefix("Exploring London")).toBe(
			"Exploring London",
		);
	});

	it("builds clean 16:9 editorial prompt from HTML passage and honors customPrompt", () => {
		const autoPrompt = buildReadingIllustrationPrompt({
			title: "Buổi 3 — Italy’s new high-speed train line",
			passage:
				"<p>Italy has launched a <strong>high-speed train</strong> linking Milan and Rome.\n<script>alert(1)</script> Passengers save two hours.</p>",
			level: "B1",
		});
		expect(autoPrompt).toContain("Italy’s new high-speed train line");
		expect(autoPrompt).not.toContain("Buổi 3");
		expect(autoPrompt).not.toContain("<p>");
		expect(autoPrompt).not.toContain("alert(1)");
		expect(autoPrompt).toContain("high-speed train linking Milan and Rome");
		expect(autoPrompt).toContain("16:9");
		expect(autoPrompt).toContain("NO text");
		expect(autoPrompt).toContain("NO watermarks");

		const customPrompt = buildReadingIllustrationPrompt({
			title: "Buổi 1 — Disney theme park",
			passage: "<p>Passage text</p>",
			customPrompt: "  Sunlit coastal amusement skyline on Yas Island \u0007 ",
		});
		expect(customPrompt).toContain(
			"Sunlit coastal amusement skyline on Yas Island",
		);
		expect(customPrompt).toContain("16:9");
		expect(customPrompt).toContain("NO text");

		const fallbackPrompt = buildSafeFallbackReadingPrompt({
			title: "Buổi 10 — Americans are drinking less alcohol",
			passage: "<p>Sensitive details</p>",
		});
		expect(fallbackPrompt).toContain("Americans are drinking less alcohol");
		expect(fallbackPrompt).not.toContain("Sensitive details");
		expect(fallbackPrompt).toContain("16:9");
	});

	it("sends size 1728x960 and retries once with safe fallback on GLM 1301 when auto prompt is used", async () => {
		const sentBodies: Array<Record<string, unknown>> = [];
		const fetchImpl: typeof fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
				sentBodies.push(body);
				if (sentBodies.length === 1) {
					return new Response(
						JSON.stringify({
							error: { code: "1301", message: "Content filtered" },
						}),
						{ status: 400, headers: { "Content-Type": "application/json" } },
					);
				}
				return new Response(
					JSON.stringify({
						created: 1736800000,
						data: [{ url: "https://sfile.chatglm.cn/generated/reading.png" }],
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
		};

		const result = await generateGlmReadingIllustration(
			{
				title: "Buổi 10 — Americans are drinking less alcohol",
				passage: "<p>Health report details.</p>",
			},
			{ apiKey: "glm-secret", fetchImpl },
		);

		expect(result.contentType).toBe("image/png");
		expect(result.bytes).toEqual(PNG_BYTES);
		expect(sentBodies).toHaveLength(2);
		expect(sentBodies[0]?.size).toBe("1728x960");
		expect(sentBodies[1]?.size).toBe("1728x960");
		expect(sentBodies[1]?.prompt).not.toBe(sentBodies[0]?.prompt);
	});

	it("fails fast without fallback on GLM 1301 when admin provides customPrompt", async () => {
		let generationCalls = 0;
		const fetchImpl: typeof fetch = async () => {
			generationCalls += 1;
			return new Response(
				JSON.stringify({
					error: { code: "1301", message: "Unsafe custom prompt" },
				}),
				{ status: 400, headers: { "Content-Type": "application/json" } },
			);
		};

		await expect(
			generateGlmReadingIllustration(
				{
					title: "Buổi 1 — Theme park",
					passage: "<p>Text</p>",
					customPrompt: "Blocked custom description",
				},
				{
					apiKey: "glm-secret",
					fetchImpl,
					enableContentBlockFallback: true,
				},
			),
		).rejects.toMatchObject({
			name: "GlmVocabImageError",
			code: VOCAB_ERROR_CODES.IMAGE_GEN_CONTENT_BLOCKED,
		});
		expect(generationCalls).toBe(1);
	});

	it("propagates rate limit retryAfterMs, timeout, and SSRF protection", async () => {
		const rateLimitedFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					error: { code: "1302", message: "Too many requests" },
				}),
				{
					status: 429,
					headers: {
						"Content-Type": "application/json",
						"Retry-After": "12",
					},
				},
			);

		await expect(
			generateGlmReadingIllustration(
				{ title: "Reading 1", passage: "<p>Hello</p>" },
				{ apiKey: "glm-secret", fetchImpl: rateLimitedFetch },
			),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED,
			retryAfterMs: 12_000,
		});

		const ssrfFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					data: [{ url: "http://127.0.0.1/secret.png" }],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		await expect(
			generateGlmReadingIllustration(
				{ title: "Reading 1" },
				{ apiKey: "glm-secret", fetchImpl: ssrfFetch },
			),
		).rejects.toBeInstanceOf(GlmVocabImageError);
	});

	it("invokes globalThis.fetch with globalThis receiver when fetchImpl is omitted across POST and GET", async () => {
		const originalFetch = globalThis.fetch;
		const seen: Array<{ method: string; url: string; size?: unknown }> = [];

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
			if (url.endsWith("/images/generations")) {
				const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
				seen.push({ method, url, size: body.size });
				return new Response(
					JSON.stringify({
						data: [
							{ url: "https://sfile.chatglm.cn/generated/reading-b01.png" },
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			seen.push({ method, url });
			return new Response(PNG_BYTES, {
				status: 200,
				headers: {
					"Content-Type": "image/png",
					"Content-Length": String(PNG_BYTES.byteLength),
				},
			});
		}

		globalThis.fetch = strictWorkersFetch as typeof fetch;
		try {
			const result = await generateGlmReadingIllustration(
				{
					title: "Buổi 1 — IELTS Bridge",
					passage: "<p>Urban transport reading passage.</p>",
				},
				{ apiKey: "glm-secret", downloadRetryDelaysMs: [0] },
			);
			expect(result.contentType).toBe("image/png");
			expect(result.bytes).toEqual(PNG_BYTES);
			expect(seen).toEqual([
				{
					method: "POST",
					url: "https://api.z.ai/api/paas/v4/images/generations",
					size: "1728x960",
				},
				{
					method: "GET",
					url: "https://sfile.chatglm.cn/generated/reading-b01.png",
				},
			]);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("allows Reading illustrations between 5 MB and 10 MB (GLM_READING_IMAGE_MAX_BYTES)", async () => {
		const bigPng = new Uint8Array(6 * 1024 * 1024);
		bigPng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
		expect(bigPng.byteLength).toBeLessThan(GLM_READING_IMAGE_MAX_BYTES);

		const bigFetch: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				return new Response(
					JSON.stringify({
						data: [{ url: "https://sfile.chatglm.cn/generated/big-hd.png" }],
					}),
					{ status: 200 },
				);
			}
			return new Response(bigPng, {
				status: 200,
				headers: {
					"Content-Type": "image/png",
					"Content-Length": String(bigPng.byteLength),
				},
			});
		};

		const res = await generateGlmReadingIllustration(
			{ title: "HD Reading" },
			{ apiKey: "glm-secret", fetchImpl: bigFetch },
		);
		expect(res.bytes.byteLength).toBe(bigPng.byteLength);
	});
});
