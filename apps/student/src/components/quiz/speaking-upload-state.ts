import {
	SPEAKING_MEDIA_MAX_FILES,
	SPEAKING_VIDEO_INPUT_MAX_BYTES,
	STUDENT_MEDIA_ERROR_CODES,
} from "@teacher-os/api/contracts";
import {
	formatMediaSize,
	isVideoMediaType,
	type QuizMediaBatchRejectReason,
	type QuizMediaRejectReason,
	resolveQuizMediaType,
} from "@teacher-os/api/lib/quiz-media";
import { isHttpError } from "@/lib/query-client";

/**
 * Logic thuần của panel nộp bài Speaking (#305, multi-upload) — tách khỏi
 * component để test không cần DOM.
 */

export interface ExtractedFromMeta {
	name: string;
	size: number;
}

export const MAX_FILES_REACHED_NOTICE = `Đã đạt tối đa ${SPEAKING_MEDIA_MAX_FILES} file. Hãy xoá bớt file trước khi thêm file mới.`;
export const MAX_FILES_STATIC_NOTICE = `Đã đạt tối đa ${SPEAKING_MEDIA_MAX_FILES} file. Hãy xoá bớt file nếu bạn muốn tải thêm file khác.`;

export type SpeakingUploadState =
	| { kind: "idle" }
	| { kind: "extracting"; file: File; type: string; progress?: number | null }
	| {
			kind: "uploading";
			file: File;
			type: string;
			progress: number;
			extractedFrom?: ExtractedFromMeta;
	  }
	| {
			kind: "processing";
			file: File;
			type: string;
			extractedFrom?: ExtractedFromMeta;
	  }
	| {
			kind: "error";
			file: File;
			type: string;
			message: string;
			/** false = thử lại cùng file chắc chắn lỗi (413/415/400/lỗi tách video). */
			retryable: boolean;
			retryFile?: File;
			retryType?: string;
			extractedFrom?: ExtractedFromMeta;
	  };

/** Byte cuối đã rời trình duyệt → `processing`: server có thể đang commit,
 * nên không còn cho Hủy (hủy lúc này vẫn có thể lưu file). */
export function progressState(
	file: File,
	type: string,
	fraction: number,
	extractedFrom?: ExtractedFromMeta,
): SpeakingUploadState {
	const meta = extractedFrom ? { extractedFrom } : {};
	return fraction >= 1
		? { kind: "processing", file, type, ...meta }
		: { kind: "uploading", file, type, progress: fraction, ...meta };
}

export type UploadFailure =
	| { action: "show"; message: string; refetch: boolean; retryable: boolean }
	| { action: "notice"; message: string; refetch: true }
	| { action: "limit"; message: string; refetch: true }
	| { action: "submitted" }
	| { action: "reauth" }
	| { action: "cancelled" };

/** Lỗi upload → hành động của panel / hàng đợi. */
export function uploadFailure(error: unknown): UploadFailure {
	if (error instanceof DOMException && error.name === "AbortError") {
		return { action: "cancelled" };
	}
	if (!isHttpError(error)) {
		return {
			action: "show",
			message: "Không tải lên được file. Vui lòng thử lại.",
			refetch: true,
			retryable: true,
		};
	}
	if (error.status === 401) return { action: "reauth" };
	if (
		error.status === 409 &&
		error.code === STUDENT_MEDIA_ERROR_CODES.ATTEMPT_SUBMITTED
	) {
		return { action: "submitted" };
	}
	if (
		error.status === 409 &&
		error.code === STUDENT_MEDIA_ERROR_CODES.MEDIA_LIMIT_EXCEEDED
	) {
		return {
			action: "limit",
			message: `Đã đạt tối đa ${SPEAKING_MEDIA_MAX_FILES} file cho bài nói này — đã tải lại danh sách mới nhất.`,
			refetch: true,
		};
	}
	if (error.status === 409) {
		return {
			action: "notice",
			message: "Danh sách file vừa thay đổi ở tab khác — đã tải lại.",
			refetch: true,
		};
	}
	if (error.status === 413) {
		return {
			action: "show",
			message:
				"File âm thanh vượt quá giới hạn 50 MB. Hãy cắt ngắn phần bài nói hoặc ghi âm trực tiếp thành file MP3/M4A.",
			refetch: false,
			retryable: false,
		};
	}
	if (error.status === 415) {
		return {
			action: "show",
			message:
				"Định dạng file âm thanh không được hỗ trợ. Hãy chọn file MP3, M4A, WAV hoặc video MP4/MOV chuẩn.",
			refetch: false,
			retryable: false,
		};
	}
	if (error.status === 0) {
		return {
			action: "show",
			message: "Không tải lên được — kiểm tra kết nối.",
			refetch: true,
			retryable: true,
		};
	}
	// 400 (tên/kích thước file không hợp lệ) — thử lại cùng file vô ích.
	if (error.status === 400) {
		return {
			action: "show",
			message: "File không hợp lệ. Hãy chọn file khác.",
			refetch: false,
			retryable: false,
		};
	}
	return {
		action: "show",
		message: "Không tải lên được file. Vui lòng thử lại.",
		refetch: true,
		retryable: true,
	};
}

