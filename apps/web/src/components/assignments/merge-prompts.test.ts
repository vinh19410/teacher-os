// @vitest-environment jsdom
import {
	type AssignmentPromptCreate,
	type AssignmentQuestion,
	assignmentPromptCreateSchema,
} from "@teacher-os/api/contracts";
import { buildQuizParts } from "@teacher-os/api/lib/quiz-parts";
import { htmlToPlainText } from "@teacher-os/api/rich-text";
import { resolveQuizPaperInline } from "@teacher-os/ui/lib/quiz-paper-inline";
import { describe, expect, it, vi } from "vitest";
import type { AssignmentPrompt } from "@/lib/mock-data";

const requirements = vi.hoisted(() => ({ blockMerged: false }));
vi.mock("./new-assignment-helpers", async (importOriginal) => {
	const original =
		await importOriginal<typeof import("./new-assignment-helpers")>();
	return {
		...original,
		missingRequirementsForPrompt: (
			...args: Parameters<typeof original.missingRequirementsForPrompt>
		) =>
			requirements.blockMerged && args[0].id.startsWith("merge-preview-")
				? [{ label: "Câu 3 thiếu đáp án" }]
				: original.missingRequirementsForPrompt(...args),
	};
});

import {
	buildMergedPromptPayload,
	defaultPassageId,
	findMergeCandidates,
	passageWordDiff,
	suggestMergedTitle,
} from "./merge-prompts";

const PASSAGE =
	"<p>Hire Me!</p><p>A The first paragraph explains how employers read a hundred letters in one morning.</p><p>B The second paragraph describes the interview and the questions that candidates fear most.</p><p>C The third paragraph looks at what happens after the offer has been signed by both sides.</p>";
const HEADINGS_BANK = [
	"Reading the letters",
	"Facing the panel",
	"After the offer",
	"A new career",
	"Learning to wait",
	"Asking for more",
	"Saying no",
];

function questions(
	count: number,
	build: (index: number) => Partial<AssignmentQuestion>,
): AssignmentQuestion[] {
	return Array.from({ length: count }, (_, index) => ({
		stem: `Statement ${index + 1}`,
		opts: null,
		answer: "",
		alts: "",
		...build(index),
	}));
}

function makePrompt(overrides: Partial<AssignmentPrompt>): AssignmentPrompt {
	return {
		id: "ap",
		skill: "reading",
		part: "p1",
		type: "tfng",
		task: "p1",
		genre: "tfng",
		title: "Đề",
		band: "6.5",
		level: "",
		source: "Tự soạn",
		prompt: "",
		passage: PASSAGE,
		intro: "",
		imageUrl: "",
		questions: [],
		optionBank: [],
		note: "",
		status: "ready",
		writing: null,
		createdAt: "2027-01-01T00:00:00.000Z",
		...overrides,
	};
}

const headings = (overrides: Partial<AssignmentPrompt> = {}) =>
	makePrompt({
		id: "ap-headings",
		part: "p2",
		type: "headings",
		title:
			"IELTS Bridge Final Test · Reading S2 – Hire Me! (Matching Headings)",
		intro:
			"<p>Questions 14–18</p><p>Choose the correct heading for each paragraph, i–vii.</p>",
		questions: questions(5, (index) => ({
			stem: `Paragraph ${"ABCDE"[index]}`,
			answer: ["i", "ii", "iii", "iv", "v"][index] ?? "",
		})),
		optionBank: HEADINGS_BANK,
		...overrides,
	});
const tfng = (overrides: Partial<AssignmentPrompt> = {}) =>
	makePrompt({
		id: "ap-tfng",
		title:
			"IELTS Bridge Final Test · Reading S2 – Hire Me! (True/False/Not Given)",
		intro: "<p>Do the following statements agree with the passage?</p>",
		questions: questions(5, (index) => ({
			stem: `Claim ${index + 1}`,
			answer: index % 2 ? "FALSE" : "TRUE",
			explanation: `<p>Vì sao ${index + 1}</p>`,
		})),
		...overrides,
	});

