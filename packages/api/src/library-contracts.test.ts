import { describe, expect, test } from "vitest";
import { LIBRARY_ANSWER_CHOICES, LIBRARY_OPTION_BANK_MAX } from "./contracts";
import type {
	LibraryPartInput,
	LibraryQuestionGroup,
	LibraryTestListPageResponse,
} from "./library-contracts";
import {
	countClozeMarkers,
	DEFAULT_LIBRARY_TEST_PAGE_SIZE,
	isLibraryBankableType,
	isLibraryTestPageSize,
	LIBRARY_AUDIO_MAX_BYTES,
	LIBRARY_AUDIO_MIME,
	LIBRARY_CLOZE_TYPES,
	LIBRARY_ERROR_CODES,
	LIBRARY_LISTENING_TYPES,
	LIBRARY_OPTION_BANK_TYPES,
	LIBRARY_READING_TYPES,
	LIBRARY_SKILLS,
	LIBRARY_TEST_MAX_PAGE,
	LIBRARY_TEST_PAGE_SIZES,
	libraryOptionBankKindFor,
	libraryPartDtoSchema,
	libraryPartUpsertSchema,
	libraryQuestionGroupSchema,
	librarySkillTypes,
	libraryTestCreateSchema,
	libraryTestFacetsResponseSchema,
	libraryTestListCountsSchema,
	libraryTestListPageResponseSchema,
	libraryTestUpdateSchema,
	parseLibraryTestPageParam,
	parseLibraryTestPageSizeParam,
	validatePartForReady,
	validateTestReady,
} from "./library-contracts";

function readingPart(
	overrides: Partial<LibraryPartInput> = {},
): LibraryPartInput {
	return {
		part: "p1",
		type: "tfng",
		title: "Passage 1",
		band: "7.0",
		source: "",
		intro: "",
		passage: "<p>Once upon a time</p>",
		transcript: "",
		imageUrl: "",
		questions: [{ stem: "The story is old", answer: "TRUE", alts: "" }],
		optionBank: [],
		note: "",
		audioName: "",
		groups: [],
		...overrides,
	};
}

function listeningPart(
	overrides: Partial<LibraryPartInput> = {},
): LibraryPartInput {
	return readingPart({
		part: "s1",
		type: "form",
		passage: "",
		audioName: "section1.mp3",
		...overrides,
	});
}

describe("validatePartForReady", () => {
	test("reading đạt khi có passage + ít nhất 1 câu có stem", () => {
		expect(validatePartForReady("reading", readingPart())).toEqual([]);
	});

	test("reading thiếu passage bị từ chối", () => {
		const issues = validatePartForReady(
			"reading",
			readingPart({ passage: "" }),
		);
		expect(issues.some((issue) => issue.path === "passage")).toBe(true);
	});

	test("reading không có câu nào (hoặc stem rỗng) bị từ chối", () => {
		for (const questions of [[], [{ stem: "  ", answer: "TRUE", alts: "" }]]) {
			const issues = validatePartForReady(
				"reading",
				readingPart({ questions }),
			);
			expect(issues.some((issue) => issue.path === "questions")).toBe(true);
		}
	});

	test("listening thiếu audio bị từ chối, reading không cần audio", () => {
		expect(
			validatePartForReady("listening", listeningPart({ audioName: "" })).some(
				(issue) => issue.path === "audio",
			),
		).toBe(true);
		expect(validatePartForReady("listening", listeningPart())).toEqual([]);
	});

	test("listening cũng cần ≥ 1 câu có stem", () => {
		const issues = validatePartForReady(
			"listening",
			listeningPart({ questions: [] }),
		);
		expect(issues.some((issue) => issue.path === "questions")).toBe(true);
	});

	test("image-based: reading diagram và listening map/diagram chỉ cần imageUrl (pin tuỳ chọn)", () => {
		const diagramWithPins = readingPart({
			type: "diagram",
			imageUrl: "https://cdn.example.com/d.png",
			questions: [
				{ stem: "q", answer: "TRUE", alts: "", pin: { x: 10, y: 20 } },
			],
		});
		expect(validatePartForReady("reading", diagramWithPins)).toEqual([]);

		const diagramWithoutPins = readingPart({
			type: "diagram",
			imageUrl: "https://cdn.example.com/d.png",
			questions: [
				{ stem: "q1", answer: "engine", alts: "" },
				{ stem: "q2", answer: "valve", alts: "" },
			],
		});
		expect(validatePartForReady("reading", diagramWithoutPins)).toEqual([]);

		const noImage = validatePartForReady(
			"reading",
			readingPart({ type: "diagram", imageUrl: "" }),
		);
		expect(noImage.some((issue) => issue.path === "imageUrl")).toBe(true);

		// listening map & diagram: bắt buộc imageUrl, pin tuỳ chọn.
		const mapNoImage = validatePartForReady(
			"listening",
			listeningPart({ type: "map", audioName: "s2.mp3" }),
		);
		expect(mapNoImage.some((issue) => issue.path === "imageUrl")).toBe(true);

		const mapWithoutPins = validatePartForReady(
			"listening",
			listeningPart({
				type: "map",
				audioName: "s2.mp3",
				imageUrl: "https://cdn.example.com/map.png",
				optionBank: ["A", "B", "C", "D", "E", "F", "G", "H", "I"],
				questions: [
					{ stem: "Registration area", answer: "G", alts: "" },
					{ stem: "Judging area", answer: "I", alts: "" },
				],
			}),
		);
		expect(mapWithoutPins).toEqual([]);

		const listeningDiagramNoImage = validatePartForReady(
			"listening",
			listeningPart({
				part: "s4",
				type: "diagram",
				audioName: "s4.mp3",
				questions: [{ stem: "lid made of ____", answer: "glass", alts: "" }],
			}),
		);
		expect(
			listeningDiagramNoImage.some((issue) => issue.path === "imageUrl"),
		).toBe(true);

		const listeningDiagramOk = validatePartForReady(
			"listening",
			listeningPart({
				part: "s4",
				type: "diagram",
				audioName: "s4.mp3",
				imageUrl: "https://cdn.example.com/diagram.png",
				questions: [{ stem: "lid made of ____", answer: "glass", alts: "" }],
			}),
		);
		expect(listeningDiagramOk).toEqual([]);

		const readingDiagramBundledPath = validatePartForReady(
			"reading",
			readingPart({
				type: "diagram",
				imageUrl:
					"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp",
				questions: [{ stem: "q", answer: "TRUE", alts: "" }],
			}),
		);
		expect(
			readingDiagramBundledPath.some((issue) => issue.path === "imageUrl"),
		).toBe(true);
	});

	test("type không thuộc catalog của part bị từ chối", () => {
		const issues = validatePartForReady(
			"reading",
			readingPart({ type: "task1" }),
		);
		expect(issues.some((issue) => issue.path === "type")).toBe(true);
		expect(
			validatePartForReady("reading", readingPart({ part: "s1" })).some(
				(issue) => issue.path === "part",
			),
		).toBe(true);
	});

	test("optionBank chỉ áp cho dạng bankable; bankable cần bank đủ phủ câu", () => {
		// tfng không bankable mà có bank → từ chối.
		expect(
			validatePartForReady(
				"reading",
				readingPart({ optionBank: ["A", "B"] }),
			).some((issue) => issue.path === "optionBank"),
		).toBe(true);

		// headings bankable (p2) mà không có bank → từ chối.
		expect(
			validatePartForReady(
				"reading",
				readingPart({
					part: "p2",
					type: "headings",
					questions: [{ stem: "q", answer: "i", alts: "" }],
				}),
			).some((issue) => issue.path === "optionBank"),
		).toBe(true);

		// headings có bank nhưng câu trả lời nhãn ngoài bank → từ chối.
		expect(
			validatePartForReady(
				"reading",
				readingPart({
					part: "p2",
					type: "headings",
					questions: [{ stem: "q", answer: "ix", alts: "" }],
					optionBank: ["i", "ii"],
				}),
			).some((issue) => issue.path === "questions.0.answer"),
		).toBe(true);

		// headings đủ bank + nhãn hợp lệ → đạt.
		expect(
			validatePartForReady(
				"reading",
				readingPart({
					part: "p2",
					type: "headings",
					questions: [{ stem: "q", answer: "i", alts: "" }],
					optionBank: ["i", "ii"],
				}),
			),
		).toEqual([]);
	});
});

