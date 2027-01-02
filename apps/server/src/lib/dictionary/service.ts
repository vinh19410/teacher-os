import {
	DICTIONARY_ERROR_CODES,
	type DictionaryExample,
	type DictionaryLookupResponse,
	type DictionaryMeaning,
} from "@teacher-os/api/contracts";
import {
	dictionaryCache,
	dictionaryViEntry,
	vocabDeck,
	vocabLibraryWord,
	vocabWord,
} from "@teacher-os/db/schema/index";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { studentCanLookUpDeckCondition } from "../vocab-provision";
import {
	baseWordCandidates,
	likelyPartOfSpeech,
	writtenBaseMeaning,
	writtenMeaning,
} from "./english-word-forms";
import type {
	DictionaryUpstreamClient,
	DictionaryUpstreamPayload,
} from "./upstream";

export const DICTIONARY_CACHE_POSITIVE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 ngày
export const DICTIONARY_CACHE_NEGATIVE_TTL_MS = 24 * 60 * 60 * 1000; // 24 giờ

export type DictionaryServiceResult =
	| { ok: true; data: DictionaryLookupResponse }
	| {
			ok: false;
			status: 503 | 504;
			code: typeof DICTIONARY_ERROR_CODES.UPSTREAM_UNAVAILABLE;
			error: string;
	  };

function firstPartyAudioPath(wordId: string): string {
	return `/api/student/dictionary/audio/${encodeURIComponent(wordId)}`;
}

function parseCachedPayload(
	raw: string | null,
): DictionaryUpstreamPayload | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as Partial<DictionaryUpstreamPayload> | null;
		if (!parsed || typeof parsed !== "object") return null;
		return {
			phonetic: typeof parsed.phonetic === "string" ? parsed.phonetic : null,
			meanings: Array.isArray(parsed.meanings)
				? (parsed.meanings as DictionaryMeaning[])
				: [],
			examples: Array.isArray(parsed.examples)
				? (parsed.examples as DictionaryExample[])
				: [],
		};
	} catch {
		return null;
	}
}

function parseWiktionaryViPayload(raw: string | null): {
	meanings: DictionaryMeaning[];
	examples: DictionaryExample[];
} | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as {
			meanings?: unknown;
			examples?: unknown;
		} | null;
		if (!parsed || typeof parsed !== "object") return null;
		return {
			meanings: Array.isArray(parsed.meanings)
				? (parsed.meanings as DictionaryMeaning[])
				: [],
			examples: Array.isArray(parsed.examples)
				? (parsed.examples as DictionaryExample[])
				: [],
		};
	} catch {
		return null;
	}
}

function writtenEntry(
	word: string,
	translation: string | null,
): DictionaryLookupResponse | null {
	if (!translation) return null;
	return {
		word,
		found: true,
		source: "vocab_library",
		phonetic: null,
		translation,
		meanings: [
			{ partOfSpeech: "", definitions: [{ definition: translation }] },
		],
		examples: [],
		audioUrl: null,
	};
}

/**
 * Từ điển Anh–Việt hay xếp một nghĩa hiếm lên đầu (`road`: «đánh hơi theo»,
 * `say`: «vải chéo»). Đưa các nghĩa đúng từ loại lên trước.
 */
function sensesFirst(
	entry: DictionaryLookupResponse,
	partOfSpeech: string,
): DictionaryLookupResponse {
	const fits = (meaning: DictionaryMeaning) =>
		meaning.partOfSpeech === partOfSpeech;
	const fitting = entry.meanings.filter(fits);
	const first = fitting[0]?.definitions[0]?.definition;
	if (!first || entry.meanings[0] === fitting[0]) return entry;
	return {
		...entry,
		translation: first,
		meanings: [...fitting, ...entry.meanings.filter((m) => !fits(m))],
	};
}

