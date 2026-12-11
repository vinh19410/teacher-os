import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import { describe, expect, test } from "vitest";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);

function migrationFiles(): string[] {
	return readdirSync(MIGRATIONS_DIR)
		.filter((name) => /^\d{4}_.+\.sql$/.test(name))
		.sort();
}

function statements(sql: string): string[] {
	return sql
		.split("--> statement-breakpoint")
		.map((part) => part.trim())
		.filter(Boolean);
}

async function applyFile(client: Client, fileName: string) {
	const sql = readFileSync(`${MIGRATIONS_DIR}/${fileName}`, "utf8");
	for (const statement of statements(sql)) {
		await client.execute(statement);
	}
}

async function applyBefore(client: Client, exclusivePrefix: string) {
	for (const fileName of migrationFiles()) {
		if (fileName >= exclusivePrefix) break;
		await applyFile(client, fileName);
	}
}

function findMigration(prefix: string): string {
	const file = migrationFiles().find((name) => name.startsWith(prefix));
	if (!file) throw new Error(`migration ${prefix} not found`);
	return file;
}

describe("migration 0130: create dictionary_cache table", () => {
	test("creates dictionary_cache table and expires_at index additively and keeps Drizzle meta chain from 0129", async () => {
		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as { entries: Array<{ idx: number; tag: string }> };
		const entry130 = journal.entries.find((e) => e.idx === 130);
		expect(entry130?.tag).toBe("0130_dictionary_cache");

		const snap129 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0129_snapshot.json`, "utf8"),
		) as { id: string };
		const snap130 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0130_snapshot.json`, "utf8"),
		) as {
			prevId: string;
			tables: Record<string, { name: string }>;
		};
		expect(snap130.prevId).toBe(snap129.id);
		expect(snap130.tables.dictionary_cache?.name).toBe("dictionary_cache");

		const client = createClient({ url: ":memory:" });
		try {
			await applyBefore(client, "0130_");
			await applyFile(client, findMigration("0130_"));

			const tableInfo = await client.execute(
				"PRAGMA table_info('dictionary_cache')",
			);
			const colNames = tableInfo.rows.map((r) => String(r.name));
			expect(colNames).toEqual([
				"word",
				"status",
				"payload_json",
				"expires_at",
				"updated_at",
			]);

			const indexInfo = await client.execute(
				"PRAGMA index_list('dictionary_cache')",
			);
			const indexNames = indexInfo.rows.map((r) => String(r.name));
			expect(indexNames).toContain("dictionary_cache_expires_at_idx");

			const nowMs = Date.now();
			const expiresMs = nowMs + 30 * 24 * 60 * 60 * 1000;
			await client.execute({
				sql: `INSERT INTO dictionary_cache (word, status, payload_json, expires_at, updated_at)
					VALUES (?, ?, ?, ?, ?)`,
				args: [
					"resilient",
					"found",
					JSON.stringify({ phonetic: "/rɪˈzɪl.jənt/", meanings: [] }),
					expiresMs,
					nowMs,
				],
			});
			await client.execute({
				sql: `INSERT INTO dictionary_cache (word, status, payload_json, expires_at, updated_at)
					VALUES (?, ?, ?, ?, ?)`,
				args: ["nonexistentxyz", "not_found", null, nowMs + 86_400_000, nowMs],
			});

			const foundRow = await client.execute({
				sql: "SELECT word, status, payload_json, expires_at, updated_at FROM dictionary_cache WHERE word = ?",
				args: ["resilient"],
			});
			expect(foundRow.rows[0]?.status).toBe("found");
			expect(foundRow.rows[0]?.payload_json).toContain("/rɪˈzɪl.jənt/");

			const negRow = await client.execute({
				sql: "SELECT word, status, payload_json FROM dictionary_cache WHERE word = ?",
				args: ["nonexistentxyz"],
			});
			expect(negRow.rows[0]?.status).toBe("not_found");
			expect(negRow.rows[0]?.payload_json).toBeNull();
		} finally {
			client.close();
		}
	});
});
