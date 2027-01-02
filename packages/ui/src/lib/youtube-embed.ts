/**
 * Điều khiển một trình nhúng YouTube bằng `postMessage`, không nạp script của
 * YouTube vào trang (CSP chỉ mở `frame-src`).
 */
export const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";

/** Nghỉ giữa hai lượt lặp, bằng với giọng máy. */
export const SEGMENT_LOOP_GAP_MS = 450;

/** Hai mốc chồng nhau không quá mức này thì vẫn coi là liền nhau. */
const ROLL_OVERLAP_MS = 100;
/** Khoảng trống nghe lâu hơn mức này thì tua, không bắt người học chờ. */
const ROLL_GAP_MS = 2_000;

/**
 * Hết một câu thì có được để âm thanh chạy thẳng sang câu sau không. So hai mốc
 * với nhau chứ không so với vị trí hiện tại: giờ hẹn bị trễ ở tốc độ cao trông y
 * như hai câu chồng nhau, và tua lại thì người học nghe lặp.
 */
export function rollsIntoNext(
	endedAtMs: number,
	next: { startMs: number; endMs: number },
	nowMs: number,
	rate: number,
): boolean {
	const gap = next.startMs - endedAtMs;
	return (
		gap >= -ROLL_OVERLAP_MS && gap / rate <= ROLL_GAP_MS && nowMs < next.endMs
	);
}

const HANDSHAKE_RETRY_MS = 300;
/** Trang nhúng không trả lời: mạng chặn YouTube hoặc mất mạng. */
const HANDSHAKE_LIMIT_MS = 10_000;
const PENDING_HANDSHAKE_LIMIT_MS = 8_000;
/** Quá mốc này mà chưa phát thì báo để người học có thể đổi nguồn. */
const SLOW_MS = 3_000;
/** Đủ dài cho quảng cáo đầu video; người học vẫn có nút đổi nguồn từ trước đó. */
const START_LIMIT_MS = 20_000;
const SEEK_BEFORE_MS = 500;
const SEEK_AFTER_MS = 1_000;
const STALE_SAMPLE_LIMIT_MS = 1_000;
/** Sau lệnh dừng, lần phát đến muộn hơn mức này là do người học tự bấm. */
const SETTLE_LIMIT_MS = 4_000;
const RESEEK_AFTER_MS = 1_200;
/** Vị trí lệch hơn mức này so với dự tính nghĩa là người học tự kéo thanh thời gian. */
const SCRUB_MS = 1_500;

const STATE_ENDED = 0;
const STATE_PLAYING = 1;
const STATE_PAUSED = 2;
const STATE_BUFFERING = 3;

const WATCHED_EVENTS = [
	"onReady",
	"onStateChange",
	"onError",
	"onPlaybackRateChange",
	"onAutoplayBlocked",
	"onApiChange",
] as const;

export type YoutubeEmbedPhase =
	| "idle"
	| "waiting"
	| "playing"
	| "paused"
	/** Trình duyệt chặn tự phát: nguồn vẫn dùng được, cần một lần bấm nữa. */
	| "blocked"
	| "failed";

export interface YoutubeEmbedStatus {
	phase: YoutubeEmbedPhase;
	/** Chờ lâu hơn bình thường (đang đệm hoặc đang chạy quảng cáo). */
	slow: boolean;
}

export interface YoutubeSegment {
	startMs: number;
	endMs: number;
	rate?: number;
	loops?: number;
	/** Hỏi khi phát hết câu: trả câu kế tiếp để phát liền, `null` để dừng. */
	next?: () => YoutubeSegment | null;
}

export interface YoutubeEmbedOptions {
	frame: HTMLIFrameElement;
	/** Trả `false` khi không được phát (đang ghi âm): mọi lần phát bị dừng ngay. */
	canPlay?: () => boolean;
	onStatus: (status: YoutubeEmbedStatus) => void;
	/** Gọi mỗi lần video bắt đầu phát, kể cả khi người học bấm nút của YouTube. */
	onPlay?: () => void;
	/** Video vừa bị dừng vì `canPlay` không cho phát. */
	onRejected?: () => void;
	/** `interrupted`: có một đoạn đang chờ phát, nơi gọi nên chuyển nguồn. */
	onFail?: (interrupted: boolean) => void;
}

