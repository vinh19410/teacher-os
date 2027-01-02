import {
	type AssignmentQuestion,
	assignmentQuestionSchema,
	LIBRARY_OPTION_BANK_MAX,
	STUDY_PACK_SKILLS,
	type StudyPackDetailView,
	type StudyPackItemDetailView,
	type StudyPackItemInput,
	type StudyPackItemView,
	type StudyPackSkill,
	type StudyPackSourceKind,
	type StudyPackSummaryView,
} from "@teacher-os/api/contracts";
import {
	type LibraryQuestionGroup,
	libraryQuestionGroupSchema,
} from "@teacher-os/api/library-contracts";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import { assignmentTestPart } from "@teacher-os/db/schema/assignment-test";
import { classAssignment } from "@teacher-os/db/schema/class-assignment";
import {
	libraryTest,
	libraryTestPart,
} from "@teacher-os/db/schema/library-test";
import {
	libraryExercise,
	studyPack,
	studyPackItem,
} from "@teacher-os/db/schema/study-pack";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../app";

/** 32 bound columns on assignment_prompt × 3 rows = 96 binds <= 100 D1 bind limit (#574, #702, #814). */
export const D1_PROMPT_CLONE_INSERT_CHUNK = 3;
/** 7 columns × 10 rows = 70 binds <= 100 D1 bind limit. */
export const D1_PACK_ITEM_INSERT_CHUNK = 10;
/** Standard D1 inArray chunk limit (#366 RT-F2). */
export const D1_IN_ARRAY_CHUNK = 50;
/** 10 conditional UPDATE statements per batch (30 binds per statement <= 100 D1 bind limit). */
export const D1_PROMPT_REFRESH_BATCH_CHUNK = 10;
/** 5 retire+insert pairs (10 statements) per atomic batch (<= 31 binds per statement). */
export const D1_PROMPT_SUPERSEDE_PAIR_CHUNK = 5;
export const SUPERSEDED_LIBRARY_REF_MARKER = "@superseded:";

export function buildSupersededLibraryRef(
	canonicalRef: string,
	promptId: string,
): string {
	return `${canonicalRef}${SUPERSEDED_LIBRARY_REF_MARKER}${promptId}`;
}

function isStudyPackSkill(skill: string): skill is StudyPackSkill {
	return (STUDY_PACK_SKILLS as readonly string[]).includes(skill);
}

export interface StudyPackItemSourceRef {
	sourceKind: StudyPackSourceKind | string;
	sourceId: string;
}

export interface ResolvedStudyPackItemMeta {
	sourceKind: StudyPackSourceKind;
	sourceId: string;
	title: string;
	skill: StudyPackSkill;
	part: string;
	type: string;
	level: string;
	status: string;
}

export type ValidateStudyPackItemsResult =
	| {
			ok: true;
			metadataByKey: Map<string, ResolvedStudyPackItemMeta>;
	  }
	| {
			ok: false;
			status: 404 | 422;
			error: string;
	  };

export type MaterializePromptsResult =
	| {
			ok: true;
			promptIdBySourceKey: Map<string, string>;
			promptPartBySourceKey: Map<string, string>;
			metadataByKey: Map<string, ResolvedStudyPackItemMeta>;
			items: Array<
				ResolvedStudyPackItemMeta & {
					promptId: string;
				}
			>;
	  }
	| {
			ok: false;
			status: 404 | 422;
			error: string;
	  };

export function studyPackSourceKey(
	sourceKind: string,
	sourceId: string,
): string {
	return `${sourceKind}:${sourceId}`;
}

export function extractAudioName(audioSource: string): string {
	const trimmed = audioSource.trim();
	if (!trimmed) return "";
	if (!trimmed.includes("://")) {
		const fileName = trimmed.split("/").filter(Boolean).pop();
		return fileName || "listening.mp3";
	}
	try {
		return new URL(trimmed).pathname.split("/").pop() || "listening.mp3";
	} catch {
		return "listening.mp3";
	}
}

interface StudyPackItemMeta {
	title: string;
	skill: string;
	part: string;
	type: string;
	level: string;
	status: string;
}

function toStudyPackItemView(
	item: typeof studyPackItem.$inferSelect,
	meta?: StudyPackItemMeta,
): StudyPackItemView {
	return {
		id: item.id,
		dayIndex: item.dayIndex,
		position: item.position,
		sourceKind: item.sourceKind as StudyPackSourceKind,
		sourceId: item.sourceId,
		title: meta?.title ?? "",
		skill: meta?.skill ?? "reading",
		part: meta?.part ?? "",
		type: meta?.type ?? "",
		level: meta?.level ?? "",
		status: meta?.status ?? "draft",
		note: item.note ?? "",
	};
}

function parseJsonArray(raw: string): unknown[] {
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	}
}

function parseStringArray(raw: string): string[] {
	return parseJsonArray(raw).filter(
		(item): item is string => typeof item === "string",
	);
}

function parseQuestions(raw: string): AssignmentQuestion[] {
	const parsed = assignmentQuestionSchema
		.array()
		.safeParse(parseJsonArray(raw));
	const questions = parsed.success
		? parsed.data
		: parseJsonArray(raw).flatMap((entry) => {
				const single = assignmentQuestionSchema.safeParse(entry);
				return single.success ? [single.data] : [];
			});
	return questions.map((q) => ({ ...q, opts: q.opts ?? null }));
}

function parseGroups(raw: string): LibraryQuestionGroup[] {
	const parsed = libraryQuestionGroupSchema
		.array()
		.safeParse(parseJsonArray(raw));
	if (parsed.success) return parsed.data;
	return parseJsonArray(raw).flatMap((entry) => {
		const single = libraryQuestionGroupSchema.safeParse(entry);
		return single.success ? [single.data] : [];
	});
}

