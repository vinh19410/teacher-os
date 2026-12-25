import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { VOCAB_ERROR_CODES } from "@teacher-os/api/contracts";
import { GlmVocabImageError } from "@teacher-os/api/lib/glm-vocab-image";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, it } from "vitest";
import { parseVocabImageBackfillArgs } from "../../scripts/backfill-vocab-images";
import * as schema from "../schema/index";
import { migrateTestDb } from "../testing/migrate-test-db";
import {
	applyVocabImageBackfill,
	buildBackfillVocabAuditReport,
	createLibsqlVocabPromoteRunner,
	findCustomVocabWordsMissingImages,
} from "./backfill-vocab-images";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../migrations", import.meta.url).href,
);
const PNG_SAMPLE = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe("backfill-vocab-images (#1171)", () => {
	it("selects only custom deck words missing images by default, supports filters/limit/includeCloned, and masks IDs in public audit", async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });

		await db.insert(schema.organization).values([
			{ id: "org-alpha-123456", name: "Alpha" },
			{ id: "org-beta-654321", name: "Beta" },
		]);
		await db.insert(schema.vocabGroup).values({
			id: "grp-ielts-1",
			orgId: "org-alpha-123456",
			name: "IELTS BRIDGE",
			normalizedName: "ielts bridge",
		});
		await db.insert(schema.vocabDeck).values([
			{
				id: "deck-custom-1",
				orgId: "org-alpha-123456",
				groupId: "grp-ielts-1",
				title: "Week 1 - Environment",
				lessonNumber: 1,
				topic: "Environment",
				sourceLibraryDeckId: null,
			},
			{
				id: "deck-cloned-1",
				orgId: "org-alpha-123456",
				groupId: null,
				title: "Cloned Library Deck",
				sourceLibraryDeckId: "libdeck-1",
			},
			{
				id: "deck-beta-1",
				orgId: "org-beta-654321",
				groupId: null,
				title: "Beta Custom Deck",
				sourceLibraryDeckId: null,
			},
		]);
		await db.insert(schema.vocabWord).values([
			{
				id: "w-custom-missing-1",
				deckId: "deck-custom-1",
				word: "sustainable",
				entryType: "word",
				translation: "bền vững",
				sortOrder: 0,
			},
			{
				id: "w-custom-missing-2",
				deckId: "deck-custom-1",
				word: "carbon footprint",
				entryType: "chunk",
				translation: "dấu chân carbon",
				sortOrder: 1,
			},
			{
				id: "w-custom-has-key",
				deckId: "deck-custom-1",
				word: "recycle",
				translation: "tái chế",
				imageKey: "vocab-img/org-alpha-123456/w-custom-has-key/existing.png",
				sortOrder: 2,
			},
			{
				id: "w-cloned-missing",
				deckId: "deck-cloned-1",
				word: "libraryword",
				translation: "từ thư viện",
				sortOrder: 0,
			},
			{
				id: "w-beta-missing",
				deckId: "deck-beta-1",
				word: "sustainable",
				entryType: "word",
				translation: "bền vững",
				sortOrder: 0,
			},
		]);

		const runner = createLibsqlVocabPromoteRunner(client);

		const allCustom = await findCustomVocabWordsMissingImages(runner);
		expect(allCustom.map((w) => w.wordId)).toEqual([
			"w-custom-missing-1",
			"w-custom-missing-2",
			"w-beta-missing",
		]);

		const byGroup = await findCustomVocabWordsMissingImages(runner, {
			groupNames: ["ielts bridge"],
		});
		expect(byGroup.map((w) => w.wordId)).toEqual([
			"w-custom-missing-1",
			"w-custom-missing-2",
		]);

		const limited = await findCustomVocabWordsMissingImages(runner, {
			limit: 1,
		});
		expect(limited).toHaveLength(1);

		const withCloned = await findCustomVocabWordsMissingImages(runner, {
			includeCloned: true,
			orgId: "org-alpha-123456",
		});
		expect(withCloned.map((w) => w.wordId)).toEqual([
			"w-custom-missing-1",
			"w-custom-missing-2",
			"w-cloned-missing",
		]);

		const publicReport = buildBackfillVocabAuditReport(allCustom, {
			publicLogs: true,
		});
		expect(publicReport.totalMissingWords).toBe(3);
		expect(publicReport.totalOrgs).toBe(2);
		expect(publicReport.decks[0]?.orgId).not.toContain("org-alpha-123456");
		expect(publicReport.decks[0]?.deckId).not.toContain("deck-custom-1");

		client.close();
	});

	it("applies backfill with R2 upload, same-org dedup reuse, cross-org isolation, error isolation, and rollback SQL", async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });

		await db.insert(schema.organization).values([
			{ id: "org-1", name: "Org 1" },
			{ id: "org-2", name: "Org 2" },
		]);
		await db.insert(schema.vocabDeck).values([
			{ id: "d1-a", orgId: "org-1", title: "Deck 1A" },
			{ id: "d1-b", orgId: "org-1", title: "Deck 1B" },
			{ id: "d2-a", orgId: "org-2", title: "Deck 2A" },
		]);
		await db.insert(schema.vocabWord).values([
			// Already has image in org-1 -> w-org1-reuse-existing should reuse its key!
			{
				id: "w-org1-existing",
				deckId: "d1-a",
				word: "resilient",
				entryType: "word",
				translation: "kiên cường",
				imageKey: "vocab-img/org-1/w-org1-existing/seed.png",
				sortOrder: 0,
			},
			{
				id: "w-org1-reuse-existing",
				deckId: "d1-b",
				word: "Resilient",
				entryType: "word",
				translation: "kiên cường",
				sortOrder: 0,
			},
			// Fresh word in org-1 + duplicate in d1-b -> generated once, reused once
			{
				id: "w-org1-fresh-1",
				deckId: "d1-a",
				word: "habitat",
				entryType: "word",
				translation: "môi trường sống",
				sortOrder: 1,
			},
			{
				id: "w-org1-fresh-2",
				deckId: "d1-b",
				word: "habitat",
				entryType: "word",
				translation: "môi trường sống",
				sortOrder: 1,
			},
			// Same word in org-2 -> MUST NOT reuse org-1's image_key
			{
				id: "w-org2-isolated",
				deckId: "d2-a",
				word: "resilient",
				entryType: "word",
				translation: "kiên cường",
				sortOrder: 0,
			},
			// Blocked word -> recorded in failed[], does not stop others
			{
				id: "w-blocked",
				deckId: "d1-a",
				word: "blocked-word",
				entryType: "word",
				translation: "từ bị chặn",
				sortOrder: 2,
			},
		]);

		const runner = createLibsqlVocabPromoteRunner(client);
		const targets = await findCustomVocabWordsMissingImages(runner);
		const generatedWords: string[] = [];
		const uploadedObjects = new Map<string, Uint8Array>();
		const backupDir = mkdtempSync(join(tmpdir(), "vocab-backfill-test-"));

		try {
			const result = await applyVocabImageBackfill({
				stage: "staging",
				runner,
				targets,
				backupDir,
				timestamp: "20261206-test",
				concurrency: 2,
				delayMs: 0,
				retryDelaysMs: [0],
				secretsToRedact: ["secret-glm-token"],
				generateImage: async (input) => {
					if (input.word === "blocked-word") {
						throw new GlmVocabImageError(
							VOCAB_ERROR_CODES.IMAGE_GEN_CONTENT_BLOCKED,
							"content filter secret-glm-token",
							400,
						);
					}
					generatedWords.push(`${input.word}`);
					return {
						bytes: PNG_SAMPLE,
						contentType: "image/png",
						prompt: "mock prompt",
					};
				},
				uploadImage: async ({ objectKey, bytes }) => {
					uploadedObjects.set(objectKey, bytes);
				},
			});

			expect(result.total).toBe(5);
			expect(result.generated).toBe(2); // habitat (org-1) + resilient (org-2)
			expect(result.reused).toBe(2); // resilient (org-1 existing) + habitat (d1-b)
			expect(result.failed).toHaveLength(1);
			expect(result.failed[0]?.wordId).toBe("w-blocked");
			expect(result.failed[0]?.error).not.toContain("secret-glm-token");

			// Cross-org isolation: org-2 did NOT reuse org-1's key
			const org2Row = await runner.queryRows(
				"SELECT image_key FROM vocab_word WHERE id = ?",
				["w-org2-isolated"],
			);
			const org1ReuseRow = await runner.queryRows(
				"SELECT image_key FROM vocab_word WHERE id = ?",
				["w-org1-reuse-existing"],
			);
			expect(org1ReuseRow[0]?.image_key).toBe(
				"vocab-img/org-1/w-org1-existing/seed.png",
			);
			expect(String(org2Row[0]?.image_key)).toMatch(
				/^vocab-img\/org-2\/w-org2-isolated\//,
			);

			// habitat in d1-a and d1-b share the same newly generated R2 key
			const h1 = await runner.queryRows(
				"SELECT image_key FROM vocab_word WHERE id = ?",
				["w-org1-fresh-1"],
			);
			const h2 = await runner.queryRows(
				"SELECT image_key FROM vocab_word WHERE id = ?",
				["w-org1-fresh-2"],
			);
			expect(h1[0]?.image_key).toBe(h2[0]?.image_key);
			expect(uploadedObjects.size).toBe(2);

			// Preimage + rollback SQL files exist and contain exact rollback statements
			expect(result.preimagePath && existsSync(result.preimagePath)).toBe(true);
			expect(result.rollbackSqlPath && existsSync(result.rollbackSqlPath)).toBe(
				true,
			);
			const rollbackSql = result.rollbackSqlPath
				? readFileSync(result.rollbackSqlPath, "utf8")
				: "";
			expect(rollbackSql).toContain("UPDATE vocab_word SET image_key = NULL");
			expect(rollbackSql).toContain("w-org2-isolated");
			expect(rollbackSql).not.toContain("w-blocked");
		} finally {
			rmSync(backupDir, { recursive: true, force: true });
			client.close();
		}
	});

	it("enforces prod confirmation flags and safer concurrency/delay defaults in CLI arg parser", () => {
		const defaults = parseVocabImageBackfillArgs(["--d1"]);
		expect(defaults.concurrency).toBe(1);
		expect(defaults.delayMs).toBe(1500);

		expect(() =>
			parseVocabImageBackfillArgs([
				"--d1",
				"--stage",
				"prod",
				"--mode",
				"apply",
			]),
		).toThrow(/--allow-prod/);

		const validProd = parseVocabImageBackfillArgs([
			"--d1",
			"--stage",
			"prod",
			"--mode",
			"apply",
			"--allow-prod",
			"--confirm-prod",
			"prod",
			"--group-names",
			"IELTS BRIDGE; Giao tiếp",
			"--limit",
			"25",
			"--concurrency",
			"3",
			"--public-logs",
		]);
		expect(validProd.stage).toBe("prod");
		expect(validProd.mode).toBe("apply");
		expect(validProd.groupNames).toEqual(["IELTS BRIDGE", "Giao tiếp"]);
		expect(validProd.limit).toBe(25);
		expect(validProd.concurrency).toBe(3);
		expect(validProd.publicLogs).toBe(true);
	});

	it("retries IMAGE_GEN_RATE_LIMITED with backoff and succeeds on retry", async () => {
		const client = createClient({ url: "file::memory:" });
		const db = drizzle(client, { schema });
		await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });

		await db.insert(schema.organization).values({ id: "org-rl", name: "RL" });
		await db.insert(schema.vocabDeck).values({
			id: "deck-rl",
			orgId: "org-rl",
			title: "Rate Limit Deck",
		});
		await db.insert(schema.vocabWord).values({
			id: "w-rl-1",
			deckId: "deck-rl",
			word: "introduce",
			entryType: "word",
			translation: "giới thiệu",
			sortOrder: 0,
		});

		const runner = createLibsqlVocabPromoteRunner(client);
		const targets = await findCustomVocabWordsMissingImages(runner);
		let attempts = 0;

		try {
			const result = await applyVocabImageBackfill({
				stage: "staging",
				runner,
				targets,
				concurrency: 1,
				delayMs: 0,
				retryDelaysMs: [0, 0],
				rateLimitCooldownMs: 0,
				generateImage: async () => {
					attempts += 1;
					if (attempts === 1) {
						throw new GlmVocabImageError(
							VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED,
							"GLM rate limit (429)",
							429,
							0,
						);
					}
					return {
						bytes: PNG_SAMPLE,
						contentType: "image/png",
						prompt: "mock",
					};
				},
				uploadImage: async () => undefined,
			});

			expect(attempts).toBe(2);
			expect(result.generated).toBe(1);
			expect(result.failed).toHaveLength(0);
		} finally {
			client.close();
		}
	});
});
