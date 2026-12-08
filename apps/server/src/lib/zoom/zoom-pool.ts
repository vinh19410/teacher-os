import { ZOOM_ERROR_CODES } from "@teacher-os/api/contracts";
import { classSessionMeeting, zoomAccount } from "@teacher-os/db/schema/index";
import { and, eq, gt, isNotNull, lt } from "drizzle-orm";
import type { Db } from "../../app";
import { decryptZoomSecret } from "./credentials-crypto";
import {
	createZoomClient,
	type FetchFn,
	isZoomConfigured,
	type ZoomClient,
	type ZoomConfig,
	ZoomIntegrationError,
	type ZoomMeetingInput,
	type ZoomMeetingResult,
} from "./zoom-client";

export interface ZoomPoolDeps {
	db: Db;
	zoom?: ZoomConfig;
	fetchFn?: FetchFn;
	/** Test/E2E injection hook to avoid real Zoom network calls. */
	getZoomClient?: () => ZoomClient;
	/** Khóa mã hóa `client_secret_encrypted` (ZOOM_CREDENTIALS_ENCRYPTION_KEY hoặc BETTER_AUTH_SECRET). */
	zoomCredentialsSecret?: string;
	now?: () => Date;
}

export const ZOOM_OVERLAP_BUFFER_MS = 15 * 60_000;
export const ZOOM_BURST_COOLDOWN_MS = 5 * 60_000;
export const ZOOM_AUTH_COOLDOWN_MS = 30 * 60_000;
export const ZOOM_TRANSIENT_COOLDOWN_MS = 2 * 60_000;

export function nextUtcMidnightMs(nowMs: number): number {
	const d = new Date(nowMs);
	return Date.UTC(
		d.getUTCFullYear(),
		d.getUTCMonth(),
		d.getUTCDate() + 1,
		0,
		0,
		0,
		0,
	);
}

export interface ZoomFailureCooldown {
	cooldownUntil: Date;
	errorCode: string;
	errorMessage: string;
}

export function classifyZoomCreateFailure(
	err: unknown,
	nowMs: number,
): ZoomFailureCooldown {
	const rawMessage = err instanceof Error ? err.message : String(err);
	const errorMessage = rawMessage.slice(0, 300);
	if (err instanceof ZoomIntegrationError) {
		if (err.code === ZOOM_ERROR_CODES.RATE_LIMITED) {
			const untilMs = err.isDailyRateLimit
				? nextUtcMidnightMs(nowMs)
				: nowMs + ZOOM_BURST_COOLDOWN_MS;
			return {
				cooldownUntil: new Date(untilMs),
				errorCode: err.isDailyRateLimit
					? "ZOOM_RATE_LIMITED_DAILY"
					: ZOOM_ERROR_CODES.RATE_LIMITED,
				errorMessage,
			};
		}
		if (err.code === ZOOM_ERROR_CODES.INVALID_CONFIG || err.isAuthError) {
			return {
				cooldownUntil: new Date(nowMs + ZOOM_AUTH_COOLDOWN_MS),
				errorCode: err.isAuthError
					? "ZOOM_AUTH_ERROR"
					: ZOOM_ERROR_CODES.INVALID_CONFIG,
				errorMessage,
			};
		}
		return {
			cooldownUntil: new Date(nowMs + ZOOM_TRANSIENT_COOLDOWN_MS),
			errorCode: err.code,
			errorMessage,
		};
	}
	return {
		cooldownUntil: new Date(nowMs + ZOOM_TRANSIENT_COOLDOWN_MS),
		errorCode: ZOOM_ERROR_CODES.API_ERROR,
		errorMessage,
	};
}

export async function hasAnyZoomAccountRow(db: Db): Promise<boolean> {
	const [row] = await db
		.select({ id: zoomAccount.id })
		.from(zoomAccount)
		.limit(1);
	return Boolean(row);
}

/**
 * Kiểm tra hệ thống có ít nhất 1 nguồn Zoom khả dụng (fake hook, env cũ hoặc ≥ 1 dòng `zoom_account`)
 * để chạy background sync/recording. Không kiểm tra `enabled` vì acc tạm tắt vẫn phải sync buổi cũ.
 */
