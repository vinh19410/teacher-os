import { type SQL, sql } from "drizzle-orm";
import { HISTORY_STUDENT_PREFIX } from "../students/listed-students";
import { inventoryOf } from "./inventory";
import { constant } from "./sql-constant";

const columnOf = (t: SQL, column: string): SQL =>
	sql`${t}.${sql.identifier(column)}`;

/**
 * Khóa duy nhất có mã học viên. `other` cùng khóa với dòng `t` khi nó mang mã học
 * viên đang xét; `t` là tên hoặc bí danh của bảng. Mỗi khóa một điều kiện riêng:
 * nối bằng OR thì SQLite bỏ chỉ mục và quét cả bảng cho từng dòng.
 */
const STUDENT_KEYS: Readonly<Record<string, (t: SQL) => readonly SQL[]>> = {
	class_assignment_target: (t) => [
		sql`other.assignment_id = ${t}.assignment_id`,
	],
	enrollment: (t) => [
		sql`other.class_id = ${t}.class_id AND other.status <> 'removed' AND ${t}.status <> 'removed'`,
	],
	quiz_attempt: (t) => [
		sql`other.assignment_id = ${t}.assignment_id`,
		sql`other.test_id = ${t}.test_id AND other.mode = 'practice' AND ${t}.mode = 'practice'
			AND other.status = 'in_progress' AND ${t}.status = 'in_progress'`,
	],
	// Dấu `+` để SQLite không tìm theo chỉ mục của `enrollment_id`: chỉ mục đó là duy
	// nhất nên nó tưởng chỉ có một dòng rỗng, trong khi có thể có rất nhiều.
	session_package: (t) => [
		sql`+other.enrollment_id IS NULL AND ${t}.enrollment_id IS NULL`,
	],
	vocab_card: (t) => [sql`other.word_id = ${t}.word_id`],
	vocab_suggestion: (t) => [sql`other.deck_id = ${t}.deck_id`],
};

export const STUDENT_KEY_TABLES: readonly string[] = Object.keys(STUDENT_KEYS);

/** Một dòng khác, thỏa `where`, đã giữ khóa mà `t` sẽ có. */
export function studentKeyTaken(table: string, t: SQL, where: SQL): SQL {
	const keys = STUDENT_KEYS[table]?.(t);
	if (!keys) return sql.raw("0");
	return sql`(${sql.join(
		keys.map(
			(sameKey) =>
				sql`EXISTS (SELECT 1 FROM ${sql.identifier(table)} other WHERE ${sameKey} AND other.id <> ${t}.id AND ${where})`,
		),
		sql` OR `,
	)})`;
}

/** Cột liên hệ và đăng nhập; hồ sơ chỉ giữ lịch sử không có chúng. */
const CONTACT_COLUMNS: ReadonlySet<string> = new Set([
	"email",
	"phone",
	"zalo",
	"parent_name",
	"parent_phone",
]);

/** Các cột của một hồ sơ sao từ dòng `s`, theo thứ tự cột của bảng. */
export function studentCopyValues(
	s: SQL,
	copy: { id: SQL; orgId: string; email?: SQL; history: SQL },
): SQL[] {
	return inventoryOf("student").columns.map((column) => {
		if (column === "id") return copy.id;
		if (column === "org_id") return sql`${copy.orgId}`;
		const kept =
			column === "email" && copy.email ? copy.email : columnOf(s, column);
		return CONTACT_COLUMNS.has(column)
			? sql`(CASE WHEN ${copy.history} THEN '' ELSE ${kept} END)`
			: kept;
	});
}

/** Mã hồ sơ giữ dòng ghi muộn mà hồ sơ chính đã có một dòng cùng khóa. */
export const lateStudentId = (batchId: string, studentId: SQL): SQL =>
	sql`(${constant(`${HISTORY_STUDENT_PREFIX}${batchId}:`)} || ${studentId})`;
