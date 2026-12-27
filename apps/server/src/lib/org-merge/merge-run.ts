import type { OrgMergeDryRun } from "@teacher-os/api/org-merge-contracts";
import { membership } from "@teacher-os/db/schema/membership";
import { orgMergeBatch, userWriteLock } from "@teacher-os/db/schema/org-merge";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { ensureDefaultCourseCatalog } from "../course-catalog";
import { ensureWallet } from "../credits/wallet";
import { ensureDefaultMessageTemplates } from "../message-templates";
import type { MergeEnvironment } from "./blockers";
import { dryRunOrgMerge } from "./dry-run";
import {
	type MergeBatch,
	optionsJson,
	planOf,
	readMergeBatch,
	runMergeStatements,
} from "./merge-batch";
import { buildApplyStatements, buildSweepStatements } from "./merge-statements";
import type { MergeScope } from "./rules";
import { type MergeVerification, verifyMerged } from "./verify";

/**
 * Phiên của giáo viên nhớ trung tâm và vai trò cũ tối đa 300 giây. Chờ lâu hơn
 * thế rồi mới quét và mở khóa, để không yêu cầu nào còn mang trung tâm cũ.
 */
export const SETTLE_MS = 330_000;

export type MergeFailure =
	| { ok: false; reason: "not-found" }
	/** Trạng thái của lô không cho phép bước này. */
	| { ok: false; reason: "wrong-status"; status: MergeBatch["status"] }
	/** Có lý do chặn; chưa đổi gì. */
	| { ok: false; reason: "blocked"; report: OrgMergeDryRun }
	/** Dữ liệu đổi giữa lúc kiểm và lúc ghi; chưa đổi gì, chạy lại được. */
	| { ok: false; reason: "changed" }
	| { ok: false; reason: "too-early"; retryAt: Date }
	/** Đối chiếu thấy lệch; giáo viên vẫn bị khóa ghi. */
	| { ok: false; reason: "mismatch"; verification: MergeVerification };

type Outcome<T> = ({ ok: true } & T) | MergeFailure;

/**
 * Bước 1: kiểm điều kiện, lập lô và khóa ghi giáo viên. Sau bước này các yêu cầu
 * đang dở của giáo viên có thời gian chạy xong trước khi dữ liệu được chuyển.
 */
export async function planOrgMerge(
	db: Db,
	input: { scope: MergeScope; adminUserId: string },
	environment: MergeEnvironment,
): Promise<Outcome<{ batchId: string; report: OrgMergeDryRun }>> {
	const { scope, adminUserId } = input;
	const first = await dryRunOrgMerge(db, scope, environment);
	if (!first.ready) return { ok: false, reason: "blocked", report: first };

	// Trung tâm chưa ai mở thì chưa có ví, danh mục và mẫu tin. Tạo chúng trước,
	// bằng đúng hàm mà các màn hình dùng: có sẵn khóa học của giáo viên rồi thì hệ
	// thống sẽ không tạo bộ mặc định cho trung tâm nữa.
	await ensureWallet(db, scope.targetOrgId);
	await ensureDefaultCourseCatalog(db, scope.targetOrgId);
	await ensureDefaultMessageTemplates(db, scope.targetOrgId);
	const report = await dryRunOrgMerge(db, scope, environment);
	if (!report.ready) return { ok: false, reason: "blocked", report };

	const [teacher] = await db
		.select({ userId: membership.userId })
		.from(membership)
		.where(eq(membership.orgId, scope.sourceOrgId))
		.limit(1);
	if (!teacher) return { ok: false, reason: "changed" };
	const batchId = crypto.randomUUID();
	const result = await runMergeStatements(db, [
		{
			purpose: "write",
			table: "org_merge_batch",
			query: db.insert(orgMergeBatch).values({
				id: batchId,
				sourceOrgId: scope.sourceOrgId,
				targetOrgId: scope.targetOrgId,
				teacherUserId: teacher.userId,
				optionsJson: optionsJson(scope),
				createdBy: adminUserId,
				createdAt: environment.now,
			}),
		},
		lockTeacher(db, batchId, teacher.userId, adminUserId, environment.now),
	]);
	return result === "done"
		? { ok: true, batchId, report }
		: { ok: false, reason: "changed" };
}

