import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Từ điển Anh–Việt nội bộ trên D1 nạp từ Kaikki.org / Wiktionary (CC BY-SA 4.0).
 * - `word`: từ tiếng Anh đã chuẩn hoá (`trim`, lowercase, 1..64 ký tự).
 * - `phonetic`: phiên âm IPA (tuyệt đối không lưu URL audio bên thứ 3).
 * - `translation`: nghĩa tiếng Việt chính ngắn gọn.
 * - `payloadJson`: JSON `{ meanings, examples }` theo schema Quick Dictionary.
 * - `sourceVersion`: mã phiên bản snapshot (`kaikki-vi-<sha256_prefix>`).
 * - `updatedAt`: epoch ms UTC.
 */
export const dictionaryViEntry = sqliteTable("dictionary_vi_entry", {
	word: text("word").primaryKey(),
	phonetic: text("phonetic"),
	translation: text("translation").notNull(),
	payloadJson: text("payload_json").notNull(),
	sourceVersion: text("source_version").notNull(),
	updatedAt: integer("updated_at").notNull(),
});
