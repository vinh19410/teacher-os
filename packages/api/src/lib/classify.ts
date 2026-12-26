/**
 * Pure domain helpers for Drag & Drop column classification (`classify`).
 * Zero runtime/DOM dependencies so packages/api, apps/server, packages/ui,
 * and apps/* share one source of truth.
 */

export const CLASSIFY_TYPE = "classify" as const;
export const CLASSIFY_COLUMN_MIN = 2;
export const CLASSIFY_COLUMN_MAX = 8;
export const CLASSIFY_EXAMPLE_DELIMITER = "\t";
export const CLASSIFY_TITLE_MAX = 120;
export const CLASSIFY_EXAMPLE_MAX = 79;

const CLASSIFY_ALT_SEPARATOR = " / ";

export interface ClassifyColumn {
	index: number;
	/** Positional column code "A".."H" */
	label: string;
	/** Clean column header text, e.g. "/eɪ/" */
	title: string;
	/** Optional static example item under header, e.g. "place" or "" */
	example: string;
}

export interface QuizOptionBankSnapshotGroup {
	id: string;
	type: string;
	startIndex: number;
	count: number;
	optionBank: string[];
}

export interface QuizOptionBankSnapshot {
	optionBank: string[];
	groups?: QuizOptionBankSnapshotGroup[];
}

export function classifyColumnLabel(index: number): string {
	return index >= 0 && index < 26
		? String.fromCharCode(65 + index)
		: String(index + 1);
}

function labelToColumnIndex(label: string): number | null {
	const trimmed = label.trim().toUpperCase();
	if (!/^[A-Z]$/.test(trimmed)) return null;
	return trimmed.charCodeAt(0) - 65;
}

export function isClassifyType(type: string | null | undefined): boolean {
	return type === CLASSIFY_TYPE;
}

/**
 * Snapshot-first pure classify detection: returns true only when every
 * question resolves to `"classify"`.
 */
export function isClassifyQuiz(
	questions: ReadonlyArray<{ type?: string | null }>,
	promptType?: string | null,
): boolean {
	if (questions.length === 0) return false;
	const fallback = promptType?.trim() ?? "";
	return questions.every(
		(question) => (question.type?.trim() || fallback) === CLASSIFY_TYPE,
	);
}

/**
 * Snapshot-first check whether any question in the quiz resolves to `"classify"`.
 */
export function hasClassifyQuestion(
	questions: ReadonlyArray<{ type?: string | null }>,
	promptType?: string | null,
): boolean {
	const fallback = promptType?.trim() ?? "";
	return questions.some(
		(question) => (question.type?.trim() || fallback) === CLASSIFY_TYPE,
	);
}

/**
 * Live-typing parser for editor inputs: splits at the first `\t`, normalizes
 * newlines, and NEVER calls `.trim()` so trailing spaces such as `"Past "` are
 * preserved while typing.
 */
export function parseClassifyColumnRaw(raw: string, index = 0): ClassifyColumn {
	const normalized = raw.replace(/\r\n?/g, "\n");
	const sep = normalized.indexOf(CLASSIFY_EXAMPLE_DELIMITER);
	const rawTitle = sep === -1 ? normalized : normalized.slice(0, sep);
	const rawExample = sep === -1 ? "" : normalized.slice(sep + 1);
	const title = rawTitle.replace(/\n+/g, " ");
	const example = rawExample.replace(/[\n\t]+/g, " ");
	return {
		index,
		label: classifyColumnLabel(index),
		title,
		example,
	};
}

/**
 * Live-typing encoder for editor inputs: sanitizes control characters, does NOT
 * `.trim()`, and always preserves `"\t" + example` even when `title` is
 * temporarily empty during editing.
 */
export function encodeClassifyColumnLive(title: string, example = ""): string {
	const cleanTitle = title
		.replace(/[\r\n\t]+/g, " ")
		.slice(0, CLASSIFY_TITLE_MAX);
	const cleanExample = example
		.replace(/[\r\n\t]+/g, " ")
		.slice(0, CLASSIFY_EXAMPLE_MAX);
	return cleanExample.length > 0
		? `${cleanTitle}${CLASSIFY_EXAMPLE_DELIMITER}${cleanExample}`
		: cleanTitle;
}

