import { type ClassType, normalizeClassLevel } from "@teacher-os/api/contracts";
import { classTable } from "@teacher-os/db/schema/class";
import {
	material,
	syllabusLessonMaterial,
} from "@teacher-os/db/schema/material";
import {
	syllabus,
	syllabusLesson,
	syllabusModule,
} from "@teacher-os/db/schema/syllabus";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import type { Db } from "../app";

/** Full row — import needs classId (template check) + metadata to copy. */
export async function findSyllabus(db: Db, syllabusId: string, orgId: string) {
	const [row] = await db
		.select()
		.from(syllabus)
		.where(and(eq(syllabus.id, syllabusId), eq(syllabus.orgId, orgId)));
	return row;
}

/**
 * The class's own curriculum copy, found by `syllabus.class_id` (org-scoped).
 * This is the single source of truth for the class ↔ curriculum relation —
 * the derived `class.syllabus_id` column is never read to locate a copy.
 */
export async function findClassCurriculum(
	db: Db,
	classId: string,
	orgId: string,
) {
	const [row] = await db
		.select()
		.from(syllabus)
		.where(and(eq(syllabus.classId, classId), eq(syllabus.orgId, orgId)));
	return row;
}

/** Template row: class_id must be NULL — copies are never templates. */
export async function findTemplate(db: Db, id: string, orgId: string) {
	const [row] = await db
		.select()
		.from(syllabus)
		.where(
			and(
				eq(syllabus.id, id),
				eq(syllabus.orgId, orgId),
				isNull(syllabus.classId),
			),
		);
	return row;
}

/**
 * Only sanctioned writer of `class.syllabus_id` per class: the pointer is a
 * derived column mirroring `syllabus.class_id`, kept in step inside the same
 * batch as the copy writes.
 */
export function setClassCurriculumPointer(
	db: Db,
	classId: string,
	orgId: string,
	copyId: string | null,
): BatchItem<"sqlite"> {
	return db
		.update(classTable)
		.set({ syllabusId: copyId })
		.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId)));
}

/** Detach every same-org class pointer aimed at the given syllabus. */
export function clearPointersTo(
	db: Db,
	syllabusId: string,
	orgId: string,
): BatchItem<"sqlite"> {
	return db
		.update(classTable)
		.set({ syllabusId: null })
		.where(
			and(eq(classTable.syllabusId, syllabusId), eq(classTable.orgId, orgId)),
		);
}

/** Module must belong to the given syllabus AND the org — client ids are never trusted. */
export async function findModule(
	db: Db,
	moduleId: string,
	syllabusId: string,
	orgId: string,
) {
	const [row] = await db
		.select({ id: syllabusModule.id })
		.from(syllabusModule)
		.where(
			and(
				eq(syllabusModule.id, moduleId),
				eq(syllabusModule.syllabusId, syllabusId),
				eq(syllabusModule.orgId, orgId),
			),
		);
	return row;
}

export function hasDuplicateIds(ids: string[]): boolean {
	return new Set(ids).size !== ids.length;
}

export function sameIdSet(payload: string[], dbIds: string[]): boolean {
	if (payload.length !== dbIds.length) return false;
	const dbSet = new Set(dbIds);
	return payload.every((id) => dbSet.has(id));
}

/** Import size guard: modules + lessons above this would brick one D1 batch. */
export const MAX_IMPORT_NODES = 500;

/**
 * Sắp xếp phẳng danh sách bài học theo đúng thứ tự giáo trình: từng module
 * theo thứ tự đầu vào `modules`, bên trong mỗi module giữ nguyên thứ tự
 * đầu vào `lessons`.
 *
 * `selectTemplateTree` query `lessons` bằng `inArray(moduleId, ...)` và sort
 * theo `(position, createdAt)` trên toàn syllabus — nên mảng trả về bị xen kẽ
 * theo position (`[mod1.pos0, mod2.pos0, ...]`) thay vì tuần tự từng module.
 * Luôn đi qua helper này khi đọc `previousStatuses` hoặc map tiến độ 1..N.
 */
