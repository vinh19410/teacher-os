import type {
	KernelVocabDeckRow,
	KernelVocabGroupRow,
} from "@teacher-os/api/contracts";
import { describe, expect, it } from "vitest";
import {
	areAllSelectedDecksInGroup,
	chunkBulkMoveDeckIds,
	groupTeacherVocabDecks,
	hasClassId,
	resolveTeacherVocabSourceScope,
} from "./vocab-deck-folders";

function makeDeck(
	overrides: Partial<KernelVocabDeckRow> & { id: string },
): KernelVocabDeckRow {
	return {
		classId: null,
		groupId: null,
		title: `Deck ${overrides.id}`,
		lang: "en",
		wordCount: 10,
		createdAt: "2026-12-01T00:00:00.000Z",
		sourceLibraryDeckId: null,
		...overrides,
	};
}

function makeGroup(
	overrides: Partial<KernelVocabGroupRow> & { id: string; name: string },
): KernelVocabGroupRow {
	return {
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
		...overrides,
	};
}

describe("vocab-deck-folders helpers", () => {
	it("groups decks into sorted non-empty folders with ungrouped last and puts orphan groupId decks into ungrouped", () => {
		const groups = [
			makeGroup({ id: "grp-toeic", name: "TOEIC 600" }),
			makeGroup({ id: "grp-empty", name: "Empty Group" }),
			makeGroup({ id: "grp-ielts", name: "IELTS Speaking" }),
		];
		const decks = [
			makeDeck({ id: "d-un", groupId: null, wordCount: 5 }),
			makeDeck({ id: "d-orphan", groupId: "grp-deleted", wordCount: 7 }),
			makeDeck({ id: "d-t1", groupId: "grp-toeic", wordCount: 12 }),
			makeDeck({ id: "d-i1", groupId: "grp-ielts", wordCount: 20 }),
			makeDeck({ id: "d-i2", groupId: "grp-ielts", wordCount: 15 }),
		];

		const sections = groupTeacherVocabDecks(decks, groups);
		expect(sections.map((s) => s.key)).toEqual([
			"grp-ielts",
			"grp-toeic",
			"ungrouped",
		]);
		expect(sections[0]).toMatchObject({
			key: "grp-ielts",
			groupId: "grp-ielts",
			name: "IELTS Speaking",
			totalWords: 35,
			isUngrouped: false,
		});
		expect(sections[0]?.decks.map((d) => d.id)).toEqual(["d-i1", "d-i2"]);
		expect(sections[1]).toMatchObject({
			key: "grp-toeic",
			groupId: "grp-toeic",
			name: "TOEIC 600",
			totalWords: 12,
			isUngrouped: false,
		});
		expect(sections[2]).toMatchObject({
			key: "ungrouped",
			groupId: null,
			name: "Chưa phân nhóm",
			totalWords: 12,
			isUngrouped: true,
		});
		expect(sections[2]?.decks.map((d) => d.id)).toEqual(["d-un", "d-orphan"]);
	});

	it("returns empty array when decks list is empty even if groups exist", () => {
		const groups = [makeGroup({ id: "grp-1", name: "IELTS" })];
		expect(groupTeacherVocabDecks([], groups)).toEqual([]);
	});

	it("dedupes and chunks bulk move deckIds by 50", () => {
		const ids = [
			...Array.from({ length: 55 }, (_, i) => `d-${i + 1}`),
			"d-1",
			"d-2",
		];
		const chunks = chunkBulkMoveDeckIds(ids);
		expect(chunks).toHaveLength(2);
		expect(chunks[0]).toHaveLength(50);
		expect(chunks[1]).toHaveLength(5);
		expect(chunks[1]).toEqual(["d-51", "d-52", "d-53", "d-54", "d-55"]);
		expect(chunkBulkMoveDeckIds([])).toEqual([]);
	});

	it("checks raw deck.groupId in areAllSelectedDecksInGroup so orphan groupId decks can still be moved to ungrouped", () => {
		const decks = [
			makeDeck({ id: "d-null", groupId: null }),
			makeDeck({ id: "d-g1", groupId: "grp-1" }),
			makeDeck({ id: "d-orphan", groupId: "grp-deleted" }),
		];

		expect(areAllSelectedDecksInGroup(decks, new Set(["d-null"]), null)).toBe(
			true,
		);
		expect(areAllSelectedDecksInGroup(decks, new Set(["d-orphan"]), null)).toBe(
			false,
		);
		expect(areAllSelectedDecksInGroup(decks, new Set(["d-g1"]), "grp-1")).toBe(
			true,
		);
		expect(
			areAllSelectedDecksInGroup(decks, new Set(["d-g1", "d-null"]), "grp-1"),
		).toBe(false);
		expect(areAllSelectedDecksInGroup(decks, new Set(), null)).toBe(true);
	});

	it("checks hasClassId and resolves teacher vocab source scope with safe stale fallback", () => {
		expect(hasClassId(makeDeck({ id: "d1", classId: null }))).toBe(false);
		expect(hasClassId(makeDeck({ id: "d2", classId: "   " }))).toBe(false);
		expect(hasClassId(makeDeck({ id: "d3", classId: "cl-1" }))).toBe(true);

		const classes = [
			{ id: "cl-b", name: "Beta" },
			{ id: "cl-a", name: "Alpha" },
		];
		const decks = [
			makeDeck({ id: "d-ind", classId: null }),
			makeDeck({ id: "d-cl-a", classId: "cl-a" }),
			makeDeck({ id: "d-cl-b", classId: "cl-b" }),
		];

		// Default "all" (group detail mode) keeps "all" first and falls back stale class filter to "all"
		const detailDefault = resolveTeacherVocabSourceScope({
			scopedDecks: decks,
			classes,
			isHubMode: true,
			sourceFilter: "class:cl-missing",
			defaultSourceFilter: "all",
		});
		expect(detailDefault.effectiveSourceFilter).toBe("all");
		expect(detailDefault.sourceOptions.map((o) => o.value)).toEqual([
			"all",
			"independent",
			"all-classes",
			"class:cl-a",
			"class:cl-b",
		]);
		expect(detailDefault.decks).toHaveLength(3);

		// Hub default keeps "independent" first and falls back stale filter to "independent"
		const hubStale = resolveTeacherVocabSourceScope({
			scopedDecks: decks,
			classes,
			isHubMode: true,
			sourceFilter: "class:cl-missing",
			defaultSourceFilter: "independent",
		});
		expect(hubStale.effectiveSourceFilter).toBe("independent");
		expect(hubStale.decks.map((d) => d.id)).toEqual(["d-ind"]);

		// Class mode bypasses source options and returns all scoped decks
		const classDeck = decks[1];
		expect(classDeck).toBeDefined();
		if (!classDeck) return;
		const classScope = resolveTeacherVocabSourceScope({
			scopedDecks: [classDeck],
			classes,
			isHubMode: false,
			sourceFilter: "independent",
			defaultSourceFilter: "all",
		});
		expect(classScope.effectiveSourceFilter).toBe("all");
		expect(classScope.sourceOptions).toEqual([]);
		expect(classScope.decks.map((d) => d.id)).toEqual(["d-cl-a"]);
	});
});
