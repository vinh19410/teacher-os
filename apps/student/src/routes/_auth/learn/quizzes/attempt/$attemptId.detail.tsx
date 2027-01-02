import {
	createFileRoute,
	Link,
	redirect,
	useRouterState,
} from "@tanstack/react-router";
import {
	type QuizAttemptDetail,
	type QuizVerdict,
	writingPartLabel,
} from "@teacher-os/api/contracts";
import { hasClassifyQuestion } from "@teacher-os/api/lib/classify";
import { buildQuizPartsFromGroups } from "@teacher-os/api/lib/quiz-parts";
import {
	isShadowingQuiz,
	parseShadowingProgress,
	readShadowingTiming,
	type ShadowingSentenceProgress,
} from "@teacher-os/api/lib/shadowing";
import { countWords } from "@teacher-os/api/lib/word-count";
import { isEmptyRichText } from "@teacher-os/api/rich-text";
import { RichTextBody } from "@teacher-os/ui/components/assignments/rich-text-body";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { buttonVariants } from "@teacher-os/ui/components/button";
import { EssayWithHighlights } from "@teacher-os/ui/components/quiz/essay-with-highlights";
import {
	QuickDictionaryPopover,
	type QuickDictionaryPopoverRequest,
	QuickDictionaryStatusControl,
	resolveQuickDictionaryPolicy,
} from "@teacher-os/ui/components/quiz/quick-dictionary-popover";
import { QuizNavigator } from "@teacher-os/ui/components/quiz/quiz-navigator";
import { QuizPaper } from "@teacher-os/ui/components/quiz/quiz-paper";
import { scrollToQuestion } from "@teacher-os/ui/components/quiz/quiz-question-item";
import {
	isReadingSplitPane,
	QuizReadingSplitLayout,
} from "@teacher-os/ui/components/quiz/quiz-reading-layout";
import { QUIZ_EXPLANATION_LOADING_LABEL } from "@teacher-os/ui/components/quiz/quiz-review-item";
import { ShadowingLessonWorkspace } from "@teacher-os/ui/components/quiz/shadowing-lesson-workspace";
import {
	StudyAnnotationProvider,
	StudyAnnotationToolbar,
} from "@teacher-os/ui/components/quiz/study-annotation-context";
import { ThemeToggle } from "@teacher-os/ui/components/theme-toggle";
import {
	type ActiveEvidenceFocus,
	buildAttemptEvidenceTargets,
	openAndScrollToQuestionReview,
} from "@teacher-os/ui/lib/evidence-highlights";
import { shouldShowReadingIllustration } from "@teacher-os/ui/lib/study-pack-images";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AttemptGradeCard } from "@/components/quiz/attempt-grade-card";
import { AttemptReviewError } from "@/components/quiz/attempt-review-error";
import { QuizRoutePending } from "@/components/quiz/quiz-route-pending";
import { resolveAttemptDetailGroups } from "@/lib/attempt-detail-groups";
import { cn } from "@/lib/cn";
import { isHttpError, studentQueryClient } from "@/lib/query-client";
import {
	type QuizRuntimeExitTarget,
	resolveQuizExitLabel,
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
	attemptDetailQueryOptions,
	type QuizTakeSource,
	quizDetailQueryOptions,
	useAttemptDetail,
	useQuizAudioStream,
	useStudentQuizDetail,
} from "@/lib/repos/quiz";
import { whisperRecognizer } from "@/lib/speech/whisper-recognizer";

/** Nguồn chrome paper cho review: cặp `practice`/`testId` khi là lượt tự
 * luyện (#378), mặc định là lượt giao bài theo `assignmentId`. */
function attemptTakeSource(
	attempt: Pick<QuizAttemptDetail, "assignmentId" | "practice" | "testId">,
): QuizTakeSource {
	return attempt.practice === true && attempt.testId
		? { kind: "practice", testId: attempt.testId }
		: { kind: "assignment", id: attempt.assignmentId };
}

