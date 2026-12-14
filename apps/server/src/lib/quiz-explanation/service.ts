import {
	type AssignmentQuestion,
	QUIZ_EXPLANATION_REFS_MAX,
	type QuizExplanationRef,
	type QuizExplanationStatus,
	quizExplanationRefSchema,
	type StudentQuizGroup,
} from "@teacher-os/api/contracts";
import { isAutoGradableSkill } from "@teacher-os/api/lib/ielts-band";
import { isShadowingQuiz } from "@teacher-os/api/lib/shadowing";
import { htmlToPlainText, isEmptyRichText } from "@teacher-os/api/rich-text";
import { quizExplanationCache } from "@teacher-os/db/schema/index";
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "../../app";
import { SUPERSEDED_LIBRARY_REF_MARKER } from "../study-pack-clone";
import {
	type GeneratedQuestionExplanation,
	QUIZ_EXPLANATION_ERROR_CODES,
	QuizExplanationError,
	type QuizExplanationErrorCode,
	type QuizExplanationGenerator,
	type QuizExplanationPartInput,
} from "./generator";
import {
	buildQuestionGroundingSegments,
	containsForbiddenUrlOrDomain,
	decodeHtmlEntities,
	extractCanonicalPlainText,
	groundPartExplanations,
	sanitizeExplanationText,
} from "./grounding";
import {
	deriveExplanationRefs,
	isVietnameseExplanation,
} from "./library-explanation";

/** Timeout mỗi lượt poll ngắn ở GET để không làm chậm trang xem bài. */
export const EXPLANATION_POLL_TIMEOUT_MS = 5_000;
/** Ngân sách cho pha tạo job nền trong `waitUntil` (~30s của Workers). */
export const EXPLANATION_BACKGROUND_BUDGET_MS = 22_000;
/** Nếu sau 60s vẫn chưa có `openai_response_id`, coi như `waitUntil` bị giết giữa chừng. */
export const EXPLANATION_MISSING_ID_STALE_MS = 60_000;
/** Ngưỡng stale cho job OpenAI không còn lỗi tạm thời. */
export const EXPLANATION_STALE_AFTER_MS = 15 * 60 * 1000;
/** Trần cứng để job không treo mãi khi OpenAI/mạng lỗi liên tục. */
export const EXPLANATION_HARD_TIMEOUT_MS = 2 * 60 * 60 * 1000;
/** Cooldown tối thiểu trước khi thử lại một job vừa `failed`. */
export const EXPLANATION_FAILED_RETRY_COOLDOWN_MS = 2 * 60 * 1000;

export interface QuizExplanationServiceDeps {
	getDb(): Db;
	getQuizExplanationGenerator?(): QuizExplanationGenerator | undefined;
	runInBackground?(promise: Promise<unknown>): void;
	now?: () => Date;
	retryCooldownMs?: number;
}

export interface ExplanationPartSource {
	promptId: string;
	libraryRef: string | null;
	skill: string;
	part: string;
	type: string;
	title: string;
	intro: string;
	passage: string;
	transcript: string;
	optionBank: string[];
	groups?: StudentQuizGroup[];
	questions: AssignmentQuestion[];
}

export interface ResolveAttemptExplanationsInput {
	parts: ExplanationPartSource[];
	snapshotQuestions: AssignmentQuestion[];
	triggerIfMissing: boolean;
}

export interface ResolvedExplanationQuestion extends AssignmentQuestion {
	explanationRefs?: QuizExplanationRef[];
}

export interface ResolveAttemptExplanationsResult {
	questions: ResolvedExplanationQuestion[];
	explanationStatus?: QuizExplanationStatus;
}

function hasUsableExplanation(value: string | undefined): value is string {
	return typeof value === "string" && !isEmptyRichText(value);
}

const SOURCE_HINT_MAX_LENGTH = 1_000;

function isLibraryPart(
	part: Pick<ExplanationPartSource, "libraryRef">,
): boolean {
	return Boolean(part.libraryRef?.trim());
}

