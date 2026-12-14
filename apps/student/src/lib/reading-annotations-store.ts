import {
	buildPassageModel,
	hashPassage,
	normalizeReadingAnnotations,
	normalizeReadingHighlightColor,
	READING_ANNOTATION_MAX_ITEMS,
	type ReadingAnnotation,
} from "@teacher-os/ui/lib/reading-annotations";
import { useCallback, useMemo, useRef, useState } from "react";

/** Prefix riêng tách hẳn khỏi `quiz-attempt:{attemptId}` để sống sót qua `finalize()` và xem lại read-only. */
export const READING_ANNOTATIONS_STORAGE_PREFIX = "quiz-reading-annotations:";
/** Giới hạn dung lượng JSON thô cho mỗi attempt (256 KB) chống localStorage poisoning/bloat. */
export const READING_ANNOTATIONS_MAX_BYTES = 262_144;
/** Giới hạn số attempt giữ lại theo LRU để không làm đầy quota của `QuizAttemptStore.writeMirror`. */
export const READING_ANNOTATIONS_MAX_STORED_ATTEMPTS = 25;
/** Surface mặc định cho bài đọc Reading (tương thích ngược với storage v1). */
export const DEFAULT_PASSAGE_SURFACE_ID = "passage";

const QUOTA_EVICT_BATCH = 5;
const MAX_SURFACES_PER_ATTEMPT = 120;
const SURFACE_ID_RE = /^[a-zA-Z0-9_.:-]{1,80}$/;
const RESERVED_KEYS = new Set(["__proto__", "prototype", "constructor"]);

type StorageLike = Pick<
	Storage,
	"getItem" | "setItem" | "removeItem" | "key" | "length"
>;

export interface SurfaceAnnotationState {
	contentHash: string;
	items: ReadingAnnotation[];
}

export interface StoredReadingAnnotationsPayloadV2 {
	v: 2;
	updatedAt: number;
	surfaces: Record<string, SurfaceAnnotationState>;
}

export function readingAnnotationsStorageKey(attemptId: string): string {
	return `${READING_ANNOTATIONS_STORAGE_PREFIX}${attemptId}`;
}

export function isValidSurfaceId(surfaceId: string): boolean {
	return SURFACE_ID_RE.test(surfaceId) && !RESERVED_KEYS.has(surfaceId);
}

function defaultStorage(): StorageLike | undefined {
	if (typeof window === "undefined") return undefined;
	try {
		return window.localStorage;
	} catch {
		return undefined;
	}
}

function listReadingAnnotationKeys(storage: Partial<StorageLike>): string[] {
	if (typeof storage.length !== "number" || typeof storage.key !== "function") {
		return [];
	}
	const keys: string[] = [];
	try {
		for (let i = 0; i < storage.length; i += 1) {
			const k = storage.key(i);
			if (k?.startsWith(READING_ANNOTATIONS_STORAGE_PREFIX)) {
				keys.push(k);
			}
		}
	} catch {
		// Storage stub hoặc trình duyệt chặn duyệt key — bỏ qua an toàn.
	}
	return keys;
}

function readUpdatedAt(storage: Partial<StorageLike>, key: string): number {
	try {
		const raw = storage.getItem?.(key);
		if (!raw || raw.length > READING_ANNOTATIONS_MAX_BYTES) return 0;
		const parsed = JSON.parse(raw) as { updatedAt?: unknown } | null;
		const ts = parsed?.updatedAt;
		return typeof ts === "number" && Number.isFinite(ts) ? ts : 0;
	} catch {
		return 0;
	}
}

function evictOldestReadingKeys(
	storage: Partial<StorageLike>,
	excludeKey: string,
	keepMax: number,
): number {
	const otherKeys = listReadingAnnotationKeys(storage).filter(
		(k) => k !== excludeKey,
	);
	if (otherKeys.length <= keepMax) return 0;
	const ranked = otherKeys
		.map((k) => ({ key: k, updatedAt: readUpdatedAt(storage, k) }))
		.sort((a, b) => a.updatedAt - b.updatedAt);
	const removeCount = ranked.length - keepMax;
	let removed = 0;
	for (let i = 0; i < removeCount; i += 1) {
		const entry = ranked[i];
		if (!entry) continue;
		try {
			storage.removeItem?.(entry.key);
			removed += 1;
		} catch {
			// Best-effort eviction
		}
	}
	return removed;
}

