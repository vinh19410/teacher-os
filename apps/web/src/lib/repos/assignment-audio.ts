import {
	formatMediaSize,
	resolveLibraryAudioMimeType,
	sanitizeMediaFileName,
} from "@teacher-os/api/lib/quiz-media";
import {
	LIBRARY_AUDIO_MAX_BYTES,
	LIBRARY_AUDIO_MIME,
} from "@teacher-os/api/library-contracts";
import { maintenanceWatch } from "@teacher-os/ui/lib/maintenance-watch";
import { notifyWriteLocked, WRITE_LOCKED_STATUS } from "@/lib/write-lock";
import { getApiBaseUrl } from "./api-base-url";

export interface UploadedAssignmentAudio {
	audioFileId: string;
	audioName: string;
	contentType: string;
	sizeBytes: number;
}

export const ASSIGNMENT_AUDIO_ACCEPT = [
	...Object.keys(LIBRARY_AUDIO_MIME),
	".mp3",
	".m4a",
	".aac",
	".wav",
	".wave",
	".ogg",
	".oga",
	".opus",
	".webm",
	".weba",
].join(",");

export function assignmentTempAudioUrl(fileId: string): string {
	return `${getApiBaseUrl()}/api/assignments/audio/${encodeURIComponent(fileId)}`;
}

export function assignmentPromptAudioUrl(promptId: string): string {
	return `${getApiBaseUrl()}/api/assignments/prompts/${encodeURIComponent(promptId)}/audio`;
}

function mapUploadErrorMessage(status: number): string {
	if (status === 413) {
		return `File nghe vượt quá giới hạn ${formatMediaSize(LIBRARY_AUDIO_MAX_BYTES)}.`;
	}
	if (status === 415) {
		return "Định dạng hoặc nội dung file nghe không hợp lệ (hỗ trợ MP3, M4A, AAC, WAV, OGG, WebM).";
	}
	if (status === 403) {
		return "Bạn không có quyền tải file nghe lên.";
	}
	if (status === 503) {
		return "Kho lưu trữ file nghe tạm thời chưa sẵn sàng.";
	}
	if (status === 400) {
		return "File nghe không hợp lệ hoặc bị lỗi kích thước.";
	}
	return "Tải file nghe lên thất bại, vui lòng thử lại.";
}

export function uploadAssignmentAudio(
	file: File,
	options?: {
		onProgress?: (percent: number) => void;
		signal?: AbortSignal;
	},
): Promise<UploadedAssignmentAudio> {
	if (options?.signal?.aborted) {
		return Promise.reject(new DOMException("Upload aborted", "AbortError"));
	}

	const cleanName = sanitizeMediaFileName(file.name);
	if (!cleanName) {
		return Promise.reject(
			new Error("Tên file nghe không hợp lệ hoặc quá dài."),
		);
	}
	const mime = resolveLibraryAudioMimeType(cleanName, file.type || "");
	if (!mime) {
		return Promise.reject(
			new Error("Chỉ hỗ trợ file nghe MP3, M4A, AAC, WAV, OGG hoặc WebM."),
		);
	}
	if (file.size <= 0) {
		return Promise.reject(new Error("File âm thanh rỗng."));
	}
	if (file.size > LIBRARY_AUDIO_MAX_BYTES) {
		return Promise.reject(
			new Error(
				`File nghe vượt quá giới hạn ${formatMediaSize(LIBRARY_AUDIO_MAX_BYTES)}.`,
			),
		);
	}

	const baseUrl = getApiBaseUrl();
	const { promise, resolve, reject } =
		Promise.withResolvers<UploadedAssignmentAudio>();
	const xhr = new XMLHttpRequest();
	xhr.open("PUT", `${baseUrl}/api/assignments/audio`);
	xhr.withCredentials = true;
	xhr.setRequestHeader("Content-Type", mime);
	xhr.setRequestHeader("X-File-Name", encodeURIComponent(cleanName));

	xhr.upload.onprogress = (event) => {
		if (event.lengthComputable && event.total > 0) {
			const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
			options?.onProgress?.(pct);
		}
	};

	const onAbort = () => xhr.abort();
	options?.signal?.addEventListener("abort", onAbort, { once: true });
	const cleanup = () => options?.signal?.removeEventListener("abort", onAbort);

	xhr.onload = () => {
		cleanup();
		let parsed: Record<string, unknown> | null = null;
		try {
			parsed = JSON.parse(xhr.responseText) as Record<string, unknown>;
		} catch {
			parsed = null;
		}
		if (xhr.status >= 200 && xhr.status < 300 && parsed) {
			if (
				typeof parsed.audioFileId === "string" &&
				typeof parsed.audioName === "string" &&
				typeof parsed.contentType === "string" &&
				typeof parsed.sizeBytes === "number"
			) {
				resolve({
					audioFileId: parsed.audioFileId,
					audioName: parsed.audioName,
					contentType: parsed.contentType,
					sizeBytes: parsed.sizeBytes,
				});
				return;
			}
		}
		if (xhr.status === WRITE_LOCKED_STATUS) notifyWriteLocked();
		// `maintenanceWatch` chỉ nghe `fetch`, nên phải tự hỏi khi tải lên bị từ chối.
		if (xhr.status === 503) void maintenanceWatch.check();
		reject(new Error(mapUploadErrorMessage(xhr.status)));
	};

	xhr.onerror = () => {
		cleanup();
		reject(new Error("Lỗi mạng khi tải file nghe lên."));
	};

	xhr.onabort = () => {
		cleanup();
		reject(new DOMException("Upload aborted", "AbortError"));
	};

	xhr.send(file);
	return promise;
}
