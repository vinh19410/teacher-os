import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { emptyItem } from "./assignment-presets";
import { StudentPreviewPaper } from "./student-preview-paper";

function base(
	overrides: Partial<Parameters<typeof StudentPreviewPaper>[0]> = {},
) {
	return {
		skill: "reading",
		part: "p3",
		type: "features",
		title: "QC-271 Features",
		band: "7.0",
		source: "",
		prompt: "",
		note: "",
		status: "ready",
		passage: "The canal builders changed the landscape forever.",
		intro: "Questions 27–30 · Match each feature with the correct person.",
		items: [
			{ ...emptyItem("features"), stem: "27 The first boat" },
			{ ...emptyItem("features"), stem: "28 The iron bridge" },
		],
		...overrides,
	};
}

describe("StudentPreviewPaper — option bank (phase-02 FR6)", () => {
	it("renders the bank as a labeled list for bankable types", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					optionBank: ["Isambard Kingdom Brunel", "Charles Darwin"],
				})}
			/>,
		);
		expect(html).toContain("Ngân hàng lựa chọn");
		expect(html).toContain("Isambard Kingdom Brunel");
		expect(html).toContain("Charles Darwin");
		expect(html).toMatch(/A\s*<\/span>/);
		expect(html).toMatch(/B\s*<\/span>/);
		// Never silent: no warning when the bank exists.
		expect(html).not.toContain("Thiếu ngân hàng lựa chọn");
		// The answer keys never leak into the student paper.
		expect(html).not.toContain("answer");
	});

	it("renders roman labels for headings", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					part: "p2",
					type: "headings",
					optionBank: ["Liệt kê I", "Liệt kê II"],
				})}
			/>,
		);
		expect(html).toMatch(/i\s*<\/span>/);
		expect(html).toMatch(/ii\s*<\/span>/);
	});

	it("an empty bank on a bankable type keeps the intro fallback AND shows the warning", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper {...base({ optionBank: [] })} />,
		);
		// Old behavior (intro text) stays — the fallback is not removed.
		expect(html).toContain("Match each feature");
		expect(html).toContain("Thiếu ngân hàng lựa chọn");
	});

	it("non-bankable types show neither the bank nor the warning", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					part: "p1",
					type: "tfng",
					optionBank: [],
				})}
			/>,
		);
		expect(html).not.toContain("Ngân hàng lựa chọn");
		expect(html).not.toContain("Thiếu ngân hàng lựa chọn");
		expect(html).toContain("Match each feature");
	});

	it("keeps rendering the question stems next to the bank", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper {...base({ optionBank: ["Brunel", "Darwin"] })} />,
		);
		expect(html).toContain("27 The first boat");
		expect(html).toContain("28 The iron bridge");
	});
});

describe("StudentPreviewPaper — cloze marker rendering (phase-03 FR5)", () => {
	it("renders a markered completion stem as before-text + input + after-text without leaking the key", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					part: "p2",
					type: "summary",
					items: [
						{
							...emptyItem("summary"),
							stem: "Rains refill the ____ each year.",
							answer: "stepwells",
						},
					],
				})}
			/>,
		);
		expect(html).toContain("Rains refill the");
		expect(html).toContain("each year.");
		expect(html).toContain("<input");
		// The auto-grading key never appears in the student paper.
		expect(html).not.toContain("stepwells");
	});

	it("renders tablecomp stems as labeled Hàng — Cột rows (no full grid)", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					part: "p2",
					type: "tablecomp",
					items: [
						{
							...emptyItem("tablecomp"),
							stem: "[table] r1 c2: Steam engine / Invention",
							answer: "piston",
						},
					],
				})}
			/>,
		);
		expect(html).toContain("Hàng 1 — Cột 2:");
		expect(html).toContain("Steam engine / Invention");
		expect(html).toContain("<input");
		expect(html).not.toContain("piston");
	});

	it("renders legacy markerless stems verbatim without a blank input", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					part: "p2",
					type: "summary",
					items: [{ ...emptyItem("summary"), stem: "An old summary stem?" }],
				})}
			/>,
		);
		expect(html).toContain("An old summary stem?");
		expect(html).not.toContain("<input");
	});
});