/** Đoạn trích tiếng Anh đi kèm đề thư viện, gửi cho AI làm gợi ý vị trí. */
function sourceHintOf(
	part: Pick<ExplanationPartSource, "libraryRef">,
	question: AssignmentQuestion,
): string | undefined {
	const stored = question.explanation;
	if (
		!isLibraryPart(part) ||
		!hasUsableExplanation(stored) ||
		isVietnameseExplanation(stored)
	) {
		return undefined;
	}
	return extractCanonicalPlainText(stored).slice(0, SOURCE_HINT_MAX_LENGTH);
}

/**
 * Khóa chia sẻ cache:
 * - Đề từ thư viện (`library_test_part:<id>`, `library_exercise:<id>`):
 *   dùng chính `libraryRef` để mọi trung tâm và mọi học viên tái sử dụng
 *   đúng 1 lần sinh AI.
 * - Đề giáo viên tự soạn: gắn `prompt:<promptId>` để tái sử dụng cho mọi
 *   học viên làm đề đó.
 */
export function resolveExplanationScopeKey(
	part: Pick<ExplanationPartSource, "promptId" | "libraryRef">,
): string {
	const raw = part.libraryRef?.trim() ?? "";
	if (raw.length === 0) return `prompt:${part.promptId}`;
	const markerIdx = raw.indexOf(SUPERSEDED_LIBRARY_REF_MARKER);
	const canonical = markerIdx >= 0 ? raw.slice(0, markerIdx).trim() : raw;
	return canonical.length > 0 ? canonical : `prompt:${part.promptId}`;
}

/**
 * Kiểm tra điều kiện gọi AI:
 * - Có ít nhất 1 câu chưa có giải thích thủ công.
 * - Thuộc 4 kỹ năng tự chấm (`reading`, `listening`, `grammar`, `vocabulary`).
 * - Không áp dụng cho bài luyện nói đuổi (`shadowing`) vì không phải trắc nghiệm đáp án đúng/sai.
 * - Với `listening`, bắt buộc phải có `transcript` thực (không bịa chứng cứ từ audio).
 */
export function isPartEligibleForAiExplanation(
	part: Pick<ExplanationPartSource, "skill" | "transcript"> & {
		type?: string;
		questions?: ReadonlyArray<{ type?: string | null }>;
	},
	missingIndices: readonly number[],
): boolean {
	if (missingIndices.length === 0) return false;
	if (!isAutoGradableSkill(part.skill)) return false;
	if (
		part.type === "shadowing" ||
		(part.questions && isShadowingQuiz(part.questions, part.type))
	) {
		return false;
	}
	if (part.skill === "listening") {
		return htmlToPlainText(part.transcript).trim().length > 0;
	}
	return true;
}

async function sha256Hex(payload: string): Promise<string> {
	const bytes = new TextEncoder().encode(payload);
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return Array.from(new Uint8Array(digest))
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}

/**
 * Băm nội dung chuẩn hóa của part (không bao gồm `note` nội bộ, đáp án học
 * viên hay `title` wrapper để bản clone giữa các tổ chức vẫn dùng chung cache)
 * để tự khớp phiên bản khi nội dung đề được chỉnh sửa.
 */
export async function computePartContentHash(
	part: Pick<
		ExplanationPartSource,
		| "skill"
		| "type"
		| "intro"
		| "passage"
		| "transcript"
		| "optionBank"
		| "groups"
		| "questions"
		| "libraryRef"
	>,
	missingIndices: readonly number[],
): Promise<string> {
	const payload = JSON.stringify({
		v: 3,
		skill: part.skill,
		type: part.type,
		intro: extractCanonicalPlainText(part.intro),
		passage: extractCanonicalPlainText(part.passage),
		transcript: extractCanonicalPlainText(part.transcript),
		optionBank: part.optionBank,
		groups: (part.groups ?? []).map((group) => ({
			startIndex: group.startIndex,
			count: group.count,
			type: group.type,
			instruction: extractCanonicalPlainText(group.instruction),
			optionBank: group.optionBank,
		})),
		missingIndices,
		questions: part.questions.map((q) => ({
			stem: extractCanonicalPlainText(q.stem),
			opts: q.opts,
			answer: q.answer,
			alts: q.alts,
			type: q.type ?? null,
			// `undefined` bị JSON bỏ qua nên hash của đề không có gợi ý giữ nguyên.
			sourceHint: sourceHintOf(part, q),
		})),
	});
	return sha256Hex(payload);
}