function merge(
	prompts: AssignmentPrompt[],
	options: { title?: string; passageFrom?: string } = {},
) {
	return buildMergedPromptPayload({ prompts, title: "Bài gộp", ...options });
}
function merged(...args: Parameters<typeof merge>) {
	const result = merge(...args);
	if (!result.ok) throw new Error(result.error);
	return result;
}
function studentParts(payload: AssignmentPromptCreate) {
	return buildQuizParts(
		payload.questions.map(({ opts, type, ...question }) => ({
			...question,
			opts: opts ?? null,
			type: type ?? undefined,
		})),
		payload.type,
		payload.intro,
	);
}
function partsOf(prompts: AssignmentPrompt[]) {
	const { payload } = merged(prompts);
	return studentParts(payload).map((part) => ({
		label: part.label,
		typeId: part.typeId,
		text: htmlToPlainText(part.instructionHtml ?? "").trim(),
	}));
}
function errorOf(...args: Parameters<typeof merge>): string {
	const result = merge(...args);
	if (result.ok) throw new Error("expected the merge to be refused");
	return result.error;
}

describe("buildMergedPromptPayload — headings with true/false/not given", () => {
	it("creates one draft that holds both groups and can be made ready", () => {
		const { payload, groups, notices } = merged([headings(), tfng()]);
		expect(payload.status).toBe("draft");
		expect(payload.part).toBe("reading_other");
		expect(payload.type).toBe("headings");
		expect(payload.passage).toBe(PASSAGE);
		expect(payload.optionBank).toEqual(HEADINGS_BANK);
		expect(payload.questions.map((question) => question.type)).toEqual([
			...Array(5).fill("headings"),
			...Array(5).fill("tfng"),
		]);
		expect(payload.questions.map((question) => question.answer)).toEqual([
			"i",
			"ii",
			"iii",
			"iv",
			"v",
			"TRUE",
			"FALSE",
			"TRUE",
			"FALSE",
			"TRUE",
		]);
		expect(payload.questions[5]?.explanation).toBe("<p>Vì sao 1</p>");
		expect(
			assignmentPromptCreateSchema.safeParse({ ...payload, status: "ready" })
				.success,
		).toBe(true);
		expect(
			groups.map(({ promptId, start, end }) => [promptId, start, end]),
		).toEqual([
			["ap-headings", 1, 5],
			["ap-tfng", 6, 10],
		]);
		expect(notices).toEqual([]);
	});

	it("gives each group its own range, type and instruction", () => {
		expect(partsOf([headings(), tfng()])).toEqual([
			{
				label: "Questions 1–5",
				typeId: "headings",
				text: "Choose the correct heading for each paragraph, i–vii.",
			},
			{
				label: "Questions 6–10",
				typeId: "tfng",
				text: "Do the following statements agree with the passage?",
			},
		]);
	});

	it("follows the chosen order", () => {
		expect(partsOf([tfng(), headings()]).map((part) => part.typeId)).toEqual([
			"tfng",
			"headings",
		]);
	});

	it("warns when the list of headings cannot stay inside its group", () => {
		const { notices } = merged([
			headings({ intro: "<p>Choose the correct heading, i–viii.</p>" }),
			tfng(),
		]);
		expect(notices.join(" ")).toContain("đầu phần câu hỏi");
	});

	it("keeps the list of headings in its group next to a summary without instruction", () => {
		const summary = makePrompt({
			id: "ap-summary",
			part: "p2",
			type: "summary",
			questions: questions(2, () => ({ stem: "Made of ____", answer: "wood" })),
		});
		expect(merged([headings(), summary]).notices).toEqual([]);
	});
});

