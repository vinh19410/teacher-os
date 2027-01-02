import {
	ASSIGNMENT_ANSWER_CHOICES,
	ASSIGNMENT_OPTION_BANK_MAX,
	ASSIGNMENT_PART_TYPES,
	ASSIGNMENT_PROMPT_ERROR_CODES,
	ASSIGNMENT_TEST_ERROR_CODES,
	ASSIGNMENT_TEST_OTHER_SKILL,
	ASSIGNMENT_TEST_OTHER_SLOTS,
	ASSIGNMENT_TEST_PRESETS,
	type AssignmentPromptCreate,
	type AssignmentPromptUpdate,
	type AssignmentSkill,
	type AssignmentTestCreate,
	type AssignmentTestPartsSavedResponse,
	type AssignmentTestPartsSet,
	type AssignmentTestUpdate,
	allowsOptionBankReuse,
	answerKindByType,
	assignmentQuestionSchema,
	CLASS_SCOPE_FORBIDDEN_CODE,
	type CreatedResponse,
	effectiveAnswerChoices,
	isImageBasedType,
	isManagedAssignmentAudioKey,
	type KernelAssignmentPromptRow,
	type KernelAssignmentTestPartRow,
	type KernelAssignmentTestRow,
	mcqOptionsIssue,
	optionBankKindFor,
	otherPartImageIssue,
	otherTypeOptionsIssue,
	type PrivatePromptRef,
} from "@teacher-os/api/contracts";
import {
	CLASSIFY_COLUMN_MAX,
	CLASSIFY_COLUMN_MIN,
	CLASSIFY_EXAMPLE_MAX,
	CLASSIFY_TITLE_MAX,
	CLASSIFY_TYPE,
	hasLeadingEmptyClassifyTitle,
	normalizeClassifyColumnTitle,
	parseClassifyColumn,
	validateClassifyAlts,
} from "@teacher-os/api/lib/classify";
import { isAutoGradableSkill } from "@teacher-os/api/lib/ielts-band";
import { CLOZE_MARKER_SOURCE } from "@teacher-os/api/lib/infer-question-types";
import {
	isCompleteOptionBank,
	parseStrictOptionBank,
} from "@teacher-os/api/lib/option-bank";
import { readShadowingTiming } from "@teacher-os/api/lib/shadowing";
import {
	isLibrarySkill,
	librarySkillTypes,
} from "@teacher-os/api/library-contracts";
import { isEmptyRichText } from "@teacher-os/api/rich-text";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import {
	assignmentTest,
	assignmentTestPart,
} from "@teacher-os/db/schema/assignment-test";
import { classAssignment } from "@teacher-os/db/schema/class-assignment";
import { promptOwner } from "@teacher-os/db/schema/prompt-owner";
import { quizAttempt } from "@teacher-os/db/schema/quiz-attempt";
import { studyPack, studyPackItem } from "@teacher-os/db/schema/study-pack";
import {
	and,
	asc,
	count,
	desc,
	eq,
	inArray,
	isNull,
	notLike,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { z } from "zod";
import type { Db } from "../../app";
import { containsText } from "../../lib/contains-text";
import type { MediaStore } from "../../lib/media-store";
import {
	parseOptionBank,
	parseQuestions,
	parseWordBank,
} from "../../routes/snapshot";
import {
	type ClassScope,
	hasUnreadablePrompt,
	idListSql,
	isBankTestSql,
} from "../access/class-scope";
import {
	contentOwnerInserts,
	deletedContentOwnerCleanup,
	type NewContentOwner,
} from "../access/content-ownership";
import {
	findPrivatePrompts,
	hasPrivatePromptSql,
	type PromptCopyOwner,
	planPrivatePromptCopies,
	privatePromptsFailure,
	promptCopyId,
	promptCopyInserts,
	withPromptCopies,
} from "../access/private-prompts";
import {
	locateAssignmentAudioKey,
	mediaObjectExists,
} from "./assignment-audio-key";

const promptQuestionsSchema = z.array(assignmentQuestionSchema);

export interface AssignmentPromptMediaDeps {
	getLibraryAudioStore?: () => MediaStore | undefined;
	runInBackground?: (promise: Promise<unknown>) => void;
}

export type AssignmentServiceFailure = {
	ok: false;
	status: 400 | 403 | 404 | 409 | 500 | 503;
	error: string;
	code?: string;
	question?: number;
	/** Đề riêng cần chia sẻ trước, đi cùng `PRIVATE_PROMPTS_CODE`. */
	privatePrompts?: PrivatePromptRef[];
};

export type AssignmentServiceSuccess<T> = { ok: true; data: T };

export type AssignmentServiceResult<T> =
	| AssignmentServiceSuccess<T>
	| AssignmentServiceFailure;

export interface AssignmentPromptDetail extends KernelAssignmentPromptRow {
	isContentLocked: boolean;
	isWritingLocked: boolean;
	hasLibraryRef: boolean;
}

export interface AssignmentPromptSummary {
	id: string;
	title: string;
	skill: string;
	part: string;
	type: string;
	band: string;
	level: string;
	source: string;
	status: string;
	questionCount: number;
	hasWritingSection: boolean;
	hasAudio: boolean;
	hasImage: boolean;
	createdAt: string;
}

export interface AssignmentTestPartDetail extends KernelAssignmentTestPartRow {
	promptTitle: string;
	promptType: string;
	promptStatus: string;
	promptBand: string;
}

export interface AssignmentTestDetail
	extends Omit<KernelAssignmentTestRow, "parts"> {
	parts: AssignmentTestPartDetail[];
	isPartsLocked: boolean;
}

export interface AssignmentTestSummary {
	id: string;
	title: string;
	description: string | null;
	skill: string;
	timeLimitSeconds: number | null;
	collection: string | null;
	testGroup: string | null;
	status: string;
	partCount: number;
	slotsTotal: number;
	slotsFilled: string[];
}

export function scheduleUnreferencedAudioCleanup(
	db: Db,
	oldAudioKey: string | null | undefined,
	deps?: AssignmentPromptMediaDeps,
): void {
	const trimmed = oldAudioKey?.trim() ?? "";
	if (!isManagedAssignmentAudioKey(trimmed)) return;
	const store = deps?.getLibraryAudioStore?.();
	if (!store) return;

	const task = async () => {
		const refs = await db
			.select({ id: assignmentPrompt.id })
			.from(assignmentPrompt)
			.where(sql`TRIM(COALESCE(${assignmentPrompt.audioKey}, '')) = ${trimmed}`)
			.limit(1);
		if (refs.length === 0) {
			await store.delete(trimmed);
		}
	};

	const job = task().catch(() => undefined);
	if (deps?.runInBackground) {
		deps.runInBackground(job);
	}
}

function mapPromptRow(row: {
	id: string;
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
	audioKey?: string | null;
	youtubeId?: string | null;
	imageUrl: string;
	questions: string;
	optionBank: string;
	wordBank?: string;
	note: string;
	status: string;
	writingPart: string | null;
	writingType: string | null;
	writingPrompt: string;
	createdAt: Date;
}): KernelAssignmentPromptRow {
	return {
		id: row.id,
		task: row.task,
		genre: row.genre,
		skill: row.skill,
		part: row.part,
		type: row.type,
		title: row.title,
		band: row.band,
		level: typeof row.level === "string" ? row.level : "",
		source: row.source,
		prompt: row.prompt,
		intro: row.intro,
		passage: row.passage,
		transcript: row.transcript,
		cueTopic: row.cueTopic,
		cuePoints: row.cuePoints,
		audioName: row.audioName,
		audioUrl: typeof row.audioUrl === "string" ? row.audioUrl : "",
		hasAudio: Boolean(row.audioKey?.trim() || row.audioUrl.trim()),
		...(row.youtubeId ? { youtubeId: row.youtubeId } : {}),
		imageUrl: typeof row.imageUrl === "string" ? row.imageUrl : "",
		questions: parseQuestions(row.questions, row.id),
		optionBank: parseOptionBank(row.optionBank, row.id),
		wordBank: parseWordBank(row.wordBank, row.id),
		note: row.note,
		status: row.status,
		writing: row.writingPart
			? {
					part: row.writingPart,
					type: row.writingType ?? "",
					prompt: row.writingPrompt ?? "",
				}
			: null,
		createdAt: row.createdAt.toISOString(),
	};
}

async function hasPromptContentAttempt(
	db: Db,
	orgId: string,
	promptId: string,
): Promise<boolean> {
	const [attempt] = await db
		.select({ id: quizAttempt.id })
		.from(quizAttempt)
		.leftJoin(classAssignment, eq(quizAttempt.assignmentId, classAssignment.id))
		.leftJoin(assignmentTest, eq(quizAttempt.testId, assignmentTest.id))
		.leftJoin(
			assignmentTestPart,
			eq(assignmentTestPart.testId, assignmentTest.id),
		)
		.where(
			and(
				eq(quizAttempt.orgId, orgId),
				or(
					eq(classAssignment.promptId, promptId),
					eq(assignmentTestPart.promptId, promptId),
				),
			),
		)
		.limit(1);
	return Boolean(attempt);
}

async function isPromptWritingSectionLocked(
	db: Db,
	orgId: string,
	promptId: string,
	checkInTestAndPack: boolean,
): Promise<boolean> {
	const [assigned, inTest, inPack] = await Promise.all([
		db
			.select({ id: classAssignment.id })
			.from(classAssignment)
			.where(
				and(
					eq(classAssignment.promptId, promptId),
					eq(classAssignment.orgId, orgId),
				),
			)
			.limit(1),
		checkInTestAndPack
			? db
					.select({ id: assignmentTestPart.id })
					.from(assignmentTestPart)
					.innerJoin(
						assignmentTest,
						and(
							eq(assignmentTest.id, assignmentTestPart.testId),
							eq(assignmentTest.orgId, orgId),
						),
					)
					.where(eq(assignmentTestPart.promptId, promptId))
					.limit(1)
			: Promise.resolve([]),
		checkInTestAndPack
			? db
					.select({ id: studyPackItem.id })
					.from(studyPackItem)
					.innerJoin(
						studyPack,
						and(
							eq(studyPack.id, studyPackItem.packId),
							eq(studyPack.orgId, orgId),
						),
					)
					.where(
						and(
							eq(studyPackItem.sourceKind, "org_prompt"),
							eq(studyPackItem.sourceId, promptId),
						),
					)
					.limit(1)
			: Promise.resolve([]),
	]);
	return assigned.length > 0 || inTest.length > 0 || inPack.length > 0;
}

export async function createAssignmentPrompt(
	db: Db,
	orgId: string,
	data: AssignmentPromptCreate,
	deps?: AssignmentPromptMediaDeps,
	owner?: NewContentOwner | null,
): Promise<AssignmentServiceResult<{ id: string }>> {
	let audioKey: string | null = null;
	let audioUrl = data.audioUrl ?? "";
	let audioName = data.audioName;

	if (data.audioFileId) {
		if (data.skill !== "listening") {
			return {
				ok: false,
				status: 400,
				error: "audioFileId only applies to listening prompts",
				code: ASSIGNMENT_PROMPT_ERROR_CODES.INVALID_AUDIO_FILE,
			};
		}
		const store = deps?.getLibraryAudioStore?.();
		if (!store) {
			return {
				ok: false,
				status: 503,
				error: "audio storage unavailable",
				code: ASSIGNMENT_PROMPT_ERROR_CODES.AUDIO_STORAGE_UNAVAILABLE,
			};
		}
		const key = await locateAssignmentAudioKey(
			db,
			store,
			orgId,
			data.audioFileId,
		);
		if (!(await mediaObjectExists(store, key))) {
			return {
				ok: false,
				status: 400,
				error: "audio file not found",
				code: ASSIGNMENT_PROMPT_ERROR_CODES.INVALID_AUDIO_FILE,
			};
		}
		audioKey = key;
		audioUrl = "";
		audioName = data.audioName.trim() || data.audioFileId;
	} else if (data.copyAudioFromPromptId) {
		if (data.skill !== "listening") {
			return {
				ok: false,
				status: 400,
				error: "copyAudioFromPromptId only applies to listening prompts",
				code: ASSIGNMENT_PROMPT_ERROR_CODES.INVALID_AUDIO_FILE,
			};
		}
		const [source] = await db
			.select({
				audioKey: assignmentPrompt.audioKey,
				audioUrl: assignmentPrompt.audioUrl,
				audioName: assignmentPrompt.audioName,
			})
			.from(assignmentPrompt)
			.where(
				and(
					eq(assignmentPrompt.id, data.copyAudioFromPromptId),
					eq(assignmentPrompt.orgId, orgId),
					eq(assignmentPrompt.skill, "listening"),
				),
			)
			.limit(1);
		if (!source) {
			return {
				ok: false,
				status: 400,
				error: "source audio prompt not found",
				code: ASSIGNMENT_PROMPT_ERROR_CODES.INVALID_AUDIO_FILE,
			};
		}
		const srcKey = source.audioKey?.trim() || null;
		const srcUrl = source.audioUrl?.trim() || "";
		if (!srcKey && !srcUrl && data.status === "ready") {
			return {
				ok: false,
				status: 400,
				error: "audio required when ready",
				code: ASSIGNMENT_PROMPT_ERROR_CODES.INVALID_AUDIO_FILE,
			};
		}
		audioKey = srcKey;
		audioUrl = srcUrl;
		audioName = source.audioName.trim() || data.audioName.trim();
	}

	const promptId = crypto.randomUUID();
	const insertPrompt = db
		.insert(assignmentPrompt)
		.values({
			id: promptId,
			orgId,
			task: data.skill === "writing" ? data.part : "task2",
			genre: data.skill === "writing" ? data.type : "",
			skill: data.skill,
			part: data.part,
			type: data.type,
			title: data.title,
			band: data.band,
			level: data.level ?? "",
			source: data.source,
			prompt: data.prompt,
			intro: data.intro,
			passage: data.passage,
			transcript: data.transcript,
			cueTopic: data.cueTopic,
			cuePoints: data.cuePoints,
			audioName,
			audioUrl,
			audioKey,
			imageUrl: data.imageUrl,
			questions: JSON.stringify(data.questions),
			optionBank: JSON.stringify(data.optionBank),
			wordBank:
				data.skill === "speaking" ? JSON.stringify(data.wordBank ?? []) : "[]",
			note: data.note,
			status: data.status,
			writingPart: data.writing?.part ?? null,
			writingType: data.writing?.type ?? null,
			writingPrompt: data.writing?.prompt ?? "",
		})
		.returning({ id: assignmentPrompt.id });
	const [[created]] = await db.batch([
		insertPrompt,
		...contentOwnerInserts(db, orgId, "prompt", promptId, owner),
	]);
	if (!created) {
		return { ok: false, status: 500, error: "prompt write conflict" };
	}
	return { ok: true, data: created };
}

function validatePromptOptionBank(params: {
	skill: string;
	effectiveType: string;
	effectiveStatus: string;
	rowStatus: string;
	effectiveQuestions: readonly z.infer<typeof assignmentQuestionSchema>[];
	effectiveOptionBank: readonly string[] | null;
	optionBankProvided: boolean;
	questionsProvided: boolean;
	typeProvided: boolean;
}): AssignmentServiceFailure | null {
	const bankKind = optionBankKindFor(
		params.skill,
		params.effectiveType,
		params.effectiveQuestions.map((question) => question.type),
	);
	if (!bankKind) {
		if (
			(params.effectiveOptionBank === null ||
				params.effectiveOptionBank.length > 0) &&
			(params.optionBankProvided ||
				params.typeProvided ||
				params.questionsProvided ||
				(params.effectiveStatus === "ready" && params.rowStatus !== "ready"))
		) {
			return {
				ok: false,
				status: 400,
				error: "optionBank only applies to bankable matching types",
			};
		}
		return null;
	}
	if (
		params.effectiveStatus === "ready" &&
		(params.rowStatus !== "ready" ||
			params.optionBankProvided ||
			params.questionsProvided ||
			params.typeProvided)
	) {
		const bankQuestions = params.effectiveQuestions
			.map((question, index) => ({ question, index }))
			.filter(
				({ question }) =>
					answerKindByType[question.type ?? params.effectiveType] === bankKind,
			);
		const reuseAllowed =
			bankQuestions.length > 0 &&
			bankQuestions.every(({ question }) =>
				allowsOptionBankReuse(question.type ?? params.effectiveType),
			);
		if (
			params.effectiveOptionBank === null ||
			params.effectiveOptionBank.length < CLASSIFY_COLUMN_MIN ||
			params.effectiveOptionBank.length > ASSIGNMENT_OPTION_BANK_MAX ||
			(!reuseAllowed &&
				params.effectiveOptionBank.length < bankQuestions.length)
		) {
			return {
				ok: false,
				status: 400,
				error: reuseAllowed
					? `bank must have ${CLASSIFY_COLUMN_MIN}–${ASSIGNMENT_OPTION_BANK_MAX} items`
					: `bank must have ${CLASSIFY_COLUMN_MIN}–${ASSIGNMENT_OPTION_BANK_MAX} items and cover every bankable question`,
			};
		}
		if (!reuseAllowed && bankQuestions.length > ASSIGNMENT_OPTION_BANK_MAX) {
			return {
				ok: false,
				status: 400,
				error: `bankable types allow at most ${ASSIGNMENT_OPTION_BANK_MAX} questions`,
			};
		}
		const labels = ASSIGNMENT_ANSWER_CHOICES[bankKind];
		const used = new Set<string>();
		for (const { question, index } of bankQuestions) {
			const labelIndex = labels.indexOf(question.answer as never);
			if (labelIndex < 0 || labelIndex >= params.effectiveOptionBank.length) {
				return {
					ok: false,
					status: 400,
					error: "answer must be a label inside the option bank",
					question: index,
				};
			}
			if ((question.type ?? params.effectiveType) === "sentend") {
				if (used.has(question.answer)) {
					return {
						ok: false,
						status: 400,
						error: "duplicate answer — each option is used once",
						question: index,
					};
				}
				used.add(question.answer);
			}
		}
	}
	return null;
}

export async function updateAssignmentPrompt(
	db: Db,
	orgId: string,
	promptId: string,
	data: AssignmentPromptUpdate,
	deps?: AssignmentPromptMediaDeps,
): Promise<AssignmentServiceResult<CreatedResponse>> {
	const definedKeys = (
		Object.keys(data) as Array<keyof AssignmentPromptUpdate>
	).filter((key) => data[key] !== undefined);
	const isStatusOnly = definedKeys.length === 1 && definedKeys[0] === "status";
	const isDemoPrompt = promptId.startsWith("demo-prompt:");

	if (isStatusOnly && data.status === "draft") {
		const [fastRow] = await db
			.select({
				skill: assignmentPrompt.skill,
				part: assignmentPrompt.part,
				type: assignmentPrompt.type,
				status: assignmentPrompt.status,
				libraryRef: assignmentPrompt.libraryRef,
			})
			.from(assignmentPrompt)
			.where(
				and(
					eq(assignmentPrompt.id, promptId),
					eq(assignmentPrompt.orgId, orgId),
				),
			)
			.limit(1);
		if (!fastRow) {
			return { ok: false, status: 404, error: "prompt not found" };
		}
		const slotTypes =
			ASSIGNMENT_PART_TYPES[fastRow.skill as AssignmentSkill]?.types[
				fastRow.part
			] ?? [];
		const isLibraryClone = (fastRow.libraryRef ?? "").trim().length > 0;
		const partTypes =
			isLibraryClone && isLibrarySkill(fastRow.skill)
				? [...new Set([...slotTypes, ...librarySkillTypes(fastRow.skill)])]
				: slotTypes;
		if (fastRow.skill === "writing") {
			if (fastRow.type && !partTypes.includes(fastRow.type)) {
				return { ok: false, status: 400, error: "invalid type" };
			}
		} else if (!fastRow.type || !partTypes.includes(fastRow.type)) {
			return { ok: false, status: 400, error: "invalid type" };
		}
		if (fastRow.status !== "draft") {
			const updated = await db
				.update(assignmentPrompt)
				.set({ status: "draft" })
				.where(
					and(
						eq(assignmentPrompt.id, promptId),
						eq(assignmentPrompt.orgId, orgId),
					),
				)
				.returning({ id: assignmentPrompt.id });
			if (!updated[0]) {
				return { ok: false, status: 404, error: "prompt not found" };
			}
		}
		return {
			ok: true,
			data:
				!isLibraryClone && !isDemoPrompt
					? {
							id: promptId,
							patch: { kind: "prompt-status", id: promptId, status: "draft" },
						}
					: { id: promptId },
		};
	}

	const [row] = await db
		.select({
			skill: assignmentPrompt.skill,
			part: assignmentPrompt.part,
			type: assignmentPrompt.type,
			genre: assignmentPrompt.genre,
			title: assignmentPrompt.title,
			status: assignmentPrompt.status,
			prompt: assignmentPrompt.prompt,
			intro: assignmentPrompt.intro,
			passage: assignmentPrompt.passage,
			transcript: assignmentPrompt.transcript,
			cueTopic: assignmentPrompt.cueTopic,
			cuePoints: assignmentPrompt.cuePoints,
			audioName: assignmentPrompt.audioName,
			audioUrl: assignmentPrompt.audioUrl,
			audioKey: assignmentPrompt.audioKey,
			imageUrl: assignmentPrompt.imageUrl,
			note: assignmentPrompt.note,
			questions: assignmentPrompt.questions,
			optionBank: assignmentPrompt.optionBank,
			groups: assignmentPrompt.groups,
			wordBank: assignmentPrompt.wordBank,
			writingPart: assignmentPrompt.writingPart,
			writingType: assignmentPrompt.writingType,
			writingPrompt: assignmentPrompt.writingPrompt,
			libraryRef: assignmentPrompt.libraryRef,
		})
		.from(assignmentPrompt)
		.where(
			and(eq(assignmentPrompt.id, promptId), eq(assignmentPrompt.orgId, orgId)),
		);
	if (!row) {
		return { ok: false, status: 404, error: "prompt not found" };
	}

	const slotTypes =
		ASSIGNMENT_PART_TYPES[row.skill as AssignmentSkill]?.types[row.part] ?? [];
	const partTypes =
		(row.libraryRef ?? "").trim().length > 0 && isLibrarySkill(row.skill)
			? [...new Set([...slotTypes, ...librarySkillTypes(row.skill)])]
			: slotTypes;
	const effectiveStatus = data.status ?? row.status;
	const effectiveType = data.type !== undefined ? data.type : row.type;
	const isLibraryClone = (row.libraryRef ?? "").trim().length > 0;
	if (effectiveStatus === "ready") {
		if (!effectiveType || !partTypes.includes(effectiveType)) {
			return { ok: false, status: 400, error: "invalid type" };
		}
	} else if (row.skill === "writing") {
		if (effectiveType && !partTypes.includes(effectiveType)) {
			return { ok: false, status: 400, error: "invalid type" };
		}
	} else if (!effectiveType || !partTypes.includes(effectiveType)) {
		return { ok: false, status: 400, error: "invalid type" };
	}

	const storedQuestions = (() => {
		try {
			const parsedJson: unknown = row.questions
				? JSON.parse(row.questions)
				: [];
			const parsed = promptQuestionsSchema.safeParse(parsedJson);
			return parsed.success ? parsed.data : [];
		} catch {
			return [];
		}
	})();
	const effectiveQuestions = data.questions ?? storedQuestions;
	const effectiveOptionBank =
		data.optionBank !== undefined
			? data.optionBank
			: parseStrictOptionBank(row.optionBank);

	if (
		!isLibraryClone &&
		(data.questions !== undefined || data.type !== undefined)
	) {
		for (const [index, question] of effectiveQuestions.entries()) {
			if (effectiveType === CLASSIFY_TYPE) {
				if (question.type && question.type !== CLASSIFY_TYPE) {
					return {
						ok: false,
						status: 400,
						error: "classify prompts cannot mix with other question types",
						question: index,
					};
				}
			} else if (question.type === CLASSIFY_TYPE) {
				return {
					ok: false,
					status: 400,
					error: "classify questions require prompt type classify",
					question: index,
				};
			}
		}
	}

	if (
		effectiveType === CLASSIFY_TYPE &&
		(data.optionBank !== undefined || data.type !== undefined)
	) {
		if (effectiveOptionBank === null) {
			return { ok: false, status: 400, error: "invalid optionBank" };
		}
		if (effectiveOptionBank.length > CLASSIFY_COLUMN_MAX) {
			return {
				ok: false,
				status: 400,
				error: `classify supports at most ${CLASSIFY_COLUMN_MAX} columns`,
			};
		}
		for (const rawCol of effectiveOptionBank) {
			if (hasLeadingEmptyClassifyTitle(rawCol)) {
				return {
					ok: false,
					status: 400,
					error: "column title is required before example",
				};
			}
			const col = parseClassifyColumn(rawCol);
			if (!col.title) {
				return { ok: false, status: 400, error: "column title required" };
			}
			if (col.title.length > CLASSIFY_TITLE_MAX) {
				return {
					ok: false,
					status: 400,
					error: `column title must be at most ${CLASSIFY_TITLE_MAX} characters`,
				};
			}
			if (col.example.length > CLASSIFY_EXAMPLE_MAX) {
				return {
					ok: false,
					status: 400,
					error: `column example must be at most ${CLASSIFY_EXAMPLE_MAX} characters`,
				};
			}
		}
	}

	// Đổi riêng `type` cũng đổi cách hiểu các câu đã lưu, nên phải kiểm lại.
	if (data.questions !== undefined || data.type !== undefined) {
		for (const [index, question] of effectiveQuestions.entries()) {
			const issue =
				otherTypeOptionsIssue(question.type ?? effectiveType, question.opts) ??
				otherPartImageIssue({
					skill: row.skill,
					part: row.part,
					type: effectiveType,
					questionType: question.type,
				});
			if (issue) {
				return { ok: false, status: 400, error: issue, question: index };
			}
		}
	}

	if (data.questions !== undefined) {
		const effectivePromptType = data.type ?? row.type;
		for (const [index, question] of data.questions.entries()) {
			if (question.type && !partTypes.includes(question.type)) {
				return {
					ok: false,
					status: 400,
					error: "invalid question type",
					question: index,
				};
			}
			const kind =
				answerKindByType[question.type ?? effectivePromptType] ?? null;
			if (!kind) continue;
			if (mcqOptionsIssue(kind, question.opts)) {
				return {
					ok: false,
					status: 400,
					error: "invalid mcq options",
					question: index,
				};
			}
			if (
				question.answer &&
				!effectiveAnswerChoices(kind, question.opts).includes(question.answer)
			) {
				return {
					ok: false,
					status: 400,
					error: "invalid answer choice",
					question: index,
				};
			}
		}
	}
	if (
		data.questions?.length &&
		row.skill !== "reading" &&
		row.skill !== "listening" &&
		row.skill !== "grammar" &&
		row.skill !== "vocabulary"
	) {
		return {
			ok: false,
			status: 400,
			error: "questions only apply to reading or listening",
		};
	}
	if (data.audioUrl?.trim() && row.skill !== "listening") {
		return {
			ok: false,
			status: 400,
			error: "audioUrl only applies to listening prompts",
		};
	}
	if (data.audioFileId != null && row.skill !== "listening") {
		return {
			ok: false,
			status: 400,
			error: "audioFileId only applies to listening prompts",
			code: ASSIGNMENT_PROMPT_ERROR_CODES.INVALID_AUDIO_FILE,
		};
	}
	if ((data.wordBank?.length ?? 0) > 0 && row.skill !== "speaking") {
		return {
			ok: false,
			status: 400,
			error: "wordBank only applies to speaking prompts",
		};
	}

	let writingChanged = false;
	if (data.writing !== undefined) {
		if (data.writing !== null && !isAutoGradableSkill(row.skill)) {
			return {
				ok: false,
				status: 400,
				error: "writing section only applies to auto-graded skills",
			};
		}
		const nextW = data.writing;
		const curW = row.writingPart
			? {
					part: row.writingPart,
					type: row.writingType ?? "",
					prompt: row.writingPrompt ?? "",
				}
			: null;
		writingChanged =
			nextW === null || curW === null
				? nextW !== curW
				: nextW.part.trim() !== curW.part.trim() ||
					nextW.type.trim() !== curW.type.trim() ||
					nextW.prompt.trim() !== curW.prompt.trim();
		if (writingChanged) {
			const locked = await isPromptWritingSectionLocked(
				db,
				orgId,
				promptId,
				nextW !== null,
			);
			if (locked) {
				return {
					ok: false,
					status: 409,
					error: "writing section locked",
					code: ASSIGNMENT_PROMPT_ERROR_CODES.WRITING_SECTION_LOCKED,
				};
			}
		}
	}

	const currentAudioKey = row.audioKey?.trim() || null;
	const currentAudioUrl = row.audioUrl?.trim() || "";
	const hadRealAudio = Boolean(currentAudioKey || currentAudioUrl);
	const incomingAudioKey =
		typeof data.audioFileId === "string" && data.audioFileId.length > 0
			? await locateAssignmentAudioKey(
					db,
					deps?.getLibraryAudioStore?.(),
					orgId,
					data.audioFileId,
					currentAudioKey,
				)
			: null;
	const isMissingAudioRepair =
		row.skill === "listening" && !hadRealAudio && incomingAudioKey !== null;
	const replacingAudioKeyWithUrl =
		incomingAudioKey === null &&
		data.audioUrl !== undefined &&
		data.audioUrl.trim().length > 0 &&
		currentAudioKey !== null;

	let contentChanged = writingChanged;
	for (const [stored, incoming] of [
		[row.type, data.type],
		[row.prompt, data.prompt],
		[row.intro, data.intro],
		[row.passage, data.passage],
		[row.transcript, data.transcript],
		[row.cueTopic, data.cueTopic],
		[row.cuePoints, data.cuePoints],
		[row.imageUrl, data.imageUrl],
		[row.note, data.note],
	] as const) {
		if (
			incoming !== undefined &&
			(incoming ?? "").trim() !== (stored ?? "").trim()
		) {
			contentChanged = true;
			break;
		}
	}
	const audioUrlChanged =
		data.audioUrl !== undefined && data.audioUrl.trim() !== currentAudioUrl;
	const audioNameChanged =
		data.audioName !== undefined &&
		data.audioName.trim() !== row.audioName.trim();
	const removingAudio = data.audioFileId === null && hadRealAudio;
	const replacingAudio =
		incomingAudioKey !== null && incomingAudioKey !== currentAudioKey;

	if (!contentChanged) {
		if (isMissingAudioRepair) {
			if (audioUrlChanged && (data.audioUrl ?? "").trim().length > 0) {
				contentChanged = true;
			}
		} else if (
			removingAudio ||
			replacingAudio ||
			replacingAudioKeyWithUrl ||
			audioUrlChanged ||
			audioNameChanged
		) {
			contentChanged = true;
		}
	}
	if (!contentChanged && data.questions !== undefined) {
		const normalizeQuestions = (value: unknown) => {
			const parsed = promptQuestionsSchema.safeParse(value);
			if (!parsed.success) return JSON.stringify(value);
			return JSON.stringify(
				parsed.data.map((q) => ({
					stem: q.stem,
					opts: q.opts ?? null,
					answer: q.answer,
					alts: q.alts,
					...(q.type ? { type: q.type } : {}),
					...(q.pin != null ? { pin: { x: q.pin.x, y: q.pin.y } } : {}),
					...(q.explanation !== undefined
						? { explanation: q.explanation }
						: {}),
					...(q.answerSet ? { answerSet: q.answerSet } : {}),
					...(q.translation ? { translation: q.translation } : {}),
					...(readShadowingTiming(q) ?? {}),
				})),
			);
		};
		let storedQuestions: unknown;
		try {
			storedQuestions = row.questions ? JSON.parse(row.questions) : [];
		} catch {
			storedQuestions = [];
		}
		contentChanged =
			normalizeQuestions(storedQuestions) !==
			normalizeQuestions(data.questions);
	}
	if (!contentChanged && data.wordBank !== undefined) {
		contentChanged =
			JSON.stringify(
				parseWordBank(row.wordBank, promptId).map((item) => item.trim()),
			) !== JSON.stringify(data.wordBank.map((item) => item.trim()));
	}
	// Đề cũ có thể thiếu ngân hàng lựa chọn. Bổ sung bank còn trống không đổi
	// câu hỏi hay đáp án, và lượt làm có snapshot NULL đọc bank live, nên được
	// phép dù đã có lượt làm. Bank đã có nội dung thì vẫn khoá.
	let fillsMissingOptionBank = false;
	if (!contentChanged && data.optionBank !== undefined) {
		const storedOptionBank = parseStrictOptionBank(row.optionBank);
		contentChanged =
			storedOptionBank === null ||
			JSON.stringify(storedOptionBank.map((item) => item.trim())) !==
				JSON.stringify(data.optionBank.map((item) => item.trim()));
		fillsMissingOptionBank =
			contentChanged &&
			storedOptionBank?.length === 0 &&
			// Câu hỏi không đọc được thì không kiểm được bank có phủ đáp án.
			storedQuestions.length > 0 &&
			!isLibraryClone &&
			["", "[]"].includes(row.groups.trim()) &&
			optionBankKindFor(
				row.skill,
				row.type,
				storedQuestions.map((question) => question.type),
			) !== undefined;
	}
	const hasLockingAttempt =
		contentChanged && (await hasPromptContentAttempt(db, orgId, promptId));
	if (hasLockingAttempt) {
		if (!fillsMissingOptionBank) {
			return {
				ok: false,
				status: 409,
				error: "prompt content locked",
				code: ASSIGNMENT_PROMPT_ERROR_CODES.CONTENT_LOCKED,
			};
		}
		if (
			!isCompleteOptionBank({
				skill: row.skill,
				type: row.type,
				questions: storedQuestions,
				optionBank: data.optionBank ?? [],
			})
		) {
			return {
				ok: false,
				status: 400,
				error: "option bank must cover every stored answer",
			};
		}
	}

	let nextAudioKey = currentAudioKey;
	let nextAudioUrl = row.audioUrl;
	let nextAudioName =
		data.audioName !== undefined ? data.audioName : row.audioName;

	if (incomingAudioKey !== null) {
		const store = deps?.getLibraryAudioStore?.();
		if (!store) {
			return {
				ok: false,
				status: 503,
				error: "audio storage unavailable",
				code: ASSIGNMENT_PROMPT_ERROR_CODES.AUDIO_STORAGE_UNAVAILABLE,
			};
		}
		if (!(await mediaObjectExists(store, incomingAudioKey))) {
			return {
				ok: false,
				status: 400,
				error: "audio file not found",
				code: ASSIGNMENT_PROMPT_ERROR_CODES.INVALID_AUDIO_FILE,
			};
		}
		nextAudioKey = incomingAudioKey;
		nextAudioUrl = "";
		nextAudioName =
			(data.audioName !== undefined
				? data.audioName.trim()
				: row.audioName.trim()) ||
			data.audioFileId ||
			"";
	} else if (data.audioFileId === null) {
		nextAudioKey = null;
		nextAudioUrl = data.audioUrl !== undefined ? data.audioUrl : "";
		nextAudioName = data.audioName !== undefined ? data.audioName : "";
	} else if (data.audioUrl !== undefined) {
		if (replacingAudioKeyWithUrl) {
			nextAudioKey = null;
		}
		nextAudioUrl = data.audioUrl;
	}

	if (
		row.skill === "listening" &&
		effectiveStatus === "ready" &&
		!(nextAudioKey || nextAudioUrl.trim())
	) {
		return {
			ok: false,
			status: 400,
			error: "audio required when ready",
			code: ASSIGNMENT_PROMPT_ERROR_CODES.INVALID_AUDIO_FILE,
		};
	}

	if (effectiveStatus === "ready" && effectiveType === CLASSIFY_TYPE) {
		if (
			row.skill === "reading" &&
			isEmptyRichText(data.passage ?? row.passage)
		) {
			return { ok: false, status: 400, error: "passage required" };
		}
		if (
			effectiveOptionBank === null ||
			effectiveOptionBank.length < CLASSIFY_COLUMN_MIN ||
			effectiveOptionBank.length > CLASSIFY_COLUMN_MAX
		) {
			return {
				ok: false,
				status: 400,
				error: `classify requires ${CLASSIFY_COLUMN_MIN}–${CLASSIFY_COLUMN_MAX} columns when ready`,
			};
		}
		const seenTitles = new Set<string>();
		for (const rawCol of effectiveOptionBank) {
			if (hasLeadingEmptyClassifyTitle(rawCol)) {
				return {
					ok: false,
					status: 400,
					error: "column title is required before example",
				};
			}
			const col = parseClassifyColumn(rawCol);
			if (!col.title) {
				return { ok: false, status: 400, error: "column title required" };
			}
			if (col.title.length > CLASSIFY_TITLE_MAX) {
				return {
					ok: false,
					status: 400,
					error: `column title must be at most ${CLASSIFY_TITLE_MAX} characters`,
				};
			}
			if (col.example.length > CLASSIFY_EXAMPLE_MAX) {
				return {
					ok: false,
					status: 400,
					error: `column example must be at most ${CLASSIFY_EXAMPLE_MAX} characters`,
				};
			}
			const norm = normalizeClassifyColumnTitle(col.title);
			if (seenTitles.has(norm)) {
				return {
					ok: false,
					status: 400,
					error: "duplicate classify column title",
				};
			}
			seenTitles.add(norm);
		}
		if (effectiveQuestions.length < 1 || effectiveQuestions.length > 40) {
			return {
				ok: false,
				status: 400,
				error: "classify requires 1–40 questions when ready",
			};
		}
		const validLabels = ASSIGNMENT_ANSWER_CHOICES.letter.slice(
			0,
			effectiveOptionBank.length,
		);
		for (const [index, question] of effectiveQuestions.entries()) {
			if (!question.stem.trim() || isEmptyRichText(question.stem)) {
				return {
					ok: false,
					status: 400,
					error: "stem required when ready",
					question: index,
				};
			}
			if (!validLabels.includes(question.answer as never)) {
				return {
					ok: false,
					status: 400,
					error: "answer must be a label inside the option bank",
					question: index,
				};
			}
			const altsError = validateClassifyAlts(
				question.answer,
				question.alts,
				effectiveOptionBank.length,
			);
			if (altsError) {
				return {
					ok: false,
					status: 400,
					error: altsError,
					question: index,
				};
			}
		}
	}

	if (data.status === "ready" && row.status !== "ready") {
		if (!(data.title ?? row.title).trim()) {
			return { ok: false, status: 400, error: "title required when ready" };
		}
		if (row.skill === "writing") {
			if (isEmptyRichText(data.prompt ?? row.prompt)) {
				return { ok: false, status: 400, error: "prompt required when ready" };
			}
		} else if (row.skill === "speaking") {
			if (row.part === "part2") {
				if (!(data.cueTopic ?? row.cueTopic).trim()) {
					return { ok: false, status: 400, error: "cue topic required" };
				}
			} else if (isEmptyRichText(data.prompt ?? row.prompt)) {
				return { ok: false, status: 400, error: "prompt required when ready" };
			}
		} else if (row.skill === "reading") {
			if (isEmptyRichText(data.passage ?? row.passage)) {
				return { ok: false, status: 400, error: "passage required when ready" };
			}
		}

		if (isAutoGradableSkill(row.skill)) {
			if (effectiveQuestions.length < 1) {
				return {
					ok: false,
					status: 400,
					error: "at least one question required when ready",
				};
			}
			const effectiveImageUrl = (data.imageUrl ?? row.imageUrl).trim();
			let needsImage = isImageBasedType(row.skill, effectiveType);
			for (const [index, question] of effectiveQuestions.entries()) {
				const qType = question.type ?? effectiveType;
				if (
					!question.stem.trim() ||
					(qType === CLASSIFY_TYPE && isEmptyRichText(question.stem))
				) {
					return {
						ok: false,
						status: 400,
						error: "stem required when ready",
						question: index,
					};
				}
				if (!question.answer.trim()) {
					return {
						ok: false,
						status: 400,
						error: "answer required when ready",
						question: index,
					};
				}
				if (
					qType === "gap" &&
					question.stem.split(new RegExp(CLOZE_MARKER_SOURCE)).length - 1 !== 1
				) {
					return {
						ok: false,
						status: 400,
						error: "gap question requires exactly one blank (____)",
						question: index,
					};
				}
				const optionsIssue = otherTypeOptionsIssue(qType, question.opts);
				if (optionsIssue) {
					return {
						ok: false,
						status: 400,
						error: optionsIssue,
						question: index,
					};
				}
				const kind = answerKindByType[qType] ?? null;
				if (kind) {
					if (mcqOptionsIssue(kind, question.opts)) {
						return {
							ok: false,
							status: 400,
							error: "invalid mcq options",
							question: index,
						};
					}
					if (
						!isLibraryClone &&
						!effectiveAnswerChoices(kind, question.opts).includes(
							question.answer,
						)
					) {
						return {
							ok: false,
							status: 400,
							error: "invalid answer choice",
							question: index,
						};
					}
				}
				if (isImageBasedType(row.skill, qType)) {
					needsImage = true;
					if (question.pin == null) {
						return {
							ok: false,
							status: 400,
							error: "pin required when ready",
							question: index,
						};
					}
				}
			}
			if (needsImage && !effectiveImageUrl) {
				return {
					ok: false,
					status: 400,
					error: "imageUrl required when ready",
				};
			}

			const effectiveWriting =
				data.writing !== undefined
					? data.writing
					: row.writingPart
						? {
								part: row.writingPart,
								type: row.writingType ?? "",
								prompt: row.writingPrompt ?? "",
							}
						: null;
			if (
				effectiveWriting != null &&
				isEmptyRichText(effectiveWriting.prompt)
			) {
				return {
					ok: false,
					status: 400,
					error: "writing prompt required when ready",
				};
			}
		}
	}

	if (!isLibraryClone && effectiveType !== CLASSIFY_TYPE) {
		const bankError = validatePromptOptionBank({
			skill: row.skill,
			effectiveType,
			effectiveStatus,
			rowStatus: row.status,
			effectiveQuestions,
			effectiveOptionBank,
			optionBankProvided: data.optionBank !== undefined,
			questionsProvided: data.questions !== undefined,
			typeProvided: data.type !== undefined,
		});
		if (bankError) return bankError;
	}

	const updates: Partial<typeof assignmentPrompt.$inferInsert> = {};
	if (data.title !== undefined) updates.title = data.title;
	if (data.band !== undefined) updates.band = data.band;
	if (data.level !== undefined) updates.level = data.level;
	if (data.source !== undefined) updates.source = data.source;
	if (data.status !== undefined) updates.status = data.status;

	if (incomingAudioKey !== null) {
		updates.audioKey = nextAudioKey;
		updates.audioUrl = "";
		updates.audioName = nextAudioName;
	} else if (data.audioFileId === null && (contentChanged || !hadRealAudio)) {
		updates.audioKey = null;
		updates.audioUrl = nextAudioUrl;
		updates.audioName = nextAudioName;
	} else if (replacingAudioKeyWithUrl) {
		updates.audioKey = null;
		updates.audioUrl = nextAudioUrl;
		if (data.audioName !== undefined) updates.audioName = nextAudioName;
	}

	if (contentChanged) {
		if (data.type !== undefined) {
			updates.type = data.type;
			updates.genre = row.skill === "writing" ? data.type : "";
		}
		if (data.prompt !== undefined) updates.prompt = data.prompt;
		if (data.intro !== undefined) updates.intro = data.intro;
		if (data.passage !== undefined) updates.passage = data.passage;
		if (data.transcript !== undefined) updates.transcript = data.transcript;
		if (data.cueTopic !== undefined) updates.cueTopic = data.cueTopic;
		if (data.cuePoints !== undefined) updates.cuePoints = data.cuePoints;
		if (incomingAudioKey === null && data.audioFileId !== null) {
			if (data.audioName !== undefined) updates.audioName = data.audioName;
			if (data.audioUrl !== undefined) updates.audioUrl = data.audioUrl;
		}
		if (data.imageUrl !== undefined) updates.imageUrl = data.imageUrl;
		if (data.note !== undefined) updates.note = data.note;
		if (data.questions !== undefined)
			updates.questions = JSON.stringify(data.questions);
		if (data.optionBank !== undefined)
			updates.optionBank = JSON.stringify(data.optionBank);
		if (data.wordBank !== undefined)
			updates.wordBank = JSON.stringify(data.wordBank);
		if (data.writing !== undefined) {
			if (data.writing === null) {
				updates.writingPart = null;
				updates.writingType = null;
				updates.writingPrompt = "";
			} else {
				updates.writingPart = data.writing.part;
				updates.writingType = data.writing.type;
				updates.writingPrompt = data.writing.prompt;
			}
		}
	}

	if (isStatusOnly && data.status === "ready") {
		if (row.status !== "ready") {
			const updated = await db
				.update(assignmentPrompt)
				.set({ status: "ready" })
				.where(
					and(
						eq(assignmentPrompt.id, promptId),
						eq(assignmentPrompt.orgId, orgId),
					),
				)
				.returning({ id: assignmentPrompt.id });
			if (!updated[0]) {
				return { ok: false, status: 404, error: "prompt not found" };
			}
		}
		return {
			ok: true,
			data:
				!isLibraryClone && !isDemoPrompt
					? {
							id: promptId,
							patch: { kind: "prompt-status", id: promptId, status: "ready" },
						}
					: { id: promptId },
		};
	}

	if (Object.keys(updates).length === 0) {
		return { ok: true, data: { id: promptId } };
	}
	const fillsLockedBank = hasLockingAttempt && fillsMissingOptionBank;
	// So khớp bank cũ để hai lượt bổ sung đồng thời không ghi đè nhau.
	const updateWhere = and(
		eq(assignmentPrompt.id, promptId),
		eq(assignmentPrompt.orgId, orgId),
		...(fillsLockedBank
			? [eq(assignmentPrompt.optionBank, row.optionBank)]
			: []),
	);
	const updateMissed: AssignmentServiceFailure = fillsLockedBank
		? {
				ok: false,
				status: 409,
				error: "prompt content locked",
				code: ASSIGNMENT_PROMPT_ERROR_CODES.CONTENT_LOCKED,
			}
		: { ok: false, status: 404, error: "prompt not found" };
	if (!isLibraryClone && !isDemoPrompt) {
		const updated = await db
			.update(assignmentPrompt)
			.set(updates)
			.where(updateWhere)
			.returning({
				id: assignmentPrompt.id,
				task: assignmentPrompt.task,
				genre: assignmentPrompt.genre,
				skill: assignmentPrompt.skill,
				part: assignmentPrompt.part,
				type: assignmentPrompt.type,
				title: assignmentPrompt.title,
				band: assignmentPrompt.band,
				level: assignmentPrompt.level,
				source: assignmentPrompt.source,
				prompt: assignmentPrompt.prompt,
				intro: assignmentPrompt.intro,
				passage: assignmentPrompt.passage,
				transcript: assignmentPrompt.transcript,
				cueTopic: assignmentPrompt.cueTopic,
				cuePoints: assignmentPrompt.cuePoints,
				audioName: assignmentPrompt.audioName,
				audioUrl: assignmentPrompt.audioUrl,
				audioKey: assignmentPrompt.audioKey,
				youtubeId: assignmentPrompt.youtubeId,
				imageUrl: assignmentPrompt.imageUrl,
				questions: assignmentPrompt.questions,
				optionBank: assignmentPrompt.optionBank,
				wordBank: assignmentPrompt.wordBank,
				note: assignmentPrompt.note,
				status: assignmentPrompt.status,
				writingPart: assignmentPrompt.writingPart,
				writingType: assignmentPrompt.writingType,
				writingPrompt: assignmentPrompt.writingPrompt,
				createdAt: assignmentPrompt.createdAt,
			});
		if (!updated[0]) {
			return updateMissed;
		}
		if (currentAudioKey && nextAudioKey !== currentAudioKey) {
			scheduleUnreferencedAudioCleanup(db, currentAudioKey, deps);
		}
		return {
			ok: true,
			data: {
				id: promptId,
				patch: { kind: "prompt", prompt: mapPromptRow(updated[0]) },
			},
		};
	}
	const updated = await db
		.update(assignmentPrompt)
		.set(updates)
		.where(updateWhere)
		.returning({ id: assignmentPrompt.id });
	if (!updated[0]) {
		return updateMissed;
	}
	if (currentAudioKey && nextAudioKey !== currentAudioKey) {
		scheduleUnreferencedAudioCleanup(db, currentAudioKey, deps);
	}
	return { ok: true, data: { id: promptId } };
}

/** Điều kiện xóa một bản nháp của trung tâm: không còn nơi nào tham chiếu. */
export function unreferencedDraftPromptFilter(
	orgId: string,
	promptId: string,
): SQL | undefined {
	return and(
		eq(assignmentPrompt.id, promptId),
		eq(assignmentPrompt.orgId, orgId),
		isNull(assignmentPrompt.libraryRef),
		notLike(assignmentPrompt.id, "demo-prompt:%"),
		eq(assignmentPrompt.status, "draft"),
		sql`NOT EXISTS (SELECT 1 FROM ${classAssignment} WHERE ${classAssignment.promptId} = ${assignmentPrompt.id})`,
		sql`NOT EXISTS (SELECT 1 FROM ${assignmentTestPart} WHERE ${assignmentTestPart.promptId} = ${assignmentPrompt.id})`,
		sql`NOT EXISTS (SELECT 1 FROM ${studyPackItem} WHERE ${studyPackItem.sourceKind} = 'org_prompt' AND ${studyPackItem.sourceId} = ${assignmentPrompt.id})`,
	);
}

/**
 * Atomic draft-only deletion for assignment prompts: guards org scope,
 * non-library/non-demo rows, `status === "draft"`, and zero references in
 * `class_assignment`, `assignment_test_part`, and `study_pack_item` inside the
 * single `DELETE ... WHERE` so `class_assignment`'s `ON DELETE CASCADE` can
 * never wipe student submissions even if a prompt was flipped `ready -> draft`.
 */
export async function deleteAssignmentPrompt(
	db: Db,
	orgId: string,
	promptId: string,
	deps?: AssignmentPromptMediaDeps,
): Promise<AssignmentServiceResult<CreatedResponse>> {
	const [deleted] = await db.batch([
		db
			.delete(assignmentPrompt)
			.where(unreferencedDraftPromptFilter(orgId, promptId))
			.returning({
				id: assignmentPrompt.id,
				audioKey: assignmentPrompt.audioKey,
			}),
		deletedContentOwnerCleanup(db, orgId, "prompt", promptId),
	]);

	if (deleted[0]) {
		if (deleted[0].audioKey) {
			scheduleUnreferencedAudioCleanup(db, deleted[0].audioKey, deps);
		}
		return {
			ok: true,
			data: {
				id: deleted[0].id,
				patch: { kind: "prompt-deleted", id: deleted[0].id },
			},
		};
	}

	const [existing] = await db
		.select({ status: assignmentPrompt.status })
		.from(assignmentPrompt)
		.where(
			and(
				eq(assignmentPrompt.id, promptId),
				eq(assignmentPrompt.orgId, orgId),
				isNull(assignmentPrompt.libraryRef),
				notLike(assignmentPrompt.id, "demo-prompt:%"),
			),
		)
		.limit(1);

	if (!existing) {
		return { ok: false, status: 404, error: "prompt not found" };
	}
	if (existing.status !== "draft") {
		return {
			ok: false,
			status: 409,
			error: "only draft prompts can be deleted",
			code: ASSIGNMENT_PROMPT_ERROR_CODES.DELETE_NOT_DRAFT,
		};
	}
	return {
		ok: false,
		status: 409,
		error: "prompt is referenced and cannot be deleted",
		code: ASSIGNMENT_PROMPT_ERROR_CODES.DELETE_REFERENCED,
	};
}

/**
 * Các cách viết hoa của từ khóa. `lower()` của SQLite chỉ đổi chữ ASCII, nên chữ có
 * dấu phải thử từng cách.
 */
function searchTermVariants(rawQuery: string | undefined): string[] {
	const trimmed = rawQuery?.trim() ?? "";
	if (!trimmed) return [];
	const lower = trimmed.toLowerCase();
	if (!/[^\x20-\x7e]/.test(trimmed)) {
		return [lower];
	}
	const variants = new Set<string>([
		trimmed,
		lower,
		trimmed.toUpperCase(),
		lower.replace(
			/(^|[^\p{L}\p{N}])(\p{L})/gu,
			(_, prefix: string, ch: string) => `${prefix}${ch.toUpperCase()}`,
		),
		`${lower.charAt(0).toUpperCase()}${lower.slice(1)}`,
	]);
	return Array.from(variants);
}

function clampPagination(opts: { limit: number; offset: number }) {
	const limit = Number.isFinite(opts.limit)
		? Math.max(1, Math.trunc(opts.limit))
		: 20;
	const offset = Number.isFinite(opts.offset)
		? Math.max(0, Math.trunc(opts.offset))
		: 0;
	return { limit, offset };
}

export async function listAssignmentPrompts(
	db: Db,
	orgId: string,
	opts: {
		skill?: AssignmentSkill;
		part?: string;
		status?: "draft" | "ready";
		query?: string;
		limit: number;
		offset: number;
	},
): Promise<{
	items: AssignmentPromptSummary[];
	total: number;
	hasMore: boolean;
	nextOffset?: number;
}> {
	const conditions: SQL[] = [
		eq(assignmentPrompt.orgId, orgId),
		sql`likely(${assignmentPrompt.libraryRef} IS NULL)`,
		notLike(assignmentPrompt.id, "demo-prompt:%"),
	];
	if (opts.skill) conditions.push(eq(assignmentPrompt.skill, opts.skill));
	if (opts.part) conditions.push(eq(assignmentPrompt.part, opts.part));
	if (opts.status) conditions.push(eq(assignmentPrompt.status, opts.status));

	const textFilter = or(
		...searchTermVariants(opts.query).flatMap((term) => [
			containsText(assignmentPrompt.title, term),
			containsText(assignmentPrompt.source, term),
			containsText(assignmentPrompt.type, term),
		]),
	);
	if (textFilter) conditions.push(textFilter);

	const whereClause = and(...conditions);
	const { limit, offset } = clampPagination(opts);

	const [countRows, sliced] = await db.batch([
		db.select({ total: count() }).from(assignmentPrompt).where(whereClause),
		db
			.select({
				id: assignmentPrompt.id,
				title: assignmentPrompt.title,
				skill: assignmentPrompt.skill,
				part: assignmentPrompt.part,
				type: assignmentPrompt.type,
				band: assignmentPrompt.band,
				level: assignmentPrompt.level,
				source: assignmentPrompt.source,
				status: assignmentPrompt.status,
				questions: assignmentPrompt.questions,
				writingPart: assignmentPrompt.writingPart,
				audioName: assignmentPrompt.audioName,
				audioUrl: assignmentPrompt.audioUrl,
				audioKey: assignmentPrompt.audioKey,
				imageUrl: assignmentPrompt.imageUrl,
				createdAt: assignmentPrompt.createdAt,
			})
			.from(assignmentPrompt)
			.where(whereClause)
			.orderBy(desc(assignmentPrompt.createdAt), desc(assignmentPrompt.id))
			.limit(limit)
			.offset(offset),
	]);

	const total = Number(countRows[0]?.total ?? 0);
	const items: AssignmentPromptSummary[] = sliced.map((row) => ({
		id: row.id,
		title: row.title,
		skill: row.skill,
		part: row.part,
		type: row.type,
		band: row.band,
		level: row.level ?? "",
		source: row.source,
		status: row.status,
		questionCount: parseQuestions(row.questions, row.id).length,
		hasWritingSection: Boolean(row.writingPart),
		hasAudio: Boolean(row.audioKey?.trim() || row.audioUrl.trim()),
		hasImage: Boolean(row.imageUrl.trim()),
		createdAt: row.createdAt.toISOString(),
	}));
	const hasMore = offset + items.length < total;
	return {
		items,
		total,
		hasMore,
		...(hasMore ? { nextOffset: offset + items.length } : {}),
	};
}

export async function getAssignmentPromptDetail(
	db: Db,
	orgId: string,
	promptId: string,
): Promise<AssignmentPromptDetail | null> {
	const [row] = await db
		.select()
		.from(assignmentPrompt)
		.where(
			and(eq(assignmentPrompt.id, promptId), eq(assignmentPrompt.orgId, orgId)),
		)
		.limit(1);
	if (!row) return null;
	const [isContentLocked, isWritingLocked] = await Promise.all([
		hasPromptContentAttempt(db, orgId, promptId),
		row.writingPart
			? isPromptWritingSectionLocked(db, orgId, promptId, true)
			: Promise.resolve(false),
	]);
	return {
		...mapPromptRow(row),
		isContentLocked,
		isWritingLocked,
		hasLibraryRef: Boolean((row.libraryRef ?? "").trim()),
	};
}

const duplicatePrompt: AssignmentServiceFailure = {
	ok: false,
	status: 400,
	error: "duplicate prompt in test",
};

async function validateTestPartsForSkill(
	db: Db,
	orgId: string,
	skill: string,
	parts: AssignmentTestPartsSet,
): Promise<
	AssignmentServiceResult<{
		/** Vị trí của một phần; bộ tự do xếp theo thứ tự đã gửi. */
		positionOf: (part: string, index: number) => number;
	}>
> {
	const free = skill === ASSIGNMENT_TEST_OTHER_SKILL;
	const slots = free
		? ASSIGNMENT_TEST_OTHER_SLOTS
		: ASSIGNMENT_TEST_PRESETS[skill as AssignmentSkill]?.slots.map(
				(slot) => slot.part,
			);
	if (!slots) {
		return { ok: false, status: 400, error: "invalid test skill" };
	}
	if (parts.some((item) => !slots.includes(item.part))) {
		return { ok: false, status: 400, error: "invalid part slot for skill" };
	}
	const promptIds = [...new Set(parts.map((item) => item.promptId))];
	if (promptIds.length < parts.length) return duplicatePrompt;
	const promptRows = promptIds.length
		? await db
				.select({
					id: assignmentPrompt.id,
					skill: assignmentPrompt.skill,
					part: assignmentPrompt.part,
					writingPart: assignmentPrompt.writingPart,
				})
				.from(assignmentPrompt)
				.where(
					and(
						eq(assignmentPrompt.orgId, orgId),
						inArray(assignmentPrompt.id, promptIds),
					),
				)
		: [];
	const promptsById = new Map(promptRows.map((row) => [row.id, row]));
	for (const item of parts) {
		const prompt = promptsById.get(item.promptId);
		if (!prompt) return { ok: false, status: 400, error: "prompt not found" };
		if (free) continue;
		if (prompt.skill !== skill) {
			return { ok: false, status: 400, error: "prompt skill mismatch" };
		}
		if (prompt.part !== item.part) {
			return { ok: false, status: 400, error: "prompt part mismatch" };
		}
		if (prompt.writingPart !== null) {
			return {
				ok: false,
				status: 400,
				error: "hybrid prompt cannot be attached to test",
			};
		}
	}
	return {
		ok: true,
		data: {
			positionOf: (part, index) => (free ? index : slots.indexOf(part)),
		},
	};
}

const hasDuplicatePrompt = (parts: AssignmentTestPartsSet): boolean =>
	new Set(parts.map(({ promptId }) => promptId)).size < parts.length;

const savedParts = (
	id: string,
	parts: AssignmentTestPartsSet,
): AssignmentTestPartsSavedResponse => ({
	id,
	promptIds: parts.map(({ promptId }) => promptId),
});

export async function createAssignmentTest(
	db: Db,
	orgId: string,
	data: AssignmentTestCreate,
	initialParts?: AssignmentTestPartsSet,
	owner?: NewContentOwner | null,
): Promise<AssignmentServiceResult<AssignmentTestPartsSavedResponse>> {
	const testId = crypto.randomUUID();
	const ownerInserts = contentOwnerInserts(db, orgId, "test", testId, owner);
	if (initialParts && initialParts.length > 0) {
		const check = await validateTestPartsForSkill(
			db,
			orgId,
			data.skill,
			initialParts,
		);
		if (!check.ok) return check;
		if (!owner) {
			const privatePrompts = await findPrivatePrompts(
				db,
				orgId,
				initialParts.map((item) => item.promptId),
			);
			if (privatePrompts.length > 0) {
				return privatePromptsFailure(privatePrompts);
			}
		}
		const { positionOf } = check.data;
		const copies = owner
			? await planPrivatePromptCopies(
					db,
					orgId,
					testId,
					owner,
					initialParts.map((item) => item.promptId),
				)
			: new Map<string, string>();
		const attachedParts = withPromptCopies(initialParts, copies);
		if (hasDuplicatePrompt(attachedParts)) return duplicatePrompt;
		const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			db.insert(assignmentTest).values({
				id: testId,
				orgId,
				title: data.title,
				description: data.description ?? null,
				skill: data.skill,
				timeLimitSeconds: data.timeLimitSeconds,
				collection: data.collection ?? null,
				testGroup: data.testGroup ?? null,
				status: "draft",
			}),
			...(owner && copies.size > 0
				? promptCopyInserts(db, orgId, owner, copies)
				: []),
			...attachedParts.map((item, index) =>
				db.insert(assignmentTestPart).values({
					id: crypto.randomUUID(),
					testId,
					promptId: item.promptId,
					part: item.part,
					position: positionOf(item.part, index),
					qStartOverride: item.qStartOverride ?? null,
				}),
			),
			...ownerInserts,
		];
		await db.batch(statements);
		return { ok: true, data: savedParts(testId, attachedParts) };
	}

	const insertTest = db
		.insert(assignmentTest)
		.values({
			id: testId,
			orgId,
			title: data.title,
			description: data.description ?? null,
			skill: data.skill,
			timeLimitSeconds: data.timeLimitSeconds,
			collection: data.collection ?? null,
			testGroup: data.testGroup ?? null,
			status: "draft",
		})
		.returning({ id: assignmentTest.id });
	const [[created]] = await db.batch([insertTest, ...ownerInserts]);
	if (!created) {
		return { ok: false, status: 500, error: "test write conflict" };
	}
	return { ok: true, data: savedParts(created.id, []) };
}