/**
 * Canonical column parser for validation, persistence, and read-only display.
 */
export function parseClassifyColumn(raw: string, index = 0): ClassifyColumn {
	const sep = raw.indexOf(CLASSIFY_EXAMPLE_DELIMITER);
	const rawTitle = sep === -1 ? raw : raw.slice(0, sep);
	const rawExample = sep === -1 ? "" : raw.slice(sep + 1);
	const title = rawTitle.replace(/[\r\n\t]+/g, " ").trim();
	const example = rawExample.replace(/[\r\n\t]+/g, " ").trim();
	return {
		index,
		label: classifyColumnLabel(index),
		title,
		example,
	};
}

export function parseClassifyColumns(
	optionBank: readonly string[],
): ClassifyColumn[] {
	return optionBank
		.slice(0, CLASSIFY_COLUMN_MAX)
		.map((raw, i) => parseClassifyColumn(raw, i));
}

export function formatClassifyColumn(title: string, example = ""): string {
	const cleanTitle = title
		.replace(/[\r\n\t]+/g, " ")
		.trim()
		.slice(0, CLASSIFY_TITLE_MAX);
	if (!cleanTitle) return "";
	const cleanExample = example
		.replace(/[\r\n\t]+/g, " ")
		.trim()
		.slice(0, CLASSIFY_EXAMPLE_MAX);
	return cleanExample
		? `${cleanTitle}${CLASSIFY_EXAMPLE_DELIMITER}${cleanExample}`
		: cleanTitle;
}

export function classifyColumnTitle(raw: string): string {
	return parseClassifyColumn(raw).title;
}