/** Tầng 1 và 2: các nguồn có nghĩa tiếng Việt trên D1. */
async function lookupVietnameseEntry(opts: {
	db: Db;
	orgId: string;
	studentId: string;
	word: string;
}): Promise<DictionaryLookupResponse | null> {
	const { db, orgId, studentId, word } = opts;

	// Tầng 1: Tra `vocab_library_word` trong D1 + đối chiếu R2 `audio_key` first-party từ `vocab_word` (org của học viên).
	const [libMatch] = await db
		.select({
			id: vocabLibraryWord.id,
			word: vocabLibraryWord.word,
			ipa: vocabLibraryWord.ipa,
			pos: vocabLibraryWord.pos,
			translation: vocabLibraryWord.translation,
			sentenceEn: vocabLibraryWord.sentenceEn,
			sentenceVi: vocabLibraryWord.sentenceVi,
			audioUrl: vocabLibraryWord.audioUrl,
		})
		.from(vocabLibraryWord)
		.where(sql`lower(trim(${vocabLibraryWord.word})) = ${word}`)
		.limit(1);

	const [orgWordMatch] = await db
		.select({
			id: vocabWord.id,
			word: vocabWord.word,
			ipa: vocabWord.ipa,
			pos: vocabWord.pos,
			translation: vocabWord.translation,
			example: vocabWord.example,
			audioKey: vocabWord.audioKey,
			audioUrl: vocabWord.audioUrl,
		})
		.from(vocabWord)
		.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
		.where(
			and(
				studentCanLookUpDeckCondition(studentId, orgId),
				sql`lower(trim(${vocabWord.word})) = ${word}`,
			),
		)
		.limit(1);

	if (libMatch || orgWordMatch) {
		const phonetic = libMatch?.ipa?.trim() || orgWordMatch?.ipa?.trim() || null;
		const pos = libMatch?.pos?.trim() || orgWordMatch?.pos?.trim() || "";
		const translation =
			libMatch?.translation?.trim() ||
			orgWordMatch?.translation?.trim() ||
			null;

		const examples: DictionaryExample[] = [];
		const sentenceEn =
			libMatch?.sentenceEn?.trim() || orgWordMatch?.example?.trim() || "";
		const sentenceVi = libMatch?.sentenceVi?.trim() || null;
		if (sentenceEn) {
			examples.push(
				sentenceVi ? { en: sentenceEn, vi: sentenceVi } : { en: sentenceEn },
			);
		}

		const meanings: DictionaryMeaning[] = translation
			? [
					{
						partOfSpeech: pos,
						definitions: [
							{
								definition: translation,
								...(sentenceEn ? { example: sentenceEn } : {}),
							},
						],
					},
				]
			: [];

		// Chỉ trả `audioUrl` first-party (ưu tiên R2 `audioKey`, kế đến proxy first-party của library).
		let audioUrl: string | null = null;
		if (orgWordMatch?.audioKey && orgWordMatch.audioKey.trim().length > 0) {
			audioUrl = firstPartyAudioPath(orgWordMatch.id);
		} else if (libMatch?.audioUrl && libMatch.audioUrl.trim().length > 0) {
			audioUrl = firstPartyAudioPath(libMatch.id);
		} else if (
			orgWordMatch?.audioUrl &&
			orgWordMatch.audioUrl.trim().length > 0
		) {
			audioUrl = firstPartyAudioPath(orgWordMatch.id);
		}

		return {
			word,
			found: true,
			source: "vocab_library",
			phonetic,
			translation,
			meanings,
			examples,
			audioUrl,
		};
	}

	// Tầng 2: Từ điển Anh–Việt nội bộ trên D1 (`dictionary_vi_entry`, Wiktionary/Kaikki CC BY-SA 4.0).
	const [viMatch] = await db
		.select({
			word: dictionaryViEntry.word,
			phonetic: dictionaryViEntry.phonetic,
			translation: dictionaryViEntry.translation,
			payloadJson: dictionaryViEntry.payloadJson,
		})
		.from(dictionaryViEntry)
		.where(eq(dictionaryViEntry.word, word))
		.limit(1);

	if (viMatch) {
		const parsed = parseWiktionaryViPayload(viMatch.payloadJson);
		const translation = viMatch.translation.trim() || null;
		const meanings = parsed?.meanings ?? [];
		const examples = parsed?.examples ?? [];
		if (translation || meanings.length > 0) {
			return {
				word,
				found: true,
				source: "wiktionary_vi",
				phonetic: viMatch.phonetic?.trim() || null,
				translation,
				meanings,
				examples,
				audioUrl: null,
			};
		}
	}

	return null;
}

/**
 * Waterfall tra từ điển cho học viên (LMS-FB-24):
 * 1. D1 `vocab_library_word` (ưu tiên kèm R2 `audio_key` first-party nếu có trong `vocab_word` của org).
 * 2. D1 `dictionary_vi_entry` (từ điển Anh–Việt Wiktionary/Kaikki, CC BY-SA 4.0).
 * 3. Nghĩa tự soạn, rồi từ gốc của `'s` và `-s` ở các tầng trên (`word` trả về là từ gốc).
 * 4. D1 `dictionary_cache` (TTL 30 ngày cho `found`, 24 giờ cho `not_found`).
 * 5. Upstream server-side (`api.dictionaryapi.dev`, timeout 4s, có DI fake offline) rồi ghi cache.
 */
