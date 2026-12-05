import { Button } from "@teacher-os/ui/components/button";
import { SnailIcon, Volume2Icon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchVocabAudioObjectUrl } from "@/lib/repos/vocab";
import {
	cancelVocabSpeech,
	isSpeechSynthesisSupported,
	speakVocabWord,
} from "@/lib/vocab-speech";

const PLAYBACK_RATES = { normal: 1, slow: 0.6 } as const;

type PlaySpeed = keyof typeof PLAYBACK_RATES;

/**
 * 2 nút phát âm từ vựng: Nghe (tốc độ thường) / Nghe chậm (0.6x, giữ cao độ).
 *
 * Contract: `src` là blob object URL do component cha tạo/revoke qua
 * `fetchVocabAudioObjectUrl` — không truyền URL CDN/signed trực tiếp.
 */
export function VocabPronunciationButtons({
	src,
	testIdPrefix,
	disabled = false,
}: {
	src: string;
	testIdPrefix: string;
	disabled?: boolean;
}) {
	const audioRef = useRef<HTMLAudioElement | null>(null);
	const playTokenRef = useRef(0);
	const rateRef = useRef<number>(PLAYBACK_RATES.normal);
	const [playing, setPlaying] = useState<PlaySpeed | null>(null);

	// Đổi src: dừng phát, bump token để catch của promise play() cũ không clobber state.
	const prevSrcRef = useRef(src);
	useEffect(() => {
		if (prevSrcRef.current === src) return;
		prevSrcRef.current = src;
		playTokenRef.current += 1;
		audioRef.current?.pause();
		setPlaying(null);
	}, [src]);

	// Đăng ký đúng 1 lần; listener `playing` đọc rateRef.current (không capture rate của lần click).
	useEffect(() => {
		const audio = audioRef.current;
		if (!audio) return;
		const onEnded = () => setPlaying(null);
		const onPlaying = () => {
			audio.playbackRate = rateRef.current;
		};
		audio.addEventListener("ended", onEnded);
		audio.addEventListener("playing", onPlaying);
		return () => {
			audio.removeEventListener("ended", onEnded);
			audio.removeEventListener("playing", onPlaying);
			// Unmount giữa lúc đang phát: dừng playback của media element bị detach.
			audio.pause();
		};
	}, []);

	const play = (speed: PlaySpeed) => {
		const audio = audioRef.current;
		if (!audio) return;
		playTokenRef.current += 1;
		const token = playTokenRef.current;
		rateRef.current = PLAYBACK_RATES[speed];
		audio.pause();
		audio.currentTime = 0;
		audio.playbackRate = PLAYBACK_RATES[speed];
		audio.preservesPitch = true;
		if ("webkitPreservesPitch" in audio) {
			(
				audio as HTMLAudioElement & { webkitPreservesPitch: boolean }
			).webkitPreservesPitch = true;
		}
		setPlaying(speed);
		void audio.play().catch(() => {
			// Promise play() của lần bấm trước có thể reject AbortError sau khi
			// lần bấm mới đã setPlaying — chỉ reset nếu token vẫn là lần hiện hành.
			if (playTokenRef.current === token) {
				setPlaying(null);
			}
		});
	};

	return (
		<div
			data-testid={testIdPrefix}
			role="group"
			aria-label="Phát âm"
			className="flex items-center justify-center gap-2"
		>
			<Button
				type="button"
				variant="outline"
				data-testid={`${testIdPrefix}-normal`}
				disabled={disabled}
				aria-pressed={playing === "normal"}
				aria-label="Nghe phát âm tốc độ bình thường"
				onClick={() => play("normal")}
				className="min-h-11 border-border text-foreground aria-pressed:border-primary aria-pressed:text-primary"
			>
				<Volume2Icon aria-hidden />
				Nghe
			</Button>
			<Button
				type="button"
				variant="outline"
				data-testid={`${testIdPrefix}-slow`}
				disabled={disabled}
				aria-pressed={playing === "slow"}
				aria-label="Nghe phát âm tốc độ chậm"
				onClick={() => play("slow")}
				className="min-h-11 border-border text-foreground aria-pressed:border-primary aria-pressed:text-primary"
			>
				<SnailIcon aria-hidden />
				Nghe chậm
			</Button>
			{/* biome-ignore lint/a11y/useMediaCaption: phát âm từ vựng đơn lẻ, không có lời thoại để caption. */}
			<audio ref={audioRef} src={src} preload="metadata" className="hidden" />
		</div>
	);
}

