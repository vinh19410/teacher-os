/**
 * Cờ phiên (sessionStorage) khi guard cổng đẩy người dùng về đúng vai trò.
 * Redirect vẫn giữ cookie và không gọi signOut; cờ này để cổng đích hiện
 * thông báo thay vì đổi URL im lặng (#891).
 */
export const WRONG_ROLE_NOTICE_STORAGE_KEY = "teacher-os:wrong-role-notice";

export function markWrongRoleNotice(): void {
	try {
		sessionStorage.setItem(WRONG_ROLE_NOTICE_STORAGE_KEY, "1");
	} catch {
		// Private mode / non-browser: redirect vẫn đúng, chỉ thiếu banner.
	}
}

export function peekWrongRoleNotice(storageKey: string): boolean {
	try {
		return sessionStorage.getItem(storageKey) === "1";
	} catch {
		return false;
	}
}

export function clearWrongRoleNotice(storageKey: string): void {
	try {
		sessionStorage.removeItem(storageKey);
	} catch {
		// ignore
	}
}
