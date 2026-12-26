import { TRIAL_CREDITS } from "@teacher-os/api/contracts";
import { getTableName, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import { SCHEMA_TABLES } from "../schema-tables";

/**
 * Bảng có `org_id` nhưng không chứa công việc của giáo viên: tư cách thành viên
 * và việc thuộc một trung tâm được xét riêng, token truy cập bị thu hồi khi đổi
 * trung tâm, hai bảng còn lại chỉ là cờ "đã tạo bộ mẫu mặc định".
 */
const NOT_ORG_DATA: ReadonlySet<string> = new Set([
	"membership",
	"center",
	"mcp_token",
	"course_catalog_seed",
	"message_template_seed",
]);

/**
 * Dòng hệ thống tự tạo khi giáo viên chỉ mở một trang. Điều kiện nhận ra dòng do
 * giáo viên thêm hoặc đã sửa; dòng mặc định còn nguyên không tính là dữ liệu.
 */
const ORG_DATA_CONDITIONS: Readonly<Record<string, SQL>> = {
	course_category: sql.raw(
		"(substr(t.id, 1, length(t.org_id) + 5) <> t.org_id || ':cat:' OR t.updated_at <> t.created_at)",
	),
	course: sql.raw(
		"(substr(t.id, 1, length(t.org_id) + 8) <> t.org_id || ':course:' OR t.updated_at <> t.created_at)",
	),
	message_template: sql.raw(
		"(t.default_slug IS NULL OR t.updated_at <> t.created_at)",
	),
	credit_wallet: sql.raw(
		`(t.held <> 0 OR t.balance <> ${TRIAL_CREDITS} OR t.plan_kind <> 'none')`,
	),
};

function tablesWithColumn(column: string): string[] {
	return SCHEMA_TABLES.filter((table) =>
		getTableConfig(table).columns.some((col) => col.name === column),
	)
		.map((table) => getTableName(table))
		.sort();
}

/** Bảng được coi là dữ liệu của một org; lấy từ schema nên bảng mới tự được tính. */
export const ORG_DATA_TABLES: readonly string[] = tablesWithColumn(
	"org_id",
).filter((name) => !NOT_ORG_DATA.has(name));

/** Bảng tham chiếu tới hồ sơ học viên. */
export const STUDENT_DATA_TABLES: readonly string[] =
	tablesWithColumn("student_id");

if (ORG_DATA_TABLES.length === 0 || STUDENT_DATA_TABLES.length === 0) {
	throw new Error("org footprint found no tables — schema import broken");
}

/**
 * Nối bằng cây cân bằng: D1 giới hạn độ sâu biểu thức ở 100, một chuỗi OR dài
 * theo số bảng sẽ chạm giới hạn đó.
 */
function anyOf(conditions: readonly SQL[]): SQL {
	const [first] = conditions;
	if (conditions.length === 1 && first) return first;
	const middle = Math.ceil(conditions.length / 2);
	return sql`(${anyOf(conditions.slice(0, middle))} OR ${anyOf(conditions.slice(middle))})`;
}

function rowExists(table: string, column: string, value: SQLWrapper): SQL {
	const extra = Object.hasOwn(ORG_DATA_CONDITIONS, table)
		? sql` AND ${ORG_DATA_CONDITIONS[table]}`
		: sql``;
	return sql`EXISTS (SELECT 1 FROM ${sql.identifier(table)} t WHERE t.${sql.identifier(column)} = ${value}${extra})`;
}

/** Org có ít nhất một dòng do người dùng tạo ra ở bất kỳ bảng nào. */
export function orgHasDataSql(orgId: SQLWrapper): SQL {
	return anyOf(
		ORG_DATA_TABLES.map((table) => rowExists(table, "org_id", orgId)),
	);
}

/** Có dòng nào trỏ tới hồ sơ học viên này không. */
export function studentHasDataSql(studentId: SQLWrapper): SQL {
	return anyOf(
		STUDENT_DATA_TABLES.map((table) =>
			rowExists(table, "student_id", studentId),
		),
	);
}
