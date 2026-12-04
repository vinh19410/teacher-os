import { isExternalAssignmentImageUrl } from "@teacher-os/api/contracts";
import { isLibraryImageBasedType } from "@teacher-os/api/library-contracts";
import firstStepGt2B01Url from "../assets/study-pack-images/first-step-gt2/b01-disney-middle-east.webp?url";

/**
 * Bản đồ ánh xạ đường dẫn ảnh tĩnh chuẩn hoá trong DB (`/study-pack-images/...`)
 * sang asset URL đã đóng gói qua Vite `?url` cho từng portal (`/student/`, `/teacher/`, `/admin/`).
 */
export const STUDY_PACK_IMAGE_REGISTRY: Readonly<Record<string, string>> = {
	"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp":
		firstStepGt2B01Url,
};

/**
 * Chuẩn hoá nguồn ảnh cho thẻ `<img>`:
 * - Khớp registry tĩnh `/study-pack-images/...` → trả URL đã bundle qua Vite `?url`
 * - URL `https://` hợp lệ → trả nguyên văn
 * - Đường dẫn lạ hoặc scheme không an toàn → trả chuỗi rỗng (fail-closed, không render <img> vỡ)
 */
export function resolveAssignmentImageSrc(
	rawUrl: string | null | undefined,
): string {
	const trimmed = rawUrl?.trim() ?? "";
	if (!trimmed) return "";
	if (Object.hasOwn(STUDY_PACK_IMAGE_REGISTRY, trimmed)) {
		return STUDY_PACK_IMAGE_REGISTRY[trimmed] ?? "";
	}
	if (isExternalAssignmentImageUrl(trimmed)) {
		return trimmed;
	}
	return "";
}

/**
 * Chỉ hiển thị ảnh minh hoạ bài đọc cho đề `reading` thông thường (không phải `diagram`)
 * khi nguồn ảnh đã giải quyết hợp lệ — tránh lặp ảnh với PinOverlay/diagram ở pane phải.
 */
export function shouldShowReadingIllustration(opts: {
	skill: string;
	type?: string;
	parts?: ReadonlyArray<{ typeId: string }>;
	questions?: ReadonlyArray<{ type?: string | null }>;
	imageUrl: string | null | undefined;
}): boolean {
	if (opts.skill !== "reading") return false;
	if (!resolveAssignmentImageSrc(opts.imageUrl)) return false;
	if (opts.type && isLibraryImageBasedType("reading", opts.type)) {
		return false;
	}
	if (
		opts.parts?.some((part) => isLibraryImageBasedType("reading", part.typeId))
	) {
		return false;
	}
	if (
		opts.questions?.some(
			(question) =>
				Boolean(question.type) &&
				isLibraryImageBasedType("reading", question.type ?? ""),
		)
	) {
		return false;
	}
	return true;
}
