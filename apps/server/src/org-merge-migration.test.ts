import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { drizzle } from "drizzle-orm/libsql";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import { describe, expect, test } from "vitest";
import { buildApp, type Db } from "./app";
import { PROBE_QUERY } from "./routes/readiness";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);
const MIGRATION = "0145_org_merge.sql";
const NEW_TABLES = ["org_merge_batch", "org_merge_ledger", "user_write_lock"];

async function applyFiles(client: Client, include: (name: string) => boolean) {
	for (const name of readdirSync(MIGRATIONS_DIR).sort()) {
		if (!/^\d{4}_.+\.sql$/.test(name) || !include(name)) continue;
		const text = readFileSync(`${MIGRATIONS_DIR}/${name}`, "utf8");
		for (const part of text.split("--> statement-breakpoint")) {
			if (part.trim()) await client.execute(part);
		}
	}
}

async function catalog(client: Client) {
	const { rows } = await client.execute(
		"SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name",
	);
	return rows.map((row) => ({
		type: String(row.type),
		name: String(row.name),
		table: String(row.tbl_name),
		sql: String(row.sql),
	}));
}

/** Cơ sở dữ liệu đang chạy, có dữ liệu, ngay trước migration này. */
async function existingDatabase() {
	const client = createClient({ url: "file::memory:" });
	await applyFiles(client, (name) => name < MIGRATION);
	await client.execute("PRAGMA foreign_keys = ON;");
	await client.batch([
		"INSERT INTO user (id, name, email, email_verified, role) VALUES ('u', 'U', 'u@example.com', 1, 'teacher')",
		"INSERT INTO organization (id, name) VALUES ('org', 'Org')",
		"INSERT INTO membership (id, org_id, user_id, role) VALUES ('m', 'org', 'u', 'teacher')",
	]);
	return client;
}

describe("center merge migration", () => {
	test("only adds new tables and indexes to an existing database", async () => {
		const client = await existingDatabase();
		const before = await catalog(client);
		const rowsBefore = await client.execute("SELECT * FROM membership");

		await applyFiles(client, (name) => name === MIGRATION);

		const after = await catalog(client);
		const known = new Set(before.map((entry) => entry.name));
		expect(after.filter((entry) => known.has(entry.name))).toEqual(before);
		const added = after.filter((entry) => !known.has(entry.name));
		// Bảng cũ chỉ được thêm chỉ mục, và không phải chỉ mục duy nhất: dữ liệu đang
		// có không thể làm migration hỏng.
		const onOldTables = added.filter(
			({ table }) => !NEW_TABLES.includes(table),
		);
		expect(onOldTables).toMatchObject([
			{
				type: "index",
				name: "assignment_prompt_audio_key_idx",
				sql: expect.stringMatching(/^CREATE INDEX /),
			},
		]);
		expect(
			added.filter(({ type }) => type === "table").map(({ name }) => name),
		).toEqual(NEW_TABLES);
		const rowsAfter = await client.execute("SELECT * FROM membership");
		expect(rowsAfter.rows).toEqual(rowsBefore.rows);
		for (const table of NEW_TABLES) {
			const { rows } = await client.execute(`SELECT * FROM ${table}`);
			expect(rows).toEqual([]);
		}
	});

	test("the previous build stays ready on the newer schema, and this build needs it", async () => {
		const client = await existingDatabase();
		// Những gì bản trước đòi hỏi: mọi bảng, chỉ mục và số cột tại thời điểm đó.
		const names = (await catalog(client)).map((entry) => entry.name);
		const columns: Record<string, number> = {};
		for (const { type, name } of await catalog(client)) {
			if (type !== "table") continue;
			const info = await client.execute({
				sql: "SELECT count(*) AS n FROM pragma_table_info(?)",
				args: [name],
			});
			columns[name] = Number(info.rows[0]?.n);
		}
		const db = drizzle(client, { schema }) as unknown as Db;
		const app = buildApp({
			getDb: () => db,
			corsOrigin: "http://localhost:8001",
			getSessionUser: async () => null,
			authHandler: () => new Response(null),
		});
		expect((await app.request("/readyz")).status).toBe(503);

		await applyFiles(client, (name) => name >= MIGRATION);

		expect((await app.request("/readyz")).status).toBe(200);
		const probe = new SQLiteSyncDialect().sqlToQuery(PROBE_QUERY);
		const { rows } = await client.execute({
			sql: probe.sql,
			args: [JSON.stringify(names), JSON.stringify(columns)],
		});
		expect(Number(rows[0]?.present)).toBe(names.length);
		expect(Number(rows[0]?.lacking)).toBe(0);
	});
});
