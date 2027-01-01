import {
	type ReactNode,
	type RefObject,
	useEffect,
	useRef,
	useState,
} from "react";
import { StudentRiskDrawer } from "@/components/dashboard/student-risk-drawer";
import {
	atRiskRows,
	type DashboardRiskRow,
	studentRiskDetails,
} from "@/lib/dashboard-from-kernel";
import { useData } from "@/lib/data-store";
import { classesByStudent } from "@/lib/repos/enrollments";
import { groupDeliveries } from "@/lib/test-delivery";

/** Học viên cần kiểm tra và ngăn chi tiết của họ, dùng chung cho hai giao diện
 * trang đầu. */
export function useRiskStudents(now: Date): {
	rows: DashboardRiskRow[];
	onSelect: (row: DashboardRiskRow, trigger: HTMLButtonElement) => void;
	/** Nhận focus khi hàng đã mở ngăn chi tiết không còn trong danh sách. */
	headingRef: RefObject<HTMLHeadingElement | null>;
	drawer: ReactNode;
} {
	const { data } = useData();
	const [selectedStudentId, setSelectedStudentId] = useState<string | null>(
		null,
	);
	const triggerRef = useRef<HTMLButtonElement | null>(null);
	const headingRef = useRef<HTMLHeadingElement | null>(null);

	// Bộ đề quá hạn là một việc còn thiếu, không phải mỗi phần một việc.
	const assigned = groupDeliveries(data.classAssignments ?? []);
	const rows = atRiskRows(
		data.students,
		data.lessons,
		now,
		data.classes,
		assigned,
		data.assignments,
	);
	const selectedRow = selectedStudentId
		? (rows.find((r) => r.student.id === selectedStudentId) ?? null)
		: null;

	// Xóa selectedStudentId ngay khi học viên hết rủi ro sau refresh để tránh
	// drawer tự bật lại ngoài ý muốn khi dữ liệu đổi về sau.
	useEffect(() => {
		if (selectedStudentId !== null && selectedRow === null) {
			setSelectedStudentId(null);
		}
	}, [selectedStudentId, selectedRow]);

	const issues = selectedRow
		? studentRiskDetails(
				selectedRow.student.id,
				data.lessons,
				now,
				data.classes,
				assigned,
				data.assignments,
			)
		: [];
	const activeClassNames = selectedRow
		? classesByStudent(data, selectedRow.student.id)
				.filter((c) => c.status !== "paused" && c.enrollmentStatus === "active")
				.map((c) => c.name)
		: [];

	return {
		rows,
		headingRef,
		onSelect: (row, trigger) => {
			triggerRef.current = trigger;
			setSelectedStudentId(row.student.id);
		},
		drawer: (
			<StudentRiskDrawer
				row={selectedRow}
				issues={issues}
				classNames={activeClassNames}
				onClose={() => setSelectedStudentId(null)}
				returnFocusTo={triggerRef.current}
				fallbackFocusRef={headingRef}
			/>
		),
	};
}
