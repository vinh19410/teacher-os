import {
	type ClassZoomBulkCreateResponse,
	RECORDING_RETENTION_DAYS,
	type RecordingStatus,
	type RecordingZoomTrashStatus,
	type SessionRecordingSyncResponse,
	type SessionZoomCreateResponse,
	ZOOM_ERROR_CODES,
	ZOOM_MANUAL_DEFAULT_DURATION,
	ZOOM_MANUAL_TOPIC_MAX,
	type ZoomManualResetResponse,
} from "@teacher-os/api/contracts";
import {
	parseStartDateStrict,
	parseStoredSchedule,
	skeletonOf,
} from "@teacher-os/api/skeleton";
import {
	addDaysISO,
	formatVietnamTimeHHMM,
	vietnamDateTimeMs,
	vietnamSessionEndMs,
	vietnamTodayISO,
} from "@teacher-os/api/vietnam-date";
import {
	classSession,
	classSessionMeeting,
	classTable,
	lesson,
} from "@teacher-os/db/schema/index";
import {
	and,
	asc,
	desc,
	eq,
	gt,
	gte,
	inArray,
	isNotNull,
	isNull,
	lt,
	lte,
	ne,
	or,
	sql,
} from "drizzle-orm";
import type { Db } from "../../app";
import type { RecordingPutResult, RecordingStore } from "../recording-store";
import {
	type FetchFn,
	type ZoomClient,
	type ZoomConfig,
	ZoomIntegrationError,
	type ZoomRecordingDownloadResult,
} from "./zoom-client";
import {
	assertZoomConfiguredForCreate,
	createMeetingWithPool,
	type ForceEndReach,
	forceEndLiveMeetingsAcrossPool,
	hasAnyZoomSource,
	resolveZoomClientForMeeting,
} from "./zoom-pool";

export interface ZoomServiceDeps {
	db: Db;
	zoom?: ZoomConfig;
	fetchFn?: FetchFn;
	/** Test/E2E injection hook to avoid real Zoom network calls. */
	getZoomClient?: () => ZoomClient;
	/** Khóa mã hóa `client_secret_encrypted` của bảng `zoom_account`. */
	zoomCredentialsSecret?: string;
	/** Kho lưu trữ video recording R2 (production) hoặc FS (E2E). */
	recordingStore?: RecordingStore;
	/** Chạy dọn object R2 bù trừ ngoài vòng đời response (`waitUntil` ở Worker). */
	runInBackground?: (promise: Promise<unknown>) => void;
	now?: () => Date;
	/** Đồng hồ đơn điệu (ms) để đo wall-clock tick budget độc lập với `now` trong test. */
	monotonicNow?: () => number;
	/** Giới hạn wall-clock cho 1 lượt tải + lưu R2 (mặc định 60s). */
	reupTimeoutMs?: number;
	/** Giới hạn wall-clock cho 1 lượt cron sync (mặc định 90s). */
	tickBudgetMs?: number;
}

const MAX_AUTO_PROVISION_ON_CREATE = 5;
const MAX_BULK_CREATE_PER_CALL = 12;
const MAX_CRON_SYNC_PER_TICK = 10;
const MAX_CRON_REUP_PER_TICK = 2;
const MAX_CRON_TRASH_RETRY_PER_TICK = 10;
const MAX_CRON_EXPIRE_SWEEP_PER_TICK = 50;
const MAX_CRON_SCAN_ROWS = 30;
const CRON_MIN_AFTER_END_MS = 5 * 60_000;
const CRON_MAX_AFTER_END_MS = 72 * 3600_000;
const CRON_FAILED_RETRY_MS = 60 * 60_000;
export const ZOOM_TRASH_BASE_RETRY_MS = 60 * 60_000;
export const ZOOM_TRASH_MAX_RETRY_DELAY_MS = 24 * 60 * 60_000;
export const ZOOM_TRASH_MAX_ATTEMPTS = 8;
export const ZOOM_TRASH_MAX_RETRY_WINDOW_MS = 7 * 24 * 60 * 60_000;
const REUP_LEASE_MS = 3 * 60_000;
const MAX_CRON_REUP_ATTEMPTS = 3;
const REUP_BACKOFF_MS = [60 * 60_000, 3 * 60 * 60_000] as const;
const ZOOM_REUP_TOTAL_TIMEOUT_MS = 60_000;
const CRON_TICK_BUDGET_MS = 90_000;
const RECORDING_RETENTION_MS = RECORDING_RETENTION_DAYS * 24 * 60 * 60 * 1000;

const RECORDING_TIMEOUT_MESSAGE =
	"Không tìm thấy cloud recording trên Zoom sau 72 giờ (có thể hết dung lượng cloud hoặc buổi không được ghi).";
const PARTIAL_RECORDING_MESSAGE =
	"Buổi học có nhiều đoạn ghi hình: chỉ lưu đoạn chính, bản gốc vẫn giữ trên Zoom.";
const REUP_EXHAUSTED_MESSAGE =
	"Không thể tự động lưu video lên hệ thống sau nhiều lần thử (file quá lớn hoặc vượt giới hạn xử lý); đang tạm dùng link Zoom.";
const REUP_IN_PROGRESS_MESSAGE =
	"Hệ thống đang tải recording lên kho lưu trữ, vui lòng thử lại sau ít phút.";

function isActiveLease(
	leaseUntil: Date | null | undefined,
	now: Date,
): boolean {
	return Boolean(leaseUntil && leaseUntil.getTime() > now.getTime());
}

function computePendingPollBackoffMs(
	elapsedSinceEndMs: number | undefined,
): number {
	if (elapsedSinceEndMs === undefined || elapsedSinceEndMs < 60 * 60_000) {
		return 9 * 60_000;
	}
	if (elapsedSinceEndMs < 6 * 60 * 60_000) {
		return 30 * 60_000;
	}
	if (elapsedSinceEndMs < 24 * 60 * 60_000) {
		return 2 * 60 * 60_000;
	}
	return 6 * 60 * 60_000;
}

function computePendingNextRetryAt(nowMs: number, sessionEndMs?: number): Date {
	const elapsed =
		sessionEndMs !== undefined ? Math.max(0, nowMs - sessionEndMs) : undefined;
	const rawNextMs = nowMs + computePendingPollBackoffMs(elapsed);
	if (sessionEndMs !== undefined) {
		return new Date(Math.min(rawNextMs, sessionEndMs + CRON_MAX_AFTER_END_MS));
	}
	return new Date(rawNextMs);
}

function isStorageExpired(
	storageKey: string | null | undefined,
	expiresAt: Date | null | undefined,
	now: Date,
): boolean {
	return Boolean(
		storageKey && expiresAt && expiresAt.getTime() <= now.getTime(),
	);
}

export function hasLiveR2Recording(
	row: {
		recordingStorageKey: string | null | undefined;
		recordingExpiresAt: Date | null | undefined;
	},
	now: Date,
): boolean {
	return Boolean(
		row.recordingStorageKey &&
			!isStorageExpired(row.recordingStorageKey, row.recordingExpiresAt, now),
	);
}

/**
 * Điều kiện SQL khớp dòng `class_session_meeting` có video R2 còn hạn.
 * Luôn truyền `nowMs` dạng số nguyên ms (`now.getTime()`) để khớp cột `timestamp_ms`.
 */
export function liveR2RecordingSql(nowMs: number) {
	return sql`(${classSessionMeeting.recordingStorageKey} IS NOT NULL AND (${classSessionMeeting.recordingExpiresAt} IS NULL OR ${classSessionMeeting.recordingExpiresAt} > ${nowMs}))`;
}

/** Điều kiện SQL khớp dòng `class_session_meeting` không có R2 hoặc đã hết hạn lưu trữ. */
export function nonLiveR2RecordingSql(nowMs: number) {
	return sql`(${classSessionMeeting.recordingStorageKey} IS NULL OR (${classSessionMeeting.recordingExpiresAt} IS NOT NULL AND ${classSessionMeeting.recordingExpiresAt} <= ${nowMs}))`;
}

/**
 * Sinh patch SQL nguyên tử cho các cột recording khi thay thế zoomMeetingId:
 * - Nếu bản ghi ĐÃ có video R2 còn hạn (kể cả vừa được cron commit sát thời điểm update):
 *   bảo toàn 100% toàn bộ trạng thái recording R2/Trash/Reup/UUID/Partial/Error.
 * - Nếu CHƯA có video R2 còn hạn (null hoặc đã hết hạn):
 *   đóng TD-25 — reset toàn bộ bộ đếm/lease/backoff reup, UUID, partial, error
 *   và Trash fields (trừ trường hợp status = 'trashed'); giữ nguyên
 *   recordingStorageKey (nếu đã hết hạn) để cron/sync dọn object trên R2.
 *
 * Tuyệt đối KHÔNG đưa các cột recordingStorageKey, recordingSizeBytes,
 * recordingMimeType, recordingUploadedAt, recordingExpiresAt, recordingUrl,
 * recordingPassword vào patch.
 */
function buildMeetingReplacementRecordingPatch(nowMs: number) {
	const hasLiveR2 = liveR2RecordingSql(nowMs);
	return {
		recordingStatus: sql`CASE
			WHEN ${hasLiveR2} THEN ${classSessionMeeting.recordingStatus}
			WHEN ${classSessionMeeting.recordingUrl} != '' THEN 'ready'
			ELSE 'pending'
		END`,
		recordingZoomTrashStatus: sql`CASE
			WHEN ${classSessionMeeting.recordingZoomTrashStatus} = 'trashed' THEN 'trashed'
			ELSE 'none'
		END`,
		recordingZoomTrashAttempts: sql`CASE
			WHEN ${classSessionMeeting.recordingZoomTrashStatus} = 'trashed'
				THEN ${classSessionMeeting.recordingZoomTrashAttempts}
			ELSE 0
		END`,
		recordingZoomTrashNextRetryAt: null,
		recordingReupAttempts: sql`CASE
			WHEN ${hasLiveR2} THEN ${classSessionMeeting.recordingReupAttempts}
			ELSE 0
		END`,
		recordingNextRetryAt: sql`CASE
			WHEN ${hasLiveR2} THEN ${classSessionMeeting.recordingNextRetryAt}
			ELSE NULL
		END`,
		recordingReupLeaseUntil: sql`CASE
			WHEN ${hasLiveR2} THEN ${classSessionMeeting.recordingReupLeaseUntil}
			ELSE NULL
		END`,
		recordingZoomMeetingUuid: sql`CASE
			WHEN ${hasLiveR2} THEN ${classSessionMeeting.recordingZoomMeetingUuid}
			ELSE NULL
		END`,
		recordingPartial: sql`CASE
			WHEN ${hasLiveR2} THEN ${classSessionMeeting.recordingPartial}
			ELSE 0
		END`,
		recordingError: sql`CASE
			WHEN ${hasLiveR2} THEN ${classSessionMeeting.recordingError}
			ELSE NULL
		END`,
	};
}

function normalizeTrashStatus(
	raw: string | null | undefined,
): RecordingZoomTrashStatus {
	if (
		raw === "none" ||
		raw === "pending" ||
		raw === "trashed" ||
		raw === "failed"
	) {
		return raw;
	}
	return "none";
}

export async function deleteRecordingObjectBestEffort(
	store: RecordingStore | undefined,
	key: string | null | undefined,
	context: Record<string, unknown>,
	runInBackground?: (promise: Promise<unknown>) => void,
): Promise<void> {
	if (!store || !key) return;
	const task = store.delete(key).catch((err) => {
		console.warn("[zoom] delete recording object failed", {
			...context,
			key,
			err,
		});
	});
	if (runInBackground) {
		runInBackground(task);
	} else {
		await task;
	}
}

export type ZoomTrashErrorClassification =
	| "permanent"
	| "rate_limited"
	| "transient";

/**
 * Phân loại lỗi Zoom Trash chỉ theo trường cấu trúc (`code`, `upstreamStatus`, `zoomCode`),
 * tuyệt đối không dùng regex trên `err.message`.
 */
export function classifyZoomTrashError(
	err: unknown,
): ZoomTrashErrorClassification {
	if (err instanceof ZoomIntegrationError) {
		if (
			err.code === ZOOM_ERROR_CODES.RATE_LIMITED ||
			err.upstreamStatus === 429
		) {
			return "rate_limited";
		}
		if (
			err.code === ZOOM_ERROR_CODES.NOT_CONFIGURED ||
			err.code === ZOOM_ERROR_CODES.INVALID_CONFIG ||
			err.upstreamStatus === 403 ||
			err.zoomCode === 4711 ||
			err.zoomCode === 104
		) {
			return "permanent";
		}
	}
	return "transient";
}

function resolveTrashWindowAnchorMs(
	recordingUploadedAt: Date | null | undefined,
	recordingExpiresAt: Date | null | undefined,
): number | null {
	if (recordingUploadedAt) return recordingUploadedAt.getTime();
	if (recordingExpiresAt) {
		return recordingExpiresAt.getTime() - RECORDING_RETENTION_MS;
	}
	return null;
}

