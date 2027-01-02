/**
 * Verifies migration 0118 (backfill illustrations for all 72 remaining reading
 * exercises across First Step/GT2 and Foun/GT1 plus their materialized active
 * and @superseded: assignment_prompt clones) with seed parity, custom edit &
 * diagram safety, b01 Disney preservation, idempotency, and Drizzle migrator
 * compatibility.
 */

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import {
	loadStudyPackSeedData,
	seedStudyPacks,
	verifyStudyPackContentParity,
} from "@teacher-os/db/seed/study-packs";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, test } from "vitest";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);
const B01_IMAGE_URL =
	"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp";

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

async function seedOrg(client: Client, id: string) {
	await client.execute({
		sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
		args: [id, `Org ${id}`],
	});
}

describe("0118 reading passage illustrations backfill migration", () => {
	test("backfills all 72 reading exercises + active & @superseded: assignment_prompts while preserving b01, custom edits, diagrams, and wildcard traps", async () => {
		const client = createClient({ url: "file::memory:" });
		try {
			await applyThrough(client, "0117_vocab_word_image_and_synonyms.sql");
			await seedOrg(client, "org-1");
			await seedOrg(client, "org-2");

			const seedData = loadStudyPackSeedData();
			const readingExercises = seedData.exercises.filter(
				(ex) =>
					ex.skill === "reading" && !ex.id.startsWith("sysex-ielts-bridge-"),
			);
			expect(readingExercises).toHaveLength(73);

			for (const ex of readingExercises) {
				await client.execute({
					sql: "INSERT INTO study_pack_exercise (id, skill, part, type, title, band, level, intro, passage, audio_url, transcript, image_url, questions, option_bank, note, status, updated_at) VALUES (?, 'reading', ?, ?, ?, ?, ?, '', '<p>Passage</p>', '', '', ?, '[]', '[]', '', 'ready', 500)",
					args: [
						ex.id,
						ex.part,
						ex.type,
						ex.title,
						ex.band,
						ex.level,
						ex.id === "sysex-first-step-gt2-b01" ? B01_IMAGE_URL : "",
					],
				});
			}

			// Materialized prompts across both packs: active empty, superseded empty, custom non-empty, diagram empty, wildcard trap
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, image_url, questions, library_ref, status) VALUES (?, 'org-1', 'task2', '', 'reading', 'p3', 'mcq', 'Active b03', '', '<p>Train</p>', '', '[]', 'library_exercise:sysex-first-step-gt2-b03', 'ready')",
				args: ["ap-active-b03"],
			});
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, image_url, questions, library_ref, status) VALUES (?, 'org-1', 'task2', '', 'reading', 'p3', 'mcq', 'Superseded foun b02', '', '<p>Family</p>', '  ', '[]', 'library_exercise:sysex-foun-gt1-b02@superseded:ap-sup-foun-b02', 'ready')",
				args: ["ap-sup-foun-b02"],
			});
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, image_url, questions, library_ref, status) VALUES (?, 'org-2', 'task2', '', 'reading', 'p3', 'mcq', 'Custom b05', '', '<p>IG</p>', 'https://cdn.example.com/custom.png', '[]', 'library_exercise:sysex-first-step-gt2-b05', 'ready')",
				args: ["ap-custom-b05"],
			});
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, image_url, questions, library_ref, status) VALUES (?, 'org-1', 'task2', '', 'reading', 'p1', 'diagram', 'Diagram foun b04', '', '<p>Routine</p>', '', '[]', 'library_exercise:sysex-foun-gt1-b04', 'ready')",
				args: ["ap-diagram-foun-b04"],
			});
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, image_url, questions, library_ref, status) VALUES (?, 'org-1', 'task2', '', 'reading', 'p3', 'mcq', 'Wildcard trap', '', '<p>Other</p>', '', '[]', 'libraryXexercise:sysex-first-step-gt2-b03', 'ready')",
				args: ["ap-trap-b03"],
			});

			await applyFile(client, findMigrationFile("0118_"));

			const exRows = await client.execute(
				"SELECT id, image_url, updated_at FROM study_pack_exercise ORDER BY id",
			);
			const expectedById = new Map(
				readingExercises.map((ex) => [ex.id, ex.imageUrl]),
			);
			for (const row of exRows.rows) {
				const id = String(row.id);
				expect(String(row.image_url)).toBe(expectedById.get(id));
				if (id === "sysex-first-step-gt2-b01") {
					expect(Number(row.updated_at)).toBe(500);
				} else {
					expect(Number(row.updated_at)).toBeGreaterThan(500);
				}
			}

			const promptRows = await client.execute(
				"SELECT id, image_url FROM assignment_prompt ORDER BY id",
			);
			const byPromptId = Object.fromEntries(
				promptRows.rows.map((r) => [String(r.id), String(r.image_url)]),
			);
			expect(byPromptId["ap-active-b03"]).toBe(
				expectedById.get("sysex-first-step-gt2-b03"),
			);
			expect(byPromptId["ap-sup-foun-b02"]).toBe(
				expectedById.get("sysex-foun-gt1-b02"),
			);
			expect(byPromptId["ap-custom-b05"]).toBe(
				"https://cdn.example.com/custom.png",
			);
			expect(byPromptId["ap-diagram-foun-b04"]).toBe("");
			expect(byPromptId["ap-trap-b03"]).toBe("");

			// Idempotency: re-running 0117 leaves updated_at untouched
			await client.execute(
				"UPDATE study_pack_exercise SET updated_at = 1000 WHERE id = 'sysex-foun-gt1-b02'",
			);
			await applyFile(client, findMigrationFile("0118_"));
			const rerun = await client.execute(
				"SELECT updated_at FROM study_pack_exercise WHERE id = 'sysex-foun-gt1-b02'",
			);
			expect(Number(rerun.rows[0]?.updated_at)).toBe(1000);
		} finally {
			client.close();
		}
	});

	test("achieves verifyStudyPackContentParity() === true after 0118 on pre-0118 seeded study packs", async () => {
		const client = createClient({ url: "file::memory:" });
		try {
			await applyThrough(client, "0117_vocab_word_image_and_synonyms.sql");
			await applyFile(client, findMigrationFile("0129_"));
			await applyFile(client, findMigrationFile("0149_"));
			await seedStudyPacks(client);

			// Simulate pre-0118 state where only b01 has image_url
			await client.execute(
				"UPDATE study_pack_exercise SET image_url = '' WHERE skill = 'reading' AND id <> 'sysex-first-step-gt2-b01'",
			);
			expect(await verifyStudyPackContentParity(client)).toBe(false);

			await applyFile(client, findMigrationFile("0118_"));
			expect(await verifyStudyPackContentParity(client)).toBe(true);
		} finally {
			client.close();
		}
	});

	test("runs cleanly via Drizzle migrate() from 0114 -> 0118", async () => {
		const client = createClient({ url: "file::memory:" });
		try {
			await applyThrough(client, "0114_assignment_prompt_word_bank.sql");
			const journal = JSON.parse(
				readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
			) as { entries: Array<{ idx: number; when: number }> };
			const entry114 = journal.entries.find((e) => e.idx === 114);
			await client.execute(`
				CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
					id SERIAL PRIMARY KEY,
					hash text NOT NULL,
					created_at numeric
				)
			`);
			await client.execute({
				sql: 'INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)',
				args: ["seeded-through-0114", entry114?.when ?? 0],
			});
			await client.execute({
				sql: "INSERT INTO study_pack_exercise (id, skill, part, type, title, band, level, intro, passage, audio_url, transcript, questions, option_bank, note, status, updated_at) VALUES ('sysex-foun-gt1-b67', 'reading', 'p3', 'mcq', 'Buổi 67', '5.0', 'IELTS Foundation', '', '<p>Films</p>', '', '', '[]', '[]', '', 'ready', 500)",
			});

			const db = drizzle(client, { schema });
			await migrate(db, { migrationsFolder: MIGRATIONS_DIR });

			const row = await client.execute(
				"SELECT image_url FROM study_pack_exercise WHERE id = 'sysex-foun-gt1-b67'",
			);
			expect(String(row.rows[0]?.image_url)).toMatch(
				/^\/study-pack-images\/foun-gt1-discipline\/b67-/,
			);
		} finally {
			client.close();
		}
	});
});
