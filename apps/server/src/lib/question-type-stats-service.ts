import type { AssignmentQuestion } from "@teacher-os/api/contracts";
import { gradeQuiz } from "@teacher-os/api/lib/grade-quiz";
import {
	AUTO_GRADABLE_SKILLS,
	isAutoGradableSkill,
} from "@teacher-os/api/lib/ielts-band";
import { inferQuestionTypes } from "@teacher-os/api/lib/infer-question-types";
import { isShadowingQuiz } from "@teacher-os/api/lib/shadowing";
import {
	aggregateQuestionTypeStats,
	DELETED_TEST_TITLE,
	type EvaluatedQuestionTypeAttempt,
	type EvaluatedQuestionTypeEntry,
	inferSkillFromQuestionTypes,
	MAX_ATTEMPTS_SCAN,
	type QuestionTypeStatsPeriod,
	type QuestionTypeStatsQuery,
	type QuestionTypeStatsResponse,
	type QuestionTypeStatsScope,
	type QuestionTypeStatsSkill,
	questionTypeStatsResponseSchema,
} from "@teacher-os/api/question-type-stats-contracts";
import { addDaysISO, vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import {
	assignmentPrompt,
	assignmentTest,
	assignmentTestPart,
	classAssignment,
	classTable,
	enrollment,
	quizAttempt,
	student,
} from "@teacher-os/db/schema/index";
import {
	and,
	asc,
	desc,
	eq,
	gte,
	inArray,
	isNotNull,
	isNull,
	ne,
	notLike,
	or,
	sql,
} from "drizzle-orm";
import type { Db } from "../app";
import { parseQuizQuestions } from "../routes/student";
import {
	type ClassScope,
	inScopeClass,
	inScopeStudent,
} from "./access/class-scope";

export const D1_IN_ARRAY_CHUNK = 50;

const PERIOD_DAYS: Record<Exclude<QuestionTypeStatsPeriod, "all">, number> = {
	"7d": 7,
	"30d": 30,
	"90d": 90,
};

export function chunkArray<T>(items: readonly T[], size: number): T[][] {
	const chunks: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		chunks.push(items.slice(i, i + size));
	}
	return chunks;
}

function periodStartUtc(
	period: QuestionTypeStatsPeriod,
	now: Date,
): Date | null {
	if (period === "all") return null;
	const todayIso = vietnamTodayISO(now);
	const startIso = addDaysISO(todayIso, -(PERIOD_DAYS[period] - 1));
	return new Date(`${startIso}T00:00:00+07:00`);
}

export function safeParseQuestionsSnapshot(
	raw: string,
	attemptId: string,
): { ok: true; questions: AssignmentQuestion[] } | { ok: false } {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		console.warn(
			`[analytics] corrupt questions_snapshot JSON for ${attemptId}`,
		);
		return { ok: false };
	}
	if (!Array.isArray(parsed) || parsed.length === 0) {
		console.warn(
			`[analytics] invalid questions_snapshot array for ${attemptId}`,
		);
		return { ok: false };
	}
	if (
		parsed.some(
			(item) =>
				item === null || typeof item !== "object" || Array.isArray(item),
		)
	) {
		console.warn(
			`[analytics] malformed questions_snapshot item for ${attemptId}`,
		);
		return { ok: false };
	}
	const questions = parseQuizQuestions(raw, attemptId);
	if (questions.length === 0) return { ok: false };
	return { ok: true, questions };
}

export function safeParseAnswersStrict(
	raw: string,
	attemptId: string,
): { ok: true; answers: Record<string, string> } | { ok: false } {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		console.warn(`[analytics] corrupt answers JSON for ${attemptId}`);
		return { ok: false };
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		console.warn(`[analytics] non-object answers JSON for ${attemptId}`);
		return { ok: false };
	}
	const answers: Record<string, string> = {};
	for (const [k, v] of Object.entries(parsed)) {
		if (typeof v === "string") answers[k] = v;
	}
	return { ok: true, answers };
}

type RawAssignmentRow = {
	mode: "assignment";
	attemptId: string;
	testId: string | null;
	studentId: string;
	studentName: string;
	submittedAt: Date | null;
	questionsSnapshot: string;
	answers: string;
	classId: string;
	className: string;
	title: string;
	classStudyPackId: string | null;
	promptSkill: string;
	promptType: string;
};

type RawPracticeRow = {
	mode: "practice";
	attemptId: string;
	testId: string | null;
	studentId: string;
	studentName: string;
	submittedAt: Date | null;
	questionsSnapshot: string;
	answers: string;
	testTitle: string | null;
	testSkill: string | null;
};

