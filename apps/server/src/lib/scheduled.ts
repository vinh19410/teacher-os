import { isVietnamSaturday } from "@teacher-os/api/weekly-student-report-contracts";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import type { Db } from "../app";
import { runExamReleaseCron } from "./assignments/exam-release";
import {
	DAILY_DEADLINE_REMINDER_CRON,
	runDailyDeadlineReminderCron,
	ZOOM_RECORDING_SYNC_CRON,
} from "./notifications/daily-deadline-reminder";
import { sanitizeDeliveryError } from "./notifications/deliver";
import { resolveMailer } from "./notifications/emit";
import { runStuckNotificationRecoveryCron } from "./notifications/recover-stuck-queued";
import { runSessionLinkReminderCron } from "./notifications/session-link-reminder";
import type { RecordingStore } from "./recording-store";
import { runWeeklyStudentReportCron } from "./weekly-student-report/cron";
import { runRecordingSyncCron } from "./zoom/session-zoom-service";
import type { ZoomConfig } from "./zoom/zoom-client";

export interface ScheduledControllerLike {
	cron: string;
	scheduledTime?: number;
}

export interface ScheduledDispatchDeps {
	db: Db;
	zoom: ZoomConfig;
	zoomCredentialsSecret?: string;
	getRecordingStore?: () => RecordingStore | undefined;
	getMailer: () => Mailer | undefined;
	studentOrigin?: string;
	appOrigin?: string;
	now?: () => Date;
	retryDelaysMs?: number[];
	sendIntervalMs?: number;
	runExamRelease?: typeof runExamReleaseCron;
	runZoomSync?: typeof runRecordingSyncCron;
	runDailyReminder?: typeof runDailyDeadlineReminderCron;
	runSessionLinkReminder?: typeof runSessionLinkReminderCron;
	runWeeklyStudentReport?: typeof runWeeklyStudentReportCron;
	runStuckNotificationRecovery?: typeof runStuckNotificationRecoveryCron;
}

/**
 * Cửa sổ 23:00–23:09 UTC = 06:00–06:09 sáng giờ Việt Nam (UTC+7): đúng tick
 * đầu tiên trong giờ 06:00 VN của lịch 10 phút (`*\/10 * * * *`). Bản ghi thông báo có
 * idempotencyKey theo ngày nên retry trong cùng cửa sổ cũng không gửi trùng.
 */
export function isDailyDeadlineReminderWindow(date: Date): boolean {
	return date.getUTCHours() === 23 && date.getUTCMinutes() < 10;
}

async function executeDailyReminder(
	controller: ScheduledControllerLike,
	deps: ScheduledDispatchDeps,
): Promise<void> {
	const runDailyReminder =
		deps.runDailyReminder ?? runDailyDeadlineReminderCron;
	const mailer = resolveMailer({
		get mailer() {
			return deps.getMailer();
		},
	});
	const now =
		deps.now ?? (() => new Date(controller.scheduledTime ?? Date.now()));
	await runDailyReminder({
		db: deps.db,
		mailer,
		studentOrigin: deps.studentOrigin,
		now,
		retryDelaysMs: deps.retryDelaysMs,
		sendIntervalMs: deps.sendIntervalMs,
	});
}

async function executeExamRelease(
	controller: ScheduledControllerLike,
	deps: ScheduledDispatchDeps,
): Promise<void> {
	const runExamRelease = deps.runExamRelease ?? runExamReleaseCron;
	await runExamRelease({
		db: deps.db,
		getMailer: () =>
			resolveMailer({
				get mailer() {
					return deps.getMailer();
				},
			}),
		studentOrigin: deps.studentOrigin,
		now: deps.now ?? (() => new Date(controller.scheduledTime ?? Date.now())),
		retryDelaysMs: deps.retryDelaysMs,
		sendIntervalMs: deps.sendIntervalMs,
	});
}

async function executeSessionLinkReminder(
	controller: ScheduledControllerLike,
	deps: ScheduledDispatchDeps,
): Promise<void> {
	const runSessionLinkReminder =
		deps.runSessionLinkReminder ?? runSessionLinkReminderCron;
	const now =
		deps.now ?? (() => new Date(controller.scheduledTime ?? Date.now()));
	await runSessionLinkReminder({
		db: deps.db,
		getMailer: () =>
			resolveMailer({
				get mailer() {
					return deps.getMailer();
				},
			}),
		studentOrigin: deps.studentOrigin,
		now,
		retryDelaysMs: deps.retryDelaysMs,
		sendIntervalMs: deps.sendIntervalMs,
	});
}

async function executeWeeklyStudentReport(
	controller: ScheduledControllerLike,
	deps: ScheduledDispatchDeps,
): Promise<void> {
	const runWeeklyStudentReport =
		deps.runWeeklyStudentReport ?? runWeeklyStudentReportCron;
	const now =
		deps.now ?? (() => new Date(controller.scheduledTime ?? Date.now()));
	await runWeeklyStudentReport({
		db: deps.db,
		getMailer: () =>
			resolveMailer({
				get mailer() {
					return deps.getMailer();
				},
			}),
		appOrigin: deps.appOrigin,
		now,
		sendIntervalMs: deps.sendIntervalMs,
	});
}

