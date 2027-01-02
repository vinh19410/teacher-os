// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
	createEnglishIpa,
	loadEnglishIpa,
} from "@teacher-os/ui/lib/english-ipa";
import { YOUTUBE_EMBED_ORIGIN } from "@teacher-os/ui/lib/youtube-embed";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	ShadowingLessonWorkspace,
	type ShadowingLessonWorkspaceProps,
	type ShadowingSentenceItem,
} from "./shadowing-lesson-workspace";

vi.mock("@teacher-os/ui/lib/english-ipa", async (importOriginal) => ({
	...(await importOriginal<typeof import("@teacher-os/ui/lib/english-ipa")>()),
	loadEnglishIpa: vi.fn(),
}));

/** Bài Kiki thật: 12 câu, có câu liền mốc và có khoảng lặng dài. */
const KIKI = JSON.parse(
	readFileSync(
		resolve(
			process.cwd(),
			"../db/seed-data/study-packs/shadowing-samples.json",
		),
		"utf8",
	),
).exercises[0] as {
	transcript: string;
	questions: (ShadowingSentenceItem & { startMs: number; endMs: number })[];
};
const SENTENCES = KIKI.questions;
const at = (index: number) => SENTENCES[index] as (typeof SENTENCES)[number];

const speak = vi.fn();
const onCommitProgress = vi.fn();
let commands: { func: string; args: unknown[] }[] = [];
let handled = 0;
/** Video giả: vị trí (ms) và trạng thái phát. */
let player = { ms: 0, state: -1 };
let sinceReport = 0;

function lesson(over: Partial<ShadowingLessonWorkspaceProps> = {}) {
	return (
		<ShadowingLessonWorkspace
			mode="take"
			title="Kiki"
			sentences={SENTENCES}
			progressByIndex={{}}
			onCommitProgress={onCommitProgress}
			onResetProgress={vi.fn()}
			youtubeId="t6-fT0hjTvc"
			{...over}
		/>
	);
}
const renderLesson = (over?: Partial<ShadowingLessonWorkspaceProps>) =>
	render(lesson(over));

const frame = () =>
	document.querySelector<HTMLIFrameElement>("iframe") as HTMLIFrameElement;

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

function setPlayer(state: number) {
	if (player.state === state) return;
	player.state = state;
	fromPlayer("onStateChange", state);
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
	handled = 0;
}

/** Làm theo các lệnh tua, phát, dừng đã nhận. */
function obey() {
	for (; handled < commands.length; handled += 1) {
		const { func, args } = commands[handled] as (typeof commands)[number];
		if (func === "seekTo") {
			player.ms = Number(args[0]) * 1000;
			sinceReport = 0;
		}
		if (func === "playVideo") setPlayer(1);
		if (func === "pauseVideo" && player.state === 1) setPlayer(2);
	}
}

/** Cho thời gian trôi; video đang phát báo vị trí mỗi 250 ms như YouTube. */
function advance(ms: number) {
	obey();
	for (let passed = 0; passed < ms; passed += 50) {
		if (player.state === 1) {
			if (sinceReport <= 0) {
				fromPlayer("infoDelivery", { currentTime: player.ms / 1000 });
				sinceReport = 250;
			}
			sinceReport -= 50;
			player.ms += 50;
		}
		act(() => {
			vi.advanceTimersByTime(50);
		});
		obey();
	}
}

const sent = (func: string) =>
	commands.filter((command) => command.func === func);
const tab = (name: string) => screen.getByRole("tab", { name });
const tabNames = () =>
	screen.getAllByRole("tab").map((item) => item.textContent);
const list = () =>
	screen.getByRole("complementary", { name: "Danh sách câu shadowing" });
const row = (index: number) =>
	within(list())
		.getByText(at(index).stem)
		.closest("button") as HTMLButtonElement;
/** Tra thẳng selector: test đồng bộ gọi hàm này hàng trăm lần. */
const activeRow = () =>
	document.querySelector("aside [aria-current='step']")?.textContent ?? null;
const caption = () =>
	screen.getByTestId("shadowing-watch-caption").textContent ?? "";