function formatLibraryPartTitle(
	partTitle: string,
	testTitle: string,
	partSlot: string,
): string {
	const trimmed = partTitle.trim();
	if (trimmed.length > 0) return trimmed;
	return `${testTitle} — ${partSlot.toUpperCase()}`;
}

function flattenLibraryTestPart(
	part: typeof libraryTestPart.$inferSelect,
	testTitle: string,
): {
	title: string;
	type: string;
	intro: string;
	questions: AssignmentQuestion[];
	optionBank: string[];
} {
	const title = formatLibraryPartTitle(part.title, testTitle, part.part);
	const questions = parseQuestions(part.questions).map((question) => ({
		...question,
	}));
	const partOptionBank = parseStringArray(part.optionBank);
	const groups = parseGroups(part.groups);

	if (groups.length === 0) {
		return {
			title,
			type: part.type,
			intro: part.intro,
			questions,
			optionBank: partOptionBank,
		};
	}

	for (const group of groups) {
		const end = Math.min(questions.length, group.startIndex + group.count);
		for (let i = Math.max(0, group.startIndex); i < end; i += 1) {
			const current = questions[i];
			if (!current) continue;
			questions[i] = {
				...current,
				type: current.type || group.type,
			};
		}
	}

	const introParts = [
		part.intro.trim(),
		...groups.map((group) => group.instruction.trim()),
	].filter((piece) => piece.length > 0);
	const intro = introParts.join("\n");

	const optionBank =
		partOptionBank.length > 0
			? partOptionBank
			: [
					...new Set(
						groups.flatMap((group) =>
							group.optionBank.map((item) => item.trim()).filter(Boolean),
						),
					),
				].slice(0, LIBRARY_OPTION_BANK_MAX);

	const resolvedType = part.type.trim() || groups[0]?.type || "tfng";

	return {
		title,
		type: resolvedType,
		intro,
		questions,
		optionBank,
	};
}

/**
 * Resolve metadata for study pack items without failing on missing/draft items
 * (used when rendering existing pack details).
 */
export async function resolveStudyPackItemMetadata(
	db: Db,
	orgId: string | null,
	items: readonly StudyPackItemSourceRef[],
): Promise<Map<string, StudyPackItemMeta>> {
	const map = new Map<string, StudyPackItemMeta>();
	if (items.length === 0) return map;

	const orgPromptIds = [
		...new Set(
			items
				.filter((item) => item.sourceKind === "org_prompt")
				.map((item) => item.sourceId),
		),
	];
	const libraryPartIds = [
		...new Set(
			items
				.filter((item) => item.sourceKind === "library_test_part")
				.map((item) => item.sourceId),
		),
	];
	const exerciseIds = [
		...new Set(
			items
				.filter((item) => item.sourceKind === "library_exercise")
				.map((item) => item.sourceId),
		),
	];

	if (orgId !== null && orgPromptIds.length > 0) {
		for (let i = 0; i < orgPromptIds.length; i += D1_IN_ARRAY_CHUNK) {
			const slice = orgPromptIds.slice(i, i + D1_IN_ARRAY_CHUNK);
			const rows = await db
				.select({
					id: assignmentPrompt.id,
					title: assignmentPrompt.title,
					skill: assignmentPrompt.skill,
					part: assignmentPrompt.part,
					type: assignmentPrompt.type,
					level: assignmentPrompt.level,
					status: assignmentPrompt.status,
				})
				.from(assignmentPrompt)
				.where(
					and(
						eq(assignmentPrompt.orgId, orgId),
						inArray(assignmentPrompt.id, slice),
					),
				);
			for (const row of rows) {
				map.set(studyPackSourceKey("org_prompt", row.id), {
					title: row.title,
					skill: row.skill,
					part: row.part,
					type: row.type,
					level: row.level,
					status: row.status,
				});
			}
		}
	}

	if (libraryPartIds.length > 0) {
		for (let i = 0; i < libraryPartIds.length; i += D1_IN_ARRAY_CHUNK) {
			const slice = libraryPartIds.slice(i, i + D1_IN_ARRAY_CHUNK);
			const rows = await db
				.select({
					id: libraryTestPart.id,
					part: libraryTestPart.part,
					type: libraryTestPart.type,
					title: libraryTestPart.title,
					groups: libraryTestPart.groups,
					testTitle: libraryTest.title,
					testSkill: libraryTest.skill,
					testStatus: libraryTest.status,
				})
				.from(libraryTestPart)
				.innerJoin(libraryTest, eq(libraryTestPart.testId, libraryTest.id))
				.where(inArray(libraryTestPart.id, slice));
			for (const row of rows) {
				const groups = parseGroups(row.groups);
				map.set(studyPackSourceKey("library_test_part", row.id), {
					title: formatLibraryPartTitle(row.title, row.testTitle, row.part),
					skill: row.testSkill,
					part: row.part,
					type: row.type.trim() || groups[0]?.type || "tfng",
					level: "",
					status: row.testStatus,
				});
			}
		}
	}

	if (exerciseIds.length > 0) {
		for (let i = 0; i < exerciseIds.length; i += D1_IN_ARRAY_CHUNK) {
			const slice = exerciseIds.slice(i, i + D1_IN_ARRAY_CHUNK);
			const rows = await db
				.select({
					id: libraryExercise.id,
					title: libraryExercise.title,
					skill: libraryExercise.skill,
					part: libraryExercise.part,
					type: libraryExercise.type,
					level: libraryExercise.level,
					status: libraryExercise.status,
				})
				.from(libraryExercise)
				.where(inArray(libraryExercise.id, slice));
			for (const row of rows) {
				map.set(studyPackSourceKey("library_exercise", row.id), {
					title: row.title,
					skill: row.skill,
					part: row.part,
					type: row.type,
					level: row.level,
					status: row.status,
				});
			}
		}
	}

	return map;
}

