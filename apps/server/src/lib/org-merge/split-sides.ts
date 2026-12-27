import { type SQL, sql } from "drizzle-orm";
import { HISTORY_STUDENT_PREFIX } from "../students/listed-students";
import { inventoryOf } from "./inventory";
import { ledgerValue, tableName } from "./ledger-statements";
import { broughtByOtherMerge, referencedTable, rowIdOf } from "./row-selection";
import { type MergeScope, ruleOf } from "./rules";
import { HOME_RULES, type HomeRule } from "./split-rules";
import { constant, literal } from "./sql-constant";

/** `home` là không gian riêng của giáo viên, `center` là trung tâm. */
export type Side = "home" | "center";
export const SIDES: readonly Side[] = ["home", "center"];
export const otherSide = (side: Side): Side =>
	side === "home" ? "center" : "home";

export interface SplitContext {
	batchId: string;
	scope: MergeScope;
	teacherUserId: string;
	appliedAt: Date;
}

export const orgOfSide = (side: Side, { scope }: SplitContext): string =>
	side === "home" ? scope.sourceOrgId : scope.targetOrgId;

const columnOf = (t: SQL, column: string): SQL =>
	sql`${t}.${sql.identifier(column)}`;

export const entryExists = (
	{ batchId }: SplitContext,
	table: string,
	rowId: SQL,
	field: string,
): SQL =>
	sql`EXISTS (SELECT 1 FROM org_merge_ledger e WHERE e.batch_id = ${constant(batchId)} AND e.table_name = ${literal(table)} AND e.row_id = ${rowId} AND e.field = ${literal(field)})`;

/** Bảng mà công cụ gộp có thể đã thêm dòng, và là bảng được chuyển hoặc đi theo. */
const WITH_INSERTED_ROWS: ReadonlySet<string> = new Set([
	"feedback_trigger_rule",
	"organization_holiday_class",
	"teacher_notification_read",
]);

/** Ghi chú trong sổ: học viên được chuyển sang nhưng nay chỉ còn học ở trung tâm. */
export const STAYS_AT_CENTER = "undo:stays";

export function parentTable(table: string, column: string): string {
	const reference = ruleOf(table).references?.[column];
	const parent = reference && referencedTable(table, column, reference);
	if (!parent) throw new Error(`${table}.${column} has no parent table`);
	return parent;
}

/** Cột mà phép gộp đã trỏ sang dòng khác, nên phải đọc giá trị sắp được trả lại. */
function wasRepointed(
	table: string,
	column: string,
	{ scope }: SplitContext,
): boolean {
	return (
		`${table}.${column}` === "placement_test_submission.final_course_id" ||
		(scope.studentPairs.length > 0 &&
			ruleOf(table).references?.[column]?.type === "student")
	);
}

/** Giá trị của một cột tham chiếu sau khi các ô trong sổ được trả về. */
export function referenceAfterRestore(
	ctx: SplitContext,
	table: string,
	t: SQL,
	column: string,
): SQL {
	const current = columnOf(t, column);
	if (`${table}.${column}` === "feedback_dispatch.trigger_rule_id") {
		return originalRule(ctx, t);
	}
	if (!wasRepointed(table, column, ctx)) return current;
	const rowId = rowIdOf(table, t);
	const from = ledgerValue(ctx.batchId, table, rowId, column, "new_value");
	const to = ledgerValue(ctx.batchId, table, rowId, column, "old_value");
	const kept = isKeptLateCopy(ctx, table, column, t);
	return sql`(CASE WHEN ${current} IS ${from}${kept ? sql` AND NOT ${kept}` : sql``} THEN coalesce(${to}, ${current}) ELSE ${current} END)`;
}

/**
 * Dòng ghi muộn đã nhường khóa cho một dòng của trung tâm và nằm dưới hồ sơ giữ
 * lịch sử. Dòng kia về cùng chỗ với nó, nên nó ở yên như vậy: trả lại hồ sơ chính
 * thì hai dòng lại trùng khóa.
 */
