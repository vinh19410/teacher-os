import type { DictionaryLookupResponse } from "@teacher-os/api/contracts";
import type { QuizPart } from "@teacher-os/api/lib/quiz-parts";
import {
	QUICK_DICTIONARY_LOCKED_REASON_PLACEMENT,
	QUICK_DICTIONARY_LOCKED_REASON_TIMED,
	QuickDictionaryPopover,
	type QuickDictionaryPopoverRequest,
	QuickDictionaryStatusControl,
	resolveQuickDictionaryPolicy,
} from "@teacher-os/ui/components/quiz/quick-dictionary-popover";
import {
	QuizPaper,
	type QuizPaperDetail,
} from "@teacher-os/ui/components/quiz/quiz-paper";
import {
	StudyAnnotationProvider,
	StudyAnnotationToolbar,
} from "@teacher-os/ui/components/quiz/study-annotation-context";
import { claimAudioPlayback } from "@teacher-os/ui/lib/audio-playback-coordinator";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
	cleanup();
	window.getSelection()?.removeAllRanges();
});

const LISTENING_DETAIL: QuizPaperDetail = {
	skill: "listening",
	type: "mcq",
	band: "6.5",
	level: "IELTS",
	intro: "<p>Listen carefully to the conversation.</p>",
	prompt: "",
	passage: "",
	cueTopic: "",
	cuePoints: "",
	audioName: "section1.mp3",
	hasAudio: true,
	imageUrl: "",
	optionBank: [],
	wordBank: [],
	note: "",
};

const LISTENING_PARTS: QuizPart[] = [
	{
		id: "l-part-1",
		label: "Questions 1–1",
		typeId: "mcq",
		source: "group",
		qStart: 1,
		instructionHtml: "<p>Choose the correct letter, A, B or C.</p>",
		questions: [
			{
				q: 0,
				number: 1,
				type: "mcq",
				stem: "Why did the speaker choose a resilient bike frame?",
				opts: ["Durability", "Low price", "Bright color"],
			},
		],
	},
];

function ListeningDictionaryHarness({
	lookupWord,
	createAudio,
	timeLimitSeconds = null,
	mode = "take",
	transcript,
}: {
	lookupWord: (word: string) => Promise<DictionaryLookupResponse>;
	createAudio?: (src: string) => HTMLAudioElement;
	timeLimitSeconds?: number | null;
	mode?: "take" | "review";
	transcript?: string;
}) {
	const [answers, setAnswers] = useState<Record<number, string>>({});
	const [req, setReq] = useState<QuickDictionaryPopoverRequest | null>(null);
	const seqRef = useRef(0);
	const policy = resolveQuickDictionaryPolicy({ mode, timeLimitSeconds });

	const handleLookup = (word: string, anchorRect?: DOMRect | null) => {
		seqRef.current += 1;
		setReq({ word, anchorRect: anchorRect ?? null, seq: seqRef.current });
	};

	return (
		<StudyAnnotationProvider
			mode={mode === "take" ? "edit" : "readonly"}
			dictionaryPolicy={policy}
			onLookupWord={policy === "enabled" ? handleLookup : undefined}
		>
			<StudyAnnotationToolbar
				rightSlot={
					<QuickDictionaryStatusControl
						policy={policy}
						onLookupWord={policy === "enabled" ? handleLookup : undefined}
					/>
				}
			/>
			<QuizPaper
				detail={LISTENING_DETAIL}
				parts={LISTENING_PARTS}
				answers={answers}
				onAnswer={(q, val) => setAnswers((prev) => ({ ...prev, [q]: val }))}
				currentQuestion={null}
				mode={mode}
				audioSrc="/api/student/practice/test-1/audio"
				transcript={transcript}
				transcriptEvidenceTargets={
					mode === "review"
						? [
								{
									id: "ev-transcript-q0-r0",
									questionIndex: 0,
									questionNumber: 1,
									quote: "resilient frame lasts for years",
									source: "transcript",
								},
							]
						: undefined
				}
			/>
			{policy === "enabled" && (
				<QuickDictionaryPopover
					request={req}
					onClose={() => setReq(null)}
					lookupWord={lookupWord}
					createAudio={createAudio}
				/>
			)}
		</StudyAnnotationProvider>
	);
}

