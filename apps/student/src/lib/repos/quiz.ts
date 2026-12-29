import type { Query, QueryClient } from "@tanstack/react-query";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	ACCOUNT_ERROR_CODES,
	QUIZ_MEDIA_TYPES,
	type QuizAttemptDetail,
	type QuizAttemptMedia,
	type QuizAttemptMediaItem,
	type QuizAttemptSummary,
	type QuizMediaItemDeleteResponse,
	type QuizMediaItemUploadResponse,
	type QuizSubmitResult,
	quizAttemptDetailSchema,
	quizAttemptMediaSchema,
	quizAttemptSummarySchema,
	quizMediaItemDeleteResponseSchema,
	quizMediaItemUploadResponseSchema,
	quizSubmitResultSchema,
	STUDENT_ERROR_CODES,
	type StudentQuizDetail,
	studentQuizDetailSchema,
} from "@teacher-os/api/contracts";
import { isLibraryAudioMime } from "@teacher-os/api/lib/feedback-audio";
import {
	normalizeMediaType,
	resolveAttemptMediaItems,
} from "@teacher-os/api/lib/quiz-media";
import { LIBRARY_AUDIO_MIME } from "@teacher-os/api/library-contracts";
import { maintenanceWatch } from "@teacher-os/ui/lib/maintenance-watch";
import {
	useCallback,
	useEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { z } from "zod";
import { syncServerClock } from "@/lib/attempt-format";
import {
	HttpError,
	healStudentOrgMismatch,
	isTeacherOnStudentPortalError,
	reauth,
	redirectToLoginForWrongRole,
	studentQueryClient,
} from "@/lib/query-client";
import { getApiBaseUrl, getStudentHeaders } from "@/lib/repos/student";
import {
	clearActiveStudentOrgId,
	getActiveStudentOrgId,
	subscribeActiveStudentOrg,
} from "@/lib/student-org-storage";

/** POST start trả về đúng `{ attemptId }` (201 mới / 200 resume). */
const quizStartResultSchema = z.object({ attemptId: z.string().min(1) });

/**
 * Nguồn đề của take/review screen (phase 10 #378): luồng giao bài gắn
 * `assignmentId`, lượt tự luyện gắn `testId` — quyết định endpoint quiz
 * detail/start. Submit/autosave/essay/media vẫn dùng route attempt chung
 * `/api/student/attempts/*` cho cả hai nguồn.
 */
export type QuizTakeSource =
	| { kind: "assignment"; id: string }
	| { kind: "practice"; testId: string };

/** Id định danh nguồn trong query key — assignmentId hoặc testId. */
export function quizTakeSourceId(source: QuizTakeSource): string {
	return source.kind === "assignment" ? source.id : source.testId;
}

function quizDetailPath(source: QuizTakeSource): string {
	return source.kind === "assignment"
		? `/api/student/assignments/${encodeURIComponent(source.id)}/quiz?mediaV=2`
		: `/api/student/practice/${encodeURIComponent(source.testId)}/quiz?mediaV=2`;
}

function quizStartPath(source: QuizTakeSource): string {
	return source.kind === "assignment"
		? `/api/student/assignments/${encodeURIComponent(source.id)}/quiz/start`
		: `/api/student/practice/${encodeURIComponent(source.testId)}/attempts`;
}

async function parseErrorBody(res: Response): Promise<{ code?: string }> {
	try {
		const body = (await res.json()) as { code?: string; error?: string };
		return { code: body.code ?? body.error };
	} catch {
		return {};
	}
}

function createQuizHttpError(
	status: number,
	message: string,
	options?: { code?: string; sentOrgId?: string },
): HttpError {
	const error = new HttpError(status, message, options);
	if (isTeacherOnStudentPortalError(error)) {
		redirectToLoginForWrongRole();
	}
	return error;
}

async function request<T>(
	path: string,
	init: RequestInit & { keepalive?: boolean },
	parse: (raw: unknown) => T,
): Promise<T> {
	const method = (init.method ?? "GET").toUpperCase();
	const extraHeaders: Record<string, string> =
		init.body === undefined ? {} : { "Content-Type": "application/json" };
	const headers = getStudentHeaders(extraHeaders);
	const sentOrgId = headers["x-student-org-id"];
	let res = await fetch(`${getApiBaseUrl()}${path}`, {
		credentials: "include",
		...init,
		headers,
	});
	if (!res.ok) {
		let { code } = await parseErrorBody(res);
		if (res.status === 403 && code === STUDENT_ERROR_CODES.ORG_MISMATCH) {
			if ((method === "GET" || method === "HEAD") && sentOrgId) {
				if (getActiveStudentOrgId() === sentOrgId) {
					clearActiveStudentOrgId();
					void studentQueryClient.invalidateQueries({
						queryKey: ["student", "orgs"],
						exact: true,
					});
				}
				res = await fetch(`${getApiBaseUrl()}${path}`, {
					credentials: "include",
					...init,
					headers: getStudentHeaders(extraHeaders, null),
				});
				if (!res.ok) {
					({ code } = await parseErrorBody(res));
					throw createQuizHttpError(
						res.status,
						`Request failed with status ${res.status}`,
						{ code },
					);
				}
			} else {
				healStudentOrgMismatch();
				throw createQuizHttpError(
					res.status,
					`Request failed with status ${res.status}`,
					{
						code,
						sentOrgId,
					},
				);
			}
		} else {
			throw createQuizHttpError(
				res.status,
				`Request failed with status ${res.status}`,
				{
					code,
					sentOrgId,
				},
			);
		}
	}
	const serverNow = res.headers?.get?.("X-Server-Now");
	if (serverNow) syncServerClock(serverNow, Date.now());
	if (res.status === 204) return undefined as T;
	return parse(await res.json());
}

/** GET đề sạch + attempt state — luồng assignment hoặc practice (#378). */
export async function fetchStudentQuizDetail(
	source: QuizTakeSource,
): Promise<StudentQuizDetail> {
	return request(quizDetailPath(source), { method: "GET" }, (raw) =>
		studentQuizDetailSchema.parse(raw),
	);
}

export function quizDetailQueryKey(source: QuizTakeSource) {
	return ["student", "quiz", source.kind, quizTakeSourceId(source)] as const;
}

export function quizDetailQueryOptions(source: QuizTakeSource) {
	return {
		queryKey: quizDetailQueryKey(source),
		queryFn: () => fetchStudentQuizDetail(source),
		staleTime: 60_000,
	};
}

export function useStudentQuizDetail(source: QuizTakeSource) {
	return useQuery(quizDetailQueryOptions(source));
}

/** POST start — snapshot đề vào attempt; 201 mới / 200 resume cùng attemptId. */
export async function startQuizAttempt(
	source: QuizTakeSource,
): Promise<{ attemptId: string }> {
	return request(
		quizStartPath(source),
		{ method: "POST", body: JSON.stringify({}) },
		(raw) => quizStartResultSchema.parse(raw),
	);
}

export function useStartQuizAttempt(source: QuizTakeSource) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: () => startQuizAttempt(source),
		onSuccess: () =>
			queryClient.invalidateQueries({
				queryKey: quizDetailQueryKey(source),
			}),
	});
}

