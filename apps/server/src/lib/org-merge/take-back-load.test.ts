import * as schema from "@teacher-os/db/schema/index";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import { expect, it, vi } from "vitest";
import { inventoryOf } from "./inventory";
import { readMergeBatch } from "./merge-batch";
import { startMerge } from "./merge-control";
import { finishOrgMerge, planOrgMerge, SETTLE_MS } from "./merge-run";
import {
	applyMerge,
	compare,
	createMergeHarness,
	environmentAt,
	insertRows,
	type MergeHarness,
	makeOld,
	openCenter,
	type Snapshot,
	SOURCE,
	scopeOf,
	seedEveryTable,
	snapshot,
	succeeded,
	TARGET,
	takeBack,
} from "./merge-test-fixtures";
import { readScalars } from "./read-scalars";
import { checkRollback } from "./rollback-run";
import { ruleOf, TABLE_RULES } from "./rules";
import { HOME_RULES } from "./split-rules";
import { type SplitContext, STAYS_AT_CENTER } from "./split-sides";
import { takeBackLoadQueries } from "./take-back-load";
import {
	seedForGrowth,
	workAtCenter,
	writeLateAtSource,
} from "./work-growth-fixtures";

/**
 * Khối lượng báo trước phải bằng số dòng mà lô hoàn tác thật sự đụng tới, đếm lại từ
 * dữ liệu trước và sau khi hoàn tác. Danh sách bảng lấy từ quy tắc gộp, nên một bảng
 * mới mà phép đếm bỏ sót sẽ làm hỏng test này.
 */
vi.setConfig({ testTimeout: 120_000 });

type Counts = Record<string, number>;
type Row = Snapshot[string][number];

const TABLES = Object.keys(TABLE_RULES).filter((table) =>
	["move", "follow"].includes(ruleOf(table).action.type),
);
const STUDENT_TABLES = TABLES.filter(
	(table) => ruleOf(table).references?.student_id?.type === "student",
);
const PAIR = { sourceStudentId: "student:a", targetStudentId: "student:b" };

const sum = (counts: Counts): number =>
	Object.values(counts).reduce((total, count) => total + count, 0);
const rowId = (table: string, row: Row): string =>
	inventoryOf(table)
		.primaryKey.map((column) => row[column])
		.join("|");

/** Dòng ở nơi cũ của giáo viên; bảng không có `org_id` hỏi dòng cha. */
function isHome(state: Snapshot, table: string): (row: Row) => boolean {
	if (inventoryOf(table).hasOrgId) return (row) => row.org_id === SOURCE;
	const rule = HOME_RULES[table];
	const [column = ""] = rule?.type === "parent" ? rule.columns : [];
	const parent = inventoryOf(table).foreignKeys[column] ?? "";
	const ids = new Set(
		state[parent]?.filter(isHome(state, parent)).map((row) => row.id),
	);
	return (row) => ids.has(row[column]);
}

/** Số dòng có sẵn mà lần hoàn tác đã đổi, đưa về, gỡ đi, hoặc phải xét để giữ lại. */
function rowsTouched(before: Snapshot, after: Snapshot): Counts {
	const { changed, removed } = compare(before, after);
	const staying = new Set(
		after.org_merge_ledger
			?.filter(({ field }) => field === STAYS_AT_CENTER)
			.map((entry) => entry.row_id),
	);
	return Object.fromEntries(
		TABLES.map((table) => {
			const old = before[table] ?? [];
			const existed = new Set(old.map((row) => rowId(table, row)));
			const touched = new Set(removed[table]);
			for (const { cell, id } of changed) {
				if (cell.startsWith(`${table}.`)) touched.add(id);
			}
			if (!inventoryOf(table).hasOrgId) {
				for (const row of after[table]?.filter(isHome(after, table)) ?? []) {
					if (existed.has(rowId(table, row))) touched.add(rowId(table, row));
				}
			}
			// Học viên nay chỉ còn học ở trung tâm thì ở lại, nhưng lô vẫn phải xét từng
			// dòng của họ mới biết.
			const student = table === "student" ? "id" : "student_id";
			for (const row of old) {
				if (staying.has(row[student])) touched.add(rowId(table, row));
			}
			return [table, touched.size];
		}),
	);
}

async function contextOf(
	h: MergeHarness,
	batchId: string,
): Promise<SplitContext> {
	const batch = await readMergeBatch(h.db, batchId);
	if (!batch?.appliedAt) throw new Error("the merge did not run");
	return { ...batch, batchId, appliedAt: batch.appliedAt };
}

async function loadOf(h: MergeHarness, batchId: string) {
	const { report } = succeeded(
		await checkRollback(h.db, batchId, new Date(h.clock.now)),
	);
	const { moving, following, center } = await readScalars(
		h.db,
		takeBackLoadQueries(await contextOf(h, batchId)),
	);
	return {
		report,
		counted: { ...moving, ...following } as Counts,
		untouched: sum(center as Counts) - sum(moving as Counts),
	};
}

/** Hoàn tác thật, rồi so khối lượng đã báo với những gì vừa xảy ra. */
async function expectLoadToMatch(h: MergeHarness, batchId: string) {
	const { report, counted, untouched } = await loadOf(h, batchId);
	const before = await snapshot(h);
	await takeBack(h, batchId);
	const after = await snapshot(h);
	const touched = rowsTouched(before, after);
	expect(counted).toEqual(touched);
	expect(report.takeBackLoad).toBe(
		sum(touched) +
			report.copies +
			report.historyProfiles +
			Math.ceil(untouched / 8),
	);
	return { report, touched, changed: compare(before, after).changed };
}

