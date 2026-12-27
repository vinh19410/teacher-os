import type { OrgMergeDryRun } from "@teacher-os/api/org-merge-contracts";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import type { Db } from "../../app";
import { inventoryOf } from "./inventory";
import { buildOrgMoveStatements } from "./merge-statements";
import { MOVING_TABLES } from "./row-selection";
import { type MergeScope, ruleOf, TABLE_RULES } from "./rules";

/**
 * Việc ngoài đổi mã trung tâm. Đều là câu lệnh theo tập nên số câu lệnh cố định;
 * số tham số là mức cao nhất của một câu trong nhóm.
 */
const OTHER_WRITES: readonly {
	purpose: string;
	statements: number;
	parameters: number;
}[] = [
	{ purpose: "batch row and its guards", statements: 3, parameters: 8 },
	{ purpose: "membership org and role", statements: 3, parameters: 6 },
	{ purpose: "class assignments", statements: 2, parameters: 6 },
	{ purpose: "private content ownership", statements: 6, parameters: 6 },
	{ purpose: "org-wide holidays", statements: 4, parameters: 5 },
	{ purpose: "org-wide survey rules", statements: 2, parameters: 4 },
	{ purpose: "notification read state", statements: 2, parameters: 5 },
	{ purpose: "bank account handover", statements: 6, parameters: 6 },
	{ purpose: "credit balance transfer", statements: 8, parameters: 8 },
	{ purpose: "weekly report switch", statements: 2, parameters: 4 },
	{ purpose: "access token revocation", statements: 2, parameters: 5 },
	{ purpose: "default course repointing", statements: 2, parameters: 5 },
];

/** Sổ và câu cập nhật cho mỗi cột phải tính lại, đổi tên, bỏ khóa hoặc trỏ lại. */
function columnRewriteStatements(scope: MergeScope): number {
	const LEDGER_AND_UPDATE = 2;
	return Object.values(TABLE_RULES).reduce((total, rule) => {
		const resolved = Object.values(rule.uniques ?? {}).filter(
			(unique) => unique !== "unchanged" && unique.probe !== "block",
		).length;
		const recomputed = Object.keys(rule.recomputed ?? {}).length;
		const students =
			scope.studentPairs.length === 0
				? 0
				: Object.values(rule.references ?? {}).filter(
						(reference) => reference.type === "student",
					).length;
		return total + LEDGER_AND_UPDATE * (resolved + recomputed + students);
	}, 0);
}

/** Số chỉ mục phải ghi lại khi `org_id` của một dòng đổi. */
function indexesOnOrgId(table: string): number {
	const { indexes } = getTableConfig(inventoryOf(table).table);
	const inPrimaryKey = ruleOf(table).pk.includes("org_id") ? 1 : 0;
	return (
		inPrimaryKey +
		indexes.filter((index) =>
			index.config.columns.some(
				(column) => "name" in column && column.name === "org_id",
			),
		).length
	);
}

const REWRITE_PARAMETERS = 6;

export function estimateMergeCost(
	db: Db,
	scope: MergeScope,
	movedRows: ReadonlyMap<string, number>,
): OrgMergeDryRun["cost"] {
	const compiled = buildOrgMoveStatements(db, "batch-id", scope).map(
		({ query }) => query.toSQL(),
	);
	const others = OTHER_WRITES.reduce((n, write) => n + write.statements, 0);
	const rewrites = columnRewriteStatements(scope);
	const encoder = new TextEncoder();
	const ledgerRows = [...movedRows.values()].reduce((a, b) => a + b, 0);
	return {
		statements: compiled.length + others + rewrites,
		totalParameters:
			compiled.reduce((total, { params }) => total + params.length, 0) +
			OTHER_WRITES.reduce((n, w) => n + w.statements * w.parameters, 0) +
			rewrites * REWRITE_PARAMETERS,
		maxParametersPerStatement: Math.max(
			REWRITE_PARAMETERS,
			...OTHER_WRITES.map((write) => write.parameters),
			...compiled.map(({ params }) => params.length),
		),
		maxStatementBytes: Math.max(
			...compiled.map(({ sql }) => encoder.encode(sql).length),
		),
		ledgerRows,
		// Mỗi dòng: dòng sổ và khóa chính của sổ, dòng dữ liệu và các chỉ mục có
		// `org_id`.
		estimatedRowsWritten: MOVING_TABLES.reduce(
			(total, table) =>
				total + (movedRows.get(table) ?? 0) * (3 + indexesOnOrgId(table)),
			0,
		),
	};
}
