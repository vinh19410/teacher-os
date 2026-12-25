import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test } from "vitest";
import { buildApp, type Db } from "./app";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);

const EXPECTED_COLUMNS = [
	"attempt_id",
	"org_id",
	"media_key",
	"status",
	"transcript",
	"word_count",
	"grammar_issues_json",
	"idea_suggestions_json",
	"ai_response_id",
	"error_code",
	"transcribe_model",
	"analysis_model",
	"started_at",
	"completed_at",
	"updated_at",
] as const;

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

async function applyMigrationsUpTo(client: Client, maxPrefix: string) {
	for (const fileName of migrationFiles()) {
		if (fileName > maxPrefix) break;
		const sql = readFileSync(`${MIGRATIONS_DIR}/${fileName}`, "utf8");
		for (const statement of statements(sql)) {
			await client.execute(statement);
		}
	}
}

async function applyMigrationsAfter(client: Client, afterFileName: string) {
	for (const fileName of migrationFiles()) {
		if (fileName <= afterFileName) continue;
		const sql = readFileSync(`${MIGRATIONS_DIR}/${fileName}`, "utf8");
		for (const statement of statements(sql)) {
			await client.execute(statement);
		}
	}
}

describe("0134_speaking_transcript_analysis.sql migration & /readyz", () => {
	test("journal và snapshot 0134 nối đúng prevId từ 0133", () => {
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
		const entry133 = journal.entries.find((e) => e.idx === 133);
		const entry134 = journal.entries.find((e) => e.idx === 134);
		expect(entry133).toBeDefined();
		expect(entry134).toEqual({
			idx: 134,
			version: "6",
			when: expect.any(Number),
			tag: "0134_speaking_transcript_analysis",
			breakpoints: true,
		});
		if (entry133 && entry134) {
			expect(entry134.when).toBeGreaterThan(entry133.when);
		}

		const snap133 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0133_snapshot.json`, "utf8"),
		) as { id: string };
		const snap134 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0134_snapshot.json`, "utf8"),
		) as { id: string; prevId: string };
		expect(snap134.id.length).toBeGreaterThan(0);
		expect(snap134.prevId).toBe(snap133.id);
	});

	test("tạo đủ 15 cột + 1 index, cascade xóa theo quiz_attempt & organization, và pass/fail /readyz", async () => {
		const client = createClient({ url: "file::memory:" });
		await applyMigrationsUpTo(client, "0134_speaking_transcript_analysis.sql");
		await client.execute("PRAGMA foreign_keys = ON;");

		const colsRes = await client.execute(
			"SELECT name FROM pragma_table_info('speaking_transcript_analysis')",
		);
		const colNames = colsRes.rows.map((r) => String(r.name));
		expect(colNames).toEqual([...EXPECTED_COLUMNS]);
		expect(colNames).toHaveLength(15);

		const idxRes = await client.execute(
			"SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'speaking_transcript_analysis' AND name = 'speaking_transcript_analysis_org_status_idx'",
		);
		expect(idxRes.rows).toHaveLength(1);

		const nowMs = Date.now();
		// Seed 2 org để kiểm tra cả cascade từ quiz_attempt lẫn organization.
		await client.execute({
			sql: "INSERT INTO organization (id, name, created_at) VALUES (?, ?, ?), (?, ?, ?)",
			args: ["org-1", "Org 1", nowMs, "org-2", "Org 2", nowMs],
		});
		await client.execute({
			sql: "INSERT INTO student (id, org_id, name, created_at) VALUES (?, ?, ?, ?), (?, ?, ?, ?)",
			args: ["stu-1", "org-1", "HS 1", nowMs, "stu-2", "org-2", "HS 2", nowMs],
		});
		await client.execute({
			sql: "INSERT INTO class (id, org_id, name, created_at) VALUES (?, ?, ?, ?), (?, ?, ?, ?)",
			args: [
				"cls-1",
				"org-1",
				"Lớp 1",
				nowMs,
				"cls-2",
				"org-2",
				"Lớp 2",
				nowMs,
			],
		});
		await client.execute({
			sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, band, prompt, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
			args: [
				"prm-1",
				"org-1",
				"task2",
				"",
				"speaking",
				"part2",
				"speaking",
				"Speaking 1",
				"7.0",
				"",
				"ready",
				nowMs,
				"prm-2",
				"org-2",
				"task2",
				"",
				"speaking",
				"part2",
				"speaking",
				"Speaking 2",
				"7.0",
				"",
				"ready",
				nowMs,
			],
		});
		await client.execute({
			sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?, ?, ?)",
			args: [
				"ca-1",
				"org-1",
				"cls-1",
				"prm-1",
				"Speaking 1",
				"2026-12-30",
				"",
				nowMs,
				"ca-2",
				"org-2",
				"cls-2",
				"prm-2",
				"Speaking 2",
				"2026-12-30",
				"",
				nowMs,
			],
		});
		await client.execute({
			sql: "INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, mode, status, questions_snapshot, answers, started_at, submitted_at) VALUES (?, ?, ?, ?, 'assignment', 'submitted', '[]', '{}', ?, ?), (?, ?, ?, ?, 'assignment', 'submitted', '[]', '{}', ?, ?)",
			args: [
				"att-1",
				"org-1",
				"ca-1",
				"stu-1",
				nowMs - 10_000,
				nowMs,
				"att-2",
				"org-2",
				"ca-2",
				"stu-2",
				nowMs - 10_000,
				nowMs,
			],
		});
		await client.execute({
			sql: "INSERT INTO speaking_transcript_analysis (attempt_id, org_id, media_key) VALUES (?, ?, ?), (?, ?, ?)",
			args: [
				"att-1",
				"org-1",
				"speaking/1.webm",
				"att-2",
				"org-2",
				"speaking/2.webm",
			],
		});

		// Cascade delete theo quiz_attempt
		await client.execute({
			sql: "DELETE FROM quiz_attempt WHERE id = ?",
			args: ["att-1"],
		});
		const afterAttemptDel = await client.execute(
			"SELECT attempt_id FROM speaking_transcript_analysis WHERE attempt_id = 'att-1'",
		);
		expect(afterAttemptDel.rows).toHaveLength(0);

		// Cascade delete theo organization (bảng child trỏ orgId bị xoá theo org)
		await client.execute({
			sql: "DELETE FROM organization WHERE id = ?",
			args: ["org-2"],
		});
		const afterOrgDel = await client.execute(
			"SELECT attempt_id FROM speaking_transcript_analysis WHERE attempt_id = 'att-2'",
		);
		expect(afterOrgDel.rows).toHaveLength(0);

		// Apply forward migrations after 0134 before checking current /readyz contract
		await applyMigrationsAfter(client, "0134_speaking_transcript_analysis.sql");

		// /readyz -> 200 { ok: true }
		const libsql = drizzle(client, { schema });
		const app = buildApp({
			getDb: () => libsql as unknown as Db,
			corsOrigin: "http://localhost:8001",
			getSessionUser: async () => null,
			authHandler: () => new Response("auth stub", { status: 404 }),
		});
		const okRes = await app.request("/readyz", {
			headers: { origin: "http://localhost:8001" },
		});
		expect(okRes.status).toBe(200);
		expect(await okRes.json()).toEqual({ ok: true });

		// Thiếu bảng speaking_transcript_analysis -> /readyz trả 503
		await client.execute("DROP TABLE speaking_transcript_analysis;");
		const failRes = await app.request("/readyz", {
			headers: { origin: "http://localhost:8001" },
		});
		expect(failRes.status).toBe(503);
	});
});