/**
 * Validate all study pack items and return their resolved metadata.
 */
export interface ValidateStudyPackItemsOptions {
	/**
	 * Cho phép materialize `library_test_part` của đề Listening (dùng cho luồng
	 * sync thư viện đề sang Student Practice; study packs giữ mặc định `false`).
	 */
	allowListeningLibraryParts?: boolean;
}

export async function validateStudyPackItems(
	db: Db,
	orgId: string | null,
	items: readonly StudyPackItemSourceRef[],
	options?: ValidateStudyPackItemsOptions,
): Promise<ValidateStudyPackItemsResult> {
	const metadataByKey = new Map<string, ResolvedStudyPackItemMeta>();
	if (items.length === 0) {
		return { ok: true, metadataByKey };
	}

	for (const item of items) {
		if (
			item.sourceKind !== "org_prompt" &&
			item.sourceKind !== "library_test_part" &&
			item.sourceKind !== "library_exercise"
		) {
			return {
				ok: false,
				status: 422,
				error: "invalid sourceKind",
			};
		}
		if (orgId === null && item.sourceKind === "org_prompt") {
			return {
				ok: false,
				status: 422,
				error: "system pack cannot reference org_prompt",
			};
		}
	}

	const orgPromptIds = [
		...new Set(
			items
				.filter((item) => item.sourceKind === "org_prompt")
				.map((item) => item.sourceId),
		),
	];
	const libraryPartIds = [
		...new Set(
			items
				.filter((item) => item.sourceKind === "library_test_part")
				.map((item) => item.sourceId),
		),
	];
	const exerciseIds = [
		...new Set(
			items
				.filter((item) => item.sourceKind === "library_exercise")
				.map((item) => item.sourceId),
		),
	];

	if (orgId !== null && orgPromptIds.length > 0) {
		const foundById = new Map<
			string,
			{
				id: string;
				title: string;
				skill: string;
				part: string;
				type: string;
				level: string;
				status: string;
				writingPart: string | null;
			}
		>();
		for (let i = 0; i < orgPromptIds.length; i += D1_IN_ARRAY_CHUNK) {
			const slice = orgPromptIds.slice(i, i + D1_IN_ARRAY_CHUNK);
			const rows = await db
				.select({
					id: assignmentPrompt.id,
					title: assignmentPrompt.title,
					skill: assignmentPrompt.skill,
					part: assignmentPrompt.part,
					type: assignmentPrompt.type,
					level: assignmentPrompt.level,
					status: assignmentPrompt.status,
					writingPart: assignmentPrompt.writingPart,
				})
				.from(assignmentPrompt)
				.where(
					and(
						eq(assignmentPrompt.orgId, orgId),
						inArray(assignmentPrompt.id, slice),
					),
				);
			for (const row of rows) {
				foundById.set(row.id, row);
			}
		}

		for (const id of orgPromptIds) {
			const row = foundById.get(id);
			if (!row) {
				return {
					ok: false,
					status: 404,
					error: "org_prompt not found",
				};
			}
			if (row.status !== "ready") {
				return {
					ok: false,
					status: 422,
					error: "org_prompt must be ready",
				};
			}
			if (!isStudyPackSkill(row.skill)) {
				return {
					ok: false,
					status: 422,
					error: `skill ${row.skill} is not supported in study packs`,
				};
			}
			if (row.writingPart !== null) {
				return {
					ok: false,
					status: 422,
					error: "hybrid prompt cannot be used in study packs",
				};
			}
			metadataByKey.set(studyPackSourceKey("org_prompt", row.id), {
				sourceKind: "org_prompt",
				sourceId: row.id,
				title: row.title,
				skill: row.skill as StudyPackSkill,
				part: row.part,
				type: row.type,
				level: row.level,
				status: row.status,
			});
		}
	}

	if (libraryPartIds.length > 0) {
		const foundById = new Map<
			string,
			{
				id: string;
				part: string;
				type: string;
				title: string;
				groups: string;
				testTitle: string;
				testSkill: string;
				testStatus: string;
			}
		>();
		for (let i = 0; i < libraryPartIds.length; i += D1_IN_ARRAY_CHUNK) {
			const slice = libraryPartIds.slice(i, i + D1_IN_ARRAY_CHUNK);
			const rows = await db
				.select({
					id: libraryTestPart.id,
					part: libraryTestPart.part,
					type: libraryTestPart.type,
					title: libraryTestPart.title,
					groups: libraryTestPart.groups,
					testTitle: libraryTest.title,
					testSkill: libraryTest.skill,
					testStatus: libraryTest.status,
				})
				.from(libraryTestPart)
				.innerJoin(libraryTest, eq(libraryTestPart.testId, libraryTest.id))
				.where(inArray(libraryTestPart.id, slice));
			for (const row of rows) {
				foundById.set(row.id, row);
			}
		}

		for (const id of libraryPartIds) {
			const row = foundById.get(id);
			if (!row) {
				return {
					ok: false,
					status: 404,
					error: "library_test_part not found",
				};
			}
			if (
				row.testSkill === "listening" &&
				!options?.allowListeningLibraryParts
			) {
				return {
					ok: false,
					status: 422,
					error: "listening library parts are not supported in study packs yet",
				};
			}
			if (row.testSkill !== "reading" && row.testSkill !== "listening") {
				return {
					ok: false,
					status: 422,
					error: `skill ${row.testSkill} is not supported for library_test_part`,
				};
			}
			if (row.testStatus !== "ready") {
				return {
					ok: false,
					status: 422,
					error: "library_test_part must belong to a ready test",
				};
			}
			const groups = parseGroups(row.groups);
			metadataByKey.set(studyPackSourceKey("library_test_part", row.id), {
				sourceKind: "library_test_part",
				sourceId: row.id,
				title: formatLibraryPartTitle(row.title, row.testTitle, row.part),
				skill: row.testSkill as StudyPackSkill,
				part: row.part,
				type: row.type.trim() || groups[0]?.type || "tfng",
				level: "",
				status: row.testStatus,
			});
		}
	}

	if (exerciseIds.length > 0) {
		const foundById = new Map<
			string,
			{
				id: string;
				title: string;
				skill: string;
				part: string;
				type: string;
				level: string;
				status: string;
			}
		>();
		for (let i = 0; i < exerciseIds.length; i += D1_IN_ARRAY_CHUNK) {
			const slice = exerciseIds.slice(i, i + D1_IN_ARRAY_CHUNK);
			const rows = await db
				.select({
					id: libraryExercise.id,
					title: libraryExercise.title,
					skill: libraryExercise.skill,
					part: libraryExercise.part,
					type: libraryExercise.type,
					level: libraryExercise.level,
					status: libraryExercise.status,
				})
				.from(libraryExercise)
				.where(inArray(libraryExercise.id, slice));
			for (const row of rows) {
				foundById.set(row.id, row);
			}
		}

		for (const id of exerciseIds) {
			const row = foundById.get(id);
			if (!row) {
				return {
					ok: false,
					status: 404,
					error: "library_exercise not found",
				};
			}
			if (row.status !== "ready") {
				return {
					ok: false,
					status: 422,
					error: "library_exercise must be ready",
				};
			}
			if (!isStudyPackSkill(row.skill)) {
				return {
					ok: false,
					status: 422,
					error: `skill ${row.skill} is not supported in study packs`,
				};
			}
			metadataByKey.set(studyPackSourceKey("library_exercise", row.id), {
				sourceKind: "library_exercise",
				sourceId: row.id,
				title: row.title,
				skill: row.skill as StudyPackSkill,
				part: row.part,
				type: row.type,
				level: row.level,
				status: row.status,
			});
		}
	}

	return { ok: true, metadataByKey };
}

