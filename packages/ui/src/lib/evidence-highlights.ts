import type {
	QuizExplanationRef,
	QuizExplanationRefSource,
} from "@teacher-os/api/contracts";
import type {
	PassageAstNode,
	ReadingAnnotation,
} from "@teacher-os/ui/lib/reading-annotations";

export interface ActiveEvidenceFocus {
	id: string;
	source: QuizExplanationRefSource;
	questionIndex: number;
	quote: string;
	scrollSeq: number;
}

export interface EvidenceHighlightTarget {
	id: string;
	questionIndex: number;
	questionNumber: number;
	quote: string;
	source: QuizExplanationRefSource;
	contextText?: string;
}

export interface ResolvedEvidenceSpan extends EvidenceHighlightTarget {
	start: number;
	end: number;
}

export interface EvidenceLeafSlice {
	start: number;
	end: number;
	text: string;
	annotation: ReadingAnnotation | null;
	isLastAnnotationSegment: boolean;
	evidences: ResolvedEvidenceSpan[];
	endingEvidences: ResolvedEvidenceSpan[];
}

export interface ExplanationHighlightSegment {
	text: string;
	ref?: QuizExplanationRef;
	refIndex?: number;
}

/** ID hợp lệ `[a-z0-9-]` tuyệt đối không chứa dấu hai chấm để an toàn CSS/dataset. */
export function evidenceSpanId(
	source: QuizExplanationRefSource,
	questionIndex: number,
	refIndex: number,
): string {
	return `ev-${source}-q${questionIndex}-r${refIndex}`;
}

export function findEvidenceElements(
	root: ParentNode | null | undefined,
	evidenceId: string,
): HTMLElement[] {
	if (!root || !evidenceId) return [];
	const nodes = root.querySelectorAll<HTMLElement>("[data-evidence-ids]");
	const matched: HTMLElement[] = [];
	for (const el of nodes) {
		const ids = el.dataset.evidenceIds?.split(/\s+/) ?? [];
		if (ids.includes(evidenceId)) {
			matched.push(el);
		}
	}
	return matched;
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	ndash: "\u2013",
	mdash: "\u2014",
	lsquo: "\u2018",
	rsquo: "\u2019",
	ldquo: "\u201c",
	rdquo: "\u201d",
	hellip: "\u2026",
	copy: "\u00a9",
	reg: "\u00ae",
	trade: "\u2122",
	deg: "\u00b0",
	times: "\u00d7",
	divide: "\u00f7",
	plusmn: "\u00b1",
	euro: "\u20ac",
	pound: "\u00a3",
	yen: "\u00a5",
	cent: "\u00a2",
	middot: "\u00b7",
	bull: "\u2022",
	sect: "\u00a7",
	para: "\u00b6",
	frac12: "\u00bd",
	frac14: "\u00bc",
	frac34: "\u00be",
};

function decodeHtmlEntityAt(
	text: string,
	index: number,
): { value: string; length: number } | null {
	if (text[index] !== "&") return null;
	const semi = text.indexOf(";", index + 1);
	if (semi === -1 || semi - index > 16) return null;
	const body = text.slice(index + 1, semi);
	if (body.startsWith("#")) {
		const isHex = body[1] === "x" || body[1] === "X";
		const numStr = isHex ? body.slice(2) : body.slice(1);
		if (!numStr) return null;
		if (isHex ? !/^[0-9a-f]+$/i.test(numStr) : !/^\d+$/.test(numStr)) {
			return null;
		}
		const code = Number.parseInt(numStr, isHex ? 16 : 10);
		if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return null;
		try {
			return { value: String.fromCodePoint(code), length: semi - index + 1 };
		} catch {
			return null;
		}
	}
	const mapped =
		NAMED_HTML_ENTITIES[body] ?? NAMED_HTML_ENTITIES[body.toLowerCase()];
	return mapped ? { value: mapped, length: semi - index + 1 } : null;
}

