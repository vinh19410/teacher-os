import { describe, expect, test } from "vitest";

import { emptyComposer, emptyItem } from "./assignment-presets";
import {
	applyComposerFieldChange,
	clozeStemIssue,
	hasAuthoringContent,
	hasPrimaryAuthoringContent,
	imagePinIssue,
	invalidMcqChoiceIssue,
	optionBankIssue,
	structuralChangeKind,
	structuralChangeLosesContent,
	wordBankIssue,
} from "./composer-transitions";
import type { ComposerValue } from "./prompt-composer";

function composer(overrides: Partial<ComposerValue> = {}): ComposerValue {
	return {
		...fresh(),
		...overrides,
	};
}

function fresh(): ComposerValue {
	return {
		skill: "reading",
		part: "p1",
		type: "tfng",
		title: "",
		band: "7.0",
		source: "",
		prompt: "",
		passage: "",
		intro: "",
		transcript: "",
		cueTopic: "",
		cuePoints: "",
		audioName: "",
		imageUrl: "",
		optionBank: [],
		wordBank: [],
		note: "",
		items: [emptyItem("tfng")],
	};
}

const authored = composer({
	passage: "Stepwells are underground reservoirs…",
	intro: "Questions 1–4",
	transcript: "",
	items: [
		{ stem: "First", answer: "TRUE", opts: null, alts: "" },
		{ stem: "Second", answer: "", opts: null, alts: "" },
	],
});

describe("structuralChangeKind (FR5 confirm gate)", () => {
	test("returns null for non-structural patches", () => {
		expect(structuralChangeKind(authored, { title: "x" })).toBeNull();
		expect(structuralChangeKind(authored, {})).toBeNull();
	});

	test("returns null when ChipFilter re-fires the already-selected option", () => {
		expect(
			structuralChangeKind(authored, { part: "p1", type: "tfng" }),
		).toBeNull();
		expect(
			structuralChangeKind(authored, {
				skill: "reading",
				part: "p1",
				type: "tfng",
			}),
		).toBeNull();
	});

	test("classifies part and type changes; skill outranks part", () => {
		expect(
			structuralChangeKind(authored, { part: "p2", type: "headings" }),
		).toBe("part");
		expect(structuralChangeKind(authored, { type: "sent" })).toBe("type");
		expect(
			structuralChangeKind(authored, {
				skill: "listening",
				part: "s1",
				type: "form",
			}),
		).toBe("skill");
	});
	test("returns null when selecting type for the first time from empty type (#577)", () => {
		const emptyTypeWriting = composer({
			skill: "writing",
			part: "task2",
			type: "",
			prompt: "<p>Essay prompt</p>",
		});
		expect(
			structuralChangeKind(emptyTypeWriting, { type: "discuss" }),
		).toBeNull();
		const typedWriting = composer({
			skill: "writing",
			part: "task2",
			type: "discuss",
			prompt: "<p>Essay prompt</p>",
		});
		expect(structuralChangeKind(typedWriting, { type: "opinion" })).toBe(
			"type",
		);
	});
});

