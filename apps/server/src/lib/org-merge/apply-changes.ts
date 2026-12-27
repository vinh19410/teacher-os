import { normalizeVocabGroupName } from "@teacher-os/api/contracts";
import { CLASS_SCOPED_ROLE } from "@teacher-os/auth/role";
import { type SQL, sql } from "drizzle-orm";
import { SUPERSEDED_LIBRARY_REF_MARKER } from "../study-pack-clone";
import type { BankHandover } from "./bank-accounts";
import { type CellChange, inLedger, tableName } from "./ledger-statements";
import {
	holdsOwnPrompt,
	PRIVATE_KINDS,
	privateContent,
} from "./private-content";
import {
	broughtByOtherMerge,
	FOLLOWING_TABLES,
	isPartOfMerge,
	isReplacedStudent,
	MOVING_TABLES,
	studentAfterMerge,
} from "./row-selection";
import { type MergeScope, ruleOf } from "./rules";
import {
	lateStudentId,
	STUDENT_KEY_TABLES,
	studentCopyValues,
	studentKeyTaken,
} from "./student-copies";

/** Mọi thứ cần để dựng các câu lệnh của một lần gộp. */
export interface MergePlan {
	batchId: string;
	scope: MergeScope;
	teacherUserId: string;
	/** Chỉ dùng làm hậu tố cho tên bị trùng. */
	teacherName: string;
	/** Super admin đang thực hiện. */
	createdBy: string | null;
	now: Date;
	bank: BankHandover;
	/**
	 * Lượt quét dòng ghi muộn. Khóa trùng mà lúc gộp phải dừng lại để người duyệt xử
	 * lý thì ở đây phải tự giải quyết được: dừng nghĩa là giáo viên bị khóa mãi.
	 */
	late?: boolean;
}

const t = (table: string): SQL => tableName(table);
const col = (table: string, column: string): SQL =>
	sql`${tableName(table)}.${sql.identifier(column)}`;

/** D1 gửi mọi số dưới dạng số thực; ép về số nguyên để sổ không ghi "….0". */
const nowSql = ({ now }: MergePlan): SQL =>
	sql`cast(${now.getTime()} as integer)`;

/** Dòng của bảng thuộc phần đang được chuyển. */
const moving = (table: string, { scope }: MergePlan): SQL =>
	isPartOfMerge(table, t(table), scope);

/** Trung tâm đích đã có dòng khớp `match`. */
const takenAtTarget = (table: string, plan: MergePlan, match: SQL): SQL =>
	sql`EXISTS (SELECT 1 FROM ${t(table)} other WHERE other.org_id = ${plan.scope.targetOrgId} AND ${match})`;

/* ---------- Khóa trùng ---------- */

interface NameKey {
	table: string;
	column: string;
	/** `other` có cùng khóa với dòng đang xét khi tên của nó là `name`. */
	matches: (name: SQL) => SQL;
	/** Hậu tố ở dạng cột này lưu. */
	normalize?: (suffix: string) => string;
}

const vocabGroupMatch = (name: SQL) => sql`other.normalized_name = ${name}`;

const NAME_KEYS: Readonly<Record<string, readonly NameKey[]>> = {
	material_folder_org_parent_name_uq: [
		{
			table: "material_folder",
			column: "name",
			matches: (name) =>
				sql`coalesce(other.parent_id, '') = coalesce(${col("material_folder", "parent_id")}, '') AND other.name = ${name}`,
		},
	],
	course_category_org_name_uq: [
		{
			table: "course_category",
			column: "name",
			matches: (name) => sql`lower(trim(other.name)) = lower(trim(${name}))`,
		},
	],
	course_org_category_name_uq: [
		{
			table: "course",
			column: "name",
			matches: (name) =>
				sql`other.category_id = ${col("course", "category_id")} AND lower(trim(other.name)) = lower(trim(${name}))`,
		},
	],
	vocab_group_org_normalized_name_uq: [
		{
			table: "vocab_group",
			column: "normalized_name",
			matches: vocabGroupMatch,
			normalize: (suffix) => ` ${normalizeVocabGroupName(suffix)}`,
		},
	],
};

