import { creditUsageLog } from "@teacher-os/db/schema/credit-wallet";
import { orgMergeBatch } from "@teacher-os/db/schema/org-merge";
import { type SQL, sql } from "drizzle-orm";
import type { Db } from "../../app";
import {
	type MergePlan,
	oneTimeChanges,
	repeatableChanges,
	rowInserts,
} from "./apply-changes";
import { blockerCountQueries } from "./blockers";
import { inventoryOf } from "./inventory";
import {
	guard,
	inLedger,
	ledgerCells,
	ledgerInsert,
	type MergeStatement,
	tableName,
	updateColumns,
	writeCells,
} from "./ledger-statements";
import { NO_CHECK } from "./merge-batch";
import { MOVING_TABLES, movingRows, rowIdOf } from "./row-selection";
import { totalsOfBatch, totalsOfSource } from "./totals";

/**
 * Lô đầu tiên của một lần gộp.
 *
 * Toàn bộ sổ được ghi trước, khi dữ liệu còn nguyên, vì điều kiện chọn dòng của
 * bảng này có thể phụ thuộc bảng khác. Sau đó mỗi câu chỉ đổi đúng những dòng có
 * trong sổ, nên số dòng đổi luôn bằng số dòng ghi sổ. Số câu lệnh chỉ phụ thuộc số
 * bảng, không phụ thuộc số dòng.
 *
 * Các hàm trong file này chỉ dựng câu lệnh, không chạy.
 */
export function buildApplyStatements(
	db: Db,
	plan: MergePlan,
): MergeStatement[] {
	const { batchId, scope } = plan;
	const { targetOrgId } = scope;
	return [
		...applyGuards(db, plan),
		markApplied(db, plan),
		...conversion(
			db,
			plan,
			[...repeatableChanges(plan), ...oneTimeChanges(plan)],
			{
				before: creditTransferLogs(db, plan),
			},
		),
		setCounts(db, plan, "arrived", totalsOfBatch(batchId, targetOrgId)),
	];
}

/**
 * Chuyển nốt những dòng rơi vào trung tâm cũ sau lô đầu, do request đã bắt đầu từ
 * trước. Chạy bao nhiêu lần cũng được: chỉ dòng còn ở nguồn mới bị chạm tới.
 */
export function buildSweepStatements(
	db: Db,
	plan: MergePlan,
): MergeStatement[] {
	const { batchId, scope } = plan;
	const counted = (name: string) =>
		sql`json_extract(counts_json, ${sql.raw(`'$.${name}'`)})`;
	const atTarget = (sign: "+" | "-") =>
		totalsOfBatch(batchId, scope.targetOrgId, counted("arrived"), sign);
	return [
		guard(
			db,
			batchId,
			"batch-not-applied",
			sql`NOT EXISTS (SELECT 1 FROM org_merge_batch b WHERE b.id = ${batchId} AND b.status = 'applied')`,
		),
		setCounts(db, plan, "moved", totalsOfSource(scope, counted("moved"))),
		// Chỉ tính phần lượt quét này đưa sang: trong lúc chờ, trung tâm có thể đã
		// sửa hay xóa dòng của lượt trước.
		setCounts(db, plan, "arrived", atTarget("-")),
		...conversion(db, plan, repeatableChanges(plan)),
		setCounts(db, plan, "arrived", atTarget("+")),
	];
}

function setCounts(
	db: Db,
	{ batchId }: MergePlan,
	name: "moved" | "arrived",
	value: SQL,
): MergeStatement {
	return {
		purpose: "write",
		table: "org_merge_batch",
		query: db
			.update(orgMergeBatch)
			.set({
				countsJson: sql`json_set(counts_json, ${sql.raw(`'$.${name}'`)}, ${value})`,
			})
			.where(sql`id = ${batchId}`),
	};
}

