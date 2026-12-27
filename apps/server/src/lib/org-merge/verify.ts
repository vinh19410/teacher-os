import type { OrgMergeAcceptedChange } from "@teacher-os/api/org-merge-contracts";
import { type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../app";
import { readBankHandover } from "./bank-accounts";
import { type FoundDifference, type Settlement, settle } from "./differences";
import {
	exposedPrompts,
	isInUse,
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
import { differencesSinceMove, watchedCellQueries } from "./watched-cells";

const totalsSchema = z.record(z.enum(MERGE_TOTALS), z.number());
type Totals = Record<MergeTotal, number>;

export interface MergeVerification extends Settlement {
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
	accepted: readonly OrgMergeAcceptedChange[] = [],
): Promise<MergeVerification> {
	const { scope, id: batchId } = batch;
	const input = { batchId, scope };
	const metrics = metricsOf(input, "merge");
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
		unowned: unownedContent(input),
		exposed: { ...exposedPrompts(input) },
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
		watched: watchedCellQueries(input, "merge"),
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
		["exposed", values.exposed],
		["bank", values.bank],
	];
	const settlement = await settle(
		db,
		[
			...collectDifferences(groups),
			...MERGE_TOTALS.flatMap((name): FoundDifference[] => {
				const change = after[name] - before[name];
				if (change === 0) return [];
				return [
					{
						check: `total:${name}`,
						rows: Math.abs(change),
						direction: change > 0 ? "more" : "fewer",
					},
				];
			}),
			...differencesSinceMove(input, "merge", metrics, {
				recorded: values.recorded.merge,
				metrics: values.metrics,
				watched: values.watched,
			}),
		],
		accepted,
		{ inUse: isInUse(input, "merge"), held: [] },
	);
	return { ...settlement, totals: { before, after } };
}

/** Dòng `m` là tư cách của một người đang bị trung tâm này ngưng. */
const heldWhileSuspended = (orgId: string): SQL =>
	sql`EXISTS (SELECT 1 FROM membership_suspension s WHERE s.membership_id = m.id AND s.org_id = ${orgId} AND s.holding_org_id = m.org_id AND s.role = 'class_teacher' AND s.restored_at IS NULL)`;

/** Mỗi phép đếm ở đây là số dòng đang ở trạng thái sai, nên phải bằng 0. */
export function collectDifferences(
	groups: readonly [string, Record<string, unknown>][],
): FoundDifference[] {
	return groups.flatMap(([group, found]) =>
		Object.entries(found)
			.map(([name, rows]) => ({
				check: `${group}:${name}`,
				rows: Number(rows ?? 0),
				direction: "changed" as const,
			}))
			.filter(({ rows }) => rows !== 0),
	);
}