/**
 * Autosave 1 câu (PATCH). Store gọi trực tiếp — KHÔNG qua useMutation — vì
 * cần kiểm soát keepalive (flush khi pagehide) và hàng đợi riêng (RT#7/#11).
 */
export async function patchQuizAnswer(
	attemptId: string,
	q: number,
	value: string,
	opts?: { keepalive?: boolean },
): Promise<void> {
	await request(
		`/api/student/attempts/${encodeURIComponent(attemptId)}/answer`,
		{
			method: "PATCH",
			body: JSON.stringify({ q, value }),
			keepalive: opts?.keepalive,
		},
		// `{ ok: true }` — không có gì cần giữ lại.
		(raw) => raw as Record<string, unknown>,
	);
}

/**
 * Autosave bài viết Writing (#304) — cùng pattern keepalive với
 * `patchQuizAnswer`, nhưng body `{ text }` và cap riêng 48KB phía server.
 */
export async function patchQuizEssay(
	attemptId: string,
	text: string,
	opts?: { keepalive?: boolean },
): Promise<void> {
	await request(
		`/api/student/attempts/${encodeURIComponent(attemptId)}/essay`,
		{
			method: "PATCH",
			body: JSON.stringify({ text }),
			keepalive: opts?.keepalive,
		},
		(raw) => raw as Record<string, unknown>,
	);
}

/** POST submit — idempotent, trả counters chấm từ snapshot. */
export async function submitQuizAttempt(
	attemptId: string,
): Promise<QuizSubmitResult> {
	return request(
		`/api/student/attempts/${encodeURIComponent(attemptId)}/submit`,
		{ method: "POST", body: JSON.stringify({}) },
		(raw) => quizSubmitResultSchema.parse(raw),
	);
}

/**
 * GET /api/student/attempts/:attemptId — summary sau nộp. 409 khi attempt
 * còn `in_progress` (RT#6) — route loader bắt HttpError status 409 để
 * redirect, không bao giờ render partial.
 */
export async function fetchAttemptSummary(
	attemptId: string,
): Promise<QuizAttemptSummary> {
	return request(
		`/api/student/attempts/${encodeURIComponent(attemptId)}?mediaV=2`,
		{ method: "GET" },
		(raw) => quizAttemptSummarySchema.parse(raw),
	);
}
export const AWAITING_GRADE_POLL_INTERVAL_MS = 15_000;
export const AWAITING_GRADE_MAX_POLL_COUNT = 40; // 40 * 15s = 10 phút poll liên tục khi tab mở
export const AWAITING_GRADE_STALE_TIME_MS = 15_000;
export const DEFAULT_ATTEMPT_STALE_TIME_MS = 60_000;
export const EXPLANATION_POLL_INTERVAL_MS = 3_500;
export const EXPLANATION_MAX_POLL_COUNT = 35; // ~2 phút poll nhẹ khi AI đang tạo giải thích

/**
 * Xác định bài nộp có đang chờ AI sinh giải thích câu hỏi ở nền hay không.
 */
export function isAttemptGeneratingExplanation(
	attempt?: Pick<QuizAttemptDetail, "explanationStatus"> | null,
): boolean {
	return attempt?.explanationStatus === "generating";
}