export function computeNextTrashRetryAt(input: {
	classification: ZoomTrashErrorClassification;
	nextAttempts: number;
	nowMs: number;
	recordingUploadedAt?: Date | null;
	recordingExpiresAt?: Date | null;
}): Date | null {
	if (
		input.classification === "permanent" ||
		input.nextAttempts >= ZOOM_TRASH_MAX_ATTEMPTS
	) {
		return null;
	}
	const delayMs = Math.min(
		ZOOM_TRASH_MAX_RETRY_DELAY_MS,
		ZOOM_TRASH_BASE_RETRY_MS * 2 ** Math.max(0, input.nextAttempts - 1),
	);
	const rawNextMs = input.nowMs + delayMs;
	const anchorMs = resolveTrashWindowAnchorMs(
		input.recordingUploadedAt,
		input.recordingExpiresAt,
	);
	if (
		anchorMs !== null &&
		rawNextMs >= anchorMs + ZOOM_TRASH_MAX_RETRY_WINDOW_MS
	) {
		return null;
	}
	return new Date(rawNextMs);
}

export function isTrashRetryDue(
	row: {
		zoomMeetingId: string | null;
		recordingStorageKey: string | null;
		recordingUploadedAt?: Date | null;
		recordingExpiresAt?: Date | null;
		recordingZoomTrashStatus: string;
		recordingZoomTrashAttempts: number;
		recordingZoomTrashNextRetryAt?: Date | null;
		recordingSyncedAt?: Date | null;
	},
	nowMs: number,
): boolean {
	if (!row.zoomMeetingId || !row.recordingStorageKey) return false;
	if (row.recordingExpiresAt && row.recordingExpiresAt.getTime() <= nowMs) {
		return false;
	}
	if (row.recordingZoomTrashStatus === "pending") {
		return true;
	}
	if (row.recordingZoomTrashStatus !== "failed") {
		return false;
	}
	if (row.recordingZoomTrashAttempts >= ZOOM_TRASH_MAX_ATTEMPTS) {
		return false;
	}
	const anchorMs = resolveTrashWindowAnchorMs(
		row.recordingUploadedAt,
		row.recordingExpiresAt,
	);
	if (anchorMs !== null && nowMs >= anchorMs + ZOOM_TRASH_MAX_RETRY_WINDOW_MS) {
		return false;
	}
	if (row.recordingZoomTrashNextRetryAt) {
		return row.recordingZoomTrashNextRetryAt.getTime() <= nowMs;
	}
	if (row.recordingZoomTrashAttempts === 0) {
		return (
			!row.recordingSyncedAt ||
			nowMs - row.recordingSyncedAt.getTime() >= ZOOM_TRASH_BASE_RETRY_MS
		);
	}
	return false;
}

async function tryTrashZoomRecording(
	db: Db,
	client: ZoomClient,
	input: {
		rowId: string;
		targetId: string;
		expectedStorageKey: string;
		currentAttempts: number;
		recordingUploadedAt: Date | null | undefined;
		recordingExpiresAt: Date | null | undefined;
		now: Date;
	},
): Promise<{ status: "trashed" | "failed"; rateLimited: boolean }> {
	const {
		rowId,
		targetId,
		expectedStorageKey,
		currentAttempts,
		recordingUploadedAt,
		recordingExpiresAt,
		now,
	} = input;
	const nowMs = now.getTime();
	if (!client.trashRecording) {
		const nextAttempts = currentAttempts + 1;
		const updated = await db
			.update(classSessionMeeting)
			.set({
				recordingZoomTrashStatus: "failed",
				recordingZoomTrashAttempts: nextAttempts,
				recordingZoomTrashNextRetryAt: null,
				recordingSyncedAt: now,
			})
			.where(
				and(
					eq(classSessionMeeting.id, rowId),
					eq(classSessionMeeting.recordingStorageKey, expectedStorageKey),
					ne(classSessionMeeting.recordingZoomTrashStatus, "trashed"),
					eq(classSessionMeeting.recordingZoomTrashAttempts, currentAttempts),
				),
			)
			.returning({ id: classSessionMeeting.id });
		if (updated.length === 0) {
			const [latest] = await db
				.select({
					recordingZoomTrashStatus:
						classSessionMeeting.recordingZoomTrashStatus,
				})
				.from(classSessionMeeting)
				.where(eq(classSessionMeeting.id, rowId))
				.limit(1);
			return {
				status:
					latest?.recordingZoomTrashStatus === "trashed" ? "trashed" : "failed",
				rateLimited: false,
			};
		}
		return { status: "failed", rateLimited: false };
	}
	try {
		await client.trashRecording(targetId);
		await db
			.update(classSessionMeeting)
			.set({
				recordingZoomTrashStatus: "trashed",
				recordingZoomTrashAttempts: sql`${classSessionMeeting.recordingZoomTrashAttempts} + 1`,
				recordingZoomTrashNextRetryAt: null,
				recordingSyncedAt: now,
			})
			.where(
				and(
					eq(classSessionMeeting.id, rowId),
					eq(classSessionMeeting.recordingStorageKey, expectedStorageKey),
				),
			);
		return { status: "trashed", rateLimited: false };
	} catch (err) {
		const classification = classifyZoomTrashError(err);
		const nextAttempts = currentAttempts + 1;
		const nextRetryAt = computeNextTrashRetryAt({
			classification,
			nextAttempts,
			nowMs,
			recordingUploadedAt,
			recordingExpiresAt,
		});
		const isZoomErr = err instanceof ZoomIntegrationError;
		console.warn("[zoom] trashRecording failed", {
			id: rowId,
			targetId,
			classification,
			code: isZoomErr ? err.code : undefined,
			upstreamStatus: isZoomErr ? err.upstreamStatus : undefined,
			zoomCode: isZoomErr ? err.zoomCode : undefined,
			attempts: nextAttempts,
			nextRetryAt: nextRetryAt?.toISOString() ?? null,
			message: err instanceof Error ? err.message : String(err),
		});
		const updated = await db
			.update(classSessionMeeting)
			.set({
				recordingZoomTrashStatus: "failed",
				recordingZoomTrashAttempts: nextAttempts,
				recordingZoomTrashNextRetryAt: nextRetryAt,
				recordingSyncedAt: now,
			})
			.where(
				and(
					eq(classSessionMeeting.id, rowId),
					eq(classSessionMeeting.recordingStorageKey, expectedStorageKey),
					ne(classSessionMeeting.recordingZoomTrashStatus, "trashed"),
					eq(classSessionMeeting.recordingZoomTrashAttempts, currentAttempts),
				),
			)
			.returning({ id: classSessionMeeting.id });
		if (updated.length === 0) {
			const [latest] = await db
				.select({
					recordingZoomTrashStatus:
						classSessionMeeting.recordingZoomTrashStatus,
				})
				.from(classSessionMeeting)
				.where(eq(classSessionMeeting.id, rowId))
				.limit(1);
			return {
				status:
					latest?.recordingZoomTrashStatus === "trashed" ? "trashed" : "failed",
				rateLimited: classification === "rate_limited",
			};
		}
		return {
			status: "failed",
			rateLimited: classification === "rate_limited",
		};
	}
}

function formatSyncRowResponse(
	winner: typeof classSessionMeeting.$inferSelect,
	now: Date,
	overrideMessage?: string | null,
): SessionRecordingSyncResponse {
	const winnerExpired =
		winner.recordingStatus === "expired" ||
		isStorageExpired(
			winner.recordingStorageKey,
			winner.recordingExpiresAt,
			now,
		);
	const winnerHasVideo = Boolean(winner.recordingStorageKey) && !winnerExpired;
	const isPartialR2 = winnerHasVideo && Boolean(winner.recordingPartial);
	const exposeZoomLink = !winnerExpired && (!winnerHasVideo || isPartialR2);
	const rawStatus = winnerExpired
		? "expired"
		: (winner.recordingStatus as RecordingStatus) || "ready";
	const winnerStatus: RecordingStatus =
		overrideMessage === REUP_IN_PROGRESS_MESSAGE && rawStatus === "none"
			? "pending"
			: rawStatus;
	return {
		status: winnerStatus,
		recordingUrl: exposeZoomLink ? winner.recordingUrl : "",
		recordingPassword: exposeZoomLink
			? (winner.recordingPassword ?? null)
			: null,
		recordingSource: winnerHasVideo
			? "r2"
			: !winnerExpired && winner.recordingUrl
				? "external"
				: null,
		hasRecordingVideo: winnerHasVideo,
		recordingExpiresAt: winner.recordingExpiresAt
			? winner.recordingExpiresAt.toISOString()
			: null,
		recordingZoomTrashStatus: normalizeTrashStatus(
			winner.recordingZoomTrashStatus,
		),
		recordingPartial: isPartialR2,
		syncedAt: (winner.recordingSyncedAt ?? now).toISOString(),
		message:
			overrideMessage !== undefined
				? overrideMessage
				: isPartialR2
					? PARTIAL_RECORDING_MESSAGE
					: (winner.recordingError ?? null),
	};
}

async function readWinnerSyncResponse(
	db: Db,
	meetingId: string,
	now: Date,
): Promise<SessionRecordingSyncResponse> {
	const [winner] = await db
		.select()
		.from(classSessionMeeting)
		.where(eq(classSessionMeeting.id, meetingId))
		.limit(1);
	if (!winner) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.API_ERROR,
			"Không tìm thấy bản ghi buổi học sau khi đồng bộ recording.",
			404,
		);
	}
	if (
		isActiveLease(winner.recordingReupLeaseUntil, now) &&
		!hasLiveR2Recording(winner, now)
	) {
		return formatSyncRowResponse(winner, now, REUP_IN_PROGRESS_MESSAGE);
	}
	return formatSyncRowResponse(winner, now);
}

function computeScheduledWindowMs(
	dateISO: string,
	time: string,
	durMinutes: number,
): { startMs: number | null; endMs: number | null } {
	const rawStart = vietnamDateTimeMs(dateISO, time);
	const endMs = vietnamSessionEndMs(dateISO, time, durMinutes);
	return {
		startMs: Number.isFinite(rawStart) ? rawStart : null,
		endMs,
	};
}

function hhmmToMinutes(hhmm: string): number {
	const [h = 0, m = 0] = hhmm.split(":").map(Number);
	return h * 60 + m;
}

export function deriveScheduledOccurrences(cls: {
	schedule: string;
	startDate: string;
	sessionsTotal: number;
}): Array<{ date: string; time: string; dur: number }> {
	const parsed = parseStoredSchedule(cls.schedule);
	const startISO = parseStartDateStrict(cls.startDate);
	if (!parsed || !startISO || cls.sessionsTotal <= 0) return [];
	const skeleton = skeletonOf(parsed, startISO, cls.sessionsTotal);
	if (!skeleton) return [];
	const dur =
		(hhmmToMinutes(parsed.end) - hhmmToMinutes(parsed.start) + 1440) % 1440 ||
		60;
	const dates: string[] = [];
	for (const list of skeleton.values()) {
		for (const d of list) dates.push(d);
	}
	dates.sort((a, b) => a.localeCompare(b));
	return dates.map((date) => ({ date, time: parsed.start, dur }));
}

interface OccurrenceTiming {
	className: string;
	classMode: string;
	time: string;
	dur: number;
	topic: string;
	isCancelledOrHoliday: boolean;
}

function resolveTimingFromRows(
	cls:
		| {
				name: string;
				mode: string;
				schedule: string;
				startDate: string;
				sessionsTotal: number;
		  }
		| null
		| undefined,
	cs: { time: string; dur: number; topic: string } | null | undefined,
	lessonRows: Array<{
		time: string;
		dur: number;
		topic: string;
		status: string;
	}>,
	dateISO: string,
): OccurrenceTiming | null {
	if (!cls) return null;

	if (cs) {
		const activeLesson = lessonRows.find(
			(r) => r.status !== "cancelled" && r.status !== "holiday",
		);
		const allInactive =
			lessonRows.length > 0 &&
			lessonRows.every(
				(r) => r.status === "cancelled" || r.status === "holiday",
			);
		return {
			className: cls.name,
			classMode: cls.mode,
			time: activeLesson?.time ?? cs.time,
			dur: activeLesson?.dur ?? cs.dur,
			topic: activeLesson?.topic || cs.topic,
			isCancelledOrHoliday: allInactive,
		};
	}

	if (lessonRows.length > 0) {
		const activeLesson = lessonRows.find(
			(r) => r.status !== "cancelled" && r.status !== "holiday",
		);
		const first = activeLesson ?? lessonRows[0];
		if (!first) return null;
		return {
			className: cls.name,
			classMode: cls.mode,
			time: first.time,
			dur: first.dur,
			topic: first.topic,
			isCancelledOrHoliday: !activeLesson,
		};
	}

	const projected = deriveScheduledOccurrences(cls).find(
		(d) => d.date === dateISO,
	);
	if (!projected) return null;
	return {
		className: cls.name,
		classMode: cls.mode,
		time: projected.time,
		dur: projected.dur,
		topic: "",
		isCancelledOrHoliday: false,
	};
}

