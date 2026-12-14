import { describe, expect, it } from "vitest";
import {
	cleanVocabParaphraseText,
	deserializeVocabParaphrasePairs,
	formatVocabParaphrasePairsText,
	isSelfParaphrasePair,
	normalizeVocabParaphrasePairs,
	parseVocabParaphrasePairsCell,
	serializeVocabParaphrasePairs,
	VOCAB_PARAPHRASE_NOTE_MAX_LENGTH,
	VOCAB_PARAPHRASE_PAIRS_MAX_COUNT,
	VOCAB_PARAPHRASE_SIDE_MAX_LENGTH,
} from "./vocab-paraphrase-pairs";

describe("vocab-paraphrase-pairs helper", () => {
	it("cleans whitespace, strips empty notes, drops self-pairs, deduplicates case-insensitively, and caps at 8", () => {
		expect(cleanVocabParaphraseText("  rapid   increase \t\n ")).toBe(
			"rapid increase",
		);
		expect(isSelfParaphrasePair("Increase", "  increase  ")).toBe(true);
		expect(isSelfParaphrasePair("increase", "surge")).toBe(false);

		const normalized = normalizeVocabParaphrasePairs([
			{ source: "  increase   sharply ", target: " surge ", note: "  Task 1 " },
			{ source: "INCREASE SHARPLY", target: "SURGE", note: "duplicate" },
			{ source: "same", target: "SAME", note: "self" },
			{ source: "   ", target: "valid" },
			{ source: "big problem", target: "major issue", note: "   " },
		]);

		expect(normalized).toEqual([
			{ source: "increase sharply", target: "surge", note: "Task 1" },
			{ source: "big problem", target: "major issue" },
		]);
		expect("note" in (normalized[1] ?? {})).toBe(false);

		const tenPairs = Array.from({ length: 10 }, (_, i) => ({
			source: `source ${i}`,
			target: `target ${i}`,
		}));
		expect(normalizeVocabParaphrasePairs(tenPairs)).toHaveLength(
			VOCAB_PARAPHRASE_PAIRS_MAX_COUNT,
		);
	});

	it("serializes empty lists to null and safely deserializes null/empty/invalid JSON", () => {
		expect(serializeVocabParaphrasePairs([])).toBeNull();
		expect(serializeVocabParaphrasePairs(null)).toBeNull();
		expect(serializeVocabParaphrasePairs(undefined)).toBeNull();

		const serialized = serializeVocabParaphrasePairs([
			{ source: "  drop ", target: " plummet ", note: " Task 1 " },
			{
				source: "many people",
				target: "a large number of individuals",
				note: "",
			},
		]);
		expect(serialized).toBe(
			JSON.stringify([
				{ source: "drop", target: "plummet", note: "Task 1" },
				{ source: "many people", target: "a large number of individuals" },
			]),
		);

		expect(deserializeVocabParaphrasePairs(null)).toEqual([]);
		expect(deserializeVocabParaphrasePairs(undefined)).toEqual([]);
		expect(deserializeVocabParaphrasePairs("")).toEqual([]);
		expect(deserializeVocabParaphrasePairs("   ")).toEqual([]);
		expect(deserializeVocabParaphrasePairs("[]")).toEqual([]);
		expect(deserializeVocabParaphrasePairs("{not-json")).toEqual([]);
		expect(
			deserializeVocabParaphrasePairs('{"source":"a","target":"b"}'),
		).toEqual([]);
		expect(
			deserializeVocabParaphrasePairs(
				JSON.stringify([
					null,
					"bad",
					{ source: "self", target: "SELF" },
					{ source: "a".repeat(161), target: "too long" },
					{ source: "valid", target: "equivalent", note: "  IELTS  " },
				]),
			),
		).toEqual([{ source: "valid", target: "equivalent", note: "IELTS" }]);
	});

	it("parses CSV/XLSX cells with ;/\\n delimiters, all arrow operators, optional [note], and JSON arrays", () => {
		expect(parseVocabParaphrasePairsCell("")).toEqual({ ok: true, pairs: [] });

		const delimited = parseVocabParaphrasePairsCell(
			[
				"increase sharply ⇄ surge [Writing Task 1]",
				"many people <=> a large number of individuals",
				"cause <-> lead to [Reading]",
				"important => crucial []",
				"solve -> address the issue",
				"IMPORTANT -> CRUCIAL",
			].join(";\n"),
		);
		expect(delimited).toEqual({
			ok: true,
			pairs: [
				{
					source: "increase sharply",
					target: "surge",
					note: "Writing Task 1",
				},
				{ source: "many people", target: "a large number of individuals" },
				{ source: "cause", target: "lead to", note: "Reading" },
				{ source: "important", target: "crucial" },
				{ source: "solve", target: "address the issue" },
			],
		});

		const jsonInput = parseVocabParaphrasePairsCell(
			JSON.stringify([
				{ source: "  rise  ", target: " climb ", note: " Task 1 " },
				{ source: "fall", target: "decline", note: "   " },
			]),
		);
		expect(jsonInput).toEqual({
			ok: true,
			pairs: [
				{ source: "rise", target: "climb", note: "Task 1" },
				{ source: "fall", target: "decline" },
			],
		});

		expect(
			formatVocabParaphrasePairsText([
				{ source: "rise", target: "climb", note: "Task 1" },
				{ source: "fall", target: "decline" },
			]),
		).toBe("rise ⇄ climb [Task 1]; fall ⇄ decline");
	});

	it("rejects self-pairs, malformed syntax, >8 pairs, and length violations when parsing cells", () => {
		expect(parseVocabParaphrasePairsCell("rise ⇄ RISE").ok).toBe(false);
		expect(parseVocabParaphrasePairsCell("missing operator").ok).toBe(false);
		expect(parseVocabParaphrasePairsCell(" -> missing source").ok).toBe(false);
		expect(parseVocabParaphrasePairsCell("[invalid json").ok).toBe(false);
		expect(
			parseVocabParaphrasePairsCell(
				JSON.stringify([{ source: "same", target: "same" }]),
			).ok,
		).toBe(false);

		const ninePairs = Array.from(
			{ length: 9 },
			(_, i) => `src${i} ⇄ tgt${i}`,
		).join("; ");
		expect(parseVocabParaphrasePairsCell(ninePairs).ok).toBe(false);

		const longSide = `${"a".repeat(VOCAB_PARAPHRASE_SIDE_MAX_LENGTH + 1)} ⇄ short`;
		expect(parseVocabParaphrasePairsCell(longSide).ok).toBe(false);

		const longNote = `short ⇄ other [${"n".repeat(VOCAB_PARAPHRASE_NOTE_MAX_LENGTH + 1)}]`;
		expect(parseVocabParaphrasePairsCell(longNote).ok).toBe(false);
	});
});
