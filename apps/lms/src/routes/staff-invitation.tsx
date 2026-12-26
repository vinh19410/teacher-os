import { createFileRoute } from "@tanstack/react-router";
import { LmsAuthShell } from "@/components/auth/auth-shell";
import { StaffInvitationView } from "@/components/staff-invitation/staff-invitation-view";

/**
 * Trang nhận lời mời của chủ trung tâm và giáo viên đứng lớp. Token đã được
 * chuyển khỏi địa chỉ trước khi router chạy, xem `lib/staff-invitation.ts`.
 */
export const Route = createFileRoute("/staff-invitation")({
	head: () => ({
		meta: [
			{ title: "Lời mời vào trung tâm · Cô Mỹ Dạy Tiếng Anh" },
			{ name: "referrer", content: "no-referrer" },
		],
	}),
	component: StaffInvitationRoute,
});

function StaffInvitationRoute() {
	return (
		<LmsAuthShell formLabel="Lời mời vào trung tâm">
			<StaffInvitationView />
		</LmsAuthShell>
	);
}