describe("validateTestReady", () => {
	test("reading cần tối thiểu 1 part hợp lệ và từng part hiện có đạt", () => {
		expect(validateTestReady("reading", [])).toEqual([
			{ path: "parts", message: "at least one part is required" },
		]);

		expect(validateTestReady("reading", [readingPart()])).toEqual([]);
		expect(validateTestReady("reading", [readingPart({ part: "p2" })])).toEqual(
			[],
		);

		const broken = validateTestReady("reading", [
			readingPart(),
			readingPart({ part: "p2", passage: "" }),
		]);
		expect(broken).toEqual([
			{ path: "parts.p2.passage", message: "passage required" },
		]);

		const orderedIssues = validateTestReady("reading", [
			readingPart({ part: "s1" }),
			readingPart({ part: "p3", passage: "" }),
			readingPart({ part: "p1", passage: "" }),
		]);
		expect(orderedIssues.map((issue) => issue.path)).toEqual([
			"parts.p1.passage",
			"parts.p3.passage",
			"parts.s1.part",
		]);

		const duplicates = validateTestReady("reading", [
			readingPart(),
			readingPart({ part: "p1" }),
		]);
		expect(duplicates).toEqual([
			{ path: "parts.p1", message: "duplicate part p1" },
		]);

		expect(
			validateTestReady("reading", [
				readingPart(),
				readingPart({
					part: "p2",
					type: "headings",
					questions: [{ stem: "q", answer: "i", alts: "" }],
					optionBank: ["i", "ii"],
				}),
				readingPart({
					part: "p3",
					type: "ynng",
					questions: [{ stem: "q", answer: "YES", alts: "" }],
				}),
			]),
		).toEqual([]);
	});

	test("listening cần tối thiểu 1 part hợp lệ có audio + câu", () => {
		expect(validateTestReady("listening", [])).toEqual([
			{ path: "parts", message: "at least one part is required" },
		]);

		expect(validateTestReady("listening", [listeningPart()])).toEqual([]);

		const noAudio = validateTestReady("listening", [
			listeningPart({ audioName: "" }),
		]);
		expect(noAudio.some((issue) => issue.path === "parts.s1.audio")).toBe(true);

		expect(
			validateTestReady("listening", [
				listeningPart(),
				listeningPart({ part: "s2" }),
				listeningPart({ part: "s3" }),
				listeningPart({ part: "s4" }),
			]),
		).toEqual([]);
	});
});

describe("schemas", () => {
	test("libraryTestCreateSchema nhận reading/listening, từ chối skill khác", () => {
		expect(LIBRARY_SKILLS).toEqual(["reading", "listening"]);
		expect(
			libraryTestCreateSchema.safeParse({
				title: "Cam 15 Test 1",
				skill: "reading",
			}).success,
		).toBe(true);
		expect(
			libraryTestCreateSchema.safeParse({ title: "x", skill: "speaking" })
				.success,
		).toBe(false);
		// strict: field lạ bị từ chối.
		expect(
			libraryTestCreateSchema.safeParse({
				title: "x",
				skill: "reading",
				hack: 1,
			}).success,
		).toBe(false);
	});

	test("libraryTestUpdateSchema KHÔNG cho sửa skill (immutable) và là partial", () => {
		expect(
			libraryTestUpdateSchema.safeParse({ title: "Đổi tên" }).success,
		).toBe(true);
		expect(
			libraryTestUpdateSchema.safeParse({ skill: "listening" }).success,
		).toBe(false);
	});

	test("libraryPartUpsertSchema strict + tái dùng assignmentQuestionSchema", () => {
		const ok = libraryPartUpsertSchema.safeParse({
			part: "p1",
			type: "tfng",
			title: "Passage 1",
			band: "7.0",
			source: "",
			intro: "",
			passage: "<p>text</p>",
			transcript: "",
			imageUrl: "",
			questions: [{ stem: "q", answer: "TRUE", alts: "" }],
			optionBank: [],
			note: "",
			audioName: "",
		});
		expect(ok.success).toBe(true);

		// strict: field lạ trong câu bị từ chối (nguồn sự thật contracts.ts).
		const bad = libraryPartUpsertSchema.safeParse({
			part: "p1",
			type: "tfng",
			questions: [{ stem: "q", answer: "TRUE", alts: "", oops: 1 }],
		});
		expect(bad.success).toBe(false);
	});
});

