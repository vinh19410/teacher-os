import type { InStatement } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { finishStep, startMerge, startUndo } from "./merge-control";
import { planOrgMerge, SETTLE_MS } from "./merge-run";
import {
	createMergeHarness,
	environmentAt,
	makeOld,
	openCenter,
	SOURCE,
	scopeOf,
	seedEveryTable,
	TARGET,
} from "./merge-test-fixtures";
import { checkRollback } from "./rollback-run";

vi.setConfig({ testTimeout: 120_000 });

interface PlanNode {
	id: number;
	parent: number;
	detail: string;
}

/** Bảng bị đọc hết một lần cho từng dòng của một bảng khác. */
function repeatedScans(plan: readonly PlanNode[]): string[] {
	const byId = new Map(plan.map((node) => [node.id, node]));
	const isRepeated = (node: PlanNode): boolean => {
		for (let up = byId.get(node.parent); up; up = byId.get(up.parent)) {
			if (/^CORRELATED/.test(up.detail)) return true;
		}
		return false;
	};
	return plan
		.filter((node) => /^SCAN /.test(node.detail) && isRepeated(node))
		.map(({ detail }) => detail);
}

it("never reads a whole table once per row when a merge with pairs is taken back", async () => {
	const h = await createMergeHarness();
	await openCenter(h);
	await seedEveryTable(h.db, SOURCE, "a");
	await seedEveryTable(h.db, TARGET, "b");
	await h.db
		.update(schema.student)
		.set({ email: "same@example.com" })
		.where(eq(schema.student.id, "student:a"));
	await h.db
		.update(schema.student)
		.set({ email: "same@example.com" })
		.where(eq(schema.student.id, "student:b"));
	await makeOld(h);

	const found = new Set<string>();
	const run = h.client.batch;
	h.client.batch = async (statements: InStatement[]) => {
		for (const statement of statements) {
			const { sql, args = [] } =
				typeof statement === "string" ? { sql: statement } : statement;
			// Các câu này chỉ sửa một dòng sổ của tài khoản ngân hàng.
			if (/^update "org_merge_ledger" .* row_id = \?$/s.test(sql)) continue;
			const { rows } = await h.client.execute({
				sql: `EXPLAIN QUERY PLAN ${sql}`,
				args,
			});
			for (const scan of repeatedScans(rows as unknown as PlanNode[])) {
				found.add(`${scan} IN ${sql.slice(0, 400)}`);
			}
		}
		return run(statements);
	};
	const at = () => new Date(h.clock.now);
	const by = { adminUserId: "center-owner" };
	const planned = await planOrgMerge(
		h.db,
		{
			scope: scopeOf([
				{ sourceStudentId: "student:a", targetStudentId: "student:b" },
			]),
			...by,
		},
		environmentAt(h),
	);
	if (!planned.ok) throw new Error(JSON.stringify(planned));
	const { batchId } = planned;
	expect(await startMerge(h.db, { batchId, ...by }, environmentAt(h))).toEqual({
		ok: true,
	});
	h.clock.now += SETTLE_MS;
	expect(await finishStep(h.db, batchId, at())).toEqual({ ok: true });
	const checked = await checkRollback(h.db, batchId, at());
	if (!checked.ok || !checked.checkId) throw new Error(JSON.stringify(checked));
	const { checkId } = checked;
	expect(await startUndo(h.db, { batchId, checkId, ...by }, at())).toEqual({
		ok: true,
	});
	h.clock.now += SETTLE_MS;
	expect(await finishStep(h.db, batchId, at())).toEqual({ ok: true });
	expect([...found]).toEqual([]);
	h.close();
});