type RawAttemptRow = RawAssignmentRow | RawPracticeRow;

type ParsedAttemptRow = {
	row: RawAttemptRow;
	questions: AssignmentQuestion[];
	answers: Record<string, string>;
};

export type LoadQuestionTypeStatsResult =
	| { ok: true; data: QuestionTypeStatsResponse }
	| { ok: false; status: 404; error: "student not found" | "class not found" };

function buildEmptyResponse(input: {
	scope: QuestionTypeStatsScope;
	query: QuestionTypeStatsQuery;
	scanLimit: number;
}): QuestionTypeStatsResponse {
	const aggregated = aggregateQuestionTypeStats([], {
		sortBy: input.query.sortBy,
		includeAtRiskStudents: !input.query.studentId,
	});
	return questionTypeStatsResponseSchema.parse({
		scope: input.scope,
		filters: input.query,
		scannedAttempts: 0,
		truncated: false,
		scanLimit: input.scanLimit,
		excludedAttempts: {
			shadowing: 0,
			corrupt: 0,
			unresolvedDeletedTest: 0,
		},
		summary: aggregated.summary,
		items: aggregated.items,
		insights: aggregated.insights,
		atRiskStudents: aggregated.atRiskStudents,
	});
}

export type EvaluateAutoGradableAttemptResult =
	| {
			ok: true;
			skill: QuestionTypeStatsSkill;
			questionEntries: EvaluatedQuestionTypeEntry[];
	  }
	| {
			ok: false;
			reason:
				| "shadowing"
				| "non_auto_skill"
				| "unresolved_deleted_test"
				| "skill_filtered";
	  };

/**
 * Pure helper dùng chung giữa `/api/analytics/question-types` và báo cáo học
 * tập tuần: loại shadowing, suy luận kỹ năng cho practice đề đã xóa, chấm lại
 * qua `gradeQuiz`, và trả mảng câu hỏi tự chấm không gồm shadowing.
 */
export function evaluateAutoGradableAttempt(input: {
	mode: "assignment" | "practice";
	questions: AssignmentQuestion[];
	answers: Record<string, string>;
	promptType: string;
	promptSkill?: string | null;
	testSkill?: string | null;
	skillFilter?: QuestionTypeStatsQuery["skill"];
}): EvaluateAutoGradableAttemptResult {
	const {
		mode,
		questions,
		answers,
		promptType,
		promptSkill,
		testSkill,
		skillFilter = "all",
	} = input;

	if (isShadowingQuiz(questions, promptType || undefined)) {
		return { ok: false, reason: "shadowing" };
	}

	const effectiveTypes = inferQuestionTypes(questions, promptType);
	let skill: QuestionTypeStatsSkill;
	if (mode === "assignment") {
		if (!promptSkill || !isAutoGradableSkill(promptSkill)) {
			return { ok: false, reason: "non_auto_skill" };
		}
		skill = promptSkill;
	} else if (testSkill !== null && testSkill !== undefined) {
		if (!isAutoGradableSkill(testSkill)) {
			return { ok: false, reason: "non_auto_skill" };
		}
		skill = testSkill;
	} else {
		const inferred = inferSkillFromQuestionTypes(effectiveTypes);
		if (!inferred) {
			return { ok: false, reason: "unresolved_deleted_test" };
		}
		if (skillFilter !== "all" && inferred !== skillFilter) {
			return { ok: false, reason: "skill_filtered" };
		}
		skill = inferred;
	}

	const grade = gradeQuiz(questions, answers, {
		promptType: promptType || undefined,
	});

	const questionEntries = questions
		.map((_q, index) => ({
			effectiveType: effectiveTypes[index] ?? promptType,
			verdict: grade.verdicts[index] ?? "skipped",
		}))
		.filter((q) => q.effectiveType.trim().toLowerCase() !== "shadowing");

	if (questionEntries.length === 0) {
		return { ok: false, reason: "shadowing" };
	}

	return { ok: true, skill, questionEntries };
}

