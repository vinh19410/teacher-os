// @vitest-environment jsdom

import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PreviewDraft } from "@/lib/assignment-preview-draft";
import { previewFromDraft } from "@/lib/student-preview";
import { StudentTakePreview } from "./student-take-preview";

afterEach(cleanup);

/**
 * Key/alts/note strings không được xuất hiện ở take DOM — mirror
 * QUIZ_LEAK_STRINGS của e2e student (spec student-quiz-take-review).
 */
const LEAK_STRINGS = ["iron", "metal / steel", "Đáp án đúng là iron"] as const;

function noteDraft(): PreviewDraft {
	return {
		task: "task2",
		genre: "discuss",
		skill: "reading",
		part: "p1",
		type: "note",
		title: "Reading — Note completion",
		band: "6.0",
		source: "Fixture",
		prompt: "",
		note: "Đáp án đúng là iron (thay thế: metal / steel).",
		status: "ready",
		items: [
			{
				stem: "The tower is made of ____.",
				opts: null,
				answer: "iron",
				alts: "metal / steel",
			},
			{
				stem: "It stands in the city of ____.",
				opts: null,
				answer: "Paris",
				alts: "",
			},
		],
	};
}

function mcqDraft(): PreviewDraft {
	return {
		...noteDraft(),
		part: "p3",
		type: "mcq",
		note: "Đáp án đúng là C — Paris",
		items: [
			{
				stem: "Where is the Eiffel Tower?",
				opts: ["London", "Rome", "Paris", "Madrid"],
				answer: "C",
				alts: "",
			},
		],
	};
}

const NO_AUDIO = { src: null, loading: false, error: false };

function element(
	draft: PreviewDraft,
	props: Partial<React.ComponentProps<typeof StudentTakePreview>> = {},
) {
	return (
		<StudentTakePreview
			preview={previewFromDraft(draft)}
			audio={NO_AUDIO}
			onClose={vi.fn()}
			closeLabel="Quay lại soạn đề"
			{...props}
		/>
	);
}

function open(
	draft: PreviewDraft,
	props?: Partial<React.ComponentProps<typeof StudentTakePreview>>,
) {
	return render(element(draft, props));
}

/** Nộp như học viên: nút trên header rồi xác nhận trong hộp thoại. */
function submit() {
	fireEvent.click(
		screen.getAllByRole("button", { name: "Nộp bài" })[0] as HTMLElement,
	);
	const buttons = within(screen.getByRole("alertdialog")).getAllByRole(
		"button",
	);
	fireEvent.click(buttons[buttons.length - 1] as HTMLElement);
}

describe("StudentTakePreview — take view", () => {
	it("DOM take không chứa key/alts/note (mirror leak contract)", () => {
		open(noteDraft());
		const html = document.body.innerHTML;
		for (const leak of LEAK_STRINGS) {
			expect(html).not.toContain(leak);
		}
		expect(html).not.toContain("Band 6.0");
		expect(screen.queryByTestId("quiz-review-item")).toBeNull();
		expect(
			screen.getAllByRole("button", { name: "Nộp bài" }).length,
		).toBeGreaterThan(0);
	});

	it("điền cloze qua input; nộp → chấm đúng theo gradeQuiz", () => {
		open(noteDraft());
		const first = screen.getByLabelText("Điền đáp án câu 1");
		fireEvent.change(first, { target: { value: "steel" } }); // alt của iron
		const second = screen.getByLabelText("Điền đáp án câu 2");
		fireEvent.change(second, { target: { value: "lyon" } }); // sai
		submit();

		// Review: đúng 1 (steel ≈ alts), sai 1 (lyon).
		expect(screen.getByTestId("attempt-correct-count").textContent).toBe("1");
		expect(screen.getByTestId("attempt-correct").textContent).toBe("1");
		expect(screen.getByTestId("attempt-wrong").textContent).toBe("1");
		expect(screen.getByTestId("attempt-skipped").textContent).toBe("0");
		expect(screen.getAllByTestId("quiz-review-item")).toHaveLength(2);
		// Đáp án + thay thế — không fallback note chung của đề vào Giải thích.
		expect(document.body.innerHTML).toContain("Đáp án:");
		expect(document.body.innerHTML).toContain("iron");
		expect(document.body.innerHTML).toContain("thay thế");
		expect(screen.queryByTestId("quiz-review-explanation")).toBeNull();
		expect(document.body.innerHTML).not.toContain("Đáp án đúng là iron");
	});

	it("mcq render radio pills; chọn đúng letter → correct", () => {
		open(mcqDraft());
		fireEvent.click(screen.getByRole("radio", { name: "C Paris" }));
		submit();
		expect(screen.getByTestId("attempt-correct").textContent).toBe("1");
		expect(screen.queryByTestId("attempt-wrong")?.textContent).toBe("0");
	});

	it("hiển thị explanation riêng từng câu ở review mode sau khi nộp, ẩn hoàn toàn ở take mode (#571)", () => {
		const draftWithExplanation: PreviewDraft = {
			...mcqDraft(),
			note: "Note chung fallback",
			items: [
				{
					stem: "Where is the Eiffel Tower?",
					opts: ["London", "Rome", "Paris", "Madrid"],
					answer: "C",
					alts: "",
					explanation: "<p>Giải thích riêng: Tháp Eiffel ở Paris.</p>",
				},
			],
		};
		open(draftWithExplanation);
		expect(document.body.innerHTML).not.toContain(
			"Giải thích riêng: Tháp Eiffel ở Paris.",
		);
		fireEvent.click(screen.getByRole("radio", { name: "C Paris" }));
		submit();
		const disclosure = screen.getByTestId("quiz-review-explanation");
		expect(disclosure.getAttribute("data-source")).toBe("question");
		expect(disclosure.textContent).toContain(
			"Giải thích riêng: Tháp Eiffel ở Paris.",
		);
		expect(disclosure.textContent).not.toContain("Note chung fallback");
	});
});

