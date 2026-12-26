// @vitest-environment jsdom
import type { VocabSessionData } from "@teacher-os/api/contracts";
import { SeededRandom } from "@teacher-os/api/srs/rng";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/query-client";
import * as vocabRepo from "@/lib/repos/vocab";
import { PromptSelfCheck } from "./prompt-self-check";
import { VocabFeedbackPanel } from "./vocab-feedback-panel";
import { VocabSessionView } from "./vocab-session-view";

vi.mock("@/lib/repos/vocab", () => ({
	postVocabAnswer: vi.fn(),
	postVocabLearnCommit: vi.fn(),
	fetchVocabAudioObjectUrl: vi.fn(async () => "blob:http://localhost/audio-1"),
	fetchVocabImageObjectUrl: vi.fn(async () => "blob:http://localhost/image-1"),
}));

const NOW = 1_700_000_000_000;

function makeReviewSessionData(count = 6): VocabSessionData {
	const cards = Array.from({ length: count }, (_, idx) => ({
		id: `c-${idx + 1}`,
		wordId: `w-${idx + 1}`,
		word: idx === 0 ? "café" : `word${idx + 1}`,
		translation: idx === 0 ? "quán cà phê" : `nghĩa ${idx + 1}`,
		ipa: "/ka.fe/",
		audioKey: null,
		hasAudio: false,
		level: 1,
		isWarning: false,
		state: "review" as const,
		intervalDays: 1,
		dueAt: NOW - (count - idx) * 1000,
		lapses: 0,
	}));
	const pool = cards.map((c) => ({
		wordId: c.wordId,
		word: c.word,
		translation: c.translation,
		lang: "en",
		deckId: "deck-1",
	}));
	return {
		deck: { id: "deck-1", title: "Food & Drinks", lang: "en" },
		cards,
		pool,
	};
}

function makeMixedSessionData(): VocabSessionData {
	const newCards = [1, 2, 3].map((idx) => ({
		id: `cn-${idx}`,
		wordId: `wn-${idx}`,
		word: `fresh${idx}`,
		translation: `nghĩa mới ${idx}`,
		ipa: "/fresh/",
		audioKey: null,
		hasAudio: false,
		level: 0,
		isWarning: false,
		state: "new" as const,
		intervalDays: 0,
		dueAt: NOW,
		lapses: 0,
	}));
	const reviewCards = [
		{
			id: "cr-1",
			wordId: "wr-1",
			word: "resilient",
			translation: "kiên cường",
			ipa: "/re.zi.li.ənt/",
			audioKey: null,
			hasAudio: false,
			level: 1,
			isWarning: false,
			state: "review" as const,
			intervalDays: 1,
			dueAt: NOW - 60_000,
			lapses: 0,
		},
	];
	const cards = [...newCards, ...reviewCards];
	const pool = cards.map((c) => ({
		wordId: c.wordId,
		word: c.word,
		translation: c.translation,
		lang: "en",
		deckId: "deck-mixed",
	}));
	return {
		deck: { id: "deck-mixed", title: "Mixed Deck", lang: "en" },
		cards,
		pool,
	};
}

function makeReviewOnlyNotDueSessionData(): VocabSessionData {
	const cards = [
		{
			id: "cr-10",
			wordId: "wr-10",
			word: "sustainable",
			translation: "bền vững",
			ipa: "/sə.teɪ.nə.bəl/",
			audioKey: null,
			hasAudio: false,
			level: 1,
			isWarning: false,
			state: "review" as const,
			intervalDays: 1,
			dueAt: Date.now() + 3_600_000,
			lapses: 0,
		},
	];
	const pool = cards.map((c) => ({
		wordId: c.wordId,
		word: c.word,
		translation: c.translation,
		lang: "en",
		deckId: "deck-notdue",
	}));
	return {
		deck: { id: "deck-notdue", title: "Not Due Deck", lang: "en" },
		cards,
		pool,
	};
}

