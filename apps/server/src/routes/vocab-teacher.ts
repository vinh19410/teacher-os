import {
	CLASS_SCOPE_FORBIDDEN_CODE,
	type CreatedResponse,
	normalizeVocabGroupName,
	QUIZ_MEDIA_MAX_BYTES,
	VOCAB_ERROR_CODES,
	type VocabCsvImportResponse,
	type VocabDeckBulkDeleteResponse,
	type VocabDeckBulkGroupResponse,
	type VocabProgressOverviewResponse,
	type VocabProgressOverviewStudent,
	type VocabStudentProgressDeck,
	type VocabStudentProgressResponse,
	type VocabTeacherSuggestionsResponse,
	type VocabWordAudioGenerateResponse,
	vocabDeckBulkDeleteSchema,
	vocabDeckBulkGroupSchema,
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
	vocabWordAudioGenerateSchema,
	vocabWordImageGenerateSchema,
	vocabWordRemoveSchema,
	vocabWordUpsertSchema,
} from "@teacher-os/api/contracts";
import {
	GlmVocabImageError,
	redactUrlQuery,
} from "@teacher-os/api/lib/glm-vocab-image";
import {
	libraryAudioExtensionMatches,
	matchesLibraryAudioMagic,
	normalizeMediaType,
	QUIZ_MEDIA_MAGIC_PEEK_BYTES,
	sanitizeMediaFileName,
} from "@teacher-os/api/lib/quiz-media";
import {
	buildVieneuVocabAudioKey,
	isEnglishDeckLang,
	isVieneuAudioKey,
	sanitizeVocabSpeechText,
	VIENEU_AUDIO_MAX_BYTES,
	VieneuVocabAudioError,
} from "@teacher-os/api/lib/vieneu-vocab-audio";
import {
	matchesVocabImageMagic,
	normalizeVocabImageMimeType,
	VOCAB_IMAGE_MAGIC_PEEK_BYTES,
	VOCAB_IMAGE_MAX_BYTES,
	vocabImageExtensionMatches,
} from "@teacher-os/api/lib/vocab-media";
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
import { and, asc, eq, gte, inArray, isNull, ne, not, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { Db, KernelCtx } from "../app";
import {
	type ClassScope,
	canReadDeckSql,
	canReadReviewLogSql,
	canReadSuggestionSql,
	classScopeOf,
	isBankDeckSql,
} from "../lib/access/class-scope";
import { deletedContentOwnerCleanup } from "../lib/access/content-ownership";
import { mediaObjectResponse } from "../lib/media-response";
import { MediaSizeMismatchError, type MediaStore } from "../lib/media-store";
import { type PeekedStream, peekStream } from "../lib/peek-stream";
import {
	isHistoryStudentSql,
	isListedStudentSql,
} from "../lib/students/listed-students";
import type { VocabAudioGenerator } from "../lib/vocab/audio-generator";
import type { VocabImageGenerator } from "../lib/vocab/image-generator";
import {
	deleteUnreferencedVocabMediaKeys,
	findReusableOrgVieneuAudioKey,
	proxyAllowedLibraryMedia,
	serveStoredVocabAudio,
} from "../lib/vocab/vocab-media";
import {
	appendVocabWords,
	chunkItems,
	createVocabGroup,
	deleteVocabDecks,
	getVocabDeckWords,
	importVocabDecks,
	isGroupNameUniqueError,
	moveVocabDecksToGroup,
	normalizeOptionalText,
	requireOrgGroup as requireOrgVocabGroup,
	updateVocabDeck,
	upsertVocabWordReplace,
	type VocabServiceFailure,
} from "../lib/vocab/vocab-service";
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
 * Giới hạn số dòng `vocab_word` mỗi câu INSERT khi clone bộ từ (5 * 17 = 85 < 100 biến bind của D1).
 */
export const MAX_CLONE_WORD_INSERT_CHUNK = 5;
const MAX_CLONE_DECKS = 50;
const MAX_CLONE_STATEMENTS = 500;
const MAX_DEDUP_QUERY_CHUNK = 45;
/**
 * Giới hạn số `studentId` mỗi query `IN (...)` cho `/progress/overview` (<= 45 bind vars < 100 giới hạn D1).
 */
const MAX_PROGRESS_STUDENT_CHUNK = 40;
const VN_DAY_MS = 86_400_000;
const MAX_STREAK_EXTENSION_DAYS = 3650;
/**
 * Tường minh `"student"."id"` vì Drizzle lược bỏ table qualifier trong SELECT list
 * của single-table query (`from(student)` không JOIN), khiến `${student.id}` bị bind
 * thành `r.student_id = "id"` (so khớp `vocab_review_log.id`) và trả NULL im lặng.
 */
const studentLastReviewedAt = (scope: ClassScope | null) =>
	sql<
		number | null
	>`(SELECT max(r.reviewed_at) FROM vocab_review_log r WHERE r.student_id = "student"."id" ${scope ? sql`AND ${canReadReviewLogSql(scope, sql`r.deck_id`)}` : sql``})`;

function respondServiceFailure(
	c: VocabTeacherContext,
	failure: VocabServiceFailure,
) {
	return c.json(
		failure.code
			? { error: failure.error, code: failure.code }
			: { error: failure.error },
		failure.status,
	);
}

function parsePositiveTimestampMs(raw: unknown): number | null {
	if (raw == null) return null;
	const ms = Number(raw);
	return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function computeWindowStreak(
	daySet: ReadonlySet<string> | undefined,
	todayISO: string,
	oldestWindowDayISO: string,
): { streak: number; hitsBoundary: boolean } {
	if (!daySet || daySet.size === 0) return { streak: 0, hitsBoundary: false };
	const yesterdayISO = addDaysISO(todayISO, -1);
	const anchor = daySet.has(todayISO)
		? todayISO
		: daySet.has(yesterdayISO)
			? yesterdayISO
			: null;
	if (anchor === null) return { streak: 0, hitsBoundary: false };
	let streak = 0;
	while (daySet.has(addDaysISO(anchor, -streak))) {
		streak += 1;
	}
	const hitsBoundary =
		streak > 0 && addDaysISO(anchor, -streak) < oldestWindowDayISO;
	return { streak, hitsBoundary };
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
		skipDuplicates: z.boolean().optional(),
	})
	.strict();

/**
 * Teacher vocabulary CRUD & audio upload sub-router (#359).
 * Mounted inside `kernelRoutes` so Origin + JSON POST CSRF guards and
 * teacher role checks cover all routes.
 */
export function vocabTeacherRoutes(deps: {
	getDb(): Db;
	getMediaStore?(): MediaStore | undefined;
	getVocabImageGenerator?(): VocabImageGenerator | undefined;
	getVocabAudioGenerator?(): VocabAudioGenerator | undefined;
	runInBackground?: (promise: Promise<unknown>) => void;
}) {
	const routes = new Hono<Env>();
	const autoAudioDeps = {
		getMediaStore: deps.getMediaStore,
		getVocabAudioGenerator: deps.getVocabAudioGenerator,
		runInBackground: deps.runInBackground,
	};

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
		const res = await requireOrgVocabGroup(db, orgId, groupId);
		if (!res.ok) {
			return { ok: false, response: respondServiceFailure(c, res) };
		}
		return { ok: true, id: res.data.id };
	}

	routes.post("/groups", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const body = await readBody(c, vocabGroupCreateSchema);
		if (!body.ok) return body.response;
		const res = await createVocabGroup(deps.getDb(), ctx.orgId, body.data);
		if (!res.ok) return respondServiceFailure(c, res);
		return c.json<CreatedResponse>(res.data, 201);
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

		const now = new Date();
		let updated: Array<{ id: string }>;
		try {
			updated = await db
				.update(vocabGroup)
				.set({
					name: body.data.name,
					normalizedName,
					updatedAt: now,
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

		return c.json({
			id: found.id,
			patch: {
				kind: "vocab-group-renamed",
				id: found.id,
				name: body.data.name,
				updatedAt: now.toISOString(),
			},
		} satisfies CreatedResponse);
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

		return c.json({
			id: found.id,
			patch: { kind: "vocab-group-deleted", id: found.id },
		} satisfies CreatedResponse);
	});

	routes.get("/decks/:deckId/words", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const deckId = c.req.param("deckId");
		const res = await getVocabDeckWords(deps.getDb(), ctx.orgId, deckId);
		if (!res.ok) return respondServiceFailure(c, res);
		return c.json({ words: res.data });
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
		const res = await updateVocabDeck(deps.getDb(), ctx.orgId, body.data, {
			bankOnly: false,
		});
		if (!res.ok) return respondServiceFailure(c, res);
		return c.json({
			id: res.data.id,
			patch: {
				kind: "vocab-deck-meta",
				id: res.data.id,
				title: res.data.title,
				groupId: res.data.groupId,
				lessonNumber: res.data.lessonNumber,
				topic: res.data.topic,
				lang: res.data.lang,
			},
		} satisfies CreatedResponse);
	});

	routes.post(
		"/decks/move-group",
		bodyLimit({
			maxSize: 16 * 1024,
			onError: (bc) => bc.json({ error: "payload too large" }, 413),
		}),
		async (c) => {
			const ctx = c.get("kernelCtx");
			if (!ctx) return c.json({ error: "unauthorized" }, 401);
			const body = await readBody(c, vocabDeckBulkGroupSchema);
			if (!body.ok) return body.response;
			const res = await moveVocabDecksToGroup(
				deps.getDb(),
				ctx.orgId,
				body.data,
			);
			if (!res.ok) return respondServiceFailure(c, res);
			return c.json<VocabDeckBulkGroupResponse>(res.data);
		},
	);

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

		const sourceDeckChunks = await Promise.all(
			chunkItems(uniqueDeckIds, MAX_DEDUP_QUERY_CHUNK).map((chunk) =>
				db
					.select()
					.from(vocabDeck)
					.where(
						and(eq(vocabDeck.orgId, ctx.orgId), inArray(vocabDeck.id, chunk)),
					),
			),
		);
		const sourceDecks = sourceDeckChunks
			.flat()
			.sort(
				(a, b) =>
					a.createdAt.getTime() - b.createdAt.getTime() ||
					(a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
			);

		if (sourceDecks.length !== uniqueDeckIds.length) {
			return c.json(
				{ error: "deck not found", code: VOCAB_ERROR_CODES.DECK_NOT_FOUND },
				404,
			);
		}

		const skipDup = baseParsed.data.skipDuplicates ?? false;
		const targetScopeFilter = and(
			classId === null
				? isBankDeckSql(ctx.orgId)
				: eq(vocabDeck.classId, classId),
			eq(vocabDeck.orgId, ctx.orgId),
		);

		let duplicates: string[] = [];
		let decksToClone = sourceDecks;

		if (skipDup) {
			const srcIds = sourceDecks.map((d) => d.id);
			const srcParentIds = [
				...new Set(
					sourceDecks
						.map((d) => d.sourceDeckId)
						.filter((id): id is string => id !== null),
				),
			];
			const srcLibraryIds = [
				...new Set(
					sourceDecks
						.map((d) => d.sourceLibraryDeckId)
						.filter((id): id is string => id !== null),
				),
			];

			const [
				dstByDirectSourceRows,
				dstByParentAsTargetIdRows,
				dstBySiblingSourceRows,
				dstByLibrarySourceRows,
			] = await Promise.all([
				srcIds.length > 0
					? Promise.all(
							chunkItems(srcIds, MAX_DEDUP_QUERY_CHUNK).map((chunk) =>
								db
									.select({ sourceDeckId: vocabDeck.sourceDeckId })
									.from(vocabDeck)
									.where(
										and(
											targetScopeFilter,
											inArray(vocabDeck.sourceDeckId, chunk),
										),
									),
							),
						).then((chunks) => chunks.flat())
					: Promise.resolve([]),
				srcParentIds.length > 0
					? Promise.all(
							chunkItems(srcParentIds, MAX_DEDUP_QUERY_CHUNK).map((chunk) =>
								db
									.select({ id: vocabDeck.id })
									.from(vocabDeck)
									.where(and(targetScopeFilter, inArray(vocabDeck.id, chunk))),
							),
						).then((chunks) => chunks.flat())
					: Promise.resolve([]),
				srcParentIds.length > 0
					? Promise.all(
							chunkItems(srcParentIds, MAX_DEDUP_QUERY_CHUNK).map((chunk) =>
								db
									.select({ sourceDeckId: vocabDeck.sourceDeckId })
									.from(vocabDeck)
									.where(
										and(
											targetScopeFilter,
											inArray(vocabDeck.sourceDeckId, chunk),
										),
									),
							),
						).then((chunks) => chunks.flat())
					: Promise.resolve([]),
				srcLibraryIds.length > 0
					? Promise.all(
							chunkItems(srcLibraryIds, MAX_DEDUP_QUERY_CHUNK).map((chunk) =>
								db
									.select({
										sourceLibraryDeckId: vocabDeck.sourceLibraryDeckId,
									})
									.from(vocabDeck)
									.where(
										and(
											targetScopeFilter,
											inArray(vocabDeck.sourceLibraryDeckId, chunk),
										),
									),
							),
						).then((chunks) => chunks.flat())
					: Promise.resolve([]),
			]);

			const targetIds = new Set(dstByParentAsTargetIdRows.map((r) => r.id));
			const targetSourceDeckIds = new Set(
				[...dstByDirectSourceRows, ...dstBySiblingSourceRows]
					.map((r) => r.sourceDeckId)
					.filter((id): id is string => id !== null),
			);
			const targetSourceLibraryIds = new Set(
				dstByLibrarySourceRows
					.map((r) => r.sourceLibraryDeckId)
					.filter((id): id is string => id !== null),
			);

			const batchDeckMap = new Map(sourceDecks.map((d) => [d.id, d]));
			const depthMemo = new Map<string, number>();
			const getBatchDepth = (deckId: string): number => {
				const cached = depthMemo.get(deckId);
				if (cached !== undefined) return cached;
				let depth = 0;
				let current = batchDeckMap.get(deckId);
				const visited = new Set<string>([deckId]);
				while (current?.sourceDeckId) {
					if (visited.has(current.sourceDeckId)) break;
					const parent = batchDeckMap.get(current.sourceDeckId);
					if (!parent) break;
					visited.add(parent.id);
					depth += 1;
					current = parent;
				}
				depthMemo.set(deckId, depth);
				return depth;
			};

			const orderedSourceDecks = [...sourceDecks].sort((a, b) => {
				const depthDiff = getBatchDepth(a.id) - getBatchDepth(b.id);
				if (depthDiff !== 0) return depthDiff;
				const timeDiff = a.createdAt.getTime() - b.createdAt.getTime();
				if (timeDiff !== 0) return timeDiff;
				return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
			});

			const batchSeenIds = new Set<string>();
			const batchSeenLibraryIds = new Set<string>();
			const dupIds: string[] = [];
			const filteredDecks: typeof sourceDecks = [];

			for (const srcDeck of orderedSourceDecks) {
				const isSelfTarget = (srcDeck.classId ?? null) === classId;
				const alreadyViaId =
					targetSourceDeckIds.has(srcDeck.id) || batchSeenIds.has(srcDeck.id);
				const alreadyViaParent =
					srcDeck.sourceDeckId !== null &&
					(targetIds.has(srcDeck.sourceDeckId) ||
						targetSourceDeckIds.has(srcDeck.sourceDeckId) ||
						batchSeenIds.has(srcDeck.sourceDeckId));
				const alreadyViaLibrary =
					srcDeck.sourceLibraryDeckId !== null &&
					(targetSourceLibraryIds.has(srcDeck.sourceLibraryDeckId) ||
						batchSeenLibraryIds.has(srcDeck.sourceLibraryDeckId));

				if (
					isSelfTarget ||
					alreadyViaId ||
					alreadyViaParent ||
					alreadyViaLibrary
				) {
					dupIds.push(srcDeck.id);
				} else {
					filteredDecks.push(srcDeck);
				}

				// Record canonical identities for both cloned and skipped decks so 2-hop descendants stay covered
				batchSeenIds.add(srcDeck.id);
				if (srcDeck.sourceDeckId !== null) {
					batchSeenIds.add(srcDeck.sourceDeckId);
				}
				if (srcDeck.sourceLibraryDeckId !== null) {
					batchSeenLibraryIds.add(srcDeck.sourceLibraryDeckId);
				}
			}

			duplicates = dupIds;
			decksToClone = filteredDecks;

			if (decksToClone.length === 0) {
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
		} else {
			const existingCloneChunks = await Promise.all(
				chunkItems(uniqueDeckIds, MAX_DEDUP_QUERY_CHUNK).map((chunk) =>
					db
						.select({ sourceDeckId: vocabDeck.sourceDeckId })
						.from(vocabDeck)
						.where(
							and(targetScopeFilter, inArray(vocabDeck.sourceDeckId, chunk)),
						),
				),
			);
			duplicates = [
				...new Set(
					existingCloneChunks
						.flat()
						.map((d) => d.sourceDeckId)
						.filter((id): id is string => id !== null),
				),
			];
		}

		const deckIdsToClone = decksToClone.map((d) => d.id);
		const sourceWordChunks = await Promise.all(
			chunkItems(deckIdsToClone, MAX_DEDUP_QUERY_CHUNK).map((chunk) =>
				db.select().from(vocabWord).where(inArray(vocabWord.deckId, chunk)),
			),
		);
		const sourceWords = sourceWordChunks
			.flat()
			.sort(
				(a, b) =>
					a.sortOrder - b.sortOrder ||
					a.createdAt.getTime() - b.createdAt.getTime() ||
					(a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
			);

		if (
			decksToClone.length > MAX_CLONE_DECKS ||
			decksToClone.length + sourceWords.length > MAX_CLONE_STATEMENTS
		) {
			return c.json(
				{
					error: VOCAB_ERROR_CODES.DECK_CLONE_TOO_LARGE,
					code: VOCAB_ERROR_CODES.DECK_CLONE_TOO_LARGE,
				},
				422,
			);
		}

		const baseNowMs = Date.now();
		const deckIdMap = new Map<string, string>();
		const deckNowMap = new Map<string, Date>();
		for (const [idx, srcDeck] of decksToClone.entries()) {
			deckIdMap.set(srcDeck.id, crypto.randomUUID());
			deckNowMap.set(srcDeck.id, new Date(baseNowMs + idx));
		}

		const firstSourceDeck = decksToClone[0];
		const firstDeckId = firstSourceDeck
			? (deckIdMap.get(firstSourceDeck.id) ?? "")
			: "";

		const batchOps: BatchItem<"sqlite">[] = decksToClone.map((srcDeck) => {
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
				imageKey: srcWord.imageKey ?? null,
				imageUrl: srcWord.imageUrl ?? null,
				synonyms: srcWord.synonyms ?? null,
				paraphrasePairs: srcWord.paraphrasePairs ?? null,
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
				updated: decksToClone.length,
				skipped: skipDup ? duplicates.length : 0,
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
		const res = await importVocabDecks(deps.getDb(), ctx.orgId, body.data, {
			detectDuplicateTitles: false,
			autoAudio: autoAudioDeps,
		});
		if (!res.ok) return respondServiceFailure(c, res);
		return c.json<VocabCsvImportResponse>(
			{
				id: res.data.id,
				deckIds: res.data.deckIds,
				importedDecks: res.data.importedDecks,
				importedWords: res.data.importedWords,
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
		const res = await appendVocabWords(
			deps.getDb(),
			ctx.orgId,
			deckId,
			body.data.words,
			{ bankOnly: false, autoAudio: autoAudioDeps },
		);
		if (!res.ok) return respondServiceFailure(c, res);
		return c.json<VocabCsvImportResponse>(
			{
				id: res.data.id,
				deckIds: res.data.deckIds,
				importedDecks: res.data.importedDecks,
				importedWords: res.data.importedWords,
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
			.select({
				id: vocabWord.id,
				audioKey: vocabWord.audioKey,
				imageKey: vocabWord.imageKey,
			})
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
						deletedContentOwnerCleanup(db, ctx.orgId, "vocab_deck", deck.id),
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
						deletedContentOwnerCleanup(db, ctx.orgId, "vocab_deck", deck.id),
					];

		await db.batch(statements);
		if (words.length > 0) {
			await deleteUnreferencedVocabMediaKeys(db, deps.getMediaStore?.(), {
				audioKeys: words.map((w) => w.audioKey),
				imageKeys: words.map((w) => w.imageKey),
			});
		}
		return c.json({
			id: deck.id,
			patch: { kind: "vocab-decks-deleted", deckIds: [deck.id] },
		} satisfies CreatedResponse);
	});

	routes.post(
		"/decks/delete-bulk",
		bodyLimit({
			maxSize: 16 * 1024,
			onError: (bc) => bc.json({ error: "payload too large" }, 413),
		}),
		async (c) => {
			const ctx = c.get("kernelCtx");
			if (!ctx) return c.json({ error: "unauthorized" }, 401);
			const body = await readBody(c, vocabDeckBulkDeleteSchema);
			if (!body.ok) return body.response;
			const res = await deleteVocabDecks(deps.getDb(), ctx.orgId, body.data, {
				mediaStore: deps.getMediaStore?.(),
				runInBackground: deps.runInBackground,
			});
			if (!res.ok) return respondServiceFailure(c, res);
			return c.json<VocabDeckBulkDeleteResponse>(res.data);
		},
	);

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

		const classScope = classScopeOf(ctx);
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
					classScope
						? canReadSuggestionSql(classScope, vocabSuggestion)
						: undefined,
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
						sql`NOT ${isHistoryStudentSql(student.id)}`,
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

		return c.json({
			id: existing.id,
			patch: { kind: "vocab-suggestion-revoked", id: existing.id },
		} satisfies CreatedResponse);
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

		const classScope = classScopeOf(ctx);
		const [studentDecks, hiddenRows] = await Promise.all([
			loadStudentAccessibleDecks(db, st.id, ctx.orgId),
			classScope
				? db
						.select({ id: vocabDeck.id })
						.from(vocabDeck)
						.where(
							and(
								eq(vocabDeck.orgId, ctx.orgId),
								not(canReadDeckSql(classScope, vocabDeck)),
							),
						)
				: [],
		]);
		const hiddenDecks = new Set(hiddenRows.map(({ id }) => id));
		const accessibleDecks = studentDecks.filter(
			({ deckId }) => !hiddenDecks.has(deckId),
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
						classScope
							? canReadReviewLogSql(classScope, vocabReviewLog.deckId)
							: undefined,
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
		const classScope = classScopeOf(ctx);
		// Học viên chưa xếp lớp không thuộc giáo viên đứng lớp nào.
		if (classScope && scopeParam !== "") {
			return c.json(
				{ error: "forbidden", code: CLASS_SCOPE_FORBIDDEN_CODE },
				403,
			);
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
		const oldestWindowDayISO = last30DaysISO[0] as string;
		const startOf30DaysVN = Date.parse(`${oldestWindowDayISO}T00:00:00+07:00`);
		if (!Number.isSafeInteger(startOf30DaysVN)) {
			throw new Error("Invalid startOf30DaysVN timestamp");
		}
		const startOf30DaysSql = sql.raw(String(startOf30DaysVN));

		type StudentRow = {
			id: string;
			name: string;
			phone: string;
			email: string;
			lastReviewedAt: number | null;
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
					lastReviewedAt: studentLastReviewedAt(classScope),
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
						isListedStudentSql(student.id),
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
					lastReviewedAt: studentLastReviewedAt(classScope),
				})
				.from(student)
				.where(
					and(
						eq(student.orgId, ctx.orgId),
						isListedStudentSql(student.id),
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
					lastReviewedAt: studentLastReviewedAt(classScope),
				})
				.from(student)
				.where(
					and(
						eq(student.id, studentIdParam),
						eq(student.orgId, ctx.orgId),
						isListedStudentSql(student.id),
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
		// và đọc correlated MAX(reviewed_at) theo covering index (student_id, deck_id, reviewed_at)
		const decksByStudent = new Map<
			string,
			Map<string, AccessibleStudentDeck>
		>();
		const lastActivityByStudentDeck = new Map<string, number>();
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
						lastReviewedAt: sql<
							number | null
						>`(SELECT max(r.reviewed_at) FROM vocab_review_log r WHERE r.student_id = "enrollment"."student_id" AND r.deck_id = "vocab_deck"."id")`,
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
							classScope ? canReadDeckSql(classScope, vocabDeck) : undefined,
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
						lastReviewedAt: sql<
							number | null
						>`(SELECT max(r.reviewed_at) FROM vocab_review_log r WHERE r.student_id = "vocab_suggestion"."student_id" AND r.deck_id = "vocab_deck"."id")`,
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
							classScope ? canReadDeckSql(classScope, vocabDeck) : undefined,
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
						lastReviewedAt: sql<
							number | null
						>`(SELECT max(r.reviewed_at) FROM vocab_review_log r WHERE r.student_id = "vocab_card"."student_id" AND r.deck_id = "vocab_library_deck"."id")`,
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
			const recordDeckLastActivity = (
				studentId: string,
				deckId: string,
				rawLastReviewedAt: unknown,
			) => {
				const lastMs = parsePositiveTimestampMs(rawLastReviewedAt);
				if (lastMs !== null) {
					lastActivityByStudentDeck.set(`${studentId}::${deckId}`, lastMs);
				}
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
				recordDeckLastActivity(row.studentId, row.deckId, row.lastReviewedAt);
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
				recordDeckLastActivity(row.studentId, row.deckId, row.lastReviewedAt);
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
				recordDeckLastActivity(row.studentId, row.deckId, row.lastReviewedAt);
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

		// Bước C & D: Aggregate review cards + 30d VN logs (tái dùng tập ngày cho streak)
		const cardAggByStudentDeck = new Map<string, CardDeckAgg>();
		const activityByStudentDay = new Map<
			string,
			{ sessions: number; correct: number }
		>();
		const active30DaysByStudent = new Map<string, Set<string>>();

		const dayExpr = sql<string>`strftime('%Y-%m-%d', (${vocabReviewLog.reviewedAt} + 25200000) / 1000.0, 'unixepoch')`;

		for (const studentChunk of studentChunks) {
			const [orgCardRows, libCardRows, activityRows] = await Promise.all([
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
							classScope
								? canReadReviewLogSql(classScope, vocabReviewLog.deckId)
								: undefined,
						),
					)
					.groupBy(vocabReviewLog.studentId, dayExpr),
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
				const sessions = Number(row.sessions) || 0;
				activityByStudentDay.set(`${row.studentId}::${row.dayISO}`, {
					sessions,
					correct: Number(row.correct) || 0,
				});
				if (sessions > 0) {
					let daySet = active30DaysByStudent.get(row.studentId);
					if (!daySet) {
						daySet = new Set<string>();
						active30DaysByStudent.set(row.studentId, daySet);
					}
					daySet.add(row.dayISO);
				}
			}
		}

		// Bước D2: Chỉ mở rộng chuỗi ngày học qua biên 30 ngày bằng B-tree skip-scan
		// (`WITH RECURSIVE` + `EXISTS` trên index `(student_id, reviewed_at)`) cho học viên
		// thực sự chạm biên `startOf30DaysVN`.
		const baseStreakByStudent = new Map<string, number>();
		const boundaryStudentIds: string[] = [];
		for (const st of studentRows) {
			const res = computeWindowStreak(
				active30DaysByStudent.get(st.id),
				todayISO,
				oldestWindowDayISO,
			);
			baseStreakByStudent.set(st.id, res.streak);
			if (res.hitsBoundary) {
				boundaryStudentIds.push(st.id);
			}
		}

		const extraStreakByStudent = new Map<string, number>();
		if (boundaryStudentIds.length > 0) {
			const vnDaySql = sql.raw(String(VN_DAY_MS));
			const maxExtSql = sql.raw(String(MAX_STREAK_EXTENSION_DAYS));
			for (const boundaryChunk of chunkItems(
				boundaryStudentIds,
				MAX_PROGRESS_STUDENT_CHUNK,
			)) {
				const rawExtRows = (await db.all(sql`
					WITH RECURSIVE walk(student_id, day_start, extra_days) AS (
						SELECT value, ${startOf30DaysSql}, 0
						FROM json_each(${JSON.stringify(boundaryChunk)})
						UNION ALL
						SELECT w.student_id, w.day_start - ${vnDaySql}, w.extra_days + 1
						FROM walk w
						WHERE w.extra_days < ${maxExtSql}
							AND EXISTS (
								SELECT 1 FROM vocab_review_log r
								WHERE r.student_id = w.student_id
									AND r.reviewed_at >= w.day_start - ${vnDaySql}
									AND r.reviewed_at < w.day_start
									${classScope ? sql`AND ${canReadReviewLogSql(classScope, sql`r.deck_id`)}` : sql``}
							)
					)
					SELECT student_id, max(extra_days) AS extra_days
					FROM walk
					GROUP BY student_id
				`)) as Array<{
					student_id: string;
					extra_days: number | string | null;
				}>;

				for (const row of rawExtRows) {
					const extra = Number(row.extra_days);
					if (Number.isFinite(extra) && extra > 0) {
						extraStreakByStudent.set(row.student_id, extra);
					}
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

			const studentLastMs = parsePositiveTimestampMs(st.lastReviewedAt);
			const streak =
				(baseStreakByStudent.get(st.id) ?? 0) +
				(extraStreakByStudent.get(st.id) ?? 0);
			return {
				studentId: st.id,
				name: st.name,
				phone: st.phone,
				email: st.email,
				streak,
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
		const res = await upsertVocabWordReplace(
			deps.getDb(),
			ctx.orgId,
			body.data,
			new Date(),
			autoAudioDeps,
		);
		if (!res.ok) return respondServiceFailure(c, res);
		return c.json(
			{ id: res.data.id } satisfies CreatedResponse,
			res.data.created ? 201 : 200,
		);
	});

	routes.post("/words/remove", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const body = await readBody(c, vocabWordRemoveSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();

		const [wordRow] = await db
			.select({
				id: vocabWord.id,
				audioKey: vocabWord.audioKey,
				imageKey: vocabWord.imageKey,
			})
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
		await deleteUnreferencedVocabMediaKeys(db, deps.getMediaStore?.(), {
			audioKeys: [wordRow.audioKey],
			imageKeys: [wordRow.imageKey],
		});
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
					audioUrl: null,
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
			const [reread] = await db
				.select({ id: vocabWord.id, audioKey: vocabWord.audioKey })
				.from(vocabWord)
				.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
				.where(and(eq(vocabWord.id, wordId), eq(vocabDeck.orgId, ctx.orgId)))
				.limit(1);
			if (!reread) {
				await discardNew();
				return c.json(
					{ error: "word not found", code: VOCAB_ERROR_CODES.WORD_NOT_FOUND },
					404,
				);
			}
			// Manual upload always beats background auto-audio (`vieneu-*`): retry CAS once.
			if (oldKey === null && isVieneuAudioKey(reread.audioKey)) {
				const competingVieneuKey = reread.audioKey as string;
				let retried: { id: string }[];
				try {
					retried = await db
						.update(vocabWord)
						.set({
							audioKey: newKey,
							audioUrl: null,
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(vocabWord.id, wordId),
								eq(vocabWord.audioKey, competingVieneuKey),
							),
						)
						.returning({ id: vocabWord.id });
				} catch (error) {
					await discardNew();
					throw error;
				}
				if (retried.length > 0) {
					await deleteUnreferencedVocabMediaKeys(db, store, {
						audioKeys: [competingVieneuKey],
					});
					return c.json({ id: wordId, audioKey: newKey });
				}
			}
			await discardNew();
			return c.json(
				{ error: "audio changed", code: VOCAB_ERROR_CODES.INVALID_AUDIO },
				409,
			);
		}

		if (oldKey) {
			await deleteUnreferencedVocabMediaKeys(db, store, {
				audioKeys: [oldKey],
			});
		}

		return c.json({ id: wordId, audioKey: newKey });
	});

	routes.get("/words/:wordId/audio", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const wordId = c.req.param("wordId");
		const db = deps.getDb();

		const [row] = await db
			.select({
				word: vocabWord.word,
				audioKey: vocabWord.audioKey,
				audioUrl: vocabWord.audioUrl,
			})
			.from(vocabWord)
			.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
			.where(and(eq(vocabWord.id, wordId), eq(vocabDeck.orgId, ctx.orgId)))
			.limit(1);

		if (!row) {
			return c.json(
				{ error: "audio not found", code: VOCAB_ERROR_CODES.AUDIO_NOT_FOUND },
				404,
			);
		}

		if (row.audioKey !== null && row.audioKey.trim().length > 0) {
			const store = deps.getMediaStore?.();
			if (!store) {
				return c.json({ error: "media storage unavailable" }, 503);
			}
			return serveStoredVocabAudio({
				store,
				key: row.audioKey,
				word: row.word,
				notFoundCode: VOCAB_ERROR_CODES.AUDIO_NOT_FOUND,
				rangeHeader: c.req.header("Range"),
			});
		}

		if (row.audioUrl !== null && row.audioUrl.trim().length > 0) {
			return proxyAllowedLibraryMedia({
				url: row.audioUrl,
				kind: "audio",
				notFoundCode: VOCAB_ERROR_CODES.AUDIO_NOT_FOUND,
				rangeHeader: c.req.header("Range"),
			});
		}

		return c.json(
			{ error: "audio not found", code: VOCAB_ERROR_CODES.AUDIO_NOT_FOUND },
			404,
		);
	});

	routes.delete("/words/:wordId/audio", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const wordId = c.req.param("wordId");
		const db = deps.getDb();

		const [row] = await db
			.select({
				id: vocabWord.id,
				audioKey: vocabWord.audioKey,
			})
			.from(vocabWord)
			.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
			.where(and(eq(vocabWord.id, wordId), eq(vocabDeck.orgId, ctx.orgId)))
			.limit(1);

		if (!row) {
			return c.json(
				{ error: "word not found", code: VOCAB_ERROR_CODES.WORD_NOT_FOUND },
				404,
			);
		}

		await db
			.update(vocabWord)
			.set({
				audioKey: null,
				audioUrl: null,
				updatedAt: new Date(),
			})
			.where(eq(vocabWord.id, wordId));

		if (row.audioKey) {
			await deleteUnreferencedVocabMediaKeys(db, deps.getMediaStore?.(), {
				audioKeys: [row.audioKey],
			});
		}

		return c.json({ id: wordId, audioKey: null, audioUrl: null });
	});

	/**
	 * POST /words/:wordId/audio/generate — sinh giọng đọc từ vựng qua VieNeu Cloud TTS
	 * (Phương án 1, giọng mặc định `michael`), validate MP3 magic bytes <= 5 MB,
	 * tái sử dụng object cùng org khi `!force`, lưu R2 `vocab/{orgId}/{wordId}/vieneu-{voice}-{uuid}.mp3`
	 * và trả `audioKey` / `audioUrl` hiện có khi gặp `409 VOCAB_AUDIO_ALREADY_EXISTS` (R1).
	 */
	routes.post("/words/:wordId/audio/generate", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const wordId = c.req.param("wordId");

		let rawBody: unknown = {};
		try {
			const text = await c.req.text();
			rawBody = text.trim().length > 0 ? JSON.parse(text) : {};
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		const parsedBody = vocabWordAudioGenerateSchema.safeParse(rawBody);
		if (!parsedBody.success) {
			return c.json({ error: "invalid body" }, 400);
		}

		const store = deps.getMediaStore?.();
		if (!store) {
			return c.json({ error: "media storage unavailable" }, 503);
		}
		const generator = deps.getVocabAudioGenerator?.();
		if (!generator) {
			return c.json(
				{
					error: "audio generation unavailable",
					code: VOCAB_ERROR_CODES.AUDIO_GEN_DISABLED,
				},
				503,
			);
		}

		const db = deps.getDb();
		const [wordRow] = await db
			.select({
				id: vocabWord.id,
				word: vocabWord.word,
				audioKey: vocabWord.audioKey,
				audioUrl: vocabWord.audioUrl,
				lang: vocabDeck.lang,
			})
			.from(vocabWord)
			.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
			.where(and(eq(vocabWord.id, wordId), eq(vocabDeck.orgId, ctx.orgId)))
			.limit(1);

		if (!wordRow) {
			return c.json(
				{ error: "word not found", code: VOCAB_ERROR_CODES.WORD_NOT_FOUND },
				404,
			);
		}

		if (!isEnglishDeckLang(wordRow.lang)) {
			return c.json(
				{
					error: "audio generation currently supports English decks only",
					code: VOCAB_ERROR_CODES.AUDIO_GEN_INVALID_INPUT,
				},
				422,
			);
		}

		const hasExistingAudio =
			(wordRow.audioKey !== null && wordRow.audioKey.trim().length > 0) ||
			(wordRow.audioUrl !== null && wordRow.audioUrl.trim().length > 0);
		if (!parsedBody.data.force && hasExistingAudio) {
			return c.json(
				{
					error: "audio already exists",
					code: VOCAB_ERROR_CODES.AUDIO_ALREADY_EXISTS,
					audioKey: wordRow.audioKey ?? null,
					audioUrl: wordRow.audioUrl ?? null,
				},
				409,
			);
		}

		const spokenText = sanitizeVocabSpeechText(wordRow.word);
		if (!spokenText) {
			return c.json(
				{
					error: "word has no speakable text",
					code: VOCAB_ERROR_CODES.AUDIO_GEN_INVALID_INPUT,
				},
				422,
			);
		}

		const oldKey = wordRow.audioKey;
		const oldUrl = wordRow.audioUrl;
		let targetKey = "";
		let uploadedNew = false;
		let reused = false;

		if (!parsedBody.data.force) {
			const reusedKey = await findReusableOrgVieneuAudioKey(db, store, {
				orgId: ctx.orgId,
				voiceSlug: generator.voiceSlug,
				spokenText,
				excludeWordId: wordId,
			});
			if (reusedKey) {
				targetKey = reusedKey;
				reused = true;
			}
		}

		if (!targetKey) {
			let generated: Awaited<ReturnType<VocabAudioGenerator["generate"]>>;
			try {
				generated = await generator.generate(
					{ word: wordRow.word, lang: wordRow.lang },
					c.req.raw.signal,
				);
			} catch (error) {
				const rawErrMsg =
					error instanceof Error ? error.message : String(error);
				console.error("[vocab-teacher] vocab audio generation failed", {
					wordId,
					code: error instanceof VieneuVocabAudioError ? error.code : "UNKNOWN",
					status:
						error instanceof VieneuVocabAudioError ? error.status : undefined,
					jobId:
						error instanceof VieneuVocabAudioError
							? error.telemetry?.jobId
							: undefined,
					requestId:
						error instanceof VieneuVocabAudioError
							? error.telemetry?.requestId
							: undefined,
					message: redactUrlQuery(rawErrMsg).slice(0, 240),
				});
				if (error instanceof VieneuVocabAudioError) {
					if (
						(error.code === VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED ||
							error.code === VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED) &&
						error.retryAfterMs !== undefined
					) {
						c.header(
							"Retry-After",
							String(Math.max(0, Math.ceil(error.retryAfterMs / 1000))),
						);
					}
					const status =
						error.code === VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED ||
						error.code === VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED
							? 429
							: error.code === VOCAB_ERROR_CODES.AUDIO_GEN_INVALID_INPUT
								? 422
								: error.code === VOCAB_ERROR_CODES.AUDIO_GEN_TIMEOUT
									? 504
									: error.code === VOCAB_ERROR_CODES.AUDIO_GEN_DISABLED
										? 503
										: 502;
					return c.json({ error: error.message, code: error.code }, status);
				}
				return c.json(
					{
						error: "audio generation failed",
						code: VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
					},
					502,
				);
			}

			const { bytes } = generated;
			if (
				bytes.byteLength === 0 ||
				bytes.byteLength > VIENEU_AUDIO_MAX_BYTES ||
				!matchesLibraryAudioMagic(
					"audio/mpeg",
					bytes.subarray(0, Math.min(64, bytes.byteLength)),
					bytes.byteLength,
				)
			) {
				return c.json(
					{
						error: "generated audio is invalid",
						code: VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
					},
					502,
				);
			}

			const newKey = buildVieneuVocabAudioKey({
				orgId: ctx.orgId,
				wordId,
				voiceSlug: generator.voiceSlug,
			});
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(bytes);
					controller.close();
				},
			});
			try {
				await store.put(newKey, stream, {
					contentType: "audio/mpeg",
					size: bytes.byteLength,
				});
			} catch (error) {
				await store.delete(newKey).catch(() => undefined);
				throw error;
			}
			targetKey = newKey;
			uploadedNew = true;
		}

		const discardNew = async () => {
			if (uploadedNew) {
				await store.delete(targetKey).catch(() => undefined);
			}
		};

		let updated: { id: string }[];
		try {
			updated = await db
				.update(vocabWord)
				.set({
					audioKey: targetKey,
					audioUrl: null,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(vocabWord.id, wordId),
						oldKey === null
							? isNull(vocabWord.audioKey)
							: eq(vocabWord.audioKey, oldKey),
						oldUrl === null
							? isNull(vocabWord.audioUrl)
							: eq(vocabWord.audioUrl, oldUrl),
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
				.select({
					id: vocabWord.id,
					audioKey: vocabWord.audioKey,
					audioUrl: vocabWord.audioUrl,
				})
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
				{
					error: "audio already exists",
					code: VOCAB_ERROR_CODES.AUDIO_ALREADY_EXISTS,
					audioKey: reread.audioKey ?? null,
					audioUrl: reread.audioUrl ?? null,
				},
				409,
			);
		}

		if (oldKey && oldKey !== targetKey) {
			await deleteUnreferencedVocabMediaKeys(db, store, {
				audioKeys: [oldKey],
			});
		}

		const response: VocabWordAudioGenerateResponse = {
			id: wordId,
			audioKey: targetKey,
			...(reused ? { reused: true } : {}),
		};
		return c.json(response);
	});

	/**
	 * PUT /words/:wordId/image — uploads word illustration image (PNG/JPEG/WEBP <= 5 MB)
	 * to MediaStore and sets server-generated key `vocab-img/{orgId}/{wordId}/{uuid}`.
	 */
	routes.put("/words/:wordId/image", async (c) => {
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
		if (size > VOCAB_IMAGE_MAX_BYTES) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json({ error: "payload too large" }, 413);
		}

		const contentType = normalizeVocabImageMimeType(
			c.req.header("Content-Type") ?? "",
		);
		if (!contentType) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json(
				{
					error: "unsupported image type",
					code: VOCAB_ERROR_CODES.INVALID_IMAGE,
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
				{ error: "invalid file name", code: VOCAB_ERROR_CODES.INVALID_IMAGE },
				400,
			);
		}
		if (!vocabImageExtensionMatches(name, contentType)) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return c.json(
				{
					error: "unsupported image type",
					code: VOCAB_ERROR_CODES.INVALID_IMAGE,
				},
				415,
			);
		}

		const db = deps.getDb();
		const [wordRow] = await db
			.select({
				id: vocabWord.id,
				imageKey: vocabWord.imageKey,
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

		let peeked: PeekedStream;
		try {
			peeked = await peekStream(
				body,
				Math.min(VOCAB_IMAGE_MAGIC_PEEK_BYTES, size + 1),
			);
		} catch (error) {
			console.error("[vocab-teacher] image upload stream failed", { error });
			return c.json({ error: "upload failed" }, 500);
		}
		if (
			(peeked.ended && peeked.readBytes !== size) ||
			peeked.readBytes > size
		) {
			await peeked.abort("size mismatch");
			return c.json(
				{ error: "size mismatch", code: VOCAB_ERROR_CODES.INVALID_IMAGE },
				400,
			);
		}
		if (!matchesVocabImageMagic(contentType, peeked.head)) {
			await peeked.abort("unsupported image type");
			return c.json(
				{
					error: "unsupported image type",
					code: VOCAB_ERROR_CODES.INVALID_IMAGE,
				},
				415,
			);
		}

		const oldKey = wordRow.imageKey;
		const newKey = `vocab-img/${ctx.orgId}/${wordId}/${crypto.randomUUID()}`;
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
					{ error: "size mismatch", code: VOCAB_ERROR_CODES.INVALID_IMAGE },
					400,
				);
			}
			throw error;
		}

		let updated: { id: string }[];
		try {
			updated = await db
				.update(vocabWord)
				.set({
					imageKey: newKey,
					imageUrl: null,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(vocabWord.id, wordId),
						oldKey === null
							? isNull(vocabWord.imageKey)
							: eq(vocabWord.imageKey, oldKey),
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
				{ error: "image changed", code: VOCAB_ERROR_CODES.INVALID_IMAGE },
				409,
			);
		}

		if (oldKey) {
			await deleteUnreferencedVocabMediaKeys(db, store, {
				imageKeys: [oldKey],
			});
		}

		return c.json({ id: wordId, imageKey: newKey });
	});

	routes.get("/words/:wordId/image", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const wordId = c.req.param("wordId");
		const db = deps.getDb();

		const [row] = await db
			.select({
				word: vocabWord.word,
				imageKey: vocabWord.imageKey,
				imageUrl: vocabWord.imageUrl,
			})
			.from(vocabWord)
			.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
			.where(and(eq(vocabWord.id, wordId), eq(vocabDeck.orgId, ctx.orgId)))
			.limit(1);

		if (!row) {
			return c.json(
				{ error: "image not found", code: VOCAB_ERROR_CODES.IMAGE_NOT_FOUND },
				404,
			);
		}

		const versionParam = c.req.query("v");

		if (row.imageKey !== null && row.imageKey.trim().length > 0) {
			const store = deps.getMediaStore?.();
			if (!store) {
				return c.json({ error: "media storage unavailable" }, 503);
			}
			const object = await store.get(row.imageKey);
			if (!object) {
				return c.json(
					{ error: "image not found", code: VOCAB_ERROR_CODES.IMAGE_NOT_FOUND },
					404,
				);
			}
			const ext =
				object.contentType === "image/jpeg"
					? "jpg"
					: object.contentType === "image/webp"
						? "webp"
						: "png";
			const trimmedKey = row.imageKey.trim();
			const cacheControl =
				versionParam === trimmedKey
					? "private, max-age=86400, immutable"
					: "private, no-store";
			return mediaObjectResponse(
				object,
				{
					mediaType: object.contentType,
					mediaName: `${row.word}.${ext}`,
				},
				{ cacheControl },
			);
		}

		if (row.imageUrl !== null && row.imageUrl.trim().length > 0) {
			const trimmedUrl = row.imageUrl.trim();
			const cacheControl =
				versionParam === trimmedUrl
					? "private, max-age=86400"
					: "private, no-store";
			return proxyAllowedLibraryMedia({
				url: row.imageUrl,
				kind: "image",
				notFoundCode: VOCAB_ERROR_CODES.IMAGE_NOT_FOUND,
				cacheControl,
			});
		}

		return c.json(
			{ error: "image not found", code: VOCAB_ERROR_CODES.IMAGE_NOT_FOUND },
			404,
		);
	});

	routes.delete("/words/:wordId/image", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const wordId = c.req.param("wordId");
		const db = deps.getDb();

		const [row] = await db
			.select({
				id: vocabWord.id,
				imageKey: vocabWord.imageKey,
			})
			.from(vocabWord)
			.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
			.where(and(eq(vocabWord.id, wordId), eq(vocabDeck.orgId, ctx.orgId)))
			.limit(1);

		if (!row) {
			return c.json(
				{ error: "word not found", code: VOCAB_ERROR_CODES.WORD_NOT_FOUND },
				404,
			);
		}

		await db
			.update(vocabWord)
			.set({
				imageKey: null,
				imageUrl: null,
				updatedAt: new Date(),
			})
			.where(eq(vocabWord.id, wordId));

		if (row.imageKey) {
			await deleteUnreferencedVocabMediaKeys(db, deps.getMediaStore?.(), {
				imageKeys: [row.imageKey],
			});
		}

		return c.json({ id: wordId, imageKey: null, imageUrl: null });
	});

	/**
	 * POST /words/:wordId/image/generate — sinh ảnh minh họa từ vựng bằng GLM Image API (#1171),
	 * tải về ngay, kiểm tra magic bytes + giới hạn ≤ 5 MB, lưu R2 `vocab-img/{orgId}/{wordId}/{uuid}`
	 * và dọn key cũ theo ref-count.
	 */
	routes.post("/words/:wordId/image/generate", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const wordId = c.req.param("wordId");

		let rawBody: unknown = {};
		try {
			const text = await c.req.text();
			rawBody = text.trim().length > 0 ? JSON.parse(text) : {};
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		const parsedBody = vocabWordImageGenerateSchema.safeParse(rawBody);
		if (!parsedBody.success) {
			return c.json({ error: "invalid body" }, 400);
		}

		const store = deps.getMediaStore?.();
		if (!store) {
			return c.json({ error: "media storage unavailable" }, 503);
		}
		const generator = deps.getVocabImageGenerator?.();
		if (!generator) {
			return c.json(
				{
					error: "image generation unavailable",
					code: VOCAB_ERROR_CODES.IMAGE_GEN_DISABLED,
				},
				503,
			);
		}

		const db = deps.getDb();
		const [wordRow] = await db
			.select({
				id: vocabWord.id,
				word: vocabWord.word,
				entryType: vocabWord.entryType,
				pos: vocabWord.pos,
				translation: vocabWord.translation,
				example: vocabWord.example,
				imageKey: vocabWord.imageKey,
				imageUrl: vocabWord.imageUrl,
				topic: vocabDeck.topic,
			})
			.from(vocabWord)
			.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
			.where(and(eq(vocabWord.id, wordId), eq(vocabDeck.orgId, ctx.orgId)))
			.limit(1);

		if (!wordRow) {
			return c.json(
				{ error: "word not found", code: VOCAB_ERROR_CODES.WORD_NOT_FOUND },
				404,
			);
		}

		const hasExistingImage =
			(wordRow.imageKey !== null && wordRow.imageKey.trim().length > 0) ||
			(wordRow.imageUrl !== null && wordRow.imageUrl.trim().length > 0);
		if (!parsedBody.data.force && hasExistingImage) {
			return c.json(
				{
					error: "image already exists",
					code: VOCAB_ERROR_CODES.IMAGE_ALREADY_EXISTS,
				},
				409,
			);
		}

		let generated: Awaited<ReturnType<VocabImageGenerator["generate"]>>;
		try {
			generated = await generator.generate(
				{
					word: wordRow.word,
					entryType: wordRow.entryType,
					pos: wordRow.pos,
					translation: wordRow.translation,
					example: wordRow.example,
					topic: wordRow.topic,
				},
				c.req.raw.signal,
			);
		} catch (error) {
			const rawErrMsg = error instanceof Error ? error.message : String(error);
			console.error("[vocab-teacher] vocab image generation failed", {
				wordId,
				code: error instanceof GlmVocabImageError ? error.code : "UNKNOWN",
				status: error instanceof GlmVocabImageError ? error.status : undefined,
				message: redactUrlQuery(rawErrMsg).slice(0, 300),
			});
			if (error instanceof GlmVocabImageError) {
				const status =
					error.code === VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED
						? 429
						: error.code === VOCAB_ERROR_CODES.IMAGE_GEN_CONTENT_BLOCKED
							? 422
							: error.code === VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT
								? 504
								: error.code === VOCAB_ERROR_CODES.IMAGE_GEN_DISABLED
									? 503
									: 502;
				return c.json({ error: error.message, code: error.code }, status);
			}
			return c.json(
				{
					error: "image generation failed",
					code: VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				},
				502,
			);
		}

		const { bytes, contentType } = generated;
		if (
			bytes.byteLength === 0 ||
			bytes.byteLength > VOCAB_IMAGE_MAX_BYTES ||
			!matchesVocabImageMagic(
				contentType,
				bytes.subarray(0, Math.min(64, bytes.byteLength)),
			)
		) {
			return c.json(
				{
					error: "generated image is invalid",
					code: VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				},
				502,
			);
		}

		const oldKey = wordRow.imageKey;
		const oldUrl = wordRow.imageUrl;
		const newKey = `vocab-img/${ctx.orgId}/${wordId}/${crypto.randomUUID()}`;
		const discardNew = async () => {
			await store.delete(newKey).catch(() => undefined);
		};

		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(bytes);
				controller.close();
			},
		});

		try {
			await store.put(newKey, stream, {
				contentType,
				size: bytes.byteLength,
			});
		} catch (error) {
			await discardNew();
			throw error;
		}

		let updated: { id: string }[];
		try {
			updated = await db
				.update(vocabWord)
				.set({
					imageKey: newKey,
					imageUrl: null,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(vocabWord.id, wordId),
						oldKey === null
							? isNull(vocabWord.imageKey)
							: eq(vocabWord.imageKey, oldKey),
						oldUrl === null
							? isNull(vocabWord.imageUrl)
							: eq(vocabWord.imageUrl, oldUrl),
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
				{
					error: "image changed concurrently",
					code: VOCAB_ERROR_CODES.IMAGE_ALREADY_EXISTS,
				},
				409,
			);
		}

		if (oldKey) {
			await deleteUnreferencedVocabMediaKeys(db, store, {
				imageKeys: [oldKey],
			});
		}

		return c.json({ id: wordId, imageKey: newKey });
	});

	return routes;
}
