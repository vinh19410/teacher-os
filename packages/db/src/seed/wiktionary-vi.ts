import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Client } from "@libsql/client";
import {
	type DictionaryExample,
	type DictionaryMeaning,
	normalizeDictionaryWord,
} from "@teacher-os/api/contracts";
import { d1Query, redactSensitive } from "../audit/orphan-materials";
import { resolveVocabD1Database } from "./promote-vocab";

export const KAIKKI_VI_SOURCE_URL =
	"https://kaikki.org/dictionary/downloads/vi/vi-extract.jsonl.gz";
export const WIKTIONARY_VI_LICENSE = "CC BY-SA 4.0";

export const MAX_MEANINGS = 4;
export const MAX_DEFINITIONS_PER_POS = 3;
export const MAX_EXAMPLES = 3;
export const DEFAULT_MAX_CHUNK_BYTES = 48 * 1024;

export const CANONICAL_VERIFY_WORDS = [
	"create",
	"resilient",
	"environment",
	"ubiquitous",
	"abandon",
] as const;

const DEFAULT_SNAPSHOT_DIR = fileURLToPath(
	new URL("../../seed-data/wiktionary-vi", import.meta.url).href,
);

const POS_DISPLAY_MAP: Record<string, string> = {
	noun: "noun",
	verb: "verb",
	adj: "adjective",
	adv: "adverb",
	prep: "preposition",
	conj: "conjunction",
	pron: "pronoun",
	intj: "interjection",
	num: "numeral",
	det: "determiner",
	article: "article",
	phrase: "phrase",
	abbrev: "abbreviation",
	name: "proper noun",
};

const POS_PRIORITY = [
	"verb",
	"noun",
	"adjective",
	"adverb",
	"preposition",
	"conjunction",
	"pronoun",
	"interjection",
	"determiner",
	"article",
	"numeral",
	"phrase",
	"proper noun",
	"abbreviation",
] as const;

const DEMOTED_SENSE_TAGS = new Set([
	"obsolete",
	"archaic",
	"dated",
	"slang",
	"historical",
	"rare",
]);

const DIACRITIC_RESPELLING_RE = /[ăāĕēĭīŏōŭūʹ']/u;
const ERA_MARKER_TAIL_RE = /\s*\[từ thế kỷ [^\]]+\]\.?$/i;
const HAS_WORD_CHAR_RE = /[\p{L}\p{N}]/u;

export interface WiktionaryViPayload {
	meanings: DictionaryMeaning[];
	examples: DictionaryExample[];
}

export interface WiktionaryViSeedEntry {
	word: string;
	phonetic: string | null;
	translation: string;
	payload: WiktionaryViPayload;
}

export interface WiktionaryViManifest {
	source: "kaikki-vi";
	license: typeof WIKTIONARY_VI_LICENSE;
	sourceUrl: string;
	generatedAt: string;
	entryCount: number;
	sha256: string;
	sourceVersion: string;
}

export interface WiktionaryViDataset {
	manifest: WiktionaryViManifest;
	entries: WiktionaryViSeedEntry[];
}

export interface WiktionaryViSqlRunner {
	run(
		statements: string[],
		options?: { onProgress?: (done: number, total: number) => void },
	): Promise<void>;
	queryRows(sql: string): Promise<Array<Record<string, unknown>>>;
}

export interface WiktionaryViVerifyResult {
	ok: boolean;
	expectedCount: number;
	actualCount: number;
	minSourceVersion: string | null;
	maxSourceVersion: string | null;
	sourceVersionMatch: boolean;
	missingCanonicalWords: string[];
	invalidCanonicalWords: string[];
}

export interface EnsureWiktionaryViSeedResult {
	seeded: boolean;
	statementsExecuted: number;
	entryCount: number;
	sourceVersion: string;
	verification?: WiktionaryViVerifyResult;
}

interface RawKaikkiSound {
	ipa?: unknown;
}

interface RawKaikkiExample {
	text?: unknown;
	translation?: unknown;
}

interface RawKaikkiSense {
	glosses?: unknown;
	tags?: unknown;
	examples?: unknown;
}

