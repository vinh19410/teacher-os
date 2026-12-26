import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import {
	buildAttemptEvidenceTargets,
	computeLastEvidenceEndById,
	evidenceSpanId,
	findBestQuoteMatch,
	findEvidenceElements,
	resolveEvidenceSpans,
	splitExplanationWithRefHighlights,
	splitLeafWithAnnotationsAndEvidence,
	splitPlainTextWithEvidence,
	stripLeadingSpeakerPrefixes,
} from "./evidence-highlights";

function parseOklch(tokenValue: string): [number, number, number] {
	const match = /oklch\(\s*([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s*\)/.exec(
		tokenValue,
	);
	if (!match) throw new Error(`Invalid oklch token: ${tokenValue}`);
	return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function oklchToLinearSrgb(L: number, C: number, hDeg: number) {
	const h = (hDeg * Math.PI) / 180;
	const a = C * Math.cos(h);
	const b = C * Math.sin(h);
	const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
	const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
	const s_ = L - 0.0894841775 * a - 1.291485548 * b;
	const l = l_ ** 3;
	const m = m_ ** 3;
	const s = s_ ** 3;
	const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
	const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
	const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
	return {
		r,
		g,
		b: bl,
		inGamut:
			r >= -1e-4 &&
			r <= 1.0001 &&
			g >= -1e-4 &&
			g <= 1.0001 &&
			bl >= -1e-4 &&
			bl <= 1.0001,
	};
}

function wcagContrast(
	c1: { r: number; g: number; b: number },
	c2: { r: number; g: number; b: number },
): number {
	const lum = (c: { r: number; g: number; b: number }) =>
		0.2126 * Math.min(1, Math.max(0, c.r)) +
		0.7152 * Math.min(1, Math.max(0, c.g)) +
		0.0722 * Math.min(1, Math.max(0, c.b));
	const l1 = lum(c1);
	const l2 = lum(c2);
	return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractCssVar(block: string, varName: string): string {
	const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const m = new RegExp(`${escaped}:\\s*([^;]+);`).exec(block);
	if (!m?.[1]) throw new Error(`Missing CSS var ${varName}`);
	return m[1].trim();
}

describe("evidence-highlight design tokens WCAG AA", () => {
	test("Light & Dark tokens nằm gọn trong sRGB gamut và đạt AA (>=4.5:1 fill vs fg, >=3.0:1 border vs bg/card)", () => {
		const css = readFileSync(
			resolve(__dirname, "../styles/globals.css"),
			"utf8",
		);
		const rootBlock = /:root\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
		const darkBlock = /\.dark\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
		expect(rootBlock.length).toBeGreaterThan(0);
		expect(darkBlock.length).toBeGreaterThan(0);

		const lightFg = oklchToLinearSrgb(
			...parseOklch(extractCssVar(rootBlock, "--foreground")),
		);
		const lightBg = oklchToLinearSrgb(
			...parseOklch(extractCssVar(rootBlock, "--background")),
		);
		const lightFill = oklchToLinearSrgb(
			...parseOklch(extractCssVar(rootBlock, "--evidence-highlight")),
		);
		const lightActive = oklchToLinearSrgb(
			...parseOklch(extractCssVar(rootBlock, "--evidence-highlight-active")),
		);
		const lightBorder = oklchToLinearSrgb(
			...parseOklch(extractCssVar(rootBlock, "--evidence-highlight-border")),
		);

		expect(lightFill.inGamut).toBe(true);
		expect(lightActive.inGamut).toBe(true);
		expect(lightBorder.inGamut).toBe(true);
		expect(wcagContrast(lightFill, lightFg)).toBeGreaterThanOrEqual(4.5);
		expect(wcagContrast(lightActive, lightFg)).toBeGreaterThanOrEqual(4.5);
		expect(wcagContrast(lightBorder, lightBg)).toBeGreaterThanOrEqual(3.0);

		const darkFg = oklchToLinearSrgb(
			...parseOklch(extractCssVar(darkBlock, "--foreground")),
		);
		const darkBg = oklchToLinearSrgb(
			...parseOklch(extractCssVar(darkBlock, "--background")),
		);
		const darkCard = oklchToLinearSrgb(
			...parseOklch(extractCssVar(darkBlock, "--card")),
		);
		const darkFill = oklchToLinearSrgb(
			...parseOklch(extractCssVar(darkBlock, "--evidence-highlight")),
		);
		const darkActive = oklchToLinearSrgb(
			...parseOklch(extractCssVar(darkBlock, "--evidence-highlight-active")),
		);
		const darkBorder = oklchToLinearSrgb(
			...parseOklch(extractCssVar(darkBlock, "--evidence-highlight-border")),
		);

		expect(darkFill.inGamut).toBe(true);
		expect(darkActive.inGamut).toBe(true);
		expect(darkBorder.inGamut).toBe(true);
		expect(wcagContrast(darkFill, darkFg)).toBeGreaterThanOrEqual(4.5);
		expect(wcagContrast(darkActive, darkFg)).toBeGreaterThanOrEqual(4.5);
		expect(wcagContrast(darkBorder, darkBg)).toBeGreaterThanOrEqual(3.0);
		expect(wcagContrast(darkBorder, darkCard)).toBeGreaterThanOrEqual(3.0);
	});
});

describe("evidence-highlights matching & AST slicing", () => {
	test("findBestQuoteMatch xử lý blockBreakOffsets, smart quotes, dashes và disambiguation theo contextText", () => {
		// Mô phỏng canonicalText của <p>First sentence.</p><p>Second sentence.</p>
		const blockText = "First sentence.Second sentence.";
		const breaks = new Set([15]);
		const crossBlock = findBestQuoteMatch(
			blockText,
			"First sentence. Second sentence.",
			{ blockBreakOffsets: breaks },
		);
		expect(crossBlock).toEqual({ start: 0, end: blockText.length });

		const dashText =
			"The author’s rapid-fire   dialogue — often subtle — matters.";
		const matchedDash = findBestQuoteMatch(
			dashText,
			"author's rapid - fire dialogue—often subtle",
		);
		expect(matchedDash).toEqual({
			start: 4,
			end: 4 + "author’s rapid-fire   dialogue — often subtle".length,
		});
		expect(
			matchedDash ? dashText.slice(matchedDash.start, matchedDash.end) : null,
		).toBe("author’s rapid-fire   dialogue — often subtle");

		const repeated =
			"Click of a door signaled an exit in comedy. Later, realistic click of a door manipulated tension.";
		const second = findBestQuoteMatch(repeated, "click of a door", {
			contextText: "manipulate tension realistic sounds",
		});
		expect(second).toEqual({
			start: repeated.lastIndexOf("click of a door"),
			end: repeated.lastIndexOf("click of a door") + "click of a door".length,
		});

		// Hai lần xuất hiện trong cùng một câu, cách biệt qua khoảng cách + không bị quoteTokens nhiễu
		const sameSentence =
			"Opening a door early ruined suspense, whereas delaying the sound of a door increased fear.";
		const sameSentenceMatch = findBestQuoteMatch(sameSentence, "a door", {
			contextText: "a door and increased fear",
		});
		expect(sameSentenceMatch).toEqual({
			start: sameSentence.lastIndexOf("a door"),
			end: sameSentence.lastIndexOf("a door") + "a door".length,
		});

		// Hai lần xuất hiện qua ranh giới blockBreakOffsets không có dấu câu
		const crossBlockDup =
			"Click of a door exits comedyClick of a door realistic tension";
		const crossBlockMatch = findBestQuoteMatch(
			crossBlockDup,
			"Click of a door",
			{
				blockBreakOffsets: new Set([28]),
				contextText: "realistic tension",
			},
		);
		expect(crossBlockMatch).toEqual({
			start: 28,
			end: 28 + "Click of a door".length,
		});

		// Fallback về lần xuất hiện đầu tiên khi không khớp token nào
		expect(
			findBestQuoteMatch(repeated, "click of a door", {
				contextText: "unrelated nonexistent words",
			}),
		).toEqual({ start: 0, end: "Click of a door".length });
	});

	test("stripLeadingSpeakerPrefixes hỗ trợ Speaker 1: Agent: Good morning", () => {
		expect(
			stripLeadingSpeakerPrefixes("Speaker 1: Agent: Good morning.", "Agent"),
		).toEqual([
			"Speaker 1: Agent: Good morning.",
			"Agent: Good morning.",
			"Good morning.",
		]);
		expect(
			findBestQuoteMatch(
				"Good morning. Welcome to the library.",
				"Speaker 1: Agent: Good morning.",
				{
					allowSpeakerPrefixStrip: true,
					speaker: "Agent",
				},
			),
		).toEqual({ start: 0, end: "Good morning.".length });
	});

	test("resolveEvidenceSpans GIỮ nguyên các span chồng lấn/trùng nhau giữa nhiều câu hỏi", () => {
		const text =
			"Realistic sounds such as the click of a door may be modified in order to manipulate the audience's response.";
		const spans = resolveEvidenceSpans(text, [
			{
				id: evidenceSpanId("passage", 1, 0),
				questionIndex: 1,
				questionNumber: 2,
				quote: "may be modified in order to manipulate the audience's response",
				source: "passage",
			},
			{
				id: evidenceSpanId("passage", 2, 0),
				questionIndex: 2,
				questionNumber: 3,
				quote: text,
				source: "passage",
			},
		]);
		expect(spans).toHaveLength(2);
		expect(spans[0]?.questionIndex).toBe(2);
		expect(spans[1]?.questionIndex).toBe(1);
	});

	test("splitLeafWithAnnotationsAndEvidence tách đồng thời student highlight + 2 câu evidence chồng lấn + badge đúng cuối span", () => {
		// text = "Hello italic world here"
		// Leaf 0: "Hello " [0..6], Leaf 1 (<em>): "italic" [6..12], Leaf 2: " world here" [12..23]
		const leaves = [
			{ kind: "text" as const, start: 0, end: 6, text: "Hello " },
			{
				kind: "element" as const,
				tag: "em" as const,
				children: [
					{ kind: "text" as const, start: 6, end: 12, text: "italic" },
				],
			},
			{ kind: "text" as const, start: 12, end: 23, text: " world here" },
		];
		const spans = [
			{
				id: "ev-passage-q0-r0",
				questionIndex: 0,
				questionNumber: 1,
				quote: "italic world",
				source: "passage" as const,
				start: 6,
				end: 18,
			},
			{
				id: "ev-passage-q1-r0",
				questionIndex: 1,
				questionNumber: 2,
				quote: "world",
				source: "passage" as const,
				start: 13,
				end: 18,
			},
		];
		const annotations = [{ id: "hl_1", start: 0, end: 15, note: "note" }];
		const lastEvEnds = computeLastEvidenceEndById(leaves, spans);
		expect(lastEvEnds.get("ev-passage-q0-r0")).toBe(18);
		expect(lastEvEnds.get("ev-passage-q1-r0")).toBe(18);

		const lastLeafSlices = splitLeafWithAnnotationsAndEvidence(
			{ start: 12, end: 23, text: " world here" },
			annotations,
			spans,
			new Map([["hl_1", 15]]),
			lastEvEnds,
		);
		expect(lastLeafSlices.map((s) => s.text)).toEqual([
			" ",
			"wo",
			"rld",
			" here",
		]);
		expect(lastLeafSlices[1]?.annotation?.id).toBe("hl_1");
		expect(lastLeafSlices[1]?.evidences.map((e) => e.id)).toEqual([
			"ev-passage-q0-r0",
			"ev-passage-q1-r0",
		]);
		expect(lastLeafSlices[1]?.endingEvidences).toEqual([]);
		expect(lastLeafSlices[2]?.annotation).toBeNull();
		expect(
			lastLeafSlices[2]?.endingEvidences.map((e) => e.questionNumber),
		).toEqual([1, 2]);
	});

	test("splitPlainTextWithEvidence & splitExplanationWithRefHighlights giữ an toàn React node và khớp đối xứng qua dashes", () => {
		const plain = splitPlainTextWithEvidence("Alpha beta gamma", [
			{
				id: "ev-transcript-q0-r0",
				questionIndex: 0,
				questionNumber: 1,
				quote: "beta",
				source: "transcript",
				start: 6,
				end: 10,
			},
		]);
		expect(plain).toHaveLength(3);
		expect(plain[1]?.evidences[0]?.id).toBe("ev-transcript-q0-r0");

		const explanation =
			'Đáp án đúng vì đoạn "click of a door - often subtle" và <not-html> giải thích ý tác giả.';
		const parts = splitExplanationWithRefHighlights(explanation, [
			{ quote: "click of a door—often subtle", source: "passage" },
		]);
		expect(parts).toEqual([
			{ text: 'Đáp án đúng vì đoạn "' },
			{
				text: "click of a door - often subtle",
				ref: { quote: "click of a door—often subtle", source: "passage" },
				refIndex: 0,
			},
			{ text: '" và <not-html> giải thích ý tác giả.' },
		]);

		const targets = buildAttemptEvidenceTargets([
			{
				stem: "Q1 stem",
				explanation: "Exp 1",
				explanationRefs: [
					{ quote: "passage quote", source: "passage" },
					{ quote: "transcript quote", source: "transcript" },
					{ quote: "stem quote", source: "question" },
				],
			},
		]);
		expect(targets.passageTargets).toHaveLength(1);
		expect(targets.transcriptTargets).toHaveLength(1);
		expect(targets.questionTargetsByIndex.get(0)).toHaveLength(1);
	});

	test("findEvidenceElements tra cứu an toàn nhiều evidence IDs không dùng selector attribute dễ vỡ", () => {
		if (typeof document === "undefined") return;
		const root = document.createElement("div");
		const mark = document.createElement("mark");
		mark.dataset.evidenceIds = "ev-passage-q0-r0 ev-passage-q1-r0";
		root.appendChild(mark);
		expect(findEvidenceElements(root, "ev-passage-q1-r0")).toEqual([mark]);
		expect(findEvidenceElements(root, "ev-passage-q9-r0")).toEqual([]);
	});

	test("khớp đồng bộ HTML entity chưa decode trên nhánh plain-text (B&amp;B, &rsquo;, &mdash;)", () => {
		const plainEntityTranscript = "Stay at our B&amp;B in Bath today.";
		const bnbMatch = findBestQuoteMatch(
			plainEntityTranscript,
			"our B&B in Bath",
		);
		expect(bnbMatch).not.toBeNull();
		if (bnbMatch) {
			expect(plainEntityTranscript.slice(bnbMatch.start, bnbMatch.end)).toBe(
				"our B&amp;B in Bath",
			);
		}

		const plainEntityPassage =
			"The speaker&rsquo;s rapid&#8208;fire dialogue &mdash; often subtle &mdash; works.";
		const rhsMatch = findBestQuoteMatch(
			plainEntityPassage,
			"speaker's rapid-fire dialogue—often subtle",
		);
		expect(rhsMatch).not.toBeNull();
		if (rhsMatch) {
			expect(plainEntityPassage.slice(rhsMatch.start, rhsMatch.end)).toBe(
				"speaker&rsquo;s rapid&#8208;fire dialogue &mdash; often subtle",
			);
		}
	});
});
