import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
	Link: (props: { to: string; children?: React.ReactNode }) => (
		<a href={props.to}>{props.children}</a>
	),
	useNavigate: () => vi.fn(),
}));

import type { AssignmentPrompt } from "@/lib/mock-data";
import { PromptPreviewAside } from "./prompt-preview-aside";
import { PromptStudentPaper } from "./prompt-student-paper";

function prompt(overrides: Partial<AssignmentPrompt> = {}): AssignmentPrompt {
	return {
		id: "ap1",
		skill: "reading",
		part: "p3",
		type: "features",
		task: "p3",
		genre: "features",
		title: "QC-271 Features",
		band: "7.0",
		source: "",
		prompt: "",
		intro: "Questions 27–30 · Match each feature with the correct person.",
		passage: "The canal builders changed the landscape forever.",
		note: "",
		status: "ready",
		createdAt: "2026-09-25T00:00:00.000Z",
		...overrides,
	};
}

describe("PromptPreviewAside — option bank (phase-02 FR6/FR7)", () => {
	it("renders the snapshot bank as a labeled list (read path round-trip)", () => {
		const html = renderToStaticMarkup(
			<PromptPreviewAside
				prompt={prompt({
					optionBank: ["Isambard Kingdom Brunel", "Charles Darwin"],
					questions: [
						{ stem: "27 The first boat", opts: null, answer: "A", alts: "" },
					],
				})}
			/>,
		);
		expect(html).toContain("Ngân hàng lựa chọn");
		expect(html).toContain("Isambard Kingdom Brunel");
		expect(html).toContain("Charles Darwin");
		expect(html).not.toContain("Thiếu ngân hàng lựa chọn");
	});

	it("a bankless (legacy) bankable prompt falls back to the intro AND warns", () => {
		const html = renderToStaticMarkup(<PromptPreviewAside prompt={prompt()} />);
		expect(html).toContain("Match each feature");
		expect(html).toContain("Thiếu ngân hàng lựa chọn");
	});

	it("non-bankable types show neither the bank nor the warning", () => {
		const html = renderToStaticMarkup(
			<PromptPreviewAside
				prompt={prompt({
					part: "p1",
					type: "tfng",
					task: "p1",
					genre: "tfng",
					questions: [{ stem: "Q1", opts: null, answer: "TRUE", alts: "" }],
				})}
			/>,
		);
		expect(html).not.toContain("Ngân hàng lựa chọn");
		expect(html).not.toContain("Thiếu ngân hàng lựa chọn");
	});
});

describe("PromptPreviewAside — cloze marker rendering (phase-03 FR5)", () => {
	it("renders a markered completion stem as before-text + input + after-text without leaking the key", () => {
		const html = renderToStaticMarkup(
			<PromptPreviewAside
				prompt={prompt({
					part: "p2",
					type: "summary",
					task: "p2",
					genre: "summary",
					questions: [
						{
							stem: "Tunnels ____ the water through the rock.",
							opts: null,
							answer: "channel",
							alts: "",
						},
					],
				})}
			/>,
		);
		expect(html).toContain("Tunnels");
		expect(html).toContain("the water through the rock.");
		expect(html).toContain("<input");
		expect(html).not.toContain("channel");
	});

	it("renders tablecomp stems as labeled Hàng — Cột rows from the snapshot read path", () => {
		const html = renderToStaticMarkup(
			<PromptPreviewAside
				prompt={prompt({
					part: "p2",
					type: "tablecomp",
					task: "p2",
					genre: "tablecomp",
					questions: [
						{
							stem: "[table] r2 c1: Victorian inventions / Year",
							opts: null,
							answer: "1843",
							alts: "",
						},
					],
				})}
			/>,
		);
		expect(html).toContain("Hàng 2 — Cột 1:");
		expect(html).toContain("Victorian inventions / Year");
		expect(html).toContain("<input");
		expect(html).not.toContain("1843");
	});

	it("renders legacy markerless stems verbatim without a blank input", () => {
		const html = renderToStaticMarkup(
			<PromptPreviewAside
				prompt={prompt({
					part: "p2",
					type: "summary",
					task: "p2",
					genre: "summary",
					questions: [
						{ stem: "An old summary stem?", opts: null, answer: "x", alts: "" },
					],
				})}
			/>,
		);
		expect(html).toContain("An old summary stem?");
		expect(html).not.toContain("<input");
	});
});