describe("hasAuthoringContent (FR5 confirm gate)", () => {
	test("bare meta fields (title/source/band/note) do not require a confirm", () => {
		expect(
			hasAuthoringContent(composer({ title: "Đề 1", source: "Cam" })),
		).toBe(false);
		expect(hasAuthoringContent(composer({ note: "ghi chú" }))).toBe(false);
	});

	test("items, passage, prompt, intro, transcript and cue content do", () => {
		expect(
			hasAuthoringContent(
				composer({ items: [{ stem: "s", answer: "", opts: null, alts: "" }] }),
			),
		).toBe(true);
		expect(
			hasAuthoringContent(
				composer({ items: [{ stem: "", answer: "A", opts: null, alts: "" }] }),
			),
		).toBe(true);
		expect(hasAuthoringContent(composer({ passage: "text" }))).toBe(true);
		expect(hasAuthoringContent(composer({ prompt: "text" }))).toBe(true);
		expect(hasAuthoringContent(composer({ intro: "Questions 1–3" }))).toBe(
			true,
		);
		expect(hasAuthoringContent(composer({ transcript: "W: …" }))).toBe(true);
		expect(hasAuthoringContent(composer({ cueTopic: "A place" }))).toBe(true);
		expect(
			hasAuthoringContent(composer({ cuePoints: "You should say…" })),
		).toBe(true);
		expect(hasAuthoringContent(composer())).toBe(false);
	});

	test("item explanation counts as authored content unless empty markup (#571)", () => {
		expect(
			hasAuthoringContent(
				composer({
					items: [
						{
							stem: "",
							answer: "",
							opts: null,
							alts: "",
							explanation: "<p>Gợi ý</p>",
						},
					],
				}),
			),
		).toBe(true);
		expect(
			hasAuthoringContent(
				composer({
					items: [
						{
							stem: "",
							answer: "",
							opts: null,
							alts: "",
							explanation: "<p>   </p>",
						},
					],
				}),
			),
		).toBe(false);
	});

	test("a filled option bank row is authored content (phase-02 FR3)", () => {
		expect(
			hasAuthoringContent(composer({ optionBank: ["", "Người thuyền"] })),
		).toBe(true);
		// Empty rows only — nothing to lose yet.
		expect(hasAuthoringContent(composer({ optionBank: ["", ""] }))).toBe(false);
	});
});

describe("applyComposerFieldChange — carry-over rules (FR5)", () => {
	test("same-skill part/type change keeps transcript, resets intro/items/imageUrl (#269 semantics + FR5)", () => {
		const reading = composer({
			intro: "Questions 1–4",
			transcript: "Note: transcript carries over within one skill",
			items: [{ stem: "First", answer: "TRUE", opts: null, alts: "" }],
		});
		const next = applyComposerFieldChange(reading, {
			part: "p2",
			type: "headings",
		});
		expect(next.part).toBe("p2");
		expect(next.type).toBe("headings");
		expect(next.transcript).toBe(
			"Note: transcript carries over within one skill",
		);
		expect(next.intro).toBe("");
		expect(next.items).toEqual([emptyItem("headings")]);
	});

	test("same-skill type change preserves a filled transcript", () => {
		const listening = composer({
			skill: "listening",
			part: "s1",
			type: "form",
			transcript: "W: Good morning…",
			intro: "Complete the form",
			items: [{ stem: "Name:", answer: "", opts: null, alts: "" }],
		});
		const next = applyComposerFieldChange(listening, { type: "mcq1" });
		expect(next.transcript).toBe("W: Good morning…");
		expect(next.intro).toBe("");
		expect(next.imageUrl).toBe("");
		expect(next.items).toEqual([emptyItem("mcq1")]);
		expect(next.passage).toBe("");
		// prompt/title survive the part/type reset (existing #269 behavior).
	});

	test("preserves imageUrl across non-diagram reading types while clearing on diagram/map switches", () => {
		const readingWithImg = composer({
			skill: "reading",
			part: "p1",
			type: "mcq",
			imageUrl: "/public/library-images/hw-123.webp",
		});
		const nextReading = applyComposerFieldChange(readingWithImg, {
			part: "p2",
			type: "tfng",
		});
		expect(nextReading.imageUrl).toBe("/public/library-images/hw-123.webp");

		const toDiagram = applyComposerFieldChange(readingWithImg, {
			type: "diagram",
		});
		expect(toDiagram.imageUrl).toBe("");

		const fromDiagram = applyComposerFieldChange(
			composer({
				skill: "reading",
				part: "p1",
				type: "diagram",
				imageUrl: "https://example.com/diagram.png",
			}),
			{ type: "tfng" },
		);
		expect(fromDiagram.imageUrl).toBe("");

		const fromListeningMap = applyComposerFieldChange(
			composer({
				skill: "listening",
				part: "s2",
				type: "map",
				imageUrl: "https://example.com/map.png",
			}),
			{ type: "form" },
		);
		expect(fromListeningMap.imageUrl).toBe("");
	});

	test("skill change goes through emptyComposer: full wipe including transcript", () => {
		const listening = composer({
			skill: "listening",
			part: "s1",
			type: "form",
			transcript: "W: Good morning…",
			prompt: "",
			title: "QC draft",
		});
		const next = applyComposerFieldChange(listening, {
			skill: "writing",
			part: "task2",
			type: "discuss",
		});
		expect(next.transcript).toBe("");
		expect(next.items).toEqual([]);
		expect(next.title).toBe("");
		expect(next.passage).toBe("");
		expect(next.type).toBe("discuss");
	});

	test("skill change with explicit type in the patch composes the right empty item", () => {
		const next = applyComposerFieldChange(composer(), {
			skill: "listening",
			part: "s1",
			type: "form",
		});
		expect(next.items).toEqual([emptyItem("form")]);
		expect(next.skill).toBe("listening");
	});

	test("ChipFilter re-fire for the same option is a plain merge — nothing is wiped (#269 guard)", () => {
		const next = applyComposerFieldChange(authored, {
			part: "p1",
			type: "tfng",
		});
		expect(next).toEqual(authored);
	});

	test("plain field patch merges without touching composed content", () => {
		const next = applyComposerFieldChange(authored, { title: "QC-218" });
		expect(next.title).toBe("QC-218");
		expect(next.items).toEqual(authored.items);
		expect(next.intro).toBe(authored.intro);
	});

	test("emptyComposer parity: skill-change result matches emptyComposer keys", () => {
		const next = applyComposerFieldChange(authored, {
			skill: "writing",
			part: "task2",
			type: "discuss",
		});
		expect(next).toEqual({
			...authored,
			...emptyComposer("writing", "discuss"),
			skill: "writing",
			part: "task2",
			type: "discuss",
		});
	});
});

