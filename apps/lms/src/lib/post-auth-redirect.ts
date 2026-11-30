import { resolvePostAuthRedirectWithNotice } from "@teacher-os/auth/role";
import { markWrongRoleNotice } from "@teacher-os/auth/wrong-role-notice";
import { redirectAssign, redirectReplace } from "@/lib/navigation";

/**
 * Điều hướng sau khi xác thực thành công trên cổng LMS hợp nhất và gắn cờ
 * thông báo sai vai trò nếu `returnUrl` thuộc một cổng hợp lệ khác (#966).
 */
export function redirectAfterAuth(
	role: string | null | undefined,
	returnUrl: string | null | undefined,
	mode: "assign" | "replace",
): void {
	const { target, deniedArea } = resolvePostAuthRedirectWithNotice(
		role,
		returnUrl,
	);
	if (deniedArea) {
		markWrongRoleNotice(deniedArea);
	}
	if (mode === "replace") {
		redirectReplace(target);
		return;
	}
	redirectAssign(target);
}
