import { normalizeFeedbackAudioMime } from "@teacher-os/api/lib/feedback-audio";
import { parseByteRange } from "./byte-range";
import { mediaObjectResponse } from "./media-response";
import type { MediaStore } from "./media-store";

export interface ServePrivateAudioObjectParams {
	store: MediaStore;
	key: string;
	mediaType: string | null;
	mediaName: string;
	totalSize: number | null;
	rangeHeader?: string;
	vary?: string;
	notFoundMessage?: string;
}

/**
 * Stream file audio riêng tư từ R2 `MediaStore` hỗ trợ HTTP `Range` (`206 Partial Content` / `416`)
 * cho Safari/iOS và trình phát `<audio>` trên cả cổng giáo viên lẫn cổng học viên.
 * Luôn kẹp `Content-Type` về canonical `audio/*` thuộc allowlist hoặc fallback `application/octet-stream`.
 */
export async function servePrivateAudioObject(
	params: ServePrivateAudioObjectParams,
): Promise<Response> {
	const {
		store,
		key,
		mediaType,
		mediaName,
		totalSize,
		rangeHeader,
		vary,
		notFoundMessage = "feedback audio not found",
	} = params;

	const total = typeof totalSize === "number" && totalSize > 0 ? totalSize : 0;
	let requestedRange: { start: number; end: number } | null = null;
	if (
		total > 0 &&
		typeof rangeHeader === "string" &&
		rangeHeader.trim().startsWith("bytes=") &&
		!rangeHeader.includes(",")
	) {
		requestedRange = parseByteRange(rangeHeader, total);
		if (!requestedRange) {
			const headers: Record<string, string> = {
				"Content-Type": "text/plain; charset=utf-8",
				"Content-Range": `bytes */${total}`,
				"Accept-Ranges": "bytes",
				"X-Content-Type-Options": "nosniff",
				"Content-Security-Policy": "default-src 'none'; sandbox",
				"Cache-Control": "private, no-store",
			};
			if (vary) {
				headers.Vary = vary;
			}
			return new Response("Range Not Satisfiable", {
				status: 416,
				headers,
			});
		}
	}

	const object = await store.get(
		key,
		requestedRange
			? {
					offset: requestedRange.start,
					length: requestedRange.end - requestedRange.start + 1,
				}
			: undefined,
	);
	if (!object) {
		return new Response(JSON.stringify({ error: notFoundMessage }), {
			status: 404,
			headers: { "Content-Type": "application/json; charset=utf-8" },
		});
	}

	const safeAudioMime =
		normalizeFeedbackAudioMime(mediaType ?? "") ??
		normalizeFeedbackAudioMime(object.contentType ?? "");

	if (requestedRange && object.range) {
		const contentType = safeAudioMime ?? "application/octet-stream";
		const headers: Record<string, string> = {
			"Content-Type": contentType,
			"Content-Range": `bytes ${requestedRange.start}-${requestedRange.end}/${total}`,
			"Content-Length": String(object.range.length),
			"Accept-Ranges": "bytes",
			"X-Content-Type-Options": "nosniff",
			"Cross-Origin-Opener-Policy": "same-origin",
			"Content-Security-Policy": "default-src 'none'; sandbox",
			"Cache-Control": "private, no-store",
		};
		if (vary) {
			headers.Vary = vary;
		}
		return new Response(object.body, {
			status: 206,
			headers,
		});
	}

	return mediaObjectResponse(
		{
			...object,
			// Chỉ cho phép MIME đã kiểm là audio/* để không bị rơi về video/* hoặc HTML/SVG.
			contentType: safeAudioMime ?? "application/octet-stream",
		},
		{
			mediaType: safeAudioMime ?? "application/octet-stream",
			mediaName,
		},
		{
			acceptRanges: true,
			cacheControl: "private, no-store",
			vary,
		},
	);
}
