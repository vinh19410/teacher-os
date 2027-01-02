import {
	type AdminLibraryExerciseAudioResponse,
	type AdminLibraryExerciseImageResponse,
	type AdminLibraryExerciseUpdateResponse,
	ASSIGNMENT_IMAGE_UPLOAD_MAX_BYTES,
	ASSIGNMENT_TEST_PRESETS,
	type AssignmentQuestion,
	assignmentQuestionSchema,
	type CreatedResponse,
	EXERCISE_AUDIO_ERROR_CODES,
	EXERCISE_IMAGE_ERROR_CODES,
	EXERCISE_STATUS_ERROR_CODES,
	type ExerciseAudioErrorCode,
	type ExerciseImageErrorCode,
	isReadingExerciseIllustrationEligible,
	LIBRARY_EXERCISE_SKILLS,
	type LibraryExerciseSkill,
	type LibraryExerciseView,
	libraryExerciseCreateSchema,
	libraryExerciseImageGenerateSchema,
	libraryExerciseImagePatchSchema,
	libraryExerciseStatusPatchSchema,
	libraryExerciseUpdateSchema,
	studyPackCreateSchema,
	studyPackUpdateSchema,
	VOCAB_ERROR_CODES,
} from "@teacher-os/api/contracts";
import { GLM_READING_IMAGE_MAX_BYTES } from "@teacher-os/api/lib/glm-reading-image";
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
	hasShadowingVideo,
	readShadowingTiming,
	SHADOWING_TYPE,
} from "@teacher-os/api/lib/shadowing";
import {
	matchesVocabImageMagic,
	normalizeVocabImageMimeType,
	VOCAB_IMAGE_MAGIC_PEEK_BYTES,
	type VocabImageMime,
	vocabImageExtensionMatches,
} from "@teacher-os/api/lib/vocab-media";
import {
	DEFAULT_LIBRARY_TEST_PAGE_SIZE,
	isLibrarySkill,
	LIBRARY_AUDIO_MAX_BYTES,
	LIBRARY_AUDIO_MIME,
	LIBRARY_GROUP_MAX,
	type LibraryErrorCode,
	type LibraryPartDto,
	type LibraryPartInput,
	type LibraryQuestionGroup,
	type LibrarySkill,
	type LibraryTestDetail,
	type LibraryTestFacetsResponse,
	type LibraryTestListCounts,
	type LibraryTestListItem,
	type LibraryTestListPageResponse,
	libraryPartUpsertSchema,
	libraryQuestionGroupSchema,
	libraryTestCreateSchema,
	libraryTestUpdateSchema,
	parseLibraryTestPageParam,
	parseLibraryTestPageSizeParam,
	validatePartForReady,
	validateTestReady,
} from "@teacher-os/api/library-contracts";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import { classAssignment } from "@teacher-os/db/schema/class-assignment";
import {
	libraryTest,
	libraryTestPart,
} from "@teacher-os/db/schema/library-test";
import { quizAttempt } from "@teacher-os/db/schema/quiz-attempt";
import {
	classStudyPack,
	libraryExercise,
	studyPack,
	studyPackItem,
} from "@teacher-os/db/schema/study-pack";
import {
	and,
	asc,
	count,
	desc,
	eq,
	inArray,
	isNotNull,
	isNull,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { type Context, Hono } from "hono";
import type { z } from "zod";
import type { Db } from "../app";
import { mediaObjectResponse } from "../lib/media-response";
import { MediaSizeMismatchError, type MediaStore } from "../lib/media-store";
import { type PeekedStream, peekStream } from "../lib/peek-stream";
import { type AdminEnv, createRequireAdmin } from "../lib/require-admin";
import type { ReadingIllustrationGenerator } from "../lib/study-pack/reading-image-generator";
import { serveStudyPackAudio } from "../lib/study-pack-audio";
import {
	buildPackItemTupleKey,
	buildStudyPackItemInsertStatements,
	extractAudioName,
	loadStudyPackDetailFromRow,
	loadStudyPackSummaries,
	validateStudyPackItems,
} from "../lib/study-pack-clone";
import type { SessionUser } from "../session";
import { LIBRARY_IMAGE_R2_PREFIX } from "./public-library-images";

/**
 * Route `/api/admin/library` — thư viện đề IELTS toàn hệ thống (plan #413
 * phase 3). Khác kernel router: KHÔNG org-scoped (mọi đề dùng chung, chỉ
 * admin ghi — bảng không có `orgId`, precedent `vocab_library_*`), tự gắn
 * `requireAdmin` (phase 1) và TỰ áp CSRF riêng: Origin phải thuộc
 * `adminOrigins` (không phải origin teacher/student) và write JSON phải
 * `application/json` — trừ PUT `.../audio` (raw body stream thẳng vào R2,
 * handler tự kiểm Content-Length + MIME + byte thật).
 *
 * Audio upload thay thế theo contractSpeaking (#305): ghi key MỚI
 * `library/<testId>/<part>/<uuid>` → cập nhật row theo CAS key cũ → xoá key
 * cũ qua `runInBackground`. Mọi bước hỏng giữa chừng phải dọn object mới và
 * TUYỆT ĐỐI không xoá key cũ — row không bao giờ trỏ object chưa tồn tại.
 */

export interface AdminLibraryDeps {
	getDb(): Db;
	getSessionUser(headers: Headers): Promise<SessionUser | null>;
	/** Allowlist email admin (đã parse; so khớp lowercase trong requireAdmin). */
	adminEmails: string[];
	/** Origin console admin cho CSRF — rỗng thì mọi write bị 403 (fail-closed). */
	adminOrigins: string | string[];
	/** Xem `AppDeps.getLibraryAudioStore` — vắng mặt → route audio/ảnh 503. */
	getLibraryAudioStore?(): MediaStore | undefined;
	/** Xem `AppDeps.getReadingIllustrationGenerator` — vắng mặt → generate 503. */
	getReadingIllustrationGenerator?(): ReadingIllustrationGenerator | undefined;
	/** Xem `AppDeps.fetchExternalAudio` — proxy external audio cho Admin preview. */
	fetchExternalAudio?: typeof fetch;
	/** Xem `AppDeps.runInBackground`. */
	runInBackground?(promise: Promise<unknown>): void;
}

type LibraryRow = typeof libraryTest.$inferSelect;
type PartRow = typeof libraryTestPart.$inferSelect;
type ExerciseRow = typeof libraryExercise.$inferSelect;

const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"];
const RAW_AUDIO_UPLOAD_PATH_RE =
	/^(?:\/api\/admin\/library)?\/tests\/[^/]+\/parts\/[^/]+\/audio$/;
const RAW_EXERCISE_AUDIO_UPLOAD_PATH_RE =
	/^(?:\/api\/admin\/library)?\/exercises\/[^/]+\/audio$/;
const RAW_EXERCISE_IMAGE_UPLOAD_PATH_RE =
	/^(?:\/api\/admin\/library)?\/exercises\/[^/]+\/image$/;
const MANAGED_EXERCISE_IMAGE_RE =
	/^\/public\/library-images\/(spex-[a-zA-Z0-9_-]{1,120}\.(?:png|jpe?g|webp))$/;
const MANAGED_EXERCISE_AUDIO_KEY_RE =
	/^study-packs\/admin-exercises\/[a-zA-Z0-9_-]{1,120}\/[0-9a-f-]{36}\.[a-z0-9]{2,5}$/;
const AUDIO_EXT_BY_MIME: Readonly<Record<string, string>> = {
	"audio/mpeg": "mp3",
	"audio/mp4": "m4a",
	"audio/x-m4a": "m4a",
	"audio/aac": "aac",
	"audio/wav": "wav",
	"audio/x-wav": "wav",
	"audio/wave": "wav",
	"audio/webm": "webm",
	"audio/ogg": "ogg",
};
const IMAGE_EXT_BY_MIME: Readonly<
	Record<VocabImageMime, "png" | "jpg" | "webp">
> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/webp": "webp",
};

/** Audio upload & exercise image upload là các route raw binary duy nhất của router này. */
function isRawBinaryUpload(method: string, path: string): boolean {
	return (
		method === "PUT" &&
		(RAW_AUDIO_UPLOAD_PATH_RE.test(path) ||
			RAW_EXERCISE_AUDIO_UPLOAD_PATH_RE.test(path) ||
			RAW_EXERCISE_IMAGE_UPLOAD_PATH_RE.test(path))
	);
}

/** Mã 503 khi binding LIBRARY_AUDIO vắng — literal vì LIBRARY_ERROR_CODES
 * (contract phase 2) chỉ liệt kê lỗi nghiệp vụ đề. */
const LIBRARY_AUDIO_DISABLED = "LIBRARY_AUDIO_DISABLED";

/** CAS thắng nhau giữa hai upload song song (D1 không có transaction). */
const AUDIO_CHANGED = "AUDIO_CHANGED";

function libraryError(
	c: Context<AdminEnv>,
	status: 400 | 404 | 409 | 413 | 415 | 500 | 503,
	code: LibraryErrorCode | typeof LIBRARY_AUDIO_DISABLED | typeof AUDIO_CHANGED,
): Response {
	return c.json({ error: code, code }, status);
}

function exerciseImageError(
	c: Context<AdminEnv>,
	status: 400 | 404 | 409 | 411 | 413 | 415 | 422 | 429 | 500 | 502 | 503 | 504,
	code: ExerciseImageErrorCode,
	message?: string,
): Response {
	return c.json({ error: message ?? code, code }, status);
}

function exerciseAudioError(
	c: Context<AdminEnv>,
	status: 400 | 404 | 409 | 413 | 415 | 422 | 500 | 503,
	code: ExerciseAudioErrorCode,
	message?: string,
): Response {
	return c.json({ error: message ?? code, code }, status);
}

function buildExerciseRefCondition(exerciseId: string): SQL {
	const exactRef = `library_exercise:${exerciseId}`;
	const supersededPrefix = `${exactRef}@superseded:`;
	const supersededPrefixLen = supersededPrefix.length;
	return sql`(
		${assignmentPrompt.libraryRef} = ${exactRef}
		OR (
			${assignmentPrompt.libraryRef} IS NOT NULL
			AND SUBSTR(${assignmentPrompt.libraryRef}, 1, ${supersededPrefixLen}) = ${supersededPrefix}
		)
	)`;
}

function isManagedExerciseAudioKey(
	audioKey: string | null | undefined,
): boolean {
	const trimmed = audioKey?.trim() ?? "";
	return trimmed.length > 0 && MANAGED_EXERCISE_AUDIO_KEY_RE.test(trimmed);
}

async function cleanupUnreferencedManagedExerciseAudio(
	db: Db,
	store: MediaStore,
	oldAudioKey: string | null | undefined,
): Promise<void> {
	const trimmed = oldAudioKey?.trim() ?? "";
	if (!isManagedExerciseAudioKey(trimmed)) return;
	try {
		const refs = await db.all(sql`
			SELECT 1 AS hit FROM ${libraryExercise}
			WHERE TRIM(${libraryExercise.audioKey}) = ${trimmed}
			UNION ALL
			SELECT 1 AS hit FROM ${assignmentPrompt}
			WHERE TRIM(${assignmentPrompt.audioKey}) = ${trimmed}
			UNION ALL
			SELECT 1 AS hit FROM ${libraryTestPart}
			WHERE TRIM(${libraryTestPart.audioKey}) = ${trimmed}
			LIMIT 1
		`);
		if (refs.length === 0) {
			await store.delete(trimmed);
		}
	} catch (error) {
		console.error("[admin-library] audio ref-count cleanup skipped on error", {
			audioKey: trimmed,
			error,
		});
	}
}

function extractManagedExerciseImageFilename(imageUrl: string): string | null {
	const match = MANAGED_EXERCISE_IMAGE_RE.exec(imageUrl.trim());
	return match?.[1] ?? null;
}

async function cleanupUnreferencedManagedExerciseImage(
	db: Db,
	store: MediaStore,
	oldImageUrl: string,
): Promise<void> {
	const filename = extractManagedExerciseImageFilename(oldImageUrl);
	if (!filename) return;
	const canonicalPath = `/public/library-images/${filename}`;
	try {
		const refs = await db.all(sql`
			SELECT 1 AS hit FROM ${libraryExercise}
			WHERE TRIM(${libraryExercise.imageUrl}) = ${canonicalPath}
				OR INSTR(${libraryExercise.imageUrl}, ${canonicalPath}) > 0
			UNION ALL
			SELECT 1 AS hit FROM ${assignmentPrompt}
			WHERE TRIM(${assignmentPrompt.imageUrl}) = ${canonicalPath}
				OR INSTR(${assignmentPrompt.imageUrl}, ${canonicalPath}) > 0
			UNION ALL
			SELECT 1 AS hit FROM ${libraryTestPart}
			WHERE TRIM(${libraryTestPart.imageUrl}) = ${canonicalPath}
				OR INSTR(${libraryTestPart.imageUrl}, ${canonicalPath}) > 0
			LIMIT 1
		`);
		if (refs.length === 0) {
			await store.delete(`${LIBRARY_IMAGE_R2_PREFIX}${filename}`);
		}
	} catch (error) {
		console.error("[admin-library] ref-count cleanup skipped on error", {
			filename,
			error,
		});
	}
}

function safeJsonArraySql(col: SQLiteColumn): SQL {
	return sql`CASE
		WHEN ${col} IN ('', '[]') THEN '[]'
		WHEN json_valid(${col}) = 1 THEN
			CASE WHEN json_type(${col}) = 'array' THEN ${col} ELSE '[]' END
		ELSE '[]'
	END`;
}

