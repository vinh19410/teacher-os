import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, test } from "vitest";
import { buildApp, type Db } from "./app";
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

async function applyAfter(client: Client, afterExclusive: string) {
	for (const fileName of migrationFiles()) {
		if (fileName <= afterExclusive) continue;
		await applyFile(client, fileName);
	}
}

function findMigration(prefix: string): string {
	const file = migrationFiles().find((name) => name.startsWith(prefix));
	if (!file) throw new Error(`migration ${prefix} not found`);
	return file;
}

describe("migration 0138: quiz_attempt_media & speaking_transcript_analysis.file_results_json", () => {
	test("fails /readyz before 0138, backfills quiz_attempt media idempotently, enforces CHECK/CASCADE, and returns 200 on /readyz after 0138", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			await client.execute("PRAGMA foreign_keys = ON;");
			await applyThrough(client, findMigration("0137_"));

			await client.execute({
				sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
				args: ["org-1", "Org 1"],
			});
			for (const [id, name] of [
				["stu-1", "Student 1"],
				["stu-2", "Student 2"],
				["stu-3", "Student 3"],
			] as const) {
				await client.execute({
					sql: "INSERT INTO student (id, org_id, name, email, phone, zalo, parent_name, parent_phone) VALUES (?, ?, ?, '', '', '', '', '')",
					args: [id, "org-1", name],
				});
			}
			await client.execute({
				sql: "INSERT INTO class (id, org_id, name, type) VALUES (?, ?, ?, ?)",
				args: ["cls-1", "org-1", "IELTS 1", "ielts"],
			});
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
				args: [
					"prm-spk",
					"org-1",
					"task1",
					"",
					"speaking",
					"part2",
					"place",
					"Speaking Part 2",
					"Describe a place",
				],
			});
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
				args: [
					"prm-wrt",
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
				args: [
					"ca-spk",
					"org-1",
					"cls-1",
					"prm-spk",
					"HW Speaking",
					"2026-12-20",
				],
			});
			await client.execute({
				sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due) VALUES (?, ?, ?, ?, ?, ?)",
				args: [
					"ca-wrt",
					"org-1",
					"cls-1",
					"prm-wrt",
					"HW Writing",
					"2026-12-20",
				],
			});

			// 1. Speaking attempt với đầy đủ 5 cột media_*
			await client.execute({
				sql: `INSERT INTO quiz_attempt
					(id, org_id, assignment_id, student_id, mode, status, questions_snapshot,
					 media_key, media_name, media_type, media_size, media_uploaded_at, started_at, submitted_at)
					VALUES (?, ?, ?, ?, 'assignment', 'submitted', '[]', ?, ?, ?, ?, ?, ?, ?)`,
				args: [
					"att-spk-full",
					"org-1",
					"ca-spk",
					"stu-1",
					"quiz-media/org-1/att-spk-full/k1.mp3",
					"part1.mp3",
					"audio/mpeg",
					4096,
					1700000005000,
					1700000001000,
					1700000006000,
				],
			});
			// 2. Speaking attempt legacy thiếu metadata (NULL name/type/size/media_uploaded_at)
			await client.execute({
				sql: `INSERT INTO quiz_attempt
					(id, org_id, assignment_id, student_id, mode, status, questions_snapshot,
					 media_key, media_name, media_type, media_size, media_uploaded_at, started_at)
					VALUES (?, ?, ?, ?, 'assignment', 'in_progress', '[]', ?, NULL, NULL, NULL, NULL, ?)`,
				args: [
					"att-spk-legacy",
					"org-1",
					"ca-spk",
					"stu-2",
					"quiz-media/org-1/att-spk-legacy/legacy.mp4",
					1700000000123,
				],
			});
			// 3. Writing attempt không có media_key (không được backfill)
			await client.execute({
				sql: `INSERT INTO quiz_attempt
					(id, org_id, assignment_id, student_id, mode, status, questions_snapshot, media_key)
					VALUES (?, ?, ?, ?, 'assignment', 'submitted', '[]', NULL)`,
				args: ["att-wrt", "org-1", "ca-wrt", "stu-3"],
			});

			const libsql = drizzle(client, { schema });
			const app = buildApp({
				getDb: () => libsql as unknown as Db,
				corsOrigin: ["http://localhost:8001"],
				getSessionUser: async () => null,
				authHandler: () => new Response("auth stub", { status: 404 }),
			});

			// Trước 0138: /readyz phải trả 503 {"ok":false}
			const readyBefore = await app.request("/readyz");
			expect(readyBefore.status).toBe(503);
			expect(await readyBefore.json()).toEqual({ ok: false });

			await applyFile(client, findMigration("0138_"));

			// Kiểm tra bảng + 3 index + cột file_results_json tồn tại
			const objectsRes = await client.execute(
				`SELECT type, name FROM sqlite_master
				 WHERE name IN (
					'quiz_attempt_media',
					'quiz_attempt_media_attempt_pos_uq',
					'quiz_attempt_media_org_attempt_idx',
					'quiz_attempt_media_org_idx'
				 )`,
			);
			expect(objectsRes.rows).toHaveLength(4);

			const staCols = await client.execute(
				"SELECT name FROM pragma_table_info('speaking_transcript_analysis')",
			);
			expect(staCols.rows.map((r) => String(r.name))).toContain(
				"file_results_json",
			);

			// Backfill: tạo 2 dòng đúng id 'qam_' || id và position = 1; Writing không có
			const backfilled = await client.execute(
				`SELECT id, attempt_id, org_id, position, media_key, media_name, media_type, media_size, uploaded_at
				 FROM quiz_attempt_media ORDER BY id ASC`,
			);
			expect(backfilled.rows).toHaveLength(2);
			expect(backfilled.rows.map((r) => ({ ...r }))).toEqual([
				{
					id: "qam_att-spk-full",
					attempt_id: "att-spk-full",
					org_id: "org-1",
					position: 1,
					media_key: "quiz-media/org-1/att-spk-full/k1.mp3",
					media_name: "part1.mp3",
					media_type: "audio/mpeg",
					media_size: 4096,
					uploaded_at: 1700000005000,
				},
				{
					id: "qam_att-spk-legacy",
					attempt_id: "att-spk-legacy",
					org_id: "org-1",
					position: 1,
					media_key: "quiz-media/org-1/att-spk-legacy/legacy.mp4",
					media_name: "",
					media_type: "",
					media_size: 0,
					uploaded_at: 1700000000123,
				},
			]);

			// Idempotent khi chạy lại statement backfill cuối file 0138
			const sql0138 = readFileSync(
				`${MIGRATIONS_DIR}/${findMigration("0138_")}`,
				"utf8",
			);
			const backfillStmt = statements(sql0138).at(-1);
			expect(backfillStmt).toBeDefined();
			if (backfillStmt) {
				await client.execute(backfillStmt);
			}
			const afterRepeat = await client.execute(
				"SELECT COUNT(*) AS n FROM quiz_attempt_media",
			);
			expect(Number(afterRepeat.rows[0]?.n)).toBe(2);

			// CHECK constraint position >= 1
			await expect(
				client.execute({
					sql: `INSERT INTO quiz_attempt_media
						(id, attempt_id, org_id, position, media_key, media_name, media_type, media_size, uploaded_at)
						VALUES (?, ?, ?, 0, 'k', 'a.mp3', 'audio/mpeg', 10, 1)`,
					args: ["bad-pos", "att-spk-full", "org-1"],
				}),
			).rejects.toThrow();

			// CHECK constraint media_size >= 0
			await expect(
				client.execute({
					sql: `INSERT INTO quiz_attempt_media
						(id, attempt_id, org_id, position, media_key, media_name, media_type, media_size, uploaded_at)
						VALUES (?, ?, ?, 2, 'k', 'a.mp3', 'audio/mpeg', -1, 1)`,
					args: ["bad-size", "att-spk-full", "org-1"],
				}),
			).rejects.toThrow();

			// UNIQUE(attempt_id, position) chặn position trùng, cho phép position = 2
			await expect(
				client.execute({
					sql: `INSERT INTO quiz_attempt_media
						(id, attempt_id, org_id, position, media_key, media_name, media_type, media_size, uploaded_at)
						VALUES (?, ?, ?, 1, 'k2', 'b.mp3', 'audio/mpeg', 10, 2)`,
					args: ["dup-pos", "att-spk-full", "org-1"],
				}),
			).rejects.toThrow();

			await client.execute({
				sql: `INSERT INTO quiz_attempt_media
					(id, attempt_id, org_id, position, media_key, media_name, media_type, media_size, uploaded_at)
					VALUES (?, ?, ?, 2, 'k2', 'b.mp3', 'audio/mpeg', 10, 2)`,
				args: ["pos-2", "att-spk-full", "org-1"],
			});

			// ON DELETE CASCADE khi xoá quiz_attempt
			await client.execute({
				sql: "DELETE FROM quiz_attempt WHERE id = ?",
				args: ["att-spk-full"],
			});
			const cascaded = await client.execute({
				sql: "SELECT id FROM quiz_attempt_media WHERE attempt_id = ?",
				args: ["att-spk-full"],
			});
			expect(cascaded.rows).toHaveLength(0);

			// Áp dụng các migration tiếp theo sau 0138 trước khi kiểm tra contract /readyz hiện hành
			await applyAfter(client, findMigration("0138_"));

			// Sau 0138 (và mọi migration kế tiếp): PROBE_QUERY & GET /readyz phải trả 200 {"ok":true}
			const readyAfter = await app.request("/readyz");
			expect(readyAfter.status).toBe(200);
			expect(await readyAfter.json()).toEqual({ ok: true });

			const probe = (await libsql.get(PROBE_QUERY)) as {
				present?: number;
				columns?: number;
			};
			expect(Number(probe.present)).toBeGreaterThan(0);
			expect(Number(probe.columns)).toBeGreaterThan(0);
		} finally {
			client.close();
		}
	});

	test("giữ thứ tự tăng dần when trong _journal.json và nối liền prevId từ 0137 -> 0138", () => {
		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const entry137 = journal.entries.find((e) => e.idx === 137);
		const entry138 = journal.entries.find((e) => e.idx === 138);
		expect(entry137).toBeDefined();
		expect(entry138).toBeDefined();
		expect(entry137?.tag).toBe("0137_api_perf_total_questions_and_indexes");
		expect(entry138?.tag).toBe("0138_quiz_attempt_media");
		expect(entry138?.when).toBeGreaterThan(entry137?.when ?? 0);

		for (let i = 1; i < journal.entries.length; i++) {
			const prev = journal.entries[i - 1];
			const curr = journal.entries[i];
			expect(curr?.when, `${curr?.tag} vs ${prev?.tag}`).toBeGreaterThan(
				prev?.when ?? 0,
			);
		}

		const snap137 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0137_snapshot.json`, "utf8"),
		) as { id: string; prevId: string };
		const snap138 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0138_snapshot.json`, "utf8"),
		) as { id: string; prevId: string };
		expect(snap138.prevId).toBe(snap137.id);
	});

	test("Drizzle migrate() nâng cấp gia tăng từ 0137 lên 0138 và từ DB trống", async () => {
		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const entry137 = journal.entries.find((e) => e.idx === 137);
		const entry138 = journal.entries.find((e) => e.idx === 138);
		expect(entry137).toBeDefined();
		expect(entry138).toBeDefined();

		const incrementalClient = createClient({ url: ":memory:" });
		const freshClient = createClient({ url: ":memory:" });
		try {
			await incrementalClient.execute("PRAGMA foreign_keys = ON;");
			await applyThrough(incrementalClient, findMigration("0137_"));
			await incrementalClient.execute(`
				CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
					id SERIAL PRIMARY KEY,
					hash text NOT NULL,
					created_at numeric
				)
			`);
			await incrementalClient.execute({
				sql: 'INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)',
				args: ["0137-baseline", entry137?.when ?? 0],
			});

			const incrementalDb = drizzle(incrementalClient, { schema });
			await migrate(incrementalDb, { migrationsFolder: MIGRATIONS_DIR });

			const applied138 = await incrementalClient.execute({
				sql: 'SELECT created_at FROM "__drizzle_migrations" WHERE created_at = ?',
				args: [entry138?.when ?? 0],
			});
			expect(applied138.rows).toHaveLength(1);

			await freshClient.execute("PRAGMA foreign_keys = ON;");
			const freshDb = drizzle(freshClient, { schema });
			await migrate(freshDb, { migrationsFolder: MIGRATIONS_DIR });

			const readyApp = buildApp({
				getDb: () => freshDb as unknown as Db,
				corsOrigin: ["http://localhost:8001"],
				getSessionUser: async () => null,
				authHandler: () => new Response("auth stub", { status: 404 }),
			});
			const ready = await readyApp.request("/readyz");
			expect(ready.status).toBe(200);
			expect(await ready.json()).toEqual({ ok: true });
		} finally {
			incrementalClient.close();
			freshClient.close();
		}
	});
});
