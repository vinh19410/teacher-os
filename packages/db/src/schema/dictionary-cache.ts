import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Cache server-side cho tra từ điển nhanh của học viên (LMS-FB-24 / STORY-3.2b).
 * - `word`: từ tiếng Anh đã chuẩn hoá (`trim`, lowercase, 1..64 ký tự).
 * - `status`: `"found"` (TTL 30 ngày) hoặc `"not_found"` (negative cache 24 giờ).
 * - `payloadJson`: dữ liệu nghĩa/IPA/ví dụ từ upstream (không chứa URL audio bên thứ 3).
 * - `expiresAt` / `updatedAt`: epoch ms UTC.
 */
export const dictionaryCache = sqliteTable(
	"dictionary_cache",
	{
		word: text("word").primaryKey(),
		status: text("status").$type<"found" | "not_found">().notNull(),
		payloadJson: text("payload_json"),
		expiresAt: integer("expires_at").notNull(),
		updatedAt: integer("updated_at").notNull(),
	},
	(table) => [index("dictionary_cache_expires_at_idx").on(table.expiresAt)],
);
