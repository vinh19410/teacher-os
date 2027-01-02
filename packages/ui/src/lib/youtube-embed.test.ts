// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { SHADOWING_SPEEDS } from "./shadowing-settings";
import {
	buildYoutubeEmbedUrl,
	createYoutubeEmbed,
	YOUTUBE_EMBED_ORIGIN,
	type YoutubeEmbedController,
	type YoutubeEmbedStatus,
	type YoutubeSegment,
} from "./youtube-embed";

/**
 * Trình nhúng giả: có vị trí, tốc độ và trạng thái riêng, báo vị trí mỗi 260 ms
 * như trình nhúng thật, và chỉ làm theo lệnh `postMessage`.
 */
class FakePlayer {
	positionMs = 0;
	rate = 1;
	state = -1;
	stoppedAt: number[] = [];
	commands: string[] = [];
	autoplayAllowed = true;
	online = true;
	/** Lệnh dừng bị bỏ qua khi video còn đang tải. */
	dropsPause = false;
	/** Mất bao lâu từ lệnh phát tới lúc có tiếng. */
	startDelayMs = 100;
	starting: ReturnType<typeof setTimeout> | undefined;
	private answered = false;
	/** Trang bị đơ: tin xếp hàng rồi tới một lượt. */
	heldBack: MessageEvent[] | null = null;
	/** Lệnh tua bị bỏ qua chừng này lần (đang chạy quảng cáo). */
	dropsSeeks = 0;
	readonly window = {
		postMessage: (raw: string, target: string) => {
			expect(target).toBe(YOUTUBE_EMBED_ORIGIN);
			this.receive(JSON.parse(raw));
		},
	};

	constructor() {
		setInterval(() => {
			if (this.state === 1) this.positionMs += 10 * this.rate;
		}, 10);
		setInterval(() => {
			if (this.answered && this.state === 1) this.deliver();
		}, 260);
	}

	send(event: string, info?: unknown, over: Partial<MessageEventInit> = {}) {
		const message = new MessageEvent("message", {
			origin: YOUTUBE_EMBED_ORIGIN,
			source: this.window as unknown as Window,
			data: JSON.stringify({ event, info }),
			...over,
		});
		if (this.heldBack) this.heldBack.push(message);
		else window.dispatchEvent(message);
	}

	flush() {
		const late = this.heldBack ?? [];
		this.heldBack = null;
		for (const message of late) window.dispatchEvent(message);
	}

	deliver() {
		this.send("infoDelivery", {
			currentTime: this.positionMs / 1000,
			currentTimeLastUpdated_: Date.now() / 1000,
			playbackRate: this.rate,
		});
	}

	setState(state: number) {
		if (state === this.state) return;
		this.state = state;
		this.send("onStateChange", state);
	}

	nativePlay() {
		this.setState(3);
		this.setState(1);
	}

	private receive(message: { event: string; func?: string; args?: unknown[] }) {
		if (!this.online) return;
		if (message.event === "listening") {
			if (this.answered) return;
			this.answered = true;
			this.send("initialDelivery", { playerState: -1, currentTime: 0 });
			this.send("onReady");
			return;
		}
		if (message.func) this.commands.push(message.func);
		if (message.func === "seekTo") {
			if (this.dropsSeeks > 0) {
				this.dropsSeeks -= 1;
				return;
			}
			this.positionMs = Number(message.args?.[0]) * 1000;
		}
		if (message.func === "setPlaybackRate") {
			this.rate = Number(message.args?.[0]);
			this.send("onPlaybackRateChange", this.rate);
		}
		if (message.func === "pauseVideo") {
			if (this.dropsPause && this.state === 3) return;
			clearTimeout(this.starting);
			if (this.state === 1 || this.state === 3) {
				this.stoppedAt.push(this.positionMs);
				this.setState(2);
			}
		}
		if (message.func === "playVideo") {
			if (!this.autoplayAllowed) {
				this.send("onAutoplayBlocked");
				return;
			}
			this.setState(3);
			clearTimeout(this.starting);
			this.starting = setTimeout(() => this.setState(1), this.startDelayMs);
		}
	}
}

