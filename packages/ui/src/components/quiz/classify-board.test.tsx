// @vitest-environment jsdom

import { parseClassifyColumns } from "@teacher-os/api/lib/classify";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	ClassifyBoard,
	type ClassifyBoardQuestion,
	QuizClassifyBoard,
} from "./classify-board";

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const VOWEL_COLUMNS = parseClassifyColumns([
	"/eɪ/\tplace",
	"/ɒ/\thot",
	"/ɪ/\tquick",
	"/ʌ/\tup",
]);

const VOWEL_QUESTIONS: ClassifyBoardQuestion[] = [
	{ q: 0, number: 1, stem: "built" },
	{ q: 1, number: 2, stem: "hundreds" },
	{ q: 2, number: 3, stem: "long" },
	{ q: 3, number: 4, stem: "say" },
	{ q: 4, number: 5, stem: "under" },
	{ q: 5, number: 6, stem: "space" },
	{ q: 6, number: 7, stem: "rock" },
	{ q: 7, number: 8, stem: "bridge" },
	{ q: 8, number: 9, stem: "lunch" },
	{ q: 9, number: 10, stem: "strange" },
];

function createDataTransfer() {
	const store = new Map<string, string>();
	return {
		effectAllowed: "none",
		dropEffect: "none",
		setData: (type: string, value: string) => {
			store.set(type, value);
		},
		getData: (type: string) => store.get(type) ?? "",
	};
}

function TakeHarness({
	columns = VOWEL_COLUMNS,
	questions = VOWEL_QUESTIONS,
	initialAnswers = {} as Record<number, string>,
	shuffleSeed = "attempt-vowel-1",
	currentQuestion = null as number | null,
	disabled = false,
	onAnswerSpy,
}: {
	columns?: typeof VOWEL_COLUMNS;
	questions?: ClassifyBoardQuestion[];
	initialAnswers?: Record<number, string>;
	shuffleSeed?: string;
	currentQuestion?: number | null;
	disabled?: boolean;
	onAnswerSpy?: (q: number, value: string) => void;
}) {
	const [answers, setAnswers] =
		useState<Record<number, string>>(initialAnswers);
	return (
		<div>
			<QuizClassifyBoard
				mode="take"
				columns={columns}
				questions={questions}
				answers={answers}
				shuffleSeed={shuffleSeed}
				currentQuestion={currentQuestion}
				disabled={disabled}
				onAnswer={(q, value) => {
					onAnswerSpy?.(q, value);
					setAnswers((prev) => ({ ...prev, [q]: value }));
				}}
			/>
			<pre data-testid="answers-out">{JSON.stringify(answers)}</pre>
		</div>
	);
}