export function flattenSyllabusLessons<
	M extends { id: string },
	L extends { moduleId: string },
>(modules: readonly M[], lessons: readonly L[]): L[] {
	const byModule = new Map<string, L[]>();
	for (const lesson of lessons) {
		const list = byModule.get(lesson.moduleId);
		if (list) {
			list.push(lesson);
		} else {
			byModule.set(lesson.moduleId, [lesson]);
		}
	}
	return modules.flatMap((m) => byModule.get(m.id) ?? []);
}

const MODULE_INSERT_CHUNK = 12; // 7 cols × 12 = 84 binds
const LESSON_INSERT_CHUNK = 9; // 10 cols × 9 = 90 binds
const LINK_INSERT_CHUNK = 18; // 4 cols × 18 = 72 binds

function chunkItems<T>(items: readonly T[], size: number): T[][] {
	const chunks: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		chunks.push(items.slice(i, i + size));
	}
	return chunks;
}

function buildTreeInsertStatements(
	db: Db,
	input: {
		syllabusId: string;
		orgId: string;
		modules: (typeof syllabusModule.$inferSelect)[];
		lessons: (typeof syllabusLesson.$inferSelect)[];
		links?: {
			syllabusLessonId: string;
			materialId: string;
			position: number;
		}[];
		statusForLesson: (lesson: typeof syllabusLesson.$inferSelect) => string;
	},
): BatchItem<"sqlite">[] {
	const { syllabusId, orgId } = input;
	const moduleIds = new Map(
		input.modules.map((m) => [m.id, crypto.randomUUID()]),
	);
	const lessonIds = new Map(
		input.lessons.map((l) => [l.id, crypto.randomUUID()]),
	);
	const moduleRows = input.modules.map((m) => ({
		id: moduleIds.get(m.id) as string,
		orgId,
		syllabusId,
		title: m.title,
		description: m.description,
		position: m.position,
		createdAt: m.createdAt,
	}));
	const lessonRows = input.lessons.map((l) => ({
		id: lessonIds.get(l.id) as string,
		orgId,
		moduleId: moduleIds.get(l.moduleId) as string,
		title: l.title,
		objectives: l.objectives,
		materials: l.materials,
		kind: l.kind,
		status: input.statusForLesson(l),
		position: l.position,
		createdAt: l.createdAt,
	}));
	// Link mồ côi (bài học đã bị xoá khỏi cây) không copy.
	const linkRows = (input.links ?? []).flatMap((link) => {
		const lessonId = lessonIds.get(link.syllabusLessonId);
		if (lessonId === undefined) return [];
		return [
			{
				orgId,
				syllabusLessonId: lessonId,
				materialId: link.materialId,
				position: link.position,
			},
		];
	});
	return [
		...chunkItems(moduleRows, MODULE_INSERT_CHUNK).map((rows) =>
			db.insert(syllabusModule).values(rows),
		),
		...chunkItems(lessonRows, LESSON_INSERT_CHUNK).map((rows) =>
			db.insert(syllabusLesson).values(rows),
		),
		...chunkItems(linkRows, LINK_INSERT_CHUNK).map((rows) =>
			db.insert(syllabusLessonMaterial).values(rows),
		),
	];
}

/**
 * Deep-copy batch of a template tree into a class copy (issue #79).
 * All ids are generated before the batch so the copy is wired with fresh
 * UUIDs; every lesson status resets to `upcoming` (status is per-class
 * progress, not template content); positions are preserved. Callers own
 * the org + template checks and the class pointer statement.
 *
 * #655: `links` là các dòng `syllabus_lesson_material` của template — copy
 * remap `syllabusLessonId` qua map `lessonIds`, giữ nguyên `materialId`
 * (ngân hàng là tài nguyên org dùng chung) và `position`. Link trỏ bài học
 * ngoài cây (dữ liệu mồ côi) bị bỏ qua thay vì nổ batch.
 */
