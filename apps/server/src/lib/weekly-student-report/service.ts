import { mondayOfISO, vietnamDateKeyOf } from "@teacher-os/api/vietnam-date";
import {
	computeNextSaturdayScheduledAtIso,
	WEEKLY_REPORT_DEFAULT_SEND_HOUR_VN,
	WEEKLY_REPORT_DEFAULT_SEND_MINUTE_VN,
	WEEKLY_REPORT_STUCK_RUNNING_MS,
	type WeeklyReportBatchMeta,
	type WeeklyReportEmailPart,
	type WeeklyReportRunItem,
	type WeeklyReportRunStatus,
	type WeeklyReportSlotMinute,
	type WeeklyReportSummary,
} from "@teacher-os/api/weekly-student-report-contracts";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import {
	weeklyStudentReportConfig,
	weeklyStudentReportRun,
} from "@teacher-os/db/schema/weekly-student-report";
import { and, eq, lte, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { formatSenderName } from "../brand";
import { sanitizeDeliveryError } from "../notifications/deliver";
import { resolveOrgMailSender } from "../notifications/org-mail-sender";

export interface WeeklyReportConfigState {
	enabled: boolean;
	recipientEmail: string | null;
	fallbackEmail: string | null;
	effectiveRecipientEmail: string | null;
	orgName: string;
	sendHourVn: number;
	sendMinuteVn: WeeklyReportSlotMinute;
	deliveryMode: "digest";
	lastManualSendAt: Date | null;
	nextScheduledAtIso: string | null;
}

export interface SendWeeklyReportBatchesResult {
	status: "sent" | "partial_failed" | "failed";
	batchesSent: number;
	batchCount: number;
	batches: WeeklyReportBatchMeta[];
	lastError: string | null;
	sentAt: Date | null;
	finishedAt: Date;
	budgetExhausted: boolean;
}

function sleep(ms: number): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	const { promise, resolve } = Promise.withResolvers<void>();
	setTimeout(resolve, ms);
	return promise;
}

function normalizeSlotMinute(value: number): WeeklyReportSlotMinute {
	if (
		value === 0 ||
		value === 10 ||
		value === 20 ||
		value === 30 ||
		value === 40 ||
		value === 50
	) {
		return value;
	}
	return 0;
}

export function buildWeeklyReportResendIdempotencyKey(
	runId: string,
	retryEpoch: number,
	partIndex: number,
): string {
	return `wsr:${runId}:e${retryEpoch}:p${partIndex}`.slice(0, 255);
}

/**
 * Thu hồi các run kẹt `running > 15 phút`:
 * - Nếu `batches_sent > 0` -> `partial_failed`
 * - Ngược lại -> `failed`
 */
export async function recoverStuckWeeklyReportRuns(
	db: Db,
	options: { orgId?: string; now: Date },
): Promise<number> {
	const cutoff = new Date(
		options.now.getTime() - WEEKLY_REPORT_STUCK_RUNNING_MS,
	);
	const conditions = [
		eq(weeklyStudentReportRun.status, "running"),
		lte(weeklyStudentReportRun.updatedAt, cutoff),
	];
	if (options.orgId) {
		conditions.push(eq(weeklyStudentReportRun.orgId, options.orgId));
	}
	const updated = await db
		.update(weeklyStudentReportRun)
		.set({
			status: sql`CASE WHEN ${weeklyStudentReportRun.batchesSent} > 0 THEN 'partial_failed' ELSE 'failed' END`,
			lastError: "Quá thời gian xử lý khi gửi báo cáo",
			finishedAt: options.now,
			updatedAt: options.now,
		})
		.where(and(...conditions))
		.returning({ id: weeklyStudentReportRun.id });
	return updated.length;
}