function AttemptDetailRoutePending() {
	const returnTo = useRouterState({
		select: (s) => (s.location.search as Record<string, unknown>)?.returnTo,
	});
	return (
		<QuizRoutePending
			label="Đang tải chi tiết bài làm…"
			exitTarget={resolveQuizExitTarget({
				sourceKind: "assignment",
				returnTo,
			})}
		/>
	);
}

function AttemptDetailExitLink({ target }: { target: QuizRuntimeExitTarget }) {
	const label = resolveQuizExitLabel(target);
	const className = cn(
		buttonVariants({ variant: "ghost" }),
		"min-h-10 shrink-0 px-2.5 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none focus-visible:ring-0 sm:min-h-9 sm:px-3",
	);

	if (target.to === "/practice/$skill") {
		return (
			<Link
				to="/practice/$skill"
				params={target.params}
				data-testid="attempt-detail-exit-link"
				className={className}
			>
				{label}
			</Link>
		);
	}
	if (target.to === "/practice") {
		return (
			<Link
				to="/practice"
				data-testid="attempt-detail-exit-link"
				className={className}
			>
				{label}
			</Link>
		);
	}
	if (target.to === "/classes/$classId") {
		return (
			<Link
				to="/classes/$classId"
				params={target.params}
				search={target.search}
				data-testid="attempt-detail-exit-link"
				className={className}
			>
				{label}
			</Link>
		);
	}
	if (target.to === "returnTo") {
		const { pathname, search } = splitInternalReturnTo(target.href);
		return (
			<Link
				to={pathname as "/"}
				search={search as never}
				data-testid="attempt-detail-exit-link"
				className={className}
			>
				{label}
			</Link>
		);
	}
	return (
		<Link to="/" data-testid="attempt-detail-exit-link" className={className}>
			{label}
		</Link>
	);
}

export const Route = createFileRoute(
	"/_auth/learn/quizzes/attempt/$attemptId/detail",
)({
	validateSearch: (search: Record<string, unknown>): { returnTo?: string } => {
		const safe = sanitizeReturnTo(search.returnTo);
		return safe ? { returnTo: safe } : {};
	},
	pendingMs: 0,
	pendingMinMs: 0,
	pendingComponent: AttemptDetailRoutePending,
	loader: async ({ params: { attemptId }, abortController }) => {
		let attemptDetail: QuizAttemptDetail;
		try {
			attemptDetail = await studentQueryClient.ensureQueryData(
				attemptDetailQueryOptions(attemptId),
			);
		} catch (error) {
			if (abortController.signal.aborted) return;
			// Cùng gate 409 in_progress (RT#6) với summary — redirect, không
			// render partial. Body 409 không mang assignmentId (xem route cha).
			if (isHttpError(error) && error.status === 409) {
				throw redirect({ to: "/" });
			}
			throw error;
		}
		if (abortController.signal.aborted) return;
		// Paper chrome (passage/prompt/optionBank/type) từ prompt hiện tại;
		// questions vẫn lấy từ snapshot của attempt — server chấm theo
		// snapshot (RT#3) và GET quiz đã trả questions snapshot khi có attempt.
		// Lượt tự luyện (#378) lấy chrome từ route practice qua testId.
		await studentQueryClient.ensureQueryData(
			quizDetailQueryOptions(attemptTakeSource(attemptDetail)),
		);
	},
	component: AttemptDetailPage,
	errorComponent: AttemptReviewError,
});

function AttemptDetailPage() {
	const { attemptId } = Route.useParams();
	const { returnTo } = Route.useSearch();
	const attemptQuery = useAttemptDetail(attemptId);
	const attempt = attemptQuery.data;

	// Phòng hờ 409 sau refetch — không render partial (RT#6).
	useEffect(() => {
		if (isHttpError(attemptQuery.error) && attemptQuery.error.status === 409) {
			window.location.assign("/student");
		}
	}, [attemptQuery.error]);

	if (attemptQuery.isPending || !attempt) {
		return <AttemptDetailRoutePending />;
	}
	return (
		<AttemptDetailScreen
			key={attempt.id}
			attempt={attempt}
			returnTo={returnTo}
		/>
	);
}