export function buildImportBatch(
	db: Db,
	input: {
		template: typeof syllabus.$inferSelect;
		modules: (typeof syllabusModule.$inferSelect)[];
		lessons: (typeof syllabusLesson.$inferSelect)[];
		links?: {
			syllabusLessonId: string;
			materialId: string;
			position: number;
		}[];
		classId: string;
		orgId: string;
	},
): {
	copyId: string;
	statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]];
} {
	const { template, classId, orgId } = input;
	const copyId = crypto.randomUUID();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		db.insert(syllabus).values({
			id: copyId,
			orgId,
			name: template.name,
			level: normalizeClassLevel(
				template.type === "communication" ? "communication" : "ielts",
				template.level,
			),
			type: template.type,
			skills: template.skills,
			description: template.description,
			totalLessons: template.totalLessons,
			createdAt: template.createdAt,
			classId,
			sourceTemplateId: template.id,
		}),
		...buildTreeInsertStatements(db, {
			syllabusId: copyId,
			orgId,
			modules: input.modules,
			lessons: input.lessons,
			links: input.links,
			// kind là nội dung giáo trình — copy giữ nguyên (status
			// là tiến độ per-lớp, reset upcoming).
			statusForLesson: () => "upcoming",
		}),
	];
	return { copyId, statements };
}

/**
 * Đồng bộ bản copy giáo trình của lớp từ template (#700): giữ nguyên `copyId`
 * (tránh đứt FK `class.syllabus_id`), thay toàn bộ cây module/lesson/link
 * theo template mới và ánh xạ lại `previousStatuses` theo thứ tự phẳng 1..N
 * (bài thừa nhận `"upcoming"`). Thứ tự câu lệnh nghiêm ngặt: delete child-first
 * → update parent in-place → insert parent-first; toàn bộ org-scoped.
 */
export function buildSyncBatch(
	db: Db,
	input: {
		copyId: string;
		template: typeof syllabus.$inferSelect;
		modules: (typeof syllabusModule.$inferSelect)[];
		lessons: (typeof syllabusLesson.$inferSelect)[];
		links?: {
			syllabusLessonId: string;
			materialId: string;
			position: number;
		}[];
		previousStatuses: readonly string[];
		statusOverrides?: ReadonlyArray<"done" | "upcoming">;
		orgId: string;
	},
): {
	statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]];
} {
	const { copyId, template, orgId } = input;
	const orderedLessons = flattenSyllabusLessons(input.modules, input.lessons);
	const statusByLessonId = new Map(
		orderedLessons.map((l, idx) => [
			l.id,
			input.statusOverrides !== undefined
				? (input.statusOverrides[idx] ?? "upcoming")
				: (input.previousStatuses[idx] ?? "upcoming"),
		]),
	);

	const moduleIdSubquery = db
		.select({ id: syllabusModule.id })
		.from(syllabusModule)
		.where(
			and(
				eq(syllabusModule.syllabusId, copyId),
				eq(syllabusModule.orgId, orgId),
			),
		);

	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		db.delete(syllabusLessonMaterial).where(
			and(
				eq(syllabusLessonMaterial.orgId, orgId),
				inArray(
					syllabusLessonMaterial.syllabusLessonId,
					db
						.select({ id: syllabusLesson.id })
						.from(syllabusLesson)
						.where(
							and(
								eq(syllabusLesson.orgId, orgId),
								inArray(syllabusLesson.moduleId, moduleIdSubquery),
							),
						),
				),
			),
		),
		db
			.delete(syllabusLesson)
			.where(
				and(
					eq(syllabusLesson.orgId, orgId),
					inArray(syllabusLesson.moduleId, moduleIdSubquery),
				),
			),
		db
			.delete(syllabusModule)
			.where(
				and(
					eq(syllabusModule.syllabusId, copyId),
					eq(syllabusModule.orgId, orgId),
				),
			),
		db
			.update(syllabus)
			.set({
				name: template.name,
				level: normalizeClassLevel(
					template.type === "communication" ? "communication" : "ielts",
					template.level,
				),
				type: template.type,
				skills: template.skills,
				description: template.description,
				totalLessons: orderedLessons.length,
				sourceTemplateId: template.id,
			})
			.where(and(eq(syllabus.id, copyId), eq(syllabus.orgId, orgId))),
		...buildTreeInsertStatements(db, {
			syllabusId: copyId,
			orgId,
			modules: input.modules,
			lessons: orderedLessons,
			links: input.links,
			statusForLesson: (l) => statusByLessonId.get(l.id) ?? "upcoming",
		}),
	];
	return { statements };
}

