import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	STUDENT_ERROR_CODES,
	type VocabAnswerInput,
	type VocabCardMutationResponse,
	type VocabLearnCommitInput,
	type VocabOverview,
	type VocabSessionData,
	type VocabStudentLibraryCoursesResponse,
	type VocabStudentLibraryDecksResponse,
	type VocabSuggestionMutationResponse,
	vocabCardMutationResponseSchema,
	vocabOverviewSchema,
	vocabSessionDataSchema,
	vocabStudentLibraryCoursesResponseSchema,
	vocabStudentLibraryDecksResponseSchema,
	vocabSuggestionMutationResponseSchema,
} from "@teacher-os/api/contracts";
import { normalizeMediaType } from "@teacher-os/api/lib/quiz-media";
import { normalizeVocabImageMimeType } from "@teacher-os/api/lib/vocab-media";
import {
	HttpError,
	healStudentOrgMismatch,
	isTeacherOnStudentPortalError,
	redirectToLoginForWrongRole,
	studentQueryClient,
} from "@/lib/query-client";
import {
	clearActiveStudentOrgId,
	getActiveStudentOrgId,
} from "@/lib/student-org-storage";
import { getApiBaseUrl, getStudentHeaders } from "./student";

async function extractErrorCode(res: Response): Promise<string | undefined> {
	try {
		const body = (await res.json()) as { code?: string; error?: string };
		return body.code ?? body.error;
	} catch {
		return undefined;
	}
}

async function parseErrorAndThrow(
	res: Response,
	sentOrgId?: string,
): Promise<never> {
	const code = await extractErrorCode(res);
	const error = new HttpError(
		res.status,
		`Request failed with status ${res.status}`,
		{
			code,
			sentOrgId,
		},
	);
	if (isTeacherOnStudentPortalError(error)) {
		redirectToLoginForWrongRole();
	}
	throw error;
}

async function parseWriteErrorAndThrow(
	res: Response,
	sentOrgId?: string,
): Promise<never> {
	const code = await extractErrorCode(res);
	if (res.status === 403 && code === STUDENT_ERROR_CODES.ORG_MISMATCH) {
		healStudentOrgMismatch();
	}
	const error = new HttpError(
		res.status,
		`Request failed with status ${res.status}`,
		{
			code,
			sentOrgId,
		},
	);
	if (isTeacherOnStudentPortalError(error)) {
		redirectToLoginForWrongRole();
	}
	throw error;
}

export async function fetchVocabOverview(): Promise<VocabOverview> {
	const headers = getStudentHeaders();
	const sentOrgId = headers["x-student-org-id"];
	const res = await fetch(`${getApiBaseUrl()}/api/student/vocab/overview`, {
		method: "GET",
		headers,
		credentials: "include",
	});
	if (!res.ok) {
		await parseErrorAndThrow(res, sentOrgId);
	}
	const data = (await res.json()) as unknown;
	return vocabOverviewSchema.parse(data);
}

export async function fetchVocabSessionData(
	deckId: string,
): Promise<VocabSessionData> {
	const headers = getStudentHeaders();
	const sentOrgId = headers["x-student-org-id"];
	const res = await fetch(
		`${getApiBaseUrl()}/api/student/vocab/decks/${encodeURIComponent(deckId)}/session-data`,
		{
			method: "GET",
			headers,
			credentials: "include",
		},
	);
	if (!res.ok) {
		await parseErrorAndThrow(res, sentOrgId);
	}
	const data = (await res.json()) as unknown;
	return vocabSessionDataSchema.parse(data);
}

export async function postVocabAnswer(
	payload: VocabAnswerInput,
): Promise<VocabCardMutationResponse> {
	const headers = getStudentHeaders({
		"Content-Type": "application/json",
	});
	const sentOrgId = headers["x-student-org-id"];
	const res = await fetch(`${getApiBaseUrl()}/api/student/vocab/answer`, {
		method: "POST",
		headers,
		credentials: "include",
		body: JSON.stringify(payload),
	});
	if (!res.ok) {
		await parseWriteErrorAndThrow(res, sentOrgId);
	}
	const data = (await res.json()) as unknown;
	return vocabCardMutationResponseSchema.parse(data);
}

