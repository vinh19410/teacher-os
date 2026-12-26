import { STAFF_INVITATION_PATH } from "@teacher-os/api/center-contracts";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { useEffect, useState } from "react";
import type { StaffInvitationStage } from "@/components/staff-invitation/use-staff-invitation";
import { authClient } from "@/lib/auth-client";
import { withStaffInvitationReturn } from "@/lib/staff-invitation";

const RESEND_COOLDOWN_SECONDS = 60;

/**
 * Bước xác minh email. Liên kết xác minh thường mở ở tab khác, nên hướng dẫn
 * người dùng quay lại tab này: chỉ nó giữ token của lời mời.
 */
export function VerifyEmailStep({
	email,
	waitSeconds,
	checking,
	onRecheck,
}: {
	email: string;
	waitSeconds: number;
	checking: boolean;
	/** Nhận nút vừa bấm để trả tiêu điểm về đúng chỗ. */
	onRecheck: (
		pressed: HTMLButtonElement,
	) => Promise<StaffInvitationStage | null>;
}) {
	const [sending, setSending] = useState(false);
	const [cooldown, setCooldown] = useState(0);
	const [notice, setNotice] = useState<{
		tone: "ok" | "error";
		text: string;
	} | null>(null);

	useEffect(() => {
		if (cooldown <= 0) return;
		const timer = setTimeout(() => setCooldown((n) => n - 1), 1000);
		return () => clearTimeout(timer);
	}, [cooldown]);

	const recheck = async (pressed: HTMLButtonElement) => {
		setNotice(null);
		const next = await onRecheck(pressed);
		if (
			next?.kind === "found" &&
			next.invitation.state === "email_unverified"
		) {
			setNotice({
				tone: "error",
				text: "Email vẫn chưa được xác minh. Hãy bấm liên kết trong email xác minh trước.",
			});
		}
	};

	const send = async (pressed: HTMLButtonElement) => {
		setSending(true);
		setNotice(null);
		try {
			const { error } = await authClient.sendVerificationEmail({
				email,
				callbackURL: withStaffInvitationReturn(
					"/verify-email?verified=ok",
					STAFF_INVITATION_PATH,
				),
			});
			if (!error) {
				setCooldown(RESEND_COOLDOWN_SECONDS);
				setNotice({
					tone: "ok",
					text: `Đã gửi email xác minh tới ${email}.`,
				});
			} else if (error.code === "EMAIL_ALREADY_VERIFIED") {
				await onRecheck(pressed);
			} else {
				setNotice({
					tone: "error",
					text: "Không gửi được email xác minh. Vui lòng thử lại sau ít phút.",
				});
			}
		} catch {
			setNotice({
				tone: "error",
				text: "Không gửi được email xác minh. Vui lòng thử lại sau ít phút.",
			});
		} finally {
			setSending(false);
		}
	};

	return (
		<div className="grid gap-4">
			<ol className="list-decimal space-y-1 pl-5 text-sm">
				<li>Mở email xác minh rồi bấm liên kết trong đó.</li>
				<li>Quay lại tab này để nhận lời mời. Đừng đóng tab.</li>
			</ol>
			{notice && (
				<p
					role={notice.tone === "ok" ? "status" : "alert"}
					className={
						notice.tone === "ok"
							? "break-words rounded-md bg-success-soft px-3 py-2 text-sm"
							: "text-destructive text-sm"
					}
				>
					{notice.text}
				</p>
			)}
			<div className="grid gap-2">
				<Button
					className="w-full"
					disabled={checking || waitSeconds > 0}
					onClick={(event) => void recheck(event.currentTarget)}
				>
					{checking
						? "Đang kiểm tra…"
						: waitSeconds > 0
							? `Thử lại sau ${waitSeconds} giây`
							: "Tôi đã xác minh"}
				</Button>
				<Button
					variant="outline"
					className="w-full"
					disabled={sending || cooldown > 0}
					onClick={(event) => void send(event.currentTarget)}
				>
					{sending
						? "Đang gửi…"
						: cooldown > 0
							? `Gửi lại sau ${cooldown} giây`
							: "Gửi lại email xác minh"}
				</Button>
			</div>
		</div>
	);
}
