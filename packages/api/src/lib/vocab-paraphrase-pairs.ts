export interface VocabParaphrasePair {
	source: string;
	target: string;
	note?: string;
}

export const VOCAB_PARAPHRASE_PAIRS_MAX_COUNT = 8;
export const VOCAB_PARAPHRASE_SIDE_MAX_LENGTH = 160;
export const VOCAB_PARAPHRASE_NOTE_MAX_LENGTH = 120;

const PARAPHRASE_NOTE_SUFFIX_REGEX = /^(.*?)\s*\[([^[\]]*)\]\s*$/;
const PARAPHRASE_OPERATOR_REGEX = /⇄|<=>|<->|=>|->/;

/**
 * Chuẩn hoá chuỗi đơn lẻ: trim hai đầu và gộp mọi khoảng trắng liên tiếp thành 1 dấu cách.
 */
export function cleanVocabParaphraseText(raw: string): string {
	return raw.trim().replace(/\s+/g, " ");
}

/**
 * Kiểm tra xem hai vế `source` và `target` có trùng nhau không phân biệt hoa/thường hay không.
 */
export function isSelfParaphrasePair(source: string, target: string): boolean {
	const cleanedSource = cleanVocabParaphraseText(source);
	const cleanedTarget = cleanVocabParaphraseText(target);
	if (cleanedSource.length === 0 || cleanedTarget.length === 0) return false;
	return (
		cleanedSource.toLocaleLowerCase("en") ===
		cleanedTarget.toLocaleLowerCase("en")
	);
}

/**
 * Chuẩn hoá danh sách cặp paraphrase:
 * - trim và gộp khoảng trắng thừa trên `source`, `target`, `note`
 * - bỏ mục thiếu `source` hoặc `target`, bỏ self-pair (`A ⇄ A`)
 * - bỏ key `note` khi rỗng
 * - khử trùng theo cặp `(source, target)` không phân biệt hoa/thường (giữ lần xuất hiện đầu)
 * - giới hạn tối đa `maxCount` mục
 */
export function normalizeVocabParaphrasePairs(
	raw: readonly VocabParaphrasePair[] | null | undefined,
	maxCount = VOCAB_PARAPHRASE_PAIRS_MAX_COUNT,
): VocabParaphrasePair[] {
	if (!raw || raw.length === 0) return [];
	const seen = new Set<string>();
	const result: VocabParaphrasePair[] = [];
	for (const entry of raw) {
		if (!entry || typeof entry !== "object") continue;
		if (typeof entry.source !== "string" || typeof entry.target !== "string") {
			continue;
		}
		const source = cleanVocabParaphraseText(entry.source);
		const target = cleanVocabParaphraseText(entry.target);
		if (source.length === 0 || target.length === 0) continue;
		const sourceKey = source.toLocaleLowerCase("en");
		const targetKey = target.toLocaleLowerCase("en");
		if (sourceKey === targetKey) continue;
		const pairKey = `${sourceKey}\u0000${targetKey}`;
		if (seen.has(pairKey)) continue;
		seen.add(pairKey);

		const note =
			typeof entry.note === "string"
				? cleanVocabParaphraseText(entry.note)
				: "";
		if (note.length > 0) {
			result.push({ source, target, note });
		} else {
			result.push({ source, target });
		}
		if (result.length >= maxCount) break;
	}
	return result;
}

/**
 * Chuyển mảng cặp paraphrase sang JSON text lưu cột `paraphrase_pairs`.
 * Trả `null` khi rỗng để tiết kiệm dung lượng DB.
 */
export function serializeVocabParaphrasePairs(
	list: readonly VocabParaphrasePair[] | null | undefined,
): string | null {
	const normalized = normalizeVocabParaphrasePairs(list);
	return normalized.length > 0 ? JSON.stringify(normalized) : null;
}

