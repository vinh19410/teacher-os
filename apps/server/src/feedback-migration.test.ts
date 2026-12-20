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

describe("migration 0139: student_feedback_form & lesson.completed_at", () => {
	test("fails /readyz before 0139, applies cleanly, enforces CHECK & partial unique indexes, uses indexed EXPLAIN QUERY PLAN, and returns 200 on /readyz", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			await client.execute("PRAGMA foreign_keys = ON;");
			await applyThrough(client, findMigration("0138_"));

			await client.execute({
				sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
				args: ["org-1", "Org 1"],
			});
			await client.execute({
				sql: "INSERT INTO class (id, org_id, name, type) VALUES (?, ?, ?, ?)",
				args: ["cls-1", "org-1", "IELTS 6.5", "ielts"],
			});
			await client.execute({
				sql: "INSERT INTO student (id, org_id, name, email, phone, zalo, parent_name, parent_phone) VALUES (?, ?, ?, '', '', '', '', '')",
				args: ["stu-1", "org-1", "Student 1"],
			});
			await client.execute({
				sql: "INSERT INTO enrollment (id, org_id, class_id, student_id, status) VALUES (?, ?, ?, ?, 'active')",
				args: ["enr-1", "org-1", "cls-1", "stu-1"],
			});
			await client.execute({
				sql: "INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status) VALUES (?, ?, ?, ?, 1, '19:00', 90, '2026-12-01', 'completed')",
				args: ["les-1", "org-1", "cls-1", "enr-1"],
			});
			await client.execute({
				sql: "INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status) VALUES (?, ?, ?, ?, 3, '19:00', 90, '2026-12-10', 'upcoming')",
				args: ["les-2", "org-1", "cls-1", "enr-1"],
			});

			const libsql = drizzle(client, { schema });
			const app = buildApp({
				getDb: () => libsql as unknown as Db,
				corsOrigin: ["http://localhost:8001"],
				getSessionUser: async () => null,
				authHandler: () => new Response("auth stub", { status: 404 }),
			});

			const readyBefore = await app.request("/readyz");
			expect(readyBefore.status).toBe(503);
			expect(await readyBefore.json()).toEqual({ ok: false });

			await applyFile(client, findMigration("0139_"));

			// lesson cũ có completed_at === null và giữ nguyên status
			const legacyLessons = await client.execute(
				"SELECT id, status, completed_at FROM lesson ORDER BY id ASC",
			);
			expect(legacyLessons.rows.map((r) => ({ ...r }))).toEqual([
				{ id: "les-1", status: "completed", completed_at: null },
				{ id: "les-2", status: "upcoming", completed_at: null },
			]);

			// Kiểm tra đủ 7 bảng mới và 24 index mới trong sqlite_master
			const expectedObjects = [
				"feedback_form",
				"feedback_form_status_updated_idx",
				"feedback_form_org_status_idx",
				"feedback_question",
				"feedback_question_form_pos_idx",
				"feedback_trigger_rule",
				"feedback_trigger_rule_uniqueness_uq",
				"feedback_trigger_rule_form_idx",
				"feedback_trigger_rule_active_scope_idx",
				"feedback_manual_batch",
				"feedback_manual_batch_form_created_idx",
				"feedback_manual_batch_created_idx",
				"feedback_manual_batch_org_created_idx",
				"feedback_dispatch",
				"feedback_dispatch_auto_dedupe_uq",
				"feedback_dispatch_pending_manual_uq",
				"feedback_dispatch_student_pending_idx",
				"feedback_dispatch_form_status_idx",
				"feedback_dispatch_batch_idx",
				"feedback_dispatch_rule_idx",
				"feedback_dispatch_org_class_idx",
				"feedback_response",
				"feedback_response_dispatch_uq",
				"feedback_response_form_submitted_idx",
				"feedback_response_form_org_class_idx",
				"feedback_response_student_idx",
				"feedback_response_answer",
				"feedback_response_answer_response_question_uq",
				"feedback_response_answer_form_q_rating_idx",
				"feedback_response_answer_form_q_opt_idx",
				"feedback_response_answer_form_type_q_idx",
			];
			const objectsRes = await client.execute({
				sql: `SELECT name FROM sqlite_master WHERE name IN (${expectedObjects.map(() => "?").join(",")})`,
				args: expectedObjects,
			});
			expect(objectsRes.rows).toHaveLength(expectedObjects.length);

			// Seed hợp lệ để kiểm tra CHECK & unique indexes
			await client.execute({
				sql: `INSERT INTO feedback_form (id, org_id, title, status, allow_skip, version, question_count, created_by_user_id, created_by_email, updated_by_user_id, updated_by_email)
				      VALUES ('f-1', 'org-1', 'Form 1', 'active', 1, 1, 1, 'u-adm', 'adm@test.local', 'u-adm', 'adm@test.local')`,
				args: [],
			});

			// CHECK feedback_form
			await expect(
				client.execute(
					`INSERT INTO feedback_form (id, title, status, created_by_user_id, created_by_email, updated_by_user_id, updated_by_email)
					 VALUES ('f-bad', 'Bad', 'invalid', 'u', 'e', 'u', 'e')`,
				),
			).rejects.toThrow();

			// CHECK feedback_question
			await expect(
				client.execute(
					`INSERT INTO feedback_question (id, form_id, position, type, label)
					 VALUES ('q-bad', 'f-1', 0, 'bad_type', 'Label')`,
				),
			).rejects.toThrow();
			await expect(
				client.execute(
					`INSERT INTO feedback_question (id, form_id, position, type, label)
					 VALUES ('q-bad-pos', 'f-1', -1, 'rating', 'Label')`,
				),
			).rejects.toThrow();

			// CHECK feedback_trigger_rule (scope, type, class_type)
			await expect(
				client.execute(
					`INSERT INTO feedback_trigger_rule (id, form_id, trigger_type, milestone_session_number, scope, org_id, class_id, class_type, uniqueness_key, effective_from, created_by_user_id, created_by_email)
					 VALUES ('r-bad-1', 'f-1', 'session_milestone', NULL, 'org', 'org-1', NULL, NULL, 'k1', 1000, 'u', 'e')`,
				),
			).rejects.toThrow();
			await expect(
				client.execute(
					`INSERT INTO feedback_trigger_rule (id, form_id, trigger_type, milestone_session_number, scope, org_id, class_id, class_type, uniqueness_key, effective_from, created_by_user_id, created_by_email)
					 VALUES ('r-bad-2', 'f-1', 'course_end', 3, 'org', 'org-1', NULL, NULL, 'k2', 1000, 'u', 'e')`,
				),
			).rejects.toThrow();
			await expect(
				client.execute(
					`INSERT INTO feedback_trigger_rule (id, form_id, trigger_type, milestone_session_number, scope, org_id, class_id, class_type, uniqueness_key, effective_from, created_by_user_id, created_by_email)
					 VALUES ('r-bad-3', 'f-1', 'course_end', NULL, 'class', 'org-1', 'cls-1', 'ielts', 'k3', 1000, 'u', 'e')`,
				),
			).rejects.toThrow();
			await client.execute(
				`INSERT INTO feedback_trigger_rule (id, form_id, trigger_type, milestone_session_number, scope, org_id, class_id, class_type, uniqueness_key, effective_from, created_by_user_id, created_by_email)
				 VALUES ('r-ok', 'f-1', 'session_milestone', 3, 'org', 'org-1', NULL, 'ielts', 'f-1:org:org-1:all:ielts:session_milestone:3', 1000, 'u', 'e')`,
			);

			// CHECK feedback_manual_batch
			await expect(
				client.execute(
					`INSERT INTO feedback_manual_batch (id, form_id, org_id, target_type, class_id, target_class_ids_json, triggered_by_user_id, triggered_by_email)
					 VALUES ('b-bad', 'f-1', 'org-1', 'class', 'cls-1', NULL, 'u', 'e')`,
				),
			).rejects.toThrow();
			await client.execute(
				`INSERT INTO feedback_manual_batch (id, form_id, org_id, target_type, class_id, target_class_ids_json, triggered_by_user_id, triggered_by_email)
				 VALUES ('b-1', 'f-1', 'org-1', 'class', 'cls-1', '["cls-1"]', 'u', 'e')`,
			);

			// CHECK feedback_dispatch (source + status/cancelled_at)
			await expect(
				client.execute(
					`INSERT INTO feedback_dispatch (id, org_id, form_id, student_id, source, auto_dedupe_key, manual_dedupe_key, status)
					 VALUES ('d-bad-src', 'org-1', 'f-1', 'stu-1', 'auto', NULL, 'manual:k', 'pending')`,
				),
			).rejects.toThrow();
			await expect(
				client.execute(
					`INSERT INTO feedback_dispatch (id, org_id, form_id, student_id, source, auto_dedupe_key, status, cancelled_at)
					 VALUES ('d-bad-can', 'org-1', 'f-1', 'stu-1', 'auto', 'auto:bad', 'cancelled', NULL)`,
				),
			).rejects.toThrow();
			await expect(
				client.execute(
					`INSERT INTO feedback_dispatch (id, org_id, form_id, student_id, source, auto_dedupe_key, status, submitted_at, cancelled_at)
					 VALUES ('d-bad-both', 'org-1', 'f-1', 'stu-1', 'auto', 'auto:bad2', 'cancelled', 1000, 1000)`,
				),
			).rejects.toThrow();

			// Unique index feedback_dispatch_auto_dedupe_uq
			await client.execute(
				`INSERT INTO feedback_dispatch (id, org_id, form_id, student_id, class_id, enrollment_id, source, trigger_rule_id, auto_dedupe_key, status)
				 VALUES ('d-auto-1', 'org-1', 'f-1', 'stu-1', 'cls-1', 'enr-1', 'auto', 'r-ok', 'auto:r-ok:enr-1', 'pending')`,
			);
			await expect(
				client.execute(
					`INSERT INTO feedback_dispatch (id, org_id, form_id, student_id, class_id, enrollment_id, source, trigger_rule_id, auto_dedupe_key, status)
					 VALUES ('d-auto-2', 'org-1', 'f-1', 'stu-1', 'cls-1', 'enr-1', 'auto', 'r-ok', 'auto:r-ok:enr-1', 'pending')`,
				),
			).rejects.toThrow();

			// Partial unique index feedback_dispatch_pending_manual_uq
			await client.execute(
				`INSERT INTO feedback_dispatch (id, org_id, form_id, student_id, source, manual_batch_id, manual_dedupe_key, status)
				 VALUES ('d-man-1', 'org-1', 'f-1', 'stu-1', 'manual', 'b-1', 'manual:f-1:stu-1:direct', 'pending')`,
			);
			await expect(
				client.execute(
					`INSERT INTO feedback_dispatch (id, org_id, form_id, student_id, source, manual_batch_id, manual_dedupe_key, status)
					 VALUES ('d-man-dup', 'org-1', 'f-1', 'stu-1', 'manual', 'b-1', 'manual:f-1:stu-1:direct', 'pending')`,
				),
			).rejects.toThrow();

			// Sau khi chuyển sang cancelled -> cho phép tạo đợt manual pending mới
			await client.execute(
				`UPDATE feedback_dispatch SET status = 'cancelled', cancelled_at = 2000 WHERE id = 'd-man-1'`,
			);
			await client.execute(
				`INSERT INTO feedback_dispatch (id, org_id, form_id, student_id, source, manual_batch_id, manual_dedupe_key, status)
				 VALUES ('d-man-2', 'org-1', 'f-1', 'stu-1', 'manual', 'b-1', 'manual:f-1:stu-1:direct', 'pending')`,
			);

			// CHECK feedback_response_answer
			await client.execute(
				`INSERT INTO feedback_response (id, dispatch_id, org_id, form_id, form_version, student_id, source, form_snapshot_json, answers_json)
				 VALUES ('resp-1', 'd-man-2', 'org-1', 'f-1', 1, 'stu-1', 'manual', '{}', '[]')`,
			);
			await expect(
				client.execute(
					`INSERT INTO feedback_response_answer (id, response_id, org_id, form_id, question_id, question_type, question_label_snapshot, rating_value, submitted_at)
					 VALUES ('ans-bad-rating', 'resp-1', 'org-1', 'f-1', 'q1', 'rating', 'L', 6, 1000)`,
				),
			).rejects.toThrow();
			await expect(
				client.execute(
					`INSERT INTO feedback_response_answer (id, response_id, org_id, form_id, question_id, question_type, question_label_snapshot, single_option_id, submitted_at)
					 VALUES ('ans-bad-sc', 'resp-1', 'org-1', 'f-1', 'q2', 'single_choice', 'L', NULL, 1000)`,
				),
			).rejects.toThrow();

			// EXPLAIN QUERY PLAN: không full-table SCAN trên các truy vấn nóng
			const hotQueries: Array<{
				name: string;
				sql: string;
				expectedIndex: string;
			}> = [
				{
					name: "rule active scope",
					sql: "SELECT id FROM feedback_trigger_rule WHERE enabled = 1 AND scope = 'org' AND org_id = 'org-1'",
					expectedIndex: "feedback_trigger_rule_active_scope_idx",
				},
				{
					name: "auto dedupe lookup",
					sql: "SELECT auto_dedupe_key FROM feedback_dispatch WHERE auto_dedupe_key IS NOT NULL AND auto_dedupe_key = 'auto:r-ok:enr-1'",
					expectedIndex: "feedback_dispatch_auto_dedupe_uq",
				},
				{
					name: "lesson by enrollment",
					sql: "SELECT id, status, completed_at FROM lesson WHERE enrollment_id = 'enr-1'",
					expectedIndex: "lesson_enrollment_idx",
				},
				{
					name: "student pending queue",
					sql: "SELECT id FROM feedback_dispatch WHERE org_id = 'org-1' AND student_id = 'stu-1' AND status = 'pending' ORDER BY created_at",
					expectedIndex: "feedback_dispatch_student_pending_idx",
				},
				{
					name: "pending manual dedupe",
					sql: "SELECT id FROM feedback_dispatch WHERE org_id = 'org-1' AND manual_dedupe_key = 'manual:f-1:stu-1:direct' AND status = 'pending' AND manual_dedupe_key IS NOT NULL",
					expectedIndex: "feedback_dispatch_pending_manual_uq",
				},
				{
					name: "rating stats",
					sql: "SELECT AVG(rating_value) FROM feedback_response_answer WHERE form_id = 'f-1' AND question_id = 'q1'",
					expectedIndex: "feedback_response_answer_form_q_rating_idx",
				},
				{
					name: "single choice stats",
					sql: "SELECT single_option_id, COUNT(*) FROM feedback_response_answer WHERE form_id = 'f-1' AND question_id = 'q2' GROUP BY single_option_id",
					expectedIndex: "feedback_response_answer_form_q_opt_idx",
				},
				{
					name: "responses by form",
					sql: "SELECT id FROM feedback_response WHERE form_id = 'f-1' ORDER BY submitted_at DESC, id DESC",
					expectedIndex: "feedback_response_form_submitted_idx",
				},
			];

			for (const q of hotQueries) {
				const plan = await client.execute(`EXPLAIN QUERY PLAN ${q.sql}`);
				const details = plan.rows
					.map((r) => String(r.detail ?? ""))
					.join(" | ");
				expect(details, q.name).toContain(q.expectedIndex);
				expect(details, q.name).not.toMatch(/\bSCAN\b/i);
			}

			// Áp dụng các migration tiếp theo sau 0139 trước khi kiểm tra contract /readyz hiện hành
			await applyAfter(client, findMigration("0139_"));

			// Sau 0139 (và mọi migration kế tiếp): PROBE_QUERY & GET /readyz phải trả 200 {"ok":true}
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

	test("giữ thứ tự tăng dần when trong _journal.json (when = 1797849600000) và nối liền prevId từ 0138 -> 0139", () => {
		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const entry138 = journal.entries.find((e) => e.idx === 138);
		const entry139 = journal.entries.find((e) => e.idx === 139);
		expect(entry138).toBeDefined();
		expect(entry139).toBeDefined();
		expect(entry138?.tag).toBe("0138_quiz_attempt_media");
		expect(entry139?.tag).toBe("0139_student_feedback_form");
		expect(entry139?.when).toBe(1797849600000);
		expect(entry139?.when).toBeGreaterThan(entry138?.when ?? 0);

		for (let i = 1; i < journal.entries.length; i++) {
			const prev = journal.entries[i - 1];
			const curr = journal.entries[i];
			expect(curr?.when, `${curr?.tag} vs ${prev?.tag}`).toBeGreaterThan(
				prev?.when ?? 0,
			);
		}

		const snap138 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0138_snapshot.json`, "utf8"),
		) as { id: string; prevId: string };
		const snap139 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0139_snapshot.json`, "utf8"),
		) as { id: string; prevId: string };
		expect(snap139.prevId).toBe(snap138.id);
	});

	test("Drizzle migrate() nâng cấp gia tăng từ 0138 lên 0139 và từ DB trống", async () => {
		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const entry138 = journal.entries.find((e) => e.idx === 138);
		const entry139 = journal.entries.find((e) => e.idx === 139);
		expect(entry138).toBeDefined();
		expect(entry139).toBeDefined();

		const incrementalClient = createClient({ url: ":memory:" });
		const freshClient = createClient({ url: ":memory:" });
		try {
			await incrementalClient.execute("PRAGMA foreign_keys = ON;");
			await applyThrough(incrementalClient, findMigration("0138_"));
			await incrementalClient.execute(`
				CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
					id SERIAL PRIMARY KEY,
					hash text NOT NULL,
					created_at numeric
				)
			`);
			await incrementalClient.execute({
				sql: 'INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)',
				args: ["0138-baseline", entry138?.when ?? 0],
			});

			const incrementalDb = drizzle(incrementalClient, { schema });
			await migrate(incrementalDb, { migrationsFolder: MIGRATIONS_DIR });

			const applied139 = await incrementalClient.execute({
				sql: 'SELECT created_at FROM "__drizzle_migrations" WHERE created_at = ?',
				args: [entry139?.when ?? 0],
			});
			expect(applied139.rows).toHaveLength(1);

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
