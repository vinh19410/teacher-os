import type { TeacherUiMode } from "@teacher-os/api/contracts";
import { useData } from "@/lib/data-store";

/**
 * Nguồn duy nhất cho mọi điểm rẽ nhánh theo chế độ giao diện giáo viên. Giá
 * trị không đổi trong suốt một lần tải trang; chỉ dùng được trong DataProvider.
 */
export function useTeacherUiMode(): TeacherUiMode {
	return useData().uiMode;
}