describe("VocabSessionView (Phase 5 UI & red-team F9/F14 invariants)", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	afterEach(() => {
		cleanup();
	});

	it("preserves session queue across parent re-renders (red-team F14)", async () => {
		const data = makeReviewSessionData(4);
		vi.mocked(vocabRepo.postVocabAnswer).mockResolvedValue({
			card: data.cards[0]!,
		});

		function Wrapper() {
			const [parentCount, setParentCount] = useState(0);
			return (
				<div>
					<button
						type="button"
						data-testid="bump-parent"
						onClick={() => setParentCount((c) => c + 1)}
					>
						Bump {parentCount}
					</button>
					<VocabSessionView
						sessionData={data}
						rng={new SeededRandom(1)}
						onExit={() => undefined}
					/>
				</div>
			);
		}

		render(<Wrapper />);
		const initialQuestion = screen.getByTestId(
			"vocab-prompt-question",
		).textContent;

		fireEvent.click(screen.getByTestId("bump-parent"));
		fireEvent.click(screen.getByTestId("bump-parent"));

		expect(screen.getByTestId("vocab-prompt-question").textContent).toBe(
			initialQuestion,
		);
		expect(screen.getByTestId("vocab-session-progress").textContent).toContain(
			"0/4",
		);
	});

	it("blocks Continue when POST answer fails, shows retry banner, and retries with identical clientLogId (red-team F9)", async () => {
		const data = makeReviewSessionData(3);
		const capturedLogIds: string[] = [];

		vi.mocked(vocabRepo.postVocabAnswer)
			.mockImplementationOnce(async (input) => {
				capturedLogIds.push(input.clientLogId);
				throw new Error("network down");
			})
			.mockImplementationOnce(async (input) => {
				capturedLogIds.push(input.clientLogId);
				return { card: data.cards[0]! };
			});

		render(
			<VocabSessionView
				sessionData={data}
				rng={new SeededRandom(2)}
				onExit={() => undefined}
			/>,
		);

		fireEvent.click(screen.getByTestId("vocab-forgot-btn"));

		await waitFor(() => {
			expect(screen.getByTestId("vocab-persist-error")).toBeTruthy();
		});

		const continueBtn = screen.getByTestId(
			"vocab-continue-btn",
		) as HTMLButtonElement;
		expect(continueBtn.disabled).toBe(true);

		// Retry succeeds with the EXACT same clientLogId
		fireEvent.click(screen.getByTestId("vocab-retry-btn"));

		await waitFor(() => {
			expect(continueBtn.disabled).toBe(false);
		});
		expect(capturedLogIds).toHaveLength(2);
		expect(capturedLogIds[0]).toBe(capturedLogIds[1]);
	});

	it("opens deleted-deck dialog and removes card when POST returns 404 (red-team F14)", async () => {
		const data = makeReviewSessionData(2);
		const onExit = vi.fn();

		vi.mocked(vocabRepo.postVocabAnswer).mockRejectedValueOnce(
			new HttpError(404, "Not found", { code: "VOCAB_CARD_NOT_FOUND" }),
		);

		render(
			<VocabSessionView
				sessionData={data}
				rng={new SeededRandom(5)}
				onExit={onExit}
			/>,
		);

		fireEvent.click(screen.getByTestId("vocab-forgot-btn"));

		await waitFor(() => {
			expect(screen.getByTestId("vocab-deleted-dialog")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("vocab-deleted-exit-btn"));
		expect(onExit).toHaveBeenCalledTimes(1);
	});

	it("displays wrong-streak overlay after 5 consecutive wrong/forgot responses and blocks input until dismissed", async () => {
		const data = makeReviewSessionData(6);
		vi.mocked(vocabRepo.postVocabAnswer).mockImplementation(async (input) => ({
			card: data.cards.find((c) => c.id === input.cardId) ?? data.cards[0]!,
		}));

		render(
			<VocabSessionView
				sessionData={data}
				rng={new SeededRandom(10)}
				onExit={() => undefined}
			/>,
		);

		for (let i = 0; i < 4; i++) {
			fireEvent.click(screen.getByTestId("vocab-forgot-btn"));
			await waitFor(() => {
				expect(
					(screen.getByTestId("vocab-continue-btn") as HTMLButtonElement)
						.disabled,
				).toBe(false);
			});
			fireEvent.click(screen.getByTestId("vocab-continue-btn"));
		}

		// 5th forgot triggers wrong-streak overlay
		fireEvent.click(screen.getByTestId("vocab-forgot-btn"));
		await waitFor(() => {
			expect(screen.getByTestId("vocab-wrong-streak-overlay")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("vocab-dismiss-overlay"));
		expect(screen.queryByTestId("vocab-wrong-streak-overlay")).toBeNull();
	});

	it("runs Learn session intro -> typing with NFC normalization (café != cafe) and commits word", async () => {
		const learnData: VocabSessionData = {
			deck: { id: "deck-learn", title: "French Loanwords", lang: "en" },
			cards: [
				{
					id: "c-cafe",
					wordId: "w-cafe",
					word: "café",
					translation: "quán cà phê",
					ipa: "/ka.fe/",
					audioKey: null,
					hasAudio: false,
					level: 1,
					isWarning: false,
					state: "new",
					intervalDays: 0,
					dueAt: NOW,
					lapses: 0,
				},
			],
			pool: [
				{
					wordId: "w-cafe",
					word: "café",
					translation: "quán cà phê",
					lang: "en",
					deckId: "deck-learn",
				},
			],
		};

		vi.mocked(vocabRepo.postVocabLearnCommit).mockResolvedValue({
			card: { ...learnData.cards[0]!, state: "review", intervalDays: 1 },
		});

		render(
			<VocabSessionView
				sessionData={learnData}
				rng={new SeededRandom(1)}
				onExit={() => undefined}
			/>,
		);

		// 1) Intro step: Continue is disabled before flipping card
		const introContinue = screen.getByTestId(
			"vocab-intro-continue-btn",
		) as HTMLButtonElement;
		expect(introContinue.disabled).toBe(true);
		fireEvent.click(screen.getByTestId("vocab-intro-flip-btn"));
		expect(introContinue.disabled).toBe(false);
		fireEvent.click(introContinue);

		// 2) Typing step (no other words in pool -> only typing is eligible at L1)
		expect(screen.getByTestId("vocab-typing-hint").textContent).toBe("c___");

		// Typing "cafe" without accent fails NFC comparison
		const input = screen.getByTestId("vocab-typing-input");
		fireEvent.change(input, { target: { value: "cafe" } });
		fireEvent.click(screen.getByTestId("vocab-typing-submit"));
		expect(screen.getByTestId("vocab-feedback-verdict").textContent).toBe(
			"Chưa đúng",
		);
		fireEvent.click(screen.getByTestId("vocab-continue-btn"));

		// Retrying with decomposed NFC "cafe\u0301" passes!
		const retryInput = screen.getByTestId("vocab-typing-input");
		fireEvent.change(retryInput, { target: { value: "cafe\u0301" } });
		fireEvent.click(screen.getByTestId("vocab-typing-submit"));
		expect(screen.getByTestId("vocab-feedback-verdict").textContent).toBe(
			"Chính xác",
		);
		fireEvent.click(screen.getByTestId("vocab-continue-btn"));

		await waitFor(() => {
			expect(screen.getByTestId("vocab-summary-learn")).toBeTruthy();
		});
		expect(screen.getByTestId("vocab-missed-first-try")).toBeTruthy();
		expect(vocabRepo.postVocabLearnCommit).toHaveBeenCalledWith(
			expect.objectContaining({
				cardId: "c-cafe",
				gradeGood: false,
			}),
		);
	});

	it("shows 'Bỏ qua' button when remote audio fails on listeningChoice and skips without firing answer or penalizing SRS (#361)", async () => {
		const data = makeReviewSessionData(4);
		data.cards = data.cards.map((c) => ({
			...c,
			level: 5,
			hasAudio: true,
		}));
		vi.mocked(vocabRepo.fetchVocabAudioObjectUrl).mockRejectedValueOnce(
			new Error("CDN 502"),
		);

		render(
			<VocabSessionView
				sessionData={data}
				rng={new SeededRandom(1)}
				onExit={() => undefined}
			/>,
		);

		expect(screen.getByTestId("vocab-prompt-listeningChoice")).toBeTruthy();

		const skipBtn = await screen.findByTestId("vocab-audio-skip-btn");
		expect(skipBtn.textContent).toContain("Bỏ qua");

		fireEvent.click(skipBtn);

		// Progress advances 0/4 -> 1/4 without calling postVocabAnswer
		expect(screen.getByTestId("vocab-session-progress").textContent).toContain(
			"1/4",
		);
		expect(vocabRepo.postVocabAnswer).not.toHaveBeenCalled();
	});

	it("renders Nghe / Nghe chậm buttons on learn intro card when card has audio (#371)", async () => {
		const learnData: VocabSessionData = {
			deck: { id: "deck-learn", title: "French Loanwords", lang: "en" },
			cards: [
				{
					id: "c-audio",
					wordId: "w-audio",
					word: "bonjour",
					translation: "xin chào",
					ipa: "/bɔ̃.ʒuʁ/",
					audioKey: "vocab/org/w-audio/audio.mp3",
					hasAudio: true,
					level: 1,
					isWarning: false,
					state: "new",
					intervalDays: 0,
					dueAt: NOW,
					lapses: 0,
				},
			],
			pool: [
				{
					wordId: "w-audio",
					word: "bonjour",
					translation: "xin chào",
					lang: "en",
					deckId: "deck-learn",
				},
			],
		};

		render(
			<VocabSessionView
				sessionData={learnData}
				rng={new SeededRandom(1)}
				onExit={() => undefined}
			/>,
		);

		expect(vocabRepo.fetchVocabAudioObjectUrl).toHaveBeenCalledWith(
			"w-audio",
			expect.anything(),
		);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-intro-audio")).toBeTruthy();
		});
		expect(screen.getByTestId("vocab-intro-audio-normal")).toBeTruthy();
		expect(screen.getByTestId("vocab-intro-audio-slow")).toBeTruthy();
	});
});

describe("VocabSessionView mode prop (#372)", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	afterEach(() => {
		cleanup();
	});

	it("mode='review' forces review prompts even when deck still has new cards", () => {
		render(
			<VocabSessionView
				sessionData={makeMixedSessionData()}
				rng={new SeededRandom(1)}
				mode="review"
				onExit={() => undefined}
			/>,
		);

		expect(screen.queryByTestId("vocab-learn-intro")).toBeNull();
		// Review prompt renders (selfCheck/wordChoice/meaningChoice/typing theo RNG)
		const prompt = [
			"vocab-prompt-selfCheck",
			"vocab-prompt-wordChoice",
			"vocab-prompt-meaningChoice",
			"vocab-prompt-typing",
		]
			.map((id) => screen.queryByTestId(id))
			.find(Boolean);
		expect(prompt).toBeTruthy();
	});

	it("mode='learn' starts the learn intro on a mixed deck", () => {
		render(
			<VocabSessionView
				sessionData={makeMixedSessionData()}
				rng={new SeededRandom(1)}
				mode="learn"
				onExit={() => undefined}
			/>,
		);

		expect(screen.getByTestId("vocab-learn-intro")).toBeTruthy();
	});

	it("no mode keeps legacy auto behavior (learn intro when new cards exist)", () => {
		render(
			<VocabSessionView
				sessionData={makeMixedSessionData()}
				rng={new SeededRandom(1)}
				onExit={() => undefined}
			/>,
		);

		expect(screen.getByTestId("vocab-learn-intro")).toBeTruthy();
	});

	it("mode='learn' falls back to review when deck has only non-due review cards (allowAllWhenNoneDue)", () => {
		render(
			<VocabSessionView
				sessionData={makeReviewOnlyNotDueSessionData()}
				rng={new SeededRandom(1)}
				mode="learn"
				onExit={() => undefined}
			/>,
		);

		expect(screen.queryByTestId("vocab-learn-intro")).toBeNull();
		const prompt = [
			"vocab-prompt-selfCheck",
			"vocab-prompt-wordChoice",
			"vocab-prompt-meaningChoice",
			"vocab-prompt-typing",
		]
			.map((id) => screen.queryByTestId(id))
			.find(Boolean);
		expect(prompt).toBeTruthy();
	});

	it("changing mode prop on the same mount rebuilds the engine (review -> learn)", () => {
		const { rerender } = render(
			<VocabSessionView
				sessionData={makeMixedSessionData()}
				rng={new SeededRandom(1)}
				mode="review"
				onExit={() => undefined}
			/>,
		);
		expect(screen.queryByTestId("vocab-learn-intro")).toBeNull();

		rerender(
			<VocabSessionView
				sessionData={makeMixedSessionData()}
				rng={new SeededRandom(1)}
				mode="learn"
				onExit={() => undefined}
			/>,
		);
		expect(screen.getByTestId("vocab-learn-intro")).toBeTruthy();
	});
});

