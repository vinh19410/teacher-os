import { queryOptions } from "@tanstack/react-query";
import type {
	VocabLibraryCourse,
	VocabLibraryDeck,
} from "@teacher-os/api/contracts";
import { HttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "./api-base-url";

export const VOCAB_LIBRARY_STALE_TIME_MS = 5 * 60_000;

export const vocabLibraryCoursesQueryKey = [
	"kernel",
	"vocab-library",
	"courses",
] as const;

export const vocabLibraryCourseDecksQueryKey = (courseId: string) =>
	["kernel", "vocab-library", "decks", courseId] as const;

async function fetchVocabLibraryJson<T>(
	path: string,
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<T> {
	const res = await fetch(`${baseUrl}${path}`, {
		credentials: "include",
		signal,
	});
	const raw: unknown = await res.json().catch(() => null);
	if (!res.ok) {
		const record =
			raw != null && typeof raw === "object"
				? (raw as Record<string, unknown>)
				: null;
		const error =
			record && typeof record.error === "string"
				? record.error
				: `HTTP ${res.status}`;
		const code =
			record && typeof record.code === "string" ? record.code : error;
		const reason =
			record && typeof record.reason === "string" ? record.reason : code;
		throw new HttpError(res.status, error, { code, reason });
	}
	return raw as T;
}

export async function fetchVocabLibraryCourses(
	baseUrl?: string,
	signal?: AbortSignal,
): Promise<{ courses: VocabLibraryCourse[] }> {
	return fetchVocabLibraryJson<{ courses: VocabLibraryCourse[] }>(
		"/api/kernel/vocab-library/courses",
		baseUrl,
		signal,
	);
}

export async function fetchVocabLibraryCourseDecks(
	courseId: string,
	baseUrl?: string,
	signal?: AbortSignal,
): Promise<{ decks: VocabLibraryDeck[] }> {
	return fetchVocabLibraryJson<{ decks: VocabLibraryDeck[] }>(
		`/api/kernel/vocab-library/courses/${encodeURIComponent(courseId)}/decks`,
		baseUrl,
		signal,
	);
}

export function vocabLibraryCoursesQueryOptions(baseUrl?: string) {
	return queryOptions({
		queryKey: vocabLibraryCoursesQueryKey,
		queryFn: ({ signal }) => fetchVocabLibraryCourses(baseUrl, signal),
		staleTime: VOCAB_LIBRARY_STALE_TIME_MS,
	});
}

export function vocabLibraryCourseDecksQueryOptions(
	courseId: string,
	baseUrl?: string,
) {
	return queryOptions({
		queryKey: vocabLibraryCourseDecksQueryKey(courseId),
		queryFn: ({ signal }) =>
			fetchVocabLibraryCourseDecks(courseId, baseUrl, signal),
		staleTime: VOCAB_LIBRARY_STALE_TIME_MS,
	});
}
