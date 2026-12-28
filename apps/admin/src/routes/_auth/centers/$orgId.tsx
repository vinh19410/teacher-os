import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import {
	type AdminCenterRow,
	CENTER_ERROR_MESSAGES,
} from "@teacher-os/api/center-contracts";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import { Inbox, LayoutDashboard, MailPlus, Pencil } from "lucide-react";
import { useState } from "react";
import {
	CenterPortalDialog,
	DefaultIntakeDialog,
	InviteStaffDialog,
	RenameCenterDialog,
} from "@/components/centers/center-dialogs";
import {
	CenterChips,
	CenterCounts,
	QuerySection,
} from "@/components/centers/center-ui";
import { InvitationList } from "@/components/centers/invitation-list";
import { MemberList } from "@/components/centers/member-list";
import {
	centerInvitationsQueryOptions,
	centerMembersQueryOptions,
	centersQueryOptions,
} from "@/lib/repos/centers";

export const Route = createFileRoute("/_auth/centers/$orgId")({
	component: AdminCenterDetailRoute,
});

export function AdminCenterDetailRoute() {
	const { orgId } = useParams({ from: "/_auth/centers/$orgId" });
	const query = useQuery(centersQueryOptions());

	return (
		<div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6">
			<Link to="/centers" className={backButtonVariants()}>
				<BackButtonIcon />
				Danh sách trung tâm
			</Link>
			<QuerySection
				query={query}
				loadingText="Đang tải trung tâm…"
				errorText="Không tải được trung tâm."
			>
				{({ centers }) => {
					const center = centers.find((c) => c.orgId === orgId);
					return center ? (
						<CenterDetail
							key={orgId}
							center={center}
							currentIntake={centers.find((c) => c.isDefaultIntake)}
						/>
					) : (
						<Card className="p-6 text-sm">
							{query.error
								? "Chưa xem được trung tâm này vì danh sách chưa tải lại được."
								: CENTER_ERROR_MESSAGES.CENTER_NOT_FOUND}
						</Card>
					);
				}}
			</QuerySection>
		</div>
	);
}

function CenterDetail({
	center,
	currentIntake,
}: {
	center: AdminCenterRow;
	currentIntake: AdminCenterRow | undefined;
}) {
	const [dialog, setDialog] = useState<
		"rename" | "intake" | "portal" | "invite" | null
	>(null);
	const closeDialog = () => setDialog(null);
	const members = useQuery(centerMembersQueryOptions(center.orgId));
	const invitations = useQuery(centerInvitationsQueryOptions(center.orgId));

	return (
		<>
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="flex min-w-0 flex-1 basis-72 flex-col gap-2">
					<h1 className="break-words font-semibold text-xl tracking-tight">
						{center.displayName}
					</h1>
					<div className="flex flex-wrap gap-2">
						<CenterChips center={center} />
					</div>
				</div>
				<div className="flex flex-wrap gap-2">
					<Button variant="outline" onClick={() => setDialog("rename")}>
						<Pencil aria-hidden="true" />
						Đổi tên
					</Button>
					{(center.isDefaultIntake || center.status === "active") && (
						<Button variant="outline" onClick={() => setDialog("intake")}>
							<Inbox aria-hidden="true" />
							{center.isDefaultIntake
								? "Bỏ nơi nhận mặc định"
								: "Đặt làm nơi nhận mặc định"}
						</Button>
					)}
					{(center.portalEnabled || center.status === "active") && (
						<Button variant="outline" onClick={() => setDialog("portal")}>
							<LayoutDashboard aria-hidden="true" />
							{center.portalEnabled
								? "Tắt khu chủ trung tâm"
								: "Bật khu chủ trung tâm"}
						</Button>
					)}
				</div>
			</div>

			<Card className="p-5">
				<CenterCounts center={center} />
			</Card>

			<section aria-labelledby="center-members" className="grid gap-3">
				<h2 id="center-members" className="font-semibold text-base">
					Thành viên
				</h2>
				<QuerySection
					query={members}
					loadingText="Đang tải thành viên…"
					errorText="Không tải được thành viên."
				>
					{(data) => <MemberList center={center} members={data.members} />}
				</QuerySection>
			</section>

			<section aria-labelledby="center-invitations" className="grid gap-3">
				<div className="flex flex-wrap items-start justify-between gap-3">
					<div className="min-w-0 flex-1 basis-72">
						<h2 id="center-invitations" className="font-semibold text-base">
							Lời mời
						</h2>
						<p className="mt-1 text-muted-foreground text-sm">
							Người còn lời mời chưa nhận, kể cả lời mời quá hạn, không tự tạo
							được không gian riêng. Gửi nhầm thì hãy thu hồi.
						</p>
					</div>
					<Button onClick={() => setDialog("invite")}>
						<MailPlus aria-hidden="true" />
						Mời nhân sự
					</Button>
				</div>
				<QuerySection
					query={invitations}
					loadingText="Đang tải lời mời…"
					errorText="Không tải được lời mời."
				>
					{(data) => (
						<InvitationList center={center} invitations={data.invitations} />
					)}
				</QuerySection>
			</section>

			{dialog === "rename" && (
				<RenameCenterDialog center={center} onClose={closeDialog} />
			)}
			{dialog === "intake" && (
				<DefaultIntakeDialog
					center={center}
					currentIntake={currentIntake}
					onClose={closeDialog}
				/>
			)}
			{dialog === "portal" && (
				<CenterPortalDialog center={center} onClose={closeDialog} />
			)}
			{dialog === "invite" && (
				<InviteStaffDialog center={center} onClose={closeDialog} />
			)}
		</>
	);
}
