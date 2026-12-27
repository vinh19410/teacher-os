import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { inventoryOf } from "./inventory";
import { finishStep } from "./merge-control";
import { SETTLE_MS } from "./merge-run";
import { seedLiveClass } from "./merge-scenario-fixtures";
import { readMergeStates } from "./merge-state";
import {
	applyMerge,
	compare,
	createMergeHarness,
	environment,
	type MergeHarness,
	makeOld,
	merge,
	openCenter,
	SEEDED_TABLES,
	SOURCE,
	scopeOf,
	seedEveryTable,
	seedTables,
	snapshot,
	TARGET,
	takeBack,
	undo,
} from "./merge-test-fixtures";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 });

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
const PAIR = [{ sourceStudentId: "student:a", targetStudentId: "student:b" }];

/** Kết thúc bằng đúng bước mà màn hình cho phép. */
async function settle(batchId: string): Promise<void> {
	h.clock.now += SETTLE_MS;
	const now = () => new Date(h.clock.now);
	const [state] = await readMergeStates(h.db, now(), batchId);
	expect(state?.actions).toContain("finish");
	const finished = await finishStep(h.db, batchId, now());
	expect(finished).toEqual({ ok: true });
	const [after] = await readMergeStates(h.db, now(), batchId);
	expect(after).toMatchObject({ teacherLocked: false });
}

/**
 * Một dòng ghi muộn ở mọi bảng, trỏ tới dữ liệu của lớp đã chuyển. Trả về các bảng
 * có dòng, vì vài khóa của bảng chỉ cho đúng một dòng mỗi lớp hoặc mỗi học viên.
 */
async function writeLate(
	orgId: string,
	student: string,
	/** Giáo trình là bản riêng của từng lớp nên luôn cùng nơi với lớp. */
	syllabus: string,
): Promise<string[]> {
	const written: string[] = [];
	for (const table of SEEDED_TABLES) {
		try {
			await seedTables(h.db, orgId, "late", [table], (_, column) => {
				if (column === "syllabus_id" && table === "class") return syllabus;
				return column.endsWith("student_id") ? student : "a";
			});
			written.push(table);
		} catch {
			// Dòng thứ hai của cùng một khóa: cơ sở dữ liệu không để nó tồn tại.
		}
	}
	return written;
}

/** Dòng y hệt ở nơi dữ liệu đã tới, nên mọi khóa có mã trung tâm đều trùng. */
async function writeTwins(
	tables: readonly string[],
	orgId: string,
	student: string,
): Promise<string[]> {
	const written: string[] = [];
	for (const table of tables) {
		const { columns, primaryKey } = inventoryOf(table);
		if (!columns.includes("org_id") || primaryKey.join() !== "id") continue;
		const values = columns.map((column) => {
			if (column === "id") return "id || ':twin'";
			if (column === "org_id") return `'${orgId}'`;
			return column === "student_id" ? `'student:${student}'` : `"${column}"`;
		});
		try {
			await run(
				`INSERT INTO "${table}" SELECT ${values.join(", ")} FROM "${table}" WHERE id = '${table}:late'`,
			);
			written.push(table);
		} catch {
			// Khóa không chứa mã trung tâm: hai dòng này không thể cùng tồn tại.
		}
	}
	return written;
}

/** Nơi của từng dòng ghi muộn, ở những bảng có mã trung tâm. */
async function placesOf(tables: readonly string[]) {
	const state = await snapshot(h);
	return tables.flatMap((table) => {
		const { columns, primaryKey } = inventoryOf(table);
		if (!columns.includes("org_id") || primaryKey.join() !== "id") return [];
		const row = state[table]?.find(({ id }) => id === `${table}:late`);
		return [[table, row?.org_id]];
	});
}
const allAt = (places: unknown[][], orgId: string) =>
	places.map(([table]) => [table, orgId]);

describe.each([
	["separate students", scopeOf(), "a"],
	["a student who has a profile in both places", scopeOf(PAIR), "b"],
] as const)("late rows of every table: %s", (_, scope, kept) => {
	test("after the merge, also when the center already has the same key", async () => {
		const batchId = await applyMerge(h, scope);
		const late = await writeLate(SOURCE, "a", "a");
		const twins = await writeTwins(late, TARGET, kept);
		expect(late.length).toBeGreaterThan(40);
		expect(twins.length).toBeGreaterThan(20);
		const before = await snapshot(h);
		await settle(batchId);
		const { removed } = compare(before, await snapshot(h));
		expect(removed).toEqual({});
		const arrived = await placesOf(late);
		expect(arrived).toEqual(allAt(arrived, TARGET));

		await makeOld(h);
		await undo(h, batchId);
		const returned = await placesOf(late);
		expect(returned).toEqual(allAt(returned, SOURCE));
	});

	test("when the merge is taken back before it was checked", async () => {
		const batchId = await applyMerge(h, scope);
		const late = await writeLate(SOURCE, "a", "a");
		await writeTwins(late, TARGET, kept);
		const before = await snapshot(h);
		await makeOld(h);
		await undo(h, batchId);
		expect(compare(before, await snapshot(h)).removed.student).toBeUndefined();
		const places = await placesOf(late);
		expect(places).toEqual(allAt(places, SOURCE));
	});

	test("after the take-back, also when home already has the same key", async () => {
		const batchId = await merge(h, scope);
		h.clock.now += 60_000;
		await takeBack(h, batchId);
		const late = await writeLate(TARGET, kept, "b");
		const twins = await writeTwins(late, SOURCE, "a");
		expect(late.length).toBeGreaterThan(40);
		expect(twins.length).toBeGreaterThan(20);
		const before = await snapshot(h);
		await settle(batchId);
		expect(compare(before, await snapshot(h)).removed).toEqual({});
	});
});