interface RawKaikkiEntry {
	lang_code?: unknown;
	word?: unknown;
	pos?: unknown;
	tags?: unknown;
	sounds?: unknown;
	senses?: unknown;
}

interface CandidateDefinition {
	definition: string;
	example: string | null;
	demoted: boolean;
}

interface WordAccumulator {
	phonetic: string | null;
	phoneticRank: number;
	posMap: Map<string, CandidateDefinition[]>;
	examples: DictionaryExample[];
	seenExamples: Set<string>;
}

function sanitizeText(raw: string, maxLen: number): string {
	return raw.replace(/\0/g, "").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function mapPos(rawPos: unknown): string {
	if (typeof rawPos !== "string") return "";
	const cleaned = sanitizeText(rawPos, 40).toLowerCase();
	if (!cleaned) return "";
	return POS_DISPLAY_MAP[cleaned] ?? cleaned;
}

function posOrderRank(pos: string): number {
	const idx = POS_PRIORITY.indexOf(pos as (typeof POS_PRIORITY)[number]);
	return idx === -1 ? POS_PRIORITY.length : idx;
}

function extractIpaCandidate(rawIpa: unknown): {
	value: string;
	rank: number;
} | null {
	if (typeof rawIpa !== "string") return null;
	const cleaned = sanitizeText(rawIpa, 80);
	if (!cleaned) return null;

	if (cleaned.startsWith("/") && cleaned.endsWith("/") && cleaned.length > 2) {
		return { value: cleaned, rank: 1 };
	}
	if (cleaned.startsWith("[") && cleaned.endsWith("]") && cleaned.length > 2) {
		return { value: cleaned, rank: 2 };
	}
	if (!DIACRITIC_RESPELLING_RE.test(cleaned)) {
		const wrapped = `/${cleaned}/`.slice(0, 80);
		return { value: wrapped, rank: 3 };
	}
	return null;
}

function cleanGloss(raw: string): string {
	const stripped = sanitizeText(raw, 500)
		.replace(ERA_MARKER_TAIL_RE, "")
		.trim();
	if (!stripped || !HAS_WORD_CHAR_RE.test(stripped)) return "";
	return stripped.slice(0, 400);
}

function hasDemotedTag(rawTags: unknown): boolean {
	if (!Array.isArray(rawTags)) return false;
	return rawTags.some(
		(t) =>
			typeof t === "string" && DEMOTED_SENSE_TAGS.has(t.trim().toLowerCase()),
	);
}

function compareCodeUnit(a: string, b: string): number {
	if (a < b) return -1;
	if (a > b) return 1;
	return 0;
}

function serializeNdjsonLine(entry: WiktionaryViSeedEntry): string {
	return JSON.stringify({
		word: entry.word,
		phonetic: entry.phonetic,
		translation: entry.translation,
		meanings: entry.payload.meanings,
		examples: entry.payload.examples,
	});
}

export function serializeWiktionaryViNdjson(
	entries: readonly WiktionaryViSeedEntry[],
): Buffer {
	if (entries.length === 0) return Buffer.alloc(0);
	const lines = entries.map((entry) => serializeNdjsonLine(entry));
	return Buffer.from(`${lines.join("\n")}\n`, "utf8");
}

export function computeSha256Hex(bytes: Uint8Array): string {
	return createHash("sha256").update(bytes).digest("hex");
}

export function sourceVersionFromSha256(sha256: string): string {
	return `kaikki-vi-${sha256.slice(0, 12)}`;
}

/**
 * Trích xuất & chuẩn hoá từ điển Anh–Việt từ các dòng JSONL của Kaikki.org (`vi-extract.jsonl`).
 * - Chỉ giữ mục `lang_code === "en"` và từ chuẩn hoá qua `normalizeDictionaryWord`.
 * - Tuyệt đối không đọc hay lưu bất kỳ URL audio bên thứ 3 nào (`mp3_url`, `ogg_url`, `wav_url`, ...).
 */
export async function extractWiktionaryViEntries(
	lines: Iterable<string> | AsyncIterable<string>,
): Promise<{
	entries: WiktionaryViSeedEntry[];
	sha256: string;
	sourceVersion: string;
}> {
	const words = new Map<string, WordAccumulator>();

	for await (const rawLine of lines) {
		const trimmedLine = rawLine.trim();
		if (!trimmedLine) continue;

		let entry: RawKaikkiEntry;
		try {
			entry = JSON.parse(trimmedLine) as RawKaikkiEntry;
		} catch {
			continue;
		}
		if (!entry || typeof entry !== "object") continue;
		if (entry.lang_code !== "en" || typeof entry.word !== "string") continue;

		const normalizedWord = normalizeDictionaryWord(entry.word);
		if (!normalizedWord) continue;

		const pos = mapPos(entry.pos);
		const entryDemoted = hasDemotedTag(entry.tags);

		// Chỉ đọc trường `ipa` dạng chuỗi; bỏ qua toàn bộ trường audio/URL bên thứ 3.
		let bestIpa: { value: string; rank: number } | null = null;
		if (Array.isArray(entry.sounds)) {
			for (const rawSound of entry.sounds as RawKaikkiSound[]) {
				if (!rawSound || typeof rawSound !== "object") continue;
				const candidate = extractIpaCandidate(rawSound.ipa);
				if (!candidate) continue;
				if (!bestIpa || candidate.rank < bestIpa.rank) {
					bestIpa = candidate;
					if (candidate.rank === 1) break;
				}
			}
		}

		if (!Array.isArray(entry.senses) || entry.senses.length === 0) continue;

		const parsedDefs: CandidateDefinition[] = [];
		const bilingualExamples: DictionaryExample[] = [];

		for (const rawSense of entry.senses as RawKaikkiSense[]) {
			if (!rawSense || typeof rawSense !== "object") continue;
			if (!Array.isArray(rawSense.glosses) || rawSense.glosses.length === 0) {
				continue;
			}
			const stringGlosses = rawSense.glosses.filter(
				(g): g is string => typeof g === "string" && g.trim().length > 0,
			);
			const leafGloss = stringGlosses[stringGlosses.length - 1];
			if (!leafGloss) continue;
			const cleanedDef = cleanGloss(leafGloss);
			if (!cleanedDef) continue;

			const senseDemoted = entryDemoted || hasDemotedTag(rawSense.tags);
			let inlineMonolingualEx: string | null = null;

			if (Array.isArray(rawSense.examples)) {
				for (const rawEx of rawSense.examples as RawKaikkiExample[]) {
					if (!rawEx || typeof rawEx !== "object") continue;
					const en =
						typeof rawEx.text === "string" ? sanitizeText(rawEx.text, 300) : "";
					if (!en || !HAS_WORD_CHAR_RE.test(en)) continue;
					const vi =
						typeof rawEx.translation === "string"
							? sanitizeText(rawEx.translation, 300)
							: "";
					if (vi && HAS_WORD_CHAR_RE.test(vi)) {
						bilingualExamples.push({ en, vi });
					} else if (!inlineMonolingualEx) {
						inlineMonolingualEx = en;
					}
				}
			}

			parsedDefs.push({
				definition: cleanedDef,
				example: inlineMonolingualEx,
				demoted: senseDemoted,
			});
		}

		if (parsedDefs.length === 0) continue;

		let acc = words.get(normalizedWord);
		if (!acc) {
			acc = {
				phonetic: null,
				phoneticRank: Number.POSITIVE_INFINITY,
				posMap: new Map(),
				examples: [],
				seenExamples: new Set(),
			};
			words.set(normalizedWord, acc);
		}

		if (bestIpa && bestIpa.rank < acc.phoneticRank) {
			acc.phonetic = bestIpa.value;
			acc.phoneticRank = bestIpa.rank;
		}

		let posDefs = acc.posMap.get(pos);
		if (!posDefs) {
			posDefs = [];
			acc.posMap.set(pos, posDefs);
		}
		for (const def of parsedDefs) {
			posDefs.push(def);
		}

		for (const ex of bilingualExamples) {
			if (acc.examples.length >= MAX_EXAMPLES) break;
			const key = ex.en.toLowerCase();
			if (acc.seenExamples.has(key)) continue;
			acc.seenExamples.add(key);
			acc.examples.push(ex);
		}
	}

	const sortedWords = [...words.keys()].sort(compareCodeUnit);
	const entries: WiktionaryViSeedEntry[] = [];

	for (const word of sortedWords) {
		const acc = words.get(word);
		if (!acc) continue;

		const sortedPosKeys = [...acc.posMap.keys()].sort((a, b) => {
			const rankDiff = posOrderRank(a) - posOrderRank(b);
			return rankDiff !== 0 ? rankDiff : compareCodeUnit(a, b);
		});

		const meanings: DictionaryMeaning[] = [];
		for (const pos of sortedPosKeys) {
			if (meanings.length >= MAX_MEANINGS) break;
			const candidates = acc.posMap.get(pos) ?? [];
			// Ưu tiên nghĩa phổ thông trước nghĩa cổ/lóng; giữ thứ tự gốc trong cùng nhóm.
			const ordered = [
				...candidates.filter((c) => !c.demoted),
				...candidates.filter((c) => c.demoted),
			];
			const seenDefs = new Set<string>();
			const definitions: DictionaryMeaning["definitions"] = [];

			for (const item of ordered) {
				if (definitions.length >= MAX_DEFINITIONS_PER_POS) break;
				const dedupKey = item.definition.toLowerCase();
				if (seenDefs.has(dedupKey)) continue;
				seenDefs.add(dedupKey);
				definitions.push(
					item.example && !acc.seenExamples.has(item.example.toLowerCase())
						? { definition: item.definition, example: item.example }
						: { definition: item.definition },
				);
			}

			if (definitions.length > 0) {
				meanings.push({ partOfSpeech: pos, definitions });
			}
		}

		const firstTranslation = meanings[0]?.definitions[0]?.definition ?? "";
		if (!firstTranslation) continue;

		entries.push({
			word,
			phonetic: acc.phonetic,
			translation: firstTranslation,
			payload: {
				meanings,
				examples: acc.examples,
			},
		});
	}

	const ndjsonBytes = serializeWiktionaryViNdjson(entries);
	const sha256 = computeSha256Hex(ndjsonBytes);
	const sourceVersion = sourceVersionFromSha256(sha256);

	return { entries, sha256, sourceVersion };
}

export function writeWiktionaryViSeedSnapshot(
	outDir: string,
	data: {
		entries: readonly WiktionaryViSeedEntry[];
		sha256: string;
		sourceVersion: string;
		sourceUrl?: string;
		generatedAt?: string;
	},
): WiktionaryViManifest {
	mkdirSync(outDir, { recursive: true });
	const ndjsonBytes = serializeWiktionaryViNdjson(data.entries);
	const actualSha256 = computeSha256Hex(ndjsonBytes);
	if (actualSha256 !== data.sha256) {
		throw new Error(
			`Snapshot SHA-256 mismatch before write: expected ${data.sha256}, got ${actualSha256}`,
		);
	}

	const gzBytes = gzipSync(ndjsonBytes, { level: 9 });
	const manifest: WiktionaryViManifest = {
		source: "kaikki-vi",
		license: WIKTIONARY_VI_LICENSE,
		sourceUrl: data.sourceUrl ?? KAIKKI_VI_SOURCE_URL,
		generatedAt: data.generatedAt ?? new Date().toISOString(),
		entryCount: data.entries.length,
		sha256: actualSha256,
		sourceVersion: data.sourceVersion,
	};

	writeFileSync(join(outDir, "entries.ndjson.gz"), gzBytes);
	writeFileSync(
		join(outDir, "manifest.json"),
		`${JSON.stringify(manifest, null, "\t")}\n`,
		"utf8",
	);
	return manifest;
}

export function loadWiktionaryViSeedData(
	dataDir: string = DEFAULT_SNAPSHOT_DIR,
): WiktionaryViDataset {
	const manifestRaw = readFileSync(join(dataDir, "manifest.json"), "utf8");
	const manifest = JSON.parse(manifestRaw) as WiktionaryViManifest;
	if (
		manifest?.source !== "kaikki-vi" ||
		typeof manifest.sha256 !== "string" ||
		typeof manifest.sourceVersion !== "string" ||
		typeof manifest.entryCount !== "number"
	) {
		throw new Error(`Invalid wiktionary-vi manifest in "${dataDir}"`);
	}

	const gzBytes = readFileSync(join(dataDir, "entries.ndjson.gz"));
	const ndjsonBytes = gunzipSync(gzBytes);
	const actualSha256 = computeSha256Hex(ndjsonBytes);
	if (actualSha256 !== manifest.sha256) {
		throw new Error(
			`wiktionary-vi snapshot integrity check failed: expected sha256 ${manifest.sha256}, got ${actualSha256}`,
		);
	}

	const text = new TextDecoder().decode(ndjsonBytes);
	const entries: WiktionaryViSeedEntry[] = [];
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const parsed = JSON.parse(trimmed) as {
			word: string;
			phonetic: string | null;
			translation: string;
			meanings: DictionaryMeaning[];
			examples: DictionaryExample[];
		};
		entries.push({
			word: parsed.word,
			phonetic: parsed.phonetic ?? null,
			translation: parsed.translation,
			payload: {
				meanings: Array.isArray(parsed.meanings) ? parsed.meanings : [],
				examples: Array.isArray(parsed.examples) ? parsed.examples : [],
			},
		});
	}

	if (entries.length !== manifest.entryCount) {
		throw new Error(
			`wiktionary-vi entryCount mismatch: manifest=${manifest.entryCount}, parsed=${entries.length}`,
		);
	}

	return { manifest, entries };
}