describe("StudentTakePreview — composed state", () => {
	it("'Làm lại' reset answers + grade — DOM trở lại không chứa key", () => {
		open(noteDraft());
		fireEvent.change(screen.getByLabelText("Điền đáp án câu 1"), {
			target: { value: "iron" },
		});
		submit();
		expect(document.body.innerHTML).toContain("iron");

		fireEvent.click(screen.getByRole("button", { name: "Làm lại" }));
		expect(
			screen.getAllByRole("button", { name: "Nộp bài" }).length,
		).toBeGreaterThan(0);
		const html = document.body.innerHTML;
		for (const leak of LEAK_STRINGS) {
			expect(html).not.toContain(leak);
		}
		expect(html).not.toContain("Band 6.0");
		// Input trở về rỗng.
		expect(
			(screen.getByLabelText("Điền đáp án câu 1") as HTMLInputElement).value,
		).toBe("");
	});

	it("bảng đáp án hiện câu hỏi như màn kết quả của học viên", () => {
		open(noteDraft());
		submit();
		expect(
			screen
				.getAllByTestId("attempt-item-question")
				.map((node) => node.textContent),
		).toEqual(["The tower is made of ____.", "It stands in the city of ____."]);
	});

	it("đề trộn phân loại từ với dạng khác: mọi câu hiện câu hỏi trên đáp án", () => {
		const mixed: PreviewDraft = {
			...mcqDraft(),
			optionBank: ["/eɪ/", "/ɒ/"],
			items: [
				...(mcqDraft().items ?? []),
				{ stem: "say", opts: null, answer: "A", alts: "", type: "classify" },
			],
		};
		open(mixed);
		submit();
		expect(
			screen
				.getAllByTestId("attempt-item-question")
				.map((node) => node.textContent),
		).toEqual(["Where is the Eiffel Tower?", "say"]);
		expect(
			screen.getByTestId("attempt-compact-list").textContent,
		).not.toContain("Chưa xếp");
	});

	it("đổi đề reset grade + answers — không giữ grade cũ", () => {
		const { rerender } = render(element(noteDraft()));
		fireEvent.change(screen.getByLabelText("Điền đáp án câu 1"), {
			target: { value: "steel" },
		});
		submit();
		expect(screen.getByTestId("attempt-correct-count").textContent).toBe("1");

		rerender(element(mcqDraft()));
		expect(
			screen.getAllByRole("button", { name: "Nộp bài" }).length,
		).toBeGreaterThan(0);
		expect(screen.queryByTestId("attempt-correct-count")).toBeNull();
	});
});