export async function loadFallbackPromptTypesByTestId(
	db: Db,
	orgId: string,
	testIds: readonly string[],
): Promise<Map<string, string>> {
	const result = new Map<string, string>();
	const uniqueIds = [...new Set(testIds)];
	if (uniqueIds.length === 0) return result;

	const queries = chunkArray(uniqueIds, D1_IN_ARRAY_CHUNK).map((chunk) =>
		db
			.select({
				testId: sql<string>`${assignmentTestPart.testId}`.as("part_test_id"),
				promptType: sql<string>`${assignmentPrompt.type}`.as(
					"part_prompt_type",
				),
			})
			.from(assignmentTestPart)
			.innerJoin(
				assignmentPrompt,
				and(
					eq(assignmentPrompt.id, assignmentTestPart.promptId),
					eq(assignmentPrompt.orgId, orgId),
				),
			)
			.where(inArray(assignmentTestPart.testId, chunk))
			.orderBy(asc(assignmentTestPart.position), asc(assignmentTestPart.id)),
	);

	const [first, ...rest] = queries;
	if (!first) return result;
	const batches = await db.batch([first, ...rest]);
	for (const rows of batches) {
		for (const row of rows) {
			if (!result.has(row.testId)) {
				result.set(row.testId, row.promptType);
			}
		}
	}
	return result;
}

async function loadActiveStudentClassNames(
	db: Db,
	orgId: string,
	studentIds: readonly string[],
	classScope: ClassScope | null,
): Promise<Map<string, string[]>> {
	const result = new Map<string, Set<string>>();
	const uniqueIds = [...new Set(studentIds)];
	if (uniqueIds.length === 0) return new Map();

	const queries = chunkArray(uniqueIds, D1_IN_ARRAY_CHUNK).map((chunk) =>
		db
			.select({
				studentId: sql<string>`${enrollment.studentId}`.as("enr_student_id"),
				className: sql<string>`${classTable.name}`.as("enr_class_name"),
			})
			.from(enrollment)
			.innerJoin(
				classTable,
				and(eq(classTable.id, enrollment.classId), eq(classTable.orgId, orgId)),
			)
			.where(
				and(
					eq(enrollment.orgId, orgId),
					eq(enrollment.status, "active"),
					inArray(enrollment.studentId, chunk),
					classScope ? inScopeClass(classScope, enrollment.classId) : undefined,
				),
			),
	);

	const [first, ...rest] = queries;
	if (!first) return new Map();
	const batches = await db.batch([first, ...rest]);
	for (const rows of batches) {
		for (const row of rows) {
			let names = result.get(row.studentId);
			if (!names) {
				names = new Set();
				result.set(row.studentId, names);
			}
			names.add(row.className);
		}
	}

	const sorted = new Map<string, string[]>();
	for (const [studentId, names] of result) {
		sorted.set(
			studentId,
			[...names].sort((a, b) =>
				a.localeCompare(b, "vi", { sensitivity: "base" }),
			),
		);
	}
	return sorted;
}

