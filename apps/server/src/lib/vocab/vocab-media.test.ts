import { describe, expect, test } from "vitest";
import type { MediaStore, StoredMedia } from "../media-store";
import {
	aacAdtsBytes,
	mp3Bytes,
	mp3Id3Bytes,
	mp4Bytes,
	oggBytes,
	pngBytes,
	wavBytes,
	webmBytes,
} from "../test-media-fixtures";
import {
	detectAllowedLibraryAudioMime,
	normalizeLibraryAudioMime,
	proxyAllowedLibraryMedia,
	resolveAudioFileExtension,
	serveStoredVocabAudio,
} from "./vocab-media";

function createTestMediaStore(opts?: {
	withHeadAndRange?: boolean;
}): MediaStore & {
	objects: Map<string, { bytes: Uint8Array; contentType: string }>;
} {
	const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
	const withHeadAndRange = opts?.withHeadAndRange ?? false;
	return {
		objects,
		async put(key, body, meta) {
			const reader = body.getReader();
			const chunks: Uint8Array[] = [];
			let total = 0;
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				if (value) {
					chunks.push(value);
					total += value.byteLength;
				}
			}
			const combined = new Uint8Array(total);
			let offset = 0;
			for (const chunk of chunks) {
				combined.set(chunk, offset);
				offset += chunk.byteLength;
			}
			objects.set(key, { bytes: combined, contentType: meta.contentType });
		},
		...(withHeadAndRange
			? {
					async head(key) {
						const found = objects.get(key);
						if (!found) return null;
						return {
							contentType: found.contentType,
							size: found.bytes.byteLength,
						};
					},
				}
			: {}),
		async get(key, range): Promise<StoredMedia | null> {
			const found = objects.get(key);
			if (!found) return null;
			if (withHeadAndRange && range) {
				const clampedLength = Math.min(
					range.length,
					Math.max(0, found.bytes.byteLength - range.offset),
				);
				const slice = found.bytes.subarray(
					range.offset,
					range.offset + clampedLength,
				);
				return {
					body: new ReadableStream({
						start(controller) {
							controller.enqueue(slice);
							controller.close();
						},
					}),
					contentType: found.contentType,
					size: found.bytes.byteLength,
					range: { offset: range.offset, length: clampedLength },
				};
			}
			return {
				body: new ReadableStream({
					start(controller) {
						controller.enqueue(found.bytes);
						controller.close();
					},
				}),
				contentType: found.contentType,
				size: found.bytes.byteLength,
			};
		},
		async delete(key) {
			objects.delete(key);
		},
	};
}

