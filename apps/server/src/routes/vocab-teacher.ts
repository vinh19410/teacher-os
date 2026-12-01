import {
	type CreatedResponse,
	normalizeVocabGroupName,
	QUIZ_MEDIA_MAX_BYTES,
	VOCAB_ERROR_CODES,
	type VocabCsvImportResponse,
	type VocabProgressOverviewResponse,
	type VocabProgressOverviewStudent,
	type VocabStudentProgressDeck,
	type VocabStudentProgressResponse,
	type VocabTeacherSuggestionsResponse,
	vocabDeckCloneSchema,
	vocabDeckCreateSchema,
	vocabDeckCsvImportSchema,
	vocabDeckDeleteSchema,
	vocabDeckRenameSchema,
	vocabDeckWordsImportSchema,
	vocabGroupCreateSchema,
	vocabGroupDeleteSchema,
	vocabGroupRenameSchema,
	vocabRevokeSuggestionSchema,
	vocabSuggestDeckSchema,
	vocabWordRemoveSchema,
	vocabWordUpsertSchema,
} from "@teacher-os/api/contracts";
import {
	libraryAudioExtensionMatches,
	matchesLibraryAudioMagic,
	normalizeMediaType,
	QUIZ_MEDIA_MAGIC_PEEK_BYTES,
	sanitizeMediaFileName,
} from "@teacher-os/api/lib/quiz-media";
import { LIBRARY_AUDIO_MIME } from "@teacher-os/api/library-contracts";
import { addDaysISO, vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import {
	classTable,
	enrollment,
	student,
	vocabCard,
	vocabDeck,
	vocabGroup,
	vocabLibraryCourse,
	vocabLibraryDeck,
	vocabLibraryWord,
	vocabReviewLog,
	vocabSuggestion,
	vocabWord,
} from "@teacher-os/db/schema/index";
import {
	and,
	asc,
	eq,
	gte,
	inArray,
	isNull,
	ne,
	notLike,
	sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { Db, KernelCtx } from "../app";
import { mediaObjectResponse } from "../lib/media-response";
import { MediaSizeMismatchError, type MediaStore } from "../lib/media-store";
import { type PeekedStream, peekStream } from "../lib/peek-stream";
import {
	type AccessibleStudentDeck,
	LIBRARY_DECK_BASE_MS,
	loadStudentAccessibleDecks,
	loadWordsAndCardsForAccessibleDecks,
	MAX_DECK_QUERY_CHUNK,
} from "../lib/vocab-provision";

type Env = { Variables: { kernelCtx: KernelCtx } };
type VocabTeacherContext = Context<Env>;

/**
 * Giới hạn số dòng `vocab_word` mỗi câu INSERT khi bulk import CSV (8 * 11 = 88 < 100 biến bind của D1).
 */
const MAX_WORD_INSERT_CHUNK = 8;

/**
 * Giới hạn số dòng `vocab_word` mỗi câu INSERT khi clone bộ từ (7 * 13 = 91 < 100 biến bind của D1).
 */
const MAX_CLONE_WORD_INSERT_CHUNK = 7;
const MAX_CLONE_DECKS = 50;
const MAX_CLONE_STATEMENTS = 500;
/**
 * Giới hạn số `studentId` mỗi query `IN (...)` cho `/progress/overview` (<= 45 bind vars < 100 giới hạn D1).
 */
const MAX_PROGRESS_STUDENT_CHUNK = 40;

function computeStreakFromDays(
	daySet: ReadonlySet<string> | undefined,
	todayISO: string,
): number {
	if (!daySet || daySet.size === 0) return 0;
	const yesterdayISO = addDaysISO(todayISO, -1);
	const anchor = daySet.has(todayISO)
		? todayISO
		: daySet.has(yesterdayISO)
			? yesterdayISO
			: null;
	if (anchor === null) return 0;
	let streak = 0;
	while (daySet.has(addDaysISO(anchor, -streak))) {
		streak += 1;
	}
	return streak;
}

interface CardDeckAgg {
	stateReview: number;
	byLevel: [number, number, number, number, number];
	dueToday: number;
}

const cloneRawEnvelopeSchema = z
	.object({
		classId: z.string().min(1).nullable().optional().default(null),
		deckIds: z.array(z.string().min(1)).min(1),
	})
	.strict();

function normalizeOptionalText(
	value: string | null | undefined,
): string | null {
	return value && value.length > 0 ? value : null;
}

/** Nhận diện lỗi trùng tên nhóm (UNIQUE trên `(org_id, normalized_name)`) khi đua request đồng thời trên cả D1 lẫn libsql. */
function isGroupNameUniqueError(err: unknown): boolean {
	let current: unknown = err;
	for (let depth = 0; depth < 5 && current != null; depth += 1) {
		const msg = current instanceof Error ? current.message : String(current);
		if (
			/UNIQUE/i.test(msg) &&
			(/normalized_name|vocab_group_org_normalized_name_uq/i.test(msg) ||
				!/vocab_group\.id\b/i.test(msg))
		) {
			return true;
		}
		current =
			current instanceof Error && "cause" in current ? current.cause : null;
	}
	return false;
}

function chunkItems<T>(items: readonly T[], chunkSize: number): T[][] {
	if (items.length === 0) return [];
	const chunks: T[][] = [];
	for (let i = 0; i < items.length; i += chunkSize) {
		chunks.push(items.slice(i, i + chunkSize));
	}
	return chunks;
}

/**
 * Teacher vocabulary CRUD & audio upload sub-router (#359).
 * Mounted inside `kernelRoutes` so Origin + JSON POST CSRF guards and
 * teacher role checks cover all routes.
 */
export function vocabTeacherRoutes(deps: {
	getDb(): Db;
	getMediaStore?(): MediaStore | undefined;
}) {
	const routes = new Hono<Env>();

	async function readBody<S extends z.ZodType>(
		c: VocabTeacherContext,
		schema: S,
	): Promise<
		{ ok: true; data: z.infer<S> } | { ok: false; response: Response }
	> {
		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return { ok: false, response: c.json({ error: "invalid json" }, 400) };
		}
		const parsed = schema.safeParse(raw);
		if (!parsed.success) {
			return { ok: false, response: c.json({ error: "invalid body" }, 400) };
		}
		return { ok: true, data: parsed.data };
	}

	async function requireOrgGroup(
		c: VocabTeacherContext,
		db: Db,
		orgId: string,
		groupId: string,
	): Promise<{ ok: true; id: string } | { ok: false; response: Response }> {
		const [group] = await db
			.select({ id: vocabGroup.id })
			.from(vocabGroup)
			.where(and(eq(vocabGroup.id, groupId), eq(vocabGroup.orgId, orgId)))
			.limit(1);
		if (!group) {
			return {
				ok: false,
				response: c.json(
					{ error: "group not found", code: VOCAB_ERROR_CODES.GROUP_NOT_FOUND },
					404,
				),
			};
		}
		return { ok: true, id: group.id };
	}

	routes.post("/groups", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const body = await readBody(c, vocabGroupCreateSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();

		const normalizedName = normalizeVocabGroupName(body.data.name);
		const [existing] = await db
			.select({ id: vocabGroup.id })
			.from(vocabGroup)
			.where(
				and(
					eq(vocabGroup.orgId, ctx.orgId),
					eq(vocabGroup.normalizedName, normalizedName),
				),
			)
			.limit(1);
		if (existing) {
			return c.json(
				{
					error: "group name already exists",
					code: VOCAB_ERROR_CODES.GROUP_NAME_EXISTS,
				},
				409,
			);
		}

		const id = body.data.id ?? crypto.randomUUID();
		const now = new Date();
		let created: { id: string } | undefined;
		try {
			const [row] = await db
				.insert(vocabGroup)
				.values({
					id,
					orgId: ctx.orgId,
					name: body.data.name,
					normalizedName,
					createdAt: now,
					updatedAt: now,
				})
				.returning({ id: vocabGroup.id });
			created = row;
		} catch (err) {
			if (isGroupNameUniqueError(err)) {
				return c.json(
					{
						error: "group name already exists",
						code: VOCAB_ERROR_CODES.GROUP_NAME_EXISTS,
					},
					409,
				);
			}
			throw err;
		}

		if (!created) return c.json({ error: "group write conflict" }, 500);
		return c.json<CreatedResponse>(created, 201);
	});

	routes.post("/groups/rename", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const body = await readBody(c, vocabGroupRenameSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();

		const found = await requireOrgGroup(c, db, ctx.orgId, body.data.groupId);
		if (!found.ok) return found.response;

		const normalizedName = normalizeVocabGroupName(body.data.name);
		const [conflict] = await db
			.select({ id: vocabGroup.id })
			.from(vocabGroup)
			.where(
				and(
					eq(vocabGroup.orgId, ctx.orgId),
					eq(vocabGroup.normalizedName, normalizedName),
					ne(vocabGroup.id, found.id),
				),
			)
			.limit(1);
		if (conflict) {
			return c.json(
				{
					error: "group name already exists",
					code: VOCAB_ERROR_CODES.GROUP_NAME_EXISTS,
				},
				409,
			);
		}

		let updated: Array<{ id: string }>;
		try {
			updated = await db
				.update(vocabGroup)
				.set({
					name: body.data.name,
					normalizedName,
					updatedAt: new Date(),
				})
				.where(
					and(eq(vocabGroup.id, found.id), eq(vocabGroup.orgId, ctx.orgId)),
				)
				.returning({ id: vocabGroup.id });
		} catch (err) {
			if (isGroupNameUniqueError(err)) {
				return c.json(
					{
						error: "group name already exists",
						code: VOCAB_ERROR_CODES.GROUP_NAME_EXISTS,
					},
					409,
				);
			}
			throw err;
		}

		if (!updated[0]) {
			return c.json(
				{
					error: "group not found",
					code: VOCAB_ERROR_CODES.GROUP_NOT_FOUND,
				},
				404,
			);
		}

		return c.json({ id: found.id } satisfies CreatedResponse);
	});

	/**
	 * Gỡ `vocab_deck.group_id = null` và xoá `vocab_group` tường minh trong 1 `db.batch`
	 * (không dựa vào FK `ON DELETE SET NULL` vì PRAGMA foreign_keys theo connection trên D1/SQLite),
	 * đồng thời giữ nguyên toàn bộ bộ từ, từ vựng và tiến độ học viên.
	 */
	routes.post("/groups/delete", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const body = await readBody(c, vocabGroupDeleteSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();

		const found = await requireOrgGroup(c, db, ctx.orgId, body.data.groupId);
		if (!found.ok) return found.response;

		const now = new Date();
		await db.batch([
			db
				.update(vocabDeck)
				.set({ groupId: null, updatedAt: now })
				.where(
					and(eq(vocabDeck.orgId, ctx.orgId), eq(vocabDeck.groupId, found.id)),
				),
			db
				.delete(vocabGroup)
				.where(
					and(eq(vocabGroup.id, found.id), eq(vocabGroup.orgId, ctx.orgId)),
				),
		]);

		return c.json({ id: found.id } satisfies CreatedResponse);
	});

	routes.get("/decks/:deckId/words", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const deckId = c.req.param("deckId");
		const db = deps.getDb();

		const [deck] = await db
			.select({ id: vocabDeck.id })
			.from(vocabDeck)
			.where(and(eq(vocabDeck.id, deckId), eq(vocabDeck.orgId, ctx.orgId)))
			.limit(1);

		if (!deck) {
			return c.json(
				{ error: "deck not found", code: VOCAB_ERROR_CODES.DECK_NOT_FOUND },
				404,
			);
		}

		const words = await db
			.select({
				id: vocabWord.id,
				deckId: vocabWord.deckId,
				word: vocabWord.word,
				entryType: vocabWord.entryType,
				ipa: vocabWord.ipa,
				pos: vocabWord.pos,
				translation: vocabWord.translation,
				example: vocabWord.example,
				audioKey: vocabWord.audioKey,
				audioUrl: vocabWord.audioUrl,
				sortOrder: vocabWord.sortOrder,
			})
			.from(vocabWord)
			.where(eq(vocabWord.deckId, deckId))
			.orderBy(
				asc(vocabWord.sortOrder),
				asc(vocabWord.createdAt),
				asc(vocabWord.id),
			);

		return c.json({
			words: words.map((w) => ({
				id: w.id,
				deckId: w.deckId,
				word: w.word,
				entryType:
					w.entryType === "chunk" ? ("chunk" as const) : ("word" as const),
				ipa: w.ipa ?? null,
				pos: w.pos ?? null,
				translation: w.translation,
				example: w.example ?? null,
				audioKey: w.audioKey ?? null,
				audioUrl: w.audioUrl ?? null,
				sortOrder: w.sortOrder,
			})),
		});
	});

	routes.post("/decks", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const body = await readBody(c, vocabDeckCreateSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();

		if (body.data.classId !== null) {
			const [cls] = await db
				.select({ id: classTable.id })
				.from(classTable)
				.where(
					and(
						eq(classTable.id, body.data.classId),
						eq(classTable.orgId, ctx.orgId),
					),
				)
				.limit(1);
			if (!cls) {
				return c.json({ error: "class not found" }, 404);
			}
		}
		if (typeof body.data.groupId === "string") {
			const groupCheck = await requireOrgGroup(
				c,
				db,
				ctx.orgId,
				body.data.groupId,
			);
			if (!groupCheck.ok) return groupCheck.response;
		}
		const id = body.data.id ?? crypto.randomUUID();
		const now = new Date();
		const [created] = await db
			.insert(vocabDeck)
			.values({
				id,
				orgId: ctx.orgId,
				classId: body.data.classId,
				groupId: body.data.groupId ?? null,
				title: body.data.title,
				lessonNumber: body.data.lessonNumber ?? null,
				topic: normalizeOptionalText(body.data.topic),
				lang: body.data.lang,
				createdAt: now,
				updatedAt: now,
			})
			.returning({ id: vocabDeck.id });

		if (!created) return c.json({ error: "deck write conflict" }, 500);
		return c.json<CreatedResponse>(created, 201);
	});

	routes.post("/decks/rename", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const body = await readBody(c, vocabDeckRenameSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();

		const updates: Partial<typeof vocabDeck.$inferInsert> = {
			title: body.data.title,
			updatedAt: new Date(),
		};
		if (body.data.lessonNumber !== undefined) {
			updates.lessonNumber = body.data.lessonNumber;
		}
		if (body.data.topic !== undefined) {
			updates.topic = normalizeOptionalText(body.data.topic);
		}
		if (body.data.lang !== undefined) {
			updates.lang = body.data.lang;
		}
		if (body.data.groupId !== undefined) {
			if (body.data.groupId !== null) {
				const groupCheck = await requireOrgGroup(
					c,
					db,
					ctx.orgId,
					body.data.groupId,
				);
				if (!groupCheck.ok) return groupCheck.response;
			}
			updates.groupId = body.data.groupId;
		}

		const updated = await db
			.update(vocabDeck)
			.set(updates)
			.where(
				and(eq(vocabDeck.id, body.data.deckId), eq(vocabDeck.orgId, ctx.orgId)),
			)
			.returning({ id: vocabDeck.id });

		if (!updated[0]) {
			return c.json(
				{ error: "deck not found", code: VOCAB_ERROR_CODES.DECK_NOT_FOUND },
				404,
			);
		}
		return c.json({ id: body.data.deckId } satisfies CreatedResponse);
	});

	routes.post("/decks/clone", async (c) => {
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
					error: VOCAB_ERROR_CODES.DECK_CLONE_DUPLICATE_DECK,
					code: VOCAB_ERROR_CODES.DECK_CLONE_DUPLICATE_DECK,
				},
				400,
			);
		}

		const db = deps.getDb();

		// IDOR guard first: when classId is provided, verify target class belongs to caller's org before reading decks.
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
			!vocabDeckCloneSchema.safeParse(baseParsed.data).success
		) {
			return c.json(
				{
					error: VOCAB_ERROR_CODES.DECK_CLONE_TOO_LARGE,
					code: VOCAB_ERROR_CODES.DECK_CLONE_TOO_LARGE,
				},
				422,
			);
		}

		const sourceDecks = await db
			.select()
			.from(vocabDeck)
			.where(
				and(
					eq(vocabDeck.orgId, ctx.orgId),
					inArray(vocabDeck.id, uniqueDeckIds),
				),
			)
			.orderBy(asc(vocabDeck.createdAt), asc(vocabDeck.id));

		if (sourceDecks.length !== uniqueDeckIds.length) {
			return c.json(
				{ error: "deck not found", code: VOCAB_ERROR_CODES.DECK_NOT_FOUND },
				404,
			);
		}

		const sourceWords = await db
			.select()
			.from(vocabWord)
			.where(inArray(vocabWord.deckId, uniqueDeckIds))
			.orderBy(
				asc(vocabWord.sortOrder),
				asc(vocabWord.createdAt),
				asc(vocabWord.id),
			);

		if (
			sourceDecks.length > MAX_CLONE_DECKS ||
			sourceDecks.length + sourceWords.length > MAX_CLONE_STATEMENTS
		) {
			return c.json(
				{
					error: VOCAB_ERROR_CODES.DECK_CLONE_TOO_LARGE,
					code: VOCAB_ERROR_CODES.DECK_CLONE_TOO_LARGE,
				},
				422,
			);
		}

		const existingClones = await db
			.select({ sourceDeckId: vocabDeck.sourceDeckId })
			.from(vocabDeck)
			.where(
				and(
					classId === null
						? isNull(vocabDeck.classId)
						: eq(vocabDeck.classId, classId),
					eq(vocabDeck.orgId, ctx.orgId),
					inArray(vocabDeck.sourceDeckId, uniqueDeckIds),
				),
			);
		const duplicates = [
			...new Set(
				existingClones
					.map((d) => d.sourceDeckId)
					.filter((id): id is string => id !== null),
			),
		];

		const baseNowMs = Date.now();
		const deckIdMap = new Map<string, string>();
		const deckNowMap = new Map<string, Date>();
		for (const [idx, srcDeck] of sourceDecks.entries()) {
			deckIdMap.set(srcDeck.id, crypto.randomUUID());
			deckNowMap.set(srcDeck.id, new Date(baseNowMs + idx));
		}

		const firstSourceDeck = sourceDecks[0];
		const firstDeckId = firstSourceDeck
			? (deckIdMap.get(firstSourceDeck.id) ?? "")
			: "";

		const batchOps: BatchItem<"sqlite">[] = sourceDecks.map((srcDeck) => {
			const clonedDeckId = deckIdMap.get(srcDeck.id) ?? crypto.randomUUID();
			const deckNow = deckNowMap.get(srcDeck.id) ?? new Date(baseNowMs);
			return db.insert(vocabDeck).values({
				id: clonedDeckId,
				orgId: ctx.orgId,
				classId,
				groupId: srcDeck.groupId
					? sql<
							string | null
						>`(SELECT ${vocabGroup.id} FROM ${vocabGroup} WHERE ${vocabGroup.id} = ${srcDeck.groupId} AND ${vocabGroup.orgId} = ${ctx.orgId} LIMIT 1)`
					: null,
				title: srcDeck.title,
				lessonNumber: srcDeck.lessonNumber ?? null,
				topic: srcDeck.topic ?? null,
				lang: srcDeck.lang,
				sourceLibraryDeckId: srcDeck.sourceLibraryDeckId ?? null,
				sourceDeckId: srcDeck.id,
				createdAt: deckNow,
				updatedAt: deckNow,
			});
		});

		const wordValues = sourceWords.map((srcWord, wordIdx) => {
			const clonedDeckId = deckIdMap.get(srcWord.deckId) ?? "";
			const deckNow = deckNowMap.get(srcWord.deckId) ?? new Date(baseNowMs);
			const wordNow = new Date(deckNow.getTime() + wordIdx);
			return {
				id: crypto.randomUUID(),
				deckId: clonedDeckId,
				word: srcWord.word,
				entryType:
					srcWord.entryType === "chunk"
						? ("chunk" as const)
						: ("word" as const),
				ipa: srcWord.ipa ?? null,
				pos: srcWord.pos ?? null,
				translation: srcWord.translation,
				example: srcWord.example ?? null,
				audioKey: srcWord.audioKey ?? null,
				audioUrl: srcWord.audioUrl ?? null,
				sortOrder: srcWord.sortOrder,
				createdAt: wordNow,
				updatedAt: wordNow,
			};
		});

		for (const chunk of chunkItems(wordValues, MAX_CLONE_WORD_INSERT_CHUNK)) {
			batchOps.push(db.insert(vocabWord).values(chunk));
		}

		const [firstBatchOp, ...restBatchOps] = batchOps;
		if (firstBatchOp) {
			await db.batch([firstBatchOp, ...restBatchOps]);
		}

		return c.json(
			{
				id: firstDeckId,
				updated: sourceDecks.length,
				duplicates,
			},
			201,
		);
	});

	const csvImportBodyLimit = bodyLimit({
		maxSize: 1024 * 1024,
		onError: (bc) => bc.json({ error: "payload too large" }, 413),
	});

	routes.post("/decks/import-csv", csvImportBodyLimit, async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const body = await readBody(c, vocabDeckCsvImportSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();

		if (body.data.classId !== null) {
			const [cls] = await db
				.select({ id: classTable.id })
				.from(classTable)
				.where(
					and(
						eq(classTable.id, body.data.classId),
						eq(classTable.orgId, ctx.orgId),
					),
				)
				.limit(1);
			if (!cls) {
				return c.json({ error: "class not found" }, 404);
			}
		}

		if (typeof body.data.groupId === "string") {
			const groupCheck = await requireOrgGroup(
				c,
				db,
				ctx.orgId,
				body.data.groupId,
			);
			if (!groupCheck.ok) return groupCheck.response;
		}

		const baseNowMs = Date.now();
		const deckIds: string[] = [];
		const batchOps: BatchItem<"sqlite">[] = [];
		let importedWords = 0;

		for (const [deckIdx, deckItem] of body.data.decks.entries()) {
			const deckId = crypto.randomUUID();
			const deckNow = new Date(baseNowMs + deckIdx);
			deckIds.push(deckId);

			batchOps.push(
				db.insert(vocabDeck).values({
					id: deckId,
					orgId: ctx.orgId,
					classId: body.data.classId,
					groupId: body.data.groupId ?? null,
					title: deckItem.title,
					lessonNumber: deckItem.lessonNumber ?? null,
					topic: normalizeOptionalText(deckItem.topic),
					lang: deckItem.lang,
					createdAt: deckNow,
					updatedAt: deckNow,
				}),
			);

			const wordValues = deckItem.words.map((item, wordIdx) => ({
				id: crypto.randomUUID(),
				deckId,
				word: item.word,
				entryType: item.entryType,
				ipa: normalizeOptionalText(item.ipa),
				pos: normalizeOptionalText(item.pos),
				translation: item.translation,
				example: normalizeOptionalText(item.example),
				sortOrder: wordIdx,
				createdAt: deckNow,
				updatedAt: deckNow,
			}));

			for (const chunk of chunkItems(wordValues, MAX_WORD_INSERT_CHUNK)) {
				batchOps.push(db.insert(vocabWord).values(chunk));
			}
			importedWords += wordValues.length;
		}

		const [firstBatchOp, ...restBatchOps] = batchOps;
		if (firstBatchOp) {
			await db.batch([firstBatchOp, ...restBatchOps]);
		}

		const firstDeckId = deckIds[0] ?? "";
		return c.json<VocabCsvImportResponse>(
			{
				id: firstDeckId,
				deckIds,
				importedDecks: deckIds.length,
				importedWords,
			},
			201,
		);
	});

	routes.post("/decks/:deckId/words/import", csvImportBodyLimit, async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const deckId = c.req.param("deckId");
		const body = await readBody(c, vocabDeckWordsImportSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();

		const [deck] = await db
			.select({ id: vocabDeck.id })
			.from(vocabDeck)
			.where(and(eq(vocabDeck.id, deckId), eq(vocabDeck.orgId, ctx.orgId)))
			.limit(1);

		if (!deck) {
			return c.json(
				{ error: "deck not found", code: VOCAB_ERROR_CODES.DECK_NOT_FOUND },
				404,
			);
		}

		const [maxSortRow] = await db
			.select({
				maxSort: sql<number>`coalesce(max(${vocabWord.sortOrder}), -1)`,
			})
			.from(vocabWord)
			.where(eq(vocabWord.deckId, deck.id));
		const parsedMaxSort = Number(maxSortRow?.maxSort ?? -1);
		const startSortOrder = Number.isFinite(parsedMaxSort)
			? parsedMaxSort + 1
			: 0;

		const now = new Date();
		const wordValues = body.data.words.map((item, idx) => ({
			id: crypto.randomUUID(),
			deckId: deck.id,
			word: item.word,
			entryType: item.entryType,
			ipa: normalizeOptionalText(item.ipa),
			pos: normalizeOptionalText(item.pos),
			translation: item.translation,
			example: normalizeOptionalText(item.example),
			sortOrder: startSortOrder + idx,
			createdAt: now,
			updatedAt: now,
		}));

		const batchOps: BatchItem<"sqlite">[] = chunkItems(
			wordValues,
			MAX_WORD_INSERT_CHUNK,
		).map((chunk) => db.insert(vocabWord).values(chunk));
		const [firstBatchOp, ...restBatchOps] = batchOps;
		if (firstBatchOp) {
			await db.batch([firstBatchOp, ...restBatchOps]);
		}

		return c.json<VocabCsvImportResponse>(
			{
				id: deck.id,
				deckIds: [deck.id],
				importedDecks: 0,
				importedWords: wordValues.length,
			},
			201,
		);
	});

	/**
	 * Deletes `vocab_card + vocab_word + vocab_deck` explicitly in ONE `db.batch`
	 * (red-team F7: never rely on SQLite FK cascade across connections), while
	 * preserving `vocab_review_log` rows for student streak/retention history.
	 */
	routes.post("/decks/delete", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const body = await readBody(c, vocabDeckDeleteSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();

		const [deck] = await db
			.select({ id: vocabDeck.id })
			.from(vocabDeck)
			.where(
				and(eq(vocabDeck.id, body.data.deckId), eq(vocabDeck.orgId, ctx.orgId)),
			)
			.limit(1);
		if (!deck) {
			return c.json(
				{ error: "deck not found", code: VOCAB_ERROR_CODES.DECK_NOT_FOUND },
				404,
			);
		}

		const words = await db
			.select({ id: vocabWord.id })
			.from(vocabWord)
			.where(eq(vocabWord.deckId, deck.id));
		const wordIds = words.map((w) => w.id);

		const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] =
			wordIds.length > 0
				? [
						db
							.delete(vocabCard)
							.where(
								and(
									sql`${vocabCard.wordId} NOT LIKE 'libword-%'`,
									sql`${vocabCard.wordId} IN (SELECT ${vocabWord.id} FROM ${vocabWord} WHERE ${vocabWord.deckId} = ${deck.id})`,
								),
							),
						db
							.delete(vocabSuggestion)
							.where(eq(vocabSuggestion.deckId, deck.id)),
						db.delete(vocabWord).where(eq(vocabWord.deckId, deck.id)),
						db
							.delete(vocabDeck)
							.where(
								and(eq(vocabDeck.id, deck.id), eq(vocabDeck.orgId, ctx.orgId)),
							),
					]
				: [
						db
							.delete(vocabSuggestion)
							.where(eq(vocabSuggestion.deckId, deck.id)),
						db.delete(vocabWord).where(eq(vocabWord.deckId, deck.id)),
						db
							.delete(vocabDeck)
							.where(
								and(eq(vocabDeck.id, deck.id), eq(vocabDeck.orgId, ctx.orgId)),
							),
					];

		await db.batch(statements);
		return c.json({ id: deck.id } satisfies CreatedResponse);
	});

	routes.get("/decks/:deckId/suggestions", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const deckId = c.req.param("deckId");
		const db = deps.getDb();

		const [deck] = await db
			.select({ id: vocabDeck.id })
			.from(vocabDeck)
			.where(and(eq(vocabDeck.id, deckId), eq(vocabDeck.orgId, ctx.orgId)))
			.limit(1);
		if (!deck) {
			return c.json(
				{ error: "deck not found", code: VOCAB_ERROR_CODES.DECK_NOT_FOUND },
				404,
			);
		}

		const rows = await db
			.select({
				id: vocabSuggestion.id,
				deckId: vocabSuggestion.deckId,
				studentId: vocabSuggestion.studentId,
				note: vocabSuggestion.note,
				status: vocabSuggestion.status,
				createdAt: vocabSuggestion.createdAt,
				respondedAt: vocabSuggestion.respondedAt,
			})
			.from(vocabSuggestion)
			.where(
				and(
					eq(vocabSuggestion.deckId, deckId),
					eq(vocabSuggestion.orgId, ctx.orgId),
				),
			)
			.orderBy(asc(vocabSuggestion.createdAt), asc(vocabSuggestion.id));

		const response: VocabTeacherSuggestionsResponse = {
			suggestions: rows.map((row) => ({
				id: row.id,
				deckId: row.deckId,
				studentId: row.studentId,
				note: row.note ?? null,
				status:
					row.status === "accepted" || row.status === "dismissed"
						? row.status
						: "pending",
				createdAt:
					row.createdAt instanceof Date
						? row.createdAt.toISOString()
						: new Date(row.createdAt).toISOString(),
				respondedAt:
					row.respondedAt instanceof Date
						? row.respondedAt.toISOString()
						: row.respondedAt
							? new Date(row.respondedAt).toISOString()
							: null,
			})),
		};
		return c.json(response);
	});

	routes.post("/suggestions", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const body = await readBody(c, vocabSuggestDeckSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();

		const [[deck], [st]] = await Promise.all([
			db
				.select({ id: vocabDeck.id })
				.from(vocabDeck)
				.where(
					and(
						eq(vocabDeck.id, body.data.deckId),
						eq(vocabDeck.orgId, ctx.orgId),
					),
				)
				.limit(1),
			db
				.select({ id: student.id })
				.from(student)
				.where(
					and(
						eq(student.id, body.data.studentId),
						eq(student.orgId, ctx.orgId),
					),
				)
				.limit(1),
		]);

		if (!deck) {
			return c.json(
				{ error: "deck not found", code: VOCAB_ERROR_CODES.DECK_NOT_FOUND },
				404,
			);
		}
		if (!st) {
			return c.json({ error: "student not found" }, 404);
		}

		const note =
			body.data.note && body.data.note.length > 0 ? body.data.note : null;

		const [existing] = await db
			.select({
				id: vocabSuggestion.id,
				status: vocabSuggestion.status,
			})
			.from(vocabSuggestion)
			.where(
				and(
					eq(vocabSuggestion.studentId, st.id),
					eq(vocabSuggestion.deckId, deck.id),
					eq(vocabSuggestion.orgId, ctx.orgId),
				),
			)
			.limit(1);

		if (existing) {
			if (existing.status === "pending" || existing.status === "accepted") {
				return c.json({ id: existing.id } satisfies CreatedResponse, 200);
			}
			// existing.status === "dismissed" -> flip back to pending (re-suggest upsert)
			const now = new Date();
			await db
				.update(vocabSuggestion)
				.set({
					status: "pending",
					note,
					teacherId: ctx.userId,
					createdAt: now,
					respondedAt: null,
				})
				.where(eq(vocabSuggestion.id, existing.id));
			return c.json({ id: existing.id } satisfies CreatedResponse, 200);
		}

		const id = body.data.id ?? crypto.randomUUID();
		const now = new Date();
		const inserted = await db
			.insert(vocabSuggestion)
			.values({
				id,
				orgId: ctx.orgId,
				teacherId: ctx.userId,
				studentId: st.id,
				deckId: deck.id,
				note,
				status: "pending",
				createdAt: now,
				respondedAt: null,
			})
			.onConflictDoNothing({
				target: [vocabSuggestion.studentId, vocabSuggestion.deckId],
			})
			.returning({ id: vocabSuggestion.id });

		if (inserted[0]) {
			return c.json({ id: inserted[0].id } satisfies CreatedResponse, 201);
		}

		// Concurrent race on UNIQUE(student_id, deck_id)
		const [raced] = await db
			.select({ id: vocabSuggestion.id })
			.from(vocabSuggestion)
			.where(
				and(
					eq(vocabSuggestion.studentId, st.id),
					eq(vocabSuggestion.deckId, deck.id),
					eq(vocabSuggestion.orgId, ctx.orgId),
				),
			)
			.limit(1);
		if (!raced) return c.json({ error: "suggestion write conflict" }, 500);
		return c.json({ id: raced.id } satisfies CreatedResponse, 200);
	});

	routes.post("/suggestions/revoke", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const body = await readBody(c, vocabRevokeSuggestionSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();

		const [existing] = await db
			.select({ id: vocabSuggestion.id })
			.from(vocabSuggestion)
			.where(
				and(
					eq(vocabSuggestion.id, body.data.suggestionId),
					eq(vocabSuggestion.orgId, ctx.orgId),
				),
			)
			.limit(1);

		if (!existing) {
			return c.json(
				{
					error: "suggestion not found",
					code: VOCAB_ERROR_CODES.SUGGESTION_NOT_FOUND,
				},
				404,
			);
		}

		// Soft flip to dismissed, preserving respondedAt (RT-F6)
		await db
			.update(vocabSuggestion)
			.set({ status: "dismissed" })
			.where(
				and(
					eq(vocabSuggestion.id, existing.id),
					eq(vocabSuggestion.orgId, ctx.orgId),
				),
			);

		return c.json({ id: existing.id } satisfies CreatedResponse);
	});

	routes.get("/progress", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const studentId = c.req.query("studentId")?.trim() ?? "";
		if (!studentId) {
			return c.json({ error: "studentId is required" }, 400);
		}
		const db = deps.getDb();

		const [st] = await db
			.select({ id: student.id })
			.from(student)
			.where(and(eq(student.id, studentId), eq(student.orgId, ctx.orgId)))
			.limit(1);
		if (!st) {
			return c.json({ error: "student not found" }, 404);
		}

		const now = Date.now();
		const todayISO = vietnamTodayISO(new Date(now));
		const endOfTodayVN = Date.parse(`${todayISO}T23:59:59.999+07:00`);

		const accessibleDecks = await loadStudentAccessibleDecks(
			db,
			st.id,
			ctx.orgId,
		);
		const startOfWindowVN = Date.parse(
			`${addDaysISO(todayISO, -6)}T00:00:00+07:00`,
		);

		const [{ words, cards }, recentLogs, lastActivityRows] = await Promise.all([
			loadWordsAndCardsForAccessibleDecks(db, st.id, accessibleDecks),
			db
				.select({
					grade: vocabReviewLog.grade,
					reviewedAt: vocabReviewLog.reviewedAt,
				})
				.from(vocabReviewLog)
				.where(
					and(
						eq(vocabReviewLog.studentId, st.id),
						gte(vocabReviewLog.reviewedAt, new Date(startOfWindowVN)),
					),
				),
			accessibleDecks.length > 0
				? db
						.select({
							deckId: vocabReviewLog.deckId,
							maxReviewedAt: sql<number>`max(${vocabReviewLog.reviewedAt})`,
						})
						.from(vocabReviewLog)
						.where(eq(vocabReviewLog.studentId, st.id))
						.groupBy(vocabReviewLog.deckId)
				: Promise.resolve([]),
		]);
		const wordsByDeck = new Map<string, string[]>();
		for (const w of words) {
			const list = wordsByDeck.get(w.deckId) ?? [];
			list.push(w.id);
			wordsByDeck.set(w.deckId, list);
		}
		const cardByWordId = new Map(cards.map((card) => [card.wordId, card]));

		const lastActivityByDeck = new Map<string, number>();
		for (const row of lastActivityRows) {
			const ms = Number(row.maxReviewedAt);
			if (Number.isFinite(ms) && ms > 0) {
				lastActivityByDeck.set(row.deckId, ms);
			}
		}
		const last7DaysISO = [
			addDaysISO(todayISO, -6),
			addDaysISO(todayISO, -5),
			addDaysISO(todayISO, -4),
			addDaysISO(todayISO, -3),
			addDaysISO(todayISO, -2),
			addDaysISO(todayISO, -1),
			todayISO,
		];
		const activityMap = new Map<
			string,
			{ sessions: number; correct: number }
		>();
		for (const dISO of last7DaysISO) {
			activityMap.set(dISO, { sessions: 0, correct: 0 });
		}

		for (const log of recentLogs) {
			const dt =
				log.reviewedAt instanceof Date
					? log.reviewedAt
					: new Date(log.reviewedAt);
			const dayISO = vietnamTodayISO(dt);
			const bucket = activityMap.get(dayISO);
			if (bucket) {
				bucket.sessions += 1;
				if (log.grade === "good") {
					bucket.correct += 1;
				}
			}
		}

		const decks = accessibleDecks.map((d) => {
			const wordIds = wordsByDeck.get(d.deckId) ?? [];
			const byLevel: [number, number, number, number, number] = [0, 0, 0, 0, 0];
			let dueToday = 0;
			let stateNew = 0;
			let stateReview = 0;

			for (const wId of wordIds) {
				const card = cardByWordId.get(wId);
				if (!card || card.state === "new") {
					stateNew += 1;
				} else {
					stateReview += 1;
					if (card.level >= 1 && card.level <= 5) {
						byLevel[card.level - 1] = (byLevel[card.level - 1] ?? 0) + 1;
					}
					if (card.dueAt <= endOfTodayVN) {
						dueToday += 1;
					}
				}
			}

			const lastMs = lastActivityByDeck.get(d.deckId);
			return {
				deckId: d.deckId,
				title: d.title,
				classId: d.classId,
				className: d.className,
				source: d.source,
				total: wordIds.length,
				byLevel,
				dueToday,
				stateNew,
				stateReview,
				lastActivityAt: lastMs ? new Date(lastMs).toISOString() : null,
			};
		});

		const response: VocabStudentProgressResponse = {
			studentId: st.id,
			decks,
			activity7Days: last7DaysISO.map((dateISO) => {
				const bucket = activityMap.get(dateISO) ?? { sessions: 0, correct: 0 };
				return {
					dateISO,
					sessions: bucket.sessions,
					correct: bucket.correct,
				};
			}),
		};
		return c.json(response);
	});

	routes.get("/progress/overview", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);

		const classIdParam = c.req.query("classId")?.trim() ?? "";
		const scopeParam = c.req.query("scope")?.trim() ?? "";
		const studentIdParam = c.req.query("studentId")?.trim() ?? "";

		const modeCount =
			Number(Boolean(classIdParam)) +
			Number(Boolean(scopeParam)) +
			Number(Boolean(studentIdParam));
		if (modeCount !== 1 || (scopeParam !== "" && scopeParam !== "unassigned")) {
			return c.json({ error: "invalid query" }, 400);
		}

		const db = deps.getDb();
		const now = Date.now();
		const todayISO = vietnamTodayISO(new Date(now));
		const endOfTodayVN = Date.parse(`${todayISO}T23:59:59.999+07:00`);
		if (!Number.isSafeInteger(endOfTodayVN)) {
			throw new Error("Invalid endOfTodayVN timestamp");
		}
		const endOfTodaySql = sql.raw(String(endOfTodayVN));
		const last30DaysISO = Array.from({ length: 30 }, (_, i) =>
			addDaysISO(todayISO, i - 29),
		);
		const startOf30DaysVN = Date.parse(`${last30DaysISO[0]}T00:00:00+07:00`);

		type StudentRow = {
			id: string;
			name: string;
			phone: string;
			email: string;
		};

		let targetScope: "class" | "unassigned" | "student";
		let resolvedClassId: string | null = null;
		let studentRows: StudentRow[] = [];

		if (classIdParam) {
			targetScope = "class";
			resolvedClassId = classIdParam;
			const [cls] = await db
				.select({ id: classTable.id })
				.from(classTable)
				.where(
					and(eq(classTable.id, classIdParam), eq(classTable.orgId, ctx.orgId)),
				)
				.limit(1);
			if (!cls) {
				return c.json({ error: "class not found" }, 404);
			}
			const enrolledStudents = await db
				.select({
					id: student.id,
					name: student.name,
					phone: student.phone,
					email: student.email,
				})
				.from(student)
				.innerJoin(
					enrollment,
					and(
						eq(enrollment.studentId, student.id),
						eq(enrollment.orgId, student.orgId),
					),
				)
				.where(
					and(
						eq(student.orgId, ctx.orgId),
						eq(enrollment.classId, classIdParam),
						sql`${enrollment.status} = 'active'`,
						notLike(student.id, "demo-student:%"),
					),
				)
				.orderBy(asc(student.createdAt), asc(student.id));

			const seen = new Set<string>();
			for (const row of enrolledStudents) {
				if (seen.has(row.id)) continue;
				seen.add(row.id);
				studentRows.push(row);
			}
		} else if (scopeParam === "unassigned") {
			targetScope = "unassigned";
			studentRows = await db
				.select({
					id: student.id,
					name: student.name,
					phone: student.phone,
					email: student.email,
				})
				.from(student)
				.where(
					and(
						eq(student.orgId, ctx.orgId),
						notLike(student.id, "demo-student:%"),
						sql`NOT EXISTS (
							SELECT 1 FROM ${enrollment}
							WHERE ${enrollment.studentId} = ${student.id}
								AND ${enrollment.orgId} = ${student.orgId}
								AND ${enrollment.status} = 'active'
						)`,
					),
				)
				.orderBy(asc(student.createdAt), asc(student.id));
		} else {
			targetScope = "student";
			studentRows = await db
				.select({
					id: student.id,
					name: student.name,
					phone: student.phone,
					email: student.email,
				})
				.from(student)
				.where(
					and(
						eq(student.id, studentIdParam),
						eq(student.orgId, ctx.orgId),
						notLike(student.id, "demo-student:%"),
					),
				)
				.limit(1);
			if (studentRows.length === 0) {
				return c.json({ error: "student not found" }, 404);
			}
		}

		if (studentRows.length === 0) {
			return c.json<VocabProgressOverviewResponse>({
				todayISO,
				scope: targetScope,
				classId: resolvedClassId,
				students: [],
			});
		}

		const studentChunks = chunkItems(
			studentRows.map((s) => s.id),
			MAX_PROGRESS_STUDENT_CHUNK,
		);

		// Bước A: Resolve accessibleDecks per studentId ('class' > 'suggested' > 'library')
		const decksByStudent = new Map<
			string,
			Map<string, AccessibleStudentDeck>
		>();
		const uniqueOrgDeckIds = new Set<string>();
		const uniqueLibDeckIds = new Set<string>();

		for (const studentChunk of studentChunks) {
			const [enrolledDecks, suggestedDecks, libraryDecks] = await Promise.all([
				db
					.select({
						studentId: enrollment.studentId,
						deckId: vocabDeck.id,
						title: vocabDeck.title,
						classId: vocabDeck.classId,
						className: classTable.name,
						createdAt: vocabDeck.createdAt,
					})
					.from(vocabDeck)
					.innerJoin(classTable, eq(vocabDeck.classId, classTable.id))
					.innerJoin(
						enrollment,
						and(
							eq(enrollment.classId, vocabDeck.classId),
							eq(enrollment.orgId, vocabDeck.orgId),
						),
					)
					.where(
						and(
							eq(vocabDeck.orgId, ctx.orgId),
							sql`${enrollment.status} = 'active'`,
							inArray(enrollment.studentId, studentChunk),
						),
					)
					.orderBy(asc(vocabDeck.createdAt), asc(vocabDeck.id)),
				db
					.select({
						studentId: vocabSuggestion.studentId,
						deckId: vocabDeck.id,
						title: vocabDeck.title,
						classId: vocabDeck.classId,
						createdAt: vocabDeck.createdAt,
					})
					.from(vocabDeck)
					.innerJoin(
						vocabSuggestion,
						and(
							eq(vocabSuggestion.deckId, vocabDeck.id),
							eq(vocabSuggestion.orgId, vocabDeck.orgId),
						),
					)
					.where(
						and(
							eq(vocabDeck.orgId, ctx.orgId),
							sql`${vocabSuggestion.status} = 'accepted'`,
							inArray(vocabSuggestion.studentId, studentChunk),
						),
					)
					.orderBy(asc(vocabDeck.createdAt), asc(vocabDeck.id)),
				db
					.select({
						studentId: vocabCard.studentId,
						deckId: vocabLibraryDeck.id,
						title: vocabLibraryDeck.title,
						courseName: vocabLibraryCourse.name,
						sortOrder: vocabLibraryDeck.sortOrder,
						firstCardCreatedAt: sql<number>`min(${vocabCard.createdAt})`,
					})
					.from(vocabCard)
					.innerJoin(
						vocabLibraryWord,
						eq(vocabCard.wordId, vocabLibraryWord.id),
					)
					.innerJoin(
						vocabLibraryDeck,
						eq(vocabLibraryWord.deckId, vocabLibraryDeck.id),
					)
					.innerJoin(
						vocabLibraryCourse,
						eq(vocabLibraryDeck.courseId, vocabLibraryCourse.id),
					)
					.where(inArray(vocabCard.studentId, studentChunk))
					.groupBy(
						vocabCard.studentId,
						vocabLibraryDeck.id,
						vocabLibraryDeck.title,
						vocabLibraryCourse.name,
						vocabLibraryDeck.sortOrder,
					)
					.orderBy(
						asc(sql`min(${vocabCard.createdAt})`),
						asc(vocabLibraryDeck.sortOrder),
						asc(vocabLibraryDeck.id),
					),
			]);

			const ensureMap = (sid: string) => {
				let map = decksByStudent.get(sid);
				if (!map) {
					map = new Map<string, AccessibleStudentDeck>();
					decksByStudent.set(sid, map);
				}
				return map;
			};

			for (const row of enrolledDecks) {
				const map = ensureMap(row.studentId);
				uniqueOrgDeckIds.add(row.deckId);
				map.set(row.deckId, {
					deckId: row.deckId,
					title: row.title,
					classId: row.classId,
					className: row.className,
					source: "class",
					createdAt: row.createdAt,
				});
			}
			for (const row of suggestedDecks) {
				const map = ensureMap(row.studentId);
				if (map.has(row.deckId)) continue;
				uniqueOrgDeckIds.add(row.deckId);
				map.set(row.deckId, {
					deckId: row.deckId,
					title: row.title,
					classId: row.classId,
					className: "",
					source: "suggested",
					createdAt: row.createdAt,
				});
			}
			for (const row of libraryDecks) {
				const map = ensureMap(row.studentId);
				if (map.has(row.deckId)) continue;
				uniqueLibDeckIds.add(row.deckId);
				const firstMs = Number(row.firstCardCreatedAt);
				map.set(row.deckId, {
					deckId: row.deckId,
					title: row.title,
					classId: null,
					className: row.courseName,
					source: "library",
					createdAt: new Date(
						Number.isFinite(firstMs) && firstMs > 0
							? firstMs
							: LIBRARY_DECK_BASE_MS,
					),
					sortOrder: row.sortOrder,
				});
			}
		}

		// Bước B: Total word counts per accessed org deck and accessed library deck
		const wordCountByDeck = new Map<string, number>();
		for (const orgDeckChunk of chunkItems(
			Array.from(uniqueOrgDeckIds),
			MAX_DECK_QUERY_CHUNK,
		)) {
			const orgWordCounts = await db
				.select({
					deckId: vocabWord.deckId,
					wordCount: sql<number>`count(*)`,
				})
				.from(vocabWord)
				.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
				.where(
					and(
						eq(vocabDeck.orgId, ctx.orgId),
						inArray(vocabWord.deckId, orgDeckChunk),
					),
				)
				.groupBy(vocabWord.deckId);
			for (const row of orgWordCounts) {
				wordCountByDeck.set(row.deckId, Number(row.wordCount) || 0);
			}
		}
		for (const libChunk of chunkItems(
			Array.from(uniqueLibDeckIds),
			MAX_DECK_QUERY_CHUNK,
		)) {
			const libWordCounts = await db
				.select({
					deckId: vocabLibraryWord.deckId,
					wordCount: sql<number>`count(*)`,
				})
				.from(vocabLibraryWord)
				.where(inArray(vocabLibraryWord.deckId, libChunk))
				.groupBy(vocabLibraryWord.deckId);
			for (const row of libWordCounts) {
				wordCountByDeck.set(row.deckId, Number(row.wordCount) || 0);
			}
		}

		// Bước C & D: Aggregate review cards + 30d VN logs + all-time streak & lastActivityAt
		const cardAggByStudentDeck = new Map<string, CardDeckAgg>();
		const activityByStudentDay = new Map<
			string,
			{ sessions: number; correct: number }
		>();
		const activeDaysByStudent = new Map<string, Set<string>>();
		const lastActivityByStudentDeck = new Map<string, number>();
		const lastActivityByStudent = new Map<string, number>();

		const dayExpr = sql<string>`strftime('%Y-%m-%d', (${vocabReviewLog.reviewedAt} + 25200000) / 1000.0, 'unixepoch')`;

		for (const studentChunk of studentChunks) {
			const [orgCardRows, libCardRows, activityRows, streakRows, lastActRows] =
				await Promise.all([
					db
						.select({
							studentId: vocabCard.studentId,
							deckId: vocabWord.deckId,
							stateReview: sql<number>`count(*)`,
							lv1: sql<number>`sum(case when ${vocabCard.level} = 1 then 1 else 0 end)`,
							lv2: sql<number>`sum(case when ${vocabCard.level} = 2 then 1 else 0 end)`,
							lv3: sql<number>`sum(case when ${vocabCard.level} = 3 then 1 else 0 end)`,
							lv4: sql<number>`sum(case when ${vocabCard.level} = 4 then 1 else 0 end)`,
							lv5: sql<number>`sum(case when ${vocabCard.level} = 5 then 1 else 0 end)`,
							dueToday: sql<number>`sum(case when ${vocabCard.dueAt} <= ${endOfTodaySql} then 1 else 0 end)`,
						})
						.from(vocabCard)
						.innerJoin(vocabWord, eq(vocabCard.wordId, vocabWord.id))
						.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
						.where(
							and(
								eq(vocabDeck.orgId, ctx.orgId),
								inArray(vocabCard.studentId, studentChunk),
								sql`${vocabCard.state} = 'review'`,
							),
						)
						.groupBy(vocabCard.studentId, vocabWord.deckId),
					db
						.select({
							studentId: vocabCard.studentId,
							deckId: vocabLibraryWord.deckId,
							stateReview: sql<number>`count(*)`,
							lv1: sql<number>`sum(case when ${vocabCard.level} = 1 then 1 else 0 end)`,
							lv2: sql<number>`sum(case when ${vocabCard.level} = 2 then 1 else 0 end)`,
							lv3: sql<number>`sum(case when ${vocabCard.level} = 3 then 1 else 0 end)`,
							lv4: sql<number>`sum(case when ${vocabCard.level} = 4 then 1 else 0 end)`,
							lv5: sql<number>`sum(case when ${vocabCard.level} = 5 then 1 else 0 end)`,
							dueToday: sql<number>`sum(case when ${vocabCard.dueAt} <= ${endOfTodaySql} then 1 else 0 end)`,
						})
						.from(vocabCard)
						.innerJoin(
							vocabLibraryWord,
							eq(vocabCard.wordId, vocabLibraryWord.id),
						)
						.where(
							and(
								inArray(vocabCard.studentId, studentChunk),
								sql`${vocabCard.state} = 'review'`,
							),
						)
						.groupBy(vocabCard.studentId, vocabLibraryWord.deckId),
					db
						.select({
							studentId: vocabReviewLog.studentId,
							dayISO: dayExpr,
							sessions: sql<number>`count(*)`,
							correct: sql<number>`sum(case when ${vocabReviewLog.grade} = 'good' then 1 else 0 end)`,
						})
						.from(vocabReviewLog)
						.where(
							and(
								inArray(vocabReviewLog.studentId, studentChunk),
								gte(vocabReviewLog.reviewedAt, new Date(startOf30DaysVN)),
							),
						)
						.groupBy(vocabReviewLog.studentId, dayExpr),
					db
						.select({
							studentId: vocabReviewLog.studentId,
							dayISO: dayExpr,
						})
						.from(vocabReviewLog)
						.where(inArray(vocabReviewLog.studentId, studentChunk))
						.groupBy(vocabReviewLog.studentId, dayExpr),
					db
						.select({
							studentId: vocabReviewLog.studentId,
							deckId: vocabReviewLog.deckId,
							maxReviewedAt: sql<number>`max(${vocabReviewLog.reviewedAt})`,
						})
						.from(vocabReviewLog)
						.where(inArray(vocabReviewLog.studentId, studentChunk))
						.groupBy(vocabReviewLog.studentId, vocabReviewLog.deckId),
				]);

			for (const row of [...orgCardRows, ...libCardRows]) {
				cardAggByStudentDeck.set(`${row.studentId}::${row.deckId}`, {
					stateReview: Number(row.stateReview) || 0,
					byLevel: [
						Number(row.lv1) || 0,
						Number(row.lv2) || 0,
						Number(row.lv3) || 0,
						Number(row.lv4) || 0,
						Number(row.lv5) || 0,
					],
					dueToday: Number(row.dueToday) || 0,
				});
			}

			for (const row of activityRows) {
				activityByStudentDay.set(`${row.studentId}::${row.dayISO}`, {
					sessions: Number(row.sessions) || 0,
					correct: Number(row.correct) || 0,
				});
			}

			for (const row of streakRows) {
				let daySet = activeDaysByStudent.get(row.studentId);
				if (!daySet) {
					daySet = new Set<string>();
					activeDaysByStudent.set(row.studentId, daySet);
				}
				daySet.add(row.dayISO);
			}

			for (const row of lastActRows) {
				const ms = Number(row.maxReviewedAt);
				if (!Number.isFinite(ms) || ms <= 0) continue;
				lastActivityByStudentDeck.set(`${row.studentId}::${row.deckId}`, ms);
				const prev = lastActivityByStudent.get(row.studentId) ?? 0;
				if (ms > prev) {
					lastActivityByStudent.set(row.studentId, ms);
				}
			}
		}

		const students: VocabProgressOverviewStudent[] = studentRows.map((st) => {
			const accessibleMap = decksByStudent.get(st.id);
			const sortedDecks = accessibleMap
				? Array.from(accessibleMap.values()).sort((a, b) => {
						const diff = a.createdAt.getTime() - b.createdAt.getTime();
						if (diff !== 0) return diff;
						const sortDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
						if (sortDiff !== 0) return sortDiff;
						return a.deckId.localeCompare(b.deckId);
					})
				: [];

			const decks: VocabStudentProgressDeck[] = sortedDecks.map((d) => {
				const total = wordCountByDeck.get(d.deckId) ?? 0;
				const agg = cardAggByStudentDeck.get(`${st.id}::${d.deckId}`);
				const stateReview = agg ? Math.min(total, agg.stateReview) : 0;
				const stateNew = Math.max(0, total - stateReview);
				const lastMs = lastActivityByStudentDeck.get(`${st.id}::${d.deckId}`);
				return {
					deckId: d.deckId,
					title: d.title,
					classId: d.classId,
					className: d.className,
					source: d.source,
					total,
					byLevel: agg?.byLevel ?? [0, 0, 0, 0, 0],
					dueToday: agg?.dueToday ?? 0,
					stateNew,
					stateReview,
					lastActivityAt: lastMs ? new Date(lastMs).toISOString() : null,
				};
			});

			const studentLastMs = lastActivityByStudent.get(st.id);
			return {
				studentId: st.id,
				name: st.name,
				phone: st.phone,
				email: st.email,
				streak: computeStreakFromDays(activeDaysByStudent.get(st.id), todayISO),
				lastActivityAt: studentLastMs
					? new Date(studentLastMs).toISOString()
					: null,
				decks,
				activity30Days: last30DaysISO.map((dateISO) => {
					const bucket = activityByStudentDay.get(`${st.id}::${dateISO}`) ?? {
						sessions: 0,
						correct: 0,
					};
					return {
						dateISO,
						sessions: bucket.sessions,
						correct: bucket.correct,
					};
				}),
			};
		});

		return c.json<VocabProgressOverviewResponse>({
			todayISO,
			scope: targetScope,
			classId: resolvedClassId,
			students,
		});
	});

	routes.post("/words/upsert", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const body = await readBody(c, vocabWordUpsertSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();

		const [deck] = await db
			.select({ id: vocabDeck.id })
			.from(vocabDeck)
			.where(
				and(eq(vocabDeck.id, body.data.deckId), eq(vocabDeck.orgId, ctx.orgId)),
			)
			.limit(1);
		if (!deck) {
			return c.json(
				{ error: "deck not found", code: VOCAB_ERROR_CODES.DECK_NOT_FOUND },
				404,
			);
		}

		const now = new Date();
		if (body.data.id) {
			const [existing] = await db
				.select({ id: vocabWord.id })
				.from(vocabWord)
				.where(
					and(eq(vocabWord.id, body.data.id), eq(vocabWord.deckId, deck.id)),
				)
				.limit(1);

			if (existing) {
				await db
					.update(vocabWord)
					.set({
						word: body.data.word,
						entryType: body.data.entryType,
						ipa: normalizeOptionalText(body.data.ipa),
						pos: normalizeOptionalText(body.data.pos),
						translation: body.data.translation,
						example: normalizeOptionalText(body.data.example),
						sortOrder: body.data.sortOrder,
						updatedAt: now,
					})
					.where(eq(vocabWord.id, existing.id));
				return c.json({ id: existing.id } satisfies CreatedResponse);
			}
		}

		const wordId = body.data.id ?? crypto.randomUUID();
		await db.insert(vocabWord).values({
			id: wordId,
			deckId: deck.id,
			word: body.data.word,
			entryType: body.data.entryType,
			ipa: normalizeOptionalText(body.data.ipa),
			pos: normalizeOptionalText(body.data.pos),
			translation: body.data.translation,
			example: normalizeOptionalText(body.data.example),
			sortOrder: body.data.sortOrder,
			createdAt: now,
			updatedAt: now,
		});
		return c.json({ id: wordId } satisfies CreatedResponse, 201);
	});

	routes.post("/words/remove", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const body = await readBody(c, vocabWordRemoveSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();

		const [wordRow] = await db
			.select({ id: vocabWord.id })
			.from(vocabWord)
			.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
			.where(
				and(eq(vocabWord.id, body.data.wordId), eq(vocabDeck.orgId, ctx.orgId)),
			)
			.limit(1);

		if (!wordRow) {
			return c.json(
				{ error: "word not found", code: VOCAB_ERROR_CODES.WORD_NOT_FOUND },
				404,
			);
		}

		await db.batch([
			db
				.delete(vocabCard)
				.where(
					and(
						eq(vocabCard.wordId, wordRow.id),
						sql`${vocabCard.wordId} NOT LIKE 'libword-%'`,
					),
				),
			db.delete(vocabWord).where(eq(vocabWord.id, wordRow.id)),
		]);
		return c.json({ id: wordRow.id } satisfies CreatedResponse);
	});

	/**
	 * PUT /words/:wordId/audio — uploads word pronunciation audio to MediaStore
	 * and sets server-generated key `vocab/{orgId}/{wordId}/{uuid}` (red-team
	 * F3). #681: bắt buộc `X-File-Name`, chuẩn hoá `audio/mp3` → `audio/mpeg`,
	 * đối chiếu đuôi file với Content-Type và kiểm chữ ký magic-byte 64 byte
	 * đầu trước khi ghi kho; CAS theo key cũ — thua CAS/DB lỗi đều dọn object
	 * mới, không rò rỉ object mồ côi.
	 */
	routes.put("/words/:wordId/audio", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const wordId = c.req.param("wordId");
		const store = deps.getMediaStore?.();
		if (!store) {
			return c.json({ error: "media storage unavailable" }, 503);
		}

		const lengthHeader = c.req.header("Content-Length");
		const size =
			lengthHeader !== undefined && /^\d+$/.test(lengthHeader)
				? Number(lengthHeader)
				: Number.NaN;
		if (!Number.isSafeInteger(size)) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json({ error: "length required" }, 411);
		}
		if (size === 0) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json({ error: "empty file" }, 400);
		}
		if (size > QUIZ_MEDIA_MAX_BYTES) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json({ error: "payload too large" }, 413);
		}

		const rawType = normalizeMediaType(c.req.header("Content-Type") ?? "");
		const contentType = rawType === "audio/mp3" ? "audio/mpeg" : rawType;
		if (!Object.hasOwn(LIBRARY_AUDIO_MIME, contentType)) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json(
				{
					error: "unsupported audio type",
					code: VOCAB_ERROR_CODES.INVALID_AUDIO,
				},
				415,
			);
		}
		let name: string | null = null;
		try {
			name = sanitizeMediaFileName(
				decodeURIComponent(c.req.header("X-File-Name") ?? ""),
			);
		} catch {
			name = null;
		}
		if (name === null) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json(
				{ error: "invalid file name", code: VOCAB_ERROR_CODES.INVALID_AUDIO },
				400,
			);
		}
		if (!libraryAudioExtensionMatches(name, contentType)) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json(
				{
					error: "unsupported audio type",
					code: VOCAB_ERROR_CODES.INVALID_AUDIO,
				},
				415,
			);
		}

		const db = deps.getDb();
		const [wordRow] = await db
			.select({
				id: vocabWord.id,
				audioKey: vocabWord.audioKey,
			})
			.from(vocabWord)
			.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
			.where(and(eq(vocabWord.id, wordId), eq(vocabDeck.orgId, ctx.orgId)))
			.limit(1);

		if (!wordRow) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json(
				{ error: "word not found", code: VOCAB_ERROR_CODES.WORD_NOT_FOUND },
				404,
			);
		}

		const body = c.req.raw.body;
		if (body === null) {
			return c.json({ error: "empty file" }, 400);
		}

		// #681: đọc sớm tối đa 64 byte đầu (không đệm RAM) kiểm chữ ký nhị
		// phân chống polyglot trước khi ghi kho.
		let peeked: PeekedStream;
		try {
			peeked = await peekStream(
				body,
				Math.min(QUIZ_MEDIA_MAGIC_PEEK_BYTES, size + 1),
			);
		} catch (error) {
			console.error("[vocab-teacher] audio upload stream failed", { error });
			return c.json({ error: "upload failed" }, 500);
		}
		if (
			(peeked.ended && peeked.readBytes !== size) ||
			peeked.readBytes > size
		) {
			await peeked.abort("size mismatch");
			return c.json(
				{ error: "size mismatch", code: VOCAB_ERROR_CODES.INVALID_AUDIO },
				400,
			);
		}
		if (!matchesLibraryAudioMagic(contentType, peeked.head, size)) {
			await peeked.abort("unsupported audio type");
			return c.json(
				{
					error: "unsupported audio type",
					code: VOCAB_ERROR_CODES.INVALID_AUDIO,
				},
				415,
			);
		}

		const oldKey = wordRow.audioKey;
		const newKey = `vocab/${ctx.orgId}/${wordId}/${crypto.randomUUID()}`;
		const discardNew = async () => {
			await store.delete(newKey).catch(() => undefined);
		};
		try {
			await store.put(newKey, peeked.stream, { contentType, size });
		} catch (error) {
			await peeked.abort("store error");
			await discardNew();
			if (error instanceof MediaSizeMismatchError) {
				return c.json(
					{ error: "size mismatch", code: VOCAB_ERROR_CODES.INVALID_AUDIO },
					400,
				);
			}
			throw error;
		}

		// CAS theo key cũ: 0 dòng cập nhật nghĩa là word đã bị xoá giữa chừng
		// hoặc audio vừa bị tab khác thay — dọn object mới, không rò rỉ.
		let updated: { id: string }[];
		try {
			updated = await db
				.update(vocabWord)
				.set({
					audioKey: newKey,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(vocabWord.id, wordId),
						oldKey === null
							? isNull(vocabWord.audioKey)
							: eq(vocabWord.audioKey, oldKey),
					),
				)
				.returning({ id: vocabWord.id });
		} catch (error) {
			await discardNew();
			throw error;
		}
		if (updated.length === 0) {
			await discardNew();
			const [reread] = await db
				.select({ id: vocabWord.id })
				.from(vocabWord)
				.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
				.where(and(eq(vocabWord.id, wordId), eq(vocabDeck.orgId, ctx.orgId)))
				.limit(1);
			if (!reread) {
				return c.json(
					{ error: "word not found", code: VOCAB_ERROR_CODES.WORD_NOT_FOUND },
					404,
				);
			}
			return c.json(
				{ error: "audio changed", code: VOCAB_ERROR_CODES.INVALID_AUDIO },
				409,
			);
		}

		if (oldKey) {
			// Chỉ xoá object R2 khi không còn dòng vocab_word nào (ví dụ bản sao từ clone) trỏ tới oldKey.
			const [stillReferenced] = await db
				.select({ id: vocabWord.id })
				.from(vocabWord)
				.where(eq(vocabWord.audioKey, oldKey))
				.limit(1);
			if (!stillReferenced) {
				await store.delete(oldKey).catch(() => undefined);
			}
		}

		return c.json({ id: wordId, audioKey: newKey });
	});

	routes.get("/words/:wordId/audio", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const wordId = c.req.param("wordId");
		const store = deps.getMediaStore?.();
		if (!store) {
			return c.json({ error: "media storage unavailable" }, 503);
		}
		const db = deps.getDb();

		const [row] = await db
			.select({
				word: vocabWord.word,
				audioKey: vocabWord.audioKey,
			})
			.from(vocabWord)
			.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
			.where(and(eq(vocabWord.id, wordId), eq(vocabDeck.orgId, ctx.orgId)))
			.limit(1);

		if (row?.audioKey === undefined || row.audioKey === null) {
			return c.json(
				{ error: "audio not found", code: VOCAB_ERROR_CODES.AUDIO_NOT_FOUND },
				404,
			);
		}

		const object = await store.get(row.audioKey);
		if (!object) {
			return c.json(
				{ error: "audio not found", code: VOCAB_ERROR_CODES.AUDIO_NOT_FOUND },
				404,
			);
		}
		return mediaObjectResponse(object, {
			mediaType: object.contentType,
			mediaName: `${row.word}.mp3`,
		});
	});

	return routes;
}