describe("StudentTakePreview — Choose THREE unordered grading & answerSet cluster separation", () => {
	const BIKES_OPTS = [
		"Option A",
		"Option B",
		"Option C",
		"Option D",
		"Option E",
		"Option F",
	];

	function bikesDraft(withAnswerSet: boolean): PreviewDraft {
		return {
			...noteDraft(),
			skill: "listening",
			part: "s3",
			type: "mcq_many",
			title: "Talking about the history of bikes",
			note: "",
			items: [
				{
					stem: "Choose THREE letters, A-F.",
					opts: BIKES_OPTS,
					answer: "C",
					alts: "",
					...(withAnswerSet ? { answerSet: "set-2" } : {}),
				},
				{
					stem: "Choose THREE letters, A-F.",
					opts: BIKES_OPTS,
					answer: "D",
					alts: "",
					...(withAnswerSet ? { answerSet: "set-2" } : {}),
				},
				{
					stem: "Choose THREE letters, A-F.",
					opts: BIKES_OPTS,
					answer: "F",
					alts: "",
					...(withAnswerSet ? { answerSet: "set-2" } : {}),
				},
			],
		};
	}

	it("chấm 2/3 không thứ tự và hiển thị Đáp án: C, D, F trên cả 3 dòng AttemptCompactList (cả có và thiếu answerSet)", () => {
		for (const withAnswerSet of [true, false]) {
			cleanup();
			open(bikesDraft(withAnswerSet));
			fireEvent.click(screen.getByLabelText("Questions 1–3 lựa chọn A"));
			fireEvent.click(screen.getByLabelText("Questions 1–3 lựa chọn C"));
			fireEvent.click(screen.getByLabelText("Questions 1–3 lựa chọn D"));
			submit();

			expect(screen.getByTestId("attempt-correct-count").textContent).toBe("2");
			expect(screen.getByTestId("attempt-wrong").textContent).toBe("1");

			const list = screen.getByTestId("attempt-compact-list");
			const rows = Array.from(list.querySelectorAll("li"));
			expect(rows).toHaveLength(3);
			for (const row of rows) {
				expect(row.textContent).toContain("Đáp án: C, D, F");
			}
		}
	});

	it("hai cụm mcq_many liên tiếp cùng stem/opts khác answerSet tách thành 2 thẻ Chọn 2 đáp án và chấm độc lập", () => {
		const twoClustersDraft: PreviewDraft = {
			...noteDraft(),
			skill: "listening",
			part: "s3",
			type: "mcq_many",
			note: "",
			items: [
				{
					stem: "Choose TWO letters, A-E.",
					opts: ["Opt A", "Opt B", "Opt C", "Opt D", "Opt E"],
					answer: "A",
					alts: "",
					type: "mcq_many",
					answerSet: "s1",
				},
				{
					stem: "Choose TWO letters, A-E.",
					opts: ["Opt A", "Opt B", "Opt C", "Opt D", "Opt E"],
					answer: "B",
					alts: "",
					type: "mcq_many",
					answerSet: "s1",
				},
				{
					stem: "Choose TWO letters, A-E.",
					opts: ["Opt A", "Opt B", "Opt C", "Opt D", "Opt E"],
					answer: "C",
					alts: "",
					type: "mcq_many",
					answerSet: "s2",
				},
				{
					stem: "Choose TWO letters, A-E.",
					opts: ["Opt A", "Opt B", "Opt C", "Opt D", "Opt E"],
					answer: "D",
					alts: "",
					type: "mcq_many",
					answerSet: "s2",
				},
			],
		};

		open(twoClustersDraft);
		expect(screen.getAllByText("Chọn 2 đáp án")).toHaveLength(2);
		expect(screen.queryByText("Chọn 4 đáp án")).toBeNull();

		// Select swapped cross-cluster answers: C, D on cluster 1 and A, B on cluster 2 → 0/4
		fireEvent.click(screen.getByLabelText("Questions 1–2 lựa chọn C"));
		fireEvent.click(screen.getByLabelText("Questions 1–2 lựa chọn D"));
		fireEvent.click(screen.getByLabelText("Questions 3–4 lựa chọn A"));
		fireEvent.click(screen.getByLabelText("Questions 3–4 lựa chọn B"));
		submit();

		expect(screen.getByTestId("attempt-correct-count").textContent).toBe("0");
		const rows = Array.from(
			screen.getByTestId("attempt-compact-list").querySelectorAll("li"),
		);
		expect(rows.map((row) => row.textContent)).toEqual([
			expect.stringContaining("Đáp án: A, B"),
			expect.stringContaining("Đáp án: A, B"),
			expect.stringContaining("Đáp án: C, D"),
			expect.stringContaining("Đáp án: C, D"),
		]);
	});

	it("ẩn transcript hoàn toàn ở take mode và hiển thị TranscriptBody có nhãn người nói ở review mode sau khi nộp (#888)", () => {
		const listeningDraft: PreviewDraft = {
			...mcqDraft(),
			skill: "listening",
			part: "s1",
			title: "City Health Services",
		};
		const transcript =
			"Speaker 1: Agent: CANARY-SECRET-TRANSCRIPT Good morning.\nSpeaker 2: Customer: Hello there.";
		open({ ...listeningDraft, transcript });

		// Take mode must never leak transcript
		expect(document.body.innerHTML).not.toContain("CANARY-SECRET-TRANSCRIPT");
		expect(screen.queryByTestId("quiz-review-transcript")).toBeNull();

		fireEvent.click(screen.getByRole("radio", { name: "C Paris" }));
		submit();

		const transcriptBox = screen.getByTestId("quiz-review-transcript");
		const speakers = Array.from(
			transcriptBox.querySelectorAll('[data-testid="transcript-speaker"]'),
		).map((el) => el.textContent);
		expect(speakers).toEqual(["Agent:", "Customer:"]);
		expect(transcriptBox.textContent).toContain("CANARY-SECRET-TRANSCRIPT");
		expect(transcriptBox.textContent).not.toContain("Speaker 1:");
	});

	it("renders estimated Band on Reading/Listening sim review and omits for 0/N, hybrid writing, and grammar", () => {
		const { rerender } = render(
			element({ ...mcqDraft(), skill: "listening", part: "s1" }),
		);
		fireEvent.click(screen.getByRole("radio", { name: "C Paris" }));
		submit();
		expect(screen.getByTestId("attempt-estimated-band").textContent).toBe(
			"9.0",
		);
		expect(screen.getByTestId("attempt-band-short-note")).toBeTruthy();

		// 0/N omits Band
		rerender(element(mcqDraft()));
		submit();
		expect(screen.queryByTestId("attempt-estimated-band")).toBeNull();

		// Hybrid Reading + Writing omits Band
		rerender(
			element({
				...mcqDraft(),
				writing: {
					part: "task2",
					type: "discuss",
					prompt: "<p>Write an essay.</p>",
				},
			}),
		);
		fireEvent.click(screen.getByRole("radio", { name: "C Paris" }));
		submit();
		expect(screen.queryByTestId("attempt-estimated-band")).toBeNull();

		// Grammar omits Band
		rerender(element({ ...mcqDraft(), skill: "grammar", part: "" }));
		fireEvent.click(screen.getByRole("radio", { name: "C Paris" }));
		submit();
		expect(screen.queryByTestId("attempt-estimated-band")).toBeNull();
	});
});

