import {
	SPEAKING_ANALYSIS_ERROR_CODES,
	SPEAKING_ANALYSIS_MIN_WORDS_FOR_AI,
	SPEAKING_ANALYSIS_STATUSES,
	SPEAKING_TRANSCRIPT_MAX,
	type SpeakingAnalysisErrorCode,
	type SpeakingAnalysisPatchInput,
	type SpeakingAnalysisStatus,
	type SpeakingGrammarIssue,
	type SpeakingIdeaSuggestion,
	type SpeakingTranscriptAnalysisView,
	speakingGrammarIssueSchema,
	speakingIdeaSuggestionSchema,
	speakingTranscriptAnalysisViewSchema,
} from "@teacher-os/api/contracts";
import { gradingScaleForClassType } from "@teacher-os/api/lib/ielts-band";
import {
	isVideoMediaType,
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
	speakingTranscriptAnalysis,
} from "@teacher-os/db/schema/index";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "../../app";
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
export const SPEAKING_ANALYSIS_POLL_TIMEOUT_MS = 5_000;
export const SPEAKING_ANALYSIS_MISSING_ID_STALE_MS = 90_000;
export const SPEAKING_ANALYSIS_STALE_AFTER_MS = 15 * 60 * 1000;
export const SPEAKING_ANALYSIS_HARD_TIMEOUT_MS = 2 * 60 * 60 * 1000;
export const SPEAKING_ANALYSIS_RETRIGGER_COOLDOWN_MS = 30_000;

export interface SpeakingAnalysisServiceDeps {
	getDb(): Db;
	getMediaStore?(): MediaStore | undefined;
	getSpeakingTranscriptAnalyzer?(): SpeakingTranscriptAnalyzer | undefined;
	speakingAnalysisRateLimiter?: SpeakingAnalysisRateLimiter;
	speakingAnalysisRetryCooldownMs?: number;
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
 * 1. Ở `mode === "full"`: đọc media (guard 3 tầng) → STT → lưu ngay `transcript` & `word_count`
 *    (nếu `< 15 từ`, chuyển ngay `ready` bỏ qua LLM; ngược lại sang `transcribed`).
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

	if (
		params.mode === "full" &&
		attemptRow.gradedAt !== null &&
		attemptRow.mediaType !== null &&
		isVideoMediaType(attemptRow.mediaType)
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

	const budget = AbortSignal.timeout(SPEAKING_ANALYSIS_BACKGROUND_BUDGET_MS);

	try {
		let transcript = analysisRow.transcript;
		let wordCount = analysisRow.wordCount;

		if (params.mode === "full") {
			const store = deps.getMediaStore?.();
			const prepared = await prepareSpeakingMediaForTranscription(
				store,
				attemptRow,
				{ signal: budget },
			);

			if (prepared.extractedReplacement && attemptRow.mediaKey !== null) {
				if (attemptRow.gradedAt !== null) {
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

				const oldKey = attemptRow.mediaKey;
				const newKey = `quiz-media/${params.orgId}/${params.attemptId}/${crypto.randomUUID()}`;
				const nextName = replaceMediaFileExtension(
					attemptRow.mediaName,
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

				let updatedAttempt: Array<{ id: string }> = [];
				try {
					updatedAttempt = await db
						.update(quizAttempt)
						.set({
							mediaKey: newKey,
							mediaName: nextName,
							mediaType: prepared.extractedReplacement.mime,
							mediaSize: replacementBytes.byteLength,
						})
						.where(
							and(
								eq(quizAttempt.id, params.attemptId),
								eq(quizAttempt.orgId, params.orgId),
								eq(quizAttempt.mediaKey, oldKey),
								isNull(quizAttempt.gradedAt),
							),
						)
						.returning({ id: quizAttempt.id });
				} catch (dbErr) {
					scheduleStoreDeleteBestEffort(deps, store, newKey);
					throw dbErr;
				}

				if (updatedAttempt.length === 0) {
					scheduleStoreDeleteBestEffort(deps, store, newKey);
					const [rereadAttempt] = await db
						.select({
							gradedAt: quizAttempt.gradedAt,
							mediaKey: quizAttempt.mediaKey,
						})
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
					return;
				}

				await db
					.update(speakingTranscriptAnalysis)
					.set({
						mediaKey: newKey,
						updatedAt: getNow(deps),
					})
					.where(casWhere);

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
			transcript = trimmed;
			wordCount = countWords(transcript);

			if (wordCount < SPEAKING_ANALYSIS_MIN_WORDS_FOR_AI) {
				const doneAt = getNow(deps);
				await db
					.update(speakingTranscriptAnalysis)
					.set({
						status: "ready",
						transcript,
						wordCount,
						grammarIssuesJson: "[]",
						ideaSuggestionsJson: "[]",
						aiResponseId: null,
						errorCode: null,
						transcribeModel: analyzer.transcribeModel,
						analysisModel: "",
						completedAt: doneAt,
						updatedAt: doneAt,
					})
					.where(casWhere);
				return;
			}

			const savedTranscript = await db
				.update(speakingTranscriptAnalysis)
				.set({
					status: "transcribed",
					transcript,
					wordCount,
					grammarIssuesJson: null,
					ideaSuggestionsJson: null,
					aiResponseId: null,
					errorCode: null,
					transcribeModel: analyzer.transcribeModel,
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
			wordCount = countWords(transcript);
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
 * Luôn bảo toàn `transcript` đã lưu nếu job OpenAI lỗi hoặc timeout, và bảo toàn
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
		if (ageMs <= SPEAKING_ANALYSIS_MISSING_ID_STALE_MS) {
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
	},
	orgId: string,
	options?: { autoTrigger?: boolean },
): Promise<SpeakingTranscriptAnalysisView | null> {
	if (attempt.mediaKey === null) return null;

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
			LEGACY_VIDEO_AUTO_RECOVERY_ERROR_CODES.includes(existing.errorCode) &&
			attempt.mediaType !== undefined &&
			attempt.mediaType !== null &&
			isVideoMediaType(attempt.mediaType) &&
			attempt.gradedAt === null &&
			options?.autoTrigger !== false &&
			deps.getSpeakingTranscriptAnalyzer?.() !== undefined
		) {
			const now = getNow(deps);
			const [recovered] = await db
				.update(speakingTranscriptAnalysis)
				.set({
					mediaKey: attempt.mediaKey,
					status: "processing",
					transcript: "",
					wordCount: 0,
					grammarIssuesJson: null,
					ideaSuggestionsJson: null,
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
			mediaKey: attempt.mediaKey,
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
	if (!attempt.mediaKey) {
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
		existing.mediaKey === attempt.mediaKey;
	const effectiveMode: "reanalyze" | "full" =
		requestedMode === "reanalyze" && canReanalyze ? "reanalyze" : "full";

	let claimed: AnalysisRow | undefined;
	if (!existing) {
		const [inserted] = await db
			.insert(speakingTranscriptAnalysis)
			.values({
				attemptId: attempt.id,
				orgId,
				mediaKey: attempt.mediaKey,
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
				mediaKey: attempt.mediaKey,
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
