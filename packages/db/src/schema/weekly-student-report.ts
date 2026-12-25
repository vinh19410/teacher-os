import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { organization } from "./organization";

export const WEEKLY_REPORT_DELIVERY_MODES = ["digest", "by_class"] as const;
export type WeeklyReportDeliveryMode =
	(typeof WEEKLY_REPORT_DELIVERY_MODES)[number];

export const WEEKLY_REPORT_TRIGGER_SOURCES = ["cron", "manual"] as const;
export type WeeklyReportTriggerSource =
	(typeof WEEKLY_REPORT_TRIGGER_SOURCES)[number];

export const WEEKLY_REPORT_RUN_STATUSES = [
	"running",
	"sent",
	"partial_failed",
	"failed",
	"skipped",
] as const;
export type WeeklyReportRunStatus = (typeof WEEKLY_REPORT_RUN_STATUSES)[number];

/**
 * Cấu hình báo cáo học tập tuần gửi email giáo viên theo tổ chức (per-org).
 * Tách riêng hoàn toàn khỏi bảng tombstone `workspace_settings` (#321).
 * `recipientEmail = null` => fallback sang `resolveOrgMailSender(db, orgId).replyToEmail`.
 */
export const weeklyStudentReportConfig = sqliteTable(
	"weekly_student_report_config",
	{
		orgId: text("org_id")
			.primaryKey()
			.references(() => organization.id, { onDelete: "cascade" }),
		enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
		/** Email đích tuỳ chỉnh (lowercase, trim, <= 254 ký tự); NULL = fallback owner/teacher. */
		recipientEmail: text("recipient_email"),
		/** Giờ gửi Thứ 7 theo Asia/Ho_Chi_Minh (0..23). Mặc định 18:00 VN. */
		sendHourVn: integer("send_hour_vn").notNull().default(18),
		/** Phút gửi khớp slot cron 10 phút: 0, 10, 20, 30, 40, 50. */
		sendMinuteVn: integer("send_minute_vn").notNull().default(0),
		/** "digest" = gộp toàn org (tự chia lô nếu > 80KB) | "by_class" = dự phòng mở rộng sau v1. */
		deliveryMode: text("delivery_mode")
			.$type<WeeklyReportDeliveryMode>()
			.notNull()
			.default("digest"),
		/** Mốc thời điểm bấm "Gửi ngay" gần nhất — dùng làm atomic CAS cooldown 60s đa isolate. */
		lastManualSendAt: integer("last_manual_send_at", { mode: "timestamp_ms" }),
		updatedByUserId: text("updated_by_user_id").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		index("weekly_student_report_config_schedule_idx").on(
			table.enabled,
			table.sendHourVn,
			table.sendMinuteVn,
		),
		check(
			"weekly_student_report_config_hour_ck",
			sql`${table.sendHourVn} >= 0 AND ${table.sendHourVn} <= 23`,
		),
		check(
			"weekly_student_report_config_minute_ck",
			sql`${table.sendMinuteVn} IN (0, 10, 20, 30, 40, 50)`,
		),
		check(
			"weekly_student_report_config_mode_ck",
			sql`${table.deliveryMode} IN ('digest', 'by_class')`,
		),
	],
);

/**
 * Nhật ký từng lượt chạy / gửi báo cáo học tập tuần cho giáo viên.
 * - Auto-cron Thứ 7: `idempotencyKey = "auto:<weekStartISO>"` (unique theo `(org_id, idempotency_key)`).
 * - Manual send: `idempotencyKey = "manual:<weekStartISO>:<runId>"` (tách biệt hoàn toàn khỏi auto-cron).
 * - Retry: cập nhật trên cùng bản ghi run, tăng nguyên tử `retryCount` & `retryEpoch`
 *   để tách Resend `Idempotency-Key` và chỉ gửi lại các lô chưa `sent`.
 * - `batchesJson` chỉ lưu metadata nhẹ (không lưu HTML thô trong D1).
 */
