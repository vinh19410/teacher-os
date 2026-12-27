import {
	ASSIGNMENT_TEST_PRESETS,
	CLASS_SCOPE_FORBIDDEN_CODE,
	UNREADABLE_TEST_PARTS_CODE,
	type UnreadableTestPart,
	type UnreadableTestPartsErrorResponse,
} from "@teacher-os/api/contracts";
import {
	assignmentTest,
	assignmentTestPart,
} from "@teacher-os/db/schema/assignment-test";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "../../app";
import {
	type ClassScope,
	canReadTestSql,
	hasUnreadablePrompt,
	idListSql,
	unreadablePromptIds,
} from "./class-scope";

export type PromptReadRefusal =
	| UnreadableTestPartsErrorResponse
	| { error: "forbidden"; code: typeof CLASS_SCOPE_FORBIDDEN_CODE };

const slotLabel = (skill: string, part: string): string =>
	Object.entries(ASSIGNMENT_TEST_PRESETS)
		.find(([key]) => key === skill)?.[1]
		.slots.find((slot) => slot.part === part)?.label ?? part;

/**
 * Lý do giáo viên đứng lớp không giao được các đề này; `null` khi đọc được hết.
 *
 * Bộ đề của họ có thể còn chứa đề riêng của đồng nghiệp đã gắn thẳng từ trước. Khi
 * đó phản hồi chỉ ra phần cần thay bằng tên bộ đề và tên phần, không kèm tên hay
 * nội dung của đề. Đề nằm ngoài các bộ đề họ xem được thì chỉ nhận lỗi chung.
 */
export async function findPromptReadRefusal(
	db: Db,
	scope: ClassScope,
	promptIds: readonly string[],
): Promise<PromptReadRefusal | null> {
	if (!(await hasUnreadablePrompt(db, scope, promptIds))) return null;
	const hidden = await unreadablePromptIds(db, scope, promptIds);
	const rows = await db
		.select({
			testId: assignmentTest.id,
			testTitle: assignmentTest.title,
			skill: assignmentTest.skill,
			part: assignmentTestPart.part,
			promptId: assignmentTestPart.promptId,
		})
		.from(assignmentTestPart)
		.innerJoin(assignmentTest, eq(assignmentTest.id, assignmentTestPart.testId))
		.where(
			and(
				sql`${assignmentTestPart.promptId} IN ${idListSql(hidden)}`,
				eq(assignmentTest.orgId, scope.orgId),
				canReadTestSql(scope, assignmentTest.id),
			),
		)
		.orderBy(
			asc(assignmentTest.title),
			asc(assignmentTest.id),
			asc(assignmentTestPart.position),
		);
	if (rows.length === 0) {
		return { error: "forbidden", code: CLASS_SCOPE_FORBIDDEN_CODE };
	}
	const unreadableParts: UnreadableTestPart[] = rows.map(
		({ skill, ...row }) => ({ ...row, partLabel: slotLabel(skill, row.part) }),
	);
	const names = unreadableParts
		.map(({ partLabel, testTitle }) => `${partLabel} của bộ đề “${testTitle}”`)
		.join(", ");
	return {
		error: `Chưa giao được vì có phần đang dùng đề riêng của giáo viên khác mà bạn không mở được: ${names}. Hãy thay đề ở phần đó rồi giao lại.`,
		code: UNREADABLE_TEST_PARTS_CODE,
		unreadableParts,
	};
}
