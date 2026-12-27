import * as schema from "@teacher-os/db/schema/index";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { dryRunOrgMerge, uniqueProbes } from "./dry-run";
import { inventoryOf, SCHEMA_INVENTORY } from "./inventory";
import { buildOrgMoveStatements } from "./merge-statements";
import {
	createMergeHarness,
	environment,
	type MergeHarness,
	SOURCE,
	scopeOf,
	seedEveryTable,
	TARGET,
	TEACHER,
} from "./merge-test-fixtures";
import { MOVING_TABLES } from "./row-selection";

const BATCH = "batch-1";
let h: MergeHarness;
beforeEach(async () => {
	h = await createMergeHarness();
	await h.db.insert(schema.orgMergeBatch).values({
		id: BATCH,
		sourceOrgId: SOURCE,
		targetOrgId: TARGET,
		teacherUserId: TEACHER,
	});
	await seedEveryTable(h.db, SOURCE, "a");
	await seedEveryTable(h.db, TARGET, "b");
});
afterEach(() => h.close());

type Snapshot = Record<string, Record<string, unknown>[]>;

async function snapshot(): Promise<Snapshot> {
	const result: Snapshot = {};
	for (const name of SCHEMA_INVENTORY.keys()) {
		const key = inventoryOf(name).primaryKey.join(", ");
		const { rows } = await h.client.execute(
			`SELECT * FROM "${name}" ORDER BY ${key}`,
		);
		result[name] = rows.map((row) => ({ ...row }));
	}
	return result;
}

async function runMove(): Promise<void> {
	const [first, ...rest] = buildOrgMoveStatements(h.db, BATCH, scopeOf()).map(
		({ query }) => query,
	);
	if (first) await h.db.batch([first, ...rest]);
}

describe("moving rows to the center", () => {
	test("changes org_id and not one other value, and records every change", async () => {
		const before = await snapshot();
		await runMove();
		const after = await snapshot();
		const ledger = after.org_merge_ledger ?? [];

		const expected: Snapshot = { ...before, org_merge_ledger: ledger };
		for (const table of MOVING_TABLES) {
			expected[table] = (before[table] ?? []).map((row) =>
				row.org_id === SOURCE ? { ...row, org_id: TARGET } : row,
			);
		}
		expect(after).toEqual(expected);
		expect(ledger.map((row) => row.table_name).sort()).toEqual(
			[...MOVING_TABLES].sort(),
		);
		for (const row of ledger) {
			expect(row).toMatchObject({
				batch_id: BATCH,
				field: "org_id",
				action: "update",
				old_value: SOURCE,
				new_value: TARGET,
			});
		}
	});

	test("running it again changes nothing", async () => {
		await runMove();
		const once = await snapshot();
		await runMove();
		expect(await snapshot()).toEqual(once);
	});

	test("one refused row undoes the whole batch", async () => {
		await h.client.execute(
			"CREATE TRIGGER refuse BEFORE UPDATE ON vocab_suggestion BEGIN SELECT RAISE(ABORT, 'refused'); END",
		);
		const before = await snapshot();
		await expect(runMove()).rejects.toThrow();
		expect(await snapshot()).toEqual(before);
	});
});

/** Khóa có `org_id`: hai trung tâm được phép trùng, một trung tâm thì không. */
const PER_CENTER_KEYS = uniqueProbes().filter(
	({ table, key }) => key.columns.includes("org_id") && table !== "membership",
);

describe("the dry run foresees what the database would refuse", () => {
	test.each(PER_CENTER_KEYS.map((probe) => [probe.key.name, probe] as const))(
		"%s",
		async (name, { table, key }) => {
			if (name === "quiz_attempt_practice_in_progress_uq") {
				await h.client.execute(
					"UPDATE quiz_attempt SET mode = 'practice', status = 'in_progress'",
				);
			}
			if (table === "message_template") {
				// Mẫu mặc định chưa sửa ở lại nên không thể trùng.
				await h.client.execute(
					"UPDATE message_template SET updated_at = created_at + 1",
				);
			}
			const columns = [...new Set(key.columns)].filter((c) => c !== "org_id");
			for (const column of columns) {
				if (Object.hasOwn(inventoryOf(table).foreignKeys, column)) continue;
				await h.client.execute(
					`UPDATE "${table}" SET "${column}" = coalesce(nullif("${column}", ''), 'same') WHERE org_id = '${TARGET}'`,
				);
			}
			const copies = columns.map(
				(c) =>
					`"${c}" = (SELECT "${c}" FROM "${table}" WHERE org_id = '${TARGET}')`,
			);
			await h.client.execute(
				`UPDATE "${table}" SET ${copies.join(", ")} WHERE org_id = '${SOURCE}'`,
			);

			const report = await dryRunOrgMerge(h.db, scopeOf(), environment);
			expect(report.collisions.map((c) => [c.index, c.rows])).toEqual([
				[name, 1],
			]);
			await expect(runMove()).rejects.toMatchObject({
				cause: {
					message: expect.stringMatching(/UNIQUE constraint failed/),
				},
			});
		},
	);

	test("no collision is reported when the move goes through", async () => {
		const report = await dryRunOrgMerge(h.db, scopeOf(), environment);
		expect(report.collisions).toEqual([]);
		await runMove();
	});
});
