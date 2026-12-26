import type { StaffInvitationRole } from "@teacher-os/api/center-contracts";
import { STAFF_INVITATION_ROUTE } from "@/routes-matcher";

const STORAGE_KEY = "staff-invitation-token";

export const STAFF_INVITATION_ROLE_LABELS: Record<StaffInvitationRole, string> =
	{
		owner: "Chủ trung tâm",
		class_teacher: "Giáo viên đứng lớp",
	};

/** Bản dự phòng khi trình duyệt không cho dùng `sessionStorage`. */
let memoryToken: string | null = null;

function isInvitationPage(): boolean {
	return (
		window.location.pathname.replace(/\/+$/, "") === STAFF_INVITATION_ROUTE
	);
}

/**
 * Chuyển token từ phần `#token=…` của địa chỉ vào bộ nhớ của tab rồi xóa nó
 * khỏi thanh địa chỉ. Gọi trước khi dựng router để không thành phần nào khác
 * kịp đọc hay ghi lại địa chỉ còn token. Trả về `true` khi có token mới.
 */
export function captureStaffInvitationToken(): boolean {
	if (!isInvitationPage() || !window.location.hash) return false;
	const token = new URLSearchParams(window.location.hash.slice(1))
		.get("token")
		?.trim();
	window.history.replaceState(window.history.state, "", STAFF_INVITATION_ROUTE);
	if (!token) return false;
	memoryToken = token;
	try {
		// Xóa trước: nếu không ghi được thì token cũ cũng không còn được dùng lại.
		window.sessionStorage.removeItem(STORAGE_KEY);
		window.sessionStorage.setItem(STORAGE_KEY, token);
	} catch {
		// Vẫn còn bản trong bộ nhớ cho tới khi rời trang.
	}
	return true;
}

export function readStaffInvitationToken(): string | null {
	try {
		return window.sessionStorage.getItem(STORAGE_KEY) ?? memoryToken;
	} catch {
		return memoryToken;
	}
}

/** Có `sent` thì chỉ xóa đúng token đó, không đụng tới link vừa được dán sau. */
export function clearStaffInvitationToken(sent?: string): void {
	if (sent !== undefined && readStaffInvitationToken() !== sent) return;
	memoryToken = null;
	try {
		window.sessionStorage.removeItem(STORAGE_KEY);
	} catch {
		// Không có gì để xóa khi trình duyệt chặn `sessionStorage`.
	}
}

/**
 * Dấu hiệu "đang nhận lời mời" đi qua các trang đăng nhập, đăng ký, đặt lại mật
 * khẩu và xác minh email. Chỉ nhận đúng một địa chỉ cố định, không kèm query hay
 * hash, nên không mở được chuyển hướng tùy ý và không bao giờ mang theo token.
 */
export function staffInvitationReturnUrl(
	returnUrl: unknown,
): typeof STAFF_INVITATION_ROUTE | undefined {
	return returnUrl === STAFF_INVITATION_ROUTE
		? STAFF_INVITATION_ROUTE
		: undefined;
}

/** Gắn dấu hiệu trên vào một địa chỉ của LMS dùng trong email hoặc OAuth. */
export function withStaffInvitationReturn(
	path: string,
	returnUrl: unknown,
): string {
	const url = new URL(path, window.location.origin);
	const target = staffInvitationReturnUrl(returnUrl);
	if (target) url.searchParams.set("returnUrl", target);
	return url.toString();
}
