import { type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../app";
import { tableName } from "./ledger-statements";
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

export interface MergeVerification {
	/** Không còn lệch gì. */
	clean: boolean;
	/** Tên kiểm tra và số dòng lệch; chỉ chứa tên trong schema và số đếm. */
	differences: { check: string; rows: number }[];
	totals: { before: Totals; after: Totals };
}

export function parseTotals(value: unknown): Totals {
	return totalsSchema.parse(JSON.parse(String(value)));
}

/**
 * Dòng có trong sổ nhưng nằm ngoài `orgId`. Dòng không còn tồn tại không tính: lô
 * gộp không xóa gì, nên đó là do người dùng xóa sau khi gộp.
 */
export function misplacedRows(batchId: string, table: string, orgId: string) {
	const t = tableName(table);
	return sql`(SELECT count(*) FROM org_merge_ledger entry
		WHERE entry.batch_id = ${batchId} AND entry.table_name = ${sql.raw(`'${table}'`)} AND entry.field = 'org_id'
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
): Promise<MergeVerification> {
	const { scope, id: batchId } = batch;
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
	const differences = collectDifferences(groups);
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
): MergeVerification["differences"] {
	return groups.flatMap(([group, found]) =>
		Object.entries(found)
			.map(([name, rows]) => ({
				check: `${group}:${name}`,
				rows: Number(rows ?? 0),
			}))
			.filter(({ rows }) => rows !== 0),
	);
}
