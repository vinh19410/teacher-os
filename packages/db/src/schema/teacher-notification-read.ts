import { sql } from "drizzle-orm";
import {
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { teacherNotification } from "./teacher-notification";

/**
 * Trạng thái đã đọc theo từng người, dùng cho giáo viên đứng lớp. Các vai trò
 * quản lý cả trung tâm vẫn dùng chung `teacher_notification.read_at`, nên hai
 * trạng thái độc lập: giáo viên đọc không làm mất thông báo của người khác.
 */
export const teacherNotificationRead = sqliteTable(
	"teacher_notification_read",
	{
		notificationId: text("notification_id")
			.notNull()
			.references(() => teacherNotification.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		readAt: integer("read_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		primaryKey({
			name: "teacher_notification_read_pk",
			columns: [table.notificationId, table.userId],
		}),
		index("teacher_notification_read_user_idx").on(table.userId),
	],
);