function ShadowingDetailBody({
	attempt,
	quizData,
	exitTarget,
	returnTo,
	audioSrc,
	audioLoading,
	audioError,
	onAudioError,
	retryAudio,
}: {
	attempt: QuizAttemptDetail;
	quizData: NonNullable<ReturnType<typeof useStudentQuizDetail>["data"]>;
	exitTarget: QuizRuntimeExitTarget;
	returnTo?: string;
	audioSrc: string | null;
	audioLoading: boolean;
	audioError: boolean;
	onAudioError: ReturnType<typeof useQuizAudioStream>["onAudioError"];
	retryAudio: () => void;
}) {
	const initialShadowingProgress = useMemo(() => {
		const map: Record<number, ShadowingSentenceProgress | undefined> = {};
		for (let i = 0; i < attempt.questions.length; i += 1) {
			const parsed = parseShadowingProgress(attempt.questions[i]?.answer);
			if (parsed) map[i] = parsed;
		}
		return map;
	}, [attempt.questions]);
	const [rehearsalProgress, setRehearsalProgress] = useState<
		Record<number, ShadowingSentenceProgress | undefined>
	>(initialShadowingProgress);

	const sentences = attempt.questions.map((q, index) => {
		// Mốc đi cùng video của đề; câu đã đổi chữ thì mốc không còn đúng.
		const live = quizData.questions[index];
		return {
			stem: q.stem,
			translation: q.translation,
			...(live?.stem === q.stem ? readShadowingTiming(live) : null),
		};
	});

	return (
		<div className="flex min-h-svh flex-col bg-muted/30">
			<header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-border border-b bg-background/95 px-2 backdrop-blur sm:gap-3 sm:px-4">
				<div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
					<AttemptDetailExitLink target={exitTarget} />
					<Link
						to="/learn/quizzes/attempt/$attemptId"
						params={{ attemptId: attempt.id }}
						search={returnTo ? { returnTo } : undefined}
						aria-label="Quay lại trang kết quả"
						className={backButtonVariants({ size: "compact" })}
					>
						<BackButtonIcon />
						Kết quả
					</Link>
					<h1 className="truncate font-semibold text-[15px] tracking-tight">
						{attempt.title}
					</h1>
				</div>
				<ThemeToggle />
			</header>
			<main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
				<ShadowingLessonWorkspace
					key={attempt.id}
					mode="review"
					title={attempt.title}
					hideTitle
					level={quizData.level}
					intro={quizData.intro}
					sentences={sentences}
					progressByIndex={rehearsalProgress}
					onCommitProgress={(index, next) =>
						setRehearsalProgress((prev) => ({ ...prev, [index]: next }))
					}
					onResetProgress={() => setRehearsalProgress({})}
					recognizer={whisperRecognizer()}
					dictionary={{
						lookupWord: lookupStudentDictionary,
						resolveAudioUrl: resolveStudentDictionaryAudioUrl,
					}}
					youtubeId={quizData.youtubeId}
					hasAudio={Boolean(attempt.hasAudio || quizData.hasAudio)}
					audioSrc={audioSrc}
					audioLoading={audioLoading}
					audioError={audioError ? "Không tải được audio toàn bài." : null}
					onRetryAudio={retryAudio}
					onAudioError={onAudioError}
					audioCrossOrigin="use-credentials"
					transcript={attempt.transcript}
				/>
			</main>
		</div>
	);
}

