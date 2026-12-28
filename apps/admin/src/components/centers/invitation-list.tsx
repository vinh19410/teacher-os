import type {
	AdminCenterRow,
	AdminStaffInvitation,
} from "@teacher-os/api/center-contracts";
import { formatFeedbackDateTime } from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import { type ComponentProps, useState } from "react";
import { toast } from "sonner";
import { RevokeInvitationDialog } from "@/components/centers/center-dialogs";
import {
	centerErrorMessage,
	STAFF_ROLE_LABELS,
	StatusChip,
	useCenterMutation,
} from "@/components/centers/center-ui";
import { resendStaffInvitation } from "@/lib/repos/centers";

const STATUS_CHIPS: Record<
	AdminStaffInvitation["status"],
	{ tone: ComponentProps<typeof StatusChip>["tone"]; label: string }
> = {
	pending: { tone: "warn", label: "Chờ nhận" },
	expired: { tone: "danger", label: "Quá hạn" },
	accepted: { tone: "ok", label: "Đã nhận" },
	revoked: { tone: "muted", label: "Đã thu hồi" },
};

function timingText(invitation: AdminStaffInvitation): string {
	switch (invitation.status) {
		case "accepted":
			return `Nhận lúc ${formatFeedbackDateTime(invitation.acceptedAt)}`;
		case "expired":
			return `Hết hạn lúc ${formatFeedbackDateTime(invitation.expiresAt)}`;
		case "pending":
			return `Gửi lúc ${formatFeedbackDateTime(invitation.lastSentAt)} · Hạn ${formatFeedbackDateTime(invitation.expiresAt)}`;
		case "revoked":
			return `Gửi lúc ${formatFeedbackDateTime(invitation.lastSentAt)}`;
	}
}

export function InvitationList({
	center,
	invitations,
}: {
	center: AdminCenterRow;
	invitations: AdminStaffInvitation[];
}) {
	const [revoking, setRevoking] = useState<AdminStaffInvitation | null>(null);
	const resend = useCenterMutation((invitationId: string) =>
		resendStaffInvitation(center.orgId, invitationId),
	);

	const onResend = (invitation: AdminStaffInvitation) =>
		resend.mutate(invitation.id, {
			onSuccess: () => {
				toast.success(
					`Đã gửi lại lời mời tới ${invitation.email}. Link cũ không còn dùng được.`,
				);
			},
			onError: (error) => {
				toast.error(centerErrorMessage(error, "Không gửi lại được lời mời."));
			},
		});

	if (invitations.length === 0) {
		return (
			<Card className="p-6 text-muted-foreground text-sm">
				Chưa có lời mời nào.
			</Card>
		);
	}

	return (
		<Card className="p-0">
			<ul className="divide-y">
				{invitations.map((invitation) => {
					const chip = STATUS_CHIPS[invitation.status];
					const open =
						invitation.status === "pending" || invitation.status === "expired";
					return (
						<li
							key={invitation.id}
							data-testid="center-invitation"
							className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
						>
							<div className="min-w-0 flex-1 basis-56">
								<p className="break-all font-medium text-sm">
									{invitation.email}
								</p>
								<p className="mt-1 text-muted-foreground text-xs">
									{STAFF_ROLE_LABELS[invitation.role]} ·{" "}
									{timingText(invitation)}
								</p>
							</div>
							<StatusChip tone={chip.tone}>{chip.label}</StatusChip>
							{open && (
								<div className="flex flex-wrap gap-2">
									<Button
										variant="outline"
										size="sm"
										disabled={resend.isPending}
										aria-label={`Gửi lại lời mời tới ${invitation.email}`}
										onClick={() => onResend(invitation)}
									>
										{resend.isPending && resend.variables === invitation.id
											? "Đang gửi…"
											: "Gửi lại"}
									</Button>
									<Button
										variant="outline"
										size="sm"
										className="text-destructive hover:text-destructive"
										aria-label={`Thu hồi lời mời gửi tới ${invitation.email}`}
										onClick={() => setRevoking(invitation)}
									>
										Thu hồi
									</Button>
								</div>
							)}
						</li>
					);
				})}
			</ul>
			{revoking && (
				<RevokeInvitationDialog
					center={center}
					invitation={revoking}
					onClose={() => setRevoking(null)}
				/>
			)}
		</Card>
	);
}