async function resolveOccurrenceTiming(
	db: Db,
	orgId: string,
	classId: string,
	dateISO: string,
): Promise<OccurrenceTiming | null> {
	const [cls] = await db
		.select({
			id: classTable.id,
			name: classTable.name,
			mode: classTable.mode,
			schedule: classTable.schedule,
			startDate: classTable.startDate,
			sessionsTotal: classTable.sessionsTotal,
		})
		.from(classTable)
		.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId)))
		.limit(1);
	if (!cls) return null;

	const [[cs], lessonRows] = await Promise.all([
		db
			.select({
				time: classSession.time,
				dur: classSession.dur,
				topic: classSession.topic,
			})
			.from(classSession)
			.where(
				and(
					eq(classSession.orgId, orgId),
					eq(classSession.classId, classId),
					eq(classSession.date, dateISO),
				),
			)
			.limit(1),
		db
			.select({
				time: lesson.time,
				dur: lesson.dur,
				topic: lesson.topic,
				status: lesson.status,
			})
			.from(lesson)
			.where(
				and(
					eq(lesson.orgId, orgId),
					eq(lesson.classId, classId),
					eq(lesson.date, dateISO),
				),
			),
	]);

	return resolveTimingFromRows(cls, cs, lessonRows, dateISO);
}

export async function mirrorJoinUrlToSessionRows(
	db: Db,
	orgId: string,
	classId: string,
	dateISO: string,
	joinUrl: string,
): Promise<void> {
	await Promise.all([
		db
			.update(classSession)
			.set({ zoom: joinUrl })
			.where(
				and(
					eq(classSession.orgId, orgId),
					eq(classSession.classId, classId),
					eq(classSession.date, dateISO),
				),
			),
		db
			.update(lesson)
			.set({ zoom: joinUrl })
			.where(
				and(
					eq(lesson.orgId, orgId),
					eq(lesson.classId, classId),
					eq(lesson.date, dateISO),
				),
			),
	]);
}

export function buildMeetingTopic(className: string, topic: string): string {
	const trimmedTopic = topic.trim();
	return trimmedTopic ? `${className} — ${trimmedTopic}` : className;
}

function buildMeetingAgenda(
	className: string,
	dateISO: string,
	time: string,
): string {
	return `Buổi học lớp ${className} (${dateISO} ${time})`;
}

export async function ensureSessionMeeting(
	deps: ZoomServiceDeps,
	input: {
		orgId: string;
		classId: string;
		dateISO: string;
	},
): Promise<SessionZoomCreateResponse> {
	const [existing] = await deps.db
		.select()
		.from(classSessionMeeting)
		.where(
			and(
				eq(classSessionMeeting.orgId, input.orgId),
				eq(classSessionMeeting.classId, input.classId),
				eq(classSessionMeeting.date, input.dateISO),
			),
		)
		.limit(1);

	if (existing?.joinUrl) {
		await mirrorJoinUrlToSessionRows(
			deps.db,
			input.orgId,
			input.classId,
			input.dateISO,
			existing.joinUrl,
		);
		return {
			joinUrl: existing.joinUrl,
			zoomMeetingId: existing.zoomMeetingId,
			warning: null,
		};
	}

	const timing = await resolveOccurrenceTiming(
		deps.db,
		input.orgId,
		input.classId,
		input.dateISO,
	);
	if (!timing) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.API_ERROR,
			"Không tìm thấy buổi học để tạo Zoom.",
			404,
		);
	}
	if (timing.isCancelledOrHoliday) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.API_ERROR,
			"Không thể tạo Zoom cho buổi đã hủy hoặc nghỉ lễ.",
			409,
		);
	}

	const windowMs = computeScheduledWindowMs(
		input.dateISO,
		timing.time,
		timing.dur,
	);
	const created = await createMeetingWithPool(deps, {
		meetingInput: {
			topic: buildMeetingTopic(timing.className, timing.topic),
			agenda: buildMeetingAgenda(timing.className, input.dateISO, timing.time),
			dateISO: input.dateISO,
			time: timing.time,
			durMinutes: timing.dur,
		},
		startMs: windowMs.startMs,
		endMs: windowMs.endMs,
	});
	const { joinUrl, meetingId, zoomAccountId, warning, client } = created;
	const nowMs = (deps.now ? deps.now() : new Date()).getTime();

	const saveClaimedMeeting = async (winnerId: string) =>
		deps.db
			.update(classSessionMeeting)
			.set({
				joinUrl,
				zoomMeetingId: meetingId,
				zoomAccountId,
				scheduledStartMs: windowMs.startMs,
				scheduledEndMs: windowMs.endMs,
				...buildMeetingReplacementRecordingPatch(nowMs),
			})
			.where(
				and(
					eq(classSessionMeeting.id, winnerId),
					eq(classSessionMeeting.joinUrl, ""),
				),
			)
			.returning({ id: classSessionMeeting.id });

	const deleteSurplusMeeting = async () => {
		try {
			await client.deleteMeeting(meetingId);
		} catch (err) {
			console.warn("[zoom] delete duplicate meeting failed", {
				classId: input.classId,
				date: input.dateISO,
				err,
			});
		}
	};

	const cleanupAndReturnWinner =
		async (): Promise<SessionZoomCreateResponse> => {
			await deleteSurplusMeeting();
			const [winner] = await deps.db
				.select()
				.from(classSessionMeeting)
				.where(
					and(
						eq(classSessionMeeting.orgId, input.orgId),
						eq(classSessionMeeting.classId, input.classId),
						eq(classSessionMeeting.date, input.dateISO),
					),
				)
				.limit(1);
			if (!winner?.joinUrl) {
				throw new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					"Không thể lưu thông tin Zoom cho buổi học.",
					409,
				);
			}
			await mirrorJoinUrlToSessionRows(
				deps.db,
				input.orgId,
				input.classId,
				input.dateISO,
				winner.joinUrl,
			);
			return {
				joinUrl: winner.joinUrl,
				zoomMeetingId: winner.zoomMeetingId,
				warning: null,
			};
		};

	if (existing) {
		const claimed = await saveClaimedMeeting(existing.id);
		if (claimed.length === 0) {
			return cleanupAndReturnWinner();
		}
	} else {
		try {
			await deps.db.insert(classSessionMeeting).values({
				id: crypto.randomUUID(),
				orgId: input.orgId,
				classId: input.classId,
				date: input.dateISO,
				joinUrl,
				zoomMeetingId: meetingId,
				zoomAccountId,
				scheduledStartMs: windowMs.startMs,
				scheduledEndMs: windowMs.endMs,
				recordingUrl: "",
				recordingStatus: "pending",
			});
		} catch (err) {
			const [winner] = await deps.db
				.select()
				.from(classSessionMeeting)
				.where(
					and(
						eq(classSessionMeeting.orgId, input.orgId),
						eq(classSessionMeeting.classId, input.classId),
						eq(classSessionMeeting.date, input.dateISO),
					),
				)
				.limit(1);
			if (!winner) {
				await deleteSurplusMeeting();
				throw err;
			}
			if (!winner.joinUrl) {
				const claimed = await saveClaimedMeeting(winner.id);
				if (claimed.length === 0) {
					return cleanupAndReturnWinner();
				}
			} else {
				return cleanupAndReturnWinner();
			}
		}
	}

	await mirrorJoinUrlToSessionRows(
		deps.db,
		input.orgId,
		input.classId,
		input.dateISO,
		joinUrl,
	);

	return { joinUrl, zoomMeetingId: meetingId, warning };
}

/**
 * Tạo phòng Zoom thủ công khẩn cấp:
 * - Pre-gate `assertZoomConfiguredForCreate` trước khi force-end.
 * - Pha 1 force-end các phòng đang live trong tầm `reach`.
 * - Pha 2 tạo phòng mới ngay giờ hiện tại VN (`Asia/Ho_Chi_Minh`), mặc định 90 phút.
 * - Không ghi DB lên `class_session_meeting`, `class_session`, hay `lesson`.
 * - Không gọi `DELETE /meetings/{id}`.
 */
export async function forceCreateManualZoomMeeting(
	deps: ZoomServiceDeps,
	input: {
		orgId: string;
		reach: Exclude<ForceEndReach, "session">;
		actorUserId?: string;
		topic?: string;
		durMinutes?: number;
	},
): Promise<ZoomManualResetResponse> {
	await assertZoomConfiguredForCreate(deps);

	const endRes = await forceEndLiveMeetingsAcrossPool(deps, {
		orgId: input.orgId,
		reach: input.reach,
		monotonicNow: deps.monotonicNow,
	});

	const now = deps.now ? deps.now() : new Date();
	const dateISO = vietnamTodayISO(now);
	const time = formatVietnamTimeHHMM(now);
	const [, mm = "01", dd = "01"] = dateISO.split("-");
	const durMinutes = input.durMinutes ?? ZOOM_MANUAL_DEFAULT_DURATION;
	const defaultTopic = `Phòng học Zoom thủ công — ${dd}/${mm} ${time}`;
	const trimmedTopic = input.topic?.trim();
	const topic = trimmedTopic
		? trimmedTopic.slice(0, ZOOM_MANUAL_TOPIC_MAX)
		: defaultTopic;
	const startMs = now.getTime();
	const endMs = startMs + durMinutes * 60_000;

	const created = await createMeetingWithPool(deps, {
		meetingInput: {
			topic,
			agenda: `Phòng học Zoom tạo thủ công lúc ${time} ngày ${dd}/${mm}`,
			dateISO,
			time,
			durMinutes,
		},
		startMs,
		endMs,
	});

	const warnings = [
		...endRes.warnings,
		...(created.warning ? [created.warning] : []),
	];
	const warning = warnings.length > 0 ? warnings.join(" ") : null;

	console.info("[zoom] manual reset completed", {
		orgId: input.orgId,
		userId: input.actorUserId ?? null,
		entryPoint: "manual-reset",
		endedMeetingsCount: endRes.endedMeetingsCount,
		scopeMissing: endRes.scopeMissing,
		failedAccountCount: endRes.failedAccountCount,
	});

	return {
		joinUrl: created.joinUrl,
		zoomMeetingId: created.meetingId,
		topic,
		endedMeetingsCount: endRes.endedMeetingsCount,
		warning,
		...(warnings.length > 0 ? { warnings } : {}),
		...(endRes.scopeMissing ? { scopeMissing: true } : {}),
		...(endRes.outOfScopeLiveCount > 0
			? { outOfScopeLiveCount: endRes.outOfScopeLiveCount }
			: {}),
	};
}

/**
 * Force-end các phòng live trong tầm `reach` và tạo lại Zoom mới cho một buổi học cụ thể:
 * - Chặn 404 khi buổi không tồn tại và 409 khi `cancelled`/`holiday` trước khi chạm Zoom API.
 * - Pre-gate `assertZoomConfiguredForCreate`.
 * - Không gọi `DELETE /meetings/{id}` (tránh mất cloud recording).
 * - Cập nhật nguyên tử `class_session_meeting` (bảo toàn 100% R2 còn hạn + đóng TD-25)
 *   và mirror `joinUrl` mới vào `class_session.zoom` / `lesson.zoom`.
 */
export async function forceResetSessionZoomMeeting(
	deps: ZoomServiceDeps,
	input: {
		orgId: string;
		classId: string;
		dateISO: string;
		reach: ForceEndReach;
		actorUserId?: string;
	},
): Promise<ZoomManualResetResponse> {
	const timing = await resolveOccurrenceTiming(
		deps.db,
		input.orgId,
		input.classId,
		input.dateISO,
	);
	if (!timing) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.API_ERROR,
			"Không tìm thấy buổi học để tạo lại Zoom.",
			404,
		);
	}
	if (timing.isCancelledOrHoliday) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.API_ERROR,
			"Không thể tạo lại Zoom cho buổi đã hủy hoặc nghỉ lễ.",
			409,
		);
	}

	await assertZoomConfiguredForCreate(deps);

	const [existing] = await deps.db
		.select()
		.from(classSessionMeeting)
		.where(
			and(
				eq(classSessionMeeting.orgId, input.orgId),
				eq(classSessionMeeting.classId, input.classId),
				eq(classSessionMeeting.date, input.dateISO),
			),
		)
		.limit(1);

	const endRes = await forceEndLiveMeetingsAcrossPool(deps, {
		orgId: input.orgId,
		reach: input.reach,
		targetMeeting: existing?.zoomMeetingId
			? {
					zoomMeetingId: existing.zoomMeetingId,
					zoomAccountId: existing.zoomAccountId,
				}
			: null,
		monotonicNow: deps.monotonicNow,
	});

	const windowMs = computeScheduledWindowMs(
		input.dateISO,
		timing.time,
		timing.dur,
	);
	const topic = buildMeetingTopic(timing.className, timing.topic);
	const created = await createMeetingWithPool(deps, {
		meetingInput: {
			topic,
			agenda: buildMeetingAgenda(timing.className, input.dateISO, timing.time),
			dateISO: input.dateISO,
			time: timing.time,
			durMinutes: timing.dur,
		},
		startMs: windowMs.startMs,
		endMs: windowMs.endMs,
		excludeMeetingRowId: existing?.id,
	});

	const nowMs = (deps.now ? deps.now() : new Date()).getTime();
	const updateRowAtomic = async (rowId: string) => {
		await deps.db
			.update(classSessionMeeting)
			.set({
				joinUrl: created.joinUrl,
				zoomMeetingId: created.meetingId,
				zoomAccountId: created.zoomAccountId,
				scheduledStartMs: windowMs.startMs,
				scheduledEndMs: windowMs.endMs,
				...buildMeetingReplacementRecordingPatch(nowMs),
			})
			.where(
				and(
					eq(classSessionMeeting.id, rowId),
					eq(classSessionMeeting.orgId, input.orgId),
				),
			);
	};

	if (existing) {
		await updateRowAtomic(existing.id);
	} else {
		try {
			await deps.db.insert(classSessionMeeting).values({
				id: crypto.randomUUID(),
				orgId: input.orgId,
				classId: input.classId,
				date: input.dateISO,
				joinUrl: created.joinUrl,
				zoomMeetingId: created.meetingId,
				zoomAccountId: created.zoomAccountId,
				scheduledStartMs: windowMs.startMs,
				scheduledEndMs: windowMs.endMs,
				recordingUrl: "",
				recordingStatus: "pending",
			});
		} catch (err) {
			const [raced] = await deps.db
				.select({ id: classSessionMeeting.id })
				.from(classSessionMeeting)
				.where(
					and(
						eq(classSessionMeeting.orgId, input.orgId),
						eq(classSessionMeeting.classId, input.classId),
						eq(classSessionMeeting.date, input.dateISO),
					),
				)
				.limit(1);
			if (!raced) {
				throw err;
			}
			await updateRowAtomic(raced.id);
		}
	}

	await mirrorJoinUrlToSessionRows(
		deps.db,
		input.orgId,
		input.classId,
		input.dateISO,
		created.joinUrl,
	);

	const warnings = [
		...endRes.warnings,
		...(created.warning ? [created.warning] : []),
	];
	const warning = warnings.length > 0 ? warnings.join(" ") : null;

	console.info("[zoom] session reset completed", {
		orgId: input.orgId,
		userId: input.actorUserId ?? null,
		entryPoint: "session-reset",
		classId: input.classId,
		dateISO: input.dateISO,
		endedMeetingsCount: endRes.endedMeetingsCount,
		scopeMissing: endRes.scopeMissing,
		failedAccountCount: endRes.failedAccountCount,
	});

	return {
		joinUrl: created.joinUrl,
		zoomMeetingId: created.meetingId,
		topic,
		endedMeetingsCount: endRes.endedMeetingsCount,
		warning,
		...(warnings.length > 0 ? { warnings } : {}),
		...(endRes.scopeMissing ? { scopeMissing: true } : {}),
		...(endRes.outOfScopeLiveCount > 0
			? { outOfScopeLiveCount: endRes.outOfScopeLiveCount }
			: {}),
	};
}