describe("QuizClassifyBoard — Take Mode", () => {
	it("exports QuizClassifyBoard and ClassifyBoard alias with deterministic anti-identity shuffle and anti-spoiler layout", () => {
		expect(ClassifyBoard).toBe(QuizClassifyBoard);
		const { getByTestId, queryByTestId, container } = render(<TakeHarness />);

		const wordBank = getByTestId("classify-word-bank");
		const chips = within(wordBank).getAllByTestId(/^classify-word-chip-/);
		const renderedOrder = chips.map((el) =>
			Number(el.getAttribute("data-question")),
		);
		expect(renderedOrder).toHaveLength(10);
		expect(renderedOrder).not.toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

		// Design v2 Word Bank border & mobile sticky when >= 4 unplaced
		expect(wordBank.className).toContain("border-dashed");
		expect(wordBank.className).toContain("border-input");
		expect(wordBank.className).toContain("bg-muted/30");
		expect(wordBank.className).toContain("sticky");
		expect(wordBank.className).toContain("top-14");

		// Reset button hidden when 0 words placed
		expect(queryByTestId("classify-reset-btn")).toBeNull();
		// Selection banner hidden initially
		expect(queryByTestId("classify-selection-banner")).toBeNull();

		// Anti-spoiler: uniform items-stretch, equal min-h dropzones, no 0/3, no #1..#10
		const grid = getByTestId("classify-columns");
		expect(grid.className).toContain("items-stretch");
		expect(grid.className).toContain("@[700px]:grid-cols-4");
		expect(container.textContent).not.toContain("0/3");
		expect(container.textContent).not.toContain("#1");

		// Static examples & IPA typography
		for (const col of VOWEL_COLUMNS) {
			const header = getByTestId(`classify-col-header-${col.label}`);
			expect(header.className).toContain("bg-primary");
			expect(header.className).toContain("dark:bg-secondary");
			expect(header.className).toContain("dark:border-t-primary");
			const titleSpan = header.querySelector("span");
			expect(titleSpan?.className).toContain("font-sans");
			expect(titleSpan?.className).not.toContain("uppercase");
			expect(titleSpan?.className).not.toContain("font-mono");

			const example = getByTestId(`classify-col-example-${col.label}`);
			expect(example.getAttribute("draggable")).toBe("false");
			expect(example.getAttribute("tabindex")).toBeNull();
			expect(within(example).queryByRole("button")).toBeNull();
			expect(example.textContent).toContain("Ví dụ");

			const dropzone = getByTestId(`classify-col-dropzone-${col.label}`);
			expect(dropzone.className).toContain("min-h-[144px]");
			expect(dropzone.className).toContain("sm:min-h-[168px]");
		}
	});

	it("shows temporary #k badge only on navigator-focused question and renders XSS strings literally", () => {
		const xssColumns = parseClassifyColumns([
			"<script>alert(1)</script>\t<img src=x onerror=alert(1)>",
			"<b>Noun</b>",
		]);
		const xssQuestions: ClassifyBoardQuestion[] = [
			{ q: 0, number: 1, stem: "<script>xss()</script>" },
			{ q: 1, number: 2, stem: "normal" },
		];
		const { container, getByTestId } = render(
			<TakeHarness
				columns={xssColumns}
				questions={xssQuestions}
				currentQuestion={1}
			/>,
		);

		expect(container.querySelector("script")).toBeNull();
		expect(container.querySelector("img")).toBeNull();
		expect(getByTestId("classify-col-header-A").textContent).toContain(
			"<script>alert(1)</script>",
		);
		expect(getByTestId("classify-word-chip-1").textContent).toContain("#2");
		expect(getByTestId("classify-word-chip-0").textContent).not.toContain("#1");
		// < 4 questions => mobile sticky disabled
		expect(getByTestId("classify-word-bank").className).not.toContain("sticky");
	});

	it("supports 3-way HTML5 Drag & Drop (Word Bank -> Col, Col -> Col, Col -> Word Bank) with dragEnterCount anti-flicker", () => {
		const onAnswerSpy = vi.fn();
		const { getByTestId } = render(<TakeHarness onAnswerSpy={onAnswerSpy} />);

		const dt = createDataTransfer();
		const chip3 = getByTestId("classify-word-chip-3");
		const dropA = getByTestId("classify-col-dropzone-A");
		const dropB = getByTestId("classify-col-dropzone-B");
		const bank = getByTestId("classify-word-bank");

		// 1. Word Bank -> Col A
		fireEvent.dragStart(chip3, { dataTransfer: dt });
		expect(dt.getData("application/x-classify-q")).toBe("3");
		expect(dt.getData("text/plain")).toBe("3");

		fireEvent.dragEnter(dropA, { dataTransfer: dt });
		fireEvent.dragEnter(dropA, { dataTransfer: dt });
		fireEvent.dragLeave(dropA); // count 2 -> 1 still highlighted
		expect(getByTestId("classify-col-A").className).toContain(
			"ring-primary/30",
		);
		fireEvent.dragOver(dropA, { dataTransfer: dt });
		fireEvent.drop(dropA, { dataTransfer: dt });
		expect(onAnswerSpy).toHaveBeenLastCalledWith(3, "A");
		expect(
			within(getByTestId("classify-col-dropzone-A")).getByTestId(
				"classify-word-chip-3",
			),
		).toBeTruthy();

		// 2. Col A -> Col B (test draggingQRef fallback when dataTransfer is empty!)
		const placedChip3 = getByTestId("classify-word-chip-3");
		const emptyDt = {
			effectAllowed: "none",
			dropEffect: "none",
			setData: vi.fn(),
			getData: () => "",
		};
		fireEvent.dragStart(placedChip3, { dataTransfer: emptyDt });
		fireEvent.dragOver(dropB, { dataTransfer: emptyDt });
		fireEvent.drop(dropB, { dataTransfer: emptyDt });
		expect(onAnswerSpy).toHaveBeenLastCalledWith(3, "B");
		expect(
			within(getByTestId("classify-col-dropzone-B")).getByTestId(
				"classify-word-chip-3",
			),
		).toBeTruthy();

		// 3. Col B -> Word Bank
		const movedChip3 = getByTestId("classify-word-chip-3");
		fireEvent.dragStart(movedChip3, { dataTransfer: dt });
		fireEvent.dragOver(bank, { dataTransfer: dt });
		fireEvent.drop(bank, { dataTransfer: dt });
		expect(onAnswerSpy).toHaveBeenLastCalledWith(3, "");
		expect(
			within(getByTestId("classify-word-bank")).getByTestId(
				"classify-word-chip-3",
			),
		).toBeTruthy();
	});

	it("supports Click/Tap-to-place, sibling remove button (no nested <button>), and Reset with confirm threshold >= 3", () => {
		const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
		const { container, getByTestId, queryByTestId } = render(<TakeHarness />);

		// Tap chip -> selection banner + place buttons
		const chip0 = getByTestId("classify-word-chip-0");
		fireEvent.click(chip0);
		expect(chip0.getAttribute("data-selected")).toBe("true");
		expect(getByTestId("classify-selection-banner").textContent).toContain(
			"built",
		);
		const placeBtnC = getByTestId("classify-col-place-btn-C");
		expect(placeBtnC.textContent).toContain("built");
		expect(placeBtnC.textContent).toContain("/ɪ/");

		// Place into C
		fireEvent.click(placeBtnC);
		expect(queryByTestId("classify-selection-banner")).toBeNull();
		expect(
			within(getByTestId("classify-col-C")).getByTestId("classify-word-chip-0"),
		).toBeTruthy();

		// DOM clean: zero nested <button> inside <button>
		expect(container.querySelectorAll("button button")).toHaveLength(0);

		// Click chip inside column C -> click Word Bank return button
		fireEvent.click(getByTestId("classify-word-chip-0"));
		expect(getByTestId("classify-selection-banner").textContent).toContain(
			"Đang chuyển “built”",
		);
		fireEvent.click(
			within(getByTestId("classify-word-bank")).getByRole("button", {
				name: /Trả “built” về ngân hàng từ/,
			}),
		);
		expect(
			within(getByTestId("classify-word-bank")).getByTestId(
				"classify-word-chip-0",
			),
		).toBeTruthy();

		// Place 2 items and click Reset -> no confirm (< 3)
		fireEvent.click(getByTestId("classify-word-chip-0"));
		fireEvent.click(getByTestId("classify-col-place-btn-C"));
		fireEvent.click(getByTestId("classify-word-chip-2"));
		fireEvent.click(getByTestId("classify-col-place-btn-B"));
		expect(confirmSpy).not.toHaveBeenCalled();

		// Remove via sibling × button
		fireEvent.click(getByTestId("classify-chip-remove-2"));
		expect(
			within(getByTestId("classify-word-bank")).getByTestId(
				"classify-word-chip-2",
			),
		).toBeTruthy();

		// Reset with 1 item (< 3) -> immediate reset
		fireEvent.click(getByTestId("classify-reset-btn"));
		expect(confirmSpy).not.toHaveBeenCalled();
		expect(queryByTestId("classify-reset-btn")).toBeNull();

		// Place 3 items -> Reset triggers confirm
		for (const [q, col] of [
			[0, "C"],
			[2, "B"],
			[3, "A"],
		] as const) {
			fireEvent.click(getByTestId(`classify-word-chip-${q}`));
			fireEvent.click(getByTestId(`classify-col-place-btn-${col}`));
		}
		fireEvent.click(getByTestId("classify-reset-btn"));
		expect(confirmSpy).toHaveBeenCalledTimes(1);
		expect(queryByTestId("classify-reset-btn")).toBeNull();
	});

	it("supports full Keyboard A11y (Enter/Space, 1..8/a..h, Backspace/Delete, Escape), focus restoration without dropping to body, and single live region", () => {
		const shortCols = VOWEL_COLUMNS.slice(0, 2);
		const twoWords: ClassifyBoardQuestion[] = [
			{ q: 0, number: 1, stem: "say" },
			{ q: 1, number: 2, stem: "hotdog" },
		];
		const { container, getAllByTestId, getByTestId } = render(
			<div>
				<input data-testid="outside-input" />
				<TakeHarness columns={shortCols} questions={twoWords} />
			</div>,
		);

		// Exactly 1 live region
		expect(getAllByTestId("classify-live-region")).toHaveLength(1);

		// External input does NOT trigger 1..8 shortcut even when chip is selected
		const chip0 = getByTestId("classify-word-chip-0");
		chip0.focus();
		fireEvent.keyDown(chip0, { key: "Enter" });
		expect(getByTestId("classify-live-region").textContent).toContain(
			"Đã chọn từ say",
		);
		const outsideInput = getByTestId("outside-input");
		outsideInput.focus();
		fireEvent.keyDown(outsideInput, { key: "1" });
		expect(JSON.parse(getByTestId("answers-out").textContent ?? "{}")).toEqual(
			{},
		);

		// Alt+1 / Ctrl+1 ignored
		chip0.focus();
		fireEvent.keyDown(chip0, { key: "1", ctrlKey: true });
		fireEvent.keyDown(chip0, { key: "1", altKey: true });
		expect(JSON.parse(getByTestId("answers-out").textContent ?? "{}")).toEqual(
			{},
		);

		// Escape cancels selection and keeps focus on chip0
		fireEvent.keyDown(chip0, { key: "Escape" });
		expect(chip0.getAttribute("data-selected")).toBe("false");
		expect(document.activeElement).toBe(chip0);
		expect(getByTestId("classify-live-region").textContent).toContain(
			"Đã bỏ chọn say",
		);

		// Place first word via Space + '1' -> focus moves to remaining word chip 1
		fireEvent.keyDown(chip0, { key: " " });
		fireEvent.keyDown(chip0, { key: "1" });
		expect(getByTestId("classify-live-region").textContent).toContain(
			"Còn 1 từ chưa xếp",
		);
		expect(document.activeElement).toBe(getByTestId("classify-word-chip-1"));

		// Place last word via Enter + 'b' -> Word Bank empties, focus moves to chip 1 inside Col B (NOT document.body)
		const chip1 = getByTestId("classify-word-chip-1");
		fireEvent.keyDown(chip1, { key: "Enter" });
		fireEvent.keyDown(chip1, { key: "b" });
		expect(getByTestId("classify-live-region").textContent).toContain(
			"Đã xếp hết 2 từ",
		);
		expect(document.activeElement).not.toBe(document.body);
		expect(document.activeElement).toBe(getByTestId("classify-word-chip-1"));
		expect(container.textContent).toContain("Đã xếp hết các từ (2/2)");

		// Remove last chip from Col B via Backspace -> Col B empties, focus moves back to chip 1 in Word Bank (NOT document.body)
		fireEvent.keyDown(getByTestId("classify-word-chip-1"), {
			key: "Backspace",
		});
		expect(getByTestId("classify-live-region").textContent).toContain(
			"Đã gỡ hotdog",
		);
		expect(document.activeElement).not.toBe(document.body);
		expect(document.activeElement).toBe(getByTestId("classify-word-chip-1"));
	});

	it("handles adaptive @container grid rules for 5-6, 7-8 columns and long content", () => {
		const sixCols = parseClassifyColumns(["A", "B", "C", "D", "E", "F"]);
		const { getByTestId, unmount } = render(
			<TakeHarness columns={sixCols} questions={[{ q: 0, stem: "word" }]} />,
		);
		expect(getByTestId("classify-columns").className).toContain(
			"@[700px]:grid-cols-3",
		);
		unmount();

		const eightCols = parseClassifyColumns([
			"A",
			"B",
			"C",
			"D",
			"E",
			"F",
			"G",
			"H",
		]);
		const r8 = render(
			<TakeHarness columns={eightCols} questions={[{ q: 0, stem: "word" }]} />,
		);
		expect(r8.getByTestId("classify-columns").className).toContain(
			"@[700px]:grid-cols-4",
		);
		r8.unmount();

		const longCols = parseClassifyColumns([
			"Short category",
			"Countable and Uncountable Nouns Long Header",
		]);
		const rLong = render(
			<TakeHarness columns={longCols} questions={[{ q: 0, stem: "word" }]} />,
		);
		// Long content drops @[330px]:grid-cols-2 so 375px stays 1 column
		expect(rLong.getByTestId("classify-columns").className).not.toContain(
			"@[330px]:grid-cols-2",
		);
	});
});

