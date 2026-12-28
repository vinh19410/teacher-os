import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test } from "vitest";
import { inventoryOf, SCHEMA_INVENTORY } from "./inventory";
import { changedColumns, referencedTable } from "./row-selection";
import { TABLE_RULES, type TableRule } from "./rules";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);

/** Bảng mà quy tắc phải nói rõ từng khóa và từng cột tham chiếu. */
const isDetailed = ({ action }: TableRule) =>
	action.type !== "outside" && action.type !== "empty";

const detailed = Object.entries(TABLE_RULES).filter(([, rule]) =>
	isDetailed(rule),
);

/**
 * Schema khai báo khóa ngoại nhưng migration đã thêm cột mà không kèm khóa. Cơ sở
 * dữ liệu không tự giữ các tham chiếu này, nên công cụ phải tự dò.
 */
const NOT_ENFORCED = ["syllabus.source_template_id"];

const sorted = (values: Iterable<string>) => [...values].sort();

describe("merge rules cover the whole schema", () => {
	test("every table has a rule and no rule names a missing table", () => {
		expect(sorted(Object.keys(TABLE_RULES))).toEqual(
			sorted(SCHEMA_INVENTORY.keys()),
		);
	});

	test("every primary key is the one the tool identifies rows by", () => {
		for (const [table, rule] of Object.entries(TABLE_RULES)) {
			expect(rule.pk, table).toEqual(inventoryOf(table).primaryKey);
		}
	});

	test("every unique key of a table with center data has a rule", () => {
		for (const [table, rule] of detailed) {
			expect(sorted(Object.keys(rule.uniques ?? {})), table).toEqual(
				sorted(inventoryOf(table).uniques.map((key) => key.name)),
			);
		}
	});

	test("every reference of a table with center data has a rule", () => {
		for (const [table, rule] of detailed) {
			const { foreignKeys, softReferences } = inventoryOf(table);
			expect(sorted(Object.keys(rule.references ?? {})), table).toEqual(
				sorted([...Object.keys(foreignKeys), ...softReferences]),
			);
		}
	});
});

describe("merge rules agree with the schema", () => {
	test("a table outside every center has no org_id and no link into one", () => {
		// Bảng của chính công cụ trỏ tới lô gộp, không trỏ tới dữ liệu.
		const own = new Set(["org_merge_ledger", "user_write_lock"]);
		for (const [table, rule] of Object.entries(TABLE_RULES)) {
			if (rule.action.type !== "outside") continue;
			const { hasOrgId, foreignKeys } = inventoryOf(table);
			expect(hasOrgId, table).toBe(false);
			if (own.has(table)) continue;
			for (const parent of Object.values(foreignKeys)) {
				expect(TABLE_RULES[parent]?.action.type, table).toBe("outside");
			}
		}
	});

	test("only tables with their own identity change center", () => {
		for (const [table, rule] of detailed) {
			const { hasOrgId, primaryKey, foreignKeys } = inventoryOf(table);
			if (rule.action.type === "follow") {
				expect(hasOrgId, table).toBe(false);
				const parent = foreignKeys[rule.action.via] ?? "";
				expect(TABLE_RULES[parent]?.action.type, table).toBe("move");
				expect(inventoryOf(parent).primaryKey, table).toEqual(["id"]);
			} else {
				expect(hasOrgId, table).toBe(true);
			}
			if (rule.action.type === "move") {
				expect(primaryKey, table).not.toContain("org_id");
			}
		}
	});

	test("a unique key is called unchanged only when no part of it changes", () => {
		for (const [table, rule] of detailed) {
			const changed = changedColumns(table);
			for (const key of inventoryOf(table).uniques) {
				const affected = key.columns.some((column) => changed.has(column));
				expect(rule.uniques?.[key.name] === "unchanged", key.name).toBe(
					!affected,
				);
			}
		}
	});

	test("every link to a student follows approved duplicate profiles", () => {
		for (const [table, rule] of detailed) {
			for (const [column, parent] of Object.entries(
				inventoryOf(table).foreignKeys,
			)) {
				expect(
					rule.references?.[column]?.type === "student",
					`${table}.${column}`,
				).toBe(parent === "student");
			}
		}
	});

	test("every link into center data is checked, whatever its name", () => {
		for (const [table, rule] of detailed) {
			const { foreignKeys } = inventoryOf(table);
			for (const [column, parent] of Object.entries(foreignKeys)) {
				const reference = rule.references?.[column];
				if (!reference || TABLE_RULES[parent]?.action.type === "outside") {
					continue;
				}
				expect(
					referencedTable(table, column, reference),
					`${table}.${column}`,
				).toBe(parent);
			}
		}
	});
});

describe("the inventory matches the migrated database", () => {
	test("tables, unique indexes and foreign keys are the real ones", async () => {
		const client = createClient({ url: "file::memory:" });
		await migrateTestDb(drizzle(client, { schema }), {
			migrationsFolder: MIGRATIONS_DIR,
		});
		const { rows: tables } = await client.execute(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%migrations%'",
		);
		expect(sorted(tables.map((row) => String(row.name)))).toEqual(
			sorted(SCHEMA_INVENTORY.keys()),
		);
		for (const entry of SCHEMA_INVENTORY.values()) {
			const { rows: indexes } = await client.execute({
				sql: "SELECT name FROM pragma_index_list(?) WHERE \"unique\" = 1 AND origin <> 'pk'",
				args: [entry.name],
			});
			expect(
				sorted(indexes.map((row) => String(row.name))),
				entry.name,
			).toEqual(sorted(entry.uniques.map((key) => key.name)));
			const { rows: keys } = await client.execute({
				sql: 'SELECT "from" AS col, "table" AS target FROM pragma_foreign_key_list(?) WHERE "table" NOT IN (\'organization\', \'user\')',
				args: [entry.name],
			});
			expect(
				sorted(keys.map((row) => `${row.col}:${row.target}`)),
				entry.name,
			).toEqual(
				sorted(
					Object.entries(entry.foreignKeys)
						.filter(([col]) => !NOT_ENFORCED.includes(`${entry.name}.${col}`))
						.map(([col, to]) => `${col}:${to}`),
				),
			);
		}
		client.close();
	});
});
