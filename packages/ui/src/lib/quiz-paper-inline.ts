import { isClassifyType } from "@teacher-os/api/lib/classify";
import { splitQuizIntro } from "@teacher-os/api/lib/quiz-intro-sections";
import type {
	QuizPart,
	QuizPartQuestion,
} from "@teacher-os/api/lib/quiz-parts";
import {
	type ExtractedInlineWordBank,
	extractInlineWordBank,
} from "@teacher-os/api/lib/speaking-word-bank";
import { isLibraryImageBasedType } from "@teacher-os/api/library-contracts";
import { isEmptyRichText } from "@teacher-os/api/rich-text";
import {
	type InlineQuestionRef,
	type ParsedInlineInstruction,
	parseInlineInstruction,
} from "@teacher-os/ui/lib/inline-instruction";
import {
	deduplicateGroupIntroPreamble,
	isEffectivelyEmptyInstruction,
} from "@teacher-os/ui/lib/quiz-instruction";
import { resolveAssignmentImageSrc } from "@teacher-os/ui/lib/study-pack-images";

/** Standalone choice question types whose stems carry their own prompts/options
 * and must never be collapsed into inline instruction slots. */
export const NON_INLINE_QUESTION_TYPES: ReadonlySet<string> = new Set([
	"mcq",
	"mcq1",
	"mcq3",
	"mcq_many",
	"tfng",
	"ynng",
	"classify",
]);

/** Subset of QuizPaperDetail / LibraryQuizViewDetail needed for inline resolution. */
export interface QuizPaperInlineDetail {
	skill: string;
	type: string;
	intro: string;
	imageUrl: string;
}

export interface QuizPaperInlineResolution {
	parsedInlineByPartId: Map<string, ParsedInlineInstruction>;
	introConsumedByInline: boolean;
}

const EMPTY_MATCHED_INSTRUCTIONS: ReadonlyMap<string, string> = new Map();

export function isClassifyQuizPart(
	part: QuizPart,
	fallbackTypeId: string,
): boolean {
	return (
		isClassifyType(part.typeId) ||
		(part.questions.length > 0 &&
			part.questions.every((question) =>
				isClassifyType(
					question.type ??
						(part.source === "group" ? part.typeId : fallbackTypeId),
				),
			))
	);
}

export function resolveQuizPaperPinOverlay(opts: {
	skill: string;
	typeId: string;
	imageUrl: string;
	parts: readonly QuizPart[];
	questions: readonly QuizPartQuestion[];
	hasGroupSource: boolean;
}): {
	imageTypeMatch: boolean;
	diagramImageUrl: string;
	usePinOverlay: boolean;
} {
	const hasPins = opts.questions.some((question) => question.pin != null);
	const imageTypeMatch = opts.hasGroupSource
		? opts.parts.some((part) =>
				isLibraryImageBasedType(opts.skill, part.typeId),
			)
		: isLibraryImageBasedType(opts.skill, opts.typeId);
	const resolvedDiagramUrl = resolveAssignmentImageSrc(opts.imageUrl.trim());
	const diagramImageUrl =
		imageTypeMatch && resolvedDiagramUrl ? resolvedDiagramUrl : "";
	const usePinOverlay = hasPins && diagramImageUrl !== "";
	return { imageTypeMatch, diagramImageUrl, usePinOverlay };
}

/** Các câu của part có thể nhận ô trả lời đặt ngay trong hướng dẫn. */
export function inlineEligibleQuestions(
	part: QuizPart,
	typeId: string,
	usePinOverlay: boolean,
): InlineQuestionRef[] {
	return part.questions
		.filter((question) => {
			if (usePinOverlay && question.pin != null) return false;
			const effectiveType =
				question.type ?? (part.source === "group" ? part.typeId : typeId);
			if (NON_INLINE_QUESTION_TYPES.has(effectiveType)) return false;
			if (question.opts && question.opts.length > 0) return false;
			return true;
		})
		.map((question) => ({ q: question.q, number: question.number }));
}

/**
 * Core inline-instruction resolver shared by `QuizPaper` (using its memoized
 * preamble/word-bank maps) and `resolveQuizPaperInline` (for preview callers).
 */