describe("constants + DTO surface", () => {
	test("LIBRARY_AUDIO_MAX_BYTES = 50MB", () => {
		expect(LIBRARY_AUDIO_MAX_BYTES).toBe(50 * 1024 * 1024);
	});

	test("LIBRARY_AUDIO_MIME là tập con audio của QUIZ_MEDIA_TYPES (không video)", () => {
		for (const mime of [
			"audio/mpeg",
			"audio/mp4",
			"audio/x-m4a",
			"audio/aac",
			"audio/wav",
			"audio/x-wav",
			"audio/wave",
			"audio/webm",
			"audio/ogg",
		]) {
			expect(LIBRARY_AUDIO_MIME[mime]).toBeTruthy();
		}
		expect("video/mp4" in LIBRARY_AUDIO_MIME).toBe(false);
		expect("video/quicktime" in LIBRARY_AUDIO_MIME).toBe(false);
	});

	test("LIBRARY_ERROR_CODES chứa mã tối thiểu", () => {
		for (const code of [
			"TEST_NOT_FOUND",
			"PART_NOT_FOUND",
			"NOT_READY",
			"INVALID_AUDIO",
			"AUDIO_TOO_LARGE",
		]) {
			expect(LIBRARY_ERROR_CODES).toContain(code);
		}
	});
});

function twoGroups(): [LibraryQuestionGroup, LibraryQuestionGroup] {
	return [
		{
			id: "g1",
			type: "tfng",
			instruction: "",
			startIndex: 0,
			count: 3,
			optionBank: [],
			answersInline: false,
			splitContent: false,
			dragDrop: false,
		},
		{
			id: "g2",
			type: "fill_blank",
			instruction: "",
			startIndex: 3,
			count: 2,
			optionBank: [],
			answersInline: false,
			splitContent: false,
			dragDrop: false,
		},
	];
}

function groupedReadingPart(
	overrides: Partial<LibraryPartInput> = {},
): LibraryPartInput {
	return readingPart({
		type: "tfng",
		questions: [
			{ stem: "q1", answer: "TRUE", alts: "" },
			{ stem: "q2", answer: "FALSE", alts: "" },
			{ stem: "q3", answer: "TRUE", alts: "" },
			{ stem: "q4", answer: "London", alts: "" },
			{ stem: "q5", answer: "Berlin", alts: "" },
		],
		groups: twoGroups(),
		...overrides,
	});
}

function upsertPayload(part: LibraryPartInput) {
	return libraryPartUpsertSchema.safeParse(part);
}

/** Danh sách issue parse (rỗng nếu ok) — cho các test phủ luật nhóm. */
function upsertIssues(part: LibraryPartInput) {
	const result = libraryPartUpsertSchema.safeParse(part);
	return result.success ? [] : result.error.issues;
}

describe("library question groups", () => {
	test("countClozeMarkers đếm đúng marker `____` (≥ 4 gạch dưới)", () => {
		expect(countClozeMarkers("Growers ____ the bogs")).toBe(1);
		expect(countClozeMarkers("a ___ b")).toBe(0);
		expect(countClozeMarkers("____ x ______")).toBe(2);
	});

	test("upsert với groups: [] (đề cũ, nhóm ngầm) parse ok", () => {
		expect(upsertPayload(readingPart()).success).toBe(true);
	});

	test("2 nhóm [0..2], [3..4] + 5 câu parse ok", () => {
		expect(upsertPayload(groupedReadingPart()).success).toBe(true);
	});

	test("dải hở (startIndex 4 thay vì 3) bị từ chối ở groups.1.startIndex", () => {
		const [g1, g2] = twoGroups();
		const issues = upsertIssues(
			groupedReadingPart({
				groups: [g1, { ...g2, startIndex: 4 }],
			}),
		);
		expect(
			issues.some((issue) => {
				const [a, b, c] = issue.path;
				return a === "groups" && b === 1 && c === "startIndex";
			}),
		).toBe(true);
	});

	test("tổng count 4 với 5 câu bị từ chối ở path ['groups']", () => {
		const [g1, g2] = twoGroups();
		const issues = upsertIssues(
			groupedReadingPart({
				groups: [g1, { ...g2, count: 1 }],
			}),
		);
		expect(
			issues.some(
				(issue) => issue.path.length === 1 && issue.path[0] === "groups",
			),
		).toBe(true);
	});

	test("id nhóm trùng bị từ chối", () => {
		const [g1, g2] = twoGroups();
		const result = upsertPayload(
			groupedReadingPart({
				groups: [g1, { ...g2, id: "g1" }],
			}),
		);
		expect(result.success).toBe(false);
	});

	test("optionBank cấp part khác rỗng khi có nhóm bị từ chối", () => {
		const issues = upsertIssues(groupedReadingPart({ optionBank: ["A", "B"] }));
		expect(issues.some((issue) => issue.path[0] === "optionBank")).toBe(true);
	});

	test("answerSet xuyên nhóm bị chặn; nhóm ngầm vẫn chặn khóa 1 câu (S1)", () => {
		const questions = groupedReadingPart().questions.map((question, i) =>
			i === 4 || i === 0 ? { ...question, answerSet: "s" } : question,
		);
		const cross = upsertIssues(groupedReadingPart({ questions }));
		expect(
			cross.some(
				(issue) =>
					issue.path[0] === "groups" &&
					issue.message === "answer set must stay inside one group",
			),
		).toBe(true);

		const lonely = upsertIssues(
			readingPart({
				questions: [{ stem: "solo", answer: "TRUE", alts: "", answerSet: "x" }],
			}),
		);
		expect(
			lonely.some(
				(issue) =>
					issue.path[0] === "questions" &&
					issue.message === "answer set needs at least two questions",
			),
		).toBe(true);
	});

	test("answerSet xuyên nhóm emit path ĐÚNG NHÓM chứa câu đầu (parity partIssues) — #426 F2", () => {
		// Khóa "s" gom câu index 2 (nhóm gi=0) và index 3 (nhóm gi=1) — vắt
		// biên 3. Quy ước parity với partIssues: gi = findIndex nhóm chứa câu
		// ĐẦU TIÊN của khóa (index 2 → nhóm 0) — smallest member luôn ở nhóm
		// sớm hơn khi coverage hợp lệ.
		const questions = groupedReadingPart().questions.map((question, i) =>
			i === 3 || i === 2 ? { ...question, answerSet: "s" } : question,
		);
		const cross = upsertIssues(groupedReadingPart({ questions }));
		expect(
			cross.some(
				(issue) =>
					issue.path[0] === "groups" &&
					issue.path[1] === 0 &&
					issue.message === "answer set must stay inside one group",
			),
		).toBe(true);

		// Khóa 1 câu: path giữ ["questions", firstIndex] (khóa hành vi cũ).
		const lonely = upsertIssues(
			readingPart({
				questions: [{ stem: "solo", answer: "TRUE", alts: "", answerSet: "x" }],
			}),
		);
		expect(
			lonely.some(
				(issue) =>
					issue.path[0] === "questions" &&
					issue.path[1] === 0 &&
					issue.message === "answer set needs at least two questions",
			),
		).toBe(true);
	});

	test("answersInline cần đúng 1 marker ____ mỗi câu trong dải", () => {
		const [g1, g2] = twoGroups();
		const issues = validatePartForReady(
			"reading",
			groupedReadingPart({
				groups: [g1, { ...g2, answersInline: true }],
			}),
		);
		expect(issues.some((issue) => issue.path === "questions.3.stem")).toBe(
			true,
		);
	});

	test("nhóm không phải dạng completion không được answersInline", () => {
		const [g1, g2] = twoGroups();
		const issues = validatePartForReady(
			"reading",
			groupedReadingPart({
				groups: [{ ...g1, answersInline: true }, g2],
			}),
		);
		expect(
			issues.some((issue) => issue.path === "groups.0.answersInline"),
		).toBe(true);
	});

	test("thư viện bỏ khóa dạng-bài-theo-slot: p1 dạng mcq hợp lệ", () => {
		const issues = validatePartForReady(
			"reading",
			readingPart({
				type: "mcq",
				questions: [{ stem: "q", answer: "A", alts: "" }],
			}),
		);
		expect(
			issues.some((issue) => issue.message === "invalid type for part"),
		).toBe(false);
	});
});

