import { type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../app";
import { readBankHandover } from "./bank-accounts";
import {
	compareMetrics,
	type MetricDifference,
	metricsOf,
	unownedContent,
} from "./integrity";
import { inLedger, tableName } from "./ledger-statements";
import type { MergeBatch } from "./merge-batch";
import { readScalars, type ScalarQueries } from "./read-scalars";
import {
	MOVING_TABLES,
	movingRows,
	orgOf,
	referenceProbes,
	rowMatches,
} from "./row-selection";
import { MERGE_TOTALS, type MergeTotal } from "./totals";

const totalsSchema = z.record(z.enum(MERGE_TOTALS), z.number());
type Totals = Record<MergeTotal, number>;

/** Một chỗ lệch. Chỉ chứa tên trong schema và số đếm. */
export interface Difference {
	check: string;
	rows: number;
	/** Người dùng có thể đã đổi trong lúc chờ, nên super admin xác nhận được. */
	acceptable?: boolean;
}

/** Chỗ lệch mà super admin đã đọc và xác nhận là do người dùng đổi. */
export type AcceptedChange = Pick<Difference, "check" | "rows">;

/**
 * Bỏ những chỗ lệch đã được xác nhận. Con số phải đúng như lúc xác nhận: lệch thêm
 * một dòng là phải đọc lại.
 */
export function withoutAccepted(
	changes: readonly MetricDifference[],
	accepted: readonly AcceptedChange[],
): Difference[] {
	return changes
		.filter(
			({ check, rows, byUsers }) =>
				!byUsers ||
				!accepted.some((one) => one.check === check && one.rows === rows),
		)
		.map(({ check, rows, byUsers }) => ({
			check,
			rows,
			...(byUsers ? { acceptable: true } : {}),
		}));
}

/** Giữ lại trong lô những gì đã được xác nhận. */
export const acceptedInto = (accepted: readonly AcceptedChange[]) =>
	accepted.length === 0
		? {}
		: {
				countsJson: sql`json_set(counts_json, '$.accepted', json(${JSON.stringify(accepted)}))`,
			};

export interface MergeVerification {
	/** Không còn lệch gì. */
	clean: boolean;
	/** Tên kiểm tra và số dòng lệch; chỉ chứa tên trong schema và số đếm. */
	differences: Difference[];
	totals: { before: Totals; after: Totals };
}

export function parseTotals(value: unknown): Totals {
	return totalsSchema.parse(JSON.parse(String(value)));
}

/**
 * Dòng có trong sổ nhưng nằm ngoài `orgId`. Dòng không còn tồn tại không tính: lô
 * gộp không xóa gì, nên đó là do người dùng xóa sau khi gộp.
 */
export function misplacedRows(
	batchId: string,
	table: string,
	orgId: string,
	/** Ghi chú trong sổ cho biết dòng được phép ở lại. */
	exceptNoted?: string,
) {
	const t = tableName(table);
	return sql`(SELECT count(*) FROM org_merge_ledger entry
		WHERE entry.batch_id = ${batchId} AND entry.table_name = ${sql.raw(`'${table}'`)} AND entry.field = 'org_id'${
			exceptNoted
				? sql` AND NOT ${inLedger(batchId, table, sql`entry.row_id`, exceptNoted, "noted")}`
				: sql``
		}
			AND EXISTS (SELECT 1 FROM ${t} WHERE ${rowMatches(table, t, sql`entry.row_id`)} AND ${t}.org_id IS NOT ${orgId}))`;
}

/** Dòng ở `childOrgId` vẫn trỏ tới dòng ở `parentOrgId`. */
export function crossingReferences(
	childOrgId: string,
	parentOrgId: string,
): ScalarQueries {
	const child = sql.raw("child_row");
	const target = sql.raw("target_row");
	return Object.fromEntries(
		referenceProbes().map(({ table, column, parent, reference }) => {
			const when =
				reference.type === "together" && reference.when
					? sql` AND ${reference.when(child)}`
					: sql``;
			// Bắt đầu từ bảng cha: phần ở nơi cũ thường nhỏ, và bảng con luôn có chỉ
			// mục hoặc điều kiện theo trung tâm.
			return [
				`${table}.${column}`,
				sql`(SELECT count(*) FROM ${tableName(table)} child_row
					JOIN ${tableName(parent)} target_row ON target_row.id = ${child}.${sql.identifier(column)}
					WHERE ${orgOf(table, child)} = ${childOrgId} AND ${orgOf(parent, target)} = ${parentOrgId}${when})`,
			];
		}),
	);
}

export async function verifyMerged(
	db: Db,
	batch: MergeBatch,
	accepted: readonly AcceptedChange[] = [],
): Promise<MergeVerification> {
	const { scope, id: batchId } = batch;
	const metrics = metricsOf({ batchId, scope }, "merge");
	const bank = await readBankHandover(db, scope);
	const { sourceOrgId, targetOrgId } = scope;
	const values = await readScalars(db, {
		leftBehind: Object.fromEntries(
			MOVING_TABLES.map((table) => {
				const t = tableName(table);
				return [
					table,
					sql`(SELECT count(*) FROM ${t} WHERE ${movingRows(table, t, scope)})`,
				];
			}),
		),
		misplaced: Object.fromEntries(
			MOVING_TABLES.map((table) => [
				table,
				misplacedRows(batchId, table, targetOrgId),
			]),
		),
		pointsBack: crossingReferences(targetOrgId, sourceOrgId),
		people: {
			// Ngưng là phanh khẩn cấp nên được phép cả khi đang chờ đối chiếu. Dòng
			// thành viên lúc đó nằm tạm ở một nơi trống; khôi phục đưa nó về trung tâm.
			membership: sql`(SELECT count(*) <> 1 FROM membership m WHERE m.user_id = ${batch.teacherUserId} AND ((m.org_id = ${targetOrgId} AND m.role = 'class_teacher') OR ${heldWhileSuspended(targetOrgId)}))`,
			otherMemberships: sql`(SELECT count(*) FROM membership m WHERE m.user_id = ${batch.teacherUserId} AND m.org_id <> ${targetOrgId} AND NOT ${heldWhileSuspended(targetOrgId)})`,
			tokensLeftBehind: sql`(SELECT count(*) FROM mcp_token t WHERE t.user_id = ${batch.teacherUserId} AND t.org_id = ${sourceOrgId} AND t.revoked_at IS NULL)`,
			classesWithoutTeacher: sql`(SELECT count(*) FROM class c WHERE c.org_id = ${targetOrgId}
				AND c.id IN (SELECT entry.row_id FROM org_merge_ledger entry WHERE entry.batch_id = ${batchId} AND entry.table_name = 'class' AND entry.field = 'org_id')
				AND NOT EXISTS (SELECT 1 FROM class_teacher_assignment a WHERE a.class_id = c.id AND a.user_id = ${batch.teacherUserId}))`,
		},
		unowned: unownedContent({ batchId, scope }),
		bank: {
			// Liên kết ở nơi cũ phải rỗng, và số tài khoản cũ phải có ở trung tâm: thiếu
			// một trong hai thì tiền vào không biết thuộc về ai.
			sourceLink: sql`(SELECT count(*) FROM org_bank_link l WHERE l.org_id = ${sourceOrgId} AND (l.status <> 'none' OR l.account_number <> '' OR l.va_code <> '' OR l.past_bank_account_xids <> '[]'))`,
			formerAccounts: sql`(SELECT count(*) FROM org_merge_ledger e JOIN json_each(e.new_value) added WHERE e.batch_id = ${batchId} AND e.table_name = 'org_bank_link' AND e.row_id = ${targetOrgId} AND e.field = 'past_bank_account_xids'
				AND added.value NOT IN (SELECT value FROM json_each(${JSON.stringify(bank.targetAccounts)})))`,
		},
		metrics: Object.fromEntries(
			Object.entries(metrics).map(([name, { value }]) => [name, value]),
		),
		recorded: {
			merge: sql`(SELECT json_extract(counts_json, '$.merge') FROM org_merge_batch WHERE id = ${batchId})`,
		},
		totals: {
			before: sql`(SELECT json_extract(counts_json, '$.moved') FROM org_merge_batch WHERE id = ${batchId})`,
			after: sql`(SELECT json_extract(counts_json, '$.arrived') FROM org_merge_batch WHERE id = ${batchId})`,
		},
	});
	const before = parseTotals(values.totals.before);
	const after = parseTotals(values.totals.after);
	const groups: [string, Record<string, unknown>][] = [
		["left-behind", values.leftBehind],
		["misplaced", values.misplaced],
		["points-back", values.pointsBack],
		["people", values.people],
		["unowned", values.unowned],
		["bank", values.bank],
		[
			"total",
			Object.fromEntries(
				MERGE_TOTALS.map((name) => [
					name,
					Math.abs(after[name] - before[name]),
				]),
			),
		],
	];
	const differences = [
		...collectDifferences(groups),
		...withoutAccepted(
			compareMetrics(metrics, values.recorded.merge, values.metrics),
			accepted,
		),
	];
	return {
		clean: differences.length === 0,
		differences,
		totals: { before, after },
	};
}

/** Dòng `m` là tư cách của một người đang bị trung tâm này ngưng. */
const heldWhileSuspended = (orgId: string): SQL =>
	sql`EXISTS (SELECT 1 FROM membership_suspension s WHERE s.membership_id = m.id AND s.org_id = ${orgId} AND s.holding_org_id = m.org_id AND s.role = 'class_teacher' AND s.restored_at IS NULL)`;

export function collectDifferences(
	groups: readonly [string, Record<string, unknown>][],
): Difference[] {
	return groups.flatMap(([group, found]) =>
		Object.entries(found)
			.map(([name, rows]) => ({
				check: `${group}:${name}`,
				rows: Number(rows ?? 0),
			}))
			.filter(({ rows }) => rows !== 0),
	);
}
