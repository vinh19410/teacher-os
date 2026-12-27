import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { organization } from "./organization";

/**
 * - `planned`: mới lập, chưa đổi dữ liệu nào.
 * - `applied`: đã đổi mã trung tâm; đang chờ quét dòng ghi muộn và đối chiếu.
 * - `verified`: đã đối chiếu xong và mở khóa ghi.
 * - `rolled_back`: đã trả lại trung tâm cũ.
 * - `cancelled`: bỏ trước khi đổi dữ liệu.
 */
export const ORG_MERGE_STATUSES = [
	"planned",
	"applied",
	"verified",
	"rolled_back",
	"cancelled",
] as const;
export type OrgMergeStatus = (typeof ORG_MERGE_STATUSES)[number];

/**
 * Một lần gộp không gian riêng của một giáo viên vào một trung tâm. Dòng này và
 * sổ của nó là thứ duy nhất cho phép tách ngược, nên khóa ngoại dùng `restrict`:
 * không ai xóa được trung tâm khi còn lịch sử gộp.
 */
export const orgMergeBatch = sqliteTable(
	"org_merge_batch",
	{
		id: text("id").primaryKey(),
		sourceOrgId: text("source_org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "restrict" }),
		targetOrgId: text("target_org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "restrict" }),
		/** Giáo viên được gộp; chính là người bị khóa ghi trong lúc chuyển. */
		teacherUserId: text("teacher_user_id")
			.notNull()
			.references(() => user.id, { onDelete: "restrict" }),
		status: text("status").$type<OrgMergeStatus>().notNull().default("planned"),
		/** JSON các lựa chọn đã duyệt (cặp hồ sơ trùng…); chỉ chứa mã, không chứa tên. */
		optionsJson: text("options_json").notNull().default("{}"),
		/**
		 * JSON các con số ghi ngay trong lô để đối chiếu về sau; không chứa mã dòng hay
		 * dữ liệu cá nhân.
		 */
		countsJson: text("counts_json").notNull().default("{}"),
		/**
		 * Lần xem trước gần nhất của bước kế tiếp (gộp hoặc hoàn tác). Bước đó chỉ
		 * chạy khi điều đã duyệt vẫn đúng như trong `check_json`: số đếm, và mã các học
		 * viên sẽ rời trung tâm. Không chứa tên hay thông tin liên hệ.
		 */
		checkId: text("check_id"),
		checkedAt: integer("checked_at", { mode: "timestamp_ms" }),
		checkJson: text("check_json"),
		createdBy: text("created_by").references(() => user.id, {
			onDelete: "set null",
		}),
		createdAt: integer("created_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		appliedAt: integer("applied_at", { mode: "timestamp_ms" }),
		/**
		 * Lúc lô gộp hoặc lô hoàn tác chắc chắn đã ghi xong; thời gian chờ tính từ đây.
		 * Rỗng khi máy chủ dừng ngay sau lô: bước đối chiếu sẽ tự đặt rồi chờ đủ.
		 */
		settleFrom: integer("settle_from", { mode: "timestamp_ms" }),
		verifiedAt: integer("verified_at", { mode: "timestamp_ms" }),
		rolledBackAt: integer("rolled_back_at", { mode: "timestamp_ms" }),
		/** JSON bước hỏng gần nhất (tên bước, mã lỗi, giờ); rỗng khi bước đó đã xong. */
		lastFailureJson: text("last_failure_json"),
		/**
		 * Có giá trị nghĩa là giáo viên đã được mở khóa mà dữ liệu **chưa** được đối
		 * chiếu. `status` giữ nguyên, nên chỗ nào coi "không khóa" là "đã đối chiếu xong"
		 * phải đọc thêm cột này. Khóa lại thì cột rỗng.
		 */
		releasedAt: integer("released_at", { mode: "timestamp_ms" }),
		/** Của lần mở khóa gần nhất; còn lại sau khi khóa lại. */
		releasedBy: text("released_by").references(() => user.id, {
			onDelete: "set null",
		}),
		/** JSON lý do, bước hỏng gần nhất và số dòng còn lại theo bảng lúc mở khóa. */
		releaseJson: text("release_json"),
	},
	(table) => [
		// Một trung tâm nguồn chỉ có một lần gộp đang mở, nên bí danh
		// "mã cũ -> trung tâm đích" luôn có đúng một đáp án.
		uniqueIndex("org_merge_batch_open_source_uq")
			.on(table.sourceOrgId)
			.where(sql`status IN ('planned', 'applied', 'verified')`),
		index("org_merge_batch_target_status_idx").on(
			table.targetOrgId,
			table.status,
		),
		check(
			"org_merge_batch_status_ck",
			sql`${table.status} IN ('planned', 'applied', 'verified', 'rolled_back', 'cancelled')`,
		),
		check(
			"org_merge_batch_distinct_orgs_ck",
			sql`${table.sourceOrgId} <> ${table.targetOrgId}`,
		),
	],
);

export type OrgMergeLedgerAction = "update" | "insert";

/**
 * Sổ thay đổi của một lần gộp: mỗi ô đã đổi là một dòng. Giá trị cũ chỉ nằm ở
 * đây, không bao giờ đi ra log.
 *
 * - `update`: ô `field` của dòng đổi từ `old_value` sang `new_value`. Khi tách
 *   ngược, ô chỉ được trả về giá trị cũ nếu nó vẫn đang là `new_value`; khác đi
 *   nghĩa là có người đã sửa sau khi gộp.
 * - `insert`: dòng do công cụ thêm vào (`field` rỗng). Đây là những dòng duy
 *   nhất được gỡ khi tách ngược.
 */
export const orgMergeLedger = sqliteTable(
	"org_merge_ledger",
	{
		batchId: text("batch_id")
			.notNull()
			.references(() => orgMergeBatch.id, { onDelete: "restrict" }),
		tableName: text("table_name").notNull(),
		/** Khóa chính của dòng; khóa nhiều cột được ghi thành mảng JSON. */
		rowId: text("row_id").notNull(),
		field: text("field").notNull().default(""),
		action: text("action")
			.$type<OrgMergeLedgerAction>()
			.notNull()
			.default("update"),
		oldValue: text("old_value"),
		newValue: text("new_value"),
	},
	(table) => [
		primaryKey({
			name: "org_merge_ledger_pk",
			columns: [table.batchId, table.tableName, table.rowId, table.field],
		}),
		check(
			"org_merge_ledger_action_ck",
			sql`${table.action} IN ('update', 'insert')`,
		),
	],
);

/**
 * Người đang bị khóa ghi. Có dòng nghĩa là mọi yêu cầu ghi của tài khoản này bị
 * từ chối. Khóa không tự hết hạn: hết hạn giữa chừng sẽ mở cửa cho dữ liệu rơi
 * vào trung tâm cũ.
 */
export const userWriteLock = sqliteTable(
	"user_write_lock",
	{
		userId: text("user_id")
			.primaryKey()
			.references(() => user.id, { onDelete: "cascade" }),
		batchId: text("batch_id")
			.notNull()
			.references(() => orgMergeBatch.id, { onDelete: "restrict" }),
		lockedBy: text("locked_by").references(() => user.id, {
			onDelete: "set null",
		}),
		lockedAt: integer("locked_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [index("user_write_lock_batch_idx").on(table.batchId)],
);
