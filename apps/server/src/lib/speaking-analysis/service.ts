import {
	SPEAKING_ANALYSIS_ERROR_CODES,
	SPEAKING_ANALYSIS_MIN_WORDS_FOR_AI,
	SPEAKING_ANALYSIS_SKIPPED_REASONS,
	SPEAKING_ANALYSIS_STATUSES,
	SPEAKING_STT_MAX_BYTES,
	SPEAKING_TRANSCRIPT_MAX,
	type SpeakingAnalysisErrorCode,
	type SpeakingAnalysisPatchInput,
	type SpeakingAnalysisSkippedFile,
	type SpeakingAnalysisSkippedReason,
	type SpeakingAnalysisStatus,
	type SpeakingGrammarIssue,
	type SpeakingIdeaSuggestion,
	type SpeakingTranscriptAnalysisView,
	speakingAnalysisSkippedFileSchema,
	speakingGrammarIssueSchema,
	speakingIdeaSuggestionSchema,
	speakingTranscriptAnalysisViewSchema,
} from "@teacher-os/api/contracts";
import { gradingScaleForClassType } from "@teacher-os/api/lib/ielts-band";
import {
	isVideoMediaType,
	normalizeMediaType,
	replaceMediaFileExtension,
} from "@teacher-os/api/lib/quiz-media";
import {
	locateSpeakingGrammarIssues,
	locateSpeakingIdeaSuggestions,
	mergeTeacherAndAiGrammarIssues,
	mergeTeacherAndAiIdeaSuggestions,
	overlapsSpeakingSpan,
} from "@teacher-os/api/lib/speaking-analysis";
import { parseSpeakingGuidance } from "@teacher-os/api/lib/speaking-word-bank";
import { countWords } from "@teacher-os/api/lib/word-count";
import { htmlToPlainText } from "@teacher-os/api/rich-text";
import {
	assignmentPrompt,
	assignmentTest,
	assignmentTestPart,
	classAssignment,
	classTable,
	quizAttempt,
	quizAttemptMedia,
	speakingTranscriptAnalysis,
} from "@teacher-os/db/schema/index";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "../../app";
import {
	type AttemptMediaRow,
	buildPromoteLegacyMediaStmt,
	buildSyncAttemptMediaMirrorStmt,
	computeSpeakingMediaFingerprint,
	loadAttemptMediaList,
} from "../attempt-media";
import type { MediaStore } from "../media-store";
import {
	SpeakingAnalysisError,
	type SpeakingAnalysisPromptContext,
	type SpeakingAnalysisPromptPartContext,
	type SpeakingTranscriptAnalyzer,
} from "./analyzer";
import { prepareSpeakingMediaForTranscription } from "./media";
import type { SpeakingAnalysisRateLimiter } from "./rate-limit";

const LEGACY_VIDEO_AUTO_RECOVERY_ERROR_CODES: readonly string[] = [
	SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
	SPEAKING_ANALYSIS_ERROR_CODES.UNSUPPORTED_MEDIA,
];

const FILE_MARKER_LINE_RE = /^\[File \d+\]\s*$/gm;

function uint8ArrayToReadableStream(
	bytes: Uint8Array,
): ReadableStream<Uint8Array> {
	return new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(bytes);
			controller.close();
		},
	});
}

function scheduleStoreDeleteBestEffort(
	deps: Pick<SpeakingAnalysisServiceDeps, "runInBackground">,
	store: MediaStore | undefined,
	key: string,
): void {
	if (!store) return;
	const cleanup = store.delete(key).catch(() => {
		console.warn("[speaking-analysis] failed to cleanup media object");
	});
	if (deps.runInBackground) {
		deps.runInBackground(cleanup);
	} else {
		void cleanup;
	}
}

export const SPEAKING_ANALYSIS_BACKGROUND_BUDGET_MS = 22_000;
export const SPEAKING_ANALYSIS_SOFT_STT_BUDGET_MS = 18_500;
export const SPEAKING_ANALYSIS_MAX_STT_PASSES = 6;
export const SPEAKING_ANALYSIS_PASS_STALE_MS = 45_000;
export const SPEAKING_ANALYSIS_POLL_TIMEOUT_MS = 5_000;
export const SPEAKING_ANALYSIS_MISSING_ID_STALE_MS = 90_000;
export const SPEAKING_ANALYSIS_MULTI_MISSING_ID_STALE_MS = 180_000;
export const SPEAKING_ANALYSIS_STALE_AFTER_MS = 15 * 60 * 1000;
export const SPEAKING_ANALYSIS_HARD_TIMEOUT_MS = 2 * 60 * 60 * 1000;
export const SPEAKING_ANALYSIS_RETRIGGER_COOLDOWN_MS = 30_000;
export const STT_CONCURRENCY = 2;
export const STT_MAX_INFLIGHT_BYTES = 26 * 1024 * 1024;

export interface SpeakingFileTranscriptState {
	mediaId: string;
	position: number;
	ordinal: number;
	mediaKey: string;
	name: string;
	size: number;
	status: "pending" | "transcribed" | "skipped" | "failed";
	transcript?: string;
	skipReason?: SpeakingAnalysisSkippedReason;
	errorCode?: SpeakingAnalysisErrorCode;
}

export interface SpeakingFileAnalysisProgress {
	version: 1;
	passState: "running" | "yielded" | "done";
	passCount: number;
	files: SpeakingFileTranscriptState[];
}

export interface SpeakingAnalysisServiceDeps {
	getDb(): Db;
	getMediaStore?(): MediaStore | undefined;
	getSpeakingTranscriptAnalyzer?(): SpeakingTranscriptAnalyzer | undefined;
	speakingAnalysisRateLimiter?: SpeakingAnalysisRateLimiter;
	speakingAnalysisRetryCooldownMs?: number;
	speakingAnalysisSoftSttBudgetMs?: number;
	speakingAnalysisBackgroundBudgetMs?: number;
	runInBackground?(promise: Promise<unknown>): void;
	now?: () => Date;
}

type AnalysisRow = typeof speakingTranscriptAnalysis.$inferSelect;

function getNow(deps: Pick<SpeakingAnalysisServiceDeps, "now">): Date {
	return deps.now ? deps.now() : new Date();
}

function isAnalysisStatus(value: string): value is SpeakingAnalysisStatus {
	return (SPEAKING_ANALYSIS_STATUSES as readonly string[]).includes(value);
}

function isSkippedReason(
	value: unknown,
): value is SpeakingAnalysisSkippedReason {
	return (
		typeof value === "string" &&
		(SPEAKING_ANALYSIS_SKIPPED_REASONS as readonly string[]).includes(value)
	);
}

export function countSpokenWords(transcript: string): number {
	const cleaned = transcript.replace(FILE_MARKER_LINE_RE, "").trim();
	return countWords(cleaned);
}

export function parseFileAnalysisProgress(
	raw: string | null | undefined,
): SpeakingFileAnalysisProgress | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as Partial<SpeakingFileAnalysisProgress>;
		if (
			parsed?.version !== 1 ||
			(parsed.passState !== "running" &&
				parsed.passState !== "yielded" &&
				parsed.passState !== "done") ||
			typeof parsed.passCount !== "number" ||
			!Number.isInteger(parsed.passCount) ||
			parsed.passCount < 1 ||
			!Array.isArray(parsed.files)
		) {
			return null;
		}
		const files: SpeakingFileTranscriptState[] = [];
		for (const item of parsed.files) {
			if (!item || typeof item !== "object") return null;
			if (
				typeof item.mediaId !== "string" ||
				typeof item.position !== "number" ||
				typeof item.ordinal !== "number" ||
				typeof item.mediaKey !== "string" ||
				typeof item.name !== "string" ||
				typeof item.size !== "number" ||
				(item.status !== "pending" &&
					item.status !== "transcribed" &&
					item.status !== "skipped" &&
					item.status !== "failed")
			) {
				return null;
			}
			files.push({
				mediaId: item.mediaId,
				position: item.position,
				ordinal: item.ordinal,
				mediaKey: item.mediaKey,
				name: item.name,
				size: item.size,
				status: item.status,
				...(typeof item.transcript === "string"
					? { transcript: item.transcript }
					: {}),
				...(isSkippedReason(item.skipReason)
					? { skipReason: item.skipReason }
					: {}),
				...(typeof item.errorCode === "string"
					? { errorCode: item.errorCode as SpeakingAnalysisErrorCode }
					: {}),
			});
		}
		return {
			version: 1,
			passState: parsed.passState,
			passCount: parsed.passCount,
			files,
		};
	} catch {
		return null;
	}
}

