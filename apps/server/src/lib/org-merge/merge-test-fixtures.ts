import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { getTableColumns } from "drizzle-orm/utils";
import type { AppDeps, Db } from "../../app";
import { createCenterHarness } from "../center-test-fixtures";
import { ensureDefaultCourseCatalog } from "../course-catalog";
import { ensureWallet } from "../credits/wallet";
import { ensureDefaultMessageTemplates } from "../message-templates";
import type { MergeEnvironment } from "./blockers";
import { inventoryOf, SCHEMA_INVENTORY } from "./inventory";
import { startMerge, startUndo } from "./merge-control";
import { finishOrgMerge, planOrgMerge, SETTLE_MS } from "./merge-run";
import { checkRollback, finishRollback } from "./rollback-run";
import {
	FOLLOWING_TABLES,
	MOVING_TABLES,
	referencedTable,
} from "./row-selection";
import { type MergeScope, ruleOf } from "./rules";
import { SPLIT_LINKS } from "./split-rules";

export const SOURCE = "org-source";
export const TARGET = "org-center";
export const TEACHER = "teacher-one";
export const NOW = new Date(Date.UTC(2026, 5, 1, 3));
const DAY_MS = 86_400_000;

export const daysAgo = (days: number): Date =>
	new Date(NOW.getTime() - days * DAY_MS);

export const scopeOf = (
	studentPairs: MergeScope["studentPairs"] = [],
): MergeScope => ({ sourceOrgId: SOURCE, targetOrgId: TARGET, studentPairs });

export const environment: MergeEnvironment = {
	now: NOW,
	leadOrgId: TARGET,
	teacherEmails: [],
};

export type MergeHarness = Awaited<ReturnType<typeof createMergeHarness>>;

type Rows<T extends SQLiteTable> = T["$inferInsert"][];

/** Chèn theo từng phần vì D1 chỉ nhận 100 tham số mỗi câu lệnh. */
export async function insertRows<T extends SQLiteTable>(
	db: Db,
	table: T,
	rows: Rows<T>,
): Promise<void> {
	const width = Object.keys(rows[0] ?? {}).length || 1;
	const size = Math.max(1, Math.floor(100 / Math.max(width, 20)));
	const inserts = [];
	for (let i = 0; i < rows.length; i += size) {
		inserts.push(db.insert(table).values(rows.slice(i, i + size)));
	}
	for (let i = 0; i < inserts.length; i += 500) {
		const [first, ...rest] = inserts.slice(i, i + 500);
		if (first) await db.batch([first, ...rest]);
	}
}

/**
 * Một giáo viên có không gian riêng gọn gàng và một trung tâm mới đã sẵn sàng:
 * gộp được ngay. Mỗi test làm hỏng đúng một điều kiện.
 */
export async function createMergeHarness(overrides: Partial<AppDeps> = {}) {
	const h = await createCenterHarness({
		teacherEmails: [`${TEACHER}@example.com`],
		...overrides,
	});
	const { db } = h;
	h.clock.now = NOW.getTime();
	await h.addUser(TEACHER);
	await h.addUser("center-owner");
	await h.addOrg(SOURCE);
	await h.addMember(TEACHER, SOURCE, "teacher");
	await h.addCenter(TARGET, { isDefaultIntake: true });
	await h.addMember("center-owner", TARGET, "owner");
	await db.insert(schema.orgBankLink).values([
		{
			orgId: SOURCE,
			status: "linked",
			accountNumber: "1111111111",
			lastReconciledAt: Math.floor(NOW.getTime() / 1000) - 3600,
		},
		{ orgId: TARGET, status: "linked", accountNumber: "9999999999" },
	]);
	return h;
}

type Values = Record<string, unknown>;
export type Snapshot = Readonly<Record<string, readonly Values[]>>;

