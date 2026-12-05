import { normalizeVi } from "@/lib/normalize-vi";

export type ChangelogCategory =
	| "added"
	| "changed"
	| "fixed"
	| "removed"
	| "other";

export type ChangelogCategoryFilter = "all" | ChangelogCategory;

export interface ChangelogItem {
	id: string;
	text: string;
	subItems: string[];
}

export interface ChangelogSection {
	category: ChangelogCategory;
	label: string;
	items: ChangelogItem[];
}

export interface ChangelogDayEntry {
	date: string;
	month: string;
	sections: ChangelogSection[];
	itemCount: number;
}

export type InlineToken =
	| { type: "text"; value: string }
	| { type: "code"; value: string }
	| { type: "bold"; children: InlineToken[] }
	| { type: "italic"; children: InlineToken[] }
	| { type: "issueRef"; value: string };

export const CHANGELOG_CATEGORY_FILTERS: ReadonlyArray<{
	id: ChangelogCategoryFilter;
	label: string;
}> = [
	{ id: "all", label: "Tất cả" },
	{ id: "added", label: "Tính năng mới" },
	{ id: "changed", label: "Thay đổi" },
	{ id: "fixed", label: "Sửa lỗi" },
	{ id: "removed", label: "Đã gỡ bỏ" },
	{ id: "other", label: "Hạ tầng & khác" },
];

const CATEGORY_ORDER: readonly ChangelogCategory[] = [
	"added",
	"changed",
	"fixed",
	"removed",
	"other",
];

const CORE_CATEGORY_LABELS: Record<
	Exclude<ChangelogCategory, "other">,
	string
> = {
	added: "Tính năng mới",
	changed: "Thay đổi",
	fixed: "Sửa lỗi",
	removed: "Đã gỡ bỏ",
};

function classifyHeading(rawHeading: string): {
	category: ChangelogCategory;
	label: string;
} {
	const clean = rawHeading.trim();
	const lower = clean.toLowerCase();
	if (lower === "added") {
		return { category: "added", label: CORE_CATEGORY_LABELS.added };
	}
	if (lower === "changed") {
		return { category: "changed", label: CORE_CATEGORY_LABELS.changed };
	}
	if (lower === "fixed") {
		return { category: "fixed", label: CORE_CATEGORY_LABELS.fixed };
	}
	if (lower === "removed") {
		return { category: "removed", label: CORE_CATEGORY_LABELS.removed };
	}
	if (lower === "ci/infra") {
		return { category: "other", label: "Hạ tầng" };
	}
	if (lower === "ci/infra & khác") {
		return { category: "other", label: "Hạ tầng & khác" };
	}
	if (lower === "docs") {
		return { category: "other", label: "Tài liệu" };
	}
	if (lower === "khác") {
		return { category: "other", label: "Khác" };
	}
	return { category: "other", label: clean || "Khác" };
}

const DATE_HEADING_RE = /^##\s+(\d{4}-\d{2}-\d{2})\s*$/;
const SECTION_HEADING_RE = /^###\s+(.+?)\s*$/;
const TOP_BULLET_RE = /^(?:\+-|-)\s+(.*)$/;
const SUB_BULLET_RE = /^\s+-\s+(.*)$/;
const HR_RE = /^---+\s*$/;

interface SectionAccumulator {
	category: ChangelogCategory;
	labels: Set<string>;
	items: ChangelogItem[];
}

