import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { VOCAB_ERROR_CODES } from "@teacher-os/api/contracts";
import {
	isVieneuAudioKey,
	VieneuVocabAudioError,
} from "@teacher-os/api/lib/vieneu-vocab-audio";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test } from "vitest";
import type { Db } from "../../app";
import type { MediaStore, StoredMedia } from "../media-store";
import type { VocabAudioGenerator } from "./audio-generator";
import {
	buildVocabWordUpdateAutoAudioTask,
	dispatchVocabAutoAudio,
	runVocabAutoAudioBatch,
} from "./auto-audio";
import {
	buildDeterministicTestMp3,
	createFakeVocabAudioGenerator,
} from "./fake-audio-generator";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);

function createMemoryStore(): MediaStore & {
	objects: Map<string, { bytes: Uint8Array; contentType: string }>;
} {
	const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
	return {
		objects,
		async put(key, body, meta) {
			const reader = body.getReader();
			const chunks: Uint8Array[] = [];
			let total = 0;
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				if (value) {
					chunks.push(value);
					total += value.byteLength;
				}
			}
			const out = new Uint8Array(total);
			let offset = 0;
			for (const chunk of chunks) {
				out.set(chunk, offset);
				offset += chunk.byteLength;
			}
			objects.set(key, { bytes: out, contentType: meta.contentType });
		},
		async head(key) {
			const found = objects.get(key);
			if (!found) return null;
			return { contentType: found.contentType, size: found.bytes.byteLength };
		},
		async get(key): Promise<StoredMedia | null> {
			const found = objects.get(key);
			if (!found) return null;
			return {
				body: new ReadableStream({
					start(controller) {
						controller.enqueue(found.bytes);
						controller.close();
					},
				}),
				contentType: found.contentType,
				size: found.bytes.byteLength,
			};
		},
		async delete(key) {
			objects.delete(key);
		},
	};
}

async function setupTestDb() {
	const client = createClient({ url: "file::memory:" });
	const db = drizzle(client, { schema }) as unknown as Db;
	await migrateTestDb(db as never, { migrationsFolder: MIGRATIONS_DIR });
	await db.insert(schema.organization).values({ id: "org-1", name: "Org 1" });
	await db.insert(schema.vocabDeck).values([
		{ id: "d-en", orgId: "org-1", title: "EN Deck", lang: "en" },
		{ id: "d-vi", orgId: "org-1", title: "VI Deck", lang: "vi" },
	]);
	return { client, db };
}