function normalizeChar(ch: string): string {
	switch (ch) {
		case "\u2018":
		case "\u2019":
		case "\u201a":
		case "\u201b":
		case "\u2032":
			return "'";
		case "\u201c":
		case "\u201d":
		case "\u201e":
		case "\u201f":
		case "\u2033":
			return '"';
		case "\u2010":
		case "\u2011":
		case "\u2012":
		case "\u2013":
		case "\u2014":
		case "\u2015":
		case "\u2212":
			return "-";
		case "\u2026":
			return "...";
		default:
			return ch.toLowerCase();
	}
}

interface NormalizedSourceMap {
	norm: string;
	rawStarts: number[];
	rawEnds: number[];
}

function buildNormalizedSourceMap(
	sourceText: string,
	blockBreakOffsets?: ReadonlySet<number>,
): NormalizedSourceMap {
	const chars: string[] = [];
	const rawStarts: number[] = [];
	const rawEnds: number[] = [];
	let pendingSpaceStart: number | null = null;
	let pendingSpaceEnd = 0;
	let spaceAfterDash = false;

	for (let i = 0; i < sourceText.length; i += 1) {
		if (
			blockBreakOffsets?.has(i) &&
			chars.length > 0 &&
			chars[chars.length - 1] !== "-" &&
			!spaceAfterDash &&
			pendingSpaceStart === null
		) {
			pendingSpaceStart = i;
			pendingSpaceEnd = i;
		}
		const decodedEntity =
			sourceText[i] === "&" ? decodeHtmlEntityAt(sourceText, i) : null;
		const rawStart = i;
		const rawEnd = decodedEntity ? i + decodedEntity.length : i + 1;
		const rawPiece = decodedEntity
			? decodedEntity.value
			: (sourceText[i] ?? "");
		if (decodedEntity) {
			i += decodedEntity.length - 1;
		}
		for (const pieceCh of rawPiece) {
			if (/\s/.test(pieceCh) || pieceCh === "\u00a0") {
				if (chars[chars.length - 1] === "-") {
					spaceAfterDash = true;
					continue;
				}
				if (chars.length > 0 && pendingSpaceStart === null) {
					pendingSpaceStart = rawStart;
				}
				pendingSpaceEnd = rawEnd;
				continue;
			}
			const mapped = normalizeChar(pieceCh);
			if (mapped === "-") {
				pendingSpaceStart = null;
				if (chars[chars.length - 1] === "-" && !spaceAfterDash) {
					rawEnds[rawEnds.length - 1] = rawEnd;
					continue;
				}
				spaceAfterDash = false;
				chars.push("-");
				rawStarts.push(rawStart);
				rawEnds.push(rawEnd);
				continue;
			}
			spaceAfterDash = false;
			if (pendingSpaceStart !== null) {
				chars.push(" ");
				rawStarts.push(pendingSpaceStart);
				rawEnds.push(pendingSpaceEnd);
				pendingSpaceStart = null;
			}
			for (let j = 0; j < mapped.length; j += 1) {
				chars.push(mapped[j] ?? "");
				rawStarts.push(rawStart);
				rawEnds.push(rawEnd);
			}
		}
	}

	return {
		norm: chars.join(""),
		rawStarts,
		rawEnds,
	};
}

function normalizeQuoteForSearch(rawQuote: string): string {
	let q = rawQuote.trim();
	for (let pass = 0; pass < 2; pass += 1) {
		if (
			(q.startsWith('"') && q.endsWith('"')) ||
			(q.startsWith("“") && q.endsWith("”")) ||
			(q.startsWith("'") && q.endsWith("'")) ||
			(q.startsWith("‘") && q.endsWith("’"))
		) {
			q = q.slice(1, -1).trim();
		}
	}
	return buildNormalizedSourceMap(q).norm.trim();
}

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;

function isWordChar(ch: string | undefined): boolean {
	return ch !== undefined && WORD_CHAR_RE.test(ch);
}

const GENERIC_SPEAKER_PREFIX_RE = /^(?:Speaker\s+\d+|[^:\n]{1,40}):\s*/i;

/**
 * Tạo các biến thể trích dẫn sau khi bỏ nhãn người nói đầu dòng
 * (hỗ trợ cả `Speaker 1: ...` lẫn `Speaker 1: Agent: ...`).
 */