export async function updateAssignmentTest(
	db: Db,
	orgId: string,
	testId: string,
	data: AssignmentTestUpdate,
): Promise<AssignmentServiceResult<CreatedResponse>> {
	const [row] = await db
		.select({ skill: assignmentTest.skill })
		.from(assignmentTest)
		.where(and(eq(assignmentTest.id, testId), eq(assignmentTest.orgId, orgId)));
	if (!row) {
		return { ok: false, status: 404, error: "test not found" };
	}
	if (data.skill !== undefined && data.skill !== row.skill) {
		return { ok: false, status: 400, error: "skill is immutable" };
	}
	// `ready` mở bộ đề cho học viên tự luyện, nơi cả bộ phải cùng một kỹ năng.
	if (row.skill === ASSIGNMENT_TEST_OTHER_SKILL && data.status === "ready") {
		return {
			ok: false,
			status: 400,
			error: "mixed-skill tests cannot be opened for practice",
		};
	}

	const updates: Partial<typeof assignmentTest.$inferInsert> = {};
	if (data.title !== undefined) updates.title = data.title;
	if (data.description !== undefined)
		updates.description = data.description || null;
	if (data.timeLimitSeconds !== undefined)
		updates.timeLimitSeconds = data.timeLimitSeconds;
	if (data.collection !== undefined)
		updates.collection = data.collection || null;
	if (data.testGroup !== undefined) updates.testGroup = data.testGroup || null;
	if (data.status !== undefined) updates.status = data.status;

	if (Object.keys(updates).length === 0) {
		return { ok: true, data: { id: testId } };
	}
	const updated = await db
		.update(assignmentTest)
		.set(updates)
		.where(and(eq(assignmentTest.id, testId), eq(assignmentTest.orgId, orgId)))
		.returning({
			id: assignmentTest.id,
			title: assignmentTest.title,
			description: assignmentTest.description,
			timeLimitSeconds: assignmentTest.timeLimitSeconds,
			collection: assignmentTest.collection,
			testGroup: assignmentTest.testGroup,
			status: assignmentTest.status,
		});
	if (!updated[0]) {
		return { ok: false, status: 404, error: "test not found" };
	}
	if (testId.startsWith("demo-test:")) {
		return { ok: true, data: { id: testId } };
	}
	const rowMeta = updated[0];
	return {
		ok: true,
		data: {
			id: testId,
			patch: {
				kind: "test-meta",
				id: rowMeta.id,
				title: rowMeta.title,
				description: rowMeta.description ?? null,
				timeLimitSeconds: rowMeta.timeLimitSeconds ?? null,
				collection: rowMeta.collection ?? null,
				testGroup: rowMeta.testGroup ?? null,
				status: rowMeta.status,
			},
		},
	};
}

