import { sql } from "drizzle-orm";
import {
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type { NotifDot } from "./notif";
import { organization } from "./organization";
import { student } from "./student";

export const TEACHER_NOTIFICATION_EVENT_TYPES = [
	"assignment_submitted",
	"study_pack_submitted",
	"student_placement_submitted",
	"public_placement_submitted",
] as const;

export type TeacherNotificationEventType =
	(typeof TEACHER_NOTIFICATION_EVENT_TYPES)[number];

/**
 * Thông báo cho giáo viên (teacher mode) khi học viên nộp bài — tách riêng
 * khỏi `notif` (không làm phình snapshot `/api/kernel`) và `notification_record`
 * (outbound log gửi tới học viên).
 */
export const teacherNotification = sqliteTable(
	"teacher_notification",
	{
		id: text("id").primaryKey(),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		eventType: text("event_type")
			.$type<TeacherNotificationEventType>()
			.notNull(),
		/** Khóa chống gửi trùng duy nhất trong org (vd "assignment_submitted:<attemptId>"). */
		idempotencyKey: text("idempotency_key").notNull(),
		title: text("title").notNull(),
		body: text("body").notNull(),
		linkPath: text("link_path").notNull().default(""),
		refType: text("ref_type").notNull().default(""),
		refId: text("ref_id").notNull().default(""),
		studentId: text("student_id").references(() => student.id, {
			onDelete: "set null",
		}),
		dot: text("dot").$type<NotifDot>().notNull().default("accent"),
		readAt: integer("read_at", { mode: "timestamp_ms" }),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("teacher_notification_org_idempotency_key").on(
			table.orgId,
			table.idempotencyKey,
		),
		index("teacher_notification_org_created_idx").on(
			table.orgId,
			table.createdAt,
			table.id,
		),
		index("teacher_notification_org_read_created_idx").on(
			table.orgId,
			table.readAt,
			table.createdAt,
		),
	],
);
