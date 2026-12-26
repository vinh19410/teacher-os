import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { organization } from "./organization";
import { quizAttempt } from "./quiz-attempt";

export type SpeakingAnalysisStatus =
	| "processing"
	| "transcribed"
	| "ready"
	| "failed";

/**
 * Kết quả STT + phân tích lỗi ngữ pháp + gợi ý mở rộng ý Speaking cho giáo viên.
 * Tách khỏi `ai_grading_draft` để không đụng `version`/`status` (E-011) và Credit;
 * tách khỏi `quiz_attempt` để cô lập cấu trúc khỏi cổng học viên (BR-001).
 */
export const speakingTranscriptAnalysis = sqliteTable(
	"speaking_transcript_analysis",
	{
		attemptId: text("attempt_id")
			.primaryKey()
			.references(() => quizAttempt.id, { onDelete: "cascade" }),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		mediaKey: text("media_key").notNull(),
		/** "processing" | "transcribed" | "ready" | "failed" */
		status: text("status")
			.$type<SpeakingAnalysisStatus>()
			.notNull()
			.default("processing"),
		transcript: text("transcript").notNull().default(""),
		wordCount: integer("word_count").notNull().default(0),
		/** JSON `SpeakingGrammarIssue[]` (đã qua server-side locator + chỉnh sửa của GV). */
		grammarIssuesJson: text("grammar_issues_json"),
		/** JSON `SpeakingIdeaSuggestion[]` (gợi ý mở rộng ý + chỉnh sửa của GV). */
		ideaSuggestionsJson: text("idea_suggestions_json"),
		/** ID job OpenAI Responses API (`background: true, store: true`) đang chạy. */
		aiResponseId: text("ai_response_id"),
		errorCode: text("error_code"),
		transcribeModel: text("transcribe_model").notNull().default(""),
		analysisModel: text("analysis_model").notNull().default(""),
		/** Mốc bắt đầu lượt chạy hiện tại — vừa làm fencing token CAS vừa tính stale timeout. */
		startedAt: integer("started_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		completedAt: integer("completed_at", { mode: "timestamp_ms" }),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		/** JSON `SpeakingFileAnalysisProgress` lưu checkpoint STT từng file & danh sách file bỏ qua (> 25 MB / lỗi). */
		fileResultsJson: text("file_results_json"),
	},
	(table) => [
		index("speaking_transcript_analysis_org_status_idx").on(
			table.orgId,
			table.status,
		),
	],
);
