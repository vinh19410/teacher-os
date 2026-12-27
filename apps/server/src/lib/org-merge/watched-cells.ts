import { type SQL, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { LEDGER_SUM } from "../payments/recompute-invoice";
import type { FoundDifference } from "./differences";
import {
	compareMetrics,
	type IntegrityScope,
	inOwnRows,
	isInUse,
	type Metrics,
	type Stage,
} from "./integrity";
import {
	ledgerInsert,
	ledgerValue,
	type MergeStatement,
	tableName,
} from "./ledger-statements";
import type { ScalarQueries } from "./read-scalars";
import { constant, literal } from "./sql-constant";

/**
 * Giá trị được ghi lại cho từng dòng lúc chuyển, để so từng dòng với chính nó. So
 * tổng thì hai thay đổi bù nhau sẽ không thấy được, và một xác nhận cho phần tăng
 * cũng dùng được cho phần giảm.
 */
interface WatchedCell {
	table: string;
	/** Giá trị nguyên của dòng, viết với tên thật của bảng. */
	value: SQL;
	/** Chiều nào là hỏng; mặc định cả hai. */
	wrong?: "more" | "fewer";
	/** Người dùng của nơi nhận tự đổi được trong lúc chờ; xem `isInUse`. */
	byCenter?: boolean;
	/** Tên để người duyệt nhận ra dòng, viết với tên thật của bảng. */
	label?: SQL<string>;
	/** Chữ ghi kèm trong cùng dòng sổ, để không thêm dòng nào; xem `PACKAGES`. */
	remark?: SQL;
}

const inClass = (table: string): SQL =>
	sql`coalesce(' (' || (SELECT k.name FROM class k WHERE k.id = ${tableName(table)}.class_id) || ')', '')`;

/** Hóa đơn có số đã thu hoặc trạng thái không khớp các giao dịch đã khớp. */
export const paymentIsWrong = sql`(paid_amount <> ${LEDGER_SUM} OR (status <> 'paid' AND amount > 0 AND ${LEDGER_SUM} >= amount))`;

/** `[số buổi, giá]` của gói học gắn với một ghi danh; mỗi ghi danh có tối đa một gói. */
const packageOf = sql`(SELECT json_array(p.total, p.price) FROM session_package p WHERE p.enrollment_id = enrollment.id)`;

const ACTIVE_STUDENTS = "students:active";
const SURVEY_RULES_ON = "surveys:enabled-rules";
const WATCHED: Readonly<Record<string, WatchedCell>> = {
	"money:invoice-amount": { table: "invoice", value: sql`amount` },
	"money:transaction-amount": {
		table: "payment_transaction",
		value: sql`amount`,
	},
	"money:matched-transactions": {
		table: "payment_transaction",
		value: sql`(match_status = 'matched')`,
		// Người quản lý có thể đang gán nốt giao dịch chưa khớp.
		wrong: "fewer",
	},
	"money:invoices-not-matching": {
		table: "invoice",
		value: paymentIsWrong,
		wrong: "more",
	},
	// Hóa đơn đã được đánh dấu tay từ trước khi gộp thì không tính. Đánh dấu tay trong
	// lúc chờ thì không xác nhận được: nút đó chỉ ghi `status` và `method`, không ghi ai
	// bấm hay lúc nào, nên không phân biệt được với dữ liệu hỏng.
	"money:paid-without-payment": {
		table: "invoice",
		value: sql`(status = 'paid' AND amount > ${LEDGER_SUM})`,
		wrong: "more",
	},
	[ACTIVE_STUDENTS]: {
		table: "enrollment",
		value: sql`(status <> 'removed')`,
		byCenter: true,
		label: sql`(SELECT s.name FROM student s WHERE s.id = enrollment.student_id) || ${inClass("enrollment")}`,
		remark: packageOf,
	},
	[SURVEY_RULES_ON]: {
		table: "feedback_trigger_rule",
		value: sql`enabled`,
		byCenter: true,
		label: sql`(SELECT f.title FROM feedback_form f WHERE f.id = feedback_trigger_rule.form_id) || ${inClass("feedback_trigger_rule")}`,
	},
};

const fieldNameOf = (stage: Stage, name: string): string =>
	`check:${stage}:${name}`;
const fieldOf = (stage: Stage, name: string): SQL =>
	literal(fieldNameOf(stage, name));

/** Ghi chú rằng một quy tắc khảo sát đang bật ngay sau khi lô hoàn tác chạy xong. */
export const ruleWasReturnedOn = (batchId: string, ruleId: SQL): SQL =>
	sql`coalesce(${ledgerValue(batchId, "feedback_trigger_rule", ruleId, fieldNameOf("split", SURVEY_RULES_ON), "new_value")} = '1', 0)`;

/** Ghi giá trị của mọi dòng vừa tới nơi; dòng đã ghi trước đó giữ giá trị đầu. */
export const recordWatchedCells = (
	db: Db,
	input: IntegrityScope,
	stage: Stage,
): MergeStatement[] =>
	Object.entries(WATCHED).map(([name, { table, value, remark }]) =>
		ledgerInsert(db, input.batchId, table, {
			rowId: sql`${tableName(table)}.id`,
			field: fieldOf(stage, name),
			action: "update",
			oldValue: remark ?? sql`NULL`,
			newValue: sql`CAST(${value} AS INTEGER)`,
			from: sql`FROM ${tableName(table)} WHERE ${inOwnRows(input, stage, table)}`,
		}),
	);

const recorded = sql.raw("CAST(note.new_value AS INTEGER)");

/** Những dòng còn đó mà giá trị đã khác lúc ghi, theo chiều được coi là hỏng. */
function changedRows(
	{ batchId }: IntegrityScope,
	stage: Stage,
	name: string,
	{ table, value, wrong }: WatchedCell,
): SQL {
	const t = tableName(table);
	const compare = sql.raw(
		wrong === "more" ? ">" : wrong === "fewer" ? "<" : "<>",
	);
	return sql`FROM org_merge_ledger note JOIN ${t} ON ${t}.id = note.row_id WHERE note.batch_id = ${constant(batchId)} AND note.table_name = ${literal(table)} AND note.field = ${fieldOf(stage, name)} AND ${value} ${compare} ${recorded}`;
}

/** Gói đã mất, hoặc có số buổi khác: ứng dụng tự tính lại số buổi khi lịch học đổi. */
const PACKAGES = "packages:changed";
const sessionsDiffer = sql`p.total IS NOT json_extract(note.old_value, '$[0]')`;

/**
 * Gói còn đó mà giá đã khác. Ứng dụng chỉ ghi giá lúc tạo gói, nên không người dùng nào
 * gây ra được và không ai xác nhận được.
 */
const PACKAGE_PRICE = "packages:price";
const priceDiffers = sql`p.price <> json_extract(note.old_value, '$[1]')`;

/**
 * Gói của từng ghi danh còn đó mà lúc ghi đã có gói. Gói mất cùng ghi danh thì không có
 * ở đây: xóa ghi danh là xóa luôn gói. Ghi danh lại là ghi danh mới với gói mới, nên
 * giá của gói đó không bị so với gói cũ.
 */
const watchedPackages = ({ batchId }: IntegrityScope, stage: Stage): SQL =>
	sql`FROM org_merge_ledger note JOIN enrollment ON enrollment.id = note.row_id LEFT JOIN session_package p ON p.enrollment_id = enrollment.id WHERE note.batch_id = ${constant(batchId)} AND note.table_name = 'enrollment' AND note.field = ${fieldOf(stage, ACTIVE_STUDENTS)} AND note.old_value IS NOT NULL`;

export const watchedCellQueries = (
	input: IntegrityScope,
	stage: Stage,
): ScalarQueries => ({
	[PACKAGES]: sql`(SELECT json_array(coalesce(sum(${sessionsDiffer}), 0), coalesce(sum(p.id IS NULL), 0), coalesce(sum(${priceDiffers}), 0)) ${watchedPackages(input, stage)})`,
	...Object.fromEntries(
		Object.entries(WATCHED).map(([name, cell]) => [
			name,
			sql`(SELECT json_array(count(*), coalesce(sum(${cell.value} > ${recorded}), 0)) ${changedRows(input, stage, name, cell)})`,
		]),
	),
});

/** `rowIds` có dạng `mã=giá trị` như trong `rowsBehind`. */
async function readLabels(
	db: Db,
	cell: WatchedCell | undefined,
	rowIds: readonly string[],
): Promise<string[]> {
	if (!cell?.label) return [];
	const { table, label } = cell;
	const t = tableName(table);
	const ids = rowIds.map((id) => id.slice(0, id.lastIndexOf("=")));
	const rows = await db
		.select({ label: sql<string | null>`${label}` })
		.from(sql`${t}`)
		.where(
			sql`${t}.id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
		)
		.orderBy(sql`${t}.id`);
	return rows.map((row) => row.label ?? "");
}

const countsOf = (found: unknown) => JSON.parse(String(found)) as number[];

/** Mọi thay đổi từ lúc chuyển: số đếm đã ghi trong lô, và giá trị của từng dòng. */
export function differencesSinceMove(
	input: IntegrityScope,
	stage: Stage,
	metrics: Metrics,
	found: {
		recorded: unknown;
		metrics: Readonly<Record<string, unknown>>;
		watched: Readonly<Record<string, unknown>>;
	},
): FoundDifference[] {
	const [packages = 0, lost = 0, prices = 0] = countsOf(
		found.watched[PACKAGES],
	);
	// Ứng dụng không có chỗ nào xóa riêng một gói học, nên đó không phải là việc của ai.
	const byPeople = isInUse(input, stage) && lost === 0;
	return [
		...compareMetrics(metrics, found.recorded, found.metrics).map((one) =>
			one.check === "rows:session_package"
				? { ...one, acceptable: byPeople }
				: one,
		),
		...watchedCellDifferences(input, stage, found.watched),
		...(packages > 0
			? [
					{
						check: PACKAGES,
						rows: packages,
						direction: "changed" as const,
						rowsBehind: sql`SELECT note.row_id || '=' || coalesce(p.total, '') AS id ${watchedPackages(input, stage)} AND ${sessionsDiffer}`,
						acceptable: byPeople,
						examplesOf: (db: Db, rowIds: readonly string[]) =>
							readLabels(db, WATCHED[ACTIVE_STUDENTS], rowIds),
					},
				]
			: []),
		...(prices > 0
			? [{ check: PACKAGE_PRICE, rows: prices, direction: "changed" as const }]
			: []),
	];
}

function watchedCellDifferences(
	input: IntegrityScope,
	stage: Stage,
	found: Readonly<Record<string, unknown>>,
): FoundDifference[] {
	return Object.entries(WATCHED).flatMap(([name, cell]) => {
		const [rows = 0, more = 0] = countsOf(found[name]);
		if (rows === 0) return [];
		const direction = more === rows ? "more" : more === 0 ? "fewer" : "changed";
		return [
			{
				check: name,
				rows,
				direction,
				...(cell.byCenter
					? {
							rowsBehind: sql`SELECT note.row_id || '=' || ${cell.value} AS id ${changedRows(input, stage, name, cell)}`,
							acceptable: isInUse(input, stage),
							examplesOf: (db: Db, rowIds: readonly string[]) =>
								readLabels(db, cell, rowIds),
						}
					: {}),
			},
		];
	});
}
