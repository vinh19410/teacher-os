import {
	COMMENT_SUGGESTION_ERROR_CODES,
	type CommentSuggestionResponse,
	commentSuggestionResponseSchema,
	type GradingCommentSuggestRequest,
	normalizeSuggestedComment,
	type PlacementCommentSuggestRequest,
	QUIZ_FEEDBACK_MAX,
	type SpeakingTranscriptAnalysisView,
} from "@teacher-os/api/contracts";
import { essayToPlain } from "@teacher-os/api/lib/essay-plain";
import {
	criteriaForSkill,
	formatOverallGrade,
	type GradableSkill,
	type GradingScale,
	isBandStep,
	isCommunicationScore,
	overallScoreForScale,
} from "@teacher-os/api/lib/ielts-band";
import {
	computePlacementFinal,
	isIeltsSpeakingRubric,
	isIeltsWritingRubric,
	PLACEMENT_TEACHER_FEEDBACK_MAX,
	type PlacementObjectiveResult,
	type PlacementSnapshot,
	parseStoredPlacementDraft,
	parseStoredSpeakingCriterionComments,
	parseStoredSpeakingRubric,
	parseStoredWritingCriterionComments,
	parseStoredWritingRubric,
} from "@teacher-os/api/placement-test-contracts";
import type { placementTestSubmission } from "@teacher-os/db/schema/placement-test";
import type { Context } from "hono";
import type { KernelCtx } from "../../app";
import { parseStoredErrors } from "../placement-ai/placement-result";
import type { CommentSuggestionRateLimiter } from "./rate-limit";
import {
	type CommentSuggester,
	type CommentSuggestionContext,
	CommentSuggestionError,
	type GradingCommentSuggestionContext,
	type PlacementCommentSuggestionContext,
} from "./suggester";

type KernelContext = Context<{ Variables: { kernelCtx: KernelCtx } }>;

export interface CommentSuggestionServiceDeps {
	getCommentSuggester?(): CommentSuggester | undefined;
	commentSuggestionRateLimiter: CommentSuggestionRateLimiter;
}

const MAX_EXCERPT_CHARS = 2_400;
const MAX_PROMPT_CHARS = 1_000;

function stripHtmlSimple(raw: string): string {
	return raw
		.replace(/<[^>]+>/g, " ")
		.replace(/&nbsp;/gi, " ")
		.replace(/&amp;/gi, "&")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/\s+/g, " ")
		.trim();
}

