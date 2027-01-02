// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
	listShadowingSources,
	playAudioSegment,
	type ShadowingSource,
} from "./shadowing-playback";

describe("listShadowingSources", () => {
	const skip = (...sources: ShadowingSource[]) => new Set(sources);
	const base = {
		timing: { startMs: 0, endMs: 1_000 },
		youtubeId: "t6-fT0hjTvc",
		audioSrc: "/lesson.mp3",
		hasSpeech: true,
		skipped: skip(),
	};

	test.each<
		[string, Partial<Parameters<typeof listShadowingSources>[0]>, string[]]
	>([
		["every source", {}, ["video", "audio", "speech"]],
		["a sentence without marks", { timing: null }, ["speech"]],
		["no video", { youtubeId: null }, ["audio", "speech"]],
		["no lesson audio", { audioSrc: null }, ["video", "speech"]],
		["a broken video", { skipped: skip("video") }, ["audio", "speech"]],
		["only speech left", { skipped: skip("video", "audio") }, ["speech"]],
		["no machine voice", { hasSpeech: false }, ["video", "audio"]],
		["nothing at all", { timing: null, hasSpeech: false }, []],
	])("with %s", (_name, over, expected) => {
		expect(listShadowingSources({ ...base, ...over })).toEqual(expected);
	});
});

/** Thẻ audio giả chạy theo đồng hồ giả. */
class FakeAudio extends EventTarget {
	paused = true;
	muted = false;
	playbackRate = 1;
	readyState = 0;
	duration = Number.NaN;
	ended = false;
	/** File không bao giờ tải được tới đoạn cần phát. */
	stalled = false;
	stoppedAt: number[] = [];
	heardFrom: number[] = [];
	rejectWith: string | null = null;
	private ms = 0;

	constructor() {
		super();
		setInterval(() => {
			if (this.paused || this.readyState < 1) return;
			if (!this.muted && this.heardFrom.length === this.stoppedAt.length) {
				this.heardFrom.push(this.ms);
			}
			this.ms += 10 * this.playbackRate;
		}, 10);
		setInterval(() => {
			if (!this.paused) this.dispatchEvent(new Event("timeupdate"));
		}, 250);
	}

	get currentTime() {
		return this.ms / 1000;
	}
	set currentTime(seconds: number) {
		this.ms = seconds * 1000;
		setTimeout(() => this.dispatchEvent(new Event("seeked")), 5);
	}

	async play() {
		if (this.rejectWith) {
			const error = new Error("no");
			error.name = this.rejectWith;
			throw error;
		}
		this.paused = false;
		if (this.readyState < 1 && !this.stalled) {
			setTimeout(() => {
				this.readyState = 1;
				this.dispatchEvent(new Event("loadedmetadata"));
			}, 200);
		}
		this.dispatchEvent(new Event("playing"));
	}

	pause() {
		if (!this.paused && this.heardFrom.length > this.stoppedAt.length) {
			this.stoppedAt.push(this.ms);
		}
		if (this.paused) return;
		this.paused = true;
		setTimeout(() => this.dispatchEvent(new Event("pause")));
	}
}

describe("playAudioSegment", () => {
	const callbacks = { onEnd: vi.fn(), onBlocked: vi.fn(), onError: vi.fn() };
	let audio: FakeAudio;
	const play = (over: { rate?: number; loops?: number } = {}) =>
		playAudioSegment(audio as unknown as HTMLAudioElement, {
			startMs: 3_000,
			endMs: 4_000,
			rate: 1,
			loops: 1,
			...over,
			...callbacks,
		});

	beforeEach(() => {
		vi.useFakeTimers();
		for (const callback of Object.values(callbacks)) callback.mockClear();
		audio = new FakeAudio();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	test.each([0.75, 1, 1.25])(
		"is silent until the sentence starts and stops at its end at %s×",
		async (rate) => {
			play({ rate });
			await vi.advanceTimersByTimeAsync(3_000);
			expect(Math.abs((audio.heardFrom[0] ?? 0) - 3_000)).toBeLessThan(40);
			expect(Math.abs((audio.stoppedAt[0] ?? 0) - 4_000)).toBeLessThan(40);
			expect(callbacks.onEnd).toHaveBeenCalledTimes(1);
			expect(audio.muted).toBe(false);
		},
	);

	test("repeats the sentence", async () => {
		play({ loops: 2 });
		await vi.advanceTimersByTimeAsync(5_000);
		expect(audio.stoppedAt).toHaveLength(2);
		expect(callbacks.onEnd).toHaveBeenCalledTimes(1);
	});

	test("keeps a speed chosen during the first repeat", async () => {
		play({ loops: 2 });
		await vi.advanceTimersByTimeAsync(600);
		audio.playbackRate = 0.75;
		audio.dispatchEvent(new Event("ratechange"));
		await vi.advanceTimersByTimeAsync(4_000);
		expect(audio.stoppedAt).toHaveLength(2);
		expect(audio.playbackRate).toBe(0.75);
	});

	test("says nothing more once cancelled", async () => {
		const cancel = play();
		await vi.advanceTimersByTimeAsync(600);
		cancel();
		audio.dispatchEvent(new Event("error"));
		await vi.advanceTimersByTimeAsync(3_000);
		expect(audio.paused).toBe(true);
		for (const callback of Object.values(callbacks)) {
			expect(callback).not.toHaveBeenCalled();
		}
	});

	test("separates a blocked start from a broken file", async () => {
		audio.rejectWith = "NotAllowedError";
		play();
		await vi.advanceTimersByTimeAsync(10);
		expect(callbacks.onBlocked).toHaveBeenCalledTimes(1);
		audio.rejectWith = "NotSupportedError";
		play();
		await vi.advanceTimersByTimeAsync(10);
		expect(callbacks.onError).toHaveBeenCalledTimes(1);
	});

	test("gives way when another sound pauses it, instead of starting the next repeat", async () => {
		play({ loops: 3 });
		await vi.advanceTimersByTimeAsync(800);
		audio.pause();
		await vi.advanceTimersByTimeAsync(5_000);
		expect(audio.paused).toBe(true);
		expect(audio.stoppedAt).toHaveLength(1);
		expect(callbacks.onEnd).toHaveBeenCalledTimes(1);
	});

	test("asks for another tap when the browser pauses it the moment it is unmuted", async () => {
		play();
		await vi.advanceTimersByTimeAsync(210);
		audio.pause();
		await vi.advanceTimersByTimeAsync(50);
		expect(callbacks.onBlocked).toHaveBeenCalledTimes(1);
		expect(callbacks.onEnd).not.toHaveBeenCalled();
	});

	test("gives up on a file that never loads or is too short for the marks", async () => {
		audio.stalled = true;
		play();
		await vi.advanceTimersByTimeAsync(10_100);
		expect(callbacks.onError).toHaveBeenLastCalledWith(false);

		audio = new FakeAudio();
		audio.duration = 3.5;
		play();
		await vi.advanceTimersByTimeAsync(300);
		expect(callbacks.onError).toHaveBeenCalledTimes(2);
		expect(callbacks.onError).toHaveBeenLastCalledWith(true);
		expect(audio.heardFrom).toHaveLength(0);
	});
});
