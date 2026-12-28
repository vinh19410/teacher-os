import type { OrgMergeDryRun } from "@teacher-os/api/org-merge-contracts";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import type { Db } from "../../app";
import { inventoryOf } from "./inventory";
import { buildApplyStatements } from "./merge-statements";
import { MOVING_TABLES } from "./row-selection";
import { type MergeScope, ruleOf } from "./rules";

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

/** Đếm trên chính các câu lệnh sẽ chạy, với giá trị giả không ảnh hưởng cỡ lô. */
export function estimateMergeCost(
	db: Db,
	scope: MergeScope,
	movedRows: ReadonlyMap<string, number>,
): Omit<OrgMergeDryRun["cost"], "takeBackLoad"> {
	const compiled = buildApplyStatements(db, {
		batchId: "batch-id",
		scope: { ...scope, pairsOf: "batch-id" },
		teacherUserId: "teacher-id",
		teacherName: "Giáo viên",
		createdBy: "admin-id",
		now: new Date(0),
		bank: { targetPastAfter: "[]", added: [], targetAccounts: [], read: [] },
	}).map(({ query }) => query.toSQL());
	const encoder = new TextEncoder();
	return {
		statements: compiled.length,
		totalParameters: compiled.reduce((n, { params }) => n + params.length, 0),
		maxParametersPerStatement: Math.max(
			...compiled.map(({ params }) => params.length),
		),
		maxStatementBytes: Math.max(
			...compiled.map(({ sql }) => encoder.encode(sql).length),
		),
		ledgerRows: [...movedRows.values()].reduce((a, b) => a + b, 0),
		// Mỗi dòng: dòng sổ và khóa chính của sổ, dòng dữ liệu và các chỉ mục có
		// `org_id`.
		estimatedRowsWritten: MOVING_TABLES.reduce(
			(total, table) =>
				total + (movedRows.get(table) ?? 0) * (3 + indexesOnOrgId(table)),
			0,
		),
	};
}
