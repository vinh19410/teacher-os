import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterEach, describe, expect, test } from "vitest";
import { migrateTestDb } from "./migrate-test-db";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../migrations", import.meta.url).href,
);

const tempDirs: string[] = [];

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

function openDb() {
	return drizzle(createClient({ url: "file::memory:" }));
}

function writeMigrations(statements: string[]) {
	const dir = mkdtempSync(join(tmpdir(), "migrate-test-db-"));
	tempDirs.push(dir);
	mkdirSync(join(dir, "meta"));
	const entries = statements.map((sql, idx) => {
		const tag = `000${idx}_step`;
		writeFileSync(join(dir, `${tag}.sql`), sql);
		return { idx, version: "6", when: idx + 1, tag, breakpoints: true };
	});
	writeFileSync(
		join(dir, "meta/_journal.json"),
		JSON.stringify({ version: "7", dialect: "sqlite", entries }),
	);
	return dir;
}

async function describeDb(client: Client) {
	const objects = await client.execute(
		"SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name",
	);
	const contents: Record<string, unknown[]> = {};
	for (const row of objects.rows) {
		if (row.type !== "table") continue;
		const { rows } = await client.execute(`SELECT * FROM "${row.name}"`);
		contents[String(row.name)] = rows.map((entry) => Object.values(entry));
	}
	const foreignKeys = await client.execute("PRAGMA foreign_keys");
	return {
		objects: objects.rows.map((row) => Object.values(row)),
		contents,
		foreignKeys: foreignKeys.rows[0]?.foreign_keys,
	};
}

describe("migrateTestDb", () => {
	test("replayed database matches a real migrate() run", async () => {
		const real = openDb();
		await migrate(real, { migrationsFolder: MIGRATIONS_DIR });
		const first = openDb();
		await migrateTestDb(first, { migrationsFolder: MIGRATIONS_DIR });
		const replayed = openDb();
		await migrateTestDb(replayed, { migrationsFolder: MIGRATIONS_DIR });

		const expected = await describeDb(real.$client);
		expect(expected.objects.length).toBeGreaterThan(100);
		expect(await describeDb(first.$client)).toEqual(expected);
		expect(await describeDb(replayed.$client)).toEqual(expected);
	}, 30_000);

	test("replays rows inserted by migrations and keeps databases independent", async () => {
		const migrationsFolder = writeMigrations([
			"CREATE TABLE item (id TEXT PRIMARY KEY, note TEXT);",
			"INSERT INTO item VALUES ('a', NULL), ('b', 'it''s');",
		]);
		const first = openDb();
		await migrateTestDb(first, { migrationsFolder });
		await first.$client.execute("DELETE FROM item");
		const second = openDb();
		await migrateTestDb(second, { migrationsFolder });

		const { rows } = await second.$client.execute(
			"SELECT id, note FROM item ORDER BY id",
		);
		expect(rows.map((row) => [row.id, row.note])).toEqual([
			["a", null],
			["b", "it's"],
		]);
	});

	test("surfaces a broken migration on every call", async () => {
		const migrationsFolder = writeMigrations(["CREATE TABLE broken (;"]);
		await expect(
			migrateTestDb(openDb(), { migrationsFolder }),
		).rejects.toThrow();
		await expect(
			migrateTestDb(openDb(), { migrationsFolder }),
		).rejects.toThrow();
	});

	test("runs real migrations when the database already has tables", async () => {
		const migrationsFolder = writeMigrations([
			"CREATE TABLE item (id TEXT PRIMARY KEY);",
		]);
		await migrateTestDb(openDb(), { migrationsFolder });
		const existing = openDb();
		await existing.$client.execute("CREATE TABLE item (id TEXT PRIMARY KEY)");
		await expect(
			migrateTestDb(existing, { migrationsFolder }),
		).rejects.toThrow();
	});
});
