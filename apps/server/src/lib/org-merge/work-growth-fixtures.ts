import * as schema from "@teacher-os/db/schema/index";
import { ensureDefaultCourseCatalog } from "../course-catalog";
import { inventoryOf } from "./inventory";
import {
	ACTIVITY_TABLES,
	daysAgo,
	type MergeHarness,
	makeOld,
	openCenter,
	type ParentTag,
	SEEDED_TABLES,
	SOURCE,
	scopeOf,
	seedTables,
	TARGET,
	TEACHER,
} from "./merge-test-fixtures";
import { type MergeScope, ruleOf } from "./rules";
import { SPLIT_LINKS } from "./split-rules";

/**
 * Dữ liệu để đo việc gộp ở nhiều cỡ. Mỗi bảng có `size` dòng ở mỗi vị trí: dòng được
 * chuyển, dòng của trung tâm, dòng sinh ra sau khi gộp, và dòng ghi muộn ở mỗi lần
 * chờ; mỗi vị trí có hai hình dạng (xem `multiply`). Bảng và liên kết đọc từ chính các
 * quy tắc, nên bảng mới tự có mặt.
 */

/** Nhãn ba chữ không nằm trong từ nào khác, để nhân bản bằng cách thay chuỗi. */
const HOME = "zqh";
const CENTER = "zqc";
/** Nội dung thứ hai ở mỗi nơi, để dòng ghi muộn không trùng khóa với dòng đã có. */
const HOME_TOO = "zqg";
const CENTER_TOO = "zqk";
const POPULATIONS = [HOME, HOME_TOO, CENTER, CENTER_TOO];

const SURVEY_RULES = 3;

/** Nội dung và con người; `vocab_word` cần bộ từ của nó. */
const CONTENT_TABLES = SEEDED_TABLES.filter(
	(table) => !ACTIVITY_TABLES.includes(table) || table === "vocab_deck",
);
/** Thẻ từ không thuộc lớp nào, nên chỉ có trong một đợt cho mỗi cặp học viên và từ. */
const WITHOUT_CARDS = ACTIVITY_TABLES.filter((table) => table !== "vocab_card");

/** Phần của mã dòng đứng sau nhãn, như `s12`. */
const suffix = (column: string) =>
	`substr(${column}, instr(${column}, ':') + 4)`;
/** Số thứ tự của dòng được nhân bản. */
const numberOf = (column: string) =>
	`CAST(substr(${column}, instr(${column}, ':') + 5) AS integer)`;
const text = (value: string) => `'${value}'`;

/**
 * Cột đổi khi mọi dòng dùng chung cha: mã của dòng, và một cột cho mỗi khóa duy nhất.
 */
function distinctColumns(
	table: string,
	template: Readonly<Record<string, unknown>>,
	tags: readonly string[],
): Set<string> {
	const { uniques, primaryKey } = inventoryOf(table);
	const references = ruleOf(table).references ?? {};
	const isTagged = (column: string) =>
		tags.some((tag) => String(template[column] ?? "").includes(tag));
	const chosen = new Set<string>();
	for (const columns of [primaryKey, ...uniques.map((key) => key.columns)]) {
		const usable = columns.filter(isTagged);
		const column =
			usable.find((name) => !Object.hasOwn(references, name)) ??
			usable.find((name) => name === "student_id") ??
			usable.at(-1);
		if (column) chosen.add(column);
	}
	// Khóa của quy tắc khảo sát là văn bản ghép từ biểu mẫu và lớp.
	if (table === "feedback_trigger_rule") chosen.add("form_id");
	return chosen;
}

/** Khóa thật của quy tắc khảo sát được tính từ các cột khác. */
const REAL_RULE_KEYS = `UPDATE feedback_trigger_rule
	SET uniqueness_key = form_id || ':class:' || org_id || ':' || class_id || ':all:course_end:end'
	WHERE scope = 'class' AND trigger_type = 'course_end'`;

/**
 * Nhân dòng vừa thêm sau cùng của mỗi bảng, `count` dòng cho mỗi hình dạng. `s`: mỗi
 * bản có cha riêng. `w`: mọi bản dùng chung một lớp, một học viên, chừng nào khóa cho
 * phép.
 */
