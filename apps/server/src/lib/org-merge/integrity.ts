import { TRIAL_CREDITS } from "@teacher-os/api/contracts";
import { orgMergeBatch } from "@teacher-os/db/schema/org-merge";
import { type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../app";
import { isBankTestSql, privateIds } from "../access/class-scope";
import type { FoundDifference } from "./differences";
import { inventoryOf } from "./inventory";
import { inLedger, type MergeStatement, tableName } from "./ledger-statements";
import { PRIVATE_KINDS, privateTable } from "./private-content";
import {
	FOLLOWING_TABLES,
	MOVING_TABLES,
	rowIdOf,
	rowMatches,
} from "./row-selection";
import { type MergeScope, ruleOf, TABLE_RULES } from "./rules";
import { constant, literal } from "./sql-constant";

/**
 * Các con số ghi lại ngay trong lô vừa đổi dữ liệu, để bước đối chiếu sau thời gian
 * chờ biết có gì bị mất hay bị sửa từ lúc đó. Dòng người dùng thêm vào trong lúc
 * chờ không làm lệch: phép đếm chỉ tính dòng có trong sổ, và bảng không ghi sổ từng
 * dòng thì chỉ được phép tăng.
 */
export type Stage = "merge" | "split";

interface Metric {
	value: SQL;
	/** Giá trị về sau so với giá trị ghi trong lô. */
	keep: "same" | "at-least";
	/** Xem `FoundDifference`. */
	rowsBehind?: SQL;
	acceptable?: boolean;
	listsWhatIsLeft?: boolean;
	/** Giá trị đúng khi thứ được đo chỉ ra đời sau lô, lúc đó sổ ghi `null`. */
	whenCreatedLater?: number;
}
export type Metrics = Readonly<Record<string, Metric>>;

export interface IntegrityScope {
	batchId: string;
	scope: MergeScope;
	/** Giai đoạn mà giáo viên đã được mở khóa trước khi đối chiếu. */
	releasedIn?: Stage | null;
}

const entry = (
	{ batchId }: IntegrityScope,
	table: string,
	rowId: SQL,
	fields: readonly string[],
): SQL =>
	sql`${rowId} IN (SELECT e.row_id FROM org_merge_ledger e WHERE e.batch_id = ${constant(batchId)} AND e.table_name = ${literal(table)} AND e.field IN (${sql.join(fields.map(literal), sql`, `)}))`;

const amount = (table: string, value: string, where: SQL): SQL =>
	sql`(SELECT ${sql.raw(value)} FROM ${tableName(table)} WHERE ${where})`;

const orgAfter = ({ scope }: IntegrityScope, stage: Stage): string =>
	stage === "merge" ? scope.targetOrgId : scope.sourceOrgId;

/** Ô trong sổ cho biết một dòng thuộc phần đã chuyển; dòng công cụ thêm có ô rỗng. */
const ownFields = (stage: Stage, table?: string): string[] =>
	stage === "merge"
		? ["org_id", ...(table === "feedback_trigger_rule" ? [""] : [])]
		: ["org_id", "undo:org_id"];

/** Dòng của lần gộp này đang nằm đúng bên sau lô. */
export function inOwnRows(
	input: IntegrityScope,
	stage: Stage,
	table: string,
): SQL {
	const t = tableName(table);
	const orgId = orgAfter(input, stage);
	const fields = ownFields(stage, table);
	const { action } = ruleOf(table);
	if (action.type !== "follow") {
		return sql`${t}.org_id = ${constant(orgId)} AND ${entry(input, table, rowIdOf(table, t), fields)}`;
	}
	const parent = inventoryOf(table).foreignKeys[action.via];
	if (!parent) throw new Error(`${table}.${action.via} has no parent table`);
	const via = sql`${t}.${sql.identifier(action.via)}`;
	const own = sql`(${entry(input, parent, via, fields)} AND EXISTS (SELECT 1 FROM ${tableName(parent)} holder WHERE holder.id = ${via} AND holder.org_id = ${constant(orgId)}))`;
	// Dữ liệu của hồ sơ trùng nằm dưới hồ sơ đích, vốn không có trong sổ.
	return parent === "student" && stage === "merge"
		? sql`(${own} OR ${entry(input, table, rowIdOf(table, t), ["student_id"])})`
		: own;
}

/** Bảng còn dòng ở lại không gian riêng sau khi gộp. */
const KEPT_TABLES = Object.keys(TABLE_RULES).filter((table) => {
	const { action } = ruleOf(table);
	return (
		inventoryOf(table).hasOrgId &&
		(action.type === "stay" ||
			(action.type === "convert" &&
				!/^(membership|prompt_owner)$/.test(table)) ||
			(action.type === "move" && (action.stays || table === "student")))
	);
});

/**
 * Số dư của ví so với những gì sổ credit đã ghi; `NULL` khi chưa có ví. Ví mới tạo có
 * sẵn credit dùng thử mà sổ không ghi, nên hiệu này của nó phải đúng bằng số đó.
 */
const walletDrift = (orgId: string): SQL =>
	sql`(SELECT w.balance - (SELECT coalesce(sum(log.credit_delta), 0) FROM credit_usage_log log WHERE log.org_id = ${constant(orgId)} AND log.tx_status IN ('settled', 'transferred')) FROM credit_wallet w WHERE w.org_id = ${constant(orgId)})`;

/**
 * Bảng mà ứng dụng có thật chức năng xóa dòng, trực tiếp hoặc theo dòng cha. Chỉ ở
 * những bảng này thì một dòng mất đi mới có thể là do trung tâm tự làm. Hóa đơn, giao
 * dịch và học viên không bao giờ có mặt: mất một dòng nào là phải tìm ra nguyên nhân.
 */
const DELETED_BY_THE_CENTER: ReadonlySet<string> = new Set([
	"ai_grading_draft",
	"assignment_prompt",
	"assignment_test",
	"assignment_test_part",
	"attendance_absence_shift",
	"class_assignment",
	"class_assignment_target",
	"class_material",
	"class_session",
	"class_session_meeting",
	"course",
	"course_category",
	"enrollment",
	"exam_import_job",
	"feedback_dispatch",
	"feedback_form",
	"feedback_manual_batch",
	"feedback_question",
	"feedback_trigger_rule",
	"grading_feedback_audio_draft",
	"holiday_session_cancel",
	"holiday_session_shift",
	"lesson",
	"lesson_material",
	"material",
	"material_folder",
	"message_template",
	"notification_record",
	"org_event",
	"organization_holiday",
	"organization_holiday_class",
	"quiz_attempt",
	"quiz_attempt_annotation",
	"quiz_attempt_media",
	"session_package",
	"speaking_transcript_analysis",
	"student_invitation",
	"study_pack",
	"study_pack_item",
	"syllabus",
	"syllabus_lesson",
	"syllabus_lesson_material",
	"syllabus_module",
	"vocab_card",
	"vocab_deck",
	"vocab_group",
	"vocab_suggestion",
	"vocab_word",
]);

/**
 * Người dùng của nơi nhận có thể đã tự sửa hay xóa dữ liệu trong lúc chờ. Sau khi hoàn
 * tác, điều đó chỉ đúng khi giáo viên được mở khóa **trong lúc hoàn tác**: lần mở khóa
 * lúc gộp đã được đối chiếu xong, hoặc đã khóa lại, trước khi dữ liệu trở về.
 */
export const isInUse = (input: IntegrityScope, stage: Stage): boolean =>
	stage === "merge" || input.releasedIn === "split";

/**
 * Sau khi hoàn tác, không gian riêng chỉ có một thành viên và người đó đang bị khóa
 * ghi. Chỉ học viên còn xóa được dòng: file ghi âm của bài chưa nộp.
 */
export const DELETABLE_TABLES: Readonly<Record<Stage, ReadonlySet<string>>> = {
	merge: DELETED_BY_THE_CENTER,
	split: new Set(["quiz_attempt_media"]),
};

export function metricsOf(input: IntegrityScope, stage: Stage): Metrics {
	const { scope } = input;
	const rows = (table: string, keep: Metric["keep"]): [string, Metric] => [
		`rows:${table}`,
		{
			value: amount(table, "count(*)", inOwnRows(input, stage, table)),
			keep,
			...(DELETED_BY_THE_CENTER.has(table)
				? {
						rowsBehind: rowsBehindCount(input, stage, table),
						listsWhatIsLeft: ruleOf(table).action.type === "follow",
						acceptable:
							isInUse(input, stage) || DELETABLE_TABLES[stage].has(table),
					}
				: {}),
		},
	];
	const wallet = (orgId: string): Metric => ({
		value: walletDrift(orgId),
		keep: "same",
		whenCreatedLater: TRIAL_CREDITS,
	});
	return {
		...Object.fromEntries([
			...MOVING_TABLES.map((table) => rows(table, "same")),
			...FOLLOWING_TABLES.map((table) => rows(table, "at-least")),
			...(stage === "merge" ? KEPT_TABLES : []).map(
				(table): [string, Metric] => [
					`kept:${table}`,
					{
						value: amount(
							table,
							"count(*)",
							sql`org_id = ${constant(scope.sourceOrgId)}`,
						),
						keep: "at-least",
					},
				],
			),
		]),
		"money:wallet-source": wallet(scope.sourceOrgId),
		"money:wallet-center": wallet(scope.targetOrgId),
	};
}

/**
 * Các dòng gây ra số đếm bị lệch: dòng có trong sổ mà không còn ở nơi nhận. Bảng đi
 * theo dòng cha không có từng dòng trong sổ, nên dùng những dòng còn lại.
 */
function rowsBehindCount(
	input: IntegrityScope,
	stage: Stage,
	table: string,
): SQL {
	const t = tableName(table);
	if (ruleOf(table).action.type === "follow") {
		return sql`SELECT ${rowIdOf(table, t)} AS id FROM ${t} WHERE ${inOwnRows(input, stage, table)}`;
	}
	return sql`SELECT DISTINCT e.row_id AS id FROM org_merge_ledger e WHERE e.batch_id = ${constant(input.batchId)} AND e.table_name = ${literal(table)} AND e.field IN (${sql.join(ownFields(stage, table).map(literal), sql`, `)})
		AND NOT EXISTS (SELECT 1 FROM ${t} WHERE ${rowMatches(table, t, sql.raw("e.row_id"))} AND ${t}.org_id = ${constant(orgAfter(input, stage))})`;
}

/** D1 nhận tối đa 32 tham số cho một hàm SQL; `json_set` dùng hai cho mỗi số. */
const METRICS_PER_STATEMENT = 12;

const path = (stage: Stage, name: string): SQL =>
	sql.raw(`'$.${stage}."${name}"'`);

/**
 * Ghi các con số vào lô. `+` và `-` chỉnh số đã ghi, để bao ngoài một lượt quét: số
 * mới gồm cả phần lượt quét đưa sang, còn phần đã mất từ trước vẫn thấy được.
 */
export function recordMetrics(
	db: Db,
	{ batchId }: IntegrityScope,
	stage: Stage,
	metrics: Metrics,
	sign?: "+" | "-",
): MergeStatement[] {
	const update = (countsJson: SQL): MergeStatement => ({
		purpose: "write",
		table: "org_merge_batch",
		query: db
			.update(orgMergeBatch)
			.set({ countsJson })
			.where(sql`id = ${batchId}`),
	});
	const names = Object.entries(metrics);
	const chunks: (typeof names)[] = [];
	for (let i = 0; i < names.length; i += METRICS_PER_STATEMENT) {
		chunks.push(names.slice(i, i + METRICS_PER_STATEMENT));
	}
	const start = update(
		sql`json_set(counts_json, ${sql.raw(`'$.${stage}'`)}, json('{}'))`,
	);
	return [
		...(sign ? [] : [start]),
		...chunks.map((chunk) =>
			update(
				sql`json_set(counts_json, ${sql.join(
					chunk.map(([name, { value }]) => {
						const at = path(stage, name);
						return sign
							? sql`${at}, json_extract(counts_json, ${at}) ${sql.raw(sign)} coalesce(${value}, 0)`
							: sql`${at}, ${value}`;
					}),
					sql`, `,
				)})`,
			),
		),
	];
}

const recordedSchema = z.record(z.string(), z.number().nullable());

export function compareMetrics(
	metrics: Metrics,
	recorded: unknown,
	found: Readonly<Record<string, unknown>>,
): FoundDifference[] {
	const before = recordedSchema.parse(JSON.parse(String(recorded)));
	return Object.entries(metrics).flatMap(([check, metric]) => {
		const { keep, rowsBehind, acceptable, listsWhatIsLeft } = metric;
		const value = found[check];
		// Khi đó chưa có gì để giữ: ví của nơi cũ có thể ra đời sau, lúc màn hình còn
		// mở hỏi tới nó.
		if (before[check] === null && value === null) return [];
		const recorded = before[check] ?? metric.whenCreatedLater;
		const change = value === null ? -1 : Number(value) - (recorded ?? 0);
		if (change === 0 || (keep === "at-least" && change > 0)) return [];
		return [
			{
				check,
				rows: Math.abs(change),
				direction: change > 0 ? "more" : "fewer",
				...(rowsBehind ? { rowsBehind, acceptable, listsWhatIsLeft } : {}),
			},
		];
	});
}

/**
 * Bộ đề kho chung có chứa đề riêng, do lần gộp này mang tới. Kho chung ai cũng đọc
 * được nên đề đó sẽ lộ ra, còn người soạn thì mất quyền với chính đề của mình.
 */
export function exposedPrompts({ batchId, scope }: IntegrityScope): {
	test: SQL;
} {
	const org = scope.targetOrgId;
	return {
		test: sql`(SELECT count(DISTINCT part.test_id) FROM assignment_test_part part
			JOIN assignment_test item ON item.id = part.test_id
			WHERE part.prompt_id IN ${privateIds(org, "prompt")}
				AND item.org_id = ${org} AND ${isBankTestSql(org, sql`item.id`)}
				AND (${inLedger(batchId, "assignment_test", sql`item.id`, "org_id")} OR ${inLedger(batchId, "assignment_prompt", sql`part.prompt_id`, "org_id")}))`,
	};
}

/** Nội dung riêng đã mất dấu chủ sở hữu, nên cả trung tâm sẽ thấy. */
export function unownedContent(input: IntegrityScope): Record<string, SQL> {
	const { batchId, scope } = input;
	return Object.fromEntries(
		PRIVATE_KINDS.map((kind) => {
			const table = privateTable(kind);
			const t = tableName(table);
			return [
				kind,
				sql`(SELECT count(*) FROM org_merge_ledger e JOIN ${t} ON ${rowMatches(table, t, sql`json_extract(e.row_id, '$[1]')`)}
					WHERE e.batch_id = ${constant(batchId)} AND e.table_name = 'prompt_owner' AND e.field IN ('', 'org_id') AND json_extract(e.row_id, '$[0]') = ${literal(kind)}
						AND ${t}.org_id = ${constant(scope.targetOrgId)}
						AND NOT EXISTS (SELECT 1 FROM prompt_owner o WHERE o.kind = ${literal(kind)} AND o.item_id = ${t}.id AND o.org_id = ${constant(scope.targetOrgId)}))`,
			];
		}),
	);
}