function isDailyQuotaError(err: unknown): boolean {
	return (
		err instanceof ZoomIntegrationError &&
		err.code === ZOOM_ERROR_CODES.RATE_LIMITED
	);
}

function isFatalZoomConfigError(err: unknown): boolean {
	return (
		err instanceof ZoomIntegrationError &&
		err.code === ZOOM_ERROR_CODES.INVALID_CONFIG
	);
}

export async function autoProvisionMeetingsForNewClass(
	deps: ZoomServiceDeps,
	input: {
		orgId: string;
		classId: string;
		mode: string;
		schedule: string;
		startDate: string;
		sessionsTotal: number;
	},
): Promise<void> {
	if (input.mode !== "Online") return;
	const occurrences = deriveScheduledOccurrences(input).slice(
		0,
		MAX_AUTO_PROVISION_ON_CREATE,
	);
	for (const occ of occurrences) {
		try {
			await ensureSessionMeeting(deps, {
				orgId: input.orgId,
				classId: input.classId,
				dateISO: occ.date,
			});
		} catch (err) {
			if (
				err instanceof ZoomIntegrationError &&
				err.code === ZOOM_ERROR_CODES.NOT_CONFIGURED
			) {
				// Chưa cấu hình Zoom — dừng ngay không lặp vô ích.
				return;
			}
			if (isFatalZoomConfigError(err)) {
				console.warn(
					"[zoom] auto-provision stopped: invalid Zoom configuration",
					{
						classId: input.classId,
						date: occ.date,
					},
				);
				return;
			}
			if (isDailyQuotaError(err)) {
				console.warn("[zoom] auto-provision stopped: Zoom quota reached", {
					classId: input.classId,
					date: occ.date,
				});
				return;
			}
			console.warn("[zoom] auto-provision session failed", {
				classId: input.classId,
				date: occ.date,
				err,
			});
		}
	}
}

export async function bulkCreateMeetingsForClass(
	deps: ZoomServiceDeps,
	input: {
		orgId: string;
		classId: string;
	},
): Promise<ClassZoomBulkCreateResponse> {
	const [cls] = await deps.db
		.select({
			id: classTable.id,
			schedule: classTable.schedule,
			startDate: classTable.startDate,
			sessionsTotal: classTable.sessionsTotal,
			schedulingMode: classTable.schedulingMode,
		})
		.from(classTable)
		.where(
			and(eq(classTable.id, input.classId), eq(classTable.orgId, input.orgId)),
		)
		.limit(1);

	if (!cls) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.API_ERROR,
			"Không tìm thấy lớp học.",
			404,
		);
	}

	const [csRows, lessonRows, existingMeetings] = await Promise.all([
		deps.db
			.select({ date: classSession.date, zoom: classSession.zoom })
			.from(classSession)
			.where(
				and(
					eq(classSession.orgId, input.orgId),
					eq(classSession.classId, input.classId),
				),
			),
		deps.db
			.select({
				date: lesson.date,
				status: lesson.status,
				attendance: lesson.attendance,
				zoom: lesson.zoom,
			})
			.from(lesson)
			.where(
				and(eq(lesson.orgId, input.orgId), eq(lesson.classId, input.classId)),
			),
		deps.db
			.select({
				date: classSessionMeeting.date,
				joinUrl: classSessionMeeting.joinUrl,
			})
			.from(classSessionMeeting)
			.where(
				and(
					eq(classSessionMeeting.orgId, input.orgId),
					eq(classSessionMeeting.classId, input.classId),
				),
			),
	]);

	const candidateDates = new Set<string>();
	const existingZoomDates = new Set<string>();
	const inactiveDates = new Set<string>();

	for (const m of existingMeetings) {
		if (m.joinUrl) existingZoomDates.add(m.date);
	}
	for (const cs of csRows) {
		candidateDates.add(cs.date);
		if (cs.zoom) existingZoomDates.add(cs.date);
	}
	const activeByDate = new Map<string, boolean>();
	for (const l of lessonRows) {
		if (!l.date) continue;
		candidateDates.add(l.date);
		if (l.zoom) existingZoomDates.add(l.date);
		const isActive =
			l.status !== "cancelled" &&
			l.status !== "holiday" &&
			!(l.status === "absent" && l.attendance === "excused_shift");
		activeByDate.set(l.date, (activeByDate.get(l.date) ?? false) || isActive);
	}
	for (const [d, hasActive] of activeByDate) {
		if (!hasActive) inactiveDates.add(d);
	}
	if (candidateDates.size === 0 && cls.schedulingMode !== "manual") {
		for (const occ of deriveScheduledOccurrences(cls)) {
			candidateDates.add(occ.date);
		}
	}

	const sortedDates = [...candidateDates].sort((a, b) => a.localeCompare(b));
	let created = 0;
	let skipped = 0;
	let failed = 0;
	const errors: Array<{ date: string; message: string }> = [];

	// Kiểm tra cấu hình Zoom một lần ngay đầu để trả 503 gọn thay vì lỗi từng buổi.
	await assertZoomConfiguredForCreate(deps);

	let stopRemaining = false;
	for (const dateISO of sortedDates) {
		if (stopRemaining) {
			skipped += 1;
			continue;
		}
		if (existingZoomDates.has(dateISO) || inactiveDates.has(dateISO)) {
			skipped += 1;
			continue;
		}
		if (created >= MAX_BULK_CREATE_PER_CALL) {
			skipped += 1;
			continue;
		}
		try {
			await ensureSessionMeeting(deps, {
				orgId: input.orgId,
				classId: input.classId,
				dateISO,
			});
			created += 1;
		} catch (err) {
			failed += 1;
			errors.push({
				date: dateISO,
				message: err instanceof Error ? err.message : "Lỗi tạo Zoom",
			});
			if (isDailyQuotaError(err) || isFatalZoomConfigError(err)) {
				stopRemaining = true;
			}
		}
	}

	return { created, skipped, failed, errors };
}

export async function deleteZoomMeetingBestEffort(
	deps: ZoomServiceDeps,
	zoomMeetingId: string,
	context: { classId: string; date: string; zoomAccountId?: string | null },
): Promise<void> {
	try {
		const client = await resolveZoomClientForMeeting(
			deps,
			context.zoomAccountId,
		);
		if (!client) return;
		await client.deleteMeeting(zoomMeetingId);
	} catch (err) {
		console.warn("[zoom] deleteMeeting failed", { ...context, err });
	}
}

export async function syncZoomOnSessionEdit(
	deps: ZoomServiceDeps,
	input: {
		orgId: string;
		classId: string;
		oldDateISO: string;
		newDateISO: string;
		time?: string;
		dur?: number;
		topic?: string;
		zoom?: string;
	},
): Promise<void> {
	const now = deps.now ? deps.now() : new Date();
	const nowMs = now.getTime();
	const [meeting] = await deps.db
		.select()
		.from(classSessionMeeting)
		.where(
			and(
				eq(classSessionMeeting.orgId, input.orgId),
				eq(classSessionMeeting.classId, input.classId),
				eq(classSessionMeeting.date, input.oldDateISO),
			),
		)
		.limit(1);

	if (!meeting) return;

	const updatePatch: Partial<typeof classSessionMeeting.$inferInsert> = {};
	if (input.oldDateISO !== input.newDateISO) {
		const [target] = await deps.db
			.select()
			.from(classSessionMeeting)
			.where(
				and(
					eq(classSessionMeeting.orgId, input.orgId),
					eq(classSessionMeeting.classId, input.classId),
					eq(classSessionMeeting.date, input.newDateISO),
				),
			)
			.limit(1);
		if (target && hasLiveR2Recording(target, now)) {
			console.warn(
				"[zoom] refused to overwrite live R2 recording on session move",
				{
					classId: input.classId,
					oldDateISO: input.oldDateISO,
					newDateISO: input.newDateISO,
				},
			);
			return;
		}
		const deletedTargets = await deps.db
			.delete(classSessionMeeting)
			.where(
				and(
					eq(classSessionMeeting.orgId, input.orgId),
					eq(classSessionMeeting.classId, input.classId),
					eq(classSessionMeeting.date, input.newDateISO),
					ne(classSessionMeeting.id, meeting.id),
					nonLiveR2RecordingSql(nowMs),
					sql`EXISTS (SELECT 1 FROM ${classSessionMeeting} src WHERE src.id = ${meeting.id} AND src.date = ${input.oldDateISO})`,
				),
			)
			.returning({
				id: classSessionMeeting.id,
				zoomMeetingId: classSessionMeeting.zoomMeetingId,
				zoomAccountId: classSessionMeeting.zoomAccountId,
				recordingStorageKey: classSessionMeeting.recordingStorageKey,
			});
		if (deletedTargets.length === 0) {
			const [racedTarget] = await deps.db
				.select({ id: classSessionMeeting.id })
				.from(classSessionMeeting)
				.where(
					and(
						eq(classSessionMeeting.orgId, input.orgId),
						eq(classSessionMeeting.classId, input.classId),
						eq(classSessionMeeting.date, input.newDateISO),
						ne(classSessionMeeting.id, meeting.id),
					),
				)
				.limit(1);
			if (racedTarget) {
				console.warn(
					"[zoom] refused to overwrite raced live R2 recording on session move",
					{
						classId: input.classId,
						oldDateISO: input.oldDateISO,
						newDateISO: input.newDateISO,
					},
				);
				return;
			}
		}
		for (const dt of deletedTargets) {
			if (dt.zoomMeetingId) {
				await deleteZoomMeetingBestEffort(deps, dt.zoomMeetingId, {
					classId: input.classId,
					date: input.newDateISO,
					zoomAccountId: dt.zoomAccountId,
				});
			}
			if (dt.recordingStorageKey) {
				await deleteRecordingObjectBestEffort(
					deps.recordingStore,
					dt.recordingStorageKey,
					{
						classId: input.classId,
						date: input.newDateISO,
						reason: "session-move-overwrite",
					},
					deps.runInBackground,
				);
			}
		}
		updatePatch.date = input.newDateISO;
	}
	let detachedFromSystemMeeting = false;
	const hasStoredOrExpiredRecording =
		Boolean(meeting.recordingStorageKey) ||
		meeting.recordingStatus === "expired";
	if (input.zoom !== undefined && input.zoom !== meeting.joinUrl) {
		updatePatch.joinUrl = input.zoom;
		if (meeting.zoomMeetingId) {
			// Link do giáo viên tự nhập thay thế meeting hệ thống: xoá meeting cũ
			// để không mồ côi và cron không theo dõi nhầm.
			await deleteZoomMeetingBestEffort(deps, meeting.zoomMeetingId, {
				classId: input.classId,
				date: input.oldDateISO,
				zoomAccountId: meeting.zoomAccountId,
			});
			updatePatch.zoomMeetingId = null;
			updatePatch.zoomAccountId = null;
			updatePatch.scheduledStartMs = null;
			updatePatch.scheduledEndMs = null;
			updatePatch.recordingZoomTrashNextRetryAt = null;
			if (!hasStoredOrExpiredRecording) {
				updatePatch.recordingStatus = meeting.recordingUrl ? "ready" : "none";
			}
			detachedFromSystemMeeting = true;
		} else if (
			input.zoom === "" &&
			!meeting.recordingUrl &&
			!hasStoredOrExpiredRecording
		) {
			updatePatch.recordingStatus = "none";
		}
	}
	if (Object.keys(updatePatch).length > 0) {
		await deps.db
			.update(classSessionMeeting)
			.set(updatePatch)
			.where(eq(classSessionMeeting.id, meeting.id));
	}

	if (!meeting.zoomMeetingId || detachedFromSystemMeeting) return;

	const timing = await resolveOccurrenceTiming(
		deps.db,
		input.orgId,
		input.classId,
		input.newDateISO,
	);
	if (!timing) return;

	const time = input.time ?? timing.time;
	const durMinutes = input.dur ?? timing.dur;
	const nextWindow = computeScheduledWindowMs(
		input.newDateISO,
		time,
		durMinutes,
	);
	if (
		nextWindow.startMs !== meeting.scheduledStartMs ||
		nextWindow.endMs !== meeting.scheduledEndMs
	) {
		await deps.db
			.update(classSessionMeeting)
			.set({
				scheduledStartMs: nextWindow.startMs,
				scheduledEndMs: nextWindow.endMs,
			})
			.where(eq(classSessionMeeting.id, meeting.id));
	}

	try {
		const client = await resolveZoomClientForMeeting(
			deps,
			meeting.zoomAccountId,
		);
		if (!client) return;
		await client.updateMeeting(meeting.zoomMeetingId, {
			topic: buildMeetingTopic(timing.className, input.topic ?? timing.topic),
			agenda: buildMeetingAgenda(timing.className, input.newDateISO, time),
			dateISO: input.newDateISO,
			time,
			durMinutes,
		});
	} catch (err) {
		console.warn("[zoom] updateMeeting failed", {
			classId: input.classId,
			date: input.newDateISO,
			err,
		});
	}
}

