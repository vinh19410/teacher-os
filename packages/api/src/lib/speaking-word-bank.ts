export const ASSIGNMENT_WORD_BANK_MAX = 40;
export const ASSIGNMENT_WORD_BANK_ITEM_MAX = 200;

export interface SpeakingChunkToken {
	text: string;
	kind: "main" | "placeholder";
}

export interface ParsedSpeakingGuidance {
	chunks: string[];
	source: "structured" | "legacy" | "none";
	title: string;
	subtitle: string;
	visibleIntro: string;
	visibleNote: string;
	hiddenTeacherNotes: string[];
}

const KNOWN_HTML_TAGS = new Set([
	"p",
	"div",
	"br",
	"hr",
	"strong",
	"b",
	"em",
	"i",
	"u",
	"s",
	"ul",
	"ol",
	"li",
	"a",
	"code",
	"pre",
	"blockquote",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"table",
	"thead",
	"tbody",
	"tfoot",
	"tr",
	"th",
	"td",
	"span",
	"script",
	"style",
]);

const VOID_TAGS = new Set(["br", "hr"]);
const BLOCK_ELEMENT_TAGS = new Set([
	"p",
	"div",
	"ul",
	"ol",
	"li",
	"blockquote",
	"pre",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"table",
]);

const HTML_TAG_TOKEN_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g;
const WRAPPER_TAG_RE =
	/^(<([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>)([\s\S]*)(<\/\2\s*>)$/i;
const BR_RE = /<br\s*\/?>/gi;
const HEADING_TAG_RE = /^h[1-6]$/;
const LIST_TAG_RE = /^<(ul|ol)\b/i;
const LIST_ITEM_RE = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
const HR_BLOCK_RE = /^<hr\b/i;

export interface ExtractedInlineWordBank {
	chunks: string[];
	subtitle: string;
	visibleText: string;
}

const PLAIN_BULLET_LINE_RE = /^[-*•·–—]\s+\S/u;
const LEADING_BULLET_RE = /^(?:[-*•·–—]\s*)+/u;
const ANSWER_KEY_COLON_RE =
	/^(?:answer\s+key|đáp\s+án(?:\s+gợi\s+ý)?|hướng\s+dẫn\s+chấm|teacher(?:['’]s)?\s+note)\s*:(.*)$/isu;
const ANSWER_KEY_HEADING_RE =
	/^(?:answer\s+key|đáp\s+án(?:\s+gợi\s+ý)?|hướng\s+dẫn\s+chấm|teacher(?:['’]s)?\s+note)\s*:?\s*$/iu;
const STUDENT_SECTION_HEADER_RE =
	/^(?:hướng\s+dẫn|yêu\s+cầu|lưu\s+ý|instructions?|task|recording|câu\s+hỏi|questions?)\s*:/iu;
const WORD_BANK_HEADER_RE =
	/^(?:chunks?(?:\s+gợi\s+ý)?|suggested\s+chunks?|useful\s+(?:chunks?|phrases?|expressions?|vocabulary)|word\s+bank|vocab(?:ulary)?\s+bank|chunk\s+bank|phrase\s+bank|ngân\s+hàng\s+(?:từ(?:\s+vựng)?|cụm\s+từ)|cụm\s+từ(?:\s+gợi\s+ý)?|từ\s+vựng\s+gợi\s+ý|từ\s+gợi\s+ý)(?:\s*\(([^)]{1,80})\))?(?:\s*[:：—–]\s*(.*)|\s*)$/isu;

const CHUNK_SPLIT_RE = /\s*[·•∙|;]\s*/u;

const ENTITY_MAP: Record<string, string> = {
	"&nbsp;": " ",
	"&middot;": "·",
	"&bull;": "•",
	"&hellip;": "…",
	"&rsquo;": "'",
	"&lsquo;": "'",
	"&apos;": "'",
	"&quot;": '"',
	"&lt;": "<",
	"&gt;": ">",
	"&amp;": "&",
};

const ENTITY_RE =
	/&(?:nbsp|middot|bull|hellip|rsquo|lsquo|apos|quot|lt|gt|amp);|&#(\d+);|&#x([0-9a-f]+);/gi;

function decodeHtmlEntitiesForPlainText(text: string): string {
	return text.replace(ENTITY_RE, (full, dec?: string, hex?: string) => {
		const lower = full.toLowerCase();
		if (Object.hasOwn(ENTITY_MAP, lower)) {
			return ENTITY_MAP[lower] ?? full;
		}
		const codePoint =
			dec !== undefined
				? Number.parseInt(dec, 10)
				: hex !== undefined
					? Number.parseInt(hex, 16)
					: Number.NaN;
		if (
			Number.isInteger(codePoint) &&
			codePoint > 0 &&
			codePoint <= 0x10ffff &&
			!(codePoint >= 0xd800 && codePoint <= 0xdfff)
		) {
			return String.fromCodePoint(codePoint);
		}
		return full;
	});
}

function stripKnownHtmlTagsForPlainText(html: string): string {
	const withoutHidden = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ");
	let out = "";
	let pos = 0;
	for (const match of withoutHidden.matchAll(HTML_TAG_TOKEN_RE)) {
		const raw = match[0];
		const isClose = match[1] === "/";
		const tag = (match[2] ?? "").toLowerCase();
		out += withoutHidden.slice(pos, match.index);
		pos = match.index + raw.length;
		if (!KNOWN_HTML_TAGS.has(tag)) {
			out += raw;
			continue;
		}
		if (tag === "br" || tag === "hr") {
			out += "\n";
		} else if (isClose && BLOCK_ELEMENT_TAGS.has(tag)) {
			out += "\n";
		}
	}
	out += withoutHidden.slice(pos);
	return decodeHtmlEntitiesForPlainText(out)
		.replace(/[ \t]+/g, " ")
		.replace(/\s*\n+\s*/g, " ")
		.trim();
}

function hasKnownHtmlMarkup(text: string): boolean {
	for (const match of text.matchAll(HTML_TAG_TOKEN_RE)) {
		const tag = (match[2] ?? "").toLowerCase();
		if (KNOWN_HTML_TAGS.has(tag)) return true;
	}
	return false;
}

interface Segment {
	raw: string;
	plainText: string;
	tagName: string | null;
	isList: boolean;
	isHr: boolean;
	isHeading: boolean;
	isStandaloneLine: boolean;
}

function splitTopLevelHtmlBlocks(html: string): string[] {
	const blocks: string[] = [];
	let textBuf = "";
	let elemBuf: string | null = null;
	let rootTag = "";
	let depth = 0;
	let pos = 0;

	for (const token of html.matchAll(HTML_TAG_TOKEN_RE)) {
		const raw = token[0];
		const isClose = token[1] === "/";
		const name = (token[2] ?? "").toLowerCase();
		if (!KNOWN_HTML_TAGS.has(name)) continue;

		const standalone = !isClose && (VOID_TAGS.has(name) || /\/>$/.test(raw));
		const before = html.slice(pos, token.index);
		pos = token.index + raw.length;

		if (elemBuf === null) {
			if (!isClose && BLOCK_ELEMENT_TAGS.has(name) && !standalone) {
				if (textBuf + before !== "") {
					const combined = textBuf + before;
					if (combined.trim() !== "") blocks.push(combined);
				}
				textBuf = "";
				elemBuf = raw;
				rootTag = name;
				depth = 1;
			} else if (!isClose && name === "hr") {
				const combined = textBuf + before;
				if (combined.trim() !== "") blocks.push(combined);
				textBuf = "";
				blocks.push(raw);
			} else {
				textBuf += before + raw;
			}
		} else {
			elemBuf += before + raw;
			if (!standalone && name === rootTag) {
				depth += isClose ? -1 : 1;
				if (depth === 0) {
					blocks.push(elemBuf);
					elemBuf = null;
					rootTag = "";
				}
			}
		}
	}

	const tail = html.slice(pos);
	if (elemBuf !== null) {
		blocks.push(elemBuf + tail);
	} else {
		const combined = textBuf + tail;
		if (combined.trim() !== "") blocks.push(combined);
	}
	return blocks;
}

interface InlineOpenTag {
	name: string;
	openHtml: string;
}

function splitInnerHtmlByBrBalanced(
	inner: string,
): Array<{ html: string; plainText: string }> {
	const parts: string[] = [];
	let pos = 0;
	for (const br of inner.matchAll(BR_RE)) {
		parts.push(inner.slice(pos, br.index));
		pos = br.index + br[0].length;
	}
	parts.push(inner.slice(pos));

	if (parts.length <= 1) {
		return [{ html: inner, plainText: stripKnownHtmlTagsForPlainText(inner) }];
	}

	const result: Array<{ html: string; plainText: string }> = [];
	let activeStack: InlineOpenTag[] = [];

	for (const rawPart of parts) {
		const prefix = activeStack.map((t) => t.openHtml).join("");
		const nextStack = [...activeStack];

		for (const token of rawPart.matchAll(HTML_TAG_TOKEN_RE)) {
			const rawTag = token[0];
			const isClose = token[1] === "/";
			const tagName = (token[2] ?? "").toLowerCase();
			if (!KNOWN_HTML_TAGS.has(tagName) || VOID_TAGS.has(tagName)) continue;
			if (!isClose && !/\/>$/.test(rawTag)) {
				nextStack.push({ name: tagName, openHtml: rawTag });
			} else if (isClose) {
				for (let idx = nextStack.length - 1; idx >= 0; idx -= 1) {
					if (nextStack[idx]?.name === tagName) {
						nextStack.splice(idx, 1);
						break;
					}
				}
			}
		}

		const suffix = [...nextStack]
			.reverse()
			.map((t) => `</${t.name}>`)
			.join("");
		const balancedHtml = `${prefix}${rawPart}${suffix}`;
		result.push({
			html: balancedHtml,
			plainText: stripKnownHtmlTagsForPlainText(balancedHtml),
		});
		activeStack = nextStack;
	}

	return result;
}

interface HtmlBlockUnit {
	raw: string;
	openTag: string;
	closeTag: string;
	tagName: string | null;
	lines: Array<{ html: string; plainText: string }>;
}

function buildHtmlBlockUnits(html: string): HtmlBlockUnit[] {
	const topBlocks = splitTopLevelHtmlBlocks(html);
	return topBlocks.map((raw) => {
		const trimmed = raw.trim();
		const wrapper = WRAPPER_TAG_RE.exec(trimmed);
		const tagName = wrapper?.[2]?.toLowerCase() ?? null;
		if (
			wrapper &&
			(tagName === "p" || tagName === "div") &&
			BR_RE.test(wrapper[3] ?? "")
		) {
			BR_RE.lastIndex = 0;
			const lines = splitInnerHtmlByBrBalanced(wrapper[3] ?? "");
			return {
				raw,
				openTag: wrapper[1] ?? `<${tagName}>`,
				closeTag: wrapper[4] ?? `</${tagName}>`,
				tagName,
				lines,
			};
		}
		BR_RE.lastIndex = 0;
		return {
			raw,
			openTag: "",
			closeTag: "",
			tagName,
			lines: [{ html: raw, plainText: stripKnownHtmlTagsForPlainText(raw) }],
		};
	});
}

function flattenUnitsToSegments(units: HtmlBlockUnit[]): Array<{
	unitIndex: number;
	lineIndex: number;
	segment: Segment;
}> {
	const flat: Array<{
		unitIndex: number;
		lineIndex: number;
		segment: Segment;
	}> = [];
	for (let unitIndex = 0; unitIndex < units.length; unitIndex += 1) {
		const unit = units[unitIndex];
		if (!unit) continue;
		for (let lineIndex = 0; lineIndex < unit.lines.length; lineIndex += 1) {
			const line = unit.lines[lineIndex];
			if (!line) continue;
			const trimmedHtml = line.html.trim();
			const isSingleLineUnit = unit.lines.length === 1;
			flat.push({
				unitIndex,
				lineIndex,
				segment: {
					raw: line.html,
					plainText: line.plainText,
					tagName: isSingleLineUnit ? unit.tagName : null,
					isList: isSingleLineUnit && LIST_TAG_RE.test(trimmedHtml),
					isHr: isSingleLineUnit && HR_BLOCK_RE.test(trimmedHtml),
					isHeading:
						isSingleLineUnit &&
						unit.tagName !== null &&
						HEADING_TAG_RE.test(unit.tagName),
					isStandaloneLine: !isSingleLineUnit,
				},
			});
		}
	}
	return flat;
}

function normalizeTextForHeaderMatch(plainText: string): string {
	return plainText.trim().replace(LEADING_BULLET_RE, "").trim();
}

function classifyAnswerKeySegment(seg: Segment): "none" | "inline" | "section" {
	const normalized = normalizeTextForHeaderMatch(seg.plainText);
	if (!normalized) return "none";
	if (seg.isHeading) {
		return ANSWER_KEY_HEADING_RE.test(normalized) ||
			ANSWER_KEY_COLON_RE.test(normalized)
			? "section"
			: "none";
	}
	const colonMatch = ANSWER_KEY_COLON_RE.exec(normalized);
	if (!colonMatch) return "none";
	const tail = (colonMatch[1] ?? "").trim();
	return tail.length === 0 ? "section" : "inline";
}

function isSectionBoundarySegment(seg: Segment): boolean {
	if (seg.isHr) return true;
	if (seg.isHeading) return true;
	const normalized = normalizeTextForHeaderMatch(seg.plainText);
	if (!normalized) return false;
	if (WORD_BANK_HEADER_RE.test(normalized)) return true;
	if (STUDENT_SECTION_HEADER_RE.test(normalized)) return true;
	return false;
}

function filterSegmentsForAnswerKeys(
	segments: Segment[],
	hideTeacherAnswerKey: boolean,
): { kept: boolean[]; hiddenNotes: string[] } {
	const kept = new Array<boolean>(segments.length).fill(true);
	const hiddenNotes: string[] = [];
	if (!hideTeacherAnswerKey) {
		return { kept, hiddenNotes };
	}

	let i = 0;
	while (i < segments.length) {
		const seg = segments[i];
		if (!seg) {
			i += 1;
			continue;
		}
		const kind = classifyAnswerKeySegment(seg);
		if (kind === "none") {
			i += 1;
			continue;
		}

		kept[i] = false;
		if (seg.plainText) hiddenNotes.push(seg.plainText);

		if (kind === "inline") {
			const normalized = normalizeTextForHeaderMatch(seg.plainText);
			if (normalized.endsWith(":")) {
				const next = segments[i + 1];
				if (next?.isList) {
					kept[i + 1] = false;
					if (next.plainText) hiddenNotes.push(next.plainText);
					i += 2;
					continue;
				}
			}
			i += 1;
			continue;
		}

		let j = i + 1;
		while (j < segments.length) {
			const follower = segments[j];
			if (!follower) {
				j += 1;
				continue;
			}
			if (isSectionBoundarySegment(follower)) break;
			if (classifyAnswerKeySegment(follower) !== "none") break;
			kept[j] = false;
			if (follower.plainText) hiddenNotes.push(follower.plainText);
			j += 1;
		}
		i = j;
	}

	return { kept, hiddenNotes };
}

function cleanChunkItem(raw: string, isLast: boolean): string {
	let trimmed = raw.trim();
	if (isLast) {
		trimmed = trimmed.replace(/(?<!\.)\.$/, "").trim();
	}
	if (trimmed.length > ASSIGNMENT_WORD_BANK_ITEM_MAX) {
		trimmed = trimmed.slice(0, ASSIGNMENT_WORD_BANK_ITEM_MAX).trim();
	}
	return trimmed;
}

function splitChunksList(items: string[]): string[] {
	const cleaned: string[] = [];
	for (let idx = 0; idx < items.length; idx += 1) {
		const item = cleanChunkItem(items[idx] ?? "", idx === items.length - 1);
		if (item.length > 0) {
			cleaned.push(item);
		}
		if (cleaned.length >= ASSIGNMENT_WORD_BANK_MAX) break;
	}
	return cleaned;
}

function extractListItems(html: string): string[] {
	const items: string[] = [];
	for (const match of html.matchAll(LIST_ITEM_RE)) {
		const text = stripKnownHtmlTagsForPlainText(match[1] ?? "");
		if (text) items.push(text);
	}
	return items;
}

function extractLegacyWordBankFromKept(
	segments: Segment[],
	kept: boolean[],
): {
	chunks: string[];
	subtitle: string;
	consumedIndices: number[];
} | null {
	for (let i = 0; i < segments.length; i += 1) {
		if (!kept[i]) continue;
		const seg = segments[i];
		if (!seg) continue;
		const normalized = normalizeTextForHeaderMatch(seg.plainText);
		const headerMatch = WORD_BANK_HEADER_RE.exec(normalized);
		if (!headerMatch) continue;

		const subtitle = headerMatch[1]?.trim() || "Word Bank";
		const inlineBody = (headerMatch[2] ?? "").trim();

		if (inlineBody.length > 0) {
			const split = splitChunksList(inlineBody.split(CHUNK_SPLIT_RE));
			if (split.length >= 2) {
				return { chunks: split, subtitle, consumedIndices: [i] };
			}
			continue;
		}

		// Two-block format: header line/paragraph with empty tail followed by list or delimiter-separated block
		let nextIndex = -1;
		for (let j = i + 1; j < segments.length; j += 1) {
			if (!kept[j]) continue;
			if ((segments[j]?.plainText ?? "").trim() === "") continue;
			nextIndex = j;
			break;
		}
		if (nextIndex === -1) continue;
		const follower = segments[nextIndex];
		if (!follower) continue;

		if (follower.isList) {
			const listChunks = splitChunksList(extractListItems(follower.raw));
			if (listChunks.length >= 2) {
				return {
					chunks: listChunks,
					subtitle,
					consumedIndices: [i, nextIndex],
				};
			}
		} else {
			const bodyChunks = splitChunksList(
				follower.plainText.split(CHUNK_SPLIT_RE),
			);
			if (bodyChunks.length >= 2) {
				return {
					chunks: bodyChunks,
					subtitle,
					consumedIndices: [i, nextIndex],
				};
			}
			if (PLAIN_BULLET_LINE_RE.test(follower.plainText.trim())) {
				const bulletLines: string[] = [];
				const bulletIndices: number[] = [];
				for (let k = nextIndex; k < segments.length; k += 1) {
					if (!kept[k]) break;
					const candidateText = (segments[k]?.plainText ?? "").trim();
					if (!PLAIN_BULLET_LINE_RE.test(candidateText)) break;
					const cleanedLine = candidateText
						.replace(LEADING_BULLET_RE, "")
						.trim();
					if (cleanedLine) {
						bulletLines.push(cleanedLine);
						bulletIndices.push(k);
					}
				}
				const bulletChunks = splitChunksList(bulletLines);
				if (bulletChunks.length >= 2) {
					return {
						chunks: bulletChunks,
						subtitle,
						consumedIndices: [i, ...bulletIndices],
					};
				}
			}
		}
	}
	return null;
}

function rebuildHtmlFromUnits(
	original: string,
	units: HtmlBlockUnit[],
	flat: Array<{ unitIndex: number; lineIndex: number }>,
	kept: boolean[],
): string {
	if (kept.every(Boolean)) return original;

	const linesKeptByUnit = new Map<number, string[]>();
	const allUnitLinesKept = new Map<number, boolean>();

	for (let idx = 0; idx < units.length; idx += 1) {
		allUnitLinesKept.set(idx, true);
		linesKeptByUnit.set(idx, []);
	}

	for (let flatIdx = 0; flatIdx < flat.length; flatIdx += 1) {
		const meta = flat[flatIdx];
		if (!meta) continue;
		if (!kept[flatIdx]) {
			allUnitLinesKept.set(meta.unitIndex, false);
		} else {
			const unit = units[meta.unitIndex];
			const line = unit?.lines[meta.lineIndex];
			if (line) {
				linesKeptByUnit.get(meta.unitIndex)?.push(line.html);
			}
		}
	}

	const rebuiltBlocks: string[] = [];
	for (let unitIdx = 0; unitIdx < units.length; unitIdx += 1) {
		const unit = units[unitIdx];
		if (!unit) continue;
		if (allUnitLinesKept.get(unitIdx)) {
			rebuiltBlocks.push(unit.raw);
			continue;
		}
		const survivingLines = linesKeptByUnit.get(unitIdx) ?? [];
		if (survivingLines.length === 0) continue;
		if (unit.openTag && unit.closeTag) {
			rebuiltBlocks.push(
				`${unit.openTag}${survivingLines.join("<br>")}${unit.closeTag}`,
			);
		} else {
			rebuiltBlocks.push(survivingLines.join("<br>"));
		}
	}

	return rebuiltBlocks.join("");
}

function processGuidanceField(
	raw: string,
	options: {
		hideTeacherAnswerKey: boolean;
		extractWordBank: boolean;
	},
): {
	visible: string;
	hiddenTeacherNotes: string[];
	extracted: { chunks: string[]; subtitle: string } | null;
} {
	if (!raw) {
		return { visible: raw, hiddenTeacherNotes: [], extracted: null };
	}

	const isHtml = hasKnownHtmlMarkup(raw);
	if (!isHtml) {
		const rawLines = raw.split(/\r?\n/);
		const segments: Segment[] = rawLines.map((line) => ({
			raw: line,
			plainText: decodeHtmlEntitiesForPlainText(line).trim(),
			tagName: null,
			isList: false,
			isHr: false,
			isHeading: false,
			isStandaloneLine: true,
		}));
		const { kept, hiddenNotes } = filterSegmentsForAnswerKeys(
			segments,
			options.hideTeacherAnswerKey,
		);

		let extracted: { chunks: string[]; subtitle: string } | null = null;
		if (options.extractWordBank) {
			const found = extractLegacyWordBankFromKept(segments, kept);
			if (found) {
				for (const idx of found.consumedIndices) {
					kept[idx] = false;
				}
				extracted = { chunks: found.chunks, subtitle: found.subtitle };
			}
		}

		const visible = kept.every(Boolean)
			? raw
			: rawLines.filter((_, idx) => kept[idx]).join("\n");
		return { visible, hiddenTeacherNotes: hiddenNotes, extracted };
	}

	const units = buildHtmlBlockUnits(raw);
	const flat = flattenUnitsToSegments(units);
	const segments = flat.map((item) => item.segment);
	const { kept, hiddenNotes } = filterSegmentsForAnswerKeys(
		segments,
		options.hideTeacherAnswerKey,
	);

	let extracted: { chunks: string[]; subtitle: string } | null = null;
	if (options.extractWordBank) {
		const found = extractLegacyWordBankFromKept(segments, kept);
		if (found) {
			for (const idx of found.consumedIndices) {
				kept[idx] = false;
			}
			extracted = { chunks: found.chunks, subtitle: found.subtitle };
		}
	}

	const visible = rebuildHtmlFromUnits(raw, units, flat, kept);
	return { visible, hiddenTeacherNotes: hiddenNotes, extracted };
}

export function stripSpeakingAnswerKeyLines(text: string): string {
	return processGuidanceField(text, {
		hideTeacherAnswerKey: true,
		extractWordBank: false,
	}).visible;
}

function normalizeStructuredWordBank(
	wordBank: readonly string[] | null | undefined,
): string[] {
	if (!wordBank || wordBank.length === 0) return [];
	const out: string[] = [];
	for (const item of wordBank) {
		if (typeof item !== "string") continue;
		const trimmed = item.trim();
		if (!trimmed) continue;
		out.push(
			trimmed.length > ASSIGNMENT_WORD_BANK_ITEM_MAX
				? trimmed.slice(0, ASSIGNMENT_WORD_BANK_ITEM_MAX).trim()
				: trimmed,
		);
		if (out.length >= ASSIGNMENT_WORD_BANK_MAX) break;
	}
	return out;
}

export function parseSpeakingGuidance(input: {
	intro?: string | null;
	note?: string | null;
	wordBank?: readonly string[] | null;
	hideTeacherAnswerKey?: boolean;
}): ParsedSpeakingGuidance {
	const hideTeacherAnswerKey = input.hideTeacherAnswerKey ?? true;
	const structured = normalizeStructuredWordBank(input.wordBank);
	const hasStructured = structured.length > 0;

	const introResult = processGuidanceField(input.intro ?? "", {
		hideTeacherAnswerKey,
		extractWordBank: true,
	});
	const noteResult = processGuidanceField(input.note ?? "", {
		hideTeacherAnswerKey,
		extractWordBank: hasStructured || !introResult.extracted,
	});

	const hiddenTeacherNotes = [
		...introResult.hiddenTeacherNotes,
		...noteResult.hiddenTeacherNotes,
	];

	if (hasStructured) {
		return {
			chunks: structured,
			source: "structured",
			title: "Chunks gợi ý",
			subtitle: "Word Bank",
			visibleIntro: introResult.visible,
			visibleNote: noteResult.visible,
			hiddenTeacherNotes,
		};
	}

	const legacy = introResult.extracted ?? noteResult.extracted;
	if (legacy) {
		return {
			chunks: legacy.chunks,
			source: "legacy",
			title: "Chunks gợi ý",
			subtitle: legacy.subtitle,
			visibleIntro: introResult.visible,
			visibleNote: noteResult.visible,
			hiddenTeacherNotes,
		};
	}

	return {
		chunks: [],
		source: "none",
		title: "Chunks gợi ý",
		subtitle: "",
		visibleIntro: introResult.visible,
		visibleNote: noteResult.visible,
		hiddenTeacherNotes,
	};
}

export function extractInlineWordBank(
	text: string | null | undefined,
): ExtractedInlineWordBank {
	const raw = text ?? "";
	if (!raw) {
		return { chunks: [], subtitle: "", visibleText: raw };
	}
	const result = processGuidanceField(raw, {
		hideTeacherAnswerKey: false,
		extractWordBank: true,
	});
	if (!result.extracted) {
		return { chunks: [], subtitle: "", visibleText: raw };
	}
	return {
		chunks: result.extracted.chunks,
		subtitle: result.extracted.subtitle,
		visibleText: result.visible,
	};
}

const PLACEHOLDER_TOKEN_RE =
	/(?:…|\.{3}|\+\s*[\p{L}\p{N}_-]+(?:\s*\/\s*[\p{L}\p{N}_-]+)*(?:\s+(?:phrase|period|time|place|person|noun|verb|adj|adv|clause|sentence|number|amount|reason|activity|topic|hobby|country|city))?|(?<![\p{L}\p{N}])(?:s\.b\.|s\.th\.)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}_-])(?:sb|sth|V-ing|V-ed|V0|V1|V2|V3|N\/V-ing)(?![\p{L}\p{N}_-])|\[[^\]]+\]|<[^<>\s][^<>]*>|_{2,})/gu;

export function tokenizeSpeakingChunk(chunk: string): SpeakingChunkToken[] {
	if (!chunk) return [];
	const tokens: SpeakingChunkToken[] = [];
	const pushToken = (text: string, kind: "main" | "placeholder") => {
		if (!text) return;
		const last = tokens[tokens.length - 1];
		if (last && last.kind === kind) {
			last.text += text;
		} else {
			tokens.push({ text, kind });
		}
	};

	let pos = 0;
	for (const match of chunk.matchAll(PLACEHOLDER_TOKEN_RE)) {
		const idx = match.index ?? 0;
		if (idx > pos) {
			pushToken(chunk.slice(pos, idx), "main");
		}
		pushToken(match[0], "placeholder");
		pos = idx + match[0].length;
	}
	if (pos < chunk.length) {
		pushToken(chunk.slice(pos), "main");
	}
	return tokens;
}

export function splitWordBankInput(raw: string): string[] {
	if (!raw.trim()) return [];
	const segments = raw
		.split(/\r?\n|[·•∙|;]/u)
		.map((s) => s.trim())
		.filter(Boolean);
	return splitChunksList(segments);
}
