import { user } from "@teacher-os/db/schema/auth";
import {
	type OrgMergeStatus,
	orgMergeBatch,
	userWriteLock,
} from "@teacher-os/db/schema/org-merge";
import { eq } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../../app";
import type { MergePlan } from "./apply-changes";
import { readBankHandover } from "./bank-accounts";
import type { Stage } from "./integrity";
import type { MergeStatement } from "./ledger-statements";
import type { MergeScope } from "./rules";

const optionsSchema = z.object({
	studentPairs: z.array(
		z.object({
			sourceStudentId: z.string().min(1),
			targetStudentId: z.string().min(1),
		}),
	),
});

export interface MergeBatch {
	id: string;
	status: OrgMergeStatus;
	scope: MergeScope;
	teacherUserId: string;
	teacherName: string;
	createdBy: string | null;
	appliedAt: Date | null;
	rolledBackAt: Date | null;
	/** Thời gian chờ tính từ đây; rỗng khi chưa ai ghi lại lúc lô xong. */
	settleFrom: Date | null;
	countsJson: string;
	checkId: string | null;
	checkedAt: Date | null;
	checkJson: string | null;
	/** Giáo viên đang bị khóa ghi vì chính lô này. */
	locked: boolean;
	lastFailureJson: string | null;
	/** Đã mở khóa mà chưa đối chiếu. */
	releasedAt: Date | null;
	/** Giai đoạn của lần mở khóa gần nhất, kể cả khi nay đã khóa lại; xem `isInUse`. */
	releasedIn: Stage | null;
}

/** Giai đoạn mà một lô đã chuyển dữ liệu đang ở. */
export const stageOf = (status: OrgMergeStatus): Stage =>
	status === "rolled_back" ? "split" : "merge";

/** `null` khi rỗng hoặc không đọc được: ghi chú hỏng không được làm hỏng cả lô. */
export function readNote<T>(
	schema: z.ZodType<T>,
	text: string | null,
): T | null {
	try {
		return schema.parse(JSON.parse(text ?? "null"));
	} catch {
		return null;
	}
}

const releaseStageSchema = z.object({ stage: z.enum(["merge", "split"]) });

/** Dữ liệu đã chuyển và đã được đối chiếu: không còn việc gì dở. */
export const isSettled = ({
	status,
	locked,
	releasedAt,
}: Pick<MergeBatch, "status" | "locked" | "releasedAt">): boolean =>
	(status === "verified" || status === "rolled_back") && !locked && !releasedAt;

export const optionsJson = (scope: MergeScope): string =>
	JSON.stringify(optionsSchema.parse({ studentPairs: scope.studentPairs }));

export async function readMergeBatch(
	db: Db,
	batchId: string,
): Promise<MergeBatch | null> {
	const [row] = await db
		.select({
			id: orgMergeBatch.id,
			status: orgMergeBatch.status,
			sourceOrgId: orgMergeBatch.sourceOrgId,
			targetOrgId: orgMergeBatch.targetOrgId,
			teacherUserId: orgMergeBatch.teacherUserId,
			teacherName: user.name,
			optionsJson: orgMergeBatch.optionsJson,
			countsJson: orgMergeBatch.countsJson,
			checkId: orgMergeBatch.checkId,
			checkedAt: orgMergeBatch.checkedAt,
			checkJson: orgMergeBatch.checkJson,
			createdBy: orgMergeBatch.createdBy,
			appliedAt: orgMergeBatch.appliedAt,
			rolledBackAt: orgMergeBatch.rolledBackAt,
			settleFrom: orgMergeBatch.settleFrom,
			lastFailureJson: orgMergeBatch.lastFailureJson,
			releasedAt: orgMergeBatch.releasedAt,
			releaseJson: orgMergeBatch.releaseJson,
			lockBatchId: userWriteLock.batchId,
		})
		.from(orgMergeBatch)
		.innerJoin(user, eq(user.id, orgMergeBatch.teacherUserId))
		.leftJoin(userWriteLock, eq(userWriteLock.userId, user.id))
		.where(eq(orgMergeBatch.id, batchId))
		.limit(1);
	if (!row) return null;
	const { sourceOrgId, targetOrgId, lockBatchId, optionsJson: raw } = row;
	const { studentPairs } = optionsSchema.parse(JSON.parse(raw));
	return {
		id: row.id,
		status: row.status,
		scope: {
			sourceOrgId,
			targetOrgId,
			studentPairs,
			...(row.appliedAt ? { pairsOf: row.id } : {}),
		},
		teacherUserId: row.teacherUserId,
		teacherName: row.teacherName,
		createdBy: row.createdBy,
		appliedAt: row.appliedAt,
		rolledBackAt: row.rolledBackAt,
		settleFrom: row.settleFrom,
		countsJson: row.countsJson,
		checkId: row.checkId,
		checkedAt: row.checkedAt,
		checkJson: row.checkJson,
		locked: lockBatchId === row.id,
		lastFailureJson: row.lastFailureJson,
		releasedAt: row.releasedAt,
		// Không đọc được thì coi như chưa từng mở khóa: đối chiếu theo cách chặt hơn.
		releasedIn: readNote(releaseStageSchema, row.releaseJson)?.stage ?? null,
	};
}

/** Xóa lần xem trước khi bước của nó đã chạy: bước sau cần một lần xem mới. */
export const NO_CHECK = { checkId: null, checkedAt: null, checkJson: null };

export async function planOf(
	db: Db,
	batch: MergeBatch,
	now: Date,
): Promise<MergePlan> {
	return {
		batchId: batch.id,
		scope: { ...batch.scope, pairsOf: batch.id },
		teacherUserId: batch.teacherUserId,
		teacherName: batch.teacherName,
		createdBy: batch.createdBy,
		now,
		bank: await readBankHandover(db, batch.scope),
	};
}

/**
 * Nơi duy nhất ghi dữ liệu của phép gộp và phép tách. Tất cả nằm trong một lô:
 * hoặc chạy hết, hoặc không để lại gì. `refused` nghĩa là một điều kiện đã đổi từ
 * lúc xem trước, hoặc cơ sở dữ liệu từ chối một khóa trùng; chưa có gì thay đổi.
 */
export async function runMergeStatements(
	db: Db,
	statements: readonly MergeStatement[],
): Promise<"done" | "refused"> {
	const [first, ...rest] = statements.map(({ query }) => query);
	if (!first) return "done";
	try {
		await db.batch([first, ...rest]);
		return "done";
	} catch (err) {
		if (isConstraintViolation(err)) return "refused";
		throw err;
	}
}

/** Drizzle bọc lỗi gốc của D1 trong `cause`. */
function isConstraintViolation(err: unknown): boolean {
	for (let e = err; e instanceof Error; e = e.cause) {
		if (/constraint failed|SQLITE_CONSTRAINT/i.test(e.message)) return true;
	}
	return false;
}
