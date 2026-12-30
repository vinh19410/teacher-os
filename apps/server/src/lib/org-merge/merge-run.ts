import {
	type OrgMergeAcceptedChange,
	type OrgMergeDryRun,
	type OrgMergeLateRows,
	orgMergeDryRunSchema,
} from "@teacher-os/api/org-merge-contracts";
import { membership } from "@teacher-os/db/schema/membership";
import { orgMergeBatch } from "@teacher-os/db/schema/org-merge";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { releaseStaleGradings } from "../ai-grading/release-stale";
import { ensureDefaultCourseCatalog } from "../course-catalog";
import { ensureWallet } from "../credits/wallet";
import { releaseStaleImports } from "../exam-import/release-stale";
import { ensureDefaultMessageTemplates } from "../message-templates";
import type { MergeEnvironment } from "./blockers";
import { confirmedInto, refusedInto, type Settlement } from "./differences";
import { dryRunOrgMerge } from "./dry-run";
import { findLateRows } from "./late-rows";
import {
	type MergeBatch,
	NO_CHECK,
	optionsJson,
	planOf,
	readMergeBatch,
	runMergeStatements,
	stageOf,
} from "./merge-batch";
import { buildApplyStatements, buildSweepStatements } from "./merge-statements";
import { movingRows } from "./row-selection";
import type { MergeScope } from "./rules";
import { type MergeVerification, verifyMerged } from "./verify";
import { checkExpiresAt, unlockStatement } from "./write-lock-steps";

/**
 * Phiên của giáo viên nhớ trung tâm và vai trò cũ tối đa 300 giây. Chờ lâu hơn
 * thế rồi mới quét và mở khóa, để không yêu cầu nào còn mang trung tâm cũ.
 */
export const SETTLE_MS = 330_000;

/** Bắt đầu tính thời gian chờ, khi lô ở `status` chắc chắn đã ghi xong. */
export async function startSettling(
	db: Db,
	batchId: string,
	status: "applied" | "rolled_back",
	now: Date,
): Promise<void> {
	await db
		.update(orgMergeBatch)
		.set({ settleFrom: now })
		.where(
			and(
				eq(orgMergeBatch.id, batchId),
				eq(orgMergeBatch.status, status),
				isNull(orgMergeBatch.settleFrom),
			),
		);
}

/**
 * Lúc sớm nhất được đối chiếu, khi chưa tới. Máy chủ có thể đã dừng ngay sau lô,
 * trước khi kịp ghi giờ; khi đó thời gian chờ bắt đầu từ bây giờ.
 */
export async function waitUntilSettled(
	db: Db,
	batch: MergeBatch,
	status: "applied" | "rolled_back",
	now: Date,
): Promise<{ ok: false; reason: "too-early"; retryAt: Date } | null> {
	const from = batch.settleFrom ?? now;
	if (!batch.settleFrom) await startSettling(db, batch.id, status, now);
	const retryAt = new Date(from.getTime() + SETTLE_MS);
	return now < retryAt ? { ok: false, reason: "too-early", retryAt } : null;
}

/**
 * Vẫn là lần chờ mà bước này đã xét. Trong lúc đối chiếu, giáo viên có thể đã được mở
 * khóa rồi khóa lại: kết quả đối chiếu cũ không được dùng để mở khóa lần sau.
 */
export const sameWait = (batch: MergeBatch) =>
	and(
		eq(orgMergeBatch.settleFrom, batch.settleFrom ?? new Date(0)),
		isNull(orgMergeBatch.releasedAt),
	);

/** Những gì người duyệt đã đồng ý; số dòng của nơi đang hoạt động luôn thay đổi. */
const approvedMoney = ({ notices }: OrgMergeDryRun): string =>
	JSON.stringify([
		notices.sameBankAccountAsTarget > 0,
		notices.monthlyCreditPlan > 0,
	]);

/**
 * Giữ lại những chỗ lệch không xác nhận được, để mở khóa rồi khóa lại không biến chúng
 * thành việc của giáo viên. Đã mở khóa trong lúc đối chiếu thì không ghi: số vừa đo có
 * thể đã gồm cả việc giáo viên mới làm.
 */
export async function rememberRefused(
	db: Db,
	batch: MergeBatch,
	settlement: Settlement,
): Promise<void> {
	await db
		.update(orgMergeBatch)
		.set(refusedInto(stageOf(batch.status), settlement))
		.where(
			and(
				eq(orgMergeBatch.id, batch.id),
				eq(orgMergeBatch.status, batch.status),
				sameWait(batch),
			),
		);
}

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
	| { ok: false; reason: "mismatch"; verification: MergeVerification }
	/** Lượt quét bị cơ sở dữ liệu từ chối; giáo viên vẫn bị khóa ghi. */
	| { ok: false; reason: "sweep-refused"; late: OrgMergeLateRows[] };

type Outcome<T> = ({ ok: true } & T) | MergeFailure;