describe("QuizClassifyBoard — Review Mode", () => {
	const reviewQuestions: ClassifyBoardQuestion[] = [
		{
			q: 0,
			number: 1,
			stem: "built",
			key: "C",
			alts: "",
			verdict: "correct",
		},
		{
			q: 1,
			number: 2,
			stem: "under",
			key: "D",
			alts: "",
			verdict: "wrong",
			explanation: "<p>Short vowel /ʌ/ in <em>under</em>.</p>",
			explanationRefs: [{ source: "transcript", quote: "under" }],
		},
		{
			q: 2,
			number: 3,
			stem: "strange",
			key: "A",
			alts: "C",
			verdict: "skipped",
		},
	];

	it("renders verdict chips, correction pills clean of \\t, skipped strip, tabs, and explanations with evidence callback", () => {
		const onEvidenceClick = vi.fn();
		const { container, getByRole, getByTestId, queryAllByTestId } = render(
			<QuizClassifyBoard
				mode="review"
				columns={VOWEL_COLUMNS}
				questions={reviewQuestions}
				answers={{ 0: "C", 1: "B", 2: "" }}
				shuffleSeed="review-1"
				onEvidenceClick={onEvidenceClick}
			/>,
		);

		// No raw tab characters anywhere
		expect(container.textContent).not.toContain("\t");
		// No remove buttons and all chips non-draggable
		expect(queryAllByTestId(/^classify-chip-remove-/)).toHaveLength(0);
		for (const chip of queryAllByTestId(/^classify-word-chip-/)) {
			expect(chip.getAttribute("draggable")).toBe("false");
		}

		// Summary counts + student tab label
		const summary = getByTestId("classify-review-summary");
		expect(summary.textContent).toContain("Đúng 1");
		expect(summary.textContent).toContain("Sai 1");
		expect(summary.textContent).toContain("Bỏ qua 1");
		expect(getByRole("tab", { name: "Bài làm của bạn" })).toBeTruthy();

		// Skipped strip
		const skippedBox = getByTestId("classify-review-skipped");
		expect(skippedBox.textContent).toContain("Từ chưa xếp (1)");
		expect(skippedBox.textContent).toContain("strange");
		expect(skippedBox.textContent).toContain("→ /eɪ/ / /ɪ/");

		// Wrong chip inside Col B shows strikethrough + correction pill → /ʌ/
		const colB = getByTestId("classify-col-B");
		const wrongChip = within(colB).getByTestId("classify-word-chip-1");
		expect(wrongChip.getAttribute("data-verdict")).toBe("wrong");
		expect(wrongChip.className).toContain("bg-verdict-wrong-soft");
		expect(wrongChip.textContent).toContain("→ /ʌ/");

		// Correct chip inside Col C
		const correctChip = within(getByTestId("classify-col-C")).getByTestId(
			"classify-word-chip-0",
		);
		expect(correctChip.getAttribute("data-verdict")).toBe("correct");
		expect(correctChip.className).toContain("bg-verdict-correct-soft");

		// Switch to "Đáp án chuẩn" tab -> groups all 3 words into key columns & hides skipped strip
		fireEvent.click(getByRole("tab", { name: "Đáp án chuẩn" }));
		expect(
			within(getByTestId("classify-col-A")).getByTestId("classify-word-chip-2"),
		).toBeTruthy();
		expect(
			within(getByTestId("classify-col-D")).getByTestId("classify-word-chip-1"),
		).toBeTruthy();
		expect(getByTestId("classify-col-D").textContent).toContain(
			"từng xếp ở /ɒ/",
		);

		// Explanations disclosure + evidence callback
		const expBlock = getByTestId("classify-review-explanations");
		expect(expBlock.textContent).toContain("2. under");
		expect(expBlock.textContent).toContain("Đáp án: /ʌ/");
		fireEvent.click(getByTestId("quiz-review-evidence-ref"));
		expect(onEvidenceClick).toHaveBeenCalledWith(
			expect.objectContaining({
				source: "transcript",
				questionIndex: 1,
				quote: "under",
			}),
		);
	});

	it("hides classify-review-skipped when 0 skipped and uses teacher tab label when perspective='teacher'", () => {
		const { getByRole, queryByTestId } = render(
			<QuizClassifyBoard
				mode="review"
				perspective="teacher"
				columns={VOWEL_COLUMNS}
				questions={reviewQuestions.slice(0, 1)}
				answers={{ 0: "C" }}
				shuffleSeed="teacher-review"
			/>,
		);

		expect(queryByTestId("classify-review-skipped")).toBeNull();
		expect(queryByTestId("classify-review-explanations")).toBeNull();
		expect(getByRole("tab", { name: "Bài làm của học viên" })).toBeTruthy();
	});
});
