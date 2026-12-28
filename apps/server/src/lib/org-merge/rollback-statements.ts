import { creditUsageLog } from "@teacher-os/db/schema/credit-wallet";
import { orgMergeBatch, orgMergeLedger } from "@teacher-os/db/schema/org-merge";
import { type SQL, sql } from "drizzle-orm";
import type { Db } from "../../app";
import {
	type MergePlan,
	oneTimeChanges,
	repeatableChanges,
	rowInserts,
	ruleKeySql,
} from "./apply-changes";
import type { BankReturn } from "./bank-accounts";
import { metricsOf, recordMetrics } from "./integrity";
import { inventoryOf } from "./inventory";
import {
	guard,
	inLedger,
	ledgerInsert,
	ledgerRowIds,
	ledgerValue,
	type MergeStatement,
	tableName,
	updateColumns,
	writeCells,
} from "./ledger-statements";
import { NO_CHECK } from "./merge-batch";
import { buildSweepStatements } from "./merge-statements";
import { PRIVATE_KINDS, privateTable } from "./private-content";
import { MOVING_TABLES, rowIdOf, rowMatches } from "./row-selection";
import { ruleOf } from "./rules";
import {
	CLONES,
	type CloneRule,
	HOME_RULES,
	SPLIT_LINKS,
	type SplitLink,
} from "./split-rules";
import {
	GOES_HOME,
	HOME_ORDER,
	isAt,
	isKeptLateCopy,
	mayBeHome,
	mayCross,
	newRowGoesHome,
	orgOfSide,
	otherSide,
	parentIsAt,
	parentTable,
	referenceAfterRestore,
	SIDES,
	type Side,
	type SplitContext,
	STAYS_AT_CENTER,
} from "./split-sides";
import {
	activeField,
	historyField,
	recordStudentCopies,
	recordStudentsWhoStay,
	secondHistoryField,
	studentAtSide,
} from "./split-students";
import { constant, literal } from "./sql-constant";
import { studentCopyValues } from "./student-copies";
import { recomputeSweptInvoices } from "./swept-invoices";
import { recordWatchedCells } from "./watched-cells";

export interface RollbackPlan extends SplitContext {
	/** Lần gộp như lúc nó được chạy; dùng để biết những ô và dòng nào đã đổi. */
	merge: MergePlan;
	bank: BankReturn;
	/**
	 * Lần gộp chưa được đối chiếu nên có thể còn dòng ghi muộn ở nơi cũ. Chúng được
	 * chuyển nốt rồi trả về cùng cả lô, để mọi khóa trùng chỉ có một cách giải quyết.
	 */
	sweepFirst?: boolean;
	/** Học viên mới sẽ rời trung tâm mà người duyệt đã thấy tên. */
	approvedLeaving?: readonly string[];
	performedBy: string | null;
	now: Date;
}

/** Tiền tố của các ô do việc tách ngược ghi thêm vào sổ. */
const UNDO = "undo:";
const undoField = (column: string): string => `${UNDO}${column}`;
const cloneField = (side: Side): string => `clone:${side}`;

const col = (t: SQL, column: string): SQL =>
	sql`${t}.${sql.identifier(column)}`;

/** Lý do phải dừng, tính lại ngay trong giao dịch ghi. */
export type RollbackChecks = readonly { code: string; count: SQL }[];

/**
 * Lô tách ngược. Thứ tự giống lúc gộp: kiểm điều kiện, ghi sổ khi dữ liệu còn
 * nguyên, rồi mới đổi dữ liệu theo sổ.
 */
export function buildRollbackStatements(
	db: Db,
	plan: RollbackPlan,
	checks: RollbackChecks,
): MergeStatement[] {
	const { batchId } = plan;
	return [
		...stateGuards(db, plan, "IN ('applied', 'verified')"),
		...(plan.sweepFirst ? buildSweepStatements(db, plan.merge) : []),
		...plan.bank.read.map((link) =>
			guard(
				db,
				batchId,
				"bank-link-changed",
				sql`NOT EXISTS (SELECT 1 FROM org_bank_link l WHERE l.org_id = ${link.orgId} AND l.past_bank_account_xids = ${link.pastBankAccountXids})`,
			),
		),
		...planningNotes(db, plan),
		...checkGuards(db, batchId, checks),
		guard(
			db,
			batchId,
			"more-students-leave",
			sql`EXISTS (SELECT 1 FROM org_merge_ledger WHERE batch_id = ${batchId} AND table_name = 'student' AND field = ${literal(GOES_HOME)} AND row_id NOT IN (SELECT value FROM json_each(${JSON.stringify(plan.approvedLeaving ?? [])})))`,
		),
		...separation(db, plan),
		...restoredCells(db, plan),
		...removeInsertedRows(db, plan),
		...returnBankAccounts(db, plan),
		...returnCredits(db, plan),
		{
			purpose: "write",
			table: "org_merge_batch",
			query: db
				.update(orgMergeBatch)
				.set({
					status: "rolled_back",
					rolledBackAt: plan.now,
					settleFrom: null,
					...NO_CHECK,
				})
				.where(sql`id = ${batchId}`),
		},
		...recordMetrics(db, plan, "split", metricsOf(plan, "split")),
		...recordWatchedCells(db, plan, "split"),
	];
}

