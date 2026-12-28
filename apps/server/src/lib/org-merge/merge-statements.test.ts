import { buildFeedbackRuleUniquenessKey } from "@teacher-os/api/feedback-contracts";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { classRuleKeySql, RESOLVED_KEYS } from "./apply-changes";
import { readBankHandover } from "./bank-accounts";
import { dryRunOrgMerge, uniqueProbes } from "./dry-run";
import { inventoryOf } from "./inventory";
import { readMergeBatch, runMergeStatements } from "./merge-batch";
import { startMerge } from "./merge-control";
import { planOrgMerge } from "./merge-run";
import { buildApplyStatements } from "./merge-statements";
import {
	applyMerge,
	compare,
	createMergeHarness,
	environment,
	type MergeHarness,
	merge,
	SOURCE,
	scopeOf,
	seedEveryTable,
	snapshot,
	succeeded,
	TARGET,
	TEACHER,
} from "./merge-test-fixtures";
import { MOVING_TABLES } from "./row-selection";
import { lockForRun } from "./write-lock-steps";

let h: MergeHarness;
beforeEach(async () => {
	h = await createMergeHarness();
	await seedEveryTable(h.db, SOURCE, "a");
	await seedEveryTable(h.db, TARGET, "b");
});
afterEach(() => h.close());

const run = (statement: string) => h.client.execute(statement);
const plan = () =>
	planOrgMerge(
		h.db,
		{ scope: scopeOf(), adminUserId: "center-owner" },
		environment,
	);

const start = (batchId: string) =>
	startMerge(h.db, { batchId, adminUserId: "center-owner" }, environment);

describe("one batch moves everything", () => {
	test("changes exactly the listed cells and adds exactly the listed rows", async () => {
		const { batchId } = succeeded(await plan());
		const before = await snapshot(h);
		succeeded(await start(batchId));
		const { changed, added, removed } = compare(before, await snapshot(h));

		expect(removed).toEqual({});
		expect(added).toEqual({
			class_teacher_assignment: [`merge:${batchId}:class:a`],
			prompt_owner: [
				"material|material:a",
				"prompt|assignment_prompt:a",
				"study_pack|study_pack:a",
				"test|assignment_test:a",
			],
		});
		const moved = changed.filter(({ cell }) => cell.endsWith(".org_id"));
		expect(moved.map(({ cell }) => cell).sort()).toEqual(
			[...MOVING_TABLES, "membership"].map((table) => `${table}.org_id`).sort(),
		);
		expect(moved.every((c) => c.from === SOURCE && c.to === TARGET)).toBe(true);
		expect(
			changed
				.filter(({ cell }) => !cell.endsWith(".org_id"))
				.map(({ cell, id, from, to }) => [cell, id, from, to])
				.sort(),
		).toEqual(
			[
				[
					"membership.role",
					`member-${TEACHER}-${SOURCE}`,
					"teacher",
					"class_teacher",
				],
				[
					"org_bank_link.past_bank_account_xids",
					TARGET,
					"[]",
					'["1111111111"]',
				],
				["org_bank_link.status", SOURCE, "linked", "none"],
				["org_bank_link.account_number", SOURCE, "1111111111", ""],
			].sort(),
		);
	});

	test("every changed cell and added row is in the ledger with its old value", async () => {
		const { batchId } = succeeded(await plan());
		const before = await snapshot(h);
		succeeded(await start(batchId));
		const after = await snapshot(h);
		const { changed, added } = compare(before, after);
		const ledger = after.org_merge_ledger ?? [];
		const text = (value: unknown) => (value === null ? null : String(value));
		expect(ledger.filter((row) => row.action === "insert").length).toBe(
			Object.values(added).reduce((n, ids) => n + ids.length, 0),
		);
		expect(
			ledger
				.filter((row) => row.action === "update")
				// Ghi chú để đối chiếu về sau, không phải ô bị đổi.
				.filter((row) => !String(row.field).startsWith("check:"))
				.map((row) => [
					`${row.table_name}.${row.field}`,
					row.old_value,
					row.new_value,
				])
				.sort(),
		).toEqual(
			changed.map(({ cell, from, to }) => [cell, text(from), text(to)]).sort(),
		);
		expect(ledger.every((row) => row.batch_id === batchId)).toBe(true);
	});

	test("running it again changes nothing", async () => {
		const batchId = await applyMerge(h);
		const once = await snapshot(h);
		succeeded(await start(batchId));
		expect(await snapshot(h)).toEqual(once);
	});

	test("one refused row undoes the whole batch", async () => {
		const { batchId } = succeeded(await plan());
		await run(
			"CREATE TRIGGER refuse BEFORE UPDATE ON vocab_suggestion BEGIN SELECT RAISE(ABORT, 'refused'); END",
		);
		const before = await snapshot(h);
		await expect(
			start(batchId).then((result) => {
				if (!result.ok) throw new Error(result.reason);
			}),
		).rejects.toThrow();
		expect(await snapshot(h)).toEqual(before);
	});

	test.each([
		[
			"a student opens an attempt",
			`UPDATE quiz_attempt SET status = 'in_progress', submitted_at = NULL, started_at = ${environment.now.getTime()} WHERE org_id = '${SOURCE}'`,
		],
		[
			"the center changes its bank account",
			`UPDATE org_bank_link SET account_number = '777' WHERE org_id = '${TARGET}'`,
		],
		["the lock is gone", "DELETE FROM user_write_lock"],
	])(
		"%s between the check and the batch: nothing is written",
		async (_, change) => {
			const { batchId } = succeeded(await plan());
			const batch = await readMergeBatch(h.db, batchId);
			if (!batch) throw new Error("batch is missing");
			await lockForRun(h.db, batch, "center-owner", environment.now);
			const bank = await readBankHandover(h.db, batch.scope);
			await run(change);
			const before = await snapshot(h);
			const statements = buildApplyStatements(h.db, {
				...batch,
				batchId,
				now: environment.now,
				bank,
			});
			expect(await runMergeStatements(h.db, statements)).toBe("refused");
			expect(await snapshot(h)).toEqual(before);
		},
	);
});