/**
 * Xác định bài nộp có đang chờ giáo viên chấm điểm tay (Writing/Speaking/Hybrid) hay không (#618).
 * Loại trừ: bài đã có `grade`, và bài trắc nghiệm thuần tự động tính điểm (Reading/Listening).
 */
export function isAttemptAwaitingGrade(
	attempt?:
		| (Pick<QuizAttemptSummary, "grade" | "skill" | "essay"> & {
				writing?: unknown;
				media?: unknown;
				mediaItems?: readonly unknown[] | null;
				practice?: boolean;
		  })
		| null,
): boolean {
	if (!attempt || attempt.grade != null) {
		return false;
	}
	return (
		attempt.skill === "writing" ||
		attempt.skill === "speaking" ||
		attempt.essay != null ||
		Boolean(attempt.writing) ||
		Boolean(attempt.media) ||
		Boolean(attempt.mediaItems && attempt.mediaItems.length > 0)
	);
}

function awaitingGradeQueryOptions<
	T extends QuizAttemptSummary | QuizAttemptDetail,
>() {
	return {
		staleTime: (query: Query<T>) =>
			isAttemptAwaitingGrade(query.state.data)
				? AWAITING_GRADE_STALE_TIME_MS
				: DEFAULT_ATTEMPT_STALE_TIME_MS,
		refetchInterval: (query: Query<T>) => {
			if (!isAttemptAwaitingGrade(query.state.data)) return false;
			if (query.state.dataUpdateCount > AWAITING_GRADE_MAX_POLL_COUNT) {
				return false;
			}
			return AWAITING_GRADE_POLL_INTERVAL_MS;
		},
		refetchOnWindowFocus: (query: Query<T>) =>
			isAttemptAwaitingGrade(query.state.data) ? ("always" as const) : false,
	};
}

export function attemptSummaryQueryOptions(attemptId: string) {
	return {
		queryKey: ["student", "attempt", attemptId] as const,
		queryFn: () => fetchAttemptSummary(attemptId),
		...awaitingGradeQueryOptions<QuizAttemptSummary>(),
	};
}

export function useAttemptSummary(attemptId: string) {
	return useQuery(attemptSummaryQueryOptions(attemptId));
}

/**
 * GET /api/student/attempts/:attemptId/detail — review đầy đủ: questions từ
 * snapshot (RT#3) + key/alts/verdict/đáp án học viên + `note` (withhold ở
 * take, chỉ reveal sau submit). Cùng gate 409 in_progress như summary.
 */
export async function fetchAttemptDetail(
	attemptId: string,
): Promise<QuizAttemptDetail> {
	return request(
		`/api/student/attempts/${encodeURIComponent(attemptId)}/detail?includeRefs=1&mediaV=2`,
		{ method: "GET" },
		(raw) => quizAttemptDetailSchema.parse(raw),
	);
}

export function attemptDetailQueryOptions(attemptId: string) {
	return {
		queryKey: ["student", "attempt", attemptId, "detail"] as const,
		queryFn: () => fetchAttemptDetail(attemptId),
		staleTime: (query: Query<QuizAttemptDetail>) => {
			if (isAttemptGeneratingExplanation(query.state.data)) return 0;
			return isAttemptAwaitingGrade(query.state.data)
				? AWAITING_GRADE_STALE_TIME_MS
				: DEFAULT_ATTEMPT_STALE_TIME_MS;
		},
		refetchInterval: (query: Query<QuizAttemptDetail>) => {
			const data = query.state.data;
			if (isAttemptGeneratingExplanation(data)) {
				if (query.state.dataUpdateCount > EXPLANATION_MAX_POLL_COUNT) {
					return false;
				}
				return EXPLANATION_POLL_INTERVAL_MS;
			}
			if (!isAttemptAwaitingGrade(data)) return false;
			if (query.state.dataUpdateCount > AWAITING_GRADE_MAX_POLL_COUNT) {
				return false;
			}
			return AWAITING_GRADE_POLL_INTERVAL_MS;
		},
		refetchOnWindowFocus: (query: Query<QuizAttemptDetail>) =>
			isAttemptGeneratingExplanation(query.state.data) ||
			isAttemptAwaitingGrade(query.state.data)
				? ("always" as const)
				: false,
	};
}

export function useAttemptDetail(attemptId: string) {
	return useQuery(attemptDetailQueryOptions(attemptId));
}

const quizMediaUploadResultSchema = z.object({ media: quizAttemptMediaSchema });

