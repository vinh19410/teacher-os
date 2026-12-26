import { readdirSync, readFileSync } from "node:fs";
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

describe("lesson schema & migration 0103 (date, status index)", () => {
	it("rehearses forward-only additive migration 0103 without table rebuild, preserves existing rows, and creates non-unique (date, status) index", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			const files = readdirSync(MIGRATIONS_DIR)
				.filter((f) => /^\d{4}_.+\.sql$/.test(f))
				.sort();
			const pre0103 = files.filter((f) => f < "0103_");
			const file0103 = files.find((f) => f.startsWith("0103_"));
			expect(file0103).toBeDefined();

			const sql0103 = readFileSync(
				join(MIGRATIONS_DIR, file0103 as string),
				"utf8",
			);
			const statements = sql0103
				.split("--> statement-breakpoint")
				.map((s) => s.trim())
				.filter(Boolean);
			expect(statements).toEqual([
				"CREATE INDEX `lesson_date_status_idx` ON `lesson` (`date`,`status`);",
			]);
			expect(sql0103).not.toMatch(/\b(CREATE TABLE|DROP|ALTER TABLE)\b/i);

			for (const file of pre0103) {
				const sqlText = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
				for (const stmt of sqlText
					.split("--> statement-breakpoint")
					.map((s) => s.trim())
					.filter(Boolean)) {
					await client.execute(stmt);
				}
			}

			await client.execute({
				sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
				args: ["org-1", "Org 1"],
			});
			await client.execute({
				sql: "INSERT INTO class (id, org_id, name) VALUES (?, ?, ?)",
				args: ["class-1", "org-1", "Class 1"],
			});
			await client.execute({
				sql: "INSERT INTO student (id, org_id, name) VALUES (?, ?, ?)",
				args: ["student-1", "org-1", "Student 1"],
			});
			await client.execute({
				sql: "INSERT INTO enrollment (id, org_id, class_id, student_id, status) VALUES (?, ?, ?, ?, ?)",
				args: ["enr-1", "org-1", "class-1", "student-1", "active"],
			});

			await client.execute({
				sql: "INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
				args: [
					"les-upcoming",
					"org-1",
					"class-1",
					"enr-1",
					6,
					"19:00",
					90,
					"2026-11-28",
					"upcoming",
				],
			});
			await client.execute({
				sql: "INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
				args: [
					"les-completed",
					"org-1",
					"class-1",
					"enr-1",
					4,
					"19:00",
					90,
					"2026-11-26",
					"completed",
				],
			});
			await client.execute({
				sql: "INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
				args: [
					"les-legacy",
					"org-1",
					"class-1",
					"enr-1",
					2,
					"18:00",
					60,
					null,
					"upcoming",
				],
			});

			for (const stmt of statements) {
				await client.execute(stmt);
			}

			const existing = await client.execute(
				"SELECT id, date, status FROM lesson ORDER BY id",
			);
			expect(existing.rows.map((r) => [r.id, r.date, r.status])).toEqual([
				["les-completed", "2026-11-26", "completed"],
				["les-legacy", null, "upcoming"],
				["les-upcoming", "2026-11-28", "upcoming"],
			]);

			const masterIdx = await client.execute(
				"SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'lesson' AND name = 'lesson_date_status_idx'",
			);
			expect(masterIdx.rows).toHaveLength(1);

			const idxInfo = await client.execute(
				"PRAGMA index_info('lesson_date_status_idx')",
			);
			const cols = [...idxInfo.rows]
				.sort((a, b) => Number(a.seqno) - Number(b.seqno))
				.map((r) => String(r.name));
			expect(cols).toEqual(["date", "status"]);

			const idxList = await client.execute("PRAGMA index_list('lesson')");
			const meta = idxList.rows.find(
				(r) => r.name === "lesson_date_status_idx",
			);
			expect(meta).toBeDefined();
			expect(Number(meta?.unique)).toBe(0);

			// Non-unique: multiple lessons can share the same (date, status)
			await client.execute({
				sql: "INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
				args: [
					"les-upcoming-2",
					"org-1",
					"class-1",
					"enr-1",
					6,
					"19:00",
					90,
					"2026-11-28",
					"upcoming",
				],
			});
		} finally {
			client.close();
		}
	});

	it("uses lesson_date_status_idx for two-day upcoming lesson lookup without full table scan", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			const db = drizzle(client, { schema });
			await migrate(db, { migrationsFolder: MIGRATIONS_DIR });

			const plan = await client.execute({
				sql: "EXPLAIN QUERY PLAN SELECT id FROM lesson WHERE date IN (?, ?) AND status = ?",
				args: ["2026-11-28", "2026-11-29", "upcoming"],
			});
			const details = plan.rows.map((r) => String(r.detail ?? ""));
			expect(
				details.some((d) =>
					d.includes("SEARCH lesson USING INDEX lesson_date_status_idx"),
				),
			).toBe(true);
			expect(details.some((d) => /\bSCAN lesson\b/.test(d))).toBe(false);
		} finally {
			client.close();
		}
	});
});