async function multiply(
	{ client }: MergeHarness,
	tables: readonly string[],
	tags: readonly string[],
	count: number,
): Promise<void> {
	const statements: string[] = [];
	for (const table of tables) {
		const { columns } = inventoryOf(table);
		const { rows } = await client.execute(
			`SELECT rowid AS template_row, * FROM "${table}" ORDER BY rowid DESC LIMIT 1`,
		);
		const [template] = rows;
		if (!template) throw new Error(`no template row in ${table}`);
		const distinct = distinctColumns(table, template, tags);
		for (const shape of ["s", "w"]) {
			const cells = columns.map((column) =>
				typeof template[column] === "string" &&
				(shape === "s" || distinct.has(column))
					? tags.reduce(
							(value, tag) =>
								`replace(${value}, '${tag}', '${tag}${shape}' || n.i)`,
							`t."${column}"`,
						)
					: `t."${column}"`,
			);
			statements.push(
				`INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(", ")})
				WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${count})
				SELECT ${cells.join(", ")} FROM n JOIN "${table}" t ON t.rowid = ${template.template_row}`,
			);
		}
	}
	await client.migrate([...statements, REAL_RULE_KEYS]);
}

/** Một dòng mới cho mỗi dòng `t` thỏa `where`, với các cột trong `changes` thay đổi. */
function copyRows(
	table: string,
	where: string,
	changes: Readonly<Record<string, string>>,
): string {
	const { columns } = inventoryOf(table);
	return `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(", ")})
		SELECT ${columns.map((c) => changes[c] ?? `t."${c}"`).join(", ")} FROM "${table}" t WHERE ${where}`;
}

const rowsLike = (table: string, tag: string) => `t.id LIKE '${table}:${tag}%'`;

/** Dòng mới của lớp `classes`, với nội dung và học viên của các bên được nêu. */
async function addActivity(
	h: MergeHarness,
	size: number,
	orgId: string,
	tag: string,
	of: { classes: string; students: string; content: string },
	tables: readonly string[] = WITHOUT_CARDS,
): Promise<void> {
	const parentTag: ParentTag = (table, column, parent) => {
		if (tables.includes(parent)) return tag;
		if (ACTIVITY_TABLES.includes(parent)) return of.classes;
		if (parent === "student") return of.students;
		const link = SPLIT_LINKS[`${table}.${column}`];
		return link && link !== "student" ? of.content : of.classes;
	};
	await seedTables(h.db, orgId, tag, tables, parentTag);
	await multiply(h, tables, [tag, ...POPULATIONS], size);
}

/** Quy tắc khảo sát cho mọi lớp, đã gửi cho mọi học viên của giáo viên. */
async function addSurveys({ client, db }: MergeHarness): Promise<void> {
	const form = `feedback_form:${HOME}`;
	await db.insert(schema.feedbackTriggerRule).values(
		Array.from({ length: SURVEY_RULES }, (_, i) => ({
			id: `survey-${i}`,
			formId: form,
			triggerType: "session_milestone" as const,
			milestoneSessionNumber: i + 2,
			scope: "org" as const,
			orgId: SOURCE,
			uniquenessKey: `${form}:org:${SOURCE}:all:all:session_milestone:${i + 2}`,
			effectiveFrom: daysAgo(100),
			createdByUserId: TEACHER,
			createdByEmail: `${TEACHER}@example.com`,
		})),
	);
	const { columns } = inventoryOf("feedback_dispatch");
	const cells: Readonly<Record<string, string>> = {
		id: "'sent:' || r.id || ':' || e.id",
		form_id: "r.form_id",
		student_id: "e.student_id",
		class_id: "e.class_id",
		enrollment_id: "e.id",
		source: "'auto'",
		trigger_rule_id: "r.id",
		auto_dedupe_key: "'auto:' || r.id || ':' || e.id",
		manual_dedupe_key: "NULL",
	};
	await client.execute(
		`INSERT INTO feedback_dispatch (${columns.join(", ")})
		SELECT ${columns.map((c) => cells[c] ?? `t."${c}"`).join(", ")}
		FROM feedback_trigger_rule r JOIN enrollment e ON e.org_id = r.org_id
			JOIN feedback_dispatch t ON t.id = 'feedback_dispatch:${HOME}'
		WHERE r.scope = 'org'`,
	);
}