/** Toàn bộ cơ sở dữ liệu, đọc thẳng nên giữ nguyên kiểu lưu của từng ô. */
export async function snapshot({ client }: MergeHarness): Promise<Snapshot> {
	const result: Record<string, Values[]> = {};
	for (const name of SCHEMA_INVENTORY.keys()) {
		const key = inventoryOf(name).primaryKey.join(", ");
		const { rows } = await client.execute(
			`SELECT * FROM "${name}" ORDER BY ${key}`,
		);
		result[name] = rows.map((row) => ({ ...row }));
	}
	return result;
}

export interface Differences {
	/** `bảng.cột` và giá trị cũ, mới của từng dòng. */
	changed: { cell: string; id: string; from: unknown; to: unknown }[];
	added: Record<string, string[]>;
	removed: Record<string, string[]>;
}

const isMergeRecord = (table: string): boolean =>
	table.startsWith("org_merge_") || table === "user_write_lock";

/** So hai bản chụp, bỏ qua các bảng ghi lại chính việc gộp. */
export function compare(before: Snapshot, after: Snapshot): Differences {
	const found: Differences = { changed: [], added: {}, removed: {} };
	for (const [table, { primaryKey, columns }] of SCHEMA_INVENTORY) {
		if (isMergeRecord(table)) continue;
		const byId = (rows: readonly Values[] = []) =>
			new Map(
				rows.map((row) => [primaryKey.map((c) => row[c]).join("|"), row]),
			);
		const old = byId(before[table]);
		const now = byId(after[table]);
		const added = [...now.keys()].filter((id) => !old.has(id));
		const removed = [...old.keys()].filter((id) => !now.has(id));
		if (added.length > 0) found.added[table] = added;
		if (removed.length > 0) found.removed[table] = removed;
		for (const [id, row] of old) {
			const next = now.get(id);
			for (const column of next ? columns : []) {
				if (row[column] !== next?.[column]) {
					found.changed.push({
						cell: `${table}.${column}`,
						id,
						from: row[column],
						to: next?.[column],
					});
				}
			}
		}
	}
	return found;
}

/** Kết quả thành công, hoặc báo rõ lý do trong thông báo lỗi của test. */
export function succeeded<T extends { ok: boolean }>(
	result: T,
): Extract<T, { ok: true }> {
	if (!result.ok) throw new Error(JSON.stringify(result));
	return result as Extract<T, { ok: true }>;
}

export const environmentAt = (h: MergeHarness): MergeEnvironment => ({
	...environment,
	now: new Date(h.clock.now),
});

/** Lập lô và chuyển dữ liệu; giáo viên còn bị khóa ghi. */
export async function applyMerge(
	h: MergeHarness,
	scope: MergeScope = scopeOf(),
): Promise<string> {
	const { batchId } = succeeded(
		await planOrgMerge(
			h.db,
			{ scope, adminUserId: "center-owner" },
			environmentAt(h),
		),
	);
	succeeded(
		await startMerge(
			h.db,
			{ batchId, adminUserId: "center-owner" },
			environmentAt(h),
		),
	);
	return batchId;
}

export const SOURCE_TWO = "org-source-two";
export const TEACHER_TWO = "teacher-two";
export const scopeTwo: MergeScope = { ...scopeOf(), sourceOrgId: SOURCE_TWO };

/** Giáo viên thứ hai với không gian riêng và tài khoản ngân hàng riêng. */
export async function addSecondSource(h: MergeHarness): Promise<void> {
	await h.addOrg(SOURCE_TWO);
	await h.addUser(TEACHER_TWO);
	await h.addMember(TEACHER_TWO, SOURCE_TWO, "teacher", NOW);
	await h.db.insert(schema.orgBankLink).values({
		orgId: SOURCE_TWO,
		status: "linked",
		accountNumber: "2222222222",
		lastReconciledAt: NOW.getTime() / 1000,
	});
}

/** Cả ba bước, có chờ như thật. */
export async function merge(
	h: MergeHarness,
	scope: MergeScope = scopeOf(),
): Promise<string> {
	const batchId = await applyMerge(h, scope);
	h.clock.now += SETTLE_MS;
	succeeded(await finishOrgMerge(h.db, batchId, new Date(h.clock.now)));
	return batchId;
}

