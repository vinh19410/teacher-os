import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import {
	ASSIGNMENT_OTHER_LABEL,
	ASSIGNMENT_TEST_PRESETS,
	isOtherPart,
	QUIZ_ESSAY_MAX,
	WRITING_MIN_WORDS,
} from "@teacher-os/api/contracts";
import { hasClassifyQuestion } from "@teacher-os/api/lib/classify";
import { resolveAttemptMediaItems } from "@teacher-os/api/lib/quiz-media";
import {
	buildQuizPartsFromGroups,
	isAnsweredValue,
} from "@teacher-os/api/lib/quiz-parts";
import {
	isShadowingQuiz,
	parseShadowingProgress,
	type ShadowingSentenceProgress,
	serializeShadowingProgress,
} from "@teacher-os/api/lib/shadowing";
import { countWords } from "@teacher-os/api/lib/word-count";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { Button } from "@teacher-os/ui/components/button";
import {
	QuickDictionaryPopover,
	type QuickDictionaryPopoverRequest,
	QuickDictionaryStatusControl,
	resolveQuickDictionaryPolicy,
} from "@teacher-os/ui/components/quiz/quick-dictionary-popover";
import { QuizEssayFooter } from "@teacher-os/ui/components/quiz/quiz-essay-footer";
import { QuizNavigator } from "@teacher-os/ui/components/quiz/quiz-navigator";
import { QuizPaper } from "@teacher-os/ui/components/quiz/quiz-paper";
import { scrollToQuestion } from "@teacher-os/ui/components/quiz/quiz-question-item";
import {
	isReadingSplitPane,
	QuizReadingSplitLayout,
} from "@teacher-os/ui/components/quiz/quiz-reading-layout";
import { QuizSpeakingFooter } from "@teacher-os/ui/components/quiz/quiz-speaking-footer";
import { ShadowingLessonWorkspace } from "@teacher-os/ui/components/quiz/shadowing-lesson-workspace";
import {
	StudyAnnotationProvider,
	StudyAnnotationToolbar,
} from "@teacher-os/ui/components/quiz/study-annotation-context";
import { ThemeToggle } from "@teacher-os/ui/components/theme-toggle";
import { shouldShowReadingIllustration } from "@teacher-os/ui/lib/study-pack-images";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import Loader from "@/components/loader";
import { PracticeIntroScreen } from "@/components/quiz/practice-intro-screen";
import {
	QuizDialog,
	QuizExitGuardDialog,
	QuizResumeDialog,
	QuizStartDialog,
	QuizSubmitGuardDialog,
} from "@/components/quiz/quiz-lifecycle-dialogs";
import { QuizRoutePending } from "@/components/quiz/quiz-route-pending";
import { QuizRuntimeHeader } from "@/components/quiz/quiz-runtime-header";
import { QuizTimerBadge } from "@/components/quiz/quiz-timer-badge";
import {
	type SpeakingQueueStatus,
	SpeakingSubmissionPanel,
} from "@/components/quiz/speaking-submission-panel";
import { formatQuizDueText } from "@/lib/assignment-status";
import { cn } from "@/lib/cn";
import {
	isHttpError,
	isStudentOrgMismatchError,
	isTeacherOnStudentPortalError,
	reauth,
} from "@/lib/query-client";
import {
	type QuizAttemptHaltReason,
	type QuizAttemptStore,
	type QuizSaveState,
	quizAttemptEssayMirrorKey,
	useQuizAttemptSnapshot,
	useQuizAttemptStore,
} from "@/lib/quiz-attempt-store";
import {
	type QuizRuntimeExitTarget,
	resolveQuizExitTarget,
	sanitizeReturnTo,
	splitInternalReturnTo,
} from "@/lib/quiz-exit-target";
import { useStudyAnnotationsStorage } from "@/lib/reading-annotations-store";
import {
	lookupStudentDictionary,
	resolveStudentDictionaryAudioUrl,
} from "@/lib/repos/dictionary";
import {
	patchQuizAnswer,
	patchQuizEssay,
	type QuizTakeSource,
	quizDetailQueryKey,
	quizTakeSourceId,
	submitQuizAttempt,
	useQuizAudioStream,
	useStartQuizAttempt,
	useStudentQuizDetail,
} from "@/lib/repos/quiz";

/** Drain halt (401/409 đã tự xử lý reauth/redirect) — bỏ qua POST submit. */
class QuizSubmitSkippedError extends Error {
	constructor() {
		super("quiz autosave halted before submit");
	}
}

/** URL summary của attempt (route Phase 4) — redirect cứng full-document. */
export const attemptSummaryHref = (
	attemptId: string,
	returnTo?: string | null,
): string => {
	const base = `/student/learn/quizzes/attempt/${encodeURIComponent(attemptId)}`;
	const safeReturnTo = sanitizeReturnTo(returnTo);
	return safeReturnTo
		? `${base}?returnTo=${encodeURIComponent(safeReturnTo)}`
		: base;
};

/**
 * Xác định lý do khóa nút "Nộp bài" theo thứ tự ưu tiên cố định; trả `null`
 * khi học viên có thể nộp bài ngay. `submitDisabled` suy trực tiếp từ hàm này
 * để trạng thái khóa và lý do giải thích không bao giờ lệch nhau.
 */
export function resolveSubmitDisabledReason({
	attemptStatus,
	needsResumeDialog,
	isSubmitting,
	haltedReason,
	isSpeaking,
	hasMedia,
	mediaUploading,
	mediaExtracting = false,
	hasPrimaryStore,
	hasHybridWriting,
	hasEssayStore,
}: {
	attemptStatus: string;
	needsResumeDialog: boolean;
	isSubmitting: boolean;
	haltedReason: QuizAttemptHaltReason | null;
	isSpeaking: boolean;
	hasMedia: boolean;
	mediaUploading: boolean;
	mediaExtracting?: boolean;
	hasPrimaryStore: boolean;
	hasHybridWriting: boolean;
	hasEssayStore: boolean;
}): string | null {
	if (attemptStatus !== "in_progress") {
		return "Bài làm không còn ở trạng thái đang làm.";
	}
	if (needsResumeDialog) {
		return 'Hãy chọn "Tiếp tục" trong hộp thoại để mở khóa nút nộp bài.';
	}
	if (isSubmitting) {
		return "Đang nộp bài…";
	}
	if (haltedReason !== null) {
		if (haltedReason === "auth") {
			return "Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại.";
		}
		if (haltedReason === "org_mismatch") {
			return "Tổ chức học tập vừa thay đổi — vui lòng tải lại trang.";
		}
		return "Bài làm không còn ở trạng thái đang làm.";
	}
	if (isSpeaking && mediaExtracting) {
		return "Đang tách âm thanh từ video — vui lòng chờ hoàn tất.";
	}
	if (isSpeaking && mediaUploading) {
		return "Đang tải file bài nói lên — vui lòng chờ hoàn tất.";
	}
	if (isSpeaking && !hasMedia) {
		return "Bạn cần tải file bài nói lên trước khi nộp bài.";
	}
	if (!hasPrimaryStore || (hasHybridWriting && !hasEssayStore)) {
		return "Đang khôi phục dữ liệu bài làm…";
	}
	return null;
}

