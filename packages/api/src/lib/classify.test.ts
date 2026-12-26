import { describe, expect, test } from "vitest";
import {
	CLASSIFY_COLUMN_MAX,
	CLASSIFY_COLUMN_MIN,
	CLASSIFY_EXAMPLE_DELIMITER,
	CLASSIFY_EXAMPLE_MAX,
	CLASSIFY_TITLE_MAX,
	CLASSIFY_TYPE,
	classifyColumnLabel,
	classifyColumnTitle,
	encodeClassifyColumnLive,
	formatClassifyAnswerDisplay,
	formatClassifyColumn,
	hasClassifyQuestion,
	hasLeadingEmptyClassifyTitle,
	isClassifyQuiz,
	isClassifyType,
	normalizeClassifyColumnTitle,
	parseClassifyColumn,
	parseClassifyColumnRaw,
	parseClassifyColumns,
	parseQuizOptionBankSnapshot,
	removeClassifyColumn,
	shuffleClassifyIndices,
	swapClassifyColumns,
	validateClassifyAlts,
} from "./classify";

describe("classify constants and type detectors", () => {
	test("exports expected limits and type detection helpers", () => {
		expect(CLASSIFY_TYPE).toBe("classify");
		expect(CLASSIFY_COLUMN_MIN).toBe(2);
		expect(CLASSIFY_COLUMN_MAX).toBe(8);
		expect(CLASSIFY_EXAMPLE_DELIMITER).toBe("\t");
		expect(CLASSIFY_TITLE_MAX).toBe(120);
		expect(CLASSIFY_EXAMPLE_MAX).toBe(79);

		expect(classifyColumnLabel(0)).toBe("A");
		expect(classifyColumnLabel(7)).toBe("H");
		expect(classifyColumnLabel(26)).toBe("27");

		expect(isClassifyType("classify")).toBe(true);
		expect(isClassifyType("mcq")).toBe(false);
		expect(isClassifyType(null)).toBe(false);

		expect(
			isClassifyQuiz([{ type: "classify" }, { type: null }], "classify"),
		).toBe(true);
		expect(isClassifyQuiz([{ type: "mcq" }], "classify")).toBe(false);
		expect(isClassifyQuiz([], "classify")).toBe(false);

		expect(
			hasClassifyQuestion([{ type: "tfng" }, { type: "classify" }], "tfng"),
		).toBe(true);
		expect(hasClassifyQuestion([{ type: "tfng" }], "tfng")).toBe(false);
	});
});

describe("live-typing vs canonical codec", () => {
	test("parseClassifyColumnRaw and encodeClassifyColumnLive preserve trailing spaces and leading-empty tab", () => {
		const liveEmptyTitle = encodeClassifyColumnLive("", "place");
		expect(liveEmptyTitle).toBe("\tplace");

		const parsedLive = parseClassifyColumnRaw(liveEmptyTitle, 0);
		expect(parsedLive).toEqual({
			index: 0,
			label: "A",
			title: "",
			example: "place",
		});

		const liveTypingSpaces = encodeClassifyColumnLive("Past ", "went ");
		expect(liveTypingSpaces).toBe("Past \twent ");
		expect(parseClassifyColumnRaw(liveTypingSpaces, 1)).toEqual({
			index: 1,
			label: "B",
			title: "Past ",
			example: "went ",
		});

		const multilineLive = encodeClassifyColumnLive("A\n\tB", "ex\r\n1");
		expect(multilineLive).toBe("A B\tex 1");
	});

	test("canonical parse/format round-trips IPA, Vietnamese, caps lengths, and sanitizes control chars", () => {
		const encoded = formatClassifyColumn(" /eɪ/\n ", " place\t ");
		expect(encoded).toBe("/eɪ/\tplace");
		expect(parseClassifyColumn(encoded, 0)).toEqual({
			index: 0,
			label: "A",
			title: "/eɪ/",
			example: "place",
		});
		expect(classifyColumnTitle(encoded)).toBe("/eɪ/");

		expect(formatClassifyColumn("   ", "place")).toBe("");
		expect(formatClassifyColumn("Danh từ")).toBe("Danh từ");

		const longTitle = "x".repeat(150);
		const longExample = "y".repeat(120);
		const capped = formatClassifyColumn(longTitle, longExample);
		expect(capped.length).toBe(200);
		const parsedCapped = parseClassifyColumn(capped, 0);
		expect(parsedCapped.title.length).toBe(CLASSIFY_TITLE_MAX);
		expect(parsedCapped.example.length).toBe(CLASSIFY_EXAMPLE_MAX);

		const nineCols = Array.from({ length: 10 }, (_, i) => `Col ${i}`);
		expect(parseClassifyColumns(nineCols)).toHaveLength(CLASSIFY_COLUMN_MAX);
	});

	test("normalizeClassifyColumnTitle and hasLeadingEmptyClassifyTitle handle NFC and tabs", () => {
		const decomposed = "Tie\u0302\u0301ng   Vie\u0323\u0302t";
		const composed = "Tiếng Việt";
		expect(normalizeClassifyColumnTitle(decomposed)).toBe(
			normalizeClassifyColumnTitle(composed),
		);

		expect(hasLeadingEmptyClassifyTitle("\tplace")).toBe(true);
		expect(hasLeadingEmptyClassifyTitle("   \tplace")).toBe(true);
		expect(hasLeadingEmptyClassifyTitle("/eɪ/\tplace")).toBe(false);
		expect(hasLeadingEmptyClassifyTitle("/eɪ/")).toBe(false);
		expect(hasLeadingEmptyClassifyTitle("   ")).toBe(false);
	});
});

