import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { VOCAB_ERROR_CODES } from "@teacher-os/api/contracts";
import {
	buildVieneuVocabAudioKey,
	buildVocabAudioDedupKey,
	generateVieneuVocabAudio,
	isVieneuAudioKey,
	normalizeVieneuVoiceSlug,
	sanitizeVocabSpeechText,
	VIENEU_TTS_DEFAULT_BASE_URL,
	VIENEU_TTS_DEFAULT_MODEL,
	VIENEU_TTS_DEFAULT_VOICE,
	VieneuVocabAudioError,
	type VieneuVocabAudioTelemetry,
	type VocabAudioSpeechInput,
} from "@teacher-os/api/lib/vieneu-vocab-audio";
import { redactSensitive } from "../audit/orphan-materials";
import {
	createD1VocabPromoteRunner,
	createLibsqlVocabPromoteRunner,
	normalizeVocabLabel,
	resolveMediaR2BucketName,
	resolveTargetTeacherOrgId,
	resolveVocabD1Database,
	type VocabPromoteSqlRunner,
} from "./promote-vocab";
import { headR2Object, putR2ObjectBytes } from "./r2-audio";
import { sqlQuoteString } from "./study-packs";

export {
	createD1VocabPromoteRunner,
	createLibsqlVocabPromoteRunner,
	headR2Object,
	putR2ObjectBytes,
	resolveMediaR2BucketName,
	resolveTargetTeacherOrgId,
	resolveVocabD1Database,
	type VocabPromoteSqlRunner,
};

const ESTIMATED_TOKENS_PER_UNIQUE_WORD = 60;
const ADAPTIVE_RATE_LIMIT_THRESHOLD = 5;

export interface VocabAudioBackfillTarget {
	wordId: string;
	orgId: string;
	deckId: string;
	deckTitle: string;
	groupName: string | null;
	lang: string | null;
	word: string;
	sortOrder: number;
	previousAudioKey: string | null;
	previousAudioUrl: string | null;
}

export interface VocabAudioBackfillFilter {
	orgId?: string | null;
	groupNames?: readonly string[];
	deckTitles?: readonly string[];
	includeCloned?: boolean;
	force?: boolean;
	voiceSlug?: string;
	limit?: number;
}

export interface VocabAudioBackfillDeckSummary {
	orgId: string;
	groupName: string | null;
	deckId: string;
	deckTitle: string;
	missingCount: number;
	overwriteLegacyCount: number;
}

export interface VocabAudioBackfillAuditReport {
	totalOrgs: number;
	totalDecks: number;
	totalTargets: number;
	missingCount: number;
	overwriteLegacyCount: number;
	uniqueSpokenWords: number;
	estimatedMaxTokens: number;
	unpronounceableCount: number;
	decks: VocabAudioBackfillDeckSummary[];
}

export interface VocabAudioBackfillUpdatedItem {
	wordId: string;
	orgId: string;
	deckId: string;
	audioKey: string;
	previousAudioKey: string | null;
	previousAudioUrl: string | null;
	source: "generated" | "reused";
}

export interface VocabAudioBackfillFailureItem {
	wordId: string;
	orgId: string;
	deckId: string;
	error: string;
	code?: string;
	status?: number;
}

export interface VocabAudioBackfillResult {
	total: number;
	generated: number;
	reused: number;
	skipped: number;
	failed: VocabAudioBackfillFailureItem[];
	updated: VocabAudioBackfillUpdatedItem[];
	stoppedEarly: boolean;
	stopReason: string | null;
	lastTokensRemaining: number | null;
	preimagePath: string | null;
	rollbackSqlPath: string | null;
}

export type VocabAudioGenerateFn = (input: VocabAudioSpeechInput) => Promise<{
	bytes: Uint8Array;
	contentType: "audio/mpeg";
	spokenText: string;
	telemetry: VieneuVocabAudioTelemetry;
}>;

export type VocabAudioUploadFn = (params: {
	objectKey: string;
	bytes: Uint8Array;
	contentType: "audio/mpeg";
}) => Promise<void>;

export type VocabAudioHeadFn = (objectKey: string) => Promise<boolean>;

