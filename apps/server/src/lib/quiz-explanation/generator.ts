import {
	QUIZ_EXPLANATION_REF_QUOTE_MAX,
	QUIZ_EXPLANATION_REF_SOURCES,
	QUIZ_EXPLANATION_REFS_MAX,
	type QuizExplanationRef,
	type QuizExplanationRefSource,
	type StudentQuizGroup,
} from "@teacher-os/api/contracts";
import {
	containsForbiddenUrlOrDomain,
	sanitizeExplanationText,
} from "./grounding";

export const QUIZ_EXPLANATION_MAX_LENGTH = 2000;

export interface GeneratedQuestionExplanation {
	explanation: string;
	refs: QuizExplanationRef[];
}

export const QUIZ_EXPLANATION_ERROR_CODES = {
	DISABLED: "AI_EXPLANATION_DISABLED",
	TIMEOUT: "AI_EXPLANATION_TIMEOUT",
	FAILED: "AI_EXPLANATION_FAILED",
} as const;

export type QuizExplanationErrorCode =
	(typeof QUIZ_EXPLANATION_ERROR_CODES)[keyof typeof QUIZ_EXPLANATION_ERROR_CODES];

export class QuizExplanationError extends Error {
	readonly code: QuizExplanationErrorCode;

	constructor(code: QuizExplanationErrorCode, message: string) {
		super(message);
		this.name = "QuizExplanationError";
		this.code = code;
	}
}

export interface QuizExplanationQuestionInput {
	/** Vị trí 0-based trong part hiện tại. */
	index: number;
	/** Số thứ tự câu hiển thị cho học viên (1-based toàn đề). */
	number: number;
	stem: string;
	type: string | null;
	opts: string[] | null;
	answer: string;
	alts: string;
	/** Đoạn trích tiếng Anh đi kèm đề thư viện, gợi ý vị trí dẫn chứng. */
	sourceHint?: string;
}

export interface QuizExplanationPartInput {
	skill: string;
	part: string;
	type: string;
	title: string;
	intro: string;
	passage: string;
	transcript: string;
	optionBank: string[];
	groups?: StudentQuizGroup[];
	questions: QuizExplanationQuestionInput[];
	/** Chỉ số câu (0-based trong part) cần AI sinh giải thích. */
	missingIndices: number[];
}

export type QuizExplanationPollResult =
	| { state: "pending"; transient?: boolean }
	| {
			state: "ready";
			explanations: Record<string, GeneratedQuestionExplanation>;
	  }
	| { state: "error"; code: QuizExplanationErrorCode };

export interface QuizExplanationGenerator {
	readonly model: string;
	start(input: QuizExplanationPartInput, signal?: AbortSignal): Promise<string>;
	poll(
		responseId: string,
		expectedIndices: readonly number[],
		signal?: AbortSignal,
	): Promise<QuizExplanationPollResult>;
}

const VALID_REF_SOURCES = new Set<string>(QUIZ_EXPLANATION_REF_SOURCES);

function normalizeRawRefs(rawRefs: unknown): QuizExplanationRef[] {
	if (!Array.isArray(rawRefs)) return [];
	const out: QuizExplanationRef[] = [];
	for (const item of rawRefs) {
		if (out.length >= QUIZ_EXPLANATION_REFS_MAX) break;
		if (!item || typeof item !== "object") continue;
		const rec = item as { quote?: unknown; source?: unknown };
		if (
			typeof rec.quote !== "string" ||
			typeof rec.source !== "string" ||
			!VALID_REF_SOURCES.has(rec.source)
		) {
			continue;
		}
		const quote = rec.quote.trim().slice(0, QUIZ_EXPLANATION_REF_QUOTE_MAX);
		if (
			!quote ||
			/<[^>]+>/.test(quote) ||
			containsForbiddenUrlOrDomain(quote)
		) {
			continue;
		}
		out.push({
			quote,
			source: rec.source as QuizExplanationRefSource,
		});
	}
	return out;
}

/**
 * Chuẩn hóa output JSON từ model về map `{"<index>": { explanation, refs }}`:
 * - Sanitize HTML/URL trong `explanation` (lọc trước khi lưu cache xuyên org).
 * - Chỉ nhận index nguyên nằm trong `expectedIndices` và nội dung khác rỗng.
 * - Chuẩn hóa `refs` (source hợp lệ, quote ≤ 240 ký tự, ≤ 3 refs/câu).
 */
export function normalizeGeneratedExplanations(
	raw: unknown,
	expectedIndices: readonly number[],
): Record<string, GeneratedQuestionExplanation> {
	if (!raw || typeof raw !== "object") {
		throw new QuizExplanationError(
			QUIZ_EXPLANATION_ERROR_CODES.FAILED,
			"invalid explanation payload",
		);
	}
	const list = (raw as { explanations?: unknown }).explanations;
	if (!Array.isArray(list)) {
		throw new QuizExplanationError(
			QUIZ_EXPLANATION_ERROR_CODES.FAILED,
			"explanation payload missing list",
		);
	}
	const allowed = new Set(expectedIndices);
	const result: Record<string, GeneratedQuestionExplanation> = {};
	for (const item of list) {
		if (!item || typeof item !== "object") continue;
		const rec = item as {
			index?: unknown;
			explanation?: unknown;
			refs?: unknown;
		};
		if (
			typeof rec.index !== "number" ||
			!Number.isInteger(rec.index) ||
			!allowed.has(rec.index)
		) {
			continue;
		}
		if (typeof rec.explanation !== "string") continue;
		const text = sanitizeExplanationText(
			rec.explanation,
			QUIZ_EXPLANATION_MAX_LENGTH,
		);
		if (text.length === 0) continue;
		result[String(rec.index)] = {
			explanation: text,
			refs: normalizeRawRefs(rec.refs),
		};
	}
	if (expectedIndices.length === 0) {
		throw new QuizExplanationError(
			QUIZ_EXPLANATION_ERROR_CODES.FAILED,
			"explanation payload had no expected indices",
		);
	}
	const missing = expectedIndices.filter((idx) => !result[String(idx)]);
	if (missing.length > 0) {
		throw new QuizExplanationError(
			QUIZ_EXPLANATION_ERROR_CODES.FAILED,
			`explanation payload missing indices: ${missing.join(",")}`,
		);
	}
	return result;
}
