import { orgMergeLedger } from "@teacher-os/db/schema/org-merge";
import { type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { getTableColumns } from "drizzle-orm/utils";
import type { Db } from "../../app";
import { inventoryOf } from "./inventory";
import { MOVING_TABLES, movingRows, rowIdOf } from "./row-selection";
import type { MergeScope } from "./rules";

export interface MergeStatement {
	table: string;
	purpose: "ledger" | "move";
	query: BatchItem<"sqlite"> & { toSQL(): { sql: string; params: unknown[] } };
}

/**
 * Cặp câu lệnh đổi mã trung tâm cho mọi bảng được chuyển.
 *
 * Toàn bộ sổ được ghi trước, khi dữ liệu còn nguyên, vì điều kiện chọn dòng của
 * bảng này có thể phụ thuộc bảng khác. Sau đó mỗi bảng chỉ đổi đúng những dòng
 * có trong sổ, nên số dòng đổi luôn bằng số dòng ghi sổ và chạy lại không đổi
 * thêm gì. Số câu lệnh chỉ phụ thuộc số bảng, không phụ thuộc số dòng.
 *
 * Hàm này chỉ dựng câu lệnh, không chạy.
 */
export function buildOrgMoveStatements(
	db: Db,
	batchId: string,
	scope: MergeScope,
): MergeStatement[] {
	const ledger = MOVING_TABLES.map((table): MergeStatement => {
		const t = sql`${sql.identifier(table)}`;
		const source = sql`SELECT ${batchId}, ${sql.raw(`'${table}'`)}, ${rowIdOf(table, t)}, 'org_id', 'update', ${t}.org_id, ${scope.targetOrgId} FROM ${t} WHERE ${movingRows(table, t, scope)}`;
		return {
			table,
			purpose: "ledger",
			query: db.insert(orgMergeLedger).select(source).onConflictDoNothing(),
		};
	});
	const moves = MOVING_TABLES.map((table): MergeStatement => {
		const t = sql`${sql.identifier(table)}`;
		return {
			table,
			purpose: "move",
			query: db
				.update(inventoryOf(table).table)
				.set(onlyOrgId(table, scope.targetOrgId))
				.where(
					sql`${t}.org_id = ${scope.sourceOrgId} AND EXISTS (
						SELECT 1 FROM org_merge_ledger entry
						WHERE entry.batch_id = ${batchId} AND entry.table_name = ${sql.raw(`'${table}'`)}
							AND entry.row_id = ${rowIdOf(table, t)} AND entry.field = 'org_id'
					)`,
				),
		};
	});
	return [...ledger, ...moves];
}

/**
 * Chỉ đổi `org_id`. Cột mà Drizzle tự cập nhật mỗi lần UPDATE được gán lại chính
 * nó: nếu không, `updated_at` đổi theo, mẫu mặc định chưa sửa bị coi là đã sửa và
 * tách ngược không còn trả về đúng dòng cũ.
 */
function onlyOrgId(table: string, targetOrgId: string): Record<string, SQL> {
	const { table: schemaTable, autoUpdatedColumns } = inventoryOf(table);
	const values: Record<string, SQL> = {};
	for (const [key, column] of Object.entries(getTableColumns(schemaTable))) {
		if (column.name === "org_id") values[key] = sql`${targetOrgId}`;
		else if (autoUpdatedColumns.includes(column.name)) {
			values[key] = sql`${sql.identifier(column.name)}`;
		}
	}
	return values;
}