describe("Issue #762 — 16 IELTS Reading types & validation rules", () => {
	test("LIBRARY_READING_TYPES gồm đúng 16 dạng bắt đầu từ tfng và loại bỏ note/tablecomp/flowchart", () => {
		expect(LIBRARY_READING_TYPES).toEqual([
			"tfng",
			"summary",
			"info",
			"mcq",
			"ynng",
			"headings",
			"mcq_many",
			"sent",
			"match_names",
			"features",
			"sentend",
			"fill_blank",
			"shortans",
			"diagram",
			"matching",
			"classify",
		]);
		expect(LIBRARY_READING_TYPES).toHaveLength(16);
		expect(librarySkillTypes("reading")).toEqual(LIBRARY_READING_TYPES);
		expect(librarySkillTypes("listening")).toEqual(LIBRARY_LISTENING_TYPES);
		expect(librarySkillTypes("listening")).toEqual([
			"form",
			"mcq1",
			"classify",
			"map",
			"match2",
			"mcq3",
			"flow",
			"notes",
			"sent4",
			"mcq",
			"mcq_many",
			"tablecomp",
			"summary",
			"fill_blank",
			"shortans",
			"diagram",
			"matching",
			"info",
			"match_names",
			"features",
			"tfng",
		]);
		for (const legacy of ["note", "tablecomp", "flowchart"]) {
			const issues = validatePartForReady(
				"reading",
				readingPart({ type: legacy }),
			);
			expect(issues.some((i) => i.path === "type")).toBe(true);
		}
	});

	test("LIBRARY_CLOZE_TYPES hỗ trợ fill_blank, diagram, summary, sent và giữ legacy cloze", () => {
		expect(LIBRARY_CLOZE_TYPES.has("fill_blank")).toBe(true);
		expect(LIBRARY_CLOZE_TYPES.has("diagram")).toBe(true);
		expect(LIBRARY_CLOZE_TYPES.has("summary")).toBe(true);
		expect(LIBRARY_CLOZE_TYPES.has("sent")).toBe(true);
		expect(LIBRARY_CLOZE_TYPES.has("note")).toBe(true);

		const inlineFillBlank = validatePartForReady(
			"reading",
			readingPart({
				type: "fill_blank",
				questions: [
					{ stem: "Water boils at ____ degrees.", answer: "100", alts: "" },
				],
				groups: [
					{
						id: "g1",
						type: "fill_blank",
						instruction: "",
						startIndex: 0,
						count: 1,
						optionBank: [],
						answersInline: true,
						splitContent: false,
						dragDrop: false,
					},
				],
			}),
		);
		expect(inlineFillBlank).toEqual([]);
	});

	test("summary optionBank tuỳ chọn: rỗng hợp lệ, có word bank thì kiểm nhãn A–T", () => {
		expect(isLibraryBankableType("reading", "summary")).toBe(true);
		expect(
			libraryOptionBankKindFor("reading", "summary", [], []),
		).toBeUndefined();
		expect(
			libraryOptionBankKindFor("reading", "summary", [], ["heat", "cold"]),
		).toBe("letter");

		// Summary không bank → đạt
		expect(
			validatePartForReady(
				"reading",
				readingPart({
					type: "summary",
					questions: [{ stem: "The ____ rises", answer: "tide", alts: "" }],
					optionBank: [],
				}),
			),
		).toEqual([]);

		// Summary có word bank → đáp án phải nằm trong nhãn A..T của bank
		expect(
			validatePartForReady(
				"reading",
				readingPart({
					type: "summary",
					questions: [
						{ stem: "q1 ____", answer: "A", alts: "" },
						{ stem: "q2 ____", answer: "A", alts: "" },
						{ stem: "q3 ____", answer: "B", alts: "" },
					],
					optionBank: ["sun", "moon"],
				}),
			),
		).toEqual([]);

		const outOfRange = validatePartForReady(
			"reading",
			readingPart({
				type: "summary",
				questions: [{ stem: "q1 ____", answer: "C", alts: "" }],
				optionBank: ["sun", "moon"],
			}),
		);
		expect(outOfRange.some((i) => i.path === "questions.0.answer")).toBe(true);
	});

	test("optionBank reading hỗ trợ tối đa 20 mục (A..T / i..xx) và cho phép tái dùng chữ ở info/features/match_names/matching", () => {
		expect(LIBRARY_OPTION_BANK_MAX).toBe(20);
		expect(LIBRARY_OPTION_BANK_TYPES.reading).toContain("match_names");
		expect(LIBRARY_OPTION_BANK_TYPES.reading).toContain("matching");

		const twentyOptions = Array.from({ length: 20 }, (_, i) => `Opt ${i + 1}`);
		const twentyOneOptions = [...twentyOptions, "Opt 21"];

		expect(
			libraryQuestionGroupSchema.safeParse({
				id: "g1",
				type: "headings",
				instruction: "",
				startIndex: 0,
				count: 1,
				optionBank: twentyOptions,
			}).success,
		).toBe(true);
		expect(
			libraryQuestionGroupSchema.safeParse({
				id: "g1",
				type: "headings",
				instruction: "",
				startIndex: 0,
				count: 1,
				optionBank: twentyOneOptions,
			}).success,
		).toBe(false);
		expect(
			libraryPartUpsertSchema.safeParse(
				readingPart({ optionBank: twentyOneOptions }),
			).success,
		).toBe(false);

		// headings 20 mục với đáp án xx hợp lệ
		expect(
			validatePartForReady(
				"reading",
				readingPart({
					type: "headings",
					optionBank: twentyOptions,
					questions: twentyOptions.map((_, idx) => ({
						stem: `Paragraph ${idx + 1}`,
						answer: LIBRARY_ANSWER_CHOICES.roman[idx] ?? "i",
						alts: "",
					})),
				}),
			),
		).toEqual([]);

		// match_names / matching / info / features: 4 câu trên 2 option (tái dùng chữ) → hợp lệ!
		for (const reusableType of [
			"info",
			"features",
			"match_names",
			"matching",
		] as const) {
			expect(
				validatePartForReady(
					"reading",
					readingPart({
						type: reusableType,
						optionBank: ["Dr. Smith", "Prof. Lee"],
						questions: [
							{ stem: "Statement 1", answer: "A", alts: "" },
							{ stem: "Statement 2", answer: "B", alts: "" },
							{ stem: "Statement 3", answer: "A", alts: "" },
							{ stem: "Statement 4", answer: "B", alts: "" },
						],
					}),
				),
			).toEqual([]);
		}

		// headings / sentend vẫn bắt buộc đủ phủ số câu
		const tooFewHeadings = validatePartForReady(
			"reading",
			readingPart({
				type: "headings",
				optionBank: ["i", "ii"],
				questions: [
					{ stem: "P1", answer: "i", alts: "" },
					{ stem: "P2", answer: "ii", alts: "" },
					{ stem: "P3", answer: "i", alts: "" },
				],
			}),
		);
		expect(tooFewHeadings.some((i) => i.path === "optionBank")).toBe(true);
	});

	test("mcq_many: cần ≥2 opts không rỗng, answer A–H trong phạm vi opts, và answerSet", () => {
		const validMcqMany = readingPart({
			type: "mcq_many",
			questions: [
				{
					stem: "Choose TWO reasons (1)",
					opts: ["Cost", "Speed", "Safety", "Noise", "Space"],
					answer: "B",
					alts: "",
					answerSet: "set-1",
				},
				{
					stem: "Choose TWO reasons (2)",
					opts: ["Cost", "Speed", "Safety", "Noise", "Space"],
					answer: "E",
					alts: "",
					answerSet: "set-1",
				},
			],
		});
		expect(validatePartForReady("reading", validMcqMany)).toEqual([]);

		// Thiếu opts hoặc chỉ 1 opt không rỗng
		const fewOpts = validatePartForReady(
			"reading",
			readingPart({
				type: "mcq_many",
				questions: [
					{
						stem: "q1",
						opts: ["Only one", "  "],
						answer: "A",
						alts: "",
						answerSet: "s1",
					},
					{
						stem: "q2",
						opts: ["A", "B"],
						answer: "B",
						alts: "",
						answerSet: "s1",
					},
				],
			}),
		);
		expect(fewOpts.some((i) => i.path === "questions.0.opts")).toBe(true);

		// Đáp án ngoài phạm vi opts hoặc ngoài A–H
		const badAnswer = validatePartForReady(
			"reading",
			readingPart({
				type: "mcq_many",
				questions: [
					{
						stem: "q1",
						opts: ["One", "Two"],
						answer: "C",
						alts: "",
						answerSet: "s1",
					},
					{
						stem: "q2",
						opts: ["One", "Two"],
						answer: "A",
						alts: "",
						answerSet: "s1",
					},
				],
			}),
		);
		expect(badAnswer.some((i) => i.path === "questions.0.answer")).toBe(true);

		// Đáp án trỏ vào slot rỗng dù mảng opts đủ độ dài
		const blankOptionAnswer = validatePartForReady(
			"reading",
			readingPart({
				type: "mcq_many",
				questions: [
					{
						stem: "q1",
						opts: ["One", "Two", "   "],
						answer: "C",
						alts: "",
						answerSet: "s1",
					},
					{
						stem: "q2",
						opts: ["One", "Two", "   "],
						answer: "A",
						alts: "",
						answerSet: "s1",
					},
				],
			}),
		);
		expect(blankOptionAnswer.some((i) => i.path === "questions.0.answer")).toBe(
			true,
		);

		// Thiếu answerSet
		const noSet = validatePartForReady(
			"reading",
			readingPart({
				type: "mcq_many",
				questions: [
					{ stem: "q1", opts: ["One", "Two"], answer: "A", alts: "" },
					{ stem: "q2", opts: ["One", "Two"], answer: "B", alts: "" },
				],
			}),
		);
		expect(noSet.some((i) => i.path === "questions.0.answerSet")).toBe(true);
		expect(noSet.some((i) => i.path === "questions.1.answerSet")).toBe(true);
	});
});

