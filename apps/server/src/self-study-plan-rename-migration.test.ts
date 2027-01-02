/**
 * Verifies migration 0124 (rename "Mô hình Kỷ luật" / "mô hình kỷ luận" /
 * "Bộ đề tự học" and "rèn kỷ luật học tập" to "Self Study Plan" /
 * "duy trì thói quen tự học") across study_pack, class_study_pack,
 * study_pack_exercise, study_pack_item, assignment_prompt, and class_assignment
 * with seed parity, idempotency, untouched control rows, and Drizzle migrator
 * compatibility on both develop and main.
 */

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import {
	loadStudyPackSeedData,
	seedStudyPacks,
	verifyStudyPackContentParity,
} from "@teacher-os/db/seed/study-packs";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, test } from "vitest";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);

function migrationFiles(dir = MIGRATIONS_DIR): string[] {
	return readdirSync(dir)
		.filter((name) => /^\d{4}_.+\.sql$/.test(name))
		.sort();
}

function statements(sql: string): string[] {
	return sql
		.split("--> statement-breakpoint")
		.map((part) => part.trim())
		.filter(Boolean);
}

function findMigrationFile(prefix: string): string {
	const file = migrationFiles().find((name) => name.startsWith(prefix));
	if (!file) throw new Error(`migration ${prefix} not found`);
	return file;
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

describe("0124 rename study packs to Self Study Plan migration", () => {
	test("renames built-in/org/assigned study packs and exercises, preserves unrelated rows, and stays idempotent", async () => {
		const client = createClient({ url: "file::memory:" });
		try {
			await applyThrough(client, "0123_english_only_study_pack_intros.sql");
			await applyFile(client, findMigrationFile("0129_"));
			await applyFile(client, findMigrationFile("0149_"));

			// Seed org + class prerequisites
			await client.execute({
				sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
				args: ["org-1", "Org 1"],
			});
			await client.execute({
				sql: "INSERT INTO class (id, org_id, name, type) VALUES (?, ?, ?, ?)",
				args: ["cls-1", "org-1", "Class 1", "ielts"],
			});

			// Seed built-in study packs using the seed loader, then revert their pack rows to legacy titles/descriptions
			await seedStudyPacks(client);
			const seedData = loadStudyPackSeedData();
			expect(seedData.packs.map((p) => p.title)).toEqual([
				"First Step/GT2 — Self Study Plan (15 phút/ngày)",
				"Course Foun/GT1 — Self Study Plan (15 phút/ngày)",
				"IELTS Bridge — Self Study Plan (15 phút/ngày)",
				"Shadowing theo video — Bài mẫu",
			]);

			await client.execute({
				sql: "UPDATE study_pack SET title = ?, description = ?, updated_at = 500 WHERE id = 'syspack-first-step-gt2'",
				args: [
					"First Step/GT2 — Mô hình Kỷ luật (15 phút/ngày)",
					"Bộ 73 bài tập tự học IELTS First Step/GT2 (48 Reading từ Practice with News, 25 Listening từ Parroto gồm 13 bài luyện Shadowing theo câu và 12 bài nghe hiểu, với 14 audio trên R2), mỗi ngày 15 phút rèn kỷ luật học tập.",
				],
			});
			await client.execute({
				sql: "UPDATE study_pack SET title = ?, description = ?, updated_at = 500 WHERE id = 'syspack-foun-gt1-discipline'",
				args: [
					"Course Foun/GT1 — Mô hình Kỷ luật (15 phút/ngày)",
					"Bộ 69 bài tập tự học IELTS Foundation (Listening, Reading, Grammar) từ B1 đến B69, mỗi ngày 15 phút rèn kỷ luật học tập.",
				],
			});
			expect(await verifyStudyPackContentParity(client)).toBe(false);

			// Org-cloned study pack (typo/case + Bộ đề tự học variants) + untouched control pack
			await client.execute({
				sql: "INSERT INTO study_pack (id, org_id, title, description, level, status, source_pack_id, updated_at) VALUES (?, 'org-1', ?, ?, 'IELTS First Step', 'ready', 'syspack-first-step-gt2', 500)",
				args: [
					"pack-org-typo",
					"Lớp 1 — mô hình kỷ luận (15 phút/ngày)",
					"Lộ trình rèn luyện kỷ luật học tập mỗi ngày.",
				],
			});
			await client.execute({
				sql: "INSERT INTO study_pack (id, org_id, title, description, level, status, source_pack_id, updated_at) VALUES (?, 'org-1', ?, ?, 'IELTS Foundation', 'ready', 'syspack-foun-gt1-discipline', 500)",
				args: [
					"pack-org-bode",
					"Bộ đề tự học Foundation 2026",
					"Danh sách bộ đề tự học hằng ngày.",
				],
			});
			await client.execute({
				sql: "INSERT INTO study_pack (id, org_id, title, description, level, status, updated_at) VALUES (?, 'org-1', ?, ?, 'IELTS Academic', 'ready', 500)",
				args: [
					"pack-org-control",
					"Bộ đề IELTS Academic 2026",
					"Mô hình nhượng quyền và kỷ luật phòng thi không liên quan.",
				],
			});

			// Assigned class_study_pack rows
			await client.execute({
				sql: "INSERT INTO class_study_pack (id, org_id, class_id, pack_id, title, start_date, status) VALUES (?, 'org-1', 'cls-1', 'syspack-foun-gt1-discipline', ?, '2026-12-01', 'active')",
				args: ["csp-1", "Course Foun/GT1 — Mô hình Kỷ luật (15 phút/ngày)"],
			});
			await client.execute({
				sql: "INSERT INTO class_study_pack (id, org_id, class_id, pack_id, title, start_date, status) VALUES (?, 'org-1', 'cls-1', 'pack-org-bode', ?, '2026-12-01', 'active')",
				args: ["csp-2", "Bộ đề tự học lớp T2/T4"],
			});
			await client.execute({
				sql: "INSERT INTO class_study_pack (id, org_id, class_id, pack_id, title, start_date, status) VALUES (?, 'org-1', 'cls-1', 'pack-org-control', ?, '2026-12-01', 'active')",
				args: ["csp-control", "Bộ đề IELTS Academic 2026"],
			});

			// study_pack_exercise & study_pack_item
			await client.execute({
				sql: "INSERT INTO study_pack_exercise (id, skill, part, type, title, band, level, intro, passage, audio_url, transcript, questions, option_bank, note, status, updated_at) VALUES (?, 'reading', 'p1', 'mcq', ?, '5.0', 'IELTS Foundation', ?, '<p>P</p>', '', '', '[]', '[]', ?, 'ready', 500)",
				args: [
					"sysex-custom-rename",
					"Buổi 1 — MÔ HÌNH KỶ LUẬT",
					"Hướng dẫn mô hình kỷ luật",
					"Mỗi ngày 15 phút rèn kỷ luật học tập.",
				],
			});
			await client.execute({
				sql: "INSERT INTO study_pack_item (id, pack_id, day_index, position, source_kind, source_id, note) VALUES (?, 'pack-org-typo', 1, 0, 'library_exercise', 'sysex-custom-rename', ?)",
				args: ["spi-1", "Ghi chú Mô hình Kỷ luận trong bộ đề tự học"],
			});

			// assignment_prompt & class_assignment
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, intro, note, questions, status) VALUES (?, 'org-1', 'task2', '', 'reading', 'p1', 'mcq', ?, ?, ?, ?, '[]', 'ready')",
				args: [
					"prm-1",
					"Bài tập Mô hình Kỷ luật",
					"Hoàn thành mô hình kỷ luận trong 15 phút",
					"Intro Bộ đề tự học",
					"Note rèn kỷ luật học tập",
				],
			});
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, intro, note, questions, status) VALUES (?, 'org-1', 'task2', '', 'reading', 'p1', 'mcq', ?, ?, '', '', '[]', 'ready')",
				args: ["prm-control", "Bài đọc về mô hình kinh doanh", "Prompt gốc"],
			});
			await client.execute({
				sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, note, class_study_pack_id) VALUES (?, 'org-1', 'cls-1', 'prm-1', ?, '2026-12-07', ?, 'csp-1')",
				args: [
					"ca-1",
					"Buổi 1 — Mô hình kỷ luật",
					"Nhắc rèn luyện kỷ luật học tập",
				],
			});

			// Apply 0124
			const migrationFile = findMigrationFile("0124_");
			await applyFile(client, migrationFile);

			// Built-in study_pack rows + 142 #1200 English-only intros match seed JSON parity exactly
			expect(await verifyStudyPackContentParity(client)).toBe(true);

			const sysPacks = await client.execute(
				"SELECT id, title, description, updated_at FROM study_pack WHERE id IN ('syspack-first-step-gt2', 'syspack-foun-gt1-discipline') ORDER BY id",
			);
			expect(sysPacks.rows[0]?.title).toBe(
				"First Step/GT2 — Self Study Plan (15 phút/ngày)",
			);
			expect(sysPacks.rows[0]?.description).toContain(
				"duy trì thói quen tự học.",
			);
			expect(Number(sysPacks.rows[0]?.updated_at)).toBeGreaterThan(500);
			expect(sysPacks.rows[1]?.title).toBe(
				"Course Foun/GT1 — Self Study Plan (15 phút/ngày)",
			);

			// Org typo/case/Bộ đề tự học variants & control row
			const orgPacks = await client.execute(
				"SELECT id, title, description, updated_at FROM study_pack WHERE id IN ('pack-org-typo', 'pack-org-bode', 'pack-org-control')",
			);
			const orgById = new Map(orgPacks.rows.map((r) => [String(r.id), r]));
			expect(orgById.get("pack-org-typo")?.title).toBe(
				"Lớp 1 — Self Study Plan (15 phút/ngày)",
			);
			expect(orgById.get("pack-org-typo")?.description).toBe(
				"Lộ trình duy trì thói quen tự học mỗi ngày.",
			);
			expect(orgById.get("pack-org-bode")?.title).toBe(
				"Self Study Plan Foundation 2026",
			);
			expect(orgById.get("pack-org-bode")?.description).toBe(
				"Danh sách Self Study Plan hằng ngày.",
			);
			expect(orgById.get("pack-org-control")?.title).toBe(
				"Bộ đề IELTS Academic 2026",
			);
			expect(orgById.get("pack-org-control")?.description).toBe(
				"Mô hình nhượng quyền và kỷ luật phòng thi không liên quan.",
			);
			expect(Number(orgById.get("pack-org-control")?.updated_at)).toBe(500);

			// class_study_pack
			const csp = await client.execute(
				"SELECT id, title FROM class_study_pack ORDER BY id",
			);
			const cspById = new Map(csp.rows.map((r) => [String(r.id), r.title]));
			expect(cspById.get("csp-1")).toBe(
				"Course Foun/GT1 — Self Study Plan (15 phút/ngày)",
			);
			expect(cspById.get("csp-2")).toBe("Self Study Plan lớp T2/T4");
			expect(cspById.get("csp-control")).toBe("Bộ đề IELTS Academic 2026");

			// study_pack_exercise & item
			const ex = await client.execute(
				"SELECT title, intro, note FROM study_pack_exercise WHERE id = 'sysex-custom-rename'",
			);
			expect(ex.rows[0]?.title).toBe("Buổi 1 — Self Study Plan");
			expect(ex.rows[0]?.intro).toBe("Hướng dẫn Self Study Plan");
			expect(ex.rows[0]?.note).toBe(
				"Mỗi ngày 15 phút duy trì thói quen tự học.",
			);

			const spi = await client.execute(
				"SELECT note FROM study_pack_item WHERE id = 'spi-1'",
			);
			expect(spi.rows[0]?.note).toBe(
				"Ghi chú Self Study Plan trong Self Study Plan",
			);

			// assignment_prompt & class_assignment
			const prm = await client.execute(
				"SELECT id, title, prompt, intro, note FROM assignment_prompt WHERE id IN ('prm-1', 'prm-control') ORDER BY id",
			);
			expect(prm.rows[0]?.title).toBe("Bài tập Self Study Plan");
			expect(prm.rows[0]?.prompt).toBe(
				"Hoàn thành Self Study Plan trong 15 phút",
			);
			expect(prm.rows[0]?.intro).toBe("Intro Self Study Plan");
			expect(prm.rows[0]?.note).toBe("Note duy trì thói quen tự học");
			expect(prm.rows[1]?.title).toBe("Bài đọc về mô hình kinh doanh");

			const ca = await client.execute(
				"SELECT title, note FROM class_assignment WHERE id = 'ca-1'",
			);
			expect(ca.rows[0]?.title).toBe("Buổi 1 — Self Study Plan");
			expect(ca.rows[0]?.note).toBe("Nhắc duy trì thói quen tự học");

			// Idempotency: running 0124 again leaves updated_at and values untouched
			const beforeSecondRun = await client.execute(
				"SELECT updated_at FROM study_pack WHERE id = 'syspack-first-step-gt2'",
			);
			await applyFile(client, migrationFile);
			const afterSecondRun = await client.execute(
				"SELECT updated_at FROM study_pack WHERE id = 'syspack-first-step-gt2'",
			);
			expect(afterSecondRun.rows[0]?.updated_at).toBe(
				beforeSecondRun.rows[0]?.updated_at,
			);
		} finally {
			client.close();
		}
	});

	test("Drizzle migrate() applies cleanly through 0124 and _journal/_snapshot chain is valid", async () => {
		const rawSql = readFileSync(
			`${MIGRATIONS_DIR}/0124_rename_study_packs_to_self_study_plan.sql`,
			"utf8",
		);
		const stmts = statements(rawSql);
		expect(stmts.length).toBe(6);
		for (const stmt of stmts) {
			expect(Buffer.byteLength(stmt, "utf8")).toBeLessThan(50_000);
		}

		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as {
			entries: Array<{
				idx: number;
				tag: string;
				when: number;
				breakpoints: boolean;
			}>;
		};
		const entry0124Idx = journal.entries.findIndex(
			(e) => e.tag === "0124_rename_study_packs_to_self_study_plan",
		);
		expect(entry0124Idx).toBeGreaterThan(0);
		const entryPrev = journal.entries[entry0124Idx - 1];
		const entry0124 = journal.entries[entry0124Idx];
		expect(entryPrev?.tag).toBe("0123_english_only_study_pack_intros");
		expect(entry0124?.breakpoints).toBe(true);
		expect(entry0124?.when ?? 0).toBeGreaterThan(entryPrev?.when ?? 0);

		const snap123 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0123_snapshot.json`, "utf8"),
		) as { id: string };
		const snap124 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0124_snapshot.json`, "utf8"),
		) as { id: string; prevId: string };
		expect(snap124.prevId).toBe(snap123.id);
		expect(snap124.id).not.toBe(snap123.id);

		const client = createClient({ url: "file::memory:" });
		try {
			const db = drizzle(client, { schema });
			await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
			const rows = await client.execute(
				"SELECT COUNT(*) AS cnt FROM __drizzle_migrations",
			);
			expect(Number(rows.rows[0]?.cnt)).toBe(journal.entries.length);
		} finally {
			client.close();
		}
	});
});
