import { answerKindByType } from "@teacher-os/api/contracts";
import { describe, expect, it } from "vitest";
import type { QuestionItem } from "@/components/assignments/assignment-presets";
import type { PreviewDraft } from "@/lib/assignment-preview-draft";
import {
	previewDraftFromPrompt,
	previewFromDraft,
	previewFromPackItem,
} from "@/lib/student-preview";

function draft(partial: Partial<PreviewDraft> = {}): PreviewDraft {
	return {
		task: "task2",
		genre: "discuss",
		title: "Reading — Fixture",
		band: "6.5",
		source: "Fixture",
		prompt: "",
		note: "",
		status: "ready",
		...partial,
	};
}

const items: QuestionItem[] = [
	{
		stem: "Where is the Eiffel Tower?",
		opts: ["London", "Rome", "Paris", "Madrid"],
		answer: "C",
		alts: "",
	},
	{
		stem: "The tower is made of ____.",
		opts: null,
		answer: "iron",
		alts: "metal / steel",
	},
];

describe("previewFromDraft — kỹ năng không tự chấm", () => {
	it("writing và speaking không mang câu hỏi trống của trang soạn", () => {
		for (const skill of ["writing", "speaking"]) {
			const preview = previewFromDraft(draft({ skill, items }));
			expect(preview.detail.questions).toEqual([]);
			expect(preview.fullQuestions).toEqual([]);
		}
		// Bản nháp cũ không có skill là đề Writing.
		expect(previewFromDraft(draft({ items })).detail.skill).toBe("writing");
	});
});

describe("previewFromDraft — take questions strip key (mirror server)", () => {
	it("takeQuestions không chứa answer/alts/note — props lẫn giá trị", () => {
		const sim = previewFromDraft(
			draft({
				skill: "reading",
				part: "p1",
				type: "note",
				note: "Đáp án đúng là iron — xem thay thế metal / steel",
				items,
			}),
		);
		const takeJson = JSON.stringify(sim.detail.questions);
		// Không có field key trong từng question object…
		expect(takeJson).not.toContain('"answer"');
		expect(takeJson).not.toContain('"alts"');
		// …và không có GIÁ TRỊ key/alts/note anywhere trong mảng take.
		expect(takeJson).not.toContain("iron");
		expect(takeJson).not.toContain("metal / steel");
		expect(takeJson).not.toContain("Đáp án đúng");
		// Note chỉ nằm ở sim.note (prompt-level, reveal ở review).
		expect(sim.note).toBe("Đáp án đúng là iron — xem thay thế metal / steel");
	});

	it("fullQuestions giữ full key cùng thứ tự để gradeQuiz chấm đúng index", () => {
		const sim = previewFromDraft(
			draft({ skill: "reading", part: "p1", type: "note", items }),
		);
		expect(sim.fullQuestions[1]?.answer).toBe("iron");
		expect(sim.fullQuestions[1]?.alts).toBe("metal / steel");
		// Đồng bộ index: take[i] và full[i] là cùng một câu.
		sim.detail.questions.forEach((take, index) => {
			expect(take.stem).toBe(sim.fullQuestions[index]?.stem);
		});
	});

	it("pin được truyền qua take questions (mirror `{stem, opts, pin}`)", () => {
		const sim = previewFromDraft(
			draft({
				skill: "reading",
				part: "p1",
				type: "note",
				items: [
					{
						stem: "Label the map",
						opts: null,
						answer: "A",
						alts: "",
						pin: { x: 10, y: 20 },
					},
				],
			}),
		);
		expect(sim.detail.questions[0]?.pin).toEqual({ x: 10, y: 20 });
	});
});

