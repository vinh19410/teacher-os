import { Button } from "@teacher-os/ui/components/button";
import { claimAudioPlayback } from "@teacher-os/ui/lib/audio-playback-coordinator";
import { warmSpeechVoices } from "@teacher-os/ui/lib/speech-voice";
import { Loader2Icon, SnailIcon, SquareIcon, Volume2Icon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchVocabAudioObjectUrl } from "@/lib/repos/vocab";
import { isSpeechSynthesisSupported, speakVocabWord } from "@/lib/vocab-speech";

const PLAYBACK_RATES = { normal: 1, slow: 0.6 } as const;

type PlaySpeed = keyof typeof PLAYBACK_RATES;

const ACTIVE_PLAY_BUTTON_CLASS =
	"aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90 dark:aria-pressed:border-primary dark:aria-pressed:bg-primary dark:aria-pressed:text-primary-foreground dark:aria-pressed:hover:bg-primary/90";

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
	const mountedRef = useRef(true);
	const releaseClaimRef = useRef<(() => void) | null>(null);
	const [playing, setPlaying] = useState<PlaySpeed | null>(null);

	const releasePlaybackClaim = useCallback(() => {
		const release = releaseClaimRef.current;
		releaseClaimRef.current = null;
		release?.();
	}, []);

	// Đổi src: dừng phát, bump token để catch của promise play() cũ không clobber state.
	const prevSrcRef = useRef(src);
	useEffect(() => {
		if (prevSrcRef.current === src) return;
		prevSrcRef.current = src;
		playTokenRef.current += 1;
		releasePlaybackClaim();
		audioRef.current?.pause();
		setPlaying(null);
	}, [releasePlaybackClaim, src]);

	// Khi card/nút chuyển sang disabled (vd đã chọn đáp án): dừng phát ngay lập tức.
	useEffect(() => {
		if (!disabled) return;
		playTokenRef.current += 1;
		releasePlaybackClaim();
		audioRef.current?.pause();
		setPlaying(null);
	}, [disabled, releasePlaybackClaim]);

	// Đăng ký đúng 1 lần; listener `playing` đọc rateRef.current (không capture rate của lần click).
	useEffect(() => {
		mountedRef.current = true;
		const audio = audioRef.current;
		if (!audio) return;
		const onEnded = () => {
			releasePlaybackClaim();
			if (mountedRef.current) setPlaying(null);
		};
		const onError = () => {
			releasePlaybackClaim();
			if (mountedRef.current) setPlaying(null);
		};
		const onPlaying = () => {
			if (audio.playbackRate !== rateRef.current) {
				audio.playbackRate = rateRef.current;
			}
		};
		audio.addEventListener("ended", onEnded);
		audio.addEventListener("error", onError);
		audio.addEventListener("playing", onPlaying);
		return () => {
			mountedRef.current = false;
			audio.removeEventListener("ended", onEnded);
			audio.removeEventListener("error", onError);
			audio.removeEventListener("playing", onPlaying);
			releasePlaybackClaim();
			// Unmount giữa lúc đang phát: dừng playback của media element bị detach.
			audio.pause();
		};
	}, [releasePlaybackClaim]);

	const play = (speed: PlaySpeed) => {
		const audio = audioRef.current;
		if (!audio || disabled) return;
		playTokenRef.current += 1;
		const token = playTokenRef.current;
		rateRef.current = PLAYBACK_RATES[speed];
		releasePlaybackClaim();
		const release = claimAudioPlayback({
			element: audio,
			stop: () => {
				if (playTokenRef.current !== token) return;
				playTokenRef.current += 1;
				audio.pause();
				if (mountedRef.current) {
					setPlaying(null);
				}
			},
		});
		releaseClaimRef.current = release;
		audio.pause();
		if (audio.currentTime !== 0) {
			audio.currentTime = 0;
		}
		audio.defaultPlaybackRate = PLAYBACK_RATES[speed];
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
				if (releaseClaimRef.current === release) {
					releaseClaimRef.current = null;
				}
				release();
				if (mountedRef.current) {
					setPlaying(null);
				}
			}
		});
	};

	return (
		<div
			data-testid={testIdPrefix}
			data-audio-source="file"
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
				className={`min-h-11 border-border text-foreground ${ACTIVE_PLAY_BUTTON_CLASS}`}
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
				className={`min-h-11 border-border text-foreground ${ACTIVE_PLAY_BUTTON_CLASS}`}
			>
				<SnailIcon aria-hidden />
				Nghe chậm
			</Button>
			{/* biome-ignore lint/a11y/useMediaCaption: phát âm từ vựng đơn lẻ, không có lời thoại để caption. */}
			<audio ref={audioRef} src={src} preload="auto" className="hidden" />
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
	const [compactFetchFailed, setCompactFetchFailed] = useState(false);
	const [speechPlaying, setSpeechPlaying] = useState<PlaySpeed | null>(null);
	const [compactPlaying, setCompactPlaying] = useState(false);
	const [loadingCompact, setLoadingCompact] = useState(false);

	const speechSupported = isSpeechSynthesisSupported();
	const mountedRef = useRef(true);
	const cancelSpeechRef = useRef<(() => void) | null>(null);
	const compactAudioRef = useRef<HTMLAudioElement | null>(null);
	const compactUrlRef = useRef<string | null>(null);
	const compactAbortRef = useRef<AbortController | null>(null);
	const releaseClaimRef = useRef<(() => void) | null>(null);

	useEffect(() => {
		mountedRef.current = true;
		if (speechSupported) {
			warmSpeechVoices();
		}
		return () => {
			mountedRef.current = false;
		};
	}, [speechSupported]);

	const stopAll = useCallback(() => {
		const release = releaseClaimRef.current;
		releaseClaimRef.current = null;
		release?.();
		compactAbortRef.current?.abort();
		compactAbortRef.current = null;
		const cancelSpeech = cancelSpeechRef.current;
		cancelSpeechRef.current = null;
		cancelSpeech?.();
		if (compactAudioRef.current) {
			compactAudioRef.current.onended = null;
			compactAudioRef.current.onerror = null;
			compactAudioRef.current.pause();
			compactAudioRef.current = null;
		}
		if (mountedRef.current) {
			setLoadingCompact(false);
			setSpeechPlaying(null);
			setCompactPlaying(false);
		}
	}, []);

	useEffect(() => {
		if (disabled) {
			stopAll();
		}
	}, [disabled, stopAll]);

	// Prefetch audio cho chế độ `full` khi `hasAudio` bật.
	useEffect(() => {
		stopAll();
		setFetchFailed(false);
		setCompactFetchFailed(false);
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
		const release = claimAudioPlayback({
			stop: () => {
				stopAll();
			},
		});
		releaseClaimRef.current = release;
		setSpeechPlaying(speed);
		const finishSpeech = () => {
			cancelSpeechRef.current = null;
			if (releaseClaimRef.current === release) {
				releaseClaimRef.current = null;
			}
			release();
			if (mountedRef.current) {
				setSpeechPlaying((prev) => (prev === speed ? null : prev));
			}
		};
		cancelSpeechRef.current = speakVocabWord({
			text: word,
			lang,
			rate: PLAYBACK_RATES[speed],
			onEnd: finishSpeech,
			onError: finishSpeech,
		});
	};

	const handleCompactClick = async () => {
		if (disabled || loadingCompact) return;
		if (compactPlaying || speechPlaying !== null) {
			stopAll();
			return;
		}

		// Giữ quyền phát NGAY TRƯỚC khi fetch mạng để click từ khác trong lúc chờ
		// lập tức huỷ fetch & reset state của từ trước.
		const release = claimAudioPlayback({
			stop: () => {
				stopAll();
			},
		});
		releaseClaimRef.current = release;

		if (hasAudio) {
			const controller = new AbortController();
			compactAbortRef.current = controller;
			let fellBackToSpeech = false;
			try {
				let url = compactUrlRef.current;
				if (!url) {
					setLoadingCompact(true);
					url = await fetchVocabAudioObjectUrl(wordId, controller.signal);
					if (
						controller.signal.aborted ||
						!mountedRef.current ||
						releaseClaimRef.current !== release
					) {
						URL.revokeObjectURL(url);
						return;
					}
					compactUrlRef.current = url;
				}
				if (
					controller.signal.aborted ||
					!mountedRef.current ||
					releaseClaimRef.current !== release
				) {
					return;
				}
				const audio = new Audio(url);
				audio.preload = "auto";
				compactAudioRef.current = audio;
				const finishCompactAudio = () => {
					if (compactAudioRef.current === audio) {
						compactAudioRef.current = null;
					}
					if (releaseClaimRef.current === release) {
						releaseClaimRef.current = null;
					}
					release();
					if (mountedRef.current) setCompactPlaying(false);
				};
				audio.addEventListener("ended", finishCompactAudio);
				audio.addEventListener("error", finishCompactAudio);
				setCompactFetchFailed(false);
				setCompactPlaying(true);
				await audio.play();
				return;
			} catch {
				if (
					controller.signal.aborted ||
					!mountedRef.current ||
					releaseClaimRef.current !== release
				) {
					return;
				}
				setCompactPlaying(false);
				setCompactFetchFailed(true);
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

		if (
			speechSupported &&
			mountedRef.current &&
			releaseClaimRef.current === release
		) {
			setCompactPlaying(true);
			const finishCompactSpeech = () => {
				cancelSpeechRef.current = null;
				if (releaseClaimRef.current === release) {
					releaseClaimRef.current = null;
				}
				release();
				if (mountedRef.current) setCompactPlaying(false);
			};
			cancelSpeechRef.current = speakVocabWord({
				text: word,
				lang,
				rate: PLAYBACK_RATES.normal,
				onEnd: finishCompactSpeech,
				onError: finishCompactSpeech,
			});
			return;
		}

		if (releaseClaimRef.current === release) {
			releaseClaimRef.current = null;
		}
		release();
	};

	if (variant === "compact") {
		if (!hasAudio && !speechSupported) return null;
		const compactAudioSource: "file" | "tts" =
			hasAudio && !compactFetchFailed ? "file" : "tts";
		const compactAriaLabel = loadingCompact
			? `Đang tải phát âm ${word}`
			: compactPlaying
				? `Dừng phát âm ${word}`
				: `Nghe phát âm ${word}`;
		return (
			<Button
				type="button"
				size="icon-sm"
				variant="outline"
				data-testid={`${testIdPrefix}-compact`}
				data-audio-source={compactAudioSource}
				disabled={disabled || loadingCompact}
				aria-pressed={compactPlaying}
				aria-busy={loadingCompact || undefined}
				aria-label={compactAriaLabel}
				onClick={() => void handleCompactClick()}
				className={`size-9 shrink-0 border-border text-foreground sm:size-8 ${ACTIVE_PLAY_BUTTON_CLASS}`}
			>
				{loadingCompact ? (
					<Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
				) : compactPlaying ? (
					<SquareIcon aria-hidden="true" className="size-3.5 fill-current" />
				) : (
					<Volume2Icon aria-hidden="true" className="size-4" />
				)}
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

	// Khối giữ chỗ min-h-11 tránh nhảy layout khi đang tải audio thật;
	// chưa gắn data-testid={testIdPrefix} để giữ kỳ vọng test hiện có.
	if (hasAudio && autoFetch && !fetchFailed) {
		return (
			<div
				data-testid={`${testIdPrefix}-loading`}
				role="status"
				className="flex min-h-11 items-center justify-center gap-2 text-muted-foreground text-xs"
			>
				<Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
				<span>Đang tải âm thanh…</span>
			</div>
		);
	}

	if (!speechSupported) {
		return null;
	}

	return (
		<div className="flex flex-col items-center gap-1.5">
			<div
				data-testid={testIdPrefix}
				data-audio-source="tts"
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
					className={`min-h-11 border-border text-foreground ${ACTIVE_PLAY_BUTTON_CLASS}`}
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
					className={`min-h-11 border-border text-foreground ${ACTIVE_PLAY_BUTTON_CLASS}`}
				>
					<SnailIcon aria-hidden />
					Nghe chậm
				</Button>
			</div>
			{hasAudio && fetchFailed ? (
				<p
					data-testid={`${testIdPrefix}-fallback-hint`}
					className="text-center text-muted-foreground text-xs"
				>
					Đang phát bằng giọng đọc dự phòng của trình duyệt
				</p>
			) : null}
		</div>
	);
}