describe("buildMergedPromptPayload — part and question types", () => {
	const sentences = (overrides: Partial<AssignmentPrompt> = {}) =>
		makePrompt({
			id: "ap-sent",
			type: "sent",
			questions: questions(3, () => ({ stem: "It is ____", answer: "blue" })),
			...overrides,
		});

	it("keeps the part when it accepts every type, and avoids a gap-fill main type", () => {
		const { payload } = merged([sentences(), tfng()]);
		expect(payload.part).toBe("p1");
		expect(payload.type).toBe("tfng");
	});

	it("reads true/false answers stored in a gap-fill exercise as such", () => {
		const { payload } = merged([
			sentences({
				questions: questions(2, () => ({ answer: "NOT GIVEN" })),
			}),
			headings(),
		]);
		expect(payload.questions.slice(0, 2).map((item) => item.type)).toEqual([
			"tfng",
			"tfng",
		]);
	});

	it("keeps the groups of an exercise that already mixes types", () => {
		const mixed = (intro: string) =>
			makePrompt({
				id: "ap-mixed",
				intro,
				questions: [
					...questions(2, () => ({ answer: "TRUE", type: "tfng" })),
					...questions(2, () => ({
						stem: "It is ____",
						answer: "blue",
						type: "sent",
					})),
				],
			});
		const expected = [
			["Questions 1–5", "headings"],
			["Questions 6–7", "tfng"],
			["Questions 8–9", "sent"],
		];
		for (const intro of [
			"",
			"<p>Answer all the questions.</p>",
			"<p>Questions 1–2</p><p>Write TRUE, FALSE or NOT GIVEN.</p>",
			"Questions 1-2\nWrite TRUE, FALSE or NOT GIVEN.\nQuestions 3-4\nOne word only.",
		]) {
			expect(
				partsOf([headings(), mixed(intro)]).map((part) => [
					part.label,
					part.typeId,
				]),
				intro,
			).toEqual(expected);
		}
	});

	it("does not let answer sets of two exercises join", () => {
		const withSet = (id: string) =>
			tfng({
				id,
				questions: questions(2, (index) => ({
					stem: `${id} ${index}`,
					answer: "TRUE",
					answerSet: "set-1",
				})),
			});
		const sets = merged([withSet("a"), withSet("b")]).payload.questions.map(
			(question) => question.answerSet,
		);
		expect(sets[0]).toBe(sets[1]);
		expect(sets[2]).toBe(sets[3]);
		expect(sets[0]).not.toBe(sets[2]);
	});
});

describe("buildMergedPromptPayload — instructions", () => {
	it("turns plain text into paragraphs and keeps every word", () => {
		const parts = partsOf([
			headings(),
			tfng({ intro: "Agree with the passage?\nWrite a < b & c." }),
		]);
		expect(parts[1]?.text.replace(/\s+/g, " ")).toBe(
			"Agree with the passage? Write a < b & c.",
		);
	});

	it("does not treat stray range lines as groups", () => {
		for (const intro of [
			"<p>Questions 14–40</p><p>Agree?</p>",
			"<p>Questions 1–5 Questions 6–10</p><p>Agree?</p>",
			"<p>Agree?</p><p>Questions 1–5</p><p>Questions 1–5</p>",
		]) {
			const parts = partsOf([headings(), tfng({ intro })]);
			expect(
				parts.map((part) => part.label),
				intro,
			).toEqual(["Questions 1–5", "Questions 6–10"]);
			expect(parts[1]?.text, intro).toContain("Agree?");
		}
	});

	const notes = (intro: string, count: number) =>
		makePrompt({
			id: "ap-notes",
			type: "note",
			intro,
			questions: questions(count, (index) => ({
				stem: `Note ${index + 1}`,
				answer: `word${index + 1}`,
			})),
		});
	/** Số câu (0-based) mà từng chỗ trống trong hướng dẫn đang nhận. */
	function slots(prompts: AssignmentPrompt[]) {
		const { payload } = merged(prompts);
		const parts = studentParts(payload);
		const resolution = resolveQuizPaperInline(
			{
				skill: "reading",
				type: payload.type,
				intro: payload.intro,
				imageUrl: "",
			},
			parts,
		);
		return {
			intro: payload.intro,
			bound: [...resolution.parsedInlineByPartId.values()].flatMap((parsed) => [
				...parsed.boundQuestionQs,
			]),
		};
	}
	const range = (from: number, to: number) =>
		Array.from({ length: to - from + 1 }, (_, index) => from + index);

	it("moves blanks written in the instruction to the new question numbers", () => {
		const blanks = (numbers: number[]) =>
			`<ul>${numbers.map((n) => `<li>Item [${n}] here</li>`).join("")}</ul>`;
		const eight = slots([tfng(), notes(blanks(range(1, 8)), 8)]);
		expect(eight.bound).toEqual(range(5, 12));
		expect(eight.intro).toContain("[13]");
		expect(eight.intro).not.toContain("[1]");

		expect(slots([tfng(), notes(blanks(range(1, 5)), 5)]).bound).toEqual(
			range(5, 9),
		);
		expect(slots([tfng(), notes(blanks(range(14, 18)), 5)]).bound).toEqual(
			range(5, 9),
		);
	});

	it("handles bold numbers and leaves years alone", () => {
		const result = slots([
			tfng(),
			notes(
				"<p>In [1998] it was <strong>(1)</strong> and then <strong>(2)</strong>.</p>",
				2,
			),
		]);
		expect(result.bound).toEqual([5, 6]);
		expect(result.intro).toContain("[1998]");
		expect(result.intro).toContain("<strong>(6)</strong>");
	});

	it("does not let a footnote take over a renumbered blank", () => {
		const result = slots([
			tfng(),
			notes("<p>See [7] below.</p><p>First [1] then [2].</p>", 2),
		]);
		expect(result.bound).toEqual([5, 6]);
		expect(result.intro).toContain("First [6] then [7].");
		expect(result.intro).not.toContain("See [7]");
	});
});