/**
 * Bước 1: kiểm điều kiện và lập lô, chưa khóa ai. Lô giữ lại báo cáo vừa xem; bước
 * chuyển kiểm lại mọi lý do chặn và chỉ chạy khi điều kiện về tiền vẫn như vậy.
 */
export async function planOrgMerge(
	db: Db,
	input: { scope: MergeScope; adminUserId: string },
	environment: MergeEnvironment,
): Promise<
	Outcome<{ batchId: string; expiresAt: string; report: OrgMergeDryRun }>
> {
	const { scope, adminUserId } = input;
	// Việc AI đã chết giữa chừng giữ credit và trạng thái "đang chạy" tới khi có người
	// mở màn hình của nó; dọn luôn để không phải nhờ giáo viên làm việc đó.
	await releaseStaleGradings(db, scope.sourceOrgId);
	await releaseStaleImports(db, scope.sourceOrgId);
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
			query: db
				.update(orgMergeBatch)
				.set({ status: "cancelled", ...NO_CHECK })
				.where(
					sql`source_org_id = ${scope.sourceOrgId} AND status = 'planned' AND NOT EXISTS (SELECT 1 FROM user_write_lock l WHERE l.batch_id = org_merge_batch.id)`,
				),
		},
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
				checkId: crypto.randomUUID(),
				checkedAt: environment.now,
				checkJson: JSON.stringify(report),
			}),
		},
	]);
	return result === "done"
		? { ok: true, batchId, expiresAt: checkExpiresAt(environment.now), report }
		: { ok: false, reason: "changed" };
}

/**
 * Bước 2, khi giáo viên đã bị khóa ghi: chuyển dữ liệu trong một lô. Chạy lại trên
 * lô đã chuyển thì không làm gì.
 */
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
	const approved = orgMergeDryRunSchema.safeParse(
		JSON.parse(batch.checkJson ?? "null"),
	);
	if (
		!approved.success ||
		approvedMoney(approved.data) !== approvedMoney(report)
	) {
		return { ok: false, reason: "changed" };
	}
	const plan = await planOf(db, batch, environment.now);
	const result = await runMergeStatements(db, buildApplyStatements(db, plan));
	if (result !== "done") return { ok: false, reason: "changed" };
	await startSettling(
		db,
		batchId,
		"applied",
		environment.clock?.() ?? environment.now,
	);
	return { ok: true, appliedAt: environment.now };
}

/** Bước 3, sau khi chờ đủ: chuyển nốt dòng ghi muộn, đối chiếu rồi mở khóa. */
export async function finishOrgMerge(
	db: Db,
	batchId: string,
	now: Date,
	accepted: readonly OrgMergeAcceptedChange[] = [],
): Promise<Outcome<{ verification: MergeVerification }>> {
	const batch = await readMergeBatch(db, batchId);
	if (!batch) return { ok: false, reason: "not-found" };
	if (batch.status !== "applied" || !batch.appliedAt || batch.releasedAt) {
		return wrongStatus(batch);
	}
	const tooEarly = await waitUntilSettled(db, batch, "applied", now);
	if (tooEarly) return tooEarly;

	const plan = await planOf(db, batch, now);
	const swept = await runMergeStatements(db, buildSweepStatements(db, plan));
	if (swept !== "done") {
		const current = await readMergeBatch(db, batchId);
		return current?.status === "applied" && !current.releasedAt
			? {
					ok: false,
					reason: "sweep-refused",
					late: await findLateRows(db, (table, t) =>
						movingRows(table, t, batch.scope),
					),
				}
			: { ok: false, reason: "changed" };
	}
	const verification = await verifyMerged(db, batch, accepted);
	if (!verification.clean) {
		await rememberRefused(db, batch, verification);
		return { ok: false, reason: "mismatch", verification };
	}
	await runMergeStatements(db, [
		{
			purpose: "write",
			table: "org_merge_batch",
			query: db
				.update(orgMergeBatch)
				.set({
					status: "verified",
					verifiedAt: now,
					...confirmedInto("merge", verification.confirmed),
				})
				.where(
					and(
						eq(orgMergeBatch.id, batchId),
						eq(orgMergeBatch.status, "applied"),
						sameWait(batch),
					),
				),
		},
		unlockStatement(db, batchId, "verified"),
	]);
	// Trong lúc đối chiếu, một yêu cầu khác có thể đã bắt đầu hoàn tác.
	const after = await readMergeBatch(db, batchId);
	return after?.status === "verified"
		? { ok: true, verification }
		: { ok: false, reason: "changed" };
}

/** Bỏ một lô chưa chuyển gì. */
export async function cancelOrgMerge(
	db: Db,
	batchId: string,
): Promise<Outcome<object>> {
	const batch = await readMergeBatch(db, batchId);
	if (!batch) return { ok: false, reason: "not-found" };
	if (batch.status !== "planned") return wrongStatus(batch);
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
		unlockStatement(db, batchId, "cancelled"),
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
