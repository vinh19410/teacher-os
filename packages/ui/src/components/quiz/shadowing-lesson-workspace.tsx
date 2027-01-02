import {
	commitShadowingAttempt,
	commitShadowingSelfAssessment,
	readShadowingTiming,
	type ShadowingProgressSummary,
	type ShadowingSentenceProgress,
	shadowingPassScore,
	summarizeShadowingProgress,
	tokenizeShadowingSentence,
} from "@teacher-os/api/lib/shadowing";
import { readShadowingVerdicts } from "@teacher-os/api/lib/shadowing-phonetic";
import { BackButton } from "@teacher-os/ui/components/back-button";
import { Button } from "@teacher-os/ui/components/button";
import { Input } from "@teacher-os/ui/components/input";
import {
	type QuickDictionaryCloseReason,
	type QuickDictionaryLookupFn,
	QuickDictionaryPopover,
	type QuickDictionaryPopoverRequest,
} from "@teacher-os/ui/components/quiz/quick-dictionary-popover";
import {
	ShadowingIpaToggle,
	ShadowingTranslationToggle,
	shadowingToggleClassName,
} from "@teacher-os/ui/components/quiz/shadowing-ipa-toggle";
import { ShadowingLessonMedia } from "@teacher-os/ui/components/quiz/shadowing-lesson-media";
import { ShadowingPlaybackOptions } from "@teacher-os/ui/components/quiz/shadowing-playback-options";
import { ShadowingScoringStatus } from "@teacher-os/ui/components/quiz/shadowing-scoring-status";
import { ShadowingSentenceList } from "@teacher-os/ui/components/quiz/shadowing-sentence-list";
import {
	ShadowingSentenceWords,
	type ShadowingWordLookup,
	sentenceIpa,
} from "@teacher-os/ui/components/quiz/shadowing-sentence-words";
import {
	ShadowingShortcutsDialog,
	ShortcutKey,
} from "@teacher-os/ui/components/quiz/shadowing-shortcuts-dialog";
import { ShadowingSummaryPanel } from "@teacher-os/ui/components/quiz/shadowing-summary-panel";
import { ShadowingVerdictNotes } from "@teacher-os/ui/components/quiz/shadowing-verdicts";
import { ShadowingVideoPanel } from "@teacher-os/ui/components/quiz/shadowing-video-panel";
import {
	type ShadowingTabSource,
	ShadowingViewTabs,
	type ShadowingWorkspaceView,
} from "@teacher-os/ui/components/quiz/shadowing-view-tabs";
import { ShadowingWatchPanel } from "@teacher-os/ui/components/quiz/shadowing-watch-panel";
import {
	type ShadowingModelRequest,
	useShadowingSegment,
} from "@teacher-os/ui/components/quiz/use-shadowing-segment";
import { useShadowingSettings } from "@teacher-os/ui/components/quiz/use-shadowing-settings";
import { useShadowingSpeech } from "@teacher-os/ui/components/quiz/use-shadowing-speech";
import { useShadowingTranslation } from "@teacher-os/ui/components/quiz/use-shadowing-translation";
import { useShadowingWatch } from "@teacher-os/ui/components/quiz/use-shadowing-watch";
import { useEnglishIpa } from "@teacher-os/ui/hooks/use-english-ipa";
import { useStoredFlag } from "@teacher-os/ui/hooks/use-stored-flag";
import { stopAllAppAudio } from "@teacher-os/ui/lib/audio-playback-coordinator";
import type { ShadowingRecognizer } from "@teacher-os/ui/lib/shadowing-recognizer";
import {
	normalizeShortcutKey,
	SHADOWING_ACTIONS,
	type ShadowingAction,
	type ShadowingSettings,
} from "@teacher-os/ui/lib/shadowing-settings";
import { cn } from "@teacher-os/ui/lib/utils";
import {
	AlertTriangle,
	ArrowLeft,
	ArrowRight,
	BarChart3,
	Check,
	Eye,
	EyeOff,
	Headphones,
	Keyboard,
	Maximize2,
	Mic,
	RotateCcw,
	Square,
	Volume2,
} from "lucide-react";
import type { MouseEvent, ReactNode, SyntheticEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export interface ShadowingSentenceItem {
	stem: string;
	translation?: string | null;
	/** Mốc của câu trong video và MP3 của bài; vắng mặt thì câu dùng giọng máy. */
	startMs?: number;
	endMs?: number;
}

export type ShadowingWorkspaceMode = "take" | "review";
export type { ShadowingWorkspaceView };

export interface ShadowingLessonWorkspaceProps {
	mode: ShadowingWorkspaceMode;
	title: string;
	hideTitle?: boolean;
	level?: string | null;
	intro?: string | null;
	sentences: ReadonlyArray<ShadowingSentenceItem>;
	progressByIndex: Readonly<
		Record<number, ShadowingSentenceProgress | undefined>
	>;
	onCommitProgress: (index: number, next: ShadowingSentenceProgress) => void;
	onResetProgress: () => void;
	initialSentenceIndex?: number;
	initialView?: ShadowingWorkspaceView;
	/** Bản xem trước: nút ghi âm vẫn hiện như học viên, bấm vào gọi hàm này thay vì mở micro. */
	onRecordAttempt?: () => void;
	/** Nhận diện dự phòng cho trình duyệt không có hoặc chặn nhận dạng giọng nói. */
	recognizer?: ShadowingRecognizer | null;
	/** Báo khi có lượt đang chấm, để nơi gọi chưa cho nộp bài. */
	onScoringChange?: (scoring: boolean) => void;
	shortcutsDisabled?: boolean;
	/** Cho phép bấm vào từ để tra nghĩa; bỏ trống khi từ điển bị khóa. */
	dictionary?: {
		lookupWord: QuickDictionaryLookupFn;
		resolveAudioUrl?: (audioPath: string) => string;
	};
	/** Video YouTube gốc của bài; chỉ dùng cho câu có mốc. */
	youtubeId?: string | null;
	hasAudio?: boolean;
	audioSrc?: string | null;
	audioLoading?: boolean;
	audioError?: string | null;
	onRetryAudio?: () => void;
	onAudioError?: (event: SyntheticEvent<HTMLAudioElement>) => void;
	audioCrossOrigin?: "anonymous" | "use-credentials";
	transcript?: string | null;
	savingNotice?: ReactNode;
	summaryActions?: ReactNode;
	headerActions?: ReactNode;
	onBack?: () => void;
	className?: string;
}

function isInteractiveShortcutTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	if (target.isContentEditable) return true;
	const tag = target.tagName;
	if (
		tag === "INPUT" ||
		tag === "TEXTAREA" ||
		tag === "SELECT" ||
		tag === "BUTTON" ||
		tag === "A"
	) {
		return true;
	}
	return (
		target.closest(
			"button, a, input, textarea, select, [role='button'], [role='menuitem'], [role='tab'], [role='switch'], [role='checkbox'], [role='radio'], [role='slider'], audio, video",
		) !== null
	);
}