export async function loadWeeklyReportConfigState(
	db: Db,
	orgId: string,
	now: Date,
): Promise<WeeklyReportConfigState> {
	const [[configRow], orgSender] = await Promise.all([
		db
			.select({
				enabled: weeklyStudentReportConfig.enabled,
				recipientEmail: weeklyStudentReportConfig.recipientEmail,
				sendHourVn: weeklyStudentReportConfig.sendHourVn,
				sendMinuteVn: weeklyStudentReportConfig.sendMinuteVn,
				deliveryMode: weeklyStudentReportConfig.deliveryMode,
				lastManualSendAt: weeklyStudentReportConfig.lastManualSendAt,
			})
			.from(weeklyStudentReportConfig)
			.where(eq(weeklyStudentReportConfig.orgId, orgId))
			.limit(1),
		resolveOrgMailSender(db, orgId),
	]);

	const enabled = Boolean(configRow?.enabled);
	const recipientEmail =
		configRow?.recipientEmail && configRow.recipientEmail.trim().length > 0
			? configRow.recipientEmail.trim().toLowerCase()
			: null;
	const fallbackEmail = orgSender.replyToEmail
		? orgSender.replyToEmail.trim().toLowerCase()
		: null;
	const effectiveRecipientEmail = recipientEmail ?? fallbackEmail;
	const sendHourVn =
		configRow?.sendHourVn ?? WEEKLY_REPORT_DEFAULT_SEND_HOUR_VN;
	const sendMinuteVn = normalizeSlotMinute(
		configRow?.sendMinuteVn ?? WEEKLY_REPORT_DEFAULT_SEND_MINUTE_VN,
	);

	let alreadySentThisWeek = false;
	if (enabled) {
		const weekStartISO = mondayOfISO(vietnamDateKeyOf(now));
		const [existingAuto] = await db
			.select({ id: weeklyStudentReportRun.id })
			.from(weeklyStudentReportRun)
			.where(
				and(
					eq(weeklyStudentReportRun.orgId, orgId),
					eq(weeklyStudentReportRun.idempotencyKey, `auto:${weekStartISO}`),
				),
			)
			.limit(1);
		alreadySentThisWeek = Boolean(existingAuto);
	}

	const nextScheduledAtIso = computeNextSaturdayScheduledAtIso({
		now,
		enabled,
		sendHourVn,
		sendMinuteVn,
		alreadySentThisWeek,
	});

	return {
		enabled,
		recipientEmail,
		fallbackEmail,
		effectiveRecipientEmail,
		orgName: orgSender.senderName,
		sendHourVn,
		sendMinuteVn,
		deliveryMode: "digest",
		lastManualSendAt: configRow?.lastManualSendAt ?? null,
		nextScheduledAtIso,
	};
}

export function parseRunBatchesJson(raw: string): WeeklyReportBatchMeta[] {
	try {
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed
			.filter(
				(item): item is Record<string, unknown> =>
					item !== null && typeof item === "object" && !Array.isArray(item),
			)
			.map((item) => ({
				partIndex: Number(item.partIndex ?? 1),
				partTotal: Number(item.partTotal ?? 1),
				studentIds: Array.isArray(item.studentIds)
					? item.studentIds.map(String)
					: [],
				studentCount: Number(item.studentCount ?? 0),
				htmlBytes: Number(item.htmlBytes ?? 0),
				status:
					item.status === "sent" || item.status === "failed"
						? item.status
						: "pending",
				sentAt: typeof item.sentAt === "string" ? item.sentAt : null,
				lastError: typeof item.lastError === "string" ? item.lastError : null,
			}));
	} catch {
		return [];
	}
}

export function parseRunSummaryJson(raw: string): Partial<WeeklyReportSummary> {
	try {
		const parsed = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return {};
		}
		return parsed as Partial<WeeklyReportSummary>;
	} catch {
		return {};
	}
}

