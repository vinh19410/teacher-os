import { CENTER_PORTAL_PATH, TEACHER_PORTAL_PATH } from "@teacher-os/auth/role";

/**
 * Hai bản build của cùng app này: `teacher` ở `/teacher` và `center` (khu chủ
 * trung tâm) ở `/admin`. Mọi nơi cần base path đều lấy từ file này, kể cả
 * `vite.config.ts`.
 */
export type Portal = "teacher" | "center";

export const PORTAL_BASE_PATHS: Record<Portal, string> = {
	teacher: TEACHER_PORTAL_PATH,
	center: CENTER_PORTAL_PATH,
};

/** `VITE_PORTAL` trống nghĩa là app giáo viên; giá trị lạ phải làm hỏng build. */
export function parsePortal(value: string | undefined): Portal {
	if (!value) return "teacher";
	if (value === "teacher" || value === "center") return value;
	throw new Error(`Invalid VITE_PORTAL "${value}"`);
}

/** Khu của bản build đang chạy. `vite.config.ts` luôn ghi sẵn giá trị này. */
export const PORTAL: Portal = parsePortal(import.meta.env?.VITE_PORTAL);

export const PORTAL_BASE_PATH = PORTAL_BASE_PATHS[PORTAL];

/** Tiêu đề tab của khu chủ trung tâm khi chưa biết tên trung tâm. */
export const CENTER_PORTAL_TITLE = "Khu chủ trung tâm";

/** Các trang chỉ có ở khu chủ trung tâm; khu giáo viên không có trang tương ứng. */
const CENTER_PORTAL_PATHS = ["/people", "/feedback"] as const;

export function isCenterPortalPath(subPath: string): boolean {
	return CENTER_PORTAL_PATHS.some(
		(path) => subPath === path || subPath.startsWith(`${path}/`),
	);
}

/** Tách base path khỏi `pathname`; `null` khi nó không thuộc hai khu này. */
export function splitPortalPath(
	pathname: string,
): { portal: Portal; subPath: string } | null {
	for (const portal of ["teacher", "center"] as const) {
		const base = PORTAL_BASE_PATHS[portal];
		if (pathname === base) return { portal, subPath: "/" };
		if (pathname.startsWith(`${base}/`)) {
			return { portal, subPath: pathname.slice(base.length) };
		}
	}
	return null;
}
