import { SPEAKING_VIDEO_INPUT_MAX_BYTES } from "@teacher-os/api/contracts";
import { describe, expect, it } from "vitest";
import {
	progressState,
	rejectMessage,
	uploadFailure,
} from "@/components/quiz/speaking-upload-state";
import { HttpError } from "@/lib/query-client";

const file = new File(["x"], "part2.m4a", { type: "audio/mp4" });

describe("progressState — thanh tiến trình upload bài nói (#305)", () => {
	it("dưới 100% là uploading với phần trăm và giữ extractedFrom", () => {
		expect(
			progressState(file, "audio/mp4", 0.5, { name: "clip.mp4", size: 5000 }),
		).toEqual({
			kind: "uploading",
			file,
			type: "audio/mp4",
			progress: 0.5,
			extractedFrom: { name: "clip.mp4", size: 5000 },
		});
	});

	it("byte cuối đã gửi → processing (ẩn nút Hủy vì server có thể đang commit)", () => {
		expect(progressState(file, "audio/mp4", 1)).toEqual({
			kind: "processing",
			file,
			type: "audio/mp4",
		});
	});
});

describe("uploadFailure — lỗi upload → thông điệp + hành động", () => {
	it("413/415/400 hiện lỗi chuẩn 25 MB / audio-only, không cho thử lại cùng file", () => {
		expect(uploadFailure(new HttpError(413, "x"))).toEqual({
			action: "show",
			message:
				"File âm thanh vượt quá giới hạn 25 MB. Hãy cắt ngắn phần bài nói hoặc ghi âm trực tiếp thành file MP3/M4A.",
			refetch: false,
			retryable: false,
		});
		expect(uploadFailure(new HttpError(415, "x"))).toMatchObject({
			action: "show",
			message:
				"Định dạng file âm thanh không được hỗ trợ. Hãy chọn file MP3, M4A, WAV hoặc video MP4/MOV chuẩn.",
			retryable: false,
		});
		expect(uploadFailure(new HttpError(400, "x"))).toMatchObject({
			retryable: false,
		});
	});

	it("lỗi mạng: hiện lỗi và refetch vì server có thể đã commit", () => {
		expect(uploadFailure(new HttpError(0, "x"))).toEqual({
			action: "show",
			message: "Không tải lên được — kiểm tra kết nối.",
			refetch: true,
			retryable: true,
		});
	});

	it("409 MEDIA_CONFLICT: thông báo + refetch, về dropzone", () => {
		expect(
			uploadFailure(new HttpError(409, "x", { code: "MEDIA_CONFLICT" })),
		).toEqual({
			action: "notice",
			message: "File vừa được thay ở tab khác — đã tải lại.",
			refetch: true,
		});
	});

	it("409 ATTEMPT_SUBMITTED → summary; 401 → đăng nhập lại", () => {
		expect(
			uploadFailure(new HttpError(409, "x", { code: "ATTEMPT_SUBMITTED" })),
		).toEqual({ action: "submitted" });
		expect(uploadFailure(new HttpError(401, "x"))).toEqual({
			action: "reauth",
		});
	});

	it("hủy upload → về dropzone và refetch", () => {
		expect(
			uploadFailure(new DOMException("Upload aborted", "AbortError")),
		).toEqual({ action: "cancelled" });
	});

	it("lỗi khác → thông điệp chung", () => {
		expect(uploadFailure(new HttpError(500, "x"))).toMatchObject({
			action: "show",
			message: "Không tải lên được file. Vui lòng thử lại.",
		});
	});
});

describe("rejectMessage — từ chối ngay ở client (phân biệt audio 25 MB vs video 200 MB)", () => {
	it("định dạng, dung lượng audio/video, file rỗng, nhiều file, không chứa 50 MB hay 720p", () => {
		const typeMsg = rejectMessage("type");
		expect(typeMsg).toBe(
			"Định dạng không hỗ trợ. Hãy chọn file âm thanh (MP3, M4A, AAC, WAV, WEBM, OGG) hoặc video (MP4, MOV, WEBM).",
		);

		const bigVideo = new File(["x"], "big.mp4", { type: "video/mp4" });
		Object.defineProperty(bigVideo, "size", { value: 210 * 1024 * 1024 });
		const videoMsg = rejectMessage("size", bigVideo, {
			videoMaxBytes: SPEAKING_VIDEO_INPUT_MAX_BYTES,
		});
		expect(videoMsg).toBe(
			"Video 210 MB vượt quá giới hạn 200 MB. Hãy cắt ngắn video hoặc chọn file ghi âm (tối đa 25 MB).",
		);
		expect(videoMsg).not.toContain("50 MB");
		expect(videoMsg).not.toContain("720p");

		const bigAudio = new File(["x"], "long.mp3", { type: "audio/mpeg" });
		Object.defineProperty(bigAudio, "size", { value: 30 * 1024 * 1024 });
		const audioMsg = rejectMessage("size", bigAudio, {
			videoMaxBytes: SPEAKING_VIDEO_INPUT_MAX_BYTES,
		});
		expect(audioMsg).toBe(
			"File âm thanh 30 MB vượt quá giới hạn 25 MB. Hãy cắt ngắn bài nói hoặc lưu ở định dạng nhẹ hơn (MP3/M4A).",
		);
		expect(audioMsg).not.toContain("50 MB");
		expect(audioMsg).not.toContain("720p");

		expect(rejectMessage("empty")).toBe("File rỗng. Hãy chọn file khác.");
		expect(rejectMessage("multiple")).toBe("Chỉ tải lên 1 file.");
		expect(rejectMessage("none")).toContain("Không đọc được file");
		expect(rejectMessage("name")).toContain("Tên file quá dài");
	});
});