export async function loadQuestionTypeStats(
	db: Db,
	orgId: string,
	query: QuestionTypeStatsQuery,
	options?: {
		now?: Date;
		maxAttemptsScan?: number;
		/** Có giá trị thì bài giao chỉ tính lớp được phân công, bài tự luyện chỉ
		 * tính học viên của các lớp đó. */
		classScope?: ClassScope | null;
	},
): Promise<LoadQuestionTypeStatsResult> {
	const now = options?.now ?? new Date();
	const classScope = options?.classScope ?? null;
	const scanLimit = options?.maxAttemptsScan ?? MAX_ATTEMPTS_SCAN;
	const fetchLimit = scanLimit + 1;

	// Step 1: Scope & cross-org guard (404) before any early empty return.
	let scopeStudent: { id: string; name: string } | null = null;
	let scopeClass: { id: string; name: string } | null = null;

	if (query.studentId && query.classId) {
		const [studentRows, classRows] = await db.batch([
			db
				.select({
					id: sql<string>`${student.id}`.as("scope_student_id"),
					name: sql<string>`${student.name}`.as("scope_student_name"),
				})
				.from(student)
				.where(and(eq(student.id, query.studentId), eq(student.orgId, orgId)))
				.limit(1),
			db
				.select({
					id: sql<string>`${classTable.id}`.as("scope_class_id"),
					name: sql<string>`${classTable.name}`.as("scope_class_name"),
				})
				.from(classTable)
				.where(
					and(eq(classTable.id, query.classId), eq(classTable.orgId, orgId)),
				)
				.limit(1),
		]);
		scopeStudent = studentRows[0] ?? null;
		scopeClass = classRows[0] ?? null;
	} else if (query.studentId) {
		const [row] = await db
			.select({
				id: sql<string>`${student.id}`.as("scope_student_id"),
				name: sql<string>`${student.name}`.as("scope_student_name"),
			})
			.from(student)
			.where(and(eq(student.id, query.studentId), eq(student.orgId, orgId)))
			.limit(1);
		scopeStudent = row ?? null;
	} else if (query.classId) {
		const [row] = await db
			.select({
				id: sql<string>`${classTable.id}`.as("scope_class_id"),
				name: sql<string>`${classTable.name}`.as("scope_class_name"),
			})
			.from(classTable)
			.where(and(eq(classTable.id, query.classId), eq(classTable.orgId, orgId)))
			.limit(1);
		scopeClass = row ?? null;
	}

	if (query.studentId && !scopeStudent) {
		return { ok: false, status: 404, error: "student not found" };
	}
	if (query.classId && !scopeClass) {
		return { ok: false, status: 404, error: "class not found" };
	}

	// Step 2: Vietnam UTC+7 period window.
	const periodFrom = periodStartUtc(query.period, now);
	const scopeKind: QuestionTypeStatsScope["kind"] =
		query.classId && query.studentId
			? "class_student"
			: query.classId
				? "class"
				: query.studentId
					? "student"
					: "org";

	const scope: QuestionTypeStatsScope = {
		kind: scopeKind,
		studentId: scopeStudent?.id ?? null,
		studentName: scopeStudent?.name ?? null,
		classId: scopeClass?.id ?? null,
		className: scopeClass?.name ?? null,
		classPracticeRule:
			query.classId && query.mode !== "assignment"
				? "active_enrolled_students"
				: null,
		periodFrom: periodFrom ? periodFrom.toISOString() : null,
	};

	// Step 3: When classId is set, resolve active students and apply to BOTH branches.
	let activeStudentChunks: string[][] | null = null;
	if (query.classId) {
		const enrollmentConds = [
			eq(enrollment.orgId, orgId),
			eq(enrollment.classId, query.classId),
			eq(enrollment.status, "active"),
			notLike(enrollment.studentId, "demo-student:%"),
		];
		if (query.studentId) {
			enrollmentConds.push(eq(enrollment.studentId, query.studentId));
		}
		const activeRows = await db
			.select({ studentId: enrollment.studentId })
			.from(enrollment)
			.where(and(...enrollmentConds));
		const activeStudentIds = [...new Set(activeRows.map((r) => r.studentId))];
		if (activeStudentIds.length === 0) {
			return {
				ok: true,
				data: buildEmptyResponse({ scope, query, scanLimit }),
			};
		}
		activeStudentChunks = chunkArray(activeStudentIds, D1_IN_ARRAY_CHUNK);
	}

	// Step 4: Minimal-column D1 queries (no essay/passage/transcript/optionBankSnapshot).
	const skillFilterList =
		query.skill === "all" ? [...AUTO_GRADABLE_SKILLS] : [query.skill];

	const submittedConds = [
		eq(quizAttempt.orgId, orgId),
		eq(quizAttempt.status, "submitted"),
		isNotNull(quizAttempt.submittedAt),
		notLike(quizAttempt.id, "demo-attempt:%"),
		notLike(quizAttempt.studentId, "demo-student:%"),
		ne(quizAttempt.questionsSnapshot, ""),
		ne(quizAttempt.questionsSnapshot, "[]"),
	];
	if (periodFrom) submittedConds.push(gte(quizAttempt.submittedAt, periodFrom));
	if (query.studentId) {
		submittedConds.push(eq(quizAttempt.studentId, query.studentId));
	}

	const buildAssignmentQuery = (studentIdChunk?: readonly string[]) =>
		db
			.select({
				attemptId: sql<string>`${quizAttempt.id}`.as("attempt_id"),
				testId: sql<string | null>`${quizAttempt.testId}`.as("test_id"),
				studentId: sql<string>`${student.id}`.as("student_id"),
				studentName: sql<string>`${student.name}`.as("student_name"),
				submittedAt: quizAttempt.submittedAt,
				questionsSnapshot: quizAttempt.questionsSnapshot,
				answers: quizAttempt.answers,
				classId: sql<string>`${classAssignment.classId}`.as("class_id"),
				className: sql<string>`${classTable.name}`.as("class_name"),
				title: sql<string>`${classAssignment.title}`.as("assignment_title"),
				classStudyPackId: classAssignment.classStudyPackId,
				promptSkill: sql<string>`${assignmentPrompt.skill}`.as("prompt_skill"),
				promptType: sql<string>`${assignmentPrompt.type}`.as("prompt_type"),
			})
			.from(quizAttempt)
			.innerJoin(
				classAssignment,
				and(
					eq(classAssignment.id, quizAttempt.assignmentId),
					eq(classAssignment.orgId, orgId),
				),
			)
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
			.innerJoin(
				student,
				and(eq(student.id, quizAttempt.studentId), eq(student.orgId, orgId)),
			)
			.where(
				and(
					...submittedConds,
					eq(quizAttempt.mode, "assignment"),
					classScope
						? inScopeClass(classScope, classAssignment.classId)
						: undefined,
					inArray(assignmentPrompt.skill, skillFilterList),
					...(query.classId
						? [eq(classAssignment.classId, query.classId)]
						: []),
					...(studentIdChunk
						? [inArray(quizAttempt.studentId, [...studentIdChunk])]
						: []),
				),
			)
			.orderBy(desc(quizAttempt.submittedAt), desc(quizAttempt.id))
			.limit(fetchLimit);

	const buildPracticeQuery = (studentIdChunk?: readonly string[]) =>
		db
			.select({
				attemptId: sql<string>`${quizAttempt.id}`.as("attempt_id"),
				testId: sql<string | null>`${quizAttempt.testId}`.as("test_id"),
				studentId: sql<string>`${student.id}`.as("student_id"),
				studentName: sql<string>`${student.name}`.as("student_name"),
				submittedAt: quizAttempt.submittedAt,
				questionsSnapshot: quizAttempt.questionsSnapshot,
				answers: quizAttempt.answers,
				testTitle: sql<string | null>`${assignmentTest.title}`.as("test_title"),
				testSkill: sql<string | null>`${assignmentTest.skill}`.as("test_skill"),
			})
			.from(quizAttempt)
			.leftJoin(
				assignmentTest,
				and(
					eq(assignmentTest.id, quizAttempt.testId),
					eq(assignmentTest.orgId, orgId),
				),
			)
			.innerJoin(
				student,
				and(eq(student.id, quizAttempt.studentId), eq(student.orgId, orgId)),
			)
			.where(
				and(
					...submittedConds,
					eq(quizAttempt.mode, "practice"),
					classScope
						? inScopeStudent(classScope, quizAttempt.studentId)
						: undefined,
					or(
						isNull(quizAttempt.testId),
						inArray(assignmentTest.skill, skillFilterList),
					),
					...(studentIdChunk
						? [inArray(quizAttempt.studentId, [...studentIdChunk])]
						: []),
				),
			)
			.orderBy(desc(quizAttempt.submittedAt), desc(quizAttempt.id))
			.limit(fetchLimit);

	const runAssignmentBatch = async (): Promise<{
		rows: RawAssignmentRow[];
		hitLimit: boolean;
	}> => {
		if (query.mode === "practice") return { rows: [], hitLimit: false };
		const queries = activeStudentChunks
			? activeStudentChunks.map((chunk) => buildAssignmentQuery(chunk))
			: [buildAssignmentQuery()];
		const [first, ...rest] = queries;
		if (!first) return { rows: [], hitLimit: false };
		const batches = await db.batch([first, ...rest]);
		let hitLimit = false;
		const rows: RawAssignmentRow[] = [];
		for (const batch of batches) {
			if (batch.length > scanLimit) hitLimit = true;
			for (const row of batch) {
				rows.push({ mode: "assignment", ...row });
			}
		}
		return { rows, hitLimit };
	};

	const runPracticeBatch = async (): Promise<{
		rows: RawPracticeRow[];
		hitLimit: boolean;
	}> => {
		if (query.mode === "assignment") return { rows: [], hitLimit: false };
		const queries = activeStudentChunks
			? activeStudentChunks.map((chunk) => buildPracticeQuery(chunk))
			: [buildPracticeQuery()];
		const [first, ...rest] = queries;
		if (!first) return { rows: [], hitLimit: false };
		const batches = await db.batch([first, ...rest]);
		let hitLimit = false;
		const rows: RawPracticeRow[] = [];
		for (const batch of batches) {
			if (batch.length > scanLimit) hitLimit = true;
			for (const row of batch) {
				rows.push({ mode: "practice", ...row });
			}
		}
		return { rows, hitLimit };
	};

	const [assignmentResult, practiceResult] = await Promise.all([
		runAssignmentBatch(),
		runPracticeBatch(),
	]);

	const merged: RawAttemptRow[] = [
		...assignmentResult.rows,
		...practiceResult.rows,
	];
	merged.sort((a, b) => {
		const aTime = a.submittedAt ? a.submittedAt.getTime() : 0;
		const bTime = b.submittedAt ? b.submittedAt.getTime() : 0;
		if (bTime !== aTime) return bTime - aTime;
		return b.attemptId.localeCompare(a.attemptId);
	});

	const truncated =
		assignmentResult.hitLimit ||
		practiceResult.hitLimit ||
		merged.length > scanLimit;
	const selected = merged.slice(0, scanLimit);

	// Step 5: Strict JSON parse + lazy fallback for legacy practice tests missing q.type.
	const excluded = {
		shadowing: 0,
		corrupt: 0,
		unresolvedDeletedTest: 0,
	};

	const parsedRows: ParsedAttemptRow[] = [];
	const missingTypeTestIds: string[] = [];

	for (const row of selected) {
		if (!row.submittedAt) {
			excluded.corrupt += 1;
			continue;
		}
		const qs = safeParseQuestionsSnapshot(row.questionsSnapshot, row.attemptId);
		const ans = safeParseAnswersStrict(row.answers, row.attemptId);
		if (!qs.ok || !ans.ok) {
			excluded.corrupt += 1;
			continue;
		}
		if (
			row.mode === "practice" &&
			row.testId !== null &&
			qs.questions.some((q) => !q.type?.trim())
		) {
			missingTypeTestIds.push(row.testId);
		}
		parsedRows.push({ row, questions: qs.questions, answers: ans.answers });
	}

	const fallbackTypeByTestId = await loadFallbackPromptTypesByTestId(
		db,
		orgId,
		missingTypeTestIds,
	);

	// Step 6: Filter shadowing / deleted-test ambiguity and grade via gradeQuiz.
	const evaluated: EvaluatedQuestionTypeAttempt[] = [];
	for (const { row, questions, answers } of parsedRows) {
		if (!row.submittedAt) continue;
		const promptType =
			row.mode === "assignment"
				? row.promptType
				: row.testId !== null
					? (fallbackTypeByTestId.get(row.testId) ?? "")
					: "";

		const evalResult = evaluateAutoGradableAttempt({
			mode: row.mode,
			questions,
			answers,
			promptType,
			promptSkill: row.mode === "assignment" ? row.promptSkill : null,
			testSkill: row.mode === "practice" ? row.testSkill : null,
			skillFilter: query.skill,
		});
		if (!evalResult.ok) {
			if (evalResult.reason === "shadowing") excluded.shadowing += 1;
			if (evalResult.reason === "unresolved_deleted_test") {
				excluded.unresolvedDeletedTest += 1;
			}
			continue;
		}

		evaluated.push({
			attemptId: row.attemptId,
			mode: row.mode,
			isStudyPack:
				row.mode === "assignment" ? row.classStudyPackId !== null : false,
			title:
				row.mode === "assignment"
					? row.title
					: (row.testTitle ?? DELETED_TEST_TITLE),
			studentId: row.studentId,
			studentName: row.studentName,
			classId: row.mode === "assignment" ? row.classId : null,
			className: row.mode === "assignment" ? row.className : null,
			submittedAt: row.submittedAt.toISOString(),
			skill: evalResult.skill,
			// Bài tự luyện không thuộc lớp nào nên phạm vi theo lớp không mở được.
			canOpenReview: !(
				row.mode === "practice" &&
				(row.testId === null || classScope !== null)
			),
			questions: evalResult.questionEntries,
		});
	}

	// Step 7: Aggregate and enrich atRiskStudents with active classNames.
	const initialAggregated = aggregateQuestionTypeStats(evaluated, {
		sortBy: query.sortBy,
		includeAtRiskStudents: !query.studentId,
	});

	let atRiskStudents = initialAggregated.atRiskStudents;
	if (atRiskStudents.length > 0) {
		const classNamesByStudent = await loadActiveStudentClassNames(
			db,
			orgId,
			atRiskStudents.map((item) => item.studentId),
			classScope,
		);
		atRiskStudents = atRiskStudents.map((item) => ({
			...item,
			classNames: classNamesByStudent.get(item.studentId) ?? [],
		}));
	}

	// Step 8: Assemble & validate response.
	const response: QuestionTypeStatsResponse = {
		scope,
		filters: query,
		scannedAttempts: selected.length,
		truncated,
		scanLimit,
		excludedAttempts: excluded,
		summary: initialAggregated.summary,
		items: initialAggregated.items,
		insights: initialAggregated.insights,
		atRiskStudents,
	};

	return {
		ok: true,
		data: questionTypeStatsResponseSchema.parse(response),
	};
}
