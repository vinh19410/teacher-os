import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { organization } from "./organization";
import { quizAttempt } from "./quiz-attempt";

/**
 * Danh sách file bài nói Speaking (tối đa 10 file / attempt, mỗi file tối đa 50 MB).
 * - File đầu tiên (`ORDER BY position ASC, uploaded_at ASC, id ASC LIMIT 1`) luôn
 *   được mirror đồng bộ sang 5 cột `quiz_attempt.media_*` trong cùng `db.batch`
 *   để bảo toàn tương thích ngược với query đọc nhanh, readiness/test fixtures và
 *   cửa sổ rolling deploy.
 * - `position` tăng đơn điệu (`COALESCE(MAX(position), 0) + 1`), không re-index
 *   khi xoá file ở giữa để tránh race condition vị trí.
 */
export const quizAttemptMedia = sqliteTable(
	"quiz_attempt_media",
	{
		id: text("id").primaryKey(),
		attemptId: text("attempt_id")
			.notNull()
			.references(() => quizAttempt.id, { onDelete: "cascade" }),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		position: integer("position").notNull(),
		mediaKey: text("media_key").notNull(),
		mediaName: text("media_name").notNull(),
		mediaType: text("media_type").notNull(),
		mediaSize: integer("media_size").notNull(),
		uploadedAt: integer("uploaded_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("quiz_attempt_media_attempt_pos_uq").on(
			table.attemptId,
			table.position,
		),
		index("quiz_attempt_media_org_attempt_idx").on(
			table.orgId,
			table.attemptId,
			table.position,
		),
		index("quiz_attempt_media_org_idx").on(table.orgId),
		check("quiz_attempt_media_position_ck", sql`${table.position} >= 1`),
		check("quiz_attempt_media_size_ck", sql`${table.mediaSize} >= 0`),
	],
);
