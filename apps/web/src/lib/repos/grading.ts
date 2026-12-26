import { queryOptions } from "@tanstack/react-query";
import {
	type AiDraftPatch,
	type AiGradingDraftView,
	aiGradingDraftViewSchema,
	type CommentSuggestionResponse,
	commentSuggestionResponseSchema,
	type EssayAnnotation,
	type EssayAnnotationCreate,
	type EssayAnnotationPatch,
	essayAnnotationSchema,
	type GradingCommentSuggestInput,
	type GradingFeedbackAudioDraftView,
	type GradingQueueV2Response,
	gradingFeedbackAudioDeleteResponseSchema,
	gradingFeedbackAudioUploadResponseSchema,
	gradingQueueV2ResponseSchema,
	QUIZ_MEDIA_TYPES,
	type QuizAttemptGrade,
	type QuizGradeInput,
	quizAttemptGradeSchema,
	type SpeakingAnalysisPatchInput,
	type SpeakingAnalysisTriggerInput,
	type SpeakingTranscriptAnalysisView,
	speakingTranscriptAnalysisViewSchema,
	type TeacherAttemptReview,
	teacherAttemptReviewSchema,
} from "@teacher-os/api/contracts";
import { isLibraryAudioMime } from "@teacher-os/api/lib/feedback-audio";
import { normalizeMediaType } from "@teacher-os/api/lib/quiz-media";
import { HttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "./api-base-url";

export const gradingQueryKey = (attemptId: string) =>
	["kernel", "grading", attemptId] as const;

export const gradingQueueQueryKey = ["kernel", "grading", "queue"] as const;
export const DEMO_ATTEMPT_PREFIX = "demo-attempt:";

/** Fetch chung cho các route /api/grading — luôn gửi cookie và ném
 * HttpError kèm status khi response không ok. */
async function gradingFetch(
	path: string,
	init: RequestInit,
	action: string,
	baseUrl: string,
): Promise<Response> {
	const res = await fetch(`${baseUrl}/api/grading${path}`, {
		credentials: "include",
		...init,
	});
	if (!res.ok) {
		let reason: string | undefined;
		let code: string | undefined;
		let retryAfterSeconds: number | undefined;
		const retryHeader = res.headers.get("Retry-After");
		const parsedHeader = retryHeader ? Number(retryHeader) : Number.NaN;
		if (Number.isFinite(parsedHeader) && parsedHeader > 0) {
			retryAfterSeconds = Math.ceil(parsedHeader);
		}
		try {
			const payload = (await res.clone().json()) as {
				code?: unknown;
				retryAfterSeconds?: unknown;
			};
			if (typeof payload?.code === "string") {
				reason = payload.code;
				code = payload.code;
			}
			if (
				retryAfterSeconds === undefined &&
				typeof payload?.retryAfterSeconds === "number" &&
				Number.isFinite(payload.retryAfterSeconds) &&
				payload.retryAfterSeconds > 0
			) {
				retryAfterSeconds = Math.ceil(payload.retryAfterSeconds);
			}
		} catch {
			// Body không phải JSON (proxy/HTML) — giữ reason undefined.
		}
		throw new HttpError(
			res.status,
			`Failed to ${action}: ${res.status}`,
			reason || code || retryAfterSeconds !== undefined
				? { reason, code, retryAfterSeconds }
				: undefined,
		);
	}
	return res;
}

export async function fetchGradingQueue(
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<GradingQueueV2Response> {
	const res = await gradingFetch(
		"?includeAuto=1",
		{ signal },
		"load grading queue",
		baseUrl,
	);
	return gradingQueueV2ResponseSchema.parse(await res.json());
}

export function gradingQueueQueryOptions(baseUrl = getApiBaseUrl()) {
	return queryOptions({
		queryKey: gradingQueueQueryKey,
		queryFn: ({ signal }) => fetchGradingQueue(baseUrl, signal),
	});
}

/**
 * Hàng chờ chấm cho giao diện gọn, nơi số bài chờ đứng cạnh dữ liệu khác: mở lại
 * trang thì nạp lại nếu đã quá 30 giây. Mặc định của app là không bao giờ cũ.
 */
export function liveGradingQueueQueryOptions(baseUrl = getApiBaseUrl()) {
	return { ...gradingQueueQueryOptions(baseUrl), staleTime: 30_000 };
}

export async function fetchSubmission(
	attemptId: string,
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<TeacherAttemptReview> {
	const res = await gradingFetch(
		`/${encodeURIComponent(attemptId)}?v=2&includeRefs=1&mediaV=2`,
		{ signal },
		"load submission",
		baseUrl,
	);
	return teacherAttemptReviewSchema.parse(await res.json());
}

/** URL phát trực tiếp file nghe của bài Listening cho giáo viên xem lại (#978). */
export function gradingAudioUrl(
	attemptId: string,
	baseUrl: string = getApiBaseUrl(),
): string {
	return `${baseUrl}/api/grading/${encodeURIComponent(attemptId)}/audio`;
}

export async function saveGrade(
	attemptId: string,
	input: QuizGradeInput,
	baseUrl: string = getApiBaseUrl(),
): Promise<QuizAttemptGrade> {
	const res = await gradingFetch(
		`/${encodeURIComponent(attemptId)}/grade`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(input),
		},
		"save grade",
		baseUrl,
	);
	return quizAttemptGradeSchema.parse(await res.json());
}

/** PATCH /api/grading/:attemptId/draft — "Lưu bản nháp" (TOS-30). */
export async function saveDraft(
	attemptId: string,
	input: AiDraftPatch,
	baseUrl: string = getApiBaseUrl(),
): Promise<AiGradingDraftView> {
	const res = await gradingFetch(
		`/${encodeURIComponent(attemptId)}/draft`,
		{
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(input),
		},
		"save draft",
		baseUrl,
	);
	return aiGradingDraftViewSchema.parse(await res.json());
}

/** POST /api/grading/:attemptId/ai-retry — "Thử chấm lại AI" (TOS-33 D3). */
export async function retryAiGrading(
	attemptId: string,
	baseUrl: string = getApiBaseUrl(),
): Promise<AiGradingDraftView> {
	const res = await gradingFetch(
		`/${encodeURIComponent(attemptId)}/ai-retry`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: "{}",
		},
		"retry ai grading",
		baseUrl,
	);
	return aiGradingDraftViewSchema.parse(await res.json());
}

/** POST /api/grading/:attemptId/suggest-comment — gợi ý nhận xét tổng quan AI (#1180). */
export async function suggestGradingComment(
	attemptId: string,
	input: GradingCommentSuggestInput,
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<CommentSuggestionResponse> {
	const res = await gradingFetch(
		`/${encodeURIComponent(attemptId)}/suggest-comment`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(input),
			signal,
		},
		"suggest grading comment",
		baseUrl,
	);
	return commentSuggestionResponseSchema.parse(await res.json());
}

function isAbortSignalLike(value: unknown): value is AbortSignal {
	return typeof value === "object" && value !== null && "aborted" in value;
}

/**
 * Tải file bài nói của học viên thành blob URL cho player (#319, multi-upload).
 * Same nguồn với route học viên: Content-Type phải nằm trong allowlist và dựng
 * Blob với đúng type đã kiểm — blob URL thuộc origin web nên không được
 * phép mang nội dung kiểu khác (HTML, SVG…).
 */
export async function fetchSubmissionMediaObjectUrl(
	attemptId: string,
	signalOrOpts?:
		| AbortSignal
		| { mediaId?: string; signal?: AbortSignal; baseUrl?: string },
	baseUrlArg?: string,
): Promise<string> {
	const { mediaId, signal, baseUrl } = isAbortSignalLike(signalOrOpts)
		? {
				mediaId: undefined,
				signal: signalOrOpts,
				baseUrl: baseUrlArg ?? getApiBaseUrl(),
			}
		: {
				mediaId: signalOrOpts?.mediaId,
				signal: signalOrOpts?.signal,
				baseUrl: signalOrOpts?.baseUrl ?? baseUrlArg ?? getApiBaseUrl(),
			};
	const path = mediaId
		? `${baseUrl}/api/grading/${encodeURIComponent(attemptId)}/media/${encodeURIComponent(mediaId)}`
		: `${baseUrl}/api/grading/${encodeURIComponent(attemptId)}/media`;
	const res = await fetch(path, {
		method: "GET",
		credentials: "include",
		headers: { Accept: "*/*" },
		signal,
	});
	if (!res.ok) {
		throw new HttpError(res.status, `Request failed with status ${res.status}`);
	}
	const type = normalizeMediaType(res.headers.get("Content-Type") ?? "");
	if (!Object.hasOwn(QUIZ_MEDIA_TYPES, type)) {
		throw new HttpError(res.status, "Unexpected media content type");
	}
	// Blob bọc blob gốc (không copy byte) chỉ để ép type đã kiểm.
	const blob = new Blob([await res.blob()], { type });
	return URL.createObjectURL(blob);
}

/** 404/409/400 là trạng thái cuối — retry chỉ làm chậm thông báo lỗi. */
export function submissionQueryOptions(
	attemptId: string,
	baseUrl = getApiBaseUrl(),
) {
	return queryOptions({
		queryKey: gradingQueryKey(attemptId),
		queryFn: ({ signal }) => fetchSubmission(attemptId, baseUrl, signal),
		retry: false,
	});
}

/** POST /api/grading/:attemptId/annotations — tạo highlight (#332). */
export async function createAnnotation(
	attemptId: string,
	input: EssayAnnotationCreate,
	baseUrl: string = getApiBaseUrl(),
): Promise<EssayAnnotation> {
	const res = await gradingFetch(
		`/${encodeURIComponent(attemptId)}/annotations`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(input),
		},
		"create annotation",
		baseUrl,
	);
	return essayAnnotationSchema.parse(await res.json());
}

