import {
	ORG_MERGE_STEP_MESSAGES,
	type OrgMergeRelease,
	type OrgMergeStepErrorCode,
} from "@teacher-os/api/org-merge-contracts";
import { orgMergeBatch, userWriteLock } from "@teacher-os/db/schema/org-merge";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../../app";
import { refusedIn } from "./differences";
import { countRowsNotMoved } from "./late-rows";
import {
	type MergeBatch,
	NO_CHECK,
	readMergeBatch,
	readNote,
	stageOf,
} from "./merge-batch";
import type { StepResult } from "./merge-control";
import { startSettling, waitUntilSettled, wrongStatus } from "./merge-run";
import { countRowsNotReturned } from "./rollback-run";

/**
 * Lối ra không phụ thuộc dữ liệu. Các bước khác chỉ mở khóa sau khi đối chiếu, nên một
 * câu lệnh quá chậm hay một dòng không sửa được sẽ giữ giáo viên bị khóa mãi. Bước này
 * mở khóa ngay và ghi lại là **chưa đối chiếu**; dữ liệu không đổi.
 */

/** Đo quá lâu thì mở khóa mà không có con số. */
const MEASURE_TIMEOUT_MS = 10_000;

const CODES = Object.keys(ORG_MERGE_STEP_MESSAGES) as OrgMergeStepErrorCode[];
const failureSchema = z.object({
	step: z.enum(["finish", "undo"]),
	code: z.enum(CODES),
	at: z.string(),
});
const findingsSchema = z.object({
	stage: z.enum(["merge", "split"]),
	reason: z.string(),
	lastFailure: failureSchema.nullable(),
	rowsLeft: z
		.array(z.object({ table: z.string(), rows: z.number() }))
		.nullable(),
});
type Findings = z.infer<typeof findingsSchema>;

/** Phần dữ liệu đã chuyển xong và đang chờ đối chiếu. */
const isWaiting = (
	batch: MergeBatch,
): batch is MergeBatch & { status: "applied" | "rolled_back" } =>
	batch.status === "applied" || batch.status === "rolled_back";

/** `null` khi đo hỏng hoặc quá giờ: con số này không được cản việc mở khóa. */
async function measureRowsLeft(
	db: Db,
	batch: MergeBatch,
	timeoutMs: number,
): Promise<Findings["rowsLeft"]> {
	const { promise: timeout, resolve } = Promise.withResolvers<null>();
	const timer = setTimeout(() => resolve(null), timeoutMs);
	const measured =
		batch.status === "applied"
			? countRowsNotMoved(db, batch.scope)
			: countRowsNotReturned(db, batch);
	try {
		return await Promise.race([measured.catch(() => null), timeout]);
	} finally {
		clearTimeout(timer);
	}
}

/** Mở khóa ghi mà không đối chiếu. Chỉ được gọi khi đã hết thời gian chờ. */
export async function releaseStep(
	db: Db,
	input: { batchId: string; adminUserId: string; reason: string },
	now: Date,
	timeoutMs = MEASURE_TIMEOUT_MS,
): Promise<StepResult> {
	const { batchId, adminUserId, reason } = input;
	const batch = await readMergeBatch(db, batchId);
	if (!batch) return { ok: false, reason: "not-found" };
	if (batch.releasedAt) return { ok: true };
	if (!batch.locked || !isWaiting(batch)) return wrongStatus(batch);
	// Phiên của giáo viên nhớ nơi cũ tối đa 300 giây; mở khóa sớm hơn thì dòng mới rơi
	// vào nơi vừa rời đi.
	const tooEarly = await waitUntilSettled(db, batch, batch.status, now);
	if (tooEarly) return tooEarly;

	const findings: Findings = {
		stage: stageOf(batch.status),
		reason,
		lastFailure: readNote(failureSchema, batch.lastFailureJson),
		rowsLeft: await measureRowsLeft(db, batch, timeoutMs),
	};
	// Chỉ đọc và ghi theo khóa chính, nên luôn chạy được dù dữ liệu lớn tới đâu.
	await db.batch([
		db
			.update(orgMergeBatch)
			.set({
				releasedAt: now,
				releasedBy: adminUserId,
				releaseJson: JSON.stringify(findings),
			})
			.where(
				sql`id = ${batchId} AND status = ${batch.status} AND settle_from = ${batch.settleFrom?.getTime() ?? null} AND released_at IS NULL
					AND EXISTS (SELECT 1 FROM user_write_lock l WHERE l.user_id = ${batch.teacherUserId} AND l.batch_id = ${batchId})`,
			),
		db
			.delete(userWriteLock)
			.where(
				sql`user_id = ${batch.teacherUserId} AND batch_id = ${batchId} AND EXISTS (SELECT 1 FROM org_merge_batch b WHERE b.id = ${batchId} AND b.released_at IS NOT NULL)`,
			),
	]);
	const after = await readMergeBatch(db, batchId);
	// Không có dấu mở khóa: một yêu cầu khác vừa đối chiếu xong hoặc vừa hoàn tác.
	return after?.releasedAt ? { ok: true } : wrongStatus(after ?? batch);
}

