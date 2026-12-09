import {
	QUIZ_EXPLANATION_REF_QUOTE_MAX,
	QUIZ_EXPLANATION_REFS_MAX,
	type QuizExplanationRef,
	type QuizExplanationRefSource,
} from "@teacher-os/api/contracts";
import { AUTO_GRADABLE_SKILLS } from "@teacher-os/api/lib/ielts-band";
import type { GeneratedQuestionExplanation } from "./generator";
import type { ExplanationPartSource } from "./service";

const NAMED_HTML_ENTITIES: Record<string, string> = {
	nbsp: "\u00a0",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	amp: "&",
	rsquo: "\u2019",
	lsquo: "\u2018",
	rdquo: "\u201d",
	ldquo: "\u201c",
	mdash: "\u2014",
	ndash: "\u2013",
	hellip: "\u2026",
	copy: "\u00a9",
	reg: "\u00ae",
	trade: "\u2122",
	times: "\u00d7",
	divide: "\u00f7",
	plusmn: "\u00b1",
	deg: "\u00b0",
	bull: "\u2022",
	middot: "\u00b7",
	laquo: "\u00ab",
	raquo: "\u00bb",
	prime: "\u2032",
	Prime: "\u2033",
	minus: "\u2212",
	ensp: "\u2002",
	emsp: "\u2003",
	thinsp: "\u2009",
};

const TABLE_STEM_PATTERN = /^\[table\]\s*r(\d+)\s*c(\d+):\s*([^/]*)\/(.*)$/s;

const URL_SCHEME_OR_WWW_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
const KNOWN_DOMAIN_TLDS =
	"com|org|net|edu|gov|io|co|uk|vn|info|biz|me|ai|xyz|app|dev|site|online|club|edu\\.vn|com\\.vn|co\\.uk";
const BARE_DOMAIN_RE = new RegExp(
	`(?:^|[\\s(\\[{"'“‘])([a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.(?:${KNOWN_DOMAIN_TLDS})(?:/[^\\s)"'”’\\]]*)?)(?=$|[\\s),.;:!?"'”’\\]])`,
	"gi",
);

const ALLOWED_PASSAGE_SKILLS = new Set<string>(
	AUTO_GRADABLE_SKILLS.filter((skill) => skill !== "listening"),
);

export function decodeHtmlEntities(input: string): string {
	if (!input.includes("&")) return input;
	return input.replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]+);/gi, (full, entity) => {
		if (entity.startsWith("#")) {
			const isHex = entity[1]?.toLowerCase() === "x";
			const numStr = isHex ? entity.slice(2) : entity.slice(1);
			const code = Number.parseInt(numStr, isHex ? 16 : 10);
			if (
				!Number.isFinite(code) ||
				code <= 0 ||
				code > 0x10ffff ||
				(code >= 0xd800 && code <= 0xdfff)
			) {
				return full;
			}
			try {
				return String.fromCodePoint(code);
			} catch {
				return full;
			}
		}
		const mapped =
			NAMED_HTML_ENTITIES[entity] ?? NAMED_HTML_ENTITIES[entity.toLowerCase()];
		return mapped ?? full;
	});
}

/**
 * Trích xuất văn bản thuần nhất quán trên cả Cloudflare Workers lẫn Node:
 * chuyển ranh giới block HTML thành xuống dòng / khoảng trắng giữa các ô bảng,
 * xóa tag HTML và giải mã đầy đủ named + numeric entities.
 */
export function extractCanonicalPlainText(raw: string): string {
	if (!raw) return "";
	let normalized = raw.replace(/\r\n?/g, "\n");
	// Giữa hai ô bảng `</td><td>` / `</th><th>` đặt khoảng trắng để không dính chữ.
	normalized = normalized.replace(/<\/t[dh]>\s*<t[dh][^>]*>/gi, " ");
	normalized = normalized
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(
			/<\/(?:p|div|li|tr|h[1-6]|blockquote|section|article|table|ul|ol)>/gi,
			"\n",
		)
		.replace(/<\/t[dh]>/gi, "\n");
	normalized = normalized.replace(/<[^>]+>/g, "");
	normalized = decodeHtmlEntities(normalized);
	normalized = normalized
		.replace(/\u00a0/g, " ")
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n[ \t]+/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
	return normalized;
}

export function containsForbiddenUrlOrDomain(text: string): boolean {
	if (!text) return false;
	URL_SCHEME_OR_WWW_RE.lastIndex = 0;
	if (URL_SCHEME_OR_WWW_RE.test(text)) return true;
	BARE_DOMAIN_RE.lastIndex = 0;
	return BARE_DOMAIN_RE.test(text);
}

/**
 * Làm sạch chuỗi giải thích AI trước khi lưu/đọc cache chia sẻ xuyên org:
 * - Gỡ bỏ <script>/<style> và mọi HTML tags để ngăn injection qua `<RichTextBody>`.
 * - Loại bỏ URL và tên miền ngoài.
 */
