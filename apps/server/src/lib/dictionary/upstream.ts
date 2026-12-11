import type {
	DictionaryExample,
	DictionaryMeaning,
} from "@teacher-os/api/contracts";

export const DICTIONARY_UPSTREAM_TIMEOUT_MS = 4_000;
const MAX_MEANINGS = 4;
const MAX_DEFINITIONS_PER_POS = 3;
const MAX_EXAMPLES = 3;

export interface DictionaryUpstreamPayload {
	phonetic: string | null;
	meanings: DictionaryMeaning[];
	examples: DictionaryExample[];
}

export type DictionaryUpstreamResult =
	| { status: "found"; payload: DictionaryUpstreamPayload }
	| { status: "not_found" }
	| { status: "error"; reason: "timeout" | "upstream_error" };

export interface DictionaryUpstreamClient {
	lookup(word: string): Promise<DictionaryUpstreamResult>;
}

interface RawDictionaryApiEntry {
	phonetic?: unknown;
	phonetics?: Array<{ text?: unknown }>;
	meanings?: Array<{
		partOfSpeech?: unknown;
		definitions?: Array<{
			definition?: unknown;
			example?: unknown;
		}>;
	}>;
}

function parseDictionaryApiBody(
	raw: unknown,
): DictionaryUpstreamPayload | null {
	if (!Array.isArray(raw) || raw.length === 0) return null;
	const entries = raw as RawDictionaryApiEntry[];

	let phonetic: string | null = null;
	const meanings: DictionaryMeaning[] = [];
	const examples: DictionaryExample[] = [];
	const seenExamples = new Set<string>();

	for (const entry of entries) {
		if (
			!phonetic &&
			typeof entry.phonetic === "string" &&
			entry.phonetic.trim()
		) {
			phonetic = entry.phonetic.trim().slice(0, 80);
		}
		if (!phonetic && Array.isArray(entry.phonetics)) {
			for (const ph of entry.phonetics) {
				if (typeof ph?.text === "string" && ph.text.trim()) {
					phonetic = ph.text.trim().slice(0, 80);
					break;
				}
			}
		}

		if (!Array.isArray(entry.meanings)) continue;
		for (const rawMeaning of entry.meanings) {
			if (meanings.length >= MAX_MEANINGS) break;
			const pos =
				typeof rawMeaning?.partOfSpeech === "string"
					? rawMeaning.partOfSpeech.trim().slice(0, 40)
					: "";
			const defs: DictionaryMeaning["definitions"] = [];
			if (Array.isArray(rawMeaning?.definitions)) {
				for (const rawDef of rawMeaning.definitions) {
					if (defs.length >= MAX_DEFINITIONS_PER_POS) break;
					const defText =
						typeof rawDef?.definition === "string"
							? rawDef.definition.trim().slice(0, 400)
							: "";
					if (!defText) continue;
					const exText =
						typeof rawDef?.example === "string" && rawDef.example.trim()
							? rawDef.example.trim().slice(0, 300)
							: null;
					defs.push(
						exText
							? { definition: defText, example: exText }
							: { definition: defText },
					);
					if (
						exText &&
						examples.length < MAX_EXAMPLES &&
						!seenExamples.has(exText)
					) {
						seenExamples.add(exText);
						examples.push({ en: exText });
					}
				}
			}
			if (defs.length > 0) {
				meanings.push({ partOfSpeech: pos, definitions: defs });
			}
		}
	}

	if (meanings.length === 0 && !phonetic) return null;
	return { phonetic, meanings, examples };
}

/**
 * Fallback server-side gọi `api.dictionaryapi.dev` với `AbortSignal.timeout(4_000)`.
 * Tuyệt đối KHÔNG trả URL audio bên thứ 3 về client để giữ CSP `media-src` nghiêm ngặt.
 */
export function createDictionaryApiUpstream(
	fetchImpl: typeof fetch = fetch,
	timeoutMs: number = DICTIONARY_UPSTREAM_TIMEOUT_MS,
): DictionaryUpstreamClient {
	return {
		async lookup(word: string): Promise<DictionaryUpstreamResult> {
			const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`;
			try {
				const res = await fetchImpl(url, {
					method: "GET",
					headers: { Accept: "application/json" },
					signal: AbortSignal.timeout(timeoutMs),
				});
				if (res.status === 404) {
					await res.body?.cancel().catch(() => undefined);
					return { status: "not_found" };
				}
				if (!res.ok) {
					await res.body?.cancel().catch(() => undefined);
					return { status: "error", reason: "upstream_error" };
				}
				const json: unknown = await res.json();
				const payload = parseDictionaryApiBody(json);
				if (!payload) {
					return { status: "not_found" };
				}
				return { status: "found", payload };
			} catch (err) {
				const name =
					err && typeof err === "object" && "name" in err
						? String((err as { name: unknown }).name)
						: "";
				if (name === "TimeoutError" || name === "AbortError") {
					return { status: "error", reason: "timeout" };
				}
				return { status: "error", reason: "upstream_error" };
			}
		},
	};
}

/** DI fake 100% offline cho unit & route tests. */
export function createFakeDictionaryUpstream(
	entries: Record<string, DictionaryUpstreamResult>,
): DictionaryUpstreamClient & { calls: string[] } {
	const calls: string[] = [];
	return {
		calls,
		async lookup(word: string): Promise<DictionaryUpstreamResult> {
			calls.push(word);
			return entries[word] ?? { status: "not_found" };
		},
	};
}
