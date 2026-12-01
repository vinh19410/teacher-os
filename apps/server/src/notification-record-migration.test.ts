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

describe("notification_record migration 0047", () => {
	test("tạo bảng notification_record với unique + index", async () => {
		const client = createClient({ url: "file::memory:" });
		await applyAll(client);

		const tables = await client.execute(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'notification_record'",
		);
		expect(tables.rows).toHaveLength(1);

		const indexes = await client.execute(
			"SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'notification_record' AND name IS NOT NULL",
		);
		const names = indexes.rows.map((row) => String(row.name));
		// Unique (org_id, idempotency_key) + 2 index tra cứu
		expect(names.some((name) => name.includes("idempotency"))).toBe(true);
		expect(names.some((name) => name.includes("created"))).toBe(true);
		expect(names.some((name) => name.includes("student"))).toBe(true);
	});

	test("insert trùng (org_id, idempotency_key) bị bỏ qua với onConflictDoNothing", async () => {
		const client = createClient({ url: "file::memory:" });
		await applyAll(client);

		await client.execute(
			"INSERT INTO organization (id, name) VALUES ('org-1', 'Academy 1')",
		);
		await client.execute(
			"INSERT INTO student (id, org_id, name, phone, email, zalo, created_at) VALUES ('stu-1', 'org-1', 'Student 1', '0901', '', '', 1000)",
		);

		const insert = `INSERT INTO notification_record
			(id, org_id, student_id, event_type, event_group, idempotency_key, title, body, link_path, ref_type, ref_id, channels, recipient_email, sender_name, reply_to_email, status, retry_count, last_error, sent_at, read_at, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT DO NOTHING`;

		await client.execute({
			sql: insert,
			args: [
				"n-1",
				"org-1",
				"stu-1",
				"grade_returned",
				"assignment",
				"grade:task-1",
				"Bài đã chấm",
				"Nội dung",
				"/classes/c-1",
				"class_assignment",
				"task-1",
				"email,in_app",
				"stu@example.com",
				"Ms My",
				"reply@example.com",
				"sent",
				0,
				null,
				1000,
				null,
				2000,
			],
		});
		await client.execute({
			sql: insert,
			args: [
				"n-2",
				"org-1",
				"stu-1",
				"grade_returned",
				"assignment",
				"grade:task-1",
				"Bài đã chấm",
				"Nội dung",
				"/classes/c-1",
				"class_assignment",
				"task-1",
				"in_app",
				"stu@example.com",
				"Ms My",
				"reply@example.com",
				"queued",
				0,
				null,
				null,
				null,
				3000,
			],
		});

		const rows = await client.execute(
			"SELECT id FROM notification_record WHERE org_id = 'org-1' AND idempotency_key = 'grade:task-1'",
		);
		expect(rows.rows).toHaveLength(1);
		expect(String(rows.rows[0]?.id)).toBe("n-1");
	});

	test("xóa org cascade xóa notification_record", async () => {
		const client = createClient({ url: "file::memory:" });
		await applyAll(client);

		await client.execute(
			"INSERT INTO organization (id, name) VALUES ('org-1', 'Academy 1')",
		);
		await client.execute(
			"INSERT INTO student (id, org_id, name, phone, email, zalo, created_at) VALUES ('stu-1', 'org-1', 'Student 1', '0901', '', '', 1000)",
		);
		await client.execute(
			"INSERT INTO notification_record (id, org_id, student_id, event_type, event_group, idempotency_key, title, body, channels, status, retry_count, created_at) VALUES ('n-1', 'org-1', 'stu-1', 'class_enrolled', 'class_invite', 'k-1', 'T', 'B', 'in_app', 'queued', 0, 1000)",
		);

		await client.execute("PRAGMA foreign_keys = ON");
		await client.execute("DELETE FROM organization WHERE id = 'org-1'");

		const rows = await client.execute("SELECT id FROM notification_record");
		expect(rows.rows).toHaveLength(0);
	});

	test("migration 0108 thêm cột resend_epoch NOT NULL DEFAULT 0 bảo toàn dòng cũ từ 0107", async () => {
		const client = createClient({ url: "file::memory:" });
		const files = migrationFiles();
		const pre0108 = files.filter((name) => name < "0108_");
		const m0108 = files.find((name) => name.startsWith("0108_"));
		expect(m0108).toBe("0108_notification_record_resend_epoch.sql");
		if (!m0108) throw new Error("missing migration 0108");

		for (const fileName of pre0108) {
			const sql = readFileSync(`${MIGRATIONS_DIR}/${fileName}`, "utf8");
			for (const statement of statements(sql)) {
				await client.execute(statement);
			}
		}

		await client.execute(
			"INSERT INTO organization (id, name) VALUES ('org-1', 'Academy 1')",
		);
		await client.execute(
			"INSERT INTO student (id, org_id, name, phone, email, zalo, created_at) VALUES ('stu-1', 'org-1', 'Student 1', '0901', 'stu@example.com', '', 1000)",
		);
		await client.execute(
			"INSERT INTO notification_record (id, org_id, student_id, event_type, event_group, idempotency_key, title, body, channels, recipient_email, status, retry_count, created_at) VALUES ('n-legacy', 'org-1', 'stu-1', 'grade_returned', 'assignment', 'grade:legacy', 'T', 'B', 'email,in_app', 'stu@example.com', 'failed', 3, 1000)",
		);

		const sql0108 = readFileSync(`${MIGRATIONS_DIR}/${m0108}`, "utf8");
		for (const statement of statements(sql0108)) {
			await client.execute(statement);
		}

		await client.execute(
			"INSERT INTO notification_record (id, org_id, student_id, event_type, event_group, idempotency_key, title, body, channels, recipient_email, status, retry_count, created_at) VALUES ('n-new', 'org-1', 'stu-1', 'grade_returned', 'assignment', 'grade:new', 'T2', 'B2', 'email,in_app', 'stu@example.com', 'queued', 0, 2000)",
		);

		const columns = await client.execute(
			"PRAGMA table_info('notification_record')",
		);
		const resendEpochCol = columns.rows.find(
			(r) => String(r.name) === "resend_epoch",
		);
		expect(resendEpochCol).toBeDefined();
		expect(Number(resendEpochCol?.notnull)).toBe(1);
		expect(String(resendEpochCol?.dflt_value)).toBe("0");

		const rows = await client.execute(
			"SELECT id, resend_epoch FROM notification_record ORDER BY id",
		);
		expect(rows.rows).toEqual([
			expect.objectContaining({ id: "n-legacy", resend_epoch: 0 }),
			expect.objectContaining({ id: "n-new", resend_epoch: 0 }),
		]);
	});

	test("migration 0109 thêm cột queued_at nullable + index notification_record_status_queued_idx và được planner dùng theo prefix status", async () => {
		const client = createClient({ url: "file::memory:" });
		const files = migrationFiles();
		const pre0109 = files.filter((name) => name < "0109_");
		const m0109 = files.find((name) => name.startsWith("0109_"));
		expect(m0109).toBe("0109_notification_record_queued_at.sql");
		if (!m0109) throw new Error("missing migration 0109");

		for (const fileName of pre0109) {
			const sql = readFileSync(`${MIGRATIONS_DIR}/${fileName}`, "utf8");
			for (const statement of statements(sql)) {
				await client.execute(statement);
			}
		}

		await client.execute(
			"INSERT INTO organization (id, name) VALUES ('org-1', 'Academy 1')",
		);
		await client.execute(
			"INSERT INTO student (id, org_id, name, phone, email, zalo, created_at) VALUES ('stu-1', 'org-1', 'Student 1', '0901', 'stu@example.com', '', 1000)",
		);
		await client.execute(
			"INSERT INTO notification_record (id, org_id, student_id, event_type, event_group, idempotency_key, title, body, channels, recipient_email, status, retry_count, created_at) VALUES ('n-legacy', 'org-1', 'stu-1', 'grade_returned', 'assignment', 'grade:legacy-queued', 'T', 'B', 'email,in_app', 'stu@example.com', 'queued', 0, 1000)",
		);

		const sql0109 = readFileSync(`${MIGRATIONS_DIR}/${m0109}`, "utf8");
		for (const statement of statements(sql0109)) {
			await client.execute(statement);
		}

		const columns = await client.execute(
			"PRAGMA table_info('notification_record')",
		);
		const queuedAtCol = columns.rows.find(
			(r) => String(r.name) === "queued_at",
		);
		expect(queuedAtCol).toBeDefined();
		expect(Number(queuedAtCol?.notnull)).toBe(0);

		const legacyRows = await client.execute(
			"SELECT id, queued_at FROM notification_record WHERE id = 'n-legacy'",
		);
		expect(legacyRows.rows).toEqual([
			expect.objectContaining({ id: "n-legacy", queued_at: null }),
		]);

		const indexes = await client.execute(
			"SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'notification_record' AND name = 'notification_record_status_queued_idx'",
		);
		expect(indexes.rows).toHaveLength(1);

		const plan = await client.execute(
			"EXPLAIN QUERY PLAN SELECT id FROM notification_record WHERE status = 'queued' AND sent_at IS NULL AND coalesce(queued_at, created_at) <= 5000 ORDER BY coalesce(queued_at, created_at) ASC, id ASC LIMIT 50",
		);
		const details = plan.rows.map((r) => String(r.detail)).join("\n");
		expect(details).toContain(
			"USING INDEX notification_record_status_queued_idx",
		);
		expect(details).not.toContain("SCAN notification_record");
	});
});