interface DesiredExercisePrompt {
	task: string;
	genre: string;
	skill: string;
	part: string;
	type: string;
	title: string;
	band: string;
	level: string;
	source: string;
	prompt: string;
	intro: string;
	passage: string;
	transcript: string;
	cueTopic: string;
	cuePoints: string;
	audioName: string;
	audioUrl: string;
	audioKey: string | null;
	youtubeId: string | null;
	imageUrl: string;
	questions: string;
	optionBank: string;
	groups: string;
	note: string;
	status: string;
	writingPart: string | null;
	writingType: string | null;
	writingPrompt: string;
	libraryRef: string;
}

function buildDesiredExercisePrompt(
	row: typeof libraryExercise.$inferSelect,
): DesiredExercisePrompt {
	const audioUrl = row.audioUrl.trim();
	const audioKey = row.audioKey?.trim() || null;
	const audioName = extractAudioName(audioUrl || audioKey || "");
	return {
		task: "task2",
		genre: "",
		skill: row.skill,
		part: row.part,
		type: row.type,
		title: row.title,
		band: row.band,
		level: row.level,
		source: "",
		prompt: "",
		intro: row.intro,
		passage: row.passage,
		transcript: row.transcript,
		cueTopic: "",
		cuePoints: "",
		audioName,
		audioUrl,
		audioKey,
		youtubeId: row.youtubeId,
		imageUrl: row.imageUrl.trim(),
		questions: row.questions,
		optionBank: row.optionBank,
		groups: row.groups?.trim() || "[]",
		note: row.note,
		status: "ready",
		writingPart: null,
		writingType: null,
		writingPrompt: "",
		libraryRef: studyPackSourceKey("library_exercise", row.id),
	};
}

function toExercisePromptMutableFields(desired: DesiredExercisePrompt) {
	return {
		task: desired.task,
		genre: desired.genre,
		skill: desired.skill,
		part: desired.part,
		type: desired.type,
		title: desired.title,
		band: desired.band,
		level: desired.level,
		source: desired.source,
		prompt: desired.prompt,
		intro: desired.intro,
		passage: desired.passage,
		transcript: desired.transcript,
		cueTopic: desired.cueTopic,
		cuePoints: desired.cuePoints,
		audioName: desired.audioName,
		audioUrl: desired.audioUrl,
		audioKey: desired.audioKey,
		youtubeId: desired.youtubeId,
		imageUrl: desired.imageUrl,
		questions: desired.questions,
		optionBank: desired.optionBank,
		groups: desired.groups,
		note: desired.note,
		status: desired.status,
		writingPart: desired.writingPart,
		writingType: desired.writingType,
		writingPrompt: desired.writingPrompt,
	};
}

function isExercisePromptSynced(
	existing: typeof assignmentPrompt.$inferSelect,
	desired: DesiredExercisePrompt,
): boolean {
	return (
		existing.task === desired.task &&
		existing.genre === desired.genre &&
		existing.skill === desired.skill &&
		existing.part === desired.part &&
		existing.type === desired.type &&
		existing.title === desired.title &&
		existing.band === desired.band &&
		existing.level === desired.level &&
		existing.source === desired.source &&
		existing.prompt === desired.prompt &&
		existing.intro === desired.intro &&
		existing.passage === desired.passage &&
		existing.transcript === desired.transcript &&
		existing.cueTopic === desired.cueTopic &&
		existing.cuePoints === desired.cuePoints &&
		existing.audioName === desired.audioName &&
		existing.audioUrl === desired.audioUrl &&
		(existing.audioKey ?? null) === desired.audioKey &&
		(existing.youtubeId ?? null) === desired.youtubeId &&
		existing.imageUrl === desired.imageUrl &&
		existing.questions === desired.questions &&
		existing.optionBank === desired.optionBank &&
		existing.groups === desired.groups &&
		existing.note === desired.note &&
		existing.status === desired.status &&
		(existing.writingPart ?? null) === desired.writingPart &&
		(existing.writingType ?? null) === desired.writingType &&
		existing.writingPrompt === desired.writingPrompt
	);
}

