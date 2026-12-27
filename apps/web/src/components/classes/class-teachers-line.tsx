import { useQuery } from "@tanstack/react-query";
import type {
	CenterClassTeachersResponse,
	ClassStaffing,
} from "@teacher-os/api/class-teacher-contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { classTeachersQueryOptions } from "@/lib/repos/class-teachers";
import { NO_TEACHER_LABEL } from "./class-teacher-picker";
import { ClassTeachersModal } from "./class-teachers-modal";

function staffingOf(
	data: CenterClassTeachersResponse | undefined,
	classId: string,
) {
	const staffing = data?.classes.find((cls) => cls.classId === classId);
	if (!data || !staffing) return null;
	const names = staffing.teacherIds.map(
		(id) =>
			data.teachers.find((teacher) => teacher.userId === id)?.name ??
			"Giáo viên",
	);
	return { staffing, names };
}

/** Dòng giáo viên trên thẻ lớp; chưa đọc được thì để trống, không đoán. */
export function ClassTeachersSummary({ classId }: { classId: string }) {
	const { data } = useQuery(classTeachersQueryOptions());
	const found = staffingOf(data, classId);
	if (!found) return null;
	return (
		<div
			data-testid="class-card-teachers"
			className="mt-1 text-muted-foreground text-xs"
		>
			{found.names.length > 0
				? `Giáo viên: ${found.names.join(", ")}`
				: NO_TEACHER_LABEL}
		</div>
	);
}

/** Dòng giáo viên ở đầu trang lớp, kèm nút gán và gỡ. */
export function ClassTeachersLine({ classId }: { classId: string }) {
	const query = useQuery(classTeachersQueryOptions());
	// Giữ bản lúc mở: lớp bị xóa giữa chừng thì hộp thoại còn để tự nói lý do.
	const [editing, setEditing] = useState<ClassStaffing | null>(null);
	const found = staffingOf(query.data, classId);

	return (
		<div
			data-testid="class-teachers-line"
			className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-3 text-sm"
		>
			<span className="text-muted-foreground">Giáo viên</span>
			{found ? (
				<>
					<span className="min-w-0 flex-1 basis-40 break-words font-medium [overflow-wrap:anywhere]">
						{found.names.join(", ") || NO_TEACHER_LABEL}
					</span>
					<Button
						variant="outline"
						size="sm"
						onClick={() => setEditing(found.staffing)}
					>
						{found.names.length > 0 ? "Đổi giáo viên" : "Gán giáo viên"}
					</Button>
				</>
			) : query.isPending || query.isFetching ? (
				<span role="status" className="text-muted-foreground">
					Đang tải…
				</span>
			) : (
				<>
					<span role="alert" className="min-w-0 flex-1 basis-40">
						Chưa tải được giáo viên của lớp.
					</span>
					<Button
						variant="outline"
						size="sm"
						onClick={() => void query.refetch()}
					>
						Thử lại
					</Button>
				</>
			)}
			{editing && query.data && (
				<ClassTeachersModal
					staffing={editing}
					teachers={query.data.teachers}
					onClose={() => setEditing(null)}
				/>
			)}
		</div>
	);
}
