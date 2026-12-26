import { MAX_EMAIL_ATTEMPTS } from "@teacher-os/api/contracts";
import { evaluateSessionLinkReminderWindow } from "@teacher-os/api/session-link-email";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import {
	classTable,
	enrollment,
	lesson,
	notificationRecord,
} from "@teacher-os/db/schema/index";
import {
	and,
	eq,
	gte,
	inArray,
	isNotNull,
	isNull,
	lt,
	or,
	sql,
} from "drizzle-orm";
import type { Db } from "../../app";
import { deliverNotifications, sanitizeDeliveryError } from "./deliver";
import { clampRequeueBatchLimit } from "./requeue";

/** Bản ghi ở trạng thái `queued` quá 15 phút được xem là bị kẹt. */
export const STUCK_QUEUED_THRESHOLD_MS = 15 * 60_000;
/** Quá 2 giờ không tự động gửi lại để tránh spam dữ liệu tồn đọng lịch sử; chuyển thẳng `failed`. */
export const MAX_AUTO_RETRY_AGE_MS = 2 * 60 * 60_000;
/** Giới hạn thu hồi/kết thúc mỗi tick cron (giữ dưới ngưỡng 100 bind params D1). */
export const FAIL_RECLAIM_BATCH_LIMIT = 50;
/** Giới hạn tối đa bản ghi tự thử gửi lại trong 1 tick cron (*\/10 * * * *). */
export const AUTO_RETRY_BATCH_LIMIT = 15;
/** Ngân sách wall-clock tối đa cho bước auto-retry trong 1 tick cron để nhường đường cho Zoom sync. */
export const RECOVERY_TICK_BUDGET_MS = 25_000;
/** Giãn nhịp mặc định giữa 2 email trong cron recovery để tôn trọng 2 req/s của Resend. */
export const DEFAULT_RECOVERY_SEND_INTERVAL_MS = 550;

const CURSOR_PAGE_SIZE = 30;
const MAX_CURSOR_PAGES = 10;
const LIVE_SESSION_CHECK_CHUNK = 15;
const STATUS_READ_CHUNK = 50;
const STRICT_TIME_HHMM_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const EXPIRED_QUEUE_ERROR = "Quá thời gian chờ gửi email trong hàng đợi";
const MISSING_RECIPIENT_ERROR = "Thiếu địa chỉ email người nhận";
const SESSION_LINK_EXPIRED_ERROR =
	"Quá giờ bắt đầu buổi học trước khi gửi email";
const SESSION_LINK_INACTIVE_ERROR =
	"Buổi học hoặc ghi danh không còn hiệu lực để gửi link";
const NO_MAILER_ERROR = "Hệ thống gửi email chưa sẵn sàng khi xử lý hàng đợi";

export interface StuckNotificationRecoveryDeps {
	db: Db;
	mailer?: Mailer;
	getMailer?: () => Mailer | undefined;
	studentOrigin?: string;
	now?: () => Date;
	monotonicNow?: () => number;
	retryDelaysMs?: number[];
	sendIntervalMs?: number;
	failBatchLimit?: number;
	autoRetryBatchLimit?: number;
	tickBudgetMs?: number;
}

export interface StuckNotificationRecoveryCronResult {
	checkedAtISO: string;
	finalizedInApp: number;
	failedExpired: number;
	failedUndeliverable: number;
	failedExpiredSessionLink: number;
	failedNoMailer: number;
	retriedAttempted: number;
	retriedSent: number;
	retriedFailed: number;
	retriedStillQueued: number;
}

export interface SessionLinkReminderSlot {
	classId: string;
	date: string;
	time: string;
}

interface PhaseARow {
	id: string;
	channels: string;
	recipientEmail: string | null;
	retryCount: number;
	resendEpoch: number;
	lastError: string | null;
	sentAt: Date | null;
}

