import {
	type AssignmentQuestion,
	studentQuizGroupSchema,
} from "@teacher-os/api/contracts";
import { gradeQuiz } from "@teacher-os/api/lib/grade-quiz";
import { buildQuizPartsFromGroups } from "@teacher-os/api/lib/quiz-parts";
import { describe, expect, test } from "vitest";
import {
	applyOptionBankSnapshot,
	buildFlattenedPracticeGroups,
	buildPracticeOptionBankSnapshot,
	createOptionBankResolver,
	hasContiguousGroupCoverage,
	type PracticePartSnapshotSource,
	resolvePracticeLiveGroups,
} from "./quiz-review";

function parseBank(raw: string): string[] {
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed)
			? parsed.filter((item): item is string => typeof item === "string")
			: [];
	} catch {
		return [];
	}
}

function parseQuestions(raw: string): AssignmentQuestion[] {
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed as AssignmentQuestion[];
	} catch {
		return [];
	}
}

function q(
	stem: string,
	answer: string,
	type?: string | null,
): AssignmentQuestion {
	return {
		stem,
		opts: null,
		answer,
		alts: "",
		...(type !== undefined ? { type } : {}),
	};
}

function makePart(
	part: string,
	overrides: Partial<PracticePartSnapshotSource["prompt"]> = {},
): PracticePartSnapshotSource {
	return {
		part,
		prompt: {
			id: `prompt-${part}`,
			type: "tfng",
			optionBank: "[]",
			groups: "[]",
			questions: "[]",
			...overrides,
		},
	};
}

