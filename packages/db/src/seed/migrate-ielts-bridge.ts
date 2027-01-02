/**
 * Pipeline migrate an toàn cho bộ 62 bài IELTS Bridge (`syspack-ielts-bridge`)
 * từ seed JSON chuẩn trong Git (`packages/db/seed-data/study-packs/ielts-bridge.json`)
 * vào SQLite local hoặc Cloudflare D1 (staging/production).
 *
 * Bất biến bảo toàn dữ liệu học viên (BẮT BUỘC):
 * - TUYỆT ĐỐI KHÔNG đọc/ghi/xóa bảng `quiz_attempt` hay cột `quiz_attempt.questions_snapshot`.
 * - Chỉ cập nhật in-place các dòng `assignment_prompt` (trỏ `library_ref = 'library_exercise:sysex-ielts-bridge-*'`)
 *   CHƯA CÓ bất kỳ `quiz_attempt` nào (được kiểm tra ở cả bước lập plan lẫn SQL `WHERE NOT EXISTS (...)`).
 * - Giữ nguyên 100% 32/32 `audio_key` R2 (`study-packs/first-step-gt2/...`), fail-closed nếu phát hiện lệch.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	buildByteBoundedUpsertStatements,
	computeStudyPackContentHash,
	type StudyPackExerciseRow,
	type StudyPackItemRow,
	type StudyPackPromoteSqlRunner,
	type StudyPackRow,
	type StudyPackSqlStatement,
} from "./promote-study-packs";
import {
	DEFAULT_STUDY_PACK_DATA_DIR,
	loadStudyPackSeedData,
	type ParsedStudyPackSeedData,
} from "./study-packs";

export const IELTS_BRIDGE_PACK_ID = "syspack-ielts-bridge";
export const IELTS_BRIDGE_EXERCISE_PREFIX = "sysex-ielts-bridge-";
export const IELTS_BRIDGE_ITEM_PREFIX = "syspackitem-ielts-bridge-";
export const IELTS_BRIDGE_EXPECTED_EXERCISES = 62;
export const IELTS_BRIDGE_EXPECTED_LISTENING_AUDIO_KEYS = 32;
export const IELTS_BRIDGE_AUDIO_KEY_PREFIX = "study-packs/first-step-gt2/";

export interface MaterializedPromptPreimage {
	id: string;
	orgId: string;
	libraryRef: string;
	part: string;
	type: string;
	title: string;
	band: string;
	level: string;
	intro: string;
	passage: string;
	transcript: string;
	audioUrl: string;
	audioKey: string | null;
	imageUrl: string;
	questions: string;
	optionBank: string;
	groups: string;
	note: string;
	hasAttempts: boolean;
}

export interface IeltsBridgeMigrationPlan {
	targetPack: StudyPackRow;
	targetExercises: StudyPackExerciseRow[];
	targetItems: StudyPackItemRow[];
	contentHash: string;
	audioKeysCount: number;
	diff: {
		packAction: "insert" | "update" | "unchanged";
		exercises: {
			total: number;
			toInsert: number;
			toUpdate: number;
			unchanged: number;
		};
		items: {
			total: number;
			toInsert: number;
			toUpdate: number;
			unchanged: number;
		};
		prompts: {
			totalFound: number;
			toUpdateInPlace: number;
			alreadySynced: number;
			skippedWithAttempts: number;
		};
	};
	preimage: {
		capturedAt: string;
		packs: StudyPackRow[];
		exercises: StudyPackExerciseRow[];
		items: StudyPackItemRow[];
		promptsToUpdate: MaterializedPromptPreimage[];
	};
	applyStatements: StudyPackSqlStatement[];
	rollbackStatements: StudyPackSqlStatement[];
	consumed?: boolean;
}

export interface IeltsBridgeMigrationVerifyResult {
	ok: boolean;
	expectedHash: string;
	actualHash: string;
	counts: {
		pack: number;
		exercises: number;
		items: number;
		listeningAudioKeys: number;
	};
	mismatches: string[];
}

function toNullableNonEmptyString(value: unknown): string | null {
	if (value === null || value === undefined) return null;
	const trimmed = String(value).trim();
	return trimmed.length > 0 ? trimmed : null;
}

function toInt(value: unknown, fallback: number): number {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
}

function compareById(a: { id: string }, b: { id: string }): number {
	if (a.id < b.id) return -1;
	if (a.id > b.id) return 1;
	return 0;
}

export function loadIeltsBridgeSeedBundle(
	dataDir: string = DEFAULT_STUDY_PACK_DATA_DIR,
): ParsedStudyPackSeedData {
	const all = loadStudyPackSeedData(dataDir);
	const packs = all.packs.filter((p) => p.id === IELTS_BRIDGE_PACK_ID);
	const exercises = all.exercises.filter((e) =>
		e.id.startsWith(IELTS_BRIDGE_EXERCISE_PREFIX),
	);
	const items = all.items.filter((i) => i.packId === IELTS_BRIDGE_PACK_ID);

	if (packs.length !== 1) {
		throw new Error(
			`Expected exactly 1 "${IELTS_BRIDGE_PACK_ID}" pack in ${dataDir}, found ${packs.length}.`,
		);
	}
	if (exercises.length !== IELTS_BRIDGE_EXPECTED_EXERCISES) {
		throw new Error(
			`Expected ${IELTS_BRIDGE_EXPECTED_EXERCISES} IELTS Bridge exercises in ${dataDir}, found ${exercises.length}.`,
		);
	}
	if (items.length !== IELTS_BRIDGE_EXPECTED_EXERCISES) {
		throw new Error(
			`Expected ${IELTS_BRIDGE_EXPECTED_EXERCISES} IELTS Bridge items in ${dataDir}, found ${items.length}.`,
		);
	}

	const listeningExercises = exercises.filter((e) => e.skill === "listening");
	const validAudioKeys = listeningExercises.filter((e) =>
		e.audioKey.startsWith(IELTS_BRIDGE_AUDIO_KEY_PREFIX),
	);
	if (validAudioKeys.length !== IELTS_BRIDGE_EXPECTED_LISTENING_AUDIO_KEYS) {
		throw new Error(
			`Expected ${IELTS_BRIDGE_EXPECTED_LISTENING_AUDIO_KEYS} listening R2 audioKeys under "${IELTS_BRIDGE_AUDIO_KEY_PREFIX}", found ${validAudioKeys.length}.`,
		);
	}

	// Cross-check audio manifest if present alongside seed file
	const manifestPath = join(dataDir, "ielts-bridge.audio-manifest.json");
	try {
		const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Array<{
			exerciseId?: string;
			audioKey?: string;
		}>;
		const keyByExId = new Map(
			listeningExercises.map((e) => [e.id, e.audioKey]),
		);
		for (const entry of manifest) {
			if (
				entry.exerciseId &&
				keyByExId.get(entry.exerciseId) !== entry.audioKey
			) {
				throw new Error(
					`Audio manifest mismatch for ${entry.exerciseId}: manifest="${entry.audioKey}", seed="${keyByExId.get(entry.exerciseId) ?? ""}".`,
				);
			}
		}
	} catch (err) {
		if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
			throw err;
		}
	}

	return { packs, exercises, items };
}

async function assertSchemaReady(
	runner: StudyPackPromoteSqlRunner,
): Promise<void> {
	const tables = await runner.queryRows(
		"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('study_pack','study_pack_exercise','study_pack_item','assignment_prompt','class_assignment','quiz_attempt')",
	);
	const present = new Set(tables.map((r) => String(r.name)));
	for (const required of [
		"study_pack",
		"study_pack_exercise",
		"study_pack_item",
		"assignment_prompt",
		"class_assignment",
		"quiz_attempt",
	]) {
		if (!present.has(required)) {
			throw new Error(
				`Target database is missing required table "${required}" (apply Drizzle migrations first).`,
			);
		}
	}
	const exCols = await runner.queryRows(
		"PRAGMA table_info('study_pack_exercise')",
	);
	const colNames = new Set(exCols.map((c) => String(c.name)));
	for (const col of [
		"audio_key",
		"image_url",
		"groups",
		"source_url",
		"source_checksum",
		"content_version",
	]) {
		if (!colNames.has(col)) {
			throw new Error(
				`Target database is missing column "study_pack_exercise.${col}" (apply migration 0129 first).`,
			);
		}
	}
}

function isExerciseEqual(
	a: StudyPackExerciseRow,
	b: StudyPackExerciseRow,
): boolean {
	return (
		a.id === b.id &&
		a.skill === b.skill &&
		a.part === b.part &&
		a.type === b.type &&
		a.title === b.title &&
		a.band === b.band &&
		a.level === b.level &&
		a.intro === b.intro &&
		a.passage === b.passage &&
		a.audioUrl === b.audioUrl &&
		a.audioKey === b.audioKey &&
		a.imageUrl === b.imageUrl &&
		a.transcript === b.transcript &&
		a.questions === b.questions &&
		a.optionBank === b.optionBank &&
		a.groups === b.groups &&
		a.sourceUrl === b.sourceUrl &&
		a.sourceChecksum === b.sourceChecksum &&
		a.contentVersion === b.contentVersion &&
		a.note === b.note &&
		a.status === b.status
	);
}

function isPromptSyncedWithExercise(
	prompt: MaterializedPromptPreimage,
	ex: StudyPackExerciseRow,
): boolean {
	return (
		prompt.part === ex.part &&
		prompt.type === ex.type &&
		prompt.title === ex.title &&
		prompt.band === ex.band &&
		prompt.level === ex.level &&
		prompt.intro === ex.intro &&
		prompt.passage === ex.passage &&
		prompt.transcript === ex.transcript &&
		prompt.audioUrl === ex.audioUrl &&
		prompt.audioKey === ex.audioKey &&
		prompt.imageUrl === ex.imageUrl &&
		prompt.questions === ex.questions &&
		prompt.optionBank === ex.optionBank &&
		prompt.groups === ex.groups &&
		prompt.note === ex.note
	);
}

function extractAudioName(audioSource: string): string {
	const trimmed = audioSource.trim();
	if (!trimmed) return "";
	if (!trimmed.includes("://")) {
		return trimmed.split("/").filter(Boolean).pop() || "listening.mp3";
	}
	try {
		return new URL(trimmed).pathname.split("/").pop() || "listening.mp3";
	} catch {
		return "listening.mp3";
	}
}

export async function buildIeltsBridgeMigrationPlan(
	runner: StudyPackPromoteSqlRunner,
	options?: {
		dataDir?: string;
		seedData?: ParsedStudyPackSeedData;
		nowMs?: number;
	},
): Promise<IeltsBridgeMigrationPlan> {
	await assertSchemaReady(runner);

	const nowMs = options?.nowMs ?? Date.now();
	const seed = options?.seedData ?? loadIeltsBridgeSeedBundle(options?.dataDir);
	const rawPack = seed.packs[0];
	if (!rawPack) {
		throw new Error(`Missing "${IELTS_BRIDGE_PACK_ID}" pack in seed data.`);
	}

	const targetPack: StudyPackRow = {
		id: rawPack.id,
		orgId: null,
		title: rawPack.title,
		description: rawPack.description,
		level: rawPack.level,
		status: rawPack.status,
		sourcePackId: null,
		createdBy: null,
		createdAt: nowMs,
		updatedAt: nowMs,
	};

	const targetExercises: StudyPackExerciseRow[] = seed.exercises
		.map((ex) => ({
			id: ex.id,
			skill: ex.skill,
			part: ex.part,
			type: ex.type,
			title: ex.title,
			band: ex.band,
			level: ex.level,
			intro: ex.intro,
			passage: ex.passage,
			audioUrl: ex.audioUrl,
			audioKey: ex.audioKey.trim() || null,
			// Bộ này không có bài shadowing nên không có video.
			youtubeId: null,
			imageUrl: ex.imageUrl.trim(),
			transcript: ex.transcript,
			questions: JSON.stringify(ex.questions),
			optionBank: JSON.stringify(ex.optionBank),
			groups: JSON.stringify(ex.groups),
			sourceUrl: ex.sourceUrl?.trim() || null,
			sourceChecksum: ex.sourceChecksum?.trim() || null,
			contentVersion: Math.max(1, Math.trunc(ex.contentVersion)),
			note: ex.note,
			status: ex.status,
			createdBy: null,
			createdAt: nowMs,
			updatedAt: nowMs,
		}))
		.sort(compareById);

	const targetItems: StudyPackItemRow[] = seed.items
		.map((item) => ({
			id: item.id,
			packId: item.packId,
			dayIndex: item.dayIndex,
			position: 0,
			sourceKind: item.sourceKind,
			sourceId: item.sourceId,
			note: item.note,
		}))
		.sort(compareById);

	const targetExById = new Map(targetExercises.map((e) => [e.id, e]));

	// Read existing rows in target DB
	const [
		existingPackRows,
		existingExRows,
		existingItemRows,
		existingPromptRows,
	] = await Promise.all([
		runner.queryRows(
			"SELECT id, org_id, title, description, level, status, source_pack_id, created_by, created_at, updated_at FROM study_pack WHERE id = ?",
			[IELTS_BRIDGE_PACK_ID],
		),
		runner.queryRows(
			"SELECT id, skill, part, type, title, band, level, intro, passage, audio_url, audio_key, image_url, transcript, questions, option_bank, groups, source_url, source_checksum, content_version, note, status, created_by, created_at, updated_at FROM study_pack_exercise WHERE SUBSTR(id, 1, ?) = ?",
			[IELTS_BRIDGE_EXERCISE_PREFIX.length, IELTS_BRIDGE_EXERCISE_PREFIX],
		),
		runner.queryRows(
			"SELECT id, pack_id, day_index, position, source_kind, source_id, note FROM study_pack_item WHERE pack_id = ?",
			[IELTS_BRIDGE_PACK_ID],
		),
		runner.queryRows(
			`SELECT
					ap.id,
					ap.org_id,
					ap.library_ref,
					ap.part,
					ap.type,
					ap.title,
					ap.band,
					ap.level,
					ap.intro,
					ap.passage,
					ap.transcript,
					ap.audio_url,
					ap.audio_key,
					ap.image_url,
					ap.questions,
					ap.option_bank,
					ap.groups,
					ap.note,
					EXISTS (
						SELECT 1 FROM class_assignment ca
						INNER JOIN quiz_attempt qa ON qa.assignment_id = ca.id
						WHERE ca.prompt_id = ap.id
					) AS has_attempts
				FROM assignment_prompt ap
				WHERE ap.library_ref IS NOT NULL
					AND SUBSTR(ap.library_ref, 1, ?) = ?
					AND INSTR(ap.library_ref, '@superseded:') = 0`,
			[
				`library_exercise:${IELTS_BRIDGE_EXERCISE_PREFIX}`.length,
				`library_exercise:${IELTS_BRIDGE_EXERCISE_PREFIX}`,
			],
		),
	]);

	const existingPacks: StudyPackRow[] = existingPackRows.map((r) => ({
		id: String(r.id),
		orgId: toNullableNonEmptyString(r.org_id),
		title: String(r.title ?? ""),
		description: String(r.description ?? ""),
		level: String(r.level ?? ""),
		status: String(r.status ?? "draft"),
		sourcePackId: toNullableNonEmptyString(r.source_pack_id),
		createdBy: toNullableNonEmptyString(r.created_by),
		createdAt: toInt(r.created_at, nowMs),
		updatedAt: toInt(r.updated_at, nowMs),
	}));

	const existingExercises: StudyPackExerciseRow[] = existingExRows.map((r) => ({
		id: String(r.id),
		skill: String(r.skill ?? ""),
		part: String(r.part ?? ""),
		type: String(r.type ?? ""),
		title: String(r.title ?? ""),
		band: String(r.band ?? "7.0"),
		level: String(r.level ?? ""),
		intro: String(r.intro ?? ""),
		passage: String(r.passage ?? ""),
		audioUrl: String(r.audio_url ?? ""),
		audioKey: toNullableNonEmptyString(r.audio_key),
		// Công cụ này không đọc và không ghi cột video: giá trị đang lưu giữ nguyên.
		youtubeId: null,
		imageUrl: String(r.image_url ?? ""),
		transcript: String(r.transcript ?? ""),
		questions: String(r.questions ?? "[]"),
		optionBank: String(r.option_bank ?? "[]"),
		groups: String(r.groups ?? "[]"),
		sourceUrl: toNullableNonEmptyString(r.source_url),
		sourceChecksum: toNullableNonEmptyString(r.source_checksum),
		contentVersion: Math.max(1, toInt(r.content_version, 1)),
		note: String(r.note ?? ""),
		status: String(r.status ?? "draft"),
		createdBy: toNullableNonEmptyString(r.created_by),
		createdAt: toInt(r.created_at, nowMs),
		updatedAt: toInt(r.updated_at, nowMs),
	}));

	const existingItems: StudyPackItemRow[] = existingItemRows.map((r) => ({
		id: String(r.id),
		packId: String(r.pack_id),
		dayIndex: toInt(r.day_index, 1),
		position: toInt(r.position, 0),
		sourceKind: String(r.source_kind ?? ""),
		sourceId: String(r.source_id ?? ""),
		note: String(r.note ?? ""),
	}));

	const existingExById = new Map(existingExercises.map((e) => [e.id, e]));
	const existingItemById = new Map(existingItems.map((i) => [i.id, i]));

	// Fail-closed R2 audio_key preservation check
	for (const target of targetExercises) {
		const prev = existingExById.get(target.id);
		if (prev?.audioKey && prev.audioKey !== target.audioKey) {
			throw new Error(
				`Safety gate: refusing to alter existing R2 audio_key on "${target.id}" (existing="${prev.audioKey}", incoming="${target.audioKey ?? ""}").`,
			);
		}
	}

	const existingPack = existingPacks[0];
	const packAction: "insert" | "update" | "unchanged" = !existingPack
		? "insert"
		: existingPack.title === targetPack.title &&
				existingPack.description === targetPack.description &&
				existingPack.level === targetPack.level &&
				existingPack.status === targetPack.status &&
				existingPack.orgId === null
			? "unchanged"
			: "update";

	const exDiff = {
		total: targetExercises.length,
		toInsert: 0,
		toUpdate: 0,
		unchanged: 0,
	};
	const insertedExIds: string[] = [];
	for (const ex of targetExercises) {
		const prev = existingExById.get(ex.id);
		if (!prev) {
			exDiff.toInsert++;
			insertedExIds.push(ex.id);
		} else if (!isExerciseEqual(prev, ex)) {
			exDiff.toUpdate++;
		} else {
			exDiff.unchanged++;
		}
	}

	const itemDiff = {
		total: targetItems.length,
		toInsert: 0,
		toUpdate: 0,
		unchanged: 0,
	};
	const insertedItemIds: string[] = [];
	for (const item of targetItems) {
		const prev = existingItemById.get(item.id);
		if (!prev) {
			itemDiff.toInsert++;
			insertedItemIds.push(item.id);
		} else if (
			prev.packId !== item.packId ||
			prev.dayIndex !== item.dayIndex ||
			prev.position !== item.position ||
			prev.sourceKind !== item.sourceKind ||
			prev.sourceId !== item.sourceId ||
			prev.note !== item.note
		) {
			itemDiff.toUpdate++;
		} else {
			itemDiff.unchanged++;
		}
	}

	// Classify materialized assignment_prompt rows (NEVER update prompts with quiz_attempt!)
	const promptsToUpdate: MaterializedPromptPreimage[] = [];
	let promptsAlreadySynced = 0;
	let promptsSkippedWithAttempts = 0;

	for (const r of existingPromptRows) {
		const prompt: MaterializedPromptPreimage = {
			id: String(r.id),
			orgId: String(r.org_id),
			libraryRef: String(r.library_ref),
			part: String(r.part ?? ""),
			type: String(r.type ?? ""),
			title: String(r.title ?? ""),
			band: String(r.band ?? "7.0"),
			level: String(r.level ?? ""),
			intro: String(r.intro ?? ""),
			passage: String(r.passage ?? ""),
			transcript: String(r.transcript ?? ""),
			audioUrl: String(r.audio_url ?? ""),
			audioKey: toNullableNonEmptyString(r.audio_key),
			imageUrl: String(r.image_url ?? ""),
			questions: String(r.questions ?? "[]"),
			optionBank: String(r.option_bank ?? "[]"),
			groups: String(r.groups ?? "[]"),
			note: String(r.note ?? ""),
			hasAttempts: Number(r.has_attempts ?? 0) > 0,
		};
		const exId = prompt.libraryRef.replace(/^library_exercise:/, "");
		const targetEx = targetExById.get(exId);
		if (!targetEx) continue;

		if (prompt.hasAttempts) {
			promptsSkippedWithAttempts++;
			continue;
		}
		if (isPromptSyncedWithExercise(prompt, targetEx)) {
			promptsAlreadySynced++;
			continue;
		}
		promptsToUpdate.push(prompt);
	}

	// Build apply statements in strict FK order:
	// 1) study_pack_exercise -> 2) study_pack -> 3) study_pack_item -> 4) unattempted assignment_prompt
	const applyStatements: StudyPackSqlStatement[] = [
		...buildByteBoundedUpsertStatements({
			table: "study_pack_exercise",
			columns: [
				"id",
				"skill",
				"part",
				"type",
				"title",
				"band",
				"level",
				"intro",
				"passage",
				"audio_url",
				"audio_key",
				"image_url",
				"transcript",
				"questions",
				"option_bank",
				"groups",
				"source_url",
				"source_checksum",
				"content_version",
				"note",
				"status",
				"created_by",
				"created_at",
				"updated_at",
			],
			updateColumns: [
				"skill",
				"part",
				"type",
				"title",
				"band",
				"level",
				"intro",
				"passage",
				"audio_url",
				"audio_key",
				"image_url",
				"transcript",
				"questions",
				"option_bank",
				"groups",
				"source_url",
				"source_checksum",
				"content_version",
				"note",
				"status",
				"updated_at",
			],
			rows: targetExercises,
			toParams: (ex) => [
				ex.id,
				ex.skill,
				ex.part,
				ex.type,
				ex.title,
				ex.band,
				ex.level,
				ex.intro,
				ex.passage,
				ex.audioUrl,
				ex.audioKey,
				ex.imageUrl,
				ex.transcript,
				ex.questions,
				ex.optionBank,
				ex.groups,
				ex.sourceUrl,
				ex.sourceChecksum,
				ex.contentVersion,
				ex.note,
				ex.status,
				ex.createdBy,
				ex.createdAt,
				ex.updatedAt,
			],
		}),
		...buildByteBoundedUpsertStatements({
			table: "study_pack",
			columns: [
				"id",
				"org_id",
				"title",
				"description",
				"level",
				"status",
				"source_pack_id",
				"created_by",
				"created_at",
				"updated_at",
			],
			updateColumns: [
				"org_id",
				"title",
				"description",
				"level",
				"status",
				"source_pack_id",
				"updated_at",
			],
			rows: [targetPack],
			toParams: (p) => [
				p.id,
				p.orgId,
				p.title,
				p.description,
				p.level,
				p.status,
				p.sourcePackId,
				p.createdBy,
				p.createdAt,
				p.updatedAt,
			],
		}),
		...buildByteBoundedUpsertStatements({
			table: "study_pack_item",
			columns: [
				"id",
				"pack_id",
				"day_index",
				"position",
				"source_kind",
				"source_id",
				"note",
			],
			updateColumns: [
				"pack_id",
				"day_index",
				"position",
				"source_kind",
				"source_id",
				"note",
			],
			rows: targetItems,
			toParams: (item) => [
				item.id,
				item.packId,
				item.dayIndex,
				item.position,
				item.sourceKind,
				item.sourceId,
				item.note,
			],
		}),
	];

	for (const prompt of promptsToUpdate) {
		const exId = prompt.libraryRef.replace(/^library_exercise:/, "");
		const ex = targetExById.get(exId);
		if (!ex) continue;
		const audioName = extractAudioName(ex.audioUrl || ex.audioKey || "");
		applyStatements.push({
			sql: `UPDATE assignment_prompt
SET part = ?, type = ?, title = ?, band = ?, level = ?, intro = ?, passage = ?, transcript = ?, audio_name = ?, audio_url = ?, audio_key = ?, image_url = ?, questions = ?, option_bank = ?, groups = ?, note = ?
WHERE id = ?
  AND library_ref = ?
  AND NOT EXISTS (
    SELECT 1 FROM class_assignment ca
    INNER JOIN quiz_attempt qa ON qa.assignment_id = ca.id
    WHERE ca.prompt_id = assignment_prompt.id
  )`,
			args: [
				ex.part,
				ex.type,
				ex.title,
				ex.band,
				ex.level,
				ex.intro,
				ex.passage,
				ex.transcript,
				audioName,
				ex.audioUrl,
				ex.audioKey,
				ex.imageUrl,
				ex.questions,
				ex.optionBank,
				ex.groups,
				ex.note,
				prompt.id,
				prompt.libraryRef,
			],
		});
	}

	// Build rollback SQL statements
	const rollbackStatements: StudyPackSqlStatement[] = [];
	for (const prompt of promptsToUpdate) {
		const audioName = extractAudioName(
			prompt.audioUrl || prompt.audioKey || "",
		);
		rollbackStatements.push({
			sql: "UPDATE assignment_prompt SET part = ?, type = ?, title = ?, band = ?, level = ?, intro = ?, passage = ?, transcript = ?, audio_name = ?, audio_url = ?, audio_key = ?, image_url = ?, questions = ?, option_bank = ?, groups = ?, note = ? WHERE id = ?",
			args: [
				prompt.part,
				prompt.type,
				prompt.title,
				prompt.band,
				prompt.level,
				prompt.intro,
				prompt.passage,
				prompt.transcript,
				audioName,
				prompt.audioUrl,
				prompt.audioKey,
				prompt.imageUrl,
				prompt.questions,
				prompt.optionBank,
				prompt.groups,
				prompt.note,
				prompt.id,
			],
		});
	}
	if (existingPack && packAction === "update") {
		rollbackStatements.push({
			sql: "UPDATE study_pack SET org_id = ?, title = ?, description = ?, level = ?, status = ?, source_pack_id = ?, updated_at = ? WHERE id = ?",
			args: [
				existingPack.orgId,
				existingPack.title,
				existingPack.description,
				existingPack.level,
				existingPack.status,
				existingPack.sourcePackId,
				existingPack.updatedAt,
				existingPack.id,
			],
		});
	}
	for (const ex of targetExercises) {
		const prev = existingExById.get(ex.id);
		if (prev && !isExerciseEqual(prev, ex)) {
			rollbackStatements.push({
				sql: "UPDATE study_pack_exercise SET skill = ?, part = ?, type = ?, title = ?, band = ?, level = ?, intro = ?, passage = ?, audio_url = ?, audio_key = ?, image_url = ?, transcript = ?, questions = ?, option_bank = ?, groups = ?, source_url = ?, source_checksum = ?, content_version = ?, note = ?, status = ?, updated_at = ? WHERE id = ?",
				args: [
					prev.skill,
					prev.part,
					prev.type,
					prev.title,
					prev.band,
					prev.level,
					prev.intro,
					prev.passage,
					prev.audioUrl,
					prev.audioKey,
					prev.imageUrl,
					prev.transcript,
					prev.questions,
					prev.optionBank,
					prev.groups,
					prev.sourceUrl,
					prev.sourceChecksum,
					prev.contentVersion,
					prev.note,
					prev.status,
					prev.updatedAt,
					prev.id,
				],
			});
		}
	}
	for (const item of targetItems) {
		const prev = existingItemById.get(item.id);
		if (prev) {
			rollbackStatements.push({
				sql: "UPDATE study_pack_item SET pack_id = ?, day_index = ?, position = ?, source_kind = ?, source_id = ?, note = ? WHERE id = ?",
				args: [
					prev.packId,
					prev.dayIndex,
					prev.position,
					prev.sourceKind,
					prev.sourceId,
					prev.note,
					prev.id,
				],
			});
		}
	}
	if (insertedItemIds.length > 0) {
		rollbackStatements.push({
			sql: `DELETE FROM study_pack_item WHERE id IN (${insertedItemIds.map(() => "?").join(", ")})`,
			args: insertedItemIds,
		});
	}
	if (packAction === "insert") {
		rollbackStatements.push({
			sql: "DELETE FROM study_pack WHERE id = ?",
			args: [targetPack.id],
		});
	}
	if (insertedExIds.length > 0) {
		rollbackStatements.push({
			sql: `DELETE FROM study_pack_exercise WHERE id IN (${insertedExIds.map(() => "?").join(", ")})`,
			args: insertedExIds,
		});
	}

	const contentHash = computeStudyPackContentHash({
		packs: [targetPack],
		exercises: targetExercises,
		items: targetItems,
	});

	return {
		targetPack,
		targetExercises,
		targetItems,
		contentHash,
		audioKeysCount: targetExercises.filter((e) => Boolean(e.audioKey)).length,
		diff: {
			packAction,
			exercises: exDiff,
			items: itemDiff,
			prompts: {
				totalFound: existingPromptRows.length,
				toUpdateInPlace: promptsToUpdate.length,
				alreadySynced: promptsAlreadySynced,
				skippedWithAttempts: promptsSkippedWithAttempts,
			},
		},
		preimage: {
			capturedAt: new Date(nowMs).toISOString(),
			packs: existingPacks,
			exercises: existingExercises,
			items: existingItems,
			promptsToUpdate,
		},
		applyStatements,
		rollbackStatements,
	};
}

function sqlLiteral(value: unknown): string {
	if (value === null || value === undefined) return "NULL";
	if (typeof value === "number") {
		return Number.isFinite(value) ? String(Math.trunc(value)) : "0";
	}
	return `'${String(value).replace(/'/g, "''")}'`;
}

export function formatIeltsBridgeRollbackSql(
	plan: IeltsBridgeMigrationPlan,
): string {
	const lines = [
		"-- Rollback SQL for IELTS Bridge (syspack-ielts-bridge) migration",
		`-- Captured at: ${plan.preimage.capturedAt}`,
		`-- Scope: exercises=${plan.targetExercises.length}, items=${plan.targetItems.length}, promptsUpdated=${plan.diff.prompts.toUpdateInPlace}`,
		"-- Invariant: quiz_attempt / quiz_attempt.questions_snapshot is NEVER modified.",
		"",
	];
	for (const stmt of plan.rollbackStatements) {
		let idx = 0;
		const args = stmt.args ?? [];
		lines.push(`${stmt.sql.replace(/\?/g, () => sqlLiteral(args[idx++]))};`);
	}
	lines.push("");
	return lines.join("\n");
}

export async function applyIeltsBridgeMigrationPlan(
	runner: StudyPackPromoteSqlRunner,
	plan: IeltsBridgeMigrationPlan,
): Promise<{ statementsExecuted: number }> {
	if (plan.consumed) {
		throw new Error(
			"IeltsBridgeMigrationPlan has already been applied; rebuild a fresh plan before retrying.",
		);
	}
	plan.consumed = true;
	await runner.run(plan.applyStatements);
	return { statementsExecuted: plan.applyStatements.length };
}

export async function verifyIeltsBridgeMigration(
	runner: StudyPackPromoteSqlRunner,
	plan: IeltsBridgeMigrationPlan,
): Promise<IeltsBridgeMigrationVerifyResult> {
	const nowMs = Date.now();
	const [packRows, exRows, itemRows] = await Promise.all([
		runner.queryRows(
			"SELECT id, org_id, title, description, level, status, source_pack_id, created_by, created_at, updated_at FROM study_pack WHERE id = ?",
			[IELTS_BRIDGE_PACK_ID],
		),
		runner.queryRows(
			"SELECT id, skill, part, type, title, band, level, intro, passage, audio_url, audio_key, image_url, transcript, questions, option_bank, groups, source_url, source_checksum, content_version, note, status, created_by, created_at, updated_at FROM study_pack_exercise WHERE SUBSTR(id, 1, ?) = ? ORDER BY id ASC",
			[IELTS_BRIDGE_EXERCISE_PREFIX.length, IELTS_BRIDGE_EXERCISE_PREFIX],
		),
		runner.queryRows(
			"SELECT id, pack_id, day_index, position, source_kind, source_id, note FROM study_pack_item WHERE pack_id = ? ORDER BY id ASC",
			[IELTS_BRIDGE_PACK_ID],
		),
	]);

	const actualPacks: StudyPackRow[] = packRows.map((r) => ({
		id: String(r.id),
		orgId: toNullableNonEmptyString(r.org_id),
		title: String(r.title ?? ""),
		description: String(r.description ?? ""),
		level: String(r.level ?? ""),
		status: String(r.status ?? "draft"),
		sourcePackId: toNullableNonEmptyString(r.source_pack_id),
		createdBy: toNullableNonEmptyString(r.created_by),
		createdAt: toInt(r.created_at, nowMs),
		updatedAt: toInt(r.updated_at, nowMs),
	}));

	const actualExercises: StudyPackExerciseRow[] = exRows
		.map((r) => ({
			id: String(r.id),
			skill: String(r.skill ?? ""),
			part: String(r.part ?? ""),
			type: String(r.type ?? ""),
			title: String(r.title ?? ""),
			band: String(r.band ?? "7.0"),
			level: String(r.level ?? ""),
			intro: String(r.intro ?? ""),
			passage: String(r.passage ?? ""),
			audioUrl: String(r.audio_url ?? ""),
			audioKey: toNullableNonEmptyString(r.audio_key),
			// Công cụ này không đọc và không ghi cột video: giá trị đang lưu giữ nguyên.
			youtubeId: null,
			imageUrl: String(r.image_url ?? ""),
			transcript: String(r.transcript ?? ""),
			questions: String(r.questions ?? "[]"),
			optionBank: String(r.option_bank ?? "[]"),
			groups: String(r.groups ?? "[]"),
			sourceUrl: toNullableNonEmptyString(r.source_url),
			sourceChecksum: toNullableNonEmptyString(r.source_checksum),
			contentVersion: Math.max(1, toInt(r.content_version, 1)),
			note: String(r.note ?? ""),
			status: String(r.status ?? "draft"),
			createdBy: toNullableNonEmptyString(r.created_by),
			createdAt: toInt(r.created_at, nowMs),
			updatedAt: toInt(r.updated_at, nowMs),
		}))
		.sort(compareById);

	const actualItems: StudyPackItemRow[] = itemRows
		.map((r) => ({
			id: String(r.id),
			packId: String(r.pack_id),
			dayIndex: toInt(r.day_index, 1),
			position: toInt(r.position, 0),
			sourceKind: String(r.source_kind ?? ""),
			sourceId: String(r.source_id ?? ""),
			note: String(r.note ?? ""),
		}))
		.sort(compareById);

	const mismatches: string[] = [];
	if (actualPacks.length !== 1) {
		mismatches.push(`pack count expected 1, got ${actualPacks.length}`);
	}
	if (actualExercises.length !== plan.targetExercises.length) {
		mismatches.push(
			`exercise count expected ${plan.targetExercises.length}, got ${actualExercises.length}`,
		);
	}
	if (actualItems.length !== plan.targetItems.length) {
		mismatches.push(
			`item count expected ${plan.targetItems.length}, got ${actualItems.length}`,
		);
	}
	const listeningAudioKeys = actualExercises.filter((e) =>
		Boolean(e.audioKey?.startsWith(IELTS_BRIDGE_AUDIO_KEY_PREFIX)),
	).length;
	if (listeningAudioKeys !== IELTS_BRIDGE_EXPECTED_LISTENING_AUDIO_KEYS) {
		mismatches.push(
			`listening audio_key count expected ${IELTS_BRIDGE_EXPECTED_LISTENING_AUDIO_KEYS}, got ${listeningAudioKeys}`,
		);
	}

	const actualHash = computeStudyPackContentHash({
		packs: actualPacks,
		exercises: actualExercises,
		items: actualItems,
	});
	if (actualHash !== plan.contentHash) {
		mismatches.push(
			`content hash mismatch: actual=${actualHash}, expected=${plan.contentHash}`,
		);
	}

	return {
		ok: mismatches.length === 0,
		expectedHash: plan.contentHash,
		actualHash,
		counts: {
			pack: actualPacks.length,
			exercises: actualExercises.length,
			items: actualItems.length,
			listeningAudioKeys,
		},
		mismatches,
	};
}
