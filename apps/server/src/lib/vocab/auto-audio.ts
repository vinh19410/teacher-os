import { VOCAB_ERROR_CODES } from "@teacher-os/api/contracts";
import { matchesLibraryAudioMagic } from "@teacher-os/api/lib/media-magic";
import {
	buildVieneuVocabAudioKey,
	buildVocabAudioDedupKey,
	isEnglishDeckLang,
	isVieneuAudioKey,
	sanitizeVocabSpeechText,
	VIENEU_AUDIO_MAX_BYTES,
	VieneuVocabAudioError,
} from "@teacher-os/api/lib/vieneu-vocab-audio";
import { vocabWord } from "@teacher-os/db/schema/index";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../../app";
import type { MediaStore } from "../media-store";
import type { VocabAudioGenerator } from "./audio-generator";
import {
	deleteUnreferencedVocabMediaKeys,
	findReusableOrgVieneuAudioKey,
} from "./vocab-media";

export const AUTO_AUDIO_MAX_WORDS_PER_BATCH = 20;
export const AUTO_AUDIO_CONCURRENCY = 2;
export const AUTO_AUDIO_WALL_BUDGET_MS = 22_000;
export const AUTO_AUDIO_MIN_REMAINING_MS = 3_000;
export const AUTO_AUDIO_PER_WORD_TIMEOUT_MS = 12_000;

export type VocabAutoAudioTask =
	| {
			mode: "fill-missing";
			wordId: string;
			word: string;
			lang?: string | null;
	  }
	| {
			mode: "replace-vieneu";
			wordId: string;
			word: string;
			expectedOldAudioKey: string;
			lang?: string | null;
	  };

export interface VocabAutoAudioDeps {
	getMediaStore?(): MediaStore | undefined;
	getVocabAudioGenerator?(): VocabAudioGenerator | undefined;
	runInBackground?: (promise: Promise<unknown>) => void;
}

export interface VocabAutoAudioBatchSummary {
	attempted: number;
	generated: number;
	reused: number;
	skipped: number;
	failed: number;
	stoppedReason: string | null;
}

/**
 * Quy tắc 4 trường hợp khi giáo viên sửa text `word` của từ đã có (tech-spec §3.4):
 * 1. Text đọc được không đổi → giữ nguyên; nếu thiếu cả audioKey/audioUrl → fill-missing.
 * 2. Đổi text & chưa có audio → fill-missing.
 * 3. Đổi text & đang giữ audio VieNeu (`vieneu-*`) → replace-vieneu.
 * 4. Đổi text & đang giữ audio upload thủ công hoặc `audioUrl` thư viện → null (giữ nguyên).
 */
export function buildVocabWordUpdateAutoAudioTask(
	existing: {
		id: string;
		word: string;
		audioKey: string | null;
		audioUrl: string | null;
	},
	nextWord: string,
	lang?: string | null,
): VocabAutoAudioTask | null {
	const oldKey = existing.audioKey?.trim() ?? "";
	const oldUrl = existing.audioUrl?.trim() ?? "";
	const hasAnyAudio = oldKey.length > 0 || oldUrl.length > 0;

	const prevSpoken = sanitizeVocabSpeechText(existing.word).toLocaleLowerCase(
		"en",
	);
	const nextSpoken = sanitizeVocabSpeechText(nextWord).toLocaleLowerCase("en");

	if (prevSpoken === nextSpoken) {
		return hasAnyAudio
			? null
			: { mode: "fill-missing", wordId: existing.id, word: nextWord, lang };
	}

	if (!hasAnyAudio) {
		return { mode: "fill-missing", wordId: existing.id, word: nextWord, lang };
	}

	if (oldKey.length > 0 && isVieneuAudioKey(oldKey)) {
		return {
			mode: "replace-vieneu",
			wordId: existing.id,
			word: nextWord,
			expectedOldAudioKey: oldKey,
			lang,
		};
	}

	return null;
}

interface DedupGroup {
	dedupKey: string;
	spokenText: string;
	representativeTask: VocabAutoAudioTask;
	tasks: VocabAutoAudioTask[];
}

