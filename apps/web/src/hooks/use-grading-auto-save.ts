import { useBlocker } from "@tanstack/react-router";
import { AI_GRADING_CONFLICT_CODE } from "@teacher-os/api/contracts";
import { PLACEMENT_DRAFT_CONFLICT_CODE } from "@teacher-os/api/placement-test-contracts";
import { maintenanceWatch } from "@teacher-os/ui/lib/maintenance-watch";
import { useCallback, useEffect, useRef, useState } from "react";
import { isHttpError } from "@/lib/kernel-load-state";
import { isWriteLockedError } from "@/lib/write-lock";

export const GRADING_AUTOSAVE_DEBOUNCE_MS = 1_500;
export const GRADING_AUTOSAVE_RETRY_DELAYS_MS = [2_000, 5_000, 15_000] as const;
export const GRADING_AUTOSAVE_WRITE_LOCKED_RETRY_MS = 60_000;
export const GRADING_AUTOSAVE_BACKUP_TTL_MS = 7 * 24 * 60 * 60 * 1_000;
export const GRADING_AUTOSAVE_PUBLISH_FLUSH_TIMEOUT_MS = 3_000;
export const GRADING_AUTOSAVE_STORAGE_PREFIX = "teacher-os:grading-draft:";

export const DEFAULT_GRADING_LEAVE_MESSAGE =
	"Còn thay đổi chấm bài chưa lưu lên máy chủ. Rời trang bây giờ có thể chưa đồng bộ — bạn có chắc muốn rời đi?";

export type GradingAutoSaveStatus =
	| "idle"
	| "dirty"
	| "saving"
	| "saved"
	| "error"
	| "conflict";

export interface GradingAutoSaveBackup<TData> {
	data: TData;
	savedAt: number;
	version: number | null;
}

export interface SaveDraftResult {
	version: number;
	savedAt?: string | null;
}

export interface PrepareForPublishResult {
	version: number;
	conflict: boolean;
	timedOut: boolean;
}

export interface UseGradingAutoSaveOptions<TData> {
	/** Khóa lưu trữ duy nhất cho bài chấm (vd `placement:<id>` hoặc `attempt:<id>`). */
	storageKey: string;
	/** Bật/tắt auto-save (tắt khi bài không cho lưu nháp hoặc AI đang chạy). */
	enabled: boolean;
	/** Phiên bản nháp mới nhất đã biết từ server. */
	serverVersion: number;
	/** Thời điểm cập nhật nháp gần nhất trên server (ISO) để so sánh độ mới với localStorage. */
	serverUpdatedAt?: string | null;
	/** Giá trị hiện tại trên server để bỏ qua backup trùng khớp hoàn toàn. */
	serverBaseline?: TData;
	/** Khóa tạm auto-save trong lúc mở modal xác nhận hoặc đang gửi chốt điểm. */
	publishLocked?: boolean;
	/** Hàm gọi API lưu nháp với phiên bản kỳ vọng. */
	saveDraft: (data: TData, version: number) => Promise<SaveDraftResult>;
	/** Hàm tuần tự hóa để so sánh trùng lặp (mặc định JSON.stringify). */
	serialize?: (data: TData) => string;
	/** Kiểm tra dữ liệu đọc từ localStorage trước khi đề xuất khôi phục. */
	validateBackup?: (raw: unknown) => TData | null;
	debounceMs?: number;
	retryDelaysMs?: readonly number[];
	publishFlushTimeoutMs?: number;
	onSaved?: (result: SaveDraftResult, data: TData) => void;
	onConflict?: (error: unknown, data: TData) => void;
	onUnauthorized?: () => void;
	isConflictError?: (error: unknown) => boolean;
	leaveMessage?: string;
}