describe("#425 — groups corrupt contract (DTO cờ + upsert cờ tường minh)", () => {
	function partDtoFixture() {
		return {
			id: "part-1",
			testId: "test-1",
			part: "p1",
			type: "summary",
			title: "Part 1",
			band: "7.0",
			source: "",
			intro: "",
			passage: "",
			transcript: "",
			imageUrl: "",
			questions: [],
			groups: [],
			optionBank: [],
			note: "",
			audio: null,
			updatedAt: "2026-10-23T00:00:00.000Z",
		};
	}

	test("DTO có groupsCorrupt true/false → parse giữ nguyên giá trị", () => {
		expect(
			libraryPartDtoSchema.parse({ ...partDtoFixture(), groupsCorrupt: true })
				.groupsCorrupt,
		).toBe(true);
		expect(
			libraryPartDtoSchema.parse({ ...partDtoFixture(), groupsCorrupt: false })
				.groupsCorrupt,
		).toBe(false);
	});

	test("DTO thiếu groupsCorrupt → parse thành công, mặc định false (deploy-skew 1 chiều)", () => {
		expect(libraryPartDtoSchema.parse(partDtoFixture()).groupsCorrupt).toBe(
			false,
		);
	});

	test("upsert chấp nhận discardCorruptGroups: true (literal)", () => {
		const parsed = libraryPartUpsertSchema.parse({
			part: "p1",
			type: "summary",
			title: "Part 1",
			band: "7.0",
			source: "",
			intro: "",
			passage: "",
			transcript: "",
			questions: [],
			note: "",
			discardCorruptGroups: true,
		});
		expect(parsed.discardCorruptGroups).toBe(true);
	});

	test("upsert từ chối discardCorruptGroups: false (chỉ literal(true))", () => {
		const result = libraryPartUpsertSchema.safeParse({
			part: "p1",
			type: "summary",
			title: "Part 1",
			band: "7.0",
			source: "",
			intro: "",
			passage: "",
			transcript: "",
			questions: [],
			note: "",
			discardCorruptGroups: false,
		});
		expect(result.success).toBe(false);
	});

	test("upsert strict vẫn chặn field lạ", () => {
		const result = libraryPartUpsertSchema.safeParse({
			part: "p1",
			type: "summary",
			title: "Part 1",
			band: "7.0",
			source: "",
			intro: "",
			passage: "",
			transcript: "",
			questions: [],
			note: "",
			groupsUnknownField: 1,
		});
		expect(result.success).toBe(false);
	});

	test("LIBRARY_ERROR_CODES có GROUPS_CORRUPT + GROUPS_NOT_CORRUPT", () => {
		expect(LIBRARY_ERROR_CODES).toContain("GROUPS_CORRUPT");
		expect(LIBRARY_ERROR_CODES).toContain("GROUPS_NOT_CORRUPT");
	});
});

