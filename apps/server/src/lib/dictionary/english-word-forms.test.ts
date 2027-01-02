import { normalizeDictionaryWord } from "@teacher-os/api/contracts";
import { describe, expect, test } from "vitest";
import {
	baseWordCandidates,
	likelyPartOfSpeech,
	writtenBaseMeaning,
	writtenMeaning,
} from "./english-word-forms";

describe("baseWordCandidates", () => {
	test.each([
		["name's", ["name"]],
		["problems", ["problem"]],
		["cares", ["care"]],
		["rides", ["ride"]],
		["oranges", ["orange"]],
		["boxes", ["boxe", "box"]],
		["classes", ["classe", "class"]],
		["catches", ["catche", "catch"]],
		["goes", ["goe", "go"]],
		["stories", ["story", "storie"]],
		["movies", ["movy", "movie"]],
	])("%s -> %j", (word, candidates) => {
		expect(baseWordCandidates(word)).toEqual(candidates);
	});

	test.each(["his", "was", "class", "worked", "s"])(
		"leaves %s whole",
		(word) => {
			expect(baseWordCandidates(word)).toEqual([]);
		},
	);
});

describe("likelyPartOfSpeech", () => {
	test("treats -s as a plural, except on everyday verbs", () => {
		expect(likelyPartOfSpeech("roads", "road")).toBe("noun");
		expect(likelyPartOfSpeech("says", "say")).toBe("verb");
		expect(likelyPartOfSpeech("run's", "run")).toBe("noun");
	});
});

describe("writtenMeaning", () => {
	test("covers words a learner can actually send", () => {
		for (const word of ["i'm", "you're", "can't", "new", "co-worker"]) {
			expect(normalizeDictionaryWord(word)).toBe(word);
			expect(writtenMeaning(word)).toBeTruthy();
		}
	});

	test("does not explain a plural with the past tense of a verb", () => {
		expect(writtenMeaning("spoke")).toBeTruthy();
		expect(writtenBaseMeaning("spoke")).toBeNull();
		expect(writtenMeaning("spokes")).toContain("nan hoa");
		expect(writtenBaseMeaning("problem")).toBe(writtenMeaning("problem"));
	});

	test("does not mistake object members for words", () => {
		expect(writtenMeaning("constructor")).toBeNull();
	});
});