interface PhaseBRow {
	id: string;
	orgId: string;
	studentId: string;
	eventType: string;
	idempotencyKey: string;
	refId: string;
	channels: string;
	recipientEmail: string | null;
	retryCount: number;
	resendEpoch: number;
	effectiveQueuedAtMs: number | bigint;
}

type BatchStatement = Parameters<Db["batch"]>[0][number];

function clampAutoRetryBatchLimit(limit?: number): number {
	if (typeof limit !== "number" || !Number.isFinite(limit)) {
		return AUTO_RETRY_BATCH_LIMIT;
	}
	return Math.min(Math.max(1, Math.trunc(limit)), FAIL_RECLAIM_BATCH_LIMIT);
}

function hasChannel(channels: string, target: string): boolean {
	return `,${channels},`.includes(`,${target},`);
}

function buildFailedError(rawReason: string): string {
	return sanitizeDeliveryError(rawReason).failedError;
}

function formatLiveSessionKey(
	orgId: string,
	classId: string,
	date: string,
	time: string,
	studentId: string,
): string {
	return `${orgId}\0${classId}\0${date}\0${time}\0${studentId}`;
}

/**
 * Tách `(classId, date, time)` từ bản ghi `session_link_reminder` một cách an
 * toàn kể cả khi `classId` hoặc `studentId` chứa ký tự `:`.
 */
export function parseSessionLinkReminderSlot(row: {
	refId: string;
	idempotencyKey: string;
	studentId: string;
}): SessionLinkReminderSlot | null {
	const sepIdx = row.refId.lastIndexOf(":");
	if (sepIdx <= 0 || row.studentId.length === 0) return null;

	const classId = row.refId.slice(0, sepIdx);
	const date = row.refId.slice(sepIdx + 1);
	if (!classId || !date) return null;

	const prefix = `session_link_reminder:${row.refId}:`;
	const suffix = `:${row.studentId}`;
	if (
		!row.idempotencyKey.startsWith(prefix) ||
		!row.idempotencyKey.endsWith(suffix) ||
		row.idempotencyKey.length <= prefix.length + suffix.length
	) {
		return null;
	}

	const time = row.idempotencyKey.slice(
		prefix.length,
		row.idempotencyKey.length - suffix.length,
	);
	if (!STRICT_TIME_HHMM_REGEX.test(time)) return null;

	return { classId, date, time };
}

async function runBatchCasUpdates<T extends string>(
	db: Db,
	items: Array<{ tag: T; statement: BatchStatement }>,
): Promise<Record<string, number>> {
	const counts: Record<string, number> = {};
	if (items.length === 0) return counts;

	for (let i = 0; i < items.length; i += FAIL_RECLAIM_BATCH_LIMIT) {
		const chunk = items.slice(i, i + FAIL_RECLAIM_BATCH_LIMIT);
		const first = chunk[0];
		if (!first) continue;
		const rest = chunk.slice(1).map((item) => item.statement);
		const results = (await db.batch([first.statement, ...rest])) as Array<
			Array<{ id: string }>
		>;
		for (let j = 0; j < chunk.length; j += 1) {
			const updated = results[j];
			const entry = chunk[j];
			if (entry && Array.isArray(updated) && updated.length > 0) {
				counts[entry.tag] = (counts[entry.tag] ?? 0) + updated.length;
			}
		}
	}

	return counts;
}

function buildFailCasUpdate(
	db: Db,
	id: string,
	resendEpoch: number,
	failedError: string,
): BatchStatement {
	return db
		.update(notificationRecord)
		.set({
			status: "failed",
			lastError: failedError,
		})
		.where(
			and(
				eq(notificationRecord.id, id),
				eq(notificationRecord.status, "queued"),
				isNull(notificationRecord.sentAt),
				eq(notificationRecord.resendEpoch, resendEpoch),
			),
		)
		.returning({ id: notificationRecord.id });
}