describe("mcq 3 or 4 options in library part contracts", () => {
	test("chấp nhận mcq 3 lựa chọn (A–C) ở cả upsert và validatePartForReady", () => {
		const input = readingPart({
			type: "mcq",
			questions: [
				{
					stem: "Q1",
					opts: ["A text", "B text", "C text"],
					answer: "C",
					alts: "",
				},
			],
		});
		expect(libraryPartUpsertSchema.safeParse(input).success).toBe(true);
		expect(validatePartForReady("reading", input)).toEqual([]);
	});

	test("từ chối đáp án D khi câu mcq chỉ có 3 lựa chọn ở cả upsert (draft) lẫn ready", () => {
		const badDraft = readingPart({
			type: "mcq",
			questions: [
				{
					stem: "Q1",
					opts: ["A text", "B text", "C text"],
					answer: "D",
					alts: "",
				},
			],
		});
		expect(libraryPartUpsertSchema.safeParse(badDraft).success).toBe(false);
		expect(
			validatePartForReady("reading", badDraft).some(
				(issue) => issue.path === "questions.0.answer",
			),
		).toBe(true);
	});

	test("validatePartForReady từ chối đáp án sai dạng cho mcq ngay cả khi opts null", () => {
		const badAnswer = readingPart({
			type: "mcq",
			questions: [{ stem: "Q1", opts: null, answer: "E", alts: "" }],
		});
		expect(libraryPartUpsertSchema.safeParse(badAnswer).success).toBe(false);
		expect(
			validatePartForReady("reading", badAnswer).some(
				(issue) => issue.path === "questions.0.answer",
			),
		).toBe(true);
	});
});

describe("listening mcq_many in library part contracts", () => {
	test("chấp nhận listening s4 có nhóm notes + mcq_many ở upsert, validatePartForReady và validateTestReady", () => {
		const listeningS4: LibraryPartInput = {
			part: "s4",
			type: "notes",
			title: "Section 4: Talking about the history of bikes",
			band: "7.0",
			source: "",
			intro: "",
			passage: "",
			transcript: "Good afternoon, ladies and gentlemen.",
			imageUrl: "",
			questions: [
				{
					stem: "1830s — Advantage: need ____ than walking",
					opts: null,
					answer: "less effort",
					alts: "",
					type: "notes",
					pin: null,
				},
				{
					stem: "Which THREE of the following were affected?",
					opts: [
						"Wheel size",
						"Balance",
						"Rate of speed",
						"The back wheel",
						"Safety",
						"Downhill travel",
					],
					answer: "C",
					alts: "",
					type: "mcq_many",
					pin: null,
					answerSet: "g2",
				},
				{
					stem: "Which THREE of the following were affected?",
					opts: [
						"Wheel size",
						"Balance",
						"Rate of speed",
						"The back wheel",
						"Safety",
						"Downhill travel",
					],
					answer: "D",
					alts: "",
					type: "mcq_many",
					pin: null,
					answerSet: "g2",
				},
				{
					stem: "Which THREE of the following were affected?",
					opts: [
						"Wheel size",
						"Balance",
						"Rate of speed",
						"The back wheel",
						"Safety",
						"Downhill travel",
					],
					answer: "F",
					alts: "",
					type: "mcq_many",
					pin: null,
					answerSet: "g2",
				},
			],
			optionBank: [],
			note: "",
			audioName: "talking-about-the-history-of-bikes.mp3",
			groups: [
				{
					id: "grp-notes",
					type: "notes",
					instruction: "<p>Complete the notes below.</p>",
					startIndex: 0,
					count: 1,
					optionBank: [],
					answersInline: false,
					splitContent: false,
					dragDrop: false,
				},
				{
					id: "grp-mcq-many",
					type: "mcq_many",
					instruction: "<p>Choose THREE letters, A–F.</p>",
					startIndex: 1,
					count: 3,
					optionBank: [],
					answersInline: false,
					splitContent: false,
					dragDrop: false,
				},
			],
		};

		const parsed = libraryPartUpsertSchema.safeParse(listeningS4);
		expect(parsed.success).toBe(true);
		if (!parsed.success) return;
		expect(validatePartForReady("listening", parsed.data)).toEqual([]);
		expect(validateTestReady("listening", [parsed.data])).toEqual([]);
	});
});

