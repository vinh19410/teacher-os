import {
	QUIZ_EXPLANATION_REF_QUOTE_MAX,
	QUIZ_EXPLANATION_REFS_MAX,
	type QuizExplanationRef,
} from "@teacher-os/api/contracts";
import { extractCanonicalPlainText, groundQuestionRefs } from "./grounding";

/**
 * Giải thích đi kèm đề thư viện thường chỉ là đoạn trích tiếng Anh chép từ bài
 * đọc / transcript. Module này phân biệt chúng với lời giải thích tiếng Việt và
 * neo câu trích có sẵn vào nguồn để highlight mà không cần AI.
 */

const BLOCKQUOTE_RE = /<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi;
/** Ngoặc đơn phải đứng ngoài chữ để không cắt nhầm `it's`, `Ben's`. */
const QUOTED_RE =
	/"([^"]+)"|“([^“”]+)”|(?<![\p{L}\p{N}])['‘]([^'‘’]+)['’](?![\p{L}\p{N}])/gu;

/** Chữ chỉ tiếng Việt mới dùng (không trùng tiếng Anh mượn như `café`). */
const VIETNAMESE_ONLY_RE = /[ăđĩũơư\u1ea0-\u1ef9]/i;
/** Từ tiếng Việt thường gặp chỉ mang dấu Latin-1 (`Bài`, `Câu`, `có`...). */
const VIETNAMESE_WORD_RE =
	/(?<!\p{L})(?:là|và|có|vì|câu|bài|báo|nêu|rõ|đó)(?!\p{L})/iu;

function plainText(raw: string): string {
	return extractCanonicalPlainText(raw).normalize("NFC");
}

/** Xét phần lời bình ngoài câu trích: câu trích tiếng Anh/Việt không quyết định. */
export function isVietnameseExplanation(raw: string): boolean {
	const commentary = plainText(raw.replace(BLOCKQUOTE_RE, " ")).replace(
		QUOTED_RE,
		" ",
	);
	return (
		VIETNAMESE_ONLY_RE.test(commentary) || VIETNAMESE_WORD_RE.test(commentary)
	);
}

/**
 * Lời bình tiếng Việt: blockquote và câu trong ngoặc kép. Đoạn trích tiếng Anh:
 * blockquote, không có thì cả đoạn (ngoặc kép trong đó là thoại của bài).
 */
function quoteCandidates(raw: string): string[] {
	const blocks = [...raw.matchAll(BLOCKQUOTE_RE)].map((match) =>
		plainText(match[1] ?? ""),
	);
	if (!isVietnameseExplanation(raw)) {
		return blocks.length > 0 ? blocks : [plainText(raw)];
	}
	const inline = [
		...plainText(raw.replace(BLOCKQUOTE_RE, " ")).matchAll(QUOTED_RE),
	]
		.map((match) => match[1] ?? match[2] ?? match[3] ?? "")
		// Một từ đơn trong ngoặc kép sẽ highlight lần xuất hiện ngẫu nhiên.
		.filter((quote) => quote.trim().split(/\s+/).length >= 2);
	return [...blocks, ...inline];
}

function splitIntoQuotableSentences(text: string): string[] {
	return text
		.split(/(?<=[.!?])\s+|\n+/)
		.map((sentence) => sentence.trim())
		.flatMap((sentence) => {
			if (sentence.length <= QUIZ_EXPLANATION_REF_QUOTE_MAX) return [sentence];
			const head = sentence.slice(0, QUIZ_EXPLANATION_REF_QUOTE_MAX);
			const cut = Math.max(head.lastIndexOf("; "), head.lastIndexOf(", "));
			return cut > 0 ? [head.slice(0, cut)] : [];
		})
		.filter((sentence) => sentence.length > 0);
}

export function deriveExplanationRefs(
	raw: string,
	corpus: Parameters<typeof groundQuestionRefs>[1],
): QuizExplanationRef[] {
	const candidates = quoteCandidates(raw).flatMap(splitIntoQuotableSentences);
	const primary = corpus.skill === "listening" ? "transcript" : "passage";
	const plainCorpus = {
		...corpus,
		passage: extractCanonicalPlainText(corpus.passage),
		transcript: extractCanonicalPlainText(corpus.transcript),
	};
	// `groundQuestionRefs` tự giới hạn số ref và bỏ trùng.
	return groundQuestionRefs(
		candidates.map((quote) => ({ quote, source: primary })),
		plainCorpus,
	).slice(0, QUIZ_EXPLANATION_REFS_MAX);
}
