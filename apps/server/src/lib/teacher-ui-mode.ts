import type { TeacherUiMode } from "@teacher-os/api/contracts";

/**
 * Chế độ giao diện của người đang xem. Giáo viên đứng lớp chưa từng có giao
 * diện cũ và không có quyền với phần lớn mục trong đó, nên luôn là `simple`.
 * Các vai trò khác theo công tắc; chưa có dòng hoặc giá trị lạ là `classic`.
 */
export function resolveTeacherUiMode(
	role: string,
	storedMode: string | null | undefined,
): TeacherUiMode {
	if (role === "class_teacher") return "simple";
	return storedMode === "simple" ? "simple" : "classic";
}