function parseRawAnnotationCandidates(
	rawItems: readonly unknown[],
): ReadingAnnotation[] {
	const candidates: ReadingAnnotation[] = [];
	const rawSlice = rawItems.slice(0, READING_ANNOTATION_MAX_ITEMS * 2);
	for (const entry of rawSlice) {
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
			continue;
		}
		const rec = entry as Record<string, unknown>;
		if (
			typeof rec.id === "string" &&
			typeof rec.start === "number" &&
			typeof rec.end === "number" &&
			typeof rec.note === "string"
		) {
			const color = normalizeReadingHighlightColor(rec.color);
			candidates.push({
				id: rec.id,
				start: rec.start,
				end: rec.end,
				note: rec.note,
				...(color ? { color } : {}),
			});
		}
	}
	return candidates;
}

/**
 * Đọc toàn bộ payload của một `attemptId` (thuần READ-ONLY) và tự động migrate
 * payload v1 cũ (`{ v: 1, passageHash, items }`) vào `surfaces["passage"]` mà
 * không làm mất dữ liệu hay ghi đè storage khi đang đọc.
 */
function readAttemptPayload(
	attemptId: string,
	storage: Partial<StorageLike> | undefined,
): StoredReadingAnnotationsPayloadV2 | null {
	if (!storage || !attemptId) return null;
	const key = readingAnnotationsStorageKey(attemptId);
	let raw: string | null = null;
	try {
		raw = storage.getItem?.(key) ?? null;
	} catch {
		return null;
	}
	if (!raw || raw.length > READING_ANNOTATIONS_MAX_BYTES) return null;

	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return null;
	}
	const rec = parsed as Record<string, unknown>;
	const updatedAt =
		typeof rec.updatedAt === "number" && Number.isFinite(rec.updatedAt)
			? rec.updatedAt
			: 0;

	// Legacy v1 -> tự động ánh xạ vào `surfaces["passage"]`.
	if (rec.v === 1) {
		if (typeof rec.passageHash !== "string" || !Array.isArray(rec.items)) {
			return null;
		}
		return {
			v: 2,
			updatedAt,
			surfaces: {
				[DEFAULT_PASSAGE_SURFACE_ID]: {
					contentHash: rec.passageHash,
					items: parseRawAnnotationCandidates(rec.items),
				},
			},
		};
	}

	if (rec.v !== 2) return null;
	if (
		typeof rec.surfaces !== "object" ||
		rec.surfaces === null ||
		Array.isArray(rec.surfaces)
	) {
		return null;
	}

	const rawSurfaces = rec.surfaces as Record<string, unknown>;
	const surfaces: Record<string, SurfaceAnnotationState> = Object.create(
		null,
	) as Record<string, SurfaceAnnotationState>;
	let count = 0;
	for (const [surfaceId, surfaceVal] of Object.entries(rawSurfaces)) {
		if (count >= MAX_SURFACES_PER_ATTEMPT) break;
		if (!isValidSurfaceId(surfaceId)) continue;
		if (
			typeof surfaceVal !== "object" ||
			surfaceVal === null ||
			Array.isArray(surfaceVal)
		) {
			continue;
		}
		const sRec = surfaceVal as Record<string, unknown>;
		if (typeof sRec.contentHash !== "string" || !Array.isArray(sRec.items)) {
			continue;
		}
		surfaces[surfaceId] = {
			contentHash: sRec.contentHash,
			items: parseRawAnnotationCandidates(sRec.items),
		};
		count += 1;
	}
	return { v: 2, updatedAt, surfaces };
}

function writeAttemptPayload(
	attemptId: string,
	surfaces: Record<string, SurfaceAnnotationState>,
	storage: Partial<StorageLike>,
	now: () => number,
): boolean {
	const key = readingAnnotationsStorageKey(attemptId);
	const cleanSurfaces: Record<string, SurfaceAnnotationState> = {};
	let surfaceCount = 0;
	for (const [surfaceId, state] of Object.entries(surfaces)) {
		if (!isValidSurfaceId(surfaceId) || state.items.length === 0) continue;
		cleanSurfaces[surfaceId] = state;
		surfaceCount += 1;
	}

	if (surfaceCount === 0) {
		try {
			storage.removeItem?.(key);
		} catch {
			// Best-effort cleanup
		}
		return true;
	}

	// Giữ tối đa (MAX - 1) key khác để sau khi ghi key hiện tại tổng số <= MAX.
	evictOldestReadingKeys(
		storage,
		key,
		Math.max(0, READING_ANNOTATIONS_MAX_STORED_ATTEMPTS - 1),
	);

	const payload: StoredReadingAnnotationsPayloadV2 = {
		v: 2,
		updatedAt: now(),
		surfaces: cleanSurfaces,
	};
	const serialized = JSON.stringify(payload);
	if (serialized.length > READING_ANNOTATIONS_MAX_BYTES) {
		return false;
	}

	try {
		storage.setItem?.(key, serialized);
		return true;
	} catch {
		const otherKeys = listReadingAnnotationKeys(storage).filter(
			(k) => k !== key,
		);
		const targetKeep = Math.max(0, otherKeys.length - QUOTA_EVICT_BATCH);
		const evicted = evictOldestReadingKeys(storage, key, targetKeep);
		if (evicted > 0) {
			try {
				storage.setItem?.(key, serialized);
				return true;
			} catch {
				// Best-effort: không bao giờ làm vỡ UI làm bài thi.
			}
		}
		return false;
	}
}

