import type { PromptOwnerKind } from "@teacher-os/db/schema/prompt-owner";
import { type SQL, sql } from "drizzle-orm";
import { isPartOfMerge } from "./row-selection";
import type { MergeScope } from "./rules";

/** Nội dung sẽ là của riêng giáo viên ở trung tâm. */
const PRIVATE_CONTENT: Readonly<
	Record<PromptOwnerKind, { table: string; authored?: SQL }>
> = {
	prompt: {
		table: "assignment_prompt",
		authored: sql`item.library_ref IS NULL`,
	},
	test: { table: "assignment_test", authored: sql`item.library_ref IS NULL` },
	material: { table: "material" },
	study_pack: { table: "study_pack" },
	syllabus: { table: "syllabus", authored: sql`item.class_id IS NULL` },
	vocab_deck: { table: "vocab_deck", authored: sql`item.class_id IS NULL` },
};

export const privateTable = (kind: PromptOwnerKind): string =>
	PRIVATE_CONTENT[kind].table;

export const PRIVATE_KINDS = Object.keys(PRIVATE_CONTENT) as PromptOwnerKind[];

export function privateContent(
	kind: PromptOwnerKind,
	scope: Pick<MergeScope, "sourceOrgId">,
): SQL {
	const { table, authored = sql`1` } = PRIVATE_CONTENT[kind];
	return sql`FROM ${sql.identifier(table)} item WHERE ${isPartOfMerge(table, sql.raw("item"), scope)} AND ${authored}`;
}
