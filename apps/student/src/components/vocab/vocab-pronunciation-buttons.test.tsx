// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vocabRepo from "@/lib/repos/vocab";
import {
	VocabPronunciationButtons,
	VocabWordAudioControl,
} from "./vocab-pronunciation-buttons";

vi.mock("@/lib/repos/vocab", () => ({
	fetchVocabAudioObjectUrl: vi.fn(async () => "blob:http://localhost/audio-1"),
	fetchVocabImageObjectUrl: vi.fn(async () => "blob:http://localhost/image-1"),
}));

describe("VocabPronunciationButtons", () => {
	beforeEach(() => {
		vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
		vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	function renderButtons(
		props?: Partial<Parameters<typeof VocabPronunciationButtons>[0]>,
	) {
		const utils = render(
			<VocabPronunciationButtons
				src="blob:http://localhost/audio-1"
				testIdPrefix="vocab-test"
				{...props}
			/>,
		);
		const audio = utils.container.querySelector("audio") as HTMLAudioElement;
		return { ...utils, audio };
	}

	it("renders normal + slow buttons with no controls attribute, preload='auto', data-audio-source='file', and solid active classes", () => {
		const { container, audio } = renderButtons();
		const group = screen.getByTestId("vocab-test");
		const normalBtn = screen.getByTestId("vocab-test-normal");
		const slowBtn = screen.getByTestId("vocab-test-slow");
		expect(group.getAttribute("data-audio-source")).toBe("file");
		expect(normalBtn.textContent).toContain("Nghe");
		expect(slowBtn.textContent).toContain("Nghe chậm");
		expect(normalBtn.className).toContain("aria-pressed:bg-primary");
		expect(normalBtn.className).toContain(
			"aria-pressed:text-primary-foreground",
		);
		expect(normalBtn.className).toContain("dark:aria-pressed:bg-primary");
		expect(normalBtn.className).toContain(
			"dark:aria-pressed:text-primary-foreground",
		);
		expect(slowBtn.className).toContain("aria-pressed:bg-primary");
		expect(slowBtn.className).toContain("aria-pressed:text-primary-foreground");
		expect(slowBtn.className).toContain("dark:aria-pressed:bg-primary");
		expect(slowBtn.className).toContain(
			"dark:aria-pressed:text-primary-foreground",
		);
		expect(container.querySelector("[controls]")).toBeNull();
		expect(audio.preload).toBe("auto");
		expect(normalBtn.getAttribute("aria-pressed")).toBe("false");
	});

	it("click Nghe plays at rate 1 and marks the normal button active", () => {
		const { audio } = renderButtons();
		fireEvent.click(screen.getByTestId("vocab-test-normal"));
		expect(audio.play).toHaveBeenCalled();
		expect(audio.defaultPlaybackRate).toBe(1);
		expect(audio.playbackRate).toBe(1);
		expect(
			screen.getByTestId("vocab-test-normal").getAttribute("aria-pressed"),
		).toBe("true");
		expect(
			screen.getByTestId("vocab-test-slow").getAttribute("aria-pressed"),
		).toBe("false");
	});

	it("click Nghe chậm plays at 0.6 from the start, keeps pitch, deactivates normal", () => {
		const { audio } = renderButtons();
		fireEvent.click(screen.getByTestId("vocab-test-slow"));
		expect(audio.defaultPlaybackRate).toBe(0.6);
		expect(audio.playbackRate).toBe(0.6);
		expect(audio.currentTime).toBe(0);
		expect(audio.preservesPitch).toBe(true);
		expect(
			screen.getByTestId("vocab-test-slow").getAttribute("aria-pressed"),
		).toBe("true");
		expect(
			screen.getByTestId("vocab-test-normal").getAttribute("aria-pressed"),
		).toBe("false");
	});

	it("ended and error events reset aria-pressed on both buttons", () => {
		const { audio } = renderButtons();
		fireEvent.click(screen.getByTestId("vocab-test-normal"));
		expect(
			screen.getByTestId("vocab-test-normal").getAttribute("aria-pressed"),
		).toBe("true");
		fireEvent(audio, new Event("ended"));
		expect(
			screen.getByTestId("vocab-test-normal").getAttribute("aria-pressed"),
		).toBe("false");
		expect(
			screen.getByTestId("vocab-test-slow").getAttribute("aria-pressed"),
		).toBe("false");

		fireEvent.click(screen.getByTestId("vocab-test-slow"));
		expect(
			screen.getByTestId("vocab-test-slow").getAttribute("aria-pressed"),
		).toBe("true");
		fireEvent(audio, new Event("error"));
		expect(
			screen.getByTestId("vocab-test-slow").getAttribute("aria-pressed"),
		).toBe("false");
	});

	it("rejected play() resets active state without throwing", async () => {
		vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValueOnce(
			new Error("decode failure"),
		);
		renderButtons();
		fireEvent.click(screen.getByTestId("vocab-test-normal"));
		await vi.waitFor(() => {
			expect(
				screen.getByTestId("vocab-test-normal").getAttribute("aria-pressed"),
			).toBe("false");
		});
	});

	it("stale play() AbortError does not clobber the newer playback state (race token)", async () => {
		let rejectFirst: ((reason: unknown) => void) | undefined;
		const deferred = new Promise<undefined>((_resolve, reject) => {
			rejectFirst = reject;
		});
		const playMock = vi
			.spyOn(HTMLMediaElement.prototype, "play")
			.mockImplementationOnce(() => deferred)
			.mockImplementationOnce(() => Promise.resolve(undefined));

		renderButtons();
		// Lần 1: "Nghe" — promise play() cố tình giữ pending.
		fireEvent.click(screen.getByTestId("vocab-test-normal"));
		expect(playMock).toHaveBeenCalledTimes(1);
		// Lần 2: "Nghe chậm" — pause() làm promise lần 1 reject AbortError sau này.
		fireEvent.click(screen.getByTestId("vocab-test-slow"));
		expect(
			screen.getByTestId("vocab-test-slow").getAttribute("aria-pressed"),
		).toBe("true");

		// Cờ xác nhận catch của promise lần 1 đã thực sự chạy trước khi assert.
		let staleCaught = false;
		deferred.catch(() => {
			staleCaught = true;
		});
		if (!rejectFirst) {
			throw new Error("deferred executor not initialized");
		}
		rejectFirst(new DOMException("interrupted by pause()", "AbortError"));
		await vi.waitFor(() => {
			expect(staleCaught).toBe(true);
		});
		// Token guard: catch cũ không được tắt trạng thái của lần 2.
		expect(
			screen.getByTestId("vocab-test-slow").getAttribute("aria-pressed"),
		).toBe("true");
		expect(
			screen.getByTestId("vocab-test-normal").getAttribute("aria-pressed"),
		).toBe("false");
	});

	it("pauses playback on unmount so detached audio does not keep playing", () => {
		const pauseMock = vi.mocked(HTMLMediaElement.prototype.pause);
		const { unmount } = renderButtons();
		fireEvent.click(screen.getByTestId("vocab-test-normal"));
		const pauseCallsBeforeUnmount = pauseMock.mock.calls.length;
		expect(pauseCallsBeforeUnmount).toBeGreaterThan(0);
		unmount();
		expect(pauseMock.mock.calls.length).toBeGreaterThan(
			pauseCallsBeforeUnmount,
		);
	});

	it("playing event re-asserts playbackRate from the latest click (engine reset guard)", () => {
		const { audio } = renderButtons();
		fireEvent.click(screen.getByTestId("vocab-test-slow"));
		expect(audio.playbackRate).toBe(0.6);
		// Mô phỏng engine reset rate khi load xong.
		audio.playbackRate = 1;
		fireEvent(audio, new Event("playing"));
		expect(audio.playbackRate).toBe(0.6);
	});

	it("changing src stops playback and clears active state", () => {
		const { rerender } = renderButtons();
		fireEvent.click(screen.getByTestId("vocab-test-normal"));
		expect(
			screen.getByTestId("vocab-test-normal").getAttribute("aria-pressed"),
		).toBe("true");
		rerender(
			<VocabPronunciationButtons
				src="blob:http://localhost/audio-2"
				testIdPrefix="vocab-test"
			/>,
		);
		expect(
			screen.getByTestId("vocab-test-normal").getAttribute("aria-pressed"),
		).toBe("false");
	});

	it("disabled disables both buttons and stops currently playing audio", () => {
		const pauseMock = vi.mocked(HTMLMediaElement.prototype.pause);
		const { rerender } = renderButtons({ disabled: false });
		fireEvent.click(screen.getByTestId("vocab-test-normal"));
		expect(
			screen.getByTestId("vocab-test-normal").getAttribute("aria-pressed"),
		).toBe("true");
		const pausesBeforeDisable = pauseMock.mock.calls.length;

		rerender(
			<VocabPronunciationButtons
				src="blob:http://localhost/audio-1"
				testIdPrefix="vocab-test"
				disabled={true}
			/>,
		);

		expect(pauseMock.mock.calls.length).toBeGreaterThan(pausesBeforeDisable);
		expect(
			screen.getByTestId("vocab-test-normal").getAttribute("aria-pressed"),
		).toBe("false");
		expect(
			(screen.getByTestId("vocab-test-normal") as HTMLButtonElement).disabled,
		).toBe(true);
		expect(
			(screen.getByTestId("vocab-test-slow") as HTMLButtonElement).disabled,
		).toBe(true);
	});

	it("playing a second VocabPronunciationButtons instance stops the first instance", () => {
		render(
			<>
				<VocabPronunciationButtons
					src="blob:http://localhost/audio-1"
					testIdPrefix="vocab-a"
				/>
				<VocabPronunciationButtons
					src="blob:http://localhost/audio-2"
					testIdPrefix="vocab-b"
				/>
			</>,
		);

		fireEvent.click(screen.getByTestId("vocab-a-normal"));
		expect(
			screen.getByTestId("vocab-a-normal").getAttribute("aria-pressed"),
		).toBe("true");

		fireEvent.click(screen.getByTestId("vocab-b-normal"));
		expect(
			screen.getByTestId("vocab-a-normal").getAttribute("aria-pressed"),
		).toBe("false");
		expect(
			screen.getByTestId("vocab-b-normal").getAttribute("aria-pressed"),
		).toBe("true");
	});
});

describe("VocabWordAudioControl (#1149 Web Speech API fallback & compact mode)", () => {
	const originalSpeech = window.speechSynthesis;
	const originalUtterance = window.SpeechSynthesisUtterance;

	afterEach(() => {
		cleanup();
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: originalSpeech,
		});
		Object.defineProperty(window, "SpeechSynthesisUtterance", {
			configurable: true,
			value: originalUtterance,
		});
		vi.restoreAllMocks();
	});

	it("hides smoothly when hasAudio is false and SpeechSynthesis is unsupported", () => {
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: undefined,
		});
		const { container } = render(
			<VocabWordAudioControl
				wordId="w-1"
				word="resilient"
				lang="en"
				hasAudio={false}
				testIdPrefix="vocab-ctrl"
			/>,
		);
		expect(container.firstChild).toBeNull();
	});

	it("falls back to Web Speech API at 1x and 0.6x when hasAudio is false without fallback hint", () => {
		const speak = vi.fn();
		const cancel = vi.fn();
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: { speak, cancel, getVoices: () => [] },
		});
		class FakeUtterance {
			text: string;
			lang = "";
			rate = 1;
			constructor(text: string) {
				this.text = text;
			}
		}
		Object.defineProperty(window, "SpeechSynthesisUtterance", {
			configurable: true,
			value: FakeUtterance,
		});

		const { unmount } = render(
			<VocabWordAudioControl
				wordId="w-1"
				word="resilient"
				lang="en"
				hasAudio={false}
				testIdPrefix="vocab-ctrl"
			/>,
		);

		expect(
			screen.getByTestId("vocab-ctrl").getAttribute("data-audio-source"),
		).toBe("tts");
		expect(screen.queryByTestId("vocab-ctrl-fallback-hint")).toBeNull();

		fireEvent.click(screen.getByTestId("vocab-ctrl-slow"));
		expect(speak).toHaveBeenCalledTimes(1);
		const slowUtterance = speak.mock.calls[0]?.[0] as FakeUtterance | undefined;
		expect(slowUtterance?.rate).toBe(0.6);

		unmount();
		expect(cancel).toHaveBeenCalled();
	});

	it("renders min-h-11 loading placeholder without testIdPrefix until real audio resolves, and shows fallback hint on fetch error", async () => {
		const speak = vi.fn();
		const cancel = vi.fn();
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: { speak, cancel, getVoices: () => [] },
		});
		class FakeUtterance {
			text: string;
			lang = "";
			rate = 1;
			constructor(text: string) {
				this.text = text;
			}
		}
		Object.defineProperty(window, "SpeechSynthesisUtterance", {
			configurable: true,
			value: FakeUtterance,
		});

		let resolveFirst: ((url: string) => void) | undefined;
		let rejectSecond: ((err: unknown) => void) | undefined;
		const fetchMock = vi.mocked(vocabRepo.fetchVocabAudioObjectUrl);
		fetchMock.mockImplementationOnce(
			() =>
				new Promise<string>((resolve) => {
					resolveFirst = resolve;
				}),
		);

		const { rerender } = render(
			<VocabWordAudioControl
				wordId="w-load-1"
				word="resilient"
				lang="en"
				hasAudio={true}
				testIdPrefix="vocab-ctrl"
			/>,
		);

		const loadingEl = screen.getByTestId("vocab-ctrl-loading");
		expect(loadingEl.getAttribute("role")).toBe("status");
		expect(loadingEl.className).toContain("min-h-11");
		expect(screen.queryByTestId("vocab-ctrl")).toBeNull();

		resolveFirst?.("blob:http://localhost/audio-ready");
		await waitFor(() => {
			expect(screen.getByTestId("vocab-ctrl")).toBeTruthy();
		});
		expect(
			screen.getByTestId("vocab-ctrl").getAttribute("data-audio-source"),
		).toBe("file");
		expect(screen.queryByTestId("vocab-ctrl-loading")).toBeNull();
		expect(screen.queryByTestId("vocab-ctrl-fallback-hint")).toBeNull();

		fetchMock.mockImplementationOnce(
			() =>
				new Promise<string>((_resolve, reject) => {
					rejectSecond = reject;
				}),
		);
		rerender(
			<VocabWordAudioControl
				wordId="w-load-2"
				word="habitat"
				lang="en"
				hasAudio={true}
				testIdPrefix="vocab-ctrl"
			/>,
		);
		expect(screen.getByTestId("vocab-ctrl-loading")).toBeTruthy();
		rejectSecond?.(new Error("network down"));

		await waitFor(() => {
			expect(screen.getByTestId("vocab-ctrl-fallback-hint")).toBeTruthy();
		});
		expect(
			screen.getByTestId("vocab-ctrl").getAttribute("data-audio-source"),
		).toBe("tts");
		expect(screen.getByTestId("vocab-ctrl-fallback-hint").textContent).toBe(
			"Đang phát bằng giọng đọc dự phòng của trình duyệt",
		);
	});

	it("prefers real audio when hasAudio is true, uses size-9 sm:size-8 in compact mode, and updates aria-label/source on load, play, and fallback", async () => {
		vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
		const pauseSpy = vi
			.spyOn(HTMLMediaElement.prototype, "pause")
			.mockImplementation(() => {});
		const speak = vi.fn();
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: { speak, cancel: vi.fn(), getVoices: () => [] },
		});
		class FakeUtterance {
			text: string;
			lang = "";
			rate = 1;
			constructor(text: string) {
				this.text = text;
			}
		}
		Object.defineProperty(window, "SpeechSynthesisUtterance", {
			configurable: true,
			value: FakeUtterance,
		});

		let resolveCompact: ((url: string) => void) | undefined;
		const fetchMock = vi.mocked(vocabRepo.fetchVocabAudioObjectUrl);
		fetchMock.mockClear();
		fetchMock.mockImplementationOnce(
			() =>
				new Promise<string>((resolve) => {
					resolveCompact = resolve;
				}),
		);

		const { unmount, rerender } = render(
			<VocabWordAudioControl
				wordId="w-compact"
				word="resilient"
				lang="en"
				hasAudio={true}
				variant="compact"
				autoFetch={false}
				testIdPrefix="vocab-compact"
			/>,
		);
		expect(fetchMock).not.toHaveBeenCalled();

		const compactBtn = screen.getByTestId(
			"vocab-compact-compact",
		) as HTMLButtonElement;
		expect(compactBtn.className).toContain("size-9");
		expect(compactBtn.className).toContain("sm:size-8");
		expect(compactBtn.getAttribute("data-audio-source")).toBe("file");
		expect(compactBtn.getAttribute("aria-label")).toBe(
			"Nghe phát âm resilient",
		);

		fireEvent.click(compactBtn);
		expect(compactBtn.getAttribute("aria-busy")).toBe("true");
		expect(compactBtn.getAttribute("aria-label")).toBe(
			"Đang tải phát âm resilient",
		);
		expect(compactBtn.disabled).toBe(true);

		resolveCompact?.("blob:http://localhost/audio-compact-ok");
		await waitFor(() => {
			expect(fetchMock).toHaveBeenCalledWith(
				"w-compact",
				expect.any(AbortSignal),
			);
			expect(compactBtn.getAttribute("aria-pressed")).toBe("true");
		});
		expect(compactBtn.getAttribute("aria-label")).toBe(
			"Dừng phát âm resilient",
		);

		// Toggle stop on second click
		fireEvent.click(compactBtn);
		expect(pauseSpy).toHaveBeenCalled();
		expect(compactBtn.getAttribute("aria-pressed")).toBe("false");

		// Fetch failure on compact switches data-audio-source to "tts"
		fetchMock.mockRejectedValueOnce(new Error("502"));
		rerender(
			<VocabWordAudioControl
				wordId="w-compact-fail"
				word="habitat"
				lang="en"
				hasAudio={true}
				variant="compact"
				autoFetch={false}
				testIdPrefix="vocab-compact"
			/>,
		);
		fireEvent.click(screen.getByTestId("vocab-compact-compact"));
		await waitFor(() => {
			expect(speak).toHaveBeenCalledTimes(1);
		});
		expect(
			screen
				.getByTestId("vocab-compact-compact")
				.getAttribute("data-audio-source"),
		).toBe("tts");
		unmount();
	});

	it("aborts pending compact audio fetch on unmount and revokes late object URL without playing", async () => {
		const playSpy = vi
			.spyOn(HTMLMediaElement.prototype, "play")
			.mockResolvedValue(undefined);
		vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
		const speak = vi.fn();
		vi.stubGlobal("speechSynthesis", {
			speak,
			cancel: vi.fn(),
			getVoices: () => [],
		});

		let capturedSignal: AbortSignal | undefined;
		let resolveFetch: ((url: string) => void) | undefined;
		const fetchMock = vi.mocked(vocabRepo.fetchVocabAudioObjectUrl);
		fetchMock.mockImplementationOnce(
			(_wordId, signal) =>
				new Promise<string>((resolve) => {
					capturedSignal = signal;
					resolveFetch = resolve;
				}),
		);

		const originalRevoke = URL.revokeObjectURL;
		const revokeSpy = vi.fn();
		URL.revokeObjectURL = revokeSpy;

		try {
			const { unmount } = render(
				<VocabWordAudioControl
					wordId="w-abort"
					word="resilient"
					lang="en"
					hasAudio={true}
					variant="compact"
					autoFetch={false}
					testIdPrefix="vocab-compact-abort"
				/>,
			);

			fireEvent.click(screen.getByTestId("vocab-compact-abort-compact"));
			expect(capturedSignal?.aborted).toBe(false);

			unmount();
			expect(capturedSignal?.aborted).toBe(true);

			resolveFetch?.("blob:http://localhost/late-compact-audio");
			await Promise.resolve();
			await Promise.resolve();

			expect(revokeSpy).toHaveBeenCalledWith(
				"blob:http://localhost/late-compact-audio",
			);
			expect(playSpy).not.toHaveBeenCalled();
			expect(speak).not.toHaveBeenCalled();
		} finally {
			URL.revokeObjectURL = originalRevoke;
		}
	});

	it("clicking compact word B while word A fetch is pending aborts word A and plays only word B", async () => {
		const playSpy = vi
			.spyOn(HTMLMediaElement.prototype, "play")
			.mockResolvedValue(undefined);
		vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});

		let signalA: AbortSignal | undefined;
		let resolveA: ((url: string) => void) | undefined;
		const fetchMock = vi.mocked(vocabRepo.fetchVocabAudioObjectUrl);
		fetchMock.mockImplementation((wordId, signal) => {
			if (wordId === "w-A") {
				return new Promise<string>((resolve) => {
					signalA = signal;
					resolveA = resolve;
				});
			}
			return Promise.resolve("blob:http://localhost/audio-B");
		});

		const originalRevoke = URL.revokeObjectURL;
		const revokeSpy = vi.fn();
		URL.revokeObjectURL = revokeSpy;

		try {
			render(
				<>
					<VocabWordAudioControl
						wordId="w-A"
						word="alpha"
						lang="en"
						hasAudio={true}
						variant="compact"
						autoFetch={false}
						testIdPrefix="compact-a"
					/>
					<VocabWordAudioControl
						wordId="w-B"
						word="beta"
						lang="en"
						hasAudio={true}
						variant="compact"
						autoFetch={false}
						testIdPrefix="compact-b"
					/>
				</>,
			);

			fireEvent.click(screen.getByTestId("compact-a-compact"));
			expect(signalA?.aborted).toBe(false);
			expect(
				(screen.getByTestId("compact-a-compact") as HTMLButtonElement).disabled,
			).toBe(true);

			// Bấm từ B trong lúc từ A đang tải
			fireEvent.click(screen.getByTestId("compact-b-compact"));

			expect(signalA?.aborted).toBe(true);
			expect(
				(screen.getByTestId("compact-a-compact") as HTMLButtonElement).disabled,
			).toBe(false);
			expect(
				screen.getByTestId("compact-a-compact").getAttribute("aria-pressed"),
			).toBe("false");

			await waitFor(() => {
				expect(playSpy).toHaveBeenCalledTimes(1);
				expect(
					screen.getByTestId("compact-b-compact").getAttribute("aria-pressed"),
				).toBe("true");
			});

			// Resolve trễ của từ A bị thu hồi và không phát đè
			resolveA?.("blob:http://localhost/audio-A-late");
			await Promise.resolve();
			await Promise.resolve();
			expect(revokeSpy).toHaveBeenCalledWith(
				"blob:http://localhost/audio-A-late",
			);
			expect(playSpy).toHaveBeenCalledTimes(1);
		} finally {
			URL.revokeObjectURL = originalRevoke;
		}
	});
});