export async function syncZoomOnSessionCancelOrDelete(
	deps: ZoomServiceDeps,
	input: {
		orgId: string;
		classId: string;
		dateISO: string;
		deleteMeetingRow?: boolean;
	},
): Promise<void> {
	const now = deps.now ? deps.now() : new Date();
	const nowMs = now.getTime();
	const [meeting] = await deps.db
		.select()
		.from(classSessionMeeting)
		.where(
			and(
				eq(classSessionMeeting.orgId, input.orgId),
				eq(classSessionMeeting.classId, input.classId),
				eq(classSessionMeeting.date, input.dateISO),
			),
		)
		.limit(1);

	if (!meeting) return;

	if (meeting.zoomMeetingId) {
		try {
			const client = await resolveZoomClientForMeeting(
				deps,
				meeting.zoomAccountId,
			);
			if (client) {
				await client.deleteMeeting(meeting.zoomMeetingId);
			}
		} catch (err) {
			console.warn("[zoom] deleteMeeting failed", {
				classId: input.classId,
				date: input.dateISO,
				err,
			});
		}
	}

	const softDetach = async () => {
		await deps.db
			.update(classSessionMeeting)
			.set({
				zoomMeetingId: null,
				zoomAccountId: null,
				scheduledStartMs: null,
				scheduledEndMs: null,
				joinUrl: "",
				recordingZoomTrashNextRetryAt: null,
				recordingStatus: sql`CASE WHEN ${classSessionMeeting.recordingStorageKey} IS NOT NULL OR ${classSessionMeeting.recordingStatus} = 'expired' THEN ${classSessionMeeting.recordingStatus} WHEN ${classSessionMeeting.recordingUrl} != '' THEN 'ready' ELSE 'none' END`,
			})
			.where(eq(classSessionMeeting.id, meeting.id));
		await mirrorJoinUrlToSessionRows(
			deps.db,
			input.orgId,
			input.classId,
			input.dateISO,
			"",
		);
	};

	if (!input.deleteMeetingRow || hasLiveR2Recording(meeting, now)) {
		await softDetach();
		return;
	}

	const deleted = await deps.db
		.delete(classSessionMeeting)
		.where(
			and(eq(classSessionMeeting.id, meeting.id), nonLiveR2RecordingSql(nowMs)),
		)
		.returning({
			id: classSessionMeeting.id,
			recordingStorageKey: classSessionMeeting.recordingStorageKey,
		});
	if (deleted.length === 0) {
		// Race: video R2 còn hạn vừa được commit giữa lúc đọc và xoá → soft-detach để giữ nguyên.
		await softDetach();
		return;
	}
	const deletedKey = deleted[0]?.recordingStorageKey;
	if (deletedKey) {
		await deleteRecordingObjectBestEffort(
			deps.recordingStore,
			deletedKey,
			{
				classId: input.classId,
				date: input.dateISO,
				reason: "session-delete",
			},
			deps.runInBackground,
		);
	}
}

export interface ZoomRescheduleMovedMeeting {
	zoomMeetingId: string;
	zoomAccountId?: string | null;
	newDateISO: string;
	time: string;
	dur: number;
	topic: string;
}

export interface ZoomRescheduleDeletedMeeting {
	zoomMeetingId: string;
	zoomAccountId?: string | null;
	dateISO: string;
}

export interface ZoomRescheduleSyncPlan {
	movedMeetings: ZoomRescheduleMovedMeeting[];
	deletedZoomMeetingIds: ZoomRescheduleDeletedMeeting[];
	deletedRecordingKeys?: string[];
}

/**
 * Đồng bộ hàng loạt phòng Zoom sau khi batch đổi ngày khai giảng đã commit DB:
 * gọi trực tiếp `deleteMeeting` / `updateMeeting` theo danh sách kết quả cuối,
 * tránh xóa nhầm đích khi lịch mới gối đè lên các ngày lịch cũ.
 */
export async function syncZoomMeetingsAfterReschedule(
	deps: ZoomServiceDeps,
	input: {
		orgId: string;
		classId: string;
		className: string;
		plan: ZoomRescheduleSyncPlan;
	},
): Promise<void> {
	for (const deleted of input.plan.deletedZoomMeetingIds) {
		await deleteZoomMeetingBestEffort(deps, deleted.zoomMeetingId, {
			classId: input.classId,
			date: deleted.dateISO,
			zoomAccountId: deleted.zoomAccountId,
		});
	}

	if (input.plan.movedMeetings.length === 0) return;

	const clientCache = new Map<string, ZoomClient | null>();
	const getClientForMoved = async (
		zoomAccountId: string | null | undefined,
	): Promise<ZoomClient | null> => {
		const cacheKey = zoomAccountId ?? "__env__";
		if (clientCache.has(cacheKey)) {
			return clientCache.get(cacheKey) ?? null;
		}
		try {
			const resolved = await resolveZoomClientForMeeting(deps, zoomAccountId);
			clientCache.set(cacheKey, resolved);
			return resolved;
		} catch (err) {
			console.warn("[zoom] reschedule sync skipped: client unavailable", {
				classId: input.classId,
				zoomAccountId,
				err,
			});
			clientCache.set(cacheKey, null);
			return null;
		}
	};

	for (const moved of input.plan.movedMeetings) {
		const nextWindow = computeScheduledWindowMs(
			moved.newDateISO,
			moved.time,
			moved.dur,
		);
		await deps.db
			.update(classSessionMeeting)
			.set({
				scheduledStartMs: nextWindow.startMs,
				scheduledEndMs: nextWindow.endMs,
			})
			.where(
				and(
					eq(classSessionMeeting.orgId, input.orgId),
					eq(classSessionMeeting.classId, input.classId),
					eq(classSessionMeeting.date, moved.newDateISO),
					eq(classSessionMeeting.zoomMeetingId, moved.zoomMeetingId),
				),
			);
		const client = await getClientForMoved(moved.zoomAccountId);
		if (!client) continue;
		try {
			await client.updateMeeting(moved.zoomMeetingId, {
				topic: buildMeetingTopic(input.className, moved.topic),
				agenda: buildMeetingAgenda(
					input.className,
					moved.newDateISO,
					moved.time,
				),
				dateISO: moved.newDateISO,
				time: moved.time,
				durMinutes: moved.dur,
			});
		} catch (err) {
			console.warn("[zoom] updateMeeting after reschedule failed", {
				classId: input.classId,
				date: moved.newDateISO,
				zoomMeetingId: moved.zoomMeetingId,
				err,
			});
		}
	}
}