function buildEligibleAssignmentPromptWhere(
	exerciseId: string,
	oldImageUrl: string,
	newImageUrl: string,
): SQL {
	const exactRef = `library_exercise:${exerciseId}`;
	const supersededPrefix = `${exactRef}@superseded:`;
	const supersededPrefixLen = supersededPrefix.length;
	const safeQuestions = safeJsonArraySql(assignmentPrompt.questions);
	const safeGroups = safeJsonArraySql(assignmentPrompt.groups);
	const trimmedOld = oldImageUrl.trim();
	const trimmedNew = newImageUrl.trim();

	return sql`(
		${assignmentPrompt.libraryRef} = ${exactRef}
		OR (
			${assignmentPrompt.libraryRef} IS NOT NULL
			AND SUBSTR(${assignmentPrompt.libraryRef}, 1, ${supersededPrefixLen}) = ${supersededPrefix}
		)
	)
	AND ${assignmentPrompt.skill} = 'reading'
	AND trim(${assignmentPrompt.type}) <> 'diagram'
	AND NOT EXISTS (
		SELECT 1 FROM json_each(${safeQuestions}) AS q
		WHERE (
			CASE WHEN q.type = 'object' THEN
				CASE
					WHEN json_type(q.value, '$.type') = 'text' AND trim(json_extract(q.value, '$.type')) = 'diagram' THEN 1
					WHEN json_type(q.value, '$.pin') IS NOT NULL AND json_type(q.value, '$.pin') <> 'null' THEN 1
					ELSE 0
				END
			ELSE 0 END
		) = 1
	)
	AND NOT EXISTS (
		SELECT 1 FROM json_each(${safeGroups}) AS g
		WHERE (
			CASE WHEN g.type = 'object' THEN
				CASE
					WHEN json_type(g.value, '$.type') = 'text' AND trim(json_extract(g.value, '$.type')) = 'diagram' THEN 1
					ELSE 0
				END
			ELSE 0 END
		) = 1
	)
	AND (TRIM(${assignmentPrompt.imageUrl}) = '' OR TRIM(${assignmentPrompt.imageUrl}) = ${trimmedOld})
	AND TRIM(${assignmentPrompt.imageUrl}) <> ${trimmedNew}
	AND EXISTS (
		SELECT 1 FROM ${libraryExercise}
		WHERE ${libraryExercise.id} = ${exerciseId}
			AND ${libraryExercise.imageUrl} = ${newImageUrl}
	)`;
}

async function updateExerciseImageAtomic(
	db: Db,
	opts: {
		exerciseId: string;
		oldImageUrl: string;
		newImageUrl: string;
	},
): Promise<
	| { matched: true; exercise: ExerciseRow; propagatedCount: number }
	| { matched: false }
> {
	const [updatedRows, propagatedRows] = await db.batch([
		db
			.update(libraryExercise)
			.set({
				imageUrl: opts.newImageUrl,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(libraryExercise.id, opts.exerciseId),
					eq(libraryExercise.imageUrl, opts.oldImageUrl),
				),
			)
			.returning(),
		db
			.update(assignmentPrompt)
			.set({ imageUrl: opts.newImageUrl })
			.where(
				buildEligibleAssignmentPromptWhere(
					opts.exerciseId,
					opts.oldImageUrl,
					opts.newImageUrl,
				),
			)
			.returning({ id: assignmentPrompt.id }),
	]);
	const updated = updatedRows[0];
	if (!updated) {
		return { matched: false };
	}
	return {
		matched: true,
		exercise: updated,
		propagatedCount: propagatedRows.length,
	};
}

async function readBody<S extends z.ZodType>(
	c: Context<AdminEnv>,
	schema: S,
): Promise<{ ok: true; data: z.infer<S> } | { ok: false; response: Response }> {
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

/** JSON text column → array; corrupt/legacy → [] (part vẫn render, ready
 * validation sẽ chặn bằng "at least one question" thay vì crash). */
function parseJsonArray(raw: string): unknown[] {
	try {
		const value: unknown = JSON.parse(raw);
		return Array.isArray(value) ? value : [];
	} catch {
		return [];
	}
}

function parseStringArray(raw: string): string[] {
	return parseJsonArray(raw).filter(
		(item): item is string => typeof item === "string",
	);
}

type GroupsCorruptReason = "malformed" | "non-array" | "shape" | "over-cap";

type GroupsParse = {
	groups: LibraryQuestionGroup[];
	corrupt: boolean;
	reason?: GroupsCorruptReason;
};

/** Cột `groups` → nhóm đã validate. Phân biệt RỖNG (`[]` hợp lệ) vs CORRUPT
 * (JSON hỏng / không phải array / phần tử sai shape / vượt LIBRARY_GROUP_MAX)
 * — corrupt KHÔNG BAO GIỜ bị ghi đè im lặng (#425): nguồn corrupt thực tế là
 * schema siết chặt về sau làm row cũ thành invalid, nên row corrupt phải được
 * log + gắn cờ + chặn ghi đè cho đến khi có xác nhận tường minh. */
function parseGroups(
	raw: string,
	ctx: { testId: string; part: string },
): GroupsParse {
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		console.error("[admin-library] groups corrupt", {
			...ctx,
			reason: "malformed" satisfies GroupsCorruptReason,
		});
		return { groups: [], corrupt: true, reason: "malformed" };
	}
	if (!Array.isArray(value)) {
		console.error("[admin-library] groups corrupt", {
			...ctx,
			reason: "non-array" satisfies GroupsCorruptReason,
		});
		return { groups: [], corrupt: true, reason: "non-array" };
	}
	if (value.length > LIBRARY_GROUP_MAX) {
		console.error("[admin-library] groups corrupt", {
			...ctx,
			reason: "over-cap" satisfies GroupsCorruptReason,
		});
		return { groups: [], corrupt: true, reason: "over-cap" };
	}
	const parsed = libraryQuestionGroupSchema.array().safeParse(value);
	if (parsed.success) return { groups: parsed.data, corrupt: false };
	console.error("[admin-library] groups corrupt", {
		...ctx,
		reason: "shape" satisfies GroupsCorruptReason,
	});
	return { groups: [], corrupt: true, reason: "shape" };
}

/**
 * Cột `questions` → câu đã validate schema; JSON hỏng/phần tử sai shape → []
 * (fail-soft như `groups` — ready validation chặn "at least one question"
 * thay vì crash 500). Trade-off (kongming plan-gate): parse TOÀN MẢNG — một
 * câu hỏng làm cả part rơi về `[]`, trong khi admin `normalizeQuestions`
 * xử lý từng câu; chấp nhận vì dữ liệu hỏng chỉ đến từ ghi ngoài luồng
 * (upsert schema đã chặn từ lúc lưu) và hướng chặn publish vẫn đúng.
 */
function parseQuestions(raw: string): AssignmentQuestion[] {
	const parsed = assignmentQuestionSchema
		.array()
		.max(40)
		.safeParse(parseJsonArray(raw));
	return parsed.success
		? parsed.data.map((q) => ({ ...q, opts: q.opts ?? null }))
		: [];
}

/**
 * Kiểm tra fail-closed xem bài `study_pack_exercise` có đủ điều kiện sửa/tạo ảnh minh hoạ Reading hay không.
 * Đọc trực tiếp JSON raw trong `existing.questions` thay vì `parseQuestions` (vốn fail-soft về `[]` khi >40 câu
 * hoặc có field thừa) để tránh bỏ lọt câu diagram/pin khi dữ liệu DB bất thường.
 */
function isStoredExerciseIllustrationEligible(existing: ExerciseRow): boolean {
	let parsed: unknown;
	try {
		parsed = JSON.parse(existing.questions || "[]");
	} catch {
		return false;
	}
	if (!Array.isArray(parsed)) return false;
	const questions: Array<{ type?: string | null; pin?: unknown }> = [];
	for (const item of parsed) {
		if (!item || typeof item !== "object" || Array.isArray(item)) {
			return false;
		}
		const record = item as Record<string, unknown>;
		if (
			record.type !== undefined &&
			record.type !== null &&
			typeof record.type !== "string"
		) {
			return false;
		}
		questions.push({
			type: typeof record.type === "string" ? record.type : null,
			pin: record.pin,
		});
	}
	const groupsParse = parseGroups(existing.groups, {
		testId: "study_pack_exercise",
		part: existing.id,
	});
	if (groupsParse.corrupt) {
		return false;
	}
	return isReadingExerciseIllustrationEligible({
		skill: existing.skill,
		type: existing.type,
		questions,
		groups: groupsParse.groups,
	});
}

/** Row part → input cho validatePartForReady/validateTestReady. */
function toPartInput(row: PartRow): LibraryPartInput {
	return {
		part: row.part,
		type: row.type,
		title: row.title,
		band: row.band as LibraryPartInput["band"],
		source: row.source,
		intro: row.intro,
		passage: row.passage,
		transcript: row.transcript,
		imageUrl: row.imageUrl,
		questions: parseQuestions(row.questions),
		groups: parseGroups(row.groups, {
			testId: row.testId,
			part: row.part,
		}).groups,
		optionBank: parseStringArray(row.optionBank),
		note: row.note,
		audioName: row.audioName ?? "",
	};
}

const EPOCH_ISO = new Date(0).toISOString();
const MAX_LIST_QUERY_LENGTH = 200;

function formatTimestamp(
	value: Date | null | undefined,
	ctx: { entity: string; id: string; field: string },
): string {
	if (value instanceof Date && !Number.isNaN(value.getTime())) {
		return value.toISOString();
	}
	console.error("[admin-library] invalid timestamp", ctx);
	return EPOCH_ISO;
}

function formatOptionalTimestamp(
	value: Date | null | undefined,
	ctx: { entity: string; id: string; field: string },
): string {
	if (value === null || value === undefined) return "";
	if (value instanceof Date && !Number.isNaN(value.getTime())) {
		return value.toISOString();
	}
	console.error("[admin-library] invalid timestamp", ctx);
	return "";
}

function toPartDto(row: PartRow): LibraryPartDto {
	const groupsState = parseGroups(row.groups, {
		testId: row.testId,
		part: row.part,
	});
	return {
		id: row.id,
		testId: row.testId,
		part: row.part,
		type: row.type,
		title: row.title,
		band: row.band,
		source: row.source,
		intro: row.intro,
		passage: row.passage,
		transcript: row.transcript,
		imageUrl: row.imageUrl,
		questions: parseJsonArray(row.questions),
		groups: groupsState.groups,
		groupsCorrupt: groupsState.corrupt,
		optionBank: parseStringArray(row.optionBank),
		note: row.note,
		audio:
			row.audioKey === null
				? null
				: {
						name: row.audioName ?? "",
						type: row.audioContentType ?? "",
						size: row.audioSize ?? 0,
						uploadedAt: formatOptionalTimestamp(row.audioUploadedAt, {
							entity: "library_test_part",
							id: row.id,
							field: "audioUploadedAt",
						}),
					},
		updatedAt: formatTimestamp(row.updatedAt, {
			entity: "library_test_part",
			id: row.id,
			field: "updatedAt",
		}),
	};
}

function headerFields(row: Omit<LibraryRow, "createdBy">) {
	return {
		id: row.id,
		title: row.title,
		description: row.description,
		skill: row.skill,
		timeLimitSeconds: row.timeLimitSeconds,
		collection: row.collection,
		testGroup: row.testGroup,
		status: row.status,
		createdAt: formatTimestamp(row.createdAt, {
			entity: "library_test",
			id: row.id,
			field: "createdAt",
		}),
		updatedAt: formatTimestamp(row.updatedAt, {
			entity: "library_test",
			id: row.id,
			field: "updatedAt",
		}),
	};
}

/** Slot chuẩn theo skill — part ngoài preset bị chặn ở PUT/DELETE. */
function presetParts(skill: LibrarySkill): string[] {
	return ASSIGNMENT_TEST_PRESETS[skill].slots.map((slot) => slot.part);
}

type LibraryHeaderRow = Omit<LibraryRow, "createdBy">;

interface PartSummaryRow {
	testId: string;
	part: string;
	hasAudio: number;
	questionCount: number;
}

const LIBRARY_TEST_HEADER_COLUMNS = {
	id: libraryTest.id,
	title: libraryTest.title,
	description: libraryTest.description,
	skill: libraryTest.skill,
	timeLimitSeconds: libraryTest.timeLimitSeconds,
	collection: libraryTest.collection,
	testGroup: libraryTest.testGroup,
	status: libraryTest.status,
	createdAt: libraryTest.createdAt,
	updatedAt: libraryTest.updatedAt,
};

function partSummarySelection() {
	return {
		testId: libraryTestPart.testId,
		part: libraryTestPart.part,
		hasAudio:
			sql<number>`CASE WHEN ${libraryTestPart.audioKey} IS NOT NULL THEN 1 ELSE 0 END`
				.mapWith(Number)
				.as("has_audio"),
		questionCount:
			sql<number>`CASE WHEN json_valid(${libraryTestPart.questions}) = 1 THEN COALESCE(json_array_length(${libraryTestPart.questions}), 0) ELSE 0 END`
				.mapWith(Number)
				.as("question_count"),
	};
}

function combineConditions(...parts: Array<SQL | undefined>): SQL | undefined {
	const active = parts.filter((part): part is SQL => part !== undefined);
	return active.length > 0 ? and(...active) : undefined;
}

function mapLibraryTestListItems(
	rows: readonly LibraryHeaderRow[],
	partRows: readonly PartSummaryRow[],
): LibraryTestListItem[] {
	const partsByTest = new Map<string, PartSummaryRow[]>();
	for (const part of partRows) {
		const bucket = partsByTest.get(part.testId) ?? [];
		bucket.push(part);
		partsByTest.set(part.testId, bucket);
	}
	return rows.map((row) => {
		const parts = partsByTest.get(row.id) ?? [];
		const skill = isLibrarySkill(row.skill) ? row.skill : null;
		const hasAllAudio =
			skill === "reading"
				? true // reading không cần audio
				: skill !== null &&
					presetParts(skill).every(
						(slot) =>
							Number(parts.find((part) => part.part === slot)?.hasAudio) === 1,
					);
		return {
			...headerFields(row),
			partCount: parts.length,
			questionCount: parts.reduce(
				(sum, part) =>
					sum + Math.max(0, Math.trunc(Number(part.questionCount) || 0)),
				0,
			),
			hasAllAudio,
		};
	});
}

