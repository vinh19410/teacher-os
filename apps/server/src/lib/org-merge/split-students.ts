import { type SQL, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { HISTORY_STUDENT_PREFIX } from "../students/listed-students";
import { ledgerInsert, type MergeStatement } from "./ledger-statements";
import { pairedStudent } from "./row-selection";
import { SPLIT_LINKS } from "./split-rules";
import {
	entryExists,
	isAt,
	learnsAt,
	mayBeHome,
	mayCross,
	orgOfSide,
	otherSide,
	referenceAfterRestore,
	SIDES,
	type Side,
	type SplitContext,
	STAYS_AT_CENTER,
} from "./split-sides";
import { constant, literal } from "./sql-constant";
import { studentKeyTaken } from "./student-copies";

/**
 * Học viên khi tách. Mỗi người có đúng một hồ sơ đầy đủ, ở nơi họ đang học. Dữ liệu
 * nằm ở nơi kia trỏ sang một hồ sơ giữ lịch sử, trừ một trường hợp: ghi danh đang
 * học tới muộn, khi không còn dừng lại để hỏi được nữa, thì nhận một hồ sơ thường.
 */
const STUDENT = "student";

/** Hồ sơ giữ lịch sử, và hồ sơ thường cho một ghi danh đang học. */
export const historyField = (side: Side): string => `clone:${side}`;
export const activeField = (side: Side): string => `live:${side}`;

/** Bảng có cột trỏ tới học viên; ghi danh đứng đầu vì nó quyết định loại hồ sơ. */
const LINKED_TABLES: readonly string[] = Object.entries(SPLIT_LINKS)
	.filter(([, type]) => type === "student")
	.map(([name]) => name.split(".")[0] ?? "")
	.sort((a, b) => Number(b === "enrollment") - Number(a === "enrollment"));

/** Học viên của dòng `t` sau khi các ô trong sổ được trả lại. */
const studentOf = (ctx: SplitContext, table: string, t: SQL): SQL =>
	referenceAfterRestore(ctx, table, t, "student_id");

/**
 * Hồ sơ mà dòng `t` nên dùng ở `side`. Hai hồ sơ trùng đã duyệt là cùng một người,
 * nên hoạt động mới của người đó ở lớp được trả về thuộc hồ sơ cũ của giáo viên.
 */
function profileAt(ctx: SplitContext, table: string, t: SQL, side: Side): SQL {
	const student = studentOf(ctx, table, t);
	return side === "home" && ctx.scope.studentPairs.length > 0
		? sql`coalesce(${pairedStudent(ctx.batchId, student, "source")}, ${student})`
		: student;
}

const profileIsAt = (ctx: SplitContext, id: SQL, side: Side): SQL =>
	sql`EXISTS (SELECT 1 FROM student person WHERE person.id = ${id} AND ${isAt(ctx, STUDENT, sql.raw("person"), side)})`;

/** Hồ sơ đó ở đúng bên, và chưa có dòng nào khác giữ cùng khóa. */
function canUseProfile(
	ctx: SplitContext,
	table: string,
	t: SQL,
	side: Side,
): SQL {
	const profile = profileAt(ctx, table, t, side);
	const org = constant(orgOfSide(side, ctx));
	const other = sql.raw("other");
	const alreadyThere = studentKeyTaken(
		table,
		t,
		sql`${t}.org_id <> ${org} AND other.org_id = ${org} AND other.student_id = ${profile}`,
	);
	// Hai dòng cùng về một lúc chỉ trùng khóa khi một dòng phải đổi sang hồ sơ cũ.
	// Dòng kia khi đó đang mang một trong hai mã của cặp.
	const student = studentOf(ctx, table, t);
	const arrivesToo =
		side === "home" && ctx.scope.studentPairs.length > 0
			? studentKeyTaken(
					table,
					t,
					sql`${profile} <> ${student} AND other.org_id IN (${constant(ctx.scope.sourceOrgId)}, ${constant(ctx.scope.targetOrgId)}) AND other.student_id IN (${profile}, ${student}) AND ${isAt(ctx, table, other, side)} AND ${studentOf(ctx, table, other)} = ${profile}`,
				)
			: sql.raw("0");
	return sql`(${profileIsAt(ctx, profile, side)} AND NOT ${alreadyThere} AND NOT ${arrivesToo})`;
}

const madeAt = ({ batchId }: SplitContext, student: SQL, field: string): SQL =>
	sql`(SELECT made.new_value FROM org_merge_ledger made WHERE made.batch_id = ${constant(batchId)} AND made.table_name = 'student' AND made.row_id = ${student} AND made.field = ${literal(field)})`;

/**
 * Giá trị cuối cùng của cột `student_id`. Hồ sơ sao chỉ được ghi cho học viên có ít
 * nhất một dòng không dùng được hồ sơ đầy đủ, nên không có nó thì khỏi phải xét.
 */
export function studentAtSide(
	ctx: SplitContext,
	table: string,
	t: SQL,
	side: Side,
): SQL {
	const student = studentOf(ctx, table, t);
	const copy = sql`coalesce(${madeAt(ctx, student, activeField(side))}, ${madeAt(ctx, student, historyField(side))})`;
	return sql`(CASE WHEN ${copy} IS NOT NULL AND NOT ${canUseProfile(ctx, table, t, side)} THEN ${copy} ELSE ${profileAt(ctx, table, t, side)} END)`;
}

/**
 * Học viên được chuyển sang nhưng nay chỉ còn học ở trung tâm: hồ sơ ở lại đó. Phải
 * ghi trước mọi ghi chú khác, vì nhiều bảng đi theo học viên.
 */
export function recordStudentsWhoStay(
	db: Db,
	ctx: SplitContext,
): MergeStatement {
	const id = sql.raw("person.id");
	return ledgerInsert(db, ctx.batchId, STUDENT, {
		rowId: id,
		field: literal(STAYS_AT_CENTER),
		action: "update",
		oldValue: sql`NULL`,
		newValue: sql`NULL`,
		from: sql`FROM student person WHERE person.org_id = ${constant(ctx.scope.targetOrgId)} AND ${mayBeHome(ctx, STUDENT, sql.raw("person"))} AND ${entryExists(ctx, STUDENT, id, "org_id")}
			AND ${learnsAt(ctx, id, "center")} AND NOT ${learnsAt(ctx, id, "home")}`,
	});
}

/** Hồ sơ phải sao cho bên không có hồ sơ đầy đủ. */
export function recordStudentCopies(
	db: Db,
	ctx: SplitContext,
): MergeStatement[] {
	const t = sql.raw("c");
	const record = (
		table: string,
		side: Side,
		field: string,
		newValue: SQL,
		where: SQL,
	): MergeStatement => {
		const student = studentOf(ctx, table, t);
		return ledgerInsert(db, ctx.batchId, STUDENT, {
			rowId: student,
			field: literal(field),
			action: "insert",
			oldValue: sql`NULL`,
			newValue,
			from: sql`FROM ${sql.identifier(table)} c WHERE coalesce(c.student_id, '') <> '' AND ${mayCross(ctx, table, t, "student_id", side)} AND ${isAt(ctx, table, t, side)} AND NOT ${canUseProfile(ctx, table, t, side)} AND ${where} GROUP BY ${student}`,
		});
	};
	const random = sql.raw("lower(hex(randomblob(16)))");
	return SIDES.flatMap((side) => [
		record(
			"enrollment",
			side,
			activeField(side),
			random,
			sql`c.status <> 'removed'`,
		),
		...LINKED_TABLES.map((table) =>
			record(
				table,
				side,
				historyField(side),
				sql`${literal(HISTORY_STUDENT_PREFIX)} || ${random}`,
				sql`NOT ${entryExists(ctx, STUDENT, studentOf(ctx, table, t), activeField(side))}`,
			),
		),
	]);
}

/**
 * Ghi danh đang học `en` nằm ở `side` trong khi hồ sơ của người đó ở bên kia. Phải
 * để người vận hành quyết định, vì không ai được mất lớp đang học.
 */
export const learnsAwayFromProfile = (
	ctx: SplitContext,
	en: SQL,
	side: Side,
): SQL =>
	sql`(${en}.status <> 'removed' AND ${mayCross(ctx, "enrollment", en, "student_id", side)} AND ${isAt(ctx, "enrollment", en, side)} AND ${profileIsAt(ctx, profileAt(ctx, "enrollment", en, side), otherSide(side))})`;