/** Khóa mà hai nơi có thể cùng dùng, và công cụ giải quyết bằng cách đổi một bên. */
const YIELDING_KEYS = [
	["material_folder", "name"],
	["course_category", "name"],
	["vocab_group", "normalized_name"],
	["assignment_prompt", "library_ref"],
	["assignment_test", "library_ref"],
	["comment_bank", "operation_id"],
	["notification_record", "idempotency_key"],
	["teacher_notification", "idempotency_key"],
	["feedback_dispatch", "manual_dedupe_key"],
	["study_pack", "source_pack_id"],
	["message_template", "default_slug"],
	["student_invitation", "email"],
] as const;

/** Khóa mà một dòng về nhà muộn có thể trùng với dòng đã ở đó. */
const RETURNING_KEYS = [
	["assignment_prompt", "library_ref", "prompt"],
	["assignment_test", "library_ref", "test"],
	["study_pack", "source_pack_id", "study_pack"],
	["notification_record", "idempotency_key", null],
	["teacher_notification", "idempotency_key", null],
	["feedback_dispatch", "manual_dedupe_key", null],
] as const;

/** Giáo viên là người soạn riêng các dòng này. */
const ownedBy = (
	kind: string,
	table: string,
	where: string,
	orgId: string,
): string =>
	`INSERT INTO prompt_owner (kind, item_id, org_id, owner_user_id)
		SELECT '${kind}', t.id, '${orgId}', '${TEACHER}' FROM "${table}" t WHERE ${where}`;

const manyTokens = (orgId: string, size: number): string =>
	`INSERT INTO mcp_token (id, org_id, user_id, name, token_prefix, token_hash)
		WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${size})
		SELECT 'token:${orgId}:' || i, '${orgId}', '${TEACHER}', 'x', 'x', '${orgId}' || i FROM n`;

export async function seedForGrowth(
	h: MergeHarness,
	size: number,
	pairs: number,
): Promise<MergeScope> {
	await openCenter(h);
	await ensureDefaultCourseCatalog(h.db, SOURCE);
	for (const [orgId, tag, tables] of [
		[SOURCE, HOME, SEEDED_TABLES],
		[SOURCE, HOME_TOO, CONTENT_TABLES],
		[TARGET, CENTER, SEEDED_TABLES],
		[TARGET, CENTER_TOO, CONTENT_TABLES],
	] as const) {
		await seedTables(h.db, orgId, tag, tables, () => tag);
		await multiply(h, tables, [tag], size);
	}
	await h.client.migrate([
		...YIELDING_KEYS.map(
			([table, column]) =>
				`UPDATE "${table}" AS t SET "${column}" = 'key:' || ${suffix("t.id")} WHERE ${rowsLike(table, `${HOME}s`)} OR ${rowsLike(table, `${CENTER}s`)}`,
		),
		...RETURNING_KEYS.map(
			([table, column]) =>
				`UPDATE "${table}" AS t SET "${column}" = 'own:' || ${suffix("t.id")} WHERE ${rowsLike(table, `${HOME}w`)}`,
		),
		`UPDATE student AS t SET email = ${suffix("t.id")} || '@own' WHERE ${rowsLike("student", `${HOME}w`)}`,
		// Cờ đã xem của các dòng này chỉ nằm trên chính thông báo.
		`DELETE FROM teacher_notification_read WHERE notification_id LIKE 'teacher_notification:${HOME}w%'`,
		`UPDATE teacher_notification AS t SET read_at = ${daysAgo(4).getTime()} WHERE ${rowsLike("teacher_notification", HOME)}`,
		`UPDATE organization_holiday AS t SET scope = 'org' WHERE t.id IN ('organization_holiday:${HOME}', 'organization_holiday:${HOME}s1')`,
		`UPDATE placement_test_submission AS t SET final_course_id = (SELECT min(id) FROM course WHERE org_id = '${SOURCE}' AND id LIKE '${SOURCE}:course:%') WHERE ${rowsLike("placement_test_submission", `${HOME}w`)}`,
		`UPDATE assignment_test AS t SET status = 'ready' WHERE ${rowsLike("assignment_test", `${HOME}s`)}`,
		// Dấu "của riêng" còn lại từ một lần gộp trước.
		`INSERT INTO prompt_owner (kind, item_id, org_id, owner_user_id, class_id, shared_at, shared_by)
			SELECT 'material', t.id, '${SOURCE}', 'center-owner', 'class:${HOME}s1', 1, 'center-owner' FROM material t WHERE ${rowsLike("material", `${HOME}s`)}`,
		manyTokens(SOURCE, size),
		`UPDATE org_bank_link SET va_code = 'VA1' WHERE org_id = '${SOURCE}'`,
		`INSERT INTO weekly_student_report_config (org_id, enabled) VALUES ('${SOURCE}', 1)`,
		`INSERT INTO credit_wallet (org_id, balance) VALUES ('${SOURCE}', 5) ON CONFLICT DO UPDATE SET balance = 5`,
	]);
	await addSurveys(h);
	await makeOld(h);
	// Mẫu tin mặc định mà giáo viên đã sửa thì được chuyển.
	await h.client.execute(
		`UPDATE message_template AS t SET updated_at = t.updated_at + 1 WHERE ${rowsLike("message_template", HOME)}`,
	);
	const { rows } = await h.client.execute("PRAGMA foreign_key_check");
	if (rows.length > 0) throw new Error(JSON.stringify(rows.slice(0, 5)));
	return scopeOf(
		Array.from({ length: pairs }, (_, i) => ({
			sourceStudentId: `student:${HOME}s${i + 1}`,
			targetStudentId: `student:${CENTER}s${i + 1}`,
		})),
	);
}