function sqlLiteral(value: string | number | null | undefined): string {
	if (value === null || value === undefined) return "NULL";
	if (typeof value === "number") {
		return Number.isFinite(value) ? String(Math.trunc(value)) : "0";
	}
	return `'${value.replace(/\0/g, "").replace(/'/g, "''")}'`;
}

export function buildWiktionaryViUpsertStatements(
	dataset: WiktionaryViDataset,
	options?: {
		updatedAtMs?: number;
		maxChunkBytes?: number;
		prune?: boolean;
	},
): string[] {
	const updatedAtMs = Math.trunc(options?.updatedAtMs ?? Date.now());
	const maxChunkBytes = options?.maxChunkBytes ?? DEFAULT_MAX_CHUNK_BYTES;
	const prefix =
		"INSERT INTO dictionary_vi_entry (word, phonetic, translation, payload_json, source_version, updated_at) VALUES ";
	const suffix =
		" ON CONFLICT(word) DO UPDATE SET phonetic = excluded.phonetic, translation = excluded.translation, payload_json = excluded.payload_json, source_version = excluded.source_version, updated_at = excluded.updated_at;";

	const baseBytes = Buffer.byteLength(prefix + suffix, "utf8");
	const statements: string[] = [];
	let currentTuples: string[] = [];
	let currentBytes = baseBytes;

	for (const entry of dataset.entries) {
		const payloadJson = JSON.stringify(entry.payload);
		const tuple = `(${sqlLiteral(entry.word)},${sqlLiteral(entry.phonetic)},${sqlLiteral(entry.translation)},${sqlLiteral(payloadJson)},${sqlLiteral(dataset.manifest.sourceVersion)},${sqlLiteral(updatedAtMs)})`;
		const tupleBytes = Buffer.byteLength(tuple, "utf8");
		const sepBytes = currentTuples.length > 0 ? 1 : 0;

		if (
			currentTuples.length > 0 &&
			currentBytes + tupleBytes + sepBytes > maxChunkBytes
		) {
			statements.push(`${prefix}${currentTuples.join(",")}${suffix}`);
			currentTuples = [];
			currentBytes = baseBytes;
		}
		const nextSepBytes = currentTuples.length > 0 ? 1 : 0;
		currentTuples.push(tuple);
		currentBytes += tupleBytes + nextSepBytes;
	}

	if (currentTuples.length > 0) {
		statements.push(`${prefix}${currentTuples.join(",")}${suffix}`);
	}

	if (options?.prune) {
		statements.push(
			`DELETE FROM dictionary_vi_entry WHERE source_version <> ${sqlLiteral(dataset.manifest.sourceVersion)};`,
		);
	}

	return statements;
}

