import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { center } from "./center";

/**
 * Lời mời làm chủ trung tâm hoặc giáo viên đứng lớp. Nhận lời mời là cách duy
 * nhất nâng quyền của một tài khoản; bản thân dòng này không cấp quyền gì.
 */
export const staffInvitation = sqliteTable(
	"staff_invitation",
	{
		id: text("id").primaryKey(),
		orgId: text("org_id")
			.notNull()
			.references(() => center.orgId, { onDelete: "cascade" }),
		/** Luôn đã cắt khoảng trắng và viết thường. */
		email: text("email").notNull(),
		role: text("role").$type<"owner" | "class_teacher">().notNull(),
		/** SHA-256 của token; token gốc chỉ nằm trong email gửi đi. */
		tokenHash: text("token_hash").notNull(),
		status: text("status")
			.$type<"pending" | "accepted" | "revoked">()
			.notNull()
			.default("pending"),
		expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
		invitedBy: text("invited_by").references(() => user.id, {
			onDelete: "set null",
		}),
		acceptedBy: text("accepted_by").references(() => user.id, {
			onDelete: "set null",
		}),
		/** Mã của đúng lượt nhận đã thắng, để các câu lệnh sau trong lô bám vào. */
		acceptanceId: text("acceptance_id"),
		acceptedAt: integer("accepted_at", { mode: "timestamp_ms" }),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		/** Lần gửi email gần nhất; dùng cho khoảng chờ giữa hai lần gửi. */
		lastSentAt: integer("last_sent_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("staff_invitation_token_hash_uq").on(table.tokenHash),
		uniqueIndex("staff_invitation_org_email_pending_uq")
			.on(table.orgId, table.email)
			.where(sql`status = 'pending'`),
		index("staff_invitation_email_idx").on(table.email),
		check(
			"staff_invitation_role_ck",
			sql`${table.role} IN ('owner', 'class_teacher')`,
		),
		check(
			"staff_invitation_status_ck",
			sql`${table.status} IN ('pending', 'accepted', 'revoked')`,
		),
		check(
			"staff_invitation_email_ck",
			sql`${table.email} = lower(trim(${table.email}))`,
		),
	],
);
