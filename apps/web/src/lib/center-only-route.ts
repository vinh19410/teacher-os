import { notFound } from "@tanstack/react-router";
import { PORTAL } from "./portal";

/**
 * Chốt cho trang chỉ có ở khu chủ trung tâm, dùng làm `beforeLoad`. Khu giáo
 * viên dựng từ cùng mã nguồn nên phải tự trả "không tìm thấy".
 */
export function requireCenterPortal(): void {
	if (PORTAL !== "center") throw notFound();
}