/** Khóa có mã học viên, và một dòng cha chưa ai dùng để thử khóa đó. */
const STUDENT_KEY_PARENTS: Readonly<Record<string, Record<string, string>>> = {
	class_assignment_target: {
		assignment_id: text(`class_assignment:${HOME}s1`),
	},
	enrollment: { class_id: text(`class:${HOME}s1`) },
	quiz_attempt: { assignment_id: text(`class_assignment:${HOME}s1`) },
	session_package: { enrollment_id: "NULL" },
	vocab_card: { word_id: text(`vocab_word:${HOME}s1`) },
	vocab_suggestion: { deck_id: text(`vocab_deck:${HOME}s1`) },
};

/** Trong lúc chờ đối chiếu lần gộp: yêu cầu cũ còn ghi vào nơi cũ. */
export async function writeLateAtSource(
	h: MergeHarness,
	size: number,
	pairs: number,
): Promise<void> {
	await addActivity(
		h,
		size,
		SOURCE,
		"zqa",
		{ classes: HOME, students: HOME, content: HOME_TOO },
		ACTIVITY_TABLES,
	);
	const twins = (orgId: string, tag: string, name: string) => [
		// Hai hồ sơ của một cặp có dòng cùng khóa. Dòng của học viên 1 đã có khóa đó.
		...Object.entries(STUDENT_KEY_PARENTS).map(([table, key]) => {
			const { columns } = inventoryOf(table);
			const cells: Readonly<Record<string, string>> = {
				id: `'${name}:${table}:' || person.id`,
				org_id: text(orgId),
				student_id: "person.id",
				...key,
			};
			return `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(", ")})
				SELECT ${columns.map((c) => cells[c] ?? `t."${c}"`).join(", ")}
				FROM student person JOIN "${table}" t ON t.id = '${table}:${HOME}'
				WHERE person.id LIKE 'student:${tag}s%' AND ${numberOf("person.id")} BETWEEN 2 AND ${pairs}`;
		}),
		copyRows("student", rowsLike("student", `${CENTER_TOO}s`), {
			id: `'${name}:' || t.id`,
			org_id: text(orgId),
			email: "t.id || '@same'",
		}),
		copyRows("course", rowsLike("course", `${HOME}s`), {
			id: `'${name}:' || t.id`,
			org_id: text(orgId),
			name: "'twin'",
		}),
	];
	await h.client.migrate([
		...twins(SOURCE, HOME, "late"),
		...twins(TARGET, CENTER, "theirs"),
		// Màn hình cài đặt còn mở từ trước ghi lại các giá trị cũ.
		`UPDATE weekly_student_report_config SET enabled = 1 WHERE org_id = '${SOURCE}'`,
		`UPDATE org_bank_link SET status = 'linked', account_number = '3333333333' WHERE org_id = '${SOURCE}'`,
	]);
}