/**
 * Idempotently materialize library sources into org-scoped `assignment_prompt(ready)`
 * rows with `library_ref = "${sourceKind}:${sourceId}"`.
 *
 * - `library_test_part` preserves INF-03 (never overwrites existing org clones).
 * - `library_exercise` automatically refreshes stale unreferenced prompts in-place
 *   and supersedes referenced stale prompts (retiring `library_ref` to
 *   `<ref>@superseded:<promptId>`) so existing class assignments/attempts keep
 *   their original prompt while new assignments receive the updated exercise.
 */
export async function materializePrompts(
	db: Db,
	orgId: string,
	items: readonly StudyPackItemSourceRef[],
	options?: ValidateStudyPackItemsOptions,
): Promise<MaterializePromptsResult> {
	const validated = await validateStudyPackItems(db, orgId, items, options);
	if (!validated.ok) return validated;

	const promptIdBySourceKey = new Map<string, string>();
	const promptPartBySourceKey = new Map<string, string>();
	for (const item of items) {
		if (item.sourceKind === "org_prompt") {
			const key = studyPackSourceKey("org_prompt", item.sourceId);
			promptIdBySourceKey.set(key, item.sourceId);
			const meta = validated.metadataByKey.get(key);
			if (meta) {
				promptPartBySourceKey.set(key, meta.part);
			}
		}
	}

	const libraryPartIds = [
		...new Set(
			items
				.filter((item) => item.sourceKind === "library_test_part")
				.map((item) => item.sourceId),
		),
	];
	const exerciseIds = [
		...new Set(
			items
				.filter((item) => item.sourceKind === "library_exercise")
				.map((item) => item.sourceId),
		),
	];

	const toInsert: Array<typeof assignmentPrompt.$inferInsert> = [];
	const libraryRefs: string[] = [];

	if (libraryPartIds.length > 0) {
		for (let i = 0; i < libraryPartIds.length; i += D1_IN_ARRAY_CHUNK) {
			const slice = libraryPartIds.slice(i, i + D1_IN_ARRAY_CHUNK);
			const rows = await db
				.select({
					partRow: libraryTestPart,
					testTitle: libraryTest.title,
					testSkill: libraryTest.skill,
				})
				.from(libraryTestPart)
				.innerJoin(libraryTest, eq(libraryTestPart.testId, libraryTest.id))
				.where(inArray(libraryTestPart.id, slice));
			for (const { partRow, testTitle, testSkill } of rows) {
				const libraryRef = studyPackSourceKey("library_test_part", partRow.id);
				libraryRefs.push(libraryRef);
				const flattened = flattenLibraryTestPart(partRow, testTitle);
				toInsert.push({
					id: crypto.randomUUID(),
					orgId,
					task: "task2",
					genre: "",
					skill: testSkill,
					part: partRow.part,
					type: flattened.type,
					title: flattened.title,
					band: partRow.band,
					source: partRow.source,
					prompt: "",
					intro: flattened.intro,
					passage: partRow.passage,
					transcript: partRow.transcript,
					cueTopic: "",
					cuePoints: "",
					audioName: partRow.audioName ?? "",
					audioKey: partRow.audioKey ?? null,
					imageUrl: partRow.imageUrl,
					questions: JSON.stringify(flattened.questions),
					optionBank: JSON.stringify(flattened.optionBank),
					groups: partRow.groups,
					note: partRow.note,
					status: "ready",
					libraryRef,
				});
			}
		}
	}

	const staleExercises: Array<{
		existing: typeof assignmentPrompt.$inferSelect;
		desired: DesiredExercisePrompt;
	}> = [];

	if (exerciseIds.length > 0) {
		const desiredByRef = new Map<string, DesiredExercisePrompt>();
		const exerciseRefs: string[] = [];

		for (let i = 0; i < exerciseIds.length; i += D1_IN_ARRAY_CHUNK) {
			const slice = exerciseIds.slice(i, i + D1_IN_ARRAY_CHUNK);
			const rows = await db
				.select()
				.from(libraryExercise)
				.where(inArray(libraryExercise.id, slice));
			for (const row of rows) {
				const desired = buildDesiredExercisePrompt(row);
				desiredByRef.set(desired.libraryRef, desired);
				exerciseRefs.push(desired.libraryRef);
				libraryRefs.push(desired.libraryRef);
			}
		}

		const existingByRef = new Map<
			string,
			typeof assignmentPrompt.$inferSelect
		>();
		for (let i = 0; i < exerciseRefs.length; i += D1_IN_ARRAY_CHUNK) {
			const slice = exerciseRefs.slice(i, i + D1_IN_ARRAY_CHUNK);
			const existingRows = await db
				.select()
				.from(assignmentPrompt)
				.where(
					and(
						eq(assignmentPrompt.orgId, orgId),
						inArray(assignmentPrompt.libraryRef, slice),
					),
				);
			for (const row of existingRows) {
				if (row.libraryRef) {
					existingByRef.set(row.libraryRef, row);
				}
			}
		}

		for (const desired of desiredByRef.values()) {
			const existing = existingByRef.get(desired.libraryRef);
			if (!existing) {
				toInsert.push({
					id: crypto.randomUUID(),
					orgId,
					...desired,
				});
			} else if (!isExercisePromptSynced(existing, desired)) {
				staleExercises.push({ existing, desired });
			}
		}
	}

	for (let i = 0; i < toInsert.length; i += D1_PROMPT_CLONE_INSERT_CHUNK) {
		const chunk = toInsert.slice(i, i + D1_PROMPT_CLONE_INSERT_CHUNK);
		await db.insert(assignmentPrompt).values(chunk).onConflictDoNothing();
	}

	if (staleExercises.length > 0) {
		const refreshedIds = new Set<string>();
		for (
			let i = 0;
			i < staleExercises.length;
			i += D1_PROMPT_REFRESH_BATCH_CHUNK
		) {
			const slice = staleExercises.slice(i, i + D1_PROMPT_REFRESH_BATCH_CHUNK);
			const updateStatements = slice.map(({ existing, desired }) =>
				db
					.update(assignmentPrompt)
					.set(toExercisePromptMutableFields(desired))
					.where(
						and(
							eq(assignmentPrompt.id, existing.id),
							eq(assignmentPrompt.orgId, orgId),
							eq(assignmentPrompt.libraryRef, desired.libraryRef),
							sql`NOT EXISTS (SELECT 1 FROM ${classAssignment} WHERE ${classAssignment.promptId} = ${assignmentPrompt.id})`,
							sql`NOT EXISTS (SELECT 1 FROM ${assignmentTestPart} WHERE ${assignmentTestPart.promptId} = ${assignmentPrompt.id})`,
							sql`NOT EXISTS (SELECT 1 FROM ${studyPackItem} WHERE ${studyPackItem.sourceKind} = 'org_prompt' AND ${studyPackItem.sourceId} = ${assignmentPrompt.id})`,
						),
					)
					.returning({ id: assignmentPrompt.id }),
			);
			const [firstStmt, ...restStmts] = updateStatements;
			if (!firstStmt) continue;
			const batchResults = await db.batch([firstStmt, ...restStmts]);
			for (const resultRows of batchResults) {
				if (!Array.isArray(resultRows)) continue;
				for (const row of resultRows as Array<{ id?: string }>) {
					if (typeof row?.id === "string") {
						refreshedIds.add(row.id);
					}
				}
			}
		}

		const remaining = staleExercises.filter(
			({ existing }) => !refreshedIds.has(existing.id),
		);
		if (remaining.length > 0) {
			const remainingRefs = remaining.map(({ desired }) => desired.libraryRef);
			const currentByRef = new Map<
				string,
				typeof assignmentPrompt.$inferSelect
			>();
			for (let i = 0; i < remainingRefs.length; i += D1_IN_ARRAY_CHUNK) {
				const slice = remainingRefs.slice(i, i + D1_IN_ARRAY_CHUNK);
				const currentRows = await db
					.select()
					.from(assignmentPrompt)
					.where(
						and(
							eq(assignmentPrompt.orgId, orgId),
							inArray(assignmentPrompt.libraryRef, slice),
						),
					);
				for (const row of currentRows) {
					if (row.libraryRef) {
						currentByRef.set(row.libraryRef, row);
					}
				}
			}

			const supersedePairs: Array<[BatchItem<"sqlite">, BatchItem<"sqlite">]> =
				[];
			const fallbackInserts: Array<typeof assignmentPrompt.$inferInsert> = [];

			for (const { desired } of remaining) {
				const current = currentByRef.get(desired.libraryRef);
				if (!current) {
					fallbackInserts.push({
						id: crypto.randomUUID(),
						orgId,
						...desired,
					});
					continue;
				}
				if (isExercisePromptSynced(current, desired)) {
					continue;
				}
				supersedePairs.push([
					db
						.update(assignmentPrompt)
						.set({
							libraryRef: buildSupersededLibraryRef(
								desired.libraryRef,
								current.id,
							),
						})
						.where(
							and(
								eq(assignmentPrompt.id, current.id),
								eq(assignmentPrompt.orgId, orgId),
								eq(assignmentPrompt.libraryRef, desired.libraryRef),
							),
						),
					db
						.insert(assignmentPrompt)
						.values({
							id: crypto.randomUUID(),
							orgId,
							...desired,
						})
						.onConflictDoNothing(),
				]);
			}

			for (
				let i = 0;
				i < fallbackInserts.length;
				i += D1_PROMPT_CLONE_INSERT_CHUNK
			) {
				const chunk = fallbackInserts.slice(
					i,
					i + D1_PROMPT_CLONE_INSERT_CHUNK,
				);
				await db.insert(assignmentPrompt).values(chunk).onConflictDoNothing();
			}

			for (
				let i = 0;
				i < supersedePairs.length;
				i += D1_PROMPT_SUPERSEDE_PAIR_CHUNK
			) {
				const pairSlice = supersedePairs.slice(
					i,
					i + D1_PROMPT_SUPERSEDE_PAIR_CHUNK,
				);
				const flat = pairSlice.flat();
				const [firstStmt, ...restStmts] = flat;
				if (!firstStmt) continue;
				await db.batch([firstStmt, ...restStmts]);
			}
		}
	}

	if (libraryRefs.length > 0) {
		for (let i = 0; i < libraryRefs.length; i += D1_IN_ARRAY_CHUNK) {
			const slice = libraryRefs.slice(i, i + D1_IN_ARRAY_CHUNK);
			const persisted = await db
				.select({
					id: assignmentPrompt.id,
					libraryRef: assignmentPrompt.libraryRef,
					part: assignmentPrompt.part,
				})
				.from(assignmentPrompt)
				.where(
					and(
						eq(assignmentPrompt.orgId, orgId),
						inArray(assignmentPrompt.libraryRef, slice),
					),
				);
			for (const row of persisted) {
				if (row.libraryRef) {
					promptIdBySourceKey.set(row.libraryRef, row.id);
					promptPartBySourceKey.set(row.libraryRef, row.part);
				}
			}
		}
	}

	const materializedItems: Array<
		ResolvedStudyPackItemMeta & { promptId: string }
	> = [];
	for (const item of items) {
		const key = studyPackSourceKey(item.sourceKind, item.sourceId);
		const meta = validated.metadataByKey.get(key);
		const promptId = promptIdBySourceKey.get(key);
		if (!meta || !promptId) {
			return {
				ok: false,
				status: 422,
				error: "failed to materialize study pack prompt",
			};
		}
		materializedItems.push({
			...meta,
			promptId,
		});
	}

	return {
		ok: true,
		promptIdBySourceKey,
		promptPartBySourceKey,
		metadataByKey: validated.metadataByKey,
		items: materializedItems,
	};
}