export function createLibsqlWiktionaryRunner(
	client: Client,
): WiktionaryViSqlRunner {
	return {
		async run(statements, options) {
			const total = statements.length;
			if (total === 0) return;
			const batchSize = 100;
			for (let i = 0; i < total; i += batchSize) {
				const slice = statements.slice(i, i + batchSize);
				await client.batch(slice, "write");
				options?.onProgress?.(Math.min(i + slice.length, total), total);
			}
		},
		async queryRows(sql) {
			const res = await client.execute(sql);
			return res.rows.map((r) => ({ ...(r as Record<string, unknown>) }));
		},
	};
}

function sleep(ms: number): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	const { promise, resolve } = Promise.withResolvers<void>();
	setTimeout(resolve, ms);
	return promise;
}

function isRetryableD1Error(message: string): boolean {
	if (message.startsWith("D1 query failed (4")) {
		return message.startsWith("D1 query failed (429)");
	}
	return true;
}

export function createD1RestWiktionaryRunner(options: {
	accountId: string;
	databaseId: string;
	apiToken: string;
	fetchImpl?: typeof fetch;
	timeoutMs?: number;
	retryDelayMs?: number;
}): WiktionaryViSqlRunner {
	const fetchFn = options.fetchImpl ?? fetch;
	const timeoutMs = options.timeoutMs ?? 25_000;
	const baseRetryDelayMs = options.retryDelayMs ?? 1_000;
	const secrets = [options.databaseId, options.apiToken];

	async function executeWithRetry(
		sql: string,
	): Promise<Array<Record<string, unknown>>> {
		let lastErr: Error | null = null;
		for (let attempt = 0; attempt < 4; attempt++) {
			try {
				return await d1Query({
					accountId: options.accountId,
					databaseId: options.databaseId,
					apiToken: options.apiToken,
					sql,
					fetchImpl: fetchFn,
					timeoutMs,
				});
			} catch (err) {
				const rawMsg = err instanceof Error ? err.message : String(err);
				lastErr = new Error(redactSensitive(rawMsg, secrets));
				if (attempt < 3 && isRetryableD1Error(lastErr.message)) {
					await sleep(baseRetryDelayMs * 2 ** attempt);
					continue;
				}
				throw lastErr;
			}
		}
		throw lastErr ?? new Error("D1 query failed");
	}

	return {
		async run(statements, runOpts) {
			const total = statements.length;
			for (let i = 0; i < total; i++) {
				const stmt = statements[i];
				if (!stmt) continue;
				await executeWithRetry(stmt);
				runOpts?.onProgress?.(i + 1, total);
			}
		},
		async queryRows(sql) {
			return executeWithRetry(sql);
		},
	};
}