/** Trả một nguồn về nơi cũ, cả ba bước. */
export async function undo(h: MergeHarness, batchId: string): Promise<void> {
	await takeBack(h, batchId);
	h.clock.now += SETTLE_MS;
	succeeded(await finishRollback(h.db, batchId, new Date(h.clock.now)));
}

/** Xem trước rồi trả dữ liệu; giáo viên còn bị khóa ghi. */
export async function takeBack(
	h: MergeHarness,
	batchId: string,
): Promise<void> {
	const now = () => new Date(h.clock.now);
	const { report, checkId } = succeeded(
		await checkRollback(h.db, batchId, now()),
	);
	if (!checkId) throw new Error(JSON.stringify(report));
	const input = { batchId, checkId, adminUserId: "center-owner" };
	succeeded(await startUndo(h.db, input, now()));
}

/**
 * Ví, danh mục và mẫu mặc định của trung tâm được tạo khi lập lô, bằng đúng hàm
 * mà các màn hình dùng. Tạo trước để so sánh chỉ còn việc của phép gộp.
 */
export async function openCenter(
	h: MergeHarness,
	orgId = TARGET,
): Promise<void> {
	await ensureWallet(h.db, orgId);
	await ensureDefaultCourseCatalog(h.db, orgId);
	await ensureDefaultMessageTemplates(h.db, orgId);
}

/**
 * Đưa mọi giờ do cơ sở dữ liệu tự điền về trước lúc gộp. Đồng hồ của test đứng ở
 * `NOW`, còn giá trị mặc định lấy giờ thật, nên dữ liệu cũ sẽ trông như mới.
 */
export async function makeOld({ client }: MergeHarness): Promise<void> {
	const now = NOW.getTime();
	await client.batch(
		[...SCHEMA_INVENTORY].flatMap(([table, { table: schemaTable }]) =>
			Object.values(getTableColumns(schemaTable))
				.filter((column) => column.dataType === "date" && column.hasDefault)
				.map(
					({ name }) =>
						`UPDATE "${table}" SET "${name}" = ${daysAgo(5).getTime()} WHERE "${name}" > ${now}`,
				),
		),
		"write",
	);
}

/** Giá trị cần đúng định dạng để qua ràng buộc CHECK, hoặc để dòng có nghĩa. */
const fixedValues = (tag: string): Readonly<Record<string, Values>> => ({
	ai_grading_draft: { status: "ai_drafted" },
	class_assignment: { due: "2026-06-10" },
	enrollment: { status: "active" },
	exam_import_job: { importStatus: "completed" },
	feedback_dispatch: { source: "manual", manualDedupeKey: `manual:${tag}` },
	feedback_manual_batch: { targetType: "students" },
	feedback_question: { type: "textarea" },
	feedback_response_answer: { questionType: "textarea", textValue: "Tốt" },
	feedback_trigger_rule: { scope: "class", triggerType: "course_end" },
	grading_feedback_audio_draft: { action: "delete" },
	invoice: { paidAmount: 1, status: "paid" },
	material: { kind: "link", url: "https://example.com" },
	message_template: { category: "tuition" },
	notification_record: { status: "sent" },
	organization_holiday: { scope: "classes", mode: "cancel" },
	payment_transaction: { matchStatus: "matched" },
	quiz_attempt: { status: "submitted", submittedAt: daysAgo(3) },
	quiz_attempt_media: { uploadedAt: daysAgo(3) },
	speaking_transcript_analysis: { status: "ready" },
	student_invitation: { status: "pending" },
	study_pack: { sourcePackId: null },
	study_pack_item: { sourceKind: "org_prompt" },
	weekly_student_report_run: { status: "sent" },
});

/** Dòng mà một cột trỏ tới, theo đúng quy tắc của bảng. */
function parentOf(table: string, column: string): string | undefined {
	// Lớp và bản giáo trình của lớp trỏ lẫn nhau; đầu này được nối sau cùng.
	if (table === "syllabus" && column === "class_id") return undefined;
	const reference = ruleOf(table).references?.[column];
	const parent = reference && referencedTable(table, column, reference);
	return parent === table ? undefined : parent;
}