/**
 * Đọc toàn bộ bản đồ surfaces của `attemptId` (thuần READ-ONLY, tự migrate v1→v2).
 */
export function loadAllSurfaceAnnotations(
	attemptId: string,
	storage: Partial<StorageLike> | undefined = defaultStorage(),
): Record<string, SurfaceAnnotationState> {
	const payload = readAttemptPayload(attemptId, storage);
	if (!payload) return {};
	const out: Record<string, SurfaceAnnotationState> = {};
	for (const [surfaceId, state] of Object.entries(payload.surfaces)) {
		out[surfaceId] = {
			contentHash: state.contentHash,
			items: [...state.items],
		};
	}
	return out;
}

/**
 * Đọc danh sách highlight/ghi chú cho `(attemptId, surfaceId, content)` — thuần READ-ONLY.
 */
export function loadSurfaceAnnotations(
	attemptId: string,
	surfaceId: string,
	content: string,
	storage: Partial<StorageLike> | undefined = defaultStorage(),
): ReadingAnnotation[] {
	if (!storage || !attemptId || !content || !isValidSurfaceId(surfaceId)) {
		return [];
	}
	const payload = readAttemptPayload(attemptId, storage);
	if (!payload) return [];
	const surface = payload.surfaces[surfaceId];
	if (!surface || surface.contentHash !== hashPassage(content)) {
		return [];
	}
	const model = buildPassageModel(content);
	return normalizeReadingAnnotations(surface.items, model.canonicalText.length);
}

/**
 * Lưu danh sách highlight/ghi chú cho `(attemptId, surfaceId)` trong payload v2,
 * giữ nguyên các surface khác của cùng `attemptId`, tôn trọng trần 256 KB và LRU 25 attempts.
 */
export function saveSurfaceAnnotations(
	attemptId: string,
	surfaceId: string,
	content: string,
	items: readonly ReadingAnnotation[],
	storage: Partial<StorageLike> | undefined = defaultStorage(),
	now: () => number = Date.now,
): ReadingAnnotation[] {
	if (!attemptId || !content || !isValidSurfaceId(surfaceId)) return [];
	const model = buildPassageModel(content);
	const normalized = normalizeReadingAnnotations(
		items,
		model.canonicalText.length,
	);
	if (!storage) return normalized;

	const existing = readAttemptPayload(attemptId, storage);
	const nextSurfaces: Record<string, SurfaceAnnotationState> = {};
	if (existing) {
		for (const [k, v] of Object.entries(existing.surfaces)) {
			if (k !== surfaceId) {
				nextSurfaces[k] = v;
			}
		}
	}
	if (normalized.length > 0) {
		nextSurfaces[surfaceId] = {
			contentHash: model.passageHash,
			items: normalized,
		};
	}

	writeAttemptPayload(attemptId, nextSurfaces, storage, now);
	return normalized;
}

/** Xoá toàn bộ annotations của một attempt cụ thể. */
export function clearAttemptAnnotations(
	attemptId: string,
	storage: Partial<StorageLike> | undefined = defaultStorage(),
): void {
	if (!storage || !attemptId) return;
	try {
		storage.removeItem?.(readingAnnotationsStorageKey(attemptId));
	} catch {
		// Best-effort cleanup
	}
}

/**
 * Đọc danh sách highlight/ghi chú cho bề mặt `"passage"` của `attemptId` — thuần READ-ONLY
 * (tương thích ngược với v1 và v2).
 */
export function loadReadingAnnotations(
	attemptId: string,
	passage: string,
	storage: Partial<StorageLike> | undefined = defaultStorage(),
): ReadingAnnotation[] {
	return loadSurfaceAnnotations(
		attemptId,
		DEFAULT_PASSAGE_SURFACE_ID,
		passage,
		storage,
	);
}

/**
 * Lưu danh sách highlight/ghi chú cho bề mặt `"passage"` theo `attemptId` (tương thích ngược).
 */
export function saveReadingAnnotations(
	attemptId: string,
	passage: string,
	items: readonly ReadingAnnotation[],
	storage: Partial<StorageLike> | undefined = defaultStorage(),
	now: () => number = Date.now,
): ReadingAnnotation[] {
	return saveSurfaceAnnotations(
		attemptId,
		DEFAULT_PASSAGE_SURFACE_ID,
		passage,
		items,
		storage,
		now,
	);
}

