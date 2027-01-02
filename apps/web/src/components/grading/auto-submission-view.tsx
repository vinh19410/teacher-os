import type {
	QuizVerdict,
	TeacherAutoSubmission,
} from "@teacher-os/api/contracts";
import { isClassifyQuiz } from "@teacher-os/api/lib/classify";
import { estimateObjectiveIeltsBand } from "@teacher-os/api/lib/ielts-band";
import { buildQuizPartsFromGroups } from "@teacher-os/api/lib/quiz-parts";
import {
	isShadowingQuiz,
	parseShadowingProgress,
	type ShadowingSentenceProgress,
	summarizeShadowingProgress,
	tokenizeShadowingSentence,
} from "@teacher-os/api/lib/shadowing";
import { readShadowingVerdicts } from "@teacher-os/api/lib/shadowing-phonetic";
import { AttemptCompactList } from "@teacher-os/ui/components/quiz/attempt-compact-list";
import { AttemptScoreCard } from "@teacher-os/ui/components/quiz/attempt-score-card";
import { QuizNavigator } from "@teacher-os/ui/components/quiz/quiz-navigator";
import { QuizPaper } from "@teacher-os/ui/components/quiz/quiz-paper";
import { scrollToQuestion } from "@teacher-os/ui/components/quiz/quiz-question-item";
import {
	QUIZ_EXPLANATION_LOADING_LABEL,
	type QuizReviewInfo,
} from "@teacher-os/ui/components/quiz/quiz-review-item";
import { ShadowingSummaryPanel } from "@teacher-os/ui/components/quiz/shadowing-summary-panel";
import {
	SHADOWING_VERDICT_CLASS,
	ShadowingVerdictHint,
	ShadowingVerdictNotes,
} from "@teacher-os/ui/components/quiz/shadowing-verdicts";
import { TranscriptBody } from "@teacher-os/ui/components/quiz/transcript-body";
import { useEnglishIpa } from "@teacher-os/ui/hooks/use-english-ipa";
import {
	type ActiveEvidenceFocus,
	buildAttemptEvidenceTargets,
	openAndScrollToQuestionReview,
} from "@teacher-os/ui/lib/evidence-highlights";
import { cn } from "@teacher-os/ui/lib/utils";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { gradingAudioUrl } from "@/lib/repos/grading";

const TEACHER_ANSWER_LABEL = "Học viên trả lời";

/**
 * Hiển thị bài làm tự chấm (Reading / Listening / Grammar / Vocabulary) ở chế
 * độ chỉ đọc trên /grading/$attemptId (#978): paper + đáp án học viên + đáp
 * án đúng + giải thích, thẻ tổng điểm, bảng đáp án compact và audio/transcript
 * (Listening).
 */