export async function postVocabLearnCommit(
	payload: VocabLearnCommitInput,
): Promise<VocabCardMutationResponse> {
	const headers = getStudentHeaders({
		"Content-Type": "application/json",
	});
	const sentOrgId = headers["x-student-org-id"];
	const res = await fetch(`${getApiBaseUrl()}/api/student/vocab/learn-commit`, {
		method: "POST",
		headers,
		credentials: "include",
		body: JSON.stringify(payload),
	});
	if (!res.ok) {
		await parseWriteErrorAndThrow(res, sentOrgId);
	}
	const data = (await res.json()) as unknown;
	return vocabCardMutationResponseSchema.parse(data);
}

const AUDIO_RETRY_DELAY_MS = 150;

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
	if (signal?.aborted) return true;
	return err instanceof DOMException && err.name === "AbortError";
}

function waitForRetry(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new DOMException("Aborted", "AbortError"));
			return;
		}
		const onAbort = () => {
			clearTimeout(timer);
			reject(new DOMException("Aborted", "AbortError"));
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

async function fetchWithTransientRetry(
	url: string,
	init: RequestInit,
	retryTransient: boolean,
): Promise<Response> {
	const signal = init.signal ?? undefined;
	try {
		const res = await fetch(url, init);
		if (retryTransient && res.status >= 500 && res.status < 600) {
			await res.body?.cancel().catch(() => undefined);
			await waitForRetry(AUDIO_RETRY_DELAY_MS, signal);
			return await fetch(url, init);
		}
		return res;
	} catch (err) {
		if (!retryTransient || isAbortError(err, signal)) {
			throw err;
		}
		await waitForRetry(AUDIO_RETRY_DELAY_MS, signal);
		return await fetch(url, init);
	}
}

async function fetchVocabMediaObjectUrl(opts: {
	path: string;
	accept: string;
	resolveMimeType: (rawContentType: string) => string | null;
	unexpectedTypeMessage: string;
	signal?: AbortSignal;
	retryTransient?: boolean;
}): Promise<string> {
	const url = `${getApiBaseUrl()}${opts.path}`;
	const headers = getStudentHeaders({ Accept: opts.accept });
	const sentOrgId = headers["x-student-org-id"];
	const retryTransient = opts.retryTransient === true;
	let res = await fetchWithTransientRetry(
		url,
		{
			method: "GET",
			headers,
			credentials: "include",
			signal: opts.signal,
		},
		retryTransient,
	);
	if (!res.ok) {
		const code = await extractErrorCode(res);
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
			res = await fetchWithTransientRetry(
				url,
				{
					method: "GET",
					headers: getStudentHeaders({ Accept: opts.accept }, null),
					credentials: "include",
					signal: opts.signal,
				},
				retryTransient,
			);
			if (!res.ok) {
				await parseErrorAndThrow(res);
			}
		} else {
			const error = new HttpError(
				res.status,
				`Request failed with status ${res.status}`,
				{ code, sentOrgId },
			);
			if (isTeacherOnStudentPortalError(error)) {
				redirectToLoginForWrongRole();
			}
			throw error;
		}
	}
	const type = opts.resolveMimeType(res.headers.get("Content-Type") ?? "");
	if (!type) {
		throw new HttpError(res.status, opts.unexpectedTypeMessage);
	}
	const blob = new Blob([await res.blob()], { type });
	return URL.createObjectURL(blob);
}

export async function fetchVocabAudioObjectUrl(
	wordId: string,
	signal?: AbortSignal,
): Promise<string> {
	return fetchVocabMediaObjectUrl({
		path: `/api/student/vocab/audio/${encodeURIComponent(wordId)}`,
		accept: "audio/*",
		resolveMimeType: (raw) => {
			let type = normalizeMediaType(raw);
			if (type === "audio/mp3" || type === "audio/x-mp3") {
				type = "audio/mpeg";
			}
			return type.startsWith("audio/") && type.length > "audio/".length
				? type
				: null;
		},
		unexpectedTypeMessage: "Unexpected vocab audio content type",
		signal,
		retryTransient: true,
	});
}

export async function fetchVocabImageObjectUrl(
	wordId: string,
	signal?: AbortSignal,
): Promise<string> {
	return fetchVocabMediaObjectUrl({
		path: `/api/student/vocab/image/${encodeURIComponent(wordId)}`,
		accept: "image/*",
		resolveMimeType: (raw) =>
			normalizeVocabImageMimeType(raw) ??
			(normalizeMediaType(raw) === "image/gif" ? "image/gif" : null),
		unexpectedTypeMessage: "Unexpected vocab image content type",
		signal,
	});
}

