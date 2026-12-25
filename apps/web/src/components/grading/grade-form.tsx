import { useBlocker } from "@tanstack/react-router";
import {
	type CommentSuggestionLanguage,
	type CommentSuggestionResponse,
	type CommentSuggestionTone,
	type GradingFeedbackAudio,
	QUIZ_FEEDBACK_MAX,
	type QuizAttemptGrade,
	type QuizGradeInput,
} from "@teacher-os/api/contracts";
import {
	criteriaForSkill,
	criterionLabelForScale,
	formatOverallGrade,
	type GradableSkill,
	type GradingScale,
	gradeScaleOf,
	overallScoreForScale,
} from "@teacher-os/api/lib/ielts-band";
import { AlertCircle, BookOpen, CheckCircle2 } from "lucide-react";
import {
	type MutableRefObject,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { fmtWhen } from "@/components/assignments/assignment-status";
import {
	AiCommentSuggester,
	appendSuggestedComment,
} from "@/components/grading/ai-comment-suggester";
import { BandSlider } from "@/components/grading/band-slider";
import { CommunicationRubricModal } from "@/components/grading/communication-rubric-modal";
import { CommunicationScoreInput } from "@/components/grading/communication-score-input";
import {
	FeedbackAudioRecorder,
	type FeedbackAudioRecorderStatus,
	type FeedbackAudioSyncState,
	type FeedbackAudioUploadInput,
} from "@/components/grading/feedback-audio-recorder";
import {
	GradingAutoSaveBadge,
	GradingDraftRecoveryBanner,
} from "@/components/grading/grading-auto-save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import {
	type SaveDraftResult,
	useGradingAutoSave,
} from "@/hooks/use-grading-auto-save";
import { cn } from "@/lib/cn";

/**
 * Form chấm 4 tiêu chí IELTS (#319) bằng BandSlider (#331). Mỗi tiêu chí là
 * `number | null` — `null` nghĩa là chưa chọn: nút Lưu nháp mở khi có ít nhất
 * 1 tiêu chí hoặc nhận xét (hoặc đã có nháp), nút Gửi điểm chỉ mở khi đủ 4.
 * Band tổng tự tính từ scores đã chọn (`ieltsOverallBand`) và chỉ hiện khi
 * đủ. `key` theo `gradedAt` ở caller để sau khi lưu form remount với giá
 * trị server mới.
 */
export const PUBLISH_GRADE_FORBIDDEN_TOOLTIP =
	"Chỉ Giáo viên đứng lớp được chốt trả bài";

export interface GradeFormAutoSaveConfig {
	storageKey: string;
	serverVersion: number;
	serverUpdatedAt?: string | null;
	publishLocked?: boolean;
	debounceMs?: number;
	retryDelaysMs?: readonly number[];
	publishFlushTimeoutMs?: number;
	saveDraft: (
		input: QuizGradeInput,
		version: number,
	) => Promise<SaveDraftResult>;
	onSaved?: (result: SaveDraftResult, input: QuizGradeInput) => void;
	onConflict?: (error: unknown, input: QuizGradeInput) => void;
	onUnauthorized?: () => void;
	onReload?: () => void;
}

export interface GradeFormAudioFeedbackConfig {
	audio: GradingFeedbackAudio | null;
	syncState?: FeedbackAudioSyncState;
	hasPublishedPrevious?: boolean;
	pendingDelete?: boolean;
	resetKey?: string;
	externalLocalUrl?: string | null;
	hasPendingPostPublishChange?: boolean;
	onUpload: (
		input: FeedbackAudioUploadInput,
		opts: { signal: AbortSignal },
	) => Promise<void>;
	onDelete: () => Promise<void>;
	onUndo?: () => void;
	onFetchAudioUrl: (signal: AbortSignal) => Promise<string>;
	onLocalUrlChange?: (url: string | null) => void;
	onUnauthorized?: () => void;
}

const AUDIO_LEAVE_CONFIRM_MESSAGE =
	"Bạn đang có nhận xét ghi âm chưa lưu hoặc chưa cập nhật cho học viên. Rời trang bây giờ sẽ làm mất thay đổi âm thanh này — bạn có chắc muốn rời đi?";

const NOOP_SAVE_DRAFT = async (
	_input: QuizGradeInput,
	version: number,
): Promise<SaveDraftResult> => ({ version });

