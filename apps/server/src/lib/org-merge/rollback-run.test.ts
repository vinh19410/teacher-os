import * as schema from "@teacher-os/db/schema/index";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MAX_TAKE_BACK_LOAD } from "./blockers";
import { uniqueProbes } from "./dry-run";
import { inventoryOf } from "./inventory";
import { readMergeBatch } from "./merge-batch";
import { startMerge } from "./merge-control";
import { planOrgMerge } from "./merge-run";
import { seedLiveClass } from "./merge-scenario-fixtures";
import {
	ACTIVITY_TABLES,
	compare,
	createMergeHarness,
	type Differences,
	environment,
	type MergeHarness,
	makeOld,
	merge,
	openCenter,
	SOURCE,
	scopeOf,
	seedActivity,
	seedEveryTable,
	snapshot,
	succeeded,
	TARGET,
	undo,
} from "./merge-test-fixtures";
import { checkRollback } from "./rollback-run";
import { ruleOf } from "./rules";

let h: MergeHarness;
beforeEach(async () => {
	h = await createMergeHarness();
	h.clock.now = environment.now.getTime();
	await openCenter(h);
	await seedEveryTable(h.db, SOURCE, "a");
	await seedEveryTable(h.db, TARGET, "b");
	await seedLiveClass(h);
	await makeOld(h);
});
afterEach(() => h.close());

const run = (statement: string) => h.client.execute(statement);
// Mỗi test dựng cả cơ sở dữ liệu rồi gộp và tách.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const NOTHING = { changed: [], added: {}, removed: {} };

test("the largest take-back stays under ten seconds in the slowest measured case", () => {
	const MEASURED = { load: 43_348, milliseconds: 11_700 };
	expect(
		(MAX_TAKE_BACK_LOAD / MEASURED.load) * MEASURED.milliseconds,
	).toBeLessThan(10_000);
});

describe("undone right away", () => {
	test("every row and every cell is back", async () => {
		const before = await snapshot(h);
		const batchId = await merge(h);
		expect(compare(before, await snapshot(h))).not.toEqual(NOTHING);
		await undo(h, batchId);
		expect(compare(before, await snapshot(h))).toEqual(NOTHING);
		expect(await readMergeBatch(h.db, batchId)).toMatchObject({
			status: "rolled_back",
			locked: false,
		});
	});

	test("the load is measured again, because both sides grow after the merge", async () => {
		const { batchId, report: planned } = succeeded(
			await planOrgMerge(
				h.db,
				{ scope: scopeOf(), adminUserId: "center-owner" },
				environment,
			),
		);
		succeeded(
			await startMerge(
				h.db,
				{ batchId, adminUserId: "center-owner" },
				environment,
			),
		);
		const check = async () =>
			succeeded(await checkRollback(h.db, batchId, new Date(h.clock.now)))
				.report;
		const first = await check();
		expect(first.maxTakeBackLoad).toBe(MAX_TAKE_BACK_LOAD);
		// Phép gộp đổi vài dòng thành dòng khác, nên hai lần đo chỉ gần bằng nhau.
		expect(
			Math.abs(first.takeBackLoad - planned.cost.takeBackLoad),
		).toBeLessThanOrEqual(planned.cost.takeBackLoad * 0.05);
		const add = (id: string, orgId: string) => ({
			id,
			orgId,
			text: "Mới",
			time: "",
		});
		await h.db
			.insert(schema.notif)
			.values(Array.from({ length: 16 }, (_, i) => add(`more-${i}`, TARGET)));
		expect((await check()).takeBackLoad - first.takeBackLoad).toBe(2);
	});

	test("the balance is back; only the four log entries remain", async () => {
		await h.db
			.insert(schema.creditWallet)
			.values({ orgId: SOURCE, balance: 40, planKind: "monthly" });
		await run(
			`UPDATE credit_wallet SET balance = 5 WHERE org_id = '${TARGET}'`,
		);
		const before = await snapshot(h);
		await undo(h, await merge(h));
		const { changed, added, removed } = compare(before, await snapshot(h));
		expect([changed, removed]).toEqual([[], {}]);
		expect(Object.keys(added)).toEqual(["credit_usage_log"]);
		expect(added.credit_usage_log).toHaveLength(4);
	});

	const keys = uniqueProbes().filter(
		({ table, key, resolution }) =>
			resolution !== "block" &&
			key.columns.includes("org_id") &&
			table !== "membership",
	);
	test.each(keys.map((probe) => [probe.key.name, probe] as const))(
		"a value that gave way is back: %s",
		async (_, { table, key }) => {
			await run("UPDATE message_template SET updated_at = created_at + 1");
			const where = (tag: string) => `id = '${table}:${tag}'`;
			for (const column of new Set(key.columns)) {
				if (column === "org_id") continue;
				if (Object.hasOwn(inventoryOf(table).foreignKeys, column)) continue;
				await run(
					`UPDATE "${table}" SET "${column}" = coalesce(nullif("${column}", ''), 'same') WHERE ${where("b")}`,
				);
				await run(
					`UPDATE "${table}" SET "${column}" = (SELECT "${column}" FROM "${table}" WHERE ${where("b")}) WHERE ${where("a")}`,
				);
			}
			const before = await snapshot(h);
			await undo(h, await merge(h));
			expect(compare(before, await snapshot(h))).toEqual(NOTHING);
		},
	);

	test.each([
		["course:a", "course_category:b"],
		["course:b", "course_category:a"],
	])(
		"a link that crossed before the merge stops it, so nothing changes: %s",
		async (course, category) => {
			await run(
				`UPDATE course SET category_id = '${category}' WHERE id = '${course}'`,
			);
			const before = await snapshot(h);
			const result = await planOrgMerge(
				h.db,
				{ scope: scopeOf(), adminUserId: "admin" },
				environment,
			);
			expect(result).toMatchObject({
				ok: false,
				report: { blockers: [{ code: "LINKED_WITH_CENTER", count: 1 }] },
			});
			expect(compare(before, await snapshot(h))).toEqual(NOTHING);
		},
	);
});