export async function runVocabAutoAudioBatch(
	db: Db,
	orgId: string,
	tasks: readonly VocabAutoAudioTask[],
	opts: {
		store: MediaStore;
		generator: VocabAudioGenerator;
		maxWords?: number;
		concurrency?: number;
		wallBudgetMs?: number;
		minRemainingMs?: number;
		perWordTimeoutMs?: number;
	},
): Promise<VocabAutoAudioBatchSummary> {
	const maxWords = opts.maxWords ?? AUTO_AUDIO_MAX_WORDS_PER_BATCH;
	const concurrency = Math.max(1, opts.concurrency ?? AUTO_AUDIO_CONCURRENCY);
	const wallBudgetMs = opts.wallBudgetMs ?? AUTO_AUDIO_WALL_BUDGET_MS;
	const minRemainingMs = opts.minRemainingMs ?? AUTO_AUDIO_MIN_REMAINING_MS;
	const perWordTimeoutMs =
		opts.perWordTimeoutMs ?? AUTO_AUDIO_PER_WORD_TIMEOUT_MS;
	const deadlineMs = Date.now() + wallBudgetMs;

	const groupsByKey = new Map<string, DedupGroup>();
	const groups: DedupGroup[] = [];
	let skipped = 0;

	for (const task of tasks) {
		if (!isEnglishDeckLang(task.lang)) {
			skipped += 1;
			continue;
		}
		const spokenText = sanitizeVocabSpeechText(task.word);
		if (!spokenText) {
			skipped += 1;
			continue;
		}
		const dedupKey = buildVocabAudioDedupKey(orgId, task.word);
		if (!dedupKey) {
			skipped += 1;
			continue;
		}
		const existingGroup = groupsByKey.get(dedupKey);
		if (existingGroup) {
			existingGroup.tasks.push(task);
			continue;
		}
		if (groups.length >= maxWords) {
			skipped += 1;
			continue;
		}
		const group: DedupGroup = {
			dedupKey,
			spokenText,
			representativeTask: task,
			tasks: [task],
		};
		groupsByKey.set(dedupKey, group);
		groups.push(group);
	}

	let attempted = 0;
	let generated = 0;
	let reused = 0;
	let failed = 0;
	let consecutiveRateLimits = 0;
	let stopped = false;
	let stoppedReason: string | null = null;
	let nextIndex = 0;

	const stopBatch = (reason: string) => {
		if (!stopped) {
			stopped = true;
			stoppedReason = reason;
		}
	};

	const processGroup = async (group: DedupGroup) => {
		const remainingMs = deadlineMs - Date.now();
		if (stopped) return;
		if (remainingMs < minRemainingMs) {
			stopBatch("wall_budget");
			return;
		}

		attempted += 1;
		let targetKey: string | null = null;
		let uploadedNew = false;

		try {
			const reusedKey = await findReusableOrgVieneuAudioKey(db, opts.store, {
				orgId,
				voiceSlug: opts.generator.voiceSlug,
				spokenText: group.spokenText,
				excludeWordIds: group.tasks.map((t) => t.wordId),
			});

			if (reusedKey) {
				targetKey = reusedKey;
			} else {
				const timeoutMs = Math.max(50, Math.min(perWordTimeoutMs, remainingMs));
				const signal = AbortSignal.timeout(timeoutMs);
				const gen = await opts.generator.generate(
					{
						word: group.representativeTask.word,
						lang: group.representativeTask.lang,
					},
					signal,
				);
				consecutiveRateLimits = 0;

				const { bytes } = gen;
				if (
					bytes.byteLength === 0 ||
					bytes.byteLength > VIENEU_AUDIO_MAX_BYTES ||
					!matchesLibraryAudioMagic(
						"audio/mpeg",
						bytes.subarray(0, Math.min(64, bytes.byteLength)),
						bytes.byteLength,
					)
				) {
					failed += 1;
					return;
				}

				const newKey = buildVieneuVocabAudioKey({
					orgId,
					wordId: group.representativeTask.wordId,
					voiceSlug: opts.generator.voiceSlug,
				});
				const stream = new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(bytes);
						controller.close();
					},
				});
				await opts.store.put(newKey, stream, {
					contentType: "audio/mpeg",
					size: bytes.byteLength,
				});
				targetKey = newKey;
				uploadedNew = true;
			}

			let anyApplied = false;
			const oldKeysToGc: string[] = [];
			const now = new Date();

			for (const task of group.tasks) {
				if (task.mode === "fill-missing") {
					const updated = await db
						.update(vocabWord)
						.set({
							audioKey: targetKey,
							audioUrl: null,
							updatedAt: now,
						})
						.where(
							and(
								eq(vocabWord.id, task.wordId),
								sql`(${vocabWord.audioKey} IS NULL OR trim(${vocabWord.audioKey}) = '')`,
								sql`(${vocabWord.audioUrl} IS NULL OR trim(${vocabWord.audioUrl}) = '')`,
							),
						)
						.returning({ id: vocabWord.id });
					if (updated.length > 0) {
						anyApplied = true;
					} else {
						skipped += 1;
					}
				} else {
					const updated = await db
						.update(vocabWord)
						.set({
							audioKey: targetKey,
							audioUrl: null,
							updatedAt: now,
						})
						.where(
							and(
								eq(vocabWord.id, task.wordId),
								eq(vocabWord.audioKey, task.expectedOldAudioKey),
								eq(vocabWord.word, task.word),
							),
						)
						.returning({ id: vocabWord.id });
					if (updated.length > 0) {
						anyApplied = true;
						if (task.expectedOldAudioKey !== targetKey) {
							oldKeysToGc.push(task.expectedOldAudioKey);
						}
					} else {
						skipped += 1;
					}
				}
			}

			if (!anyApplied && uploadedNew) {
				await opts.store.delete(targetKey).catch(() => undefined);
				return;
			}

			if (anyApplied) {
				if (uploadedNew) {
					generated += 1;
				} else {
					reused += 1;
				}
			}

			if (oldKeysToGc.length > 0) {
				await deleteUnreferencedVocabMediaKeys(db, opts.store, {
					audioKeys: oldKeysToGc,
				});
			}
		} catch (error) {
			if (uploadedNew && targetKey) {
				await opts.store.delete(targetKey).catch(() => undefined);
			}
			failed += 1;
			if (error instanceof VieneuVocabAudioError) {
				if (error.code === VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED) {
					stopBatch("quota_exceeded");
				} else if (error.code === VOCAB_ERROR_CODES.AUDIO_GEN_DISABLED) {
					stopBatch("disabled");
				} else if (error.code === VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED) {
					consecutiveRateLimits += 1;
					if (consecutiveRateLimits >= 2) {
						stopBatch("rate_limited");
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
		{ length: Math.min(concurrency, groups.length) },
		async () => {
			while (!stopped) {
				const idx = nextIndex;
				nextIndex += 1;
				const group = groups[idx];
				if (!group) break;
				await processGroup(group);
			}
		},
	);
	await Promise.all(workers);

	const summary: VocabAutoAudioBatchSummary = {
		attempted,
		generated,
		reused,
		skipped,
		failed,
		stoppedReason,
	};
	console.info("[vocab-auto-audio] done", summary);
	return summary;
}

/**
 * Gửi batch tự sinh audio nền qua `deps.runInBackground` (`waitUntil`).
 * Bỏ qua êm khi thiếu `runInBackground`, `store`, hoặc `generator`
 * (không chạy sync để tránh chậm request và giữ E2E mail log sync nguyên vẹn).
 */
export function dispatchVocabAutoAudio(
	db: Db,
	orgId: string,
	tasks: readonly VocabAutoAudioTask[],
	deps?: VocabAutoAudioDeps,
): void {
	if (!deps?.runInBackground || tasks.length === 0) return;
	const store = deps.getMediaStore?.();
	const generator = deps.getVocabAudioGenerator?.();
	if (!store || !generator) return;

	const eligible = tasks.some(
		(t) => isEnglishDeckLang(t.lang) && sanitizeVocabSpeechText(t.word) !== "",
	);
	if (!eligible) return;

	const promise = runVocabAutoAudioBatch(db, orgId, tasks, {
		store,
		generator,
	}).catch((err: unknown) => {
		const code =
			err instanceof VieneuVocabAudioError ? err.code : "UNKNOWN_ERROR";
		console.error("[vocab-auto-audio] failed", { code });
	});
	deps.runInBackground(promise);
}
