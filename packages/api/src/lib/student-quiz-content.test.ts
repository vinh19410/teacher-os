import { describe, expect, it } from "vitest";
import {
	buildStudentQuizContent,
	type StudentQuizContentInput,
} from "./student-quiz-content";

function input(
	partial: Partial<StudentQuizContentInput> = {},
): StudentQuizContentInput {
	return {
		skill: "reading",
		part: "p1",
		type: "note",
		band: "6.5",
		level: "",
		intro: "",
		prompt: "",
		passage: "Passage.",
		cueTopic: "",
		cuePoints: "",
		audioName: "",
		hasAudio: false,
		imageUrl: "",
		optionBank: [],
		wordBank: [],
		note: "",
		questions: [],
		groups: [],
		writing: null,
		...partial,
	};
}

describe("buildStudentQuizContent", () => {
	it("drops answers, alternatives, explanations and the teacher note", () => {
		const content = buildStudentQuizContent(
			input({
				note: "SECRET_NOTE",
				questions: [
					{
						stem: "The tower is made of ____.",
						opts: null,
						answer: "SECRET_ANSWER",
						alts: "SECRET_ALT",
						type: "note",
						pin: { x: 10, y: 20 },
						answerSet: "set-1",
						translation: "Bản dịch",
						explanation: "SECRET_EXPLANATION",
					},
				],
			}),
		);
		expect(JSON.stringify(content)).not.toContain("SECRET");
		expect(content.questions).toEqual([
			{
				stem: "The tower is made of ____.",
				opts: null,
				type: "note",
				pin: { x: 10, y: 20 },
				answerSet: "set-1",
				translation: "Bản dịch",
			},
		]);
	});

	it("infers TRUE/FALSE questions inside a completion prompt without exposing the key", () => {
		const content = buildStudentQuizContent(
			input({
				questions: [
					{ stem: "The roof was wood.", opts: null, answer: "FALSE", alts: "" },
					{ stem: "It is made of ____.", opts: null, answer: "iron", alts: "" },
				],
			}),
		);
		expect(content.questions.map((question) => question.type)).toEqual([
			"tfng",
			"note",
		]);
		expect(JSON.stringify(content)).not.toContain("FALSE");
	});

	it("hides the band for class types that do not use it", () => {
		expect(buildStudentQuizContent(input()).band).toBe("6.5");
		expect(
			buildStudentQuizContent(input({ classType: "communication" })).band,
		).toBe("");
	});

	it("gives speaking its guidance and word bank without answer key lines", () => {
		const content = buildStudentQuizContent(
			input({
				skill: "speaking",
				part: "part2",
				type: "place",
				note: "Speak slowly.\nAnswer key: SECRET_MODEL",
				wordBank: ["architectural landmark"],
			}),
		);
		expect(content.note).toContain("Speak slowly.");
		expect(JSON.stringify(content)).not.toContain("SECRET_MODEL");
		expect(content.wordBank).toEqual(["architectural landmark"]);
		expect(
			buildStudentQuizContent(input({ wordBank: ["x"] })),
		).not.toHaveProperty("wordBank");
	});

	it("omits audio, groups and writing when the prompt has none", () => {
		const content = buildStudentQuizContent(input());
		for (const key of ["hasAudio", "groups", "writing", "level", "note"]) {
			expect(content).not.toHaveProperty(key);
		}
		const writing = { part: "task2", type: "discuss", prompt: "Essay." };
		expect(buildStudentQuizContent(input({ writing })).writing).toEqual(
			writing,
		);
	});
});