describe("StudentPreviewPaper — image pins (phase-04 FR5)", () => {
	const diagramBase = base({
		skill: "reading",
		part: "p1",
		type: "diagram",
		intro: "Label the diagram. ONE WORD ONLY.",
		imageUrl: "https://example.com/machine.png",
		items: [
			{
				...emptyItem("diagram"),
				stem: "Part 4 of the machine",
				answer: "piston",
				pin: { x: 30, y: 60 },
			},
			{
				...emptyItem("diagram"),
				stem: "Part 5 of the machine",
				answer: "valve",
			},
		],
	});

	it("renders numbered pins at their percents beside a fill-in input", () => {
		const html = renderToStaticMarkup(<StudentPreviewPaper {...diagramBase} />);
		expect(html).toContain('alt="Ảnh đề"');
		expect(html).toMatch(/left:30%/);
		expect(html).toMatch(/top:60%/);
		expect(html).toContain('aria-label="Điền đáp án câu 1"');
		// The pin-less second question renders no overlay pin.
		expect(html).not.toContain('aria-label="Điền đáp án câu 2"');
	});

	it("keeps the plain thumbnail when no question carries a pin (legacy)", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...diagramBase}
				items={[{ ...emptyItem("diagram"), stem: "Part 4", answer: "piston" }]}
			/>,
		);
		expect(html).toContain('alt="Ảnh biểu đồ đề Reading"');
		expect(html).not.toContain('aria-label="Điền đáp án câu 1"');
	});

	it("listening map renders the image with pins too (skill-qualified)", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					skill: "listening",
					part: "s2",
					type: "map",
					imageUrl: "https://example.com/campus.png",
					optionBank: ["Reception", "Cafe"],
					items: [
						{
							...emptyItem("map"),
							stem: "11",
							answer: "A",
							pin: { x: 40, y: 40 },
						},
					],
				})}
			/>,
		);
		expect(html).toContain('alt="Ảnh đề"');
		expect(html).toMatch(/left:40%/);
	});
});

describe("StudentPreviewPaper — rich text render (rich text plan phase 4)", () => {
	it("legacy plain rows keep newlines via the pre-line branch", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					skill: "writing",
					part: "task2",
					type: "discuss",
					passage: undefined,
					prompt: "Dòng 1\nDòng 2",
				})}
			/>,
		);
		expect(html).toContain("Dòng 1\nDòng 2");
		expect(html).toContain("whitespace-pre-line");
	});

	it("does not render extra-guidance tag regardless of note content", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper {...base({ note: "<p></p>" })} />,
		);
		expect(html).not.toContain("Có hướng dẫn thêm");
		const withNote = renderToStaticMarkup(
			<StudentPreviewPaper {...base({ note: "<p>Chú ý</p>" })} />,
		);
		expect(withNote).not.toContain("Có hướng dẫn thêm");
	});

	it("word count runs on plain text extracted from HTML", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					skill: "writing",
					part: "task2",
					type: "discuss",
					passage: undefined,
					prompt: "<p>one two</p>",
				})}
			/>,
		);
		expect(html).toContain("2 từ");
	});
});

describe("StudentPreviewPaper — per-question type (mixed prompts)", () => {
	it("renders the row widget by the question type, not the prompt type", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					type: "note",
					items: [
						// Câu tablecomp trong đề note: layout "Hàng — Cột" của riêng
						// type câu (trước đây key theo prompt type nên render thô).
						{
							stem: "[table] r1 c2: chế tác / vật liệu",
							answer: "iron",
							opts: null,
							alts: "",
							type: "tablecomp",
						},
						{ ...emptyItem("note"), stem: "plain note row ____" },
					],
				})}
			/>,
		);
		expect(html).toContain("Hàng 1 — Cột 2:");
		expect(html).toContain("chế tác / vật liệu");
	});
});

