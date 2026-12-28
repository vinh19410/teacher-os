import { type SQL, sql } from "drizzle-orm";
import { inLedger, tableName } from "./ledger-statements";
import { movingRows } from "./row-selection";
import type { MergeScope } from "./rules";

/** Những con số mà người dùng đối chiếu trước và sau khi gộp. */
const TOTALS = {
	classes: ["class", "count(*)"],
	students: ["student", "count(*)"],
	enrollments: ["enrollment", "count(*)"],
	lessons: ["lesson", "count(*)"],
	assignments: ["class_assignment", "count(*)"],
	attempts: ["quiz_attempt", "count(*)"],
	invoices: ["invoice", "count(*)"],
	invoiceAmount: ["invoice", "coalesce(sum(amount), 0)"],
	transactions: ["payment_transaction", "count(*)"],
	transactionAmount: ["payment_transaction", "coalesce(sum(amount), 0)"],
} as const satisfies Record<string, readonly [table: string, value: string]>;

export type MergeTotal = keyof typeof TOTALS;
export const MERGE_TOTALS = Object.keys(TOTALS) as MergeTotal[];

function totalsJson(
	rowsOf: (table: string) => SQL,
	base?: SQL,
	sign: "+" | "-" = "+",
): SQL {
	return sql`json_object(${sql.join(
		MERGE_TOTALS.map((name) => {
			const [table, value] = TOTALS[name];
			const previous = base
				? sql`coalesce(json_extract(${base}, ${sql.raw(`'$.${name}'`)}), 0) ${sql.raw(sign)} `
				: sql``;
			return sql`${sql.raw(`'${name}'`)}, ${previous}(SELECT ${sql.raw(value)} FROM ${tableName(table)} WHERE ${rowsOf(table)})`;
		}),
		sql`, `,
	)})`;
}

/** Phần đang nằm ở nguồn và sắp chuyển, cộng vào `base` nếu có. */
export const totalsOfSource = (scope: MergeScope, base?: SQL): SQL =>
	totalsJson((table) => movingRows(table, tableName(table), scope), base);

/** Phần của lần gộp này đang nằm ở `orgId`, cộng vào hoặc trừ khỏi `base`. */
export const totalsOfBatch = (
	batchId: string,
	orgId: string,
	base?: SQL,
	sign?: "+" | "-",
): SQL =>
	totalsJson(
		(table) =>
			sql`org_id = ${orgId} AND ${inLedger(batchId, table, sql`${tableName(table)}.id`, "org_id")}`,
		base,
		sign,
	);