export function extractSkippedFilesFromProgress(
	progress: SpeakingFileAnalysisProgress | null,
): SpeakingAnalysisSkippedFile[] {
	if (!progress || progress.files.length < 2) return [];
	const out: SpeakingAnalysisSkippedFile[] = [];
	for (const file of progress.files) {
		if (file.status !== "skipped" && file.status !== "failed") continue;
		const parsed = speakingAnalysisSkippedFileSchema.safeParse({
			mediaId: file.mediaId,
			position: file.position,
			ordinal: file.ordinal,
			name: file.name,
			size: file.size,
			reason: file.skipReason ?? "failed",
		});
		if (parsed.success) out.push(parsed.data);
	}
	return out.sort((a, b) => a.ordinal - b.ordinal);
}

/**
 * Ghép transcript đa file theo thứ tự nộp (`position ASC`), dùng nhãn ẩn danh
 * Zero-PII `[File N]` khi có `>= 2` file, giữ nguyên chuỗi thô khi có `1` file,
 * đếm `wordCount` trên lời nói thực (loại trừ `[File N]`) và phân bổ ngân sách
 * ký tự `SPEAKING_TRANSCRIPT_MAX` công bằng giữa các file khi vượt trần.
 */
export function mergeSpeakingFileTranscripts(
	files: ReadonlyArray<SpeakingFileTranscriptState>,
	totalFileCount: number,
	maxChars = SPEAKING_TRANSCRIPT_MAX,
): { transcript: string; wordCount: number } {
	const transcribed = files
		.filter(
			(f) => f.status === "transcribed" && (f.transcript?.trim() ?? "") !== "",
		)
		.sort((a, b) =>
			a.position === b.position
				? a.ordinal - b.ordinal
				: a.position - b.position,
		);

	if (transcribed.length === 0) {
		return { transcript: "", wordCount: 0 };
	}

	if (totalFileCount <= 1) {
		const single = (transcribed[0]?.transcript ?? "").trim().slice(0, maxChars);
		return {
			transcript: single,
			wordCount: countWords(single),
		};
	}

	const headers = transcribed.map((f) => `[File ${f.ordinal}]\n`);
	const texts = transcribed.map((f) => (f.transcript ?? "").trim());
	const overhead =
		headers.reduce((sum, h) => sum + h.length, 0) +
		Math.max(0, transcribed.length - 1) * 2;
	const textBudget = Math.max(0, maxChars - overhead);
	const totalRawChars = texts.reduce((sum, t) => sum + t.length, 0);

	let slicedTexts: string[];
	if (totalRawChars <= textBudget) {
		slicedTexts = texts;
	} else {
		const allocations = new Array<number>(texts.length).fill(0);
		let remainingBudget = textBudget;
		const remaining = new Set<number>(texts.map((_, i) => i));

		while (remaining.size > 0) {
			const share = Math.floor(remainingBudget / remaining.size);
			const fitting: number[] = [];
			for (const idx of remaining) {
				if ((texts[idx]?.length ?? 0) <= share) {
					fitting.push(idx);
				}
			}
			if (fitting.length === 0) {
				let extra = remainingBudget - share * remaining.size;
				for (const idx of remaining) {
					allocations[idx] = share + (extra > 0 ? 1 : 0);
					if (extra > 0) extra -= 1;
				}
				remaining.clear();
			} else {
				for (const idx of fitting) {
					const len = texts[idx]?.length ?? 0;
					allocations[idx] = len;
					remainingBudget -= len;
					remaining.delete(idx);
				}
			}
		}

		slicedTexts = texts.map((t, i) =>
			t.slice(0, allocations[i] ?? 0).trimEnd(),
		);
	}

	const blocks: string[] = [];
	const spokenParts: string[] = [];
	for (let i = 0; i < transcribed.length; i += 1) {
		const part = slicedTexts[i] ?? "";
		if (!part) continue;
		blocks.push(`${headers[i]}${part}`);
		spokenParts.push(part);
	}

	const combined = blocks.join("\n\n").slice(0, maxChars);
	return {
		transcript: combined,
		wordCount: countWords(spokenParts.join(" ")),
	};
}

function errorCodeToSkipReason(
	code: SpeakingAnalysisErrorCode,
): SpeakingAnalysisSkippedReason {
	switch (code) {
		case SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE:
		case SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_TOO_LARGE:
			return "media_too_large";
		case SPEAKING_ANALYSIS_ERROR_CODES.UNSUPPORTED_MEDIA:
			return "unsupported_media";
		case SPEAKING_ANALYSIS_ERROR_CODES.NO_AUDIO_TRACK:
			return "no_audio_track";
		case SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED:
			return "audio_extract_failed";
		case SPEAKING_ANALYSIS_ERROR_CODES.NO_TRANSCRIPT:
			return "no_transcript";
		default:
			return "failed";
	}
}

function pickAggregateErrorCode(
	files: ReadonlyArray<SpeakingFileTranscriptState>,
): SpeakingAnalysisErrorCode {
	if (files.length === 1 && files[0]?.errorCode) {
		return files[0].errorCode;
	}
	const codes = new Set<SpeakingAnalysisErrorCode>();
	for (const f of files) {
		if (f.errorCode) codes.add(f.errorCode);
	}
	const retryablePriority: SpeakingAnalysisErrorCode[] = [
		SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT,
		SPEAKING_ANALYSIS_ERROR_CODES.RATE_LIMITED,
		SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING,
		SPEAKING_ANALYSIS_ERROR_CODES.NO_TRANSCRIPT,
		SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
	];
	for (const code of retryablePriority) {
		if (codes.has(code)) return code;
	}
	const terminalPriority: SpeakingAnalysisErrorCode[] = [
		SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
		SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_TOO_LARGE,
		SPEAKING_ANALYSIS_ERROR_CODES.NO_AUDIO_TRACK,
		SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED,
		SPEAKING_ANALYSIS_ERROR_CODES.UNSUPPORTED_MEDIA,
	];
	for (const code of terminalPriority) {
		if (codes.has(code)) return code;
	}
	return SPEAKING_ANALYSIS_ERROR_CODES.FAILED;
}

function progressMatchesMediaItems(
	progress: SpeakingFileAnalysisProgress,
	mediaItems: ReadonlyArray<AttemptMediaRow>,
): boolean {
	if (progress.files.length !== mediaItems.length) return false;
	for (let i = 0; i < mediaItems.length; i += 1) {
		const f = progress.files[i];
		const m = mediaItems[i];
		if (!f || !m) return false;
		if (
			f.mediaId !== m.id ||
			f.mediaKey !== m.mediaKey ||
			f.size !== m.mediaSize
		) {
			return false;
		}
	}
	return true;
}

function parseWordBankJson(raw: string | null | undefined): string[] {
	if (!raw || raw === "[]") return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		const out: string[] = [];
		for (const item of parsed) {
			if (typeof item !== "string") continue;
			const trimmed = item.trim();
			if (trimmed) out.push(trimmed);
		}
		return out;
	} catch {
		return [];
	}
}

export function parseStoredGrammarIssues(
	raw: string | null,
): SpeakingGrammarIssue[] {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		const out: SpeakingGrammarIssue[] = [];
		for (const item of parsed) {
			const checked = speakingGrammarIssueSchema.safeParse(item);
			if (checked.success) out.push(checked.data);
		}
		return out;
	} catch {
		return [];
	}
}

export function parseStoredIdeaSuggestions(
	raw: string | null,
): SpeakingIdeaSuggestion[] {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		const out: SpeakingIdeaSuggestion[] = [];
		for (const item of parsed) {
			const checked = speakingIdeaSuggestionSchema.safeParse(item);
			if (checked.success) out.push(checked.data);
		}
		return out;
	} catch {
		return [];
	}
}

export function toSpeakingAnalysisView(
	row: AnalysisRow,
): SpeakingTranscriptAnalysisView {
	const status: SpeakingAnalysisStatus = isAnalysisStatus(row.status)
		? row.status
		: "failed";
	const progress = parseFileAnalysisProgress(row.fileResultsJson);
	const skippedFiles = extractSkippedFilesFromProgress(progress);
	return speakingTranscriptAnalysisViewSchema.parse({
		status,
		transcript: row.transcript,
		wordCount: row.wordCount,
		grammarIssues: parseStoredGrammarIssues(row.grammarIssuesJson),
		ideaSuggestions: parseStoredIdeaSuggestions(row.ideaSuggestionsJson),
		errorCode: row.errorCode,
		transcribeModel: row.transcribeModel || null,
		analysisModel: row.analysisModel || null,
		startedAt: row.startedAt.toISOString(),
		completedAt: row.completedAt ? row.completedAt.toISOString() : null,
		updatedAt: row.updatedAt.toISOString(),
		...(skippedFiles.length > 0 ? { skippedFiles } : {}),
	});
}

