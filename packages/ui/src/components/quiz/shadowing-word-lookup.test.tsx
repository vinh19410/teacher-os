// @vitest-environment jsdom
import type { DictionaryLookupResponse } from "@teacher-os/api/contracts";
import {
	createEnglishIpa,
	loadEnglishIpa,
} from "@teacher-os/ui/lib/english-ipa";
import {
	type QuizTakeDetail,
	useQuizTakeModel,
} from "@teacher-os/ui/lib/quiz-take-model";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuizTakeLayout } from "./quiz-take-layout";
import {
	ShadowingLessonWorkspace,
	type ShadowingLessonWorkspaceProps,
} from "./shadowing-lesson-workspace";

vi.mock("@teacher-os/ui/lib/english-ipa", async (importOriginal) => ({
	...(await importOriginal<typeof import("@teacher-os/ui/lib/english-ipa")>()),
	loadEnglishIpa: vi.fn(),
}));

const IPA = createEnglishIpa(
	[
		"# notice",
		"don't\tdoʊnt",
		"english\tˈɪŋɡlɪʃ",
		"i\taɪ",
		"my\tmaɪ",
		"name's\tneɪmz",
		"read\triːd\tred",
	].join("\n"),
);
const SENTENCES = [
	{ stem: "My name's Zorblax — I don't read English." },
	{ stem: "My 1900s English." },
];

const speak = vi.fn();
const cancelSpeech = vi.fn();
const lookupWord = vi.fn();

function entry(
	over: Partial<DictionaryLookupResponse> & { word: string },
): DictionaryLookupResponse {
	return {
		found: true,
		source: "wiktionary_vi",
		phonetic: null,
		translation: "nghĩa tiếng Việt",
		meanings: [],
		examples: [],
		audioUrl: null,
		...over,
	};
}

async function renderLesson(over: Partial<ShadowingLessonWorkspaceProps> = {}) {
	const view = render(
		<ShadowingLessonWorkspace
			mode="take"
			title="Kiki"
			sentences={SENTENCES}
			progressByIndex={{}}
			onCommitProgress={vi.fn()}
			onResetProgress={vi.fn()}
			dictionary={{ lookupWord }}
			{...over}
		/>,
	);
	await act(async () => {});
	return view;
}

const word = (name: string) => screen.getByRole("button", { name });
const popover = () => screen.queryByTestId("quick-dictionary-popover");
const stage = () =>
	screen.getByRole("group", { name: "Luyện shadowing: Kiki" });
const ipaRow = () =>
	Array.from(
		document.querySelectorAll('[data-slot="word-ipa"]'),
		(node) => node.textContent,
	);
const sentenceToggle = () =>
	screen.getByRole("button", { name: "IPA của câu đang luyện" });
const listToggle = () =>
	screen.getByRole("button", { name: "IPA của danh sách câu" });

/** Chuột thật luôn kèm `pointerdown` và `detail` khác 0. */
async function press(target: HTMLElement) {
	await act(async () => {
		fireEvent.pointerDown(target);
		fireEvent.click(target, { detail: 1 });
	});
}

async function pressByKeyboard(target: HTMLElement) {
	target.focus();
	await act(async () => {
		fireEvent.click(target, { detail: 0 });
	});
}

