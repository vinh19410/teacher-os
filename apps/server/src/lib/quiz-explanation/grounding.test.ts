import { describe, expect, test } from "vitest";
import {
	decodeHtmlEntities,
	extractCanonicalPlainText,
	findGroundedQuote,
	groundPartExplanations,
	groundQuestionRefs,
	parseTableStemForGrounding,
	sanitizeExplanationText,
} from "./grounding";
import type { ExplanationPartSource } from "./service";

function makePart(
	overrides: Partial<ExplanationPartSource> = {},
): ExplanationPartSource {
	return {
		promptId: "prompt-1",
		libraryRef: "library_test_part:ltp-1",
		skill: "reading",
		part: "p1",
		type: "mcq",
		title: "Film Sound",
		intro: "<p>Choose the correct letter, A, B, C or D.</p>",
		passage:
			"<p>In <em>Bringing Up Baby</em>, the speaker&rsquo;s rapid&#8208;fire dialogue &amp; comedy&#39;s timing shape the film&apos;s pace.</p><p>Realistic sounds such as the click of a door may be modified in order to manipulate the audience&rsquo;s response.</p>",
		transcript: "",
		optionBank: [],
		groups: [
			{
				id: "grp-1",
				startIndex: 0,
				count: 2,
				type: "mcq",
				instruction: "<p>Read the passage and answer Questions 1–2.</p>",
				optionBank: [],
			},
		],
		questions: [
			{
				stem: "What does the writer suggest about Bringing Up Baby?",
				opts: [
					"The dialogue underscores key themes.",
					"Audiences ignore comedic timing.",
				],
				answer: "A",
				alts: "",
				type: "mcq",
				pin: null,
			},
			{
				stem: "[table] r2 c1: Year / Sound technique",
				opts: null,
				answer: "door",
				alts: "",
				type: "tablecomp",
				pin: null,
			},
		],
		...overrides,
	};
}