function disabledSyntheticView(now: Date): SpeakingTranscriptAnalysisView {
	const nowIso = now.toISOString();
	return {
		status: "failed",
		transcript: "",
		wordCount: 0,
		grammarIssues: [],
		ideaSuggestions: [],
		errorCode: SPEAKING_ANALYSIS_ERROR_CODES.DISABLED,
		transcribeModel: null,
		analysisModel: null,
		startedAt: nowIso,
		completedAt: null,
		updatedAt: nowIso,
	};
}

function errorCodeOf(error: unknown): SpeakingAnalysisErrorCode {
	if (error instanceof SpeakingAnalysisError) return error.code;
	if (
		error instanceof Error &&
		(error.name === "TimeoutError" || error.name === "AbortError")
	) {
		return SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT;
	}
	return SPEAKING_ANALYSIS_ERROR_CODES.FAILED;
}

/**
 * Pure SELECT không gây mutation DB — dùng riêng cho `POST /suggest-comment`.
 */
export async function loadSpeakingAnalysis(
	db: Db,
	attemptId: string,
	orgId: string,
): Promise<SpeakingTranscriptAnalysisView | null> {
	const [row] = await db
		.select()
		.from(speakingTranscriptAnalysis)
		.where(
			and(
				eq(speakingTranscriptAnalysis.attemptId, attemptId),
				eq(speakingTranscriptAnalysis.orgId, orgId),
			),
		)
		.limit(1);
	return row ? toSpeakingAnalysisView(row) : null;
}

/**
 * Đọc ngữ cảnh đề bài Speaking (0 PII học viên/lớp) để gửi LLM phân tích lỗi & ý tưởng.
 */
async function loadSpeakingPromptContext(
	db: Db,
	attemptId: string,
	orgId: string,
	transcript: string,
): Promise<SpeakingAnalysisPromptContext> {
	const [attemptRow] = await db
		.select({
			mode: quizAttempt.mode,
			assignmentId: quizAttempt.assignmentId,
			testId: quizAttempt.testId,
		})
		.from(quizAttempt)
		.where(and(eq(quizAttempt.id, attemptId), eq(quizAttempt.orgId, orgId)))
		.limit(1);

	if (!attemptRow) {
		return {
			gradingScale: "ielts",
			title: "",
			part: "",
			promptParts: [],
			transcript,
		};
	}

	if (attemptRow.mode === "practice") {
		const rows = await db
			.select({
				testTitle: assignmentTest.title,
				part: assignmentPrompt.part,
				promptTitle: assignmentPrompt.title,
				intro: assignmentPrompt.intro,
				prompt: assignmentPrompt.prompt,
				cueTopic: assignmentPrompt.cueTopic,
				cuePoints: assignmentPrompt.cuePoints,
				note: assignmentPrompt.note,
				wordBank: assignmentPrompt.wordBank,
			})
			.from(assignmentTest)
			.leftJoin(
				assignmentTestPart,
				eq(assignmentTestPart.testId, assignmentTest.id),
			)
			.leftJoin(
				assignmentPrompt,
				and(
					eq(assignmentPrompt.id, assignmentTestPart.promptId),
					eq(assignmentPrompt.orgId, orgId),
				),
			)
			.where(
				and(
					eq(assignmentTest.id, attemptRow.testId ?? ""),
					eq(assignmentTest.orgId, orgId),
				),
			)
			.orderBy(asc(assignmentTestPart.position));

		const promptParts: SpeakingAnalysisPromptPartContext[] = rows
			.filter((r) => r.part !== null || r.prompt !== null)
			.map((r) => {
				const parsedBank = parseWordBankJson(r.wordBank);
				const guidance = parseSpeakingGuidance({
					intro: r.intro ?? "",
					note: r.note ?? "",
					wordBank: parsedBank,
					hideTeacherAnswerKey: false,
				});
				return {
					part: r.part ?? "",
					...(r.promptTitle?.trim() ? { title: r.promptTitle.trim() } : {}),
					prompt: htmlToPlainText(r.prompt ?? ""),
					cueTopic: r.cueTopic ?? "",
					cuePoints: htmlToPlainText(r.cuePoints ?? ""),
					wordBank: guidance.chunks,
				};
			});

		return {
			gradingScale: "ielts",
			title: rows[0]?.testTitle ?? "",
			part: promptParts[0]?.part ?? "",
			promptParts,
			transcript,
		};
	}

	const [header] = await db
		.select({
			title: classAssignment.title,
			classType: classTable.type,
			part: assignmentPrompt.part,
			promptTitle: assignmentPrompt.title,
			intro: assignmentPrompt.intro,
			prompt: assignmentPrompt.prompt,
			cueTopic: assignmentPrompt.cueTopic,
			cuePoints: assignmentPrompt.cuePoints,
			note: assignmentPrompt.note,
			wordBank: assignmentPrompt.wordBank,
		})
		.from(classAssignment)
		.innerJoin(
			assignmentPrompt,
			and(
				eq(assignmentPrompt.id, classAssignment.promptId),
				eq(assignmentPrompt.orgId, orgId),
			),
		)
		.innerJoin(
			classTable,
			and(
				eq(classTable.id, classAssignment.classId),
				eq(classTable.orgId, orgId),
			),
		)
		.where(
			and(
				eq(classAssignment.id, attemptRow.assignmentId ?? ""),
				eq(classAssignment.orgId, orgId),
			),
		)
		.limit(1);

	if (!header) {
		return {
			gradingScale: "ielts",
			title: "",
			part: "",
			promptParts: [],
			transcript,
		};
	}

	const parsedBank = parseWordBankJson(header.wordBank);
	const guidance = parseSpeakingGuidance({
		intro: header.intro ?? "",
		note: header.note ?? "",
		wordBank: parsedBank,
		hideTeacherAnswerKey: false,
	});

	return {
		gradingScale: gradingScaleForClassType(header.classType),
		title: header.title,
		part: header.part ?? "",
		promptParts: [
			{
				part: header.part ?? "",
				...(header.promptTitle?.trim()
					? { title: header.promptTitle.trim() }
					: {}),
				prompt: htmlToPlainText(header.prompt ?? ""),
				cueTopic: header.cueTopic ?? "",
				cuePoints: htmlToPlainText(header.cuePoints ?? ""),
				wordBank: guidance.chunks,
			},
		],
		transcript,
	};
}

export function scheduleSpeakingAnalysisTask(
	deps: SpeakingAnalysisServiceDeps,
	params: {
		attemptId: string;
		orgId: string;
		startedAt: Date;
		mode: "full" | "reanalyze";
	},
): void {
	const guarded = runClaimedSpeakingAnalysis(deps, params).catch(
		(error: unknown) => {
			console.warn("[speaking-analysis] background task crashed", {
				attemptId: params.attemptId,
				code: errorCodeOf(error),
			});
		},
	);
	if (deps.runInBackground) deps.runInBackground(guarded);
	else void guarded;
}

/**
 * Gọi ngay sau khi `POST /api/student/attempts/:attemptId/submit` thắng CAS flip
 * cho bài Speaking có media. Đăng ký đồng bộ 1 promise duy nhất vào
 * `deps.runInBackground` (Cloudflare Workers `waitUntil`) bọc cả `db.insert`
 * lẫn `runClaimedSpeakingAnalysis` kèm `.catch()` an toàn. Nếu thiếu
 * `OPENAI_API_KEY`, thoát im lặng không ghi DB rác.
 */
export function triggerSpeakingAnalysisOnSubmit(
	deps: SpeakingAnalysisServiceDeps,
	input: { attemptId: string; orgId: string; mediaKey: string },
): Promise<void> {
	if (!deps.getSpeakingTranscriptAnalyzer?.()) return Promise.resolve();

	const promise = (async () => {
		const db = deps.getDb();
		const now = getNow(deps);

		const inserted = await db
			.insert(speakingTranscriptAnalysis)
			.values({
				attemptId: input.attemptId,
				orgId: input.orgId,
				mediaKey: input.mediaKey,
				status: "processing",
				startedAt: now,
				updatedAt: now,
			})
			.onConflictDoNothing()
			.returning({ attemptId: speakingTranscriptAnalysis.attemptId });

		if (inserted.length > 0) {
			await runClaimedSpeakingAnalysis(deps, {
				attemptId: input.attemptId,
				orgId: input.orgId,
				startedAt: now,
				mode: "full",
			});
		}
	})().catch((error: unknown) => {
		console.warn("[speaking-analysis] background submit task failed", {
			attemptId: input.attemptId,
			code: errorCodeOf(error),
		});
	});

	if (deps.runInBackground) {
		deps.runInBackground(promise);
	}
	return promise;
}

