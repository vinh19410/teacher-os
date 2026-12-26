import { queryOptions } from "@tanstack/react-query";
import type {
	AssignStudyPackInput,
	ClassStudyPackAssignmentSubmissionsResponse,
	ClassStudyPacksResponse,
	StudyPackCreateInput,
	StudyPackDetailView,
	StudyPackItemDetailView,
	StudyPackSummaryView,
	StudyPackUpdateInput,
} from "@teacher-os/api/contracts";
import { LIBRARY_AUDIO_MIME } from "@teacher-os/api/library-contracts";
import { HttpError, type HttpErrorOptions } from "@/lib/kernel-load-state";
import { parsePrivatePromptsError } from "@/lib/private-prompts-error";
import { getApiBaseUrl } from "./api-base-url";

export const STUDY_PACK_STALE_TIME_MS = 60_000;
export const STUDY_PACK_SUBMISSIONS_STALE_TIME_MS = 15_000;

export const studyPacksQueryKey = ["study-packs"] as const;
export const studyPackDetailQueryKey = (packId: string) =>
	["study-pack-detail", packId] as const;
export const studyPackItemDetailAllQueryKey = (packId: string) =>
	["study-pack-item-detail", packId] as const;
export const studyPackItemDetailQueryKey = (packId: string, itemId: string) =>
	["study-pack-item-detail", packId, itemId] as const;
export const classStudyPacksAllQueryKey = ["class-study-packs"] as const;
export const classStudyPacksQueryKey = (classId: string) =>
	["class-study-packs", classId] as const;
export const classStudyPackSubmissionsQueryKey = (
	classId: string,
	assignmentId: string,
) => ["class-study-pack-submissions", classId, assignmentId] as const;

export class StudyPackApiError extends HttpError {
	readonly studyPackErrorCode: string;

	constructor(
		status: number,
		errorCode: string,
		options?: Pick<HttpErrorOptions, "code" | "reason" | "privatePrompts">,
	) {
		super(status, errorCode, {
			code: options?.code ?? errorCode,
			reason: options?.reason ?? options?.code ?? errorCode,
			privatePrompts: options?.privatePrompts,
		});
		this.name = "StudyPackApiError";
		this.studyPackErrorCode = errorCode;
	}
}

