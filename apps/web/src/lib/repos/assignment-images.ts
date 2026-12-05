import {
	ASSIGNMENT_IMAGE_UPLOAD_MAX_BYTES,
	ASSIGNMENT_IMAGE_UPLOAD_MIME,
} from "@teacher-os/api/contracts";
import { normalizeMediaType } from "@teacher-os/api/lib/quiz-media";
import { getApiBaseUrl } from "./api-base-url";

export interface UploadedAssignmentImage {
	imageUrl: string;
	filename: string;
	contentType: string;
	sizeBytes: number;
}

function inferImageMimeFromName(fileName: string): string {
	const ext = fileName.trim().toLowerCase().split(".").pop() ?? "";
	if (ext === "png") return "image/png";
	if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
	if (ext === "webp") return "image/webp";
	return "";
}

export async function uploadAssignmentImage(
	file: File,
): Promise<UploadedAssignmentImage> {
	const rawMime = normalizeMediaType(file.type || "");
	const mime = Object.hasOwn(ASSIGNMENT_IMAGE_UPLOAD_MIME, rawMime)
		? rawMime
		: inferImageMimeFromName(file.name);
	if (!Object.hasOwn(ASSIGNMENT_IMAGE_UPLOAD_MIME, mime)) {
		throw new Error("Chỉ hỗ trợ ảnh PNG, JPG hoặc WebP.");
	}
	if (file.size <= 0) {
		throw new Error("File ảnh rỗng.");
	}
	if (file.size > ASSIGNMENT_IMAGE_UPLOAD_MAX_BYTES) {
		throw new Error("Ảnh vượt quá giới hạn 5 MB.");
	}

	const baseUrl = getApiBaseUrl();
	const res = await fetch(`${baseUrl}/api/assignments/images`, {
		method: "PUT",
		credentials: "include",
		headers: {
			"Content-Type": mime,
			"X-File-Name": encodeURIComponent(file.name),
		},
		body: file,
	});

	if (!res.ok) {
		if (res.status === 413) {
			throw new Error("Ảnh vượt quá giới hạn 5 MB.");
		}
		if (res.status === 415) {
			throw new Error(
				"Định dạng hoặc nội dung ảnh không hợp lệ (chỉ nhận PNG, JPG, WebP).",
			);
		}
		if (res.status === 403) {
			throw new Error("Bạn không có quyền tải ảnh lên.");
		}
		if (res.status === 503) {
			throw new Error("Kho lưu trữ ảnh tạm thời chưa sẵn sàng.");
		}
		throw new Error("Tải ảnh lên thất bại, vui lòng thử lại.");
	}

	return (await res.json()) as UploadedAssignmentImage;
}
