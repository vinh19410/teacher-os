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

describe("attendance_absence_shift migration 0110", () => {
	test("tạo bảng attendance_absence_shift kèm 3 unique index + 3 lookup index và bảo toàn dữ liệu lesson cũ", async () => {
		const client: Client = createClient({ url: "file::memory:" });
		const files = migrationFiles();
		const pre0110 = files.filter((name) => name < "0110_");
		const m0110 = files.find((name) => name.startsWith("0110_"));
		expect(m0110).toBe("0110_attendance_absence_shift.sql");
		if (!m0110) throw new Error("missing migration 0110");

		for (const fileName of pre0110) {
			const sql = readFileSync(`${MIGRATIONS_DIR}/${fileName}`, "utf8");
			for (const statement of statements(sql)) {
				await client.execute(statement);
			}
		}

		await client.execute(
			"INSERT INTO organization (id, name) VALUES ('org-1', 'Academy 1')",
		);
		await client.execute(
			"INSERT INTO student (id, org_id, name, phone, email, zalo, created_at) VALUES ('stu-1', 'org-1', 'An', '0901', '', '', 1000)",
		);
		await client.execute(
			"INSERT INTO class (id, org_id, name, level, type, skills, mode, syllabus_id, schedule, sessions_done, sessions_total, status, start_date, notes) VALUES ('cls-1', 'org-1', 'IELTS', '7.0', 'ielts', '[]', 'Online', NULL, '{}', 0, 12, 'active', '2026-12-01', '')",
		);
		await client.execute(
			"INSERT INTO enrollment (id, org_id, class_id, student_id, status) VALUES ('enr-1', 'org-1', 'cls-1', 'stu-1', 'active')",
		);
		await client.execute(
			"INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, type, status, attendance, attendance_note, topic, zoom) VALUES ('les-src', 'org-1', 'cls-1', 'enr-1', 2, '19:00', 90, '2026-12-01', '1:1', 'absent', 'excused', 'Cũ', '', '')",
		);
		await client.execute(
			"INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, type, status, attendance, attendance_note, topic, zoom) VALUES ('les-mk-1', 'org-1', 'cls-1', 'enr-1', 2, '19:00', 90, '2026-12-15', '1:1', 'upcoming', NULL, NULL, '', '')",
		);
		await client.execute(
			"INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, type, status, attendance, attendance_note, topic, zoom) VALUES ('les-other', 'org-1', 'cls-1', 'enr-1', 4, '19:00', 90, '2026-12-03', '1:1', 'upcoming', NULL, NULL, '', '')",
		);

		const sql0110 = readFileSync(`${MIGRATIONS_DIR}/${m0110}`, "utf8");
		for (const statement of statements(sql0110)) {
			await client.execute(statement);
		}

		const tables = await client.execute(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'attendance_absence_shift'",
		);
		expect(tables.rows).toHaveLength(1);

		const indexes = await client.execute(
			"SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'attendance_absence_shift' AND name IS NOT NULL",
		);
		const indexNames = indexes.rows.map((r) => String(r.name));
		expect(indexNames).toEqual(
			expect.arrayContaining([
				"attendance_absence_shift_source_uq",
				"attendance_absence_shift_makeup_uq",
				"attendance_absence_shift_enrollment_makeup_uq",
				"attendance_absence_shift_org_idx",
				"attendance_absence_shift_enrollment_idx",
				"attendance_absence_shift_class_idx",
			]),
		);

		const preserved = await client.execute(
			"SELECT id, status, attendance, attendance_note FROM lesson WHERE id = 'les-src'",
		);
		expect(preserved.rows[0]).toMatchObject({
			id: "les-src",
			status: "absent",
			attendance: "excused",
			attendance_note: "Cũ",
		});

		await client.execute(
			"INSERT INTO attendance_absence_shift (id, org_id, class_id, enrollment_id, source_lesson_id, makeup_lesson_id, original_date, makeup_date, created_at) VALUES ('s-1', 'org-1', 'cls-1', 'enr-1', 'les-src', 'les-mk-1', '2026-12-01', '2026-12-15', 1000)",
		);

		await expect(
			client.execute(
				"INSERT INTO attendance_absence_shift (id, org_id, class_id, enrollment_id, source_lesson_id, makeup_lesson_id, original_date, makeup_date, created_at) VALUES ('s-dup-src', 'org-1', 'cls-1', 'enr-1', 'les-src', 'les-other', '2026-12-01', '2026-12-22', 1000)",
			),
		).rejects.toThrow(/UNIQUE/);

		await expect(
			client.execute(
				"INSERT INTO attendance_absence_shift (id, org_id, class_id, enrollment_id, source_lesson_id, makeup_lesson_id, original_date, makeup_date, created_at) VALUES ('s-dup-date', 'org-1', 'cls-1', 'enr-1', 'les-other', 'les-other', '2026-12-03', '2026-12-15', 1000)",
			),
		).rejects.toThrow(/UNIQUE/);
	});
});
