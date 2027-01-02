import { PRACTICE_SKILLS, type PracticeSkill } from "@teacher-os/api/contracts";
import type { ClassTabId } from "@/components/class/class-detail-helpers";

export type QuizRuntimeExitTarget =
	| { to: "/" }
	| { to: "/practice" }
	| { to: "/practice/$skill"; params: { skill: PracticeSkill } }
	| {
			to: "/classes/$classId";
			params: { classId: string };
			search?: { tab?: ClassTabId };
	  }
	| { to: "returnTo"; href: string };

function isPracticeSkill(skill: string): skill is PracticeSkill {
	return (PRACTICE_SKILLS as readonly string[]).includes(skill);
}

/**
 * Chỉ chấp nhận đường dẫn nội bộ hợp lệ bắt đầu bằng `/` và KHÔNG bắt đầu bằng `//`
 * hoặc `/\` để chống open redirect (`https://evil.com`, `//evil.com`, `javascript:...`).
 */
export function sanitizeReturnTo(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!trimmed.startsWith("/")) return null;
	if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return null;
	if (/[\p{Cc}]/u.test(trimmed)) return null;

	let normalized = trimmed;
	if (normalized === "/student") {
		normalized = "/";
	} else if (normalized.startsWith("/student/")) {
		normalized = normalized.slice("/student".length);
		if (normalized.startsWith("//") || normalized.startsWith("/\\")) {
			return null;
		}
	}

	try {
		const parsed = new URL(normalized, "https://student.internal");
		if (parsed.origin !== "https://student.internal") return null;
		const pathWithSearch = `${parsed.pathname}${parsed.search}${parsed.hash}`;
		if (!pathWithSearch.startsWith("/") || pathWithSearch.startsWith("//")) {
			return null;
		}
		return pathWithSearch;
	} catch {
		return null;
	}
}

/** Tách pathname và query params từ một internal `returnTo` đã sanitize. */
export function splitInternalReturnTo(href: string): {
	pathname: string;
	search?: Record<string, string>;
} {
	const parsed = new URL(href, "https://student.internal");
	const entries = Array.from(parsed.searchParams.entries());
	return entries.length > 0
		? { pathname: parsed.pathname, search: Object.fromEntries(entries) }
		: { pathname: parsed.pathname };
}

/**
 * Thứ tự ưu tiên đích thoát (LMS-FB-29):
 * 1. `returnTo` nội bộ hợp lệ (đã sanitize chống open redirect)
 * 2. Đề tự luyện → `/practice/$skill` (hoặc `/practice`)
 * 3. Bài tập thuộc lớp → `/classes/$classId?tab=assignments`
 * 4. Fallback → `/`
 */
export function resolveQuizExitTarget(options: {
	sourceKind: "assignment" | "practice";
	skill?: string | null;
	classId?: string | null;
	returnTo?: unknown;
}): QuizRuntimeExitTarget {
	const safeReturnTo = sanitizeReturnTo(options.returnTo);
	if (safeReturnTo !== null) {
		return { to: "returnTo", href: safeReturnTo };
	}
	if (options.sourceKind === "practice") {
		if (options.skill && isPracticeSkill(options.skill)) {
			return { to: "/practice/$skill", params: { skill: options.skill } };
		}
		return { to: "/practice" };
	}
	const trimmedClassId = options.classId?.trim() ?? "";
	if (trimmedClassId !== "") {
		return {
			to: "/classes/$classId",
			params: { classId: trimmedClassId },
			search: { tab: "assignments" },
		};
	}
	return { to: "/" };
}

/** Nhãn nút thoát: rõ đích khi quay về tab Assignments của lớp. */
export function resolveQuizExitLabel(target: QuizRuntimeExitTarget): string {
	if (target.to === "/classes/$classId") {
		return "Danh sách bài tập";
	}
	if (target.to === "returnTo" && target.href.startsWith("/classes/")) {
		return "Danh sách bài tập";
	}
	if (target.to === "returnTo" && target.href.startsWith("/learn/tests/")) {
		return "Về bộ đề";
	}
	return "Thoát";
}