export function stripLeadingSpeakerPrefixes(
	quote: string,
	speaker?: string | null,
): string[] {
	const variants: string[] = [];
	const pushUnique = (value: string) => {
		const trimmed = value.trim();
		if (trimmed.length > 0 && !variants.includes(trimmed)) {
			variants.push(trimmed);
		}
	};
	pushUnique(quote);
	let current = quote.trim();
	for (let pass = 0; pass < 2; pass += 1) {
		if (speaker?.trim()) {
			const escaped = speaker.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			const speakerRe = new RegExp(`^${escaped}:\\s*`, "i");
			if (speakerRe.test(current)) {
				current = current.replace(speakerRe, "").trim();
				pushUnique(current);
				continue;
			}
		}
		if (GENERIC_SPEAKER_PREFIX_RE.test(current)) {
			const stripped = current.replace(GENERIC_SPEAKER_PREFIX_RE, "").trim();
			if (stripped.length > 0 && stripped !== current) {
				current = stripped;
				pushUnique(current);
				continue;
			}
		}
		break;
	}
	return variants;
}

const CONTEXT_STOPWORDS = new Set([
	"the",
	"and",
	"for",
	"are",
	"was",
	"were",
	"been",
	"being",
	"have",
	"has",
	"had",
	"that",
	"this",
	"these",
	"those",
	"with",
	"from",
	"into",
	"about",
	"they",
	"them",
	"their",
	"there",
	"which",
	"what",
	"when",
	"where",
	"will",
	"would",
	"could",
	"should",
	"cua",
	"của",
	"cac",
	"các",
	"cho",
	"voi",
	"với",
	"trong",
	"duoc",
	"được",
	"cau",
	"câu",
	"dap",
	"đáp",
	"doan",
	"đoạn",
	"bai",
	"bài",
	"nhung",
	"những",
	"nhu",
	"như",
]);

const DISAMBIGUATION_WINDOW_CHARS = 240;
const CONTEXT_TOKEN_RE = /[\p{L}\p{M}\p{N}]+/gu;
const CONTEXT_WORD_CHAR_RE = /[\p{L}\p{M}\p{N}]/u;
const ASCII_ALPHA_RE = /^[a-z]+$/;

interface ContextWindowToken {
	token: string;
	dist: number;
	crossedSentence: boolean;
	crossedBlock: boolean;
}

function tokenizeContextList(text: string): string[] {
	const out: string[] = [];
	const matches = text.toLowerCase().match(CONTEXT_TOKEN_RE);
	if (!matches) return out;
	for (const token of matches) {
		if (token.length >= 3) out.push(token);
	}
	return out;
}

function stopwordWeight(token: string): number {
	return CONTEXT_STOPWORDS.has(token) ? 0.05 : 1.0;
}

function lightEnglishStem(token: string): string {
	if (token.length < 4 || !ASCII_ALPHA_RE.test(token)) return token;
	let stem = token;
	if (stem.endsWith("ies") && stem.length > 4) {
		stem = `${stem.slice(0, -3)}y`;
	} else if (/(?:sses|xes|ches|shes|zes)$/.test(stem) && stem.length > 4) {
		stem = stem.slice(0, -2);
	} else if (
		stem.endsWith("s") &&
		!/(?:ss|us|is)$/.test(stem) &&
		stem.length > 4
	) {
		stem = stem.slice(0, -1);
	}

	if (stem.endsWith("ying") && stem.length > 5) {
		stem = `${stem.slice(0, -4)}y`;
	} else if (stem.endsWith("ing") && stem.length > 5) {
		stem = stem.slice(0, -3);
		stem = collapseDoubledStopConsonant(stem);
	} else if (stem.endsWith("ied") && stem.length > 4) {
		stem = `${stem.slice(0, -3)}y`;
	} else if (stem.endsWith("ed") && stem.length > 4) {
		stem = stem.slice(0, -2);
		stem = collapseDoubledStopConsonant(stem);
	} else if (stem.endsWith("ically") && stem.length > 7) {
		stem = stem.slice(0, -4);
	} else if (stem.endsWith("ly") && stem.length > 5) {
		stem = stem.slice(0, -2);
	}

	if (stem.endsWith("e") && stem.length >= 5) {
		stem = stem.slice(0, -1);
	}
	return stem;
}