export function sanitizeExplanationText(raw: string, maxLength = 2000): string {
	if (typeof raw !== "string") return "";
	let text = raw
		.replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
		.replace(/<\/?[a-z!][^>]*>/gi, " ");
	text = decodeHtmlEntities(text);
	// Gỡ thêm một lượt sau decode để chặn payload dạng &lt;script&gt;/&lt;a&gt;,
	// dùng /<\/?[a-z!][^>]*>/gi để giữ các biểu thức toán học như `5 < 10 > 2`.
	text = text
		.replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
		.replace(/<\/?[a-z!][^>]*>/gi, " ");
	text = text.replace(URL_SCHEME_OR_WWW_RE, " ");
	text = text.replace(BARE_DOMAIN_RE, (full, domain) => {
		const idx = full.indexOf(domain);
		const prefix = idx > 0 ? full.slice(0, idx) : "";
		return `${prefix} `;
	});
	return text
		.replace(/\u00a0/g, " ")
		.replace(/[ \t]{2,}/g, " ")
		.replace(/ +([,.;:!?])/g, "$1")
		.replace(/\n{3,}/g, "\n\n")
		.trim()
		.slice(0, maxLength);
}

interface NormalizedSourceMap {
	norm: string;
	rawStarts: number[];
	rawEnds: number[];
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

function buildNormalizedSourceMap(sourceText: string): NormalizedSourceMap {
	const chars: string[] = [];
	const rawStarts: number[] = [];
	const rawEnds: number[] = [];
	let pendingSpaceStart: number | null = null;
	let pendingSpaceEnd = 0;
	let spaceAfterDash = false;

	for (let i = 0; i < sourceText.length; i += 1) {
		const ch = sourceText[i] ?? "";
		if (/\s/.test(ch) || ch === "\u00a0") {
			if (chars[chars.length - 1] === "-") {
				spaceAfterDash = true;
				continue;
			}
			if (chars.length > 0 && pendingSpaceStart === null) {
				pendingSpaceStart = i;
			}
			pendingSpaceEnd = i + 1;
			continue;
		}
		const mapped = normalizeChar(ch);
		if (mapped === "-") {
			pendingSpaceStart = null;
			if (chars[chars.length - 1] === "-" && !spaceAfterDash) {
				rawEnds[rawEnds.length - 1] = i + 1;
				continue;
			}
			spaceAfterDash = false;
			chars.push("-");
			rawStarts.push(i);
			rawEnds.push(i + 1);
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
			rawStarts.push(i);
			rawEnds.push(i + 1);
		}
	}

	return {
		norm: chars.join(""),
		rawStarts,
		rawEnds,
	};
}

function normalizeQuoteForSearch(rawQuote: string): string {
	let q = decodeHtmlEntities(rawQuote).trim();
	// Bỏ dấu ngoặc kép bọc ngoài nếu AI bọc quote thêm lần nữa.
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

/**
 * Khớp trích dẫn `quote` trong `sourceText` không phân biệt hoa thường,
 * smart quotes/dashes và whitespace, đồng thời snap về đúng substring nguyên bản.
 */
export function findGroundedQuote(
	quote: string,
	sourceText: string,
	options: { minChars?: number } = {},
): string | null {
	if (!quote || !sourceText) return null;
	const decodedQuote = decodeHtmlEntities(quote).trim();
	if (!decodedQuote || decodedQuote.length > QUIZ_EXPLANATION_REF_QUOTE_MAX) {
		return null;
	}
	if (
		/<[^>]+>/.test(decodedQuote) ||
		containsForbiddenUrlOrDomain(decodedQuote)
	) {
		return null;
	}

	const normQuote = normalizeQuoteForSearch(decodedQuote);
	const minChars = options.minChars ?? 3;
	const alphaCount = normQuote.replace(/[^\p{L}\p{N}]/gu, "").length;
	if (normQuote.length < minChars || alphaCount < minChars) {
		return null;
	}

	const { norm, rawStarts, rawEnds } = buildNormalizedSourceMap(sourceText);
	let searchFrom = 0;
	while (searchFrom <= norm.length - normQuote.length) {
		const idx = norm.indexOf(normQuote, searchFrom);
		if (idx === -1) break;
		const before = idx > 0 ? norm[idx - 1] : undefined;
		const after =
			idx + normQuote.length < norm.length
				? norm[idx + normQuote.length]
				: undefined;
		const startsWord = isWordChar(normQuote[0]);
		const endsWord = isWordChar(normQuote[normQuote.length - 1]);
		if (
			(!startsWord || !isWordChar(before)) &&
			(!endsWord || !isWordChar(after))
		) {
			const rawStart = rawStarts[idx];
			const rawEnd = rawEnds[idx + normQuote.length - 1];
			if (rawStart !== undefined && rawEnd !== undefined && rawEnd > rawStart) {
				const snapped = sourceText.slice(rawStart, rawEnd).trim();
				if (
					snapped.length > 0 &&
					snapped.length <= QUIZ_EXPLANATION_REF_QUOTE_MAX
				) {
					return snapped;
				}
			}
		}
		searchFrom = idx + 1;
	}
	return null;
}

export function parseTableStemForGrounding(stem: string): string[] {
	const match = TABLE_STEM_PATTERN.exec(stem.trim());
	if (!match) return [stem];
	const rowTitle = extractCanonicalPlainText(match[3] ?? "");
	const colTitle = extractCanonicalPlainText(match[4] ?? "");
	const parts = [rowTitle, colTitle].filter((item) => item.length > 0);
	return parts.length > 0 ? parts : [];
}

function matchInSegments(
	quote: string,
	segments: readonly string[],
	minChars: number,
): string | null {
	for (const seg of segments) {
		const matched = findGroundedQuote(quote, seg, { minChars });
		if (matched) return matched;
	}
	return null;
}

export function groundQuestionRefs(
	rawRefs: readonly QuizExplanationRef[],
	corpus: {
		skill: string;
		passage: string;
		transcript: string;
		questionSegments: readonly string[];
	},
): QuizExplanationRef[] {
	if (!rawRefs.length) return [];
	const allowPassage =
		ALLOWED_PASSAGE_SKILLS.has(corpus.skill) && corpus.passage.length > 0;
	const allowTranscript = corpus.transcript.length > 0;

	const trySource = (
		source: QuizExplanationRefSource,
		quote: string,
	): QuizExplanationRef | null => {
		if (source === "passage") {
			if (!allowPassage) return null;
			const matched = findGroundedQuote(quote, corpus.passage, { minChars: 4 });
			return matched ? { quote: matched, source: "passage" } : null;
		}
		if (source === "transcript") {
			if (!allowTranscript) return null;
			const matched = findGroundedQuote(quote, corpus.transcript, {
				minChars: 4,
			});
			return matched ? { quote: matched, source: "transcript" } : null;
		}
		if (/_{2,}/.test(quote) || /^\[table\]/i.test(quote.trim())) {
			return null;
		}
		const matched = matchInSegments(quote, corpus.questionSegments, 2);
		return matched ? { quote: matched, source: "question" } : null;
	};

	const fallbackOrder: QuizExplanationRefSource[] = [
		...(allowPassage ? (["passage"] as const) : []),
		...(allowTranscript ? (["transcript"] as const) : []),
		"question",
	];

	const grounded: QuizExplanationRef[] = [];
	const seen = new Set<string>();

	for (const raw of rawRefs) {
		if (grounded.length >= QUIZ_EXPLANATION_REFS_MAX) break;
		const cleanQuote = raw.quote?.trim() ?? "";
		if (!cleanQuote) continue;

		let resolved = trySource(raw.source, cleanQuote);
		if (!resolved) {
			for (const candidateSource of fallbackOrder) {
				if (candidateSource === raw.source) continue;
				resolved = trySource(candidateSource, cleanQuote);
				if (resolved) break;
			}
		}
		if (!resolved) continue;
		const key = `${resolved.source}::${normalizeQuoteForSearch(resolved.quote)}`;
		if (seen.has(key)) continue;
		seen.add(key);
		grounded.push(resolved);
	}

	return grounded;
}

export function buildQuestionGroundingSegments(
	part: Pick<ExplanationPartSource, "intro" | "groups" | "questions">,
	questionIndex: number,
): string[] {
	const question = part.questions[questionIndex];
	if (!question) return [];
	const segments: string[] = [];

	for (const partStem of parseTableStemForGrounding(question.stem)) {
		const plain = extractCanonicalPlainText(partStem);
		if (plain) segments.push(plain);
	}
	if (question.opts) {
		for (const opt of question.opts) {
			const plain = extractCanonicalPlainText(opt);
			if (plain) segments.push(plain);
		}
	}
	const owningGroup = (part.groups ?? []).find(
		(group) =>
			questionIndex >= group.startIndex &&
			questionIndex < group.startIndex + group.count,
	);
	if (owningGroup?.instruction) {
		const plain = extractCanonicalPlainText(owningGroup.instruction);
		if (plain) segments.push(plain);
	}
	if (part.intro) {
		const plain = extractCanonicalPlainText(part.intro);
		if (plain) segments.push(plain);
	}
	return segments;
}

export function groundPartExplanations(
	part: Pick<
		ExplanationPartSource,
		"skill" | "passage" | "transcript" | "intro" | "groups" | "questions"
	>,
	rawMap: Record<string, GeneratedQuestionExplanation>,
): Record<string, GeneratedQuestionExplanation> {
	const passage = ALLOWED_PASSAGE_SKILLS.has(part.skill)
		? extractCanonicalPlainText(part.passage)
		: "";
	const transcript = extractCanonicalPlainText(part.transcript);
	const out: Record<string, GeneratedQuestionExplanation> = {};

	for (const [key, entry] of Object.entries(rawMap)) {
		const idx = Number.parseInt(key, 10);
		if (!Number.isInteger(idx) || idx < 0 || idx >= part.questions.length) {
			continue;
		}
		const cleanExplanation = sanitizeExplanationText(entry.explanation);
		if (!cleanExplanation) continue;
		const groundedRefs = groundQuestionRefs(entry.refs, {
			skill: part.skill,
			passage,
			transcript,
			questionSegments: buildQuestionGroundingSegments(part, idx),
		});
		out[String(idx)] = {
			explanation: cleanExplanation,
			refs: groundedRefs,
		};
	}

	return out;
}
