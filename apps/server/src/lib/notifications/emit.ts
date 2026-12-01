import type { Mailer } from "@teacher-os/auth/mail/mailer";
import type { Db } from "../../app";
import { deliverNotifications, sanitizeDeliveryError } from "./deliver";
import { type EnqueueResult, enqueueNotifications } from "./enqueue";
import type { NotificationEvent } from "./templates";

/** Khoảng giãn mặc định giữa 2 email gửi nền trên Worker để tôn trọng giới hạn 2 req/s của Resend. */
export const DEFAULT_EMIT_SEND_INTERVAL_MS = 550;

/**
 * Chuẩn hoá khoảng giãn (ms) giữa hai email liên tiếp:
 * - Nếu `sendIntervalMs` được truyền là số hữu hạn → kẹp `>= 0` (cho phép test/E2E truyền `0`).
 * - Nếu bỏ trống hoặc không hữu hạn (`NaN`, `±Infinity`) → mặc định `550ms` khi có `runInBackground`, `0ms` khi await đồng bộ.
 */
export function resolveNotificationSendIntervalMs(
	deps: Pick<NotificationDeps, "sendIntervalMs" | "runInBackground">,
): number {
	if (
		typeof deps.sendIntervalMs === "number" &&
		Number.isFinite(deps.sendIntervalMs)
	) {
		return Math.max(0, deps.sendIntervalMs);
	}
	return deps.runInBackground ? DEFAULT_EMIT_SEND_INTERVAL_MS : 0;
}

/** Deps tối thiểu để phát thông báo — route không cần biết chi tiết (D4/D6). */
export interface NotificationDeps {
	db: Db;
	mailer?: Mailer;
	/** Production truyền `waitUntil`; vắng mặt (test node) → await trực tiếp (fail-open). */
	runInBackground?(promise: Promise<unknown>): void;
	/**
	 * Origin cổng học viên cho link tuyệt đối trong thư (#454). Vắng mặt →
	 * link tương đối (test node). `env.STUDENT_ORIGINS` là chuỗi thô nên do
	 * caller parse (`parseCORSOrigins(...)[0]`), deliver không tự đọc env.
	 */
	studentOrigin?: string;
	/** TOS-22 (#463) D6: khoảng chờ giữa các lượt thử gửi lại (chỉ test/E2E truyền [0, 0]). */
	retryDelaysMs?: number[];
	/** Khoảng giãn (ms) giữa hai email liên tiếp trong cùng lô; mặc định 550ms khi chạy nền (`runInBackground`), 0ms khi await đồng bộ. */
	sendIntervalMs?: number;
}

/**
 * Đọc an toàn `deps.mailer` — trong `index.ts`, `mailer` là getter có thể throw
 * khi `MAILER_IMPL=resend` nhưng thiếu `RESEND_API_KEY` (#570).
 */
export function resolveMailer(deps: { mailer?: Mailer }): Mailer | undefined {
	try {
		return deps.mailer;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(
			"[notifications] mailer unavailable:",
			sanitizeDeliveryError(message).rawError,
		);
		return undefined;
	}
}

/**
 * Chọn đúng các dep thông báo từ AppDeps/route-deps (#454, #463): dùng ở mọi
 * callsite `emitNotifications` để `studentOrigin` và `retryDelaysMs` không bị
 * bỏ sót khi route tự dựng object deps.
 */
export function notificationDepsFrom(deps: {
	getDb(): Db;
	mailer?: Mailer;
	runInBackground?(promise: Promise<unknown>): void;
	studentOrigin?: string;
	notificationRetryDelaysMs?: number[];
	notificationSendIntervalMs?: number;
}): NotificationDeps {
	return {
		db: deps.getDb(),
		mailer: resolveMailer(deps),
		runInBackground: deps.runInBackground,
		studentOrigin: deps.studentOrigin,
		retryDelaysMs: deps.notificationRetryDelaysMs,
		sendIntervalMs: deps.notificationSendIntervalMs,
	};
}

/**
 * Phát sự kiện sau khi nghiệp vụ chính thành công: enqueue trong try/catch
 * (lỗi thông báo KHÔNG làm hỏng thao tác gốc), deliver qua runInBackground
 * khi có, không thì await (D4).
 */
export async function emitNotifications(
	deps: NotificationDeps,
	orgId: string,
	events: NotificationEvent[],
): Promise<EnqueueResult> {
	if (events.length === 0) return { createdIds: [], queuedEmailIds: [] };
	let enqueued: EnqueueResult = { createdIds: [], queuedEmailIds: [] };
	try {
		enqueued = await enqueueNotifications(deps.db, orgId, events);
		if (enqueued.queuedEmailIds.length === 0) return enqueued;
		const sendIntervalMs = resolveNotificationSendIntervalMs(deps);
		const deliverOptions: {
			retryDelaysMs?: number[];
			sendIntervalMs?: number;
			expectedEpochById: Map<string, number>;
		} = {
			expectedEpochById: new Map(enqueued.queuedEmailIds.map((id) => [id, 0])),
		};
		if (deps.retryDelaysMs) deliverOptions.retryDelaysMs = deps.retryDelaysMs;
		if (sendIntervalMs > 0) deliverOptions.sendIntervalMs = sendIntervalMs;
		const delivery = deliverNotifications(
			deps.db,
			deps.mailer,
			enqueued.queuedEmailIds,
			deps.studentOrigin,
			deliverOptions,
		);
		if (deps.runInBackground) {
			deps.runInBackground(
				delivery.catch((error) => {
					const message =
						error instanceof Error ? error.message : String(error);
					console.error(
						"[notifications] background deliver failed (business op unaffected):",
						sanitizeDeliveryError(message).rawError,
					);
				}),
			);
		} else {
			await delivery;
		}
		return enqueued;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(
			"[notifications] emit failed (business op unaffected):",
			sanitizeDeliveryError(message).rawError,
		);
		return enqueued;
	}
}
