import {
	QUIZ_MEDIA_MAX_BYTES,
	SPEAKING_ANALYSIS_ERROR_CODES,
	SPEAKING_AUDIO_MAX_BYTES,
} from "@teacher-os/api/contracts";
import {
	createBytesMediaSource,
	type ExtractedAudioMime,
	extractAudioFromVideoSource,
	type RandomAccessMediaSource,
} from "@teacher-os/api/lib/media-audio-extract";
import {
	isVideoMediaType,
	normalizeMediaType,
} from "@teacher-os/api/lib/quiz-media";
import type { MediaStore, StoredMedia } from "../media-store";
import { type SpeakingAnalysisAudio, SpeakingAnalysisError } from "./analyzer";

/** Trần file media gửi OpenAI Audio Transcriptions (25 MB), khớp SPEAKING_AUDIO_MAX_BYTES. */
export const SPEAKING_ANALYSIS_AUDIO_MAX_BYTES = SPEAKING_AUDIO_MAX_BYTES;

const EXTRACTABLE_SPEAKING_VIDEO_MIMES = new Set([
	"video/mp4",
	"video/quicktime",
	"video/webm",
]);

const SPEAKING_EXTENSION_BY_MIME: Readonly<Record<string, string>> = {
	"audio/webm": "webm",
	"video/webm": "webm",
	"video/mp4": "mp4",
	"audio/mp4": "m4a",
	"audio/x-m4a": "m4a",
	"audio/m4a": "m4a",
	"audio/mp4a-latm": "m4a",
	"audio/aac": "aac",
	"audio/x-aac": "aac",
	"audio/aacp": "aac",
	"audio/adts": "aac",
	"audio/vnd.dlna.adts": "aac",
	"audio/x-hx-aac-adts": "aac",
	"audio/mpeg": "mp3",
	"audio/mp3": "mp3",
	"audio/x-mp3": "mp3",
	"audio/x-mpeg": "mp3",
	"audio/mpeg3": "mp3",
	"audio/x-mpeg-3": "mp3",
	"audio/ogg": "ogg",
	"audio/opus": "ogg",
	"audio/x-opus+ogg": "ogg",
	"audio/x-vorbis+ogg": "ogg",
	"audio/x-speex+ogg": "ogg",
	"audio/wav": "wav",
	"audio/x-wav": "wav",
	"audio/wave": "wav",
	"audio/vnd.wave": "wav",
};

export function isExtractableSpeakingVideoMime(rawMime: string): boolean {
	return EXTRACTABLE_SPEAKING_VIDEO_MIMES.has(normalizeMediaType(rawMime));
}

/**
 * OpenAI STT hỗ trợ `audio/*`, `video/webm`, `video/mp4`.
 * Video `.mov` và mọi container video cũ cần qua bước tách audio trước STT.
 */
export function isTranscribableSpeakingMime(rawMime: string): boolean {
	const mime = normalizeMediaType(rawMime);
	return (
		mime.startsWith("audio/") || mime === "video/webm" || mime === "video/mp4"
	);
}

/**
 * Luôn trả tên file ẩn danh `speaking.<ext>` để không gửi tên file gốc (có thể chứa PII) lên OpenAI.
 */
export function speakingAudioFilename(mime: string): string {
	const normalized = normalizeMediaType(mime);
	const ext = Object.hasOwn(SPEAKING_EXTENSION_BY_MIME, normalized)
		? (SPEAKING_EXTENSION_BY_MIME[normalized] ?? "webm")
		: "webm";
	return `speaking.${ext}`;
}

export interface PreparedSpeakingMedia {
	audio: SpeakingAnalysisAudio;
	/** Có giá trị khi file gốc là `video/*` và đã tách được audio cần thay thế lên R2/DB. */
	extractedReplacement?: {
		bytes: Uint8Array<ArrayBuffer>;
		mime: ExtractedAudioMime;
		extension: "m4a" | "webm" | "wav" | "mp3";
	};
}

function throwIfAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT,
			"speaking media preparation aborted",
		);
	}
}

