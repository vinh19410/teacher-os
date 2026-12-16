import { describe, expect, test } from "vitest";
import { servePrivateAudioObject } from "./feedback-audio-response";
import type { MediaStore, StoredMedia } from "./media-store";

function createByteStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
	return new ReadableStream({
		start(controller) {
			controller.enqueue(bytes);
			controller.close();
		},
	});
}

function createFakeStore(
	bytes: Uint8Array,
	opts: { contentType?: string; omitRange?: boolean } = {},
): MediaStore {
	return {
		async put() {},
		async get(key, range): Promise<StoredMedia | null> {
			if (key !== "k-audio") return null;
			if (range && !opts.omitRange) {
				const slice = bytes.slice(range.offset, range.offset + range.length);
				return {
					body: createByteStream(slice),
					size: bytes.byteLength,
					contentType: opts.contentType ?? "audio/mp4",
					range: { offset: range.offset, length: slice.byteLength },
				};
			}
			return {
				body: createByteStream(bytes),
				size: bytes.byteLength,
				contentType: opts.contentType ?? "audio/mp4",
			};
		},
		async delete() {},
	};
}

describe("servePrivateAudioObject", () => {
	const payload = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
	const store = createFakeStore(payload, { contentType: "audio/mp4" });

	test("trả 200 với đầy đủ header bảo mật và Accept-Ranges: bytes khi không có Range", async () => {
		const res = await servePrivateAudioObject({
			store,
			key: "k-audio",
			mediaType: "audio/mp4",
			mediaName: "nhan-xet-giao-vien.m4a",
			totalSize: payload.byteLength,
			vary: "Cookie, x-student-org-id",
		});

		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("audio/mp4");
		expect(res.headers.get("content-length")).toBe("12");
		expect(res.headers.get("accept-ranges")).toBe("bytes");
		expect(res.headers.get("cache-control")).toBe("private, no-store");
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		expect(res.headers.get("cross-origin-opener-policy")).toBe("same-origin");
		expect(res.headers.get("content-security-policy")).toBe(
			"default-src 'none'; sandbox",
		);
		expect(res.headers.get("vary")).toBe("Cookie, x-student-org-id");
		expect(new Uint8Array(await res.arrayBuffer())).toEqual(payload);
	});

	test("trả 206 Partial Content khi có Range hợp lệ và fallback 200 nếu store không trả range", async () => {
		const res206 = await servePrivateAudioObject({
			store,
			key: "k-audio",
			mediaType: "audio/mp4",
			mediaName: "nhan-xet-giao-vien.m4a",
			totalSize: payload.byteLength,
			rangeHeader: "bytes=2-5",
			vary: "Cookie",
		});

		expect(res206.status).toBe(206);
		expect(res206.headers.get("content-range")).toBe("bytes 2-5/12");
		expect(res206.headers.get("content-length")).toBe("4");
		expect(res206.headers.get("accept-ranges")).toBe("bytes");
		expect(res206.headers.get("content-security-policy")).toBe(
			"default-src 'none'; sandbox",
		);
		expect(new Uint8Array(await res206.arrayBuffer())).toEqual(
			new Uint8Array([2, 3, 4, 5]),
		);

		const storeNoRange = createFakeStore(payload, { omitRange: true });
		const resFallback = await servePrivateAudioObject({
			store: storeNoRange,
			key: "k-audio",
			mediaType: "audio/mp4",
			mediaName: "nhan-xet-giao-vien.m4a",
			totalSize: payload.byteLength,
			rangeHeader: "bytes=0-3",
		});
		expect(resFallback.status).toBe(200);
		expect(new Uint8Array(await resFallback.arrayBuffer())).toEqual(payload);
	});

	test("trả 416 khi Range vượt biên và fallback an toàn 200 khi Range sai cú pháp hoặc multi-range", async () => {
		const res416 = await servePrivateAudioObject({
			store,
			key: "k-audio",
			mediaType: "audio/mp4",
			mediaName: "nhan-xet-giao-vien.m4a",
			totalSize: payload.byteLength,
			rangeHeader: "bytes=5000-",
			vary: "Cookie",
		});
		expect(res416.status).toBe(416);
		expect(res416.headers.get("content-range")).toBe("bytes */12");
		expect(res416.headers.get("accept-ranges")).toBe("bytes");
		expect(res416.headers.get("vary")).toBe("Cookie");

		const resMulti = await servePrivateAudioObject({
			store,
			key: "k-audio",
			mediaType: "audio/mp4",
			mediaName: "nhan-xet-giao-vien.m4a",
			totalSize: payload.byteLength,
			rangeHeader: "bytes=0-1, 4-5",
		});
		expect(resMulti.status).toBe(200);

		const resMalformed = await servePrivateAudioObject({
			store,
			key: "k-audio",
			mediaType: "audio/mp4",
			mediaName: "nhan-xet-giao-vien.m4a",
			totalSize: payload.byteLength,
			rangeHeader: "items=0-3",
		});
		expect(resMalformed.status).toBe(200);
	});

	test("trả 404 khi object thiếu trên R2 và kẹp MIME nguy hiểm (video/mp4, text/html) về application/octet-stream", async () => {
		const res404 = await servePrivateAudioObject({
			store,
			key: "missing",
			mediaType: "audio/mp4",
			mediaName: "nhan-xet-giao-vien.m4a",
			totalSize: 12,
		});
		expect(res404.status).toBe(404);

		const unsafeStore = createFakeStore(payload, { contentType: "text/html" });
		const resClamped = await servePrivateAudioObject({
			store: unsafeStore,
			key: "k-audio",
			mediaType: "video/mp4",
			mediaName: "payload.html",
			totalSize: payload.byteLength,
		});
		expect(resClamped.status).toBe(200);
		expect(resClamped.headers.get("content-type")).toBe(
			"application/octet-stream",
		);
		expect(resClamped.headers.get("content-disposition")).toContain(
			"attachment;",
		);
	});
});
