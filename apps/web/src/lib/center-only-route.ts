import { notFound } from "@tanstack/react-router";
import { PORTAL } from "./portal";

/** Các trang chỉ có ở khu chủ trung tâm; khu giáo viên không có trang tương ứng. */
const CENTER_PORTAL_PATHS = ["/people", "/feedback"] as const;

export function isCenterPortalPath(subPath: string): boolean {
	return CENTER_PORTAL_PATHS.some(
		(path) => subPath === path || subPath.startsWith(`${path}/`),
	);
}

/**
 * Chốt cho trang chỉ có ở khu chủ trung tâm, dùng làm `beforeLoad`. Khu giáo
 * viên dựng từ cùng mã nguồn nên phải tự trả "không tìm thấy".
 */
export function requireCenterPortal(): void {
	if (PORTAL !== "center") throw notFound();
}