/**
 * Pha nền chạy trong `waitUntil` (22s budget):
 * 1. Ở `mode === "full"`: STT tuần tự/bounded-concurrency theo thứ tự nộp
 *    (pre-skip audio `> 25 MB` 0 byte RAM, checkpoint `file_results_json`
 *    multi-pass, giữ nguyên 1-file format & ghép `[File N]` Zero-PII khi >= 2 file).
 *    Nếu `< 15 từ` chuyển ngay `ready`; ngược lại sang `transcribed`.
 * 2. Tạo job OpenAI Responses API `background: true, store: true` → lưu `ai_response_id`.
 * Mọi ghi dùng fencing CAS theo `(attempt_id, org_id, started_at)`.
 */
export async function runClaimedSpeakingAnalysis(
	deps: SpeakingAnalysisServiceDeps,
	params: {
		attemptId: string;
		orgId: string;
		startedAt: Date;
		mode: "full" | "reanalyze";
	},
): Promise<void> {
	const db = deps.getDb();
	const casWhere = and(
		eq(speakingTranscriptAnalysis.attemptId, params.attemptId),
		eq(speakingTranscriptAnalysis.orgId, params.orgId),
		eq(speakingTranscriptAnalysis.startedAt, params.startedAt),
		inArray(speakingTranscriptAnalysis.status, ["processing", "transcribed"]),
	);

	const [attemptRow] = await db
		.select({
			id: quizAttempt.id,
			mediaKey: quizAttempt.mediaKey,
			mediaName: quizAttempt.mediaName,
			mediaType: quizAttempt.mediaType,
			mediaSize: quizAttempt.mediaSize,
			mediaUploadedAt: quizAttempt.mediaUploadedAt,
			startedAt: quizAttempt.startedAt,
			gradedAt: quizAttempt.gradedAt,
		})
		.from(quizAttempt)
		.where(
			and(
				eq(quizAttempt.id, params.attemptId),
				eq(quizAttempt.orgId, params.orgId),
			),
		)
		.limit(1);

	const [analysisRow] = await db
		.select()
		.from(speakingTranscriptAnalysis)
		.where(casWhere)
		.limit(1);

	if (!attemptRow || !analysisRow) return;

	const analyzer = deps.getSpeakingTranscriptAnalyzer?.();
	if (!analyzer) {
		await db
			.update(speakingTranscriptAnalysis)
			.set({
				status: "failed",
				errorCode: SPEAKING_ANALYSIS_ERROR_CODES.DISABLED,
				aiResponseId: null,
				updatedAt: getNow(deps),
			})
			.where(casWhere);
		return;
	}

	const mediaItems = await loadAttemptMediaList(db, params.orgId, attemptRow);

	if (
		params.mode === "full" &&
		attemptRow.gradedAt !== null &&
		mediaItems.some((item) => isVideoMediaType(item.mediaType))
	) {
		await db
			.update(speakingTranscriptAnalysis)
			.set({
				status: "failed",
				errorCode: SPEAKING_ANALYSIS_ERROR_CODES.LOCKED,
				aiResponseId: null,
				updatedAt: getNow(deps),
			})
			.where(casWhere);
		return;
	}

	const backgroundBudgetMs =
		deps.speakingAnalysisBackgroundBudgetMs ??
		SPEAKING_ANALYSIS_BACKGROUND_BUDGET_MS;
	const softBudgetMs =
		deps.speakingAnalysisSoftSttBudgetMs ??
		SPEAKING_ANALYSIS_SOFT_STT_BUDGET_MS;
	const budget = AbortSignal.timeout(backgroundBudgetMs);

	try {
		let transcript = analysisRow.transcript;
		let wordCount = analysisRow.wordCount;

		if (params.mode === "full") {
			if (mediaItems.length === 0) {
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING,
					"speaking media missing",
				);
			}

			const store = deps.getMediaStore?.();
			const existingProgress = parseFileAnalysisProgress(
				analysisRow.fileResultsJson,
			);
			const canResume =
				existingProgress !== null &&
				(existingProgress.passState === "yielded" ||
					(existingProgress.passState === "running" &&
						existingProgress.passCount >= 2)) &&
				progressMatchesMediaItems(existingProgress, mediaItems);

			const progress: SpeakingFileAnalysisProgress = canResume
				? {
						version: 1,
						passState: "running",
						passCount: existingProgress.passCount,
						files: existingProgress.files.map((f) => ({ ...f })),
					}
				: {
						version: 1,
						passState: "running",
						passCount: 1,
						files: mediaItems.map((m, idx) => ({
							mediaId: m.id,
							position: m.position,
							ordinal: idx + 1,
							mediaKey: m.mediaKey,
							name: m.mediaName,
							size: m.mediaSize,
							status: "pending",
						})),
					};

			// Pre-classify audio/* > 25 MB (0 byte RAM, không gọi store.get).
			for (let i = 0; i < mediaItems.length; i += 1) {
				const item = mediaItems[i];
				const state = progress.files[i];
				if (!item || !state || state.status !== "pending") continue;
				const declaredMime = item.mediaType.trim()
					? normalizeMediaType(item.mediaType)
					: "";
				if (
					declaredMime !== "" &&
					!isVideoMediaType(declaredMime) &&
					item.mediaSize > SPEAKING_STT_MAX_BYTES
				) {
					state.status = "skipped";
					state.skipReason = "media_too_large";
					state.errorCode = SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE;
				}
			}

			const passStartMs = getNow(deps).getTime();
			let stopAcceptingNew = false;
			let sawRateLimited = false;
			let abortedEarly = false;
			let currentAnalysisMediaKey = analysisRow.mediaKey;
			let checkpointChain: Promise<void> = Promise.resolve();

			const queueCheckpoint = (extra?: {
				passState?: SpeakingFileAnalysisProgress["passState"];
				recomputeMediaKey?: boolean;
			}) => {
				if (mediaItems.length < 2 && !extra?.recomputeMediaKey) {
					return checkpointChain;
				}
				if (extra?.passState) progress.passState = extra.passState;
				const recomputeMediaKey = Boolean(extra?.recomputeMediaKey);
				checkpointChain = checkpointChain
					.then(async () => {
						if (recomputeMediaKey) {
							currentAnalysisMediaKey =
								await computeSpeakingMediaFingerprint(mediaItems);
						}
						const serialized =
							mediaItems.length >= 2 ? JSON.stringify(progress) : null;
						await db
							.update(speakingTranscriptAnalysis)
							.set({
								mediaKey: currentAnalysisMediaKey,
								...(serialized !== null ? { fileResultsJson: serialized } : {}),
								updatedAt: getNow(deps),
							})
							.where(casWhere);
					})
					.catch((checkpointErr: unknown) => {
						console.warn(
							"[speaking-analysis] intermediate checkpoint update failed; continuing pass",
							checkpointErr,
						);
					});
				return checkpointChain;
			};

			const pendingIndices = progress.files
				.map((f, idx) => (f.status === "pending" ? idx : -1))
				.filter((idx) => idx >= 0);

			let cursor = 0;
			let inFlightCount = 0;
			let inFlightBytes = 0;

			const processOneIndex = async (
				idx: number,
				reservedBytes: number,
			): Promise<void> => {
				const item = mediaItems[idx];
				const state = progress.files[idx];
				if (!item || !state) return;

				try {
					const prepared = await prepareSpeakingMediaForTranscription(
						store,
						{
							mediaKey: item.mediaKey,
							mediaType: item.mediaType || null,
							mediaSize: item.mediaSize > 0 ? item.mediaSize : null,
						},
						{ signal: budget },
					);

					if (prepared.extractedReplacement) {
						if (attemptRow.gradedAt !== null) {
							abortedEarly = true;
							stopAcceptingNew = true;
							await db
								.update(speakingTranscriptAnalysis)
								.set({
									status: "failed",
									errorCode: SPEAKING_ANALYSIS_ERROR_CODES.LOCKED,
									aiResponseId: null,
									updatedAt: getNow(deps),
								})
								.where(casWhere);
							return;
						}
						if (!store) {
							throw new SpeakingAnalysisError(
								SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING,
								"speaking media store missing for video replacement",
							);
						}

						const oldKey = item.mediaKey;
						const newKey = `quiz-media/${params.orgId}/${params.attemptId}/${crypto.randomUUID()}`;
						const nextName = replaceMediaFileExtension(
							item.mediaName,
							prepared.extractedReplacement.mime,
						);
						const replacementBytes = new Uint8Array(
							prepared.extractedReplacement.bytes,
						);

						try {
							await store.put(
								newKey,
								uint8ArrayToReadableStream(replacementBytes),
								{
									contentType: prepared.extractedReplacement.mime,
									size: replacementBytes.byteLength,
								},
							);
						} catch (putError) {
							scheduleStoreDeleteBestEffort(deps, store, newKey);
							throw putError;
						}

						let updatedMediaRows: Array<{ id: string }> = [];
						try {
							const [, updated] = await db.batch([
								buildPromoteLegacyMediaStmt(
									db,
									params.orgId,
									params.attemptId,
									and(
										eq(quizAttempt.mediaKey, oldKey),
										isNull(quizAttempt.gradedAt),
									),
								),
								db
									.update(quizAttemptMedia)
									.set({
										mediaKey: newKey,
										mediaName: nextName,
										mediaType: prepared.extractedReplacement.mime,
										mediaSize: replacementBytes.byteLength,
									})
									.where(
										and(
											eq(quizAttemptMedia.id, item.id),
											eq(quizAttemptMedia.attemptId, params.attemptId),
											eq(quizAttemptMedia.orgId, params.orgId),
											eq(quizAttemptMedia.mediaKey, oldKey),
											sql`EXISTS (SELECT 1 FROM ${quizAttempt} qa WHERE qa.id = ${params.attemptId} AND qa.org_id = ${params.orgId} AND qa.graded_at IS NULL)`,
										),
									)
									.returning({ id: quizAttemptMedia.id }),
								buildSyncAttemptMediaMirrorStmt(
									db,
									params.orgId,
									params.attemptId,
									and(
										isNull(quizAttempt.gradedAt),
										sql`EXISTS (SELECT 1 FROM ${quizAttemptMedia} m WHERE m.attempt_id = ${params.attemptId} AND m.org_id = ${params.orgId})`,
									),
								),
							]);
							updatedMediaRows = updated;
						} catch (dbErr) {
							scheduleStoreDeleteBestEffort(deps, store, newKey);
							throw dbErr;
						}

						if (updatedMediaRows.length === 0) {
							scheduleStoreDeleteBestEffort(deps, store, newKey);
							const [rereadAttempt] = await db
								.select({ gradedAt: quizAttempt.gradedAt })
								.from(quizAttempt)
								.where(
									and(
										eq(quizAttempt.id, params.attemptId),
										eq(quizAttempt.orgId, params.orgId),
									),
								)
								.limit(1);
							if (rereadAttempt && rereadAttempt.gradedAt !== null) {
								await db
									.update(speakingTranscriptAnalysis)
									.set({
										status: "failed",
										errorCode: SPEAKING_ANALYSIS_ERROR_CODES.LOCKED,
										aiResponseId: null,
										updatedAt: getNow(deps),
									})
									.where(casWhere);
							}
							abortedEarly = true;
							stopAcceptingNew = true;
							return;
						}

						item.mediaKey = newKey;
						item.mediaName = nextName;
						item.mediaType = prepared.extractedReplacement.mime;
						item.mediaSize = replacementBytes.byteLength;
						state.mediaKey = newKey;
						state.name = nextName;
						state.size = replacementBytes.byteLength;

						await queueCheckpoint({ recomputeMediaKey: true });
						scheduleStoreDeleteBestEffort(deps, store, oldKey);
					}

					const rawText = await analyzer.transcribe(prepared.audio, budget);
					const trimmed = rawText.trim().slice(0, SPEAKING_TRANSCRIPT_MAX);
					if (trimmed.length === 0) {
						throw new SpeakingAnalysisError(
							SPEAKING_ANALYSIS_ERROR_CODES.NO_TRANSCRIPT,
							"speaking transcription returned empty text",
						);
					}
					state.status = "transcribed";
					state.transcript = trimmed;
					delete state.skipReason;
					delete state.errorCode;
					await queueCheckpoint();
				} catch (fileErr) {
					const code = errorCodeOf(fileErr);
					if (code === SPEAKING_ANALYSIS_ERROR_CODES.RATE_LIMITED) {
						sawRateLimited = true;
						stopAcceptingNew = true;
						state.errorCode = code;
					} else if (code === SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT) {
						stopAcceptingNew = true;
						state.errorCode = code;
					} else {
						state.status = "skipped";
						state.skipReason = errorCodeToSkipReason(code);
						state.errorCode = code;
						await queueCheckpoint();
					}
				} finally {
					inFlightCount -= 1;
					inFlightBytes = Math.max(0, inFlightBytes - reservedBytes);
				}
			};

			// Bounded-memory worker pool (STT_CONCURRENCY = 2, STT_MAX_INFLIGHT_BYTES = 26 MB)
			await new Promise<void>((resolveAll) => {
				const running = new Set<Promise<void>>();

				const pump = () => {
					while (!stopAcceptingNew && cursor < pendingIndices.length) {
						const elapsedMs = getNow(deps).getTime() - passStartMs;
						if (elapsedMs >= softBudgetMs || budget.aborted) {
							stopAcceptingNew = true;
							break;
						}
						const nextIdx = pendingIndices[cursor];
						if (nextIdx === undefined) break;
						const item = mediaItems[nextIdx];
						const reserveBytes = Math.min(
							SPEAKING_STT_MAX_BYTES,
							Math.max(1, item?.mediaSize ?? 1),
						);
						const canStart =
							inFlightCount === 0 ||
							(inFlightCount < STT_CONCURRENCY &&
								inFlightBytes + reserveBytes <= STT_MAX_INFLIGHT_BYTES);
						if (!canStart) break;

						cursor += 1;
						inFlightCount += 1;
						inFlightBytes += reserveBytes;

						const task = processOneIndex(nextIdx, reserveBytes)
							.catch((unexpectedErr: unknown) => {
								console.warn(
									"[speaking-analysis] unexpected per-file worker error",
									unexpectedErr,
								);
							})
							.finally(() => {
								running.delete(task);
								pump();
							});
						running.add(task);
					}

					if (running.size === 0) {
						resolveAll();
					}
				};

				pump();
			});

			await checkpointChain;
			if (abortedEarly) return;

			const stillPending = progress.files.filter((f) => f.status === "pending");
			if (stillPending.length > 0) {
				if (sawRateLimited) {
					throw new SpeakingAnalysisError(
						SPEAKING_ANALYSIS_ERROR_CODES.RATE_LIMITED,
						"speaking transcription rate limited",
					);
				}
				if (
					mediaItems.length >= 2 &&
					progress.passCount < SPEAKING_ANALYSIS_MAX_STT_PASSES
				) {
					progress.passState = "yielded";
					await db
						.update(speakingTranscriptAnalysis)
						.set({
							mediaKey: currentAnalysisMediaKey,
							fileResultsJson: JSON.stringify(progress),
							updatedAt: getNow(deps),
						})
						.where(casWhere);
					return;
				}

				const anyTranscribed = progress.files.some(
					(f) => f.status === "transcribed",
				);
				if (!anyTranscribed) {
					throw new SpeakingAnalysisError(
						SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT,
						"speaking transcription timed out",
					);
				}
				for (const pendingFile of stillPending) {
					pendingFile.status = "skipped";
					pendingFile.skipReason = "failed";
					pendingFile.errorCode = SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT;
				}
			}

			progress.passState = "done";
			const merged = mergeSpeakingFileTranscripts(
				progress.files,
				progress.files.length,
				SPEAKING_TRANSCRIPT_MAX,
			);
			const nextFileResultsJson =
				mediaItems.length >= 2 ? JSON.stringify(progress) : null;

			if (merged.transcript.length === 0) {
				const aggregateCode = pickAggregateErrorCode(progress.files);
				await db
					.update(speakingTranscriptAnalysis)
					.set({
						mediaKey: currentAnalysisMediaKey,
						status: "failed",
						errorCode: aggregateCode,
						aiResponseId: null,
						fileResultsJson: nextFileResultsJson,
						updatedAt: getNow(deps),
					})
					.where(casWhere);
				return;
			}

			transcript = merged.transcript;
			wordCount = merged.wordCount;

			if (wordCount < SPEAKING_ANALYSIS_MIN_WORDS_FOR_AI) {
				const doneAt = getNow(deps);
				await db
					.update(speakingTranscriptAnalysis)
					.set({
						mediaKey: currentAnalysisMediaKey,
						status: "ready",
						transcript,
						wordCount,
						grammarIssuesJson: "[]",
						ideaSuggestionsJson: "[]",
						aiResponseId: null,
						errorCode: null,
						transcribeModel: analyzer.transcribeModel,
						analysisModel: "",
						fileResultsJson: nextFileResultsJson,
						completedAt: doneAt,
						updatedAt: doneAt,
					})
					.where(casWhere);
				return;
			}

			const savedTranscript = await db
				.update(speakingTranscriptAnalysis)
				.set({
					mediaKey: currentAnalysisMediaKey,
					status: "transcribed",
					transcript,
					wordCount,
					grammarIssuesJson: null,
					ideaSuggestionsJson: null,
					aiResponseId: null,
					errorCode: null,
					transcribeModel: analyzer.transcribeModel,
					fileResultsJson: nextFileResultsJson,
					updatedAt: getNow(deps),
				})
				.where(casWhere)
				.returning({ attemptId: speakingTranscriptAnalysis.attemptId });

			if (savedTranscript.length === 0) return;
		} else {
			if (transcript.trim().length === 0) {
				throw new SpeakingAnalysisError(
					SPEAKING_ANALYSIS_ERROR_CODES.NO_TRANSCRIPT,
					"cannot reanalyze without transcript",
				);
			}
			wordCount = countSpokenWords(transcript);
			if (wordCount < SPEAKING_ANALYSIS_MIN_WORDS_FOR_AI) {
				const teacherGrammar = locateSpeakingGrammarIssues(
					transcript,
					parseStoredGrammarIssues(analysisRow.grammarIssuesJson).filter(
						(i) => i.source === "teacher",
					),
				);
				const teacherIdeas = locateSpeakingIdeaSuggestions(
					transcript,
					parseStoredIdeaSuggestions(analysisRow.ideaSuggestionsJson).filter(
						(i) => i.source === "teacher",
					),
				);
				const doneAt = getNow(deps);
				await db
					.update(speakingTranscriptAnalysis)
					.set({
						status: "ready",
						wordCount,
						grammarIssuesJson: JSON.stringify(teacherGrammar),
						ideaSuggestionsJson: JSON.stringify(teacherIdeas),
						aiResponseId: null,
						errorCode: null,
						analysisModel: "",
						completedAt: doneAt,
						updatedAt: doneAt,
					})
					.where(casWhere);
				return;
			}
		}

		const promptContext = await loadSpeakingPromptContext(
			db,
			params.attemptId,
			params.orgId,
			transcript,
		);
		const aiResponseId = await analyzer.startAnalysis(promptContext, budget);

		await db
			.update(speakingTranscriptAnalysis)
			.set({
				aiResponseId,
				analysisModel: analyzer.analysisModel,
				updatedAt: getNow(deps),
			})
			.where(casWhere);
	} catch (error) {
		const code = errorCodeOf(error);
		console.warn("[speaking-analysis] pipeline failed", {
			attemptId: params.attemptId,
			code,
		});
		await db
			.update(speakingTranscriptAnalysis)
			.set({
				status: "failed",
				errorCode: code,
				aiResponseId: null,
				updatedAt: getNow(deps),
			})
			.where(casWhere);
	}
}

