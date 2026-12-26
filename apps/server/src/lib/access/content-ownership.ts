import type { ContentOwnership } from "@teacher-os/api/contracts";
import { user } from "@teacher-os/db/schema/auth";
import {
	type PromptOwnerKind,
	promptOwner,
} from "@teacher-os/db/schema/prompt-owner";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db, KernelCtx } from "../../app";
import { type ClassScope, classScopeOf, idListSql } from "./class-scope";

export interface ContentOwnerRow {
	kind: PromptOwnerKind;
	itemId: string;
	ownerUserId: string | null;
	ownerName: string | null;
	classId: string | null;
	sharedAt: Date | null;
}

export function buildContentOwnersQuery(
	db: Db,
	orgId: string,
	kinds: readonly PromptOwnerKind[],
	itemIds?: readonly string[],
) {
	return db
		.select({
			kind: promptOwner.kind,
			itemId: promptOwner.itemId,
			ownerUserId: promptOwner.ownerUserId,
			ownerName: user.name,
			classId: promptOwner.classId,
			sharedAt: promptOwner.sharedAt,
		})
		.from(promptOwner)
		.leftJoin(user, eq(user.id, promptOwner.ownerUserId))
		.where(
			and(
				eq(promptOwner.orgId, orgId),
				inArray(promptOwner.kind, [...kinds]),
				itemIds
					? sql`${promptOwner.itemId} IN ${idListSql(itemIds)}`
					: undefined,
			),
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
	const isMine = row.ownerUserId === viewer.userId;
	const shared = row.sharedAt !== null;
	return {
		ownerName: row.ownerName,
		isMine,
		classId: row.classId,
		shared,
		canEdit: viewer.scope
			? !shared &&
				(isMine ||
					(row.classId !== null &&
						viewer.scope.assignedClassIds.includes(row.classId)))
			: viewer.canEditBank,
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
