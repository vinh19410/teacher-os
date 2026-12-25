import {
	ASSIGNMENT_ANSWER_CHOICES,
	ASSIGNMENT_OPTION_BANK_MAX,
	allowsOptionBankReuse,
	answerKindByType,
	extendedAnswerChoices,
	optionBankKindFor,
} from "../contracts";
import {
	CLASSIFY_COLUMN_MAX,
	CLASSIFY_COLUMN_MIN,
	CLASSIFY_EXAMPLE_MAX,
	CLASSIFY_TITLE_MAX,
	CLASSIFY_TYPE,
	hasLeadingEmptyClassifyTitle,
	normalizeClassifyColumnTitle,
	parseClassifyColumn,
	validateClassifyAlts,
} from "./classify";

/**
 * Strictly parses a raw DB `option_bank` JSON string without `.slice(0, 8)`
 * truncation or silently dropping blank/non-string items (which would shift
 * option indices relative to `parseQuizOptionBank` in `student.ts`).
 *
 * Returns `[]` for empty/whitespace-only strings, or `null` when JSON is
 * malformed, not an array, or contains any non-string or blank item.
 */
export function parseStrictOptionBank(raw: string): string[] | null {
	if (raw.trim() === "") return [];
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!Array.isArray(parsed)) return null;
	const items: string[] = [];
	for (const item of parsed) {
		if (typeof item !== "string" || item.trim().length === 0) {
			return null;
		}
		items.push(item);
	}
	return items;
}

export interface OptionBankQuestion {
	answer: string;
	alts?: string;
	type?: string | null;
}

/**
 * True when `optionBank` can serve a teacher-authored prompt as is: the prompt
 * needs a bank, the bank size is within the label alphabet, and every bankable
 * answer points at an existing row. Library content follows wider limits, see
 * `libraryOptionBankKindFor`.
 */
export function isCompleteOptionBank(input: {
	skill: string;
	type: string;
	questions: readonly OptionBankQuestion[];
	optionBank: readonly string[];
}): boolean {
	const { questions, optionBank } = input;
	const bankKind = optionBankKindFor(
		input.skill,
		input.type,
		questions.map((question) => question.type),
	);
	if (!bankKind) return false;
	if (input.type === CLASSIFY_TYPE) {
		if (
			optionBank.length < CLASSIFY_COLUMN_MIN ||
			optionBank.length > CLASSIFY_COLUMN_MAX
		) {
			return false;
		}
		const titles = new Set<string>();
		for (const raw of optionBank) {
			const { title, example } = parseClassifyColumn(raw);
			if (
				hasLeadingEmptyClassifyTitle(raw) ||
				title.length === 0 ||
				title.length > CLASSIFY_TITLE_MAX ||
				example.length > CLASSIFY_EXAMPLE_MAX
			) {
				return false;
			}
			titles.add(normalizeClassifyColumnTitle(title));
		}
		if (titles.size !== optionBank.length) return false;
		const validLabels = ASSIGNMENT_ANSWER_CHOICES.letter.slice(
			0,
			optionBank.length,
		);
		for (const question of questions) {
			if (!validLabels.includes(question.answer as never)) {
				return false;
			}
			if (
				validateClassifyAlts(
					question.answer,
					question.alts ?? "",
					optionBank.length,
				) !== null
			) {
				return false;
			}
		}
		return true;
	}
	const bankQuestions = questions.filter(
		(question) => answerKindByType[question.type ?? input.type] === bankKind,
	);
	const reuseAllowed =
		bankQuestions.length > 0 &&
		bankQuestions.every((question) =>
			allowsOptionBankReuse(question.type ?? input.type),
		);
	if (
		optionBank.length < CLASSIFY_COLUMN_MIN ||
		optionBank.length > ASSIGNMENT_OPTION_BANK_MAX ||
		(!reuseAllowed &&
			(bankQuestions.length > ASSIGNMENT_OPTION_BANK_MAX ||
				optionBank.length < bankQuestions.length))
	) {
		return false;
	}
	const labels = ASSIGNMENT_ANSWER_CHOICES[bankKind];
	const usedSentend = new Set<string>();
	for (const question of bankQuestions) {
		const labelIndex = labels.indexOf(question.answer as never);
		if (labelIndex < 0 || labelIndex >= optionBank.length) {
			return false;
		}
		if ((question.type ?? input.type) === "sentend") {
			if (usedSentend.has(question.answer)) {
				return false;
			}
			usedSentend.add(question.answer);
		}
	}
	return true;
}

/**
 * True when a letter option bank only enumerates sequential passage sections
 * (`A, B, C...`, `Paragraph A, Paragraph B...`, or `Section A, Section B...`)
 * rather than named options (e.g. places, sub-families, researchers).
 */
export function isPositionalSectionBank(bank: readonly string[]): boolean {
	if (bank.length === 0 || bank.length > 20) return false;
	const alphabet = extendedAnswerChoices("letter");
	return bank.every((entry, index) => {
		const normalized = entry
			.trim()
			.replace(/^(?:paragraph|section)\s+/i, "")
			.trim()
			.toUpperCase();
		return normalized === (alphabet[index] ?? "").toUpperCase();
	});
}
