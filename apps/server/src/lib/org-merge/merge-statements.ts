import { creditUsageLog } from "@teacher-os/db/schema/credit-wallet";
import { orgMergeBatch, orgMergeLedger } from "@teacher-os/db/schema/org-merge";
import { type SQL, sql } from "drizzle-orm";
import type { Db } from "../../app";
import {
	type MergePlan,
	oneTimeChanges,
	repeatableChanges,
	rowInserts,
} from "./apply-changes";
import { blockerCountQueries } from "./blockers";
import { metricsOf, recordMetrics } from "./integrity";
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
import {
	MOVING_TABLES,
	movingRows,
	PAIR_FIELDS,
	rowIdOf,
} from "./row-selection";
import { literal } from "./sql-constant";
import { recomputeSweptInvoices } from "./swept-invoices";
import { totalsOfBatch, totalsOfSource } from "./totals";
import { recordWatchedCells } from "./watched-cells";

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
		...recordStudentPairs(db, plan),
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
		...recordMetrics(db, plan, "merge", metricsOf(plan, "merge")),
		...recordWatchedCells(db, plan, "merge"),
	];
}

/** Các câu lệnh sau tra cặp hồ sơ trong sổ, nên việc này đứng đầu lô. */
function recordStudentPairs(
	db: Db,
	{ batchId, scope: { studentPairs } }: MergePlan,
): MergeStatement[] {
	if (studentPairs.length === 0) return [];
	const pairs = JSON.stringify(
		studentPairs.map((pair) => [pair.sourceStudentId, pair.targetStudentId]),
	);
	const [source, target] = [0, 1].map((side) =>
		sql.raw(`json_extract(pair.value, '$[${side}]')`),
	);
	if (!source || !target) return [];
	return [
		{ field: PAIR_FIELDS.target, rowId: source, newValue: target },
		{ field: PAIR_FIELDS.source, rowId: target, newValue: source },
	].map(({ field, rowId, newValue }) =>
		ledgerInsert(db, batchId, "student", {
			rowId,
			field: literal(field),
			action: "update",
			oldValue: sql`NULL`,
			newValue,
			from: sql`FROM json_each(${pairs}) pair WHERE true`,
		}),
	);
}

/**
 * Chuyển nốt những dòng rơi vào trung tâm cũ sau lô đầu, do request đã bắt đầu từ
 * trước. Chạy bao nhiêu lần cũng được: chỉ dòng còn ở nguồn mới bị chạm tới.
 */
export function buildSweepStatements(
	db: Db,
	applied: MergePlan,
): MergeStatement[] {
	const plan: MergePlan = { ...applied, late: true };
	const { batchId, scope } = plan;
	const metrics = metricsOf(plan, "merge");
	const counted = (name: string) =>
		sql`json_extract(counts_json, ${sql.raw(`'$.${name}'`)})`;
	const atTarget = (sign: "+" | "-") =>
		totalsOfBatch(batchId, scope.targetOrgId, counted("arrived"), sign);
	return [
		guard(
			db,
			batchId,
			"batch-not-applied",
			sql`NOT EXISTS (SELECT 1 FROM org_merge_batch b WHERE b.id = ${batchId} AND b.status = 'applied' AND b.released_at IS NULL)`,
		),
		// Trước khi đếm: tiền tới muộn làm lệch hóa đơn cho tới khi được tính lại.
		recomputeSweptInvoices(db, batchId, {
			transactionsIn: scope.sourceOrgId,
			invoicesIn: scope.targetOrgId,
		}),
		setCounts(db, plan, "moved", totalsOfSource(scope, counted("moved"))),
		// Chỉ tính phần lượt quét này đưa sang: trong lúc chờ, trung tâm có thể đã
		// sửa hay xóa dòng của lượt trước.
		setCounts(db, plan, "arrived", atTarget("-")),
		...recordMetrics(db, plan, "merge", metrics, "-"),
		...lateSettings(db, plan),
		...conversion(db, plan, repeatableChanges(plan)),
		setCounts(db, plan, "arrived", atTarget("+")),
		...recordMetrics(db, plan, "merge", metrics, "+"),
		...recordWatchedCells(db, plan, "merge"),
	];
}

/**
 * Liên kết ngân hàng và báo cáo tuần có đúng một dòng cho mỗi nơi, nên lần ghi muộn
 * là sửa dòng cũ chứ không thêm dòng. Giá trị vừa ghi thay cho giá trị cũ trong sổ
 * để hoàn tác trả lại đúng nó, rồi ô được đưa về trạng thái đã gộp.
 */
function lateSettings(db: Db, plan: MergePlan): MergeStatement[] {
	const { batchId, scope } = plan;
	const cells = oneTimeChanges(plan).filter(({ table }) =>
		["org_bank_link", "weekly_student_report_config"].includes(table),
	);
	return cells.flatMap((change) => {
		const { table, field, rows, value } = change;
		const t = tableName(table);
		const current = sql`(SELECT ${t}.${sql.identifier(field)} FROM ${t} WHERE ${rows})`;
		const entry = sql`batch_id = ${batchId} AND table_name = ${table} AND field = ${field} AND ${current} IS NOT ${value}`;
		// Danh sách của trung tâm chỉ dài thêm; phần có từ trước lần gộp không đổi.
		const isCenter = sql`row_id = ${scope.targetOrgId}`;
		return [
			{
				purpose: "ledger",
				table: "org_merge_ledger",
				query: db
					.update(orgMergeLedger)
					.set({
						newValue: sql`(SELECT json_group_array(account) FROM (SELECT value AS account FROM json_each(new_value) UNION SELECT value FROM json_each(${JSON.stringify(plan.bank.added)})))`,
					})
					.where(sql`${entry} AND ${isCenter}`),
			},
			{
				purpose: "ledger",
				table: "org_merge_ledger",
				query: db
					.update(orgMergeLedger)
					.set({ oldValue: current })
					.where(sql`${entry} AND NOT ${isCenter}`),
			},
			ledgerCells(db, batchId, change),
			updateColumns(db, table, { [field]: value }, rows),
		] satisfies MergeStatement[];
	});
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
			writeCells(
				db,
				batchId,
				{ table, field },
				sourceRowsOnly({ table, field }, plan),
			),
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

/**
 * Bảng được chuyển: chỉ sửa dòng còn ở nguồn, không đụng dòng đã sang đích. Riêng
 * khóa thư viện của bộ đề đã sang đích vẫn phải nhường khi đề riêng tới muộn.
 */
function sourceRowsOnly(
	{ table, field }: { table: string; field: string },
	plan: MergePlan,
): { where?: SQL } {
	return MOVING_TABLES.includes(table) &&
		!(table === "assignment_test" && field === "library_ref")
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
				settleFrom: null,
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