describe("formatClassifyAnswerDisplay and validateClassifyAlts", () => {
	const vowelBank = ["/eɪ/\tplace", "/ɒ/\thot", "/ɪ/\tquick", "/ʌ/\tup"];

	test("formats single and multi-alt answers cleanly without exposing tabs or examples", () => {
		expect(formatClassifyAnswerDisplay("A", vowelBank)).toBe("/eɪ/");
		expect(formatClassifyAnswerDisplay("A / C", vowelBank)).toBe("/eɪ/ / /ɪ/");
		expect(formatClassifyAnswerDisplay(" d ", vowelBank)).toBe("/ʌ/");
		expect(formatClassifyAnswerDisplay(null, vowelBank)).toBeNull();
		expect(formatClassifyAnswerDisplay("   ", vowelBank)).toBeNull();
		expect(formatClassifyAnswerDisplay("A", [])).toBe("A");
		expect(formatClassifyAnswerDisplay("Z", vowelBank)).toBe("Z");

		const formatted = formatClassifyAnswerDisplay("A / B / C / D", vowelBank);
		expect(formatted).not.toContain("\t");
		expect(formatted).not.toContain("place");
	});

	test("disambiguates duplicate column titles in draft/legacy banks", () => {
		const dupBank = ["Noun", "Verb", "noun"];
		expect(formatClassifyAnswerDisplay("A", dupBank)).toBe("A · Noun");
		expect(formatClassifyAnswerDisplay("C", dupBank)).toBe("C · noun");
		expect(formatClassifyAnswerDisplay("B", dupBank)).toBe("Verb");
	});

	test("validates alts separator, column bounds, duplicates, and repetition of primary answer", () => {
		expect(validateClassifyAlts("A", "", 4)).toBeNull();
		expect(validateClassifyAlts("A", "B / C", 4)).toBeNull();
		expect(validateClassifyAlts("A", "E", 4)).not.toBeNull();
		expect(validateClassifyAlts("A", "A", 4)).not.toBeNull();
		expect(validateClassifyAlts("A", "B / B", 4)).not.toBeNull();
		expect(validateClassifyAlts("A", "B/C", 4)).not.toBeNull();
		expect(validateClassifyAlts("A", "b", 4)).not.toBeNull();
		expect(validateClassifyAlts("A", "B / ", 4)).not.toBeNull();
	});
});

