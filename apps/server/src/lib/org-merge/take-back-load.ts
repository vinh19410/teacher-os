import { sql } from "drizzle-orm";
import { tableName } from "./ledger-statements";
import type { ScalarQueries } from "./read-scalars";
import { FOLLOWING_TABLES, MOVING_TABLES } from "./row-selection";
import { SPLIT_LINKS } from "./split-rules";
import { mayBeHome, mayPointHome, type SplitContext } from "./split-sides";

const LINKED_COLUMNS = Object.keys(SPLIT_LINKS).map((name) => {
	const [table = "", column = ""] = name.split(".");
	return { table, column };
});

/**
 * Số dòng của lô hoàn tác ngay lúc này. Trung tâm và dữ liệu của giáo viên có thể đã
 * lớn lên nhiều từ lúc gộp.
 *
 * `affected` là những dòng lô phải xét kỹ, mỗi dòng một lần dù đổi mấy ô: dòng sẽ về
 * nơi cũ, dòng có ô được trả lại theo sổ, và dòng của trung tâm đang trỏ sang phần sẽ
 * về. Dùng đúng các điều kiện lọc mà lô dùng, nên bảng hay liên kết mới tự được đếm:
 * dữ liệu của học viên được ghép đang nằm dưới hồ sơ của trung tâm, và chỉ các điều
 * kiện này biết nó sẽ về.
 */
export function takeBackLoadQueries(
	ctx: SplitContext,
): Record<"moving" | "following" | "center", ScalarQueries> {
	const t = sql.raw("t");
	const atCenter = sql`t.org_id = ${ctx.scope.targetOrgId}`;
	const affected = (table: string) =>
		sql`(${sql.join(
			[
				mayBeHome(ctx, table, t),
				...LINKED_COLUMNS.filter((link) => link.table === table).map(
					({ column }) => mayPointHome(ctx, table, t, column),
				),
			],
			sql` OR `,
		)})`;
	const count = (table: string, where = sql`1`) =>
		sql`(SELECT count(*) FROM ${tableName(table)} t WHERE ${where})`;
	return {
		moving: Object.fromEntries(
			MOVING_TABLES.map((table) => [
				table,
				count(table, sql`${atCenter} AND ${affected(table)}`),
			]),
		),
		following: Object.fromEntries(
			FOLLOWING_TABLES.map((table) => [table, count(table, affected(table))]),
		),
		center: Object.fromEntries(
			MOVING_TABLES.map((table) => [table, count(table, atCenter)]),
		),
	};
}
