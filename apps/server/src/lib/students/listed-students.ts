import { type SQL, type SQLWrapper, sql } from "drizzle-orm";

/**
 * Hồ sơ chỉ để giữ lịch sử của lớp cũ khi học viên đã sang nơi khác: có tên, không
 * có thông tin liên hệ và không đăng nhập được. Mã bắt đầu bằng tiền tố này.
 */
export const HISTORY_STUDENT_PREFIX = "history-student:";

export const isHistoryStudent = (studentId: string): boolean =>
	studentId.startsWith(HISTORY_STUDENT_PREFIX);

export const isHistoryStudentSql = (studentId: SQLWrapper): SQL =>
	sql`${studentId} LIKE ${sql.raw(`'${HISTORY_STUDENT_PREFIX}%'`)}`;

/**
 * Hồ sơ là một học viên thật của trung tâm: không phải hồ sơ mẫu của màn chấm bài,
 * không phải hồ sơ chỉ giữ lịch sử. Dùng ở mọi nơi liệt kê, đếm, tìm hay chọn học
 * viên để gửi tin.
 */
export const isListedStudentSql = (studentId: SQLWrapper): SQL =>
	sql`(${studentId} NOT LIKE 'demo-student:%' AND NOT ${isHistoryStudentSql(studentId)})`;
