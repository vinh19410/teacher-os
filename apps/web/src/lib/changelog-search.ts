export type ChangelogSearchCategory =
	| "added"
	| "changed"
	| "fixed"
	| "removed"
	| "other";

export interface ChangelogSearch {
	q?: string;
	type?: ChangelogSearchCategory;
	month?: string;
}

const VALID_SEARCH_CATEGORIES = new Set<string>([
	"added",
	"changed",
	"fixed",
	"removed",
	"other",
]);

const VALID_MONTH_RE = /^\d{4}-(?:0[1-9]|1[0-2])$/;
export const MAX_QUERY_LENGTH = 200;

export function validateChangelogSearch(
	input: Record<string, unknown>,
): ChangelogSearch {
	const rawQ = typeof input.q === "string" ? input.q.trim() : "";
	const q = rawQ.length > 0 ? rawQ.slice(0, MAX_QUERY_LENGTH) : undefined;

	const rawType = typeof input.type === "string" ? input.type : "";
	const type = VALID_SEARCH_CATEGORIES.has(rawType)
		? (rawType as ChangelogSearchCategory)
		: undefined;

	const rawMonth = typeof input.month === "string" ? input.month.trim() : "";
	const month = VALID_MONTH_RE.test(rawMonth) ? rawMonth : undefined;

	return { q, type, month };
}

export function buildChangelogSearchParams(
	next: ChangelogSearch,
): ChangelogSearch {
	const cleanQ = next.q?.trim();
	return {
		...(cleanQ ? { q: cleanQ.slice(0, MAX_QUERY_LENGTH) } : {}),
		...(next.type ? { type: next.type } : {}),
		...(next.month && VALID_MONTH_RE.test(next.month)
			? { month: next.month }
			: {}),
	};
}
