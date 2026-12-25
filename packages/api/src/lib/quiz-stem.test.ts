import { describe, expect, test } from "vitest";
import { quizStemText } from "./quiz-stem";

describe("quizStemText", () => {
	test("keeps blanks and collapses whitespace", () => {
		expect(quizStemText("  Paragraph B\n ____ ")).toBe("Paragraph B ____");
	});

	test("table stems read as row and column labels", () => {
		expect(quizStemText("[table] r1 c2: Museum / Opening time")).toBe(
			"Hàng 1 — Cột 2: Museum / Opening time",
		);
		expect(quizStemText("[table] r3 c1:  / ")).toBe("Hàng 3 — Cột 1");
	});

	test("angle brackets are question text, not markup", () => {
		expect(quizStemText("If x < 5 and y > 3, then ____")).toBe(
			"If x < 5 and y > 3, then ____",
		);
	});

	test("blank stems give an empty string", () => {
		expect(quizStemText(" \n ")).toBe("");
	});
});