export interface UseGradingAutoSaveReturn<TData> {
	status: GradingAutoSaveStatus;
	lastSavedAt: string | null;
	lastError: unknown;
	hasUnsavedChanges: boolean;
	hasInFlight: () => boolean;
	currentVersion: number;
	recoveryBackup: GradingAutoSaveBackup<TData> | null;
	scheduleSave: (data: TData) => void;
	flushNow: (data?: TData) => Promise<void>;
	retryNow: () => Promise<void>;
	prepareForPublish: () => Promise<PrepareForPublishResult>;
	prepareForPublishSync: () => PrepareForPublishResult;
	markPublished: (nextVersion?: number) => void;
	releasePublishLock: () => void;
	restoreBackup: () => TData | null;
	dismissBackup: () => void;
	reset: (nextVersion: number) => void;
}

function fullStorageKey(storageKey: string): string {
	return `${GRADING_AUTOSAVE_STORAGE_PREFIX}${storageKey}`;
}

function getSafeStorage(): Storage | null {
	try {
		if (typeof window === "undefined" || !window.localStorage) return null;
		return window.localStorage;
	} catch {
		return null;
	}
}

export function isGradingVersionConflictError(error: unknown): boolean {
	if (!isHttpError(error) || error.status !== 409) return false;
	const code = error.code ?? error.reason;
	return (
		code === AI_GRADING_CONFLICT_CODE ||
		code === PLACEMENT_DRAFT_CONFLICT_CODE ||
		code === "DRAFT_NOT_EDITABLE"
	);
}

function isRetryableAutoSaveError(error: unknown): boolean {
	if (!isHttpError(error)) {
		// Lỗi mạng (TypeError: Failed to fetch, timeout...) -> retry.
		return true;
	}
	if (error.status === 401 || error.status === 403 || error.status === 404) {
		return false;
	}
	if (error.status === 400 || error.status === 409 || error.status === 422) {
		return false;
	}
	// 408, 429, 5xx -> retry.
	return true;
}

export function pruneExpiredGradingBackups(
	nowMs: number = Date.now(),
	ttlMs: number = GRADING_AUTOSAVE_BACKUP_TTL_MS,
): void {
	const storage = getSafeStorage();
	if (!storage) return;
	try {
		const expiredKeys: string[] = [];
		for (let i = 0; i < storage.length; i += 1) {
			const key = storage.key(i);
			if (!key?.startsWith(GRADING_AUTOSAVE_STORAGE_PREFIX)) continue;
			const raw = storage.getItem(key);
			if (!raw) continue;
			try {
				const parsed = JSON.parse(raw) as { savedAt?: unknown };
				if (
					typeof parsed?.savedAt !== "number" ||
					!Number.isFinite(parsed.savedAt) ||
					nowMs - parsed.savedAt > ttlMs
				) {
					expiredKeys.push(key);
				}
			} catch {
				expiredKeys.push(key);
			}
		}
		for (const key of expiredKeys) {
			storage.removeItem(key);
		}
	} catch {
		// Bỏ qua nếu môi trường chặn localStorage.
	}
}

export function readGradingBackup<TData>(
	storageKey: string,
	options?: {
		nowMs?: number;
		ttlMs?: number;
		validate?: (raw: unknown) => TData | null;
	},
): GradingAutoSaveBackup<TData> | null {
	if (!storageKey) return null;
	const storage = getSafeStorage();
	if (!storage) return null;
	const nowMs = options?.nowMs ?? Date.now();
	const ttlMs = options?.ttlMs ?? GRADING_AUTOSAVE_BACKUP_TTL_MS;
	const key = fullStorageKey(storageKey);
	try {
		const raw = storage.getItem(key);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as {
			data?: unknown;
			savedAt?: unknown;
			version?: unknown;
		};
		if (
			!parsed ||
			typeof parsed !== "object" ||
			typeof parsed.savedAt !== "number" ||
			!Number.isFinite(parsed.savedAt)
		) {
			storage.removeItem(key);
			return null;
		}
		if (nowMs - parsed.savedAt > ttlMs) {
			storage.removeItem(key);
			return null;
		}
		const validated = options?.validate
			? options.validate(parsed.data)
			: (parsed.data as TData);
		if (validated === null || validated === undefined) {
			storage.removeItem(key);
			return null;
		}
		return {
			data: validated,
			savedAt: parsed.savedAt,
			version:
				typeof parsed.version === "number" && Number.isFinite(parsed.version)
					? parsed.version
					: null,
		};
	} catch {
		return null;
	}
}

