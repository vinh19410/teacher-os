import { describe, expect, it } from "vitest";
import { guardIntroMarkers, splitQuizIntro } from "./quiz-intro-sections";

const sectionsUnder = (html: string) =>
	splitQuizIntro(
		`<p>Questions 1–2</p>${guardIntroMarkers(html)}<p>Questions 3–4</p><p>Next</p>`,
		4,
	)?.sections ?? [];

describe("guardIntroMarkers", () => {
	it("leaves an instruction without markers untouched", () => {
		const html = "<p>Choose <strong>ONE</strong> letter.</p>";
		expect(guardIntroMarkers(html)).toBe(html);
	});

	it("drops a block that only holds the old question range", () => {
		const guarded = guardIntroMarkers(
			"<p>Questions 14–15</p><p>Choose a heading.</p>",
		);
		expect(guarded).not.toContain("14");
		expect(guarded).toContain("Choose a heading.");
	});

	it("keeps a sentence that starts like a marker without opening a group", () => {
		const sections = sectionsUnder(
			"<p>Questions 1 and 2 ask about the same paragraph.</p>",
		);
		expect(sections.map(({ start, end }) => [start, end])).toEqual([
			[1, 2],
			[3, 4],
		]);
		expect(JSON.stringify(sections[0])).toContain(
			"ask about the same paragraph.",
		);
	});
});
