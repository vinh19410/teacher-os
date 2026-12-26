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

async function applyBefore(client: Client, exclusivePrefix: string) {
	for (const fileName of migrationFiles()) {
		if (fileName >= exclusivePrefix) break;
		await applyFile(client, fileName);
	}
}

function findMigration(prefix: string): string {
	const file = migrationFiles().find((name) => name.startsWith(prefix));
	if (!file) throw new Error(`migration ${prefix} not found`);
	return file;
}

describe("migration 0128: add draft columns to placement_test_submission", () => {
	test("defaults legacy submissions to draft_version = 0 and null draft columns, and persists draft updates", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			await applyBefore(client, "0128_");

			await client.execute({
				sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
				args: ["org-1", "Cô Mỹ"],
			});
			await client.execute({
				sql: `INSERT INTO placement_test_submission (
					id, org_id, test_version, snapshot_json, answers_json,
					objective_breakdown_json
				) VALUES (?, ?, ?, ?, ?, ?)`,
				args: ["sub-legacy", "org-1", 1, "{}", "{}", "{}"],
			});

			await applyFile(client, findMigration("0128_"));

			const legacyRows = await client.execute({
				sql: "SELECT draft_json, draft_version, draft_updated_at, draft_updated_by FROM placement_test_submission WHERE id = ?",
				args: ["sub-legacy"],
			});
			expect(legacyRows.rows[0]?.draft_json).toBeNull();
			expect(Number(legacyRows.rows[0]?.draft_version)).toBe(0);
			expect(legacyRows.rows[0]?.draft_updated_at).toBeNull();
			expect(legacyRows.rows[0]?.draft_updated_by).toBeNull();

			const nowMs = Date.now();
			await client.execute({
				sql: "UPDATE placement_test_submission SET draft_json = ?, draft_version = draft_version + 1, draft_updated_at = ?, draft_updated_by = ? WHERE id = ?",
				args: [
					JSON.stringify({ teacherFeedback: "Đang chấm dở" }),
					nowMs,
					"u-teacher-1",
					"sub-legacy",
				],
			});

			const updatedRows = await client.execute({
				sql: "SELECT draft_json, draft_version, draft_updated_at, draft_updated_by FROM placement_test_submission WHERE id = ?",
				args: ["sub-legacy"],
			});
			expect(updatedRows.rows[0]?.draft_json).toBe(
				JSON.stringify({ teacherFeedback: "Đang chấm dở" }),
			);
			expect(Number(updatedRows.rows[0]?.draft_version)).toBe(1);
			expect(Number(updatedRows.rows[0]?.draft_updated_at)).toBe(nowMs);
			expect(updatedRows.rows[0]?.draft_updated_by).toBe("u-teacher-1");
		} finally {
			client.close();
		}
	});
});