/** Khóa lại một lô đã mở khóa mà chưa đối chiếu; sau thời gian chờ thì `finish`. */
export async function resumeStep(
	db: Db,
	input: { batchId: string; adminUserId: string },
	clock: () => Date,
): Promise<StepResult> {
	const { batchId, adminUserId } = input;
	const batch = await readMergeBatch(db, batchId);
	if (!batch) return { ok: false, reason: "not-found" };
	if (!isWaiting(batch)) return wrongStatus(batch);
	if (!batch.releasedAt)
		return batch.locked ? { ok: true } : wrongStatus(batch);
	await db.batch([
		db
			.insert(userWriteLock)
			.select(
				sql`SELECT ${batch.teacherUserId}, ${batchId}, ${adminUserId}, ${clock().getTime()}
					WHERE NOT EXISTS (SELECT 1 FROM user_write_lock)
						AND EXISTS (SELECT 1 FROM org_merge_batch b WHERE b.id = ${batchId} AND b.released_at IS NOT NULL)`,
			)
			.onConflictDoNothing(),
		// Lần xem trước từ trước lúc mở khóa không còn đúng.
		db
			.update(orgMergeBatch)
			.set({ releasedAt: null, settleFrom: null, ...NO_CHECK })
			.where(
				sql`id = ${batchId} AND released_at IS NOT NULL
					AND EXISTS (SELECT 1 FROM user_write_lock l WHERE l.user_id = ${batch.teacherUserId} AND l.batch_id = ${batchId})`,
			),
	]);
	const after = await readMergeBatch(db, batchId);
	if (after?.releasedAt) return { ok: false, reason: "busy" };
	await startSettling(db, batchId, batch.status, clock());
	return { ok: true };
}

/** Chỉ dựa vào `released_at`: chi tiết hỏng thì lô vẫn phải hiện là chưa đối chiếu. */
export function releaseOf(
	batch: Pick<
		typeof orgMergeBatch.$inferSelect,
		"status" | "releasedAt" | "releaseJson" | "countsJson"
	>,
	releasedBy: string | null,
): OrgMergeRelease | null {
	if (!batch.releasedAt) return null;
	const at = { releasedAt: batch.releasedAt.toISOString(), releasedBy };
	const findings = readNote(findingsSchema, batch.releaseJson);
	if (!findings) {
		return { ...at, reason: null, lastFailure: null, rowsLeft: null };
	}
	const { reason, lastFailure, rowsLeft } = findings;
	// Không lần đối chiếu nào chạy được khi đang mở khóa, nên đây vẫn là kết quả của
	// lần cuối trước đó.
	const refused = refusedIn(batch.countsJson, stageOf(batch.status));
	return {
		...at,
		reason,
		lastFailure: lastFailure && {
			...lastFailure,
			differences: refused?.map(({ check, rows }) => ({ check, rows })) ?? null,
		},
		rowsLeft,
	};
}
