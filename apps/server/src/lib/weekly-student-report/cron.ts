import {
	isVietnamSaturday,
	isWithinSaturdayCronWindow,
	resolveVietnamWallClock,
	resolveWeeklyReportWindow,
	serializeWeeklyReportWindow,
	WEEKLY_REPORT_CRON_BUDGET_MS,
	WEEKLY_REPORT_CRON_TOLERANCE_MINUTES,
	WEEKLY_REPORT_SEND_INTERVAL_MS,
	type WeeklyReportBatchMeta,
} from "@teacher-os/api/weekly-student-report-contracts";
import { buildWeeklyStudentReportEmails } from "@teacher-os/api/weekly-student-report-email";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import {
	weeklyStudentReportConfig,
	weeklyStudentReportRun,
} from "@teacher-os/db/schema/weekly-student-report";
import { and, asc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { sanitizeDeliveryError } from "../notifications/deliver";
import { resolveOrgMailSender } from "../notifications/org-mail-sender";
import { aggregateWeeklyStudentReport } from "./aggregate";
import {
	recoverStuckWeeklyReportRuns,
	sendWeeklyReportBatches,
} from "./service";

const CRON_MAIL_TIMEOUT_MS = 10_000;

export interface WeeklyStudentReportCronDeps {
	db: Db;
	getMailer: () => Mailer | undefined;
	appOrigin?: string;
	now?: () => Date;
	monotonicNow?: () => number;
	sendIntervalMs?: number;
	budgetMs?: number;
}

export interface WeeklyStudentReportCronResult {
	checkedAtISO: string;
	isSaturday: boolean;
	stuckRecovered: number;
	orgsMatched: number;
	runsCreated: number;
	runsSent: number;
	runsPartialFailed: number;
	runsFailed: number;
	runsSkipped: number;
	budgetExhausted: boolean;
}

/**
 * Cron Thứ 7 giờ Việt Nam chạy trong trigger `*\/10 * * * *` (R-08):
 * - Cửa sổ chịu trễ 30 phút (`0 <= nowMinVN - schedMinVN < 30`).
 * - Idempotency nguyên tử `auto:<weekStartISO>`.
 * - Pacing 550ms xuyên suốt mọi lô & mọi org, ngân sách 25_000ms.
 * - Cô lập lỗi từng org; log redacted qua `sanitizeDeliveryError`.
 */
export async function runWeeklyStudentReportCron(
	deps: WeeklyStudentReportCronDeps,
): Promise<WeeklyStudentReportCronResult> {
	const readNow = deps.now ?? (() => new Date());
	const readMono = deps.monotonicNow ?? (() => Date.now());
	const now = readNow();
	const startedAtMs = readMono();
	const result: WeeklyStudentReportCronResult = {
		checkedAtISO: now.toISOString(),
		isSaturday: false,
		stuckRecovered: 0,
		orgsMatched: 0,
		runsCreated: 0,
		runsSent: 0,
		runsPartialFailed: 0,
		runsFailed: 0,
		runsSkipped: 0,
		budgetExhausted: false,
	};

	if (!isVietnamSaturday(now)) {
		return result;
	}
	result.isSaturday = true;

	result.stuckRecovered = await recoverStuckWeeklyReportRuns(deps.db, {
		now,
	});

	const clock = resolveVietnamWallClock(now);
	const startMin = Math.max(
		0,
		clock.minutesOfDay - (WEEKLY_REPORT_CRON_TOLERANCE_MINUTES - 1),
	);
	const startHour = Math.floor(startMin / 60);
	const startMinute = startMin % 60;
	const endHour = clock.hour;
	const endMinute = clock.minute;
	const hourList = startHour === endHour ? [startHour] : [startHour, endHour];

	const scheduleCond =
		startHour === endHour
			? and(
					eq(weeklyStudentReportConfig.sendHourVn, startHour),
					gte(weeklyStudentReportConfig.sendMinuteVn, startMinute),
					lte(weeklyStudentReportConfig.sendMinuteVn, endMinute),
				)
			: or(
					and(
						eq(weeklyStudentReportConfig.sendHourVn, startHour),
						gte(weeklyStudentReportConfig.sendMinuteVn, startMinute),
					),
					and(
						eq(weeklyStudentReportConfig.sendHourVn, endHour),
						lte(weeklyStudentReportConfig.sendMinuteVn, endMinute),
					),
				);

	const candidates = await deps.db
		.select({
			orgId: weeklyStudentReportConfig.orgId,
			recipientEmail: weeklyStudentReportConfig.recipientEmail,
			sendHourVn: weeklyStudentReportConfig.sendHourVn,
			sendMinuteVn: weeklyStudentReportConfig.sendMinuteVn,
		})
		.from(weeklyStudentReportConfig)
		.where(
			and(
				eq(weeklyStudentReportConfig.enabled, true),
				inArray(weeklyStudentReportConfig.sendHourVn, hourList),
				scheduleCond,
			),
		)
		.orderBy(asc(weeklyStudentReportConfig.orgId));

	const dueConfigs = candidates.filter((c) =>
		isWithinSaturdayCronWindow(now, c.sendHourVn, c.sendMinuteVn),
	);
	result.orgsMatched = dueConfigs.length;
	if (dueConfigs.length === 0) {
		return result;
	}

	const windowRes = resolveWeeklyReportWindow({
		now,
		triggerSource: "cron",
	});
	if (!windowRes.ok) {
		return result;
	}
	const reportWindow = windowRes.window;
	const sendIntervalMs = Math.max(
		0,
		deps.sendIntervalMs ?? WEEKLY_REPORT_SEND_INTERVAL_MS,
	);
	const budgetMs = Math.max(0, deps.budgetMs ?? WEEKLY_REPORT_CRON_BUDGET_MS);
	const lastSentTracker: { atMs: number | null } = { atMs: null };
	let cachedMailer: Mailer | undefined;
	let mailerResolved = false;

	const getMailerLazy = (): Mailer | undefined => {
		if (!mailerResolved) {
			mailerResolved = true;
			cachedMailer = deps.getMailer();
		}
		return cachedMailer;
	};

	let firstError: unknown;

	for (const config of dueConfigs) {
		if (readMono() - startedAtMs >= budgetMs) {
			result.budgetExhausted = true;
			break;
		}

		let claimedRunId: string | null = null;
		try {
			const runId = crypto.randomUUID();
			const idempotencyKey = `auto:${reportWindow.weekStartISO}`;
			const claimedAt = readNow();
			const inserted = await deps.db
				.insert(weeklyStudentReportRun)
				.values({
					id: runId,
					orgId: config.orgId,
					triggerSource: "cron",
					idempotencyKey,
					weekStartIso: reportWindow.weekStartISO,
					weekEndIso: reportWindow.weekEndISO,
					periodStartAt: reportWindow.periodStartAt,
					periodEndAt: reportWindow.periodEndAt,
					recipientEmail: config.recipientEmail?.trim().toLowerCase() ?? "",
					deliveryMode: "digest",
					status: "running",
					startedAt: claimedAt,
					createdAt: claimedAt,
					updatedAt: claimedAt,
				})
				.onConflictDoNothing({
					target: [
						weeklyStudentReportRun.orgId,
						weeklyStudentReportRun.idempotencyKey,
					],
				})
				.returning({ id: weeklyStudentReportRun.id });

			if (inserted.length === 0) {
				continue;
			}
			claimedRunId = runId;
			result.runsCreated += 1;

			const orgSender = await resolveOrgMailSender(deps.db, config.orgId);
			const customEmail = config.recipientEmail?.trim().toLowerCase() ?? "";
			const fallbackEmail = orgSender.replyToEmail?.trim().toLowerCase() ?? "";
			const recipientEmail = customEmail || fallbackEmail;

			if (!recipientEmail) {
				const finishAt = readNow();
				await deps.db
					.update(weeklyStudentReportRun)
					.set({
						status: "skipped",
						recipientEmail: "",
						lastError: "Thiếu email nhận báo cáo",
						finishedAt: finishAt,
						updatedAt: finishAt,
					})
					.where(eq(weeklyStudentReportRun.id, runId));
				result.runsSkipped += 1;
				continue;
			}

			const agg = await aggregateWeeklyStudentReport(
				deps.db,
				config.orgId,
				reportWindow,
			);
			if (agg.summary.totalStudents === 0) {
				const finishAt = readNow();
				await deps.db
					.update(weeklyStudentReportRun)
					.set({
						status: "skipped",
						recipientEmail,
						studentCount: 0,
						attentionCount: 0,
						summaryJson: JSON.stringify(agg.summary),
						lastError: "Không có học viên đang học trong tuần",
						finishedAt: finishAt,
						updatedAt: finishAt,
					})
					.where(eq(weeklyStudentReportRun.id, runId));
				result.runsSkipped += 1;
				continue;
			}

			const emailParts = buildWeeklyStudentReportEmails({
				orgName: orgSender.senderName,
				recipientEmail,
				appOrigin: deps.appOrigin,
				window: serializeWeeklyReportWindow(reportWindow),
				summary: agg.summary,
				students: agg.students,
				truncated: agg.truncated,
				excludedCorruptAttempts: agg.excludedCorruptAttempts,
			});

			const batchesMeta: WeeklyReportBatchMeta[] = emailParts.map((part) => ({
				partIndex: part.partIndex,
				partTotal: part.partTotal,
				studentIds: part.studentIds,
				studentCount: part.studentIds.length,
				htmlBytes: part.htmlBytes,
				status: "pending",
				sentAt: null,
				lastError: null,
			}));

			const preparedAt = readNow();
			await deps.db
				.update(weeklyStudentReportRun)
				.set({
					recipientEmail,
					studentCount: agg.summary.totalStudents,
					attentionCount: agg.summary.attentionCount,
					batchCount: batchesMeta.length,
					batchesSent: 0,
					batchesJson: JSON.stringify(batchesMeta),
					summaryJson: JSON.stringify(agg.summary),
					updatedAt: preparedAt,
				})
				.where(eq(weeklyStudentReportRun.id, runId));

			const mailer = getMailerLazy();
			if (!mailer) {
				const finishAt = readNow();
				await deps.db
					.update(weeklyStudentReportRun)
					.set({
						status: "failed",
						lastError: "Hệ thống gửi email chưa sẵn sàng",
						finishedAt: finishAt,
						updatedAt: finishAt,
					})
					.where(eq(weeklyStudentReportRun.id, runId));
				result.runsFailed += 1;
				continue;
			}

			const delivery = await sendWeeklyReportBatches({
				db: deps.db,
				runId,
				orgId: config.orgId,
				retryEpoch: 0,
				recipientEmail,
				orgName: orgSender.senderName,
				replyToEmail: orgSender.replyToEmail,
				mailer,
				allBatchesMeta: batchesMeta,
				partsToSend: emailParts,
				sendIntervalMs,
				timeoutMs: CRON_MAIL_TIMEOUT_MS,
				budgetMs,
				startedAtMs,
				lastSentTracker,
				now: readNow,
				monotonicNow: readMono,
			});

			if (delivery.status === "sent") result.runsSent += 1;
			else if (delivery.status === "partial_failed")
				result.runsPartialFailed += 1;
			else result.runsFailed += 1;

			if (delivery.budgetExhausted) {
				result.budgetExhausted = true;
				break;
			}
		} catch (error) {
			firstError ??= error;
			const message = error instanceof Error ? error.message : String(error);
			const sanitized = sanitizeDeliveryError(message).rawError;
			console.error(
				"[weekly-report-cron] org=%s failed:",
				config.orgId,
				sanitized,
			);
			if (claimedRunId) {
				try {
					const failedAt = readNow();
					await deps.db
						.update(weeklyStudentReportRun)
						.set({
							status: sql`CASE WHEN ${weeklyStudentReportRun.batchesSent} > 0 THEN 'partial_failed' ELSE 'failed' END`,
							lastError: sanitized,
							finishedAt: failedAt,
							updatedAt: failedAt,
						})
						.where(
							and(
								eq(weeklyStudentReportRun.id, claimedRunId),
								eq(weeklyStudentReportRun.status, "running"),
							),
						);
				} catch {
					// Best-effort cleanup; stuck recovery will catch it after 15m if DB is unavailable.
				}
			}
		}
	}

	if (firstError !== undefined) {
		throw firstError;
	}
	return result;
}
