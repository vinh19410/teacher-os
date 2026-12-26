import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import { describe, expect, test } from "vitest";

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

async function applyAll(client: Client) {
	for (const fileName of migrationFiles()) {
		const sql = readFileSync(`${MIGRATIONS_DIR}/${fileName}`, "utf8");
		for (const statement of statements(sql)) {
			await client.execute(statement);
		}
	}
}

describe("teacher_notification migration", () => {
	test("tạo bảng teacher_notification với 3 index", async () => {
		const client = createClient({ url: "file::memory:" });
		await applyAll(client);

		const tables = await client.execute(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'teacher_notification'",
		);
		expect(tables.rows).toHaveLength(1);

		const indexes = await client.execute(
			"SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'teacher_notification' AND name IS NOT NULL",
		);
		const names = indexes.rows.map((row) => String(row.name));
		expect(names).toContain("teacher_notification_org_idempotency_key");
		expect(names).toContain("teacher_notification_org_created_idx");
		expect(names).toContain("teacher_notification_org_read_created_idx");
	});

	test("insert trùng (org_id, idempotency_key) bị bỏ qua với ON CONFLICT DO NOTHING", async () => {
		const client = createClient({ url: "file::memory:" });
		await applyAll(client);

		await client.execute(
			"INSERT INTO organization (id, name) VALUES ('org-1', 'Academy 1')",
		);
		await client.execute(
			"INSERT INTO student (id, org_id, name, phone, email, zalo, created_at) VALUES ('stu-1', 'org-1', 'Student 1', '0901', '', '', 1000)",
		);

		const insert = `INSERT INTO teacher_notification
			(id, org_id, event_type, idempotency_key, title, body, link_path, ref_type, ref_id, student_id, dot, read_at, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT DO NOTHING`;

		await client.execute({
			sql: insert,
			args: [
				"tn-1",
				"org-1",
				"assignment_submitted",
				"assignment_submitted:att-1",
				"Bài nộp mới",
				"Student 1 đã nộp bài",
				"/grading/att-1",
				"quiz_attempt",
				"att-1",
				"stu-1",
				"accent",
				null,
				2000,
			],
		});
		await client.execute({
			sql: insert,
			args: [
				"tn-2",
				"org-1",
				"assignment_submitted",
				"assignment_submitted:att-1",
				"Bài nộp mới (trùng)",
				"Duplicate",
				"/grading/att-1",
				"quiz_attempt",
				"att-1",
				"stu-1",
				"accent",
				null,
				3000,
			],
		});

		const rows = await client.execute(
			"SELECT id FROM teacher_notification WHERE org_id = 'org-1' AND idempotency_key = 'assignment_submitted:att-1'",
		);
		expect(rows.rows).toHaveLength(1);
		expect(String(rows.rows[0]?.id)).toBe("tn-1");
	});

	test("xóa org cascade xóa teacher_notification, xóa student set student_id = NULL", async () => {
		const client = createClient({ url: "file::memory:" });
		await applyAll(client);
		await client.execute("PRAGMA foreign_keys = ON");

		await client.execute(
			"INSERT INTO organization (id, name) VALUES ('org-1', 'Academy 1')",
		);
		await client.execute(
			"INSERT INTO student (id, org_id, name, phone, email, zalo, created_at) VALUES ('stu-1', 'org-1', 'Student 1', '0901', '', '', 1000)",
		);
		await client.execute(
			"INSERT INTO teacher_notification (id, org_id, event_type, idempotency_key, title, body, student_id, created_at) VALUES ('tn-1', 'org-1', 'assignment_submitted', 'k-1', 'T', 'B', 'stu-1', 1000)",
		);

		await client.execute("DELETE FROM student WHERE id = 'stu-1'");
		const afterStudentDelete = await client.execute(
			"SELECT id, student_id FROM teacher_notification WHERE id = 'tn-1'",
		);
		expect(afterStudentDelete.rows).toHaveLength(1);
		expect(afterStudentDelete.rows[0]?.student_id).toBeNull();

		await client.execute("DELETE FROM organization WHERE id = 'org-1'");
		const afterOrgDelete = await client.execute(
			"SELECT id FROM teacher_notification",
		);
		expect(afterOrgDelete.rows).toHaveLength(0);
	});
});
