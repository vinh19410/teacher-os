// @vitest-environment jsdom
import { claimAudioPlayback } from "@teacher-os/ui/lib/audio-playback-coordinator";
import { loadEnglishIpa } from "@teacher-os/ui/lib/english-ipa";
import { YOUTUBE_EMBED_ORIGIN } from "@teacher-os/ui/lib/youtube-embed";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	ShadowingLessonWorkspace,
	type ShadowingLessonWorkspaceProps,
} from "./shadowing-lesson-workspace";

const SENTENCES = [
	{ stem: "Look at this city!", startMs: 10_480, endMs: 11_460 },
	{ stem: "What a cool witch.", startMs: 16_740, endMs: 17_620 },
	{ stem: "This one has no marks." },
];

const speak = vi.fn();
const onCommitProgress = vi.fn();
let commands: { func: string; args: unknown[] }[] = [];

function renderLesson(over: Partial<ShadowingLessonWorkspaceProps> = {}) {
	render(
		<ShadowingLessonWorkspace
			mode="take"
			title="Kiki"
			sentences={SENTENCES}
			progressByIndex={{}}
			onCommitProgress={onCommitProgress}
			onResetProgress={vi.fn()}
			youtubeId="t6-fT0hjTvc"
			{...over}
		/>,
	);
}

const frame = () =>
	document.querySelector<HTMLIFrameElement>("iframe") as HTMLIFrameElement;

/** Gửi một tin như thể trình nhúng YouTube gửi. */
function fromPlayer(event: string, info?: unknown) {
	act(() => {
		window.dispatchEvent(
			new MessageEvent("message", {
				origin: YOUTUBE_EMBED_ORIGIN,
				source: frame().contentWindow,
				data: JSON.stringify({ event, info }),
			}),
		);
	});
}

function connectPlayer() {
	const target = frame().contentWindow as Window;
	vi.spyOn(target, "postMessage").mockImplementation(((raw: string) => {
		const message = JSON.parse(raw);
		if (message.event === "command") commands.push(message);
	}) as typeof target.postMessage);
	fireEvent.load(frame());
	fromPlayer("onReady");
	commands = [];
}

const sent = (func: string) =>
	commands.filter((command) => command.func === func);
const listenButton = () =>
	screen.getByRole("button", { name: /Nghe mẫu|Dừng nghe/ });
const chooseSpeed = (value: string) =>
	fireEvent.change(screen.getByLabelText("Tốc độ đọc mẫu"), {
		target: { value },
	});
const autoStop = () => screen.queryByRole("button", { name: "Tự động dừng" });
const position = () =>
	screen.getByTestId("shadowing-sentence-pos").textContent ?? "";
/** Video báo đang chạy ở giây `from`, rồi chạy thêm `seconds` giây. */
function videoRuns(from: number, seconds: number) {
	fromPlayer("onStateChange", 1);
	fromPlayer("infoDelivery", { currentTime: from, playbackRate: 1 });
	act(() => vi.advanceTimersByTime(seconds * 1000));
}
const sentenceInList = (stem: string) =>
	within(
		screen.getByRole("complementary", { name: "Danh sách câu shadowing" }),
	).getByText(stem);

