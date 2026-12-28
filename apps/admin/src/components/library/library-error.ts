import {
	EXERCISE_AUDIO_ERROR_CODES,
	EXERCISE_IMAGE_ERROR_CODES,
	EXERCISE_STATUS_ERROR_CODES,
} from "@teacher-os/api/contracts";
import { isNetworkError, NETWORK_ERROR_MESSAGE } from "@/lib/network-error";
import { isHttpError } from "@/lib/query-client";

/**
 * Map lỗi API thư viện → thông báo tiếng Việt cho toast/inline (phase 6).
 * Ngoài `LIBRARY_ERROR_CODES` của contract, server còn trả mã riêng cho
 * audio/R2 và `EXERCISE_IMAGE_ERROR_CODES` cho quản lý ảnh Self Study.
 */

const CODE_MESSAGES: Record<string, string> = {
	TEST_NOT_FOUND: "Bộ đề không tồn tại hoặc đã bị xóa.",
	PART_NOT_FOUND: "Part không tồn tại hoặc đã bị xóa.",
	NOT_READY: "Bộ đề chưa đủ điều kiện — xem danh sách lý do.",
	INVALID_AUDIO: "File audio không hợp lệ.",
	AUDIO_TOO_LARGE: "File audio vượt quá dung lượng cho phép (tối đa 50 MB).",
	UNSUPPORTED_AUDIO_TYPE:
		"Định dạng audio không hỗ trợ — dùng MP3, M4A, WAV, AAC, OGG hoặc WEBM.",
	SKILL_IMMUTABLE: "Kỹ năng của đề không đổi được sau khi tạo.",
	LIBRARY_AUDIO_DISABLED:
		"Kho audio chưa được kích hoạt — liên hệ quản trị hệ thống.",
	AUDIO_CHANGED:
		"Audio vừa được người khác cập nhật — tải lại trang rồi thử lại.",
	GROUPS_CORRUPT:
		"Part này có nhóm câu hỏng trên server — bấm «Lưu đè nhóm hỏng» nếu muốn thay thế.",
	GROUPS_NOT_CORRUPT: "Nhóm câu đã được phục hồi trên server — tải lại trang.",
	[EXERCISE_IMAGE_ERROR_CODES.EXERCISE_NOT_FOUND]:
		"Bài tập không tồn tại hoặc đã bị xóa.",
	[EXERCISE_IMAGE_ERROR_CODES.NOT_SUPPORTED]:
		"Chỉ hỗ trợ chỉnh sửa/tạo ảnh minh họa cho bài Reading không phải dạng diagram.",
	[EXERCISE_IMAGE_ERROR_CODES.STORAGE_DISABLED]:
		"Kho lưu trữ ảnh (R2) chưa được kích hoạt — liên hệ quản trị hệ thống.",
	[EXERCISE_IMAGE_ERROR_CODES.INVALID_IMAGE]:
		"File ảnh hoặc đường dẫn ảnh không hợp lệ.",
	[EXERCISE_IMAGE_ERROR_CODES.IMAGE_TOO_LARGE]:
		"Dung lượng ảnh vượt quá giới hạn 5 MB.",
	[EXERCISE_IMAGE_ERROR_CODES.UNSUPPORTED_IMAGE_TYPE]:
		"Định dạng ảnh không hỗ trợ — chỉ nhận PNG, JPG hoặc WebP.",
	[EXERCISE_IMAGE_ERROR_CODES.IMAGE_CHANGED]:
		"Ảnh minh họa vừa được cập nhật bởi phiên khác — vui lòng tải lại để xem bản mới nhất.",
	[EXERCISE_IMAGE_ERROR_CODES.IMAGE_ALREADY_EXISTS]:
		"Bài tập đã có ảnh minh họa. Hãy chọn Tạo lại ảnh AI nếu muốn thay thế.",
	[EXERCISE_IMAGE_ERROR_CODES.GEN_DISABLED]:
		"Tính năng tạo ảnh AI chưa được cấu hình trên máy chủ.",
	[EXERCISE_IMAGE_ERROR_CODES.GEN_RATE_LIMITED]:
		"Hệ thống tạo ảnh AI đang giới hạn tần suất — vui lòng đợi giây lát rồi thử lại.",
	[EXERCISE_IMAGE_ERROR_CODES.GEN_CONTENT_BLOCKED]:
		"Mô tả bị bộ lọc an toàn nội dung từ chối — hãy chỉnh lại gợi ý mô tả ảnh lành mạnh, rõ ràng hơn.",
	[EXERCISE_IMAGE_ERROR_CODES.GEN_TIMEOUT]:
		"Quá thời gian chờ tạo ảnh AI — vui lòng thử lại.",
	[EXERCISE_IMAGE_ERROR_CODES.GEN_FAILED]:
		"Không thể tạo ảnh minh họa AI lúc này — vui lòng thử lại.",
	[EXERCISE_AUDIO_ERROR_CODES.EXERCISE_AUDIO_REQUIRED]:
		"Bài Listening ở trạng thái Sẵn sàng cần có file audio (tải lên R2) hoặc link audio hợp lệ.",
	[EXERCISE_AUDIO_ERROR_CODES.EXERCISE_AUDIO_NOT_SUPPORTED]:
		"Chỉ bài Listening mới hỗ trợ tải lên hoặc quản lý file audio.",
	[EXERCISE_AUDIO_ERROR_CODES.EXERCISE_AUDIO_READY_LOCKED]:
		"Không thể xóa audio khi bài tập đang ở trạng thái Sẵn sàng. Hãy chuyển sang Bản nháp trước hoặc tải file mới thay thế.",
	[EXERCISE_AUDIO_ERROR_CODES.EXERCISE_CHANGED]:
		"Bài tập vừa được cập nhật bởi phiên khác — vui lòng tải lại để xem bản mới nhất.",
	[EXERCISE_STATUS_ERROR_CODES.EXERCISE_NOT_READY]:
		"Bài tập chưa đủ điều kiện chuyển sang Sẵn sàng — hãy mở Chỉnh sửa để hoàn thiện.",
	[EXERCISE_STATUS_ERROR_CODES.EXERCISE_REFERENCED_BY_PACK]:
		"Không thể hạ về bản nháp vì bài tập đang nằm trong Self Study Plan.",
};

