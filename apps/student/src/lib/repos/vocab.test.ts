// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/query-client";
import { fetchVocabAudioObjectUrl } from "./vocab";

describe("fetchVocabAudioObjectUrl (#desktop-vocab-audio)", () => {
	const originalFetch = globalThis.fetch;
	const originalCreateObjectURL = URL.createObjectURL;

	beforeEach(() => {
		vi.useFakeTimers();
		URL.createObjectURL = vi.fn(
			(blob: Blob) => `blob:http://localhost/${blob.type}`,
		);
	});

	afterEach(() => {
		vi.useRealTimers();
		globalThis.fetch = originalFetch;
		URL.createObjectURL = originalCreateObjectURL;
		vi.restoreAllMocks();
	});

	it("normalizes audio/mp3 to audio/mpeg when building the object URL", async () => {
		globalThis.fetch = vi.fn(
			async () =>
				new Response(new Uint8Array([0x49, 0x44, 0x33]), {
					status: 200,
					headers: { "Content-Type": "audio/mp3; charset=binary" },
				}),
		);

		const url = await fetchVocabAudioObjectUrl("w-mp3");
		expect(url).toBe("blob:http://localhost/audio/mpeg");
	});

	it("retries once after transient network error or HTTP 5xx and succeeds", async () => {
		let calls = 0;
		globalThis.fetch = vi.fn(async () => {
			calls += 1;
			if (calls === 1) {
				throw new TypeError("Failed to fetch");
			}
			return new Response(new Uint8Array([1, 2, 3]), {
				status: 200,
				headers: { "Content-Type": "audio/mpeg" },
			});
		});

		const pendingNet = fetchVocabAudioObjectUrl("w-net");
		await vi.advanceTimersByTimeAsync(200);
		expect(await pendingNet).toBe("blob:http://localhost/audio/mpeg");
		expect(calls).toBe(2);

		let serverCalls = 0;
		globalThis.fetch = vi.fn(async () => {
			serverCalls += 1;
			if (serverCalls === 1) {
				return new Response("upstream down", { status: 503 });
			}
			return new Response(new Uint8Array([4, 5, 6]), {
				status: 200,
				headers: { "Content-Type": "audio/wav" },
			});
		});

		const pending503 = fetchVocabAudioObjectUrl("w-503");
		await vi.advanceTimersByTimeAsync(200);
		expect(await pending503).toBe("blob:http://localhost/audio/wav");
		expect(serverCalls).toBe(2);
	});

	it("does NOT retry on 4xx responses or AbortError", async () => {
		let notFoundCalls = 0;
		globalThis.fetch = vi.fn(async () => {
			notFoundCalls += 1;
			return new Response(JSON.stringify({ code: "AUDIO_NOT_FOUND" }), {
				status: 404,
				headers: { "Content-Type": "application/json" },
			});
		});

		await expect(fetchVocabAudioObjectUrl("w-404")).rejects.toBeInstanceOf(
			HttpError,
		);
		expect(notFoundCalls).toBe(1);

		let abortCalls = 0;
		const controller = new AbortController();
		globalThis.fetch = vi.fn(async () => {
			abortCalls += 1;
			controller.abort();
			throw new DOMException("Aborted", "AbortError");
		});

		await expect(
			fetchVocabAudioObjectUrl("w-abort", controller.signal),
		).rejects.toThrow();
		expect(abortCalls).toBe(1);
	});

	it("cancels retry sleep immediately when aborted during transient backoff", async () => {
		const controller = new AbortController();
		const fetchSpy = vi.fn(async () => {
			throw new TypeError("Temporary error");
		});
		globalThis.fetch = fetchSpy;

		const promise = fetchVocabAudioObjectUrl(
			"w-abort-sleep",
			controller.signal,
		);
		const captured = promise.catch((err: unknown) => err);
		await vi.advanceTimersByTimeAsync(10);
		controller.abort();
		const err = await captured;
		expect(err).toBeInstanceOf(DOMException);
		expect((err as DOMException).name).toBe("AbortError");
		expect(fetchSpy).toHaveBeenCalledTimes(1);
	});
});
