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
import { and, eq, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { idListSql, privateIds } from "./class-scope";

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