function parseCachedExplanations(
	raw: string | null,
): Record<string, GeneratedQuestionExplanation> {
	if (!raw) return {};
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return {};
		}
		const out: Record<string, GeneratedQuestionExplanation> = {};
		for (const [key, value] of Object.entries(parsed)) {
			if (typeof value === "string") {
				const clean = sanitizeExplanationText(value);
				if (clean.length > 0 && !isEmptyRichText(clean)) {
					out[key] = { explanation: clean, refs: [] };
				}
				continue;
			}
			if (value && typeof value === "object" && !Array.isArray(value)) {
				const rec = value as { explanation?: unknown; refs?: unknown };
				if (typeof rec.explanation !== "string") continue;
				const clean = sanitizeExplanationText(rec.explanation);
				if (clean.length === 0 || isEmptyRichText(clean)) continue;
				const refs: QuizExplanationRef[] = [];
				if (Array.isArray(rec.refs)) {
					for (const rawRef of rec.refs) {
						if (refs.length >= QUIZ_EXPLANATION_REFS_MAX) break;
						const checked = quizExplanationRefSchema.safeParse(rawRef);
						if (!checked.success) continue;
						if (
							/<[^>]+>/.test(checked.data.quote) ||
							/<\/?[a-z!][^>]*>/i.test(
								decodeHtmlEntities(checked.data.quote),
							) ||
							containsForbiddenUrlOrDomain(checked.data.quote)
						) {
							continue;
						}
						refs.push(checked.data);
					}
				}
				out[key] = { explanation: clean, refs };
			}
		}
		return out;
	} catch {
		return {};
	}
}

function errorCodeOf(error: unknown): QuizExplanationErrorCode {
	if (error instanceof QuizExplanationError) return error.code;
	if (
		error instanceof Error &&
		(error.name === "TimeoutError" || error.name === "AbortError")
	) {
		return QUIZ_EXPLANATION_ERROR_CODES.TIMEOUT;
	}
	return QUIZ_EXPLANATION_ERROR_CODES.FAILED;
}

function scheduleBackground(
	deps: Pick<QuizExplanationServiceDeps, "runInBackground">,
	task: Promise<void>,
): void {
	const guarded = task.catch((error: unknown) => {
		console.error(
			"[quiz-explanation] background task crashed",
			error instanceof Error ? error.name : "unknown",
		);
	});
	if (deps.runInBackground) deps.runInBackground(guarded);
	else void guarded;
}

async function startPartExplanationJob(
	deps: QuizExplanationServiceDeps,
	cacheId: string,
	startedAt: Date,
	generator: QuizExplanationGenerator,
	input: QuizExplanationPartInput,
): Promise<void> {
	const db = deps.getDb();
	const now = () => deps.now?.() ?? new Date();
	const budget = AbortSignal.timeout(EXPLANATION_BACKGROUND_BUDGET_MS);
	try {
		const responseId = await generator.start(input, budget);
		await db
			.update(quizExplanationCache)
			.set({
				openaiResponseId: responseId,
				model: generator.model,
				updatedAt: now(),
			})
			.where(
				and(
					eq(quizExplanationCache.id, cacheId),
					eq(quizExplanationCache.status, "processing"),
					eq(quizExplanationCache.startedAt, startedAt),
					isNull(quizExplanationCache.openaiResponseId),
				),
			);
	} catch (error) {
		const code = errorCodeOf(error);
		console.warn("[quiz-explanation] start failed", cacheId, code);
		await db
			.update(quizExplanationCache)
			.set({
				status: "failed",
				errorCode: code,
				updatedAt: now(),
			})
			.where(
				and(
					eq(quizExplanationCache.id, cacheId),
					eq(quizExplanationCache.status, "processing"),
					eq(quizExplanationCache.startedAt, startedAt),
					isNull(quizExplanationCache.openaiResponseId),
				),
			);
	}
}