async function selectAnalysisRow(
	db: Db,
	attemptId: string,
	orgId: string,
): Promise<AnalysisRow | undefined> {
	const [row] = await db
		.select()
		.from(speakingTranscriptAnalysis)
		.where(
			and(
				eq(speakingTranscriptAnalysis.attemptId, attemptId),
				eq(speakingTranscriptAnalysis.orgId, orgId),
			),
		)
		.limit(1);
	return row;
}

/**
 * Hoàn tất lười khi giáo viên mở bài đang ở trạng thái `processing`/`transcribed`.
 * Tự đánh thức pass tiếp theo khi checkpoint đang ở `passState = "yielded"`,
 * bảo toàn `transcript` đã lưu nếu job OpenAI lỗi hoặc timeout, và bảo toàn
 * các ghi chú `source === "teacher"` khi hợp nhất kết quả mới (`reanalyze`).
 */
export async function finalizeSpeakingAnalysis(
	deps: SpeakingAnalysisServiceDeps,
	attemptId: string,
	orgId: string,
	row: AnalysisRow,
): Promise<AnalysisRow> {
	if (row.status !== "processing" && row.status !== "transcribed") {
		return row;
	}

	const db = deps.getDb();
	const now = getNow(deps);
	const ageMs = now.getTime() - row.startedAt.getTime();
	const casWhere = and(
		eq(speakingTranscriptAnalysis.attemptId, attemptId),
		eq(speakingTranscriptAnalysis.orgId, orgId),
		eq(speakingTranscriptAnalysis.startedAt, row.startedAt),
		inArray(speakingTranscriptAnalysis.status, ["processing", "transcribed"]),
	);

	if (!row.aiResponseId) {
		const progress = parseFileAnalysisProgress(row.fileResultsJson);
		const isMultiFile = (progress?.files.length ?? 0) >= 2;
		const missingIdLimitMs = isMultiFile
			? SPEAKING_ANALYSIS_MULTI_MISSING_ID_STALE_MS
			: SPEAKING_ANALYSIS_MISSING_ID_STALE_MS;

		if (
			row.status === "processing" &&
			row.fileResultsJson !== null &&
			progress?.passState === "yielded" &&
			progress.passCount < SPEAKING_ANALYSIS_MAX_STT_PASSES &&
			ageMs <= missingIdLimitMs &&
			deps.getSpeakingTranscriptAnalyzer?.()
		) {
			const nextProgress: SpeakingFileAnalysisProgress = {
				...progress,
				passState: "running",
				passCount: progress.passCount + 1,
			};
			const [resumed] = await db
				.update(speakingTranscriptAnalysis)
				.set({
					fileResultsJson: JSON.stringify(nextProgress),
					updatedAt: now,
				})
				.where(
					and(
						casWhere,
						eq(speakingTranscriptAnalysis.status, "processing"),
						isNull(speakingTranscriptAnalysis.aiResponseId),
						eq(speakingTranscriptAnalysis.updatedAt, row.updatedAt),
						eq(speakingTranscriptAnalysis.fileResultsJson, row.fileResultsJson),
					),
				)
				.returning();
			if (resumed) {
				scheduleSpeakingAnalysisTask(deps, {
					attemptId,
					orgId,
					startedAt: row.startedAt,
					mode: "full",
				});
				return resumed;
			}
			return (await selectAnalysisRow(db, attemptId, orgId)) ?? row;
		}

		const passStaleTimedOut =
			isMultiFile &&
			progress?.passState === "running" &&
			now.getTime() - row.updatedAt.getTime() > SPEAKING_ANALYSIS_PASS_STALE_MS;
		if (ageMs <= missingIdLimitMs && !passStaleTimedOut) {
			return row;
		}
		const [timedOut] = await db
			.update(speakingTranscriptAnalysis)
			.set({
				status: "failed",
				errorCode: SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT,
				updatedAt: now,
			})
			.where(and(casWhere, isNull(speakingTranscriptAnalysis.aiResponseId)))
			.returning();
		return timedOut ?? (await selectAnalysisRow(db, attemptId, orgId)) ?? row;
	}

	if (ageMs > SPEAKING_ANALYSIS_HARD_TIMEOUT_MS) {
		const [timedOut] = await db
			.update(speakingTranscriptAnalysis)
			.set({
				status: "failed",
				errorCode: SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT,
				aiResponseId: null,
				updatedAt: now,
			})
			.where(casWhere)
			.returning();
		return timedOut ?? (await selectAnalysisRow(db, attemptId, orgId)) ?? row;
	}

	const analyzer = deps.getSpeakingTranscriptAnalyzer?.();
	if (!analyzer) {
		if (ageMs > SPEAKING_ANALYSIS_STALE_AFTER_MS) {
			const [failedRow] = await db
				.update(speakingTranscriptAnalysis)
				.set({
					status: "failed",
					errorCode: SPEAKING_ANALYSIS_ERROR_CODES.DISABLED,
					aiResponseId: null,
					updatedAt: now,
				})
				.where(casWhere)
				.returning();
			return (
				failedRow ?? (await selectAnalysisRow(db, attemptId, orgId)) ?? row
			);
		}
		return row;
	}

	const pollResult = await analyzer.poll(
		row.aiResponseId,
		row.transcript,
		AbortSignal.timeout(SPEAKING_ANALYSIS_POLL_TIMEOUT_MS),
	);

	if (pollResult.state === "pending") {
		if (
			(!pollResult.transient && ageMs > SPEAKING_ANALYSIS_STALE_AFTER_MS) ||
			ageMs > SPEAKING_ANALYSIS_HARD_TIMEOUT_MS
		) {
			const [timedOut] = await db
				.update(speakingTranscriptAnalysis)
				.set({
					status: "failed",
					errorCode: SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT,
					aiResponseId: null,
					updatedAt: now,
				})
				.where(casWhere)
				.returning();
			return timedOut ?? (await selectAnalysisRow(db, attemptId, orgId)) ?? row;
		}
		return row;
	}

	if (pollResult.state === "error") {
		const [failedRow] = await db
			.update(speakingTranscriptAnalysis)
			.set({
				status: "failed",
				errorCode: pollResult.code,
				aiResponseId: null,
				updatedAt: now,
			})
			.where(casWhere)
			.returning();
		return failedRow ?? (await selectAnalysisRow(db, attemptId, orgId)) ?? row;
	}

	const existingTeacherGrammar = parseStoredGrammarIssues(
		row.grammarIssuesJson,
	).filter((item) => item.source === "teacher");
	const existingTeacherIdeas = parseStoredIdeaSuggestions(
		row.ideaSuggestionsJson,
	).filter((item) => item.source === "teacher");

	const finalGrammar =
		existingTeacherGrammar.length > 0
			? mergeTeacherAndAiGrammarIssues(
					row.transcript,
					existingTeacherGrammar,
					pollResult.result.grammarIssues,
				)
			: pollResult.result.grammarIssues;

	const finalIdeas =
		existingTeacherIdeas.length > 0
			? mergeTeacherAndAiIdeaSuggestions(
					row.transcript,
					existingTeacherIdeas,
					pollResult.result.ideaSuggestions,
				)
			: pollResult.result.ideaSuggestions;

	const [readyRow] = await db
		.update(speakingTranscriptAnalysis)
		.set({
			status: "ready",
			grammarIssuesJson: JSON.stringify(finalGrammar),
			ideaSuggestionsJson: JSON.stringify(finalIdeas),
			aiResponseId: null,
			errorCode: null,
			analysisModel: analyzer.analysisModel,
			completedAt: now,
			updatedAt: now,
		})
		.where(casWhere)
		.returning();

	return readyRow ?? (await selectAnalysisRow(db, attemptId, orgId)) ?? row;
}