export function isKeptLateCopy(
	{ batchId }: Pick<SplitContext, "batchId">,
	table: string,
	column: string,
	t: SQL,
): SQL | undefined {
	if (ruleOf(table).references?.[column]?.type !== "student") return undefined;
	// Không dùng LIKE: D1 từ chối mẫu dài hơn 50 byte, còn mã lô đã dài 36.
	const prefix = `${HISTORY_STUDENT_PREFIX}${batchId}:`;
	return sql`substr(${columnOf(t, column)}, 1, ${sql.raw(String(prefix.length))}) = ${constant(prefix)}`;
}

/** Quy tắc ban đầu của một lượt gửi do quy tắc theo lớp của công cụ sinh ra. */
function originalRule(ctx: SplitContext, t: SQL): SQL {
	const batch = constant(ctx.batchId);
	return sql`coalesce((
		SELECT original.row_id FROM org_merge_ledger original
		WHERE original.batch_id = ${batch} AND original.table_name = 'feedback_trigger_rule' AND original.field = 'org_id'
			AND ${t}.trigger_rule_id = 'merge:' || ${batch} || ':' || original.row_id || ':' || ${t}.class_id
	), ${t}.trigger_rule_id)`;
}

/** Ô ghi chú trong sổ: dòng sinh ra sau khi gộp sẽ về nơi cũ. */
export const GOES_HOME = "undo:org_id";

/**
 * Dòng chưa có trong sổ thuộc về phần được trả lại. Chỉ hỏi dòng cha gần nhất,
 * nên các bảng phải được ghi chú theo thứ tự `HOME_ORDER`.
 */
export function newRowGoesHome(ctx: SplitContext, table: string, t: SQL): SQL {
	const rule = HOME_RULES[table];
	if (!rule) throw new Error(`no home rule for table: ${table}`);
	const rowId = rowIdOf(table, t);
	return rule.type === "stays"
		? sql.raw("0")
		: sql`(NOT ${entryExists(ctx, table, rowId, "org_id")} AND NOT ${entryExists(ctx, table, rowId, "")}
			AND NOT ${broughtByOtherMerge(table, rowId, ctx.scope.targetOrgId, ctx.batchId)} AND ${matchesRule(ctx, table, t, rule)})`;
}

function matchesRule(
	ctx: SplitContext,
	table: string,
	t: SQL,
	rule: HomeRule,
): SQL {
	const since = sql.raw(String(ctx.appliedAt.getTime()));
	switch (rule.type) {
		case "stays":
			return sql.raw("0");
		case "creator":
			return sql`(${columnOf(t, rule.column)} = ${constant(ctx.teacherUserId)} AND ${columnOf(t, rule.createdAt)} >= ${since})`;
		case "owner":
			// Bản sao mà việc tách để lại cho trung tâm cũng đứng tên giáo viên, nhưng
			// nó ở lại.
			return sql`EXISTS (SELECT 1 FROM prompt_owner o WHERE o.kind = ${literal(rule.kind)} AND o.item_id = ${t}.id AND o.owner_user_id = ${constant(ctx.teacherUserId)} AND o.shared_at IS NULL)
				AND NOT EXISTS (SELECT 1 FROM org_merge_ledger made WHERE made.batch_id = ${constant(ctx.batchId)} AND made.table_name = ${literal(table)} AND made.field = 'clone:center' AND made.new_value = ${t}.id)`;
		case "new-student": {
			const id = sql`${t}.id`;
			// Tiền của trung tâm không bao giờ đi theo học viên: còn hóa đơn nào không
			// thuộc lớp được trả về thì hồ sơ ở lại.
			const centerMoney = sql`EXISTS (SELECT 1 FROM invoice i WHERE i.student_id = ${id} AND NOT EXISTS (
				SELECT 1 FROM enrollment en JOIN class k ON k.id = en.class_id WHERE en.id = i.enrollment_id AND ${isAt(ctx, "class", sql.raw("k"), "home")}))`;
			return sql`(${t}.created_at >= ${since} AND ${learnsAt(ctx, id, "home")} AND NOT ${learnsAt(ctx, id, "center")} AND NOT ${centerMoney})`;
		}
		case "parent": {
			const otherwise = rule.otherwise
				? matchesRule(ctx, table, t, rule.otherwise)
				: sql.raw("0");
			// Mã rỗng cũng là "không có", như `invoice.enrollment_id`.
			return sql`(CASE ${sql.join(
				rule.columns.map(
					(column) =>
						sql`WHEN coalesce(${columnOf(t, column)}, '') <> '' THEN ${parentIsAt(ctx, table, t, column, "home")}`,
				),
				sql` `,
			)} ELSE ${otherwise} END)`;
		}
	}
}