export const weeklyStudentReportRun = sqliteTable(
	"weekly_student_report_run",
	{
		id: text("id").primaryKey(),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		triggerSource: text("trigger_source")
			.$type<WeeklyReportTriggerSource>()
			.notNull(),
		idempotencyKey: text("idempotency_key").notNull(),
		/** Thứ 2 đầu kỳ theo giờ VN (`yyyy-mm-dd`). */
		weekStartIso: text("week_start_iso").notNull(),
		/** Thứ 7 cuối kỳ theo giờ VN (`yyyy-mm-dd`). */
		weekEndIso: text("week_end_iso").notNull(),
		periodStartAt: integer("period_start_at", {
			mode: "timestamp_ms",
		}).notNull(),
		periodEndAt: integer("period_end_at", { mode: "timestamp_ms" }).notNull(),
		/** Snapshot email đích tại lần gửi gần nhất (hoặc "" khi skipped vì thiếu email). */
		recipientEmail: text("recipient_email").notNull().default(""),
		deliveryMode: text("delivery_mode")
			.$type<WeeklyReportDeliveryMode>()
			.notNull()
			.default("digest"),
		status: text("status")
			.$type<WeeklyReportRunStatus>()
			.notNull()
			.default("running"),
		studentCount: integer("student_count").notNull().default(0),
		attentionCount: integer("attention_count").notNull().default(0),
		batchCount: integer("batch_count").notNull().default(0),
		batchesSent: integer("batches_sent").notNull().default(0),
		/** JSON mảng `WeeklyReportBatchMeta[]`. */
		batchesJson: text("batches_json").notNull().default("[]"),
		/** JSON object `WeeklyReportRunSummary`. */
		summaryJson: text("summary_json").notNull().default("{}"),
		retryCount: integer("retry_count").notNull().default(0),
		/** Tăng nguyên tử mỗi lần retry thủ công để sinh Resend Idempotency-Key mới. */
		retryEpoch: integer("retry_epoch").notNull().default(0),
		/** Lỗi đã sanitize qua `sanitizeDeliveryError(raw).rawError` (<= 500 ký tự). */
		lastError: text("last_error"),
		triggeredByUserId: text("triggered_by_user_id").references(() => user.id, {
			onDelete: "set null",
		}),
		startedAt: integer("started_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		sentAt: integer("sent_at", { mode: "timestamp_ms" }),
		finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("weekly_student_report_run_org_idem_uq").on(
			table.orgId,
			table.idempotencyKey,
		),
		index("weekly_student_report_run_org_created_idx").on(
			table.orgId,
			table.createdAt,
			table.id,
		),
		index("weekly_student_report_run_org_week_idx").on(
			table.orgId,
			table.weekStartIso,
			table.triggerSource,
			table.status,
		),
		// Dùng `updated_at` để lượt retry được gia hạn lease 15 phút mới.
		index("weekly_student_report_run_status_updated_idx").on(
			table.status,
			table.updatedAt,
		),
		check(
			"weekly_student_report_run_source_ck",
			sql`${table.triggerSource} IN ('cron', 'manual')`,
		),
		check(
			"weekly_student_report_run_mode_ck",
			sql`${table.deliveryMode} IN ('digest', 'by_class')`,
		),
		check(
			"weekly_student_report_run_status_ck",
			sql`${table.status} IN ('running', 'sent', 'partial_failed', 'failed', 'skipped')`,
		),
		check(
			"weekly_student_report_run_counts_ck",
			sql`${table.studentCount} >= 0 AND ${table.attentionCount} >= 0 AND ${table.batchCount} >= 0 AND ${table.batchesSent} >= 0 AND ${table.batchesSent} <= ${table.batchCount} AND ${table.retryCount} >= 0 AND ${table.retryEpoch} >= 0`,
		),
	],
);
