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