async function finish(h: MergeHarness, batchId: string): Promise<void> {
	h.clock.now += SETTLE_MS;
	succeeded(await finishOrgMerge(h.db, batchId, new Date(h.clock.now)));
}

/** Giáo viên có học viên `a`, ghép với học viên `b` của trung tâm, và học viên `c`. */
async function seedPair(): Promise<MergeHarness> {
	const h = await createMergeHarness();
	await openCenter(h);
	await seedEveryTable(h.db, SOURCE, "a");
	await seedEveryTable(h.db, SOURCE, "c");
	await seedEveryTable(h.db, TARGET, "b");
	await h.client.execute(
		"UPDATE student SET email = 'same@example.com' WHERE id IN ('student:a', 'student:b')",
	);
	return h;
}

const addReviews = (h: MergeHarness, tag: string, count: number, of = tag) =>
	insertRows(
		h.db,
		schema.vocabReviewLog,
		Array.from({ length: count }, (_, i) => ({
			id: `${tag}:${h.clock.now}:${i}`,
			studentId: `student:${tag}`,
			cardId: `vocab_card:${of}`,
			deckId: `vocab_deck:${of}`,
			grade: "good" as const,
			durationMs: 1_000,
			word: "từ",
			sessionKind: "review" as const,
			reviewedAt: new Date(h.clock.now),
		})),
	);

it("counts every table that follows a paired student, each row once", async () => {
	const h = await seedPair();
	await makeOld(h);
	const batchId = await applyMerge(h, scopeOf([PAIR]));
	await finish(h, batchId);
	const { changed } = await expectLoadToMatch(h, batchId);
	const givenBack = changed.filter(
		({ from, to }) =>
			from === PAIR.targetStudentId && to === PAIR.sourceStudentId,
	);
	expect(givenBack.map(({ cell }) => cell).sort()).toEqual(
		STUDENT_TABLES.map((table) => `${table}.student_id`).sort(),
	);
	h.close();
});

it("agrees with the preview of the merge when one paired student has most of the rows", async () => {
	const h = await seedPair();
	await addReviews(h, "a", 400);
	await addReviews(h, "c", 30);
	await makeOld(h);
	const by = { adminUserId: "center-owner" };
	const planned = succeeded(
		await planOrgMerge(
			h.db,
			{ scope: scopeOf([PAIR]), ...by },
			environmentAt(h),
		),
	);
	const { batchId } = planned;
	succeeded(await startMerge(h.db, { batchId, ...by }, environmentAt(h)));
	await finish(h, batchId);
	const { report: atMerge } = await loadOf(h, batchId);
	const plannedLoad = planned.report.cost.takeBackLoad;
	expect(atMerge.takeBackLoad).toBeGreaterThanOrEqual(plannedLoad);
	expect(atMerge.takeBackLoad - plannedLoad).toBeLessThan(10);

	// Việc mới của học viên không ghép về cùng họ. Việc mới của người được ghép nằm ở
	// hồ sơ của trung tâm và ở lại đó, nên lô không phải xét.
	h.clock.now += 1000;
	await addReviews(h, "c", 50);
	await addReviews(h, "b", 70);
	expect((await loadOf(h, batchId)).report.takeBackLoad).toBe(
		atMerge.takeBackLoad + 50,
	);
	const { touched } = await expectLoadToMatch(h, batchId);
	expect(touched.vocab_review_log).toBe(400 + 30 + 50 + 2);
	h.close();
});

it("counts work of both sides after the merge, in every table and across every link", async () => {
	const h = await createMergeHarness();
	const size = 8;
	const scope = await seedForGrowth(h, size, size / 2);
	const batchId = await applyMerge(h, scope);
	await writeLateAtSource(h, size, size / 2);
	await finish(h, batchId);
	const { report: atMerge } = await loadOf(h, batchId);
	await workAtCenter(h, size);
	const { report } = await expectLoadToMatch(h, batchId);
	expect(report.takeBackLoad).toBeGreaterThan(atMerge.takeBackLoad * 1.5);
	h.close();
});

it("reads each table at most once, by index where the table grows with students", async () => {
	const h = await seedPair();
	await makeOld(h);
	const batchId = await applyMerge(h, scopeOf([PAIR]));
	await finish(h, batchId);
	const queries = takeBackLoadQueries(await contextOf(h, batchId));
	const readInFull = new Set<string>();
	for (const group of Object.values(queries)) {
		for (const [table, query] of Object.entries(group)) {
			const { sql: text, params } = new SQLiteSyncDialect().sqlToQuery(query);
			expect(params.length).toBeLessThanOrEqual(100);
			const { rows } = await h.client.execute({
				sql: `EXPLAIN QUERY PLAN SELECT ${text}`,
				args: params.map(String),
			});
			const steps = rows.map(({ detail }) => String(detail));
			expect(steps.filter((step) => step.startsWith("CORRELATED"))).toEqual([]);
			if (steps.some((step) => /^SCAN t\b/.test(step))) readInFull.add(table);
		}
	}
	// Các bảng này không có chỉ mục phù hợp, và được đọc đúng một lượt.
	expect([...readInFull].sort()).toEqual([
		"feedback_response_answer",
		"feedback_trigger_rule",
		"organization_holiday_class",
		"study_pack_item",
	]);
	h.close();
});
