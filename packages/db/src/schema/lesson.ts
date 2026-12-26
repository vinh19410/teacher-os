import { sql } from "drizzle-orm";
import {
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { classTable } from "./class";
import { enrollment } from "./enrollment";
import { organization } from "./organization";

/**
 * A scheduled session belongs to a class and exactly one enrollment —
 * invariant 2 (teaching happens in class; 1:1 = class + one enrollment).
 * Distinct from syllabus_lesson (invariant 5): this row is delivered
 * teaching, not curriculum. No create path yet — rows arrive via helper
 * inserts until a later wave adds scheduling. done/remaining are never
 * stored here or on session_package; they derive from completed rows
 * (invariant 6), which is why (enrollmentId, status) is indexed.
 *
 * `date` (issue #98) is the occurrence identity: every lesson row of a class
 * sharing the same `yyyy-mm-dd` value IS one physical session. Unlike
 * syllabus titles (derived display-only), this is a persisted fact mutable
 * through a user action (`sessions/:date/edit` with moveDate moves the whole
 * bucket), following the code-standards carve-out
 * "fact-mutable-via-user-action gets persisted". It stays NULL for classes
 * whose rows diverge from their schedule heuristic — NULL is per-class (the
 * backfill and generator either stamp a full class or none of it), so any
 * NULL in a class means "render via the frozen legacy path". Class fields
 * (schedule / startDate / sessionsTotal) are treated as immutable after
 * creation: if that ever changes, the date-attach skeleton must be
 * recomputed and this contract revisited.
 */
export const lesson = sqliteTable(
	"lesson",
	{
		id: text("id").primaryKey(),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		classId: text("class_id")
			.notNull()
			.references(() => classTable.id, { onDelete: "cascade" }),
		enrollmentId: text("enrollment_id")
			.notNull()
			.references(() => enrollment.id, { onDelete: "cascade" }),
		day: integer("day").notNull(),
		time: text("time").notNull(),
		dur: integer("dur").notNull(),
		/** Occurrence identity yyyy-mm-dd (UTC-anchored); NULL = legacy class. */
		date: text("date"),
		type: text("type").notNull().default("1:1"),
		/**
		 * `upcoming | completed | absent | cancelled | holiday` (TOS-11).
		 * `holiday` = buổi gốc bị Lịch nghỉ chung dời ("Nghỉ lễ — Đã dời
		 * lịch"): không trừ buổi (BR-003), không điểm danh, không sửa/hủy —
		 * cặp gốc→bù sống ở `holiday_session_shift`. Buổi bù là dòng
		 * `upcoming` thường; contract "class fields immutable" không đổi
		 * (không đụng sessionsTotal/startDate/schedule, số buổi không phải
		 * `holiday` vẫn bằng `sessionsTotal`).
		 */
		status: text("status").notNull().default("upcoming"),
		/**
		 * TOS-7 (#440) + #948: trạng thái điểm danh chi tiết — `present | late |
		 * excused_shift | unexcused | excused`. NULL = chưa ghi chi tiết (dòng cũ
		 * hoặc điểm danh 1-click; quy ước hiển thị `NULL + completed` là "Có mặt").
		 * Ánh xạ sang `status` (D2): present/late/unexcused → completed (trừ buổi),
		 * excused/excused_shift → absent (không trừ buổi; riêng `excused_shift`
		 * giới hạn 3 buổi/enrollment và sinh buổi bù cuối khóa tại
		 * `attendance_absence_shift`) — hàm duy nhất `lessonStatusForAttendance` ở
		 * `@teacher-os/api/contracts`.
		 */
		attendance: text("attendance"),
		/** Ghi chú học vụ của giáo viên (≤255). Teacher-only — không bao giờ chiếu vào /api/student. */
		attendanceNote: text("attendance_note"),
		/** Thời điểm buổi học chuyển sang `completed` (dùng so sánh với `feedback_trigger_rule.effective_from` chống spam ngược; NULL với dòng cũ trước 0139 và đặt lại NULL khi đảo về `absent`). */
		completedAt: integer("completed_at", { mode: "timestamp_ms" }),
		topic: text("topic").notNull().default(""),
		zoom: text("zoom").notNull().default(""),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		index("lesson_org_idx").on(table.orgId),
		index("lesson_enrollment_idx").on(table.enrollmentId, table.status),
		index("lesson_class_date_idx").on(table.classId, table.date),
		// Tối ưu truy vấn cron nhắc link buổi học lọc theo ngày [today, tomorrow] và trạng thái upcoming.
		index("lesson_date_status_idx").on(table.date, table.status),
	],
);

/**
 * #948: Liên kết 1-1 giữa buổi gốc vắng trong hạn mức 3 buổi (`excused_shift`)
 * và buổi bù `upcoming` tự động sinh ở cuối khóa cho riêng `enrollmentId` đó.
 * `uniqueIndex` trên `(enrollmentId, makeupDate)` chặn race condition khi hai
 * request vắng dời buổi của cùng học viên chạy song song.
 */
export const attendanceAbsenceShift = sqliteTable(
	"attendance_absence_shift",
	{
		id: text("id").primaryKey(),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		classId: text("class_id")
			.notNull()
			.references(() => classTable.id, { onDelete: "cascade" }),
		enrollmentId: text("enrollment_id")
			.notNull()
			.references(() => enrollment.id, { onDelete: "cascade" }),
		sourceLessonId: text("source_lesson_id")
			.notNull()
			.references(() => lesson.id, { onDelete: "cascade" }),
		makeupLessonId: text("makeup_lesson_id")
			.notNull()
			.references(() => lesson.id, { onDelete: "cascade" }),
		originalDate: text("original_date").notNull(),
		makeupDate: text("makeup_date").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("attendance_absence_shift_source_uq").on(table.sourceLessonId),
		uniqueIndex("attendance_absence_shift_makeup_uq").on(table.makeupLessonId),
		uniqueIndex("attendance_absence_shift_enrollment_makeup_uq").on(
			table.enrollmentId,
			table.makeupDate,
		),
		index("attendance_absence_shift_org_idx").on(table.orgId),
		index("attendance_absence_shift_enrollment_idx").on(
			table.orgId,
			table.enrollmentId,
		),
		index("attendance_absence_shift_class_idx").on(table.orgId, table.classId),
	],
);