beforeEach(() => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	window.localStorage.clear();
	commands = [];
	speak.mockClear();
	onCommitProgress.mockClear();
	vi.stubGlobal("speechSynthesis", {
		speak,
		cancel: vi.fn(),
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
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe("shadowing lesson with the original video", () => {
	it("plays the chosen sentence from its start and stops at its end", () => {
		renderLesson();
		connectPlayer();
		expect(sent("playVideo")).toHaveLength(0);

		fireEvent.click(sentenceInList("What a cool witch."));
		expect(sent("seekTo").at(-1)?.args).toEqual([16.74, true]);
		expect(sent("playVideo")).toHaveLength(1);
		expect(listenButton().textContent).toContain("Dừng nghe");

		fromPlayer("onStateChange", 1);
		fromPlayer("infoDelivery", { currentTime: 16.74, playbackRate: 1 });
		act(() => vi.advanceTimersByTime(700));
		expect(sent("pauseVideo")).toHaveLength(0);
		act(() => vi.advanceTimersByTime(250));
		expect(sent("pauseVideo")).toHaveLength(1);
		expect(listenButton().textContent).toContain("Nghe mẫu");
		expect(speak).not.toHaveBeenCalled();
	});

	it("uses the chosen speed, and Space plays then stops", () => {
		renderLesson();
		connectPlayer();
		chooseSpeed("0.75");
		commands = [];
		fireEvent.keyDown(document.body, { key: " " });
		expect(sent("setPlaybackRate").at(-1)?.args).toEqual([0.75]);
		expect(sent("seekTo").at(-1)?.args).toEqual([10.48, true]);
		fireEvent.keyDown(document.body, { key: " ", repeat: true });
		expect(sent("pauseVideo")).toHaveLength(0);
		fireEvent.keyDown(document.body, { key: " " });
		expect(sent("pauseVideo")).toHaveLength(1);
	});

	it("pauses the video for a word lookup, and closes the lookup when the video plays again", async () => {
		renderLesson({
			dictionary: { lookupWord: () => new Promise(() => {}) },
		});
		connectPlayer();
		fireEvent.click(sentenceInList("What a cool witch."));
		fromPlayer("onStateChange", 1);
		const word = screen.getByRole("button", { name: "cool" });
		fireEvent.click(word, { detail: 1 });
		expect(sent("pauseVideo")).toHaveLength(1);
		expect(screen.getByTestId("quick-dictionary-popover")).toBeTruthy();
		fromPlayer("onStateChange", 2);
		expect(screen.getByTestId("quick-dictionary-popover")).toBeTruthy();

		// Người học bấm nút phát của YouTube: trang chỉ biết qua trạng thái video.
		await act(async () => {
			frame().focus();
			window.dispatchEvent(new Event("blur"));
			vi.advanceTimersByTime(10);
		});
		fromPlayer("onStateChange", 1);
		expect(screen.queryByTestId("quick-dictionary-popover")).toBeNull();
	});

	it("reads a sentence without marks with the machine voice, and only when asked", () => {
		renderLesson();
		connectPlayer();
		fireEvent.click(sentenceInList("This one has no marks."));
		expect(speak).not.toHaveBeenCalled();
		fireEvent.click(listenButton());
		expect(speak).toHaveBeenCalledTimes(1);
		expect(sent("playVideo")).toHaveLength(0);
	});

	it("shows no video at all when the lesson has no marks", () => {
		renderLesson({ sentences: [{ stem: "Plain." }, { stem: "Other." }] });
		expect(document.querySelector("iframe")).toBeNull();
		fireEvent.click(sentenceInList("Other."));
		expect(speak).not.toHaveBeenCalled();
	});

	it("stops the video for a recording and keeps it stopped while recording", async () => {
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: { getUserMedia: () => new Promise(() => undefined) },
		});
		renderLesson();
		connectPlayer();
		fireEvent.click(listenButton());
		fromPlayer("onStateChange", 1);
		commands = [];
		fireEvent.click(screen.getByRole("button", { name: "Bắt đầu ghi âm" }));
		expect(sent("pauseVideo").length).toBeGreaterThan(0);
		fromPlayer("onStateChange", 2);

		// Học viên bấm nút phát của YouTube khi đang chờ quyền micro.
		commands = [];
		fromPlayer("onStateChange", 1);
		expect(sent("pauseVideo")).toHaveLength(1);
	});

	it("falls back to the machine voice when the video is gone, and the lesson still takes answers", async () => {
		renderLesson();
		connectPlayer();
		fireEvent.click(listenButton());
		fromPlayer("onError", 100);
		expect(speak).toHaveBeenCalledTimes(1);
		expect(document.querySelector("iframe")).toBeNull();
		expect(screen.getByText(/Không phát được video/).textContent).toContain(
			"giọng máy",
		);

		fireEvent.click(screen.getByRole("button", { name: /Gõ câu để/ }));
		fireEvent.change(screen.getByLabelText(/Gõ lại câu/), {
			target: { value: "Look at this city" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Chấm thử" }));
		await waitFor(() => expect(onCommitProgress).toHaveBeenCalledTimes(1));

		fireEvent.click(screen.getByRole("button", { name: "Thử lại video" }));
		expect(document.querySelector("iframe")).not.toBeNull();
	});

	it("plays the lesson MP3 before the machine voice when the video is gone", () => {
		const play = vi
			.spyOn(HTMLMediaElement.prototype, "play")
			.mockResolvedValue(undefined);
		vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
		renderLesson({ hasAudio: true, audioSrc: "/lesson.mp3" });
		connectPlayer();
		fireEvent.click(listenButton());
		fromPlayer("onError", 150);
		expect(play).toHaveBeenCalledTimes(1);
		expect(speak).not.toHaveBeenCalled();
		expect(screen.getByText(/Không phát được video/).textContent).toContain(
			"audio của bài",
		);

		const audio = document.querySelector("audio") as HTMLAudioElement;
		fireEvent.error(audio);
		expect(speak).toHaveBeenCalledTimes(1);
	});

	it("tries the MP3 again after one failure, then offers a retry instead of waiting each time", () => {
		const play = vi
			.spyOn(HTMLMediaElement.prototype, "play")
			.mockResolvedValue(undefined);
		vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
		renderLesson({ youtubeId: null, hasAudio: true, audioSrc: "/lesson.mp3" });
		expect(document.querySelector("iframe")).toBeNull();
		const audio = document.querySelector("audio") as HTMLAudioElement;
		const retry = () =>
			screen.queryByRole("button", { name: "Thử lại audio của bài" });

		fireEvent.click(listenButton());
		fireEvent.error(audio);
		expect(speak).toHaveBeenCalledTimes(1);
		expect(retry()).toBeNull();

		fireEvent.click(sentenceInList("What a cool witch."));
		expect(play).toHaveBeenCalledTimes(2);
		fireEvent.error(audio);
		expect(speak).toHaveBeenCalledTimes(2);

		fireEvent.click(sentenceInList("Look at this city!"));
		expect(play).toHaveBeenCalledTimes(2);
		fireEvent.click(retry() as HTMLElement);
		expect(document.activeElement?.getAttribute("role")).toBe("group");
		fireEvent.click(listenButton());
		expect(play).toHaveBeenCalledTimes(3);
	});

	it("keeps the keyboard in the lesson when the video is turned off and on", async () => {
		renderLesson();
		connectPlayer();
		fireEvent.click(listenButton());
		fromPlayer("onAutoplayBlocked");
		const region = screen.getByText(/chưa cho tự phát/);
		fireEvent.click(screen.getByRole("button", { name: /Dùng giọng máy/ }));
		expect(region.textContent).toContain("Đã tắt video");
		expect(document.activeElement?.getAttribute("role")).toBe("group");
		fireEvent.click(screen.getByRole("button", { name: "Bật lại video" }));
		expect(document.querySelector("iframe")).not.toBeNull();
		expect(document.activeElement?.getAttribute("role")).toBe("group");
	});

	it("keeps the video when the browser only blocks autoplay", () => {
		renderLesson();
		connectPlayer();
		fireEvent.click(listenButton());
		fromPlayer("onAutoplayBlocked");
		expect(screen.getByText(/chưa cho tự phát/)).toBeTruthy();
		expect(document.querySelector("iframe")).not.toBeNull();
		fireEvent.click(listenButton());
		expect(sent("playVideo")).toHaveLength(2);
	});

	it("stops the video on the summary", () => {
		renderLesson();
		connectPlayer();
		fireEvent.click(listenButton());
		fromPlayer("onStateChange", 1);
		fireEvent.click(screen.getByRole("tab", { name: /Tổng kết/ }));
		expect(sent("pauseVideo").length).toBeGreaterThan(0);
	});

	it("does not read every chosen sentence aloud once only the machine voice is left", () => {
		renderLesson();
		connectPlayer();
		fromPlayer("onError", 100);
		fireEvent.click(sentenceInList("What a cool witch."));
		expect(speak).not.toHaveBeenCalled();
		fireEvent.click(listenButton());
		expect(speak).toHaveBeenCalledTimes(1);
	});

	it("keeps the MP3 in charge after the video fails, so the next sound stops it", () => {
		vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
		const pause = vi
			.spyOn(HTMLMediaElement.prototype, "pause")
			.mockImplementation(() => {});
		renderLesson({ hasAudio: true, audioSrc: "/lesson.mp3" });
		connectPlayer();
		fireEvent.click(listenButton());
		fromPlayer("onError", 150);
		expect(listenButton().textContent).toContain("Dừng nghe");
		pause.mockClear();
		act(() => {
			claimAudioPlayback({ element: null, stop: () => undefined });
		});
		expect(pause).toHaveBeenCalled();
		expect(listenButton().textContent).toContain("Nghe mẫu");
	});
});

describe("speed", () => {
	const spokenRates = () =>
		speak.mock.calls.map(([utterance]) => utterance.rate as number);
	const plain = { sentences: [{ stem: "x".repeat(111) }], youtubeId: null };

	it("reads slower and slower with the machine voice, down to the slowest speed", () => {
		renderLesson(plain);
		for (const speed of ["1", "0.5", "0.25"]) {
			chooseSpeed(speed);
			fireEvent.click(listenButton());
			fireEvent.click(listenButton());
		}
		const [normal = 0, half = 0, quarter = 0] = spokenRates();
		expect(half / normal).toBeCloseTo(0.5);
		expect(quarter / normal).toBeCloseTo(0.25);
	});

	it("does not cut a long sentence short at the slowest speed", () => {
		renderLesson(plain);
		chooseSpeed("0.25");
		fireEvent.click(listenButton());
		act(() => vi.advanceTimersByTime(45_000));
		expect(listenButton().textContent).toContain("Dừng nghe");
		act(() => vi.advanceTimersByTime(40_000));
		expect(listenButton().textContent).toContain("Nghe mẫu");
	});

	it("gives the machine voice a new speed from its next repeat", () => {
		renderLesson(plain);
		fireEvent.click(screen.getByRole("button", { name: "2×" }));
		fireEvent.click(listenButton());
		chooseSpeed("0.5");
		expect(spokenRates()).toHaveLength(1);
		act(() => speak.mock.calls[0]?.[0].onend());
		act(() => vi.advanceTimersByTime(500));
		const [first = 0, second = 0] = spokenRates();
		expect(second / first).toBeCloseTo(0.5);
	});

	it("leaves Google's network voice for slow speech, which Chrome would cut off", () => {
		const google = {
			name: "Google US English",
			lang: "en-US",
			localService: false,
		};
		const local = { name: "Samantha", lang: "en-US", localService: true };
		vi.stubGlobal("speechSynthesis", {
			speak,
			cancel: vi.fn(),
			getVoices: () => [google, local],
		});
		renderLesson(plain);
		fireEvent.click(listenButton());
		fireEvent.click(listenButton());
		chooseSpeed("0.5");
		fireEvent.click(listenButton());
		expect(speak.mock.calls.map(([item]) => item.voice)).toEqual([
			google,
			local,
		]);
	});

	it("changes the speed of a playing video at once", () => {
		renderLesson();
		connectPlayer();
		fireEvent.click(listenButton());
		videoRuns(10.48, 0.1);
		commands = [];
		chooseSpeed("2");
		expect(commands.map(({ func, args }) => [func, ...args])).toEqual([
			["setPlaybackRate", 2],
		]);
	});

	it("remembers the choices after a reload, and survives a broken value", () => {
		renderLesson();
		chooseSpeed("1.75");
		fireEvent.click(screen.getByRole("button", { name: "3×" }));
		fireEvent.click(autoStop() as HTMLElement);
		cleanup();
		renderLesson();
		const speed = () =>
			(screen.getByLabelText("Tốc độ đọc mẫu") as HTMLSelectElement).value;
		expect(speed()).toBe("1.75");
		expect(
			screen.getByRole("button", { name: "3×" }).getAttribute("aria-pressed"),
		).toBe("true");
		expect(autoStop()?.getAttribute("aria-pressed")).toBe("false");
		cleanup();
		window.localStorage.setItem("teacher-os:shadowing-settings", '{"rate":9');
		renderLesson();
		expect(speed()).toBe("1");
		expect(autoStop()?.getAttribute("aria-pressed")).toBe("true");
	});

	it("sets the remembered speed on the video before anyone presses play", () => {
		window.localStorage.setItem(
			"teacher-os:shadowing-settings",
			JSON.stringify({ rate: 0.5 }),
		);
		renderLesson();
		const target = frame().contentWindow as Window;
		const post = vi.spyOn(target, "postMessage").mockImplementation(() => {});
		fireEvent.load(frame());
		// Trình nhúng có thể bỏ qua lệnh gửi trước `onReady`: phải gửi lại sau đó.
		fromPlayer("initialDelivery", { playerState: -1, currentTime: 0 });
		post.mockClear();
		fromPlayer("onReady");
		const rates = post.mock.calls
			.map(([raw]) => JSON.parse(raw as string))
			.filter((message) => message.func === "setPlaybackRate");
		expect(rates.map((message) => message.args)).toEqual([[0.5]]);
	});

	it("gives the keyboard back after a visit to the summary, and on Esc anywhere in the lesson", () => {
		renderLesson();
		const lesson = screen.getByRole("group", { name: /Luyện shadowing/ });
		fireEvent.click(screen.getByRole("tab", { name: /Tổng kết/ }));
		const tab = screen.getByRole("tab", { name: /Luyện từng câu/ });
		tab.focus();
		fireEvent.click(tab, { detail: 1 });
		expect(document.activeElement).toBe(lesson);
		tab.focus();
		fireEvent.keyDown(tab, { key: "Escape" });
		expect(document.activeElement).toBe(lesson);
		// Đã ở khung bài thì Esc là của lớp bên ngoài.
		expect(fireEvent.keyDown(lesson, { key: "Escape" })).toBe(true);
	});

	it("gives the keyboard back to the lesson after a mouse click, and on Esc after a key press", () => {
		renderLesson();
		const toggle = autoStop() as HTMLElement;
		const inLesson = () =>
			document.activeElement?.contains(toggle) &&
			document.activeElement !== toggle &&
			document.activeElement !== document.body;
		toggle.focus();
		fireEvent.click(toggle, { detail: 1 });
		expect(inLesson()).toBe(true);

		const select = screen.getByLabelText("Tốc độ đọc mẫu");
		select.focus();
		fireEvent.keyDown(select, { key: "ArrowDown" });
		chooseSpeed("0.5");
		expect(document.activeElement).toBe(select);
		const outer = vi.fn();
		document.addEventListener("keydown", outer);
		fireEvent.keyDown(select, { key: "Escape" });
		document.removeEventListener("keydown", outer);
		expect(inLesson()).toBe(true);
		expect(outer).not.toHaveBeenCalled();

		select.focus();
		fireEvent.pointerDown(select);
		chooseSpeed("2");
		expect(inLesson()).toBe(true);
	});
});

describe("auto-stop", () => {
	const FIRST = { stem: "First one.", startMs: 1_000, endMs: 2_000 };
	const SECOND = { stem: "Second one.", startMs: 2_000, endMs: 3_000 };
	const THIRD = { stem: "Third one.", startMs: 3_500, endMs: 4_500 };
	const UNMARKED = { stem: "No marks." };
	const TOUCHING = [FIRST, SECOND, THIRD];
	const openRunning = (over: Partial<ShadowingLessonWorkspaceProps> = {}) => {
		renderLesson({ sentences: TOUCHING, ...over });
		connectPlayer();
		fireEvent.click(autoStop() as HTMLElement);
	};
	const activeInList = (stem: string) =>
		sentenceInList(stem).closest("[aria-current]") !== null;

	it("is on at first, and then stops after one sentence", () => {
		renderLesson({ sentences: TOUCHING });
		connectPlayer();
		expect(autoStop()?.getAttribute("aria-pressed")).toBe("true");
		fireEvent.click(listenButton());
		videoRuns(1, 3);
		expect(position()).toContain("Câu 01");
		expect(sent("pauseVideo")).toHaveLength(1);
	});

	it("plays the lesson to its last sentence without a break, and the list follows", () => {
		openRunning();
		fireEvent.click(listenButton());
		videoRuns(1, 0.9);
		expect(activeInList("First one.")).toBe(true);
		act(() => vi.advanceTimersByTime(200));
		expect(activeInList("Second one.")).toBe(true);
		expect(position()).toContain("Câu 02");
		expect(listenButton().textContent).toContain("Dừng nghe");
		act(() => vi.advanceTimersByTime(1_000));
		expect(activeInList("Third one.")).toBe(true);
		expect(sent("pauseVideo")).toHaveLength(0);
		act(() => vi.advanceTimersByTime(2_000));
		expect(sent("pauseVideo")).toHaveLength(1);
		expect(sent("seekTo")).toHaveLength(1);
		expect(position()).toContain("Câu 03");
		expect(listenButton().textContent).toContain("Nghe mẫu");
	});

	it("repeats each sentence the chosen number of times before moving on", () => {
		openRunning();
		fireEvent.click(screen.getByRole("button", { name: "2×" }));
		fireEvent.click(listenButton());
		videoRuns(1, 1.05);
		expect(position()).toContain("Câu 01");
		fromPlayer("onStateChange", 2);
		act(() => vi.advanceTimersByTime(500));
		expect(sent("seekTo")).toHaveLength(2);
		videoRuns(1, 1.05);
		expect(position()).toContain("Câu 02");
		expect(sent("pauseVideo")).toHaveLength(1);
	});

	it("stops at the end of the sentence when it is turned back on midway", () => {
		openRunning();
		fireEvent.click(listenButton());
		videoRuns(1, 0.5);
		fireEvent.click(autoStop() as HTMLElement);
		act(() => vi.advanceTimersByTime(2_000));
		expect(position()).toContain("Câu 01");
		expect(sent("pauseVideo")).toHaveLength(1);
	});

	it("reads an unmarked sentence with the machine voice, then goes back to the video", async () => {
		openRunning({ sentences: [FIRST, UNMARKED, THIRD] });
		fireEvent.click(listenButton());
		videoRuns(1, 1.1);
		await act(async () => {});
		expect(position()).toContain("Câu 02");
		expect(speak.mock.calls[0]?.[0].text).toBe("No marks.");
		fromPlayer("onStateChange", 2);
		commands = [];
		await act(async () => speak.mock.calls[0]?.[0].onend());
		expect(position()).toContain("Câu 03");
		expect(sent("seekTo")[0]?.args).toEqual([3.5, true]);
		expect(sent("playVideo")).toHaveLength(1);
	});

	it("runs on through the lesson MP3 too, and around an unmarked sentence", async () => {
		const play = vi
			.spyOn(HTMLMediaElement.prototype, "play")
			.mockResolvedValue(undefined);
		vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
		vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockReturnValue(
			false,
		);
		renderLesson({
			sentences: [FIRST, SECOND, UNMARKED, THIRD],
			youtubeId: null,
			hasAudio: true,
			audioSrc: "/lesson.mp3",
		});
		fireEvent.click(autoStop() as HTMLElement);
		const audio = document.querySelector("audio") as HTMLAudioElement;
		/** Thẻ audio đang ở đúng cuối câu. */
		const reaches = (seconds: number) =>
			act(async () => {
				audio.currentTime = seconds;
				fireEvent(audio, new Event("timeupdate"));
			});
		fireEvent.click(listenButton());
		fireEvent(audio, new Event("seeked"));
		await reaches(2);
		expect(position()).toContain("Câu 02");
		expect(play).toHaveBeenCalledTimes(1);
		await reaches(3);
		expect(position()).toContain("Câu 03");
		expect(speak.mock.calls[0]?.[0].text).toBe("No marks.");
		await act(async () => speak.mock.calls[0]?.[0].onend());
		expect(position()).toContain("Câu 04");
		expect(play).toHaveBeenCalledTimes(2);
	});

	it("stops the lesson, not the old sentence again, when Space follows a click in the list", () => {
		openRunning();
		const row = sentenceInList("First one.").closest("button") as HTMLElement;
		row.focus();
		fireEvent.click(row, { detail: 1 });
		videoRuns(1, 1.1);
		expect(position()).toContain("Câu 02");
		expect(document.activeElement).not.toBe(row);
		fireEvent.keyDown(document.activeElement as Element, { key: " " });
		expect(sent("pauseVideo")).toHaveLength(1);
		expect(position()).toContain("Câu 02");
	});

	it("reads the sentence on screen when the video breaks after moving on", () => {
		openRunning();
		fireEvent.click(listenButton());
		videoRuns(1, 1.1);
		fromPlayer("onError", 150);
		expect(position()).toContain("Câu 02");
		expect(speak.mock.calls.map(([item]) => item.text)).toEqual([
			"Second one.",
		]);
	});

	it("does not pull the page to the video when it moves on by itself", async () => {
		const scroll = vi.fn();
		Element.prototype.scrollIntoView = scroll;
		vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
			new DOMRect(0, -500, 300, 200),
		);
		openRunning({ sentences: [FIRST, UNMARKED, THIRD] });
		fireEvent.click(listenButton());
		expect(scroll).toHaveBeenCalled();
		videoRuns(1, 1.1);
		await act(async () => {});
		scroll.mockClear();
		await act(async () => speak.mock.calls[0]?.[0].onend());
		expect(position()).toContain("Câu 03");
		expect(scroll.mock.contexts).not.toContain(frame().parentElement);
		// jsdom không có sẵn hàm này.
		Reflect.deleteProperty(Element.prototype, "scrollIntoView");
	});

	it("records the sentence on screen when R lands right as the lesson moves on", async () => {
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: {
				getUserMedia: async () => ({ getTracks: () => [{ stop: vi.fn() }] }),
			},
		});
		vi.stubGlobal(
			"MediaRecorder",
			class {
				state = "inactive";
				ondataavailable: ((event: { data: Blob }) => void) | null = null;
				onstop: (() => void) | null = null;
				start() {
					this.state = "recording";
				}
				stop() {
					this.state = "inactive";
					this.ondataavailable?.({ data: new Blob(["abc"]) });
					this.onstop?.();
				}
			},
		);
		URL.createObjectURL = () => "blob:mine";
		URL.revokeObjectURL = () => undefined;
		openRunning();
		fireEvent.click(listenButton());
		videoRuns(1, 0.9);
		await act(async () => {
			vi.advanceTimersByTime(200);
			document.body.dispatchEvent(
				new KeyboardEvent("keydown", { key: "r", bubbles: true }),
			);
		});
		expect(position()).toContain("Câu 02");
		await act(async () => void fireEvent.keyDown(document.body, { key: "r" }));
		const mine = () =>
			screen.queryByRole("button", { name: "Nghe lại giọng bạn" });
		expect(mine()).toBeTruthy();

		// Còn chờ tự chấm thì bài đứng lại ở câu này.
		fromPlayer("onStateChange", 2);
		fireEvent.click(listenButton());
		videoRuns(2, 2);
		expect(position()).toContain("Câu 02");
		fireEvent.click(sentenceInList("First one."));
		expect(mine()).toBeNull();
	});

	it("waits while the learner stands in the typing box", () => {
		openRunning();
		fireEvent.click(listenButton());
		videoRuns(1, 0.5);
		fireEvent.click(screen.getByRole("button", { name: /Gõ câu để/ }));
		expect(document.activeElement).toBe(screen.getByLabelText(/Gõ lại câu/));
		act(() => vi.advanceTimersByTime(2_000));
		expect(position()).toContain("Câu 01");
		expect(screen.getByLabelText(/Gõ lại câu/)).toBeTruthy();
	});

	it("does not give the new sentence a mark meant for the one before", () => {
		openRunning();
		fireEvent.click(listenButton());
		videoRuns(1, 1.1);
		expect(position()).toContain("Câu 02");
		const pass = screen.getByRole("button", { name: "Tự đánh giá đạt" });
		fireEvent.click(pass);
		expect(onCommitProgress).not.toHaveBeenCalled();
		act(() => vi.advanceTimersByTime(600));
		fireEvent.click(pass);
		expect(onCommitProgress.mock.calls[0]?.[0]).toBe(1);
	});

	it("keeps the keyboard in the lesson when the focused word goes with its sentence", () => {
		openRunning({ dictionary: { lookupWord: () => new Promise(() => {}) } });
		fireEvent.click(listenButton());
		videoRuns(1, 0.5);
		screen.getByRole("button", { name: "First" }).focus();
		act(() => vi.advanceTimersByTime(700));
		expect(position()).toContain("Câu 02");
		expect(document.activeElement?.getAttribute("role")).toBe("group");
	});

	it("says so when the machine voice hangs, and stays there", () => {
		openRunning({ sentences: [UNMARKED, SECOND] });
		fireEvent.click(listenButton());
		act(() => vi.advanceTimersByTime(10_000));
		expect(position()).toContain("Câu 01");
		const notice = () =>
			screen.queryByText("Trình duyệt chưa đọc được câu này.");
		expect(notice()).toBeTruthy();

		// Đọc được mà thiếu sự kiện kết thúc thì không phải là hỏng.
		fireEvent.click(listenButton());
		expect(notice()).toBeTruthy();
		act(() => speak.mock.calls[1]?.[0].onstart());
		expect(notice()).toBeNull();
		act(() => vi.advanceTimersByTime(10_000));
		expect(listenButton().textContent).toContain("Nghe mẫu");
		expect(notice()).toBeNull();
		expect(screen.getByText(/Giọng máy đã dừng/)).toBeTruthy();
	});

	it("forgives a broken MP3 once a later sentence has played well", async () => {
		const play = vi
			.spyOn(HTMLMediaElement.prototype, "play")
			.mockResolvedValue(undefined);
		vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
		vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockReturnValue(
			false,
		);
		renderLesson({
			sentences: TOUCHING,
			youtubeId: null,
			hasAudio: true,
			audioSrc: "/lesson.mp3",
		});
		fireEvent.click(autoStop() as HTMLElement);
		const audio = document.querySelector("audio") as HTMLAudioElement;
		fireEvent.click(listenButton());
		fireEvent.error(audio);
		expect(speak.mock.calls[0]?.[0].text).toBe("First one.");
		await act(async () => speak.mock.calls[0]?.[0].onend());
		expect(play).toHaveBeenCalledTimes(2);
		fireEvent(audio, new Event("seeked"));
		await act(async () => {
			audio.currentTime = 3;
			fireEvent(audio, new Event("timeupdate"));
		});
		expect(position()).toContain("Câu 03");
		fireEvent.error(audio);
		expect(speak.mock.calls[1]?.[0].text).toBe("Third one.");
		expect(
			screen.queryByRole("button", { name: "Thử lại audio của bài" }),
		).toBeNull();
	});

	it("does not run through the lesson when the machine voice fails", async () => {
		openRunning({ sentences: [UNMARKED, SECOND] });
		fireEvent.click(listenButton());
		await act(async () =>
			speak.mock.calls[0]?.[0].onerror({ error: "synthesis-failed" }),
		);
		expect(position()).toContain("Câu 01");
		expect(screen.getByText("Trình duyệt chưa đọc được câu này.")).toBeTruthy();
	});

	it("skips an unmarked sentence nobody can read", () => {
		vi.stubGlobal("speechSynthesis", undefined);
		vi.stubGlobal("SpeechSynthesisUtterance", undefined);
		openRunning({ sentences: [FIRST, UNMARKED, THIRD] });
		fireEvent.click(listenButton());
		videoRuns(1, 1.1);
		expect(position()).toContain("Câu 03");
	});

	it("stays on the sentence when recording starts", () => {
		const getUserMedia = vi.fn(() => new Promise(() => undefined));
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: { getUserMedia },
		});
		openRunning();
		fireEvent.click(listenButton());
		videoRuns(1, 0.5);
		fireEvent.keyDown(document.body, { key: "r" });
		expect(getUserMedia).toHaveBeenCalledTimes(1);
		expect(sent("pauseVideo").length).toBeGreaterThan(0);
		act(() => vi.advanceTimersByTime(3_000));
		expect(position()).toContain("Câu 01");
	});

	it("applies a key pressed in the same instant to the new sentence", () => {
		openRunning();
		fireEvent.click(listenButton());
		videoRuns(1, 0.9);
		act(() => {
			vi.advanceTimersByTime(200);
			// Trang chưa vẽ lại.
			expect(position()).toContain("Câu 01");
			document.body.dispatchEvent(
				new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
			);
		});
		expect(position()).toContain("Câu 03");
	});

	it("waits while a typed answer is unfinished or being scored, and moves on afterwards", async () => {
		openRunning();
		fireEvent.click(screen.getByRole("button", { name: /Gõ câu để/ }));
		const input = screen.getByLabelText(/Gõ lại câu/) as HTMLInputElement;
		fireEvent.change(input, { target: { value: "First" } });
		fireEvent.click(listenButton());
		videoRuns(1, 2);
		expect(position()).toContain("Câu 01");
		expect(input.value).toBe("First");
		fromPlayer("onStateChange", 2);

		fireEvent.click(screen.getByRole("button", { name: "Chấm thử" }));
		input.blur();
		fireEvent.click(listenButton());
		videoRuns(1, 2);
		expect(position()).toContain("Câu 01");
		fromPlayer("onStateChange", 2);

		// Điểm có sau khi biết kết quả tải phiên âm; ở đây tải hỏng nên chấm theo chữ.
		await act(async () => void (await loadEnglishIpa().catch(() => null)));
		expect(onCommitProgress.mock.calls[0]?.[0]).toBe(0);
		fireEvent.click(listenButton());
		videoRuns(1, 1.1);
		expect(position()).toContain("Câu 02");
		expect(screen.queryByLabelText(/Gõ lại câu/)).toBeNull();
	});

	it("does not move on behind a dialog of the page", () => {
		const props: ShadowingLessonWorkspaceProps = {
			mode: "take",
			title: "Kiki",
			sentences: TOUCHING,
			progressByIndex: {},
			onCommitProgress,
			onResetProgress: vi.fn(),
			youtubeId: "t6-fT0hjTvc",
		};
		const { rerender } = render(<ShadowingLessonWorkspace {...props} />);
		connectPlayer();
		fireEvent.click(autoStop() as HTMLElement);
		fireEvent.click(listenButton());
		videoRuns(1, 0.5);
		rerender(<ShadowingLessonWorkspace {...props} shortcutsDisabled />);
		act(() => vi.advanceTimersByTime(3_000));
		expect(position()).toContain("Câu 01");
	});

	it("has no switch once only the machine voice is left, and stops there", async () => {
		renderLesson({ sentences: [{ stem: "Plain." }, { stem: "Other." }] });
		expect(autoStop()).toBeNull();
		cleanup();

		openRunning();
		fireEvent.click(listenButton());
		videoRuns(1, 0.3);
		fromPlayer("onError", 100);
		expect(autoStop()).toBeNull();
		expect(speak).toHaveBeenCalledTimes(1);
		await act(async () => speak.mock.calls[0]?.[0].onend());
		expect(speak).toHaveBeenCalledTimes(1);
		expect(position()).toContain("Câu 01");
	});
});

describe("keyboard after the video was touched", () => {
	const touch = async (key?: string) => {
		await act(async () => {
			if (key) fireEvent.keyDown(document.body, { key });
			frame().focus();
			window.dispatchEvent(new Event("blur"));
			vi.advanceTimersByTime(10);
		});
	};

	it("comes back once the mouse leaves the video, but not from someone who tabbed in", async () => {
		renderLesson();
		connectPlayer();
		await touch();
		expect(document.activeElement).toBe(frame());
		fireEvent.mouseLeave(frame());
		expect(document.activeElement).not.toBe(frame());

		await touch("Tab");
		fireEvent.mouseLeave(frame());
		expect(document.activeElement).toBe(frame());
	});
});
