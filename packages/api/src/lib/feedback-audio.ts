import { detectSpeakingAudioMimeFromBytes } from "../placement-test-contracts";

export const GRADING_FEEDBACK_AUDIO_MAX_BYTES = 15 * 1024 * 1024;
export const GRADING_FEEDBACK_AUDIO_MIN_DURATION_SEC = 1;
export const GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC = 300;
export const GRADING_FEEDBACK_AUDIO_WARN_REMAINING_SEC = 30;

export const GRADING_FEEDBACK_AUDIO_MIMES = [
	"audio/mpeg",
	"audio/mp4",
	"audio/x-m4a",
	"audio/aac",
	"audio/wav",
	"audio/x-wav",
	"audio/wave",
	"audio/webm",
	"audio/ogg",
] as const;

export const FEEDBACK_AUDIO_RECORDER_MIME_CANDIDATES = [
	"audio/mp4;codecs=mp4a.40.2",
	"audio/mp4",
	"audio/webm;codecs=opus",
	"audio/webm",
	"audio/ogg;codecs=opus",
	"audio/ogg",
] as const;

const SERVER_AUDIO_MIME_ALIASES: Readonly<Record<string, string>> = {
	"audio/mp4": "audio/mp4",
	"audio/x-m4a": "audio/mp4",
	"audio/m4a": "audio/mp4",
	"audio/mp4a-latm": "audio/mp4",
	"audio/webm": "audio/webm",
	"audio/ogg": "audio/ogg",
	"audio/opus": "audio/ogg",
	"audio/x-opus+ogg": "audio/ogg",
	"audio/x-vorbis+ogg": "audio/ogg",
	"audio/x-speex+ogg": "audio/ogg",
	"application/ogg": "audio/ogg",
	"audio/mpeg": "audio/mpeg",
	"audio/mp3": "audio/mpeg",
	"audio/x-mp3": "audio/mpeg",
	"audio/x-mpeg": "audio/mpeg",
	"audio/mpeg3": "audio/mpeg",
	"audio/x-mpeg-3": "audio/mpeg",
	"audio/wav": "audio/wav",
	"audio/x-wav": "audio/wav",
	"audio/wave": "audio/wav",
	"audio/vnd.wave": "audio/wav",
	"audio/aac": "audio/aac",
	"audio/x-aac": "audio/aac",
	"audio/aacp": "audio/aac",
	"audio/adts": "audio/aac",
	"audio/vnd.dlna.adts": "audio/aac",
	"audio/x-hx-aac-adts": "audio/aac",
};

const EXT_BY_CANONICAL_MIME: Readonly<Record<string, string>> = {
	"audio/mp4": "m4a",
	"audio/webm": "webm",
	"audio/ogg": "ogg",
	"audio/mpeg": "mp3",
	"audio/wav": "wav",
	"audio/aac": "aac",
};

const CLIENT_CONTAINER_FALLBACK_MIMES: Readonly<Record<string, string>> = {
	"video/mp4": "audio/mp4",
	"video/webm": "audio/webm",
	"video/ogg": "audio/ogg",
};

function stripMimeParameters(rawMime: string): string {
	return (rawMime.split(";")[0] ?? "").trim().toLowerCase();
}

/**
 * Chuẩn hoá MIME audio nhận xét giáo viên sang 6 canonical MIME thuộc
 * `LIBRARY_AUDIO_MIME`. Từ chối tuyệt đối `video/*`, `text/*`, `image/*`,
 * `application/octet-stream` và chuỗi rỗng (dùng trên cả server & client).
 */
export function normalizeFeedbackAudioMime(rawMime: string): string | null {
	const base = stripMimeParameters(rawMime);
	if (!base) return null;
	if (Object.hasOwn(SERVER_AUDIO_MIME_ALIASES, base)) {
		return SERVER_AUDIO_MIME_ALIASES[base] ?? null;
	}
	return null;
}

export function isLibraryAudioMime(rawMime: string): boolean {
	const base = stripMimeParameters(rawMime);
	return (GRADING_FEEDBACK_AUDIO_MIMES as readonly string[]).includes(base);
}

export function extensionForFeedbackAudioMime(mime: string): string {
	const canonical = normalizeFeedbackAudioMime(mime);
	if (canonical && Object.hasOwn(EXT_BY_CANONICAL_MIME, canonical)) {
		return EXT_BY_CANONICAL_MIME[canonical] ?? "webm";
	}
	return "webm";
}