/** Đang học một lớp ở `side`. Ghi danh đã gỡ chỉ còn là lịch sử. */
export const learnsAt = (ctx: SplitContext, studentId: SQL, side: Side): SQL =>
	sql`EXISTS (SELECT 1 FROM enrollment en JOIN class k ON k.id = en.class_id WHERE en.student_id = ${studentId} AND en.status <> 'removed' AND ${isAt(ctx, "class", sql.raw("k"), side)})`;

/** Bảng được chuyển, dòng cha đứng trước dòng con theo `HOME_RULES`. */
export const HOME_ORDER: readonly string[] = (() => {
	const order: string[] = [];
	const visit = (table: string): void => {
		if (order.includes(table)) return;
		const rule = HOME_RULES[table];
		for (const column of rule?.type === "parent" ? rule.columns : []) {
			visit(parentTable(table, column));
		}
		order.push(table);
	};
	for (const table of Object.keys(HOME_RULES)) visit(table);
	return order.filter((table) => inventoryOf(table).hasOrgId);
})();

/** Dòng mà một cột trỏ tới sẽ nằm ở `side` sau khi tách. */
export function parentIsAt(
	ctx: SplitContext,
	table: string,
	t: SQL,
	column: string,
	side: Side,
): SQL {
	const parent = parentTable(table, column);
	const p = sql.raw("parent_row");
	const reference = referenceAfterRestore(ctx, table, t, column);
	if (inventoryOf(parent).hasOrgId) {
		return sql`EXISTS (SELECT 1 FROM ${tableName(parent)} ${p} WHERE ${p}.id = ${reference} AND ${isAt(ctx, parent, p, side)})`;
	}
	const via = followedColumn(parent);
	const holder = parentTable(parent, via);
	const g = sql.raw("holder_row");
	return sql`EXISTS (SELECT 1 FROM ${tableName(parent)} ${p} JOIN ${tableName(holder)} ${g} ON ${g}.id = ${columnOf(p, via)} WHERE ${p}.id = ${reference} AND ${isAt(ctx, holder, g, side)})`;
}

function followedColumn(table: string): string {
	const rule = HOME_RULES[table];
	const [column] = rule?.type === "parent" ? rule.columns : [];
	if (!column) throw new Error(`${table} has no parent to follow`);
	return column;
}

/**
 * Dòng sẽ nằm ở `side` sau khi tách, theo sổ và các ghi chú đã có. Dòng dùng
 * chung của nền tảng, dòng của nơi khác và dòng công cụ sắp gỡ không nằm ở bên
 * nào.
 */
export function isAt(
	ctx: SplitContext,
	table: string,
	t: SQL,
	side: Side,
): SQL {
	const rowId = rowIdOf(table, t);
	const present = WITH_INSERTED_ROWS.has(table)
		? sql` AND NOT ${entryExists(ctx, table, rowId, "")}`
		: sql``;
	if (!inventoryOf(table).hasOrgId) {
		return sql`(${parentIsAt(ctx, table, t, followedColumn(table), side)}${present})`;
	}
	const home = constant(ctx.scope.sourceOrgId);
	const center = constant(ctx.scope.targetOrgId);
	const wasMoved =
		table === "student"
			? sql`((${entryExists(ctx, table, rowId, "org_id")} OR ${entryExists(ctx, table, rowId, "")}) AND NOT ${entryExists(ctx, table, rowId, STAYS_AT_CENTER)})`
			: entryExists(ctx, table, rowId, "org_id");
	const leaves = sql`(${wasMoved} OR ${entryExists(ctx, table, rowId, GOES_HOME)})`;
	return side === "home"
		? sql`((${t}.org_id = ${home} OR (${t}.org_id = ${center} AND ${leaves}))${present})`
		: sql`(${t}.org_id = ${center} AND NOT ${leaves}${present})`;
}