function nameChanges(plan: MergePlan): CellChange[] {
	const owner = plan.teacherName.trim().slice(0, 60) || "Giáo viên";
	const usual = ` (${owner})`;
	const longer = ` (${owner} ${plan.batchId.slice(0, 8)})`;
	return Object.values(NAME_KEYS).flatMap((keys) =>
		keys.flatMap(({ table, column, matches, normalize = (s) => s }) => {
			const current = col(table, column);
			const collides = takenAtTarget(table, plan, matches(current));
			const withUsual = sql`${current} || ${normalize(usual)}`;
			// Tên kèm hậu tố cũng có thể đã có: hai giáo viên trùng tên, hoặc lần gộp
			// trước để lại.
			const usualIsTaken = sql`EXISTS (SELECT 1 FROM ${t(table)} other WHERE other.org_id IN (${plan.scope.sourceOrgId}, ${plan.scope.targetOrgId}) AND ${matches(withUsual)})`;
			const renamed = (name: SQL, short: string, long: string): SQL =>
				sql`${name} || CASE WHEN ${usualIsTaken} THEN ${long} ELSE ${short} END`;
			const rows = sql`${moving(table, plan)} AND ${collides}`;
			const changes: CellChange[] = [
				{
					table,
					field: column,
					rows,
					value: renamed(current, normalize(usual), normalize(longer)),
				},
			];
			if (table === "vocab_group") {
				changes.push({
					table,
					field: "name",
					rows,
					value: renamed(col(table, "name"), usual, longer),
				});
			}
			return changes;
		}),
	);
}

const SURVEY_RULE = "feedback_trigger_rule";
const DISPATCH = "feedback_dispatch";
const PROMPT_OWNER = "prompt_owner";
const STUDENT_TABLE = "student";

const IDEMPOTENT_ROWS = [
	["notification_record", "idempotency_key"],
	["teacher_notification", "idempotency_key"],
	[DISPATCH, "manual_dedupe_key"],
] as const;

const LIBRARY_COPIES = ["assignment_prompt", "assignment_test"] as const;
const TEST = "assignment_test";

/**
 * Bộ đề đã sang trung tâm từ lượt trước. Lệnh ghép đề đang chạy dở lúc gộp vẫn có
 * thể gắn đề riêng vào nó, và khi đó cả trung tâm đọc được đề ấy.
 */
const movedEarlier = (row: SQL, plan: MergePlan): SQL | undefined =>
	plan.late
		? sql`(${row}.org_id = ${plan.scope.targetOrgId} AND ${row}.library_ref IS NOT NULL AND ${inLedger(plan.batchId, TEST, sql`${row}.id`, "org_id")})`
		: undefined;

/** Bản sao bộ đề thư viện mà giáo viên đã thay ít nhất một phần bằng đề của mình. */
const ownLibraryTests = (plan: MergePlan): SQL => {
	const earlier = movedEarlier(t(TEST), plan);
	const included = moving(TEST, plan);
	return sql`(${earlier ? sql`(${included} OR ${earlier})` : included}
		AND instr(${col(TEST, "library_ref")}, ${SUPERSEDED_LIBRARY_REF_MARKER}) = 0
		AND ${holdsOwnPrompt(col(TEST, "id"), plan.scope)})`;
};

