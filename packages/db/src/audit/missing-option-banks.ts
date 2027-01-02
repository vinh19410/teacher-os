/**
 * Audit & bổ sung ngân hàng lựa chọn (`option_bank`) bị thiếu ở các đề dạng
 * matching trên SQLite cục bộ hoặc Cloudflare D1.
 *
 * Nguyên tắc an toàn:
 * - Audit chỉ `SELECT`, quét `assignment_prompt`, `study_pack_exercise` và
 *   `library_test_part` theo đúng luật hiển thị của màn làm bài.
 * - Đường nạp `fill`/`rollback` chỉ ghi vào đề do trung tâm tạo
 *   (`library_ref IS NULL`, không có `groups`) đang có bank rỗng.
 * - Đường đồng bộ `sync-library-*` chỉ cập nhật CAS đơn nguyên các bản sao
 *   `library_exercise:*` (kể cả `@superseded:*`) từ `study_pack_exercise` đã
 *   sạch khi tương thích với cả `assignment_prompt.questions` lẫn toàn bộ
 *   `quiz_attempt.questions_snapshot`. Không sửa `library_test_part` (INF-03).
 * - Không đụng `quiz_attempt`: lượt làm có `option_bank_snapshot` NULL đọc bank
 *   và `groups` live sau khi tải lại trang; lượt có `option_bank_snapshot`
 *   non-null giữ nguyên bản chụp đóng băng (write-once immutability).
 * - Repo PUBLIC: báo cáo không chứa đáp án, bài đọc, org id, row id hay
 *   `library_ref`; tiêu đề chỉ in khi được yêu cầu. `ref` là mã băm của row
 *   id, đủ để nhắm đúng một đề khi nạp/đồng bộ mà không lộ id.
 */
import { createHash } from "node:crypto";
import {
	ASSIGNMENT_OPTION_BANK_MAX,
	answerKindByType,
	extendedAnswerChoices,
	optionBankItemSchema,
} from "@teacher-os/api/contracts";
import {
	CLASSIFY_TYPE,
	parseQuizOptionBankSnapshot,
} from "@teacher-os/api/lib/classify";
import { ALT_SEPARATOR } from "@teacher-os/api/lib/grade-quiz";
import {
	isCompleteOptionBank,
	isPositionalSectionBank,
	parseStrictOptionBank,
} from "@teacher-os/api/lib/option-bank";
import { libraryOptionBankKindFor } from "@teacher-os/api/library-contracts";
import { z } from "zod";
import type {
	SqlStatement,
	VocabPromoteSqlRunner,
} from "../seed/promote-vocab";

export type OptionBankSqlRunner = VocabPromoteSqlRunner;

export type MissingBankReason =
	| "empty_bank"
	| "group_empty_bank"
	| "placeholder_bank"
	| "unlabelled_answers"
	| "unreadable_bank"
	| "invalid_bank";

/** Những lý do khiến học viên không thấy danh sách lựa chọn. */
const MISSING_REASONS: ReadonlySet<MissingBankReason> = new Set([
	"empty_bank",
	"group_empty_bank",
	"placeholder_bank",
	"unlabelled_answers",
	"unreadable_bank",
]);

/** Dạng mà nhãn vị trí là lựa chọn thật (đoạn văn, vị trí trên bản đồ). */
const POSITIONAL_LABEL_TYPES: ReadonlySet<string> = new Set([
	"info",
	"map",
	CLASSIFY_TYPE,
]);

/** Dạng đặc biệt không thể hoán đổi type khi đồng bộ clone đã có lượt làm. */
const SPECIAL_QUESTION_TYPES: ReadonlySet<string> = new Set([
	"shadowing",
	"mcq_many",
	CLASSIFY_TYPE,
]);

export type OptionBankSource =
	| "assignment_prompt"
	| "study_pack_exercise"
	| "library_test_part";

export type OptionBankOrigin =
	| "org"
	| "library_clone"
	| "superseded"
	| "system";

export type LibrarySyncSourceState =
	| "clean"
	| "broken"
	| "not_ready"
	| "missing"
	| "unsupported";

export type LibrarySyncBlocker =
	| "unsupported_source"
	| "source_missing"
	| "source_not_ready"
	| "source_broken"
	| "clone_not_ready"
	| "skill_mismatch"
	| "question_count_mismatch"
	| "group_coverage_mismatch"
	| "type_fallback_mismatch"
	| "answer_mismatch"
	| "snapshot_mismatch";

export interface MissingBankFinding {
	source: OptionBankSource;
	id: string;
	orgId: string | null;
	origin: OptionBankOrigin;
	title: string;
	skill: string;
	type: string;
	status: string;
	reason: MissingBankReason;
	repairable: boolean;
	sourceState?: LibrarySyncSourceState;
	syncable: boolean;
	syncBlocker?: LibrarySyncBlocker;
	frozenBankAttempts: number;
	questionCount: number;
	ref: string;
	assignedCount: number;
	inProgressCount: number;
	submittedCount: number;
	practiceAttemptCount: number;
}

export interface MissingBankAudit {
	scanned: Record<OptionBankSource, number>;
	findings: MissingBankFinding[];
}

interface StoredQuestion {
	stem: string;
	answer: string;
	alts: string;
	type: string | null;
	answerSet: string | null;
	opts: string[] | null;
	hasOwnChoices: boolean;
}

interface StoredGroup {
	type: string;
	startIndex: number;
	count: number;
	optionBank: string[];
}

interface ParsedLibraryRef {
	kind: "library_exercise" | "library_test_part";
	sourceId: string;
	superseded: boolean;
}

interface AttemptSnapshotInfo {
	questionsSnapshot: string;
	optionBankSnapshot: string | null;
	multiPartPractice: boolean;
}

interface AttemptCounts {
	assignmentAttempts: number;
	practiceAttempts: number;
	frozenBankAttempts: number;
	snapshots: AttemptSnapshotInfo[];
}

const PAGE_SIZE = 100;
/** D1 giới hạn 100 tham số mỗi câu lệnh. */
const ID_CHUNK_SIZE = 80;
const SYNC_REFS_MAX = 50;
const REF_HEX_REGEX = /^[0-9a-f]{16}$/;

