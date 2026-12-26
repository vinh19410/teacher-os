import { ZOOM_ERROR_CODES } from "@teacher-os/api/contracts";
import { addDaysISO, vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { classSessionMeeting, zoomAccount } from "@teacher-os/db/schema/index";
import {
	and,
	eq,
	gt,
	gte,
	isNotNull,
	isNull,
	lt,
	lte,
	ne,
	or,
	sql,
} from "drizzle-orm";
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

export const FORCE_END_FALLBACK_WINDOW_MS = 4 * 60 * 60 * 1000;
export const FORCE_END_WALL_CLOCK_BUDGET_MS = 20_000;
export const FORCE_END_CONCURRENCY = 4;
export const MAX_DB_FALLBACK_END_PER_ACCOUNT = 15;
export const MAX_END_CALLS_TOTAL = 25;

export const ZOOM_MISSING_LIVE_SCOPES_WARNING =
	"Không quét được đầy đủ phòng Zoom đang diễn ra do ứng dụng Zoom chưa bật quyền meeting:read:list_meetings:admin và meeting:update:status:admin. Hệ thống đã thử kết thúc các phòng dự kiến trong khung ±4 giờ và vẫn tạo phòng mới.";

const FORCE_END_PARTIAL_FAILURE_WARNING =
	"Không thể kiểm tra hoặc đóng phòng đang chạy trên một số tài khoản Zoom. Hệ thống đã tiếp tục tạo phòng mới.";
const FORCE_END_BUDGET_WARNING =
	"Đã vượt thời gian chờ đóng phòng cũ trên một số tài khoản Zoom; hệ thống đã tiếp tục tạo phòng mới.";
const FORCE_END_CAP_WARNING =
	"Đã đạt giới hạn số lượng phòng Zoom đóng tự động trong một lần thao tác; hệ thống đã tiếp tục tạo phòng mới.";

export interface ForceEndTargetMeeting {
	zoomMeetingId: string;
	zoomAccountId: string | null;
}

/**
 * Phòng nào được phép kết thúc:
 * - `pool`: mọi phòng đang chạy trên các tài khoản đang bật.
 * - `org`: chỉ phòng đã ghim cho buổi học của chính trung tâm này. Tài khoản
 *   Zoom dùng chung nhiều trung tâm nên không được đụng phòng của nơi khác.
 * - `session`: chỉ phòng đã ghim của đúng buổi học (`targetMeeting`).
 */
export type ForceEndReach = "pool" | "org" | "session";

export interface ForceEndLiveMeetingsInput {
	orgId: string;
	reach: ForceEndReach;
	targetMeeting?: ForceEndTargetMeeting | null;
	monotonicNow?: () => number;
}

export interface ForceEndLiveMeetingsResult {
	endedMeetingsCount: number;
	scopeMissing: boolean;
	warnings: string[];
	/** Số tài khoản/nguồn đã xử lý thành công hoặc qua fallback. */
	accountsScanned: number;
	/** Số tài khoản gặp lỗi tạm thời/decrypt/timeout ở Pha 1 (không làm fail toàn cục). */
	failedAccountCount: number;
	/**
	 * Số phòng đang chạy được để yên vì nằm ngoài `reach`. Tài khoản không liệt
	 * kê được phòng thì không tính, nên đây là số tối thiểu.
	 */
	outOfScopeLiveCount: number;
}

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
		excludeMeetingRowId?: string;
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
		const conditions = [
			isNotNull(classSessionMeeting.zoomMeetingId),
			isNotNull(classSessionMeeting.zoomAccountId),
			isNotNull(classSessionMeeting.scheduledStartMs),
			isNotNull(classSessionMeeting.scheduledEndMs),
			lt(classSessionMeeting.scheduledStartMs, windowEnd),
			gt(classSessionMeeting.scheduledEndMs, windowStart),
		];
		if (input.excludeMeetingRowId) {
			conditions.push(ne(classSessionMeeting.id, input.excludeMeetingRowId));
		}
		const overlappingRows = await deps.db
			.select({
				zoomAccountId: classSessionMeeting.zoomAccountId,
			})
			.from(classSessionMeeting)
			.where(and(...conditions));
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

interface ForceEndSource {
	key: string;
	dbAccountId: string | null;
	targetOnly?: boolean;
	targetMeetingId?: string;
	resolveClient: () => Promise<ZoomClient | null>;
}

/** Giữ lại các phòng đang chạy đã được ghim cho một buổi học của trung tâm. */
async function keepMeetingsOfOrg<T extends { meetingId: string }>(
	deps: ZoomPoolDeps,
	orgId: string,
	live: readonly T[],
): Promise<T[]> {
	const ids = live.map((item) => item.meetingId.trim()).filter(Boolean);
	if (ids.length === 0) return [];
	const rows = await deps.db
		.select({ meetingId: classSessionMeeting.zoomMeetingId })
		.from(classSessionMeeting)
		.where(
			and(
				eq(classSessionMeeting.orgId, orgId),
				sql`${classSessionMeeting.zoomMeetingId} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
			),
		);
	const pinned = new Set(rows.map((row) => row.meetingId?.trim()));
	return live.filter((item) => pinned.has(item.meetingId.trim()));
}

/**
 * Đếm phòng đang chạy trên các tài khoản đang bật, trừ phòng đích. Chỉ để báo
 * cho người dùng nên lỗi ở tài khoản nào thì bỏ qua tài khoản đó.
 */
async function countOtherLiveMeetings(
	deps: ZoomPoolDeps,
	targetMeetingId: string,
	isBudgetExceeded: () => boolean,
): Promise<number> {
	const accounts = deps.getZoomClient
		? []
		: await deps.db
				.select({ id: zoomAccount.id })
				.from(zoomAccount)
				.where(eq(zoomAccount.enabled, true));
	const pending: (string | null)[] =
		accounts.length > 0 ? accounts.map((account) => account.id) : [null];
	let count = 0;
	await Promise.all(
		Array.from(
			{ length: Math.min(FORCE_END_CONCURRENCY, pending.length) },
			async () => {
				while (pending.length > 0 && !isBudgetExceeded()) {
					const accountId = pending.shift() ?? null;
					try {
						const client = deps.getZoomClient
							? deps.getZoomClient()
							: await resolveZoomClientForMeeting(deps, accountId);
						const live = (await client?.listLiveMeetings?.()) ?? [];
						count += live.filter(
							(item) => item.meetingId.trim() !== targetMeetingId,
						).length;
					} catch (err) {
						console.warn("[zoom] count live meetings failed", {
							zoomAccountId: accountId,
							errorCode:
								err instanceof ZoomIntegrationError
									? err.code
									: "LIST_LIVE_ERROR",
						});
					}
				}
			},
		),
	);
	return count;
}

async function queryDbFallbackMeetingIds(
	deps: ZoomPoolDeps,
	orgId: string,
	dbAccountId: string | null,
): Promise<string[]> {
	const nowMs = (deps.now ? deps.now() : new Date()).getTime();
	const windowStart = nowMs - FORCE_END_FALLBACK_WINDOW_MS;
	const windowEnd = nowMs + FORCE_END_FALLBACK_WINDOW_MS;
	const todayVN = vietnamTodayISO(new Date(nowMs));
	const yesterdayVN = addDaysISO(todayVN, -1);
	const tomorrowVN = addDaysISO(todayVN, 1);

	const accountFilter =
		dbAccountId !== null
			? eq(classSessionMeeting.zoomAccountId, dbAccountId)
			: isNull(classSessionMeeting.zoomAccountId);

	const fallbackRows = await deps.db
		.select({
			zoomMeetingId: classSessionMeeting.zoomMeetingId,
		})
		.from(classSessionMeeting)
		.where(
			and(
				eq(classSessionMeeting.orgId, orgId),
				isNotNull(classSessionMeeting.zoomMeetingId),
				accountFilter,
				or(
					and(
						isNotNull(classSessionMeeting.scheduledStartMs),
						isNotNull(classSessionMeeting.scheduledEndMs),
						lt(classSessionMeeting.scheduledStartMs, windowEnd),
						gt(classSessionMeeting.scheduledEndMs, windowStart),
					),
					and(
						isNull(classSessionMeeting.scheduledStartMs),
						gte(classSessionMeeting.date, yesterdayVN),
						lte(classSessionMeeting.date, tomorrowVN),
					),
				),
			),
		)
		.orderBy(
			sql`ABS(COALESCE(${classSessionMeeting.scheduledStartMs}, ${nowMs}) - ${nowMs})`,
		)
		.limit(MAX_DB_FALLBACK_END_PER_ACCOUNT);

	return fallbackRows
		.map((r) => (r.zoomMeetingId ?? "").trim())
		.filter((id) => id.length > 0);
}

/**
 * Pha 1 (Strict Barrier): quét và force-end toàn bộ meeting đang live trên tất cả
 * nguồn Zoom `enabled = true` (hoặc env fallback / `getZoomClient` hook), cộng thêm
 * `targetMeeting` nếu buổi học thuộc tài khoản đang tạm tắt hoặc legacy.
 * - Không đánh cooldown tạo phòng khi lỗi ở Pha 1.
 * - Khi `listLiveMeetings` ném `isScopeMissing === true`, fallback DB cô lập `orgId` +
 *   tài khoản nguồn trong khung `±4h` (và nhánh legacy `scheduledStartMs IS NULL`).
 * - Hoàn tất toàn bộ Pha 1 trước khi hàm trả về cho Pha 2 (`createMeetingWithPool`).
 */
export async function forceEndLiveMeetingsAcrossPool(
	deps: ZoomPoolDeps,
	input: ForceEndLiveMeetingsInput,
): Promise<ForceEndLiveMeetingsResult> {
	const monotonicNow = input.monotonicNow ?? Date.now;
	const startedAt = monotonicNow();
	const sources: ForceEndSource[] = [];
	const targetMeetingId = input.targetMeeting?.zoomMeetingId?.trim() || "";
	const targetAccountId = input.targetMeeting?.zoomAccountId ?? null;

	if (input.reach === "session") {
		if (targetMeetingId) {
			const hookClient = deps.getZoomClient;
			sources.push({
				key: "target",
				dbAccountId: targetAccountId,
				targetOnly: true,
				targetMeetingId,
				resolveClient: async () =>
					hookClient
						? hookClient()
						: resolveZoomClientForMeeting(deps, targetAccountId),
			});
		}
	} else if (deps.getZoomClient) {
		const hookClient = deps.getZoomClient;
		sources.push({
			key: "__hook__",
			dbAccountId: null,
			...(targetMeetingId ? { targetMeetingId } : {}),
			resolveClient: async () => hookClient(),
		});
	} else {
		const allAccounts = await deps.db.select().from(zoomAccount);
		if (allAccounts.length > 0) {
			const enabledAccounts = allAccounts.filter((acc) => acc.enabled);
			const masterSecret = deps.zoomCredentialsSecret?.trim() ?? "";
			if (enabledAccounts.length > 0 && !masterSecret) {
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.INVALID_CONFIG,
					"Thiếu khóa giải mã thông tin tài khoản Zoom trên máy chủ.",
					503,
				);
			}
			let targetMatchedPrimary = false;
			for (const acc of enabledAccounts) {
				const matchesTarget =
					Boolean(targetMeetingId) && targetAccountId === acc.id;
				if (matchesTarget) targetMatchedPrimary = true;
				sources.push({
					key: acc.id,
					dbAccountId: acc.id,
					...(matchesTarget ? { targetMeetingId } : {}),
					resolveClient: async () => {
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
					},
				});
			}
			if (targetMeetingId && !targetMatchedPrimary) {
				sources.push({
					key: targetAccountId ? `target:${targetAccountId}` : "target:__env__",
					dbAccountId: targetAccountId,
					targetOnly: true,
					targetMeetingId,
					resolveClient: () =>
						resolveZoomClientForMeeting(deps, targetAccountId),
				});
			}
		} else if (isZoomConfigured(deps.zoom)) {
			sources.push({
				key: "__env__",
				dbAccountId: null,
				...(targetMeetingId ? { targetMeetingId } : {}),
				resolveClient: async () =>
					createZoomClient(deps.zoom ?? {}, deps.fetchFn),
			});
		} else if (targetMeetingId) {
			sources.push({
				key: targetAccountId ? `target:${targetAccountId}` : "target:__env__",
				dbAccountId: targetAccountId,
				targetOnly: true,
				targetMeetingId,
				resolveClient: () => resolveZoomClientForMeeting(deps, targetAccountId),
			});
		}
	}

	const attemptedKeys = new Set<string>();
	let endedMeetingsCount = 0;
	let endCallsUsed = 0;
	let outOfScopeLiveCount = 0;
	let accountsScanned = 0;
	let failedAccountCount = 0;
	let scopeMissing = false;
	let sawPartialFailure = false;
	let sawBudgetExceeded = false;
	let sawEndLimitExceeded = false;

	const isBudgetExceeded = () => {
		if (monotonicNow() - startedAt >= FORCE_END_WALL_CLOCK_BUDGET_MS) {
			sawBudgetExceeded = true;
			return true;
		}
		return false;
	};

	const processSource = async (source: ForceEndSource): Promise<void> => {
		if (isBudgetExceeded()) return;

		let client: ZoomClient | null;
		try {
			client = await source.resolveClient();
		} catch (err) {
			failedAccountCount += 1;
			sawPartialFailure = true;
			console.warn("[zoom] force-end client resolve failed", {
				zoomAccountId: source.dbAccountId,
				errorCode:
					err instanceof ZoomIntegrationError ? err.code : "CLIENT_ERROR",
			});
			return;
		}
		if (!client) {
			return;
		}

		let candidates: string[] = [];
		let usedDbFallback = false;

		if (source.targetOnly) {
			if (source.targetMeetingId) {
				candidates = [source.targetMeetingId];
			}
		} else if (client.listLiveMeetings) {
			try {
				const listed = await client.listLiveMeetings();
				const live =
					input.reach === "org"
						? await keepMeetingsOfOrg(deps, input.orgId, listed)
						: listed;
				const ordered = new Set<string>();
				if (source.targetMeetingId) {
					ordered.add(source.targetMeetingId);
				}
				if (input.reach === "org") {
					const kept = new Set([
						...live.map((item) => item.meetingId),
						targetMeetingId,
					]);
					outOfScopeLiveCount += listed.filter(
						(item) => !kept.has(item.meetingId),
					).length;
				}
				for (const item of live) {
					const id = item.meetingId.trim();
					if (id) ordered.add(id);
				}
				candidates = [...ordered];
			} catch (err) {
				if (
					err instanceof ZoomIntegrationError &&
					err.isScopeMissing === true
				) {
					scopeMissing = true;
					usedDbFallback = true;
					const ordered = new Set<string>();
					if (source.targetMeetingId) {
						ordered.add(source.targetMeetingId);
					}
					const dbIds = await queryDbFallbackMeetingIds(
						deps,
						input.orgId,
						source.dbAccountId,
					);
					for (const id of dbIds) {
						ordered.add(id);
						if (ordered.size >= MAX_DB_FALLBACK_END_PER_ACCOUNT) break;
					}
					candidates = [...ordered].slice(0, MAX_DB_FALLBACK_END_PER_ACCOUNT);
				} else {
					failedAccountCount += 1;
					sawPartialFailure = true;
					console.warn("[zoom] force-end listLiveMeetings failed", {
						zoomAccountId: source.dbAccountId,
						errorCode:
							err instanceof ZoomIntegrationError
								? err.code
								: "LIST_LIVE_ERROR",
						upstreamStatus:
							err instanceof ZoomIntegrationError
								? err.upstreamStatus
								: undefined,
						zoomCode:
							err instanceof ZoomIntegrationError ? err.zoomCode : undefined,
					});
					return;
				}
			}
		} else if (source.targetMeetingId) {
			candidates = [source.targetMeetingId];
		}

		accountsScanned += 1;

		if (!client.endMeeting) {
			return;
		}

		for (const meetingId of candidates) {
			if (isBudgetExceeded()) break;
			const dedupeKey = `${source.key}:${meetingId}`;
			if (attemptedKeys.has(dedupeKey)) continue;
			if (endCallsUsed >= MAX_END_CALLS_TOTAL) {
				sawEndLimitExceeded = true;
				break;
			}
			attemptedKeys.add(dedupeKey);
			endCallsUsed += 1;
			try {
				const res = await client.endMeeting(meetingId);
				if (res.ended) {
					endedMeetingsCount += 1;
				}
			} catch (err) {
				if (
					err instanceof ZoomIntegrationError &&
					err.isScopeMissing === true
				) {
					scopeMissing = true;
					break;
				}
				sawPartialFailure = true;
				console.warn("[zoom] force-end endMeeting failed", {
					zoomAccountId: source.dbAccountId,
					usedDbFallback,
					errorCode:
						err instanceof ZoomIntegrationError ? err.code : "END_ERROR",
					upstreamStatus:
						err instanceof ZoomIntegrationError
							? err.upstreamStatus
							: undefined,
					zoomCode:
						err instanceof ZoomIntegrationError ? err.zoomCode : undefined,
				});
			}
		}
	};

	let nextIndex = 0;
	const workerCount = Math.min(FORCE_END_CONCURRENCY, sources.length);
	const workers = Array.from({ length: workerCount }, async () => {
		while (true) {
			const idx = nextIndex;
			nextIndex += 1;
			if (idx >= sources.length) break;
			const source = sources[idx];
			if (source) {
				await processSource(source);
			}
		}
	});
	await Promise.all(workers);

	if (input.reach === "session") {
		outOfScopeLiveCount = await countOtherLiveMeetings(
			deps,
			targetMeetingId,
			() => monotonicNow() - startedAt >= FORCE_END_WALL_CLOCK_BUDGET_MS,
		);
	}

	const warnings: string[] = [];
	if (scopeMissing) {
		warnings.push(ZOOM_MISSING_LIVE_SCOPES_WARNING);
	}
	if (sawPartialFailure) {
		warnings.push(FORCE_END_PARTIAL_FAILURE_WARNING);
	}
	if (sawBudgetExceeded) {
		warnings.push(FORCE_END_BUDGET_WARNING);
	}
	if (sawEndLimitExceeded) {
		warnings.push(FORCE_END_CAP_WARNING);
	}

	return {
		endedMeetingsCount,
		scopeMissing,
		warnings,
		accountsScanned,
		failedAccountCount,
		outOfScopeLiveCount,
	};
}