export function resolveInlineInstructionsForParts(opts: {
	isAuto: boolean;
	parts: readonly QuizPart[];
	typeId: string;
	visibleIntroPreamble: string;
	matchedInstructionsByPartId: ReadonlyMap<string, string>;
	partWordBankByPartId: ReadonlyMap<string, ExtractedInlineWordBank>;
	usePinOverlay: boolean;
}): QuizPaperInlineResolution {
	const byPartId = new Map<string, ParsedInlineInstruction>();
	let introConsumed = false;
	if (!opts.isAuto) {
		return {
			parsedInlineByPartId: byPartId,
			introConsumedByInline: introConsumed,
		};
	}

	const hasIntroCandidate =
		opts.parts.length === 1 && !isEmptyRichText(opts.visibleIntroPreamble);

	for (const part of opts.parts) {
		if (isClassifyQuizPart(part, opts.typeId)) continue;
		const hasOwnInstruction = !isEffectivelyEmptyInstruction(
			part.instructionHtml,
		);
		const matchedInstruction = opts.matchedInstructionsByPartId.get(part.id);
		const hasMatchedInstruction =
			!isEffectivelyEmptyInstruction(matchedInstruction);
		const partWordBank = opts.partWordBankByPartId.get(part.id);
		let candidateHtml = "";
		let usesIntro = false;
		if (hasOwnInstruction) {
			candidateHtml = partWordBank
				? partWordBank.visibleText
				: (part.instructionHtml ?? "");
		} else if (hasMatchedInstruction) {
			candidateHtml = partWordBank
				? partWordBank.visibleText
				: (matchedInstruction ?? "");
		} else if (hasIntroCandidate) {
			candidateHtml = opts.visibleIntroPreamble;
			usesIntro = true;
		}
		if (!candidateHtml) continue;

		const eligibleQuestions = inlineEligibleQuestions(
			part,
			opts.typeId,
			opts.usePinOverlay,
		);

		if (eligibleQuestions.length === 0) continue;

		const parsed = parseInlineInstruction(candidateHtml, eligibleQuestions);
		if (parsed) {
			byPartId.set(part.id, parsed);
			if (usesIntro) {
				introConsumed = true;
			}
		}
	}

	return {
		parsedInlineByPartId: byPartId,
		introConsumedByInline: introConsumed,
	};
}

/**
 * Standalone inline resolver for preview surfaces (`TestPreviewOverlay`) that
 * mirrors `QuizPaper`'s exact pipeline so banner status never drifts from what
 * `QuizPaper` renders.
 */
export function resolveQuizPaperInline(
	detail: QuizPaperInlineDetail,
	parts: readonly QuizPart[],
): QuizPaperInlineResolution {
	const skill = detail.skill;
	const typeId = detail.type;
	const isAuto =
		skill === "reading" ||
		skill === "listening" ||
		skill === "grammar" ||
		skill === "vocabulary";
	if (!isAuto) {
		return {
			parsedInlineByPartId: new Map(),
			introConsumedByInline: false,
		};
	}

	const questions: QuizPartQuestion[] = parts.flatMap((part) => part.questions);
	const introSplit = parts.some((part) => part.source === "intro")
		? splitQuizIntro(detail.intro, questions.length)
		: null;
	const hasIntroSplit = introSplit !== null;
	const rawIntroPreamble = introSplit ? introSplit.preamble : detail.intro;
	const hasGroupSource = parts.some((part) => part.source === "group");
	const { cleanedPreamble: introPreamble, matchedInstructionsByPartId } =
		!hasGroupSource && (hasIntroSplit || parts.length <= 1)
			? {
					cleanedPreamble: rawIntroPreamble,
					matchedInstructionsByPartId: EMPTY_MATCHED_INSTRUCTIONS,
				}
			: deduplicateGroupIntroPreamble(rawIntroPreamble, parts);

	const introWordBank = extractInlineWordBank(introPreamble);
	const visibleIntroPreamble = introWordBank.visibleText;

	const partWordBankByPartId = new Map<string, ExtractedInlineWordBank>();
	for (const part of parts) {
		const matchedInstruction = matchedInstructionsByPartId.get(part.id);
		const rawInstruction = !isEffectivelyEmptyInstruction(part.instructionHtml)
			? (part.instructionHtml ?? "")
			: !isEffectivelyEmptyInstruction(matchedInstruction)
				? (matchedInstruction ?? "")
				: "";
		if (!rawInstruction) continue;
		const extracted = extractInlineWordBank(rawInstruction);
		if (extracted.chunks.length > 0) {
			partWordBankByPartId.set(part.id, extracted);
		}
	}

	const { usePinOverlay } = resolveQuizPaperPinOverlay({
		skill,
		typeId,
		imageUrl: detail.imageUrl,
		parts,
		questions,
		hasGroupSource,
	});

	return resolveInlineInstructionsForParts({
		isAuto,
		parts,
		typeId,
		visibleIntroPreamble,
		matchedInstructionsByPartId,
		partWordBankByPartId,
		usePinOverlay,
	});
}