function clipText(raw: string, maxChars: number): string {
	const trimmed = raw.trim();
	if (trimmed.length <= maxChars) return trimmed;
	return `${trimmed.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function buildPlacementContext(
	sub: typeof placementTestSubmission.$inferSelect,
	input: PlacementCommentSuggestRequest,
): PlacementCommentSuggestionContext {
	const snapshot = JSON.parse(sub.snapshotJson) as PlacementSnapshot;
	const objective = JSON.parse(
		sub.objectiveBreakdownJson,
	) as PlacementObjectiveResult;
	const storedDraft = parseStoredPlacementDraft(sub.draftJson);

	const storedWritingRubric = parseStoredWritingRubric(sub.writingRubricJson);
	const storedSpeakingRubric = parseStoredSpeakingRubric(
		sub.speakingRubricJson,
	);
	const storedWritingComments = parseStoredWritingCriterionComments(
		sub.writingCriterionCommentsJson,
	);
	const storedSpeakingComments = parseStoredSpeakingCriterionComments(
		sub.speakingCriterionCommentsJson,
	);

	const writingRubric = input.writingRubric
		? input.writingRubric
		: storedDraft?.writingRubric
			? storedDraft.writingRubric
			: isIeltsWritingRubric(storedWritingRubric)
				? storedWritingRubric
				: {};

	const writingScore =
		input.writingScore !== undefined
			? input.writingScore
			: storedDraft?.writingScore !== undefined
				? storedDraft.writingScore
				: (sub.writingBand ?? sub.writingScore ?? null);

	const writingCriterionComments = input.writingCriterionComments
		? input.writingCriterionComments
		: (storedDraft?.writingCriterionComments ?? storedWritingComments ?? {});

	const includeSpeaking =
		input.includeSpeaking !== undefined
			? input.includeSpeaking
			: storedDraft?.includeSpeaking !== undefined
				? storedDraft.includeSpeaking
				: sub.gradedAt !== null
					? sub.speakingRubricJson !== null
					: sub.speakingStatus === "uploaded";

	const speakingRubric = includeSpeaking
		? input.speakingRubric !== undefined
			? input.speakingRubric
			: storedDraft?.speakingRubric !== undefined
				? storedDraft.speakingRubric
				: isIeltsSpeakingRubric(storedSpeakingRubric)
					? storedSpeakingRubric
					: {}
		: null;

	const speakingScore = includeSpeaking
		? input.speakingScore !== undefined
			? input.speakingScore
			: storedDraft?.speakingScore !== undefined
				? storedDraft.speakingScore
				: (sub.speakingBand ?? sub.speakingScore ?? null)
		: null;

	const speakingCriterionComments = includeSpeaking
		? input.speakingCriterionComments !== undefined
			? input.speakingCriterionComments
			: storedDraft?.speakingCriterionComments !== undefined
				? storedDraft.speakingCriterionComments
				: (storedSpeakingComments ?? {})
		: null;

	const computed = computePlacementFinal({
		objective,
		bands: snapshot.bands,
		writingScore,
		speakingScore,
	});

	const storedWritingErrors =
		storedDraft?.writingErrors ??
		parseStoredErrors(sub.writingErrorsJson, sub.writingText, "writing") ??
		[];
	const storedSpeakingErrors = includeSpeaking
		? (storedDraft?.speakingErrors ??
			parseStoredErrors(
				sub.speakingErrorsJson,
				sub.speakingTranscript,
				"speaking",
			) ??
			[])
		: [];

	const recommendedCourse =
		input.recommendedCourse !== undefined
			? input.recommendedCourse?.trim() || null
			: (sub.finalDisplayCourse ?? sub.finalCourse ?? null);

	const existingFeedback =
		input.existingFeedback !== undefined
			? input.existingFeedback
			: (storedDraft?.teacherFeedback ?? sub.teacherFeedback ?? "");

	return {
		kind: "placement",
		tone: input.tone,
		language: input.language,
		maxLength: PLACEMENT_TEACHER_FEEDBACK_MAX,
		objective: {
			listeningPct: objective.listening.pct,
			vocabGrammarPct: objective.vocabGrammar.pct,
			readingPct: objective.reading.pct,
			averagePct: objective.averagePct,
			provisionalCefr: objective.provisionalBand.cefr,
		},
		writing: {
			wordCount: sub.writingWordCount,
			excerpt: clipText(sub.writingText, MAX_EXCERPT_CHARS),
			overallBand: writingScore,
			rubric: writingRubric,
			criterionComments: writingCriterionComments,
			errorHighlights: storedWritingErrors.slice(0, 8).map((err) => ({
				category: err.category,
				correction: err.correction,
				explanation: err.explanation,
			})),
		},
		speaking: {
			included: includeSpeaking,
			status: sub.speakingStatus,
			overallBand: speakingScore,
			rubric: speakingRubric,
			criterionComments: speakingCriterionComments,
			transcriptExcerpt: includeSpeaking
				? clipText(sub.speakingTranscript, MAX_EXCERPT_CHARS)
				: "",
			errorHighlights: storedSpeakingErrors.slice(0, 8).map((err) => ({
				category: err.category,
				correction: err.correction,
				explanation: err.explanation,
			})),
		},
		computedSummary: {
			cefr: computed.band.cefr,
			averagePct: computed.averagePct,
			recommendedCourse,
			speakingFloorNote: computed.note || null,
		},
		existingFeedback: clipText(
			existingFeedback,
			PLACEMENT_TEACHER_FEEDBACK_MAX,
		),
	};
}

function sanitizeScoresForScale(
	skill: GradableSkill,
	scale: GradingScale,
	raw: Record<string, number | null> | null | undefined,
): Record<string, number> {
	if (!raw) return {};
	const validKeys = new Set<string>(criteriaForSkill(skill));
	const out: Record<string, number> = {};
	for (const [k, v] of Object.entries(raw)) {
		if (!validKeys.has(k) || typeof v !== "number" || !Number.isFinite(v)) {
			continue;
		}
		const valid =
			scale === "communication_100" ? isCommunicationScore(v) : isBandStep(v);
		if (valid) {
			out[k] = v;
		}
	}
	return out;
}

export function buildGradingCommentContext(params: {
	skill: GradableSkill;
	part: string;
	gradingScale: GradingScale;
	title: string;
	prompt: string;
	cueTopic: string;
	cuePoints: string;
	essay: string;
	hasSpeakingMedia: boolean;
	storedScores: Record<string, number> | null;
	storedFeedback: string;
	aiDraftScores: Record<string, number> | null;
	aiDraftFeedback: string;
	annotations: Array<{ start: number; end: number; note: string }>;
	speakingAnalysis?: SpeakingTranscriptAnalysisView | null;
	input: GradingCommentSuggestRequest;
}): GradingCommentSuggestionContext {
	const { skill, gradingScale, input } = params;
	const requestScores = sanitizeScoresForScale(
		skill,
		gradingScale,
		input.scores,
	);
	const fallbackScores = sanitizeScoresForScale(
		skill,
		gradingScale,
		params.aiDraftScores ?? params.storedScores,
	);
	const effectiveScores =
		Object.keys(requestScores).length > 0 ? requestScores : fallbackScores;

	const keys = criteriaForSkill(skill);
	const complete = keys.every((k) => effectiveScores[k] !== undefined);
	const overallFormatted = complete
		? formatOverallGrade(
				overallScoreForScale(
					keys.map((k) => effectiveScores[k] as number),
					gradingScale,
				),
				gradingScale,
			)
		: null;

	const plainEssay = skill === "writing" ? essayToPlain(params.essay).text : "";
	const teacherAnnotations =
		skill === "writing"
			? params.annotations
					.filter((ann) => ann.note.trim().length > 0)
					.slice(0, 12)
					.map((ann) => ({
						quote: clipText(plainEssay.slice(ann.start, ann.end), 140),
						note: clipText(ann.note, 200),
					}))
			: [];

	const promptParts = [
		stripHtmlSimple(params.prompt),
		params.cueTopic.trim() ? `Chủ đề: ${params.cueTopic.trim()}` : "",
		params.cuePoints.trim()
			? `Gợi ý: ${stripHtmlSimple(params.cuePoints)}`
			: "",
	].filter((s) => s.length > 0);

	const existingFeedback =
		input.existingFeedback !== undefined
			? input.existingFeedback
			: params.storedFeedback;

	const speakingTranscriptRaw =
		skill === "speaking"
			? (params.speakingAnalysis?.transcript.trim() ?? "")
			: "";
	const hasSpeakingTranscript = speakingTranscriptRaw.length > 0;
	const speakingTranscriptExcerpt = hasSpeakingTranscript
		? clipText(speakingTranscriptRaw, MAX_EXCERPT_CHARS)
		: undefined;
	const speakingGrammarIssues =
		hasSpeakingTranscript && params.speakingAnalysis
			? [...params.speakingAnalysis.grammarIssues]
					.sort((a, b) => {
						if (a.source === b.source) return 0;
						return a.source === "teacher" ? -1 : 1;
					})
					.slice(0, 10)
					.map((issue) => ({
						category: issue.category,
						quote: clipText(issue.quote, 120),
						correction: clipText(issue.correction, 120),
						explanation: clipText(issue.explanation, 180),
					}))
			: undefined;
	const speakingIdeaSuggestions =
		hasSpeakingTranscript && params.speakingAnalysis
			? [...params.speakingAnalysis.ideaSuggestions]
					.sort((a, b) => {
						if (a.source === b.source) return 0;
						return a.source === "teacher" ? -1 : 1;
					})
					.slice(0, 5)
					.map((idea) => ({
						category: idea.category,
						title: clipText(idea.title, 100),
						suggestion: clipText(idea.suggestion, 220),
					}))
			: undefined;

	return {
		kind: "grading",
		tone: input.tone,
		language: input.language,
		maxLength: QUIZ_FEEDBACK_MAX,
		skill,
		part: params.part,
		gradingScale,
		promptTitle: clipText(params.title, 200),
		promptSummary: clipText(promptParts.join(" · "), MAX_PROMPT_CHARS),
		essayExcerpt: clipText(plainEssay, MAX_EXCERPT_CHARS),
		hasSpeakingMedia: params.hasSpeakingMedia,
		scores: effectiveScores,
		overallFormatted,
		teacherAnnotations,
		...(speakingTranscriptExcerpt !== undefined
			? { speakingTranscriptExcerpt }
			: {}),
		...(speakingGrammarIssues && speakingGrammarIssues.length > 0
			? { speakingGrammarIssues }
			: {}),
		...(speakingIdeaSuggestions && speakingIdeaSuggestions.length > 0
			? { speakingIdeaSuggestions }
			: {}),
		aiDraftFeedbackExcerpt: clipText(params.aiDraftFeedback, 1200),
		existingFeedback: clipText(existingFeedback, QUIZ_FEEDBACK_MAX),
	};
}

/**
 * Thực thi chung quy trình gợi ý nhận xét AI cho cả Placement & Grading:
 * 1. Kiểm tra cấu hình suggester (503 `AI_COMMENT_DISABLED`).
 * 2. Kiểm tra rate limit 10/phút/user + 30/giờ/bài (429 + `Retry-After`).
 * 3. Gọi suggester với AbortSignal của request, tuyệt đối không mutate DB.
 * 4. Chuẩn hóa sạch & giới hạn độ dài `maxLength`.
 */
export async function executeCommentSuggestionResponse(
	c: KernelContext,
	deps: CommentSuggestionServiceDeps,
	params: {
		userId: string;
		targetKey: string;
		context: CommentSuggestionContext;
	},
): Promise<Response> {
	c.header("Cache-Control", "no-store");
	const suggester = deps.getCommentSuggester?.();
	if (!suggester) {
		return c.json(
			{
				error: COMMENT_SUGGESTION_ERROR_CODES.DISABLED,
				code: COMMENT_SUGGESTION_ERROR_CODES.DISABLED,
				message: "Tính năng gợi ý nhận xét AI chưa được cấu hình.",
			},
			503,
		);
	}

	const limit = deps.commentSuggestionRateLimiter.consume({
		userId: params.userId,
		targetKey: params.targetKey,
	});
	if (!limit.allowed) {
		c.header("Retry-After", String(limit.retryAfterSeconds));
		return c.json(
			{
				error: COMMENT_SUGGESTION_ERROR_CODES.RATE_LIMITED,
				code: COMMENT_SUGGESTION_ERROR_CODES.RATE_LIMITED,
				message:
					limit.scope === "user"
						? "Bạn đang yêu cầu gợi ý quá nhanh. Vui lòng thử lại sau ít giây."
						: "Bài làm này đã đạt giới hạn lượt gợi ý AI trong giờ. Vui lòng thử lại sau.",
				retryAfterSeconds: limit.retryAfterSeconds,
			},
			429,
		);
	}

	try {
		const rawResult = await suggester.suggest(params.context, c.req.raw.signal);
		const normalized = normalizeSuggestedComment(
			rawResult.comment,
			params.context.maxLength,
		);
		if (normalized.comment.length === 0) {
			return c.json(
				{
					error: COMMENT_SUGGESTION_ERROR_CODES.FAILED,
					code: COMMENT_SUGGESTION_ERROR_CODES.FAILED,
					message: "AI không trả về được nội dung nhận xét hợp lệ.",
				},
				502,
			);
		}
		const payload: CommentSuggestionResponse =
			commentSuggestionResponseSchema.parse({
				comment: normalized.comment,
				tone: params.context.tone,
				language: params.context.language,
				...(rawResult.model ? { model: rawResult.model } : {}),
				truncated: normalized.truncated,
			});
		return c.json(payload);
	} catch (error) {
		if (
			error instanceof CommentSuggestionError &&
			error.code === COMMENT_SUGGESTION_ERROR_CODES.TIMEOUT
		) {
			return c.json(
				{
					error: COMMENT_SUGGESTION_ERROR_CODES.TIMEOUT,
					code: COMMENT_SUGGESTION_ERROR_CODES.TIMEOUT,
					message:
						"Yêu cầu gợi ý nhận xét AI quá thời gian chờ. Vui lòng thử lại.",
				},
				504,
			);
		}
		return c.json(
			{
				error: COMMENT_SUGGESTION_ERROR_CODES.FAILED,
				code: COMMENT_SUGGESTION_ERROR_CODES.FAILED,
				message: "Không tạo được gợi ý nhận xét AI lúc này. Vui lòng thử lại.",
			},
			502,
		);
	}
}

export function suggestPlacementCommentResponse(
	c: KernelContext,
	deps: CommentSuggestionServiceDeps,
	params: {
		userId: string;
		sub: typeof placementTestSubmission.$inferSelect;
		input: PlacementCommentSuggestRequest;
	},
): Promise<Response> {
	const context = buildPlacementContext(params.sub, params.input);
	return executeCommentSuggestionResponse(c, deps, {
		userId: params.userId,
		targetKey: `placement:${params.sub.id}`,
		context,
	});
}