/** Khóa của bản chuyển sang nhường chỗ cho dòng đã có ở đích. */
function yieldedKeyChanges(plan: MergePlan): CellChange[] {
	const sameKey = (table: string, column: string): SQL =>
		sql`${moving(table, plan)} AND ${takenAtTarget(table, plan, sql`other.${sql.identifier(column)} = ${col(table, column)}`)}`;
	const cleared = (table: string, field: string): CellChange => ({
		table,
		field,
		rows: sameKey(table, field),
		value: sql`NULL`,
	});
	const invitation = "student_invitation";
	return [
		...LIBRARY_COPIES.map(
			(table): CellChange => ({
				table,
				field: "library_ref",
				// Bộ đề có đề riêng cũng nhường khóa, để trung tâm nhận bản sạch của thư viện.
				rows:
					table === TEST
						? sql`(${sameKey(table, "library_ref")} OR ${ownLibraryTests(plan)})`
						: sameKey(table, "library_ref"),
				value: sql`${col(table, "library_ref")} || '@superseded:' || ${col(table, "id")}`,
			}),
		),
		// Bản cũ của bài test thư viện không được mở cho học viên tự luyện nữa.
		{
			table: TEST,
			field: "status",
			rows: sameKey(TEST, "library_ref"),
			value: sql`'draft'`,
		},
		// Cột này bắt buộc có giá trị; mã dòng là giá trị chắc chắn không trùng.
		{
			table: "comment_bank",
			field: "operation_id",
			rows: sameKey("comment_bank", "operation_id"),
			value: col("comment_bank", "id"),
		},
		// Khóa chống gửi trùng: cả hai thông báo đều đã có, nên giữ cả hai dòng.
		...IDEMPOTENT_ROWS.map(
			([table, field]): CellChange => ({
				table,
				field,
				rows:
					table === DISPATCH
						? sql`${sameKey(table, field)} AND ${col(table, "status")} = 'pending'`
						: sameKey(table, field),
				value: sql`(${col(table, field)} || ':' || ${col(table, "id")})`,
			}),
		),
		cleared("study_pack", "source_pack_id"),
		cleared("message_template", "default_slug"),
		{
			table: invitation,
			field: "status",
			rows: sql`${moving(invitation, plan)} AND ${col(invitation, "status")} = 'pending' AND ${takenAtTarget(invitation, plan, sql`other.status = 'pending' AND lower(trim(other.email)) = lower(trim(${col(invitation, "email")}))`)}`,
			value: sql`'canceled'`,
		},
	];
}

/* ---------- Học viên trùng, khóa phải tính lại, khóa học mặc định ---------- */

/** Hồ sơ đích đã có một dòng cùng khóa, do trung tâm tạo trong lúc chờ. */
const lateKeyTaken = (table: string, plan: MergePlan): SQL => {
	const student = studentAfterMerge(col(table, "student_id"), plan.scope);
	return studentKeyTaken(
		table,
		t(table),
		table === "vocab_card"
			? sql`other.student_id = ${student}`
			: sql`other.org_id = ${plan.scope.targetOrgId} AND other.student_id = ${student}`,
	);
};

/** Dòng ghi muộn mà hồ sơ đích đã có dòng cùng khóa. */
const lateDuplicates = (table: string, plan: MergePlan): SQL =>
	table === "vocab_card"
		? sql`(${isReplacedStudent(col(table, "student_id"), plan.scope)} AND ${lateKeyTaken(table, plan)})`
		: sql`(${moving(table, plan)} AND ${lateKeyTaken(table, plan)})`;

/** Khóa trùng chỉ sinh ra được trong lúc chờ quét. */
function lateChanges(plan: MergePlan): CellChange[] {
	if (!plan.late) return [];
	const email = col(STUDENT_TABLE, "email");
	const isRule = sql`${moving(SURVEY_RULE, plan)} AND ${col(SURVEY_RULE, "scope")} = 'class'`;
	const ruleKey = ruleOf(SURVEY_RULE).recomputed?.uniqueness_key;
	if (!ruleKey) throw new Error("survey rules have no recomputed key");
	const newKey = ruleKey(t(SURVEY_RULE), plan.scope);
	const ruleIsTaken = sql`${isRule} AND EXISTS (SELECT 1 FROM feedback_trigger_rule other WHERE other.uniqueness_key = ${newKey} AND other.id <> ${col(SURVEY_RULE, "id")})`;
	return [
		...STUDENT_KEY_TABLES.map(
			(table): CellChange => ({
				table,
				field: "student_id",
				rows: lateDuplicates(table, plan),
				value: lateStudentId(plan.batchId, col(table, "student_id")),
			}),
		),
		{
			table: "enrollment",
			field: "status",
			rows: lateDuplicates("enrollment", plan),
			value: sql`'removed'`,
		},
		// Hồ sơ đã có ở trung tâm giữ đường đăng nhập.
		{
			table: STUDENT_TABLE,
			field: "email",
			rows: sql`${moving(STUDENT_TABLE, plan)} AND NOT ${isReplacedStudent(col(STUDENT_TABLE, "id"), plan.scope)} AND trim(${email}) <> '' AND ${takenAtTarget(STUDENT_TABLE, plan, sql`lower(trim(other.email)) = lower(trim(${email}))`)}`,
			value: sql`''`,
		},
		{
			table: SURVEY_RULE,
			field: "uniqueness_key",
			rows: ruleIsTaken,
			value: sql`(${newKey} || ':' || ${col(SURVEY_RULE, "id")})`,
		},
		{ table: SURVEY_RULE, field: "enabled", rows: ruleIsTaken, value: sql`0` },
	];
}