/** Xoá toàn bộ highlight/ghi chú bài đọc trên trình duyệt hiện tại (gọi khi đăng xuất / đổi tài khoản). */
export function clearAllReadingAnnotationsStorage(
	storage: Partial<StorageLike> | undefined = defaultStorage(),
): void {
	if (!storage) return;
	const keys = listReadingAnnotationKeys(storage);
	for (const key of keys) {
		try {
			storage.removeItem?.(key);
		} catch {
			// Best-effort cleanup
		}
	}
}

/**
 * React hook đa bề mặt (storage v2) đồng bộ ngay trong pha render (không nháy rỗng
 * khi reload hay qua `QuizResumeDialog`, và không ghi storage trong render/effect).
 */
export function useStudyAnnotationsStorage(attemptId: string | null) {
	const syncKey = attemptId ?? "";
	const [state, setState] = useState<{
		key: string;
		surfaces: Record<string, SurfaceAnnotationState>;
	}>(() => ({
		key: syncKey,
		surfaces: attemptId ? loadAllSurfaceAnnotations(attemptId) : {},
	}));

	let currentSurfaces = state.surfaces;
	if (state.key !== syncKey) {
		currentSurfaces = attemptId ? loadAllSurfaceAnnotations(attemptId) : {};
		setState({ key: syncKey, surfaces: currentSurfaces });
	}

	const surfacesRef = useRef(currentSurfaces);
	surfacesRef.current = currentSurfaces;

	const getSurfaceItems = useCallback(
		(surfaceId: string, content: string): readonly ReadingAnnotation[] => {
			if (!attemptId || !content || !isValidSurfaceId(surfaceId)) return [];
			const entry = currentSurfaces[surfaceId];
			if (!entry || entry.contentHash !== hashPassage(content)) return [];
			const model = buildPassageModel(content);
			return normalizeReadingAnnotations(
				entry.items,
				model.canonicalText.length,
			);
		},
		[attemptId, currentSurfaces],
	);

	const setSurfaceItems = useCallback(
		(surfaceId: string, content: string, next: ReadingAnnotation[]) => {
			if (!attemptId || !content || !isValidSurfaceId(surfaceId)) return;
			const normalized = saveSurfaceAnnotations(
				attemptId,
				surfaceId,
				content,
				next,
			);
			const contentHash = hashPassage(content);
			setState((prev) => {
				const base = prev.key === attemptId ? prev.surfaces : {};
				const updated: Record<string, SurfaceAnnotationState> = { ...base };
				if (normalized.length === 0) {
					delete updated[surfaceId];
				} else {
					updated[surfaceId] = { contentHash, items: normalized };
				}
				return { key: attemptId, surfaces: updated };
			});
		},
		[attemptId],
	);

	const clearAll = useCallback(() => {
		if (!attemptId) return;
		clearAttemptAnnotations(attemptId);
		setState({ key: attemptId, surfaces: {} });
	}, [attemptId]);

	const totalCount = useMemo(() => {
		let sum = 0;
		for (const entry of Object.values(currentSurfaces)) {
			sum += entry.items.length;
		}
		return sum;
	}, [currentSurfaces]);

	return {
		getSurfaceItems,
		setSurfaceItems,
		clearAll,
		totalCount,
	};
}

/**
 * React hook tương thích ngược cho bề mặt `"passage"` đơn lẻ.
 */
export function useReadingAnnotationsStorage(
	attemptId: string | null,
	passage: string,
): [ReadingAnnotation[], (next: ReadingAnnotation[]) => void] {
	const syncKey =
		attemptId && passage ? `${attemptId}::${hashPassage(passage)}` : "";

	const [state, setState] = useState<{
		key: string;
		items: ReadingAnnotation[];
	}>(() => ({
		key: syncKey,
		items:
			attemptId && passage ? loadReadingAnnotations(attemptId, passage) : [],
	}));

	let currentItems = state.items;
	if (state.key !== syncKey) {
		currentItems =
			attemptId && passage ? loadReadingAnnotations(attemptId, passage) : [];
		setState({ key: syncKey, items: currentItems });
	}

	const setItems = useCallback(
		(next: ReadingAnnotation[]) => {
			if (!attemptId || !passage) return;
			const nextKey = `${attemptId}::${hashPassage(passage)}`;
			const normalized = saveReadingAnnotations(attemptId, passage, next);
			setState({ key: nextKey, items: normalized });
		},
		[attemptId, passage],
	);

	return [currentItems, setItems];
}
