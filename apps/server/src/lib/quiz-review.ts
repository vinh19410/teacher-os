import {
	type AssignmentQuestion,
	type QuizAttemptItem,
	type QuizVerdict,
	type StudentQuizGroup,
	studentQuizGroupSchema,
	type TeacherAutoSubmissionQuestion,
} from "@teacher-os/api/contracts";
import {
	CLASSIFY_TYPE,
	formatClassifyAnswerDisplay,
	parseQuizOptionBankSnapshot,
	type QuizOptionBankSnapshotGroup,
} from "@teacher-os/api/lib/classify";
import {
	ALT_SEPARATOR,
	gradeQuiz,
	type QuizGrade,
	resolveSummaryAnswerKeys,
} from "@teacher-os/api/lib/grade-quiz";
import { inferQuestionTypes } from "@teacher-os/api/lib/infer-question-types";
import { quizStemText } from "@teacher-os/api/lib/quiz-stem";
import { htmlToPlainText } from "@teacher-os/api/rich-text";
import type { ResolvedExplanationQuestion } from "./quiz-explanation/service";

export function parseStudentQuizGroups(
	raw: string | null | undefined,
): StudentQuizGroup[] {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		const checked = studentQuizGroupSchema.array().safeParse(parsed);
		return checked.success ? checked.data : [];
	} catch {
		return [];
	}
}

function hasContiguousGroupCoverage(
	groups: readonly StudentQuizGroup[],
	questionCount: number,
): boolean {
	if (groups.length === 0) return false;
	let cursor = 0;
	for (const group of groups) {
		if (group.startIndex !== cursor || group.count < 1) return false;
		cursor += group.count;
	}
	return cursor === questionCount;
}

/**
 * Serializes `optionBank` (and any `groups[].optionBank`) into the write-once
 * `quiz_attempt.option_bank_snapshot` JSON payload. Returns `null` when both
 * top-level and group banks are empty to keep zero overhead for plain quizzes.
 */
export function buildPromptOptionBankSnapshot(
	optionBank: readonly string[],
	groups: readonly StudentQuizGroup[],
): string | null {
	const hasAnyBank =
		optionBank.length > 0 ||
		groups.some((group) => group.optionBank.length > 0);
	if (!hasAnyBank) return null;
	return JSON.stringify({
		optionBank: [...optionBank],
		...(groups.length > 0
			? {
					groups: groups.map((group) => ({
						id: group.id,
						type: group.type,
						startIndex: group.startIndex,
						count: group.count,
						optionBank: [...group.optionBank],
					})),
				}
			: {}),
	});
}

export interface PracticePartSnapshotSource {
	part: string;
	prompt: {
		id: string;
		type: string;
		optionBank: string;
		groups: string;
		questions: string;
	};
}

/**
 * Flattens all parts of a multi-part practice test into contiguous
 * `StudentQuizGroup` entries with accurate global `startIndex` offsets.
 */
export function buildFlattenedPracticeGroups(
	parts: readonly PracticePartSnapshotSource[],
	parseOptionBankFn: (raw: string) => string[],
	parseQuestionsFn: (raw: string, rowId: string) => AssignmentQuestion[],
	testId: string,
): StudentQuizGroup[] {
	const flattened: StudentQuizGroup[] = [];
	let offset = 0;
	for (const [partIndex, row] of parts.entries()) {
		const partBank = parseOptionBankFn(row.prompt.optionBank);
		const partQuestions = parseQuestionsFn(
			row.prompt.questions,
			`${testId}:${row.part}`,
		);
		const partGroups = parseStudentQuizGroups(row.prompt.groups);
		if (hasContiguousGroupCoverage(partGroups, partQuestions.length)) {
			for (const group of partGroups) {
				flattened.push({
					...group,
					id: `p${partIndex + 1}-${group.id}`,
					startIndex: offset + group.startIndex,
					optionBank: [...group.optionBank],
				});
			}
		} else if (partQuestions.length > 0) {
			flattened.push({
				id: `part-${partIndex + 1}`,
				type: row.prompt.type,
				instruction: "",
				startIndex: offset,
				count: partQuestions.length,
				optionBank: [...partBank],
			});
		}
		offset += partQuestions.length;
	}
	return flattened;
}

