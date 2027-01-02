/**
 * Nhận diện giọng nói dự phòng cho bài shadowing, dùng khi trình duyệt không có
 * `SpeechRecognition` hoặc chặn nó. Ứng dụng học viên truyền bản cài đặt vào;
 * `packages/ui` chỉ biết giao diện này nên ứng dụng khác không phải đóng gói mô hình.
 */
export interface ShadowingRecognizer {
	/** Dung lượng phải tải ở lần đầu, tính bằng byte. */
	readonly downloadBytes: number;
	/** Hỏi học viên trước khi tải: điện thoại, máy tính bảng, chế độ tiết kiệm dữ liệu. */
	readonly askBeforeDownload: boolean;
	/** `unavailable` khi máy không chạy được hoặc máy chủ chưa có mô hình. */
	check(): Promise<"ready" | "download" | "unavailable">;
	/**
	 * Chữ nghe được trong bản ghi, chuỗi rỗng khi không nghe ra lời nói. Hủy bằng
	 * `signal` thì dừng cả việc tải. Lỗi luôn là `ShadowingRecognizerError`.
	 */
	transcribe(
		clip: Blob,
		options: {
			signal: AbortSignal;
			onProgress: (progress: ShadowingRecognizerProgress) => void;
		},
	): Promise<string>;
}

export type ShadowingRecognizerProgress =
	| { stage: "download"; loaded: number; total: number }
	| { stage: "prepare" }
	| { stage: "transcribe" };

export class ShadowingRecognizerError extends Error {
	constructor(
		/** `download`: thử lại được. `device`: máy này không chạy được. */
		readonly code: "download" | "device",
		message: string,
	) {
		super(message);
		this.name = "ShadowingRecognizerError";
	}
}
