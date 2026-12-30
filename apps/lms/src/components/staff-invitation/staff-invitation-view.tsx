import {
	STAFF_INVITATION_ERROR_CODES,
	STAFF_INVITATION_PATH,
	type StaffInvitationLookupResponse,
} from "@teacher-os/api/center-contracts";
import { resolvePostAuthRedirect } from "@teacher-os/auth/role";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { type ReactNode, useCallback, useLayoutEffect, useRef } from "react";
import { NoticeInfo, NoticeOk } from "@/components/auth/notices";
import { SignOutButton } from "@/components/staff-invitation/sign-out-button";
import {
	type StaffInvitationStage,
	useStaffInvitation,
} from "@/components/staff-invitation/use-staff-invitation";
import { VerifyEmailStep } from "@/components/staff-invitation/verify-email-step";
import { authClient } from "@/lib/auth-client";
import { redirectAssign } from "@/lib/navigation";
import { STAFF_INVITATION_ROLE_LABELS } from "@/lib/staff-invitation";
import type { StaffInvitationRequestError } from "@/lib/staff-invitation-api";

const CODES = STAFF_INVITATION_ERROR_CODES;

const expiryFormatter = new Intl.DateTimeFormat("vi-VN", {
	dateStyle: "short",
	timeStyle: "short",
	timeZone: "Asia/Ho_Chi_Minh",
});

const NEXT_SIGN_IN_HINT =
	"Lần đăng nhập sau, hãy dùng Google với đúng email này, hoặc bấm «Quên mật khẩu» ở trang đăng nhập để đặt mật khẩu mới.";

function headingOf(stage: StaffInvitationStage): string {
	switch (stage.kind) {
		case "loading":
			return "Đang kiểm tra lời mời…";
		case "missing":
			return "Mở lại link trong email lời mời";
		case "failed":
			return "Chưa mở được lời mời";
		case "accepted":
			return `Bạn đã vào ${stage.result.centerName}`;
		case "found":
			return `Lời mời vào ${stage.invitation.centerName}`;
	}
}

function DetailRow({ label, value }: { label: string; value: ReactNode }) {
	return (
		<div className="grid gap-0.5 px-4 py-2.5">
			<dt className="text-muted-foreground text-xs">{label}</dt>
			<dd className="break-words font-medium">{value}</dd>
		</div>
	);
}

function InvitationDetails({
	invitation,
	account,
}: {
	invitation: StaffInvitationLookupResponse;
	account: { name: string; email: string } | null;
}) {
	return (
		<dl className="divide-y rounded-xl border bg-card text-card-foreground text-sm shadow-sm">
			<DetailRow label="Trung tâm" value={invitation.centerName} />
			<DetailRow
				label="Vai trò"
				value={STAFF_INVITATION_ROLE_LABELS[invitation.role]}
			/>
			<DetailRow label="Gửi tới email" value={invitation.emailHint} />
			<DetailRow
				label="Hạn nhận"
				value={expiryFormatter.format(new Date(invitation.expiresAt))}
			/>
			{account && (
				<DetailRow
					label="Đang đăng nhập bằng"
					value={
						<>
							{account.name}
							<span className="block break-all font-normal text-muted-foreground">
								{account.email}
							</span>
						</>
					}
				/>
			)}
		</dl>
	);
}

function HomeButton() {
	return (
		<Button
			variant="outline"
			className="w-full"
			onClick={() => redirectAssign("/")}
		>
			Về trang chính
		</Button>
	);
}

interface RecheckButtonProps {
	checking: boolean;
	waitSeconds: number;
	/** Nhận nút vừa bấm để trả tiêu điểm về đúng chỗ. */
	onRecheck: (pressed: HTMLButtonElement) => Promise<unknown>;
}

function RecheckButton({
	checking,
	waitSeconds,
	onRecheck,
	variant,
	children,
}: RecheckButtonProps & {
	variant?: "outline";
	children: string;
}) {
	return (
		<Button
			variant={variant}
			className="w-full"
			disabled={checking || waitSeconds > 0}
			onClick={(event) => void onRecheck(event.currentTarget)}
		>
			{checking
				? "Đang kiểm tra…"
				: waitSeconds > 0
					? `Thử lại sau ${waitSeconds} giây`
					: children}
		</Button>
	);
}