describe("StudentPreviewPaper — hybrid writing section (#574)", () => {
	it("renders both auto-graded questions and Phần 2 · Writing block", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					skill: "grammar",
					part: "tenses",
					type: "mcq",
					passage: "",
					items: [
						{
							stem: "She ___ coffee.",
							opts: ["drink", "drinks"],
							answer: "B",
							alts: "",
						},
					],
					writing: {
						part: "task2",
						type: "discuss",
						prompt: "<p>Discuss remote education.</p>",
					},
				})}
			/>,
		);
		expect(html).toContain("She ___ coffee.");
		expect(html).toContain("Phần 2 · Writing");
		expect(html).toContain("Discuss remote education.");
	});
});

describe("StudentPreviewPaper — omits difficulty band", () => {
	it("renders part spec without band in header or tag row", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper {...base({ band: "7.0" })} />,
		);
		expect(html).toContain(">Academic · Passage 3 · 20 phút</p>");
		expect(html).not.toContain("Band 7.0");
		expect(html).not.toContain("· Band");
	});
});

describe("StudentPreviewPaper — Speaking Word Bank & Answer key visibility", () => {
	it("renders structured wordBank chips, hides Answer key, and omits extra-note tag when only Answer key was present", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					skill: "speaking",
					part: "part1",
					type: "hometown",
					passage: "",
					intro: "<p>Speak for 45 seconds.</p>",
					prompt: "<p>Where are you from?</p>",
					wordBank: ["come from + city/country", "born and raised in …"],
					note: "<p>Answer key: I was born in Da Nang.</p>",
				})}
			/>,
		);
		expect(html).toContain('data-testid="speaking-word-bank"');
		expect(html).toContain("2 cụm");
		expect(html).not.toContain("Answer key:");
		expect(html).not.toContain("Có hướng dẫn thêm");
	});

	it("keeps visible student guidance after filtering Teacher's note without rendering extra-note tag", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					skill: "speaking",
					part: "part1",
					type: "hometown",
					passage: "",
					prompt: "<p>Where are you from?</p>",
					wordBank: ["lively neighborhood"],
					note: "<p>Nói rõ ràng từng câu.</p><p>Teacher's note: Grade fluency.</p>",
				})}
			/>,
		);
		expect(html).toContain("Nói rõ ràng từng câu.");
		expect(html).not.toContain("Có hướng dẫn thêm");
		expect(html).not.toContain("Teacher's note:");
	});
});

describe("StudentPreviewPaper — omits metadata tag row below questions", () => {
	it("omits bottom metadata tags on Speaking Part 1 preview while preserving Word Bank and questions", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					skill: "speaking",
					part: "part1",
					type: "hometown",
					title: "Lesson 1 Homework 5.1 – Record your answers",
					source: "Communication English Level 1 – Lesson 1, Homework 5.1",
					passage: "",
					intro: "<p>Record yourself answering the 6 questions below.</p>",
					prompt: "<p>1. Can you introduce yourself a little bit?</p>",
					wordBank: [
						"tell you a little bit about myself",
						"suit my personality",
					],
					note: "<p>Gửi file ghi âm cho giáo viên.</p>",
					status: "ready",
				})}
			/>,
		);
		expect(html).toContain("Lesson 1 Homework 5.1 – Record your answers");
		expect(html).toContain("Part 1 · 4–5 phút");
		expect(html).toContain("Can you introduce yourself a little bit?");
		expect(html).toContain('data-testid="speaking-word-bank"');
		expect(html).not.toContain(">Speaking<");
		expect(html).not.toContain("Part 1 · Phỏng vấn");
		expect(html).not.toContain("Hometown");
		expect(html).not.toContain(
			"Communication English Level 1 – Lesson 1, Homework 5.1",
		);
		expect(html).not.toContain("Sẵn sàng giao");
		expect(html).not.toContain("Bản nháp");
		expect(html).not.toContain("Có hướng dẫn thêm");
	});

	it("omits bottom metadata tags on auto-graded and hybrid prompts while preserving content", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					skill: "grammar",
					part: "tenses",
					type: "",
					title: "Hybrid Grammar Test",
					source: "Cambridge 12",
					passage: "",
					intro: "<p>Choose the best answer.</p>",
					note: "<p>Chú ý thì quá khứ.</p>",
					status: "draft",
					items: [
						{
							stem: "She ___ coffee.",
							opts: ["drink", "drinks"],
							answer: "B",
							alts: "",
						},
					],
					writing: {
						part: "task2",
						type: "discuss",
						prompt: "<p>Discuss remote education.</p>",
					},
				})}
			/>,
		);
		expect(html).toContain("Hybrid Grammar Test");
		expect(html).toContain("Phần 2 · Writing");
		expect(html).not.toContain(">Grammar<");
		expect(html).not.toContain(">Ngữ pháp<");
		expect(html).not.toContain("Chấm tự động");
		expect(html).not.toContain("+ Writing");
		expect(html).not.toContain("Cambridge 12");
		expect(html).not.toContain("Bản nháp");
		expect(html).not.toContain("Có hướng dẫn thêm");
		expect(html).not.toContain("Chưa chọn dạng");
	});

	it("preserves Writing word count without rendering bottom metadata tags", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					skill: "writing",
					part: "task2",
					type: "discuss",
					source: "Cambridge 15",
					passage: undefined,
					prompt: "<p>one two</p>",
					note: "<p>Write clearly.</p>",
					status: "ready",
				})}
			/>,
		);
		expect(html).toContain("2 từ");
		expect(html).not.toContain("Cambridge 15");
		expect(html).not.toContain("Sẵn sàng giao");
		expect(html).not.toContain("Có hướng dẫn thêm");
	});
});