describe("buildMergedPromptPayload — wording students rely on", () => {
	const completion = (
		id: string,
		type: string,
		intro: string,
		answer: string,
	) =>
		makePrompt({
			id,
			part: type === "summary" ? "p2" : "p1",
			type,
			intro,
			questions: questions(2, (index) => ({
				stem: `The ${id} ${index} is ____`,
				answer,
			})),
		});

	it("does not pass the first exercise's word limit to another group", () => {
		const result = buildMergedPromptPayload({
			prompts: [
				completion(
					"a",
					"sent",
					"<p>Write ONE WORD ONLY for each answer.</p><p>Questions 1–2</p>",
					"wood",
				),
				completion("b", "shortans", "", "two big words"),
			],
			title: "Gộp",
		});
		if (!result.ok) throw new Error(result.error);
		const second = result.payload.intro.split("Questions 3–4")[1] ?? "";
		expect(second).toContain("NO MORE THAN THREE WORDS");
		expect(second).not.toContain("ONE WORD ONLY");
	});

	it("keeps a summary's own word limit next to a list of headings", () => {
		const summary = completion(
			"b",
			"summary",
			"<p>Choose NO MORE THAN TWO WORDS from the passage for each answer.</p><p>Questions 1–2</p>",
			"oak wood",
		);
		for (const prompts of [
			[headings(), summary],
			[summary, headings()],
		]) {
			const result = buildMergedPromptPayload({ prompts, title: "Gộp" });
			if (!result.ok) throw new Error(result.error);
			expect(result.payload.intro).not.toContain("ONE WORD ONLY");
			expect(result.payload.intro).toMatch(
				/Complete the summary below\. Choose NO MORE THAN TWO WORDS/,
			);
		}
	});

	it("points out question numbers in the opening of the first exercise", () => {
		const result = buildMergedPromptPayload({
			prompts: [
				makePrompt({
					id: "first",
					intro:
						"<p>Answer questions 1–2, which are based on the passage.</p><p>Questions 1–2</p><p>TRUE or FALSE?</p>",
					questions: questions(2, () => ({ answer: "TRUE" })),
				}),
				headings(),
			],
			title: "Gộp",
		});
		if (!result.ok) throw new Error(result.error);
		expect(result.notices.join()).toContain("còn nhắc “questions 1–2”");
	});

	it("points out question numbers in the text that no longer match", () => {
		const boxes = makePrompt({
			id: "boxes",
			intro: "<p>In boxes 1–2 on your answer sheet, write TRUE or FALSE.</p>",
			questions: questions(2, () => ({ answer: "TRUE" })),
		});
		const noticesOf = (prompts: AssignmentPrompt[]) => {
			const result = buildMergedPromptPayload({ prompts, title: "Gộp" });
			if (!result.ok) throw new Error(result.error);
			return result.notices.join("\n");
		};
		const other = completion("b", "shortans", "", "wood");
		expect(noticesOf([other, boxes])).toContain(
			"nhóm câu 3–4 còn nhắc “boxes 1–2”",
		);
		expect(noticesOf([boxes, other])).not.toContain("boxes");
	});
});

