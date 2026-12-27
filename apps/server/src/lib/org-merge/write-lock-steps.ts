import {
	type OrgMergeStatus,
	orgMergeBatch,
	userWriteLock,
} from "@teacher-os/db/schema/org-merge";
import { eq, sql } from "drizzle-orm";
import type { Db } from "../../app";
import type { MergeStatement } from "./ledger-statements";
import type { MergeBatch } from "./merge-batch";

/** Kết quả xem trước chỉ dùng được trong khoảng này. */
export const CHECK_TTL_MS = 15 * 60_000;

export const checkExpiresAt = (checkedAt: Date): string =>
	new Date(checkedAt.getTime() + CHECK_TTL_MS).toISOString();

export const isCheckFresh = (
	{ checkedAt }: Pick<MergeBatch, "checkedAt">,
	now: Date,
): boolean =>
	checkedAt !== null && now.getTime() - checkedAt.getTime() < CHECK_TTL_MS;

/**
 * Khóa ghi giáo viên của lô. Cả hệ thống chỉ có một lô được giữ khóa: lô trước
 * phải đối chiếu xong hoặc được bỏ thì lô sau mới chạy. Khóa sẵn vì chính lô này
 * (lượt trước chết giữa chừng) thì đi tiếp. Lô đã mở khóa mà chưa đối chiếu chỉ
 * khóa lại được bằng `resumeStep`, vì bước đó bắt đầu lại thời gian chờ.
 */
export async function lockForRun(
	db: Db,
	batch: Pick<MergeBatch, "id" | "status" | "teacherUserId">,
	adminUserId: string,
	now: Date,
): Promise<boolean> {
	await db
		.insert(userWriteLock)
		.select(
			sql`SELECT ${batch.teacherUserId}, ${batch.id}, ${adminUserId}, ${now.getTime()}
				WHERE NOT EXISTS (SELECT 1 FROM user_write_lock)
					AND EXISTS (SELECT 1 FROM org_merge_batch b WHERE b.id = ${batch.id} AND b.status = ${batch.status} AND b.released_at IS NULL)`,
		)
		.onConflictDoNothing();
	const [lock] = await db
		.select({ batchId: userWriteLock.batchId })
		.from(userWriteLock)
		.where(eq(userWriteLock.batchId, batch.id))
		.limit(1);
	return lock !== undefined;
}

/**
 * Mở khóa chỉ khi lô vẫn ở trạng thái mà bước này đã xét. Một yêu cầu khác vừa đổi
 * dữ liệu thì khóa phải ở lại tới khi phần đó được đối chiếu.
 */
export function unlockStatement(
	db: Db,
	batchId: string,
	status: OrgMergeStatus,
	/** Chỉ mở khóa khi thời gian chờ vẫn là lần bắt đầu lúc này; xem `sameWait`. */
	waitingSince?: Date | null,
): MergeStatement {
	const sameWait = waitingSince
		? sql` AND b.settle_from = ${waitingSince.getTime()}`
		: sql``;
	return {
		purpose: "write",
		table: "user_write_lock",
		query: db
			.delete(userWriteLock)
			.where(
				sql`${userWriteLock.batchId} = ${batchId} AND EXISTS (SELECT 1 FROM ${orgMergeBatch} b WHERE b.id = ${batchId} AND b.status = ${status}${sameWait})`,
			),
	};
}

export async function unlockIn(
	db: Db,
	batchId: string,
	status: OrgMergeStatus,
	waitingSince?: Date | null,
): Promise<void> {
	await db.batch([unlockStatement(db, batchId, status, waitingSince).query]);
}