function maskPublicId(raw: string): string {
	const trimmed = raw.trim();
	if (trimmed.length <= 8) return "***";
	return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

function sqlNullableString(value: string | null): string {
	return value === null ? "NULL" : sqlQuoteString(value);
}

function normalizeNullableString(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : null;
}

export async function findCustomVocabWordsForAudioBackfill(
	runner: VocabPromoteSqlRunner,
	filters: VocabAudioBackfillFilter = {},
): Promise<VocabAudioBackfillTarget[]> {
	const targetVoiceSlug = normalizeVieneuVoiceSlug(filters.voiceSlug);
	const conditions = [
		"(d.lang IS NULL OR TRIM(d.lang) = '' OR LOWER(TRIM(d.lang)) = 'en' OR LOWER(TRIM(d.lang)) LIKE 'en-%')",
	];
	const args: unknown[] = [];

	if (!filters.includeCloned) {
		conditions.push("d.source_library_deck_id IS NULL");
	}
	const orgFilter = filters.orgId?.trim();
	if (orgFilter) {
		conditions.push("d.org_id = ?");
		args.push(orgFilter);
	}
	if (!filters.force) {
		conditions.push("(w.audio_key IS NULL OR TRIM(w.audio_key) = '')");
		conditions.push("(w.audio_url IS NULL OR TRIM(w.audio_url) = '')");
	}

	const rows = await runner.queryRows(
		`SELECT w.id AS word_id,
		        d.org_id AS org_id,
		        d.id AS deck_id,
		        d.title AS deck_title,
		        g.name AS group_name,
		        d.lang AS lang,
		        w.word AS word,
		        w.sort_order AS sort_order,
		        w.audio_key AS audio_key,
		        w.audio_url AS audio_url
		   FROM vocab_word w
		   INNER JOIN vocab_deck d ON d.id = w.deck_id
		   LEFT JOIN vocab_group g ON g.id = d.group_id
		  WHERE ${conditions.join(" AND ")}
		  ORDER BY d.org_id ASC,
		           g.name IS NULL ASC,
		           g.name ASC,
		           d.lesson_number IS NULL ASC,
		           d.lesson_number ASC,
		           d.title ASC,
		           w.sort_order ASC,
		           w.id ASC`,
		args,
	);

	const groupSet = new Set(
		(filters.groupNames ?? [])
			.map((g) => normalizeVocabLabel(g))
			.filter((g) => g.length > 0),
	);
	const deckSet = new Set(
		(filters.deckTitles ?? [])
			.map((t) => normalizeVocabLabel(t))
			.filter((t) => t.length > 0),
	);

	const filtered: VocabAudioBackfillTarget[] = [];
	for (const row of rows) {
		const previousAudioKey = normalizeNullableString(row.audio_key);
		const previousAudioUrl = normalizeNullableString(row.audio_url);

		// In --force mode, keep already-generated VieNeu audio for the same voice (idempotent resume).
		if (
			filters.force &&
			previousAudioKey &&
			isVieneuAudioKey(previousAudioKey, targetVoiceSlug)
		) {
			continue;
		}

		const groupName = normalizeNullableString(row.group_name);
		const deckTitle = String(row.deck_title ?? "");

		if (
			groupSet.size > 0 &&
			(!groupName || !groupSet.has(normalizeVocabLabel(groupName)))
		) {
			continue;
		}
		if (deckSet.size > 0 && !deckSet.has(normalizeVocabLabel(deckTitle))) {
			continue;
		}

		filtered.push({
			wordId: String(row.word_id),
			orgId: String(row.org_id),
			deckId: String(row.deck_id),
			deckTitle,
			groupName,
			lang: normalizeNullableString(row.lang),
			word: String(row.word ?? ""),
			sortOrder: typeof row.sort_order === "number" ? row.sort_order : 0,
			previousAudioKey,
			previousAudioUrl,
		});
	}

	if (typeof filters.limit === "number" && filters.limit > 0) {
		return filtered.slice(0, Math.floor(filters.limit));
	}
	return filtered;
}

export function buildBackfillVocabAudioAuditReport(
	targets: readonly VocabAudioBackfillTarget[],
	options: { publicLogs?: boolean } = {},
): VocabAudioBackfillAuditReport {
	const byDeck = new Map<string, VocabAudioBackfillDeckSummary>();
	const orgSet = new Set<string>();
	const uniqueSpoken = new Set<string>();
	let missingCount = 0;
	let overwriteLegacyCount = 0;
	let unpronounceableCount = 0;

	for (const target of targets) {
		orgSet.add(target.orgId);
		const isMissing = !target.previousAudioKey && !target.previousAudioUrl;
		if (isMissing) {
			missingCount += 1;
		} else {
			overwriteLegacyCount += 1;
		}

		const spoken = sanitizeVocabSpeechText(target.word);
		if (!spoken) {
			unpronounceableCount += 1;
		} else {
			uniqueSpoken.add(buildVocabAudioDedupKey(target.orgId, target.word));
		}

		const existing = byDeck.get(target.deckId);
		if (existing) {
			if (isMissing) existing.missingCount += 1;
			else existing.overwriteLegacyCount += 1;
		} else {
			byDeck.set(target.deckId, {
				orgId: options.publicLogs ? maskPublicId(target.orgId) : target.orgId,
				groupName: target.groupName,
				deckId: options.publicLogs
					? maskPublicId(target.deckId)
					: target.deckId,
				deckTitle: target.deckTitle,
				missingCount: isMissing ? 1 : 0,
				overwriteLegacyCount: isMissing ? 0 : 1,
			});
		}
	}

	return {
		totalOrgs: orgSet.size,
		totalDecks: byDeck.size,
		totalTargets: targets.length,
		missingCount,
		overwriteLegacyCount,
		uniqueSpokenWords: uniqueSpoken.size,
		estimatedMaxTokens: uniqueSpoken.size * ESTIMATED_TOKENS_PER_UNIQUE_WORD,
		unpronounceableCount,
		decks: [...byDeck.values()],
	};
}

export function formatBackfillVocabAudioAuditReport(
	report: VocabAudioBackfillAuditReport,
): string {
	const lines = [
		`[vocab-audio-backfill] Orgs: ${report.totalOrgs}, Decks: ${report.totalDecks}, Targets: ${report.totalTargets} (missing=${report.missingCount}, overwriteLegacy=${report.overwriteLegacyCount}), Unique spoken: ${report.uniqueSpokenWords}, Estimated max tokens: ${report.estimatedMaxTokens}, Unpronounceable: ${report.unpronounceableCount}`,
	];
	for (const deck of report.decks) {
		const groupLabel = deck.groupName ? `[${deck.groupName}] ` : "";
		lines.push(
			`  - ${groupLabel}${deck.deckTitle} (${deck.deckId}, org ${deck.orgId}): missing=${deck.missingCount}, overwriteLegacy=${deck.overwriteLegacyCount}`,
		);
	}
	return lines.join("\n");
}

export function formatBackfillVocabAudioPreimageBackup(options: {
	stage: string;
	voiceSlug: string;
	targets: readonly VocabAudioBackfillTarget[];
}): string {
	return `${JSON.stringify(
		{
			stage: options.stage,
			voiceSlug: normalizeVieneuVoiceSlug(options.voiceSlug),
			capturedAt: new Date().toISOString(),
			words: options.targets.map((t) => ({
				id: t.wordId,
				orgId: t.orgId,
				deckId: t.deckId,
				word: t.word,
				previousAudioKey: t.previousAudioKey,
				previousAudioUrl: t.previousAudioUrl,
			})),
		},
		null,
		2,
	)}\n`;
}

export function formatBackfillVocabAudioRollbackSql(
	updated: readonly VocabAudioBackfillUpdatedItem[],
): string {
	if (updated.length === 0) {
		return "-- No vocab_word rows modified.\n";
	}
	return `${updated
		.map(
			(item) =>
				`UPDATE vocab_word SET audio_key = ${sqlNullableString(item.previousAudioKey)}, audio_url = ${sqlNullableString(item.previousAudioUrl)} WHERE id = ${sqlQuoteString(item.wordId)} AND audio_key = ${sqlQuoteString(item.audioKey)};`,
		)
		.join("\n")}\n`;
}

async function loadExistingOrgVieneuAudioKeys(
	runner: VocabPromoteSqlRunner,
	orgIds: readonly string[],
	voiceSlug: string,
): Promise<Map<string, string>> {
	const normalizedSlug = normalizeVieneuVoiceSlug(voiceSlug);
	const uniqueOrgIds = [
		...new Set(orgIds.map((id) => id.trim()).filter(Boolean)),
	];
	const map = new Map<string, string>();
	for (const orgId of uniqueOrgIds) {
		const orgPrefix = `vocab/${orgId}/`;
		const voiceMarker = `/vieneu-${normalizedSlug}-`;
		// Dùng instr(...) thay vì LIKE: Cloudflare D1 siết trần
		// SQLITE_MAX_LIKE_PATTERN_LENGTH = 50 bytes (orgId UUID 36 ký tự làm pattern
		// dài >= 61 bytes gây lỗi LIKE pattern too complex), đồng thời khớp literal %/_.
		const rows = await runner.queryRows(
			`SELECT d.org_id AS org_id,
			        w.word AS word,
			        w.audio_key AS audio_key
			   FROM vocab_word w
			   INNER JOIN vocab_deck d ON d.id = w.deck_id
			  WHERE d.org_id = ?
			    AND w.audio_key IS NOT NULL
			    AND instr(w.audio_key, ?) = 1
			    AND instr(lower(w.audio_key), ?) > 0
			  ORDER BY w.updated_at DESC, w.id ASC`,
			[orgId, orgPrefix, voiceMarker],
		);
		for (const row of rows) {
			const audioKey = normalizeNullableString(row.audio_key);
			if (!audioKey || !isVieneuAudioKey(audioKey, normalizedSlug)) continue;
			const dedupKey = buildVocabAudioDedupKey(orgId, String(row.word ?? ""));
			if (dedupKey && !map.has(dedupKey)) {
				map.set(dedupKey, audioKey);
			}
		}
	}
	return map;
}

function isRetryableAudioError(err: unknown): boolean {
	if (!(err instanceof VieneuVocabAudioError)) return false;
	if (
		err.code === VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED ||
		err.code === VOCAB_ERROR_CODES.AUDIO_GEN_TIMEOUT
	) {
		return true;
	}
	return (
		err.code === VOCAB_ERROR_CODES.AUDIO_GEN_FAILED &&
		typeof err.status === "number" &&
		err.status >= 500
	);
}

function isAuthFailure(err: unknown): boolean {
	return (
		err instanceof VieneuVocabAudioError &&
		(err.status === 401 || err.status === 403)
	);
}

function sleep(ms: number): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

export function createVieneuBackfillGeneratorFromEnv(env: {
	VIENEU_API_KEY?: string;
	VIENEU_API_BASE_URL?: string;
	VIENEU_TTS_MODEL?: string;
	VIENEU_TTS_VOICE?: string;
}): VocabAudioGenerateFn {
	const apiKey = env.VIENEU_API_KEY?.trim() ?? "";
	if (!apiKey) {
		throw new Error("Missing VIENEU_API_KEY for vocab audio generation.");
	}
	const baseUrl =
		env.VIENEU_API_BASE_URL?.trim() || VIENEU_TTS_DEFAULT_BASE_URL;
	const model = env.VIENEU_TTS_MODEL?.trim() || VIENEU_TTS_DEFAULT_MODEL;
	const voice = env.VIENEU_TTS_VOICE?.trim() || VIENEU_TTS_DEFAULT_VOICE;

	return (input) =>
		generateVieneuVocabAudio(input, {
			apiKey,
			baseUrl,
			model,
			voice,
		});
}

export function createR2AudioUploader(options: {
	accountId: string;
	apiToken: string;
	bucketName: string;
	fetchImpl?: typeof fetch;
}): VocabAudioUploadFn {
	return async ({ objectKey, bytes, contentType }) => {
		await putR2ObjectBytes({
			accountId: options.accountId,
			bucketName: options.bucketName,
			objectKey,
			apiToken: options.apiToken,
			bytes,
			contentType,
			fetchImpl: options.fetchImpl,
		});
		const verified = await headR2Object({
			accountId: options.accountId,
			bucketName: options.bucketName,
			objectKey,
			apiToken: options.apiToken,
			fetchImpl: options.fetchImpl,
		});
		if (!verified.exists || (verified.size !== null && verified.size <= 0)) {
			throw new Error(`R2 verification failed for "${objectKey}"`);
		}
	};
}

export function createR2AudioHeader(options: {
	accountId: string;
	apiToken: string;
	bucketName: string;
	fetchImpl?: typeof fetch;
}): VocabAudioHeadFn {
	return async (objectKey) => {
		const res = await headR2Object({
			accountId: options.accountId,
			bucketName: options.bucketName,
			objectKey,
			apiToken: options.apiToken,
			fetchImpl: options.fetchImpl,
		});
		return res.exists && (res.size === null || res.size > 0);
	};
}

export async function applyVocabAudioBackfill(options: {
	stage: string;
	voiceSlug?: string;
	runner: VocabPromoteSqlRunner;
	targets: readonly VocabAudioBackfillTarget[];
	generateAudio: VocabAudioGenerateFn;
	uploadAudio: VocabAudioUploadFn;
	headAudio?: VocabAudioHeadFn;
	force?: boolean;
	backupDir?: string | null;
	timestamp?: string;
	concurrency?: number;
	delayMs?: number;
	reuseOrgDuplicates?: boolean;
	retryDelaysMs?: readonly number[];
	secretsToRedact?: readonly string[];
	onProgress?: (event: {
		completed: number;
		total: number;
		generated: number;
		reused: number;
		skipped: number;
		failed: number;
		tokensRemaining: number | null;
		status: "generated" | "reused" | "skipped" | "failed";
	}) => void;
}): Promise<VocabAudioBackfillResult> {
	const targets = options.targets;
	const voiceSlug = normalizeVieneuVoiceSlug(options.voiceSlug);
	if (targets.length === 0) {
		return {
			total: 0,
			generated: 0,
			reused: 0,
			skipped: 0,
			failed: [],
			updated: [],
			stoppedEarly: false,
			stopReason: null,
			lastTokensRemaining: null,
			preimagePath: null,
			rollbackSqlPath: null,
		};
	}

	const stamp = (
		options.timestamp ?? new Date().toISOString().replace(/[:.]/g, "-")
	).replace(/[^a-zA-Z0-9_-]/g, "-");
	let preimagePath: string | null = null;
	let rollbackSqlPath: string | null = null;
	if (options.backupDir) {
		mkdirSync(options.backupDir, { recursive: true });
		preimagePath = resolve(
			options.backupDir,
			`vocab-audio-${options.stage}-${stamp}.preimage.json`,
		);
		rollbackSqlPath = resolve(
			options.backupDir,
			`vocab-audio-${options.stage}-${stamp}.rollback.sql`,
		);
		mkdirSync(dirname(preimagePath), { recursive: true });
		writeFileSync(
			preimagePath,
			formatBackfillVocabAudioPreimageBackup({
				stage: options.stage,
				voiceSlug,
				targets,
			}),
			"utf8",
		);
		writeFileSync(rollbackSqlPath, "-- Backfill in progress...\n", "utf8");
	}

	const reuseOrgDuplicates = options.reuseOrgDuplicates ?? true;
	const orgAudioKeys = reuseOrgDuplicates
		? await loadExistingOrgVieneuAudioKeys(
				options.runner,
				targets.map((t) => t.orgId),
				voiceSlug,
			)
		: new Map<string, string>();
	const headCache = new Map<string, Promise<boolean>>();
	const verifyExistingKey = (key: string): Promise<boolean> => {
		if (!options.headAudio) return Promise.resolve(true);
		const existing = headCache.get(key);
		if (existing) return existing;
		const check = options.headAudio(key).catch(() => false);
		headCache.set(key, check);
		return check;
	};
	const inFlightByDedupKey = new Map<
		string,
		Promise<{ ok: true; audioKey: string } | { ok: false }>
	>();

	const concurrency = Math.max(
		1,
		Math.min(5, Math.floor(options.concurrency ?? 2)),
	);
	const delayMs = Math.max(0, options.delayMs ?? 250);
	const retryDelays = options.retryDelaysMs ?? [3_000, 10_000, 25_000];
	const secrets = [...(options.secretsToRedact ?? [])];

	const updated: VocabAudioBackfillUpdatedItem[] = [];
	const failed: VocabAudioBackfillFailureItem[] = [];
	let generated = 0;
	let reused = 0;
	let skipped = 0;
	let completed = 0;
	let nextIndex = 0;
	let stopRequested = false;
	let stopReason: string | null = null;
	let consecutiveRateLimits = 0;
	let lastTokensRemaining: number | null = null;

	const triggerSoftStop = (reason: string) => {
		if (!stopRequested) {
			stopRequested = true;
			stopReason = reason;
		}
	};

	const generateWithRetry = async (target: VocabAudioBackfillTarget) => {
		let lastError: unknown;
		for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
			try {
				const gen = await options.generateAudio({
					word: target.word,
					lang: target.lang,
				});
				if (gen.telemetry.tokensRemaining !== undefined) {
					lastTokensRemaining = gen.telemetry.tokensRemaining;
				}
				return gen;
			} catch (err) {
				lastError = err;
				if (
					err instanceof VieneuVocabAudioError &&
					err.telemetry?.tokensRemaining !== undefined
				) {
					lastTokensRemaining = err.telemetry.tokensRemaining;
				}
				if (attempt < retryDelays.length && isRetryableAudioError(err)) {
					const waitMs = Math.min(
						60_000,
						Math.max(
							retryDelays[attempt] ?? 0,
							err instanceof VieneuVocabAudioError
								? (err.retryAfterMs ?? 0)
								: 0,
						),
					);
					await sleep(waitMs);
					continue;
				}
				throw err;
			}
		}
		throw lastError;
	};

	const finishProgress = (
		status: "generated" | "reused" | "skipped" | "failed",
	) => {
		completed += 1;
		options.onProgress?.({
			completed,
			total: targets.length,
			generated,
			reused,
			skipped,
			failed: failed.length,
			tokensRemaining: lastTokensRemaining,
			status,
		});
	};

	const processOne = async (target: VocabAudioBackfillTarget) => {
		const dedupKey = buildVocabAudioDedupKey(target.orgId, target.word);
		if (!dedupKey) {
			skipped += 1;
			finishProgress("skipped");
			return;
		}

		try {
			let audioKey: string | undefined;
			let source: "generated" | "reused" = "generated";

			if (reuseOrgDuplicates) {
				const existingKey = orgAudioKeys.get(dedupKey);
				if (existingKey && (await verifyExistingKey(existingKey))) {
					audioKey = existingKey;
					source = "reused";
				} else {
					if (existingKey) {
						orgAudioKeys.delete(dedupKey);
					}
					const inflight = inFlightByDedupKey.get(dedupKey);
					if (inflight) {
						const waited = await inflight;
						if (waited.ok) {
							audioKey = waited.audioKey;
							source = "reused";
						}
					}
				}
			}

			if (!audioKey) {
				let createdByThisTask = false;
				const existingInFlight = reuseOrgDuplicates
					? inFlightByDedupKey.get(dedupKey)
					: undefined;
				let workPromise: Promise<
					{ ok: true; audioKey: string } | { ok: false }
				>;
				if (existingInFlight) {
					workPromise = existingInFlight;
				} else {
					createdByThisTask = true;
					workPromise = (async (): Promise<
						{ ok: true; audioKey: string } | { ok: false }
					> => {
						const gen = await generateWithRetry(target);
						consecutiveRateLimits = 0;
						const newKey = buildVieneuVocabAudioKey({
							orgId: target.orgId,
							wordId: target.wordId,
							voiceSlug,
						});
						await options.uploadAudio({
							objectKey: newKey,
							bytes: gen.bytes,
							contentType: "audio/mpeg",
						});
						if (reuseOrgDuplicates) {
							orgAudioKeys.set(dedupKey, newKey);
							headCache.set(newKey, Promise.resolve(true));
						}
						if (
							gen.telemetry.rateLimitRemaining !== undefined &&
							gen.telemetry.rateLimitRemaining <= ADAPTIVE_RATE_LIMIT_THRESHOLD
						) {
							const rawReset = gen.telemetry.rateLimitResetSec ?? 1;
							const resetWaitMs =
								rawReset >= 1_000_000_000
									? rawReset * 1000 - Date.now()
									: rawReset * 1000;
							await sleep(Math.min(60_000, Math.max(delayMs, resetWaitMs)));
						} else if (delayMs > 0) {
							await sleep(delayMs);
						}
						return { ok: true, audioKey: newKey };
					})();

					if (reuseOrgDuplicates) {
						inFlightByDedupKey.set(
							dedupKey,
							workPromise
								.catch(() => ({ ok: false as const }))
								.finally(() => {
									inFlightByDedupKey.delete(dedupKey);
								}),
						);
					}
				}

				const resolved = await workPromise;
				if (resolved.ok) {
					audioKey = resolved.audioKey;
					source = createdByThisTask ? "generated" : "reused";
				}
			}

			if (!audioKey) {
				throw new Error("Audio key unavailable after generation");
			}

			const nowMs = Date.now();
			let updatedRows: Array<Record<string, unknown>>;
			if (options.force) {
				const keyCond =
					target.previousAudioKey === null
						? "audio_key IS NULL"
						: "audio_key = ?";
				const urlCond =
					target.previousAudioUrl === null
						? "audio_url IS NULL"
						: "audio_url = ?";
				const params: unknown[] = [audioKey, nowMs, target.wordId];
				if (target.previousAudioKey !== null) {
					params.push(target.previousAudioKey);
				}
				if (target.previousAudioUrl !== null) {
					params.push(target.previousAudioUrl);
				}
				updatedRows = await options.runner.queryRows(
					`UPDATE vocab_word
					    SET audio_key = ?,
					        audio_url = NULL,
					        updated_at = ?
					  WHERE id = ?
					    AND ${keyCond}
					    AND ${urlCond}
					 RETURNING audio_key`,
					params,
				);
			} else {
				updatedRows = await options.runner.queryRows(
					`UPDATE vocab_word
					    SET audio_key = ?,
					        audio_url = NULL,
					        updated_at = ?
					  WHERE id = ?
					    AND (audio_key IS NULL OR TRIM(audio_key) = '')
					    AND (audio_url IS NULL OR TRIM(audio_url) = '')
					 RETURNING audio_key`,
					[audioKey, nowMs, target.wordId],
				);
			}

			const savedKey = normalizeNullableString(updatedRows[0]?.audio_key);
			if (savedKey !== audioKey) {
				skipped += 1;
				finishProgress("skipped");
				return;
			}

			if (source === "reused") {
				reused += 1;
			} else {
				generated += 1;
			}
			updated.push({
				wordId: target.wordId,
				orgId: target.orgId,
				deckId: target.deckId,
				audioKey,
				previousAudioKey: target.previousAudioKey,
				previousAudioUrl: target.previousAudioUrl,
				source,
			});
			finishProgress(source);
		} catch (error) {
			const rawMsg = error instanceof Error ? error.message : String(error);
			failed.push({
				wordId: target.wordId,
				orgId: target.orgId,
				deckId: target.deckId,
				error: redactSensitive(rawMsg, secrets),
				code: error instanceof VieneuVocabAudioError ? error.code : undefined,
				status:
					error instanceof VieneuVocabAudioError ? error.status : undefined,
			});
			finishProgress("failed");

			if (error instanceof VieneuVocabAudioError) {
				if (error.code === VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED) {
					triggerSoftStop("quota_exceeded");
				} else if (isAuthFailure(error)) {
					triggerSoftStop("auth_failed");
				} else if (error.code === VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED) {
					consecutiveRateLimits += 1;
					if (consecutiveRateLimits >= 3) {
						triggerSoftStop("rate_limited");
					}
				} else {
					consecutiveRateLimits = 0;
				}
			} else {
				consecutiveRateLimits = 0;
			}
		}
	};

	const workers = Array.from(
		{ length: Math.min(concurrency, targets.length) },
		async () => {
			while (!stopRequested) {
				const idx = nextIndex;
				nextIndex += 1;
				const target = targets[idx];
				if (!target) break;
				await processOne(target);
			}
		},
	);

	try {
		await Promise.all(workers);
	} finally {
		if (rollbackSqlPath) {
			writeFileSync(
				rollbackSqlPath,
				formatBackfillVocabAudioRollbackSql(updated),
				"utf8",
			);
		}
	}

	return {
		total: targets.length,
		generated,
		reused,
		skipped,
		failed,
		updated,
		stoppedEarly: stopRequested,
		stopReason,
		lastTokensRemaining,
		preimagePath,
		rollbackSqlPath,
	};
}