export async function verifyWiktionaryViSeed(
	runner: WiktionaryViSqlRunner,
	dataset: WiktionaryViDataset,
): Promise<WiktionaryViVerifyResult> {
	const countRows = await runner.queryRows(
		"SELECT COUNT(*) AS cnt, MIN(source_version) AS min_ver, MAX(source_version) AS max_ver FROM dictionary_vi_entry;",
	);
	const summary = countRows[0] ?? {};
	const actualCount = Number(summary.cnt ?? 0);
	const minSourceVersion =
		typeof summary.min_ver === "string" ? summary.min_ver : null;
	const maxSourceVersion =
		typeof summary.max_ver === "string" ? summary.max_ver : null;

	const entrySet = new Set(dataset.entries.map((e) => e.word));
	const expectedCanonical = CANONICAL_VERIFY_WORDS.filter((w) =>
		entrySet.has(w),
	);

	const missingCanonicalWords: string[] = [];
	const invalidCanonicalWords: string[] = [];

	if (expectedCanonical.length > 0) {
		const wordListSql = expectedCanonical.map((w) => sqlLiteral(w)).join(",");
		const rows = await runner.queryRows(
			`SELECT word, translation, payload_json, source_version FROM dictionary_vi_entry WHERE word IN (${wordListSql});`,
		);
		const rowByWord = new Map<string, Record<string, unknown>>();
		for (const row of rows) {
			if (typeof row.word === "string") {
				rowByWord.set(row.word, row);
			}
		}
		for (const word of expectedCanonical) {
			const row = rowByWord.get(word);
			if (!row) {
				missingCanonicalWords.push(word);
				continue;
			}
			const translation =
				typeof row.translation === "string" ? row.translation.trim() : "";
			const payloadRaw =
				typeof row.payload_json === "string" ? row.payload_json : "";
			let payloadValid = false;
			try {
				const parsed = JSON.parse(payloadRaw) as Partial<WiktionaryViPayload>;
				payloadValid =
					Boolean(parsed) &&
					Array.isArray(parsed.meanings) &&
					parsed.meanings.length > 0 &&
					Array.isArray(parsed.examples);
			} catch {
				payloadValid = false;
			}
			if (
				!translation ||
				!payloadValid ||
				row.source_version !== dataset.manifest.sourceVersion
			) {
				invalidCanonicalWords.push(word);
			}
		}
	}

	const sourceVersionMatch =
		actualCount === dataset.manifest.entryCount &&
		minSourceVersion === dataset.manifest.sourceVersion &&
		maxSourceVersion === dataset.manifest.sourceVersion;

	const ok =
		sourceVersionMatch &&
		missingCanonicalWords.length === 0 &&
		invalidCanonicalWords.length === 0;

	return {
		ok,
		expectedCount: dataset.manifest.entryCount,
		actualCount,
		minSourceVersion,
		maxSourceVersion,
		sourceVersionMatch,
		missingCanonicalWords,
		invalidCanonicalWords,
	};
}

