import { sql } from "drizzle-orm";
import {
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { organization } from "./organization";

/**
 * Bản gốc của tư cách thành viên đang bị ngưng. Trong lúc ngưng, dòng
 * `membership` trỏ sang một org rỗng riêng (`holding_org_id`), nên bản code
 * chưa biết bảng này vẫn chỉ thấy một nơi trống.
 */
export const membershipSuspension = sqliteTable(
	"membership_suspension",
	{
		id: text("id").primaryKey(),
		/** Không khóa ngoại: lịch sử phải còn cả khi dòng thành viên mất. */
		membershipId: text("membership_id").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		role: text("role").notNull(),
		memberCreatedAt: integer("member_created_at", {
			mode: "timestamp_ms",
		}).notNull(),
		/** Org rỗng được tạo ngay sau dòng này trong cùng một lô. */
		holdingOrgId: text("holding_org_id").notNull(),
		reason: text("reason").notNull().default(""),
		suspendedBy: text("suspended_by").references(() => user.id, {
			onDelete: "set null",
		}),
		suspendedAt: integer("suspended_at", { mode: "timestamp_ms" }).notNull(),
		restoredBy: text("restored_by").references(() => user.id, {
			onDelete: "set null",
		}),
		restoredAt: integer("restored_at", { mode: "timestamp_ms" }),
	},
	(table) => [
		uniqueIndex("membership_suspension_active_uq")
			.on(table.membershipId)
			.where(sql`restored_at IS NULL`),
		index("membership_suspension_user_idx").on(table.userId),
		index("membership_suspension_org_idx").on(table.orgId),
		uniqueIndex("membership_suspension_holding_uq").on(table.holdingOrgId),
	],
);
