import {
	type DictionaryLookupResponse,
	normalizeDictionaryWord,
} from "@teacher-os/api/contracts";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@teacher-os/ui/components/tooltip";
import { claimAudioPlayback } from "@teacher-os/ui/lib/audio-playback-coordinator";
import {
	selectBestSpeechVoice,
	warmSpeechVoices,
} from "@teacher-os/ui/lib/speech-voice";
import { cn } from "@teacher-os/ui/lib/utils";
import {
	BookOpen,
	Loader2,
	Lock,
	RefreshCw,
	Search,
	Volume2,
	X,
} from "lucide-react";
import {
	type FormEvent,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";

export type QuickDictionaryPolicy = "enabled" | "locked_exam";

export const QUICK_DICTIONARY_LOCKED_REASON_TIMED =
	"Từ điển nhanh bị khóa trong bài thi tính giờ để đảm bảo công bằng.";
export const QUICK_DICTIONARY_LOCKED_REASON_PLACEMENT =
	"Từ điển nhanh bị khóa trong bài kiểm tra đầu vào để kết quả xếp lớp chính xác.";

/**
 * Quyết định chính sách bật/khóa Quick Dictionary (LMS-FB-24):
 * - Bật (`enabled`): Practice không hẹn giờ, Homework (`timeLimitSeconds === null`), và mọi màn Review.
 * - Khóa (`locked_exam`): Bài thi tính giờ (`timeLimitSeconds > 0`, `mode === "take"`) và `PlacementTestRunner`.
 */
export function resolveQuickDictionaryPolicy(params: {
	mode: "take" | "review";
	timeLimitSeconds?: number | null;
	isPlacementTest?: boolean;
}): QuickDictionaryPolicy {
	if (params.isPlacementTest) {
		return "locked_exam";
	}
	if (params.mode === "review") {
		return "enabled";
	}
	if (
		typeof params.timeLimitSeconds === "number" &&
		Number.isFinite(params.timeLimitSeconds) &&
		params.timeLimitSeconds > 0
	) {
		return "locked_exam";
	}
	return "enabled";
}

export type QuickDictionaryLookupFn = (
	word: string,
	signal?: AbortSignal,
) => Promise<DictionaryLookupResponse>;

export interface QuickDictionaryPopoverRequest {
	word: string;
	anchorRect?: DOMRect | null;
	seq: number;
}

const POPOVER_WIDTH = 340;
const POPOVER_EST_HEIGHT = 320;
const VIEWPORT_MARGIN = 10;

function computeDictionaryPopoverPosition(anchorRect?: DOMRect | null): {
	top: number;
	left: number;
} {
	if (typeof window === "undefined") {
		return { top: 88, left: 16 };
	}
	const vw = window.visualViewport?.width ?? window.innerWidth;
	const vh = window.visualViewport?.height ?? window.innerHeight;
	const offsetTop = window.visualViewport?.offsetTop ?? 0;
	const offsetLeft = window.visualViewport?.offsetLeft ?? 0;
	const width = Math.min(POPOVER_WIDTH, vw - VIEWPORT_MARGIN * 2);

	if (!anchorRect || (anchorRect.width === 0 && anchorRect.height === 0)) {
		return {
			top: offsetTop + 104,
			left: Math.max(
				offsetLeft + VIEWPORT_MARGIN,
				offsetLeft + vw - width - VIEWPORT_MARGIN,
			),
		};
	}

	const placeAbove =
		anchorRect.bottom + POPOVER_EST_HEIGHT + 12 > offsetTop + vh;
	const rawTop = placeAbove
		? anchorRect.top - POPOVER_EST_HEIGHT - 8
		: anchorRect.bottom + 8;
	const minTop = offsetTop + VIEWPORT_MARGIN;
	const maxTop = Math.max(
		minTop,
		offsetTop + vh - POPOVER_EST_HEIGHT - VIEWPORT_MARGIN,
	);
	const minLeft = offsetLeft + VIEWPORT_MARGIN;
	const maxLeft = Math.max(minLeft, offsetLeft + vw - width - VIEWPORT_MARGIN);

	return {
		top: Math.min(Math.max(minTop, rawTop), maxTop),
		left: Math.min(Math.max(minLeft, anchorRect.left), maxLeft),
	};
}

function speakWithWebSpeech(
	word: string,
	onCreated?: (utterance: SpeechSynthesisUtterance) => void,
	onSettled?: () => void,
): boolean {
	if (
		typeof window === "undefined" ||
		typeof window.speechSynthesis === "undefined" ||
		typeof SpeechSynthesisUtterance === "undefined"
	) {
		return false;
	}
	try {
		const synth = window.speechSynthesis;
		synth.cancel();
		const utterance = new SpeechSynthesisUtterance(word);
		utterance.lang = "en-US";
		if (typeof synth.getVoices === "function") {
			const bestVoice = selectBestSpeechVoice(synth.getVoices(), "en-US");
			if (bestVoice) {
				utterance.voice = bestVoice;
			}
		}
		let settled = false;
		const settle = () => {
			if (settled) return;
			settled = true;
			onSettled?.();
		};
		utterance.onend = settle;
		utterance.onerror = settle;
		onCreated?.(utterance);
		synth.speak(utterance);
		return true;
	} catch {
		return false;
	}
}

/** `dismiss`: Esc hoặc nút X. `outside`: bấm ra ngoài, focus thuộc về chỗ vừa bấm. */
export type QuickDictionaryCloseReason = "dismiss" | "outside";

export interface QuickDictionaryPopoverProps {
	request: QuickDictionaryPopoverRequest | null;
	onClose: (reason: QuickDictionaryCloseReason) => void;
	/**
	 * Phiên âm do nơi gọi quyết định, thay cho phiên âm của kết quả tra (có thể là
	 * giọng Anh). `null` là không hiện; bỏ trống thì dùng của kết quả tra.
	 */
	phonetic?: string | null;
	/** Đưa focus vào popover khi mở, cho nơi mở bằng nút bấm. */
	autoFocus?: boolean;
	lookupWord: QuickDictionaryLookupFn;
	/** Chuyển đường dẫn first-party `/api/student/dictionary/audio/...` thành URL đầy đủ cùng API origin. */
	resolveAudioUrl?: (audioPath: string) => string;
	/** Nơi gắn popover; mặc định `document.body`. Lớp phủ modal truyền chính nó để popover không nằm ngoài vùng giữ focus. */
	portalContainer?: HTMLElement | null;
	/** Tùy chọn inject Audio constructor cho unit test. */
	createAudio?: (src: string) => HTMLAudioElement;
}

function normalizeComparableDictionaryText(text: string): string {
	return text.trim().replace(/\s+/g, " ").toLowerCase();
}

function shouldShowStandaloneTranslation(
	data: DictionaryLookupResponse,
): boolean {
	const trimmed = data.translation?.trim();
	if (!trimmed) return false;
	const normalizedTranslation = normalizeComparableDictionaryText(trimmed);
	return !data.meanings.some((meaning) =>
		meaning.definitions.some(
			(def) =>
				normalizeComparableDictionaryText(def.definition) ===
				normalizedTranslation,
		),
	);
}

/**
 * Quick Dictionary Popover (LMS-FB-24) render qua `createPortal`:
 * - Tuyệt đối không unmount, reset hay ngắt `<audio>` bài nghe đang phát.
 * - Mặc định KHÔNG tự pause `<audio>`; có toggle *"Tạm dừng bài nghe khi nghe từ"* (mặc định tắt).
 * - Chỉ phát audio first-party từ `audioUrl` và fallback Web Speech API (`window.speechSynthesis`).
 */
export function QuickDictionaryPopover({
	request,
	onClose,
	phonetic,
	autoFocus = false,
	lookupWord,
	resolveAudioUrl,
	portalContainer,
	createAudio,
}: QuickDictionaryPopoverProps) {
	const popoverRef = useRef<HTMLDivElement>(null);
	const toggleId = useId();
	const activeAudioRef = useRef<HTMLAudioElement | null>(null);
	const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
	const releaseClaimRef = useRef<(() => void) | null>(null);
	const pronounceTokenRef = useRef(0);
	const [pauseQuizAudioOnPronounce, setPauseQuizAudioOnPronounce] =
		useState(false);
	const [state, setState] = useState<
		| { status: "idle" }
		| { status: "loading"; word: string }
		| { status: "loaded"; data: DictionaryLookupResponse }
		| { status: "error"; word: string; message: string; isRateLimit?: boolean }
		| { status: "unavailable"; message: string }
	>({ status: "idle" });
	const [retryNonce, setRetryNonce] = useState(0);

	const runLookup = useCallback(
		(word: string, signal: AbortSignal) => {
			setState({ status: "loading", word });
			lookupWord(word, signal)
				.then((data) => {
					if (signal.aborted) return;
					setState({ status: "loaded", data });
				})
				.catch((err: unknown) => {
					if (signal.aborted) return;
					// Nơi này không tra từ (bản «Làm thử»): không phải lỗi, thử lại cũng vậy.
					if (err instanceof Error && "unavailable" in err) {
						setState({ status: "unavailable", message: err.message });
						return;
					}
					const status =
						err && typeof err === "object" && "status" in err
							? Number((err as { status: unknown }).status)
							: 0;
					if (status === 429) {
						setState({
							status: "error",
							word,
							isRateLimit: true,
							message:
								"Bạn tra từ quá nhanh. Vui lòng đợi một lát rồi thử lại.",
						});
						return;
					}
					const msg =
						err instanceof Error && err.message
							? err.message
							: "Không thể tra từ lúc này. Vui lòng thử lại.";
					setState({ status: "error", word, message: msg });
				});
		},
		[lookupWord],
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: retryNonce intentionally re-triggers lookup
	useEffect(() => {
		if (!request) {
			setState({ status: "idle" });
			return;
		}
		const controller = new AbortController();
		runLookup(request.word, controller.signal);
		return () => {
			controller.abort();
		};
	}, [request, runLookup, retryNonce]);

	useEffect(() => {
		if (!request || typeof document === "undefined") return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				onClose("dismiss");
			}
		};
		const onPointerDown = (e: PointerEvent) => {
			const target = e.target;
			if (!(target instanceof Node)) return;
			if (popoverRef.current?.contains(target)) return;
			onClose("outside");
		};
		window.addEventListener("keydown", onKeyDown, true);
		document.addEventListener("pointerdown", onPointerDown);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			document.removeEventListener("pointerdown", onPointerDown);
		};
	}, [request, onClose]);

	useEffect(() => {
		if (request && autoFocus)
			popoverRef.current?.focus({ preventScroll: true });
	}, [request, autoFocus]);

	const stopActivePronounce = useCallback(() => {
		pronounceTokenRef.current += 1;
		const release = releaseClaimRef.current;
		releaseClaimRef.current = null;
		release?.();
		if (activeAudioRef.current) {
			try {
				activeAudioRef.current.pause();
			} catch {
				// Ignore cleanup errors
			}
			activeAudioRef.current = null;
		}
		if (activeUtteranceRef.current) {
			activeUtteranceRef.current = null;
			if (typeof window !== "undefined") {
				try {
					window.speechSynthesis?.cancel?.();
				} catch {
					// Ignore speechSynthesis cancel errors
				}
			}
		}
	}, []);

	useEffect(() => {
		warmSpeechVoices();
		return () => {
			stopActivePronounce();
		};
	}, [stopActivePronounce]);

	useEffect(() => {
		if (!request) {
			stopActivePronounce();
		}
	}, [request, stopActivePronounce]);

	if (!request || typeof document === "undefined") {
		return null;
	}

	const pos = computeDictionaryPopoverPosition(request.anchorRect);

	const handlePronounce = () => {
		stopActivePronounce();
		const token = pronounceTokenRef.current;
		const skipPauseQuizAudio = !pauseQuizAudioOnPronounce;

		const data = state.status === "loaded" ? state.data : null;
		const rawAudioPath = data?.audioUrl ?? null;

		const ensureClaim = (): (() => void) => {
			if (releaseClaimRef.current) {
				return releaseClaimRef.current;
			}
			const nextRelease = claimAudioPlayback({
				skipPauseQuizAudio,
				stop: () => {
					if (pronounceTokenRef.current === token) {
						stopActivePronounce();
					}
				},
			});
			releaseClaimRef.current = nextRelease;
			return nextRelease;
		};

		const startSpeech = () => {
			const claimRelease = ensureClaim();
			const started = speakWithWebSpeech(
				request.word,
				(utterance) => {
					activeUtteranceRef.current = utterance;
				},
				() => {
					if (pronounceTokenRef.current === token) {
						activeUtteranceRef.current = null;
						if (releaseClaimRef.current === claimRelease) {
							releaseClaimRef.current = null;
						}
						claimRelease();
					}
				},
			);
			if (!started) {
				if (releaseClaimRef.current === claimRelease) {
					releaseClaimRef.current = null;
				}
				claimRelease();
			}
		};

		if (rawAudioPath?.startsWith("/api/student/")) {
			const finalSrc = resolveAudioUrl
				? resolveAudioUrl(rawAudioPath)
				: rawAudioPath;
			try {
				const audioEl = createAudio
					? createAudio(finalSrc)
					: new Audio(finalSrc);
				audioEl.crossOrigin = "use-credentials";
				audioEl.preload = "auto";
				const release = claimAudioPlayback({
					element: audioEl,
					skipPauseQuizAudio,
					stop: () => {
						if (pronounceTokenRef.current === token) {
							stopActivePronounce();
						}
					},
				});
				releaseClaimRef.current = release;
				activeAudioRef.current = audioEl;
				let fellBackToSpeech = false;

				const clearAudioIfCurrent = () => {
					if (pronounceTokenRef.current !== token) return;
					if (activeAudioRef.current === audioEl) {
						activeAudioRef.current = null;
					}
					if (fellBackToSpeech) return;
					if (releaseClaimRef.current === release) {
						releaseClaimRef.current = null;
					}
					release();
				};
				audioEl.addEventListener?.("ended", clearAudioIfCurrent);
				audioEl.addEventListener?.("error", clearAudioIfCurrent);

				const playResult = audioEl.play();
				if (playResult && typeof playResult.catch === "function") {
					void playResult.catch(() => {
						if (pronounceTokenRef.current !== token) return;
						fellBackToSpeech = true;
						if (activeAudioRef.current === audioEl) {
							activeAudioRef.current = null;
						}
						startSpeech();
					});
				}
				return;
			} catch {
				if (releaseClaimRef.current) {
					const release = releaseClaimRef.current;
					releaseClaimRef.current = null;
					release();
				}
				activeAudioRef.current = null;
			}
		}

		startSpeech();
	};

	const portalRoot = portalContainer ?? document.body;
	const shownPhonetic =
		phonetic !== undefined
			? phonetic
			: state.status === "loaded"
				? state.data.phonetic
				: null;
	// Server trả nghĩa của từ gốc (`names` → `name`) khi từ đang tra không có mục riêng.
	const baseWord =
		state.status === "loaded" &&
		state.data.found &&
		state.data.word.toLowerCase() !== request.word.toLowerCase()
			? state.data.word
			: null;

	return createPortal(
		<div
			ref={popoverRef}
			role="dialog"
			aria-label={`Từ điển nhanh: ${request.word}`}
			data-testid="quick-dictionary-popover"
			data-reading-ui="true"
			tabIndex={-1}
			style={{ top: pos.top, left: pos.left }}
			className="fixed z-50 flex max-h-[min(380px,calc(100vh-24px))] w-[min(340px,calc(100vw-20px))] flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl outline-none"
		>
			<div className="flex items-start justify-between gap-2 border-border border-b bg-muted/40 px-3.5 py-2.5">
				<div className="min-w-0 flex-1">
					<div className="flex flex-wrap items-center gap-1.5">
						<BookOpen
							aria-hidden="true"
							className="size-4 shrink-0 text-primary"
						/>
						<h3
							data-testid="dictionary-word-heading"
							className="truncate font-bold text-base text-foreground"
						>
							{request.word}
						</h3>
						{shownPhonetic && (
							<span className="font-mono text-muted-foreground text-xs">
								{shownPhonetic}
							</span>
						)}
					</div>
					{baseWord && (
						<p
							data-testid="dictionary-base-word"
							className="mt-0.5 text-foreground text-xs"
						>
							Nghĩa của “{baseWord}”
						</p>
					)}
					{state.status === "loaded" && state.data.found && (
						<p className="mt-0.5 text-[11px] text-muted-foreground">
							{state.data.source === "vocab_library"
								? "Nguồn: Thư viện từ vựng"
								: state.data.source === "wiktionary_vi"
									? "Nguồn: Từ điển Anh–Việt (Wiktionary, CC BY-SA 4.0)"
									: "Nguồn: Từ điển Anh–Anh"}
						</p>
					)}
				</div>
				<div className="flex shrink-0 items-center gap-1">
					<button
						type="button"
						data-testid="dictionary-pronounce-btn"
						aria-label={`Nghe phát âm từ ${request.word}`}
						onClick={handlePronounce}
						className="inline-flex size-7 items-center justify-center rounded-md border border-input bg-background text-foreground hover:bg-accent focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
					>
						<Volume2 aria-hidden="true" className="size-3.5" />
					</button>
					<button
						type="button"
						aria-label="Đóng từ điển nhanh"
						onClick={() => onClose("dismiss")}
						className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
					>
						<X aria-hidden="true" className="size-3.5" />
					</button>
				</div>
			</div>

			<div className="flex-1 space-y-2.5 overflow-y-auto px-3.5 py-3 text-sm">
				{state.status === "loading" && (
					<div
						data-testid="dictionary-loading"
						className="flex items-center gap-2 py-4 text-muted-foreground text-xs"
					>
						<Loader2 aria-hidden="true" className="size-4 animate-spin" />
						<span>Đang tra từ “{state.word}”…</span>
					</div>
				)}

				{state.status === "unavailable" && (
					<p role="status" className="py-2 text-muted-foreground text-xs">
						{state.message}
					</p>
				)}

				{state.status === "error" && (
					<div
						role="alert"
						data-testid="dictionary-error"
						className="space-y-2 rounded-md border border-destructive/30 bg-destructive-soft/50 p-2.5 text-xs"
					>
						<p className="text-destructive">{state.message}</p>
						{!state.isRateLimit && (
							<button
								type="button"
								onClick={() => setRetryNonce((n) => n + 1)}
								className="inline-flex items-center gap-1 rounded border border-input bg-background px-2 py-1 font-medium text-foreground text-xs hover:bg-accent"
							>
								<RefreshCw aria-hidden="true" className="size-3" />
								Thử lại
							</button>
						)}
					</div>
				)}

				{state.status === "loaded" && !state.data.found && (
					<p
						data-testid="dictionary-not-found"
						className="py-2 text-muted-foreground text-xs"
					>
						Không tìm thấy mục từ cho “{state.data.word}”.
					</p>
				)}

				{state.status === "loaded" && state.data.found && (
					<>
						{shouldShowStandaloneTranslation(state.data) && (
							<div
								data-testid="dictionary-translation-summary"
								className="rounded-md border border-primary/25 bg-primary/5 px-2.5 py-1.5"
							>
								<p className="font-medium text-foreground text-sm">
									{state.data.translation}
								</p>
							</div>
						)}

						{state.data.meanings.map((meaning, mIdx) => (
							<div
								key={`${meaning.partOfSpeech}-${mIdx}`}
								className="space-y-1"
							>
								{meaning.partOfSpeech && (
									<p className="font-mono font-semibold text-[11px] text-primary uppercase tracking-wide">
										{meaning.partOfSpeech}
									</p>
								)}
								<ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed">
									{meaning.definitions.map((def, dIdx) => (
										<li key={`${mIdx}-${dIdx}`}>
											<span className="text-foreground">{def.definition}</span>
											{def.example && (
												<p className="mt-0.5 text-muted-foreground italic">
													“{def.example}”
												</p>
											)}
										</li>
									))}
								</ul>
							</div>
						))}

						{state.data.examples.length > 0 &&
							(state.data.meanings.length === 0 ||
								state.data.examples.some((ex) => Boolean(ex.vi))) && (
								<div
									data-testid="dictionary-examples"
									className="space-y-1 border-border border-t pt-2 text-xs"
								>
									{state.data.examples.map((ex) => (
										<p key={ex.en} className="text-muted-foreground italic">
											“{ex.en}”
											{ex.vi ? (
												<span className="not-italic"> — {ex.vi}</span>
											) : null}
										</p>
									))}
								</div>
							)}
					</>
				)}
			</div>

			<div className="border-border border-t bg-muted/30 px-3.5 py-2">
				<label
					htmlFor={toggleId}
					className="flex cursor-pointer select-none items-center gap-2 text-muted-foreground text-xs"
				>
					<input
						id={toggleId}
						type="checkbox"
						data-testid="dictionary-pause-audio-toggle"
						checked={pauseQuizAudioOnPronounce}
						onChange={(e) => setPauseQuizAudioOnPronounce(e.target.checked)}
						className="size-3.5 rounded accent-primary"
					/>
					<span>Tạm dừng bài nghe khi nghe từ</span>
				</label>
			</div>
		</div>,
		portalRoot,
	);
}

