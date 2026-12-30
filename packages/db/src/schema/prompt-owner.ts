import { sql } from "drizzle-orm";
import {
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { classTable } from "./class";
import { organization } from "./organization";

export const PROMPT_OWNER_KINDS = [
	"prompt",
	"test",
	"material",
	"study_pack",
	"syllabus",
	"vocab_deck",
] as const;
export type PromptOwnerKind = (typeof PROMPT_OWNER_KINDS)[number];

/**
 * Người soạn của nội dung do giáo viên đứng lớp thêm hoặc mang theo khi gộp vào
 * trung tâm: đề, bộ đề, tài liệu, bộ đề tự học, giáo trình mẫu và bộ từ không
 * gắn lớp.
 *
 * - Không có dòng: nội dung thuộc kho chung của trung tâm.
 * - Có dòng, `sharedAt` null: nội dung riêng, chỉ người soạn, giáo viên của lớp
 *   được gắn và các vai trò quản lý kho thấy.
 * - Có dòng, `sharedAt` khác null: đã được đưa vào kho chung.
 *
 * `itemId` không có FK vì trỏ tới nhiều bảng khác nhau; id là UUID nên dòng mồ côi
 * không khớp nội dung mới, trừ bản sao đề trong bộ đề riêng: mã của nó tính ra được
 * nên nơi chép phải dọn dòng mồ côi trước. Khi tài khoản người soạn bị xóa thì
 * `ownerUserId` về null nhưng dòng còn lại, nên nội dung riêng không tự thành
 * nội dung chung.
 */
export const promptOwner = sqliteTable(
	"prompt_owner",
	{
		kind: text("kind").$type<PromptOwnerKind>().notNull(),
		itemId: text("item_id").notNull(),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		ownerUserId: text("owner_user_id").references(() => user.id, {
			onDelete: "set null",
		}),
		/** Lớp mà nội dung được soạn cho; giáo viên cùng lớp thấy và sửa được. */
		classId: text("class_id").references(() => classTable.id, {
			onDelete: "set null",
		}),
		sharedAt: integer("shared_at", { mode: "timestamp_ms" }),
		sharedBy: text("shared_by").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		primaryKey({
			name: "prompt_owner_pk",
			columns: [table.kind, table.itemId],
		}),
		index("prompt_owner_org_kind_idx").on(table.orgId, table.kind),
	],
);
