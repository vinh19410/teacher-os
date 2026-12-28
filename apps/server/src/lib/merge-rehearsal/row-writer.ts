import { inventoryOf } from "../org-merge/inventory";
import { followedParent } from "../org-merge/row-selection";
import { ruleOf } from "../org-merge/rules";
import type { D1Connection, SqlRow } from "./d1-connection";

export interface TableRows {
	table: string;
	rows: readonly SqlRow[];
}

/** Dòng sẵn có mà dữ liệu mới được phép trỏ tới, đã kiểm là của nơi thử. */
export type KnownRows = Readonly<Record<string, ReadonlySet<string>>>;

/** D1 nhận câu lệnh tới 100 KB; các giá trị đi trong một tham số JSON. */
const MAX_CHUNK_BYTES = 90_000;
const MAX_CHUNK_ROWS = 1_000;

const encoder = new TextEncoder();
const quoted = (name: string) => `"${name}"`;

function chunksOf(
	rows: readonly SqlRow[],
	columns: readonly string[],
): string[] {
	const chunks: string[] = [];
	let items: string[] = [];
	let bytes = 2;
	const close = () => {
		if (items.length > 0) chunks.push(`[${items.join(",")}]`);
		items = [];
		bytes = 2;
	};
	for (const row of rows) {
		const item = JSON.stringify(columns.map((column) => row[column]));
		const size = encoder.encode(item).length + 1;
		if (bytes + size > MAX_CHUNK_BYTES || items.length === MAX_CHUNK_ROWS)
			close();
		items.push(item);
		bytes += size;
	}
	close();
	return chunks;
}

/** Mọi dòng phải khai đủ và đúng một bộ cột, để không cột nào lặng lẽ nhận mặc định. */
function columnsOf({ table, rows }: TableRows): string[] {
	const columns = Object.keys(rows[0] ?? {});
	const known = new Set(inventoryOf(table).columns);
	const unknown = columns.filter((column) => !known.has(column));
	if (unknown.length > 0) {
		throw new Error(`${table} has no column ${unknown.join(", ")}`);
	}
	const shape = columns.join();
	if (rows.some((row) => Object.keys(row).join() !== shape)) {
		throw new Error(`${table}: rows do not share the same columns`);
	}
	return columns;
}

/**
 * Chốt cuối trước khi ghi: mỗi dòng phải mang mã của nơi thử đã kiểm quyền, hoặc nằm
 * dưới một dòng cha vừa được ghi ở đó.
 */
function assertOwned(
	tables: readonly TableRows[],
	orgIds: ReadonlySet<string>,
	known: KnownRows,
): void {
	const ids = new Map<string, Set<unknown>>();
	for (const { table, rows } of tables) {
		const own = ids.get(table) ?? new Set<unknown>(known[table]);
		for (const row of rows) own.add(row.id);
		ids.set(table, own);
	}
	for (const { table, rows } of tables) {
		if (inventoryOf(table).hasOrgId) {
			if (rows.every((row) => orgIds.has(String(row.org_id)))) continue;
			throw new Error(`${table}: a row is outside the test organizations`);
		}
		if (ruleOf(table).action.type !== "follow") {
			throw new Error(`${table}: this table must never be written`);
		}
		const { parent, column } = followedParent(table);
		const parents = ids.get(parent) ?? new Set(known[parent]);
		if (rows.some((row) => !parents.has(row[column]))) {
			throw new Error(`${table}: a row is outside the test organizations`);
		}
	}
}

/**
 * Chỉ thêm dòng chưa có, theo khóa chính, nên chạy lại bao nhiêu lần cũng được. Va
 * chạm ở một khóa duy nhất khác vẫn là lỗi. Trả về số dòng đã thêm ở từng bảng.
 */
export async function insertMissingRows(
	connection: D1Connection,
	tables: readonly TableRows[],
	{ orgIds, known = {} }: { orgIds: ReadonlySet<string>; known?: KnownRows },
): Promise<Record<string, number>> {
	assertOwned(tables, orgIds, known);
	const added: Record<string, number> = {};
	for (const { table, rows } of tables) {
		const columns = columnsOf({ table, rows });
		const values = columns.map((_, i) => `json_extract(value, '$[${i}]')`);
		const key = inventoryOf(table).primaryKey.map(quoted);
		const sql = `INSERT INTO ${quoted(table)} (${columns.map(quoted).join(", ")}) SELECT ${values.join(", ")} FROM json_each(?1) WHERE true ON CONFLICT (${key.join(", ")}) DO NOTHING`;
		for (const chunk of chunksOf(rows, columns)) {
			const { changes } = await connection.query(sql, [chunk]);
			added[table] = (added[table] ?? 0) + changes;
		}
	}
	return added;
}
