import { orgMergeBatch } from "@teacher-os/db/schema/org-merge";
import { type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../app";
import { LEDGER_SUM } from "../payments/recompute-invoice";
import { inventoryOf } from "./inventory";
import { type MergeStatement, tableName } from "./ledger-statements";
import { PRIVATE_KINDS, privateTable } from "./private-content";
import {
	FOLLOWING_TABLES,
	MOVING_TABLES,
	rowIdOf,
	rowMatches,
} from "./row-selection";
import { type MergeScope, ruleOf, TABLE_RULES } from "./rules";
import { constant, literal } from "./sql-constant";

/**
 * Các con số ghi lại ngay trong lô vừa đổi dữ liệu, để bước đối chiếu sau thời gian
 * chờ biết có gì bị mất hay bị sửa từ lúc đó. Dòng người dùng thêm vào trong lúc
 * chờ không làm lệch: phép đếm chỉ tính dòng có trong sổ, và bảng không ghi sổ từng
 * dòng thì chỉ được phép tăng.
 */
export type Stage = "merge" | "split";

interface Metric {
	value: SQL;
	/** Giá trị về sau so với giá trị ghi trong lô. */
	keep: "same" | "at-least" | "at-most";
	/**
	 * Người dùng của trung tâm có thể đã đổi chính đáng (xóa một dòng, sửa số tiền),
	 * nên super admin được xác nhận. Còn lại là hỏng và không ai xác nhận được.
	 */
	byUsers: boolean;
}
export type Metrics = Readonly<Record<string, Metric>>;

export interface IntegrityScope {
	batchId: string;
	scope: MergeScope;
}

const entry = (
	{ batchId }: IntegrityScope,
	table: string,
	rowId: SQL,
	fields: readonly string[],
): SQL =>
	sql`EXISTS (SELECT 1 FROM org_merge_ledger e WHERE e.batch_id = ${constant(batchId)} AND e.table_name = ${literal(table)} AND e.row_id = ${rowId} AND e.field IN (${sql.join(fields.map(literal), sql`, `)}))`;

const amount = (table: string, value: string, where: SQL): SQL =>
	sql`(SELECT ${sql.raw(value)} FROM ${tableName(table)} WHERE ${where})`;

/** Dòng của lần gộp này đang nằm đúng bên sau lô. */
function ownRows(input: IntegrityScope, stage: Stage, table: string): SQL {
	const { scope } = input;
	const t = tableName(table);
	const orgId = stage === "merge" ? scope.targetOrgId : scope.sourceOrgId;
	const fields = stage === "merge" ? ["org_id"] : ["org_id", "undo:org_id"];
	const { action } = ruleOf(table);
	if (action.type !== "follow") {
		return sql`${t}.org_id = ${constant(orgId)} AND ${entry(input, table, rowIdOf(table, t), fields)}`;
	}
	const parent = inventoryOf(table).foreignKeys[action.via];
	if (!parent) throw new Error(`${table}.${action.via} has no parent table`);
	const via = sql`${t}.${sql.identifier(action.via)}`;
	const own = sql`(${entry(input, parent, via, fields)} AND EXISTS (SELECT 1 FROM ${tableName(parent)} holder WHERE holder.id = ${via} AND holder.org_id = ${constant(orgId)}))`;
	// Dữ liệu của hồ sơ trùng nằm dưới hồ sơ đích, vốn không có trong sổ.
	return parent === "student" && stage === "merge"
		? sql`(${own} OR ${entry(input, table, rowIdOf(table, t), ["student_id"])})`
		: own;
}

/** Bảng còn dòng ở lại không gian riêng sau khi gộp. */
const KEPT_TABLES = Object.keys(TABLE_RULES).filter((table) => {
	const { action } = ruleOf(table);
	return (
		inventoryOf(table).hasOrgId &&
		(action.type === "stay" ||
			(action.type === "convert" &&
				!/^(membership|prompt_owner)$/.test(table)) ||
			(action.type === "move" && (action.stays || table === "student")))
	);
});

/** Số dư của ví so với những gì sổ credit đã ghi; `NULL` khi chưa có ví. */
const walletDrift = (orgId: string): SQL =>
	sql`(SELECT w.balance - (SELECT coalesce(sum(log.credit_delta), 0) FROM credit_usage_log log WHERE log.org_id = ${constant(orgId)} AND log.tx_status IN ('settled', 'transferred')) FROM credit_wallet w WHERE w.org_id = ${constant(orgId)})`;

/** Hóa đơn có số đã thu hoặc trạng thái không khớp các giao dịch đã khớp. */
export const paymentIsWrong = sql`(paid_amount <> ${LEDGER_SUM} OR (status <> 'paid' AND amount > 0 AND ${LEDGER_SUM} >= amount))`;

export function metricsOf(input: IntegrityScope, stage: Stage): Metrics {
	const { scope } = input;
	const own = (table: string) => ownRows(input, stage, table);
	const same = (value: SQL, byUsers = true): Metric => ({
		value,
		keep: "same",
		byUsers,
	});
	const rows = (tables: readonly string[], keep: Metric["keep"]) =>
		tables.map((table): [string, Metric] => [
			`rows:${table}`,
			{ value: amount(table, "count(*)", own(table)), keep, byUsers: true },
		]);
	const rule = "feedback_trigger_rule";
	const ownRule =
		stage === "merge"
			? sql`(${own(rule)} OR ${entry(input, rule, sql`${tableName(rule)}.id`, [""])})`
			: own(rule);
	return {
		...Object.fromEntries([
			...rows(MOVING_TABLES, "same"),
			...rows(FOLLOWING_TABLES, "at-least"),
			...(stage === "merge" ? KEPT_TABLES : []).map(
				(table): [string, Metric] => [
					`kept:${table}`,
					{
						value: amount(
							table,
							"count(*)",
							sql`org_id = ${constant(scope.sourceOrgId)}`,
						),
						keep: "at-least",
						byUsers: false,
					},
				],
			),
		]),
		"money:invoice-amount": same(
			amount("invoice", "coalesce(sum(amount), 0)", own("invoice")),
		),
		"money:transaction-amount": same(
			amount(
				"payment_transaction",
				"coalesce(sum(amount), 0)",
				own("payment_transaction"),
			),
		),
		"money:matched-transactions": {
			value: amount(
				"payment_transaction",
				"count(*)",
				sql`${own("payment_transaction")} AND match_status = 'matched'`,
			),
			// Người quản lý có thể đang gán nốt giao dịch chưa khớp.
			keep: "at-least",
			byUsers: true,
		},
		"money:invoices-not-matching": {
			value: amount(
				"invoice",
				"count(*)",
				sql`${own("invoice")} AND ${paymentIsWrong}`,
			),
			keep: "at-most",
			byUsers: false,
		},
		"money:wallet-source": same(walletDrift(scope.sourceOrgId), false),
		"money:wallet-center": same(walletDrift(scope.targetOrgId), false),
		"students:active": same(
			amount(
				"enrollment",
				"count(*)",
				sql`${own("enrollment")} AND status <> 'removed'`,
			),
		),
		"surveys:enabled-rules": same(
			amount(rule, "count(*)", sql`${ownRule} AND enabled = 1`),
		),
	};
}

/** D1 nhận tối đa 32 tham số cho một hàm SQL; `json_set` dùng hai cho mỗi số. */
const METRICS_PER_STATEMENT = 12;

const path = (stage: Stage, name: string): SQL =>
	sql.raw(`'$.${stage}."${name}"'`);

/**
 * Ghi các con số vào lô. `+` và `-` chỉnh số đã ghi, để bao ngoài một lượt quét: số
 * mới gồm cả phần lượt quét đưa sang, còn phần đã mất từ trước vẫn thấy được.
 */
export function recordMetrics(
	db: Db,
	{ batchId }: IntegrityScope,
	stage: Stage,
	metrics: Metrics,
	sign?: "+" | "-",
): MergeStatement[] {
	const update = (countsJson: SQL): MergeStatement => ({
		purpose: "write",
		table: "org_merge_batch",
		query: db
			.update(orgMergeBatch)
			.set({ countsJson })
			.where(sql`id = ${batchId}`),
	});
	const names = Object.entries(metrics);
	const chunks: (typeof names)[] = [];
	for (let i = 0; i < names.length; i += METRICS_PER_STATEMENT) {
		chunks.push(names.slice(i, i + METRICS_PER_STATEMENT));
	}
	const start = update(
		sql`json_set(counts_json, ${sql.raw(`'$.${stage}'`)}, json('{}'))`,
	);
	return [
		...(sign ? [] : [start]),
		...chunks.map((chunk) =>
			update(
				sql`json_set(counts_json, ${sql.join(
					chunk.map(([name, { value }]) => {
						const at = path(stage, name);
						return sign
							? sql`${at}, json_extract(counts_json, ${at}) ${sql.raw(sign)} coalesce(${value}, 0)`
							: sql`${at}, ${value}`;
					}),
					sql`, `,
				)})`,
			),
		),
	];
}

const recordedSchema = z.record(z.string(), z.number().nullable());

export interface MetricDifference {
	check: string;
	rows: number;
	byUsers: boolean;
}

export function compareMetrics(
	metrics: Metrics,
	recorded: unknown,
	found: Readonly<Record<string, unknown>>,
): MetricDifference[] {
	const before = recordedSchema.parse(JSON.parse(String(recorded)));
	return Object.entries(metrics).flatMap(([name, { keep, byUsers }]) => {
		const recorded = before[name];
		// Khi đó chưa có gì để giữ: ví của nơi cũ có thể ra đời sau, lúc màn hình còn
		// mở hỏi tới nó.
		if (recorded === null) return [];
		const value = found[name];
		if (value === null) return [{ check: name, rows: 1, byUsers }];
		const change = Number(value) - (recorded ?? 0);
		const isFine =
			change === 0 ||
			(keep === "at-least" && change > 0) ||
			(keep === "at-most" && change < 0);
		return isFine ? [] : [{ check: name, rows: Math.abs(change), byUsers }];
	});
}

/** Nội dung riêng đã mất dấu chủ sở hữu, nên cả trung tâm sẽ thấy. */
export function unownedContent(input: IntegrityScope): Record<string, SQL> {
	const { batchId, scope } = input;
	return Object.fromEntries(
		PRIVATE_KINDS.map((kind) => {
			const table = privateTable(kind);
			const t = tableName(table);
			return [
				kind,
				sql`(SELECT count(*) FROM org_merge_ledger e JOIN ${t} ON ${rowMatches(table, t, sql`json_extract(e.row_id, '$[1]')`)}
					WHERE e.batch_id = ${constant(batchId)} AND e.table_name = 'prompt_owner' AND e.field IN ('', 'org_id') AND json_extract(e.row_id, '$[0]') = ${literal(kind)}
						AND ${t}.org_id = ${constant(scope.targetOrgId)}
						AND NOT EXISTS (SELECT 1 FROM prompt_owner o WHERE o.kind = ${literal(kind)} AND o.item_id = ${t}.id AND o.org_id = ${constant(scope.targetOrgId)}))`,
			];
		}),
	);
}
