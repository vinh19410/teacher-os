import {
	type OrgMergeLedgerAction,
	orgMergeLedger,
} from "@teacher-os/db/schema/org-merge";
import { type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { getTableColumns } from "drizzle-orm/utils";
import type { Db } from "../../app";
import { inventoryOf } from "./inventory";
import { rowIdOf } from "./row-selection";

export type BatchQuery = BatchItem<"sqlite"> & {
	toSQL(): { sql: string; params: unknown[] };
};

/**
 * - `guard`: làm hỏng cả lô khi một điều kiện không còn đúng.
 * - `ledger`: ghi sổ, khi dữ liệu còn nguyên.
 * - `write`: đổi dữ liệu.
 */
export interface MergeStatement {
	purpose: "guard" | "ledger" | "write";
	table: string;
	query: BatchQuery;
}

/** Một ô phải đổi giá trị; `rows` chọn dòng, viết với tên thật của bảng. */
export interface CellChange {
	table: string;
	field: string;
	rows: SQL;
	value: SQL;
}

/** Tên bảng hoặc giá trị cố định trong mã nguồn, không bao giờ từ người dùng. */
export function literal(text: string): SQL {
	if (!/^[a-z0-9_:-]*$/i.test(text)) throw new Error(`unsafe literal: ${text}`);
	return sql.raw(`'${text}'`);
}

export const tableName = (table: string): SQL => sql`${sql.identifier(table)}`;

/** Các dòng sổ của một ô ở một bảng. */
export function ledgerRowIds(
	batchId: string,
	table: string,
	field: string,
	action: OrgMergeLedgerAction,
): SQL {
	return sql`(SELECT row_id FROM org_merge_ledger WHERE batch_id = ${batchId} AND table_name = ${literal(table)} AND field = ${literal(field)} AND action = ${literal(action)})`;
}

/** Một ô của sổ, tra bằng khóa chính nên rẻ dù sổ lớn. */
export function ledgerValue(
	batchId: string,
	table: string,
	rowId: SQL,
	field: string,
	value: "old_value" | "new_value",
): SQL {
	return sql`(SELECT entry.${sql.raw(value)} FROM org_merge_ledger entry WHERE entry.batch_id = ${batchId} AND entry.table_name = ${literal(table)} AND entry.row_id = ${rowId} AND entry.field = ${literal(field)})`;
}

export function inLedger(
	batchId: string,
	table: string,
	rowId: SQL,
	field: string,
): SQL {
	return sql`EXISTS (SELECT 1 FROM org_merge_ledger entry WHERE entry.batch_id = ${batchId} AND entry.table_name = ${literal(table)} AND entry.row_id = ${rowId} AND entry.field = ${literal(field)})`;
}

/**
 * Ghi sổ từ một câu SELECT trả về `row_id, field, action, old_value, new_value`.
 * Dòng đã có trong sổ được giữ nguyên, nên chạy lại không đè giá trị gốc.
 */
export function ledgerInsert(
	db: Db,
	batchId: string,
	table: string,
	entries: {
		rowId: SQL;
		field: SQL;
		action: OrgMergeLedgerAction;
		oldValue: SQL;
		newValue: SQL;
		from: SQL;
	},
): MergeStatement {
	return {
		purpose: "ledger",
		table,
		query: db
			.insert(orgMergeLedger)
			.select(
				sql`SELECT ${batchId}, ${literal(table)}, ${entries.rowId}, ${entries.field}, ${literal(entries.action)}, ${entries.oldValue}, ${entries.newValue} ${entries.from}`,
			)
			.onConflictDoNothing(),
	};
}

export function ledgerCells(
	db: Db,
	batchId: string,
	change: CellChange,
	field = change.field,
): MergeStatement {
	const t = tableName(change.table);
	const current = sql`${t}.${sql.identifier(change.field)}`;
	return ledgerInsert(db, batchId, change.table, {
		rowId: rowIdOf(change.table, t),
		field: literal(field),
		action: "update",
		oldValue: current,
		newValue: change.value,
		from: sql`FROM ${t} WHERE ${change.rows} AND ${current} IS NOT ${change.value}`,
	});
}

/**
 * Đổi đúng các cột được nêu. Cột mà Drizzle tự cập nhật mỗi lần UPDATE được gán
 * lại chính nó: nếu không, `updated_at` đổi theo, mẫu mặc định chưa sửa bị coi là
 * đã sửa và tách ngược không còn trả về đúng dòng cũ.
 */
export function updateColumns(
	db: Db,
	table: string,
	values: Readonly<Record<string, SQL>>,
	where: SQL,
): MergeStatement {
	const { table: schemaTable, autoUpdatedColumns } = inventoryOf(table);
	const set: Record<string, SQL> = {};
	const missing = new Set(Object.keys(values));
	for (const [key, column] of Object.entries(getTableColumns(schemaTable))) {
		const value = values[column.name];
		if (value) {
			set[key] = value;
			missing.delete(column.name);
		} else if (autoUpdatedColumns.includes(column.name)) {
			set[key] = sql`${sql.identifier(column.name)}`;
		}
	}
	if (missing.size > 0) {
		throw new Error(`${table} has no column ${[...missing].join(", ")}`);
	}
	return {
		purpose: "write",
		table,
		query: db.update(schemaTable).set(set).where(where),
	};
}

/**
 * Đưa một ô sang giá trị ghi trong sổ, chỉ khi ô vẫn đang giữ giá trị của đầu bên
 * kia. Ai đó đã sửa ô này trong lúc chờ thì giá trị của họ được giữ.
 */
export function writeCells(
	db: Db,
	batchId: string,
	{ table, field }: Pick<CellChange, "table" | "field">,
	options: {
		/** Tên ô trong sổ khi khác tên cột. */
		entry?: string;
		to?: "old_value" | "new_value";
		where?: SQL;
	} = {},
): MergeStatement {
	const { entry = field, to = "new_value", where } = options;
	const t = tableName(table);
	const rowId = rowIdOf(table, t);
	const from = to === "new_value" ? "old_value" : "new_value";
	return updateColumns(
		db,
		table,
		{ [field]: ledgerValue(batchId, table, rowId, entry, to) },
		sql`${rowId} IN ${ledgerRowIds(batchId, table, entry, "update")}
			AND ${t}.${sql.identifier(field)} IS ${ledgerValue(batchId, table, rowId, entry, from)}${where ? sql` AND ${where}` : sql``}`,
	);
}

/**
 * Làm hỏng lô khi `violated` đúng: dòng sổ này vi phạm ràng buộc CHECK, nên mọi
 * câu lệnh khác trong lô cũng bị hủy. Điều kiện được xét trong chính giao dịch
 * ghi, không còn khe hở giữa lúc kiểm và lúc đổi.
 */
export function guard(
	db: Db,
	batchId: string,
	name: string,
	violated: SQL,
): MergeStatement {
	return {
		purpose: "guard",
		table: name,
		query: db
			.insert(orgMergeLedger)
			.select(
				sql`SELECT ${batchId}, 'guard', ${literal(name)}, '', 'refused', NULL, NULL WHERE ${violated}`,
			),
	};
}