/** PATCH …/annotations/:annotationId — sửa ghi chú. */
export async function updateAnnotation(
	attemptId: string,
	annotationId: string,
	input: EssayAnnotationPatch,
	baseUrl: string = getApiBaseUrl(),
): Promise<EssayAnnotation> {
	const res = await gradingFetch(
		`/${encodeURIComponent(attemptId)}/annotations/${encodeURIComponent(annotationId)}`,
		{
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(input),
		},
		"update annotation",
		baseUrl,
	);
	return essayAnnotationSchema.parse(await res.json());
}

/** DELETE …/annotations/:annotationId — gỡ highlight (204, không body). */
export async function deleteAnnotation(
	attemptId: string,
	annotationId: string,
	baseUrl: string = getApiBaseUrl(),
): Promise<void> {
	await gradingFetch(
		`/${encodeURIComponent(attemptId)}/annotations/${encodeURIComponent(annotationId)}`,
		{ method: "DELETE" },
		"delete annotation",
		baseUrl,
	);
}

/** POST /api/grading/:attemptId/speaking-analysis — tạo hoặc phân tích lại transcript & gợi ý Speaking. */
export async function triggerSpeakingAnalysis(
	attemptId: string,
	input: SpeakingAnalysisTriggerInput = { mode: "reanalyze" },
	baseUrl: string = getApiBaseUrl(),
): Promise<SpeakingTranscriptAnalysisView> {
	const res = await gradingFetch(
		`/${encodeURIComponent(attemptId)}/speaking-analysis`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(input),
		},
		"trigger speaking analysis",
		baseUrl,
	);
	return speakingTranscriptAnalysisViewSchema.parse(await res.json());
}

