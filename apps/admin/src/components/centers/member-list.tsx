import type {
	AdminCenterMember,
	AdminCenterRow,
} from "@teacher-os/api/center-contracts";
import { formatFeedbackDateTime } from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import { useState } from "react";
import { toast } from "sonner";
import { SuspendMemberDialog } from "@/components/centers/center-dialogs";
import {
	centerErrorMessage,
	memberRoleLabel,
	StatusChip,
	useCenterMutation,
} from "@/components/centers/center-ui";
import { restoreMember } from "@/lib/repos/centers";

export function MemberList({
	center,
	members,
}: {
	center: AdminCenterRow;
	members: AdminCenterMember[];
}) {
	const [suspending, setSuspending] = useState<AdminCenterMember | null>(null);
	const restore = useCenterMutation((suspensionId: string) =>
		restoreMember(center.orgId, suspensionId),
	);

	const onRestore = (member: AdminCenterMember, suspensionId: string) =>
		restore.mutate(suspensionId, {
			onSuccess: () => {
				toast.success(
					`Đã khôi phục ${member.name}. Phiên đăng nhập cũ vẫn bị hủy nên người này có thể phải đăng nhập lại.`,
				);
			},
			onError: (error) => {
				toast.error(
					centerErrorMessage(error, "Không khôi phục được thành viên."),
				);
			},
		});

	if (members.length === 0) {
		return (
			<Card className="p-6 text-muted-foreground text-sm">
				Chưa có ai trong trung tâm. Hãy mời chủ trung tâm trước.
			</Card>
		);
	}

	return (
		<Card className="p-0">
			<ul className="divide-y">
				{members.map((member) => {
					const { suspension } = member;
					return (
						<li
							key={member.membershipId}
							data-testid="center-member"
							className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
						>
							<div className="min-w-0 flex-1 basis-56">
								<p className="break-words font-medium text-sm">{member.name}</p>
								<p className="break-all text-muted-foreground text-xs">
									{member.email}
								</p>
								<p className="mt-1 text-muted-foreground text-xs">
									{memberRoleLabel(member.role)} · Vào ngày{" "}
									{formatFeedbackDateTime(member.joinedAt)}
								</p>
								{suspension && (
									<p className="mt-1 break-words text-xs">
										Ngưng lúc {formatFeedbackDateTime(suspension.suspendedAt)}.
										Lý do: {suspension.reason}
									</p>
								)}
							</div>
							{suspension && (
								<StatusChip tone="danger">Đang bị ngưng</StatusChip>
							)}
							{suspension ? (
								<Button
									variant="outline"
									size="sm"
									disabled={restore.isPending}
									aria-label={`Khôi phục ${member.name}`}
									onClick={() => onRestore(member, suspension.id)}
								>
									{restore.isPending && restore.variables === suspension.id
										? "Đang khôi phục…"
										: "Khôi phục"}
								</Button>
							) : (
								<Button
									variant="outline"
									size="sm"
									className="text-destructive hover:text-destructive"
									aria-label={`Ngưng ${member.name}`}
									onClick={() => setSuspending(member)}
								>
									Ngưng
								</Button>
							)}
						</li>
					);
				})}
			</ul>
			{suspending && (
				<SuspendMemberDialog
					center={center}
					member={suspending}
					onClose={() => setSuspending(null)}
				/>
			)}
		</Card>
	);
}