function text(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function nullableTrimmedText(value: unknown): string | null {
	const raw = text(value).trim();
	return raw.length > 0 ? raw : null;
}

function count(value: unknown): number {
	const parsed = Number(value ?? 0);
	return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeAnswer(value: string): string {
	return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function parseStrictObjectArray(raw: string): Record<string, unknown>[] | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!Array.isArray(parsed)) return null;
	const items: Record<string, unknown>[] = [];
	for (const item of parsed) {
		if (typeof item !== "object" || item === null || Array.isArray(item)) {
			return null;
		}
		items.push(item as Record<string, unknown>);
	}
	return items;
}

function parseArray(raw: string): Record<string, unknown>[] {
	return parseStrictObjectArray(raw || "[]") ?? [];
}

function toStoredQuestion(question: Record<string, unknown>): StoredQuestion {
	const rawOpts = question.opts;
	const opts = Array.isArray(rawOpts)
		? rawOpts
				.filter((item): item is string => typeof item === "string")
				.map((item) => item.trim())
		: null;
	return {
		stem: text(question.stem),
		answer: text(question.answer),
		alts: text(question.alts),
		type: text(question.type).trim() || null,
		answerSet: nullableTrimmedText(question.answerSet),
		opts: opts && opts.length > 0 ? opts : null,
		hasOwnChoices: Array.isArray(rawOpts) && rawOpts.length >= 2,
	};
}

function parseStoredQuestions(raw: string): StoredQuestion[] {
	return parseArray(raw).map(toStoredQuestion);
}

function parseStrictStoredQuestions(raw: string): StoredQuestion[] | null {
	const parsed = parseStrictObjectArray(raw);
	if (parsed === null) return null;
	return parsed.map(toStoredQuestion);
}

/** Nhóm chỉ có hiệu lực khi phủ liền mạch toàn bộ câu, giống màn làm bài. */
function validateStoredGroups(
	rawGroups: Record<string, unknown>[],
	questionCount: number,
): StoredGroup[] | null {
	const groups: StoredGroup[] = [];
	let cursor = 0;
	for (const group of rawGroups) {
		const startIndex = Number(group.startIndex);
		const groupCount = Number(group.count);
		if (
			!Number.isInteger(startIndex) ||
			!Number.isInteger(groupCount) ||
			startIndex !== cursor ||
			groupCount < 1
		) {
			return null;
		}
		if (!Array.isArray(group.optionBank)) return null;
		const optionBank: string[] = [];
		for (const item of group.optionBank) {
			if (typeof item !== "string" || item.trim().length === 0) return null;
			optionBank.push(item);
		}
		groups.push({
			type: text(group.type).trim(),
			startIndex,
			count: groupCount,
			optionBank,
		});
		cursor += groupCount;
	}
	return cursor === questionCount ? groups : null;
}

function parseStoredGroups(raw: string, questionCount: number): StoredGroup[] {
	const parsed = parseStrictObjectArray(raw || "[]");
	if (!parsed) return [];
	return validateStoredGroups(parsed, questionCount) ?? [];
}

function parseStrictStoredGroups(
	raw: string,
	questionCount: number,
): StoredGroup[] | null {
	if (hasNoGroups(raw)) return [];
	const parsed = parseStrictObjectArray(raw);
	if (parsed === null) return null;
	return validateStoredGroups(parsed, questionCount);
}

function parseLibraryRef(raw: string): ParsedLibraryRef | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const parts = trimmed.split("@superseded:");
	if (parts.length > 2) return null;
	const base = parts[0] ?? "";
	const superseded = parts.length === 2;
	if (superseded && !(parts[1] ?? "").trim()) return null;
	const match = /^(library_exercise|library_test_part):(.+)$/.exec(base);
	if (!match) return null;
	const kind = match[1] as ParsedLibraryRef["kind"];
	const sourceId = (match[2] ?? "").trim();
	if (!sourceId) return null;
	return { kind, sourceId, superseded };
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

function isFrozenOptionBankSnapshot(raw: string | null): boolean {
	return parseQuizOptionBankSnapshot(raw) !== null;
}

function classifyBank(
	skill: string,
	type: string,
	questions: readonly StoredQuestion[],
	bank: readonly string[],
): "empty" | "unlabelled_answers" | "placeholder_bank" | "invalid_bank" | null {
	const kind = libraryOptionBankKindFor(
		skill,
		type,
		questions.map((question) => question.type),
		bank,
	);
	if (kind !== "letter" && kind !== "roman") return null;
	const labels = extendedAnswerChoices(kind);
	const bankQuestions = questions.filter(
		(question) =>
			libraryOptionBankKindFor(skill, question.type ?? type, [], bank) !==
			undefined,
	);
	const answerIndexes = bankQuestions.map((question) =>
		labels.indexOf(
			kind === "roman"
				? question.answer.trim().toLowerCase()
				: question.answer.trim().toUpperCase(),
		),
	);
	if (bank.length === 0) {
		return answerIndexes.length > 0 && answerIndexes.every((i) => i < 0)
			? "unlabelled_answers"
			: "empty";
	}
	const placeholder =
		kind === "letter"
			? isPositionalSectionBank(bank)
			: bank.every(
					(row, index) => row.trim().toLowerCase() === (labels[index] ?? ""),
				);
	const effectiveTypes = new Set(
		bankQuestions.map((question) => question.type ?? type),
	);
	if (
		placeholder &&
		[...effectiveTypes].some((item) => !POSITIONAL_LABEL_TYPES.has(item))
	) {
		return "placeholder_bank";
	}
	return answerIndexes.some((index) => index >= bank.length)
		? "invalid_bank"
		: null;
}

/** Trả về lý do đề không hiện được danh sách lựa chọn, `null` nếu đề ổn. */
export function classifyMissingBank(row: {
	skill: string;
	type: string;
	questions: string;
	optionBank: string;
	groups: string;
}): MissingBankReason | null {
	const questions = parseStoredQuestions(row.questions);
	if (questions.length === 0) return null;
	const groups = parseStoredGroups(row.groups, questions.length);
	if (groups.length > 0) {
		let worst: MissingBankReason | null = null;
		for (const group of groups) {
			const slice = questions.slice(
				group.startIndex,
				group.startIndex + group.count,
			);
			const result = classifyBank(
				row.skill,
				group.type,
				slice,
				group.optionBank,
			);
			if (result === null) continue;
			if (result === "invalid_bank") {
				worst ??= result;
				continue;
			}
			// Câu tự mang danh sách lựa chọn thì nhóm không cần bank riêng.
			if (slice.every((question) => question.hasOwnChoices)) continue;
			return result === "empty" ? "group_empty_bank" : result;
		}
		return worst;
	}
	const bank = parseStrictOptionBank(row.optionBank);
	if (bank === null) {
		const needsBank = libraryOptionBankKindFor(
			row.skill,
			row.type,
			questions.map((question) => question.type),
		);
		return needsBank ? "unreadable_bank" : null;
	}
	const result = classifyBank(row.skill, row.type, questions, bank);
	return result === "empty" ? "empty_bank" : result;
}

/** Mã tham chiếu ổn định của một đề, in được ra log public. */
export function promptRef(source: OptionBankSource, id: string): string {
	return createHash("sha256")
		.update(`${source}:${id}`)
		.digest("hex")
		.slice(0, 16);
}

/** Số mục tối đa một bank do giáo viên soạn có thể chứa. */
const LARGEST_BANK = Array.from(
	{ length: ASSIGNMENT_OPTION_BANK_MAX },
	(_, index) => `Option ${index + 1}`,
);

const SOURCE_COLUMNS: Record<OptionBankSource, string> = {
	assignment_prompt:
		"SELECT id, org_id, title, skill, type, status, questions, option_bank, groups, library_ref FROM assignment_prompt",
	study_pack_exercise:
		"SELECT id, NULL AS org_id, title, skill, type, status, questions, option_bank, groups, NULL AS library_ref FROM study_pack_exercise",
	library_test_part:
		"SELECT id, NULL AS org_id, title, (SELECT t.skill FROM library_test t WHERE t.id = library_test_part.test_id) AS skill, type, (SELECT t.status FROM library_test t WHERE t.id = library_test_part.test_id) AS status, questions, option_bank, groups, NULL AS library_ref FROM library_test_part",
};

const OPTION_BANK_SOURCES = Object.keys(SOURCE_COLUMNS) as OptionBankSource[];

const SYNC_PROMPT_COLUMNS =
	"SELECT id, org_id, part, type, title, skill, band, level, intro, passage, transcript, audio_name, audio_url, audio_key, youtube_video, image_url, questions, option_bank, groups, note, status, library_ref FROM assignment_prompt";

const SYNC_SOURCE_COLUMNS =
	"SELECT id, skill, part, type, title, band, level, intro, passage, transcript, audio_url, audio_key, youtube_video, image_url, questions, option_bank, groups, note, status, updated_at FROM study_pack_exercise";

function originOf(
	source: OptionBankSource,
	libraryRef: string,
): OptionBankOrigin {
	if (source !== "assignment_prompt") return "system";
	if (libraryRef.trim() === "") return "org";
	return libraryRef.includes("@superseded:") ? "superseded" : "library_clone";
}

function hasNoGroups(raw: string): boolean {
	return ["", "[]"].includes(raw.trim());
}

async function queryInChunks(
	runner: OptionBankSqlRunner,
	ids: readonly string[],
	sql: (placeholders: string) => string,
): Promise<Array<Record<string, unknown>>> {
	const rows: Array<Record<string, unknown>> = [];
	for (let start = 0; start < ids.length; start += ID_CHUNK_SIZE) {
		const chunk = ids.slice(start, start + ID_CHUNK_SIZE);
		rows.push(
			...(await runner.queryRows(sql(chunk.map(() => "?").join(", ")), chunk)),
		);
	}
	return rows;
}

async function loadAttemptCounts(
	runner: OptionBankSqlRunner,
	promptIds: readonly string[],
): Promise<Map<string, AttemptCounts>> {
	const result = new Map<string, AttemptCounts>();
	const ensure = (promptId: string): AttemptCounts => {
		const known = result.get(promptId);
		if (known) return known;
		const fresh: AttemptCounts = {
			assignmentAttempts: 0,
			practiceAttempts: 0,
			frozenBankAttempts: 0,
			snapshots: [],
		};
		result.set(promptId, fresh);
		return fresh;
	};
	if (promptIds.length === 0) return result;
	for (const row of await queryInChunks(
		runner,
		promptIds,
		(marks) => `
SELECT ca.prompt_id, qa.questions_snapshot, qa.option_bank_snapshot
FROM class_assignment ca
INNER JOIN quiz_attempt qa ON qa.assignment_id = ca.id
WHERE ca.prompt_id IN (${marks})`,
	)) {
		const entry = ensure(text(row.prompt_id));
		const optionBankSnapshot =
			row.option_bank_snapshot === null ||
			row.option_bank_snapshot === undefined
				? null
				: text(row.option_bank_snapshot);
		entry.assignmentAttempts += 1;
		if (isFrozenOptionBankSnapshot(optionBankSnapshot)) {
			entry.frozenBankAttempts += 1;
		}
		entry.snapshots.push({
			questionsSnapshot: text(row.questions_snapshot),
			optionBankSnapshot,
			multiPartPractice: false,
		});
	}
	for (const row of await queryInChunks(
		runner,
		promptIds,
		(marks) => `
SELECT tp.prompt_id, qa.questions_snapshot, qa.option_bank_snapshot,
	(SELECT COUNT(*) FROM assignment_test_part tp2 WHERE tp2.test_id = tp.test_id) AS part_count
FROM assignment_test_part tp
INNER JOIN quiz_attempt qa ON qa.test_id = tp.test_id
WHERE tp.prompt_id IN (${marks})`,
	)) {
		const entry = ensure(text(row.prompt_id));
		const optionBankSnapshot =
			row.option_bank_snapshot === null ||
			row.option_bank_snapshot === undefined
				? null
				: text(row.option_bank_snapshot);
		entry.practiceAttempts += 1;
		if (isFrozenOptionBankSnapshot(optionBankSnapshot)) {
			entry.frozenBankAttempts += 1;
		}
		entry.snapshots.push({
			questionsSnapshot: text(row.questions_snapshot),
			optionBankSnapshot,
			multiPartPractice: count(row.part_count) > 1,
		});
	}
	return result;
}

const MCQ_OPTION_TYPES: ReadonlySet<string> = new Set([
	"mcq",
	"mcq1",
	"mcq3",
	"mcq_many",
]);

function areStringArraysEqual(
	a: readonly string[] | null,
	b: readonly string[] | null,
): boolean {
	if (a === b) return true;
	if (!a || !b || a.length !== b.length) return false;
	return a.every((item, index) => item === b[index]);
}

function checkQuestionsCompatible(
	questions: readonly StoredQuestion[],
	fallbackType: string,
	source: {
		skill: string;
		type: string;
		optionBank: string;
	},
	sourceQuestions: readonly StoredQuestion[],
	sourceGroups: readonly StoredGroup[],
): LibrarySyncBlocker | null {
	if (questions.length !== sourceQuestions.length) {
		return "question_count_mismatch";
	}
	if (
		fallbackType !== source.type &&
		questions.some((question) => question.type === null)
	) {
		return "type_fallback_mismatch";
	}
	const topBank = parseStrictOptionBank(source.optionBank) ?? [];
	for (let i = 0; i < sourceQuestions.length; i += 1) {
		const question = questions[i];
		const srcQuestion = sourceQuestions[i];
		if (!question || !srcQuestion) return "question_count_mismatch";
		const sourceGroup = sourceGroups.find(
			(group) => i >= group.startIndex && i < group.startIndex + group.count,
		);
		const srcEffectiveType =
			srcQuestion.type || sourceGroup?.type || source.type;
		const srcBank = sourceGroup ? sourceGroup.optionBank : topBank;
		const srcBankKind =
			srcEffectiveType === "mcq_many"
				? undefined
				: libraryOptionBankKindFor(source.skill, srcEffectiveType, [], srcBank);
		const qEffectiveType = question.type || fallbackType;

		if (
			SPECIAL_QUESTION_TYPES.has(qEffectiveType) ||
			SPECIAL_QUESTION_TYPES.has(srcEffectiveType)
		) {
			if (qEffectiveType !== srcEffectiveType) return "answer_mismatch";
		}
		if (question.answerSet !== srcQuestion.answerSet) {
			return "answer_mismatch";
		}

		const qAnswer = normalizeAnswer(question.answer);
		if (!qAnswer) return "answer_mismatch";

		if (srcBankKind === "letter" || srcBankKind === "roman") {
			const qKind = answerKindByType[qEffectiveType];
			if (question.hasOwnChoices) return "answer_mismatch";
			// Cho phép duy nhất legacy `shortans` (vd b13 Q6–Q9) khi đáp án chính
			// khớp và nhãn nằm trong bank nguồn.
			const isLegacyShortans =
				qKind === undefined && qEffectiveType === "shortans";
			if (!isLegacyShortans && qKind !== srcBankKind) {
				return "answer_mismatch";
			}
			if (qAnswer !== normalizeAnswer(srcQuestion.answer)) {
				return "answer_mismatch";
			}
			const labels = extendedAnswerChoices(srcBankKind).map((label) =>
				label.toLowerCase(),
			);
			const idx = labels.indexOf(qAnswer);
			if (idx < 0 || idx >= srcBank.length) {
				return "answer_mismatch";
			}
		} else {
			const qKind = answerKindByType[qEffectiveType];
			const srcKind = answerKindByType[srcEffectiveType];
			if (qKind !== srcKind) return "answer_mismatch";
			if (
				(MCQ_OPTION_TYPES.has(qEffectiveType) ||
					MCQ_OPTION_TYPES.has(srcEffectiveType)) &&
				!areStringArraysEqual(question.opts, srcQuestion.opts)
			) {
				return "answer_mismatch";
			}
			const accepted = new Set(
				[srcQuestion.answer, ...srcQuestion.alts.split(ALT_SEPARATOR)]
					.map(normalizeAnswer)
					.filter(Boolean),
			);
			if (!accepted.has(qAnswer)) return "answer_mismatch";
		}
	}
	return null;
}

function evaluateLibraryCloneSync(input: {
	clone: {
		skill: string;
		type: string;
		status: string;
		questions: string;
	};
	source:
		| {
				skill: string;
				type: string;
				status: string;
				questions: string;
				optionBank: string;
				groups: string;
		  }
		| undefined;
	parsedRef: ParsedLibraryRef | null;
	snapshots: readonly AttemptSnapshotInfo[];
}): {
	sourceState: LibrarySyncSourceState;
	syncable: boolean;
	syncBlocker?: LibrarySyncBlocker;
} {
	if (input.parsedRef?.kind !== "library_exercise") {
		return {
			sourceState: "unsupported",
			syncable: false,
			syncBlocker: "unsupported_source",
		};
	}
	const { source, clone } = input;
	if (!source) {
		return {
			sourceState: "missing",
			syncable: false,
			syncBlocker: "source_missing",
		};
	}
	if (source.status !== "ready") {
		return {
			sourceState: "not_ready",
			syncable: false,
			syncBlocker: "source_not_ready",
		};
	}
	if (classifyMissingBank(source) !== null) {
		return {
			sourceState: "broken",
			syncable: false,
			syncBlocker: "source_broken",
		};
	}
	const sourceQuestions = parseStrictStoredQuestions(source.questions);
	if (!sourceQuestions || sourceQuestions.length === 0) {
		return {
			sourceState: "broken",
			syncable: false,
			syncBlocker: "source_broken",
		};
	}
	const sourceGroups = parseStrictStoredGroups(
		source.groups,
		sourceQuestions.length,
	);
	if (sourceGroups === null) {
		return {
			sourceState: "broken",
			syncable: false,
			syncBlocker: "group_coverage_mismatch",
		};
	}
	const sourceState: LibrarySyncSourceState = "clean";
	if (clone.status !== "ready") {
		return { sourceState, syncable: false, syncBlocker: "clone_not_ready" };
	}
	if (clone.skill !== source.skill) {
		return { sourceState, syncable: false, syncBlocker: "skill_mismatch" };
	}
	const cloneQuestions = parseStrictStoredQuestions(clone.questions);
	if (!cloneQuestions) {
		return { sourceState, syncable: false, syncBlocker: "answer_mismatch" };
	}
	const cloneBlocker = checkQuestionsCompatible(
		cloneQuestions,
		clone.type,
		source,
		sourceQuestions,
		sourceGroups,
	);
	if (cloneBlocker !== null) {
		return { sourceState, syncable: false, syncBlocker: cloneBlocker };
	}
	for (const snapshot of input.snapshots) {
		if (snapshot.multiPartPractice) {
			return { sourceState, syncable: false, syncBlocker: "snapshot_mismatch" };
		}
		const snapQuestions = parseStrictStoredQuestions(
			snapshot.questionsSnapshot,
		);
		if (!snapQuestions) {
			return { sourceState, syncable: false, syncBlocker: "snapshot_mismatch" };
		}
		const snapBlocker = checkQuestionsCompatible(
			snapQuestions,
			clone.type,
			source,
			sourceQuestions,
			sourceGroups,
		);
		if (snapBlocker !== null) {
			return { sourceState, syncable: false, syncBlocker: "snapshot_mismatch" };
		}
	}
	return { sourceState, syncable: true };
}

function rowToSourceShape(row: Record<string, unknown>) {
	return {
		skill: text(row.skill),
		type: text(row.type),
		status: text(row.status),
		questions: text(row.questions),
		optionBank: text(row.option_bank),
		groups: text(row.groups),
	};
}

export async function auditMissingOptionBanks(
	runner: OptionBankSqlRunner,
): Promise<MissingBankAudit> {
	const scanned: MissingBankAudit["scanned"] = {
		assignment_prompt: 0,
		study_pack_exercise: 0,
		library_test_part: 0,
	};
	const findings: MissingBankFinding[] = [];
	for (const source of OPTION_BANK_SOURCES) {
		const pending: Array<{
			row: Record<string, unknown>;
			reason: MissingBankReason;
		}> = [];
		let cursor = "";
		while (true) {
			const page = await runner.queryRows(
				`${SOURCE_COLUMNS[source]} WHERE id > ? ORDER BY id LIMIT ${PAGE_SIZE}`,
				[cursor],
			);
			scanned[source] += page.length;
			for (const row of page) {
				const reason = classifyMissingBank({
					skill: text(row.skill),
					type: text(row.type),
					questions: text(row.questions),
					optionBank: text(row.option_bank),
					groups: text(row.groups),
				});
				if (reason) pending.push({ row, reason });
			}
			const last = page.at(-1);
			if (!last || page.length < PAGE_SIZE) break;
			cursor = text(last.id);
		}

		const ids = pending.map(({ row }) => text(row.id));
		const usage = new Map<string, Record<string, unknown>>();
		const practice = new Map<string, number>();
		const sourceExercises = new Map<string, Record<string, unknown>>();
		let attemptCounts = new Map<string, AttemptCounts>();

		if (source === "assignment_prompt") {
			for (const row of await queryInChunks(
				runner,
				ids,
				(marks) => `
SELECT ca.prompt_id,
	COUNT(DISTINCT ca.id) AS assigned,
	COUNT(DISTINCT CASE WHEN qa.status = 'in_progress' THEN qa.id END) AS in_progress,
	COUNT(DISTINCT CASE WHEN qa.status = 'submitted' THEN qa.id END) AS submitted
FROM class_assignment ca
LEFT JOIN quiz_attempt qa ON qa.assignment_id = ca.id
WHERE ca.prompt_id IN (${marks})
GROUP BY ca.prompt_id`,
			)) {
				usage.set(text(row.prompt_id), row);
			}
			for (const row of await queryInChunks(
				runner,
				ids,
				(marks) => `
SELECT tp.prompt_id, COUNT(DISTINCT qa.id) AS attempts
FROM assignment_test_part tp
INNER JOIN quiz_attempt qa ON qa.test_id = tp.test_id
WHERE tp.prompt_id IN (${marks})
GROUP BY tp.prompt_id`,
			)) {
				practice.set(text(row.prompt_id), count(row.attempts));
			}

			const cloneIds: string[] = [];
			const exerciseIds = new Set<string>();
			for (const { row } of pending) {
				const origin = originOf(source, text(row.library_ref));
				if (origin !== "library_clone" && origin !== "superseded") continue;
				cloneIds.push(text(row.id));
				const parsed = parseLibraryRef(text(row.library_ref));
				if (parsed?.kind === "library_exercise") {
					exerciseIds.add(parsed.sourceId);
				}
			}
			if (exerciseIds.size > 0) {
				for (const exRow of await queryInChunks(
					runner,
					[...exerciseIds],
					(marks) =>
						`SELECT id, skill, type, status, questions, option_bank, groups FROM study_pack_exercise WHERE id IN (${marks})`,
				)) {
					sourceExercises.set(text(exRow.id), exRow);
				}
			}
			attemptCounts = await loadAttemptCounts(runner, cloneIds);
		}

		for (const { row, reason } of pending) {
			const id = text(row.id);
			const rawLibraryRef = text(row.library_ref);
			const origin = originOf(source, rawLibraryRef);
			const skill = text(row.skill);
			const type = text(row.type);
			const questions = text(row.questions);
			const isLibrary = origin === "library_clone" || origin === "superseded";
			const parsedRef = isLibrary ? parseLibraryRef(rawLibraryRef) : null;
			const attemptInfo = attemptCounts.get(id);
			const syncEval = isLibrary
				? evaluateLibraryCloneSync({
						clone: {
							skill,
							type,
							status: text(row.status),
							questions,
						},
						source:
							parsedRef?.kind === "library_exercise" &&
							sourceExercises.has(parsedRef.sourceId)
								? rowToSourceShape(
										sourceExercises.get(parsedRef.sourceId) ?? {},
									)
								: undefined,
						parsedRef,
						snapshots: attemptInfo?.snapshots ?? [],
					})
				: undefined;

			findings.push({
				source,
				id,
				orgId: text(row.org_id) || null,
				origin,
				title: text(row.title),
				skill,
				type,
				status: text(row.status),
				reason,
				repairable:
					origin === "org" &&
					reason === "empty_bank" &&
					hasNoGroups(text(row.groups)) &&
					isCompleteOptionBank({
						skill,
						type,
						questions: parseStoredQuestions(questions),
						optionBank: LARGEST_BANK,
					}),
				...(syncEval
					? {
							sourceState: syncEval.sourceState,
							syncable: syncEval.syncable,
							...(syncEval.syncBlocker
								? { syncBlocker: syncEval.syncBlocker }
								: {}),
						}
					: { syncable: false }),
				frozenBankAttempts: attemptInfo?.frozenBankAttempts ?? 0,
				questionCount: parseStoredQuestions(questions).length,
				ref: promptRef(source, id),
				assignedCount: count(usage.get(id)?.assigned),
				inProgressCount: count(usage.get(id)?.in_progress),
				submittedCount: count(usage.get(id)?.submitted),
				practiceAttemptCount: practice.get(id) ?? 0,
			});
		}
	}
	return { scanned, findings };
}

/** Số đề do trung tâm tạo, đang được giao, mà học viên không thấy danh sách. */
export function countAssignedOrgMissing(audit: MissingBankAudit): number {
	return audit.findings.filter(
		(finding) =>
			finding.origin === "org" &&
			finding.assignedCount > 0 &&
			MISSING_REASONS.has(finding.reason),
	).length;
}

/** Số bản sao thư viện đang được giao mà học viên không thấy danh sách. */
export function countAssignedLibraryMissing(audit: MissingBankAudit): number {
	return audit.findings.filter(
		(finding) =>
			(finding.origin === "library_clone" || finding.origin === "superseded") &&
			finding.assignedCount > 0 &&
			MISSING_REASONS.has(finding.reason),
	).length;
}

export function formatMissingBankAudit(
	audit: MissingBankAudit,
	options: { showTitles: boolean },
): string {
	const orgLabels = new Map<string, string>();
	const orgLabel = (orgId: string | null) => {
		if (!orgId) return "-";
		const known = orgLabels.get(orgId);
		if (known) return known;
		const label = `org#${orgLabels.size + 1}`;
		orgLabels.set(orgId, label);
		return label;
	};
	const lines = [
		`Scanned: ${OPTION_BANK_SOURCES.map((source) => `${source}=${audit.scanned[source]}`).join(", ")}`,
		`Findings: ${audit.findings.length}; assigned org prompts missing a visible bank: ${countAssignedOrgMissing(audit)}; assigned library prompts missing a visible bank: ${countAssignedLibraryMissing(audit)}`,
	];
	for (const finding of audit.findings) {
		const isLibrary =
			finding.origin === "library_clone" || finding.origin === "superseded";
		lines.push(
			[
				`- ref=${finding.ref}`,
				`reason=${finding.reason}`,
				`repairable=${finding.repairable ? "yes" : "no"}`,
				`source=${finding.source}`,
				`origin=${finding.origin}`,
				orgLabel(finding.orgId),
				`${finding.skill}/${finding.type}`,
				`status=${finding.status}`,
				`questions=${finding.questionCount}`,
				`assigned=${finding.assignedCount}`,
				`in_progress=${finding.inProgressCount}`,
				`submitted=${finding.submittedCount}`,
				`practice_attempts=${finding.practiceAttemptCount}`,
				...(isLibrary
					? [
							`source_state=${finding.sourceState ?? "unsupported"}`,
							`syncable=${finding.syncable ? "yes" : "no"}`,
							...(!finding.syncable && finding.syncBlocker
								? [`sync_blocker=${finding.syncBlocker}`]
								: []),
							`frozen_bank_attempts=${finding.frozenBankAttempts}`,
						]
					: []),
				...(options.showTitles
					? [`title=${JSON.stringify(finding.title)}`]
					: []),
			].join(" "),
		);
	}
	return lines.join("\n");
}

const bankEntriesSchema = z
	.array(
		z
			.object({
				title: z.string().trim().min(1),
				ref: z.string().regex(REF_HEX_REGEX),
				optionBank: z.array(optionBankItemSchema).min(2),
			})
			.strict(),
	)
	.min(1)
	.max(50);

export type OptionBankEntry = z.infer<typeof bankEntriesSchema>[number];

export function parseOptionBankEntries(raw: string): OptionBankEntry[] {
	let json: unknown;
	try {
		json = JSON.parse(raw);
	} catch {
		throw new Error("Option bank JSON is malformed.");
	}
	const parsed = bankEntriesSchema.safeParse(json);
	if (!parsed.success) {
		throw new Error(
			`Invalid option bank JSON: ${parsed.error.issues
				.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
				.join("; ")}`,
		);
	}
	if (
		new Set(parsed.data.map((entry) => entry.ref)).size !== parsed.data.length
	) {
		throw new Error("Each ref may appear only once.");
	}
	return parsed.data;
}

/**
 * Parse danh sách `ref` (hex 16 ký tự thường, phân cách bởi dấu phẩy hoặc
 * khoảng trắng) cho `sync-library-*`. Không bao giờ echo lại input gốc trong
 * thông báo lỗi để tránh rò rỉ dữ liệu nếu người vận hành dán nhầm.
 */
export function parseSyncLibraryRefs(raw: string): string[] {
	const tokens = raw
		.split(/[\s,]+/)
		.map((item) => item.trim())
		.filter(Boolean);
	if (tokens.length === 0) {
		throw new Error("SYNC_LIBRARY_REFS must contain at least one ref.");
	}
	if (tokens.length > SYNC_REFS_MAX) {
		throw new Error(
			`SYNC_LIBRARY_REFS exceeds the ${SYNC_REFS_MAX}-ref limit.`,
		);
	}
	const seen = new Set<string>();
	for (const token of tokens) {
		if (!REF_HEX_REGEX.test(token)) {
			throw new Error(
				"Every entry in SYNC_LIBRARY_REFS must be a 16-char lowercase hex ref.",
			);
		}
		if (seen.has(token)) {
			throw new Error("Each ref in SYNC_LIBRARY_REFS may appear only once.");
		}
		seen.add(token);
	}
	return [...seen];
}

export type RepairMode = "fill" | "rollback";

export interface OptionBankPlanItem {
	entryNumber: number;
	action: "write" | "unchanged";
	id: string;
	nextBank: string;
	statement: SqlStatement;
}

function bankProblem(
	row: { skill: string; type: string; questions: string },
	optionBank: readonly string[],
): string | null {
	const questions = parseStoredQuestions(row.questions);
	if (
		questions.length > 0 &&
		isCompleteOptionBank({
			skill: row.skill,
			type: row.type,
			questions,
			optionBank,
		})
	) {
		return null;
	}
	if (optionBank.length > ASSIGNMENT_OPTION_BANK_MAX) {
		return `option bank has ${optionBank.length} rows, over the ${ASSIGNMENT_OPTION_BANK_MAX}-row limit`;
	}
	if (optionBank.length < questions.length) {
		return `option bank has ${optionBank.length} rows for ${questions.length} questions; this prompt type needs at least one row per question`;
	}
	return "option bank does not cover every stored answer";
}

/**
 * Dựng kế hoạch ghi. Ném lỗi khi bất kỳ mục nào không khớp hoặc không hợp lệ,
 * để không bao giờ ghi một phần danh sách. Mỗi mục nhắm đúng một đề qua `ref`.
 * `fill` chỉ điền bank rỗng; `rollback` chỉ xoá bank vẫn đúng bằng bank đã nạp.
 */
export async function buildOptionBankPlan(
	runner: OptionBankSqlRunner,
	entries: readonly OptionBankEntry[],
	mode: RepairMode,
): Promise<OptionBankPlanItem[]> {
	const items: OptionBankPlanItem[] = [];
	const problems: string[] = [];
	const answersByBank = new Map<string, string>();
	for (const [index, entry] of entries.entries()) {
		const report = (problem: string) =>
			problems.push(`entry ${index + 1}: ${problem}`);
		const row = (
			await runner.queryRows(
				"SELECT id, skill, type, questions, option_bank, groups, library_ref FROM assignment_prompt WHERE TRIM(title) = ?",
				[entry.title],
			)
		).find(
			(item) => promptRef("assignment_prompt", text(item.id)) === entry.ref,
		);
		if (!row) {
			report("no prompt matches title+ref");
			continue;
		}
		if (text(row.library_ref).trim() !== "" || !hasNoGroups(text(row.groups))) {
			report(
				"prompt comes from the library or uses groups; fix it at the source",
			);
			continue;
		}
		const storedRaw = text(row.option_bank);
		const stored = parseStrictOptionBank(storedRaw);
		const filledBank = JSON.stringify(entry.optionBank);
		const isFilled = JSON.stringify(stored) === filledBank;
		const isEmpty = stored?.length === 0;
		if (!isFilled && !isEmpty) {
			report("prompt already has a different option bank");
			continue;
		}
		const questionsRaw = text(row.questions);
		const problem = bankProblem(
			{ skill: text(row.skill), type: text(row.type), questions: questionsRaw },
			entry.optionBank,
		);
		if (problem) {
			report(problem);
			continue;
		}
		// Khi nạp: nhãn là vị trí trong bank, nên cùng một danh sách mà đáp án lưu khác nhau
		// nghĩa là ít nhất một đề được soạn theo thứ tự heading khác.
		const answers = JSON.stringify(
			parseStoredQuestions(questionsRaw).map((question) => question.answer),
		);
		const sameBankAnswers = answersByBank.get(filledBank);
		if (
			mode === "fill" &&
			sameBankAnswers !== undefined &&
			sameBankAnswers !== answers
		) {
			report(
				"shares its option bank with another entry but the stored answers differ; check the row order",
			);
			continue;
		}
		answersByBank.set(filledBank, answers);

		const nextBank = mode === "fill" ? filledBank : "[]";
		const isDone = mode === "fill" ? isFilled : isEmpty;
		const id = text(row.id);
		items.push({
			entryNumber: index + 1,
			action: isDone ? "unchanged" : "write",
			id,
			nextBank,
			statement: {
				sql: "UPDATE assignment_prompt SET option_bank = ? WHERE id = ? AND option_bank = ? AND questions = ? AND library_ref IS NULL",
				args: [nextBank, id, storedRaw, questionsRaw],
			},
		});
	}
	if (problems.length > 0) {
		throw new Error(`Nothing was written. ${problems.join("; ")}`);
	}
	return items;
}

/**
 * Mục `unchanged` khi nạp nghĩa là đề đã có sẵn đúng bank đó: do một lượt apply
 * trước ghi, hoặc do giáo viên tự nhập. Chỉ log của lượt apply trước phân biệt
 * được, nên báo cáo nhắc đối chiếu trước khi rollback.
 */
export function formatOptionBankPlan(
	entries: readonly OptionBankEntry[],
	items: readonly OptionBankPlanItem[],
): string {
	return items
		.map((item) => {
			const entry = entries[item.entryNumber - 1];
			const note =
				item.action === "write"
					? ""
					: item.nextBank === "[]"
						? " (already empty)"
						: " (already has this bank; roll it back only if an earlier apply log shows action=write)";
			return `- entry ${item.entryNumber} ref=${entry?.ref} rows=${entry?.optionBank.length} action=${item.action}${note}`;
		})
		.join("\n");
}

/** Ghi kế hoạch rồi đọc lại; ném lỗi nếu có đề không mang đúng bank mong đợi. */
export async function applyOptionBankPlan(
	runner: OptionBankSqlRunner,
	items: readonly OptionBankPlanItem[],
): Promise<number> {
	const writes = items.filter((item) => item.action === "write");
	let runError: unknown;
	try {
		await runner.run(writes.map((item) => item.statement));
	} catch (err) {
		// D1 REST gửi từng câu lệnh, nên lỗi giữa chừng có thể đã ghi một phần.
		runError = err;
	}
	const describe = (err: unknown) =>
		err instanceof Error ? err.message : String(err);
	let rows: Array<Record<string, unknown>>;
	try {
		rows = await queryInChunks(
			runner,
			items.map((item) => item.id),
			(marks) =>
				`SELECT id, option_bank FROM assignment_prompt WHERE id IN (${marks})`,
		);
	} catch (err) {
		throw new Error(
			`Could not read the prompts back, so some of the ${writes.length} write(s) may be in place. Run dry-run before retrying. ${runError === undefined ? "" : `Write error: ${describe(runError)}. `}Read error: ${describe(err)}`,
		);
	}
	const stored = new Map(
		rows.map((row) => [text(row.id), text(row.option_bank)]),
	);
	if (runError !== undefined) {
		const done = writes
			.filter(
				(item) =>
					JSON.stringify(parseStrictOptionBank(stored.get(item.id) ?? "")) ===
					item.nextBank,
			)
			.map((item) => item.entryNumber);
		throw new Error(
			`Run stopped early; entries now in the target state: ${done.join(", ") || "none"} of ${writes.length} write(s). ${describe(runError)}`,
		);
	}
	const mismatches = items.filter(
		(item) =>
			JSON.stringify(parseStrictOptionBank(stored.get(item.id) ?? "")) !==
			item.nextBank,
	);
	if (mismatches.length > 0) {
		throw new Error(
			`Verification failed for ${mismatches.length} of ${items.length} prompt(s); a teacher may have edited them at the same time. Re-run the audit.`,
		);
	}
	return writes.length;
}

const syncedFieldsSchema = z
	.object({
		part: z.string(),
		type: z.string(),
		title: z.string(),
		band: z.string(),
		level: z.string(),
		intro: z.string(),
		passage: z.string(),
		transcript: z.string(),
		audioName: z.string(),
		audioUrl: z.string(),
		audioKey: z.string().nullable(),
		// Bản sao lưu cũ không có trường này: `undefined` nghĩa là không biết, nên
		// khi khôi phục thì giữ nguyên giá trị đang lưu.
		youtubeId: z.string().nullable().optional(),
		imageUrl: z.string(),
		questions: z.string(),
		optionBank: z.string(),
		groups: z.string(),
		note: z.string(),
	})
	.strict();

export type LibrarySyncFields = z.infer<typeof syncedFieldsSchema>;

const librarySyncPreimageSchema = z
	.object({
		ref: z.string().regex(REF_HEX_REGEX),
		id: z.string().min(1),
		skill: z.string().min(1),
		libraryRef: z.string().min(1),
		before: syncedFieldsSchema,
		target: syncedFieldsSchema,
	})
	.strict();

export type LibrarySyncPreimage = z.infer<typeof librarySyncPreimageSchema>;

const librarySyncBackupSchema = z
	.object({
		version: z.literal(1),
		entries: z.array(librarySyncPreimageSchema).min(1).max(SYNC_REFS_MAX),
	})
	.strict();

export type LibrarySyncBackupFile = z.infer<typeof librarySyncBackupSchema>;

export interface LibrarySyncPlanItem {
	entryNumber: number;
	ref: string;
	action: "write" | "unchanged";
	id: string;
	skill: string;
	libraryRef: string;
	frozenBankAttempts: number;
	before: LibrarySyncFields;
	target: LibrarySyncFields;
	statement: SqlStatement;
}

export interface LibrarySyncRollbackItem {
	entryNumber: number;
	ref: string;
	action: "write" | "unchanged";
	id: string;
	before: LibrarySyncFields;
	target: LibrarySyncFields;
	statement: SqlStatement;
}

function rowToSyncedFields(row: Record<string, unknown>): LibrarySyncFields {
	return {
		part: text(row.part),
		type: text(row.type),
		title: text(row.title),
		band: text(row.band),
		level: text(row.level),
		intro: text(row.intro),
		passage: text(row.passage),
		transcript: text(row.transcript),
		audioName: text(row.audio_name),
		audioUrl: text(row.audio_url),
		audioKey:
			row.audio_key === null || row.audio_key === undefined
				? null
				: text(row.audio_key),
		youtubeId: nullableTrimmedText(row.youtube_video),
		imageUrl: text(row.image_url),
		questions: text(row.questions),
		optionBank: text(row.option_bank),
		groups: text(row.groups),
		note: text(row.note),
	};
}

function buildTargetFieldsFromSource(
	cloneRow: Record<string, unknown>,
	sourceRow: Record<string, unknown>,
): { target: LibrarySyncFields; sourceImageUrl: string } {
	const audioUrl = text(sourceRow.audio_url).trim();
	const audioKey = nullableTrimmedText(sourceRow.audio_key);
	const audioName = extractAudioName(audioUrl || audioKey || "");
	const sourceImageUrl = text(sourceRow.image_url).trim();
	const cloneImageUrl = text(cloneRow.image_url);
	return {
		sourceImageUrl,
		target: {
			part: text(sourceRow.part),
			type: text(sourceRow.type),
			title: text(sourceRow.title),
			band: text(sourceRow.band),
			level: text(sourceRow.level),
			intro: text(sourceRow.intro),
			passage: text(sourceRow.passage),
			transcript: text(sourceRow.transcript),
			audioName,
			audioUrl,
			audioKey,
			youtubeId: nullableTrimmedText(sourceRow.youtube_video),
			imageUrl:
				cloneImageUrl.trim().length > 0 ? cloneImageUrl : sourceImageUrl,
			questions: text(sourceRow.questions),
			optionBank: text(sourceRow.option_bank),
			groups: text(sourceRow.groups).trim() || "[]",
			note: text(sourceRow.note),
		},
	};
}

function areSyncedFieldsEqual(
	a: LibrarySyncFields,
	b: LibrarySyncFields,
): boolean {
	return (
		a.part === b.part &&
		a.type === b.type &&
		a.title === b.title &&
		a.band === b.band &&
		a.level === b.level &&
		a.intro === b.intro &&
		a.passage === b.passage &&
		a.transcript === b.transcript &&
		a.audioName === b.audioName &&
		a.audioUrl === b.audioUrl &&
		a.audioKey === b.audioKey &&
		(a.youtubeId === undefined ||
			b.youtubeId === undefined ||
			a.youtubeId === b.youtubeId) &&
		a.imageUrl === b.imageUrl &&
		a.questions === b.questions &&
		a.optionBank === b.optionBank &&
		a.groups === b.groups &&
		a.note === b.note
	);
}

/**
 * Dựng kế hoạch đồng bộ CAS đơn nguyên cho danh sách `ref` tường minh của các
 * bản sao `library_exercise:*` (bao gồm `@superseded:*`). Fail-closed nếu bất
 * kỳ mục nào không khớp hoặc vi phạm bất biến tương thích.
 */
export async function buildLibrarySyncPlan(
	runner: OptionBankSqlRunner,
	refs: readonly string[],
): Promise<LibrarySyncPlanItem[]> {
	const wanted = new Set(refs);
	const matchedByRef = new Map<string, Record<string, unknown>>();
	let cursor = "";
	while (matchedByRef.size < wanted.size) {
		const page = await runner.queryRows(
			`${SYNC_PROMPT_COLUMNS} WHERE id > ? ORDER BY id LIMIT ${PAGE_SIZE}`,
			[cursor],
		);
		for (const row of page) {
			const ref = promptRef("assignment_prompt", text(row.id));
			if (wanted.has(ref)) matchedByRef.set(ref, row);
		}
		const last = page.at(-1);
		if (!last || page.length < PAGE_SIZE) break;
		cursor = text(last.id);
	}

	const cloneIds: string[] = [];
	const exerciseIds = new Set<string>();
	for (const ref of refs) {
		const row = matchedByRef.get(ref);
		if (!row) continue;
		const parsed = parseLibraryRef(text(row.library_ref));
		if (parsed?.kind === "library_exercise") {
			cloneIds.push(text(row.id));
			exerciseIds.add(parsed.sourceId);
		}
	}

	const sourceById = new Map<string, Record<string, unknown>>();
	if (exerciseIds.size > 0) {
		for (const row of await queryInChunks(
			runner,
			[...exerciseIds],
			(marks) => `${SYNC_SOURCE_COLUMNS} WHERE id IN (${marks})`,
		)) {
			sourceById.set(text(row.id), row);
		}
	}
	const attemptCounts = await loadAttemptCounts(runner, cloneIds);

	const items: LibrarySyncPlanItem[] = [];
	const problems: string[] = [];

	for (const [index, ref] of refs.entries()) {
		const report = (problem: string) =>
			problems.push(`entry ${index + 1} ref=${ref}: ${problem}`);
		const cloneRow = matchedByRef.get(ref);
		if (!cloneRow) {
			report("no prompt matches ref");
			continue;
		}
		const id = text(cloneRow.id);
		const skill = text(cloneRow.skill);
		const rawLibraryRef = text(cloneRow.library_ref);
		const origin = originOf("assignment_prompt", rawLibraryRef);
		if (origin === "org") {
			report("org-authored prompt; use apply mode instead");
			continue;
		}
		const parsedRef = parseLibraryRef(rawLibraryRef);
		if (parsedRef?.kind !== "library_exercise") {
			report("unsupported library source (only library_exercise is syncable)");
			continue;
		}
		const sourceRow = sourceById.get(parsedRef.sourceId);
		if (!sourceRow) {
			report("source_missing");
			continue;
		}
		if (text(sourceRow.status) !== "ready") {
			report("source_not_ready");
			continue;
		}
		const sourceQuestions = parseStrictStoredQuestions(
			text(sourceRow.questions),
		);
		if (
			classifyMissingBank(rowToSourceShape(sourceRow)) !== null ||
			!sourceQuestions ||
			sourceQuestions.length === 0
		) {
			report("source_broken");
			continue;
		}
		const before = rowToSyncedFields(cloneRow);
		const { target, sourceImageUrl } = buildTargetFieldsFromSource(
			cloneRow,
			sourceRow,
		);
		const attemptInfo = attemptCounts.get(id) ?? {
			assignmentAttempts: 0,
			practiceAttempts: 0,
			frozenBankAttempts: 0,
			snapshots: [],
		};

		const cloneMissing = classifyMissingBank({
			skill,
			type: text(cloneRow.type),
			questions: text(cloneRow.questions),
			optionBank: text(cloneRow.option_bank),
			groups: text(cloneRow.groups),
		});

		const statement: SqlStatement = {
			sql: `UPDATE assignment_prompt
SET part = ?, type = ?, title = ?, band = ?, level = ?, intro = ?, passage = ?, transcript = ?,
	audio_name = ?, audio_url = ?, audio_key = ?, youtube_video = ?,
	image_url = CASE WHEN TRIM(image_url) = '' THEN ? ELSE image_url END,
	questions = ?, option_bank = ?, groups = ?, note = ?
WHERE id = ?
	AND skill = ?
	AND status = 'ready'
	AND library_ref IS ?
	AND type = ?
	AND questions = ?
	AND option_bank = ?
	AND groups = ?
	AND EXISTS (
		SELECT 1 FROM study_pack_exercise
		WHERE id = ?
			AND updated_at = ?
			AND status = 'ready'
			AND type = ?
			AND questions = ?
			AND option_bank = ?
			AND groups = ?
	)
	AND (SELECT COUNT(*) FROM class_assignment ca INNER JOIN quiz_attempt qa ON qa.assignment_id = ca.id WHERE ca.prompt_id = assignment_prompt.id) = ?
	AND (SELECT COUNT(*) FROM assignment_test_part tp INNER JOIN quiz_attempt qa ON qa.test_id = tp.test_id WHERE tp.prompt_id = assignment_prompt.id) = ?`,
			args: [
				target.part,
				target.type,
				target.title,
				target.band,
				target.level,
				target.intro,
				target.passage,
				target.transcript,
				target.audioName,
				target.audioUrl,
				target.audioKey,
				target.youtubeId ?? null,
				sourceImageUrl,
				target.questions,
				target.optionBank,
				target.groups,
				target.note,
				id,
				skill,
				rawLibraryRef,
				before.type,
				before.questions,
				before.optionBank,
				before.groups,
				parsedRef.sourceId,
				sourceRow.updated_at,
				target.type,
				target.questions,
				text(sourceRow.option_bank),
				text(sourceRow.groups),
				attemptInfo.assignmentAttempts,
				attemptInfo.practiceAttempts,
			],
		};

		if (cloneMissing === null) {
			if (areSyncedFieldsEqual(before, target)) {
				items.push({
					entryNumber: index + 1,
					ref,
					action: "unchanged",
					id,
					skill,
					libraryRef: rawLibraryRef,
					frozenBankAttempts: attemptInfo.frozenBankAttempts,
					before,
					target,
					statement,
				});
				continue;
			}
			report(
				"prompt does not have a missing option bank; refusing to overwrite healthy prompt",
			);
			continue;
		}

		const syncEval = evaluateLibraryCloneSync({
			clone: {
				skill,
				type: text(cloneRow.type),
				status: text(cloneRow.status),
				questions: text(cloneRow.questions),
			},
			source: rowToSourceShape(sourceRow),
			parsedRef,
			snapshots: attemptInfo.snapshots,
		});
		if (!syncEval.syncable) {
			report(`not syncable (${syncEval.syncBlocker ?? "unknown"})`);
			continue;
		}

		items.push({
			entryNumber: index + 1,
			ref,
			action: "write",
			id,
			skill,
			libraryRef: rawLibraryRef,
			frozenBankAttempts: attemptInfo.frozenBankAttempts,
			before,
			target,
			statement,
		});
	}

	if (problems.length > 0) {
		throw new Error(`Nothing was written. ${problems.join("; ")}`);
	}
	return items;
}

export function formatLibrarySyncPlan(
	items: readonly LibrarySyncPlanItem[],
): string {
	return items
		.map((item) => {
			const note =
				item.action === "write" ? "" : " (already synced with clean source)";
			return `- entry ${item.entryNumber} ref=${item.ref} action=${item.action} frozen_bank_attempts=${item.frozenBankAttempts}${note}`;
		})
		.join("\n");
}

function createLibrarySyncBackup(
	items: readonly LibrarySyncPlanItem[],
): LibrarySyncBackupFile {
	return {
		version: 1,
		entries: items
			.filter((item) => item.action === "write")
			.map((item) => ({
				ref: item.ref,
				id: item.id,
				skill: item.skill,
				libraryRef: item.libraryRef,
				before: item.before,
				target: item.target,
			})),
	};
}

export function serializeLibrarySyncBackup(
	items: readonly LibrarySyncPlanItem[],
): string {
	return JSON.stringify(createLibrarySyncBackup(items), null, 2);
}

export function parseLibrarySyncBackup(raw: string): LibrarySyncBackupFile {
	let json: unknown;
	try {
		json = JSON.parse(raw);
	} catch {
		throw new Error("Library sync backup file is malformed JSON.");
	}
	const parsed = librarySyncBackupSchema.safeParse(json);
	if (!parsed.success) {
		throw new Error(
			`Invalid library sync backup file: ${parsed.error.issues
				.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
				.join("; ")}`,
		);
	}
	if (
		new Set(parsed.data.entries.map((entry) => entry.id)).size !==
		parsed.data.entries.length
	) {
		throw new Error("Library sync backup contains duplicate prompt IDs.");
	}
	return parsed.data;
}

/** Ghi kế hoạch đồng bộ thư viện rồi đọc lại kiểm chứng đầy đủ 16 cột. */
export async function applyLibrarySyncPlan(
	runner: OptionBankSqlRunner,
	items: readonly LibrarySyncPlanItem[],
): Promise<number> {
	const writes = items.filter((item) => item.action === "write");
	let runError: unknown;
	try {
		await runner.run(writes.map((item) => item.statement));
	} catch (err) {
		runError = err;
	}
	const describe = (err: unknown) =>
		err instanceof Error ? err.message : String(err);
	let rows: Array<Record<string, unknown>>;
	try {
		rows = await queryInChunks(
			runner,
			items.map((item) => item.id),
			(marks) => `${SYNC_PROMPT_COLUMNS} WHERE id IN (${marks})`,
		);
	} catch (err) {
		throw new Error(
			`Could not read the prompts back, so some of the ${writes.length} write(s) may be in place. Run sync-library-dry-run before retrying. ${runError === undefined ? "" : `Write error: ${describe(runError)}. `}Read error: ${describe(err)}`,
		);
	}
	const byId = new Map(rows.map((row) => [text(row.id), row]));
	const matchesTarget = (item: LibrarySyncPlanItem): boolean => {
		const row = byId.get(item.id);
		if (!row) return false;
		const stored = rowToSyncedFields(row);
		return (
			areSyncedFieldsEqual(stored, item.target) &&
			classifyMissingBank({
				skill: item.skill,
				type: stored.type,
				questions: stored.questions,
				optionBank: stored.optionBank,
				groups: stored.groups,
			}) === null
		);
	};
	if (runError !== undefined) {
		const done = writes
			.filter(matchesTarget)
			.map((item) => `${item.entryNumber}(ref=${item.ref})`);
		throw new Error(
			`Run stopped early; entries now in the target state: ${done.join(", ") || "none"} of ${writes.length} write(s). ${describe(runError)}`,
		);
	}
	const mismatches = items.filter((item) => !matchesTarget(item));
	if (mismatches.length > 0) {
		const done = writes
			.filter(matchesTarget)
			.map((item) => `${item.entryNumber}(ref=${item.ref})`);
		const failed = mismatches.map(
			(item) => `${item.entryNumber}(ref=${item.ref})`,
		);
		throw new Error(
			`Verification failed for ${mismatches.length} of ${items.length} prompt(s) [${failed.join(", ")}]; written: ${done.join(", ") || "none"}. Source exercise or attempts may have changed at the same time. Re-run the audit.`,
		);
	}
	return writes.length;
}

export async function buildLibrarySyncRollbackPlan(
	runner: OptionBankSqlRunner,
	backup: LibrarySyncBackupFile,
): Promise<LibrarySyncRollbackItem[]> {
	const rows = await queryInChunks(
		runner,
		backup.entries.map((entry) => entry.id),
		(marks) => `${SYNC_PROMPT_COLUMNS} WHERE id IN (${marks})`,
	);
	const byId = new Map(rows.map((row) => [text(row.id), row]));
	const items: LibrarySyncRollbackItem[] = [];
	const problems: string[] = [];

	for (const [index, entry] of backup.entries.entries()) {
		const report = (problem: string) =>
			problems.push(`entry ${index + 1} ref=${entry.ref}: ${problem}`);
		const row = byId.get(entry.id);
		if (!row) {
			report("prompt not found");
			continue;
		}
		const stored = rowToSyncedFields(row);
		const statement: SqlStatement = {
			sql: `UPDATE assignment_prompt
SET part = ?, type = ?, title = ?, band = ?, level = ?, intro = ?, passage = ?, transcript = ?,
	audio_name = ?, audio_url = ?, audio_key = ?, youtube_video = ?, image_url = ?,
	questions = ?, option_bank = ?, groups = ?, note = ?
WHERE id = ?
	AND skill = ?
	AND library_ref IS ?
	AND part = ?
	AND type = ?
	AND title = ?
	AND band = ?
	AND level = ?
	AND intro = ?
	AND passage = ?
	AND transcript = ?
	AND audio_name = ?
	AND audio_url = ?
	AND audio_key IS ?
	AND youtube_video IS ?
	AND image_url = ?
	AND questions = ?
	AND option_bank = ?
	AND groups = ?
	AND note = ?`,
			args: [
				entry.before.part,
				entry.before.type,
				entry.before.title,
				entry.before.band,
				entry.before.level,
				entry.before.intro,
				entry.before.passage,
				entry.before.transcript,
				entry.before.audioName,
				entry.before.audioUrl,
				entry.before.audioKey,
				(entry.before.youtubeId === undefined
					? stored.youtubeId
					: entry.before.youtubeId) ?? null,
				entry.before.imageUrl,
				entry.before.questions,
				entry.before.optionBank,
				entry.before.groups,
				entry.before.note,
				entry.id,
				entry.skill,
				entry.libraryRef,
				entry.target.part,
				entry.target.type,
				entry.target.title,
				entry.target.band,
				entry.target.level,
				entry.target.intro,
				entry.target.passage,
				entry.target.transcript,
				entry.target.audioName,
				entry.target.audioUrl,
				entry.target.audioKey,
				(entry.target.youtubeId === undefined
					? stored.youtubeId
					: entry.target.youtubeId) ?? null,
				entry.target.imageUrl,
				entry.target.questions,
				entry.target.optionBank,
				entry.target.groups,
				entry.target.note,
			],
		};

		if (areSyncedFieldsEqual(stored, entry.before)) {
			items.push({
				entryNumber: index + 1,
				ref: entry.ref,
				action: "unchanged",
				id: entry.id,
				before: entry.before,
				target: entry.target,
				statement,
			});
			continue;
		}
		if (!areSyncedFieldsEqual(stored, entry.target)) {
			report("prompt changed after sync; refusing to overwrite");
			continue;
		}
		items.push({
			entryNumber: index + 1,
			ref: entry.ref,
			action: "write",
			id: entry.id,
			before: entry.before,
			target: entry.target,
			statement,
		});
	}

	if (problems.length > 0) {
		throw new Error(`Nothing was written. ${problems.join("; ")}`);
	}
	return items;
}

export function formatLibrarySyncRollbackPlan(
	items: readonly LibrarySyncRollbackItem[],
): string {
	return items
		.map((item) => {
			const note = item.action === "write" ? "" : " (already at preimage)";
			return `- entry ${item.entryNumber} ref=${item.ref} action=${item.action}${note}`;
		})
		.join("\n");
}

export async function applyLibrarySyncRollbackPlan(
	runner: OptionBankSqlRunner,
	items: readonly LibrarySyncRollbackItem[],
): Promise<number> {
	const writes = items.filter((item) => item.action === "write");
	let runError: unknown;
	try {
		await runner.run(writes.map((item) => item.statement));
	} catch (err) {
		runError = err;
	}
	const describe = (err: unknown) =>
		err instanceof Error ? err.message : String(err);
	let rows: Array<Record<string, unknown>>;
	try {
		rows = await queryInChunks(
			runner,
			items.map((item) => item.id),
			(marks) => `${SYNC_PROMPT_COLUMNS} WHERE id IN (${marks})`,
		);
	} catch (err) {
		throw new Error(
			`Could not read the prompts back after rollback. ${runError === undefined ? "" : `Write error: ${describe(runError)}. `}Read error: ${describe(err)}`,
		);
	}
	const byId = new Map(rows.map((row) => [text(row.id), row]));
	const matchesBefore = (item: LibrarySyncRollbackItem): boolean => {
		const row = byId.get(item.id);
		return (
			row !== undefined &&
			areSyncedFieldsEqual(rowToSyncedFields(row), item.before)
		);
	};
	if (runError !== undefined) {
		const done = writes
			.filter(matchesBefore)
			.map((item) => `${item.entryNumber}(ref=${item.ref})`);
		throw new Error(
			`Rollback stopped early; entries now at preimage: ${done.join(", ") || "none"} of ${writes.length} write(s). ${describe(runError)}`,
		);
	}
	const mismatches = items.filter((item) => !matchesBefore(item));
	if (mismatches.length > 0) {
		const done = writes
			.filter(matchesBefore)
			.map((item) => `${item.entryNumber}(ref=${item.ref})`);
		const failed = mismatches.map(
			(item) => `${item.entryNumber}(ref=${item.ref})`,
		);
		throw new Error(
			`Rollback verification failed for ${mismatches.length} of ${items.length} prompt(s) [${failed.join(", ")}]; restored: ${done.join(", ") || "none"}. A prompt may have been edited concurrently.`,
		);
	}
	return writes.length;
}
