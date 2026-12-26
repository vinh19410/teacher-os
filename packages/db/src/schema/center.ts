import { sql } from "drizzle-orm";
import {
	check,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { organization } from "./organization";

/**
 * Trung tâm do super admin tạo. Org không có dòng ở đây là không gian riêng
 * của một giáo viên theo cách cũ và giữ nguyên mọi hành vi trước đây.
 */
export const center = sqliteTable(
	"center",
	{
		orgId: text("org_id")
			.primaryKey()
			.references(() => organization.id, { onDelete: "cascade" }),
		displayName: text("display_name").notNull(),
		/** Chỉ `active` mới cho chủ trung tâm và giáo viên đứng lớp vào. */
		status: text("status")
			.$type<"active" | "inactive">()
			.notNull()
			.default("active"),
		/** Nơi nhận đăng ký từ website và học viên lạ; tối đa một trung tâm. */
		isDefaultIntake: integer("is_default_intake", { mode: "boolean" })
			.notNull()
			.default(false),
		portalEnabled: integer("portal_enabled", { mode: "boolean" })
			.notNull()
			.default(false),
		createdBy: text("created_by").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("center_default_intake_uq")
			.on(table.isDefaultIntake)
			.where(sql`is_default_intake = 1`),
		check("center_status_ck", sql`${table.status} IN ('active', 'inactive')`),
	],
);