describe("StudentPreviewPaper — Inline Word Bank chips for Vocabulary & Writing", () => {
	it("renders Vocabulary Gap-fill Word Bank chips instead of squished Chunks line", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					skill: "vocabulary",
					part: "v1",
					type: "gap",
					title: "Lesson 1 · Housing Vocabulary",
					passage: "",
					intro: [
						"1.1 Complete each sentence with a suitable chunk from the Word Bank. Change the verb form if necessary.",
						"Chunks: live in a large house / an apartment · share the rent and other expenses · be really close to my office · available facilities and services · be an ideal place to focus on my work · expand the dining area · a common space for family members to gather · be aesthetically pleasing · get in touch with the natural world · get a chance to do something",
					].join("\n"),
					items: [
						{
							...emptyItem("gap"),
							stem: "1. My flatmate and I ____ every month — we pay half each.",
						},
					],
				})}
			/>,
		);

		expect(html).toContain('data-testid="word-bank-card"');
		expect(html).toContain("10 cụm");
		expect(html).toContain("live in a large house / an apartment");
		expect(html).toContain("get a chance to do something");
		expect(html).toContain(
			"1.1 Complete each sentence with a suitable chunk from the Word Bank.",
		);
		expect(html).not.toContain("Chunks: live in a large house");
	});
});

describe("StudentPreviewPaper — classify board", () => {
	it("renders ClassifyPreviewBoard with deterministic shuffle, no raw tab, and no answer leak", () => {
		const html = renderToStaticMarkup(
			<StudentPreviewPaper
				{...base({
					promptId: "prompt-classify-1",
					skill: "listening",
					part: "s1",
					type: "classify",
					title: "4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/",
					passage: undefined,
					intro: "<p>Listen to Track 1.1.</p>",
					optionBank: ["/eɪ/\tplace", "/ɒ/\thot", "/ɪ/\tquick", "/ʌ/\tup"],
					items: [
						{ ...emptyItem("classify"), stem: "built", answer: "C" },
						{ ...emptyItem("classify"), stem: "hundreds", answer: "D" },
						{ ...emptyItem("classify"), stem: "long", answer: "B" },
						{ ...emptyItem("classify"), stem: "say", answer: "A" },
					],
				})}
			/>,
		);
		expect(html).toContain('data-testid="classify-board"');
		expect(html).toContain('data-testid="classify-word-bank"');
		expect(html).toContain('data-testid="classify-col-header-A"');
		expect(html).toContain("/eɪ/");
		expect(html).toContain("place");
		expect(html).toContain("built");
		expect(html).not.toContain("\t");
		expect(html).not.toContain("Ngân hàng lựa chọn");
	});
});
