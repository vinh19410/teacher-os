/**
 * Verifies migration 0125 (strip leading "Paraphrase:" prefix and trailing
 * IELTS skill tags "(Reading)" / "(Listening)" / "(Basic Listening)" /
 * "(Writing)" / "(Speaking)" from vocab_word.example) while preserving real
 * internal parentheses, untouched non-paraphrase rows, empty-to-NULL cleanup,
 * idempotency, and Drizzle migrator compatibility.
 */

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, test } from "vitest";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);

function migrationFiles(dir = MIGRATIONS_DIR): string[] {
	return readdirSync(dir)
		.filter((name) => /^\d{4}_.+\.sql$/.test(name))
		.sort();
}

function statements(sql: string): string[] {
	return sql
		.split("--> statement-breakpoint")
		.map((part) => part.trim())
		.filter(Boolean);
}

function findMigrationFile(prefix: string): string {
	const file = migrationFiles().find((name) => name.startsWith(prefix));
	if (!file) throw new Error(`migration ${prefix} not found`);
	return file;
}

async function applyFile(client: Client, fileName: string) {
	const sql = readFileSync(`${MIGRATIONS_DIR}/${fileName}`, "utf8");
	for (const statement of statements(sql)) {
		await client.execute(statement);
	}
}

async function applyThrough(client: Client, maxInclusive: string) {
	for (const fileName of migrationFiles()) {
		if (fileName > maxInclusive) break;
		await applyFile(client, fileName);
	}
}