describe("previewFromDraft — type hiệu dụng từng câu", () => {
	it("câu khai type riêng giữ nguyên type trong takeQuestions", () => {
		const sim = previewFromDraft(
			draft({
				skill: "reading",
				part: "p3",
				type: "note",
				items: [
					{ ...items[0], type: "mcq" },
					{ ...items[1], type: "note" },
				] as QuestionItem[],
			}),
		);
		expect(sim.detail.questions.map((question) => question.type)).toEqual([
			"mcq",
			"note",
		]);
	});

	it("đề type note có câu markerless đáp án TFNG → tfng; câu có marker giữ type đề", () => {
		const sim = previewFromDraft(
			draft({
				skill: "reading",
				part: "p1",
				type: "note",
				items: [
					{
						stem: "The roof was made of wood.",
						opts: null,
						answer: "FALSE",
						alts: "",
					},
					{
						stem: "The walls were painted.",
						opts: null,
						answer: "NOT GIVEN",
						alts: "",
					},
					...items.slice(1),
				],
			}),
		);
		expect(sim.detail.questions.map((question) => question.type)).toEqual([
			"tfng",
			"tfng",
			"note",
		]);
		// Key vẫn nằm ở fullQuestions, take không lộ đáp án.
		expect(sim.fullQuestions[0]?.answer).toBe("FALSE");
		expect(JSON.stringify(sim.detail.questions)).not.toContain("FALSE");
	});

	it("câu không khai type và không suy luận được nhận type đề", () => {
		const sim = previewFromDraft(
			draft({ skill: "reading", part: "p3", type: "mcq", items }),
		);
		expect(sim.detail.questions.map((question) => question.type)).toEqual([
			"mcq",
			"mcq",
		]);
	});
});

describe("previewFromDraft — normalize items malformed (mirror parseQuizQuestions)", () => {
	it("item thiếu alts/answer ở runtime → default rỗng; câu stem rỗng vẫn giữ như học viên thấy", () => {
		const malformed = [
			// JSON cũ không có answer/alts — ép kiểu qua unknown như storage thật.
			{ stem: "Câu legacy ____.", opts: null } as unknown as QuestionItem,
			{ stem: "", opts: ["X", "Y"], answer: "B", alts: "" },
		];
		const preview = previewFromDraft(
			draft({ skill: "reading", part: "p1", type: "note", items: malformed }),
		);
		expect(preview.fullQuestions[0]?.answer).toBe("");
		expect(preview.fullQuestions[0]?.alts).toBe("");
		expect(preview.detail.questions).toHaveLength(2);
		expect(preview.detail.questions[1]?.opts).toEqual(["X", "Y"]);
	});
});

describe("previewFromDraft — resolver type RAW khớp công thức render của tab 'Đề bài'", () => {
	it("type truyền nguyên văn (formula `type ?? genre ?? 'discuss'`)", () => {
		const sim = previewFromDraft(
			draft({ skill: "reading", part: "p3", type: "mcq", items }),
		);
		expect(sim.detail.type).toBe("mcq");
		const byGenre = previewFromDraft(
			draft({ skill: "listening", part: "s1", genre: "form", items }),
		);
		expect(byGenre?.detail.type).toBe("form");
	});

	it("draft giữ type lệch part (đổi part trong composer không reset type) — KHÔNG resolve fallback đổi widget", () => {
		// p1 không có type `mcq` (thuộc p3) — nếu resolve qua typeOf thì fallback
		// `tfng` đổi pill TRUE/FALSE/NOT GIVEN và letter key "C" không chọn được.
		// Giữ raw `mcq` để bản xem trước dùng cùng widget như màn học viên.
		const sim = previewFromDraft(
			draft({ skill: "reading", part: "p1", type: "mcq", items }),
		);
		expect(sim.detail.type).toBe("mcq");
		expect(answerKindByType[sim.detail.type]).toBe("mcq4");
	});

	it("type rỗng truyền nguyên văn — không 'fill chuỗi rỗng' bằng fallback bịa", () => {
		const sim = previewFromDraft(
			draft({ skill: "reading", part: "p1", type: "", items }),
		);
		expect(sim.detail.type).toBe("");
	});
});

