import {
	ASSIGNMENT_ANSWER_CHOICES,
	ASSIGNMENT_PART_TYPES,
	ASSIGNMENT_TEST_PRESETS,
	type AssignmentQuestion,
	type AssignmentSkill,
	answerKindByType,
	assignmentQuestionSchema,
	EXAM_IMPORT_ERROR_CODES,
	EXAM_IMPORT_LIMITS,
	type ExtractedExamDraft,
	extendedAnswerChoices,
	extractedExamDraftSchema,
	isOptionBankable,
	optionBankKindFor,
	type ReviewedQuestion,
} from "@teacher-os/api/contracts";
import {
	isCompleteOptionBank,
	parseStrictOptionBank,
} from "@teacher-os/api/lib/option-bank";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import {
	assignmentTest,
	assignmentTestPart,
} from "@teacher-os/db/schema/assignment-test";
import { examImportJob } from "@teacher-os/db/schema/exam-import-job";
import { and, eq, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../../app";

/**
 * Tính cờ `needsReview` cho một câu hỏi theo ngưỡng độ tin cậy và tính đầy đủ
 * của đáp án/lựa chọn (TOS-24/TOS-26).
 */
export function computeQuestionNeedsReview(question: {
	confidence: number;
	opts?: string[] | null;
	answer?: string | null;
}): boolean {
	const opts = question.opts ?? undefined;
	const answer =
		question.answer !== undefined &&
		question.answer !== null &&
		question.answer.trim().length > 0
			? question.answer.trim()
			: undefined;
	return (
		question.confidence < EXAM_IMPORT_LIMITS.reviewConfidence ||
		answer === undefined ||
		(opts !== undefined && opts.length < 2) ||
		(opts !== undefined && answer !== undefined && !opts.includes(answer))
	);
}

/**
 * Đếm tổng số câu gắn nhãn `needsReview` trong một bản nháp đề.
 */
export function countNeedsReviewQuestions(
	draft: ExtractedExamDraft | null | undefined,
): number {
	if (!draft) return 0;
	let total = 0;
	for (const part of draft.parts) {
		for (const q of part.questions) {
			if (q.needsReview) total += 1;
		}
	}
	return total;
}

/**
 * Hợp nhất bản nháp do client gửi lên với `existingDraft` đang lưu trong DB:
 * - Giữ nguyên `confidence` gốc của câu hỏi cùng vị trí `(partIndex, qIndex)`.
 * - Câu đã từng gắn `needsReview === true` trong DB KHÔNG BAO GIỜ tự gỡ cờ
 *   khi sửa tay (Plan D2 & Red-Team Finding #2: chống client tự hạ
 *   `needsReview: false` để vượt cổng xác nhận).
 */
const QUESTION_TYPE_ALIASES: Record<string, string> = {
	short_answer: "shortans",
	gap_fill: "sent",
	true_false_not_given: "tfng",
	yes_no_not_given: "ynng",
};

export function mergeReviewedDraft(
	existingDraft: ExtractedExamDraft | null,
	incomingDraft: ExtractedExamDraft,
): ExtractedExamDraft {
	const merged = extractedExamDraftSchema.parse({
		...incomingDraft,
		parts: incomingDraft.parts.map((part, partIndex) => {
			const existingPart = existingDraft?.parts[partIndex];
			return {
				...part,
				questions: part.questions.map((question, qIndex): ReviewedQuestion => {
					const existingQ = existingPart?.questions[qIndex];
					const confidence = existingQ?.confidence ?? question.confidence;
					const needsReview = Boolean(
						existingQ?.needsReview ||
							question.needsReview ||
							(!existingQ &&
								computeQuestionNeedsReview({
									confidence,
									opts: question.opts,
									answer: question.answer,
								})),
					);
					return {
						...question,
						confidence,
						needsReview,
					};
				}),
			};
		}),
	});

	// Nếu existingDraft từng có ít nhất 1 câu needsReview=true nhưng incomingDraft
	// xoá bớt câu để hạ tổng số needsReview về 0, gán lại needsReview=true lên câu
	// đầu tiên để không thể lách cổng qua chuỗi PATCH /draft → POST /publish.
	if (
		countNeedsReviewQuestions(existingDraft) > 0 &&
		countNeedsReviewQuestions(merged) === 0
	) {
		const firstQ = merged.parts[0]?.questions[0];
		if (firstQ) {
			firstQ.needsReview = true;
		}
	}

	return merged;
}

/** Đọc an toàn `draft_json` từ row `exam_import_job`. */
export function parseStoredDraft(
	rawDraftJson: string | null | undefined,
): ExtractedExamDraft | null {
	if (!rawDraftJson) return null;
	try {
		const parsed = extractedExamDraftSchema.safeParse(JSON.parse(rawDraftJson));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

export type PublishToBankResult =
	| {
			ok: true;
			testId: string;
			status: "ready" | "draft";
	  }
	| {
			ok: false;
			status: 422;
			code:
				| typeof EXAM_IMPORT_ERROR_CODES.REVIEW_CONFIRMATION_REQUIRED
				| typeof EXAM_IMPORT_ERROR_CODES.SKILL_MIXED_NOT_ALLOWED
				| typeof EXAM_IMPORT_ERROR_CODES.TOO_MANY_PARTS
				| typeof EXAM_IMPORT_ERROR_CODES.INVALID_DRAFT;
			error: string;
			partIndex?: number;
			questionIndex?: number;
			maxParts?: number;
	  };

/** True khi mọi đáp án đều là nhãn hợp lệ của dạng `type`. */
function fitsAnswerLabels(type: string, answers: readonly string[]): boolean {
	const kind = answerKindByType[type];
	if (!kind || answers.length === 0) return false;
	const labels: readonly string[] = ASSIGNMENT_ANSWER_CHOICES[kind];
	return answers.every((answer) => labels.includes(answer));
}

/** True khi đáp án trông như nhãn La Mã hoặc chữ cái của một danh sách. */
function isListLabel(kind: "roman" | "letter", answer: string): boolean {
	const normalized =
		kind === "roman" ? answer.toLowerCase() : answer.toUpperCase();
	return extendedAnswerChoices(kind).includes(normalized);
}

type DraftPart = ExtractedExamDraft["parts"][number];

function recognisedType(
	question: DraftPart["questions"][number],
	allowedTypes: readonly string[],
): string | undefined {
	const raw = question.type?.trim();
	const type = raw ? (QUESTION_TYPE_ALIASES[raw] ?? raw) : undefined;
	return type && allowedTypes.includes(type) ? type : undefined;
}

function firstRecognisedType(
	part: DraftPart | undefined,
	allowedTypes: readonly string[],
): string | undefined {
	return part?.questions
		.map((question) => recognisedType(question, allowedTypes))
		.find((type) => type !== undefined);
}

function trimmedAnswers(part: DraftPart | undefined): string[] {
	return part?.questions.map((q) => (q.answer ?? "").trim()) ?? [];
}

/**
 * Xuất bản bản nháp `ExtractedExamDraft` của một job nhập đề vào Ngân hàng đề
 * (`assignment_prompt[]` + `assignment_test` + `assignment_test_part[]`) trong
 * 1 `db.batch` nguyên tử (TOS-26 #472).
 */
export async function publishExamImportToBank(
	db: Db,
	input: {
		job: typeof examImportJob.$inferSelect;
		orgId: string;
		draft: ExtractedExamDraft;
		reviewConfirmed: boolean;
	},
): Promise<PublishToBankResult> {
	const { job, orgId, reviewConfirmed } = input;
	const existingDraft = parseStoredDraft(job.draftJson);
	const mergedDraft = mergeReviewedDraft(existingDraft, input.draft);

	// 1. Cổng xác nhận 2 lớp (D3): nếu bản nháp hiện tại HOẶC bản nháp gốc trong
	// DB có câu `needsReview` mà client chưa tích `reviewConfirmed` → chặn 422.
	const reviewCount = Math.max(
		countNeedsReviewQuestions(mergedDraft),
		countNeedsReviewQuestions(existingDraft),
	);
	if (reviewCount > 0 && !reviewConfirmed) {
		return {
			ok: false,
			status: 422,
			code: EXAM_IMPORT_ERROR_CODES.REVIEW_CONFIRMATION_REQUIRED,
			error: "review confirmation required before publishing",
		};
	}

	// 2. Kiểm tra kỹ năng & số slot theo ASSIGNMENT_TEST_PRESETS (D5).
	if (mergedDraft.skill === "mixed") {
		return {
			ok: false,
			status: 422,
			code: EXAM_IMPORT_ERROR_CODES.SKILL_MIXED_NOT_ALLOWED,
			error: "skill must be selected before publishing",
		};
	}
	const skill = mergedDraft.skill as AssignmentSkill;
	const preset = ASSIGNMENT_TEST_PRESETS[skill];
	if (mergedDraft.parts.length > preset.slots.length) {
		return {
			ok: false,
			status: 422,
			code: EXAM_IMPORT_ERROR_CODES.TOO_MANY_PARTS,
			error: `skill ${skill} supports at most ${preset.slots.length} parts`,
			maxParts: preset.slots.length,
		};
	}

	// 3. Idempotency check (D6): nếu job đã có `publishedTestId` và bộ đề đó còn
	// tồn tại trong org:
	// - Nếu bản nháp gửi lên không đổi so với DB (retry thuần) → trả ngay `testId` cũ.
	// - Nếu người dùng mở lại bản nháp cũ (TOS-25) và sửa nội dung → tiếp tục
	//   validate ở Bước 4 rồi cập nhật `draft_json` + đồng bộ lại `assignment_test`
	//   & `assignment_prompt[]` của chính `existingTest.id` (không nhân bản bộ đề).
	let existingTest: { id: string; status: string } | null = null;
	if (job.publishedTestId) {
		const [foundTest] = await db
			.select({
				id: assignmentTest.id,
				status: assignmentTest.status,
			})
			.from(assignmentTest)
			.where(
				and(
					eq(assignmentTest.id, job.publishedTestId),
					eq(assignmentTest.orgId, orgId),
				),
			)
			.limit(1);
		if (foundTest) {
			if (
				existingDraft &&
				JSON.stringify(mergedDraft) === JSON.stringify(existingDraft)
			) {
				return {
					ok: true,
					testId: foundTest.id,
					status: foundTest.status === "draft" ? "draft" : "ready",
				};
			}
			existingTest = foundTest;
		}
	}

	const promptIdFor = (slotPart: string) =>
		`prompt-import-${job.id}-${slotPart}`;
	// Đăng lại không được làm mất dạng đề và bank giáo viên đã chỉnh trong app.
	const storedPrompts = new Map(
		existingTest
			? (
					await db
						.select({
							id: assignmentPrompt.id,
							type: assignmentPrompt.type,
							optionBank: assignmentPrompt.optionBank,
							status: assignmentPrompt.status,
						})
						.from(assignmentPrompt)
						.where(
							and(
								eq(assignmentPrompt.orgId, orgId),
								inArray(
									assignmentPrompt.id,
									preset.slots.map((slot) => promptIdFor(slot.part)),
								),
							),
						)
				).map((row) => [row.id, row])
			: [],
	);

	// 4. Chuẩn hóa & validate từng câu hỏi qua `assignmentQuestionSchema` (D4).
	const mappedParts: Array<{
		slotPart: string;
		slotLabel: string;
		promptType: string;
		unlistedLabels: boolean;
		passage: string;
		questions: AssignmentQuestion[];
	}> = [];

	for (const [partIndex, part] of mergedDraft.parts.entries()) {
		const slot = preset.slots[partIndex];
		if (!slot) {
			return {
				ok: false,
				status: 422,
				code: EXAM_IMPORT_ERROR_CODES.TOO_MANY_PARTS,
				error: "part exceeds preset slots",
				partIndex,
			};
		}
		const isWritingOrSpeaking = skill === "writing" || skill === "speaking";
		if (!isWritingOrSpeaking && part.questions.length === 0) {
			return {
				ok: false,
				status: 422,
				code: EXAM_IMPORT_ERROR_CODES.INVALID_DRAFT,
				error: "part must contain at least one question",
				partIndex,
			};
		}
		const allowedTypes = ASSIGNMENT_PART_TYPES[skill]?.types[slot.part] ?? [];
		const importedType = firstRecognisedType(part, allowedTypes);
		const previousPart = existingDraft?.parts[partIndex];
		const answers = trimmedAnswers(part);
		const stored = storedPrompts.get(promptIdFor(slot.part));
		// Bản import không đổi dạng mà đề đang lưu dạng khác nghĩa là giáo viên đã
		// đổi trong app. Đề cũ bị gán nhầm dạng cần bank thì không giữ.
		const keepsStoredType =
			stored !== undefined &&
			allowedTypes.includes(stored.type) &&
			(importedType !== undefined
				? importedType === firstRecognisedType(previousPart, allowedTypes)
				: !isOptionBankable(skill, stored.type) ||
					parseStrictOptionBank(stored.optionBank)?.length !== 0 ||
					fitsAnswerLabels(stored.type, answers));
		// Dạng mặc định phải làm được mà không cần ngân hàng lựa chọn, vì bản
		// import không trích xuất ngân hàng này.
		const promptType =
			(keepsStoredType ? stored.type : undefined) ??
			importedType ??
			(answers.length > 0 &&
			answers.every((answer) => isListLabel("roman", answer))
				? allowedTypes.find((type) => type === "headings")
				: undefined) ??
			allowedTypes.find((type) => !isOptionBankable(skill, type)) ??
			allowedTypes[0] ??
			"tfng";

		// Giáo viên đã duyệt đề dạng trả lời tự do với đúng các đáp án này.
		const approvedAsFreeText =
			keepsStoredType &&
			stored.status === "ready" &&
			answerKindByType[stored.type] === undefined &&
			JSON.stringify(answers) === JSON.stringify(trimmedAnswers(previousPart));
		// Nhãn trỏ tới một danh sách mà bản import không trích xuất được.
		const unlistedLabels =
			!approvedAsFreeText &&
			part.questions.some((question, index) => {
				const answer = answers[index] ?? "";
				return (
					!question.opts?.length &&
					recognisedType(question, allowedTypes) === undefined &&
					(isListLabel("roman", answer) || isListLabel("letter", answer)) &&
					!fitsAnswerLabels(promptType, [answer])
				);
			});

		const mappedQuestions: AssignmentQuestion[] = [];
		for (const [questionIndex, q] of part.questions.entries()) {
			const stem = q.stem.trim();
			const rawAnswer = (q.answer ?? "").trim();
			const rawOpts =
				q.opts && q.opts.length > 0 ? q.opts.map((opt) => opt.trim()) : null;
			if (
				!stem ||
				(!isWritingOrSpeaking && !rawAnswer) ||
				(rawOpts !== null && rawOpts.length < 2)
			) {
				return {
					ok: false,
					status: 422,
					code: EXAM_IMPORT_ERROR_CODES.INVALID_DRAFT,
					error: "invalid question in draft",
					partIndex,
					questionIndex,
				};
			}
			const rawType = q.type?.trim()
				? (QUESTION_TYPE_ALIASES[q.type.trim()] ?? q.type.trim())
				: null;
			const normalizedType =
				rawType && allowedTypes.includes(rawType) ? rawType : null;
			const matchedOptIndex =
				rawOpts !== null
					? rawOpts.findIndex(
							(opt) => opt.toLowerCase() === rawAnswer.toLowerCase(),
						)
					: -1;
			const isMcqLike =
				rawType === "mcq" || rawType === "mcq1" || rawType === "mcq3";
			const finalAnswer =
				isMcqLike && matchedOptIndex >= 0 && normalizedType === rawType
					? String.fromCharCode(65 + matchedOptIndex)
					: rawAnswer;
			const alts =
				matchedOptIndex >= 0
					? finalAnswer === rawAnswer
						? String.fromCharCode(65 + matchedOptIndex)
						: rawAnswer
					: "";

			const candidate = {
				stem,
				opts: rawOpts,
				answer: finalAnswer,
				alts,
				// Câu mang dạng cũ của bản import thì theo dạng giáo viên đã đổi.
				type:
					normalizedType === importedType && promptType !== importedType
						? null
						: normalizedType,
				...(q.explanation !== undefined &&
				q.explanation !== null &&
				q.explanation.trim().length > 0
					? { explanation: q.explanation.trim() }
					: {}),
			};
			const parsedQ = assignmentQuestionSchema.safeParse(candidate);
			if (!parsedQ.success) {
				return {
					ok: false,
					status: 422,
					code: EXAM_IMPORT_ERROR_CODES.INVALID_DRAFT,
					error: "invalid question in draft",
					partIndex,
					questionIndex,
				};
			}
			mappedQuestions.push({
				...parsedQ.data,
				opts: parsedQ.data.opts ?? null,
				type: parsedQ.data.type ?? null,
				pin: parsedQ.data.pin ?? null,
			});
		}

		mappedParts.push({
			slotPart: slot.part,
			slotLabel: slot.label,
			promptType,
			unlistedLabels,
			passage: (part.passage ?? "").trim(),
			questions: mappedQuestions,
		});
	}

	// 5. Thực thi batch INSERT/UPSERT prompts + test + test_parts + UPDATE job.
	// Dùng ID tất định theo `job.id` ở lần xuất bản đầu tiên (hoặc cập nhật tại chỗ
	// `existingTest.id` khi người dùng mở lại bản nháp cũ qua TOS-25) để chống
	// TOCTOU và không bao giờ nhân bản bộ đề.
	const isFirstPublish = !job.publishedTestId;
	const testId =
		existingTest?.id ??
		(isFirstPublish ? `test-import-${job.id}` : crypto.randomUUID());
	const missesOptionBank = (part: (typeof mappedParts)[number]) =>
		part.unlistedLabels ||
		(optionBankKindFor(
			skill,
			part.promptType,
			part.questions.map((question) => question.type),
		) !== undefined &&
			!isCompleteOptionBank({
				skill,
				type: part.promptType,
				questions: part.questions,
				optionBank:
					parseStrictOptionBank(
						storedPrompts.get(promptIdFor(part.slotPart))?.optionBank ?? "[]",
					) ?? [],
			}));
	const targetStatus: "ready" | "draft" =
		skill === "listening" || mappedParts.some(missesOptionBank)
			? "draft"
			: "ready";
	const sourceLabel = `AI import: ${job.fileName}`.slice(0, 200);
	const timeLimitSeconds =
		mergedDraft.timeLimitMinutes != null
			? mergedDraft.timeLimitMinutes * 60
			: null;

	const statements: BatchItem<"sqlite">[] = [];
	const promptIds: string[] = [];

	if (existingTest) {
		statements.push(
			db
				.delete(assignmentTestPart)
				.where(eq(assignmentTestPart.testId, testId)),
		);
	}

	for (const mappedPart of mappedParts) {
		const promptId =
			existingTest || isFirstPublish
				? promptIdFor(mappedPart.slotPart)
				: crypto.randomUUID();
		promptIds.push(promptId);

		const partTitle =
			mappedParts.length === 1
				? mergedDraft.title
				: `${mergedDraft.title} — ${mappedPart.slotLabel}`.slice(0, 200);
		const isWritingOrSpeaking = skill === "writing" || skill === "speaking";
		const promptValues = {
			id: promptId,
			orgId,
			task: skill === "writing" ? mappedPart.slotPart : "task2",
			genre: skill === "writing" ? mappedPart.promptType : "",
			skill,
			part: mappedPart.slotPart,
			type: mappedPart.promptType,
			title: partTitle,
			band: "7.0",
			source: sourceLabel,
			prompt: isWritingOrSpeaking ? mappedPart.passage : "",
			intro: "",
			passage: isWritingOrSpeaking ? "" : mappedPart.passage,
			transcript: "",
			cueTopic:
				skill === "speaking" && mappedPart.slotPart === "part2"
					? mergedDraft.title
					: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			questions: JSON.stringify(
				isWritingOrSpeaking ? [] : mappedPart.questions,
			),
			optionBank: "[]",
			note: "",
			status:
				skill === "listening" || missesOptionBank(mappedPart)
					? "draft"
					: "ready",
		};

		statements.push(
			existingTest
				? db
						.insert(assignmentPrompt)
						.values(promptValues)
						.onConflictDoUpdate({
							target: assignmentPrompt.id,
							set: {
								task: promptValues.task,
								genre: promptValues.genre,
								skill: promptValues.skill,
								part: promptValues.part,
								type: promptValues.type,
								title: promptValues.title,
								source: promptValues.source,
								prompt: promptValues.prompt,
								passage: promptValues.passage,
								cueTopic: promptValues.cueTopic,
								questions: promptValues.questions,
								status: promptValues.status,
							},
						})
				: db.insert(assignmentPrompt).values(promptValues),
		);
	}

	statements.push(
		existingTest
			? db
					.update(assignmentTest)
					.set({
						title: mergedDraft.title,
						skill,
						timeLimitSeconds,
						status: targetStatus,
						updatedAt: new Date(),
					})
					.where(
						and(eq(assignmentTest.id, testId), eq(assignmentTest.orgId, orgId)),
					)
			: db.insert(assignmentTest).values({
					id: testId,
					orgId,
					title: mergedDraft.title,
					description: null,
					skill,
					timeLimitSeconds,
					collection: null,
					testGroup: null,
					status: targetStatus,
				}),
	);

	for (const [idx, mappedPart] of mappedParts.entries()) {
		const partId =
			existingTest || isFirstPublish
				? `test-part-import-${job.id}-${mappedPart.slotPart}`
				: crypto.randomUUID();
		statements.push(
			db.insert(assignmentTestPart).values({
				id: partId,
				testId,
				promptId: promptIds[idx] as string,
				part: mappedPart.slotPart,
				position: idx,
				qStartOverride: null,
			}),
		);
	}

	statements.push(
		db
			.update(examImportJob)
			.set({
				draftJson: JSON.stringify(mergedDraft),
				publishedTestId: testId,
				updatedAt: new Date(),
			})
			.where(and(eq(examImportJob.id, job.id), eq(examImportJob.orgId, orgId))),
	);

	try {
		const [first, ...rest] = statements;
		if (first) {
			await db.batch([first, ...rest]);
		}
	} catch (error) {
		// Nếu 2 request publish song song đụng PK/unique constraint, đọc lại
		// `publishedTestId` của request thắng cuộc để trả idempotent.
		const [refreshed] = await db
			.select({ publishedTestId: examImportJob.publishedTestId })
			.from(examImportJob)
			.where(and(eq(examImportJob.id, job.id), eq(examImportJob.orgId, orgId)))
			.limit(1);
		if (refreshed?.publishedTestId) {
			const [winnerTest] = await db
				.select({
					id: assignmentTest.id,
					status: assignmentTest.status,
				})
				.from(assignmentTest)
				.where(
					and(
						eq(assignmentTest.id, refreshed.publishedTestId),
						eq(assignmentTest.orgId, orgId),
					),
				)
				.limit(1);
			if (winnerTest) {
				return {
					ok: true,
					testId: winnerTest.id,
					status: winnerTest.status === "draft" ? "draft" : "ready",
				};
			}
		}
		throw error;
	}

	return {
		ok: true,
		testId,
		status: targetStatus,
	};
}
