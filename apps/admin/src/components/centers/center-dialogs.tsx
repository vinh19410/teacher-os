import { useQueryClient } from "@tanstack/react-query";
import {
	type AdminCenterCreateInput,
	type AdminCenterMember,
	type AdminCenterRow,
	type AdminMemberSuspendInput,
	type AdminStaffInvitation,
	adminCenterCreateSchema,
	adminCenterResponseSchema,
	adminMemberSuspendSchema,
	CENTER_ERROR_CODES,
	CENTER_ERROR_MESSAGES,
	STAFF_INVITATION_ROLES,
	STAFF_INVITATION_TTL_DAYS,
	staffInvitationCreateSchema,
} from "@teacher-os/api/center-contracts";
import { ConfirmActionDialog } from "@teacher-os/ui/components/feedback/feedback-ui-utils";
import {
	Field,
	Input,
	Select,
	Textarea,
} from "@teacher-os/ui/components/web-kit/field";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
	centerErrorMessage,
	DialogAlert,
	memberRoleLabel,
	STAFF_ROLE_LABELS,
	useCenterMutation,
} from "@/components/centers/center-ui";
import { HttpError } from "@/lib/query-client";
import {
	centersQueryOptions,
	createCenter,
	inviteStaff,
	revokeStaffInvitation,
	suspendMember,
	updateCenter,
} from "@/lib/repos/centers";

/** Mỗi hộp thoại chỉ được dựng khi đang mở, nên luôn bắt đầu từ trạng thái sạch. */
interface DialogProps {
	onClose: () => void;
}

/** Đưa tiêu điểm vào ô nhập đầu tiên sau khi hộp thoại đã nhận tiêu điểm. */
function useInitialFocus<T extends HTMLElement>() {
	const ref = useRef<T>(null);
	useEffect(() => {
		ref.current?.focus();
	}, []);
	return ref;
}

const INTAKE_EFFECT =
	"Đăng ký từ website và học viên lạ sẽ vào trung tâm giữ vai trò này.";
const INTAKE_LEAD_NOTE =
	"Việc nhận đăng ký từ website có công tắc riêng do bộ phận kỹ thuật cài đặt. Khi công tắc này tắt, website không nhận đăng ký, dù đã chọn nơi nhận mặc định.";

function currentIntakeNote(current: AdminCenterRow | undefined): string {
	return current
		? `Nơi nhận hiện tại là «${current.displayName}» và sẽ thôi giữ vai trò này.`
		: "Hiện chưa trung tâm nào là nơi nhận mặc định.";
}

/** Hai tên người đọc coi là một: khác hoa thường hay khoảng trắng cũng vậy. */
function centerNameKey(name: string): string {
	return name
		.normalize("NFC")
		.trim()
		.replace(/\s+/g, " ")
		.toLocaleLowerCase("vi");
}

/** Chưa gửi yêu cầu tạo vì đã có trung tâm trùng tên. */
class SameNameError extends Error {
	readonly existingName: string;
	constructor(existingName: string) {
		super("A center with this name exists");
		this.name = "SameNameError";
		this.existingName = existingName;
	}
}

/** Chưa gửi yêu cầu tạo vì không đọc được danh sách để so tên. */
class CenterListUnavailableError extends Error {}

function createErrorMessage(error: unknown): string | null {
	if (!error || error instanceof SameNameError) return null;
	if (error instanceof CenterListUnavailableError) {
		return "Chưa tải được danh sách để kiểm tra trùng tên nên chưa tạo. Vui lòng thử lại.";
	}
	if (error instanceof HttpError) {
		return centerErrorMessage(error, "Không tạo được trung tâm.");
	}
	return "Mất kết nối giữa chừng nên chưa rõ trung tâm đã được tạo hay chưa. Hãy đóng hộp thoại và xem lại danh sách trước khi tạo lần nữa.";
}

/**
 * Tạo trung tâm. Trung tâm không xóa được, nên luôn đọc lại danh sách để hỏi khi
 * trùng tên: lượt trước có thể đã tạo xong dù câu trả lời không về tới đây.
 */
