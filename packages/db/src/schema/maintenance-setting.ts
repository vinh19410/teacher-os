import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "./auth";

/** Khóa của dòng duy nhất trong bảng. */
export const MAINTENANCE_SETTING_ID = "global";

/**
 * Trạng thái bảo trì của cả LMS, một dòng duy nhất. Không có dòng nghĩa là đang
 * hoạt động bình thường. Chỉ `enabled` quyết định có chặn hay không; hai mốc giờ
 * chỉ để báo cho người dùng.
 */
export const maintenanceSetting = sqliteTable("maintenance_setting", {
	id: text("id").primaryKey(),
	enabled: integer("enabled", { mode: "boolean" }).notNull(),
	startsAt: integer("starts_at", { mode: "timestamp_ms" }),
	endsAt: integer("ends_at", { mode: "timestamp_ms" }),
	/** Super admin đổi gần nhất; giữ dòng khi tài khoản đó bị xóa. */
	updatedBy: text("updated_by").references(() => user.id, {
		onDelete: "set null",
	}),
	updatedAt: integer("updated_at", { mode: "timestamp_ms" })
		.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
		.$onUpdate(() => /* @__PURE__ */ new Date())
		.notNull(),
});
