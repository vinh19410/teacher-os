import {
	type StudentQuizDetail,
	WRITING_MIN_WORDS,
} from "@teacher-os/api/contracts";
import { hasClassifyQuestion } from "@teacher-os/api/lib/classify";
import {
	buildQuizPartsFromGroups,
	isAnsweredValue,
	type QuizPart,
	type QuizPartQuestion,
} from "@teacher-os/api/lib/quiz-parts";
import {
	isShadowingQuiz,
	parseShadowingProgress,
	readShadowingTiming,
	type ShadowingSentenceProgress,
} from "@teacher-os/api/lib/shadowing";
import { countWords } from "@teacher-os/api/lib/word-count";
import { useMemo } from "react";

export type QuizTakeDetail = Omit<
	StudentQuizDetail,
	"assignmentId" | "due" | "attempt"
>;

export interface QuizTakeModel {
	parts: QuizPart[];
	allQuestions: QuizPartQuestion[];
	isWriting: boolean;
	isSpeaking: boolean;
	isShadowing: boolean;
	hasClassify: boolean;
	hasHybridWriting: boolean;
	shadowingSentences: {
		stem: string;
		translation?: string;
		startMs?: number;
		endMs?: number;
	}[];
	shadowingProgressByIndex: Record<
		number,
		ShadowingSentenceProgress | undefined
	>;
	unansweredCount: number;
	/** Bài viết của đề Writing, hoặc phần Writing của bài gộp. */
	essayText: string;
	wordCount: number;
	minWords: number | null;
	essayEmpty: boolean;
	/** Bài viết trống hoặc thiếu từ: chỉ cảnh báo, vẫn nộp được. */
	essayGuardOpen: boolean;
}

/**
 * Mọi số liệu suy ra từ đề và bài làm mà màn làm bài cần. Màn học viên và bản
 * xem trước của giáo viên cùng dùng hook này, nên số câu còn thiếu, số từ và
 * câu chữ hộp nộp bài luôn khớp nhau.
 */
export function useQuizTakeModel({
	detail,
	answers,
	essay,
}: {
	detail: QuizTakeDetail | null;
	/** Bài làm theo chỉ số câu; đề Writing giữ bài viết ở chỉ số 0. */
	answers: Record<number, string>;
	/** Phần Writing của bài gộp. */
	essay: string;
}): QuizTakeModel {
	const isWriting = detail?.skill === "writing";
	const isSpeaking = detail?.skill === "speaking";
	const isShadowing =
		detail !== null && isShadowingQuiz(detail.questions, detail.type);
	const hasClassify =
		detail !== null && hasClassifyQuestion(detail.questions, detail.type);
	const hybridWriting = detail?.writing ?? null;
	const hasHybridWriting = hybridWriting !== null;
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
	const shadowingSentences = useMemo(
		() =>
			isShadowing && detail
				? detail.questions.map((question) => ({
						stem: question.stem,
						translation: question.translation,
						...readShadowingTiming(question),
					}))
				: [],
		[detail, isShadowing],
	);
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
	const essayText = isWriting ? (answers[0] ?? "") : essay;
	const wordCount = countWords(essayText);
	const minWords = isWriting
		? (WRITING_MIN_WORDS[detail?.part ?? ""] ?? null)
		: hybridWriting !== null
			? (WRITING_MIN_WORDS[hybridWriting.part] ?? null)
			: null;
	const essayEmpty = essayText.trim() === "";
	const essayGuardOpen =
		(isWriting || hasHybridWriting) &&
		(essayEmpty || (minWords !== null && wordCount < minWords));
	return {
		parts,
		allQuestions,
		isWriting,
		isSpeaking,
		isShadowing,
		hasClassify,
		hasHybridWriting,
		shadowingSentences,
		shadowingProgressByIndex,
		unansweredCount,
		essayText,
		wordCount,
		minWords,
		essayEmpty,
		essayGuardOpen,
	};
}