describe("option bank reset rules (phase-02 FR3)", () => {
	const bank = ["Người thuyền", "Kỹ sư", "Nhà khoa học", "Nhà tự nhiên"];

	test("bankable → bankable within one skill keeps the bank", () => {
		const headings = composer({
			part: "p2",
			type: "headings",
			optionBank: bank,
			items: [{ stem: "Paragraph A", answer: "i", opts: null, alts: "" }],
		});
		const next = applyComposerFieldChange(headings, {
			part: "p3",
			type: "features",
		});
		expect(next.type).toBe("features");
		expect(next.optionBank).toEqual(bank);
		// Items still reset on a type change (long-standing #269 semantics) —
		// roman labels must never ride into a letter kind.
		expect(next.items).toEqual([emptyItem("features")]);
	});

	test("bankable → non-bankable resets the bank", () => {
		const headings = composer({
			part: "p2",
			type: "headings",
			optionBank: bank,
		});
		const next = applyComposerFieldChange(headings, {
			part: "p2",
			type: "summary",
		});
		expect(next.type).toBe("summary");
		expect(next.optionBank).toEqual([]);
	});

	test("non-bankable → bankable starts from an empty bank", () => {
		const summary = composer({
			part: "p2",
			type: "summary",
			optionBank: [],
		});
		const next = applyComposerFieldChange(summary, {
			part: "p2",
			type: "sentend",
		});
		expect(next.type).toBe("sentend");
		expect(next.optionBank).toEqual([]);
	});

	test("skill change wipes the bank entirely (emptyComposer)", () => {
		const headings = composer({
			part: "p2",
			type: "headings",
			optionBank: bank,
		});
		const next = applyComposerFieldChange(headings, {
			skill: "listening",
			part: "s2",
			type: "match2",
		});
		expect(next.optionBank).toEqual([]);
		expect(next.skill).toBe("listening");
	});
});