describe("library test list pagination contracts", () => {
	function validPageResponse(
		overrides: Partial<LibraryTestListPageResponse> = {},
	): LibraryTestListPageResponse {
		return {
			tests: [
				{
					id: "test-1",
					title: "Cambridge 18 Test 1",
					description: "Full reading test",
					skill: "reading",
					timeLimitSeconds: 3600,
					collection: "Cambridge 18",
					testGroup: "Test 1",
					status: "ready",
					createdAt: "2026-10-20T00:00:00.000Z",
					updatedAt: "2026-10-21T00:00:00.000Z",
					partCount: 3,
					questionCount: 40,
					hasAllAudio: true,
				},
			],
			total: 1,
			page: 1,
			pageSize: 20,
			totalPages: 1,
			counts: {
				skill: { reading: 1, listening: 0 },
				status: { draft: 0, ready: 1 },
			},
			...overrides,
		};
	}

	test("pagination constants match expected values", () => {
		expect(LIBRARY_TEST_PAGE_SIZES).toEqual([10, 20, 50]);
		expect(DEFAULT_LIBRARY_TEST_PAGE_SIZE).toBe(20);
		expect(LIBRARY_TEST_MAX_PAGE).toBe(100_000);
	});

	test("isLibraryTestPageSize accepts 10, 20, 50 and rejects other values", () => {
		for (const valid of [10, 20, 50]) {
			expect(isLibraryTestPageSize(valid)).toBe(true);
		}
		for (const invalid of [
			0,
			15,
			25,
			100,
			-10,
			Number.NaN,
			Number.POSITIVE_INFINITY,
			20.5,
		]) {
			expect(isLibraryTestPageSize(invalid)).toBe(false);
		}
	});

	test("parseLibraryTestPageParam parses canonical integers 1..LIBRARY_TEST_MAX_PAGE", () => {
		expect(parseLibraryTestPageParam("1")).toBe(1);
		expect(parseLibraryTestPageParam("42")).toBe(42);
		expect(parseLibraryTestPageParam(String(LIBRARY_TEST_MAX_PAGE))).toBe(
			LIBRARY_TEST_MAX_PAGE,
		);

		for (const invalid of [
			undefined,
			"",
			"0",
			"-1",
			"1.5",
			"01",
			"abc",
			" 1",
			"1 ",
			"+1",
			String(LIBRARY_TEST_MAX_PAGE + 1),
			"999999999999999999999999",
		]) {
			expect(parseLibraryTestPageParam(invalid)).toBeNull();
		}
	});

	test("parseLibraryTestPageSizeParam accepts only canonical allowed page sizes", () => {
		expect(parseLibraryTestPageSizeParam("10")).toBe(10);
		expect(parseLibraryTestPageSizeParam("20")).toBe(20);
		expect(parseLibraryTestPageSizeParam("50")).toBe(50);

		for (const invalid of [
			undefined,
			"",
			"0",
			"15",
			"020",
			"010",
			"100",
			"-10",
			"20.0",
			" 20",
			"abc",
		]) {
			expect(parseLibraryTestPageSizeParam(invalid)).toBeNull();
		}
	});

	test("libraryTestListCountsSchema validates non-negative integer counts and rejects extras", () => {
		expect(
			libraryTestListCountsSchema.safeParse({
				skill: { reading: 12, listening: 8 },
				status: { draft: 5, ready: 15 },
			}).success,
		).toBe(true);

		expect(
			libraryTestListCountsSchema.safeParse({
				skill: { reading: -1, listening: 0 },
				status: { draft: 0, ready: 0 },
			}).success,
		).toBe(false);

		expect(
			libraryTestListCountsSchema.safeParse({
				skill: { reading: 1, listening: 0, writing: 0 },
				status: { draft: 0, ready: 0 },
			}).success,
		).toBe(false);

		expect(
			libraryTestListCountsSchema.safeParse({
				skill: { reading: 1, listening: 0 },
				status: { draft: 0, ready: 0, archived: 1 },
			}).success,
		).toBe(false);
	});

	test("libraryTestListPageResponseSchema parses valid payloads including empty page", () => {
		const populated = validPageResponse();
		expect(libraryTestListPageResponseSchema.parse(populated)).toEqual(
			populated,
		);

		for (const pageSize of [10, 20, 50] as const) {
			const empty = validPageResponse({
				tests: [],
				total: 0,
				page: 1,
				pageSize,
				totalPages: 1,
				counts: {
					skill: { reading: 0, listening: 0 },
					status: { draft: 0, ready: 0 },
				},
			});
			expect(libraryTestListPageResponseSchema.safeParse(empty).success).toBe(
				true,
			);
		}
	});

	test("libraryTestListPageResponseSchema rejects invalid bounds, pageSize, counts, and extra keys", () => {
		// Invalid pageSize
		expect(
			libraryTestListPageResponseSchema.safeParse({
				...validPageResponse(),
				pageSize: 25,
			}).success,
		).toBe(false);

		// page < 1
		expect(
			libraryTestListPageResponseSchema.safeParse({
				...validPageResponse(),
				page: 0,
			}).success,
		).toBe(false);

		// totalPages < 1
		expect(
			libraryTestListPageResponseSchema.safeParse({
				...validPageResponse(),
				totalPages: 0,
			}).success,
		).toBe(false);

		// Negative total
		expect(
			libraryTestListPageResponseSchema.safeParse({
				...validPageResponse(),
				total: -1,
			}).success,
		).toBe(false);

		// Non-integer pagination values
		expect(
			libraryTestListPageResponseSchema.safeParse({
				...validPageResponse(),
				page: 1.5,
			}).success,
		).toBe(false);

		// Missing counts
		const { counts: _omitted, ...withoutCounts } = validPageResponse();
		expect(
			libraryTestListPageResponseSchema.safeParse(withoutCounts).success,
		).toBe(false);

		// Negative counts
		expect(
			libraryTestListPageResponseSchema.safeParse({
				...validPageResponse(),
				counts: {
					skill: { reading: 0, listening: 0 },
					status: { draft: -2, ready: 1 },
				},
			}).success,
		).toBe(false);

		// Extra unknown top-level key
		expect(
			libraryTestListPageResponseSchema.safeParse({
				...validPageResponse(),
				extra: true,
			}).success,
		).toBe(false);

		// Extra unknown key inside counts
		expect(
			libraryTestListPageResponseSchema.safeParse({
				...validPageResponse(),
				counts: {
					skill: { reading: 1, listening: 0 },
					status: { draft: 0, ready: 1 },
					unknown: 0,
				},
			}).success,
		).toBe(false);
	});
});