describe("quiz-review — multi-part practice option banks & snapshot immutability (#1350)", () => {
	test("buildFlattenedPracticeGroups preserves part-1/part-2 IDs and per-part banks for uniform ungrouped parts", () => {
		const parts = [
			makePart("p1", {
				type: "tfng",
				questions: JSON.stringify([q("Q1", "TRUE"), q("Q2", "FALSE")]),
				optionBank: "[]",
			}),
			makePart("p2", {
				type: "headings",
				questions: JSON.stringify([q("Para A", "i"), q("Para B", "ii")]),
				optionBank: JSON.stringify(["Heading 1", "Heading 2", "Heading 3"]),
			}),
		];

		const groups = buildFlattenedPracticeGroups(
			parts,
			parseBank,
			parseQuestions,
			"test-1",
			"reading",
		);
		expect(groups).toEqual([
			{
				id: "part-1",
				type: "tfng",
				instruction: "",
				startIndex: 0,
				count: 2,
				optionBank: [],
			},
			{
				id: "part-2",
				type: "headings",
				instruction: "",
				startIndex: 2,
				count: 2,
				optionBank: ["Heading 1", "Heading 2", "Heading 3"],
			},
		]);
		expect(studentQuizGroupSchema.array().safeParse(groups).success).toBe(true);
	});

	test("buildFlattenedPracticeGroups isolates distinct banks when both part 1 and part 2 have matching banks", () => {
		const parts = [
			makePart("p1", {
				type: "headings",
				questions: JSON.stringify([q("Para A", "i")]),
				optionBank: JSON.stringify(["H1", "H2"]),
			}),
			makePart("p2", {
				type: "features",
				questions: JSON.stringify([q("Fact 1", "A"), q("Fact 2", "B")]),
				optionBank: JSON.stringify(["Dr. Smith", "Prof. Lee"]),
			}),
		];

		const groups = buildFlattenedPracticeGroups(
			parts,
			parseBank,
			parseQuestions,
			"test-dual",
			"reading",
		);
		expect(groups.map((g) => g.optionBank)).toEqual([
			["H1", "H2"],
			["Dr. Smith", "Prof. Lee"],
		]);
	});

	test("buildFlattenedPracticeGroups clusters mixed-type ungrouped part and routes bank required-before-optional", () => {
		const mixedTfngHeadings = [
			makePart("p1", {
				type: "tfng",
				questions: JSON.stringify([
					q("S1", "TRUE", "tfng"),
					q("Para A", "i", "headings"),
					q("Para B", "ii", "headings"),
				]),
				optionBank: JSON.stringify(["H1", "H2"]),
			}),
		];
		const g1 = buildFlattenedPracticeGroups(
			mixedTfngHeadings,
			parseBank,
			parseQuestions,
			"test-mixed-1",
			"reading",
		);
		expect(g1).toEqual([
			{
				id: "part-1-g1",
				type: "tfng",
				instruction: "",
				startIndex: 0,
				count: 1,
				optionBank: [],
			},
			{
				id: "part-1-g2",
				type: "headings",
				instruction: "",
				startIndex: 1,
				count: 2,
				optionBank: ["H1", "H2"],
			},
		]);

		// Required (headings) + optional (summary): summary MUST NOT receive headings' bank
		const mixedHeadingsSummary = [
			makePart("p1", {
				type: "headings",
				questions: JSON.stringify([
					q("Para A", "i", "headings"),
					q("Summary ____", "water", "summary"),
				]),
				optionBank: JSON.stringify(["H1", "H2"]),
			}),
		];
		const g2 = buildFlattenedPracticeGroups(
			mixedHeadingsSummary,
			parseBank,
			parseQuestions,
			"test-mixed-2",
			"reading",
		);
		expect(
			g2.map((g) => ({ id: g.id, type: g.type, bank: g.optionBank })),
		).toEqual([
			{ id: "part-1-g1", type: "headings", bank: ["H1", "H2"] },
			{ id: "part-1-g2", type: "summary", bank: [] },
		]);

		// No required bank type + optional (summary) with bank: summary receives bank
		const mixedTfngSummary = [
			makePart("p1", {
				type: "tfng",
				questions: JSON.stringify([
					q("S1", "TRUE", "tfng"),
					q("Summary ____", "A", "summary"),
				]),
				optionBank: JSON.stringify(["wordA", "wordB"]),
			}),
		];
		const g3 = buildFlattenedPracticeGroups(
			mixedTfngSummary,
			parseBank,
			parseQuestions,
			"test-mixed-3",
			"reading",
		);
		expect(
			g3.map((g) => ({ id: g.id, type: g.type, bank: g.optionBank })),
		).toEqual([
			{ id: "part-1-g1", type: "tfng", bank: [] },
			{ id: "part-1-g2", type: "summary", bank: ["wordA", "wordB"] },
		]);
	});

	test("buildFlattenedPracticeGroups preserves structured groups when prompt.optionBank is empty and chunks >40-question legacy parts", () => {
		const structuredParts = [
			makePart("s1", {
				type: "notes",
				optionBank: "[]",
				questions: JSON.stringify([q("Note 1", "bus")]),
				groups: JSON.stringify([
					{
						id: "g1",
						type: "notes",
						instruction: "<p>Complete notes</p>",
						startIndex: 0,
						count: 1,
						optionBank: [],
					},
				]),
			}),
			makePart("s2", {
				type: "matching",
				optionBank: "[]",
				questions: JSON.stringify([q("Item 1", "A"), q("Item 2", "B")]),
				groups: JSON.stringify([
					{
						id: "g1",
						type: "matching",
						instruction: "<p>Match options</p>",
						startIndex: 0,
						count: 2,
						optionBank: ["Opt A", "Opt B"],
					},
				]),
			}),
		];
		const flat = buildFlattenedPracticeGroups(
			structuredParts,
			parseBank,
			parseQuestions,
			"test-structured",
			"listening",
		);
		expect(flat).toEqual([
			{
				id: "p1-g1",
				type: "notes",
				instruction: "<p>Complete notes</p>",
				startIndex: 0,
				count: 1,
				optionBank: [],
			},
			{
				id: "p2-g1",
				type: "matching",
				instruction: "<p>Match options</p>",
				startIndex: 1,
				count: 2,
				optionBank: ["Opt A", "Opt B"],
			},
		]);

		// Oversized legacy part (>40 questions) chunks cleanly at <=40
		const bigQs = Array.from({ length: 45 }, (_, i) => q(`Q${i + 1}`, "A"));
		const oversized = [
			makePart("p1", {
				type: "headings",
				questions: JSON.stringify(bigQs),
				optionBank: JSON.stringify(["H1", "H2"]),
			}),
		];
		const chunked = buildFlattenedPracticeGroups(
			oversized,
			parseBank,
			parseQuestions,
			"test-big",
			"reading",
		);
		expect(
			chunked.map((g) => ({ startIndex: g.startIndex, count: g.count })),
		).toEqual([
			{ startIndex: 0, count: 40 },
			{ startIndex: 40, count: 5 },
		]);
		expect(hasContiguousGroupCoverage(chunked, 45)).toBe(true);
		expect(studentQuizGroupSchema.array().safeParse(chunked).success).toBe(
			true,
		);
	});

	test("resolvePracticeLiveGroups returns [] for plain or corrupt-groups multi-part tests and flattened groups when bank/valid groups/classify exist", () => {
		const plain = [
			makePart("p1", {
				type: "tfng",
				questions: JSON.stringify([q("Q1", "TRUE")]),
			}),
			makePart("p2", {
				type: "mcq",
				questions: JSON.stringify([q("Q2", "A")]),
			}),
		];
		expect(
			resolvePracticeLiveGroups(plain, parseBank, parseQuestions, "t-plain", {
				skill: "reading",
			}),
		).toEqual([]);

		// Non-contiguous corrupt groups without banks must NOT trigger synthetic groups
		const corrupt = [
			makePart("p1", {
				type: "tfng",
				questions: JSON.stringify([q("Q1", "TRUE"), q("Q2", "FALSE")]),
				groups: JSON.stringify([
					{
						id: "bad",
						type: "tfng",
						instruction: "",
						startIndex: 0,
						count: 1,
						optionBank: [],
					},
				]),
			}),
			makePart("p2", {
				type: "mcq",
				questions: JSON.stringify([q("Q3", "A")]),
			}),
		];
		expect(
			resolvePracticeLiveGroups(
				corrupt,
				parseBank,
				parseQuestions,
				"t-corrupt",
				{
					skill: "reading",
				},
			),
		).toEqual([]);

		// Part 2 has optionBank -> triggers flattened groups
		const withBank = [
			makePart("p1", {
				type: "tfng",
				questions: JSON.stringify([q("Q1", "TRUE")]),
			}),
			makePart("p2", {
				type: "headings",
				questions: JSON.stringify([q("Q2", "i")]),
				optionBank: JSON.stringify(["H1", "H2"]),
			}),
		];
		const resolved = resolvePracticeLiveGroups(
			withBank,
			parseBank,
			parseQuestions,
			"t-bank",
			{ skill: "reading" },
		);
		expect(resolved).toHaveLength(2);
		expect(resolved[1]?.optionBank).toEqual(["H1", "H2"]);
	});

	test("applyOptionBankSnapshot returns groups: [] when snapshot has no groups, and mergeSnapshotGroup drops live chrome on type/count drift", () => {
		const liveGroups = [
			{
				id: "part-1",
				type: "headings",
				instruction: "<p>Live P1</p>",
				startIndex: 0,
				count: 2,
				optionBank: ["Live 1", "Live 2"],
			},
			{
				id: "part-2",
				type: "features",
				instruction: "<p>Live P2</p>",
				startIndex: 2,
				count: 2,
				optionBank: ["Live F1", "Live F2"],
			},
		];

		// Ungrouped frozen snapshot (e.g. 1-part test before part 2 was added)
		const ungroupedSnap = JSON.stringify({
			optionBank: ["Frozen 1", "Frozen 2"],
		});
		const resolvedUngrouped = applyOptionBankSnapshot(
			["Live 1", "Live 2"],
			liveGroups,
			ungroupedSnap,
		);
		expect(resolvedUngrouped).toEqual({
			optionBank: ["Frozen 1", "Frozen 2"],
			groups: [],
		});

		// Grouped snapshot where part-1 matches type & count, part-2 drifted in count
		const groupedSnap = JSON.stringify({
			optionBank: [],
			groups: [
				{
					id: "part-1",
					type: "headings",
					startIndex: 0,
					count: 2,
					optionBank: ["Snap H1", "Snap H2"],
				},
				{
					id: "part-2",
					type: "features",
					startIndex: 2,
					count: 3,
					optionBank: ["Snap F1", "Snap F2"],
				},
			],
		});
		const resolvedGrouped = applyOptionBankSnapshot(
			[],
			liveGroups,
			groupedSnap,
		);
		expect(resolvedGrouped.groups[0]).toMatchObject({
			id: "part-1",
			instruction: "<p>Live P1</p>",
			optionBank: ["Snap H1", "Snap H2"],
		});
		expect(resolvedGrouped.groups[1]).toMatchObject({
			id: "part-2",
			instruction: "",
			count: 3,
			optionBank: ["Snap F1", "Snap F2"],
		});
	});

	test("createOptionBankResolver isolates multi-part group banks without bleeding part 1 into part 2", () => {
		const resolver = createOptionBankResolver({
			optionBank: ["Part1 A", "Part1 B"],
			groups: [
				{ startIndex: 0, count: 2, optionBank: ["Part1 A", "Part1 B"] },
				{ startIndex: 2, count: 2, optionBank: [] },
			],
		});
		expect(resolver(0)).toEqual(["Part1 A", "Part1 B"]);
		expect(resolver(2)).toEqual([]);
		expect(resolver(3)).toEqual([]);
	});

	test("buildPracticeOptionBankSnapshot forwards skill for mixed ungrouped parts", () => {
		const parts = [
			makePart("p1", {
				type: "headings",
				questions: JSON.stringify([
					q("Para A", "i", "headings"),
					q("Summary ____", "water", "summary"),
				]),
				optionBank: JSON.stringify(["H1", "H2"]),
			}),
			makePart("p2", {
				type: "tfng",
				questions: JSON.stringify([q("Q3", "TRUE")]),
				optionBank: "[]",
			}),
		];
		const raw = buildPracticeOptionBankSnapshot(
			parts,
			parseBank,
			parseQuestions,
			"test-snap-mixed",
			"reading",
		);
		expect(raw).toBeTruthy();
		const parsed = JSON.parse(raw ?? "{}") as {
			groups: Array<{ id: string; type: string; optionBank: string[] }>;
		};
		expect(
			parsed.groups.map((g) => ({
				id: g.id,
				type: g.type,
				bank: g.optionBank,
			})),
		).toEqual([
			{ id: "part-1-g1", type: "headings", bank: ["H1", "H2"] },
			{ id: "part-1-g2", type: "summary", bank: [] },
			{ id: "part-2", type: "tfng", bank: [] },
		]);
	});
});