function validateGradeDraftBackup(raw: unknown): QuizGradeInput | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const candidate = raw as { scores?: unknown; feedback?: unknown };
	if (
		!candidate.scores ||
		typeof candidate.scores !== "object" ||
		Array.isArray(candidate.scores) ||
		typeof candidate.feedback !== "string"
	) {
		return null;
	}
	const scores: Record<string, number> = {};
	for (const [k, v] of Object.entries(
		candidate.scores as Record<string, unknown>,
	)) {
		if (typeof v === "number" && Number.isFinite(v)) {
			scores[k] = v;
		}
	}
	return { scores, feedback: candidate.feedback };
}

export function GradeForm({
	skill,
	part,
	gradingScale = "ielts",
	initial,
	legacyScaleGrade = null,
	saving,
	error,
	savedAt,
	savedKind = "published",
	onSave,
	onOverallChange,
	isPublished = false,
	hasExistingDraft = false,
	aiProcessing = false,
	savingDraft,
	draftError,
	onSaveDraft,
	canPublish = true,
	canSuggestComment = true,
	onSuggestComment,
	suggestResetKey,
	autoSave,
	appendFeedbackRef,
	onFeedbackLengthChange,
	hasSpeakingTranscript = false,
	audioFeedback,
}: {
	skill: GradableSkill;
	part: string;
	/** Phương thức/thang chấm của bài này: IELTS (0–9) hoặc Giao tiếp (0–100). */
	gradingScale?: GradingScale;
	initial: QuizAttemptGrade | null;
	/** Điểm đã chấm ở thang khác (vd bài cũ lớp Giao tiếp từng chấm IELTS) để cảnh báo khi sửa. */
	legacyScaleGrade?: QuizAttemptGrade | null;
	saving: boolean;
	error: string | null;
	savedAt: string | null;
	savedKind?: "draft" | "published" | "updated";
	onSave(input: QuizGradeInput, latestVersion?: number): void;
	/** Điểm tổng sống đẩy lên PageHead của route — form chỉ tính, không
	 * tự render con số lớn (design `Grading`). */
	onOverallChange?(band: string): void;
	/** Đã gửi điểm chính thức cho học viên — ẩn Lưu nháp, nút chính đổi sang "Cập nhật điểm". */
	isPublished?: boolean;
	/** Đã có bản nháp teacher_reviewing trên server — cho phép lưu nháp cả khi xoá trắng trường. */
	hasExistingDraft?: boolean;
	/** Draft đang ai_processing — khoá nút Lưu nháp để không đụng pipeline AI. */
	aiProcessing?: boolean;
	savingDraft?: boolean;
	draftError?: string | null;
	onSaveDraft?(input: QuizGradeInput): void;
	/** TOS-33 D1: `canPublishGrade(role)` — `ta` chỉ được Lưu nháp,
	 * nút Gửi điểm bị khóa kèm tooltip. */
	canPublish?: boolean;
	/** #1180: quyền gọi gợi ý nhận xét AI (`canReviewGrade` — cho phép GV & TA). */
	canSuggestComment?: boolean;
	/** #1180: callback gọi API gợi ý nhận xét tổng quan AI on-demand. */
	onSuggestComment?: (params: {
		tone: CommentSuggestionTone;
		language: CommentSuggestionLanguage;
		scores: Record<string, number | null>;
		existingFeedback: string;
		signal: AbortSignal;
	}) => Promise<CommentSuggestionResponse>;
	/** #1180: định danh attempt để hủy stale request khi chuyển bài. */
	suggestResetKey?: string;
	/** #1181: cấu hình tự động lưu nháp qua useGradingAutoSave. */
	autoSave?: GradeFormAutoSaveConfig;
	/** Speaking Transcript: nối thêm nhận xét 1 chạm vào #grade-feedback mà không remount form. */
	appendFeedbackRef?: MutableRefObject<
		((snippet: string) => { inserted: boolean; truncated: boolean }) | null
	>;
	/** Báo độ dài hiện tại của #grade-feedback cho nút Chèn vào nhận xét. */
	onFeedbackLengthChange?: (length: number) => void;
	/** Hiển thị ghi chú nhỏ dưới AiCommentSuggester khi đã có transcript Speaking. */
	hasSpeakingTranscript?: boolean;
	/** Nhận xét ghi âm song song văn bản (`ux-spec.md` Mục 1). */
	audioFeedback?: GradeFormAudioFeedbackConfig;
}) {
	const keys = criteriaForSkill(skill);
	const [rubricOpen, setRubricOpen] = useState(false);
	const [scores, setScores] = useState<Record<string, number | null>>(() =>
		Object.fromEntries(keys.map((key) => [key, initial?.scores[key] ?? null])),
	);
	const [feedback, setFeedback] = useState(initial?.feedback ?? "");
	const [manualFlushing, setManualFlushing] = useState(false);
	const [flushingForPublish, setFlushingForPublish] = useState(false);
	const flushingForPublishRef = useRef(false);
	const [feedbackFlash, setFeedbackFlash] = useState(false);
	const feedbackFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
		null,
	);
	const [recorderState, setRecorderState] =
		useState<FeedbackAudioRecorderStatus>("idle");
	const stopRecordBtnRef = useRef<HTMLButtonElement | null>(null);

	const initialBaseline = useMemo<QuizGradeInput | undefined>(() => {
		if (!autoSave) return undefined;
		const initialScores = Object.fromEntries(
			keys
				.filter((key) => initial?.scores[key] !== undefined)
				.map((key) => [key, initial?.scores[key] as number]),
		);
		return {
			scores: initialScores,
			feedback: initial?.feedback ?? "",
		};
	}, [autoSave, initial, keys]);

	const autoSaveEnabled = Boolean(autoSave && !isPublished && !aiProcessing);
	const autoSaveHook = useGradingAutoSave<QuizGradeInput>({
		storageKey: autoSave?.storageKey ?? "",
		enabled: autoSaveEnabled,
		serverVersion: autoSave?.serverVersion ?? 0,
		serverUpdatedAt: autoSave?.serverUpdatedAt ?? null,
		serverBaseline: initialBaseline,
		publishLocked: Boolean(
			saving || flushingForPublish || autoSave?.publishLocked,
		),
		debounceMs: autoSave?.debounceMs,
		retryDelaysMs: autoSave?.retryDelaysMs,
		publishFlushTimeoutMs: autoSave?.publishFlushTimeoutMs,
		validateBackup: validateGradeDraftBackup,
		saveDraft: autoSave?.saveDraft ?? NOOP_SAVE_DRAFT,
		onSaved: autoSave?.onSaved,
		onConflict: autoSave?.onConflict,
		onUnauthorized: autoSave?.onUnauthorized,
	});

	const isSaving =
		saving || Boolean(savingDraft) || manualFlushing || flushingForPublish;
	const isAutoSaving = autoSaveHook.status === "saving";
	const isComm = gradingScale === "communication_100";

	const hasAudioFeedback = Boolean(
		audioFeedback &&
			audioFeedback.audio !== null &&
			!audioFeedback.pendingDelete,
	);
	const hasTextFeedback = feedback.trim().length > 0;
	const isAudioRecordingOrRequesting =
		recorderState === "recording" || recorderState === "requesting_mic";
	const isAudioUploading = recorderState === "uploading";
	const isAudioUploadError = recorderState === "upload_error";
	const isAudioActionBlocked =
		isAudioRecordingOrRequesting || isAudioUploading || isAudioUploadError;
	const hasPendingPostPublishAudio = Boolean(
		isPublished && audioFeedback?.hasPendingPostPublishChange,
	);
	const shouldGuardAudioLeave =
		isAudioActionBlocked || hasPendingPostPublishAudio;
	const shouldGuardAudioLeaveRef = useRef(shouldGuardAudioLeave);
	shouldGuardAudioLeaveRef.current = shouldGuardAudioLeave;

	useBlocker({
		disabled: !shouldGuardAudioLeave,
		enableBeforeUnload: false,
		shouldBlockFn: async () => {
			if (!shouldGuardAudioLeaveRef.current) return false;
			return !window.confirm(AUDIO_LEAVE_CONFIRM_MESSAGE);
		},
	});

	useEffect(() => {
		if (!shouldGuardAudioLeave || typeof window === "undefined") return;
		const onBeforeUnload = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", onBeforeUnload);
		return () => window.removeEventListener("beforeunload", onBeforeUnload);
	}, [shouldGuardAudioLeave]);

	const toPartialScores = (
		map: Record<string, number | null>,
	): Record<string, number> =>
		Object.fromEntries(
			keys
				.filter((key) => map[key] !== null && map[key] !== undefined)
				.map((key) => [key, map[key] as number]),
		);

	const complete = keys.every((key) => scores[key] !== null);
	const values = complete ? keys.map((key) => scores[key] as number) : [];
	const overallText = complete
		? formatOverallGrade(
				overallScoreForScale(values, gradingScale),
				gradingScale,
			)
		: "—";
	const partialScores = toPartialScores(scores);
	const hasAnyInput =
		Object.keys(partialScores).length > 0 ||
		feedback.trim().length > 0 ||
		(!isPublished && hasAudioFeedback);
	const hasDraftAction = Boolean(onSaveDraft || autoSave);
	const canSaveDraft =
		!isPublished &&
		hasDraftAction &&
		!isSaving &&
		!isAutoSaving &&
		!aiProcessing &&
		!isAudioActionBlocked &&
		(hasAnyInput || hasExistingDraft);

	const triggerAutoSave = (
		nextScores: Record<string, number | null>,
		nextFeedback: string,
	) => {
		if (!autoSaveEnabled) return;
		const nextPartial = toPartialScores(nextScores);
		const nextHasInput =
			Object.keys(nextPartial).length > 0 || nextFeedback.trim().length > 0;
		if (!nextHasInput && !hasExistingDraft) return;
		autoSaveHook.scheduleSave({
			scores: nextPartial,
			feedback: nextFeedback,
		});
	};

	const handleRestoreBackup = () => {
		const restored = autoSaveHook.restoreBackup();
		if (!restored) return;
		const nextScores = Object.fromEntries(
			keys.map((key) => [
				key,
				typeof restored.scores[key] === "number" ? restored.scores[key] : null,
			]),
		);
		setScores(nextScores);
		setFeedback(restored.feedback);
		triggerAutoSave(nextScores, restored.feedback);
	};

	// Điểm tổng sống lên PageHead qua callback — route là nơi render con số.
	useEffect(() => {
		onOverallChange?.(overallText);
	}, [onOverallChange, overallText]);

	useEffect(() => {
		onFeedbackLengthChange?.(feedback.length);
	}, [onFeedbackLengthChange, feedback.length]);

	useEffect(() => {
		return () => {
			if (feedbackFlashTimerRef.current) {
				clearTimeout(feedbackFlashTimerRef.current);
			}
		};
	}, []);

	const latestFeedbackActionRef = useRef<
		((snippet: string) => { inserted: boolean; truncated: boolean }) | null
	>(null);
	latestFeedbackActionRef.current = (snippet: string) => {
		if (isSaving) return { inserted: false, truncated: false };
		const clean = snippet.trim();
		if (clean.length === 0 || feedback.length >= QUIZ_FEEDBACK_MAX) {
			return { inserted: false, truncated: false };
		}
		const trimmedRightLen =
			feedback.trim().length === 0 ? 0 : feedback.trimEnd().length;
		const sepLen = trimmedRightLen > 0 ? 2 : 0;
		const remaining = QUIZ_FEEDBACK_MAX - trimmedRightLen - sepLen;
		if (remaining <= 0) {
			return { inserted: false, truncated: false };
		}
		const nextFeedback = appendSuggestedComment(
			feedback,
			clean,
			QUIZ_FEEDBACK_MAX,
		);
		if (nextFeedback === feedback) {
			return { inserted: false, truncated: false };
		}
		setFeedback(nextFeedback);
		triggerAutoSave(scores, nextFeedback);
		const reducedMotion =
			typeof window !== "undefined" &&
			typeof window.matchMedia === "function" &&
			window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		if (!reducedMotion) {
			setFeedbackFlash(true);
			if (feedbackFlashTimerRef.current) {
				clearTimeout(feedbackFlashTimerRef.current);
			}
			feedbackFlashTimerRef.current = setTimeout(
				() => setFeedbackFlash(false),
				200,
			);
		}
		return { inserted: true, truncated: clean.length > remaining };
	};

	useEffect(() => {
		if (!appendFeedbackRef) return;
		appendFeedbackRef.current = (snippet: string) =>
			latestFeedbackActionRef.current?.(snippet) ?? {
				inserted: false,
				truncated: false,
			};
		return () => {
			appendFeedbackRef.current = null;
		};
	}, [appendFeedbackRef]);

	return (
		<form
			data-testid="grade-form"
			data-grading-scale={gradingScale}
			aria-busy={isSaving}
			className="flex flex-col gap-4"
			onSubmit={(event) => {
				event.preventDefault();
				if (isAudioRecordingOrRequesting) {
					stopRecordBtnRef.current?.focus();
					return;
				}
				if (
					isAudioActionBlocked ||
					!complete ||
					isSaving ||
					flushingForPublishRef.current ||
					!canPublish
				)
					return;
				const payload: QuizGradeInput = {
					scores: Object.fromEntries(
						keys.map((key) => [key, scores[key] as number]),
					),
					feedback,
				};
				if (autoSave && !isPublished) {
					if (!autoSaveHook.hasInFlight()) {
						const prep = autoSaveHook.prepareForPublishSync();
						if (prep.conflict) {
							autoSaveHook.releasePublishLock();
							return;
						}
						onSave(payload, prep.version);
						return;
					}
					flushingForPublishRef.current = true;
					setFlushingForPublish(true);
					void (async () => {
						try {
							const prep = await autoSaveHook.prepareForPublish();
							if (prep.conflict) {
								autoSaveHook.releasePublishLock();
								return;
							}
							onSave(payload, prep.version);
						} finally {
							flushingForPublishRef.current = false;
							setFlushingForPublish(false);
						}
					})();
					return;
				}
				onSave(payload);
			}}
		>
			<div className="flex flex-wrap items-center justify-between gap-2 border-border border-b pb-3">
				<div className="flex flex-wrap items-center gap-2">
					<span className="font-medium text-muted-foreground text-xs">
						Phương thức chấm:
					</span>
					<Badge
						variant={isComm ? "secondary" : "outline"}
						data-testid="grade-form-method-badge"
					>
						{isComm ? "Giao tiếp · Thang điểm 100" : "IELTS · Thang Band 0–9"}
					</Badge>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					{autoSave && !isPublished && (
						<GradingAutoSaveBadge
							status={autoSaveHook.status}
							lastSavedAt={autoSaveHook.lastSavedAt}
							onRetry={() => void autoSaveHook.retryNow()}
							onReload={autoSave.onReload}
						/>
					)}
					{isComm && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							data-testid="open-communication-rubric"
							onClick={() => setRubricOpen(true)}
						>
							<BookOpen aria-hidden="true" className="mr-1.5 size-3.5" />
							Xem bảng Rubric
						</Button>
					)}
				</div>
			</div>
			{autoSave && !isPublished && autoSaveHook.recoveryBackup !== null && (
				<GradingDraftRecoveryBanner
					savedAt={autoSaveHook.recoveryBackup.savedAt}
					onRestore={handleRestoreBackup}
					onDismiss={autoSaveHook.dismissBackup}
				/>
			)}
			{legacyScaleGrade && gradeScaleOf(legacyScaleGrade) !== gradingScale && (
				<p
					data-testid="legacy-scale-warning"
					role="status"
					className="rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-foreground text-xs"
				>
					{`Bài này từng được chấm theo thang ${gradeScaleOf(legacyScaleGrade) === "communication_100" ? `100 (${formatOverallGrade(legacyScaleGrade.band, "communication_100")})` : `IELTS (Band ${formatOverallGrade(legacyScaleGrade.band, "ielts")})`}. Chọn điểm theo thang ${isComm ? "100" : "IELTS 0–9"} để cập nhật sang phương thức hiện tại.`}
				</p>
			)}
			{(hasExistingDraft || (!isPublished && hasAudioFeedback)) &&
				!isPublished && (
					<p
						data-testid="draft-status-banner"
						role="status"
						className="rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-foreground text-xs"
					>
						{hasAudioFeedback
							? "Bản nháp đã lưu (gồm nhận xét ghi âm) — tạm chưa gửi điểm cho học viên."
							: "Bản nháp đã lưu — tạm chưa gửi điểm cho học viên."}
					</p>
				)}
			{keys.map((key) => {
				const label = criterionLabelForScale(skill, key, part, gradingScale);
				return (
					<Field key={key} label={label}>
						{isComm ? (
							<CommunicationScoreInput
								id={`grade-${key}`}
								skill={skill}
								criterionKey={key}
								criterionLabel={label}
								value={scores[key]}
								disabled={isSaving}
								onChange={(score) => {
									if (isSaving) return;
									const nextScores = { ...scores, [key]: score };
									setScores(nextScores);
									triggerAutoSave(nextScores, feedback);
								}}
							/>
						) : (
							<BandSlider
								id={`grade-${key}`}
								value={scores[key]}
								disabled={isSaving}
								onChange={(band) => {
									if (isSaving) return;
									const nextScores = { ...scores, [key]: band };
									setScores(nextScores);
									triggerAutoSave(nextScores, feedback);
								}}
							/>
						)}
					</Field>
				);
			})}
			<div className="flex flex-col gap-3 border-border border-t pt-4">
				<Field label="Nhận xét cho học viên">
					<Textarea
						id="grade-feedback"
						maxLength={QUIZ_FEEDBACK_MAX}
						placeholder="Tuỳ chọn…"
						value={feedback}
						disabled={isSaving}
						className={
							feedbackFlash
								? "ring-2 ring-primary/40 transition-shadow duration-200"
								: undefined
						}
						onChange={(event) => {
							if (isSaving) return;
							const nextFeedback = event.target.value;
							setFeedback(nextFeedback);
							triggerAutoSave(scores, nextFeedback);
						}}
					/>
				</Field>
				<p className="text-muted-foreground text-xs">
					{feedback.length}/{QUIZ_FEEDBACK_MAX}
				</p>
				{onSuggestComment && (
					<div className="flex flex-col gap-1.5">
						<AiCommentSuggester
							currentComment={feedback}
							maxLength={QUIZ_FEEDBACK_MAX}
							readOnly={isPublished || !canSuggestComment}
							disabled={isSaving || aiProcessing}
							resetKey={suggestResetKey}
							onSuggest={({ tone, language, signal }) =>
								onSuggestComment({
									tone,
									language,
									scores,
									existingFeedback: feedback,
									signal,
								})
							}
							onCommitComment={(nextFeedback) => {
								if (isSaving) return;
								setFeedback(nextFeedback);
								triggerAutoSave(scores, nextFeedback);
							}}
						/>
						{hasSpeakingTranscript && !isPublished && canSuggestComment && (
							<p
								data-testid="ai-comment-speaking-context-hint"
								className="text-muted-foreground text-xs"
							>
								Sẽ tự động tham chiếu transcript và ghi chú bài nói hiện có.
							</p>
						)}
					</div>
				)}
				{audioFeedback && (
					<FeedbackAudioRecorder
						audio={audioFeedback.audio}
						syncState={audioFeedback.syncState}
						isPublished={isPublished}
						hasPublishedPrevious={audioFeedback.hasPublishedPrevious}
						pendingDelete={audioFeedback.pendingDelete}
						readOnly={isPublished && !canPublish}
						disabled={isSaving || aiProcessing}
						disabledReason={
							aiProcessing
								? "Đang khoá ghi âm trong lúc AI chấm nháp — chờ vài giây để tiếp tục."
								: null
						}
						resetKey={audioFeedback.resetKey}
						externalLocalUrl={audioFeedback.externalLocalUrl}
						onUpload={audioFeedback.onUpload}
						onDelete={audioFeedback.onDelete}
						onUndo={audioFeedback.onUndo}
						onFetchAudioUrl={audioFeedback.onFetchAudioUrl}
						onStateChange={setRecorderState}
						onLocalUrlChange={audioFeedback.onLocalUrlChange}
						onUnauthorized={audioFeedback.onUnauthorized}
						stopButtonRef={stopRecordBtnRef}
					/>
				)}
				{audioFeedback && hasTextFeedback && hasAudioFeedback && (
					<p
						data-testid="audio-feedback-both-hint"
						className="flex items-start gap-1.5 text-muted-foreground text-xs"
					>
						<CheckCircle2
							aria-hidden="true"
							className="mt-0.5 size-3.5 shrink-0 text-success"
						/>
						<span>Học viên sẽ xem được cả nhận xét văn bản và bản ghi âm.</span>
					</p>
				)}
				{hasPendingPostPublishAudio && !isAudioActionBlocked && canPublish && (
					<p
						data-testid="audio-feedback-pending-publish-hint"
						className="text-muted-foreground text-xs"
					>
						Bạn có thay đổi nhận xét ghi âm chưa gửi — bấm “Cập nhật điểm” để áp
						dụng cho học viên.
					</p>
				)}
			</div>

			{isAudioActionBlocked && (
				<div
					id="audio-feedback-action-guard"
					data-testid="audio-feedback-action-guard"
					role={isAudioUploadError ? "alert" : "status"}
					className={cn(
						"flex items-start gap-2 rounded-md border px-3 py-2 text-foreground text-xs",
						isAudioUploadError
							? "border-destructive/50 bg-destructive-soft"
							: "border-warn/60 bg-warn-soft",
					)}
				>
					<AlertCircle
						aria-hidden="true"
						className={cn(
							"mt-0.5 size-3.5 shrink-0",
							isAudioUploadError ? "text-destructive" : "text-warn",
						)}
					/>
					<span>
						{isAudioRecordingOrRequesting
							? "Đang ghi âm nhận xét — hãy bấm “Dừng & lưu” hoặc “Huỷ” trước khi lưu nháp hoặc gửi điểm."
							: isAudioUploading
								? "Đang tải bản ghi âm lên máy chủ — vui lòng đợi hoàn tất trước khi lưu hoặc gửi điểm."
								: "Bản ghi âm chưa tải lên được máy chủ. Hãy bấm “Thử tải lại” hoặc “Huỷ bản ghi này” trước khi gửi điểm."}
					</span>
				</div>
			)}

			{error !== null && (
				<p role="alert" className="text-destructive text-sm">
					{error}
				</p>
			)}
			{draftError != null && (
				<p role="alert" className="text-destructive text-sm">
					{draftError}
				</p>
			)}
			{savedAt !== null && (
				<p className="text-sm text-success" data-testid="grade-saved">
					{savedKind === "draft"
						? `Đã lưu nháp · ${fmtWhen(savedAt)} — chưa gửi học viên`
						: savedKind === "updated"
							? `Đã cập nhật điểm · ${fmtWhen(savedAt)}`
							: `Đã gửi điểm · ${fmtWhen(savedAt)}`}
				</p>
			)}

			<div className="flex flex-col gap-2 sm:flex-row">
				{!isPublished && hasDraftAction && (
					<Button
						type="button"
						variant="outline"
						className="w-full sm:flex-1"
						disabled={!canSaveDraft}
						aria-describedby={
							isAudioActionBlocked ? "audio-feedback-action-guard" : undefined
						}
						data-testid="save-draft"
						onClick={() => {
							if (!canSaveDraft) return;
							const draftInput = {
								scores: partialScores,
								feedback,
							};
							if (autoSave) {
								setManualFlushing(true);
								void autoSaveHook
									.flushNow(draftInput)
									.finally(() => setManualFlushing(false));
								return;
							}
							onSaveDraft?.(draftInput);
						}}
					>
						{savingDraft || isAutoSaving ? "Đang lưu nháp…" : "Lưu nháp"}
					</Button>
				)}
				<Button
					type="submit"
					className={
						!isPublished && hasDraftAction ? "w-full sm:flex-1" : "w-full"
					}
					data-testid="publish-grade"
					disabled={
						!complete || isSaving || !canPublish || isAudioActionBlocked
					}
					aria-describedby={
						isAudioActionBlocked ? "audio-feedback-action-guard" : undefined
					}
					title={!canPublish ? PUBLISH_GRADE_FORBIDDEN_TOOLTIP : undefined}
				>
					{saving || flushingForPublish
						? isPublished
							? "Đang cập nhật…"
							: "Đang gửi điểm…"
						: isPublished
							? "Cập nhật điểm"
							: "Gửi điểm"}
				</Button>
			</div>
			{!isPublished && aiProcessing && (
				<p className="text-muted-foreground text-xs">
					AI đang chấm nháp — chờ vài giây hoặc nhập đủ 4 tiêu chí để gửi điểm.
				</p>
			)}
			{!isPublished && !complete && canPublish && hasDraftAction && (
				<p
					data-testid="publish-incomplete-hint"
					className="text-muted-foreground text-xs"
				>
					Chọn đủ 4 tiêu chí để gửi điểm cho học viên (có thể Lưu nháp khi chấm
					dang dở).
				</p>
			)}
			{!canPublish && (
				<p
					data-testid="publish-forbidden-hint"
					className="text-center text-muted-foreground text-xs"
				>
					{PUBLISH_GRADE_FORBIDDEN_TOOLTIP}
				</p>
			)}
			{isComm && (
				<CommunicationRubricModal
					open={rubricOpen}
					skill={skill}
					onClose={() => setRubricOpen(false)}
				/>
			)}
		</form>
	);
}
