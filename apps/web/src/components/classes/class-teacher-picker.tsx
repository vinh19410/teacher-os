import type { CenterTeacherRow } from "@teacher-os/api/class-teacher-contracts";
import { CheckList } from "@/components/ui/check-list";

export const NO_TEACHER_LABEL = "Chưa có giáo viên";

/** Việc mời người vào trung tâm do quản trị nền tảng làm, không có ở khu này. */
export const NO_TEACHER_IN_CENTER =
	"Trung tâm chưa có giáo viên nào. Hãy gửi email của giáo viên cho người quản trị nền tảng để họ gửi lời mời.";

/** Chọn một hoặc nhiều giáo viên đứng lớp. */
export function ClassTeacherPicker({
	teachers,
	value,
	onChange,
	disabled,
}: {
	teachers: readonly CenterTeacherRow[];
	value: readonly string[];
	onChange: (userIds: string[]) => void;
	disabled?: boolean;
}) {
	return (
		<CheckList
			legend="Giáo viên đứng lớp"
			help="Chọn được nhiều người. Mỗi người thấy và làm việc trên toàn bộ lớp này."
			searchLabel="Tìm giáo viên theo tên hoặc email"
			items={teachers.map((teacher) => ({
				id: teacher.userId,
				label: teacher.name,
				hint: teacher.suspended
					? `${teacher.email} · đang tạm ngưng`
					: teacher.email,
				disabled: teacher.suspended,
			}))}
			value={value}
			onChange={onChange}
			disabled={disabled}
			empty={NO_TEACHER_IN_CENTER}
		/>
	);
}
