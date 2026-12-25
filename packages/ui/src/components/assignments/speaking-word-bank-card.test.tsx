import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SpeakingWordBankCard, WordBankCard } from "./speaking-word-bank-card";

describe("SpeakingWordBankCard", () => {
	it("returns empty markup when chunks array is empty", () => {
		const html = renderToStaticMarkup(<SpeakingWordBankCard chunks={[]} />);
		expect(html).toBe("");
	});

	it("renders full-strength amber highlight tokens, main/placeholder contrast classes, and decorative count badge", () => {
		const html = renderToStaticMarkup(
			<SpeakingWordBankCard
				chunks={[
					"share the same + noun with sb",
					"meet someone special",
					"be known for …",
				]}
				subtitle="Word Bank"
			/>,
		);

		expect(html).toContain('data-testid="speaking-word-bank"');
		expect(html).toContain("Chunks gợi ý");
		expect(html).toContain("Word Bank");
		expect(html).toContain('aria-hidden="true"');
		expect(html).toContain("3 cụm");
		expect(html).toContain("bg-warn-soft");
		expect(html).toContain("bg-reading-highlight");
		expect(html).toContain("border-reading-highlight-border");
		expect(html).toContain("dark:text-foreground/80");
		expect(html).toContain("font-semibold text-foreground");
		expect(html).toContain("font-normal");
		expect(html).toContain("italic");
		// Chips are passive display items without interactive role/checkbox
		expect(html).not.toContain('role="button"');
		expect(html).not.toContain('type="checkbox"');
		// Natural words stay bold main while placeholders are italicized
		expect(html).toContain(">meet someone special</span>");
		expect(html).toContain(">+ noun</span>");
		expect(html).toContain(">sb</span>");
		expect(html).toContain(">…</span>");
	});
});

describe("WordBankCard", () => {
	it("uses word-bank-card defaults, picks từ vs cụm automatically, and dedupes matching title/subtitle", () => {
		const singleWordsHtml = renderToStaticMarkup(
			<WordBankCard chunks={["flatmate", "laundry", "suburb"]} />,
		);
		expect(singleWordsHtml).toContain('data-testid="word-bank-card"');
		expect(singleWordsHtml).toContain("Ngân hàng từ");
		expect(singleWordsHtml).toContain("Word Bank");
		expect(singleWordsHtml).toContain("3 từ");

		const phrasesHtml = renderToStaticMarkup(
			<WordBankCard
				chunks={[
					"live in a large house / an apartment",
					"share the rent and other expenses",
				]}
			/>,
		);
		expect(phrasesHtml).toContain("2 cụm");

		const dedupedHtml = renderToStaticMarkup(
			<WordBankCard
				chunks={["urban", "rural"]}
				title="Word Bank"
				subtitle="word bank"
			/>,
		);
		expect(dedupedHtml.match(/Word Bank/gi)).toHaveLength(1);
	});
});
