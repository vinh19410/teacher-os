import {
	findSpeechModelFile,
	SPEECH_MODEL_PUBLIC_PATH,
	SPEECH_MODEL_R2_PREFIX,
} from "@teacher-os/api/lib/speech-models";
import { Hono } from "hono";
import type { AppDeps } from "../app";
import { parseByteRange } from "../lib/byte-range";

/**
 * Tệp mô hình nhận diện giọng nói chạy trên máy học viên. Chỉ phục vụ đúng các
 * tệp trong danh sách ghim sẵn, nên đường dẫn lạ không chạm tới R2. Dùng CORS
 * chung của ứng dụng: chỉ các origin của LMS đọc được từ trình duyệt.
 */
export function publicSpeechModelsRoutes(
	deps: Pick<AppDeps, "getLibraryAudioStore">,
) {
	const router = new Hono();

	router.get("/*", async (c) => {
		const relativePath = c.req.path.slice(SPEECH_MODEL_PUBLIC_PATH.length);
		const file = findSpeechModelFile(relativePath);
		if (!file) return c.json({ error: "speech model file not found" }, 404);

		const rangeHeader = c.req.header("range");
		const range = rangeHeader ? parseByteRange(rangeHeader, file.bytes) : null;
		if (rangeHeader && !range) {
			return c.body(null, 416, { "Content-Range": `bytes */${file.bytes}` });
		}

		const store = deps.getLibraryAudioStore?.();
		if (!store) return c.json({ error: "speech model store unavailable" }, 503);
		const length = range ? range.end - range.start + 1 : file.bytes;
		const object = await store.get(
			`${SPEECH_MODEL_R2_PREFIX}${relativePath}`,
			range ? { offset: range.start, length } : undefined,
		);
		// 404 cũng là tín hiệu "chưa đưa mô hình lên" để client tắt tính năng.
		if (!object) return c.json({ error: "speech model file not found" }, 404);

		const headers = new Headers({
			"Accept-Ranges": "bytes",
			// `no-transform`: nén dọc đường làm mất Content-Length và tiến trình tải.
			"Cache-Control": "public, max-age=31536000, immutable, no-transform",
			"Content-Length": String(length),
			"Content-Type": relativePath.endsWith(".json")
				? "application/json"
				: "application/octet-stream",
			"X-Content-Type-Options": "nosniff",
		});
		if (range) {
			headers.set(
				"Content-Range",
				`bytes ${range.start}-${range.end}/${file.bytes}`,
			);
		}
		return new Response(object.body, { status: range ? 206 : 200, headers });
	});

	return router;
}
