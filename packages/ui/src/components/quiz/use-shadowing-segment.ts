import type { ShadowingTiming } from "@teacher-os/api/lib/shadowing";
import { claimAudioPlayback } from "@teacher-os/ui/lib/audio-playback-coordinator";
import {
	listShadowingSources,
	playAudioSegment,
	type ShadowingSource,
} from "@teacher-os/ui/lib/shadowing-playback";
import {
	createYoutubeEmbed,
	type YoutubeEmbedController,
	type YoutubeEmbedStatus,
	type YoutubeSegment,
} from "@teacher-os/ui/lib/youtube-embed";
import {
	type RefObject,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";

const IDLE: YoutubeEmbedStatus = { phase: "idle", slow: false };
/** Tab vừa bấm trong khoảng này nghĩa là người học đi vào video bằng bàn phím. */
const KEYBOARD_ENTRY_MS = 300;
/** MP3 hỏng liền chừng này lần thì thôi, để người học không phải chờ ở mỗi câu. */
const AUDIO_FAIL_LIMIT = 2;

export interface ShadowingModelRequest {
	text: string;
	timing: ShadowingTiming | null;
	rate: number;
	loops: number;
}

export type ShadowingVideoOff = "failed" | "skipped";

export interface UseShadowingSegmentOptions {
	youtubeId: string | null;
	audioSrc: string | null;
	hasSpeech: boolean;
	/** `false` khi đang ghi âm hoặc đang chờ quyền micro. */
	canPlay: () => boolean;
	/** Tốc độ đang chọn, cho cả khi người học bấm nút phát của chính YouTube. */
	rate: number;
	speak: (text: string, rate: number, loops: number, onEnd: () => void) => void;
	/**
	 * Hỏi khi phát hết một câu: chuyển bài sang câu kế tiếp mà `playable` cho phép
	 * rồi trả yêu cầu phát câu đó, hoặc trả `null` để dừng.
	 */
	next: (
		playable: (timing: ShadowingTiming | null) => boolean,
	) => ShadowingModelRequest | null;
	/** Tắt phụ đề của YouTube để nó không đọc hộ lời thoại đang ẩn. */
	captionsOff: boolean;
	/** Nơi nhận lại focus sau khi người học bấm chuột vào video. */
	workspaceRef: RefObject<HTMLElement | null>;
}

interface StartOptions {
	alsoSkip?: ShadowingSource;
	/** Bài tự phát tiếp, không phải người học vừa bấm. */
	chained?: boolean;
}

/**
 * Phát giọng mẫu của một câu từ nguồn tốt nhất còn dùng được và tự chuyển nguồn
 * khi nguồn đang phát hỏng. Mỗi lúc chỉ một nguồn có tiếng.
 */
export function useShadowingSegment({
	youtubeId,
	audioSrc,
	hasSpeech,
	canPlay,
	rate: chosenRate,
	speak,
	captionsOff,
	next,
	workspaceRef,
}: UseShadowingSegmentOptions) {
	const [status, setStatus] = useState<YoutubeEmbedStatus>(IDLE);
	const [audioPlaying, setAudioPlaying] = useState(false);
	const [audioBlocked, setAudioBlocked] = useState(false);
	const [videoOff, setVideoOff] = useState<ShadowingVideoOff | null>(null);
	const [audioOff, setAudioOff] = useState(false);
	/** Tăng lên để gắn lại iframe khi người học bấm thử lại. */
	const [videoKey, setVideoKey] = useState(0);

	const frameRef = useRef<HTMLIFrameElement>(null);
	const audioRef = useRef<HTMLAudioElement>(null);
	const controllerRef = useRef<YoutubeEmbedController | null>(null);
	const cancelAudioRef = useRef<(() => void) | null>(null);
	const releaseRef = useRef<(() => void) | null>(null);
	const requestRef = useRef<ShadowingModelRequest | null>(null);
	const pointerInVideoRef = useRef(false);
	const audioFailsRef = useRef(0);
	/** Nguồn đã tắt. Ghi cùng lúc với state vì nơi gọi chuyển nguồn ngay, chưa chờ render. */
	const offRef = useRef(new Set<ShadowingSource>());

	const showVideo = youtubeId !== null && videoOff === null;
	const sourcesFor = (
		timing: ShadowingTiming | null,
		alsoSkip?: ShadowingSource,
	): ShadowingSource[] => {
		const skipped = new Set(offRef.current);
		if (alsoSkip) skipped.add(alsoSkip);
		return listShadowingSources({
			timing,
			youtubeId,
			audioSrc,
			hasSpeech,
			skipped,
		});
	};

	const cancelAudio = useCallback(() => {
		const cancel = cancelAudioRef.current;
		cancelAudioRef.current = null;
		cancel?.();
		setAudioPlaying(false);
	}, []);

	const release = useCallback(() => {
		const current = releaseRef.current;
		releaseRef.current = null;
		current?.();
	}, []);

	const stop = useCallback(() => {
		requestRef.current = null;
		release();
		controllerRef.current?.stop();
		cancelAudio();
		setAudioBlocked(false);
	}, [cancelAudio, release]);

	const claim = (element: HTMLMediaElement | null) => {
		release();
		releaseRef.current = claimAudioPlayback({ element, stop });
	};

	const scrollVideoIntoView = () => {
		const box = frameRef.current?.parentElement;
		if (!box || typeof box.scrollIntoView !== "function") return;
		const { top, bottom, height } = box.getBoundingClientRect();
		const visible = Math.min(bottom, window.innerHeight) - Math.max(top, 0);
		if (height > 0 && visible < height / 2) {
			box.scrollIntoView({ block: "start" });
		}
	};

	/**
	 * Gọi khi `from` vừa phát hết một câu. Câu sau dùng cùng trình phát thì trả mốc
	 * để nó chạy tiếp không ngắt; nguồn khác thì tự bắt đầu sau khi nguồn cũ nhả quyền.
	 */
	const takeNext = (from: ShadowingSource) => {
		if (from === "audio") audioFailsRef.current = 0;
		const off = offRef.current;
		const original =
			(youtubeId !== null && !off.has("video")) ||
			(audioSrc !== null && !off.has("audio"));
		const following = original
			? nextRef.current((timing) => sourcesFor(timing).length > 0)
			: null;
		if (!following) return null;
		requestRef.current = following;
		const { timing, rate, loops } = following;
		if (timing && from !== "speech" && sourcesFor(timing)[0] === from) {
			return { ...timing, rate, loops };
		}
		queueMicrotask(() => {
			if (requestRef.current !== following || !canPlayRef.current()) return;
			startRef.current(following, { chained: true });
		});
		return null;
	};
	const nextInVideo = (): YoutubeSegment | null => {
		const following = takeNextRef.current("video");
		return following && { ...following, next: nextInVideo };
	};

	const start = (
		request: ShadowingModelRequest,
		{ alsoSkip, chained = false }: StartOptions = {},
	) => {
		const source = sourcesFor(request.timing, alsoSkip)[0];
		const { timing, rate, loops, text } = request;
		if (source === "video" && timing) {
			if (!controllerRef.current) {
				startRef.current(request, { alsoSkip: "video", chained });
				return;
			}
			requestRef.current = request;
			claim(null);
			// Bài tự sang câu thì không kéo trang khỏi chỗ người học đang đọc.
			if (!chained) scrollVideoIntoView();
			controllerRef.current.playSegment({
				...timing,
				rate,
				loops,
				next: nextInVideo,
			});
			return;
		}
		const audio = audioRef.current;
		if (source === "audio" && timing && audio) {
			requestRef.current = request;
			claim(audio);
			setAudioPlaying(true);
			const settle = () => {
				cancelAudioRef.current = null;
				setAudioPlaying(false);
				release();
			};
			cancelAudioRef.current = playAudioSegment(audio, {
				...timing,
				rate,
				loops,
				next: () => takeNextRef.current("audio"),
				onEnd: () => {
					audioFailsRef.current = 0;
					settle();
				},
				onBlocked: () => {
					settle();
					setAudioBlocked(true);
				},
				onError: (unusable) => {
					settle();
					audioFailsRef.current += 1;
					if (unusable || audioFailsRef.current >= AUDIO_FAIL_LIMIT) {
						offRef.current.add("audio");
						setAudioOff(true);
					}
					// Bài có thể đã sang câu khác, hoặc người học vừa đổi tốc độ.
					startRef.current(requestRef.current ?? request, {
						alsoSkip: "audio",
						chained: true,
					});
				},
			});
			return;
		}
		if (!source || !hasSpeech) return;
		requestRef.current = null;
		speak(text, rate, loops, () => takeNextRef.current("speech"));
	};
	// Callback của trình phát sống lâu hơn một lần render.
	const startRef = useRef(start);
	startRef.current = start;
	const takeNextRef = useRef(takeNext);
	takeNextRef.current = takeNext;
	const chosenRateRef = useRef(chosenRate);
	chosenRateRef.current = chosenRate;
	const nextRef = useRef(next);
	nextRef.current = next;
	const claimRef = useRef(claim);
	claimRef.current = claim;
	const scrollVideoIntoViewRef = useRef(scrollVideoIntoView);
	scrollVideoIntoViewRef.current = scrollVideoIntoView;
	const canPlayRef = useRef(canPlay);
	canPlayRef.current = canPlay;

	const play = useCallback(
		(request: ShadowingModelRequest) => {
			stop();
			if (canPlayRef.current()) startRef.current(request);
		},
		[stop],
	);

	/**
	 * Xem liền mạch: chỉ dùng video, không chuyển sang MP3 hay giọng máy khi hỏng.
	 * `null` là phát tiếp từ chỗ đang dừng.
	 */
	const watchFrom = useCallback(
		(startMs: number | null) => {
			stop();
			const controller = controllerRef.current;
			if (!controller || !canPlayRef.current()) return;
			claimRef.current(null);
			scrollVideoIntoViewRef.current();
			if (startMs === null) controller.resume();
			else controller.playFrom(startMs);
		},
		[stop],
	);
	const currentMs = useCallback(
		() => controllerRef.current?.currentMs() ?? null,
		[],
	);

	const turnVideoOff = (reason: ShadowingVideoOff) => {
		const pending = requestRef.current;
		stop();
		offRef.current.add("video");
		setVideoOff(reason);
		if (pending) startRef.current(pending, { alsoSkip: "video" });
	};
	const turnVideoOffRef = useRef(turnVideoOff);
	turnVideoOffRef.current = turnVideoOff;

	// biome-ignore lint/correctness/useExhaustiveDependencies: đổi video hoặc bấm thử lại thì iframe mới cần bộ điều khiển mới
	useEffect(() => {
		const frame = frameRef.current;
		if (!showVideo || !frame) return;
		// Khi video hỏng, MP3 đã nhận quyền phát trước khi iframe bị gỡ: không được
		// trả quyền đó thay cho MP3.
		const releaseVideo = () => {
			if (!cancelAudioRef.current) release();
		};
		const returnFocus = () => {
			if (!pointerInVideoRef.current || document.activeElement !== frame)
				return;
			pointerInVideoRef.current = false;
			workspaceRef.current?.focus({ preventScroll: true });
		};
		const controller = createYoutubeEmbed({
			frame,
			canPlay: () => canPlayRef.current(),
			onStatus: (next) => {
				setStatus(next);
				if (next.phase !== "waiting" && next.phase !== "playing") {
					releaseVideo();
				}
				returnFocus();
			},
			// Tin của trình nhúng có thể tới trước khi trang biết mình vừa mất focus.
			onRejected: () => setTimeout(returnFocus),
			onPlay: () => {
				// Lệnh phát của trang đã giữ quyền từ trước; còn lại là người học tự bấm
				// nút của YouTube, có thể ngay khi MP3 đang đọc câu.
				if (cancelAudioRef.current) cancelAudio();
				else if (releaseRef.current) return;
				claimRef.current(null);
			},
			onFail: (interrupted) => {
				if (!interrupted) requestRef.current = null;
				turnVideoOffRef.current("failed");
			},
		});
		controllerRef.current = controller;
		controller.setRate(chosenRateRef.current);

		let lastTabAt = 0;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Tab") lastTabAt = Date.now();
		};
		// Bấm vào iframe chỉ để lại một dấu vết ở trang: cửa sổ mất focus.
		const onBlur = () => {
			const byKeyboard = Date.now() - lastTabAt < KEYBOARD_ENTRY_MS;
			setTimeout(() => {
				if (document.activeElement !== frame) return;
				pointerInVideoRef.current = !byKeyboard;
				controller.allowNativePlay();
			});
		};
		document.addEventListener("keydown", onKeyDown, true);
		window.addEventListener("blur", onBlur);
		// Bấm nút âm lượng hay cài đặt của YouTube không đổi trạng thái video: chờ
		// chuột rời đi rồi mới lấy lại bàn phím, khỏi đóng bảng đang mở của nó.
		frame.addEventListener("mouseleave", returnFocus);
		return () => {
			frame.removeEventListener("mouseleave", returnFocus);
			document.removeEventListener("keydown", onKeyDown, true);
			window.removeEventListener("blur", onBlur);
			controller.destroy();
			if (controllerRef.current === controller) controllerRef.current = null;
			releaseVideo();
			setStatus(IDLE);
		};
	}, [cancelAudio, release, showVideo, videoKey, workspaceRef, youtubeId]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: trình phát mới cũng phải nhận lại lựa chọn này.
	useEffect(() => {
		controllerRef.current?.setCaptionsOff(captionsOff);
	}, [captionsOff, showVideo, youtubeId, videoKey]);

	const allowAudio = useCallback(() => {
		audioFailsRef.current = 0;
		offRef.current.delete("audio");
		setAudioOff(false);
	}, []);
	// Nút vừa bấm biến mất cùng dòng báo: đưa focus về màn luyện để phím tắt còn chạy.
	const focusWorkspace = () =>
		workspaceRef.current?.focus({ preventScroll: true });

	// biome-ignore lint/correctness/useExhaustiveDependencies: file nghe đổi đường dẫn (tải lại, đổi phiên) thì đáng thử lại
	useEffect(() => {
		allowAudio();
	}, [allowAudio, audioSrc]);

	useEffect(() => stop, [stop]);

	return {
		frameRef,
		audioRef,
		videoKey,
		showVideo,
		videoOff,
		/** Còn nghe được giọng gốc (video hoặc MP3) cho câu có mốc. */
		hasOriginal: showVideo || (audioSrc !== null && !audioOff),
		status,
		audioBlocked,
		/** MP3 của bài đã bị bỏ qua sau nhiều lần hỏng. */
		audioOff: audioSrc !== null && audioOff,
		playing:
			audioPlaying || status.phase === "waiting" || status.phase === "playing",
		sourcesFor,
		play,
		watchFrom,
		currentMs,
		stop,
		setRate: (rate: number) => {
			if (requestRef.current) {
				requestRef.current = { ...requestRef.current, rate };
			}
			controllerRef.current?.setRate(rate);
			if (cancelAudioRef.current && audioRef.current) {
				audioRef.current.playbackRate = rate;
			}
		},
		onFrameLoad: () => controllerRef.current?.connect(),
		skipVideo: () => {
			turnVideoOff("skipped");
			focusWorkspace();
		},
		retryAudio: () => {
			allowAudio();
			focusWorkspace();
		},
		retryVideo: () => {
			stop();
			allowAudio();
			focusWorkspace();
			offRef.current.delete("video");
			setVideoOff(null);
			setVideoKey((key) => key + 1);
		},
	};
}

export type ShadowingSegment = ReturnType<typeof useShadowingSegment>;