export function parseChangelog(rawMarkdown: string): ChangelogDayEntry[] {
	const lines = rawMarkdown.split(/\r?\n/);
	const dayOrder: string[] = [];
	const sectionsByDate = new Map<
		string,
		Map<ChangelogCategory, SectionAccumulator>
	>();

	let currentDate: string | null = null;
	let currentCategory: ChangelogCategory | null = null;
	let currentItem: ChangelogItem | null = null;
	let itemSeq = 0;

	const ensureSection = (
		category: ChangelogCategory,
		label: string,
	): SectionAccumulator => {
		const dateMap = sectionsByDate.get(currentDate ?? "");
		if (!dateMap) {
			throw new Error("ensureSection called without an active date heading");
		}
		const existing = dateMap.get(category);
		if (existing) {
			existing.labels.add(label);
			return existing;
		}
		const acc: SectionAccumulator = {
			category,
			labels: new Set([label]),
			items: [],
		};
		dateMap.set(category, acc);
		return acc;
	};

	for (const line of lines) {
		const dateMatch = line.match(DATE_HEADING_RE);
		if (dateMatch?.[1]) {
			currentDate = dateMatch[1];
			currentCategory = null;
			currentItem = null;
			if (!sectionsByDate.has(currentDate)) {
				sectionsByDate.set(currentDate, new Map());
				dayOrder.push(currentDate);
			}
			continue;
		}

		// Skip dev preamble before the first ## YYYY-MM-DD heading.
		if (!currentDate) {
			continue;
		}

		if (HR_RE.test(line.trim())) {
			continue;
		}

		const sectionMatch = line.match(SECTION_HEADING_RE);
		if (sectionMatch?.[1]) {
			const { category, label } = classifyHeading(sectionMatch[1]);
			ensureSection(category, label);
			currentCategory = category;
			currentItem = null;
			continue;
		}

		const topBulletMatch = line.match(TOP_BULLET_RE);
		if (topBulletMatch) {
			const text = topBulletMatch[1].trim();
			if (!text) continue;
			const cat = currentCategory ?? "other";
			const section = ensureSection(
				cat,
				cat === "other" ? "Khác" : CORE_CATEGORY_LABELS[cat],
			);
			itemSeq += 1;
			const item: ChangelogItem = {
				id: `${currentDate}-${itemSeq}`,
				text,
				subItems: [],
			};
			section.items.push(item);
			currentItem = item;
			continue;
		}

		const subBulletMatch = line.match(SUB_BULLET_RE);
		if (subBulletMatch) {
			const subText = subBulletMatch[1].trim();
			if (!subText) continue;
			if (currentItem) {
				currentItem.subItems.push(subText);
			} else {
				const cat = currentCategory ?? "other";
				const section = ensureSection(
					cat,
					cat === "other" ? "Khác" : CORE_CATEGORY_LABELS[cat],
				);
				itemSeq += 1;
				const item: ChangelogItem = {
					id: `${currentDate}-${itemSeq}`,
					text: subText,
					subItems: [],
				};
				section.items.push(item);
				currentItem = item;
			}
			continue;
		}

		const trimmed = line.trim();
		if (trimmed.length > 0 && currentItem) {
			if (currentItem.subItems.length > 0) {
				const lastIdx = currentItem.subItems.length - 1;
				currentItem.subItems[lastIdx] =
					`${currentItem.subItems[lastIdx]} ${trimmed}`;
			} else {
				currentItem.text = `${currentItem.text} ${trimmed}`;
			}
		}
	}

	const entries: ChangelogDayEntry[] = [];
	for (const date of dayOrder) {
		const dateMap = sectionsByDate.get(date);
		if (!dateMap) continue;
		const sections: ChangelogSection[] = [];
		let itemCount = 0;
		for (const category of CATEGORY_ORDER) {
			const acc = dateMap.get(category);
			if (!acc || acc.items.length === 0) continue;
			const label =
				category === "other"
					? acc.labels.size === 1
						? (Array.from(acc.labels)[0] ?? "Hạ tầng & khác")
						: "Hạ tầng & khác"
					: CORE_CATEGORY_LABELS[category];
			sections.push({
				category,
				label,
				items: acc.items,
			});
			itemCount += acc.items.length;
		}
		if (sections.length === 0) continue;
		entries.push({
			date,
			month: date.slice(0, 7),
			sections,
			itemCount,
		});
	}
	return entries;
}