describe("previewFromDraft — sanitize opts/pin như parseQuizQuestions phía server", () => {
	it("opts lẫn object non-string bị lọc — không crash render take", () => {
		const dirty = [
			{
				stem: "Câu opts bẩn ____.",
				opts: ["London", { bad: 1 }, "Paris"],
				answer: "B",
				alts: "",
			},
		] as unknown as QuestionItem[];
		const sim = previewFromDraft(
			draft({ skill: "reading", part: "p3", type: "mcq", items: dirty }),
		);
		expect(sim.fullQuestions[0]?.opts).toEqual(["London", "Paris"]);
		expect(sim.detail.questions[0]?.opts).toEqual(["London", "Paris"]);
	});

	it("pin invalid-but-truthy về null — câu fallback hàng cloze, không thành câu chết", () => {
		const pinned = [
			{
				stem: "Label the map",
				opts: null,
				answer: "A",
				alts: "",
				pin: { x: 999, y: 50 }, // ngoài 0–100
			},
		] as unknown as QuestionItem[];
		const sim = previewFromDraft(
			draft({ skill: "reading", part: "p1", type: "note", items: pinned }),
		);
		expect(sim.fullQuestions[0]?.pin).toBeNull();
		expect(sim.detail.questions[0]?.pin).toBeNull();
	});

	it("giữ nguyên answerSet cho câu chọn nhiều đáp án không phân biệt thứ tự (#720)", () => {
		const groupedItems: QuestionItem[] = [
			{
				stem: "Choose TWO letters A-E (1)",
				opts: ["A", "B", "C", "D", "E"],
				answer: "B",
				alts: "",
				type: "multi",
				answerSet: "pair-1",
			},
			{
				stem: "Choose TWO letters A-E (2)",
				opts: ["A", "B", "C", "D", "E"],
				answer: "D",
				alts: "",
				type: "multi",
				answerSet: " pair-1 ",
			},
			{
				stem: "Regular question without set",
				opts: null,
				answer: "river",
				alts: "",
				type: "note",
			},
		];
		const sim = previewFromDraft(
			draft({
				skill: "reading",
				part: "p2",
				type: "multi",
				items: groupedItems,
			}),
		);
		expect(sim.fullQuestions[0]?.answerSet).toBe("pair-1");
		expect(sim.fullQuestions[1]?.answerSet).toBe("pair-1");
		expect(sim.detail.questions[0]?.answerSet).toBe("pair-1");
		expect(sim.detail.questions[1]?.answerSet).toBe("pair-1");
		expect("answerSet" in (sim.detail.questions[2] ?? {})).toBe(false);
	});

	it("sanitize answerSet dài > 20 ký tự đồng nhất giữa fullQuestions và takeQuestions", () => {
		const overlong = "legacy-overlong-answerset-key-01";
		const sim = previewFromDraft(
			draft({
				skill: "listening",
				part: "s3",
				type: "mcq_many",
				items: [
					{
						stem: "Choose TWO letters, A-E.",
						opts: ["A", "B", "C", "D", "E"],
						answer: "B",
						alts: "",
						type: "mcq_many",
						answerSet: overlong,
					},
					{
						stem: "Choose TWO letters, A-E.",
						opts: ["A", "B", "C", "D", "E"],
						answer: "E",
						alts: "",
						type: "mcq_many",
						answerSet: overlong,
					},
				],
			}),
		);
		const k0 = sim.fullQuestions[0]?.answerSet ?? "";
		expect(k0.length).toBeGreaterThan(0);
		expect(k0.length).toBeLessThanOrEqual(20);
		expect(sim.fullQuestions[1]?.answerSet).toBe(k0);
		expect(sim.detail.questions[0]?.answerSet).toBe(k0);
		expect(sim.detail.questions[1]?.answerSet).toBe(k0);
	});
});