/**
 * Chỉ ghi chú vào sổ: dòng nào sẽ về, nội dung nào phải sao. Các con số xem trước
 * đọc từ ghi chú này, nên giống hệt lúc tách thật. Không dữ liệu nào đổi.
 */
export function buildPreviewStatements(
	db: Db,
	ctx: SplitContext,
): MergeStatement[] {
	return [
		statusGuard(db, ctx, "IN ('applied', 'verified')"),
		...planningNotes(db, ctx),
	];
}

function planningNotes(db: Db, ctx: SplitContext): MergeStatement[] {
	return [
		// Ghi chú của lần xem trước đã cũ; lô chưa tách nên chưa ghi chú nào được
		// dùng để đổi dữ liệu.
		{
			purpose: "ledger",
			table: "org_merge_ledger",
			query: db
				.delete(orgMergeLedger)
				.where(
					sql`batch_id = ${ctx.batchId} AND (field LIKE 'undo:%' OR field LIKE 'clone:%' OR field LIKE 'live:%')`,
				),
		},
		recordStudentsWhoStay(db, ctx),
		...recordNewRows(db, ctx),
		...recordClones(db, ctx),
	];
}

/** Ô ghi mã của lượt trả nốt đang chạy. */
const SWEEP_RUN = "undo:sweep";

/**
 * Bỏ ghi chú của một lượt trả nốt chưa ghi dữ liệu: dòng còn ở trung tâm, và bản sao
 * chưa được tạo.
 */
export function forgetPendingNotes(
	db: Db,
	ctx: SplitContext,
): MergeStatement[] {
	const forget = (table: string, where: SQL): MergeStatement => ({
		purpose: "ledger",
		table: "org_merge_ledger",
		query: db
			.delete(orgMergeLedger)
			.where(
				sql`batch_id = ${ctx.batchId} AND table_name = ${table} AND ${where}`,
			),
	});
	const t = sql.raw("t");
	const rowId = sql.raw("org_merge_ledger.row_id");
	return [
		forget("org_merge_batch", sql`field = ${SWEEP_RUN}`),
		...HOME_ORDER.map((table) =>
			forget(
				table,
				sql`field = ${GOES_HOME} AND EXISTS (SELECT 1 FROM ${tableName(table)} t WHERE ${rowMatches(table, t, rowId)} AND t.org_id = ${ctx.scope.targetOrgId})`,
			),
		),
		...["student", ...CLONES.map(({ table }) => table)].map((table) =>
			forget(
				table,
				sql`(field LIKE 'clone:%' OR field LIKE 'live:%') AND NOT EXISTS (SELECT 1 FROM ${tableName(table)} made WHERE made.id = org_merge_ledger.new_value)`,
			),
		),
	];
}

/** Lượt trả nốt `runId` vẫn là lượt mới nhất. */
export const sweepIsMine = (batchId: string, runId: string): SQL =>
	sql`EXISTS (SELECT 1 FROM org_merge_ledger run WHERE run.batch_id = ${batchId} AND run.table_name = 'org_merge_batch' AND run.row_id = ${batchId} AND run.field = ${literal(SWEEP_RUN)} AND run.new_value = ${runId})`;

function startSweep(db: Db, batchId: string, runId: string): MergeStatement {
	return ledgerInsert(db, batchId, "org_merge_batch", {
		rowId: sql`${batchId}`,
		field: literal(SWEEP_RUN),
		action: "update",
		oldValue: sql`NULL`,
		newValue: sql`${runId}`,
		from: sql``,
	});
}

/**
 * Trả nốt dòng ghi muộn, theo từng lô nhỏ. Hai lô đầu chỉ ghi chú vào sổ, lô cuối đổi
 * dữ liệu; mỗi lô là một phần của lô tách ngược đã chạy xong, nên không lô nào quá
 * thời gian của D1. Dừng ở giữa thì lượt sau bỏ ghi chú dở và làm lại từ đầu.
 *
 * `runId`: hai lượt chạy cùng lúc thì lượt bắt đầu trước dừng lại, vì ghi chú của nó
 * đã bị lượt sau bỏ.
 */
export function rollbackSweepSteps(
	db: Db,
	plan: RollbackPlan,
	checks: RollbackChecks,
	runId: string,
): MergeStatement[][] {
	const metrics = metricsOf(plan, "split");
	const step = (statements: MergeStatement[], owned = true) => [
		...stateGuards(db, plan, "= 'rolled_back'"),
		...(owned
			? [
					guard(
						db,
						plan.batchId,
						"sweep-replaced",
						sql`NOT ${sweepIsMine(plan.batchId, runId)}`,
					),
				]
			: []),
		...statements,
	];
	const write = [
		recomputeSweptInvoices(db, plan.batchId, {
			transactionsIn: plan.scope.targetOrgId,
			invoicesIn: plan.scope.sourceOrgId,
		}),
		...recordMetrics(db, plan, "split", metrics, "-"),
		...separation(db, plan),
		...recordMetrics(db, plan, "split", metrics, "+"),
		...recordWatchedCells(db, plan, "split"),
	];
	return [
		step(
			[
				...forgetPendingNotes(db, plan),
				startSweep(db, plan.batchId, runId),
				...recordNewRows(db, plan),
			],
			false,
		),
		step(recordClones(db, plan)),
		step([...checkGuards(db, plan.batchId, checks), ...write]),
	];
}

