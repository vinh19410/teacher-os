import type {
	KernelVocabDeckRow,
	KernelVocabGroupRow,
} from "@teacher-os/api/contracts";
import { describe, expect, it } from "vitest";
import {
	areAllSelectedDecksInGroup,
	buildTargetVocabDeckProvenance,
	chunkBulkDeleteDeckIds,
	chunkBulkMoveDeckIds,
	groupTeacherVocabDecks,
	hasClassId,
	isVocabDeckAlreadyInTarget,
	pickDefaultGroupSourceKey,
	resolveGroupSourceBuckets,
	resolveTeacherVocabSourceScope,
	resolveVocabBulkDeleteContext,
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

	it("detects canonical target deck provenance across direct, transitive sibling, reverse hub, library cross-path, and self-target", () => {
		const targetDecks = [
			makeDeck({
				id: "dst-1",
				classId: "cl-target",
				title: "Dst 1",
				sourceDeckId: "src-direct",
			}),
			makeDeck({
				id: "dst-lib",
				classId: "cl-target",
				title: "Dst Lib",
				sourceLibraryDeckId: "lib-1",
			}),
		];
		const provenance = buildTargetVocabDeckProvenance(targetDecks);

		// 1. Direct clone (dst.sourceDeckId === src.id)
		expect(
			isVocabDeckAlreadyInTarget(
				makeDeck({ id: "src-direct", classId: null, title: "Direct" }),
				"cl-target",
				provenance,
			),
		).toBe(true);

		// 2. Transitive sibling (src.sourceDeckId === dst.sourceDeckId)
		expect(
			isVocabDeckAlreadyInTarget(
				makeDeck({
					id: "src-sibling",
					classId: "cl-other",
					title: "Sibling",
					sourceDeckId: "src-direct",
				}),
				"cl-target",
				provenance,
			),
		).toBe(true);

		// 3. Reverse to hub/target (src.sourceDeckId === dst.id)
		expect(
			isVocabDeckAlreadyInTarget(
				makeDeck({
					id: "src-child",
					classId: "cl-other",
					title: "Child",
					sourceDeckId: "dst-1",
				}),
				"cl-target",
				provenance,
			),
		).toBe(true);

		// 4. Library cross-path (src.sourceLibraryDeckId === dst.sourceLibraryDeckId)
		expect(
			isVocabDeckAlreadyInTarget(
				makeDeck({
					id: "src-hub-lib",
					classId: null,
					title: "Hub Lib",
					sourceLibraryDeckId: "lib-1",
				}),
				"cl-target",
				provenance,
			),
		).toBe(true);

		// 5. Self-target (same classId)
		expect(
			isVocabDeckAlreadyInTarget(
				makeDeck({ id: "dst-unlisted", classId: "cl-target", title: "Self" }),
				"cl-target",
				provenance,
			),
		).toBe(true);

		// 6. Unrelated deck -> false
		expect(
			isVocabDeckAlreadyInTarget(
				makeDeck({
					id: "src-fresh",
					classId: "cl-other",
					title: "Fresh",
					sourceDeckId: "other-origin",
					sourceLibraryDeckId: "lib-other",
				}),
				"cl-target",
				provenance,
			),
		).toBe(false);
	});

	it("builds ordered group source buckets (Ngân hàng riêng first, classes sorted vi) and picks default source key", () => {
		const decks = [
			makeDeck({ id: "d-b", classId: "cl-b", title: "B1" }),
			makeDeck({ id: "d-hub", classId: null, title: "Hub 1" }),
			makeDeck({ id: "d-a", classId: "cl-a", title: "A1" }),
		];
		const classesById = new Map([
			["cl-b", { id: "cl-b", name: "TOEIC 700" }],
			["cl-a", { id: "cl-a", name: "IELTS 6.5" }],
		]);
		const buckets = resolveGroupSourceBuckets(decks, classesById);

		expect(buckets.map((b) => [b.key, b.label, b.sourceClassId])).toEqual([
			["independent", "Ngân hàng riêng", null],
			["class:cl-a", "Lớp IELTS 6.5", "cl-a"],
			["class:cl-b", "Lớp TOEIC 700", "cl-b"],
		]);

		expect(pickDefaultGroupSourceKey(buckets, "class:cl-b")).toBe("class:cl-b");
		expect(pickDefaultGroupSourceKey(buckets, "all-classes")).toBe(
			"class:cl-a",
		);
		expect(pickDefaultGroupSourceKey(buckets, "all")).toBe("independent");
		expect(pickDefaultGroupSourceKey(buckets, "class:missing")).toBe(
			"independent",
		);
		expect(
			pickDefaultGroupSourceKey(
				buckets.filter((b) => b.key === "independent"),
				"all-classes",
			),
		).toBe("independent");
		expect(pickDefaultGroupSourceKey([])).toBe("");
	});

	it("dedupes and chunks bulk delete deckIds by 50", () => {
		const ids = [
			...Array.from({ length: 60 }, (_, i) => `del-${i + 1}`),
			"del-1",
			"del-2",
		];
		const chunks = chunkBulkDeleteDeckIds(ids);
		expect(chunks).toHaveLength(2);
		expect(chunks[0]).toHaveLength(50);
		expect(chunks[1]).toHaveLength(10);
		expect(chunks[1]).toEqual(
			Array.from({ length: 10 }, (_, i) => `del-${i + 51}`),
		);
		expect(chunkBulkDeleteDeckIds([])).toEqual([]);
	});

	it("resolves bulk delete context across class mode, hub single-class, hub multi-class, independent, mixed, and preview truncation", () => {
		const classNameById = new Map([
			["cl-1", "IELTS 6.5"],
			["cl-2", "TOEIC 750"],
		]);
		const decks = [
			makeDeck({ id: "d1", classId: "cl-1", title: "D1", wordCount: 10 }),
			makeDeck({ id: "d2", classId: "cl-1", title: "D2", wordCount: 15 }),
			makeDeck({ id: "d3", classId: "cl-2", title: "D3", wordCount: 20 }),
			makeDeck({ id: "d4", classId: null, title: "Hub1", wordCount: 5 }),
			makeDeck({ id: "d5", classId: "cl-1", title: "D5", wordCount: 12 }),
			makeDeck({ id: "d6", classId: "cl-1", title: "D6", wordCount: 8 }),
			makeDeck({ id: "d7", classId: "cl-1", title: "D7", wordCount: 7 }),
		];

		// (a) Class mode (targetClassId != null) with >5 decks -> preview capped at 5
		const classCtx = resolveVocabBulkDeleteContext({
			filteredDecks: decks.filter((d) => d.classId === "cl-1"),
			selectedDeckIds: new Set(["d1", "d2", "d5", "d6", "d7", "hidden-other"]),
			targetClassId: "cl-1",
			classNameById,
		});
		expect(classCtx).toEqual({
			isClassContext: true,
			className: "IELTS 6.5",
			deckCount: 5,
			totalWords: 52,
			previewDecks: [
				{ id: "d1", title: "D1" },
				{ id: "d2", title: "D2" },
				{ id: "d5", title: "D5" },
				{ id: "d6", title: "D6" },
				{ id: "d7", title: "D7" },
			],
			remainingPreviewCount: 0,
		});

		const truncatedCtx = resolveVocabBulkDeleteContext({
			filteredDecks: decks.filter((d) => d.classId === "cl-1"),
			selectedDeckIds: new Set(["d1", "d2", "d5", "d6", "d7"]),
			targetClassId: "cl-1",
			classNameById,
			previewLimit: 3,
		});
		expect(truncatedCtx.previewDecks).toHaveLength(3);
		expect(truncatedCtx.remainingPreviewCount).toBe(2);

		// (b) Hub mode with all selected decks in 1 class
		expect(
			resolveVocabBulkDeleteContext({
				filteredDecks: decks,
				selectedDeckIds: new Set(["d1", "d2"]),
				targetClassId: null,
				classNameById,
			}),
		).toMatchObject({
			isClassContext: true,
			className: "IELTS 6.5",
			deckCount: 2,
			totalWords: 25,
		});

		// (c) Hub mode with selected decks across 2 classes -> isClassContext true, className null
		expect(
			resolveVocabBulkDeleteContext({
				filteredDecks: decks,
				selectedDeckIds: new Set(["d1", "d3"]),
				targetClassId: null,
				classNameById,
			}),
		).toMatchObject({
			isClassContext: true,
			className: null,
			deckCount: 2,
			totalWords: 30,
		});

		// (d) Hub mode with independent decks -> isClassContext false
		expect(
			resolveVocabBulkDeleteContext({
				filteredDecks: decks,
				selectedDeckIds: new Set(["d4"]),
				targetClassId: null,
				classNameById,
			}),
		).toMatchObject({
			isClassContext: false,
			className: null,
			deckCount: 1,
			totalWords: 5,
		});

		// (e) Hub mode with mixed class + independent decks -> isClassContext false
		expect(
			resolveVocabBulkDeleteContext({
				filteredDecks: decks,
				selectedDeckIds: new Set(["d1", "d4"]),
				targetClassId: null,
				classNameById,
			}),
		).toMatchObject({
			isClassContext: false,
			className: null,
			deckCount: 2,
			totalWords: 15,
		});
	});
});