export async function syncRecordingForOccurrence(
	deps: ZoomServiceDeps,
	input: {
		orgId: string;
		classId: string;
		dateISO: string;
		cachedClient?: ZoomClient;
		trigger?: "manual" | "cron";
		sessionEndMs?: number;
		skipTrash?: boolean;
	},
): Promise<SessionRecordingSyncResponse> {
	const [meeting] = await deps.db
		.select()
		.from(classSessionMeeting)
		.where(
			and(
				eq(classSessionMeeting.orgId, input.orgId),
				eq(classSessionMeeting.classId, input.classId),
				eq(classSessionMeeting.date, input.dateISO),
			),
		)
		.limit(1);

	if (!meeting?.zoomMeetingId) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.API_ERROR,
			"Buổi học này chưa có Zoom meeting được tạo qua hệ thống.",
			404,
		);
	}

	const client =
		input.cachedClient ??
		(await resolveZoomClientForMeeting(deps, meeting.zoomAccountId));
	if (!client) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.NOT_CONFIGURED,
			"Chưa cấu hình tài khoản Zoom cho buổi học này.",
			503,
		);
	}
	const now = deps.now ? deps.now() : new Date();
	const trigger = input.trigger ?? "manual";
	const reupTimeoutMs = deps.reupTimeoutMs ?? ZOOM_REUP_TOTAL_TIMEOUT_MS;
	const oldKeyExpired = isStorageExpired(
		meeting.recordingStorageKey,
		meeting.recordingExpiresAt,
		now,
	);

	// Đã lưu sẵn trên R2 và chưa hết hạn 90 ngày → trả ngay trạng thái R2, đồng thời thử dọn lại Zoom Trash nếu đang pending/failed.
	if (meeting.recordingStorageKey && !oldKeyExpired) {
		let trashStatus = normalizeTrashStatus(meeting.recordingZoomTrashStatus);
		if (
			!input.skipTrash &&
			(trashStatus === "pending" || trashStatus === "failed")
		) {
			trashStatus = (
				await tryTrashZoomRecording(deps.db, client, {
					rowId: meeting.id,
					targetId: meeting.recordingZoomMeetingUuid ?? meeting.zoomMeetingId,
					expectedStorageKey: meeting.recordingStorageKey,
					currentAttempts: meeting.recordingZoomTrashAttempts,
					recordingUploadedAt: meeting.recordingUploadedAt,
					recordingExpiresAt: meeting.recordingExpiresAt,
					now,
				})
			).status;
		}
		const isPartialR2 = Boolean(meeting.recordingPartial);
		return {
			status: "ready",
			recordingUrl: isPartialR2 ? meeting.recordingUrl : "",
			recordingPassword: isPartialR2
				? (meeting.recordingPassword ?? null)
				: null,
			recordingSource: "r2",
			hasRecordingVideo: true,
			recordingExpiresAt: meeting.recordingExpiresAt
				? meeting.recordingExpiresAt.toISOString()
				: null,
			recordingZoomTrashStatus: trashStatus,
			recordingPartial: isPartialR2,
			syncedAt: (meeting.recordingSyncedAt ?? now).toISOString(),
			message: isPartialR2 ? PARTIAL_RECORDING_MESSAGE : null,
		};
	}

	// Lease đang còn hiệu lực (< 3 phút): không tải lại trùng lặp.
	if (isActiveLease(meeting.recordingReupLeaseUntil, now)) {
		return formatSyncRowResponse(meeting, now, REUP_IN_PROGRESS_MESSAGE);
	}

	// CAS lạc quan theo snapshot trạng thái recording đã đọc ở đầu lượt sync:
	// ngăn mọi lệnh ghi đè bản ghi vừa bị sửa đồng thời bởi luồng sync khác hoặc PUT /recording (link tay).
	const expectedPreClaimState = and(
		eq(classSessionMeeting.id, meeting.id),
		meeting.recordingStorageKey === null
			? isNull(classSessionMeeting.recordingStorageKey)
			: eq(
					classSessionMeeting.recordingStorageKey,
					meeting.recordingStorageKey,
				),
		eq(classSessionMeeting.recordingStatus, meeting.recordingStatus),
		eq(classSessionMeeting.recordingUrl, meeting.recordingUrl),
		meeting.recordingSyncedAt === null
			? isNull(classSessionMeeting.recordingSyncedAt)
			: eq(classSessionMeeting.recordingSyncedAt, meeting.recordingSyncedAt),
		or(
			isNull(classSessionMeeting.recordingReupLeaseUntil),
			lte(classSessionMeeting.recordingReupLeaseUntil, now),
		),
	);

	// Nếu lượt thử cron trước (lần thứ 3) bị runtime kill giữa chừng và nay lease đã hết hạn:
	// chỉ gọi getRecording() nhẹ để lưu link Zoom fallback, tuyệt đối không tải lại MP4.
	if (
		trigger === "cron" &&
		meeting.recordingReupAttempts >= MAX_CRON_REUP_ATTEMPTS
	) {
		const lightRec = await client.getRecording(meeting.zoomMeetingId);
		const fallbackPatch =
			lightRec.status === "ready"
				? {
						recordingUrl: lightRec.shareUrl,
						recordingPassword: lightRec.password,
						recordingStatus: "failed" as const,
						recordingError: REUP_EXHAUSTED_MESSAGE,
						recordingSyncedAt: now,
						recordingStorageKey: null,
						recordingSizeBytes: null,
						recordingMimeType: null,
						recordingUploadedAt: null,
						recordingExpiresAt: null,
						recordingZoomTrashStatus: "none" as const,
						recordingZoomTrashAttempts: 0,
						recordingZoomTrashNextRetryAt: null,
						recordingPartial: false,
						recordingZoomMeetingUuid: null,
						recordingReupLeaseUntil: null,
						recordingNextRetryAt: null,
					}
				: {
						recordingStatus: "failed" as const,
						recordingError: REUP_EXHAUSTED_MESSAGE,
						recordingSyncedAt: now,
						recordingZoomTrashNextRetryAt: null,
						recordingReupLeaseUntil: null,
						recordingNextRetryAt: null,
					};
		const claimedExhausted = await deps.db
			.update(classSessionMeeting)
			.set(fallbackPatch)
			.where(expectedPreClaimState)
			.returning({ id: classSessionMeeting.id });
		if (claimedExhausted.length === 0) {
			return readWinnerSyncResponse(deps.db, meeting.id, now);
		}
		if (oldKeyExpired && meeting.recordingStorageKey) {
			await deleteRecordingObjectBestEffort(
				deps.recordingStore,
				meeting.recordingStorageKey,
				{ id: meeting.id, reason: "exhausted-replaced-expired-recording" },
				deps.runInBackground,
			);
		}
		const fallbackUrl =
			lightRec.status === "ready" ? lightRec.shareUrl : meeting.recordingUrl;
		const fallbackPassword =
			lightRec.status === "ready"
				? lightRec.password
				: meeting.recordingPassword;
		return {
			status: "failed",
			recordingUrl: fallbackUrl,
			recordingPassword: fallbackPassword,
			recordingSource: fallbackUrl ? "external" : null,
			hasRecordingVideo: false,
			recordingExpiresAt: null,
			recordingZoomTrashStatus: "none",
			recordingPartial: false,
			syncedAt: now.toISOString(),
			message: REUP_EXHAUSTED_MESSAGE,
		};
	}

	const rec = await client.getRecording(meeting.zoomMeetingId);

	if (rec.status !== "ready") {
		if (oldKeyExpired && meeting.recordingStorageKey) {
			const claimedExpired = await deps.db
				.update(classSessionMeeting)
				.set({
					recordingStorageKey: null,
					recordingSizeBytes: null,
					recordingMimeType: null,
					recordingStatus: "expired",
					recordingUrl: "",
					recordingPassword: null,
					recordingError: null,
					recordingZoomTrashNextRetryAt: null,
					recordingPartial: false,
					recordingZoomMeetingUuid: null,
					recordingReupAttempts: 0,
					recordingReupLeaseUntil: null,
					recordingNextRetryAt: null,
					recordingSyncedAt: now,
				})
				.where(expectedPreClaimState)
				.returning({ id: classSessionMeeting.id });
			if (claimedExpired.length === 0) {
				return readWinnerSyncResponse(deps.db, meeting.id, now);
			}
			await deleteRecordingObjectBestEffort(
				deps.recordingStore,
				meeting.recordingStorageKey,
				{ id: meeting.id, reason: "sync-found-expired" },
				deps.runInBackground,
			);
			return {
				status: "expired",
				recordingUrl: "",
				recordingPassword: null,
				recordingSource: null,
				hasRecordingVideo: false,
				recordingExpiresAt: meeting.recordingExpiresAt
					? meeting.recordingExpiresAt.toISOString()
					: null,
				recordingZoomTrashStatus: normalizeTrashStatus(
					meeting.recordingZoomTrashStatus,
				),
				recordingPartial: false,
				syncedAt: now.toISOString(),
				message: "Recording đã hết hạn lưu trữ (90 ngày).",
			};
		}

		if (meeting.recordingStatus === "expired" && rec.status === "missing") {
			return {
				status: "expired",
				recordingUrl: "",
				recordingPassword: null,
				recordingSource: null,
				hasRecordingVideo: false,
				recordingExpiresAt: meeting.recordingExpiresAt
					? meeting.recordingExpiresAt.toISOString()
					: null,
				recordingZoomTrashStatus: normalizeTrashStatus(
					meeting.recordingZoomTrashStatus,
				),
				recordingPartial: false,
				syncedAt: (meeting.recordingSyncedAt ?? now).toISOString(),
				message: "Recording đã hết hạn lưu trữ (90 ngày).",
			};
		}

		const nextPendingRetryAt = computePendingNextRetryAt(
			now.getTime(),
			input.sessionEndMs,
		);
		const claimedPending = await deps.db
			.update(classSessionMeeting)
			.set({
				recordingStatus: "pending",
				recordingError: null,
				recordingSyncedAt: now,
				recordingReupLeaseUntil: null,
				recordingNextRetryAt: nextPendingRetryAt,
			})
			.where(expectedPreClaimState)
			.returning({ id: classSessionMeeting.id });
		if (claimedPending.length === 0) {
			return readWinnerSyncResponse(deps.db, meeting.id, now);
		}

		return {
			status: "pending",
			recordingUrl: meeting.recordingUrl,
			recordingPassword: meeting.recordingPassword,
			recordingSource: meeting.recordingUrl ? "external" : null,
			hasRecordingVideo: false,
			recordingExpiresAt: null,
			recordingZoomTrashStatus: normalizeTrashStatus(
				meeting.recordingZoomTrashStatus,
			),
			recordingPartial: false,
			syncedAt: now.toISOString(),
			message:
				"Recording chưa sẵn sàng trên Zoom. Hệ thống sẽ tiếp tục kiểm tra định kỳ.",
		};
	}

	// Lưu link Zoom dự phòng khi không thể reup lên R2 — TUYỆT ĐỐI KHÔNG gọi Zoom Trash.
	// CAS guard lạc quan đảm bảo luồng lỗi muộn không bao giờ ghi đè bản ghi R2 hoặc link tay vừa commit.
	const saveZoomFallback = async (
		errMsg: string,
		casWhere: ReturnType<typeof and>,
		nextRetryAt: Date | null,
	): Promise<SessionRecordingSyncResponse> => {
		const truncated = errMsg.slice(0, 300);
		const claimedFallback = await deps.db
			.update(classSessionMeeting)
			.set({
				recordingUrl: rec.shareUrl,
				recordingPassword: rec.password,
				recordingStatus: "failed",
				recordingError: truncated,
				recordingSyncedAt: now,
				recordingStorageKey: null,
				recordingSizeBytes: null,
				recordingMimeType: null,
				recordingUploadedAt: null,
				recordingExpiresAt: null,
				recordingZoomTrashStatus: "none",
				recordingZoomTrashAttempts: 0,
				recordingZoomTrashNextRetryAt: null,
				recordingPartial: false,
				recordingZoomMeetingUuid: null,
				recordingReupLeaseUntil: null,
				recordingNextRetryAt: nextRetryAt,
			})
			.where(casWhere)
			.returning({ id: classSessionMeeting.id });

		if (claimedFallback.length === 0) {
			return readWinnerSyncResponse(deps.db, meeting.id, now);
		}

		if (oldKeyExpired && meeting.recordingStorageKey) {
			await deleteRecordingObjectBestEffort(
				deps.recordingStore,
				meeting.recordingStorageKey,
				{ id: meeting.id, reason: "fallback-replaced-expired-recording" },
				deps.runInBackground,
			);
		}

		return {
			status: "failed",
			recordingUrl: rec.shareUrl,
			recordingPassword: rec.password,
			recordingSource: rec.shareUrl ? "external" : null,
			hasRecordingVideo: false,
			recordingExpiresAt: null,
			recordingZoomTrashStatus: "none",
			recordingPartial: false,
			syncedAt: now.toISOString(),
			message: truncated,
		};
	};

	if (!deps.recordingStore) {
		return saveZoomFallback(
			"Chưa cấu hình kho lưu trữ R2 (RECORDINGS); đang tạm dùng link Zoom.",
			expectedPreClaimState,
			new Date(now.getTime() + CRON_FAILED_RETRY_MS),
		);
	}

	if (!rec.primaryFile) {
		return saveZoomFallback(
			"Zoom chưa có file video MP4 để lưu lên R2; đang tạm dùng link Zoom.",
			expectedPreClaimState,
			new Date(now.getTime() + CRON_FAILED_RETRY_MS),
		);
	}

	if (!client.downloadRecordingFile) {
		return saveZoomFallback(
			"Zoom client không hỗ trợ tải file MP4; đang tạm dùng link Zoom.",
			expectedPreClaimState,
			new Date(now.getTime() + CRON_FAILED_RETRY_MS),
		);
	}

	// Claim lease 3 phút + tăng attempts + đặt backoff phòng trường hợp runtime kill giữa lúc tải.
	const nextAttempts = meeting.recordingReupAttempts + 1;
	const claimLeaseUntil = new Date(now.getTime() + REUP_LEASE_MS);
	const backoffMs = REUP_BACKOFF_MS[nextAttempts - 1];
	const claimNextRetryAt =
		nextAttempts >= MAX_CRON_REUP_ATTEMPTS
			? claimLeaseUntil
			: new Date(now.getTime() + (backoffMs ?? CRON_FAILED_RETRY_MS));

	const claimedLease = await deps.db
		.update(classSessionMeeting)
		.set({
			recordingReupAttempts: nextAttempts,
			recordingReupLeaseUntil: claimLeaseUntil,
			recordingNextRetryAt: claimNextRetryAt,
			recordingSyncedAt: now,
		})
		.where(expectedPreClaimState)
		.returning({ id: classSessionMeeting.id });

	if (claimedLease.length === 0) {
		return readWinnerSyncResponse(deps.db, meeting.id, now);
	}

	const expectedPostClaimState = and(
		eq(classSessionMeeting.id, meeting.id),
		meeting.recordingStorageKey === null
			? isNull(classSessionMeeting.recordingStorageKey)
			: eq(
					classSessionMeeting.recordingStorageKey,
					meeting.recordingStorageKey,
				),
		eq(classSessionMeeting.recordingStatus, meeting.recordingStatus),
		eq(classSessionMeeting.recordingUrl, meeting.recordingUrl),
		eq(classSessionMeeting.recordingReupLeaseUntil, claimLeaseUntil),
		eq(classSessionMeeting.recordingReupAttempts, nextAttempts),
	);

	const storageKey = `${input.orgId}/${input.classId}/${input.dateISO}/${crypto.randomUUID()}.mp4`;
	let downloaded: ZoomRecordingDownloadResult;
	let putRes: RecordingPutResult;
	const reupController = new AbortController();
	const reupTimer = setTimeout(
		() =>
			reupController.abort(
				new ZoomIntegrationError(
					ZOOM_ERROR_CODES.API_ERROR,
					"Tải recording từ Zoom quá thời gian chờ.",
					504,
				),
			),
		reupTimeoutMs,
	);
	try {
		downloaded = await client.downloadRecordingFile(
			rec.primaryFile.downloadUrl,
			{ signal: reupController.signal },
		);
		putRes = await deps.recordingStore.putStream(storageKey, downloaded.body, {
			contentType: downloaded.contentType,
			declaredSize: downloaded.contentLength,
			signal: reupController.signal,
		});
	} catch (err) {
		await deps.recordingStore.delete(storageKey).catch(() => {});
		const msg =
			err instanceof Error
				? err.message
				: "Không thể tải video recording từ Zoom lên R2.";
		const fallbackNextRetryAt =
			nextAttempts >= MAX_CRON_REUP_ATTEMPTS
				? null
				: new Date(now.getTime() + (backoffMs ?? CRON_FAILED_RETRY_MS));
		return saveZoomFallback(msg, expectedPostClaimState, fallbackNextRetryAt);
	} finally {
		clearTimeout(reupTimer);
	}

	const commitNow = deps.now ? deps.now() : new Date();
	const expiresAt = new Date(commitNow.getTime() + RECORDING_RETENTION_MS);
	// Chỉ một đoạn được lưu lên R2 → giữ bản gốc + cờ partial cho giáo viên và không Trash.
	const keepZoomOriginal = rec.hasMultipleSegments === true;
	let claimed: Array<{ id: string }>;
	try {
		claimed = await deps.db
			.update(classSessionMeeting)
			.set({
				recordingStorageKey: storageKey,
				recordingSizeBytes: putRes.sizeBytes,
				recordingMimeType: downloaded.contentType,
				recordingUploadedAt: commitNow,
				recordingExpiresAt: expiresAt,
				recordingStatus: "ready",
				recordingUrl: keepZoomOriginal ? rec.shareUrl : "",
				recordingPassword: keepZoomOriginal ? rec.password : null,
				recordingPartial: keepZoomOriginal,
				recordingZoomMeetingUuid: rec.instanceUuid ?? null,
				recordingReupAttempts: 0,
				recordingReupLeaseUntil: null,
				recordingNextRetryAt: null,
				recordingError: null,
				recordingSyncedAt: commitNow,
				recordingZoomTrashStatus: keepZoomOriginal ? "none" : "pending",
				recordingZoomTrashAttempts: 0,
				recordingZoomTrashNextRetryAt: null,
			})
			.where(expectedPostClaimState)
			.returning({ id: classSessionMeeting.id });
	} catch (err) {
		await deps.recordingStore.delete(storageKey).catch(() => {});
		await deps.db
			.update(classSessionMeeting)
			.set({ recordingReupLeaseUntil: null })
			.where(
				and(
					eq(classSessionMeeting.id, meeting.id),
					eq(classSessionMeeting.recordingReupLeaseUntil, claimLeaseUntil),
				),
			)
			.catch(() => {});
		throw err;
	}

	// Thua race đồng thời: xoá bản dư vừa đẩy lên R2 và trả trạng thái của lượt thắng.
	if (claimed.length === 0) {
		await deps.recordingStore.delete(storageKey).catch(() => {});
		return readWinnerSyncResponse(deps.db, meeting.id, commitNow);
	}

	if (
		oldKeyExpired &&
		meeting.recordingStorageKey &&
		meeting.recordingStorageKey !== storageKey
	) {
		await deleteRecordingObjectBestEffort(
			deps.recordingStore,
			meeting.recordingStorageKey,
			{ id: meeting.id, reason: "replaced-expired-recording" },
			deps.runInBackground,
		);
	}

	// Chỉ đưa bản gốc trên Zoom vào Trash SAU KHI R2 + D1 đã commit thành công.
	const finalTrashStatus = keepZoomOriginal
		? "none"
		: input.skipTrash
			? "pending"
			: (
					await tryTrashZoomRecording(deps.db, client, {
						rowId: meeting.id,
						targetId: rec.instanceUuid ?? meeting.zoomMeetingId,
						expectedStorageKey: storageKey,
						currentAttempts: 0,
						recordingUploadedAt: commitNow,
						recordingExpiresAt: expiresAt,
						now: commitNow,
					})
				).status;

	return {
		status: "ready",
		recordingUrl: keepZoomOriginal ? rec.shareUrl : "",
		recordingPassword: keepZoomOriginal ? rec.password : null,
		recordingSource: "r2",
		hasRecordingVideo: true,
		recordingExpiresAt: expiresAt.toISOString(),
		recordingZoomTrashStatus: finalTrashStatus,
		recordingPartial: keepZoomOriginal,
		syncedAt: commitNow.toISOString(),
		message: keepZoomOriginal ? PARTIAL_RECORDING_MESSAGE : null,
	};
}