export function writeGradingBackup<TData>(
	storageKey: string,
	data: TData,
	version: number | null,
	nowMs: number = Date.now(),
): void {
	if (!storageKey) return;
	const storage = getSafeStorage();
	if (!storage) return;
	try {
		const record: GradingAutoSaveBackup<TData> = {
			data,
			savedAt: nowMs,
			version,
		};
		storage.setItem(fullStorageKey(storageKey), JSON.stringify(record));
	} catch {
		// Bỏ qua khi quota đầy hoặc private browsing chặn localStorage.
	}
}

export function clearGradingBackup(storageKey: string): void {
	if (!storageKey) return;
	const storage = getSafeStorage();
	if (!storage) return;
	try {
		storage.removeItem(fullStorageKey(storageKey));
	} catch {
		// Bỏ qua nếu môi trường chặn localStorage.
	}
}

function defaultSerialize<TData>(data: TData): string {
	return JSON.stringify(data);
}

/**
 * Shared auto-save hook cho màn chấm bài giáo viên (#1181):
 * - Debounce 1500ms sau thao tác cuối.
 * - Single-flight queue: tối đa 1 request in-flight; sửa tiếp trong lúc đang
 *   gửi sẽ xếp hàng chạy ngay sau với version mới (không tự gây 409).
 * - Retry backoff 2s → 5s → 15s khi lỗi mạng/5xx + tự flush khi `online`.
 * - Backup `localStorage` TTL 7 ngày + banner khôi phục khi local mới hơn.
 * - `prepareForPublish()` khóa flush in-flight tối đa 3s trước khi chốt điểm.
 * - Chống rời trang ngoài ý muốn bằng `beforeunload` + TanStack Router `useBlocker`.
 */