async function readStreamRange(
	body: ReadableStream<Uint8Array>,
	skipBytes: number,
	takeBytes: number,
	signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
	const reader = body.getReader();
	const out = new Uint8Array(Math.max(0, takeBytes));
	let toSkip = Math.max(0, skipBytes);
	let written = 0;

	try {
		while (written < takeBytes) {
			throwIfAborted(signal);
			const { value, done } = await reader.read();
			throwIfAborted(signal);
			if (done || !value) break;
			let start = 0;
			if (toSkip > 0) {
				if (value.byteLength <= toSkip) {
					toSkip -= value.byteLength;
					continue;
				}
				start = toSkip;
				toSkip = 0;
			}
			const available = value.byteLength - start;
			const copyLen = Math.min(available, takeBytes - written);
			out.set(value.subarray(start, start + copyLen), written);
			written += copyLen;
		}
	} finally {
		await reader.cancel().catch(() => {});
	}
	return written === out.byteLength ? out : out.slice(0, written);
}

function createOffsetSkippingStream(
	body: ReadableStream<Uint8Array>,
	skipBytes: number,
): ReadableStream<Uint8Array> {
	let toSkip = Math.max(0, skipBytes);
	const reader = body.getReader();
	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			while (true) {
				const { value, done } = await reader.read();
				if (done || !value) {
					controller.close();
					return;
				}
				if (toSkip > 0) {
					if (value.byteLength <= toSkip) {
						toSkip -= value.byteLength;
						continue;
					}
					const rest = value.subarray(toSkip);
					toSkip = 0;
					controller.enqueue(rest);
					return;
				}
				controller.enqueue(value);
				return;
			}
		},
		async cancel(reason) {
			await reader.cancel(reason).catch(() => {});
		},
	});
}

/**
 * Tạo `RandomAccessMediaSource` tương thích cả R2/Fs adapter (hỗ trợ `head`
 * & `range`) lẫn mock `MediaStore` tối giản trong test cũ.
 */
export async function createMediaStoreSource(
	store: MediaStore,
	key: string,
	signal?: AbortSignal,
): Promise<{
	source: RandomAccessMediaSource;
	contentType: string;
} | null> {
	let size: number;
	let contentType: string;

	if (store.head) {
		const meta = await store.head(key);
		if (!meta) return null;
		size = meta.size;
		contentType = meta.contentType;
	} else {
		const probe = await store.get(key, { offset: 0, length: 1 });
		if (!probe) return null;
		size = probe.size;
		contentType = probe.contentType;
		await probe.body.cancel().catch(() => {});
	}

	const source: RandomAccessMediaSource = {
		size,
		cheapRangeReads: false,
		async readRange(offset, length, rangeSignal) {
			const effectiveSignal = rangeSignal ?? signal;
			throwIfAborted(effectiveSignal);
			const clampedOffset = Math.max(0, Math.min(offset, size));
			const clampedLength = Math.max(0, Math.min(length, size - clampedOffset));
			if (clampedLength === 0) return new Uint8Array(0);
			const obj = await store.get(key, {
				offset: clampedOffset,
				length: clampedLength,
			});
			if (!obj) {
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING,
					"speaking media object disappeared",
				);
			}
			const skip = obj.range !== undefined ? 0 : clampedOffset;
			return readStreamRange(obj.body, skip, clampedLength, effectiveSignal);
		},
		async openStream(offset, streamSignal) {
			const effectiveSignal = streamSignal ?? signal;
			throwIfAborted(effectiveSignal);
			const clampedOffset = Math.max(0, Math.min(offset ?? 0, size));
			const obj = await store.get(
				key,
				clampedOffset > 0
					? {
							offset: clampedOffset,
							length: Math.max(1, size - clampedOffset),
						}
					: undefined,
			);
			if (!obj) {
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING,
					"speaking media object disappeared",
				);
			}
			if (clampedOffset === 0 || obj.range !== undefined) {
				return obj.body;
			}
			return createOffsetSkippingStream(obj.body, clampedOffset);
		},
	};

	return { source, contentType };
}

