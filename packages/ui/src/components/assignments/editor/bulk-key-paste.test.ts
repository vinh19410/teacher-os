import { describe, expect, test } from "vitest";

import { emptyItem, kindOf } from "./assignment-presets";
import { applyBulkKeyPaste, PASTE_LINE_PATTERN } from "./bulk-key-paste";

function items(typeId: string, count: number) {
	return Array.from({ length: count }, () => emptyItem(typeId));
}

describe("bulk key paste — map by parsed question number (FR7)", () => {
	test("line pattern accepts `n.` and `n)` with leading spaces", () => {
		expect(PASTE_LINE_PATTERN.test("1. TRUE")).toBe(true);
		expect(PASTE_LINE_PATTERN.test("  12) TRUE")).toBe(true);
		expect(PASTE_LINE_PATTERN.test("TRUE")).toBe(false);
		expect(PASTE_LINE_PATTERN.test("1 TRUE")).toBe(false);
	});

	test("tfng: `2. FALSE` lands on the row displaying Q2 (index 1), not row order", () => {
		const result = applyBulkKeyPaste({
			raw: "2. FALSE\n1. TRUE",
			typeId: "tfng",
			qStart: 1,
			items: items("tfng", 2),
		});
		expect(result.errors).toEqual([]);
		expect(result.appliedCount).toBe(2);
		expect(result.items[0].answer).toBe("TRUE");
		expect(result.items[1].answer).toBe("FALSE");
	});

	test("listening s4: line `33. steam` maps to index 33 - 31 = 2", () => {
		const result = applyBulkKeyPaste({
			raw: "33. steam",
			typeId: "notes",
			qStart: 31,
			items: items("notes", 4),
		});
		expect(result.errors).toEqual([]);
		expect(result.items[2].answer).toBe("steam");
	});

	test("text kind: ` / ` splits answer and alts", () => {
		const result = applyBulkKeyPaste({
			raw: "1. northern / north / the north",
			typeId: "sent",
			qStart: 1,
			items: items("sent", 2),
		});
		expect(result.errors).toEqual([]);
		expect(result.items[0].answer).toBe("northern");
		expect(result.items[0].alts).toBe("north / the north");
		expect(result.items[1].answer).toBe("");
	});

	test("choice kind: value is matched case-insensitively to the canonical choice", () => {
		const result = applyBulkKeyPaste({
			raw: "1. not given",
			typeId: "tfng",
			qStart: 1,
			items: items("tfng", 1),
		});
		expect(result.errors).toEqual([]);
		expect(result.items[0].answer).toBe("NOT GIVEN");
	});

	test("out-of-range number produces a per-line error and does not shift other rows", () => {
		const result = applyBulkKeyPaste({
			raw: "1. TRUE\n9. FALSE",
			typeId: "tfng",
			qStart: 1,
			items: items("tfng", 3),
		});
		expect(result.appliedCount).toBe(1);
		expect(result.items[0].answer).toBe("TRUE");
		expect(result.items[1].answer).toBe("");
		expect(result.errors).toHaveLength(1);
		expect(result.errors[0]).toMatchObject({ line: 2, reason: "out-of-range" });
		expect(result.errors[0].message).toContain("Q9");
	});

	test("duplicate numbers produce a per-line error; first occurrence stays applied", () => {
		const result = applyBulkKeyPaste({
			raw: "1. TRUE\n1. FALSE",
			typeId: "tfng",
			qStart: 1,
			items: items("tfng", 2),
		});
		expect(result.appliedCount).toBe(1);
		expect(result.items[0].answer).toBe("TRUE");
		expect(result.errors).toHaveLength(1);
		expect(result.errors[0]).toMatchObject({ line: 2, reason: "duplicate" });
	});

	test("an errored line must not reserve its number — a later valid line for the same Qn applies", () => {
		const result = applyBulkKeyPaste({
			raw: "1. MAYBE\n1. TRUE",
			typeId: "tfng",
			qStart: 1,
			items: items("tfng", 2),
		});
		expect(result.appliedCount).toBe(1);
		expect(result.items[0].answer).toBe("TRUE");
		expect(result.errors).toHaveLength(1);
		expect(result.errors[0]).toMatchObject({
			line: 1,
			reason: "invalid-choice",
		});
	});

	test("unparsable line produces a per-line error; valid lines still apply", () => {
		const result = applyBulkKeyPaste({
			raw: "TRUE\n2. FALSE",
			typeId: "tfng",
			qStart: 1,
			items: items("tfng", 2),
		});
		expect(result.appliedCount).toBe(1);
		expect(result.items[1].answer).toBe("FALSE");
		expect(result.errors).toHaveLength(1);
		expect(result.errors[0]).toMatchObject({ line: 1, reason: "unparsable" });
	});

	test("choice kind rejects values outside the choice set with a per-line error", () => {
		const result = applyBulkKeyPaste({
			raw: "1. MAYBE",
			typeId: "tfng",
			qStart: 1,
			items: items("tfng", 1),
		});
		expect(result.appliedCount).toBe(0);
		expect(result.items[0].answer).toBe("");
		expect(result.errors).toHaveLength(1);
		expect(result.errors[0]).toMatchObject({
			line: 1,
			reason: "invalid-choice",
		});
		expect(result.errors[0].message).toContain("TRUE, FALSE, NOT GIVEN");
	});

	test("blank lines are ignored, not reported", () => {
		const result = applyBulkKeyPaste({
			raw: "1. TRUE\n\n   \n2. FALSE",
			typeId: "tfng",
			qStart: 1,
			items: items("tfng", 2),
		});
		expect(result.errors).toEqual([]);
		expect(result.appliedCount).toBe(2);
	});

	test("never mutates the input items array", () => {
		const source = items("tfng", 2);
		const frozen = source.map((item) => ({ ...item }));
		applyBulkKeyPaste({
			raw: "1. TRUE",
			typeId: "tfng",
			qStart: 1,
			items: source,
		});
		expect(source).toEqual(frozen);
	});

	test("roman kind accepts i–viii values", () => {
		const result = applyBulkKeyPaste({
			raw: "14. iii",
			typeId: "headings",
			qStart: 14,
			items: items("headings", 2),
		});
		expect(kindOf("headings")).toBe("roman");
		expect(result.errors).toEqual([]);
		expect(result.items[0].answer).toBe("iii");
	});

	test("accepts extended bank values (J / xii) and summary with optionBank when maxBank=20", () => {
		const letterBank = Array.from({ length: 12 }, (_, i) => `W${i}`);
		const summaryRes = applyBulkKeyPaste({
			raw: "1. j",
			typeId: "summary",
			qStart: 1,
			items: items("summary", 1),
			optionBank: letterBank,
			maxBank: 20,
		});
		expect(summaryRes.errors).toEqual([]);
		expect(summaryRes.items[0].answer).toBe("J");

		const romanBank = Array.from({ length: 12 }, (_, i) => `H${i}`);
		const headingRes = applyBulkKeyPaste({
			raw: "14. xii",
			typeId: "headings",
			qStart: 14,
			items: items("headings", 1),
			optionBank: romanBank,
			maxBank: 20,
		});
		expect(headingRes.errors).toEqual([]);
		expect(headingRes.items[0].answer).toBe("xii");
	});

	test("mcq 3 options rejects D with (A, B, C) and mixed-type row resolves per-question type", () => {
		const threeOptResult = applyBulkKeyPaste({
			raw: "1. D\n2. C",
			typeId: "mcq",
			qStart: 1,
			items: [
				{ stem: "Q1", opts: ["A", "B", "C"], answer: "", alts: "" },
				{ stem: "Q2", opts: ["A", "B", "C"], answer: "", alts: "" },
			],
		});
		expect(threeOptResult.appliedCount).toBe(1);
		expect(threeOptResult.items[1].answer).toBe("C");
		expect(threeOptResult.errors).toHaveLength(1);
		expect(threeOptResult.errors[0]).toMatchObject({
			line: 1,
			reason: "invalid-choice",
		});
		expect(threeOptResult.errors[0].message).toContain("(A, B, C)");

		const mixedResult = applyBulkKeyPaste({
			raw: "1. word\n2. D\n3. C",
			typeId: "note",
			qStart: 1,
			items: [
				{ stem: "Note ____", opts: null, answer: "", alts: "" },
				{
					stem: "Q2",
					opts: ["A", "B", "C"],
					answer: "",
					alts: "",
					type: "mcq",
				},
				{
					stem: "Q3",
					opts: ["A", "B", "C"],
					answer: "",
					alts: "",
					type: "mcq",
				},
			],
		});
		expect(mixedResult.appliedCount).toBe(2);
		expect(mixedResult.items[0].answer).toBe("word");
		expect(mixedResult.items[2].answer).toBe("C");
		expect(mixedResult.errors).toHaveLength(1);
		expect(mixedResult.errors[0]).toMatchObject({
			line: 2,
			reason: "invalid-choice",
		});
	});

	test("classify: allows duplicate column labels, caps at 8 columns even with maxBank=20, and validates alts", () => {
		const tenCols = Array.from({ length: 10 }, (_, i) => `Col ${i + 1}`);
		const result = applyBulkKeyPaste({
			raw: "1. a\n2. A / c\n3. B / D",
			typeId: "classify",
			qStart: 1,
			items: items("classify", 3),
			optionBank: tenCols,
			maxBank: 20,
		});
		expect(result.errors).toEqual([]);
		expect(result.appliedCount).toBe(3);
		expect(result.items[0].answer).toBe("A");
		expect(result.items[1].answer).toBe("A");
		expect(result.items[1].alts).toBe("C");
		expect(result.items[2].answer).toBe("B");
		expect(result.items[2].alts).toBe("D");

		const overCapResult = applyBulkKeyPaste({
			raw: "1. I\n2. A / I",
			typeId: "classify",
			qStart: 1,
			items: items("classify", 2),
			optionBank: tenCols,
			maxBank: 20,
		});
		expect(overCapResult.appliedCount).toBe(0);
		expect(overCapResult.errors).toHaveLength(2);
		expect(overCapResult.errors[0]).toMatchObject({
			line: 1,
			reason: "invalid-choice",
		});
		expect(overCapResult.errors[1]).toMatchObject({
			line: 2,
			reason: "invalid-choice",
		});
	});
});

describe("bulk key paste — summary rows next to a list of headings", () => {
	test("keeps the typed word instead of matching it to a bank letter", () => {
		const result = applyBulkKeyPaste({
			raw: "1. ii\n2. wood",
			typeId: "headings",
			qStart: 1,
			items: [
				{ ...emptyItem("headings"), type: "headings" },
				{ ...emptyItem("summary"), type: "summary" },
			],
			optionBank: ["Một", "Hai", "Ba"],
		});
		expect(result.errors).toEqual([]);
		expect(result.items.map((item) => item.answer)).toEqual(["ii", "wood"]);
	});
});