/** Sau khi gộp: giáo viên dạy tiếp ở trung tâm, dữ liệu hai bên nối vào nhau. */
export async function workAtCenter(
	h: MergeHarness,
	size: number,
): Promise<void> {
	await addActivity(h, size, TARGET, "zqb", {
		classes: HOME,
		students: HOME,
		content: CENTER,
	});
	await addActivity(h, size, TARGET, "zqd", {
		classes: CENTER,
		students: HOME,
		content: HOME,
	});
	await addActivity(
		h,
		size,
		TARGET,
		"zqj",
		{ classes: HOME, students: CENTER, content: HOME_TOO },
		// Lớp này đã được gán các nội dung đó trong lúc chờ.
		WITHOUT_CARDS.filter(
			(table) =>
				!/^(class_study_pack|(class|lesson|syllabus_lesson)_material|organization_holiday_class|feedback_trigger_rule)$/.test(
					table,
				),
		),
	);
	const now = String(h.clock.now);
	const mine = CONTENT_TABLES.filter(
		(table) => !/^(class|student_invitation)$/.test(table),
	);
	await seedTables(h.db, TARGET, "zqn", mine, (_table, _column, parent) =>
		parent === "class" ? HOME : "zqn",
	);
	await multiply(h, mine, ["zqn"], size);
	await h.client.migrate([
		// Học viên và nội dung mà giáo viên mới thêm.
		`UPDATE student AS t SET created_at = ${now} WHERE ${rowsLike("student", "zqn")}`,
		`UPDATE exam_import_job AS t SET started_at = ${now} WHERE ${rowsLike("exam_import_job", "zqn")}`,
		`UPDATE vocab_deck AS t SET class_id = NULL WHERE ${rowsLike("vocab_deck", "zqn")}`,
		...(
			[
				["prompt", "assignment_prompt"],
				["test", "assignment_test"],
				["material", "material"],
				["study_pack", "study_pack"],
				["syllabus", "syllabus"],
				["vocab_deck", "vocab_deck"],
			] as const
		).map(([kind, table]) =>
			ownedBy(kind, table, rowsLike(table, "zqn"), TARGET),
		),
		// Học viên không ghép cặp nay chỉ còn học ở một lớp của trung tâm.
		`UPDATE enrollment AS t SET status = 'removed' WHERE ${rowsLike("enrollment", `${HOME}s`)} AND ${numberOf("t.id")} > ${size / 2}`,
		copyRows(
			"enrollment",
			`${rowsLike("enrollment", `${HOME}s`)} AND t.status = 'removed'`,
			{
				id: "'stays:' || t.id",
				class_id: text(`class:${CENTER}s1`),
				status: "'active'",
			},
		),
		// Mỗi liên kết cắt được nối dòng được chuyển với dòng của trung tâm, cả hai chiều.
		...Object.entries(SPLIT_LINKS).flatMap(([name, type]) => {
			const [table = "", column = ""] = name.split(".");
			const { primaryKey, foreignKeys } = inventoryOf(table);
			if (type === "student" || primaryKey[0] !== "id") return [];
			const reference = ruleOf(table).references?.[column];
			const parent =
				(reference?.type === "together" && reference.parent) ||
				foreignKeys[column] ||
				table;
			return [
				[HOME, CENTER],
				[CENTER, HOME],
			].map(
				([own, other]) =>
					`UPDATE "${table}" AS t SET "${column}" = '${parent}:${other}s' || substr(${suffix("t.id")}, 2) WHERE ${rowsLike(table, `${own}w`)}`,
			);
		}),
		REAL_RULE_KEYS,
		manyTokens(TARGET, size),
	]);
}