export async function hasAnyZoomSource(deps: ZoomPoolDeps): Promise<boolean> {
	if (deps.getZoomClient) return true;
	if (isZoomConfigured(deps.zoom)) return true;
	return hasAnyZoomAccountRow(deps.db);
}

/**
 * Gate trước khi tạo phòng Zoom mới (đơn lẻ hoặc bulk):
 * - Nếu DB có ≥ 1 bản ghi `zoom_account`: bắt buộc có ≥ 1 tài khoản `enabled = true` (fail-closed,
 *   không quay lại env cũ khi admin đã tắt hết pool).
 * - Nếu bảng `zoom_account` rỗng (0 bản ghi): fallback sang `isZoomConfigured(deps.zoom)`.
 */
export async function assertZoomConfiguredForCreate(
	deps: ZoomPoolDeps,
): Promise<void> {
	if (deps.getZoomClient) return;
	const rows = await deps.db
		.select({
			id: zoomAccount.id,
			enabled: zoomAccount.enabled,
		})
		.from(zoomAccount);

	if (rows.length > 0) {
		const hasEnabled = rows.some((r) => r.enabled);
		if (!hasEnabled) {
			throw new ZoomIntegrationError(
				ZOOM_ERROR_CODES.NOT_CONFIGURED,
				"Tất cả tài khoản Zoom trong pool đang tạm tắt. Hãy bật ít nhất một tài khoản tại /admin/zoom.",
				503,
			);
		}
		if (!deps.zoomCredentialsSecret?.trim()) {
			throw new ZoomIntegrationError(
				ZOOM_ERROR_CODES.INVALID_CONFIG,
				"Thiếu khóa giải mã thông tin tài khoản Zoom trên máy chủ.",
				503,
			);
		}
		return;
	}

	if (!isZoomConfigured(deps.zoom)) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.NOT_CONFIGURED,
			"Chưa cấu hình Zoom cho hệ thống.",
			503,
		);
	}
}

export interface CreateMeetingWithPoolResult extends ZoomMeetingResult {
	zoomAccountId: string | null;
	warning: string | null;
	client: ZoomClient;
}

type ZoomAccountRow = typeof zoomAccount.$inferSelect;

function sortByRoundRobin(a: ZoomAccountRow, b: ZoomAccountRow): number {
	const aUsed = a.lastUsedAt?.getTime() ?? -1;
	const bUsed = b.lastUsedAt?.getTime() ?? -1;
	if (aUsed !== bUsed) return aUsed - bUsed;
	const aCreated = a.createdAt.getTime();
	const bCreated = b.createdAt.getTime();
	if (aCreated !== bCreated) return aCreated - bCreated;
	return a.id.localeCompare(b.id);
}

/**
 * Chọn tài khoản Zoom Pro tốt nhất trong pool để tạo meeting:
 * 1. Lọc `enabled = true` và ưu tiên nhóm đã hết cooldown.
 * 2. Ưu tiên tài khoản KHÔNG trùng khung giờ `[startMs - 15p, endMs + 15p]` với buổi khác.
 * 3. Chia đều theo round-robin (`lastUsedAt` cũ nhất).
 * 4. Nếu tất cả đều trùng giờ, vẫn tạo bằng tài khoản ít xung đột nhất và trả kèm `warning`.
 * 5. Nếu gọi Zoom lỗi (`429`, auth/config, 5xx/timeout), đánh dấu cooldown + lỗi và failover sang acc kế tiếp.
 */