function studentChanges(plan: MergePlan): CellChange[] {
	if (plan.scope.studentPairs.length === 0) return [];
	return [...MOVING_TABLES, ...FOLLOWING_TABLES].flatMap((table) =>
		Object.entries(ruleOf(table).references ?? {})
			.filter(([, reference]) => reference.type === "student")
			.map(([field]): CellChange => {
				const current = col(table, field);
				const replaced = isReplacedStudent(current, plan.scope);
				return {
					table,
					field,
					rows:
						ruleOf(table).action.type === "move"
							? sql`${moving(table, plan)} AND ${replaced}`
							: replaced,
					value: studentAfterMerge(current, plan.scope),
				};
			}),
	);
}

function recomputedChanges(plan: MergePlan): CellChange[] {
	return MOVING_TABLES.flatMap((table) =>
		Object.entries(ruleOf(table).recomputed ?? {}).map(
			([field, value]): CellChange => ({
				table,
				field,
				rows: moving(table, plan),
				value: value(t(table), plan.scope),
			}),
		),
	);
}

/** Khóa mặc định ở lại, nên bài kiểm tra đầu vào trỏ sang khóa cùng tên ở đích. */
function finalCourseChange(plan: MergePlan): CellChange {
	const table = "placement_test_submission";
	const { sourceOrgId, targetOrgId } = plan.scope;
	return {
		table,
		field: "final_course_id",
		rows: sql`${moving(table, plan)} AND EXISTS (
			SELECT 1 FROM course k WHERE k.id = ${col(table, "final_course_id")} AND k.org_id = ${sourceOrgId}
				AND NOT ${isPartOfMerge("course", sql.raw("k"), plan.scope)}
		)`,
		value: sql`(SELECT min(same.id) FROM course k
			JOIN course_category g ON g.id = k.category_id
			JOIN course same ON same.org_id = ${targetOrgId} AND lower(same.name) = lower(k.name)
			JOIN course_category same_group ON same_group.id = same.category_id AND lower(same_group.name) = lower(g.name)
			WHERE k.id = ${col(table, "final_course_id")} AND NOT ${broughtByOtherMerge("course", sql`same.id`, targetOrgId)})`,
	};
}

/* ---------- Khảo sát ---------- */

/** Mã của quy tắc theo lớp thay cho một quy tắc của cả trung tâm. */
const classRuleId = (plan: MergePlan, ruleId: SQL, classId: SQL): SQL =>
	sql`(${`merge:${plan.batchId}:`} || ${ruleId} || ':' || ${classId})`;

/**
 * Quy tắc cho mọi lớp sẽ tính cả lớp của giáo viên khác khi sang trung tâm, nên
 * được thay bằng một quy tắc cho mỗi lớp được chuyển. Chỉ xét biểu mẫu của chính
 * nơi này: biểu mẫu dùng chung không bao giờ tự gửi trong một trung tâm.
 */
const orgWideRulesPerClass = (plan: MergePlan): SQL =>
	sql`FROM feedback_trigger_rule r
		JOIN feedback_form f ON f.id = r.form_id AND f.org_id = r.org_id
		JOIN class c ON c.org_id = r.org_id AND (r.class_type IS NULL OR r.class_type = c.type)
		WHERE r.org_id = ${plan.scope.sourceOrgId} AND r.scope = 'org' AND r.enabled = 1
			AND NOT EXISTS (
				SELECT 1 FROM feedback_trigger_rule own
				WHERE own.scope = 'class' AND own.class_id = c.id AND own.form_id = r.form_id
					AND own.trigger_type = r.trigger_type AND own.milestone_session_number IS r.milestone_session_number
			)
			-- Hai quy tắc khác loại lớp có thể cùng khớp một lớp; một là đủ.
			AND r.id = (
				SELECT min(twin.id) FROM feedback_trigger_rule twin
				WHERE twin.org_id = r.org_id AND twin.scope = 'org' AND twin.enabled = 1 AND twin.form_id = r.form_id
					AND twin.trigger_type = r.trigger_type AND twin.milestone_session_number IS r.milestone_session_number
					AND (twin.class_type IS NULL OR twin.class_type = c.type)
			)`;