function stateGuards(
	db: Db,
	plan: RollbackPlan,
	status: string,
): MergeStatement[] {
	const { batchId, teacherUserId } = plan;
	return [
		statusGuard(db, plan, status),
		guard(
			db,
			batchId,
			"teacher-not-locked",
			sql`NOT EXISTS (SELECT 1 FROM user_write_lock l WHERE l.user_id = ${teacherUserId} AND l.batch_id = ${batchId})`,
		),
	];
}

const statusGuard = (
	db: Db,
	{ batchId }: SplitContext,
	status: string,
): MergeStatement =>
	guard(
		db,
		batchId,
		"wrong-status",
		sql`NOT EXISTS (SELECT 1 FROM org_merge_batch b WHERE b.id = ${batchId} AND b.status ${sql.raw(status)})`,
	);

const checkGuards = (
	db: Db,
	batchId: string,
	checks: RollbackChecks,
): MergeStatement[] =>
	checks.map(({ code, count }) => guard(db, batchId, code, sql`${count} > 0`));

/** Đưa mọi dòng về đúng bên và nối lại các liên kết bị cắt. */
function separation(db: Db, plan: RollbackPlan): MergeStatement[] {
	return [
		...recordLinks(db, plan),
		...insertStudentCopies(db, plan),
		...insertClones(db, plan),
		// Khóa trùng nhường chỗ trước, để khóa duy nhất không từ chối việc đổi mã.
		...YIELDING_CELLS.map(({ table, column }) =>
			writeCells(
				db,
				plan.batchId,
				{ table, field: column },
				{ entry: undoField(column) },
			),
		),
		...MOVING_TABLES.map((table) => {
			const t = tableName(table);
			const rowId = rowIdOf(table, t);
			const noted = (field: string) =>
				inLedger(plan.batchId, table, rowId, field);
			// Hồ sơ giữ lịch sử do lượt quét lúc gộp tạo ra về cùng dòng nó đang giữ.
			const extra =
				table === "student"
					? sql` OR ${noted("")}) AND NOT ${noted(STAYS_AT_CENTER)}`
					: sql`)`;
			return updateColumns(
				db,
				table,
				{ org_id: sql`${plan.scope.sourceOrgId}` },
				sql`${t}.org_id = ${plan.scope.targetOrgId} AND ${mayBeHome(plan, table, t)} AND (${noted("org_id")} OR ${noted(GOES_HOME)}${extra}`,
			);
		}),
		...linkCells().map(({ table, column }) =>
			writeCells(
				db,
				plan.batchId,
				{ table, field: column },
				{ entry: undoField(column) },
			),
		),
	];
}

/** Dòng sinh ra sau khi gộp mà thuộc về phần được trả lại. */
function recordNewRows(db: Db, ctx: SplitContext): MergeStatement[] {
	const { sourceOrgId, targetOrgId } = ctx.scope;
	return HOME_ORDER.filter((table) => HOME_RULES[table]?.type !== "stays").map(
		(table) => {
			const t = tableName(table);
			return ledgerInsert(db, ctx.batchId, table, {
				rowId: rowIdOf(table, t),
				field: literal(GOES_HOME),
				action: "update",
				oldValue: sql`${t}.org_id`,
				newValue: sql`${sourceOrgId}`,
				from: sql`FROM ${t} WHERE ${t}.org_id = ${targetOrgId} AND ${newRowGoesHome(ctx, table, t)}`,
			});
		},
	);
}

/* ---------- Bản sao ---------- */

const newId = sql.raw("lower(hex(randomblob(16)))");

interface Link {
	table: string;
	column: string;
	parent: string;
	type: SplitLink;
}

export const LINKS: readonly Link[] = Object.entries(SPLIT_LINKS).map(
	([name, type]) => {
		const [table = "", column = ""] = name.split(".");
		return { table, column, parent: parentTable(table, column), type };
	},
);

const cloneRuleOf = (table: string): CloneRule | undefined =>
	CLONES.find((rule) => rule.table === table);

/** Mã bản sao ở `side` của một dòng, hoặc chính mã đó khi không cần sao. */
function atSide(
	{ batchId }: SplitContext,
	parent: string,
	id: SQL,
	side: Side,
): SQL {
	return sql`coalesce((SELECT made.new_value FROM org_merge_ledger made WHERE made.batch_id = ${constant(batchId)} AND made.table_name = ${literal(parent)} AND made.row_id = ${id} AND made.field = ${literal(cloneField(side))}), ${id})`;
}

const recordClone = (
	db: Db,
	plan: SplitContext,
	table: string,
	side: Side,
	id: SQL,
	from: SQL,
): MergeStatement =>
	ledgerInsert(db, plan.batchId, table, {
		rowId: id,
		field: literal(cloneField(side)),
		action: "insert",
		oldValue: sql`NULL`,
		newValue: newId,
		from: sql`${from} GROUP BY ${id}`,
	});