function conversion(
	db: Db,
	plan: MergePlan,
	changes: ReturnType<typeof repeatableChanges>,
	extra: { before?: MergeStatement[] } = {},
): MergeStatement[] {
	const { batchId } = plan;
	const inserts = rowInserts(plan);
	const cells = new Map(
		changes.map((change) => [`${change.table}.${change.field}`, change]),
	);
	return [
		// Sổ của dòng thêm mới đứng đầu: lượt gửi khảo sát tra quy tắc mới trong sổ.
		...inserts.map(({ table, rowId, from }) =>
			ledgerInsert(db, batchId, table, {
				rowId,
				field: sql`''`,
				action: "insert",
				oldValue: sql`NULL`,
				newValue: sql`NULL`,
				from,
			}),
		),
		...changes.map((change) => ledgerCells(db, batchId, change)),
		...MOVING_TABLES.map((table) => {
			const t = tableName(table);
			return ledgerInsert(db, batchId, table, {
				rowId: rowIdOf(table, t),
				field: sql`'org_id'`,
				action: "update",
				oldValue: sql`${t}.org_id`,
				newValue: sql`${plan.scope.targetOrgId}`,
				from: sql`FROM ${t} WHERE ${movingRows(table, t, plan.scope)}`,
			});
		}),
		...(extra.before ?? []),
		// Dòng mới được chọn từ dữ liệu ở nguồn, nên phải thêm trước khi đổi mã.
		...inserts.map(
			({ table, values, from }): MergeStatement => ({
				purpose: "write",
				table,
				query: db
					.insert(inventoryOf(table).table)
					.select(sql`SELECT ${sql.join([...values], sql`, `)} ${from}`),
			}),
		),
		// Tên và khóa trùng nhường chỗ trước, để khóa duy nhất không từ chối việc
		// đổi mã.
		...[...cells.values()].map(({ table, field }) =>
			writeCells(db, batchId, { table, field }, sourceRowsOnly(table, plan)),
		),
		...MOVING_TABLES.map((table) => {
			const t = tableName(table);
			return updateColumns(
				db,
				table,
				{ org_id: sql`${plan.scope.targetOrgId}` },
				sql`${t}.org_id = ${plan.scope.sourceOrgId} AND ${inLedger(batchId, table, rowIdOf(table, t), "org_id")}`,
			);
		}),
	];
}

/** Bảng được chuyển: chỉ sửa dòng còn ở nguồn, không đụng dòng đã sang đích. */
function sourceRowsOnly(table: string, plan: MergePlan): { where?: SQL } {
	return MOVING_TABLES.includes(table)
		? { where: sql`${tableName(table)}.org_id = ${plan.scope.sourceOrgId}` }
		: {};
}

/** Mọi điều kiện có thể đổi giữa lúc xem trước và lúc ghi, xét lại trong lô. */
function applyGuards(db: Db, plan: MergePlan): MergeStatement[] {
	const { batchId, scope, teacherUserId } = plan;
	const blockers = blockerCountQueries(scope, plan.now, batchId);
	return [
		guard(
			db,
			batchId,
			"batch-not-planned",
			sql`NOT EXISTS (SELECT 1 FROM org_merge_batch b WHERE b.id = ${batchId} AND b.status = 'planned')`,
		),
		guard(
			db,
			batchId,
			"teacher-not-locked",
			sql`NOT EXISTS (SELECT 1 FROM user_write_lock l WHERE l.user_id = ${teacherUserId} AND l.batch_id = ${batchId})`,
		),
		guard(
			db,
			batchId,
			"center-without-wallet",
			sql`NOT EXISTS (SELECT 1 FROM credit_wallet w WHERE w.org_id = ${scope.targetOrgId})`,
		),
		...plan.bank.read.map((link) =>
			guard(
				db,
				batchId,
				"bank-link-changed",
				sql`NOT EXISTS (SELECT 1 FROM org_bank_link l WHERE l.org_id = ${link.orgId} AND l.status = ${link.status} AND l.account_number = ${link.accountNumber} AND l.va_code = ${link.vaCode} AND l.past_bank_account_xids = ${link.pastBankAccountXids})`,
			),
		),
		...Object.entries(blockers).map(([code, count]) =>
			guard(db, batchId, code, sql`${count} > 0`),
		),
	];
}

function markApplied(db: Db, plan: MergePlan): MergeStatement {
	return {
		purpose: "write",
		table: "org_merge_batch",
		query: db
			.update(orgMergeBatch)
			.set({
				status: "applied",
				appliedAt: plan.now,
				...NO_CHECK,
				countsJson: sql`json_object('moved', ${totalsOfSource(plan.scope)})`,
			})
			.where(sql`id = ${plan.batchId}`),
	};
}

/** Hai bút toán đối ứng; sổ credit chỉ ghi thêm nên không bao giờ bị sửa. */
function creditTransferLogs(db: Db, plan: MergePlan): MergeStatement[] {
	const { sourceOrgId, targetOrgId } = plan.scope;
	return [
		creditLog(db, plan, { orgId: sourceOrgId, step: "out", sign: -1 }),
		creditLog(db, plan, { orgId: targetOrgId, step: "in", sign: 1 }),
	];
}

function creditLog(
	db: Db,
	plan: MergePlan,
	{ orgId, step, sign }: { orgId: string; step: string; sign: 1 | -1 },
): MergeStatement {
	const key = `org_merge:${plan.batchId}:${step}`;
	return {
		purpose: "write",
		table: "credit_usage_log",
		query: db
			.insert(creditUsageLog)
			.select(
				sql`SELECT ${key}, ${orgId}, ${plan.createdBy ?? plan.teacherUserId}, 'org_merge', ${sql.raw(String(sign))} * w.balance, 'transferred', ${plan.batchId}, ${key}, ${plan.now.getTime()} FROM credit_wallet w WHERE w.org_id = ${plan.scope.sourceOrgId} AND w.balance <> 0`,
			),
	};
}
