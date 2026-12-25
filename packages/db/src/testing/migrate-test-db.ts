import type { Client, InStatement, InValue } from "@libsql/client";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";

type TestDb = LibSQLDatabase<Record<string, unknown>> & { $client: Client };

const ROWS_PER_INSERT = 100;
const snapshots = new Map<string, Promise<InStatement[]>>();

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

async function listSchemaObjects(client: Client) {
	const { rows } = await client.execute(
		"SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY rowid",
	);
	return rows.map((row) => ({
		type: String(row.type),
		name: String(row.name),
		sql: String(row.sql),
	}));
}

async function captureSnapshot(client: Client): Promise<InStatement[]> {
	const objects = await listSchemaObjects(client);
	const tables = objects.filter((object) => object.type === "table");
	const statements: InStatement[] = tables.map((table) => table.sql);
	for (const table of tables) {
		const { columns, rows } = await client.execute(
			`SELECT * FROM ${quote(table.name)}`,
		);
		const tuple = `(${columns.map(() => "?").join(", ")})`;
		for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
			const chunk = rows.slice(i, i + ROWS_PER_INSERT);
			statements.push({
				sql: `INSERT INTO ${quote(table.name)} (${columns.map(quote).join(", ")}) VALUES ${chunk.map(() => tuple).join(", ")}`,
				args: chunk.flatMap((row) =>
					columns.map((_, column) => row[column] as InValue),
				),
			});
		}
	}
	// Index/trigger/view sau dữ liệu để trigger không chạy lại khi nạp hàng.
	for (const object of objects) {
		if (object.type !== "table") statements.push(object.sql);
	}
	return statements;
}

/**
 * Thay cho `migrate()` trong test cần nhiều DB trống ở schema mới nhất.
 *
 * Vitest cô lập module theo file, nên mỗi file test vẫn chạy toàn bộ migration
 * thật ở lần gọi đầu; các lần sau phát lại schema + dữ liệu mà migration đã tạo.
 * DB đã có bảng luôn đi qua `migrate()` thật. Test kiểm tra chính migration
 * phải gọi thẳng `migrate()`.
 */
export async function migrateTestDb(
	db: TestDb,
	config: { migrationsFolder: string },
): Promise<void> {
	const client = db.$client;
	if ((await listSchemaObjects(client)).length > 0) {
		await migrate(db, config);
		return;
	}
	const existing = snapshots.get(config.migrationsFolder);
	if (existing) {
		await client.migrate(await existing);
		return;
	}
	const created = migrate(db, config).then(() => captureSnapshot(client));
	snapshots.set(config.migrationsFolder, created);
	try {
		await created;
	} catch (error) {
		snapshots.delete(config.migrationsFolder);
		throw error;
	}
}