const SENTINEL_START = "\uE000";
const SENTINEL_END = "\uE001";
const SENTINEL_RE = /\uE000(\d+)\uE001/g;
const ISSUE_REF_RE = /(\(#\d+(?:,\s*#\d+)*\))/g;

type ProtectedToken =
	| { type: "code"; value: string }
	| { type: "text"; value: string };

function extractProtectedSpans(input: string): {
	masked: string;
	protectedTokens: ProtectedToken[];
} {
	const protectedTokens: ProtectedToken[] = [];
	let masked = "";
	let i = 0;

	const pushProtected = (token: ProtectedToken) => {
		const idx = protectedTokens.length;
		protectedTokens.push(token);
		masked += `${SENTINEL_START}${idx}${SENTINEL_END}`;
	};

	while (i < input.length) {
		const ch = input[i];

		if (ch === "`") {
			let openLen = 1;
			while (i + openLen < input.length && input[i + openLen] === "`") {
				openLen += 1;
			}
			let cursor = i + openLen;
			let closeIdx = -1;
			while (cursor < input.length) {
				if (input[cursor] === "`") {
					let runLen = 1;
					while (
						cursor + runLen < input.length &&
						input[cursor + runLen] === "`"
					) {
						runLen += 1;
					}
					if (runLen === openLen) {
						closeIdx = cursor;
						break;
					}
					cursor += runLen;
				} else {
					cursor += 1;
				}
			}

			if (closeIdx !== -1) {
				let inner = input.slice(i + openLen, closeIdx);
				if (
					inner.length >= 2 &&
					inner.startsWith(" ") &&
					inner.endsWith(" ") &&
					inner.trim().length > 0
				) {
					inner = inner.slice(1, -1);
				}
				pushProtected({ type: "code", value: inner });
				i = closeIdx + openLen;
				continue;
			}

			// Fail-safe: unclosed backtick run falls back to literal text.
			masked += input.slice(i, i + openLen);
			i += openLen;
			continue;
		}

		if (ch === "\\" && i + 1 < input.length) {
			const next = input[i + 1];
			if (next === "`" || next === "*" || next === "\\") {
				pushProtected({ type: "text", value: next });
				i += 2;
				continue;
			}
		}

		masked += ch;
		i += 1;
	}

	return { masked, protectedTokens };
}

function coalesceTextTokens(tokens: InlineToken[]): InlineToken[] {
	const merged: InlineToken[] = [];
	for (const token of tokens) {
		const prev = merged.at(-1);
		if (token.type === "text" && prev?.type === "text") {
			prev.value += token.value;
		} else {
			merged.push(token);
		}
	}
	return merged;
}

function restorePlainSegment(
	segment: string,
	protectedTokens: ProtectedToken[],
): InlineToken[] {
	const out: InlineToken[] = [];
	let lastIndex = 0;

	const emitTextWithRefs = (plain: string) => {
		if (!plain) return;
		const parts = plain.split(ISSUE_REF_RE);
		for (const part of parts) {
			if (!part) continue;
			if (/^\(#\d+(?:,\s*#\d+)*\)$/.test(part)) {
				out.push({ type: "issueRef", value: part });
			} else {
				out.push({ type: "text", value: part });
			}
		}
	};

	SENTINEL_RE.lastIndex = 0;
	for (const match of segment.matchAll(SENTINEL_RE)) {
		const matchIdx = match.index ?? 0;
		if (matchIdx > lastIndex) {
			emitTextWithRefs(segment.slice(lastIndex, matchIdx));
		}
		const tokenId = Number(match[1]);
		const protectedToken = protectedTokens[tokenId];
		if (protectedToken) {
			out.push({ ...protectedToken });
		}
		lastIndex = matchIdx + match[0].length;
	}
	if (lastIndex < segment.length) {
		emitTextWithRefs(segment.slice(lastIndex));
	}
	return out;
}

function findClosingDoubleAsterisk(input: string, from: number): number {
	let i = from;
	while (i < input.length - 1) {
		if (input[i] === "*" && input[i + 1] === "*") {
			if (i > from && !/\s/.test(input[i - 1] ?? "")) {
				return i;
			}
		}
		i += 1;
	}
	return -1;
}

function findClosingSingleAsterisk(input: string, from: number): number {
	let i = from;
	while (i < input.length) {
		if (input[i] === "*") {
			if (input[i + 1] === "*") {
				i += 2;
				continue;
			}
			if (i > from && !/\s/.test(input[i - 1] ?? "")) {
				return i;
			}
		}
		i += 1;
	}
	return -1;
}

function parseEmphasisAndRestore(
	input: string,
	protectedTokens: ProtectedToken[],
	allowBold: boolean,
): InlineToken[] {
	const out: InlineToken[] = [];
	let buffer = "";
	let i = 0;

	const flushBuffer = () => {
		if (!buffer) return;
		out.push(...restorePlainSegment(buffer, protectedTokens));
		buffer = "";
	};

	while (i < input.length) {
		if (allowBold && input[i] === "*" && input[i + 1] === "*") {
			const nextChar = input[i + 2];
			if (nextChar && !/\s/.test(nextChar)) {
				const closeIdx = findClosingDoubleAsterisk(input, i + 2);
				if (closeIdx !== -1) {
					flushBuffer();
					const inner = input.slice(i + 2, closeIdx);
					out.push({
						type: "bold",
						children: parseEmphasisAndRestore(inner, protectedTokens, false),
					});
					i = closeIdx + 2;
					continue;
				}
			}
			buffer += "**";
			i += 2;
			continue;
		}

		if (input[i] === "*" && input[i + 1] !== "*") {
			const nextChar = input[i + 1];
			if (nextChar && !/\s/.test(nextChar)) {
				const closeIdx = findClosingSingleAsterisk(input, i + 1);
				if (closeIdx !== -1) {
					flushBuffer();
					const inner = input.slice(i + 1, closeIdx);
					out.push({
						type: "italic",
						children: restorePlainSegment(inner, protectedTokens),
					});
					i = closeIdx + 1;
					continue;
				}
			}
		}

		buffer += input[i];
		i += 1;
	}

	flushBuffer();
	return coalesceTextTokens(out);
}

/**
 * Tokenize inline markdown thành cây token React-safe (không dùng HTML thô).
 */
export function tokenizeInlineMarkdown(text: string): InlineToken[] {
	if (!text) return [];
	const { masked, protectedTokens } = extractProtectedSpans(text);
	return parseEmphasisAndRestore(masked, protectedTokens, true);
}

export interface ChangelogFilterInput {
	q?: string;
	type?: ChangelogCategoryFilter;
	month?: string;
}

function itemMatchesTokens(item: ChangelogItem, tokens: string[]): boolean {
	if (tokens.length === 0) return true;
	const haystack = normalizeVi([item.text, ...item.subItems].join(" "));
	return tokens.every((token) => haystack.includes(token));
}

export function filterChangelogEntries(
	entries: ChangelogDayEntry[],
	filters: ChangelogFilterInput,
): ChangelogDayEntry[] {
	const typeFilter =
		filters.type && filters.type !== "all" ? filters.type : null;
	const monthFilter = filters.month?.trim() || null;
	const queryTokens = filters.q
		? normalizeVi(filters.q.trim()).split(/\s+/).filter(Boolean)
		: [];

	const result: ChangelogDayEntry[] = [];
	for (const entry of entries) {
		if (monthFilter && entry.month !== monthFilter) {
			continue;
		}
		const nextSections: ChangelogSection[] = [];
		let itemCount = 0;

		for (const section of entry.sections) {
			if (typeFilter && section.category !== typeFilter) {
				continue;
			}
			const matchedItems =
				queryTokens.length === 0
					? section.items
					: section.items.filter((item) =>
							itemMatchesTokens(item, queryTokens),
						);
			if (matchedItems.length > 0) {
				nextSections.push({
					...section,
					items: matchedItems,
				});
				itemCount += matchedItems.length;
			}
		}

		if (nextSections.length > 0) {
			result.push({
				...entry,
				sections: nextSections,
				itemCount,
			});
		}
	}

	return result;
}

export function countChangelogByCategory(
	entries: ChangelogDayEntry[],
	filters: Pick<ChangelogFilterInput, "q" | "month">,
): Record<ChangelogCategoryFilter, number> {
	const counts: Record<ChangelogCategoryFilter, number> = {
		all: 0,
		added: 0,
		changed: 0,
		fixed: 0,
		removed: 0,
		other: 0,
	};
	const filteredByQueryAndMonth = filterChangelogEntries(entries, {
		q: filters.q,
		month: filters.month,
		type: "all",
	});
	for (const entry of filteredByQueryAndMonth) {
		for (const section of entry.sections) {
			counts[section.category] += section.items.length;
			counts.all += section.items.length;
		}
	}
	return counts;
}

export function extractChangelogMonths(entries: ChangelogDayEntry[]): string[] {
	const seen = new Set<string>();
	for (const entry of entries) {
		if (/^\d{4}-\d{2}$/.test(entry.month)) {
			seen.add(entry.month);
		}
	}
	return Array.from(seen).sort((a, b) => b.localeCompare(a));
}

export function formatChangelogDate(dateIso: string): string {
	const parts = dateIso.split("-");
	if (parts.length !== 3) return dateIso;
	return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatChangelogMonth(monthIso: string): string {
	const parts = monthIso.split("-");
	if (parts.length !== 2) return monthIso;
	return `Tháng ${parts[1]}/${parts[0]}`;
}
