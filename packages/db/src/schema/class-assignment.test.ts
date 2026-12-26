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

describe("class_assignment schema & migration 0112 (due_at, due indexes)", () => {
	it("rehearses forward-only additive migration 0112 without table rebuild, preserves existing rows, and creates non-unique due_at and due indexes", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			const files = readdirSync(MIGRATIONS_DIR)
				.filter((f) => /^\d{4}_.+\.sql$/.test(f))
				.sort();
			const pre0112 = files.filter((f) => f < "0112_");
			const file0112 = files.find((f) => f.startsWith("0112_"));
			expect(file0112).toBeDefined();

			const sql0112 = readFileSync(
				join(MIGRATIONS_DIR, file0112 as string),
				"utf8",
			);
			const statements = sql0112
				.split("--> statement-breakpoint")
				.map((s) => s.trim())
				.filter(Boolean);
			expect(statements).toEqual([
				"CREATE INDEX `class_assignment_due_at_idx` ON `class_assignment` (`due_at`);",
				"CREATE INDEX `class_assignment_due_idx` ON `class_assignment` (`due`);",
			]);
			expect(sql0112).not.toMatch(/\b(CREATE TABLE|DROP|ALTER TABLE)\b/i);

			for (const file of pre0112) {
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
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, title, prompt) VALUES (?, ?, ?, ?, ?, ?)",
				args: ["prompt-1", "org-1", "task2", "opinion", "Prompt 1", "Essay"],
			});

			const sameDueAtMs = 1778842800000;
			const otherDueAtMs = 1778929200000;
			await client.execute({
				sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, due_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
				args: [
					"asg-1",
					"org-1",
					"class-1",
					"prompt-1",
					"Homework 1",
					"2026-05-15",
					sameDueAtMs,
				],
			});
			await client.execute({
				sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, due_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
				args: [
					"asg-2",
					"org-1",
					"class-1",
					"prompt-1",
					"Homework 2",
					"2026-05-15",
					sameDueAtMs,
				],
			});
			await client.execute({
				sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, due_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
				args: [
					"asg-3",
					"org-1",
					"class-1",
					"prompt-1",
					"Legacy Homework",
					"2026-05-15",
					null,
				],
			});
			await client.execute({
				sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, due_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
				args: [
					"asg-4",
					"org-1",
					"class-1",
					"prompt-1",
					"Next Day Homework",
					"2026-05-16",
					otherDueAtMs,
				],
			});

			for (const stmt of statements) {
				await client.execute(stmt);
			}

			const existing = await client.execute(
				"SELECT id, due, due_at FROM class_assignment ORDER BY id",
			);
			expect(
				existing.rows.map((r) => [
					r.id,
					r.due,
					r.due_at === null ? null : Number(r.due_at),
				]),
			).toEqual([
				["asg-1", "2026-05-15", sameDueAtMs],
				["asg-2", "2026-05-15", sameDueAtMs],
				["asg-3", "2026-05-15", null],
				["asg-4", "2026-05-16", otherDueAtMs],
			]);

			const masterIdx = await client.execute(
				"SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'class_assignment' AND name IN ('class_assignment_due_at_idx', 'class_assignment_due_idx') ORDER BY name",
			);
			expect(masterIdx.rows.map((r) => r.name)).toEqual([
				"class_assignment_due_at_idx",
				"class_assignment_due_idx",
			]);

			const dueAtInfo = await client.execute(
				"PRAGMA index_info('class_assignment_due_at_idx')",
			);
			expect(
				[...dueAtInfo.rows]
					.sort((a, b) => Number(a.seqno) - Number(b.seqno))
					.map((r) => String(r.name)),
			).toEqual(["due_at"]);

			const dueInfo = await client.execute(
				"PRAGMA index_info('class_assignment_due_idx')",
			);
			expect(
				[...dueInfo.rows]
					.sort((a, b) => Number(a.seqno) - Number(b.seqno))
					.map((r) => String(r.name)),
			).toEqual(["due"]);

			const idxList = await client.execute(
				"PRAGMA index_list('class_assignment')",
			);
			for (const idxName of [
				"class_assignment_due_at_idx",
				"class_assignment_due_idx",
			]) {
				const meta = idxList.rows.find((r) => r.name === idxName);
				expect(meta).toBeDefined();
				expect(Number(meta?.unique)).toBe(0);
			}

			// Non-unique: inserting duplicate due_at and duplicate legacy due succeeds
			await client.execute({
				sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, due_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
				args: [
					"asg-5",
					"org-1",
					"class-1",
					"prompt-1",
					"Duplicate DueAt",
					"2026-05-15",
					sameDueAtMs,
				],
			});
			await client.execute({
				sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, due_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
				args: [
					"asg-6",
					"org-1",
					"class-1",
					"prompt-1",
					"Duplicate Legacy Due",
					"2026-05-15",
					null,
				],
			});
		} finally {
			client.close();
		}
	});

	it("uses class_assignment_due_at_idx and class_assignment_due_idx via MULTI-INDEX OR without full table scan", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			const db = drizzle(client, { schema });
			await migrate(db, { migrationsFolder: MIGRATIONS_DIR });

			const orPlan = await client.execute({
				sql: "EXPLAIN QUERY PLAN SELECT id FROM class_assignment WHERE (due_at IS NOT NULL AND due_at >= ? AND due_at < ?) OR (due_at IS NULL AND due = ?)",
				args: [1778778000000, 1778864400000, "2026-05-15"],
			});
			const orDetails = orPlan.rows.map((r) => String(r.detail ?? ""));
			expect(orDetails.some((d) => d.includes("MULTI-INDEX OR"))).toBe(true);
			expect(
				orDetails.some((d) =>
					d.includes(
						"SEARCH class_assignment USING INDEX class_assignment_due_at_idx",
					),
				),
			).toBe(true);
			expect(
				orDetails.some((d) =>
					d.includes(
						"SEARCH class_assignment USING INDEX class_assignment_due_idx",
					),
				),
			).toBe(true);
			expect(orDetails.some((d) => /\bSCAN class_assignment\b/.test(d))).toBe(
				false,
			);

			const duePlan = await client.execute({
				sql: "EXPLAIN QUERY PLAN SELECT id FROM class_assignment WHERE due = ?",
				args: ["2026-05-15"],
			});
			const dueDetails = duePlan.rows.map((r) => String(r.detail ?? ""));
			expect(
				dueDetails.some((d) =>
					d.includes(
						"SEARCH class_assignment USING INDEX class_assignment_due_idx",
					),
				),
			).toBe(true);
			expect(dueDetails.some((d) => /\bSCAN class_assignment\b/.test(d))).toBe(
				false,
			);

			const dueAtPlan = await client.execute({
				sql: "EXPLAIN QUERY PLAN SELECT id FROM class_assignment WHERE due_at >= ? AND due_at < ?",
				args: [1778778000000, 1778864400000],
			});
			const dueAtDetails = dueAtPlan.rows.map((r) => String(r.detail ?? ""));
			expect(
				dueAtDetails.some((d) =>
					d.includes(
						"SEARCH class_assignment USING INDEX class_assignment_due_at_idx",
					),
				),
			).toBe(true);
			expect(
				dueAtDetails.some((d) => /\bSCAN class_assignment\b/.test(d)),
			).toBe(false);
		} finally {
			client.close();
		}
	});

	it("keeps index-backed MULTI-INDEX OR plan after ANALYZE on multi-day dataset", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			const db = drizzle(client, { schema });
			await migrate(db, { migrationsFolder: MIGRATIONS_DIR });

			await db
				.insert(schema.organization)
				.values({ id: "org-1", name: "Org 1" });
			await db.insert(schema.classTable).values({
				id: "cls-1",
				orgId: "org-1",
				name: "Class 1",
				status: "active",
			});
			await db.insert(schema.assignmentPrompt).values({
				id: "prm-1",
				orgId: "org-1",
				task: "task2",
				genre: "opinion",
				title: "Prompt 1",
				prompt: "Write.",
			});

			const baseStartMs = Date.parse("2026-05-01T00:00:00+07:00");
			const rows = Array.from({ length: 60 }, (_, idx) => {
				const dayOffset = idx % 30;
				const dayNum = String(dayOffset + 1).padStart(2, "0");
				const due = `2026-05-${dayNum}`;
				const dueAt =
					idx % 5 === 0
						? null
						: new Date(baseStartMs + dayOffset * 86_400_000 + 3_600_000);
				return {
					id: `asg-multi-${idx}`,
					orgId: "org-1",
					classId: "cls-1",
					promptId: "prm-1",
					title: `Task ${idx}`,
					due,
					dueAt,
				};
			});
			await db.insert(schema.classAssignment).values(rows);
			await client.execute("ANALYZE");

			const plan = await client.execute({
				sql: "EXPLAIN QUERY PLAN SELECT id FROM class_assignment WHERE (due_at IS NOT NULL AND due_at >= ? AND due_at < ?) OR (due_at IS NULL AND due = ?)",
				args: [
					Date.parse("2026-05-15T00:00:00+07:00"),
					Date.parse("2026-05-16T00:00:00+07:00"),
					"2026-05-15",
				],
			});
			const details = plan.rows.map((r) => String(r.detail ?? ""));
			expect(details.some((d) => d.includes("MULTI-INDEX OR"))).toBe(true);
			expect(
				details.some((d) =>
					d.includes(
						"SEARCH class_assignment USING INDEX class_assignment_due_at_idx",
					),
				),
			).toBe(true);
			expect(
				details.some((d) =>
					d.includes(
						"SEARCH class_assignment USING INDEX class_assignment_due_idx",
					),
				),
			).toBe(true);
			expect(details.some((d) => /\bSCAN class_assignment\b/.test(d))).toBe(
				false,
			);
		} finally {
			client.close();
		}
	});
});