export async function lookupStudentDictionaryWord(opts: {
	db: Db;
	orgId: string;
	studentId: string;
	word: string;
	upstream: DictionaryUpstreamClient;
	now?: () => number;
}): Promise<DictionaryServiceResult> {
	const { db, word, upstream } = opts;
	const nowMs = (opts.now ?? Date.now)();

	const exact =
		(await lookupVietnameseEntry(opts)) ??
		writtenEntry(word, writtenMeaning(word));
	if (exact) return { ok: true, data: exact };

	for (const base of baseWordCandidates(word)) {
		const entry =
			(await lookupVietnameseEntry({ ...opts, word: base })) ??
			writtenEntry(base, writtenBaseMeaning(base));
		if (entry) {
			// Nghĩa dùng chung được, còn cách đọc của `names` thì khác `name`.
			return {
				ok: true,
				data: {
					...sensesFirst(entry, likelyPartOfSpeech(word, base)),
					phonetic: null,
					audioUrl: null,
				},
			};
		}
	}

	// Tầng 4: Tra `dictionary_cache` (còn hạn TTL).
	const [cached] = await db
		.select({
			word: dictionaryCache.word,
			status: dictionaryCache.status,
			payloadJson: dictionaryCache.payloadJson,
			expiresAt: dictionaryCache.expiresAt,
		})
		.from(dictionaryCache)
		.where(eq(dictionaryCache.word, word))
		.limit(1);

	if (cached && cached.expiresAt > nowMs) {
		if (cached.status === "not_found") {
			return {
				ok: true,
				data: {
					word,
					found: false,
					source: "not_found",
					phonetic: null,
					translation: null,
					meanings: [],
					examples: [],
					audioUrl: null,
				},
			};
		}
		const payload = parseCachedPayload(cached.payloadJson);
		if (payload) {
			return {
				ok: true,
				data: {
					word,
					found: true,
					source: "cache",
					phonetic: payload.phonetic,
					translation: null,
					meanings: payload.meanings,
					examples: payload.examples,
					audioUrl: null,
				},
			};
		}
	}

	// Tầng 5: Fallback upstream server-side (`api.dictionaryapi.dev`) + ghi cache D1.
	const upstreamResult = await upstream.lookup(word);
	if (upstreamResult.status === "error") {
		return {
			ok: false,
			status: upstreamResult.reason === "timeout" ? 504 : 503,
			code: DICTIONARY_ERROR_CODES.UPSTREAM_UNAVAILABLE,
			error:
				upstreamResult.reason === "timeout"
					? "Tra từ quá thời gian chờ. Vui lòng thử lại."
					: "Dịch vụ từ điển tạm thời không khả dụng.",
		};
	}

	if (upstreamResult.status === "not_found") {
		const expiresAt = nowMs + DICTIONARY_CACHE_NEGATIVE_TTL_MS;
		await db
			.insert(dictionaryCache)
			.values({
				word,
				status: "not_found",
				payloadJson: null,
				expiresAt,
				updatedAt: nowMs,
			})
			.onConflictDoUpdate({
				target: dictionaryCache.word,
				set: {
					status: "not_found",
					payloadJson: null,
					expiresAt,
					updatedAt: nowMs,
				},
			});

		return {
			ok: true,
			data: {
				word,
				found: false,
				source: "not_found",
				phonetic: null,
				translation: null,
				meanings: [],
				examples: [],
				audioUrl: null,
			},
		};
	}

	const expiresAt = nowMs + DICTIONARY_CACHE_POSITIVE_TTL_MS;
	const serializedPayload = JSON.stringify(upstreamResult.payload);
	await db
		.insert(dictionaryCache)
		.values({
			word,
			status: "found",
			payloadJson: serializedPayload,
			expiresAt,
			updatedAt: nowMs,
		})
		.onConflictDoUpdate({
			target: dictionaryCache.word,
			set: {
				status: "found",
				payloadJson: serializedPayload,
				expiresAt,
				updatedAt: nowMs,
			},
		});

	return {
		ok: true,
		data: {
			word,
			found: true,
			source: "upstream",
			phonetic: upstreamResult.payload.phonetic,
			translation: null,
			meanings: upstreamResult.payload.meanings,
			examples: upstreamResult.payload.examples,
			audioUrl: null,
		},
	};
}