function recordClones(db: Db, plan: SplitContext): MergeStatement[] {
	const c = sql.raw("c");
	const content = SIDES.flatMap((side) => [
		// Nội dung mà dòng ở bên này đang dùng còn bản gốc sẽ ở bên kia.
		...LINKS.filter(({ type }) => type === "clone").map(
			({ table, column, parent }) => {
				const direct = referenceAfterRestore(plan, table, c, column);
				const inside = cloneRuleOf(parent)?.inside;
				// Dòng con không tự đứng một mình: sao chép cả nội dung chứa nó.
				const [root, id] = inside
					? [
							parentTable(parent, inside),
							sql`(SELECT held.${sql.identifier(inside)} FROM ${tableName(parent)} held WHERE held.id = ${direct})`,
						]
					: [parent, direct];
				return recordClone(
					db,
					plan,
					root,
					side,
					id,
					sql`FROM ${tableName(table)} c WHERE ${linkIsUsed(table, column, c)} AND ${mayCross(plan, table, c, column, side)} AND ${parentIsAt(plan, table, c, column, otherSide(side))} AND ${isAt(plan, table, c, side)}`,
				);
			},
		),
		...CLONES.flatMap(({ table, inside }) => {
			if (!inside) return [];
			const root = parentTable(table, inside);
			const parts = sql`FROM org_merge_ledger e JOIN ${tableName(table)} c ON c.${sql.identifier(inside)} = e.row_id
				WHERE e.batch_id = ${plan.batchId} AND e.table_name = ${literal(root)} AND e.field = ${literal(cloneField(side))}`;
			return [
				recordClone(db, plan, table, side, sql`c.id`, parts),
				// Nội dung mà bản sao dùng tới, như đề nằm trong một bài test.
				...LINKS.filter(
					(link) => link.table === table && link.type === "clone",
				).map(({ column, parent }) =>
					recordClone(
						db,
						plan,
						parent,
						side,
						col(c, column),
						sql`${parts} AND ${linkIsUsed(table, column, c)} AND ${parentIsAt(plan, table, c, column, otherSide(side))}`,
					),
				),
			];
		}),
	]);
	return [...recordStudentCopies(db, plan), ...content];
}

/** Cột chỉ là tham chiếu khi thỏa điều kiện của quy tắc. */
function linkIsUsed(table: string, column: string, t: SQL): SQL {
	const reference = ruleOf(table).references?.[column];
	const filled = sql`coalesce(${col(t, column)}, '') <> ''`;
	return reference?.type === "together" && reference.when
		? sql`${filled} AND ${reference.when(t)}`
		: filled;
}

const LIBRARY_COPIES: ReadonlySet<string> = new Set([
	"assignment_prompt",
	"assignment_test",
]);

/** Đường đăng nhập chỉ thuộc về một hồ sơ ở mỗi nơi. */
const emailIsTaken = (plan: RollbackPlan, side: Side, email: SQL): SQL =>
	sql`EXISTS (SELECT 1 FROM student other WHERE other.org_id = ${constant(orgOfSide(side, plan))} AND trim(other.email) <> '' AND lower(trim(other.email)) = lower(trim(${email})))`;

function insertStudentCopies(db: Db, plan: RollbackPlan): MergeStatement[] {
	const c = sql.raw("c");
	const id = sql.raw("e.new_value");
	return SIDES.flatMap((side) =>
		[historyField(side), secondHistoryField(side), activeField(side)].map(
			(field): MergeStatement => ({
				purpose: "write",
				table: "student",
				query: db.insert(inventoryOf("student").table).select(
					sql`SELECT ${sql.join(
						studentCopyValues(c, {
							id,
							orgId: orgOfSide(side, plan),
							email: sql`(CASE WHEN ${emailIsTaken(plan, side, sql.raw("c.email"))} THEN '' ELSE c.email END)`,
							history: sql.raw(field === activeField(side) ? "0" : "1"),
						}),
						sql`, `,
					)} FROM student c JOIN org_merge_ledger e ON e.row_id = c.id
						WHERE e.batch_id = ${plan.batchId} AND e.table_name = 'student' AND e.field = ${literal(field)}
							AND NOT EXISTS (SELECT 1 FROM student made WHERE made.id = ${id})`,
				),
			}),
		),
	);
}

function insertClones(db: Db, plan: RollbackPlan): MergeStatement[] {
	const c = sql.raw("c");
	return SIDES.flatMap((side) =>
		CLONES.flatMap((rule) => {
			const { table, inside, kind, cleared = [], renamed } = rule;
			const id = sql`e.new_value`;
			const value = (column: string): SQL => {
				if (column === "id") return id;
				if (column === "org_id") return sql`${orgOfSide(side, plan)}`;
				if (cleared.includes(column)) return sql`NULL`;
				// Bản sao không được giành chỗ của bản thư viện ở nơi nhận.
				if (column === "library_ref" && LIBRARY_COPIES.has(table)) {
					return sql`(c.library_ref || '@superseded:' || ${id})`;
				}
				if (column === renamed) {
					return sql`(${col(c, column)} || ' (' || substr(${id}, 1, 6) || ')')`;
				}
				const isLink =
					column === inside || SPLIT_LINKS[`${table}.${column}`] === "clone";
				return isLink
					? atSide(plan, parentTable(table, column), col(c, column), side)
					: col(c, column);
			};
			const copied = sql`FROM ${tableName(table)} c JOIN org_merge_ledger e ON e.row_id = c.id
				WHERE e.batch_id = ${plan.batchId} AND e.table_name = ${literal(table)} AND e.field = ${literal(cloneField(side))}`;
			const statements: MergeStatement[] = [
				{
					purpose: "write",
					table,
					query: db
						.insert(inventoryOf(table).table)
						.select(
							sql`SELECT ${sql.join(
								inventoryOf(table).columns.map(value),
								sql`, `,
							)} ${copied} AND NOT EXISTS (SELECT 1 FROM ${tableName(table)} made WHERE made.id = ${id})`,
						),
				},
			];
			if (kind && side === "center") {
				statements.push(ownClones(db, kind, copied));
			}
			return statements;
		}),
	);
}