/** Máy chủ thấy phiên đăng nhập nhưng trang này chưa đọc được tài khoản. */
function ReloadAccountButton(props: RecheckButtonProps) {
	return (
		<RecheckButton variant="outline" {...props}>
			Tải lại tài khoản đang đăng nhập
		</RecheckButton>
	);
}

function FailedStep({
	error,
	...recheckProps
}: RecheckButtonProps & { error: StaffInvitationRequestError }) {
	// Link hỏng, hết hạn, đã dùng hay bị thu hồi thì thử lại cũng vậy.
	const canRetry =
		error.code === null ||
		error.code === CODES.RATE_LIMITED ||
		error.code === CODES.CENTER_INACTIVE;
	return (
		<>
			<p role="alert" className="text-center text-sm">
				{error.message}
			</p>
			{error.code === CODES.USED && (
				<NoticeInfo>
					Nếu chính bạn vừa nhận, tài khoản đã ở trong trung tâm.{" "}
					{NEXT_SIGN_IN_HINT}
				</NoticeInfo>
			)}
			<div className="grid gap-2">
				{canRetry && <RecheckButton {...recheckProps}>Thử lại</RecheckButton>}
				<HomeButton />
			</div>
		</>
	);
}

function MissingStep({ signedInEmail }: { signedInEmail: string | null }) {
	return (
		<>
			<div className="grid gap-2 text-sm">
				<p>
					Tab này không có mã của lời mời. Để an toàn, mã chỉ được giữ trong tab
					đã mở link. Bạn làm một trong hai cách:
				</p>
				<ul className="list-disc space-y-1 pl-5">
					<li>Quay lại tab đang mở lời mời.</li>
					<li>Mở email lời mời gần nhất rồi bấm lại link trong đó.</li>
				</ul>
				{signedInEmail && (
					<p className="text-muted-foreground">
						Bạn đang đăng nhập bằng{" "}
						<span className="break-all font-medium text-foreground">
							{signedInEmail}
						</span>
						. Nếu bạn đã nhận lời mời rồi, hãy bấm «Về trang chính».
					</p>
				)}
			</div>
			<HomeButton />
		</>
	);
}

