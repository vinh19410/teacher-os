import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, it } from "vitest";
import * as schema from "./index";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../migrations", import.meta.url).href,
);

const EXPECTED_TABLES = [
	"weekly_student_report_config",
	"weekly_student_report_run",
] as const;

const EXPECTED_INDEXES = [
	"weekly_student_report_config_schedule_idx",
	"weekly_student_report_run_org_idem_uq",
	"weekly_student_report_run_org_created_idx",
	"weekly_student_report_run_org_week_idx",
	"weekly_student_report_run_status_updated_idx",
] as const;

describe("weekly_student_report schema & migration 0141", () => {
	it("is purely additive, creates both tables and 5 indexes, and enforces CHECK and UNIQUE constraints", async () => {
		const sql0141 = readFileSync(
			join(MIGRATIONS_DIR, "0141_weekly_student_email_report.sql"),
			"utf8",
		);
		expect(sql0141).not.toMatch(/\b(DROP|ALTER TABLE)\b/i);

		const client = createClient({ url: ":memory:" });
		try {
			await client.execute("PRAGMA foreign_keys = ON;");
			const db = drizzle(client, { schema });
			await migrate(db, { migrationsFolder: MIGRATIONS_DIR });

			const master = await client.execute(
				"SELECT type, name FROM sqlite_master WHERE type IN ('table', 'index') AND name LIKE 'weekly_student_report_%'",
			);
			const names = new Set(master.rows.map((r) => String(r.name)));
			for (const tbl of EXPECTED_TABLES) {
				expect(names.has(tbl), tbl).toBe(true);
			}
			for (const idx of EXPECTED_INDEXES) {
				expect(names.has(idx), idx).toBe(true);
			}

			await client.execute({
				sql: "INSERT INTO organization (id, name) VALUES (?, ?), (?, ?)",
				args: ["org-1", "Org 1", "org-2", "Org 2"],
			});

			// Valid config insert with defaults
			await client.execute({
				sql: "INSERT INTO weekly_student_report_config (org_id) VALUES (?)",
				args: ["org-1"],
			});
			const cfg = await client.execute({
				sql: "SELECT enabled, send_hour_vn, send_minute_vn, delivery_mode FROM weekly_student_report_config WHERE org_id = ?",
				args: ["org-1"],
			});
			expect(cfg.rows[0]).toMatchObject({
				enabled: 0,
				send_hour_vn: 18,
				send_minute_vn: 0,
				delivery_mode: "digest",
			});

			// Invalid config CHECK constraints
			await expect(
				client.execute({
					sql: "INSERT INTO weekly_student_report_config (org_id, send_hour_vn) VALUES (?, ?)",
					args: ["org-2", 24],
				}),
			).rejects.toThrow();
			await expect(
				client.execute({
					sql: "INSERT INTO weekly_student_report_config (org_id, send_hour_vn) VALUES (?, ?)",
					args: ["org-2", -1],
				}),
			).rejects.toThrow();
			await expect(
				client.execute({
					sql: "INSERT INTO weekly_student_report_config (org_id, send_minute_vn) VALUES (?, ?)",
					args: ["org-2", 15],
				}),
			).rejects.toThrow();
			await expect(
				client.execute({
					sql: "INSERT INTO weekly_student_report_config (org_id, delivery_mode) VALUES (?, ?)",
					args: ["org-2", "per_student"],
				}),
			).rejects.toThrow();

			const baseRunArgs = [
				"org-1",
				"cron",
				"auto:2026-12-14",
				"2026-12-14",
				"2026-12-19",
				1797181200000,
				1797678000000,
				"teacher@example.com",
				"digest",
				"running",
				10,
				2,
				2,
				1,
			];
			const insertRunSql =
				"INSERT INTO weekly_student_report_run (id, org_id, trigger_source, idempotency_key, week_start_iso, week_end_iso, period_start_at, period_end_at, recipient_email, delivery_mode, status, student_count, attention_count, batch_count, batches_sent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";

			await client.execute({
				sql: insertRunSql,
				args: ["run-1", ...baseRunArgs],
			});

			// Duplicate idempotency_key within same org rejected
			await expect(
				client.execute({
					sql: insertRunSql,
					args: ["run-dup", ...baseRunArgs],
				}),
			).rejects.toThrow();

			// Same idempotency_key in a different org allowed
			await client.execute({
				sql: insertRunSql,
				args: ["run-org2", "org-2", ...baseRunArgs.slice(1)],
			});

			// Invalid trigger_source / status / counts rejected
			await expect(
				client.execute({
					sql: insertRunSql,
					args: [
						"run-bad-src",
						"org-1",
						"auto",
						"k-src",
						...baseRunArgs.slice(3),
					],
				}),
			).rejects.toThrow();
			await expect(
				client.execute({
					sql: insertRunSql,
					args: [
						"run-bad-status",
						"org-1",
						"cron",
						"k-status",
						...baseRunArgs.slice(3, 9),
						"queued",
						...baseRunArgs.slice(10),
					],
				}),
			).rejects.toThrow();
			await expect(
				client.execute({
					sql: insertRunSql,
					args: [
						"run-bad-batches",
						"org-1",
						"cron",
						"k-batches",
						...baseRunArgs.slice(3, 12),
						2,
						3,
					],
				}),
			).rejects.toThrow();
			await expect(
				client.execute({
					sql: insertRunSql,
					args: [
						"run-bad-students",
						"org-1",
						"cron",
						"k-stu",
						...baseRunArgs.slice(3, 10),
						-1,
						...baseRunArgs.slice(11),
					],
				}),
			).rejects.toThrow();
		} finally {
			client.close();
		}
	});

	it("uses expected indexes in EXPLAIN QUERY PLAN for schedule, history, and stuck recovery queries", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			const db = drizzle(client, { schema });
			await migrate(db, { migrationsFolder: MIGRATIONS_DIR });

			const schedulePlan = await client.execute({
				sql: "EXPLAIN QUERY PLAN SELECT org_id FROM weekly_student_report_config WHERE enabled = 1 AND send_hour_vn = ? AND send_minute_vn = ?",
				args: [18, 0],
			});
			expect(
				schedulePlan.rows.some((r) =>
					String(r.detail ?? "").includes(
						"weekly_student_report_config_schedule_idx",
					),
				),
			).toBe(true);

			const historyPlan = await client.execute({
				sql: "EXPLAIN QUERY PLAN SELECT id FROM weekly_student_report_run WHERE org_id = ? ORDER BY created_at DESC, id DESC LIMIT 20",
				args: ["org-1"],
			});
			expect(
				historyPlan.rows.some((r) =>
					String(r.detail ?? "").includes(
						"weekly_student_report_run_org_created_idx",
					),
				),
			).toBe(true);

			const recoveryPlan = await client.execute({
				sql: "EXPLAIN QUERY PLAN SELECT id FROM weekly_student_report_run WHERE status = 'running' AND updated_at <= ?",
				args: [1797678000000],
			});
			expect(
				recoveryPlan.rows.some((r) =>
					String(r.detail ?? "").includes(
						"weekly_student_report_run_status_updated_idx",
					),
				),
			).toBe(true);
		} finally {
			client.close();
		}
	});
});
