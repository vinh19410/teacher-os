import type { QuizPart } from "@teacher-os/api/lib/quiz-parts";
import { AnnotatableTextSurface } from "@teacher-os/ui/components/quiz/annotatable-text-surface";
import {
	QuizPaper,
	type QuizPaperDetail,
} from "@teacher-os/ui/components/quiz/quiz-paper";
import {
	StudyAnnotationProvider,
	StudyAnnotationToolbar,
} from "@teacher-os/ui/components/quiz/study-annotation-context";
import type { ActiveEvidenceFocus } from "@teacher-os/ui/lib/evidence-highlights";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	it,
	vi,
} from "vitest";

let originalPointerEvent: typeof window.PointerEvent | undefined;

beforeAll(() => {
	originalPointerEvent = window.PointerEvent;
	if (typeof window.PointerEvent === "undefined") {
		class PointerEventPolyfill extends window.MouseEvent {
			pointerId: number;
			pointerType: string;
			isPrimary: boolean;
			constructor(type: string, params: PointerEventInit = {}) {
				super(type, params);
				this.pointerId = params.pointerId ?? 1;
				this.pointerType = params.pointerType ?? "mouse";
				this.isPrimary = params.isPrimary ?? true;
			}
		}
		Object.defineProperty(window, "PointerEvent", {
			configurable: true,
			writable: true,
			value: PointerEventPolyfill,
		});
		Object.defineProperty(globalThis, "PointerEvent", {
			configurable: true,
			writable: true,
			value: PointerEventPolyfill,
		});
	}
});

afterAll(() => {
	Object.defineProperty(window, "PointerEvent", {
		configurable: true,
		writable: true,
		value: originalPointerEvent,
	});
	Object.defineProperty(globalThis, "PointerEvent", {
		configurable: true,
		writable: true,
		value: originalPointerEvent,
	});
});

afterEach(() => {
	cleanup();
	window.getSelection()?.removeAllRanges();
});

function selectTextInNode(node: Node, startOffset: number, endOffset: number) {
	const range = document.createRange();
	range.setStart(node, startOffset);
	range.setEnd(node, endOffset);
	range.getBoundingClientRect = () =>
		({
			top: 200,
			bottom: 220,
			left: 120,
			right: 260,
			width: 140,
			height: 20,
			x: 120,
			y: 200,
			toJSON: () => ({}),
		}) as DOMRect;
	const sel = window.getSelection();
	sel?.removeAllRanges();
	sel?.addRange(range);
	return range;
}

const SAMPLE_DETAIL: QuizPaperDetail = {
	skill: "reading",
	type: "mcq",
	band: "6.5",
	level: "IELTS",
	intro: "<p>Read the passage carefully before answering.</p>",
	prompt: "",
	passage: "<p>Solar energy reduces carbon emissions across urban areas.</p>",
	cueTopic: "",
	cuePoints: "",
	audioName: "",
	hasAudio: false,
	imageUrl: "",
	optionBank: [],
	wordBank: [],
	note: "",
};

const SAMPLE_PARTS: QuizPart[] = [
	{
		id: "part-1",
		label: "Questions 1–4",
		typeId: "mcq",
		source: "group",
		qStart: 1,
		instructionHtml: "<p>Choose the correct answer for each question.</p>",
		questions: [
			{
				q: 0,
				number: 1,
				type: "mcq",
				stem: "What does solar energy reduce in cities?",
				opts: ["Carbon emissions", "Water supply", "Noise pollution"],
			},
			{
				q: 1,
				number: 2,
				type: "cloze",
				stem: "Solar panels generate [___] power.",
				opts: null,
			},
			{
				q: 2,
				number: 3,
				type: "mcq_many",
				answerSet: "grp-1",
				stem: "Choose TWO benefits mentioned in the text.",
				opts: ["Lower bills", "Cleaner air", "More traffic"],
			},
			{
				q: 3,
				number: 4,
				type: "mcq_many",
				answerSet: "grp-1",
				stem: "Choose TWO benefits mentioned in the text.",
				opts: ["Lower bills", "Cleaner air", "More traffic"],
			},
		],
	},
];

