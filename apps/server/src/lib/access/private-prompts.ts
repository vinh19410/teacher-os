import {
	PRIVATE_MATERIALS_CODE,
	PRIVATE_PROMPTS_CODE,
	type PrivateMaterialsErrorResponse,
	type PrivatePromptRef,
	type PrivatePromptsErrorResponse,
} from "@teacher-os/api/contracts";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import { assignmentTestPart } from "@teacher-os/db/schema/assignment-test";
import {
	material,
	syllabusLessonMaterial,
} from "@teacher-os/db/schema/material";
import { promptOwner } from "@teacher-os/db/schema/prompt-owner";
import { studyPackItem } from "@teacher-os/db/schema/study-pack";
import { syllabusLesson, syllabusModule } from "@teacher-os/db/schema/syllabus";
import { and, eq, isNull, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import { getTableColumns } from "drizzle-orm/utils";
import type { Db } from "../../app";
import { SUPERSEDED_LIBRARY_REF_MARKER } from "../study-pack-clone";
import { idListSql, privateIds } from "./class-scope";
import { deletedContentOwnerCleanup } from "./content-ownership";

/*
 * Nội dung của kho chung không được chứa đề riêng: người soạn vẫn sửa được đề
 * riêng nên sẽ sửa được nội dung chung, còn học viên thì mất bộ đề đó khỏi phần
 * tự luyện. Đề riêng nằm trong bộ đề riêng thì không sao.
 */

export interface PrivatePromptsFailure extends PrivatePromptsErrorResponse {
	ok: false;
	status: 409;
}

export function privatePromptsFailure(
	privatePrompts: PrivatePromptRef[],
): PrivatePromptsFailure {
	return {
		ok: false,
		status: 409,
		error:
			"Có đề chưa được chia sẻ vào kho chung. Hãy chia sẻ các đề đó vào kho chung trước rồi thử lại.",
		code: PRIVATE_PROMPTS_CODE,
		privatePrompts,
	};
}

/** Phần thân phản hồi lỗi, kèm mã và danh sách đề riêng khi có. */
export function failureBody(failure: {
	error: string;
	code?: string;
	privatePrompts?: PrivatePromptRef[];
}) {
	const { error, code, privatePrompts } = failure;
	return {
		error,
		...(code ? { code } : {}),
		...(privatePrompts ? { privatePrompts } : {}),
	};
}

/** Trong `promptIds` có ít nhất một đề riêng. */
export function hasPrivatePromptSql(
	orgId: string,
	promptIds: readonly string[],
): SQL {
	return sql`EXISTS (
		SELECT 1 FROM ${idListSql(promptIds)} picked
		WHERE picked.value IN ${privateIds(orgId, "prompt")}
	)`;
}

function selectPrivatePrompts(db: Db, orgId: string, condition: SQL) {
	return db
		.select({ id: assignmentPrompt.id, title: assignmentPrompt.title })
		.from(assignmentPrompt)
		.where(
			and(
				eq(assignmentPrompt.orgId, orgId),
				sql`${assignmentPrompt.id} IN ${privateIds(orgId, "prompt")}`,
				condition,
			),
		)
		.orderBy(assignmentPrompt.title, assignmentPrompt.id);
}

/** Đề riêng trong `promptIds`, chỉ tính khi `when` đúng. */
export async function findPrivatePrompts(
	db: Db,
	orgId: string,
	promptIds: readonly string[],
	when: SQL = sql`1`,
): Promise<PrivatePromptRef[]> {
	if (promptIds.length === 0) return [];
	return selectPrivatePrompts(
		db,
		orgId,
		sql`${assignmentPrompt.id} IN ${idListSql(promptIds)} AND ${when}`,
	);
}

export function buildPrivatePromptsOfTestQuery(
	db: Db,
	orgId: string,
	testId: string,
) {
	return selectPrivatePrompts(
		db,
		orgId,
		sql`${assignmentPrompt.id} IN (
			SELECT ctp.prompt_id FROM ${assignmentTestPart} ctp
			WHERE ctp.test_id = ${testId}
		)`,
	);
}

export function buildPrivatePromptsOfStudyPackQuery(
	db: Db,
	orgId: string,
	packId: string,
) {
	return selectPrivatePrompts(
		db,
		orgId,
		sql`${assignmentPrompt.id} IN (
			SELECT spi.source_id FROM ${studyPackItem} spi
			WHERE spi.pack_id = ${packId} AND spi.source_kind = 'org_prompt'
		)`,
	);
}

/** Tài liệu gắn trong các bài của một giáo trình. */
function materialIdsOfSyllabusSql(syllabusId: SQLWrapper | string): SQL {
	return sql`(
		SELECT slm.material_id FROM ${syllabusLessonMaterial} slm
		JOIN ${syllabusLesson} sl ON sl.id = slm.syllabus_lesson_id
		JOIN ${syllabusModule} sm ON sm.id = sl.module_id
		WHERE sm.syllabus_id = ${syllabusId}
	)`;
}

export function syllabusHasPrivateMaterialSql(
	orgId: string,
	syllabusId: SQLWrapper,
): SQL {
	return sql`EXISTS (
		SELECT 1 FROM ${promptOwner} pm
		WHERE pm.org_id = ${orgId} AND pm.kind = 'material' AND pm.shared_at IS NULL
			AND pm.item_id IN ${materialIdsOfSyllabusSql(syllabusId)}
	)`;
}

export function buildPrivateMaterialsOfSyllabusQuery(
	db: Db,
	orgId: string,
	syllabusId: string,
) {
	return db
		.select({ id: material.id, title: material.title })
		.from(material)
		.where(
			and(
				eq(material.orgId, orgId),
				sql`${material.id} IN ${privateIds(orgId, "material")}`,
				sql`${material.id} IN ${materialIdsOfSyllabusSql(syllabusId)}`,
			),
		)
		.orderBy(material.title, material.id);
}

export const privateMaterialsFailure = (
	privateMaterials: PrivateMaterialsErrorResponse["privateMaterials"],
): PrivateMaterialsErrorResponse => ({
	error:
		"Giáo trình còn gắn tài liệu chưa được chia sẻ vào kho chung. Hãy chia sẻ các tài liệu đó trước rồi thử lại.",
	code: PRIVATE_MATERIALS_CODE,
	privateMaterials,
});

/** Người nhận bản sao; `userId` null khi tài khoản của chủ bộ đề đã bị xóa. */
export interface PromptCopyOwner {
	readonly userId: string | null;
	readonly classId: string | null;
}

/**
 * Mã của bản sao mà đề `promptId` có trong một bộ đề. Mã tính ra được từ hai mã
 * đó, nên lưu lại bao nhiêu lần, kể cả hai lần cùng lúc, cũng chỉ có một bản sao.
 */
export async function promptCopyId(
	containerId: string,
	promptId: string,
): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(JSON.stringify([containerId, promptId])),
	);
	const hex = Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
	// Dạng UUID phiên bản 8, dành cho mã do ứng dụng tự tính.
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Mã bản sao cho từng đề riêng của người khác trong `promptIds`. Đề chung và đề
 * của chính chủ bộ đề không cần chép lại. Bộ đề không còn chủ thì chỉ đề cũng
 * không còn chủ và cùng lớp mới dùng chung được.
 */
