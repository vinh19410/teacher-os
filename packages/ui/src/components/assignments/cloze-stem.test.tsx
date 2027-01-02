import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClozeStemText } from "./cloze-stem";

function inputClassTokens(html: string): string[] {
	const match = html.match(/<input[^>]*class="([^"]*)"/);
	expect(
		match,
		`expected <input> with class attribute in: ${html}`,
	).not.toBeNull();
	return (match?.[1] ?? "").split(/\s+/).filter(Boolean);
}

describe("ClozeStemText — summary and fill_blank table stems", () => {
	it.each(["summary", "fill_blank"])(
		"renders [table] stems as labeled Hàng r — Cột c rows for %s",
		(typeId) => {
			const html = renderToStaticMarkup(
				<ClozeStemText
					stem="[table] r2 c3: 19th Century / Material"
					answer="brick"
					typeId={typeId}
					number={5}
				/>,
			);
			expect(html).toContain("Hàng 2 — Cột 3:");
			expect(html).toContain("19th Century / Material");
			expect(html).toContain("<input");
			expect(html).toContain('aria-label="Điền đáp án câu 5"');
			expect(html).not.toContain("brick");
		},
	);

	it.each(["summary", "fill_blank"])(
		"renders normal ____ cloze stems inline for %s",
		(typeId) => {
			const html = renderToStaticMarkup(
				<ClozeStemText
					stem="The tower was built of ____ in 1890."
					value="stone"
					onChange={() => {}}
					typeId={typeId}
					number={6}
				/>,
			);
			expect(html).toContain("The tower was built of");
			expect(html).toContain("in 1890.");
			expect(html).toContain('value="stone"');
			expect(html).not.toContain("Hàng ");
		},
	);
});

describe("ClozeStemText — input border contrast and verdict isolation (#1450)", () => {
	it("uses border-input (not border-border) in take mode", () => {
		const html = renderToStaticMarkup(
			<ClozeStemText
				stem="Booking reference: ____"
				value=""
				onChange={() => {}}
				number={1}
			/>,
		);
		const tokens = inputClassTokens(html);
		expect(tokens).toContain("border-input");
		expect(tokens).toContain("border-b-2");
		expect(tokens).not.toContain("border-border");
	});

	it("uses border-input (not border-border) in preview mode", () => {
		const html = renderToStaticMarkup(
			<ClozeStemText
				stem="Booking reference: ____"
				answer="KT4471"
				number={1}
			/>,
		);
		const tokens = inputClassTokens(html);
		expect(tokens).toContain("border-input");
		expect(tokens).toContain("border-b-2");
		expect(tokens).not.toContain("border-border");
	});

	it("keeps correct verdict border isolated from border-input/border-border", () => {
		const html = renderToStaticMarkup(
			<ClozeStemText
				stem="Booking reference: ____"
				value="KT4471"
				onChange={() => {}}
				verdict="correct"
				number={1}
			/>,
		);
		const tokens = inputClassTokens(html);
		expect(tokens).toContain("border-b-verdict-correct");
		expect(tokens).toContain("text-verdict-correct");
		expect(tokens).not.toContain("border-input");
		expect(tokens).not.toContain("border-border");
	});

	it("keeps wrong verdict border isolated from border-input/border-border", () => {
		const html = renderToStaticMarkup(
			<ClozeStemText
				stem="Booking reference: ____"
				value="wrong"
				onChange={() => {}}
				verdict="wrong"
				number={1}
			/>,
		);
		const tokens = inputClassTokens(html);
		expect(tokens).toContain("border-b-verdict-wrong");
		expect(tokens).toContain("text-verdict-wrong");
		expect(tokens).toContain("line-through");
		expect(tokens).not.toContain("border-input");
		expect(tokens).not.toContain("border-border");
	});

	it("uses border-b-border (not dead border-b-meta or border-input) for skipped verdict", () => {
		const html = renderToStaticMarkup(
			<ClozeStemText
				stem="Booking reference: ____"
				value=""
				onChange={() => {}}
				verdict="skipped"
				number={1}
			/>,
		);
		const tokens = inputClassTokens(html);
		expect(tokens).toContain("border-b-border");
		expect(tokens).toContain("border-dashed");
		expect(tokens).toContain("text-muted-foreground");
		expect(tokens).not.toContain("border-b-meta");
		expect(tokens).not.toContain("border-input");
	});

	it("keeps empty interactive blanks equal width (6ch) without leaking answer length", () => {
		const shortHtml = renderToStaticMarkup(
			<ClozeStemText
				stem="Short: ____"
				answer="a"
				value=""
				onChange={() => {}}
				number={1}
			/>,
		);
		const longHtml = renderToStaticMarkup(
			<ClozeStemText
				stem="Long: ____"
				answer="internationalization"
				value=""
				onChange={() => {}}
				number={2}
			/>,
		);
		expect(shortHtml).toContain("width:6ch");
		expect(longHtml).toContain("width:6ch");
		expect(shortHtml).not.toContain('"a"');
		expect(longHtml).not.toContain("internationalization");
	});
});