/**
 * Người soạn và lớp của một bộ đề riêng; `null` khi bộ đề thuộc kho chung. Người
 * soạn là null khi tài khoản đó đã bị xóa: bộ đề vẫn riêng, giáo viên của lớp vẫn
 * dùng nó.
 */
async function privateTestOwner(
	db: Db,
	orgId: string,
	testId: string,
): Promise<PromptCopyOwner | null> {
	const [row] = await db
		.select({ userId: promptOwner.ownerUserId, classId: promptOwner.classId })
		.from(promptOwner)
		.where(
			and(
				eq(promptOwner.kind, "test"),
				eq(promptOwner.itemId, testId),
				eq(promptOwner.orgId, orgId),
				isNull(promptOwner.sharedAt),
			),
		);
	return row ?? null;
}

/**
 * Thay toàn bộ các phần của bộ đề. Phản hồi mang mã các đề thật sự được gắn, vì
 * đề riêng của người khác được chép lại và người soạn phải sửa tiếp trên bản sao.
 *
 * `scope` là phạm vi của giáo viên đứng lớp: phần thêm mới phải là đề họ đọc được,
 * phần đã có sẵn thì được giữ nguyên dù họ không còn đọc được.
 */
export async function setAssignmentTestParts(
	db: Db,
	orgId: string,
	testId: string,
	sentParts: AssignmentTestPartsSet,
	scope: ClassScope | null = null,
): Promise<AssignmentServiceResult<AssignmentTestPartsSavedResponse>> {
	const [test] = await db
		.select({ skill: assignmentTest.skill })
		.from(assignmentTest)
		.where(and(eq(assignmentTest.id, testId), eq(assignmentTest.orgId, orgId)));
	if (!test) {
		return { ok: false, status: 404, error: "test not found" };
	}

	const existingParts = await db
		.select({
			part: assignmentTestPart.part,
			promptId: assignmentTestPart.promptId,
			qStartOverride: assignmentTestPart.qStartOverride,
		})
		.from(assignmentTestPart)
		.where(eq(assignmentTestPart.testId, testId))
		.orderBy(asc(assignmentTestPart.position));
	const attached = new Set(existingParts.map(({ promptId }) => promptId));

	// Màn hình mở từ trước có thể còn gửi mã đề gốc: bản sao đang gắn được giữ, vì
	// chủ bộ đề có thể đã sửa nó.
	const parts = await Promise.all(
		sentParts.map(async (item) => {
			if (attached.has(item.promptId)) return item;
			const copyId = await promptCopyId(testId, item.promptId);
			return attached.has(copyId) ? { ...item, promptId: copyId } : item;
		}),
	);
	const addedIds = parts
		.map(({ promptId }) => promptId)
		.filter((promptId) => !attached.has(promptId));
	// Kiểm trước khi xem đề hợp hay không, để lỗi không kể gì về đề họ không đọc được.
	if (scope && (await hasUnreadablePrompt(db, scope, addedIds))) {
		return {
			ok: false,
			status: 403,
			error: "forbidden",
			code: CLASS_SCOPE_FORBIDDEN_CODE,
		};
	}

	const check = await validateTestPartsForSkill(db, orgId, test.skill, parts);
	if (!check.ok) return check;
	const { positionOf } = check.data;

	const existingMap = new Map(
		existingParts.map((p) => [
			p.part,
			{ promptId: p.promptId, qStartOverride: p.qStartOverride ?? null },
		]),
	);
	const incomingMap = new Map(
		parts.map((p) => [
			p.part,
			{ promptId: p.promptId, qStartOverride: p.qStartOverride ?? null },
		]),
	);

	let partsChanged =
		existingMap.size !== incomingMap.size ||
		(test.skill === ASSIGNMENT_TEST_OTHER_SKILL &&
			existingParts.some(({ part }, index) => parts[index]?.part !== part));
	if (!partsChanged) {
		for (const [part, incoming] of incomingMap) {
			const existing = existingMap.get(part);
			if (
				!existing ||
				existing.promptId !== incoming.promptId ||
				existing.qStartOverride !== incoming.qStartOverride
			) {
				partsChanged = true;
				break;
			}
		}
	}

	if (!partsChanged) {
		return { ok: true, data: savedParts(testId, parts) };
	}

	const [attempt] = await db
		.select({ id: quizAttempt.id })
		.from(quizAttempt)
		.where(and(eq(quizAttempt.orgId, orgId), eq(quizAttempt.testId, testId)))
		.limit(1);

	if (attempt) {
		return {
			ok: false,
			status: 409,
			error: "test parts locked",
			code: ASSIGNMENT_TEST_ERROR_CODES.PARTS_LOCKED,
		};
	}

	const promptIds = parts.map((item) => item.promptId);
	const inBank = isBankTestSql(orgId, sql`${testId}`);
	const privatePrompts = await findPrivatePrompts(db, orgId, promptIds, inBank);
	if (privatePrompts.length > 0) return privatePromptsFailure(privatePrompts);

	// Đề riêng của người khác được chép lại cho chủ bộ đề: gắn thẳng thì người đó
	// vẫn đọc được bản đang sửa của đồng nghiệp sau khi rời lớp. Phần đã gắn từ
	// trước thì để yên: chép nó là trao nội dung cho người có thể không còn đọc được.
	const testOwner = await privateTestOwner(db, orgId, testId);
	const copies = testOwner
		? await planPrivatePromptCopies(db, orgId, testId, testOwner, addedIds)
		: new Map<string, string>();
	const newParts = withPromptCopies(parts, copies);
	if (hasDuplicatePrompt(newParts)) return duplicatePrompt;
	if (copies.size > 0) {
		// Bản sao từng gắn vào bộ đề này được dùng lại, và chủ của nó có thể đã đổi nó
		// thành đề không ghép được nữa.
		const made = await db
			.select({ id: assignmentPrompt.id, orgId: assignmentPrompt.orgId })
			.from(assignmentPrompt)
			.where(sql`${assignmentPrompt.id} IN ${idListSql([...copies.values()])}`);
		// Mã bản sao tính ra được, nên bản sao có thể đã theo chủ của nó sang nơi khác.
		if (made.some((copy) => copy.orgId !== orgId)) {
			return {
				ok: false,
				status: 409,
				error:
					"Không gắn được đề này vì bản sao của nó đang ở nơi khác. Hãy chọn đề khác.",
			};
		}
		const madeIds = new Set(made.map(({ id }) => id));
		const reused = await validateTestPartsForSkill(
			db,
			orgId,
			test.skill,
			newParts.filter(({ promptId }) => madeIds.has(promptId)),
		);
		if (!reused.ok) return reused;
	}

	// Mỗi câu ghi tự kiểm lại, vì bộ đề có thể vừa được chia sẻ vào kho chung.
	const allowed = sql`NOT (${inBank} AND ${hasPrivatePromptSql(orgId, promptIds)})`;
	const deleteParts = db
		.delete(assignmentTestPart)
		.where(and(eq(assignmentTestPart.testId, testId), allowed));
	const insertParts = db
		.insert(assignmentTestPart)
		.select(
			sql`SELECT
					json_extract(item.value, '$.id'),
					${testId},
					json_extract(item.value, '$.promptId'),
					json_extract(item.value, '$.part'),
					json_extract(item.value, '$.position'),
					json_extract(item.value, '$.qStartOverride')
				FROM json_each(${JSON.stringify(
					newParts.map((item, index) => ({
						id: crypto.randomUUID(),
						promptId: item.promptId,
						part: item.part,
						position: positionOf(item.part, index),
						qStartOverride: item.qStartOverride ?? null,
					})),
				)}) item
				WHERE ${allowed}`,
		)
		.returning({ id: assignmentTestPart.id });
	const inserted =
		testOwner && copies.size > 0
			? (
					await db.batch([
						deleteParts,
						...promptCopyInserts(db, orgId, testOwner, copies, allowed),
						insertParts,
					])
				)[4]
			: (await db.batch([deleteParts, insertParts]))[1];
	if (inserted.length < parts.length) {
		// Bộ đề đã vào kho chung thì không quay lại riêng tư, nên lượt sau hoặc trả
		// lỗi ở bước kiểm tra, hoặc ghi được vì đề cũng vừa được chia sẻ.
		return setAssignmentTestParts(db, orgId, testId, parts, scope);
	}
	return { ok: true, data: savedParts(testId, newParts) };
}

