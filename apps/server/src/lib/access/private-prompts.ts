import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import { assignmentTestPart } from "@teacher-os/db/schema/assignment-test";
import { and, eq, type SQL, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { idListSql, privateIds } from "./class-scope";

/**
 * Nội dung của kho chung không được chứa đề riêng: người soạn vẫn sửa được đề
 * riêng nên sẽ sửa được nội dung chung, còn học viên thì mất bộ đề đó khỏi phần
 * tự luyện. Đề riêng nằm trong bộ đề riêng thì không sao.
 */
export const PRIVATE_PROMPTS_CODE = "PRIVATE_PROMPTS_NOT_SHARED";

export interface PrivatePromptRef {
	id: string;
	title: string;
}

export interface PrivatePromptsFailure {
	ok: false;
	status: 409;
	error: string;
	code: typeof PRIVATE_PROMPTS_CODE;
	privatePrompts: PrivatePromptRef[];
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