function collapseDoubledStopConsonant(stem: string): string {
	if (stem.length < 4) return stem;
	const last = stem[stem.length - 1];
	const prev = stem[stem.length - 2];
	if (
		last &&
		last === prev &&
		last !== "f" &&
		last !== "l" &&
		last !== "s" &&
		last !== "z"
	) {
		return stem.slice(0, -1);
	}
	return stem;
}

function tokenMatchQuality(a: string, b: string): number {
	if (a === b) return 1.0;
	const stemA = lightEnglishStem(a);
	const stemB = lightEnglishStem(b);
	if (stemA === stemB) return 0.85;
	if (ASCII_ALPHA_RE.test(stemA) && ASCII_ALPHA_RE.test(stemB)) {
		const minLen = Math.min(stemA.length, stemB.length);
		let sharedPrefix = 0;
		while (
			sharedPrefix < minLen &&
			stemA[sharedPrefix] === stemB[sharedPrefix]
		) {
			sharedPrefix += 1;
		}
		if (
			sharedPrefix >= 5 &&
			sharedPrefix / Math.max(a.length, b.length) >= 0.65
		) {
			return 0.5;
		}
	}
	return 0;
}

function isSentenceTerminator(
	text: string,
	index: number,
	breakSet?: ReadonlySet<number>,
): boolean {
	const ch = text[index];
	if (ch !== "." && ch !== "!" && ch !== "?") return false;
	const next = text[index + 1];
	return (
		next === undefined || /\s/.test(next) || breakSet?.has(index + 1) === true
	);
}

function scanWindowTokens(
	canonicalText: string,
	matchStart: number,
	matchEnd: number,
	breakSet?: ReadonlySet<number>,
): ContextWindowToken[] {
	const tokens: ContextWindowToken[] = [];

	// Quét bên trái: [max(0, matchStart - 240), matchStart)
	const leftLimit = Math.max(0, matchStart - DISAMBIGUATION_WINDOW_CHARS);
	let buf = "";
	let tokenEnd = matchStart;
	let crossedSentence = false;
	let crossedBlock = false;
	let tokenSentence = false;
	let tokenBlock = false;

	const flushLeft = () => {
		if (buf.length >= 3) {
			tokens.push({
				token: buf.toLowerCase(),
				dist: Math.max(0, matchStart - tokenEnd),
				crossedSentence: tokenSentence,
				crossedBlock: tokenBlock,
			});
		}
		buf = "";
	};

	for (let i = matchStart - 1; i >= leftLimit; i -= 1) {
		if (breakSet?.has(i + 1)) {
			flushLeft();
			crossedBlock = true;
			crossedSentence = true;
		}
		const ch = canonicalText[i] ?? "";
		if (ch === "\n") {
			flushLeft();
			crossedBlock = true;
			crossedSentence = true;
			continue;
		}
		if (CONTEXT_WORD_CHAR_RE.test(ch)) {
			if (buf.length === 0) {
				tokenEnd = i + 1;
				tokenSentence = crossedSentence;
				tokenBlock = crossedBlock;
			}
			buf = ch + buf;
			continue;
		}
		flushLeft();
		if (isSentenceTerminator(canonicalText, i, breakSet)) {
			crossedSentence = true;
		}
	}
	flushLeft();

	// Quét bên phải: [matchEnd, min(len, matchEnd + 240))
	const rightLimit = Math.min(
		canonicalText.length,
		matchEnd + DISAMBIGUATION_WINDOW_CHARS,
	);
	buf = "";
	let tokenStart = matchEnd;
	crossedSentence =
		matchEnd > matchStart &&
		isSentenceTerminator(canonicalText, matchEnd - 1, breakSet);
	crossedBlock = breakSet?.has(matchEnd) === true;

	const flushRight = () => {
		if (buf.length >= 3) {
			tokens.push({
				token: buf.toLowerCase(),
				dist: Math.max(0, tokenStart - matchEnd),
				crossedSentence: tokenSentence,
				crossedBlock: tokenBlock,
			});
		}
		buf = "";
	};

	for (let i = matchEnd; i < rightLimit; i += 1) {
		if (i > matchEnd && breakSet?.has(i)) {
			flushRight();
			crossedBlock = true;
			crossedSentence = true;
		}
		const ch = canonicalText[i] ?? "";
		if (ch === "\n") {
			flushRight();
			crossedBlock = true;
			crossedSentence = true;
			continue;
		}
		if (CONTEXT_WORD_CHAR_RE.test(ch)) {
			if (buf.length === 0) {
				tokenStart = i;
				tokenSentence = crossedSentence;
				tokenBlock = crossedBlock;
			}
			buf += ch;
			continue;
		}
		flushRight();
		if (isSentenceTerminator(canonicalText, i, breakSet)) {
			crossedSentence = true;
		}
	}
	flushRight();

	return tokens;
}