/**
 * Điều khiển phát âm thống nhất cho mọi màn hình ngoài `listeningChoice`:
 * 1. Ưu tiên audio thật từ `/api/student/vocab/audio/:wordId` khi `hasAudio=true`.
 * 2. Fallback sang Web Speech API (`window.speechSynthesis`) khi từ chưa có file
 *    hoặc tải audio lỗi.
 * 3. Tự ẩn mượt nếu `!hasAudio` và trình duyệt không hỗ trợ SpeechSynthesis.
 */
export function VocabWordAudioControl({
	wordId,
	word,
	lang,
	hasAudio,
	testIdPrefix,
	disabled = false,
	variant = "full",
	autoFetch = true,
}: {
	wordId: string;
	word: string;
	lang?: string | null;
	hasAudio: boolean;
	testIdPrefix: string;
	disabled?: boolean;
	variant?: "full" | "compact";
	autoFetch?: boolean;
}) {
	const [audioUrl, setAudioUrl] = useState<string | null>(null);
	const [fetchFailed, setFetchFailed] = useState(false);
	const [speechPlaying, setSpeechPlaying] = useState<PlaySpeed | null>(null);
	const [compactPlaying, setCompactPlaying] = useState(false);
	const [loadingCompact, setLoadingCompact] = useState(false);

	const speechSupported = isSpeechSynthesisSupported();
	const mountedRef = useRef(true);
	const cancelSpeechRef = useRef<(() => void) | null>(null);
	const compactAudioRef = useRef<HTMLAudioElement | null>(null);
	const compactUrlRef = useRef<string | null>(null);
	const compactAbortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	const stopAll = useCallback(() => {
		compactAbortRef.current?.abort();
		compactAbortRef.current = null;
		cancelSpeechRef.current?.();
		cancelSpeechRef.current = null;
		cancelVocabSpeech();
		compactAudioRef.current?.pause();
		compactAudioRef.current = null;
		if (mountedRef.current) {
			setLoadingCompact(false);
			setSpeechPlaying(null);
			setCompactPlaying(false);
		}
	}, []);

	// Prefetch audio cho chế độ `full` khi `hasAudio` bật.
	useEffect(() => {
		stopAll();
		setFetchFailed(false);
		setAudioUrl(null);
		if (!hasAudio || !autoFetch || variant === "compact") {
			return;
		}
		const controller = new AbortController();
		let createdUrl: string | null = null;
		fetchVocabAudioObjectUrl(wordId, controller.signal)
			.then((url) => {
				if (controller.signal.aborted) {
					URL.revokeObjectURL(url);
					return;
				}
				createdUrl = url;
				setAudioUrl(url);
			})
			.catch(() => {
				if (!controller.signal.aborted) {
					setFetchFailed(true);
				}
			});
		return () => {
			controller.abort();
			if (createdUrl) {
				URL.revokeObjectURL(createdUrl);
			}
		};
	}, [autoFetch, hasAudio, stopAll, variant, wordId]);

	// Dọn dẹp object URL của chế độ compact & speechSynthesis khi đổi wordId/unmount.
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset compact audio cache and speech when wordId changes
	useEffect(() => {
		return () => {
			stopAll();
			if (compactUrlRef.current) {
				URL.revokeObjectURL(compactUrlRef.current);
				compactUrlRef.current = null;
			}
			compactAudioRef.current = null;
		};
	}, [stopAll, wordId]);

	const playSpeech = (speed: PlaySpeed) => {
		stopAll();
		setSpeechPlaying(speed);
		cancelSpeechRef.current = speakVocabWord({
			text: word,
			lang,
			rate: PLAYBACK_RATES[speed],
			onEnd: () => {
				setSpeechPlaying((prev) => (prev === speed ? null : prev));
			},
			onError: () => {
				setSpeechPlaying((prev) => (prev === speed ? null : prev));
			},
		});
	};

	const handleCompactClick = async () => {
		if (disabled || loadingCompact) return;
		if (compactPlaying || speechPlaying !== null) {
			stopAll();
			return;
		}

		if (hasAudio) {
			const controller = new AbortController();
			compactAbortRef.current = controller;
			let fellBackToSpeech = false;
			try {
				let url = compactUrlRef.current;
				if (!url) {
					setLoadingCompact(true);
					url = await fetchVocabAudioObjectUrl(wordId, controller.signal);
					if (controller.signal.aborted || !mountedRef.current) {
						URL.revokeObjectURL(url);
						return;
					}
					compactUrlRef.current = url;
				}
				if (controller.signal.aborted || !mountedRef.current) {
					return;
				}
				const audio = new Audio(url);
				compactAudioRef.current = audio;
				audio.addEventListener("ended", () => {
					if (mountedRef.current) setCompactPlaying(false);
				});
				setCompactPlaying(true);
				await audio.play();
				return;
			} catch {
				if (controller.signal.aborted || !mountedRef.current) {
					return;
				}
				setCompactPlaying(false);
				fellBackToSpeech = true;
				// Fallback xuống SpeechSynthesis nếu file audio lỗi
			} finally {
				if (compactAbortRef.current === controller) {
					compactAbortRef.current = null;
					if (mountedRef.current) {
						setLoadingCompact(false);
					}
				}
			}
			if (!fellBackToSpeech) return;
		}

		if (speechSupported && mountedRef.current) {
			setCompactPlaying(true);
			cancelSpeechRef.current = speakVocabWord({
				text: word,
				lang,
				rate: PLAYBACK_RATES.normal,
				onEnd: () => {
					if (mountedRef.current) setCompactPlaying(false);
				},
				onError: () => {
					if (mountedRef.current) setCompactPlaying(false);
				},
			});
		}
	};

	if (variant === "compact") {
		if (!hasAudio && !speechSupported) return null;
		return (
			<Button
				type="button"
				size="icon-sm"
				variant="outline"
				data-testid={`${testIdPrefix}-compact`}
				disabled={disabled || loadingCompact}
				aria-pressed={compactPlaying}
				aria-label={`Nghe phát âm ${word}`}
				onClick={() => void handleCompactClick()}
				className="shrink-0 border-border text-foreground aria-pressed:border-primary aria-pressed:text-primary"
			>
				<Volume2Icon aria-hidden="true" className="size-4" />
			</Button>
		);
	}

	if (audioUrl) {
		return (
			<VocabPronunciationButtons
				src={audioUrl}
				testIdPrefix={testIdPrefix}
				disabled={disabled}
			/>
		);
	}

	// Khi đang tải audio thật và chưa lỗi, chỉ hiện TTS nếu không có audio hoặc fetch lỗi.
	if (hasAudio && !fetchFailed) {
		return null;
	}

	if (!speechSupported) {
		return null;
	}

	return (
		<div
			data-testid={testIdPrefix}
			role="group"
			aria-label="Phát âm"
			className="flex items-center justify-center gap-2"
		>
			<Button
				type="button"
				variant="outline"
				data-testid={`${testIdPrefix}-normal`}
				disabled={disabled}
				aria-pressed={speechPlaying === "normal"}
				aria-label="Nghe phát âm tốc độ bình thường"
				onClick={() => playSpeech("normal")}
				className="min-h-11 border-border text-foreground aria-pressed:border-primary aria-pressed:text-primary"
			>
				<Volume2Icon aria-hidden />
				Nghe
			</Button>
			<Button
				type="button"
				variant="outline"
				data-testid={`${testIdPrefix}-slow`}
				disabled={disabled}
				aria-pressed={speechPlaying === "slow"}
				aria-label="Nghe phát âm tốc độ chậm"
				onClick={() => playSpeech("slow")}
				className="min-h-11 border-border text-foreground aria-pressed:border-primary aria-pressed:text-primary"
			>
				<SnailIcon aria-hidden />
				Nghe chậm
			</Button>
		</div>
	);
}
