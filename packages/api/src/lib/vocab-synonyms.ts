export const VOCAB_SYNONYMS_MAX_COUNT = 10;
export const VOCAB_SYNONYM_MAX_LENGTH = 100;

/**
 * Chuẩn hoá một danh sách từ đồng nghĩa:
 * - trim và gộp khoảng trắng thừa
 * - loại bỏ chuỗi rỗng
 * - khử trùng không phân biệt hoa/thường (giữ nguyên dạng chữ ở lần xuất hiện đầu)
 * - giới hạn tối đa `maxCount` mục
 */
export function normalizeVocabSynonyms(
	raw: readonly string[] | null | undefined,
	maxCount = VOCAB_SYNONYMS_MAX_COUNT,
): string[] {
	if (!raw || raw.length === 0) return [];
	const seen = new Set<string>();
	const result: string[] = [];
	for (const entry of raw) {
		if (typeof entry !== "string") continue;
		const cleaned = entry.trim().replace(/\s+/g, " ");
		if (cleaned.length === 0) continue;
		const key = cleaned.toLocaleLowerCase("en");
		if (seen.has(key)) continue;
		seen.add(key);
		result.push(cleaned);
		if (result.length >= maxCount) break;
	}
	return result;
}

/**
 * Tách chuỗi nhập tự do hoặc ô CSV (phân cách bằng `,` hoặc `;`) thành mảng
 * từ đồng nghĩa đã chuẩn hoá (giữ tối đa `maxCount` nếu truyền, mặc định không cắt
 * để caller/CSV parser tự báo lỗi khi vượt giới hạn).
 */
export function splitVocabSynonymsText(raw: string): string[] {
	if (!raw || raw.trim().length === 0) return [];
	const parts = raw
		.split(/[;,]+/)
		.map((part) => part.trim().replace(/\s+/g, " "))
		.filter((part) => part.length > 0);
	const seen = new Set<string>();
	const result: string[] = [];
	for (const item of parts) {
		const key = item.toLocaleLowerCase("en");
		if (seen.has(key)) continue;
		seen.add(key);
		result.push(item);
	}
	return result;
}

/**
 * Parse chuỗi người dùng nhập thành danh sách tối đa `VOCAB_SYNONYMS_MAX_COUNT`
 * (bỏ mục vượt `VOCAB_SYNONYM_MAX_LENGTH` hoặc để validator kiểm tra).
 */
export function parseVocabSynonymsText(raw: string): string[] {
	return normalizeVocabSynonyms(splitVocabSynonymsText(raw));
}

/**
 * Chuyển mảng từ đồng nghĩa sang JSON text lưu cột `vocab_word.synonyms`.
 * Trả `null` khi rỗng để tiết kiệm dung lượng DB.
 */
export function serializeVocabSynonyms(
	list: readonly string[] | null | undefined,
): string | null {
	const normalized = normalizeVocabSynonyms(list);
	return normalized.length > 0 ? JSON.stringify(normalized) : null;
}

/**
 * Đọc an toàn chuỗi JSON từ cột `vocab_word.synonyms`.
 */
export function deserializeVocabSynonyms(
	raw: string | null | undefined,
): string[] {
	if (!raw || raw.trim().length === 0) return [];
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return [];
		return normalizeVocabSynonyms(
			parsed.filter((item): item is string => typeof item === "string"),
		);
	} catch {
		return [];
	}
}