async function loadCacheRow(db: Db, scopeKey: string, contentHash: string) {
	const [row] = await db
		.select()
		.from(quizExplanationCache)
		.where(
			and(
				eq(quizExplanationCache.scopeKey, scopeKey),
				eq(quizExplanationCache.contentHash, contentHash),
			),
		)
		.limit(1);
	return row;
}

async function finalizeProcessingRow(
	db: Db,
	row: typeof quizExplanationCache.$inferSelect,
	part: ExplanationPartSource,
	generator: QuizExplanationGenerator | undefined,
	missingIndices: readonly number[],
	now: Date,
): Promise<{
	state: "ready" | "processing" | "failed";
	explanations?: Record<string, GeneratedQuestionExplanation>;
	failedUpdatedAt?: Date;
}> {
	const age = now.getTime() - row.startedAt.getTime();
	if (!row.openaiResponseId) {
		if (age <= EXPLANATION_MISSING_ID_STALE_MS) {
			return { state: "processing" };
		}
		const [timedOut] = await db
			.update(quizExplanationCache)
			.set({
				status: "failed",
				errorCode: QUIZ_EXPLANATION_ERROR_CODES.TIMEOUT,
				updatedAt: now,
			})
			.where(
				and(
					eq(quizExplanationCache.id, row.id),
					eq(quizExplanationCache.status, "processing"),
					eq(quizExplanationCache.startedAt, row.startedAt),
					isNull(quizExplanationCache.openaiResponseId),
				),
			)
			.returning();
		if (timedOut) {
			return { state: "failed", failedUpdatedAt: timedOut.updatedAt };
		}
		const fresh = await loadCacheRow(db, row.scopeKey, row.contentHash);
		if (fresh?.status === "ready") {
			return {
				state: "ready",
				explanations: parseCachedExplanations(fresh.explanationsJson),
			};
		}
		if (fresh?.status === "failed") {
			return { state: "failed", failedUpdatedAt: fresh.updatedAt };
		}
		return { state: "processing" };
	}

	if (!generator) {
		return { state: "processing" };
	}

	const pollSignal = AbortSignal.timeout(EXPLANATION_POLL_TIMEOUT_MS);
	const result = await generator.poll(
		row.openaiResponseId,
		missingIndices,
		pollSignal,
	);
	if (result.state === "ready") {
		const grounded = groundPartExplanations(part, result.explanations);
		const serialized = JSON.stringify(grounded);
		const [updated] = await db
			.update(quizExplanationCache)
			.set({
				status: "ready",
				explanationsJson: serialized,
				errorCode: null,
				completedAt: now,
				updatedAt: now,
			})
			.where(
				and(
					eq(quizExplanationCache.id, row.id),
					eq(quizExplanationCache.status, "processing"),
					eq(quizExplanationCache.startedAt, row.startedAt),
					eq(quizExplanationCache.openaiResponseId, row.openaiResponseId),
				),
			)
			.returning();
		if (updated) {
			return { state: "ready", explanations: grounded };
		}
		const fresh = await loadCacheRow(db, row.scopeKey, row.contentHash);
		if (fresh?.status === "ready") {
			return {
				state: "ready",
				explanations: parseCachedExplanations(fresh.explanationsJson),
			};
		}
		return { state: "ready", explanations: grounded };
	}

	const stale = age > EXPLANATION_STALE_AFTER_MS;
	const hardStale = age > EXPLANATION_HARD_TIMEOUT_MS;
	let failCode: QuizExplanationErrorCode | null = null;
	if (result.state === "error") {
		failCode = result.code;
	} else if ((stale && !result.transient) || hardStale) {
		failCode = QUIZ_EXPLANATION_ERROR_CODES.TIMEOUT;
	}
	if (failCode === null) {
		return { state: "processing" };
	}

	console.warn("[quiz-explanation] poll failed", row.id, failCode);
	const [failed] = await db
		.update(quizExplanationCache)
		.set({
			status: "failed",
			errorCode: failCode,
			updatedAt: now,
		})
		.where(
			and(
				eq(quizExplanationCache.id, row.id),
				eq(quizExplanationCache.status, "processing"),
				eq(quizExplanationCache.startedAt, row.startedAt),
				eq(quizExplanationCache.openaiResponseId, row.openaiResponseId),
			),
		)
		.returning();
	if (failed) {
		return { state: "failed", failedUpdatedAt: failed.updatedAt };
	}
	const fresh = await loadCacheRow(db, row.scopeKey, row.contentHash);
	if (fresh?.status === "ready") {
		return {
			state: "ready",
			explanations: parseCachedExplanations(fresh.explanationsJson),
		};
	}
	return { state: "failed", failedUpdatedAt: fresh?.updatedAt ?? now };
}