/** Modal đang chứa bài («Làm thử»): lớp nổi phải gắn vào trong nó. */
function enclosingModal(element: HTMLElement | null): HTMLElement | null {
	return (
		element?.closest<HTMLElement>('[role="dialog"][aria-modal="true"]') ?? null
	);
}

/** Bài vừa tự sang câu chưa tới mức này thì cú bấm chấm điểm là dành cho câu trước. */
const ASSESS_GUARD_MS = 500;

function clampIndex(index: number, length: number): number {
	if (length <= 0) return 0;
	if (!Number.isFinite(index) || index < 0) return 0;
	if (index >= length) return length - 1;
	return index;
}

function StatusPill({ progress }: { progress?: ShadowingSentenceProgress }) {
	if (!progress || progress.status === "todo") {
		return (
			<span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 font-medium text-muted-foreground text-xs">
				<span
					className="size-1.5 rounded-full bg-muted-foreground/60"
					aria-hidden="true"
				/>
				Chưa luyện
			</span>
		);
	}
	if (progress.status === "pass") {
		const label =
			progress.best !== null ? `Đạt · ${progress.best}%` : "Đạt · Tự đánh giá";
		return (
			<span className="inline-flex items-center gap-1.5 rounded-full border border-verdict-correct/30 bg-verdict-correct-soft px-2.5 py-0.5 font-medium text-verdict-correct text-xs">
				<Check className="size-3" aria-hidden="true" />
				{label}
			</span>
		);
	}
	const label =
		progress.best !== null ? `Cần luyện · ${progress.best}%` : "Cần luyện thêm";
	return (
		<span className="inline-flex items-center gap-1.5 rounded-full border border-warn/30 bg-warn-soft px-2.5 py-0.5 font-medium text-foreground text-xs">
			<AlertTriangle className="size-3 text-warn" aria-hidden="true" />
			{label}
		</span>
	);
}

function ResetConfirmDialog({
	open,
	onConfirm,
	onCancel,
}: {
	open: boolean;
	onConfirm: () => void;
	onCancel: () => void;
}) {
	const cancelBtnRef = useRef<HTMLButtonElement>(null);
	const dialogRef = useRef<HTMLDivElement>(null);
	const onCancelRef = useRef(onCancel);
	onCancelRef.current = onCancel;

	useEffect(() => {
		if (!open) return;
		const previousFocus =
			document.activeElement instanceof HTMLElement
				? document.activeElement
				: null;
		cancelBtnRef.current?.focus();
		const handleKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				onCancelRef.current();
				return;
			}
			if (event.key !== "Tab" || !dialogRef.current) return;
			const focusables = Array.from(
				dialogRef.current.querySelectorAll<HTMLElement>(
					"button:not([disabled]), [tabindex]:not([tabindex='-1'])",
				),
			);
			if (focusables.length === 0) return;
			const first = focusables[0];
			const last = focusables[focusables.length - 1];
			const active = document.activeElement;
			if (
				event.shiftKey &&
				(active === first || !dialogRef.current.contains(active))
			) {
				event.preventDefault();
				last?.focus();
			} else if (
				!event.shiftKey &&
				(active === last || !dialogRef.current.contains(active))
			) {
				event.preventDefault();
				first?.focus();
			}
		};
		document.addEventListener("keydown", handleKey);
		return () => {
			document.removeEventListener("keydown", handleKey);
			if (previousFocus && document.contains(previousFocus)) {
				previousFocus.focus();
			}
		};
	}, [open]);

	if (!open) return null;

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
			<div
				ref={dialogRef}
				role="alertdialog"
				aria-modal="true"
				aria-labelledby="shadowing-reset-title"
				aria-describedby="shadowing-reset-desc"
				className="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-6 shadow-lg"
			>
				<div className="space-y-2">
					<h3
						id="shadowing-reset-title"
						className="font-semibold text-base text-foreground"
					>
						Xóa toàn bộ tiến độ bài shadowing?
					</h3>
					<p
						id="shadowing-reset-desc"
						className="text-muted-foreground text-sm leading-relaxed"
					>
						Điểm từng câu, lượt tự đánh giá và bản ghi tạm trên trình duyệt sẽ
						bị xóa. Hành động này sẽ lưu ngay vào lượt làm bài hiện tại.
					</p>
				</div>
				<div className="flex flex-wrap justify-end gap-2">
					<Button
						ref={cancelBtnRef}
						type="button"
						variant="outline"
						size="sm"
						onClick={onCancel}
					>
						Hủy
					</Button>
					<Button
						type="button"
						variant="destructive"
						size="sm"
						onClick={onConfirm}
					>
						Xóa tiến độ
					</Button>
				</div>
			</div>
		</div>
	);
}

/**
 * Interactive shadowing workspace shared across student take, student review,
 * and teacher study-pack preview.
 */
