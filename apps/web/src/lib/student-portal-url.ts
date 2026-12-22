import { hasControlChars } from "@teacher-os/api/email-html";
import { parseStartDateStrict } from "@teacher-os/api/skeleton";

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

function normalizeSafePathSegment(raw: string): string | null {
	if (hasControlChars(raw)) {
		return null;
	}
	const trimmed = raw.trim();
	if (
		!trimmed ||
		trimmed.startsWith(".") ||
		trimmed.includes("..") ||
		trimmed.includes("/") ||
		trimmed.includes("\\")
	) {
		return null;
	}
	return trimmed;
}

const HAS_CONTROL_OR_BIDI_RE = /[\p{Cc}\p{Cf}]/u;
const VOCAB_GROUP_ID_MAX_LEN = 200;
const CLASS_MATERIAL_ENTITY_ID_MAX_LEN = 200;

function normalizeSafeEntityId(raw: unknown, maxLen: number): string | null {
	if (typeof raw !== "string" || HAS_CONTROL_OR_BIDI_RE.test(raw)) {
		return null;
	}
	const trimmed = raw.trim();
	if (
		!trimmed ||
		trimmed.length > maxLen ||
		/\s/.test(trimmed) ||
		trimmed.startsWith(".") ||
		trimmed.includes("..") ||
		trimmed.includes("/") ||
		trimmed.includes("\\") ||
		trimmed.includes("?") ||
		trimmed.includes("#")
	) {
		return null;
	}
	return trimmed;
}

/** Chuẩn hoá và kiểm tra ID thực thể vocab (groupId / classId) an toàn fail-closed cho router & URL. */
export function normalizeSafeVocabGroupId(raw: unknown): string | null {
	return normalizeSafeEntityId(raw, VOCAB_GROUP_ID_MAX_LEN);
}

/**
 * Chuẩn hoá và kiểm tra `classId` / `materialId` cho deep-link tài liệu chung
 * của lớp (fail-closed, đồng bộ với `parseSafeClassMaterialEntityId` phía học viên).
 */
export function normalizeSafeClassMaterialEntityId(
	raw: unknown,
): string | null {
	return normalizeSafeEntityId(raw, CLASS_MATERIAL_ENTITY_ID_MAX_LEN);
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
	const safeDeckId = normalizeSafePathSegment(deckId);
	if (!safeDeckId) {
		return null;
	}
	const origin = resolveStudentPortalOrigin(rawOrigin);
	return `${origin}/student/practice/vocabulary/${encodeURIComponent(safeDeckId)}`;
}

/**
 * Tạo deep-link mở chi tiết nhóm bộ từ vựng phía học viên
 * (`/student/practice/vocabulary/groups/<groupId>`). Áp dụng cùng quy tắc
 * fail-closed với `parseSafeVocabEntityId` ở cổng học viên.
 */
export function buildStudentVocabGroupUrl(
	groupId: string,
	rawOrigin?: string,
): string | null {
	const safeGroupId = normalizeSafeVocabGroupId(groupId);
	if (!safeGroupId) {
		return null;
	}
	const origin = resolveStudentPortalOrigin(rawOrigin);
	return `${origin}/student/practice/vocabulary/groups/${encodeURIComponent(safeGroupId)}`;
}

/**
 * Tạo deep-link mở chi tiết một buổi học phía học viên
 * (`/student/classes/<classId>/sessions/<YYYY-MM-DD>`). Trả về `null` nếu
 * `classId` không an toàn hoặc `dateISO` không phải ngày lịch ISO hợp lệ.
 */
export function buildStudentClassSessionUrl(
	classId: string,
	dateISO: string,
	rawOrigin?: string,
): string | null {
	const safeClassId = normalizeSafePathSegment(classId);
	if (!safeClassId) {
		return null;
	}
	if (hasControlChars(dateISO)) {
		return null;
	}
	const validDate = parseStartDateStrict(dateISO.trim());
	if (!validDate) {
		return null;
	}
	const origin = resolveStudentPortalOrigin(rawOrigin);
	return `${origin}/student/classes/${encodeURIComponent(safeClassId)}/sessions/${validDate}`;
}

/**
 * Tạo deep-link mở chi tiết một tài liệu chung của lớp phía học viên
 * (`/student/classes/<classId>/materials/<materialId>`). Áp dụng cùng quy tắc
 * fail-closed với `parseSafeClassMaterialEntityId` phía cổng học viên (`AC-18`).
 */
export function buildStudentClassMaterialUrl(
	classId: string,
	materialId: string,
	rawOrigin?: string,
): string | null {
	const safeClassId = normalizeSafeClassMaterialEntityId(classId);
	if (!safeClassId) {
		return null;
	}
	const safeMaterialId = normalizeSafeClassMaterialEntityId(materialId);
	if (!safeMaterialId) {
		return null;
	}
	const origin = resolveStudentPortalOrigin(rawOrigin);
	return `${origin}/student/classes/${encodeURIComponent(safeClassId)}/materials/${encodeURIComponent(safeMaterialId)}`;
}