describe("Extended IELTS Listening library types & rules", () => {
	test("listening summary & flow hỗ trợ optional word bank và tái dùng chữ cái", () => {
		expect(isLibraryBankableType("listening", "summary")).toBe(true);
		expect(isLibraryBankableType("listening", "flow")).toBe(true);
		expect(
			libraryOptionBankKindFor("listening", "summary", [], []),
		).toBeUndefined();
		expect(
			libraryOptionBankKindFor("listening", "summary", [], ["Opt A", "Opt B"]),
		).toBe("letter");
		expect(
			libraryOptionBankKindFor("listening", "flow", [], []),
		).toBeUndefined();
		expect(
			libraryOptionBankKindFor("listening", "flow", [], ["Step A", "Step B"]),
		).toBe("letter");

		// Summary điền từ tự do (không bank)
		expect(
			validatePartForReady(
				"listening",
				listeningPart({
					type: "summary",
					questions: [
						{ stem: "The river flows ____", answer: "north", alts: "" },
					],
					optionBank: [],
				}),
			),
		).toEqual([]);

		// Summary có word bank + tái dùng chữ cái (4 câu dùng 2 options)
		expect(
			validatePartForReady(
				"listening",
				listeningPart({
					type: "summary",
					optionBank: ["higher", "lower"],
					questions: [
						{ stem: "Group 1", answer: "A", alts: "" },
						{ stem: "Group 2", answer: "B", alts: "" },
						{ stem: "Group 3", answer: "A", alts: "" },
						{ stem: "Group 4", answer: "B", alts: "" },
					],
				}),
			),
		).toEqual([]);

		// Flow có word bank
		expect(
			validatePartForReady(
				"listening",
				listeningPart({
					part: "s3",
					type: "flow",
					optionBank: ["draft", "review", "submit"],
					questions: [
						{ stem: "Step 1 ____", answer: "A", alts: "" },
						{ stem: "Step 2 ____", answer: "C", alts: "" },
					],
				}),
			),
		).toEqual([]);
	});

	test("listening matching types cho phép tái dùng chữ cái (bank nhỏ hơn số câu) và hỗ trợ mcq 4 đáp án, tablecomp, shortans, fill_blank, tfng", () => {
		for (const mType of [
			"match2",
			"matching",
			"info",
			"match_names",
			"features",
		] as const) {
			expect(
				validatePartForReady(
					"listening",
					listeningPart({
						part: "s2",
						type: mType,
						optionBank: [
							"very interested",
							"slightly interested",
							"not interested",
						],
						questions: [
							{ stem: "Sports", answer: "C", alts: "" },
							{ stem: "Music", answer: "B", alts: "" },
							{ stem: "Drama", answer: "A", alts: "" },
							{ stem: "News", answer: "B", alts: "" },
						],
					}),
				),
			).toEqual([]);
		}

		// MCQ 4 đáp án A-D cho listening
		expect(
			validatePartForReady(
				"listening",
				listeningPart({
					type: "mcq",
					questions: [
						{
							stem: "Why do people stay?",
							opts: ["Chairs", "Cheap", "Quiet", "Staff"],
							answer: "D",
							alts: "",
						},
					],
				}),
			),
		).toEqual([]);

		// tablecomp, shortans, fill_blank, tfng
		expect(
			validatePartForReady(
				"listening",
				listeningPart({
					type: "tablecomp",
					questions: [{ stem: "Bus colour: ____", answer: "green", alts: "" }],
				}),
			),
		).toEqual([]);
		expect(
			validatePartForReady(
				"listening",
				listeningPart({
					type: "shortans",
					questions: [
						{ stem: "What does it buy?", answer: "computers", alts: "" },
					],
				}),
			),
		).toEqual([]);
		expect(
			validatePartForReady(
				"listening",
				listeningPart({
					type: "fill_blank",
					questions: [{ stem: "No ____ limit.", answer: "age", alts: "" }],
				}),
			),
		).toEqual([]);
		expect(
			validatePartForReady(
				"listening",
				listeningPart({
					type: "tfng",
					questions: [
						{ stem: "The mother saves money.", answer: "TRUE", alts: "" },
					],
				}),
			),
		).toEqual([]);
	});
});

describe("Library classify validation — pure part & mixed groups", () => {
	test("supports classify in reading & listening, enforces 2..8 cap, rejects leading tab, duplicates, and invalid alts", () => {
		expect(isLibraryBankableType("reading", "classify")).toBe(true);
		expect(isLibraryBankableType("listening", "classify")).toBe(true);
		expect(libraryOptionBankKindFor("reading", "classify", [])).toBe("letter");
		expect(libraryOptionBankKindFor("listening", "classify", [])).toBe(
			"letter",
		);

		const readyClassify = libraryPartUpsertSchema.parse(
			listeningPart({
				type: "classify",
				optionBank: ["/eɪ/\tplace", "/ɒ/\thot", "/ɪ/\tquick", "/ʌ/\tup"],
				questions: [
					{ stem: "say", answer: "A", alts: "" },
					{ stem: "space", answer: "A", alts: "" },
					{ stem: "strange", answer: "A", alts: "" },
					{ stem: "long", answer: "B", alts: "" },
					{ stem: "rock", answer: "B", alts: "" },
					{ stem: "built", answer: "C", alts: "" },
					{ stem: "bridge", answer: "C", alts: "" },
					{ stem: "hundreds", answer: "D", alts: "" },
					{ stem: "under", answer: "D", alts: "" },
					{ stem: "lunch", answer: "D", alts: "A" },
				],
			}),
		);
		expect(validatePartForReady("listening", readyClassify)).toEqual([]);

		// Mixed groups [tfng + classify] inside one reading part
		const mixedGrouped = libraryPartUpsertSchema.parse(
			readingPart({
				type: "tfng",
				questions: [
					{ stem: "Statement 1", answer: "TRUE", alts: "", type: "tfng" },
					{ stem: "word 1", answer: "A", alts: "", type: "classify" },
					{ stem: "word 2", answer: "B", alts: "A", type: "classify" },
				],
				groups: [
					{
						id: "g1",
						type: "tfng",
						instruction: "TFNG",
						startIndex: 0,
						count: 1,
						optionBank: [],
						answersInline: false,
						splitContent: false,
						dragDrop: false,
					},
					{
						id: "g2",
						type: "classify",
						instruction: "Classify",
						startIndex: 1,
						count: 2,
						optionBank: ["Pros\tbenefit", "Cons\trisk"],
						answersInline: false,
						splitContent: false,
						dragDrop: false,
					},
				],
			}),
		);
		expect(validatePartForReady("reading", mixedGrouped)).toEqual([]);

		// >8 columns rejected at upsert schema level even for draft
		expect(
			libraryPartUpsertSchema.safeParse(
				readingPart({
					type: "classify",
					optionBank: Array.from({ length: 9 }, (_, i) => `Col ${i + 1}`),
					questions: [{ stem: "w", answer: "A", alts: "" }],
				}),
			).success,
		).toBe(false);

		// Leading tab rejected before trim
		expect(
			libraryPartUpsertSchema.safeParse(
				readingPart({
					type: "classify",
					optionBank: ["\tplace", "Col B"],
					questions: [{ stem: "w", answer: "A", alts: "" }],
				}),
			).success,
		).toBe(false);

		// Duplicate NFC column title and invalid alts caught by validatePartForReady
		const dupAndBadAlt = libraryPartUpsertSchema.parse(
			readingPart({
				type: "classify",
				optionBank: ["Noun", "noun"],
				questions: [{ stem: "work", answer: "A", alts: "A" }],
			}),
		);
		const issues = validatePartForReady("reading", dupAndBadAlt);
		expect(issues.some((i) => i.path === "optionBank.1")).toBe(true);
		expect(issues.some((i) => i.path === "questions.0.alts")).toBe(true);
	});
});

describe("libraryTestFacetsResponseSchema (#1235)", () => {
	test("parses valid collections and groups arrays and rejects malformed payloads", () => {
		expect(
			libraryTestFacetsResponseSchema.parse({
				collections: ["Cam 18", "Cam 19"],
				groups: ["Test 1", "Test 2"],
			}),
		).toEqual({
			collections: ["Cam 18", "Cam 19"],
			groups: ["Test 1", "Test 2"],
		});

		expect(
			libraryTestFacetsResponseSchema.safeParse({
				collections: ["Cam 18"],
			}).success,
		).toBe(false);

		expect(
			libraryTestFacetsResponseSchema.safeParse({
				collections: [123],
				groups: [],
			}).success,
		).toBe(false);
	});
});