/** Dòng mà cột này trỏ tới mang nhãn nào; mặc định cùng nhãn với chính dòng. */
export type ParentTag = (
	table: string,
	column: string,
	parent: string,
) => string;

function valueFor(
	table: string,
	column: SQLiteColumn,
	orgId: string,
	tag: string,
	parentTag: ParentTag,
): unknown {
	if (column.name === "org_id") return orgId;
	const parent = parentOf(table, column.name);
	if (parent) return `${parent}:${parentTag(table, column.name, parent)}`;
	const { foreignKeys } = inventoryOf(table);
	if (Object.hasOwn(foreignKeys, column.name)) return undefined;
	if (column.name === "id") return `${table}:${tag}`;
	if (/(user|teacher)_id$|_by$/.test(column.name)) return TEACHER;
	if (!column.notNull || column.hasDefault) return undefined;
	if (column.dataType === "date") return daysAgo(5);
	if (column.dataType === "boolean") return false;
	return column.dataType === "number" ? 1 : `${column.name}:${tag}`;
}

/** Bảng cha đứng trước bảng con. */
function insertionOrder(): string[] {
	const order: string[] = [];
	const visit = (table: string) => {
		if (order.includes(table)) return;
		for (const column of Object.keys(ruleOf(table).references ?? {})) {
			const parent = parentOf(table, column);
			if (parent) visit(parent);
		}
		order.push(table);
	};
	for (const table of [...MOVING_TABLES, ...FOLLOWING_TABLES]) visit(table);
	return order;
}

export const SEEDED_TABLES: readonly string[] = insertionOrder();

/**
 * Một dòng hợp lệ ở mọi bảng được chuyển, nối với nhau đúng như schema. Lấy cột
 * từ schema nên bảng mới tự có mặt trong các test gộp.
 */
export async function seedEveryTable(
	db: Db,
	orgId: string,
	tag: string,
): Promise<void> {
	await seedTables(db, orgId, tag, SEEDED_TABLES, () => tag);
	await db
		.update(schema.syllabus)
		.set({ classId: `class:${tag}` })
		.where(eq(schema.syllabus.id, `syllabus:${tag}`));
}

/** Những gì sinh ra khi một lớp hoạt động; phần còn lại là nội dung và con người. */
export const ACTIVITY_TABLES: readonly string[] = SEEDED_TABLES.filter(
	(table) =>
		!/^(class|student|enrollment|session_package|course|course_category|lead|student_invitation|notif|org_event|comment_bank|message_template|material|material_folder|assignment_prompt|assignment_test|assignment_test_part|study_pack|study_pack_item|syllabus|syllabus_module|syllabus_lesson|vocab_group|vocab_word|feedback_form|feedback_question|organization_holiday|exam_import_job)$/.test(
			table,
		),
);

/**
 * Lớp nhãn `people` tiếp tục dạy bằng nội dung nhãn `content`: mỗi bảng hoạt động
 * thêm một dòng, trỏ tới lớp và học viên của một bên, nội dung của bên kia.
 */
export async function seedActivity(
	db: Db,
	orgId: string,
	tag: string,
	{ people, content }: { people: string; content: string },
): Promise<void> {
	await seedTables(db, orgId, tag, ACTIVITY_TABLES, (table, column, parent) => {
		const link = SPLIT_LINKS[`${table}.${column}`];
		if (link && link !== "student") {
			return ACTIVITY_TABLES.includes(parent) ? tag : content;
		}
		return ACTIVITY_TABLES.includes(parent) ? tag : people;
	});
}

export async function seedTables(
	db: Db,
	orgId: string,
	tag: string,
	tables: readonly string[],
	parentTag: ParentTag,
): Promise<void> {
	const fixed = fixedValues(tag);
	for (const name of tables) {
		const { table } = inventoryOf(name);
		const row: Values = {};
		for (const [key, column] of Object.entries(getTableColumns(table))) {
			const value = valueFor(name, column, orgId, tag, parentTag);
			if (value !== undefined) row[key] = value;
		}
		await db.insert(table).values({ ...row, ...fixed[name] });
	}
}
