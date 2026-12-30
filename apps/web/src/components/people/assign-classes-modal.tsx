import type {
	CenterTeacherRow,
	ClassStaffing,
} from "@teacher-os/api/class-teacher-contracts";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CheckList } from "@/components/ui/check-list";
import { Modal } from "@/components/ui/modal";
import {
	classTeachersErrorMessage,
	useUpdateClassTeachers,
} from "@/lib/repos/class-teachers";

/** Gán một giáo viên vào nhiều lớp. Chỉ được dựng khi đang mở. */
export function AssignClassesModal({
	teacher,
	classes,
	onClose,
}: {
	teacher: CenterTeacherRow;
	/** Các lớp mà giáo viên này chưa đứng. */
	classes: readonly ClassStaffing[];
	onClose: () => void;
}) {
	const [options] = useState(classes);
	const [selected, setSelected] = useState<string[]>([]);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string>();
	const update = useUpdateClassTeachers();

	async function submit(event: FormEvent) {
		event.preventDefault();
		if (saving || selected.length === 0) return;
		setSaving(true);
		setError(undefined);
		// Mỗi lớp là một yêu cầu riêng; lớp nào lỗi thì ở lại danh sách để gửi lại.
		const failed: string[] = [];
		let lastError: unknown;
		for (const classId of selected) {
			try {
				await update.mutateAsync({ classId, assign: [teacher.userId] });
			} catch (cause) {
				failed.push(classId);
				lastError = cause;
			}
		}
		setSaving(false);
		if (failed.length === 0) {
			toast.success(`Đã gán ${teacher.name} vào ${selected.length} lớp.`);
			onClose();
			return;
		}
		setSelected(failed);
		const names = options
			.filter((cls) => failed.includes(cls.classId))
			.map((cls) => cls.className)
			.join(", ");
		setError(
			`Chưa gán được vào: ${names}. ${classTeachersErrorMessage(lastError, [teacher])}`,
		);
	}

	return (
		<Modal
			open
			onClose={saving ? () => undefined : onClose}
			title="Gán thêm lớp"
			description={teacher.name}
		>
			<form onSubmit={submit}>
				<CheckList
					legend="Lớp học"
					searchLabel="Tìm lớp theo tên"
					items={options.map((cls) => ({
						id: cls.classId,
						label: cls.className,
						hint:
							cls.teacherIds.length === 0
								? "Chưa có giáo viên"
								: `Đang có ${cls.teacherIds.length} giáo viên`,
					}))}
					value={selected}
					onChange={setSelected}
					disabled={saving}
					empty="Giáo viên này đã đứng mọi lớp đang học."
				/>
				{error && (
					<p role="alert" className="text-destructive text-sm">
						{error}
					</p>
				)}
				<div className="flex flex-wrap justify-end gap-2 border-t pt-4">
					<Button
						variant="secondary"
						size="sm"
						onClick={onClose}
						disabled={saving}
					>
						Hủy
					</Button>
					<Button
						type="submit"
						size="sm"
						disabled={saving || selected.length === 0}
					>
						{saving ? "Đang lưu…" : "Gán vào lớp"}
					</Button>
				</div>
			</form>
		</Modal>
	);
}