function xhrUploadQuizMedia<T>(
	method: "PUT" | "POST",
	path: string,
	file: File,
	type: string,
	opts: { onProgress?: (fraction: number) => void; signal?: AbortSignal },
	parseBody: (raw: unknown) => T | null,
): Promise<T> {
	return new Promise((resolve, reject) => {
		if (opts.signal?.aborted) {
			reject(new DOMException("Upload aborted", "AbortError"));
			return;
		}
		const xhr = new XMLHttpRequest();
		xhr.open(method, `${getApiBaseUrl()}${path}`);
		xhr.withCredentials = true;
		const headers = getStudentHeaders({
			"Content-Type": type,
			"X-File-Name": encodeURIComponent(file.name),
		});
		const sentOrgId = headers["x-student-org-id"];
		for (const [name, value] of Object.entries(headers)) {
			xhr.setRequestHeader(name, value);
		}
		xhr.upload.onprogress = (event) => {
			if (event.lengthComputable && event.total > 0) {
				opts.onProgress?.(event.loaded / event.total);
			}
		};
		const onAbort = () => xhr.abort();
		opts.signal?.addEventListener("abort", onAbort, { once: true });
		const cleanup = () => opts.signal?.removeEventListener("abort", onAbort);
		xhr.onload = () => {
			cleanup();
			let body: unknown = null;
			try {
				body = JSON.parse(xhr.responseText);
			} catch {
				body = null;
			}
			if (xhr.status >= 200 && xhr.status < 300) {
				const parsed = parseBody(body);
				if (parsed !== null) {
					resolve(parsed);
				} else {
					reject(new HttpError(xhr.status, "Invalid upload response"));
				}
				return;
			}
			const record = (body ?? {}) as { code?: string; error?: string };
			const code = record.code ?? record.error;
			if (xhr.status === 403 && code === STUDENT_ERROR_CODES.ORG_MISMATCH) {
				healStudentOrgMismatch();
			}
			// `maintenanceWatch` chỉ nghe `fetch`, nên phải tự hỏi khi tải lên bị từ chối.
			if (xhr.status === 503) void maintenanceWatch.check();
			reject(
				createQuizHttpError(
					xhr.status,
					`Upload failed with status ${xhr.status}`,
					{
						code,
						sentOrgId,
					},
				),
			);
		};
		xhr.onerror = () => {
			cleanup();
			reject(new HttpError(0, "Network error during upload"));
		};
		xhr.onabort = () => {
			cleanup();
			reject(new DOMException("Upload aborted", "AbortError"));
		};
		xhr.send(file);
	});
}

/**
 * PUT file bài nói Speaking (#305) — raw body, tên file qua `X-File-Name`.
 * Dùng XMLHttpRequest thay vì `request()`/fetch vì fetch không báo tiến
 * trình upload; `signal` abort → xhr.abort() và reject AbortError.
 */
