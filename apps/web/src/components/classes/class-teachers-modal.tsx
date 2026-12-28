import { useQuery } from "@tanstack/react-query";
import type {
	CenterClassTeachersResponse,
	ClassStaffing,
} from "@teacher-os/api/class-teacher-contracts";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { focusPageHeading } from "@/lib/focus-page-heading";
import {
	CLASS_GONE_MESSAGE,
	classTeachersErrorMessage,
	classTeachersQueryOptions,
	classTeachersSavedMessage,
	useUpdateClassTeachers,
} from "@/lib/repos/class-teachers";
import { ClassTeacherPicker } from "./class-teacher-picker";

/** Chờ đọc lại lớp tối đa chừng này rồi dùng dữ liệu đang có. */
const CHECK_TIMEOUT_MS = 5_000;

/** Điều sẽ xảy ra khi lớp không còn giáo viên nào. */
export function noTeacherWarning(staffing: ClassStaffing): string {
	const pending =
		staffing.pendingGradingCount > 0
			? ` ${staffing.pendingGradingCount} bài đã nộp đang chờ chấm vẫn giữ nguyên và bạn chấm tiếp được.`
			: "";
	return `Lớp ${staffing.className} sẽ không còn giáo viên nào.${pending}`;
}

/** Đổi giáo viên của một lớp. Chỉ được dựng khi đang mở. */
export function ClassTeachersModal({
	staffing,
	teachers,
	onClose,
}: {
	staffing: ClassStaffing;
	teachers: CenterClassTeachersResponse["teachers"];
	onClose: () => void;
}) {
	// Phần thay đổi tính so với lúc mở hộp thoại: người khác đổi giáo viên trong
	// lúc đó thì thay đổi của họ được giữ.
	const [initial] = useState(staffing.teacherIds);
	const [selected, setSelected] = useState<string[]>(initial);
	/** Lớp như máy chủ vừa trả, khi lưu xong sẽ không còn ai. */
	const [emptied, setEmptied] = useState<ClassStaffing | null>(null);
	const [checking, setChecking] = useState(false);
	const query = useQuery(classTeachersQueryOptions());
	const update = useUpdateClassTeachers();
	const assign = selected.filter((id) => !initial.includes(id));
	const unassign = initial.filter((id) => !selected.includes(id));
	const busy = checking || update.isPending;

	const classIn = (data: CenterClassTeachersResponse | undefined) =>
		data?.classes.find((cls) => cls.classId === staffing.classId);
	const gone = query.data !== undefined && !classIn(query.data);
	const goneRef = useRef(false);
	const closedRef = useRef(false);
	useEffect(() => {
		closedRef.current = false;
		return () => {
			closedRef.current = true;
			// Nút đã mở hộp thoại mất cùng với lớp. Hàm dọn này chạy sau khi `Modal`
			// trả tiêu điểm về nút đó.
			if (goneRef.current) focusPageHeading();
		};
	}, []);
	const onCloseRef = useRef(onClose);
	useEffect(() => {
		onCloseRef.current = onClose;
	});
	useEffect(() => {
		if (!gone || goneRef.current) return;
		goneRef.current = true;
		toast.error(CLASS_GONE_MESSAGE);
		onCloseRef.current();
	}, [gone]);

	/** Đọc lại lớp: trang có thể đã mở lâu và người khác vừa gỡ giáo viên. */
	async function readAgain() {
		let timer: ReturnType<typeof setTimeout> | undefined;
		setChecking(true);
		const fresh = await Promise.race([
			query.refetch().then((result) => result.data),
			new Promise<undefined>((resolve) => {
				timer = setTimeout(() => resolve(undefined), CHECK_TIMEOUT_MS);
			}),
		]);
		clearTimeout(timer);
		setChecking(false);
		return fresh ?? query.data;
	}

	async function submit(event: FormEvent) {
		event.preventDefault();
		if (busy) return;
		if (assign.length + unassign.length === 0) {
			onClose();
			return;
		}
		if (!emptied && assign.length === 0) {
			const data = await readAgain();
			// Đóng hộp thoại lúc đang đọc lại tức là bỏ lượt lưu này.
			if (closedRef.current) return;
			const current = classIn(data);
			if (data && !current) return;
			const { teacherIds } = current ?? staffing;
			if (teacherIds.every((id) => unassign.includes(id))) {
				setEmptied(current ?? staffing);
				return;
			}
		}
		update.mutate(
			{ classId: staffing.classId, assign, unassign },
			{
				onSuccess: (saved) => {
					toast.success(
						classTeachersSavedMessage(
							saved,
							`Đã lưu giáo viên của lớp ${saved.className}.`,
						),
					);
					onClose();
				},
			},
		);
	}

	return (
		<Modal
			open
			// Lúc đang đọc lại thì chưa ghi gì nên vẫn đóng được.
			onClose={update.isPending ? () => undefined : onClose}
			title="Giáo viên của lớp"
			description={staffing.className}
		>
			<form onSubmit={(event) => void submit(event)}>
				<ClassTeacherPicker
					teachers={teachers}
					value={selected}
					onChange={(next) => {
						if (checking) return;
						setSelected(next);
						setEmptied(null);
						update.reset();
					}}
					disabled={update.isPending}
				/>
				{emptied && (
					<p
						role="alert"
						className="rounded-md border border-warn/50 bg-warn-soft p-3 text-sm"
					>
						{noTeacherWarning(emptied)}
					</p>
				)}
				{update.isError && (
					<p role="alert" className="text-destructive text-sm">
						{classTeachersErrorMessage(update.error, teachers)}
					</p>
				)}
				<div className="flex flex-wrap justify-end gap-2 border-t pt-4">
					<Button
						variant="secondary"
						size="sm"
						onClick={onClose}
						disabled={update.isPending}
					>
						Hủy
					</Button>
					{/* `disabled` sẽ ném tiêu điểm ra khỏi hộp thoại; `submit` tự bỏ qua
					    lượt bấm khi đang bận. */}
					<Button
						type="submit"
						size="sm"
						aria-disabled={busy}
						className="aria-disabled:opacity-50"
					>
						{checking
							? "Đang kiểm tra…"
							: update.isPending
								? "Đang lưu…"
								: emptied
									? "Vẫn để lớp chưa có giáo viên"
									: "Lưu"}
					</Button>
				</div>
			</form>
		</Modal>
	);
}
