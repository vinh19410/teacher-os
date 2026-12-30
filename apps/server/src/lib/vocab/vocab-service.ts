import {
	deserializeVocabParaphrasePairs,
	deserializeVocabSynonyms,
	normalizeVocabGroupName,
	RESERVED_LIBRARY_ID_PREFIX_REGEX,
	serializeVocabParaphrasePairs,
	serializeVocabSynonyms,
	VOCAB_CSV_IMPORT_MAX_DECKS,
	VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST,
	VOCAB_DECK_BULK_DELETE_MAX,
	VOCAB_DECK_BULK_GROUP_MAX,
	VOCAB_ERROR_CODES,
	type VocabDeckBulkDeleteResponse,
	type VocabDeckBulkGroupResponse,
	type VocabDeckCsvImportItem,
	type VocabEntryType,
	type VocabParaphrasePair,
	type VocabTeacherWord,
	type VocabWordImportItem,
	type VocabWordUpsertInput,
} from "@teacher-os/api/contracts";
import {
	classTable,
	vocabCard,
	vocabDeck,
	vocabGroup,
	vocabSuggestion,
	vocabWord,
} from "@teacher-os/db/schema/index";
import {
	and,
	asc,
	count,
	desc,
	eq,
	inArray,
	isNotNull,
	isNull,
	notLike,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../../app";
import { deletedContentOwnerCleanup } from "../access/content-ownership";
import type { MediaStore } from "../media-store";
import {
	buildVocabWordUpdateAutoAudioTask,
	dispatchVocabAutoAudio,
	type VocabAutoAudioDeps,
	type VocabAutoAudioTask,
} from "./auto-audio";
import { deleteUnreferencedVocabMediaKeys } from "./vocab-media";

/**
 * Giới hạn số dòng `vocab_word` mỗi câu INSERT (5 * 17 = 85 < 100 biến bind của D1).
 */
export const MAX_WORD_INSERT_CHUNK = 5;

/**
 * Giới hạn số ID mỗi query `IN (...)` trên D1 (< 100 biến bind của D1).
 */
export const MAX_DECK_QUERY_CHUNK = 50;

export type VocabServiceFailure = {
	ok: false;
	status: 400 | 404 | 409 | 500;
	error: string;
	code?: string;
};

export type VocabServiceSuccess<T> = { ok: true; data: T };

export type VocabServiceResult<T> =
	| VocabServiceSuccess<T>
	| VocabServiceFailure;

export interface VocabGroupSummary {
	id: string;
	name: string;
	deckCount: number;
	createdAt: string;
}

export interface VocabDeckSummary {
	id: string;
	title: string;
	groupId: string | null;
	groupName: string | null;
	lessonNumber: number | null;
	topic: string | null;
	lang: string;
	wordCount: number;
	sourceLibraryDeckId: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface VocabDeckWordView {
	id: string;
	word: string;
	entryType: VocabEntryType;
	ipa: string | null;
	pos: string | null;
	translation: string;
	example: string | null;
	synonyms: string[];
	paraphrasePairs: VocabParaphrasePair[];
	sortOrder: number;
	hasAudio: boolean;
	hasImage: boolean;
}

export interface VocabDeckDetailResult {
	deck: VocabDeckSummary;
	words: VocabDeckWordView[];
	totalWords: number;
	hasMoreWords: boolean;
	nextWordOffset?: number;
}

export interface VocabImportedDeckSummary {
	id: string;
	title: string;
	lessonNumber: number | null;
	topic: string | null;
	lang: string;
	wordCount: number;
}

export interface VocabImportResult {
	id: string;
	deckIds: string[];
	importedDecks: number;
	importedWords: number;
	decks: VocabImportedDeckSummary[];
	duplicateTitles: string[];
}

export interface VocabAppendResult {
	id: string;
	title: string;
	deckIds: string[];
	importedDecks: number;
	importedWords: number;
	totalWords: number;
}

export interface VocabDeckUpdateResult {
	id: string;
	title: string;
	groupId: string | null;
	groupName: string | null;
	lessonNumber: number | null;
	topic: string | null;
	lang: string;
}

export interface VocabBankWordUpsertResult {
	id: string;
	deckId: string;
	created: boolean;
	word: string;
	entryType: VocabEntryType;
	ipa: string | null;
	pos: string | null;
	translation: string;
	example: string | null;
	synonyms: string[];
	paraphrasePairs: VocabParaphrasePair[];
	sortOrder: number;
	hasAudio: boolean;
	hasImage: boolean;
}

interface OrgDeckRow {
	id: string;
	orgId: string;
	classId: string | null;
	groupId: string | null;
	title: string;
	lessonNumber: number | null;
	topic: string | null;
	lang: string;
	sourceLibraryDeckId: string | null;
	createdAt: Date;
	updatedAt: Date;
}

export function normalizeOptionalText(
	value: string | null | undefined,
): string | null {
	const trimmed = value?.trim();
	return trimmed && trimmed.length > 0 ? trimmed : null;
}

/**
 * Nhận diện lỗi trùng tên nhóm (UNIQUE trên `(org_id, normalized_name)`)
 * khi đua request đồng thời trên cả D1 lẫn libsql.
 */
export function isGroupNameUniqueError(err: unknown): boolean {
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

export function chunkItems<T>(items: readonly T[], chunkSize: number): T[][] {
	if (items.length === 0) return [];
	const chunks: T[][] = [];
	for (let i = 0; i < items.length; i += chunkSize) {
		chunks.push(items.slice(i, i + chunkSize));
	}
	return chunks;
}

function escapeLike(value: string): string {
	return value.replace(/[\\%_]/g, "\\$&");
}

function toIsoString(value: Date | number): string {
	return value instanceof Date
		? value.toISOString()
		: new Date(value).toISOString();
}

function toEntryType(raw: string): VocabEntryType {
	return raw === "chunk" ? "chunk" : "word";
}

function clampPagination(opts: {
	limit: number;
	offset: number;
	maxLimit: number;
	defaultLimit: number;
}) {
	const limit = Number.isFinite(opts.limit)
		? Math.min(opts.maxLimit, Math.max(1, Math.trunc(opts.limit)))
		: opts.defaultLimit;
	const offset = Number.isFinite(opts.offset)
		? Math.max(0, Math.trunc(opts.offset))
		: 0;
	return { limit, offset };
}

export async function requireOrgGroup(
	db: Db,
	orgId: string,
	groupId: string,
): Promise<VocabServiceResult<{ id: string; name: string }>> {
	const [group] = await db
		.select({ id: vocabGroup.id, name: vocabGroup.name })
		.from(vocabGroup)
		.where(and(eq(vocabGroup.id, groupId), eq(vocabGroup.orgId, orgId)))
		.limit(1);
	if (!group) {
		return {
			ok: false,
			status: 404,
			error: "group not found",
			code: VOCAB_ERROR_CODES.GROUP_NOT_FOUND,
		};
	}
	return { ok: true, data: group };
}

export async function requireOrgDeck(
	db: Db,
	orgId: string,
	deckId: string,
	opts?: { bankOnly?: boolean },
): Promise<VocabServiceResult<OrgDeckRow>> {
	const conditions: SQL[] = [
		eq(vocabDeck.id, deckId),
		eq(vocabDeck.orgId, orgId),
	];
	if (opts?.bankOnly) {
		conditions.push(isNull(vocabDeck.classId));
	}
	const [deck] = await db
		.select({
			id: vocabDeck.id,
			orgId: vocabDeck.orgId,
			classId: vocabDeck.classId,
			groupId: vocabDeck.groupId,
			title: vocabDeck.title,
			lessonNumber: vocabDeck.lessonNumber,
			topic: vocabDeck.topic,
			lang: vocabDeck.lang,
			sourceLibraryDeckId: vocabDeck.sourceLibraryDeckId,
			createdAt: vocabDeck.createdAt,
			updatedAt: vocabDeck.updatedAt,
		})
		.from(vocabDeck)
		.where(and(...conditions))
		.limit(1);
	if (!deck) {
		return {
			ok: false,
			status: 404,
			error: "deck not found",
			code: VOCAB_ERROR_CODES.DECK_NOT_FOUND,
		};
	}
	return { ok: true, data: deck };
}

export async function listVocabGroups(
	db: Db,
	orgId: string,
	opts?: { bankOnly?: boolean; limit?: number; offset?: number },
): Promise<{
	groups: VocabGroupSummary[];
	total: number;
	hasMore: boolean;
	nextOffset?: number;
}> {
	const { limit, offset } = clampPagination({
		limit: opts?.limit ?? 50,
		offset: opts?.offset ?? 0,
		maxLimit: 50,
		defaultLimit: 50,
	});

	const [countRows, rows] = await db.batch([
		db
			.select({ total: count() })
			.from(vocabGroup)
			.where(eq(vocabGroup.orgId, orgId)),
		db
			.select({
				id: vocabGroup.id,
				name: vocabGroup.name,
				createdAt: vocabGroup.createdAt,
			})
			.from(vocabGroup)
			.where(eq(vocabGroup.orgId, orgId))
			.orderBy(asc(vocabGroup.createdAt), asc(vocabGroup.id))
			.limit(limit)
			.offset(offset),
	]);

	const total = Number(countRows[0]?.total ?? 0);
	const countByGroup = new Map<string, number>();
	if (rows.length > 0) {
		const pageGroupIds = rows.map((r) => r.id);
		for (const chunk of chunkItems(pageGroupIds, MAX_DECK_QUERY_CHUNK)) {
			const deckCountConditions: SQL[] = [
				eq(vocabDeck.orgId, orgId),
				isNotNull(vocabDeck.groupId),
				inArray(vocabDeck.groupId, chunk),
			];
			if (opts?.bankOnly) {
				deckCountConditions.push(isNull(vocabDeck.classId));
			}
			const deckCounts = await db
				.select({
					groupId: vocabDeck.groupId,
					total: count(),
				})
				.from(vocabDeck)
				.where(and(...deckCountConditions))
				.groupBy(vocabDeck.groupId);
			for (const row of deckCounts) {
				if (row.groupId) {
					countByGroup.set(row.groupId, Number(row.total));
				}
			}
		}
	}

	const groups: VocabGroupSummary[] = rows.map((row) => ({
		id: row.id,
		name: row.name,
		deckCount: countByGroup.get(row.id) ?? 0,
		createdAt: toIsoString(row.createdAt),
	}));
	const hasMore = offset + groups.length < total;
	return {
		groups,
		total,
		hasMore,
		...(hasMore ? { nextOffset: offset + groups.length } : {}),
	};
}

export async function createVocabGroup(
	db: Db,
	orgId: string,
	input: { id?: string; name: string },
	now: Date = new Date(),
): Promise<VocabServiceResult<{ id: string }>> {
	const normalizedName = normalizeVocabGroupName(input.name);
	const [existing] = await db
		.select({ id: vocabGroup.id })
		.from(vocabGroup)
		.where(
			and(
				eq(vocabGroup.orgId, orgId),
				eq(vocabGroup.normalizedName, normalizedName),
			),
		)
		.limit(1);
	if (existing) {
		return {
			ok: false,
			status: 409,
			error: "group name already exists",
			code: VOCAB_ERROR_CODES.GROUP_NAME_EXISTS,
		};
	}

	const id = input.id ?? crypto.randomUUID();
	let created: { id: string } | undefined;
	try {
		const [row] = await db
			.insert(vocabGroup)
			.values({
				id,
				orgId,
				name: input.name,
				normalizedName,
				createdAt: now,
				updatedAt: now,
			})
			.returning({ id: vocabGroup.id });
		created = row;
	} catch (err) {
		if (isGroupNameUniqueError(err)) {
			return {
				ok: false,
				status: 409,
				error: "group name already exists",
				code: VOCAB_ERROR_CODES.GROUP_NAME_EXISTS,
			};
		}
		throw err;
	}

	if (!created) {
		return { ok: false, status: 500, error: "group write conflict" };
	}
	return { ok: true, data: created };
}

export async function findOrCreateVocabGroupByName(
	db: Db,
	orgId: string,
	rawName: string,
	now: Date = new Date(),
): Promise<VocabServiceResult<{ id: string; name: string; created: boolean }>> {
	const name = rawName.trim();
	if (name.length === 0 || name.length > 100) {
		return {
			ok: false,
			status: 400,
			error: "group name must be between 1 and 100 characters",
		};
	}

	const normalizedName = normalizeVocabGroupName(name);
	const [existing] = await db
		.select({ id: vocabGroup.id, name: vocabGroup.name })
		.from(vocabGroup)
		.where(
			and(
				eq(vocabGroup.orgId, orgId),
				eq(vocabGroup.normalizedName, normalizedName),
			),
		)
		.limit(1);
	if (existing) {
		return {
			ok: true,
			data: { id: existing.id, name: existing.name, created: false },
		};
	}

	try {
		const inserted = await db
			.insert(vocabGroup)
			.values({
				id: crypto.randomUUID(),
				orgId,
				name,
				normalizedName,
				createdAt: now,
				updatedAt: now,
			})
			.onConflictDoNothing({
				target: [vocabGroup.orgId, vocabGroup.normalizedName],
			})
			.returning({ id: vocabGroup.id, name: vocabGroup.name });

		if (inserted[0]) {
			return {
				ok: true,
				data: { id: inserted[0].id, name: inserted[0].name, created: true },
			};
		}
	} catch (err) {
		if (!isGroupNameUniqueError(err)) {
			throw err;
		}
	}

	const [raced] = await db
		.select({ id: vocabGroup.id, name: vocabGroup.name })
		.from(vocabGroup)
		.where(
			and(
				eq(vocabGroup.orgId, orgId),
				eq(vocabGroup.normalizedName, normalizedName),
			),
		)
		.limit(1);
	if (!raced) {
		return { ok: false, status: 500, error: "group write conflict" };
	}
	return {
		ok: true,
		data: { id: raced.id, name: raced.name, created: false },
	};
}

export async function getVocabDeckWords(
	db: Db,
	orgId: string,
	deckId: string,
	opts?: { bankOnly?: boolean },
): Promise<VocabServiceResult<VocabTeacherWord[]>> {
	const deckCheck = await requireOrgDeck(db, orgId, deckId, opts);
	if (!deckCheck.ok) return deckCheck;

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
			imageKey: vocabWord.imageKey,
			imageUrl: vocabWord.imageUrl,
			synonyms: vocabWord.synonyms,
			paraphrasePairs: vocabWord.paraphrasePairs,
			sortOrder: vocabWord.sortOrder,
		})
		.from(vocabWord)
		.where(eq(vocabWord.deckId, deckId))
		.orderBy(
			asc(vocabWord.sortOrder),
			asc(vocabWord.createdAt),
			asc(vocabWord.id),
		);

	return {
		ok: true,
		data: words.map((w) => ({
			id: w.id,
			deckId: w.deckId,
			word: w.word,
			entryType: toEntryType(w.entryType),
			ipa: w.ipa ?? null,
			pos: w.pos ?? null,
			translation: w.translation,
			example: w.example ?? null,
			audioKey: w.audioKey ?? null,
			audioUrl: w.audioUrl ?? null,
			imageKey: w.imageKey ?? null,
			imageUrl: w.imageUrl ?? null,
			synonyms: deserializeVocabSynonyms(w.synonyms),
			paraphrasePairs: deserializeVocabParaphrasePairs(w.paraphrasePairs),
			sortOrder: w.sortOrder,
		})),
	};
}

export async function listVocabDecks(
	db: Db,
	orgId: string,
	opts: {
		bankOnly?: boolean;
		groupId?: string;
		ungrouped?: boolean;
		query?: string;
		limit: number;
		offset: number;
	},
): Promise<
	VocabServiceResult<{
		items: VocabDeckSummary[];
		total: number;
		hasMore: boolean;
		nextOffset?: number;
	}>
> {
	if (opts.groupId !== undefined && opts.ungrouped === true) {
		return {
			ok: false,
			status: 400,
			error: "cannot specify both group_id and ungrouped=true",
		};
	}

	if (opts.groupId !== undefined) {
		const groupCheck = await requireOrgGroup(db, orgId, opts.groupId);
		if (!groupCheck.ok) return groupCheck;
	}

	const { limit, offset } = clampPagination({
		limit: opts.limit,
		offset: opts.offset,
		maxLimit: MAX_DECK_QUERY_CHUNK,
		defaultLimit: 20,
	});

	const conditions: SQL[] = [eq(vocabDeck.orgId, orgId)];
	if (opts.bankOnly) {
		conditions.push(isNull(vocabDeck.classId));
	}
	if (opts.groupId !== undefined) {
		conditions.push(eq(vocabDeck.groupId, opts.groupId));
	} else if (opts.ungrouped) {
		conditions.push(isNull(vocabDeck.groupId));
	}

	const trimmedQuery = opts.query?.trim() ?? "";
	const isNonAscii =
		trimmedQuery.length > 0 && /[^\x20-\x7e]/.test(trimmedQuery);

	let pageRows: OrgDeckRow[];
	let total: number;

	if (isNonAscii) {
		// SQLite lower() chỉ fold ASCII — đọc metadata để lọc chuẩn NFC tiếng Việt (Đ/đ, dấu thanh).
		const allCandidates = await db
			.select({
				id: vocabDeck.id,
				orgId: vocabDeck.orgId,
				classId: vocabDeck.classId,
				groupId: vocabDeck.groupId,
				title: vocabDeck.title,
				lessonNumber: vocabDeck.lessonNumber,
				topic: vocabDeck.topic,
				lang: vocabDeck.lang,
				sourceLibraryDeckId: vocabDeck.sourceLibraryDeckId,
				createdAt: vocabDeck.createdAt,
				updatedAt: vocabDeck.updatedAt,
			})
			.from(vocabDeck)
			.where(and(...conditions))
			.orderBy(desc(vocabDeck.createdAt), desc(vocabDeck.id));

		const normQ = normalizeVocabGroupName(trimmedQuery);
		const filtered = allCandidates.filter(
			(row) =>
				normalizeVocabGroupName(row.title).includes(normQ) ||
				normalizeVocabGroupName(row.topic ?? "").includes(normQ),
		);
		total = filtered.length;
		pageRows = filtered.slice(offset, offset + limit);
	} else {
		if (trimmedQuery.length > 0) {
			const pattern = `%${escapeLike(trimmedQuery.toLowerCase())}%`;
			conditions.push(
				sql`(
					lower(${vocabDeck.title}) LIKE ${pattern} ESCAPE '\\'
					OR lower(coalesce(${vocabDeck.topic}, '')) LIKE ${pattern} ESCAPE '\\'
				)`,
			);
		}
		const whereClause = and(...conditions);
		const [countRows, sliced] = await db.batch([
			db.select({ total: count() }).from(vocabDeck).where(whereClause),
			db
				.select({
					id: vocabDeck.id,
					orgId: vocabDeck.orgId,
					classId: vocabDeck.classId,
					groupId: vocabDeck.groupId,
					title: vocabDeck.title,
					lessonNumber: vocabDeck.lessonNumber,
					topic: vocabDeck.topic,
					lang: vocabDeck.lang,
					sourceLibraryDeckId: vocabDeck.sourceLibraryDeckId,
					createdAt: vocabDeck.createdAt,
					updatedAt: vocabDeck.updatedAt,
				})
				.from(vocabDeck)
				.where(whereClause)
				.orderBy(desc(vocabDeck.createdAt), desc(vocabDeck.id))
				.limit(limit)
				.offset(offset),
		]);
		total = Number(countRows[0]?.total ?? 0);
		pageRows = sliced;
	}

	const wordCountByDeck = new Map<string, number>();
	const groupNameById = new Map<string, string>();
	if (pageRows.length > 0) {
		const pageIds = pageRows.map((d) => d.id);
		for (const chunk of chunkItems(pageIds, MAX_DECK_QUERY_CHUNK)) {
			const counts = await db
				.select({
					deckId: vocabWord.deckId,
					total: count(),
				})
				.from(vocabWord)
				.where(inArray(vocabWord.deckId, chunk))
				.groupBy(vocabWord.deckId);
			for (const row of counts) {
				wordCountByDeck.set(row.deckId, Number(row.total));
			}
		}

		const groupIds = [
			...new Set(
				pageRows
					.map((d) => d.groupId)
					.filter((id): id is string => id !== null),
			),
		];
		for (const chunk of chunkItems(groupIds, MAX_DECK_QUERY_CHUNK)) {
			const groups = await db
				.select({ id: vocabGroup.id, name: vocabGroup.name })
				.from(vocabGroup)
				.where(and(eq(vocabGroup.orgId, orgId), inArray(vocabGroup.id, chunk)));
			for (const g of groups) {
				groupNameById.set(g.id, g.name);
			}
		}
	}

	const items: VocabDeckSummary[] = pageRows.map((row) => ({
		id: row.id,
		title: row.title,
		groupId: row.groupId ?? null,
		groupName: row.groupId ? (groupNameById.get(row.groupId) ?? null) : null,
		lessonNumber: row.lessonNumber ?? null,
		topic: row.topic ?? null,
		lang: row.lang,
		wordCount: wordCountByDeck.get(row.id) ?? 0,
		sourceLibraryDeckId: row.sourceLibraryDeckId ?? null,
		createdAt: toIsoString(row.createdAt),
		updatedAt: toIsoString(row.updatedAt),
	}));

	const hasMore = offset + items.length < total;
	return {
		ok: true,
		data: {
			items,
			total,
			hasMore,
			...(hasMore ? { nextOffset: offset + items.length } : {}),
		},
	};
}

export async function getVocabDeckDetail(
	db: Db,
	orgId: string,
	deckId: string,
	opts: { bankOnly?: boolean; wordLimit: number; wordOffset: number },
): Promise<VocabServiceResult<VocabDeckDetailResult>> {
	const deckCheck = await requireOrgDeck(db, orgId, deckId, {
		bankOnly: opts.bankOnly,
	});
	if (!deckCheck.ok) return deckCheck;
	const deck = deckCheck.data;

	const { limit, offset } = clampPagination({
		limit: opts.wordLimit,
		offset: opts.wordOffset,
		maxLimit: 100,
		defaultLimit: 50,
	});

	const [countRows, wordRows, groupRows] = await Promise.all([
		db
			.select({ total: count() })
			.from(vocabWord)
			.where(eq(vocabWord.deckId, deck.id)),
		db
			.select({
				id: vocabWord.id,
				word: vocabWord.word,
				entryType: vocabWord.entryType,
				ipa: vocabWord.ipa,
				pos: vocabWord.pos,
				translation: vocabWord.translation,
				example: vocabWord.example,
				audioKey: vocabWord.audioKey,
				audioUrl: vocabWord.audioUrl,
				imageKey: vocabWord.imageKey,
				imageUrl: vocabWord.imageUrl,
				synonyms: vocabWord.synonyms,
				paraphrasePairs: vocabWord.paraphrasePairs,
				sortOrder: vocabWord.sortOrder,
			})
			.from(vocabWord)
			.where(eq(vocabWord.deckId, deck.id))
			.orderBy(
				asc(vocabWord.sortOrder),
				asc(vocabWord.createdAt),
				asc(vocabWord.id),
			)
			.limit(limit)
			.offset(offset),
		deck.groupId
			? db
					.select({ name: vocabGroup.name })
					.from(vocabGroup)
					.where(
						and(eq(vocabGroup.id, deck.groupId), eq(vocabGroup.orgId, orgId)),
					)
					.limit(1)
			: Promise.resolve([]),
	]);

	const totalWords = Number(countRows[0]?.total ?? 0);
	const words: VocabDeckWordView[] = wordRows.map((w) => ({
		id: w.id,
		word: w.word,
		entryType: toEntryType(w.entryType),
		ipa: w.ipa ?? null,
		pos: w.pos ?? null,
		translation: w.translation,
		example: w.example ?? null,
		synonyms: deserializeVocabSynonyms(w.synonyms),
		paraphrasePairs: deserializeVocabParaphrasePairs(w.paraphrasePairs),
		sortOrder: w.sortOrder,
		hasAudio: Boolean(w.audioKey || w.audioUrl),
		hasImage: Boolean(w.imageKey || w.imageUrl),
	}));
	const hasMoreWords = offset + words.length < totalWords;

	return {
		ok: true,
		data: {
			deck: {
				id: deck.id,
				title: deck.title,
				groupId: deck.groupId ?? null,
				groupName: groupRows[0]?.name ?? null,
				lessonNumber: deck.lessonNumber ?? null,
				topic: deck.topic ?? null,
				lang: deck.lang,
				wordCount: totalWords,
				sourceLibraryDeckId: deck.sourceLibraryDeckId ?? null,
				createdAt: toIsoString(deck.createdAt),
				updatedAt: toIsoString(deck.updatedAt),
			},
			words,
			totalWords,
			hasMoreWords,
			...(hasMoreWords ? { nextWordOffset: offset + words.length } : {}),
		},
	};
}

export async function importVocabDecks(
	db: Db,
	orgId: string,
	input: {
		classId: string | null;
		groupId?: string | null;
		decks: VocabDeckCsvImportItem[];
	},
	opts?: {
		detectDuplicateTitles?: boolean;
		now?: Date;
		autoAudio?: VocabAutoAudioDeps;
	},
): Promise<VocabServiceResult<VocabImportResult>> {
	if (
		input.decks.length === 0 ||
		input.decks.length > VOCAB_CSV_IMPORT_MAX_DECKS
	) {
		return {
			ok: false,
			status: 400,
			error: `decks must contain between 1 and ${VOCAB_CSV_IMPORT_MAX_DECKS} items`,
		};
	}

	let totalWordsRequested = 0;
	for (const deck of input.decks) {
		if (deck.words.length === 0) {
			return {
				ok: false,
				status: 400,
				error: `deck "${deck.title}" must contain at least 1 word`,
			};
		}
		totalWordsRequested += deck.words.length;
	}
	if (totalWordsRequested > VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST) {
		return {
			ok: false,
			status: 400,
			error: `total imported words must not exceed ${VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST}`,
		};
	}

	if (input.classId !== null) {
		const [cls] = await db
			.select({ id: classTable.id })
			.from(classTable)
			.where(and(eq(classTable.id, input.classId), eq(classTable.orgId, orgId)))
			.limit(1);
		if (!cls) {
			return { ok: false, status: 404, error: "class not found" };
		}
	}

	const effectiveGroupId = input.groupId ?? null;
	if (typeof effectiveGroupId === "string") {
		const groupCheck = await requireOrgGroup(db, orgId, effectiveGroupId);
		if (!groupCheck.ok) return groupCheck;
	}

	const duplicateTitles: string[] = [];
	if (opts?.detectDuplicateTitles) {
		const existingDecks = await db
			.select({ title: vocabDeck.title })
			.from(vocabDeck)
			.where(
				and(
					eq(vocabDeck.orgId, orgId),
					input.classId === null
						? isNull(vocabDeck.classId)
						: eq(vocabDeck.classId, input.classId),
					effectiveGroupId === null
						? isNull(vocabDeck.groupId)
						: eq(vocabDeck.groupId, effectiveGroupId),
				),
			);
		const seen = new Set(
			existingDecks.map((row) => normalizeVocabGroupName(row.title)),
		);
		const dupSeen = new Set<string>();
		for (const deckItem of input.decks) {
			const normTitle = normalizeVocabGroupName(deckItem.title);
			if (seen.has(normTitle) && !dupSeen.has(normTitle)) {
				duplicateTitles.push(deckItem.title);
				dupSeen.add(normTitle);
			}
			seen.add(normTitle);
		}
	}

	const baseNowMs = (opts?.now ?? new Date()).getTime();
	const deckIds: string[] = [];
	const createdDecks: VocabImportedDeckSummary[] = [];
	const batchOps: BatchItem<"sqlite">[] = [];
	const autoAudioTasks: VocabAutoAudioTask[] = [];
	let importedWords = 0;

	for (const [deckIdx, deckItem] of input.decks.entries()) {
		const deckId = crypto.randomUUID();
		const deckNow = new Date(baseNowMs + deckIdx);
		const normalizedTopic = normalizeOptionalText(deckItem.topic);
		const lessonNumber = deckItem.lessonNumber ?? null;
		deckIds.push(deckId);
		createdDecks.push({
			id: deckId,
			title: deckItem.title,
			lessonNumber,
			topic: normalizedTopic,
			lang: deckItem.lang,
			wordCount: deckItem.words.length,
		});

		batchOps.push(
			db.insert(vocabDeck).values({
				id: deckId,
				orgId,
				classId: input.classId,
				groupId: effectiveGroupId,
				title: deckItem.title,
				lessonNumber,
				topic: normalizedTopic,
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
			synonyms: serializeVocabSynonyms(item.synonyms),
			paraphrasePairs: serializeVocabParaphrasePairs(item.paraphrasePairs),
			sortOrder: wordIdx,
			createdAt: deckNow,
			updatedAt: deckNow,
		}));

		for (const chunk of chunkItems(wordValues, MAX_WORD_INSERT_CHUNK)) {
			batchOps.push(db.insert(vocabWord).values(chunk));
		}
		for (const w of wordValues) {
			autoAudioTasks.push({
				mode: "fill-missing",
				wordId: w.id,
				word: w.word,
				lang: deckItem.lang,
			});
		}
		importedWords += wordValues.length;
	}

	const [firstBatchOp, ...restBatchOps] = batchOps;
	if (firstBatchOp) {
		await db.batch([firstBatchOp, ...restBatchOps]);
	}
	dispatchVocabAutoAudio(db, orgId, autoAudioTasks, opts?.autoAudio);

	return {
		ok: true,
		data: {
			id: deckIds[0] ?? "",
			deckIds,
			importedDecks: deckIds.length,
			importedWords,
			decks: createdDecks,
			duplicateTitles,
		},
	};
}

export async function appendVocabWords(
	db: Db,
	orgId: string,
	deckId: string,
	words: readonly VocabWordImportItem[],
	opts?: { bankOnly?: boolean; now?: Date; autoAudio?: VocabAutoAudioDeps },
): Promise<VocabServiceResult<VocabAppendResult>> {
	if (
		words.length === 0 ||
		words.length > VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST
	) {
		return {
			ok: false,
			status: 400,
			error: `words must contain between 1 and ${VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST} items`,
		};
	}

	const deckCheck = await requireOrgDeck(db, orgId, deckId, {
		bankOnly: opts?.bankOnly,
	});
	if (!deckCheck.ok) return deckCheck;
	const deck = deckCheck.data;

	const [aggRow] = await db
		.select({
			maxSort: sql<number>`coalesce(max(${vocabWord.sortOrder}), -1)`,
			existingCount: count(),
		})
		.from(vocabWord)
		.where(eq(vocabWord.deckId, deck.id));
	const parsedMaxSort = Number(aggRow?.maxSort ?? -1);
	const startSortOrder = Number.isFinite(parsedMaxSort) ? parsedMaxSort + 1 : 0;
	const existingCount = Number(aggRow?.existingCount ?? 0);

	const now = opts?.now ?? new Date();
	const wordValues = words.map((item, idx) => ({
		id: crypto.randomUUID(),
		deckId: deck.id,
		word: item.word,
		entryType: item.entryType,
		ipa: normalizeOptionalText(item.ipa),
		pos: normalizeOptionalText(item.pos),
		translation: item.translation,
		example: normalizeOptionalText(item.example),
		synonyms: serializeVocabSynonyms(item.synonyms),
		paraphrasePairs: serializeVocabParaphrasePairs(item.paraphrasePairs),
		sortOrder: startSortOrder + idx,
		createdAt: now,
		updatedAt: now,
	}));

	const batchOps: BatchItem<"sqlite">[] = [
		...chunkItems(wordValues, MAX_WORD_INSERT_CHUNK).map((chunk) =>
			db.insert(vocabWord).values(chunk),
		),
		db
			.update(vocabDeck)
			.set({ updatedAt: now })
			.where(and(eq(vocabDeck.id, deck.id), eq(vocabDeck.orgId, orgId))),
	];

	const [firstBatchOp, ...restBatchOps] = batchOps;
	if (firstBatchOp) {
		await db.batch([firstBatchOp, ...restBatchOps]);
	}
	dispatchVocabAutoAudio(
		db,
		orgId,
		wordValues.map((w) => ({
			mode: "fill-missing" as const,
			wordId: w.id,
			word: w.word,
			lang: deck.lang,
		})),
		opts?.autoAudio,
	);

	return {
		ok: true,
		data: {
			id: deck.id,
			title: deck.title,
			deckIds: [deck.id],
			importedDecks: 0,
			importedWords: wordValues.length,
			totalWords: existingCount + wordValues.length,
		},
	};
}

export async function updateVocabDeck(
	db: Db,
	orgId: string,
	input: {
		deckId: string;
		title?: string;
		lessonNumber?: number | null;
		topic?: string | null;
		lang?: string;
		groupId?: string | null;
	},
	opts?: { bankOnly?: boolean; now?: Date },
): Promise<VocabServiceResult<VocabDeckUpdateResult>> {
	const hasAnyPatchField =
		input.title !== undefined ||
		input.lessonNumber !== undefined ||
		input.topic !== undefined ||
		input.lang !== undefined ||
		input.groupId !== undefined;
	if (!hasAnyPatchField) {
		return {
			ok: false,
			status: 400,
			error: "at least one field must be provided to update",
		};
	}

	// Verify target deck BEFORE validating groupId so foreign/class deck probes cannot oracle groupId existence.
	const deckCheck = await requireOrgDeck(db, orgId, input.deckId, {
		bankOnly: opts?.bankOnly,
	});
	if (!deckCheck.ok) return deckCheck;
	const existing = deckCheck.data;

	let resolvedGroupName: string | null = null;
	if (input.groupId !== undefined) {
		if (input.groupId !== null) {
			const groupCheck = await requireOrgGroup(db, orgId, input.groupId);
			if (!groupCheck.ok) return groupCheck;
			resolvedGroupName = groupCheck.data.name;
		}
	} else if (existing.groupId !== null) {
		const [existingGroup] = await db
			.select({ name: vocabGroup.name })
			.from(vocabGroup)
			.where(
				and(eq(vocabGroup.id, existing.groupId), eq(vocabGroup.orgId, orgId)),
			)
			.limit(1);
		resolvedGroupName = existingGroup?.name ?? null;
	}

	const updates: Partial<typeof vocabDeck.$inferInsert> = {
		updatedAt: opts?.now ?? new Date(),
	};
	if (input.title !== undefined) updates.title = input.title;
	if (input.lessonNumber !== undefined)
		updates.lessonNumber = input.lessonNumber;
	if (input.topic !== undefined)
		updates.topic = normalizeOptionalText(input.topic);
	if (input.lang !== undefined) updates.lang = input.lang;
	if (input.groupId !== undefined) updates.groupId = input.groupId;

	const whereConditions: SQL[] = [
		eq(vocabDeck.id, existing.id),
		eq(vocabDeck.orgId, orgId),
	];
	if (opts?.bankOnly) {
		whereConditions.push(isNull(vocabDeck.classId));
	}

	const [updated] = await db
		.update(vocabDeck)
		.set(updates)
		.where(and(...whereConditions))
		.returning({
			id: vocabDeck.id,
			title: vocabDeck.title,
			groupId: vocabDeck.groupId,
			lessonNumber: vocabDeck.lessonNumber,
			topic: vocabDeck.topic,
			lang: vocabDeck.lang,
		});

	if (!updated) {
		return {
			ok: false,
			status: 404,
			error: "deck not found",
			code: VOCAB_ERROR_CODES.DECK_NOT_FOUND,
		};
	}

	return {
		ok: true,
		data: {
			id: updated.id,
			title: updated.title,
			groupId: updated.groupId ?? null,
			groupName: resolvedGroupName,
			lessonNumber: updated.lessonNumber ?? null,
			topic: updated.topic ?? null,
			lang: updated.lang,
		},
	};
}

/**
 * Chuyển hàng loạt tối đa 50 bộ từ vựng trong org sang nhóm đích (hoặc `null` để bỏ phân nhóm).
 * - Kiểm tra quyền sở hữu toàn bộ `deckIds` TRƯỚC khi kiểm tra `groupId` để tránh oracle.
 * - Khi `groupId !== null`, kẹp thêm `EXISTS (SELECT 1 FROM vocab_group ...)` trong `UPDATE`
 *   để chặn TOCTOU khi `PRAGMA foreign_keys = OFF` trên D1/SQLite.
 */
export async function moveVocabDecksToGroup(
	db: Db,
	orgId: string,
	input: {
		deckIds: readonly string[];
		groupId: string | null;
	},
	opts?: { now?: Date },
): Promise<VocabServiceResult<VocabDeckBulkGroupResponse>> {
	const uniqueDeckIds = [
		...new Set(input.deckIds.map((id) => id.trim())),
	].filter((id) => id.length > 0);
	if (
		uniqueDeckIds.length === 0 ||
		uniqueDeckIds.length > VOCAB_DECK_BULK_GROUP_MAX
	) {
		return {
			ok: false,
			status: 400,
			error: "invalid deckIds",
		};
	}

	// Verify target decks BEFORE validating groupId so foreign deck probes cannot oracle groupId existence.
	const existingDecks = await db
		.select({ id: vocabDeck.id })
		.from(vocabDeck)
		.where(
			and(eq(vocabDeck.orgId, orgId), inArray(vocabDeck.id, uniqueDeckIds)),
		);

	if (existingDecks.length !== uniqueDeckIds.length) {
		return {
			ok: false,
			status: 404,
			error: "deck not found",
			code: VOCAB_ERROR_CODES.DECK_NOT_FOUND,
		};
	}

	if (input.groupId !== null) {
		const groupCheck = await requireOrgGroup(db, orgId, input.groupId);
		if (!groupCheck.ok) return groupCheck;
	}

	const now = opts?.now ?? new Date();
	const whereConditions: SQL[] = [
		eq(vocabDeck.orgId, orgId),
		inArray(vocabDeck.id, uniqueDeckIds),
	];
	if (input.groupId !== null) {
		const targetGroupId = input.groupId;
		whereConditions.push(
			sql`EXISTS (SELECT 1 FROM ${vocabGroup} WHERE ${vocabGroup.id} = ${targetGroupId} AND ${vocabGroup.orgId} = ${orgId})`,
		);
	}

	const updatedRows = await db
		.update(vocabDeck)
		.set({
			groupId: input.groupId,
			updatedAt: now,
		})
		.where(and(...whereConditions))
		.returning({ id: vocabDeck.id });

	if (updatedRows.length === 0) {
		if (input.groupId !== null) {
			const groupStillExists = await requireOrgGroup(db, orgId, input.groupId);
			if (!groupStillExists.ok) return groupStillExists;
		}
		return {
			ok: false,
			status: 404,
			error: "deck not found",
			code: VOCAB_ERROR_CODES.DECK_NOT_FOUND,
		};
	}

	return {
		ok: true,
		data: {
			updated: updatedRows.length,
			groupId: input.groupId,
			patch: {
				kind: "vocab-decks-group-moved",
				deckIds: updatedRows.map((r) => r.id),
				groupId: input.groupId,
			},
		},
	};
}

/**
 * Xoá hàng loạt tối đa 50 bộ từ vựng trong org trong 1 `db.batch` tường minh
 * (`vocab_card` trừ `libword-%`, `vocab_suggestion`, `vocab_word`, `vocab_deck`),
 * bảo toàn `vocab_review_log`, bản gốc đã clone/cũ, và dọn media R2 không còn tham chiếu.
 */
export async function deleteVocabDecks(
	db: Db,
	orgId: string,
	input: {
		deckIds: readonly string[];
	},
	deps?: {
		mediaStore?: MediaStore;
		runInBackground?: (promise: Promise<unknown>) => void;
	},
): Promise<VocabServiceResult<VocabDeckBulkDeleteResponse>> {
	const uniqueDeckIds = [
		...new Set(input.deckIds.map((id) => id.trim())),
	].filter((id) => id.length > 0);
	if (
		uniqueDeckIds.length === 0 ||
		uniqueDeckIds.length > VOCAB_DECK_BULK_DELETE_MAX
	) {
		return {
			ok: false,
			status: 400,
			error: "invalid deckIds",
		};
	}

	const existingDecks = await db
		.select({ id: vocabDeck.id })
		.from(vocabDeck)
		.where(
			and(eq(vocabDeck.orgId, orgId), inArray(vocabDeck.id, uniqueDeckIds)),
		);

	if (existingDecks.length !== uniqueDeckIds.length) {
		return {
			ok: false,
			status: 404,
			error: "deck not found",
			code: VOCAB_ERROR_CODES.DECK_NOT_FOUND,
		};
	}

	const mediaWords = await db
		.select({
			audioKey: vocabWord.audioKey,
			imageKey: vocabWord.imageKey,
		})
		.from(vocabWord)
		.where(
			and(
				inArray(vocabWord.deckId, uniqueDeckIds),
				or(isNotNull(vocabWord.audioKey), isNotNull(vocabWord.imageKey)),
			),
		);

	const [, , , deletedDecks] = await db.batch([
		db
			.delete(vocabCard)
			.where(
				and(
					notLike(vocabCard.wordId, "libword-%"),
					inArray(
						vocabCard.wordId,
						db
							.select({ id: vocabWord.id })
							.from(vocabWord)
							.where(inArray(vocabWord.deckId, uniqueDeckIds)),
					),
				),
			),
		db
			.delete(vocabSuggestion)
			.where(
				and(
					eq(vocabSuggestion.orgId, orgId),
					inArray(vocabSuggestion.deckId, uniqueDeckIds),
				),
			),
		db.delete(vocabWord).where(inArray(vocabWord.deckId, uniqueDeckIds)),
		db
			.delete(vocabDeck)
			.where(
				and(eq(vocabDeck.orgId, orgId), inArray(vocabDeck.id, uniqueDeckIds)),
			)
			.returning({ id: vocabDeck.id }),
		deletedContentOwnerCleanup(db, orgId, "vocab_deck", ...uniqueDeckIds),
	]);

	if (deletedDecks.length === 0) {
		return {
			ok: false,
			status: 404,
			error: "deck not found",
			code: VOCAB_ERROR_CODES.DECK_NOT_FOUND,
		};
	}

	if (mediaWords.length > 0 && deps?.mediaStore) {
		const cleanupPromise = deleteUnreferencedVocabMediaKeys(
			db,
			deps.mediaStore,
			{
				audioKeys: mediaWords.map((w) => w.audioKey),
				imageKeys: mediaWords.map((w) => w.imageKey),
			},
		);
		if (deps.runInBackground) {
			deps.runInBackground(cleanupPromise);
		} else {
			await cleanupPromise;
		}
	}

	return {
		ok: true,
		data: {
			deleted: deletedDecks.length,
			patch: {
				kind: "vocab-decks-deleted",
				deckIds: deletedDecks.map((d) => d.id),
			},
		},
	};
}

/**
 * Full-replace word upsert preserving legacy HTTP `POST /words/upsert` behavior.
 */
export async function upsertVocabWordReplace(
	db: Db,
	orgId: string,
	input: VocabWordUpsertInput,
	now: Date = new Date(),
	autoAudio?: VocabAutoAudioDeps,
): Promise<VocabServiceResult<{ id: string; created: boolean }>> {
	const deckCheck = await requireOrgDeck(db, orgId, input.deckId);
	if (!deckCheck.ok) return deckCheck;
	const deck = deckCheck.data;

	if (input.id) {
		const [existing] = await db
			.select({
				id: vocabWord.id,
				word: vocabWord.word,
				audioKey: vocabWord.audioKey,
				audioUrl: vocabWord.audioUrl,
			})
			.from(vocabWord)
			.where(and(eq(vocabWord.id, input.id), eq(vocabWord.deckId, deck.id)))
			.limit(1);

		if (existing) {
			await db
				.update(vocabWord)
				.set({
					word: input.word,
					entryType: input.entryType,
					ipa: normalizeOptionalText(input.ipa),
					pos: normalizeOptionalText(input.pos),
					translation: input.translation,
					example: normalizeOptionalText(input.example),
					synonyms: serializeVocabSynonyms(input.synonyms),
					paraphrasePairs: serializeVocabParaphrasePairs(input.paraphrasePairs),
					sortOrder: input.sortOrder,
					updatedAt: now,
				})
				.where(eq(vocabWord.id, existing.id));
			const task = buildVocabWordUpdateAutoAudioTask(
				existing,
				input.word,
				deck.lang,
			);
			if (task) {
				dispatchVocabAutoAudio(db, orgId, [task], autoAudio);
			}
			return { ok: true, data: { id: existing.id, created: false } };
		}
	}

	const wordId = input.id ?? crypto.randomUUID();
	await db.insert(vocabWord).values({
		id: wordId,
		deckId: deck.id,
		word: input.word,
		entryType: input.entryType,
		ipa: normalizeOptionalText(input.ipa),
		pos: normalizeOptionalText(input.pos),
		translation: input.translation,
		example: normalizeOptionalText(input.example),
		synonyms: serializeVocabSynonyms(input.synonyms),
		paraphrasePairs: serializeVocabParaphrasePairs(input.paraphrasePairs),
		sortOrder: input.sortOrder,
		createdAt: now,
		updatedAt: now,
	});
	dispatchVocabAutoAudio(
		db,
		orgId,
		[{ mode: "fill-missing", wordId, word: input.word, lang: deck.lang }],
		autoAudio,
	);
	return { ok: true, data: { id: wordId, created: true } };
}

/**
 * Bank-only MCP word create/patch:
 * - With `wordId`: requires existing word inside the bank deck, applies partial patch, preserves untouched fields and audio.
 * - Without `wordId`: requires non-empty `word` and `translation`, appends at `max(sortOrder) + 1` unless `sortOrder` is specified.
 */
export async function upsertBankVocabWord(
	db: Db,
	orgId: string,
	input: {
		deckId: string;
		wordId?: string;
		word?: string;
		entryType?: VocabEntryType;
		ipa?: string | null;
		pos?: string | null;
		translation?: string;
		example?: string | null;
		synonyms?: string[];
		paraphrasePairs?: VocabParaphrasePair[];
		sortOrder?: number;
	},
	now: Date = new Date(),
	autoAudio?: VocabAutoAudioDeps,
): Promise<VocabServiceResult<VocabBankWordUpsertResult>> {
	const deckCheck = await requireOrgDeck(db, orgId, input.deckId, {
		bankOnly: true,
	});
	if (!deckCheck.ok) return deckCheck;
	const deck = deckCheck.data;

	if (input.wordId !== undefined) {
		const wordId = input.wordId.trim();
		if (!wordId || RESERVED_LIBRARY_ID_PREFIX_REGEX.test(wordId)) {
			return {
				ok: false,
				status: 404,
				error: "word not found",
				code: VOCAB_ERROR_CODES.WORD_NOT_FOUND,
			};
		}

		const [existing] = await db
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
				imageKey: vocabWord.imageKey,
				imageUrl: vocabWord.imageUrl,
				synonyms: vocabWord.synonyms,
				paraphrasePairs: vocabWord.paraphrasePairs,
				sortOrder: vocabWord.sortOrder,
			})
			.from(vocabWord)
			.where(and(eq(vocabWord.id, wordId), eq(vocabWord.deckId, deck.id)))
			.limit(1);

		if (!existing) {
			return {
				ok: false,
				status: 404,
				error: "word not found",
				code: VOCAB_ERROR_CODES.WORD_NOT_FOUND,
			};
		}

		const updates: Partial<typeof vocabWord.$inferInsert> = {};
		let changed = false;

		if (input.word !== undefined) {
			const trimmedWord = input.word.trim();
			if (trimmedWord.length === 0) {
				return { ok: false, status: 400, error: "word cannot be empty" };
			}
			updates.word = trimmedWord;
			changed = true;
		}
		if (input.entryType !== undefined) {
			updates.entryType = input.entryType;
			changed = true;
		}
		if (input.ipa !== undefined) {
			updates.ipa = normalizeOptionalText(input.ipa);
			changed = true;
		}
		if (input.pos !== undefined) {
			updates.pos = normalizeOptionalText(input.pos);
			changed = true;
		}
		if (input.translation !== undefined) {
			const trimmedTranslation = input.translation.trim();
			if (trimmedTranslation.length === 0) {
				return {
					ok: false,
					status: 400,
					error: "translation cannot be empty",
				};
			}
			updates.translation = trimmedTranslation;
			changed = true;
		}
		if (input.example !== undefined) {
			updates.example = normalizeOptionalText(input.example);
			changed = true;
		}
		if (input.synonyms !== undefined) {
			updates.synonyms = serializeVocabSynonyms(input.synonyms);
			changed = true;
		}
		if (input.paraphrasePairs !== undefined) {
			updates.paraphrasePairs = serializeVocabParaphrasePairs(
				input.paraphrasePairs,
			);
			changed = true;
		}
		if (input.sortOrder !== undefined) {
			updates.sortOrder = input.sortOrder;
			changed = true;
		}

		if (!changed) {
			return {
				ok: false,
				status: 400,
				error: "at least one field must be provided to update word",
			};
		}

		updates.updatedAt = now;

		await db.batch([
			db.update(vocabWord).set(updates).where(eq(vocabWord.id, existing.id)),
			db
				.update(vocabDeck)
				.set({ updatedAt: now })
				.where(and(eq(vocabDeck.id, deck.id), eq(vocabDeck.orgId, orgId))),
		]);

		const nextWord = updates.word ?? existing.word;
		const task = buildVocabWordUpdateAutoAudioTask(
			existing,
			nextWord,
			deck.lang,
		);
		if (task) {
			dispatchVocabAutoAudio(db, orgId, [task], autoAudio);
		}

		const nextSynonymsRaw =
			updates.synonyms !== undefined ? updates.synonyms : existing.synonyms;
		const nextParaphrasePairsRaw =
			updates.paraphrasePairs !== undefined
				? updates.paraphrasePairs
				: existing.paraphrasePairs;

		return {
			ok: true,
			data: {
				id: existing.id,
				deckId: existing.deckId,
				created: false,
				word: updates.word ?? existing.word,
				entryType: toEntryType(updates.entryType ?? existing.entryType),
				ipa: updates.ipa !== undefined ? updates.ipa : (existing.ipa ?? null),
				pos: updates.pos !== undefined ? updates.pos : (existing.pos ?? null),
				translation: updates.translation ?? existing.translation,
				example:
					updates.example !== undefined
						? updates.example
						: (existing.example ?? null),
				synonyms: deserializeVocabSynonyms(nextSynonymsRaw),
				paraphrasePairs: deserializeVocabParaphrasePairs(
					nextParaphrasePairsRaw,
				),
				sortOrder: updates.sortOrder ?? existing.sortOrder,
				hasAudio: Boolean(existing.audioKey || existing.audioUrl),
				hasImage: Boolean(existing.imageKey || existing.imageUrl),
			},
		};
	}

	const word = input.word?.trim() ?? "";
	const translation = input.translation?.trim() ?? "";
	if (word.length === 0) {
		return {
			ok: false,
			status: 400,
			error: "word is required when creating a new vocabulary entry",
		};
	}
	if (translation.length === 0) {
		return {
			ok: false,
			status: 400,
			error: "translation is required when creating a new vocabulary entry",
		};
	}

	let sortOrder = input.sortOrder;
	if (sortOrder === undefined) {
		const [maxRow] = await db
			.select({
				maxSort: sql<number>`coalesce(max(${vocabWord.sortOrder}), -1)`,
			})
			.from(vocabWord)
			.where(eq(vocabWord.deckId, deck.id));
		const parsedMaxSort = Number(maxRow?.maxSort ?? -1);
		sortOrder = Number.isFinite(parsedMaxSort) ? parsedMaxSort + 1 : 0;
	}

	const wordId = crypto.randomUUID();
	const entryType = input.entryType ?? "word";
	const ipa = normalizeOptionalText(input.ipa);
	const pos = normalizeOptionalText(input.pos);
	const example = normalizeOptionalText(input.example);
	const serializedSynonyms = serializeVocabSynonyms(input.synonyms);
	const serializedParaphrasePairs = serializeVocabParaphrasePairs(
		input.paraphrasePairs,
	);

	await db.batch([
		db.insert(vocabWord).values({
			id: wordId,
			deckId: deck.id,
			word,
			entryType,
			ipa,
			pos,
			translation,
			example,
			synonyms: serializedSynonyms,
			paraphrasePairs: serializedParaphrasePairs,
			sortOrder,
			createdAt: now,
			updatedAt: now,
		}),
		db
			.update(vocabDeck)
			.set({ updatedAt: now })
			.where(and(eq(vocabDeck.id, deck.id), eq(vocabDeck.orgId, orgId))),
	]);
	dispatchVocabAutoAudio(
		db,
		orgId,
		[{ mode: "fill-missing", wordId, word, lang: deck.lang }],
		autoAudio,
	);

	return {
		ok: true,
		data: {
			id: wordId,
			deckId: deck.id,
			created: true,
			word,
			entryType,
			ipa,
			pos,
			translation,
			example,
			synonyms: deserializeVocabSynonyms(serializedSynonyms),
			paraphrasePairs: deserializeVocabParaphrasePairs(
				serializedParaphrasePairs,
			),
			sortOrder,
			hasAudio: false,
			hasImage: false,
		},
	};
}
