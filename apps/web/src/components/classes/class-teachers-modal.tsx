import { useQuery } from "@tanstack/react-query";
import type {
	CenterClassTeachersResponse,
	ClassStaffing,
} from "@teacher-os/api/class-teacher-contracts";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import {
	classTeachersErrorMessage,
	classTeachersQueryOptions,
	classTeachersSavedMessage,
	useUpdateClassTeachers,
} from "@/lib/repos/class-teachers";
import { ClassTeacherPicker } from "./class-teacher-picker";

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

	/** Đọc lại lớp: trang có thể đã mở lâu và người khác vừa gỡ giáo viên. */
	async function findEmptied(): Promise<ClassStaffing | null> {
		if (assign.length > 0 || unassign.length === 0) return null;
		setChecking(true);
		const { data } = await query.refetch();
		setChecking(false);
		const current =
			data?.classes.find((cls) => cls.classId === staffing.classId) ?? staffing;
		return current.teacherIds.every((id) => unassign.includes(id))
			? current
			: null;
	}

	async function submit(event: FormEvent) {
		event.preventDefault();
		if (busy) return;
		if (assign.length + unassign.length === 0) {
			onClose();
			return;
		}
		if (!emptied) {
			const found = await findEmptied();
			if (found) {
				setEmptied(found);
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
			onClose={busy ? () => undefined : onClose}
			title="Giáo viên của lớp"
			description={staffing.className}
		>
			<form onSubmit={(event) => void submit(event)}>
				<ClassTeacherPicker
					teachers={teachers}
					value={selected}
					onChange={(next) => {
						setSelected(next);
						setEmptied(null);
						update.reset();
					}}
					disabled={busy}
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
						disabled={busy}
					>
						Hủy
					</Button>
					<Button type="submit" size="sm" disabled={busy}>
						{busy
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
