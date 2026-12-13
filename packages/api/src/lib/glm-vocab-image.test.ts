import { describe, expect, it } from "vitest";
import { VOCAB_ERROR_CODES } from "../contracts";
import {
	assertSafeGeneratedImageUrl,
	buildSafeFallbackVocabPrompt,
	buildVocabIllustrationPrompt,
	detectVocabImageMime,
	GLM_IMAGE_DEFAULT_BASE_URL,
	GLM_IMAGE_DEFAULT_MODEL,
	GLM_IMAGE_DEFAULT_QUALITY,
	GLM_IMAGE_DEFAULT_SIZE,
	GlmVocabImageError,
	generateGlmVocabImage,
	parseGlmImageQuality,
	parseGlmImageSize,
	parseGlmWatermarkEnv,
} from "./glm-vocab-image";

const PNG_BYTES = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const WEBP_BYTES = new TextEncoder().encode("RIFF\x10\x00\x00\x00WEBPVP8 ");

describe("glm-vocab-image", () => {
	it("builds contextual educational prompt for words and chunks with strict negative rules", () => {
		const wordPrompt = buildVocabIllustrationPrompt({
			word: "resilient",
			entryType: "word",
			pos: "adj.",
			translation: "kiên cường, phục hồi nhanh",
			example: "The bamboo bent in the storm but remained resilient.",
			topic: "Environment",
		});
		expect(wordPrompt).toContain('English word: "resilient"');
		expect(wordPrompt).toContain("part of speech: adj.");
		expect(wordPrompt).toContain("kiên cường, phục hồi nhanh");
		expect(wordPrompt).toContain("bamboo bent in the storm");
		expect(wordPrompt).toContain("learning topic: Environment");
		expect(wordPrompt).toContain("NO text");
		expect(wordPrompt).toContain("NO watermarks");

		const chunkPrompt = buildVocabIllustrationPrompt({
			word: "make ends meet",
			entryType: "chunk",
			translation: "xoay xở đủ sống",
		});
		expect(chunkPrompt).toContain(
			'English phrase/collocation: "make ends meet"',
		);

		const longExamplePrompt = buildVocabIllustrationPrompt({
			word: "a".repeat(200),
			example: "b".repeat(400),
		});
		expect(longExamplePrompt.length).toBeLessThan(900);
	});

	it("validates image size and watermark env parsing", () => {
		expect(parseGlmImageSize(undefined)).toBe(GLM_IMAGE_DEFAULT_SIZE);
		expect(parseGlmImageSize("1024x1024")).toBe("1024x1024");
		expect(parseGlmImageSize("1568x1056")).toBe("1568x1056");
		// Invalid bounds or not multiple of 32 fall back to default
		expect(parseGlmImageSize("256x256")).toBe(GLM_IMAGE_DEFAULT_SIZE);
		expect(parseGlmImageSize("1000x1000")).toBe(GLM_IMAGE_DEFAULT_SIZE);
		expect(parseGlmImageSize("4096x4096")).toBe(GLM_IMAGE_DEFAULT_SIZE);
		expect(parseGlmImageSize("bad")).toBe(GLM_IMAGE_DEFAULT_SIZE);

		expect(parseGlmWatermarkEnv(undefined)).toBeUndefined();
		expect(parseGlmWatermarkEnv("")).toBeUndefined();
		expect(parseGlmWatermarkEnv("true")).toBe(true);
		expect(parseGlmWatermarkEnv("FALSE")).toBe(false);

		expect(parseGlmImageQuality(undefined)).toBe("hd");
		expect(parseGlmImageQuality("standard")).toBe("standard");
		expect(parseGlmImageQuality("STANDARD")).toBe("standard");
		expect(parseGlmImageQuality("unknown")).toBe("hd");
	});

	it("blocks SSRF hosts including http, credentials, loopback, private CIDR, metadata IP, and IPv6 non-global ranges", () => {
		expect(
			assertSafeGeneratedImageUrl(
				"https://aigc-files.bigmodel.cn/api/v1/files/demo.png",
			).hostname,
		).toBe("aigc-files.bigmodel.cn");
		expect(
			assertSafeGeneratedImageUrl("https://[2606:4700:4700::1111]/a.png")
				.hostname,
		).toBe("[2606:4700:4700::1111]");

		const badUrls = [
			"http://aigc-files.bigmodel.cn/a.png",
			"https://user:pass@aigc-files.bigmodel.cn/a.png",
			"https://localhost/a.png",
			"https://127.0.0.1/a.png",
			"https://10.0.0.5/a.png",
			"https://172.16.0.1/a.png",
			"https://192.168.1.10/a.png",
			"https://169.254.169.254/latest/meta-data",
			"https://100.64.0.1/a.png",
			"https://[::1]/a.png",
			"https://[::127.0.0.1]/a.png",
			"https://[::7f00:1]/a.png",
			"https://[64:ff9b::7f00:1]/a.png",
			"https://[fec0::1]/a.png",
			"https://[fd00::1]/a.png",
			"https://[fe80::1]/a.png",
			"https://[2001:db8::1]/a.png",
			"https://[::ffff:127.0.0.1]/a.png",
			"https://service.internal/a.png",
			"https://printer.local/a.png",
			"not-a-url",
		];
		for (const url of badUrls) {
			expect(() => assertSafeGeneratedImageUrl(url), url).toThrowError(
				GlmVocabImageError,
			);
		}
	});

	it("detects PNG/JPEG/WEBP by magic bytes even on CDN MIME mismatch and rejects SVG/HTML active MIMEs", () => {
		expect(detectVocabImageMime(PNG_BYTES, "image/png")).toBe("image/png");
		expect(detectVocabImageMime(PNG_BYTES, "image/jpeg")).toBe("image/png");
		expect(detectVocabImageMime(JPEG_BYTES, "application/octet-stream")).toBe(
			"image/jpeg",
		);
		expect(detectVocabImageMime(JPEG_BYTES, "image/png")).toBe("image/jpeg");
		expect(detectVocabImageMime(JPEG_BYTES, "binary/octet-stream")).toBe(
			"image/jpeg",
		);
		expect(detectVocabImageMime(WEBP_BYTES, null)).toBe("image/webp");
		expect(
			detectVocabImageMime(
				new TextEncoder().encode("<svg></svg>"),
				"image/svg+xml",
			),
		).toBeNull();
		expect(detectVocabImageMime(PNG_BYTES, "image/svg+xml")).toBeNull();
		expect(
			detectVocabImageMime(PNG_BYTES, "text/html; charset=utf-8"),
		).toBeNull();
	});

	it("posts to GLM API omitting watermark_enabled by default, downloads generated URL, and validates bytes", async () => {
		const calls: Array<{ url: string; init?: RequestInit }> = [];
		const fetchImpl: typeof fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			calls.push({ url, init });
			if (url.endsWith("/images/generations")) {
				return new Response(
					JSON.stringify({
						created: 1736800000,
						data: [{ url: "https://sfile.chatglm.cn/generated/apple.png" }],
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

		const result = await generateGlmVocabImage(
			{ word: "apple", translation: "quả táo" },
			{ apiKey: "glm-secret-key", fetchImpl },
		);

		expect(result.contentType).toBe("image/png");
		expect(result.bytes).toEqual(PNG_BYTES);
		expect(calls).toHaveLength(2);
		expect(calls[0]?.url).toBe(
			`${GLM_IMAGE_DEFAULT_BASE_URL}/images/generations`,
		);
		const sentBody = JSON.parse(String(calls[0]?.init?.body)) as Record<
			string,
			unknown
		>;
		expect(sentBody.model).toBe(GLM_IMAGE_DEFAULT_MODEL);
		expect(sentBody.size).toBe(GLM_IMAGE_DEFAULT_SIZE);
		expect(sentBody.quality).toBe(GLM_IMAGE_DEFAULT_QUALITY);
		expect("watermark_enabled" in sentBody).toBe(false);
	});

	it("includes watermark_enabled when explicitly configured and supports b64_json", async () => {
		let sentBody: Record<string, unknown> = {};
		const b64 = btoa(String.fromCharCode(...JPEG_BYTES));
		const fetchImpl: typeof fetch = async (_input, init) => {
			sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
			return new Response(
				JSON.stringify({
					created: 1736800000,
					data: [{ b64_json: b64 }],
				}),
				{ status: 200 },
			);
		};

		const res = await generateGlmVocabImage(
			{ word: "mountain", translation: "ngọn núi" },
			{
				apiKey: "secret",
				baseUrl: "https://open.bigmodel.cn/api/paas/v4/",
				watermarkEnabled: false,
				fetchImpl,
			},
		);

		expect(sentBody.watermark_enabled).toBe(false);
		expect(res.contentType).toBe("image/jpeg");
		expect(res.bytes).toEqual(JPEG_BYTES);
	});

	it("blocks redirect from GLM image URL to private IP", async () => {
		const fetchImpl: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				return new Response(
					JSON.stringify({
						data: [{ url: "https://sfile.chatglm.cn/redirect.png" }],
					}),
					{ status: 200 },
				);
			}
			return new Response(null, {
				status: 302,
				headers: { location: "http://169.254.169.254/latest" },
			});
		};

		await expect(
			generateGlmVocabImage({ word: "test" }, { apiKey: "secret", fetchImpl }),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
		});
	});

	it("maps 429, content filter, timeout, disabled key, and redacts API key from errors", async () => {
		await expect(
			generateGlmVocabImage({ word: "apple" }, { apiKey: "   " }),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_DISABLED,
		});

		const rateLimitFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({ error: { code: "1302", message: "Too fast" } }),
				{ status: 429 },
			);
		await expect(
			generateGlmVocabImage(
				{ word: "apple" },
				{ apiKey: "sk-glm-secret", fetchImpl: rateLimitFetch },
			),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED,
		});

		const blockedFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					error: { code: "1301", message: "Sensitive content detected" },
				}),
				{ status: 400 },
			);
		await expect(
			generateGlmVocabImage(
				{ word: "apple" },
				{ apiKey: "sk-glm-secret", fetchImpl: blockedFetch },
			),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_CONTENT_BLOCKED,
		});

		const secret = "super-secret-glm-key-123";
		const leakFetch: typeof fetch = async () => {
			throw new Error(`request failed with key ${secret}`);
		};
		try {
			await generateGlmVocabImage(
				{ word: "apple" },
				{ apiKey: secret, fetchImpl: leakFetch },
			);
			expect.unreachable();
		} catch (err) {
			expect(err).toBeInstanceOf(GlmVocabImageError);
			expect((err as Error).message).not.toContain(secret);
			expect((err as GlmVocabImageError).code).toBe(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			);
		}

		const slowFetch: typeof fetch = (_input, init) =>
			new Promise((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => {
					reject(init.signal?.reason ?? new Error("aborted"));
				});
			});
		await expect(
			generateGlmVocabImage(
				{ word: "apple" },
				{ apiKey: "secret", timeoutMs: 15, fetchImpl: slowFetch },
			),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT,
		});
	});

	it("aborts streaming download early when chunked image exceeds maxBytes without Content-Length", async () => {
		let cancelled = false;
		const fetchImpl: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				return new Response(
					JSON.stringify({
						data: [{ url: "https://sfile.chatglm.cn/chunked.png" }],
					}),
					{ status: 200 },
				);
			}
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(new Uint8Array(60));
					controller.enqueue(new Uint8Array(60));
				},
				cancel() {
					cancelled = true;
				},
			});
			return new Response(stream, {
				status: 200,
				headers: { "Content-Type": "image/png" },
			});
		};

		await expect(
			generateGlmVocabImage(
				{ word: "oversize" },
				{ apiKey: "secret", maxBytes: 100, fetchImpl },
			),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
		});
		expect(cancelled).toBe(true);
	});

	it("retries transient CDN 404 downloads with Cache-Control: no-cache without regenerating GLM image", async () => {
		let postCalls = 0;
		const getHeaders: Array<HeadersInit | undefined> = [];
		const fetchImpl: typeof fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				postCalls += 1;
				return new Response(
					JSON.stringify({
						data: [{ url: "https://cdn.z.ai/img.png?sig=abc" }],
					}),
					{ status: 200 },
				);
			}
			getHeaders.push(init?.headers);
			if (getHeaders.length < 3) {
				return new Response("Not Found", {
					status: 404,
					headers: { "Content-Type": "text/plain" },
				});
			}
			return new Response(PNG_BYTES, {
				status: 200,
				headers: { "Content-Type": "image/jpeg" },
			});
		};

		const result = await generateGlmVocabImage(
			{ word: "introduce", translation: "giới thiệu" },
			{
				apiKey: "secret",
				downloadRetryDelaysMs: [0, 0],
				fetchImpl,
			},
		);

		expect(postCalls).toBe(1);
		expect(getHeaders).toHaveLength(3);
		expect(getHeaders[0]).toBeUndefined();
		expect(getHeaders[1]).toEqual({ "Cache-Control": "no-cache" });
		expect(getHeaders[2]).toEqual({ "Cache-Control": "no-cache" });
		expect(result.contentType).toBe("image/png");
		expect(result.bytes).toEqual(PNG_BYTES);
	});

	it("reports safe download host/status without query secrets and reports magic bytes details on invalid payload", async () => {
		const perm404Fetch: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				return new Response(
					JSON.stringify({
						data: [
							{
								url: "https://aigc-files.bigmodel.cn/path/missing.png?token=signed-secret-value",
							},
						],
					}),
					{ status: 200 },
				);
			}
			return new Response("nope", {
				status: 404,
				headers: { "Content-Type": "application/xml" },
			});
		};

		try {
			await generateGlmVocabImage(
				{ word: "currently" },
				{
					apiKey: "secret",
					downloadRetryDelaysMs: [0],
					fetchImpl: perm404Fetch,
				},
			);
			expect.unreachable();
		} catch (err) {
			expect(err).toBeInstanceOf(GlmVocabImageError);
			const msg = (err as Error).message;
			expect(msg).toContain("404");
			expect(msg).toContain("host=aigc-files.bigmodel.cn");
			expect(msg).toContain("contentType=application/xml");
			expect(msg).not.toContain("signed-secret-value");
		}

		const badPayload = new TextEncoder().encode("<svg>invalid</svg>");
		const badMimeFetch: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				return new Response(
					JSON.stringify({ data: [{ url: "https://cdn.z.ai/bad.svg" }] }),
					{ status: 200 },
				);
			}
			return new Response(badPayload, {
				status: 200,
				headers: { "Content-Type": "image/svg+xml" },
			});
		};

		try {
			await generateGlmVocabImage(
				{ word: "hobby" },
				{
					apiKey: "secret",
					downloadRetryDelaysMs: [],
					fetchImpl: badMimeFetch,
				},
			);
			expect.unreachable();
		} catch (err) {
			expect(err).toBeInstanceOf(GlmVocabImageError);
			const msg = (err as Error).message;
			expect(msg).toContain("contentType=image/svg+xml");
			expect(msg).toContain(`bytes=${badPayload.byteLength}`);
			expect(msg).toContain("magic=3c 73 76 67 3e 69 6e 76");
		}
	});

	it("retries once with simplified English fallback prompt after 1301 content block and parses Retry-After on 429", async () => {
		const promptsSent: string[] = [];
		const fallbackFetch: typeof fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				const body = JSON.parse(String(init?.body)) as { prompt: string };
				promptsSent.push(body.prompt);
				if (promptsSent.length === 1) {
					return new Response(
						JSON.stringify({
							error: { code: "1301", message: "Content filtered" },
						}),
						{ status: 400 },
					);
				}
				return new Response(
					JSON.stringify({
						data: [{ b64_json: btoa(String.fromCharCode(...PNG_BYTES)) }],
					}),
					{ status: 200 },
				);
			}
			throw new Error("unexpected fetch");
		};

		const result = await generateGlmVocabImage(
			{
				word: "hometown",
				translation: "quê hương",
				example: "I miss my peaceful hometown.",
			},
			{ apiKey: "secret", fetchImpl: fallbackFetch },
		);

		expect(promptsSent).toHaveLength(2);
		expect(promptsSent[1]).toBe(
			buildSafeFallbackVocabPrompt({ word: "hometown" }),
		);
		expect(result.prompt).toBe(promptsSent[1]);
		expect(result.contentType).toBe("image/png");

		const rateLimitRetryAfterFetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({ error: { code: "1302", message: "Slow down" } }),
				{ status: 429, headers: { "Retry-After": "12" } },
			);

		try {
			await generateGlmVocabImage(
				{ word: "apple" },
				{ apiKey: "secret", fetchImpl: rateLimitRetryAfterFetch },
			);
			expect.unreachable();
		} catch (err) {
			expect(err).toBeInstanceOf(GlmVocabImageError);
			expect((err as GlmVocabImageError).code).toBe(
				VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED,
			);
			expect((err as GlmVocabImageError).retryAfterMs).toBe(12_000);
		}
	});

	it("invokes globalThis.fetch with globalThis receiver when fetchImpl is omitted across POST, 1301 fallback, redirect, and CDN 404 retry", async () => {
		const originalFetch = globalThis.fetch;
		const observedSteps: string[] = [];
		let postAttempts = 0;
		let cdnGetAttempts = 0;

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
			observedSteps.push(`${init?.method ?? "GET"} ${url}`);
			if (url.endsWith("/images/generations")) {
				postAttempts += 1;
				if (postAttempts === 1) {
					return new Response(
						JSON.stringify({
							error: { code: "1301", message: "Content filtered" },
						}),
						{ status: 400, headers: { "Content-Type": "application/json" } },
					);
				}
				return new Response(
					JSON.stringify({
						data: [{ url: "https://sfile.chatglm.cn/generated/apple.png" }],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url === "https://sfile.chatglm.cn/generated/apple.png") {
				return new Response(null, {
					status: 302,
					headers: { location: "https://cdn.z.ai/generated/apple.png" },
				});
			}
			cdnGetAttempts += 1;
			if (cdnGetAttempts === 1) {
				return new Response("Not Found", { status: 404 });
			}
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
			const result = await generateGlmVocabImage(
				{ word: "resilient", translation: "kiên cường" },
				{ apiKey: "glm-secret", downloadRetryDelaysMs: [0] },
			);
			expect(result.contentType).toBe("image/png");
			expect(result.bytes).toEqual(PNG_BYTES);
			expect(observedSteps).toEqual([
				`POST ${GLM_IMAGE_DEFAULT_BASE_URL}/images/generations`,
				`POST ${GLM_IMAGE_DEFAULT_BASE_URL}/images/generations`,
				"GET https://sfile.chatglm.cn/generated/apple.png",
				"GET https://cdn.z.ai/generated/apple.png",
				"GET https://sfile.chatglm.cn/generated/apple.png",
				"GET https://cdn.z.ai/generated/apple.png",
			]);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("supports explicit globalThis.fetch with globalThis receiver and does not leak opts via this to custom fetchImpl", async () => {
		const originalFetch = globalThis.fetch;

		async function strictWorkersFetch(
			this: unknown,
			input: RequestInfo | URL,
		): Promise<Response> {
			if (this !== globalThis) {
				throw new TypeError(
					"Illegal invocation: function called with incorrect `this` reference.",
				);
			}
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				return new Response(
					JSON.stringify({
						data: [{ url: "https://sfile.chatglm.cn/generated/explicit.png" }],
					}),
					{ status: 200 },
				);
			}
			return new Response(PNG_BYTES, {
				status: 200,
				headers: { "Content-Type": "image/png" },
			});
		}

		globalThis.fetch = strictWorkersFetch as typeof fetch;
		try {
			const explicitRes = await generateGlmVocabImage(
				{ word: "apple" },
				{ apiKey: "glm-secret", fetchImpl: globalThis.fetch },
			);
			expect(explicitRes.contentType).toBe("image/png");
			expect(explicitRes.bytes).toEqual(PNG_BYTES);
		} finally {
			globalThis.fetch = originalFetch;
		}

		const customReceivers: unknown[] = [];
		async function customFetch(
			this: unknown,
			input: RequestInfo | URL,
		): Promise<Response> {
			customReceivers.push(this);
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				return new Response(
					JSON.stringify({
						data: [{ url: "https://sfile.chatglm.cn/generated/custom.png" }],
					}),
					{ status: 200 },
				);
			}
			return new Response(PNG_BYTES, {
				status: 200,
				headers: { "Content-Type": "image/png" },
			});
		}

		const customRes = await generateGlmVocabImage(
			{ word: "apple" },
			{ apiKey: "glm-secret", fetchImpl: customFetch as typeof fetch },
		);
		expect(customRes.bytes).toEqual(PNG_BYTES);
		expect(customReceivers).toHaveLength(2);
		for (const receiver of customReceivers) {
			expect(receiver).toBeUndefined();
		}

		const boundClient = {
			receivers: [] as unknown[],
			async doFetch(input: RequestInfo | URL): Promise<Response> {
				this.receivers.push(this);
				const url = typeof input === "string" ? input : input.toString();
				if (url.endsWith("/images/generations")) {
					return new Response(
						JSON.stringify({
							data: [{ url: "https://sfile.chatglm.cn/generated/bound.png" }],
						}),
						{ status: 200 },
					);
				}
				return new Response(PNG_BYTES, {
					status: 200,
					headers: { "Content-Type": "image/png" },
				});
			},
		};
		const boundRes = await generateGlmVocabImage(
			{ word: "apple" },
			{
				apiKey: "glm-secret",
				fetchImpl: boundClient.doFetch.bind(boundClient) as typeof fetch,
			},
		);
		expect(boundRes.bytes).toEqual(PNG_BYTES);
		expect(boundClient.receivers).toEqual([boundClient, boundClient]);
	});

	it("retries CDN 200 HTML/XML or 0-byte stubs, never retries svg+xml, preserves redacted download error, and maps code 1113", async () => {
		// 1. CDN 200 HTML/XML stub then 0-byte then PNG succeeds
		let getAttempt = 0;
		const cdnPropagationFetch: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				return new Response(
					JSON.stringify({
						data: [{ url: "https://cdn.bigmodel.cn/image.png?token=secret-t" }],
					}),
					{ status: 200 },
				);
			}
			getAttempt += 1;
			if (getAttempt === 1) {
				return new Response("<Error><Code>NoSuchKey</Code></Error>", {
					status: 200,
					headers: { "Content-Type": "application/xml" },
				});
			}
			if (getAttempt === 2) {
				return new Response(new Uint8Array(0), {
					status: 200,
					headers: { "Content-Type": "image/png" },
				});
			}
			return new Response(PNG_BYTES, {
				status: 200,
				headers: { "Content-Type": "image/png" },
			});
		};
		const recovered = await generateGlmVocabImage(
			{ word: "stub" },
			{
				apiKey: "glm-secret",
				downloadRetryDelaysMs: [0, 0],
				fetchImpl: cdnPropagationFetch,
			},
		);
		expect(recovered.bytes).toEqual(PNG_BYTES);
		expect(getAttempt).toBe(3);

		// 2. image/svg+xml is hard-disallowed and never retried
		let svgGets = 0;
		const svgFetch: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				return new Response(
					JSON.stringify({
						data: [{ url: "https://cdn.z.ai/bad.svg" }],
					}),
					{ status: 200 },
				);
			}
			svgGets += 1;
			return new Response("<svg/>", {
				status: 200,
				headers: { "Content-Type": "image/svg+xml" },
			});
		};
		await expect(
			generateGlmVocabImage(
				{ word: "svg" },
				{
					apiKey: "glm-secret",
					downloadRetryDelaysMs: [0, 0],
					fetchImpl: svgFetch,
				},
			),
		).rejects.toBeInstanceOf(GlmVocabImageError);
		expect(svgGets).toBe(1);

		// 3. Thrown download network error keeps host and redacts query token
		const networkErrFetch: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/images/generations")) {
				return new Response(
					JSON.stringify({
						data: [
							{ url: "https://sfile.chatglm.cn/a.png?Signature=top-secret" },
						],
					}),
					{ status: 200 },
				);
			}
			throw new TypeError(
				"fetch failed for https://sfile.chatglm.cn/a.png?Signature=top-secret",
			);
		};
		try {
			await generateGlmVocabImage(
				{ word: "net" },
				{
					apiKey: "glm-secret",
					downloadRetryDelaysMs: [],
					fetchImpl: networkErrFetch,
				},
			);
			expect.unreachable();
		} catch (err) {
			expect(err).toBeInstanceOf(GlmVocabImageError);
			const msg = (err as Error).message;
			expect(msg).toContain("host=sfile.chatglm.cn");
			expect(msg).toContain("fetch failed");
			expect(msg).not.toContain("top-secret");
		}

		// 4. Error code 1113 (insufficient balance) even on HTTP 400 maps to rate-limited
		const balance1113Fetch: typeof fetch = async () =>
			new Response(
				JSON.stringify({
					error: {
						code: "1113",
						message: "Insufficient balance or no resource package",
					},
				}),
				{ status: 400, headers: { "Content-Type": "application/json" } },
			);
		await expect(
			generateGlmVocabImage(
				{ word: "quota" },
				{ apiKey: "glm-secret", fetchImpl: balance1113Fetch },
			),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED,
		});
	});
});