async function findActiveSessionLinkKeys(
	db: Db,
	entries: Array<{ row: PhaseBRow; slot: SessionLinkReminderSlot }>,
): Promise<Set<string>> {
	const activeKeys = new Set<string>();
	if (entries.length === 0) return activeKeys;

	for (let i = 0; i < entries.length; i += LIVE_SESSION_CHECK_CHUNK) {
		const chunk = entries.slice(i, i + LIVE_SESSION_CHECK_CHUNK);
		const orgIds = [...new Set(chunk.map((e) => e.row.orgId))];
		const classIds = [...new Set(chunk.map((e) => e.slot.classId))];
		const dates = [...new Set(chunk.map((e) => e.slot.date))];
		const studentIds = [...new Set(chunk.map((e) => e.row.studentId))];

		const liveRows = await db
			.select({
				orgId: lesson.orgId,
				classId: lesson.classId,
				date: lesson.date,
				time: lesson.time,
				studentId: enrollment.studentId,
			})
			.from(lesson)
			.innerJoin(
				classTable,
				and(
					eq(classTable.id, lesson.classId),
					eq(classTable.orgId, lesson.orgId),
					eq(classTable.status, "active"),
					sql`lower(trim(${classTable.mode})) = 'online'`,
				),
			)
			.innerJoin(
				enrollment,
				and(
					eq(enrollment.id, lesson.enrollmentId),
					eq(enrollment.orgId, lesson.orgId),
					eq(enrollment.classId, lesson.classId),
					eq(enrollment.status, "active"),
				),
			)
			.where(
				and(
					inArray(lesson.orgId, orgIds),
					inArray(lesson.classId, classIds),
					inArray(lesson.date, dates),
					inArray(enrollment.studentId, studentIds),
					eq(lesson.status, "upcoming"),
				),
			);

		for (const live of liveRows) {
			if (!live.date) continue;
			activeKeys.add(
				formatLiveSessionKey(
					live.orgId,
					live.classId,
					live.date,
					live.time,
					live.studentId,
				),
			);
		}
	}

	return activeKeys;
}

/**
 * Quét và phục hồi các bản ghi `notification_record` kẹt ở trạng thái `queued`
 * trên cron `*\/10 * * * *` (#905):
 * - Pha A (tối đa `failBatchLimit` = 50): hoàn tất bản ghi thuần `in_app` hoặc
 *   đã có `sent_at`, và chuyển `failed` ngay các bản ghi quá 2 giờ, hết lượt thử,
 *   hoặc thiếu email/kênh email.
 * - Pha B (tối đa `autoRetryBatchLimit` = 15): quét phân trang theo cursor trong
 *   cửa sổ `[15m, 2h)`, xác thực cửa sổ & quyền sống `session_link_reminder`, rồi
 *   tự thử gửi lại 1 lượt/tick có giới hạn wall-clock (`budgetMs = 25s`), giữ
 *   nguyên `resend_epoch` để tận dụng `Idempotency-Key` chống gửi trùng của Resend.
 */