/**
 * Dùng trong `GET /api/grading/:attemptId` cho bài Speaking:
 * - Thiếu media → `null`.
 * - Đã có row → nếu đang `processing`/`transcribed` thì finalize (kể cả khi đã chốt điểm).
 * - Chưa có row & đã chốt điểm (`gradedAt !== null`) → KHÔNG auto-trigger, trả `null`.
 * - Chưa có row & chưa chốt điểm & thiếu `OPENAI_API_KEY` → trả object `DISABLED` tổng hợp (không ghi DB rác).
 * - Chưa có row & chưa chốt điểm & có analyzer → lazy trigger 1 lần bằng `ON CONFLICT DO NOTHING`.
 */
export async function resolveSpeakingAnalysisForGrading(
	deps: SpeakingAnalysisServiceDeps,
	attempt: {
		id: string;
		mediaKey: string | null;
		mediaType?: string | null;
		gradedAt: Date | null;
		mediaItems?: readonly AttemptMediaRow[];
	},
	orgId: string,
	options?: { autoTrigger?: boolean },
): Promise<SpeakingTranscriptAnalysisView | null> {
	const expectedMediaKey =
		attempt.mediaItems !== undefined
			? attempt.mediaItems.length > 0
				? await computeSpeakingMediaFingerprint(attempt.mediaItems)
				: null
			: attempt.mediaKey;
	if (expectedMediaKey === null) return null;

	const hasLegacyVideo =
		attempt.mediaItems !== undefined
			? attempt.mediaItems.some((item) => isVideoMediaType(item.mediaType))
			: attempt.mediaType !== undefined &&
				attempt.mediaType !== null &&
				isVideoMediaType(attempt.mediaType);

	const db = deps.getDb();
	const existing = await selectAnalysisRow(db, attempt.id, orgId);
	if (existing) {
		if (existing.status === "processing" || existing.status === "transcribed") {
			const finalized = await finalizeSpeakingAnalysis(
				deps,
				attempt.id,
				orgId,
				existing,
			);
			return toSpeakingAnalysisView(finalized);
		}

		if (
			existing.status === "failed" &&
			existing.errorCode !== null &&
			existing.fileResultsJson === null &&
			LEGACY_VIDEO_AUTO_RECOVERY_ERROR_CODES.includes(existing.errorCode) &&
			hasLegacyVideo &&
			attempt.gradedAt === null &&
			options?.autoTrigger !== false &&
			deps.getSpeakingTranscriptAnalyzer?.() !== undefined
		) {
			const now = getNow(deps);
			const [recovered] = await db
				.update(speakingTranscriptAnalysis)
				.set({
					mediaKey: expectedMediaKey,
					status: "processing",
					transcript: "",
					wordCount: 0,
					grammarIssuesJson: null,
					ideaSuggestionsJson: null,
					fileResultsJson: null,
					aiResponseId: null,
					errorCode: null,
					startedAt: now,
					completedAt: null,
					updatedAt: now,
				})
				.where(
					and(
						eq(speakingTranscriptAnalysis.attemptId, attempt.id),
						eq(speakingTranscriptAnalysis.orgId, orgId),
						eq(speakingTranscriptAnalysis.status, "failed"),
						isNull(speakingTranscriptAnalysis.fileResultsJson),
						inArray(
							speakingTranscriptAnalysis.errorCode,
							LEGACY_VIDEO_AUTO_RECOVERY_ERROR_CODES,
						),
					),
				)
				.returning();

			if (recovered) {
				scheduleSpeakingAnalysisTask(deps, {
					attemptId: attempt.id,
					orgId,
					startedAt: now,
					mode: "full",
				});
				return toSpeakingAnalysisView(recovered);
			}

			const raced = await selectAnalysisRow(db, attempt.id, orgId);
			if (!raced) return null;
			return toSpeakingAnalysisView(
				await finalizeSpeakingAnalysis(deps, attempt.id, orgId, raced),
			);
		}

		return toSpeakingAnalysisView(existing);
	}

	if (attempt.gradedAt !== null) {
		return null;
	}

	const analyzer = deps.getSpeakingTranscriptAnalyzer?.();
	if (!analyzer) {
		return disabledSyntheticView(getNow(deps));
	}

	if (options?.autoTrigger === false) {
		return null;
	}

	const now = getNow(deps);
	const [inserted] = await db
		.insert(speakingTranscriptAnalysis)
		.values({
			attemptId: attempt.id,
			orgId,
			mediaKey: expectedMediaKey,
			status: "processing",
			startedAt: now,
			updatedAt: now,
		})
		.onConflictDoNothing()
		.returning();

	if (inserted) {
		scheduleSpeakingAnalysisTask(deps, {
			attemptId: attempt.id,
			orgId,
			startedAt: now,
			mode: "full",
		});
		return toSpeakingAnalysisView(inserted);
	}

	const raced = await selectAnalysisRow(db, attempt.id, orgId);
	if (!raced) return null;
	const finalized = await finalizeSpeakingAnalysis(
		deps,
		attempt.id,
		orgId,
		raced,
	);
	return toSpeakingAnalysisView(finalized);
}

