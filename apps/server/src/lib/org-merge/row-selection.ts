import { type SQL, sql } from "drizzle-orm";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import { inventoryOf, SCHEMA_INVENTORY, type UniqueKey } from "./inventory";
import {
	type MergeScope,
	type ReferenceRule,
	ruleOf,
	TABLE_RULES,
} from "./rules";
import { constant, literal } from "./sql-constant";

const STUDENT_TABLE = "student";
const NOTHING_STAYS = sql.raw("0");

const nameOf = (table: string): SQL => sql`${sql.identifier(table)}`;
const columnOf = (t: SQL, column: string): SQL =>
	sql`${t}.${sql.identifier(column)}`;

/** Bảng đổi `org_id`, theo thứ tự khai báo. */
export const MOVING_TABLES: readonly string[] = Object.keys(TABLE_RULES).filter(
	(table) => ruleOf(table).action.type === "move",
);

/** Bảng không có `org_id`, đi theo dòng cha. */
export const FOLLOWING_TABLES: readonly string[] = Object.keys(
	TABLE_RULES,
).filter((table) => ruleOf(table).action.type === "follow");

const pairsJson = (scope: MergeScope): string =>
	JSON.stringify(
		scope.studentPairs.map((pair) => [
			pair.sourceStudentId,
			pair.targetStudentId,
		]),
	);

const targetBySource = (scope: MergeScope): string =>
	JSON.stringify(
		Object.fromEntries(
			scope.studentPairs.map((pair) => [
				pair.sourceStudentId,
				pair.targetStudentId,
			]),
		),
	);

/** Tên ô trong sổ giữ các cặp hồ sơ trùng, tra được từ cả hai phía. */
export const PAIR_FIELDS = {
	/** Từ hồ sơ của giáo viên sang hồ sơ của trung tâm. */
	target: "pair:target",
	/** Từ hồ sơ của trung tâm về hồ sơ của giáo viên. */
	source: "pair:source",
} as const;

/** Hồ sơ còn lại trong cặp của `studentId`; `NULL` khi không có cặp nào. */
export const pairedStudent = (
	batchId: string,
	studentId: SQL,
	to: keyof typeof PAIR_FIELDS,
): SQL =>
	sql`(SELECT pair.new_value FROM org_merge_ledger pair WHERE pair.batch_id = ${constant(batchId)} AND pair.table_name = 'student' AND pair.row_id = ${studentId} AND pair.field = ${literal(PAIR_FIELDS[to])})`;

/** Hồ sơ trùng đã duyệt: ở lại, còn mọi tham chiếu chuyển sang hồ sơ đích. */
export function isReplacedStudent(studentId: SQL, scope: MergeScope): SQL {
	if (scope.studentPairs.length === 0) return NOTHING_STAYS;
	return scope.pairsOf
		? sql`${pairedStudent(scope.pairsOf, studentId, "target")} IS NOT NULL`
		: sql`${studentId} IN (SELECT json_extract(pair.value, '$[0]') FROM json_each(${pairsJson(scope)}) pair)`;
}

/** Mã học viên sau khi gộp. */
export function studentAfterMerge(studentId: SQL, scope: MergeScope): SQL {
	if (scope.studentPairs.length === 0) return studentId;
	const target = scope.pairsOf
		? pairedStudent(scope.pairsOf, studentId, "target")
		: sql`json_extract(${targetBySource(scope)}, '$.' || json_quote(${studentId}))`;
	return sql`coalesce(${target}, ${studentId})`;
}

function staysBehind(table: string, t: SQL): SQL {
	const { action } = ruleOf(table);
	if (action.type === "move") return action.stays?.(t) ?? NOTHING_STAYS;
	return sql.raw("1");
}

/**
 * Dòng này có thuộc phần được chuyển sang trung tâm đích không. Hồ sơ trùng đã
 * duyệt vẫn tính là có, vì dữ liệu của hồ sơ đó được chuyển; riêng dòng `student`
 * thì xem `movingRows`.
 */
