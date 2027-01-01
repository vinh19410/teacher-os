import type { QuizAttemptItem, QuizVerdict } from "@teacher-os/api/contracts";
import {
	formatClassifyAnswerDisplay,
	isClassifyQuiz,
	isClassifyType,
} from "@teacher-os/api/lib/classify";
import {
	ALT_SEPARATOR,
	type QuizGrade,
	resolveSummaryAnswerKeys,
} from "@teacher-os/api/lib/grade-quiz";
import { estimateObjectiveIeltsBand } from "@teacher-os/api/lib/ielts-band";
import type { QuizPart } from "@teacher-os/api/lib/quiz-parts";
import { quizStemText } from "@teacher-os/api/lib/quiz-stem";
import { isShadowingQuiz } from "@teacher-os/api/lib/shadowing";
import { htmlToPlainText } from "@teacher-os/api/rich-text";
import { AttemptCompactList } from "@teacher-os/ui/components/quiz/attempt-compact-list";
import { AttemptScoreCard } from "@teacher-os/ui/components/quiz/attempt-score-card";
import { QuizNavigator } from "@teacher-os/ui/components/quiz/quiz-navigator";
import { QuizPaper } from "@teacher-os/ui/components/quiz/quiz-paper";
import { scrollToQuestion } from "@teacher-os/ui/components/quiz/quiz-question-item";
import type { QuizReviewInfo } from "@teacher-os/ui/components/quiz/quiz-review-item";
import type { QuizTakeAudio } from "@teacher-os/ui/components/quiz/quiz-take-layout";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { StudentPreview } from "@/lib/student-preview";

/**
 * Kết quả sau khi nộp thử trong bản xem trước: điểm, bảng đáp án và đề ở chế độ
 * soi bài. Chấm ngay trên trình duyệt bằng `gradeQuiz` với câu hỏi còn đáp án.
 */
export function PreviewAttemptReview({
	preview,
	parts,
	answers,
	essay,
	grade,
	audio,
	shuffleSeed,
	onReset,
}: {
	preview: StudentPreview;
	parts: QuizPart[];
	answers: Record<number, string>;
	essay: string;
	grade: QuizGrade;
	audio: QuizTakeAudio;
	shuffleSeed: string;
	onReset: () => void;
}) {
	const { detail, fullQuestions } = preview;
	const [currentQuestion, setCurrentQuestion] = useState<number | null>(null);
	const selectQuestion = (q: number) => {
		setCurrentQuestion(q);
		scrollToQuestion(q);
	};

	// Review — mirror composition của detail route student: score card +
	// compact list + paper mode review (inputs disabled qua fieldset) +
	// navigator theo verdict. Note đề dùng chung cho mọi câu (prompt-level).
	const perQuestion = fullQuestions.map((question, q) => ({
		verdict: grade.verdicts[q] ?? "skipped",
		key: question.answer,
		alts: question.alts,
		answer: answers[q]?.trim() ? (answers[q] as string) : null,
		...(question.explanation ? { explanation: question.explanation } : {}),
	}));
	const review = Object.fromEntries(
		perQuestion.map((info, q): [number, QuizReviewInfo] => [
			q,
			{ ...info, note: preview.note },
		]),
	);
	const verdicts = Object.fromEntries(
		grade.verdicts.map((verdict, q): [number, QuizVerdict] => [q, verdict]),
	);
	const summaryKeys = resolveSummaryAnswerKeys(fullQuestions, {
		promptType: detail.type,
	});
	const resolveOptionBankForQuestion = (qIndex: number): readonly string[] => {
		const group = detail.groups?.find(
			(g) => qIndex >= g.startIndex && qIndex < g.startIndex + g.count,
		);
		if (group && group.optionBank.length > 0) {
			return group.optionBank;
		}
		return detail.optionBank;
	};
	const items: QuizAttemptItem[] = perQuestion.map(
		({ verdict, key, answer }, q) => {
			const question = fullQuestions[q];
			const ownerGroup = detail.groups?.find(
				(g) => q >= g.startIndex && q < g.startIndex + g.count,
			);
			const effectiveType =
				question?.type?.trim() || ownerGroup?.type || detail.type;
			if (question && isClassifyType(effectiveType)) {
				const bank = resolveOptionBankForQuestion(q);
				const combinedKey = [
					question.answer.trim(),
					...question.alts.split(ALT_SEPARATOR).map((part) => part.trim()),
				]
					.filter((part) => part.length > 0)
					.join(ALT_SEPARATOR);
				const displayKey =
					formatClassifyAnswerDisplay(combinedKey, bank) ?? combinedKey;
				const displayAnswer = formatClassifyAnswerDisplay(answer, bank);
				const cleanStem = htmlToPlainText(question.stem).trim();
				return {
					verdict,
					key: displayKey,
					answer: displayAnswer,
					...(cleanStem ? { stem: cleanStem } : {}),
				};
			}
			const stem = quizStemText(question?.stem ?? "");
			return {
				verdict,
				key: summaryKeys[q] ?? key,
				answer,
				...(stem ? { stem } : {}),
			};
		},
	);
	const isClassify = isClassifyQuiz(fullQuestions, detail.type);
	const ieltsBand = detail.writing
		? null
		: estimateObjectiveIeltsBand({
				skill: detail.skill,
				correctCount: grade.correctCount,
				totalCount: grade.totalCount,
				isShadowing: isShadowingQuiz(fullQuestions, detail.type),
				isClassify,
			});
	return (
		<div className="flex flex-col gap-5">
			<AttemptScoreCard
				correctCount={grade.correctCount}
				wrongCount={grade.wrongCount}
				skippedCount={grade.skippedCount}
				totalCount={grade.totalCount}
				ieltsBand={ieltsBand}
				action={
					<Button variant="secondary" className="mt-5" onClick={onReset}>
						Làm lại
					</Button>
				}
			/>
			<AttemptCompactList
				items={items}
				stemLayout={isClassify ? "inline" : "stacked"}
			/>
			<QuizPaper
				detail={detail}
				parts={parts}
				answers={answers}
				onAnswer={() => undefined}
				currentQuestion={currentQuestion}
				mode="review"
				review={review}
				writingSection={detail.writing ?? null}
				essay={essay}
				audioSrc={audio.src}
				audioLoading={audio.loading}
				audioError={audio.error}
				onAudioError={audio.onError}
				onAudioRetry={audio.onRetry}
				transcript={preview.transcript || undefined}
				shuffleSeed={shuffleSeed}
			/>
			<QuizNavigator
				parts={parts}
				answers={answers}
				current={currentQuestion}
				onSelect={selectQuestion}
				mode="review"
				verdicts={verdicts}
			/>
		</div>
	);
}
