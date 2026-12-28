import {
	ORG_MERGE_BLOCKER_CODES,
	ORG_MERGE_UNDO_CODES,
	type OrgMergeAcceptedChange,
	type OrgMergeLateRows,
	type OrgMergeUndoDetails,
	type OrgMergeUndoReport,
} from "@teacher-os/api/org-merge-contracts";
import { CLASS_SCOPED_ROLE } from "@teacher-os/auth/role";
import { orgMergeBatch } from "@teacher-os/db/schema/org-merge";
import { type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../app";
import { releaseStaleGradings } from "../ai-grading/release-stale";
import { releaseStaleImports } from "../exam-import/release-stale";
import { type BankReturn, readBankReturn } from "./bank-accounts";
import { MAX_TAKE_BACK_LOAD, runningWork, takeBackLoad } from "./blockers";
import { confirmedInto, heldIn, type Settlement, settle } from "./differences";
import { isInUse, metricsOf } from "./integrity";
import { findLateRows } from "./late-rows";
import {
	inLedger,
	ledgerRowIds,
	ledgerValue,
	tableName,
} from "./ledger-statements";
import {
	type MergeBatch,
	NO_CHECK,
	planOf,
	readMergeBatch,
	runMergeStatements,
} from "./merge-batch";
import {
	type MergeFailure,
	rememberRefused,
	startSettling,
	waitUntilSettled,
	wrongStatus,
} from "./merge-run";
import { PRIVATE_KINDS, privateTable } from "./private-content";
import { readScalars, type ScalarQueries } from "./read-scalars";
import {
	buildPreviewStatements,
	buildRollbackStatements,
	carriedCredits,
	forgetPendingNotes,
	liveCenterTokens,
	type RollbackPlan,
	removedTables,
	returnableCredits,
	returnedCells,
	rollbackSweepSteps,
	sweepIsMine,
} from "./rollback-statements";
import {
	FOLLOWING_TABLES,
	followedParent,
	MOVING_TABLES,
	referenceProbes,
	rowIdOf,
} from "./row-selection";
import { SPLIT_LINKS } from "./split-rules";
import {
	GOES_HOME,
	isAt,
	mayBeHome,
	mayCross,
	newRowGoesHome,
	otherSide,
	parentIsAt,
	SIDES,
	type SplitContext,
	STAYS_AT_CENTER,
} from "./split-sides";
import { learnsAwayFromProfile } from "./split-students";
import { literal } from "./sql-constant";
import {
	openInvoices,
	readUndoDetails,
	STAYING_TABLES,
	stayingRows,
} from "./undo-details";
import {
	collectDifferences,
	crossingReferences,
	misplacedRows,
} from "./verify";
import {
	differencesSinceMove,
	ruleWasReturnedOn,
	watchedCellQueries,
} from "./watched-cells";
import { checkExpiresAt, unlockIn } from "./write-lock-steps";

export type RollbackFailure =
	| MergeFailure
	/** Cần xử lý bằng tay trước; chưa đổi gì. */
	| { ok: false; reason: "manual"; report: OrgMergeUndoReport }
	/** Người khác đã xem trước lại, nên điều người này đã đồng ý không còn được giữ. */
	| { ok: false; reason: "replaced" }
	/** Đối chiếu sau khi tách thấy lệch; giáo viên vẫn bị khóa ghi. */
	| { ok: false; reason: "split-mismatch"; verification: Settlement };

type Outcome<T> = ({ ok: true } & T) | RollbackFailure;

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

/** Đã mở khóa mà chưa đối chiếu thì phải khóa lại trước khi làm bất cứ bước nào. */
const isUndoable = (batch: MergeBatch): boolean =>
	UNDOABLE.has(batch.status) && !batch.releasedAt;

function contextOf(batch: MergeBatch): SplitContext {
	return {
		batchId: batch.id,
		scope: batch.scope,
		teacherUserId: batch.teacherUserId,
		appliedAt: batch.appliedAt ?? new Date(0),
		releasedIn: batch.releasedIn,
	};
}

const count = (table: string, alias: string, where: SQL): SQL =>
	sql`(SELECT count(*) FROM ${tableName(table)} ${sql.raw(alias)} WHERE ${where})`;

/**
 * Tham chiếu không được phép bị cắt mà hai đầu sẽ về hai nơi. Mỗi cột một câu
 * riêng: gộp lại thì vượt độ dài câu lệnh của D1.
 */
function brokenLinks(ctx: SplitContext): UndoCheck[] {
	const c = sql.raw("c");
	return referenceProbes().flatMap(({ table, column, reference }) => {
		const name = `${table}.${column}`;
		if (SPLIT_LINKS[name]) return [];
		const used =
			reference.type === "together" && reference.when
				? sql` AND ${reference.when(c)}`
				: sql``;
		return SIDES.map((side) => ({
			code: "LINKS_ACROSS" as const,
			reference: name,
			count: count(
				table,
				"c",
				sql`${mayCross(ctx, table, c, column, side)} AND ${isAt(ctx, table, c, side)} AND ${parentIsAt(ctx, table, c, column, otherSide(side))}${used}`,
			),
		}));
	});
}

/** Mọi lý do dừng việc tách ngược; lớn hơn 0 là phải xử lý bằng tay hoặc chờ. */
function undoChecks(ctx: SplitContext, now: Date): UndoCheck[] {
	const { teacherUserId, scope } = ctx;
	const t = sql.raw("t");
	return [
		{
			code: "TEACHER_NOT_IN_CENTER",
			count: sql`(SELECT NOT EXISTS (SELECT 1 FROM membership m WHERE m.user_id = ${teacherUserId} AND m.org_id = ${scope.targetOrgId} AND m.role = ${CLASS_SCOPED_ROLE}))`,
		},
		{
			code: "CLASS_HAS_OTHER_TEACHER",
			count: sql`(SELECT count(DISTINCT a.class_id) FROM class_teacher_assignment a JOIN class c ON c.id = a.class_id WHERE a.user_id <> ${teacherUserId} AND ${isAt(ctx, "class", sql.raw("c"), "home")})`,
		},
		...SIDES.map((side) => ({
			code: "STUDENT_IN_BOTH_PLACES" as const,
			reference: "enrollment.student_id",
			count: count(
				"enrollment",
				"en",
				learnsAwayFromProfile(ctx, sql.raw("en"), side),
			),
		})),
		...brokenLinks(ctx),
		...runningWork(now).map(({ code, table, when }) => ({
			code,
			count: count(
				table,
				"t",
				sql`${when} AND ${mayBeHome(ctx, table, t)} AND ${isAt(ctx, table, t, "home")}`,
			),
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
	if (!batch || !isUndoable(batch)) return null;
	const ctx = contextOf(batch);
	const bank = await readBankReturn(db, batchId, batch.scope.targetOrgId);
	const checks = undoChecks(ctx, now);
	const noted = await runMergeStatements(db, buildPreviewStatements(db, ctx));
	if (noted !== "done") return null;
	const values = await readScalars(db, {
		checks: Object.fromEntries(checks.map((check, i) => [i, check.count])),
		notes: {
			newRows: noteCount(batchId, sql`field = ${GOES_HOME}`),
			copies: noteCount(
				batchId,
				sql`field LIKE 'clone:%' AND table_name <> 'student'`,
			),
			historyProfiles: noteCount(
				batchId,
				// Hồ sơ đã có từ lần trước được dùng lại, không tính.
				sql`field LIKE 'clone:%' AND table_name = 'student' AND NOT EXISTS (SELECT 1 FROM student made WHERE made.id = org_merge_ledger.new_value)`,
			),
			leavingStudents: noteCount(
				batchId,
				sql`field = ${GOES_HOME} AND table_name = 'student'`,
			),
			studentsStaying: noteCount(batchId, sql`field = ${STAYS_AT_CENTER}`),
		},
		stays: Object.fromEntries(
			STAYING_TABLES.map((table) => [table, stayingRows(ctx, table)]),
		),
		money: moneyQueries(ctx, bank),
		tokens: {
			revoked: noteCount(
				batchId,
				sql`table_name = 'mcp_token' AND field = 'revoked_at'`,
			),
			atCenter: count("mcp_token", "t", liveCenterTokens(ctx, sql.raw("t"))),
		},
		...loadQueries(ctx),
	});
	const number = (value: unknown): number => Number(value ?? 0);
	const found = checks.map((check, i) => ({
		...check,
		rows: number(values.checks[i]),
	}));
	const sum = (rows: Record<string, unknown>): number =>
		Object.values(rows).reduce<number>((a, b) => a + number(b), 0);
	const returning = sum(values.returning);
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
		historyProfiles: number(values.notes.historyProfiles),
		leavingStudents: number(values.notes.leavingStudents),
		studentsStaying: number(values.notes.studentsStaying),
		openInvoices: number(values.money.openInvoices),
		staysInCenter: STAYING_TABLES.map((table) => ({
			table,
			rows: number(values.stays[table]),
		})).filter(({ rows }) => rows > 0),
		takeBackLoad: takeBackLoad(
			returning + sum(values.following),
			sum(values.center) - returning,
		),
		maxTakeBackLoad: MAX_TAKE_BACK_LOAD,
	};
}

/**
 * Số dòng của lô hoàn tác ngay lúc này, tính như khi xem trước lần gộp. Trung tâm và
 * dữ liệu của giáo viên có thể đã lớn lên nhiều từ lúc đó.
 */
function loadQueries({ batchId, scope }: SplitContext) {
	const returning = (table: string, rowId: SQL): SQL =>
		sql`${rowId} IN (SELECT e.row_id FROM org_merge_ledger e WHERE e.batch_id = ${batchId} AND e.table_name = ${literal(table)} AND e.field IN ('org_id', ${literal(GOES_HOME)}))`;
	const each = (tables: readonly string[], where: (table: string) => SQL) =>
		Object.fromEntries(
			tables.map((table) => [table, count(table, "t", where(table))]),
		);
	const atCenter = sql`t.org_id = ${scope.targetOrgId}`;
	return {
		returning: each(
			MOVING_TABLES,
			(table) =>
				sql`${atCenter} AND ${returning(table, rowIdOf(table, sql.raw("t")))}`,
		),
		following: each(FOLLOWING_TABLES, (table) => {
			const { parent, column } = followedParent(table);
			return returning(parent, sql`t.${sql.identifier(column)}`);
		}),
		center: each(MOVING_TABLES, () => atCenter),
	};
}

/** Tiền vẫn vào tài khoản cũ của giáo viên trong lúc dữ liệu ở trung tâm. */
function moneyQueries(ctx: SplitContext, { added }: BankReturn): ScalarQueries {
	const arrived = sql`p.org_id = ${ctx.scope.targetOrgId} AND p.created_at >= ${ctx.appliedAt.getTime()} AND lower(p.bank_account_xid) IN (SELECT value FROM json_each(${JSON.stringify(added)}))`;
	return {
		creditsNotReturned: sql`(SELECT ${carriedCredits(ctx)} - ${returnableCredits(ctx)})`,
		transactions: count("payment_transaction", "p", arrived),
		amount: sql`(SELECT coalesce(sum(p.amount), 0) FROM payment_transaction p WHERE ${arrived})`,
		openInvoices: sql`(SELECT count(*) ${openInvoices(ctx)})`,
	};
}

/** Những gì người duyệt đã đồng ý, lưu trong lô: chỉ có mã học viên sẽ rời đi. */
const approvalSchema = z.object({ leavingStudents: z.array(z.string()) });

/**
 * Bước 1: xem trước và giữ lại điều phải được đồng ý, chưa khóa ai. Chỉ kết quả
 * tách được ngay mới có `checkId` để chạy bước sau.
 */
export async function checkRollback(
	db: Db,
	batchId: string,
	now: Date,
): Promise<
	Outcome<{
		report: OrgMergeUndoReport;
		details: OrgMergeUndoDetails;
		checkId: string | null;
		expiresAt: string;
	}>
> {
	const planned = await readMergeBatch(db, batchId);
	if (planned && isUndoable(planned)) {
		await releaseStaleGradings(db, planned.scope.targetOrgId);
		await releaseStaleImports(db, planned.scope.targetOrgId);
	}
	const report = await previewRollback(db, batchId, now);
	const batch = await readMergeBatch(db, batchId);
	if (!batch) return { ok: false, reason: "not-found" };
	if (!report) return wrongStatus(batch);
	const ctx = contextOf(batch);
	const checkId = report.state === "clean" ? crypto.randomUUID() : null;
	// Danh sách được đồng ý và danh sách được cho xem đọc trong cùng một lô: người khác
	// xem trước lại ngay lúc này thì ghi chú đổi, nhưng hai danh sách vẫn là một.
	const { leavingStudentIds, details } = await readUndoDetails(db, ctx);
	const approval = { leavingStudents: leavingStudentIds };
	await runMergeStatements(db, [
		{
			purpose: "write",
			table: "org_merge_batch",
			query: db
				.update(orgMergeBatch)
				.set(
					checkId
						? { checkId, checkedAt: now, checkJson: JSON.stringify(approval) }
						: NO_CHECK,
				)
				.where(sql`id = ${batchId} AND status IN ('applied', 'verified')`),
		},
	]);
	return {
		ok: true,
		report: { ...report, leavingStudents: leavingStudentIds.length },
		details,
		checkId,
		expiresAt: checkExpiresAt(now),
	};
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

/** Lần gộp gồm cả lượt quét, vì lượt quét có thể đã đổi thêm ô và thêm dòng. */
const mergePlanOf = async (db: Db, batch: MergeBatch, now: Date) => ({
	...(await planOf(db, batch, now)),
	late: true,
});

async function rollbackPlanOf(
	db: Db,
	batch: MergeBatch,
	performedBy: string | null,
	now: Date,
): Promise<RollbackPlan> {
	return {
		...contextOf(batch),
		merge: await mergePlanOf(db, batch, now),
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
	input: { batchId: string; checkId: string; adminUserId: string },
	now: Date,
	clock: () => Date = () => now,
): Promise<Outcome<{ rolledBackAt: Date }>> {
	const batch = await readMergeBatch(db, input.batchId);
	if (!batch) return { ok: false, reason: "not-found" };
	if (batch.status === "rolled_back" && batch.rolledBackAt) {
		return { ok: true, rolledBackAt: batch.rolledBackAt };
	}
	// Phần đã đồng ý được đọc cùng một lần với mã này: người khác xem trước lại ngay
	// trước lúc khóa thì không được dùng danh sách của họ thay cho danh sách đã đọc.
	if (batch.checkId !== input.checkId) return { ok: false, reason: "replaced" };
	const report = await previewRollback(db, batch.id, now);
	if (!report) return wrongStatus(batch);
	if (report.state !== "clean") return { ok: false, reason: "manual", report };
	// Trung tâm vẫn đang hoạt động nên các con số luôn thay đổi. Chỉ những gì phải
	// được đồng ý mới giữ: mọi lý do chặn ở trên, và ai sẽ rời trung tâm.
	const approval = approvalSchema.safeParse(
		JSON.parse(batch.checkJson ?? "null"),
	);
	if (!approval.success) return { ok: false, reason: "changed" };
	const plan: RollbackPlan = {
		...(await rollbackPlanOf(db, batch, input.adminUserId, now)),
		sweepFirst: batch.status === "applied",
		approvedLeaving: approval.data.leavingStudents,
	};
	const result = await runMergeStatements(
		db,
		buildRollbackStatements(db, plan, undoChecks(plan, now)),
	);
	if (result !== "done") return { ok: false, reason: "changed" };
	await startSettling(db, batch.id, "rolled_back", clock());
	return { ok: true, rolledBackAt: now };
}

/** Dòng ghi muộn chưa về được, kèm cột nối hai nơi nếu đó là lý do. */
async function rowsNotReturned(
	db: Db,
	ctx: SplitContext,
	links: readonly UndoCheck[],
): Promise<OrgMergeLateRows[]> {
	// Một liên kết chỉ đúng là bị cắt khi đã biết dòng ghi muộn nào sẽ về, nên đếm
	// trước rồi mới bỏ các ghi chú đó.
	const late = await findLateRows(
		db,
		(table, t) =>
			sql`t.org_id = ${ctx.scope.targetOrgId} AND ${newRowGoesHome(ctx, table, t)}`,
	);
	const crossed = await readScalars(db, {
		links: Object.fromEntries(links.map((link, i) => [i, link.count])),
	});
	await runMergeStatements(db, forgetPendingNotes(db, ctx));
	return [
		...late,
		...links.flatMap(({ reference = "" }, i) => {
			const rows = Number(crossed.links[i] ?? 0);
			return rows > 0 ? [{ table: reference, rows, ids: [] }] : [];
		}),
	];
}

/** Bước 3, sau khi chờ đủ: trả nốt dòng ghi muộn, đối chiếu rồi mở khóa. */
export async function finishRollback(
	db: Db,
	batchId: string,
	now: Date,
	accepted: readonly OrgMergeAcceptedChange[] = [],
): Promise<Outcome<{ verification: Settlement }>> {
	const batch = await readMergeBatch(db, batchId);
	if (!batch) return { ok: false, reason: "not-found" };
	if (
		batch.status !== "rolled_back" ||
		!batch.rolledBackAt ||
		batch.releasedAt
	) {
		return wrongStatus(batch);
	}
	if (!batch.locked) {
		return { ok: true, verification: await verifySplit(db, batch, now) };
	}
	const tooEarly = await waitUntilSettled(db, batch, "rolled_back", now);
	if (tooEarly) return tooEarly;

	const plan = await rollbackPlanOf(db, batch, null, now);
	// Lúc này giáo viên đã về nhà và học viên đã học tiếp ở nơi cũ, nên chỉ còn
	// phải xét các liên kết.
	const links = brokenLinks(plan);
	const runId = crypto.randomUUID();
	for (const step of rollbackSweepSteps(db, plan, links, runId)) {
		if ((await runMergeStatements(db, step)) === "done") continue;
		const { state } = await readScalars(db, {
			state: { isMine: sql`(SELECT ${sweepIsMine(batchId, runId)})` },
		});
		if (!state.isMine) return { ok: false, reason: "changed" };
		return {
			ok: false,
			reason: "sweep-refused",
			late: await rowsNotReturned(db, plan, links),
		};
	}
	const verification = await verifySplit(db, batch, now, accepted);
	if (!verification.clean) {
		await rememberRefused(db, batch, verification);
		return { ok: false, reason: "split-mismatch", verification };
	}
	if (verification.confirmed.length > 0) {
		await db
			.update(orgMergeBatch)
			.set(confirmedInto("split", verification.confirmed))
			.where(sql`id = ${batchId}`);
	}
	await unlockIn(db, batchId, "rolled_back", batch.settleFrom);
	return { ok: true, verification };
}

/** Dòng đã chuyển sang trung tâm mà không trở về, theo bảng. */
const movedRowsNotReturned = ({ batchId, scope }: SplitContext) =>
	Object.fromEntries(
		MOVING_TABLES.map((table) => [
			table,
			misplacedRows(
				batchId,
				table,
				scope.sourceOrgId,
				table === "student" ? STAYS_AT_CENTER : undefined,
			),
		]),
	);

/** Dòng sinh ra ở trung tâm, thuộc lớp đã trả, mà còn ở lại đó, theo bảng. */
const newRowsNotReturned = (ctx: SplitContext) =>
	Object.fromEntries(
		MOVING_TABLES.map((table) => [
			table,
			count(
				table,
				"c",
				sql`c.org_id = ${ctx.scope.targetOrgId} AND ${newRowGoesHome(ctx, table, sql.raw("c"))}`,
			),
		]),
	);

/** Mọi dòng chưa về nhà sau khi hoàn tác, để ghi lại lúc mở khóa mà chưa đối chiếu. */
export async function countRowsNotReturned(
	db: Db,
	batch: MergeBatch,
): Promise<{ table: string; rows: number }[]> {
	const ctx = contextOf(batch);
	const { moved, added } = await readScalars(db, {
		moved: movedRowsNotReturned(ctx),
		added: newRowsNotReturned(ctx),
	});
	return MOVING_TABLES.map((table) => ({
		table,
		rows: Number(moved[table] ?? 0) + Number(added[table] ?? 0),
	})).filter(({ rows }) => rows > 0);
}

/** Các ô của liên kết ngân hàng phải trở về như trước khi gộp, và tên để hiện. */
const BANK_CELLS: Readonly<Record<string, string>> = {
	status: "Trạng thái liên kết",
	account_number: "Số tài khoản",
	va_code: "Mã tài khoản ảo",
	past_bank_account_xids: "Danh sách tài khoản cũ",
};

/**
 * Các ô của liên kết ngân hàng còn y như lần gộp để lại. Khi giáo viên tự hủy hay đổi
 * liên kết, ứng dụng giữ số tài khoản cũ trong danh sách đã dùng; không có dấu đó thì
 * liên kết chưa từng được trả lại, và tiền vào tài khoản ấy không về đúng nơi. Mã tài
 * khoản ảo thì khác: màn hình cho để trống, nên khi đúng tài khoản cũ đã trở lại thì ô
 * trống đó là do giáo viên.
 */
function bankCellsNotReturned({ batchId, scope }: SplitContext): SQL {
	const normalized = (account: SQL) =>
		sql`lower(replace(replace(${account}, ' ', ''), '-', ''))`;
	const oldAccount = sql`(SELECT ${normalized(sql`e.old_value`)} FROM org_merge_ledger e WHERE e.batch_id = ${batchId} AND e.table_name = 'org_bank_link' AND e.row_id = ${scope.sourceOrgId} AND e.field = 'account_number')`;
	const givenUp = sql`coalesce(${oldAccount} IN (SELECT lower(past.value) FROM org_bank_link link JOIN json_each(link.past_bank_account_xids) past WHERE link.org_id = ${scope.sourceOrgId}), 0)`;
	const isOldAccount = sql`${normalized(sql`l.account_number`)} IS ${oldAccount}`;
	const current = sql.join(
		Object.keys(BANK_CELLS).map(
			(field) => sql`WHEN ${literal(field)} THEN l.${sql.identifier(field)}`,
		),
		sql` `,
	);
	return sql`(SELECT count(*) FROM org_merge_ledger cell LEFT JOIN org_bank_link l ON l.org_id = cell.row_id
		WHERE cell.batch_id = ${batchId} AND cell.table_name = 'org_bank_link' AND cell.row_id = ${scope.sourceOrgId} AND cell.field IN (${sql.join(Object.keys(BANK_CELLS).map(literal), sql`, `)})
			AND (l.org_id IS NULL OR (CASE cell.field ${current} END IS cell.new_value AND NOT ${givenUp} AND NOT (cell.field = 'va_code' AND ${isOldAccount}))))`;
}

export async function verifySplit(
	db: Db,
	batch: MergeBatch,
	now: Date,
	accepted: readonly OrgMergeAcceptedChange[] = [],
): Promise<Settlement> {
	const ctx = contextOf(batch);
	const { id: batchId, scope } = batch;
	const { sourceOrgId, targetOrgId } = scope;
	const t = sql.raw("t");
	const merge = await mergePlanOf(db, batch, now);
	const metrics = metricsOf(ctx, "split");
	const { added } = await readBankReturn(db, batchId, targetOrgId);
	const changedBankCells = sql.join(
		Object.keys(BANK_CELLS).map((field) => {
			const now = sql`(SELECT l.${sql.identifier(field)} FROM org_bank_link l WHERE l.org_id = ${sourceOrgId})`;
			// Mã tài khoản ảo thuộc về một tài khoản: liên kết lại số khác thì là mã khác, dù
			// ô đó vẫn trống như trước.
			const owner =
				field === "va_code"
					? sql` || '@' || coalesce((SELECT l.account_number FROM org_bank_link l WHERE l.org_id = ${sourceOrgId}), '')`
					: sql``;
			return sql`SELECT ${literal(field)} || '=' || coalesce(${now}, '')${owner} AS id WHERE ${inLedger(batchId, "org_bank_link", sql`${sourceOrgId}`, field)} AND ${now} IS NOT ${ledgerValue(batchId, "org_bank_link", sql`${sourceOrgId}`, field, "old_value")}`;
		}),
		sql` UNION ALL `,
	);
	const values = await readScalars(db, {
		misplaced: movedRowsNotReturned(ctx),
		leftBehind: newRowsNotReturned(ctx),
		homeToCenter: crossingReferences(sourceOrgId, targetOrgId),
		centerToHome: crossingReferences(targetOrgId, sourceOrgId),
		notRestored: Object.fromEntries(
			[
				...returnedCells(ctx, merge).filter(
					({ table }) => !/^(credit_wallet|org_bank_link)$/.test(table),
				),
				{ table: "membership", field: "role", where: undefined },
			].map(({ table, field, where }) => {
				const t = tableName(table);
				const rowId = rowIdOf(table, t);
				// Quy tắc khảo sát đã được bật lại rồi mới tắt thì không phải là chưa trả;
				// `surveys:enabled-rules` thấy việc đó và nói ai có thể đã làm.
				const changedSince =
					`${table}.${field}` === "feedback_trigger_rule.enabled"
						? sql` AND NOT ${ruleWasReturnedOn(batchId, rowId)}`
						: sql``;
				return [
					`${table}.${field}`,
					sql`(SELECT count(*) FROM ${t} WHERE ${rowId} IN ${ledgerRowIds(batchId, table, field, "update")} AND ${t}.${sql.identifier(field)} IS ${ledgerValue(batchId, table, rowId, field, "new_value")}${where ? sql` AND ${where}` : sql``}${changedSince})`,
				];
			}),
		),
		notRemoved: Object.fromEntries(
			removedTables(merge).map((table) => {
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
			// Dấu "của riêng" còn ở trung tâm trong khi nội dung đã về.
			owners: sql`(SELECT count(*) FROM prompt_owner o WHERE o.org_id = ${targetOrgId} AND (${sql.join(
				PRIVATE_KINDS.map(
					(kind) =>
						sql`(o.kind = ${literal(kind)} AND EXISTS (SELECT 1 FROM ${tableName(privateTable(kind))} item WHERE item.id = o.item_id AND item.org_id = ${sourceOrgId}))`,
				),
				sql` OR `,
			)}))`,
			ownersLost: sql`(SELECT count(*) FROM org_merge_ledger e WHERE e.batch_id = ${batchId} AND e.table_name = 'prompt_owner' AND e.field IN ('org_id', 'undo:org_id')
				AND NOT EXISTS (SELECT 1 FROM org_merge_ledger made WHERE made.batch_id = e.batch_id AND made.table_name = 'prompt_owner' AND made.row_id = e.row_id AND made.field = '')
				AND NOT EXISTS (SELECT 1 FROM prompt_owner o WHERE o.kind = json_extract(e.row_id, '$[0]') AND o.item_id = json_extract(e.row_id, '$[1]'))
				AND (${sql.join(
					PRIVATE_KINDS.map(
						(kind) =>
							sql`(json_extract(e.row_id, '$[0]') = ${literal(kind)} AND EXISTS (SELECT 1 FROM ${tableName(privateTable(kind))} item WHERE item.id = json_extract(e.row_id, '$[1]')))`,
					),
					sql` OR `,
				)}))`,
		},
		bank: {
			// Liên kết phải đúng như trước khi gộp, và số cũ không còn ở trung tâm.
			sourceLink: sql`(SELECT count(*) FROM (${changedBankCells}))`,
			formerAccounts: sql`(SELECT count(*) FROM org_bank_link l, json_each(l.past_bank_account_xids) past WHERE l.org_id = ${targetOrgId} AND past.value IN (SELECT value FROM json_each(${JSON.stringify(added)})))`,
		},
		metrics: Object.fromEntries(
			Object.entries(metrics).map(([name, { value }]) => [name, value]),
		),
		bankCells: { notReturned: bankCellsNotReturned(ctx) },
		watched: watchedCellQueries(ctx, "split"),
		recorded: {
			split: sql`(SELECT json_extract(counts_json, '$.split') FROM org_merge_batch WHERE id = ${batchId})`,
		},
	});
	const { metrics: found, watched, recorded, bankCells, ...checks } = values;
	return settle(
		db,
		[
			...collectDifferences(Object.entries(checks)).map((difference) =>
				// Giáo viên đã được mở khóa thì có thể đã tự liên kết lại ngân hàng.
				difference.check === "bank:sourceLink"
					? {
							...difference,
							rowsBehind: changedBankCells,
							acceptable:
								isInUse(ctx, "split") && Number(bankCells.notReturned) === 0,
							examplesOf: async (_db: Db, rowIds: readonly string[]) =>
								rowIds.map(
									(id) => BANK_CELLS[id.slice(0, id.indexOf("="))] ?? "",
								),
						}
					: difference,
			),
			...differencesSinceMove(ctx, "split", metrics, {
				recorded: recorded.split,
				metrics: found,
				watched,
			}),
		],
		accepted,
		{
			inUse: isInUse(ctx, "split"),
			held: heldIn(batch.countsJson, "split"),
		},
	);
}
