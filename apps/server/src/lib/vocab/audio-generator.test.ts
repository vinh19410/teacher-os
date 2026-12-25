import { describe, expect, test } from "vitest";
import {
	createVieneuVocabAudioGenerator,
	resolveVieneuVoiceSlug,
} from "./audio-generator";

const MP3_ID3 = new Uint8Array([
	0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0a, 0x54, 0x49, 0x54,
	0x32, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

describe("createVieneuVocabAudioGenerator", () => {
	test("returns undefined when VIENEU_API_KEY is missing or blank and normalizes voice slug", () => {
		expect(createVieneuVocabAudioGenerator({})).toBeUndefined();
		expect(
			createVieneuVocabAudioGenerator({ VIENEU_API_KEY: "   " }),
		).toBeUndefined();
		expect(resolveVieneuVoiceSlug({})).toBe("michael");
		expect(resolveVieneuVoiceSlug({ VIENEU_TTS_VOICE: "Michael US!" })).toBe(
			"michael-us",
		);
	});

	test("invokes globalThis.fetch with globalThis receiver, sends expected payload, extracts telemetry, and propagates AbortSignal", async () => {
		const originalFetch = globalThis.fetch;
		const calls: Array<{
			method: string;
			url: string;
			body: Record<string, unknown>;
			hasAbortSignal: boolean;
		}> = [];

		async function strictWorkersFetch(
			this: unknown,
			input: RequestInfo | URL,
			init?: RequestInit,
		): Promise<Response> {
			if (this !== globalThis) {
				throw new TypeError(
					"Illegal invocation: function called with incorrect `this` reference.",
				);
			}
			const url = typeof input === "string" ? input : input.toString();
			calls.push({
				method: init?.method ?? "GET",
				url,
				body: JSON.parse(String(init?.body)) as Record<string, unknown>,
				hasAbortSignal: init?.signal instanceof AbortSignal,
			});
			return new Response(MP3_ID3, {
				status: 200,
				headers: {
					"Content-Type": "audio/mpeg",
					"Content-Length": String(MP3_ID3.byteLength),
					"X-Tokens-Charged": "60",
					"X-Tokens-Remaining": "360000",
					"X-Vieneu-Job-Id": "job-1",
					"X-Request-Id": "req-1",
				},
			});
		}

		const generator = createVieneuVocabAudioGenerator({
			VIENEU_API_KEY: "vn-secret",
			VIENEU_TTS_VOICE: "Michael",
		});
		expect(generator).toBeDefined();
		if (!generator) throw new Error("expected generator");
		expect(generator.voiceSlug).toBe("michael");

		const controller = new AbortController();
		globalThis.fetch = strictWorkersFetch as typeof fetch;
		try {
			const res = await generator.generate(
				{ word: "sustainable (adj.)", lang: "en" },
				controller.signal,
			);
			expect(res.contentType).toBe("audio/mpeg");
			expect(res.bytes).toEqual(MP3_ID3);
			expect(res.spokenText).toBe("sustainable");
			expect(res.voiceSlug).toBe("michael");
			expect(res.telemetry).toEqual({
				tokensCharged: 60,
				tokensRemaining: 360000,
				jobId: "job-1",
				requestId: "req-1",
			});
			expect(calls).toEqual([
				{
					method: "POST",
					url: "https://api.vieneu.io/api/v1/audio/speech",
					body: {
						model: "vieneu-v4",
						voice: "Michael",
						input: "sustainable",
						response_format: "mp3",
					},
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