export async function ensureWiktionaryViSeeded(
	runner: WiktionaryViSqlRunner,
	options?: {
		dataDir?: string;
		dataset?: WiktionaryViDataset;
		ifNeeded?: boolean;
		verify?: boolean;
		prune?: boolean;
		updatedAtMs?: number;
		maxChunkBytes?: number;
		onProgress?: (done: number, total: number) => void;
	},
): Promise<EnsureWiktionaryViSeedResult> {
	const dataset =
		options?.dataset ?? loadWiktionaryViSeedData(options?.dataDir);

	if (options?.ifNeeded && !options?.prune) {
		const precheck = await verifyWiktionaryViSeed(runner, dataset);
		if (precheck.ok) {
			return {
				seeded: false,
				statementsExecuted: 0,
				entryCount: dataset.manifest.entryCount,
				sourceVersion: dataset.manifest.sourceVersion,
				verification: precheck,
			};
		}
	}

	const statements = buildWiktionaryViUpsertStatements(dataset, {
		updatedAtMs: options?.updatedAtMs,
		maxChunkBytes: options?.maxChunkBytes,
		prune: options?.prune,
	});

	await runner.run(statements, { onProgress: options?.onProgress });

	const verification =
		options?.verify || options?.ifNeeded
			? await verifyWiktionaryViSeed(runner, dataset)
			: undefined;

	return {
		seeded: true,
		statementsExecuted: statements.length,
		entryCount: dataset.manifest.entryCount,
		sourceVersion: dataset.manifest.sourceVersion,
		verification,
	};
}

export async function assertDictionaryViTableReady(
	runner: WiktionaryViSqlRunner,
	targetLabel: string,
): Promise<void> {
	const rows = await runner.queryRows(
		"SELECT name FROM sqlite_master WHERE type='table' AND name='dictionary_vi_entry';",
	);
	if (rows.length === 0) {
		throw new Error(
			`Target database (${targetLabel}) is missing table "dictionary_vi_entry" (migration 0133 not applied).`,
		);
	}
}

export { resolveVocabD1Database };