export interface DuplicateTemplateMetadata {
	name: string;
	type: ClassType;
	level: string;
	skills: readonly string[];
	description: string;
}

/**
 * Deep-copy một syllabus template thành một template độc lập mới (Gap-3):
 * - Cấp UUID mới cho syllabus, toàn bộ module và lesson.
 * - Đặt classId = null, sourceTemplateId = null (bắt đầu với 0 lớp đang dùng).
 * - Giữ nguyên position, kind, objectives, materials, module/lesson createdAt;
 *   đặt lại status = "upcoming" cho mọi bài học.
 * - Remap syllabusLessonId trên syllabus_lesson_material, giữ materialId & position,
 *   bỏ qua an toàn link mồ côi.
 */
export function buildDuplicateTemplateBatch(
	db: Db,
	input: {
		metadata: DuplicateTemplateMetadata;
		modules: (typeof syllabusModule.$inferSelect)[];
		lessons: (typeof syllabusLesson.$inferSelect)[];
		links?: {
			syllabusLessonId: string;
			materialId: string;
			position: number;
		}[];
		orgId: string;
		now?: Date;
	},
): {
	syllabusId: string;
	statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]];
} {
	const { metadata, orgId } = input;
	const syllabusId = crypto.randomUUID();
	const createdAt = input.now ?? new Date();
	const orderedLessons = flattenSyllabusLessons(input.modules, input.lessons);

	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		db.insert(syllabus).values({
			id: syllabusId,
			orgId,
			name: metadata.name,
			level: normalizeClassLevel(metadata.type, metadata.level),
			type: metadata.type,
			skills: JSON.stringify(
				metadata.type === "communication" ? [] : metadata.skills,
			),
			description: metadata.description,
			totalLessons: orderedLessons.length,
			createdAt,
			classId: null,
			sourceTemplateId: null,
		}),
		...buildTreeInsertStatements(db, {
			syllabusId,
			orgId,
			modules: input.modules,
			lessons: orderedLessons,
			links: input.links,
			statusForLesson: () => "upcoming",
		}),
	];
	return { syllabusId, statements };
}

function templateModulesQuery(db: Db, syllabusId: string, orgId: string) {
	return db
		.select()
		.from(syllabusModule)
		.where(
			and(
				eq(syllabusModule.syllabusId, syllabusId),
				eq(syllabusModule.orgId, orgId),
			),
		)
		.orderBy(asc(syllabusModule.position), asc(syllabusModule.createdAt));
}

function templateLessonsQuery(db: Db, syllabusId: string, orgId: string) {
	return db
		.select({ lesson: syllabusLesson })
		.from(syllabusLesson)
		.innerJoin(
			syllabusModule,
			and(
				eq(syllabusModule.id, syllabusLesson.moduleId),
				eq(syllabusModule.orgId, syllabusLesson.orgId),
			),
		)
		.where(
			and(
				eq(syllabusModule.syllabusId, syllabusId),
				eq(syllabusModule.orgId, orgId),
				eq(syllabusLesson.orgId, orgId),
			),
		)
		.orderBy(asc(syllabusLesson.position), asc(syllabusLesson.createdAt));
}