describe("key của bản xem trước", () => {
	const base = { skill: "reading", part: "p1", type: "note", items };

	it("ổn định theo nội dung, không theo object identity", () => {
		const copy = { ...base, items: items.map((item) => ({ ...item })) };
		expect(previewFromDraft(draft(base)).key).toBe(
			previewFromDraft(draft(copy)).key,
		);
	});

	it("đổi khi đổi đề, nội dung, đáp án hoặc ngân hàng lựa chọn", () => {
		const keys = [
			draft(base),
			draft({ ...base, savedPromptId: "other" }),
			draft({ ...base, passage: "Mới" }),
			draft({ ...base, optionBank: ["/eɪ/\tplace"] }),
			draft({
				...base,
				items: [{ ...items[0], answer: "A" }] as QuestionItem[],
			}),
			draft({ skill: "writing", prompt: "Đề 1" }),
			draft({ skill: "writing", prompt: "Đề 2" }),
		].map((value) => previewFromDraft(value).key);
		expect(new Set(keys).size).toBe(keys.length);
	});
});

describe("tiêu đề, band và cấp độ theo lớp nhận bài", () => {
	const value = draft({ skill: "reading", level: "IELTS Academic", items });

	it("lớp IELTS hoặc chưa rõ lớp thấy band và cấp độ", () => {
		for (const classType of [undefined, null, "ielts"]) {
			const { detail } = previewFromDraft(value, classType);
			expect(detail.band).toBe("6.5");
			expect(detail.level).toBe("IELTS Academic");
		}
	});

	it("lớp giao tiếp không thấy band và cấp độ", () => {
		const { detail } = previewFromDraft(value, "communication");
		expect(detail.band).toBe("");
		expect(detail.level).toBeUndefined();
	});
});

describe("previewDraftFromPrompt", () => {
	it("giữ cấp độ, hướng dẫn, phần Writing và file nghe đã lưu", () => {
		const value = previewDraftFromPrompt({
			id: "p1",
			task: "s1",
			genre: "form",
			title: "Đề nghe",
			band: "6.0",
			level: "IELTS Academic",
			source: "",
			prompt: "",
			note: "Ghi chú",
			status: "ready",
			skill: "listening",
			part: "s1",
			type: "form",
			hasAudio: true,
			questions: items,
			writing: { part: "task2", type: "discuss", prompt: "Essay." },
			createdAt: "2026-09-25T00:00:00.000Z",
		});
		const { detail, note } = previewFromDraft(value);
		expect(detail.level).toBe("IELTS Academic");
		expect(detail.hasAudio).toBe(true);
		expect(detail.writing?.prompt).toBe("Essay.");
		expect(note).toBe("Ghi chú");
		expect(JSON.stringify(detail)).not.toContain("Ghi chú");
	});
});

describe("previewFromPackItem", () => {
	it("giữ nhóm câu, bản dịch và stem rỗng đúng như đề giao cho học viên", () => {
		const group = {
			id: "g1",
			type: "mcq",
			instruction: "Choose.",
			startIndex: 0,
			count: 1,
			optionBank: [],
			answersInline: false,
			splitContent: false,
			dragDrop: false,
		};
		const preview = previewFromPackItem("pack-1", {
			id: "item-1",
			dayIndex: 1,
			position: 0,
			sourceKind: "library_exercise",
			sourceId: "ex-1",
			title: "Bài nghe",
			skill: "listening",
			part: "s1",
			type: "",
			level: "IELTS First Step",
			status: "ready",
			note: "Ghi chú buổi",
			band: "",
			source: "",
			prompt: "",
			intro: "",
			passage: "",
			transcript: "SECRET_TRANSCRIPT",
			audioName: "",
			hasAudio: true,
			imageUrl: "",
			optionBank: [],
			exerciseNote: "SECRET_NOTE",
			questions: [
				{
					stem: "",
					opts: ["X", "Y"],
					answer: "B",
					alts: "",
					type: null,
					pin: null,
					translation: "Bản dịch",
				},
			],
			groups: [group],
		});
		expect(preview.detail.groups).toEqual([group]);
		expect(preview.detail.questions[0]).toMatchObject({
			stem: "",
			translation: "Bản dịch",
		});
		expect(preview.detail.type).toBe("");
		expect(preview.transcript).toBe("SECRET_TRANSCRIPT");
		expect(JSON.stringify(preview.detail)).not.toContain("SECRET");
	});
});
