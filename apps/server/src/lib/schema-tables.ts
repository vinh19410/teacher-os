import * as schema from "@teacher-os/db/schema/index";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

/** Registered symbol Drizzle stamps on every table object; its value is the SQLite table name. */
const DRIZZLE_TABLE_NAME = Symbol.for("drizzle:Name");

function isSchemaTable(value: unknown): value is SQLiteTable {
	return (
		typeof value === "object" && value !== null && DRIZZLE_TABLE_NAME in value
	);
}

const schemaExports: readonly unknown[] = Object.values(schema);

/** Mọi bảng mà schema khai báo; danh sách tự lớn theo schema. */
export const SCHEMA_TABLES: readonly SQLiteTable[] =
	schemaExports.filter(isSchemaTable);
