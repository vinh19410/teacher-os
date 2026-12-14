import { describe, expect, test } from "vitest";
import {
	deriveExplanationRefs,
	isVietnameseExplanation,
} from "./library-explanation";

const EXCERPT =
	"The costs included: £120m for removal of pesticides; £16m for removal of nitrates; £55m for removal of phosphates and soil. Put it all together and it looks like a battlefield, but consumers rarely make the connection at the dinner table.";

describe("isVietnameseExplanation", () => {
	test.each([
		'Trong bài có câu: "Many students join the club."',
		"Bài báo nêu rõ: “The museum is closed on Mondays.”",
		'<p>Đáp án là B vì "the onward march of intensive farming".</p>',
		"<p>Ch&#7885;n C.</p>",
		"Chọn câu này".normalize("NFD"),
		'Câu: "The museum is closed."',
	])("nhận là tiếng Việt: %s", (text) => {
		expect(isVietnameseExplanation(text)).toBe(true);
	});

	test.each([
		EXCERPT,
		"She met him at the café near the station.",
		"£4.50 + £2.80 = £7.30",
		"Have a café. The café is on the right, next to the résumé desk.",
		"<p>Oh Ben! It's nice to speak to you.</p><blockquote>I left my number.</blockquote>",
		'He said "Tôi đồng ý" to the guide and left the room.',
	])("nhận là không phải tiếng Việt: %s", (text) => {
		expect(isVietnameseExplanation(text)).toBe(false);
	});
});

describe("deriveExplanationRefs", () => {
	const corpus = {
		skill: "reading",
		passage: `<p>A</p><p>${EXCERPT}</p>`,
		transcript: "",
		questionSegments: [] as string[],
	};

	test("tách đoạn trích dài hơn 240 ký tự thành câu neo được vào bài đọc, tối đa 3", () => {
		const refs = deriveExplanationRefs(EXCERPT, corpus);
		expect(refs.length).toBeGreaterThan(0);
		expect(refs.length).toBeLessThanOrEqual(3);
		for (const ref of refs) {
			expect(ref.source).toBe("passage");
			expect(ref.quote.length).toBeLessThanOrEqual(240);
			expect(EXCERPT).toContain(ref.quote);
		}
	});

	test("giải thích tiếng Việt chỉ lấy câu trích, bỏ từ đơn trong ngoặc kép", () => {
		const refs = deriveExplanationRefs(
			'Từ "soil" không đủ. Bài nêu: "consumers rarely make the connection at the dinner table".',
			corpus,
		);
		expect(refs).toEqual([
			{
				quote: "consumers rarely make the connection at the dinner table",
				source: "passage",
			},
		]);
	});

	test("listening neo blockquote vào transcript", () => {
		const refs = deriveExplanationRefs(
			"<p>Speaker explains.</p><blockquote>I will only be working there over this summer.</blockquote>",
			{
				skill: "listening",
				passage: "",
				transcript:
					"No. I will only be working there over this summer. Thanks.",
				questionSegments: [],
			},
		);
		expect(refs).toEqual([
			{
				quote: "I will only be working there over this summer.",
				source: "transcript",
			},
		]);
	});

	test("không bịa ref khi câu trích không có trong nguồn", () => {
		expect(
			deriveExplanationRefs('Bài nêu: "penguins live in the desert".', corpus),
		).toEqual([]);
	});
});