/** Bấm chuột thật: có `detail`, và focus nằm lại trên nút vừa bấm. */
function pointerClick(target: HTMLElement) {
	target.focus();
	fireEvent.click(target, { detail: 1 });
}
const pressOnFocus = (key: string) =>
	fireEvent.keyDown(document.activeElement ?? document.body, { key });

function startWatching() {
	const view = renderLesson();
	connectPlayer();
	pointerClick(tab("Xem"));
	obey();
	return view;
}

beforeEach(() => {
	vi.useFakeTimers();
	window.localStorage.clear();
	window.localStorage.setItem("shadowing-ipa-sentence", "0");
	commands = [];
	handled = 0;
	player = { ms: 0, state: -1 };
	vi.mocked(loadEnglishIpa).mockResolvedValue(createEnglishIpa("witch\twɪtʃ"));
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

describe("the three tabs", () => {
	it("offers watching only when the lesson has a video, and always opens on practice", () => {
		renderLesson();
		expect(tabNames()).toEqual(["Xem", "Luyện từng câu", "Tổng kết"]);
		expect(tab("Luyện từng câu").getAttribute("aria-selected")).toBe("true");
		cleanup();
		renderLesson({ youtubeId: null });
		expect(tabNames()).toEqual(["Luyện từng câu", "Tổng kết"]);
		cleanup();
		renderLesson({ sentences: [{ stem: "No marks." }] });
		expect(tabNames()).toEqual(["Luyện từng câu", "Tổng kết"]);
	});

	it("moves between tabs with arrows, Home and End, without starting the video", () => {
		renderLesson();
		connectPlayer();
		tab("Luyện từng câu").focus();
		for (const [key, name] of [
			["ArrowLeft", "Xem"],
			["ArrowLeft", "Tổng kết"],
			["ArrowRight", "Xem"],
			["ArrowRight", "Luyện từng câu"],
			["End", "Tổng kết"],
			["Home", "Xem"],
		] as const) {
			pressOnFocus(key);
			expect(document.activeElement).toBe(tab(name));
			expect(tab(name).getAttribute("aria-selected")).toBe("true");
			expect(
				screen.getAllByRole("tab").filter((item) => item.tabIndex === 0),
			).toEqual([tab(name)]);
		}
		expect(sent("playVideo")).toHaveLength(0);
		// Enter hoặc Space trên tab đang chọn là phát, rồi dừng.
		fireEvent.click(tab("Xem"));
		expect(sent("playVideo")).toHaveLength(1);
		advance(500);
		fireEvent.click(tab("Xem"));
		obey();
		expect(player.state).toBe(2);
	});
});

describe("watching", () => {
	it("switches the caption and the list at each of the 12 marks, within 300 ms", () => {
		startWatching();
		expect(sent("seekTo").at(-1)?.args).toEqual([0, true]);
		advance(1_000);
		expect(activeRow()).toBeNull();
		expect(caption()).toContain("Chưa có lời thoại");

		const switchedAt: number[] = [];
		let shown = -1;
		while (shown < 11 && player.ms < at(11).endMs) {
			advance(50);
			const now = SENTENCES.findIndex((item) =>
				activeRow()?.includes(item.stem),
			);
			if (now === shown) continue;
			expect(now).toBe(shown + 1);
			expect(caption().replaceAll(" ", "")).toContain(
				at(now).stem.replaceAll(" ", ""),
			);
			switchedAt.push(player.ms);
			shown = now;
		}
		expect(switchedAt).toHaveLength(12);
		for (const [index, ms] of switchedAt.entries()) {
			expect(Math.abs(ms - at(index).startMs)).toBeLessThanOrEqual(300);
		}
		expect(player.state).toBe(1);
		expect(onCommitProgress).not.toHaveBeenCalled();
	}, 20_000);

	it("keeps the last sentence through a silence", () => {
		startWatching();
		advance(9_000);
		expect(player.ms).toBeGreaterThan(at(1).endMs + 1_500);
		expect(activeRow()).toContain(at(1).stem);
		expect(caption()).toContain("failure?");
	});

	it("jumps to a chosen sentence and plays on past its end", () => {
		startWatching();
		advance(3_000);
		pointerClick(row(6));
		expect(sent("seekTo").at(-1)?.args).toEqual([at(6).startMs / 1000, true]);
		expect(activeRow()).toContain(at(6).stem);
		advance(3_000);
		expect(activeRow()).toContain(at(7).stem);
		expect(player.state).toBe(1);
	});

	it("goes to practice on the sentence being watched, stops there, and keeps the same player", () => {
		startWatching();
		const before = frame();
		advance(14_500);
		pointerClick(tab("Luyện từng câu"));
		obey();
		expect(player.state).toBe(2);
		const position = () =>
			screen.getByTestId("shadowing-sentence-pos").textContent;
		expect(position()).toBe("Câu 05/12");
		advance(2_000);
		expect(position()).toBe("Câu 05/12");
		pointerClick(tab("Xem"));
		expect(activeRow()).toContain(at(4).stem);
		expect(sent("seekTo").at(-1)?.args).toEqual([at(4).startMs / 1000, true]);
		expect(frame()).toBe(before);
	});

	it("leaves the keyboard shortcuts working after every mouse click", () => {
		startWatching();
		advance(5_000);
		pointerClick(screen.getByRole("button", { name: "Tạm dừng" }));
		obey();
		pressOnFocus("ArrowRight");
		expect(sent("seekTo").at(-1)?.args).toEqual([at(2).startMs / 1000, true]);
		pointerClick(screen.getByRole("button", { name: "Ẩn transcript" }));
		advance(300);
		pressOnFocus(" ");
		obey();
		expect(player.state).toBe(2);
		pointerClick(tab("Luyện từng câu"));
		pressOnFocus("ArrowRight");
		expect(screen.getByTestId("shadowing-sentence-pos").textContent).toBe(
			"Câu 04/12",
		);
	});

	it.each(["IPA của phụ đề", "IPA của danh sách câu", "Bản dịch"])(
		"still pauses with Space after a mouse click on «%s»",
		(name) => {
			startWatching();
			advance(3_000);
			const button = screen.getByRole("button", { name });
			const before = button.getAttribute("aria-pressed");
			pointerClick(button);
			expect(button.getAttribute("aria-pressed")).not.toBe(before);
			pressOnFocus(" ");
			obey();
			expect(player.state).toBe(2);
			expect(button.getAttribute("aria-pressed")).not.toBe(before);
		},
	);

	it("follows the learner's own shortcut keys, and replays the current sentence", () => {
		window.localStorage.setItem(
			"teacher-os:shadowing-settings",
			JSON.stringify({ autoStop: false, keys: { play: "k", next: "n" } }),
		);
		startWatching();
		advance(5_000);
		pressOnFocus(" ");
		obey();
		expect(player.state).toBe(1);
		pressOnFocus("k");
		obey();
		expect(player.state).toBe(2);
		pressOnFocus("n");
		expect(sent("seekTo").at(-1)?.args).toEqual([at(2).startMs / 1000, true]);
		advance(600);
		const seeks = sent("seekTo").length;
		pressOnFocus("p");
		expect(sent("seekTo")).toHaveLength(seeks + 1);
		expect(sent("seekTo").at(-1)?.args).toEqual([at(2).startMs / 1000, true]);
		// Recording has no place while watching
		pressOnFocus("r");
		expect(screen.queryByText(/Đang khởi tạo micro|Đang ghi âm/)).toBeNull();
		expect(tab("Xem").getAttribute("aria-selected")).toBe("true");
	});

	it("stops the video when the page opens a dialog over the lesson", () => {
		const view = startWatching();
		advance(3_000);
		expect(player.state).toBe(1);
		view.rerender(lesson({ shortcutsDisabled: true }));
		obey();
		expect(player.state).toBe(2);
	});

	it("turns YouTube's own captions off while the transcript is hidden", () => {
		startWatching();
		fromPlayer("onApiChange");
		expect(sent("setOption")).toEqual([]);
		const off = ["captions", "track", {}];
		pointerClick(screen.getByRole("button", { name: "Ẩn transcript" }));
		expect(sent("setOption").map(({ args }) => args)).toEqual([off]);
		// YouTube turns them on again whenever it loads its caption module
		fromPlayer("onApiChange");
		expect(sent("setOption").map(({ args }) => args)).toEqual([off, off]);
		pointerClick(screen.getByRole("button", { name: "Hiện transcript" }));
		fromPlayer("onApiChange");
		expect(sent("setOption")).toHaveLength(2);
	});

	it("keeps YouTube's captions off in a lesson opened with the transcript hidden", () => {
		window.localStorage.setItem("shadowing-transcript-hidden", "1");
		renderLesson();
		connectPlayer();
		fromPlayer("onApiChange");
		expect(sent("setOption")).toHaveLength(1);

		// A retried video is a new player that has never heard about it
		fromPlayer("onError", 100);
		fireEvent.click(screen.getByRole("button", { name: "Thử lại video" }));
		connectPlayer();
		fromPlayer("onApiChange");
		expect(sent("setOption")).toHaveLength(1);
	});

	it("plays at normal speed, and gives practice its own speed back", () => {
		renderLesson();
		connectPlayer();
		fireEvent.change(screen.getByRole("combobox", { name: "Tốc độ đọc mẫu" }), {
			target: { value: "0.75" },
		});
		const speed = () => sent("setPlaybackRate").at(-1)?.args;
		pointerClick(tab("Xem"));
		expect(speed()).toEqual([1]);
		advance(3_000);
		expect(speed()).toEqual([1]);
		pointerClick(tab("Luyện từng câu"));
		expect(speed()).toEqual([0.75]);
	});

	it("stays on an unmarked first sentence until a marked one is spoken", () => {
		renderLesson({
			sentences: [{ stem: "Before the marks." }, ...SENTENCES.slice(0, 2)],
		});
		connectPlayer();
		pointerClick(tab("Xem"));
		advance(1_000);
		const starts = sent("playVideo").length;
		pressOnFocus("p");
		expect(sent("playVideo")).toHaveLength(starts + 1);
		expect(sent("seekTo").at(-1)?.args).toEqual([0, true]);
		pointerClick(tab("Luyện từng câu"));
		expect(screen.getByTestId("shadowing-sentence-pos").textContent).toBe(
			"Câu 01/03",
		);
	});

	it("starts from the practised sentence even when the video already rests in the next one", () => {
		renderLesson();
		connectPlayer();
		fireEvent.click(row(3));
		advance(2_500);
		expect(player.state).toBe(2);
		player.ms = at(4).startMs + 60;
		fromPlayer("infoDelivery", { currentTime: player.ms / 1000 });

		tab("Luyện từng câu").focus();
		pressOnFocus("ArrowLeft");
		advance(300);
		expect(activeRow()).toContain(at(3).stem);
		fireEvent.click(screen.getByRole("button", { name: "Phát video" }));
		advance(300);
		expect(activeRow()).toContain(at(3).stem);
		advance(1_800);
		expect(activeRow()).toContain(at(4).stem);
	});

	it("pauses and resumes with Space and the button after a mouse click on the tab", () => {
		startWatching();
		advance(5_500);
		pressOnFocus(" ");
		obey();
		expect(player.state).toBe(2);
		const pausedAt = player.ms;
		expect(activeRow()).toContain(at(1).stem);
		pressOnFocus(" ");
		obey();
		expect(player.state).toBe(1);
		expect(Math.abs(player.ms - pausedAt)).toBeLessThan(100);
		advance(1_500);
		pointerClick(screen.getByRole("button", { name: "Tạm dừng" }));
		obey();
		expect(player.state).toBe(2);
		pressOnFocus("ArrowRight");
		expect(sent("seekTo").at(-1)?.args).toEqual([at(2).startMs / 1000, true]);
		pressOnFocus("ArrowLeft");
		expect(sent("seekTo").at(-1)?.args).toEqual([at(1).startMs / 1000, true]);
	});

	it("goes to the first sentence, not the second, from the opening silence", () => {
		startWatching();
		advance(500);
		pressOnFocus("ArrowRight");
		expect(sent("seekTo").at(-1)?.args).toEqual([at(0).startMs / 1000, true]);
	});

	it("hides everything about practising and drops a half-typed answer", () => {
		renderLesson({
			progressByIndex: {
				0: {
					status: "retry",
					best: 40,
					attempts: 1,
					last: { mode: "typed", text: "if things", score: 40, passed: false },
				},
			},
		});
		connectPlayer();
		fireEvent.click(screen.getByRole("button", { name: /Gõ câu để/ }));
		fireEvent.change(screen.getByLabelText(/Gõ lại câu/), {
			target: { value: "half an answer" },
		});
		pointerClick(tab("Xem"));
		for (const name of [/ghi âm/, /Gõ câu/, /Tự đánh giá/, /Nghe mẫu/]) {
			expect(screen.queryByRole("button", { name })).toBeNull();
		}
		expect(screen.queryByTestId("shadowing-score")).toBeNull();
		pressOnFocus("r");
		pointerClick(tab("Luyện từng câu"));
		expect(screen.queryByLabelText(/Gõ lại câu/)).toBeNull();
		expect(onCommitProgress).not.toHaveBeenCalled();
	});

	it("drops a recording that is still running", async () => {
		const stopTrack = vi.fn();
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: {
				getUserMedia: async () => ({ getTracks: () => [{ stop: stopTrack }] }),
			},
		});
		vi.stubGlobal(
			"MediaRecorder",
			class {
				static isTypeSupported = () => true;
				state = "inactive";
				onstop: (() => void) | null = null;
				start() {
					this.state = "recording";
				}
				stop() {
					this.state = "inactive";
					this.onstop?.();
				}
				addEventListener() {}
			},
		);
		renderLesson();
		connectPlayer();
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Bắt đầu ghi âm" }));
			await vi.advanceTimersByTimeAsync(100);
		});
		pointerClick(tab("Xem"));
		expect(stopTrack).toHaveBeenCalled();
		advance(3_000);
		expect(player.state).toBe(1);
		expect(onCommitProgress).not.toHaveBeenCalled();
	});

	it("shows translation and IPA in the caption as the learner has them switched", async () => {
		window.localStorage.setItem("shadowing-ipa-sentence", "1");
		renderLesson({ initialSentenceIndex: 5, initialView: "watch" });
		await act(async () => {});
		expect(caption()).toContain(at(5).translation as string);
		expect(caption()).toContain("wɪtʃ");
		fireEvent.click(screen.getByRole("button", { name: "IPA của phụ đề" }));
		expect(caption()).not.toContain("wɪtʃ");
		fireEvent.click(screen.getByRole("button", { name: "Bản dịch" }));
		expect(caption()).not.toContain(at(5).translation as string);
	});

	it("skips sentences without marks and shows no caption while one may be spoken", () => {
		const sentences = SENTENCES.slice(0, 3).map((item, index) =>
			index === 1 ? { stem: item.stem } : item,
		);
		renderLesson({ sentences });
		connectPlayer();
		pointerClick(tab("Xem"));
		advance(3_000);
		expect(activeRow()).toContain(at(0).stem);
		expect(row(1).disabled).toBe(true);
		advance(3_000);
		expect(activeRow()).toBeNull();
		expect(caption()).toContain("Chưa có lời thoại");
		pressOnFocus("ArrowRight");
		expect(sent("seekTo").at(-1)?.args).toEqual([at(2).startMs / 1000, true]);
	});

	it("says what to do when the video is blocked or broken, and never falls back to another voice", () => {
		renderLesson();
		connectPlayer();
		pointerClick(tab("Xem"));
		fromPlayer("onAutoplayBlocked");
		expect(screen.getByText(/chưa cho tự phát/).textContent).toContain(
			"Phát video",
		);
		expect(screen.queryByRole("button", { name: /^Dùng / })).toBeNull();
		fromPlayer("onError", 100);
		expect(speak).not.toHaveBeenCalled();
		expect(screen.getByText(/Không phát được video/).textContent).toContain(
			"Luyện từng câu",
		);
		expect(tab("Xem").getAttribute("aria-selected")).toBe("true");
		expect(
			screen.getByRole<HTMLButtonElement>("button", { name: "Phát video" })
				.disabled,
		).toBe(true);
		fireEvent.click(screen.getByRole("button", { name: "Thử lại video" }));
		expect(document.querySelector("iframe")).not.toBeNull();
	});
});