function useCreateCenter() {
	const queryClient = useQueryClient();
	return useCenterMutation(
		async ({
			allowSameName,
			...input
		}: AdminCenterCreateInput & { allowSameName: boolean }) => {
			const listOptions = centersQueryOptions();
			if (!allowSameName) {
				const { centers } = await queryClient
					.fetchQuery({ ...listOptions, staleTime: 0 })
					.catch((cause: unknown) => {
						throw new CenterListUnavailableError("Center list unavailable", {
							cause,
						});
					});
				const key = centerNameKey(input.displayName);
				const existing = centers.find(
					(c) => centerNameKey(c.displayName) === key,
				);
				if (existing) throw new SameNameError(existing.displayName);
			}
			const { center } = adminCenterResponseSchema.parse(
				await createCenter(input),
			);
			// Trang của trung tâm mới đọc từ danh sách này, kể cả khi lần tải lại
			// ngay sau đây bị lỗi.
			queryClient.setQueryData(
				listOptions.queryKey,
				(list) =>
					list && {
						centers: [
							...list.centers.map((c) =>
								center.isDefaultIntake ? { ...c, isDefaultIntake: false } : c,
							),
							center,
						],
					},
			);
			return center;
		},
	);
}

export function CreateCenterDialog({
	currentIntake,
	onClose,
	onCreated,
}: DialogProps & {
	currentIntake: AdminCenterRow | undefined;
	onCreated: (center: AdminCenterRow) => void;
}) {
	const [displayName, setDisplayName] = useState("");
	const [isDefaultIntake, setIsDefaultIntake] = useState(false);
	const [nameError, setNameError] = useState<string>();
	const nameRef = useInitialFocus<HTMLInputElement>();
	const mutation = useCreateCenter();
	const sameName =
		mutation.error instanceof SameNameError &&
		centerNameKey(mutation.error.existingName) === centerNameKey(displayName)
			? mutation.error.existingName
			: null;

	const submit = () => {
		const parsed = adminCenterCreateSchema.safeParse({
			displayName,
			isDefaultIntake,
		});
		if (!parsed.success) {
			setNameError("Tên trung tâm cần từ 2 đến 120 ký tự.");
			nameRef.current?.focus();
			return;
		}
		mutation.mutate(
			{ ...parsed.data, allowSameName: sameName !== null },
			{
				onSuccess: (center) => {
					toast.success(`Đã tạo ${center.displayName}.`);
					onCreated(center);
				},
			},
		);
	};

	return (
		<ConfirmActionDialog
			open
			title="Tạo trung tâm"
			description="Trung tâm mới bắt đầu trống. Bước tiếp theo là mời chủ trung tâm."
			confirmLabel={sameName ? "Vẫn tạo trung tâm trùng tên" : "Tạo trung tâm"}
			busy={mutation.isPending}
			warning={
				isDefaultIntake
					? `${INTAKE_EFFECT} ${currentIntakeNote(currentIntake)} ${INTAKE_LEAD_NOTE}`
					: null
			}
			error={createErrorMessage(mutation.error)}
			onCancel={onClose}
			onConfirm={submit}
		>
			<form
				noValidate
				className="flex flex-col gap-4"
				onSubmit={(event) => {
					event.preventDefault();
					submit();
				}}
			>
				<Field
					label="Tên trung tâm"
					required
					error={nameError}
					help="Hiện trong email lời mời, app giáo viên và app học viên."
				>
					<Input
						ref={nameRef}
						value={displayName}
						maxLength={120}
						disabled={mutation.isPending}
						onChange={(event) => {
							setNameError(undefined);
							setDisplayName(event.target.value);
						}}
					/>
				</Field>
				<label className="flex cursor-pointer items-start gap-2.5 text-sm">
					<input
						type="checkbox"
						checked={isDefaultIntake}
						disabled={mutation.isPending}
						onChange={(event) => setIsDefaultIntake(event.target.checked)}
						className="mt-0.5 size-4 shrink-0 rounded border-input accent-primary focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
					/>
					<span>Đặt làm nơi nhận mặc định</span>
				</label>
				{sameName && (
					<DialogAlert>
						Đã có trung tâm tên «{sameName}». Nếu bạn vừa tạo mà mất kết nối thì
						có thể lần đó đã xong. Hãy xem lại danh sách trước, vì trung tâm tạo
						ra rồi thì không xóa được.
					</DialogAlert>
				)}
			</form>
		</ConfirmActionDialog>
	);
}

