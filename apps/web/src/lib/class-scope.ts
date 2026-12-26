import { useNavigate } from "@tanstack/react-router";
import { canManageContentBank, isClassScopedRole } from "@teacher-os/auth/role";
import { useEffect } from "react";
import { toast } from "sonner";
import { useViewerRole } from "./viewer-role";

export const CLASS_SCOPE_FORBIDDEN_TOAST =
	"Trang này chỉ dành cho chủ trung tâm. Bạn vẫn dùng được mọi việc của lớp mình.";
export const CLASS_SCOPE_FORBIDDEN_TOAST_ID = "class-scope-forbidden";

/**
 * Trang cấp trung tâm: máy chủ trả 403 cho giáo viên đứng lớp ở mọi API của
 * trang. `/tuition` và `/debts` có chốt chặn tài chính riêng
 * (`useFinanceRouteGuard`), áp dụng cho nhiều vai trò hơn.
 */
const CENTER_ONLY_PATHS = [
	"/assignments/tests/import",
	"/courses",
	"/leads",
	"/notifications",
	"/placement-test",
	"/syllabus",
] as const;

export function isCenterOnlyPath(pathname: string): boolean {
	return CENTER_ONLY_PATHS.some(
		(path) => pathname === path || pathname.startsWith(`${path}/`),
	);
}

/** Người đang xem là giáo viên đứng lớp, chỉ làm việc trên lớp được phân công. */
export function useIsClassScoped(): boolean {
	return isClassScopedRole(useViewerRole());
}

/** Được đưa nội dung riêng của giáo viên đứng lớp vào kho chung. */
export function useCanShareToBank(): boolean {
	return canManageContentBank(useViewerRole());
}

/**
 * Trả `true` khi giáo viên đứng lớp mở một trang cấp trung tâm, kèm điều hướng
 * về Hôm nay và một thông báo. Nơi gọi phải dừng render ngay, nếu không component
 * con vẫn kịp gửi request mà máy chủ sẽ từ chối.
 */
export function useClassScopeRedirect(centerOnly: boolean): boolean {
	const navigate = useNavigate();
	const refused = useIsClassScoped() && centerOnly;

	useEffect(() => {
		if (!refused) return;
		toast.error(CLASS_SCOPE_FORBIDDEN_TOAST, {
			id: CLASS_SCOPE_FORBIDDEN_TOAST_ID,
		});
		void navigate({ to: "/dashboard", replace: true });
	}, [refused, navigate]);

	return refused;
}