describe("hiding the transcript", () => {
	/** Câu còn chữ hoặc bản dịch ở bất cứ đâu trong trang, kể cả thuộc tính. */
	const leaks = (except?: number) => {
		const html = document.body.innerHTML;
		return SENTENCES.filter(
			(item, index) =>
				index !== except &&
				(html.includes(item.stem) || html.includes(item.translation as string)),
		).map((item) => item.stem);
	};
	const hide = () =>
		fireEvent.click(screen.getByRole("button", { name: "Ẩn transcript" }));

	it("removes every line while watching, and the video keeps playing", () => {
		startWatching();
		advance(3_000);
		hide();
		expect(leaks()).toEqual([]);
		expect(screen.queryByTestId("shadowing-watch-caption")).toBeNull();
		expect(screen.queryByRole("complementary")).toBeNull();
		advance(8_000);
		expect(player.state).toBe(1);
		fireEvent.click(screen.getByRole("button", { name: "Hiện transcript" }));
		expect(activeRow()).toContain(at(2).stem);
	});

	it("keeps only the current sentence while practising, and is remembered", () => {
		renderLesson({ transcript: KIKI.transcript });
		fireEvent.click(
			screen.getByRole("button", { name: /transcript toàn bài/ }),
		);
		const middle = KIKI.transcript.slice(60, 100);
		expect(document.body.textContent).toContain(middle);
		hide();
		expect(leaks(0)).toEqual([]);
		expect(document.body.innerHTML).not.toContain(middle);
		expect(screen.getByText(at(0).translation as string)).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Bản dịch" }));
		expect(screen.queryByText(at(0).translation as string)).toBeNull();

		cleanup();
		renderLesson();
		expect(leaks(0)).toEqual([]);
		expect(tab("Luyện từng câu").getAttribute("aria-selected")).toBe("true");
	});

	it("keeps the lesson audio but not its words", () => {
		renderLesson({
			transcript: KIKI.transcript,
			hasAudio: true,
			audioSrc: "/lesson.mp3",
		});
		hide();
		fireEvent.click(screen.getByRole("button", { name: /toàn bài/ }));
		expect(document.querySelector("audio[controls]")).not.toBeNull();
		expect(leaks(0)).toEqual([]);
	});

	it("names weak sentences by number only on the summary", () => {
		renderLesson({
			initialView: "summary",
			progressByIndex: {
				3: { status: "retry", best: 40, attempts: 1, last: null },
			},
		});
		expect(leaks()).toEqual([at(3).stem]);
		hide();
		expect(leaks()).toEqual([]);
		expect(screen.getByText("Câu 04")).toBeTruthy();
	});

	it("still hides when the browser refuses storage", () => {
		for (const method of ["getItem", "setItem"] as const) {
			vi.spyOn(Storage.prototype, method).mockImplementation(() => {
				throw new Error("denied");
			});
		}
		renderLesson();
		hide();
		expect(leaks(0)).toEqual([]);
	});
});

describe("the large video", () => {
	it("is offered while practising and remembered", () => {
		const toggle = () => screen.queryByRole("button", { name: "Video lớn" });
		renderLesson();
		expect(toggle()?.getAttribute("aria-pressed")).toBe("false");
		fireEvent.click(toggle() as HTMLElement);
		cleanup();
		renderLesson();
		expect(toggle()?.getAttribute("aria-pressed")).toBe("true");
		fireEvent.click(tab("Xem"));
		expect(toggle()).toBeNull();
		cleanup();
		renderLesson({ youtubeId: null });
		expect(toggle()).toBeNull();
	});
});
