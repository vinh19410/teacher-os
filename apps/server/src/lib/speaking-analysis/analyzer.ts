import {
	SPEAKING_ANALYSIS_ERROR_CODES,
	SPEAKING_CORRECTION_MAX,
	SPEAKING_EXPLANATION_MAX,
	SPEAKING_GRAMMAR_CATEGORIES,
	SPEAKING_GRAMMAR_ISSUES_AI_MAX,
	SPEAKING_IDEA_CATEGORIES,
	SPEAKING_IDEA_GAP_MAX,
	SPEAKING_IDEA_SAMPLE_MAX,
	SPEAKING_IDEA_SUGGESTION_MAX,
	SPEAKING_IDEA_SUGGESTIONS_AI_MAX,
	SPEAKING_IDEA_TITLE_MAX,
	SPEAKING_QUOTE_MAX,
	type SpeakingAnalysisErrorCode,
	type SpeakingGrammarCategory,
	type SpeakingGrammarIssue,
	type SpeakingIdeaCategory,
	type SpeakingIdeaSuggestion,
} from "@teacher-os/api/contracts";
import type { GradingScale } from "@teacher-os/api/lib/ielts-band";
import {
	locateSpeakingGrammarIssues,
	locateSpeakingIdeaSuggestions,
} from "@teacher-os/api/lib/speaking-analysis";

/**
 * Interface THUẦN TypeScript cho Speaking Transcript & Analysis — tuyệt đối không
 * import `cloudflare:workers` hay `@cloudflare/workers-types` để `apps/e2e` có thể
 * type-check qua `server/app`.
 */
export interface SpeakingAnalysisAudio {
	bytes: ArrayBuffer | Uint8Array;
	mime: string;
	filename: string;
}

export interface SpeakingAnalysisPromptPartContext {
	part: string;
	title?: string;
	prompt: string;
	cueTopic: string;
	cuePoints: string;
	wordBank: string[];
}

export interface SpeakingAnalysisPromptContext {
	gradingScale: GradingScale;
	title: string;
	part: string;
	promptParts: SpeakingAnalysisPromptPartContext[];
	transcript: string;
}

export interface SpeakingAnalysisResult {
	grammarIssues: SpeakingGrammarIssue[];
	ideaSuggestions: SpeakingIdeaSuggestion[];
}

export type SpeakingAnalysisPollResult =
	| { state: "pending"; transient?: boolean }
	| { state: "ready"; result: SpeakingAnalysisResult }
	| { state: "error"; code: SpeakingAnalysisErrorCode };

export interface SpeakingTranscriptAnalyzer {
	readonly transcribeModel: string;
	readonly analysisModel: string;
	transcribe(
		audio: SpeakingAnalysisAudio,
		signal?: AbortSignal,
	): Promise<string>;
	startAnalysis(
		input: SpeakingAnalysisPromptContext,
		signal?: AbortSignal,
	): Promise<string>;
	poll(
		id: string,
		transcript: string,
		signal?: AbortSignal,
	): Promise<SpeakingAnalysisPollResult>;
}

export class SpeakingAnalysisError extends Error {
	readonly code: SpeakingAnalysisErrorCode;

	constructor(
		code: SpeakingAnalysisErrorCode,
		message: string,
		options?: { cause?: unknown },
	) {
		super(message);
		this.name = "SpeakingAnalysisError";
		this.code = code;
		this.cause = options?.cause;
	}
}

const URL_SCHEME_OR_WWW_RE = /\b(?:https?:\/\/|www\.)\S+/gi;

/**
 * Loại bỏ tag HTML, URL ngoài và ký tự điều khiển nguy hiểm từ output LLM hoặc
 * input người dùng, giữ chuỗi thuần an toàn và cắt theo trần ký tự.
 */
export function sanitizeSpeakingText(raw: string, maxLength: number): string {
	const cleaned = raw
		.replace(/\r\n?/g, "\n")
		.replace(/<[^>]+>/g, " ")
		.replace(URL_SCHEME_OR_WWW_RE, "")
		.replace(/[\p{Cc}\p{Cf}]/gu, (ch) => (ch === "\n" ? "\n" : " "))
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.replace(/[ \t]{2,}/g, " ")
		.trim();
	if (maxLength <= 0) return "";
	return cleaned.length <= maxLength
		? cleaned
		: cleaned.slice(0, maxLength).trim();
}