export function RenameCenterDialog({
	center,
	onClose,
}: DialogProps & { center: AdminCenterRow }) {
	const [displayName, setDisplayName] = useState(center.displayName);
	const [nameError, setNameError] = useState<string>();
	const nameRef = useInitialFocus<HTMLInputElement>();
	const mutation = useCenterMutation((name: string) =>
		updateCenter(center.orgId, { displayName: name }),
	);

	const submit = () => {
		const parsed = adminCenterCreateSchema.safeParse({ displayName });
		if (!parsed.success) {
			setNameError("Tên trung tâm cần từ 2 đến 120 ký tự.");
			nameRef.current?.focus();
			return;
		}
		if (parsed.data.displayName === center.displayName) {
			onClose();
			return;
		}
		mutation.mutate(parsed.data.displayName, {
			onSuccess: () => {
				toast.success("Đã đổi tên trung tâm.");
				onClose();
			},
		});
	};

	return (
		<ConfirmActionDialog
			open
			title="Đổi tên trung tâm"
			description="Tên mới hiện trong email lời mời và trong app giáo viên, app học viên ở lần tải trang kế tiếp."
			confirmLabel="Lưu tên"
			busy={mutation.isPending}
			error={
				mutation.error &&
				centerErrorMessage(mutation.error, "Không đổi được tên trung tâm.")
			}
			onCancel={onClose}
			onConfirm={submit}
		>
			<form
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					submit();
				}}
			>
				<Field label="Tên trung tâm" required error={nameError}>
					<Input
						ref={nameRef}
						value={displayName}
						maxLength={120}
						disabled={mutation.isPending}
						onChange={(event) => {
							setNameError(undefined);
							setDisplayName(event.target.value);
						}}
					/>
				</Field>
			</form>
		</ConfirmActionDialog>
	);
}

/**
 * Bật hoặc tắt một tính chất của trung tâm. Ý định được chốt lúc mở hộp thoại,
 * nên dữ liệu tải lại không đảo ngược thao tác đang làm. Câu trả lời có thể bị
 * mất sau khi máy chủ đã ghi xong; khi đó dữ liệu tải lại cho biết việc đã xong.
 */
function useCenterSwitch({
	center,
	field,
	successText,
	onClose,
}: DialogProps & {
	center: AdminCenterRow;
	field: "isDefaultIntake" | "portalEnabled";
	successText: (enabled: boolean) => string;
}) {
	const [enable] = useState(!center[field]);
	const mutation = useCenterMutation(() =>
		updateCenter(center.orgId, { [field]: enable }),
	);
	const finished = useRef(false);
	const sending = useRef(false);
	const finish = () => {
		if (finished.current) return;
		finished.current = true;
		toast.success(successText(enable));
		onClose();
	};
	useEffect(() => {
		if (center[field] === enable) finish();
	});
	return {
		enable,
		mutation,
		confirm: () => {
			// Bấm hai lần liền: nút chưa kịp khóa ở lượt thứ hai.
			if (sending.current) return;
			sending.current = true;
			mutation.mutate(undefined, {
				onSuccess: finish,
				onSettled: () => {
					sending.current = false;
				},
			});
		},
	};
}

export function DefaultIntakeDialog({
	center,
	currentIntake,
	onClose,
}: DialogProps & {
	center: AdminCenterRow;
	currentIntake: AdminCenterRow | undefined;
}) {
	const { enable, mutation, confirm } = useCenterSwitch({
		center,
		field: "isDefaultIntake",
		successText: (on) =>
			on
				? `${center.displayName} là nơi nhận mặc định.`
				: `${center.displayName} không còn là nơi nhận mặc định.`,
		onClose,
	});
	return (
		<ConfirmActionDialog
			open
			title={
				enable ? "Đặt làm nơi nhận mặc định?" : "Bỏ vai trò nơi nhận mặc định?"
			}
			description={
				enable
					? `${INTAKE_EFFECT} ${currentIntakeNote(currentIntake)}`
					: "Sau đó không trung tâm nào là nơi nhận mặc định. Đăng ký mới lại đi theo cách cũ, tức theo thứ tự trong danh sách email giáo viên do bộ phận kỹ thuật cài đặt."
			}
			warning={enable ? INTAKE_LEAD_NOTE : null}
			confirmLabel={enable ? "Đặt làm nơi nhận" : "Bỏ vai trò"}
			busy={mutation.isPending}
			error={
				mutation.error &&
				centerErrorMessage(mutation.error, "Không đổi được nơi nhận mặc định.")
			}
			onCancel={onClose}
			onConfirm={confirm}
		/>
	);
}

