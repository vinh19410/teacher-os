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
import { buildQuizPartsFromGroups } from "@teacher-os/api/lib/quiz-parts";
import { quizStemText } from "@teacher-os/api/lib/quiz-stem";
import { isShadowingQuiz } from "@teacher-os/api/lib/shadowing";
import { htmlToPlainText } from "@teacher-os/api/rich-text";
import { AttemptCompactList } from "@teacher-os/ui/components/quiz/attempt-compact-list";
import { AttemptScoreCard } from "@teacher-os/ui/components/quiz/attempt-score-card";
import { QuizNavigator } from "@teacher-os/ui/components/quiz/quiz-navigator";
import { QuizPaper } from "@teacher-os/ui/components/quiz/quiz-paper";
import { scrollToQuestion } from "@teacher-os/ui/components/quiz/quiz-question-item";
import type { QuizReviewInfo } from "@teacher-os/ui/components/quiz/quiz-review-item";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { QuizSimulation } from "@/lib/assignment-quiz-sim";

/**
 * Tab "Làm thử & Soi bài" của trang preview giáo viên (#285) — thuần
 * presentational: state (answers/grade) sống ở route qua `useQuizSimulation`
 * nên component này unmount khi đổi tab vẫn không mất bài làm. Take render
 * từ `sim.takeQuestions` (đã strip key); review chỉ xuất hiện sau "nộp" và
 * chấm client-side bằng `gradeQuiz` với `sim.fullQuestions` (full key) —
 * giáo viên là chủ sở hữu đề nên review lộ key là hành vi đúng.
 */
export function PreviewQuizSimulation({
	sim,
	answers,
	grade,
	onAnswer,
	essay = "",
	onEssayChange,
	onSubmit,
	onReset,
	resetCount,
	audioSrc,
	audioLoading = false,
	audioError = null,
	transcript,
}: {
	sim: QuizSimulation;
	answers: Record<number, string>;
	grade: QuizGrade | null;
	onAnswer: (q: number, value: string) => void;
	essay?: string;
	onEssayChange?: (value: string) => void;
	onSubmit: () => void;
	onReset: () => void;
	resetCount?: number;
	audioSrc?: string | null;
	audioLoading?: boolean;
	audioError?: string | boolean | null;
	transcript?: string;
}) {
	const [localResetCount, setLocalResetCount] = useState(0);
	const [lastSimKey, setLastSimKey] = useState(sim.simKey);
	if (lastSimKey !== sim.simKey) {
		setLastSimKey(sim.simKey);
		setLocalResetCount(0);
	}
	const effectiveShuffleSeed = `${sim.simKey}-${resetCount ?? localResetCount}`;
	const handleReset = () => {
		setLocalResetCount((count) => count + 1);
		onReset();
	};
	// sim được dựng lại mỗi render ở route nên memo theo identity không bao giờ
	// hit — buildQuizPartsFromGroups là map thuần rẻ, gọi trực tiếp cho đúng. Type
	// prompt từ paper chrome của sim làm fallback cho câu chưa khai type riêng;
	// intro truyền vào để instruction theo cụm Questions X–Y hiển thị như take (#301).
	const parts = buildQuizPartsFromGroups(
		sim.takeQuestions,
		sim.detail.groups,
		sim.detail.type,
		sim.detail.intro,
	);
	const [currentQuestion, setCurrentQuestion] = useState<number | null>(null);
	const selectQuestion = (q: number) => {
		setCurrentQuestion(q);
		scrollToQuestion(q);
	};

	if (grade) {
		// Review — mirror composition của detail route student: score card +
		// compact list + paper mode review (inputs disabled qua fieldset) +
		// navigator theo verdict. Note đề dùng chung cho mọi câu (prompt-level).
		const perQuestion = sim.fullQuestions.map((question, q) => ({
			verdict: grade.verdicts[q] ?? "skipped",
			key: question.answer,
			alts: question.alts,
			answer: answers[q]?.trim() ? (answers[q] as string) : null,
			...(question.explanation ? { explanation: question.explanation } : {}),
		}));
		const review = Object.fromEntries(
			perQuestion.map((info, q): [number, QuizReviewInfo] => [
				q,
				{ ...info, note: sim.note },
			]),
		);
		const verdicts = Object.fromEntries(
			grade.verdicts.map((verdict, q): [number, QuizVerdict] => [q, verdict]),
		);
		const summaryKeys = resolveSummaryAnswerKeys(sim.fullQuestions, {
			promptType: sim.detail.type,
		});
		const resolveOptionBankForQuestion = (
			qIndex: number,
		): readonly string[] => {
			const group = sim.detail.groups?.find(
				(g) => qIndex >= g.startIndex && qIndex < g.startIndex + g.count,
			);
			if (group && group.optionBank.length > 0) {
				return group.optionBank;
			}
			return sim.detail.optionBank;
		};
		const items: QuizAttemptItem[] = perQuestion.map(
			({ verdict, key, answer }, q) => {
				const question = sim.fullQuestions[q];
				const ownerGroup = sim.detail.groups?.find(
					(g) => q >= g.startIndex && q < g.startIndex + g.count,
				);
				const effectiveType =
					question?.type?.trim() || ownerGroup?.type || sim.detail.type;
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
		const isClassify = isClassifyQuiz(sim.fullQuestions, sim.detail.type);
		const ieltsBand = sim.writing
			? null
			: estimateObjectiveIeltsBand({
					skill: sim.detail.skill,
					correctCount: grade.correctCount,
					totalCount: grade.totalCount,
					isShadowing: isShadowingQuiz(sim.fullQuestions, sim.detail.type),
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
						<Button variant="secondary" className="mt-5" onClick={handleReset}>
							Làm lại
						</Button>
					}
				/>
				<AttemptCompactList
					items={items}
					stemLayout={isClassify ? "inline" : "stacked"}
				/>
				<QuizPaper
					detail={sim.detail}
					parts={parts}
					answers={answers}
					onAnswer={() => undefined}
					currentQuestion={currentQuestion}
					mode="review"
					review={review}
					writingSection={sim.writing ?? null}
					essay={essay}
					audioSrc={audioSrc}
					audioLoading={audioLoading}
					audioError={Boolean(audioError)}
					transcript={transcript}
					shuffleSeed={effectiveShuffleSeed}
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

	// Take — như học viên: paper interactive + navigator + nộp bài.
	const allQuestions = parts.flatMap((part) => part.questions);
	const answeredCount = allQuestions.filter(({ q }) =>
		(answers[q] ?? "").trim(),
	).length;
	return (
		<div className="flex flex-col gap-5">
			<QuizPaper
				detail={sim.detail}
				parts={parts}
				answers={answers}
				onAnswer={onAnswer}
				currentQuestion={currentQuestion}
				writingSection={sim.writing ?? null}
				essay={essay}
				onEssayChange={onEssayChange}
				audioSrc={audioSrc}
				audioLoading={audioLoading}
				audioError={Boolean(audioError)}
				shuffleSeed={effectiveShuffleSeed}
			/>
			<div className="flex items-center justify-between gap-3">
				<span className="text-muted-foreground text-xs">
					Bản mô phỏng — bài làm không được lưu.
				</span>
				<Button onClick={onSubmit}>
					Nộp bài ({answeredCount}/{allQuestions.length} câu)
				</Button>
			</div>
			<QuizNavigator
				parts={parts}
				answers={answers}
				current={currentQuestion}
				onSelect={selectQuestion}
			/>
		</div>
	);
}
