import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, test } from "vitest";
import { buildApp, type Db } from "./app";
import { PROBE_QUERY } from "./routes/readiness";
import { loadSnapshot } from "./routes/snapshot";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);

function migrationFiles(): string[] {
	return readdirSync(MIGRATIONS_DIR)
		.filter((name) => /^\d{4}_.+\.sql$/.test(name))
		.sort();
}

function statements(sqlText: string): string[] {
	return sqlText
		.split("--> statement-breakpoint")
		.map((part) => part.trim())
		.filter(Boolean);
}

async function applyFile(client: Client, fileName: string) {
	const sqlText = readFileSync(`${MIGRATIONS_DIR}/${fileName}`, "utf8");
	for (const statement of statements(sqlText)) {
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

describe("migration 0137: quiz_attempt.total_questions backfill & 5 perf indexes", () => {
	test("journal và snapshot 0137 nối đúng prevId từ 0136 với timestamp strictly monotonic (when: 1797676800000)", () => {
		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as {
			entries: Array<{
				idx: number;
				version: string;
				when: number;
				tag: string;
				breakpoints: boolean;
			}>;
		};
		const entry136 = journal.entries.find((e) => e.idx === 136);
		const entry137 = journal.entries.find((e) => e.idx === 137);
		expect(entry136).toBeDefined();
		expect(entry137).toEqual({
			idx: 137,
			version: "6",
			when: 1797676800000,
			tag: "0137_api_perf_total_questions_and_indexes",
			breakpoints: true,
		});
		expect(entry137?.when).toBeGreaterThan(entry136?.when ?? 0);

		for (let i = 1; i < journal.entries.length; i++) {
			const prev = journal.entries[i - 1];
			const curr = journal.entries[i];
			expect(curr?.when, `${curr?.tag} vs ${prev?.tag}`).toBeGreaterThan(
				prev?.when ?? 0,
			);
		}

		const snap136 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0136_snapshot.json`, "utf8"),
		) as { id: string };
		const snap137 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0137_snapshot.json`, "utf8"),
		) as { id: string; prevId: string };
		expect(snap137.id.length).toBeGreaterThan(0);
		expect(snap137.prevId).toBe(snap136.id);
	});

	test("Drizzle migrate() nâng cấp 0136 -> 0137, backfill đủ 14 edge cases idempotent, và /readyz chuyển 503 -> 200", async () => {
		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const entry136 = journal.entries.find((e) => e.idx === 136);
		const entry137 = journal.entries.find((e) => e.idx === 137);
		expect(entry136).toBeDefined();
		expect(entry137).toBeDefined();

		const client = createClient({ url: ":memory:" });
		try {
			await client.execute("PRAGMA foreign_keys = ON;");
			await applyThrough(client, findMigration("0136_"));

			await client.execute(`
				CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
					id SERIAL PRIMARY KEY,
					hash text NOT NULL,
					created_at numeric
				)
			`);
			await client.execute({
				sql: 'INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)',
				args: ["0136-baseline", entry136?.when ?? 0],
			});

			const nowMs = Date.now();
			await client.execute({
				sql: "INSERT INTO organization (id, name, created_at) VALUES (?, ?, ?)",
				args: ["org-1", "Org 1", nowMs],
			});
			await client.execute({
				sql: "INSERT INTO class (id, org_id, name, type) VALUES (?, ?, ?, ?)",
				args: ["cls-1", "org-1", "IELTS 1", "ielts"],
			});

			const students = Array.from({ length: 16 }, (_, idx) => `stu-${idx + 1}`);
			for (const stuId of students) {
				await client.execute({
					sql: "INSERT INTO student (id, org_id, name, email, phone, zalo, parent_name, parent_phone) VALUES (?, ?, ?, '', '', '', '', '')",
					args: [stuId, "org-1", `Student ${stuId}`],
				});
			}

			const prompts: Array<[string, string, string | null]> = [
				["prm-read", "reading", null],
				["prm-list", "listening", null],
				["prm-gram", "grammar", null],
				["prm-voc", "vocabulary", null],
				["prm-hybrid", "reading", "task2"],
				["prm-write", "writing", null],
				["prm-speak", "speaking", null],
			];
			for (const [id, skill, writingPart] of prompts) {
				await client.execute({
					sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, writing_part) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
					args: [
						id,
						"org-1",
						"task2",
						"",
						skill,
						"p1",
						"mcq",
						`Title ${id}`,
						"Prompt body",
						writingPart,
					],
				});
				await client.execute({
					sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due) VALUES (?, ?, ?, ?, ?, ?)",
					args: [`ca-${id}`, "org-1", "cls-1", id, `HW ${id}`, "2026-12-20"],
				});
			}

			const tests: Array<[string, string]> = [
				["test-read", "reading"],
				["test-list", "listening"],
				["test-write", "writing"],
				["test-speak", "speaking"],
			];
			for (const [id, skill] of tests) {
				await client.execute({
					sql: "INSERT INTO assignment_test (id, org_id, title, skill, status) VALUES (?, ?, ?, ?, 'ready')",
					args: [id, "org-1", `Test ${id}`, skill],
				});
			}

			const seedAttempt = async (args: {
				id: string;
				studentId: string;
				mode: "assignment" | "practice";
				assignmentId: string | null;
				testId: string | null;
				snapshot: string;
			}) => {
				await client.execute({
					sql: "INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, test_id, mode, status, questions_snapshot, answers, started_at) VALUES (?, ?, ?, ?, ?, ?, 'submitted', ?, '{}', ?)",
					args: [
						args.id,
						"org-1",
						args.assignmentId,
						args.studentId,
						args.testId,
						args.mode,
						args.snapshot,
						nowMs,
					],
				});
			};

			// 1. assignment reading (2)
			await seedAttempt({
				id: "att-1-read",
				studentId: "stu-1",
				mode: "assignment",
				assignmentId: "ca-prm-read",
				testId: null,
				snapshot: JSON.stringify([{ stem: "q1" }, { stem: "q2" }]),
			});
			// 2. assignment listening (3)
			await seedAttempt({
				id: "att-2-list",
				studentId: "stu-2",
				mode: "assignment",
				assignmentId: "ca-prm-list",
				testId: null,
				snapshot: JSON.stringify([
					{ stem: "q1" },
					{ stem: "q2" },
					{ stem: "q3" },
				]),
			});
			// 3. assignment grammar (1)
			await seedAttempt({
				id: "att-3-gram",
				studentId: "stu-3",
				mode: "assignment",
				assignmentId: "ca-prm-gram",
				testId: null,
				snapshot: JSON.stringify([{ stem: "q1" }]),
			});
			// 4. assignment vocabulary (4)
			await seedAttempt({
				id: "att-4-voc",
				studentId: "stu-4",
				mode: "assignment",
				assignmentId: "ca-prm-voc",
				testId: null,
				snapshot: JSON.stringify([
					{ stem: "q1" },
					{ stem: "q2" },
					{ stem: "q3" },
					{ stem: "q4" },
				]),
			});
			// 5. assignment hybrid reading + writing_part (2)
			await seedAttempt({
				id: "att-5-hybrid",
				studentId: "stu-5",
				mode: "assignment",
				assignmentId: "ca-prm-hybrid",
				testId: null,
				snapshot: JSON.stringify([{ stem: "q1" }, { stem: "q2" }]),
			});
			// 6. practice reading (3)
			await seedAttempt({
				id: "att-6-prac-read",
				studentId: "stu-6",
				mode: "practice",
				assignmentId: null,
				testId: "test-read",
				snapshot: JSON.stringify([
					{ stem: "q1" },
					{ stem: "q2" },
					{ stem: "q3" },
				]),
			});
			// 7. practice listening (2)
			await seedAttempt({
				id: "att-7-prac-list",
				studentId: "stu-7",
				mode: "practice",
				assignmentId: null,
				testId: "test-list",
				snapshot: JSON.stringify([{ stem: "q1" }, { stem: "q2" }]),
			});
			// 8. empty string '' on auto-gradable skill (0)
			await seedAttempt({
				id: "att-8-empty-str",
				studentId: "stu-8",
				mode: "assignment",
				assignmentId: "ca-prm-read",
				testId: null,
				snapshot: "",
			});
			// 9. empty array '[]' on auto-gradable skill (0)
			await seedAttempt({
				id: "att-9-empty-arr",
				studentId: "stu-9",
				mode: "assignment",
				assignmentId: "ca-prm-list",
				testId: null,
				snapshot: "[]",
			});
			// 10. malformed JSON '{bad json' on auto-gradable skill (0, no error)
			await seedAttempt({
				id: "att-10-bad-json",
				studentId: "stu-10",
				mode: "assignment",
				assignmentId: "ca-prm-read",
				testId: null,
				snapshot: "{bad json",
			});
			// 11. valid JSON non-array ('{"a":1}' & '42') on auto-gradable skill (0)
			await seedAttempt({
				id: "att-11a-obj-json",
				studentId: "stu-11",
				mode: "assignment",
				assignmentId: "ca-prm-read",
				testId: null,
				snapshot: '{"a":1}',
			});
			await seedAttempt({
				id: "att-11b-num-json",
				studentId: "stu-12",
				mode: "assignment",
				assignmentId: "ca-prm-read",
				testId: null,
				snapshot: "42",
			});
			// 12. mixed JSON array with non-object elements (2)
			await seedAttempt({
				id: "att-12-mixed-arr",
				studentId: "stu-13",
				mode: "assignment",
				assignmentId: "ca-prm-read",
				testId: null,
				snapshot: JSON.stringify([
					{ stem: "q1" },
					"str",
					null,
					42,
					{ stem: "q2" },
				]),
			});
			// 13. writing/speaking (assignment & practice) even with junk array (0)
			await seedAttempt({
				id: "att-13a-asg-write",
				studentId: "stu-14",
				mode: "assignment",
				assignmentId: "ca-prm-write",
				testId: null,
				snapshot: JSON.stringify([{ stem: "junk" }]),
			});
			await seedAttempt({
				id: "att-13b-asg-speak",
				studentId: "stu-15",
				mode: "assignment",
				assignmentId: "ca-prm-speak",
				testId: null,
				snapshot: JSON.stringify([{ stem: "junk" }]),
			});
			await seedAttempt({
				id: "att-13c-prac-write",
				studentId: "stu-16",
				mode: "practice",
				assignmentId: null,
				testId: "test-write",
				snapshot: JSON.stringify([{ stem: "junk" }]),
			});
			await seedAttempt({
				id: "att-13d-prac-speak",
				studentId: "stu-1",
				mode: "practice",
				assignmentId: null,
				testId: "test-speak",
				snapshot: JSON.stringify([{ stem: "junk" }]),
			});
			// 14. orphaned practice (test_id IS NULL) with questions (2) & empty '[]' (0)
			await seedAttempt({
				id: "att-14a-orphan-auto",
				studentId: "stu-2",
				mode: "practice",
				assignmentId: null,
				testId: null,
				snapshot: JSON.stringify([{ stem: "q1" }, { stem: "q2" }]),
			});
			await seedAttempt({
				id: "att-14b-orphan-empty",
				studentId: "stu-3",
				mode: "practice",
				assignmentId: null,
				testId: null,
				snapshot: "[]",
			});

			const libsql = drizzle(client, { schema });
			const app = buildApp({
				getDb: () => libsql as unknown as Db,
				corsOrigin: "http://localhost:8001",
				getSessionUser: async () => null,
				authHandler: () => new Response("auth stub", { status: 404 }),
			});

			const beforeReadyz = await app.request("/readyz", {
				headers: { origin: "http://localhost:8001" },
			});
			expect(beforeReadyz.status).toBe(503);
			expect(await beforeReadyz.text()).toBe('{"ok":false}');

			await migrate(libsql, { migrationsFolder: MIGRATIONS_DIR });

			const colInfo = await client.execute(
				"SELECT name, \"notnull\" FROM pragma_table_info('quiz_attempt') WHERE name = 'total_questions'",
			);
			expect(colInfo.rows).toHaveLength(1);
			expect(Number(colInfo.rows[0]?.notnull)).toBe(0);

			const rowsRes = await client.execute(
				"SELECT id, total_questions FROM quiz_attempt",
			);
			const byId = new Map<string, number | null>(
				rowsRes.rows.map((r) => [
					String(r.id),
					r.total_questions === null ? null : Number(r.total_questions),
				]),
			);
			expect(Object.fromEntries(byId)).toEqual({
				"att-1-read": 2,
				"att-2-list": 3,
				"att-3-gram": 1,
				"att-4-voc": 4,
				"att-5-hybrid": 2,
				"att-6-prac-read": 3,
				"att-7-prac-list": 2,
				"att-8-empty-str": 0,
				"att-9-empty-arr": 0,
				"att-10-bad-json": 0,
				"att-11a-obj-json": 0,
				"att-11b-num-json": 0,
				"att-12-mixed-arr": 2,
				"att-13a-asg-write": 0,
				"att-13b-asg-speak": 0,
				"att-13c-prac-write": 0,
				"att-13d-prac-speak": 0,
				"att-14a-orphan-auto": 2,
				"att-14b-orphan-empty": 0,
			});

			// Idempotent: existing non-null values are never overwritten
			await client.execute({
				sql: "UPDATE quiz_attempt SET total_questions = 99 WHERE id = ?",
				args: ["att-1-read"],
			});
			const sql0137 = readFileSync(
				`${MIGRATIONS_DIR}/0137_api_perf_total_questions_and_indexes.sql`,
				"utf8",
			);
			const updateStmt = statements(sql0137).find((s) =>
				s.startsWith("UPDATE `quiz_attempt`"),
			);
			expect(updateStmt).toBeDefined();
			await client.execute(updateStmt as string);
			const preserved = await client.execute({
				sql: "SELECT total_questions FROM quiz_attempt WHERE id = ?",
				args: ["att-1-read"],
			});
			expect(Number(preserved.rows[0]?.total_questions)).toBe(99);

			const afterReadyz = await app.request("/readyz", {
				headers: { origin: "http://localhost:8001" },
			});
			expect(afterReadyz.status).toBe(200);
			expect(await afterReadyz.text()).toBe('{"ok":true}');

			const applied137 = await client.execute({
				sql: 'SELECT created_at FROM "__drizzle_migrations" WHERE created_at = ?',
				args: [entry137?.when ?? 0],
			});
			expect(applied137.rows).toHaveLength(1);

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

	test("EXPLAIN QUERY PLAN chứng minh SQLite dùng đủ 5 index mới cả trước và sau ANALYZE", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			const libsql = drizzle(client, { schema });
			await migrate(libsql, { migrationsFolder: MIGRATIONS_DIR });

			const nowMs = Date.now();
			await client.execute({
				sql: "INSERT INTO organization (id, name, created_at) VALUES (?, ?, ?)",
				args: ["org-1", "Org 1", nowMs],
			});
			await client.execute({
				sql: "INSERT INTO class (id, org_id, name, type) VALUES (?, ?, ?, ?)",
				args: ["cls-1", "org-1", "Class 1", "ielts"],
			});

			for (let i = 0; i < 40; i++) {
				await client.execute({
					sql: "INSERT INTO student (id, org_id, name, email, phone, zalo, parent_name, parent_phone) VALUES (?, ?, ?, ?, '', '', '', '')",
					args: [`stu-${i}`, "org-1", `Student ${i}`, `student${i}@test.local`],
				});
			}

			for (let i = 0; i < 50; i++) {
				await client.execute({
					sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, library_ref, created_at) VALUES (?, ?, 'task2', '', 'reading', 'p1', 'tfng', ?, 'p', NULL, ?)",
					args: [`prm-man-${i}`, "org-1", `Manual ${i}`, nowMs + i],
				});
			}
			for (let i = 0; i < 100; i++) {
				await client.execute({
					sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, library_ref, created_at) VALUES (?, ?, 'task2', '', 'reading', 'p1', 'tfng', ?, 'p', ?, ?)",
					args: [
						`prm-lib-${i}`,
						"org-1",
						`Lib ${i}`,
						`lib-ref-${i}`,
						nowMs + i,
					],
				});
			}

			for (let i = 0; i < 20; i++) {
				await client.execute({
					sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due) VALUES (?, ?, ?, ?, ?, ?)",
					args: [
						`ca-${i}`,
						"org-1",
						"cls-1",
						i === 0 ? "prm-man-0" : `prm-man-${(i % 10) + 1}`,
						`HW ${i}`,
						"2026-12-20",
					],
				});
			}
			await client.execute({
				sql: "INSERT INTO assignment_test (id, org_id, title, skill, status) VALUES (?, ?, ?, 'reading', 'ready')",
				args: ["test-1", "org-1", "Test 1"],
			});
			for (let i = 0; i < 10; i++) {
				await client.execute({
					sql: "INSERT INTO assignment_test (id, org_id, title, skill, status) VALUES (?, ?, ?, 'reading', 'ready')",
					args: [`test-extra-${i}`, "org-1", `Test Extra ${i}`],
				});
				await client.execute({
					sql: "INSERT INTO assignment_test_part (id, test_id, prompt_id, part, position) VALUES (?, ?, ?, 'p1', 0)",
					args: [
						`atp-${i}`,
						i === 0 ? "test-1" : `test-extra-${i}`,
						i === 0 ? "prm-man-0" : `prm-man-${i + 1}`,
					],
				});
			}
			await client.execute({
				sql: "INSERT INTO study_pack (id, org_id, title, status) VALUES (?, ?, ?, 'ready')",
				args: ["sp-1", "org-1", "Pack 1"],
			});
			for (let i = 0; i < 10; i++) {
				await client.execute({
					sql: "INSERT INTO study_pack_item (id, pack_id, day_index, position, source_kind, source_id) VALUES (?, ?, ?, 0, 'org_prompt', ?)",
					args: [
						`spi-${i}`,
						"sp-1",
						i + 1,
						i === 0 ? "prm-man-0" : `prm-man-${i + 1}`,
					],
				});
			}

			const verifyPlans = async (phase: string) => {
				const studentPlan = await client.execute({
					sql: `EXPLAIN QUERY PLAN
						SELECT id FROM student
						WHERE lower(trim("student"."email")) = ? AND id NOT LIKE 'demo-student:%'
						ORDER BY created_at DESC, id ASC`,
					args: ["student0@test.local"],
				});
				const studentDetails = studentPlan.rows.map((r) =>
					String(r.detail ?? ""),
				);
				expect(
					studentDetails.some((d) =>
						d.includes(
							"SEARCH student USING INDEX student_email_normalized_idx",
						),
					),
					`${phase} studentDetails=${JSON.stringify(studentDetails)}`,
				).toBe(true);
				expect(
					studentDetails.some((d) => /\bSCAN student\b/.test(d)),
					phase,
				).toBe(false);

				const snapshotPromptPlan = await client.execute({
					sql: `EXPLAIN QUERY PLAN
						SELECT id FROM assignment_prompt
						WHERE org_id = ? AND id NOT LIKE 'demo-prompt:%' AND likely(library_ref IS NULL)
						ORDER BY created_at ASC, id ASC`,
					args: ["org-1"],
				});
				const snapDetails = snapshotPromptPlan.rows.map((r) =>
					String(r.detail ?? ""),
				);
				expect(
					snapDetails.some((d) =>
						d.includes(
							"SEARCH assignment_prompt USING INDEX assignment_prompt_org_manual_created_idx (org_id=?)",
						),
					),
					`${phase} snapDetails=${JSON.stringify(snapDetails)}`,
				).toBe(true);
				expect(
					snapDetails.some((d) => d.includes("USE TEMP B-TREE FOR ORDER BY")),
					phase,
				).toBe(false);

				const listPromptPlan = await client.execute({
					sql: `EXPLAIN QUERY PLAN
						SELECT id FROM assignment_prompt
						WHERE org_id = ? AND likely(library_ref IS NULL) AND id NOT LIKE 'demo-prompt:%'
						ORDER BY created_at DESC, id DESC
						LIMIT 20 OFFSET 0`,
					args: ["org-1"],
				});
				const listDetails = listPromptPlan.rows.map((r) =>
					String(r.detail ?? ""),
				);
				expect(
					listDetails.some((d) =>
						d.includes(
							"SEARCH assignment_prompt USING INDEX assignment_prompt_org_manual_created_idx (org_id=?)",
						),
					),
					`${phase} listDetails=${JSON.stringify(listDetails)}`,
				).toBe(true);
				expect(
					listDetails.some((d) => d.includes("USE TEMP B-TREE FOR ORDER BY")),
					phase,
				).toBe(false);

				const classAsgPlan = await client.execute({
					sql: `EXPLAIN QUERY PLAN
						SELECT id FROM class_assignment
						WHERE prompt_id = ? AND org_id = ?
						LIMIT 1`,
					args: ["prm-man-0", "org-1"],
				});
				const classAsgDetails = classAsgPlan.rows.map((r) =>
					String(r.detail ?? ""),
				);
				expect(
					classAsgDetails.some((d) =>
						d.includes("class_assignment_org_prompt_idx"),
					),
					`${phase} classAsgDetails=${JSON.stringify(classAsgDetails)}`,
				).toBe(true);

				const deletePromptPlan = await client.execute({
					sql: `EXPLAIN QUERY PLAN
						SELECT id FROM assignment_prompt
						WHERE id = ?
							AND NOT EXISTS (
								SELECT 1 FROM class_assignment
								WHERE class_assignment.prompt_id = assignment_prompt.id
							)`,
					args: ["prm-man-0"],
				});
				const deletePromptDetails = deletePromptPlan.rows.map((r) =>
					String(r.detail ?? ""),
				);
				expect(
					deletePromptDetails.some((d) =>
						d.includes(
							"SEARCH class_assignment USING COVERING INDEX class_assignment_org_prompt_idx (prompt_id=?)",
						),
					),
					`${phase} deletePromptDetails=${JSON.stringify(deletePromptDetails)}`,
				).toBe(true);

				const testPartPlan = await client.execute({
					sql: `EXPLAIN QUERY PLAN
						SELECT assignment_test_part.id
						FROM assignment_test_part
						INNER JOIN assignment_test
							ON assignment_test.id = assignment_test_part.test_id
							AND assignment_test.org_id = ?
						WHERE assignment_test_part.prompt_id = ?
						LIMIT 1`,
					args: ["org-1", "prm-man-0"],
				});
				const testPartDetails = testPartPlan.rows.map((r) =>
					String(r.detail ?? ""),
				);
				expect(
					testPartDetails.some((d) =>
						d.includes("assignment_test_part_prompt_idx"),
					),
					`${phase} testPartDetails=${JSON.stringify(testPartDetails)}`,
				).toBe(true);

				const studyPackPlan = await client.execute({
					sql: `EXPLAIN QUERY PLAN
						SELECT study_pack_item.id
						FROM study_pack_item
						INNER JOIN study_pack
							ON study_pack.id = study_pack_item.pack_id
							AND study_pack.org_id = ?
						WHERE study_pack_item.source_kind = 'org_prompt'
							AND study_pack_item.source_id = ?
						LIMIT 1`,
					args: ["org-1", "prm-man-0"],
				});
				const studyPackDetails = studyPackPlan.rows.map((r) =>
					String(r.detail ?? ""),
				);
				expect(
					studyPackDetails.some((d) =>
						d.includes("study_pack_item_source_idx"),
					),
					`${phase} studyPackDetails=${JSON.stringify(studyPackDetails)}`,
				).toBe(true);
			};

			await verifyPlans("before ANALYZE");
			await client.execute("ANALYZE");
			await verifyPlans("after ANALYZE");
		} finally {
			client.close();
		}
	});

	test("loadSnapshot short-circuits sang quiz_attempt.total_questions khi NOT NULL và fallback sang json_each khi NULL (deploy skew)", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			const libsql = drizzle(client, { schema });
			await migrate(libsql, { migrationsFolder: MIGRATIONS_DIR });

			const nowMs = Date.now();
			await client.execute({
				sql: "INSERT INTO organization (id, name, created_at) VALUES (?, ?, ?)",
				args: ["org-sc", "Org ShortCircuit", nowMs],
			});
			await client.execute({
				sql: "INSERT INTO class (id, org_id, name, type) VALUES (?, ?, ?, ?)",
				args: ["cls-sc", "org-sc", "Class SC", "ielts"],
			});
			await client.execute({
				sql: "INSERT INTO student (id, org_id, name, email, phone, zalo, parent_name, parent_phone) VALUES (?, ?, ?, '', '', '', '', '')",
				args: ["stu-1", "org-sc", "Student 1"],
			});
			await client.execute({
				sql: "INSERT INTO student (id, org_id, name, email, phone, zalo, parent_name, parent_phone) VALUES (?, ?, ?, '', '', '', '', '')",
				args: ["stu-2", "org-sc", "Student 2"],
			});
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt) VALUES (?, ?, 'task2', '', 'reading', 'p1', 'tfng', 'Reading SC', 'p')",
				args: ["prm-sc", "org-sc"],
			});
			await client.execute({
				sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due) VALUES (?, ?, ?, ?, ?, ?)",
				args: ["ca-sc", "org-sc", "cls-sc", "prm-sc", "HW SC", "2026-12-20"],
			});
			await client.execute({
				sql: "INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at) VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)",
				args: [
					"cat-1",
					"org-sc",
					"ca-sc",
					"stu-1",
					"2026-12-17T00:00:00.000Z",
					"cat-2",
					"org-sc",
					"ca-sc",
					"stu-2",
					"2026-12-17T00:00:00.000Z",
				],
			});

			// stu-1: total_questions = 7 (non-null) -> short-circuits even when questions_snapshot differs
			// stu-2: total_questions = NULL -> falls back to json_each count (3 objects)
			await client.execute({
				sql: "INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, mode, status, questions_snapshot, total_questions, answers, correct_count, started_at, submitted_at) VALUES (?, ?, ?, ?, 'assignment', 'submitted', ?, ?, '{}', 5, ?, ?)",
				args: [
					"att-sc-col",
					"org-sc",
					"ca-sc",
					"stu-1",
					JSON.stringify([{ stem: "q1" }]),
					7,
					nowMs,
					nowMs,
				],
			});
			await client.execute({
				sql: "INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, mode, status, questions_snapshot, total_questions, answers, correct_count, started_at, submitted_at) VALUES (?, ?, ?, ?, 'assignment', 'submitted', ?, NULL, '{}', 2, ?, ?)",
				args: [
					"att-sc-fallback",
					"org-sc",
					"ca-sc",
					"stu-2",
					JSON.stringify([{ stem: "q1" }, { stem: "q2" }, { stem: "q3" }]),
					nowMs,
					nowMs,
				],
			});

			const snap = await loadSnapshot(libsql as unknown as Db, "org-sc", {
				role: "teacher",
				userId: "t-1",
			});
			const targets = snap.classAssignments[0]?.targets ?? [];
			expect(targets.find((t) => t.studentId === "stu-1")?.totalQuestions).toBe(
				7,
			);
			expect(targets.find((t) => t.studentId === "stu-2")?.totalQuestions).toBe(
				3,
			);
		} finally {
			client.close();
		}
	});
});
