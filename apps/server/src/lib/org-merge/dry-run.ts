import {
	type OrgMergeBlocker,
	type OrgMergeBlockerCode,
	type OrgMergeDryRun,
	orgMergeDryRunSchema,
} from "@teacher-os/api/org-merge-contracts";
import { sql } from "drizzle-orm";
import type { Db } from "../../app";
import { bankAccountFindings } from "./bank-accounts";
import {
	blockerCountQueries,
	intakeFindings,
	MAX_TAKE_BACK_LOAD,
	type MergeEnvironment,
	noticeCountQueries,
	repeatedPairs,
	takeBackLoad,
} from "./blockers";
import { inventoryOf } from "./inventory";
import { estimateMergeCost } from "./merge-cost";
import { readScalars, type ScalarQueries } from "./read-scalars";
import {
	collisionCountSql,
	FOLLOWING_TABLES,
	MOVING_TABLES,
	movingRows,
	referenceCountsSql,
	referenceProbes,
	rowsOfSource,
} from "./row-selection";
import { type MergeScope, ruleOf, TABLE_RULES } from "./rules";

const EMAIL_KEY = "student_org_email_uq";
const INVITATION_KEY = "student_invitation_org_email_pending_uq";

const probeName = (table: string, column: string) => `${table}.${column}`;
const toCount = (value: unknown): number => Number(value ?? 0);

function parseCounts(value: unknown): Record<string, number> {
	const parsed: unknown = JSON.parse(String(value));
	if (typeof parsed !== "object" || parsed === null) {
		throw new Error("merge probe did not return an object");
	}
	return Object.fromEntries(
		Object.entries(parsed).map(([key, item]) => [key, toCount(item)]),
	);
}

/** Bảng mà dữ liệu của nguồn được đếm. */
const COUNTED_TABLES = [
	...MOVING_TABLES,
	...FOLLOWING_TABLES,
	...Object.keys(TABLE_RULES).filter((table) =>
		["stay", "convert"].includes(ruleOf(table).action.type),
	),
];

function tableQueries(scope: MergeScope): ScalarQueries {
	return Object.fromEntries(
		COUNTED_TABLES.map((table) => {
			const t = sql`${sql.identifier(table)}`;
			const { type } = ruleOf(table).action;
			const moves =
				type === "move" || type === "follow"
					? movingRows(table, t, scope)
					: sql.raw("0");
			return [
				table,
				sql`(SELECT json_object('all', count(*), 'moves', coalesce(sum(${moves}), 0)) FROM ${t} WHERE ${rowsOfSource(table, t, scope)})`,
			];
		}),
	);
}

/** Mọi khóa duy nhất có thể trùng sau khi gộp, kèm cách xử lý. */
export function uniqueProbes() {
	return Object.keys(TABLE_RULES).flatMap((table) =>
		Object.entries(ruleOf(table).uniques ?? {}).flatMap(([name, rule]) => {
			if (rule === "unchanged") return [];
			const key = inventoryOf(table).uniques.find((u) => u.name === name);
			if (!key) throw new Error(`unique key is not in the schema: ${name}`);
			return [{ table, key, resolution: rule.probe }];
		}),
	);
}

/**
 * Xem trước một lần gộp. Chỉ đọc, và mọi truy vấn nằm trong một lô nên các con số
 * cùng thuộc một thời điểm. Báo cáo chỉ gồm tên bảng, tên cột và số đếm: ghi vào
 * log công khai cũng không lộ dữ liệu của ai.
 */
