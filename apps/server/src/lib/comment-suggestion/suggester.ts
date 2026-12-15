import type {
	CommentSuggestionErrorCode,
	CommentSuggestionLanguage,
	CommentSuggestionTone,
} from "@teacher-os/api/contracts";
import type {
	GradableSkill,
	GradingScale,
} from "@teacher-os/api/lib/ielts-band";

export interface PlacementCommentSuggestionContext {
	kind: "placement";
	tone: CommentSuggestionTone;
	language: CommentSuggestionLanguage;
	maxLength: number;
	objective: {
		listeningPct: number | null;
		vocabGrammarPct: number | null;
		readingPct: number | null;
		averagePct: number;
		provisionalCefr: string;
	};
	writing: {
		wordCount: number;
		excerpt: string;
		overallBand: number | null;
		rubric: Partial<
			Record<"task" | "coherence" | "lexical" | "grammar", number | null>
		>;
		criterionComments: Partial<
			Record<"task" | "coherence" | "lexical" | "grammar", string>
		>;
		errorHighlights: Array<{
			category: string;
			correction: string;
			explanation: string;
		}>;
	};
	speaking: {
		included: boolean;
		status: string;
		overallBand: number | null;
		rubric: Partial<
			Record<"fluency" | "lexical" | "grammar" | "pronunciation", number | null>
		> | null;
		criterionComments: Partial<
			Record<"fluency" | "lexical" | "grammar" | "pronunciation", string>
		> | null;
		transcriptExcerpt: string;
		errorHighlights: Array<{
			category: string;
			correction: string;
			explanation: string;
		}>;
	};
	computedSummary: {
		cefr: string;
		averagePct: number;
		recommendedCourse: string | null;
		speakingFloorNote: string | null;
	};
	existingFeedback: string;
}

export interface GradingCommentSuggestionContext {
	kind: "grading";
	tone: CommentSuggestionTone;
	language: CommentSuggestionLanguage;
	maxLength: number;
	skill: GradableSkill;
	part: string;
	gradingScale: GradingScale;
	promptTitle: string;
	promptSummary: string;
	essayExcerpt: string;
	hasSpeakingMedia: boolean;
	scores: Record<string, number>;
	overallFormatted: string | null;
	teacherAnnotations: Array<{ quote: string; note: string }>;
	speakingTranscriptExcerpt?: string;
	speakingGrammarIssues?: Array<{
		category: string;
		quote: string;
		correction: string;
		explanation: string;
	}>;
	speakingIdeaSuggestions?: Array<{
		category: string;
		title: string;
		suggestion: string;
	}>;
	aiDraftFeedbackExcerpt: string;
	existingFeedback: string;
}

export type CommentSuggestionContext =
	| PlacementCommentSuggestionContext
	| GradingCommentSuggestionContext;

export interface CommentSuggesterOutput {
	comment: string;
	model?: string;
}

export interface CommentSuggester {
	suggest(
		context: CommentSuggestionContext,
		signal?: AbortSignal,
	): Promise<CommentSuggesterOutput>;
}

export class CommentSuggestionError extends Error {
	readonly code: CommentSuggestionErrorCode;

	constructor(code: CommentSuggestionErrorCode, message: string) {
		super(message);
		this.name = "CommentSuggestionError";
		this.code = code;
	}
}
