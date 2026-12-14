// @vitest-environment jsdom

import {
	hashPassage,
	type ReadingAnnotation,
} from "@teacher-os/ui/lib/reading-annotations";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	clearAllReadingAnnotationsStorage,
	clearAttemptAnnotations,
	DEFAULT_PASSAGE_SURFACE_ID,
	loadAllSurfaceAnnotations,
	loadReadingAnnotations,
	loadSurfaceAnnotations,
	READING_ANNOTATIONS_MAX_BYTES,
	READING_ANNOTATIONS_MAX_STORED_ATTEMPTS,
	readingAnnotationsStorageKey,
	saveReadingAnnotations,
	saveSurfaceAnnotations,
	useReadingAnnotationsStorage,
	useStudyAnnotationsStorage,
} from "@/lib/reading-annotations-store";
import { syncActiveStudentUser } from "@/lib/student-org-storage";

afterEach(() => {
	cleanup();
	localStorage.clear();
});

function createMemoryStorage(): Storage & {
	setSpy: ReturnType<typeof vi.fn>;
	removeSpy: ReturnType<typeof vi.fn>;
	getSpy: ReturnType<typeof vi.fn>;
} {
	const map = new Map<string, string>();
	const getSpy = vi.fn((key: string) => map.get(key) ?? null);
	const setSpy = vi.fn((key: string, value: string) => {
		map.set(key, value);
	});
	const removeSpy = vi.fn((key: string) => {
		map.delete(key);
	});
	return {
		get length() {
			return map.size;
		},
		clear() {
			map.clear();
		},
		key(index: number) {
			return Array.from(map.keys())[index] ?? null;
		},
		getItem: getSpy,
		setItem: setSpy,
		removeItem: removeSpy,
		getSpy,
		setSpy,
		removeSpy,
	};
}