beforeEach(() => {
	window.localStorage.clear();
	vi.mocked(loadEnglishIpa).mockReset().mockResolvedValue(IPA);
	speak.mockClear();
	cancelSpeech.mockClear();
	lookupWord
		.mockReset()
		.mockImplementation(async (asked: string) => entry({ word: asked }));
	vi.stubGlobal("speechSynthesis", {
		speak,
		cancel: cancelSpeech,
		getVoices: () => [],
	});
	vi.stubGlobal(
		"SpeechSynthesisUtterance",
		class {
			constructor(readonly text: string) {}
		},
	);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("IPA in the shadowing lesson", () => {
	it("shows each word's IPA under it and leaves unknown words blank", async () => {
		await renderLesson();
		expect(ipaRow()).toEqual([
			"maɪ",
			"neɪmz",
			"",
			"",
			"aɪ",
			"doʊnt",
			"riːd/red",
			"ˈɪŋɡlɪʃ",
		]);
		expect(screen.getByText("Phiên âm giọng Mỹ (CMUdict)")).toBeTruthy();
	});

	it("remembers both switches after the page is opened again", async () => {
		const view = await renderLesson();
		expect(sentenceToggle().getAttribute("aria-pressed")).toBe("true");
		expect(listToggle().getAttribute("aria-pressed")).toBe("false");
		fireEvent.click(sentenceToggle());
		fireEvent.click(listToggle());
		expect(ipaRow()).toEqual([]);
		view.unmount();

		await renderLesson();
		expect(sentenceToggle().getAttribute("aria-pressed")).toBe("false");
		expect(listToggle().getAttribute("aria-pressed")).toBe("true");
		const list = screen.getByRole("complementary", {
			name: "Danh sách câu shadowing",
		});
		expect(within(list).getByText("maɪ … ˈɪŋɡlɪʃ")).toBeTruthy();
	});

	it("does not fetch the data while both switches are off", async () => {
		window.localStorage.setItem("shadowing-ipa-sentence", "0");
		await renderLesson();
		expect(loadEnglishIpa).not.toHaveBeenCalled();
	});

	it("keeps the lesson usable when the data fails, and offers a retry", async () => {
		vi.mocked(loadEnglishIpa).mockRejectedValueOnce(new Error("offline"));
		await renderLesson();
		expect(screen.getByText(/Chưa tải được phiên âm/)).toBeTruthy();
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
		});
		expect(ipaRow()[0]).toBe("maɪ");
		expect(document.activeElement).toBe(stage());
	});
});

describe("IPA of the sentence list only", () => {
	it("also says when the data fails to load", async () => {
		window.localStorage.setItem("shadowing-ipa-sentence", "0");
		window.localStorage.setItem("shadowing-ipa-list", "1");
		vi.mocked(loadEnglishIpa).mockRejectedValueOnce(new Error("offline"));
		await renderLesson();
		expect(screen.getByText(/Chưa tải được phiên âm/)).toBeTruthy();
	});
});

describe("looking up a word in the shadowing lesson", () => {
	it("opens the dictionary with IPA and meaning, without the punctuation", async () => {
		await renderLesson();
		await press(word("English."));
		expect(lookupWord.mock.calls[0]?.[0]).toBe("english");
		expect(popover()?.textContent).toContain("/ˈɪŋɡlɪʃ/");
		expect(popover()?.textContent).toContain("nghĩa tiếng Việt");
		expect(
			within(popover() as HTMLElement).getByRole("button", {
				name: "Nghe phát âm từ english",
			}),
		).toBeTruthy();
	});

	it("shows the IPA even when both switches are off", async () => {
		window.localStorage.setItem("shadowing-ipa-sentence", "0");
		await renderLesson();
		await press(word("read"));
		expect(popover()?.textContent).toContain("/riːd/, /red/");
	});

	it("says whose meaning it is when the server answers with the base word", async () => {
		lookupWord.mockResolvedValue(entry({ word: "name", translation: "tên" }));
		await renderLesson();
		await press(word("name's"));
		expect(screen.getByTestId("dictionary-word-heading").textContent).toBe(
			"name's",
		);
		expect(screen.getByTestId("dictionary-base-word").textContent).toBe(
			"Nghĩa của “name”",
		);
		fireEvent.click(screen.getByTestId("dictionary-pronounce-btn"));
		expect(speak.mock.calls.at(-1)?.[0].text).toBe("name's");
	});

	it("keeps punctuation and numbers as plain text", async () => {
		await renderLesson();
		expect(screen.queryByRole("button", { name: "—" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: /Câu sau/ }));
		expect(screen.queryByRole("button", { name: "1900s" })).toBeNull();
		expect(word("My")).toBeTruthy();
	});

	it("stops the model voice, and holds the lesson shortcuts while open", async () => {
		await renderLesson();
		fireEvent.click(screen.getByRole("button", { name: /Nghe mẫu/ }));
		expect(speak).toHaveBeenCalledTimes(1);
		cancelSpeech.mockClear();
		await press(word("My"));
		expect(cancelSpeech).toHaveBeenCalled();
		expect(screen.getByRole("button", { name: /Nghe mẫu/ })).toBeTruthy();

		fireEvent.keyDown(document.body, { key: " " });
		fireEvent.keyDown(document.body, { key: "ArrowRight" });
		expect(speak).toHaveBeenCalledTimes(1);
		expect(screen.getByTestId("shadowing-sentence-pos").textContent).toContain(
			"01/02",
		);

		fireEvent.keyDown(window, { key: "Escape" });
		expect(popover()).toBeNull();
		expect(document.activeElement).toBe(stage());
		fireEvent.keyDown(stage(), { key: " " });
		expect(speak).toHaveBeenCalledTimes(2);
	});

	it("returns a keyboard user to the word they opened", async () => {
		await renderLesson();
		await pressByKeyboard(word("don't"));
		expect(document.activeElement).toBe(popover());
		fireEvent.keyDown(window, { key: "Escape" });
		expect(document.activeElement).toBe(word("don't"));
	});

	it("leaves focus to whatever was pressed outside, and moves to another word", async () => {
		await renderLesson();
		await press(word("My"));
		const focus = vi.spyOn(stage(), "focus");
		await press(word("read"));
		expect(focus).not.toHaveBeenCalled();
		expect(popover()?.getAttribute("aria-label")).toBe("Từ điển nhanh: read");
	});

	it("closes when a keyboard user opens the summary from inside the lookup", async () => {
		await renderLesson();
		await pressByKeyboard(word("My"));
		await pressByKeyboard(screen.getByRole("tab", { name: /Tổng kết/ }));
		expect(popover()).toBeNull();
	});

	it("closes when recording starts, and opens nothing until it ends", async () => {
		vi.stubGlobal("navigator", {
			...window.navigator,
			mediaDevices: { getUserMedia: () => new Promise(() => {}) },
		});
		vi.stubGlobal("MediaRecorder", class {});
		await renderLesson();
		await pressByKeyboard(word("My"));
		await pressByKeyboard(
			screen.getByRole("button", { name: "Bắt đầu ghi âm" }),
		);
		expect(popover()).toBeNull();
		expect(word("My").getAttribute("aria-disabled")).toBe("true");
		await press(word("My"));
		expect(popover()).toBeNull();
		expect(lookupWord).toHaveBeenCalledTimes(1);
	});

	it("reads the word as it stands in the sentence, never with the server's accent", async () => {
		vi.mocked(loadEnglishIpa).mockResolvedValue(
			createEnglishIpa("'em\təm\nem\tem"),
		);
		lookupWord.mockImplementation(async (asked: string) =>
			entry({ word: asked, phonetic: "/kɑːd/" }),
		);
		await renderLesson({ sentences: [{ stem: "Tell 'em the card!" }] });
		await press(word("'em"));
		expect(popover()?.textContent).toContain("/əm/");
		await press(word("card!"));
		expect(popover()?.textContent).not.toContain("/kɑːd/");
	});

	it("closes when the learner moves to another sentence", async () => {
		await renderLesson();
		await press(word("My"));
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: /Câu sau/ }));
		});
		expect(popover()).toBeNull();
	});
});