describe("quiz-review — library clone sync snapshot compatibility (#1348 Phase 4)", () => {
	const paragraphBank = [
		"Paragraph A",
		"Paragraph B",
		"Paragraph C",
		"Paragraph D",
		"Paragraph E",
		"Paragraph F",
		"Paragraph G",
	];
	const orgBank = [
		"Exploration Architecture",
		"DESERTEC",
		"ABB Power Technologies",
		"Aerospace Centre",
		"Abengoa",
		"The European Parliament",
		"e-Parliament",
	];
	const b05LiveGroups = [
		{
			id: "g1",
			type: "info",
			instruction: "Which paragraph contains...",
			startIndex: 0,
			count: 4,
			optionBank: paragraphBank,
		},
		{
			id: "g2",
			type: "ynng",
			instruction: "YES / NO / NOT GIVEN",
			startIndex: 4,
			count: 4,
			optionBank: [],
		},
		{
			id: "g3",
			type: "note",
			instruction: "Complete the summary",
			startIndex: 8,
			count: 5,
			optionBank: [],
		},
	];
	const b13LiveGroups = [
		{
			id: "g1",
			type: "info",
			instruction: "Which paragraph...",
			startIndex: 0,
			count: 5,
			optionBank: paragraphBank,
		},
		{
			id: "g2",
			type: "features",
			instruction: "Match each statement with the correct organisation, A-G.",
			startIndex: 5,
			count: 4,
			optionBank: orgBank,
		},
		{
			id: "g3",
			type: "note",
			instruction: "Complete the summary",
			startIndex: 9,
			count: 4,
			optionBank: [],
		},
	];
	const b13SnapshotQuestions: AssignmentQuestion[] = [
		...["E", "B", "G", "A", "E"].map((answer, i) =>
			q(`Info ${i + 1}`, answer, i === 0 ? "info" : "features"),
		),
		...["F", "G", "E", "A"].map((answer, i) =>
			q(`Org ${i + 6}`, answer, "shortans"),
		),
		...["mirrors", "steam", "depressions", "irrigation"].map((answer, i) =>
			q(`Note ${i + 10}`, answer, "note"),
		),
	];

	test("optionBankSnapshot === null merges all 3 synced liveGroups and preserves gradeQuiz results", () => {
		const b05Resolved = applyOptionBankSnapshot([], b05LiveGroups, null);
		expect(b05Resolved.groups.map((g) => g.id)).toEqual(["g1", "g2", "g3"]);
		expect(b05Resolved.groups[0]?.optionBank).toEqual(paragraphBank);

		const b13Resolved = applyOptionBankSnapshot([], b13LiveGroups, null);
		expect(b13Resolved.groups[1]?.optionBank).toEqual(orgBank);
		const resolver = createOptionBankResolver(b13Resolved);
		expect(resolver(5)).toEqual(orgBank);
		expect(resolver(8)).toEqual(orgBank);
		expect(resolver(9)).toEqual([]);

		const b13SourceQuestions: AssignmentQuestion[] = [
			...["E", "B", "G", "A", "E"].map((answer, i) =>
				q(`Info ${i + 1}`, answer, "info"),
			),
			...["F", "G", "E", "A"].map((answer, i) =>
				q(`Org ${i + 6}`, answer, "features"),
			),
			...["mirrors", "steam", "depressions", "irrigation"].map((answer, i) =>
				q(`Note ${i + 10}`, answer, "note"),
			),
		];
		const parts = buildQuizPartsFromGroups(
			b13SnapshotQuestions.map(({ answer: _a, alts: _al, type, ...rest }) => ({
				...rest,
				...(type ? { type } : {}),
			})),
			b13Resolved.groups,
			"info",
		);
		expect(parts).toHaveLength(3);
		expect(parts.map((p) => p.source)).toEqual(["group", "group", "group"]);

		const answers = { 0: "E", 5: "F", 6: "g", 9: "mirrors" };
		const snapshotGrade = gradeQuiz(b13SnapshotQuestions, answers, {
			promptType: "info",
		});
		const sourceGrade = gradeQuiz(b13SourceQuestions, answers, {
			promptType: "info",
		});
		expect(snapshotGrade).toEqual(sourceGrade);
		expect(snapshotGrade.correctCount).toBe(4);
	});

	test("non-null ungrouped optionBankSnapshot stays frozen with groups: [] (does not merge liveGroups)", () => {
		const frozenRaw = JSON.stringify({ optionBank: paragraphBank });
		const resolved = applyOptionBankSnapshot([], b05LiveGroups, frozenRaw);
		expect(resolved).toEqual({
			optionBank: paragraphBank,
			groups: [],
		});
	});
});