describe("reading-annotations-store", () => {
	it("uses a distinct key prefix separate from quiz-attempt answer mirror", () => {
		expect(readingAnnotationsStorageKey("att-123")).toBe(
			"quiz-reading-annotations:att-123",
		);
	});

	it("loads valid annotations, rejects corrupted/oversized/hash-mismatched/poisoned payloads, validates HTML canonicalText length, and never writes in load", () => {
		const htmlPassage = "<p>An là <strong>học sinh</strong> giỏi.</p>";
		// Parsed canonicalText is "An là học sinh giỏi." (length 20), NOT raw HTML length (43).
		const storage = createMemoryStorage();
		const valid: ReadingAnnotation[] = [
			{ id: "hl-1", start: 0, end: 5, note: "Đầu câu" },
		];
		saveReadingAnnotations("att-1", htmlPassage, valid, storage);
		storage.setSpy.mockClear();
		storage.removeSpy.mockClear();

		// Valid round-trip
		expect(loadReadingAnnotations("att-1", htmlPassage, storage)).toEqual(
			valid,
		);
		expect(storage.setSpy).not.toHaveBeenCalled();
		expect(storage.removeSpy).not.toHaveBeenCalled();

		// Hash mismatch (teacher edited passage) -> returns [] and NEVER mutates storage
		expect(
			loadReadingAnnotations("att-1", "<p>Bài đọc đã sửa.</p>", storage),
		).toEqual([]);
		expect(storage.setSpy).not.toHaveBeenCalled();
		expect(storage.removeSpy).not.toHaveBeenCalled();

		// Oversized raw JSON (> 256 KB) -> []
		storage.setItem(
			readingAnnotationsStorageKey("att-big"),
			"x".repeat(READING_ANNOTATIONS_MAX_BYTES + 10),
		);
		expect(loadReadingAnnotations("att-big", htmlPassage, storage)).toEqual([]);

		// Malformed JSON -> []
		storage.setItem(readingAnnotationsStorageKey("att-bad"), "{not-json");
		expect(loadReadingAnnotations("att-bad", htmlPassage, storage)).toEqual([]);

		// Poisoned v1 payload (selector injection id, __proto__, NaN, float, out-of-canonical-bounds > 20)
		const passageHash = hashPassage(htmlPassage);
		storage.setItem(
			readingAnnotationsStorageKey("att-poison"),
			JSON.stringify({
				v: 1,
				passageHash,
				updatedAt: Date.now(),
				items: [
					{ id: "ok-1", start: 0, end: 5, note: "safe" },
					{ id: "oob-html", start: 10, end: 35, note: "beyond canonical 20" },
					{ id: 'bad"id', start: 6, end: 9, note: "css injection" },
					{ id: "__proto__", start: 6, end: 9, note: "proto" },
					{ id: "float", start: 6.5, end: 9, note: "float" },
					{ id: "nan", start: null, end: 9, note: "nan" },
				],
			}),
		);
		expect(loadReadingAnnotations("att-poison", htmlPassage, storage)).toEqual([
			{ id: "ok-1", start: 0, end: 5, note: "safe" },
		]);

		// Private-mode getItem throwing -> []
		const throwingStorage = {
			...storage,
			getItem: () => {
				throw new Error("SecurityError");
			},
		};
		expect(
			loadReadingAnnotations("att-1", htmlPassage, throwingStorage),
		).toEqual([]);
	});

	it("removes key when empty, enforces LRU cap of 25 attempts without touching unrelated keys, and evicts on QuotaExceededError", () => {
		const passage = "<p>Tea history</p>";
		const storage = createMemoryStorage();
		storage.setItem("quiz-attempt:keep-me", '{"answers":{}}');
		storage.setItem("active_student_org_id", "org-1");

		let clock = 1000;
		const total = READING_ANNOTATIONS_MAX_STORED_ATTEMPTS + 3;
		for (let i = 1; i <= total; i += 1) {
			clock += 100;
			saveReadingAnnotations(
				`att-${i}`,
				passage,
				[{ id: `hl-${i}`, start: 0, end: 3, note: "" }],
				storage,
				() => clock,
			);
		}

		// Oldest 3 reading keys evicted; newest 25 kept; unrelated keys untouched
		expect(storage.getItem(readingAnnotationsStorageKey("att-1"))).toBeNull();
		expect(storage.getItem(readingAnnotationsStorageKey("att-2"))).toBeNull();
		expect(storage.getItem(readingAnnotationsStorageKey("att-3"))).toBeNull();
		expect(
			storage.getItem(readingAnnotationsStorageKey("att-4")),
		).not.toBeNull();
		expect(
			storage.getItem(readingAnnotationsStorageKey(`att-${total}`)),
		).not.toBeNull();
		expect(storage.getItem("quiz-attempt:keep-me")).toBe('{"answers":{}}');
		expect(storage.getItem("active_student_org_id")).toBe("org-1");

		// Empty items removes the key
		saveReadingAnnotations(`att-${total}`, passage, [], storage);
		expect(
			storage.getItem(readingAnnotationsStorageKey(`att-${total}`)),
		).toBeNull();

		// QuotaExceededError triggers eviction of oldest reading keys and 1 retry
		let quotaThrownOnce = false;
		const quotaStorage: Storage = {
			get length() {
				return storage.length;
			},
			clear: () => storage.clear(),
			key: (idx) => storage.key(idx),
			getItem: (k) => storage.getItem(k),
			removeItem: (k) => storage.removeItem(k),
			setItem: (k, v) => {
				if (!quotaThrownOnce) {
					quotaThrownOnce = true;
					throw new DOMException("Quota exceeded", "QuotaExceededError");
				}
				storage.setItem(k, v);
			},
		};
		saveReadingAnnotations(
			"att-retry",
			passage,
			[{ id: "hl-r", start: 0, end: 3, note: "saved after evict" }],
			quotaStorage,
			() => clock + 500,
		);
		expect(loadReadingAnnotations("att-retry", passage, storage)).toEqual([
			{ id: "hl-r", start: 0, end: 3, note: "saved after evict" },
		]);
		expect(storage.getItem("quiz-attempt:keep-me")).toBe('{"answers":{}}');
	});

	it("clears all reading annotation keys on logout or account switch via syncActiveStudentUser while preserving unrelated keys", () => {
		const passage = "<p>Shared computer passage.</p>";
		localStorage.setItem("theme", "dark");
		syncActiveStudentUser("user-1");
		saveReadingAnnotations("att-u1", passage, [
			{ id: "hl-1", start: 0, end: 6, note: "Private note" },
		]);
		expect(
			localStorage.getItem(readingAnnotationsStorageKey("att-u1")),
		).not.toBeNull();

		// Switching to another student clears previous student's reading notes
		syncActiveStudentUser("user-2");
		expect(
			localStorage.getItem(readingAnnotationsStorageKey("att-u1")),
		).toBeNull();
		expect(localStorage.getItem("theme")).toBe("dark");

		// Logout clears reading notes too
		saveReadingAnnotations("att-u2", passage, [
			{ id: "hl-2", start: 0, end: 6, note: "User 2 note" },
		]);
		syncActiveStudentUser(null);
		expect(
			localStorage.getItem(readingAnnotationsStorageKey("att-u2")),
		).toBeNull();
		expect(localStorage.getItem("theme")).toBe("dark");

		// Direct helper works safely on minimal storage stub without key/length
		clearAllReadingAnnotationsStorage({
			getItem: () => null,
			setItem: () => undefined,
			removeItem: () => undefined,
		} as unknown as Storage);
	});

	it("useReadingAnnotationsStorage initializes synchronously without flash and updates cleanly across attemptId/passage changes", () => {
		const passage = "<p>Synchronous hydration passage.</p>";
		const seeded: ReadingAnnotation[] = [
			{ id: "hl-sync", start: 0, end: 11, note: "Preloaded" },
		];
		saveReadingAnnotations("att-sync", passage, seeded);

		// Synchronous initial read on first render (no empty flash!)
		const { result, rerender } = renderHook(
			({ id, text }: { id: string | null; text: string }) =>
				useReadingAnnotationsStorage(id, text),
			{ initialProps: { id: "att-sync" as string | null, text: passage } },
		);
		expect(result.current[0]).toEqual(seeded);

		// Writing updates both state and localStorage
		act(() => {
			result.current[1]([
				...seeded,
				{ id: "hl-2", start: 12, end: 21, note: "Added" },
			]);
		});
		expect(result.current[0]).toHaveLength(2);
		expect(loadReadingAnnotations("att-sync", passage)).toHaveLength(2);

		// Null attemptId returns [] without touching stored key
		rerender({ id: null, text: passage });
		expect(result.current[0]).toEqual([]);
		expect(loadReadingAnnotations("att-sync", passage)).toHaveLength(2);

		// Restoring attemptId reloads saved annotations synchronously
		rerender({ id: "att-sync", text: passage });
		expect(result.current[0]).toHaveLength(2);
	});

	it("migrates legacy v1 payloads into v2 surfaces['passage'] without data loss or write-on-read, and preserves sibling surfaces", () => {
		const storage = createMemoryStorage();
		const passage = "<p>Climate change affects coastal cities.</p>";
		const qStem = "Which cities are most affected?";
		const legacyItems: ReadingAnnotation[] = [
			{ id: "v1-hl", start: 0, end: 14, note: "Key phrase" },
		];

		// Seed legacy v1 payload directly
		storage.setItem(
			readingAnnotationsStorageKey("att-v1"),
			JSON.stringify({
				v: 1,
				passageHash: hashPassage(passage),
				updatedAt: 1_700_000_000_000,
				items: legacyItems,
			}),
		);
		storage.setSpy.mockClear();
		storage.removeSpy.mockClear();

		// Reading v1 maps seamlessly into surfaces["passage"] and NEVER writes during load
		expect(loadReadingAnnotations("att-v1", passage, storage)).toEqual(
			legacyItems,
		);
		expect(
			loadSurfaceAnnotations(
				"att-v1",
				DEFAULT_PASSAGE_SURFACE_ID,
				passage,
				storage,
			),
		).toEqual(legacyItems);
		const allV1 = loadAllSurfaceAnnotations("att-v1", storage);
		expect(allV1.passage?.items).toEqual(legacyItems);
		expect(storage.setSpy).not.toHaveBeenCalled();
		expect(storage.removeSpy).not.toHaveBeenCalled();

		// Saving a question surface upgrades the stored key to v2 while keeping the legacy passage annotations intact!
		saveSurfaceAnnotations(
			"att-v1",
			"q-0-stem",
			qStem,
			[{ id: "q0-hl", start: 6, end: 12, note: "", color: "green" }],
			storage,
		);
		const rawV2 = JSON.parse(
			storage.getItem(readingAnnotationsStorageKey("att-v1")) ?? "{}",
		) as { v: number; surfaces: Record<string, unknown> };
		expect(rawV2.v).toBe(2);
		expect(Object.keys(rawV2.surfaces).sort()).toEqual(["passage", "q-0-stem"]);
		expect(loadReadingAnnotations("att-v1", passage, storage)).toEqual(
			legacyItems,
		);
		expect(
			loadSurfaceAnnotations("att-v1", "q-0-stem", qStem, storage),
		).toEqual([{ id: "q0-hl", start: 6, end: 12, note: "", color: "green" }]);

		// Clearing only passage keeps q-0-stem alive
		saveReadingAnnotations("att-v1", passage, [], storage);
		expect(loadReadingAnnotations("att-v1", passage, storage)).toEqual([]);
		expect(
			loadSurfaceAnnotations("att-v1", "q-0-stem", qStem, storage),
		).toEqual([{ id: "q0-hl", start: 6, end: 12, note: "", color: "green" }]);

		// Clearing last surface deletes the storage key cleanly
		saveSurfaceAnnotations("att-v1", "q-0-stem", qStem, [], storage);
		expect(storage.getItem(readingAnnotationsStorageKey("att-v1"))).toBeNull();
	});

	it("enforces 256 KB cap on multi-surface v2 payloads, blocks prototype-polluting surfaceIds, and supports useStudyAnnotationsStorage", () => {
		const storage = createMemoryStorage();
		const bigText = "word ".repeat(6000);
		// Reject invalid surface IDs
		saveSurfaceAnnotations(
			"att-proto",
			"__proto__",
			bigText,
			[{ id: "x1", start: 0, end: 4, note: "" }],
			storage,
		);
		expect(
			storage.getItem(readingAnnotationsStorageKey("att-proto")),
		).toBeNull();

		// Enforce 256 KB cap across surfaces
		const hugeAnnotations: ReadingAnnotation[] = [];
		for (let i = 0; i < 200; i += 1) {
			hugeAnnotations.push({
				id: `h-${i}`,
				start: i * 5,
				end: i * 5 + 4,
				note: "n".repeat(900),
			});
		}
		// 1st surface fits (~185 KB)
		saveSurfaceAnnotations("att-cap", "s-1", bigText, hugeAnnotations, storage);
		const firstRaw = storage.getItem(readingAnnotationsStorageKey("att-cap"));
		expect(firstRaw).not.toBeNull();
		expect((firstRaw ?? "").length).toBeLessThanOrEqual(
			READING_ANNOTATIONS_MAX_BYTES,
		);
		// 2nd huge surface would push payload > 256 KB -> silently skipped, keeping existing stored payload <= 256 KB
		saveSurfaceAnnotations("att-cap", "s-2", bigText, hugeAnnotations, storage);
		const afterRaw = storage.getItem(readingAnnotationsStorageKey("att-cap"));
		expect(afterRaw).toBe(firstRaw);

		// Hook multi-surface test
		const passage = "<p>Hook multi-surface text.</p>";
		const qText = "Question stem text.";
		saveSurfaceAnnotations("att-hook", "passage", passage, [
			{ id: "p-1", start: 0, end: 4, note: "P note" },
		]);

		const { result } = renderHook(() => useStudyAnnotationsStorage("att-hook"));
		expect(result.current.totalCount).toBe(1);
		expect(result.current.getSurfaceItems("passage", passage)).toHaveLength(1);

		act(() => {
			result.current.setSurfaceItems("q-0-stem", qText, [
				{ id: "q-1", start: 0, end: 8, note: "", color: "blue" },
			]);
		});
		expect(result.current.totalCount).toBe(2);
		expect(result.current.getSurfaceItems("q-0-stem", qText)).toEqual([
			{ id: "q-1", start: 0, end: 8, note: "", color: "blue" },
		]);

		act(() => {
			result.current.clearAll();
		});
		expect(result.current.totalCount).toBe(0);
		expect(loadAllSurfaceAnnotations("att-hook")).toEqual({});

		// Direct clearAttemptAnnotations helper
		saveSurfaceAnnotations("att-clear", "q-1", qText, [
			{ id: "q-2", start: 0, end: 5, note: "" },
		]);
		clearAttemptAnnotations("att-clear");
		expect(loadSurfaceAnnotations("att-clear", "q-1", qText)).toEqual([]);
	});
});