describe("PromptPreviewAside — rich text render (rich text plan phase 4)", () => {
	it("legacy plain prompt keeps pre-wrap whitespace", () => {
		const html = renderToStaticMarkup(
			<PromptPreviewAside
				prompt={prompt({
					skill: "writing",
					part: "task2",
					type: "discuss",
					task: "task2",
					genre: "discuss",
					passage: undefined,
					prompt: "Dòng 1\nDòng 2",
				})}
			/>,
		);
		expect(html).toContain("Dòng 1\nDòng 2");
		expect(html).toContain("whitespace-pre-wrap");
	});

	it("tag-only note hides the extra-guidance tag", () => {
		const html = renderToStaticMarkup(
			<PromptPreviewAside prompt={prompt({ note: "<p><br></p>" })} />,
		);
		expect(html).not.toContain("Có hướng dẫn thêm");
	});

	it("empty prompt renders nothing in the prompt block (no fallback text here)", () => {
		const html = renderToStaticMarkup(
			<PromptPreviewAside
				prompt={prompt({
					skill: "writing",
					part: "task2",
					type: "discuss",
					task: "task2",
					genre: "discuss",
					passage: undefined,
					prompt: "<p></p>",
				})}
			/>,
		);
		expect(html).not.toContain("<p></p>");
	});
});

describe("PromptPreviewAside — Xem trước CTA (#282)", () => {
	it("renders the full-page preview button for the selected prompt", () => {
		const html = renderToStaticMarkup(<PromptPreviewAside prompt={prompt()} />);
		expect(html).toContain("Xem trước</button>");
	});

	it("omits difficulty band from spec line and tag row while preserving level", () => {
		const html = renderToStaticMarkup(
			<PromptPreviewAside
				prompt={prompt({ band: "7.0", level: "IELTS Academic" })}
			/>,
		);
		expect(html).toContain(
			">Academic · Passage 3 · 20 phút · IELTS Academic</p>",
		);
		expect(html).not.toContain("Band 7.0");
		expect(html).not.toContain("· Band");
	});

	it("PromptStudentPaper omits difficulty band and secret answers (#847)", () => {
		const html = renderToStaticMarkup(
			<PromptStudentPaper
				prompt={prompt({
					band: "7.0",
					level: "IELTS Academic",
					questions: [
						{ stem: "Q1", opts: null, answer: "SECRET_TRUE", alts: "" },
					],
				})}
			/>,
		);
		expect(html).toContain("Academic · Passage 3 · 20 phút · IELTS Academic");
		expect(html).not.toContain("Band 7.0");
		expect(html).not.toContain("SECRET_TRUE");
	});

	it("PromptStudentPaper avoids duplicate <img> when PinOverlay renders for pinned diagram", () => {
		const html = renderToStaticMarkup(
			<PromptStudentPaper
				prompt={prompt({
					skill: "reading",
					part: "p1",
					type: "diagram",
					imageUrl: "https://example.com/diagram.png",
					questions: [
						{
							stem: "Label 1",
							opts: null,
							answer: "turbine",
							alts: "",
							pin: { x: 40, y: 55 },
						},
					],
				})}
			/>,
		);
		const imgMatches = html.match(/<img\b/g) ?? [];
		expect(imgMatches).toHaveLength(1);
		expect(html).not.toContain("turbine");
	});

	it("PromptStudentPaper renders grammar/vocabulary passage and empty writing draft placeholder", () => {
		const grammarHtml = renderToStaticMarkup(
			<PromptStudentPaper
				prompt={prompt({
					skill: "grammar",
					part: "g1",
					type: "mcq",
					passage: "<p>Grammar context passage</p>",
					questions: [
						{
							stem: "Q1 stem",
							opts: ["A", "B"],
							answer: "A",
							alts: "",
						},
					],
				})}
			/>,
		);
		expect(grammarHtml).toContain("Grammar context passage");

		const draftHtml = renderToStaticMarkup(
			<PromptStudentPaper
				prompt={prompt({
					skill: "writing",
					part: "task2",
					type: "discuss",
					prompt: "",
					status: "draft",
				})}
				showDraftNote
			/>,
		);
		expect(draftHtml).toContain("Nội dung đề bài sẽ hiện ở đây.");
		expect(draftHtml).toContain("Bản nháp chỉ bạn nhìn thấy");
	});
});

