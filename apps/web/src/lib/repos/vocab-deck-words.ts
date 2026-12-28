import { queryOptions } from "@tanstack/react-query";
import type { VocabTeacherWord } from "@teacher-os/api/contracts";
import { HttpError } from "@/lib/kernel-load-state";
import { getApiBaseUrl } from "./api-base-url";

export const VOCAB_DECK_WORDS_STALE_TIME_MS = 60_000;

export const vocabDeckWordsAllQueryKey = ["vocab-deck-words"] as const;

export const vocabDeckWordsQueryKey = (deckId: string) =>
	[...vocabDeckWordsAllQueryKey, deckId] as const;

export async function fetchVocabDeckWords(
	deckId: string,
	baseUrl: string = getApiBaseUrl(),
	signal?: AbortSignal,
): Promise<VocabTeacherWord[]> {
	const res = await fetch(
		`${baseUrl}/api/kernel/vocab/decks/${encodeURIComponent(deckId)}/words`,
		{ credentials: "include", signal },
	);
	if (!res.ok) {
		throw new HttpError(
			res.status,
			`Failed to load vocab deck words: ${res.status}`,
		);
	}
	return ((await res.json()) as { words: VocabTeacherWord[] }).words;
}

export function vocabDeckWordsQueryOptions(
	deckId: string,
	baseUrl: string = getApiBaseUrl(),
) {
	return queryOptions({
		queryKey: vocabDeckWordsQueryKey(deckId),
		queryFn: ({ signal }) => fetchVocabDeckWords(deckId, baseUrl, signal),
		staleTime: VOCAB_DECK_WORDS_STALE_TIME_MS,
		enabled: deckId.length > 0,
	});
}