/**
 * Đọc an toàn chuỗi JSON từ cột `paraphrase_pairs`.
 * Luôn trả `[]` cho `null`, `""`, `"[]"`, JSON hỏng hoặc phần tử sai cấu trúc.
 */
export function deserializeVocabParaphrasePairs(
	raw: string | null | undefined,
): VocabParaphrasePair[] {
	if (!raw || raw.trim().length === 0) return [];
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return [];
		const candidates: VocabParaphrasePair[] = [];
		for (const item of parsed) {
			if (!item || typeof item !== "object" || Array.isArray(item)) continue;
			const record = item as Record<string, unknown>;
			if (
				typeof record.source !== "string" ||
				typeof record.target !== "string"
			) {
				continue;
			}
			const source = cleanVocabParaphraseText(record.source);
			const target = cleanVocabParaphraseText(record.target);
			if (
				source.length === 0 ||
				target.length === 0 ||
				source.length > VOCAB_PARAPHRASE_SIDE_MAX_LENGTH ||
				target.length > VOCAB_PARAPHRASE_SIDE_MAX_LENGTH
			) {
				continue;
			}
			const rawNote =
				typeof record.note === "string"
					? cleanVocabParaphraseText(record.note)
					: "";
			const note =
				rawNote.length > VOCAB_PARAPHRASE_NOTE_MAX_LENGTH
					? rawNote.slice(0, VOCAB_PARAPHRASE_NOTE_MAX_LENGTH).trim()
					: rawNote;
			if (note.length > 0) {
				candidates.push({ source, target, note });
			} else {
				candidates.push({ source, target });
			}
		}
		return normalizeVocabParaphrasePairs(candidates);
	} catch {
		return [];
	}
}

export type ParseVocabParaphrasePairsCellResult =
	| { ok: true; pairs: VocabParaphrasePair[] }
	| { ok: false; error: string };

function validateAndDeduplicatePairs(
	rawPairs: readonly { source: string; target: string; note?: string }[],
): ParseVocabParaphrasePairsCellResult {
	const seen = new Set<string>();
	const result: VocabParaphrasePair[] = [];

	for (const entry of rawPairs) {
		const source = cleanVocabParaphraseText(entry.source);
		const target = cleanVocabParaphraseText(entry.target);
		if (source.length === 0 || target.length === 0) {
			return {
				ok: false,
				error: "mỗi cặp paraphrase cần đủ cả hai vế nguồn và đích.",
			};
		}
		if (
			source.length > VOCAB_PARAPHRASE_SIDE_MAX_LENGTH ||
			target.length > VOCAB_PARAPHRASE_SIDE_MAX_LENGTH
		) {
			return {
				ok: false,
				error: `mỗi vế trong cặp paraphrase vượt quá ${VOCAB_PARAPHRASE_SIDE_MAX_LENGTH} ký tự.`,
			};
		}
		const sourceKey = source.toLocaleLowerCase("en");
		const targetKey = target.toLocaleLowerCase("en");
		if (sourceKey === targetKey) {
			return {
				ok: false,
				error: `cặp paraphrase "${source} ⇄ ${target}" không được trùng nhau hai vế.`,
			};
		}
		const note =
			typeof entry.note === "string"
				? cleanVocabParaphraseText(entry.note)
				: "";
		if (note.length > VOCAB_PARAPHRASE_NOTE_MAX_LENGTH) {
			return {
				ok: false,
				error: `ghi chú cặp paraphrase vượt quá ${VOCAB_PARAPHRASE_NOTE_MAX_LENGTH} ký tự.`,
			};
		}

		const pairKey = `${sourceKey}\u0000${targetKey}`;
		if (seen.has(pairKey)) continue;
		seen.add(pairKey);

		if (note.length > 0) {
			result.push({ source, target, note });
		} else {
			result.push({ source, target });
		}
	}

	if (result.length > VOCAB_PARAPHRASE_PAIRS_MAX_COUNT) {
		return {
			ok: false,
			error: `tối đa ${VOCAB_PARAPHRASE_PAIRS_MAX_COUNT} cặp paraphrase cho mỗi từ.`,
		};
	}

	return { ok: true, pairs: result };
}