/** Nội dung riêng thì bản sao ở trung tâm cũng là nội dung riêng. */
function ownClones(
	db: Db,
	kind: NonNullable<CloneRule["kind"]>,
	copied: SQL,
): MergeStatement {
	return {
		purpose: "write",
		table: "prompt_owner",
		query: db
			.insert(inventoryOf("prompt_owner").table)
			.select(
				sql`SELECT o.kind, e.new_value, o.org_id, o.owner_user_id, o.class_id, o.shared_at, o.shared_by, o.created_at
					FROM prompt_owner o JOIN (SELECT e.row_id, e.new_value ${copied}) e ON e.row_id = o.item_id
					WHERE o.kind = ${literal(kind)} AND o.shared_at IS NULL`,
			)
			.onConflictDoNothing(),
	};
}

/* ---------- Liên kết ---------- */

const DISPATCH = "feedback_dispatch";
const RULE = "feedback_trigger_rule";
const FOLDER = "material_folder";
const NOTIFICATION = "teacher_notification";
const TOKEN = "mcp_token";
const PROMPT_OWNER = "prompt_owner";

/**
 * Khóa của dòng mới về nhà nhường chỗ cho dòng đã có ở đó, hoặc sắp trở lại đó với
 * giá trị cũ. Cùng cách với lúc gộp.
 */
const HOME_KEYS: readonly {
	table: string;
	column: string;
	give: (t: SQL) => SQL;
	when?: (t: SQL) => SQL;
}[] = [
	...["notification_record", NOTIFICATION].map((table) => ({
		table,
		column: "idempotency_key",
		give: (t: SQL) => sql`(${t}.idempotency_key || ':' || ${t}.id)`,
	})),
	{
		table: DISPATCH,
		column: "manual_dedupe_key",
		give: (t) => sql`(${t}.manual_dedupe_key || ':' || ${t}.id)`,
		when: (t) => sql`${t}.status = 'pending'`,
	},
	...["assignment_prompt", "assignment_test"].map((table) => ({
		table,
		column: "library_ref",
		give: (t: SQL) => sql`(${t}.library_ref || '@superseded:' || ${t}.id)`,
	})),
	{ table: "study_pack", column: "source_pack_id", give: () => sql`NULL` },
	{ table: "student", column: "email", give: () => sql`''` },
];

const YIELDING_CELLS = HOME_KEYS.map(({ table, column }) => ({
	table,
	column,
}));

/** Giá trị của một ô sau khi sổ được trả lại. */
function restoredValue(
	{ batchId }: SplitContext,
	table: string,
	t: SQL,
	column: string,
): SQL {
	const id = sql`${t}.id`;
	const current = col(t, column);
	return sql`(CASE WHEN ${inLedger(batchId, table, id, column)} AND ${current} IS ${ledgerValue(batchId, table, id, column, "new_value")} THEN ${ledgerValue(batchId, table, id, column, "old_value")} ELSE ${current} END)`;
}

/**
 * Một dòng khác `t` giữ `key` sau khi sổ được trả lại: nó đang mang khóa đó, hoặc
 * khóa của nó đã đổi lúc gộp và sắp trở lại là `key`. Dòng đang mang khóa được tìm
 * bằng chỉ mục. Khóa của các dòng đã đổi được tính một lần cho cả câu lệnh: hỏi lại
 * từng dòng đã đổi cho mỗi dòng đang xét thì công việc tăng theo bình phương.
 */
function keyIsTaken(
	ctx: SplitContext,
	table: string,
	column: string,
	t: SQL,
	key: SQL,
): SQL {
	const other = sql.raw("other");
	const changed = ledgerRowIds(ctx.batchId, table, column, "update");
	const restored = restoredValue(ctx, table, other, column);
	const returning = sql`SELECT ${restored} FROM ${tableName(table)} other WHERE other.id IN ${changed}`;
	const returnsHere = sql`(${t}.id IN ${changed} AND ${restoredValue(ctx, table, t, column)} IS ${key})`;
	return sql`(EXISTS (SELECT 1 FROM ${tableName(table)} other WHERE ${col(other, column)} = ${key} AND other.id <> ${t}.id AND ${restored} = ${key})
		OR ${key} IN (${returning} GROUP BY 1 HAVING count(*) > 1)
		OR (NOT ${returnsHere} AND ${key} IN (${returning})))`;
}