describe("vocab auto-audio", () => {
	test("buildVocabWordUpdateAutoAudioTask implements all 4 word-edit rules", () => {
		const vieneuKey =
			"vocab/org-1/w-1/vieneu-michael-550e8400-e29b-41d4-a716-446655440001.mp3";
		const manualKey = "vocab/org-1/w-1/manual-uuid-1234";

		// 1. Same spoken text
		expect(
			buildVocabWordUpdateAutoAudioTask(
				{ id: "w-1", word: "apple (n.)", audioKey: vieneuKey, audioUrl: null },
				"apple",
				"en",
			),
		).toBeNull();
		expect(
			buildVocabWordUpdateAutoAudioTask(
				{ id: "w-1", word: "apple (n.)", audioKey: null, audioUrl: null },
				"apple",
				"en",
			),
		).toEqual({
			mode: "fill-missing",
			wordId: "w-1",
			word: "apple",
			lang: "en",
		});

		// 2. Changed text & no audio
		expect(
			buildVocabWordUpdateAutoAudioTask(
				{ id: "w-1", word: "apple", audioKey: null, audioUrl: null },
				"orange",
				"en",
			),
		).toEqual({
			mode: "fill-missing",
			wordId: "w-1",
			word: "orange",
			lang: "en",
		});

		// 3. Changed text & VieNeu audio -> replace-vieneu
		expect(
			buildVocabWordUpdateAutoAudioTask(
				{ id: "w-1", word: "apple", audioKey: vieneuKey, audioUrl: null },
				"orange",
				"en",
			),
		).toEqual({
			mode: "replace-vieneu",
			wordId: "w-1",
			word: "orange",
			expectedOldAudioKey: vieneuKey,
			lang: "en",
		});

		// 4. Changed text & manual audio or library URL -> preserve
		expect(
			buildVocabWordUpdateAutoAudioTask(
				{ id: "w-1", word: "apple", audioKey: manualKey, audioUrl: null },
				"orange",
				"en",
			),
		).toBeNull();
		expect(
			buildVocabWordUpdateAutoAudioTask(
				{
					id: "w-1",
					word: "apple",
					audioKey: null,
					audioUrl: "https://example.invalid/a.mp3",
				},
				"orange",
				"en",
			),
		).toBeNull();
	});

	test("caps batch at 20 unique words, deduplicates within batch, skips non-English & unpronounceable entries", async () => {
		const { client, db } = await setupTestDb();
		try {
			const words = Array.from({ length: 22 }, (_, i) => ({
				id: `w-${i}`,
				deckId: "d-en",
				word: `term${i}`,
				translation: `nghĩa ${i}`,
				sortOrder: i,
			}));
			words.push({
				id: "w-dup",
				deckId: "d-en",
				word: "term0 (adj.)",
				translation: "trùng",
				sortOrder: 99,
			});
			words.push({
				id: "w-vi",
				deckId: "d-vi",
				word: "xin chào",
				translation: "hello",
				sortOrder: 0,
			});
			words.push({
				id: "w-sym",
				deckId: "d-en",
				word: "???",
				translation: "ký hiệu",
				sortOrder: 100,
			});
			await db.insert(schema.vocabWord).values(words);

			const store = createMemoryStore();
			const fakeGen = createFakeVocabAudioGenerator();

			const summary = await runVocabAutoAudioBatch(
				db,
				"org-1",
				words.map((w) => ({
					mode: "fill-missing" as const,
					wordId: w.id,
					word: w.word,
					lang: w.deckId === "d-vi" ? "vi" : "en",
				})),
				{ store, generator: fakeGen },
			);

			expect(summary.attempted).toBe(20);
			expect(summary.generated).toBe(20);
			expect(summary.failed).toBe(0);
			expect(summary.stoppedReason).toBeNull();
			expect(fakeGen.calls).toHaveLength(20);
			expect(store.objects.size).toBe(20);

			const [w0] = await db
				.select({ audioKey: schema.vocabWord.audioKey })
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.id, "w-0"));
			const [wDup] = await db
				.select({ audioKey: schema.vocabWord.audioKey })
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.id, "w-dup"));
			expect(w0?.audioKey).toBeTruthy();
			expect(isVieneuAudioKey(w0?.audioKey, "michael")).toBe(true);
			expect(wDup?.audioKey).toBe(w0?.audioKey);

			const [w20] = await db
				.select({ audioKey: schema.vocabWord.audioKey })
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.id, "w-20"));
			const [wVi] = await db
				.select({ audioKey: schema.vocabWord.audioKey })
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.id, "w-vi"));
			expect(w20?.audioKey).toBeNull();
			expect(wVi?.audioKey).toBeNull();
		} finally {
			client.close();
		}
	});

	test("protects manual upload and concurrent edits via CAS, GCs old VieNeu key on replace-vieneu, and deletes orphan object on CAS loss", async () => {
		const { client, db } = await setupTestDb();
		try {
			const oldVieneuKey =
				"vocab/org-1/w-rep/vieneu-michael-550e8400-e29b-41d4-a716-446655440010.mp3";
			const manualKey = "vocab/org-1/w-man/manual-1234";
			const store = createMemoryStore();
			store.objects.set(oldVieneuKey, {
				bytes: buildDeterministicTestMp3("old"),
				contentType: "audio/mpeg",
			});
			store.objects.set(manualKey, {
				bytes: buildDeterministicTestMp3("manual"),
				contentType: "audio/mpeg",
			});

			await db.insert(schema.vocabWord).values([
				{
					id: "w-rep",
					deckId: "d-en",
					word: "updatedword",
					translation: "đã sửa",
					audioKey: oldVieneuKey,
				},
				{
					id: "w-man",
					deckId: "d-en",
					word: "manualword",
					translation: "thủ công",
					audioKey: manualKey,
				},
				{
					id: "w-stale-edit",
					deckId: "d-en",
					word: "secondedit",
					translation: "sửa lần 2",
					audioKey: oldVieneuKey,
				},
			]);

			const fakeGen = createFakeVocabAudioGenerator();
			await runVocabAutoAudioBatch(
				db,
				"org-1",
				[
					{
						mode: "replace-vieneu",
						wordId: "w-rep",
						word: "updatedword",
						expectedOldAudioKey: oldVieneuKey,
						lang: "en",
					},
					{
						mode: "fill-missing",
						wordId: "w-man",
						word: "manualword",
						lang: "en",
					},
					{
						mode: "replace-vieneu",
						wordId: "w-stale-edit",
						word: "firstedit",
						expectedOldAudioKey: oldVieneuKey,
						lang: "en",
					},
				],
				{ store, generator: fakeGen, concurrency: 1 },
			);

			const [repRow] = await db
				.select({ audioKey: schema.vocabWord.audioKey })
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.id, "w-rep"));
			expect(repRow?.audioKey).not.toBe(oldVieneuKey);
			expect(isVieneuAudioKey(repRow?.audioKey, "michael")).toBe(true);
			// oldVieneuKey is still referenced by w-stale-edit so GC must preserve it
			expect(store.objects.has(oldVieneuKey)).toBe(true);

			const [manRow] = await db
				.select({ audioKey: schema.vocabWord.audioKey })
				.from(schema.vocabWord)
				.where(eq(schema.vocabWord.id, "w-man"));
			expect(manRow?.audioKey).toBe(manualKey);
			// Objects only contain oldVieneuKey, manualKey, and the winning w-rep key (orphans deleted)
			expect(store.objects.size).toBe(3);

			// Once w-stale-edit is updated cleanly, oldVieneuKey is GC'd
			await runVocabAutoAudioBatch(
				db,
				"org-1",
				[
					{
						mode: "replace-vieneu",
						wordId: "w-stale-edit",
						word: "secondedit",
						expectedOldAudioKey: oldVieneuKey,
						lang: "en",
					},
				],
				{ store, generator: fakeGen, concurrency: 1 },
			);
			expect(store.objects.has(oldVieneuKey)).toBe(false);
		} finally {
			client.close();
		}
	});

	test("stops softly on quota exceeded, disabled, 2 consecutive rate limits, and wall budget; dispatch no-ops without runInBackground", async () => {
		const { client, db } = await setupTestDb();
		try {
			await db.insert(schema.vocabWord).values([
				{
					id: "q-1",
					deckId: "d-en",
					word: "__vieneu_quota__",
					translation: "q",
				},
				{ id: "q-2", deckId: "d-en", word: "afterquota", translation: "a" },
				{
					id: "r-1",
					deckId: "d-en",
					word: "__vieneu_rate_limit__ a",
					translation: "r1",
				},
				{
					id: "r-2",
					deckId: "d-en",
					word: "__vieneu_rate_limit__ b",
					translation: "r2",
				},
				{ id: "r-3", deckId: "d-en", word: "afterrl", translation: "r3" },
			]);

			const store = createMemoryStore();
			const fakeGen = createFakeVocabAudioGenerator();

			const quotaRes = await runVocabAutoAudioBatch(
				db,
				"org-1",
				[
					{
						mode: "fill-missing",
						wordId: "q-1",
						word: "__vieneu_quota__",
						lang: "en",
					},
					{
						mode: "fill-missing",
						wordId: "q-2",
						word: "afterquota",
						lang: "en",
					},
				],
				{ store, generator: fakeGen, concurrency: 1 },
			);
			expect(quotaRes.stoppedReason).toBe("quota_exceeded");
			expect(quotaRes.attempted).toBe(1);

			const rlRes = await runVocabAutoAudioBatch(
				db,
				"org-1",
				[
					{
						mode: "fill-missing",
						wordId: "r-1",
						word: "__vieneu_rate_limit__ a",
						lang: "en",
					},
					{
						mode: "fill-missing",
						wordId: "r-2",
						word: "__vieneu_rate_limit__ b",
						lang: "en",
					},
					{ mode: "fill-missing", wordId: "r-3", word: "afterrl", lang: "en" },
				],
				{ store, generator: fakeGen, concurrency: 1 },
			);
			expect(rlRes.stoppedReason).toBe("rate_limited");
			expect(rlRes.attempted).toBe(2);

			const disabledGen: VocabAudioGenerator = {
				voiceSlug: "michael",
				async generate() {
					throw new VieneuVocabAudioError(
						VOCAB_ERROR_CODES.AUDIO_GEN_DISABLED,
						"disabled",
					);
				},
			};
			const disabledRes = await runVocabAutoAudioBatch(
				db,
				"org-1",
				[
					{
						mode: "fill-missing",
						wordId: "q-2",
						word: "afterquota",
						lang: "en",
					},
					{ mode: "fill-missing", wordId: "r-3", word: "afterrl", lang: "en" },
				],
				{ store, generator: disabledGen, concurrency: 1 },
			);
			expect(disabledRes.stoppedReason).toBe("disabled");
			expect(disabledRes.attempted).toBe(1);

			const budgetRes = await runVocabAutoAudioBatch(
				db,
				"org-1",
				[
					{
						mode: "fill-missing",
						wordId: "q-2",
						word: "afterquota",
						lang: "en",
					},
				],
				{ store, generator: fakeGen, wallBudgetMs: 100, minRemainingMs: 500 },
			);
			expect(budgetRes.stoppedReason).toBe("wall_budget");
			expect(budgetRes.attempted).toBe(0);

			// dispatchVocabAutoAudio is a strict no-op when runInBackground is omitted
			const callsBefore = fakeGen.calls.length;
			dispatchVocabAutoAudio(
				db,
				"org-1",
				[
					{
						mode: "fill-missing",
						wordId: "q-2",
						word: "afterquota",
						lang: "en",
					},
				],
				{
					getMediaStore: () => store,
					getVocabAudioGenerator: () => fakeGen,
				},
			);
			expect(fakeGen.calls.length).toBe(callsBefore);
		} finally {
			client.close();
		}
	});
});