export function AutoSubmissionView({
	submission,
}: {
	submission: TeacherAutoSubmission;
}) {
	const [currentQuestion, setCurrentQuestion] = useState<number | null>(null);
	const [audioError, setAudioError] = useState(false);
	const [audioRetry, setAudioRetry] = useState(0);
	const [activeEvidence, setActiveEvidence] =
		useState<ActiveEvidenceFocus | null>(null);
	const evidenceSeqRef = useRef(0);

	// biome-ignore lint/correctness/useExhaustiveDependencies: reset local state when viewing a different attempt
	useEffect(() => {
		setCurrentQuestion(null);
		setAudioError(false);
		setAudioRetry(0);
		setActiveEvidence(null);
	}, [submission.attemptId]);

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

	const hasAudio = submission.detail.hasAudio === true;
	const baseAudioSrc = hasAudio ? gradingAudioUrl(submission.attemptId) : null;
	const audioSrc = baseAudioSrc
		? audioRetry > 0
			? `${baseAudioSrc}?retry=${audioRetry}`
			: baseAudioSrc
		: null;

	const parts = useMemo(
		() =>
			buildQuizPartsFromGroups(
				submission.questions,
				submission.groups,
				submission.detail.type,
				submission.detail.intro,
			),
		[
			submission.questions,
			submission.groups,
			submission.detail.type,
			submission.detail.intro,
		],
	);

	const answers = useMemo(
		() =>
			Object.fromEntries(
				submission.questions.map((question, index) => [
					index,
					question.answer ?? "",
				]),
			),
		[submission.questions],
	);

	const { passageTargets, transcriptTargets } = useMemo(
		() => buildAttemptEvidenceTargets(submission.questions),
		[submission.questions],
	);
	const explanationGenerating = submission.explanationStatus === "generating";
	const review = useMemo<Record<number, QuizReviewInfo>>(
		() =>
			Object.fromEntries(
				submission.questions.map((question, index) => [
					index,
					{
						verdict: question.verdict,
						key: question.key,
						alts: question.alts,
						answer: question.answer,
						note: submission.detail.note,
						answerLabel: TEACHER_ANSWER_LABEL,
						selectedMarkLabel: "Học viên chọn",
						questionIndex: index,
						questionNumber: index + 1,
						activeEvidence,
						onFocusEvidence: handleFocusEvidence,
						...(question.explanation
							? { explanation: question.explanation }
							: explanationGenerating
								? { explanationGenerating: true }
								: {}),
						...(question.explanationRefs && question.explanationRefs.length > 0
							? { explanationRefs: question.explanationRefs }
							: {}),
					},
				]),
			),
		[
			explanationGenerating,
			submission.questions,
			submission.detail.note,
			activeEvidence,
			handleFocusEvidence,
		],
	);

	const verdicts = useMemo<Record<number, QuizVerdict>>(
		() =>
			Object.fromEntries(
				submission.questions.map((question, index) => [
					index,
					question.verdict,
				]),
			),
		[submission.questions],
	);

	// Snapshot-first detection: historical mcq1 snapshot stays in QuizPaper even if prompt changed.
	const isShadowing = isShadowingQuiz(
		submission.questions,
		submission.detail.type,
	);
	const shadowingProgressByIndex = useMemo(() => {
		const map: Record<number, ShadowingSentenceProgress | undefined> = {};
		if (!isShadowing) return map;
		for (let i = 0; i < submission.questions.length; i += 1) {
			const parsed = parseShadowingProgress(submission.questions[i]?.answer);
			if (parsed) map[i] = parsed;
		}
		return map;
	}, [isShadowing, submission.questions]);

	// Phiên âm chỉ để giải thích các từ gần đúng; màu từng từ đã lưu sẵn trong bài.
	const { lookup: shadowingIpa } = useEnglishIpa(
		Object.values(shadowingProgressByIndex).some((progress) =>
			progress?.last?.verdicts?.includes("s"),
		),
	);

	const shadowingSummary = useMemo(
		() =>
			summarizeShadowingProgress(
				submission.questions.length,
				shadowingProgressByIndex,
			),
		[shadowingProgressByIndex, submission.questions.length],
	);

	if (isShadowing) {
		return (
			<div
				data-testid="auto-submission-view"
				className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start"
			>
				<div className="order-2 flex min-w-0 flex-col gap-4 lg:order-1">
					{(hasAudio || submission.transcript?.trim()) && (
						<Card className="space-y-3 p-4 sm:p-5">
							{hasAudio && audioSrc ? (
								<audio
									controls
									src={audioSrc}
									crossOrigin="use-credentials"
									data-testid="quiz-audio-player"
									onError={() => setAudioError(true)}
									className="w-full"
								>
									<track kind="captions" />
								</audio>
							) : null}
							{audioError && (
								<p className="text-destructive text-xs">
									Không tải được file nghe toàn bài.
								</p>
							)}
							{submission.transcript?.trim() ? (
								<TranscriptBody
									text={submission.transcript}
									className="text-sm"
								/>
							) : null}
						</Card>
					)}

					<Card className="min-w-0 overflow-hidden p-4 sm:p-6">
						<h2 className="mb-4 font-semibold text-base text-foreground">
							Chi tiết luyện tập shadowing ({submission.questions.length} câu)
						</h2>
						<ol
							data-testid="shadowing-submission-list"
							className="divide-y divide-border"
						>
							{submission.questions.map((question, idx) => {
								const prog = shadowingProgressByIndex[idx];
								const tokens = tokenizeShadowingSentence(question.stem);
								const view = readShadowingVerdicts(
									question.stem,
									prog,
									shadowingIpa,
								);
								const badgeText =
									prog?.last?.score !== undefined
										? `${prog.last.score}%`
										: prog?.status === "pass"
											? "Đạt (tự đánh giá)"
											: prog?.status === "retry"
												? "Cần luyện thêm"
												: "Chưa luyện";

								return (
									<li
										key={`${idx}-${question.stem.slice(0, 20)}`}
										className="space-y-2 py-3.5 first:pt-0 last:pb-0"
									>
										<div className="flex flex-wrap items-start justify-between gap-2">
											<span className="font-mono font-semibold text-muted-foreground text-xs tabular-nums">
												Câu {String(idx + 1).padStart(2, "0")}
											</span>
											<span
												className={cn(
													"rounded-full px-2.5 py-0.5 font-mono text-xs",
													prog?.status === "pass"
														? "bg-verdict-correct-soft text-verdict-correct"
														: prog?.status === "retry"
															? "bg-warn-soft text-foreground"
															: "bg-muted text-muted-foreground",
												)}
											>
												{badgeText}
											</span>
										</div>

										<p lang="en" className="text-sm leading-relaxed">
											{tokens.map((tok, tokIdx) => {
												const verdict = view?.byIndex.get(tok.index);
												return (
													<span key={`${idx}-${tok.index}-${tok.raw}`}>
														{tokIdx > 0 ? " " : ""}
														<span
															className={cn(
																"inline-block rounded px-0.5",
																tok.isPunctuationOnly &&
																	"text-muted-foreground",
																verdict && SHADOWING_VERDICT_CLASS[verdict],
															)}
														>
															{tok.raw}
														</span>
														<ShadowingVerdictHint verdict={verdict} />
													</span>
												);
											})}
										</p>

										{question.translation?.trim() ? (
											<p className="text-muted-foreground text-xs">
												{question.translation}
											</p>
										) : null}

										{prog ? (
											<p className="text-muted-foreground text-xs">
												{prog.last?.text ? (
													<>
														<span className="font-medium text-foreground">
															{prog.last.mode === "typed"
																? "Học viên gõ:"
																: "Nhận diện:"}
														</span>{" "}
														<span lang="en">"{prog.last.text}"</span>
														{" · "}
													</>
												) : null}
												{prog.attempts} lượt
												{prog.best !== null ? ` · Tốt nhất: ${prog.best}%` : ""}
											</p>
										) : null}
										{view ? (
											<ShadowingVerdictNotes tokens={tokens} view={view} />
										) : null}
									</li>
								);
							})}
						</ol>
					</Card>
				</div>
				<aside className="order-1 flex min-w-0 flex-col gap-4 lg:sticky lg:top-6 lg:order-2">
					<ShadowingSummaryPanel
						summary={shadowingSummary}
						progressByIndex={shadowingProgressByIndex}
						sentences={submission.questions}
						perspective="teacher"
					/>
				</aside>
			</div>
		);
	}

	const isClassify = isClassifyQuiz(
		submission.questions,
		submission.detail.type,
	);
	const ieltsBand = estimateObjectiveIeltsBand({
		skill: submission.detail.skill,
		correctCount: submission.correctCount,
		totalCount: submission.totalCount,
		isShadowing,
		isClassify,
		classType: submission.classType,
	});

	return (
		<div
			data-testid="auto-submission-view"
			className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start"
		>
			<div className="order-2 flex min-w-0 flex-col gap-4 lg:order-1">
				{explanationGenerating && (
					<div
						data-testid="quiz-explanation-generating"
						role="status"
						aria-live="polite"
						className="flex items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2.5 text-muted-foreground text-sm"
					>
						<Loader2
							aria-hidden="true"
							className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
						/>
						<span>{QUIZ_EXPLANATION_LOADING_LABEL}</span>
					</div>
				)}
				<Card className="min-w-0 overflow-hidden p-4 sm:p-6">
					<QuizPaper
						key={submission.attemptId}
						detail={submission.detail}
						parts={parts}
						answers={answers}
						onAnswer={() => undefined}
						currentQuestion={currentQuestion}
						mode="review"
						review={review}
						audioSrc={audioSrc}
						audioCrossOrigin="use-credentials"
						audioError={audioError}
						onAudioError={() => setAudioError(true)}
						onAudioRetry={() => {
							setAudioError(false);
							setAudioRetry((count) => count + 1);
						}}
						transcript={submission.transcript}
						activeEvidence={activeEvidence}
						onFocusEvidence={handleFocusEvidence}
						onSelectEvidenceQuestion={handleSelectEvidenceQuestion}
						passageEvidenceTargets={passageTargets}
						transcriptEvidenceTargets={transcriptTargets}
						shuffleSeed={submission.attemptId}
						perspective="teacher"
					/>
				</Card>
				<div className="overflow-hidden rounded-xl border bg-card [&>footer]:static [&>footer]:border-t-0">
					<QuizNavigator
						parts={parts}
						answers={answers}
						current={currentQuestion}
						onSelect={(q) => {
							setCurrentQuestion(q);
							scrollToQuestion(q);
						}}
						mode="review"
						verdicts={verdicts}
					/>
				</div>
			</div>
			<aside className="order-1 flex min-w-0 flex-col gap-4 lg:sticky lg:top-6 lg:order-2">
				<AttemptScoreCard
					correctCount={submission.correctCount}
					wrongCount={submission.wrongCount}
					skippedCount={submission.skippedCount}
					totalCount={submission.totalCount}
					ieltsBand={ieltsBand}
				/>
				<AttemptCompactList items={submission.items} />
			</aside>
		</div>
	);
}