export type RetriggerSpeakingAnalysisResult =
	| { ok: true; view: SpeakingTranscriptAnalysisView }
	| {
			ok: false;
			status: 409 | 429 | 503;
			code: string;
			error: string;
			retryAfterSeconds?: number;
	  };

export async function retriggerSpeakingAnalysis(
	deps: SpeakingAnalysisServiceDeps,
	attempt: {
		id: string;
		mediaKey: string | null;
		gradedAt: Date | null;
		gradeScores: Record<string, number> | null;
		mediaItems?: readonly AttemptMediaRow[];
	},
	orgId: string,
	userId: string,
	requestedMode: "reanalyze" | "full",
): Promise<RetriggerSpeakingAnalysisResult> {
	if (attempt.gradedAt !== null && attempt.gradeScores !== null) {
		return {
			ok: false,
			status: 409,
			code: SPEAKING_ANALYSIS_ERROR_CODES.LOCKED,
			error: "speaking analysis locked after publish",
		};
	}
	const expectedMediaKey =
		attempt.mediaItems !== undefined
			? attempt.mediaItems.length > 0
				? await computeSpeakingMediaFingerprint(attempt.mediaItems)
				: null
			: attempt.mediaKey;
	if (!expectedMediaKey) {
		return {
			ok: false,
			status: 409,
			code: "SPEAKING_ANALYSIS_NO_MEDIA",
			error: "speaking submission has no media",
		};
	}
	if (!deps.getSpeakingTranscriptAnalyzer?.()) {
		return {
			ok: false,
			status: 503,
			code: SPEAKING_ANALYSIS_ERROR_CODES.DISABLED,
			error: "speaking analysis disabled",
		};
	}

	const db = deps.getDb();
	let existing = await selectAnalysisRow(db, attempt.id, orgId);
	if (
		existing &&
		(existing.status === "processing" || existing.status === "transcribed")
	) {
		existing = await finalizeSpeakingAnalysis(
			deps,
			attempt.id,
			orgId,
			existing,
		);
		if (existing.status === "processing" || existing.status === "transcribed") {
			return {
				ok: false,
				status: 409,
				code: "SPEAKING_ANALYSIS_IN_PROGRESS",
				error: "speaking analysis in progress",
			};
		}
	}

	const now = getNow(deps);
	const cooldownMs =
		deps.speakingAnalysisRetryCooldownMs ??
		SPEAKING_ANALYSIS_RETRIGGER_COOLDOWN_MS;
	if (existing && cooldownMs > 0) {
		const elapsed = now.getTime() - existing.startedAt.getTime();
		if (elapsed < cooldownMs) {
			const retryAfterSeconds = Math.max(
				1,
				Math.ceil((cooldownMs - elapsed) / 1000),
			);
			return {
				ok: false,
				status: 429,
				code: SPEAKING_ANALYSIS_ERROR_CODES.RATE_LIMITED,
				error: "rate limited",
				retryAfterSeconds,
			};
		}
	}

	if (deps.speakingAnalysisRateLimiter) {
		const limit = deps.speakingAnalysisRateLimiter.consume({
			userId,
			attemptId: attempt.id,
		});
		if (!limit.allowed) {
			return {
				ok: false,
				status: 429,
				code: SPEAKING_ANALYSIS_ERROR_CODES.RATE_LIMITED,
				error: "rate limited",
				retryAfterSeconds: limit.retryAfterSeconds,
			};
		}
	}

	const canReanalyze =
		existing !== undefined &&
		existing.transcript.trim().length > 0 &&
		existing.mediaKey === expectedMediaKey;
	const effectiveMode: "reanalyze" | "full" =
		requestedMode === "reanalyze" && canReanalyze ? "reanalyze" : "full";

	let claimed: AnalysisRow | undefined;
	if (!existing) {
		const [inserted] = await db
			.insert(speakingTranscriptAnalysis)
			.values({
				attemptId: attempt.id,
				orgId,
				mediaKey: expectedMediaKey,
				status: "processing",
				startedAt: now,
				updatedAt: now,
			})
			.onConflictDoNothing()
			.returning();
		claimed = inserted;
	} else {
		const [updated] = await db
			.update(speakingTranscriptAnalysis)
			.set({
				mediaKey: expectedMediaKey,
				status: effectiveMode === "reanalyze" ? "transcribed" : "processing",
				aiResponseId: null,
				errorCode: null,
				startedAt: now,
				completedAt: null,
				updatedAt: now,
				...(effectiveMode === "full"
					? {
							transcript: "",
							wordCount: 0,
							grammarIssuesJson: null,
							ideaSuggestionsJson: null,
							fileResultsJson: null,
						}
					: {}),
			})
			.where(
				and(
					eq(speakingTranscriptAnalysis.attemptId, attempt.id),
					eq(speakingTranscriptAnalysis.orgId, orgId),
					inArray(speakingTranscriptAnalysis.status, ["ready", "failed"]),
				),
			)
			.returning();
		claimed = updated;
	}

	if (!claimed) {
		return {
			ok: false,
			status: 409,
			code: "SPEAKING_ANALYSIS_IN_PROGRESS",
			error: "speaking analysis in progress",
		};
	}

	scheduleSpeakingAnalysisTask(deps, {
		attemptId: attempt.id,
		orgId,
		startedAt: now,
		mode: effectiveMode,
	});

	return { ok: true, view: toSpeakingAnalysisView(claimed) };
}