describe("optionBankIssue — web mirror of the contract bank rules (phase-02 FR2)", () => {
	const banked = composer({
		part: "p3",
		type: "features",
		optionBank: ["Ada", "Brunel", "Curie", "Darwin"],
		items: [
			{ stem: "Q27", answer: "A", opts: null, alts: "" },
			{ stem: "Q28", answer: "B", opts: null, alts: "" },
			{ stem: "Q29", answer: "", opts: null, alts: "" },
			{ stem: "Q30", answer: "", opts: null, alts: "" },
		],
	});

	test("non-bankable types never raise a bank issue", () => {
		expect(optionBankIssue(composer({ type: "tfng" }), "ready")).toBeNull();
	});

	test("a blank or over-cap row blocks every status (contract item rules)", () => {
		expect(
			optionBankIssue(
				composer({ type: "features", optionBank: ["Ada", "  "] }),
				"draft",
			),
		).toMatch(/Ngân hàng/);
		expect(
			optionBankIssue(
				composer({ type: "features", optionBank: ["Ada", "x".repeat(201)] }),
				"ready",
			),
		).toMatch(/Ngân hàng/);
	});

	test("draft may carry a partial bank with unanswered rows", () => {
		expect(optionBankIssue(banked, "draft")).toBeNull();
	});

	test("ready requires >= 2 rows covering every question", () => {
		expect(optionBankIssue(banked, "ready")).toBeNull();
		expect(
			optionBankIssue(
				composer({
					type: "features",
					optionBank: ["Ada"],
					items: banked.items,
				}),
				"ready",
			),
		).toMatch(/tối thiểu 2/);
		expect(
			optionBankIssue(
				composer({
					type: "features",
					optionBank: ["Ada", "Brunel", "Curie"],
					items: banked.items,
				}),
				"ready",
			),
		).toMatch(/phủ đủ 4 câu/);
	});

	test("ready caps bankable types at 8 questions", () => {
		expect(
			optionBankIssue(
				composer({
					type: "features",
					optionBank: Array.from({ length: 8 }, (_, i) => `Item ${i}`),
					items: Array.from({ length: 9 }, () => emptyItem("features")),
				}),
				"ready",
			),
		).toMatch(/tối đa 8 câu/);
	});

	test("ready rejects keyed answers whose label sits outside the bank", () => {
		const fiveBank = composer({
			...banked,
			optionBank: ["Ada", "Brunel", "Curie", "Darwin", "Einstein"],
			items: [{ stem: "Q27", answer: "F", opts: null, alts: "" }],
		});
		expect(optionBankIssue(fiveBank, "ready")).toMatch(/ngoài Ngân hàng/);
		// Draft stays free — the teacher may be re-keying.
		expect(optionBankIssue(fiveBank, "draft")).toBeNull();
	});

	test("ready blocks sentend duplicate labels but allows feature reuse", () => {
		const dup = composer({
			part: "p2",
			type: "sentend",
			optionBank: ["Nửa A", "Nửa B"],
			items: [
				{ stem: "Q34", answer: "A", opts: null, alts: "" },
				{ stem: "Q35", answer: "A", opts: null, alts: "" },
			],
		});
		expect(optionBankIssue(dup, "ready")).toMatch(/mỗi nhãn chỉ dùng/);
		expect(optionBankIssue({ ...dup, type: "features" }, "ready")).toBeNull();
	});
});

