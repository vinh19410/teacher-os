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

async function applySingleMigration(client: Client, fileName: string) {
	const sql = readFileSync(`${MIGRATIONS_DIR}/${fileName}`, "utf8");
	for (const statement of statements(sql)) {
		await client.execute(statement);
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

describe("0135_quiz_attempt_option_bank_snapshot.sql migration & /readyz", () => {
	test("journal và snapshot 0135 nối đúng prevId từ 0134 với timestamp tăng dần", () => {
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
		const entry134 = journal.entries.find((e) => e.idx === 134);
		const entry135 = journal.entries.find((e) => e.idx === 135);
		expect(entry134).toBeDefined();
		expect(entry135).toEqual({
			idx: 135,
			version: "6",
			when: expect.any(Number),
			tag: "0135_quiz_attempt_option_bank_snapshot",
			breakpoints: true,
		});
		if (entry134 && entry135) {
			expect(entry135.when).toBeGreaterThan(entry134.when);
		}

		const snap134 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0134_snapshot.json`, "utf8"),
		) as { id: string };
		const snap135 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0135_snapshot.json`, "utf8"),
		) as { id: string; prevId: string };
		expect(snap135.id.length).toBeGreaterThan(0);
		expect(snap135.prevId).toBe(snap134.id);
	});

	test("thêm cột nullable option_bank_snapshot vào quiz_attempt, bảo toàn dữ liệu cũ, và pass/fail /readyz", async () => {
		const client = createClient({ url: "file::memory:" });
		await applyMigrationsUpTo(client, "0134_speaking_transcript_analysis.sql");
		await client.execute("PRAGMA foreign_keys = ON;");

		const nowMs = Date.now();
		await client.execute({
			sql: "INSERT INTO organization (id, name, created_at) VALUES (?, ?, ?)",
			args: ["org-1", "Org 1", nowMs],
		});
		await client.execute({
			sql: "INSERT INTO student (id, org_id, name, created_at) VALUES (?, ?, ?, ?)",
			args: ["stu-1", "org-1", "HS 1", nowMs],
		});
		await client.execute({
			sql: "INSERT INTO assignment_test (id, org_id, title, skill, status, created_at) VALUES (?, ?, ?, ?, ?, ?)",
			args: ["test-1", "org-1", "Test 1", "reading", "ready", nowMs],
		});
		await client.execute({
			sql: "INSERT INTO quiz_attempt (id, org_id, student_id, test_id, mode, status, questions_snapshot, answers, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
			args: [
				"att-legacy",
				"org-1",
				"stu-1",
				"test-1",
				"practice",
				"submitted",
				"[]",
				"{}",
				nowMs,
			],
		});

		const libsql = drizzle(client, { schema });
		const app = buildApp({
			getDb: () => libsql as unknown as Db,
			corsOrigin: "http://localhost:8001",
			getSessionUser: async () => null,
			authHandler: () => new Response("auth stub", { status: 404 }),
		});

		// Trước migration 0135 -> /readyz trả 503
		const beforeRes = await app.request("/readyz", {
			headers: { origin: "http://localhost:8001" },
		});
		expect(beforeRes.status).toBe(503);

		// Áp dụng migration 0135 -> cột nullable, row cũ giữ NULL, /readyz -> 200
		await applySingleMigration(
			client,
			"0135_quiz_attempt_option_bank_snapshot.sql",
		);
		const colsRes = await client.execute(
			"SELECT name, \"notnull\" FROM pragma_table_info('quiz_attempt') WHERE name = 'option_bank_snapshot'",
		);
		expect(colsRes.rows).toHaveLength(1);
		expect(Number(colsRes.rows[0]?.notnull)).toBe(0);

		const legacyRow = await client.execute(
			"SELECT id, option_bank_snapshot FROM quiz_attempt WHERE id = 'att-legacy'",
		);
		expect(legacyRow.rows).toHaveLength(1);
		expect(legacyRow.rows[0]?.option_bank_snapshot).toBeNull();

		// Apply forward migrations after 0135 before checking current /readyz contract
		await applyMigrationsAfter(
			client,
			"0135_quiz_attempt_option_bank_snapshot.sql",
		);

		const afterRes = await app.request("/readyz", {
			headers: { origin: "http://localhost:8001" },
		});
		expect(afterRes.status).toBe(200);
		expect(await afterRes.json()).toEqual({ ok: true });
	});
});
