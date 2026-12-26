import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { VOCAB_ERROR_CODES } from "@teacher-os/api/contracts";
import {
	GLM_IMAGE_DEFAULT_BASE_URL,
	GLM_IMAGE_DEFAULT_MODEL,
	GLM_IMAGE_DEFAULT_SIZE,
	GlmVocabImageError,
	generateGlmVocabImage,
	parseGlmImageQuality,
	parseGlmWatermarkEnv,
	type VocabImagePromptInput,
} from "@teacher-os/api/lib/glm-vocab-image";
import type { VocabImageMime } from "@teacher-os/api/lib/vocab-media";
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

export interface VocabImageBackfillTarget {
	wordId: string;
	orgId: string;
	deckId: string;
	deckTitle: string;
	groupName: string | null;
	topic: string | null;
	lessonNumber: number | null;
	word: string;
	entryType: "word" | "chunk";
	pos: string | null;
	translation: string;
	example: string | null;
	sortOrder: number;
}

export interface VocabImageBackfillFilter {
	orgId?: string | null;
	groupNames?: readonly string[];
	deckTitles?: readonly string[];
	includeCloned?: boolean;
	limit?: number;
}

export interface VocabImageBackfillDeckSummary {
	orgId: string;
	groupName: string | null;
	deckId: string;
	deckTitle: string;
	missingCount: number;
}

export interface VocabImageBackfillAuditReport {
	totalMissingWords: number;
	totalDecks: number;
	totalOrgs: number;
	decks: VocabImageBackfillDeckSummary[];
}

export interface VocabImageBackfillUpdatedItem {
	wordId: string;
	orgId: string;
	deckId: string;
	word: string;
	imageKey: string;
	source: "generated" | "reused";
}

export interface VocabImageBackfillFailureItem {
	wordId: string;
	orgId: string;
	deckId: string;
	word: string;
	error: string;
	code?: string;
}

export interface VocabImageBackfillResult {
	total: number;
	generated: number;
	reused: number;
	skipped: number;
	failed: VocabImageBackfillFailureItem[];
	updated: VocabImageBackfillUpdatedItem[];
	preimagePath: string | null;
	rollbackSqlPath: string | null;
}

export type VocabImageGenerateFn = (input: VocabImagePromptInput) => Promise<{
	bytes: Uint8Array;
	contentType: VocabImageMime;
	prompt: string;
}>;

export type VocabImageUploadFn = (params: {
	objectKey: string;
	bytes: Uint8Array;
	contentType: VocabImageMime;
}) => Promise<void>;

export function buildOrgWordImageDedupKey(input: {
	orgId: string;
	word: string;
	translation: string;
	entryType: "word" | "chunk";
}): string {
	return JSON.stringify([
		input.orgId.trim(),
		input.entryType,
		input.word.trim().toLowerCase(),
		input.translation.trim().toLowerCase(),
	]);
}

