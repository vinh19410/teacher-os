/**
 * TOS-7 #440 & #948 — khoá biên giới dữ liệu TEACHER-ONLY:
 * `lesson.attendance_note` (`attendanceNote`) là ghi chú học vụ của giáo viên,
 * có thể chứa nhận xét nhạy cảm — Student Portal TUYỆT ĐỐI không được chiếu cột này.
 *
 * #948 mở khoá có chủ ý trường `lesson.attendance` (trạng thái chuyên cần:
 * present / late / excused_shift / unexcused / excused) cùng ngày bù (`absenceShifts`)
 * để học viên phân biệt 3 loại vắng + buổi bù; trường `attendanceNote` / `attendance_note`
 * tiếp tục bị khoá cứng trên cả `student.ts` lẫn `student-class.ts`.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const STUDENT_ROUTE = fileURLToPath(
	new URL("./routes/student.ts", import.meta.url).href,
);
const STUDENT_CLASS_HELPERS = fileURLToPath(
	new URL("./routes/student-class.ts", import.meta.url).href,
);

describe("student portal projection lock (TOS-7 #440 / #948)", () => {
	test("student.ts và student-class.ts tuyệt đối không chiếu attendanceNote từ bảng lesson", () => {
		for (const file of [STUDENT_ROUTE, STUDENT_CLASS_HELPERS]) {
			const source = readFileSync(file, "utf8");
			expect(source).not.toMatch(/\battendanceNote\b/);
			expect(source).not.toMatch(/attendance_note/);
		}
	});
});
