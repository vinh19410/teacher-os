import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PinOverlay } from "./pin-overlay";

function allInputClassTokens(html: string): string[][] {
	const matches = [...html.matchAll(/<input[^>]*class="([^"]*)"/g)];
	return matches.map((m) => (m[1] ?? "").split(/\s+/).filter(Boolean));
}

const SAMPLE_ITEMS = [
	{ q: 0, number: 11, pin: { x: 25, y: 40 } },
	{ q: 1, number: 12, pin: { x: 75, y: 60 } },
];

describe("PinOverlay — input border contrast and verdict isolation (#1450)", () => {
	it("uses border-input (not border-border) in interactive take mode", () => {
		const html = renderToStaticMarkup(
			<PinOverlay
				imageUrl="https://example.com/map.svg"
				items={SAMPLE_ITEMS}
				qStart={11}
				answers={{}}
				onAnswer={() => {}}
			/>,
		);
		const inputs = allInputClassTokens(html);
		expect(inputs).toHaveLength(2);
		for (const tokens of inputs) {
			expect(tokens).toContain("border-input");
			expect(tokens).toContain("border");
			expect(tokens).toContain("border-b-2");
			expect(tokens).toContain("w-16");
			expect(tokens).not.toContain("border-border");
		}
		expect(html).not.toMatch(/\breadonly\b/i);
	});

	it("uses border-input (not border-border) in readOnly preview mode", () => {
		const html = renderToStaticMarkup(
			<PinOverlay
				imageUrl="https://example.com/map.svg"
				items={SAMPLE_ITEMS}
				qStart={11}
			/>,
		);
		const inputs = allInputClassTokens(html);
		expect(inputs).toHaveLength(2);
		for (const tokens of inputs) {
			expect(tokens).toContain("border-input");
			expect(tokens).toContain("border");
			expect(tokens).toContain("border-b-2");
			expect(tokens).toContain("w-16");
			expect(tokens).not.toContain("border-border");
		}
		expect(html).toContain("readOnly");
	});

	it("applies exact verdict classes without border-input in review mode", () => {
		const html = renderToStaticMarkup(
			<PinOverlay
				imageUrl="https://example.com/map.svg"
				items={[
					{ q: 0, number: 11, pin: { x: 20, y: 30 } },
					{ q: 1, number: 12, pin: { x: 50, y: 50 } },
					{ q: 2, number: 13, pin: { x: 80, y: 70 } },
				]}
				qStart={11}
				answers={{ 0: "A", 1: "B", 2: "" }}
				onAnswer={() => {}}
				verdicts={{ 0: "correct", 1: "wrong", 2: "skipped" }}
			/>,
		);
		const inputs = allInputClassTokens(html);
		expect(inputs).toHaveLength(3);

		expect(inputs[0]).toContain("border-verdict-correct");
		expect(inputs[0]).toContain("text-verdict-correct");
		expect(inputs[0]).not.toContain("border-input");
		expect(inputs[0]).not.toContain("border-border");

		expect(inputs[1]).toContain("border-verdict-wrong");
		expect(inputs[1]).toContain("text-verdict-wrong");
		expect(inputs[1]).toContain("line-through");
		expect(inputs[1]).not.toContain("border-input");
		expect(inputs[1]).not.toContain("border-border");

		expect(inputs[2]).toContain("border-dashed");
		expect(inputs[2]).toContain("border-border");
		expect(inputs[2]).toContain("text-muted-foreground");
		expect(inputs[2]).not.toContain("border-input");
	});
});
