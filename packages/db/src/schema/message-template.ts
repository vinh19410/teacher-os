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

/**
 * Cờ đánh dấu tổ chức đã được khởi tạo bộ mẫu tin nhắn mặc định
 * (10 mẫu: 3 Gửi học phí, 3 Xin feedback, 4 Gửi bài học daily) theo phiên bản
 * `seed_version` — đảm bảo lazy-seed/nâng cấp idempotent, không hồi sinh mẫu
 * đã xóa và không ghi đè mẫu đã sửa.
 */
export const messageTemplateSeed = sqliteTable("message_template_seed", {
	orgId: text("org_id")
		.primaryKey()
		.references(() => organization.id, { onDelete: "cascade" }),
	seedVersion: integer("seed_version").notNull().default(1),
	seededAt: integer("seeded_at", { mode: "timestamp_ms" })
		.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
		.notNull(),
});

/**
 * Ngân hàng mẫu tin nhắn theo tổ chức (`orgId`).
 * Lưu ý bảo mật (TOS-17): mẫu thuộc danh mục `tuition` có thể chứa thông tin
 * tài khoản ngân hàng hoặc chính sách học phí — bị chặn hoàn toàn đối với vai
 * trò không có quyền tài chính (`class_teacher`, `ta`).
 */
export const messageTemplate = sqliteTable(
	"message_template",
	{
		id: text("id").primaryKey(),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		category: text("category").notNull(),
		defaultSlug: text("default_slug"),
		title: text("title").notNull(),
		description: text("description").notNull().default(""),
		body: text("body").notNull(),
		sortOrder: integer("sort_order").notNull().default(0),
		createdBy: text("created_by"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		check(
			"message_template_category_chk",
			sql`${table.category} IN ('tuition', 'feedback', 'daily_lesson')`,
		),
		index("message_template_org_category_sort_idx").on(
			table.orgId,
			table.category,
			table.sortOrder,
			table.id,
		),
		uniqueIndex("message_template_org_default_slug_uq").on(
			table.orgId,
			table.defaultSlug,
		),
	],
);
