import type { OrgMergeAcceptedChange } from "@teacher-os/api/org-merge-contracts";
import type { Db } from "../../app";
import type { MergeEnvironment } from "./blockers";
import { type MergeBatch, readMergeBatch } from "./merge-batch";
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
	/** Một lần gộp hoặc hoàn tác khác còn chưa xong. */
	| { ok: false; reason: "busy" };

export type StepResult = { ok: true } | StepFailure;

const NOT_FOUND: MergeFailure = { ok: false, reason: "not-found" };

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
		return { ok: false, reason: "busy" };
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
	if (batch.status !== "planned") return wrongStatus(batch);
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
	if (batch.status !== "applied" && batch.status !== "verified") {
		return wrongStatus(batch);
	}
	// Người khác đã xem trước lại: con số mà người bấm nhìn thấy không còn là mới nhất.
	if (batch.checkId !== input.checkId) return { ok: false, reason: "stale" };
	return runLocked(db, batch, {
		adminUserId: input.adminUserId,
		now,
		run: () => rollbackOrgMerge(db, input, now, clock),
		isDone,
	});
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
	if (batch.status === "verified" && !batch.locked) return { ok: true };
	const result =
		batch.status === "rolled_back"
			? await finishRollback(db, batchId, now, accepted)
			: await finishOrgMerge(db, batchId, now, accepted);
	return result.ok ? { ok: true } : result;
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