function applyCachedExplanations(
	questions: ResolvedExplanationQuestion[],
	offset: number,
	missingIndices: readonly number[],
	explanations: Record<string, GeneratedQuestionExplanation>,
	stripPassageTranscriptRefs: boolean,
): void {
	for (const localIndex of missingIndices) {
		const globalIndex = offset + localIndex;
		const existing = questions[globalIndex];
		if (!existing || hasUsableExplanation(existing.explanation)) continue;
		const entry = explanations[String(localIndex)];
		if (!entry || !hasUsableExplanation(entry.explanation)) continue;
		const filteredRefs = stripPassageTranscriptRefs
			? entry.refs.filter((ref) => ref.source === "question")
			: entry.refs;
		questions[globalIndex] = {
			...existing,
			explanation: entry.explanation,
			...(filteredRefs.length > 0 ? { explanationRefs: filteredRefs } : {}),
		};
	}
}

/**
 * Đề thư viện: giải thích lưu sẵn được highlight bằng chính câu trích của nó.
 * Đoạn tiếng Anh bị gỡ ra để AI viết lại chỉ quay về khi không có kết quả AI
 * và không còn job nào đang chạy.
 */
function applySourceExplanations(
	questions: ResolvedExplanationQuestion[],
	entry: {
		part: ExplanationPartSource;
		offset: number;
		missingIndices: readonly number[];
	},
	replaced: ReadonlyMap<number, string>,
	generating: boolean,
	stripPassageTranscriptRefs: boolean,
): void {
	const { part, offset, missingIndices } = entry;
	if (!isLibraryPart(part)) return;
	part.questions.forEach((_, localIndex) => {
		const globalIndex = offset + localIndex;
		const existing = questions[globalIndex];
		if (!existing) return;
		let explanation = existing.explanation;
		if (missingIndices.includes(localIndex)) {
			if (generating || hasUsableExplanation(explanation)) return;
			explanation = replaced.get(globalIndex);
		}
		if (!hasUsableExplanation(explanation)) return;
		const refs = deriveExplanationRefs(explanation, {
			skill: part.skill,
			passage: part.passage,
			transcript: part.transcript,
			questionSegments: buildQuestionGroundingSegments(part, localIndex),
		}).filter(
			(ref) => !stripPassageTranscriptRefs || ref.source === "question",
		);
		questions[globalIndex] = {
			...existing,
			explanation,
			...(refs.length > 0 ? { explanationRefs: refs } : {}),
		};
	});
}

/**
 * Ghép giải thích cho một attempt sau nộp:
 * 1. Giữ `explanation` thủ công (snapshot, rồi đề hiện hành nếu snapshot khớp).
 *    Với đề thư viện chỉ giữ bản tiếng Việt; đoạn trích tiếng Anh được AI viết lại.
 * 2. Với từng part còn câu thiếu giải thích (và hợp lệ cho AI): đọc cache
 *    `(scopeKey, contentHash)`.
 * 3. Nếu đang `processing` → poll ngắn; nếu `ready` → ghép ngay; nếu chưa có
 *    (hoặc `failed` quá cooldown) và `triggerIfMissing` bật → CAS claim + chạy
 *    `startPartExplanationJob` qua `runInBackground`.
 */