export function AttemptDetailScreen({
	attempt,
	returnTo,
}: {
	attempt: QuizAttemptDetail;
	returnTo?: string;
}) {
	const quizQuery = useStudentQuizDetail(attemptTakeSource(attempt));
	const [currentQuestion, setCurrentQuestion] = useState<number | null>(null);
	const [activeEvidence, setActiveEvidence] =
		useState<ActiveEvidenceFocus | null>(null);
	const evidenceSeqRef = useRef(0);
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

	const handleFocusEvidence = useCallback(
		(focus: Omit<ActiveEvidenceFocus, "scrollSeq">) => {
			evidenceSeqRef.current += 1;
			setActiveEvidence({ ...focus, scrollSeq: evidenceSeqRef.current });
		},
		[],
	);

	const handleSelectEvidenceQuestion = useCallback((q: number) => {
		setCurrentQuestion(q);
		openAndScrollToQuestionReview(q, scrollToQuestion);
	}, []);
	const audioSource: QuizTakeSource | null =
		attempt.hasAudio || quizQuery.data?.hasAudio
			? attempt.practice === true
				? attempt.testId
					? { kind: "practice", testId: attempt.testId }
					: null
				: attempt.assignmentId
					? { kind: "assignment", id: attempt.assignmentId }
					: null
			: null;
	const {
		audioSrc,
		audioLoading,
		audioError,
		onAudioError,
		retry: retryAudio,
	} = useQuizAudioStream(audioSource);

	// Attempt detail đã mang type từng câu (server resolve fallback
	// prompt.type); ưu tiên snapshot `attempt.groups` trước quiz chrome hiện tại,
	// và không fallback sang live `groups` khi server đã đóng băng `attempt.optionBank`.
	const resolvedGroups = resolveAttemptDetailGroups(
		attempt,
		quizQuery.data?.groups,
	);
	const parts = useMemo(
		() =>
			buildQuizPartsFromGroups(
				attempt.questions,
				resolvedGroups,
				attempt.type ?? quizQuery.data?.type ?? "",
				quizQuery.data?.intro ?? "",
			),
		[
			attempt.questions,
			resolvedGroups,
			attempt.type,
			quizQuery.data?.type,
			quizQuery.data?.intro,
		],
	);
	const answers = useMemo(
		() =>
			Object.fromEntries(
				attempt.questions.map((question, q) => [q, question.answer ?? ""]),
			),
		[attempt.questions],
	);
	// Đề Writing (#304): bài nộp nằm ở `essay` (không phải answers map) —
	// inject key "0" để nhánh Writing của QuizPaper review hiện đúng bài đã
	// nộp thay vì textarea trống khi học viên mở thẳng URL .../detail.
	const reviewAnswers = useMemo(
		() =>
			attempt.questions.length === 0 && attempt.essay != null
				? { ...answers, 0: attempt.essay }
				: answers,
		[answers, attempt.essay, attempt.questions.length],
	);
	const { passageTargets, transcriptTargets } = useMemo(
		() => buildAttemptEvidenceTargets(attempt.questions),
		[attempt.questions],
	);
	const review = useMemo(
		() =>
			Object.fromEntries(
				attempt.questions.map((question, q) => [
					q,
					{
						verdict: question.verdict,
						key: question.key,
						alts: question.alts,
						answer: question.answer,
						note: attempt.note,
						questionIndex: q,
						questionNumber: q + 1,
						activeEvidence,
						onFocusEvidence: handleFocusEvidence,
						// #358: giải thích riêng của câu (chỉ có sau nộp) — giáo viên soạn
						// hoặc GPT-6 Luna sinh.
						...(question.explanation
							? { explanation: question.explanation }
							: attempt.explanationStatus === "generating"
								? { explanationGenerating: true }
								: {}),
						...(question.explanationRefs && question.explanationRefs.length > 0
							? { explanationRefs: question.explanationRefs }
							: {}),
					},
				]),
			),
		[attempt, activeEvidence, handleFocusEvidence],
	);
	const verdicts = useMemo<Record<number, QuizVerdict>>(
		() =>
			Object.fromEntries(
				attempt.questions.map((question, q) => [q, question.verdict]),
			),
		[attempt.questions],
	);

	const studyAnnotations = useStudyAnnotationsStorage(
		quizQuery.data ? attempt.id : null,
	);

	// Snapshot-first: ưu tiên type trong câu hỏi + attempt.type trước chrome hiện tại.
	const isShadowing = isShadowingQuiz(
		attempt.questions,
		attempt.type ?? quizQuery.data?.type,
	);

	if (quizQuery.isPending || !quizQuery.data) {
		return <AttemptDetailRoutePending />;
	}

	const paperDetail = {
		...quizQuery.data,
		type: attempt.type ?? quizQuery.data.type,
		optionBank: attempt.optionBank ?? quizQuery.data.optionBank ?? [],
		groups: resolvedGroups,
	};
	const hasClassify = hasClassifyQuestion(attempt.questions, paperDetail.type);

	const exitTarget = resolveQuizExitTarget({
		sourceKind: attempt.practice ? "practice" : "assignment",
		skill: attempt.skill,
		classId: quizQuery.data.classId,
		returnTo,
	});

	if (isShadowing) {
		return (
			<ShadowingDetailBody
				key={attempt.id}
				attempt={attempt}
				quizData={quizQuery.data}
				exitTarget={exitTarget}
				returnTo={returnTo}
				audioSrc={audioSrc}
				audioLoading={audioLoading}
				audioError={audioError}
				onAudioError={onAudioError}
				retryAudio={retryAudio}
			/>
		);
	}

	const navigator = (
		<QuizNavigator
			parts={parts}
			answers={reviewAnswers}
			current={currentQuestion}
			onSelect={(q) => {
				setCurrentQuestion(q);
				scrollToQuestion(q);
			}}
			mode="review"
			verdicts={verdicts}
		/>
	);
	// Cùng layout split-pane như take screen — học viên soi bài thấy đúng
	// cấu trúc đã làm (reading + passage).
	const splitPane = isReadingSplitPane(
		quizQuery.data.skill,
		quizQuery.data.passage,
	);

	const hybridWriting = attempt.writing ?? quizQuery.data.writing ?? null;
	const showHybridWritingReview =
		hybridWriting !== null ||
		(attempt.questions.length > 0 && attempt.essay != null);
	const hybridEssay = attempt.essay ?? "";
	const hybridGrade = attempt.grade ?? null;
	const hybridReviewSection = showHybridWritingReview ? (
		<section
			aria-labelledby="detail-hybrid-writing-heading"
			className="mt-8 flex flex-col gap-3 border-border border-t pt-6"
			data-testid="detail-hybrid-writing-section"
		>
			<h2 id="detail-hybrid-writing-heading" className="font-semibold">
				Phần 2 · Writing
				{hybridWriting ? ` (${writingPartLabel(hybridWriting.part)})` : ""}
			</h2>
			{hybridWriting && !isEmptyRichText(hybridWriting.prompt) && (
				<RichTextBody
					text={hybridWriting.prompt}
					className="text-sm leading-[1.55]"
				/>
			)}
			<p className="font-mono text-muted-foreground text-sm">
				{countWords(hybridEssay)} từ
			</p>
			<div className="whitespace-pre-wrap border-border border-l-2 pl-5 text-lg leading-[1.9]">
				{hybridEssay.trim() === "" ? (
					<span className="text-muted-foreground">Bạn đã nộp bài trống.</span>
				) : (
					<EssayWithHighlights
						essay={hybridEssay}
						annotations={attempt.annotations ?? []}
						inlineNotes
					/>
				)}
			</div>
			{hybridGrade ? (
				<AttemptGradeCard
					grade={hybridGrade}
					skill="writing"
					part={attempt.part ?? hybridWriting?.part ?? ""}
					attemptId={attempt.id}
				/>
			) : (
				<p className="text-muted-foreground text-sm">
					Giáo viên sẽ chấm bài viết của bạn.
				</p>
			)}
		</section>
	) : null;
	const explanationBanner =
		attempt.explanationStatus === "generating" ? (
			<div
				data-testid="quiz-explanation-generating"
				role="status"
				aria-live="polite"
				className="mb-4 flex items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2.5 text-muted-foreground text-sm"
			>
				<Loader2
					aria-hidden="true"
					className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
				/>
				<span>{QUIZ_EXPLANATION_LOADING_LABEL}</span>
			</div>
		) : null;
	const enableStudyAnnotations =
		quizQuery.data.skill === "reading" || quizQuery.data.skill === "listening";
	const dictionaryPolicy = resolveQuickDictionaryPolicy({ mode: "review" });
	const detailBody = splitPane ? (
		<QuizReadingSplitLayout
			passage={quizQuery.data.passage}
			illustrationUrl={
				shouldShowReadingIllustration({
					skill: quizQuery.data.skill,
					type: quizQuery.data.type,
					questions: quizQuery.data.questions,
					imageUrl: quizQuery.data.imageUrl,
				})
					? quizQuery.data.imageUrl
					: undefined
			}
			illustrationAlt={
				quizQuery.data.title
					? `Hình minh hoạ ${quizQuery.data.title}`
					: "Hình minh hoạ bài đọc"
			}
			navigator={navigator}
			evidenceHighlights={passageTargets}
			activeEvidence={activeEvidence}
			onSelectEvidenceQuestion={handleSelectEvidenceQuestion}
		>
			<div className="mx-auto w-full max-w-[720px]">
				{explanationBanner}
				<QuizPaper
					detail={paperDetail}
					parts={parts}
					answers={reviewAnswers}
					onAnswer={() => undefined}
					currentQuestion={currentQuestion}
					mode="review"
					review={review}
					shuffleSeed={attempt.id}
					perspective="student"
					hidePassage
					audioSrc={audioSrc}
					audioLoading={audioLoading}
					audioError={audioError}
					audioCrossOrigin="use-credentials"
					onAudioError={onAudioError}
					onAudioRetry={retryAudio}
					transcript={attempt.transcript}
					activeEvidence={activeEvidence}
					onFocusEvidence={handleFocusEvidence}
					onSelectEvidenceQuestion={handleSelectEvidenceQuestion}
					passageEvidenceTargets={passageTargets}
					transcriptEvidenceTargets={transcriptTargets}
				/>
				{hybridReviewSection}
			</div>
		</QuizReadingSplitLayout>
	) : (
		<>
			<main
				className={`mx-auto w-full flex-1 px-4 py-6 ${hasClassify ? "max-w-[960px]" : "max-w-[720px]"}`}
			>
				{explanationBanner}
				<QuizPaper
					detail={paperDetail}
					parts={parts}
					answers={reviewAnswers}
					onAnswer={() => undefined}
					currentQuestion={currentQuestion}
					mode="review"
					review={review}
					shuffleSeed={attempt.id}
					perspective="student"
					audioSrc={audioSrc}
					audioLoading={audioLoading}
					audioError={audioError}
					audioCrossOrigin="use-credentials"
					onAudioError={onAudioError}
					onAudioRetry={retryAudio}
					transcript={attempt.transcript}
					activeEvidence={activeEvidence}
					onFocusEvidence={handleFocusEvidence}
					onSelectEvidenceQuestion={handleSelectEvidenceQuestion}
					passageEvidenceTargets={passageTargets}
					transcriptEvidenceTargets={transcriptTargets}
				/>
				{hybridReviewSection}
			</main>
			{navigator}
		</>
	);
	return (
		<div className="flex min-h-svh flex-col bg-muted/30">
			<header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-border border-b bg-background/95 px-2 backdrop-blur sm:gap-3 sm:px-4">
				<div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
					<AttemptDetailExitLink target={exitTarget} />
					<Link
						to="/learn/quizzes/attempt/$attemptId"
						params={{ attemptId: attempt.id }}
						search={returnTo ? { returnTo } : undefined}
						aria-label="Quay lại trang kết quả"
						className={backButtonVariants({ size: "compact" })}
					>
						<BackButtonIcon />
						Kết quả
					</Link>
					<h1 className="truncate font-semibold text-[15px] tracking-tight">
						{attempt.title}
					</h1>
				</div>
			</header>
			{enableStudyAnnotations ? (
				<StudyAnnotationProvider
					mode="readonly"
					getSurfaceItems={studyAnnotations.getSurfaceItems}
					totalCount={studyAnnotations.totalCount}
					dictionaryPolicy={dictionaryPolicy}
					onLookupWord={handleLookupDictionaryWord}
				>
					<StudyAnnotationToolbar
						rightSlot={
							<QuickDictionaryStatusControl
								policy={dictionaryPolicy}
								onLookupWord={handleLookupDictionaryWord}
							/>
						}
					/>
					{detailBody}
					<QuickDictionaryPopover
						request={dictionaryRequest}
						onClose={handleCloseDictionary}
						lookupWord={lookupStudentDictionary}
						resolveAudioUrl={resolveStudentDictionaryAudioUrl}
					/>
				</StudyAnnotationProvider>
			) : (
				detailBody
			)}
		</div>
	);
}
