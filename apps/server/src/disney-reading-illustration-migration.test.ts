/**
 * Verifies migrations 0115 (study_pack_exercise.image_url) and 0116
 * (backfill illustration for sysex-first-step-gt2-b01 and its materialized
 * assignment_prompt clones, both active and @superseded:) with seed parity,
 * INF-03 edit safety, idempotency, and Drizzle migrator compatibility.
 */

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import {
	seedStudyPacks,
	verifyStudyPackContentParity,
} from "@teacher-os/db/seed/study-packs";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, test } from "vitest";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);
const EXPECTED_IMAGE_URL =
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

describe("0115 & 0116 reading passage illustration migrations", () => {
	test("adds image_url, backfills b01 + active & @superseded: assignment_prompts, and preserves custom edits/diagrams", async () => {
		const client = createClient({ url: "file::memory:" });
		try {
			await applyThrough(client, "0114_assignment_prompt_word_bank.sql");
			await seedOrg(client, "org-1");
			await seedOrg(client, "org-2");
			await seedOrg(client, "org-3");

			// Pre-0115 study_pack_exercise rows (b01 + sibling b03)
			await client.execute({
				sql: "INSERT INTO study_pack_exercise (id, skill, part, type, title, band, level, intro, passage, audio_url, transcript, questions, option_bank, note, status, updated_at) VALUES (?, 'reading', 'p3', 'mcq', ?, '5.5', 'IELTS First Step', '', '<p>Disney passage</p>', '', '', '[]', '[]', '', 'ready', 500)",
				args: [
					"sysex-first-step-gt2-b01",
					"Buổi 1 — Disney will open theme park in Middle East",
				],
			});
			await client.execute({
				sql: "INSERT INTO study_pack_exercise (id, skill, part, type, title, band, level, intro, passage, audio_url, transcript, questions, option_bank, note, status, updated_at) VALUES (?, 'reading', 'p3', 'mcq', ?, '5.5', 'IELTS First Step', '', '<p>Train passage</p>', '', '', '[]', '[]', '', 'ready', 500)",
				args: [
					"sysex-first-step-gt2-b03",
					"Buổi 3 — Italy’s new high-speed train line",
				],
			});

			// Materialized prompts: active empty, superseded empty, custom non-empty, diagram empty, unrelated org prompt
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, image_url, questions, library_ref, status) VALUES (?, 'org-1', 'task2', '', 'reading', 'p3', 'mcq', 'Active b01', '', '<p>Disney</p>', '', '[]', 'library_exercise:sysex-first-step-gt2-b01', 'ready')",
				args: ["ap-active-b01"],
			});
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, image_url, questions, library_ref, status) VALUES (?, 'org-1', 'task2', '', 'reading', 'p3', 'mcq', 'Superseded b01', '', '<p>Disney</p>', '   ', '[]', 'library_exercise:sysex-first-step-gt2-b01@superseded:ap-sup-b01', 'ready')",
				args: ["ap-sup-b01"],
			});
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, image_url, questions, library_ref, status) VALUES (?, 'org-2', 'task2', '', 'reading', 'p3', 'mcq', 'Custom b01', '', '<p>Disney</p>', 'https://cdn.example.com/custom.png', '[]', 'library_exercise:sysex-first-step-gt2-b01', 'ready')",
				args: ["ap-custom-b01"],
			});
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, image_url, questions, library_ref, status) VALUES (?, 'org-3', 'task2', '', 'reading', 'p1', 'diagram', 'Diagram b01', '', '<p>Disney</p>', '', '[]', 'library_exercise:sysex-first-step-gt2-b01', 'ready')",
				args: ["ap-diagram-b01"],
			});
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, passage, image_url, questions, library_ref, status) VALUES (?, 'org-1', 'task2', '', 'reading', 'p3', 'mcq', 'Wildcard trap', '', '<p>Other</p>', '', '[]', 'libraryXexercise:sysex-first-step-gt2-b01', 'ready')",
				args: ["ap-trap-b01"],
			});

			await applyFile(client, findMigrationFile("0115_"));
			await applyFile(client, findMigrationFile("0116_"));

			const exB01 = await client.execute(
				"SELECT image_url, updated_at FROM study_pack_exercise WHERE id = 'sysex-first-step-gt2-b01'",
			);
			expect(exB01.rows[0]?.image_url).toBe(EXPECTED_IMAGE_URL);
			expect(Number(exB01.rows[0]?.updated_at)).toBeGreaterThan(500);

			const exB03 = await client.execute(
				"SELECT image_url FROM study_pack_exercise WHERE id = 'sysex-first-step-gt2-b03'",
			);
			expect(exB03.rows[0]?.image_url).toBe("");

			const promptRows = await client.execute(
				"SELECT id, image_url FROM assignment_prompt ORDER BY id",
			);
			const byId = Object.fromEntries(
				promptRows.rows.map((r) => [String(r.id), String(r.image_url)]),
			);
			expect(byId["ap-active-b01"]).toBe(EXPECTED_IMAGE_URL);
			expect(byId["ap-sup-b01"]).toBe(EXPECTED_IMAGE_URL);
			expect(byId["ap-custom-b01"]).toBe("https://cdn.example.com/custom.png");
			expect(byId["ap-diagram-b01"]).toBe("");
			expect(byId["ap-trap-b01"]).toBe("");

			// Idempotency: re-running 0116 does not touch updated_at when already backfilled
			await client.execute(
				"UPDATE study_pack_exercise SET updated_at = 1000 WHERE id = 'sysex-first-step-gt2-b01'",
			);
			await applyFile(client, findMigrationFile("0116_"));
			const afterSecond = await client.execute(
				"SELECT image_url, updated_at FROM study_pack_exercise WHERE id = 'sysex-first-step-gt2-b01'",
			);
			expect(afterSecond.rows[0]?.image_url).toBe(EXPECTED_IMAGE_URL);
			expect(Number(afterSecond.rows[0]?.updated_at)).toBe(1000);
		} finally {
			client.close();
		}
	});

	test("achieves verifyStudyPackContentParity() === true after 0115 + 0116 on previously seeded study packs", async () => {
		const client = createClient({ url: "file::memory:" });
		try {
			await applyThrough(client, "0115_study_pack_exercise_image_url.sql");
			await applyFile(client, findMigrationFile("0129_"));
			await applyFile(client, findMigrationFile("0149_"));
			await seedStudyPacks(client);

			// Simulate pre-0116 state where b01 had empty image_url
			await client.execute(
				"UPDATE study_pack_exercise SET image_url = '' WHERE id = 'sysex-first-step-gt2-b01'",
			);
			expect(await verifyStudyPackContentParity(client)).toBe(false);

			await applyFile(client, findMigrationFile("0116_"));
			expect(await verifyStudyPackContentParity(client)).toBe(true);
		} finally {
			client.close();
		}
	});

	test("runs cleanly via Drizzle migrate() from 0114 -> 0115 -> 0116 and preserves existing custom exercise image_url", async () => {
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
				sql: "INSERT INTO study_pack_exercise (id, skill, part, type, title, band, level, intro, passage, audio_url, transcript, questions, option_bank, note, status, updated_at) VALUES ('sysex-first-step-gt2-b01', 'reading', 'p3', 'mcq', 'Buổi 1', '5.5', 'IELTS First Step', '', '<p>Disney</p>', '', '', '[]', '[]', '', 'ready', 500)",
			});

			const db = drizzle(client, { schema });
			await migrate(db, { migrationsFolder: MIGRATIONS_DIR });

			const row = await client.execute(
				"SELECT image_url FROM study_pack_exercise WHERE id = 'sysex-first-step-gt2-b01'",
			);
			expect(row.rows[0]?.image_url).toBe(EXPECTED_IMAGE_URL);
		} finally {
			client.close();
		}
	});
});