export function isPartOfMerge(
	table: string,
	t: SQL,
	scope: Pick<MergeScope, "sourceOrgId">,
): SQL {
	const { action } = ruleOf(table);
	if (action.type === "follow") {
		const parent = inventoryOf(table).foreignKeys[action.via];
		if (!parent) throw new Error(`${table}.${action.via} has no parent table`);
		const p = sql.raw("owner_row");
		return sql`EXISTS (SELECT 1 FROM ${nameOf(parent)} ${p} WHERE ${p}.id = ${columnOf(t, action.via)} AND ${isPartOfMerge(parent, p, scope)})`;
	}
	return sql`(${t}.org_id = ${scope.sourceOrgId} AND NOT (${staysBehind(table, t)}))`;
}

/** Dòng thật sự đổi `org_id`. */
export function movingRows(table: string, t: SQL, scope: MergeScope): SQL {
	const included = isPartOfMerge(table, t, scope);
	return table === STUDENT_TABLE && scope.studentPairs.length > 0
		? sql`(${included} AND NOT (${isReplacedStudent(sql`${t}.id`, scope)}))`
		: included;
}

/** Bảng cha và cột trỏ tới nó, của một bảng đi theo dòng cha. */
export function followedParent(table: string): {
	parent: string;
	column: string;
} {
	const { action } = ruleOf(table);
	const column = action.type === "follow" ? action.via : "";
	const parent = inventoryOf(table).foreignKeys[column];
	if (!parent) throw new Error(`${table}.${column} has no parent table`);
	return { parent, column };
}

/** Trung tâm mà một dòng đang thuộc về; bảng không có `org_id` hỏi dòng cha. */
export function orgOf(table: string, t: SQL): SQL {
	if (ruleOf(table).action.type !== "follow") return sql`${t}.org_id`;
	const { parent, column } = followedParent(table);
	return sql`(SELECT home.org_id FROM ${nameOf(parent)} home WHERE home.id = ${columnOf(t, column)})`;
}

/** Mọi dòng đang thuộc trung tâm nguồn; viết để dùng được chỉ mục sẵn có. */
export function rowsOfSource(
	table: string,
	t: SQL,
	scope: Pick<MergeScope, "sourceOrgId">,
): SQL {
	if (ruleOf(table).action.type !== "follow") {
		return sql`${t}.org_id = ${scope.sourceOrgId}`;
	}
	const { parent, column } = followedParent(table);
	return sql`${columnOf(t, column)} IN (SELECT home.id FROM ${nameOf(parent)} home WHERE home.org_id = ${scope.sourceOrgId})`;
}

/**
 * Dòng `id` của một bảng là của một nguồn khác đã gộp vào `targetOrgId` và chưa
 * tách ra xong: nó sẽ rời trung tâm khi nguồn đó được trả lại.
 */
export function broughtByOtherMerge(
	table: string,
	id: SQL,
	targetOrgId: string,
	ownBatchId = "",
): SQL {
	return sql`EXISTS (SELECT 1 FROM org_merge_batch open_batch
		WHERE open_batch.target_org_id = ${constant(targetOrgId)} AND (open_batch.status IN ('applied', 'verified') OR open_batch.released_at IS NOT NULL) AND open_batch.id <> ${constant(ownBatchId)}
			AND EXISTS (SELECT 1 FROM org_merge_ledger origin WHERE origin.batch_id = open_batch.id AND origin.table_name = ${literal(table)} AND origin.row_id = ${id} AND origin.field = 'org_id'))`;
}

/** Khóa chính dưới dạng văn bản; khóa nhiều cột thành mảng JSON. */
export function rowIdOf(table: string, t: SQL): SQL {
	const columns = ruleOf(table).pk.map((column) => columnOf(t, column));
	const [only] = columns;
	return columns.length === 1 && only
		? only
		: sql`json_array(${sql.join(columns, sql`, `)})`;
}

/** Dòng có khóa chính bằng `rowId` của sổ, viết để dùng được chỉ mục khóa chính. */
export function rowMatches(table: string, t: SQL, rowId: SQL): SQL {
	const { pk } = ruleOf(table);
	const [only] = pk;
	return pk.length === 1 && only
		? sql`${columnOf(t, only)} = ${rowId}`
		: sql.join(
				pk.map(
					(column, index) =>
						sql`${columnOf(t, column)} = json_extract(${rowId}, ${sql.raw(`'$[${index}]'`)})`,
				),
				sql` AND `,
			);
}

/** Cột mà phép gộp làm thay đổi ở một bảng. */
export function changedColumns(table: string): ReadonlySet<string> {
	const rule = ruleOf(table);
	const changed = new Set(Object.keys(rule.recomputed ?? {}));
	if (rule.action.type === "move" || table === "membership") {
		changed.add("org_id");
	}
	for (const [column, reference] of Object.entries(rule.references ?? {})) {
		if (reference.type === "student" || reference.type === "repoint") {
			changed.add(column);
		}
	}
	return changed;
}