export function uploadQuizMedia(
	attemptId: string,
	file: File,
	type: string,
	opts: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<QuizAttemptMedia> {
	return xhrUploadQuizMedia(
		"PUT",
		`/api/student/attempts/${encodeURIComponent(attemptId)}/media`,
		file,
		type,
		opts,
		(body) => {
			const parsed = quizMediaUploadResultSchema.safeParse(body);
			return parsed.success ? parsed.data.media : null;
		},
	);
}

/**
 * POST thêm 1 file bài nói Speaking (tối đa 10 file/attempt) — raw body,
 * tên file qua `X-File-Name`.
 */
export function uploadQuizMediaItem(
	attemptId: string,
	file: File,
	type: string,
	opts: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<QuizMediaItemUploadResponse> {
	return xhrUploadQuizMedia(
		"POST",
		`/api/student/attempts/${encodeURIComponent(attemptId)}/media`,
		file,
		type,
		opts,
		(body) => {
			const parsed = quizMediaItemUploadResponseSchema.safeParse(body);
			return parsed.success ? parsed.data : null;
		},
	);
}

/** DELETE file bài nói trước khi nộp — idempotent phía server. */
export async function deleteQuizMedia(attemptId: string): Promise<void> {
	await request(
		`/api/student/attempts/${encodeURIComponent(attemptId)}/media`,
		{ method: "DELETE" },
		(raw) => raw as Record<string, unknown>,
	);
}

/** DELETE riêng 1 file bài nói theo `mediaId` — idempotent phía server. */
export async function deleteQuizMediaItem(
	attemptId: string,
	mediaId: string,
): Promise<QuizMediaItemDeleteResponse> {
	return request(
		`/api/student/attempts/${encodeURIComponent(attemptId)}/media/${encodeURIComponent(mediaId)}`,
		{ method: "DELETE" },
		(raw) => quizMediaItemDeleteResponseSchema.parse(raw),
	);
}

function isAbortSignalLike(value: unknown): value is AbortSignal {
	return typeof value === "object" && value !== null && "aborted" in value;
}

/**
 * Tải file bài nói về blob URL để phát lại. Không dùng `<audio src>` trỏ
 * thẳng API: thẻ media không gửi được header `x-student-org-id`, thiếu nó
 * học viên đa org rơi về org đầu tiên → 404 sai. Chỉ nhận Content-Type
 * trong allowlist và dựng Blob với đúng type đó — blob URL thuộc origin
 * student nên không được phép mang nội dung kiểu khác (HTML, SVG…).
 */
export async function fetchQuizMediaObjectUrl(
	attemptId: string,
	optsOrSignal?: { mediaId?: string; signal?: AbortSignal } | AbortSignal,
): Promise<string> {
	const { mediaId, signal } = isAbortSignalLike(optsOrSignal)
		? { mediaId: undefined, signal: optsOrSignal }
		: (optsOrSignal ?? {});
	const url = mediaId
		? `${getApiBaseUrl()}/api/student/attempts/${encodeURIComponent(attemptId)}/media/${encodeURIComponent(mediaId)}`
		: `${getApiBaseUrl()}/api/student/attempts/${encodeURIComponent(attemptId)}/media`;
	const headers = getStudentHeaders({ Accept: "*/*" });
	const sentOrgId = headers["x-student-org-id"];
	let res = await fetch(url, {
		method: "GET",
		credentials: "include",
		headers,
		signal,
	});
	if (!res.ok) {
		let { code } = await parseErrorBody(res);
		if (
			res.status === 403 &&
			code === STUDENT_ERROR_CODES.ORG_MISMATCH &&
			sentOrgId
		) {
			if (getActiveStudentOrgId() === sentOrgId) {
				clearActiveStudentOrgId();
				void studentQueryClient.invalidateQueries({
					queryKey: ["student", "orgs"],
					exact: true,
				});
			}
			res = await fetch(url, {
				method: "GET",
				credentials: "include",
				headers: getStudentHeaders({ Accept: "*/*" }, null),
				signal,
			});
			if (!res.ok) {
				({ code } = await parseErrorBody(res));
				throw createQuizHttpError(
					res.status,
					`Request failed with status ${res.status}`,
					{ code },
				);
			}
		} else {
			throw createQuizHttpError(
				res.status,
				`Request failed with status ${res.status}`,
				{
					code,
					sentOrgId,
				},
			);
		}
	}
	const type = normalizeMediaType(res.headers.get("Content-Type") ?? "");
	if (!Object.hasOwn(QUIZ_MEDIA_TYPES, type)) {
		throw new HttpError(res.status, "Unexpected media content type");
	}
	// Blob bọc blob gốc (không copy byte) chỉ để ép type đã kiểm.
	const blob = new Blob([await res.blob()], { type });
	return URL.createObjectURL(blob);
}

/**
 * Tải file âm thanh nhận xét giáo viên về `blob:` URL để phát lại an toàn
 * cho học viên (kèm `x-student-org-id`, tự chữa 403 `STUDENT_ORG_MISMATCH`
 * 1 lần, và kiểm `Content-Type` thuộc `GRADING_FEEDBACK_AUDIO_MIMES`).
 */
export async function fetchStudentFeedbackAudioObjectUrl(
	attemptId: string,
	signal?: AbortSignal,
): Promise<string> {
	const url = `${getApiBaseUrl()}/api/student/attempts/${encodeURIComponent(attemptId)}/feedback-audio`;
	const headers = getStudentHeaders({ Accept: "*/*" });
	const sentOrgId = headers["x-student-org-id"];
	let res = await fetch(url, {
		method: "GET",
		credentials: "include",
		headers,
		signal,
	});
	if (!res.ok) {
		let { code } = await parseErrorBody(res);
		if (
			res.status === 403 &&
			code === STUDENT_ERROR_CODES.ORG_MISMATCH &&
			sentOrgId
		) {
			if (getActiveStudentOrgId() === sentOrgId) {
				clearActiveStudentOrgId();
				void studentQueryClient.invalidateQueries({
					queryKey: ["student", "orgs"],
					exact: true,
				});
			}
			res = await fetch(url, {
				method: "GET",
				credentials: "include",
				headers: getStudentHeaders({ Accept: "*/*" }, null),
				signal,
			});
			if (!res.ok) {
				({ code } = await parseErrorBody(res));
				throw createQuizHttpError(
					res.status,
					`Request failed with status ${res.status}`,
					{ code },
				);
			}
		} else {
			throw createQuizHttpError(
				res.status,
				`Request failed with status ${res.status}`,
				{
					code,
					sentOrgId,
				},
			);
		}
	}
	const type = normalizeMediaType(res.headers.get("Content-Type") ?? "");
	if (!isLibraryAudioMime(type)) {
		throw new HttpError(res.status, "Unexpected feedback audio content type");
	}
	const blob = new Blob([await res.blob()], { type });
	return URL.createObjectURL(blob);
}

const AUDIO_FETCH_TIMEOUT_MS = 30_000;
const AUDIO_PROBE_TIMEOUT_MS = 8_000;
const MEDIA_ERR_ABORTED = 1;

function quizAudioBaseUrl(source: QuizTakeSource): string {
	return source.kind === "assignment"
		? `${getApiBaseUrl()}/api/student/assignments/${encodeURIComponent(source.id)}/audio`
		: `${getApiBaseUrl()}/api/student/practice/${encodeURIComponent(source.testId)}/audio`;
}

/**
 * Dựng direct streaming URL cho `<audio crossOrigin="use-credentials">` của
 * đề Listening (assignment hoặc practice), gắn `?org=` khi đa-org và `?_r=`
 * khi bấm Thử lại / tự chữa org để ép trình duyệt gửi request mới.
 */
export function resolveQuizAudioUrl(
	source: QuizTakeSource,
	options?: { orgId?: string | null; retryNonce?: number },
): string {
	const base = quizAudioBaseUrl(source);
	const params = new URLSearchParams();
	const orgId = options?.orgId?.trim();
	if (orgId) {
		params.set("org", orgId);
	}
	if (
		typeof options?.retryNonce === "number" &&
		Number.isInteger(options.retryNonce) &&
		options.retryNonce > 0
	) {
		params.set("_r", String(options.retryNonce));
	}
	const query = params.toString();
	return query ? `${base}?${query}` : base;
}

export interface AudioMediaErrorEventLike {
	currentTarget?: {
		error?: { code?: number } | null;
	} | null;
}

/**
 * Quản lý direct streaming `<audio>` cho bài nghe học viên (cả take và review):
 * - Mount URL ngay ở frame đầu (không chờ tải 100% file vào RAM).
 * - Khi `<audio>` bắn `onError`, probe 1 lần với `cache: "no-store"` và
 *   `Range: bytes=0-0` tới URL sạch để tự `reauth()` (401), tự điều hướng
 *   role sai (403 TEACHER_ON_STUDENT_PORTAL), hoặc tự xoá org stale + retry
 *   đúng 1 lần (403 STUDENT_ORG_MISMATCH); lỗi thật thì hiện `"Không tải được
 *   file nghe."` kèm nút `"Thử lại"`.
 */
export function useQuizAudioStream(
	source: QuizTakeSource | null,
	options?: {
		onAuthError?: () => void;
		probeTimeoutMs?: number;
	},
): {
	audioSrc: string | null;
	audioLoading: boolean;
	audioError: boolean;
	onAudioError: (event?: AudioMediaErrorEventLike) => void;
	retry: () => void;
} {
	const activeOrgId = useSyncExternalStore(
		subscribeActiveStudentOrg,
		getActiveStudentOrgId,
		() => null,
	);
	const sourceKind = source?.kind ?? null;
	const sourceId = source === null ? null : quizTakeSourceId(source);

	const [audioError, setAudioError] = useState(false);
	const [retryNonce, setRetryNonce] = useState(0);
	const [healedOrgId, setHealedOrgId] = useState<string | null>(null);

	const onAuthErrorRef = useRef(options?.onAuthError);
	onAuthErrorRef.current = options?.onAuthError;
	const probeTimeoutMs = options?.probeTimeoutMs ?? AUDIO_PROBE_TIMEOUT_MS;

	const probeRef = useRef<{
		controller: AbortController | null;
		generation: number;
		inFlightSrc: string | null;
	}>({
		controller: null,
		generation: 0,
		inFlightSrc: null,
	});

	const prevSourceRef = useRef<{
		kind: QuizTakeSource["kind"] | null;
		id: string | null;
	}>({ kind: sourceKind, id: sourceId });
	const prevOrgRef = useRef<string | null>(activeOrgId);

	useEffect(() => {
		const sourceChanged =
			prevSourceRef.current.kind !== sourceKind ||
			prevSourceRef.current.id !== sourceId;
		const orgChanged = prevOrgRef.current !== activeOrgId;
		prevSourceRef.current = { kind: sourceKind, id: sourceId };
		prevOrgRef.current = activeOrgId;

		if (sourceChanged || orgChanged) {
			probeRef.current.generation += 1;
			probeRef.current.controller?.abort();
			probeRef.current.controller = null;
			probeRef.current.inFlightSrc = null;
			setAudioError(false);
		}
		if (sourceChanged) {
			setRetryNonce(0);
			setHealedOrgId(null);
		} else if (orgChanged && activeOrgId !== null) {
			// Học viên chủ động đổi sang org mới: xóa cờ self-heal cũ để gắn `?org=` mới.
			setHealedOrgId(null);
		}
	}, [sourceKind, sourceId, activeOrgId]);

	useEffect(() => {
		return () => {
			probeRef.current.generation += 1;
			probeRef.current.controller?.abort();
			probeRef.current.controller = null;
			probeRef.current.inFlightSrc = null;
		};
	}, []);

	const effectiveOrgId =
		activeOrgId && activeOrgId !== healedOrgId ? activeOrgId : null;
	const audioSrc =
		sourceKind && sourceId
			? resolveQuizAudioUrl(
					sourceKind === "assignment"
						? { kind: "assignment", id: sourceId }
						: { kind: "practice", testId: sourceId },
					{ orgId: effectiveOrgId, retryNonce },
				)
			: null;

	const onAudioError = useCallback(
		(event?: AudioMediaErrorEventLike) => {
			if (event?.currentTarget?.error?.code === MEDIA_ERR_ABORTED) {
				return;
			}
			if (!sourceKind || !sourceId || !audioSrc || audioError) {
				return;
			}
			if (probeRef.current.inFlightSrc === audioSrc) {
				return;
			}

			probeRef.current.controller?.abort();
			const myGeneration = probeRef.current.generation + 1;
			const controller = new AbortController();
			probeRef.current = {
				controller,
				generation: myGeneration,
				inFlightSrc: audioSrc,
			};

			const probeSource: QuizTakeSource =
				sourceKind === "assignment"
					? { kind: "assignment", id: sourceId }
					: { kind: "practice", testId: sourceId };
			const probeUrl = resolveQuizAudioUrl(probeSource);

			const timerId = setTimeout(() => {
				controller.abort();
			}, probeTimeoutMs);

			void (async () => {
				try {
					const res = await fetch(probeUrl, {
						method: "GET",
						credentials: "include",
						cache: "no-store",
						headers: getStudentHeaders(
							{ Accept: "audio/*", Range: "bytes=0-0" },
							effectiveOrgId,
						),
						signal: controller.signal,
					});
					if (probeRef.current.generation !== myGeneration) {
						void res.body?.cancel().catch(() => {});
						return;
					}
					if (res.status === 401) {
						void res.body?.cancel().catch(() => {});
						(onAuthErrorRef.current ?? reauth)();
						return;
					}
					if (res.status === 403) {
						const { code } = await parseErrorBody(res);
						if (probeRef.current.generation !== myGeneration) {
							return;
						}
						if (code === ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL) {
							redirectToLoginForWrongRole();
							return;
						}
						if (code === STUDENT_ERROR_CODES.ORG_MISMATCH && effectiveOrgId) {
							setHealedOrgId(effectiveOrgId);
							if (getActiveStudentOrgId() === effectiveOrgId) {
								clearActiveStudentOrgId();
								void studentQueryClient.invalidateQueries({
									queryKey: ["student", "orgs"],
									exact: true,
								});
							}
							setRetryNonce((prev) => prev + 1);
							return;
						}
						setAudioError(true);
						return;
					}
					void res.body?.cancel().catch(() => {});
					setAudioError(true);
				} catch {
					if (probeRef.current.generation !== myGeneration) {
						return;
					}
					setAudioError(true);
				} finally {
					clearTimeout(timerId);
					if (probeRef.current.generation === myGeneration) {
						probeRef.current.controller = null;
						probeRef.current.inFlightSrc = null;
					}
				}
			})();
		},
		[
			audioError,
			audioSrc,
			effectiveOrgId,
			probeTimeoutMs,
			sourceId,
			sourceKind,
		],
	);

	const retry = useCallback(() => {
		probeRef.current.generation += 1;
		probeRef.current.controller?.abort();
		probeRef.current.controller = null;
		probeRef.current.inFlightSrc = null;
		setAudioError(false);
		setRetryNonce((prev) => prev + 1);
	}, []);

	return {
		audioSrc,
		audioLoading: false,
		audioError,
		onAudioError,
		retry,
	};
}

async function fetchStudentAudioObjectUrl(
	url: string,
	signal?: AbortSignal,
	timeoutMs: number = AUDIO_FETCH_TIMEOUT_MS,
): Promise<string> {
	const controller = new AbortController();
	const onExternalAbort = () => controller.abort();
	if (signal?.aborted) {
		controller.abort();
	} else {
		signal?.addEventListener("abort", onExternalAbort, { once: true });
	}
	const timerId = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const headers = getStudentHeaders({ Accept: "audio/*" });
		const sentOrgId = headers["x-student-org-id"];
		let res = await fetch(url, {
			method: "GET",
			credentials: "include",
			headers,
			signal: controller.signal,
		});
		if (!res.ok) {
			let { code } = await parseErrorBody(res);
			if (
				res.status === 403 &&
				code === STUDENT_ERROR_CODES.ORG_MISMATCH &&
				sentOrgId
			) {
				if (getActiveStudentOrgId() === sentOrgId) {
					clearActiveStudentOrgId();
					void studentQueryClient.invalidateQueries({
						queryKey: ["student", "orgs"],
						exact: true,
					});
				}
				res = await fetch(url, {
					method: "GET",
					credentials: "include",
					headers: getStudentHeaders({ Accept: "audio/*" }, null),
					signal: controller.signal,
				});
				if (!res.ok) {
					({ code } = await parseErrorBody(res));
					throw createQuizHttpError(
						res.status,
						`Request failed with status ${res.status}`,
						{ code },
					);
				}
			} else {
				throw createQuizHttpError(
					res.status,
					`Request failed with status ${res.status}`,
					{
						code,
						sentOrgId,
					},
				);
			}
		}
		const type = normalizeMediaType(res.headers.get("Content-Type") ?? "");
		if (!Object.hasOwn(LIBRARY_AUDIO_MIME, type)) {
			await res.body?.cancel().catch(() => {});
			throw new HttpError(
				res.status,
				"Unexpected listening audio content type",
			);
		}
		const blob = new Blob([await res.blob()], { type });
		return URL.createObjectURL(blob);
	} finally {
		clearTimeout(timerId);
		signal?.removeEventListener("abort", onExternalAbort);
	}
}

/**
 * Tải audio Listening từ `/api/student/assignments/:assignmentId/audio` về blob
 * URL (#702) — giữ tương thích ngược cho caller ngoài luồng streaming trực tiếp.
 */
export async function fetchAssignmentAudioObjectUrl(
	assignmentId: string,
	signal?: AbortSignal,
	timeoutMs?: number,
): Promise<string> {
	const url = `${getApiBaseUrl()}/api/student/assignments/${encodeURIComponent(assignmentId)}/audio`;
	return fetchStudentAudioObjectUrl(url, signal, timeoutMs);
}

/**
 * Tải audio Listening của đề tự luyện từ `/api/student/practice/:testId/audio`
 * về blob URL — giữ tương thích ngược cho caller ngoài luồng streaming trực tiếp.
 */
export async function fetchPracticeAudioObjectUrl(
	testId: string,
	signal?: AbortSignal,
	timeoutMs?: number,
): Promise<string> {
	const url = `${getApiBaseUrl()}/api/student/practice/${encodeURIComponent(testId)}/audio`;
	return fetchStudentAudioObjectUrl(url, signal, timeoutMs);
}

export function useQuizAudioObjectUrl(source: QuizTakeSource | null): {
	audioSrc: string | null;
	audioLoading: boolean;
	audioError: boolean;
} {
	const [audioSrc, setAudioSrc] = useState<string | null>(null);
	const [audioLoading, setAudioLoading] = useState(false);
	const [audioError, setAudioError] = useState(false);

	const sourceKind = source?.kind ?? null;
	const sourceId =
		source === null
			? null
			: source.kind === "assignment"
				? source.id
				: source.testId;

	useEffect(() => {
		setAudioSrc(null);
		if (!sourceKind || !sourceId) {
			setAudioLoading(false);
			setAudioError(false);
			return;
		}
		const controller = new AbortController();
		let objectUrl: string | null = null;
		setAudioLoading(true);
		setAudioError(false);

		const load =
			sourceKind === "assignment"
				? fetchAssignmentAudioObjectUrl(sourceId, controller.signal)
				: fetchPracticeAudioObjectUrl(sourceId, controller.signal);

		void load
			.then((url) => {
				if (controller.signal.aborted) {
					URL.revokeObjectURL(url);
					return;
				}
				objectUrl = url;
				setAudioSrc(url);
				setAudioLoading(false);
			})
			.catch(() => {
				if (controller.signal.aborted) {
					return;
				}
				setAudioSrc(null);
				setAudioError(true);
				setAudioLoading(false);
			});

		return () => {
			controller.abort();
			if (objectUrl) {
				URL.revokeObjectURL(objectUrl);
			}
		};
	}, [sourceKind, sourceId]);

	return { audioSrc, audioLoading, audioError };
}

export function useAssignmentAudioObjectUrl(assignmentId: string | null): {
	audioSrc: string | null;
	audioLoading: boolean;
	audioError: boolean;
} {
	return useQuizAudioObjectUrl(
		assignmentId ? { kind: "assignment", id: assignmentId } : null,
	);
}

/**
 * Ghi media mới vào cache take payload — cache là nguồn sự thật duy nhất
 * của take screen (không giữ bản sao state riêng dễ lệch server).
 */
export async function setQuizDetailMedia(
	queryClient: QueryClient,
	source: QuizTakeSource,
	media: QuizAttemptMedia | null,
): Promise<void> {
	const { queryKey } = quizDetailQueryOptions(source);
	// Refetch đang bay (sau hủy/conflict) có thể trả về sau và đè media mới
	// bằng dữ liệu cũ — hủy nó trước khi ghi.
	await queryClient.cancelQueries({ queryKey });
	const prevUpdatedAt = queryClient.getQueryState(queryKey)?.dataUpdatedAt;
	queryClient.setQueryData<StudentQuizDetail>(
		queryKey,
		(detail) =>
			detail?.attempt
				? { ...detail, attempt: { ...detail.attempt, media } }
				: detail,
		prevUpdatedAt ? { updatedAt: prevUpdatedAt } : undefined,
	);
}

/**
 * Thêm một file bài nói mới vào `attempt.mediaItems` và đồng bộ `attempt.media`
 * trong cache take payload — giữ nguyên `dataUpdatedAt` cho đồng hồ đếm ngược.
 */
export async function appendQuizDetailMediaItem(
	queryClient: QueryClient,
	source: QuizTakeSource,
	item: QuizAttemptMediaItem,
	mirrorMedia: QuizAttemptMedia,
): Promise<void> {
	const { queryKey } = quizDetailQueryOptions(source);
	await queryClient.cancelQueries({ queryKey });
	const prevUpdatedAt = queryClient.getQueryState(queryKey)?.dataUpdatedAt;
	queryClient.setQueryData<StudentQuizDetail>(
		queryKey,
		(detail) => {
			if (!detail?.attempt) return detail;
			const currentItems = resolveAttemptMediaItems(detail.attempt);
			const nextItems = [
				...currentItems.filter((existing) => existing.id !== item.id),
				item,
			].sort((a, b) => {
				if (a.position !== b.position) return a.position - b.position;
				if (a.uploadedAt !== b.uploadedAt) {
					return a.uploadedAt < b.uploadedAt ? -1 : 1;
				}
				return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
			});
			return {
				...detail,
				attempt: {
					...detail.attempt,
					media: mirrorMedia,
					mediaItems: nextItems,
				},
			};
		},
		prevUpdatedAt ? { updatedAt: prevUpdatedAt } : undefined,
	);
}

/**
 * Xoá một file bài nói theo `mediaId` khỏi `attempt.mediaItems` và đồng bộ
 * `attempt.media` trong cache take payload — giữ nguyên `dataUpdatedAt`.
 */
export async function removeQuizDetailMediaItem(
	queryClient: QueryClient,
	source: QuizTakeSource,
	mediaId: string,
	nextMirrorMedia: QuizAttemptMedia | null,
): Promise<void> {
	const { queryKey } = quizDetailQueryOptions(source);
	await queryClient.cancelQueries({ queryKey });
	const prevUpdatedAt = queryClient.getQueryState(queryKey)?.dataUpdatedAt;
	queryClient.setQueryData<StudentQuizDetail>(
		queryKey,
		(detail) => {
			if (!detail?.attempt) return detail;
			const currentItems = resolveAttemptMediaItems(detail.attempt);
			const nextItems = currentItems.filter(
				(existing) => existing.id !== mediaId,
			);
			return {
				...detail,
				attempt: {
					...detail.attempt,
					media: nextMirrorMedia,
					mediaItems: nextItems,
				},
			};
		},
		prevUpdatedAt ? { updatedAt: prevUpdatedAt } : undefined,
	);
}
