import { getTableName, type SQL } from "drizzle-orm";
import { getTableConfig, type SQLiteTable } from "drizzle-orm/sqlite-core";
import { SCHEMA_TABLES } from "../schema-tables";

/**
 * Bản kiểm kê sinh từ schema: bảng, khóa chính, chỉ mục duy nhất và mọi cột trỏ
 * tới dòng khác. Công cụ gộp chỉ được chạy khi từng mục ở đây có quy tắc trong
 * `rules.ts`; test so hai bên, nên thêm bảng hay cột mới mà quên quy tắc thì đỏ.
 */
export interface UniqueKey {
	name: string;
	/** Cột tham gia khóa; cột nằm trong biểu thức cũng được kể. */
	columns: readonly string[];
	/** Từng thành phần của khóa: tên cột, hoặc biểu thức SQL. */
	parts: readonly (string | SQL)[];
	where: SQL | undefined;
}

export interface TableInventory {
	name: string;
	table: SQLiteTable;
	columns: readonly string[];
	hasOrgId: boolean;
	primaryKey: readonly string[];
	uniques: readonly UniqueKey[];
	/** Cột có khóa ngoại tới một bảng không phải `organization` và `user`. */
	foreignKeys: Readonly<Record<string, string>>;
	/** Cột trông như một mã tham chiếu nhưng không có khóa ngoại. */
	softReferences: readonly string[];
	/** Cột bị Drizzle tự đổi mỗi lần UPDATE; phải giữ nguyên khi đổi mã trung tâm. */
	autoUpdatedColumns: readonly string[];
}

/** Trung tâm và tài khoản là hai đầu của phép gộp, không phải dữ liệu được chuyển. */
const NOT_ROW_REFERENCES: ReadonlySet<string> = new Set([
	"organization",
	"user",
]);
const REFERENCE_NAME = /(_id|_ids|_ids_json|_ref|_xids?)$/;

type IndexConfig = ReturnType<
	typeof getTableConfig
>["indexes"][number]["config"];

function columnName(part: IndexConfig["columns"][number]): string | undefined {
	return "name" in part && typeof part.name === "string"
		? part.name
		: undefined;
}

/** Tên các cột được nhắc tới trong một biểu thức của chỉ mục. */
function columnsInExpression(
	expression: SQL,
	known: ReadonlySet<string>,
): string[] {
	return expression.queryChunks.flatMap((chunk) => {
		if (typeof chunk !== "object" || chunk === null) return [];
		if ("name" in chunk && typeof chunk.name === "string") {
			return known.has(chunk.name) ? [chunk.name] : [];
		}
		if ("value" in chunk && Array.isArray(chunk.value)) {
			const words = chunk.value.join(" ").match(/[a-z_]+/g) ?? [];
			return words.filter((word) => known.has(word));
		}
		return [];
	});
}

function describeTable(table: SQLiteTable): TableInventory {
	const config = getTableConfig(table);
	const columns = config.columns.map((column) => column.name);
	const known = new Set(columns);
	const primaryKey = [
		...config.columns.filter((column) => column.primary).map((c) => c.name),
		...config.primaryKeys.flatMap((key) => key.columns.map((c) => c.name)),
	];
	const foreignKeys: Record<string, string> = {};
	const linked = new Set<string>();
	for (const key of config.foreignKeys) {
		const reference = key.reference();
		const target = getTableName(reference.foreignTable);
		for (const column of reference.columns) {
			linked.add(column.name);
			if (!NOT_ROW_REFERENCES.has(target)) foreignKeys[column.name] = target;
		}
	}
	const uniques: UniqueKey[] = [
		...config.indexes
			.filter((index) => index.config.unique)
			.map((index) => {
				const parts = index.config.columns.map(
					(part) => columnName(part) ?? (part as SQL),
				);
				return {
					name: index.config.name,
					columns: parts.flatMap((part) =>
						typeof part === "string"
							? [part]
							: columnsInExpression(part, known),
					),
					parts,
					where: index.config.where,
				};
			}),
		...config.uniqueConstraints.map((constraint) => {
			const names = constraint.columns.map((column) => column.name);
			return {
				name: constraint.name ?? `${config.name}_${names.join("_")}_unique`,
				columns: names,
				parts: names,
				where: undefined,
			};
		}),
		...config.columns
			.filter((column) => column.isUnique)
			.map((column) => ({
				name: column.uniqueName ?? `${config.name}_${column.name}_unique`,
				columns: [column.name],
				parts: [column.name],
				where: undefined,
			})),
	];
	return {
		name: config.name,
		table,
		columns,
		hasOrgId: known.has("org_id"),
		primaryKey,
		uniques,
		foreignKeys,
		softReferences: columns.filter(
			(name) =>
				name !== "org_id" && REFERENCE_NAME.test(name) && !linked.has(name),
		),
		autoUpdatedColumns: config.columns
			.filter((column) => column.onUpdateFn !== undefined)
			.map((column) => column.name),
	};
}

export const SCHEMA_INVENTORY: ReadonlyMap<string, TableInventory> = new Map(
	SCHEMA_TABLES.map((table) => {
		const entry = describeTable(table);
		return [entry.name, entry];
	}),
);

if (SCHEMA_INVENTORY.size === 0) {
	throw new Error("org merge inventory is empty — schema import broken");
}

export function inventoryOf(name: string): TableInventory {
	const entry = SCHEMA_INVENTORY.get(name);
	if (!entry) throw new Error(`table is not in the schema: ${name}`);
	return entry;
}
