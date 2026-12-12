import { describe, expect, it, vi } from "vitest";
import {
	applyWatchedState,
	clearOnboardingChecklistState,
	ONBOARDING_CHECKLIST_STORAGE_PREFIX,
	type OnboardingChecklistStorageLike,
	onboardingChecklistStorageKey,
	readOnboardingChecklistState,
	writeOnboardingChecklistState,
} from "./onboarding-checklist-store";

function createMemoryStorage(): OnboardingChecklistStorageLike {
	const map = new Map<string, string>();
	return {
		getItem: (key) => map.get(key) ?? null,
		setItem: (key, value) => {
			map.set(key, value);
		},
		removeItem: (key) => {
			map.delete(key);
		},
	};
}

describe("onboarding-checklist-store", () => {
	it("isolates persisted state by userId using student_onboarding_checklist_v1:<userId>", () => {
		const storage = createMemoryStorage();
		expect(onboardingChecklistStorageKey("user-a")).toBe(
			`${ONBOARDING_CHECKLIST_STORAGE_PREFIX}user-a`,
		);

		const savedA = writeOnboardingChecklistState(
			"user-a",
			{
				watchedIds: ["schedule-zoom", "vocab-srs"],
				collapsed: true,
				dismissed: false,
			},
			storage,
		);
		expect(savedA).toBe(true);

		const savedB = writeOnboardingChecklistState(
			"user-b",
			{
				watchedIds: ["history-progress"],
				collapsed: false,
				dismissed: true,
			},
			storage,
		);
		expect(savedB).toBe(true);

		expect(readOnboardingChecklistState("user-a", storage)).toEqual({
			watchedIds: ["schedule-zoom", "vocab-srs"],
			collapsed: true,
			dismissed: false,
		});
		expect(readOnboardingChecklistState("user-b", storage)).toEqual({
			watchedIds: ["history-progress"],
			collapsed: false,
			dismissed: true,
		});
		expect(readOnboardingChecklistState("user-c", storage)).toEqual({
			watchedIds: [],
			collapsed: false,
			dismissed: false,
		});

		clearOnboardingChecklistState("user-a", storage);
		expect(readOnboardingChecklistState("user-a", storage)).toEqual({
			watchedIds: [],
			collapsed: false,
			dismissed: false,
		});
		expect(readOnboardingChecklistState("user-b", storage).dismissed).toBe(
			true,
		);
	});

	it("sanitizes corrupted JSON, unknown video IDs, and duplicates safely", () => {
		const storage = createMemoryStorage();
		storage.setItem(onboardingChecklistStorageKey("u1"), "{not-valid-json");
		expect(readOnboardingChecklistState("u1", storage)).toEqual({
			watchedIds: [],
			collapsed: false,
			dismissed: false,
		});

		storage.setItem(
			onboardingChecklistStorageKey("u1"),
			JSON.stringify({
				watchedIds: [
					"schedule-zoom",
					"schedule-zoom",
					"unknown-video",
					42,
					"vocab-srs",
				],
				collapsed: "yes",
				dismissed: true,
			}),
		);
		expect(readOnboardingChecklistState("u1", storage)).toEqual({
			watchedIds: ["schedule-zoom", "vocab-srs"],
			collapsed: false,
			dismissed: true,
		});
	});

	it("handles throwing localStorage gracefully without crashing", () => {
		const brokenStorage: OnboardingChecklistStorageLike = {
			getItem: vi.fn(() => {
				throw new Error("SecurityError");
			}),
			setItem: vi.fn(() => {
				throw new Error("QuotaExceededError");
			}),
			removeItem: vi.fn(() => {
				throw new Error("SecurityError");
			}),
		};

		expect(readOnboardingChecklistState("u1", brokenStorage)).toEqual({
			watchedIds: [],
			collapsed: false,
			dismissed: false,
		});
		expect(
			writeOnboardingChecklistState(
				"u1",
				{ watchedIds: ["schedule-zoom"], collapsed: false, dismissed: false },
				brokenStorage,
			),
		).toBe(false);
		expect(() =>
			clearOnboardingChecklistState("u1", brokenStorage),
		).not.toThrow();
	});

	it("returns default state and refuses writes for blank userId or null storage", () => {
		const storage = createMemoryStorage();
		expect(
			writeOnboardingChecklistState(
				"   ",
				{ watchedIds: ["schedule-zoom"], collapsed: true, dismissed: false },
				storage,
			),
		).toBe(false);
		expect(readOnboardingChecklistState("   ", storage)).toEqual({
			watchedIds: [],
			collapsed: false,
			dismissed: false,
		});
		expect(readOnboardingChecklistState("u1", null)).toEqual({
			watchedIds: [],
			collapsed: false,
			dismissed: false,
		});
	});

	it("applies watched state immutably without duplicates", () => {
		const initial = {
			watchedIds: [],
			collapsed: false,
			dismissed: false,
		};
		const afterMark = applyWatchedState(initial, "schedule-zoom", true);
		expect(afterMark.watchedIds).toEqual(["schedule-zoom"]);
		const afterDuplicate = applyWatchedState(afterMark, "schedule-zoom", true);
		expect(afterDuplicate.watchedIds).toEqual(["schedule-zoom"]);
		const afterUnmark = applyWatchedState(
			afterDuplicate,
			"schedule-zoom",
			false,
		);
		expect(afterUnmark.watchedIds).toEqual([]);
	});
});