export function ShadowingLessonWorkspace({
	mode,
	title,
	hideTitle = false,
	level,
	intro,
	sentences,
	progressByIndex,
	onCommitProgress,
	onResetProgress,
	initialSentenceIndex = 0,
	initialView = "practice",
	onRecordAttempt,
	recognizer = null,
	onScoringChange,
	shortcutsDisabled = false,
	dictionary,
	youtubeId = null,
	hasAudio = false,
	audioSrc,
	audioLoading = false,
	audioError,
	onRetryAudio,
	onAudioError,
	audioCrossOrigin,
	transcript,
	savingNotice,
	summaryActions,
	headerActions,
	onBack,
	className,
}: ShadowingLessonWorkspaceProps) {
	const [currentIdx, setCurrentIdx] = useState(() =>
		clampIndex(initialSentenceIndex, sentences.length),
	);
	const [chosenView, setView] = useState<ShadowingWorkspaceView>(initialView);
	const [settings, updateSettings] = useShadowingSettings();
	const { rate, loops, autoStop, keys } = settings;
	const [shortcutsOpen, setShortcutsOpen] = useState(false);
	const [translationShown, setTranslationShown] = useShadowingTranslation();
	const [showTyped, setShowTyped] = useState(false);
	const [typedInput, setTypedInput] = useState("");
	/** Có chữ chưa bấm «Chấm thử». */
	const [typedPending, setTypedPending] = useState(false);
	const [showLessonAudio, setShowLessonAudio] = useState(false);
	const [confirmResetOpen, setConfirmResetOpen] = useState(false);

	const hasTimings = useMemo(
		() => sentences.some((item) => readShadowingTiming(item) !== null),
		[sentences],
	);
	const videoId = hasTimings ? youtubeId : null;
	const view = chosenView === "watch" && !videoId ? "practice" : chosenView;

	const [transcriptHidden, setTranscriptHidden] = useStoredFlag(
		"shadowing-transcript-hidden",
		false,
	);
	const [videoLarge, setVideoLarge] = useStoredFlag(
		"shadowing-video-large",
		false,
	);
	const [showIpa, setShowIpa] = useStoredFlag("shadowing-ipa-sentence", true);
	const [showListIpa, setShowListIpa] = useStoredFlag(
		"shadowing-ipa-list",
		false,
	);
	const ipa = useEnglishIpa(
		view !== "summary" &&
			sentences.length > 0 &&
			(showIpa ||
				showListIpa ||
				// Kết quả mở lại có từ gần đúng: cần phiên âm để nói vì sao.
				progressByIndex[currentIdx]?.last?.verdicts?.includes("s") === true),
	);
	const [wordRequest, setWordRequest] =
		useState<QuickDictionaryPopoverRequest | null>(null);
	const [wordPortal, setWordPortal] = useState<HTMLElement | null>(null);
	const openedWordRef = useRef<ShadowingWordLookup | null>(null);

	const workspaceRef = useRef<HTMLDivElement>(null);
	const typedFormRef = useRef<HTMLFormElement>(null);
	const openedTypedRef = useRef(false);
	/**
	 * Câu đang luyện, đi trước state: bài tự sang câu rồi người học bấm phím ngay
	 * thì phải trúng câu mới, dù trang chưa kịp vẽ lại.
	 */
	const currentIdxRef = useRef(currentIdx);
	const goToIndex = useCallback((index: number) => {
		currentIdxRef.current = index;
		setCurrentIdx(index);
	}, []);
	const focusWorkspace = useCallback(
		() => workspaceRef.current?.focus({ preventScroll: true }),
		[],
	);
	/** Lúc bài tự sang câu gần nhất, và chỗ đang giữ focus khi đó. */
	const advancedRef = useRef<{ at: number; focused: Element | null }>({
		at: 0,
		focused: null,
	});
	const fullAudioRef = useRef<HTMLAudioElement>(null);
	const progressByIndexRef = useRef(progressByIndex);
	progressByIndexRef.current = progressByIndex;
	const onCommitProgressRef = useRef(onCommitProgress);
	onCommitProgressRef.current = onCommitProgress;

	useEffect(() => {
		goToIndex(clampIndex(currentIdxRef.current, sentences.length));
	}, [goToIndex, sentences.length]);

	const pauseFullAudio = useCallback(() => {
		const el = fullAudioRef.current;
		if (el && !el.paused) {
			el.pause();
		}
	}, []);

	const speech = useShadowingSpeech({
		disabled: confirmResetOpen,
		disableMicrophone: onRecordAttempt !== undefined,
		onBeforeAudioStart: pauseFullAudio,
		ipa,
		recognizer,
		onScored: ({ sentenceIndex, ...attempt }) => {
			const prev = progressByIndexRef.current[sentenceIndex] ?? null;
			const next = commitShadowingAttempt(prev, attempt);
			// Hai lượt có thể xong liền nhau trước khi React vẽ lại.
			progressByIndexRef.current = {
				...progressByIndexRef.current,
				[sentenceIndex]: next,
			};
			onCommitProgressRef.current(sentenceIndex, next);
		},
	});

	const {
		speaking,
		activeWordIndex,
		recPhase,
		liveTranscript,
		micNotice,
		setMicNotice,
		needsSelfAssess,
		setNeedsSelfAssess,
		audioUrls,
		hasTTS,
		speakSentence,
		setSpeechRate,
		stopSpeaking,
		canPlayModel,
		startRecording,
		stopRecording,
		abortRecording,
		playRecording,
		resetSentenceTransient,
		revokeAllAudioUrls,
		scoring,
		discardAttempts,
	} = speech;
	const isScoring = scoring.job !== null;
	const hasPendingAttempt = isScoring || recPhase === "scoring";
	const onScoringChangeRef = useRef(onScoringChange);
	onScoringChangeRef.current = onScoringChange;
	useEffect(() => {
		if (!hasPendingAttempt) return;
		onScoringChangeRef.current?.(true);
		return () => onScoringChangeRef.current?.(false);
	}, [hasPendingAttempt]);

	const requestFor = (index: number): ShadowingModelRequest | null => {
		const sentence = sentences[index];
		return sentence
			? {
					text: sentence.stem,
					timing: readShadowingTiming(sentence),
					rate,
					loops,
				}
			: null;
	};
	const clearSentenceUi = useCallback(() => {
		setWordRequest(null);
		resetSentenceTransient();
		setShowTyped(false);
		setTypedInput("");
		setTypedPending(false);
	}, [resetSentenceTransient]);
	/** Người học còn việc dở ở câu này: bài không được tự sang câu khác. */
	const busyWithSentence = () =>
		needsSelfAssess ||
		scoring.job?.sentenceIndex === currentIdxRef.current ||
		(showTyped && typedPending && typedInput.trim() !== "") ||
		typedFormRef.current?.contains(document.activeElement) === true;
	const segment = useShadowingSegment({
		youtubeId: videoId,
		audioSrc: hasTimings ? (audioSrc ?? null) : null,
		hasSpeech: hasTTS,
		canPlay: canPlayModel,
		rate: view === "watch" ? 1 : rate,
		speak: speakSentence,
		captionsOff: transcriptHidden,
		next: (playable) => {
			if (
				autoStop ||
				view !== "practice" ||
				shortcutsDisabled ||
				confirmResetOpen ||
				shortcutsOpen ||
				busyWithSentence()
			) {
				return null;
			}
			const index = sentences.findIndex(
				(item, at) =>
					at > currentIdxRef.current && playable(readShadowingTiming(item)),
			);
			const request = requestFor(index);
			if (request) {
				const focused = document.activeElement;
				advancedRef.current = {
					at: Date.now(),
					focused: workspaceRef.current?.contains(focused) ? focused : null,
				};
				clearSentenceUi();
				goToIndex(index);
			}
			return request;
		},
		workspaceRef,
	});
	const { hasOriginal, play: playModel, stop: stopSegment } = segment;
	const modelPlaying = speaking || segment.playing;
	const watch = useShadowingWatch({
		active: view === "watch",
		sentences,
		currentIdxRef,
		onIndexChange: goToIndex,
		segment,
	});

	// Hộp thoại nộp bài hay thoát che mất nút dừng, mà video xem liền thì không tự hết câu.
	useEffect(() => {
		if (confirmResetOpen || view === "summary") {
			stopSegment();
			stopSpeaking();
		} else if (view === "watch" && shortcutsDisabled) {
			// Hộp thoại nộp bài hay thoát che mất nút dừng, mà video xem liền thì không tự hết câu.
			stopSegment();
		}
	}, [confirmResetOpen, shortcutsDisabled, stopSegment, stopSpeaking, view]);

	const openWord = (lookup: ShadowingWordLookup) => {
		stopSegment();
		stopSpeaking();
		stopAllAppAudio();
		if (!ipa.lookup) ipa.load();
		openedWordRef.current = lookup;
		setWordPortal(enclosingModal(workspaceRef.current));
		setWordRequest((prev) => ({
			word: lookup.word,
			anchorRect: lookup.button.getBoundingClientRect(),
			seq: (prev?.seq ?? 0) + 1,
		}));
	};
	const closeWord = useCallback((reason: QuickDictionaryCloseReason) => {
		setWordRequest(null);
		if (reason === "outside") return;
		// Mở bằng chuột thì trả focus về khung bài, để Space vẫn là «Nghe mẫu»
		// chứ không mở lại từ vừa đóng.
		const opened = openedWordRef.current;
		const target =
			opened?.byKeyboard && opened.button.isConnected
				? opened.button
				: workspaceRef.current;
		target?.focus({ preventScroll: true });
	}, []);
	// Bấm vào video không để lại sự kiện nào trên trang: chỉ biết khi video chạy.
	const originalPlaying = segment.playing;
	// Bàn phím tới được mọi nút khi popover còn mở, mà không có cú bấm ra ngoài.
	const leftWords =
		view !== "practice" || recPhase !== "idle" || confirmResetOpen;
	useEffect(() => {
		if (originalPlaying || leftWords) setWordRequest(null);
	}, [originalPlaying, leftWords]);
	const openedRaw = openedWordRef.current?.raw;
	const wordIpa =
		wordRequest && openedRaw ? ipa.lookup?.(openedRaw) : undefined;

	useEffect(() => {
		if (micNotice?.openTyped) {
			setShowTyped(true);
		}
	}, [micNotice]);

	// Nút đang đứng có thể mất theo câu cũ: giữ focus trong bài.
	// biome-ignore lint/correctness/useExhaustiveDependencies: chạy lại khi câu đổi
	useEffect(() => {
		const { focused } = advancedRef.current;
		advancedRef.current.focused = null;
		if (focused && !focused.isConnected) focusWorkspace();
	}, [currentIdx, focusWorkspace]);

	// Người học mở ô gõ là sắp gõ. Focus nằm trong ô thì bài cũng không tự sang câu
	// và đóng nó. Ô tự mở khi micro hỏng thì không giành focus.
	useEffect(() => {
		if (showTyped && openedTypedRef.current) {
			typedFormRef.current?.querySelector("input")?.focus();
		}
		openedTypedRef.current = false;
	}, [showTyped]);

	const resetSentenceUi = useCallback(() => {
		stopSegment();
		clearSentenceUi();
	}, [clearSentenceUi, stopSegment]);

	/**
	 * Bấm chuột xong thì phím tắt chạy tiếp. Để focus ở lại thì Space bấm lại nút
	 * đó: bài đã chạy sang câu 7 vẫn nhảy về câu vừa chọn.
	 */
	const focusAfterClick = ({ target, detail }: MouseEvent<HTMLElement>) => {
		if (detail === 0 || !(target instanceof Element)) return;
		const button = target.closest("button");
		// Nút mở ô gõ, bảng phím hay từ điển: thứ vừa mở mới là nơi nhận focus.
		if (button && !button.matches("[aria-expanded], [aria-haspopup]")) {
			focusWorkspace();
		}
	};
	/** Mọi lần đổi tab đi qua đây, để không tiếng nào hay ô gõ dở nào lọt sang tab khác. */
	const changeView = (next: ShadowingWorkspaceView, play = false) => {
		if (next === view) return;
		if (view === "watch") {
			// Lượt chấm dở lúc vào «Xem» có thể vừa để lại lời nhắc của câu cũ.
			resetSentenceUi();
			// Lời nhắc về lượt hỏng ở «Xem» ghi rõ số câu, nên vẫn đúng ở đây.
			if (micNotice?.elsewhere) setMicNotice(micNotice);
			segment.setRate(rate);
		}
		if (next === "watch") {
			resetSentenceUi();
			pauseFullAudio();
			segment.setRate(1);
			watch.enter(play);
		}
		setView(next);
	};
	const handleTabSelect = (
		next: ShadowingWorkspaceView,
		source: ShadowingTabSource,
	) => {
		if (next === "watch" && view === "watch") {
			if (source === "press" || !segment.playing) watch.toggle();
		} else {
			changeView(next, source !== "move");
		}
		if (next !== "summary" && source === "pointer") focusWorkspace();
	};

	const selectSentence = (nextIdx: number) => {
		const bounded = clampIndex(nextIdx, sentences.length);
		resetSentenceUi();
		goToIndex(bounded);
		const request = requestFor(bounded);
		if (request?.timing && hasOriginal) playModel(request);
	};

	const summary: ShadowingProgressSummary = useMemo(
		() => summarizeShadowingProgress(sentences.length, progressByIndex),
		[sentences.length, progressByIndex],
	);

	const currentSentence = sentences[currentIdx];
	const currentProgress = progressByIndex[currentIdx];

	const tokens = useMemo(
		() =>
			currentSentence ? tokenizeShadowingSentence(currentSentence.stem) : [],
		[currentSentence],
	);

	const listIpa = useMemo(() => {
		const lookup = showListIpa ? ipa.lookup : null;
		if (!lookup) return null;
		return sentences.map((item) =>
			sentenceIpa(tokenizeShadowingSentence(item.stem), lookup),
		);
	}, [ipa.lookup, sentences, showListIpa]);

	const verdictView = useMemo(
		() =>
			currentSentence
				? readShadowingVerdicts(
						currentSentence.stem,
						currentProgress,
						ipa.lookup,
					)
				: null,
		[currentSentence, currentProgress, ipa.lookup],
	);

	const currentPassScore = currentProgress
		? shadowingPassScore(currentProgress)
		: null;

	const currentTranslation = translationShown
		? currentSentence?.translation?.trim()
		: "";
	const isLastSentence = currentIdx >= sentences.length - 1;
	const recordingUrl = audioUrls[currentIdx];
	const completionPercent =
		sentences.length > 0
			? Math.round((summary.practicedCount / sentences.length) * 100)
			: 0;

	const stopModel = () => {
		stopSegment();
		stopSpeaking();
	};

	const handleReplay = () => {
		const request = requestFor(currentIdxRef.current);
		if (!request) return;
		stopModel();
		playModel(request);
	};

	const handleToggleSpeak = () => {
		if (modelPlaying) stopModel();
		else handleReplay();
	};

	const handleToggleRecord = () => {
		const index = currentIdxRef.current;
		const sentence = sentences[index];
		if (!sentence) return;
		if (recPhase === "recording") {
			stopRecording(sentence.stem);
			return;
		}
		if (recPhase !== "idle" || isScoring) return;
		stopModel();
		if (onRecordAttempt) {
			onRecordAttempt();
			return;
		}
		if (!ipa.lookup) ipa.load();
		void startRecording(index, sentence.stem);
	};

	const handlePlayRecording = () => {
		const index = currentIdxRef.current;
		if (recPhase !== "idle") return;
		if (!audioUrls[index]) {
			setMicNotice({ message: "Bạn chưa ghi âm câu này." });
			return;
		}
		stopModel();
		playRecording(index);
	};

	const changeSettings = (patch: Partial<ShadowingSettings>) => {
		updateSettings(patch);
		if (patch.rate !== undefined) {
			segment.setRate(patch.rate);
			setSpeechRate(patch.rate);
		}
	};

	const handleTypedSubmit = (event: React.FormEvent) => {
		event.preventDefault();
		if (!currentSentence) return;
		const trimmed = typedInput.trim();
		if (!trimmed) return;
		scoring.submit(
			{
				sentenceIndex: currentIdx,
				targetSentence: currentSentence.stem,
				mode: "typed",
			},
			[trimmed],
		);
		setTypedPending(false);
	};

	const handleSelfAssess = (passed: boolean) => {
		if (Date.now() - advancedRef.current.at < ASSESS_GUARD_MS) return;
		// Đã tự đánh giá thì điểm máy của chính câu này không còn cần nữa.
		if (scoring.job?.sentenceIndex === currentIdx) scoring.cancel();
		const next = commitShadowingSelfAssessment(currentProgress ?? null, passed);
		onCommitProgress(currentIdx, next);
		setNeedsSelfAssess(false);
		scoring.dismissOffer();
	};

	const executeReset = useCallback(() => {
		discardAttempts();
		resetSentenceUi();
		revokeAllAudioUrls();
		setConfirmResetOpen(false);
		setView("practice");
		goToIndex(0);
		onResetProgress();
	}, [
		discardAttempts,
		goToIndex,
		onResetProgress,
		resetSentenceUi,
		revokeAllAudioUrls,
	]);

	const handleResetClick = () => {
		if (mode === "take") {
			setConfirmResetOpen(true);
			return;
		}
		executeReset();
	};

	const runShortcut: Record<ShadowingAction, () => void> = {
		play: handleToggleSpeak,
		replay: handleReplay,
		record: handleToggleRecord,
		playRecording: handlePlayRecording,
		previous: () => {
			const index = currentIdxRef.current;
			if (index > 0) selectSentence(index - 1);
		},
		next: () => {
			const index = currentIdxRef.current;
			if (index < sentences.length - 1) selectSentence(index + 1);
		},
	};
	/** Ghi âm và nghe lại bản ghi không có ở «Xem». */
	const runWatchShortcut: Partial<typeof runShortcut> = {
		play: watch.toggle,
		replay: watch.replay,
		previous: () => watch.step(-1),
		next: () => watch.step(1),
	};
	const handleShortcut = (event: KeyboardEvent) => {
		if (view === "summary" || event.isComposing) return;
		if (event.metaKey || event.ctrlKey || event.altKey) return;
		// Bài có thể nằm trong lớp phủ xem trước (cũng là aria-modal): chỉ
		// nhường phím cho modal khác đang mở.
		const blockedByOtherModal = Array.from(
			document.querySelectorAll("[aria-modal='true']"),
		).some((modal) => !modal.contains(workspaceRef.current));
		if (blockedByOtherModal) return;
		if (isInteractiveShortcutTarget(event.target)) return;
		const key = normalizeShortcutKey(event.key);
		const action = SHADOWING_ACTIONS.find((name) => keys[name] === key);
		const run =
			action && (view === "watch" ? runWatchShortcut : runShortcut)[action];
		if (!run) return;
		event.preventDefault();
		// Giữ phím lâu không được phát hay ghi âm liên tục; chỉ bài không có giọng
		// gốc mới lướt qua các câu được, vì ở đó đổi câu không phát gì.
		const moves = action === "previous" || action === "next";
		if (event.repeat && (hasTimings || !moves)) return;
		run();
	};
	const handleShortcutRef = useRef(handleShortcut);
	handleShortcutRef.current = handleShortcut;
	const shortcutsPaused =
		shortcutsDisabled ||
		confirmResetOpen ||
		shortcutsOpen ||
		wordRequest !== null;
	useEffect(() => {
		if (shortcutsPaused) return;
		const onKeyDown = (event: KeyboardEvent) =>
			handleShortcutRef.current(event);
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [shortcutsPaused]);

	if (sentences.length === 0 || !currentSentence) {
		return (
			<div className="rounded-xl border border-border bg-card p-6 text-center text-muted-foreground text-sm">
				Bài shadowing chưa có câu luyện tập nào.
			</div>
		);
	}

	const currentTiming = readShadowingTiming(currentSentence);
	const canHearModel = segment.sourcesFor(currentTiming).length > 0;

	const scoringStatus = (
		<ShadowingScoringStatus
			job={scoring.job}
			offer={scoring.offer}
			currentIndex={currentIdx}
			// Ngoài tab luyện không thấy câu đang mở, hoặc nó chạy theo video.
			named={view !== "practice"}
			onCancel={() => {
				if (view !== "watch" && scoring.job?.sentenceIndex === currentIdx) {
					setNeedsSelfAssess(true);
				}
				scoring.cancel();
				focusWorkspace();
			}}
			onAcceptOffer={() => {
				scoring.acceptOffer();
				focusWorkspace();
			}}
		/>
	);

	/** Ở tab luyện, khung tự đánh giá đã nói thay khi lượt ghi không có thông báo. */
	const notice =
		micNotice ??
		(view === "summary" && needsSelfAssess && !scoring.offer
			? {
					message:
						"Lượt ghi vừa rồi chưa có điểm. Hãy mở lại câu đó để tự đánh giá hoặc ghi lại.",
				}
			: null);
	const noticeBox = notice ? (
		<div
			role="status"
			className="rounded-lg border border-warn/30 bg-warn-soft px-3.5 py-2.5 text-foreground text-xs"
		>
			{/* Ở «Tổng kết» không thấy câu đang mở, nên phải ghi rõ là câu nào. */}
			{view === "summary" && !micNotice?.elsewhere
				? `Câu ${currentIdx + 1}: `
				: null}
			{notice.message}
		</div>
	) : null;
	const watching = view === "watch";
	const hasTranslation = sentences.some((item) => item.translation?.trim());
	const ipaNote =
		showIpa || (showListIpa && ipa.failed) ? (
			<p className="text-muted-foreground text-xs">
				{ipa.failed ? (
					<>
						Chưa tải được phiên âm.{" "}
						<Button
							type="button"
							variant="outline"
							size="xs"
							onClick={() => {
								ipa.load();
								// Nút này biến mất ngay: giữ focus trong bài.
								focusWorkspace();
							}}
						>
							Thử lại
						</Button>
					</>
				) : (
					"Phiên âm giọng Mỹ (CMUdict)"
				)}
			</p>
		) : null;
	const lessonMedia = (
		<ShadowingLessonMedia
			open={showLessonAudio}
			onOpenChange={setShowLessonAudio}
			hasAudio={hasAudio}
			audioRef={fullAudioRef}
			audioSrc={audioSrc}
			audioLoading={audioLoading}
			audioError={audioError}
			onRetryAudio={onRetryAudio}
			audioCrossOrigin={audioCrossOrigin}
			onPlay={() => {
				stopSegment();
				stopSpeaking();
				abortRecording();
			}}
			transcript={transcriptHidden ? "" : (transcript?.trim() ?? "")}
		/>
	);
	const sentenceList = transcriptHidden ? null : (
		<ShadowingSentenceList
			sentences={sentences}
			progressByIndex={progressByIndex}
			practicedCount={summary.practicedCount}
			activeIndex={watching && watch.line !== "spoken" ? -1 : currentIdx}
			onSelect={watching ? watch.select : selectSentence}
			canSelect={watching ? watch.canSelect : undefined}
			translationShown={translationShown}
			onTranslationShownChange={setTranslationShown}
			ipaShown={showListIpa}
			onIpaShownChange={setShowListIpa}
			ipaLines={listIpa}
			className={
				watching
					? "@[760px]/workspace:col-start-2 @[760px]/workspace:row-span-3 @[760px]/workspace:row-start-1"
					: undefined
			}
		/>
	);

	return (
		// biome-ignore lint/a11y/useSemanticElements: khung nhận focus của cả màn luyện, không phải nhóm ô nhập
		<div
			ref={workspaceRef}
			tabIndex={-1}
			role="group"
			aria-label={`Luyện shadowing: ${title}`}
			onKeyDown={(event) => {
				// Đang đứng trên một nút hay ô gõ: Esc đưa về khung bài để phím tắt chạy.
				// Đang ở khung bài thì để yên cho lớp «Làm thử» đóng lại.
				if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
				if (view === "summary" || confirmResetOpen) return;
				if (event.target === event.currentTarget) return;
				event.preventDefault();
				event.stopPropagation();
				focusWorkspace();
			}}
			className={cn(
				"@container/workspace mx-auto w-full max-w-6xl space-y-5 outline-none focus-visible:shadow-none",
				className,
			)}
		>
			{/* Compact Workspace Bar */}
			<header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-xs">
				<div className="flex min-w-0 items-center gap-3">
					{onBack && (
						<BackButton size="compact" onClick={onBack}>
							Quay lại
						</BackButton>
					)}
					<div className="min-w-0">
						<div className="flex flex-wrap items-center gap-2">
							{!hideTitle ? (
								<h2 className="truncate font-semibold text-base text-foreground tracking-tight">
									{title}
								</h2>
							) : null}
							{level?.trim() ? (
								<span className="shrink-0 rounded-md border border-border bg-muted/60 px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
									{level.trim()}
								</span>
							) : null}
						</div>
						{intro ? (
							<p className="truncate text-muted-foreground text-xs">{intro}</p>
						) : null}
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					{savingNotice}
					<ShadowingViewTabs
						view={view}
						canWatch={videoId !== null}
						onSelect={handleTabSelect}
					/>
					{headerActions}
				</div>
			</header>

			{/* Lesson Progress Bar */}
			<div className="flex flex-wrap items-center gap-x-3 gap-y-2.5 px-1">
				<div className="h-1.5 min-w-24 flex-1 overflow-hidden rounded-full bg-muted">
					<div
						className="h-full rounded-full bg-primary transition-[width] duration-300"
						style={{ width: `${completionPercent}%` }}
					/>
				</div>
				<span className="shrink-0 font-mono text-muted-foreground text-xs tabular-nums">
					{summary.practicedCount}/{sentences.length} câu đã luyện (
					{summary.passedCount} đạt)
				</span>
				<div className="ml-auto flex items-center gap-2">
					{view === "practice" && segment.showVideo ? (
						<Button
							type="button"
							variant="outline"
							size="xs"
							aria-pressed={videoLarge}
							onClick={(event) => {
								setVideoLarge(!videoLarge);
								focusAfterClick(event);
							}}
							// Khung hẹp hơn mức này thì video đã rộng hết cỡ.
							className={cn(
								shadowingToggleClassName(videoLarge),
								"@max-[600px]/workspace:hidden",
							)}
						>
							<Maximize2 aria-hidden="true" />
							Video lớn
						</Button>
					) : null}
					<Button
						type="button"
						variant="outline"
						size="xs"
						onClick={(event) => {
							setTranscriptHidden(!transcriptHidden);
							focusAfterClick(event);
						}}
					>
						{transcriptHidden ? (
							<Eye aria-hidden="true" />
						) : (
							<EyeOff aria-hidden="true" />
						)}
						{transcriptHidden ? "Hiện transcript" : "Ẩn transcript"}
					</Button>
				</div>
			</div>

			{/* Nộp bài bị khóa trong lúc chấm, nên nút «Hủy» phải có ở mọi tab. */}
			{view === "practice" ? null : scoringStatus}
			{micNotice?.elsewhere
				? view !== "practice" && noticeBox
				: view === "summary" && needsSelfAssess && noticeBox}

			{/* Video giữ nguyên chỗ trong cây ở mọi tab: dời đi là iframe tải lại. */}
			<div
				className={cn(
					"flex flex-col gap-5",
					watching &&
						!transcriptHidden &&
						"@[760px]/workspace:grid @[760px]/workspace:grid-cols-[minmax(0,1fr)_290px] @[960px]/workspace:grid-cols-[minmax(0,1fr)_360px] @[760px]/workspace:grid-rows-[auto_auto_1fr] @[760px]/workspace:items-start",
				)}
			>
				{videoId ? (
					<ShadowingVideoPanel
						segment={segment}
						youtubeId={videoId}
						title={title}
						fallback={segment.sourcesFor(currentTiming, "video")[0]}
						hidden={view === "summary"}
						size={watching ? "watch" : videoLarge ? "large" : "normal"}
						watching={watching}
					/>
				) : null}
				{hasTimings && audioSrc ? (
					// biome-ignore lint/a11y/useMediaCaption: chữ của câu đang hiện ngay trên màn luyện
					<audio
						ref={segment.audioRef}
						src={audioSrc}
						crossOrigin={audioCrossOrigin}
						onError={onAudioError}
						preload="none"
						className="hidden"
					/>
				) : null}

				{watching ? null : lessonMedia}

				{view === "summary" ? (
					<div
						id="shadowing-panel-summary"
						role="tabpanel"
						aria-labelledby="shadowing-tab-summary"
						className="space-y-5"
					>
						<ShadowingSummaryPanel
							summary={summary}
							progressByIndex={progressByIndex}
							sentences={transcriptHidden ? undefined : sentences}
							onSelectSentence={(idx) => {
								selectSentence(idx);
								changeView("practice");
							}}
							onPracticeWeak={() => {
								const firstWeak = summary.weakIndices[0] ?? 0;
								selectSentence(firstWeak);
								changeView("practice");
							}}
							actions={
								<div className="flex flex-wrap items-center gap-2">
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={() => changeView("practice")}
									>
										Quay lại luyện tập
									</Button>
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={handleResetClick}
									>
										<RotateCcw className="size-3.5" aria-hidden="true" />
										{mode === "take" ? "Xóa tiến độ" : "Làm lại từ đầu"}
									</Button>
									{summaryActions}
								</div>
							}
						/>
					</div>
				) : watching ? (
					// Không tự là một khung: các phần con xếp thẳng vào lưới chung với video.
					// biome-ignore lint/a11y/useKeyWithClickEvents: chỉ trả focus sau cú bấm chuột; bàn phím có Esc ở khung bài
					<div
						id="shadowing-panel-watch"
						role="tabpanel"
						aria-labelledby="shadowing-tab-watch"
						onClick={focusAfterClick}
						className="contents"
					>
						<ShadowingWatchPanel
							playing={segment.playing}
							canPlay={segment.showVideo}
							onToggle={watch.toggle}
							keys={keys}
							transcriptHidden={transcriptHidden}
							position={`Câu ${String(watch.line === "before" ? 0 : currentIdx + 1).padStart(2, "0")}/${String(sentences.length).padStart(2, "0")}`}
							tokens={watch.line === "spoken" ? tokens : null}
							translation={currentTranslation ?? ""}
							showIpa={showIpa}
							onShowIpaChange={setShowIpa}
							lookupIpa={ipa.lookup}
							ipaNote={ipaNote}
						/>
						{sentenceList}
						{lessonMedia}
					</div>
				) : (
					// biome-ignore lint/a11y/useKeyWithClickEvents: chỉ trả focus sau cú bấm chuột; bàn phím có Esc ở khung bài
					<div
						id="shadowing-panel-practice"
						role="tabpanel"
						aria-labelledby="shadowing-tab-practice"
						onClick={focusAfterClick}
						className={cn(
							"grid grid-cols-1 items-start gap-5",
							!transcriptHidden &&
								"@[760px]/workspace:grid-cols-[minmax(0,1fr)_290px] @[960px]/workspace:grid-cols-[minmax(0,1fr)_360px]",
						)}
					>
						{/* Practice Stage */}
						<section className="space-y-5 rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
							{/* Card Meta Row */}
							<div className="flex flex-wrap items-center justify-between gap-2">
								<div className="flex flex-wrap items-center gap-2.5">
									<span
										data-testid="shadowing-sentence-pos"
										className="font-mono font-semibold text-muted-foreground text-xs uppercase tabular-nums tracking-wider"
									>
										Câu {String(currentIdx + 1).padStart(2, "0")}/
										{String(sentences.length).padStart(2, "0")}
									</span>
									<StatusPill progress={currentProgress} />
								</div>

								<div className="flex flex-wrap items-center gap-2">
									<ShadowingIpaToggle
										label="IPA của câu đang luyện"
										pressed={showIpa}
										onChange={setShowIpa}
									/>
									{transcriptHidden && hasTranslation ? (
										<ShadowingTranslationToggle
											pressed={translationShown}
											onChange={setTranslationShown}
										/>
									) : null}
									<Button
										type="button"
										variant="ghost"
										size="xs"
										onClick={handleResetClick}
									>
										<RotateCcw className="size-3.5" aria-hidden="true" />
										{mode === "take" ? "Xóa tiến độ" : "Làm lại từ đầu"}
									</Button>
								</div>
							</div>

							{/* Target Sentence Tokens */}
							<div className="space-y-2.5">
								<ShadowingSentenceWords
									key={currentIdx}
									tokens={tokens}
									activeIndex={speaking ? activeWordIndex : null}
									verdicts={verdictView?.byIndex ?? null}
									showIpa={showIpa}
									lookupIpa={ipa.lookup}
									onLookup={dictionary ? openWord : undefined}
									lookupPaused={recPhase !== "idle"}
								/>
								{ipaNote}
								{currentTranslation ? (
									<p
										lang="vi"
										className="rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-muted-foreground text-sm"
									>
										{currentTranslation}
									</p>
								) : null}
							</div>

							{/* Model Audio Controls */}
							<fieldset
								aria-label="Điều khiển giọng mẫu"
								className="flex min-w-0 flex-wrap items-center gap-2.5 border-border border-y py-3"
							>
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={!canHearModel}
									aria-pressed={modelPlaying}
									onClick={handleToggleSpeak}
								>
									{modelPlaying ? (
										<>
											<Square className="size-3.5" aria-hidden="true" />
											Dừng nghe
										</>
									) : (
										<>
											<Volume2 className="size-3.5" aria-hidden="true" />
											Nghe mẫu
										</>
									)}
								</Button>

								<ShadowingPlaybackOptions
									settings={settings}
									onChange={changeSettings}
									canRunOn={hasTimings && hasOriginal}
									onOpenShortcuts={() => {
										stopModel();
										setShortcutsOpen(true);
									}}
									onPointerDone={focusWorkspace}
								/>

								{!canHearModel ? (
									<span className="text-muted-foreground text-xs">
										Trình duyệt không hỗ trợ đọc mẫu tự động.
									</span>
								) : null}
								{segment.audioBlocked ? (
									<span role="status" className="text-foreground text-xs">
										Trình duyệt chưa cho tự phát. Bấm «Nghe mẫu» lần nữa.
									</span>
								) : null}
								{segment.audioOff && currentTiming ? (
									<Button
										type="button"
										variant="outline"
										size="xs"
										onClick={segment.retryAudio}
									>
										Thử lại audio của bài
									</Button>
								) : null}
							</fieldset>

							{/* Recording & Fallback Zone */}
							<div className="space-y-4 rounded-xl border border-border bg-muted/25 p-4 sm:p-5">
								<div className="flex flex-col items-center gap-2 text-center">
									<button
										type="button"
										onClick={handleToggleRecord}
										disabled={
											recPhase === "starting" ||
											recPhase === "scoring" ||
											(isScoring && recPhase !== "recording")
										}
										aria-label={
											recPhase === "recording"
												? "Dừng ghi âm"
												: "Bắt đầu ghi âm"
										}
										className={cn(
											"flex size-16 items-center justify-center rounded-full border-2 shadow-sm transition-all focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60",
											recPhase === "recording"
												? "animate-pulse border-destructive bg-primary text-primary-foreground ring-4 ring-destructive/35 motion-reduce:animate-none"
												: "border-primary bg-primary text-primary-foreground hover:bg-primary/90",
										)}
									>
										{recPhase === "recording" ? (
											<Square className="size-6" aria-hidden="true" />
										) : (
											<Mic className="size-6" aria-hidden="true" />
										)}
									</button>
									<p className="font-medium text-foreground text-sm">
										{recPhase === "recording"
											? "Đang ghi âm… Nhấn lại để dừng"
											: recPhase === "starting"
												? "Đang khởi tạo micro…"
												: recPhase === "scoring"
													? "Đang chấm điểm…"
													: "Nhấn để nói theo câu mẫu"}
									</p>
									{liveTranscript ? (
										<p
											lang="en"
											aria-live="polite"
											className="max-w-full rounded-md border border-border bg-card px-3 py-1.5 text-muted-foreground text-sm italic"
										>
											{liveTranscript}
										</p>
									) : null}
								</div>

								{scoringStatus}

								<div className="flex flex-wrap items-center justify-center gap-2">
									{recordingUrl ? (
										<Button
											type="button"
											variant="outline"
											size="sm"
											disabled={recPhase !== "idle"}
											onClick={handlePlayRecording}
										>
											<Headphones className="size-3.5" aria-hidden="true" />
											Nghe lại giọng bạn
										</Button>
									) : null}
									<Button
										type="button"
										variant="outline"
										size="sm"
										aria-expanded={showTyped}
										onClick={() => {
											if (!showTyped && !ipa.lookup) ipa.load();
											openedTypedRef.current = !showTyped;
											setShowTyped(!showTyped);
										}}
									>
										<Keyboard className="size-3.5" aria-hidden="true" />
										Gõ câu để kiểm tra
									</Button>
								</div>

								{noticeBox}

								{showTyped ? (
									<form
										ref={typedFormRef}
										onSubmit={handleTypedSubmit}
										className="space-y-2 border-border border-t pt-3"
									>
										<label
											htmlFor="shadowing-typed-input"
											className="block font-medium text-foreground text-xs"
										>
											Gõ lại câu bạn vừa nói
										</label>
										<div className="flex flex-col gap-2 sm:flex-row">
											<Input
												id="shadowing-typed-input"
												type="text"
												lang="en"
												autoComplete="off"
												spellCheck={false}
												value={typedInput}
												onChange={(e) => {
													setTypedInput(e.target.value);
													setTypedPending(true);
												}}
												placeholder="Nhập câu tiếng Anh bạn vừa đọc…"
												className="flex-1 text-base md:text-sm"
											/>
											<Button
												type="submit"
												size="sm"
												disabled={
													!typedInput.trim() || isScoring || recPhase !== "idle"
												}
											>
												Chấm thử
											</Button>
										</div>
										<p className="text-muted-foreground text-xs">
											So chữ bạn gõ với câu mẫu theo phiên âm, dùng khi thiết bị
											không có micro.
										</p>
									</form>
								) : null}
							</div>

							{/* Self-Assessment Controls */}
							<div
								className={cn(
									"flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3",
									needsSelfAssess
										? "border-primary/40 bg-primary/5"
										: "border-border bg-background",
								)}
							>
								<p className="text-muted-foreground text-xs">
									{needsSelfAssess
										? "Trình duyệt chưa chấm tự động giọng nói. Nghe lại giọng bạn rồi tự đánh giá:"
										: "Tự đánh giá nhanh:"}
								</p>
								<div className="flex flex-wrap items-center gap-2">
									<Button
										type="button"
										variant={needsSelfAssess ? "default" : "outline"}
										size="xs"
										aria-label="Tự đánh giá đạt"
										onClick={() => handleSelfAssess(true)}
									>
										<Check className="size-3.5" aria-hidden="true" />
										Đạt
									</Button>
									<Button
										type="button"
										variant="outline"
										size="xs"
										onClick={() => handleSelfAssess(false)}
									>
										Cần luyện thêm
									</Button>
								</div>
							</div>

							{/* Latest Result Block */}
							{currentProgress?.last ? (
								<div
									role="status"
									aria-live="polite"
									className="space-y-3 rounded-xl border border-border bg-muted/30 p-4"
								>
									<div className="flex flex-wrap items-baseline justify-between gap-2">
										<div className="flex items-baseline gap-2.5">
											{currentProgress.last.score !== undefined ? (
												<span
													data-testid="shadowing-score"
													className="font-bold font-mono text-2xl text-foreground tabular-nums"
												>
													{currentProgress.last.score}%
												</span>
											) : (
												<span className="font-semibold text-base text-foreground">
													{currentProgress.status === "pass"
														? "Đạt (tự đánh giá)"
														: "Cần luyện thêm"}
												</span>
											)}
											<span
												className={cn(
													"font-medium text-xs",
													currentProgress.status === "pass"
														? "text-verdict-correct"
														: "text-warn",
												)}
											>
												{currentProgress.last.score === undefined &&
												currentProgress.status === "pass"
													? "Đã đánh dấu hoàn thành (tự đánh giá)"
													: currentProgress.status === "pass"
														? currentPassScore === null
															? "Đã đạt ở lượt trước"
															: `Đạt ngưỡng >= ${currentPassScore}%`
														: "Chưa đạt ngưỡng — thử lại câu này"}
											</span>
										</div>
										{currentProgress.best !== null ? (
											<span className="font-mono text-muted-foreground text-xs tabular-nums">
												Tốt nhất: {currentProgress.best}% ·{" "}
												{currentProgress.attempts} lượt
											</span>
										) : null}
									</div>

									{currentProgress.last.text ? (
										<p className="text-muted-foreground text-sm">
											<span className="font-medium text-foreground">
												{currentProgress.last.mode === "typed"
													? "Bạn đã gõ:"
													: "Nhận diện được:"}
											</span>{" "}
											<span lang="en">"{currentProgress.last.text}"</span>
										</p>
									) : null}

									{verdictView ? (
										<>
											<ShadowingVerdictNotes
												tokens={tokens}
												view={verdictView}
											/>
											{currentProgress.last.mode === "speech" ? (
												<p className="text-muted-foreground text-xs">
													Điểm dựa trên chữ máy nhận diện được, chưa phân tích
													trực tiếp âm thanh.
												</p>
											) : null}
										</>
									) : null}
								</div>
							) : null}

							{/* Footer Navigation */}
							<div className="flex flex-wrap items-center justify-between gap-3 border-border border-t pt-4">
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={currentIdx === 0}
									onClick={() => selectSentence(currentIdx - 1)}
								>
									<ArrowLeft className="size-3.5" aria-hidden="true" />
									Câu trước
								</Button>

								<p
									aria-hidden="true"
									className="hidden items-center gap-3 text-muted-foreground text-xs md:flex"
								>
									<span>
										<ShortcutKey value={keys.play} /> nghe mẫu
									</span>
									<span>
										<ShortcutKey value={keys.record} /> ghi âm
									</span>
									<span>
										<ShortcutKey value={keys.previous} />{" "}
										<ShortcutKey value={keys.next} /> chuyển câu
									</span>
								</p>

								{isLastSentence ? (
									<Button
										type="button"
										variant="default"
										size="sm"
										onClick={() => changeView("summary")}
									>
										Xem kết quả
										<BarChart3 className="size-3.5" aria-hidden="true" />
									</Button>
								) : (
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={() => selectSentence(currentIdx + 1)}
									>
										Câu sau
										<ArrowRight className="size-3.5" aria-hidden="true" />
									</Button>
								)}
							</div>
						</section>

						{sentenceList}
					</div>
				)}
			</div>

			{dictionary ? (
				<QuickDictionaryPopover
					request={wordRequest}
					onClose={closeWord}
					phonetic={
						wordIpa?.map((reading) => `/${reading}/`).join(", ") ?? null
					}
					autoFocus
					lookupWord={dictionary.lookupWord}
					resolveAudioUrl={dictionary.resolveAudioUrl}
					portalContainer={wordPortal}
				/>
			) : null}

			{shortcutsOpen ? (
				<ShadowingShortcutsDialog
					keys={keys}
					onChange={(next) => updateSettings({ keys: next })}
					onClose={() => {
						setShortcutsOpen(false);
						focusWorkspace();
					}}
					container={enclosingModal(workspaceRef.current)}
				/>
			) : null}

			<ResetConfirmDialog
				open={confirmResetOpen}
				onConfirm={executeReset}
				onCancel={() => setConfirmResetOpen(false)}
			/>
		</div>
	);
}
