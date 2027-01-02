// @vitest-environment jsdom
import { claimAudioPlayback } from "@teacher-os/ui/lib/audio-playback-coordinator";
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
const sentenceInList = (stem: string) =>
	within(
		screen.getByRole("complementary", { name: "Danh sách câu shadowing" }),
	).getByText(stem);

beforeEach(() => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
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
		fireEvent.click(screen.getByRole("button", { name: "0.75×" }));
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