function templateLinksQuery(db: Db, syllabusId: string, orgId: string) {
	return db
		.select({
			syllabusLessonId: syllabusLessonMaterial.syllabusLessonId,
			materialId: syllabusLessonMaterial.materialId,
			position: syllabusLessonMaterial.position,
		})
		.from(syllabusLessonMaterial)
		.innerJoin(
			syllabusLesson,
			and(
				eq(syllabusLesson.id, syllabusLessonMaterial.syllabusLessonId),
				eq(syllabusLesson.orgId, syllabusLessonMaterial.orgId),
			),
		)
		.innerJoin(
			syllabusModule,
			and(
				eq(syllabusModule.id, syllabusLesson.moduleId),
				eq(syllabusModule.orgId, syllabusLesson.orgId),
			),
		)
		.where(
			and(
				eq(syllabusModule.syllabusId, syllabusId),
				eq(syllabusModule.orgId, orgId),
				eq(syllabusLesson.orgId, orgId),
				eq(syllabusLessonMaterial.orgId, orgId),
			),
		)
		.orderBy(
			asc(syllabusLessonMaterial.position),
			asc(syllabusLessonMaterial.createdAt),
		);
}

/**
 * Pre-read of a syllabus's module/lesson/link tree, ordered by position.
 * Dùng INNER JOIN trong một `db.batch` duy nhất để tránh trần 100 bind
 * parameters của Cloudflare D1 khi template có >= 100 buổi học.
 */
export async function selectTemplateTree(
	db: Db,
	templateId: string,
	orgId: string,
) {
	const [modules, lessonRows, links] = await db.batch([
		templateModulesQuery(db, templateId, orgId),
		templateLessonsQuery(db, templateId, orgId),
		templateLinksQuery(db, templateId, orgId),
	]);
	const lessons = lessonRows.map((row) => row.lesson);
	return { modules, lessons, links };
}

/**
 * Đọc nguyên tử template nguồn (`class_id IS NULL`) cùng toàn bộ cây
 * module/lesson/link trong một `db.batch` duy nhất để loại bỏ cửa sổ TOCTOU
 * nếu template vừa bị xóa đồng thời (Gap-3).
 */
export async function selectTemplateWithTree(
	db: Db,
	templateId: string,
	orgId: string,
) {
	const [templateRows, modules, lessonRows, links] = await db.batch([
		db
			.select()
			.from(syllabus)
			.where(
				and(
					eq(syllabus.id, templateId),
					eq(syllabus.orgId, orgId),
					isNull(syllabus.classId),
				),
			),
		templateModulesQuery(db, templateId, orgId),
		templateLessonsQuery(db, templateId, orgId),
		templateLinksQuery(db, templateId, orgId),
	]);
	const template = templateRows[0];
	if (!template) return undefined;
	return {
		template,
		modules,
		lessons: lessonRows.map((row) => row.lesson),
		links,
	};
}

const MATERIAL_ID_CHUNK = 50;

/**
 * Id tài liệu ngân hàng tồn tại trong org, trong tập ids gửi lên (#655).
 * Caller tự trả 422 `material-not-found` với id đầu tiên thiếu — chunk theo lô
 * 50 để luôn nằm dưới trần 100 bind parameters của Cloudflare D1.
 */
export async function findExistingMaterialIds(
	db: Db,
	orgId: string,
	ids: string[],
): Promise<Set<string>> {
	if (ids.length === 0) return new Set();
	const uniqueIds = [...new Set(ids)];
	const found = new Set<string>();
	for (let i = 0; i < uniqueIds.length; i += MATERIAL_ID_CHUNK) {
		const chunk = uniqueIds.slice(i, i + MATERIAL_ID_CHUNK);
		const rows = await db
			.select({ id: material.id })
			.from(material)
			.where(and(eq(material.orgId, orgId), inArray(material.id, chunk)));
		for (const row of rows) {
			found.add(row.id);
		}
	}
	return found;
}