export interface RecordingSyncCronOptions {
	/** Tuỳ chọn giới hạn toàn bộ truy vấn cron vào một lớp cụ thể (fail-closed khi truyền object thiếu hoặc rỗng `classId`). */
	classId?: string;
}

type RecordingCronScope =
	| { scoped: false }
	| { scoped: true; classId: string | null };

function resolveRecordingCronScope(
	opts?: RecordingSyncCronOptions,
): RecordingCronScope {
	if (opts === undefined) {
		return { scoped: false };
	}
	const trimmed = typeof opts.classId === "string" ? opts.classId.trim() : "";
	return { scoped: true, classId: trimmed.length > 0 ? trimmed : null };
}

export async function runRecordingExpiryCron(
	deps: {
		db: Db;
		recordingStore?: RecordingStore;
		now?: () => Date;
	},
	opts?: RecordingSyncCronOptions,
): Promise<{ expired: number; failed: number }> {
	const scope = resolveRecordingCronScope(opts);
	if (scope.scoped && scope.classId === null) {
		return { expired: 0, failed: 0 };
	}
	const classFilter =
		scope.scoped && scope.classId !== null
			? [eq(classSessionMeeting.classId, scope.classId)]
			: [];
	const now = deps.now ? deps.now() : new Date();
	const rows = await deps.db
		.select({
			id: classSessionMeeting.id,
			recordingStorageKey: classSessionMeeting.recordingStorageKey,
		})
		.from(classSessionMeeting)
		.where(
			and(
				...classFilter,
				isNotNull(classSessionMeeting.recordingStorageKey),
				lte(classSessionMeeting.recordingExpiresAt, now),
			),
		)
		.orderBy(asc(classSessionMeeting.recordingExpiresAt))
		.limit(MAX_CRON_EXPIRE_SWEEP_PER_TICK);

	let expired = 0;
	let failed = 0;

	for (const row of rows) {
		const key = row.recordingStorageKey;
		if (!key) continue;
		if (deps.recordingStore) {
			try {
				await deps.recordingStore.delete(key);
			} catch (err) {
				failed += 1;
				console.warn("[zoom] delete expired recording object failed", {
					id: row.id,
					key,
					err,
				});
				continue;
			}
		}
		const updated = await deps.db
			.update(classSessionMeeting)
			.set({
				recordingStorageKey: null,
				recordingSizeBytes: null,
				recordingMimeType: null,
				recordingStatus: "expired",
				recordingUrl: "",
				recordingPassword: null,
				recordingError: null,
				recordingZoomTrashNextRetryAt: null,
				recordingPartial: false,
				recordingZoomMeetingUuid: null,
				recordingReupAttempts: 0,
				recordingReupLeaseUntil: null,
				recordingNextRetryAt: null,
			})
			.where(
				and(
					eq(classSessionMeeting.id, row.id),
					eq(classSessionMeeting.recordingStorageKey, key),
				),
			)
			.returning({ id: classSessionMeeting.id });
		if (updated.length > 0) {
			expired += 1;
		}
	}

	return { expired, failed };
}

export interface RecordingSyncCronResult {
	checked: number;
	updated: number;
	failed: number;
	expired: number;
	trashed: number;
}