export interface SubmitDialogCopy {
	title: string;
	description: string;
	tone: "default" | "danger";
}

/**
 * Quyết định tiêu đề, mô tả và mức cảnh báo của hộp thoại xác nhận nộp bài:
 * giữ nguyên 4 nhánh cảnh báo (`tone: "danger"`) khi còn thiếu câu/thiếu từ,
 * và trả về 4 nhánh xác nhận bình thường (`tone: "default"`) khi đã làm đủ (#981).
 */
export function resolveSubmitDialogCopy({
	unansweredCount,
	totalQuestions,
	isWriting,
	isSpeaking,
	isShadowing = false,
	hasHybridWriting,
	essayGuardOpen,
	essayEmpty,
	wordCount,
	minWords,
	mediaCount = 1,
	failedUploadCount = 0,
}: {
	unansweredCount: number;
	totalQuestions: number;
	isWriting: boolean;
	isSpeaking: boolean;
	isShadowing?: boolean;
	hasHybridWriting: boolean;
	essayGuardOpen: boolean;
	essayEmpty: boolean;
	wordCount: number;
	minWords: number | null;
	mediaCount?: number;
	failedUploadCount?: number;
}): SubmitDialogCopy {
	if (isShadowing) {
		if (unansweredCount > 0) {
			return {
				title: "Bạn còn câu chưa luyện",
				description: `Bạn còn ${unansweredCount} câu chưa luyện shadowing. Bạn có muốn nộp bài để lưu kết quả không? Sau khi nộp, bạn vẫn có thể nghe và luyện lại ở màn chi tiết.`,
				tone: "danger",
			};
		}
		return {
			title: "Xác nhận nộp bài",
			description: `Bạn đã luyện tất cả ${totalQuestions} câu shadowing. Sau khi nộp, bạn có thể xem tổng kết và luyện lại câu yếu.`,
			tone: "default",
		};
	}
	if (unansweredCount > 0 && essayGuardOpen) {
		return {
			title: "Còn câu chưa trả lời và bài viết chưa hoàn chỉnh",
			description: `Bạn còn ${unansweredCount} câu trắc nghiệm chưa trả lời và ${
				essayEmpty
					? "phần Writing đang để trống"
					: `bài viết có ${wordCount}/${minWords ?? 0} từ`
			}. Bạn có muốn nộp bài ngay không?`,
			tone: "danger",
		};
	}
	if (essayGuardOpen) {
		return {
			title: essayEmpty ? "Bạn chưa viết bài" : "Bài viết chưa đủ số từ",
			description: essayEmpty
				? "Bài viết đang trống. Bạn có muốn nộp bài không? Sau khi nộp, bạn không thể sửa bài viết."
				: `Bài viết có ${wordCount}/${minWords ?? 0} từ. Bài thi IELTS thiếu từ sẽ bị trừ điểm. Bạn có muốn nộp bài không? Sau khi nộp, bạn không thể sửa bài viết.`,
			tone: "danger",
		};
	}
	if (unansweredCount > 0) {
		return {
			title: "Bạn còn câu hỏi chưa làm",
			description: `Bạn còn ${unansweredCount} câu hỏi chưa làm. Bạn có muốn nộp bài không? Sau khi nộp, bạn không thể thay đổi đáp án.`,
			tone: "danger",
		};
	}
	if (isSpeaking) {
		if (failedUploadCount > 0) {
			return {
				title: "Một số file chưa được tải lên",
				description: `Hiện có ${mediaCount} file bài nói đã tải lên thành công và ${failedUploadCount} file bị lỗi sẽ không được gửi đi. Sau khi nộp, bạn không thể thay đổi bài nói. Bạn có muốn nộp bài ngay không?`,
				tone: "danger",
			};
		}
		if (mediaCount > 1) {
			return {
				title: "Xác nhận nộp bài",
				description: `${mediaCount} file bài nói đã tải lên sẽ được gửi đi. Sau khi nộp, bạn không thể thay đổi bài nói. Bạn có muốn nộp bài không?`,
				tone: "default",
			};
		}
		return {
			title: "Xác nhận nộp bài",
			description:
				"File bài nói đã tải lên sẽ được gửi đi. Sau khi nộp, bạn không thể thay đổi bài nói. Bạn có muốn nộp bài không?",
			tone: "default",
		};
	}
	if (isWriting) {
		return {
			title: "Xác nhận nộp bài",
			description: `Bài viết của bạn có ${wordCount} từ. Sau khi nộp, bạn không thể sửa bài viết. Bạn có muốn nộp bài không?`,
			tone: "default",
		};
	}
	if (hasHybridWriting) {
		return {
			title: "Xác nhận nộp bài",
			description:
				totalQuestions > 0
					? `Bạn đã hoàn thành ${totalQuestions} câu hỏi và bài viết (${wordCount} từ). Sau khi nộp, bạn không thể thay đổi bài làm. Bạn có muốn nộp bài không?`
					: `Bài viết của bạn có ${wordCount} từ. Sau khi nộp, bạn không thể sửa bài viết. Bạn có muốn nộp bài không?`,
			tone: "default",
		};
	}
	return {
		title: "Xác nhận nộp bài",
		description:
			totalQuestions > 0
				? `Bạn đã trả lời tất cả ${totalQuestions} câu hỏi. Sau khi nộp, bạn không thể thay đổi đáp án. Bạn có muốn nộp bài không?`
				: "Sau khi nộp, bạn không thể thay đổi bài làm. Bạn có muốn nộp bài không?",
		tone: "default",
	};
}

export function QuizTakeError({ error }: { error: unknown }) {
	if (isTeacherOnStudentPortalError(error)) {
		return <Loader />;
	}
	const notFound = isHttpError(error) && error.status === 404;
	const code = isHttpError(error) ? error.code : undefined;
	return (
		<div className="flex min-h-svh flex-col items-center justify-center gap-3 bg-background p-6 text-center">
			<p className="font-mono text-[11px] text-muted-foreground uppercase tracking-[0.2em]">
				{notFound ? "404" : "Lỗi"}
			</p>
			<h1 className="font-extrabold text-3xl tracking-[-0.045em]">
				{notFound ? "Không tìm thấy bài tập" : "Không tải được bài tập"}
			</h1>
			<p className="max-w-sm text-muted-foreground text-sm">
				{notFound
					? "Bài tập này không còn giao cho bạn hoặc đã bị gỡ."
					: "Đã có lỗi khi tải đề. Vui lòng thử lại."}
			</p>
			{code && (
				<p className="font-mono text-muted-foreground text-xs">{code}</p>
			)}
			<a href="/student" className={backButtonVariants({ className: "mt-2" })}>
				<BackButtonIcon />
				Về trang chủ
			</a>
		</div>
	);
}