function toLibraryExerciseView(
	row: typeof libraryExercise.$inferSelect,
): LibraryExerciseView {
	const trimmedAudioKey = row.audioKey?.trim() ?? "";
	const trimmedAudioUrl = row.audioUrl.trim();
	const audioSource: LibraryExerciseView["audioSource"] = trimmedAudioKey
		? "r2"
		: trimmedAudioUrl
			? "external"
			: "none";
	const hasAudio = audioSource !== "none";
	const audioName = hasAudio
		? extractAudioName(trimmedAudioUrl || trimmedAudioKey)
		: "";
	return {
		id: row.id,
		skill: row.skill as LibraryExerciseSkill,
		part: row.part,
		type: row.type,
		title: row.title,
		band: row.band,
		level: row.level,
		intro: row.intro,
		passage: row.passage,
		audioUrl: row.audioUrl,
		hasAudio,
		audioName,
		audioSource,
		youtubeId: row.youtubeId,
		imageUrl: row.imageUrl,
		transcript: row.transcript,
		questions: parseQuestions(row.questions),
		optionBank: parseStringArray(row.optionBank),
		groups: parseGroups(row.groups, {
			testId: "study_pack_exercise",
			part: row.id,
		}).groups,
		sourceUrl: row.sourceUrl ?? null,
		sourceChecksum: row.sourceChecksum ?? null,
		contentVersion: row.contentVersion,
		note: row.note,
		status: row.status === "ready" ? "ready" : "draft",
		createdAt: formatTimestamp(row.createdAt, {
			entity: "library_exercise",
			id: row.id,
			field: "createdAt",
		}),
		updatedAt: formatTimestamp(row.updatedAt, {
			entity: "library_exercise",
			id: row.id,
			field: "updatedAt",
		}),
	};
}

