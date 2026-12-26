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

describe("migration 0127: add remember_me to session", () => {
	test("defaults legacy sessions to false (0) and persists true (1) for remembered sessions", async () => {
		const client = createClient({ url: ":memory:" });
		try {
			await applyBefore(client, "0127_");

			await client.execute({
				sql: "INSERT INTO user (id, name, email) VALUES (?, ?, ?)",
				args: ["u-legacy", "Legacy User", "legacy@example.com"],
			});
			await client.execute({
				sql: "INSERT INTO session (id, expires_at, token, updated_at, user_id) VALUES (?, ?, ?, ?, ?)",
				args: [
					"s-legacy",
					Date.now() + 30 * 86_400_000,
					"tok-legacy",
					Date.now(),
					"u-legacy",
				],
			});

			await applyFile(client, findMigration("0127_"));

			const legacyRows = await client.execute({
				sql: "SELECT remember_me FROM session WHERE id = ?",
				args: ["s-legacy"],
			});
			expect(Number(legacyRows.rows[0]?.remember_me)).toBe(0);

			await client.execute({
				sql: "INSERT INTO session (id, expires_at, token, updated_at, remember_me, user_id) VALUES (?, ?, ?, ?, ?, ?)",
				args: [
					"s-remembered",
					Date.now() + 400 * 86_400_000,
					"tok-remembered",
					Date.now(),
					1,
					"u-legacy",
				],
			});

			const rememberedRows = await client.execute({
				sql: "SELECT remember_me FROM session WHERE id = ?",
				args: ["s-remembered"],
			});
			expect(Number(rememberedRows.rows[0]?.remember_me)).toBe(1);
		} finally {
			client.close();
		}
	});
});
