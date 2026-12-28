import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/kernel-load-state";
import {
	fetchVocabDeckWords,
	VOCAB_DECK_WORDS_STALE_TIME_MS,
	vocabDeckWordsQueryKey,
	vocabDeckWordsQueryOptions,
} from "./vocab-deck-words";

describe("vocab-deck-words repo", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("returns canonical queryKey and 60s staleTime", () => {
		const opts = vocabDeckWordsQueryOptions("deck-1", "http://localhost:8000");
		expect(opts.queryKey).toEqual(vocabDeckWordsQueryKey("deck-1"));
		expect(opts.staleTime).toBe(VOCAB_DECK_WORDS_STALE_TIME_MS);
		expect(opts.enabled).toBe(true);
		expect(
			vocabDeckWordsQueryOptions("", "http://localhost:8000").enabled,
		).toBe(false);
	});

	it("fetches words and throws HttpError on non-ok responses (401/500)", async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({ words: [{ id: "w-1", word: "apple" }] }),
					{
						status: 200,
						headers: { "content-type": "application/json" },
					},
				),
			)
			.mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }));
		vi.stubGlobal("fetch", fetchMock);

		const words = await fetchVocabDeckWords("deck-1", "http://localhost:8000");
		expect(words).toHaveLength(1);
		expect(fetchMock).toHaveBeenCalledWith(
			"http://localhost:8000/api/kernel/vocab/decks/deck-1/words",
			expect.objectContaining({ credentials: "include" }),
		);

		await expect(
			fetchVocabDeckWords("deck-1", "http://localhost:8000"),
		).rejects.toBeInstanceOf(HttpError);
	});
});