export function rejectMessage(
	reason: QuizMediaRejectReason | QuizMediaBatchRejectReason,
	file?: File,
	options?: { videoMaxBytes?: number },
): string {
	switch (reason) {
		case "type":
			return "Định dạng không hỗ trợ. Hãy chọn file âm thanh (MP3, M4A, AAC, WAV, WEBM, OGG) hoặc video (MP4, MOV, WEBM).";
		case "size": {
			const resolved = file ? resolveQuizMediaType(file.name, file.type) : null;
			const isVideo = resolved !== null && isVideoMediaType(resolved);
			if (isVideo) {
				const videoLimit =
					options?.videoMaxBytes ?? SPEAKING_VIDEO_INPUT_MAX_BYTES;
				return `Video ${formatMediaSize(file?.size ?? 0)} vượt quá giới hạn ${formatMediaSize(videoLimit)}. Hãy cắt ngắn video hoặc chọn file ghi âm (tối đa 50 MB).`;
			}
			return `File âm thanh ${formatMediaSize(file?.size ?? 0)} vượt quá giới hạn 50 MB. Hãy cắt ngắn bài nói hoặc lưu ở định dạng nhẹ hơn (MP3/M4A).`;
		}
		case "empty":
			return "File rỗng. Hãy chọn file khác.";
		case "multiple":
			return "Chỉ tải lên 1 file.";
		case "none":
			return "Không đọc được file. Hãy kéo thả hoặc chọn file âm thanh hoặc video.";
		case "name":
			return "Tên file quá dài hoặc không hợp lệ. Hãy đổi tên file (tối đa 200 ký tự) rồi chọn lại.";
		case "limit":
			return MAX_FILES_REACHED_NOTICE;
	}
}

/** Tạo thông báo cảnh báo khi batch có file vượt quá giới hạn 10 file (kèm tối đa 3 tên file dư). */
export function formatOverflowBatchNotice({
	occupiedBefore,
	remainingSlots,
	acceptedCount,
	overflowFiles,
}: {
	occupiedBefore: number;
	remainingSlots: number;
	acceptedCount: number;
	overflowFiles: ReadonlyArray<Pick<File, "name">>;
}): string {
	const shownNames = overflowFiles
		.slice(0, 3)
		.map((file) => file.name)
		.join(", ");
	const remainingCount = overflowFiles.length - 3;
	const detail =
		overflowFiles.length > 0
			? ` (${shownNames}${remainingCount > 0 ? ` và ${remainingCount} file khác` : ""})`
			: "";

	if (occupiedBefore === 0) {
		return `Chỉ được tải lên tối đa ${SPEAKING_MEDIA_MAX_FILES} file. Đã nhận ${acceptedCount} file đầu tiên và bỏ qua ${overflowFiles.length} file dư${detail}.`;
	}
	return `Chỉ thêm được tối đa ${remainingSlots} file nữa (giới hạn ${SPEAKING_MEDIA_MAX_FILES} file). Đã nhận ${acceptedCount} file và bỏ qua ${overflowFiles.length} file dư${detail}.`;
}

/** Tạo thông báo nhẹ khi lọc bỏ file trùng trong hàng đợi / phiên hiện tại. */
export function formatDuplicateBatchNotice(duplicateCount: number): string {
	return `Đã bỏ qua ${duplicateCount} file trùng đang có trong hàng đợi.`;
}
