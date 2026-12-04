import { hasControlChars } from "@teacher-os/api/email-html";

export const DEFAULT_STUDENT_PORTAL_ORIGIN = "https://lms.msmy.io.vn";

/**
 * Chuẩn hoá origin cổng học viên theo mô hình LMS hợp nhất:
 * lấy origin hiện tại trên trình duyệt khi là URL `http:`/`https:` sạch
 * (không chứa userinfo, query, hash, ký tự điều khiển hoặc dot-segment)
 * và fallback về URL production mặc định nếu không hợp lệ.
 */
export function resolveStudentPortalOrigin(rawOrigin?: string): string {
	const raw =
		rawOrigin ?? (typeof window !== "undefined" ? window.location.origin : "");
	if (hasControlChars(raw)) {
		return DEFAULT_STUDENT_PORTAL_ORIGIN;
	}
	const candidate = raw.trim();
	if (
		!candidate ||
		/\s/.test(candidate) ||
		candidate.includes("@") ||
		candidate.includes("\\") ||
		candidate.includes("?") ||
		candidate.includes("#") ||
		/%2e/i.test(candidate) ||
		candidate.split("/").some((seg) => seg === "." || seg === "..") ||
		!/^https?:\/\//i.test(candidate)
	) {
		return DEFAULT_STUDENT_PORTAL_ORIGIN;
	}
	try {
		const parsed = new URL(candidate);
		if (
			(parsed.protocol === "https:" || parsed.protocol === "http:") &&
			parsed.hostname.length > 0 &&
			!parsed.username &&
			!parsed.password &&
			!parsed.search &&
			!parsed.hash &&
			(parsed.pathname === "/" || parsed.pathname === "")
		) {
			return parsed.origin;
		}
	} catch {
		// Origin không parse được -> dùng URL production mặc định.
	}
	return DEFAULT_STUDENT_PORTAL_ORIGIN;
}

/**
 * Tạo deep-link mở chi tiết bộ từ vựng phía học viên
 * (`/student/practice/vocabulary/<deckId>`). Trả về `null` nếu `deckId`
 * rỗng hoặc chứa ký tự/đoạn đường dẫn không an toàn cho router & worker.
 */
export function buildStudentVocabDeckUrl(
	deckId: string,
	rawOrigin?: string,
): string | null {
	if (hasControlChars(deckId)) {
		return null;
	}
	const trimmed = deckId.trim();
	if (
		!trimmed ||
		trimmed.startsWith(".") ||
		trimmed.includes("..") ||
		trimmed.includes("/") ||
		trimmed.includes("\\")
	) {
		return null;
	}
	const origin = resolveStudentPortalOrigin(rawOrigin);
	return `${origin}/student/practice/vocabulary/${encodeURIComponent(trimmed)}`;
}
