import { sql } from "drizzle-orm";
import {
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";

/**
 * Pool tài khoản Zoom Workspace Pro (Server-to-Server OAuth) quản lý tập trung
 * tại `/platform/zoom`. `client_secret_encrypted` lưu ở dạng mã hóa AES-256-GCM
 * (`v1:<iv>:<ciphertext>`), tuyệt đối không trả về qua API hay log.
 */
export const zoomAccount = sqliteTable(
	"zoom_account",
	{
		id: text("id").primaryKey(),
		label: text("label").notNull(),
		accountId: text("account_id").notNull(),
		clientId: text("client_id").notNull(),
		clientSecretEncrypted: text("client_secret_encrypted").notNull(),
		/** Gợi ý 4 ký tự cuối của clientSecret (vd `••••9f2a`). */
		clientSecretHint: text("client_secret_hint").notNull().default(""),
		/** `"me"`, email tài khoản Zoom hoặc Zoom User ID. */
		hostUser: text("host_user").notNull().default("me"),
		enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
		/** Mốc thời gian hết cooldown (khi chạm 429 hoặc lỗi auth/5xx). */
		cooldownUntil: integer("cooldown_until", { mode: "timestamp_ms" }),
		lastError: text("last_error"),
		lastErrorCode: text("last_error_code"),
		lastErrorAt: integer("last_error_at", { mode: "timestamp_ms" }),
		lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
		lastVerifiedAt: integer("last_verified_at", { mode: "timestamp_ms" }),
		/** `"licensed" | "basic" | "on_prem" | "unknown"` */
		zoomLicenseType: text("zoom_license_type"),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.$onUpdate(() => /* @__PURE__ */ new Date())
			.notNull(),
	},
	(table) => [
		uniqueIndex("zoom_account_account_client_uq").on(
			table.accountId,
			table.clientId,
		),
		index("zoom_account_enabled_cooldown_idx").on(
			table.enabled,
			table.cooldownUntil,
			table.lastUsedAt,
		),
	],
);