export async function listAssignmentTests(
	db: Db,
	orgId: string,
	opts: {
		skill?: AssignmentSkill;
		status?: "draft" | "ready";
		query?: string;
		limit: number;
		offset: number;
	},
): Promise<{
	items: AssignmentTestSummary[];
	total: number;
	hasMore: boolean;
	nextOffset?: number;
}> {
	const conditions: SQL[] = [
		eq(assignmentTest.orgId, orgId),
		isNull(assignmentTest.libraryRef),
		notLike(assignmentTest.id, "demo-test:%"),
	];
	if (opts.skill) conditions.push(eq(assignmentTest.skill, opts.skill));
	if (opts.status) conditions.push(eq(assignmentTest.status, opts.status));

	const textFilter = or(
		...searchTermVariants(opts.query).flatMap((term) => [
			containsText(assignmentTest.title, term),
			containsText(assignmentTest.collection, term),
			containsText(assignmentTest.testGroup, term),
		]),
	);
	if (textFilter) conditions.push(textFilter);

	const whereClause = and(...conditions);
	const { limit, offset } = clampPagination(opts);

	const [countRows, sliced] = await db.batch([
		db.select({ total: count() }).from(assignmentTest).where(whereClause),
		db
			.select()
			.from(assignmentTest)
			.where(whereClause)
			.orderBy(desc(assignmentTest.createdAt), desc(assignmentTest.id))
			.limit(limit)
			.offset(offset),
	]);

	const total = Number(countRows[0]?.total ?? 0);
	const testIds = sliced.map((r) => r.id);
	const D1_IN_ARRAY_CHUNK = 50;
	const partRows: { testId: string; part: string; position: number }[] = [];
	for (let i = 0; i < testIds.length; i += D1_IN_ARRAY_CHUNK) {
		const chunk = testIds.slice(i, i + D1_IN_ARRAY_CHUNK);
		const chunkRows = await db
			.select({
				testId: assignmentTestPart.testId,
				part: assignmentTestPart.part,
				position: assignmentTestPart.position,
			})
			.from(assignmentTestPart)
			.where(inArray(assignmentTestPart.testId, chunk))
			.orderBy(asc(assignmentTestPart.position));
		partRows.push(...chunkRows);
	}
	const partsByTest = new Map<string, string[]>();
	for (const p of partRows) {
		const list = partsByTest.get(p.testId) ?? [];
		list.push(p.part);
		partsByTest.set(p.testId, list);
	}

	const items: AssignmentTestSummary[] = sliced.map((row) => {
		const slotsFilled = partsByTest.get(row.id) ?? [];
		const preset = ASSIGNMENT_TEST_PRESETS[row.skill as AssignmentSkill];
		return {
			id: row.id,
			title: row.title,
			description: row.description ?? null,
			skill: row.skill,
			timeLimitSeconds: row.timeLimitSeconds ?? null,
			collection: row.collection ?? null,
			testGroup: row.testGroup ?? null,
			status: row.status,
			partCount: slotsFilled.length,
			slotsTotal:
				row.skill === ASSIGNMENT_TEST_OTHER_SKILL
					? slotsFilled.length
					: (preset?.slots.length ?? 0),
			slotsFilled,
		};
	});
	const hasMore = offset + items.length < total;
	return {
		items,
		total,
		hasMore,
		...(hasMore ? { nextOffset: offset + items.length } : {}),
	};
}