/** Bước 2: chuyển dữ liệu trong một lô. Chạy lại trên lô đã chuyển thì không làm gì. */
export async function applyOrgMerge(
	db: Db,
	batchId: string,
	environment: MergeEnvironment,
): Promise<Outcome<{ appliedAt: Date }>> {
	const batch = await readMergeBatch(db, batchId);
	if (!batch) return { ok: false, reason: "not-found" };
	if (batch.appliedAt && batch.status !== "rolled_back") {
		return { ok: true, appliedAt: batch.appliedAt };
	}
	if (batch.status !== "planned") return wrongStatus(batch);
	const report = await dryRunOrgMerge(db, batch.scope, {
		...environment,
		ownBatchId: batchId,
	});
	if (!report.ready) return { ok: false, reason: "blocked", report };
	const plan = await planOf(db, batch, environment.now);
	const result = await runMergeStatements(db, buildApplyStatements(db, plan));
	return result === "done"
		? { ok: true, appliedAt: environment.now }
		: { ok: false, reason: "changed" };
}

/** Bước 3, sau khi chờ đủ: chuyển nốt dòng ghi muộn, đối chiếu rồi mở khóa. */
export async function finishOrgMerge(
	db: Db,
	batchId: string,
	now: Date,
): Promise<Outcome<{ verification: MergeVerification }>> {
	const batch = await readMergeBatch(db, batchId);
	if (!batch) return { ok: false, reason: "not-found" };
	if (batch.status !== "applied" || !batch.appliedAt) return wrongStatus(batch);
	const retryAt = new Date(batch.appliedAt.getTime() + SETTLE_MS);
	if (now < retryAt) return { ok: false, reason: "too-early", retryAt };

	const plan = await planOf(db, batch, now);
	const swept = await runMergeStatements(db, buildSweepStatements(db, plan));
	if (swept !== "done") return { ok: false, reason: "changed" };
	const verification = await verifyMerged(db, batch);
	if (!verification.clean) {
		return { ok: false, reason: "mismatch", verification };
	}
	await runMergeStatements(db, [
		{
			purpose: "write",
			table: "org_merge_batch",
			query: db
				.update(orgMergeBatch)
				.set({ status: "verified", verifiedAt: now })
				.where(
					and(
						eq(orgMergeBatch.id, batchId),
						eq(orgMergeBatch.status, "applied"),
					),
				),
		},
		unlockTeacher(db, batchId),
	]);
	return { ok: true, verification };
}

/** Bỏ một lô chưa chuyển gì. */
export async function cancelOrgMerge(
	db: Db,
	batchId: string,
): Promise<Outcome<object>> {
	const batch = await readMergeBatch(db, batchId);
	if (!batch) return { ok: false, reason: "not-found" };
	if (batch.status !== "planned") return wrongStatus(batch);
	const cancelled = sql`EXISTS (SELECT 1 FROM org_merge_batch b WHERE b.id = ${batchId} AND b.status = 'cancelled')`;
	await runMergeStatements(db, [
		{
			purpose: "write",
			table: "org_merge_batch",
			query: db
				.update(orgMergeBatch)
				.set({ status: "cancelled" })
				.where(
					and(
						eq(orgMergeBatch.id, batchId),
						eq(orgMergeBatch.status, "planned"),
					),
				),
		},
		{
			purpose: "write",
			table: "user_write_lock",
			query: db
				.delete(userWriteLock)
				.where(and(eq(userWriteLock.batchId, batchId), cancelled)),
		},
	]);
	const after = await readMergeBatch(db, batchId);
	return after?.status === "cancelled"
		? { ok: true }
		: { ok: false, reason: "changed" };
}

export const wrongStatus = (batch: MergeBatch): MergeFailure => ({
	ok: false,
	reason: "wrong-status",
	status: batch.status,
});

export function lockTeacher(
	db: Db,
	batchId: string,
	userId: string,
	lockedBy: string,
	now: Date,
) {
	return {
		purpose: "write",
		table: "user_write_lock",
		query: db
			.insert(userWriteLock)
			.values({ userId, batchId, lockedBy, lockedAt: now }),
	} as const;
}

export function unlockTeacher(db: Db, batchId: string) {
	return {
		purpose: "write",
		table: "user_write_lock",
		query: db.delete(userWriteLock).where(eq(userWriteLock.batchId, batchId)),
	} as const;
}