async function executeStuckNotificationRecovery(
	controller: ScheduledControllerLike,
	deps: ScheduledDispatchDeps,
): Promise<void> {
	const runStuckNotificationRecovery =
		deps.runStuckNotificationRecovery ?? runStuckNotificationRecoveryCron;
	const now =
		deps.now ?? (() => new Date(controller.scheduledTime ?? Date.now()));
	await runStuckNotificationRecovery({
		db: deps.db,
		getMailer: () =>
			resolveMailer({
				get mailer() {
					return deps.getMailer();
				},
			}),
		studentOrigin: deps.studentOrigin,
		now,
		retryDelaysMs: deps.retryDelaysMs,
		sendIntervalMs: deps.sendIntervalMs,
	});
}

/**
 * Điều phối Cloudflare Cron Triggers theo `controller.cron`:
 * - `"*\/10 * * * *"` (trigger duy nhất trên Worker để giữ dưới giới hạn 5 cron của
 *   Cloudflare Workers Free):
 *   0. Luôn mở bài của buổi thi đã tới giờ và báo học viên (`runExamReleaseCron`) trước hết.
 *   1. Khi thời điểm thuộc cửa sổ 23:00–23:09 UTC (06:00 VN), chạy nhắc hạn bài tập hằng ngày.
 *   2. Luôn chạy nhắc link buổi học Online trước 2 tiếng (`runSessionLinkReminderCron`).
 *   3. Luôn chạy dọn/phục hồi bản ghi `notification_record` kẹt ở trạng thái `queued`
 *      (`runStuckNotificationRecoveryCron`) trước bước đồng bộ video.
 *   4. Luôn chạy đồng bộ cloud recording Zoom (`runRecordingSyncCron`) sau cùng để
 *      việc tải video nặng không làm gián đoạn các email đúng giờ (cô lập lỗi giữa các tác vụ).
 * - `"0 23 * * *"` → giữ nhánh tương thích cho gọi thủ công/test.
 * - Biểu thức lạ → ghi cảnh báo, không ném lỗi và không chạy nhầm job nào.
 */
export async function dispatchScheduledCron(
	controller: ScheduledControllerLike,
	deps: ScheduledDispatchDeps,
): Promise<void> {
	if (controller.cron === DAILY_DEADLINE_REMINDER_CRON) {
		await executeDailyReminder(controller, deps);
		return;
	}

	if (controller.cron === ZOOM_RECORDING_SYNC_CRON) {
		const now =
			deps.now ?? (() => new Date(controller.scheduledTime ?? Date.now()));
		const runZoomSync = deps.runZoomSync ?? runRecordingSyncCron;
		const recordingStore = deps.getRecordingStore?.();
		// Các tác vụ email chạy TRƯỚC: việc tải video recording có thể khiến
		// runtime huỷ cả lượt chạy (không bắt được bằng try/catch).
		let firstError: unknown;
		try {
			await executeExamRelease(controller, deps);
		} catch (error) {
			firstError ??= error;
			const message = error instanceof Error ? error.message : String(error);
			console.error(
				"[cron] exam release failed:",
				sanitizeDeliveryError(message).rawError,
			);
		}
		if (isDailyDeadlineReminderWindow(now())) {
			try {
				await executeDailyReminder(controller, deps);
			} catch (error) {
				firstError ??= error;
				console.error("[cron] daily deadline reminder failed:", error);
			}
		}

		try {
			await executeSessionLinkReminder(controller, deps);
		} catch (error) {
			firstError ??= error;
			console.error("[cron] session link reminder failed:", error);
		}

		if (isVietnamSaturday(now())) {
			try {
				await executeWeeklyStudentReport(controller, deps);
			} catch (error) {
				firstError ??= error;
				const message = error instanceof Error ? error.message : String(error);
				console.error(
					"[cron] weekly student report failed:",
					sanitizeDeliveryError(message).rawError,
				);
			}
		}

		try {
			await executeStuckNotificationRecovery(controller, deps);
		} catch (error) {
			firstError ??= error;
			const message = error instanceof Error ? error.message : String(error);
			console.error(
				"[cron] stuck notification recovery failed:",
				sanitizeDeliveryError(message).rawError,
			);
		}

		try {
			await runZoomSync({
				db: deps.db,
				zoom: deps.zoom,
				...(deps.zoomCredentialsSecret
					? { zoomCredentialsSecret: deps.zoomCredentialsSecret }
					: {}),
				...(recordingStore ? { recordingStore } : {}),
				...(deps.now ? { now: deps.now } : {}),
			});
		} catch (error) {
			firstError ??= error;
			console.error("[cron] Zoom recording sync failed:", error);
		}

		if (firstError !== undefined) {
			throw firstError;
		}
		return;
	}

	console.warn(
		"[cron] unrecognized schedule expression: %s — skipping",
		controller.cron,
	);
}