function InteractiveQuizHarness() {
	const [answers, setAnswers] = useState<Record<number, string>>({});
	const [essay, setEssay] = useState("");
	const onButtonClick = vi.fn();

	return (
		<StudyAnnotationProvider mode="edit">
			<StudyAnnotationToolbar />
			<QuizPaper
				detail={SAMPLE_DETAIL}
				parts={SAMPLE_PARTS}
				answers={answers}
				onAnswer={(q, val) => setAnswers((prev) => ({ ...prev, [q]: val }))}
				currentQuestion={null}
				writingSection={{
					part: "task2",
					type: "essay",
					prompt: "<p>Summarize your view.</p>",
				}}
				essay={essay}
				onEssayChange={setEssay}
			/>
			<div className="mt-2">
				<label htmlFor="extra-select">Extra select</label>
				<select id="extra-select" data-testid="extra-select" defaultValue="">
					<option value="">Pick</option>
					<option value="A">Option A</option>
				</select>
				<button
					type="button"
					data-testid="extra-action-btn"
					onClick={onButtonClick}
				>
					Extra Button
				</button>
			</div>
		</StudyAnnotationProvider>
	);
}

describe("StudyAnnotationProvider, StudyAnnotationToolbar & AnnotatableTextSurface (STORY-3.2a)", () => {
	it("supports Highlighter Pen Mode (instant highlight + color swatch + eraser + clear all) across passage and QuizPaper questions", () => {
		const { container } = render(<InteractiveQuizHarness />);

		// Turn Highlighter Pen Mode ON and select green color
		const penToggle = screen.getByTestId("highlighter-pen-toggle");
		expect(penToggle.getAttribute("aria-pressed")).toBe("false");
		fireEvent.click(penToggle);
		expect(penToggle.getAttribute("aria-pressed")).toBe("true");
		for (const color of ["yellow", "green", "pink", "blue"] as const) {
			const swatchBtn = screen.getByTestId(`highlighter-color-${color}`);
			expect(swatchBtn.className).toContain("size-7");
			expect(swatchBtn.className).not.toContain("opacity-80");
			expect(swatchBtn.className).not.toContain("scale-110");
			const dot = swatchBtn.querySelector('span[aria-hidden="true"]');
			expect(dot).not.toBeNull();
			expect(dot?.className).toContain("size-5");
		}
		fireEvent.click(screen.getByTestId("highlighter-color-green"));
		expect(
			screen
				.getByTestId("highlighter-color-green")
				.querySelector('span[aria-hidden="true"]')?.className,
		).toContain("scale-110");

		// Drag-select on question 1 stem -> instantly highlights in green without opening floating toolbar
		const q0StemSurface = container.querySelector(
			'[data-surface-id="q-0-stem"]',
		) as HTMLElement;
		expect(q0StemSurface).toBeTruthy();
		const textNode = q0StemSurface.firstChild as Node;
		selectTextInNode(textNode, 10, 22); // "solar energy"
		fireEvent.pointerDown(q0StemSurface, { button: 0 });
		fireEvent.pointerUp(window, { button: 0 });

		const qMarks = q0StemSurface.querySelectorAll("mark.reading-hl");
		expect(qMarks).toHaveLength(1);
		expect(qMarks[0]?.textContent).toBe("solar energy");
		expect(qMarks[0]?.getAttribute("data-hl-color")).toBe("green");
		expect(
			screen.queryByRole("toolbar", { name: "Công cụ bài đọc" }),
		).toBeNull();
		expect(screen.getByTestId("study-annotation-count").textContent).toContain(
			"1 tô sáng",
		);

		// Also highlight on passage surface in pink
		fireEvent.click(screen.getByTestId("highlighter-color-pink"));
		const passageSurface = container.querySelector(
			'[data-surface-id="passage"]',
		) as HTMLElement;
		const pText = passageSurface.querySelector("p")?.firstChild as Node;
		selectTextInNode(pText, 0, 12); // "Solar energy"
		fireEvent.pointerDown(passageSurface, { button: 0 });
		fireEvent.pointerUp(window, { button: 0 });
		expect(
			passageSurface.querySelector('mark.reading-hl[data-hl-color="pink"]')
				?.textContent,
		).toBe("Solar energy");
		expect(screen.getByTestId("study-annotation-count").textContent).toContain(
			"2 tô sáng",
		);

		// Switch to Eraser tool and click mark to erase it
		fireEvent.click(screen.getByTestId("highlighter-eraser-toggle"));
		fireEvent.click(qMarks[0] as HTMLElement);
		expect(q0StemSurface.querySelectorAll("mark.reading-hl")).toHaveLength(0);
		expect(screen.getByTestId("study-annotation-count").textContent).toContain(
			"1 tô sáng",
		);

		// Clear all via sticky toolbar confirmation
		fireEvent.click(screen.getByTestId("study-clear-all-button"));
		const confirmClearBtn = screen.getByTestId("study-clear-all-confirm");
		expect(confirmClearBtn.className).toContain("min-h-6");
		const cancelClearBtn = screen.getByRole("button", { name: "Huỷ" });
		expect(cancelClearBtn.className).toContain("min-h-6");
		fireEvent.click(confirmClearBtn);
		expect(passageSurface.querySelectorAll("mark.reading-hl")).toHaveLength(0);
		expect(screen.queryByTestId("study-annotation-count")).toBeNull();
	});

	it("NEVER blocks radio, checkbox, input, select, textarea, button, or label clicks when Highlighter Pen Mode is ON", () => {
		const { container } = render(<InteractiveQuizHarness />);

		// Activate Highlighter Pen Mode
		fireEvent.click(screen.getByTestId("highlighter-pen-toggle"));
		expect(
			screen.getByTestId("highlighter-pen-toggle").getAttribute("aria-pressed"),
		).toBe("true");

		// Pre-highlight text inside MCQ option A label using Pen Mode drag
		const optASurface = container.querySelector(
			'[data-surface-id="q-0-opt-A"]',
		) as HTMLElement;
		selectTextInNode(optASurface.firstChild as Node, 0, 6); // "Carbon"
		fireEvent.pointerDown(optASurface, { button: 0 });
		fireEvent.pointerUp(window, { button: 0 });
		const optMark = optASurface.querySelector("mark.reading-hl") as HTMLElement;
		expect(optMark).toBeTruthy();

		// 1. Drag-highlighting inside option A label did NOT accidentally flip radio A,
		//    and a normal click afterwards (pointerDown + click on the highlighted mark) selects radio A!
		const radioA = container.querySelector(
			'input[type="radio"][name="quiz-q-0"][value="A"]',
		) as HTMLInputElement;
		expect(radioA.checked).toBe(false);
		fireEvent.pointerDown(optMark, { button: 0 });
		fireEvent.pointerUp(window, { button: 0 });
		fireEvent.click(optMark);
		expect(radioA.checked).toBe(true);

		// Also clicking another radio directly works
		const radioB = container.querySelector(
			'input[type="radio"][name="quiz-q-0"][value="B"]',
		) as HTMLInputElement;
		fireEvent.click(radioB);
		expect(radioB.checked).toBe(true);

		// 2. Typing into cloze <input> works
		const clozeInput = screen.getByLabelText(
			"Điền đáp án câu 2",
		) as HTMLInputElement;
		fireEvent.pointerDown(clozeInput, { button: 0 });
		fireEvent.change(clozeInput, { target: { value: "clean" } });
		expect(clozeInput.value).toBe("clean");

		// 3. Clicking checkbox in mcq_many works
		const checkboxA = screen.getByLabelText(
			"Questions 3–4 lựa chọn A",
		) as HTMLInputElement;
		fireEvent.click(checkboxA);
		expect(checkboxA.checked).toBe(true);

		// 4. Typing into <textarea> works
		const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
		fireEvent.change(textarea, { target: { value: "Solar power is clean." } });
		expect(textarea.value).toBe("Solar power is clean.");

		// 5. Changing <select> works
		const selectEl = screen.getByTestId("extra-select") as HTMLSelectElement;
		fireEvent.change(selectEl, { target: { value: "A" } });
		expect(selectEl.value).toBe("A");

		// 6. Clicking <button> works without triggering annotation toolbar
		const extraBtn = screen.getByTestId("extra-action-btn");
		fireEvent.pointerDown(extraBtn, { button: 0 });
		fireEvent.click(extraBtn);
		expect(
			screen.queryByRole("toolbar", { name: "Công cụ bài đọc" }),
		).toBeNull();
	});

	it("coexists safely with AI evidence highlights (#1245) in QuizPaper review mode without corrupting DOM or answers", () => {
		const activeEvidence: ActiveEvidenceFocus = {
			id: "ev-question-q0-r0",
			source: "question",
			questionIndex: 0,
			quote: "solar energy",
			scrollSeq: 1,
		};

		const { container } = render(
			<StudyAnnotationProvider
				mode="readonly"
				initialSurfaces={{
					passage: [
						{ id: "st-p1", start: 0, end: 12, note: "Student passage note" },
					],
					"q-0-stem": [
						{
							id: "st-q0",
							start: 10,
							end: 22,
							note: "Student question note",
							color: "blue",
						},
					],
				}}
			>
				<QuizPaper
					detail={SAMPLE_DETAIL}
					parts={[SAMPLE_PARTS[0] as QuizPart]}
					answers={{ 0: "A", 1: "clean", 2: "A", 3: "B" }}
					onAnswer={() => undefined}
					currentQuestion={0}
					mode="review"
					activeEvidence={activeEvidence}
					passageEvidenceTargets={[
						{
							id: "ev-passage-q0-r0",
							questionIndex: 0,
							questionNumber: 1,
							quote: "Solar energy reduces",
							source: "passage",
						},
					]}
					review={{
						0: {
							verdict: "correct",
							key: "A",
							alts: "",
							answer: "A",
							note: "",
							explanation:
								'Câu hỏi hỏi về "solar energy" khớp với "Solar energy reduces".',
							explanationRefs: [
								{ source: "question", quote: "solar energy" },
								{ source: "passage", quote: "Solar energy reduces" },
							],
						},
					}}
				/>
			</StudyAnnotationProvider>,
		);

		// Passage has BOTH student highlight + AI evidence overlap AND AI-only trailing evidence
		const passageSurface = container.querySelector(
			'[data-surface-id="passage"]',
		) as HTMLElement;
		const passageOverlap = passageSurface.querySelector(
			'mark.reading-hl[data-evidence-overlap="true"]',
		);
		expect(passageOverlap?.textContent).toBe("Solar energy");
		expect(passageOverlap?.getAttribute("data-evidence-ids")).toBe(
			"ev-passage-q0-r0",
		);
		const passageEvidenceOnly =
			passageSurface.querySelector("mark.evidence-hl");
		expect(passageEvidenceOnly?.textContent).toBe(" reduces");

		// Question 1 stem has student blue highlight overlapping active AI evidence highlight
		const q0Surface = container.querySelector(
			'[data-surface-id="q-0-stem"]',
		) as HTMLElement;
		const q0Overlap = q0Surface.querySelector(
			'mark.reading-hl[data-evidence-overlap="true"]',
		);
		expect(q0Overlap?.textContent).toBe("solar energy");
		expect(q0Overlap?.getAttribute("data-hl-color")).toBe("blue");
		expect(q0Overlap?.getAttribute("data-evidence-ids")).toBe(
			"ev-question-q0-r0",
		);
		expect(q0Overlap?.getAttribute("data-active")).toBe("true");

		// Standalone AnnotatableTextSurface without provider still renders evidence cleanly
		const { container: standalone } = render(
			<AnnotatableTextSurface
				variant="compact"
				surfaceId="standalone-q"
				text="Solar energy reduces carbon."
				evidenceHighlights={[
					{
						id: "ev-question-q9-r0",
						questionIndex: 9,
						questionNumber: 10,
						quote: "Solar energy",
						source: "question",
					},
				]}
			/>,
		);
		expect(standalone.querySelector("mark.evidence-hl")?.textContent).toBe(
			"Solar energy",
		);
	});
});
