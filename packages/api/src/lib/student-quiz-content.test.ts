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

describe("buildStudentQuizContent — video và mốc của bài shadowing", () => {
	const sentence = {
		stem: "Look at this city!",
		opts: null,
		answer: "PASS",
		alts: "",
		type: "shadowing",
		startMs: 100,
		endMs: 900,
	};

	it("sends the video and marks for a shadowing lesson", () => {
		const content = buildStudentQuizContent(
			input({
				skill: "listening",
				type: "shadowing",
				youtubeId: "t6-fT0hjTvc",
				questions: [sentence],
			}),
		);
		expect(content.youtubeId).toBe("t6-fT0hjTvc");
		expect(content.questions[0]).toMatchObject({ startMs: 100, endMs: 900 });
	});

	it("omits the video when no sentence has marks", () => {
		const { startMs: _s, endMs: _e, ...plain } = sentence;
		const content = buildStudentQuizContent(
			input({
				skill: "listening",
				type: "shadowing",
				youtubeId: "t6-fT0hjTvc",
				questions: [plain],
			}),
		);
		expect("youtubeId" in content).toBe(false);
		expect("startMs" in (content.questions[0] ?? {})).toBe(false);
	});

	it("keeps the old payload shape for every other lesson type", () => {
		const content = buildStudentQuizContent(
			input({
				skill: "listening",
				type: "note",
				youtubeId: "t6-fT0hjTvc",
				questions: [{ ...sentence, type: "note" }],
			}),
		);
		expect("youtubeId" in content).toBe(false);
		expect("startMs" in (content.questions[0] ?? {})).toBe(false);
		expect("endMs" in (content.questions[0] ?? {})).toBe(false);
	});
});