export function feedbackAudioDownloadFilename(mime: string): string {
	const canonical = normalizeFeedbackAudioMime(mime);
	if (!canonical || !Object.hasOwn(EXT_BY_CANONICAL_MIME, canonical)) {
		return "nhan-xet-giao-vien";
	}
	return `nhan-xet-giao-vien.${EXT_BY_CANONICAL_MIME[canonical]}`;
}

export interface MediaRecorderSupportCheck {
	isTypeSupported?: (mimeType: string) => boolean;
}

export function pickSupportedFeedbackAudioMime(
	mediaRecorderImpl?: MediaRecorderSupportCheck | null,
): string {
	if (typeof mediaRecorderImpl?.isTypeSupported !== "function") {
		return "";
	}
	for (const candidate of FEEDBACK_AUDIO_RECORDER_MIME_CANDIDATES) {
		try {
			if (mediaRecorderImpl.isTypeSupported(candidate)) {
				return candidate;
			}
		} catch {
			// Bỏ qua nếu implementation ném lỗi với codec param lạ.
		}
	}
	return "";
}

/**
 * Chuẩn hoá Content-Type và tên file trước khi gửi từ trình duyệt lên server:
 * ưu tiên chữ ký magic bytes trong 64 byte đầu để trị lỗi Safari/iOS gắn
 * `video/mp4` hoặc `""` cho stream audio-only, và chỉ cứu `video/mp4` / `video/webm`
 * ở lớp client trước khi gửi header `audio/*` hợp lệ lên server.
 */
export function resolveFeedbackAudioUploadMeta(
	blobType: string,
	headBytes?: Uint8Array | null,
): { contentType: string; filename: string } {
	if (headBytes && headBytes.byteLength >= 4) {
		const detected = detectSpeakingAudioMimeFromBytes(headBytes);
		const normalizedDetected = detected
			? normalizeFeedbackAudioMime(detected)
			: null;
		if (normalizedDetected) {
			return {
				contentType: normalizedDetected,
				filename: feedbackAudioDownloadFilename(normalizedDetected),
			};
		}
	}
	const normalized = normalizeFeedbackAudioMime(blobType);
	if (normalized) {
		return {
			contentType: normalized,
			filename: feedbackAudioDownloadFilename(normalized),
		};
	}
	const base = stripMimeParameters(blobType);
	if (Object.hasOwn(CLIENT_CONTAINER_FALLBACK_MIMES, base)) {
		const rescued = CLIENT_CONTAINER_FALLBACK_MIMES[base] ?? "audio/webm";
		return {
			contentType: rescued,
			filename: feedbackAudioDownloadFilename(rescued),
		};
	}
	return {
		contentType: "audio/webm",
		filename: "nhan-xet-giao-vien.webm",
	};
}

/** Format số giây thành `mm:ss` (`00:00`..`05:00`) dùng với `tabular-nums`. */
export function formatAudioDuration(totalSeconds: number): string {
	if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
		return "00:00";
	}
	const clamped = Math.max(0, Math.floor(totalSeconds));
	const minutes = Math.floor(clamped / 60);
	const seconds = clamped % 60;
	return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function formatAudioFileSize(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
	if (bytes < 1024 * 1024) {
		return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	}
	const mb = bytes / (1024 * 1024);
	return `${mb.toFixed(1).replace(".", ",")} MB`;
}

interface MinimalMediaElement {
	paused: boolean;
	pause(): void;
}

/** Tạm dừng mọi `<audio>`/`<video>` khác đang chạy trên trang để tránh phát chồng. */
export function pauseOtherMediaElements(
	except?: MinimalMediaElement | null,
): void {
	const doc = (
		globalThis as {
			document?: {
				querySelectorAll(selector: string): Iterable<unknown>;
			};
		}
	).document;
	if (!doc || typeof doc.querySelectorAll !== "function") return;
	for (const element of doc.querySelectorAll("audio, video")) {
		if (
			typeof element === "object" &&
			element !== null &&
			element !== except &&
			"paused" in element &&
			"pause" in element &&
			typeof (element as MinimalMediaElement).pause === "function" &&
			!(element as MinimalMediaElement).paused
		) {
			try {
				(element as MinimalMediaElement).pause();
			} catch {
				// Bỏ qua lỗi từ DOM giả trong test.
			}
		}
	}
}
