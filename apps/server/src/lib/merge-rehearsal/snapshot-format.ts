/**
 * File chụp gồm mỗi dòng một đối tượng JSON. File này được tải lên như artifact của
 * một repo công khai, nên không chứa giá trị nào của cơ sở dữ liệu: mỗi ô chỉ còn một
 * mã băm có khóa, và dữ liệu ngoài các nơi thử chỉ còn số dòng cùng một mã băm chung.
 */
export const SNAPSHOT_FORMAT = 1;

/** Mỗi ô chiếm đúng ngần này ký tự trong chuỗi mã băm của dòng. */
export const CELL_LENGTH = 8;

export interface SnapshotTable {
	name: string;
	columns: readonly string[];
	/** Dòng của các nơi thử: mã dòng và chuỗi mã băm, mỗi cột một đoạn. */
	rows: ReadonlyMap<string, string>;
	/** Mọi dòng còn lại trong bảng. */
	others: { rows: number; digest: string };
}

export interface Snapshot {
	takenAt: string;
	/** Hai bản chụp khác khóa thì không so được. */
	keyCheck: string;
	/** Dấu của danh sách nơi thử; khác nhau là đang so hai thứ khác nhau. */
	scopeCheck: string;
	tables: ReadonlyMap<string, SnapshotTable>;
}

type Line =
	| {
			kind: "snapshot";
			format: number;
			takenAt: string;
			keyCheck: string;
			scopeCheck: string;
			tables: number;
	  }
	| {
			kind: "table";
			name: string;
			columns: readonly string[];
			rows: number;
			others: { rows: number; digest: string };
	  }
	| { kind: "row"; id: string; cells: string };

export function writeSnapshot(snapshot: Snapshot): string {
	const lines: Line[] = [
		{
			kind: "snapshot",
			format: SNAPSHOT_FORMAT,
			takenAt: snapshot.takenAt,
			keyCheck: snapshot.keyCheck,
			scopeCheck: snapshot.scopeCheck,
			tables: snapshot.tables.size,
		},
	];
	for (const { name, columns, rows, others } of snapshot.tables.values()) {
		lines.push({ kind: "table", name, columns, rows: rows.size, others });
		for (const [id, cells] of rows) lines.push({ kind: "row", id, cells });
	}
	return `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;
}

export function parseSnapshot(text: string): Snapshot {
	const [header, ...rest] = text
		.trimEnd()
		.split("\n")
		.map((line) => JSON.parse(line) as Line);
	if (header?.kind !== "snapshot" || header.format !== SNAPSHOT_FORMAT) {
		throw new Error("not a snapshot file of this version");
	}
	const tables = new Map<string, SnapshotTable>();
	let rows = new Map<string, string>();
	const sizes = new Map<Map<string, string>, number>();
	for (const line of rest) {
		if (line.kind === "table") {
			rows = new Map();
			sizes.set(rows, line.rows);
			const { name, columns, others } = line;
			tables.set(name, { name, columns, rows, others });
		} else if (line.kind === "row") {
			rows.set(line.id, line.cells);
		}
	}
	const isWhole =
		tables.size === header.tables &&
		[...sizes].every(([read, expected]) => read.size === expected);
	if (!isWhole) throw new Error("the snapshot file is incomplete");
	return {
		takenAt: header.takenAt,
		keyCheck: header.keyCheck,
		scopeCheck: header.scopeCheck,
		tables,
	};
}
