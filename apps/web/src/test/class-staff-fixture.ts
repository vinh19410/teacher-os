import {
	type CenterClassTeachersResponse,
	type CenterTeacherRow,
	CLASS_TEACHER_ERROR_CODES,
	type ClassStaffing,
	type ClassTeachersUpdateInput,
} from "@teacher-os/api/class-teacher-contracts";

export function teacherRow(
	overrides: Partial<CenterTeacherRow> & { userId: string },
): CenterTeacherRow {
	return {
		name: `Giáo viên ${overrides.userId}`,
		email: `${overrides.userId}@test.local`,
		image: null,
		joinedAt: "2026-01-01T00:00:00.000Z",
		suspended: false,
		classIds: [],
		...overrides,
	};
}

export function staffingRow(
	overrides: Partial<ClassStaffing> & { classId: string },
): ClassStaffing {
	return {
		className: `Lớp ${overrides.classId}`,
		classStatus: "active",
		teacherIds: [],
		pendingGradingCount: 0,
		...overrides,
	};
}

/**
 * Máy chủ phân công giả, đúng hợp đồng: áp phần thay đổi vào danh sách đang có
 * rồi trả lớp đã sửa. `staff` thay đổi theo từng lượt ghi.
 */
export function classStaffServer(staff: CenterClassTeachersResponse) {
	return (req: { method: string; path: string; body: unknown }) => {
		if (req.path === "/api/class-teachers") {
			return { status: 200, body: structuredClone(staff) };
		}
		const classId = req.path.match(/^\/api\/classes\/([^/]+)\/teachers$/)?.[1];
		if (req.method !== "PATCH" || !classId) return undefined;
		const { assign = [], unassign = [] } = req.body as ClassTeachersUpdateInput;
		const cls = staff.classes.find((row) => row.classId === classId);
		if (!cls) {
			return {
				status: 404,
				body: { error: "x", code: CLASS_TEACHER_ERROR_CODES.CLASS_NOT_FOUND },
			};
		}
		cls.teacherIds = [
			...cls.teacherIds.filter((id) => !unassign.includes(id)),
			...assign.filter((id) => !cls.teacherIds.includes(id)),
		];
		for (const teacher of staff.teachers) {
			teacher.classIds = staff.classes
				.filter((row) => row.teacherIds.includes(teacher.userId))
				.map((row) => row.classId);
		}
		return { status: 200, body: { class: structuredClone(cls) } };
	};
}