function frameOf(player: FakePlayer): HTMLIFrameElement {
	return { contentWindow: player.window } as unknown as HTMLIFrameElement;
}

describe("youtube embed controller", () => {
	let player: FakePlayer;
	let embed: YoutubeEmbedController;
	let statuses: YoutubeEmbedStatus[];
	let canPlay: boolean;
	const onPlay = vi.fn();
	const onFail = vi.fn();
	const onRejected = vi.fn();

	beforeEach(() => {
		vi.useFakeTimers();
		onPlay.mockClear();
		onFail.mockClear();
		onRejected.mockClear();
		canPlay = true;
		statuses = [];
		player = new FakePlayer();
		embed = createYoutubeEmbed({
			frame: frameOf(player),
			canPlay: () => canPlay,
			onStatus: (status) => statuses.push(status),
			onPlay,
			onFail,
			onRejected,
		});
		embed.connect();
	});
	afterEach(() => {
		embed.destroy();
		vi.useRealTimers();
	});

	const phase = () => statuses.at(-1)?.phase ?? "idle";
	const expectStopNear = (actual: number | undefined, wanted: number) =>
		expect(Math.abs((actual ?? 0) - wanted)).toBeLessThan(50);

	test("builds a privacy-enhanced embed URL that names the page origin", () => {
		const url = new URL(
			buildYoutubeEmbedUrl("t6-fT0hjTvc", "https://app.example"),
		);
		expect(url.origin).toBe(YOUTUBE_EMBED_ORIGIN);
		expect(url.pathname).toBe("/embed/t6-fT0hjTvc");
		expect(Object.fromEntries(url.searchParams)).toMatchObject({
			enablejsapi: "1",
			playsinline: "1",
			origin: "https://app.example",
		});
	});

	test.each(SHADOWING_SPEEDS)(
		"stops at the end of the sentence at %s×",
		async (rate) => {
			embed.playSegment({ startMs: 2_220, endMs: 4_780, rate });
			await vi.advanceTimersByTimeAsync(12_000);
			expect(player.stoppedAt).toHaveLength(1);
			expectStopNear(player.stoppedAt[0], 4_780);
			expect(phase()).toBe("idle");
		},
	);

	test("replays the same sentence and overlapping sentences without stopping on an old position", async () => {
		const first = { startMs: 1_000, endMs: 1_900 };
		const overlap = { startMs: 1_700, endMs: 2_900 };
		for (const wanted of [first, first, overlap, first]) {
			player.stoppedAt = [];
			embed.playSegment(wanted);
			await vi.advanceTimersByTimeAsync(3_000);
			expect(player.stoppedAt).toHaveLength(1);
			expectStopNear(player.stoppedAt[0], wanted.endMs);
		}
	});

	test("ignores a position measured before the seek when sentences are switched quickly", async () => {
		embed.playSegment({ startMs: 1_000, endMs: 3_000 });
		await vi.advanceTimersByTimeAsync(600);
		embed.playSegment({ startMs: 9_000, endMs: 10_000 });
		player.send("infoDelivery", { currentTime: 2.9 });
		await vi.advanceTimersByTimeAsync(50);
		embed.playSegment({ startMs: 1_000, endMs: 3_000 });
		player.send("infoDelivery", { currentTime: 9.9 });
		await vi.advanceTimersByTimeAsync(3_000);
		expect(player.stoppedAt).toHaveLength(1);
		expectStopNear(player.stoppedAt[0], 3_000);
	});

	test("plays the chosen number of times with a pause between them", async () => {
		embed.playSegment({ startMs: 500, endMs: 1_500, loops: 3 });
		await vi.advanceTimersByTimeAsync(1_300);
		expect(player.stoppedAt).toHaveLength(1);
		expect(phase()).toBe("playing");
		await vi.advanceTimersByTimeAsync(6_000);
		expect(player.stoppedAt).toHaveLength(3);
		for (const at of player.stoppedAt) expectStopNear(at, 1_500);
		expect(phase()).toBe("idle");
	});

	test("keeps the right end when the speed changes in the middle", async () => {
		embed.playSegment({ startMs: 0, endMs: 4_000 });
		await vi.advanceTimersByTimeAsync(1_000);
		embed.setRate(1.25);
		await vi.advanceTimersByTimeAsync(4_000);
		expect(player.stoppedAt).toHaveLength(1);
		expectStopNear(player.stoppedAt[0], 4_000);
	});

	test("plays on past every sentence once started from a position, at the player's own speed", async () => {
		player.rate = 1.5;
		embed.playFrom(20_000);
		expect(phase()).toBe("waiting");
		await vi.advanceTimersByTimeAsync(60_000);
		expect(phase()).toBe("playing");
		expect(player.stoppedAt).toHaveLength(0);
		expect(player.rate).toBe(1.5);
		expect(Math.abs((embed.currentMs() ?? 0) - player.positionMs)).toBeLessThan(
			50,
		);
		player.setState(2);
		expect(phase()).toBe("idle");
	});

	test("sends the chosen speed again once YouTube is ready, even if the video is already running", () => {
		embed.destroy();
		const sent: { func?: string; args?: unknown[] }[] = [];
		const frameWindow = {
			postMessage: (raw: string) => sent.push(JSON.parse(raw)),
		};
		embed = createYoutubeEmbed({
			frame: { contentWindow: frameWindow } as unknown as HTMLIFrameElement,
			onStatus: () => {},
		});
		const say = (event: string, info?: unknown) =>
			window.dispatchEvent(
				new MessageEvent("message", {
					origin: YOUTUBE_EMBED_ORIGIN,
					source: frameWindow as unknown as Window,
					data: JSON.stringify({ event, info }),
				}),
			);
		embed.setRate(1.5);
		embed.playSegment({ startMs: 1_000, endMs: 2_000, rate: 1.5 });
		say("initialDelivery", { playerState: 1, currentTime: 0 });
		sent.length = 0;
		say("onReady");
		expect(
			sent.filter(({ func }) => func === "setPlaybackRate").at(-1)?.args,
		).toEqual([1.5]);
	});

	test("reports a stall in the middle of continuous play, and recovers from it", async () => {
		embed.playFrom(5_000);
		await vi.advanceTimersByTimeAsync(3_000);
		player.setState(3);
		await vi.advanceTimersByTimeAsync(4_000);
		expect(statuses.at(-1)).toEqual({ phase: "waiting", slow: true });
		player.setState(1);
		expect(statuses.at(-1)).toEqual({ phase: "playing", slow: false });
		// A pause while loading must not count as a failure later
		player.setState(3);
		player.setState(2);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(phase()).toBe("idle");
		embed.resume();
		await vi.advanceTimersByTimeAsync(1_000);
		player.setState(3);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(phase()).toBe("failed");
	});

	test("resumes where it was paused, even right after the pause", async () => {
		embed.playFrom(5_000);
		await vi.advanceTimersByTimeAsync(2_000);
		embed.stop();
		const paused = player.positionMs;
		await vi.advanceTimersByTimeAsync(150);
		embed.resume();
		await vi.advanceTimersByTimeAsync(1_000);
		expect(player.state).toBe(1);
		expect(phase()).toBe("playing");
		expect(player.positionMs - paused).toBeGreaterThan(700);
		expect(player.positionMs - paused).toBeLessThan(1_000);
	});

	test("starts over when resumed after the end", async () => {
		embed.playFrom(60_000);
		await vi.advanceTimersByTimeAsync(1_000);
		player.setState(0);
		expect(phase()).toBe("idle");
		embed.resume();
		await vi.advanceTimersByTimeAsync(600);
		expect(phase()).toBe("playing");
		expect(player.positionMs).toBeLessThan(1_000);
	});

	test("keeps a start asked for before YouTube answers, and reports a blocked one", async () => {
		embed.destroy();
		player = new FakePlayer();
		player.autoplayAllowed = false;
		embed = createYoutubeEmbed({
			frame: frameOf(player),
			onStatus: (status) => statuses.push(status),
		});
		embed.playFrom(3_000);
		embed.connect();
		await vi.advanceTimersByTimeAsync(10);
		expect(phase()).toBe("blocked");
		// Chạm vào video bị chặn vẫn phát từ đúng chỗ đã chọn.
		player.nativePlay();
		await vi.advanceTimersByTimeAsync(600);
		expect(phase()).toBe("playing");
		expect(player.positionMs).toBeGreaterThanOrEqual(3_000);
	});

	describe("running on into the next sentence", () => {
		type Item = [startMs: number, endMs: number];
		/** Chuỗi câu phát liền; `asked` ghi lại mỗi lần trình phát hỏi câu kế. */
		const playAll = (
			items: Item[],
			over: { rate?: number; loops?: number } = {},
		) => {
			const asked: number[] = [];
			const at = (index: number): YoutubeSegment | null => {
				const item = items[index];
				return item
					? {
							startMs: item[0],
							endMs: item[1],
							...over,
							next: () => {
								asked.push(index + 1);
								return at(index + 1);
							},
						}
					: null;
			};
			embed.playSegment(at(0) as YoutubeSegment);
			return asked;
		};
		const seeks = () =>
			player.commands.filter((name) => name === "seekTo").length;

		test("plays touching sentences and short gaps without a break", async () => {
			const asked = playAll([
				[1_000, 2_000],
				[2_000, 3_000],
				[4_500, 5_500],
			]);
			await vi.advanceTimersByTimeAsync(8_000);
			expect(asked).toEqual([1, 2, 3]);
			expect(seeks()).toBe(1);
			expect(player.stoppedAt).toHaveLength(1);
			expectStopNear(player.stoppedAt[0], 5_500);
			expect(statuses.map((status) => status.phase)).toEqual([
				"waiting",
				"playing",
				"idle",
			]);
		});

		test("does not jump back when a fast sentence is noticed to end late", async () => {
			playAll(
				[
					[1_000, 2_000],
					[2_000, 4_000],
				],
				{ rate: 2 },
			);
			await vi.advanceTimersByTimeAsync(500);
			// Trang bị đơ 300 ms: đồng hồ chạy tiếp mà giờ hẹn chưa nổ.
			player.positionMs = 2_600;
			player.deliver();
			await vi.advanceTimersByTimeAsync(3_000);
			expect(seeks()).toBe(1);
			expect(player.stoppedAt).toHaveLength(1);
			expectStopNear(player.stoppedAt[0], 4_000);
		});

		test("finishes every repeat before moving on", async () => {
			playAll(
				[
					[1_000, 2_000],
					[2_200, 3_000],
				],
				{ loops: 2 },
			);
			await vi.advanceTimersByTimeAsync(12_000);
			expect(player.stoppedAt).toHaveLength(3);
			for (const [index, end] of [2_000, 3_000, 3_000].entries()) {
				expectStopNear(player.stoppedAt[index], end);
			}
		});

		test.each<[string, Item, number]>([
			["a long gap", [9_000, 10_000], 1],
			["an overlap", [1_500, 2_600], 1],
			["a gap that is only long at a slow speed", [3_000, 3_500], 0.25],
		])("jumps over %s", async (_name, second, rate) => {
			playAll([[1_000, 2_000], second], { rate });
			await vi.advanceTimersByTimeAsync(20_000);
			expect(seeks()).toBe(2);
			expect(player.stoppedAt).toHaveLength(2);
			expectStopNear(player.stoppedAt[1], second[1]);
			expect(statuses.map((status) => status.phase)).toEqual([
				"waiting",
				"playing",
				"waiting",
				"playing",
				"idle",
			]);
		});

		test("keeps the next sentence when the learner pauses in the gap before it", async () => {
			playAll([
				[1_000, 2_000],
				[3_800, 4_800],
			]);
			await vi.advanceTimersByTimeAsync(1_400);
			expect(player.positionMs).toBeGreaterThan(2_100);
			player.setState(2);
			player.deliver();
			expect(phase()).toBe("paused");
			await vi.advanceTimersByTimeAsync(2_000);
			player.nativePlay();
			await vi.advanceTimersByTimeAsync(4_000);
			expectStopNear(player.stoppedAt.at(-1), 4_800);
		});

		test("does not take the gap before the next sentence for a scrub", async () => {
			playAll([
				[1_000, 2_000],
				[3_800, 4_800],
			]);
			await vi.advanceTimersByTimeAsync(1_400);
			expect(player.positionMs).toBeGreaterThan(2_100);
			player.deliver();
			await vi.advanceTimersByTimeAsync(4_000);
			expect(player.stoppedAt).toHaveLength(1);
			expectStopNear(player.stoppedAt[0], 4_800);
		});

		test("moves nowhere once stopped", async () => {
			const asked = playAll([
				[1_000, 2_000],
				[2_000, 3_000],
			]);
			await vi.advanceTimersByTimeAsync(600);
			embed.stop();
			await vi.advanceTimersByTimeAsync(4_000);
			expect(asked).toEqual([]);
			expect(player.state).toBe(2);
		});
	});

	test("waits through buffering instead of counting it as played time", async () => {
		embed.playSegment({ startMs: 0, endMs: 2_000 });
		await vi.advanceTimersByTimeAsync(600);
		player.setState(3);
		await vi.advanceTimersByTimeAsync(2_500);
		expect(player.stoppedAt).toHaveLength(0);
		player.setState(1);
		await vi.advanceTimersByTimeAsync(2_500);
		expectStopNear(player.stoppedAt[0], 2_000);
	});

	test("pauses a video that starts after its request was dropped", async () => {
		player.startDelayMs = 5_000;
		player.dropsPause = true;
		embed.playSegment({ startMs: 0, endMs: 2_000 });
		await vi.advanceTimersByTimeAsync(4_000);
		expect(statuses.at(-1)).toEqual({ phase: "waiting", slow: true });
		embed.stop();
		await vi.advanceTimersByTimeAsync(1_500);
		expect(player.state).toBe(2);
		expect(onPlay).not.toHaveBeenCalled();
		expect(phase()).toBe("idle");
	});

	test("lets the learner use YouTube's own button, and tells the page each time", async () => {
		player.nativePlay();
		expect(onPlay).toHaveBeenCalledTimes(1);
		expect(phase()).toBe("playing");
		await vi.advanceTimersByTimeAsync(5_000);
		expect(player.state).toBe(1);
		player.setState(2);
		expect(phase()).toBe("idle");
	});

	test("still stops at the end after the learner pauses and resumes inside the video", async () => {
		embed.playSegment({ startMs: 0, endMs: 2_000 });
		await vi.advanceTimersByTimeAsync(800);
		player.setState(2);
		expect(phase()).toBe("paused");
		await vi.advanceTimersByTimeAsync(5_000);
		player.nativePlay();
		await vi.advanceTimersByTimeAsync(2_500);
		expectStopNear(player.stoppedAt.at(-1), 2_000);
	});

	test("gives up the sentence when the learner drags the time bar away", async () => {
		embed.playSegment({ startMs: 0, endMs: 2_000 });
		await vi.advanceTimersByTimeAsync(600);
		player.positionMs = 20_000;
		await vi.advanceTimersByTimeAsync(4_000);
		expect(player.state).toBe(1);
	});

	test("never plays while playback is not allowed", () => {
		canPlay = false;
		player.nativePlay();
		expect(player.state).toBe(2);
		expect(onPlay).not.toHaveBeenCalled();
	});

	test("separates a blocked start from a broken video", async () => {
		player.autoplayAllowed = false;
		embed.playSegment({ startMs: 0, endMs: 2_000 });
		await vi.advanceTimersByTimeAsync(30_000);
		expect(phase()).toBe("blocked");
		expect(onFail).not.toHaveBeenCalled();
		// Người học chạm vào video: đoạn đang chờ chạy tiếp và vẫn tự dừng.
		player.nativePlay();
		await vi.advanceTimersByTimeAsync(3_000);
		expectStopNear(player.stoppedAt[0], 2_000);

		player.send("onError", 150);
		expect(phase()).toBe("failed");
		expect(onFail).toHaveBeenCalledWith(false);
	});

	test.each([1, 1.25])(
		"still stops at the end when the page froze mid-sentence at %s×",
		async (rate) => {
			embed.playSegment({ startMs: 10_000, endMs: 16_000, rate });
			await vi.advanceTimersByTimeAsync(1_500);
			player.heldBack = [];
			await vi.advanceTimersByTimeAsync(2_200);
			player.flush();
			await vi.advanceTimersByTimeAsync(6_000);
			expect(player.stoppedAt).toHaveLength(1);
			expectStopNear(player.stoppedAt[0], 16_000);
		},
	);

	test("leads a tapped video back to the sentence when it starts elsewhere", async () => {
		player.autoplayAllowed = false;
		player.dropsSeeks = 2;
		embed.playSegment({ startMs: 30_000, endMs: 31_000 });
		await vi.advanceTimersByTimeAsync(4_000);
		expect(phase()).toBe("blocked");
		player.nativePlay();
		expect(phase()).toBe("waiting");
		await vi.advanceTimersByTimeAsync(5_000);
		expectStopNear(player.stoppedAt[0], 31_000);
		expect(phase()).toBe("idle");
	});

	test("knows no position once the video has failed", async () => {
		embed.playSegment({ startMs: 0, endMs: 9_000 });
		await vi.advanceTimersByTimeAsync(1_000);
		expect(embed.currentMs()).not.toBeNull();
		player.send("onError", 100);
		expect(embed.currentMs()).toBeNull();
	});

	test("still switches source when a start that looked blocked ends in an error", async () => {
		player.autoplayAllowed = false;
		embed.playSegment({ startMs: 0, endMs: 2_000 });
		await vi.advanceTimersByTimeAsync(4_000);
		expect(phase()).toBe("blocked");
		player.send("onError", 5);
		expect(phase()).toBe("failed");
		expect(onFail).toHaveBeenCalledWith(true);
	});

	test("reports a failure with a waiting sentence so the page can switch source", () => {
		embed.playSegment({ startMs: 0, endMs: 2_000 });
		player.send("onError", 100);
		expect(onFail).toHaveBeenCalledWith(true);
	});

	test("ignores messages from another origin or another window", () => {
		player.send("onError", 100, { origin: "https://evil.example" });
		player.send("onError", 100, { source: window });
		expect(onFail).not.toHaveBeenCalled();
	});

	test("fails when YouTube never answers", async () => {
		embed.destroy();
		const silent = new FakePlayer();
		silent.online = false;
		embed = createYoutubeEmbed({
			frame: frameOf(silent),
			onStatus: (status) => statuses.push(status),
			onFail,
		});
		embed.connect();
		embed.playSegment({ startMs: 0, endMs: 1_000 });
		await vi.advanceTimersByTimeAsync(8_100);
		expect(phase()).toBe("failed");
		expect(onFail).toHaveBeenCalledWith(true);
	});

	test("forgets the sentence when the learner scrubs while it is paused", async () => {
		embed.playSegment({ startMs: 1_000, endMs: 3_000, loops: 3 });
		await vi.advanceTimersByTimeAsync(800);
		player.setState(2);
		player.positionMs = 20_000;
		player.deliver();
		player.stoppedAt = [];
		player.nativePlay();
		await vi.advanceTimersByTimeAsync(4_000);
		expect(player.stoppedAt).toHaveLength(0);
		expect(player.positionMs).toBeGreaterThan(23_000);
	});

	test("stops on time when the video stalls just before the end", async () => {
		embed.playSegment({ startMs: 1_000, endMs: 3_000 });
		await vi.advanceTimersByTimeAsync(2_000);
		player.setState(3);
		await vi.advanceTimersByTimeAsync(700);
		player.setState(1);
		await vi.advanceTimersByTimeAsync(2_000);
		expectStopNear(player.stoppedAt[0], 3_000);
	});

	test("lets the learner start the video long after a stop that never took effect", async () => {
		player.startDelayMs = 60_000;
		embed.playSegment({ startMs: 1_000, endMs: 3_000 });
		await vi.advanceTimersByTimeAsync(300);
		player.dropsPause = true;
		embed.stop();
		clearTimeout(player.starting);
		await vi.advanceTimersByTimeAsync(5_000);
		player.nativePlay();
		await vi.advanceTimersByTimeAsync(500);
		expect(player.state).toBe(1);
	});

	test("reports a start it had to refuse", async () => {
		canPlay = false;
		player.nativePlay();
		expect(player.state).toBe(2);
		expect(onRejected).toHaveBeenCalledTimes(1);
	});
});