async function extractVideoFromRandomAccess(
	source: RandomAccessMediaSource,
	effectiveMime: string,
	signal?: AbortSignal,
): Promise<PreparedSpeakingMedia> {
	if (!isExtractableSpeakingVideoMime(effectiveMime)) {
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED,
			`unsupported speaking video container ${effectiveMime}`,
		);
	}
	if (source.size === 0) {
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED,
			"speaking video object is empty",
		);
	}
	if (source.size > QUIZ_MEDIA_MAX_BYTES) {
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_TOO_LARGE,
			"legacy speaking video exceeds 50MB streaming guardrail",
		);
	}

	const extracted = await extractAudioFromVideoSource(source, {
		mimeHint: effectiveMime,
		maxOutputBytes: SPEAKING_ANALYSIS_AUDIO_MAX_BYTES,
		signal,
	});
	if (!extracted.ok) {
		switch (extracted.code) {
			case "no_audio_track":
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.NO_AUDIO_TRACK,
					extracted.reason,
				);
			case "audio_too_large":
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_TOO_LARGE,
					extracted.reason,
				);
			case "aborted":
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT,
					extracted.reason,
				);
			case "unsupported_container":
			case "corrupt_container":
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED,
					extracted.reason,
				);
		}
	}

	return {
		audio: {
			bytes: extracted.bytes,
			mime: extracted.mime,
			filename: speakingAudioFilename(extracted.mime),
		},
		extractedReplacement: {
			bytes: extracted.bytes,
			mime: extracted.mime,
			extension: extracted.extension,
		},
	};
}

async function readAudioObjectForStt(
	object: StoredMedia,
	mime: string,
): Promise<PreparedSpeakingMedia> {
	if (!isTranscribableSpeakingMime(mime)) {
		await object.body.cancel().catch(() => {});
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.UNSUPPORTED_MEDIA,
			"speaking media mime is not transcribable",
		);
	}
	if (object.size > SPEAKING_ANALYSIS_AUDIO_MAX_BYTES) {
		await object.body.cancel().catch(() => {});
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
			"speaking media object exceeds 25MB limit",
		);
	}

	const bytes = await new Response(object.body).arrayBuffer();
	if (bytes.byteLength > SPEAKING_ANALYSIS_AUDIO_MAX_BYTES) {
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
			"speaking media stream exceeds 25MB limit",
		);
	}
	if (bytes.byteLength === 0) {
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.NO_TRANSCRIPT,
			"speaking media object is empty",
		);
	}

	return {
		audio: {
			bytes,
			mime,
			filename: speakingAudioFilename(mime),
		},
	};
}

/**
 * Chuẩn bị audio cho STT:
 * - Nếu media là `audio/*`: áp guard 3 tầng `<= 25 MB` không đổi.
 * - Nếu media là `video/*` (video cũ trên R2/DB hoặc từ client cũ): streaming
 *   tách audio qua `RandomAccessMediaSource` (R2 range/stream), ánh xạ mã lỗi
 *   terminal mới (`NO_AUDIO_TRACK`, `AUDIO_EXTRACT_FAILED`, `AUDIO_TOO_LARGE`)
 *   và trả kèm `extractedReplacement` để thay thế object video trên R2/DB.
 */
