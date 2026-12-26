import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { classTable } from "./class";
import { enrollment } from "./enrollment";
import { organization } from "./organization";
import { student } from "./student";

export type FeedbackFormStatus = "draft" | "active" | "archived";
export type FeedbackQuestionType =
	| "single_choice"
	| "multiple_choice"
	| "rating"
	| "textarea";
export type FeedbackTriggerType = "session_milestone" | "course_end";
export type FeedbackRuleScope = "global" | "org" | "class";
export type FeedbackRuleClassType = "ielts" | "communication";
export type FeedbackDispatchSource = "auto" | "manual";
export type FeedbackDispatchStatus =
	| "pending"
	| "submitted"
	| "dismissed"
	| "cancelled";

/**
 * Biểu mẫu xin feedback từ học viên, quản trị tập trung tại Cổng Admin.
 * `orgId = NULL` biểu thị biểu mẫu dùng chung toàn hệ thống;
 * `orgId != NULL` giới hạn sử dụng riêng cho một tổ chức cụ thể.
 */
export const feedbackForm = sqliteTable(
	"feedback_form",
	{
		id: text("id").primaryKey(),
		orgId: text("org_id").references(() => organization.id, {
			onDelete: "cascade",
		}),
		title: text("title").notNull(),
		description: text("description").notNull().default(""),
		status: text("status")
			.$type<FeedbackFormStatus>()
			.notNull()
			.default("draft"),
		allowSkip: integer("allow_skip", { mode: "boolean" })
			.notNull()
			.default(true),
		version: integer("version").notNull().default(1),
		questionCount: integer("question_count").notNull().default(0),
		createdByUserId: text("created_by_user_id").notNull(),
		createdByEmail: text("created_by_email").notNull(),
		updatedByUserId: text("updated_by_user_id").notNull(),
		updatedByEmail: text("updated_by_email").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		index("feedback_form_status_updated_idx").on(
			table.status,
			table.updatedAt,
			table.id,
		),
		index("feedback_form_org_status_idx").on(
			table.orgId,
			table.status,
			table.updatedAt,
		),
		check(
			"feedback_form_status_ck",
			sql`${table.status} IN ('draft', 'active', 'archived')`,
		),
		check(
			"feedback_form_version_ck",
			sql`${table.version} >= 1 AND ${table.questionCount} >= 0`,
		),
	],
);

/**
 * Từng câu hỏi thuộc `feedback_form`. Giữ `id` bền vững giữa các lần sửa
 * để tổng hợp thống kê lịch sử theo `question_id`.
 */