describe("shuffleClassifyIndices", () => {
	test("is deterministic per seed, preserves index set, differs across seeds, and guards identity for n >= 3", () => {
		const stems = [
			"built",
			"hundreds",
			"long",
			"say",
			"under",
			"space",
			"rock",
			"bridge",
			"lunch",
			"strange",
		];
		const a1 = shuffleClassifyIndices(stems, "attempt-1");
		const a2 = shuffleClassifyIndices(stems, "attempt-1");
		const b1 = shuffleClassifyIndices(stems, "attempt-2");

		expect(a1).toEqual(a2);
		expect([...a1].sort((x, y) => x - y)).toEqual([
			0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
		]);
		expect(a1).not.toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
		expect(a1).not.toEqual(b1);

		expect(shuffleClassifyIndices([], "s")).toEqual([]);
		expect(shuffleClassifyIndices(["only"], "s")).toEqual([0]);
		expect(
			[...shuffleClassifyIndices(["one", "two"], "s")].sort((x, y) => x - y),
		).toEqual([0, 1]);

		// Handles duplicate stems safely without dropping indices
		const dupOrder = shuffleClassifyIndices(["read", "read", "read"], "dup");
		expect([...dupOrder].sort((x, y) => x - y)).toEqual([0, 1, 2]);
		expect(dupOrder).not.toEqual([0, 1, 2]);

		// Verify anti-identity guarantee across many seeds for n = 3
		for (let i = 0; i < 64; i++) {
			const order = shuffleClassifyIndices(["a", "b", "c"], `seed-${i}`);
			expect(order).not.toEqual([0, 1, 2]);
			expect([...order].sort((x, y) => x - y)).toEqual([0, 1, 2]);
		}
	});
});

describe("removeClassifyColumn and swapClassifyColumns (AC-5)", () => {
	test("removeClassifyColumn resets removed answer, drops removed alt, and shifts C->B, D->C", () => {
		const bank = ["/eɪ/\tplace", "/ɒ/\thot", "/ɪ/\tquick", "/ʌ/\tup"];
		const items = [
			{ stem: "say", answer: "A", alts: "B / D" },
			{ stem: "hot", answer: "B", alts: "C / D" },
			{ stem: "built", answer: "C", alts: "B" },
			{ stem: "up", answer: "D", alts: "A / C" },
		];

		const res = removeClassifyColumn(bank, items, 1); // remove B (/ɒ/)
		expect(res.optionBank).toEqual(["/eɪ/\tplace", "/ɪ/\tquick", "/ʌ/\tup"]);
		expect(res.items).toEqual([
			{ stem: "say", answer: "A", alts: "C" },
			{ stem: "hot", answer: "", alts: "B / C" },
			{ stem: "built", answer: "B", alts: "" },
			{ stem: "up", answer: "C", alts: "A / B" },
		]);
	});

	test("swapClassifyColumns swaps optionBank items and remaps answer + alts", () => {
		const bank = ["/eɪ/\tplace", "/ɒ/\thot", "/ɪ/\tquick"];
		const items = [
			{ stem: "say", answer: "A", alts: "C" },
			{ stem: "long", answer: "B", alts: "A / C" },
			{ stem: "unassigned", answer: "", alts: "" },
		];

		const res = swapClassifyColumns(bank, items, 0, 2); // A <-> C
		expect(res.optionBank).toEqual(["/ɪ/\tquick", "/ɒ/\thot", "/eɪ/\tplace"]);
		expect(res.items).toEqual([
			{ stem: "say", answer: "C", alts: "A" },
			{ stem: "long", answer: "B", alts: "C / A" },
			{ stem: "unassigned", answer: "", alts: "" },
		]);
	});
});

describe("parseQuizOptionBankSnapshot", () => {
	test("parses valid single and grouped snapshots and rejects invalid inputs", () => {
		expect(parseQuizOptionBankSnapshot(null)).toBeNull();
		expect(parseQuizOptionBankSnapshot("")).toBeNull();
		expect(parseQuizOptionBankSnapshot("not-json")).toBeNull();
		expect(parseQuizOptionBankSnapshot('{"optionBank":[1]}')).toBeNull();
		expect(
			parseQuizOptionBankSnapshot(
				'{"optionBank":[],"groups":[{"id":"g1","type":"classify","startIndex":-1,"count":1,"optionBank":[]}]}',
			),
		).toBeNull();

		const single = parseQuizOptionBankSnapshot(
			JSON.stringify({ optionBank: ["/eɪ/\tplace", "/ɒ/\thot"] }),
		);
		expect(single).toEqual({
			optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
		});

		const grouped = parseQuizOptionBankSnapshot(
			JSON.stringify({
				optionBank: [],
				groups: [
					{
						id: "g1",
						type: "classify",
						startIndex: 0,
						count: 4,
						optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
					},
				],
			}),
		);
		expect(grouped).toEqual({
			optionBank: [],
			groups: [
				{
					id: "g1",
					type: "classify",
					startIndex: 0,
					count: 4,
					optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
				},
			],
		});
	});
});
