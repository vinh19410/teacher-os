import type {
	VocabOverview,
	VocabOverviewDeck,
} from "@teacher-os/api/contracts";
import { describe, expect, it } from "vitest";
import {
	buildStreakWeekDays,
	buildVocabOverviewSearch,
	filterVocabDecks,
	formatVocabDeckSourceLabel,
	getStudentDeckFolderMeta,
	getVocabDeckLearnedCount,
	getVocabDeckProgressPercent,
	getVocabDeckStatus,
	groupStudentVocabDecks,
	isVocabDeckDone,
	parseSafeVocabEntityId,
	parseVocabGroupDetailSearch,
	parseVocabOverviewSearch,
	resolveStudentVocabGroupDetail,
	resolveVocabHeroState,
	sortVocabDecks,
} from "./vocab-overview-helpers";

function makeDeck(
	overrides: Partial<VocabOverviewDeck> = {},
): VocabOverviewDeck {
	return {
		deckId: "deck-1",
		title: "Environment",
		className: "IELTS 6.5",
		source: "class",
		groupId: null,
		groupName: null,
		courseId: null,
		total: 20,
		newCount: 5,
		dueCount: 3,
		levelDistribution: [2, 3, 4, 4, 2],
		...overrides,
	};
}

function makeOverview(overrides: Partial<VocabOverview> = {}): VocabOverview {
	return {
		dueCount: 3,
		nextDueAt: null,
		upcomingCount: 0,
		learnedCount: 13,
		matureCount: 2,
		levelDistribution: [2, 3, 4, 4, 2],
		streak: 5,
		streakDays: [false, false, true, true, true, true, true],
		retention: 87,
		forecast: [3, 0, 0, 0, 0, 0, 0],
		decks: [makeDeck()],
		suggestions: [],
		...overrides,
	};
}