export type PatchSpeakingAnalysisResult =
	| { ok: true; view: SpeakingTranscriptAnalysisView }
	| { ok: false; status: 400 | 409; code: string; error: string };

export async function patchSpeakingAnalysis(
	deps: SpeakingAnalysisServiceDeps,
	attempt: {
		id: string;
		gradedAt: Date | null;
		gradeScores: Record<string, number> | null;
	},
	orgId: string,
	input: SpeakingAnalysisPatchInput,
): Promise<PatchSpeakingAnalysisResult> {
	if (attempt.gradedAt !== null && attempt.gradeScores !== null) {
		return {
			ok: false,
			status: 409,
			code: SPEAKING_ANALYSIS_ERROR_CODES.LOCKED,
			error: "speaking analysis locked after publish",
		};
	}

	const db = deps.getDb();
	const row = await selectAnalysisRow(db, attempt.id, orgId);
	if (!row || row.transcript.trim().length === 0) {
		return {
			ok: false,
			status: 409,
			code: SPEAKING_ANALYSIS_ERROR_CODES.NO_TRANSCRIPT,
			error: "no transcript",
		};
	}
	if (row.status === "processing" || row.status === "transcribed") {
		return {
			ok: false,
			status: 409,
			code: "SPEAKING_ANALYSIS_IN_PROGRESS",
			error: "speaking analysis in progress",
		};
	}

	const transcript = row.transcript;
	let nextGrammarJson: string | undefined;
	let nextIdeasJson: string | undefined;

	if (input.grammarIssues !== undefined) {
		const seenIds = new Set<string>();
		for (const item of input.grammarIssues) {
			if (seenIds.has(item.id)) {
				return {
					ok: false,
					status: 400,
					code: "DUPLICATE_ISSUE_ID",
					error: "duplicate grammar issue id",
				};
			}
			seenIds.add(item.id);
			if (item.start !== null && item.end !== null) {
				if (
					item.end > transcript.length ||
					transcript.slice(item.start, item.end) !== item.quote
				) {
					return {
						ok: false,
						status: 400,
						code: "INVALID_SPAN",
						error: "invalid grammar issue span",
					};
				}
			}
		}
		for (const item of input.grammarIssues) {
			if (item.start !== null && item.end !== null) {
				if (
					overlapsSpeakingSpan(
						input.grammarIssues,
						item.start,
						item.end,
						item.id,
					) !== null
				) {
					return {
						ok: false,
						status: 409,
						code: "OVERLAP",
						error: "grammar issues overlap",
					};
				}
			}
		}
		const located = locateSpeakingGrammarIssues(
			transcript,
			input.grammarIssues,
		);
		nextGrammarJson = JSON.stringify(located);
	}

	if (input.ideaSuggestions !== undefined) {
		const seenIds = new Set<string>();
		for (const item of input.ideaSuggestions) {
			if (seenIds.has(item.id)) {
				return {
					ok: false,
					status: 400,
					code: "DUPLICATE_IDEA_ID",
					error: "duplicate idea suggestion id",
				};
			}
			seenIds.add(item.id);
			if (item.start !== null && item.end !== null) {
				if (
					item.targetQuote === null ||
					item.end > transcript.length ||
					transcript.slice(item.start, item.end) !== item.targetQuote
				) {
					return {
						ok: false,
						status: 400,
						code: "INVALID_SPAN",
						error: "invalid idea suggestion span",
					};
				}
			}
		}
		for (const item of input.ideaSuggestions) {
			if (item.start !== null && item.end !== null) {
				if (
					overlapsSpeakingSpan(
						input.ideaSuggestions,
						item.start,
						item.end,
						item.id,
					) !== null
				) {
					return {
						ok: false,
						status: 409,
						code: "OVERLAP",
						error: "idea suggestions overlap",
					};
				}
			}
		}
		const located = locateSpeakingIdeaSuggestions(
			transcript,
			input.ideaSuggestions,
		);
		nextIdeasJson = JSON.stringify(located);
	}

	const now = getNow(deps);
	const [updated] = await db
		.update(speakingTranscriptAnalysis)
		.set({
			...(nextGrammarJson !== undefined
				? { grammarIssuesJson: nextGrammarJson }
				: {}),
			...(nextIdeasJson !== undefined
				? { ideaSuggestionsJson: nextIdeasJson }
				: {}),
			updatedAt: now,
		})
		.where(
			and(
				eq(speakingTranscriptAnalysis.attemptId, attempt.id),
				eq(speakingTranscriptAnalysis.orgId, orgId),
				inArray(speakingTranscriptAnalysis.status, ["ready", "failed"]),
			),
		)
		.returning();

	if (!updated) {
		return {
			ok: false,
			status: 409,
			code: "SPEAKING_ANALYSIS_IN_PROGRESS",
			error: "speaking analysis in progress",
		};
	}

	return { ok: true, view: toSpeakingAnalysisView(updated) };
}
