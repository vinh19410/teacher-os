import { sql } from "drizzle-orm";
import {
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { classTable } from "./class";
import { organization } from "./organization";
import { student } from "./student";

/**
 * Roster row — invariant 4: membership of a student in a class is exactly
 * one enrollment, unique per (classId, studentId).
 */
export const enrollment = sqliteTable(
	"enrollment",
	{
		id: text("id").primaryKey(),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		classId: text("class_id")
			.notNull()
			.references(() => classTable.id, { onDelete: "cascade" }),
		studentId: text("student_id")
			.notNull()
			.references(() => student.id, { onDelete: "cascade" }),
		/**
		 * Lifecycle: 'invited' (added to class, awaiting accept) -> 'active' (accepted, packages/lessons generated) -> 'removed' (soft-removed from class, retaining attendance/submitted work/invoices).
		 * Invariant: default 'active' exists only to backfill pre-existing rows in migrations; new code writes status explicitly.
		 */
		status: text("status").notNull().default("active"),
		removedAt: integer("removed_at", { mode: "timestamp_ms" }),
		/**
		 * Giáo viên mở tay chặng 2 (các buổi sau thi giữa kỳ) cho học viên chưa
		 * đóng quá nửa học phí; null = theo học phí. Trạng thái khóa không lưu ở
		 * đâu, luôn suy ra lúc đọc (`apps/server/src/lib/milestone-lock.ts`).
		 */
		milestoneTwoUnlockedAt: integer("milestone_two_unlocked_at", {
			mode: "timestamp_ms",
		}),
		/** userId của người mở tay; không FK để giữ dấu vết khi xóa tài khoản. */
		milestoneTwoUnlockedBy: text("milestone_two_unlocked_by"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("enrollment_class_student_uq")
			.on(table.classId, table.studentId)
			.where(sql`${table.status} != 'removed'`),
		index("enrollment_org_idx").on(table.orgId),
		index("enrollment_student_idx").on(table.studentId),
	],
);
