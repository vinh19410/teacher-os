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

async function applyThrough(client: Client, maxInclusive: string) {
	for (const fileName of migrationFiles()) {
		if (fileName > maxInclusive) break;
		await applyFile(client, fileName);
	}
}

function findMigration(prefix: string): string {
	const file = migrationFiles().find((name) => name.startsWith(prefix));
	if (!file) throw new Error(`migration ${prefix} not found`);
	return file;
}

describe("migration 0107: clear level on communication classes and syllabi", () => {
	test("clears non-empty level for communication class and syllabus while preserving ielts, idempotently", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			await applyThrough(client, findMigration("0106_"));

			for (const orgId of ["org-1", "org-2"]) {
				await client.execute({
					sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
					args: [orgId, `Org ${orgId}`],
				});
			}

			await client.execute({
				sql: "INSERT INTO class (id, org_id, name, level, type, skills) VALUES (?, ?, ?, ?, ?, ?)",
				args: [
					"c-comm-1",
					"org-1",
					"Comm 1",
					"Band 7.0",
					"communication",
					"[]",
				],
			});
			await client.execute({
				sql: "INSERT INTO class (id, org_id, name, level, type, skills) VALUES (?, ?, ?, ?, ?, ?)",
				args: ["c-comm-2", "org-2", "Comm 2", "", "communication", "[]"],
			});
			await client.execute({
				sql: "INSERT INTO class (id, org_id, name, level, type, skills) VALUES (?, ?, ?, ?, ?, ?)",
				args: [
					"c-ielts-1",
					"org-1",
					"IELTS 1",
					"Band 7.0",
					"ielts",
					'["Writing"]',
				],
			});

			await client.execute({
				sql: "INSERT INTO syllabus (id, org_id, name, level, type, skills) VALUES (?, ?, ?, ?, ?, ?)",
				args: [
					"sy-comm-1",
					"org-1",
					"Sy Comm 1",
					"Band 6.5",
					"communication",
					"[]",
				],
			});
			await client.execute({
				sql: "INSERT INTO syllabus (id, org_id, name, level, type, skills) VALUES (?, ?, ?, ?, ?, ?)",
				args: ["sy-comm-2", "org-2", "Sy Comm 2", "", "communication", "[]"],
			});
			await client.execute({
				sql: "INSERT INTO syllabus (id, org_id, name, level, type, skills) VALUES (?, ?, ?, ?, ?, ?)",
				args: [
					"sy-ielts-1",
					"org-1",
					"Sy IELTS 1",
					"Band 7.0",
					"ielts",
					'["Speaking"]',
				],
			});

			const migration0107 = findMigration("0107_");
			await applyFile(client, migration0107);
			// Idempotent re-run
			await applyFile(client, migration0107);

			const classes = await client.execute(
				"SELECT id, type, level FROM class ORDER BY id",
			);
			expect(classes.rows).toEqual([
				{ id: "c-comm-1", type: "communication", level: "" },
				{ id: "c-comm-2", type: "communication", level: "" },
				{ id: "c-ielts-1", type: "ielts", level: "Band 7.0" },
			]);

			const syllabi = await client.execute(
				"SELECT id, type, level FROM syllabus ORDER BY id",
			);
			expect(syllabi.rows).toEqual([
				{ id: "sy-comm-1", type: "communication", level: "" },
				{ id: "sy-comm-2", type: "communication", level: "" },
				{ id: "sy-ielts-1", type: "ielts", level: "Band 7.0" },
			]);
		} finally {
			client.close();
		}
	});
});
