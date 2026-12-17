import {
	isSpeakingAnalysisRetryableError,
	QUIZ_FEEDBACK_MAX,
	type QuizAttemptMediaItem,
	SPEAKING_ANALYSIS_ERROR_CODES,
	SPEAKING_ANALYSIS_MIN_WORDS_FOR_AI,
	SPEAKING_CORRECTION_MAX,
	SPEAKING_EXPLANATION_MAX,
	SPEAKING_GRAMMAR_ISSUES_MAX,
	SPEAKING_IDEA_GAP_MAX,
	SPEAKING_IDEA_SAMPLE_MAX,
	SPEAKING_IDEA_SUGGESTION_MAX,
	SPEAKING_IDEA_SUGGESTIONS_MAX,
	SPEAKING_IDEA_TITLE_MAX,
	SPEAKING_QUOTE_MAX,
	SPEAKING_STT_MAX_BYTES,
	type SpeakingAnalysisPatchInput,
	type SpeakingAnalysisSkippedFile,
	type SpeakingAnalysisSkippedReason,
	type SpeakingGrammarCategory,
	type SpeakingGrammarIssue,
	type SpeakingIdeaCategory,
	type SpeakingIdeaSuggestion,
	type SpeakingTranscriptAnalysisView,
} from "@teacher-os/api/contracts";
import { excerpt } from "@teacher-os/api/lib/essay-annotations";
import { formatMediaSize } from "@teacher-os/api/lib/quiz-media";
import {
	formatSpeakingGrammarFeedback,
	formatSpeakingIdeaFeedback,
	overlapsSpeakingSpan,
	type SpeakingTranscriptSegment,
	segmentSpeakingTranscript,
} from "@teacher-os/api/lib/speaking-analysis";
import { countWords } from "@teacher-os/api/lib/word-count";
import { Skeleton } from "@teacher-os/ui/components/skeleton";
import {
	Check,
	CheckCircle2,
	Copy,
	CornerDownRight,
	Loader2,
	Pencil,
	Play,
	Plus,
	Quote,
	RefreshCw,
	Trash2,
} from "lucide-react";
import {
	type KeyboardEvent as ReactKeyboardEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import {
	domPointToOffset,
	type TextSpan,
	trimTextSpan,
} from "@/components/leads/placement-error-utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { cn } from "@/lib/cn";

export interface SpeakingTranscriptPanelProps {
	attemptId: string;
	analysis: SpeakingTranscriptAnalysisView | null;
	readOnly: boolean;
	mutating?: boolean;
	insertDisabled?: boolean;
	insertDisabledReason?: string;
	feedbackLength?: number;
	mediaIsVideo?: boolean;
	mediaItems?: readonly QuizAttemptMediaItem[];
	onSelectMediaFile?: (index: number) => void;
	externalLiveAnnouncement?: string;
	onTriggerAnalysis: (mode: "full" | "reanalyze") => Promise<void>;
	onSaveChanges: (patch: SpeakingAnalysisPatchInput) => Promise<void>;
	onInsertFeedback?: (snippet: string) => {
		inserted: boolean;
		truncated: boolean;
	};
}

export type MultiFileSectionStatus =
	| "ready"
	| "too_large"
	| "error"
	| "processing"
	| "empty";

export interface ParsedMultiFileSection {
	ordinal: number;
	media: QuizAttemptMediaItem;
	status: MultiFileSectionStatus;
	text: string;
	contentStart: number | null;
	contentEnd: number | null;
	wordCount: number;
	skipReason: SpeakingAnalysisSkippedReason | null;
	retryable: boolean;
}

export interface ParsedMultiFileTranscript {
	sections: ParsedMultiFileSection[];
	transcribedCount: number;
	skippedCount: number;
	retryableSkippedCount: number;
	formatFallback: boolean;
}

const FILE_SECTION_HEADER_RE = /^\[File (\d+)\]\n/gm;

function isSkippedReasonRetryable(
	reason: SpeakingAnalysisSkippedReason | null | undefined,
): boolean {
	return reason === "failed" || reason === "no_transcript";
}

function shortReasonForSkipped(
	reason: SpeakingAnalysisSkippedReason | null | undefined,
): string {
	switch (reason) {
		case "media_too_large":
			return "vượt quá giới hạn 25 MB";
		case "no_audio_track":
			return "video không có âm thanh";
		case "audio_extract_failed":
			return "không tách được âm thanh từ video";
		case "unsupported_media":
			return "định dạng chưa được hỗ trợ";
		case "no_transcript":
			return "không nhận diện được lời nói";
		case "failed":
			return "lỗi xử lý tạm thời";
		default:
			return "chưa có dữ liệu transcript";
	}
}

function perFileSkippedMessage(
	media: QuizAttemptMediaItem,
	reason: SpeakingAnalysisSkippedReason | null,
): { tone: "warn" | "destructive"; message: string; retryable: boolean } {
	switch (reason) {
		case "media_too_large":
			return {
				tone: "warn",
				retryable: false,
				message: `Tệp này (${formatMediaSize(media.size)}) vượt quá giới hạn 25 MB để tạo transcript tự động. Vui lòng bấm Nghe để nghe trực tiếp và chấm thủ công.`,
			};
		case "no_audio_track":
			return {
				tone: "warn",
				retryable: false,
				message:
					"Tệp video bài nộp không có âm thanh nên không thể tách audio và tạo transcript tự động. Vui lòng kiểm tra trực tiếp tệp bài nói bằng nút Nghe ở góc trên hoặc trình phát phía trên.",
			};
		case "audio_extract_failed":
			return {
				tone: "warn",
				retryable: false,
				message:
					"Không thể tách phần âm thanh từ tệp video này (tệp có thể bị lỗi hoặc codec chưa hỗ trợ). Vui lòng xem hoặc tải tệp gốc bằng nút Nghe ở góc trên hoặc trình phát phía trên để chấm thủ công.",
			};
		case "unsupported_media":
			return {
				tone: "warn",
				retryable: false,
				message:
					"Định dạng tệp bài nói hiện chưa được hỗ trợ chuyển văn bản tự động. Vui lòng dùng nút Nghe ở góc trên hoặc trình phát phía trên để chấm.",
			};
		case "no_transcript":
			return {
				tone: "destructive",
				retryable: true,
				message:
					"Không nhận diện được lời nói rõ ràng trong tệp ghi âm. Hãy nghe lại bằng nút Nghe ở góc trên hoặc thử lại.",
			};
		default:
			return {
				tone: "destructive",
				retryable: true,
				message:
					"Không hoàn tất được phân tích AI cho tệp này. Bạn có thể bấm Thử lại hoặc nghe trực tiếp để chấm thủ công.",
			};
	}
}

/**
 * Tách chuỗi transcript ghép `[File k]\n...` từ server thành từng phân đoạn
 * khớp với `mediaItems` (ưu tiên `mediaId` rồi mới `ordinal` — KHÔNG dùng raw `position`).
 */
export function parseMultiFileTranscriptSections(
	transcriptText: string,
	mediaItems: readonly QuizAttemptMediaItem[],
	skippedFiles: readonly SpeakingAnalysisSkippedFile[] | undefined,
	uiStatus: UiPanelStatus,
): ParsedMultiFileTranscript {
	const rawBlocks: Array<{
		ordinal: number;
		contentStart: number;
		contentEnd: number;
		text: string;
	}> = [];
	const matches: Array<{
		ordinal: number;
		matchStart: number;
		contentStart: number;
	}> = [];

	FILE_SECTION_HEADER_RE.lastIndex = 0;
	let match = FILE_SECTION_HEADER_RE.exec(transcriptText);
	while (match !== null) {
		const ordinal = Number(match[1]);
		if (Number.isInteger(ordinal) && ordinal >= 1) {
			matches.push({
				ordinal,
				matchStart: match.index,
				contentStart: match.index + match[0].length,
			});
		}
		match = FILE_SECTION_HEADER_RE.exec(transcriptText);
	}

	for (let i = 0; i < matches.length; i += 1) {
		const curr = matches[i];
		if (!curr) continue;
		const next = matches[i + 1];
		let contentEnd = next ? next.matchStart : transcriptText.length;
		if (
			next &&
			transcriptText.slice(curr.contentStart, contentEnd).endsWith("\n\n")
		) {
			contentEnd -= 2;
		} else if (
			next &&
			transcriptText.slice(curr.contentStart, contentEnd).endsWith("\n")
		) {
			contentEnd -= 1;
		}
		contentEnd = Math.max(curr.contentStart, contentEnd);
		rawBlocks.push({
			ordinal: curr.ordinal,
			contentStart: curr.contentStart,
			contentEnd,
			text: transcriptText.slice(curr.contentStart, contentEnd),
		});
	}

	const blockByOrdinal = new Map<number, (typeof rawBlocks)[number]>();
	for (const block of rawBlocks) {
		if (!blockByOrdinal.has(block.ordinal)) {
			blockByOrdinal.set(block.ordinal, block);
		}
	}

	const skippedByMediaId = new Map<string, SpeakingAnalysisSkippedFile>();
	const skippedByOrdinal = new Map<number, SpeakingAnalysisSkippedFile>();
	for (const sf of skippedFiles ?? []) {
		skippedByMediaId.set(sf.mediaId, sf);
		skippedByOrdinal.set(sf.ordinal, sf);
	}

	let transcribedCount = 0;
	let skippedCount = 0;
	let retryableSkippedCount = 0;

	const sections: ParsedMultiFileSection[] = mediaItems.map((media, idx) => {
		const ordinal = idx + 1;
		const skipped =
			skippedByMediaId.get(media.id) ?? skippedByOrdinal.get(ordinal);
		const block = blockByOrdinal.get(ordinal);

		if (skipped) {
			skippedCount += 1;
			const retryable = isSkippedReasonRetryable(skipped.reason);
			if (retryable) retryableSkippedCount += 1;
			return {
				ordinal,
				media,
				status: skipped.reason === "media_too_large" ? "too_large" : "error",
				text: "",
				contentStart: null,
				contentEnd: null,
				wordCount: 0,
				skipReason: skipped.reason,
				retryable,
			};
		}

		if (block && block.text.trim().length > 0) {
			transcribedCount += 1;
			return {
				ordinal,
				media,
				status: "ready",
				text: block.text,
				contentStart: block.contentStart,
				contentEnd: block.contentEnd,
				wordCount: countWords(block.text),
				skipReason: null,
				retryable: false,
			};
		}

		if (uiStatus === "loading-transcribing") {
			return {
				ordinal,
				media,
				status: "processing",
				text: "",
				contentStart: null,
				contentEnd: null,
				wordCount: 0,
				skipReason: null,
				retryable: false,
			};
		}

		if (media.size > SPEAKING_STT_MAX_BYTES) {
			skippedCount += 1;
			return {
				ordinal,
				media,
				status: "too_large",
				text: "",
				contentStart: null,
				contentEnd: null,
				wordCount: 0,
				skipReason: "media_too_large",
				retryable: false,
			};
		}

		return {
			ordinal,
			media,
			status: "empty",
			text: "",
			contentStart: null,
			contentEnd: null,
			wordCount: 0,
			skipReason: null,
			retryable: false,
		};
	});

	const formatFallback =
		mediaItems.length >= 2 &&
		transcriptText.trim().length > 0 &&
		rawBlocks.length === 0;

	return {
		sections,
		transcribedCount,
		skippedCount,
		retryableSkippedCount,
		formatFallback,
	};
}

function findSectionOrdinalForOffset(
	sections: readonly ParsedMultiFileSection[],
	offset: number | null,
): number | null {
	if (offset === null) return null;
	for (const sec of sections) {
		if (
			sec.contentStart !== null &&
			sec.contentEnd !== null &&
			offset >= sec.contentStart &&
			offset < sec.contentEnd
		) {
			return sec.ordinal;
		}
	}
	return null;
}

type UiPanelStatus =
	| "idle"
	| "loading-transcribing"
	| "loading-analyzing"
	| "ready"
	| "failed";

type ActiveHighlight = { type: "grammar" | "idea"; id: string };
type SuggestionTab = "grammar" | "idea";

const GRAMMAR_CATEGORY_LABELS: Readonly<
	Record<SpeakingGrammarCategory, string>
> = {
	grammar: "Ngữ pháp",
	lexical: "Từ vựng",
	fluency: "Trôi chảy",
	pronunciation: "Phát âm",
};

const IDEA_CATEGORY_LABELS: Readonly<Record<SpeakingIdeaCategory, string>> = {
	expand: "Mở rộng ý",
	example: "Ví dụ cụ thể",
	follow_up: "Câu hỏi nối tiếp",
	vocabulary: "Nâng cấp từ vựng",
	structure: "Cấu trúc triển khai",
};

function prefersReducedMotion(): boolean {
	return (
		typeof window !== "undefined" &&
		typeof window.matchMedia === "function" &&
		window.matchMedia("(prefers-reduced-motion: reduce)").matches
	);
}

function newSpeakingItemId(prefix: "g" | "i"): string {
	const rand =
		typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
			? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
			: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
	return `${prefix}-t-${rand}`;
}

function resolveUiStatus(
	analysis: SpeakingTranscriptAnalysisView | null,
): UiPanelStatus {
	if (!analysis) return "idle";
	if (analysis.status === "processing") return "loading-transcribing";
	if (analysis.status === "transcribed") return "loading-analyzing";
	if (analysis.status === "ready") return "ready";
	return "failed";
}

function errorCopyFor(code: string | null): {
	message: string;
	tone: "destructive" | "warn" | "neutral";
} {
	switch (code) {
		case SPEAKING_ANALYSIS_ERROR_CODES.DISABLED:
			return {
				tone: "neutral",
				message:
					"Tính năng tạo transcript và phân tích bài nói AI chưa được cấu hình cho hệ thống. Bạn vẫn chấm bài thủ công bình thường.",
			};
		case SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE:
			return {
				tone: "warn",
				message:
					"Tệp bài nói vượt quá giới hạn 25 MB để tạo transcript tự động. Vui lòng nghe trực tiếp bài nói qua trình phát phía trên để chấm.",
			};
		case SPEAKING_ANALYSIS_ERROR_CODES.NO_AUDIO_TRACK:
			return {
				tone: "warn",
				message:
					"Tệp video bài nộp không có âm thanh nên không thể tách audio và tạo transcript tự động. Vui lòng kiểm tra trực tiếp tệp bài nói qua trình phát phía trên.",
			};
		case SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED:
			return {
				tone: "warn",
				message:
					"Không thể tách phần âm thanh từ tệp video này (tệp có thể bị lỗi hoặc codec chưa hỗ trợ). Vui lòng xem hoặc tải tệp gốc qua trình phát phía trên để chấm thủ công.",
			};
		case SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_TOO_LARGE:
			return {
				tone: "warn",
				message:
					"Phần âm thanh của bài nói (sau khi tách khỏi video) vẫn vượt quá giới hạn 25 MB để tạo transcript tự động. Vui lòng nghe trực tiếp bài nói qua trình phát phía trên để chấm.",
			};
		case SPEAKING_ANALYSIS_ERROR_CODES.UNSUPPORTED_MEDIA:
			return {
				tone: "warn",
				message:
					"Định dạng tệp bài nói hiện chưa được hỗ trợ chuyển văn bản tự động. Vui lòng dùng trình phát phía trên hoặc tải tệp về để chấm.",
			};
		case SPEAKING_ANALYSIS_ERROR_CODES.NO_TRANSCRIPT:
			return {
				tone: "destructive",
				message:
					"Không nhận diện được lời nói rõ ràng trong tệp ghi âm. Hãy nghe lại bằng trình phát phía trên hoặc thử lại.",
			};
		case SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING:
			return {
				tone: "destructive",
				message:
					"Không đọc được tệp bài nói từ hệ thống lưu trữ. Vui lòng thử lại sau ít giây.",
			};
		case SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT:
			return {
				tone: "destructive",
				message:
					"Quá trình chuyển văn bản hoặc phân tích AI bị quá thời gian chờ. Bạn có thể bấm Thử lại hoặc chấm thủ công.",
			};
		case SPEAKING_ANALYSIS_ERROR_CODES.RATE_LIMITED:
			return {
				tone: "destructive",
				message:
					"Bạn thao tác phân tích lại quá nhanh. Vui lòng đợi ít giây rồi thử lại.",
			};
		case SPEAKING_ANALYSIS_ERROR_CODES.LOCKED:
			return {
				tone: "neutral",
				message: "Bài đã chốt điểm — không thể chạy lại phân tích tự động.",
			};
		default:
			return {
				tone: "destructive",
				message:
					"Không hoàn tất được phân tích AI lúc này. Bạn có thể bấm Thử lại hoặc tự thêm ghi chú.",
			};
	}
}

export function SpeakingTranscriptPanel({
	attemptId,
	analysis,
	readOnly,
	mutating = false,
	insertDisabled = false,
	insertDisabledReason,
	feedbackLength = 0,
	mediaIsVideo = false,
	mediaItems,
	onSelectMediaFile,
	externalLiveAnnouncement,
	onTriggerAnalysis,
	onSaveChanges,
	onInsertFeedback,
}: SpeakingTranscriptPanelProps) {
	const uiStatus = resolveUiStatus(analysis);
	const isRetryable =
		uiStatus === "failed" &&
		isSpeakingAnalysisRetryableError(analysis?.errorCode);
	const transcriptText = analysis?.transcript ?? "";
	const hasTranscript = transcriptText.trim().length > 0;
	const wordCount = analysis?.wordCount ?? 0;
	const isShortSpeech =
		uiStatus === "ready" &&
		wordCount > 0 &&
		wordCount < SPEAKING_ANALYSIS_MIN_WORDS_FOR_AI;
	const isMultiFile = (mediaItems?.length ?? 0) >= 2;
	const parsedMultiFile = useMemo(() => {
		if (!mediaItems || mediaItems.length < 2) return null;
		return parseMultiFileTranscriptSections(
			transcriptText,
			mediaItems,
			analysis?.skippedFiles,
			uiStatus,
		);
	}, [mediaItems, transcriptText, analysis?.skippedFiles, uiStatus]);
	const isPartialReady =
		parsedMultiFile !== null &&
		uiStatus === "ready" &&
		parsedMultiFile.transcribedCount >= 1 &&
		parsedMultiFile.skippedCount >= 1;

	const grammarIssues = analysis?.grammarIssues ?? [];
	const ideaSuggestions = analysis?.ideaSuggestions ?? [];
	const hasTeacherNotes = useMemo(
		() =>
			grammarIssues.some((g) => g.source === "teacher") ||
			ideaSuggestions.some((i) => i.source === "teacher"),
		[grammarIssues, ideaSuggestions],
	);

	const segments = useMemo(
		() =>
			hasTranscript
				? segmentSpeakingTranscript(
						transcriptText,
						grammarIssues,
						ideaSuggestions,
					)
				: [],
		[hasTranscript, transcriptText, grammarIssues, ideaSuggestions],
	);

	const [activeTab, setActiveTab] = useState<SuggestionTab>("grammar");
	const smartDefaultAppliedForRef = useRef<string>("");
	const [activeHighlight, setActiveHighlight] =
		useState<ActiveHighlight | null>(null);
	const [liveMessage, setLiveMessage] = useState("");
	const lastExternalAnnouncementRef = useRef<string | undefined>(undefined);
	const [copied, setCopied] = useState(false);
	const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	// Reanalyze confirm when teacher notes exist
	const [reanalyzeConfirmOpen, setReanalyzeConfirmOpen] = useState(false);
	const reanalyzeBtnRef = useRef<HTMLButtonElement>(null);

	// Selection & new highlight form
	const bodyRef = useRef<HTMLDivElement>(null);
	const addHighlightBtnRef = useRef<HTMLButtonElement>(null);
	const addIdeaBtnRef = useRef<HTMLButtonElement>(null);
	const markRefs = useRef(new Map<string, HTMLElement>());
	const cardRefs = useRef(new Map<string, HTMLElement>());
	const grammarTabRef = useRef<HTMLButtonElement>(null);
	const ideaTabRef = useRef<HTMLButtonElement>(null);

	const [selection, setSelection] = useState<TextSpan | null>(null);
	const [selectionError, setSelectionError] = useState<string | null>(null);
	const [highlightForm, setHighlightForm] = useState<{
		span: TextSpan;
		type: SuggestionTab;
		correction: string;
		explanation: string;
		title: string;
		currentGap: string;
		suggestion: string;
		samplePhrase: string;
	} | null>(null);
	const [highlightFormError, setHighlightFormError] = useState<string | null>(
		null,
	);

	// Whole-speech idea form (via + Thêm gợi ý ý tưởng)
	const [wholeIdeaForm, setWholeIdeaForm] = useState<{
		title: string;
		currentGap: string;
		suggestion: string;
		samplePhrase: string;
	} | null>(null);
	const [wholeIdeaFormError, setWholeIdeaFormError] = useState<string | null>(
		null,
	);

	// Inline editing & delete confirmation
	const [editingGrammar, setEditingGrammar] = useState<{
		id: string;
		quote: string;
		correction: string;
		explanation: string;
	} | null>(null);
	const [editGrammarError, setEditGrammarError] = useState<string | null>(null);

	const [editingIdea, setEditingIdea] = useState<{
		id: string;
		title: string;
		currentGap: string;
		suggestion: string;
		samplePhrase: string;
	} | null>(null);
	const [editIdeaError, setEditIdeaError] = useState<string | null>(null);

	const [confirmDelete, setConfirmDelete] = useState<{
		type: SuggestionTab;
		id: string;
	} | null>(null);
	const [insertedIds, setInsertedIds] = useState<Set<string>>(() => new Set());
	const [pendingJump, setPendingJump] = useState<ActiveHighlight | null>(null);

	// Reset local states cleanly when switching attemptId
	useEffect(() => {
		if (copyTimerRef.current) {
			clearTimeout(copyTimerRef.current);
			copyTimerRef.current = null;
		}
		setCopied(false);
		setActiveHighlight(null);
		setActiveTab("grammar");
		smartDefaultAppliedForRef.current = "";
		lastExternalAnnouncementRef.current = undefined;
		setLiveMessage("");
		setActionError(null);
		setReanalyzeConfirmOpen(false);
		setSelection(null);
		setSelectionError(null);
		setHighlightForm(null);
		setHighlightFormError(null);
		setWholeIdeaForm(null);
		setWholeIdeaFormError(null);
		setEditingGrammar(null);
		setEditGrammarError(null);
		setEditingIdea(null);
		setEditIdeaError(null);
		setConfirmDelete(null);
		setInsertedIds(new Set());
		setPendingJump(null);
	}, [attemptId]);

	useEffect(() => {
		return () => {
			if (copyTimerRef.current) {
				clearTimeout(copyTimerRef.current);
			}
		};
	}, []);

	useEffect(() => {
		if (
			externalLiveAnnouncement &&
			externalLiveAnnouncement !== lastExternalAnnouncementRef.current
		) {
			lastExternalAnnouncementRef.current = externalLiveAnnouncement;
			setLiveMessage(externalLiveAnnouncement);
		}
	}, [externalLiveAnnouncement]);

	// Smart default tab: khi ready lần đầu cho attemptId mà 0 grammar & >0 idea -> mở Mở rộng ý
	useEffect(() => {
		if (
			uiStatus === "ready" &&
			smartDefaultAppliedForRef.current !== attemptId
		) {
			smartDefaultAppliedForRef.current = attemptId;
			if (grammarIssues.length === 0 && ideaSuggestions.length > 0) {
				setActiveTab("idea");
			} else {
				setActiveTab("grammar");
			}
		}
	}, [attemptId, uiStatus, grammarIssues.length, ideaSuggestions.length]);

	// Clear selection/forms when switching into readOnly or analyzing
	const canEditNotes =
		!readOnly &&
		hasTranscript &&
		uiStatus !== "loading-transcribing" &&
		uiStatus !== "loading-analyzing";

	useEffect(() => {
		if (!canEditNotes) {
			setSelection(null);
			setSelectionError(null);
			setHighlightForm(null);
			setWholeIdeaForm(null);
			setEditingGrammar(null);
			setEditingIdea(null);
			setConfirmDelete(null);
			setReanalyzeConfirmOpen(false);
		}
	}, [canEditNotes]);

	// Focus card after tab switch
	useEffect(() => {
		if (!pendingJump) return;
		if (pendingJump.type !== activeTab) return;
		const frame = requestAnimationFrame(() => {
			const el = cardRefs.current.get(`${pendingJump.type}:${pendingJump.id}`);
			el?.scrollIntoView?.({
				block: "nearest",
				behavior: prefersReducedMotion() ? "auto" : "smooth",
			});
			el?.focus?.({ preventScroll: true });
			setPendingJump(null);
		});
		return () => cancelAnimationFrame(frame);
	}, [activeTab, pendingJump]);

	const jumpToCard = useCallback(
		(type: SuggestionTab, id: string) => {
			setActiveHighlight({ type, id });
			if (activeTab !== type) {
				setActiveTab(type);
				setPendingJump({ type, id });
				return;
			}
			const el = cardRefs.current.get(`${type}:${id}`);
			el?.scrollIntoView?.({
				block: "nearest",
				behavior: prefersReducedMotion() ? "auto" : "smooth",
			});
			el?.focus?.({ preventScroll: true });
		},
		[activeTab],
	);

	const jumpToMark = useCallback((type: SuggestionTab, id: string) => {
		setActiveHighlight({ type, id });
		const el = markRefs.current.get(`${type}:${id}`);
		el?.scrollIntoView?.({
			block: "nearest",
			behavior: prefersReducedMotion() ? "auto" : "smooth",
		});
		el?.focus?.({ preventScroll: true });
	}, []);

	const readSelection = useCallback(() => {
		if (!canEditNotes) return;
		const container = bodyRef.current;
		const sel = typeof window !== "undefined" ? window.getSelection() : null;
		if (!container || !sel || sel.rangeCount === 0 || sel.isCollapsed) {
			setSelection(null);
			setSelectionError(null);
			return;
		}
		const range = sel.getRangeAt(0);
		if (
			!container.contains(range.startContainer) ||
			!container.contains(range.endContainer)
		) {
			return;
		}
		let offsetContainer: HTMLElement = container;
		let offsetMaxLength = transcriptText.length;
		if (parsedMultiFile && !parsedMultiFile.formatFallback) {
			const startEl =
				range.startContainer.nodeType === Node.ELEMENT_NODE
					? (range.startContainer as Element)
					: range.startContainer.parentElement;
			const endEl =
				range.endContainer.nodeType === Node.ELEMENT_NODE
					? (range.endContainer as Element)
					: range.endContainer.parentElement;
			const startSection = startEl?.closest(
				'[data-testid="speaking-transcript-file-section"]',
			);
			const endSection = endEl?.closest(
				'[data-testid="speaking-transcript-file-section"]',
			);
			if (startSection && endSection && startSection !== endSection) {
				setSelection(null);
				setSelectionError(
					"Vui lòng chỉ bôi đen văn bản trong cùng một file bài nói.",
				);
				return;
			}
			if (startSection && startSection === endSection) {
				const ordinalAttr = Number(
					startSection.getAttribute("data-file-index"),
				);
				const activeSection = Number.isInteger(ordinalAttr)
					? parsedMultiFile.sections.find((sec) => sec.ordinal === ordinalAttr)
					: undefined;
				if (activeSection && activeSection.contentEnd !== null) {
					offsetContainer = startSection as HTMLElement;
					offsetMaxLength = activeSection.contentEnd;
				}
			}
		}
		const start = domPointToOffset(
			offsetContainer,
			offsetMaxLength,
			range.startContainer,
			range.startOffset,
		);
		const end = domPointToOffset(
			offsetContainer,
			offsetMaxLength,
			range.endContainer,
			range.endOffset,
		);
		if (start === null || end === null) {
			setSelection(null);
			setSelectionError(null);
			return;
		}
		const span = trimTextSpan(transcriptText, start, end);
		if (!span) {
			setSelection(null);
			setSelectionError(null);
			return;
		}
		if (parsedMultiFile && !parsedMultiFile.formatFallback) {
			const startOrdinal = findSectionOrdinalForOffset(
				parsedMultiFile.sections,
				span.start,
			);
			const endOrdinal = findSectionOrdinalForOffset(
				parsedMultiFile.sections,
				span.end - 1,
			);
			if (
				startOrdinal === null ||
				endOrdinal === null ||
				startOrdinal !== endOrdinal
			) {
				setSelection(null);
				setSelectionError(
					"Vui lòng chỉ bôi đen văn bản trong cùng một file bài nói.",
				);
				return;
			}
		}
		if (span.quote.length > SPEAKING_QUOTE_MAX) {
			setSelection(null);
			setSelectionError(
				`Đoạn đã chọn dài hơn ${SPEAKING_QUOTE_MAX} ký tự — hãy chọn đoạn ngắn hơn.`,
			);
			return;
		}
		setSelection(span);
		setSelectionError(null);
	}, [canEditNotes, parsedMultiFile, transcriptText]);

	useEffect(() => {
		const container = bodyRef.current;
		if (!container || !canEditNotes) return;
		const events = ["mouseup", "keyup", "touchend"] as const;
		for (const ev of events) {
			container.addEventListener(ev, readSelection);
		}
		let selTimer: ReturnType<typeof setTimeout> | null = null;
		const onSelectionChange = () => {
			if (selTimer) clearTimeout(selTimer);
			selTimer = setTimeout(() => {
				const sel =
					typeof window !== "undefined" ? window.getSelection() : null;
				if (!sel || sel.rangeCount === 0) return;
				const range = sel.getRangeAt(0);
				if (
					container.contains(range.startContainer) &&
					container.contains(range.endContainer)
				) {
					readSelection();
				}
			}, 250);
		};
		document.addEventListener("selectionchange", onSelectionChange);
		return () => {
			for (const ev of events) {
				container.removeEventListener(ev, readSelection);
			}
			document.removeEventListener("selectionchange", onSelectionChange);
			if (selTimer) clearTimeout(selTimer);
		};
	}, [canEditNotes, readSelection]);

	const handleCopyTranscript = async () => {
		if (!hasTranscript) return;
		const copyPayload =
			parsedMultiFile && !parsedMultiFile.formatFallback
				? parsedMultiFile.sections
						.map((sec) =>
							sec.status === "ready"
								? `[File ${sec.ordinal}: ${sec.media.name}]\n${sec.text}`
								: `[File ${sec.ordinal}: ${sec.media.name} — Không có transcript: ${shortReasonForSkipped(sec.skipReason)}]`,
						)
						.join("\n\n")
				: transcriptText;
		try {
			if (!navigator.clipboard?.writeText) {
				throw new Error("clipboard unavailable");
			}
			await navigator.clipboard.writeText(copyPayload);
			setCopied(true);
			setLiveMessage("Đã sao chép transcript vào bộ nhớ tạm.");
			if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
			copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
		} catch {
			toast.error("Không sao chép được. Hãy bôi đen trực tiếp văn bản.");
		}
	};

	const runTrigger = async (mode: "full" | "reanalyze") => {
		setActionError(null);
		setReanalyzeConfirmOpen(false);
		try {
			await onTriggerAnalysis(mode);
		} catch (err) {
			const msg =
				err instanceof Error && err.message
					? err.message
					: "Không khởi chạy được phân tích bài nói. Thử lại.";
			setActionError(msg);
		}
	};

	const handleReanalyzeClick = () => {
		if (readOnly || mutating) return;
		if (hasTeacherNotes) {
			setReanalyzeConfirmOpen(true);
			return;
		}
		void runTrigger("reanalyze");
	};

	const openHighlightFormFromSelection = () => {
		if (!selection || !canEditNotes) return;
		setHighlightFormError(null);
		setHighlightForm({
			span: selection,
			type: "grammar",
			correction: "",
			explanation: "",
			title: "",
			currentGap: "",
			suggestion: "",
			samplePhrase: "",
		});
	};

	const closeHighlightForm = () => {
		setHighlightForm(null);
		setHighlightFormError(null);
		setSelection(null);
		if (typeof window !== "undefined") {
			window.getSelection()?.removeAllRanges();
		}
		bodyRef.current?.focus?.();
	};

	const highlightFormOverlapMsg = useMemo(() => {
		if (!highlightForm) return null;
		if (highlightForm.type === "grammar") {
			const hit = overlapsSpeakingSpan(
				grammarIssues,
				highlightForm.span.start,
				highlightForm.span.end,
			);
			return hit !== null
				? `Đoạn đã chọn trùng với mục G${hit} — hãy sửa thẻ đó thay vì thêm mới.`
				: null;
		}
		const hit = overlapsSpeakingSpan(
			ideaSuggestions,
			highlightForm.span.start,
			highlightForm.span.end,
		);
		return hit !== null
			? `Đoạn đã chọn trùng với mục Ý${hit} — hãy sửa thẻ đó thay vì thêm mới.`
			: null;
	}, [highlightForm, grammarIssues, ideaSuggestions]);

	const highlightFormLimitMsg = useMemo(() => {
		if (!highlightForm) return null;
		if (
			highlightForm.type === "grammar" &&
			grammarIssues.length >= SPEAKING_GRAMMAR_ISSUES_MAX
		) {
			return `Đã đạt giới hạn ${SPEAKING_GRAMMAR_ISSUES_MAX} lỗi ngữ pháp — hãy xoá bớt trước khi thêm mới.`;
		}
		if (
			highlightForm.type === "idea" &&
			ideaSuggestions.length >= SPEAKING_IDEA_SUGGESTIONS_MAX
		) {
			return `Đã đạt giới hạn ${SPEAKING_IDEA_SUGGESTIONS_MAX} gợi ý mở rộng ý — hãy xoá bớt trước khi thêm mới.`;
		}
		return null;
	}, [highlightForm, grammarIssues.length, ideaSuggestions.length]);

	const saveNewHighlight = async () => {
		if (!highlightForm || highlightFormOverlapMsg || highlightFormLimitMsg) {
			return;
		}
		setHighlightFormError(null);
		setActionError(null);

		if (highlightForm.type === "grammar") {
			const correction = highlightForm.correction.trim();
			const explanation = highlightForm.explanation.trim();
			if (correction.length === 0 && explanation.length === 0) {
				setHighlightFormError(
					"Vui lòng nhập ít nhất Cách sửa hoặc Giải thích cho lỗi ngữ pháp.",
				);
				return;
			}
			const newId = newSpeakingItemId("g");
			const nextIssues: SpeakingGrammarIssue[] = [
				...grammarIssues,
				{
					id: newId,
					category: "grammar",
					quote: highlightForm.span.quote,
					start: highlightForm.span.start,
					end: highlightForm.span.end,
					correction,
					explanation,
					source: "teacher",
				},
			];
			try {
				await onSaveChanges({ grammarIssues: nextIssues });
				setHighlightForm(null);
				setSelection(null);
				if (typeof window !== "undefined") {
					window.getSelection()?.removeAllRanges();
				}
				setActiveTab("grammar");
				setActiveHighlight({ type: "grammar", id: newId });
				setPendingJump({ type: "grammar", id: newId });
				setLiveMessage("Đã lưu lỗi ngữ pháp mới.");
			} catch (err) {
				setHighlightFormError(
					err instanceof Error ? err.message : "Không lưu được ghi chú.",
				);
			}
			return;
		}

		const title = highlightForm.title.trim();
		const suggestion = highlightForm.suggestion.trim();
		if (title.length === 0 || suggestion.length === 0) {
			setHighlightFormError(
				"Vui lòng nhập đầy đủ Tiêu đề / Điểm ý và Gợi ý mở rộng.",
			);
			return;
		}
		const newId = newSpeakingItemId("i");
		const nextIdeas: SpeakingIdeaSuggestion[] = [
			...ideaSuggestions,
			{
				id: newId,
				category: "expand",
				title,
				currentGap: highlightForm.currentGap.trim(),
				suggestion,
				samplePhrase: highlightForm.samplePhrase.trim(),
				targetQuote: highlightForm.span.quote,
				start: highlightForm.span.start,
				end: highlightForm.span.end,
				source: "teacher",
			},
		];
		try {
			await onSaveChanges({ ideaSuggestions: nextIdeas });
			setHighlightForm(null);
			setSelection(null);
			if (typeof window !== "undefined") {
				window.getSelection()?.removeAllRanges();
			}
			setActiveTab("idea");
			setActiveHighlight({ type: "idea", id: newId });
			setPendingJump({ type: "idea", id: newId });
			setLiveMessage("Đã lưu gợi ý mở rộng ý mới.");
		} catch (err) {
			setHighlightFormError(
				err instanceof Error ? err.message : "Không lưu được gợi ý.",
			);
		}
	};

	const saveWholeIdea = async () => {
		if (!wholeIdeaForm) return;
		if (ideaSuggestions.length >= SPEAKING_IDEA_SUGGESTIONS_MAX) {
			setWholeIdeaFormError(
				`Đã đạt giới hạn ${SPEAKING_IDEA_SUGGESTIONS_MAX} gợi ý mở rộng ý — hãy xoá bớt trước khi thêm mới.`,
			);
			return;
		}
		const title = wholeIdeaForm.title.trim();
		const suggestion = wholeIdeaForm.suggestion.trim();
		if (title.length === 0 || suggestion.length === 0) {
			setWholeIdeaFormError(
				"Vui lòng nhập đầy đủ Tiêu đề / Điểm ý và Gợi ý mở rộng.",
			);
			return;
		}
		setWholeIdeaFormError(null);
		const newId = newSpeakingItemId("i");
		const nextIdeas: SpeakingIdeaSuggestion[] = [
			...ideaSuggestions,
			{
				id: newId,
				category: "expand",
				title,
				currentGap: wholeIdeaForm.currentGap.trim(),
				suggestion,
				samplePhrase: wholeIdeaForm.samplePhrase.trim(),
				targetQuote: null,
				start: null,
				end: null,
				source: "teacher",
			},
		];
		try {
			await onSaveChanges({ ideaSuggestions: nextIdeas });
			setWholeIdeaForm(null);
			setActiveTab("idea");
			setActiveHighlight({ type: "idea", id: newId });
			setPendingJump({ type: "idea", id: newId });
			setLiveMessage("Đã thêm gợi ý ý tưởng mới.");
		} catch (err) {
			setWholeIdeaFormError(
				err instanceof Error ? err.message : "Không lưu được gợi ý.",
			);
		}
	};

	const saveEditedGrammar = async () => {
		if (!editingGrammar) return;
		const orig = grammarIssues.find((g) => g.id === editingGrammar.id);
		if (!orig) return;
		const quote = editingGrammar.quote.trim();
		const correction = editingGrammar.correction.trim();
		const explanation = editingGrammar.explanation.trim();
		if (quote.length === 0) {
			setEditGrammarError("Trích đoạn lỗi không được để trống.");
			return;
		}
		if (correction.length === 0 && explanation.length === 0) {
			setEditGrammarError("Vui lòng nhập ít nhất Cách sửa hoặc Giải thích.");
			return;
		}
		setEditGrammarError(null);
		const quoteChanged = quote !== orig.quote;
		const nextIssues = grammarIssues.map((item) =>
			item.id === orig.id
				? {
						...item,
						quote,
						start: quoteChanged ? null : item.start,
						end: quoteChanged ? null : item.end,
						correction,
						explanation,
						source: "teacher" as const,
					}
				: item,
		);
		try {
			await onSaveChanges({ grammarIssues: nextIssues });
			const savedId = orig.id;
			setEditingGrammar(null);
			setLiveMessage("Đã cập nhật lỗi ngữ pháp.");
			requestAnimationFrame(() => {
				cardRefs.current
					.get(`grammar:${savedId}`)
					?.focus?.({ preventScroll: true });
			});
		} catch (err) {
			setEditGrammarError(
				err instanceof Error ? err.message : "Không cập nhật được thẻ lỗi.",
			);
		}
	};

	const saveEditedIdea = async () => {
		if (!editingIdea) return;
		const orig = ideaSuggestions.find((i) => i.id === editingIdea.id);
		if (!orig) return;
		const title = editingIdea.title.trim();
		const suggestion = editingIdea.suggestion.trim();
		if (title.length === 0 || suggestion.length === 0) {
			setEditIdeaError(
				"Vui lòng nhập đầy đủ Tiêu đề / Điểm ý và Gợi ý mở rộng.",
			);
			return;
		}
		setEditIdeaError(null);
		const nextIdeas = ideaSuggestions.map((item) =>
			item.id === orig.id
				? {
						...item,
						title,
						currentGap: editingIdea.currentGap.trim(),
						suggestion,
						samplePhrase: editingIdea.samplePhrase.trim(),
						source: "teacher" as const,
					}
				: item,
		);
		try {
			await onSaveChanges({ ideaSuggestions: nextIdeas });
			const savedId = orig.id;
			setEditingIdea(null);
			setLiveMessage("Đã cập nhật gợi ý mở rộng ý.");
			requestAnimationFrame(() => {
				cardRefs.current
					.get(`idea:${savedId}`)
					?.focus?.({ preventScroll: true });
			});
		} catch (err) {
			setEditIdeaError(
				err instanceof Error ? err.message : "Không cập nhật được thẻ gợi ý.",
			);
		}
	};

	const executeDelete = async (type: SuggestionTab, id: string) => {
		setActionError(null);
		try {
			if (type === "grammar") {
				const idx = grammarIssues.findIndex((g) => g.id === id);
				const next = grammarIssues.filter((g) => g.id !== id);
				await onSaveChanges({ grammarIssues: next });
				setConfirmDelete(null);
				if (activeHighlight?.id === id) setActiveHighlight(null);
				setLiveMessage("Đã xoá lỗi ngữ pháp.");
				requestAnimationFrame(() => {
					const fallback = next[Math.min(idx, next.length - 1)];
					if (fallback) {
						cardRefs.current
							.get(`grammar:${fallback.id}`)
							?.focus?.({ preventScroll: true });
					} else {
						grammarTabRef.current?.focus?.();
					}
				});
			} else {
				const idx = ideaSuggestions.findIndex((i) => i.id === id);
				const next = ideaSuggestions.filter((i) => i.id !== id);
				await onSaveChanges({ ideaSuggestions: next });
				setConfirmDelete(null);
				if (activeHighlight?.id === id) setActiveHighlight(null);
				setLiveMessage("Đã xoá gợi ý mở rộng ý.");
				requestAnimationFrame(() => {
					const fallback = next[Math.min(idx, next.length - 1)];
					if (fallback) {
						cardRefs.current
							.get(`idea:${fallback.id}`)
							?.focus?.({ preventScroll: true });
					} else {
						addIdeaBtnRef.current?.focus?.() ?? ideaTabRef.current?.focus?.();
					}
				});
			}
		} catch (err) {
			setActionError(
				err instanceof Error ? err.message : "Không xoá được ghi chú.",
			);
		}
	};

	const atFeedbackLimit = feedbackLength >= QUIZ_FEEDBACK_MAX;
	const canInsertFeedback =
		!readOnly &&
		!insertDisabled &&
		!atFeedbackLimit &&
		Boolean(onInsertFeedback);
	const effectiveInsertTitle = readOnly
		? "Bài đã chốt điểm — chế độ chỉ đọc"
		: atFeedbackLimit
			? "Đã đạt giới hạn 5.000 ký tự"
			: insertDisabled
				? insertDisabledReason
				: undefined;

	const handleInsertItem = (id: string, snippet: string) => {
		if (!canInsertFeedback || !onInsertFeedback) return;
		const res = onInsertFeedback(snippet);
		if (!res.inserted) {
			toast.info(
				"Ô nhận xét đã đạt giới hạn 5.000 ký tự — hãy rút gọn bớt nội dung để chèn thêm.",
			);
			return;
		}
		setInsertedIds((prev) => {
			const next = new Set(prev);
			next.add(id);
			return next;
		});
		if (res.truncated) {
			toast.info(
				"Đã chèn nhưng một phần nội dung bị rút gọn do gần giới hạn 5.000 ký tự.",
			);
		} else {
			toast.success("Đã chèn vào ô nhận xét.");
		}
		setLiveMessage("Đã chèn mục vào ô nhận xét cho học viên.");
	};

	const onTabKeyDown = (
		e: ReactKeyboardEvent<HTMLButtonElement>,
		current: SuggestionTab,
	) => {
		if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
			e.preventDefault();
			const next: SuggestionTab = current === "grammar" ? "idea" : "grammar";
			setActiveTab(next);
			(next === "grammar" ? grammarTabRef : ideaTabRef).current?.focus();
		} else if (e.key === "Home") {
			e.preventDefault();
			setActiveTab("grammar");
			grammarTabRef.current?.focus();
		} else if (e.key === "End") {
			e.preventDefault();
			setActiveTab("idea");
			ideaTabRef.current?.focus();
		}
	};

	const failedMeta =
		uiStatus === "failed" ? errorCopyFor(analysis?.errorCode ?? null) : null;

	const renderSegment = (
		seg: SpeakingTranscriptSegment,
		bounds?: { start: number; end: number },
	) => {
		const sliceStart = bounds ? Math.max(seg.start, bounds.start) : seg.start;
		const sliceEnd = bounds ? Math.min(seg.end, bounds.end) : seg.end;
		if (sliceEnd <= sliceStart) return null;
		const textSlice =
			sliceStart === seg.start && sliceEnd === seg.end
				? seg.text
				: seg.text.slice(sliceStart - seg.start, sliceEnd - seg.start);

		if (!seg.grammar && !seg.idea) {
			return (
				<span key={sliceStart} data-start={sliceStart}>
					{textSlice}
				</span>
			);
		}

		const g = seg.grammar;
		const id = seg.idea;
		const isGrammarFirst = g !== null && g.issue.start === seg.start;
		const isIdeaFirst = id !== null && id.idea.start === seg.start;
		const showGrammarEnd =
			seg.grammarEnd !== null && (!bounds || sliceEnd === seg.end);
		const showIdeaEnd =
			seg.ideaEnd !== null && (!bounds || sliceEnd === seg.end);

		const targetType: SuggestionTab = g ? "grammar" : "idea";
		const targetId = g ? g.issue.id : (id?.idea.id ?? "");
		const isActive =
			(g &&
				activeHighlight?.type === "grammar" &&
				activeHighlight.id === g.issue.id) ||
			(id &&
				activeHighlight?.type === "idea" &&
				activeHighlight.id === id.idea.id);

		const markLabel = g
			? `Lỗi ngữ pháp G${g.n}: “${g.issue.quote}”${g.issue.correction ? ` → “${g.issue.correction}”` : ""}`
			: id
				? `Mở rộng ý Ý${id.n}: ${id.idea.title}`
				: "";

		return (
			<span key={sliceStart}>
				{/* biome-ignore lint/a11y/useSemanticElements: <button> chặn bôi đen văn bản bên trong — mark cần vừa chọn được chữ vừa bấm/Enter để nhảy tới thẻ lỗi */}
				<span
					ref={(el) => {
						if (el) {
							if (g && isGrammarFirst) {
								markRefs.current.set(`grammar:${g.issue.id}`, el);
							}
							if (id && isIdeaFirst) {
								markRefs.current.set(`idea:${id.idea.id}`, el);
							}
						} else {
							if (g && isGrammarFirst) {
								markRefs.current.delete(`grammar:${g.issue.id}`);
							}
							if (id && isIdeaFirst) {
								markRefs.current.delete(`idea:${id.idea.id}`);
							}
						}
					}}
					role="button"
					tabIndex={0}
					data-start={sliceStart}
					data-testid={g ? "speaking-grammar-mark" : "speaking-idea-mark"}
					data-item-id={targetId}
					data-active={isActive ? "true" : "false"}
					data-overlap={seg.overlap ? "true" : "false"}
					aria-label={markLabel}
					onClick={() => jumpToCard(targetType, targetId)}
					onKeyDown={(e) => {
						if (e.key === "Enter" || e.key === " ") {
							e.preventDefault();
							jumpToCard(targetType, targetId);
						}
					}}
					className={cn(
						"cursor-pointer rounded-xs focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
						seg.overlap
							? "border-class-1 border-b-2 border-dashed bg-class-5-soft underline decoration-2 decoration-class-5 decoration-wavy underline-offset-4"
							: g
								? "bg-class-5-soft underline decoration-2 decoration-class-5 decoration-wavy underline-offset-4"
								: "bg-class-1-soft underline decoration-2 decoration-class-1 decoration-dashed underline-offset-4",
						isActive && "ring-2 ring-ring",
					)}
				>
					{textSlice}
				</span>
				{showGrammarEnd && seg.grammarEnd && (
					<sup
						data-at={seg.grammarEnd.at}
						aria-hidden="true"
						onClick={() =>
							jumpToCard("grammar", seg.grammarEnd?.issue.id ?? "")
						}
						className="ml-0.5 inline-flex cursor-pointer select-none items-center rounded-full border border-class-5/60 bg-class-5-soft px-1 py-0 font-sans font-semibold text-[10px] text-foreground tabular-nums leading-tight"
					>
						G{seg.grammarEnd.n}
					</sup>
				)}
				{showIdeaEnd && seg.ideaEnd && (
					<sup
						data-at={seg.ideaEnd.at}
						aria-hidden="true"
						onClick={() => jumpToCard("idea", seg.ideaEnd?.idea.id ?? "")}
						className="ml-0.5 inline-flex cursor-pointer select-none items-center rounded border border-class-1/60 bg-class-1-soft px-1 py-0 font-sans font-semibold text-[10px] text-foreground tabular-nums leading-tight"
					>
						Ý{seg.ideaEnd.n}
					</sup>
				)}
			</span>
		);
	};

	const skippedFileSummaries =
		isMultiFile && mediaItems && (analysis?.skippedFiles?.length ?? 0) > 0
			? (analysis?.skippedFiles ?? []).map((sf) => {
					const matchedIdx = mediaItems.findIndex((m) => m.id === sf.mediaId);
					const displayOrd = matchedIdx >= 0 ? matchedIdx + 1 : sf.ordinal;
					const displayName =
						matchedIdx >= 0
							? (mediaItems[matchedIdx]?.name ?? sf.name)
							: sf.name;
					return `File ${displayOrd} (${displayName}): ${shortReasonForSkipped(sf.reason)}`;
				})
			: [];

	const partialWarningText =
		isPartialReady && parsedMultiFile && mediaItems
			? (() => {
					const skippedSections = parsedMultiFile.sections.filter(
						(sec) => sec.status === "too_large" || sec.status === "error",
					);
					if (skippedSections.length === 1) {
						const only = skippedSections[0];
						if (!only) return "";
						return `1/${mediaItems.length} file không tạo được transcript tự động (File ${only.ordinal} · ${only.media.name}: ${shortReasonForSkipped(only.skipReason)}). Các file còn lại đã được phân tích bên dưới — vui lòng nghe trực tiếp File ${only.ordinal} qua trình phát phía trên.`;
					}
					return `${parsedMultiFile.skippedCount}/${mediaItems.length} file không tạo được transcript tự động. Các file còn lại đã được phân tích bình thường bên dưới — xem chi tiết lý do từng file và nghe trực tiếp qua trình phát phía trên.`;
				})()
			: null;

	return (
		<section
			aria-label="Transcript và phân tích bài nói"
			data-testid="speaking-transcript-panel"
			data-status={uiStatus}
			data-readonly={readOnly ? "true" : "false"}
			className="@container mt-4 flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-3 sm:p-4"
		>
			<p
				className="sr-only"
				aria-live="polite"
				data-testid="speaking-transcript-live-status"
			>
				{liveMessage}
			</p>

			{/* Header */}
			<div
				data-testid="speaking-transcript-header"
				className="flex @md:flex-row flex-col @md:items-center @md:justify-between gap-2.5 border-border border-b pb-3"
			>
				<div className="flex min-w-0 flex-wrap items-center gap-2">
					<h3 className="font-semibold text-foreground text-sm">
						Transcript bài nói
					</h3>
					{hasTranscript && (
						<span
							data-testid="speaking-transcript-word-count"
							className="rounded-md bg-muted px-2 py-0.5 font-medium text-muted-foreground text-xs tabular-nums"
						>
							{wordCount} từ
						</span>
					)}
					<Badge
						variant={
							uiStatus === "loading-transcribing" ||
							uiStatus === "loading-analyzing"
								? "secondary"
								: "outline"
						}
						data-testid="speaking-transcript-status-badge"
						data-status={uiStatus}
						data-partial={isPartialReady ? "true" : undefined}
					>
						{uiStatus === "loading-transcribing" ? (
							<>
								<Loader2
									aria-hidden="true"
									className="size-3 animate-spin motion-reduce:animate-none"
								/>
								{mediaIsVideo
									? "Đang tách âm thanh…"
									: "Đang chuyển giọng nói…"}
							</>
						) : uiStatus === "loading-analyzing" ? (
							<>
								<Loader2
									aria-hidden="true"
									className="size-3 animate-spin motion-reduce:animate-none"
								/>
								Đang phân tích…
							</>
						) : isPartialReady && parsedMultiFile && mediaItems ? (
							<>
								<span
									aria-hidden="true"
									className="size-1.5 rounded-full bg-warn"
								/>
								{`Đã phân tích (${parsedMultiFile.transcribedCount}/${mediaItems.length} file)`}
							</>
						) : uiStatus === "ready" && isShortSpeech ? (
							<>
								<span
									aria-hidden="true"
									className="size-1.5 rounded-full bg-warn"
								/>
								Bài nói ngắn
							</>
						) : uiStatus === "ready" ? (
							<>
								<span
									aria-hidden="true"
									className="size-1.5 rounded-full bg-success"
								/>
								Đã phân tích
							</>
						) : uiStatus === "failed" ? (
							<>
								<span
									aria-hidden="true"
									className={cn(
										"size-1.5 rounded-full",
										failedMeta?.tone === "warn"
											? "bg-warn"
											: failedMeta?.tone === "neutral"
												? "bg-muted-foreground"
												: "bg-destructive",
									)}
								/>
								Chưa phân tích được
							</>
						) : (
							<>
								<span
									aria-hidden="true"
									className="size-1.5 rounded-full bg-muted-foreground"
								/>
								Chưa có transcript
							</>
						)}
					</Badge>
				</div>

				<div className="flex flex-wrap items-center gap-1.5">
					{hasTranscript && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							data-testid="speaking-transcript-copy-btn"
							onClick={() => void handleCopyTranscript()}
						>
							{copied ? (
								<Check aria-hidden="true" className="size-3.5 text-success" />
							) : (
								<Copy aria-hidden="true" className="size-3.5" />
							)}
							{copied ? "Đã sao chép" : "Sao chép"}
						</Button>
					)}
					{uiStatus === "idle" && !readOnly && (
						<Button
							type="button"
							variant="default"
							size="sm"
							disabled={mutating}
							data-testid="speaking-transcript-start-btn"
							onClick={() => void runTrigger("full")}
						>
							<RefreshCw aria-hidden="true" className="size-3.5" />
							Tạo transcript &amp; phân tích
						</Button>
					)}
					{uiStatus === "ready" && !readOnly && (
						<Button
							ref={reanalyzeBtnRef}
							type="button"
							variant="outline"
							size="sm"
							disabled={mutating}
							data-testid="speaking-transcript-reanalyze-btn"
							onClick={handleReanalyzeClick}
						>
							<RefreshCw aria-hidden="true" className="size-3.5" />
							Phân tích lại
						</Button>
					)}
					{uiStatus === "failed" && isRetryable && !readOnly && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={mutating}
							data-testid="speaking-transcript-retry-btn"
							onClick={() =>
								void runTrigger(hasTranscript ? "reanalyze" : "full")
							}
						>
							<RefreshCw aria-hidden="true" className="size-3.5" />
							{hasTranscript ? "Thử phân tích lại" : "Thử lại"}
						</Button>
					)}
				</div>
			</div>

			{readOnly && (
				<p
					data-testid="speaking-transcript-readonly-notice"
					className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-muted-foreground text-xs"
				>
					Bài đã chốt điểm — transcript và các ghi chú đang ở chế độ chỉ đọc.
				</p>
			)}

			{reanalyzeConfirmOpen && !readOnly && (
				<div
					role="alertdialog"
					aria-label="Xác nhận phân tích lại bài nói"
					data-testid="speaking-transcript-reanalyze-confirm"
					className="flex flex-col gap-2.5 rounded-lg border border-warn/60 bg-warn-soft p-3 text-foreground text-xs"
					onKeyDown={(e) => {
						if (e.key === "Escape") {
							setReanalyzeConfirmOpen(false);
							reanalyzeBtnRef.current?.focus();
						}
					}}
				>
					<p>
						Phân tích lại bằng AI sẽ làm mới các gợi ý AI hiện tại. Các ghi chú
						do giáo viên thêm hoặc đã sửa vẫn được giữ nguyên.
					</p>
					<div className="flex flex-wrap items-center gap-2">
						<Button
							type="button"
							variant="default"
							size="sm"
							disabled={mutating}
							data-testid="speaking-transcript-reanalyze-confirm-btn"
							onClick={() => void runTrigger("reanalyze")}
						>
							Xác nhận phân tích lại
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							data-testid="speaking-transcript-reanalyze-cancel-btn"
							onClick={() => {
								setReanalyzeConfirmOpen(false);
								reanalyzeBtnRef.current?.focus();
							}}
						>
							Huỷ
						</Button>
					</div>
				</div>
			)}

			{actionError && (
				<p
					role="alert"
					className="rounded-lg border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-xs"
				>
					{actionError}
				</p>
			)}

			{/* Idle state */}
			{uiStatus === "idle" && (
				<div className="rounded-lg border border-border border-dashed bg-muted/20 p-4 text-muted-foreground text-sm">
					Chưa có transcript cho bài nói này.{" "}
					{readOnly
						? "Bài đã chốt điểm nên không tự động tạo transcript mới."
						: "Tạo transcript tự động để rà lỗi ngữ pháp và gợi ý mở rộng ý."}
				</div>
			)}

			{/* Loading transcribing or analyzing without text */}
			{(uiStatus === "loading-transcribing" ||
				(uiStatus === "loading-analyzing" && !hasTranscript)) && (
				<div
					data-testid="speaking-transcript-loading"
					data-phase={
						uiStatus === "loading-transcribing" ? "transcribing" : "analyzing"
					}
					className="flex flex-col gap-3 rounded-lg border border-border bg-muted/25 p-4"
				>
					<ol className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
						<li className="inline-flex items-center gap-1.5 font-medium text-foreground">
							{uiStatus === "loading-transcribing" ? (
								<Loader2
									aria-hidden="true"
									className="size-3.5 animate-spin text-primary motion-reduce:animate-none"
								/>
							) : (
								<CheckCircle2
									aria-hidden="true"
									className="size-3.5 text-success"
								/>
							)}
							{uiStatus === "loading-transcribing" && mediaIsVideo
								? "1. Tách âm thanh từ video & chuyển thành văn bản"
								: "1. Chuyển giọng nói thành văn bản"}
						</li>
						<li
							className={cn(
								"inline-flex items-center gap-1.5",
								uiStatus === "loading-analyzing"
									? "font-medium text-foreground"
									: "text-muted-foreground",
							)}
						>
							{uiStatus === "loading-analyzing" && (
								<Loader2
									aria-hidden="true"
									className="size-3.5 animate-spin text-primary motion-reduce:animate-none"
								/>
							)}
							2. Phân tích ngữ pháp &amp; ý tưởng
						</li>
					</ol>
					<div className="flex flex-col gap-2">
						<Skeleton className="h-4 w-full rounded" />
						<Skeleton className="h-4 w-11/12 rounded" />
						<Skeleton className="h-4 w-4/5 rounded" />
						<Skeleton className="h-4 w-2/3 rounded" />
					</div>
					<p className="text-muted-foreground text-xs">
						{uiStatus === "loading-transcribing" && mediaIsVideo
							? "Hệ thống đang tự động tách riêng phần âm thanh từ video để tạo transcript. Quá trình có thể mất 15–45 giây; bạn vẫn có thể chấm điểm trong lúc chờ."
							: isMultiFile
								? "Thường mất 15–45 giây cho nhiều file. Bạn vẫn có thể nghe bài nói và chấm điểm trong lúc chờ."
								: "Thường mất 10–30 giây. Bạn vẫn có thể nghe bài nói và chấm điểm trong lúc chờ."}
					</p>
				</div>
			)}

			{/* Failed state */}
			{uiStatus === "failed" && failedMeta && (
				<div
					role={isRetryable ? "alert" : undefined}
					data-testid="speaking-transcript-error"
					data-error-code={
						analysis?.errorCode ?? SPEAKING_ANALYSIS_ERROR_CODES.FAILED
					}
					data-retryable={isRetryable ? "true" : "false"}
					className={cn(
						"flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-foreground text-xs",
						failedMeta.tone === "destructive"
							? "border-destructive/40 bg-destructive-soft"
							: failedMeta.tone === "warn"
								? "border-warn/50 bg-warn-soft"
								: "border-border bg-muted/40",
					)}
				>
					<span className="min-w-0 flex-1 whitespace-normal break-words">
						{skippedFileSummaries.length > 0
							? `${skippedFileSummaries.join("; ")}. Vui lòng nghe trực tiếp các tệp bài nói qua trình phát phía trên để chấm thủ công.`
							: failedMeta.message}
					</span>
					{isRetryable && !readOnly && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={mutating}
							onClick={() =>
								void runTrigger(hasTranscript ? "reanalyze" : "full")
							}
						>
							<RefreshCw aria-hidden="true" className="size-3.5" />
							{hasTranscript ? "Thử phân tích lại" : "Thử lại"}
						</Button>
					)}
				</div>
			)}

			{/* Partial multi-file warning banner */}
			{partialWarningText && parsedMultiFile && (
				<div
					data-testid="speaking-transcript-partial-warning"
					className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn/50 bg-warn-soft px-3.5 py-2.5 text-foreground text-xs"
				>
					<span className="min-w-0 flex-1 whitespace-normal break-words">
						{partialWarningText}
					</span>
					{parsedMultiFile.retryableSkippedCount > 0 && !readOnly && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={mutating}
							data-testid="speaking-transcript-retry-failed-btn"
							onClick={() => void runTrigger("full")}
						>
							<RefreshCw aria-hidden="true" className="size-3.5" />
							Thử lại file lỗi
						</Button>
					)}
				</div>
			)}

			{parsedMultiFile?.formatFallback && (
				<p
					data-testid="speaking-transcript-partial-warning"
					className="rounded-lg border border-warn/50 bg-warn-soft px-3.5 py-2.5 text-foreground text-xs"
				>
					Không thể tách phân đoạn theo từng file cho bản transcript này — đang
					hiển thị toàn bộ transcript gốc.
				</p>
			)}

			{/* Short speech banner */}
			{isShortSpeech && (
				<p
					data-testid="speaking-transcript-short-banner"
					className="rounded-lg border border-warn/50 bg-warn-soft px-3.5 py-2.5 text-foreground text-xs"
				>
					Bài nói có ít hơn 15 từ nên AI bỏ qua phân tích tự động. Bạn vẫn có
					thể bôi đen để tự thêm ghi chú hoặc nghe trực tiếp bài nói.
				</p>
			)}

			{/* Transcript body + legend + selection bar */}
			{hasTranscript && (
				<>
					{uiStatus === "loading-analyzing" && (
						<div
							data-testid="speaking-transcript-loading"
							data-phase="analyzing"
							className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-foreground text-xs"
						>
							<Loader2
								aria-hidden="true"
								className="size-3.5 animate-spin text-primary motion-reduce:animate-none"
							/>
							<span>
								Đã có transcript. Đang phân tích lỗi ngữ pháp và gợi ý mở rộng
								ý…
							</span>
						</div>
					)}

					<ul
						aria-label="Chú giải đánh dấu transcript"
						data-testid="speaking-transcript-legend"
						className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-muted-foreground text-xs"
					>
						<li className="inline-flex items-center gap-1.5">
							<span
								aria-hidden="true"
								className="rounded-sm bg-class-5-soft px-1 text-foreground underline decoration-2 decoration-class-5 decoration-wavy underline-offset-3"
							>
								abc
							</span>
							<span
								aria-hidden="true"
								className="rounded-full border border-class-5/60 bg-class-5-soft px-1.5 py-0 font-sans font-semibold text-[10px] text-foreground tabular-nums"
							>
								G1
							</span>
							<span>Lỗi ngữ pháp</span>
							<span className="sr-only">(gạch sóng, ký hiệu G)</span>
						</li>
						<li className="inline-flex items-center gap-1.5">
							<span
								aria-hidden="true"
								className="rounded-sm bg-class-1-soft px-1 text-foreground underline decoration-2 decoration-class-1 decoration-dashed underline-offset-3"
							>
								abc
							</span>
							<span
								aria-hidden="true"
								className="rounded border border-class-1/60 bg-class-1-soft px-1.5 py-0 font-sans font-semibold text-[10px] text-foreground tabular-nums"
							>
								Ý1
							</span>
							<span>Gợi ý mở rộng ý</span>
							<span className="sr-only">(gạch đứt, ký hiệu Ý)</span>
						</li>
					</ul>

					<div
						ref={bodyRef}
						tabIndex={-1}
						lang="en"
						data-testid="speaking-transcript-body"
						className={cn(
							"overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/30 p-3.5 text-foreground text-sm leading-[1.85] [overflow-wrap:anywhere] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none sm:p-4 sm:text-[15px]",
							isMultiFile
								? "max-h-[340px] sm:max-h-[420px]"
								: "max-h-[260px] sm:max-h-[320px]",
						)}
					>
						{parsedMultiFile && !parsedMultiFile.formatFallback ? (
							<div className="flex flex-col gap-4">
								{parsedMultiFile.sections.map((section) => {
									const totalFiles = parsedMultiFile.sections.length;
									const skippedUi =
										section.status === "error"
											? perFileSkippedMessage(section.media, section.skipReason)
											: null;
									return (
										<div
											key={section.media.id}
											data-testid="speaking-transcript-file-section"
											data-file-index={section.ordinal}
											data-file-status={section.status}
											className="flex flex-col gap-2 rounded-lg border border-border/80 bg-card/60 p-3"
										>
											<div
												data-testid="speaking-transcript-file-header"
												data-transcript-chrome="true"
												lang="vi"
												className="flex select-none flex-wrap items-center justify-between gap-2 border-border/70 border-b pb-1.5"
											>
												<div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
													<span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono font-semibold text-[11px] text-foreground tabular-nums">
														File {section.ordinal}/{totalFiles}
													</span>
													<span
														className="min-w-0 truncate font-sans text-muted-foreground text-xs"
														title={section.media.name}
													>
														{section.media.name}
													</span>
													{section.status === "ready" && (
														<span className="shrink-0 font-sans text-muted-foreground text-xs tabular-nums">
															{section.wordCount} từ
														</span>
													)}
													{section.status === "too_large" && (
														<span className="shrink-0 rounded border border-warn/50 bg-warn-soft px-1.5 py-0.5 font-medium font-sans text-[11px] text-foreground">
															&gt; 25 MB · Không hỗ trợ transcript
														</span>
													)}
												</div>
												<Button
													type="button"
													variant="ghost"
													size="sm"
													data-testid="speaking-transcript-play-file-btn"
													aria-label={`Nghe File ${section.ordinal}: ${section.media.name}`}
													className="h-7 shrink-0 px-2 font-sans text-xs"
													onClick={() => {
														onSelectMediaFile?.(section.ordinal - 1);
														setLiveMessage(
															`Đã chọn File ${section.ordinal}: ${section.media.name} trên trình phát.`,
														);
													}}
												>
													<Play aria-hidden="true" className="size-3" />
													Nghe
												</Button>
											</div>

											{section.status === "ready" &&
											section.contentStart !== null &&
											section.contentEnd !== null ? (
												<div>
													{segments.map((seg) =>
														renderSegment(seg, {
															start: section.contentStart as number,
															end: section.contentEnd as number,
														}),
													)}
												</div>
											) : section.status === "too_large" ? (
												<div
													data-testid="speaking-transcript-file-warning"
													data-transcript-chrome="true"
													lang="vi"
													className="select-none rounded-md border border-warn/50 bg-warn-soft px-3 py-2 font-sans text-foreground text-xs leading-relaxed"
												>
													{`Tệp này (${formatMediaSize(section.media.size)}) vượt quá giới hạn 25 MB để tạo transcript tự động. Vui lòng bấm Nghe để nghe trực tiếp và chấm thủ công.`}
												</div>
											) : section.status === "error" && skippedUi ? (
												<div
													data-testid="speaking-transcript-file-warning"
													data-transcript-chrome="true"
													lang="vi"
													className={cn(
														"flex select-none flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 font-sans text-foreground text-xs leading-relaxed",
														skippedUi.tone === "destructive"
															? "border-destructive/40 bg-destructive-soft"
															: "border-warn/50 bg-warn-soft",
													)}
												>
													<span className="min-w-0 flex-1 whitespace-normal break-words">
														{skippedUi.message}
													</span>
													{skippedUi.retryable && !readOnly && (
														<Button
															type="button"
															variant="outline"
															size="sm"
															disabled={mutating}
															aria-label={`Thử lại phân tích File ${section.ordinal}: ${section.media.name}`}
															className="h-7 shrink-0 px-2 text-xs"
															onClick={() => void runTrigger("full")}
														>
															<RefreshCw
																aria-hidden="true"
																className="size-3"
															/>
															Thử lại
														</Button>
													)}
												</div>
											) : section.status === "processing" ? (
												<div
													data-transcript-chrome="true"
													className="flex select-none flex-col gap-1.5 py-1"
												>
													<Skeleton className="h-3.5 w-4/5 rounded" />
													<Skeleton className="h-3.5 w-2/3 rounded" />
												</div>
											) : (
												<p
													data-transcript-chrome="true"
													lang="vi"
													className="select-none font-sans text-muted-foreground text-xs"
												>
													Chưa có nội dung transcript cho tệp này.
												</p>
											)}
										</div>
									);
								})}
							</div>
						) : (
							segments.map((seg) => renderSegment(seg))
						)}
					</div>

					{/* Selection bar */}
					{!readOnly && (
						<div
							data-testid="speaking-transcript-selection-bar"
							className="flex @md:flex-row flex-col @md:items-center @md:justify-between gap-2 rounded-lg border border-border bg-muted/25 px-3 py-2.5 text-xs"
						>
							<div className="min-w-0 flex-1">
								{uiStatus === "loading-analyzing" ? (
									<span className="text-muted-foreground">
										Đang phân tích gợi ý AI…
									</span>
								) : selectionError ? (
									<p role="alert" className="font-medium text-destructive">
										{selectionError}
									</p>
								) : selection ? (
									<p className="break-words text-foreground">
										Đã chọn:{" "}
										<span lang="en" className="font-medium">
											“{excerpt(selection.quote, 80)}”
										</span>
									</p>
								) : (
									<span className="text-muted-foreground">
										Bôi đen một đoạn trong transcript để thêm lỗi ngữ pháp hoặc
										gợi ý mở rộng ý.
									</span>
								)}
							</div>
							<Button
								ref={addHighlightBtnRef}
								type="button"
								variant="outline"
								size="sm"
								disabled={!canEditNotes || !selection || mutating}
								data-testid="speaking-transcript-add-highlight-btn"
								className="@md:w-auto w-full shrink-0"
								onMouseDown={(e) => e.preventDefault()}
								onClick={openHighlightFormFromSelection}
							>
								<Plus aria-hidden="true" className="size-3.5" />
								Thêm ghi chú từ đoạn đã chọn
							</Button>
						</div>
					)}

					{/* Inline highlight form from selection */}
					{highlightForm && !readOnly && (
						<fieldset
							data-testid="speaking-transcript-highlight-form"
							aria-label="Tạo ghi chú mới"
							className="m-0 flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-muted/20 p-3.5"
							onKeyDown={(e) => {
								if (e.key === "Escape") {
									e.preventDefault();
									closeHighlightForm();
								}
							}}
						>
							<div
								lang="en"
								className="break-words rounded-md bg-muted px-3 py-2 text-foreground text-sm"
							>
								“{highlightForm.span.quote}”
							</div>

							<fieldset
								aria-label="Loại ghi chú"
								className="m-0 grid min-w-0 grid-cols-2 rounded-lg border-0 bg-muted p-[3px]"
							>
								<button
									type="button"
									aria-pressed={highlightForm.type === "grammar"}
									data-testid="speaking-transcript-type-grammar-btn"
									onClick={() => {
										setHighlightFormError(null);
										setHighlightForm((prev) =>
											prev ? { ...prev, type: "grammar" } : prev,
										);
									}}
									className={cn(
										"rounded-md px-2 py-1.5 font-medium text-xs transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
										highlightForm.type === "grammar"
											? "bg-background text-foreground shadow-sm"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									Lỗi ngữ pháp
								</button>
								<button
									type="button"
									aria-pressed={highlightForm.type === "idea"}
									data-testid="speaking-transcript-type-idea-btn"
									onClick={() => {
										setHighlightFormError(null);
										setHighlightForm((prev) =>
											prev ? { ...prev, type: "idea" } : prev,
										);
									}}
									className={cn(
										"rounded-md px-2 py-1.5 font-medium text-xs transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
										highlightForm.type === "idea"
											? "bg-background text-foreground shadow-sm"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									Mở rộng ý
								</button>
							</fieldset>

							{highlightFormOverlapMsg && (
								<p
									role="alert"
									className="font-medium text-destructive text-xs"
								>
									{highlightFormOverlapMsg}
								</p>
							)}
							{highlightFormLimitMsg && (
								<p
									role="alert"
									className="font-medium text-destructive text-xs"
								>
									{highlightFormLimitMsg}
								</p>
							)}

							{highlightForm.type === "grammar" ? (
								<div className="flex flex-col gap-3">
									<Field label="Cách sửa (tiếng Anh)">
										<Input
											maxLength={SPEAKING_CORRECTION_MAX}
											placeholder="Ví dụ: yesterday I went to the park"
											value={highlightForm.correction}
											onChange={(e) =>
												setHighlightForm((prev) =>
													prev ? { ...prev, correction: e.target.value } : prev,
												)
											}
										/>
									</Field>
									<Field label="Giải thích (tiếng Việt)">
										<Textarea
											rows={2}
											maxLength={SPEAKING_EXPLANATION_MAX}
											placeholder="Ví dụ: Dùng thì quá khứ đơn (went) vì có mốc thời gian yesterday."
											value={highlightForm.explanation}
											className="text-base md:text-sm"
											onChange={(e) =>
												setHighlightForm((prev) =>
													prev
														? { ...prev, explanation: e.target.value }
														: prev,
												)
											}
										/>
									</Field>
								</div>
							) : (
								<div className="flex flex-col gap-3">
									<Field label="Tiêu đề / Điểm ý *" required>
										<Input
											maxLength={SPEAKING_IDEA_TITLE_MAX}
											placeholder="Ví dụ: Mở rộng nguyên nhân và cảm xúc cá nhân"
											value={highlightForm.title}
											onChange={(e) =>
												setHighlightForm((prev) =>
													prev ? { ...prev, title: e.target.value } : prev,
												)
											}
										/>
									</Field>
									<Field label="Phân tích thiếu ý">
										<Textarea
											rows={2}
											maxLength={SPEAKING_IDEA_GAP_MAX}
											placeholder="Ví dụ: Học viên mới nêu hoạt động, chưa giải thích vì sao thích."
											value={highlightForm.currentGap}
											className="text-base md:text-sm"
											onChange={(e) =>
												setHighlightForm((prev) =>
													prev ? { ...prev, currentGap: e.target.value } : prev,
												)
											}
										/>
									</Field>
									<Field label="Gợi ý mở rộng *" required>
										<Textarea
											rows={2}
											maxLength={SPEAKING_IDEA_SUGGESTION_MAX}
											placeholder="Ví dụ: Thêm 1–2 câu nói về lý do chuyến đi đáng nhớ và cảm nhận sau đó."
											value={highlightForm.suggestion}
											className="text-base md:text-sm"
											onChange={(e) =>
												setHighlightForm((prev) =>
													prev ? { ...prev, suggestion: e.target.value } : prev,
												)
											}
										/>
									</Field>
									<Field label="Mẫu câu tiếng Anh gợi ý">
										<Textarea
											rows={2}
											maxLength={SPEAKING_IDEA_SAMPLE_MAX}
											placeholder="Ví dụ: What made it unforgettable was that we hadn't met for months."
											value={highlightForm.samplePhrase}
											className="text-base md:text-sm"
											onChange={(e) =>
												setHighlightForm((prev) =>
													prev
														? { ...prev, samplePhrase: e.target.value }
														: prev,
												)
											}
										/>
									</Field>
								</div>
							)}

							{highlightFormError && (
								<p role="alert" className="text-destructive text-xs">
									{highlightFormError}
								</p>
							)}

							<div className="flex flex-wrap justify-end gap-2">
								<Button
									type="button"
									variant="outline"
									size="sm"
									data-testid="speaking-transcript-form-cancel-btn"
									onClick={closeHighlightForm}
								>
									Huỷ
								</Button>
								<Button
									type="button"
									variant="default"
									size="sm"
									disabled={
										mutating ||
										Boolean(highlightFormOverlapMsg) ||
										Boolean(highlightFormLimitMsg)
									}
									data-testid="speaking-transcript-form-save-btn"
									onClick={() => void saveNewHighlight()}
								>
									Lưu ghi chú
								</Button>
							</div>
						</fieldset>
					)}
				</>
			)}

			{/* Suggestions Tabs & Cards (ready, loading-analyzing with transcript, or failed with partial transcript) */}
			{hasTranscript && (
				<div
					data-testid="speaking-suggestions-section"
					className="flex flex-col gap-3 border-border border-t pt-3"
				>
					{atFeedbackLimit && !readOnly && (
						<p
							id="speaking-feedback-limit-note"
							data-testid="speaking-feedback-limit-note"
							className="rounded-lg border border-warn/50 bg-warn-soft px-3 py-2 text-foreground text-xs"
						>
							Ô nhận xét đã đạt giới hạn 5.000 ký tự — hãy rút gọn bớt nội dung
							để chèn thêm.
						</p>
					)}

					<div
						role="tablist"
						aria-label="Phân loại gợi ý Speaking"
						data-testid="speaking-suggestions-tabs"
						className="grid w-full grid-cols-2 rounded-lg bg-muted p-[3px] text-muted-foreground"
					>
						<button
							ref={grammarTabRef}
							type="button"
							role="tab"
							id="speaking-tab-grammar"
							aria-selected={activeTab === "grammar"}
							aria-controls="speaking-panel-grammar"
							tabIndex={activeTab === "grammar" ? 0 : -1}
							disabled={uiStatus === "loading-analyzing"}
							data-testid="speaking-suggestions-tab-grammar"
							onClick={() => setActiveTab("grammar")}
							onKeyDown={(e) => onTabKeyDown(e, "grammar")}
							className={cn(
								"inline-flex items-center justify-center rounded-md px-2 py-1.5 font-medium text-xs transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-60",
								activeTab === "grammar"
									? "bg-background text-foreground shadow-sm"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							<span>Lỗi ngữ pháp</span>
							<span
								aria-hidden="true"
								className="ml-1.5 rounded-full bg-muted-foreground/15 px-1.5 py-0.2 text-[11px] tabular-nums"
							>
								{grammarIssues.length}
							</span>
						</button>
						<button
							ref={ideaTabRef}
							type="button"
							role="tab"
							id="speaking-tab-idea"
							aria-selected={activeTab === "idea"}
							aria-controls="speaking-panel-idea"
							tabIndex={activeTab === "idea" ? 0 : -1}
							disabled={uiStatus === "loading-analyzing"}
							data-testid="speaking-suggestions-tab-idea"
							onClick={() => setActiveTab("idea")}
							onKeyDown={(e) => onTabKeyDown(e, "idea")}
							className={cn(
								"inline-flex items-center justify-center rounded-md px-2 py-1.5 font-medium text-xs transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-60",
								activeTab === "idea"
									? "bg-background text-foreground shadow-sm"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							<span>Mở rộng ý</span>
							<span
								aria-hidden="true"
								className="ml-1.5 rounded-full bg-muted-foreground/15 px-1.5 py-0.2 text-[11px] tabular-nums"
							>
								{ideaSuggestions.length}
							</span>
						</button>
					</div>

					{uiStatus === "loading-analyzing" ? (
						<div className="flex flex-col gap-2">
							<Skeleton className="h-24 w-full rounded-lg" />
							<Skeleton className="h-24 w-full rounded-lg" />
						</div>
					) : activeTab === "grammar" ? (
						<div
							role="tabpanel"
							id="speaking-panel-grammar"
							aria-labelledby="speaking-tab-grammar"
							data-testid="speaking-panel-grammar"
							className="flex flex-col gap-2.5 lg:max-h-[440px] lg:overflow-y-auto lg:pr-1"
						>
							{grammarIssues.length === 0 ? (
								<div
									data-testid="speaking-grammar-empty"
									className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/20 p-3.5 text-xs"
								>
									<CheckCircle2
										aria-hidden="true"
										className="mt-0.5 size-4 shrink-0 text-success"
									/>
									<div className="flex flex-col gap-0.5">
										<p className="font-medium text-foreground">
											Không phát hiện lỗi ngữ pháp nổi bật trong transcript.
										</p>
										{!readOnly && (
											<p className="text-muted-foreground">
												Bạn vẫn có thể bôi đen đoạn bất kỳ trên transcript để tự
												ghi chú.
											</p>
										)}
									</div>
								</div>
							) : (
								<ul className="flex flex-col gap-2.5">
									{grammarIssues.map((issue, idx) => {
										const n = idx + 1;
										const isActive =
											activeHighlight?.type === "grammar" &&
											activeHighlight.id === issue.id;
										const isLocated =
											issue.start !== null && issue.end !== null;
										const isEditing = editingGrammar?.id === issue.id;
										const isConfirmingDel =
											confirmDelete?.type === "grammar" &&
											confirmDelete.id === issue.id;

										const fileOrdinal =
											parsedMultiFile && !parsedMultiFile.formatFallback
												? findSectionOrdinalForOffset(
														parsedMultiFile.sections,
														issue.start,
													)
												: null;

										return (
											<li
												key={issue.id}
												ref={(el) => {
													if (el) {
														cardRefs.current.set(`grammar:${issue.id}`, el);
													} else {
														cardRefs.current.delete(`grammar:${issue.id}`);
													}
												}}
												tabIndex={-1}
												data-testid="speaking-grammar-card"
												data-item-id={issue.id}
												data-source={issue.source}
												data-active={isActive ? "true" : "false"}
												className={cn(
													"flex flex-col gap-2 rounded-lg border border-border border-l-4 border-l-class-5 bg-card p-3 transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none sm:p-3.5",
													isActive && "border-primary ring-1 ring-primary",
												)}
											>
												<div className="flex flex-wrap items-center justify-between gap-2">
													<div className="flex flex-wrap items-center gap-1.5">
														<button
															type="button"
															disabled={!isLocated}
															data-testid="speaking-grammar-jump-btn"
															aria-label={`Xem lỗi ngữ pháp G${n} trong transcript`}
															onClick={() => jumpToMark("grammar", issue.id)}
															className="min-h-7 min-w-8 rounded-full border border-class-5/60 bg-class-5-soft px-2 font-sans font-semibold text-foreground text-xs tabular-nums transition-colors hover:bg-class-5-soft/80 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
														>
															G{n}
														</button>
														{fileOrdinal !== null && (
															<span
																data-testid="speaking-item-file-badge"
																className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums"
															>
																File {fileOrdinal}
															</span>
														)}
														<Badge
															variant={
																issue.source === "ai" ? "secondary" : "outline"
															}
															data-testid="speaking-grammar-source-badge"
															title={
																issue.source === "ai"
																	? "Gợi ý tự động từ AI"
																	: "Ghi chú của giáo viên"
															}
														>
															{issue.source === "ai" ? "AI" : "GV"}
														</Badge>
														<span className="text-muted-foreground text-xs">
															{GRAMMAR_CATEGORY_LABELS[issue.category]}
														</span>
														{insertedIds.has(issue.id) && (
															<span className="inline-flex items-center gap-1 font-medium text-success text-xs">
																<Check aria-hidden="true" className="size-3" />
																Đã chèn
															</span>
														)}
													</div>

													{!readOnly && (
														<div className="flex items-center gap-1">
															<Button
																type="button"
																variant="ghost"
																size="icon-sm"
																disabled={mutating}
																data-testid="speaking-grammar-edit-btn"
																aria-label={`Sửa lỗi ngữ pháp G${n}`}
																onClick={() => {
																	setEditGrammarError(null);
																	setConfirmDelete(null);
																	setEditingGrammar({
																		id: issue.id,
																		quote: issue.quote,
																		correction: issue.correction,
																		explanation: issue.explanation,
																	});
																}}
															>
																<Pencil
																	aria-hidden="true"
																	className="size-3.5"
																/>
															</Button>
															<Button
																type="button"
																variant="ghost"
																size="icon-sm"
																disabled={mutating}
																data-testid="speaking-grammar-delete-btn"
																aria-label={`Xoá lỗi ngữ pháp G${n}`}
																onClick={() => {
																	setEditingGrammar(null);
																	setConfirmDelete({
																		type: "grammar",
																		id: issue.id,
																	});
																}}
															>
																<Trash2
																	aria-hidden="true"
																	className="size-3.5"
																/>
															</Button>
														</div>
													)}
												</div>

												{isEditing && editingGrammar ? (
													<fieldset
														aria-label="Chỉnh sửa lỗi ngữ pháp"
														className="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0 pt-1"
														onKeyDown={(e) => {
															if (e.key === "Escape") {
																e.preventDefault();
																setEditingGrammar(null);
															}
														}}
													>
														<Field label="Trích đoạn lỗi (tiếng Anh)">
															<Input
																maxLength={SPEAKING_QUOTE_MAX}
																value={editingGrammar.quote}
																onChange={(e) =>
																	setEditingGrammar((prev) =>
																		prev
																			? { ...prev, quote: e.target.value }
																			: prev,
																	)
																}
															/>
														</Field>
														<Field label="Cách sửa (tiếng Anh)">
															<Input
																maxLength={SPEAKING_CORRECTION_MAX}
																value={editingGrammar.correction}
																onChange={(e) =>
																	setEditingGrammar((prev) =>
																		prev
																			? { ...prev, correction: e.target.value }
																			: prev,
																	)
																}
															/>
														</Field>
														<Field label="Giải thích (tiếng Việt)">
															<Textarea
																rows={2}
																maxLength={SPEAKING_EXPLANATION_MAX}
																value={editingGrammar.explanation}
																className="text-base md:text-sm"
																onChange={(e) =>
																	setEditingGrammar((prev) =>
																		prev
																			? { ...prev, explanation: e.target.value }
																			: prev,
																	)
																}
															/>
														</Field>
														{editGrammarError && (
															<p
																role="alert"
																className="text-destructive text-xs"
															>
																{editGrammarError}
															</p>
														)}
														<div className="flex justify-end gap-2">
															<Button
																type="button"
																variant="outline"
																size="sm"
																onClick={() => setEditingGrammar(null)}
															>
																Huỷ
															</Button>
															<Button
																type="button"
																variant="default"
																size="sm"
																disabled={mutating}
																onClick={() => void saveEditedGrammar()}
															>
																Lưu
															</Button>
														</div>
													</fieldset>
												) : (
													<div className="flex flex-col gap-1.5 text-sm">
														<div className="break-words">
															<span
																lang="en"
																className="text-muted-foreground line-through decoration-class-5/80"
															>
																{issue.quote}
															</span>
															{issue.correction && (
																<>
																	<span
																		aria-hidden="true"
																		className="mx-1.5 text-muted-foreground"
																	>
																		→
																	</span>
																	<span className="sr-only"> sửa thành </span>
																	<strong
																		lang="en"
																		className="font-semibold text-foreground"
																	>
																		{issue.correction}
																	</strong>
																</>
															)}
														</div>
														{issue.explanation && (
															<p className="break-words text-muted-foreground text-xs leading-relaxed sm:text-sm">
																{issue.explanation}
															</p>
														)}
														{!isLocated && (
															<p className="text-muted-foreground text-xs italic">
																Không tìm thấy đoạn khớp chính xác trong
																transcript — thẻ vẫn được lưu.
															</p>
														)}
													</div>
												)}

												{isConfirmingDel && !readOnly && (
													<div
														role="alertdialog"
														aria-label={`Xác nhận xoá lỗi ngữ pháp G${n}`}
														className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-xs"
														onKeyDown={(e) => {
															if (e.key === "Escape") {
																e.preventDefault();
																setConfirmDelete(null);
															}
														}}
													>
														<span>Xoá lỗi ngữ pháp G{n}?</span>
														<div className="flex items-center gap-1.5">
															<Button
																type="button"
																variant="destructive"
																size="sm"
																disabled={mutating}
																data-testid="speaking-grammar-delete-confirm-btn"
																onClick={() =>
																	void executeDelete("grammar", issue.id)
																}
															>
																Xoá
															</Button>
															<Button
																type="button"
																variant="ghost"
																size="sm"
																onClick={() => setConfirmDelete(null)}
															>
																Huỷ
															</Button>
														</div>
													</div>
												)}

												<div className="flex justify-end pt-0.5">
													<Button
														type="button"
														variant="outline"
														size="sm"
														disabled={!canInsertFeedback}
														title={effectiveInsertTitle}
														aria-describedby={
															atFeedbackLimit && !readOnly
																? "speaking-feedback-limit-note"
																: undefined
														}
														data-testid="speaking-grammar-insert-btn"
														onClick={() =>
															handleInsertItem(
																issue.id,
																formatSpeakingGrammarFeedback(issue),
															)
														}
													>
														<CornerDownRight
															aria-hidden="true"
															className="size-3.5"
														/>
														Chèn vào nhận xét
													</Button>
												</div>
											</li>
										);
									})}
								</ul>
							)}
						</div>
					) : (
						<div
							role="tabpanel"
							id="speaking-panel-idea"
							aria-labelledby="speaking-tab-idea"
							data-testid="speaking-panel-idea"
							className="flex flex-col gap-2.5 lg:max-h-[440px] lg:overflow-y-auto lg:pr-1"
						>
							{!readOnly && (
								<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2">
									<span className="text-muted-foreground text-xs">
										Gợi ý cách phát triển ý và mẫu câu nâng band.
									</span>
									<Button
										ref={addIdeaBtnRef}
										type="button"
										variant="outline"
										size="sm"
										disabled={
											mutating ||
											ideaSuggestions.length >= SPEAKING_IDEA_SUGGESTIONS_MAX
										}
										data-testid="speaking-idea-add-btn"
										onClick={() => {
											setWholeIdeaFormError(null);
											setWholeIdeaForm({
												title: "",
												currentGap: "",
												suggestion: "",
												samplePhrase: "",
											});
										}}
									>
										<Plus aria-hidden="true" className="size-3.5" />
										Thêm gợi ý ý tưởng
									</Button>
								</div>
							)}

							{wholeIdeaForm && !readOnly && (
								<fieldset
									data-testid="speaking-idea-whole-form"
									aria-label="Thêm gợi ý mở rộng ý"
									className="m-0 flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-muted/20 p-3.5"
									onKeyDown={(e) => {
										if (e.key === "Escape") {
											e.preventDefault();
											setWholeIdeaForm(null);
											addIdeaBtnRef.current?.focus();
										}
									}}
								>
									<Field label="Tiêu đề / Điểm ý *" required>
										<Input
											maxLength={SPEAKING_IDEA_TITLE_MAX}
											placeholder="Ví dụ: Bổ sung trải nghiệm cá nhân cụ thể"
											value={wholeIdeaForm.title}
											onChange={(e) =>
												setWholeIdeaForm((prev) =>
													prev ? { ...prev, title: e.target.value } : prev,
												)
											}
										/>
									</Field>
									<Field label="Phân tích thiếu ý">
										<Textarea
											rows={2}
											maxLength={SPEAKING_IDEA_GAP_MAX}
											placeholder="Ví dụ: Chưa nêu ví dụ thực tế để chứng minh quan điểm."
											value={wholeIdeaForm.currentGap}
											className="text-base md:text-sm"
											onChange={(e) =>
												setWholeIdeaForm((prev) =>
													prev ? { ...prev, currentGap: e.target.value } : prev,
												)
											}
										/>
									</Field>
									<Field label="Gợi ý mở rộng *" required>
										<Textarea
											rows={2}
											maxLength={SPEAKING_IDEA_SUGGESTION_MAX}
											placeholder="Ví dụ: Kể thêm 1 kỷ niệm cụ thể theo cấu trúc Who – When – Why."
											value={wholeIdeaForm.suggestion}
											className="text-base md:text-sm"
											onChange={(e) =>
												setWholeIdeaForm((prev) =>
													prev ? { ...prev, suggestion: e.target.value } : prev,
												)
											}
										/>
									</Field>
									<Field label="Mẫu câu tiếng Anh gợi ý">
										<Textarea
											rows={2}
											maxLength={SPEAKING_IDEA_SAMPLE_MAX}
											placeholder="Ví dụ: A vivid example of this was when I visited Da Nang last summer."
											value={wholeIdeaForm.samplePhrase}
											className="text-base md:text-sm"
											onChange={(e) =>
												setWholeIdeaForm((prev) =>
													prev
														? { ...prev, samplePhrase: e.target.value }
														: prev,
												)
											}
										/>
									</Field>
									{wholeIdeaFormError && (
										<p role="alert" className="text-destructive text-xs">
											{wholeIdeaFormError}
										</p>
									)}
									<div className="flex flex-wrap justify-end gap-2">
										<Button
											type="button"
											variant="outline"
											size="sm"
											onClick={() => {
												setWholeIdeaForm(null);
												addIdeaBtnRef.current?.focus();
											}}
										>
											Huỷ
										</Button>
										<Button
											type="button"
											variant="default"
											size="sm"
											disabled={mutating}
											data-testid="speaking-idea-whole-save-btn"
											onClick={() => void saveWholeIdea()}
										>
											Lưu gợi ý
										</Button>
									</div>
								</fieldset>
							)}

							{ideaSuggestions.length === 0 ? (
								<div
									data-testid="speaking-idea-empty"
									className="rounded-lg border border-border bg-muted/20 p-3.5 text-muted-foreground text-xs"
								>
									Chưa có gợi ý mở rộng ý nào cho bài nói này.
									{!readOnly &&
										" Bạn có thể bôi đen đoạn trên transcript hoặc bấm nút + Thêm gợi ý ý tưởng."}
								</div>
							) : (
								<ul className="flex flex-col gap-2.5">
									{ideaSuggestions.map((idea, idx) => {
										const n = idx + 1;
										const isActive =
											activeHighlight?.type === "idea" &&
											activeHighlight.id === idea.id;
										const hasOffset = idea.start !== null && idea.end !== null;
										const isEditing = editingIdea?.id === idea.id;
										const isConfirmingDel =
											confirmDelete?.type === "idea" &&
											confirmDelete.id === idea.id;

										const fileOrdinal =
											parsedMultiFile && !parsedMultiFile.formatFallback
												? findSectionOrdinalForOffset(
														parsedMultiFile.sections,
														idea.start,
													)
												: null;

										return (
											<li
												key={idea.id}
												ref={(el) => {
													if (el) {
														cardRefs.current.set(`idea:${idea.id}`, el);
													} else {
														cardRefs.current.delete(`idea:${idea.id}`);
													}
												}}
												tabIndex={-1}
												data-testid="speaking-idea-card"
												data-item-id={idea.id}
												data-source={idea.source}
												data-active={isActive ? "true" : "false"}
												className={cn(
													"flex flex-col gap-2 rounded-lg border border-border border-l-4 border-l-class-1 bg-card p-3 transition-colors focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none sm:p-3.5",
													isActive && "border-primary ring-1 ring-primary",
												)}
											>
												<div className="flex flex-wrap items-start justify-between gap-2">
													<div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
														{hasOffset ? (
															<button
																type="button"
																data-testid="speaking-idea-jump-btn"
																aria-label={`Xem đoạn liên quan Ý${n} trong transcript`}
																onClick={() => jumpToMark("idea", idea.id)}
																className="min-h-7 rounded border border-class-1/60 bg-class-1-soft px-2 font-sans font-semibold text-foreground text-xs tabular-nums transition-colors hover:bg-class-1-soft/80 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
															>
																Ý{n}
															</button>
														) : (
															<span className="inline-flex min-h-7 items-center rounded border border-class-1/60 bg-class-1-soft px-2 font-sans font-semibold text-foreground text-xs tabular-nums">
																Ý{n}
															</span>
														)}
														{fileOrdinal !== null && (
															<span
																data-testid="speaking-item-file-badge"
																className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums"
															>
																File {fileOrdinal}
															</span>
														)}
														<h4 className="break-words font-semibold text-foreground text-sm">
															{idea.title}
														</h4>
														<Badge
															variant={
																idea.source === "ai" ? "secondary" : "outline"
															}
															data-testid="speaking-idea-source-badge"
															title={
																idea.source === "ai"
																	? "Gợi ý tự động từ AI"
																	: "Ghi chú của giáo viên"
															}
														>
															{idea.source === "ai" ? "AI" : "GV"}
														</Badge>
														<span className="text-muted-foreground text-xs">
															{IDEA_CATEGORY_LABELS[idea.category]}
														</span>
														{insertedIds.has(idea.id) && (
															<span className="inline-flex items-center gap-1 font-medium text-success text-xs">
																<Check aria-hidden="true" className="size-3" />
																Đã chèn
															</span>
														)}
													</div>

													{!readOnly && (
														<div className="flex shrink-0 items-center gap-1">
															<Button
																type="button"
																variant="ghost"
																size="icon-sm"
																disabled={mutating}
																data-testid="speaking-idea-edit-btn"
																aria-label={`Sửa gợi ý ý tưởng Ý${n}`}
																onClick={() => {
																	setEditIdeaError(null);
																	setConfirmDelete(null);
																	setEditingIdea({
																		id: idea.id,
																		title: idea.title,
																		currentGap: idea.currentGap,
																		suggestion: idea.suggestion,
																		samplePhrase: idea.samplePhrase,
																	});
																}}
															>
																<Pencil
																	aria-hidden="true"
																	className="size-3.5"
																/>
															</Button>
															<Button
																type="button"
																variant="ghost"
																size="icon-sm"
																disabled={mutating}
																data-testid="speaking-idea-delete-btn"
																aria-label={`Xoá gợi ý ý tưởng Ý${n}`}
																onClick={() => {
																	setEditingIdea(null);
																	setConfirmDelete({
																		type: "idea",
																		id: idea.id,
																	});
																}}
															>
																<Trash2
																	aria-hidden="true"
																	className="size-3.5"
																/>
															</Button>
														</div>
													)}
												</div>

												{hasOffset && idea.targetQuote ? (
													<div>
														<button
															type="button"
															data-testid="speaking-idea-anchor-btn"
															aria-label={`Nhảy tới đoạn “${excerpt(idea.targetQuote, 60)}” trong transcript`}
															onClick={() => jumpToMark("idea", idea.id)}
															className="inline-flex max-w-full items-start gap-1.5 rounded-md border border-class-1/40 bg-class-1-soft/70 px-2.5 py-1 text-left text-foreground text-xs hover:bg-class-1-soft focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
														>
															<Quote
																aria-hidden="true"
																className="mt-0.5 size-3 shrink-0 text-class-1"
															/>
															<span lang="en" className="break-words">
																“{excerpt(idea.targetQuote, 120)}”
															</span>
														</button>
													</div>
												) : (
													<div className="flex flex-wrap items-center gap-2">
														<Badge variant="outline">Toàn bài nói</Badge>
														{idea.targetQuote && (
															<span className="text-muted-foreground text-xs italic">
																Ý chưa đề cập trực tiếp trên đoạn neo.
															</span>
														)}
													</div>
												)}

												{isEditing && editingIdea ? (
													<fieldset
														aria-label="Chỉnh sửa gợi ý mở rộng ý"
														className="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0 pt-1"
														onKeyDown={(e) => {
															if (e.key === "Escape") {
																e.preventDefault();
																setEditingIdea(null);
															}
														}}
													>
														<Field label="Tiêu đề / Điểm ý *" required>
															<Input
																maxLength={SPEAKING_IDEA_TITLE_MAX}
																value={editingIdea.title}
																onChange={(e) =>
																	setEditingIdea((prev) =>
																		prev
																			? { ...prev, title: e.target.value }
																			: prev,
																	)
																}
															/>
														</Field>
														<Field label="Phân tích thiếu ý">
															<Textarea
																rows={2}
																maxLength={SPEAKING_IDEA_GAP_MAX}
																value={editingIdea.currentGap}
																className="text-base md:text-sm"
																onChange={(e) =>
																	setEditingIdea((prev) =>
																		prev
																			? { ...prev, currentGap: e.target.value }
																			: prev,
																	)
																}
															/>
														</Field>
														<Field label="Gợi ý mở rộng *" required>
															<Textarea
																rows={2}
																maxLength={SPEAKING_IDEA_SUGGESTION_MAX}
																value={editingIdea.suggestion}
																className="text-base md:text-sm"
																onChange={(e) =>
																	setEditingIdea((prev) =>
																		prev
																			? { ...prev, suggestion: e.target.value }
																			: prev,
																	)
																}
															/>
														</Field>
														<Field label="Mẫu câu tiếng Anh gợi ý">
															<Textarea
																rows={2}
																maxLength={SPEAKING_IDEA_SAMPLE_MAX}
																value={editingIdea.samplePhrase}
																className="text-base md:text-sm"
																onChange={(e) =>
																	setEditingIdea((prev) =>
																		prev
																			? {
																					...prev,
																					samplePhrase: e.target.value,
																				}
																			: prev,
																	)
																}
															/>
														</Field>
														{editIdeaError && (
															<p
																role="alert"
																className="text-destructive text-xs"
															>
																{editIdeaError}
															</p>
														)}
														<div className="flex justify-end gap-2">
															<Button
																type="button"
																variant="outline"
																size="sm"
																onClick={() => setEditingIdea(null)}
															>
																Huỷ
															</Button>
															<Button
																type="button"
																variant="default"
																size="sm"
																disabled={mutating}
																onClick={() => void saveEditedIdea()}
															>
																Lưu
															</Button>
														</div>
													</fieldset>
												) : (
													<div className="mt-0.5 flex flex-col gap-2 text-xs sm:text-sm">
														{idea.currentGap.trim() !== "" && (
															<div>
																<span className="font-medium text-muted-foreground text-xs">
																	Điểm cần cải thiện:{" "}
																</span>
																<span className="break-words text-foreground">
																	{idea.currentGap}
																</span>
															</div>
														)}
														<div>
															<span className="font-medium text-muted-foreground text-xs">
																Gợi ý mở rộng:{" "}
															</span>
															<span className="break-words text-foreground">
																{idea.suggestion}
															</span>
														</div>
														{idea.samplePhrase.trim() !== "" && (
															<div className="rounded-md border border-border bg-muted/50 px-3 py-2">
																<p className="mb-1 font-medium text-muted-foreground text-xs">
																	Mẫu câu gợi ý
																</p>
																<p
																	lang="en"
																	className="break-words text-foreground text-sm italic leading-relaxed"
																>
																	“{idea.samplePhrase}”
																</p>
															</div>
														)}
													</div>
												)}

												{isConfirmingDel && !readOnly && (
													<div
														role="alertdialog"
														aria-label={`Xác nhận xoá gợi ý ý tưởng Ý${n}`}
														className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-xs"
														onKeyDown={(e) => {
															if (e.key === "Escape") {
																e.preventDefault();
																setConfirmDelete(null);
															}
														}}
													>
														<span>Xoá gợi ý ý tưởng Ý{n}?</span>
														<div className="flex items-center gap-1.5">
															<Button
																type="button"
																variant="destructive"
																size="sm"
																disabled={mutating}
																data-testid="speaking-idea-delete-confirm-btn"
																onClick={() =>
																	void executeDelete("idea", idea.id)
																}
															>
																Xoá
															</Button>
															<Button
																type="button"
																variant="ghost"
																size="sm"
																onClick={() => setConfirmDelete(null)}
															>
																Huỷ
															</Button>
														</div>
													</div>
												)}

												<div className="flex justify-end pt-0.5">
													<Button
														type="button"
														variant="outline"
														size="sm"
														disabled={!canInsertFeedback}
														title={effectiveInsertTitle}
														aria-describedby={
															atFeedbackLimit && !readOnly
																? "speaking-feedback-limit-note"
																: undefined
														}
														data-testid="speaking-idea-insert-btn"
														onClick={() =>
															handleInsertItem(
																idea.id,
																formatSpeakingIdeaFeedback(idea),
															)
														}
													>
														<CornerDownRight
															aria-hidden="true"
															className="size-3.5"
														/>
														Chèn vào nhận xét
													</Button>
												</div>
											</li>
										);
									})}
								</ul>
							)}
						</div>
					)}
				</div>
			)}
		</section>
	);
}