test("a bank link that the teacher saved just too late moves too, and comes back", async () => {
	const linkOf = async (orgId: string) =>
		(await snapshot(h)).org_bank_link?.find((row) => row.org_id === orgId);
	const batchId = await applyMerge(h);
	await run(
		`UPDATE org_bank_link SET status = 'linked', account_number = '5555555555', past_bank_account_xids = '["1111111111"]' WHERE org_id = '${SOURCE}'`,
	);
	await settle(batchId);
	expect(await linkOf(SOURCE)).toMatchObject({
		status: "none",
		account_number: "",
		past_bank_account_xids: "[]",
	});
	expect(
		JSON.parse(String((await linkOf(TARGET))?.past_bank_account_xids)).sort(),
	).toEqual(["1111111111", "5555555555"]);
	await undo(h, batchId);
	expect(await linkOf(SOURCE)).toMatchObject({
		status: "linked",
		account_number: "5555555555",
		past_bank_account_xids: '["1111111111"]',
	});
	expect((await linkOf(TARGET))?.past_bank_account_xids).toBe("[]");
});

test("a late row that cannot follow is named, and removing the link ends the wait", async () => {
	const batchId = await merge(h);
	await takeBack(h, batchId);
	await run("UPDATE class SET syllabus_id = 'syllabus:a' WHERE id = 'class:b'");
	h.clock.now += SETTLE_MS;
	const now = new Date(h.clock.now);
	const before = await snapshot(h);
	expect(await finishStep(h.db, batchId, now)).toEqual({
		ok: false,
		reason: "sweep-refused",
		late: [{ table: "class.syllabus_id", rows: 1, ids: [] }],
	});
	// Chỉ bước hỏng được ghi lại; dữ liệu và sổ không đổi.
	expect(await snapshot(h)).toEqual({
		...before,
		org_merge_batch: (before.org_merge_batch ?? []).map((row) => ({
			...row,
			last_failure_json: expect.stringContaining("LATE_ROWS_REFUSED"),
		})),
	});
	await run("UPDATE class SET syllabus_id = NULL WHERE id = 'class:b'");
	expect(await finishStep(h.db, batchId, now)).toEqual({ ok: true });
});

describe("returning late rows takes several steps", () => {
	const NOTES_COPIES =
		/insert into "org_merge_ledger".*'clone:home', 'insert'/s;
	const WRITES_ROWS = /insert into "org_merge_ledger".*'undo:student_id'/s;

	/** Học viên của trung tâm nộp bài cho lớp vừa về, nên hồ sơ của họ phải được sao. */
	async function takenBackWithLateRows() {
		const batchId = await merge(h);
		h.clock.now += 60_000;
		await takeBack(h, batchId);
		const late = await writeLate(TARGET, "b", "b");
		h.clock.now += SETTLE_MS;
		return { batchId, late, finish: () => finishNow(batchId) };
	}
	const finishNow = (batchId: string) =>
		finishStep(h.db, batchId, new Date(h.clock.now));
	/** Dòng nộp muộn đã về, dưới đúng một hồ sơ sao của học viên đó. */
	async function expectReturnedOnce(late: string[]) {
		expect(late).toContain("quiz_attempt");
		const { student = [], quiz_attempt = [] } = await snapshot(h);
		const copies = student.filter(({ id }) =>
			/^(history-student:)?[0-9a-f]{32}$/.test(String(id)),
		);
		expect(copies).toMatchObject([{ org_id: SOURCE }]);
		expect(
			quiz_attempt.find(({ id }) => id === "quiz_attempt:late"),
		).toMatchObject({ org_id: SOURCE, student_id: copies[0]?.id });
	}

	test.each([
		["before it copies profiles", NOTES_COPIES],
		["before it moves rows", WRITES_ROWS],
	])("a run that dies %s is done again by the next one", async (_, pattern) => {
		const { late, finish } = await takenBackWithLateRows();
		h.interruptBefore(pattern, async () => {
			throw new Error("D1_ERROR: Network connection lost");
		});
		await expect(finish()).rejects.toThrow();
		expect(h.isInterruptionPending()).toBe(false);
		expect(await finish()).toEqual({ ok: true });
		await expectReturnedOnce(late);
	});

	test.each([
		["before it copies profiles", NOTES_COPIES],
		["before it moves rows", WRITES_ROWS],
	])("a second run %s takes over from the first", async (_, pattern) => {
		const { late, finish } = await takenBackWithLateRows();
		h.interruptBefore(pattern, async () => {
			expect(await finish()).toEqual({ ok: true });
		});
		// Lượt đầu bị thay giữa chừng, nhưng việc đã xong nên trả lời là đã xong.
		expect(await finish()).toEqual({ ok: true });
		await expectReturnedOnce(late);
	});
});