export async function prepareSpeakingMediaForTranscription(
	store: MediaStore | undefined,
	attempt: {
		mediaKey: string | null;
		mediaType: string | null;
		mediaSize: number | null;
	},
	options?: { signal?: AbortSignal },
): Promise<PreparedSpeakingMedia> {
	if (!store || !attempt.mediaKey) {
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING,
			"speaking media store or key missing",
		);
	}

	const declaredMime = attempt.mediaType?.trim()
		? normalizeMediaType(attempt.mediaType)
		: "";

	if (declaredMime !== "") {
		if (isVideoMediaType(declaredMime)) {
			if (!isExtractableSpeakingVideoMime(declaredMime)) {
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED,
					`unsupported speaking video mime ${declaredMime}`,
				);
			}
			if (
				attempt.mediaSize !== null &&
				attempt.mediaSize > QUIZ_MEDIA_MAX_BYTES
			) {
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_TOO_LARGE,
					"legacy speaking video exceeds 50MB limit",
				);
			}
			const opened = await createMediaStoreSource(
				store,
				attempt.mediaKey,
				options?.signal,
			);
			if (!opened) {
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING,
					"speaking media object not found",
				);
			}
			return extractVideoFromRandomAccess(
				opened.source,
				declaredMime,
				options?.signal,
			);
		}

		if (!isTranscribableSpeakingMime(declaredMime)) {
			throw new SpeakingAnalysisError(
				SPEAKING_ANALYSIS_ERROR_CODES.UNSUPPORTED_MEDIA,
				"speaking media mime is not transcribable",
			);
		}
		if (
			attempt.mediaSize !== null &&
			attempt.mediaSize > SPEAKING_ANALYSIS_AUDIO_MAX_BYTES
		) {
			throw new SpeakingAnalysisError(
				SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
				"speaking media size exceeds 25MB limit",
			);
		}
		const object = await store.get(attempt.mediaKey);
		if (!object) {
			throw new SpeakingAnalysisError(
				SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING,
				"speaking media object not found",
			);
		}
		return readAudioObjectForStt(object, declaredMime);
	}

	// Metadata DB null/empty -> thăm dò kho
	if (store.head) {
		const opened = await createMediaStoreSource(
			store,
			attempt.mediaKey,
			options?.signal,
		);
		if (!opened) {
			throw new SpeakingAnalysisError(
				SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING,
				"speaking media object not found",
			);
		}
		const mime = normalizeMediaType(opened.contentType);
		if (isVideoMediaType(mime)) {
			return extractVideoFromRandomAccess(opened.source, mime, options?.signal);
		}
		if (!isTranscribableSpeakingMime(mime)) {
			throw new SpeakingAnalysisError(
				SPEAKING_ANALYSIS_ERROR_CODES.UNSUPPORTED_MEDIA,
				"speaking media mime is not transcribable",
			);
		}
		if (opened.source.size > SPEAKING_ANALYSIS_AUDIO_MAX_BYTES) {
			throw new SpeakingAnalysisError(
				SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
				"speaking media object exceeds 25MB limit",
			);
		}
		const object = await store.get(attempt.mediaKey);
		if (!object) {
			throw new SpeakingAnalysisError(
				SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING,
				"speaking media object not found",
			);
		}
		return readAudioObjectForStt(object, mime);
	}

	// Minimal mock MediaStore không có head(): đọc 1 lần store.get
	const object = await store.get(attempt.mediaKey);
	if (!object) {
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING,
			"speaking media object not found",
		);
	}
	const mime = normalizeMediaType(object.contentType);
	if (!isVideoMediaType(mime)) {
		return readAudioObjectForStt(object, mime);
	}
	if (!isExtractableSpeakingVideoMime(mime)) {
		await object.body.cancel().catch(() => {});
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED,
			`unsupported speaking video mime ${mime}`,
		);
	}
	if (object.size > QUIZ_MEDIA_MAX_BYTES) {
		await object.body.cancel().catch(() => {});
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_TOO_LARGE,
			"legacy speaking video exceeds 50MB limit",
		);
	}
	const bytes = new Uint8Array(await new Response(object.body).arrayBuffer());
	return extractVideoFromRandomAccess(
		createBytesMediaSource(bytes),
		mime,
		options?.signal,
	);
}

/**
 * Wrapper tương thích cho mọi caller chỉ cần `SpeakingAnalysisAudio`.
 */
export async function loadSpeakingMediaForTranscription(
	store: MediaStore | undefined,
	attempt: {
		mediaKey: string | null;
		mediaType: string | null;
		mediaSize: number | null;
	},
): Promise<SpeakingAnalysisAudio> {
	const prepared = await prepareSpeakingMediaForTranscription(store, attempt);
	return prepared.audio;
}
