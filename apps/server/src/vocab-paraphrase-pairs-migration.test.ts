import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import { describe, expect, test } from "vitest";
import { MAX_WORD_INSERT_CHUNK } from "./lib/vocab/vocab-service";
import { MAX_CLONE_WORD_INSERT_CHUNK as MAX_LIBRARY_CLONE_WORD_INSERT_CHUNK } from "./routes/vocab-library";
import { MAX_CLONE_WORD_INSERT_CHUNK as MAX_TEACHER_CLONE_WORD_INSERT_CHUNK } from "./routes/vocab-teacher";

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

describe("migration 0131: add paraphrase_pairs to vocab_word & vocab_library_word + D1 chunk guard", () => {
	test("adds nullable paraphrase_pairs additively on populated tables and preserves Drizzle meta chain from 0130", async () => {
		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as { entries: Array<{ idx: number; tag: string }> };
		const entry131 = journal.entries.find((e) => e.idx === 131);
		expect(entry131?.tag).toBe("0131_vocab_paraphrase_pairs");

		const snap130 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0130_snapshot.json`, "utf8"),
		) as { id: string };
		const snap131 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0131_snapshot.json`, "utf8"),
		) as {
			prevId: string;
			tables: Record<
				string,
				{ columns: Record<string, { name: string; notNull: boolean }> }
			>;
		};
		expect(snap131.prevId).toBe(snap130.id);
		expect(snap131.tables.vocab_word?.columns.paraphrase_pairs?.notNull).toBe(
			false,
		);
		expect(
			snap131.tables.vocab_library_word?.columns.paraphrase_pairs?.notNull,
		).toBe(false);

		const client = createClient({ url: ":memory:" });
		try {
			await applyBefore(client, "0131_");

			// Seed existing rows before 0131
			await client.execute({
				sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
				args: ["org-1", "Org 1"],
			});
			await client.execute({
				sql: "INSERT INTO vocab_deck (id, org_id, class_id, title, lang, created_at, updated_at) VALUES (?, ?, NULL, ?, 'en', 1700000000000, 1700000000000)",
				args: ["deck-1", "org-1", "IELTS Reading"],
			});
			await client.execute({
				sql: "INSERT INTO vocab_word (id, deck_id, word, translation, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 1700000000000, 1700000000000)",
				args: ["word-existing", "deck-1", "surge", "tăng vọt"],
			});
			await client.execute({
				sql: "INSERT INTO vocab_library_course (id, name, sort_order, created_at, updated_at) VALUES (?, ?, 0, 1700000000000, 1700000000000)",
				args: ["libcourse-1", "IELTS Core"],
			});
			await client.execute({
				sql: "INSERT INTO vocab_library_deck (id, course_id, title, sort_order, created_at, updated_at) VALUES (?, ?, ?, 0, 1700000000000, 1700000000000)",
				args: ["libdeck-1", "libcourse-1", "Lesson 1"],
			});
			await client.execute({
				sql: "INSERT INTO vocab_library_word (id, deck_id, word, translation, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 1700000000000, 1700000000000)",
				args: ["libword-existing", "libdeck-1", "plummet", "giảm mạnh"],
			});

			await applyFile(client, findMigration("0131_"));

			const vocabWordCols = (
				await client.execute("PRAGMA table_info('vocab_word')")
			).rows.map((r) => String(r.name));
			expect(vocabWordCols).toContain("paraphrase_pairs");
			expect(vocabWordCols).toHaveLength(17);

			const libWordCols = (
				await client.execute("PRAGMA table_info('vocab_library_word')")
			).rows.map((r) => String(r.name));
			expect(libWordCols).toContain("paraphrase_pairs");
			expect(libWordCols).toHaveLength(14);

			// Existing rows remain intact with NULL paraphrase_pairs
			const existingWord = await client.execute({
				sql: "SELECT word, paraphrase_pairs FROM vocab_word WHERE id = ?",
				args: ["word-existing"],
			});
			expect(existingWord.rows[0]?.word).toBe("surge");
			expect(existingWord.rows[0]?.paraphrase_pairs).toBeNull();

			const existingLibWord = await client.execute({
				sql: "SELECT word, paraphrase_pairs FROM vocab_library_word WHERE id = ?",
				args: ["libword-existing"],
			});
			expect(existingLibWord.rows[0]?.word).toBe("plummet");
			expect(existingLibWord.rows[0]?.paraphrase_pairs).toBeNull();

			// D1 100 bind-variable guard: chunk * 17 columns must stay strictly under 100
			expect(MAX_WORD_INSERT_CHUNK).toBeLessThanOrEqual(5);
			expect(MAX_TEACHER_CLONE_WORD_INSERT_CHUNK).toBeLessThanOrEqual(5);
			expect(MAX_LIBRARY_CLONE_WORD_INSERT_CHUNK).toBeLessThanOrEqual(5);
			expect(MAX_WORD_INSERT_CHUNK * vocabWordCols.length).toBeLessThan(100);
			expect(
				MAX_TEACHER_CLONE_WORD_INSERT_CHUNK * vocabWordCols.length,
			).toBeLessThan(100);
			expect(
				MAX_LIBRARY_CLONE_WORD_INSERT_CHUNK * vocabWordCols.length,
			).toBeLessThan(100);
		} finally {
			client.close();
		}
	});
});