describe("buildMergedPromptPayload — remaining fields", () => {
	it("takes the first filled value, joins different notes and keeps the writing section", () => {
		const writing = {
			part: "task2",
			type: "opinion",
			prompt: "<p>Write an essay.</p>",
		};
		const { payload, notices } = merged([
			headings({ band: "6.0", source: "", note: "<p>Ghi chú 1</p>" }),
			tfng({
				band: "7.0",
				source: "Cambridge",
				level: "B2",
				imageUrl: "https://example.com/a.png",
				note: "Ghi chú 2",
				writing,
			}),
		]);
		expect(payload).toMatchObject({
			band: "6.0",
			source: "Cambridge",
			level: "B2",
			imageUrl: "https://example.com/a.png",
			writing,
		});
		expect(htmlToPlainText(payload.note)).toMatch(/Ghi chú 1\s+Ghi chú 2/);
		expect(notices.join(" ")).toContain("Band 6.0");
	});

	it("uses the requested passage whatever the order", () => {
		const other = PASSAGE.replace("<p>A The", "<p>The");
		const list = [tfng({ passage: other }), headings()];
		expect(defaultPassageId(list)).toBe("ap-headings");
		expect(merged(list).payload.passage).toBe(PASSAGE);
		expect(merged(list, { passageFrom: "ap-tfng" }).payload.passage).toBe(
			other,
		);
	});
});