function boundaryFactor(tok: ContextWindowToken): number {
	if (tok.crossedBlock) return 0.25;
	if (tok.crossedSentence) return 0.5;
	return 1.0;
}

export function findBestQuoteMatch(
	canonicalText: string,
	quote: string,
	options: {
		blockBreakOffsets?: ReadonlySet<number> | readonly number[];
		contextText?: string;
		allowSpeakerPrefixStrip?: boolean;
		speaker?: string | null;
	} = {},
): { start: number; end: number } | null {
	if (!canonicalText || !quote.trim()) return null;
	const breakSet =
		options.blockBreakOffsets instanceof Set
			? options.blockBreakOffsets
			: Array.isArray(options.blockBreakOffsets)
				? new Set(options.blockBreakOffsets)
				: undefined;
	const map = buildNormalizedSourceMap(canonicalText, breakSet);

	const candidates = options.allowSpeakerPrefixStrip
		? stripLeadingSpeakerPrefixes(quote, options.speaker)
		: [quote.trim()];

	const matches: Array<{ start: number; end: number }> = [];
	for (const candidate of candidates) {
		const normQuote = normalizeQuoteForSearch(candidate);
		if (!normQuote) continue;
		let searchFrom = 0;
		while (searchFrom <= map.norm.length - normQuote.length) {
			const idx = map.norm.indexOf(normQuote, searchFrom);
			if (idx === -1) break;
			const before = idx > 0 ? map.norm[idx - 1] : undefined;
			const after =
				idx + normQuote.length < map.norm.length
					? map.norm[idx + normQuote.length]
					: undefined;
			const startsWord = isWordChar(normQuote[0]);
			const endsWord = isWordChar(normQuote[normQuote.length - 1]);
			if (
				(!startsWord || !isWordChar(before)) &&
				(!endsWord || !isWordChar(after))
			) {
				const rawStart = map.rawStarts[idx];
				const rawEnd = map.rawEnds[idx + normQuote.length - 1];
				if (
					rawStart !== undefined &&
					rawEnd !== undefined &&
					rawEnd > rawStart
				) {
					matches.push({ start: rawStart, end: rawEnd });
				}
			}
			searchFrom = idx + 1;
		}
		if (matches.length > 0) break;
	}

	const firstMatch = matches[0];
	if (!firstMatch) return null;
	if (matches.length === 1 || !options.contextText?.trim()) {
		return firstMatch;
	}

	const rawContextTokens = Array.from(
		new Set(tokenizeContextList(options.contextText)),
	);
	if (rawContextTokens.length === 0) return firstMatch;

	const quoteTokenSet = new Set(tokenizeContextList(quote));
	const filteredContextTokens = rawContextTokens.filter(
		(tok) => !quoteTokenSet.has(tok),
	);
	const contextTokens =
		filteredContextTokens.length > 0 ? filteredContextTokens : rawContextTokens;

	let bestMatch = firstMatch;
	let bestScore = 0;
	for (const m of matches) {
		const windowTokens = scanWindowTokens(
			canonicalText,
			m.start,
			m.end,
			breakSet,
		);
		let score = 0;
		for (const ct of contextTokens) {
			let bestForCt = 0;
			const sw = stopwordWeight(ct);
			for (const wt of windowTokens) {
				const quality = tokenMatchQuality(ct, wt.token);
				if (quality === 0) continue;
				const candidateScore =
					quality * sw * (1 / (1 + wt.dist / 40)) * boundaryFactor(wt);
				if (candidateScore > bestForCt) {
					bestForCt = candidateScore;
				}
			}
			score += bestForCt;
		}
		if (score > bestScore) {
			bestScore = score;
			bestMatch = m;
		}
	}
	return bestMatch;
}

