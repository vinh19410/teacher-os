import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	sqliteTable,
	text,
} from "drizzle-orm/sqlite-core";
import { organization } from "./organization";
import { quizAttempt } from "./quiz-attempt";

export type GradingFeedbackAudioDraftAction = "replace" | "delete";

/**
 * Bản ghi âm nhận xét đang ở vùng staging/nháp cho một `quiz_attempt`.
 * Tách khỏi `quiz_attempt` để bảo đảm cô lập cấu trúc với cổng học viên
 * (BR-AUDIO-01) và tách khỏi `ai_grading_draft` để thao tác upload/xoá audio
 * không làm tăng `ai_grading_draft.version` (tránh xung đột giả E-011 với
 * `useGradingAutoSave` và hoạt động ngay cả khi `aiDraft = null`).
 *
 * - `action = 'replace'`: chứa bản ghi âm nháp (trước publish) hoặc bản ghi mới
 *   đang chờ "Cập nhật điểm" (sau publish).
 * - `action = 'delete'`: đánh dấu gỡ bản ghi âm đã công bố khi bấm "Cập nhật điểm".
 */
export const gradingFeedbackAudioDraft = sqliteTable(
	"grading_feedback_audio_draft",
	{
		attemptId: text("attempt_id")
			.primaryKey()
			.references(() => quizAttempt.id, { onDelete: "cascade" }),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		action: text("action").$type<GradingFeedbackAudioDraftAction>().notNull(),
		audioKey: text("audio_key"),
		audioType: text("audio_type"),
		audioSize: integer("audio_size"),
		durationSec: integer("duration_sec"),
		uploadedAt: integer("uploaded_at", { mode: "timestamp_ms" }),
		version: integer("version").notNull().default(1),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedBy: text("updated_by").notNull(),
	},
	(table) => [
		index("grading_feedback_audio_draft_org_idx").on(table.orgId),
		check(
			"grading_feedback_audio_draft_action_ck",
			sql`(${table.action} = 'replace' AND ${table.audioKey} IS NOT NULL AND ${table.audioType} IS NOT NULL AND ${table.audioSize} IS NOT NULL AND ${table.uploadedAt} IS NOT NULL) OR (${table.action} = 'delete' AND ${table.audioKey} IS NULL AND ${table.audioType} IS NULL AND ${table.audioSize} IS NULL AND ${table.durationSec} IS NULL AND ${table.uploadedAt} IS NULL)`,
		),
	],
);
