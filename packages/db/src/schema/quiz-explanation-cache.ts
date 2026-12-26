import { sql } from "drizzle-orm";
import {
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";

/**
 * Cache giải thích câu hỏi tự chấm được AI tạo 1 lần duy nhất cho mỗi đề
 * (khóa `(scope_key, content_hash)`) để tái sử dụng cho toàn bộ học viên:
 * - Đề thư viện: `scope_key = libraryRef` (chia sẻ xuyên mọi tổ chức).
 * - Đề giáo viên tự soạn: `scope_key = prompt:<promptId>`.
 * `content_hash` băm theo nội dung chuẩn hóa của đề + các câu hỏi để tự khớp
 * phiên bản khi đề bị chỉnh sửa.
 */
export const quizExplanationCache = sqliteTable(
	"quiz_explanation_cache",
	{
		id: text("id").primaryKey(),
		scopeKey: text("scope_key").notNull(),
		contentHash: text("content_hash").notNull(),
		/** "processing" | "ready" | "failed" */
		status: text("status").notNull().default("processing"),
		model: text("model").notNull().default(""),
		openaiResponseId: text("openai_response_id"),
		explanationsJson: text("explanations_json"),
		errorCode: text("error_code"),
		startedAt: integer("started_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		completedAt: integer("completed_at", { mode: "timestamp_ms" }),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("quiz_explanation_cache_scope_hash_uq").on(
			table.scopeKey,
			table.contentHash,
		),
		index("quiz_explanation_cache_status_idx").on(table.status),
	],
);