export function CenterPortalDialog({
	center,
	onClose,
}: DialogProps & { center: AdminCenterRow }) {
	const { enable, mutation, confirm } = useCenterSwitch({
		center,
		field: "portalEnabled",
		successText: (on) =>
			on ? "Đã bật khu chủ trung tâm." : "Đã tắt khu chủ trung tâm.",
		onClose,
	});
	return (
		<ConfirmActionDialog
			open
			title={enable ? "Bật khu chủ trung tâm?" : "Tắt khu chủ trung tâm?"}
			description={
				enable
					? `Từ lần tải trang kế tiếp, các chủ của ${center.displayName} làm việc ở địa chỉ /admin thay cho /teacher. Link cũ tự chuyển sang đúng trang. Quyền và dữ liệu giữ nguyên. Giáo viên đứng lớp và học viên không thấy gì thay đổi.`
					: `Từ lần tải trang kế tiếp, các chủ của ${center.displayName} quay lại làm việc ở địa chỉ /teacher. Quyền và dữ liệu giữ nguyên.`
			}
			confirmLabel={enable ? "Bật" : "Tắt"}
			busy={mutation.isPending}
			error={
				mutation.error &&
				centerErrorMessage(mutation.error, "Không đổi được khu chủ trung tâm.")
			}
			onCancel={onClose}
			onConfirm={confirm}
		/>
	);
}

export function InviteStaffDialog({
	center,
	onClose,
}: DialogProps & { center: AdminCenterRow }) {
	const [email, setEmail] = useState("");
	const [role, setRole] = useState<string>(
		center.ownerCount === 0 ? "owner" : "class_teacher",
	);
	const [emailError, setEmailError] = useState<string>();
	const emailRef = useInitialFocus<HTMLInputElement>();
	const mutation = useCenterMutation(
		(input: Parameters<typeof inviteStaff>[1]) =>
			inviteStaff(center.orgId, input),
	);

	const submit = () => {
		const parsed = staffInvitationCreateSchema.safeParse({ email, role });
		if (!parsed.success) {
			setEmailError("Email chưa đúng định dạng.");
			emailRef.current?.focus();
			return;
		}
		mutation.mutate(parsed.data, {
			onSuccess: ({ invitation }) => {
				toast.success(`Đã gửi lời mời tới ${invitation.email}.`);
				onClose();
			},
		});
	};

	return (
		<ConfirmActionDialog
			open
			title="Mời nhân sự"
			description={`Người nhận mở link trong email để vào ${center.displayName}. Link có hiệu lực ${STAFF_INVITATION_TTL_DAYS} ngày.`}
			confirmLabel="Gửi lời mời"
			busy={mutation.isPending}
			error={
				mutation.error &&
				centerErrorMessage(mutation.error, "Không gửi được lời mời.")
			}
			onCancel={onClose}
			onConfirm={submit}
		>
			<form
				noValidate
				className="flex flex-col gap-4"
				onSubmit={(event) => {
					event.preventDefault();
					submit();
				}}
			>
				<Field label="Email" required error={emailError}>
					<Input
						ref={emailRef}
						type="email"
						autoComplete="off"
						value={email}
						disabled={mutation.isPending}
						onChange={(event) => {
							setEmailError(undefined);
							setEmail(event.target.value);
						}}
					/>
				</Field>
				<Field
					label="Vai trò"
					help={
						role === "owner"
							? "Quản lý toàn bộ trung tâm, gồm lớp, học viên và học phí."
							: "Chỉ thấy các lớp được phân công, không thấy học phí."
					}
				>
					<Select
						value={role}
						disabled={mutation.isPending}
						onChange={(event) => setRole(event.target.value)}
					>
						{STAFF_INVITATION_ROLES.map((option) => (
							<option key={option} value={option}>
								{STAFF_ROLE_LABELS[option]}
							</option>
						))}
					</Select>
				</Field>
			</form>
		</ConfirmActionDialog>
	);
}