/**
 * Parse và validate nội dung một ô CSV / XLSX của cột `Paraphrase Pairs`.
 * Hỗ trợ:
 * - JSON array: `[{"source":"rise","target":"climb","note":"Task 1"}]`
 * - Chuỗi phân cách `;` hoặc xuống dòng `\n`, mỗi cặp dùng `⇄`, `<=>`, `<->`, `=>`, hoặc `->`,
 *   tùy chọn ghi chú trong `[note]` ở cuối cặp.
 */
export function parseVocabParaphrasePairsCell(
	raw: string,
): ParseVocabParaphrasePairsCellResult {
	const trimmed = raw.trim();
	if (trimmed.length === 0) {
		return { ok: true, pairs: [] };
	}

	if (trimmed.startsWith("[")) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(trimmed);
		} catch {
			return {
				ok: false,
				error: "chuỗi JSON cột Paraphrase Pairs không hợp lệ.",
			};
		}
		if (!Array.isArray(parsed)) {
			return {
				ok: false,
				error: "cột Paraphrase Pairs dạng JSON phải là một mảng.",
			};
		}
		const extracted: { source: string; target: string; note?: string }[] = [];
		for (const item of parsed) {
			if (!item || typeof item !== "object" || Array.isArray(item)) {
				return {
					ok: false,
					error:
						"mỗi phần tử JSON trong cột Paraphrase Pairs phải là object { source, target, note? }.",
				};
			}
			const record = item as Record<string, unknown>;
			if (
				typeof record.source !== "string" ||
				typeof record.target !== "string"
			) {
				return {
					ok: false,
					error:
						"mỗi cặp JSON trong cột Paraphrase Pairs phải có chuỗi source và target.",
				};
			}
			if (
				record.note !== undefined &&
				record.note !== null &&
				typeof record.note !== "string"
			) {
				return {
					ok: false,
					error: "trường note trong cột Paraphrase Pairs phải là chuỗi.",
				};
			}
			extracted.push({
				source: record.source,
				target: record.target,
				note: typeof record.note === "string" ? record.note : undefined,
			});
		}
		return validateAndDeduplicatePairs(extracted);
	}

	const chunks = trimmed
		.split(/[;\r\n]+/)
		.map((part) => part.trim())
		.filter((part) => part.length > 0);

	const extracted: { source: string; target: string; note?: string }[] = [];
	for (const chunk of chunks) {
		let pairPart = chunk;
		let note: string | undefined;

		const noteMatch = PARAPHRASE_NOTE_SUFFIX_REGEX.exec(chunk);
		if (noteMatch) {
			pairPart = (noteMatch[1] ?? "").trim();
			note = noteMatch[2] ?? "";
		}

		const sides = pairPart.split(PARAPHRASE_OPERATOR_REGEX);
		if (sides.length !== 2) {
			return {
				ok: false,
				error: `cặp paraphrase "${chunk}" sai định dạng (dùng ⇄, <=>, <->, => hoặc ->).`,
			};
		}

		extracted.push({
			source: sides[0] ?? "",
			target: sides[1] ?? "",
			note,
		});
	}

	return validateAndDeduplicatePairs(extracted);
}

/**
 * Định dạng mảng cặp paraphrase thành chuỗi gọn để hiển thị preview hoặc xuất CSV.
 */
export function formatVocabParaphrasePairsText(
	pairs: readonly VocabParaphrasePair[] | null | undefined,
): string {
	if (!pairs || pairs.length === 0) return "";
	return pairs
		.map((pair) =>
			pair.note
				? `${pair.source} ⇄ ${pair.target} [${pair.note}]`
				: `${pair.source} ⇄ ${pair.target}`,
		)
		.join("; ");
}