export async function resolveAttemptExplanations(
	deps: QuizExplanationServiceDeps,
	input: ResolveAttemptExplanationsInput,
): Promise<ResolveAttemptExplanationsResult> {
	const currentFlat = input.parts.flatMap((part) => part.questions);
	const aligned =
		input.snapshotQuestions.length === currentFlat.length &&
		input.snapshotQuestions.every(
			(q, index) =>
				q.stem === currentFlat[index]?.stem &&
				q.answer === currentFlat[index]?.answer,
		);
	if (!aligned) {
		return { questions: input.snapshotQuestions };
	}

	const fromLibrary = input.parts.flatMap((part) =>
		part.questions.map(() => isLibraryPart(part)),
	);
	/** Đoạn tiếng Anh của đề thư viện đã gỡ khỏi `merged`, theo chỉ số câu. */
	const replaced = new Map<number, string>();
	const merged: ResolvedExplanationQuestion[] = input.snapshotQuestions.map(
		(question, index) => {
			const { explanation: own, ...rest } = question;
			const candidates = [own, currentFlat[index]?.explanation].filter(
				hasUsableExplanation,
			);
			const kept = fromLibrary[index]
				? candidates.find(isVietnameseExplanation)
				: candidates[0];
			if (kept !== undefined) return { ...rest, explanation: kept };
			if (candidates[0] !== undefined) replaced.set(index, candidates[0]);
			return rest;
		},
	);

	const db = deps.getDb();
	const generator = deps.getQuizExplanationGenerator?.();
	const now = deps.now?.() ?? new Date();
	const retryCooldownMs =
		deps.retryCooldownMs ?? EXPLANATION_FAILED_RETRY_COOLDOWN_MS;
	const isMultiPart = input.parts.length > 1;

	let offset = 0;
	const partEntries = input.parts.map((part, partIndex) => {
		const partLength = part.questions.length;
		const partOffset = offset;
		offset += partLength;
		const missingIndices: number[] = [];
		for (let i = 0; i < partLength; i += 1) {
			if (!hasUsableExplanation(merged[partOffset + i]?.explanation)) {
				missingIndices.push(i);
			}
		}
		return {
			part,
			partIndex,
			offset: partOffset,
			missingIndices,
		};
	});

	const outcomes = await Promise.all(
		partEntries.map(
			async ({ part, partIndex, offset: partOffset, missingIndices }) => {
				if (!isPartEligibleForAiExplanation(part, missingIndices)) {
					return {
						partIndex,
						offset: partOffset,
						missingIndices,
						explanations: null as Record<
							string,
							GeneratedQuestionExplanation
						> | null,
						generating: false,
					};
				}

				const scopeKey = resolveExplanationScopeKey(part);
				const contentHash = await computePartContentHash(part, missingIndices);
				let row = await loadCacheRow(db, scopeKey, contentHash);

				if (row?.status === "ready") {
					return {
						partIndex,
						offset: partOffset,
						missingIndices,
						explanations: parseCachedExplanations(row.explanationsJson),
						generating: false,
					};
				}

				let failedUpdatedAt =
					row?.status === "failed" ? row.updatedAt : undefined;

				if (row?.status === "processing") {
					const finalized = await finalizeProcessingRow(
						db,
						row,
						part,
						generator,
						missingIndices,
						now,
					);
					if (finalized.state === "ready" && finalized.explanations) {
						return {
							partIndex,
							offset: partOffset,
							missingIndices,
							explanations: finalized.explanations,
							generating: false,
						};
					}
					if (finalized.state === "processing") {
						return {
							partIndex,
							offset: partOffset,
							missingIndices,
							explanations: null,
							generating: true,
						};
					}
					failedUpdatedAt = finalized.failedUpdatedAt;
					row = await loadCacheRow(db, scopeKey, contentHash);
				}

				const canRetryFailed =
					row?.status === "failed" &&
					failedUpdatedAt !== undefined &&
					now.getTime() - failedUpdatedAt.getTime() >= retryCooldownMs;

				if (input.triggerIfMissing && generator && (!row || canRetryFailed)) {
					let claimed: typeof quizExplanationCache.$inferSelect | undefined;
					if (!row) {
						const [inserted] = await db
							.insert(quizExplanationCache)
							.values({
								id: crypto.randomUUID(),
								scopeKey,
								contentHash,
								status: "processing",
								model: generator.model,
								startedAt: now,
								updatedAt: now,
							})
							.onConflictDoNothing()
							.returning();
						claimed = inserted;
					} else if (canRetryFailed) {
						const [retried] = await db
							.update(quizExplanationCache)
							.set({
								status: "processing",
								model: generator.model,
								openaiResponseId: null,
								explanationsJson: null,
								errorCode: null,
								startedAt: now,
								completedAt: null,
								updatedAt: now,
							})
							.where(
								and(
									eq(quizExplanationCache.id, row.id),
									eq(quizExplanationCache.status, "failed"),
									eq(quizExplanationCache.updatedAt, row.updatedAt),
								),
							)
							.returning();
						claimed = retried;
					}

					if (claimed) {
						const jobInput: QuizExplanationPartInput = {
							skill: part.skill,
							part: part.part,
							type: part.type,
							title: part.title,
							intro: part.intro,
							passage: part.passage,
							transcript: part.transcript,
							optionBank: part.optionBank,
							...(part.groups && part.groups.length > 0
								? { groups: part.groups }
								: {}),
							questions: part.questions.map((q, index) => ({
								index,
								number: index + 1,
								stem: q.stem,
								type: q.type ?? null,
								opts: q.opts,
								answer: q.answer,
								alts: q.alts,
								sourceHint: sourceHintOf(part, q),
							})),
							missingIndices,
						};
						scheduleBackground(
							deps,
							startPartExplanationJob(
								deps,
								claimed.id,
								claimed.startedAt,
								generator,
								jobInput,
							),
						);
						return {
							partIndex,
							offset: partOffset,
							missingIndices,
							explanations: null,
							generating: true,
						};
					}

					const latest = await loadCacheRow(db, scopeKey, contentHash);
					if (latest?.status === "ready") {
						return {
							partIndex,
							offset: partOffset,
							missingIndices,
							explanations: parseCachedExplanations(latest.explanationsJson),
							generating: false,
						};
					}
					if (latest?.status === "processing") {
						return {
							partIndex,
							offset: partOffset,
							missingIndices,
							explanations: null,
							generating: true,
						};
					}
				}

				return {
					partIndex,
					offset: partOffset,
					missingIndices,
					explanations: null,
					generating: false,
				};
			},
		),
	);

	let anyGenerating = false;
	for (const [position, outcome] of outcomes.entries()) {
		if (outcome.explanations) {
			applyCachedExplanations(
				merged,
				outcome.offset,
				outcome.missingIndices,
				outcome.explanations,
				isMultiPart && outcome.partIndex > 0,
			);
		}
		const entry = partEntries[position];
		if (entry) {
			applySourceExplanations(
				merged,
				entry,
				replaced,
				outcome.generating,
				isMultiPart && outcome.partIndex > 0,
			);
		}
		if (outcome.generating) {
			anyGenerating = true;
		}
	}

	return {
		questions: merged,
		...(anyGenerating ? { explanationStatus: "generating" as const } : {}),
	};
}

/**
 * Kích hoạt sinh giải thích AI chạy nền ngay sau khi học viên nộp bài
 * (không chặn phản hồi submit).
 */
export function scheduleAttemptExplanations(
	deps: QuizExplanationServiceDeps,
	loadAndResolve: () => Promise<void>,
): void {
	scheduleBackground(deps, loadAndResolve());
}
