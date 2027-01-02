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
	speak: (text: string, rate: number, loops: number) => void;
	/** Nơi nhận lại focus sau khi người học bấm chuột vào video. */
	workspaceRef: RefObject<HTMLElement | null>;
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
	speak,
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

	const showVideo = youtubeId !== null && videoOff === null;
	const sourcesFor = (
		timing: ShadowingTiming | null,
		alsoSkip?: ShadowingSource,
	): ShadowingSource[] => {
		const skipped = new Set<ShadowingSource>(alsoSkip ? [alsoSkip] : []);
		if (videoOff !== null) skipped.add("video");
		if (audioOff) skipped.add("audio");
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

	const start = (
		request: ShadowingModelRequest,
		alsoSkip?: ShadowingSource,
	) => {
		const source = sourcesFor(request.timing, alsoSkip)[0];
		const { timing, rate, loops, text } = request;
		if (source === "video" && timing) {
			if (!controllerRef.current) {
				startRef.current(request, "video");
				return;
			}
			requestRef.current = request;
			claim(null);
			scrollVideoIntoView();
			controllerRef.current.playSegment({ ...timing, rate, loops });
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
				onEnd: settle,
				onBlocked: () => {
					settle();
					setAudioBlocked(true);
				},
				onError: () => {
					settle();
					setAudioOff(true);
					startRef.current(request, "audio");
				},
			});
			return;
		}
		if (source && hasSpeech) speak(text, rate, loops);
	};
	// Callback của trình phát sống lâu hơn một lần render.
	const startRef = useRef(start);
	startRef.current = start;
	const claimRef = useRef(claim);
	claimRef.current = claim;
	const canPlayRef = useRef(canPlay);
	canPlayRef.current = canPlay;

	const play = useCallback(
		(request: ShadowingModelRequest) => {
			stop();
			if (canPlayRef.current()) startRef.current(request);
		},
		[stop],
	);

	const turnVideoOff = (reason: ShadowingVideoOff) => {
		const pending = requestRef.current;
		stop();
		setVideoOff(reason);
		if (pending) startRef.current(pending, "video");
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
		return () => {
			document.removeEventListener("keydown", onKeyDown, true);
			window.removeEventListener("blur", onBlur);
			controller.destroy();
			if (controllerRef.current === controller) controllerRef.current = null;
			releaseVideo();
			setStatus(IDLE);
		};
	}, [cancelAudio, release, showVideo, videoKey, workspaceRef, youtubeId]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: file nghe đổi đường dẫn (tải lại, đổi phiên) thì đáng thử lại
	useEffect(() => {
		setAudioOff(false);
	}, [audioSrc]);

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
		playing:
			audioPlaying || status.phase === "waiting" || status.phase === "playing",
		sourcesFor,
		play,
		stop,
		setRate: (rate: number) => {
			controllerRef.current?.setRate(rate);
			if (cancelAudioRef.current && audioRef.current) {
				audioRef.current.playbackRate = rate;
			}
		},
		onFrameLoad: () => controllerRef.current?.connect(),
		skipVideo: () => turnVideoOff("skipped"),
		retryVideo: () => {
			stop();
			setVideoOff(null);
			setVideoKey((key) => key + 1);
		},
	};
}

export type ShadowingSegment = ReturnType<typeof useShadowingSegment>;
