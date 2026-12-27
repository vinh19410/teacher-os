import type { OrgMergeUndoDetails } from "@teacher-os/api/org-merge-contracts";
import { type SQL, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { tableName } from "./ledger-statements";
import { broughtByOtherMerge } from "./row-selection";
import { HOME_RULES } from "./split-rules";
import {
	entryExists,
	GOES_HOME,
	isAt,
	mayBeHome,
	SIDES,
	type SplitContext,
} from "./split-sides";
import { learnsAwayFromProfile } from "./split-students";

const person = sql.raw("person");

/** Học viên mới sẽ rời trung tâm cùng lớp của giáo viên. */
const leaves = (ctx: SplitContext): SQL =>
	sql`person.org_id = ${ctx.scope.targetOrgId} AND ${entryExists(ctx, "student", sql.raw("person.id"), GOES_HOME)}`;

/** Hóa đơn chưa thu đủ sẽ về không gian riêng, trên bí danh `i`. */
export const openInvoices = (ctx: SplitContext): SQL =>
	sql`FROM invoice i WHERE i.status <> 'paid' AND i.amount > i.paid_amount AND ${mayBeHome(ctx, "invoice", sql.raw("i"))} AND ${isAt(ctx, "invoice", sql.raw("i"), "home")}`;

const classNames = (ctx: SplitContext): SQL<string> =>
	sql<string>`(SELECT json_group_array(json_object('name', k.name, 'returns', ${isAt(ctx, "class", sql.raw("k"), "home")})) FROM enrollment en JOIN class k ON k.id = en.class_id WHERE en.student_id = person.id AND en.status <> 'removed')`;

const parseClasses = (value: string) =>
	(JSON.parse(value) as { name: string; returns: number }[]).map((row) => ({
		name: row.name,
		returns: row.returns === 1,
	}));

/**
 * Tên học viên, tên lớp và hóa đơn để người duyệt xử lý. Chỉ đi trong câu trả lời;
 * không lưu trong lô và không vào log. Riêng mã của học viên sẽ rời đi được trả về đủ,
 * để lưu làm điều đã được đồng ý.
 */
export async function readUndoDetails(
	db: Db,
	ctx: SplitContext,
): Promise<{ details: OrgMergeUndoDetails; leavingStudentIds: string[] }> {
	const people = (where: SQL) =>
		db
			.select({
				name: sql<string>`person.name`,
				classes: classNames(ctx),
			})
			.from(sql`student ${person}`)
			.where(where)
			.orderBy(sql`person.name`, sql`person.id`)
			.limit(200);
	const en = sql.raw("crossed");
	const [both, leaving, invoices, leavingIds] = await db.batch([
		people(
			sql`person.id IN (SELECT crossed.student_id FROM enrollment crossed WHERE ${sql.join(
				SIDES.map((side) => learnsAwayFromProfile(ctx, en, side)),
				sql` OR `,
			)})`,
		),
		people(leaves(ctx)),
		db
			.select({
				studentName: sql<string>`coalesce(owing.student_name, '')`,
				amountDue: sql<number>`owing.due`,
			})
			.from(
				sql`(SELECT (SELECT s.name FROM student s WHERE s.id = i.student_id) AS student_name, i.amount - i.paid_amount AS due, i.id AS id ${openInvoices(ctx)}) owing`,
			)
			.orderBy(sql`owing.student_name`, sql`owing.id`)
			.limit(200),
		db
			.select({ id: sql<string>`person.id` })
			.from(sql`student ${person}`)
			.where(leaves(ctx)),
	]);
	const named = (rows: typeof both) =>
		rows.map(({ name, classes }) => ({ name, classes: parseClasses(classes) }));
	return {
		details: {
			studentsInBothPlaces: named(both),
			leavingStudents: named(leaving),
			openInvoices: invoices,
		},
		leavingStudentIds: leavingIds.map(({ id }) => id),
	};
}

/**
 * Bảng dùng chung của trung tâm: dòng tạo sau khi gộp ở lại đó dù do giáo viên hay
 * trung tâm tạo, vì dữ liệu không nói được ai cần nó hơn.
 */
export const STAYING_TABLES: readonly string[] = Object.keys(HOME_RULES).filter(
	(table) => HOME_RULES[table]?.type === "stays",
);

export function stayingRows(ctx: SplitContext, table: string): SQL {
	const t = sql.raw("t");
	return sql`(SELECT count(*) FROM ${tableName(table)} t WHERE ${t}.org_id = ${ctx.scope.targetOrgId} AND ${t}.created_at >= ${ctx.appliedAt.getTime()}
		AND NOT ${entryExists(ctx, table, sql.raw("t.id"), "org_id")} AND NOT ${entryExists(ctx, table, sql.raw("t.id"), "")}
		AND NOT ${broughtByOtherMerge(table, sql.raw("t.id"), ctx.scope.targetOrgId, ctx.batchId)})`;
}
