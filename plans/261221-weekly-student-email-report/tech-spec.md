# Đặc tả kỹ thuật: Báo cáo học tập hằng tuần của từng học viên gửi email giáo viên mỗi Thứ 7 (`weekly-student-email-report`)

- **Dự án:** Teacher OS (`vinh19410/teacher-os`)
- **Worktree / Nhánh nền:** `/data/projects/teacher-os-feat-weekly-student-email-report` (`feat/weekly-student-email-report`, nền `origin/develop @ 683b8f80` — đã gồm PR #1325 thống kê dạng bài)
- **Ngày đặc tả:** `2026-12-21`
- **Trạng thái:** Đợt 1 (Arch) — Hoàn tất đặc tả kỹ thuật (chưa sửa mã nguồn, chưa chạy migration)
- **Phạm vi file đợt này:** Chỉ tạo tài liệu [tech-spec.md](file:///data/projects/teacher-os-feat-weekly-student-email-report/plans/261221-weekly-student-email-report/tech-spec.md)

> **Yêu cầu gốc (đã che PII):** *"Mỗi cuối tuần (Thứ 7) gửi báo cáo học tập của từng học viên cho giáo viên qua email cấu hình của tổ chức (ví dụ `teacher@example.com`)."*

> **Quy tắc bảo mật PII bắt buộc:**
> - **Tuyệt đối KHÔNG** hardcode địa chỉ email cá nhân thật của giáo viên vào mã nguồn, SQL migration, biến môi trường mẫu, test fixture, E2E spec hay tài liệu này. Toàn bộ ví dụ dùng địa chỉ giả lập (`teacher@example.com`, `owner@example.com`) hoặc placeholder (`<RECIPIENT_EMAIL>`).
> - Email nhận báo cáo được lưu theo từng tổ chức (`per-org`) trong bảng cấu hình riêng, có fallback sang email của `owner`/`teacher` sớm nhất trong tổ chức qua [`resolveOrgMailSender`](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/lib/notifications/org-mail-sender.ts), và giáo viên có thể nhập/chỉnh sửa trực tiếp trên UI.

> **Non-Goals (ranh giới thiết kế):**
> - Không tái sử dụng bảng tombstone `workspace_settings` ([settings.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/db/src/schema/settings.ts)).
> - Không ghi đè hay trộn với bảng `report` ([report.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/db/src/schema/report.ts) — báo cáo phụ huynh Zalo OA), `notification_record` ([notification-record.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/db/src/schema/notification-record.ts) — outbound log gửi học viên với `student_id NOT NULL`), hay `teacher_notification` ([teacher-notification.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/db/src/schema/teacher-notification.ts) — chuông nộp bài realtime in-app).
> - Không đưa dữ liệu tài chính/công nợ/gói buổi (`invoice`, `session_package`) vào báo cáo học vụ tuần để giữ sạch biên phân quyền TOS-17.
> - Không gọi AI để sinh nhận xét tự động — mọi chỉ số và nhãn `"Cần chú ý"` đều **100% deterministic**.
> - Không thêm cron trigger mới trong [alchemy.run.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/infra/alchemy.run.ts) — giữ duy nhất `crons: ["*/10 * * * *"]`.

---

## Tổng quan Quyết định Kiến trúc (ADR)

| Mã | Quyết định | Lý do & Hệ quả |
| --- | --- | --- |
| **ADR-1** | **Tạo 2 bảng mới thuần cộng thêm** (`weekly_student_report_config`, `weekly_student_report_run`) qua migration `0141_weekly_student_email_report.sql`. Không sửa bảng hiện hữu, không tái sử dụng `workspace_settings`. | An toàn deploy-skew 3 pha, tách biệt ngữ nghĩa cấu hình/nhật ký gửi email giáo viên khỏi `report`, `notification_record`, `teacher_notification`. |
| **ADR-2** | **Email nhận per-org, mặc định `enabled = false` (safe opt-in), zero PII trong repo.** Cột `recipient_email` nullable; khi trống sẽ fallback sang `resolveOrgMailSender(db, orgId).replyToEmail` (`membership.role IN ('teacher', 'owner')`, sớm nhất). | Tuân thủ multi-org và quy tắc bảo mật PII; không tự gửi email ngay khi vừa deploy trước khi giáo viên xác nhận bật tính năng. |
| **ADR-3** | **Kỳ báo cáo chuẩn giờ Việt Nam (`Asia/Ho_Chi_Minh`, UTC+7):** từ Thứ 2 `00:00:00+07:00` đến thời điểm gửi Thứ 7 (khoảng nửa mở `[periodStartAt, periodEndAt)`). Tái dùng `mondayOfISO`, `addDaysISO`, `vietnamDateKeyOf`, `vietnamDateTimeMs`, `evaluateAssignmentDeadline` từ [vietnam-date.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/api/src/vietnam-date.ts). | Tránh lệch ngày khi Worker chạy UTC; thống nhất nguồn chân lý thời gian với toàn bộ hệ thống. |
| **ADR-4** | **Aggregation O(1) số vòng truy vấn (không N+1), an toàn D1:** 2 round-trip D1 chính (Query 1 cohort active + 1 `db.batch` gom `lesson`, `class_assignment`, `quiz_attempt` assignment/practice, `vocab_review_log`), cộng tối đa 1 bước lazy fallback `loadFallbackPromptTypesByTestId` cho bài practice legacy thiếu `q.type`. Chunk `inArray ≤ 50`, `≤ 100` bind params/statement, alias tường minh qua `sql<...>.as(...)`. | Giữ độ trễ ổn định trong ngân sách Cloudflare Workers/D1 kể cả khi org có hàng chục lớp và trên 60 học viên; tránh lỗi `Object.keys` trên D1 `db.batch()`. |
| **ADR-5** | **Quy tắc nhãn `"Cần chú ý"` deterministic (`urgent` / `watch` / `ok`), tái dùng ngưỡng PR #1325** (`MIN_RELIABLE_QUESTIONS = 5`, `AT_RISK_ERROR_RATE_PCT = 35`, `AT_RISK_URGENT_ERROR_RATE_PCT = 40` từ [question-type-stats-contracts.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/api/src/question-type-stats-contracts.ts)). Không gắn cờ đỏ theo mức band Writing/Speaking cố định. | Dễ unit test, giải thích được lý do cảnh báo rõ ràng cho giáo viên, tránh báo động oan học viên trình độ nền tảng (vd band 4.5–5.0). |
| **ADR-6** | **Email builder thuần TS** (`packages/api/src/weekly-student-report-email.ts`), HTML `<table role="presentation">` inline CSS + plain-text đầy đủ, tái dùng [email-html.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/api/src/email-html.ts). Tự động phân lô theo ngân sách **`80_000` UTF-8 bytes** (hard ceiling `92_000` bytes < ngưỡng clip ~102KB của Gmail), kèm nhãn `Phần k/N` và ưu tiên nhóm `urgent → watch → ok` lên đầu. | Chống XSS, header injection, BiDi spoofing và mất phần cuối báo cáo do Gmail clip trên org đông học viên. |
| **ADR-7** | **Tích hợp vào trigger duy nhất `*/10 * * * *`** trong [scheduled.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/lib/scheduled.ts), lọc chính xác Thứ 7 + slot 10 phút theo giờ VN, cô lập lỗi với 4 job hiện hữu, `idempotency_key = "auto:<weekStartISO>"` ở DB + `wsr:<runId>:e<epoch>:p<partIndex>` ở Resend, giãn nhịp `sendIntervalMs = 550ms`, ngân sách `25_000ms`, tự thu hồi run kẹt `running > 15m`. | Không vượt giới hạn 5 cron Workers Free, không chạm rate-limit 2 req/s của Resend, không gửi trùng khi Cloudflare retry cùng tick. |
| **ADR-8** | **RBAC độc lập fail-closed** trong [role.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/auth/src/role.ts): `canReadWeeklyReports` (`teacher|owner|admin|class_teacher|ta`) và `canManageWeeklyReports` (`teacher|owner|admin`). Cấm override email đích trên `POST /send-now`. Cooldown 60s bằng **DB-backed atomic CAS** trên `weekly_student_report_config.last_manual_send_at`. Retry chỉ gửi lại lô chưa `sent` với `retry_epoch + 1`. | Ngăn chặn `ta`/`class_teacher` chuyển hướng báo cáo học viên ra email ngoài tổ chức (exfiltration); chống race multi-isolate trên Workers. |
| **ADR-9** | **Truyền `appOrigin` xuống `dispatchScheduledCron`** trong [index.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/index.ts) (hiện chỉ truyền cho `buildApp`, chưa truyền cho handler `scheduled`). | Bảo đảm email phát từ cron luôn có URL tuyệt đối hợp lệ trỏ về `/teacher/students/<studentId>` và `/teacher/weekly-reports`. |
| **ADR-10** | **Tách route riêng `/weekly-reports` (đề xuất mặc định)** khỏi `/reports` (đang bị tắt bởi `PARENT_REPORTS_ENABLED = false` tại [features.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/web/src/lib/features.ts)), đồng bộ [apps/web/src/routes-matcher.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/web/src/routes-matcher.ts) và [apps/lms/src/routes-matcher.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/lms/src/routes-matcher.ts) + test drift guard. | Tránh phá cờ tính năng Zalo OA chưa kết nối và giữ pass các drift guard giữa `apps/web` và `apps/lms`. |

---

## 1. DB Schema & Migration (`0141_weekly_student_email_report.sql`)

### 1.1. Lý do không tái sử dụng bảng hiện hữu

| Bảng hiện hữu | File schema | Lý do KHÔNG tái sử dụng |
| --- | --- | --- |
| `workspace_settings` | [settings.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/db/src/schema/settings.ts) | **TOMBSTONE (#321):** Ghi chú gốc cấm tính năng mới tái sử dụng cho ngữ nghĩa khác; dữ liệu cũ còn template Zalo giáo viên tự sửa. |
| `report` | [report.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/db/src/schema/report.ts) | Thiết kế cho báo cáo phụ huynh từng học viên (`student_id NOT NULL`, kênh metadata Zalo OA), bị kéo vào `/api/kernel` snapshot ([loaders.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/routes/reporting/loaders.ts)) — sẽ làm phình snapshot nếu dùng cho log digest giáo viên. |
| `notification_record` | [notification-record.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/db/src/schema/notification-record.ts) | Outbound log gửi **tới học viên** (`student_id NOT NULL` FK `student.id`). Báo cáo tổng hợp giáo viên là cấp org, không gắn 1 học viên và không thuộc inbox học viên. |
| `teacher_notification` | [teacher-notification.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/db/src/schema/teacher-notification.ts) | Dành cho chuông nộp bài realtime in-app; không có mô hình batch/retry/epoch/run-status hay cấu hình lịch gửi định kỳ. |

### 1.2. Drizzle Schema mới (`packages/db/src/schema/weekly-student-report.ts`)

Tạo file mới `packages/db/src/schema/weekly-student-report.ts` và thêm `export * from "./weekly-student-report";` vào [packages/db/src/schema/index.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/db/src/schema/index.ts).

```ts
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
export type WeeklyReportRunStatus =
	(typeof WEEKLY_REPORT_RUN_STATUSES)[number];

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
		/** Email đích tuỳ chỉnh (lowercase, trim, ≤ 254 ký tự); NULL = fallback owner/teacher. */
		recipientEmail: text("recipient_email"),
		/** Giờ gửi Thứ 7 theo Asia/Ho_Chi_Minh (0..23). Mặc định 18:00 VN. */
		sendHourVn: integer("send_hour_vn").notNull().default(18),
		/** Phút gửi khớp slot cron 10 phút: 0, 10, 20, 30, 40, 50. */
		sendMinuteVn: integer("send_minute_vn").notNull().default(0),
		/** "digest" = gộp toàn org (tự chia lô nếu > 80KB) | "by_class" = tách email theo từng lớp. */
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
		periodStartAt: integer("period_start_at", { mode: "timestamp_ms" }).notNull(),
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
		/** JSON mảng `WeeklyReportBatchMeta[]`: partIndex, partTotal, classId?, className?, studentIds, studentCount, htmlBytes, status, sentAt, lastError. */
		batchesJson: text("batches_json").notNull().default("[]"),
		/** JSON object `WeeklyReportRunSummary`: chỉ số tổng quan nhẹ hiển thị trên bảng lịch sử. */
		summaryJson: text("summary_json").notNull().default("{}"),
		retryCount: integer("retry_count").notNull().default(0),
		/** Tăng nguyên tử mỗi lần retry thủ công để sinh Resend Idempotency-Key mới. */
		retryEpoch: integer("retry_epoch").notNull().default(0),
		/** Lỗi đã sanitize qua `sanitizeDeliveryError(raw).rawError` (≤ 500 ký tự). */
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
		// Dùng `updated_at` (thay vì `started_at`) để lượt retry được gia hạn lease 15 phút mới.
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
```

### 1.3. SQL Migration (`packages/db/src/migrations/0141_weekly_student_email_report.sql`)

Migration tiếp nối `0140_message_template_seed_version.sql` ([0140_message_template_seed_version.sql](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/db/src/migrations/0140_message_template_seed_version.sql)), thuần cộng thêm, định dạng `--> statement-breakpoint` khớp [0139_student_feedback_form.sql](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/db/src/migrations/0139_student_feedback_form.sql) và tương thích [flat-migrations.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/infra/src/flat-migrations.ts).

```sql
CREATE TABLE `weekly_student_report_config` (
	`org_id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`recipient_email` text,
	`send_hour_vn` integer DEFAULT 18 NOT NULL,
	`send_minute_vn` integer DEFAULT 0 NOT NULL,
	`delivery_mode` text DEFAULT 'digest' NOT NULL,
	`last_manual_send_at` integer,
	`updated_by_user_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "weekly_student_report_config_hour_ck" CHECK("weekly_student_report_config"."send_hour_vn" >= 0 AND "weekly_student_report_config"."send_hour_vn" <= 23),
	CONSTRAINT "weekly_student_report_config_minute_ck" CHECK("weekly_student_report_config"."send_minute_vn" IN (0, 10, 20, 30, 40, 50)),
	CONSTRAINT "weekly_student_report_config_mode_ck" CHECK("weekly_student_report_config"."delivery_mode" IN ('digest', 'by_class'))
);
--> statement-breakpoint
CREATE INDEX `weekly_student_report_config_schedule_idx` ON `weekly_student_report_config` (`enabled`,`send_hour_vn`,`send_minute_vn`);
--> statement-breakpoint
CREATE TABLE `weekly_student_report_run` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`trigger_source` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`week_start_iso` text NOT NULL,
	`week_end_iso` text NOT NULL,
	`period_start_at` integer NOT NULL,
	`period_end_at` integer NOT NULL,
	`recipient_email` text DEFAULT '' NOT NULL,
	`delivery_mode` text DEFAULT 'digest' NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`student_count` integer DEFAULT 0 NOT NULL,
	`attention_count` integer DEFAULT 0 NOT NULL,
	`batch_count` integer DEFAULT 0 NOT NULL,
	`batches_sent` integer DEFAULT 0 NOT NULL,
	`batches_json` text DEFAULT '[]' NOT NULL,
	`summary_json` text DEFAULT '{}' NOT NULL,
	`retry_count` integer DEFAULT 0 NOT NULL,
	`retry_epoch` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`triggered_by_user_id` text,
	`started_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`sent_at` integer,
	`finished_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`triggered_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "weekly_student_report_run_source_ck" CHECK("weekly_student_report_run"."trigger_source" IN ('cron', 'manual')),
	CONSTRAINT "weekly_student_report_run_mode_ck" CHECK("weekly_student_report_run"."delivery_mode" IN ('digest', 'by_class')),
	CONSTRAINT "weekly_student_report_run_status_ck" CHECK("weekly_student_report_run"."status" IN ('running', 'sent', 'partial_failed', 'failed', 'skipped')),
	CONSTRAINT "weekly_student_report_run_counts_ck" CHECK("weekly_student_report_run"."student_count" >= 0 AND "weekly_student_report_run"."attention_count" >= 0 AND "weekly_student_report_run"."batch_count" >= 0 AND "weekly_student_report_run"."batches_sent" >= 0 AND "weekly_student_report_run"."batches_sent" <= "weekly_student_report_run"."batch_count" AND "weekly_student_report_run"."retry_count" >= 0 AND "weekly_student_report_run"."retry_epoch" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `weekly_student_report_run_org_idem_uq` ON `weekly_student_report_run` (`org_id`,`idempotency_key`);
--> statement-breakpoint
CREATE INDEX `weekly_student_report_run_org_created_idx` ON `weekly_student_report_run` (`org_id`,`created_at`,`id`);
--> statement-breakpoint
CREATE INDEX `weekly_student_report_run_org_week_idx` ON `weekly_student_report_run` (`org_id`,`week_start_iso`,`trigger_source`,`status`);
--> statement-breakpoint
CREATE INDEX `weekly_student_report_run_status_updated_idx` ON `weekly_student_report_run` (`status`,`updated_at`);
```

Bổ sung mục tương ứng trong `packages/db/src/migrations/meta/_journal.json` (khi triển khai bằng `drizzle-kit generate` hoặc đồng bộ thủ công):
- `idx: 141`, `version: "6"`, `when`: lớn hơn `1797936000000` (entry `0140`), `tag: "0141_weekly_student_email_report"`, `breakpoints: true`.

> **Lưu ý về `weekly_student_report_run_counts_ck`:** Khi thực hiện retry thủ công trên một `run` đã có `batches_json`, giữ nguyên `batch_count` đã chốt để bất biến `batches_sent <= batch_count` không bao giờ vỡ nếu số học viên trong tổ chức thay đổi giữa lần gửi gốc và lần retry (xem chi tiết tại Mục 5.3).

### 1.4. An toàn Deploy-Skew 3 Pha & Tác động `/readyz`

Cơ chế kiểm tra sức khỏe tại [readiness.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/routes/readiness.ts) tính động `REQUIRED_OBJECTS` (mọi bảng + named index) và `REQUIRED_COLUMN_TOTAL` (tổng cột qua `pragma_table_info`) rồi gửi danh sách tên bảng/index dưới dạng **1 bind parameter JSON duy nhất** qua `json_each(...)`. Do đó việc thêm **2 bảng + 5 index** không tăng số lượng bind params của `/readyz` (vẫn là 1).

| Pha | Trạng thái DB & Worker | Hành vi & An toàn |
| --- | --- | --- |
| **Pha 1: Expand (Additive Migration)** | Áp dụng `0141` trước khi Worker mới nhận traffic (Alchemy deploy tự động áp dụng forward-only migration trong [deploy.yml](file:///data/projects/teacher-os-feat-weekly-student-email-report/.github/workflows/deploy.yml)); Worker cũ vẫn phục vụ. | Không `ALTER`/`DROP` bất kỳ bảng cũ nào. Worker cũ không tham chiếu 2 bảng mới → 0 lỗi SQL, `/readyz` của Worker cũ vẫn trả `200 {"ok":true}` (chỉ đếm tập object/column có trong schema cũ). |
| **Pha 2: Activate (Rollout Worker mới + UI + Cron)** | Worker mới chạy song song schema đã có `0141`. | `/readyz` đối chiếu đủ 2 bảng + 5 index + tổng số cột → `200 {"ok":true}`. Do không seed dòng `enabled = true`, mọi org mặc định lazy `enabled = false` → **0 email tự động phát nhầm** ngay sau deploy. |
| **Pha 3: Rollback / Evolve** | Nếu cần rollback Worker cũ (hoặc mở rộng schema v2). | Rollback Worker cũ không cần drop bảng, giữ nguyên lịch sử gửi. Mở rộng sau này (vd thêm cột lọc) chỉ dùng `ALTER TABLE ... ADD COLUMN` nullable hoặc có `DEFAULT` — tuyệt đối không đổi tên/xoá cột khi còn code cũ đọc. |

**Index phục vụ query:**
- `weekly_student_report_config_schedule_idx (enabled, send_hour_vn, send_minute_vn)`: cron Thứ 7 seek trực tiếp đúng tập org đang bật trùng slot 10 phút hiện tại.
- `weekly_student_report_run_org_idem_uq (org_id, idempotency_key)`: cưỡng chế idempotency atomically cho auto-cron (`auto:<weekStartISO>`).
- `weekly_student_report_run_org_created_idx (org_id, created_at, id)`: phân trang `GET /api/weekly-reports/runs` giảm dần không full scan.
- `weekly_student_report_run_org_week_idx (org_id, week_start_iso, trigger_source, status)`: tra cứu nhanh run theo tuần/nguồn và chặn gửi đồng thời.
- `weekly_student_report_run_status_updated_idx (status, updated_at)`: quét thu hồi các run kẹt `running > 15m` mà không quét lịch sử `sent`.

---

## 2. Aggregation Engine (Chống N+1, Tuân thủ Giới hạn D1)

Đặt tại: `apps/server/src/lib/weekly-student-report/aggregate.ts`.

### 2.1. Kỳ báo cáo (`Asia/Ho_Chi_Minh`, UTC+7)

Tái sử dụng trực tiếp [vietnam-date.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/api/src/vietnam-date.ts) (`vietnamDateKeyOf`, `mondayOfISO`, `addDaysISO`, `vietnamDateTimeMs`, `evaluateAssignmentDeadline`).

```ts
export interface WeeklyReportWindow {
	weekStartISO: string; // Thứ 2 (yyyy-mm-dd)
	weekEndISO: string; // Thứ 7 (yyyy-mm-dd) = addDaysISO(weekStartISO, 5)
	effectiveEndDateISO: string; // min(todayVN, weekEndISO) khi xem/gửi giữa tuần
	periodStartAt: Date; // `${weekStartISO}T00:00:00+07:00`
	periodEndAt: Date; // Mốc kết thúc nửa mở [periodStartAt, periodEndAt)
	sundayStartAt: Date; // `${addDaysISO(weekStartISO, 6)}T00:00:00+07:00`
	isPartialWeek: boolean; // true nếu now < sundayStartAt
}
```

Quy tắc `resolveWeeklyReportWindow({ now, weekStartISO? })`:
- **Auto-cron Thứ 7:** `weekStartISO = mondayOfISO(vietnamDateKeyOf(now))`, `periodEndAt = now` (tức Thứ 2 `00:00` → đúng thời điểm gửi Thứ 7, `[periodStartAt, periodEndAt)`).
- **Preview / Manual cho tuần hiện tại** (`weekStartISO === currentMondayISO`): `periodEndAt = new Date(Math.min(now.getTime(), sundayStartMs))`, `isPartialWeek = now.getTime() < sundayStartMs`.
- **Preview / Manual cho tuần quá khứ** (`weekStartISO < currentMondayISO`): `periodEndAt = sundayStartAt` (trọn Thứ 2 `00:00` → hết Thứ 7 `23:59:59.999` giờ VN), `isPartialWeek = false`.
- **Chặn tuần tương lai:** nếu `weekStartISO > currentMondayISO` → trả `400 Bad Request` (`INVALID_WEEK_RANGE`).

> **Quy ước hiển thị khi gửi giữa tuần:** Nếu `isPartialWeek === true` và gửi trước Thứ 7 (vd Thứ 4), email vẫn giữ `weekStartISO`–`weekEndISO` nhưng gắn rõ badge/dòng phụ `"Tạm tính đến HH:MM dd/mm (giờ VN)"` để giáo viên không nhầm là số liệu trọn tuần.

### 2.2. Cohort học viên mục tiêu & xử lý học viên đa lớp

- Một học viên thuộc cohort tuần của `orgId` khi có **ít nhất 1 bản ghi** `enrollment.status = 'active'` gắn với `class.status = 'active'` thuộc `orgId`, và `student.id NOT LIKE 'demo-student:%'`.
- Nếu học viên đang học song song nhiều lớp `active` (vd 2 lớp IELTS + Giao tiếp):
  - **Không nhân đôi** học viên trong `summary.totalStudents` hay chế độ `digest`: mỗi học viên có **đúng 1 thẻ**, kèm mảng `classes: { classId, className, classType }[]` sắp xếp theo `className ASC`.
  - Ở chế độ `by_class`: học viên xuất hiện ở từng lớp mình đang học kèm ghi chú nhỏ `"Học 2 lớp active"` để giáo viên biết bài tự luyện (`practice`) và từ vựng (`vocab_review_log`) là chỉ số cấp học viên (tránh cộng đôi khi đối chiếu tổng org).
- **Loại trừ rõ ràng:** học viên `invited`/`removed`, học viên chỉ thuộc lớp `paused`/`completed`, và `demo-student:*` / `demo-attempt:*`.

### 2.3. Kế hoạch truy vấn O(1) — Kiểm toán Bind Params, Index & Alias D1

Toàn bộ aggregation chạy trong **O(1) vòng round-trip D1** (KHÔNG vòng lặp query theo từng học viên hay từng lớp):
1. **Round-trip 1:** Query 1 (Cohort). Nếu rỗng → dừng sớm trả `totalStudents = 0` (`NO_ACTIVE_STUDENTS` / `skipped`).
2. **Round-trip 2:** 1 lời gọi `db.batch([...])` gom Query 2, 3, 4A, 4B, 5 (mỗi query chunk `inArray` theo `D1_IN_ARRAY_CHUNK = 50`; nếu org cực lớn sinh `> 20` statement thì cắt `db.batch` thành các đợt `≤ 20` statement để giữ bộ nhớ Worker thấp).
3. **Round-trip 3 (Lazy, chỉ khi cần):** chỉ chạy khi phát hiện `quiz_attempt` `mode = 'practice'` legacy thiếu `q.type` và `testId !== null` — gọi trực tiếp `loadFallbackPromptTypesByTestId` từ [question-type-stats-service.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/lib/question-type-stats-service.ts).

| # | Truy vấn | Bảng & JOIN | Điều kiện lọc chính | Index hiện hữu tận dụng | Bind params / chunk | Alias D1 bắt buộc (`sql<...>.as(...)`) |
| --- | --- | --- | --- | --- | --- | --- |
| **Q1** | Active Cohort | `enrollment` ⋈ `class` (`status='active'`) ⋈ `student` (`NOT LIKE 'demo-student:%'`) | `enrollment.org_id = ?`, `enrollment.status = 'active'` | `enrollment_org_idx (org_id)` + PK lookup `class`, `student` | **4** | `enr_id`, `cls_id`, `cls_name`, `cls_type`, `stu_id`, `stu_name` |
| **Q2** | Buổi học & Điểm danh tuần | `lesson` | `org_id = ?`, `class_id IN (≤50)`, `date >= ?`, `date <= ?` | `lesson_class_date_idx (class_id, date)` | **≤ 53** (`3 + 50`) | `lsn_id`, `lsn_class_id`, `lsn_enrollment_id`, `lsn_date`, `lsn_time`, `lsn_dur`, `lsn_status`, `lsn_attendance`, `lsn_attendance_note` |
| **Q3** | Bài tập có hạn trong tuần (BTVN + Self Study Plan) | `class_assignment` ⋈ `class_assignment_target` LEFT JOIN `class_study_pack` | `org_id = ?`, `class_id IN (≤50)`, `((due_at >= ? AND due_at < ?) OR (due_at IS NULL AND due >= ? AND due <= ?))` | `class_assignment_class_idx (class_id)` + `class_assignment_target_assignment_idx (assignment_id)` | **≤ 57** (`7 + 50`) | `ca_id`, `ca_class_id`, `ca_title`, `ca_due`, `ca_due_at`, `ca_available_at`, `ca_pack_id`, `cat_student_id`, `cat_submitted_at`, `csp_status`, `csp_cancelled_at` |
| **Q4A** | Bài đã nộp `mode='assignment'` | `quiz_attempt` ⋈ `class_assignment` ⋈ `assignment_prompt` ⋈ `class` | `org_id = ?`, `student_id IN (≤50)`, `mode='assignment'`, `status='submitted'`, `submitted_at >= ?`, `submitted_at < ?`, `id NOT LIKE 'demo-attempt:%'`, `LIMIT 501` | `quiz_attempt_student_mode_idx (org_id, student_id, mode, submitted_at)` (range seek trực tiếp) | **≤ 57** (`7 + 50`) | `attempt_id`, `test_id`, `student_id`, `submitted_at`, `class_id`, `class_name`, `assignment_title`, `prompt_skill`, `prompt_type`, `writing_part`, `class_type` |
| **Q4B** | Bài đã nộp `mode='practice'` | `quiz_attempt` LEFT JOIN `assignment_test` | `org_id = ?`, `student_id IN (≤50)`, `mode='practice'`, `status='submitted'`, `submitted_at >= ?`, `submitted_at < ?`, `id NOT LIKE 'demo-attempt:%'`, `LIMIT 501` | `quiz_attempt_student_mode_idx (org_id, student_id, mode, submitted_at)` | **≤ 57** (`7 + 50`) | `attempt_id`, `test_id`, `student_id`, `submitted_at`, `test_title`, `test_skill` |
| **Q5** | Ôn tập từ vựng (SQL `GROUP BY`) | `vocab_review_log` | `student_id IN (≤50)`, `reviewed_at >= ?`, `reviewed_at < ?`, `GROUP BY student_id` | `vocab_review_log_student_reviewed_idx (student_id, reviewed_at)` | **≤ 52** (`2 + 50`) | `vrl_student_id`, `total_reviews`, `good_reviews`, `new_words_learned`, `unique_cards`, `total_duration_ms` |
| **Q4C** | *(Lazy)* Fallback prompt type cho practice legacy thiếu `q.type` | Tái dùng `loadFallbackPromptTypesByTestId` | `test_id IN (≤50)` + `assignment_prompt.org_id = ?` | `assignment_test_part_test_part_unique` | **≤ 51** | `part_test_id`, `part_prompt_type` |

**Lưu ý tối ưu cột & bộ nhớ D1:**
- Ở **Q4A / Q4B**, **tuyệt đối không select** cột payload nặng: `essay`, `passage`, `transcript`, `option_bank_snapshot`, `grade_feedback`, `media_key`, `feedback_audio_key`. Chỉ select `questions_snapshot`, `answers` (cần để `gradeQuiz` tính đúng/sai/bỏ trống + dạng bài yếu), `grade_scores`, `grade_scale`, `graded_at`.
- Ở **Q5**, `vocab_review_log` gom hoàn toàn trên SQLite/D1 (`COUNT(*)`, `SUM(CASE WHEN grade = 'good' THEN 1 ELSE 0 END)`, `COUNT(DISTINCT CASE WHEN session_kind = 'learn' THEN card_id END)`, `COUNT(DISTINCT card_id)`, `COALESCE(SUM(duration_ms), 0)`) → tối đa 1 row/học viên trả về Worker.
- Nếu tổng số `quiz_attempt` ở Q4A hoặc Q4B vượt `MAX_WEEKLY_ATTEMPTS_SCAN = 500` (query `LIMIT 501`), đặt `truncated = true`, giữ 500 attempt mới nhất và hiển thị cảnh báo minh bạch trên preview & email footer (`"Dữ liệu quiz tuần được giới hạn 500 bài nộp gần nhất"`).
- **Guard trên Q3 (`class_assignment`):** tái sử dụng đúng logic lọc từ [daily-deadline-reminder.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/lib/notifications/daily-deadline-reminder.ts#L172-L185):
  - Bỏ qua bài có `availableAt !== null && availableAt.getTime() >= periodEndMs` (chưa mở trong kỳ báo cáo).
  - Bỏ qua bài Study Pack có `studyPackStatus === 'cancelled'` khi `availableAt === null || studyPackCancelledAt === null || availableAt.getTime() > studyPackCancelledAt.getTime()`.
  - Loại bản ghi `class_assignment_target` của học viên không nằm trong active cohort của lớp đó.
  - Cross-check thêm tập `submittedAssignmentKeys` (`${studentId}\0${assignmentId}`) từ Q4A để phòng trường hợp nộp bài ghi ở `quiz_attempt` nhưng `class_assignment_target.submitted_at` trễ.
- **Mapping điểm danh ở Q2 (`lesson`):**
  - Chỉ tính các dòng `lesson.enrollmentId` thuộc active cohort; bỏ qua `status IN ('holiday', 'cancelled')` khỏi mẫu số chuyên cần.
  - Dựa theo [contracts.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/api/src/contracts.ts#L2521-L2547):
    - `present` (hoặc `status = 'completed' && attendance IS NULL`) → `presentCount += 1`
    - `late` → `lateCount += 1`
    - `unexcused` → `unexcusedCount += 1`
    - `excused_shift` → `excusedShiftCount += 1`
    - `excused` (hoặc `status = 'absent' && attendance IS NULL`) → `excusedCount += 1`
    - `status = 'upcoming'`: nếu `vietnamSessionEndMs(date, time, dur)` đã nhỏ hơn `periodEndAt.getTime()` → `unmarkedCount += 1` (chưa điểm danh); ngược lại → `upcomingRemainingCount += 1`.
  - `scheduledCount = presentCount + lateCount + unexcusedCount + excusedShiftCount + excusedCount + unmarkedCount`.
  - `attendanceRate = scheduledCount > 0 ? Math.round(((presentCount + lateCount) / scheduledCount) * 1000) / 10 : null`.
  - Lưu tối đa 2 `attendanceNote` gần nhất (đã `sanitizeInlineText(..., "", 120)`).

### 2.4. Tái sử dụng helper từ `question-type-stats-service.ts` (PR #1325)

Trong Đợt 2 (Impl), chỉ cần `export` các helper đã có sẵn trong [question-type-stats-service.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/lib/question-type-stats-service.ts) (không đổi hành vi `/api/analytics/question-types`):
- `D1_IN_ARRAY_CHUNK` (`50`), `chunkArray`
- `safeParseQuestionsSnapshot`, `safeParseAnswersStrict`
- `loadFallbackPromptTypesByTestId`
- Tách thêm pure helper `evaluateAutoGradableAttempt` dùng chung `isShadowingQuiz`, `inferQuestionTypes`, `inferSkillFromQuestionTypes`, `isAutoGradableSkill`, `gradeQuiz` và `canonicalizeQuestionStatType`.

Bổ sung tính điểm Writing/Speaking (và phần Writing của bài Hybrid qua `hasGradableTask` / `essayTaskOf` trong [ielts-band.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/api/src/lib/ielts-band.ts)):
- Đã chấm (`gradedAt !== null && gradeScores !== null`): lấy thang điểm bằng `gradeScaleOf({ scale: row.gradeScale })`, tính điểm tổng qua `overallScoreForScale(scores, scale)` và nhãn hiển thị qua `formatOverallGradeBadge(score, scale)` (vd `"Band 6.5"` hoặc `"78/100"`).
- Chưa chấm (`gradedAt === null`): tăng `pendingGradingCount += 1`.
- Với mỗi học viên, tính **Top 2 dạng bài yếu nhất trong tuần** từ các câu tự chấm có `incorrectCount > 0`, sort theo `incorrectCount DESC, errorRate DESC, totalQuestions DESC, skill ASC, label ASC`, gắn nhãn tiếng Việt bằng `questionStatTypeLabel`.

### 2.5. Quy tắc nhãn `"Cần chú ý"` (100% Deterministic)

Đặt hàm thuần `evaluateStudentWeeklyAttention(metrics)` tại `packages/api/src/weekly-student-report-contracts.ts` để cả server, preview API lẫn unit test dùng chung 1 nguồn chân lý. Tái sử dụng hằng số từ [question-type-stats-contracts.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/api/src/question-type-stats-contracts.ts):
- `MIN_RELIABLE_QUESTIONS = 5`
- `AT_RISK_ERROR_RATE_PCT = 35`
- `AT_RISK_URGENT_ERROR_RATE_PCT = 40`

| Mức | Mã lý do (`WeeklyAttentionReasonCode`) | Điều kiện kích hoạt | Nhãn hiển thị ngắn (VI) |
| --- | --- | --- | --- |
| **`urgent`** (Cần chú ý ngay) | `unexcused_absence` | `attendance.unexcusedCount >= 1` | `Vắng không bù (${n} buổi)` |
| **`urgent`** | `overdue_assignments_high` | `assignments.overdueUnsubmittedCount >= 2` | `Quá hạn chưa nộp (${n} bài)` |
| **`urgent`** | `low_accuracy_urgent` | `objectiveQuiz.totalQuestions >= 5 && objectiveQuiz.errorRate >= 40` | `Tỉ lệ sai cao (${errorRate}%)` |
| **`watch`** (Cần theo dõi) | `excused_absence_multiple` | `(attendance.excusedCount + attendance.excusedShiftCount) >= 2` | `Nghỉ có phép/dời buổi (${n} buổi)` |
| **`watch`** | `overdue_assignment_one` | `assignments.overdueUnsubmittedCount === 1` | `Quá hạn chưa nộp (1 bài)` |
| **`watch`** | `late_submissions` | `assignments.submittedLateCount >= 2` | `Nộp trễ (${n} bài)` |
| **`watch`** | `low_accuracy_watch` | `objectiveQuiz.totalQuestions >= 5 && objectiveQuiz.errorRate >= 35` | `Tỉ lệ sai cần lưu ý (${errorRate}%)` |
| **`watch`** | `zero_weekly_activity` | `(attendance.scheduledCount > 0 || assignments.dueCount > 0) && attempts.totalSubmitted === 0 && vocab.totalReviews === 0` | `Chưa phát sinh hoạt động học tuần` |
| **`ok`** | *(không có)* | Không khớp điều kiện nào ở trên | `Ổn định` |

> **Cố ý KHÔNG gắn cờ `"Cần chú ý"` theo điểm Band Writing/Speaking cố định** (vd `< 5.5`): tránh cảnh báo sai đối với học viên đang ở khoá Foundation/Beginner có mục tiêu 5.0–5.5.

**Thứ tự sắp xếp học viên xác định (deterministic):**
1. `attentionRank` (`urgent = 0`, `watch = 1`, `ok = 2`) tăng dần
2. `attentionReasons.length` giảm dần
3. `assignments.overdueUnsubmittedCount` giảm dần
4. `objectiveQuiz.errorRate ?? -1` giảm dần
5. `studentName.localeCompare(other.studentName, "vi", { sensitivity: "base" })`
6. `studentId.localeCompare(other.studentId)`

---

## 3. Email Delivery & Sizing Strategy

### 3.1. Module Renderer thuần TS (`packages/api/src/weekly-student-report-email.ts`)

Đặt toàn bộ hàm render HTML & plain-text trong `packages/api` (không phụ thuộc Node hay Workers API) để chạy mượt trên cả Cloudflare Workers, Node test và client preview (nếu cần). Tái dùng [email-html.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/api/src/email-html.ts) (`escapeEmailHtml`, `sanitizeSingleLine`, `hasControlChars`, `isSafeEmailUrl`, `EMAIL_FONT_STACK`, `DEFAULT_BRAND_NAME`). Export thêm `DARK_MODE_RULES` từ `email-html.ts` để giữ đồng bộ màu dark mode với email học phí/khai giảng.

**Cấu trúc nội dung 1 email (tối ưu cho giáo viên đọc lướt trên di động/desktop trong < 30 giây):**
1. **Header thương hiệu:** tên org (`orgName`), tên thương hiệu (`BRAND_NAME`), nhãn kỳ báo cáo (`21/12 – 26/12/2026`, kèm `(Tạm tính đến HH:MM dd/mm)` nếu `isPartialWeek`), badge `Phần k/N` nếu chia lô.
2. **Bảng KPI tổng quan (chỉ in đầy đủ ở Phần 1; Phần 2..N in 1 dòng tóm tắt để tiết kiệm byte):**
   - Tổng học viên active · Cần chú ý (`urgent` / `watch`) · Tỉ lệ chuyên cần chung · Bài đã nộp / đến hạn · Tổng lượt ôn từ vựng · Bài Writing/Speaking chờ chấm.
3. **Danh sách từng học viên (sắp `urgent → watch → ok`):**
   - Dòng 1: Tên học viên (link tới `/teacher/students/<id>` nếu `appOrigin` hợp lệ) + Lớp active + Badge mức chú ý (`Cần chú ý ngay` / `Cần theo dõi` / `Ổn định`).
   - Dòng 2: Các lý do `"Cần chú ý"` (nếu có) + ghi chú điểm danh gần nhất (tối đa 2 ghi chú, ≤ 120 ký tự).
   - Dòng 3 (lưới/cột compact): `Chuyên cần` (`có mặt/tổng buổi`, tách trễ/vắng/chưa điểm danh) · `Bài tập` (`nộp/đến hạn`, tách trễ/quá hạn) · `Quiz tự chấm` (`đúng/tổng`, `% đúng`, Top 2 dạng sai nhiều nhất) · `W/S` (`điểm gần nhất` hoặc `chờ chấm`) · `Từ vựng` (`lượt ôn`, `từ mới`).
4. **Footer:** nút CTA mở màn lịch sử/báo cáo tuần (`/teacher/weekly-reports`) + chú thích `"Dữ liệu tự động tổng hợp từ Teacher OS theo múi giờ Việt Nam (UTC+7)"` + cảnh báo nếu `truncated === true` hoặc có `excludedCorruptAttempts > 0`.

### 3.2. Ma trận phòng thủ XSS, Header Injection & Webmail Compatibility

| Bề mặt | Cơ chế phòng thủ bắt buộc |
| --- | --- |
| **Email headers (`subject`, `to`, `replyTo`, `fromName`)** | Qua `sanitizeSingleLine` (loại `\r`, `\n`, `\0`, `0x00–0x1F`, `0x7F`, `0x80–0x9F`, BiDi override `U+202A–202E`, `U+2066–2069`). Ở tầng server có thể tái dùng [`sanitizeInlineText`](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/lib/notifications/teacher-submission-notify.ts#L20-L56) cho dữ liệu động trước khi đóng gói. Giới hạn độ dài khớp [mailer.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/auth/src/mail/mailer.ts): `subject ≤ 250`, `fromName ≤ 200`, `to/replyTo ≤ 254`. |
| **Địa chỉ email nhận (`recipientEmail`)** | Regex nghiêm ngặt (không khoảng trắng, 1 ký tự `@`, domain hợp lệ, không control chars, ≤ 254 ký tự), normalize `trim().toLowerCase()`. |
| **Nội dung HTML (`studentName`, `className`, `attendanceNote`, `weakestTypeLabel`)** | 100% text node và attribute qua `escapeEmailHtml` (`&`, `<`, `>`, `"`, `'`). Cấm hoàn toàn chèn raw HTML từ ghi chú/tên lớp/tên học viên. |
| **Liên kết (`<a href="...">`)** | Xây bằng `encodeURIComponent(studentId)` trên `appOrigin` đã xác thực qua `isSafeEmailUrl` (chỉ nhận `http://` hoặc `https://`, cấm `javascript:`, `data:`, `//`, whitespace, control chars). Nếu `appOrigin` rỗng/không hợp lệ → bỏ thẻ `<a>` thay vì render link tương đối hỏng trong email client. |
| **Tương thích Webmail** | 100% `<table role="presentation">` + inline CSS, `max-width: 640px`, 0 `<script>`, 0 `<iframe>`, 0 CSS flexbox/grid, 0 ảnh base64/remote (tránh bị Gmail chặn ảnh). Kèm `@media (prefers-color-scheme: dark)` và `[data-ogsc]` cho Apple Mail / Outlook / Gmail dark mode. |
| **Plain-text parity** | Luôn sinh song song `text` đầy đủ thông tin (tổng quan + từng học viên + URL đầy đủ dạng text) cho mail client thuần text và bộ lọc anti-spam. |

### 3.3. Xử lý giới hạn Gmail Clip (~102KB) — Thuật toán Phân lô Xác định

Gmail tự động cắt bỏ (`[Message clipped]`) phần HTML vượt xấp xỉ `102KB` (`104_448` bytes). Với tiếng Việt có dấu, quoted-printable còn làm phình kích thước MIME khi truyền tải; vì vậy đặt biên an toàn rộng:

- `GMAIL_CLIP_TARGET_HTML_BYTES = 80_000` (đo bằng `new TextEncoder().encode(html).byteLength`).
- `GMAIL_CLIP_HARD_CEILING_BYTES = 92_000` (assertion cứng trong unit test).
- `COMPACT_STUDENT_THRESHOLD = 40` (khi danh sách trong email > 40 học viên, chuyển sang kiểu dòng compact rút gọn padding/label nhưng vẫn giữ đủ 100% số liệu từng học viên).
- Mỗi block học viên cap cứng độ dài chuỗi phụ (`classNames ≤ 3` lớp + `"+k"`, `attendanceNotes ≤ 2` × `120` ký tự) để 1 block luôn `< 4_000` bytes.

**Thuật toán Greedy Byte-Budget Bin Packing:**
1. **Chế độ `digest` (mặc định):**
   - Dùng danh sách học viên đã sắp `urgent → watch → ok`.
   - Tính sẵn byte của khung shell + header + KPI (`part1BaseBytes`) và khung shell rút gọn cho các phần tiếp theo (`continuationBaseBytes`).
   - Duyệt từng học viên `i`: cộng `blockBytes[i]` vào lô hiện tại nếu `currentBytes + blockBytes[i] <= 80_000`; nếu vượt (và lô hiện tại đã có ≥ 1 học viên) thì đóng lô, mở lô mới.
   - Sau khi biết tổng `N = batches.length`, điền nhãn `Phần k/N` vào subject và banner, sau đó kiểm tra lại kích thước thật `byteLength(html) <= 92_000`.
2. **Chế độ `by_class`:**
   - Gom học viên theo từng lớp `active` (`className ASC`, `classId ASC`).
   - Áp dụng cùng thuật toán bin packing bên trong từng lớp nếu 1 lớp quá đông vượt `80_000` bytes (subject gắn tên lớp + `(Phần k/N)`).
3. **Định danh rõ ràng khi `partTotal > 1`:**
   - Subject (`digest`): `[Báo cáo tuần 21/12–26/12] (Phần 1/2) 80 học viên · 6 cần chú ý`
   - Banner đầu email: `Phần 1/2 · Học viên 1–45 / 80 (nhóm Cần chú ý được xếp lên đầu)`

### 3.4. Pacing Resend (`sendIntervalMs = 550ms`) & Ngân sách Cloudflare Worker

- Tái dùng chuẩn pacing từ [daily-deadline-reminder.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/lib/notifications/daily-deadline-reminder.ts#L41) và [emit.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/lib/notifications/emit.ts#L7):
  - `DEFAULT_WEEKLY_REPORT_SEND_INTERVAL_MS = 550` ms giữa 2 lần `mailer.send(...)` liên tiếp (tính xuyên suốt cả các lô trong 1 org lẫn giữa các org liên tiếp trong cùng tick cron) để tôn trọng giới hạn **2 req/s của Resend**. Unit/E2E test inject `0`.
- **Khóa `Idempotency-Key` gửi provider ([mailer.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/auth/src/mail/mailer.ts)):**
  - `wsr:${runId}:e${retryEpoch}:p${partIndex}` (độ dài tối đa ~55 ký tự, nhỏ hơn nhiều trần 255 ký tự).
  - Trong cùng một `retryEpoch`, retry provider/tick không gửi trùng. Khi giáo viên bấm Retry thủ công, `retryEpoch` tăng `+1` atomically để vượt cache 24h (`409`) của Resend khi đổi email đích.
- **Timeout mỗi email:** `10_000` ms trên cron/background (`ctx.waitUntil`), `5_000` ms trên đường manual sync (kế thừa sẵn retry 1 lần khi 429/5xx trong `createResendMailer`).
- **Ngân sách wall-clock cron:** `WEEKLY_REPORT_CRON_BUDGET_MS = 25_000` ms. Trước khi bắt đầu org tiếp theo hoặc lô tiếp theo, kiểm tra `elapsed >= budgetMs` thì dừng sạch.
- **Cập nhật tiến độ theo từng lô (crash-safe):** ngay sau mỗi lần `mailer.send` thành công/lỗi của lô `p`, ghi nguyên tử `batches_json`, `batches_sent`, `updated_at` vào D1. Nếu Worker bị kill đột ngột ở lô 3/5, lô 1–2 đã được ghi nhận `sent` nên lần retry sau chỉ gửi lô 3–5.
- **Đường gửi thủ công (`POST /send-now`, `POST /runs/:runId/retry`):**
  - `pendingBatches <= 3` (hoặc không có `runInBackground` trong test) → await đồng bộ, trả `200 OK` kèm kết quả thật.
  - `pendingBatches > 3` và có `runInBackground` (`ctx.waitUntil`) → trả `202 Accepted` kèm `{ runId, status: "running", batchCount }` để UI poll `GET /api/weekly-reports/runs`.

---

## 4. Cron Integration & Vận hành sạch (Zero PII)

### 4.1. Ghép vào `dispatchScheduledCron` (`*/10 * * * *`)

- **KHÔNG** thay đổi `crons: ["*/10 * * * *"]` trong [alchemy.run.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/infra/alchemy.run.ts#L254).
- **Wiring `appOrigin` trong [index.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/index.ts):** tách `const appOrigin = appendPathPrefix(parseCORSOrigins(env.CORS_ORIGIN)[0], "/teacher");` ra module scope ngay cạnh `studentOrigin` (hiện đang nằm inline ở dòng 261 trong `buildApp`), truyền xuống cả `buildApp(...)` lẫn `dispatchScheduledCron(...)`.
- **Mở rộng `ScheduledDispatchDeps` trong [scheduled.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/lib/scheduled.ts):**
  - Thêm `appOrigin?: string`
  - Thêm `runWeeklyStudentReport?: typeof runWeeklyStudentReportCron`
- **Thứ tự thực thi trên nhánh `ZOOM_RECORDING_SYNC_CRON` (`"*/10 * * * *"`):**
  1. `isDailyDeadlineReminderWindow(now())` → `executeDailyReminder` *(06:00 VN hằng ngày)*
  2. `executeSessionLinkReminder` *(mỗi 10 phút)*
  3. **`isVietnamSaturday(now())` → `executeWeeklyStudentReport`** *(chỉ query DB khi Thứ 7 giờ VN; bọc `try/catch`, ghi `firstError ??= error`, log lỗi qua `sanitizeDeliveryError(message).rawError`)*
  4. `executeStuckNotificationRecovery` *(mỗi 10 phút)*
  5. `runZoomSync` *(luôn sau cùng để tải video nặng không làm gián đoạn email)*
- **Lazy mailer resolution:** chỉ gọi `resolveMailer(...)` khi đã tìm thấy ≥ 1 org đến giờ gửi và có lô cần gửi (giữ 0 log thừa trên các tick nhàn rỗi).

### 4.2. Cửa sổ Thứ 7 + slot 10 phút (`Asia/Ho_Chi_Minh`) & Idempotency

```ts
export function resolveVietnamWallClock(date: Date): {
	dateISO: string; // yyyy-mm-dd theo giờ VN
	weekday: number; // 0 = CN, ..., 6 = Thứ 7
	hour: number; // 0..23
	minute: number; // 0..59
	slotMinute: 0 | 10 | 20 | 30 | 40 | 50;
}
```
Dùng `Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })` (chú ý `hourCycle: "h23"` tránh `"24"` lúc nửa đêm); tính `weekday` từ `new Date(\`${dateISO}T00:00:00Z\`).getUTCDay()`.

**Bảng kiểm chứng mốc thời gian biên (UTC → VN):**

| Thời điểm UTC | Giờ VN (UTC+7) | `weekday` | `hour:slotMinute` | Hành vi cron |
| --- | --- | --- | --- | --- |
| Thứ 6 `16:59:59Z` | Thứ 6 `23:59:59` | `5` | `23:50` | Bỏ qua (0 query DB). |
| Thứ 6 `17:00:00Z` | Thứ 7 `00:00:00` | `6` | `00:00` | Khớp org đặt `00:00`. |
| Thứ 7 `11:00:00Z` | Thứ 7 `18:00:00` | `6` | `18:00` | Khớp org mặc định `18:00`. |
| Thứ 7 `11:04:30Z` *(jitter)* | Thứ 7 `18:04:30` | `6` | `18:00` | Vẫn khớp slot `18:00`, unique DB chặn gửi trùng. |
| Thứ 7 `11:10:00Z` | Thứ 7 `18:10:00` | `6` | `18:10` | Không chạy lại org slot `18:00`. |
| Thứ 7 `16:59:00Z` | Thứ 7 `23:59:00` | `6` | `23:50` | Khớp org đặt `23:50`. |
| Thứ 7 `17:00:00Z` | Chủ Nhật `00:00:00` | `0` | `00:00` | Bỏ qua (0 query DB). |

**Quy trình idempotent cho mỗi org trong `runWeeklyStudentReportCron`:**
1. Thu hồi run kẹt: `UPDATE weekly_student_report_run SET status = CASE WHEN batches_sent > 0 THEN 'partial_failed' ELSE 'failed' END, last_error = 'Quá thời gian xử lý khi gửi báo cáo', finished_at = :now, updated_at = :now WHERE status = 'running' AND updated_at <= :now - 15*60*1000` (tận dụng `weekly_student_report_run_status_updated_idx`).
2. Query config đến hạn: `SELECT ... FROM weekly_student_report_config WHERE enabled = 1 AND send_hour_vn = :hour AND send_minute_vn = :slotMinute ORDER BY org_id ASC`. Nếu rỗng → return sớm (không resolve mailer).
3. Với mỗi org:
   - Claim slot bằng `INSERT INTO weekly_student_report_run (..., trigger_source='cron', idempotency_key='auto:<weekStartISO>', status='running') ON CONFLICT (org_id, idempotency_key) DO NOTHING RETURNING id`.
   - Nếu trả 0 dòng → tuần này đã chạy auto-cron (kể cả khi retry tick hoặc giáo viên đổi giờ gửi sau khi đã gửi) → **skip an toàn, 0 email trùng**.
   - Resolve `recipientEmail`: ưu tiên `config.recipientEmail?.trim()`, fallback `resolveOrgMailSender(db, orgId).replyToEmail`. Nếu vẫn trống → cập nhật run `status = 'skipped'`, `last_error = 'Thiếu email nhận báo cáo'`.
   - Aggregate dữ liệu tuần. Nếu `studentCount === 0` → cập nhật `status = 'skipped'`, `last_error = 'Không có học viên đang học trong tuần'`.
   - Build & phân lô email (`digest` hoặc `by_class`). Lưu trước `batch_count`, `batches_json` (tất cả `status: 'pending'`), `student_count`, `attention_count`, `summary_json`.
   - Nếu thiếu mailer → cập nhật `status = 'failed'`, `last_error = 'Hệ thống gửi email chưa sẵn sàng'`.
   - Gửi tuần tự từng lô (pacing `550ms`, cập nhật `batches_json` + `batches_sent` sau từng lô). Chốt trạng thái cuối: `sent` (tất cả ok), `partial_failed` (`0 < batchesSent < batchCount`), hoặc `failed` (`batchesSent === 0`).

> **Cô lập lỗi giữa các org:** bọc từng org trong `try/catch`, lưu `firstError ??= err`; kết thúc tất cả org rồi mới `throw firstError` để Cloudflare Cron telemetry ghi nhận cảnh báo mà không chặn các org khác.

### 4.3. Phương án Seed, Env & Runbook vận hành sạch (ZERO PII trong repo)

- **Không thêm biến env chứa email thật** vào [alchemy.run.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/infra/alchemy.run.ts) hay GitHub vars vì hệ thống lưu cấu hình per-org trong DB.
- **Cách kích hoạt chuẩn (khuyến nghị):** Sau khi deploy, giáo viên mở trang cấu hình báo cáo tuần, nhập email nhận (ví dụ `teacher@example.com`), chọn giờ Thứ 7, bật công tắc, bấm **Lưu** và **Gửi ngay** để kiểm chứng hộp thư thật.
- **Runbook Operator D1 (khi cần cấu hình sẵn ngoài repo):**

```bash
# Thay <DB_NAME>, <ORG_ID>, <RECIPIENT_EMAIL> bằng giá trị thật tại runtime — KHÔNG commit vào repo
npx wrangler d1 execute <DB_NAME> --remote --command "
INSERT INTO weekly_student_report_config (
  org_id, enabled, recipient_email, send_hour_vn, send_minute_vn, delivery_mode
) VALUES (
  '<ORG_ID>', 1, '<RECIPIENT_EMAIL>', 18, 0, 'digest'
)
ON CONFLICT(org_id) DO UPDATE SET
  enabled = 1,
  recipient_email = excluded.recipient_email,
  send_hour_vn = excluded.send_hour_vn,
  send_minute_vn = excluded.send_minute_vn,
  delivery_mode = excluded.delivery_mode,
  updated_at = cast(unixepoch('subsecond') * 1000 as integer);
"
```

- **Checklist hạ tầng gửi mail ([mail-factory.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/lib/mail-factory.ts)):**
  - **Production:** xác nhận `MAILER_IMPL=resend`, `RESEND_API_KEY` hợp lệ và `MAIL_FROM` thuộc domain đã verify trên Resend. Nếu dùng hybrid Cloudflare Email Service (`EMAIL` binding), kiểm tra `CLOUDFLARE_EMAIL_FROM` và thêm email đích vào `CLOUDFLARE_EMAIL_VERIFIED_ADDRESSES` (hoặc để fallback sang Resend khi `fallbackOnCloudflareError: impl === "resend"`).
  - **Staging:** thường chạy `MAILER_IMPL=log` — chỉ ghi log console, không gửi mail ra ngoài (và không lỗi nếu không cấu hình Resend).

---

## 5. API Contracts (`packages/api`) & Server Routes (`apps/server`)

### 5.1. Shared Contracts (`packages/api/src/weekly-student-report-contracts.ts`)

Tự động export thành `@teacher-os/api/weekly-student-report-contracts` qua [packages/api/package.json](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/api/package.json).

**Hằng số & Error codes:**
```ts
export const WEEKLY_REPORT_MANUAL_COOLDOWN_MS = 60_000;
export const WEEKLY_REPORT_MAX_MANUAL_RETRIES = 5;
export const WEEKLY_REPORT_MAX_RETRY_AGE_DAYS = 30;
export const WEEKLY_REPORT_STUCK_RUNNING_MS = 15 * 60_000;
export const WEEKLY_REPORT_RUNS_PAGE_SIZE = 20;
export const WEEKLY_REPORT_SEND_INTERVAL_MS = 550;
export const WEEKLY_REPORT_CRON_BUDGET_MS = 25_000;
export const MAX_WEEKLY_ATTEMPTS_SCAN = 500;
export const GMAIL_CLIP_TARGET_HTML_BYTES = 80_000;
export const GMAIL_CLIP_HARD_CEILING_BYTES = 92_000;
export const COMPACT_STUDENT_THRESHOLD = 40;

export const WEEKLY_REPORT_ERROR_CODES = {
	RECIPIENT_REQUIRED: "WEEKLY_REPORT_RECIPIENT_REQUIRED",
	SEND_COOLDOWN: "WEEKLY_REPORT_SEND_COOLDOWN",
	SEND_IN_PROGRESS: "WEEKLY_REPORT_SEND_IN_PROGRESS",
	NO_ACTIVE_STUDENTS: "WEEKLY_REPORT_NO_ACTIVE_STUDENTS",
	MAILER_UNAVAILABLE: "WEEKLY_REPORT_MAILER_UNAVAILABLE",
	RUN_NOT_RETRYABLE: "WEEKLY_REPORT_RUN_NOT_RETRYABLE",
	RUN_IN_PROGRESS: "WEEKLY_REPORT_RUN_IN_PROGRESS",
	RETRY_LIMIT_REACHED: "WEEKLY_REPORT_RETRY_LIMIT_REACHED",
	INVALID_WEEK_RANGE: "WEEKLY_REPORT_INVALID_WEEK_RANGE",
} as const;
```

**Zod Schemas chính:**
- `weeklyReportSlotMinuteSchema`: `z.union([z.literal(0), z.literal(10), z.literal(20), z.literal(30), z.literal(40), z.literal(50)])`
- `weeklyReportEmailSchema`: `z.string().trim().toLowerCase().max(254).email().refine((v) => !hasControlChars(v), "Email không hợp lệ")`
- `weeklyReportConfigUpdateSchema`: `.strict()` gồm `{ enabled: z.boolean(), recipientEmail: weeklyReportEmailSchema.nullable(), sendHourVn: z.number().int().min(0).max(23), sendMinuteVn: weeklyReportSlotMinuteSchema, deliveryMode: z.enum(["digest", "by_class"]) }`
- `weeklyReportPreviewQuerySchema`: `{ weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }`
- `weeklyReportSendNowBodySchema`: `.strict()` gồm `{ weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), deliveryMode: z.enum(["digest", "by_class"]).optional() }` *(cố ý KHÔNG có field email override)*
- `weeklyReportRunsQuerySchema`: `{ page: z.coerce.number().int().min(1).max(1000).default(1), status: z.enum(WEEKLY_REPORT_RUN_STATUSES).optional(), triggerSource: z.enum(WEEKLY_REPORT_TRIGGER_SOURCES).optional() }`

### 5.2. Phân quyền RBAC (`packages/auth/src/role.ts`)

Thêm 2 allowlist độc lập (fail-closed theo chuẩn TOS-17 tại [role.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/packages/auth/src/role.ts)):

```ts
export const WEEKLY_REPORT_READ_ROLES = [
	"teacher",
	"owner",
	"admin",
	"class_teacher",
	"ta",
] as const;

export const WEEKLY_REPORT_MANAGE_ROLES = [
	"teacher",
	"owner",
	"admin",
] as const;

export function canReadWeeklyReports(role: string | null | undefined): boolean { ... }
export function canManageWeeklyReports(role: string | null | undefined): boolean { ... }
```

- `canReadWeeklyReports`: được xem preview báo cáo tuần và lịch sử chạy (`GET /preview`, `GET /runs`, `GET /config` ở chế độ xem).
- `canManageWeeklyReports`: **chỉ** `teacher | owner | admin` được sửa email đích, bật/tắt cron, gửi ngay hoặc retry (`PUT /config`, `POST /send-now`, `POST /runs/:runId/retry`) để chặn `ta`/`class_teacher` chuyển hướng báo cáo học viên ra email ngoài tổ chức.
- Tương thích test harness cục bộ như `kernel.ts`: kiểm tra `if (ctx.role !== undefined && !canManageWeeklyReports(ctx.role)) return c.json({ error: "forbidden" }, 403)`.

### 5.3. Server Router (`apps/server/src/routes/weekly-reports.ts`)

Mount bên trong `kernelRoutes` tại [kernel.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/routes/kernel.ts) (`kernel.route("/weekly-reports", weeklyReportRoutes(deps))` → prefix `/api/weekly-reports/*`). Nhờ vậy tự động thừa hưởng:
- `bootstrapMiddleware` (xác thực session, resolve `orgId`, chặn `student`/`admin` role trên teacher API tại [app.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/app.ts)).
- Origin CSRF guard (`403` khi `Origin` không nằm trong `allowedOrigins` cho `POST/PUT/PATCH/DELETE`).
- `Content-Type: application/json` guard cho mọi `POST` (`415` — **pitfall:** frontend & E2E phải gửi `headers: { "Content-Type": "application/json" }` và body `"{}"` kể cả cho `POST` không tham số).
- Mọi `GET` trả header `Cache-Control: private, no-store`.
- Bổ sung `weeklyReportManualCooldownMs?: number` vào `AppDeps` ([app.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/app.ts)) và `kernelRoutes` deps (mặc định `60_000`, E2E/test inject `0`).

| Method & Path | RBAC | Request | Quy tắc xử lý & Response | Mã lỗi chính |
| --- | --- | --- | --- | --- |
| `GET /api/weekly-reports/config` | `canReadWeeklyReports` | — | Trả cấu hình đã lưu (hoặc mặc định lazy `{ enabled: false, sendHourVn: 18, sendMinuteVn: 0, deliveryMode: "digest", recipientEmail: null }`), kèm `fallbackEmail` (từ `resolveOrgMailSender`), `effectiveRecipientEmail`, `canManage: boolean`, `mailerConfigured: boolean`, `lastManualSendAt`, `nextScheduledAtIso` (UTC ISO của Thứ 7 kế tiếp nếu `enabled`). | `401`, `403` |
| `PUT /api/weekly-reports/config` | `canManageWeeklyReports` | `weeklyReportConfigUpdateSchema` | Nếu `enabled === true` và cả `recipientEmail` lẫn `fallbackEmail` đều trống → từ chối `422 WEEKLY_REPORT_RECIPIENT_REQUIRED`. Upsert `weekly_student_report_config`, cập nhật `updatedByUserId`, `updatedAt`. Trả cùng payload shape như `GET /config`. | `400`, `401`, `403`, `422` |
| `GET /api/weekly-reports/preview` | `canReadWeeklyReports` | `?weekStart=YYYY-MM-DD` (tùy chọn) | Gọi `aggregateWeeklyStudentReport` (0 ghi DB). Trả `window`, `summary`, `students` (đã sort `urgent → watch → ok`), `estimatedBatches` (số lô + ước tính `htmlBytes` từng lô theo `deliveryMode`), `truncated`, `excludedCorruptAttempts`. | `400`, `401`, `403` |
| `POST /api/weekly-reports/send-now` | `canManageWeeklyReports` | `weeklyReportSendNowBodySchema` *(không nhận email override)* | 1. Ensure row config tồn tại (`INSERT OR IGNORE`).<br>2. Kiểm tra concurrency: nếu org có run `running` chưa quá 15m → `409 SEND_IN_PROGRESS`.<br>3. **DB-backed atomic CAS cooldown** (cùng mẫu `lastInviteEmailAt` ở [kernel.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/routes/kernel.ts#L1553-L1606)): `UPDATE weekly_student_report_config SET last_manual_send_at = :now WHERE org_id = :orgId AND (last_manual_send_at IS NULL OR last_manual_send_at <= :cutoff)`. Không update được dòng nào → `429 SEND_COOLDOWN` kèm header `Retry-After`.<br>4. Nếu thiếu email đích (`422 RECIPIENT_REQUIRED`), thiếu mailer (`503 MAILER_UNAVAILABLE`), hoặc 0 học viên active (`422 NO_ACTIVE_STUDENTS`) → **rollback `last_manual_send_at` về giá trị cũ**.<br>5. Tạo `weekly_student_report_run` (`triggerSource='manual'`, `idempotencyKey='manual:<weekStartISO>:<runId>'`).<br>6. `pendingBatches <= 3` (hoặc không có `runInBackground`) → gửi sync trả `200 OK`; `> 3` → chạy nền `waitUntil` trả `202 Accepted`. | `400`, `401`, `403`, `409`, `415`, `422`, `429`, `503` |
| `GET /api/weekly-reports/runs` | `canReadWeeklyReports` | `?page=&status=&triggerSource=` | Lazy thu hồi run kẹt `running > 15m` trong phạm vi `ctx.orgId`. Trả `{ rows, total, page, pageSize: 20 }` sắp theo `createdAt DESC, id DESC` (mỗi row kèm `batches` parsed nhẹ, `lastError` đã sanitize, không chứa HTML thô). | `400`, `401`, `403` |
| `POST /api/weekly-reports/runs/:runId/retry` | `canManageWeeklyReports` | `{}` (`Content-Type: application/json`) | 1. Tìm run theo `(id, org_id)` (`404` nếu không tồn tại/cross-org).<br>2. Kiểm tra trạng thái: chỉ cho phép `failed` hoặc `partial_failed` (`409 RUN_IN_PROGRESS` nếu đang `running`, `409 RUN_NOT_RETRYABLE` nếu `sent`/`skipped`).<br>3. Kiểm tra giới hạn: `retryCount >= 5` → `429 RETRY_LIMIT_REACHED`; `now - periodEndAt > 30 ngày` → `422 RUN_NOT_RETRYABLE`.<br>4. Đọc lại `effectiveRecipientEmail` mới nhất từ config (tránh gửi lại vào địa chỉ cũ sai chính tả).<br>5. **Atomic CAS:** `UPDATE weekly_student_report_run SET status='running', retry_count=retry_count+1, retry_epoch=retry_epoch+1, recipient_email=:email, updated_at=:now WHERE id=:runId AND org_id=:orgId AND status IN ('failed','partial_failed') AND retry_epoch=:prevEpoch`.<br>6. Aggregate lại cho đúng `[periodStartAt, periodEndAt)` của run, tái dựng email cho **chỉ các lô chưa `sent`** (giữ nguyên `batch_count` đã chốt và `studentIds` của từng lô để bảo toàn bất biến `batches_sent <= batch_count` và không gửi trùng học viên đã gửi ở lô thành công). Đồng bộ `200` nếu `≤ 3` lô còn lại, nền `202` nếu `> 3`. | `401`, `403`, `404`, `409`, `415`, `422`, `429`, `503` |

### 5.4. Tác động lên `apps/web/src/routes-matcher.ts` & `apps/lms/src/routes-matcher.ts`

Hiện [apps/lms/src/worker.test.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/lms/src/worker.test.ts#L731-L740) bắt buộc `VALID_TEACHER_EXACT_ROUTES` trong [apps/lms/src/routes-matcher.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/lms/src/routes-matcher.ts) khớp chính xác với `VALID_EXACT_ROUTES` trong [apps/web/src/routes-matcher.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/web/src/routes-matcher.ts), và [apps/web/src/routes-matcher.test.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/web/src/routes-matcher.test.ts) quét drift với `routeTree.gen.ts`.

- **Phương án 1 — Route riêng `/weekly-reports` *(khuyến nghị)*:**
  - Tạo `apps/web/src/routes/_auth/weekly-reports.tsx` (chỉ giữ vỏ route mỏng; đặt toàn bộ UI form/preview/history vào `apps/web/src/components/weekly-reports/` để tuân thủ [code-splitting-guard.test.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/web/src/routes/code-splitting-guard.test.ts)).
  - Thêm `"/weekly-reports": true` vào cả `apps/web/src/routes-matcher.ts` và `apps/lms/src/routes-matcher.ts`.
  - Cập nhật test list trong `apps/web/src/routes-matcher.test.ts` và `apps/lms/src/worker.test.ts`.
  - Thêm mục menu vào `TEACHER_NAV` + `ACTIVE_KEY_BY_PREFIX` tại [sidebar.tsx](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/web/src/components/layout/sidebar.tsx) và breadcrumb tại `apps/web/src/components/layout/app-shell.tsx`. (Không đưa vào `FINANCE_NAV_KEY_MAP` nếu cho phép `ta`/`class_teacher` xem read-only.)
  - Giữ nguyên `/reports` và `PARENT_REPORTS_ENABLED = false` tại [features.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/web/src/lib/features.ts).
- **Phương án 2 — Tab con trong `/analytics`:**
  - **0 thay đổi** `routes-matcher.ts` ở cả `apps/web` và `apps/lms` vì `"/analytics"` đã được đăng ký sẵn. (Chỉ dùng nếu PO/UX muốn gom chung với màn Thống kê dạng bài.)

---

## 6. Chiến lược Kiểm thử

| Tầng | File kiểm thử dự kiến | Kịch bản bắt buộc |
| --- | --- | --- |
| **1. Unit Contracts & Email Renderer** | `packages/api/src/weekly-student-report-contracts.test.ts`<br>`packages/api/src/weekly-student-report-email.test.ts` | Validation giờ/phút slot 10 phút, email chứa `\r\n`/control char bị từ chối; biên múi giờ UTC↔VN (`16:59Z` Thứ 6, `17:00Z` Thứ 6 = `00:00` Thứ 7 VN, `17:00Z` Thứ 7 = CN VN, tuần quá khứ vs giữa tuần); toàn bộ rule `"Cần chú ý"` (`urgent`/`watch`/`ok`) + deterministic tie-break; XSS (`<script>`, `" onclick=`, `javascript:` URL, BiDi override) đều bị escape/strip; **Gmail clip test** với 1, 15, 60, 120 học viên tên tiếng Việt dài + ghi chú tối đa (`digest` & `by_class`), assert mỗi email HTML `≤ 92_000` bytes (mục tiêu `≤ 80_000`), `Phần 1/N..N/N` chính xác, nhóm `urgent` luôn nằm ở `Phần 1`; plain-text parity đầy đủ. |
| **2. DB Migration, Readiness & D1 Guard** | `packages/db/src/schema/weekly-student-report.test.ts`<br>`apps/server/src/lib/weekly-student-report/aggregate.test.ts` | Áp dụng tuần tự migration `0000..0141` trên libsql; CHECK constraints (`send_hour_vn = 24`, `send_minute_vn = 15`, `batches_sent > batch_count`, status lạ) bị từ chối; unique `(org_id, idempotency_key)` hoạt động; `/readyz` trả `200` khi đủ `0141` và `503` khi thiếu bảng/index/cột; **D1 bind-param spy** trên fixture 65 học viên + 60 lớp assert **mọi statement `≤ 100` params**, tổng số round-trip D1 không tỉ lệ với số học viên (chống N+1); `EXPLAIN QUERY PLAN` xác nhận dùng `lesson_class_date_idx`, `quiz_attempt_student_mode_idx`, `vocab_review_log_student_reviewed_idx`; kiểm tra loại trừ `demo-student:*`, `invited`/`removed`, lớp `paused`, Study Pack `cancelled`, `shadowing`, và JSON hỏng không crash. |
| **3. Cron Window, Error Isolation & Idempotency** | `apps/server/src/lib/scheduled.test.ts`<br>`apps/server/src/lib/weekly-student-report/cron.test.ts` | Không phải Thứ 7 → 0 query DB & 0 resolve mailer; Thứ 7 đúng slot `18:00` (gồm jitter `18:04:30`) → gửi đúng 1 lần; Cloudflare retry cùng tick hoặc giáo viên đổi giờ sau khi đã gửi trong tuần → 0 email trùng; fallback sang `resolveOrgMailSender` khi `recipient_email = null`; thiếu cả hai → `status = 'skipped'`; lỗi 1 org không chặn org khác và lỗi `weekly-student-report` không chặn `stuck-recovery`/`zoom-sync` (log lỗi redact `Bearer re_...`); pacing `550ms` giữa các lô; fail giữa lô 2/3 → lưu `partial_failed` + `batches_sent = 1`, retry chỉ gửi lô 2–3 với `retry_epoch + 1`; run kẹt `running > 15m` tự chuyển `partial_failed`/`failed`. |
| **4. API Integration & Security** | `apps/server/src/routes/weekly-reports.test.ts` | Ma trận RBAC đầy đủ (`401` unauthenticated; `ta`/`class_teacher` đọc `200` nhưng `PUT`/`POST` trả `403`; `teacher`/`owner`/`admin` pass); cross-org `retry` trả `404`; Origin sai trả `403`; `POST` thiếu `Content-Type: application/json` trả `415`; `recipientEmail` override trong body `POST /send-now` bị reject (`400` do `.strict()`); `enabled=true` thiếu email → `422`; 0 học viên active → `422` và rollback `last_manual_send_at`; 2 request `POST /send-now` song song → đúng 1 thắng, 1 nhận `429` + `Retry-After` (hoặc `409`); lỗi mailer chứa API key bị redact trong `lastError`. |
| **5. Frontend & Route Matcher Drift Guards** | `apps/web/src/routes-matcher.test.ts`<br>`apps/lms/src/worker.test.ts`<br>`apps/web/src/routes/_auth/weekly-reports.test.tsx` | Đảm bảo route mới khớp 100% giữa `apps/web`, `apps/lms` và `routeTree.gen.ts`; UI ẩn nút Lưu/Gửi/Retry khi `canManage === false`, validate email & trạng thái rỗng/loading/error/async polling. |
| **6. E2E Spec lẻ** | `apps/e2e/specs/weekly-student-email-report.spec.ts` | Dùng `recordingMailer` (`readVerificationEmails`) và email giả lập `@test.local`; seed 2 học viên `active` (1 vắng không bù + quá hạn để kích `urgent`, 1 ổn định) + 1 học viên `removed` + 1 `demo-student:*`; kiểm tra: xem preview → sửa & lưu email đích + bật lịch + reload giữ nguyên → bấm `"Gửi ngay"` → kiểm tra mail ghi nhận đúng 2 học viên active (loại `removed`/`demo`), nhãn `"Cần chú ý"`, lịch sử hiển thị `sent`; chụp screenshot 3 viewport `1440/768/375`; grep đảm bảo 0 PII email thật trong toàn diff. |

---

## 7. Rủi ro kỹ thuật & Đối chiếu với PO (Thảo) và UX (Linh)

### 7.1. Rủi ro kỹ thuật & Biện pháp giảm thiểu

| Rủi ro | Mức độ | Biện pháp giảm thiểu trong thiết kế |
| --- | --- | --- |
| **Gmail clip (~102KB)** do HTML nhiều học viên + tiếng Việt quoted-printable nở kích thước | Cao | Ngân sách `80_000` UTF-8 bytes (`< 92_000` hard ceiling), chế độ compact khi `> 40` học viên, cap độ dài phụ trong từng block, tự chia `Phần 1/N`. |
| **Rate-limit Resend (2 req/s) & Wall-clock Cloudflare Worker Cron** | Cao | Pacing `550ms` giữa các email xuyên suốt mọi org; ngân sách `25_000ms`; lưu tiến độ `batches_json` sau từng lô; đường manual `> 3` lô đẩy vào `waitUntil` (`202`). |
| **Deploy-skew & `/readyz` fail** | Trung bình | Migration `0141` thuần cộng thêm (0 sửa bảng cũ), `/readyz` vẫn dùng đúng 1 bind param `json_each`, mặc định `enabled = false`. |
| **Run kẹt `running` vĩnh viễn** khi Worker bị Runtime kill giữa chừng | Trung bình | Dùng index `(status, updated_at)`, tự thu hồi run kẹt `> 15 phút` ở đầu cron Thứ 7 và lazy trên `GET /runs`. |
| **Race cooldown khi nhiều isolate Cloudflare** nhận double-click `POST /send-now` | Trung bình | Cưỡng chế bằng DB-backed atomic CAS trên `weekly_student_report_config.last_manual_send_at` (không dùng in-memory Map). |
| **Rò rỉ / exfiltration dữ liệu học viên** nếu `ta`/`class_teacher` đổi email nhận hoặc truyền email tuỳ ý | Cao | `canManageWeeklyReports` chỉ cho `teacher|owner|admin`; `.strict()` cấm email override trên `POST /send-now`; `retry` chỉ đọc lại email từ config org. |
| **Quá hạn nhầm trên staging / chưa có mail provider** | Thấp | Staging chạy `MAILER_IMPL=log` (chỉ log, không gửi thật); prod kiểm tra `MAILER_IMPL=resend` và `CLOUDFLARE_EMAIL_VERIFIED_ADDRESSES` trước khi bật `enabled = true`. |
| **Thiếu `appOrigin` trong handler `scheduled`** làm link trong email cron bị tương đối/hỏng | Trung bình | Đưa `appOrigin` ra module scope trong [index.ts](file:///data/projects/teacher-os-feat-weekly-student-email-report/apps/server/src/index.ts) và truyền vào `dispatchScheduledCron`; fallback ẩn thẻ `<a>` nếu `appOrigin` không hợp lệ. |

### 7.2. Danh mục 8 điểm cần đối chiếu với PO (Thảo) và UX (Linh)

| # | Câu hỏi đối chiếu | Đề xuất mặc định của Arch | Tác động kỹ thuật nếu đổi |
| --- | --- | --- | --- |
| **1** | **Vị trí màn hình cấu hình & xem trước:** Route riêng `/weekly-reports` hay tab con trong `/analytics`? | Route riêng `/weekly-reports` (tách khỏi `/reports` đang tắt vì Zalo OA). | Nếu chuyển thành tab `/analytics`: bỏ bước cập nhật `routes-matcher.ts` ở `apps/web` và `apps/lms`. |
| **2** | **Chế độ gửi ở v1:** Hiển thị cả `digest` và `by_class` hay chỉ mở `digest` trước trên UI? Xác nhận loại bỏ `per_student` (tránh gửi hàng chục email lẻ gây spam/tốn quota Resend)? | DB/API hỗ trợ `digest` (mặc định) và `by_class`; UI v1 mặc định chọn `digest`, ẩn `per_student`. | Nếu bổ sung `per_student` về sau cần tách mô hình queue phân trang nhiều tick cron để không chạm giới hạn 25s / 2 req/s. |
| **3** | **Ngưỡng & nhãn `"Cần chú ý"`:** Có điều chỉnh ngưỡng `urgent` (vắng không bù ≥1, quá hạn ≥2, sai ≥40% với ≥5 câu) và `watch` (nghỉ có phép/dời ≥2, quá hạn =1, trễ ≥2, sai ≥35%, 0 hoạt động) không? | Chốt đúng bộ ngưỡng deterministic tại Mục 2.5 (khớp PR #1325). | Chỉ đổi hằng số/rule trong `evaluateStudentWeeklyAttention`, không đổi DB schema. |
| **4** | **Phạm vi lớp `paused` & bài tập quá hạn tồn đọng từ tuần trước:** Có cần liệt kê lớp đang tạm dừng hoặc bài quá hạn trước Thứ 2 đầu kỳ không? | Loại lớp `paused`, chỉ tính bài tập có hạn trong tuần `[Thứ 2, Thứ 7]` (không quét backlog lịch sử vô hạn). | Nếu muốn hiện thêm `"Nợ bài tuần trước"`, cần thêm 1 query giới hạn cửa sổ (vd 30 ngày trước) trong `db.batch` + trường mới trong summary. |
| **5** | **Bước chọn giờ Thứ 7 trên UI & mặc định:** Cho chọn từng 10 phút, 30 phút hay giờ chẵn? Mặc định `18:00` Thứ 7 và `enabled = false` đã phù hợp chưa? | DB/API hỗ trợ mọi slot 10 phút (`0,10,20,30,40,50`); UI dropdown gợi ý bước 30 phút hoặc giờ chẵn, mặc định `18:00`, `enabled = false`. | Thuần UX — API/DB không cần đổi. |
| **6** | **Quyền xem của `class_teacher` và `ta`:** Cho xem read-only preview/lịch sử hay ẩn hoàn toàn mục menu? | Cho xem read-only (`canReadWeeklyReports`), ẩn nút Lưu/Gửi/Retry (`canManageWeeklyReports = false`). | Nếu muốn ẩn hoàn toàn với `ta`/`class_teacher`, siết `WEEKLY_REPORT_READ_ROLES` và thêm nav key vào danh sách lọc sidebar. |
| **7** | **Cơ chế cửa sổ 10 phút vs catch-up & nhãn gửi giữa tuần:** Nếu Worker Cloudflare trễ hẳn qua slot 10 phút có cần cơ chế catch-up (gửi bù nếu `now >= scheduledTime` trong cùng ngày Thứ 7), và nhãn `"Tạm tính đến ..."` khi bấm `"Gửi ngay"` giữa tuần đã rõ nghĩa chưa? | v1 khớp đúng cửa sổ 10 phút (`idempotency_key` chặn trùng); hiển thị rõ badge `"Tạm tính đến HH:MM dd/mm"` khi `isPartialWeek === true`. | Nếu bật catch-up cùng ngày Thứ 7: chỉ đổi điều kiện query config từ `=` sang `(send_hour_vn < :h OR (send_hour_vn = :h AND send_minute_vn <= :m))` — vẫn an toàn nhờ unique `(org_id, auto:<weekStartISO>)`, cần cân nhắc tránh gửi ngay lập tức lúc giáo viên vừa bật công tắc sau giờ đã đặt trong ngày Thứ 7. |
| **8** | **Vận hành bật email thật sau deploy:** Xác nhận dùng UI cấu hình (không seed email thật vào repo) và xác minh trạng thái Resend / Cloudflare Email verified addresses trên production trước khi bật `enabled = true`. | Cấu hình trực tiếp qua UI (mặc định `enabled = false`); fallback operator SQL runbook bằng placeholder ngoài repo (Mục 4.3). | Không ảnh hưởng code; đảm bảo tuân thủ 100% quy tắc zero PII trong repo. |