export interface YoutubeEmbedController {
	/** Gọi khi iframe tải xong. */
	connect: () => void;
	playSegment: (segment: YoutubeSegment) => void;
	/** Phát từ vị trí này rồi cứ chạy tiếp, giữ tốc độ trình phát đang dùng. */
	playFrom: (startMs: number) => void;
	/** Phát tiếp từ chỗ đang dừng; video đã hết thì phát lại từ đầu. */
	resume: () => void;
	stop: () => void;
	setRate: (rate: number) => void;
	/**
	 * Giữ phụ đề của chính YouTube ở trạng thái tắt: YouTube có thể tự bật nó,
	 * ví dụ khi trình duyệt dùng tiếng Anh.
	 */
	setCaptionsOff: (off: boolean) => void;
	/** Người học vừa chạm vào video: lần phát kế tiếp là ý của họ. */
	allowNativePlay: () => void;
	currentMs: () => number | null;
	destroy: () => void;
}

interface ActiveSegment {
	startMs: number;
	/** `Infinity`: tới điểm bắt đầu thì thả cho video chạy tự do. */
	endMs: number;
	/** Bỏ trống: giữ tốc độ trình phát đang dùng. */
	rate?: number;
	next: YoutubeSegment["next"];
	/** Trước `startMs` khi câu được nối từ câu trước: video đang ở khoảng trống. */
	fromMs: number;
	passesLeft: number;
	step: "seeking" | "playing" | "gap";
	previousMs: number | null;
	sawTransition: boolean;
	requestedAt: number;
	seekedAt: number;
}

export function buildYoutubeEmbedUrl(
	videoId: string,
	pageOrigin: string,
): string {
	const params = new URLSearchParams({
		enablejsapi: "1",
		playsinline: "1",
		rel: "0",
		disablekb: "1",
		origin: pageOrigin,
	});
	return `${YOUTUBE_EMBED_ORIGIN}/embed/${encodeURIComponent(videoId)}?${params}`;
}

function parseMessage(data: unknown): { event: string; info: unknown } | null {
	let value = data;
	if (typeof value === "string") {
		try {
			value = JSON.parse(value);
		} catch {
			return null;
		}
	}
	if (typeof value !== "object" || value === null) return null;
	const { event, info } = value as { event?: unknown; info?: unknown };
	return typeof event === "string" ? { event, info } : null;
}

function isFiniteNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

