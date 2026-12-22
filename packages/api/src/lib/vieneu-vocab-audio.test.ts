import { describe, expect, it } from "vitest";
import { VOCAB_ERROR_CODES } from "../contracts";
import {
	buildVieneuVocabAudioKey,
	buildVocabAudioDedupKey,
	generateVieneuVocabAudio,
	isEnglishDeckLang,
	isVieneuAudioKey,
	normalizeVieneuVoiceSlug,
	sanitizeVocabSpeechText,
	VIENEU_SPEECH_MAX_CHARS,
	VIENEU_TTS_DEFAULT_BASE_URL,
	VIENEU_TTS_DEFAULT_MODEL,
	VIENEU_TTS_DEFAULT_VOICE,
	VieneuVocabAudioError,
} from "./vieneu-vocab-audio";

const MP3_FRAME = new Uint8Array([
	0xff, 0xfb, 0x90, 0x64, 0x00, 0x00, 0x00, 0x00,
]);
const MP3_ID3 = new Uint8Array([
	0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0a, 0x54, 0x49, 0x54,
	0x32, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

describe("vieneu-vocab-audio", () => {
	it("sanitizes all 14 canonical vocab speech text cases and guards UTF-16 surrogates", () => {
		const cases: ReadonlyArray<[string, string]> = [
			["be from + (city / country)", "be from"],
			["affect / effect", "affect, effect"],
			["look forward to + V-ing", "look forward to"],
			["make friends with sb", "make friends with somebody"],
			["take care of sb/sth", "take care of somebody or something"],
			["pick (sb) up", "pick somebody up"],
			["not only … but also", "not only, but also"],
			["too ___ to + V0", "too, to"],
			["sustainable (adj.)", "sustainable"],
			["colour / color (UK/US)", "colour, color"],
			["  resilient  ", "resilient"],
			["??? --- ...", ""],
			["talk to + sb", "talk to somebody"],
			["go to + (school / work)", "go to"],
		];
		for (const [raw, expected] of cases) {
			expect(sanitizeVocabSpeechText(raw), raw).toBe(expected);
		}

		// Surrogate pair right across the 240-char cap must not leave a lone high surrogate
		const prefix = "a".repeat(VIENEU_SPEECH_MAX_CHARS - 1);
		const truncated = sanitizeVocabSpeechText(`${prefix}\u{1F600}tail`);
		expect(truncated.length).toBeLessThanOrEqual(VIENEU_SPEECH_MAX_CHARS);
		const lastCode = truncated.charCodeAt(truncated.length - 1);
		expect(lastCode < 0xd800 || lastCode > 0xdbff).toBe(true);
	});

	it("handles language check, voice slug normalization, R2 key helpers (including hyphenated slugs/UUIDs), and dedup keys", () => {
		expect(isEnglishDeckLang(undefined)).toBe(true);
		expect(isEnglishDeckLang(null)).toBe(true);
		expect(isEnglishDeckLang("")).toBe(true);
		expect(isEnglishDeckLang("en")).toBe(true);
		expect(isEnglishDeckLang("en-GB")).toBe(true);
		expect(isEnglishDeckLang("EN-us")).toBe(true);
		expect(isEnglishDeckLang("vi")).toBe(false);
		expect(isEnglishDeckLang("ja")).toBe(false);

		expect(normalizeVieneuVoiceSlug(undefined)).toBe("michael");
		expect(normalizeVieneuVoiceSlug("  ")).toBe("michael");
		expect(normalizeVieneuVoiceSlug("Michael Pro!")).toBe("michael-pro");

		const key = buildVieneuVocabAudioKey({
			orgId: "org-1",
			wordId: "w-1",
			voiceSlug: "Michael",
			uuid: "550e8400-e29b-41d4-a716-446655440000",
		});
		expect(key).toBe(
			"vocab/org-1/w-1/vieneu-michael-550e8400-e29b-41d4-a716-446655440000.mp3",
		);
		expect(isVieneuAudioKey(key)).toBe(true);
		expect(isVieneuAudioKey(key, "michael")).toBe(true);
		expect(isVieneuAudioKey(key, "other-voice")).toBe(false);

		const hyphenVoiceKey = buildVieneuVocabAudioKey({
			orgId: "org-1",
			wordId: "w-2",
			voiceSlug: "us-michael",
			uuid: "12345678-1234-1234-1234-123456789abc",
		});
		expect(isVieneuAudioKey(hyphenVoiceKey)).toBe(true);
		expect(isVieneuAudioKey(hyphenVoiceKey, "us-michael")).toBe(true);
		expect(isVieneuAudioKey(hyphenVoiceKey, "us")).toBe(false);

		expect(isVieneuAudioKey("vocab/org-1/w-1/manual-upload-12345")).toBe(false);
		expect(isVieneuAudioKey(null)).toBe(false);

		expect(buildVocabAudioDedupKey("org-1", "talk to + sb")).toBe(
			buildVocabAudioDedupKey("org-1", "Talk To Somebody"),
		);
		expect(buildVocabAudioDedupKey("org-1", "???")).toBe("");
	});

	it("preserves globalThis receiver for omitted fetchImpl and explicit globalThis.fetch, and does not leak options to custom fetchImpl", async () => {
		const originalFetch = globalThis.fetch;

		async function strictWorkersFetch(
			this: unknown,
			_input: RequestInfo | URL,
			_init?: RequestInit,
		): Promise<Response> {
			if (this !== globalThis) {
				throw new TypeError(
					"Illegal invocation: function called with incorrect `this` reference.",
				);
			}
			return new Response(MP3_ID3, {
				status: 200,
				headers: {
					"Content-Type": "audio/mpeg",
					"Content-Length": String(MP3_ID3.byteLength),
				},
			});
		}

		globalThis.fetch = strictWorkersFetch as typeof fetch;
		try {
			const omittedRes = await generateVieneuVocabAudio(
				{ word: "resilient" },
				{ apiKey: "vn-secret" },
			);
			expect(omittedRes.contentType).toBe("audio/mpeg");
			expect(omittedRes.bytes).toEqual(MP3_ID3);

			const explicitRes = await generateVieneuVocabAudio(
				{ word: "resilient" },
				{ apiKey: "vn-secret", fetchImpl: globalThis.fetch },
			);
			expect(explicitRes.contentType).toBe("audio/mpeg");
			expect(explicitRes.bytes).toEqual(MP3_ID3);
		} finally {
			globalThis.fetch = originalFetch;
		}

		const customReceivers: unknown[] = [];
		async function customFetch(
			this: unknown,
			_input: RequestInfo | URL,
		): Promise<Response> {
			customReceivers.push(this);
			return new Response(MP3_FRAME, {
				status: 200,
				headers: { "Content-Type": "audio/mpeg" },
			});
		}

		const customRes = await generateVieneuVocabAudio(
			{ word: "resilient" },
			{ apiKey: "vn-secret", fetchImpl: customFetch as typeof fetch },
		);
		expect(customRes.bytes).toEqual(MP3_FRAME);
		expect(customReceivers).toEqual([undefined]);

		const boundClient = {
			receivers: [] as unknown[],
			async doFetch(): Promise<Response> {
				this.receivers.push(this);
				return new Response(MP3_FRAME, {
					status: 200,
					headers: { "Content-Type": "audio/mpeg" },
				});
			},
		};
		const boundRes = await generateVieneuVocabAudio(
			{ word: "resilient" },
			{
				apiKey: "vn-secret",
				fetchImpl: boundClient.doFetch.bind(boundClient) as typeof fetch,
			},
		);
		expect(boundRes.bytes).toEqual(MP3_FRAME);
		expect(boundClient.receivers).toEqual([boundClient]);
	});

	it("sends exact payload and auth header and extracts safe telemetry headers", async () => {
		let capturedUrl = "";
		let capturedInit: RequestInit | undefined;
		const fetchImpl: typeof fetch = async (input, init) => {
			capturedUrl = typeof input === "string" ? input : input.toString();
			capturedInit = init;
			return new Response(MP3_ID3, {
				status: 200,
				headers: {
					"Content-Type": "audio/mpeg; charset=binary",
					"X-Tokens-Charged": "60",
					"X-Tokens-Remaining": "367125",
					"X-RateLimit-Limit": "500",
					"X-RateLimit-Remaining": "499",
					"X-RateLimit-Reset": "42",
					"X-Vieneu-Job-Id": "job-abc-123",
					"X-Request-Id": "req-xyz-789",
				},
			});
		};

		const result = await generateVieneuVocabAudio(
			{ word: "look forward to + V-ing" },
			{ apiKey: "vn-key-123", fetchImpl },
		);

		expect(capturedUrl).toBe(`${VIENEU_TTS_DEFAULT_BASE_URL}/audio/speech`);
		expect(capturedInit?.method).toBe("POST");
		const headers = new Headers(capturedInit?.headers);
		expect(headers.get("authorization")).toBe("Bearer vn-key-123");
		expect(headers.get("content-type")).toBe("application/json");
		expect(JSON.parse(String(capturedInit?.body))).toEqual({
			model: VIENEU_TTS_DEFAULT_MODEL,
			voice: VIENEU_TTS_DEFAULT_VOICE,
			input: "look forward to",
			response_format: "mp3",
		});
		expect(result.spokenText).toBe("look forward to");
		expect(result.telemetry).toEqual({
			tokensCharged: 60,
			tokensRemaining: 367125,
			rateLimitLimit: 500,
			rateLimitRemaining: 499,
			rateLimitResetSec: 42,
			jobId: "job-abc-123",
			requestId: "req-xyz-789",
		});
	});

	it("validates MP3 magic bytes, rejects bad MIMEs, empty payloads, and oversize chunked streams", async () => {
		const htmlFetch: typeof fetch = async () =>
			new Response("<html>oops</html>", {
				status: 200,
				headers: { "Content-Type": "text/html" },
			});
		await expect(
			generateVieneuVocabAudio(
				{ word: "apple" },
				{ apiKey: "k", fetchImpl: htmlFetch },
			),
		).rejects.toMatchObject({ code: VOCAB_ERROR_CODES.AUDIO_GEN_FAILED });

		const fakeMp3Fetch: typeof fetch = async () =>
			new Response(JSON.stringify({ not: "audio" }), {
				status: 200,
				headers: { "Content-Type": "audio/mpeg" },
			});
		await expect(
			generateVieneuVocabAudio(
				{ word: "apple" },
				{ apiKey: "k", fetchImpl: fakeMp3Fetch },
			),
		).rejects.toMatchObject({ code: VOCAB_ERROR_CODES.AUDIO_GEN_FAILED });

		const pngAsMp3Fetch: typeof fetch = async () =>
			new Response(
				new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
				{
					status: 200,
					headers: { "Content-Type": "audio/mpeg" },
				},
			);
		await expect(
			generateVieneuVocabAudio(
				{ word: "apple" },
				{ apiKey: "k", fetchImpl: pngAsMp3Fetch },
			),
		).rejects.toMatchObject({ code: VOCAB_ERROR_CODES.AUDIO_GEN_FAILED });

		const emptyFetch: typeof fetch = async () =>
			new Response(new Uint8Array(0), {
				status: 200,
				headers: { "Content-Type": "audio/mpeg" },
			});
		await expect(
			generateVieneuVocabAudio(
				{ word: "apple" },
				{ apiKey: "k", fetchImpl: emptyFetch },
			),
		).rejects.toMatchObject({ code: VOCAB_ERROR_CODES.AUDIO_GEN_FAILED });

		let cancelled = false;
		const oversizeFetch: typeof fetch = async () =>
			new Response(
				new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(new Uint8Array(60));
						controller.enqueue(new Uint8Array(60));
					},
					cancel() {
						cancelled = true;
					},
				}),
				{ status: 200, headers: { "Content-Type": "audio/mpeg" } },
			);
		await expect(
			generateVieneuVocabAudio(
				{ word: "apple" },
				{ apiKey: "k", maxBytes: 100, fetchImpl: oversizeFetch },
			),
		).rejects.toMatchObject({ code: VOCAB_ERROR_CODES.AUDIO_GEN_FAILED });
		expect(cancelled).toBe(true);
	});

	it("maps disabled key, invalid input, auth, quota, rate limit, timeout, caller abort, and redacts apiKey", async () => {
		await expect(
			generateVieneuVocabAudio({ word: "apple" }, { apiKey: "   " }),
		).rejects.toMatchObject({ code: VOCAB_ERROR_CODES.AUDIO_GEN_DISABLED });

		await expect(
			generateVieneuVocabAudio({ word: "??? ---" }, { apiKey: "k" }),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.AUDIO_GEN_INVALID_INPUT,
		});

		const secret = "vn-super-secret-999";
		for (const status of [401, 403]) {
			const authErrFetch: typeof fetch = async () =>
				new Response(`bad token ${secret}`, { status });
			try {
				await generateVieneuVocabAudio(
					{ word: "apple" },
					{ apiKey: secret, fetchImpl: authErrFetch },
				);
				expect.unreachable();
			} catch (err) {
				expect(err).toBeInstanceOf(VieneuVocabAudioError);
				expect((err as VieneuVocabAudioError).code).toBe(
					VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
				);
				expect((err as Error).message).not.toContain(secret);
			}
		}

		// 402 -> quota exceeded
		const payFetch: typeof fetch = async () =>
			new Response("payment required", { status: 402 });
		await expect(
			generateVieneuVocabAudio(
				{ word: "apple" },
				{ apiKey: secret, fetchImpl: payFetch },
			),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED,
		});

		// 429 with tokensRemaining = 0 -> quota exceeded
		const zeroTokenFetch: typeof fetch = async () =>
			new Response("limit", {
				status: 429,
				headers: { "X-Tokens-Remaining": "0" },
			});
		await expect(
			generateVieneuVocabAudio(
				{ word: "apple" },
				{ apiKey: secret, fetchImpl: zeroTokenFetch },
			),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED,
		});

		// 429 with quota message body -> quota exceeded
		const bodyQuotaFetch: typeof fetch = async () =>
			new Response(JSON.stringify({ message: "Insufficient token balance" }), {
				status: 429,
			});
		await expect(
			generateVieneuVocabAudio(
				{ word: "apple" },
				{ apiKey: secret, fetchImpl: bodyQuotaFetch },
			),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED,
		});

		// 429 rate limit with Retry-After
		const rlRetryAfterFetch: typeof fetch = async () =>
			new Response("slow down", {
				status: 429,
				headers: { "Retry-After": "9", "X-RateLimit-Reset": "30" },
			});
		await expect(
			generateVieneuVocabAudio(
				{ word: "apple" },
				{ apiKey: secret, fetchImpl: rlRetryAfterFetch },
			),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED,
			retryAfterMs: 9_000,
		});

		// 429 rate limit with delta X-RateLimit-Reset
		const rlDeltaFetch: typeof fetch = async () =>
			new Response("slow down", {
				status: 429,
				headers: { "X-RateLimit-Reset": "15" },
			});
		await expect(
			generateVieneuVocabAudio(
				{ word: "apple" },
				{ apiKey: secret, fetchImpl: rlDeltaFetch },
			),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED,
			retryAfterMs: 15_000,
		});

		// 429 rate limit with epoch X-RateLimit-Reset
		const epochSec = Math.floor(Date.now() / 1000) + 12;
		const rlEpochFetch: typeof fetch = async () =>
			new Response("slow down", {
				status: 429,
				headers: { "X-RateLimit-Reset": String(epochSec) },
			});
		try {
			await generateVieneuVocabAudio(
				{ word: "apple" },
				{ apiKey: secret, fetchImpl: rlEpochFetch },
			);
			expect.unreachable();
		} catch (err) {
			const e = err as VieneuVocabAudioError;
			expect(e.code).toBe(VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED);
			expect(e.retryAfterMs).toBeGreaterThan(8_000);
			expect(e.retryAfterMs).toBeLessThanOrEqual(13_000);
		}

		// 400 / 422 -> INVALID_INPUT
		const badInputFetch: typeof fetch = async () =>
			new Response(JSON.stringify({ message: "bad input" }), { status: 422 });
		await expect(
			generateVieneuVocabAudio(
				{ word: "apple" },
				{ apiKey: secret, fetchImpl: badInputFetch },
			),
		).rejects.toMatchObject({
			code: VOCAB_ERROR_CODES.AUDIO_GEN_INVALID_INPUT,
		});

		// 500 -> FAILED + key redacted
		const err500Fetch: typeof fetch = async () =>
			new Response(`upstream boom ${secret}`, { status: 500 });
		try {
			await generateVieneuVocabAudio(
				{ word: "apple" },
				{ apiKey: secret, fetchImpl: err500Fetch },
			);
			expect.unreachable();
		} catch (err) {
			expect((err as VieneuVocabAudioError).code).toBe(
				VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
			);
			expect((err as Error).message).not.toContain(secret);
		}

		// Timeout -> TIMEOUT
		const slowFetch: typeof fetch = (_input, init) =>
			new Promise((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => {
					reject(init.signal?.reason ?? new Error("aborted"));
				});
			});
		await expect(
			generateVieneuVocabAudio(
				{ word: "apple" },
				{ apiKey: secret, timeoutMs: 15, fetchImpl: slowFetch },
			),
		).rejects.toMatchObject({ code: VOCAB_ERROR_CODES.AUDIO_GEN_TIMEOUT });

		// Caller abort rethrows reason
		const controller = new AbortController();
		const reason = new Error("user-cancelled");
		controller.abort(reason);
		await expect(
			generateVieneuVocabAudio(
				{ word: "apple" },
				{ apiKey: secret, signal: controller.signal, fetchImpl: slowFetch },
			),
		).rejects.toBe(reason);
	});
});