describe("PromptStudentPaper — mixed-type option bank", () => {
	it("renders OptionBankList with letter labels when a child question is bankable", () => {
		const html = renderToStaticMarkup(
			<PromptStudentPaper
				prompt={prompt({
					part: "p3",
					type: "ynng",
					task: "p3",
					genre: "ynng",
					optionBank: ["Isambard Kingdom Brunel", "Charles Darwin"],
					questions: [
						{
							stem: "27 The first boat",
							opts: null,
							answer: "SECRET_A",
							alts: "",
							type: "features",
						},
					],
				})}
			/>,
		);
		expect(html).toContain("Ngân hàng lựa chọn");
		expect(html).toContain("Isambard Kingdom Brunel");
		expect(html).toContain("Charles Darwin");
		expect(html).toMatch(/A\s*<\/span>/);
		expect(html).toMatch(/B\s*<\/span>/);
		expect(html).not.toContain("Thiếu ngân hàng lựa chọn");
		expect(html).not.toContain("SECRET_A");
	});

	it("renders OptionBankList with roman labels when child question is headings", () => {
		const html = renderToStaticMarkup(
			<PromptStudentPaper
				prompt={prompt({
					part: "p2",
					type: "summary",
					task: "p2",
					genre: "summary",
					optionBank: ["Heading one", "Heading two"],
					questions: [
						{
							stem: "14 Paragraph A",
							opts: null,
							answer: "SECRET_i",
							alts: "",
							type: "headings",
						},
					],
				})}
			/>,
		);
		expect(html).toContain("Ngân hàng lựa chọn");
		expect(html).toContain("Heading one");
		expect(html).toContain("Heading two");
		expect(html).toMatch(/i\s*<\/span>/);
		expect(html).toMatch(/ii\s*<\/span>/);
		expect(html).not.toContain("SECRET_i");
	});

	it("keeps intro fallback and warns when a mixed bankable prompt has an empty optionBank", () => {
		const html = renderToStaticMarkup(
			<PromptStudentPaper
				prompt={prompt({
					part: "p3",
					type: "ynng",
					task: "p3",
					genre: "ynng",
					optionBank: [],
					questions: [
						{
							stem: "27 The first boat",
							opts: null,
							answer: "A",
							alts: "",
							type: "features",
						},
					],
				})}
			/>,
		);
		expect(html).toContain("Match each feature");
		expect(html).toContain("Thiếu ngân hàng lựa chọn");
	});

	it("guards option bank by skill and non-bankable mixed child types", () => {
		const grammarHtml = renderToStaticMarkup(
			<PromptStudentPaper
				prompt={prompt({
					skill: "grammar",
					part: "g1",
					type: "mcq",
					task: "g1",
					genre: "mcq",
					optionBank: ["Should not render"],
					questions: [
						{
							stem: "Choose the correct form",
							opts: ["A", "B"],
							answer: "A",
							alts: "",
							type: "headings",
						},
					],
				})}
			/>,
		);
		expect(grammarHtml).not.toContain("Ngân hàng lựa chọn");
		expect(grammarHtml).not.toContain("Thiếu ngân hàng lựa chọn");
		expect(grammarHtml).not.toContain("Should not render");

		const readingTableHtml = renderToStaticMarkup(
			<PromptStudentPaper
				prompt={prompt({
					skill: "reading",
					part: "p2",
					type: "summary",
					task: "p2",
					genre: "summary",
					optionBank: [],
					questions: [
						{
							stem: "[table] r1 c1: Invention",
							opts: null,
							answer: "steam",
							alts: "",
							type: "tablecomp",
						},
					],
				})}
			/>,
		);
		expect(readingTableHtml).not.toContain("Ngân hàng lựa chọn");
		expect(readingTableHtml).not.toContain("Thiếu ngân hàng lựa chọn");
	});

	it("PromptStudentPaper renders Speaking wordBank chips cleanly and filters teacher Answer key lines", () => {
		const html = renderToStaticMarkup(
			<PromptStudentPaper
				prompt={prompt({
					skill: "speaking",
					part: "part1",
					type: "hometown",
					task: "part1",
					genre: "hometown",
					passage: "",
					intro:
						"<p>Trả lời ngắn gọn 2–3 câu.</p><p>Đáp án: Mention your district.</p>",
					prompt: "<p>Where do you live?</p>",
					wordBank: ["located in the heart of …", "within walking distance"],
					note: "<p>Giữ nhịp nói ổn định.</p><p>Answer key: Model script.</p>",
				})}
			/>,
		);

		expect(html).toContain('data-testid="speaking-word-bank"');
		expect(html).toContain("2 cụm");
		expect(html).toContain("located in the heart of ");
		expect(html).toContain("Trả lời ngắn gọn 2–3 câu.");
		expect(html).toContain("Giữ nhịp nói ổn định.");
		expect(html).not.toContain("Đáp án:");
		expect(html).not.toContain("Answer key:");
	});

	it("PromptStudentPaper renders bundled reading illustration once without diagram duplication", () => {
		const html = renderToStaticMarkup(
			<PromptStudentPaper
				prompt={prompt({
					skill: "reading",
					part: "p1",
					type: "tfng",
					task: "p1",
					genre: "tfng",
					passage: "<p>The Walt Disney Company on Yas Island.</p>",
					imageUrl:
						"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp",
				})}
			/>,
		);
		const imgMatches = html.match(/<img\b/g) ?? [];
		expect(imgMatches).toHaveLength(1);
		expect(html).toContain("Hình minh hoạ bài đọc");
		expect(html).toContain("The Walt Disney Company on Yas Island.");
	});

	it("PromptPreviewAside omits bottom metadata tags while preserving header, level, student paper, and CTAs", () => {
		const html = renderToStaticMarkup(
			<PromptPreviewAside
				prompt={prompt({
					skill: "reading",
					part: "p3",
					type: "",
					task: "p3",
					genre: "",
					band: "7.0",
					level: "IELTS Academic",
					source: "Cambridge 12",
					note: "<p>Đọc kỹ đoạn 2.</p>",
					writing: {
						part: "task2",
						type: "discuss",
						prompt: "<p>Write a paragraph.</p>",
					},
				})}
			/>,
		);
		expect(html).toContain("Xem trước phía học viên");
		expect(html).toContain("QC-271 Features");
		expect(html).toContain(
			">Academic · Passage 3 · 20 phút · IELTS Academic</p>",
		);
		expect(html).toContain("Xem trước</button>");
		expect(html).toContain("Chỉnh sửa</button>");
		expect(html).not.toContain(">Reading<");
		expect(html).not.toContain(">Passage 3<");
		expect(html).not.toContain("Chưa chọn dạng");
		expect(html).not.toContain("Cambridge 12");
		expect(html).not.toContain("Chấm tự động");
		expect(html).not.toContain("+ Writing");
		expect(html).not.toContain("Có hướng dẫn thêm");
	});

	it("PromptStudentPaper renders compact ClassifyPreviewBoard without raw tabs or OptionBankList", () => {
		const html = renderToStaticMarkup(
			<PromptStudentPaper
				prompt={prompt({
					id: "prompt-classify-aside",
					skill: "vocabulary",
					part: "v1",
					type: "classify",
					task: "v1",
					genre: "classify",
					passage: "",
					intro: "<p>Classify each word.</p>",
					optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
					questions: [
						{
							stem: "say",
							opts: null,
							answer: "A",
							alts: "",
							type: "classify",
						},
						{
							stem: "rock",
							opts: null,
							answer: "B",
							alts: "",
							type: "classify",
						},
					],
				})}
			/>,
		);

		expect(html).toContain('data-testid="classify-board"');
		expect(html).toContain("place");
		expect(html).toContain("say");
		expect(html).toContain("rock");
		expect(html).not.toContain("\t");
		expect(html).not.toContain("Ngân hàng lựa chọn");
	});
});