describe("clozeStemIssue — web mirror of the marker + caps rules (phase-03 FR7)", () => {
	test("a stem with two markers errors regardless of save status", () => {
		for (const status of ["draft", "ready"] as const) {
			const issue = clozeStemIssue(
				composer({
					type: "summary",
					items: [
						{ ...emptyItem("summary"), stem: "____ and ____", answer: "x" },
					],
				}),
				status,
			);
			expect(issue).toContain("2 chỗ trống");
			expect(issue).toContain("một chỗ trống");
		}
	});
	test("one marker and zero markers are valid (backward compat + tablecomp)", () => {
		expect(
			clozeStemIssue(
				composer({
					type: "summary",
					items: [
						{
							...emptyItem("summary"),
							stem: "Rains refill the ____",
							answer: "wells",
						},
						{
							...emptyItem("summary"),
							stem: "[table] r1 c1: A / B",
							answer: "x",
						},
						{
							...emptyItem("summary"),
							stem: "legacy stem, no marker",
							answer: "y",
						},
					],
				}),
				"ready",
			),
		).toBeNull();
	});
	test("over-cap stem/answer/alts block in both statuses", () => {
		expect(
			clozeStemIssue(
				composer({
					type: "summary",
					items: [
						{ ...emptyItem("summary"), stem: "x".repeat(501), answer: "a" },
					],
				}),
				"draft",
			),
		).toContain("500 ký tự");
		expect(
			clozeStemIssue(
				composer({
					type: "summary",
					items: [
						{
							...emptyItem("summary"),
							stem: "ok ____",
							answer: "a".repeat(201),
						},
					],
				}),
				"draft",
			),
		).toContain("200 ký tự");
		expect(
			clozeStemIssue(
				composer({
					type: "summary",
					items: [
						{
							...emptyItem("summary"),
							stem: "ok ____",
							answer: "a",
							alts: "b".repeat(501),
						},
					],
				}),
				"ready",
			),
		).toContain("500 ký tự");
	});
	test("over 40 items blocks with the cap", () => {
		const items = Array.from({ length: 41 }, () => ({
			...emptyItem("summary"),
			stem: "s ____",
			answer: "a",
		}));
		expect(
			clozeStemIssue(composer({ type: "summary", items }), "draft"),
		).toContain("Tối đa 40 câu");
	});
	test("ignores non-auto skills", () => {
		expect(
			clozeStemIssue(
				composer({
					skill: "writing",
					part: "task2",
					type: "discuss",
					items: [{ ...emptyItem("discuss"), stem: "____ and ____" }],
				}),
				"ready",
			),
		).toBeNull();
	});
	test("numbers rows by the part's real qStart (p3 → 27)", () => {
		const issue = clozeStemIssue(
			composer({
				skill: "reading",
				part: "p3",
				type: "flowchart",
				items: [{ ...emptyItem("flowchart"), stem: "a ____ b ____" }],
			}),
			"ready",
		);
		expect(issue).toContain("Câu 27");
	});

	test("flags over-cap explanation (plain > 2000 or raw > 5000) in both draft and ready (#571)", () => {
		const overPlain = composer({
			items: [
				{
					stem: "One ____",
					answer: "a",
					opts: null,
					alts: "",
					explanation: `<p>${"x".repeat(2001)}</p>`,
				},
			],
		});
		expect(clozeStemIssue(overPlain, "draft")).toBe(
			"Giải thích câu 1 vượt quá 2000 ký tự.",
		);
		expect(clozeStemIssue(overPlain, "ready")).toBe(
			"Giải thích câu 1 vượt quá 2000 ký tự.",
		);

		const overRaw = composer({
			items: [
				{
					stem: "One ____",
					answer: "a",
					opts: null,
					alts: "",
					explanation: `<p>${"<span>x</span>".repeat(400)}</p>`,
				},
			],
		});
		expect(clozeStemIssue(overRaw, "ready")).toBe(
			"Giải thích câu 1 vượt quá 5000 ký tự tính cả định dạng.",
		);
	});
});

describe("imagePinIssue — web mirror of the image gates (phase-04 FR2)", () => {
	const diagram = composer({
		skill: "reading",
		part: "p1",
		type: "diagram",
		passage: "Boiler diagram",
		imageUrl: "https://example.com/machine.png",
		items: [
			{
				stem: "Part 4",
				answer: "piston",
				opts: null,
				alts: "",
				pin: { x: 30, y: 60 },
			},
			{
				stem: "Part 5",
				answer: "valve",
				opts: null,
				alts: "",
				pin: { x: 80, y: 20 },
			},
		],
	});

	test("a fully pinned ready image prompt passes", () => {
		expect(imagePinIssue(diagram, "ready")).toBeNull();
		expect(imagePinIssue(diagram, "draft")).toBeNull();
	});

	test("ready image prompt without the image URL is blocked", () => {
		const issue = imagePinIssue({ ...diagram, imageUrl: "" }, "ready");
		expect(issue).toContain("link ảnh");
		// Drafts may still be assembling — no block.
		expect(imagePinIssue({ ...diagram, imageUrl: "" }, "draft")).toBeNull();
	});

	test("ready image prompt with a pin-less question names that question", () => {
		const issue = imagePinIssue(
			{
				...diagram,
				items: [diagram.items[0], { ...diagram.items[1], pin: null }],
			},
			"ready",
		);
		expect(issue).toContain("Câu 2 chưa đặt ghim");
	});

	test("non-image types and writing task1 map are never gated", () => {
		expect(imagePinIssue(composer({ type: "summary" }), "ready")).toBeNull();
		expect(
			imagePinIssue(
				composer({
					skill: "writing",
					part: "task1",
					type: "map",
					prompt: "The maps show the town centre.",
					imageUrl: "",
					items: [],
				}),
				"ready",
			),
		).toBeNull();
	});
});