export function normalizeClassifyColumnTitle(title: string): string {
	return title.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Checks whether a raw optionBank string contains a `\t` delimiter whose
 * leading column title is empty/whitespace. MUST run before Zod `.trim()`,
 * which would otherwise strip the leading `\t` from `"\tplace"`.
 */
export function hasLeadingEmptyClassifyTitle(raw: string): boolean {
	const sep = raw.indexOf(CLASSIFY_EXAMPLE_DELIMITER);
	return sep !== -1 && raw.slice(0, sep).trim().length === 0;
}

/**
 * Validates `alts` (" / "-separated column labels) against `answer` and the
 * active column count (`1..CLASSIFY_COLUMN_MAX`).
 */
export function validateClassifyAlts(
	answer: string,
	alts: string,
	columnCount: number,
): string | null {
	if (!alts.trim()) return null;
	const cappedCount = Math.min(Math.max(0, columnCount), CLASSIFY_COLUMN_MAX);
	const validLabels = new Set(
		Array.from({ length: cappedCount }, (_, i) => classifyColumnLabel(i)),
	);
	const primary = answer.trim().toUpperCase();
	const seen = new Set<string>();
	for (const rawToken of alts.split(CLASSIFY_ALT_SEPARATOR)) {
		const token = rawToken.trim();
		if (!token) {
			return "alternative answers cannot contain empty entries";
		}
		if (!validLabels.has(token)) {
			return "alternative answers must be valid column labels separated by ' / '";
		}
		if (token === primary) {
			return "alternative answer cannot repeat primary answer";
		}
		if (seen.has(token)) {
			return "alternative answers cannot contain duplicate column labels";
		}
		seen.add(token);
	}
	return null;
}

/**
 * Maps positional column code(s) (`"A"` or `"A / C"`) to clean column title(s)
 * (`"/eɪ/"` or `"/eɪ/ / /ɪ/"`). Adds `"A · Title"` disambiguation if duplicate
 * column titles appear in legacy/draft `optionBank`. Never exposes `\t`.
 */
export function formatClassifyAnswerDisplay(
	rawLabel: string | null,
	optionBank: readonly string[],
): string | null {
	if (rawLabel === null) return null;
	const trimmed = rawLabel.trim();
	if (!trimmed) return null;
	const cols = parseClassifyColumns(optionBank);
	if (cols.length === 0) return trimmed;

	const titleCounts = new Map<string, number>();
	for (const col of cols) {
		const norm = normalizeClassifyColumnTitle(col.title);
		titleCounts.set(norm, (titleCounts.get(norm) ?? 0) + 1);
	}
	const byLabel = new Map(cols.map((col) => [col.label, col]));

	return trimmed
		.split(/\s*\/\s*/)
		.map((part) => {
			const rawPart = part.trim();
			const code = rawPart.toUpperCase();
			const col = byLabel.get(code);
			if (!col?.title) return rawPart;
			const norm = normalizeClassifyColumnTitle(col.title);
			return (titleCounts.get(norm) ?? 0) > 1
				? `${col.label} · ${col.title}`
				: col.title;
		})
		.join(CLASSIFY_ALT_SEPARATOR);
}

/** FNV-1a 32-bit hash — pure JS, 100% deterministic across Node/Workers/Browser. */
function hashSeed32(input: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return hash >>> 0;
}

/** Mulberry32 PRNG — lightweight, zero-dep, deterministic. */
function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * Returns deterministically shuffled original `q` indices `[0..stems.length - 1]`.
 * Includes an anti-identity guard for `n >= 3` so authoring order is not leaked.
 */
export function shuffleClassifyIndices(
	stems: readonly string[],
	seed: string,
): number[] {
	const n = stems.length;
	const indices = Array.from({ length: n }, (_, i) => i);
	if (n <= 1) return indices;

	const material = `${seed}\u001f${n}\u001f${stems.join("\u001f")}`;
	const rand = mulberry32(hashSeed32(material));

	for (let i = n - 1; i > 0; i--) {
		const j = Math.floor(rand() * (i + 1));
		const tmp = indices[i];
		const swapVal = indices[j];
		if (tmp !== undefined && swapVal !== undefined) {
			indices[i] = swapVal;
			indices[j] = tmp;
		}
	}

	if (n >= 3 && indices.every((val, idx) => val === idx)) {
		const first = indices[0];
		const second = indices[1];
		if (first !== undefined && second !== undefined) {
			indices[0] = second;
			indices[1] = first;
		}
	}
	return indices;
}

/**
 * Removes column at `removeIndex`, resets items pointing to it (`answer = ""`),
 * removes it from `alts`, and shifts subsequent column labels (`C -> B`, `D -> C`)
 * in both `answer` and `alts`.
 */
export function removeClassifyColumn<
	T extends { answer: string; alts?: string },
>(
	bank: readonly string[],
	items: readonly T[],
	removeIndex: number,
): { optionBank: string[]; items: T[] } {
	if (removeIndex < 0 || removeIndex >= bank.length) {
		return {
			optionBank: [...bank],
			items: items.map((item) => ({ ...item })),
		};
	}

	const nextBank = bank.filter((_, index) => index !== removeIndex);
	const nextItems = items.map((item) => {
		const currentIdx = labelToColumnIndex(item.answer);
		let nextAnswer = item.answer;
		if (currentIdx === removeIndex) {
			nextAnswer = "";
		} else if (currentIdx !== null && currentIdx > removeIndex) {
			nextAnswer = classifyColumnLabel(currentIdx - 1);
		} else if (currentIdx !== null) {
			nextAnswer = classifyColumnLabel(currentIdx);
		}

		if (item.alts === undefined) {
			return { ...item, answer: nextAnswer };
		}

		const seen = new Set<string>();
		const nextAltTokens: string[] = [];
		for (const rawToken of item.alts.split(CLASSIFY_ALT_SEPARATOR)) {
			const trimmed = rawToken.trim();
			if (!trimmed) continue;
			const altIdx = labelToColumnIndex(trimmed);
			if (altIdx === removeIndex) continue;
			const mapped =
				altIdx === null
					? trimmed
					: altIdx > removeIndex
						? classifyColumnLabel(altIdx - 1)
						: classifyColumnLabel(altIdx);
			if (mapped === nextAnswer || seen.has(mapped)) continue;
			seen.add(mapped);
			nextAltTokens.push(mapped);
		}

		return {
			...item,
			answer: nextAnswer,
			alts: nextAltTokens.join(CLASSIFY_ALT_SEPARATOR),
		};
	});

	return { optionBank: nextBank, items: nextItems };
}

/**
 * Swaps two columns in `bank` and remaps both `answer` and `alts` between them.
 */
export function swapClassifyColumns<
	T extends { answer: string; alts?: string },
>(
	bank: readonly string[],
	items: readonly T[],
	fromIndex: number,
	toIndex: number,
): { optionBank: string[]; items: T[] } {
	if (
		fromIndex === toIndex ||
		fromIndex < 0 ||
		toIndex < 0 ||
		fromIndex >= bank.length ||
		toIndex >= bank.length
	) {
		return {
			optionBank: [...bank],
			items: items.map((item) => ({ ...item })),
		};
	}

	const nextBank = [...bank];
	const fromVal = nextBank[fromIndex];
	const toVal = nextBank[toIndex];
	if (fromVal !== undefined && toVal !== undefined) {
		nextBank[fromIndex] = toVal;
		nextBank[toIndex] = fromVal;
	}

	const fromLabel = classifyColumnLabel(fromIndex);
	const toLabel = classifyColumnLabel(toIndex);
	const remapToken = (raw: string): string => {
		const upper = raw.trim().toUpperCase();
		if (upper === fromLabel) return toLabel;
		if (upper === toLabel) return fromLabel;
		return upper;
	};

	const nextItems = items.map((item) => {
		const trimmedAnswer = item.answer.trim();
		const nextAnswer = trimmedAnswer ? remapToken(trimmedAnswer) : item.answer;

		if (item.alts === undefined) {
			return { ...item, answer: nextAnswer };
		}

		const seen = new Set<string>();
		const nextAltTokens: string[] = [];
		for (const rawToken of item.alts.split(CLASSIFY_ALT_SEPARATOR)) {
			const trimmed = rawToken.trim();
			if (!trimmed) continue;
			const mapped = remapToken(trimmed);
			if (mapped === nextAnswer || seen.has(mapped)) continue;
			seen.add(mapped);
			nextAltTokens.push(mapped);
		}

		return {
			...item,
			answer: nextAnswer,
			alts: nextAltTokens.join(CLASSIFY_ALT_SEPARATOR),
		};
	});

	return { optionBank: nextBank, items: nextItems };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Safely parses `quiz_attempt.option_bank_snapshot` JSON.
 */
export function parseQuizOptionBankSnapshot(
	raw: string | null | undefined,
): QuizOptionBankSnapshot | null {
	if (!raw?.trim()) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!isPlainRecord(parsed)) return null;
	const rawOptionBank = parsed.optionBank;
	if (
		!Array.isArray(rawOptionBank) ||
		!rawOptionBank.every((item): item is string => typeof item === "string")
	) {
		return null;
	}

	const rawGroups = parsed.groups;
	if (rawGroups === undefined) {
		return { optionBank: [...rawOptionBank] };
	}
	if (!Array.isArray(rawGroups)) return null;

	const groups: QuizOptionBankSnapshotGroup[] = [];
	for (const entry of rawGroups) {
		if (!isPlainRecord(entry)) return null;
		const { id, type, startIndex, count, optionBank } = entry;
		if (typeof id !== "string" || typeof type !== "string") return null;
		if (
			typeof startIndex !== "number" ||
			!Number.isInteger(startIndex) ||
			startIndex < 0
		) {
			return null;
		}
		if (typeof count !== "number" || !Number.isInteger(count) || count < 1) {
			return null;
		}
		if (
			!Array.isArray(optionBank) ||
			!optionBank.every((item): item is string => typeof item === "string")
		) {
			return null;
		}
		groups.push({
			id,
			type,
			startIndex,
			count,
			optionBank: [...optionBank],
		});
	}

	return {
		optionBank: [...rawOptionBank],
		groups,
	};
}
