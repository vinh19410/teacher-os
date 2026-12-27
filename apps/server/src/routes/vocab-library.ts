import {
	deserializeVocabParaphrasePairs,
	normalizeVocabGroupName,
	VOCAB_ERROR_CODES,
	vocabLibraryCloneSchema,
} from "@teacher-os/api/contracts";
import {
	classTable,
	vocabDeck,
	vocabGroup,
	vocabLibraryCourse,
	vocabLibraryDeck,
	vocabLibraryWord,
	vocabWord,
} from "@teacher-os/db/schema/index";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Hono } from "hono";
import { z } from "zod";
import type { Db, KernelCtx } from "../app";
import { isBankDeckSql } from "../lib/access/class-scope";
import { chunkItems } from "../lib/vocab/vocab-service";

type Env = { Variables: { kernelCtx: KernelCtx } };

const MAX_CLONE_DECKS = 50;
const MAX_CLONE_STATEMENTS = 500;
/**
 * Giới hạn số dòng `vocab_word` mỗi câu INSERT khi clone từ thư viện (5 * 17 = 85 < 100 biến bind của D1).
 */
export const MAX_CLONE_WORD_INSERT_CHUNK = 5;
const MAX_DEDUP_QUERY_CHUNK = 45;
const DEFAULT_WORDS_PREVIEW_LIMIT = 20;
const MAX_WORDS_PREVIEW_LIMIT = 50;

const cloneRawEnvelopeSchema = z
	.object({
		classId: z.string().min(1).nullable().optional().default(null),
		deckIds: z.array(z.string().min(1)).min(1),
		groupByCourse: z.boolean().optional(),
		skipDuplicates: z.boolean().optional(),
	})
	.strict();
/**
 * Built-in Vocabulary Library sub-router (#361).
 * - Mounted at `/api/kernel/vocab-library`.
 * - Every route enforces `if (!ctx) return 401` because `bootstrapMiddleware`
 *   lets unauthenticated requests fall through to route handlers.
 * - Browse endpoints (`GET /courses`, `GET /courses/:courseId/decks`,
 *   `GET /decks/:deckId/words`) are intentionally global across all authenticated
 *   teacher orgs.
 * - `POST /clone` is org-scoped: verifies `classId` belongs to `ctx.orgId`
 *   before touching any library table, enforces deduplication and statement caps,
 *   and writes cloned `vocab_deck` + `vocab_word` rows in a single `db.batch`.
 */
