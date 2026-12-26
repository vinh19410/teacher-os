import {
	MAX_EMAIL_ATTEMPTS,
	NOTIFICATION_ERROR_CODES,
} from "@teacher-os/api/contracts";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import { notificationRecord } from "@teacher-os/db/schema/notification-record";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { BRAND_NAME, formatSenderName } from "../brand";

/** last_error cắt 500 ký tự; message lỗi Resend không chứa API key (chỉ header Bearer). */
const LAST_ERROR_MAX = 500;
const DEFAULT_RETRY_DELAYS_MS = [2000, 5000] as const;
/** Giới hạn tham số bind của Cloudflare D1 cho SELECT `IN (...)` (50 + 2 điều kiện = 52 ≤ 100). */
const SELECT_CHUNK = 50;
/** Giới hạn độ dài header `Idempotency-Key` trong `packages/auth/src/mail/mailer.ts` (nhỏ hơn trần 256 của Resend). */
const RESEND_IDEMPOTENCY_KEY_MAX_LEN = 255;

function hashRecordIdHex16(value: string): string {
	let h1 = 0x811c9dc5;
	let h2 = 0x01000193;
	for (let i = 0; i < value.length; i += 1) {
		const code = value.charCodeAt(i);
		h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
		h2 = Math.imul(h2 ^ ((code << 5) | (code >>> 11)), 0x85ebca6b) >>> 0;
	}
	return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

/**
 * Tạo khóa `Idempotency-Key` gửi lên Resend cho 1 lượt gửi thông báo (#904).
 * - Epoch 0 (lượt đầu + auto-retry cùng đợt): giữ nguyên `recordId` để tương thích rolling deploy và đường gửi đồng bộ.
 * - Epoch >= 1 (mỗi lần gửi lại thủ công): `${recordId}:resend:${epoch}` (bảo toàn hậu tố trong giới hạn 255 ký tự) để tránh cache 24h (`409`) của Resend khi đổi email.
 */
export function buildDeliveryIdempotencyKey(
	recordId: string,
	resendEpoch: number,
): string {
	const epoch =
		Number.isSafeInteger(resendEpoch) && resendEpoch > 0 ? resendEpoch : 0;
	if (epoch === 0) return recordId;

	const suffix = `:resend:${epoch}`;
	if (recordId.length + suffix.length <= RESEND_IDEMPOTENCY_KEY_MAX_LEN) {
		return `${recordId}${suffix}`;
	}
	const hash = hashRecordIdHex16(recordId);
	const maxPrefixLen = Math.max(
		0,
		RESEND_IDEMPOTENCY_KEY_MAX_LEN - hash.length - suffix.length - 1,
	);
	const prefix = recordId.slice(0, maxPrefixLen);
	return (prefix ? `${prefix}:${hash}${suffix}` : `${hash}${suffix}`).slice(
		0,
		RESEND_IDEMPOTENCY_KEY_MAX_LEN,
	);
}

function retryIncrement() {
	// SQL increment để chạy song song không ghi đè retry_count của nhau.
	return sql`${notificationRecord.retryCount} + 1`;
}

function sleep(ms: number): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	const { promise, resolve } = Promise.withResolvers<void>();
	setTimeout(resolve, ms);
	return promise;
}

/**
 * Che Bearer token / Resend API key nếu upstream vô tình phản chiếu trong
 * error message, che phần tham số `\nparams: ...` của `DrizzleQueryError`
 * (`Failed query: ...`), bỏ tiền tố E-selfomy-alignment-010 trùng lặp, và
 * cắt ≤ 500 ký tự cho cả bản thô (lượt 1–2) lẫn bản có tiền tố mã lỗi (lượt 3 -> failed).
 */
