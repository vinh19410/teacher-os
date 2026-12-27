import type {
	OrgMergeAcceptedChange,
	OrgMergeRelease,
	OrgMergeStepErrorCode,
} from "@teacher-os/api/org-merge-contracts";
import { orgMergeBatch } from "@teacher-os/db/schema/org-merge";
import { eq, sql } from "drizzle-orm";
import type { Db } from "../../app";
import type { MergeEnvironment } from "./blockers";
import { isSettled, type MergeBatch, readMergeBatch } from "./merge-batch";
import {
	applyOrgMerge,
	cancelOrgMerge,
	finishOrgMerge,
	type MergeFailure,
	wrongStatus,
} from "./merge-run";
import {
	cancelRollback,
	finishRollback,
	type RollbackFailure,
	rollbackOrgMerge,
} from "./rollback-run";
import { isCheckFresh, lockForRun, unlockIn } from "./write-lock-steps";

/**
 * Các bước mà super admin bấm. Mỗi bước đọc trạng thái từ cơ sở dữ liệu nên không
 * phụ thuộc trình duyệt còn mở: mất câu trả lời thì gọi lại, và lượt gọi sau làm
 * tiếp từ đúng chỗ đã dừng.
 */
export type StepFailure =
	| RollbackFailure
	/** Chưa xem trước, kết quả xem trước đã quá hạn, hoặc không phải lần mới nhất. */
	| { ok: false; reason: "stale" }
	/** Người khác đã xem trước lại sau lần mà người bấm đang nhìn. */
	| { ok: false; reason: "replaced" }
	/** Một lần gộp hoặc hoàn tác khác còn chưa xong. */
	| { ok: false; reason: "busy" };

export type StepResult = { ok: true } | StepFailure;
type OrgMergeFailedStep = NonNullable<OrgMergeRelease["lastFailure"]>["step"];

export const STEP_CODES: Readonly<
	Record<StepFailure["reason"], OrgMergeStepErrorCode>
> = {
	"not-found": "MERGE_NOT_FOUND",
	"wrong-status": "WRONG_PHASE",
	blocked: "BLOCKED",
	manual: "BLOCKED",
	changed: "DATA_CHANGED",
	stale: "CHECK_EXPIRED",
	replaced: "CHECK_REPLACED",
	busy: "ANOTHER_RUN_ACTIVE",
	"too-early": "TOO_EARLY",
	mismatch: "VERIFICATION_FAILED",
	"split-mismatch": "VERIFICATION_FAILED",
	"sweep-refused": "LATE_ROWS_REFUSED",
};

/** Bị từ chối trước khi chạy: không nói gì thêm về lần chạy hỏng trước đó. */
const NEVER_RAN: ReadonlySet<StepFailure["reason"]> = new Set([
	"not-found",
	"wrong-status",
	"stale",
	"replaced",
	"busy",
	"too-early",
]);

/**
 * Giữ lại bước hỏng gần nhất trong lô. Ghi "không rõ" trước khi chạy, vì máy chủ bị
 * dừng giữa chừng thì không còn kịp ghi gì.
 */
async function noted(
	db: Db,
	batch: MergeBatch,
	step: OrgMergeFailedStep,
	now: Date,
	run: () => Promise<StepResult>,
): Promise<StepResult> {
	const note = (lastFailureJson: string | null) =>
		db
			.update(orgMergeBatch)
			.set({ lastFailureJson })
			.where(eq(orgMergeBatch.id, batch.id));
	const failure = (code: OrgMergeStepErrorCode) =>
		JSON.stringify({ step, code, at: now.toISOString() });
	await note(failure("OUTCOME_UNKNOWN"));
	const result = await run();
	await note(
		result.ok
			? null
			: NEVER_RAN.has(result.reason)
				? batch.lastFailureJson
				: failure(STEP_CODES[result.reason]),
	);
	return result;
}

const NOT_FOUND: MergeFailure = { ok: false, reason: "not-found" };

/** Lô chưa chuyển đã bị bỏ: vì có lần xem trước mới hơn, hay vì ai đó đã hủy nó. */
async function whyNotPlanned(db: Db, batch: MergeBatch): Promise<StepFailure> {
	if (batch.status !== "cancelled") return wrongStatus(batch);
	const [newer] = await db
		.select({ id: orgMergeBatch.id })
		.from(orgMergeBatch)
		.where(
			sql`${orgMergeBatch.sourceOrgId} = ${batch.scope.sourceOrgId} AND ${orgMergeBatch.id} <> ${batch.id}
				AND ${orgMergeBatch.createdAt} >= (SELECT mine.created_at FROM org_merge_batch mine WHERE mine.id = ${batch.id})`,
		)
		.limit(1);
	return newer ? { ok: false, reason: "replaced" } : wrongStatus(batch);
}