/** Các ô mà việc tách ngược ghi giá trị mới, ngoài những ô trả về từ sổ. */
function linkCells(): { table: string; column: string }[] {
	return [
		...LINKS.map(({ table, column }) => ({ table, column })),
		{ table: DISPATCH, column: "auto_dedupe_key" },
		{ table: RULE, column: "uniqueness_key" },
		{ table: RULE, column: "enabled" },
		{ table: FOLDER, column: "name" },
		{ table: NOTIFICATION, column: "read_at" },
		{ table: TOKEN, column: "revoked_at" },
		{ table: PROMPT_OWNER, column: "org_id" },
	];
}

function linkValue(
	plan: RollbackPlan,
	{ table, column, parent, type }: Link,
	t: SQL,
	side: Side,
): SQL {
	if (type === "student") return studentAtSide(plan, table, t, side);
	const reference = referenceAfterRestore(plan, table, t, column);
	return type === "clone"
		? atSide(plan, parent, reference, side)
		: sql`(CASE WHEN ${parentIsAt(plan, table, t, column, otherSide(side))} THEN NULL ELSE ${reference} END)`;
}

/** Token còn dùng được mà giáo viên đã tạo ở trung tâm. */
export const liveCenterTokens = (
	{ scope, teacherUserId }: SplitContext,
	t: SQL,
): SQL =>
	sql`${t}.user_id = ${constant(teacherUserId)} AND ${t}.org_id = ${constant(scope.targetOrgId)} AND ${t}.revoked_at IS NULL`;

function recordLinks(db: Db, plan: RollbackPlan): MergeStatement[] {
	const recordCell = (
		table: string,
		column: string,
		value: SQL,
		where: SQL,
	): MergeStatement => {
		const t = tableName(table);
		return ledgerInsert(db, plan.batchId, table, {
			rowId: rowIdOf(table, t),
			field: literal(undoField(column)),
			action: "update",
			oldValue: col(t, column),
			newValue: value,
			from: sql`FROM ${t} WHERE ${where} AND ${col(t, column)} IS NOT ${value}`,
		});
	};
	const linkStatements = LINKS.flatMap((link) =>
		SIDES.map((side) => {
			const t = tableName(link.table);
			return recordCell(
				link.table,
				link.column,
				linkValue(plan, link, t, side),
				sql`${linkIsUsed(link.table, link.column, t)} AND ${mayCross(plan, link.table, t, link.column, side)} AND ${isAt(plan, link.table, t, side)}`,
			);
		}),
	);

	const dispatch = tableName(DISPATCH);
	const originalRule = referenceAfterRestore(
		plan,
		DISPATCH,
		dispatch,
		"trigger_rule_id",
	);
	const autoKey = (rule: SQL) =>
		sql`('auto:' || ${rule} || ':' || ${dispatch}.enrollment_id)`;
	const folder = tableName(FOLDER);
	const notification = tableName(NOTIFICATION);
	const token = tableName(TOKEN);
	const readAt = sql`(SELECT seen.read_at FROM teacher_notification_read seen WHERE seen.notification_id = ${notification}.id AND seen.user_id = ${plan.teacherUserId} AND seen.read_at >= ${plan.appliedAt.getTime()})`;
	const dispatchKey = autoKey(originalRule);
	const promptOwner = tableName(PROMPT_OWNER);
	const ownedAtHome = PRIVATE_KINDS.map(
		(kind) =>
			sql`(${promptOwner}.kind = ${literal(kind)} AND EXISTS (SELECT 1 FROM ${tableName(privateTable(kind))} item WHERE item.id = ${promptOwner}.item_id AND ${isAt(plan, privateTable(kind), sql.raw("item"), "home")}))`,
	);
	const sameDispatchKey = keyIsTaken(
		plan,
		DISPATCH,
		"auto_dedupe_key",
		dispatch,
		dispatchKey,
	);
	return [
		// Dòng đang xét cũng nằm trong tập này, nên trùng nghĩa là có từ hai dòng.
		...HOME_KEYS.map(({ table, column, give, when }) => {
			const t = tableName(table);
			const other = sql.raw("other");
			const key = (value: SQL) =>
				column === "email" ? sql`nullif(lower(trim(${value})), '')` : value;
			return recordCell(
				table,
				column,
				give(t),
				sql`${t}.org_id = ${plan.scope.targetOrgId} AND ${mayBeHome(plan, table, t)} AND ${inLedger(plan.batchId, table, sql`${t}.id`, GOES_HOME)}${when ? sql` AND ${when(t)}` : sql``}
					AND ${key(col(t, column))} IN (SELECT ${key(restoredValue(plan, table, other, column))} FROM ${t} other WHERE ${mayBeHome(plan, table, other)} AND ${isAt(plan, table, other, "home")} GROUP BY 1 HAVING count(*) > 1)`,
			);
		}),
		...linkStatements,
		// Dấu "của riêng" đi cùng nội dung, để lần gộp sau còn nhận ra.
		recordCell(
			PROMPT_OWNER,
			"org_id",
			sql`${plan.scope.sourceOrgId}`,
			sql`${promptOwner}.org_id = ${plan.scope.targetOrgId} AND (${sql.join(ownedAtHome, sql` OR `)}) AND NOT ${inLedger(plan.batchId, PROMPT_OWNER, rowIdOf(PROMPT_OWNER, promptOwner), "")}`,
		),
		// Lượt gửi từ quy tắc theo lớp trở về quy tắc ban đầu, để không gửi lại.
		recordCell(
			DISPATCH,
			"auto_dedupe_key",
			sql`(${dispatchKey} || CASE WHEN ${sameDispatchKey} THEN ':' || ${dispatch}.id ELSE '' END)`,
			sql`${isAt(plan, DISPATCH, dispatch, "home")} AND ${dispatch}.auto_dedupe_key = ${autoKey(col(dispatch, "trigger_rule_id"))}`,
		),
		...SIDES.flatMap((side) => recordRuleKey(plan, side, recordCell)),
		// Thư mục mất thư mục cha lên ngoài cùng, nơi có thể đã có tên này.
		recordCell(
			FOLDER,
			"name",
			sql`(${folder}.name || ' (' || substr(${folder}.id, 1, 6) || ')')`,
			sql`${inLedger(plan.batchId, FOLDER, sql`${folder}.id`, undoField("parent_id"))}`,
		),
		// Không gian riêng chỉ đọc cờ "đã xem" trên chính thông báo.
		recordCell(
			NOTIFICATION,
			"read_at",
			readAt,
			sql`${notification}.read_at IS NULL AND ${readAt} IS NOT NULL AND ${isAt(plan, NOTIFICATION, notification, "home")}`,
		),
		// Token tạo ở trung tâm mang mã trung tâm: về nhà thì giáo viên không còn thấy
		// để thu hồi, nên thu hồi luôn ở đây.
		recordCell(
			TOKEN,
			"revoked_at",
			sql.raw(String(plan.now.getTime())),
			liveCenterTokens(plan, token),
		),
	];
}