export async function runStuckNotificationRecoveryCron(
	deps: StuckNotificationRecoveryDeps,
): Promise<StuckNotificationRecoveryCronResult> {
	const now = deps.now ? deps.now() : new Date();
	const nowMs = now.getTime();
	const staleCutoffMs = nowMs - STUCK_QUEUED_THRESHOLD_MS;
	const maxAutoRetryCutoffMs = nowMs - MAX_AUTO_RETRY_AGE_MS;

	const failBatchLimit = clampRequeueBatchLimit(deps.failBatchLimit);
	const autoRetryBatchLimit = clampAutoRetryBatchLimit(
		deps.autoRetryBatchLimit,
	);
	const tickBudgetMs =
		typeof deps.tickBudgetMs === "number" && Number.isFinite(deps.tickBudgetMs)
			? Math.max(0, deps.tickBudgetMs)
			: RECOVERY_TICK_BUDGET_MS;
	const sendIntervalMs =
		typeof deps.sendIntervalMs === "number" &&
		Number.isFinite(deps.sendIntervalMs)
			? Math.max(0, deps.sendIntervalMs)
			: DEFAULT_RECOVERY_SEND_INTERVAL_MS;

	const effectiveQueuedAtMsExpr = sql<number>`coalesce(${notificationRecord.queuedAt}, ${notificationRecord.createdAt})`;

	// Pha A: hoàn tất bản ghi không cần gửi email và thu hồi các bản ghi quá hạn/không thể gửi.
	const phaseARows = (await deps.db
		.select({
			id: notificationRecord.id,
			channels: notificationRecord.channels,
			recipientEmail: notificationRecord.recipientEmail,
			retryCount: notificationRecord.retryCount,
			resendEpoch: notificationRecord.resendEpoch,
			lastError: notificationRecord.lastError,
			sentAt: notificationRecord.sentAt,
		})
		.from(notificationRecord)
		.where(
			and(
				eq(notificationRecord.status, "queued"),
				sql`${effectiveQueuedAtMsExpr} <= ${staleCutoffMs}`,
				or(
					isNotNull(notificationRecord.sentAt),
					sql`${effectiveQueuedAtMsExpr} <= ${maxAutoRetryCutoffMs}`,
					gte(notificationRecord.retryCount, MAX_EMAIL_ATTEMPTS),
					sql`instr(',' || ${notificationRecord.channels} || ',', ',email,') = 0`,
					sql`${notificationRecord.recipientEmail} IS NULL OR length(trim(${notificationRecord.recipientEmail})) = 0`,
				),
			),
		)
		.orderBy(effectiveQueuedAtMsExpr, notificationRecord.id)
		.limit(failBatchLimit)) as PhaseARow[];

	const phaseAUpdates: Array<{
		tag: "finalizedInApp" | "failedExpired" | "failedUndeliverable";
		statement: BatchStatement;
	}> = [];

	for (const row of phaseARows) {
		const hasEmail = hasChannel(row.channels, "email");
		const hasInApp = hasChannel(row.channels, "in_app");
		const hasRecipient = (row.recipientEmail?.trim().length ?? 0) > 0;

		if (row.sentAt !== null || (!hasEmail && hasInApp)) {
			phaseAUpdates.push({
				tag: "finalizedInApp",
				statement: deps.db
					.update(notificationRecord)
					.set({
						status: sql`CASE WHEN ${notificationRecord.readAt} IS NULL THEN 'sent' ELSE 'read' END`,
						sentAt: sql`COALESCE(${notificationRecord.sentAt}, ${nowMs})`,
						lastError: null,
					})
					.where(
						and(
							eq(notificationRecord.id, row.id),
							eq(notificationRecord.status, "queued"),
							eq(notificationRecord.resendEpoch, row.resendEpoch),
						),
					)
					.returning({ id: notificationRecord.id }),
			});
			continue;
		}

		if (!hasEmail || !hasRecipient) {
			phaseAUpdates.push({
				tag: "failedUndeliverable",
				statement: buildFailCasUpdate(
					deps.db,
					row.id,
					row.resendEpoch,
					buildFailedError(MISSING_RECIPIENT_ERROR),
				),
			});
			continue;
		}

		const reason = row.lastError?.trim() || EXPIRED_QUEUE_ERROR;
		const tag =
			row.retryCount >= MAX_EMAIL_ATTEMPTS
				? "failedUndeliverable"
				: "failedExpired";
		phaseAUpdates.push({
			tag,
			statement: buildFailCasUpdate(
				deps.db,
				row.id,
				row.resendEpoch,
				buildFailedError(reason),
			),
		});
	}

	const phaseACounts = await runBatchCasUpdates(deps.db, phaseAUpdates);
	const finalizedInApp = phaseACounts.finalizedInApp ?? 0;
	const failedExpired = phaseACounts.failedExpired ?? 0;
	const failedUndeliverable = phaseACounts.failedUndeliverable ?? 0;

	// Pha B: phân trang cursor chống starvation trong cửa sổ [15m, 2h).
	const validCandidates: PhaseBRow[] = [];
	const phaseBFailCandidates: Array<{
		id: string;
		resendEpoch: number;
		reason: string;
	}> = [];
	let cursor: { effectiveQueuedAtMs: number; id: string } | null = null;

	for (let page = 0; page < MAX_CURSOR_PAGES; page += 1) {
		const cursorCondition = cursor
			? sql`(${effectiveQueuedAtMsExpr} > ${cursor.effectiveQueuedAtMs} OR (${effectiveQueuedAtMsExpr} = ${cursor.effectiveQueuedAtMs} AND ${notificationRecord.id} > ${cursor.id}))`
			: undefined;

		const rows = (await deps.db
			.select({
				id: notificationRecord.id,
				orgId: notificationRecord.orgId,
				studentId: notificationRecord.studentId,
				eventType: notificationRecord.eventType,
				idempotencyKey: notificationRecord.idempotencyKey,
				refId: notificationRecord.refId,
				channels: notificationRecord.channels,
				recipientEmail: notificationRecord.recipientEmail,
				retryCount: notificationRecord.retryCount,
				resendEpoch: notificationRecord.resendEpoch,
				effectiveQueuedAtMs: effectiveQueuedAtMsExpr,
			})
			.from(notificationRecord)
			.where(
				and(
					eq(notificationRecord.status, "queued"),
					isNull(notificationRecord.sentAt),
					sql`${effectiveQueuedAtMsExpr} <= ${staleCutoffMs}`,
					sql`${effectiveQueuedAtMsExpr} > ${maxAutoRetryCutoffMs}`,
					lt(notificationRecord.retryCount, MAX_EMAIL_ATTEMPTS),
					sql`instr(',' || ${notificationRecord.channels} || ',', ',email,') > 0`,
					sql`${notificationRecord.recipientEmail} IS NOT NULL AND length(trim(${notificationRecord.recipientEmail})) > 0`,
					cursorCondition,
				),
			)
			.orderBy(effectiveQueuedAtMsExpr, notificationRecord.id)
			.limit(CURSOR_PAGE_SIZE)) as PhaseBRow[];

		if (rows.length === 0) break;

		const lastRow = rows[rows.length - 1];
		if (lastRow) {
			cursor = {
				effectiveQueuedAtMs: Number(lastRow.effectiveQueuedAtMs),
				id: lastRow.id,
			};
		}

		const dueSessionLinkEntries: Array<{
			row: PhaseBRow;
			slot: SessionLinkReminderSlot;
		}> = [];

		for (const row of rows) {
			if (row.eventType !== "session_link_reminder") {
				validCandidates.push(row);
				continue;
			}

			const slot = parseSessionLinkReminderSlot({
				refId: row.refId,
				idempotencyKey: row.idempotencyKey,
				studentId: row.studentId,
			});
			if (!slot) {
				phaseBFailCandidates.push({
					id: row.id,
					resendEpoch: row.resendEpoch,
					reason: SESSION_LINK_EXPIRED_ERROR,
				});
				continue;
			}

			const windowRes = evaluateSessionLinkReminderWindow({
				date: slot.date,
				time: slot.time,
				nowMs,
			});
			if (windowRes.status === "too_early") {
				// Chưa vào cửa sổ 2 tiếng: giữ nguyên queued chờ tới giờ.
				continue;
			}
			if (windowRes.status !== "due") {
				phaseBFailCandidates.push({
					id: row.id,
					resendEpoch: row.resendEpoch,
					reason: SESSION_LINK_EXPIRED_ERROR,
				});
				continue;
			}

			dueSessionLinkEntries.push({ row, slot });
		}

		if (dueSessionLinkEntries.length > 0) {
			const activeKeys = await findActiveSessionLinkKeys(
				deps.db,
				dueSessionLinkEntries,
			);
			for (const entry of dueSessionLinkEntries) {
				const key = formatLiveSessionKey(
					entry.row.orgId,
					entry.slot.classId,
					entry.slot.date,
					entry.slot.time,
					entry.row.studentId,
				);
				if (activeKeys.has(key)) {
					validCandidates.push(entry.row);
				} else {
					phaseBFailCandidates.push({
						id: entry.row.id,
						resendEpoch: entry.row.resendEpoch,
						reason: SESSION_LINK_INACTIVE_ERROR,
					});
				}
			}
			validCandidates.sort(
				(a, b) =>
					Number(a.effectiveQueuedAtMs) - Number(b.effectiveQueuedAtMs) ||
					(a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
			);
		}

		if (validCandidates.length >= autoRetryBatchLimit) break;
		if (rows.length < CURSOR_PAGE_SIZE) break;
	}

	const sessionLinkFailCounts = await runBatchCasUpdates(
		deps.db,
		phaseBFailCandidates.slice(0, failBatchLimit).map((item) => ({
			tag: "failedExpiredSessionLink" as const,
			statement: buildFailCasUpdate(
				deps.db,
				item.id,
				item.resendEpoch,
				buildFailedError(item.reason),
			),
		})),
	);
	const failedExpiredSessionLink =
		sessionLinkFailCounts.failedExpiredSessionLink ?? 0;

	let failedNoMailer = 0;
	let retriedAttempted = 0;
	let retriedSent = 0;
	let retriedFailed = 0;
	let retriedStillQueued = 0;

	if (validCandidates.length > 0) {
		const mailer = deps.mailer ?? deps.getMailer?.();
		if (!mailer) {
			const noMailerCounts = await runBatchCasUpdates(
				deps.db,
				validCandidates.slice(0, failBatchLimit).map((row) => ({
					tag: "failedNoMailer" as const,
					statement: buildFailCasUpdate(
						deps.db,
						row.id,
						row.resendEpoch,
						buildFailedError(NO_MAILER_ERROR),
					),
				})),
			);
			failedNoMailer = noMailerCounts.failedNoMailer ?? 0;
		} else {
			const toDeliver = validCandidates.slice(0, autoRetryBatchLimit);
			const deliverIds = toDeliver.map((row) => row.id);
			const expectedEpochById = new Map(
				toDeliver.map((row) => [row.id, row.resendEpoch]),
			);
			await deliverNotifications(
				deps.db,
				mailer,
				deliverIds,
				deps.studentOrigin,
				{
					retryDelaysMs: deps.retryDelaysMs,
					sendIntervalMs,
					expectedEpochById,
					maxPasses: 1,
					budgetMs: tickBudgetMs,
					monotonicNow: deps.monotonicNow,
					now: deps.now,
				},
			);

			retriedAttempted = deliverIds.length;
			for (let i = 0; i < deliverIds.length; i += STATUS_READ_CHUNK) {
				const chunk = deliverIds.slice(i, i + STATUS_READ_CHUNK);
				const postRows = await deps.db
					.select({
						id: notificationRecord.id,
						status: notificationRecord.status,
					})
					.from(notificationRecord)
					.where(inArray(notificationRecord.id, chunk));
				for (const postRow of postRows) {
					if (postRow.status === "sent" || postRow.status === "read") {
						retriedSent += 1;
					} else if (postRow.status === "failed") {
						retriedFailed += 1;
					} else if (postRow.status === "queued") {
						retriedStillQueued += 1;
					}
				}
			}
		}
	}

	const result: StuckNotificationRecoveryCronResult = {
		checkedAtISO: now.toISOString(),
		finalizedInApp,
		failedExpired,
		failedUndeliverable,
		failedExpiredSessionLink,
		failedNoMailer,
		retriedAttempted,
		retriedSent,
		retriedFailed,
		retriedStillQueued,
	};

	const totalHandled =
		finalizedInApp +
		failedExpired +
		failedUndeliverable +
		failedExpiredSessionLink +
		failedNoMailer +
		retriedAttempted;
	if (totalHandled > 0) {
		console.info("[notifications] stuck queued recovery:", result);
	}

	return result;
}