async function requestJson<T>(
	method: "GET" | "POST" | "PUT" | "DELETE",
	path: string,
	body?: unknown,
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<T> {
	const init: RequestInit = {
		method,
		credentials: "include",
		signal,
	};
	if (method === "POST" || method === "PUT") {
		init.headers = { "content-type": "application/json" };
		init.body = JSON.stringify(body ?? {});
	}
	const res = await fetch(`${baseUrl}${path}`, init);
	const raw: unknown = await res.json().catch(() => null);
	if (!res.ok) {
		const record =
			raw != null && typeof raw === "object"
				? (raw as Record<string, unknown>)
				: null;
		const error =
			record && typeof record.error === "string"
				? record.error
				: "request-failed";
		const code =
			record && typeof record.code === "string" ? record.code : error;
		const reason =
			record && typeof record.reason === "string" ? record.reason : code;
		throw new StudyPackApiError(res.status, error, {
			code,
			reason,
			privatePrompts: parsePrivatePromptsError(raw),
		});
	}
	return raw as T;
}

export async function fetchStudyPacks(
	baseUrl?: string,
	signal?: AbortSignal,
): Promise<{ packs: StudyPackSummaryView[] }> {
	return requestJson<{ packs: StudyPackSummaryView[] }>(
		"GET",
		"/api/study-packs",
		undefined,
		baseUrl,
		signal,
	);
}

export function studyPacksQueryOptions(baseUrl?: string) {
	return queryOptions({
		queryKey: studyPacksQueryKey,
		queryFn: ({ signal }) => fetchStudyPacks(baseUrl, signal),
		staleTime: STUDY_PACK_STALE_TIME_MS,
	});
}

export async function fetchStudyPackDetail(
	packId: string,
	baseUrl?: string,
	signal?: AbortSignal,
): Promise<{ pack: StudyPackDetailView }> {
	return requestJson<{ pack: StudyPackDetailView }>(
		"GET",
		`/api/study-packs/${encodeURIComponent(packId)}`,
		undefined,
		baseUrl,
		signal,
	);
}

export function studyPackDetailQueryOptions(packId: string, baseUrl?: string) {
	return queryOptions({
		queryKey: studyPackDetailQueryKey(packId),
		queryFn: ({ signal }) => fetchStudyPackDetail(packId, baseUrl, signal),
		staleTime: STUDY_PACK_STALE_TIME_MS,
	});
}

export async function createStudyPack(
	input: StudyPackCreateInput,
	baseUrl?: string,
): Promise<{ pack: StudyPackDetailView }> {
	return requestJson<{ pack: StudyPackDetailView }>(
		"POST",
		"/api/study-packs",
		input,
		baseUrl,
	);
}

export async function updateStudyPack(
	packId: string,
	input: StudyPackUpdateInput,
	baseUrl?: string,
): Promise<{ pack: StudyPackDetailView }> {
	return requestJson<{ pack: StudyPackDetailView }>(
		"PUT",
		`/api/study-packs/${encodeURIComponent(packId)}`,
		input,
		baseUrl,
	);
}

export async function deleteStudyPack(
	packId: string,
	baseUrl?: string,
): Promise<{ ok: true }> {
	return requestJson<{ ok: true }>(
		"DELETE",
		`/api/study-packs/${encodeURIComponent(packId)}`,
		undefined,
		baseUrl,
	);
}

export async function cloneStudyPack(
	packId: string,
	baseUrl?: string,
): Promise<{ pack: StudyPackDetailView }> {
	return requestJson<{ pack: StudyPackDetailView }>(
		"POST",
		`/api/study-packs/${encodeURIComponent(packId)}/clone`,
		{},
		baseUrl,
	);
}

export async function fetchClassStudyPacks(
	classId: string,
	baseUrl?: string,
	signal?: AbortSignal,
): Promise<ClassStudyPacksResponse> {
	return requestJson<ClassStudyPacksResponse>(
		"GET",
		`/api/classes/${encodeURIComponent(classId)}/study-packs`,
		undefined,
		baseUrl,
		signal,
	);
}

export function classStudyPacksQueryOptions(classId: string, baseUrl?: string) {
	return queryOptions({
		queryKey: classStudyPacksQueryKey(classId),
		queryFn: ({ signal }) => fetchClassStudyPacks(classId, baseUrl, signal),
		staleTime: STUDY_PACK_STALE_TIME_MS,
	});
}

export async function assignStudyPackToClass(
	classId: string,
	input: AssignStudyPackInput,
	baseUrl?: string,
): Promise<ClassStudyPacksResponse> {
	return requestJson<ClassStudyPacksResponse>(
		"POST",
		`/api/classes/${encodeURIComponent(classId)}/study-packs`,
		input,
		baseUrl,
	);
}

export async function cancelClassStudyPack(
	classId: string,
	classPackId: string,
	baseUrl?: string,
): Promise<ClassStudyPacksResponse> {
	return requestJson<ClassStudyPacksResponse>(
		"DELETE",
		`/api/classes/${encodeURIComponent(classId)}/study-packs/${encodeURIComponent(classPackId)}`,
		undefined,
		baseUrl,
	);
}

export async function fetchClassStudyPackAssignmentSubmissions(
	classId: string,
	assignmentId: string,
	signal?: AbortSignal,
	baseUrl?: string,
): Promise<ClassStudyPackAssignmentSubmissionsResponse> {
	return requestJson<ClassStudyPackAssignmentSubmissionsResponse>(
		"GET",
		`/api/classes/${encodeURIComponent(classId)}/study-packs/assignments/${encodeURIComponent(assignmentId)}/submissions`,
		undefined,
		baseUrl,
		signal,
	);
}

export function classStudyPackSubmissionsQueryOptions(
	classId: string,
	assignmentId: string,
	baseUrl?: string,
) {
	return queryOptions({
		queryKey: classStudyPackSubmissionsQueryKey(classId, assignmentId),
		queryFn: ({ signal }) =>
			fetchClassStudyPackAssignmentSubmissions(
				classId,
				assignmentId,
				signal,
				baseUrl,
			),
		staleTime: STUDY_PACK_SUBMISSIONS_STALE_TIME_MS,
	});
}

async function fetchAudioBlobObjectUrl(
	url: string,
	signal?: AbortSignal,
): Promise<string> {
	const res = await fetch(url, { credentials: "include", signal });
	if (!res.ok) {
		await res.body?.cancel().catch(() => {});
		throw new Error(`Audio fetch failed (${res.status})`);
	}
	const rawType = (res.headers.get("Content-Type") ?? "").toLowerCase();
	const mimeType = rawType.split(";")[0]?.trim() ?? "";
	if (!Object.hasOwn(LIBRARY_AUDIO_MIME, mimeType)) {
		await res.body?.cancel().catch(() => {});
		throw new Error("Unexpected listening audio content type");
	}
	const blob = new Blob([await res.blob()], { type: mimeType });
	return URL.createObjectURL(blob);
}

/**
 * Fetches full detail of a single study pack item (content, questions, audio metadata).
 */
export async function getStudyPackItemDetail(
	packId: string,
	itemId: string,
	baseUrl?: string,
	signal?: AbortSignal,
): Promise<StudyPackItemDetailView> {
	const data = await requestJson<{ item: StudyPackItemDetailView }>(
		"GET",
		`/api/study-packs/${encodeURIComponent(packId)}/items/${encodeURIComponent(itemId)}`,
		undefined,
		baseUrl,
		signal,
	);
	return data.item;
}

export function studyPackItemDetailQueryOptions(
	packId: string,
	itemId: string,
	baseUrl?: string,
) {
	return queryOptions({
		queryKey: studyPackItemDetailQueryKey(packId, itemId),
		queryFn: ({ signal }) =>
			getStudyPackItemDetail(packId, itemId, baseUrl, signal),
		staleTime: STUDY_PACK_STALE_TIME_MS,
	});
}

/**
 * Streams a study pack item's listening audio and returns a Blob object URL.
 */
export async function fetchStudyPackItemAudio(
	packId: string,
	itemId: string,
	signal?: AbortSignal,
	baseUrl: string = getApiBaseUrl(),
): Promise<string> {
	return fetchAudioBlobObjectUrl(
		`${baseUrl}/api/study-packs/${encodeURIComponent(packId)}/items/${encodeURIComponent(itemId)}/audio`,
		signal,
	);
}

export async function fetchStudyPackExerciseAudioObjectUrl(
	exerciseId: string,
	signal?: AbortSignal,
	baseUrl: string = getApiBaseUrl(),
): Promise<string> {
	return fetchAudioBlobObjectUrl(
		`${baseUrl}/api/study-packs/exercises/${encodeURIComponent(exerciseId)}/audio`,
		signal,
	);
}