/** Khóa chống trùng của quy tắc chứa mã nơi và mã biểu mẫu. */
function recordRuleKey(
	plan: RollbackPlan,
	side: Side,
	recordCell: (
		table: string,
		column: string,
		value: SQL,
		where: SQL,
	) => MergeStatement,
): MergeStatement[] {
	const rule = tableName(RULE);
	const formId = atSide(plan, "feedback_form", sql`${rule}.form_id`, side);
	const formChanges = sql`${formId} <> ${rule}.form_id`;
	const isNewHere =
		side === "home"
			? sql`(${formChanges} OR NOT ${inLedger(plan.batchId, RULE, sql`${rule}.id`, "org_id")})`
			: formChanges;
	const key = ruleKeySql(rule, {
		formId,
		orgId: sql`${orgOfSide(side, plan)}`,
	});
	const rows = sql`${isNewHere} AND ${isAt(plan, RULE, rule, side)}`;
	const taken = keyIsTaken(plan, RULE, "uniqueness_key", rule, key);
	return [
		recordCell(
			RULE,
			"uniqueness_key",
			sql`(${key} || CASE WHEN ${taken} THEN ':' || ${rule}.id ELSE '' END)`,
			rows,
		),
		// Hai quy tắc giống nhau thì học viên nhận khảo sát hai lần.
		recordCell(RULE, "enabled", sql`0`, sql`${rows} AND ${taken}`),
	];
}

/* ---------- Trả ô, gỡ dòng, tiền ---------- */

/**
 * Token MCP đã thu hồi thì không bao giờ sống lại: trong lúc ở trung tâm, người này
 * có thể đã bị ngưng, và lệnh ngưng cũng phải còn hiệu lực với token đó. Giáo viên
 * tạo token mới. Ghi danh chỉ bị gỡ khi trung tâm đã có một ghi danh y hệt, và ghi
 * danh đó về cùng lớp.
 */
const NEVER_RETURNED: ReadonlySet<string> = new Set([
	"mcp_token.revoked_at",
	"enrollment.status",
]);

/** Những ô có cách trả riêng, không trả theo từng ô. */
const RETURNED_SEPARATELY: ReadonlySet<string> = new Set([
	...NEVER_RETURNED,
	"credit_wallet.balance",
	"org_bank_link.past_bank_account_xids",
	"membership.role",
]);

/** Mọi ô mà lần gộp đã đổi, trừ `org_id` của các bảng được chuyển. */
function mergedCells(merge: MergePlan): { table: string; field: string }[] {
	const cells = new Map(
		[...repeatableChanges(merge), ...oneTimeChanges(merge)].map(
			({ table, field }) => [`${table}.${field}`, { table, field }],
		),
	);
	return [...cells.values()];
}

/** Những ô được trả theo sổ, kèm điều kiện khi chỉ một phần số dòng được trả. */
export function returnedCells(
	ctx: SplitContext,
	merge: MergePlan,
): { table: string; field: string; where?: SQL }[] {
	return mergedCells(merge)
		.filter(({ table, field }) => !RETURNED_SEPARATELY.has(`${table}.${field}`))
		.map((cell) => {
			const t = tableName(cell.table);
			// Hồ sơ ở lại trung tâm giữ thông tin mà nó đang có ở đó.
			if (cell.table === "student") {
				return {
					...cell,
					where: sql`student.org_id = ${ctx.scope.sourceOrgId}`,
				};
			}
			const kept = isKeptLateCopy(ctx, cell.table, cell.field, t);
			return kept ? { ...cell, where: sql`NOT ${kept}` } : cell;
		});
}

