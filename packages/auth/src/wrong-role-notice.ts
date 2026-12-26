import type { AppRole } from "./role";

/**
 * Cờ phiên (sessionStorage) khi guard cổng đẩy người dùng về đúng vai trò.
 * Redirect vẫn giữ cookie và không gọi signOut; cờ này để cổng đích hiện
 * thông báo thay vì đổi URL im lặng (#891, #966).
 */
export const WRONG_ROLE_NOTICE_STORAGE_KEY = "teacher-os:wrong-role-notice";

export function markWrongRoleNotice(deniedArea?: AppRole): void {
	try {
		sessionStorage.setItem(WRONG_ROLE_NOTICE_STORAGE_KEY, deniedArea ?? "1");
	} catch {
		// Private mode / non-browser: redirect vẫn đúng, chỉ thiếu banner.
	}
}