/**
 * Khớp tất cả target và GIỮ nguyên các span chồng lấn/trùng nhau giữa nhiều câu hỏi
 * (RT-4), chỉ khử trùng exact `(questionIndex, start, end)`.
 */
export function resolveEvidenceSpans(
	canonicalText: string,
	targets: readonly EvidenceHighlightTarget[],
	options: {
		blockBreakOffsets?: ReadonlySet<number> | readonly number[];
		allowSpeakerPrefixStrip?: boolean;
		speaker?: string | null;
	} = {},
): ResolvedEvidenceSpan[] {
	if (!canonicalText || targets.length === 0) return [];
	const resolved: ResolvedEvidenceSpan[] = [];
	const seen = new Set<string>();

	for (const target of targets) {
		const matched = findBestQuoteMatch(canonicalText, target.quote, {
			blockBreakOffsets: options.blockBreakOffsets,
			contextText: target.contextText,
			allowSpeakerPrefixStrip: options.allowSpeakerPrefixStrip,
			speaker: options.speaker,
		});
		if (!matched) continue;
		const dedupKey = `${target.questionIndex}:${matched.start}:${matched.end}`;
		if (seen.has(dedupKey)) continue;
		seen.add(dedupKey);
		resolved.push({
			...target,
			start: matched.start,
			end: matched.end,
		});
	}

	resolved.sort(
		(a, b) =>
			a.start - b.start || a.end - b.end || a.questionIndex - b.questionIndex,
	);
	return resolved;
}

export function computeLastEvidenceEndById(
	nodes: readonly PassageAstNode[],
	spans: readonly ResolvedEvidenceSpan[],
): Map<string, number> {
	const lastEnds = new Map<string, number>();
	if (spans.length === 0) return lastEnds;

	const walk = (list: readonly PassageAstNode[]) => {
		for (const node of list) {
			if (node.kind === "text") {
				for (const span of spans) {
					if (span.end <= node.start) continue;
					if (span.start >= node.end) continue;
					const segEnd = Math.min(node.end, span.end);
					const prev = lastEnds.get(span.id) ?? -1;
					if (segEnd > prev) {
						lastEnds.set(span.id, segEnd);
					}
				}
			} else {
				walk(node.children);
			}
		}
	};
	walk(nodes);
	return lastEnds;
}

export function computeLastEvidenceEndByIdForRanges(
	ranges: ReadonlyArray<{ start: number; end: number }>,
	spans: readonly ResolvedEvidenceSpan[],
): Map<string, number> {
	const lastEnds = new Map<string, number>();
	if (spans.length === 0) return lastEnds;
	for (const range of ranges) {
		for (const span of spans) {
			if (span.end <= range.start || span.start >= range.end) continue;
			const segEnd = Math.min(range.end, span.end);
			const prev = lastEnds.get(span.id) ?? -1;
			if (segEnd > prev) {
				lastEnds.set(span.id, segEnd);
			}
		}
	}
	return lastEnds;
}

