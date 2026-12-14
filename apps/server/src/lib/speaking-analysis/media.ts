import { SPEAKING_ANALYSIS_ERROR_CODES } from "@teacher-os/api/contracts";
import { normalizeMediaType } from "@teacher-os/api/lib/quiz-media";
import type { MediaStore } from "../media-store";
import { type SpeakingAnalysisAudio, SpeakingAnalysisError } from "./analyzer";

/** Trần file media gửi OpenAI Audio Transcriptions (25 MB), nhỏ hơn trần upload quiz 50 MB. */
export const SPEAKING_ANALYSIS_AUDIO_MAX_BYTES = 25 * 1024 * 1024;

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

/**
 * OpenAI STT chỉ hỗ trợ `audio/*`, `video/webm`, `video/mp4`.
 * Từ chối `video/quicktime` (.mov) và mọi container không hỗ trợ khác.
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

/**
 * Kiểm tra media 3 tầng (fail-fast trước `store.get` và hủy stream khi không đạt)
 * để bảo vệ RAM Workers (~128 MB) và từ chối file > 25 MB / `.mov`.
 */
export async function loadSpeakingMediaForTranscription(
	store: MediaStore | undefined,
	attempt: {
		mediaKey: string | null;
		mediaType: string | null;
		mediaSize: number | null;
	},
): Promise<SpeakingAnalysisAudio> {
	if (!store || !attempt.mediaKey) {
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING,
			"speaking media store or key missing",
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
	if (attempt.mediaType !== null && attempt.mediaType.trim() !== "") {
		if (!isTranscribableSpeakingMime(attempt.mediaType)) {
			throw new SpeakingAnalysisError(
				SPEAKING_ANALYSIS_ERROR_CODES.UNSUPPORTED_MEDIA,
				"speaking media mime is not transcribable",
			);
		}
	}

	const object = await store.get(attempt.mediaKey);
	if (!object) {
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING,
			"speaking media object not found",
		);
	}

	const mime = normalizeMediaType(
		attempt.mediaType?.trim() ? attempt.mediaType : object.contentType,
	);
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
		bytes,
		mime,
		filename: speakingAudioFilename(mime),
	};
}