export function sanitizeDeliveryError(raw: string): {
	rawError: string;
	failedError: string;
} {
	const prefix = `${NOTIFICATION_ERROR_CODES.DELIVERY_FAILED}:`;
	let withoutPrefix = raw.trim();
	while (withoutPrefix.startsWith(prefix)) {
		withoutPrefix = withoutPrefix.slice(prefix.length).trim();
	}
	const withoutQueryParams = /(?:^|:\s*)Failed query:/im.test(withoutPrefix)
		? withoutPrefix.replace(/\r?\nparams:[\s\S]*$/i, "\nparams: [REDACTED]")
		: withoutPrefix;
	const redacted = withoutQueryParams
		.replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
		.replace(/\bre_[A-Za-z0-9_]+\b/g, "[REDACTED]")
		.trim();
	const cleaned = redacted || "Unknown delivery error";
	return {
		rawError: cleaned.slice(0, LAST_ERROR_MAX),
		failedError:
			`${NOTIFICATION_ERROR_CODES.DELIVERY_FAILED}: ${cleaned}`.slice(
				0,
				LAST_ERROR_MAX,
			),
	};
}

interface QueuedRow {
	id: string;
	title: string;
	body: string;
	htmlBody: string | null;
	textBody: string | null;
	linkPath: string;
	recipientEmail: string | null;
	senderName: string;
	replyToEmail: string | null;
	channels: string;
	readAt: Date | null;
	retryCount: number;
	resendEpoch: number;
}
/** Origin cổng học viên dùng cho link tuyệt đối trong thư — inject từ AppDeps
 * (env STUDENT_ORIGINS là chuỗi thô, parse ở index.ts; test node truyền thủ công). */

export function renderText(body: string, linkUrl: string): string {
	return linkUrl ? `${body}\n\n${linkUrl}` : body;
}

/** Escape entities cho plain-text body và thuộc tính HTML khi nhúng vào email (CR M2, #570). */
export function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

export function isSafeLinkUrl(linkUrl: string): boolean {
	return (
		linkUrl.startsWith("https://") ||
		linkUrl.startsWith("http://") ||
		(linkUrl.startsWith("/") && !linkUrl.startsWith("//"))
	);
}

export function renderHtml(
	body: string,
	linkUrl: string,
	ctaLabel = "Mở xem",
): string {
	const safeUrl = linkUrl && isSafeLinkUrl(linkUrl) ? escapeHtml(linkUrl) : "";
	const linkHtml = safeUrl
		? `<p style="margin:24px 0"><a href="${safeUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;padding:10px 20px;border-radius:8px;text-decoration:none">${escapeHtml(ctaLabel)}</a></p>`
		: "";
	return [
		'<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"></head><body style="margin:0;font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#f8fafc">',
		'<div style="max-width:560px;margin:0 auto;padding:24px;background:#ffffff;border-radius:12px">',
		`<p style="font-size:15px;line-height:1.6;color:#0f172a">${escapeHtml(body)}</p>`,
		linkHtml,
		`<p style="font-size:12px;color:#64748b;margin-top:24px">Email tự động từ ${BRAND_NAME}.</p>`,
		"</div></body></html>",
	].join("");
}

/**
 * Gửi email cho các bản ghi `queued` có kênh email với tối đa 3 lượt thử.
 * - OK → sent (hoặc read nếu read_at đã có — read_at là nguồn chân lý), xóa last_error = null.
 * - Lỗi mailer lượt 1–2 → giữ queued, retry_count+1, last_error.
 * - Lỗi mailer chạm lượt 3 (retry_count + 1 >= 3) → status = 'failed',
 *   last_error = "E-selfomy-alignment-010: <nguyên nhân>" (nguyên tử trong SQL).
 * - Update có điều kiện status='queued' và mỗi lượt đều re-select từ DB để chạy
 *   song song không gửi trùng hoặc ghi đè. Vắng mailer → giữ queued + log cảnh báo.
 */