export function splitLeafWithAnnotationsAndEvidence(
	leaf: { start: number; end: number; text: string },
	annotations: readonly ReadingAnnotation[],
	evidences: readonly ResolvedEvidenceSpan[],
	lastAnnotationEnds: ReadonlyMap<string, number>,
	lastEvidenceEnds: ReadonlyMap<string, number>,
): EvidenceLeafSlice[] {
	if (leaf.start >= leaf.end) return [];
	const cuts = new Set<number>([leaf.start, leaf.end]);
	const overlappingAnns: ReadingAnnotation[] = [];
	const overlappingEvs: ResolvedEvidenceSpan[] = [];

	for (const ann of annotations) {
		if (ann.end <= leaf.start || ann.start >= leaf.end) continue;
		overlappingAnns.push(ann);
		cuts.add(Math.max(leaf.start, ann.start));
		cuts.add(Math.min(leaf.end, ann.end));
	}
	for (const ev of evidences) {
		if (ev.end <= leaf.start || ev.start >= leaf.end) continue;
		overlappingEvs.push(ev);
		cuts.add(Math.max(leaf.start, ev.start));
		cuts.add(Math.min(leaf.end, ev.end));
	}

	const sortedCuts = Array.from(cuts).sort((a, b) => a - b);
	const slices: EvidenceLeafSlice[] = [];

	for (let i = 0; i < sortedCuts.length - 1; i += 1) {
		const segStart = sortedCuts[i];
		const segEnd = sortedCuts[i + 1];
		if (segStart === undefined || segEnd === undefined || segEnd <= segStart) {
			continue;
		}

		const annotation =
			overlappingAnns.find(
				(ann) => ann.start <= segStart && ann.end >= segEnd,
			) ?? null;
		const segEvidences = overlappingEvs
			.filter((ev) => ev.start <= segStart && ev.end >= segEnd)
			.sort((a, b) => a.questionNumber - b.questionNumber || a.start - b.start);
		const endingEvidences = segEvidences.filter(
			(ev) => lastEvidenceEnds.get(ev.id) === segEnd,
		);

		slices.push({
			start: segStart,
			end: segEnd,
			text: leaf.text.slice(segStart - leaf.start, segEnd - leaf.start),
			annotation,
			isLastAnnotationSegment: annotation
				? lastAnnotationEnds.get(annotation.id) === segEnd
				: false,
			evidences: segEvidences,
			endingEvidences,
		});
	}

	return slices;
}

export function splitPlainTextWithEvidence(
	text: string,
	spans: readonly ResolvedEvidenceSpan[],
	baseOffset = 0,
	lastEvidenceEnds?: ReadonlyMap<string, number>,
): EvidenceLeafSlice[] {
	const leaf = {
		start: baseOffset,
		end: baseOffset + text.length,
		text,
	};
	const effectiveLastEnds =
		lastEvidenceEnds ??
		new Map(spans.map((span) => [span.id, Math.min(leaf.end, span.end)]));
	return splitLeafWithAnnotationsAndEvidence(
		leaf,
		[],
		spans,
		new Map(),
		effectiveLastEnds,
	);
}

/**
 * Tìm vị trí cụm từ tiếng Anh được `refs` trích dẫn ngay trong lời giải thích
 * tiếng Việt (dùng cùng chuẩn hóa `buildNormalizedSourceMap` để khớp đối xứng)
 * và tách thành React text segments an toàn.
 */
export function splitExplanationWithRefHighlights(
	explanation: string,
	refs: readonly QuizExplanationRef[],
): ExplanationHighlightSegment[] {
	if (!explanation || refs.length === 0) {
		return explanation ? [{ text: explanation }] : [];
	}

	const ranked = refs
		.map((ref, refIndex) => ({ ref, refIndex }))
		.sort((a, b) => b.ref.quote.length - a.ref.quote.length);

	const intervals: Array<{
		start: number;
		end: number;
		ref: QuizExplanationRef;
		refIndex: number;
	}> = [];

	for (const { ref, refIndex } of ranked) {
		const matched = findBestQuoteMatch(explanation, ref.quote);
		if (!matched) continue;
		const overlaps = intervals.some(
			(item) => matched.start < item.end && matched.end > item.start,
		);
		if (overlaps) continue;
		intervals.push({
			start: matched.start,
			end: matched.end,
			ref,
			refIndex,
		});
	}

	if (intervals.length === 0) {
		return [{ text: explanation }];
	}

	intervals.sort((a, b) => a.start - b.start);
	const out: ExplanationHighlightSegment[] = [];
	let cursor = 0;
	for (const item of intervals) {
		if (item.start > cursor) {
			out.push({ text: explanation.slice(cursor, item.start) });
		}
		out.push({
			text: explanation.slice(item.start, item.end),
			ref: item.ref,
			refIndex: item.refIndex,
		});
		cursor = item.end;
	}
	if (cursor < explanation.length) {
		out.push({ text: explanation.slice(cursor) });
	}
	return out;
}

