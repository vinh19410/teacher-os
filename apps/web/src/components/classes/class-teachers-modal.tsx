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
	const [confirming, setConfirming] = useState(false);
	const update = useUpdateClassTeachers();
	const assign = selected.filter((id) => !initial.includes(id));
	const unassign = initial.filter((id) => !selected.includes(id));
	const emptied = initial.length > 0 && selected.length === 0;

	function submit(event: FormEvent) {
		event.preventDefault();
		if (update.isPending) return;
		if (assign.length + unassign.length === 0) {
			onClose();
			return;
		}
		if (emptied && !confirming) {
			setConfirming(true);
			return;
		}
		update.mutate(
			{ classId: staffing.classId, assign, unassign },
			{
				onSuccess: () => {
					toast.success(`Đã lưu giáo viên của lớp ${staffing.className}.`);
					onClose();
				},
			},
		);
	}

	return (
		<Modal
			open
			onClose={update.isPending ? () => undefined : onClose}
			title="Giáo viên của lớp"
			description={staffing.className}
		>
			<form onSubmit={submit}>
				<ClassTeacherPicker
					teachers={teachers}
					value={selected}
					onChange={(next) => {
						setSelected(next);
						setConfirming(false);
						update.reset();
					}}
					disabled={update.isPending}
				/>
				{confirming && emptied && (
					<p
						role="alert"
						className="rounded-md border border-warn/50 bg-warn-soft p-3 text-sm"
					>
						{noTeacherWarning(staffing)}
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
					<Button type="submit" size="sm" disabled={update.isPending}>
						{update.isPending
							? "Đang lưu…"
							: confirming && emptied
								? "Vẫn để lớp chưa có giáo viên"
								: "Lưu"}
					</Button>
				</div>
			</form>
		</Modal>
	);
}