describe("hybrid writing section transitions (#574)", () => {
	test("switching between two auto skills preserves writing; switching to writing/speaking clears it", () => {
		const withWriting = composer({
			skill: "grammar",
			part: "tenses",
			type: "mcq",
			writing: {
				part: "task2",
				type: "discuss",
				prompt: "<p>Discuss online learning.</p>",
			},
		});
		expect(hasAuthoringContent(withWriting)).toBe(true);

		const toVocab = applyComposerFieldChange(withWriting, {
			skill: "vocabulary",
			part: "topic",
			type: "mcq",
		});
		expect(toVocab.writing).toEqual({
			part: "task2",
			type: "discuss",
			prompt: "<p>Discuss online learning.</p>",
		});

		const toWriting = applyComposerFieldChange(withWriting, {
			skill: "writing",
			part: "task2",
			type: "discuss",
		});
		expect(toWriting.writing).toBeNull();
	});
});

describe("invalidMcqChoiceIssue", () => {
	test("chặn đáp án D trên câu mcq 3 lựa chọn và opts ngoài biên 2–4; chấp nhận C", () => {
		expect(
			invalidMcqChoiceIssue(
				composer({
					part: "p3",
					type: "mcq",
					items: [{ stem: "Q1", opts: ["A", "B", "C"], answer: "C", alts: "" }],
				}),
			),
		).toBeNull();

		expect(
			invalidMcqChoiceIssue(
				composer({
					part: "p3",
					type: "mcq",
					items: [{ stem: "Q1", opts: ["A", "B", "C"], answer: "D", alts: "" }],
				}),
			),
		).toContain("A, B, C");

		expect(
			invalidMcqChoiceIssue(
				composer({
					part: "p3",
					type: "mcq",
					items: [{ stem: "Q1", opts: ["Only 1"], answer: "A", alts: "" }],
				}),
			),
		).toContain("2 đến 4 lựa chọn");
	});
});

describe("Speaking Word Bank transitions & validation", () => {
	test("preserves wordBank across Speaking part/type changes without spurious confirm dialog, and resets on skill switch", () => {
		const speakingWithOnlyWordBank = composer({
			skill: "speaking",
			part: "part1",
			type: "hometown",
			passage: "",
			wordBank: ["born and raised in …", "bustling city"],
		});

		expect(hasPrimaryAuthoringContent(speakingWithOnlyWordBank)).toBe(false);
		expect(
			structuralChangeLosesContent(speakingWithOnlyWordBank, {
				part: "part2",
				type: "place",
			}),
		).toBe(false);
		expect(
			structuralChangeLosesContent(speakingWithOnlyWordBank, {
				skill: "writing",
			}),
		).toBe(true);

		const switchedPart = applyComposerFieldChange(speakingWithOnlyWordBank, {
			part: "part2",
			type: "place",
		});
		expect(switchedPart.wordBank).toEqual([
			"born and raised in …",
			"bustling city",
		]);

		const switchedSkill = applyComposerFieldChange(speakingWithOnlyWordBank, {
			skill: "writing",
			type: "discuss",
		});
		expect(switchedSkill.wordBank).toEqual([]);
	});

	test("wordBankIssue checks skill boundary, max 40 cap, and 1-200 char bounds", () => {
		expect(
			wordBankIssue(
				composer({
					skill: "speaking",
					part: "part1",
					type: "hometown",
					wordBank: ["valid chunk"],
				}),
			),
		).toBeNull();
		expect(
			wordBankIssue(composer({ skill: "reading", wordBank: ["nope"] })),
		).toContain("Speaking");
		expect(
			wordBankIssue(
				composer({
					skill: "speaking",
					wordBank: Array.from({ length: 41 }, (_, i) => `c${i}`),
				}),
			),
		).toContain("40");
		expect(
			wordBankIssue(
				composer({
					skill: "speaking",
					wordBank: ["   "],
				}),
			),
		).toContain("1–200");
		expect(
			wordBankIssue(
				composer({
					skill: "speaking",
					wordBank: ["x".repeat(201)],
				}),
			),
		).toContain("1–200");
	});

	test("giữ listening audio fields khi đổi part/type cùng listening và reset khi đổi skill", () => {
		const listening = composer({
			skill: "listening",
			part: "s1",
			type: "form",
			audioFileId: "123e4567-e89b-12d3-a456-426614174000.mp3",
			audioName: "section1.mp3",
			hasSavedAudio: true,
			savedPromptId: "prompt-listening-1",
		});

		const switchedPart = applyComposerFieldChange(listening, {
			part: "s2",
			type: "map",
		});
		expect(switchedPart.audioFileId).toBe(
			"123e4567-e89b-12d3-a456-426614174000.mp3",
		);
		expect(switchedPart.audioName).toBe("section1.mp3");
		expect(switchedPart.hasSavedAudio).toBe(true);
		expect(switchedPart.savedPromptId).toBe("prompt-listening-1");

		const switchedSkill = applyComposerFieldChange(listening, {
			skill: "reading",
			type: "tfng",
		});
		expect(switchedSkill.audioFileId).toBeUndefined();
		expect(switchedSkill.audioName).toBe("");
		expect(switchedSkill.hasSavedAudio).toBeUndefined();
		expect(switchedSkill.savedPromptId).toBeUndefined();
	});
});