/**
 * Take screen dùng CHUNG cho luồng giao bài (/learn/quizzes/$assignmentId)
 * và lượt tự luyện (/learn/quizzes/practice/$testId, #378) — mọi logic
 * start/autosave/submit/review là một; chỉ nguồn đề (QuizTakeSource) khác
 * nhau. `serverAnswers` là baseline resume đọc ở route loader.
 */
export function QuizTakeView({
	source,
	serverAnswers,
	serverEssay = "",
	returnTo,
}: {
	source: QuizTakeSource;
	serverAnswers: Record<string, string>;
	serverEssay?: string;
	/** Đường dẫn quay lại nội bộ tùy chọn từ search param `?returnTo=` (được sanitize chống open redirect). */
	returnTo?: string;
}) {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const quizQuery = useStudentQuizDetail(source);
	const detail = quizQuery.data ?? null;
	const attempt = detail?.attempt ?? null;
	const attemptId = attempt?.id ?? null;

	const [resumeConfirmed, setResumeConfirmed] = useState(false);
	const [guardAttemptId, setGuardAttemptId] = useState<string | null>(null);
	const [exitGuardOpen, setExitGuardOpen] = useState(false);
	const submitInFlightRef = useRef(false);
	const [currentQuestion, setCurrentQuestion] = useState<number | null>(null);
	const [authBanner, setAuthBanner] = useState(false);
	const [dictionaryRequest, setDictionaryRequest] =
		useState<QuickDictionaryPopoverRequest | null>(null);
	const dictionarySeqRef = useRef(0);
	const handleLookupDictionaryWord = useCallback(
		(word: string, anchorRect?: DOMRect | null) => {
			dictionarySeqRef.current += 1;
			setDictionaryRequest({
				word,
				anchorRect: anchorRect ?? null,
				seq: dictionarySeqRef.current,
			});
		},
		[],
	);
	const handleCloseDictionary = useCallback(() => {
		setDictionaryRequest(null);
	}, []);
	// Dùng identity key thay cho boolean + useEffect reset để tránh race
	// child-before-parent nuốt mất banner hết giờ khi tải lại bài đã về 00:00.
	const [expiredTimerKey, setExpiredTimerKey] = useState<string | null>(null);
	const timerKey =
		detail?.timeLimitSeconds &&
		detail.timeLimitSeconds > 0 &&
		attempt?.status === "in_progress" &&
		attempt.startedAt &&
		attemptId
			? `${attemptId}:${detail.timeLimitSeconds}:${attempt.startedAt}`
			: null;
	const timeExpired = timerKey !== null && expiredTimerKey === timerKey;
	// Speaking (#305, multi-upload): đang tách/upload/xử lý file → chặn nộp & cảnh báo rời trang.
	const [mediaQueueStatus, setMediaQueueStatus] = useState<SpeakingQueueStatus>(
		{
			uploading: false,
			extracting: false,
			inFlightCount: 0,
			failedCount: 0,
		},
	);
	const mediaUploading = mediaQueueStatus.uploading;
	const mediaExtracting = mediaQueueStatus.extracting;
	const mediaUploadingRef = useRef(false);
	mediaUploadingRef.current = mediaUploading || mediaExtracting;
	// Rời take screen bằng điều hướng trong app (Thoát, Back) unmount panel
	// và hủy upload dở — beforeunload không bắt được, nên hỏi xác nhận.
	// Reload/đóng tab do beforeunload của panel lo.
	const uploadBlocker = useBlocker({
		shouldBlockFn: () => mediaUploadingRef.current,
		enableBeforeUnload: false,
		withResolver: true,
	});

	const startMutation = useStartQuizAttempt(source);
	const sourceKind = source.kind;
	const sourceId = quizTakeSourceId(source);
	const sourceKey = `${sourceKind}:${sourceId}`;
	const isWriting = detail?.skill === "writing";
	const isSpeaking = detail?.skill === "speaking";
	const isShadowing =
		detail !== null && isShadowingQuiz(detail.questions, detail.type);
	const hasClassify =
		detail !== null && hasClassifyQuestion(detail.questions, detail.type);
	const hybridWriting = detail?.writing ?? null;
	const hasHybridWriting = hybridWriting !== null;

	// Chốt one-shot baseline khi chuyển từ màn giới thiệu/start gate (attempt === null)
	// sang in_progress (#883): hydrate đáp án nếu tab khác đã start+làm trước đó,
	// và không đọc lại live attempt.answers ở các refetch nền sau này (tránh lật
	// needsResumeDialog và dispose store đang chạy).
	const gateLifecycleRef = useRef<{
		sourceKey: string;
		startedFromNull: boolean | null;
		loadedAttemptId: string | null;
		hydratedAttemptId: string | null;
		hydratedAnswers: Record<string, string>;
		hydratedEssay: string;
	}>({
		sourceKey,
		startedFromNull: null,
		loadedAttemptId: null,
		hydratedAttemptId: null,
		hydratedAnswers: {},
		hydratedEssay: "",
	});
	if (gateLifecycleRef.current.sourceKey !== sourceKey) {
		gateLifecycleRef.current = {
			sourceKey,
			startedFromNull: null,
			loadedAttemptId: null,
			hydratedAttemptId: null,
			hydratedAnswers: {},
			hydratedEssay: "",
		};
	}
	if (detail !== null && detail.attempt === null) {
		gateLifecycleRef.current.startedFromNull = true;
		gateLifecycleRef.current.hydratedAttemptId = null;
		gateLifecycleRef.current.hydratedAnswers = {};
		gateLifecycleRef.current.hydratedEssay = "";
	} else if (
		gateLifecycleRef.current.startedFromNull === null &&
		detail !== null
	) {
		gateLifecycleRef.current.startedFromNull = false;
		gateLifecycleRef.current.loadedAttemptId = attemptId;
	} else if (
		gateLifecycleRef.current.startedFromNull === false &&
		attemptId !== null &&
		gateLifecycleRef.current.loadedAttemptId !== attemptId
	) {
		// Bài bị thay và tab khác đã bắt đầu bản làm mới: `serverAnswers` của
		// route vẫn là đáp án bản cũ, nên lấy đáp án từ chính bản làm mới.
		gateLifecycleRef.current.startedFromNull = true;
	}
	if (
		gateLifecycleRef.current.startedFromNull === true &&
		attempt !== null &&
		gateLifecycleRef.current.hydratedAttemptId !== attempt.id
	) {
		gateLifecycleRef.current.hydratedAttemptId = attempt.id;
		gateLifecycleRef.current.hydratedAnswers = isWriting
			? attempt.essay
				? { "0": attempt.essay }
				: {}
			: attempt.answers;
		gateLifecycleRef.current.hydratedEssay = hasHybridWriting
			? (attempt.essay ?? "")
			: "";
	}
	const startedFromGate = gateLifecycleRef.current.startedFromNull === true;
	const effectiveServerAnswers =
		startedFromGate && gateLifecycleRef.current.hydratedAttemptId === attemptId
			? gateLifecycleRef.current.hydratedAnswers
			: serverAnswers;
	const effectiveServerEssay =
		startedFromGate && gateLifecycleRef.current.hydratedAttemptId === attemptId
			? gateLifecycleRef.current.hydratedEssay
			: serverEssay;

	const serverHasAnswers = isShadowing
		? Object.values(effectiveServerAnswers).some(
				(raw) => parseShadowingProgress(raw) !== null,
			)
		: Object.keys(effectiveServerAnswers).length > 0 ||
			(hasHybridWriting && effectiveServerEssay.trim().length > 0);
	// Dialog resume chỉ khi vào lại attempt đang làm ĐÃ có answers trên server
	// (Selfomy parity); phiên vừa bấm Bắt đầu từ gate/intro đi thẳng vào bài làm.
	const needsResumeDialog =
		!startedFromGate &&
		attempt !== null &&
		attempt.status === "in_progress" &&
		serverHasAnswers &&
		!resumeConfirmed;
	// Store chỉ tạo khi attempt đang chạy — attempt derive từ `detail` nên
	// store luôn được tạo SAU khi biết skill (isWriting) — không có cửa sổ
	// store giữ sai sender/clamp (red-team K).
	const storeActive =
		attempt !== null && attempt.status === "in_progress" && !needsResumeDialog;
	// Danh sách file bài nói đọc thẳng từ cache take payload — panel ghi cache khi
	// upload/xoá, không giữ bản sao state dễ lệch server (#305, multi-upload).
	const mediaItems = useMemo(
		() => resolveAttemptMediaItems(attempt),
		[attempt],
	);
	const hasMedia = mediaItems.length > 0;
	const speakingPartLabel = isSpeaking
		? (ASSIGNMENT_TEST_PRESETS.speaking?.slots.find(
				(slot) => slot.part === detail?.part,
			)?.label ??
			(isOtherPart(detail?.part ?? "") ? ASSIGNMENT_OTHER_LABEL : null))
		: null;

	const storeRef = useRef<QuizAttemptStore | null>(null);
	const essayStoreRef = useRef<QuizAttemptStore | null>(null);

	/** Giáo viên thu hồi hoặc thay bài khi học viên đang làm: tải lại để hiện
	 * trạng thái mới thay vì để học viên gõ tiếp vào bản làm đã bị xóa. */
	const reloadMissingAttempt = () => {
		if (source.kind !== "assignment") return;
		void queryClient.invalidateQueries({
			queryKey: quizDetailQueryKey(source),
		});
		toast.error("Giáo viên vừa thay đổi bài tập này", {
			id: "quiz-attempt-missing",
			description:
				"Bản làm này không còn nhận câu trả lời. Hãy xem lại bài được giao rồi làm lại.",
		});
	};

	const store = useQuizAttemptStore({
		attemptId: storeActive ? attemptId : null,
		serverAnswers: effectiveServerAnswers,
		send: isWriting
			? (_q, value, opts) => patchQuizEssay(attemptId ?? "", value, opts)
			: (q, value, opts) => patchQuizAnswer(attemptId ?? "", q, value, opts),
		valueMax: isWriting ? QUIZ_ESSAY_MAX : undefined,
		onAuthError: () => {
			essayStoreRef.current?.halt("auth");
			setAuthBanner(true);
			// reauth() giữ URL hiện tại làm returnUrl — quay lại đúng take screen.
			reauth();
		},
		onAlreadySubmitted: () => {
			essayStoreRef.current?.halt("submitted");
			if (attemptId) {
				window.location.assign(attemptSummaryHref(attemptId, returnTo));
			}
		},
		onOrgMismatch: () => {
			essayStoreRef.current?.halt("org_mismatch");
			toast.error(
				"Tổ chức học tập vừa thay đổi — bài làm đã lưu tạm trên trình duyệt, vui lòng tải lại trang.",
			);
		},
		onAttemptMissing: reloadMissingAttempt,
	});
	const snapshot = useQuizAttemptSnapshot(store);
	storeRef.current = store;

	const initialEssayAnswers = useMemo((): Record<string, string> => {
		const out: Record<string, string> = {};
		if (effectiveServerEssay) out["0"] = effectiveServerEssay;
		return out;
	}, [effectiveServerEssay]);
	const essayStore = useQuizAttemptStore({
		attemptId: storeActive && hasHybridWriting ? attemptId : null,
		serverAnswers: initialEssayAnswers,
		mirrorKey: attemptId ? quizAttemptEssayMirrorKey(attemptId) : undefined,
		send: (_q, value, opts) => patchQuizEssay(attemptId ?? "", value, opts),
		valueMax: QUIZ_ESSAY_MAX,
		onAuthError: () => {
			storeRef.current?.halt("auth");
			setAuthBanner(true);
			reauth();
		},
		onAlreadySubmitted: () => {
			storeRef.current?.halt("submitted");
			if (attemptId) {
				window.location.assign(attemptSummaryHref(attemptId, returnTo));
			}
		},
		onOrgMismatch: () => {
			storeRef.current?.halt("org_mismatch");
			toast.error(
				"Tổ chức học tập vừa thay đổi — bài làm đã lưu tạm trên trình duyệt, vui lòng tải lại trang.",
			);
		},
		onAttemptMissing: reloadMissingAttempt,
	});
	const essaySnapshot = useQuizAttemptSnapshot(essayStore);
	essayStoreRef.current = essayStore;
	const parts = useMemo(
		() =>
			buildQuizPartsFromGroups(
				detail?.questions ?? [],
				detail?.groups,
				detail?.type ?? "",
				detail?.intro ?? "",
			),
		[detail?.questions, detail?.groups, detail?.type, detail?.intro],
	);
	const allQuestions = useMemo(
		() => parts.flatMap((part) => part.questions),
		[parts],
	);
	const dueText = useMemo(
		() =>
			detail ? formatQuizDueText({ due: detail.due, dueAt: detail.dueAt }) : "",
		[detail],
	);
	const shadowingSentences = useMemo(
		() =>
			isShadowing && detail
				? detail.questions.map((question) => ({
						stem: question.stem,
						translation: question.translation,
					}))
				: [],
		[detail, isShadowing],
	);

	// Trước khi store tồn tại (frame đầu sau start hoặc resume chưa confirm),
	// UI đọc effectiveServerAnswers — string index vẫn tra cứu được theo key số ở runtime.
	const answers = store ? snapshot.answers : effectiveServerAnswers;
	const shadowingProgressByIndex = useMemo(() => {
		const map: Record<number, ShadowingSentenceProgress | undefined> = {};
		if (!isShadowing) return map;
		for (let i = 0; i < shadowingSentences.length; i += 1) {
			const parsed = parseShadowingProgress(answers[i]);
			if (parsed) map[i] = parsed;
		}
		return map;
	}, [answers, isShadowing, shadowingSentences.length]);
	const unansweredCount = isShadowing
		? shadowingSentences.filter((_, i) => !shadowingProgressByIndex[i]).length
		: allQuestions.filter(({ q }) => !isAnsweredValue(answers[q])).length;
	// Đếm từ Writing (#304) hoặc phần Writing của bài gộp (#574).
	const hybridEssayText = essayStore
		? (essaySnapshot.answers[0] ?? "")
		: effectiveServerEssay;
	const essayText = isWriting ? (answers[0] ?? "") : hybridEssayText;
	const wordCount = countWords(essayText);
	const minWords = isWriting
		? (WRITING_MIN_WORDS[detail?.part ?? ""] ?? null)
		: hasHybridWriting
			? (WRITING_MIN_WORDS[hybridWriting.part] ?? null)
			: null;
	// Guard nộp Writing: bài trống hoặc thiếu từ chỉ CẢNH BÁO qua dialog,
	// học viên vẫn xác nhận nộp được (user chốt) — khác logic unansweredCount.
	const essayEmpty = essayText.trim() === "";
	const essayGuardOpen =
		(isWriting || hasHybridWriting) &&
		(essayEmpty || (minWords !== null && wordCount < minWords));

	const submitMutation = useMutation({
		// Drain-before-submit (RT#7): cancel debounce + flush pending + await
		// mọi PATCH in-flight TRƯỚC khi POST submit (cả 2 store với bài gộp).
		mutationFn: async (): Promise<{ attemptId: string }> => {
			const current = storeRef.current;
			const currentEssay = essayStoreRef.current;
			if (current === null || (hasHybridWriting && currentEssay === null)) {
				throw new Error("No active attempt to submit");
			}
			await Promise.all([
				current.drain(),
				...(hasHybridWriting && currentEssay ? [currentEssay.drain()] : []),
			]);
			// Autosave đã halt (401 đang reauth / 409 đang redirect) — POST
			// submit lúc này chỉ đua với redirect (code-review F5).
			if (
				current.getHalted() !== null ||
				(currentEssay?.getHalted() ?? null) !== null
			) {
				throw new QuizSubmitSkippedError();
			}
			await submitQuizAttempt(current.attemptId);
			return { attemptId: current.attemptId };
		},
		onSuccess: ({ attemptId: submittedId }) => {
			storeRef.current?.finalize();
			essayStoreRef.current?.finalize();
			void queryClient.invalidateQueries({ queryKey: ["student"] });
			window.location.assign(attemptSummaryHref(submittedId, returnTo));
		},
		onError: (error) => {
			submitInFlightRef.current = false;
			if (error instanceof QuizSubmitSkippedError) return;
			if (isStudentOrgMismatchError(error)) {
				const alreadyHalted =
					storeRef.current?.getHalted() === "org_mismatch" ||
					essayStoreRef.current?.getHalted() === "org_mismatch";
				storeRef.current?.halt("org_mismatch");
				essayStoreRef.current?.halt("org_mismatch");
				if (!alreadyHalted) {
					toast.error(
						"Tổ chức học tập vừa thay đổi — bài làm đã lưu tạm trên trình duyệt, vui lòng tải lại trang.",
					);
				}
				return;
			}
			// Speaking (#305): server chặn nộp khi chưa có file / file vừa đổi
			// ở tab khác — refetch để panel hiện đúng file trên server.
			if (
				isHttpError(error) &&
				(error.code === "MEDIA_REQUIRED" || error.code === "MEDIA_CONFLICT")
			) {
				void queryClient.invalidateQueries({
					queryKey: quizDetailQueryKey(source),
				});
				toast.error(
					error.code === "MEDIA_REQUIRED"
						? "Bạn cần tải file bài nói lên trước khi nộp"
						: "File bài nói vừa thay đổi — hãy thử nộp lại",
				);
				return;
			}
			if (
				source.kind === "assignment" &&
				isHttpError(error) &&
				error.status === 404
			) {
				reloadMissingAttempt();
				return;
			}
			toast.error("Không nộp được bài", {
				description:
					isHttpError(error) && error.status === 401
						? "Phiên đăng nhập đã hết hạn."
						: "Vui lòng kiểm tra kết nối rồi thử lại.",
			});
		},
	});

	const handleAnswer = (q: number, value: string) => {
		store?.setAnswer(q, value);
	};
	const handleEssayChange = (value: string) => {
		essayStore?.setAnswer(0, value);
	};
	const handleSelectQuestion = (q: number) => {
		setCurrentQuestion(q);
		scrollToQuestion(q);
	};
	const haltedReason = snapshot.halted ?? essaySnapshot.halted;
	const submitDisabledReason =
		attempt !== null
			? resolveSubmitDisabledReason({
					attemptStatus: attempt.status,
					needsResumeDialog,
					isSubmitting: submitMutation.isPending,
					haltedReason,
					isSpeaking,
					hasMedia,
					mediaUploading,
					mediaExtracting,
					hasPrimaryStore: store !== null,
					hasHybridWriting,
					hasEssayStore: essayStore !== null,
				})
			: null;
	const submitDisabled = attempt === null || submitDisabledReason !== null;
	const guardOpen =
		guardAttemptId !== null &&
		attemptId !== null &&
		guardAttemptId === attemptId &&
		!submitDisabled;

	const handleSubmitClick = () => {
		if (submitDisabled || attemptId === null) return;
		setGuardAttemptId(attemptId);
	};
	const handleConfirmSubmit = () => {
		if (submitDisabled || submitInFlightRef.current) return;
		submitInFlightRef.current = true;
		setGuardAttemptId(null);
		submitMutation.mutate();
	};

	useEffect(() => {
		if (
			guardAttemptId !== null &&
			(attemptId === null || guardAttemptId !== attemptId || submitDisabled)
		) {
			setGuardAttemptId(null);
		}
	}, [guardAttemptId, attemptId, submitDisabled]);

	useEffect(() => {
		if (attemptId !== null || submitInFlightRef.current) {
			submitInFlightRef.current = false;
		}
		if (attemptId === null) {
			setMediaQueueStatus({
				uploading: false,
				extracting: false,
				inFlightCount: 0,
				failedCount: 0,
			});
		}
	}, [attemptId]);

	// Audio streaming & study annotations: gọi hook TRƯỚC mọi early return để
	// không đổi số hook khi attempt chuyển từ null -> in_progress (Rules of Hooks).
	const studyAnnotations = useStudyAnnotationsStorage(attemptId);
	const {
		audioSrc,
		audioLoading,
		audioError,
		onAudioError,
		retry: retryAudio,
	} = useQuizAudioStream(detail?.hasAudio && attempt !== null ? source : null, {
		onAuthError: () => {
			storeRef.current?.halt("auth");
			essayStoreRef.current?.halt("auth");
			setAuthBanner(true);
			reauth();
		},
	});

	// Sau khi rời take screen (store dispose flush PATCH cuối), đánh dấu query
	// detail stale để lần vào lại đọc dữ liệu mới từ server.
	useEffect(() => {
		const cleanupSource: QuizTakeSource =
			sourceKind === "assignment"
				? { kind: "assignment", id: sourceId }
				: { kind: "practice", testId: sourceId };
		return () => {
			void queryClient.invalidateQueries({
				queryKey: quizDetailQueryKey(cleanupSource),
			});
		};
	}, [sourceKind, sourceId, queryClient]);

	useEffect(() => {
		if (store === null && essayStore === null) return;
		const flushKeepalive = () => {
			store?.flush({ keepalive: true });
			essayStore?.flush({ keepalive: true });
		};
		const onVisibilityChange = () => {
			if (document.visibilityState === "hidden") flushKeepalive();
		};
		window.addEventListener("pagehide", flushKeepalive);
		document.addEventListener("visibilitychange", onVisibilityChange);
		return () => {
			window.removeEventListener("pagehide", flushKeepalive);
			document.removeEventListener("visibilitychange", onVisibilityChange);
		};
	}, [store, essayStore]);

	// 404 khi tải lại nghĩa là bài đã bị gỡ khỏi học viên: không giữ bản làm cũ
	// trong cache trên màn hình. Lỗi khác (mất mạng, 5xx) vẫn cho làm tiếp.
	const assignmentRemoved =
		source.kind === "assignment" &&
		quizQuery.isError &&
		isHttpError(quizQuery.error) &&
		quizQuery.error.status === 404;

	// beforeunload guard khi còn thay đổi chưa flush (RT#14).
	useEffect(() => {
		if (assignmentRemoved || (store === null && essayStore === null)) return;
		const handler = (event: BeforeUnloadEvent) => {
			if (store?.isDirty() || essayStore?.isDirty()) {
				event.preventDefault();
				event.returnValue = "";
			}
		};
		window.addEventListener("beforeunload", handler);
		return () => window.removeEventListener("beforeunload", handler);
	}, [store, essayStore, assignmentRemoved]);

	// Attempt đã submitted (refetch phát hiện tab khác nộp) → summary.
	useEffect(() => {
		if (attempt?.status === "submitted" && attemptId) {
			window.location.assign(attemptSummaryHref(attemptId, returnTo));
		}
	}, [attempt?.status, attemptId, returnTo]);

	const pendingExitTarget = resolveQuizExitTarget({
		sourceKind: source.kind,
		skill: detail?.skill,
		classId: detail?.classId,
		returnTo,
	});

	const pendingFallback = (
		<QuizRoutePending
			label={
				source.kind === "practice"
					? "Đang tải đề luyện tập…"
					: "Đang tải bài tập…"
			}
			exitTarget={pendingExitTarget}
		/>
	);

	if (quizQuery.isPending) {
		return pendingFallback;
	}

	if (assignmentRemoved || (attempt === null && quizQuery.isError)) {
		return <QuizTakeError error={quizQuery.error} />;
	}

	if (detail === null) {
		return pendingFallback;
	}

	const exitTarget: QuizRuntimeExitTarget = resolveQuizExitTarget({
		sourceKind: source.kind,
		skill: detail.skill,
		classId: detail.classId,
		returnTo,
	});

	const navigateToExit = () => {
		if (exitTarget.to === "/practice/$skill") {
			void navigate({ to: "/practice/$skill", params: exitTarget.params });
			return;
		}
		if (exitTarget.to === "/classes/$classId") {
			void navigate({
				to: "/classes/$classId",
				params: exitTarget.params,
				search: exitTarget.search,
			});
			return;
		}
		if (exitTarget.to === "returnTo") {
			const { pathname, search } = splitInternalReturnTo(exitTarget.href);
			void navigate({ to: pathname as "/", search: search as never });
			return;
		}
		void navigate({ to: exitTarget.to });
	};

	const handleStartAttempt = () =>
		startMutation.mutate(undefined, {
			onError: (error) => {
				if (isHttpError(error) && error.status === 409) {
					void queryClient.invalidateQueries({
						queryKey: quizDetailQueryKey(source),
					});
					return;
				}
				if (isStudentOrgMismatchError(error)) {
					toast.error("Tổ chức học tập vừa thay đổi — vui lòng tải lại trang.");
					return;
				}
				if (isHttpError(error) && error.status === 404) {
					void queryClient.invalidateQueries({
						queryKey: quizDetailQueryKey(source),
					});
					toast.error(
						source.kind === "practice"
							? "Đề luyện tập này hiện không còn khả dụng."
							: "Bài tập này hiện không còn khả dụng.",
					);
					return;
				}
				toast.error("Không bắt đầu được bài làm", {
					description: "Vui lòng kiểm tra kết nối rồi thử lại.",
				});
			},
		});

	// Chưa start: bài tự luyện hiện màn hình giới thiệu inline (#883);
	// bài giao lớp giữ nguyên gate card + QuizStartDialog modal.
	if (attempt === null) {
		if (source.kind === "practice") {
			return (
				<div className="flex min-h-svh flex-col bg-muted/30">
					<QuizRuntimeHeader
						title={detail.title}
						dueText={dueText}
						saveState={null}
						onSubmitClick={null}
						exitTarget={exitTarget}
					/>
					<PracticeIntroScreen
						detail={detail}
						questionCount={allQuestions.length}
						hasHybridWriting={hasHybridWriting}
						minWords={minWords}
						speakingPartLabel={speakingPartLabel}
						starting={startMutation.isPending}
						onStart={handleStartAttempt}
						onBack={navigateToExit}
					/>
				</div>
			);
		}
		return (
			<div className="flex min-h-svh flex-col bg-muted/30">
				<QuizRuntimeHeader
					title={detail.title}
					dueText={dueText}
					saveState={null}
					onSubmitClick={null}
					exitTarget={exitTarget}
				/>
				<main className="mx-auto flex w-full max-w-[720px] flex-1 flex-col justify-center px-4 py-8">
					<div className="rounded-lg rounded-xl border bg-card p-6 shadow-sm">
						<p className="font-mono text-[11px] text-primary uppercase tracking-[0.2em]">
							Bài kiểm tra
						</p>
						<h2 className="mt-1 font-extrabold text-foreground text-xl tracking-[-0.02em]">
							{detail.title}
						</h2>
						<p className="mt-2 font-mono text-muted-foreground text-xs uppercase tracking-[0.08em]">
							{isSpeaking ? (
								<>
									Bài nói
									{speakingPartLabel && ` · ${speakingPartLabel}`} · nộp tối đa
									10 file âm thanh (≤ 50 MB/file) hoặc video (≤ 200 MB/file)
								</>
							) : isWriting ? (
								<>
									Bài viết
									{minWords !== null && ` · tối thiểu ${minWords} từ`}
								</>
							) : isShadowing ? (
								<>{allQuestions.length} câu shadowing · nghe mẫu và nói đuổi</>
							) : (
								<>
									{allQuestions.length} câu hỏi
									{hasHybridWriting ? " + Bài viết" : ""}
								</>
							)}
						</p>
						<p className="mt-1 text-muted-foreground text-sm">
							{isSpeaking
								? "Bạn có thể chọn nhiều file cùng lúc (tối đa 10 file, mỗi file tối đa 50 MB). Nếu chọn video quay bằng điện thoại, hệ thống tự động chỉ tách lấy phần âm thanh để tải nhanh hơn và hỗ trợ chấm bài."
								: "Bài làm được lưu tự động trong khi bạn làm."}
						</p>
					</div>
				</main>
				<QuizStartDialog
					open
					starting={startMutation.isPending}
					onStart={handleStartAttempt}
					onCancel={navigateToExit}
				/>
			</div>
		);
	}

	const combinedSaveState: QuizSaveState =
		snapshot.saveState === "error" ||
		(hasHybridWriting && essaySnapshot.saveState === "error")
			? "error"
			: snapshot.saveState === "saving" ||
					(hasHybridWriting && essaySnapshot.saveState === "saving")
				? "saving"
				: "saved";
	const hasUnsavedExitWork = Boolean(
		store?.isDirty() ||
			essayStore?.isDirty() ||
			combinedSaveState === "saving" ||
			combinedSaveState === "error",
	);
	const hasAnsweredWork = Object.values(answers).some((value) =>
		isAnsweredValue(value),
	);
	const hasEssayWork =
		essayText.trim().length > 0 || hybridEssayText.trim().length > 0;
	const hasInProgressWork =
		hasAnsweredWork || hasEssayWork || hasMedia || hasUnsavedExitWork;
	// Khi đang tải lên/tách file Speaking, nhường hoàn toàn cho `uploadBlocker`
	// ("Đang tải file bài nói") để tránh hiện 2 dialog xác nhận chồng nhau và
	// giữ nguyên <Link> Thoát đi qua router blocker (#305, multi-upload).
	const shouldGuardExit =
		attempt.status === "in_progress" &&
		hasInProgressWork &&
		!mediaUploading &&
		!mediaExtracting;
	const handleExitRequest = () => {
		if (shouldGuardExit) {
			setExitGuardOpen(true);
			return;
		}
		navigateToExit();
	};
	const handleConfirmExit = () => {
		store?.flush({ keepalive: true });
		essayStore?.flush({ keepalive: true });
		setExitGuardOpen(false);
		navigateToExit();
	};
	const submitDialogCopy = resolveSubmitDialogCopy({
		unansweredCount,
		totalQuestions: allQuestions.length,
		isWriting,
		isSpeaking,
		isShadowing,
		hasHybridWriting,
		essayGuardOpen,
		essayEmpty,
		wordCount,
		minWords,
		mediaCount: mediaItems.length,
		failedUploadCount: mediaQueueStatus.failedCount,
	});
	// Writing thay navigator số câu bằng footer đếm từ (#304) — giữ testid
	// navigator-progress nên helper e2e openPaper dùng chung được.
	const navigator = isSpeaking ? (
		<QuizSpeakingFooter
			hasMedia={hasMedia}
			mediaCount={mediaItems.length}
			inFlightCount={mediaQueueStatus.inFlightCount}
		/>
	) : isWriting ? (
		<QuizEssayFooter text={essayText} minWords={minWords} />
	) : (
		<QuizNavigator
			parts={parts}
			answers={answers}
			current={currentQuestion}
			onSelect={handleSelectQuestion}
			writingProgress={hasHybridWriting ? { wordCount, minWords } : null}
		/>
	);
	// Reading có passage → split-pane: bài đọc trái, bài làm phải, cuộn độc
	// lập; skill khác / passage rỗng giữ 1 cột như cũ.
	const splitPane = isReadingSplitPane(detail.skill, detail.passage);
	const enableStudyAnnotations =
		(detail.skill === "reading" || detail.skill === "listening") &&
		!isShadowing;
	const dictionaryPolicy = resolveQuickDictionaryPolicy({
		mode: "take",
		timeLimitSeconds: detail.timeLimitSeconds,
	});

	const quizContent = isShadowing ? (
		<main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
			<ShadowingLessonWorkspace
				mode="take"
				title={detail.title}
				hideTitle
				level={detail.level}
				intro={detail.intro}
				sentences={shadowingSentences}
				progressByIndex={shadowingProgressByIndex}
				onCommitProgress={(index, next) =>
					handleAnswer(index, serializeShadowingProgress(next))
				}
				onResetProgress={() => {
					for (let i = 0; i < shadowingSentences.length; i += 1) {
						if (shadowingProgressByIndex[i] || answers[i]) {
							handleAnswer(i, "");
						}
					}
				}}
				shortcutsDisabled={
					needsResumeDialog ||
					guardOpen ||
					exitGuardOpen ||
					uploadBlocker.status === "blocked"
				}
				hasAudio={Boolean(detail.hasAudio)}
				audioSrc={audioSrc}
				audioLoading={audioLoading}
				audioError={audioError ? "Không tải được audio toàn bài." : null}
				onRetryAudio={retryAudio}
				summaryActions={
					<Button
						type="button"
						size="sm"
						onClick={handleSubmitClick}
						disabled={submitDisabled}
					>
						Nộp bài
					</Button>
				}
			/>
		</main>
	) : splitPane ? (
		<div className="flex min-h-0 flex-1 flex-col">
			<QuizReadingSplitLayout
				fillParent
				passage={detail.passage}
				illustrationUrl={
					shouldShowReadingIllustration({
						skill: detail.skill,
						type: detail.type,
						questions: detail.questions,
						imageUrl: detail.imageUrl,
					})
						? detail.imageUrl
						: undefined
				}
				illustrationAlt={
					detail.title
						? `Hình minh hoạ ${detail.title}`
						: "Hình minh hoạ bài đọc"
				}
				navigator={navigator}
			>
				<div className="mx-auto w-full max-w-[720px]">
					<QuizPaper
						detail={detail}
						parts={parts}
						answers={answers}
						onAnswer={handleAnswer}
						currentQuestion={currentQuestion}
						shuffleSeed={attemptId ?? detail.assignmentId}
						hidePassage
						audioSrc={audioSrc}
						audioLoading={audioLoading}
						audioError={audioError}
						audioCrossOrigin="use-credentials"
						onAudioError={onAudioError}
						onAudioRetry={retryAudio}
						writingSection={hybridWriting}
						essay={hybridEssayText}
						onEssayChange={handleEssayChange}
					/>
				</div>
			</QuizReadingSplitLayout>
		</div>
	) : (
		<>
			<main
				className={`mx-auto w-full flex-1 px-4 py-6 ${hasClassify ? "max-w-[960px]" : "max-w-[720px]"}`}
			>
				<QuizPaper
					detail={detail}
					parts={parts}
					answers={answers}
					onAnswer={handleAnswer}
					currentQuestion={currentQuestion}
					shuffleSeed={attemptId ?? detail.assignmentId}
					audioSrc={audioSrc}
					audioLoading={audioLoading}
					audioError={audioError}
					audioCrossOrigin="use-credentials"
					onAudioError={onAudioError}
					onAudioRetry={retryAudio}
					writingSection={hybridWriting}
					essay={hybridEssayText}
					onEssayChange={handleEssayChange}
				/>
				{isSpeaking && attemptId && (
					<div className="mt-6 flex flex-col gap-4">
						<SpeakingSubmissionPanel
							source={source}
							attemptId={attemptId}
							mediaItems={mediaItems}
							disabled={
								submitMutation.isPending ||
								snapshot.halted !== null ||
								!storeActive
							}
							onQueueStatusChange={setMediaQueueStatus}
							onAlreadySubmitted={() =>
								window.location.assign(attemptSummaryHref(attemptId, returnTo))
							}
							onAuthError={() => {
								storeRef.current?.halt("auth");
								setAuthBanner(true);
								reauth();
							}}
						/>
						{!hasMedia && (
							<p className="text-muted-foreground text-sm">
								Tải file bài nói lên để nộp bài.
							</p>
						)}
					</div>
				)}
			</main>
			{navigator}
		</>
	);

	return (
		<div
			className={cn(
				"flex min-h-svh flex-col bg-muted/30",
				splitPane && "lg:h-svh lg:overflow-hidden",
			)}
		>
			<QuizRuntimeHeader
				title={detail.title}
				dueText={dueText}
				// Speaking không autosave gì — file lưu ngay khi tải lên.
				saveState={store && !isSpeaking ? combinedSaveState : null}
				onSubmitClick={handleSubmitClick}
				submitDisabled={submitDisabled}
				submitDisabledReason={submitDisabledReason}
				exitTarget={exitTarget}
				onExitClick={shouldGuardExit ? handleExitRequest : undefined}
			>
				{timerKey && detail.timeLimitSeconds && attempt.startedAt ? (
					<QuizTimerBadge
						key={timerKey}
						timeLimitSeconds={detail.timeLimitSeconds}
						startedAt={attempt.startedAt}
						onExpiredChange={(expired) =>
							setExpiredTimerKey(expired ? timerKey : null)
						}
					/>
				) : null}
				{isShadowing ? <ThemeToggle /> : null}
			</QuizRuntimeHeader>
			{authBanner && (
				<div
					role="alert"
					data-testid="auth-error-banner"
					className="shrink-0 border-danger/30 border-b bg-danger-soft px-4 py-2 text-danger text-sm"
				>
					Phiên đăng nhập đã hết hạn — bài làm của bạn được giữ lại. Đang chuyển
					đến trang đăng nhập…
				</div>
			)}
			{timeExpired && (
				<div
					role="status"
					data-testid="quiz-time-expired-banner"
					className="shrink-0 border-warn/40 border-b bg-warn-soft px-4 py-2 text-foreground text-xs sm:text-sm"
				>
					Đã hết thời gian làm bài — bạn vẫn có thể hoàn thành câu trả lời và
					nộp bài bình thường.
				</div>
			)}
			{enableStudyAnnotations && attemptId ? (
				<StudyAnnotationProvider
					mode={storeActive ? "edit" : "readonly"}
					getSurfaceItems={studyAnnotations.getSurfaceItems}
					setSurfaceItems={
						storeActive ? studyAnnotations.setSurfaceItems : undefined
					}
					onClearAll={storeActive ? studyAnnotations.clearAll : undefined}
					totalCount={studyAnnotations.totalCount}
					dictionaryPolicy={dictionaryPolicy}
					onLookupWord={
						dictionaryPolicy === "enabled"
							? handleLookupDictionaryWord
							: undefined
					}
				>
					<StudyAnnotationToolbar
						rightSlot={
							<QuickDictionaryStatusControl
								policy={dictionaryPolicy}
								onLookupWord={
									dictionaryPolicy === "enabled"
										? handleLookupDictionaryWord
										: undefined
								}
							/>
						}
					/>
					{quizContent}
					{dictionaryPolicy === "enabled" && (
						<QuickDictionaryPopover
							request={dictionaryRequest}
							onClose={handleCloseDictionary}
							lookupWord={lookupStudentDictionary}
							resolveAudioUrl={resolveStudentDictionaryAudioUrl}
						/>
					)}
				</StudyAnnotationProvider>
			) : (
				quizContent
			)}
			{needsResumeDialog && (
				<QuizResumeDialog
					open
					onResume={() => setResumeConfirmed(true)}
					onCancel={navigateToExit}
				/>
			)}
			<QuizDialog
				open={uploadBlocker.status === "blocked"}
				title="Đang tải file bài nói"
				description={
					hasMedia
						? "Rời trang bây giờ sẽ hủy việc xử lý và tải các file bài nói đang dở. Các file đã tải lên xong vẫn được giữ lại. Bạn có chắc muốn rời trang?"
						: "Rời trang bây giờ sẽ hủy việc xử lý và tải file bài nói. Bạn có chắc muốn rời trang?"
				}
				confirmLabel="Rời trang"
				cancelLabel="Ở lại"
				tone="danger"
				onConfirm={() => uploadBlocker.proceed?.()}
				onCancel={() => uploadBlocker.reset?.()}
			/>
			<QuizExitGuardDialog
				open={exitGuardOpen}
				hasUnsavedChanges={hasUnsavedExitWork}
				onContinue={() => setExitGuardOpen(false)}
				onExit={handleConfirmExit}
			/>
			<QuizSubmitGuardDialog
				open={guardOpen}
				unansweredCount={unansweredCount}
				title={submitDialogCopy.title}
				description={submitDialogCopy.description}
				tone={submitDialogCopy.tone}
				confirmDisabled={submitDisabled}
				onConfirm={handleConfirmSubmit}
				onCancel={() => setGuardAttemptId(null)}
			/>
		</div>
	);
}
