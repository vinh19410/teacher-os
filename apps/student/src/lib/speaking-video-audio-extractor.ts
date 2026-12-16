import {
	SPEAKING_AUDIO_MAX_BYTES,
	SPEAKING_VIDEO_WEBAUDIO_FALLBACK_MAX_BYTES,
} from "@teacher-os/api/contracts";
import {
	createBlobMediaSource,
	type ExtractedAudioMime,
	extractAudioFromVideoSource,
} from "@teacher-os/api/lib/media-audio-extract";
import {
	formatMediaSize,
	matchesQuizMediaMagic,
	QUIZ_MEDIA_MAGIC_PEEK_BYTES,
	replaceMediaFileExtension,
} from "@teacher-os/api/lib/quiz-media";
import { decodeAudioBlobToMono16kWav } from "@/lib/speaking-audio-merger";

export interface ClientExtractedAudioFile {
	ok: true;
	file: File;
	type: ExtractedAudioMime;
	method: "demux" | "webaudio";
}

export type ClientVideoAudioExtractFailureCode =
	| "no_audio_track"
	| "audio_too_large"
	| "unsupported_container"
	| "decode_failed"
	| "extract_failed"
	| "aborted";

export interface ClientVideoAudioExtractFailure {
	ok: false;
	code: ClientVideoAudioExtractFailureCode;
	message: string;
	retryable: boolean;
	extractedSize?: number;
}

export type ClientVideoAudioExtractResult =
	| ClientExtractedAudioFile
	| ClientVideoAudioExtractFailure;

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
	if (signal?.aborted) return true;
	if (error instanceof DOMException && error.name === "AbortError") return true;
	if (
		error instanceof Error &&
		(error.name === "AbortError" || error.name === "TimeoutError")
	) {
		return true;
	}
	return false;
}

function formatAudioTooLargeMessage(extractedSize?: number): string {
	return extractedSize !== undefined && extractedSize > 0
		? `Phần âm thanh tách ra (${formatMediaSize(extractedSize)}) vẫn vượt quá giới hạn 25 MB. Hãy cắt ngắn phần bài nói hoặc ghi âm trực tiếp thành file MP3/M4A.`
		: "Phần âm thanh tách ra vẫn vượt quá giới hạn 25 MB. Hãy cắt ngắn phần bài nói hoặc ghi âm trực tiếp thành file MP3/M4A.";
}

const NO_AUDIO_TRACK_MESSAGE =
	"Video này không có âm thanh. Hãy kiểm tra lại micro rồi chọn video có tiếng hoặc file ghi âm khác.";

const UNSUPPORTED_VIDEO_MESSAGE =
	"Không thể đọc hoặc tách âm thanh từ video này (định dạng hoặc codec chưa được trình duyệt hỗ trợ). Hãy xuất lại video sang MP4 chuẩn hoặc dùng ứng dụng Ghi âm để nộp file M4A/MP3.";

const EXTRACT_INTERRUPTED_MESSAGE =
	"Quá trình tách âm thanh bị gián đoạn. Hãy bấm Thử lại hoặc chọn file ghi âm trực tiếp.";

/**
 * Tách riêng audio từ video Speaking ngay trên trình duyệt theo 2 tầng:
 * 1. Pure-TS streaming demux qua `File.slice` (giữ nguyên chất lượng âm thanh gốc, không nạp video vào RAM).
 * 2. Fallback Web Audio `decodeAudioData` → WAV 16 kHz mono cho container/codec lạ khi video `<= 100 MB`.
 * Tuyệt đối không bao giờ fallback gửi thẳng video gốc lên server.
 */
