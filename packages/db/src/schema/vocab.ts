import { sql } from "drizzle-orm";
import {
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { classTable } from "./class";
import { organization } from "./organization";
import { student } from "./student";

/**
 * Nhóm phân loại bộ từ vựng trong phạm vi org (ví dụ "IELTS Speaking", "Giao Tiếp").
 * - Tên duy nhất trong org theo `normalizedName` (trim + NFC + lowercase vi) qua
 *   unique index `(org_id, normalized_name)`.
 * - Xoá nhóm ở server phải gỡ `vocab_deck.group_id = null` và xoá `vocab_group` tường minh
 *   trong 1 `db.batch` (không dựa vào FK `ON DELETE SET NULL` do PRAGMA foreign_keys theo connection).
 */
export const vocabGroup = sqliteTable(
	"vocab_group",
	{
		id: text("id").primaryKey(),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		normalizedName: text("normalized_name").notNull(),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		index("vocab_group_org_idx").on(table.orgId),
		uniqueIndex("vocab_group_org_normalized_name_uq").on(
			table.orgId,
			table.normalizedName,
		),
	],
);

/**
 * Bộ từ vựng (deck) do giáo viên tạo cho một lớp học (#359) hoặc độc lập trong org (#363, `classId = null`).
 * Mỗi deck tương ứng một Course lesson trong mô hình Flinto: còn từ `state='new'`
 * thì học sinh vào vòng Learn (§3b), học xong toàn bộ từ mới thì sang vòng Review (§3).
 * Xoá deck ở server phải xoá tường minh `vocab_deck + vocab_word + vocab_card + vocab_suggestion`
 * trong 1 `db.batch` (không dựa vào FK cascade do PRAGMA foreign_keys theo connection),
 * nhưng giữ nguyên `vocab_review_log` để bảo toàn streak/retention.
 */
export const vocabDeck = sqliteTable(
	"vocab_deck",
	{
		id: text("id").primaryKey(),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		classId: text("class_id").references(() => classTable.id, {
			onDelete: "cascade",
		}),
		groupId: text("group_id").references(() => vocabGroup.id, {
			onDelete: "set null",
		}),
		title: text("title").notNull(),
		lessonNumber: integer("lesson_number"),
		topic: text("topic"),
		lang: text("lang").notNull().default("en"),
		/**
		 * Con trỏ provenance tới `vocab_library_deck.id` khi bộ từ được clone từ thư viện (#361).
		 * Chủ đích KHÔNG đặt FK để bộ từ của giáo viên sống sót kể cả khi thư viện được seed/prune lại.
		 */
		sourceLibraryDeckId: text("source_library_deck_id"),
		/**
		 * Con trỏ provenance tới `vocab_deck.id` khi bộ từ được clone từ một bộ từ khác trong org.
		 * Chủ đích KHÔNG đặt FK để bản sao vẫn sống sót kể cả khi bộ từ gốc bị xoá.
		 */
		sourceDeckId: text("source_deck_id"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		index("vocab_deck_org_idx").on(table.orgId),
		index("vocab_deck_class_idx").on(table.classId),
		index("vocab_deck_group_idx").on(table.groupId),
		index("vocab_deck_source_library_idx").on(table.sourceLibraryDeckId),
		index("vocab_deck_source_deck_idx").on(table.sourceDeckId),
	],
);

/**
 * Một mục từ vựng trong `vocab_deck` (#359, #361, #1149).
 * - `audioKey` do server sinh và gán sau khi giáo viên upload file âm thanh lên R2
 *   (`vocab/{orgId}/{wordId}/{uuid}`), client không bao giờ tự truyền key.
 * - `audioUrl` chỉ được ghi bởi luồng clone từ `vocab_library_word` (URL CDN được allowlist),
 *   KHÔNG bao giờ nhận trực tiếp từ input của giáo viên/client.
 * - `imageKey` do server sinh và gán sau khi giáo viên upload ảnh minh họa lên R2
 *   (`vocab-img/{orgId}/{wordId}/{uuid}`), client không bao giờ tự truyền key.
 * - `imageUrl` chỉ được ghi bởi luồng clone từ `vocab_library_word.pictureUrl`
 *   (URL CDN được allowlist), KHÔNG bao giờ nhận trực tiếp từ input của giáo viên/client.
 * - `synonyms` lưu chuỗi JSON array các từ đồng nghĩa đã chuẩn hoá (hoặc null khi rỗng).
 * - `paraphrasePairs` lưu chuỗi JSON array các cặp paraphrase `{ source, target, note? }[]`
 *   đã chuẩn hoá (hoặc null khi rỗng).
 * - Khi cả `audioKey` và `audioUrl` đều null, minigame `listeningChoice` tự động không eligible.
 */
export const vocabWord = sqliteTable(
	"vocab_word",
	{
		id: text("id").primaryKey(),
		deckId: text("deck_id")
			.notNull()
			.references(() => vocabDeck.id, { onDelete: "cascade" }),
		word: text("word").notNull(),
		entryType: text("entry_type")
			.$type<"word" | "chunk">()
			.notNull()
			.default("word"),
		ipa: text("ipa"),
		pos: text("pos"),
		translation: text("translation").notNull().default(""),
		example: text("example"),
		audioKey: text("audio_key"),
		audioUrl: text("audio_url"),
		imageKey: text("image_key"),
		imageUrl: text("image_url"),
		synonyms: text("synonyms"),
		paraphrasePairs: text("paraphrase_pairs"),
		sortOrder: integer("sort_order").notNull().default(0),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [index("vocab_word_deck_idx").on(table.deckId)],
);

/**
 * Trạng thái SRS 5 memory levels của từng học viên trên từng từ (`docs/srs-spec.md` §1).
 * Được lazy provision khi học viên mở deck lần đầu (`INSERT OR IGNORE`
 * theo unique `(studentId, wordId)`).
 * - `wordId` là polymorphic key (không đặt FK cứng sang `vocab_word.id`): trỏ tới
 *   `vocab_word.id` (bộ từ lớp/gợi ý của giáo viên) hoặc `vocab_library_word.id`
 *   (`libword-*` thuộc 20 khóa học từ vựng dùng chung — #366).
 * Invariants:
 * - `level` luôn trong khoảng 1..5.
 * - `isWarning` chỉ có thể `true` ở `level === 5`.
 * - `intervalDays` chỉ phục vụ hiển thị/log; thuật toán lập lịch chỉ đọc `dueAt` (epoch ms UTC).
 */
export const vocabCard = sqliteTable(
	"vocab_card",
	{
		id: text("id").primaryKey(),
		studentId: text("student_id")
			.notNull()
			.references(() => student.id, { onDelete: "cascade" }),
		wordId: text("word_id").notNull(),
		level: integer("level").notNull().default(1),
		isWarning: integer("is_warning", { mode: "boolean" })
			.notNull()
			.default(false),
		state: text("state").$type<"new" | "review">().notNull().default("new"),
		intervalDays: integer("interval_days").notNull().default(0),
		dueAt: integer("due_at").notNull(),
		lapses: integer("lapses").notNull().default(0),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("vocab_card_student_word_uq").on(table.studentId, table.wordId),
		index("vocab_card_student_due_idx").on(table.studentId, table.dueAt),
		index("vocab_card_word_idx").on(table.wordId),
	],
);

/**
 * Nhật ký ôn tập/học từ vựng (`docs/srs-spec.md` §5 ReviewLog).
 * - `id` chính là `clientLogId` (UUID do client sinh) để đảm bảo idempotency
 *   khi retry hoặc race condition (`onConflictDoNothing`).
 * - KHÔNG đặt FK tới `vocab_card` hay `vocab_deck`, đồng thời snapshot `word` + `translation`
 *   tại thời điểm ghi để lịch sử học, streak và retention sống sót khi giáo viên xoá deck.
 */
export const vocabReviewLog = sqliteTable(
	"vocab_review_log",
	{
		id: text("id").primaryKey(),
		studentId: text("student_id")
			.notNull()
			.references(() => student.id, { onDelete: "cascade" }),
		cardId: text("card_id").notNull(),
		deckId: text("deck_id").notNull(),
		sessionKind: text("session_kind").$type<"review" | "learn">().notNull(),
		grade: text("grade").$type<"good" | "again">().notNull(),
		durationMs: integer("duration_ms").notNull(),
		reviewedAt: integer("reviewed_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		word: text("word").notNull(),
		translation: text("translation").notNull().default(""),
	},
	(table) => [
		index("vocab_review_log_student_reviewed_idx").on(
			table.studentId,
			table.reviewedAt,
		),
		index("vocab_review_log_student_deck_reviewed_idx").on(
			table.studentId,
			table.deckId,
			table.reviewedAt,
		),
	],
);

/**
 * Gợi ý bộ từ vựng (không bắt buộc) từ giáo viên cho học viên (#363).
 * - 1 row duy nhất per `(studentId, deckId)` qua `vocab_suggestion_student_deck_uq`;
 *   re-suggest sau khi dismissed/thu hồi sẽ flip `status` về `'pending'` (upsert).
 * - Thu hồi bởi giáo viên flip `status = 'dismissed'` (soft, giữ `respondedAt`), KHÔNG hard-delete.
 * - Xoá deck phải xoá tường minh `vocab_suggestion` trong cùng `db.batch` (doctrine F7).
 */
export const vocabSuggestion = sqliteTable(
	"vocab_suggestion",
	{
		id: text("id").primaryKey(),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		teacherId: text("teacher_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		studentId: text("student_id")
			.notNull()
			.references(() => student.id, { onDelete: "cascade" }),
		deckId: text("deck_id")
			.notNull()
			.references(() => vocabDeck.id, { onDelete: "cascade" }),
		note: text("note"),
		status: text("status")
			.$type<"pending" | "accepted" | "dismissed">()
			.notNull()
			.default("pending"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		respondedAt: integer("responded_at", { mode: "timestamp_ms" }),
	},
	(table) => [
		index("vocab_suggestion_org_idx").on(table.orgId),
		index("vocab_suggestion_student_status_idx").on(
			table.studentId,
			table.status,
		),
		uniqueIndex("vocab_suggestion_student_deck_uq").on(
			table.studentId,
			table.deckId,
		),
	],
);