export async function getAssignmentTestDetail(
	db: Db,
	orgId: string,
	testId: string,
): Promise<AssignmentTestDetail | null> {
	const [row] = await db
		.select()
		.from(assignmentTest)
		.where(and(eq(assignmentTest.id, testId), eq(assignmentTest.orgId, orgId)))
		.limit(1);
	if (!row) return null;

	const [partRows, attempt] = await Promise.all([
		db
			.select({
				id: assignmentTestPart.id,
				testId: assignmentTestPart.testId,
				part: assignmentTestPart.part,
				promptId: assignmentTestPart.promptId,
				position: assignmentTestPart.position,
				qStartOverride: assignmentTestPart.qStartOverride,
				promptTitle: assignmentPrompt.title,
				promptType: assignmentPrompt.type,
				promptStatus: assignmentPrompt.status,
				promptBand: assignmentPrompt.band,
			})
			.from(assignmentTestPart)
			.innerJoin(
				assignmentPrompt,
				eq(assignmentPrompt.id, assignmentTestPart.promptId),
			)
			.where(
				and(
					eq(assignmentTestPart.testId, testId),
					eq(assignmentPrompt.orgId, orgId),
				),
			)
			.orderBy(asc(assignmentTestPart.position)),
		db
			.select({ id: quizAttempt.id })
			.from(quizAttempt)
			.where(and(eq(quizAttempt.orgId, orgId), eq(quizAttempt.testId, testId)))
			.limit(1),
	]);

	return {
		id: row.id,
		title: row.title,
		description: row.description ?? null,
		skill: row.skill,
		timeLimitSeconds: row.timeLimitSeconds ?? null,
		collection: row.collection ?? null,
		testGroup: row.testGroup ?? null,
		status: row.status,
		parts: partRows.map((p) => ({
			id: p.id,
			testId: p.testId,
			part: p.part,
			promptId: p.promptId,
			position: p.position,
			qStartOverride: p.qStartOverride ?? null,
			promptTitle: p.promptTitle,
			promptType: p.promptType,
			promptStatus: p.promptStatus,
			promptBand: p.promptBand,
		})),
		isPartsLocked: Boolean(attempt[0]),
	};
}
