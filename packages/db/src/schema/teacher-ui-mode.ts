import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "./auth";

/**
 * Chế độ giao diện theo từng tài khoản giáo viên. Không có dòng nghĩa là
 * `classic`. Bảng này chỉ đổi cách hiển thị, không bao giờ cấp hay thu quyền:
 * quyền luôn đi theo vai trò và do server chặn.
 */
export const teacherUiMode = sqliteTable("teacher_ui_mode", {
	userId: text("user_id")
		.primaryKey()
		.references(() => user.id, { onDelete: "cascade" }),
	/** `"classic" | "simple"` */
	mode: text("mode").notNull(),
	/** Super admin đổi gần nhất; giữ dòng khi tài khoản đó bị xóa. */
	updatedBy: text("updated_by").references(() => user.id, {
		onDelete: "set null",
	}),
	updatedAt: integer("updated_at", { mode: "timestamp_ms" })
		.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
		.$onUpdate(() => /* @__PURE__ */ new Date())
		.notNull(),
});