describe("Quick Dictionary Policy, Portal Popover & Listening Annotation (STORY-3.2b)", () => {
	it("enforces policy matrix: enabled on untimed practice/homework/review, locked_exam on timed take & PlacementTestRunner", () => {
		expect(
			resolveQuickDictionaryPolicy({ mode: "take", timeLimitSeconds: null }),
		).toBe("enabled");
		expect(
			resolveQuickDictionaryPolicy({
				mode: "take",
				timeLimitSeconds: undefined,
			}),
		).toBe("enabled");
		expect(
			resolveQuickDictionaryPolicy({ mode: "review", timeLimitSeconds: 1800 }),
		).toBe("enabled");
		expect(
			resolveQuickDictionaryPolicy({ mode: "take", timeLimitSeconds: 1200 }),
		).toBe("locked_exam");
		expect(
			resolveQuickDictionaryPolicy({
				mode: "take",
				timeLimitSeconds: null,
				isPlacementTest: true,
			}),
		).toBe("locked_exam");
		expect(
			resolveQuickDictionaryPolicy({
				mode: "review",
				isPlacementTest: true,
			}),
		).toBe("locked_exam");
	});

	it("renders locked badge + tooltip explanation in timed exam & placement mode without calling lookup API", () => {
		const lookupSpy = vi.fn();
		const { rerender } = render(
			<ListeningDictionaryHarness
				lookupWord={lookupSpy}
				timeLimitSeconds={1800}
				mode="take"
			/>,
		);

		const locked = screen.getByTestId("quick-dictionary-locked");
		expect(locked.textContent).toContain("Từ điển đã khóa");
		const describedBy = locked.getAttribute("aria-describedby");
		expect(describedBy).toBeTruthy();
		expect(document.getElementById(describedBy ?? "")?.textContent).toBe(
			QUICK_DICTIONARY_LOCKED_REASON_TIMED,
		);
		expect(screen.queryByTestId("quick-dictionary-input")).toBeNull();
		expect(lookupSpy).not.toHaveBeenCalled();

		rerender(
			<QuickDictionaryStatusControl
				policy="locked_exam"
				lockedReason={QUICK_DICTIONARY_LOCKED_REASON_PLACEMENT}
			/>,
		);
		const placementLocked = screen.getByTestId("quick-dictionary-locked");
		const placementDescId = placementLocked.getAttribute("aria-describedby");
		expect(document.getElementById(placementDescId ?? "")?.textContent).toBe(
			QUICK_DICTIONARY_LOCKED_REASON_PLACEMENT,
		);
	});

	it("renders QuickDictionaryPopover via Portal without unmounting, resetting, or pausing active Listening <audio> by default, and honors the pause toggle", async () => {
		const speakSpy = vi.fn();
		const cancelSpy = vi.fn();
		const originalSpeech = window.speechSynthesis;
		const originalUtterance = globalThis.SpeechSynthesisUtterance;
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: {
				speak: speakSpy,
				cancel: cancelSpy,
				getVoices: () => [
					{ name: "Albert", lang: "en-US", default: true },
					{ name: "Samantha", lang: "en-US" },
				],
				addEventListener: vi.fn(),
			},
		});
		Object.defineProperty(globalThis, "SpeechSynthesisUtterance", {
			configurable: true,
			value: class FakeUtterance {
				text: string;
				lang = "";
				constructor(text: string) {
					this.text = text;
				}
			},
		});

		try {
			const lookupMock = vi.fn(
				async (word: string): Promise<DictionaryLookupResponse> => ({
					word,
					found: true,
					source: "upstream",
					phonetic: "/rɪˈzɪl.jənt/",
					translation: null,
					meanings: [
						{
							partOfSpeech: "adjective",
							definitions: [
								{ definition: "Able to withstand or recover quickly." },
							],
						},
					],
					examples: [],
					audioUrl: null,
				}),
			);

			render(<ListeningDictionaryHarness lookupWord={lookupMock} />);

			const audioEl = screen.getByTestId(
				"quiz-audio-player",
			) as HTMLAudioElement;
			Object.defineProperty(audioEl, "paused", {
				configurable: true,
				get: () => false,
			});
			audioEl.currentTime = 42;
			const pauseSpy = vi.spyOn(audioEl, "pause").mockImplementation(() => {});

			// Trigger lookup via search input
			fireEvent.change(screen.getByTestId("quick-dictionary-input"), {
				target: { value: "resilient" },
			});
			fireEvent.click(screen.getByTestId("quick-dictionary-submit"));

			await waitFor(() => {
				expect(screen.getByTestId("quick-dictionary-popover")).toBeTruthy();
				expect(screen.getByTestId("dictionary-word-heading").textContent).toBe(
					"resilient",
				);
			});

			// Popover is portaled directly under document.body (outside QuizPaper)
			expect(screen.getByTestId("quick-dictionary-popover").parentElement).toBe(
				document.body,
			);

			// <audio> element was NEVER unmounted or reset
			expect(screen.getByTestId("quiz-audio-player")).toBe(audioEl);
			expect(audioEl.currentTime).toBe(42);

			// Pause toggle is OFF by default -> clicking pronounce uses Web Speech and does NOT pause <audio>
			const pauseToggle = screen.getByTestId(
				"dictionary-pause-audio-toggle",
			) as HTMLInputElement;
			expect(pauseToggle.checked).toBe(false);

			fireEvent.click(screen.getByTestId("dictionary-pronounce-btn"));
			expect(pauseSpy).not.toHaveBeenCalled();
			expect(speakSpy).toHaveBeenCalledTimes(1);
			expect(
				(speakSpy.mock.calls[0]?.[0] as { voice?: { name?: string } })?.voice
					?.name,
			).toBe("Samantha");

			// Turning toggle ON pauses <audio> when pronouncing
			fireEvent.click(pauseToggle);
			expect(pauseToggle.checked).toBe(true);
			fireEvent.click(screen.getByTestId("dictionary-pronounce-btn"));
			expect(pauseSpy).toHaveBeenCalledTimes(1);
			expect(speakSpy).toHaveBeenCalledTimes(2);
		} finally {
			Object.defineProperty(window, "speechSynthesis", {
				configurable: true,
				value: originalSpeech,
			});
			Object.defineProperty(globalThis, "SpeechSynthesisUtterance", {
				configurable: true,
				value: originalUtterance,
			});
		}
	});

	it("wraps Listening questions and review <TranscriptBody /> with AnnotatableTextSurface while preserving AI evidence highlights", () => {
		const lookupMock = vi.fn(
			async (word: string): Promise<DictionaryLookupResponse> => ({
				word,
				found: true,
				source: "vocab_library",
				phonetic: "/rɪˈzɪl.jənt/",
				translation: "bền bỉ",
				meanings: [],
				examples: [],
				audioUrl: "/api/student/dictionary/audio/word-org-1",
			}),
		);

		const { container } = render(
			<ListeningDictionaryHarness
				lookupWord={lookupMock}
				mode="review"
				timeLimitSeconds={1800}
				transcript="Guide: This resilient frame lasts for years on rough trails."
			/>,
		);

		// Review mode always unlocks Quick Dictionary even if original exam was timed
		expect(screen.getByTestId("quick-dictionary-input")).toBeTruthy();

		// TranscriptBody renders annotatable surface + AI evidence highlight + Câu 1 badge
		const transcriptSurface = container.querySelector(
			'[data-surface-id="transcript-t0-p0"]',
		) as HTMLElement;
		expect(transcriptSurface).toBeTruthy();
		expect(
			transcriptSurface.querySelector("mark.evidence-hl")?.textContent,
		).toBe("resilient frame lasts for years");
		expect(
			transcriptSurface.querySelector('[data-testid="evidence-question-badge"]')
				?.textContent,
		).toBe("Câu 1");

		// Listening question stem is also wrapped with compact AnnotatableTextSurface
		expect(
			container.querySelector('[data-surface-id="q-0-stem"]'),
		).toBeTruthy();
	});

	it("renders Wiktionary EN-VI CC BY-SA 4.0 attribution, POS meanings, bilingual examples, and Web Speech fallback without pausing active quiz audio", async () => {
		const speakSpy = vi.fn();
		const cancelSpy = vi.fn();
		const originalSpeech = window.speechSynthesis;
		const originalUtterance = globalThis.SpeechSynthesisUtterance;
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: { speak: speakSpy, cancel: cancelSpy },
		});
		Object.defineProperty(globalThis, "SpeechSynthesisUtterance", {
			configurable: true,
			value: class FakeUtterance {
				text: string;
				lang = "";
				constructor(text: string) {
					this.text = text;
				}
			},
		});

		try {
			const lookupMock = vi.fn(
				async (word: string): Promise<DictionaryLookupResponse> => ({
					word,
					found: true,
					source: "wiktionary_vi",
					phonetic: "/əˈbæn.dən/",
					translation: "từ bỏ; bỏ rơi, ruồng bỏ.",
					meanings: [
						{
							partOfSpeech: "verb",
							definitions: [
								{ definition: "từ bỏ; bỏ rơi, ruồng bỏ." },
								{ definition: "đắm mình vào." },
							],
						},
					],
					examples: [
						{
							en: "to abandon a hope",
							vi: "từ bỏ hy vọng",
						},
					],
					audioUrl: null,
				}),
			);

			render(<ListeningDictionaryHarness lookupWord={lookupMock} />);

			const audioEl = screen.getByTestId(
				"quiz-audio-player",
			) as HTMLAudioElement;
			Object.defineProperty(audioEl, "paused", {
				configurable: true,
				get: () => false,
			});
			const pauseSpy = vi.spyOn(audioEl, "pause").mockImplementation(() => {});

			fireEvent.change(screen.getByTestId("quick-dictionary-input"), {
				target: { value: "abandon" },
			});
			fireEvent.click(screen.getByTestId("quick-dictionary-submit"));

			await waitFor(() => {
				expect(screen.getByTestId("quick-dictionary-popover")).toBeTruthy();
				expect(screen.getByTestId("dictionary-word-heading").textContent).toBe(
					"abandon",
				);
			});

			const popover = screen.getByTestId("quick-dictionary-popover");
			expect(popover.textContent).toContain(
				"Nguồn: Từ điển Anh–Việt (Wiktionary, CC BY-SA 4.0)",
			);
			expect(screen.queryByTestId("dictionary-translation-summary")).toBeNull();
			expect(popover.textContent).toContain("từ bỏ; bỏ rơi, ruồng bỏ.");
			expect(
				popover.textContent?.match(/từ bỏ; bỏ rơi, ruồng bỏ\./g),
			).toHaveLength(1);
			expect(popover.textContent).toContain("verb");

			const examplesBlock = screen.getByTestId("dictionary-examples");
			expect(examplesBlock.textContent).toContain("to abandon a hope");
			expect(examplesBlock.textContent).toContain("từ bỏ hy vọng");

			fireEvent.click(screen.getByTestId("dictionary-pronounce-btn"));
			expect(pauseSpy).not.toHaveBeenCalled();
			expect(speakSpy).toHaveBeenCalledTimes(1);
		} finally {
			Object.defineProperty(window, "speechSynthesis", {
				configurable: true,
				value: originalSpeech,
			});
			Object.defineProperty(globalThis, "SpeechSynthesisUtterance", {
				configurable: true,
				value: originalUtterance,
			});
		}
	});

	it("hides redundant translation summary when duplicated in meanings, and keeps it only when meanings are empty or distinct", async () => {
		const entries: Record<string, DictionaryLookupResponse> = {
			house: {
				word: "house",
				found: true,
				source: "wiktionary_vi",
				phonetic: "/haʊs/",
				translation: "  Đón tiếp (ai) ở nhà;  CHO Ở  ",
				meanings: [
					{
						partOfSpeech: "verb",
						definitions: [
							{ definition: "Đón tiếp (ai) ở nhà; cho ở" },
							{ definition: "Cung cấp nhà ở cho." },
						],
					},
				],
				examples: [],
				audioUrl: null,
			},
			resilient: {
				word: "resilient",
				found: true,
				source: "vocab_library",
				phonetic: "/rɪˈzɪl.jənt/",
				translation: "bền bỉ",
				meanings: [
					{
						partOfSpeech: "adj",
						definitions: [
							{
								definition: "bền bỉ",
								example: "A resilient bike frame.",
							},
						],
					},
				],
				examples: [
					{
						en: "A resilient bike frame.",
						vi: "Khung xe chịu lực rất tốt.",
					},
				],
				audioUrl: "/api/student/dictionary/audio/word-1",
			},
			corruptwithvi: {
				word: "corruptwithvi",
				found: true,
				source: "wiktionary_vi",
				phonetic: null,
				translation: "Nghĩa tiếng Việt hợp lệ.",
				meanings: [],
				examples: [],
				audioUrl: null,
			},
			dwelling: {
				word: "dwelling",
				found: true,
				source: "vocab_library",
				phonetic: "/ˈdwel.ɪŋ/",
				translation: "ngôi nhà",
				meanings: [
					{
						partOfSpeech: "noun",
						definitions: [{ definition: "A building for human habitation." }],
					},
				],
				examples: [],
				audioUrl: null,
			},
		};

		const lookupMock = vi.fn(
			async (word: string): Promise<DictionaryLookupResponse> => {
				const hit = entries[word];
				if (!hit) {
					throw new Error(`Unexpected word: ${word}`);
				}
				return hit;
			},
		);

		const onClose = vi.fn();
		const { rerender } = render(
			<QuickDictionaryPopover
				request={{ word: "house", anchorRect: null, seq: 1 }}
				onClose={onClose}
				lookupWord={lookupMock}
			/>,
		);

		await waitFor(() => {
			expect(screen.getByTestId("dictionary-word-heading").textContent).toBe(
				"house",
			);
		});
		const popover = screen.getByTestId("quick-dictionary-popover");
		expect(screen.queryByTestId("dictionary-translation-summary")).toBeNull();
		expect(
			popover.textContent?.match(/Đón tiếp \(ai\) ở nhà; cho ở/gi),
		).toHaveLength(1);

		rerender(
			<QuickDictionaryPopover
				request={{ word: "resilient", anchorRect: null, seq: 2 }}
				onClose={onClose}
				lookupWord={lookupMock}
			/>,
		);
		await waitFor(() => {
			expect(screen.getByTestId("dictionary-word-heading").textContent).toBe(
				"resilient",
			);
		});
		expect(screen.queryByTestId("dictionary-translation-summary")).toBeNull();
		expect(popover.textContent).toContain("adj");
		expect(popover.textContent?.match(/bền bỉ/g)).toHaveLength(1);

		rerender(
			<QuickDictionaryPopover
				request={{ word: "corruptwithvi", anchorRect: null, seq: 3 }}
				onClose={onClose}
				lookupWord={lookupMock}
			/>,
		);
		await waitFor(() => {
			expect(screen.getByTestId("dictionary-word-heading").textContent).toBe(
				"corruptwithvi",
			);
		});
		expect(
			screen.getByTestId("dictionary-translation-summary").textContent,
		).toBe("Nghĩa tiếng Việt hợp lệ.");

		rerender(
			<QuickDictionaryPopover
				request={{ word: "dwelling", anchorRect: null, seq: 4 }}
				onClose={onClose}
				lookupWord={lookupMock}
			/>,
		);
		await waitFor(() => {
			expect(screen.getByTestId("dictionary-word-heading").textContent).toBe(
				"dwelling",
			);
		});
		expect(
			screen.getByTestId("dictionary-translation-summary").textContent,
		).toBe("ngôi nhà");
		expect(popover.textContent).toContain("A building for human habitation.");
	});

	it("keeps exclusive coordinator claim on TTS fallback when audio error fires before play() rejects", async () => {
		const speakSpy = vi.fn();
		const cancelSpy = vi.fn();
		const originalSpeech = window.speechSynthesis;
		const originalUtterance = globalThis.SpeechSynthesisUtterance;
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: {
				speak: speakSpy,
				cancel: cancelSpy,
				getVoices: () => [{ name: "Samantha", lang: "en-US", default: true }],
			},
		});
		Object.defineProperty(globalThis, "SpeechSynthesisUtterance", {
			configurable: true,
			value: class FakeUtterance {
				text: string;
				lang = "";
				voice: unknown = null;
				onend: (() => void) | null = null;
				onerror: (() => void) | null = null;
				constructor(text: string) {
					this.text = text;
				}
			},
		});

		const listeners = new Map<string, Array<() => void>>();
		const mockAudio = {
			crossOrigin: "",
			preload: "",
			paused: true,
			pause: vi.fn(),
			addEventListener: vi.fn((event: string, cb: () => void) => {
				const list = listeners.get(event) ?? [];
				list.push(cb);
				listeners.set(event, list);
			}),
			play: vi.fn(() => {
				for (const cb of listeners.get("error") ?? []) {
					cb();
				}
				return Promise.reject(
					new DOMException("decode error", "NotSupportedError"),
				);
			}),
		} as unknown as HTMLAudioElement;

		try {
			const lookupMock = vi.fn(
				async (word: string): Promise<DictionaryLookupResponse> => ({
					word,
					found: true,
					source: "vocab_library",
					phonetic: "/rɪˈzɪl.jənt/",
					translation: "bền bỉ",
					meanings: [],
					examples: [],
					audioUrl: "/api/student/dictionary/audio/word-org-1",
				}),
			);

			render(
				<QuickDictionaryPopover
					request={{ word: "resilient", seq: 1 }}
					onClose={vi.fn()}
					lookupWord={lookupMock}
					createAudio={() => mockAudio}
				/>,
			);

			await waitFor(() => {
				expect(screen.getByTestId("dictionary-pronounce-btn")).toBeTruthy();
			});

			fireEvent.click(screen.getByTestId("dictionary-pronounce-btn"));
			await waitFor(() => {
				expect(speakSpy).toHaveBeenCalledTimes(1);
			});

			const cancelCallsBeforeClaim = cancelSpy.mock.calls.length;
			const releaseOther = claimAudioPlayback({ stop: vi.fn() });
			expect(cancelSpy.mock.calls.length).toBeGreaterThan(
				cancelCallsBeforeClaim,
			);
			releaseOther();
		} finally {
			Object.defineProperty(window, "speechSynthesis", {
				configurable: true,
				value: originalSpeech,
			});
			Object.defineProperty(globalThis, "SpeechSynthesisUtterance", {
				configurable: true,
				value: originalUtterance,
			});
		}
	});
});