/**
 * Builds the write-once `option_bank_snapshot` JSON for a practice test
 * (single-part or multi-part with global question offsets).
 */
export function buildPracticeOptionBankSnapshot(
	parts: readonly PracticePartSnapshotSource[],
	parseOptionBankFn: (raw: string) => string[],
	parseQuestionsFn: (raw: string, rowId: string) => AssignmentQuestion[],
	testId: string,
): string | null {
	if (parts.length === 0) return null;
	if (parts.length === 1) {
		const header = parts[0]?.prompt;
		if (!header) return null;
		return buildPromptOptionBankSnapshot(
			parseOptionBankFn(header.optionBank),
			parseStudentQuizGroups(header.groups),
		);
	}
	const part0Bank = parts[0]
		? parseOptionBankFn(parts[0].prompt.optionBank)
		: [];
	const flattenedGroups = buildFlattenedPracticeGroups(
		parts,
		parseOptionBankFn,
		parseQuestionsFn,
		testId,
	);
	return buildPromptOptionBankSnapshot(part0Bank, flattenedGroups);
}

function mergeSnapshotGroup(
	snapGroup: QuizOptionBankSnapshotGroup,
	liveById: ReadonlyMap<string, StudentQuizGroup>,
	liveByStartIndex: ReadonlyMap<number, StudentQuizGroup>,
): StudentQuizGroup {
	const live =
		liveById.get(snapGroup.id) ?? liveByStartIndex.get(snapGroup.startIndex);
	if (live) {
		return {
			...live,
			id: snapGroup.id,
			type: snapGroup.type,
			startIndex: snapGroup.startIndex,
			count: snapGroup.count,
			optionBank: [...snapGroup.optionBank],
		};
	}
	return {
		id: snapGroup.id,
		type: snapGroup.type,
		instruction: "",
		startIndex: snapGroup.startIndex,
		count: snapGroup.count,
		optionBank: [...snapGroup.optionBank],
	};
}

/**
 * Read-precedence helper: prefers frozen `optionBankSnapshot` over live prompt
 * `optionBank` and `groups` so historical attempts remain immutable.
 */
export function applyOptionBankSnapshot(
	liveOptionBank: readonly string[],
	liveGroups: readonly StudentQuizGroup[],
	rawSnapshot: string | null | undefined,
): { optionBank: string[]; groups: StudentQuizGroup[] } {
	const snapshot = parseQuizOptionBankSnapshot(rawSnapshot);
	if (!snapshot) {
		return {
			optionBank: [...liveOptionBank],
			groups: liveGroups.map((group) => ({
				...group,
				optionBank: [...group.optionBank],
			})),
		};
	}
	if (!snapshot.groups) {
		return {
			optionBank: [...snapshot.optionBank],
			groups: liveGroups.map((group) => ({
				...group,
				optionBank: [...group.optionBank],
			})),
		};
	}
	const liveById = new Map(liveGroups.map((group) => [group.id, group]));
	const liveByStartIndex = new Map(
		liveGroups.map((group) => [group.startIndex, group]),
	);
	return {
		optionBank: [...snapshot.optionBank],
		groups: snapshot.groups.map((snapGroup) =>
			mergeSnapshotGroup(snapGroup, liveById, liveByStartIndex),
		),
	};
}

export function createOptionBankResolver(resolved: {
	optionBank: readonly string[];
	groups: readonly Pick<
		StudentQuizGroup,
		"startIndex" | "count" | "optionBank"
	>[];
}): (qIndex: number) => readonly string[] {
	return (qIndex: number) => {
		const group = resolved.groups.find(
			(g) => qIndex >= g.startIndex && qIndex < g.startIndex + g.count,
		);
		if (group && group.optionBank.length > 0) {
			return group.optionBank;
		}
		return resolved.optionBank;
	};
}