function restoredCells(db: Db, plan: RollbackPlan): MergeStatement[] {
	const { batchId, teacherUserId, scope } = plan;
	const membership = tableName("membership");
	const membershipId = sql`${membership}.id`;
	return [
		...returnedCells(plan, plan.merge).map(({ where, ...cell }) =>
			writeCells(db, batchId, cell, { to: "old_value", where }),
		),
		// Ở trung tâm, vai trò có thể đã đổi; về nhà thì luôn là vai trò cũ.
		updateColumns(
			db,
			"membership",
			{
				role: sql`(SELECT entry.old_value FROM org_merge_ledger entry WHERE entry.batch_id = ${batchId} AND entry.table_name = 'membership' AND entry.row_id = ${membershipId} AND entry.field = 'role')`,
			},
			sql`${membership}.user_id = ${teacherUserId} AND ${membership}.org_id = ${scope.sourceOrgId} AND ${inLedger(batchId, "membership", membershipId, "role")}`,
		),
		updateColumns(
			db,
			"org_bank_link",
			{
				past_bank_account_xids: sql`(SELECT entry.old_value FROM org_merge_ledger entry WHERE entry.batch_id = ${batchId} AND entry.table_name = 'org_bank_link' AND entry.row_id = ${scope.sourceOrgId} AND entry.field = 'past_bank_account_xids')`,
			},
			sql`org_id = ${scope.sourceOrgId} AND ${inLedger(batchId, "org_bank_link", sql`${scope.sourceOrgId}`, "past_bank_account_xids")}`,
		),
	];
}

/** Bảng có dòng công cụ thêm vào phải gỡ; hồ sơ giữ lịch sử thì về nhà. */
export const removedTables = (merge: MergePlan): string[] => [
	...new Set(
		rowInserts(merge)
			.map(({ table }) => table)
			.filter((table) => table !== "student"),
	),
];

/** Chỉ gỡ đúng những dòng công cụ đã thêm lúc gộp. */
function removeInsertedRows(db: Db, plan: RollbackPlan): MergeStatement[] {
	return removedTables(plan.merge).map((table) => {
		const t = tableName(table);
		return {
			purpose: "write",
			table,
			query: db
				.delete(inventoryOf(table).table)
				.where(
					sql`${rowIdOf(table, t)} IN ${ledgerRowIds(plan.batchId, table, "", "insert")}`,
				),
		};
	});
}

/** Số tài khoản cũ rời danh sách của trung tâm; số thêm sau đó được giữ. */
function returnBankAccounts(db: Db, plan: RollbackPlan): MergeStatement[] {
	const { targetPastAfter } = plan.bank;
	if (targetPastAfter === null) return [];
	return [
		updateColumns(
			db,
			"org_bank_link",
			{ past_bank_account_xids: sql`${targetPastAfter}` },
			sql`org_id = ${plan.scope.targetOrgId}`,
		),
	];
}

/** Số credit đã chuyển sang lúc gộp. */
export const carriedCredits = ({ batchId }: SplitContext): SQL =>
	sql`coalesce((SELECT log.credit_delta FROM credit_usage_log log WHERE log.idempotency_key = ${`org_merge:${batchId}:in`}), 0)`;

/** Phần đã tiêu ở trung tâm không đòi lại được; ví không bao giờ xuống dưới 0. */
export const returnableCredits = (plan: SplitContext): SQL =>
	sql`coalesce((SELECT max(0, min(w.balance, ${carriedCredits(plan)})) FROM credit_wallet w WHERE w.org_id = ${plan.scope.targetOrgId}), 0)`;

function returnCredits(db: Db, plan: RollbackPlan): MergeStatement[] {
	const { batchId, scope, performedBy, teacherUserId } = plan;
	const key = (step: string) => `org_merge:${batchId}:${step}`;
	const log = (orgId: string, step: string, amount: SQL): MergeStatement => ({
		purpose: "write",
		table: "credit_usage_log",
		query: db
			.insert(creditUsageLog)
			.select(
				sql`SELECT ${key(step)}, ${orgId}, ${performedBy ?? teacherUserId}, 'org_merge', moved.amount, 'transferred', ${batchId}, ${key(step)}, ${plan.now.getTime()} FROM (SELECT ${amount} AS amount) moved WHERE moved.amount <> 0`,
			),
	});
	const logged = (step: string) =>
		sql`(SELECT log.credit_delta FROM credit_usage_log log WHERE log.idempotency_key = ${key(step)})`;
	const applyLog = (orgId: string, step: string) =>
		updateColumns(
			db,
			"credit_wallet",
			{ balance: sql`balance + ${logged(step)}` },
			sql`org_id = ${orgId} AND ${logged(step)} IS NOT NULL`,
		);
	return [
		log(scope.targetOrgId, "return-out", sql`-1 * ${returnableCredits(plan)}`),
		log(scope.sourceOrgId, "return-in", sql`-1 * ${logged("return-out")}`),
		applyLog(scope.targetOrgId, "return-out"),
		applyLog(scope.sourceOrgId, "return-in"),
	];
}