/**
 * Khóa giáo viên, chạy phần đổi dữ liệu rồi trả khóa nếu nó không đổi gì. Lỗi bất
 * ngờ (mất kết nối, hết giờ) thì giữ khóa: chưa biết lô đã ghi hay chưa.
 */
async function runLocked(
	db: Db,
	batch: MergeBatch,
	step: {
		adminUserId: string;
		now: Date;
		run(): Promise<{ ok: true } | StepFailure>;
		/** Lô đã ở đích, kể cả khi do một yêu cầu trùng làm xong trước. */
		isDone(batch: MergeBatch): boolean;
	},
): Promise<StepResult> {
	const before = batch.status;
	// Khóa chỉ được giữ sẵn khi lô đã chuyển mà chưa đối chiếu; khi đó không trả.
	const release = async () => {
		if (before !== "applied") await unlockIn(db, batch.id, before);
	};
	if (!isCheckFresh(batch, step.now)) {
		await release();
		return { ok: false, reason: "stale" };
	}
	if (!(await lockForRun(db, batch, step.adminUserId, step.now))) {
		// Không khóa được vì lô khác đang giữ khóa, hoặc vì chính lô này vừa đổi.
		const current = await readMergeBatch(db, batch.id);
		if (!current) return NOT_FOUND;
		if (step.isDone(current)) return { ok: true };
		return current.status === before && !current.releasedAt
			? { ok: false, reason: "busy" }
			: whyNotPlanned(db, current);
	}
	const result = await step.run();
	if (result.ok) return { ok: true };
	await release();
	const after = await readMergeBatch(db, batch.id);
	return after && step.isDone(after) ? { ok: true } : result;
}

/** Gộp theo đúng kết quả xem trước đã lưu trong lô. */
export async function startMerge(
	db: Db,
	input: { batchId: string; adminUserId: string },
	environment: MergeEnvironment,
): Promise<StepResult> {
	const batch = await readMergeBatch(db, input.batchId);
	if (!batch) return NOT_FOUND;
	const isDone = ({ status }: MergeBatch) =>
		status === "applied" || status === "verified";
	if (isDone(batch)) return { ok: true };
	if (batch.status !== "planned") return whyNotPlanned(db, batch);
	return runLocked(db, batch, {
		adminUserId: input.adminUserId,
		now: environment.now,
		run: () => applyOrgMerge(db, batch.id, environment),
		isDone,
	});
}

/** Hoàn tác theo đúng lần xem trước `checkId`. */
export async function startUndo(
	db: Db,
	input: { batchId: string; checkId: string; adminUserId: string },
	now: Date,
	clock?: () => Date,
): Promise<StepResult> {
	const batch = await readMergeBatch(db, input.batchId);
	if (!batch) return NOT_FOUND;
	const isDone = ({ status }: MergeBatch) => status === "rolled_back";
	if (isDone(batch)) return { ok: true };
	if (
		(batch.status !== "applied" && batch.status !== "verified") ||
		batch.releasedAt
	) {
		return wrongStatus(batch);
	}
	// Người khác đã xem trước lại: con số mà người bấm nhìn thấy không còn là mới nhất.
	if (batch.checkId !== input.checkId) {
		return { ok: false, reason: batch.checkId ? "replaced" : "stale" };
	}
	return noted(db, batch, "undo", now, () =>
		runLocked(db, batch, {
			adminUserId: input.adminUserId,
			now,
			run: () => rollbackOrgMerge(db, input, now, clock),
			isDone,
		}),
	);
}

/** Bước sau khi chờ, dùng chung cho cả gộp lẫn hoàn tác. */
export async function finishStep(
	db: Db,
	batchId: string,
	now: Date,
	accepted: readonly OrgMergeAcceptedChange[] = [],
): Promise<StepResult> {
	const batch = await readMergeBatch(db, batchId);
	if (!batch) return NOT_FOUND;
	if (isSettled(batch)) return { ok: true };
	return noted(db, batch, "finish", now, async () => {
		const result =
			batch.status === "rolled_back"
				? await finishRollback(db, batchId, now, accepted)
				: await finishOrgMerge(db, batchId, now, accepted);
		// Trong lúc chạy, một yêu cầu trùng có thể đã làm xong trước, hoặc giáo viên đã
		// được mở khóa. Trả lời theo trạng thái lúc này, không theo lượt chạy vừa thua.
		const after = await readMergeBatch(db, batchId);
		if (after && isSettled(after)) return { ok: true };
		if (after?.releasedAt) return wrongStatus(after);
		return result.ok ? { ok: true } : result;
	});
}

/** Bỏ khi chưa có dữ liệu nào đổi; mở khóa nếu một lượt chạy chết giữa chừng. */
export async function cancelStep(db: Db, batchId: string): Promise<StepResult> {
	const batch = await readMergeBatch(db, batchId);
	if (!batch) return NOT_FOUND;
	if (batch.status === "cancelled") return { ok: true };
	return batch.status === "planned"
		? cancelOrgMerge(db, batchId)
		: cancelRollback(db, batchId);
}