describe("0125 clean paraphrase vocab examples migration", () => {
	test("cleans Paraphrase prefix and trailing skill tags, preserves real parentheses and non-paraphrase rows, and stays idempotent", async () => {
		const client = createClient({ url: "file::memory:" });
		try {
			await applyThrough(
				client,
				"0124_rename_study_packs_to_self_study_plan.sql",
			);

			await client.execute({
				sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
				args: ["org-1", "Org 1"],
			});
			await client.execute({
				sql: "INSERT INTO vocab_deck (id, org_id, title, lang) VALUES (?, ?, ?, ?)",
				args: ["deck-1", "org-1", "Week 01 - Paraphrase Pairs", "en"],
			});

			const seedRows: Array<{
				id: string;
				word: string;
				translation: string;
				example: string | null;
				expected: string | null;
				shouldModify: boolean;
			}> = [
				{
					id: "w-reading",
					word: "detect a fire",
					translation: "phát hiện đám cháy",
					example: "Paraphrase: see / hear a fire (Reading)",
					expected: "see / hear a fire",
					shouldModify: true,
				},
				{
					id: "w-paren-inner-1",
					word: "urged",
					translation: "thúc giục",
					example: "Paraphrase: encouraged (strongly) (Reading)",
					expected: "encouraged (strongly)",
					shouldModify: true,
				},
				{
					id: "w-paren-inner-2",
					word: "she was a scientist years ago",
					translation: "bà là nhà khoa học",
					example: "Paraphrase: Helen Tungate (a scientist) (Listening)",
					expected: "Helen Tungate (a scientist)",
					shouldModify: true,
				},
				{
					id: "w-paren-inner-3",
					word: "it can be hired out for meetings",
					translation: "phòng cộng đồng",
					example:
						"Paraphrase: a community room for meetings (also possible to study there) (Listening)",
					expected:
						"a community room for meetings (also possible to study there)",
					shouldModify: true,
				},
				{
					id: "w-basic-listening",
					word: "it's difficult to meet each other",
					translation: "khó gặp nhau",
					example: "Paraphrase: it's hard to get together (Basic Listening)",
					expected: "it's hard to get together",
					shouldModify: true,
				},
				{
					id: "w-writing",
					word: "stressful",
					translation: "căng thẳng",
					example: "Paraphrase: demanding / high-pressure (Writing)",
					expected: "demanding / high-pressure",
					shouldModify: true,
				},
				{
					id: "w-speaking",
					word: "articulate",
					translation: "nói lưu loát",
					example: "Paraphrase: speak fluently (Speaking)",
					expected: "speak fluently",
					shouldModify: true,
				},
				{
					id: "w-case-ws-nbsp",
					word: "detect",
					translation: "phát hiện",
					example: "\u00a0 paraphrase :  see / hear a fire (reading) \t\n",
					expected: "see / hear a fire",
					shouldModify: true,
				},
				{
					id: "w-no-skill-tag",
					word: "proceed",
					translation: "tiến lên",
					example: "Paraphrase: keep moving",
					expected: "keep moving",
					shouldModify: true,
				},
				{
					id: "w-empty-after-skill",
					word: "empty-skill",
					translation: "trống",
					example: "Paraphrase: (Reading)",
					expected: null,
					shouldModify: true,
				},
				{
					id: "w-empty-spaces",
					word: "empty-spaces",
					translation: "trống 2",
					example: "Paraphrase:   ",
					expected: null,
					shouldModify: true,
				},
				// Untouched control rows
				{
					id: "w-ctrl-null",
					word: "null-ex",
					translation: "không có ví dụ",
					example: null,
					expected: null,
					shouldModify: false,
				},
				{
					id: "w-ctrl-normal",
					word: "get along with",
					translation: "hòa thuận với",
					example: "I get along with my new classmates very well.",
					expected: "I get along with my new classmates very well.",
					shouldModify: false,
				},
				{
					id: "w-ctrl-word-paraphrase",
					word: "paraphrase",
					translation: "diễn giải",
					example: "He gave us a quick paraphrase of what had been said.",
					expected: "He gave us a quick paraphrase of what had been said.",
					shouldModify: false,
				},
				{
					id: "w-ctrl-sentence-colon",
					word: "rewrite",
					translation: "viết lại",
					example: "Paraphrase this sentence: detect a fire",
					expected: "Paraphrase this sentence: detect a fire",
					shouldModify: false,
				},
				{
					id: "w-ctrl-skill-only",
					word: "practice",
					translation: "luyện tập",
					example: "She is practicing English (Reading)",
					expected: "She is practicing English (Reading)",
					shouldModify: false,
				},
				{
					id: "w-ctrl-already-clean",
					word: "clean",
					translation: "sạch",
					example: "see / hear a fire",
					expected: "see / hear a fire",
					shouldModify: false,
				},
			];

			for (const [idx, row] of seedRows.entries()) {
				await client.execute({
					sql: "INSERT INTO vocab_word (id, deck_id, word, entry_type, translation, example, sort_order, created_at, updated_at) VALUES (?, ?, ?, 'chunk', ?, ?, ?, 500, 500)",
					args: [row.id, "deck-1", row.word, row.translation, row.example, idx],
				});
			}

			const file0125 = findMigrationFile("0125_");
			await applyFile(client, file0125);

			const afterFirst = await client.execute(
				"SELECT id, example, updated_at FROM vocab_word",
			);
			const byIdFirst = new Map(
				afterFirst.rows.map((r) => [
					String(r.id),
					{
						example: r.example === null ? null : String(r.example),
						updatedAt: Number(r.updated_at),
					},
				]),
			);

			for (const row of seedRows) {
				const actual = byIdFirst.get(row.id);
				expect(actual, `row ${row.id}`).toBeDefined();
				expect(actual?.example, `example for ${row.id}`).toBe(row.expected);
				if (row.shouldModify) {
					expect(
						actual?.updatedAt,
						`updated_at bumped for ${row.id}`,
					).toBeGreaterThan(500);
				} else {
					expect(actual?.updatedAt, `updated_at unchanged for ${row.id}`).toBe(
						500,
					);
				}
			}

			// Re-run migration: must be 100% idempotent with zero updated_at changes
			await applyFile(client, file0125);
			const afterSecond = await client.execute(
				"SELECT id, example, updated_at FROM vocab_word",
			);
			for (const r of afterSecond.rows) {
				const id = String(r.id);
				const first = byIdFirst.get(id);
				expect(r.example === null ? null : String(r.example)).toBe(
					first?.example ?? null,
				);
				expect(Number(r.updated_at)).toBe(first?.updatedAt);
			}
		} finally {
			client.close();
		}
	});

	test("Drizzle migrate() applies cleanly through 0125 and _journal/_snapshot chain is valid", async () => {
		const rawSql = readFileSync(
			`${MIGRATIONS_DIR}/0125_clean_paraphrase_vocab_examples.sql`,
			"utf8",
		);
		const stmts = statements(rawSql);
		expect(stmts.length).toBe(1);
		for (const stmt of stmts) {
			expect(Buffer.byteLength(stmt, "utf8")).toBeLessThan(50_000);
		}

		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as {
			entries: Array<{
				idx: number;
				tag: string;
				when: number;
				breakpoints: boolean;
			}>;
		};
		const entry0125Idx = journal.entries.findIndex(
			(e) => e.tag === "0125_clean_paraphrase_vocab_examples",
		);
		expect(entry0125Idx).toBeGreaterThan(0);
		const entryPrev = journal.entries[entry0125Idx - 1];
		const entry0125 = journal.entries[entry0125Idx];
		expect(entryPrev?.tag).toBe("0124_rename_study_packs_to_self_study_plan");
		expect(entry0125?.breakpoints).toBe(true);
		expect(entry0125?.when ?? 0).toBeGreaterThan(entryPrev?.when ?? 0);

		const snap124 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0124_snapshot.json`, "utf8"),
		) as { id: string };
		const snap125 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0125_snapshot.json`, "utf8"),
		) as { id: string; prevId: string };
		expect(snap125.prevId).toBe(snap124.id);
		expect(snap125.id).not.toBe(snap124.id);

		const client = createClient({ url: "file::memory:" });
		try {
			const db = drizzle(client, { schema });
			await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
			const rows = await client.execute(
				"SELECT COUNT(*) AS cnt FROM __drizzle_migrations",
			);
			expect(Number(rows.rows[0]?.cnt)).toBe(journal.entries.length);
		} finally {
			client.close();
		}
	});
});
