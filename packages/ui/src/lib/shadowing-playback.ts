import type { ShadowingTiming } from "@teacher-os/api/lib/shadowing";
import {
	rollsIntoNext,
	SEGMENT_LOOP_GAP_MS,
} from "@teacher-os/ui/lib/youtube-embed";

export type ShadowingSource = "video" | "audio" | "speech";

/**
 * Thứ tự nguồn giọng mẫu cho một câu: video gốc, rồi MP3 của bài, rồi giọng máy.
 * Video và MP3 chỉ dùng được khi câu có mốc thời gian.
 */
export function listShadowingSources({
	timing,
	youtubeId,
	audioSrc,
	hasSpeech,
	skipped,
}: {
	timing: ShadowingTiming | null;
	youtubeId: string | null | undefined;
	audioSrc: string | null | undefined;
	hasSpeech: boolean;
	/** Nguồn đã hỏng hoặc người học đã chọn bỏ qua. */
	skipped: ReadonlySet<ShadowingSource>;
}): ShadowingSource[] {
	const sources: ShadowingSource[] = [];
	if (timing && youtubeId) sources.push("video");
	if (timing && audioSrc) sources.push("audio");
	if (hasSpeech) sources.push("speech");
	return sources.filter((source) => !skipped.has(source));
}

/** Quá mốc này mà chưa tới được đoạn cần phát thì coi như nguồn hỏng. */
const AUDIO_START_LIMIT_MS = 10_000;
/** Safari dừng thẻ ngay khi bật tiếng nếu chưa cho phép phát. */
const UNMUTE_BLOCK_MS = 300;
/** File ngắn hơn mốc quá mức này không phải bản ghi mà mốc được đo trên đó. */
const SHORT_FILE_MS = 300;

export interface AudioSegmentOptions extends ShadowingTiming {
	rate: number;
	loops: number;
	/** Hỏi khi phát hết câu: trả câu kế tiếp để phát liền, `null` để dừng. */
	next?: () => (ShadowingTiming & { loops: number }) | null;
	onEnd: () => void;
	/** Trình duyệt chặn phát: nguồn vẫn tốt, cần một lần bấm nữa. */
	onBlocked: () => void;
	/** `unusable`: file không khớp mốc, thử lại cũng vậy. */
	onError: (unusable: boolean) => void;
}

/**
 * Phát một đoạn của thẻ `<audio>` rồi tự dừng. `play()` được gọi ngay trong lượt
 * bấm (Safari đòi vậy), nên khi chưa biết độ dài thì tắt tiếng cho tới lúc tua xong.
 * Trả về hàm hủy; sau khi hủy không callback nào được gọi nữa.
 */
export function playAudioSegment(
	element: HTMLAudioElement,
	{
		rate,
		loops,
		next,
		onEnd,
		onBlocked,
		onError,
		...first
	}: AudioSegmentOptions,
): () => void {
	let { startMs, endMs } = first;
	let done = false;
	let seeked = false;
	let passesLeft = Math.max(1, loops);
	let stopTimer: ReturnType<typeof setTimeout> | undefined;
	let gapTimer: ReturnType<typeof setTimeout> | undefined;
	let startTimer: ReturnType<typeof setTimeout> | undefined;
	let unmutedAt = 0;
	let wantedRate: number | null = rate;
	const fail = () => finish(() => onError(false));

	const finish = (callback?: () => void) => {
		if (done) return;
		done = true;
		clearTimeout(stopTimer);
		clearTimeout(gapTimer);
		clearTimeout(startTimer);
		for (const [name, handler] of listeners) {
			element.removeEventListener(name, handler);
		}
		element.pause();
		element.muted = false;
		callback?.();
	};

	const seek = () => {
		if (element.duration * 1000 < endMs - SHORT_FILE_MS) {
			finish(() => onError(true));
			return;
		}
		element.currentTime = startMs / 1000;
	};

	const startPass = () => {
		seeked = false;
		element.muted = true;
		// Người học có thể đổi tốc độ giữa chừng hoặc lúc nghỉ: lượt sau giữ tốc độ
		// đang có trên thẻ. Đọc trước `load()` vì nó đặt lại tốc độ.
		const passRate = wantedRate ?? element.playbackRate;
		wantedRate = null;
		// Lần trước tải hỏng thì `play()` không tự tải lại.
		if (element.error) element.load();
		element.playbackRate = passRate;
		clearTimeout(startTimer);
		startTimer = setTimeout(fail, AUDIO_START_LIMIT_MS);
		if (element.readyState >= 1) seek();
		if (done) return;
		element.play().catch((error: unknown) => {
			if (done) return;
			const name = error instanceof Error ? error.name : "";
			// `pause()` ở lượt trước có thể làm lời hứa cũ bị hủy.
			if (name === "AbortError") return;
			if (name === "NotAllowedError") finish(onBlocked);
			else fail();
		});
	};

	const endPass = () => {
		clearTimeout(stopTimer);
		if (!seeked) return;
		passesLeft -= 1;
		if (passesLeft <= 0) {
			const following = next?.();
			if (!following) {
				finish(onEnd);
				return;
			}
			const rolls =
				!element.paused &&
				!element.ended &&
				rollsIntoNext(
					endMs,
					following,
					element.currentTime * 1000,
					element.playbackRate,
				);
			({ startMs, endMs } = following);
			passesLeft = Math.max(1, following.loops);
			if (rolls) {
				arm();
				return;
			}
			seeked = false;
			element.pause();
			startPass();
			return;
		}
		seeked = false;
		element.pause();
		gapTimer = setTimeout(startPass, SEGMENT_LOOP_GAP_MS);
	};

	const arm = () => {
		clearTimeout(stopTimer);
		if (!seeked || element.paused) return;
		const remaining =
			(endMs - element.currentTime * 1000) / element.playbackRate;
		if (remaining <= 0) {
			endPass();
			return;
		}
		stopTimer = setTimeout(endPass, remaining);
	};

	const onSeeked = () => {
		clearTimeout(startTimer);
		seeked = true;
		unmutedAt = Date.now();
		element.muted = false;
		arm();
	};
	const pauseTimer = () => clearTimeout(stopTimer);
	// Ai đó ngoài hàm này dừng thẻ: nguồn âm thanh khác vừa phát, phím media, Safari.
	const onPaused = () => {
		if (!seeked || !element.paused || element.ended) return;
		finish(Date.now() - unmutedAt < UNMUTE_BLOCK_MS ? onBlocked : onEnd);
	};
	const listeners: [string, () => void][] = [
		["loadedmetadata", seek],
		["seeked", onSeeked],
		["playing", arm],
		["timeupdate", arm],
		["ratechange", arm],
		["waiting", pauseTimer],
		["pause", onPaused],
		["ended", endPass],
		["error", fail],
	];
	for (const [name, handler] of listeners) {
		element.addEventListener(name, handler);
	}
	startPass();

	return () => finish();
}