function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function normalizeGrammarCategory(raw: unknown): SpeakingGrammarCategory {
	if (
		typeof raw === "string" &&
		(SPEAKING_GRAMMAR_CATEGORIES as readonly string[]).includes(raw)
	) {
		return raw as SpeakingGrammarCategory;
	}
	return "grammar";
}

function normalizeIdeaCategory(raw: unknown): SpeakingIdeaCategory {
	if (
		typeof raw === "string" &&
		(SPEAKING_IDEA_CATEGORIES as readonly string[]).includes(raw)
	) {
		return raw as SpeakingIdeaCategory;
	}
	return "expand";
}

/**
 * Chuẩn hóa output JSON từ OpenAI Responses API thành `SpeakingAnalysisResult`,
 * lọc item rỗng, áp giới hạn trần AI (`20` grammar / `8` idea) và định vị offset
 * UTF-16 trên `transcript`.
 */
export function normalizeSpeakingAnalysisOutput(
	raw: unknown,
	transcript: string,
): SpeakingAnalysisResult {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
			"speaking analyzer returned invalid output",
		);
	}
	const obj = asRecord(raw);
	if (
		!Array.isArray(obj.grammarIssues) ||
		!Array.isArray(obj.ideaSuggestions)
	) {
		throw new SpeakingAnalysisError(
			SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
			"speaking analyzer returned incomplete arrays",
		);
	}

	const grammarIssues: SpeakingGrammarIssue[] = [];
	for (const item of obj.grammarIssues) {
		if (grammarIssues.length >= SPEAKING_GRAMMAR_ISSUES_AI_MAX) break;
		const g = asRecord(item);
		const rawQuote = typeof g.quote === "string" ? g.quote : "";
		const quote = sanitizeSpeakingText(rawQuote, SPEAKING_QUOTE_MAX);
		if (quote.length === 0) continue;
		const correction =
			typeof g.correction === "string"
				? sanitizeSpeakingText(g.correction, SPEAKING_CORRECTION_MAX)
				: "";
		const explanation =
			typeof g.explanation === "string"
				? sanitizeSpeakingText(g.explanation, SPEAKING_EXPLANATION_MAX)
				: "";
		if (correction.length === 0 && explanation.length === 0) continue;

		grammarIssues.push({
			id: `g-ai-${grammarIssues.length + 1}`,
			category: normalizeGrammarCategory(g.category),
			quote,
			start: null,
			end: null,
			correction,
			explanation,
			source: "ai",
		});
	}

	const ideaSuggestions: SpeakingIdeaSuggestion[] = [];
	for (const item of obj.ideaSuggestions) {
		if (ideaSuggestions.length >= SPEAKING_IDEA_SUGGESTIONS_AI_MAX) break;
		const idea = asRecord(item);
		const title =
			typeof idea.title === "string"
				? sanitizeSpeakingText(idea.title, SPEAKING_IDEA_TITLE_MAX)
				: "";
		const suggestion =
			typeof idea.suggestion === "string"
				? sanitizeSpeakingText(idea.suggestion, SPEAKING_IDEA_SUGGESTION_MAX)
				: "";
		if (title.length === 0 || suggestion.length === 0) continue;

		const currentGap =
			typeof idea.currentGap === "string"
				? sanitizeSpeakingText(idea.currentGap, SPEAKING_IDEA_GAP_MAX)
				: "";
		const samplePhrase =
			typeof idea.samplePhrase === "string"
				? sanitizeSpeakingText(idea.samplePhrase, SPEAKING_IDEA_SAMPLE_MAX)
				: "";
		const rawTarget =
			typeof idea.targetQuote === "string"
				? sanitizeSpeakingText(idea.targetQuote, SPEAKING_QUOTE_MAX)
				: "";
		const targetQuote = rawTarget.length > 0 ? rawTarget : null;

		ideaSuggestions.push({
			id: `i-ai-${ideaSuggestions.length + 1}`,
			category: normalizeIdeaCategory(idea.category),
			title,
			currentGap,
			suggestion,
			samplePhrase,
			targetQuote,
			start: null,
			end: null,
			source: "ai",
		});
	}

	return {
		grammarIssues: locateSpeakingGrammarIssues(transcript, grammarIssues),
		ideaSuggestions: locateSpeakingIdeaSuggestions(transcript, ideaSuggestions),
	};
}
