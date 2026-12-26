import { ROLE_HOME_PATH, resolvePostAuthRedirect } from "@teacher-os/auth/role";

export const DEFAULT_RETURN_URL = ROLE_HOME_PATH.student;

const STUDENT_BASE_RE = /^\/student(?:\/|\?|#|$)/;

/**
 * Chuẩn hóa `returnUrl` cho cổng học viên: chỉ chấp nhận đường dẫn an toàn
 * thuộc namespace `/student` (chống open redirect, scheme, `//`, `/\`, ký tự
 * điều khiển, path traversal); mặc định rơi về `/student`.
 */
export function validateReturnUrl(raw: string | undefined | null): string {
	return resolvePostAuthRedirect("student", raw);
}

/**
 * Đảm bảo href nội bộ của TanStack Router (vốn đã bị strip `basepath: "/student"`)
 * luôn mang tiền tố `/student` trước khi truyền vào `/login?returnUrl=...`.
 */
export function toStudentReturnUrl(href: string): string {
	if (
		!href?.startsWith("/") ||
		href.startsWith("//") ||
		href.startsWith("/\\")
	) {
		return DEFAULT_RETURN_URL;
	}
	if (STUDENT_BASE_RE.test(href)) {
		return validateReturnUrl(href);
	}
	if (href === "/") {
		return DEFAULT_RETURN_URL;
	}
	if (href.startsWith("/?") || href.startsWith("/#")) {
		return validateReturnUrl(`${DEFAULT_RETURN_URL}${href.slice(1)}`);
	}
	return validateReturnUrl(`${DEFAULT_RETURN_URL}${href}`);
}

export interface StudentInternalNavigation {
	to: string;
	search?: Record<string, string>;
	hash?: string;
}

/**
 * Chuyển `returnUrl` thành đích điều hướng nội bộ an toàn cho TanStack Router
 * (đã strip tiền tố `/student` vì `basepath: "/student"`). Luôn đi qua
 * `validateReturnUrl` trước để chặn open-redirect, traversal và cross-role;
 * khi `disallowOnboarding: true`, chặn tự điều hướng lặp về `/onboarding`.
 */
export function resolveStudentInternalNavigation(
	raw: string | undefined | null,
	options?: { disallowOnboarding?: boolean },
): StudentInternalNavigation {
	const safe = validateReturnUrl(raw);
	const stripped = safe.replace(/^\/student(?=\/|\?|#|$)/, "");
	if (stripped.startsWith("//") || stripped.startsWith("/\\")) {
		return { to: "/" };
	}
	const parsed = new URL(stripped || "/", "https://student.invalid");
	if (parsed.origin !== "https://student.invalid") {
		return { to: "/" };
	}
	const pathname = parsed.pathname || "/";
	const normalizedLower = pathname.toLowerCase();
	if (
		options?.disallowOnboarding &&
		(normalizedLower === "/onboarding" ||
			normalizedLower.startsWith("/onboarding/"))
	) {
		return { to: "/" };
	}
	const searchEntries = Array.from(parsed.searchParams.entries());
	const search =
		searchEntries.length > 0 ? Object.fromEntries(searchEntries) : undefined;
	const hash = parsed.hash ? parsed.hash.slice(1) : undefined;
	return { to: pathname, search, hash };
}