export async function planPrivatePromptCopies(
	db: Db,
	orgId: string,
	containerId: string,
	owner: PromptCopyOwner,
	promptIds: readonly string[],
): Promise<Map<string, string>> {
	if (promptIds.length === 0) return new Map();
	const rows = await db
		.select({ id: promptOwner.itemId })
		.from(promptOwner)
		.where(
			and(
				eq(promptOwner.orgId, orgId),
				eq(promptOwner.kind, "prompt"),
				isNull(promptOwner.sharedAt),
				sql`NOT (
					${promptOwner.ownerUserId} IS ${owner.userId}
					AND (${promptOwner.ownerUserId} IS NOT NULL OR ${promptOwner.classId} IS ${owner.classId})
				)`,
				sql`${promptOwner.itemId} IN ${idListSql(promptIds)}`,
			),
		);
	return new Map(
		await Promise.all(
			rows.map(
				async ({ id }) => [id, await promptCopyId(containerId, id)] as const,
			),
		),
	);
}

/** Các phần của một bộ đề, trỏ sang bản sao ở những chỗ đã lên kế hoạch chép. */
export const withPromptCopies = <T extends { promptId: string }>(
	parts: readonly T[],
	copies: ReadonlyMap<string, string>,
): T[] =>
	parts.map((item) => ({
		...item,
		promptId: copies.get(item.promptId) ?? item.promptId,
	}));

/**
 * Chép các đề trong `copies` (mã cũ sang mã mới) thành đề riêng của `owner`, chỉ
 * khi `when` đúng. Bản sao đang có được giữ nguyên, vì chủ của nó có thể đã sửa.
 * File nghe được dùng chung; nơi xóa file đã kiểm tra còn đề nào dùng nó hay
 * không.
 */
export function promptCopyInserts(
	db: Db,
	orgId: string,
	owner: PromptCopyOwner,
	copies: ReadonlyMap<string, string>,
	when: SQL = sql`1`,
) {
	const pairs = JSON.stringify(Object.fromEntries(copies));
	// `library_ref` là duy nhất trong một trung tâm nên bản sao mang hậu tố riêng.
	const copied: Readonly<Record<string, SQL>> = {
		id: sql`pair.value`,
		library_ref: sql`source.library_ref || ${SUPERSEDED_LIBRARY_REF_MARKER} || pair.value`,
	};
	const values = Object.values(getTableColumns(assignmentPrompt)).map(
		({ name }) => copied[name] ?? sql`source.${sql.identifier(name)}`,
	);
	const missing = sql`FROM json_each(${pairs}) pair JOIN assignment_prompt source ON source.id = pair.key
		WHERE source.org_id = ${orgId} AND ${when}
			AND NOT EXISTS (SELECT 1 FROM assignment_prompt made WHERE made.id = pair.value)`;
	return [
		// Bản sao đã xóa có thể được tạo lại với đúng mã cũ, nên không để dòng sở
		// hữu cũ quyết định ai đọc được bản mới.
		deletedContentOwnerCleanup(db, orgId, "prompt", ...copies.values()),
		// Ghi chủ trước khi chép: lúc này còn phân biệt được bản sao sắp tạo với bản
		// đang có, và bản đang có có thể đã được chia sẻ vào kho chung.
		db.insert(promptOwner).select(
			sql`SELECT 'prompt', pair.value, ${orgId}, ${owner.userId}, ${owner.classId}, NULL, NULL, cast(unixepoch('subsecond') * 1000 as integer)
				${missing}`,
		),
		db
			.insert(assignmentPrompt)
			.select(sql`SELECT ${sql.join(values, sql`, `)} ${missing}`),
	] as const;
}