export function adminLibraryRoutes(deps: AdminLibraryDeps) {
	const router = new Hono<AdminEnv>();
	router.onError((error, c) => {
		const causeMessage =
			error instanceof Error && error.cause !== undefined
				? error.cause instanceof Error
					? error.cause.message
					: String(error.cause)
				: undefined;
		const rawMessage = error instanceof Error ? error.message : String(error);
		const safeMessage = rawMessage.startsWith("Failed query:")
			? "Failed query"
			: rawMessage;
		console.error("[admin-library] unhandled error", {
			method: c.req.method,
			path: c.req.path,
			message: safeMessage,
			...(causeMessage ? { cause: causeMessage } : {}),
		});
		return c.json({ error: "internal server error" }, 500);
	});
	// Lazy: `getDb` có thể ném (binding D1 thiếu — readiness test build app
	// với getDb ném lỗi) — chỉ gọi ở request thật sự chạm DB, như kernel.
	let dbRef: Db | undefined;
	const withDb = (): Db => (dbRef ??= deps.getDb());
	const allowedOrigins = Array.isArray(deps.adminOrigins)
		? deps.adminOrigins
		: typeof deps.adminOrigins === "string"
			? [deps.adminOrigins]
			: [];

	const inBackground = (label: string, work: () => Promise<unknown>) => {
		const promise = work().catch((error: unknown) => {
			console.error(`[admin-library] ${label} failed`, { error });
		});
		if (deps.runInBackground) deps.runInBackground(promise);
	};

	async function loadTestRow(testId: string): Promise<LibraryRow | null> {
		const [row] = await withDb()
			.select()
			.from(libraryTest)
			.where(eq(libraryTest.id, testId));
		return row ?? null;
	}

	async function loadPartRow(
		testId: string,
		part: string,
	): Promise<PartRow | null> {
		const [row] = await withDb()
			.select()
			.from(libraryTestPart)
			.where(
				and(eq(libraryTestPart.testId, testId), eq(libraryTestPart.part, part)),
			);
		return row ?? null;
	}

	async function loadPartRows(testId: string): Promise<PartRow[]> {
		return withDb()
			.select()
			.from(libraryTestPart)
			.where(eq(libraryTestPart.testId, testId))
			.orderBy(asc(libraryTestPart.part));
	}

	async function loadTestDetail(
		testId: string,
	): Promise<LibraryTestDetail | null> {
		const row = await loadTestRow(testId);
		if (!row) return null;
		const parts = await loadPartRows(testId);
		return { ...headerFields(row), parts: parts.map(toPartDto) };
	}

	// ---- Guards: requireAdmin (phase 1) + CSRF riêng của /api/admin ----
	router.use("*", createRequireAdmin(deps));
	router.use("*", async (c, next) => {
		if (!WRITE_METHODS.includes(c.req.method)) return next();
		// Cookies SameSite=None nên CSRF phòng bằng Origin check tường minh
		// (fail-closed: Origin thiếu hoặc ngoài adminOrigins → 403).
		const origin = c.req.header("Origin") ?? "";
		if (!allowedOrigins.includes(origin)) {
			return c.json({ error: "origin not allowed" }, 403);
		}
		// Upload audio/ảnh raw + DELETE không có JSON body — bỏ kiểm content-type.
		if (
			isRawBinaryUpload(c.req.method, c.req.path) ||
			c.req.method === "DELETE"
		) {
			return next();
		}
		const contentType = c.req.header("Content-Type") ?? "";
		if (!contentType.toLowerCase().startsWith("application/json")) {
			return c.json({ error: "content-type must be application/json" }, 415);
		}
		return next();
	});

	// ---- GET /tests — list + thống kê parts, sort updatedAt desc, id desc ----
	router.get("/tests", async (c) => {
		const skill = c.req.query("skill");
		let skillCondition: SQL | undefined;
		if (skill !== undefined) {
			if (!isLibrarySkill(skill))
				return c.json({ error: "invalid skill" }, 400);
			skillCondition = eq(libraryTest.skill, skill);
		}
		const status = c.req.query("status");
		let statusCondition: SQL | undefined;
		if (status !== undefined) {
			if (status !== "draft" && status !== "ready") {
				return c.json({ error: "invalid status" }, 400);
			}
			statusCondition = eq(libraryTest.status, status);
		}
		const q = c.req.query("q")?.trim();
		let qCondition: SQL | undefined;
		if (q) {
			if (q.length > MAX_LIST_QUERY_LENGTH) {
				return c.json({ error: "invalid query" }, 400);
			}
			// Dùng instr(lower(...)) thay vì LIKE: Cloudflare D1 siết trần
			// SQLITE_MAX_LIKE_PATTERN_LENGTH = 50 bytes (tiếng Việt/tiêu đề dài
			// dễ nổ 500 LIKE pattern too complex), đồng thời khớp literal %/_.
			qCondition = or(
				sql`instr(lower(${libraryTest.title}), lower(${q})) > 0`,
				sql`instr(lower(${libraryTest.description}), lower(${q})) > 0`,
				sql`instr(lower(${libraryTest.collection}), lower(${q})) > 0`,
				sql`instr(lower(${libraryTest.testGroup}), lower(${q})) > 0`,
			);
		}

		const rawPage = c.req.query("page");
		const rawPageSize = c.req.query("pageSize");
		const parsedPage = parseLibraryTestPageParam(rawPage);
		if (rawPage !== undefined && parsedPage === null) {
			return c.json({ error: "invalid page" }, 400);
		}
		const parsedPageSize = parseLibraryTestPageSizeParam(rawPageSize);
		if (rawPageSize !== undefined && parsedPageSize === null) {
			return c.json({ error: "invalid pageSize" }, 400);
		}

		const rowWhere = combineConditions(
			skillCondition,
			statusCondition,
			qCondition,
		);

		// Unpaginated mode: giữ nguyên contract `{ tests }` và 1 batch 2 statement
		// để tương thích ngược với caller cũ và tránh vượt trần 100 SQL variables của D1.
		if (rawPage === undefined && rawPageSize === undefined) {
			const [rows, partRows] = await withDb().batch([
				withDb()
					.select(LIBRARY_TEST_HEADER_COLUMNS)
					.from(libraryTest)
					.where(rowWhere)
					.orderBy(desc(libraryTest.updatedAt), desc(libraryTest.id)),
				withDb()
					.select(partSummarySelection())
					.from(libraryTestPart)
					.innerJoin(libraryTest, eq(libraryTestPart.testId, libraryTest.id))
					.where(rowWhere),
			]);
			c.header("Cache-Control", "no-store");
			return c.json({ tests: mapLibraryTestListItems(rows, partRows) });
		}

		const page = parsedPage ?? 1;
		const pageSize = parsedPageSize ?? DEFAULT_LIBRARY_TEST_PAGE_SIZE;
		const skillCountWhere = combineConditions(statusCondition, qCondition);
		const statusCountWhere = combineConditions(skillCondition, qCondition);

		const [rows, totalRows, skillGroups, statusGroups] = await withDb().batch([
			withDb()
				.select(LIBRARY_TEST_HEADER_COLUMNS)
				.from(libraryTest)
				.where(rowWhere)
				.orderBy(desc(libraryTest.updatedAt), desc(libraryTest.id))
				.limit(pageSize)
				.offset((page - 1) * pageSize),
			withDb().select({ total: count() }).from(libraryTest).where(rowWhere),
			withDb()
				.select({ skill: libraryTest.skill, n: count() })
				.from(libraryTest)
				.where(skillCountWhere)
				.groupBy(libraryTest.skill),
			withDb()
				.select({ status: libraryTest.status, n: count() })
				.from(libraryTest)
				.where(statusCountWhere)
				.groupBy(libraryTest.status),
		]);

		const pageIds = rows.map((row) => row.id);
		const partRows =
			pageIds.length > 0
				? await withDb()
						.select(partSummarySelection())
						.from(libraryTestPart)
						.where(inArray(libraryTestPart.testId, pageIds))
				: [];

		const total = Number(totalRows[0]?.total) || 0;
		const totalPages = Math.max(1, Math.ceil(total / pageSize));
		const counts: LibraryTestListCounts = {
			skill: { reading: 0, listening: 0 },
			status: { draft: 0, ready: 0 },
		};
		for (const row of skillGroups) {
			const value = Number(row.n) || 0;
			if (row.skill === "reading") counts.skill.reading = value;
			else if (row.skill === "listening") counts.skill.listening = value;
		}
		for (const row of statusGroups) {
			const value = Number(row.n) || 0;
			if (row.status === "draft") counts.status.draft = value;
			else if (row.status === "ready") counts.status.ready = value;
		}

		const tests = mapLibraryTestListItems(rows, partRows);
		c.header("Cache-Control", "no-store");
		return c.json({
			tests,
			total,
			page,
			pageSize,
			totalPages,
			counts,
		} satisfies LibraryTestListPageResponse);
	});

	// ---- POST /tests — tạo header, luôn draft ----
	router.post("/tests", async (c) => {
		const body = await readBody(c, libraryTestCreateSchema);
		if (!body.ok) return body.response;
		// requireAdmin đã qua nhưng không set ctx — đọc lại session cho
		// `createdBy` (lookup thứ 2 chỉ trên đường tạo đề, chấp nhận được).
		const session = await deps.getSessionUser(c.req.raw.headers);
		if (!session) return c.json({ error: "unauthorized" }, 401);
		const id = crypto.randomUUID();
		await withDb()
			.insert(libraryTest)
			.values({
				id,
				title: body.data.title,
				description: body.data.description || null,
				skill: body.data.skill,
				timeLimitSeconds: body.data.timeLimitSeconds,
				collection: body.data.collection || null,
				testGroup: body.data.testGroup || null,
				status: "draft",
				createdBy: session.userId,
			});
		return c.json({ id } satisfies CreatedResponse, 201);
	});

	// ---- GET /tests/facets — danh sách collection/group distinct cho gợi ý tạo đề ----
	router.get("/tests/facets", async (c) => {
		const [collectionRows, groupRows] = await withDb().batch([
			withDb()
				.selectDistinct({ value: libraryTest.collection })
				.from(libraryTest)
				.where(
					and(
						isNotNull(libraryTest.collection),
						sql`trim(${libraryTest.collection}) != ''`,
					),
				),
			withDb()
				.selectDistinct({ value: libraryTest.testGroup })
				.from(libraryTest)
				.where(
					and(
						isNotNull(libraryTest.testGroup),
						sql`trim(${libraryTest.testGroup}) != ''`,
					),
				),
		]);
		const normalizeDistinct = (
			rows: ReadonlyArray<{ value: string | null }>,
		): string[] => {
			const set = new Set<string>();
			for (const row of rows) {
				const trimmed = row.value?.trim();
				if (trimmed) set.add(trimmed);
			}
			return [...set].sort();
		};
		c.header("Cache-Control", "no-store");
		return c.json({
			collections: normalizeDistinct(collectionRows),
			groups: normalizeDistinct(groupRows),
		} satisfies LibraryTestFacetsResponse);
	});

	// ---- GET /tests/:id — header + parts DTO (không lộ audioKey) ----
	router.get("/tests/:id", async (c) => {
		const detail = await loadTestDetail(c.req.param("id"));
		if (!detail) return libraryError(c, 404, "TEST_NOT_FOUND");
		return c.json(detail);
	});

	// ---- PATCH /tests/:id — header + status; skill bất immutable ----
	router.patch("/tests/:id", async (c) => {
		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
			return c.json({ error: "invalid body" }, 400);
		}
		if ("skill" in raw) {
			return libraryError(c, 400, "SKILL_IMMUTABLE");
		}
		let status: "draft" | "ready" | undefined;
		if ("status" in raw) {
			const requested: unknown = raw.status;
			if (requested === "draft" || requested === "ready") {
				status = requested;
			} else {
				return c.json({ error: "invalid body" }, 400);
			}
		}
		const rest: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(raw)) {
			if (key !== "status") rest[key] = value;
		}
		const parsed = libraryTestUpdateSchema.safeParse(rest);
		if (!parsed.success) return c.json({ error: "invalid body" }, 400);

		const testId = c.req.param("id");
		const test = await loadTestRow(testId);
		if (!test) return libraryError(c, 404, "TEST_NOT_FOUND");
		if (!isLibrarySkill(test.skill)) {
			return c.json({ error: "corrupt test skill" }, 500);
		}

		const set: Partial<typeof libraryTest.$inferInsert> = {};
		if (parsed.data.title !== undefined) set.title = parsed.data.title;
		if (parsed.data.description !== undefined) {
			set.description = parsed.data.description || null;
		}
		if (parsed.data.timeLimitSeconds !== undefined) {
			set.timeLimitSeconds = parsed.data.timeLimitSeconds;
		}
		if (parsed.data.collection !== undefined) {
			set.collection = parsed.data.collection || null;
		}
		if (parsed.data.testGroup !== undefined) {
			set.testGroup = parsed.data.testGroup || null;
		}
		if (status === "ready") {
			const parts = await loadPartRows(testId);
			// #425 — đề có part groups corrupt không được phát hành: toPartInput
			// fallback [] thành "nhóm ngầm" hợp lệ → validate sẽ pass im lặng.
			const corruptPart = parts.find(
				(row) => parseGroups(row.groups, { testId, part: row.part }).corrupt,
			);
			if (corruptPart) return libraryError(c, 409, "GROUPS_CORRUPT");
			const issues = validateTestReady(test.skill, parts.map(toPartInput));
			if (issues.length > 0) {
				return c.json({ error: "NOT_READY", code: "NOT_READY", issues }, 400);
			}
			set.status = "ready";
		} else if (status === "draft") {
			set.status = "draft";
		}
		if (Object.keys(set).length > 0) {
			await withDb()
				.update(libraryTest)
				.set(set)
				.where(eq(libraryTest.id, testId));
		}
		const detail = await loadTestDetail(testId);
		return c.json(detail);
	});

	// ---- DELETE /tests/:id — batch xoá header + parts, dọn audio nền ----
	router.delete("/tests/:id", async (c) => {
		const testId = c.req.param("id");
		const test = await loadTestRow(testId);
		if (!test) return libraryError(c, 404, "TEST_NOT_FOUND");
		const parts = await loadPartRows(testId);
		const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			withDb()
				.delete(libraryTestPart)
				.where(eq(libraryTestPart.testId, testId)),
			withDb().delete(libraryTest).where(eq(libraryTest.id, testId)),
		];
		await withDb().batch(statements);
		// Object R2 xoá SAU khi row đã biến mất — hỏng giữa chừng chỉ để
		// object mồ côi (dọn tay), không bao giờ để row trỏ object thiếu.
		const store = deps.getLibraryAudioStore?.();
		const keys = parts
			.map((part) => part.audioKey)
			.filter((key): key is string => key !== null);
		if (store && keys.length > 0) {
			inBackground("delete audio objects of test", () =>
				Promise.all(keys.map((key) => store.delete(key))),
			);
		}
		return c.json({ ok: true });
	});

	// ---- PUT /tests/:id/parts/:part — upsert một slot theo preset ----
	router.put("/tests/:id/parts/:part", async (c) => {
		const testId = c.req.param("id");
		const test = await loadTestRow(testId);
		if (!test) return libraryError(c, 404, "TEST_NOT_FOUND");
		if (!isLibrarySkill(test.skill)) {
			return c.json({ error: "corrupt test skill" }, 500);
		}
		const part = c.req.param("part");
		if (!presetParts(test.skill).includes(part)) {
			return libraryError(c, 404, "PART_NOT_FOUND");
		}
		const body = await readBody(c, libraryPartUpsertSchema);
		if (!body.ok) return body.response;
		if (body.data.part !== part) {
			return c.json({ error: "invalid body" }, 400);
		}
		// #425 — groups corrupt không bao giờ bị ghi đè im lặng: đọc row hiện có
		// TRƯỚC khi ghi (tái dùng cho ready-check bên dưới, không query 2 lần).
		const existing = await loadPartRow(testId, part);
		const groupsState = existing
			? parseGroups(existing.groups, { testId, part })
			: { groups: [], corrupt: false };
		if (body.data.discardCorruptGroups === true && !groupsState.corrupt) {
			// Snapshot stale: client nghĩ corrupt nhưng row đã sạch — bắt reload
			// trước khi cho destructive-clear đè dữ liệu hợp lệ.
			return libraryError(c, 409, "GROUPS_NOT_CORRUPT");
		}
		if (groupsState.corrupt && body.data.discardCorruptGroups !== true) {
			// BẤT KỂ payload groups (rỗng hay soạn lại — UI có thể sinh non-empty
			// từ dữ liệu ngầm qua addGroup mà admin không thấy corrupt).
			return libraryError(c, 409, "GROUPS_CORRUPT");
		}
		if (groupsState.corrupt) {
			console.error("[admin-library] corrupt groups discarded explicitly", {
				testId,
				part,
				reason: groupsState.reason,
				groupsCount: body.data.groups.length,
			});
		}
		if (test.status === "ready") {
			// Test đã ready: part chỉnh được nhưng phải đạt luật ready. Validate
			// trên trạng thái HIỆU LỰC — audioName là của row hiện có (route
			// giữ nguyên cột audio, client không khai), không phải của payload.
			// `existing` đã load ở guard groups corrupt phía trên.
			const effective: LibraryPartInput = {
				...body.data,
				audioName: existing?.audioName ?? "",
			};
			const issues = validatePartForReady(test.skill, effective);
			if (issues.length > 0) {
				return c.json({ error: "NOT_READY", code: "NOT_READY", issues }, 400);
			}
		}
		// Cố ý KHÔNG đụng cột audio* — audioName/key chỉ do route upload
		// audio set, client không tự khai (đề listening ready cần audio thật).
		const content = {
			type: body.data.type,
			title: body.data.title,
			band: body.data.band,
			source: body.data.source,
			intro: body.data.intro,
			passage: body.data.passage,
			transcript: body.data.transcript,
			imageUrl: body.data.imageUrl,
			questions: JSON.stringify(body.data.questions),
			optionBank: JSON.stringify(body.data.optionBank),
			groups: JSON.stringify(body.data.groups),
			note: body.data.note,
		};
		await withDb()
			.insert(libraryTestPart)
			.values({ id: crypto.randomUUID(), testId, part, ...content })
			.onConflictDoUpdate({
				target: [libraryTestPart.testId, libraryTestPart.part],
				set: content,
			});
		const row = await loadPartRow(testId, part);
		if (!row) return libraryError(c, 404, "PART_NOT_FOUND");
		return c.json({ part: toPartDto(row) });
	});

	// ---- DELETE /tests/:id/parts/:part — chặn khi test ready ----
	router.delete("/tests/:id/parts/:part", async (c) => {
		const testId = c.req.param("id");
		const test = await loadTestRow(testId);
		if (!test) return libraryError(c, 404, "TEST_NOT_FOUND");
		if (test.status === "ready") {
			// Phải hạ draft trước — xoá part của đề ready làm hỏng đề đã phát hành.
			return libraryError(c, 409, "NOT_READY");
		}
		const part = c.req.param("part");
		const row = await loadPartRow(testId, part);
		if (!row) return libraryError(c, 404, "PART_NOT_FOUND");
		await withDb()
			.delete(libraryTestPart)
			.where(eq(libraryTestPart.id, row.id));
		if (row.audioKey !== null) {
			const store = deps.getLibraryAudioStore?.();
			const audioKey = row.audioKey;
			if (store)
				inBackground("delete audio of part", () => store.delete(audioKey));
		}
		return c.json({ ok: true });
	});

	// ---- PUT /tests/:id/parts/:part/audio — raw upload (listening only) ----
	router.put("/tests/:id/parts/:part/audio", async (c) => {
		const store = deps.getLibraryAudioStore?.();
		if (!store) return libraryError(c, 503, LIBRARY_AUDIO_DISABLED);
		// #681: lọc header/đuôi rẻ TRƯỚC khi đụng D1 — request rác không tốn
		// truy vấn `loadTestRow`.
		const lengthHeader = c.req.header("Content-Length");
		const size =
			lengthHeader !== undefined && /^\d+$/.test(lengthHeader)
				? Number(lengthHeader)
				: Number.NaN;
		if (!(size > 0)) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return libraryError(c, 400, "INVALID_AUDIO");
		}
		if (size > LIBRARY_AUDIO_MAX_BYTES) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return libraryError(c, 413, "AUDIO_TOO_LARGE");
		}
		const contentType = normalizeMediaType(c.req.header("Content-Type") ?? "");
		if (!Object.hasOwn(LIBRARY_AUDIO_MIME, contentType)) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return libraryError(c, 415, "UNSUPPORTED_AUDIO_TYPE");
		}
		let name: string | null = null;
		try {
			name = sanitizeMediaFileName(
				decodeURIComponent(c.req.header("X-File-Name") ?? ""),
			);
		} catch {
			name = null;
		}
		// Tên bắt buộc: đề listening ready cần audioName; upload vô danh tạo
		// trạng thái không bao giờ ready được.
		if (!name) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return libraryError(c, 400, "INVALID_AUDIO");
		}
		if (!libraryAudioExtensionMatches(name, contentType)) {
			await c.req.raw.body?.cancel().catch(() => undefined);
			return libraryError(c, 415, "UNSUPPORTED_AUDIO_TYPE");
		}
		const requestBody = c.req.raw.body;
		if (requestBody === null) return libraryError(c, 400, "INVALID_AUDIO");

		const testId = c.req.param("id");
		const test = await loadTestRow(testId);
		if (!test) {
			await requestBody.cancel().catch(() => undefined);
			return libraryError(c, 404, "TEST_NOT_FOUND");
		}
		if (test.skill !== "listening") {
			// Đề reading không có audio; writing/speaking không thuộc thư viện.
			await requestBody.cancel().catch(() => undefined);
			return libraryError(c, 400, "INVALID_AUDIO");
		}
		const part = c.req.param("part");
		if (!presetParts("listening").includes(part)) {
			await requestBody.cancel().catch(() => undefined);
			return libraryError(c, 404, "PART_NOT_FOUND");
		}

		// #681: đọc sớm tối đa 64 byte đầu (không đệm RAM) kiểm chữ ký nhị
		// phân chống polyglot trước khi ghi kho.
		let peeked: PeekedStream;
		try {
			peeked = await peekStream(
				requestBody,
				Math.min(QUIZ_MEDIA_MAGIC_PEEK_BYTES, size + 1),
			);
		} catch (error) {
			console.error("[admin-library] audio upload stream failed", { error });
			return c.json({ error: "audio upload failed" }, 500);
		}
		if (
			(peeked.ended && peeked.readBytes !== size) ||
			peeked.readBytes > size
		) {
			await peeked.abort("size mismatch");
			return libraryError(c, 400, "INVALID_AUDIO");
		}
		if (!matchesLibraryAudioMagic(contentType, peeked.head, size)) {
			await peeked.abort("unsupported audio type");
			return libraryError(c, 415, "UNSUPPORTED_AUDIO_TYPE");
		}

		// CAS theo key cũ: đọc TRƯỚC khi ghi object mới (D1 không có
		// transaction — thua CAS thì huỷ object mới, không đụng key cũ).
		const existing = await loadPartRow(testId, part);
		const oldKey = existing?.audioKey ?? null;
		const newKey = `library/${testId}/${part}/${crypto.randomUUID()}`;
		const discardNew = () =>
			inBackground("discard new audio object", () => store.delete(newKey));
		try {
			await store.put(newKey, peeked.stream, { contentType, size });
		} catch (error) {
			await peeked.abort("store error");
			discardNew();
			if (error instanceof MediaSizeMismatchError) {
				return libraryError(c, 400, "INVALID_AUDIO");
			}
			console.error("[admin-library] audio upload failed", { error });
			return c.json({ error: "audio upload failed" }, 500);
		}

		const uploadedAt = new Date();
		const audioSet = {
			audioKey: newKey,
			audioName: name,
			audioContentType: contentType,
			audioSize: size,
			audioUploadedAt: uploadedAt,
		};
		try {
			// Slot chưa có row → insert mới; có row → update theo CAS key cũ.
			const updated = await withDb()
				.insert(libraryTestPart)
				.values({ id: crypto.randomUUID(), testId, part, ...audioSet })
				.onConflictDoUpdate({
					target: [libraryTestPart.testId, libraryTestPart.part],
					set: audioSet,
					setWhere:
						oldKey === null
							? isNull(libraryTestPart.audioKey)
							: eq(libraryTestPart.audioKey, oldKey),
				})
				.returning({ id: libraryTestPart.id });
			if (updated.length === 0) {
				discardNew();
				return libraryError(c, 409, AUDIO_CHANGED);
			}
		} catch (error) {
			// Row update hỏng sau khi object đã ghi: huỷ object mới, GIỮ key cũ
			// — row vẫn trỏ đúng object đang tồn tại.
			discardNew();
			console.error("[admin-library] audio row update failed", { error });
			return c.json({ error: "audio upload failed" }, 500);
		}
		if (oldKey !== null) {
			// Xoá key cũ chỉ chạy nền: fail (R2 lỗi) → orphan R2 chấp nhận được
			// (được log ở inBackground); row đã trỏ key mới nên audio vẫn phát đúng.
			inBackground("delete old audio object", () => store.delete(oldKey));
		}
		return c.json({
			audio: {
				name,
				type: contentType,
				size,
				uploadedAt: uploadedAt.toISOString(),
			},
		});
	});

	// ---- GET /tests/:id/parts/:part/audio — stream (chưa Range, xem spec Risks) ----
	router.get("/tests/:id/parts/:part/audio", async (c) => {
		const store = deps.getLibraryAudioStore?.();
		if (!store) return libraryError(c, 503, LIBRARY_AUDIO_DISABLED);
		const testId = c.req.param("id");
		if (!(await loadTestRow(testId)))
			return libraryError(c, 404, "TEST_NOT_FOUND");
		const row = await loadPartRow(testId, c.req.param("part"));
		if (!row || row.audioKey === null) {
			return libraryError(c, 404, "PART_NOT_FOUND");
		}
		const audioKey = row.audioKey;
		const object = await store.get(audioKey);
		if (!object) return libraryError(c, 404, "PART_NOT_FOUND");
		return mediaObjectResponse(object, {
			mediaType: row.audioContentType,
			mediaName: row.audioName,
		});
	});

	// ---- DELETE /tests/:id/parts/:part/audio — chặn khi test ready ----
	router.delete("/tests/:id/parts/:part/audio", async (c) => {
		const store = deps.getLibraryAudioStore?.();
		if (!store) return libraryError(c, 503, LIBRARY_AUDIO_DISABLED);
		const testId = c.req.param("id");
		const test = await loadTestRow(testId);
		if (!test) return libraryError(c, 404, "TEST_NOT_FOUND");
		if (test.status === "ready") {
			return libraryError(c, 409, "NOT_READY");
		}
		const part = c.req.param("part");
		const row = await loadPartRow(testId, part);
		if (!row || row.audioKey === null) return c.json({ ok: true });
		const oldKey = row.audioKey;
		const updated = await withDb()
			.update(libraryTestPart)
			.set({
				audioKey: null,
				audioName: null,
				audioContentType: null,
				audioSize: null,
				audioUploadedAt: null,
			})
			.where(
				and(
					eq(libraryTestPart.testId, testId),
					eq(libraryTestPart.part, part),
					eq(libraryTestPart.audioKey, oldKey),
				),
			)
			.returning({ id: libraryTestPart.id });
		if (updated.length === 0) {
			// Thua CAS với upload song song — re-read: đã bị ai xoá rồi thì
			// coi như mong muốn đạt được, giữ idempotent (precedent Speaking).
			const reread = await loadPartRow(testId, part);
			if (reread?.audioKey !== null) {
				return libraryError(c, 409, AUDIO_CHANGED);
			}
			return c.json({ ok: true });
		}
		inBackground("delete audio object", () => store.delete(oldKey));
		return c.json({ ok: true });
	});

	// ---- /exercises — bài tập thư viện hệ thống cho bộ đề (#533) ----
	router.get("/exercises", async (c) => {
		const conditions = [];
		const skill = c.req.query("skill");
		if (skill !== undefined) {
			if (!(LIBRARY_EXERCISE_SKILLS as readonly string[]).includes(skill)) {
				return c.json({ error: "invalid skill" }, 400);
			}
			conditions.push(eq(libraryExercise.skill, skill));
		}
		const status = c.req.query("status");
		if (status !== undefined) {
			if (status !== "draft" && status !== "ready") {
				return c.json({ error: "invalid status" }, 400);
			}
			conditions.push(eq(libraryExercise.status, status));
		}
		const rows = await withDb()
			.select()
			.from(libraryExercise)
			.where(conditions.length > 0 ? and(...conditions) : undefined)
			.orderBy(
				desc(libraryExercise.updatedAt),
				desc(libraryExercise.createdAt),
				asc(libraryExercise.id),
			);
		return c.json({ exercises: rows.map(toLibraryExerciseView) });
	});

	router.post("/exercises", async (c) => {
		const body = await readBody(c, libraryExerciseCreateSchema);
		if (!body.ok) return body.response;
		const session = await deps.getSessionUser(c.req.raw.headers);
		if (!session) return c.json({ error: "unauthorized" }, 401);

		const id = crypto.randomUUID();
		const now = new Date();
		await withDb()
			.insert(libraryExercise)
			.values({
				id,
				skill: body.data.skill,
				part: body.data.part,
				type: body.data.type,
				title: body.data.title,
				band: body.data.band,
				level: body.data.level,
				intro: body.data.intro,
				passage: body.data.passage,
				audioUrl: body.data.audioUrl,
				youtubeId: body.data.youtubeId ?? null,
				imageUrl: body.data.imageUrl,
				transcript: body.data.transcript,
				questions: JSON.stringify(body.data.questions),
				optionBank: JSON.stringify(body.data.optionBank),
				groups: JSON.stringify(body.data.groups),
				sourceUrl: body.data.sourceUrl?.trim() || null,
				sourceChecksum: body.data.sourceChecksum?.trim() || null,
				contentVersion: body.data.contentVersion,
				note: body.data.note,
				status: body.data.status,
				createdBy: session.userId,
				createdAt: now,
				updatedAt: now,
			});
		const [created] = await withDb()
			.select()
			.from(libraryExercise)
			.where(eq(libraryExercise.id, id));
		if (!created) return c.json({ error: "exercise creation failed" }, 500);
		return c.json({ exercise: toLibraryExerciseView(created) }, 201);
	});

	async function loadExerciseRow(
		exerciseId: string,
	): Promise<ExerciseRow | null> {
		const [row] = await withDb()
			.select()
			.from(libraryExercise)
			.where(eq(libraryExercise.id, exerciseId));
		return row ?? null;
	}

	function scheduleManagedImageCleanup(oldImageUrl: string) {
		const store = deps.getLibraryAudioStore?.();
		if (!store) return;
		if (!extractManagedExerciseImageFilename(oldImageUrl)) return;
		inBackground("cleanup unreferenced exercise image", () =>
			cleanupUnreferencedManagedExerciseImage(withDb(), store, oldImageUrl),
		);
	}

	function scheduleManagedAudioCleanup(oldAudioKey: string | null | undefined) {
		const store = deps.getLibraryAudioStore?.();
		if (!store) return;
		if (!isManagedExerciseAudioKey(oldAudioKey)) return;
		inBackground("cleanup unreferenced exercise audio", () =>
			cleanupUnreferencedManagedExerciseAudio(withDb(), store, oldAudioKey),
		);
	}

	router.get("/exercises/:id", async (c) => {
		const existing = await loadExerciseRow(c.req.param("id"));
		if (!existing) {
			return exerciseAudioError(
				c,
				404,
				EXERCISE_AUDIO_ERROR_CODES.EXERCISE_NOT_FOUND,
				"exercise not found",
			);
		}
		return c.json({ exercise: toLibraryExerciseView(existing) });
	});

	router.get("/exercises/:id/audio", async (c) => {
		const existing = await loadExerciseRow(c.req.param("id"));
		if (
			!existing ||
			(!existing.audioUrl.trim() && !(existing.audioKey?.trim() ?? ""))
		) {
			return c.json({ error: "audio not found" }, 404);
		}
		const audioName =
			extractAudioName(existing.audioUrl.trim() || existing.audioKey || "") ||
			"listening.mp3";
		return serveStudyPackAudio({
			audioKey: existing.audioKey,
			audioUrl: existing.audioUrl,
			audioName,
			rangeHeader: c.req.header("Range"),
			ifNoneMatch: c.req.header("If-None-Match"),
			getLibraryAudioStore: deps.getLibraryAudioStore,
			fetchExternalAudio: deps.fetchExternalAudio,
		});
	});

	router.put("/exercises/:id/audio", async (c) => {
		const cancelBody = () => c.req.raw.body?.cancel().catch(() => undefined);
		const store = deps.getLibraryAudioStore?.();
		if (!store) {
			await cancelBody();
			return exerciseAudioError(
				c,
				503,
				EXERCISE_AUDIO_ERROR_CODES.LIBRARY_AUDIO_DISABLED,
			);
		}

		const lengthHeader = c.req.header("Content-Length");
		const size =
			lengthHeader !== undefined && /^\d+$/.test(lengthHeader)
				? Number(lengthHeader)
				: Number.NaN;
		if (!Number.isSafeInteger(size) || size <= 0) {
			await cancelBody();
			return exerciseAudioError(
				c,
				400,
				EXERCISE_AUDIO_ERROR_CODES.INVALID_AUDIO,
			);
		}
		if (size > LIBRARY_AUDIO_MAX_BYTES) {
			await cancelBody();
			return exerciseAudioError(
				c,
				413,
				EXERCISE_AUDIO_ERROR_CODES.AUDIO_TOO_LARGE,
			);
		}
		const contentType = normalizeMediaType(c.req.header("Content-Type") ?? "");
		if (!Object.hasOwn(LIBRARY_AUDIO_MIME, contentType)) {
			await cancelBody();
			return exerciseAudioError(
				c,
				415,
				EXERCISE_AUDIO_ERROR_CODES.UNSUPPORTED_AUDIO_TYPE,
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
		if (!name) {
			await cancelBody();
			return exerciseAudioError(
				c,
				400,
				EXERCISE_AUDIO_ERROR_CODES.INVALID_AUDIO,
			);
		}
		if (!libraryAudioExtensionMatches(name, contentType)) {
			await cancelBody();
			return exerciseAudioError(
				c,
				415,
				EXERCISE_AUDIO_ERROR_CODES.UNSUPPORTED_AUDIO_TYPE,
			);
		}
		const requestBody = c.req.raw.body;
		if (requestBody === null) {
			return exerciseAudioError(
				c,
				400,
				EXERCISE_AUDIO_ERROR_CODES.INVALID_AUDIO,
			);
		}

		const id = c.req.param("id");
		const existing = await loadExerciseRow(id);
		if (!existing) {
			await cancelBody();
			return exerciseAudioError(
				c,
				404,
				EXERCISE_AUDIO_ERROR_CODES.EXERCISE_NOT_FOUND,
			);
		}
		if (existing.skill !== "listening") {
			await cancelBody();
			return exerciseAudioError(
				c,
				422,
				EXERCISE_AUDIO_ERROR_CODES.EXERCISE_AUDIO_NOT_SUPPORTED,
			);
		}

		let peeked: PeekedStream;
		try {
			peeked = await peekStream(
				requestBody,
				Math.min(QUIZ_MEDIA_MAGIC_PEEK_BYTES, size + 1),
			);
		} catch (error) {
			console.error("[admin-library] exercise audio stream failed", { error });
			return c.json({ error: "audio upload failed" }, 500);
		}
		if (
			(peeked.ended && peeked.readBytes !== size) ||
			peeked.readBytes > size
		) {
			await peeked.abort("size mismatch");
			return exerciseAudioError(
				c,
				400,
				EXERCISE_AUDIO_ERROR_CODES.INVALID_AUDIO,
			);
		}
		if (!matchesLibraryAudioMagic(contentType, peeked.head, size)) {
			await peeked.abort("unsupported audio type");
			return exerciseAudioError(
				c,
				415,
				EXERCISE_AUDIO_ERROR_CODES.UNSUPPORTED_AUDIO_TYPE,
			);
		}

		const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120) || "ex";
		const ext = AUDIO_EXT_BY_MIME[contentType] ?? "mp3";
		const newKey = `study-packs/admin-exercises/${safeId}/${crypto.randomUUID()}.${ext}`;
		const discardNew = () =>
			inBackground("discard new exercise audio object", () =>
				store.delete(newKey),
			);

		try {
			await store.put(newKey, peeked.stream, { contentType, size });
		} catch (error) {
			await peeked.abort("store error");
			discardNew();
			if (error instanceof MediaSizeMismatchError) {
				return exerciseAudioError(
					c,
					400,
					EXERCISE_AUDIO_ERROR_CODES.INVALID_AUDIO,
				);
			}
			console.error("[admin-library] exercise audio upload failed", { error });
			return c.json({ error: "audio upload failed" }, 500);
		}

		const nextUpdatedAt = new Date(
			Math.max(Date.now(), existing.updatedAt.getTime() + 1),
		);
		const nextUpdatedAtMs = nextUpdatedAt.getTime();
		const nextAudioName = extractAudioName(newKey);

		let updatedRows: ExerciseRow[];
		let propagatedRows: Array<{ id: string }>;
		try {
			[updatedRows, propagatedRows] = await withDb().batch([
				withDb()
					.update(libraryExercise)
					.set({
						audioKey: newKey,
						audioUrl: "",
						updatedAt: nextUpdatedAt,
					})
					.where(
						and(
							eq(libraryExercise.id, id),
							eq(libraryExercise.skill, "listening"),
							existing.audioKey === null
								? isNull(libraryExercise.audioKey)
								: eq(libraryExercise.audioKey, existing.audioKey),
							eq(libraryExercise.audioUrl, existing.audioUrl),
							eq(libraryExercise.updatedAt, existing.updatedAt),
						),
					)
					.returning(),
				withDb()
					.update(assignmentPrompt)
					.set({
						audioKey: newKey,
						audioUrl: "",
						audioName: nextAudioName,
					})
					.where(
						sql`${buildExerciseRefCondition(id)}
							AND ${assignmentPrompt.skill} = 'listening'
							AND EXISTS (
								SELECT 1 FROM ${libraryExercise}
								WHERE ${libraryExercise.id} = ${id}
									AND ${libraryExercise.audioKey} = ${newKey}
									AND ${libraryExercise.status} = 'ready'
									AND ${libraryExercise.updatedAt} = ${nextUpdatedAtMs}
							)`,
					)
					.returning({ id: assignmentPrompt.id }),
			]);
		} catch (error) {
			discardNew();
			console.error("[admin-library] exercise audio db update failed", {
				error,
			});
			return c.json({ error: "audio upload failed" }, 500);
		}

		const updated = updatedRows[0];
		if (!updated) {
			discardNew();
			const reread = await loadExerciseRow(id);
			if (!reread) {
				return exerciseAudioError(
					c,
					404,
					EXERCISE_AUDIO_ERROR_CODES.EXERCISE_NOT_FOUND,
				);
			}
			return exerciseAudioError(
				c,
				409,
				EXERCISE_AUDIO_ERROR_CODES.AUDIO_CHANGED,
			);
		}

		scheduleManagedAudioCleanup(existing.audioKey);
		return c.json(
			{
				exercise: toLibraryExerciseView(updated),
				propagatedCount: propagatedRows.length,
			} satisfies AdminLibraryExerciseAudioResponse,
			200,
		);
	});

	router.delete("/exercises/:id/audio", async (c) => {
		const store = deps.getLibraryAudioStore?.();
		if (!store) {
			return exerciseAudioError(
				c,
				503,
				EXERCISE_AUDIO_ERROR_CODES.LIBRARY_AUDIO_DISABLED,
			);
		}
		const id = c.req.param("id");
		const existing = await loadExerciseRow(id);
		if (!existing) {
			return exerciseAudioError(
				c,
				404,
				EXERCISE_AUDIO_ERROR_CODES.EXERCISE_NOT_FOUND,
			);
		}
		if (existing.skill !== "listening") {
			return exerciseAudioError(
				c,
				422,
				EXERCISE_AUDIO_ERROR_CODES.EXERCISE_AUDIO_NOT_SUPPORTED,
			);
		}
		if (existing.status === "ready") {
			return exerciseAudioError(
				c,
				409,
				EXERCISE_AUDIO_ERROR_CODES.EXERCISE_AUDIO_READY_LOCKED,
			);
		}
		if (!(existing.audioKey?.trim() ?? "") && !existing.audioUrl.trim()) {
			return c.json({ exercise: toLibraryExerciseView(existing) }, 200);
		}

		const nextUpdatedAt = new Date(
			Math.max(Date.now(), existing.updatedAt.getTime() + 1),
		);
		const oldAudioKey = existing.audioKey ?? "";
		const [updated] = await withDb()
			.update(libraryExercise)
			.set({
				audioKey: null,
				audioUrl: "",
				updatedAt: nextUpdatedAt,
			})
			.where(
				and(
					eq(libraryExercise.id, id),
					eq(libraryExercise.skill, "listening"),
					eq(libraryExercise.status, "draft"),
					sql`COALESCE(${libraryExercise.audioKey}, '') = ${oldAudioKey}`,
					eq(libraryExercise.audioUrl, existing.audioUrl),
					eq(libraryExercise.updatedAt, existing.updatedAt),
				),
			)
			.returning();

		if (!updated) {
			const reread = await loadExerciseRow(id);
			if (!reread) {
				return exerciseAudioError(
					c,
					404,
					EXERCISE_AUDIO_ERROR_CODES.EXERCISE_NOT_FOUND,
				);
			}
			if (reread.status === "ready") {
				return exerciseAudioError(
					c,
					409,
					EXERCISE_AUDIO_ERROR_CODES.EXERCISE_AUDIO_READY_LOCKED,
				);
			}
			return exerciseAudioError(
				c,
				409,
				EXERCISE_AUDIO_ERROR_CODES.AUDIO_CHANGED,
			);
		}

		scheduleManagedAudioCleanup(existing.audioKey);
		return c.json({ exercise: toLibraryExerciseView(updated) }, 200);
	});

	async function persistAndApplyGeneratedOrUploadedImage(
		c: Context<AdminEnv>,
		opts: {
			exercise: ExerciseRow;
			store: MediaStore;
			contentType: VocabImageMime;
			size: number;
			stream: ReadableStream<Uint8Array>;
			onStoreError?: () => Promise<void>;
		},
	): Promise<Response> {
		const ext = IMAGE_EXT_BY_MIME[opts.contentType];
		const storedFilename = `spex-${crypto.randomUUID()}.${ext}`;
		const newKey = `${LIBRARY_IMAGE_R2_PREFIX}${storedFilename}`;
		const newUrl = `/public/library-images/${storedFilename}`;
		const discardNew = () =>
			inBackground("discard new exercise image object", () =>
				opts.store.delete(newKey),
			);

		try {
			await opts.store.put(newKey, opts.stream, {
				contentType: opts.contentType,
				size: opts.size,
			});
		} catch (error) {
			await opts.onStoreError?.();
			discardNew();
			if (error instanceof MediaSizeMismatchError) {
				return exerciseImageError(
					c,
					400,
					EXERCISE_IMAGE_ERROR_CODES.INVALID_IMAGE,
				);
			}
			console.error("[admin-library] exercise image store failed", { error });
			return c.json({ error: "image upload failed" }, 500);
		}

		let result: Awaited<ReturnType<typeof updateExerciseImageAtomic>>;
		try {
			result = await updateExerciseImageAtomic(withDb(), {
				exerciseId: opts.exercise.id,
				oldImageUrl: opts.exercise.imageUrl,
				newImageUrl: newUrl,
			});
		} catch (error) {
			discardNew();
			console.error("[admin-library] exercise image db update failed", {
				error,
			});
			return c.json({ error: "image update failed" }, 500);
		}

		if (!result.matched) {
			discardNew();
			const reread = await loadExerciseRow(opts.exercise.id);
			if (!reread) {
				return exerciseImageError(
					c,
					404,
					EXERCISE_IMAGE_ERROR_CODES.EXERCISE_NOT_FOUND,
				);
			}
			return exerciseImageError(
				c,
				409,
				EXERCISE_IMAGE_ERROR_CODES.IMAGE_CHANGED,
			);
		}

		scheduleManagedImageCleanup(opts.exercise.imageUrl);
		return c.json(
			{
				exercise: toLibraryExerciseView(result.exercise),
				propagatedCount: result.propagatedCount,
			} satisfies AdminLibraryExerciseImageResponse,
			200,
		);
	}

	router.put("/exercises/:id", async (c) => {
		const id = c.req.param("id");
		const body = await readBody(c, libraryExerciseUpdateSchema);
		if (!body.ok) return body.response;

		const existing = await loadExerciseRow(id);
		if (!existing) {
			return exerciseAudioError(
				c,
				404,
				EXERCISE_AUDIO_ERROR_CODES.EXERCISE_NOT_FOUND,
				"exercise not found",
			);
		}
		if (body.data.skill !== existing.skill) {
			const [refItemRows, refPromptRows] = await withDb().batch([
				withDb()
					.select({ id: studyPackItem.id })
					.from(studyPackItem)
					.where(
						and(
							eq(studyPackItem.sourceKind, "library_exercise"),
							eq(studyPackItem.sourceId, id),
						),
					)
					.limit(1),
				withDb()
					.select({ id: assignmentPrompt.id })
					.from(assignmentPrompt)
					.where(buildExerciseRefCondition(id))
					.limit(1),
			]);
			if (refItemRows.length > 0 || refPromptRows.length > 0) {
				return exerciseAudioError(
					c,
					409,
					EXERCISE_AUDIO_ERROR_CODES.SKILL_IMMUTABLE,
				);
			}
		}
		if (existing.status === "ready" && body.data.status === "draft") {
			const [refItem] = await withDb()
				.select({ id: studyPackItem.id })
				.from(studyPackItem)
				.where(
					and(
						eq(studyPackItem.sourceKind, "library_exercise"),
						eq(studyPackItem.sourceId, id),
					),
				)
				.limit(1);
			if (refItem) {
				return c.json({ error: "exercise is referenced by a study pack" }, 409);
			}
		}

		const trimmedAudioUrl = body.data.audioUrl.trim();
		const effectiveAudioKey =
			body.data.skill !== "listening"
				? null
				: trimmedAudioUrl
					? null
					: existing.audioKey?.trim() || null;
		const isShadowing =
			body.data.skill === "listening" && body.data.type === SHADOWING_TYPE;
		// Bản admin cũ không biết video và mốc nên gửi thiếu cả hai. Lưu payload đó
		// sẽ xóa mốc của thư viện lẫn bài đã giao, vì vậy bắt tải lại trang.
		if (
			isShadowing &&
			body.data.youtubeId === undefined &&
			(existing.youtubeId !== null ||
				parseQuestions(existing.questions).some(
					(question) => readShadowingTiming(question) !== null,
				))
		) {
			return exerciseAudioError(
				c,
				409,
				EXERCISE_AUDIO_ERROR_CODES.EXERCISE_CHANGED,
			);
		}
		const effectiveYoutubeId = isShadowing
			? (body.data.youtubeId ?? null)
			: null;
		if (
			body.data.skill === "listening" &&
			body.data.status === "ready" &&
			!trimmedAudioUrl &&
			!effectiveAudioKey &&
			!hasShadowingVideo({ ...body.data, youtubeId: effectiveYoutubeId })
		) {
			return exerciseAudioError(
				c,
				400,
				EXERCISE_AUDIO_ERROR_CODES.EXERCISE_AUDIO_REQUIRED,
			);
		}
		const effectiveAudioName =
			trimmedAudioUrl || effectiveAudioKey
				? extractAudioName(trimmedAudioUrl || effectiveAudioKey || "")
				: "";

		const nextImageUrl = body.data.imageUrl;
		const imageChanged =
			nextImageUrl !== undefined &&
			nextImageUrl.trim() !== existing.imageUrl.trim();
		const effectiveGroups =
			body.data.groups !== undefined
				? body.data.groups
				: parseGroups(existing.groups, {
						testId: "study_pack_exercise",
						part: id,
					}).groups;
		const serializedGroups =
			body.data.groups !== undefined
				? JSON.stringify(body.data.groups)
				: existing.groups;
		const effectiveSourceUrl =
			body.data.sourceUrl !== undefined
				? body.data.sourceUrl?.trim() || null
				: existing.sourceUrl;
		const effectiveSourceChecksum =
			body.data.sourceChecksum !== undefined
				? body.data.sourceChecksum?.trim() || null
				: existing.sourceChecksum;
		const effectiveContentVersion =
			body.data.contentVersion !== undefined
				? body.data.contentVersion
				: existing.contentVersion;
		const isReadingEligible = isReadingExerciseIllustrationEligible({
			skill: body.data.skill,
			type: body.data.type,
			questions: body.data.questions,
			groups: effectiveGroups,
		});

		const nextUpdatedAt = new Date(
			Math.max(Date.now(), existing.updatedAt.getTime() + 1),
		);
		const nextUpdatedAtMs = nextUpdatedAt.getTime();
		const serializedQuestions = JSON.stringify(body.data.questions);
		const serializedOptionBank = JSON.stringify(body.data.optionBank);

		const setValues = {
			skill: body.data.skill,
			part: body.data.part,
			type: body.data.type,
			title: body.data.title,
			band: body.data.band,
			level: body.data.level,
			intro: body.data.intro,
			passage: body.data.passage,
			audioUrl: trimmedAudioUrl,
			audioKey: effectiveAudioKey,
			youtubeId: effectiveYoutubeId,
			...(nextImageUrl !== undefined ? { imageUrl: nextImageUrl } : {}),
			transcript: body.data.transcript,
			questions: serializedQuestions,
			optionBank: serializedOptionBank,
			groups: serializedGroups,
			sourceUrl: effectiveSourceUrl,
			sourceChecksum: effectiveSourceChecksum,
			contentVersion: effectiveContentVersion,
			note: body.data.note,
			status: body.data.status,
			updatedAt: nextUpdatedAt,
		};

		const casWhere = and(
			eq(libraryExercise.id, id),
			eq(libraryExercise.imageUrl, existing.imageUrl),
			existing.audioKey === null
				? isNull(libraryExercise.audioKey)
				: eq(libraryExercise.audioKey, existing.audioKey),
			eq(libraryExercise.updatedAt, existing.updatedAt),
		);

		let updated: ExerciseRow | undefined;
		let propagatedCount = 0;

		if (body.data.status === "ready") {
			const trimmedOldImageUrl = existing.imageUrl.trim();
			const trimmedNextImageUrl = nextImageUrl?.trim() ?? "";
			const safePromptQuestions = safeJsonArraySql(assignmentPrompt.questions);
			const safePromptGroups = safeJsonArraySql(assignmentPrompt.groups);
			const readingEligibleImageSql =
				nextImageUrl !== undefined && imageChanged
					? isReadingEligible
						? sql`CASE
								WHEN ${assignmentPrompt.skill} = 'reading'
									AND trim(${assignmentPrompt.type}) <> 'diagram'
									AND NOT EXISTS (
										SELECT 1 FROM json_each(${safePromptQuestions}) AS q
										WHERE (
											CASE WHEN q.type = 'object' THEN
												CASE
													WHEN json_type(q.value, '$.type') = 'text' AND trim(json_extract(q.value, '$.type')) = 'diagram' THEN 1
													WHEN json_type(q.value, '$.pin') IS NOT NULL AND json_type(q.value, '$.pin') <> 'null' THEN 1
													ELSE 0
												END
											ELSE 0 END
										) = 1
									)
									AND NOT EXISTS (
										SELECT 1 FROM json_each(${safePromptGroups}) AS g
										WHERE (
											CASE WHEN g.type = 'object' THEN
												CASE
													WHEN json_type(g.value, '$.type') = 'text' AND trim(json_extract(g.value, '$.type')) = 'diagram' THEN 1
													ELSE 0
												END
											ELSE 0 END
										) = 1
									)
									AND (TRIM(${assignmentPrompt.imageUrl}) = '' OR TRIM(${assignmentPrompt.imageUrl}) = ${trimmedOldImageUrl})
									AND TRIM(${assignmentPrompt.imageUrl}) <> ${trimmedNextImageUrl}
								THEN ${nextImageUrl}
								ELSE ${assignmentPrompt.imageUrl}
							END`
						: nextImageUrl
					: undefined;

			const promptUpdateSet = {
				part: body.data.part,
				type: body.data.type,
				title: body.data.title,
				band: body.data.band,
				level: body.data.level,
				intro: body.data.intro,
				passage: body.data.passage,
				transcript: body.data.transcript,
				audioUrl: trimmedAudioUrl,
				audioKey: effectiveAudioKey,
				youtubeId: effectiveYoutubeId,
				audioName: effectiveAudioName,
				questions: serializedQuestions,
				optionBank: serializedOptionBank,
				groups: serializedGroups,
				note: body.data.note,
				...(readingEligibleImageSql !== undefined
					? { imageUrl: readingEligibleImageSql }
					: {}),
			};

			const promptAttemptGuardSql = sql`((${assignmentPrompt.type} = ${body.data.type} AND ${assignmentPrompt.groups} = ${serializedGroups} AND ${assignmentPrompt.optionBank} = ${serializedOptionBank}) OR NOT EXISTS (
				SELECT 1 FROM ${classAssignment} ca
				INNER JOIN ${quizAttempt} qa ON qa.assignment_id = ca.id
				WHERE ca.prompt_id = ${assignmentPrompt.id}
			))`;

			const casWinnerGuardSql = sql`EXISTS (
				SELECT 1 FROM ${libraryExercise}
				WHERE ${libraryExercise.id} = ${id}
					AND ${libraryExercise.updatedAt} = ${nextUpdatedAtMs}
					AND ${libraryExercise.status} = 'ready'
					AND ${libraryExercise.title} = ${body.data.title}
					AND ${libraryExercise.part} = ${body.data.part}
					AND ${libraryExercise.type} = ${body.data.type}
					AND ${libraryExercise.band} = ${body.data.band}
					AND ${libraryExercise.level} = ${body.data.level}
					AND ${libraryExercise.questions} = ${serializedQuestions}
					AND ${libraryExercise.optionBank} = ${serializedOptionBank}
					AND ${libraryExercise.groups} = ${serializedGroups}
					AND ${libraryExercise.passage} = ${body.data.passage}
					AND ${libraryExercise.transcript} = ${body.data.transcript}
					AND ${libraryExercise.intro} = ${body.data.intro}
					AND ${libraryExercise.note} = ${body.data.note}
					AND ${libraryExercise.audioUrl} = ${trimmedAudioUrl}
					AND ${libraryExercise.youtubeId} IS ${effectiveYoutubeId}
			)`;

			const promptWhereSql = sql`${buildExerciseRefCondition(id)}
				AND ${assignmentPrompt.skill} = ${body.data.skill}
				AND ${promptAttemptGuardSql}
				AND ${casWinnerGuardSql}`;

			const batchStatements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
				withDb()
					.update(libraryExercise)
					.set(setValues)
					.where(casWhere)
					.returning(),
				withDb()
					.update(assignmentPrompt)
					.set(promptUpdateSet)
					.where(promptWhereSql)
					.returning({ id: assignmentPrompt.id }),
			];

			if (body.data.title !== existing.title) {
				batchStatements.push(
					withDb()
						.update(classAssignment)
						.set({ title: body.data.title })
						.where(
							sql`${classAssignment.classStudyPackId} IS NOT NULL
								AND ${classAssignment.title} = ${existing.title}
								AND ${classAssignment.promptId} IN (
									SELECT ${assignmentPrompt.id} FROM ${assignmentPrompt}
									WHERE ${buildExerciseRefCondition(id)}
										AND ${assignmentPrompt.skill} = ${body.data.skill}
										AND ${promptAttemptGuardSql}
								)
								AND ${casWinnerGuardSql}`,
						),
				);
			}

			const batchResults = await withDb().batch(batchStatements);
			updated = (batchResults[0] as ExerciseRow[] | undefined)?.[0];
			const propagatedRows =
				(batchResults[1] as Array<{ id: string }> | undefined) ?? [];
			propagatedCount = propagatedRows.length;
		} else {
			const [row] = await withDb()
				.update(libraryExercise)
				.set(setValues)
				.where(casWhere)
				.returning();
			updated = row;
		}

		if (!updated) {
			const reread = await loadExerciseRow(id);
			if (!reread) {
				return exerciseAudioError(
					c,
					404,
					EXERCISE_AUDIO_ERROR_CODES.EXERCISE_NOT_FOUND,
					"exercise not found",
				);
			}
			if (reread.imageUrl !== existing.imageUrl) {
				return exerciseImageError(
					c,
					409,
					EXERCISE_IMAGE_ERROR_CODES.IMAGE_CHANGED,
				);
			}
			if ((reread.audioKey ?? null) !== (existing.audioKey ?? null)) {
				return exerciseAudioError(
					c,
					409,
					EXERCISE_AUDIO_ERROR_CODES.AUDIO_CHANGED,
				);
			}
			return exerciseAudioError(
				c,
				409,
				EXERCISE_AUDIO_ERROR_CODES.EXERCISE_CHANGED,
			);
		}

		if (imageChanged) {
			scheduleManagedImageCleanup(existing.imageUrl);
		}
		if (
			existing.audioKey &&
			(effectiveAudioKey ?? "") !== existing.audioKey.trim()
		) {
			scheduleManagedAudioCleanup(existing.audioKey);
		}
		return c.json(
			{
				exercise: toLibraryExerciseView(updated),
				propagatedCount,
			} satisfies AdminLibraryExerciseUpdateResponse,
			200,
		);
	});

	router.patch("/exercises/:id/status", async (c) => {
		const id = c.req.param("id");
		const body = await readBody(c, libraryExerciseStatusPatchSchema);
		if (!body.ok) return body.response;

		const existing = await loadExerciseRow(id);
		if (!existing) {
			return c.json(
				{
					error: "exercise not found",
					code: EXERCISE_STATUS_ERROR_CODES.EXERCISE_NOT_FOUND,
				},
				404,
			);
		}
		if (existing.status === body.data.status) {
			return c.json(
				{
					exercise: toLibraryExerciseView(existing),
					propagatedCount: 0,
				} satisfies AdminLibraryExerciseUpdateResponse,
				200,
			);
		}

		const nextUpdatedAt = new Date(
			Math.max(Date.now(), existing.updatedAt.getTime() + 1),
		);

		if (body.data.status === "draft") {
			const [refItem] = await withDb()
				.select({ id: studyPackItem.id })
				.from(studyPackItem)
				.where(
					and(
						eq(studyPackItem.sourceKind, "library_exercise"),
						eq(studyPackItem.sourceId, id),
					),
				)
				.limit(1);
			if (refItem) {
				return c.json(
					{
						error: "exercise is referenced by a study pack",
						code: EXERCISE_STATUS_ERROR_CODES.EXERCISE_REFERENCED_BY_PACK,
					},
					409,
				);
			}

			const [updated] = await withDb()
				.update(libraryExercise)
				.set({ status: "draft", updatedAt: nextUpdatedAt })
				.where(
					and(
						eq(libraryExercise.id, id),
						eq(libraryExercise.status, existing.status),
						eq(libraryExercise.updatedAt, existing.updatedAt),
						sql`NOT EXISTS (
							SELECT 1 FROM ${studyPackItem}
							WHERE ${studyPackItem.sourceKind} = 'library_exercise'
								AND ${studyPackItem.sourceId} = ${id}
						)`,
					),
				)
				.returning();

			if (!updated) {
				const reread = await loadExerciseRow(id);
				if (!reread) {
					return c.json(
						{
							error: "exercise not found",
							code: EXERCISE_STATUS_ERROR_CODES.EXERCISE_NOT_FOUND,
						},
						404,
					);
				}
				const [rereadRef] = await withDb()
					.select({ id: studyPackItem.id })
					.from(studyPackItem)
					.where(
						and(
							eq(studyPackItem.sourceKind, "library_exercise"),
							eq(studyPackItem.sourceId, id),
						),
					)
					.limit(1);
				if (rereadRef) {
					return c.json(
						{
							error: "exercise is referenced by a study pack",
							code: EXERCISE_STATUS_ERROR_CODES.EXERCISE_REFERENCED_BY_PACK,
						},
						409,
					);
				}
				return c.json(
					{
						error: EXERCISE_STATUS_ERROR_CODES.EXERCISE_CHANGED,
						code: EXERCISE_STATUS_ERROR_CODES.EXERCISE_CHANGED,
					},
					409,
				);
			}

			return c.json(
				{
					exercise: toLibraryExerciseView(updated),
					propagatedCount: 0,
				} satisfies AdminLibraryExerciseUpdateResponse,
				200,
			);
		}

		const parsedGroups = parseGroups(existing.groups, {
			testId: "study_pack_exercise",
			part: id,
		});
		if (parsedGroups.corrupt) {
			return libraryError(c, 409, "GROUPS_CORRUPT");
		}
		if (
			existing.skill === "listening" &&
			!existing.audioKey?.trim() &&
			!existing.audioUrl.trim() &&
			!hasShadowingVideo({
				...existing,
				questions: parseQuestions(existing.questions),
			})
		) {
			return exerciseAudioError(
				c,
				400,
				EXERCISE_STATUS_ERROR_CODES.EXERCISE_AUDIO_REQUIRED,
			);
		}

		const validated = libraryExerciseUpdateSchema.safeParse({
			skill: existing.skill,
			part: existing.part,
			type: existing.type,
			title: existing.title,
			band: existing.band,
			level: existing.level,
			intro: existing.intro,
			passage: existing.passage,
			audioUrl: existing.audioUrl,
			youtubeId: existing.youtubeId,
			imageUrl: existing.imageUrl,
			transcript: existing.transcript,
			questions: parseQuestions(existing.questions),
			optionBank: parseStringArray(existing.optionBank),
			groups: parsedGroups.groups,
			sourceUrl: existing.sourceUrl,
			sourceChecksum: existing.sourceChecksum,
			contentVersion: existing.contentVersion,
			note: existing.note,
			status: "ready",
		});
		if (!validated.success) {
			const issues = validated.error.issues.map((issue) => ({
				path: issue.path.join("."),
				message: issue.message,
			}));
			return c.json(
				{
					error: issues[0]?.message ?? "exercise is not ready",
					code: EXERCISE_STATUS_ERROR_CODES.EXERCISE_NOT_READY,
					issues,
				},
				400,
			);
		}

		const [updated] = await withDb()
			.update(libraryExercise)
			.set({ status: "ready", updatedAt: nextUpdatedAt })
			.where(
				and(
					eq(libraryExercise.id, id),
					eq(libraryExercise.status, existing.status),
					eq(libraryExercise.updatedAt, existing.updatedAt),
				),
			)
			.returning();

		if (!updated) {
			const reread = await loadExerciseRow(id);
			if (!reread) {
				return c.json(
					{
						error: "exercise not found",
						code: EXERCISE_STATUS_ERROR_CODES.EXERCISE_NOT_FOUND,
					},
					404,
				);
			}
			return c.json(
				{
					error: EXERCISE_STATUS_ERROR_CODES.EXERCISE_CHANGED,
					code: EXERCISE_STATUS_ERROR_CODES.EXERCISE_CHANGED,
				},
				409,
			);
		}

		return c.json(
			{
				exercise: toLibraryExerciseView(updated),
				propagatedCount: 0,
			} satisfies AdminLibraryExerciseUpdateResponse,
			200,
		);
	});

	router.patch("/exercises/:id/image", async (c) => {
		const id = c.req.param("id");
		const body = await readBody(c, libraryExerciseImagePatchSchema);
		if (!body.ok) return body.response;

		const existing = await loadExerciseRow(id);
		if (!existing) {
			return exerciseImageError(
				c,
				404,
				EXERCISE_IMAGE_ERROR_CODES.EXERCISE_NOT_FOUND,
			);
		}
		if (!isStoredExerciseIllustrationEligible(existing)) {
			return exerciseImageError(
				c,
				422,
				EXERCISE_IMAGE_ERROR_CODES.NOT_SUPPORTED,
			);
		}

		const nextUrl = body.data.imageUrl.trim();
		if (existing.imageUrl.trim() === nextUrl) {
			return c.json(
				{
					exercise: toLibraryExerciseView(existing),
					propagatedCount: 0,
				} satisfies AdminLibraryExerciseImageResponse,
				200,
			);
		}

		const result = await updateExerciseImageAtomic(withDb(), {
			exerciseId: id,
			oldImageUrl: existing.imageUrl,
			newImageUrl: nextUrl,
		});
		if (!result.matched) {
			const reread = await loadExerciseRow(id);
			if (!reread) {
				return exerciseImageError(
					c,
					404,
					EXERCISE_IMAGE_ERROR_CODES.EXERCISE_NOT_FOUND,
				);
			}
			return exerciseImageError(
				c,
				409,
				EXERCISE_IMAGE_ERROR_CODES.IMAGE_CHANGED,
			);
		}

		scheduleManagedImageCleanup(existing.imageUrl);
		return c.json(
			{
				exercise: toLibraryExerciseView(result.exercise),
				propagatedCount: result.propagatedCount,
			} satisfies AdminLibraryExerciseImageResponse,
			200,
		);
	});

	router.put("/exercises/:id/image", async (c) => {
		const cancelBody = () => c.req.raw.body?.cancel().catch(() => undefined);
		const store = deps.getLibraryAudioStore?.();
		if (!store) {
			await cancelBody();
			return exerciseImageError(
				c,
				503,
				EXERCISE_IMAGE_ERROR_CODES.STORAGE_DISABLED,
			);
		}

		const lengthHeader = c.req.header("Content-Length");
		const size =
			lengthHeader !== undefined && /^\d+$/.test(lengthHeader)
				? Number(lengthHeader)
				: Number.NaN;
		if (!Number.isSafeInteger(size)) {
			await cancelBody();
			return exerciseImageError(
				c,
				411,
				EXERCISE_IMAGE_ERROR_CODES.INVALID_IMAGE,
				"Content-Length required",
			);
		}
		if (size <= 0) {
			await cancelBody();
			return exerciseImageError(
				c,
				400,
				EXERCISE_IMAGE_ERROR_CODES.INVALID_IMAGE,
				"Empty image file",
			);
		}
		if (size > ASSIGNMENT_IMAGE_UPLOAD_MAX_BYTES) {
			await cancelBody();
			return exerciseImageError(
				c,
				413,
				EXERCISE_IMAGE_ERROR_CODES.IMAGE_TOO_LARGE,
			);
		}

		const contentType = normalizeVocabImageMimeType(
			c.req.header("Content-Type") ?? "",
		);
		if (!contentType) {
			await cancelBody();
			return exerciseImageError(
				c,
				415,
				EXERCISE_IMAGE_ERROR_CODES.UNSUPPORTED_IMAGE_TYPE,
			);
		}

		let fileName: string | null = null;
		try {
			fileName = sanitizeMediaFileName(
				decodeURIComponent(c.req.header("X-File-Name") ?? ""),
			);
		} catch {
			fileName = null;
		}
		if (!fileName) {
			await cancelBody();
			return exerciseImageError(
				c,
				400,
				EXERCISE_IMAGE_ERROR_CODES.INVALID_IMAGE,
				"Invalid file name",
			);
		}
		if (!vocabImageExtensionMatches(fileName, contentType)) {
			await cancelBody();
			return exerciseImageError(
				c,
				415,
				EXERCISE_IMAGE_ERROR_CODES.UNSUPPORTED_IMAGE_TYPE,
			);
		}

		const requestBody = c.req.raw.body;
		if (requestBody === null) {
			return exerciseImageError(
				c,
				400,
				EXERCISE_IMAGE_ERROR_CODES.INVALID_IMAGE,
			);
		}

		const id = c.req.param("id");
		const existing = await loadExerciseRow(id);
		if (!existing) {
			await cancelBody();
			return exerciseImageError(
				c,
				404,
				EXERCISE_IMAGE_ERROR_CODES.EXERCISE_NOT_FOUND,
			);
		}
		if (!isStoredExerciseIllustrationEligible(existing)) {
			await cancelBody();
			return exerciseImageError(
				c,
				422,
				EXERCISE_IMAGE_ERROR_CODES.NOT_SUPPORTED,
			);
		}

		let peeked: PeekedStream;
		try {
			peeked = await peekStream(
				requestBody,
				Math.min(VOCAB_IMAGE_MAGIC_PEEK_BYTES, size + 1),
			);
		} catch (error) {
			console.error("[admin-library] exercise image stream failed", { error });
			return c.json({ error: "image upload failed" }, 500);
		}
		if (
			(peeked.ended && peeked.readBytes !== size) ||
			peeked.readBytes > size
		) {
			await peeked.abort("size mismatch");
			return exerciseImageError(
				c,
				400,
				EXERCISE_IMAGE_ERROR_CODES.INVALID_IMAGE,
				"Image size mismatch",
			);
		}
		if (!matchesVocabImageMagic(contentType, peeked.head)) {
			await peeked.abort("unsupported image magic");
			return exerciseImageError(
				c,
				415,
				EXERCISE_IMAGE_ERROR_CODES.UNSUPPORTED_IMAGE_TYPE,
			);
		}

		return persistAndApplyGeneratedOrUploadedImage(c, {
			exercise: existing,
			store,
			contentType,
			size,
			stream: peeked.stream,
			onStoreError: () => peeked.abort("store error"),
		});
	});

	router.post("/exercises/:id/image/generate", async (c) => {
		const id = c.req.param("id");
		let rawBody: unknown = {};
		try {
			const text = await c.req.text();
			rawBody = text.trim().length > 0 ? JSON.parse(text) : {};
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		const parsedBody = libraryExerciseImageGenerateSchema.safeParse(rawBody);
		if (!parsedBody.success) {
			return c.json({ error: "invalid body" }, 400);
		}

		const store = deps.getLibraryAudioStore?.();
		if (!store) {
			return exerciseImageError(
				c,
				503,
				EXERCISE_IMAGE_ERROR_CODES.STORAGE_DISABLED,
			);
		}
		const generator = deps.getReadingIllustrationGenerator?.();
		if (!generator) {
			return exerciseImageError(
				c,
				503,
				EXERCISE_IMAGE_ERROR_CODES.GEN_DISABLED,
			);
		}

		const existing = await loadExerciseRow(id);
		if (!existing) {
			return exerciseImageError(
				c,
				404,
				EXERCISE_IMAGE_ERROR_CODES.EXERCISE_NOT_FOUND,
			);
		}
		if (!isStoredExerciseIllustrationEligible(existing)) {
			return exerciseImageError(
				c,
				422,
				EXERCISE_IMAGE_ERROR_CODES.NOT_SUPPORTED,
			);
		}
		if (!parsedBody.data.force && existing.imageUrl.trim().length > 0) {
			return exerciseImageError(
				c,
				409,
				EXERCISE_IMAGE_ERROR_CODES.IMAGE_ALREADY_EXISTS,
			);
		}

		let generated: Awaited<
			ReturnType<ReadingIllustrationGenerator["generate"]>
		>;
		try {
			generated = await generator.generate(
				{
					title: existing.title,
					passage: existing.passage,
					level: existing.level,
					customPrompt: parsedBody.data.prompt,
				},
				c.req.raw.signal,
			);
		} catch (error) {
			const rawErrMsg = error instanceof Error ? error.message : String(error);
			console.error("[admin-library] exercise image generation failed", {
				exerciseId: id,
				code: error instanceof GlmVocabImageError ? error.code : "UNKNOWN",
				status: error instanceof GlmVocabImageError ? error.status : undefined,
				message: redactUrlQuery(rawErrMsg).slice(0, 300),
			});
			if (error instanceof GlmVocabImageError) {
				if (
					error.code === VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED &&
					error.retryAfterMs !== undefined
				) {
					c.header(
						"Retry-After",
						String(Math.max(1, Math.ceil(error.retryAfterMs / 1000))),
					);
				}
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
				const mappedCode: ExerciseImageErrorCode =
					error.code === VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED
						? EXERCISE_IMAGE_ERROR_CODES.GEN_RATE_LIMITED
						: error.code === VOCAB_ERROR_CODES.IMAGE_GEN_CONTENT_BLOCKED
							? EXERCISE_IMAGE_ERROR_CODES.GEN_CONTENT_BLOCKED
							: error.code === VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT
								? EXERCISE_IMAGE_ERROR_CODES.GEN_TIMEOUT
								: error.code === VOCAB_ERROR_CODES.IMAGE_GEN_DISABLED
									? EXERCISE_IMAGE_ERROR_CODES.GEN_DISABLED
									: EXERCISE_IMAGE_ERROR_CODES.GEN_FAILED;
				return exerciseImageError(c, status, mappedCode, error.message);
			}
			return exerciseImageError(c, 502, EXERCISE_IMAGE_ERROR_CODES.GEN_FAILED);
		}

		const { bytes, contentType } = generated;
		if (
			bytes.byteLength === 0 ||
			bytes.byteLength > GLM_READING_IMAGE_MAX_BYTES ||
			!matchesVocabImageMagic(
				contentType,
				bytes.subarray(0, Math.min(64, bytes.byteLength)),
			)
		) {
			return exerciseImageError(
				c,
				502,
				EXERCISE_IMAGE_ERROR_CODES.GEN_FAILED,
				"Generated image is invalid",
			);
		}

		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(bytes);
				controller.close();
			},
		});

		return persistAndApplyGeneratedOrUploadedImage(c, {
			exercise: existing,
			store,
			contentType,
			size: bytes.byteLength,
			stream,
		});
	});

	router.delete("/exercises/:id", async (c) => {
		const id = c.req.param("id");
		const [existing] = await withDb()
			.select({
				id: libraryExercise.id,
				imageUrl: libraryExercise.imageUrl,
				audioKey: libraryExercise.audioKey,
			})
			.from(libraryExercise)
			.where(eq(libraryExercise.id, id));
		if (!existing) {
			return c.json({ error: "exercise not found" }, 404);
		}
		const [refItem] = await withDb()
			.select({ id: studyPackItem.id })
			.from(studyPackItem)
			.where(
				and(
					eq(studyPackItem.sourceKind, "library_exercise"),
					eq(studyPackItem.sourceId, id),
				),
			)
			.limit(1);
		if (refItem) {
			return c.json({ error: "exercise is referenced by a study pack" }, 409);
		}
		await withDb().delete(libraryExercise).where(eq(libraryExercise.id, id));
		scheduleManagedImageCleanup(existing.imageUrl);
		scheduleManagedAudioCleanup(existing.audioKey);
		return c.json({ ok: true }, 200);
	});

	// ---- /packs — bộ đề thư viện hệ thống (org_id IS NULL, #533) ----
	router.get("/packs", async (c) => {
		const rows = await withDb()
			.select()
			.from(studyPack)
			.where(isNull(studyPack.orgId))
			.orderBy(
				desc(studyPack.updatedAt),
				desc(studyPack.createdAt),
				asc(studyPack.id),
			);
		const packs = await loadStudyPackSummaries(withDb(), rows);
		return c.json({ packs });
	});

	router.get("/packs/:id", async (c) => {
		const id = c.req.param("id");
		const [row] = await withDb()
			.select()
			.from(studyPack)
			.where(and(eq(studyPack.id, id), isNull(studyPack.orgId)));
		if (!row) {
			return c.json({ error: "study pack not found" }, 404);
		}
		const pack = await loadStudyPackDetailFromRow(withDb(), row);
		return c.json({ pack });
	});

	router.post("/packs", async (c) => {
		const body = await readBody(c, studyPackCreateSchema);
		if (!body.ok) return body.response;
		const session = await deps.getSessionUser(c.req.raw.headers);
		if (!session) return c.json({ error: "unauthorized" }, 401);

		const valid = await validateStudyPackItems(withDb(), null, body.data.items);
		if (!valid.ok) {
			return c.json({ error: valid.error }, valid.status);
		}

		const packId = crypto.randomUUID();
		const now = new Date();
		const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			withDb().insert(studyPack).values({
				id: packId,
				orgId: null,
				title: body.data.title,
				description: body.data.description,
				level: body.data.level,
				status: body.data.status,
				sourcePackId: null,
				createdBy: session.userId,
				createdAt: now,
				updatedAt: now,
			}),
			...buildStudyPackItemInsertStatements(withDb(), packId, body.data.items),
		];
		await withDb().batch(statements);

		const [created] = await withDb()
			.select()
			.from(studyPack)
			.where(eq(studyPack.id, packId));
		if (!created) return c.json({ error: "study pack creation failed" }, 500);
		const pack = await loadStudyPackDetailFromRow(withDb(), created);
		return c.json({ pack }, 201);
	});

	router.put("/packs/:id", async (c) => {
		const id = c.req.param("id");
		const body = await readBody(c, studyPackUpdateSchema);
		if (!body.ok) return body.response;

		const [existing] = await withDb()
			.select()
			.from(studyPack)
			.where(and(eq(studyPack.id, id), isNull(studyPack.orgId)));
		if (!existing) {
			return c.json({ error: "study pack not found" }, 404);
		}

		const valid = await validateStudyPackItems(withDb(), null, body.data.items);
		if (!valid.ok) {
			return c.json({ error: valid.error }, valid.status);
		}

		const existingItemRows = await withDb()
			.select({
				id: studyPackItem.id,
				dayIndex: studyPackItem.dayIndex,
				sourceKind: studyPackItem.sourceKind,
				sourceId: studyPackItem.sourceId,
			})
			.from(studyPackItem)
			.where(eq(studyPackItem.packId, id));
		const existingIdByTuple = new Map(
			existingItemRows.map((row) => [
				buildPackItemTupleKey(row.dayIndex, row.sourceKind, row.sourceId),
				row.id,
			]),
		);

		const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			withDb()
				.update(studyPack)
				.set({
					title: body.data.title,
					description: body.data.description,
					level: body.data.level,
					status: body.data.status,
					updatedAt: new Date(),
				})
				.where(and(eq(studyPack.id, id), isNull(studyPack.orgId))),
			withDb().delete(studyPackItem).where(eq(studyPackItem.packId, id)),
			...buildStudyPackItemInsertStatements(
				withDb(),
				id,
				body.data.items,
				existingIdByTuple,
			),
		];
		await withDb().batch(statements);

		const [updated] = await withDb()
			.select()
			.from(studyPack)
			.where(and(eq(studyPack.id, id), isNull(studyPack.orgId)));
		if (!updated) return c.json({ error: "study pack not found" }, 404);
		const pack = await loadStudyPackDetailFromRow(withDb(), updated);
		return c.json({ pack }, 200);
	});

	router.delete("/packs/:id", async (c) => {
		const id = c.req.param("id");
		const [existing] = await withDb()
			.select({ id: studyPack.id })
			.from(studyPack)
			.where(and(eq(studyPack.id, id), isNull(studyPack.orgId)));
		if (!existing) {
			return c.json({ error: "study pack not found" }, 404);
		}
		const [referenced] = await withDb()
			.select({ id: classStudyPack.id })
			.from(classStudyPack)
			.where(eq(classStudyPack.packId, id))
			.limit(1);
		if (referenced) {
			return c.json(
				{ error: "study pack is referenced by class assignments" },
				409,
			);
		}
		await withDb().batch([
			withDb().delete(studyPackItem).where(eq(studyPackItem.packId, id)),
			withDb()
				.delete(studyPack)
				.where(and(eq(studyPack.id, id), isNull(studyPack.orgId))),
		]);
		return c.json({ ok: true }, 200);
	});

	return router;
}