describe("the dictionary lock on shadowing lessons", () => {
	const detail = {
		id: "quiz",
		title: "Kiki",
		skill: "speaking",
		type: "shadowing",
		questions: SENTENCES.map(({ stem }) => ({ stem, type: "shadowing" })),
		timeLimitSeconds: null,
	} as unknown as QuizTakeDetail;

	function Take({ timeLimitSeconds }: { timeLimitSeconds: number | null }) {
		const current = { ...detail, timeLimitSeconds };
		const model = useQuizTakeModel({ detail: current, answers: {}, essay: "" });
		return (
			<QuizTakeLayout
				detail={current}
				model={model}
				header={null}
				answers={{}}
				onAnswer={vi.fn()}
				essay=""
				onEssayChange={vi.fn()}
				shuffleSeed="seed"
				audio={{ src: null, loading: false, error: false }}
				onSubmitClick={vi.fn()}
				submitDisabled={false}
				speaking={{ panel: null, mediaCount: 0, inFlightCount: 0 }}
				lookupWord={lookupWord}
			/>
		);
	}

	it("lets learners look words up in an untimed lesson", async () => {
		render(<Take timeLimitSeconds={null} />);
		await act(async () => {});
		await press(word("English."));
		expect(popover()).toBeTruthy();
		expect(screen.queryByTestId("quick-dictionary-locked")).toBeNull();
	});

	it("keeps the dictionary locked in a timed lesson", async () => {
		render(<Take timeLimitSeconds={1800} />);
		await act(async () => {});
		expect(screen.queryByRole("button", { name: "English." })).toBeNull();
		expect(screen.getByTestId("quick-dictionary-locked")).toBeTruthy();
		await press(screen.getByText("English."));
		expect(popover()).toBeNull();
		expect(lookupWord).not.toHaveBeenCalled();
		// Phiên âm là cách đọc, không phải nghĩa: vẫn hiện.
		expect(ipaRow()[0]).toBe("maɪ");
	});
});