export async function createMeetingWithPool(
	deps: ZoomPoolDeps,
	input: {
		meetingInput: ZoomMeetingInput;
		startMs: number | null;
		endMs: number | null;
	},
): Promise<CreateMeetingWithPoolResult> {
	if (deps.getZoomClient) {
		const client = deps.getZoomClient();
		const res = await client.createMeeting(input.meetingInput);
		return {
			...res,
			zoomAccountId: null,
			warning: null,
			client,
		};
	}

	const allAccounts = await deps.db.select().from(zoomAccount);
	if (allAccounts.length === 0) {
		const client = createZoomClient(deps.zoom ?? {}, deps.fetchFn);
		const res = await client.createMeeting(input.meetingInput);
		return {
			...res,
			zoomAccountId: null,
			warning: null,
			client,
		};
	}

	const enabledAccounts = allAccounts.filter((acc) => acc.enabled);
	if (enabledAccounts.length === 0) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.NOT_CONFIGURED,
			"Tất cả tài khoản Zoom trong pool đang tạm tắt. Hãy bật ít nhất một tài khoản tại /admin/zoom.",
			503,
		);
	}

	const masterSecret = deps.zoomCredentialsSecret?.trim() ?? "";
	if (!masterSecret) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.INVALID_CONFIG,
			"Thiếu khóa giải mã thông tin tài khoản Zoom trên máy chủ.",
			503,
		);
	}

	const overlapCountByAccount = new Map<string, number>();
	if (input.startMs !== null && input.endMs !== null) {
		const windowStart = input.startMs - ZOOM_OVERLAP_BUFFER_MS;
		const windowEnd = input.endMs + ZOOM_OVERLAP_BUFFER_MS;
		const overlappingRows = await deps.db
			.select({
				zoomAccountId: classSessionMeeting.zoomAccountId,
			})
			.from(classSessionMeeting)
			.where(
				and(
					isNotNull(classSessionMeeting.zoomMeetingId),
					isNotNull(classSessionMeeting.zoomAccountId),
					isNotNull(classSessionMeeting.scheduledStartMs),
					isNotNull(classSessionMeeting.scheduledEndMs),
					lt(classSessionMeeting.scheduledStartMs, windowEnd),
					gt(classSessionMeeting.scheduledEndMs, windowStart),
				),
			);
		for (const row of overlappingRows) {
			if (!row.zoomAccountId) continue;
			overlapCountByAccount.set(
				row.zoomAccountId,
				(overlapCountByAccount.get(row.zoomAccountId) ?? 0) + 1,
			);
		}
	}

	const now = deps.now ? deps.now() : new Date();
	const nowMs = now.getTime();
	const healthy = enabledAccounts.filter(
		(acc) => !acc.cooldownUntil || acc.cooldownUntil.getTime() <= nowMs,
	);
	const coolingRetryable = enabledAccounts.filter(
		(acc) =>
			acc.cooldownUntil &&
			acc.cooldownUntil.getTime() > nowMs &&
			acc.lastErrorCode !== "ZOOM_RATE_LIMITED_DAILY",
	);
	const coolingDailyCount = enabledAccounts.filter(
		(acc) =>
			acc.cooldownUntil &&
			acc.cooldownUntil.getTime() > nowMs &&
			acc.lastErrorCode === "ZOOM_RATE_LIMITED_DAILY",
	).length;

	const overlapOf = (acc: ZoomAccountRow) =>
		overlapCountByAccount.get(acc.id) ?? 0;

	const healthyFree = healthy
		.filter((acc) => overlapOf(acc) === 0)
		.sort(sortByRoundRobin);
	const healthyOverlap = healthy
		.filter((acc) => overlapOf(acc) > 0)
		.sort((a, b) => overlapOf(a) - overlapOf(b) || sortByRoundRobin(a, b));
	const coolingSorted = [...coolingRetryable].sort((a, b) => {
		const aFree = overlapOf(a) === 0 ? 0 : 1;
		const bFree = overlapOf(b) === 0 ? 0 : 1;
		if (aFree !== bFree) return aFree - bFree;
		const aUntil = a.cooldownUntil?.getTime() ?? 0;
		const bUntil = b.cooldownUntil?.getTime() ?? 0;
		if (aUntil !== bUntil) return aUntil - bUntil;
		return overlapOf(a) - overlapOf(b) || sortByRoundRobin(a, b);
	});

	const candidates = [...healthyFree, ...healthyOverlap, ...coolingSorted];
	if (candidates.length === 0 && coolingDailyCount > 0) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.RATE_LIMITED,
			"Tất cả tài khoản Zoom trong pool đã chạm hạn mức ngày. Vui lòng thử lại sau 00:00 UTC hoặc thêm tài khoản mới tại /admin/zoom.",
			429,
		);
	}
	let lastErr: unknown;

	for (const acc of candidates) {
		let client: ZoomClient;
		try {
			const clientSecret = await decryptZoomSecret(
				acc.clientSecretEncrypted,
				masterSecret,
			);
			client = createZoomClient(
				{
					accountId: acc.accountId,
					clientId: acc.clientId,
					clientSecret,
					hostUser: acc.hostUser,
				},
				deps.fetchFn,
			);
			const created = await client.createMeeting(input.meetingInput);
			const attemptNow = deps.now ? deps.now() : new Date();
			await deps.db
				.update(zoomAccount)
				.set({
					lastUsedAt: attemptNow,
					cooldownUntil: null,
					lastError: null,
					lastErrorCode: null,
					lastErrorAt: null,
				})
				.where(eq(zoomAccount.id, acc.id));

			const overlapCount = overlapOf(acc);
			const warning =
				overlapCount > 0
					? `Tất cả tài khoản Zoom Pro đang bật đều trùng khung giờ này (tài khoản "${acc.label}" đã có ${overlapCount} buổi khác giao giờ ±15 phút). Cân nhắc đổi giờ hoặc thêm tài khoản Zoom Pro tại /admin/zoom.`
					: null;

			return {
				meetingId: created.meetingId,
				joinUrl: created.joinUrl,
				zoomAccountId: acc.id,
				warning,
				client,
			};
		} catch (err) {
			lastErr = err;
			const attemptNow = deps.now ? deps.now() : new Date();
			const failure = classifyZoomCreateFailure(err, attemptNow.getTime());
			const existingCooldownMs = acc.cooldownUntil?.getTime() ?? 0;
			const preserveExisting =
				existingCooldownMs > failure.cooldownUntil.getTime();
			const effectiveCooldownUntil = preserveExisting
				? new Date(existingCooldownMs)
				: failure.cooldownUntil;
			const effectiveErrorCode = preserveExisting
				? (acc.lastErrorCode ?? failure.errorCode)
				: failure.errorCode;
			console.warn("[zoom] pool account failed, failing over", {
				zoomAccountId: acc.id,
				label: acc.label,
				errorCode: effectiveErrorCode,
				cooldownUntil: effectiveCooldownUntil.toISOString(),
			});
			await deps.db
				.update(zoomAccount)
				.set({
					cooldownUntil: effectiveCooldownUntil,
					lastError: failure.errorMessage,
					lastErrorCode: effectiveErrorCode,
					lastErrorAt: attemptNow,
				})
				.where(eq(zoomAccount.id, acc.id));
		}
	}

	throw lastErr instanceof Error
		? lastErr
		: new ZoomIntegrationError(
				ZOOM_ERROR_CODES.API_ERROR,
				"Không thể tạo Zoom meeting trên bất kỳ tài khoản nào trong pool.",
				502,
			);
}