export function SuspendMemberDialog({
	center,
	member,
	onClose,
}: DialogProps & { center: AdminCenterRow; member: AdminCenterMember }) {
	const [reason, setReason] = useState("");
	const [reasonError, setReasonError] = useState<string>();
	const reasonRef = useInitialFocus<HTMLTextAreaElement>();
	const mutation = useCenterMutation((input: AdminMemberSuspendInput) =>
		suspendMember(center.orgId, member.membershipId, input),
	);
	// Máy chủ là nơi biết đây có phải chủ cuối cùng hay không, nên chỉ hỏi lại
	// sau khi nó từ chối lượt đầu.
	const isLastOwner =
		mutation.error instanceof HttpError &&
		mutation.error.code === CENTER_ERROR_CODES.LAST_OWNER;
	const [askLastOwner, setAskLastOwner] = useState(false);
	const needsConfirm = askLastOwner || isLastOwner;

	const submit = () => {
		const parsed = adminMemberSuspendSchema.safeParse({
			reason,
			...(needsConfirm ? { confirmLastOwner: true } : {}),
		});
		if (!parsed.success) {
			setReasonError("Hãy ghi lý do, tối đa 500 ký tự.");
			reasonRef.current?.focus();
			return;
		}
		setAskLastOwner(needsConfirm);
		mutation.mutate(parsed.data, {
			onSuccess: () => {
				toast.success(`Đã ngưng ${member.name}.`);
				onClose();
			},
		});
	};

	return (
		<ConfirmActionDialog
			open
			title={`Ngưng ${member.name}?`}
			description={`${memberRoleLabel(member.role)} · ${member.email}. Người này bị đăng xuất và không vào được ${center.displayName}. Mã kết nối ứng dụng AI và lời mời đang chờ của họ bị thu hồi. Lớp học và dữ liệu giữ nguyên, bạn khôi phục được bất cứ lúc nào.`}
			warning={
				// Giáo viên đứng lớp bị chặn ngay; các vai trò khác còn bản lưu tạm.
				member.role === "class_teacher"
					? null
					: "Trình duyệt đang đăng nhập sẵn của người này vẫn xem, sửa và xóa được dữ liệu trong tối đa 5 phút sau khi ngưng."
			}
			confirmLabel={needsConfirm ? "Vẫn ngưng chủ cuối cùng" : "Ngưng"}
			confirmVariant="destructive"
			busy={mutation.isPending}
			error={
				mutation.error && !isLastOwner
					? centerErrorMessage(mutation.error, "Không ngưng được thành viên.")
					: null
			}
			onCancel={onClose}
			onConfirm={submit}
		>
			{needsConfirm && (
				<DialogAlert>
					{CENTER_ERROR_MESSAGES.CENTER_LAST_OWNER} Trung tâm sẽ không còn chủ
					cho tới khi bạn khôi phục hoặc mời chủ mới.
				</DialogAlert>
			)}
			<Field label="Lý do" required error={reasonError}>
				<Textarea
					ref={reasonRef}
					value={reason}
					maxLength={500}
					rows={3}
					disabled={mutation.isPending}
					onChange={(event) => {
						setReasonError(undefined);
						setReason(event.target.value);
					}}
				/>
			</Field>
		</ConfirmActionDialog>
	);
}

export function RevokeInvitationDialog({
	center,
	invitation,
	onClose,
}: DialogProps & {
	center: AdminCenterRow;
	invitation: AdminStaffInvitation;
}) {
	const mutation = useCenterMutation(() =>
		revokeStaffInvitation(center.orgId, invitation.id),
	);
	return (
		<ConfirmActionDialog
			open
			title="Thu hồi lời mời?"
			description={`Link đã gửi tới ${invitation.email} hết tác dụng ngay. Bạn có thể mời lại email này sau.`}
			confirmLabel="Thu hồi"
			confirmVariant="destructive"
			busy={mutation.isPending}
			error={
				mutation.error &&
				centerErrorMessage(mutation.error, "Không thu hồi được lời mời.")
			}
			onCancel={onClose}
			onConfirm={() =>
				mutation.mutate(undefined, {
					onSuccess: () => {
						toast.success(`Đã thu hồi lời mời gửi tới ${invitation.email}.`);
						onClose();
					},
				})
			}
		/>
	);
}