export async function runRecordingSyncCron(
	deps: ZoomServiceDeps,
	opts?: RecordingSyncCronOptions,
): Promise<RecordingSyncCronResult> {
	const scope = resolveRecordingCronScope(opts);
	if (scope.scoped && scope.classId === null) {
		return {
			checked: 0,
			updated: 0,
			failed: 0,
			expired: 0,
			trashed: 0,
		};
	}
	const classFilter =
		scope.scoped && scope.classId !== null
			? [eq(classSessionMeeting.classId, scope.classId)]
			: [];
	const now = deps.now ? deps.now() : new Date();
	const monotonicNow = deps.monotonicNow ?? Date.now;
	const tickStartedMs = monotonicNow();
	const reupTimeoutMs = deps.reupTimeoutMs ?? ZOOM_REUP_TOTAL_TIMEOUT_MS;
	const tickBudgetMs = deps.tickBudgetMs ?? CRON_TICK_BUDGET_MS;

	const expiryRes = await runRecordingExpiryCron(
		{
			db: deps.db,
			recordingStore: deps.recordingStore,
			now: () => now,
		},
		opts,
	);

	if (!(await hasAnyZoomSource(deps))) {
		return {
			checked: 0,
			updated: 0,
			failed: expiryRes.failed,
			expired: expiryRes.expired,
			trashed: 0,
		};
	}

	const nowMs = now.getTime();
	const todayISO = vietnamTodayISO(now);
	const minDateISO = addDaysISO(todayISO, -4);

	const clientByAccount = new Map<string, ZoomClient | null>();
	const getClientForAccount = async (
		zoomAccountId: string | null | undefined,
	): Promise<ZoomClient | null> => {
		const cacheKey = zoomAccountId ?? "__env__";
		if (clientByAccount.has(cacheKey)) {
			return clientByAccount.get(cacheKey) ?? null;
		}
		try {
			const resolved = await resolveZoomClientForMeeting(deps, zoomAccountId);
			clientByAccount.set(cacheKey, resolved);
			return resolved;
		} catch (err) {
			console.warn("[zoom] recording sync cron: client unavailable", {
				zoomAccountId,
				err,
			});
			clientByAccount.set(cacheKey, null);
			return null;
		}
	};

	let trashed = 0;
	const rateLimitedAccountKeys = new Set<string>();
	const trashLegacyRetryCutoff = new Date(nowMs - ZOOM_TRASH_BASE_RETRY_MS);
	const trashWindowCutoff = new Date(nowMs - ZOOM_TRASH_MAX_RETRY_WINDOW_MS);
	const trashExpiresCutoff = new Date(
		nowMs - ZOOM_TRASH_MAX_RETRY_WINDOW_MS + RECORDING_RETENTION_MS,
	);
	const retryCutoff = new Date(nowMs - CRON_FAILED_RETRY_MS);

	// 1. Thử đưa lại bản gốc Zoom vào Trash cho các bản ghi R2 còn hạn nhưng trash còn pending/failed (ưu tiên pending, có backoff & trần kép).
	const trashCandidates = await deps.db
		.select({
			id: classSessionMeeting.id,
			zoomMeetingId: classSessionMeeting.zoomMeetingId,
			zoomAccountId: classSessionMeeting.zoomAccountId,
			recordingZoomMeetingUuid: classSessionMeeting.recordingZoomMeetingUuid,
			recordingStorageKey: classSessionMeeting.recordingStorageKey,
			recordingUploadedAt: classSessionMeeting.recordingUploadedAt,
			recordingExpiresAt: classSessionMeeting.recordingExpiresAt,
			recordingZoomTrashStatus: classSessionMeeting.recordingZoomTrashStatus,
			recordingZoomTrashAttempts:
				classSessionMeeting.recordingZoomTrashAttempts,
			recordingZoomTrashNextRetryAt:
				classSessionMeeting.recordingZoomTrashNextRetryAt,
			recordingSyncedAt: classSessionMeeting.recordingSyncedAt,
		})
		.from(classSessionMeeting)
		.where(
			and(
				...classFilter,
				liveR2RecordingSql(nowMs),
				isNotNull(classSessionMeeting.zoomMeetingId),
				or(
					eq(classSessionMeeting.recordingZoomTrashStatus, "pending"),
					and(
						eq(classSessionMeeting.recordingZoomTrashStatus, "failed"),
						lt(
							classSessionMeeting.recordingZoomTrashAttempts,
							ZOOM_TRASH_MAX_ATTEMPTS,
						),
						or(
							and(
								isNotNull(classSessionMeeting.recordingUploadedAt),
								gt(classSessionMeeting.recordingUploadedAt, trashWindowCutoff),
							),
							and(
								isNull(classSessionMeeting.recordingUploadedAt),
								isNotNull(classSessionMeeting.recordingExpiresAt),
								gt(classSessionMeeting.recordingExpiresAt, trashExpiresCutoff),
							),
							and(
								isNull(classSessionMeeting.recordingUploadedAt),
								isNull(classSessionMeeting.recordingExpiresAt),
							),
						),
						or(
							and(
								isNotNull(classSessionMeeting.recordingZoomTrashNextRetryAt),
								lte(classSessionMeeting.recordingZoomTrashNextRetryAt, now),
							),
							and(
								isNull(classSessionMeeting.recordingZoomTrashNextRetryAt),
								eq(classSessionMeeting.recordingZoomTrashAttempts, 0),
								or(
									isNull(classSessionMeeting.recordingSyncedAt),
									lte(
										classSessionMeeting.recordingSyncedAt,
										trashLegacyRetryCutoff,
									),
								),
							),
						),
					),
				),
			),
		)
		.orderBy(
			sql`CASE WHEN ${classSessionMeeting.recordingZoomTrashStatus} = 'pending' THEN 0 ELSE 1 END`,
			sql`COALESCE(${classSessionMeeting.recordingZoomTrashNextRetryAt}, ${classSessionMeeting.recordingSyncedAt}, 0) ASC`,
		)
		.limit(MAX_CRON_TRASH_RETRY_PER_TICK);

	const dueTrashCandidates = trashCandidates.filter((row) =>
		isTrashRetryDue(row, nowMs),
	);

	if (dueTrashCandidates.length > 0) {
		for (const row of dueTrashCandidates) {
			if (monotonicNow() - tickStartedMs >= tickBudgetMs) break;
			if (!row.zoomMeetingId || !row.recordingStorageKey) continue;
			const accountKey = row.zoomAccountId ?? "__env__";
			if (rateLimitedAccountKeys.has(accountKey)) continue;
			const client = await getClientForAccount(row.zoomAccountId);
			if (!client) continue;
			const res = await tryTrashZoomRecording(deps.db, client, {
				rowId: row.id,
				targetId: row.recordingZoomMeetingUuid ?? row.zoomMeetingId,
				expectedStorageKey: row.recordingStorageKey,
				currentAttempts: row.recordingZoomTrashAttempts,
				recordingUploadedAt: row.recordingUploadedAt,
				recordingExpiresAt: row.recordingExpiresAt,
				now,
			});
			if (res.status === "trashed") trashed += 1;
			if (res.rateLimited) {
				rateLimitedAccountKeys.add(accountKey);
			}
		}
	}

	// 2. Quét các buổi chưa có file R2 (không tự backfill dòng legacy `ready` không có storageKey).
	// Lọc lease + recordingNextRetryAt ngay ở SQL để dòng đang backoff không làm đói buổi mới đến hạn.
	const candidates = await deps.db
		.select({
			id: classSessionMeeting.id,
			orgId: classSessionMeeting.orgId,
			classId: classSessionMeeting.classId,
			date: classSessionMeeting.date,
			zoomMeetingId: classSessionMeeting.zoomMeetingId,
			zoomAccountId: classSessionMeeting.zoomAccountId,
			recordingUrl: classSessionMeeting.recordingUrl,
			recordingStatus: classSessionMeeting.recordingStatus,
			recordingSyncedAt: classSessionMeeting.recordingSyncedAt,
			recordingReupAttempts: classSessionMeeting.recordingReupAttempts,
			recordingReupLeaseUntil: classSessionMeeting.recordingReupLeaseUntil,
			recordingNextRetryAt: classSessionMeeting.recordingNextRetryAt,
		})
		.from(classSessionMeeting)
		.where(
			and(
				...classFilter,
				isNull(classSessionMeeting.recordingStorageKey),
				isNotNull(classSessionMeeting.zoomMeetingId),
				or(
					isNull(classSessionMeeting.recordingReupLeaseUntil),
					lte(classSessionMeeting.recordingReupLeaseUntil, now),
				),
				or(
					and(
						eq(classSessionMeeting.recordingStatus, "pending"),
						or(
							isNull(classSessionMeeting.recordingNextRetryAt),
							lte(classSessionMeeting.recordingNextRetryAt, now),
						),
					),
					// Dòng failed được thử lại khi chưa vượt 3 lần + qua mốc retry, hoặc đã chạm ngưỡng 3 lần nhưng còn lease hết hạn (runtime kill giữa lần 3) để chốt Zoom fallback nhẹ.
					and(
						eq(classSessionMeeting.recordingStatus, "failed"),
						gte(classSessionMeeting.date, addDaysISO(todayISO, -3)),
						or(
							and(
								lt(
									classSessionMeeting.recordingReupAttempts,
									MAX_CRON_REUP_ATTEMPTS,
								),
								or(
									and(
										isNotNull(classSessionMeeting.recordingNextRetryAt),
										lte(classSessionMeeting.recordingNextRetryAt, now),
									),
									and(
										isNull(classSessionMeeting.recordingNextRetryAt),
										or(
											isNull(classSessionMeeting.recordingSyncedAt),
											lte(classSessionMeeting.recordingSyncedAt, retryCutoff),
										),
									),
								),
							),
							and(
								gte(
									classSessionMeeting.recordingReupAttempts,
									MAX_CRON_REUP_ATTEMPTS,
								),
								isNotNull(classSessionMeeting.recordingReupLeaseUntil),
								lte(classSessionMeeting.recordingReupLeaseUntil, now),
								or(
									isNull(classSessionMeeting.recordingNextRetryAt),
									lte(classSessionMeeting.recordingNextRetryAt, now),
								),
							),
						),
					),
				),
				gte(classSessionMeeting.date, minDateISO),
				lte(classSessionMeeting.date, todayISO),
			),
		)
		.orderBy(
			desc(classSessionMeeting.date),
			asc(classSessionMeeting.recordingSyncedAt),
		)
		.limit(MAX_CRON_SCAN_ROWS);

	const eligible = candidates.filter(
		(row) =>
			Boolean(row.zoomMeetingId) &&
			!isActiveLease(row.recordingReupLeaseUntil, now) &&
			!(
				row.recordingStatus === "failed" &&
				row.recordingSyncedAt &&
				row.recordingNextRetryAt === null &&
				nowMs - row.recordingSyncedAt.getTime() < CRON_FAILED_RETRY_MS
			),
	);
	if (eligible.length === 0) {
		return {
			checked: 0,
			updated: 0,
			failed: expiryRes.failed,
			expired: expiryRes.expired,
			trashed,
		};
	}

	const classIds = [...new Set(eligible.map((r) => r.classId))];
	const [clsRows, csRows, lessonRows] = await Promise.all([
		deps.db
			.select({
				id: classTable.id,
				orgId: classTable.orgId,
				name: classTable.name,
				mode: classTable.mode,
				schedule: classTable.schedule,
				startDate: classTable.startDate,
				sessionsTotal: classTable.sessionsTotal,
			})
			.from(classTable)
			.where(inArray(classTable.id, classIds)),
		deps.db
			.select({
				orgId: classSession.orgId,
				classId: classSession.classId,
				date: classSession.date,
				time: classSession.time,
				dur: classSession.dur,
				topic: classSession.topic,
			})
			.from(classSession)
			.where(
				and(
					inArray(classSession.classId, classIds),
					gte(classSession.date, minDateISO),
					lte(classSession.date, todayISO),
				),
			),
		deps.db
			.select({
				orgId: lesson.orgId,
				classId: lesson.classId,
				date: lesson.date,
				time: lesson.time,
				dur: lesson.dur,
				topic: lesson.topic,
				status: lesson.status,
			})
			.from(lesson)
			.where(
				and(
					inArray(lesson.classId, classIds),
					gte(lesson.date, minDateISO),
					lte(lesson.date, todayISO),
				),
			),
	]);

	const clsByKey = new Map(clsRows.map((c) => [`${c.orgId}|${c.id}`, c]));
	const csByKey = new Map(
		csRows.map((cs) => [`${cs.orgId}|${cs.classId}|${cs.date}`, cs]),
	);
	const lessonsByKey = new Map<string, typeof lessonRows>();
	for (const l of lessonRows) {
		if (!l.date) continue;
		const k = `${l.orgId}|${l.classId}|${l.date}`;
		const arr = lessonsByKey.get(k);
		if (arr) {
			arr.push(l);
		} else {
			lessonsByKey.set(k, [l]);
		}
	}

	let checked = 0;
	let updated = 0;
	let failed = expiryRes.failed;
	const dueCandidates: Array<{
		row: (typeof candidates)[number];
		endMs: number;
	}> = [];
	const timedOutIds: string[] = [];
	for (const row of eligible) {
		const cls = clsByKey.get(`${row.orgId}|${row.classId}`);
		const key = `${row.orgId}|${row.classId}|${row.date}`;
		const timing = resolveTimingFromRows(
			cls,
			csByKey.get(key),
			lessonsByKey.get(key) ?? [],
			row.date,
		);
		if (!timing || timing.isCancelledOrHoliday) continue;
		const endMs = vietnamSessionEndMs(row.date, timing.time, timing.dur);
		if (endMs == null) continue;
		const elapsedMs = nowMs - endMs;
		if (elapsedMs > CRON_MAX_AFTER_END_MS) {
			if (
				row.recordingStatus === "pending" &&
				row.recordingUrl === "" &&
				!isActiveLease(row.recordingReupLeaseUntil, now)
			) {
				timedOutIds.push(row.id);
			}
			continue;
		}
		if (elapsedMs >= CRON_MIN_AFTER_END_MS) {
			dueCandidates.push({ row, endMs });
		}
		if (dueCandidates.length >= MAX_CRON_SYNC_PER_TICK) break;
	}

	for (const id of timedOutIds) {
		checked += 1;
		const claimedTimeout = await deps.db
			.update(classSessionMeeting)
			.set({
				recordingStatus: "failed",
				recordingError: RECORDING_TIMEOUT_MESSAGE,
				recordingSyncedAt: now,
				recordingReupLeaseUntil: null,
				recordingNextRetryAt: null,
			})
			.where(
				and(
					eq(classSessionMeeting.id, id),
					isNull(classSessionMeeting.recordingStorageKey),
					eq(classSessionMeeting.recordingStatus, "pending"),
					eq(classSessionMeeting.recordingUrl, ""),
					or(
						isNull(classSessionMeeting.recordingReupLeaseUntil),
						lte(classSessionMeeting.recordingReupLeaseUntil, now),
					),
				),
			)
			.returning({ id: classSessionMeeting.id });
		if (claimedTimeout.length > 0) {
			failed += 1;
		}
	}

	if (dueCandidates.length === 0) {
		return {
			checked,
			updated,
			failed,
			expired: expiryRes.expired,
			trashed,
		};
	}

	let reupsAttempted = 0;
	for (const { row, endMs } of dueCandidates) {
		if (reupsAttempted >= MAX_CRON_REUP_PER_TICK) break;
		const elapsedWallMs = monotonicNow() - tickStartedMs;
		if (elapsedWallMs >= tickBudgetMs) break;
		if (reupsAttempted >= 1 && tickBudgetMs - elapsedWallMs < reupTimeoutMs) {
			break;
		}
		const accountKey = row.zoomAccountId ?? "__env__";
		const client = await getClientForAccount(row.zoomAccountId);
		if (!client) continue;
		checked += 1;
		try {
			const res = await syncRecordingForOccurrence(deps, {
				orgId: row.orgId,
				classId: row.classId,
				dateISO: row.date,
				cachedClient: client,
				trigger: "cron",
				sessionEndMs: endMs,
				...(rateLimitedAccountKeys.has(accountKey) ? { skipTrash: true } : {}),
			});
			if (res.status === "ready") {
				updated += 1;
				reupsAttempted += 1;
				if (res.recordingZoomTrashStatus === "trashed") {
					trashed += 1;
				}
			} else if (res.status === "failed") {
				failed += 1;
				reupsAttempted += 1;
			}
		} catch (err) {
			failed += 1;
			reupsAttempted += 1;
			const msg = err instanceof Error ? err.message : "Sync recording failed";
			const keepRecoveryLease =
				row.recordingReupAttempts >= MAX_CRON_REUP_ATTEMPTS
					? (row.recordingReupLeaseUntil ?? now)
					: null;
			await deps.db
				.update(classSessionMeeting)
				.set({
					recordingStatus: "failed",
					recordingError: msg.slice(0, 300),
					recordingSyncedAt: now,
					recordingReupLeaseUntil: keepRecoveryLease,
					recordingNextRetryAt: new Date(nowMs + CRON_FAILED_RETRY_MS),
				})
				.where(
					and(
						eq(classSessionMeeting.id, row.id),
						isNull(classSessionMeeting.recordingStorageKey),
						eq(classSessionMeeting.recordingStatus, row.recordingStatus),
						eq(classSessionMeeting.recordingUrl, row.recordingUrl),
						row.recordingSyncedAt === null
							? isNull(classSessionMeeting.recordingSyncedAt)
							: eq(
									classSessionMeeting.recordingSyncedAt,
									row.recordingSyncedAt,
								),
						or(
							isNull(classSessionMeeting.recordingReupLeaseUntil),
							lte(classSessionMeeting.recordingReupLeaseUntil, now),
						),
					),
				);
		}
	}

	return {
		checked,
		updated,
		failed,
		expired: expiryRes.expired,
		trashed,
	};
}

export async function updateSessionRecordingManual(
	db: Db,
	input: {
		orgId: string;
		classId: string;
		dateISO: string;
		recordingUrl: string;
	},
	opts?: {
		recordingStore?: RecordingStore;
		runInBackground?: (promise: Promise<unknown>) => void;
		now?: () => Date;
	},
): Promise<{
	status: RecordingStatus;
	recordingUrl: string;
	syncedAt: string;
} | null> {
	const trimmed = input.recordingUrl.trim();
	const nextStatus: RecordingStatus = trimmed ? "ready" : "none";
	const now = opts?.now ? opts.now() : new Date();

	const [existing] = await db
		.select({
			id: classSessionMeeting.id,
			recordingStorageKey: classSessionMeeting.recordingStorageKey,
			recordingExpiresAt: classSessionMeeting.recordingExpiresAt,
		})
		.from(classSessionMeeting)
		.where(
			and(
				eq(classSessionMeeting.orgId, input.orgId),
				eq(classSessionMeeting.classId, input.classId),
				eq(classSessionMeeting.date, input.dateISO),
			),
		)
		.limit(1);

	if (existing) {
		// Video R2 còn hạn có thể là bản duy nhất → không cho link tay ghi đè (trả null).
		if (
			existing.recordingStorageKey &&
			!isStorageExpired(
				existing.recordingStorageKey,
				existing.recordingExpiresAt,
				now,
			)
		) {
			return null;
		}
		const updated = await db
			.update(classSessionMeeting)
			.set({
				recordingUrl: trimmed,
				recordingPassword: null,
				recordingStatus: nextStatus,
				recordingError: null,
				recordingSyncedAt: now,
				recordingStorageKey: null,
				recordingSizeBytes: null,
				recordingMimeType: null,
				recordingUploadedAt: null,
				recordingExpiresAt: null,
				recordingZoomTrashStatus: "none",
				recordingZoomTrashAttempts: 0,
				recordingZoomTrashNextRetryAt: null,
				recordingPartial: false,
				recordingZoomMeetingUuid: null,
				recordingReupAttempts: 0,
				recordingReupLeaseUntil: null,
				recordingNextRetryAt: null,
			})
			// CAS: lượt sync vừa commit video R2 giữa lúc đọc và ghi thì không đè.
			.where(
				and(
					eq(classSessionMeeting.id, existing.id),
					existing.recordingStorageKey === null
						? isNull(classSessionMeeting.recordingStorageKey)
						: eq(
								classSessionMeeting.recordingStorageKey,
								existing.recordingStorageKey,
							),
				),
			)
			.returning({ id: classSessionMeeting.id });
		if (updated.length === 0) {
			return null;
		}

		if (existing.recordingStorageKey) {
			await deleteRecordingObjectBestEffort(
				opts?.recordingStore,
				existing.recordingStorageKey,
				{
					classId: input.classId,
					date: input.dateISO,
					reason: "manual-override",
				},
				opts?.runInBackground,
			);
		}
	} else if (trimmed) {
		await db.insert(classSessionMeeting).values({
			id: crypto.randomUUID(),
			orgId: input.orgId,
			classId: input.classId,
			date: input.dateISO,
			joinUrl: "",
			recordingUrl: trimmed,
			recordingStatus: nextStatus,
			recordingSyncedAt: now,
		});
	}

	return {
		status: nextStatus,
		recordingUrl: trimmed,
		syncedAt: now.toISOString(),
	};
}