export function serializeWeeklyReportRunRow(
	row: typeof weeklyStudentReportRun.$inferSelect,
): WeeklyReportRunItem {
	return {
		id: row.id,
		triggerSource: row.triggerSource,
		weekStartIso: row.weekStartIso,
		weekEndIso: row.weekEndIso,
		periodStartAt: row.periodStartAt.toISOString(),
		periodEndAt: row.periodEndAt.toISOString(),
		recipientEmail: row.recipientEmail,
		deliveryMode: "digest",
		status: row.status as WeeklyReportRunStatus,
		studentCount: row.studentCount,
		attentionCount: row.attentionCount,
		batchCount: row.batchCount,
		batchesSent: row.batchesSent,
		batches: parseRunBatchesJson(row.batchesJson),
		summary: parseRunSummaryJson(row.summaryJson),
		retryCount: row.retryCount,
		retryEpoch: row.retryEpoch,
		lastError: row.lastError,
		startedAt: row.startedAt.toISOString(),
		sentAt: row.sentAt ? row.sentAt.toISOString() : null,
		finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

/**
 * Gửi tuần tự các lô email báo cáo tuần (crash-safe):
 * - Giãn nhịp `sendIntervalMs` xuyên suốt các lô và giữa các org (qua `lastSentTracker`).
 * - Cập nhật `batches_json` + `batches_sent` + `updated_at` vào D1 ngay sau từng lô.
 * - Tôn trọng ngân sách `budgetMs`; không ném lỗi mailer ra ngoài (ghi trạng thái DB rõ ràng).
 */
export async function sendWeeklyReportBatches(input: {
	db: Db;
	runId: string;
	orgId: string;
	retryEpoch: number;
	recipientEmail: string;
	orgName: string;
	replyToEmail?: string | null;
	mailer: Mailer;
	allBatchesMeta: WeeklyReportBatchMeta[];
	partsToSend: readonly WeeklyReportEmailPart[];
	sendIntervalMs: number;
	timeoutMs: number;
	budgetMs?: number;
	startedAtMs?: number;
	lastSentTracker?: { atMs: number | null };
	now?: () => Date;
	monotonicNow?: () => number;
}): Promise<SendWeeklyReportBatchesResult> {
	const readNow = input.now ?? (() => new Date());
	const readMono = input.monotonicNow ?? (() => Date.now());
	const startedAtMs = input.startedAtMs ?? readMono();
	const lastSentTracker = input.lastSentTracker ?? { atMs: null };
	const batches = input.allBatchesMeta.map((b) => ({ ...b }));
	let batchesSent = batches.filter((b) => b.status === "sent").length;
	let lastError: string | null = null;
	let budgetExhausted = false;
	let lastSentDate: Date | null = null;

	const hasBudget = (extraMs = 0): boolean => {
		if (input.budgetMs === undefined) return true;
		return readMono() - startedAtMs + extraMs < input.budgetMs;
	};

	for (const part of input.partsToSend) {
		const metaIndex = batches.findIndex((b) => b.partIndex === part.partIndex);
		if (metaIndex === -1) continue;
		const meta = batches[metaIndex];
		if (!meta || meta.status === "sent") continue;

		if (!hasBudget()) {
			budgetExhausted = true;
			lastError = "Hết ngân sách thời gian gửi báo cáo, vui lòng gửi lại";
			break;
		}

		if (lastSentTracker.atMs !== null && input.sendIntervalMs > 0) {
			const elapsedSinceLast = readMono() - lastSentTracker.atMs;
			const waitMs = input.sendIntervalMs - elapsedSinceLast;
			if (waitMs > 0) {
				if (!hasBudget(waitMs)) {
					budgetExhausted = true;
					lastError = "Hết ngân sách thời gian gửi báo cáo, vui lòng gửi lại";
					break;
				}
				await sleep(waitMs);
			}
		}

		const remainingMs =
			input.budgetMs !== undefined
				? Math.max(
						1_000,
						Math.floor(input.budgetMs - (readMono() - startedAtMs)),
					)
				: input.timeoutMs;
		const effectiveTimeoutMs = Math.min(input.timeoutMs, remainingMs);

		lastSentTracker.atMs = readMono();
		try {
			await input.mailer.send({
				to: input.recipientEmail,
				subject: part.subject,
				html: part.html,
				text: part.text,
				idempotencyKey: buildWeeklyReportResendIdempotencyKey(
					input.runId,
					input.retryEpoch,
					part.partIndex,
				),
				timeoutMs: effectiveTimeoutMs,
				...(input.replyToEmail ? { replyTo: input.replyToEmail } : {}),
				...(input.orgName ? { fromName: formatSenderName(input.orgName) } : {}),
			});
			const nowDate = readNow();
			lastSentDate = nowDate;
			meta.status = "sent";
			meta.sentAt = nowDate.toISOString();
			meta.lastError = null;
			batchesSent = batches.filter((b) => b.status === "sent").length;

			await input.db
				.update(weeklyStudentReportRun)
				.set({
					batchesJson: JSON.stringify(batches),
					batchesSent,
					updatedAt: nowDate,
				})
				.where(
					and(
						eq(weeklyStudentReportRun.id, input.runId),
						eq(weeklyStudentReportRun.orgId, input.orgId),
						eq(weeklyStudentReportRun.retryEpoch, input.retryEpoch),
					),
				);
		} catch (error) {
			const nowDate = readNow();
			const rawMessage = error instanceof Error ? error.message : String(error);
			const sanitized = sanitizeDeliveryError(rawMessage).rawError;
			meta.status = "failed";
			meta.lastError = sanitized;
			lastError = sanitized;

			await input.db
				.update(weeklyStudentReportRun)
				.set({
					batchesJson: JSON.stringify(batches),
					batchesSent,
					lastError: sanitized,
					updatedAt: nowDate,
				})
				.where(
					and(
						eq(weeklyStudentReportRun.id, input.runId),
						eq(weeklyStudentReportRun.orgId, input.orgId),
						eq(weeklyStudentReportRun.retryEpoch, input.retryEpoch),
					),
				);
		}
	}

	const batchCount = batches.length;
	const finishedAt = readNow();
	const finalStatus: "sent" | "partial_failed" | "failed" =
		batchesSent === batchCount && batchCount > 0
			? "sent"
			: batchesSent > 0
				? "partial_failed"
				: "failed";

	if (finalStatus === "sent") {
		lastError = null;
	}

	await input.db
		.update(weeklyStudentReportRun)
		.set({
			status: finalStatus,
			batchesJson: JSON.stringify(batches),
			batchesSent,
			lastError,
			sentAt: finalStatus === "sent" ? (lastSentDate ?? finishedAt) : null,
			finishedAt,
			updatedAt: finishedAt,
		})
		.where(
			and(
				eq(weeklyStudentReportRun.id, input.runId),
				eq(weeklyStudentReportRun.orgId, input.orgId),
				eq(weeklyStudentReportRun.retryEpoch, input.retryEpoch),
			),
		);

	return {
		status: finalStatus,
		batchesSent,
		batchCount,
		batches,
		lastError,
		sentAt: finalStatus === "sent" ? (lastSentDate ?? finishedAt) : null,
		finishedAt,
		budgetExhausted,
	};
}