const IMAGE_GEN_DETAIL_CODES = new Set<string>([
	EXERCISE_IMAGE_ERROR_CODES.GEN_FAILED,
	EXERCISE_IMAGE_ERROR_CODES.GEN_RATE_LIMITED,
	EXERCISE_IMAGE_ERROR_CODES.GEN_TIMEOUT,
]);

export function libraryErrorMessage(error: unknown): string {
	if (isNetworkError(error)) return NETWORK_ERROR_MESSAGE;
	if (isHttpError(error)) {
		if (error.code && Object.hasOwn(CODE_MESSAGES, error.code)) {
			const base = CODE_MESSAGES[error.code] ?? fallbackByStatus(error.status);
			const detail = error.serverMessage?.replace(/\s+/g, " ").trim();
			if (
				detail &&
				IMAGE_GEN_DETAIL_CODES.has(error.code) &&
				detail !== error.code &&
				detail.toLowerCase() !== "image generation failed"
			) {
				const clipped =
					detail.length > 240 ? `${detail.slice(0, 239).trimEnd()}…` : detail;
				return `${base} (${clipped})`;
			}
			return base;
		}
		return fallbackByStatus(error.status);
	}
	return "Đã xảy ra lỗi. Vui lòng thử lại.";
}

function fallbackByStatus(status: number): string {
	if (status === 401) return "Phiên đăng nhập đã hết hạn.";
	if (status === 403) return "Bạn không có quyền thực hiện thao tác này.";
	if (status === 404) return "Không tìm thấy dữ liệu.";
	if (status >= 500) return "Lỗi hệ thống — vui lòng thử lại sau.";
	return "Không thực hiện được thao tác. Vui lòng thử lại.";
}