describe("StudentTakePreview — classify simulation & reset", () => {
	function classifyDraft(): PreviewDraft {
		return {
			...noteDraft(),
			skill: "listening",
			part: "s1",
			type: "classify",
			title: "4.2 Vowel sounds /eɪ/ /ɒ/",
			passage: "",
			intro: "<p>Listen and sort.</p>",
			note: "",
			optionBank: ["/eɪ/\tplace", "/iː/\tsee", "/aɪ/\tmy"],
			items: [
				{
					stem: "say",
					opts: null,
					answer: "A",
					alts: "",
					type: "classify",
				},
				{
					stem: "either",
					opts: null,
					answer: "B",
					alts: "C",
					type: "classify",
				},
			],
		};
	}

	it("grades classify, shows clean column titles + stem in AttemptCompactList, hides IELTS Band, and rotates shuffleSeed on Làm lại", () => {
		open(classifyDraft());

		expect(screen.getByTestId("classify-board")).toBeTruthy();
		const beforeOrder = Array.from(
			screen
				.getByTestId("classify-word-bank")
				.querySelectorAll("[data-question]"),
		).map((el) => el.getAttribute("data-question"));
		expect(beforeOrder).toHaveLength(2);

		// Place say (q=0) into A (/eɪ/) and either (q=1) into C (/aɪ/, alt)
		fireEvent.click(screen.getByTestId("classify-word-chip-0"));
		fireEvent.click(screen.getByTestId("classify-col-place-btn-A"));
		fireEvent.click(screen.getByTestId("classify-word-chip-1"));
		fireEvent.click(screen.getByTestId("classify-col-place-btn-C"));

		submit();

		expect(screen.getByTestId("attempt-correct-count").textContent).toBe("2");
		expect(screen.queryByTestId("attempt-estimated-band")).toBeNull();

		const listText =
			screen.getByTestId("attempt-compact-list").textContent ?? "";
		expect(listText).toContain("say");
		expect(listText).toContain("/eɪ/");
		expect(listText).toContain("either");
		expect(listText).toContain("/iː/ / /aɪ/");
		expect(listText).not.toContain("\t");
		expect(listText).not.toMatch(/\bĐáp án:\s*[A-C]\b/);

		fireEvent.click(screen.getByRole("button", { name: "Làm lại" }));
		expect(screen.getByTestId("classify-word-bank")).toBeTruthy();
		expect(screen.queryByTestId("attempt-correct-count")).toBeNull();
	});
});