export function vocabLibraryRoutes(deps: { getDb(): Db }) {
	const routes = new Hono<Env>();

	routes.get("/courses", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const db = deps.getDb();

		const [courses, deckCounts] = await Promise.all([
			db
				.select()
				.from(vocabLibraryCourse)
				.orderBy(asc(vocabLibraryCourse.sortOrder), asc(vocabLibraryCourse.id)),
			db
				.select({
					courseId: vocabLibraryDeck.courseId,
					count: sql<number>`count(*)`,
				})
				.from(vocabLibraryDeck)
				.groupBy(vocabLibraryDeck.courseId),
		]);

		const countByCourse = new Map<string, number>();
		for (const row of deckCounts) {
			countByCourse.set(row.courseId, Number(row.count));
		}

		return c.json({
			courses: courses.map((course) => ({
				id: course.id,
				name: course.name,
				description: course.description ?? null,
				target: course.target ?? null,
				deckCount: countByCourse.get(course.id) ?? 0,
				sortOrder: course.sortOrder,
			})),
		});
	});

	routes.get("/courses/:courseId/decks", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const courseId = c.req.param("courseId");
		const db = deps.getDb();

		const [course] = await db
			.select({ id: vocabLibraryCourse.id })
			.from(vocabLibraryCourse)
			.where(eq(vocabLibraryCourse.id, courseId))
			.limit(1);

		if (!course) {
			return c.json(
				{
					error: VOCAB_ERROR_CODES.LIBRARY_COURSE_NOT_FOUND,
					code: VOCAB_ERROR_CODES.LIBRARY_COURSE_NOT_FOUND,
				},
				404,
			);
		}

		const decks = await db
			.select()
			.from(vocabLibraryDeck)
			.where(eq(vocabLibraryDeck.courseId, courseId))
			.orderBy(asc(vocabLibraryDeck.sortOrder), asc(vocabLibraryDeck.id));

		const countByDeck = new Map<string, number>();
		if (decks.length > 0) {
			const wordCounts = await db
				.select({
					deckId: vocabLibraryWord.deckId,
					count: sql<number>`count(*)`,
				})
				.from(vocabLibraryWord)
				.innerJoin(
					vocabLibraryDeck,
					eq(vocabLibraryWord.deckId, vocabLibraryDeck.id),
				)
				.where(eq(vocabLibraryDeck.courseId, courseId))
				.groupBy(vocabLibraryWord.deckId);
			for (const row of wordCounts) {
				countByDeck.set(row.deckId, Number(row.count));
			}
		}

		return c.json({
			decks: decks.map((deck) => ({
				id: deck.id,
				courseId: deck.courseId,
				title: deck.title,
				description: deck.description ?? null,
				imageUrl: deck.imageUrl ?? null,
				wordCount: countByDeck.get(deck.id) ?? 0,
				sortOrder: deck.sortOrder,
			})),
		});
	});

	routes.get("/decks/:deckId/words", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const deckId = c.req.param("deckId");
		const db = deps.getDb();

		const [deck] = await db
			.select({
				id: vocabLibraryDeck.id,
				title: vocabLibraryDeck.title,
			})
			.from(vocabLibraryDeck)
			.where(eq(vocabLibraryDeck.id, deckId))
			.limit(1);

		if (!deck) {
			return c.json(
				{
					error: VOCAB_ERROR_CODES.LIBRARY_DECK_NOT_FOUND,
					code: VOCAB_ERROR_CODES.LIBRARY_DECK_NOT_FOUND,
				},
				404,
			);
		}

		const rawLimit = Number.parseInt(c.req.query("limit") ?? "", 10);
		const limit = Number.isFinite(rawLimit)
			? Math.min(Math.max(1, rawLimit), MAX_WORDS_PREVIEW_LIMIT)
			: DEFAULT_WORDS_PREVIEW_LIMIT;

		const rawOffset = Number.parseInt(c.req.query("offset") ?? "", 10);
		const offset = Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;

		const words = await db
			.select()
			.from(vocabLibraryWord)
			.where(eq(vocabLibraryWord.deckId, deckId))
			.orderBy(asc(vocabLibraryWord.sortOrder), asc(vocabLibraryWord.id))
			.limit(limit)
			.offset(offset);

		return c.json({
			deck: {
				id: deck.id,
				title: deck.title,
			},
			words: words.map((w) => ({
				id: w.id,
				word: w.word,
				ipa: w.ipa ?? null,
				pos: w.pos ?? null,
				translation: w.translation,
				sentenceVi: w.sentenceVi ?? null,
				sentenceEn: w.sentenceEn ?? null,
				pictureUrl: w.pictureUrl ?? null,
				audioUrl: w.audioUrl ?? null,
				paraphrasePairs: deserializeVocabParaphrasePairs(w.paraphrasePairs),
				sortOrder: w.sortOrder,
			})),
		});
	});

	routes.post("/clone", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);

		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}

		const baseParsed = cloneRawEnvelopeSchema.safeParse(raw);
		if (!baseParsed.success) {
			return c.json({ error: "invalid body" }, 400);
		}

		const { classId, deckIds } = baseParsed.data;
		const uniqueDeckIds = [...new Set(deckIds)];
		if (uniqueDeckIds.length !== deckIds.length) {
			return c.json(
				{
					error: VOCAB_ERROR_CODES.LIBRARY_CLONE_DUPLICATE_DECK,
					code: VOCAB_ERROR_CODES.LIBRARY_CLONE_DUPLICATE_DECK,
				},
				400,
			);
		}

		const db = deps.getDb();

		// IDOR guard first: when classId is provided, verify target class belongs to caller's org before querying library tables.
		if (classId !== null) {
			const [cls] = await db
				.select({ id: classTable.id })
				.from(classTable)
				.where(and(eq(classTable.id, classId), eq(classTable.orgId, ctx.orgId)))
				.limit(1);

			if (!cls) {
				return c.json({ error: "class not found" }, 404);
			}
		}
		if (
			uniqueDeckIds.length > MAX_CLONE_DECKS ||
			!vocabLibraryCloneSchema.safeParse(baseParsed.data).success
		) {
			return c.json(
				{
					error: VOCAB_ERROR_CODES.LIBRARY_CLONE_TOO_LARGE,
					code: VOCAB_ERROR_CODES.LIBRARY_CLONE_TOO_LARGE,
				},
				422,
			);
		}

		const libDeckChunks = await Promise.all(
			chunkItems(uniqueDeckIds, MAX_DEDUP_QUERY_CHUNK).map((chunk) =>
				db
					.select()
					.from(vocabLibraryDeck)
					.where(inArray(vocabLibraryDeck.id, chunk)),
			),
		);
		const libDecks = libDeckChunks
			.flat()
			.sort(
				(a, b) =>
					a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
			);

		if (libDecks.length !== uniqueDeckIds.length) {
			return c.json(
				{
					error: VOCAB_ERROR_CODES.LIBRARY_DECK_NOT_FOUND,
					code: VOCAB_ERROR_CODES.LIBRARY_DECK_NOT_FOUND,
				},
				404,
			);
		}

		const existingDeckChunks = await Promise.all(
			chunkItems(uniqueDeckIds, MAX_DEDUP_QUERY_CHUNK).map((chunk) =>
				db
					.select({ sourceLibraryDeckId: vocabDeck.sourceLibraryDeckId })
					.from(vocabDeck)
					.where(
						and(
							classId === null
								? isBankDeckSql(ctx.orgId)
								: eq(vocabDeck.classId, classId),
							eq(vocabDeck.orgId, ctx.orgId),
							inArray(vocabDeck.sourceLibraryDeckId, chunk),
						),
					),
			),
		);
		const duplicates = [
			...new Set(
				existingDeckChunks
					.flat()
					.map((d) => d.sourceLibraryDeckId)
					.filter((id): id is string => id !== null),
			),
		];
		const duplicateSet = new Set(duplicates);
		const skipDup = baseParsed.data.skipDuplicates ?? false;
		const groupByCourse = baseParsed.data.groupByCourse ?? false;
		const decksToClone = skipDup
			? libDecks.filter((d) => !duplicateSet.has(d.id))
			: libDecks;

		if (skipDup && decksToClone.length === 0) {
			return c.json(
				{
					id: "",
					updated: 0,
					skipped: duplicates.length,
					duplicates,
				},
				200,
			);
		}

		const deckIdsToClone = decksToClone.map((d) => d.id);
		const libWordChunks = await Promise.all(
			chunkItems(deckIdsToClone, MAX_DEDUP_QUERY_CHUNK).map((chunk) =>
				db
					.select()
					.from(vocabLibraryWord)
					.where(inArray(vocabLibraryWord.deckId, chunk)),
			),
		);
		const libWords = libWordChunks
			.flat()
			.sort(
				(a, b) =>
					a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
			);

		if (
			decksToClone.length > MAX_CLONE_DECKS ||
			decksToClone.length + libWords.length > MAX_CLONE_STATEMENTS
		) {
			return c.json(
				{
					error: VOCAB_ERROR_CODES.LIBRARY_CLONE_TOO_LARGE,
					code: VOCAB_ERROR_CODES.LIBRARY_CLONE_TOO_LARGE,
				},
				422,
			);
		}

		const courseNormNameMap = new Map<string, string>();
		const groupsToEnsure = new Map<string, string>();
		if (groupByCourse) {
			const uniqueCourseIds = [...new Set(decksToClone.map((d) => d.courseId))];
			const courseChunks = await Promise.all(
				chunkItems(uniqueCourseIds, MAX_DEDUP_QUERY_CHUNK).map((chunk) =>
					db
						.select({
							id: vocabLibraryCourse.id,
							name: vocabLibraryCourse.name,
						})
						.from(vocabLibraryCourse)
						.where(inArray(vocabLibraryCourse.id, chunk)),
				),
			);
			for (const course of courseChunks.flat()) {
				const trimmedName = [...course.name.trim()]
					.slice(0, 100)
					.join("")
					.trim();
				if (!trimmedName) continue;
				const normName = normalizeVocabGroupName(trimmedName);
				courseNormNameMap.set(course.id, normName);
				if (!groupsToEnsure.has(normName)) {
					groupsToEnsure.set(normName, trimmedName);
				}
			}
		}

		const baseNowMs = Date.now();
		const baseNow = new Date(baseNowMs);
		const deckIdMap = new Map<string, string>();
		const deckNowMap = new Map<string, Date>();
		for (const [idx, libDeck] of decksToClone.entries()) {
			deckIdMap.set(libDeck.id, crypto.randomUUID());
			deckNowMap.set(libDeck.id, new Date(baseNowMs + idx));
		}

		const firstLibDeck = decksToClone[0];
		const firstDeckId = firstLibDeck
			? (deckIdMap.get(firstLibDeck.id) ?? "")
			: "";

		const groupOps: BatchItem<"sqlite">[] = [];
		for (const [normName, displayName] of groupsToEnsure) {
			groupOps.push(
				db
					.insert(vocabGroup)
					.values({
						id: crypto.randomUUID(),
						orgId: ctx.orgId,
						name: displayName,
						normalizedName: normName,
						createdAt: baseNow,
						updatedAt: baseNow,
					})
					.onConflictDoNothing({
						target: [vocabGroup.orgId, vocabGroup.normalizedName],
					}),
			);
		}

		const deckOps: BatchItem<"sqlite">[] = decksToClone.map((libDeck) => {
			const clonedDeckId = deckIdMap.get(libDeck.id) ?? crypto.randomUUID();
			const deckNow = deckNowMap.get(libDeck.id) ?? baseNow;
			const normName = groupByCourse
				? courseNormNameMap.get(libDeck.courseId)
				: undefined;
			return db.insert(vocabDeck).values({
				id: clonedDeckId,
				orgId: ctx.orgId,
				classId,
				groupId: normName
					? sql<
							string | null
						>`(SELECT ${vocabGroup.id} FROM ${vocabGroup} WHERE ${vocabGroup.orgId} = ${ctx.orgId} AND ${vocabGroup.normalizedName} = ${normName} LIMIT 1)`
					: null,
				title: libDeck.title,
				lang: "en",
				sourceLibraryDeckId: libDeck.id,
				createdAt: deckNow,
				updatedAt: deckNow,
			});
		});

		const wordValues = libWords.map((libWord, wordIdx) => {
			const clonedDeckId = deckIdMap.get(libWord.deckId) ?? "";
			const deckNow = deckNowMap.get(libWord.deckId) ?? baseNow;
			const wordNow = new Date(deckNow.getTime() + wordIdx);
			return {
				id: crypto.randomUUID(),
				deckId: clonedDeckId,
				word: libWord.word,
				entryType: "word" as const,
				ipa: libWord.ipa ?? null,
				pos: libWord.pos ?? null,
				translation: libWord.translation,
				example: libWord.sentenceEn ?? null,
				audioKey: null,
				audioUrl: libWord.audioUrl ?? null,
				imageKey: null,
				imageUrl: libWord.pictureUrl ?? null,
				synonyms: null,
				paraphrasePairs: libWord.paraphrasePairs ?? null,
				sortOrder: libWord.sortOrder,
				createdAt: wordNow,
				updatedAt: wordNow,
			};
		});

		const batchOps: BatchItem<"sqlite">[] = [
			...groupOps,
			...deckOps,
			...chunkItems(wordValues, MAX_CLONE_WORD_INSERT_CHUNK).map((chunk) =>
				db.insert(vocabWord).values(chunk),
			),
		];

		await db.batch(batchOps as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);

		return c.json(
			{
				id: firstDeckId,
				updated: decksToClone.length,
				skipped: skipDup ? duplicates.length : 0,
				duplicates,
			},
			201,
		);
	});

	return routes;
}
