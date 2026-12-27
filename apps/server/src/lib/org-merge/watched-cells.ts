import { type SQL, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { LEDGER_SUM } from "../payments/recompute-invoice";
import type { FoundDifference } from "./differences";
import {
	type IntegrityScope,
	inOwnRows,
	isInUse,
	type Stage,
} from "./integrity";
import {
	ledgerInsert,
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
}

const inClass = (table: string): SQL =>
	sql`coalesce(' (' || (SELECT k.name FROM class k WHERE k.id = ${tableName(table)}.class_id) || ')', '')`;

/** Hóa đơn có số đã thu hoặc trạng thái không khớp các giao dịch đã khớp. */
export const paymentIsWrong = sql`(paid_amount <> ${LEDGER_SUM} OR (status <> 'paid' AND amount > 0 AND ${LEDGER_SUM} >= amount))`;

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
	"students:active": {
		table: "enrollment",
		value: sql`(status <> 'removed')`,
		byCenter: true,
		label: sql`(SELECT s.name FROM student s WHERE s.id = enrollment.student_id) || ${inClass("enrollment")}`,
	},
	"surveys:enabled-rules": {
		table: "feedback_trigger_rule",
		value: sql`enabled`,
		byCenter: true,
		label: sql`(SELECT f.title FROM feedback_form f WHERE f.id = feedback_trigger_rule.form_id) || ${inClass("feedback_trigger_rule")}`,
	},
};

const fieldOf = (stage: Stage, name: string): SQL =>
	literal(`check:${stage}:${name}`);

/** Ghi giá trị của mọi dòng vừa tới nơi; dòng đã ghi trước đó giữ giá trị đầu. */
export const recordWatchedCells = (
	db: Db,
	input: IntegrityScope,
	stage: Stage,
): MergeStatement[] =>
	Object.entries(WATCHED).map(([name, { table, value }]) =>
		ledgerInsert(db, input.batchId, table, {
			rowId: sql`${tableName(table)}.id`,
			field: fieldOf(stage, name),
			action: "update",
			oldValue: sql`NULL`,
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

export const watchedCellQueries = (
	input: IntegrityScope,
	stage: Stage,
): ScalarQueries =>
	Object.fromEntries(
		Object.entries(WATCHED).map(([name, cell]) => [
			name,
			sql`(SELECT json_array(count(*), coalesce(sum(${cell.value} > ${recorded}), 0)) ${changedRows(input, stage, name, cell)})`,
		]),
	);

/** `rowIds` có dạng `mã=giá trị` như trong `rowsBehind`. */
async function readLabels(
	db: Db,
	{ table, label }: WatchedCell,
	rowIds: readonly string[],
): Promise<string[]> {
	if (!label) return [];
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

export function watchedCellDifferences(
	input: IntegrityScope,
	stage: Stage,
	found: Readonly<Record<string, unknown>>,
): FoundDifference[] {
	return Object.entries(WATCHED).flatMap(([name, cell]) => {
		const [rows = 0, more = 0] = JSON.parse(String(found[name])) as number[];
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
