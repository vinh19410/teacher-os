import type { PromptOwnerKind } from "@teacher-os/db/schema/prompt-owner";
import { type SQL, sql } from "drizzle-orm";
import { isPartOfMerge } from "./row-selection";
import type { MergeScope } from "./rules";

type SourceScope = Pick<MergeScope, "sourceOrgId">;

/**
 * Bộ đề có ít nhất một đề sẽ là của riêng giáo viên ở trung tâm. Đề do giáo viên
 * viết thay vào một phần của bản sao thư viện cũng tính: ai đọc được bộ đề thì đọc
 * được mọi phần của nó.
 */
export function holdsOwnPrompt(testId: SQL, { sourceOrgId }: SourceScope): SQL {
	return sql`EXISTS (
		SELECT 1 FROM assignment_test_part own_part
		JOIN assignment_prompt own ON own.id = own_part.prompt_id
		WHERE own_part.test_id = ${testId} AND (
			(own.org_id = ${sourceOrgId} AND own.library_ref IS NULL)
			OR EXISTS (
				SELECT 1 FROM prompt_owner mark
				WHERE mark.kind = 'prompt' AND mark.item_id = own.id AND (mark.org_id = ${sourceOrgId} OR mark.shared_at IS NULL)
			)
		)
	)`;
}

/** Nội dung sẽ là của riêng giáo viên ở trung tâm. */
const PRIVATE_CONTENT: Readonly<
	Record<
		PromptOwnerKind,
		{ table: string; authored?: (scope: SourceScope) => SQL }
	>
> = {
	prompt: {
		table: "assignment_prompt",
		authored: () => sql`item.library_ref IS NULL`,
	},
	test: {
		table: "assignment_test",
		authored: (scope) =>
			sql`(item.library_ref IS NULL OR ${holdsOwnPrompt(sql`item.id`, scope)})`,
	},
	material: { table: "material" },
	study_pack: { table: "study_pack" },
	syllabus: { table: "syllabus", authored: () => sql`item.class_id IS NULL` },
	vocab_deck: {
		table: "vocab_deck",
		authored: () => sql`item.class_id IS NULL`,
	},
};

export const privateTable = (kind: PromptOwnerKind): string =>
	PRIVATE_CONTENT[kind].table;

export const PRIVATE_KINDS = Object.keys(PRIVATE_CONTENT) as PromptOwnerKind[];

export function privateContent(
	kind: PromptOwnerKind,
	scope: SourceScope,
	/** Dòng `item` đã rời nguồn nhưng vẫn cần xét. */
	alsoFrom?: SQL,
): SQL {
	const { table, authored = () => sql`1` } = PRIVATE_CONTENT[kind];
	const included = isPartOfMerge(table, sql.raw("item"), scope);
	return sql`FROM ${sql.identifier(table)} item WHERE ${alsoFrom ? sql`(${included} OR ${alsoFrom})` : included} AND ${authored(scope)}`;
}
