import {
	addDaysISO,
	vietnamDateTimeMs,
	vietnamTodayISO,
} from "@teacher-os/api/vietnam-date";
import { getTableName, is, SQL } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { getTableColumns } from "drizzle-orm/utils";
import { inventoryOf } from "../org-merge/inventory";
import type { SqlRow, SqlValue } from "./d1-connection";
import type { TableRows } from "./row-writer";

const HOUR_MS = 3_600_000;
/** Dữ liệu có từ lúc mở không gian làm việc, trước mọi buổi học. */
const OPENED_DAYS_AGO = 160;

/** Một số giả ngẫu nhiên từ 0 tới 1, luôn như nhau với cùng một nhãn. */
export function chance(label: string): number {
	let hash = 2_166_136_261;
	for (const char of label) {
		hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16_777_619);
	}
	hash = Math.imul(hash ^ (hash >>> 15), 2_246_822_507);
	hash = Math.imul(hash ^ (hash >>> 13), 3_266_489_909);
	return ((hash ^ (hash >>> 16)) >>> 0) / 2 ** 32;
}

/** Mỗi cột đều có giá trị; giờ mà cơ sở dữ liệu tự điền thì lấy `at`. */
function toRow(table: SQLiteTable, values: object, at: Date): SqlRow {
	const given = new Map<string, unknown>(Object.entries(values));
	const row: SqlRow = {};
	for (const [key, column] of Object.entries(getTableColumns(table))) {
		let value = given.get(key);
		if (value === undefined && column.hasDefault) {
			value = column.dataType === "date" ? at : column.default;
			if (is(value, SQL)) value = null;
		}
		if (value === undefined || value === null) {
			if (column.notNull) {
				throw new Error(`${getTableName(table)}.${column.name} needs a value`);
			}
			row[column.name] = null;
		} else {
			const stored: unknown = column.mapToDriverValue(value);
			row[column.name] =
				typeof stored === "boolean" ? Number(stored) : (stored as SqlValue);
		}
	}
	return row;
}

/** Bảng được trỏ tới đứng trước bảng trỏ tới nó. */
function parentsFirst(tables: ReadonlyMap<string, SqlRow[]>): TableRows[] {
	const ordered = new Map<string, SqlRow[]>();
	const visit = (table: string) => {
		const rows = tables.get(table);
		if (!rows || ordered.has(table)) return;
		for (const parent of Object.values(inventoryOf(table).foreignKeys)) {
			if (parent !== table) visit(parent);
		}
		ordered.set(table, rows);
	};
	for (const table of tables.keys()) visit(table);
	return [...ordered].map(([table, rows]) => ({ table, rows }));
}

export interface SeedOwner {
	/** Phần đầu của mọi mã, để nhận ra và để hai lần chạy ra cùng một mã. */
	prefix: string;
	orgId: string;
	userId: string;
	email: string;
}

/**
 * Nơi các dòng được gom lại. Mọi ngày tính lùi từ `base`, nên chạy lại vào ngày khác
 * với cùng mốc đó vẫn ra đúng những dòng cũ.
 */
export class SeedContext {
	readonly owner: SeedOwner;
	readonly base: Date;
	readonly todayISO: string;
	private readonly rows = new Map<string, SqlRow[]>();

	constructor(owner: SeedOwner, base: Date) {
		this.owner = owner;
		this.base = base;
		this.todayISO = vietnamTodayISO(base);
	}

	get orgId(): string {
		return this.owner.orgId;
	}

	id(kind: string, ...numbers: (number | string)[]): string {
		const parts = numbers.map((n) =>
			typeof n === "number" ? String(n).padStart(3, "0") : n,
		);
		return [this.owner.prefix, kind, ...parts].join("-");
	}

	/** Ngày cách hôm chốt mốc `days` ngày về trước. */
	dayBefore(days: number): string {
		return addDaysISO(this.todayISO, -days);
	}

	/** Giờ Việt Nam vào một ngày. */
	at(dateISO: string, time: string): Date {
		return new Date(vietnamDateTimeMs(dateISO, time));
	}

	ago(days: number, hours = 0): Date {
		return new Date(this.base.getTime() - (days * 24 + hours) * HOUR_MS);
	}

	chance(label: string): number {
		return chance(`${this.owner.prefix}:${label}`);
	}

	/** `at` là lúc dòng được tạo. */
	add<T extends SQLiteTable>(
		table: T,
		values: T["$inferInsert"],
		at: Date = this.ago(OPENED_DAYS_AGO),
	): void {
		const name = getTableName(table);
		const rows = this.rows.get(name) ?? [];
		rows.push(toRow(table, values, at));
		this.rows.set(name, rows);
	}

	tables(): TableRows[] {
		return parentsFirst(this.rows);
	}
}