export async function extractAudioFileFromVideo(
	videoFile: File,
	videoMime: string,
	options?: { signal?: AbortSignal },
): Promise<ClientVideoAudioExtractResult> {
	const signal = options?.signal;
	if (signal?.aborted) {
		return { ok: false, code: "aborted", message: "", retryable: false };
	}

	let demuxRes: Awaited<ReturnType<typeof extractAudioFromVideoSource>>;
	try {
		demuxRes = await extractAudioFromVideoSource(
			createBlobMediaSource(videoFile),
			{
				mimeHint: videoMime,
				maxOutputBytes: SPEAKING_AUDIO_MAX_BYTES,
				signal,
			},
		);
	} catch (error) {
		if (isAbortError(error, signal)) {
			return { ok: false, code: "aborted", message: "", retryable: false };
		}
		return {
			ok: false,
			code: "extract_failed",
			message: EXTRACT_INTERRUPTED_MESSAGE,
			retryable: true,
		};
	}

	if (demuxRes.ok) {
		const nextName = replaceMediaFileExtension(videoFile.name, demuxRes.mime);
		const file = new File([new Uint8Array(demuxRes.bytes)], nextName, {
			type: demuxRes.mime,
			lastModified: videoFile.lastModified,
		});
		return {
			ok: true,
			file,
			type: demuxRes.mime,
			method: "demux",
		};
	}

	if (demuxRes.code === "aborted" || signal?.aborted) {
		return { ok: false, code: "aborted", message: "", retryable: false };
	}

	if (demuxRes.code === "no_audio_track") {
		return {
			ok: false,
			code: "no_audio_track",
			message: NO_AUDIO_TRACK_MESSAGE,
			retryable: false,
		};
	}

	// Tier 2: Web Audio fallback ONLY for unsupported_container / corrupt_container / audio_too_large
	if (videoFile.size > SPEAKING_VIDEO_WEBAUDIO_FALLBACK_MAX_BYTES) {
		if (demuxRes.code === "audio_too_large") {
			return {
				ok: false,
				code: "audio_too_large",
				message: formatAudioTooLargeMessage(demuxRes.extractedSize),
				retryable: false,
				...(demuxRes.extractedSize !== undefined
					? { extractedSize: demuxRes.extractedSize }
					: {}),
			};
		}
		return {
			ok: false,
			code: "unsupported_container",
			message: UNSUPPORTED_VIDEO_MESSAGE,
			retryable: false,
		};
	}

	try {
		const { blob: wavBlob } = await decodeAudioBlobToMono16kWav(videoFile, {
			signal,
		});
		if (signal?.aborted) {
			return { ok: false, code: "aborted", message: "", retryable: false };
		}
		if (wavBlob.size === 0) {
			return {
				ok: false,
				code: "no_audio_track",
				message: NO_AUDIO_TRACK_MESSAGE,
				retryable: false,
			};
		}
		if (wavBlob.size > SPEAKING_AUDIO_MAX_BYTES) {
			return {
				ok: false,
				code: "audio_too_large",
				message: formatAudioTooLargeMessage(wavBlob.size),
				retryable: false,
				extractedSize: wavBlob.size,
			};
		}

		const headBuf = await wavBlob
			.slice(0, Math.min(QUIZ_MEDIA_MAGIC_PEEK_BYTES, wavBlob.size))
			.arrayBuffer();
		const head = new Uint8Array(headBuf);
		if (!matchesQuizMediaMagic("audio/wav", head, wavBlob.size)) {
			return {
				ok: false,
				code: "decode_failed",
				message: UNSUPPORTED_VIDEO_MESSAGE,
				retryable: false,
			};
		}

		const nextName = replaceMediaFileExtension(videoFile.name, "audio/wav");
		const file = new File([wavBlob], nextName, {
			type: "audio/wav",
			lastModified: videoFile.lastModified,
		});
		return {
			ok: true,
			file,
			type: "audio/wav",
			method: "webaudio",
		};
	} catch (error) {
		if (isAbortError(error, signal)) {
			return { ok: false, code: "aborted", message: "", retryable: false };
		}
		if (demuxRes.code === "audio_too_large") {
			return {
				ok: false,
				code: "audio_too_large",
				message: formatAudioTooLargeMessage(demuxRes.extractedSize),
				retryable: false,
				...(demuxRes.extractedSize !== undefined
					? { extractedSize: demuxRes.extractedSize }
					: {}),
			};
		}
		return {
			ok: false,
			code: "decode_failed",
			message: UNSUPPORTED_VIDEO_MESSAGE,
			retryable: false,
		};
	}
}