/** Khóa có `org_id`: hai trung tâm được phép trùng, một trung tâm thì không. */
const PER_CENTER_KEYS = uniqueProbes().filter(
	({ table, key }) => key.columns.includes("org_id") && table !== "membership",
);

describe("keys that exist in both places", () => {
	test("every key that is not a reason to refuse has a way to give way", () => {
		expect(
			uniqueProbes()
				.filter(({ resolution }) => resolution !== "block")
				.map(({ key }) => key.name)
				.sort(),
		).toEqual([...RESOLVED_KEYS].sort());
	});

	test.each(PER_CENTER_KEYS.map((probe) => [probe.key.name, probe] as const))(
		"%s",
		async (name, { table, key, resolution }) => {
			if (name === "quiz_attempt_practice_in_progress_uq") {
				await run(
					"UPDATE quiz_attempt SET mode = 'practice', status = 'in_progress'",
				);
			}
			if (table === "message_template") {
				// Mẫu mặc định chưa sửa ở lại nên không thể trùng.
				await run("UPDATE message_template SET updated_at = created_at + 1");
			}
			const columns = [...new Set(key.columns)].filter((c) => c !== "org_id");
			for (const column of columns) {
				if (Object.hasOwn(inventoryOf(table).foreignKeys, column)) continue;
				await run(
					`UPDATE "${table}" SET "${column}" = coalesce(nullif("${column}", ''), 'same') WHERE org_id = '${TARGET}'`,
				);
			}
			const copies = columns.map(
				(c) =>
					`"${c}" = (SELECT "${c}" FROM "${table}" WHERE org_id = '${TARGET}')`,
			);
			await run(
				`UPDATE "${table}" SET ${copies.join(", ")} WHERE org_id = '${SOURCE}'`,
			);

			const report = await dryRunOrgMerge(h.db, scopeOf(), environment);
			expect(report.collisions.map((c) => [c.index, c.rows])).toEqual([
				[name, 1],
			]);
			// Trùng khóa này trước khi gộp nghĩa là hai khóa học đã chung một nhóm; công
			// cụ chỉ tự giải quyết nó cho dòng ghi muộn.
			if (resolution === "block" || name === "course_org_category_name_uq") {
				expect(await plan()).toMatchObject({ ok: false, reason: "blocked" });
				return;
			}
			const before = await snapshot(h);
			await merge(h);
			// Bản đã có ở trung tâm không bị sửa; chỉ bản chuyển sang nhường chỗ.
			const { changed, removed } = compare(before, await snapshot(h));
			expect(removed).toEqual({});
			const touched = changed.filter(
				(c) => c.cell.startsWith(`${table}.`) && !c.cell.endsWith(".org_id"),
			);
			expect(new Set(touched.map(({ id }) => id))).toEqual(
				new Set([`${table}:a`]),
			);
		},
	);

	test.each([
		["course_end", null],
		["session_milestone", 3],
	] as const)(
		"the survey rule key built in SQL matches the one the app builds: %s",
		async (triggerType, milestone) => {
			const [row] = await h.db
				.select({
					key: sql<string>`${classRuleKeySql(sql`r`, sql`'o'`, sql`'c'`)}`,
				})
				.from(
					sql`(SELECT 'f' AS form_id, ${triggerType} AS trigger_type, cast(${milestone} as integer) AS milestone_session_number) r`,
				);
			expect(row?.key).toBe(
				buildFeedbackRuleUniquenessKey({
					formId: "f",
					scope: "class",
					orgId: "o",
					classId: "c",
					classType: null,
					triggerType,
					milestoneSessionNumber: milestone,
				}),
			);
		},
	);
});