export async function acceptVocabSuggestion(
	id: string,
): Promise<VocabSuggestionMutationResponse> {
	const headers = getStudentHeaders({
		"Content-Type": "application/json",
	});
	const sentOrgId = headers["x-student-org-id"];
	const res = await fetch(
		`${getApiBaseUrl()}/api/student/vocab/suggestions/${encodeURIComponent(id)}/accept`,
		{
			method: "POST",
			headers,
			credentials: "include",
			body: JSON.stringify({}),
		},
	);
	if (!res.ok) {
		await parseWriteErrorAndThrow(res, sentOrgId);
	}
	const data = (await res.json()) as unknown;
	return vocabSuggestionMutationResponseSchema.parse(data);
}

export async function dismissVocabSuggestion(
	id: string,
): Promise<VocabSuggestionMutationResponse> {
	const headers = getStudentHeaders({
		"Content-Type": "application/json",
	});
	const sentOrgId = headers["x-student-org-id"];
	const res = await fetch(
		`${getApiBaseUrl()}/api/student/vocab/suggestions/${encodeURIComponent(id)}/dismiss`,
		{
			method: "POST",
			headers,
			credentials: "include",
			body: JSON.stringify({}),
		},
	);
	if (!res.ok) {
		await parseWriteErrorAndThrow(res, sentOrgId);
	}
	const data = (await res.json()) as unknown;
	return vocabSuggestionMutationResponseSchema.parse(data);
}

export async function fetchVocabLibraryCourses(): Promise<VocabStudentLibraryCoursesResponse> {
	const headers = getStudentHeaders();
	const sentOrgId = headers["x-student-org-id"];
	const res = await fetch(
		`${getApiBaseUrl()}/api/student/vocab/library/courses`,
		{
			method: "GET",
			headers,
			credentials: "include",
		},
	);
	if (!res.ok) {
		await parseErrorAndThrow(res, sentOrgId);
	}
	const data = (await res.json()) as unknown;
	return vocabStudentLibraryCoursesResponseSchema.parse(data);
}

export async function fetchVocabLibraryCourseDecks(
	courseId: string,
): Promise<VocabStudentLibraryDecksResponse> {
	const headers = getStudentHeaders();
	const sentOrgId = headers["x-student-org-id"];
	const res = await fetch(
		`${getApiBaseUrl()}/api/student/vocab/library/courses/${encodeURIComponent(courseId)}/decks`,
		{
			method: "GET",
			headers,
			credentials: "include",
		},
	);
	if (!res.ok) {
		await parseErrorAndThrow(res, sentOrgId);
	}
	const data = (await res.json()) as unknown;
	return vocabStudentLibraryDecksResponseSchema.parse(data);
}

export function vocabOverviewQueryOptions() {
	return queryOptions({
		queryKey: ["student", "vocab-overview"] as const,
		queryFn: fetchVocabOverview,
	});
}

export function useVocabOverview() {
	return useQuery(vocabOverviewQueryOptions());
}

export function useVocabSessionData(deckId: string) {
	const queryClient = useQueryClient();
	return useQuery({
		queryKey: ["student", "vocab-session-data", deckId],
		queryFn: async () => {
			const data = await fetchVocabSessionData(deckId);
			void queryClient.invalidateQueries({
				queryKey: ["student", "vocab-overview"],
				refetchType: "none",
			});
			void queryClient.invalidateQueries({
				queryKey: ["student", "vocab-library"],
				refetchType: "none",
			});
			return data;
		},
	});
}

export function vocabLibraryCoursesQueryOptions() {
	return queryOptions({
		queryKey: ["student", "vocab-library", "courses"] as const,
		queryFn: fetchVocabLibraryCourses,
	});
}

export function useVocabLibraryCourses() {
	return useQuery(vocabLibraryCoursesQueryOptions());
}

export function useVocabLibraryCourseDecks(courseId: string | null) {
	return useQuery({
		queryKey: ["student", "vocab-library", "decks", courseId],
		queryFn: () => fetchVocabLibraryCourseDecks(courseId ?? ""),
		enabled: Boolean(courseId),
	});
}