describe("classify — composer transitions & validation", () => {
	test("allows 1..40 questions with 2..8 columns, zero-word decoy columns, and blocks leading-empty title even in draft", () => {
		const tenWords = Array.from({ length: 10 }, (_, idx) => ({
			...emptyItem("classify"),
			stem: `word-${idx + 1}`,
			answer: idx % 2 === 0 ? "A" : "C",
		}));
		const validClassify = composer({
			skill: "listening",
			part: "s1",
			type: "classify",
			optionBank: ["/eɪ/\tplace", "/ɒ/\thot", "/ɪ/\tquick", "/ʌ/\tup"],
			items: tenWords,
		});
		expect(optionBankIssue(validClassify, "draft")).toBeNull();
		expect(optionBankIssue(validClassify, "ready")).toBeNull();

		const fortyWords = Array.from({ length: 40 }, (_, idx) => ({
			...emptyItem("classify"),
			stem: `term-${idx + 1}`,
			answer: "A",
		}));
		expect(
			optionBankIssue(
				composer({
					skill: "grammar",
					part: "g1",
					type: "classify",
					optionBank: ["Countable", "Uncountable"],
					items: fortyWords,
				}),
				"ready",
			),
		).toBeNull();

		const leadingEmpty = composer({
			skill: "vocabulary",
			part: "v1",
			type: "classify",
			optionBank: ["\tplace", "/ɒ/\thot"],
			items: [{ ...emptyItem("classify"), stem: "say", answer: "B" }],
		});
		expect(optionBankIssue(leadingEmpty, "draft")).toContain("Nhập tên");
		expect(optionBankIssue(leadingEmpty, "ready")).toContain("Nhập tên");

		const oneCol = composer({
			skill: "reading",
			part: "p1",
			type: "classify",
			optionBank: ["Only one"],
			items: [{ ...emptyItem("classify"), stem: "say", answer: "A" }],
		});
		expect(optionBankIssue(oneCol, "draft")).toBeNull();
		expect(optionBankIssue(oneCol, "ready")).toContain("tối thiểu 2 cột");

		const nineCols = composer({
			skill: "reading",
			part: "p1",
			type: "classify",
			optionBank: Array.from({ length: 9 }, (_, i) => `Col ${i + 1}`),
		});
		expect(optionBankIssue(nineCols, "draft")).toContain("tối đa 8 cột");

		const dupTitlesNfc = composer({
			skill: "grammar",
			part: "g1",
			type: "classify",
			optionBank: ["Quá   khứ", "quá khứ"],
			items: [{ ...emptyItem("classify"), stem: "went", answer: "A" }],
		});
		expect(optionBankIssue(dupTitlesNfc, "ready")).toContain("trùng nhau");

		const outOfRangeAnswer = composer({
			skill: "vocabulary",
			part: "v1",
			type: "classify",
			optionBank: ["/eɪ/", "/ɒ/"],
			items: [{ ...emptyItem("classify"), stem: "say", answer: "C" }],
		});
		expect(optionBankIssue(outOfRangeAnswer, "ready")).toContain(
			"ngoài Ngân hàng",
		);

		const badAlts = composer({
			skill: "vocabulary",
			part: "v1",
			type: "classify",
			optionBank: ["/iː/", "/aɪ/"],
			items: [
				{ ...emptyItem("classify"), stem: "either", answer: "A", alts: "A" },
			],
		});
		expect(optionBankIssue(badAlts, "ready")).toContain("không hợp lệ");

		const validAlts = composer({
			skill: "vocabulary",
			part: "v1",
			type: "classify",
			optionBank: ["/iː/", "/aɪ/"],
			items: [
				{ ...emptyItem("classify"), stem: "either", answer: "A", alts: "B" },
			],
		});
		expect(optionBankIssue(validAlts, "ready")).toBeNull();
	});

	test("isolates classify from mixed-type prompts and keeps bank across classify->classify part switches only (never classify<->match)", () => {
		const mixedClassify = composer({
			skill: "reading",
			part: "p1",
			type: "classify",
			optionBank: ["Col A", "Col B"],
			items: [{ ...emptyItem("mcq"), type: "mcq", stem: "Q1", answer: "A" }],
		});
		expect(optionBankIssue(mixedClassify, "draft")).toContain("không thể trộn");

		const classifyInVocab = composer({
			skill: "vocabulary",
			part: "v1",
			type: "classify",
			optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
			items: [{ ...emptyItem("classify"), stem: "say", answer: "A" }],
		});
		const toMatch = applyComposerFieldChange(classifyInVocab, {
			type: "match",
		});
		expect(toMatch.optionBank).toEqual([]);

		const matchInVocab = composer({
			skill: "vocabulary",
			part: "v1",
			type: "match",
			optionBank: ["word 1", "word 2"],
			items: [{ ...emptyItem("match"), stem: "def 1", answer: "A" }],
		});
		const toClassify = applyComposerFieldChange(matchInVocab, {
			type: "classify",
		});
		expect(toClassify.optionBank).toEqual([]);

		const classifyListening = composer({
			skill: "listening",
			part: "s1",
			type: "classify",
			optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
			audioFileId: "track-1.mp3",
			audioName: "Track 1.1.mp3",
			transcript: "<p>Track 1.1 transcript</p>",
			items: [{ ...emptyItem("classify"), stem: "say", answer: "A" }],
		});
		const switchedListeningPart = applyComposerFieldChange(classifyListening, {
			part: "s2",
			type: "classify",
		});
		expect(switchedListeningPart.optionBank).toEqual([
			"/eɪ/\tplace",
			"/ɒ/\thot",
		]);
		expect(switchedListeningPart.audioFileId).toBe("track-1.mp3");
		expect(switchedListeningPart.transcript).toBe(
			"<p>Track 1.1 transcript</p>",
		);
	});

	test("recognizes classify columns/examples/words/alts/explanation in hasPrimaryAuthoringContent & structuralChangeLosesContent", () => {
		const onlyExample = composer({
			skill: "listening",
			part: "s1",
			type: "classify",
			optionBank: ["\tplace"],
		});
		expect(hasPrimaryAuthoringContent(onlyExample)).toBe(true);
		expect(structuralChangeLosesContent(onlyExample, { type: "form" })).toBe(
			true,
		);

		const onlyAlts = composer({
			skill: "vocabulary",
			part: "v1",
			type: "classify",
			items: [{ ...emptyItem("classify"), stem: "", answer: "", alts: "B" }],
		});
		expect(hasPrimaryAuthoringContent(onlyAlts)).toBe(true);
	});
});