export function buildAttemptEvidenceTargets(
	questions: ReadonlyArray<{
		stem: string;
		explanation?: string;
		explanationRefs?: readonly QuizExplanationRef[];
	}>,
): {
	passageTargets: EvidenceHighlightTarget[];
	transcriptTargets: EvidenceHighlightTarget[];
	questionTargetsByIndex: Map<number, EvidenceHighlightTarget[]>;
} {
	const passageTargets: EvidenceHighlightTarget[] = [];
	const transcriptTargets: EvidenceHighlightTarget[] = [];
	const questionTargetsByIndex = new Map<number, EvidenceHighlightTarget[]>();

	questions.forEach((question, questionIndex) => {
		const refs = question.explanationRefs;
		if (!refs || refs.length === 0) return;
		const contextText = `${question.stem} ${question.explanation ?? ""}`.trim();
		const questionNumber = questionIndex + 1;

		refs.forEach((ref, refIndex) => {
			const target: EvidenceHighlightTarget = {
				id: evidenceSpanId(ref.source, questionIndex, refIndex),
				questionIndex,
				questionNumber,
				quote: ref.quote,
				source: ref.source,
				contextText,
			};
			if (ref.source === "passage") {
				passageTargets.push(target);
			} else if (ref.source === "transcript") {
				transcriptTargets.push(target);
			} else {
				const list = questionTargetsByIndex.get(questionIndex) ?? [];
				list.push(target);
				questionTargetsByIndex.set(questionIndex, list);
			}
		});
	});

	return { passageTargets, transcriptTargets, questionTargetsByIndex };
}

function openExplanationDetails(
	container: ParentNode,
	questionIndex: number,
): void {
	const allDetails = Array.from(
		container.querySelectorAll<HTMLDetailsElement>(
			'details[data-testid="quiz-review-explanation"]',
		),
	);
	const matched = allDetails.find((details) => {
		const attr = details.dataset.explanationQuestions;
		if (!attr) return false;
		return attr.split(",").includes(String(questionIndex));
	});
	const targetDetails = matched ?? allDetails[0];
	if (targetDetails) {
		targetDetails.open = true;
	}
}

/**
 * Mở disclosure giải thích & cuộn tới đúng câu hỏi khi người dùng bấm badge
 * `Câu N` ở bài đọc / transcript / đề, hỗ trợ cả câu thường, cụm `mcq_many`
 * và câu gắn trong `QuizInlineInstruction`.
 */
export function openAndScrollToQuestionReview(
	questionIndex: number,
	scrollToQuestion: (questionIndex: number) => void,
	doc: Document | null | undefined = typeof document !== "undefined"
		? document
		: undefined,
): void {
	if (!doc) return;

	// 1. Ưu tiên câu gắn trong QuizInlineInstruction (disclosure nằm tách biệt ở cuối nhóm)
	const inlineRow = doc.querySelector<HTMLElement>(
		`[data-inline-review-q="${questionIndex}"]`,
	);
	if (inlineRow) {
		const outerInlineDetails = inlineRow.closest<HTMLDetailsElement>(
			'details[data-testid="quiz-inline-review-details"]',
		);
		if (outerInlineDetails) {
			outerInlineDetails.open = true;
		}
		openExplanationDetails(inlineRow, questionIndex);
		inlineRow.scrollIntoView?.({ behavior: "smooth", block: "center" });
		inlineRow.focus?.({ preventScroll: true });
		return;
	}

	// 2. Câu thường hoặc cụm QuizMcqManyCard
	let hostFieldset = doc.querySelector<HTMLElement>(
		`fieldset[data-question="${questionIndex}"]`,
	);
	if (!hostFieldset) {
		const groupFieldsets = Array.from(
			doc.querySelectorAll<HTMLElement>("fieldset[data-questions]"),
		);
		hostFieldset =
			groupFieldsets.find((el) =>
				el.dataset.questions?.split(",").includes(String(questionIndex)),
			) ?? null;
	}

	if (hostFieldset) {
		openExplanationDetails(hostFieldset, questionIndex);
	}

	scrollToQuestion(questionIndex);
	if (
		hostFieldset &&
		!doc.querySelector(`fieldset[data-question="${questionIndex}"]`)
	) {
		hostFieldset.scrollIntoView?.({ behavior: "smooth", block: "center" });
		hostFieldset.focus?.({ preventScroll: true });
	}
}