describe("vocab-media server audio hardening", () => {
	test("detectAllowedLibraryAudioMime recognizes valid audio signatures and rejects HTML/JSON/images", () => {
		expect(detectAllowedLibraryAudioMime(mp3Id3Bytes("resilient"))).toBe(
			"audio/mpeg",
		);
		expect(detectAllowedLibraryAudioMime(mp3Bytes())).toBe("audio/mpeg");
		expect(detectAllowedLibraryAudioMime(wavBytes())).toBe("audio/wav");
		expect(detectAllowedLibraryAudioMime(oggBytes())).toBe("audio/ogg");
		expect(detectAllowedLibraryAudioMime(mp4Bytes())).toBe("audio/mp4");
		expect(detectAllowedLibraryAudioMime(webmBytes())).toBe("audio/webm");
		expect(detectAllowedLibraryAudioMime(aacAdtsBytes())).toBe("audio/aac");
		expect(
			detectAllowedLibraryAudioMime(
				new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0]),
			),
		).toBe("audio/flac");

		expect(
			detectAllowedLibraryAudioMime(
				new TextEncoder().encode("<html>404 Not Found</html>"),
			),
		).toBeNull();
		expect(
			detectAllowedLibraryAudioMime(new TextEncoder().encode('{"err":true}')),
		).toBeNull();
		expect(detectAllowedLibraryAudioMime(pngBytes())).toBeNull();
		expect(detectAllowedLibraryAudioMime(mp4Bytes(16, 0, "heic"))).toBeNull();
	});

	test("normalizeLibraryAudioMime & resolveAudioFileExtension map aliases cleanly", () => {
		expect(normalizeLibraryAudioMime("Audio/MP3; charset=utf-8")).toBe(
			"audio/mpeg",
		);
		expect(normalizeLibraryAudioMime("audio/x-m4a")).toBe("audio/mp4");
		expect(normalizeLibraryAudioMime("audio/x-wav")).toBe("audio/wav");
		expect(resolveAudioFileExtension("audio/mpeg")).toBe("mp3");
		expect(resolveAudioFileExtension("audio/wav")).toBe("wav");
		expect(resolveAudioFileExtension("audio/x-m4a")).toBe("m4a");
		expect(resolveAudioFileExtension("audio/ogg")).toBe("ogg");
		expect(resolveAudioFileExtension("audio/webm")).toBe("webm");
		expect(resolveAudioFileExtension("audio/aac")).toBe("aac");
		expect(resolveAudioFileExtension("audio/flac")).toBe("flac");
	});

	test("proxyAllowedLibraryMedia normalizes audio/mp3, rejects HTML disguised as audio/mpeg, retries transient 5xx once, and serves 206/416 byte ranges", async () => {
		const validMp3 = mp3Bytes(32, 7);

		// 1) audio/mp3 -> normalized audio/mpeg + Accept-Ranges: bytes
		const resMp3 = await proxyAllowedLibraryMedia({
			url: "https://mochien3.1-api.mochidemy.com/v3.1/words/audio/test.mp3",
			kind: "audio",
			notFoundCode: "AUDIO_NOT_FOUND",
			fetchImpl: async () =>
				new Response(validMp3, {
					status: 200,
					headers: { "Content-Type": "audio/mp3" },
				}),
		});
		expect(resMp3.status).toBe(200);
		expect(resMp3.headers.get("Content-Type")).toBe("audio/mpeg");
		expect(resMp3.headers.get("Accept-Ranges")).toBe("bytes");

		// 2) HTML disguised as audio/mpeg -> rejected with 404
		const resHtml = await proxyAllowedLibraryMedia({
			url: "https://mochien3.1-api.mochidemy.com/v3.1/words/audio/broken.mp3",
			kind: "audio",
			notFoundCode: "AUDIO_NOT_FOUND",
			fetchImpl: async () =>
				new Response("<html>404 Error</html>", {
					status: 200,
					headers: { "Content-Type": "audio/mpeg" },
				}),
		});
		expect(resHtml.status).toBe(404);

		// 3) Transient 502 retries once and succeeds; 404 does NOT retry
		let retryCalls = 0;
		const resRetry = await proxyAllowedLibraryMedia({
			url: "https://mochien3.1-api.mochidemy.com/v3.1/words/audio/flaky.mp3",
			kind: "audio",
			notFoundCode: "AUDIO_NOT_FOUND",
			fetchImpl: async () => {
				retryCalls += 1;
				if (retryCalls === 1) {
					return new Response("Bad Gateway", { status: 502 });
				}
				return new Response(validMp3, {
					status: 200,
					headers: { "Content-Type": "audio/mpeg" },
				});
			},
		});
		expect(resRetry.status).toBe(200);
		expect(retryCalls).toBe(2);

		let notFoundCalls = 0;
		const res404 = await proxyAllowedLibraryMedia({
			url: "https://mochien3.1-api.mochidemy.com/v3.1/words/audio/missing.mp3",
			kind: "audio",
			notFoundCode: "AUDIO_NOT_FOUND",
			fetchImpl: async () => {
				notFoundCalls += 1;
				return new Response("Not Found", { status: 404 });
			},
		});
		expect(res404.status).toBe(404);
		expect(notFoundCalls).toBe(1);

		// 4) Range 206 + out-of-bounds 416
		const res206 = await proxyAllowedLibraryMedia({
			url: "https://mochien3.1-api.mochidemy.com/v3.1/words/audio/range.mp3",
			kind: "audio",
			notFoundCode: "AUDIO_NOT_FOUND",
			rangeHeader: "bytes=4-11",
			fetchImpl: async () =>
				new Response(validMp3, {
					status: 200,
					headers: { "Content-Type": "audio/mpeg" },
				}),
		});
		expect(res206.status).toBe(206);
		expect(res206.headers.get("Accept-Ranges")).toBe("bytes");
		expect(res206.headers.get("Content-Range")).toBe(
			`bytes 4-11/${validMp3.byteLength}`,
		);
		expect(res206.headers.get("Content-Length")).toBe("8");
		expect(Array.from(new Uint8Array(await res206.arrayBuffer()))).toEqual(
			Array.from(validMp3.subarray(4, 12)),
		);

		const res416 = await proxyAllowedLibraryMedia({
			url: "https://mochien3.1-api.mochidemy.com/v3.1/words/audio/range.mp3",
			kind: "audio",
			notFoundCode: "AUDIO_NOT_FOUND",
			rangeHeader: "bytes=999-1000",
			fetchImpl: async () =>
				new Response(validMp3, {
					status: 200,
					headers: { "Content-Type": "audio/mpeg" },
				}),
		});
		expect(res416.status).toBe(416);
		expect(res416.headers.get("Content-Range")).toBe(
			`bytes */${validMp3.byteLength}`,
		);
	});

	test("serveStoredVocabAudio supports 200/206/416 and content-type file extensions for both ranged and fallback MediaStores", async () => {
		const wavData = wavBytes(40, 9);
		for (const withHeadAndRange of [true, false]) {
			const store = createTestMediaStore({ withHeadAndRange });
			store.objects.set("vocab/org/w1/clip.wav", {
				bytes: wavData,
				contentType: "audio/x-wav",
			});

			const fullRes = await serveStoredVocabAudio({
				store,
				key: "vocab/org/w1/clip.wav",
				word: "resilient",
				notFoundCode: "AUDIO_NOT_FOUND",
			});
			expect(fullRes.status).toBe(200);
			expect(fullRes.headers.get("Accept-Ranges")).toBe("bytes");
			expect(fullRes.headers.get("Content-Type")).toBe("audio/wav");
			expect(fullRes.headers.get("Content-Disposition")).toContain(
				"resilient.wav",
			);

			const partialRes = await serveStoredVocabAudio({
				store,
				key: "vocab/org/w1/clip.wav",
				word: "resilient",
				notFoundCode: "AUDIO_NOT_FOUND",
				rangeHeader: "bytes=0-15",
			});
			expect(partialRes.status).toBe(206);
			expect(partialRes.headers.get("Accept-Ranges")).toBe("bytes");
			expect(partialRes.headers.get("Content-Range")).toBe(
				`bytes 0-15/${wavData.byteLength}`,
			);
			expect(
				Array.from(new Uint8Array(await partialRes.arrayBuffer())),
			).toEqual(Array.from(wavData.subarray(0, 16)));

			const badRangeRes = await serveStoredVocabAudio({
				store,
				key: "vocab/org/w1/clip.wav",
				word: "resilient",
				notFoundCode: "AUDIO_NOT_FOUND",
				rangeHeader: "bytes=500-600",
			});
			expect(badRangeRes.status).toBe(416);
			expect(badRangeRes.headers.get("Content-Range")).toBe(
				`bytes */${wavData.byteLength}`,
			);
		}
	});
});
