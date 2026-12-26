import { describe, expect, it } from "vitest";
import {
	ASSIGNMENT_WORD_BANK_ITEM_MAX,
	ASSIGNMENT_WORD_BANK_MAX,
	extractInlineWordBank,
	parseSpeakingGuidance,
	splitWordBankInput,
	stripSpeakingAnswerKeyLines,
	tokenizeSpeakingChunk,
} from "./speaking-word-bank";

const LESSON_1_NOTE = [
	"<p>Trả lời từng câu theo cấu trúc <strong>A → R → E</strong>, cố gắng chèn ít nhất <strong>one chunk</strong> từ Word Bank vào mỗi câu.</p>",
	"<p>Chunks gợi ý (Word Bank Lesson 1): come from + city/country · live in + city/area · be born and raised in … · spend most of one's childhood in … · be known for … · be famous for … · be keen on + noun phrase · in one's free time, … · be good at + N/V-ing · work as a/an … · share the same + noun with sb · know sb for + time period.</p>",
	"<p>Answer key: Students' own answers. Giáo viên nhận xét bằng văn bản trên bản ghi âm.</p>",
].join("");

describe("speaking-word-bank", () => {
	describe("stripSpeakingAnswerKeyLines", () => {
		it("returns byte-for-byte identical string when no answer key lines exist", () => {
			const html = "<p>Nói tự nhiên, không đọc giấy.</p>";
			expect(stripSpeakingAnswerKeyLines(html)).toBe(html);

			const plain = "Nói tự nhiên, không đọc giấy.";
			expect(stripSpeakingAnswerKeyLines(plain)).toBe(plain);
		});

		it("strips inline Answer key without removing subsequent student instructions", () => {
			const html =
				"<p>Nói rõ ràng theo <strong>A → R → E</strong>.</p>" +
				"<p>Answer key: Students' own answers.</p>" +
				"<p>Lưu ý: ghi âm ở nơi yên tĩnh.</p>";
			const result = stripSpeakingAnswerKeyLines(html);
			expect(result).toContain("<strong>A → R → E</strong>");
			expect(result).toContain("Lưu ý: ghi âm ở nơi yên tĩnh.");
			expect(result).not.toContain("Answer key");
		});

		it("strips standalone answer-key headings and trailing rubric lists up to the next section", () => {
			const html =
				"<p>Hướng dẫn chung cho học viên.</p>" +
				"<p><strong>Answer key:</strong></p>" +
				"<ul><li>Tiêu chí 1: dùng từ nối</li><li>Tiêu chí 2: phát âm rõ</li></ul>" +
				"<p>Ghi âm tối đa 2 phút.</p>" +
				"<h3>Hướng dẫn chấm:</h3>" +
				"<p>Trừ 0.5 nếu đọc giấy.</p>" +
				"<hr>" +
				"<p>Hướng dẫn: nộp trước 21:00.</p>";
			const result = stripSpeakingAnswerKeyLines(html);
			expect(result).toContain("Hướng dẫn chung cho học viên.");
			expect(result).toContain("Hướng dẫn: nộp trước 21:00.");
			expect(result).not.toContain("Answer key");
			expect(result).not.toContain("Tiêu chí 1");
			expect(result).not.toContain("Ghi âm tối đa 2 phút.");
			expect(result).not.toContain("Hướng dẫn chấm");
			expect(result).not.toContain("Trừ 0.5");
		});

		it("handles curly apostrophe Teacher’s note, Vietnamese labels, and bullet prefixes", () => {
			const html =
				"<p>Speak naturally.</p>" +
				"<p>• Teacher’s note: Sample band 7.5 response.</p>" +
				"<p>- Đáp án gợi ý: Talk about Hanoi.</p>" +
				"<p>Đáp án: Học viên tự trả lời.</p>";
			const result = stripSpeakingAnswerKeyLines(html);
			expect(result).toBe("<p>Speak naturally.</p>");
		});

		it("preserves balanced inline tags when splitting <br> lines inside <p>", () => {
			const html =
				"<p><strong>Nói chậm và rõ.<br>Answer key: bí mật chấm bài</strong></p>";
			const result = stripSpeakingAnswerKeyLines(html);
			expect(result).toBe("<p><strong>Nói chậm và rõ.</strong></p>");
			expect(result).not.toContain("bí mật");
		});

		it("handles plain-text multiline answer keys safely", () => {
			const plain =
				"Trả lời 3 câu hỏi ngắn.\nTeacher's note: Focus on fluency.\nGhi âm một lần.";
			expect(stripSpeakingAnswerKeyLines(plain)).toBe(
				"Trả lời 3 câu hỏi ngắn.\nGhi âm một lần.",
			);
		});
	});

	describe("parseSpeakingGuidance", () => {
		it("extracts all 12 chunks from Lesson 1 Homework 5.1, preserves ARE formatting, and hides Answer key", () => {
			const parsed = parseSpeakingGuidance({
				intro: "",
				note: LESSON_1_NOTE,
				wordBank: [],
				hideTeacherAnswerKey: true,
			});

			expect(parsed.source).toBe("legacy");
			expect(parsed.title).toBe("Chunks gợi ý");
			expect(parsed.subtitle).toBe("Word Bank Lesson 1");
			expect(parsed.chunks).toEqual([
				"come from + city/country",
				"live in + city/area",
				"be born and raised in …",
				"spend most of one's childhood in …",
				"be known for …",
				"be famous for …",
				"be keen on + noun phrase",
				"in one's free time, …",
				"be good at + N/V-ing",
				"work as a/an …",
				"share the same + noun with sb",
				"know sb for + time period",
			]);
			expect(parsed.visibleNote).toContain("<strong>A → R → E</strong>");
			expect(parsed.visibleNote).toContain("<strong>one chunk</strong>");
			expect(parsed.visibleNote).not.toContain("Chunks gợi ý");
			expect(parsed.visibleNote).not.toContain("Answer key");
			expect(parsed.hiddenTeacherNotes).toEqual([
				"Answer key: Students' own answers. Giáo viên nhận xét bằng văn bản trên bản ghi âm.",
			]);
		});

		it("keeps Answer key in visibleNote when hideTeacherAnswerKey is false", () => {
			const parsed = parseSpeakingGuidance({
				intro: "",
				note: LESSON_1_NOTE,
				wordBank: [],
				hideTeacherAnswerKey: false,
			});
			expect(parsed.chunks).toHaveLength(12);
			expect(parsed.visibleNote).toContain("Answer key:");
			expect(parsed.hiddenTeacherNotes).toEqual([]);
		});

		it("still hides Answer key and strips redundant legacy bank when structured wordBank is present", () => {
			const parsed = parseSpeakingGuidance({
				intro:
					"<p>Word Bank: dùng ít nhất 1 cụm bên dưới.</p>" +
					"<p>Chunks gợi ý (Lesson 1): old a · old b</p>",
				note: "<p>Answer key: Teacher rubric</p><p>Nói to rõ.</p>",
				wordBank: ["structured chunk 1", "structured chunk 2"],
				hideTeacherAnswerKey: true,
			});

			expect(parsed.source).toBe("structured");
			expect(parsed.subtitle).toBe("Word Bank");
			expect(parsed.chunks).toEqual([
				"structured chunk 1",
				"structured chunk 2",
			]);
			expect(parsed.visibleIntro).toContain(
				"Word Bank: dùng ít nhất 1 cụm bên dưới.",
			);
			expect(parsed.visibleIntro).not.toContain("old a");
			expect(parsed.visibleNote).toBe("<p>Nói to rõ.</p>");
			expect(parsed.hiddenTeacherNotes).toEqual(["Answer key: Teacher rubric"]);
		});

		it("supports two-block legacy Word Bank headers followed by paragraph or list", () => {
			const twoPara = parseSpeakingGuidance({
				intro:
					"<p><strong>Chunks gợi ý (Lesson 2):</strong></p><p>look forward to V-ing · get along with sb · catch up with sb</p>",
				note: "",
			});
			expect(twoPara.source).toBe("legacy");
			expect(twoPara.subtitle).toBe("Lesson 2");
			expect(twoPara.chunks).toEqual([
				"look forward to V-ing",
				"get along with sb",
				"catch up with sb",
			]);
			expect(twoPara.visibleIntro).toBe("");

			const twoList = parseSpeakingGuidance({
				intro: "",
				note: "<p>Word Bank:</p><ul><li>hang out with sb</li><li>take up + hobby</li></ul>",
			});
			expect(twoList.source).toBe("legacy");
			expect(twoList.subtitle).toBe("Word Bank");
			expect(twoList.chunks).toEqual(["hang out with sb", "take up + hobby"]);
			expect(twoList.visibleNote).toBe("");
		});

		it("decodes HTML entities only for plain-text chunks and never injects unescaped HTML back", () => {
			const parsed = parseSpeakingGuidance({
				intro:
					"<p>Chunks gợi ý: live in &lt;city&gt; &middot; spend one&rsquo;s time&hellip; &middot; &lt;script&gt;safe&lt;/script&gt;</p>" +
					"<p>Use &lt;em&gt;stress&lt;/em&gt; naturally.</p>",
				note: "",
			});
			expect(parsed.chunks).toEqual([
				"live in <city>",
				"spend one's time…",
				"<script>safe</script>",
			]);
			expect(parsed.visibleIntro).toBe(
				"<p>Use &lt;em&gt;stress&lt;/em&gt; naturally.</p>",
			);
		});

		it("does not misclassify ordinary prose containing a single Word Bank mention", () => {
			const parsed = parseSpeakingGuidance({
				intro:
					"<p>Word Bank: try to include at least one chunk from the list.</p>",
				note: "",
			});
			expect(parsed.source).toBe("none");
			expect(parsed.chunks).toEqual([]);
			expect(parsed.visibleIntro).toContain("at least one chunk");
		});

		it("caps extracted legacy and structured chunks at 40 items and 200 chars each", () => {
			const fifty = Array.from(
				{ length: 50 },
				(_, idx) => `chunk-${idx + 1}-${"x".repeat(210)}`,
			);
			const structured = parseSpeakingGuidance({
				intro: "",
				note: "",
				wordBank: fifty,
			});
			expect(structured.chunks).toHaveLength(ASSIGNMENT_WORD_BANK_MAX);
			expect(
				structured.chunks.every(
					(item) => item.length <= ASSIGNMENT_WORD_BANK_ITEM_MAX,
				),
			).toBe(true);

			const legacy = parseSpeakingGuidance({
				intro: `Chunks gợi ý: ${fifty.join(" · ")}`,
				note: "",
			});
			expect(legacy.chunks).toHaveLength(ASSIGNMENT_WORD_BANK_MAX);
			expect(
				legacy.chunks.every(
					(item) => item.length <= ASSIGNMENT_WORD_BANK_ITEM_MAX,
				),
			).toBe(true);
		});
	});

	describe("tokenizeSpeakingChunk", () => {
		it("highlights placeholder tokens without matching natural words like someone or myself", () => {
			const roundTrip = (input: string) => {
				const tokens = tokenizeSpeakingChunk(input);
				expect(tokens.map((t) => t.text).join("")).toBe(input);
				return tokens;
			};

			expect(roundTrip("share the same + noun with sb")).toEqual([
				{ text: "share the same ", kind: "main" },
				{ text: "+ noun", kind: "placeholder" },
				{ text: " with ", kind: "main" },
				{ text: "sb", kind: "placeholder" },
			]);

			expect(roundTrip("talk to s.b. about s.th.")).toEqual([
				{ text: "talk to ", kind: "main" },
				{ text: "s.b.", kind: "placeholder" },
				{ text: " about ", kind: "main" },
				{ text: "s.th.", kind: "placeholder" },
			]);

			expect(roundTrip("be keen on + noun phrase")).toEqual([
				{ text: "be keen on ", kind: "main" },
				{ text: "+ noun phrase", kind: "placeholder" },
			]);

			expect(roundTrip("know sb for + time period")).toEqual([
				{ text: "know ", kind: "main" },
				{ text: "sb", kind: "placeholder" },
				{ text: " for ", kind: "main" },
				{ text: "+ time period", kind: "placeholder" },
			]);

			expect(roundTrip("meet someone special by myself")).toEqual([
				{ text: "meet someone special by myself", kind: "main" },
			]);

			expect(
				roundTrip("live in <city> during [season] with ____ and V-ing"),
			).toEqual([
				{ text: "live in ", kind: "main" },
				{ text: "<city>", kind: "placeholder" },
				{ text: " during ", kind: "main" },
				{ text: "[season]", kind: "placeholder" },
				{ text: " with ", kind: "main" },
				{ text: "____", kind: "placeholder" },
				{ text: " and ", kind: "main" },
				{ text: "V-ing", kind: "placeholder" },
			]);

			expect(roundTrip("be known for …")).toEqual([
				{ text: "be known for ", kind: "main" },
				{ text: "…", kind: "placeholder" },
			]);
		});
	});

	describe("splitWordBankInput", () => {
		it("splits dot-separated and newline-separated pasted chunks cleanly", () => {
			const pasted =
				"come from + city/country · live in + city/area · be born and raised in … · know sb for + time period.";
			expect(splitWordBankInput(pasted)).toEqual([
				"come from + city/country",
				"live in + city/area",
				"be born and raised in …",
				"know sb for + time period",
			]);
		});

		it("suppresses legacy Word Bank blocks in both intro and note when structured wordBank is present", () => {
			const res = parseSpeakingGuidance({
				intro: "<p>Instructions.</p><p>Chunks gợi ý: a · b</p>",
				note: "<p>Keep talking.</p><p>Word Bank: c · d</p>",
				wordBank: ["structured chunk"],
			});
			expect(res.source).toBe("structured");
			expect(res.chunks).toEqual(["structured chunk"]);
			expect(res.visibleIntro).toBe("<p>Instructions.</p>");
			expect(res.visibleNote).toBe("<p>Keep talking.</p>");
		});
	});

	describe("extractInlineWordBank", () => {
		const VOCAB_SCREENSHOT_INTRO = [
			"1.1 Complete each sentence with a suitable chunk from the Word Bank. Change the verb form if necessary.",
			"Chunks: live in a large house / an apartment · share the rent and other expenses · be really close to my office · available facilities and services · be an ideal place to focus on my work · expand the dining area · a common space for family members to gather · be aesthetically pleasing · get in touch with the natural world · get a chance to do something",
		].join("\n");

		it("extracts the exact Vocabulary Gap-fill Word Bank fixture, keeping slash alternatives intact inside chunk 1", () => {
			const res = extractInlineWordBank(VOCAB_SCREENSHOT_INTRO);
			expect(res.subtitle).toBe("Word Bank");
			expect(res.chunks).toEqual([
				"live in a large house / an apartment",
				"share the rent and other expenses",
				"be really close to my office",
				"available facilities and services",
				"be an ideal place to focus on my work",
				"expand the dining area",
				"a common space for family members to gather",
				"be aesthetically pleasing",
				"get in touch with the natural world",
				"get a chance to do something",
			]);
			expect(res.visibleText).toBe(
				"1.1 Complete each sentence with a suitable chunk from the Word Bank. Change the verb form if necessary.",
			);
			expect(res.visibleText).not.toContain("Chunks:");
		});

		it("supports HTML <br>, two-<p>, and colon-less bullet-list formats", () => {
			const brHtml =
				"<p>1.1 Complete each sentence.<br><strong>Chunks:</strong> live in a large house / an apartment &middot; share the rent and other expenses</p>";
			const brRes = extractInlineWordBank(brHtml);
			expect(brRes.chunks).toEqual([
				"live in a large house / an apartment",
				"share the rent and other expenses",
			]);
			expect(brRes.visibleText).toBe("<p>1.1 Complete each sentence.</p>");

			const twoBlocks =
				"<p>Choose from the box.</p><p>Chunks: expand the dining area · be aesthetically pleasing</p>";
			const twoRes = extractInlineWordBank(twoBlocks);
			expect(twoRes.chunks).toEqual([
				"expand the dining area",
				"be aesthetically pleasing",
			]);
			expect(twoRes.visibleText).toBe("<p>Choose from the box.</p>");

			const bulletList = [
				"Complete the sentences.",
				"Word Bank",
				"- expand the dining area",
				"- be aesthetically pleasing",
			].join("\n");
			const bulletRes = extractInlineWordBank(bulletList);
			expect(bulletRes.chunks).toEqual([
				"expand the dining area",
				"be aesthetically pleasing",
			]);
			expect(bulletRes.visibleText).toBe("Complete the sentences.");
		});

		it("recognizes Vietnamese, Vocabulary/Useful headers, and em-dash separators", () => {
			expect(
				extractInlineWordBank("Ngân hàng từ: alpha · beta · gamma").chunks,
			).toEqual(["alpha", "beta", "gamma"]);

			const viSub = extractInlineWordBank(
				"Ngân hàng từ vựng (Bài 2): flatmate · rent",
			);
			expect(viSub.subtitle).toBe("Bài 2");
			expect(viSub.chunks).toEqual(["flatmate", "rent"]);

			expect(
				extractInlineWordBank("Ngân hàng cụm từ: take up · put off").chunks,
			).toEqual(["take up", "put off"]);
			expect(
				extractInlineWordBank("Vocabulary bank: urban · rural").chunks,
			).toEqual(["urban", "rural"]);
			expect(
				extractInlineWordBank(
					"Useful expressions: on the other hand · moreover",
				).chunks,
			).toEqual(["on the other hand", "moreover"]);
			expect(
				extractInlineWordBank("Word Bank — scenic view · local food").chunks,
			).toEqual(["scenic view", "local food"]);
		});

		it("never strips auto-graded Đáp án: notes, ignores prose mentions, and stays byte-for-byte on no-op", () => {
			const withAnswerRule =
				"Đáp án: viết tối đa 2 từ.\nChunks: option one · option two";
			const res = extractInlineWordBank(withAnswerRule);
			expect(res.chunks).toEqual(["option one", "option two"]);
			expect(res.visibleText).toBe("Đáp án: viết tối đa 2 từ.");

			const prose1 = "Word Bank: choose one from below.";
			expect(extractInlineWordBank(prose1)).toEqual({
				chunks: [],
				subtitle: "",
				visibleText: prose1,
			});

			const prose2 = "Chunks from Lesson 1 are used below.";
			expect(extractInlineWordBank(prose2)).toEqual({
				chunks: [],
				subtitle: "",
				visibleText: prose2,
			});

			const plain = "<p>Complete each sentence below.</p>";
			expect(extractInlineWordBank(plain)).toEqual({
				chunks: [],
				subtitle: "",
				visibleText: plain,
			});
		});
	});
});