export function buildQuizReviewItems(input: {
	questions: readonly AssignmentQuestion[];
	answers: Readonly<Record<string, string>>;
	verdicts: readonly QuizVerdict[];
	summaryKeys: readonly string[];
	effectiveTypes: readonly string[];
	fallbackType: string;
	resolveOptionBankForQuestion?: (qIndex: number) => readonly string[];
	/** Kèm câu hỏi cho câu không phải `classify` (câu classify luôn có). */
	includeStems?: boolean;
}): QuizAttemptItem[] {
	return input.questions.map((question, index) => {
		const effectiveType = input.effectiveTypes[index] ?? input.fallbackType;
		const given = input.answers[String(index)];
		const rawAnswer =
			given !== undefined && given.trim().length > 0 ? given : null;

		if (effectiveType === CLASSIFY_TYPE) {
			const bank = input.resolveOptionBankForQuestion?.(index) ?? [];
			const combinedKey = [
				question.answer.trim(),
				...question.alts.split(ALT_SEPARATOR).map((part) => part.trim()),
			]
				.filter((part) => part.length > 0)
				.join(ALT_SEPARATOR);
			const displayKey =
				formatClassifyAnswerDisplay(combinedKey, bank) ?? combinedKey;
			const displayAnswer = formatClassifyAnswerDisplay(rawAnswer, bank);
			const cleanStem = htmlToPlainText(question.stem).trim();
			return {
				verdict: input.verdicts[index] ?? "skipped",
				key: displayKey,
				answer: displayAnswer,
				stem: cleanStem,
			};
		}

		const stem = input.includeStems ? quizStemText(question.stem) : "";
		return {
			verdict: input.verdicts[index] ?? "skipped",
			key: input.summaryKeys[index] ?? question.answer,
			answer: rawAnswer,
			...(stem ? { stem } : {}),
		};
	});
}

export function buildQuizReviewEvaluation(input: {
	questions: ResolvedExplanationQuestion[];
	answers: Record<string, string>;
	promptType: string;
	isPractice: boolean;
	includeRefs?: boolean;
	resolveOptionBankForQuestion?: (qIndex: number) => readonly string[];
}): {
	grade: QuizGrade;
	items: QuizAttemptItem[];
	questions: TeacherAutoSubmissionQuestion[];
} {
	const gradingPromptType = input.isPractice
		? undefined
		: input.promptType || undefined;
	const grade = gradeQuiz(input.questions, input.answers, {
		promptType: gradingPromptType,
	});
	const summaryKeys = resolveSummaryAnswerKeys(input.questions, {
		promptType: gradingPromptType,
	});
	const detailPromptType = input.isPractice ? "" : input.promptType;
	const effectiveTypes = inferQuestionTypes(input.questions, detailPromptType);

	const items = buildQuizReviewItems({
		questions: input.questions,
		answers: input.answers,
		verdicts: grade.verdicts,
		summaryKeys,
		effectiveTypes,
		fallbackType: detailPromptType,
		resolveOptionBankForQuestion: input.resolveOptionBankForQuestion,
	});

	const questions: TeacherAutoSubmissionQuestion[] = input.questions.map(
		(question, index) => {
			const given = input.answers[String(index)];
			return {
				stem: question.stem,
				opts: question.opts,
				type: effectiveTypes[index] ?? detailPromptType,
				pin: question.pin ?? null,
				...(question.answerSet ? { answerSet: question.answerSet } : {}),
				...(question.translation ? { translation: question.translation } : {}),
				key: question.answer,
				alts: question.alts,
				verdict: grade.verdicts[index] ?? "skipped",
				answer: given !== undefined && given.trim().length > 0 ? given : null,
				...(question.explanation ? { explanation: question.explanation } : {}),
				...(input.includeRefs &&
				question.explanationRefs &&
				question.explanationRefs.length > 0
					? { explanationRefs: question.explanationRefs }
					: {}),
			};
		},
	);

	return { grade, items, questions };
}
