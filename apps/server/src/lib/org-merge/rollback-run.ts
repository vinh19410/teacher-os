import {
	ORG_MERGE_BLOCKER_CODES,
	ORG_MERGE_UNDO_CODES,
	type OrgMergeUndoReport,
} from "@teacher-os/api/org-merge-contracts";
import { orgMergeBatch } from "@teacher-os/db/schema/org-merge";
import { type SQL, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { rowInserts } from "./apply-changes";
import { type BankReturn, readBankReturn } from "./bank-accounts";
import { runningWork } from "./blockers";
import { ledgerRowIds, ledgerValue, tableName } from "./ledger-statements";
import {
	type MergeBatch,
	NO_CHECK,
	planOf,
	readMergeBatch,
	runMergeStatements,
} from "./merge-batch";
import { type MergeFailure, SETTLE_MS, wrongStatus } from "./merge-run";
import { readScalars, type ScalarQueries } from "./read-scalars";
import {
	buildPreviewStatements,
	buildRollbackStatements,
	buildRollbackSweepStatements,
	carriedCredits,
	liveCenterTokens,
	mergedCells,
	NEVER_RETURNED,
	type RollbackPlan,
	returnableCredits,
} from "./rollback-statements";
import { MOVING_TABLES, referenceProbes, rowIdOf } from "./row-selection";
import { SPLIT_LINKS } from "./split-rules";
import {
	GOES_HOME,
	isAt,
	newRowGoesHome,
	otherSide,
	parentIsAt,
	referenceAfterRestore,
	SIDES,
	type SplitContext,
} from "./split-sides";
import { constant } from "./sql-constant";
import {
	collectDifferences,
	crossingReferences,
	misplacedRows,
} from "./verify";
import { unlockIn } from "./write-lock-steps";

export type RollbackFailure =
	| MergeFailure
	/** Cần xử lý bằng tay trước; chưa đổi gì. */
	| { ok: false; reason: "manual"; report: OrgMergeUndoReport }
	/** Đối chiếu sau khi tách thấy lệch; giáo viên vẫn bị khóa ghi. */
	| { ok: false; reason: "split-mismatch"; verification: SplitVerification };

type Outcome<T> = ({ ok: true } & T) | RollbackFailure;

export interface SplitVerification {
	clean: boolean;
	differences: { check: string; rows: number }[];
}

const UNDO_CODES = [...ORG_MERGE_UNDO_CODES, ...ORG_MERGE_BLOCKER_CODES];
type UndoCode = (typeof UNDO_CODES)[number];

/** Một lý do phải dừng và truy vấn đếm nó. */
interface UndoCheck {
	code: UndoCode;
	/** Cột tham chiếu bị cắt, khi lý do là một liên kết. */
	reference?: string;
	count: SQL;
}

const UNDOABLE: ReadonlySet<MergeBatch["status"]> = new Set([
	"applied",
	"verified",
]);

function contextOf(batch: MergeBatch): SplitContext {
	return {
		batchId: batch.id,
		scope: batch.scope,
		teacherUserId: batch.teacherUserId,
		appliedAt: batch.appliedAt ?? new Date(0),
	};
}

const count = (table: string, alias: string, where: SQL): SQL =>
	sql`(SELECT count(*) FROM ${tableName(table)} ${sql.raw(alias)} WHERE ${where})`;

/**
 * Tham chiếu không được phép bị cắt mà hai đầu sẽ về hai nơi. Lý do được đặt tên
 * theo việc người vận hành phải làm. Mỗi cột một câu riêng: gộp lại thì vượt độ
 * dài câu lệnh của D1.
 */
function brokenLinks(ctx: SplitContext): UndoCheck[] {
	const c = sql.raw("c");
	const kept = ctx.scope.studentPairs.map(({ targetStudentId }) =>
		constant(targetStudentId),
	);
	return referenceProbes().flatMap(({ table, column, reference }) => {
		const name = `${table}.${column}`;
		if (SPLIT_LINKS[name]) return [];
		const used =
			reference.type === "together" && reference.when
				? sql` AND ${reference.when(c)}`
				: sql``;
		const across = (code: UndoCode, extra = sql``): UndoCheck[] =>
			SIDES.map((side) => ({
				code,
				reference: name,
				count: count(
					table,
					"c",
					sql`${isAt(ctx, table, c, side)} AND ${parentIsAt(ctx, table, c, column, otherSide(side))}${used}${extra}`,
				),
			}));
		if (reference.type !== "student") return across("LINKS_ACROSS");
		if (kept.length === 0) return across("STUDENT_IN_BOTH_PLACES");
		const isKept = sql`${referenceAfterRestore(ctx, table, c, column)} IN (${sql.join(kept, sql`, `)})`;
		return [
			...across("STUDENT_IN_BOTH_PLACES", sql` AND NOT ${isKept}`),
			...across("DUPLICATE_PROFILE_USED", sql` AND ${isKept}`),
		];
	});
}

/** Mọi lý do dừng việc tách ngược; lớn hơn 0 là phải xử lý bằng tay hoặc chờ. */
function undoChecks(ctx: SplitContext, now: Date): UndoCheck[] {
	const { teacherUserId, scope } = ctx;
	const t = sql.raw("t");
	return [
		{
			code: "TEACHER_NOT_IN_CENTER",
			count: sql`(SELECT NOT EXISTS (SELECT 1 FROM membership m WHERE m.user_id = ${teacherUserId} AND m.org_id = ${scope.targetOrgId}))`,
		},
		{
			code: "CLASS_HAS_OTHER_TEACHER",
			count: sql`(SELECT count(DISTINCT a.class_id) FROM class_teacher_assignment a JOIN class c ON c.id = a.class_id WHERE a.user_id <> ${teacherUserId} AND ${isAt(ctx, "class", sql.raw("c"), "home")})`,
		},
		...brokenLinks(ctx),
		...runningWork(now).map(({ code, table, when }) => ({
			code,
			count: count(table, "t", sql`${when} AND ${isAt(ctx, table, t, "home")}`),
		})),
	];
}

const noteCount = (batchId: string, where: SQL): SQL =>
	sql`(SELECT count(*) FROM org_merge_ledger WHERE batch_id = ${batchId} AND ${where})`;

/** Xem trước việc tách ngược; chỉ ghi chú vào sổ của công cụ. */
export async function previewRollback(
	db: Db,
	batchId: string,
	now: Date,
): Promise<OrgMergeUndoReport | null> {
	const batch = await readMergeBatch(db, batchId);
	if (!batch || !UNDOABLE.has(batch.status)) return null;
	const ctx = contextOf(batch);
	const bank = await readBankReturn(db, batchId, batch.scope.targetOrgId);
	const checks = undoChecks(ctx, now);
	const noted = await runMergeStatements(db, buildPreviewStatements(db, ctx));
	if (noted !== "done") return null;
	const values = await readScalars(db, {
		checks: Object.fromEntries(checks.map((check, i) => [i, check.count])),
		notes: {
			newRows: noteCount(batchId, sql`field = ${GOES_HOME}`),
			copies: noteCount(batchId, sql`field LIKE 'clone:%'`),
		},
		money: moneyQueries(ctx, bank),
		tokens: {
			revoked: noteCount(
				batchId,
				sql`table_name = 'mcp_token' AND field = 'revoked_at'`,
			),
			atCenter: count("mcp_token", "t", liveCenterTokens(ctx, sql.raw("t"))),
		},
	});
	const number = (value: unknown): number => Number(value ?? 0);
	const found = checks.map((check, i) => ({
		...check,
		rows: number(values.checks[i]),
	}));
	const totalOf = (matches: (check: UndoCheck) => boolean): number =>
		found.filter(matches).reduce((total, { rows }) => total + rows, 0);
	const reasons = UNDO_CODES.map((code) => ({
		code,
		count: totalOf((check) => check.code === code),
	})).filter((reason) => reason.count > 0);
	const references = new Set(
		found.flatMap(({ reference, rows }) =>
			reference && rows > 0 ? [reference] : [],
		),
	);
	return {
		batchId,
		state: reasons.length === 0 ? "clean" : "manual",
		reasons,
		links: [...references].map((reference) => ({
			reference,
			rows: totalOf((check) => check.reference === reference),
		})),
		newRows: number(values.notes.newRows),
		copies: number(values.notes.copies),
		creditsNotReturned: number(values.money.creditsNotReturned),
		oldAccountTransactions: number(values.money.transactions),
		oldAccountAmount: number(values.money.amount),
		tokensNotReturned:
			number(values.tokens.revoked) + number(values.tokens.atCenter),
	};
}

/** Tiền vẫn vào tài khoản cũ của giáo viên trong lúc dữ liệu ở trung tâm. */
function moneyQueries(ctx: SplitContext, { added }: BankReturn): ScalarQueries {
	const arrived = sql`p.org_id = ${ctx.scope.targetOrgId} AND p.created_at >= ${ctx.appliedAt.getTime()} AND lower(p.bank_account_xid) IN (SELECT value FROM json_each(${JSON.stringify(added)}))`;
	return {
		creditsNotReturned: sql`(SELECT ${carriedCredits(ctx)} - ${returnableCredits(ctx)})`,
		transactions: count("payment_transaction", "p", arrived),
		amount: sql`(SELECT coalesce(sum(p.amount), 0) FROM payment_transaction p WHERE ${arrived})`,
	};
}

/**
 * Bước 1: xem trước và giữ lại các con số vừa xem, chưa khóa ai. Chỉ kết quả tách
 * được ngay mới có `checkId` để chạy bước sau.
 */
export async function checkRollback(
	db: Db,
	batchId: string,
	now: Date,
): Promise<Outcome<{ report: OrgMergeUndoReport; checkId: string | null }>> {
	const report = await previewRollback(db, batchId, now);
	if (!report) {
		const batch = await readMergeBatch(db, batchId);
		return batch ? wrongStatus(batch) : { ok: false, reason: "not-found" };
	}
	const checkId = report.state === "clean" ? crypto.randomUUID() : null;
	await runMergeStatements(db, [
		{
			purpose: "write",
			table: "org_merge_batch",
			query: db
				.update(orgMergeBatch)
				.set(
					checkId
						? { checkId, checkedAt: now, checkJson: JSON.stringify(report) }
						: NO_CHECK,
				)
				.where(sql`id = ${batchId} AND status IN ('applied', 'verified')`),
		},
	]);
	return { ok: true, report, checkId };
}

/** Đổi ý trước khi tách: chỉ mở khóa, vì chưa có dữ liệu nào đổi. */
export async function cancelRollback(
	db: Db,
	batchId: string,
): Promise<Outcome<object>> {
	const batch = await readMergeBatch(db, batchId);
	if (!batch) return { ok: false, reason: "not-found" };
	if (batch.status !== "verified") return wrongStatus(batch);
	await unlockIn(db, batchId, "verified");
	const after = await readMergeBatch(db, batchId);
	return after?.status === "verified"
		? { ok: true }
		: { ok: false, reason: "changed" };
}

async function rollbackPlanOf(
	db: Db,
	batch: MergeBatch,
	performedBy: string | null,
	now: Date,
): Promise<RollbackPlan> {
	return {
		...contextOf(batch),
		merge: await planOf(db, batch, now),
		bank: await readBankReturn(db, batch.id, batch.scope.targetOrgId),
		performedBy,
		now,
	};
}

/**
 * Bước 2, khi giáo viên đã bị khóa ghi: trả dữ liệu trong một lô. Chạy lại trên lô
 * đã tách thì không làm gì.
 */
export async function rollbackOrgMerge(
	db: Db,
	input: { batchId: string; adminUserId: string },
	now: Date,
): Promise<Outcome<{ rolledBackAt: Date }>> {
	const batch = await readMergeBatch(db, input.batchId);
	if (!batch) return { ok: false, reason: "not-found" };
	if (batch.status === "rolled_back" && batch.rolledBackAt) {
		return { ok: true, rolledBackAt: batch.rolledBackAt };
	}
	const report = await previewRollback(db, batch.id, now);
	if (!report) return wrongStatus(batch);
	if (report.state !== "clean") return { ok: false, reason: "manual", report };
	if (JSON.stringify(report) !== batch.checkJson) {
		return { ok: false, reason: "changed" };
	}
	const plan = await rollbackPlanOf(db, batch, input.adminUserId, now);
	const result = await runMergeStatements(
		db,
		buildRollbackStatements(db, plan, undoChecks(plan, now)),
	);
	return result === "done"
		? { ok: true, rolledBackAt: now }
		: { ok: false, reason: "changed" };
}

/** Bước 3, sau khi chờ đủ: trả nốt dòng ghi muộn, đối chiếu rồi mở khóa. */
export async function finishRollback(
	db: Db,
	batchId: string,
	now: Date,
): Promise<Outcome<{ verification: SplitVerification }>> {
	const batch = await readMergeBatch(db, batchId);
	if (!batch) return { ok: false, reason: "not-found" };
	if (batch.status !== "rolled_back" || !batch.rolledBackAt) {
		return wrongStatus(batch);
	}
	if (!batch.locked) {
		return { ok: true, verification: await verifySplit(db, batch, now) };
	}
	const retryAt = new Date(batch.rolledBackAt.getTime() + SETTLE_MS);
	if (now < retryAt) return { ok: false, reason: "too-early", retryAt };

	const plan = await rollbackPlanOf(db, batch, null, now);
	const swept = await runMergeStatements(
		db,
		// Lúc này giáo viên đã về nhà và học viên đã học tiếp ở nơi cũ, nên chỉ còn
		// phải xét các liên kết.
		buildRollbackSweepStatements(db, plan, brokenLinks(plan)),
	);
	const verification = await verifySplit(db, batch, now);
	if (swept !== "done" || !verification.clean) {
		return { ok: false, reason: "split-mismatch", verification };
	}
	await unlockIn(db, batchId, "rolled_back");
	return { ok: true, verification };
}

export async function verifySplit(
	db: Db,
	batch: MergeBatch,
	now: Date,
): Promise<SplitVerification> {
	const ctx = contextOf(batch);
	const { id: batchId, scope } = batch;
	const { sourceOrgId, targetOrgId } = scope;
	const c = sql.raw("c");
	const t = sql.raw("t");
	const merge = await planOf(db, batch, now);
	const inserted = new Set(rowInserts(merge).map(({ table }) => table));
	const values = await readScalars(db, {
		misplaced: Object.fromEntries(
			MOVING_TABLES.map((table) => [
				table,
				misplacedRows(batchId, table, sourceOrgId),
			]),
		),
		leftBehind: Object.fromEntries(
			MOVING_TABLES.map((table) => [
				table,
				count(
					table,
					"c",
					sql`c.org_id = ${targetOrgId} AND ${newRowGoesHome(ctx, table, c)}`,
				),
			]),
		),
		homeToCenter: crossingReferences(sourceOrgId, targetOrgId),
		centerToHome: crossingReferences(targetOrgId, sourceOrgId),
		notRestored: Object.fromEntries(
			mergedCells(merge)
				.filter(
					({ table, field }) =>
						!/^(credit_wallet|org_bank_link)$/.test(table) &&
						!NEVER_RETURNED.has(`${table}.${field}`),
				)
				.map(({ table, field }) => {
					const t = tableName(table);
					const rowId = rowIdOf(table, t);
					return [
						`${table}.${field}`,
						sql`(SELECT count(*) FROM ${t} WHERE ${rowId} IN ${ledgerRowIds(batchId, table, field, "update")} AND ${t}.${sql.identifier(field)} IS ${ledgerValue(batchId, table, rowId, field, "new_value")})`,
					];
				}),
		),
		notRemoved: Object.fromEntries(
			[...inserted].map((table) => {
				const t = tableName(table);
				return [
					table,
					sql`(SELECT count(*) FROM ${t} WHERE ${rowIdOf(table, t)} IN ${ledgerRowIds(batchId, table, "", "insert")})`,
				];
			}),
		),
		people: {
			membership: sql`(SELECT count(*) <> 1 FROM membership m WHERE m.user_id = ${batch.teacherUserId} AND m.org_id = ${sourceOrgId} AND m.role <> 'class_teacher')`,
			tokensLeftAtCenter: count("mcp_token", "t", liveCenterTokens(ctx, t)),
		},
	});
	const differences = collectDifferences(
		Object.entries(values).map(([group, found]) => [group, found]),
	);
	return { clean: differences.length === 0, differences };
}
