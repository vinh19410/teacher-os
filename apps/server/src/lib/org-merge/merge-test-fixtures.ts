import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { getTableColumns } from "drizzle-orm/utils";
import type { Db } from "../../app";
import { createCenterHarness } from "../center-test-fixtures";
import type { MergeEnvironment } from "./blockers";
import { inventoryOf } from "./inventory";
import {
	FOLLOWING_TABLES,
	MOVING_TABLES,
	referencedTable,
} from "./row-selection";
import { type MergeScope, ruleOf } from "./rules";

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
export async function createMergeHarness() {
	const h = await createCenterHarness();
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

function valueFor(
	table: string,
	column: SQLiteColumn,
	orgId: string,
	tag: string,
): unknown {
	if (column.name === "org_id") return orgId;
	const parent = parentOf(table, column.name);
	if (parent) return `${parent}:${tag}`;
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
	const fixed = fixedValues(tag);
	for (const name of SEEDED_TABLES) {
		const { table } = inventoryOf(name);
		const row: Values = {};
		for (const [key, column] of Object.entries(getTableColumns(table))) {
			const value = valueFor(name, column, orgId, tag);
			if (value !== undefined) row[key] = value;
		}
		await db.insert(table).values({ ...row, ...fixed[name] });
	}
	await db
		.update(schema.syllabus)
		.set({ classId: `class:${tag}` })
		.where(eq(schema.syllabus.id, `syllabus:${tag}`));
}