/** PATCH /api/grading/:attemptId/speaking-analysis — lưu chỉnh sửa lỗi ngữ pháp & gợi ý mở rộng ý. */
export async function patchSpeakingAnalysis(
	attemptId: string,
	input: SpeakingAnalysisPatchInput,
	baseUrl: string = getApiBaseUrl(),
): Promise<SpeakingTranscriptAnalysisView> {
	const res = await gradingFetch(
		`/${encodeURIComponent(attemptId)}/speaking-analysis`,
		{
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(input),
		},
		"patch speaking analysis",
		baseUrl,
	);
	return speakingTranscriptAnalysisViewSchema.parse(await res.json());
}

export async function createDemoGradingSample(
	baseUrl: string = getApiBaseUrl(),
): Promise<{ attemptId: string }> {
	const res = await gradingFetch(
		"/demo-sample",
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: "{}",
		},
		"create demo grading sample",
		baseUrl,
	);
	return (await res.json()) as { attemptId: string };
}

export async function deleteDemoGradingSample(
	baseUrl: string = getApiBaseUrl(),
): Promise<void> {
	await gradingFetch(
		"/demo-sample",
		{
			method: "DELETE",
		},
		"delete demo grading sample",
		baseUrl,
	);
}

/** PUT /api/grading/:attemptId/feedback-audio — tải bản ghi âm nhận xét lên staging. */
export async function uploadGradingFeedbackAudio(
	attemptId: string,
	input: { blob: Blob; contentType: string; durationSec: number },
	opts?: { signal?: AbortSignal; baseUrl?: string },
): Promise<GradingFeedbackAudioDraftView> {
	const baseUrl = opts?.baseUrl ?? getApiBaseUrl();
	const res = await gradingFetch(
		`/${encodeURIComponent(attemptId)}/feedback-audio`,
		{
			method: "PUT",
			headers: {
				"Content-Type": input.contentType,
				"X-Audio-Duration": String(Math.max(0, Math.round(input.durationSec))),
			},
			body: input.blob,
			signal: opts?.signal,
		},
		"upload grading feedback audio",
		baseUrl,
	);
	return gradingFeedbackAudioUploadResponseSchema.parse(await res.json()).draft;
}