/**
 * Tự đổi những ô mà bước đối chiếu theo dõi, hoặc đổi lại. Học viên số lớn hơn
 * `lastActive` đã nghỉ từ trước nên không động tới.
 */
export async function changeWatchedCells(
	h: MergeHarness,
	change: "off" | "on",
	lastActive: number,
): Promise<void> {
	const off = change === "off";
	await h.client.migrate([
		`UPDATE enrollment AS t SET status = '${off ? "removed" : "active"}' WHERE ${rowsLike("enrollment", `${HOME}s`)} AND ${numberOf("t.id")} <= ${lastActive}`,
		`UPDATE feedback_trigger_rule AS t SET enabled = ${off ? 0 : 1} WHERE ${rowsLike("feedback_trigger_rule", `${HOME}s`)} AND t.enabled = ${off ? 1 : 0}`,
		`UPDATE session_package AS t SET price = t.price ${off ? "+" : "-"} 1, total = t.total ${off ? "+" : "-"} 1 WHERE ${rowsLike("session_package", `${HOME}s`)}`,
	]);
}

/** Trong lúc chờ đối chiếu lần hoàn tác: yêu cầu cũ còn ghi vào trung tâm. */
export async function writeLateAtCenter(
	h: MergeHarness,
	size: number,
): Promise<void> {
	await addActivity(h, size, TARGET, "zqe", {
		classes: HOME,
		students: HOME,
		content: CENTER_TOO,
	});
	const now = String(h.clock.now);
	const late = { id: "'late:' || t.id", org_id: text(TARGET) };
	const lastWithHistory = Math.floor(size * 0.75);
	await h.client.migrate([
		// Làm lại đúng bài mà hồ sơ giữ lịch sử đã có. Học viên có số lớn đã đổi chỗ học
		// (nơi cũ) hoặc sắp được ghi danh ở dưới (trung tâm).
		...(
			[
				["zqd", HOME, `<= ${size / 2}`],
				["zqj", CENTER, `BETWEEN ${size / 2 + 1} AND ${lastWithHistory}`],
			] as const
		).map(([tag, students, chosen]) =>
			copyRows(
				"quiz_attempt",
				`${rowsLike("quiz_attempt", `${tag}s`)} AND ${numberOf("t.id")} ${chosen}`,
				{
					...late,
					student_id: `replace(t.id, 'quiz_attempt:${tag}', 'student:${students}')`,
				},
			),
		),
		// Ghi danh đang học mà hồ sơ của học viên ở nơi kia.
		copyRows(
			"enrollment",
			`${rowsLike("enrollment", `${CENTER}s`)} AND ${numberOf("t.id")} > ${lastWithHistory}`,
			{ ...late, class_id: text(`class:${HOME}w1`) },
		),
		copyRows("enrollment", rowsLike("enrollment", `${HOME}w`), {
			...late,
			class_id: text(`class:${CENTER}w1`),
		}),
		// Dòng mang khóa mà một dòng ở nhà đang giữ.
		...RETURNING_KEYS.flatMap(([table, , kind]) => [
			copyRows(table, rowsLike(table, `${HOME}w`), late),
			...(kind
				? [ownedBy(kind, table, `t.id LIKE 'late:${table}:%'`, TARGET)]
				: []),
		]),
		copyRows("student", rowsLike("student", `${HOME}w`), {
			...late,
			created_at: now,
		}),
		copyRows("enrollment", rowsLike("enrollment", `${HOME}w`), {
			id: "'late-home:' || t.id",
			org_id: text(TARGET),
			class_id: text(`class:${HOME}w2`),
			student_id: "'late:' || t.student_id",
		}),
		copyRows(
			"feedback_trigger_rule",
			rowsLike("feedback_trigger_rule", `${HOME}s`),
			{
				...late,
				uniqueness_key: `replace(t.uniqueness_key, '${SOURCE}', '${TARGET}')`,
			},
		),
	]);
}