describe("StudentTakePreview — màn học viên", () => {
	const writingDraft: PreviewDraft = {
		...noteDraft(),
		skill: "writing",
		part: "task2",
		type: "discuss",
		prompt: "Discuss remote education.",
		items: [],
	};

	it("hiện đúng khung làm bài của học viên, thanh giáo viên nằm ngoài khung đó", () => {
		open(noteDraft());
		const student = screen.getByTestId("student-preview-screen");
		expect(
			student.querySelector('[data-slot="quiz-take-layout"]'),
		).not.toBeNull();
		expect(
			within(student).getByRole("button", { name: "Danh sách bài tập" }),
		).toBeTruthy();
		expect(within(student).queryByText(/Bản xem trước/)).toBeNull();
		expect(
			within(screen.getByTestId("student-preview-bar")).getByText(
				"Bản xem trước — bài làm không được lưu.",
			),
		).toBeTruthy();
	});

	it("đề Writing: viết được, nộp chỉ báo rằng bản xem trước không nộp bài", () => {
		open(writingDraft);
		const essay = within(
			screen.getByTestId("student-preview-screen"),
		).getAllByRole("textbox")[0] as HTMLTextAreaElement;
		fireEvent.change(essay, { target: { value: "My essay text." } });
		expect(essay.value).toBe("My essay text.");
		submit();
		expect(screen.getByText(/Bản xem trước không nộp bài/)).toBeTruthy();
		expect(essay.value).toBe("My essay text.");
	});

	it("đề Speaking: nút nộp khóa với cùng lý do học viên thấy, chọn file không tải lên", () => {
		const { baseElement } = open({
			...noteDraft(),
			skill: "speaking",
			part: "part1",
			type: "hometown",
			items: [],
		});
		for (const button of screen.getAllByRole("button", { name: /Nộp bài/ })) {
			expect((button as HTMLButtonElement).disabled).toBe(true);
		}
		expect(baseElement.innerHTML).toContain(
			"Bạn cần tải file bài nói lên trước khi nộp bài.",
		);
		const input = baseElement.querySelector(
			'input[type="file"]',
		) as HTMLInputElement;
		fireEvent.change(input, {
			target: { files: [new File(["x"], "a.mp3", { type: "audio/mpeg" })] },
		});
		expect(screen.getByText(/Bản xem trước không tải file lên/)).toBeTruthy();
	});

	it("rời khi đang làm dở hỏi lại như học viên, chưa làm gì thì đóng ngay", () => {
		const onClose = vi.fn();
		open(noteDraft(), { onClose });
		const exit = screen.getByRole("button", { name: "Danh sách bài tập" });
		fireEvent.change(screen.getByLabelText("Điền đáp án câu 1"), {
			target: { value: "steel" },
		});
		fireEvent.click(exit);
		expect(screen.getByRole("alertdialog")).toBeTruthy();
		expect(onClose).not.toHaveBeenCalled();
		cleanup();

		open(noteDraft(), { onClose });
		fireEvent.click(screen.getByRole("button", { name: "Danh sách bài tập" }));
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("Esc trong hộp thoại nộp bài chỉ đóng hộp thoại; Esc lần sau mới đóng bản xem trước", () => {
		const onClose = vi.fn();
		open(noteDraft(), { onClose, closeOnEscape: true });
		fireEvent.click(
			screen.getAllByRole("button", { name: "Nộp bài" })[0] as HTMLElement,
		);
		const target = document.activeElement ?? document.body;
		fireEvent.keyDown(target, { key: "Escape" });
		expect(onClose).not.toHaveBeenCalled();
		expect(screen.queryByRole("alertdialog")).toBeNull();
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("Esc khi đang làm dở hỏi lại thay vì bỏ bài", () => {
		const onClose = vi.fn();
		open(noteDraft(), { onClose, closeOnEscape: true });
		const field = screen.getByLabelText("Điền đáp án câu 1");
		fireEvent.change(field, { target: { value: "steel" } });
		fireEvent.keyDown(field, { key: "Escape" });
		expect(onClose).not.toHaveBeenCalled();
		expect(screen.getByRole("alertdialog")).toBeTruthy();
	});

	it("nhường phím cho hộp thoại khác đang mở đè lên", () => {
		const onClose = vi.fn();
		open(noteDraft(), { onClose, closeOnEscape: true });
		const other = document.createElement("div");
		other.setAttribute("role", "dialog");
		document.body.appendChild(other);
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(onClose).not.toHaveBeenCalled();
		other.remove();
	});

	it("nộp thử và làm lại đều đưa màn hình về đầu trang", () => {
		open(noteDraft());
		const student = screen.getByTestId("student-preview-screen");
		student.scrollTop = 400;
		submit();
		expect(student.scrollTop).toBe(0);
		student.scrollTop = 400;
		fireEvent.click(screen.getByRole("button", { name: "Làm lại" }));
		expect(student.scrollTop).toBe(0);
	});

	it("file nghe hỏng ở màn kết quả vẫn thử lại được mà không mất điểm", () => {
		const onRetry = vi.fn();
		open(
			{ ...noteDraft(), skill: "listening", part: "s1", type: "note" },
			{ audio: { src: "/a.mp3", loading: false, error: true, onRetry } },
		);
		submit();
		fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
		expect(onRetry).toHaveBeenCalledTimes(1);
		expect(screen.getByTestId("attempt-correct-count")).toBeTruthy();
	});

	it("Esc không đóng trang xem trước khi không bật closeOnEscape", () => {
		const onClose = vi.fn();
		open(noteDraft(), { onClose });
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(onClose).not.toHaveBeenCalled();
	});

	it("khóa cuộn trang nền và trả lại khi đóng", () => {
		const { unmount } = open(noteDraft());
		expect(document.body.style.overflow).toBe("hidden");
		unmount();
		expect(document.body.style.overflow).toBe("");
	});

	it("collapses preview quiz exit button below sm while keeping teacher bar label visible (#1449)", () => {
		open(noteDraft(), { closeLabel: "Quay lại danh sách" });

		const exitButton = screen.getByTestId("quiz-exit-button");
		expect(exitButton.textContent).toBe("Danh sách bài tập");
		expect(exitButton.className).toContain("relative");
		expect(exitButton.className).toContain("min-h-10");
		expect(exitButton.className).toContain("min-w-10");
		expect(exitButton.className).toContain("px-0");
		expect(exitButton.className).toContain("sm:min-h-9");
		expect(exitButton.className).toContain("sm:min-w-0");
		expect(exitButton.className).toContain("sm:px-3");
		expect(/(?:^|\s)px-3(?:\s|$)/.test(exitButton.className)).toBe(false);
		const labelSpan = exitButton.querySelector("span");
		expect(labelSpan).not.toBeNull();
		expect(labelSpan?.className).toContain("sr-only");
		expect(labelSpan?.className).toContain("sm:not-sr-only");
		expect(labelSpan?.className).toContain("sm:whitespace-nowrap");

		const teacherBar = screen.getByTestId("student-preview-bar");
		const teacherBack = teacherBar.querySelector("button");
		expect(teacherBack?.textContent).toBe("Quay lại danh sách");
		expect(teacherBack?.className).toContain("px-3");
		expect(teacherBack?.querySelector(".sr-only")).toBeNull();
	});
});
