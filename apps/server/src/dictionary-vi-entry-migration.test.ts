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

describe("migration 0133: create dictionary_vi_entry table", () => {
	test("creates dictionary_vi_entry table additively and keeps Drizzle meta chain from 0132", async () => {
		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const entry132 = journal.entries.find((e) => e.idx === 132);
		const entry133 = journal.entries.find((e) => e.idx === 133);
		expect(entry133?.tag).toBe("0133_dictionary_vi_entries");
		expect(entry133?.when).toBeGreaterThan(entry132?.when ?? 0);

		const snap132 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0132_snapshot.json`, "utf8"),
		) as { id: string };
		const snap133 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0133_snapshot.json`, "utf8"),
		) as {
			prevId: string;
			tables: Record<string, { name: string }>;
		};
		expect(snap133.prevId).toBe(snap132.id);
		expect(snap133.tables.dictionary_vi_entry?.name).toBe(
			"dictionary_vi_entry",
		);

		const client = createClient({ url: ":memory:" });
		try {
			await applyBefore(client, "0133_");
			await applyFile(client, findMigration("0133_"));

			const tableInfo = await client.execute(
				"PRAGMA table_info('dictionary_vi_entry')",
			);
			const colNames = tableInfo.rows.map((r) => String(r.name));
			expect(colNames).toEqual([
				"word",
				"phonetic",
				"translation",
				"payload_json",
				"source_version",
				"updated_at",
			]);

			const nowMs = Date.now();
			const payloadJson = JSON.stringify({
				meanings: [
					{
						partOfSpeech: "adjective",
						definitions: [
							{ definition: "Có khả năng phục hồi nhanh; co giãn, đàn hồi." },
						],
					},
				],
				examples: [
					{
						en: "A resilient local economy.",
						vi: "Một nền kinh tế địa phương có sức chống chịu tốt.",
					},
				],
			});

			await client.execute({
				sql: `INSERT INTO dictionary_vi_entry (word, phonetic, translation, payload_json, source_version, updated_at)
					VALUES (?, ?, ?, ?, ?, ?)`,
				args: [
					"resilient",
					"/rɪˈzɪl.jənt/",
					"Có khả năng phục hồi nhanh; co giãn, đàn hồi.",
					payloadJson,
					"kaikki-vi-test0000",
					nowMs,
				],
			});

			const row = await client.execute({
				sql: "SELECT word, phonetic, translation, payload_json, source_version, updated_at FROM dictionary_vi_entry WHERE word = ?",
				args: ["resilient"],
			});
			expect(row.rows[0]?.word).toBe("resilient");
			expect(row.rows[0]?.phonetic).toBe("/rɪˈzɪl.jənt/");
			expect(row.rows[0]?.translation).toContain("Có khả năng phục hồi");
			expect(row.rows[0]?.source_version).toBe("kaikki-vi-test0000");
		} finally {
			client.close();
		}
	});
});
