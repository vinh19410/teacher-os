import { describe, expect, it } from "vitest";
import { formatVocabExample } from "./vocab-example";

describe("formatVocabExample", () => {
	it("returns null for null, undefined, or whitespace-only inputs", () => {
		expect(formatVocabExample(undefined)).toBeNull();
		expect(formatVocabExample(null)).toBeNull();
		expect(formatVocabExample("")).toBeNull();
		expect(formatVocabExample("   \t\n  ")).toBeNull();
	});

	it("strips leading Paraphrase: prefix and trailing IELTS skill tags while preserving real parentheses", () => {
		expect(formatVocabExample("Paraphrase: see / hear a fire (Reading)")).toBe(
			"see / hear a fire",
		);
		expect(
			formatVocabExample(
				"Paraphrase: it's hard to get together (Basic Listening)",
			),
		).toBe("it's hard to get together");
		expect(
			formatVocabExample("Paraphrase: Helen Tungate (a scientist) (Listening)"),
		).toBe("Helen Tungate (a scientist)");
		expect(
			formatVocabExample("Paraphrase: encouraged (strongly) (Reading)"),
		).toBe("encouraged (strongly)");
		expect(
			formatVocabExample(
				"Paraphrase: a community room for meetings (also possible to study there) (Listening)",
			),
		).toBe("a community room for meetings (also possible to study there)");
		expect(
			formatVocabExample("Paraphrase: demanding / high-pressure (Writing)"),
		).toBe("demanding / high-pressure");
		expect(formatVocabExample("Paraphrase: speak fluently (Speaking)")).toBe(
			"speak fluently",
		);
	});

	it("handles case variations, extra whitespace around colon/parentheses, and missing skill tag", () => {
		expect(
			formatVocabExample("  paraphrase :  see / hear a fire ( reading )  "),
		).toBe("see / hear a fire");
		expect(
			formatVocabExample("Paraphrase:   keep moving  ( Basic  Listening ) "),
		).toBe("keep moving");
		expect(formatVocabExample("Paraphrase: keep moving")).toBe("keep moving");
	});

	it("returns null when stripping Paraphrase prefix and skill tag leaves nothing", () => {
		expect(formatVocabExample("Paraphrase: (Reading)")).toBeNull();
		expect(formatVocabExample("Paraphrase:   ")).toBeNull();
	});

	it("preserves normal example sentences untouched even if they mention paraphrase or end with (Reading)", () => {
		expect(
			formatVocabExample("I get along with my new classmates very well."),
		).toBe("I get along with my new classmates very well.");
		expect(
			formatVocabExample(
				"He gave us a quick paraphrase of what had been said.",
			),
		).toBe("He gave us a quick paraphrase of what had been said.");
		expect(formatVocabExample("Paraphrase this sentence: detect a fire")).toBe(
			"Paraphrase this sentence: detect a fire",
		);
		expect(formatVocabExample("She is practicing English (Reading)")).toBe(
			"She is practicing English (Reading)",
		);
	});
});