const dialect = new SQLiteSyncDialect();

/** Biểu thức của chỉ mục viết với đúng tên bảng, không có tham số. */
function renderExpression(expression: SQL): SQL {
	const { sql: text, params } = dialect.sqlToQuery(expression);
	if (params.length > 0) {
		throw new Error(`index expression has bound parameters: ${text}`);
	}
	return sql.raw(text);
}

/** Giá trị của một thành phần khóa sau khi gộp. */
function keyPartAfterMerge(
	table: string,
	part: string | SQL,
	scope: MergeScope,
): SQL {
	if (typeof part !== "string") return renderExpression(part);
	const t = nameOf(table);
	const current = columnOf(t, part);
	const { references, recomputed } = ruleOf(table);
	if (part === "org_id") return sql`${scope.targetOrgId}`;
	const recompute = recomputed?.[part];
	if (recompute) {
		return sql`CASE WHEN ${isPartOfMerge(table, t, scope)} THEN ${recompute(t, scope)} ELSE ${current} END`;
	}
	return references?.[part]?.type === "student"
		? studentAfterMerge(current, scope)
		: current;
}

/**
 * Những dòng có thể cùng khóa sau khi gộp; `undefined` khi khóa không đổi. Khóa
 * không có `org_id` có hiệu lực trên toàn bảng: nếu nó chỉ đổi vì học viên thì
 * chỉ dòng của các cặp hồ sơ trùng mới va vào nhau.
 */
function collisionCandidates(
	table: string,
	key: UniqueKey,
	t: SQL,
	scope: MergeScope,
): SQL | undefined {
	const moving =
		table === "membership"
			? sql`${t}.org_id = ${scope.sourceOrgId}`
			: movingRows(table, t, scope);
	if (key.columns.includes("org_id")) {
		return sql`(${moving} OR ${t}.org_id = ${scope.targetOrgId})`;
	}
	const { references, recomputed } = ruleOf(table);
	if (key.columns.some((column) => Object.hasOwn(recomputed ?? {}, column))) {
		return sql`(${moving} OR ${t}.org_id IS NOT ${scope.sourceOrgId})`;
	}
	const student = key.columns.find(
		(column) => references?.[column]?.type === "student",
	);
	if (!student || scope.studentPairs.length === 0) return undefined;
	return sql`${columnOf(t, student)} IN (
		SELECT side.value FROM json_each(${pairsJson(scope)}) pair, json_each(pair.value) side
	)`;
}

/**
 * Số dòng thừa cho mỗi khóa duy nhất nếu mọi dòng chuyển sang trung tâm đích mà
 * không đổi gì khác. Xét cả dòng đang có ở đích lẫn các dòng chuyển với nhau;
 * khóa có thành phần NULL không bao giờ trùng, đúng như SQLite.
 */
export function collisionCountSql(
	table: string,
	key: UniqueKey,
	scope: MergeScope,
): SQL {
	const t = nameOf(table);
	const names = key.parts.map((_, index) => sql.raw(`k${index}`));
	const parts = key.parts.map(
		(part, index) =>
			sql`${keyPartAfterMerge(table, part, scope)} AS ${sql.raw(`k${index}`)}`,
	);
	const candidates = collisionCandidates(table, key, t, scope);
	if (!candidates) return sql`(SELECT 0)`;
	const partial = key.where
		? sql` AND (${renderExpression(key.where)})`
		: sql``;
	return sql`(SELECT coalesce(sum(copies - 1), 0) FROM (
		SELECT count(*) AS copies FROM (
			SELECT ${sql.join(parts, sql`, `)} FROM ${t}
			WHERE ${candidates}${partial}
		)
		WHERE ${sql.join(
			names.map((name) => sql`${name} IS NOT NULL`),
			sql` AND `,
		)}
		GROUP BY ${sql.join(names, sql`, `)} HAVING count(*) > 1
	))`;
}

/**
 * Khóa học của trung tâm trùng tên và trùng nhóm với khóa `k` thuộc nhóm `g`. Tên được
 * so như trong khóa duy nhất của hai bảng, để tìm được bằng chính chỉ mục đó.
 */
