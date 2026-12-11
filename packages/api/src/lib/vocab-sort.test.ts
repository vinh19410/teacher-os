import { describe, expect, it } from "vitest";
import {
	compareVocabDecks,
	compareVocabDecksByLesson,
	extractLessonNumberFromTitle,
} from "./vocab-sort";

describe("vocab-sort (LMS-FB-5 / #1178)", () => {
	it("extracts natural lesson numbers from English and Vietnamese deck titles", () => {
		expect(extractLessonNumberFromTitle("Lesson 03 — Travel")).toBe(3);
		expect(extractLessonNumberFromTitle("Lesson 18")).toBe(18);
		expect(extractLessonNumberFromTitle("Buổi 08: Food")).toBe(8);
		expect(extractLessonNumberFromTitle("Bài 11 - Environment")).toBe(11);
		expect(extractLessonNumberFromTitle("Unit 2")).toBe(2);
		expect(extractLessonNumberFromTitle("04. Health")).toBe(4);
		expect(extractLessonNumberFromTitle("Environment")).toBeNull();
	});

	it("orders Lesson 18, 08, 11, 03 as 03 -> 08 -> 11 -> 18 regardless of dueCount in default lesson mode", () => {
		const decks = [
			{ deckId: "d18", title: "Lesson 18", lessonNumber: 18, dueCount: 25 },
			{ deckId: "d08", title: "Lesson 08", lessonNumber: 8, dueCount: 0 },
			{ deckId: "d11", title: "Lesson 11", lessonNumber: 11, dueCount: 10 },
			{ deckId: "d03", title: "Lesson 03", lessonNumber: 3, dueCount: 2 },
		];

		expect(
			[...decks]
				.sort((a, b) => compareVocabDecks(a, b, "lesson"))
				.map((d) => d.deckId),
		).toEqual(["d03", "d08", "d11", "d18"]);

		// Mode "due": dueCount DESC -> newCount DESC -> lesson order
		expect(
			[...decks]
				.sort((a, b) => compareVocabDecks(a, b, "due"))
				.map((d) => d.deckId),
		).toEqual(["d18", "d11", "d03", "d08"]);
	});

	it("puts explicit lessonNumber ASC NULLS LAST and falls back to natural numeric title when lessonNumber is null", () => {
		const decks = [
			{ deckId: "n18", title: "Lesson 18", lessonNumber: null },
			{ deckId: "n08", title: "Lesson 08", lessonNumber: null },
			{ deckId: "n11", title: "Lesson 11", lessonNumber: null },
			{ deckId: "n03", title: "Lesson 03", lessonNumber: null },
			{ deckId: "exp2", title: "Topic B", lessonNumber: 2 },
			{ deckId: "exp1", title: "Topic Z", lessonNumber: 1 },
			{ deckId: "alpha", title: "Academic Words", lessonNumber: null },
		];

		expect(
			[...decks].sort(compareVocabDecksByLesson).map((d) => d.deckId),
		).toEqual(["exp1", "exp2", "n03", "n08", "n11", "n18", "alpha"]);
	});
});
