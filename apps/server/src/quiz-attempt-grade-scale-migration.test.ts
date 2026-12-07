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

async function applyFile(client: Client, fileName: string) {
	const sql = readFileSync(`${MIGRATIONS_DIR}/${fileName}`, "utf8");
	for (const statement of statements(sql)) {
		await client.execute(statement);
	}
}

async function applyBefore(client: Client, exclusiveTarget: string) {
	for (const fileName of migrationFiles()) {
		if (fileName >= exclusiveTarget) break;
		await applyFile(client, fileName);
	}
}

function findMigration(prefix: string): string {
	const file = migrationFiles().find((name) => name.startsWith(prefix));
	if (!file) throw new Error(`migration ${prefix} not found`);
	return file;
}

describe("migration 0126: add grade_scale to quiz_attempt and ai_grading_draft", () => {
	test("backfills existing rows with 'ielts' default and accepts 'communication_100' on new rows", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			await applyBefore(client, findMigration("0126_"));

			await client.execute({
				sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
				args: ["org-1", "Org 1"],
			});
			await client.execute({
				sql: "INSERT INTO student (id, org_id, name, email, phone, zalo, parent_name, parent_phone) VALUES (?, ?, ?, '', '', '', '', '')",
				args: ["stu-1", "org-1", "Student 1"],
			});
			await client.execute({
				sql: "INSERT INTO class (id, org_id, name, type) VALUES (?, ?, ?, ?)",
				args: ["cls-1", "org-1", "Comm 1", "communication"],
			});
			await client.execute({
				sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
				args: [
					"prm-1",
					"org-1",
					"part1",
					"general",
					"speaking",
					"part1",
					"speaking",
					"Speaking Prompt",
					"Talk about your day",
				],
			});
			await client.execute({
				sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due) VALUES (?, ?, ?, ?, ?, ?)",
				args: ["ca-1", "org-1", "cls-1", "prm-1", "HW 1", "2026-12-20"],
			});
			await client.execute({
				sql: "INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, mode, status, questions_snapshot, grade_scores, grade_feedback, graded_at) VALUES (?, ?, ?, ?, 'assignment', 'submitted', '[]', ?, 'Good', 1700000000000)",
				args: [
					"att-legacy",
					"org-1",
					"ca-1",
					"stu-1",
					JSON.stringify({
						fluency: 6.5,
						lexical: 6.5,
						grammar: 6.5,
						pronunciation: 6.5,
					}),
				],
			});
			await client.execute({
				sql: "INSERT INTO ai_grading_draft (attempt_id, org_id, skill, status) VALUES (?, ?, 'speaking', 'ai_drafted')",
				args: ["att-legacy", "org-1"],
			});

			await applyFile(client, findMigration("0126_"));

			const legacyAttempt = await client.execute({
				sql: "SELECT grade_scale FROM quiz_attempt WHERE id = ?",
				args: ["att-legacy"],
			});
			expect(legacyAttempt.rows[0]?.grade_scale).toBe("ielts");

			const legacyDraft = await client.execute({
				sql: "SELECT grade_scale FROM ai_grading_draft WHERE attempt_id = ?",
				args: ["att-legacy"],
			});
			expect(legacyDraft.rows[0]?.grade_scale).toBe("ielts");

			await client.execute({
				sql: "INSERT INTO student (id, org_id, name, email, phone, zalo, parent_name, parent_phone) VALUES (?, ?, ?, '', '', '', '', '')",
				args: ["stu-2", "org-1", "Student 2"],
			});
			await client.execute({
				sql: "INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, mode, status, questions_snapshot, grade_scores, grade_scale, grade_feedback, graded_at) VALUES (?, ?, ?, ?, 'assignment', 'submitted', '[]', ?, 'communication_100', 'Tot', 1700000000000)",
				args: [
					"att-comm",
					"org-1",
					"ca-1",
					"stu-2",
					JSON.stringify({
						fluency: 80,
						lexical: 85,
						grammar: 75,
						pronunciation: 80,
					}),
				],
			});
			await client.execute({
				sql: "INSERT INTO ai_grading_draft (attempt_id, org_id, skill, status, grade_scale) VALUES (?, ?, 'speaking', 'ai_drafted', 'communication_100')",
				args: ["att-comm", "org-1"],
			});

			const commAttempt = await client.execute({
				sql: "SELECT grade_scale FROM quiz_attempt WHERE id = ?",
				args: ["att-comm"],
			});
			expect(commAttempt.rows[0]?.grade_scale).toBe("communication_100");

			const commDraft = await client.execute({
				sql: "SELECT grade_scale FROM ai_grading_draft WHERE attempt_id = ?",
				args: ["att-comm"],
			});
			expect(commDraft.rows[0]?.grade_scale).toBe("communication_100");
		} finally {
			client.close();
		}
	});
});