/** Cùng kết quả với `buildFeedbackRuleUniquenessKey`; `changes` thay các cột. */
export function ruleKeySql(
	rule: SQL,
	changes: { formId?: SQL; scope?: SQL; orgId?: SQL; classId?: SQL } = {},
): SQL {
	const {
		formId = sql`${rule}.form_id`,
		scope = sql`${rule}.scope`,
		orgId = sql`${rule}.org_id`,
		classId = sql`${rule}.class_id`,
	} = changes;
	const classType = changes.scope ? sql`NULL` : sql`${rule}.class_type`;
	return sql`(${formId} || ':' || ${scope} || ':' || ${orgId} || ':' || coalesce(${classId}, 'all') || ':' || coalesce(${classType}, 'all') || ':' || ${rule}.trigger_type || ':' || coalesce(${rule}.milestone_session_number, 'end'))`;
}

/** Khóa của quy tắc theo lớp thay cho một quy tắc của cả trung tâm. */
export const classRuleKeySql = (rule: SQL, orgId: SQL, classId: SQL): SQL =>
	ruleKeySql(rule, { scope: sql`'class'`, orgId, classId });

/**
 * Lượt gửi cũ được gắn sang quy tắc của lớp. Khóa chống gửi trùng chứa mã quy
 * tắc, nên nếu giữ mã cũ thì học viên đã nhận khảo sát sẽ nhận lại lần nữa.
 */
function surveyChanges(plan: MergePlan): CellChange[] {
	const rule = col(DISPATCH, "trigger_rule_id");
	const replacement = classRuleId(plan, rule, col(DISPATCH, "class_id"));
	const enrollmentId = col(DISPATCH, "enrollment_id");
	const rows = sql`${moving(DISPATCH, plan)} AND ${inLedger(plan.batchId, SURVEY_RULE, replacement, "")}`;
	const dedupeKey = sql`('auto:' || ${replacement} || ':' || ${enrollmentId})`;
	// Trong lúc chờ, trung tâm có thể đã gửi đúng khảo sát này theo quy tắc mới.
	const isSent = sql`EXISTS (SELECT 1 FROM feedback_dispatch other WHERE other.auto_dedupe_key = ${dedupeKey})`;
	return [
		{
			table: SURVEY_RULE,
			field: "enabled",
			rows: sql`${moving(SURVEY_RULE, plan)} AND ${col(SURVEY_RULE, "scope")} = 'org'`,
			value: sql`0`,
		},
		{ table: DISPATCH, field: "trigger_rule_id", rows, value: replacement },
		{
			table: DISPATCH,
			field: "auto_dedupe_key",
			rows: sql`${rows} AND ${col(DISPATCH, "auto_dedupe_key")} = 'auto:' || ${rule} || ':' || ${enrollmentId}`,
			value: sql`(${dedupeKey} || CASE WHEN ${isSent} THEN ':' || ${col(DISPATCH, "id")} ELSE '' END)`,
		},
	];
}

/* ---------- Tập hợp ---------- */

/** Đổi được nhiều lần: mỗi lần chỉ chạm tới dòng còn ở trung tâm nguồn. */
export function repeatableChanges(plan: MergePlan): CellChange[] {
	const { sourceOrgId, targetOrgId } = plan.scope;
	const ownedRows = sql`${col(PROMPT_OWNER, "org_id")} = ${sourceOrgId}`;
	return [
		// Mỗi ô chỉ được ghi sổ một lần, nên cách giải quyết khóa trùng đứng trước.
		...lateChanges(plan),
		...studentChanges(plan),
		...recomputedChanges(plan),
		...nameChanges(plan),
		...yieldedKeyChanges(plan),
		finalCourseChange(plan),
		...surveyChanges(plan),
		{
			table: "organization_holiday",
			field: "scope",
			rows: sql`${moving("organization_holiday", plan)} AND ${col("organization_holiday", "scope")} = 'org'`,
			value: sql`'classes'`,
		},
		{
			table: "mcp_token",
			field: "revoked_at",
			rows: sql`${col("mcp_token", "org_id")} = ${sourceOrgId} AND ${col("mcp_token", "revoked_at")} IS NULL`,
			value: nowSql(plan),
		},
		// Nội dung đã được đánh dấu là riêng từ một lần gộp trước: dấu cũ phải đổi
		// theo, nếu không cả trung tâm sẽ thấy nội dung đó.
		{
			table: PROMPT_OWNER,
			field: "org_id",
			rows: ownedRows,
			value: sql`${targetOrgId}`,
		},
		{
			table: PROMPT_OWNER,
			field: "owner_user_id",
			rows: ownedRows,
			value: sql`${plan.teacherUserId}`,
		},
		// Chia sẻ ở trung tâm cũ, hay soạn cho lớp ở đó, không có nghĩa ở trung tâm mới.
		...["class_id", "shared_at", "shared_by"].map(
			(field): CellChange => ({
				table: PROMPT_OWNER,
				field,
				rows: ownedRows,
				value: sql`NULL`,
			}),
		),
	];
}