/**
 * Giải mã đúng ZoomClient cho các thao tác hậu tạo phòng (`updateMeeting`, `deleteMeeting`,
 * `getRecording`, `downloadRecordingFile`, `trashRecording`).
 * - `zoomAccountId != null`: luôn dùng đúng tài khoản đó (kể cả khi đang `Tạm tắt`). Nếu dòng bị xóa → trả `null`.
 * - `zoomAccountId == null` (buổi legacy trước pool): fallback sang env `ZOOM_*` nếu có.
 */
export async function resolveZoomClientForMeeting(
	deps: ZoomPoolDeps,
	zoomAccountId: string | null | undefined,
): Promise<ZoomClient | null> {
	if (deps.getZoomClient) {
		return deps.getZoomClient();
	}

	if (zoomAccountId) {
		const [acc] = await deps.db
			.select()
			.from(zoomAccount)
			.where(eq(zoomAccount.id, zoomAccountId))
			.limit(1);
		if (!acc) return null;
		const masterSecret = deps.zoomCredentialsSecret?.trim() ?? "";
		if (!masterSecret) {
			throw new ZoomIntegrationError(
				ZOOM_ERROR_CODES.INVALID_CONFIG,
				"Thiếu khóa giải mã thông tin tài khoản Zoom trên máy chủ.",
				503,
			);
		}
		const clientSecret = await decryptZoomSecret(
			acc.clientSecretEncrypted,
			masterSecret,
		);
		return createZoomClient(
			{
				accountId: acc.accountId,
				clientId: acc.clientId,
				clientSecret,
				hostUser: acc.hostUser,
			},
			deps.fetchFn,
		);
	}

	if (deps.zoom && isZoomConfigured(deps.zoom)) {
		return createZoomClient(deps.zoom, deps.fetchFn);
	}
	return null;
}