export function toStudyPackSummaryView(
	row: typeof studyPack.$inferSelect,
	itemRows: ReadonlyArray<{ dayIndex: number }>,
): StudyPackSummaryView {
	const dayCount =
		itemRows.length > 0
			? Math.max(...itemRows.map((item) => item.dayIndex))
			: 0;
	return {
		id: row.id,
		orgId: row.orgId,
		scope: row.orgId === null ? "system" : "org",
		title: row.title,
		description: row.description,
		level: row.level,
		status: row.status === "ready" ? "ready" : "draft",
		sourcePackId: row.sourcePackId,
		dayCount,
		itemCount: itemRows.length,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

export async function loadStudyPackSummaries(
	db: Db,
	packRows: ReadonlyArray<typeof studyPack.$inferSelect>,
): Promise<StudyPackSummaryView[]> {
	if (packRows.length === 0) return [];
	const packIds = packRows.map((row) => row.id);
	const allItems: Array<{ packId: string; dayIndex: number }> = [];
	for (let i = 0; i < packIds.length; i += D1_IN_ARRAY_CHUNK) {
		const slice = packIds.slice(i, i + D1_IN_ARRAY_CHUNK);
		const rows = await db
			.select({
				packId: studyPackItem.packId,
				dayIndex: studyPackItem.dayIndex,
			})
			.from(studyPackItem)
			.where(inArray(studyPackItem.packId, slice));
		allItems.push(...rows);
	}
	const itemsByPack = new Map<string, Array<{ dayIndex: number }>>();
	for (const item of allItems) {
		const list = itemsByPack.get(item.packId) ?? [];
		list.push(item);
		itemsByPack.set(item.packId, list);
	}
	return packRows.map((row) =>
		toStudyPackSummaryView(row, itemsByPack.get(row.id) ?? []),
	);
}

export async function loadStudyPackDetailFromRow(
	db: Db,
	row: typeof studyPack.$inferSelect,
	/** Đề mà người xem không còn đọc được: mục vẫn hiện nhưng không có tên đề. */
	hiddenPromptIds?: (promptIds: readonly string[]) => Promise<string[]>,
): Promise<StudyPackDetailView> {
	const itemRows = await db
		.select()
		.from(studyPackItem)
		.where(eq(studyPackItem.packId, row.id))
		.orderBy(
			asc(studyPackItem.dayIndex),
			asc(studyPackItem.position),
			asc(studyPackItem.id),
		);
	const metaMap = await resolveStudyPackItemMetadata(db, row.orgId, itemRows);
	if (hiddenPromptIds) {
		const promptIds = itemRows.flatMap((item) =>
			item.sourceKind === "org_prompt" ? [item.sourceId] : [],
		);
		for (const id of await hiddenPromptIds(promptIds)) {
			metaMap.delete(studyPackSourceKey("org_prompt", id));
		}
	}
	const items: StudyPackItemView[] = itemRows.map((item) =>
		toStudyPackItemView(
			item,
			metaMap.get(studyPackSourceKey(item.sourceKind, item.sourceId)),
		),
	);
	return {
		...toStudyPackSummaryView(row, itemRows),
		items,
	};
}

export interface StudyPackItemWithAudio {
	detail: StudyPackItemDetailView;
	audioUrl: string;
	audioKey: string | null;
}

function buildStudyPackItemDetail(
	item: typeof studyPackItem.$inferSelect,
	meta: StudyPackItemMeta,
	content: {
		band: string;
		source: string;
		prompt: string;
		intro: string;
		passage: string;
		transcript: string;
		audioName: string;
		audioUrl: string;
		audioKey?: string | null;
		youtubeId?: string | null;
		imageUrl: string;
		questions: AssignmentQuestion[];
		optionBank: string[];
		groups?: LibraryQuestionGroup[];
		exerciseNote: string;
	},
): StudyPackItemWithAudio {
	const audioUrl = content.audioUrl.trim();
	const audioKey = content.audioKey?.trim() || null;
	const hasAudio = Boolean(audioUrl || audioKey);
	return {
		detail: {
			...toStudyPackItemView(item, meta),
			band: content.band,
			source: content.source,
			prompt: content.prompt,
			intro: content.intro,
			passage: content.passage,
			transcript: content.transcript,
			audioName: hasAudio
				? content.audioName.trim() ||
					extractAudioName(audioUrl || audioKey || "")
				: "",
			hasAudio,
			...(content.youtubeId ? { youtubeId: content.youtubeId } : {}),
			imageUrl: content.imageUrl,
			questions: content.questions,
			optionBank: content.optionBank,
			...(content.groups && content.groups.length > 0
				? { groups: content.groups }
				: {}),
			exerciseNote: content.exerciseNote,
		},
		audioUrl,
		audioKey,
	};
}

/**
 * Resolve full item content + internal `audioUrl` for a study pack item across
 * all 3 backing source kinds (`library_exercise`, `org_prompt`, `library_test_part`).
 */
export async function loadStudyPackItemWithAudio(
	db: Db,
	packId: string,
	itemId: string,
): Promise<StudyPackItemWithAudio | null> {
	const [entry] = await db
		.select({
			item: studyPackItem,
			packOrgId: studyPack.orgId,
		})
		.from(studyPackItem)
		.innerJoin(studyPack, eq(studyPackItem.packId, studyPack.id))
		.where(and(eq(studyPackItem.packId, packId), eq(studyPackItem.id, itemId)))
		.limit(1);
	if (!entry) return null;

	const { item, packOrgId } = entry;

	if (item.sourceKind === "library_exercise") {
		const [exercise] = await db
			.select()
			.from(libraryExercise)
			.where(eq(libraryExercise.id, item.sourceId))
			.limit(1);
		if (!exercise) return null;
		return buildStudyPackItemDetail(
			item,
			{
				title: exercise.title,
				skill: exercise.skill,
				part: exercise.part,
				type: exercise.type,
				level: exercise.level,
				status: exercise.status,
			},
			{
				band: exercise.band,
				source: "",
				prompt: "",
				intro: exercise.intro,
				passage: exercise.passage,
				transcript: exercise.transcript,
				audioName: "",
				audioUrl: exercise.audioUrl,
				audioKey: exercise.audioKey,
				youtubeId: exercise.youtubeId,
				imageUrl: exercise.imageUrl.trim(),
				questions: parseQuestions(exercise.questions),
				optionBank: parseStringArray(exercise.optionBank),
				groups: parseGroups(exercise.groups),
				exerciseNote: exercise.note ?? "",
			},
		);
	}

	if (item.sourceKind === "org_prompt") {
		if (packOrgId === null) return null;
		const [promptRow] = await db
			.select()
			.from(assignmentPrompt)
			.where(
				and(
					eq(assignmentPrompt.id, item.sourceId),
					eq(assignmentPrompt.orgId, packOrgId),
				),
			)
			.limit(1);
		if (!promptRow) return null;
		return buildStudyPackItemDetail(
			item,
			{
				title: promptRow.title,
				skill: promptRow.skill,
				part: promptRow.part,
				type: promptRow.type,
				level: promptRow.level,
				status: promptRow.status,
			},
			{
				band: promptRow.band,
				source: promptRow.source,
				prompt: promptRow.prompt,
				intro: promptRow.intro,
				passage: promptRow.passage,
				transcript: promptRow.transcript,
				audioName: promptRow.audioName,
				audioUrl: promptRow.audioUrl,
				audioKey: promptRow.audioKey,
				youtubeId: promptRow.youtubeId,
				imageUrl: promptRow.imageUrl,
				questions: parseQuestions(promptRow.questions),
				optionBank: parseStringArray(promptRow.optionBank),
				groups: parseGroups(promptRow.groups),
				exerciseNote: promptRow.note ?? "",
			},
		);
	}

	if (item.sourceKind === "library_test_part") {
		const [joined] = await db
			.select({
				partRow: libraryTestPart,
				testTitle: libraryTest.title,
				testSkill: libraryTest.skill,
				testStatus: libraryTest.status,
			})
			.from(libraryTestPart)
			.innerJoin(libraryTest, eq(libraryTestPart.testId, libraryTest.id))
			.where(eq(libraryTestPart.id, item.sourceId))
			.limit(1);
		if (!joined) return null;
		const flattened = flattenLibraryTestPart(joined.partRow, joined.testTitle);
		return buildStudyPackItemDetail(
			item,
			{
				title: flattened.title,
				skill: joined.testSkill,
				part: joined.partRow.part,
				type: flattened.type.trim() || "tfng",
				level: "",
				status: joined.testStatus,
			},
			{
				band: joined.partRow.band,
				source: joined.partRow.source,
				prompt: "",
				intro: flattened.intro,
				passage: joined.partRow.passage,
				transcript: joined.partRow.transcript,
				audioName: joined.partRow.audioName ?? "",
				audioUrl: "",
				audioKey: joined.partRow.audioKey,
				imageUrl: joined.partRow.imageUrl,
				questions: flattened.questions,
				optionBank: flattened.optionBank,
				groups: parseGroups(joined.partRow.groups),
				exerciseNote: joined.partRow.note ?? "",
			},
		);
	}

	return null;
}

/**
 * Load public `StudyPackItemDetailView` (without raw external `audioUrl`)
 * for a single item belonging to `packId`.
 */
export async function loadStudyPackItemDetail(
	db: Db,
	packId: string,
	itemId: string,
): Promise<StudyPackItemDetailView | null> {
	const resolved = await loadStudyPackItemWithAudio(db, packId, itemId);
	return resolved?.detail ?? null;
}

export function buildPackItemTupleKey(
	dayIndex: number,
	sourceKind: string,
	sourceId: string,
): string {
	return `${dayIndex}:${sourceKind}:${sourceId}`;
}

export function buildStudyPackItemInsertStatements(
	db: Db,
	packId: string,
	items: readonly StudyPackItemInput[],
	existingIdByTuple?: ReadonlyMap<string, string>,
): BatchItem<"sqlite">[] {
	const nextPositionByDay = new Map<number, number>();
	const values: Array<typeof studyPackItem.$inferInsert> = items.map((item) => {
		const position = nextPositionByDay.get(item.dayIndex) ?? 0;
		nextPositionByDay.set(item.dayIndex, position + 1);
		const preservedId = existingIdByTuple?.get(
			buildPackItemTupleKey(item.dayIndex, item.sourceKind, item.sourceId),
		);
		return {
			id: preservedId ?? crypto.randomUUID(),
			packId,
			dayIndex: item.dayIndex,
			position,
			sourceKind: item.sourceKind,
			sourceId: item.sourceId,
			note: item.note,
		};
	});

	const statements: BatchItem<"sqlite">[] = [];
	for (let i = 0; i < values.length; i += D1_PACK_ITEM_INSERT_CHUNK) {
		const chunk = values.slice(i, i + D1_PACK_ITEM_INSERT_CHUNK);
		statements.push(db.insert(studyPackItem).values(chunk));
	}
	return statements;
}