export async function findCustomVocabWordsMissingImages(
	runner: VocabPromoteSqlRunner,
	filters: VocabImageBackfillFilter = {},
): Promise<VocabImageBackfillTarget[]> {
	const conditions = [
		"(w.image_key IS NULL OR TRIM(w.image_key) = '')",
		"(w.image_url IS NULL OR TRIM(w.image_url) = '')",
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

	const rows = await runner.queryRows(
		`SELECT w.id AS word_id,
		        d.org_id AS org_id,
		        d.id AS deck_id,
		        d.title AS deck_title,
		        g.name AS group_name,
		        d.topic AS topic,
		        d.lesson_number AS lesson_number,
		        w.word AS word,
		        w.entry_type AS entry_type,
		        w.pos AS pos,
		        w.translation AS translation,
		        w.example AS example,
		        w.sort_order AS sort_order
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

	const filtered: VocabImageBackfillTarget[] = [];
	for (const row of rows) {
		const groupName =
			typeof row.group_name === "string" && row.group_name.trim().length > 0
				? row.group_name
				: null;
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
			topic: typeof row.topic === "string" ? row.topic : null,
			lessonNumber:
				typeof row.lesson_number === "number" ? row.lesson_number : null,
			word: String(row.word ?? ""),
			entryType: row.entry_type === "chunk" ? "chunk" : "word",
			pos: typeof row.pos === "string" ? row.pos : null,
			translation: String(row.translation ?? ""),
			example: typeof row.example === "string" ? row.example : null,
			sortOrder: typeof row.sort_order === "number" ? row.sort_order : 0,
		});
	}

	if (typeof filters.limit === "number" && filters.limit > 0) {
		return filtered.slice(0, Math.floor(filters.limit));
	}
	return filtered;
}

function maskPublicId(raw: string): string {
	const trimmed = raw.trim();
	if (trimmed.length <= 8) return "***";
	return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

export function buildBackfillVocabAuditReport(
	targets: readonly VocabImageBackfillTarget[],
	options: { publicLogs?: boolean } = {},
): VocabImageBackfillAuditReport {
	const byDeck = new Map<string, VocabImageBackfillDeckSummary>();
	const orgSet = new Set<string>();

	for (const target of targets) {
		orgSet.add(target.orgId);
		const key = target.deckId;
		const existing = byDeck.get(key);
		if (existing) {
			existing.missingCount += 1;
		} else {
			byDeck.set(key, {
				orgId: options.publicLogs ? maskPublicId(target.orgId) : target.orgId,
				groupName: target.groupName,
				deckId: options.publicLogs
					? maskPublicId(target.deckId)
					: target.deckId,
				deckTitle: target.deckTitle,
				missingCount: 1,
			});
		}
	}

	return {
		totalMissingWords: targets.length,
		totalDecks: byDeck.size,
		totalOrgs: orgSet.size,
		decks: [...byDeck.values()],
	};
}

export function formatBackfillVocabAuditReport(
	report: VocabImageBackfillAuditReport,
): string {
	const lines = [
		`[vocab-image-backfill] Orgs: ${report.totalOrgs}, Decks: ${report.totalDecks}, Missing words: ${report.totalMissingWords}`,
	];
	for (const deck of report.decks) {
		const groupLabel = deck.groupName ? `[${deck.groupName}] ` : "";
		lines.push(
			`  - ${groupLabel}${deck.deckTitle} (${deck.deckId}, org ${deck.orgId}): ${deck.missingCount} words`,
		);
	}
	return lines.join("\n");
}

export function formatBackfillPreimageBackup(options: {
	stage: string;
	targets: readonly VocabImageBackfillTarget[];
}): string {
	return `${JSON.stringify(
		{
			stage: options.stage,
			capturedAt: new Date().toISOString(),
			words: options.targets.map((t) => ({
				id: t.wordId,
				orgId: t.orgId,
				deckId: t.deckId,
				word: t.word,
				previousImageKey: null,
				previousImageUrl: null,
			})),
		},
		null,
		2,
	)}\n`;
}

export function formatBackfillRollbackSql(
	updated: readonly VocabImageBackfillUpdatedItem[],
): string {
	if (updated.length === 0) {
		return "-- No vocab_word rows modified.\n";
	}
	return `${updated
		.map(
			(item) =>
				`UPDATE vocab_word SET image_key = NULL, image_url = NULL WHERE id = ${sqlQuoteString(item.wordId)} AND image_key = ${sqlQuoteString(item.imageKey)};`,
		)
		.join("\n")}\n`;
}

async function loadExistingOrgVocabImageKeys(
	runner: VocabPromoteSqlRunner,
	orgIds: readonly string[],
): Promise<Map<string, string>> {
	const uniqueOrgIds = [
		...new Set(orgIds.map((id) => id.trim()).filter(Boolean)),
	];
	const map = new Map<string, string>();
	const chunkSize = 40;
	for (let i = 0; i < uniqueOrgIds.length; i += chunkSize) {
		const chunk = uniqueOrgIds.slice(i, i + chunkSize);
		const placeholders = chunk.map(() => "?").join(", ");
		const rows = await runner.queryRows(
			`SELECT d.org_id AS org_id,
			        w.word AS word,
			        w.translation AS translation,
			        w.entry_type AS entry_type,
			        w.image_key AS image_key
			   FROM vocab_word w
			   INNER JOIN vocab_deck d ON d.id = w.deck_id
			  WHERE d.org_id IN (${placeholders})
			    AND w.image_key IS NOT NULL
			    AND TRIM(w.image_key) != ''
			  ORDER BY w.updated_at DESC, w.id ASC`,
			chunk,
		);
		for (const row of rows) {
			const orgId = String(row.org_id ?? "");
			const imageKey = String(row.image_key ?? "").trim();
			if (!orgId || !imageKey) continue;
			const dedupKey = buildOrgWordImageDedupKey({
				orgId,
				word: String(row.word ?? ""),
				translation: String(row.translation ?? ""),
				entryType: row.entry_type === "chunk" ? "chunk" : "word",
			});
			if (!map.has(dedupKey)) {
				map.set(dedupKey, imageKey);
			}
		}
	}
	return map;
}

function isRetryableImageError(err: unknown): boolean {
	if (err instanceof GlmVocabImageError) {
		if (
			err.code === VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED ||
			err.code === VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT
		) {
			return true;
		}
		if (
			err.code === VOCAB_ERROR_CODES.IMAGE_GEN_FAILED &&
			typeof err.status === "number" &&
			err.status >= 500
		) {
			return true;
		}
		return false;
	}
	return false;
}

function sleep(ms: number): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

export function createGlmBackfillGeneratorFromEnv(env: {
	GLM_API_KEY?: string;
	GLM_IMAGE_API_BASE_URL?: string;
	GLM_IMAGE_MODEL?: string;
	GLM_IMAGE_SIZE?: string;
	GLM_IMAGE_QUALITY?: string;
	GLM_IMAGE_WATERMARK_ENABLED?: string;
}): VocabImageGenerateFn {
	const apiKey = env.GLM_API_KEY?.trim() ?? "";
	if (!apiKey) {
		throw new Error("Missing GLM_API_KEY for vocab image generation.");
	}
	const baseUrl =
		env.GLM_IMAGE_API_BASE_URL?.trim() || GLM_IMAGE_DEFAULT_BASE_URL;
	const model = env.GLM_IMAGE_MODEL?.trim() || GLM_IMAGE_DEFAULT_MODEL;
	const size = env.GLM_IMAGE_SIZE?.trim() || GLM_IMAGE_DEFAULT_SIZE;
	const quality = parseGlmImageQuality(env.GLM_IMAGE_QUALITY);
	const watermarkEnabled = parseGlmWatermarkEnv(
		env.GLM_IMAGE_WATERMARK_ENABLED,
	);

	return (input) =>
		generateGlmVocabImage(input, {
			apiKey,
			baseUrl,
			model,
			size,
			quality,
			watermarkEnabled,
		});
}

export function createR2MediaUploader(options: {
	accountId: string;
	apiToken: string;
	bucketName: string;
	fetchImpl?: typeof fetch;
}): VocabImageUploadFn {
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

export async function applyVocabImageBackfill(options: {
	stage: string;
	runner: VocabPromoteSqlRunner;
	targets: readonly VocabImageBackfillTarget[];
	generateImage: VocabImageGenerateFn;
	uploadImage: VocabImageUploadFn;
	backupDir?: string | null;
	timestamp?: string;
	concurrency?: number;
	delayMs?: number;
	reuseOrgDuplicates?: boolean;
	retryDelaysMs?: readonly number[];
	rateLimitCooldownMs?: number;
	secretsToRedact?: readonly string[];
	onProgress?: (event: {
		completed: number;
		total: number;
		word: string;
		status: "generated" | "reused" | "skipped" | "failed";
	}) => void;
}): Promise<VocabImageBackfillResult> {
	const targets = options.targets;
	if (targets.length === 0) {
		return {
			total: 0,
			generated: 0,
			reused: 0,
			skipped: 0,
			failed: [],
			updated: [],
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
			`vocab-images-${options.stage}-${stamp}.preimage.json`,
		);
		rollbackSqlPath = resolve(
			options.backupDir,
			`vocab-images-${options.stage}-${stamp}.rollback.sql`,
		);
		mkdirSync(dirname(preimagePath), { recursive: true });
		writeFileSync(
			preimagePath,
			formatBackfillPreimageBackup({ stage: options.stage, targets }),
			"utf8",
		);
		writeFileSync(rollbackSqlPath, "-- Backfill in progress...\n", "utf8");
	}

	const reuseOrgDuplicates = options.reuseOrgDuplicates ?? true;
	const orgImageKeys = reuseOrgDuplicates
		? await loadExistingOrgVocabImageKeys(
				options.runner,
				targets.map((t) => t.orgId),
			)
		: new Map<string, string>();
	const inFlightByDedupKey = new Map<
		string,
		Promise<{ ok: true; imageKey: string } | { ok: false }>
	>();

	const concurrency = Math.max(
		1,
		Math.min(5, Math.floor(options.concurrency ?? 1)),
	);
	const delayMs = Math.max(0, options.delayMs ?? 1_500);
	const retryDelays = options.retryDelaysMs ?? [5_000, 15_000, 30_000];
	const rateLimitCooldownMs = Math.max(
		0,
		options.rateLimitCooldownMs ?? 10_000,
	);
	const secrets = [...(options.secretsToRedact ?? [])];

	const updated: VocabImageBackfillUpdatedItem[] = [];
	const failed: VocabImageBackfillFailureItem[] = [];
	let generated = 0;
	let reused = 0;
	let skipped = 0;
	let nextIndex = 0;
	let completed = 0;

	const generateWithRetry = async (target: VocabImageBackfillTarget) => {
		let lastError: unknown;
		for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
			try {
				return await options.generateImage({
					word: target.word,
					entryType: target.entryType,
					pos: target.pos,
					translation: target.translation,
					example: target.example,
					topic: target.topic,
				});
			} catch (err) {
				lastError = err;
				if (attempt < retryDelays.length && isRetryableImageError(err)) {
					const waitMs = Math.min(
						60_000,
						Math.max(
							retryDelays[attempt] ?? 0,
							err instanceof GlmVocabImageError ? (err.retryAfterMs ?? 0) : 0,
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

	const processOne = async (target: VocabImageBackfillTarget) => {
		const dedupKey = buildOrgWordImageDedupKey({
			orgId: target.orgId,
			word: target.word,
			translation: target.translation,
			entryType: target.entryType,
		});

		const finishProgress = (
			status: "generated" | "reused" | "skipped" | "failed",
		) => {
			completed += 1;
			options.onProgress?.({
				completed,
				total: targets.length,
				word: target.word,
				status,
			});
		};

		try {
			let imageKey: string | undefined;
			let source: "generated" | "reused" = "generated";

			if (reuseOrgDuplicates) {
				const existingKey = orgImageKeys.get(dedupKey);
				if (existingKey) {
					imageKey = existingKey;
					source = "reused";
				} else {
					const inflight = inFlightByDedupKey.get(dedupKey);
					if (inflight) {
						const waited = await inflight;
						if (waited.ok) {
							imageKey = waited.imageKey;
							source = "reused";
						}
					}
				}
			}

			if (!imageKey) {
				const workPromise = (async (): Promise<
					{ ok: true; imageKey: string } | { ok: false }
				> => {
					const gen = await generateWithRetry(target);
					const newKey = `vocab-img/${target.orgId}/${target.wordId}/${crypto.randomUUID()}`;
					await options.uploadImage({
						objectKey: newKey,
						bytes: gen.bytes,
						contentType: gen.contentType,
					});
					if (reuseOrgDuplicates && !orgImageKeys.has(dedupKey)) {
						orgImageKeys.set(dedupKey, newKey);
					}
					return { ok: true, imageKey: newKey };
				})();

				if (reuseOrgDuplicates && !inFlightByDedupKey.has(dedupKey)) {
					inFlightByDedupKey.set(
						dedupKey,
						workPromise
							.catch(() => ({ ok: false as const }))
							.finally(() => {
								inFlightByDedupKey.delete(dedupKey);
							}),
					);
				}

				const resolved = await workPromise;
				if (resolved.ok) {
					imageKey = resolved.imageKey;
					source = "generated";
				}
				if (delayMs > 0) {
					await sleep(delayMs);
				}
			}

			if (!imageKey) {
				throw new Error("Image key unavailable after generation");
			}

			const nowMs = Date.now();
			const updatedRows = await options.runner.queryRows(
				`UPDATE vocab_word
				    SET image_key = ?,
				        image_url = NULL,
				        updated_at = ?
				  WHERE id = ?
				    AND (image_key IS NULL OR TRIM(image_key) = '')
				    AND (image_url IS NULL OR TRIM(image_url) = '')
				 RETURNING image_key`,
				[imageKey, nowMs, target.wordId],
			);
			const savedKey =
				typeof updatedRows[0]?.image_key === "string"
					? updatedRows[0].image_key.trim()
					: "";
			if (savedKey !== imageKey) {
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
				word: target.word,
				imageKey,
				source,
			});
			finishProgress(source);
		} catch (error) {
			const rawMsg = error instanceof Error ? error.message : String(error);
			failed.push({
				wordId: target.wordId,
				orgId: target.orgId,
				deckId: target.deckId,
				word: target.word,
				error: redactSensitive(rawMsg, secrets),
				code: error instanceof GlmVocabImageError ? error.code : undefined,
			});
			finishProgress("failed");
			if (
				error instanceof GlmVocabImageError &&
				error.code === VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED &&
				rateLimitCooldownMs > 0
			) {
				await sleep(
					Math.min(
						60_000,
						Math.max(rateLimitCooldownMs, error.retryAfterMs ?? 0),
					),
				);
			}
		}
	};

	const workers = Array.from(
		{ length: Math.min(concurrency, targets.length) },
		async () => {
			while (true) {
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
				formatBackfillRollbackSql(updated),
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
		preimagePath,
		rollbackSqlPath,
	};
}