describe("Vocab metadata (entryType, pos, example) across session components", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	afterEach(() => {
		cleanup();
	});

	it("LearnIntroCard renders Chunk badge, pos, and reveals example only when flipped", () => {
		const chunkLearnData: VocabSessionData = {
			deck: {
				id: "deck-chunk",
				title: "Friends & Introductions",
				lessonNumber: 1,
				topic: "Friends & Introductions",
				lang: "en",
			},
			cards: [
				{
					id: "c-chunk-1",
					wordId: "w-chunk-1",
					word: "get along with",
					entryType: "chunk",
					translation: "hòa thuận với",
					ipa: "/ɡet əˈlɒŋ wɪð/",
					pos: "phr. v.",
					example: "I get along with my new classmates very well.",
					audioKey: null,
					hasAudio: false,
					level: 1,
					isWarning: false,
					state: "new",
					intervalDays: 0,
					dueAt: NOW,
					lapses: 0,
				},
			],
			pool: [
				{
					wordId: "w-chunk-1",
					word: "get along with",
					translation: "hòa thuận với",
					lang: "en",
					deckId: "deck-chunk",
				},
			],
		};

		render(
			<VocabSessionView
				sessionData={chunkLearnData}
				rng={new SeededRandom(1)}
				onExit={() => undefined}
			/>,
		);

		expect(screen.getByTestId("vocab-intro-entry-type").textContent).toBe(
			"Chunk",
		);
		expect(screen.getByTestId("vocab-intro-pos").textContent).toBe("(phr. v.)");
		expect(screen.queryByTestId("vocab-intro-example")).toBeNull();

		fireEvent.click(screen.getByTestId("vocab-intro-flip-btn"));

		expect(screen.queryByText(/^Ví dụ:?$/i)).toBeNull();
		expect(screen.getByTestId("vocab-intro-example").textContent).toBe(
			"I get along with my new classmates very well.",
		);
	});

	it("PromptSelfCheck hides example before reveal and shows example after reveal", () => {
		const { rerender } = render(
			<PromptSelfCheck
				word="keep in touch"
				ipa="/kiːp ɪn tʌtʃ/"
				translation="giữ liên lạc"
				entryType="chunk"
				pos="phr."
				example="Let's keep in touch after graduation."
				isRevealed={false}
				disabled={false}
				onReveal={() => undefined}
				onRemembered={() => undefined}
				onForgot={() => undefined}
			/>,
		);

		expect(screen.getByTestId("vocab-selfcheck-entry-type").textContent).toBe(
			"Chunk",
		);
		expect(screen.getByTestId("vocab-selfcheck-pos").textContent).toBe(
			"(phr.)",
		);
		expect(screen.queryByTestId("vocab-selfcheck-example")).toBeNull();

		rerender(
			<PromptSelfCheck
				word="keep in touch"
				ipa="/kiːp ɪn tʌtʃ/"
				translation="giữ liên lạc"
				entryType="chunk"
				pos="phr."
				example="Let's keep in touch after graduation."
				isRevealed={true}
				disabled={false}
				onReveal={() => undefined}
				onRemembered={() => undefined}
				onForgot={() => undefined}
			/>,
		);

		expect(screen.queryByText(/^Ví dụ:?$/i)).toBeNull();
		expect(screen.getByTestId("vocab-selfcheck-example").textContent).toBe(
			"Let's keep in touch after graduation.",
		);
	});

	it("VocabFeedbackPanel shows Word/Chunk badge, pos, and example without Ví dụ label", () => {
		const { rerender } = render(
			<VocabFeedbackPanel
				result="correct"
				word="resilient"
				ipa="/rɪˈzɪl.i.ənt/"
				translation="kiên cường"
				entryType="word"
				pos="adj."
				example="She is resilient enough to bounce back quickly."
				persistStatus="idle"
				onContinue={() => undefined}
				onRetryPersist={() => undefined}
				onDiscardPersist={() => undefined}
			/>,
		);

		expect(screen.getByTestId("vocab-feedback-entry-type").textContent).toBe(
			"Word",
		);
		expect(screen.getByTestId("vocab-feedback-pos").textContent).toBe("(adj.)");
		expect(screen.queryByText(/^Ví dụ:?$/i)).toBeNull();
		expect(screen.getByTestId("vocab-feedback-example").textContent).toBe(
			"She is resilient enough to bounce back quickly.",
		);

		rerender(
			<VocabFeedbackPanel
				result="wrong"
				word="hang out"
				ipa="/hæŋ aʊt/"
				translation="đi chơi"
				entryType="chunk"
				pos="phr. v."
				example="We usually hang out at the park on Sundays."
				persistStatus="idle"
				onContinue={() => undefined}
				onRetryPersist={() => undefined}
				onDiscardPersist={() => undefined}
			/>,
		);

		expect(screen.getByTestId("vocab-feedback-entry-type").textContent).toBe(
			"Chunk",
		);
		expect(screen.getByTestId("vocab-feedback-pos").textContent).toBe(
			"(phr. v.)",
		);
		expect(screen.getByTestId("vocab-feedback-example").textContent).toBe(
			"We usually hang out at the park on Sundays.",
		);
	});

	it("strips Paraphrase prefix and skill tags defensively across LearnIntroCard, PromptSelfCheck, and VocabFeedbackPanel", () => {
		const paraphraseLearnData: VocabSessionData = {
			deck: {
				id: "deck-para",
				title: "Week 01 - Paraphrase Pairs",
				lang: "en",
			},
			cards: [
				{
					id: "c-para-1",
					wordId: "w-para-1",
					word: "detect a fire",
					entryType: "chunk",
					translation: "phát hiện đám cháy",
					ipa: null,
					pos: null,
					example: "Paraphrase: see / hear a fire (Reading)",
					audioKey: null,
					hasAudio: false,
					level: 1,
					isWarning: false,
					state: "new",
					intervalDays: 0,
					dueAt: NOW,
					lapses: 0,
				},
			],
			pool: [
				{
					wordId: "w-para-1",
					word: "detect a fire",
					translation: "phát hiện đám cháy",
					lang: "en",
					deckId: "deck-para",
				},
			],
		};

		const introView = render(
			<VocabSessionView
				sessionData={paraphraseLearnData}
				rng={new SeededRandom(1)}
				onExit={() => undefined}
			/>,
		);
		fireEvent.click(screen.getByTestId("vocab-intro-flip-btn"));
		expect(screen.getByTestId("vocab-intro-word").textContent).toBe(
			"detect a fire",
		);
		expect(screen.getByTestId("vocab-intro-translation").textContent).toBe(
			"phát hiện đám cháy",
		);
		expect(screen.getByTestId("vocab-intro-example").textContent).toBe(
			"see / hear a fire",
		);
		expect(screen.queryByText(/Paraphrase:/i)).toBeNull();
		expect(screen.queryByText(/\(Reading\)/i)).toBeNull();
		expect(screen.queryByText(/^Ví dụ:?$/i)).toBeNull();
		introView.unmount();

		const selfCheckView = render(
			<PromptSelfCheck
				word="urged"
				ipa={null}
				translation="thúc giục"
				entryType="word"
				example="Paraphrase: encouraged (strongly) (Reading)"
				isRevealed={true}
				disabled={false}
				onReveal={() => undefined}
				onRemembered={() => undefined}
				onForgot={() => undefined}
			/>,
		);
		expect(screen.getByTestId("vocab-selfcheck-example").textContent).toBe(
			"encouraged (strongly)",
		);
		expect(screen.queryByText(/Paraphrase:/i)).toBeNull();
		selfCheckView.unmount();

		const emptyAfterStripView = render(
			<PromptSelfCheck
				word="empty"
				ipa={null}
				translation="trống"
				example="Paraphrase: (Reading)"
				isRevealed={true}
				disabled={false}
				onReveal={() => undefined}
				onRemembered={() => undefined}
				onForgot={() => undefined}
			/>,
		);
		expect(screen.queryByTestId("vocab-selfcheck-example")).toBeNull();
		emptyAfterStripView.unmount();

		render(
			<VocabFeedbackPanel
				result="correct"
				word="detect a fire"
				ipa={null}
				translation="phát hiện đám cháy"
				entryType="chunk"
				example="Paraphrase: see / hear a fire (Reading)"
				persistStatus="idle"
				onContinue={() => undefined}
				onRetryPersist={() => undefined}
				onDiscardPersist={() => undefined}
			/>,
		);
		expect(screen.getByTestId("vocab-feedback-example").textContent).toBe(
			"see / hear a fire",
		);
	});

	it("renders image on LearnIntroCard front, hides synonyms until flipped, and shows image + synonyms on PromptSelfCheck reveal & VocabFeedbackPanel (#1149)", async () => {
		const fetchImageMock = vi.mocked(vocabRepo.fetchVocabImageObjectUrl);
		fetchImageMock.mockClear();

		const learnData: VocabSessionData = {
			deck: { id: "deck-1", title: "Media Deck", lang: "en" },
			cards: [
				{
					id: "c-1",
					wordId: "w-1",
					word: "resilient",
					entryType: "word",
					translation: "kiên cường",
					ipa: "/rɪˈzɪl.i.ənt/",
					pos: "adj.",
					example: "She is resilient.",
					audioKey: null,
					hasAudio: false,
					hasImage: true,
					synonyms: ["tough", "adaptable"],
					level: 1,
					isWarning: false,
					state: "new",
					intervalDays: 0,
					dueAt: NOW,
					lapses: 0,
				},
			],
			pool: [
				{
					wordId: "w-1",
					word: "resilient",
					translation: "kiên cường",
					lang: "en",
					deckId: "deck-1",
				},
				{
					wordId: "w-2",
					word: "fragile",
					translation: "mỏng manh",
					lang: "en",
					deckId: "deck-1",
				},
			],
		};

		render(
			<VocabSessionView
				sessionData={learnData}
				rng={new SeededRandom(1)}
				onExit={() => undefined}
			/>,
		);

		// Front of LearnIntroCard: image is shown, synonyms are hidden before flip
		await waitFor(() => {
			expect(screen.getByTestId("vocab-intro-image")).toBeTruthy();
		});
		expect(screen.queryByTestId("vocab-intro-synonyms")).toBeNull();

		// Flip card -> synonyms appear
		fireEvent.click(screen.getByTestId("vocab-intro-flip-btn"));
		expect(screen.getByTestId("vocab-intro-synonyms").textContent).toContain(
			"tough",
		);
		expect(screen.getByTestId("vocab-intro-synonyms").textContent).toContain(
			"adaptable",
		);

		// PromptSelfCheck hides image + synonyms before reveal, shows after reveal
		cleanup();
		const { rerender } = render(
			<PromptSelfCheck
				wordId="w-1"
				word="resilient"
				ipa="/rɪˈzɪl.i.ənt/"
				translation="kiên cường"
				hasAudio={false}
				hasImage={true}
				synonyms={["tough"]}
				isRevealed={false}
				disabled={false}
				onReveal={() => undefined}
				onRemembered={() => undefined}
				onForgot={() => undefined}
			/>,
		);
		expect(screen.queryByTestId("vocab-selfcheck-image")).toBeNull();
		expect(screen.queryByTestId("vocab-selfcheck-synonyms")).toBeNull();

		rerender(
			<PromptSelfCheck
				wordId="w-1"
				word="resilient"
				ipa="/rɪˈzɪl.i.ənt/"
				translation="kiên cường"
				hasAudio={false}
				hasImage={true}
				synonyms={["tough"]}
				isRevealed={true}
				disabled={false}
				onReveal={() => undefined}
				onRemembered={() => undefined}
				onForgot={() => undefined}
			/>,
		);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-selfcheck-image")).toBeTruthy();
		});
		expect(
			screen.getByTestId("vocab-selfcheck-synonyms").textContent,
		).toContain("tough");

		// VocabFeedbackPanel shows image + synonyms
		cleanup();
		render(
			<VocabFeedbackPanel
				result="correct"
				wordId="w-1"
				word="resilient"
				ipa="/rɪˈzɪl.i.ənt/"
				translation="kiên cường"
				hasAudio={false}
				hasImage={true}
				synonyms={["tough", "adaptable"]}
				persistStatus="idle"
				onContinue={() => undefined}
				onRetryPersist={() => undefined}
				onDiscardPersist={() => undefined}
			/>,
		);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-feedback-image")).toBeTruthy();
		});
		expect(screen.getByTestId("vocab-feedback-synonyms").textContent).toContain(
			"adaptable",
		);
	});

	it("shows loading state, disables exit controls, ignores double-clicks, and recovers on async exit failure", async () => {
		const data = makeReviewSessionData(3);
		let rejectExit!: (err: Error) => void;
		const onExit = vi.fn(
			() =>
				new Promise<void>((_resolve, reject) => {
					rejectExit = reject;
				}),
		);

		render(
			<VocabSessionView
				sessionData={data}
				rng={new SeededRandom(7)}
				onExit={onExit}
			/>,
		);

		fireEvent.click(screen.getByTestId("vocab-session-exit-btn"));
		expect(screen.getByTestId("vocab-exit-confirm-dialog")).toBeTruthy();

		const confirmBtn = screen.getByTestId(
			"vocab-confirm-exit-btn",
		) as HTMLButtonElement;
		const cancelBtn = screen.getByTestId(
			"vocab-cancel-exit-btn",
		) as HTMLButtonElement;
		expect(confirmBtn.disabled).toBe(false);
		expect(cancelBtn.disabled).toBe(false);

		fireEvent.click(confirmBtn);
		fireEvent.click(confirmBtn);

		expect(onExit).toHaveBeenCalledTimes(1);
		expect(confirmBtn.disabled).toBe(true);
		expect(cancelBtn.disabled).toBe(true);
		expect(confirmBtn.getAttribute("aria-busy")).toBe("true");
		expect(confirmBtn.textContent).toContain("Đang thoát…");

		rejectExit(new Error("navigation failed"));

		await waitFor(() => {
			expect(confirmBtn.disabled).toBe(false);
		});
		expect(cancelBtn.disabled).toBe(false);
		expect(confirmBtn.getAttribute("aria-busy")).toBeNull();
		expect(confirmBtn.textContent).toContain("Thoát phiên");
	});

	it("invokes onCardUpdated with server-returned card after answer and learn-commit", async () => {
		const reviewData = makeReviewSessionData(2);
		const firstReviewCard = reviewData.cards[0];
		if (!firstReviewCard) throw new Error("expected review card");
		const updatedReviewCard = {
			...firstReviewCard,
			level: 2,
			intervalDays: 3,
		};
		vi.mocked(vocabRepo.postVocabAnswer).mockResolvedValueOnce({
			card: updatedReviewCard,
		});
		const onCardUpdated = vi.fn();

		const view1 = render(
			<VocabSessionView
				sessionData={reviewData}
				rng={new SeededRandom(3)}
				onExit={() => undefined}
				onCardUpdated={onCardUpdated}
			/>,
		);

		fireEvent.click(screen.getByTestId("vocab-forgot-btn"));
		await waitFor(() => {
			expect(onCardUpdated).toHaveBeenCalledWith(updatedReviewCard);
		});
		view1.unmount();

		const learnData: VocabSessionData = {
			deck: { id: "deck-learn-upd", title: "Learn Update", lang: "en" },
			cards: [
				{
					id: "c-u1",
					wordId: "w-u1",
					word: "resilient",
					translation: "kiên cường",
					ipa: null,
					audioKey: null,
					hasAudio: false,
					level: 1,
					isWarning: false,
					state: "new",
					intervalDays: 0,
					dueAt: NOW,
					lapses: 0,
				},
			],
			pool: [
				{
					wordId: "w-u1",
					word: "resilient",
					translation: "kiên cường",
					lang: "en",
					deckId: "deck-learn-upd",
				},
			],
		};
		const firstLearnCard = learnData.cards[0];
		if (!firstLearnCard) throw new Error("expected learn card");
		const updatedLearnCard = {
			...firstLearnCard,
			state: "review" as const,
			level: 1,
			intervalDays: 1,
		};
		vi.mocked(vocabRepo.postVocabLearnCommit).mockResolvedValueOnce({
			card: updatedLearnCard,
		});
		const onLearnCardUpdated = vi.fn();

		render(
			<VocabSessionView
				sessionData={learnData}
				rng={new SeededRandom(4)}
				onExit={() => undefined}
				onCardUpdated={onLearnCardUpdated}
			/>,
		);

		fireEvent.click(screen.getByTestId("vocab-intro-flip-btn"));
		fireEvent.click(screen.getByTestId("vocab-intro-continue-btn"));
		fireEvent.change(screen.getByTestId("vocab-typing-input"), {
			target: { value: "resilient" },
		});
		fireEvent.click(screen.getByTestId("vocab-typing-submit"));
		fireEvent.click(screen.getByTestId("vocab-continue-btn"));

		await waitFor(() => {
			expect(onLearnCardUpdated).toHaveBeenCalledWith(updatedLearnCard);
		});
	});

	it("hides paraphrasePairs before card reveal on LearnIntroCard & PromptSelfCheck, shows after reveal & on VocabFeedbackPanel, and omits when empty (STORY-4.1c)", () => {
		const samplePairs = [
			{
				source: "increase sharply",
				target: "surge",
				note: "Writing Task 1",
			},
			{
				source: "rise fast",
				target: "soar",
			},
		];

		const learnData: VocabSessionData = {
			deck: { id: "deck-para", title: "IELTS Paraphrase", lang: "en" },
			cards: [
				{
					id: "c-p1",
					wordId: "w-p1",
					word: "surge",
					entryType: "word",
					translation: "tăng vọt",
					ipa: "/sɜːdʒ/",
					pos: "v.",
					example: "Sales surged.",
					audioKey: null,
					hasAudio: false,
					hasImage: false,
					synonyms: ["soar"],
					paraphrasePairs: samplePairs,
					level: 1,
					isWarning: false,
					state: "new",
					intervalDays: 0,
					dueAt: NOW,
					lapses: 0,
				},
			],
			pool: [
				{
					wordId: "w-p1",
					word: "surge",
					translation: "tăng vọt",
					lang: "en",
					deckId: "deck-para",
				},
			],
		};

		render(
			<VocabSessionView
				sessionData={learnData}
				rng={new SeededRandom(1)}
				onExit={() => undefined}
			/>,
		);

		// Front of LearnIntroCard must NEVER reveal paraphrase pairs
		expect(screen.queryByTestId("vocab-intro-paraphrase-pairs")).toBeNull();

		// Flip -> paraphrase pairs appear with accessible label and note
		fireEvent.click(screen.getByTestId("vocab-intro-flip-btn"));
		const introPara = screen.getByTestId("vocab-intro-paraphrase-pairs");
		expect(introPara.textContent).toContain("Paraphrase:");
		expect(introPara.textContent).toContain("increase sharply");
		expect(introPara.textContent).toContain("surge");
		expect(introPara.textContent).toContain("Writing Task 1");
		expect(
			screen.getByLabelText("increase sharply tương đương surge"),
		).toBeTruthy();

		// PromptSelfCheck: hidden before reveal, shown after reveal
		cleanup();
		const { rerender } = render(
			<PromptSelfCheck
				wordId="w-p1"
				word="surge"
				ipa="/sɜːdʒ/"
				translation="tăng vọt"
				hasAudio={false}
				paraphrasePairs={samplePairs}
				isRevealed={false}
				disabled={false}
				onReveal={() => undefined}
				onRemembered={() => undefined}
				onForgot={() => undefined}
			/>,
		);
		expect(screen.queryByTestId("vocab-selfcheck-paraphrase-pairs")).toBeNull();

		rerender(
			<PromptSelfCheck
				wordId="w-p1"
				word="surge"
				ipa="/sɜːdʒ/"
				translation="tăng vọt"
				hasAudio={false}
				paraphrasePairs={samplePairs}
				isRevealed={true}
				disabled={false}
				onReveal={() => undefined}
				onRemembered={() => undefined}
				onForgot={() => undefined}
			/>,
		);
		expect(
			screen.getByTestId("vocab-selfcheck-paraphrase-pairs").textContent,
		).toContain("increase sharply");

		// Empty paraphrasePairs renders null even when revealed
		rerender(
			<PromptSelfCheck
				wordId="w-p1"
				word="surge"
				ipa="/sɜːdʒ/"
				translation="tăng vọt"
				hasAudio={false}
				paraphrasePairs={[]}
				isRevealed={true}
				disabled={false}
				onReveal={() => undefined}
				onRemembered={() => undefined}
				onForgot={() => undefined}
			/>,
		);
		expect(screen.queryByTestId("vocab-selfcheck-paraphrase-pairs")).toBeNull();

		// VocabFeedbackPanel shows paraphrase pairs
		cleanup();
		render(
			<VocabFeedbackPanel
				result="correct"
				wordId="w-p1"
				word="surge"
				ipa="/sɜːdʒ/"
				translation="tăng vọt"
				hasAudio={false}
				paraphrasePairs={samplePairs}
				persistStatus="idle"
				onContinue={() => undefined}
				onRetryPersist={() => undefined}
				onDiscardPersist={() => undefined}
			/>,
		);
		expect(
			screen.getByTestId("vocab-feedback-paraphrase-pairs").textContent,
		).toContain("rise fast");
		expect(screen.getByLabelText("rise fast tương đương soar")).toBeTruthy();
	});
});