describe("quiz-explanation grounding helpers", () => {
	test("decodeHtmlEntities và extractCanonicalPlainText giải mã đầy đủ entity và ranh giới block/table", () => {
		expect(
			decodeHtmlEntities(
				"the author&rsquo;s &ldquo;key&rdquo; &mdash; A&nbsp;&amp;&nbsp;B&#39;s &#x2019;test&#8217;",
			),
		).toBe("the author’s “key” — A\u00a0&\u00a0B's ’test’");

		const plain = extractCanonicalPlainText(
			"<p>First sentence.</p><p>Second sentence.</p><table><tr><td>Col A</td><td>Col B</td></tr></table>",
		);
		expect(plain).toBe("First sentence.\nSecond sentence.\nCol A Col B");
	});

	test("sanitizeExplanationText loại bỏ HTML tag, URL và domain ngoài nhưng giữ số thập phân và viết tắt tiếng Anh", () => {
		const cleaned = sanitizeExplanationText(
			'Đáp án đúng vì <strong>tỷ lệ tăng 1.5 lần</strong>, xem thêm tại <a href="https://evil.example/a">mini-ielts.com</a> hoặc https://foo.bar/test?x=1 (e.g. sound effects).',
		);
		expect(cleaned).not.toContain("<a");
		expect(cleaned).not.toContain("<strong>");
		expect(cleaned).not.toContain("evil.example");
		expect(cleaned).not.toContain("mini-ielts.com");
		expect(cleaned).not.toContain("https://");
		expect(cleaned).toContain("tỷ lệ tăng 1.5 lần");
		expect(cleaned).toContain("e.g. sound effects");

		const encoded = sanitizeExplanationText(
			'Kiểm tra &lt;script&gt;alert(1)&lt;/script&gt;&lt;a href="https://evil.example"&gt;bấm&lt;/a&gt; và &lt;strong&gt;giá trị&lt;/strong&gt; khi 5 &lt; 10 &gt; 2.',
		);
		expect(encoded).not.toContain("<script");
		expect(encoded).not.toContain("alert(1)");
		expect(encoded).not.toContain("<a");
		expect(encoded).not.toContain("<strong>");
		expect(encoded).toContain("bấm và giá trị");
		expect(encoded).toContain("5 < 10 > 2");
	});

	test("findGroundedQuote khớp qua smart quotes, dashes, whitespace, không phân biệt hoa thường và snap về nguyên văn", () => {
		const source =
			"Realistic sounds such as the “click” of a door—often subtle—may be   modified in order to manipulate the audience’s response.";
		const matched = findGroundedQuote(
			'realistic sounds such as the "click" of a door - often subtle - may be modified',
			source,
		);
		expect(matched).toBe(
			"Realistic sounds such as the “click” of a door—often subtle—may be   modified",
		);

		expect(findGroundedQuote("completely fabricated quote", source)).toBeNull();
		expect(
			findGroundedQuote("https://mini-ielts.com/reading", source),
		).toBeNull();
		expect(findGroundedQuote("be", source)).toBeNull();

		// Chiều ngược lại & case biên dấu gạch nối:
		const spacedDashSource =
			"The rapid-fire dialogue — often brisk — shapes Questions 1–2 and matches door - often.";
		expect(
			findGroundedQuote("dialogue—often brisk—shapes", spacedDashSource),
		).toBe("dialogue — often brisk — shapes");
		expect(findGroundedQuote("dialogue--often brisk", spacedDashSource)).toBe(
			"dialogue — often brisk",
		);
		expect(findGroundedQuote("Questions 1 - 2", spacedDashSource)).toBe(
			"Questions 1–2",
		);
		expect(findGroundedQuote("— often brisk", spacedDashSource)).toBe(
			"— often brisk",
		);
		expect(
			findGroundedQuote("rapid fire dialogue", spacedDashSource),
		).toBeNull();
	});

	test("parseTableStemForGrounding tách rowTitle/colTitle từ [table] stem", () => {
		expect(
			parseTableStemForGrounding("[table] r2 c1: Year / Sound technique"),
		).toEqual(["Year", "Sound technique"]);
		expect(parseTableStemForGrounding("Normal question stem")).toEqual([
			"Normal question stem",
		]);
	});

	test("groundQuestionRefs chặn passage cho listening, chặn ____ / [table], và bao gồm opts/instruction/intro trong question corpus", () => {
		const listeningPart = makePart({
			skill: "listening",
			passage:
				"<p>Stale passage text that must never be cited for listening.</p>",
			transcript: "<p>Speaker 1: Welcome to the sound archive.</p>",
		});
		const groundedListening = groundQuestionRefs(
			[
				{
					quote: "Stale passage text that must never be cited for listening.",
					source: "passage",
				},
				{
					quote: "Welcome to the sound archive.",
					source: "transcript",
				},
				{
					quote: "fabricated line",
					source: "transcript",
				},
			],
			{
				skill: listeningPart.skill,
				passage: extractCanonicalPlainText(listeningPart.passage),
				transcript: extractCanonicalPlainText(listeningPart.transcript),
				questionSegments: ["What is the topic?"],
			},
		);
		expect(groundedListening).toEqual([
			{ quote: "Welcome to the sound archive.", source: "transcript" },
		]);

		const readingPart = makePart();
		const q2Corpus = [
			...parseTableStemForGrounding(readingPart.questions[1]!.stem),
			extractCanonicalPlainText(readingPart.groups![0]!.instruction),
			extractCanonicalPlainText(readingPart.intro),
		];
		const groundedQ2 = groundQuestionRefs(
			[
				{ quote: "[table] r2 c1: Year", source: "question" },
				{ quote: "rains ____ yearly", source: "question" },
				{ quote: "Sound technique", source: "question" },
				{
					quote: "read the passage and answer questions 1–2.",
					source: "question",
				},
			],
			{
				skill: readingPart.skill,
				passage: extractCanonicalPlainText(readingPart.passage),
				transcript: "",
				questionSegments: q2Corpus,
			},
		);
		expect(groundedQ2).toEqual([
			{ quote: "Sound technique", source: "question" },
			{
				quote: "Read the passage and answer Questions 1–2.",
				source: "question",
			},
		]);
	});

	test("groundQuestionRefs hỗ trợ fallback nguồn, lọc trùng và giới hạn tối đa 3 refs", () => {
		const grounded = groundQuestionRefs(
			[
				{ quote: "audience's response", source: "question" },
				{ quote: "AUDIENCE’S RESPONSE", source: "passage" },
				{ quote: "click of a door", source: "passage" },
				{ quote: "the dialogue underscores key themes", source: "question" },
				{ quote: "rapid-fire dialogue", source: "passage" },
			],
			{
				skill: "reading",
				passage: extractCanonicalPlainText(makePart().passage),
				transcript: "",
				questionSegments: ["The dialogue underscores key themes."],
			},
		);
		expect(grounded).toHaveLength(3);
		expect(grounded[0]).toEqual({
			quote: "audience’s response",
			source: "passage",
		});
	});

	test("groundPartExplanations làm sạch explanation và ground refs toàn part", () => {
		const part = makePart();
		const grounded = groundPartExplanations(part, {
			"0": {
				explanation:
					'Đáp án A đúng vì <script>alert(1)</script> bài có ghi "audience\'s response" tại https://spam.example.',
				refs: [
					{ quote: "audience's response", source: "passage" },
					{ quote: "not in passage", source: "passage" },
				],
			},
		});
		expect(grounded["0"]?.explanation).not.toContain("<script>");
		expect(grounded["0"]?.explanation).not.toContain("https://");
		expect(grounded["0"]?.explanation).not.toContain("spam.example");
		expect(grounded["0"]?.refs).toEqual([
			{ quote: "audience’s response", source: "passage" },
		]);
	});
});