export function useGradingAutoSave<TData>(
	options: UseGradingAutoSaveOptions<TData>,
): UseGradingAutoSaveReturn<TData> {
	const {
		storageKey,
		enabled,
		serverVersion,
		serverUpdatedAt = null,
		serverBaseline,
		publishLocked = false,
		saveDraft,
		serialize = defaultSerialize,
		validateBackup,
		debounceMs = GRADING_AUTOSAVE_DEBOUNCE_MS,
		retryDelaysMs = GRADING_AUTOSAVE_RETRY_DELAYS_MS,
		publishFlushTimeoutMs = GRADING_AUTOSAVE_PUBLISH_FLUSH_TIMEOUT_MS,
		onSaved,
		onConflict,
		onUnauthorized,
		isConflictError = isGradingVersionConflictError,
		leaveMessage = DEFAULT_GRADING_LEAVE_MESSAGE,
	} = options;

	const [status, setStatus] = useState<GradingAutoSaveStatus>("idle");
	const [lastSavedAt, setLastSavedAt] = useState<string | null>(
		serverUpdatedAt ?? null,
	);
	const [lastError, setLastError] = useState<unknown>(null);
	const [currentVersion, setCurrentVersion] = useState<number>(serverVersion);
	const [recoveryBackup, setRecoveryBackup] =
		useState<GradingAutoSaveBackup<TData> | null>(null);
	const [recoveryEpoch, setRecoveryEpoch] = useState(0);

	const mountedRef = useRef(true);
	const enabledRef = useRef(enabled);
	const publishLockedRef = useRef(publishLocked);
	const manualPublishLockRef = useRef(false);
	const storageKeyRef = useRef(storageKey);
	const versionRef = useRef(serverVersion);
	const serverVersionPropRef = useRef(serverVersion);
	const serverUpdatedAtPropRef = useRef(serverUpdatedAt);
	const serverBaselineSerializedRef = useRef<string | null>(
		serverBaseline !== undefined ? serialize(serverBaseline) : null,
	);
	const statusRef = useRef<GradingAutoSaveStatus>("idle");
	const saveDraftRef = useRef(saveDraft);
	const serializeRef = useRef(serialize);
	const validateBackupRef = useRef(validateBackup);
	const debounceMsRef = useRef(debounceMs);
	const retryDelaysRef = useRef(retryDelaysMs);
	const publishFlushTimeoutMsRef = useRef(publishFlushTimeoutMs);
	const onSavedRef = useRef(onSaved);
	const onConflictRef = useRef(onConflict);
	const onUnauthorizedRef = useRef(onUnauthorized);
	const isConflictErrorRef = useRef(isConflictError);

	const inFlightRef = useRef<Promise<void> | null>(null);
	const inFlightConflictRef = useRef(false);
	const pendingDataRef = useRef<{ data: TData; serialized: string } | null>(
		null,
	);
	const retryAttemptRef = useRef(0);
	const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	enabledRef.current = enabled;
	publishLockedRef.current = publishLocked;
	storageKeyRef.current = storageKey;
	serverVersionPropRef.current = serverVersion;
	serverUpdatedAtPropRef.current = serverUpdatedAt;
	serverBaselineSerializedRef.current =
		serverBaseline !== undefined ? serialize(serverBaseline) : null;
	saveDraftRef.current = saveDraft;
	serializeRef.current = serialize;
	validateBackupRef.current = validateBackup;
	debounceMsRef.current = debounceMs;
	retryDelaysRef.current = retryDelaysMs;
	publishFlushTimeoutMsRef.current = publishFlushTimeoutMs;
	onSavedRef.current = onSaved;
	onConflictRef.current = onConflict;
	onUnauthorizedRef.current = onUnauthorized;
	isConflictErrorRef.current = isConflictError;

	const isLockedForPublish = useCallback(
		() => manualPublishLockRef.current || publishLockedRef.current,
		[],
	);

	const setStatusSafe = useCallback((next: GradingAutoSaveStatus) => {
		statusRef.current = next;
		if (mountedRef.current) {
			setStatus(next);
		}
	}, []);

	const clearTimers = useCallback(() => {
		if (debounceTimerRef.current !== null) {
			clearTimeout(debounceTimerRef.current);
			debounceTimerRef.current = null;
		}
		if (retryTimerRef.current !== null) {
			clearTimeout(retryTimerRef.current);
			retryTimerRef.current = null;
		}
	}, []);

	// Đồng bộ version từ props khi server trả version mới hơn (vd sau refetch)
	// hoặc khi đổi sang bài chấm khác.
	const prevStorageKeyRef = useRef(storageKey);
	useEffect(() => {
		if (prevStorageKeyRef.current !== storageKey) {
			prevStorageKeyRef.current = storageKey;
			clearTimers();
			pendingDataRef.current = null;
			retryAttemptRef.current = 0;
			manualPublishLockRef.current = false;
			versionRef.current = serverVersion;
			setCurrentVersion(serverVersion);
			setLastSavedAt(serverUpdatedAt ?? null);
			setLastError(null);
			setStatusSafe("idle");
			return;
		}
		if (serverVersion > versionRef.current) {
			versionRef.current = serverVersion;
			setCurrentVersion(serverVersion);
		}
	}, [storageKey, serverVersion, serverUpdatedAt, clearTimers, setStatusSafe]);

	// Chỉ kiểm tra bản sao lưu cục bộ khi mount, đổi storageKey, bật enabled, hoặc sau reset() tường minh.
	// Không re-run trong lúc giáo viên đang gõ / single-flight drain để tránh bật nhầm banner khôi phục.
	useEffect(() => {
		if (!enabled || !storageKey) {
			setRecoveryBackup(null);
			return;
		}
		if (
			inFlightRef.current !== null ||
			pendingDataRef.current !== null ||
			statusRef.current === "dirty" ||
			statusRef.current === "saving"
		) {
			return;
		}
		pruneExpiredGradingBackups();
		const backup = readGradingBackup<TData>(storageKey, {
			validate: validateBackupRef.current,
		});
		if (!backup) {
			setRecoveryBackup(null);
			return;
		}
		const backupSerialized = serializeRef.current(backup.data);
		const baselineSerialized = serverBaselineSerializedRef.current;
		if (
			baselineSerialized !== null &&
			backupSerialized === baselineSerialized
		) {
			clearGradingBackup(storageKey);
			setRecoveryBackup(null);
			return;
		}
		const rawServerUpdatedAt = serverUpdatedAtPropRef.current;
		const serverTs = rawServerUpdatedAt
			? Date.parse(rawServerUpdatedAt)
			: Number.NaN;
		const hasValidServerTs = Number.isFinite(serverTs) && serverTs > 0;
		const knownServerVersion = serverVersionPropRef.current;
		const isNewerThanServer = hasValidServerTs
			? backup.savedAt > serverTs
			: backup.version === null
				? knownServerVersion === 0
				: backup.version >= knownServerVersion;
		if (isNewerThanServer) {
			setRecoveryBackup(backup);
		} else {
			setRecoveryBackup(null);
		}
	}, [storageKey, enabled, recoveryEpoch]);

	// Khi mở khóa publishLocked từ bên ngoài (vd đóng modal xác nhận), nhả lock.
	useEffect(() => {
		if (!publishLocked) {
			manualPublishLockRef.current = false;
		}
	}, [publishLocked]);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			clearTimers();
		};
	}, [clearTimers]);

	const executeFlush = useCallback(async (): Promise<void> => {
		if (!mountedRef.current || !enabledRef.current || isLockedForPublish()) {
			return;
		}
		if (inFlightRef.current !== null) {
			return;
		}
		const payload = pendingDataRef.current;
		if (!payload) {
			return;
		}
		pendingDataRef.current = null;
		clearTimers();
		inFlightConflictRef.current = false;
		setStatusSafe("saving");
		if (mountedRef.current) {
			setLastError(null);
		}

		const flight = (async () => {
			try {
				const result = await saveDraftRef.current(
					payload.data,
					versionRef.current,
				);
				versionRef.current = result.version;
				if (mountedRef.current) {
					setCurrentVersion(result.version);
				}
				retryAttemptRef.current = 0;
				const savedAtIso = result.savedAt ?? new Date().toISOString();

				if (!pendingDataRef.current) {
					// Xóa backup cục bộ trước khi đồng bộ cache ngoài (onSaved) để tránh
					// race khi server chuẩn hóa dữ liệu trả về.
					clearGradingBackup(storageKeyRef.current);
					if (mountedRef.current) {
						setLastSavedAt(savedAtIso);
						setRecoveryBackup(null);
					}
					setStatusSafe("saved");
					onSavedRef.current?.(result, payload.data);
				}
			} catch (error) {
				// Nếu người dùng chưa sửa thêm bản mới hơn, giữ lại payload để retry/khôi phục.
				if (!pendingDataRef.current) {
					pendingDataRef.current = payload;
				}
				const latestData = pendingDataRef.current.data;
				writeGradingBackup(
					storageKeyRef.current,
					latestData,
					versionRef.current,
				);
				if (mountedRef.current) {
					setLastError(error);
				}
				if (isHttpError(error) && error.status === 401) {
					setStatusSafe("error");
					onUnauthorizedRef.current?.();
					return;
				}
				if (isConflictErrorRef.current(error)) {
					inFlightConflictRef.current = true;
					setStatusSafe("conflict");
					onConflictRef.current?.(error, latestData);
					return;
				}
				setStatusSafe("error");
				const delays = retryDelaysRef.current;
				if (
					mountedRef.current &&
					!isLockedForPublish() &&
					isWriteLockedError(error)
				) {
					// Khóa ghi kéo dài vài phút: chờ và thử lại mãi, để bản nháp tự lên
					// máy chủ khi chuyển xong thay vì hết lượt giữa chừng.
					retryTimerRef.current = setTimeout(() => {
						retryTimerRef.current = null;
						void executeFlush();
					}, GRADING_AUTOSAVE_WRITE_LOCKED_RETRY_MS);
				} else if (
					mountedRef.current &&
					!isLockedForPublish() &&
					isRetryableAutoSaveError(error) &&
					retryAttemptRef.current < delays.length
				) {
					const delayMs = delays[retryAttemptRef.current];
					retryAttemptRef.current += 1;
					if (delayMs !== undefined) {
						retryTimerRef.current = setTimeout(() => {
							retryTimerRef.current = null;
							void executeFlush();
						}, delayMs);
					}
				}
			} finally {
				inFlightRef.current = null;
				if (
					mountedRef.current &&
					enabledRef.current &&
					!isLockedForPublish() &&
					pendingDataRef.current !== null &&
					statusRef.current !== "conflict" &&
					statusRef.current !== "error"
				) {
					// Single-flight queue drain: có sửa đổi mới phát sinh trong lúc request trước đang chạy.
					void executeFlush();
				}
			}
		})();

		inFlightRef.current = flight;
		await flight;
	}, [clearTimers, setStatusSafe, isLockedForPublish]);

	const scheduleSave = useCallback(
		(data: TData) => {
			if (!enabledRef.current || isLockedForPublish()) return;
			const serialized = serializeRef.current(data);
			writeGradingBackup(storageKeyRef.current, data, versionRef.current);
			pendingDataRef.current = { data, serialized };
			retryAttemptRef.current = 0;

			if (retryTimerRef.current !== null) {
				clearTimeout(retryTimerRef.current);
				retryTimerRef.current = null;
			}
			if (debounceTimerRef.current !== null) {
				clearTimeout(debounceTimerRef.current);
				debounceTimerRef.current = null;
			}

			if (statusRef.current !== "saving") {
				setStatusSafe("dirty");
			}
			// Nếu đã có request đang chạy, phần `finally` sẽ drain ngay `pendingDataRef`
			// sau khi request hiện tại kết thúc — không đặt timer thừa để tránh race.
			if (inFlightRef.current !== null) {
				return;
			}

			debounceTimerRef.current = setTimeout(() => {
				debounceTimerRef.current = null;
				void executeFlush();
			}, debounceMsRef.current);
		},
		[executeFlush, setStatusSafe, isLockedForPublish],
	);

	const flushNow = useCallback(
		async (data?: TData): Promise<void> => {
			if (!enabledRef.current || isLockedForPublish()) return;
			if (data !== undefined) {
				const serialized = serializeRef.current(data);
				writeGradingBackup(storageKeyRef.current, data, versionRef.current);
				pendingDataRef.current = { data, serialized };
			}
			clearTimers();
			retryAttemptRef.current = 0;
			if (inFlightRef.current !== null) {
				await inFlightRef.current;
				if (pendingDataRef.current !== null) {
					await executeFlush();
				}
				return;
			}
			await executeFlush();
		},
		[clearTimers, executeFlush, isLockedForPublish],
	);

	const retryNow = useCallback(async (): Promise<void> => {
		if (!enabledRef.current || isLockedForPublish()) return;
		if (!pendingDataRef.current) return;
		clearTimers();
		retryAttemptRef.current = 0;
		await executeFlush();
	}, [clearTimers, executeFlush, isLockedForPublish]);

	const hasInFlight = useCallback(() => inFlightRef.current !== null, []);

	const prepareForPublishSync = useCallback((): PrepareForPublishResult => {
		manualPublishLockRef.current = true;
		clearTimers();
		inFlightConflictRef.current = false;
		return {
			version: versionRef.current,
			conflict: statusRef.current === "conflict",
			timedOut: false,
		};
	}, [clearTimers]);

	const prepareForPublish =
		useCallback(async (): Promise<PrepareForPublishResult> => {
			manualPublishLockRef.current = true;
			clearTimers();
			inFlightConflictRef.current = false;

			const activeFlight = inFlightRef.current;
			if (!activeFlight) {
				return {
					version: versionRef.current,
					conflict: statusRef.current === "conflict",
					timedOut: false,
				};
			}

			let timeoutId: ReturnType<typeof setTimeout> | null = null;
			let timedOut = false;
			try {
				await Promise.race([
					activeFlight,
					new Promise<void>((resolve) => {
						timeoutId = setTimeout(() => {
							timedOut = true;
							resolve();
						}, publishFlushTimeoutMsRef.current);
					}),
				]);
			} finally {
				if (timeoutId !== null) {
					clearTimeout(timeoutId);
				}
			}

			return {
				version: versionRef.current,
				conflict:
					inFlightConflictRef.current || statusRef.current === "conflict",
				timedOut,
			};
		}, [clearTimers]);

	const markPublished = useCallback(
		(nextVersion?: number) => {
			manualPublishLockRef.current = false;
			clearTimers();
			pendingDataRef.current = null;
			retryAttemptRef.current = 0;
			inFlightConflictRef.current = false;
			clearGradingBackup(storageKeyRef.current);
			if (typeof nextVersion === "number" && Number.isFinite(nextVersion)) {
				versionRef.current = nextVersion;
				if (mountedRef.current) {
					setCurrentVersion(nextVersion);
				}
			}
			if (mountedRef.current) {
				setRecoveryBackup(null);
				setLastError(null);
			}
			setStatusSafe("idle");
		},
		[clearTimers, setStatusSafe],
	);

	const releasePublishLock = useCallback(() => {
		manualPublishLockRef.current = false;
	}, []);

	const restoreBackup = useCallback((): TData | null => {
		if (!recoveryBackup) return null;
		const restored = recoveryBackup.data;
		setRecoveryBackup(null);
		return restored;
	}, [recoveryBackup]);

	const dismissBackup = useCallback(() => {
		clearGradingBackup(storageKeyRef.current);
		setRecoveryBackup(null);
	}, []);

	const reset = useCallback(
		(nextVersion: number) => {
			manualPublishLockRef.current = false;
			clearTimers();
			pendingDataRef.current = null;
			retryAttemptRef.current = 0;
			inFlightConflictRef.current = false;
			versionRef.current = nextVersion;
			if (mountedRef.current) {
				setCurrentVersion(nextVersion);
				setLastError(null);
				setRecoveryEpoch((n) => n + 1);
			}
			setStatusSafe("idle");
		},
		[clearTimers, setStatusSafe],
	);

	// Tự động flush khi trình duyệt có mạng trở lại hoặc hệ thống hết bảo trì: bảo
	// trì kéo dài hơn nhiều so với số lượt thử lại.
	useEffect(() => {
		if (typeof window === "undefined") return;
		const handleOnline = () => {
			if (
				!enabledRef.current ||
				isLockedForPublish() ||
				!pendingDataRef.current ||
				statusRef.current === "conflict"
			) {
				return;
			}
			clearTimers();
			retryAttemptRef.current = 0;
			void executeFlush();
		};
		window.addEventListener("online", handleOnline);
		const stopWatching = maintenanceWatch.subscribe(() => {
			if (!maintenanceWatch.isActive()) handleOnline();
		});
		return () => {
			window.removeEventListener("online", handleOnline);
			stopWatching();
		};
	}, [clearTimers, executeFlush, isLockedForPublish]);

	const hasUnsavedChanges =
		enabled &&
		(status === "dirty" ||
			status === "saving" ||
			status === "error" ||
			status === "conflict");
	const hasUnsavedChangesRef = useRef(hasUnsavedChanges);
	hasUnsavedChangesRef.current = hasUnsavedChanges;

	// Chống điều hướng nội bộ khi còn thay đổi chưa đồng bộ lên server.
	useBlocker({
		disabled: !hasUnsavedChanges,
		enableBeforeUnload: false,
		shouldBlockFn: async () => {
			if (!hasUnsavedChangesRef.current) return false;
			return !window.confirm(leaveMessage);
		},
	});

	// Chống đóng/reload tab khi còn thay đổi chưa đồng bộ lên server.
	useEffect(() => {
		if (!hasUnsavedChanges || typeof window === "undefined") return;
		const onBeforeUnload = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", onBeforeUnload);
		return () => window.removeEventListener("beforeunload", onBeforeUnload);
	}, [hasUnsavedChanges]);

	return {
		status,
		lastSavedAt,
		lastError,
		hasUnsavedChanges,
		hasInFlight,
		currentVersion,
		recoveryBackup,
		scheduleSave,
		flushNow,
		retryNow,
		prepareForPublish,
		prepareForPublishSync,
		markPublished,
		releasePublishLock,
		restoreBackup,
		dismissBackup,
		reset,
	};
}