/** Cột của bản sao có quyền khác bản gốc. */
const MAY_DIFFER: ReadonlySet<string> = new Set([
	"id",
	"org_id",
	"library_ref",
	"folder_id",
	"class_id",
	"group_id",
	"source_deck_id",
	"source_pack_id",
]);

describe("undone after both sides kept working", () => {
	const idsOf = (rows: Differences["added"], pattern: RegExp) =>
		Object.fromEntries(
			Object.entries(rows).flatMap(([table, ids]) => {
				const found = ids.filter((id) => pattern.test(id));
				return found.length > 0 ? [[table, found]] : [];
			}),
		);

	test("new work follows its class, and content used by the other side is copied", async () => {
		const before = await snapshot(h);
		const batchId = await merge(h);
		// Lớp của giáo viên dùng nội dung của trung tâm, và ngược lại.
		await seedActivity(h.db, TARGET, "home", { people: "a", content: "b" });
		await seedActivity(h.db, TARGET, "center", { people: "b", content: "a" });
		await undo(h, batchId);
		const after = await snapshot(h);
		const { changed, added, removed } = compare(before, after);

		expect(removed).toEqual({});
		// Dữ liệu có từ trước không khác đi một ô nào.
		expect(changed).toEqual([]);
		const homeOf = (table: string, tag: string) =>
			after[table]?.find((row) =>
				Object.values(row).some((value) => value === `${table}:${tag}`),
			)?.org_id;
		for (const table of ACTIVITY_TABLES) {
			if (!inventoryOf(table).hasOrgId) continue;
			if (!inventoryOf(table).columns.includes("id")) continue;
			expect([table, homeOf(table, "home"), homeOf(table, "center")]).toEqual([
				table,
				SOURCE,
				TARGET,
			]);
		}

		// Mỗi loại nội dung dùng chéo có đúng một bản sao mỗi chiều.
		const copies = idsOf(added, /^[0-9a-f]{32}$/);
		expect(
			Object.fromEntries(
				Object.entries(copies).map(([table, ids]) => [table, ids.length]),
			),
		).toEqual({
			assignment_prompt: 2,
			assignment_test: 2,
			assignment_test_part: 2,
			feedback_form: 2,
			feedback_question: 2,
			material: 2,
			organization_holiday: 2,
			study_pack: 2,
			study_pack_item: 2,
			vocab_deck: 2,
			vocab_word: 2,
		});
		for (const [table, ids] of Object.entries(copies)) {
			for (const id of ids) {
				const copy = after[table]?.find((row) => row.id === id) ?? {};
				const originals = ["a", "b"].map(
					(tag) =>
						after[table]?.find((row) => row.id === `${table}:${tag}`) ?? {},
				);
				const plain = (row: Record<string, unknown>) =>
					Object.fromEntries(
						Object.entries(row).filter(
							([column]) =>
								!MAY_DIFFER.has(column) &&
								!Object.hasOwn(ruleOf(table).references ?? {}, column),
						),
					);
				expect(originals.map(plain)).toContainEqual(plain(copy));
			}
		}
		// Nội dung riêng mà trung tâm còn dùng vẫn là nội dung riêng ở đó.
		expect(
			after.prompt_owner?.map(({ kind, org_id, shared_at }) => [
				kind,
				org_id,
				shared_at,
			]),
		).toEqual([
			["material", TARGET, null],
			["prompt", TARGET, null],
			["study_pack", TARGET, null],
			["test", TARGET, null],
		]);
	});
});