export interface QuickDictionaryStatusControlProps {
	policy: QuickDictionaryPolicy;
	lockedReason?: string;
	onLookupWord?: (word: string, anchorRect?: DOMRect | null) => void;
	className?: string;
}

/**
 * Điều khiển Quick Dictionary gắn trên sticky toolbar hoặc PlacementTestRunner:
 * - `enabled`: ô tra từ nhanh gọn (gõ từ + Enter hoặc chọn từ trên văn bản).
 * - `locked_exam`: badge khóa kèm tooltip giải thích rõ lý do, không gọi API.
 */
export function QuickDictionaryStatusControl({
	policy,
	lockedReason = QUICK_DICTIONARY_LOCKED_REASON_TIMED,
	onLookupWord,
	className,
}: QuickDictionaryStatusControlProps) {
	const reasonId = useId();
	const [query, setQuery] = useState("");
	const formRef = useRef<HTMLFormElement>(null);

	if (policy === "locked_exam") {
		return (
			<TooltipProvider delay={0}>
				<Tooltip>
					<TooltipTrigger
						render={
							<button
								type="button"
								data-testid="quick-dictionary-locked"
								aria-disabled="true"
								aria-describedby={reasonId}
								onClick={(e) => e.preventDefault()}
								className={cn(
									"inline-flex cursor-not-allowed items-center gap-1.5 rounded-md border border-border bg-muted px-2 py-1 font-medium text-muted-foreground text-xs focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
									className,
								)}
							/>
						}
					>
						<Lock aria-hidden="true" className="size-3.5 shrink-0" />
						<span>Từ điển đã khóa</span>
					</TooltipTrigger>
					<TooltipContent
						side="bottom"
						align="end"
						className="max-w-xs rounded-md text-xs"
					>
						{lockedReason}
					</TooltipContent>
				</Tooltip>
				<span id={reasonId} className="sr-only">
					{lockedReason}
				</span>
			</TooltipProvider>
		);
	}

	const handleSubmit = (e: FormEvent) => {
		e.preventDefault();
		const normalized = normalizeDictionaryWord(query);
		if (!normalized || !onLookupWord) return;
		const rect = formRef.current?.getBoundingClientRect() ?? null;
		onLookupWord(normalized, rect);
	};

	return (
		<form
			ref={formRef}
			onSubmit={handleSubmit}
			data-testid="quick-dictionary-search-form"
			className={cn("inline-flex items-center gap-1", className)}
		>
			<div className="relative flex items-center">
				<Search
					aria-hidden="true"
					className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground"
				/>
				<input
					type="search"
					value={query}
					maxLength={64}
					onChange={(e) => setQuery(e.target.value)}
					placeholder="Tra từ nhanh…"
					aria-label="Tra từ điển nhanh"
					data-testid="quick-dictionary-input"
					className="h-7 w-32 rounded-md border border-input bg-background pr-2 pl-7 text-foreground text-xs placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none sm:w-40"
				/>
			</div>
			<button
				type="submit"
				data-testid="quick-dictionary-submit"
				disabled={normalizeDictionaryWord(query) === null}
				className="inline-flex h-7 items-center gap-1 rounded-md border border-input bg-background px-2 font-medium text-foreground text-xs hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
			>
				<BookOpen aria-hidden="true" className="size-3.5" />
				<span>Tra từ</span>
			</button>
		</form>
	);
}