describe("vocab-overview-helpers", () => {
	it("parses and normalizes URL search state safely (f, lv, q)", () => {
		expect(parseVocabOverviewSearch({})).toEqual({});
		expect(
			parseVocabOverviewSearch({
				f: "all",
				lv: "0",
				q: "   ",
			}),
		).toEqual({});

		// TanStack Router parses numeric search values via JSON.parse
		expect(
			parseVocabOverviewSearch({
				f: "due",
				lv: 3,
				q: 18,
			}),
		).toEqual({
			f: "due",
			lv: 3,
			q: "18",
		});

		expect(
			parseVocabOverviewSearch({
				f: "done",
				lv: "5",
				q: "  \u202Eenv\u0000ironment  ",
			}),
		).toEqual({
			f: "done",
			lv: 5,
			q: "environment",
		});

		expect(
			parseVocabOverviewSearch({
				f: "unknown",
				lv: 6,
				q: "a".repeat(250),
			}),
		).toEqual({
			q: "a".repeat(200),
		});

		expect(
			buildVocabOverviewSearch({ f: "learning", lv: 2, q: "ielts" }),
		).toEqual({
			f: "learning",
			lv: 2,
			q: "ielts",
		});
	});

	it("guards deck progress and done state when total === 0 or dueCount > 0", () => {
		const emptyDeck = makeDeck({
			total: 0,
			newCount: 0,
			dueCount: 0,
			levelDistribution: [0, 0, 0, 0, 0],
		});
		expect(getVocabDeckLearnedCount(emptyDeck)).toBe(0);
		expect(getVocabDeckProgressPercent(emptyDeck)).toBe(0);
		expect(isVocabDeckDone(emptyDeck)).toBe(false);
		expect(getVocabDeckStatus(emptyDeck)).toBe("learning");

		const dueFullDeck = makeDeck({
			total: 10,
			newCount: 0,
			dueCount: 2,
			levelDistribution: [0, 4, 3, 2, 1],
		});
		expect(getVocabDeckLearnedCount(dueFullDeck)).toBe(10);
		expect(getVocabDeckProgressPercent(dueFullDeck)).toBe(100);
		expect(isVocabDeckDone(dueFullDeck)).toBe(false);
		expect(getVocabDeckStatus(dueFullDeck)).toBe("due");

		const doneDeck = makeDeck({
			total: 10,
			newCount: 0,
			dueCount: 0,
			levelDistribution: [0, 4, 3, 2, 1],
		});
		expect(isVocabDeckDone(doneDeck)).toBe(true);
		expect(getVocabDeckStatus(doneDeck)).toBe("done");
	});

	it("formats deck source labels preserving E2E invariants", () => {
		expect(
			formatVocabDeckSourceLabel(
				makeDeck({ source: "suggested", className: "" }),
			),
		).toBe("Gợi ý");
		expect(
			formatVocabDeckSourceLabel(
				makeDeck({ source: "library", className: "1000 Từ Cơ Bản" }),
			),
		).toBe("Khóa 1000 Từ Cơ Bản");
		expect(
			formatVocabDeckSourceLabel(
				makeDeck({ source: "library", className: "" }),
			),
		).toBe("Khóa học");
		expect(
			formatVocabDeckSourceLabel(
				makeDeck({ source: "class", className: "IELTS 6.5" }),
			),
		).toBe("Lớp IELTS 6.5");
		expect(
			formatVocabDeckSourceLabel(makeDeck({ source: "class", className: "" })),
		).toBe("Lớp học");
	});

	it("sorts and filters decks by status, memory level, and Vietnamese diacritic-insensitive query", () => {
		const d1 = makeDeck({
			deckId: "d1",
			title: "Môi trường",
			className: "IELTS Cơ bản",
			source: "class",
			dueCount: 0,
			newCount: 4,
			levelDistribution: [1, 0, 2, 0, 0],
		});
		const d2 = makeDeck({
			deckId: "d2",
			title: "Giáo dục",
			className: "Khóa Học Nền Tảng",
			source: "library",
			dueCount: 5,
			newCount: 0,
			levelDistribution: [0, 3, 0, 2, 0],
		});
		const d3 = makeDeck({
			deckId: "d3",
			title: "Sức khỏe",
			className: "",
			source: "suggested",
			total: 5,
			dueCount: 0,
			newCount: 0,
			levelDistribution: [0, 2, 1, 1, 1],
		});

		expect(sortVocabDecks([d1, d2, d3]).map((d) => d.deckId)).toEqual([
			"d2",
			"d1",
			"d3",
		]);
		expect(
			filterVocabDecks([d1, d2, d3], {
				filter: "done",
				level: null,
				query: "",
			}).map((d) => d.deckId),
		).toEqual(["d3"]);
		expect(
			filterVocabDecks([d1, d2, d3], {
				filter: "all",
				level: 1,
				query: "",
			}).map((d) => d.deckId),
		).toEqual(["d1"]);
		expect(
			filterVocabDecks([d1, d2, d3], {
				filter: "all",
				level: null,
				query: "moi truong",
			}).map((d) => d.deckId),
		).toEqual(["d1"]);
		expect(
			filterVocabDecks([d1, d2, d3], {
				filter: "all",
				level: null,
				query: "nen tang",
			}).map((d) => d.deckId),
		).toEqual(["d2"]);
	});

	it("resolves all 5 Hero states and picks topNewDeck independently of sortedDecks[0]", () => {
		// 1. no-decks with null vs non-null librarySummary (#573)
		const noDecksHidden = resolveVocabHeroState(
			makeOverview({ dueCount: 0, decks: [] }),
			null,
		);
		expect(noDecksHidden.kind).toBe("no-decks");
		if (noDecksHidden.kind === "no-decks") {
			expect(noDecksHidden.subtitle).not.toContain("bên dưới");
			expect(noDecksHidden.subtitle).not.toContain("Thư viện từ vựng");
		}

		const noDecksWithLib = resolveVocabHeroState(
			makeOverview({ dueCount: 0, decks: [] }),
			{ courseCount: 6, lessonCount: 48 },
		);
		expect(noDecksWithLib.kind).toBe("no-decks");
		if (noDecksWithLib.kind === "no-decks") {
			expect(noDecksWithLib.subtitle).toContain("Thư viện từ vựng");
		}

		// 2. due: topDueDeck is d-due (newCount=0), topNewDeck must pick d-new!
		const dueHero = resolveVocabHeroState(
			makeOverview({
				dueCount: 4,
				decks: [
					makeDeck({ deckId: "d-due", dueCount: 4, newCount: 0 }),
					makeDeck({ deckId: "d-new", dueCount: 0, newCount: 7 }),
				],
			}),
			null,
		);
		expect(dueHero.kind).toBe("due");
		if (dueHero.kind === "due") {
			expect(dueHero.topDueDeck.deckId).toBe("d-due");
			expect(dueHero.topNewDeck?.deckId).toBe("d-new");
			expect(dueHero.totalNewCount).toBe(7);
		}

		// 3. new-only: dueCount=0, totalNewCount>0, nextDueAt=null
		const newOnlyHero = resolveVocabHeroState(
			makeOverview({
				dueCount: 0,
				nextDueAt: null,
				decks: [makeDeck({ deckId: "d-fresh", dueCount: 0, newCount: 3 })],
			}),
			null,
		);
		expect(newOnlyHero.kind).toBe("new-only");
		if (newOnlyHero.kind === "new-only") {
			expect(newOnlyHero.totalNewCount).toBe(3);
			expect(newOnlyHero.topNewDeck.deckId).toBe("d-fresh");
		}

		// 4. caught-up: dueCount=0, nextDueAt!=null
		const caughtUpHero = resolveVocabHeroState(
			makeOverview({
				dueCount: 0,
				nextDueAt: 1_800_000_000_000,
				upcomingCount: 2,
				decks: [makeDeck({ deckId: "d-rev", dueCount: 0, newCount: 0 })],
			}),
			null,
		);
		expect(caughtUpHero.kind).toBe("caught-up");

		// 5. empty-decks + inconsistent fallback guard (dueCount > 0 with no matching due deck)
		const emptyDecksHero = resolveVocabHeroState(
			makeOverview({
				dueCount: 0,
				nextDueAt: null,
				decks: [
					makeDeck({ deckId: "d-zero", total: 0, dueCount: 0, newCount: 0 }),
				],
			}),
			null,
		);
		expect(emptyDecksHero.kind).toBe("empty-decks");

		const inconsistentFallback = resolveVocabHeroState(
			makeOverview({
				dueCount: 2,
				nextDueAt: null,
				decks: [
					makeDeck({ deckId: "d-none", total: 0, dueCount: 0, newCount: 0 }),
				],
			}),
			null,
		);
		expect(inconsistentFallback.kind).toBe("empty-decks");
	});

	it("builds 7 streak weekday labels anchored to Vietnam todayISO regardless of host timezone", () => {
		// 2026-11-27 is Friday (Thứ Sáu) -> T7, CN, T2, T3, T4, T5, Nay
		const days = buildStreakWeekDays("2026-11-27", [
			true,
			false,
			true,
			true,
			false,
			true,
			false,
		]);
		expect(days).toHaveLength(7);
		expect(days.map((d) => d.shortLabel)).toEqual([
			"T7",
			"CN",
			"T2",
			"T3",
			"T4",
			"T5",
			"Nay",
		]);
		expect(days.map((d) => d.fullLabel)).toEqual([
			"Thứ Bảy",
			"Chủ Nhật",
			"Thứ Hai",
			"Thứ Ba",
			"Thứ Tư",
			"Thứ Năm",
			"Hôm nay",
		]);
		expect(days.map((d) => d.done)).toEqual([
			true,
			false,
			true,
			true,
			false,
			true,
			false,
		]);
		expect(days[6]?.isToday).toBe(true);
		expect(days[5]?.isToday).toBe(false);
	});

	it("parses and sanitizes folder param ?g= in parseVocabOverviewSearch", () => {
		expect(parseVocabOverviewSearch({ g: "group:grp-1" })).toEqual({
			g: "group:grp-1",
		});
		expect(parseVocabOverviewSearch({ g: "library:course-1" })).toEqual({
			g: "library:course-1",
		});
		expect(parseVocabOverviewSearch({ g: "ungrouped" })).toEqual({
			g: "ungrouped",
		});
		expect(
			parseVocabOverviewSearch({ g: "  \u202egroup:abc\u0000  " }),
		).toEqual({
			g: "group:abc",
		});
		expect(parseVocabOverviewSearch({ g: "group:" })).toEqual({});
		expect(parseVocabOverviewSearch({ g: "library:   " })).toEqual({});
		expect(parseVocabOverviewSearch({ g: "unknown:1" })).toEqual({});
		expect(parseVocabOverviewSearch({ g: 123 })).toEqual({});

		const longLib = `library:${"a".repeat(250)}`;
		const parsedLong = parseVocabOverviewSearch({ g: longLib });
		expect(parsedLong.g).toHaveLength(200);
	});

	it("derives student folder metadata for group, ungrouped fallback, and library <= 200 chars", () => {
		expect(
			getStudentDeckFolderMeta(
				makeDeck({
					source: "class",
					groupId: "grp-1",
					groupName: "Ngữ pháp",
				}),
			),
		).toEqual({
			key: "group:grp-1",
			name: "Ngữ pháp",
			isUngrouped: false,
			groupId: "grp-1",
			courseId: null,
		});

		expect(
			getStudentDeckFolderMeta(
				makeDeck({
					source: "class",
					groupId: "grp-1",
					groupName: "   ",
				}),
			),
		).toEqual({
			key: "ungrouped",
			name: "Chưa phân nhóm",
			isUngrouped: true,
			groupId: null,
			courseId: null,
		});

		expect(
			getStudentDeckFolderMeta(
				makeDeck({
					source: "library",
					courseId: "crs-ielts",
					className: "IELTS Master",
				}),
			),
		).toEqual({
			key: "library:crs-ielts",
			name: "Khóa IELTS Master",
			isUngrouped: false,
			groupId: null,
			courseId: "crs-ielts",
		});

		// Never falls back library courseId to deck.className when courseId is missing/empty
		expect(
			getStudentDeckFolderMeta(
				makeDeck({
					source: "library",
					courseId: null,
					className: "IELTS Master",
				}),
			).courseId,
		).toBeNull();

		const longCourseId = "c".repeat(250);
		const longLibMeta = getStudentDeckFolderMeta(
			makeDeck({
				source: "library",
				courseId: longCourseId,
				className: "",
			}),
		);
		expect(longLibMeta.key).toHaveLength(200);
		expect(longLibMeta.name).toBe("Thư viện từ vựng");
		expect(longLibMeta.courseId).toBeNull();
	});

	it("filters decks by folderKey and Vietnamese accent-insensitive groupName query", () => {
		const decks = [
			makeDeck({
				deckId: "d1",
				title: "Unit 1",
				groupId: "g1",
				groupName: "Từ vựng Nâng Cao",
			}),
			makeDeck({
				deckId: "d2",
				title: "Unit 2",
				groupId: null,
				groupName: null,
			}),
			makeDeck({
				deckId: "d3",
				title: "Library Unit",
				source: "library",
				courseId: "c1",
				className: "Cơ bản",
			}),
		];

		expect(
			filterVocabDecks(decks, {
				filter: "all",
				level: null,
				query: "nang cao",
			}).map((d) => d.deckId),
		).toEqual(["d1"]);

		expect(
			filterVocabDecks(decks, {
				filter: "all",
				level: null,
				query: "",
				folderKey: "library:c1",
			}).map((d) => d.deckId),
		).toEqual(["d3"]);
	});

	it("groups student vocab decks by due > named > newCount > vi and computes defaultExpanded rules", () => {
		const grouped = groupStudentVocabDecks([
			makeDeck({
				deckId: "d-ungrouped-idle",
				title: "U",
				dueCount: 0,
				newCount: 0,
				total: 10,
				levelDistribution: [0, 0, 5, 5, 0],
				groupId: null,
				groupName: null,
			}),
			makeDeck({
				deckId: "d-alpha-new",
				title: "A",
				dueCount: 0,
				newCount: 4,
				total: 10,
				levelDistribution: [4, 2, 2, 2, 0],
				groupId: "g-a",
				groupName: "Alpha",
			}),
			makeDeck({
				deckId: "d-beta-idle",
				title: "B",
				dueCount: 0,
				newCount: 0,
				total: 10,
				levelDistribution: [0, 0, 10, 0, 0],
				groupId: "g-b",
				groupName: "Beta",
			}),
			makeDeck({
				deckId: "d-due-lib",
				title: "L",
				source: "library",
				courseId: "c-due",
				className: "Foundation",
				dueCount: 3,
				newCount: 1,
				total: 10,
				levelDistribution: [1, 3, 6, 0, 0],
			}),
		]);

		expect(grouped.hasNamedFolders).toBe(true);
		// Due folder rises to top, then named newCount>0, then named idle, then ungrouped idle
		expect(grouped.folders.map((f) => f.key)).toEqual([
			"library:c-due",
			"group:g-a",
			"group:g-b",
			"ungrouped",
		]);
		// Because anyDue && folders.length >= 4, only due folders expand by default
		expect(grouped.folders.map((f) => f.defaultExpanded)).toEqual([
			true,
			false,
			false,
			false,
		]);

		// All caught up (!anyDue && !anyNew): all folders expand
		const caughtUp = groupStudentVocabDecks([
			makeDeck({
				deckId: "c1",
				dueCount: 0,
				newCount: 0,
				groupId: "g1",
				groupName: "G1",
			}),
			makeDeck({
				deckId: "c2",
				dueCount: 0,
				newCount: 0,
				groupId: "g2",
				groupName: "G2",
			}),
			makeDeck({
				deckId: "c3",
				dueCount: 0,
				newCount: 0,
				groupId: "g3",
				groupName: "G3",
			}),
			makeDeck({
				deckId: "c4",
				dueCount: 0,
				newCount: 0,
				groupId: null,
				groupName: null,
			}),
		]);
		expect(caughtUp.folders.every((f) => f.defaultExpanded)).toBe(true);

		// Only ungrouped decks -> hasNamedFolders is false
		const ungroupedOnly = groupStudentVocabDecks([
			makeDeck({ deckId: "u1", groupId: null, groupName: null }),
		]);
		expect(ungroupedOnly.hasNamedFolders).toBe(false);
	});

	it("validates entity IDs fail-closed across repeated calls and parses group detail search", () => {
		expect(parseSafeVocabEntityId("  grp-1+a&b  ")).toBe("grp-1+a&b");
		for (const bad of [
			"",
			"   ",
			"grp 1",
			"grp\t1",
			".",
			"..",
			"a..b",
			"a/b",
			"a\\b",
			"a?x=1",
			"a#top",
			"a\u0000b",
			"a\u202Eb",
			"x".repeat(201),
			123,
			null,
		]) {
			expect(parseSafeVocabEntityId(bad)).toBeUndefined();
		}
		// Repeated calls with Bidi/control chars must stay deterministic (no /g lastIndex bug)
		expect(parseSafeVocabEntityId("bad\u202Eid")).toBeUndefined();
		expect(parseSafeVocabEntityId("bad\u202Eid")).toBeUndefined();

		expect(
			parseVocabGroupDetailSearch({
				f: "due",
				q: "  climate\u202E  ",
			}),
		).toEqual({ f: "due", q: "climate" });
		expect(parseVocabGroupDetailSearch({ f: "all", q: "   " })).toEqual({});
	});

	it("aggregates student vocab group detail, excludes library/unnamed decks, and guards 0-word division", () => {
		const decks = [
			makeDeck({
				deckId: "d-new",
				title: "New Deck",
				groupId: "grp-1",
				groupName: "IELTS Focus",
				dueCount: 0,
				newCount: 4,
				total: 10,
				levelDistribution: [1, 2, 1, 0, 0],
			}),
			makeDeck({
				deckId: "d-due",
				title: "Due Deck",
				groupId: "grp-1",
				groupName: "IELTS Focus",
				dueCount: 3,
				newCount: 0,
				total: 10,
				levelDistribution: [2, 3, 2, 2, 0],
			}),
			makeDeck({
				deckId: "d-lib",
				source: "library",
				courseId: "grp-1",
				className: "IELTS Focus",
				groupId: "grp-1",
				groupName: "IELTS Focus",
			}),
			makeDeck({
				deckId: "d-unnamed",
				groupId: "grp-1",
				groupName: "   ",
			}),
		];

		const detail = resolveStudentVocabGroupDetail(decks, "grp-1");
		expect(detail).not.toBeNull();
		expect(detail).toMatchObject({
			groupId: "grp-1",
			name: "IELTS Focus",
			dueCount: 3,
			newCount: 4,
			learnedWords: 10,
			totalWords: 20,
			progressPercent: 50,
		});
		expect(detail?.decks.map((d) => d.deckId)).toEqual(["d-due", "d-new"]);
		expect(detail?.topDueDeck?.deckId).toBe("d-due");
		expect(detail?.topNewDeck?.deckId).toBe("d-new");

		const emptyWords = resolveStudentVocabGroupDetail(
			[
				makeDeck({
					deckId: "d-zero",
					groupId: "grp-zero",
					groupName: "Zero Words",
					total: 0,
					newCount: 0,
					dueCount: 0,
					levelDistribution: [0, 0, 0, 0, 0],
				}),
			],
			"grp-zero",
		);
		expect(emptyWords?.progressPercent).toBe(0);
		expect(emptyWords?.topDueDeck).toBeNull();
		expect(emptyWords?.topNewDeck).toBeNull();

		expect(resolveStudentVocabGroupDetail(decks, "grp-missing")).toBeNull();
		expect(resolveStudentVocabGroupDetail(decks, "grp/bad")).toBeNull();
	});

	it("LMS-FB-5 (#1178): sorts Lesson 18, 08, 11, 03 as 03 -> 08 -> 11 -> 18 by default across overview, folders, and topDueDeck; supports ?sort=due and null lessonNumber fallback", () => {
		const lessons = [
			makeDeck({
				deckId: "d-18",
				title: "Lesson 18 — Space",
				lessonNumber: 18,
				groupId: "grp-ielts",
				groupName: "IELTS Vocab",
				dueCount: 15,
				newCount: 2,
			}),
			makeDeck({
				deckId: "d-08",
				title: "Lesson 08 — Health",
				lessonNumber: 8,
				groupId: "grp-ielts",
				groupName: "IELTS Vocab",
				dueCount: 0,
				newCount: 5,
			}),
			makeDeck({
				deckId: "d-11",
				title: "Lesson 11 — Cities",
				lessonNumber: 11,
				groupId: "grp-ielts",
				groupName: "IELTS Vocab",
				dueCount: 7,
				newCount: 1,
			}),
			makeDeck({
				deckId: "d-03",
				title: "Lesson 03 — Travel",
				lessonNumber: 3,
				groupId: "grp-ielts",
				groupName: "IELTS Vocab",
				dueCount: 2,
				newCount: 0,
			}),
		];

		// 1) Mặc định (?sort=lesson): thứ tự Lesson tự nhiên dù dueCount khác nhau
		expect(sortVocabDecks(lessons).map((d) => d.deckId)).toEqual([
			"d-03",
			"d-08",
			"d-11",
			"d-18",
		]);

		// 2) Bên trong thư mục (groupStudentVocabDecks & resolveStudentVocabGroupDetail)
		const grouped = groupStudentVocabDecks(lessons);
		expect(grouped.folders[0]?.decks.map((d) => d.deckId)).toEqual([
			"d-03",
			"d-08",
			"d-11",
			"d-18",
		]);
		const groupDetail = resolveStudentVocabGroupDetail(lessons, "grp-ielts");
		expect(groupDetail?.decks.map((d) => d.deckId)).toEqual([
			"d-03",
			"d-08",
			"d-11",
			"d-18",
		]);
		// topDueDeck ở chế độ mặc định chọn deck đầu tiên còn từ đến hạn theo thứ tự Lesson (d-03, không phải d-18)
		expect(groupDetail?.topDueDeck?.deckId).toBe("d-03");

		const heroDefault = resolveVocabHeroState(
			makeOverview({ dueCount: 24, decks: lessons }),
			null,
		);
		expect(heroDefault.kind).toBe("due");
		if (heroDefault.kind === "due") {
			expect(heroDefault.topDueDeck.deckId).toBe("d-03");
		}

		// 3) Chuyển sang ?sort=due: đưa deck nhiều dueCount nhất lên đầu
		expect(sortVocabDecks(lessons, "due").map((d) => d.deckId)).toEqual([
			"d-18",
			"d-11",
			"d-03",
			"d-08",
		]);
		const groupDetailDue = resolveStudentVocabGroupDetail(
			lessons,
			"grp-ielts",
			"due",
		);
		expect(groupDetailDue?.topDueDeck?.deckId).toBe("d-18");

		// 4) lessonNumber null fallback sang natural numeric title
		const nullLessons = lessons.map((d) => ({ ...d, lessonNumber: null }));
		expect(sortVocabDecks(nullLessons).map((d) => d.deckId)).toEqual([
			"d-03",
			"d-08",
			"d-11",
			"d-18",
		]);

		// 5) URL search param ?sort=lesson|due đồng bộ với ?f=due
		expect(parseVocabOverviewSearch({ sort: "due", f: "due" })).toEqual({
			sort: "due",
			f: "due",
		});
		expect(parseVocabOverviewSearch({ sort: "lesson", f: "due" })).toEqual({
			f: "due",
		});
		expect(parseVocabGroupDetailSearch({ sort: "due", f: "due" })).toEqual({
			sort: "due",
			f: "due",
		});
		expect(parseVocabGroupDetailSearch({ sort: "lesson" })).toEqual({});
	});
});