export function StaffInvitationView() {
	const { data: session, isPending, refetch } = authClient.useSession();
	const user = session?.user ?? null;
	const refreshSession = useCallback(async () => {
		try {
			await refetch();
		} catch {
			// Máy chủ vẫn tự xét phiên ở mọi lượt gọi; đây chỉ là phần hiển thị.
		}
	}, [refetch]);
	const {
		stage,
		acceptError,
		accepting,
		checking,
		waitSeconds,
		recheck,
		accept,
	} = useStaffInvitation(refreshSession);

	const headingRef = useRef<HTMLHeadingElement>(null);
	const heading = headingOf(stage);
	/** Nút đang chờ kết quả; `null` khi trang tự kiểm tra lại. */
	const pressedRef = useRef<HTMLButtonElement | null>(null);
	const busy = checking || accepting;
	// Nút vừa bấm bị khóa trong lúc chờ và biến mất khi đổi bước. Cả hai đều làm
	// mất tiêu điểm, nên trả nó về nút đó hoặc đưa lên tiêu đề của bước mới. Phải chạy
	// ngay khi vẽ: effect thường chạy trễ, nút bấm vào đúng lúc đó sẽ bị quên mất.
	useLayoutEffect(() => {
		const pressed = pressedRef.current;
		if (!pressed || (busy && pressed.isConnected)) return;
		pressedRef.current = null;
		const focused = document.activeElement;
		if (focused !== document.body && focused !== pressed) return;
		const target =
			pressed.isConnected && !pressed.disabled ? pressed : headingRef.current;
		target?.focus();
	});
	const recheckProps = {
		checking,
		waitSeconds,
		onRecheck: (pressed: HTMLButtonElement) => {
			pressedRef.current = pressed;
			return recheck();
		},
	};

	const invitation = stage.kind === "found" ? stage.invitation : null;
	const loginSearch = `returnUrl=${encodeURIComponent(STAFF_INVITATION_PATH)}`;

	return (
		<>
			<h1
				ref={headingRef}
				tabIndex={-1}
				className="text-balance break-words text-center font-bold text-2xl outline-none"
			>
				{heading}
			</h1>

			{stage.kind === "loading" && (
				<p role="status" className="text-center text-muted-foreground text-sm">
					Vui lòng đợi trong giây lát.
				</p>
			)}

			{stage.kind === "missing" && (
				<MissingStep signedInEmail={user?.email ?? null} />
			)}

			{stage.kind === "failed" && (
				<FailedStep error={stage.error} {...recheckProps} />
			)}

			{stage.kind === "accepted" && (
				<>
					<NoticeOk title="Đã nhận lời mời">
						Vai trò của bạn: {STAFF_INVITATION_ROLE_LABELS[stage.result.role]}.
					</NoticeOk>
					<NoticeInfo>
						Mọi cách đăng nhập cũ của tài khoản này đã bị gỡ.{" "}
						{NEXT_SIGN_IN_HINT}
					</NoticeInfo>
					<Button
						className="w-full"
						onClick={() =>
							redirectAssign(
								resolvePostAuthRedirect("teacher", stage.result.redirectTo),
							)
						}
					>
						Vào trung tâm
					</Button>
				</>
			)}

			{invitation && (
				<>
					<InvitationDetails invitation={invitation} account={user} />

					{/* Luôn có mặt để trình đọc màn hình báo được lần tự kiểm tra lại. */}
					<p role="status" className="text-sm">
						{invitation.reason?.message ??
							"Mọi thứ đã sẵn sàng để bạn nhận lời mời."}
					</p>
					{acceptError && acceptError !== invitation.reason?.message && (
						<p role="alert" className="text-destructive text-sm">
							{acceptError}
						</p>
					)}

					{invitation.state === "sign_in_required" && (
						<div className="grid gap-2">
							<Button
								className="w-full"
								onClick={() => redirectAssign(`/login?${loginSearch}`)}
							>
								Đăng nhập
							</Button>
							<Button
								variant="outline"
								className="w-full"
								onClick={() =>
									redirectAssign(`/login?tab=signup&${loginSearch}`)
								}
							>
								Tạo tài khoản
							</Button>
						</div>
					)}

					{invitation.state === "wrong_account" && (
						<SignOutButton
							label="Đăng xuất để dùng email khác"
							target={`/login?${loginSearch}`}
						/>
					)}

					{invitation.state === "email_unverified" &&
						(user ? (
							<VerifyEmailStep email={user.email} {...recheckProps} />
						) : (
							(checking || !isPending) && (
								<ReloadAccountButton {...recheckProps} />
							)
						))}

					{invitation.state === "blocked" && (
						<div className="grid gap-2">
							<RecheckButton variant="outline" {...recheckProps}>
								Kiểm tra lại
							</RecheckButton>
							<HomeButton />
						</div>
					)}

					{invitation.state === "ready" && (
						<>
							<NoticeInfo>
								Khi bạn nhận, mọi cách đăng nhập cũ của tài khoản này bị gỡ: mật
								khẩu, liên kết Google và các thiết bị khác đang đăng nhập.{" "}
								{NEXT_SIGN_IN_HINT}
							</NoticeInfo>
							{user ? (
								<Button
									className="w-full"
									disabled={busy || waitSeconds > 0}
									onClick={(event) => {
										pressedRef.current = event.currentTarget;
										void accept();
									}}
								>
									{accepting
										? "Đang nhận lời mời…"
										: waitSeconds > 0
											? `Thử lại sau ${waitSeconds} giây`
											: "Nhận lời mời"}
								</Button>
							) : (
								(checking || !isPending) && (
									<ReloadAccountButton {...recheckProps} />
								)
							)}
						</>
					)}
				</>
			)}
		</>
	);
}