export const coursesWithSameName = (targetOrgId: string): SQL =>
	sql`FROM course_category same_group CROSS JOIN course same ON same.org_id = same_group.org_id AND same.category_id = same_group.id AND lower(trim(same.name)) = lower(trim(k.name))
		WHERE same_group.org_id = ${targetOrgId} AND lower(trim(same_group.name)) = lower(trim(g.name))
			AND NOT ${broughtByOtherMerge("course", sql`same.id`, targetOrgId)}`;

/** Bảng mà một cột trỏ tới, hoặc `undefined` khi không cần dò. */
export function referencedTable(
	table: string,
	column: string,
	reference: ReferenceRule,
): string | undefined {
	if (reference.type === "history" || reference.type === "external") {
		return undefined;
	}
	const parent =
		reference.type === "together" && reference.parent
			? reference.parent
			: inventoryOf(table).foreignKeys[column];
	if (!parent || !SCHEMA_INVENTORY.has(parent)) {
		throw new Error(`${table}.${column} has no known parent table`);
	}
	return parent;
}

/** Mọi cột tham chiếu phải dò ở các bảng được chuyển, kèm bảng cha. */
export function referenceProbes() {
	return Object.keys(TABLE_RULES).flatMap((table) => {
		const { action, references } = ruleOf(table);
		if (action.type !== "move" && action.type !== "follow") return [];
		return Object.entries(references ?? {}).flatMap(([column, reference]) => {
			// Dòng đi theo cha qua cột này thì hai đầu luôn cùng phía.
			if (action.type === "follow" && action.via === column) return [];
			const parent = referencedTable(table, column, reference);
			return parent ? [{ table, column, parent, reference }] : [];
		});
	});
}

/**
 * Các số đếm cho một cột tham chiếu, dưới dạng JSON:
 * - `leftBehind`: dòng chuyển đi mà dòng nó trỏ tới ở lại;
 * - `pointsAcross`: dòng ở lại mà dòng nó trỏ tới chuyển đi;
 * - `intoCenter`: dòng chuyển đi vốn đã trỏ sang trung tâm đích từ trước;
 * - `fromCenter`: dòng của trung tâm đích vốn đã trỏ sang dòng chuyển đi;
 * - `foreign`: dòng chuyển đi vốn đã trỏ sang một nơi thứ ba.
 *
 * `CROSS JOIN` buộc SQLite đi từ dòng con rồi tra dòng cha bằng khóa chính; để nó tự
 * chọn thì có bảng bị duyệt lại cho từng dòng của bảng kia.
 */
export function referenceCountsSql(
	table: string,
	column: string,
	parent: string,
	reference: ReferenceRule,
	scope: MergeScope,
): SQL {
	const child = sql.raw("child_row");
	const target = sql.raw("target_row");
	const childMoves = isPartOfMerge(table, child, scope);
	const parentMoves = isPartOfMerge(parent, target, scope);
	const parentOrg = orgOf(parent, target);
	const when =
		reference.type === "together" && reference.when
			? sql` AND ${reference.when(child)}`
			: sql``;
	return sql`(SELECT json_object(
		'leftBehind', coalesce(sum(child_moves AND parent_org = ${scope.sourceOrgId} AND NOT parent_moves), 0),
		'pointsAcross', coalesce(sum(NOT child_moves AND parent_moves), 0),
		'intoCenter', coalesce(sum(child_moves AND parent_org = ${scope.targetOrgId}), 0),
		'fromCenter', (SELECT count(*) FROM ${nameOf(table)} child_row
			CROSS JOIN ${nameOf(parent)} target_row ON target_row.id = ${columnOf(child, column)}
			WHERE ${rowsOfSource(table, child, { sourceOrgId: scope.targetOrgId })}${when} AND ${parentMoves}),
		'foreign', coalesce(sum(child_moves AND parent_org IS NOT NULL AND parent_org NOT IN (${scope.sourceOrgId}, ${scope.targetOrgId})), 0)
	) FROM (
		SELECT ${childMoves} AS child_moves, ${parentMoves} AS parent_moves, ${parentOrg} AS parent_org
		FROM ${nameOf(table)} child_row
		CROSS JOIN ${nameOf(parent)} target_row ON target_row.id = ${columnOf(child, column)}
		WHERE ${rowsOfSource(table, child, scope)}${when}
	))`;
}
