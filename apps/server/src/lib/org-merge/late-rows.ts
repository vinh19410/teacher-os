import type { OrgMergeLateRows } from "@teacher-os/api/org-merge-contracts";
import { type SQL, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { tableName } from "./ledger-statements";
import { readScalars } from "./read-scalars";
import { MOVING_TABLES, movingRows, rowIdOf } from "./row-selection";
import type { MergeScope } from "./rules";

const IDS_SHOWN = 10;

/** Số dòng mà lượt quét lúc gộp còn phải đưa sang, theo bảng. */
export async function countRowsNotMoved(
	db: Db,
	scope: MergeScope,
): Promise<{ table: string; rows: number }[]> {
	const { rows } = await readScalars(db, {
		rows: Object.fromEntries(
			MOVING_TABLES.map((table) => [
				table,
				sql`(SELECT count(*) FROM ${tableName(table)} t WHERE ${movingRows(table, sql.raw("t"), scope)})`,
			]),
		),
	});
	return MOVING_TABLES.map((table) => ({
		table,
		rows: Number(rows[table] ?? 0),
	})).filter(({ rows }) => rows > 0);
}

/**
 * Dòng ghi muộn chưa chuyển được khi lượt quét bị từ chối. Mã dòng chỉ đi trong câu
 * trả lời cho super admin, không bao giờ vào log.
 */
export async function findLateRows(
	db: Db,
	isLate: (table: string, t: SQL) => SQL,
): Promise<OrgMergeLateRows[]> {
	const values = await readScalars(db, {
		rows: Object.fromEntries(
			MOVING_TABLES.map((table) => [
				table,
				sql`(SELECT count(*) FROM ${tableName(table)} t WHERE ${isLate(table, sql.raw("t"))})`,
			]),
		),
		ids: Object.fromEntries(
			MOVING_TABLES.map((table) => [
				table,
				sql`(SELECT json_group_array(id) FROM (SELECT ${rowIdOf(table, sql.raw("t"))} AS id FROM ${tableName(table)} t WHERE ${isLate(table, sql.raw("t"))} LIMIT ${sql.raw(String(IDS_SHOWN))}))`,
			]),
		),
	});
	return MOVING_TABLES.map((table) => ({
		table,
		rows: Number(values.rows[table] ?? 0),
		ids: (JSON.parse(String(values.ids[table] ?? "[]")) as unknown[]).map(
			String,
		),
	})).filter(({ rows }) => rows > 0);
}
