import { resolvePostAuthRedirectWithNotice } from "@teacher-os/auth/role";
import { markWrongRoleNotice } from "@teacher-os/auth/wrong-role-notice";
import { redirectAssign, redirectReplace } from "@/lib/navigation";
import { staffInvitationReturnUrl } from "@/lib/staff-invitation";

/**
 * Điều hướng sau khi xác thực thành công trên cổng LMS hợp nhất và gắn cờ
 * thông báo sai vai trò nếu `returnUrl` thuộc một cổng hợp lệ khác (#966).
 * Trang nhận lời mời nằm ngoài mọi cổng nên mở được với mọi vai trò.
 */
export function redirectAfterAuth(
	role: string | null | undefined,
	returnUrl: string | null | undefined,
	mode: "assign" | "replace",
): void {
	const invitation = staffInvitationReturnUrl(returnUrl);
	const { target, deniedArea } = invitation
		? { target: invitation, deniedArea: null }
		: resolvePostAuthRedirectWithNotice(role, returnUrl);
	if (deniedArea) {
		markWrongRoleNotice(deniedArea);
	}
	if (mode === "replace") {
		redirectReplace(target);
		return;
	}
	redirectAssign(target);
}