describe("buildMergedPromptPayload — refusals", () => {
	const features = (overrides: Partial<AssignmentPrompt> = {}) =>
		makePrompt({
			id: "ap-features",
			part: "p3",
			type: "features",
			title: "Người nói",
			questions: questions(2, () => ({ answer: "A" })),
			optionBank: ["Ada", "Brunel", "Curie"],
			...overrides,
		});

	it("names two different option banks", () => {
		expect(errorOf([headings(), features()])).toContain(
			"hai ngân hàng lựa chọn khác nhau",
		);
	});
	it("names a shared bank that is numbered two ways", () => {
		expect(
			errorOf([headings(), features({ optionBank: HEADINGS_BANK })]),
		).toContain("số La Mã");
	});
	it("names a matching exercise without a bank", () => {
		expect(errorOf([features({ optionBank: [] }), tfng()])).toContain(
			"thiếu ngân hàng lựa chọn",
		);
	});
	it("names a shared bank that is too small", () => {
		expect(
			errorOf([
				features(),
				features({
					id: "b",
					questions: questions(2, (index) => ({
						stem: `b ${index}`,
						answer: "B",
					})),
				}),
			]),
		).toContain("4 câu");
	});
	it("names picture labels and column sorting", () => {
		expect(
			errorOf([
				makePrompt({
					type: "diagram",
					questions: questions(1, () => ({ answer: "x" })),
				}),
				headings(),
			]),
		).toContain("ghim");
		expect(
			errorOf([
				makePrompt({
					type: "classify",
					optionBank: ["a", "b"],
					questions: questions(1, () => ({ answer: "A" })),
				}),
				tfng(),
			]),
		).toContain("phân loại");
	});
	it("names the question, writing and instruction limits", () => {
		const many = (id: string) =>
			tfng({
				id,
				questions: questions(21, (index) => ({
					stem: `${id} ${index}`,
					answer: "TRUE",
				})),
			});
		expect(errorOf([many("a"), many("b")])).toContain("40 câu");
		const writing = (prompt: string) => ({
			part: "task2",
			type: "opinion",
			prompt,
		});
		expect(
			errorOf([
				tfng({ writing: writing("<p>Một</p>") }),
				headings({ writing: writing("<p>Hai</p>") }),
			]),
		).toContain("Writing");
		const long = `<p>${"chữ ".repeat(300)}</p>`;
		expect(
			errorOf([tfng({ intro: long }), headings({ intro: long })]),
		).toContain("Hướng dẫn");
		expect(
			errorOf([tfng({ note: long }), headings({ note: `${long}<p>x</p>` })]),
		).toContain("Ghi chú");
	});
	it("refuses a draft whose answers do not fit its type instead of dropping them", () => {
		const broken = makePrompt({
			id: "broken",
			title: "Bài lỗi",
			status: "draft",
			part: "p1",
			type: "summary",
			questions: questions(2, () => ({ answer: "wood" })),
		});
		expect(errorOf([tfng(), broken])).toContain("“Bài lỗi” chưa đủ nội dung");
	});

	it("names an instruction with too much markup", () => {
		const table = `<table><tbody>${"<tr><td><p>a</p></td><td><p>b</p></td></tr>".repeat(60)}</tbody></table>`;
		const result = buildMergedPromptPayload({
			prompts: ["x", "y"].map((id) =>
				makePrompt({
					id,
					intro: table,
					questions: questions(1, () => ({ stem: id, answer: "TRUE" })),
				}),
			),
			title: "Gộp",
		});
		expect(result).toMatchObject({
			ok: false,
			error: expect.stringContaining("quá nhiều định dạng hoặc bảng"),
		});
	});

	it("refuses when ready exercises would merge into an incomplete one", () => {
		requirements.blockMerged = true;
		const result = merge([headings(), tfng()]);
		requirements.blockMerged = false;
		expect(result).toMatchObject({
			ok: false,
			error: "Bài gộp chưa hợp lệ: Câu 3 thiếu đáp án",
		});
	});

	it("refuses when students would get answer boxes they did not have before", () => {
		const result = buildMergedPromptPayload({
			prompts: [
				makePrompt({
					id: "first",
					questions: questions(2, () => ({ answer: "TRUE" })),
				}),
				makePrompt({
					id: "second",
					type: "shortans",
					intro:
						"<p>Read notes [3] and [4] first.</p><p>Questions 1–2</p><p>Write ONE WORD ONLY.</p>",
					questions: questions(2, () => ({ answer: "wood" })),
				}),
			],
			title: "Gộp",
		});
		expect(result).toMatchObject({
			ok: false,
			error: expect.stringContaining("không tách được thành từng nhóm câu"),
		});
	});

	it("needs two reading exercises and a title", () => {
		expect(errorOf([tfng()])).toContain("ít nhất hai");
		expect(errorOf([tfng(), headings()], { title: "  " })).toContain("tên");
	});
});

describe("findMergeCandidates", () => {
	it("finds the same passage across markup and a nearly equal one", () => {
		const long = `<p>${Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ")}</p>`;
		const anchor = tfng({ passage: long });
		const same = headings({
			id: "same",
			passage: long.replace("word50 ", "<strong>word50</strong>&nbsp;"),
		});
		const similar = headings({
			id: "similar",
			passage: long.replace("word60", "changed"),
		});
		const found = findMergeCandidates(anchor, [
			similar,
			anchor,
			same,
			headings({ id: "other" }),
			headings({ id: "listening", skill: "listening", passage: long }),
			headings({ id: "empty", passage: long, questions: [] }),
		]);
		expect(found.map(({ prompt, match }) => [prompt.id, match])).toEqual([
			["same", "same"],
			["similar", "similar"],
		]);
		expect(passageWordDiff(anchor, similar)).toEqual({
			onlyFirst: ["word60"],
			onlySecond: ["changed"],
		});
	});

	it("returns nothing for an exercise without a passage", () => {
		expect(
			findMergeCandidates(tfng({ passage: "" }), [headings({ passage: "" })]),
		).toEqual([]);
	});
});

describe("suggestMergedTitle", () => {
	it("drops the trailing type when the rest is shared", () => {
		expect(suggestMergedTitle([headings(), tfng()])).toBe(
			"IELTS Bridge Final Test · Reading S2 – Hire Me!",
		);
	});
	it("keeps the first title when they differ", () => {
		expect(
			suggestMergedTitle([
				headings({ title: "Bài A (i)" }),
				tfng({ title: "Bài B" }),
			]),
		).toBe("Bài A (i)");
	});
});