export async function dryRunOrgMerge(
	db: Db,
	scope: MergeScope,
	environment: MergeEnvironment,
): Promise<OrgMergeDryRun> {
	const uniques = uniqueProbes();
	const references = referenceProbes();
	const [counts, intake, bank] = await Promise.all([
		readScalars(db, {
			tables: tableQueries(scope),
			uniques: Object.fromEntries(
				uniques.map(({ table, key }) => [
					key.name,
					collisionCountSql(table, key, scope),
				]),
			),
			references: Object.fromEntries(
				references.map(({ table, column, parent, reference }) => [
					probeName(table, column),
					referenceCountsSql(table, column, parent, reference, scope),
				]),
			),
			blockers: blockerCountQueries(
				scope,
				environment.now,
				environment.ownBatchId,
			),
			notices: noticeCountQueries(scope),
			center: Object.fromEntries(
				MOVING_TABLES.map((table) => [
					table,
					sql`(SELECT count(*) FROM ${sql.identifier(table)} t WHERE t.org_id = ${scope.targetOrgId})`,
				]),
			),
		}),
		intakeFindings(db, scope, environment),
		bankAccountFindings(db, scope, environment.now),
	]);

	const movedRows = new Map<string, number>();
	const tables: OrgMergeDryRun["tables"] = [];
	for (const table of COUNTED_TABLES) {
		const { all = 0, moves = 0 } = parseCounts(counts.tables[table]);
		if (ruleOf(table).action.type === "move") movedRows.set(table, moves);
		if (all > 0) tables.push({ table, moves, stays: all - moves });
	}
	const collisions = uniques
		.map(({ key, resolution }) => ({
			index: key.name,
			rows: toCount(counts.uniques[key.name]),
			resolution,
		}))
		.filter(({ rows }) => rows > 0);
	const crossings = references
		.map(({ table, column, reference }) => {
			const name = probeName(table, column);
			const found = parseCounts(counts.references[name]);
			return {
				column: name,
				leftBehind: found.leftBehind ?? 0,
				pointsAcross: found.pointsAcross ?? 0,
				intoCenter: found.intoCenter ?? 0,
				fromCenter: found.fromCenter ?? 0,
				foreign: found.foreign ?? 0,
				repointed: reference.type === "repoint",
			};
		})
		.filter(
			(r) =>
				r.leftBehind +
					r.pointsAcross +
					r.intoCenter +
					r.fromCenter +
					r.foreign >
				0,
		);

	const load = takeBackLoad(
		tables.reduce((total, { moves }) => total + moves, 0),
		Object.values(counts.center).reduce<number>((a, b) => a + toCount(b), 0),
	);
	const found: Partial<Record<OrgMergeBlockerCode, number>> = {
		...Object.fromEntries(
			Object.entries(counts.blockers).map(([code, n]) => [code, toCount(n)]),
		),
		...intake,
		...bank.blockers,
		STUDENT_PAIRS_INVALID:
			toCount(counts.blockers.STUDENT_PAIRS_INVALID) + repeatedPairs(scope),
		STUDENT_DUPLICATES_UNRESOLVED: toCount(counts.uniques[EMAIL_KEY]),
		UNIQUE_KEYS_COLLIDE: collisions
			// Hai khóa này có lý do riêng, dễ hiểu hơn, ở trên.
			.filter(
				({ index, resolution }) =>
					resolution === "block" &&
					index !== EMAIL_KEY &&
					index !== "membership_org_user_uq",
			)
			.reduce((total, { rows }) => total + rows, 0),
		TOO_MANY_ROWS: Math.max(
			0,
			load - (environment.maxTakeBackLoad ?? MAX_TAKE_BACK_LOAD),
		),
		REFERENCES_LEFT_BEHIND: crossings
			.filter(({ repointed }) => !repointed)
			.reduce((total, { leftBehind }) => total + leftBehind, 0),
		// Tách ngược cắt mọi liên kết giữa hai bên, nên một liên kết có từ trước sẽ
		// không trở lại đúng như cũ.
		LINKED_WITH_CENTER: crossings.reduce(
			(total, { intoCenter, fromCenter }) => total + intoCenter + fromCenter,
			0,
		),
	};
	const blockers = (Object.entries(found) as [OrgMergeBlockerCode, number][])
		.filter(([, count]) => count > 0)
		.map(([code, count]): OrgMergeBlocker => ({ code, count }));

	// `parse` với schema chặt là chốt cuối: thêm một trường ngoài số đếm thì hỏng
	// ngay ở đây thay vì lọt ra log.
	return orgMergeDryRunSchema.parse({
		ready: blockers.length === 0,
		blockers,
		notices: {
			...Object.fromEntries(
				Object.entries(counts.notices).map(([name, n]) => [name, toCount(n)]),
			),
			duplicateStudentInvitations: toCount(counts.uniques[INVITATION_KEY]),
			sameBankAccountAsTarget: bank.sameAccountAsTarget,
		},
		tables: tables.sort((a, b) => a.table.localeCompare(b.table)),
		collisions,
		references: crossings.map(({ repointed: _, ...rest }) => rest),
		probes: {
			tables: COUNTED_TABLES.length,
			uniqueKeys: uniques.length,
			references: references.length,
		},
		cost: {
			...estimateMergeCost(db, scope, movedRows),
			takeBackLoad: load,
		},
	});
}
