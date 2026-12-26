import { sql } from "drizzle-orm";
import {
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { classTable } from "./class";
import { organization } from "./organization";

/**
 * Phân công giáo viên đứng lớp. Một lớp có thể có nhiều giáo viên. Với
 * membership `class_teacher`, đây là nguồn duy nhất quyết định lớp nào được
 * đọc và ghi: không có dòng nghĩa là không có quyền. Server đọc bảng này ở mỗi
 * request nên gỡ phân công có hiệu lực ngay, không chờ cookie hết hạn.
 */
export const classTeacherAssignment = sqliteTable(
	"class_teacher_assignment",
	{
		id: text("id").primaryKey(),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		classId: text("class_id")
			.notNull()
			.references(() => classTable.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		/** Người phân công; giữ dòng khi tài khoản đó bị xóa. */
		createdBy: text("created_by").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("class_teacher_assignment_class_user_uq").on(
			table.classId,
			table.userId,
		),
		index("class_teacher_assignment_org_user_idx").on(
			table.orgId,
			table.userId,
		),
	],
);
