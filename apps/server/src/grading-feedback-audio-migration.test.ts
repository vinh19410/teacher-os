import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, test } from "vitest";
import { PROBE_QUERY } from "./routes/readiness";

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

async function applyThrough(client: Client, maxInclusive: string) {
	for (const fileName of migrationFiles()) {
		if (fileName > maxInclusive) break;
		await applyFile(client, fileName);
	}
}

function findMigration(prefix: string): string {
	const file = migrationFiles().find((name) => name.startsWith(prefix));
	if (!file) throw new Error(`migration ${prefix} not found`);
	return file;
}

describe("migration 0136: grading feedback audio columns & draft staging table", () => {
	test("backfills quiz_attempt feedback_audio_* NULLs, enforces CHECK constraint, supports CASCADE delete, and satisfies PROBE_QUERY", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			await client.execute("PRAGMA foreign_keys = ON;");
			await applyThrough(client, findMigration("0135_"));

			await client.execute({
				sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
				args: ["org-1", "Org 1"],
			});
			await client.execute({
				sql: "INSERT INTO student (id, org_id, name, email, phone, zalo, parent_name, parent_phone) VALUES (?, ?, ?, '', '', '', '', '')",
				args: ["stu-1", "org-1", "Student 1"],
			});
			await client.execute({
				sql: "INSERT INTO student (id, org_id, name, email, phone, zalo, parent_name, parent_phone) VALUES (?, ?, ?, '', '', '', '', '')",
				args: ["stu-2", "org-1", "Student 2"],
			});
			await client.execute({
				sql: "INSERT INTO class (id, org_id, name, type) VALUES (?, ?, ?, ?)",
				args: ["cls-1", "org-1", "IELTS 1", "ielts"],
			});
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
				args: [
					"prm-1",
					"org-1",
					"task2",
					"opinion",
					"writing",
					"task2",
					"opinion",
					"Writing Task 2",
					"Discuss both views",
				],
			});
			await client.execute({
				sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due) VALUES (?, ?, ?, ?, ?, ?)",
				args: ["ca-1", "org-1", "cls-1", "prm-1", "HW 1", "2026-12-20"],
			});

			const legacyScores = JSON.stringify({
				task: 6.5,
				coherence: 7,
				lexical: 6,
				grammar: 6.5,
			});
			await client.execute({
				sql: "INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, mode, status, questions_snapshot, grade_scores, grade_scale, grade_feedback, graded_at) VALUES (?, ?, ?, ?, 'assignment', 'submitted', '[]', ?, 'ielts', 'Bài viết mạch lạc', 1700000000000)",
				args: ["att-graded", "org-1", "ca-1", "stu-1", legacyScores],
			});
			await client.execute({
				sql: "INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, mode, status, questions_snapshot) VALUES (?, ?, ?, ?, 'assignment', 'submitted', '[]')",
				args: ["att-ungraded", "org-1", "ca-1", "stu-2"],
			});
			await client.execute({
				sql: "INSERT INTO ai_grading_draft (attempt_id, org_id, skill, status) VALUES (?, ?, 'writing', 'teacher_reviewing')",
				args: ["att-ungraded", "org-1"],
			});

			await applyFile(client, findMigration("0136_"));

			const gradedRow = await client.execute({
				sql: `SELECT grade_scores, grade_feedback, feedback_audio_key, feedback_audio_type,
					feedback_audio_size, feedback_audio_duration_sec, feedback_audio_uploaded_at
					FROM quiz_attempt WHERE id = ?`,
				args: ["att-graded"],
			});
			expect(gradedRow.rows[0]?.grade_scores).toBe(legacyScores);
			expect(gradedRow.rows[0]?.grade_feedback).toBe("Bài viết mạch lạc");
			expect(gradedRow.rows[0]?.feedback_audio_key).toBeNull();
			expect(gradedRow.rows[0]?.feedback_audio_type).toBeNull();
			expect(gradedRow.rows[0]?.feedback_audio_size).toBeNull();
			expect(gradedRow.rows[0]?.feedback_audio_duration_sec).toBeNull();
			expect(gradedRow.rows[0]?.feedback_audio_uploaded_at).toBeNull();

			// Insert hợp lệ với action = 'replace'
			await client.execute({
				sql: `INSERT INTO grading_feedback_audio_draft
					(attempt_id, org_id, action, audio_key, audio_type, audio_size, duration_sec, uploaded_at, version, updated_at, updated_by)
					VALUES (?, ?, 'replace', ?, 'audio/webm', 2048, 12, 1700000001000, 1, 1700000001000, 'user-1')`,
				args: [
					"att-ungraded",
					"org-1",
					"grading-feedback-audio/org-1/att-ungraded/k1.webm",
				],
			});

			// Insert hợp lệ với action = 'delete' (5 cột audio = NULL)
			await client.execute({
				sql: `INSERT INTO grading_feedback_audio_draft
					(attempt_id, org_id, action, audio_key, audio_type, audio_size, duration_sec, uploaded_at, version, updated_at, updated_by)
					VALUES (?, ?, 'delete', NULL, NULL, NULL, NULL, NULL, 1, 1700000002000, 'user-1')`,
				args: ["att-graded", "org-1"],
			});

			// Ràng buộc CHECK từ chối replace thiếu metadata
			await client.execute({
				sql: "DELETE FROM grading_feedback_audio_draft WHERE attempt_id = ?",
				args: ["att-ungraded"],
			});
			await expect(
				client.execute({
					sql: `INSERT INTO grading_feedback_audio_draft
						(attempt_id, org_id, action, audio_key, audio_type, audio_size, duration_sec, uploaded_at, version, updated_at, updated_by)
						VALUES (?, ?, 'replace', NULL, 'audio/webm', 100, 5, 1700000001000, 1, 1700000001000, 'user-1')`,
					args: ["att-ungraded", "org-1"],
				}),
			).rejects.toThrow();

			// Ràng buộc CHECK từ chối delete còn audio_key
			await expect(
				client.execute({
					sql: `UPDATE grading_feedback_audio_draft SET audio_key = 'stale' WHERE attempt_id = ?`,
					args: ["att-graded"],
				}),
			).rejects.toThrow();

			// Ràng buộc CHECK từ chối action lạ
			await expect(
				client.execute({
					sql: `INSERT INTO grading_feedback_audio_draft
						(attempt_id, org_id, action, audio_key, audio_type, audio_size, duration_sec, uploaded_at, version, updated_at, updated_by)
						VALUES (?, ?, 'unknown', NULL, NULL, NULL, NULL, NULL, 1, 1700000001000, 'user-1')`,
					args: ["att-ungraded", "org-1"],
				}),
			).rejects.toThrow();

			// Insert lại replace để test ON DELETE CASCADE khi xoá quiz_attempt
			await client.execute({
				sql: `INSERT INTO grading_feedback_audio_draft
					(attempt_id, org_id, action, audio_key, audio_type, audio_size, duration_sec, uploaded_at, version, updated_at, updated_by)
					VALUES (?, ?, 'replace', ?, 'audio/mp4', 4096, 18, 1700000003000, 1, 1700000003000, 'user-1')`,
				args: [
					"att-ungraded",
					"org-1",
					"grading-feedback-audio/org-1/att-ungraded/k2.m4a",
				],
			});
			await client.execute({
				sql: "DELETE FROM quiz_attempt WHERE id = ?",
				args: ["att-ungraded"],
			});
			const cascaded = await client.execute({
				sql: "SELECT attempt_id FROM grading_feedback_audio_draft WHERE attempt_id = ?",
				args: ["att-ungraded"],
			});
			expect(cascaded.rows).toHaveLength(0);

			// PROBE_QUERY kiểm schema đồng bộ readiness (/readyz)
			const libsql = drizzle(client, { schema });
			const probe = (await libsql.get(PROBE_QUERY)) as {
				present?: number;
				lacking?: number;
			};
			expect(Number(probe.present)).toBeGreaterThan(0);
			// DB này mới áp dụng tới 0136 nên probe phải báo còn bảng thiếu cột.
			expect(probe.lacking).toBeGreaterThan(0);
		} finally {
			client.close();
		}
	});

	test("giữ thứ tự tăng dần khi trong _journal.json và nối liền prevId từ 0135 -> 0136", () => {
		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const entry135 = journal.entries.find((e) => e.idx === 135);
		const entry136 = journal.entries.find((e) => e.idx === 136);
		expect(entry135).toBeDefined();
		expect(entry136).toBeDefined();
		expect(entry135?.tag).toBe("0135_quiz_attempt_option_bank_snapshot");
		expect(entry136?.tag).toBe("0136_grading_feedback_audio");
		expect(entry136?.when).toBeGreaterThan(entry135?.when ?? 0);

		for (let i = 1; i < journal.entries.length; i++) {
			const prev = journal.entries[i - 1];
			const curr = journal.entries[i];
			expect(curr?.when, `${curr?.tag} vs ${prev?.tag}`).toBeGreaterThan(
				prev?.when ?? 0,
			);
		}

		const snap135 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0135_snapshot.json`, "utf8"),
		) as { id: string; prevId: string };
		const snap136 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0136_snapshot.json`, "utf8"),
		) as { id: string; prevId: string };
		expect(snap136.prevId).toBe(snap135.id);
	});

	test("Drizzle migrate() nâng cấp gia tăng sạch từ DB đã ở 0135 lên 0136", async () => {
		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const entry135 = journal.entries.find((e) => e.idx === 135);
		const entry136 = journal.entries.find((e) => e.idx === 136);
		expect(entry135).toBeDefined();
		expect(entry136).toBeDefined();

		const client = createClient({ url: ":memory:" });
		try {
			await client.execute("PRAGMA foreign_keys = ON;");
			await applyThrough(client, findMigration("0135_"));

			await client.execute(`
				CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
					id SERIAL PRIMARY KEY,
					hash text NOT NULL,
					created_at numeric
				)
			`);
			await client.execute({
				sql: 'INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)',
				args: ["0135-baseline", entry135?.when ?? 0],
			});

			const beforeTable = await client.execute(
				"SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'grading_feedback_audio_draft'",
			);
			expect(beforeTable.rows).toHaveLength(0);

			const libsql = drizzle(client, { schema });
			await migrate(libsql, { migrationsFolder: MIGRATIONS_DIR });

			const afterTable = await client.execute(
				"SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'grading_feedback_audio_draft'",
			);
			expect(afterTable.rows).toHaveLength(1);

			const attemptCols = await client.execute(
				"SELECT name FROM pragma_table_info('quiz_attempt')",
			);
			const colNames = attemptCols.rows.map((r) => String(r.name));
			for (const col of [
				"feedback_audio_key",
				"feedback_audio_type",
				"feedback_audio_size",
				"feedback_audio_duration_sec",
				"feedback_audio_uploaded_at",
			]) {
				expect(colNames).toContain(col);
			}

			const applied136 = await client.execute({
				sql: 'SELECT created_at FROM "__drizzle_migrations" WHERE created_at = ?',
				args: [entry136?.when ?? 0],
			});
			expect(applied136.rows).toHaveLength(1);

			const probe = (await libsql.get(PROBE_QUERY)) as {
				present?: number;
				lacking?: number;
			};
			expect(Number(probe.present)).toBeGreaterThan(0);
			expect(probe.lacking).toBe(0);
		} finally {
			client.close();
		}
	});
});