/** DELETE /api/grading/:attemptId/feedback-audio — xoá nháp hoặc đánh dấu gỡ sau công bố. */
export async function deleteGradingFeedbackAudio(
	attemptId: string,
	opts?: { scope?: "effective" | "draft"; baseUrl?: string },
): Promise<GradingFeedbackAudioDraftView | null> {
	const baseUrl = opts?.baseUrl ?? getApiBaseUrl();
	const scope = opts?.scope ?? "effective";
	const res = await gradingFetch(
		`/${encodeURIComponent(attemptId)}/feedback-audio?scope=${encodeURIComponent(scope)}`,
		{ method: "DELETE" },
		"delete grading feedback audio",
		baseUrl,
	);
	return gradingFeedbackAudioDeleteResponseSchema.parse(await res.json()).draft;
}

/** Tải file audio nhận xét của giáo viên thành blob URL (hỗ trợ draft/published/effective). */
export async function fetchGradingFeedbackAudioObjectUrl(
	attemptId: string,
	opts?: {
		source?: "effective" | "draft" | "published";
		signal?: AbortSignal;
		baseUrl?: string;
	},
): Promise<string> {
	const baseUrl = opts?.baseUrl ?? getApiBaseUrl();
	const source = opts?.source ?? "effective";
	const res = await fetch(
		`${baseUrl}/api/grading/${encodeURIComponent(attemptId)}/feedback-audio?source=${encodeURIComponent(source)}`,
		{
			method: "GET",
			credentials: "include",
			headers: { Accept: "*/*" },
			signal: opts?.signal,
		},
	);
	if (!res.ok) {
		throw new HttpError(res.status, `Request failed with status ${res.status}`);
	}
	const type = normalizeMediaType(res.headers.get("Content-Type") ?? "");
	if (!isLibraryAudioMime(type)) {
		throw new HttpError(res.status, "Unexpected audio content type");
	}
	const blob = new Blob([await res.blob()], { type });
	return URL.createObjectURL(blob);
}