/**
 * Chỉ đổi đúng một lần, trong lô đầu tiên. Quét lại mà chạy cả nhóm này thì số dư
 * ví có thể bị cộng hai lần.
 */
export function oneTimeChanges(plan: MergePlan): CellChange[] {
	const { sourceOrgId, targetOrgId } = plan.scope;
	const orgRow = (table: string, orgId: string) =>
		sql`${col(table, "org_id")} = ${orgId}`;
	const membership = (field: string, value: SQL): CellChange => ({
		table: "membership",
		field,
		rows: sql`${orgRow("membership", sourceOrgId)} AND ${col("membership", "user_id")} = ${plan.teacherUserId}`,
		value,
	});
	const bankLink = (orgId: string, field: string, value: SQL): CellChange => ({
		table: "org_bank_link",
		field,
		rows: orgRow("org_bank_link", orgId),
		value,
	});
	const carried = sql`(SELECT coalesce(max(old_one.balance), 0) FROM credit_wallet old_one WHERE old_one.org_id = ${sourceOrgId})`;
	return [
		membership("org_id", sql`${targetOrgId}`),
		membership("role", sql`${CLASS_SCOPED_ROLE}`),
		bankLink(sourceOrgId, "status", sql`'none'`),
		bankLink(sourceOrgId, "account_number", sql`''`),
		bankLink(sourceOrgId, "va_code", sql`''`),
		bankLink(sourceOrgId, "past_bank_account_xids", sql`'[]'`),
		bankLink(
			targetOrgId,
			"past_bank_account_xids",
			sql`${plan.bank.targetPastAfter}`,
		),
		{
			table: "weekly_student_report_config",
			field: "enabled",
			rows: orgRow("weekly_student_report_config", sourceOrgId),
			value: sql`0`,
		},
		{
			table: "credit_wallet",
			field: "balance",
			rows: orgRow("credit_wallet", targetOrgId),
			value: sql`(${col("credit_wallet", "balance")} + ${carried})`,
		},
		{
			table: "credit_wallet",
			field: "balance",
			rows: orgRow("credit_wallet", sourceOrgId),
			value: sql`0`,
		},
	];
}

/* ---------- Dòng thêm mới ---------- */

/** Dòng công cụ thêm vào; tách ngược chỉ gỡ đúng những dòng này. */
export interface RowInsert {
	table: string;
	rowId: SQL;
	/** Giá trị theo thứ tự cột của bảng. */
	values: readonly SQL[];
	from: SQL;
}

