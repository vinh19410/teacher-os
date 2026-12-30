import type { ContentOwnership } from "@teacher-os/api/contracts";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import { assignmentTest } from "@teacher-os/db/schema/assignment-test";
import { user } from "@teacher-os/db/schema/auth";
import { material } from "@teacher-os/db/schema/material";
import {
	type PromptOwnerKind,
	promptOwner,
} from "@teacher-os/db/schema/prompt-owner";
import { studyPack } from "@teacher-os/db/schema/study-pack";
import { syllabus } from "@teacher-os/db/schema/syllabus";
import { vocabDeck } from "@teacher-os/db/schema/vocab";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db, KernelCtx } from "../../app";
import {
	type ClassScope,
	canEditOwnedSql,
	classScopeOf,
	idListSql,
} from "./class-scope";

export interface ContentOwnerRow {
	kind: PromptOwnerKind;
	itemId: string;
	ownerUserId: string | null;
	ownerName: string | null;
	classId: string | null;
	sharedAt: Date | null;
	/** Quyền sửa của người xem bị giới hạn theo lớp; luôn sai với vai trò khác. */
	editableInScope: boolean;
}

/**
 * Cột sở hữu, đọc từ `prompt_owner` nối với `user`. Quyền sửa tính bằng đúng điều
 * kiện mà route sửa kiểm, để nút sửa trên màn hình không lệch với máy chủ.
 */
export function contentOwnerColumns(
	scope: ClassScope | null,
	kinds: readonly PromptOwnerKind[],
) {
	const editable = scope
		? sql.join(
				kinds.map(
					(kind) =>
						sql`(${promptOwner.kind} = ${kind} AND ${canEditOwnedSql(scope, kind, promptOwner.itemId)})`,
				),
				sql` OR `,
			)
		: sql`0`;
	return {
		kind: promptOwner.kind,
		itemId: promptOwner.itemId,
		ownerUserId: promptOwner.ownerUserId,
		ownerName: user.name,
		classId: promptOwner.classId,
		sharedAt: promptOwner.sharedAt,
		editableInScope: sql<boolean>`(${editable})`
			.mapWith((value) => Number(value) === 1)
			.as("owner_editable_in_scope"),
	};
}

export function buildContentOwnersQuery(
	db: Db,
	orgId: string,
	kinds: readonly PromptOwnerKind[],
	scope: ClassScope | null,
) {
	return db
		.select(contentOwnerColumns(scope, kinds))
		.from(promptOwner)
		.leftJoin(user, eq(user.id, promptOwner.ownerUserId))
		.where(
			and(eq(promptOwner.orgId, orgId), inArray(promptOwner.kind, [...kinds])),
		);
}

export interface OwnershipViewer {
	userId: string;
	/** `null` với các vai trò không bị giới hạn theo lớp. */
	scope: ClassScope | null;
	/** Quyền sẵn có của các vai trò đó với loại nội dung này. */
	canEditBank: boolean;
}

/** Thông tin sở hữu theo góc nhìn người đang xem. */
export function toContentOwnership(
	row: ContentOwnerRow,
	viewer: OwnershipViewer,
): ContentOwnership {
	return {
		ownerName: row.ownerName,
		isMine: row.ownerUserId === viewer.userId,
		classId: row.classId,
		shared: row.sharedAt !== null,
		canEdit: viewer.scope ? row.editableInScope : viewer.canEditBank,
	};
}

/** Người soạn cần ghi lại; `null` nghĩa là nội dung vào thẳng kho chung. */
export interface NewContentOwner {
	readonly userId: string;
	readonly classId: string | null;
}

/** Chỉ nội dung do giáo viên đứng lớp thêm mới là nội dung riêng. */
export function newContentOwner(
	ctx: KernelCtx,
	classId?: string | null,
): NewContentOwner | null {
	return classScopeOf(ctx)
		? { userId: ctx.userId, classId: classId ?? null }
		: null;
}

/**
 * Các câu INSERT ghi người soạn, để đặt chung `db.batch` với nội dung: nội dung
 * riêng không có dòng này sẽ bị coi là thuộc kho chung.
 */
export function contentOwnerInserts(
	db: Db,
	orgId: string,
	kind: PromptOwnerKind,
	itemId: string,
	owner: NewContentOwner | null | undefined,
) {
	if (!owner) return [];
	return [
		db.insert(promptOwner).values({
			kind,
			itemId,
			orgId,
			ownerUserId: owner.userId,
			classId: owner.classId,
		}),
	];
}

const OWNED_TABLES = {
	prompt: assignmentPrompt,
	test: assignmentTest,
	material,
	study_pack: studyPack,
	syllabus,
	vocab_deck: vocabDeck,
} as const satisfies Record<PromptOwnerKind, unknown>;

/**
 * Câu xóa dòng sở hữu, đặt ngay sau câu xóa nội dung trong cùng `db.batch`.
 * `prompt_owner` không có FK tới nội dung nên phải xóa ở đây. Câu xóa nội dung
 * có thể không khớp dòng nào vì điều kiện của nó; khi nội dung còn thì dòng sở
 * hữu phải còn, nếu không nội dung riêng sẽ thành nội dung chung.
 */
export function deletedContentOwnerCleanup(
	db: Db,
	orgId: string,
	kind: PromptOwnerKind,
	...itemIds: string[]
) {
	const table = OWNED_TABLES[kind];
	return db
		.delete(promptOwner)
		.where(
			and(
				eq(promptOwner.kind, kind),
				sql`${promptOwner.itemId} IN ${idListSql(itemIds)}`,
				eq(promptOwner.orgId, orgId),
				sql`NOT EXISTS (SELECT 1 FROM ${table} WHERE ${table.id} = ${promptOwner.itemId})`,
			),
		);
}
