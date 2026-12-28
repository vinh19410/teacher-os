// @vitest-environment jsdom
import type { QuizPart } from "@teacher-os/api/lib/quiz-parts";
import { describe, expect, it } from "vitest";
import {
	type QuizPaperInlineDetail,
	resolveQuizPaperInline,
} from "./quiz-paper-inline";

const baseDetail = (
	overrides: Partial<QuizPaperInlineDetail> = {},
): QuizPaperInlineDetail => ({
	skill: "reading",
	type: "note",
	intro: "",
	imageUrl: "",
	...overrides,
});

const makePart = (overrides: Partial<QuizPart> = {}): QuizPart => ({
	id: "part-1",
	label: "Questions 1–2",
	qStart: 1,
	typeId: "note",
	source: "group",
	instructionHtml: "",
	questions: [
		{
			q: 0,
			number: 1,
			stem: "First ____",
			opts: null,
			type: "note",
			pin: null,
		},
		{
			q: 1,
			number: 2,
			stem: "Second ____",
			opts: null,
			type: "note",
			pin: null,
		},
	],
	...overrides,
});

describe("resolveQuizPaperInline", () => {
	it("binds all questions with <strong>(N)</strong> and [N] markers", () => {
		const strongRes = resolveQuizPaperInline(baseDetail(), [
			makePart({
				instructionHtml:
					"<p>Item <strong>(1)</strong> and item <strong>(2)</strong>.</p>",
			}),
		]);
		expect(
			strongRes.parsedInlineByPartId.get("part-1")?.boundQuestionQs.size,
		).toBe(2);
		expect(strongRes.introConsumedByInline).toBe(false);

		const bracketRes = resolveQuizPaperInline(baseDetail(), [
			makePart({
				instructionHtml: "Item [1] and item [2].",
			}),
		]);
		expect(
			bracketRes.parsedInlineByPartId.get("part-1")?.boundQuestionQs.size,
		).toBe(2);
	});

	it("reports partial binding when only some questions have markers", () => {
		const part = makePart({
			label: "Questions 1–3",
			questions: [
				{
					q: 0,
					number: 1,
					stem: "Q1 ____",
					opts: null,
					type: "note",
					pin: null,
				},
				{
					q: 1,
					number: 2,
					stem: "Q2 ____",
					opts: null,
					type: "note",
					pin: null,
				},
				{
					q: 2,
					number: 3,
					stem: "Q3 ____",
					opts: null,
					type: "note",
					pin: null,
				},
			],
			instructionHtml:
				"<p>Only <strong>(1)</strong> and <strong>(2)</strong>.</p>",
		});
		const res = resolveQuizPaperInline(baseDetail(), [part]);
		const bound = res.parsedInlineByPartId.get("part-1")?.boundQuestionQs;
		expect(bound?.size).toBe(2);
		expect([...(bound ?? [])]).toEqual([0, 1]);
	});

	it("returns empty binding when instruction has no markers (only ____ in stems)", () => {
		const res = resolveQuizPaperInline(baseDetail(), [
			makePart({ instructionHtml: "<p>Complete the notes below.</p>" }),
		]);
		expect(res.parsedInlineByPartId.size).toBe(0);
	});

	it("falls back to detail.intro when single group has empty instruction", () => {
		const res = resolveQuizPaperInline(
			baseDetail({
				intro: "<p>Fill <strong>(1)</strong> and <strong>(2)</strong>.</p>",
			}),
			[makePart({ instructionHtml: "<p><br></p>" })],
		);
		expect(res.parsedInlineByPartId.get("part-1")?.boundQuestionQs.size).toBe(
			2,
		);
		expect(res.introConsumedByInline).toBe(true);
	});

	it("strips inline word bank before parsing markers", () => {
		const res = resolveQuizPaperInline(baseDetail(), [
			makePart({
				instructionHtml:
					"<p>Word bank: alpha · beta · gamma</p><p>Fill <strong>(1)</strong> and <strong>(2)</strong>.</p>",
			}),
		]);
		expect(res.parsedInlineByPartId.get("part-1")?.boundQuestionQs.size).toBe(
			2,
		);
	});

	it("excludes pinned questions when usePinOverlay is active (https or study-pack image), keeps eligible when image invalid or unpinned", () => {
		const pinnedPart = makePart({
			typeId: "diagram",
			instructionHtml:
				"<p>Label <strong>(1)</strong> and <strong>(2)</strong>.</p>",
			questions: [
				{
					q: 0,
					number: 1,
					stem: "Pin 1 ____",
					opts: null,
					type: "diagram",
					pin: { x: 10, y: 20 },
				},
				{
					q: 1,
					number: 2,
					stem: "Pin 2 ____",
					opts: null,
					type: "diagram",
					pin: { x: 30, y: 40 },
				},
			],
		});

		const activeHttps = resolveQuizPaperInline(
			baseDetail({
				type: "diagram",
				imageUrl: "https://cdn.example.com/d.png",
			}),
			[pinnedPart],
		);
		expect(activeHttps.parsedInlineByPartId.size).toBe(0);

		const activeStudyPack = resolveQuizPaperInline(
			baseDetail({
				type: "diagram",
				imageUrl:
					"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp",
			}),
			[pinnedPart],
		);
		expect(activeStudyPack.parsedInlineByPartId.size).toBe(0);

		const invalidImg = resolveQuizPaperInline(
			baseDetail({ type: "diagram", imageUrl: "javascript:alert(1)" }),
			[pinnedPart],
		);
		expect(
			invalidImg.parsedInlineByPartId.get("part-1")?.boundQuestionQs.size,
		).toBe(2);
	});

	it("matches DOMPurify unwrap parity for <strong><span>(1)</span></strong> and comments", () => {
		const res = resolveQuizPaperInline(baseDetail(), [
			makePart({
				instructionHtml:
					"<p>A <strong><span>(1)</span></strong> and B <strong>(2)<!-- c --></strong>.</p>",
			}),
		]);
		expect(res.parsedInlineByPartId.get("part-1")?.boundQuestionQs.size).toBe(
			2,
		);
	});

	it("respects qOffset > 0: matches global numbers (14..16), rejects lower (1..3)", () => {
		const offsetPart = makePart({
			label: "Questions 14–16",
			qStart: 14,
			questions: [
				{
					q: 13,
					number: 14,
					stem: "Q14 ____",
					opts: null,
					type: "note",
					pin: null,
				},
				{
					q: 14,
					number: 15,
					stem: "Q15 ____",
					opts: null,
					type: "note",
					pin: null,
				},
				{
					q: 15,
					number: 16,
					stem: "Q16 ____",
					opts: null,
					type: "note",
					pin: null,
				},
			],
			instructionHtml:
				"<p><strong>(14)</strong>, <strong>(15)</strong>, <strong>(16)</strong></p>",
		});
		const matched = resolveQuizPaperInline(baseDetail(), [offsetPart]);
		expect(
			matched.parsedInlineByPartId.get("part-1")?.boundQuestionQs.size,
		).toBe(3);

		const mismatched = resolveQuizPaperInline(baseDetail(), [
			{
				...offsetPart,
				instructionHtml:
					"<p><strong>(1)</strong>, <strong>(2)</strong>, <strong>(3)</strong></p>",
			},
		]);
		expect(mismatched.parsedInlineByPartId.size).toBe(0);
	});

	it("excludes non-inline types (tfng, mcq, classify) and questions with opts", () => {
		const tfngRes = resolveQuizPaperInline(baseDetail({ type: "tfng" }), [
			makePart({
				typeId: "tfng",
				instructionHtml: "<p><strong>(1)</strong> and <strong>(2)</strong></p>",
				questions: [
					{ q: 0, number: 1, stem: "S1", opts: null, type: "tfng", pin: null },
					{ q: 1, number: 2, stem: "S2", opts: null, type: "tfng", pin: null },
				],
			}),
		]);
		expect(tfngRes.parsedInlineByPartId.size).toBe(0);

		const optsRes = resolveQuizPaperInline(baseDetail(), [
			makePart({
				instructionHtml: "<p><strong>(1)</strong> and <strong>(2)</strong></p>",
				questions: [
					{
						q: 0,
						number: 1,
						stem: "S1",
						opts: ["A", "B"],
						type: "note",
						pin: null,
					},
					{
						q: 1,
						number: 2,
						stem: "S2",
						opts: ["A", "B"],
						type: "note",
						pin: null,
					},
				],
			}),
		]);
		expect(optsRes.parsedInlineByPartId.size).toBe(0);
	});

	it("returns empty map for non-auto skills (writing, speaking)", () => {
		const writingRes = resolveQuizPaperInline(
			baseDetail({ skill: "writing", type: "task2" }),
			[
				makePart({
					instructionHtml:
						"<p><strong>(1)</strong> and <strong>(2)</strong></p>",
				}),
			],
		);
		expect(writingRes.parsedInlineByPartId.size).toBe(0);
		expect(writingRes.introConsumedByInline).toBe(false);
	});
});