export function rowInserts(plan: MergePlan): RowInsert[] {
	const { sourceOrgId, targetOrgId } = plan.scope;
	const now = nowSql(plan);
	const mergeId = (...parts: SQL[]): SQL =>
		sql`(${`merge:${plan.batchId}:`} || ${sql.join(parts, sql` || ':' || `)})`;
	const ruleId = classRuleId(plan, sql`r.id`, sql`c.id`);
	const holidayClassId = mergeId(sql`h.id`, sql`c.id`);
	const assignmentId = mergeId(sql`c.id`);
	const lateId = lateStudentId(plan.batchId, sql`s.id`);
	const history: RowInsert = {
		table: STUDENT_TABLE,
		rowId: lateId,
		values: studentCopyValues(sql.raw("s"), {
			id: lateId,
			orgId: targetOrgId,
			history: sql.raw("1"),
		}),
		from: sql`FROM student s WHERE NOT EXISTS (SELECT 1 FROM student made WHERE made.id = ${lateId}) AND (${sql.join(
			STUDENT_KEY_TABLES.map(
				(table) =>
					sql`s.id IN (SELECT ${col(table, "student_id")} FROM ${t(table)} WHERE ${lateDuplicates(table, plan)})`,
			),
			sql` OR `,
		)})`,
	};
	return [
		...(plan.late ? [history] : []),
		{
			table: "class_teacher_assignment",
			rowId: assignmentId,
			values: [
				assignmentId,
				sql`${targetOrgId}`,
				sql`c.id`,
				sql`${plan.teacherUserId}`,
				sql`${plan.createdBy}`,
				now,
			],
			from: sql`FROM class c WHERE c.org_id = ${sourceOrgId} AND NOT EXISTS (
				SELECT 1 FROM class_teacher_assignment a WHERE a.class_id = c.id AND a.user_id = ${plan.teacherUserId}
			)`,
		},
		...PRIVATE_KINDS.map(
			(kind): RowInsert => ({
				table: "prompt_owner",
				rowId: sql`json_array(${sql.raw(`'${kind}'`)}, item.id)`,
				values: [
					sql.raw(`'${kind}'`),
					sql`item.id`,
					sql`${targetOrgId}`,
					sql`${plan.teacherUserId}`,
					sql`NULL`,
					sql`NULL`,
					sql`NULL`,
					now,
				],
				from: sql`${privateContent(kind, plan.scope, kind === "test" ? movedEarlier(sql.raw("item"), plan) : undefined)} AND NOT EXISTS (
					SELECT 1 FROM prompt_owner o WHERE o.kind = ${sql.raw(`'${kind}'`)} AND o.item_id = item.id
				)`,
			}),
		),
		{
			table: "organization_holiday_class",
			rowId: holidayClassId,
			values: [holidayClassId, sql`h.id`, sql`c.id`],
			from: sql`FROM organization_holiday h JOIN class c ON c.org_id = h.org_id
				WHERE h.org_id = ${sourceOrgId} AND h.scope = 'org' AND NOT EXISTS (
					SELECT 1 FROM organization_holiday_class hc WHERE hc.holiday_id = h.id AND hc.class_id = c.id
				)`,
		},
		{
			table: SURVEY_RULE,
			rowId: ruleId,
			values: [
				ruleId,
				sql`r.form_id`,
				sql`r.trigger_type`,
				sql`r.milestone_session_number`,
				sql`'class'`,
				sql`${targetOrgId}`,
				sql`c.id`,
				sql`NULL`,
				classRuleKeySql(sql`r`, sql`${targetOrgId}`, sql`c.id`),
				sql`1`,
				// Mốc đã qua trước lúc gộp không bao giờ được gửi lại.
				sql`max(r.effective_from, ${now})`,
				sql`r.created_by_user_id`,
				sql`r.created_by_email`,
				now,
				now,
			],
			from: orgWideRulesPerClass(plan),
		},
		{
			table: "teacher_notification_read",
			rowId: sql`json_array(n.id, ${plan.teacherUserId})`,
			values: [sql`n.id`, sql`${plan.teacherUserId}`, sql`n.read_at`],
			from: sql`FROM teacher_notification n WHERE n.org_id = ${sourceOrgId} AND n.read_at IS NOT NULL AND NOT EXISTS (
				SELECT 1 FROM teacher_notification_read seen WHERE seen.notification_id = n.id AND seen.user_id = ${plan.teacherUserId}
			)`,
		},
	];
}

/** Khóa có cách xử lý riêng; test bắt danh sách này khớp với `rules.ts`. */
export const RESOLVED_KEYS: ReadonlySet<string> = new Set([
	...Object.keys(NAME_KEYS),
	"assignment_prompt_org_library_ref_uq",
	"assignment_test_org_library_ref_uq",
	"comment_bank_org_operation_uidx",
	"study_pack_org_source_pack_uq",
	"message_template_org_default_slug_uq",
	"student_invitation_org_email_pending_uq",
	"notification_record_org_idempotency_key",
	"teacher_notification_org_idempotency_key",
	"feedback_dispatch_pending_manual_uq",
]);