export function createYoutubeEmbed({
	frame,
	canPlay = () => true,
	onStatus,
	onPlay,
	onRejected,
	onFail,
}: YoutubeEmbedOptions): YoutubeEmbedController {
	let destroyed = false;
	let ready = false;
	let wantedRate: number | null = null;
	let failed = false;
	let captionsOff = false;
	let playerState = -1;
	let rate = 1;
	let sampleMs: number | null = null;
	let sampleAt = 0;
	let segment: ActiveSegment | null = null;
	/** Đã ra lệnh dừng mà chưa thấy video dừng: lần phát đến muộn phải bị dừng lại. */
	let settling = false;
	let settlingSince = 0;
	let status: YoutubeEmbedStatus = { phase: "idle", slow: false };

	let handshakeTimer: ReturnType<typeof setInterval> | undefined;
	let stopTimer: ReturnType<typeof setTimeout> | undefined;
	let gapTimer: ReturnType<typeof setTimeout> | undefined;
	let slowTimer: ReturnType<typeof setTimeout> | undefined;
	let limitTimer: ReturnType<typeof setTimeout> | undefined;

	const setStatus = (phase: YoutubeEmbedPhase, slow = false) => {
		if (status.phase === phase && status.slow === slow) return;
		status = { phase, slow };
		onStatus(status);
	};

	const post = (message: Record<string, unknown>) => {
		frame.contentWindow?.postMessage(
			JSON.stringify({ id: 1, channel: "widget", ...message }),
			YOUTUBE_EMBED_ORIGIN,
		);
	};
	const command = (func: string, ...args: unknown[]) =>
		post({ event: "command", func, args });

	const hideCaptions = () => {
		if (captionsOff && ready && !failed) {
			command("setOption", "captions", "track", {});
		}
	};

	const clearWait = () => {
		clearTimeout(slowTimer);
		clearTimeout(limitTimer);
	};
	const clearPlaybackTimers = () => {
		clearTimeout(stopTimer);
		clearTimeout(gapTimer);
		clearWait();
	};

	const estimateMs = (): number | null => {
		if (sampleMs === null) return null;
		if (playerState !== STATE_PLAYING) return sampleMs;
		return sampleMs + (Date.now() - sampleAt) * rate;
	};

	const pauseAndSettle = () => {
		if (
			segment?.step === "seeking" ||
			playerState === STATE_PLAYING ||
			playerState === STATE_BUFFERING
		) {
			settling = true;
			settlingSince = Date.now();
		}
		command("pauseVideo");
	};

	const fail = () => {
		if (failed || destroyed) return;
		const interrupted = segment !== null;
		failed = true;
		clearInterval(handshakeTimer);
		clearTimeout(handshakeLimit);
		clearPlaybackTimers();
		if (ready) pauseAndSettle();
		segment = null;
		setStatus("failed");
		onFail?.(interrupted);
	};

	const markBlocked = () => {
		clearWait();
		setStatus("blocked");
	};

	const startWait = () => {
		clearWait();
		slowTimer = setTimeout(() => {
			if (typeof navigator !== "undefined" && navigator.onLine === false) {
				fail();
				return;
			}
			if (
				ready &&
				playerState !== STATE_BUFFERING &&
				playerState !== STATE_PLAYING
			) {
				markBlocked();
				return;
			}
			setStatus("waiting", true);
		}, SLOW_MS);
		limitTimer = setTimeout(
			fail,
			ready ? START_LIMIT_MS : PENDING_HANDSHAKE_LIMIT_MS,
		);
	};

	const beginPass = () => {
		if (!segment) return;
		settling = false;
		segment.step = "seeking";
		segment.fromMs = segment.startMs;
		segment.previousMs = estimateMs();
		segment.sawTransition = false;
		segment.requestedAt = Date.now();
		segment.seekedAt = segment.requestedAt;
		if (segment.rate !== undefined) command("setPlaybackRate", segment.rate);
		command("seekTo", segment.startMs / 1000, true);
		command("playVideo");
		startWait();
	};

	const openSegment = ({
		startMs,
		endMs,
		rate: wanted = 1,
		loops = 1,
		next,
	}: YoutubeSegment): ActiveSegment => ({
		startMs,
		endMs,
		rate: wanted,
		next,
		fromMs: startMs,
		passesLeft: Math.max(1, loops),
		step: "seeking",
		previousMs: null,
		sawTransition: false,
		requestedAt: Date.now(),
		seekedAt: Date.now(),
	});

	const finishPass = () => {
		if (!segment) return;
		clearTimeout(stopTimer);
		segment.passesLeft -= 1;
		if (segment.passesLeft > 0) {
			segment.step = "gap";
			gapTimer = setTimeout(beginPass, SEGMENT_LOOP_GAP_MS);
			pauseAndSettle();
			return;
		}
		const next = segment.next?.();
		if (!next) {
			segment = null;
			setStatus("idle");
			pauseAndSettle();
			return;
		}
		const now = estimateMs();
		if (
			playerState === STATE_PLAYING &&
			now !== null &&
			rollsIntoNext(segment.endMs, next, now, rate)
		) {
			segment = {
				...openSegment(next),
				step: "playing",
				fromMs: Math.min(now, next.startMs),
			};
			armStop(now);
			return;
		}
		segment = openSegment(next);
		setStatus("waiting");
		pauseAndSettle();
		beginPass();
	};

	const armStop = (nowMs: number) => {
		if (!segment) return;
		clearTimeout(stopTimer);
		const remaining = (segment.endMs - nowMs) / rate;
		if (remaining <= 0) {
			finishPass();
			return;
		}
		stopTimer = setTimeout(finishPass, remaining);
	};

	const isStaleSample = (active: ActiveSegment, ms: number): boolean => {
		if (active.sawTransition || active.previousMs === null) return false;
		// Vị trí cũ cũng nằm gần điểm bắt đầu, nên chưa biết mẫu này có trước hay
		// sau lệnh tua.
		const previousNear =
			active.previousMs >= active.startMs - SEEK_BEFORE_MS &&
			active.previousMs <= active.startMs + SEEK_AFTER_MS;
		return (
			previousNear &&
			ms >= active.previousMs &&
			Date.now() - active.requestedAt < STALE_SAMPLE_LIMIT_MS
		);
	};

	const applySample = (ms: number) => {
		const expected = estimateMs();
		sampleMs = ms;
		sampleAt = Date.now();
		if (!segment) return;
		if (playerState !== STATE_PLAYING) {
			// Đang tạm dừng mà vị trí nhảy đi: người học kéo thanh thời gian, nên bấm
			// phát tiếp là nghe tự do chứ không phải nghe nốt câu.
			if (
				segment.step === "playing" &&
				expected !== null &&
				(Math.abs(ms - expected) > SCRUB_MS ||
					ms > segment.endMs ||
					ms < segment.fromMs - SEEK_BEFORE_MS)
			) {
				clearWait();
				segment = null;
				setStatus("idle");
			}
			return;
		}
		if (segment.step === "gap") return;
		if (segment.step === "seeking") {
			if (
				ms < segment.startMs - SEEK_BEFORE_MS ||
				ms > segment.startMs + SEEK_AFTER_MS
			) {
				if (Date.now() - segment.seekedAt > RESEEK_AFTER_MS) {
					segment.seekedAt = Date.now();
					command("seekTo", segment.startMs / 1000, true);
				}
				return;
			}
			if (isStaleSample(segment, ms)) return;
			segment.step = "playing";
			clearWait();
			setStatus("playing");
			if (segment.endMs === Number.POSITIVE_INFINITY) {
				segment = null;
				return;
			}
		} else if (
			expected !== null &&
			Math.abs(ms - expected) > SCRUB_MS * Math.max(1, rate) &&
			(ms > segment.endMs || ms < segment.fromMs - SEEK_BEFORE_MS)
		) {
			// Kéo hẳn ra ngoài câu là nghe tự do. Còn trong câu thì vẫn phải dừng ở
			// cuối: trang bị đơ cũng làm tin vị trí tới muộn, trông y như kéo lùi.
			clearTimeout(stopTimer);
			segment = null;
			return;
		}
		armStop(ms);
	};

	const applyRate = (next: number) => {
		if (next <= 0 || next === rate) return;
		const now = estimateMs();
		rate = next;
		if (now === null || playerState !== STATE_PLAYING) return;
		sampleMs = now;
		sampleAt = Date.now();
		if (segment?.step === "playing") armStop(now);
	};

	const applyState = (next: number) => {
		if (next === playerState) return;
		const now = estimateMs();
		playerState = next;
		if (now !== null) {
			sampleMs = now;
			sampleAt = Date.now();
		}
		if (segment) segment.sawTransition = true;

		if (next === STATE_PLAYING) {
			const lateStart =
				settling && Date.now() - settlingSince < SETTLE_LIMIT_MS;
			const rejected = !canPlay();
			if (lateStart || rejected) {
				if (rejected) segment = null;
				clearWait();
				pauseAndSettle();
				if (rejected) onRejected?.();
				return;
			}
			settling = false;
			onPlay?.();
			if (segment?.step === "seeking") {
				// Người học vừa chạm vào video bị chặn: lại chờ nó tới đúng đoạn.
				if (status.phase === "blocked") {
					segment.requestedAt = Date.now();
					setStatus("waiting");
					startWait();
				}
				return;
			}
			clearWait();
			setStatus("playing");
			// Mẫu kế tiếp có thể tới sau mốc cuối, nên hẹn giờ dừng ngay từ vị trí đã biết.
			if (segment?.step === "playing" && sampleMs !== null) armStop(sampleMs);
			return;
		}

		clearTimeout(stopTimer);
		if (next === STATE_PAUSED || next === STATE_ENDED) {
			settling = false;
			if (!segment) {
				clearWait();
				setStatus("idle");
			} else if (segment.step === "playing") {
				clearWait();
				if (next === STATE_ENDED) finishPass();
				else setStatus("paused");
			}
			return;
		}
		// Xem liền mạch thì không còn đoạn nào giữ, nhưng khựng giữa chừng vẫn phải báo.
		const running = segment
			? segment.step === "playing"
			: status.phase === "playing";
		if (next === STATE_BUFFERING && running) startWait();
	};

	const applyInfo = (info: unknown) => {
		if (typeof info !== "object" || info === null) return;
		const {
			currentTime,
			currentTimeLastUpdated_: updatedAt,
			playbackRate,
			playerState: nextState,
		} = info as Record<string, unknown>;
		if (isFiniteNumber(playbackRate)) applyRate(playbackRate);
		if (isFiniteNumber(nextState)) applyState(nextState);
		if (isFiniteNumber(currentTime)) {
			// Mẫu mang giờ đo của trình nhúng (cùng đồng hồ máy): bù phần đã trôi.
			const age = isFiniteNumber(updatedAt) ? Date.now() - updatedAt * 1000 : 0;
			const drift =
				playerState === STATE_PLAYING && age > 0 && age < 1_000
					? age * rate
					: 0;
			applySample(currentTime * 1000 + drift);
		}
	};

	const handleMessage = (event: MessageEvent) => {
		if (
			event.origin !== YOUTUBE_EMBED_ORIGIN ||
			event.source === null ||
			event.source !== frame.contentWindow ||
			failed
		) {
			return;
		}
		const message = parseMessage(event.data);
		if (!message) return;
		if (!ready) {
			ready = true;
			if (wantedRate !== null) command("setPlaybackRate", wantedRate);
			clearInterval(handshakeTimer);
			clearTimeout(handshakeLimit);
			for (const name of WATCHED_EVENTS) command("addEventListener", name);
			if (segment) beginPass();
		}
		switch (message.event) {
			case "onReady":
				// Lệnh gửi trước lúc này có thể bị trình nhúng bỏ qua.
				if (segment?.step === "seeking" && playerState !== STATE_PLAYING) {
					beginPass();
				}
				if (wantedRate !== null && segment?.rate === undefined) {
					command("setPlaybackRate", wantedRate);
				}
				break;
			case "onApiChange":
				// Phần phụ đề vừa nạp xong; lệnh gửi trước lúc này không có tác dụng.
				hideCaptions();
				break;
			case "onError":
				fail();
				break;
			case "onAutoplayBlocked":
				if (segment?.step === "seeking") markBlocked();
				break;
			case "onStateChange":
				if (isFiniteNumber(message.info)) applyState(message.info);
				break;
			case "onPlaybackRateChange":
				if (isFiniteNumber(message.info)) applyRate(message.info);
				break;
			case "initialDelivery":
			case "infoDelivery":
				applyInfo(message.info);
				break;
		}
	};

	const begin = (wanted: ActiveSegment) => {
		if (failed || destroyed) return;
		clearPlaybackTimers();
		segment = wanted;
		setStatus("waiting");
		if (ready) beginPass();
		else startWait();
	};
	const playFrom = (startMs: number) =>
		begin({
			...openSegment({ startMs, endMs: Number.POSITIVE_INFINITY }),
			rate: undefined,
		});

	const handshakeLimit = setTimeout(() => {
		if (!ready) fail();
	}, HANDSHAKE_LIMIT_MS);
	window.addEventListener("message", handleMessage);

	return {
		connect: () => {
			if (ready || failed || destroyed) return;
			clearInterval(handshakeTimer);
			post({ event: "listening" });
			handshakeTimer = setInterval(
				() => post({ event: "listening" }),
				HANDSHAKE_RETRY_MS,
			);
		},
		playSegment: (wanted) => begin(openSegment(wanted)),
		playFrom,
		resume: () =>
			playFrom(playerState === STATE_ENDED ? 0 : (estimateMs() ?? 0)),
		stop: () => {
			clearPlaybackTimers();
			if (failed || destroyed) return;
			if (
				ready &&
				(segment ||
					playerState === STATE_PLAYING ||
					playerState === STATE_BUFFERING)
			) {
				pauseAndSettle();
			}
			segment = null;
			setStatus("idle");
		},
		setRate: (next) => {
			wantedRate = next;
			if (segment?.rate !== undefined) segment.rate = next;
			if (ready && !failed) command("setPlaybackRate", next);
		},
		setCaptionsOff: (off) => {
			captionsOff = off;
			hideCaptions();
		},
		allowNativePlay: () => {
			settling = false;
		},
		currentMs: () => (failed || destroyed ? null : estimateMs()),
		destroy: () => {
			if (destroyed) return;
			destroyed = true;
			clearInterval(handshakeTimer);
			clearTimeout(handshakeLimit);
			clearPlaybackTimers();
			window.removeEventListener("message", handleMessage);
			segment = null;
		},
	};
}
