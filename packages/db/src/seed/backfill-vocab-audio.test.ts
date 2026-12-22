import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { VOCAB_ERROR_CODES } from "@teacher-os/api/contracts";
import {
	isVieneuAudioKey,
	VieneuVocabAudioError,
} from "@teacher-os/api/lib/vieneu-vocab-audio";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, it } from "vitest";
import { parseVocabAudioBackfillArgs } from "../../scripts/backfill-vocab-audio";
import * as schema from "../schema/index";
import {
	applyVocabAudioBackfill,
	buildBackfillVocabAudioAuditReport,
	createLibsqlVocabPromoteRunner,
	findCustomVocabWordsForAudioBackfill,
} from "./backfill-vocab-audio";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../migrations", import.meta.url).href,
);
const MP3_SAMPLE = new Uint8Array([0xff, 0xfb, 0x90, 0x64, 0, 0, 0, 0]);

describe("backfill-vocab-audio", () => {
	it("selects English custom decks only, handles --force idempotent resume, and masks IDs in audit report", async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrate(db, { migrationsFolder: MIGRATIONS_DIR });

		await db.insert(schema.organization).values([
			{ id: "org-alpha-123456", name: "Alpha" },
			{ id: "org-beta-654321", name: "Beta" },
		]);
		await db.insert(schema.vocabGroup).values({
			id: "grp-1",
			orgId: "org-alpha-123456",
			name: "IELTS Speaking",
			normalizedName: "ielts speaking",
		});
		await db.insert(schema.vocabDeck).values([
			{
				id: "deck-en-custom",
				orgId: "org-alpha-123456",
				groupId: "grp-1",
				title: "Lesson 01",
				lang: "en",
				sourceLibraryDeckId: null,
			},
			{
				id: "deck-vi-custom",
				orgId: "org-alpha-123456",
				title: "Vietnamese",
				lang: "vi",
				sourceLibraryDeckId: null,
			},
			{
				id: "deck-cloned",
				orgId: "org-alpha-123456",
				title: "Cloned",
				lang: "en",
				sourceLibraryDeckId: "libdeck-1",
			},
		]);
		await db.insert(schema.vocabWord).values([
			{
				id: "w-missing-1",
				deckId: "deck-en-custom",
				word: "sustainable",
				translation: "bền vững",
				sortOrder: 0,
			},
			{
				id: "w-missing-dup",
				deckId: "deck-en-custom",
				word: "sustainable (adj.)",
				translation: "bền vững",
				sortOrder: 1,
			},
			{
				id: "w-unpronounceable",
				deckId: "deck-en-custom",
				word: "??? ---",
				translation: "rỗng",
				sortOrder: 2,
			},
			{
				id: "w-legacy-manual",
				deckId: "deck-en-custom",
				word: "legacyword",
				translation: "cũ",
				audioKey: "vocab/org-alpha-123456/w-legacy-manual/manual-uuid",
				sortOrder: 3,
			},
			{
				id: "w-already-michael",
				deckId: "deck-en-custom",
				word: "doneword",
				translation: "xong",
				audioKey:
					"vocab/org-alpha-123456/w-already-michael/vieneu-michael-550e8400-e29b-41d4-a716-446655440000.mp3",
				sortOrder: 4,
			},
			{
				id: "w-vi",
				deckId: "deck-vi-custom",
				word: "xin chào",
				translation: "hello",
				sortOrder: 0,
			},
			{
				id: "w-cloned",
				deckId: "deck-cloned",
				word: "clonedword",
				translation: "từ clone",
				sortOrder: 0,
			},
		]);

		const runner = createLibsqlVocabPromoteRunner(client);

		const defaultTargets = await findCustomVocabWordsForAudioBackfill(runner);
		expect(defaultTargets.map((t) => t.wordId)).toEqual([
			"w-missing-1",
			"w-missing-dup",
			"w-unpronounceable",
		]);

		const forceTargets = await findCustomVocabWordsForAudioBackfill(runner, {
			force: true,
			voiceSlug: "michael",
		});
		expect(forceTargets.map((t) => t.wordId)).toEqual([
			"w-missing-1",
			"w-missing-dup",
			"w-unpronounceable",
			"w-legacy-manual",
		]);

		const withCloned = await findCustomVocabWordsForAudioBackfill(runner, {
			includeCloned: true,
		});
		expect(withCloned.some((t) => t.wordId === "w-cloned")).toBe(true);

		const limited = await findCustomVocabWordsForAudioBackfill(runner, {
			groupNames: ["ielts speaking"],
			limit: 1,
		});
		expect(limited).toHaveLength(1);

		const audit = buildBackfillVocabAudioAuditReport(forceTargets, {
			publicLogs: true,
		});
		expect(audit.totalOrgs).toBe(1);
		expect(audit.totalDecks).toBe(1);
		expect(audit.totalTargets).toBe(4);
		expect(audit.missingCount).toBe(3);
		expect(audit.overwriteLegacyCount).toBe(1);
		expect(audit.uniqueSpokenWords).toBe(2); // sustainable + legacyword
		expect(audit.estimatedMaxTokens).toBe(120);
		expect(audit.unpronounceableCount).toBe(1);
		expect(audit.decks[0]?.orgId).not.toContain("org-alpha-123456");
		expect(audit.decks[0]?.deckId).not.toContain("deck-en-custom");

		client.close();
	});

	it("reuses only verified VieNeu keys within same org, isolates orgs, checks head once per key, preserves old R2 objects, and writes preimage/rollback SQL", async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrate(db, { migrationsFolder: MIGRATIONS_DIR });

		await db.insert(schema.organization).values([
			{ id: "org-1", name: "Org 1" },
			{ id: "org-2", name: "Org 2" },
		]);
		await db.insert(schema.vocabDeck).values([
			{ id: "d-1", orgId: "org-1", title: "D1", lang: "en" },
			{ id: "d-2", orgId: "org-2", title: "D2", lang: "en" },
		]);

		const validExistingKey =
			"vocab/org-1/w-valid/vieneu-michael-550e8400-e29b-41d4-a716-446655440001.mp3";
		const staleExistingKey =
			"vocab/org-1/w-stale/vieneu-michael-550e8400-e29b-41d4-a716-446655440002.mp3";
		const manualExistingKey = "vocab/org-1/w-man/manual-1234";

		await db.insert(schema.vocabWord).values([
			{
				id: "w-valid",
				deckId: "d-1",
				word: "resilient",
				translation: "kiên cường",
				audioKey: validExistingKey,
				sortOrder: 0,
			},
			{
				id: "w-reuse-1",
				deckId: "d-1",
				word: "Resilient (adj.)",
				translation: "kiên cường",
				sortOrder: 1,
			},
			{
				id: "w-reuse-2",
				deckId: "d-1",
				word: "resilient",
				translation: "bền bỉ",
				sortOrder: 2,
			},
			{
				id: "w-stale",
				deckId: "d-1",
				word: "ghostword",
				translation: "ma",
				audioKey: staleExistingKey,
				sortOrder: 3,
			},
			{
				id: "w-stale-target",
				deckId: "d-1",
				word: "ghostword",
				translation: "ma",
				sortOrder: 4,
			},
			{
				id: "w-man",
				deckId: "d-1",
				word: "manualonly",
				translation: "tay",
				audioKey: manualExistingKey,
				sortOrder: 5,
			},
			{
				id: "w-org2",
				deckId: "d-2",
				word: "resilient",
				translation: "kiên cường",
				sortOrder: 0,
			},
		]);

		const runner = createLibsqlVocabPromoteRunner(client);
		const targets = await findCustomVocabWordsForAudioBackfill(runner, {
			force: true,
			voiceSlug: "michael",
		});

		const headCalls = new Map<string, number>();
		const uploaded = new Map<string, Uint8Array>();
		const backupDir = mkdtempSync(join(tmpdir(), "vocab-audio-backfill-"));

		try {
			const res = await applyVocabAudioBackfill({
				stage: "staging",
				voiceSlug: "michael",
				runner,
				targets,
				force: true,
				backupDir,
				timestamp: "20261222-test",
				concurrency: 2,
				delayMs: 0,
				headAudio: async (key) => {
					headCalls.set(key, (headCalls.get(key) ?? 0) + 1);
					return key === validExistingKey;
				},
				generateAudio: async (input) => ({
					bytes: MP3_SAMPLE,
					contentType: "audio/mpeg",
					spokenText: input.word,
					telemetry: { tokensCharged: 60, tokensRemaining: 300_000 },
				}),
				uploadAudio: async ({ objectKey, bytes }) => {
					uploaded.set(objectKey, bytes);
				},
			});

			expect(res.reused).toBe(2); // w-reuse-1 & w-reuse-2 reuse validExistingKey
			expect(res.generated).toBe(3); // w-stale-target (head miss), w-man (legacy overwritten), w-org2 (org isolated)
			expect(res.failed).toHaveLength(0);
			expect(headCalls.get(validExistingKey)).toBe(1);
			expect(headCalls.get(staleExistingKey)).toBe(1);
			expect(uploaded.size).toBe(3);

			const org2Row = await runner.queryRows(
				"SELECT audio_key FROM vocab_word WHERE id = ?",
				["w-org2"],
			);
			expect(isVieneuAudioKey(String(org2Row[0]?.audio_key), "michael")).toBe(
				true,
			);
			expect(String(org2Row[0]?.audio_key)).not.toBe(validExistingKey);

			expect(res.preimagePath && existsSync(res.preimagePath)).toBe(true);
			expect(res.rollbackSqlPath && existsSync(res.rollbackSqlPath)).toBe(true);
			const rollbackSql = res.rollbackSqlPath
				? readFileSync(res.rollbackSqlPath, "utf8")
				: "";
			expect(rollbackSql).toContain(
				`SET audio_key = '${manualExistingKey}', audio_url = NULL WHERE id = 'w-man'`,
			);
			expect(rollbackSql).toContain(
				"SET audio_key = NULL, audio_url = NULL WHERE id = 'w-org2'",
			);
		} finally {
			rmSync(backupDir, { recursive: true, force: true });
			client.close();
		}
	});

	it("retries 429, soft-stops on quota exceeded and 3 consecutive rate limits while still writing rollback SQL", async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrate(db, { migrationsFolder: MIGRATIONS_DIR });

		await db.insert(schema.organization).values({ id: "org-s", name: "S" });
		await db.insert(schema.vocabDeck).values({
			id: "d-s",
			orgId: "org-s",
			title: "Soft Stop",
			lang: "en",
		});
		await db.insert(schema.vocabWord).values([
			{
				id: "s-1",
				deckId: "d-s",
				word: "first",
				translation: "1",
				sortOrder: 0,
			},
			{
				id: "s-2",
				deckId: "d-s",
				word: "quota",
				translation: "2",
				sortOrder: 1,
			},
			{
				id: "s-3",
				deckId: "d-s",
				word: "after",
				translation: "3",
				sortOrder: 2,
			},
		]);

		const runner = createLibsqlVocabPromoteRunner(client);
		const backupDir = mkdtempSync(join(tmpdir(), "vocab-audio-stop-"));
		try {
			const targets = await findCustomVocabWordsForAudioBackfill(runner);
			let firstAttempts = 0;
			const quotaRes = await applyVocabAudioBackfill({
				stage: "staging",
				runner,
				targets,
				backupDir,
				concurrency: 1,
				delayMs: 0,
				retryDelaysMs: [0],
				generateAudio: async (input) => {
					if (input.word === "first") {
						firstAttempts += 1;
						if (firstAttempts === 1) {
							throw new VieneuVocabAudioError(
								VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED,
								"429",
								429,
								0,
							);
						}
						return {
							bytes: MP3_SAMPLE,
							contentType: "audio/mpeg",
							spokenText: "first",
							telemetry: { tokensRemaining: 60 },
						};
					}
					throw new VieneuVocabAudioError(
						VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED,
						"out of tokens",
						429,
						undefined,
						{ tokensRemaining: 0 },
					);
				},
				uploadAudio: async () => undefined,
			});
			expect(firstAttempts).toBe(2);
			expect(quotaRes.generated).toBe(1);
			expect(quotaRes.stoppedEarly).toBe(true);
			expect(quotaRes.stopReason).toBe("quota_exceeded");
			expect(
				quotaRes.rollbackSqlPath && existsSync(quotaRes.rollbackSqlPath),
			).toBe(true);
			const rb = quotaRes.rollbackSqlPath
				? readFileSync(quotaRes.rollbackSqlPath, "utf8")
				: "";
			expect(rb).toContain("s-1");

			// 3 consecutive rate limits -> soft stop
			await db.insert(schema.vocabWord).values([
				{
					id: "r-1",
					deckId: "d-s",
					word: "r1",
					translation: "1",
					sortOrder: 10,
				},
				{
					id: "r-2",
					deckId: "d-s",
					word: "r2",
					translation: "2",
					sortOrder: 11,
				},
				{
					id: "r-3",
					deckId: "d-s",
					word: "r3",
					translation: "3",
					sortOrder: 12,
				},
				{
					id: "r-4",
					deckId: "d-s",
					word: "r4",
					translation: "4",
					sortOrder: 13,
				},
			]);
			const rlTargets = await findCustomVocabWordsForAudioBackfill(runner);
			const rlRes = await applyVocabAudioBackfill({
				stage: "staging",
				runner,
				targets: rlTargets,
				concurrency: 1,
				delayMs: 0,
				retryDelaysMs: [],
				generateAudio: async () => {
					throw new VieneuVocabAudioError(
						VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED,
						"429",
						429,
						0,
					);
				},
				uploadAudio: async () => undefined,
			});
			expect(rlRes.stoppedEarly).toBe(true);
			expect(rlRes.stopReason).toBe("rate_limited");
			expect(rlRes.failed).toHaveLength(3);
		} finally {
			rmSync(backupDir, { recursive: true, force: true });
			client.close();
		}
	});

	it("enforces defaults and prod safety gate in CLI argument parser", () => {
		const defaults = parseVocabAudioBackfillArgs(["--d1"]);
		expect(defaults.concurrency).toBe(2);
		expect(defaults.delayMs).toBe(250);
		expect(defaults.force).toBe(false);

		expect(() =>
			parseVocabAudioBackfillArgs([
				"--d1",
				"--stage",
				"prod",
				"--mode",
				"apply",
			]),
		).toThrow(/--allow-prod/);

		const validProd = parseVocabAudioBackfillArgs([
			"--d1",
			"--stage",
			"prod",
			"--mode",
			"apply",
			"--allow-prod",
			"--confirm-prod",
			"prod",
			"--force",
			"--group-names",
			"IELTS Speaking; Writing",
			"--limit",
			"20",
			"--public-logs",
		]);
		expect(validProd.force).toBe(true);
		expect(validProd.groupNames).toEqual(["IELTS Speaking", "Writing"]);
		expect(validProd.limit).toBe(20);
		expect(validProd.publicLogs).toBe(true);
	});
});