export async function deliverNotifications(
	db: Db,
	mailer: Mailer | undefined,
	ids: string[],
	studentOrigin = "",
	options?: {
		retryDelaysMs?: number[];
		sendIntervalMs?: number;
		expectedEpochById?: ReadonlyMap<string, number>;
		maxPasses?: number;
		budgetMs?: number;
		monotonicNow?: () => number;
		now?: () => Date;
	},
): Promise<void> {
	if (ids.length === 0) return;
	if (!mailer) {
		console.warn(
			"[notifications] no mailer configured — %d record(s) stay queued",
			ids.length,
		);
		return;
	}

	const delays = options?.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
	const sendIntervalMs = Math.max(0, options?.sendIntervalMs ?? 0);
	const maxPasses =
		typeof options?.maxPasses === "number" && Number.isFinite(options.maxPasses)
			? Math.min(Math.max(1, Math.trunc(options.maxPasses)), MAX_EMAIL_ATTEMPTS)
			: MAX_EMAIL_ATTEMPTS;
	const budgetMs =
		typeof options?.budgetMs === "number" && Number.isFinite(options.budgetMs)
			? Math.max(0, options.budgetMs)
			: undefined;
	const readMonotonic = options?.monotonicNow ?? (() => Date.now());
	const startedAt = readMonotonic();
	const remainingBudgetMs = (extraMs = 0): number => {
		if (budgetMs === undefined) return Number.POSITIVE_INFINITY;
		return budgetMs - (readMonotonic() - startedAt) - extraMs;
	};
	const hasBudgetRemaining = (extraMs = 0): boolean =>
		remainingBudgetMs(extraMs) > 0;

	const normalizedOrigin = studentOrigin.trim().replace(/\/+$/, "");
	let pendingIds = [...new Set(ids)];
	const pinnedEpochById = new Map<string, number>(options?.expectedEpochById);

	for (let pass = 0; pass < maxPasses && pendingIds.length > 0; pass++) {
		if (!hasBudgetRemaining()) break;
		if (pass > 0) {
			const delayMs = delays[pass - 1] ?? 0;
			if (!hasBudgetRemaining(delayMs)) break;
			await sleep(delayMs);
			if (!hasBudgetRemaining()) break;
		}

		const rows: QueuedRow[] = [];
		for (let i = 0; i < pendingIds.length; i += SELECT_CHUNK) {
			const chunk = pendingIds.slice(i, i + SELECT_CHUNK);
			const batch = (await db
				.select({
					id: notificationRecord.id,
					title: notificationRecord.title,
					body: notificationRecord.body,
					htmlBody: notificationRecord.htmlBody,
					textBody: notificationRecord.textBody,
					linkPath: notificationRecord.linkPath,
					recipientEmail: notificationRecord.recipientEmail,
					senderName: notificationRecord.senderName,
					replyToEmail: notificationRecord.replyToEmail,
					channels: notificationRecord.channels,
					readAt: notificationRecord.readAt,
					retryCount: notificationRecord.retryCount,
					resendEpoch: notificationRecord.resendEpoch,
				})
				.from(notificationRecord)
				.where(
					and(
						inArray(notificationRecord.id, chunk),
						eq(notificationRecord.status, "queued"),
						lt(notificationRecord.retryCount, MAX_EMAIL_ATTEMPTS),
					),
				)) as QueuedRow[];
			rows.push(...batch);
		}

		const orderById = new Map(pendingIds.map((id, idx) => [id, idx]));
		rows.sort(
			(a, b) =>
				(orderById.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
				(orderById.get(b.id) ?? Number.MAX_SAFE_INTEGER),
		);

		const nextPendingIds: string[] = [];
		let attemptedInPass = 0;
		let budgetExhausted = false;

		for (const row of rows) {
			if (!row.channels.includes("email")) continue;
			const trimmedRecipientEmail = row.recipientEmail?.trim() ?? "";
			if (!trimmedRecipientEmail) continue;

			const pinnedEpoch = pinnedEpochById.get(row.id);
			if (pinnedEpoch === undefined) {
				pinnedEpochById.set(row.id, row.resendEpoch);
			} else if (pinnedEpoch !== row.resendEpoch) {
				continue;
			}

			if (!hasBudgetRemaining()) {
				budgetExhausted = true;
				break;
			}

			if (attemptedInPass > 0 && sendIntervalMs > 0) {
				if (!hasBudgetRemaining(sendIntervalMs)) {
					budgetExhausted = true;
					break;
				}
				await sleep(sendIntervalMs);
				if (!hasBudgetRemaining()) {
					budgetExhausted = true;
					break;
				}
				const [fresh] = await db
					.select({
						status: notificationRecord.status,
						resendEpoch: notificationRecord.resendEpoch,
					})
					.from(notificationRecord)
					.where(eq(notificationRecord.id, row.id))
					.limit(1);
				if (
					fresh?.status !== "queued" ||
					fresh.resendEpoch !== row.resendEpoch
				) {
					continue;
				}
			}

			if (!hasBudgetRemaining()) {
				budgetExhausted = true;
				break;
			}
			const mailTimeoutMs =
				budgetMs !== undefined
					? Math.min(10_000, Math.max(1_000, Math.floor(remainingBudgetMs())))
					: undefined;
			attemptedInPass += 1;

			const linkUrl = row.linkPath
				? `${normalizedOrigin}${row.linkPath}`
				: normalizedOrigin;
			try {
				await mailer.send({
					to: trimmedRecipientEmail,
					subject: row.title,
					html: row.htmlBody || renderHtml(row.body, linkUrl),
					text: row.textBody || renderText(row.body, linkUrl),
					idempotencyKey: buildDeliveryIdempotencyKey(row.id, row.resendEpoch),
					...(mailTimeoutMs !== undefined ? { timeoutMs: mailTimeoutMs } : {}),
					...(row.replyToEmail ? { replyTo: row.replyToEmail } : {}),
					...(row.senderName
						? { fromName: formatSenderName(row.senderName) }
						: {}),
				});
				await db
					.update(notificationRecord)
					.set({
						// read_at là nguồn chân lý: nếu học viên đọc trong lúc
						// thư còn gửi dở, status phải là read chứ không sent.
						status: sql`CASE WHEN ${notificationRecord.readAt} IS NULL THEN 'sent' ELSE 'read' END`,
						sentAt: options?.now ? options.now() : new Date(),
						lastError: null,
					})
					.where(
						and(
							eq(notificationRecord.id, row.id),
							eq(notificationRecord.status, "queued"),
							eq(notificationRecord.resendEpoch, row.resendEpoch),
						),
					);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				const { rawError, failedError } = sanitizeDeliveryError(message);
				const updated = await db
					.update(notificationRecord)
					.set({
						retryCount: retryIncrement(),
						status: sql`CASE WHEN ${notificationRecord.retryCount} + 1 >= ${MAX_EMAIL_ATTEMPTS} THEN 'failed' ELSE ${notificationRecord.status} END`,
						lastError: sql`CASE WHEN ${notificationRecord.retryCount} + 1 >= ${MAX_EMAIL_ATTEMPTS} THEN ${failedError} ELSE ${rawError} END`,
					})
					.where(
						and(
							eq(notificationRecord.id, row.id),
							eq(notificationRecord.status, "queued"),
							eq(notificationRecord.resendEpoch, row.resendEpoch),
						),
					)
					.returning({
						id: notificationRecord.id,
						status: notificationRecord.status,
						retryCount: notificationRecord.retryCount,
					});
				const updatedRow = updated[0];
				if (
					updatedRow &&
					updatedRow.status === "queued" &&
					updatedRow.retryCount < MAX_EMAIL_ATTEMPTS
				) {
					nextPendingIds.push(row.id);
				}
			}
		}

		if (budgetExhausted) break;
		pendingIds = nextPendingIds;
	}
}