export const feedbackQuestion = sqliteTable(
	"feedback_question",
	{
		id: text("id").primaryKey(),
		formId: text("form_id")
			.notNull()
			.references(() => feedbackForm.id, { onDelete: "cascade" }),
		position: integer("position").notNull(),
		type: text("type").$type<FeedbackQuestionType>().notNull(),
		label: text("label").notNull(),
		description: text("description").notNull().default(""),
		required: integer("required", { mode: "boolean" }).notNull().default(true),
		/** JSON array string `[{"id":"opt-1","label":"Rất hài lòng"}, ...]` cho single/multiple choice; NULL cho rating/textarea. */
		optionsJson: text("options_json"),
		/** JSON string cho config từng loại (`{ minLabel, maxLabel, ratingMin, ratingMax }` hoặc `{ placeholder, maxLength }`). */
		configJson: text("config_json"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		index("feedback_question_form_pos_idx").on(
			table.formId,
			table.position,
			table.id,
		),
		check(
			"feedback_question_type_ck",
			sql`${table.type} IN ('single_choice', 'multiple_choice', 'rating', 'textarea')`,
		),
		check("feedback_question_position_ck", sql`${table.position} >= 0`),
	],
);

/**
 * Quy tắc tự động bật popup theo mốc buổi `N` (`session_milestone`) hoặc cuối khóa (`course_end`).
 * `effectiveFrom` chống spam ngược các mốc đã hoàn thành trước khi bật rule.
 * `uniquenessKey` chuẩn hóa dạng `<formId>:<scope>:<orgId|global>:<classId|all>:<classType|all>:<triggerType>:<milestone|end>`
 * giúp chặn tạo trùng rule bằng ràng buộc UNIQUE.
 */
export const feedbackTriggerRule = sqliteTable(
	"feedback_trigger_rule",
	{
		id: text("id").primaryKey(),
		formId: text("form_id")
			.notNull()
			.references(() => feedbackForm.id, { onDelete: "cascade" }),
		triggerType: text("trigger_type").$type<FeedbackTriggerType>().notNull(),
		milestoneSessionNumber: integer("milestone_session_number"),
		scope: text("scope").$type<FeedbackRuleScope>().notNull(),
		orgId: text("org_id").references(() => organization.id, {
			onDelete: "cascade",
		}),
		classId: text("class_id").references(() => classTable.id, {
			onDelete: "cascade",
		}),
		classType: text("class_type").$type<FeedbackRuleClassType>(),
		uniquenessKey: text("uniqueness_key").notNull(),
		enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
		effectiveFrom: integer("effective_from", {
			mode: "timestamp_ms",
		}).notNull(),
		createdByUserId: text("created_by_user_id").notNull(),
		createdByEmail: text("created_by_email").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("feedback_trigger_rule_uniqueness_uq").on(table.uniquenessKey),
		index("feedback_trigger_rule_form_idx").on(table.formId, table.createdAt),
		index("feedback_trigger_rule_active_scope_idx").on(
			table.enabled,
			table.scope,
			table.orgId,
			table.classId,
		),
		check(
			"feedback_trigger_rule_type_ck",
			sql`(${table.triggerType} = 'session_milestone' AND ${table.milestoneSessionNumber} IS NOT NULL AND ${table.milestoneSessionNumber} >= 1 AND ${table.milestoneSessionNumber} <= 200) OR (${table.triggerType} = 'course_end' AND ${table.milestoneSessionNumber} IS NULL)`,
		),
		check(
			"feedback_trigger_rule_scope_ck",
			sql`(${table.scope} = 'global' AND ${table.orgId} IS NULL AND ${table.classId} IS NULL) OR (${table.scope} = 'org' AND ${table.orgId} IS NOT NULL AND ${table.classId} IS NULL) OR (${table.scope} = 'class' AND ${table.orgId} IS NOT NULL AND ${table.classId} IS NOT NULL)`,
		),
		check(
			"feedback_trigger_rule_class_type_ck",
			sql`${table.classType} IS NULL OR (${table.classType} IN ('ielts', 'communication') AND ${table.scope} IN ('global', 'org') AND ${table.classId} IS NULL)`,
		),
	],
);

/**
 * Nhật ký từng đợt trigger manual từ Cổng Admin (cho cả lớp hoặc danh sách học viên).
 */
export const feedbackManualBatch = sqliteTable(
	"feedback_manual_batch",
	{
		id: text("id").primaryKey(),
		formId: text("form_id")
			.notNull()
			.references(() => feedbackForm.id, { onDelete: "cascade" }),
		orgId: text("org_id").references(() => organization.id, {
			onDelete: "set null",
		}),
		targetType: text("target_type").$type<"class" | "students">().notNull(),
		classId: text("class_id").references(() => classTable.id, {
			onDelete: "set null",
		}),
		targetClassIdsJson: text("target_class_ids_json"),
		note: text("note").notNull().default(""),
		targetedCount: integer("targeted_count").notNull().default(0),
		createdCount: integer("created_count").notNull().default(0),
		skippedExistingCount: integer("skipped_existing_count")
			.notNull()
			.default(0),
		triggeredByUserId: text("triggered_by_user_id").notNull(),
		triggeredByEmail: text("triggered_by_email").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		index("feedback_manual_batch_form_created_idx").on(
			table.formId,
			table.createdAt,
			table.id,
		),
		index("feedback_manual_batch_created_idx").on(table.createdAt, table.id),
		index("feedback_manual_batch_org_created_idx").on(
			table.orgId,
			table.createdAt,
			table.id,
		),
		check(
			"feedback_manual_batch_target_ck",
			sql`(${table.targetType} = 'class' AND ${table.targetClassIdsJson} IS NOT NULL) OR (${table.targetType} = 'students')`,
		),
	],
);

/**
 * Hàng đợi giao form feedback cho từng học viên (thống nhất cả `auto` và `manual`).
 * - `auto_dedupe_key` (`auto:<ruleId>:<enrollmentId>`) + unique index chặn tuyệt đối trùng auto-trigger.
 * - `manual_dedupe_key` (`manual:<formId>:<studentId>:<classId|direct>`) + partial unique index `WHERE status = 'pending'`
 *   chặn mở 2 popup manual giống hệt nhau cùng lúc, nhưng vẫn cho phép gửi lại sau khi học viên đã nộp/bỏ qua/thu hồi.
 * - `snoozed_session_id` lưu Better-Auth `session.id` khi học viên chọn "Để sau"; đăng xuất & đăng nhập lại sẽ có session mới → hiện lại ngay.
 */
export const feedbackDispatch = sqliteTable(
	"feedback_dispatch",
	{
		id: text("id").primaryKey(),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		formId: text("form_id")
			.notNull()
			.references(() => feedbackForm.id, { onDelete: "cascade" }),
		studentId: text("student_id")
			.notNull()
			.references(() => student.id, { onDelete: "cascade" }),
		classId: text("class_id").references(() => classTable.id, {
			onDelete: "set null",
		}),
		enrollmentId: text("enrollment_id").references(() => enrollment.id, {
			onDelete: "set null",
		}),
		source: text("source").$type<FeedbackDispatchSource>().notNull(),
		triggerRuleId: text("trigger_rule_id").references(
			() => feedbackTriggerRule.id,
			{ onDelete: "set null" },
		),
		manualBatchId: text("manual_batch_id").references(
			() => feedbackManualBatch.id,
			{ onDelete: "set null" },
		),
		autoDedupeKey: text("auto_dedupe_key"),
		manualDedupeKey: text("manual_dedupe_key"),
		/** JSON ngữ cảnh hiển thị: `{"triggerType":"session_milestone","milestoneSessionNumber":3,"className":"IELTS 6.5","orgName":"Org"}`. */
		triggerContextJson: text("trigger_context_json").notNull().default("{}"),
		status: text("status")
			.$type<FeedbackDispatchStatus>()
			.notNull()
			.default("pending"),
		snoozedSessionId: text("snoozed_session_id"),
		snoozedAt: integer("snoozed_at", { mode: "timestamp_ms" }),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		submittedAt: integer("submitted_at", { mode: "timestamp_ms" }),
		dismissedAt: integer("dismissed_at", { mode: "timestamp_ms" }),
		cancelledAt: integer("cancelled_at", { mode: "timestamp_ms" }),
	},
	(table) => [
		uniqueIndex("feedback_dispatch_auto_dedupe_uq")
			.on(table.autoDedupeKey)
			.where(sql`${table.autoDedupeKey} IS NOT NULL`),
		uniqueIndex("feedback_dispatch_pending_manual_uq")
			.on(table.orgId, table.manualDedupeKey)
			.where(
				sql`${table.status} = 'pending' AND ${table.manualDedupeKey} IS NOT NULL`,
			),
		index("feedback_dispatch_student_pending_idx").on(
			table.orgId,
			table.studentId,
			table.status,
			table.createdAt,
		),
		index("feedback_dispatch_form_status_idx").on(
			table.formId,
			table.status,
			table.createdAt,
		),
		index("feedback_dispatch_batch_idx").on(table.manualBatchId, table.status),
		index("feedback_dispatch_rule_idx").on(table.triggerRuleId, table.status),
		index("feedback_dispatch_org_class_idx").on(
			table.orgId,
			table.classId,
			table.status,
		),
		check(
			"feedback_dispatch_source_ck",
			sql`(${table.source} = 'auto' AND ${table.autoDedupeKey} IS NOT NULL AND ${table.manualDedupeKey} IS NULL) OR (${table.source} = 'manual' AND ${table.manualDedupeKey} IS NOT NULL AND ${table.autoDedupeKey} IS NULL)`,
		),
		check(
			"feedback_dispatch_status_ck",
			sql`(${table.status} = 'pending' AND ${table.submittedAt} IS NULL AND ${table.dismissedAt} IS NULL AND ${table.cancelledAt} IS NULL) OR (${table.status} = 'submitted' AND ${table.submittedAt} IS NOT NULL AND ${table.dismissedAt} IS NULL AND ${table.cancelledAt} IS NULL) OR (${table.status} = 'dismissed' AND ${table.dismissedAt} IS NOT NULL AND ${table.submittedAt} IS NULL AND ${table.cancelledAt} IS NULL) OR (${table.status} = 'cancelled' AND ${table.cancelledAt} IS NOT NULL AND ${table.submittedAt} IS NULL AND ${table.dismissedAt} IS NULL)`,
		),
	],
);

/**
 * Phản hồi hoàn chỉnh của học viên (1:1 với dispatch đã submitted).
 * Đóng băng bất biến `formSnapshotJson` và `answersJson` tại thời điểm nộp.
 */
export const feedbackResponse = sqliteTable(
	"feedback_response",
	{
		id: text("id").primaryKey(),
		dispatchId: text("dispatch_id")
			.notNull()
			.references(() => feedbackDispatch.id, { onDelete: "cascade" }),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		formId: text("form_id")
			.notNull()
			.references(() => feedbackForm.id, { onDelete: "cascade" }),
		formVersion: integer("form_version").notNull(),
		studentId: text("student_id")
			.notNull()
			.references(() => student.id, { onDelete: "cascade" }),
		classId: text("class_id").references(() => classTable.id, {
			onDelete: "set null",
		}),
		enrollmentId: text("enrollment_id").references(() => enrollment.id, {
			onDelete: "set null",
		}),
		source: text("source").$type<FeedbackDispatchSource>().notNull(),
		formSnapshotJson: text("form_snapshot_json").notNull(),
		answersJson: text("answers_json").notNull(),
		submittedAt: integer("submitted_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("feedback_response_dispatch_uq").on(table.dispatchId),
		index("feedback_response_form_submitted_idx").on(
			table.formId,
			table.submittedAt,
			table.id,
		),
		index("feedback_response_form_org_class_idx").on(
			table.formId,
			table.orgId,
			table.classId,
			table.submittedAt,
		),
		index("feedback_response_student_idx").on(
			table.orgId,
			table.studentId,
			table.submittedAt,
		),
	],
);

/**
 * Chi tiết từng câu trả lời đã chuẩn hóa để thống kê SQL thuần trên D1 không cần quét JSON.
 */
export const feedbackResponseAnswer = sqliteTable(
	"feedback_response_answer",
	{
		id: text("id").primaryKey(),
		responseId: text("response_id")
			.notNull()
			.references(() => feedbackResponse.id, { onDelete: "cascade" }),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		formId: text("form_id")
			.notNull()
			.references(() => feedbackForm.id, { onDelete: "cascade" }),
		questionId: text("question_id").notNull(),
		questionType: text("question_type").$type<FeedbackQuestionType>().notNull(),
		questionLabelSnapshot: text("question_label_snapshot").notNull(),
		ratingValue: integer("rating_value"),
		singleOptionId: text("single_option_id"),
		singleOptionLabelSnapshot: text("single_option_label_snapshot"),
		/** JSON array string các option ID đã chọn (`["opt-1","opt-2"]`) khi `questionType = 'multiple_choice'`. */
		selectedOptionsJson: text("selected_options_json"),
		textValue: text("text_value"),
		submittedAt: integer("submitted_at", { mode: "timestamp_ms" }).notNull(),
	},
	(table) => [
		uniqueIndex("feedback_response_answer_response_question_uq").on(
			table.responseId,
			table.questionId,
		),
		index("feedback_response_answer_form_q_rating_idx").on(
			table.formId,
			table.questionId,
			table.ratingValue,
		),
		index("feedback_response_answer_form_q_opt_idx").on(
			table.formId,
			table.questionId,
			table.singleOptionId,
		),
		index("feedback_response_answer_form_type_q_idx").on(
			table.formId,
			table.questionType,
			table.questionId,
			table.submittedAt,
		),
		check(
			"feedback_response_answer_type_ck",
			sql`(${table.questionType} = 'rating' AND ${table.ratingValue} BETWEEN 1 AND 5 AND ${table.singleOptionId} IS NULL AND ${table.selectedOptionsJson} IS NULL AND ${table.textValue} IS NULL) OR (${table.questionType} = 'single_choice' AND ${table.singleOptionId} IS NOT NULL AND ${table.ratingValue} IS NULL AND ${table.selectedOptionsJson} IS NULL AND ${table.textValue} IS NULL) OR (${table.questionType} = 'multiple_choice' AND ${table.selectedOptionsJson} IS NOT NULL AND ${table.ratingValue} IS NULL AND ${table.singleOptionId} IS NULL AND ${table.textValue} IS NULL) OR (${table.questionType} = 'textarea' AND ${table.textValue} IS NOT NULL AND ${table.ratingValue} IS NULL AND ${table.singleOptionId} IS NULL AND ${table.selectedOptionsJson} IS NULL)`,
		),
	],
);
