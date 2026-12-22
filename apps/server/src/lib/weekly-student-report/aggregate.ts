import {
	essayTaskOf,
	formatOverallGradeBadge,
	gradeScaleOf,
	gradingScaleForClassType,
	hasGradableTask,
	isGradingScale,
	overallScoreForScale,
} from "@teacher-os/api/lib/ielts-band";
import {
	canonicalizeQuestionStatType,
	classifyQuestionTypePriority,
	compareQuestionTypeStatItems,
	computeAccuracyErrorRates,
	QUESTION_TYPE_SKILL_LABELS,
	type QuestionTypeStatsSkill,
	questionStatTypeLabel,
} from "@teacher-os/api/question-type-stats-contracts";
import {
	evaluateAssignmentDeadline,
	vietnamSessionEndMs,
} from "@teacher-os/api/vietnam-date";
import {
	createEmptyWeeklyReportSummary,
	evaluateStudentWeeklyAttention,
	MAX_WEEKLY_ATTEMPTS_SCAN,
	sortWeeklyReportStudents,
	WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX,
	WEEKLY_REPORT_TOP_WEAKEST_TYPES_MAX,
	type WeeklyReportStudentClass,
	type WeeklyReportStudentItem,
	type WeeklyReportStudentRecentGrade,
	type WeeklyReportSummary,
	type WeeklyReportWeakQuestionType,
	type WeeklyReportWindow,
} from "@teacher-os/api/weekly-student-report-contracts";
import {
	assignmentPrompt,
	assignmentTest,
	classAssignment,
	classAssignmentTarget,
	classStudyPack,
	classTable,
	enrollment,
	lesson,
	quizAttempt,
	student,
	vocabReviewLog,
} from "@teacher-os/db/schema/index";
import {
	and,
	desc,
	eq,
	gte,
	inArray,
	isNotNull,
	isNull,
	lt,
	lte,
	notLike,
	or,
	sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../../app";
import { sanitizeInlineText } from "../notifications/teacher-submission-notify";
import {
	chunkArray,
	D1_IN_ARRAY_CHUNK,
	evaluateAutoGradableAttempt,
	loadFallbackPromptTypesByTestId,
	safeParseAnswersStrict,
	safeParseQuestionsSnapshot,
} from "../question-type-stats-service";

const MAX_BATCH_STATEMENTS = 20;
const MAX_ATTENDANCE_NOTES = 2;
const MAX_ATTENDANCE_NOTE_LEN = 120;
const MAX_RECENT_GRADES = 2;

export interface WeeklyStudentReportAggregation {
	window: WeeklyReportWindow;
	summary: WeeklyReportSummary;
	students: WeeklyReportStudentItem[];
	truncated: boolean;
	excludedCorruptAttempts: number;
}

interface CohortRow {
	enrollmentId: string;
	classId: string;
	className: string;
	classType: string;
	studentId: string;
	studentName: string;
}

interface LessonAggRow {
	lessonId: string;
	classId: string;
	enrollmentId: string;
	date: string | null;
	time: string;
	dur: number;
	status: string;
	attendance: string | null;
	attendanceNote: string | null;
}

interface AssignmentAggRow {
	assignmentId: string;
	classId: string;
	due: string;
	dueAt: number | null;
	availableAt: number | null;
	classStudyPackId: string | null;
	studentId: string;
	submittedAt: string | null;
	studyPackStatus: string | null;
	studyPackCancelledAt: number | null;
}

interface AssignmentAttemptRow {
	attemptId: string;
	assignmentId: string | null;
	testId: string | null;
	studentId: string;
	submittedAt: number | null;
	gradedAt: number | null;
	gradeScores: string | null;
	gradeScale: string;
	questionsSnapshot: string;
	answers: string;
	classType: string;
	title: string;
	promptSkill: string;
	promptType: string;
	writingPart: string | null;
}

interface PracticeAttemptRow {
	attemptId: string;
	testId: string | null;
	studentId: string;
	submittedAt: number | null;
	questionsSnapshot: string;
	answers: string;
	testSkill: string | null;
}

interface EarlierGradedAttemptRow {
	attemptId: string;
	studentId: string;
	gradedAt: number | null;
	gradeScores: string | null;
	gradeScale: string;
	classType: string;
	title: string;
	promptSkill: string;
	writingPart: string | null;
}

interface VocabAggRow {
	studentId: string;
	totalReviews: number;
	goodReviews: number;
	newWordsLearned: number;
	uniqueCards: number;
	totalDurationMs: number;
}

interface WeakTypeCounter {
	key: string;
	skill: QuestionTypeStatsSkill;
	questionType: string;
	label: string;
	totalQuestions: number;
	correctCount: number;
	wrongCount: number;
	skippedCount: number;
}

interface StudentAccumulator {
	studentId: string;
	studentName: string;
	classesById: Map<string, WeeklyReportStudentClass>;
	enrollmentIds: Set<string>;
	attendance: {
		presentCount: number;
		lateCount: number;
		excusedCount: number;
		excusedShiftCount: number;
		unexcusedCount: number;
		unmarkedCount: number;
		upcomingRemainingCount: number;
		notesWithDate: Array<{ date: string; note: string }>;
	};
	assignments: {
		seenIds: Set<string>;
		dueCount: number;
		submittedCount: number;
		submittedLateCount: number;
		overdueUnsubmittedCount: number;
		homeworkDueCount: number;
		homeworkSubmittedCount: number;
		studyPackDueCount: number;
		studyPackSubmittedCount: number;
	};
	attempts: {
		assignmentSubmitted: number;
		practiceSubmitted: number;
		pendingGradingCount: number;
		gradedByAttemptId: Map<
			string,
			{ gradedAtMs: number; grade: WeeklyReportStudentRecentGrade }
		>;
	};
	objective: {
		totalQuestions: number;
		correctCount: number;
		wrongCount: number;
		skippedCount: number;
		byType: Map<string, WeakTypeCounter>;
	};
	vocab: {
		totalReviews: number;
		goodReviews: number;
		newWordsLearned: number;
		uniqueCards: number;
		totalDurationMs: number;
	};
}

function toEpochMs(value: unknown): number | null {
	if (value === null || value === undefined) return null;
	if (typeof value === "number") return Number.isFinite(value) ? value : null;
	if (typeof value === "bigint") return Number(value);
	if (value instanceof Date) {
		const ms = value.getTime();
		return Number.isFinite(ms) ? ms : null;
	}
	if (typeof value === "string") {
		const num = Number(value);
		if (Number.isFinite(num)) return num;
		const parsed = Date.parse(value);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

function parseGradeBadge(input: {
	gradeScores: string | null;
	gradeScale: string;
	classType: string;
}): string | null {
	if (!input.gradeScores) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(input.gradeScores);
	} catch {
		return null;
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		return null;
	}
	const scores = Object.values(parsed as Record<string, unknown>).filter(
		(v): v is number => typeof v === "number" && Number.isFinite(v),
	);
	if (scores.length === 0) return null;
	const scale = isGradingScale(input.gradeScale)
		? gradeScaleOf({ scale: input.gradeScale })
		: gradingScaleForClassType(input.classType);
	const overall = overallScoreForScale(scores, scale);
	return formatOverallGradeBadge(overall, scale);
}

async function runBatchedQueries(
	db: Db,
	queries: BatchItem<"sqlite">[],
): Promise<unknown[][]> {
	if (queries.length === 0) return [];
	const results: unknown[][] = [];
	for (const wave of chunkArray(queries, MAX_BATCH_STATEMENTS)) {
		const [first, ...rest] = wave;
		if (!first) continue;
		const batchResult = await db.batch([first, ...rest]);
		for (const rows of batchResult) {
			results.push(rows as unknown[]);
		}
	}
	return results;
}

function recordObjectiveEntries(
	acc: StudentAccumulator,
	skill: QuestionTypeStatsSkill,
	entries: ReadonlyArray<{
		effectiveType: string;
		verdict: "correct" | "wrong" | "skipped";
	}>,
): void {
	for (const entry of entries) {
		const canonicalType = canonicalizeQuestionStatType(
			skill,
			entry.effectiveType,
		);
		const key = `${skill}:${canonicalType}`;
		let bucket = acc.objective.byType.get(key);
		if (!bucket) {
			bucket = {
				key,
				skill,
				questionType: canonicalType,
				label: questionStatTypeLabel(canonicalType),
				totalQuestions: 0,
				correctCount: 0,
				wrongCount: 0,
				skippedCount: 0,
			};
			acc.objective.byType.set(key, bucket);
		}
		acc.objective.totalQuestions += 1;
		bucket.totalQuestions += 1;
		if (entry.verdict === "correct") {
			acc.objective.correctCount += 1;
			bucket.correctCount += 1;
		} else if (entry.verdict === "wrong") {
			acc.objective.wrongCount += 1;
			bucket.wrongCount += 1;
		} else {
			acc.objective.skippedCount += 1;
			bucket.skippedCount += 1;
		}
	}
}

function recordGradedAttempt(
	acc: StudentAccumulator,
	input: {
		attemptId: string;
		gradedAtMs: number;
		gradeScores: string | null;
		gradeScale: string;
		classType: string;
		title: string;
		promptSkill: string;
		writingPart: string | null;
	},
): void {
	if (acc.attempts.gradedByAttemptId.has(input.attemptId)) return;
	const badge = parseGradeBadge({
		gradeScores: input.gradeScores,
		gradeScale: input.gradeScale,
		classType: input.classType,
	});
	if (!badge) return;
	const essayTask = essayTaskOf({
		skill: input.promptSkill,
		writingPart: input.writingPart,
	});
	const skill = essayTask ? essayTask.skill : input.promptSkill;
	acc.attempts.gradedByAttemptId.set(input.attemptId, {
		gradedAtMs: input.gradedAtMs,
		grade: {
			attemptId: input.attemptId,
			title: sanitizeInlineText(input.title, "Bài tập", 80),
			skill,
			badge,
			gradedAt: new Date(input.gradedAtMs).toISOString(),
		},
	});
}

/**
 * Tổng hợp dữ liệu báo cáo học tập tuần cho toàn bộ học viên active của `orgId`
 * trong O(1) vòng round-trip D1 (không N+1), tuân thủ R-04, R-05, R-06.
 */
export async function aggregateWeeklyStudentReport(
	db: Db,
	orgId: string,
	window: WeeklyReportWindow,
	options?: { maxAttemptsScan?: number },
): Promise<WeeklyStudentReportAggregation> {
	const scanLimit = options?.maxAttemptsScan ?? MAX_WEEKLY_ATTEMPTS_SCAN;
	const fetchLimit = scanLimit + 1;
	const periodStartMs = window.periodStartAt.getTime();
	const periodEndMs = window.periodEndAt.getTime();

	// Round-trip 1 (Q1): active cohort (enrollment active ⋈ class active, loại demo-student:%)
	const cohortRows: CohortRow[] = await db
		.select({
			enrollmentId: sql<string>`${enrollment.id}`.as("enr_id"),
			classId: sql<string>`${classTable.id}`.as("cls_id"),
			className: sql<string>`${classTable.name}`.as("cls_name"),
			classType: sql<string>`${classTable.type}`.as("cls_type"),
			studentId: sql<string>`${student.id}`.as("stu_id"),
			studentName: sql<string>`${student.name}`.as("stu_name"),
		})
		.from(enrollment)
		.innerJoin(
			classTable,
			and(
				eq(classTable.id, enrollment.classId),
				eq(classTable.orgId, orgId),
				eq(classTable.status, "active"),
			),
		)
		.innerJoin(
			student,
			and(eq(student.id, enrollment.studentId), eq(student.orgId, orgId)),
		)
		.where(
			and(
				eq(enrollment.orgId, orgId),
				eq(enrollment.status, "active"),
				notLike(student.id, "demo-student:%"),
			),
		);

	if (cohortRows.length === 0) {
		return {
			window,
			summary: createEmptyWeeklyReportSummary(),
			students: [],
			truncated: false,
			excludedCorruptAttempts: 0,
		};
	}

	const accumulators = new Map<string, StudentAccumulator>();
	const activeEnrollmentIds = new Set<string>();
	const activeStudentIdsByClass = new Map<string, Set<string>>();
	const classIdsSet = new Set<string>();

	for (const row of cohortRows) {
		classIdsSet.add(row.classId);
		activeEnrollmentIds.add(row.enrollmentId);
		let classStudents = activeStudentIdsByClass.get(row.classId);
		if (!classStudents) {
			classStudents = new Set();
			activeStudentIdsByClass.set(row.classId, classStudents);
		}
		classStudents.add(row.studentId);

		let acc = accumulators.get(row.studentId);
		if (!acc) {
			acc = {
				studentId: row.studentId,
				studentName: row.studentName,
				classesById: new Map(),
				enrollmentIds: new Set(),
				attendance: {
					presentCount: 0,
					lateCount: 0,
					excusedCount: 0,
					excusedShiftCount: 0,
					unexcusedCount: 0,
					unmarkedCount: 0,
					upcomingRemainingCount: 0,
					notesWithDate: [],
				},
				assignments: {
					seenIds: new Set(),
					dueCount: 0,
					submittedCount: 0,
					submittedLateCount: 0,
					overdueUnsubmittedCount: 0,
					homeworkDueCount: 0,
					homeworkSubmittedCount: 0,
					studyPackDueCount: 0,
					studyPackSubmittedCount: 0,
				},
				attempts: {
					assignmentSubmitted: 0,
					practiceSubmitted: 0,
					pendingGradingCount: 0,
					gradedByAttemptId: new Map(),
				},
				objective: {
					totalQuestions: 0,
					correctCount: 0,
					wrongCount: 0,
					skippedCount: 0,
					byType: new Map(),
				},
				vocab: {
					totalReviews: 0,
					goodReviews: 0,
					newWordsLearned: 0,
					uniqueCards: 0,
					totalDurationMs: 0,
				},
			};
			accumulators.set(row.studentId, acc);
		}
		acc.enrollmentIds.add(row.enrollmentId);
		acc.classesById.set(row.classId, {
			classId: row.classId,
			className: row.className,
			classType: row.classType,
		});
	}

	const classChunks = chunkArray([...classIdsSet], D1_IN_ARRAY_CHUNK);
	const studentChunks = chunkArray([...accumulators.keys()], D1_IN_ARRAY_CHUNK);

	// Round-trip 2: gom Q2, Q3, Q4A, Q4B, Q4D, Q5 vào db.batch (đợt <= 20 statement)
	const batchQueries: BatchItem<"sqlite">[] = [];
	const queryKinds: Array<"q2" | "q3" | "q4a" | "q4b" | "q4d" | "q5"> = [];

	// Q2: lesson (dùng unary `+org_id` để SQLite luôn seek `lesson_class_date_idx`)
	for (const chunk of classChunks) {
		batchQueries.push(
			db
				.select({
					lessonId: sql<string>`${lesson.id}`.as("lsn_id"),
					classId: sql<string>`${lesson.classId}`.as("lsn_class_id"),
					enrollmentId: sql<string>`${lesson.enrollmentId}`.as(
						"lsn_enrollment_id",
					),
					date: sql<string | null>`${lesson.date}`.as("lsn_date"),
					time: sql<string>`${lesson.time}`.as("lsn_time"),
					dur: sql<number>`${lesson.dur}`.as("lsn_dur"),
					status: sql<string>`${lesson.status}`.as("lsn_status"),
					attendance: sql<string | null>`${lesson.attendance}`.as(
						"lsn_attendance",
					),
					attendanceNote: sql<string | null>`${lesson.attendanceNote}`.as(
						"lsn_attendance_note",
					),
				})
				.from(lesson)
				.where(
					and(
						sql`+${lesson.orgId} = ${orgId}`,
						inArray(lesson.classId, chunk),
						gte(lesson.date, window.weekStartISO),
						lte(lesson.date, window.effectiveEndDateISO),
					),
				),
		);
		queryKinds.push("q2");
	}

	// Q3: class_assignment ⋈ class_assignment_target LEFT JOIN class_study_pack
	for (const chunk of classChunks) {
		batchQueries.push(
			db
				.select({
					assignmentId: sql<string>`${classAssignment.id}`.as("ca_id"),
					classId: sql<string>`${classAssignment.classId}`.as("ca_class_id"),
					due: sql<string>`${classAssignment.due}`.as("ca_due"),
					dueAt: sql<number | null>`${classAssignment.dueAt}`.as("ca_due_at"),
					availableAt: sql<number | null>`${classAssignment.availableAt}`.as(
						"ca_available_at",
					),
					classStudyPackId: sql<
						string | null
					>`${classAssignment.classStudyPackId}`.as("ca_pack_id"),
					studentId: sql<string>`${classAssignmentTarget.studentId}`.as(
						"cat_student_id",
					),
					submittedAt: sql<
						string | null
					>`${classAssignmentTarget.submittedAt}`.as("cat_submitted_at"),
					studyPackStatus: sql<string | null>`${classStudyPack.status}`.as(
						"csp_status",
					),
					studyPackCancelledAt: sql<
						number | null
					>`${classStudyPack.cancelledAt}`.as("csp_cancelled_at"),
				})
				.from(classAssignment)
				.innerJoin(
					classAssignmentTarget,
					and(
						eq(classAssignmentTarget.assignmentId, classAssignment.id),
						eq(classAssignmentTarget.orgId, orgId),
					),
				)
				.leftJoin(
					classStudyPack,
					and(
						eq(classStudyPack.id, classAssignment.classStudyPackId),
						eq(classStudyPack.orgId, orgId),
					),
				)
				.where(
					and(
						eq(classAssignment.orgId, orgId),
						inArray(classAssignment.classId, chunk),
						or(
							and(
								isNotNull(classAssignment.dueAt),
								gte(classAssignment.dueAt, window.periodStartAt),
								lt(classAssignment.dueAt, window.periodEndAt),
							),
							and(
								isNull(classAssignment.dueAt),
								gte(classAssignment.due, window.weekStartISO),
								lte(classAssignment.due, window.effectiveEndDateISO),
							),
						),
					),
				),
		);
		queryKinds.push("q3");
	}

	// Q4A: quiz_attempt mode='assignment' (unary `+status` -> `quiz_attempt_student_mode_idx`)
	for (const chunk of studentChunks) {
		batchQueries.push(
			db
				.select({
					attemptId: sql<string>`${quizAttempt.id}`.as("qa_id"),
					assignmentId: sql<string | null>`${quizAttempt.assignmentId}`.as(
						"qa_assignment_id",
					),
					testId: sql<string | null>`${quizAttempt.testId}`.as("qa_test_id"),
					studentId: sql<string>`${quizAttempt.studentId}`.as("qa_student_id"),
					submittedAt: sql<number | null>`${quizAttempt.submittedAt}`.as(
						"qa_submitted_at",
					),
					gradedAt: sql<number | null>`${quizAttempt.gradedAt}`.as(
						"qa_graded_at",
					),
					gradeScores: sql<string | null>`${quizAttempt.gradeScores}`.as(
						"qa_grade_scores",
					),
					gradeScale: sql<string>`${quizAttempt.gradeScale}`.as(
						"qa_grade_scale",
					),
					questionsSnapshot: sql<string>`${quizAttempt.questionsSnapshot}`.as(
						"qa_questions_snapshot",
					),
					answers: sql<string>`${quizAttempt.answers}`.as("qa_answers"),
					classType: sql<string>`${classTable.type}`.as("qa_class_type"),
					title: sql<string>`${classAssignment.title}`.as("qa_title"),
					promptSkill: sql<string>`${assignmentPrompt.skill}`.as(
						"qa_prompt_skill",
					),
					promptType: sql<string>`${assignmentPrompt.type}`.as(
						"qa_prompt_type",
					),
					writingPart: sql<string | null>`${assignmentPrompt.writingPart}`.as(
						"qa_writing_part",
					),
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
				.where(
					and(
						eq(quizAttempt.orgId, orgId),
						inArray(quizAttempt.studentId, chunk),
						eq(quizAttempt.mode, "assignment"),
						sql`+${quizAttempt.status} = 'submitted'`,
						isNotNull(quizAttempt.submittedAt),
						gte(quizAttempt.submittedAt, window.periodStartAt),
						lt(quizAttempt.submittedAt, window.periodEndAt),
						notLike(quizAttempt.id, "demo-attempt:%"),
					),
				)
				.orderBy(desc(quizAttempt.submittedAt), desc(quizAttempt.id))
				.limit(fetchLimit),
		);
		queryKinds.push("q4a");
	}

	// Q4B: quiz_attempt mode='practice' (unary `+status` -> `quiz_attempt_student_mode_idx`)
	for (const chunk of studentChunks) {
		batchQueries.push(
			db
				.select({
					attemptId: sql<string>`${quizAttempt.id}`.as("qp_id"),
					testId: sql<string | null>`${quizAttempt.testId}`.as("qp_test_id"),
					studentId: sql<string>`${quizAttempt.studentId}`.as("qp_student_id"),
					submittedAt: sql<number | null>`${quizAttempt.submittedAt}`.as(
						"qp_submitted_at",
					),
					questionsSnapshot: sql<string>`${quizAttempt.questionsSnapshot}`.as(
						"qp_questions_snapshot",
					),
					answers: sql<string>`${quizAttempt.answers}`.as("qp_answers"),
					testSkill: sql<string | null>`${assignmentTest.skill}`.as(
						"qp_test_skill",
					),
				})
				.from(quizAttempt)
				.leftJoin(
					assignmentTest,
					and(
						eq(assignmentTest.id, quizAttempt.testId),
						eq(assignmentTest.orgId, orgId),
					),
				)
				.where(
					and(
						eq(quizAttempt.orgId, orgId),
						inArray(quizAttempt.studentId, chunk),
						eq(quizAttempt.mode, "practice"),
						sql`+${quizAttempt.status} = 'submitted'`,
						isNotNull(quizAttempt.submittedAt),
						gte(quizAttempt.submittedAt, window.periodStartAt),
						lt(quizAttempt.submittedAt, window.periodEndAt),
						notLike(quizAttempt.id, "demo-attempt:%"),
					),
				)
				.orderBy(desc(quizAttempt.submittedAt), desc(quizAttempt.id))
				.limit(fetchLimit),
		);
		queryKinds.push("q4b");
	}

	// Q4D: bài assignment nộp tuần trước nhưng được chấm trong tuần này (cột nhẹ)
	for (const chunk of studentChunks) {
		batchQueries.push(
			db
				.select({
					attemptId: sql<string>`${quizAttempt.id}`.as("qg_id"),
					studentId: sql<string>`${quizAttempt.studentId}`.as("qg_student_id"),
					gradedAt: sql<number | null>`${quizAttempt.gradedAt}`.as(
						"qg_graded_at",
					),
					gradeScores: sql<string | null>`${quizAttempt.gradeScores}`.as(
						"qg_grade_scores",
					),
					gradeScale: sql<string>`${quizAttempt.gradeScale}`.as(
						"qg_grade_scale",
					),
					classType: sql<string>`${classTable.type}`.as("qg_class_type"),
					title: sql<string>`${classAssignment.title}`.as("qg_title"),
					promptSkill: sql<string>`${assignmentPrompt.skill}`.as(
						"qg_prompt_skill",
					),
					writingPart: sql<string | null>`${assignmentPrompt.writingPart}`.as(
						"qg_writing_part",
					),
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
				.where(
					and(
						eq(quizAttempt.orgId, orgId),
						inArray(quizAttempt.studentId, chunk),
						eq(quizAttempt.mode, "assignment"),
						sql`+${quizAttempt.status} = 'submitted'`,
						isNotNull(quizAttempt.gradedAt),
						gte(quizAttempt.gradedAt, window.periodStartAt),
						lt(quizAttempt.gradedAt, window.periodEndAt),
						lt(quizAttempt.submittedAt, window.periodStartAt),
						notLike(quizAttempt.id, "demo-attempt:%"),
					),
				)
				.limit(fetchLimit),
		);
		queryKinds.push("q4d");
	}

	// Q5: vocab_review_log gom hoàn toàn trên SQLite/D1 bằng GROUP BY
	for (const chunk of studentChunks) {
		batchQueries.push(
			db
				.select({
					studentId: sql<string>`${vocabReviewLog.studentId}`.as(
						"vrl_student_id",
					),
					totalReviews: sql<number>`count(*)`.as("total_reviews"),
					goodReviews:
						sql<number>`sum(case when ${vocabReviewLog.grade} = 'good' then 1 else 0 end)`.as(
							"good_reviews",
						),
					newWordsLearned:
						sql<number>`count(distinct case when ${vocabReviewLog.sessionKind} = 'learn' then ${vocabReviewLog.cardId} end)`.as(
							"new_words_learned",
						),
					uniqueCards: sql<number>`count(distinct ${vocabReviewLog.cardId})`.as(
						"unique_cards",
					),
					totalDurationMs:
						sql<number>`coalesce(sum(${vocabReviewLog.durationMs}), 0)`.as(
							"total_duration_ms",
						),
				})
				.from(vocabReviewLog)
				.where(
					and(
						inArray(vocabReviewLog.studentId, chunk),
						gte(vocabReviewLog.reviewedAt, window.periodStartAt),
						lt(vocabReviewLog.reviewedAt, window.periodEndAt),
					),
				)
				.groupBy(vocabReviewLog.studentId),
		);
		queryKinds.push("q5");
	}

	const batchResults = await runBatchedQueries(db, batchQueries);

	const lessonRows: LessonAggRow[] = [];
	const assignmentRows: AssignmentAggRow[] = [];
	const assignmentAttemptRows: AssignmentAttemptRow[] = [];
	const practiceAttemptRows: PracticeAttemptRow[] = [];
	const earlierGradedRows: EarlierGradedAttemptRow[] = [];
	const vocabRows: VocabAggRow[] = [];

	let assignmentHitLimit = false;
	let practiceHitLimit = false;

	for (let i = 0; i < queryKinds.length; i += 1) {
		const kind = queryKinds[i];
		const rows = batchResults[i] ?? [];
		if (kind === "q2") {
			lessonRows.push(...(rows as LessonAggRow[]));
		} else if (kind === "q3") {
			assignmentRows.push(...(rows as AssignmentAggRow[]));
		} else if (kind === "q4a") {
			if (rows.length > scanLimit) assignmentHitLimit = true;
			assignmentAttemptRows.push(...(rows as AssignmentAttemptRow[]));
		} else if (kind === "q4b") {
			if (rows.length > scanLimit) practiceHitLimit = true;
			practiceAttemptRows.push(...(rows as PracticeAttemptRow[]));
		} else if (kind === "q4d") {
			earlierGradedRows.push(...(rows as EarlierGradedAttemptRow[]));
		} else if (kind === "q5") {
			vocabRows.push(...(rows as VocabAggRow[]));
		}
	}

	// Process Q2: Attendance (R-06: kiểm tra `attendance` TRƯỚC `status`)
	const enrollmentToStudent = new Map<string, string>();
	for (const row of cohortRows) {
		enrollmentToStudent.set(row.enrollmentId, row.studentId);
	}
	for (const row of lessonRows) {
		if (!activeEnrollmentIds.has(row.enrollmentId)) continue;
		if (!row.date) continue;
		if (row.status === "cancelled" || row.status === "holiday") continue;
		const studentId = enrollmentToStudent.get(row.enrollmentId);
		if (!studentId) continue;
		const acc = accumulators.get(studentId);
		if (!acc) continue;

		if (row.attendance === "unexcused") {
			acc.attendance.unexcusedCount += 1;
		} else if (row.attendance === "late") {
			acc.attendance.lateCount += 1;
		} else if (row.attendance === "excused_shift") {
			acc.attendance.excusedShiftCount += 1;
		} else if (
			row.attendance === "excused" ||
			(row.attendance === null && row.status === "absent")
		) {
			acc.attendance.excusedCount += 1;
		} else if (
			row.attendance === "present" ||
			(row.attendance === null && row.status === "completed")
		) {
			acc.attendance.presentCount += 1;
		} else if (row.status === "upcoming") {
			const endMs = vietnamSessionEndMs(row.date, row.time, row.dur);
			if (endMs !== null && endMs < periodEndMs) {
				acc.attendance.unmarkedCount += 1;
			} else {
				acc.attendance.upcomingRemainingCount += 1;
			}
		}

		const note = sanitizeInlineText(
			row.attendanceNote,
			"",
			MAX_ATTENDANCE_NOTE_LEN,
		);
		if (note) {
			acc.attendance.notesWithDate.push({ date: row.date, note });
		}
	}

	// Sort & truncate Q4A / Q4B individually at scanLimit
	assignmentAttemptRows.sort((a, b) => {
		const diff =
			(toEpochMs(b.submittedAt) ?? 0) - (toEpochMs(a.submittedAt) ?? 0);
		if (diff !== 0) return diff;
		return b.attemptId.localeCompare(a.attemptId);
	});
	practiceAttemptRows.sort((a, b) => {
		const diff =
			(toEpochMs(b.submittedAt) ?? 0) - (toEpochMs(a.submittedAt) ?? 0);
		if (diff !== 0) return diff;
		return b.attemptId.localeCompare(a.attemptId);
	});

	const truncated =
		assignmentHitLimit ||
		practiceHitLimit ||
		assignmentAttemptRows.length > scanLimit ||
		practiceAttemptRows.length > scanLimit;

	const selectedAssignments = assignmentAttemptRows.slice(0, scanLimit);
	const selectedPractices = practiceAttemptRows.slice(0, scanLimit);

	// Track submitted assignment keys to cross-check Q3 targets
	const submittedAssignmentKeys = new Set<string>();
	let excludedCorruptAttempts = 0;

	// Process Q4A attempts
	for (const row of selectedAssignments) {
		const acc = accumulators.get(row.studentId);
		if (!acc) continue;
		if (row.assignmentId) {
			submittedAssignmentKeys.add(`${row.studentId}\0${row.assignmentId}`);
		}
		acc.attempts.assignmentSubmitted += 1;

		const isManualGradable = hasGradableTask({
			skill: row.promptSkill,
			writingPart: row.writingPart,
		});
		const gradedAtMs = toEpochMs(row.gradedAt);
		if (isManualGradable) {
			if (gradedAtMs === null) {
				acc.attempts.pendingGradingCount += 1;
			} else if (gradedAtMs >= periodStartMs && gradedAtMs < periodEndMs) {
				recordGradedAttempt(acc, {
					attemptId: row.attemptId,
					gradedAtMs,
					gradeScores: row.gradeScores,
					gradeScale: row.gradeScale,
					classType: row.classType,
					title: row.title,
					promptSkill: row.promptSkill,
					writingPart: row.writingPart,
				});
			}
		}

		// Objective question-type evaluation (skip pure writing/speaking)
		if (
			row.questionsSnapshot &&
			row.questionsSnapshot !== "[]" &&
			row.promptSkill !== "writing" &&
			row.promptSkill !== "speaking"
		) {
			const qs = safeParseQuestionsSnapshot(
				row.questionsSnapshot,
				row.attemptId,
			);
			const ans = safeParseAnswersStrict(row.answers, row.attemptId);
			if (!qs.ok || !ans.ok) {
				excludedCorruptAttempts += 1;
				continue;
			}
			const evaluated = evaluateAutoGradableAttempt({
				mode: "assignment",
				questions: qs.questions,
				answers: ans.answers,
				promptType: row.promptType,
				promptSkill: row.promptSkill,
			});
			if (evaluated.ok) {
				recordObjectiveEntries(acc, evaluated.skill, evaluated.questionEntries);
			}
		}
	}

	// Process Q4B practice attempts + detect lazy fallback testIds
	const parsedPractices: Array<{
		row: PracticeAttemptRow;
		questions: ReturnType<typeof safeParseQuestionsSnapshot> extends infer R
			? R extends { ok: true; questions: infer Q }
				? Q
				: never
			: never;
		answers: Record<string, string>;
	}> = [];
	const missingTypeTestIds: string[] = [];

	for (const row of selectedPractices) {
		const acc = accumulators.get(row.studentId);
		if (!acc) continue;
		acc.attempts.practiceSubmitted += 1;

		if (!row.questionsSnapshot || row.questionsSnapshot === "[]") {
			continue;
		}
		const qs = safeParseQuestionsSnapshot(row.questionsSnapshot, row.attemptId);
		const ans = safeParseAnswersStrict(row.answers, row.attemptId);
		if (!qs.ok || !ans.ok) {
			excludedCorruptAttempts += 1;
			continue;
		}
		if (row.testId !== null && qs.questions.some((q) => !q.type?.trim())) {
			missingTypeTestIds.push(row.testId);
		}
		parsedPractices.push({
			row,
			questions: qs.questions,
			answers: ans.answers,
		});
	}

	// Round-trip 3 (Lazy Q4C): fallback prompt type chỉ khi có practice legacy thiếu q.type
	const fallbackTypeByTestId =
		missingTypeTestIds.length > 0
			? await loadFallbackPromptTypesByTestId(db, orgId, missingTypeTestIds)
			: new Map<string, string>();

	for (const { row, questions, answers } of parsedPractices) {
		const acc = accumulators.get(row.studentId);
		if (!acc) continue;
		const promptType =
			row.testId !== null ? (fallbackTypeByTestId.get(row.testId) ?? "") : "";
		const evaluated = evaluateAutoGradableAttempt({
			mode: "practice",
			questions,
			answers,
			promptType,
			testSkill: row.testSkill,
		});
		if (!evaluated.ok) {
			if (evaluated.reason === "unresolved_deleted_test") {
				excludedCorruptAttempts += 1;
			}
			continue;
		}
		recordObjectiveEntries(acc, evaluated.skill, evaluated.questionEntries);
	}

	// Process Q4D: earlier assignments graded within current week
	for (const row of earlierGradedRows) {
		const acc = accumulators.get(row.studentId);
		if (!acc) continue;
		if (
			!hasGradableTask({
				skill: row.promptSkill,
				writingPart: row.writingPart,
			})
		) {
			continue;
		}
		const gradedAtMs = toEpochMs(row.gradedAt);
		if (
			gradedAtMs === null ||
			gradedAtMs < periodStartMs ||
			gradedAtMs >= periodEndMs
		) {
			continue;
		}
		recordGradedAttempt(acc, {
			attemptId: row.attemptId,
			gradedAtMs,
			gradeScores: row.gradeScores,
			gradeScale: row.gradeScale,
			classType: row.classType,
			title: row.title,
			promptSkill: row.promptSkill,
			writingPart: row.writingPart,
		});
	}

	// Process Q3: class assignments & Self Study Plan (khớp guard daily-deadline-reminder.ts)
	for (const row of assignmentRows) {
		const classStudents = activeStudentIdsByClass.get(row.classId);
		if (!classStudents?.has(row.studentId)) continue;
		const availableAtMs = toEpochMs(row.availableAt);
		if (availableAtMs !== null && availableAtMs >= periodEndMs) continue;
		const cancelledAtMs = toEpochMs(row.studyPackCancelledAt);
		if (
			row.classStudyPackId !== null &&
			row.studyPackStatus === "cancelled" &&
			(availableAtMs === null ||
				cancelledAtMs === null ||
				availableAtMs > cancelledAtMs)
		) {
			continue;
		}
		const acc = accumulators.get(row.studentId);
		if (!acc) continue;
		if (acc.assignments.seenIds.has(row.assignmentId)) continue;
		acc.assignments.seenIds.add(row.assignmentId);

		const isStudyPack = row.classStudyPackId !== null;
		const dueAtMs = toEpochMs(row.dueAt);
		const isSubmittedByAttempt = submittedAssignmentKeys.has(
			`${row.studentId}\0${row.assignmentId}`,
		);
		const submittedAtIso =
			row.submittedAt ??
			(isSubmittedByAttempt ? window.periodEndAt.toISOString() : null);

		const evaluated = evaluateAssignmentDeadline({
			due: row.due,
			dueAt: dueAtMs !== null ? new Date(dueAtMs).toISOString() : null,
			submittedAt: submittedAtIso,
			todayISO: window.effectiveEndDateISO,
			nowMs: periodEndMs,
			legacyDateLate: true,
		});

		acc.assignments.dueCount += 1;
		if (isStudyPack) {
			acc.assignments.studyPackDueCount += 1;
		} else {
			acc.assignments.homeworkDueCount += 1;
		}

		if (submittedAtIso !== null) {
			acc.assignments.submittedCount += 1;
			if (isStudyPack) {
				acc.assignments.studyPackSubmittedCount += 1;
			} else {
				acc.assignments.homeworkSubmittedCount += 1;
			}
			if (evaluated.isLate) {
				acc.assignments.submittedLateCount += 1;
			}
		} else if (evaluated.isOverdue) {
			acc.assignments.overdueUnsubmittedCount += 1;
		}
	}

	// Process Q5: vocab_review_log aggregates
	for (const row of vocabRows) {
		const acc = accumulators.get(row.studentId);
		if (!acc) continue;
		acc.vocab.totalReviews = Number(row.totalReviews ?? 0);
		acc.vocab.goodReviews = Number(row.goodReviews ?? 0);
		acc.vocab.newWordsLearned = Number(row.newWordsLearned ?? 0);
		acc.vocab.uniqueCards = Number(row.uniqueCards ?? 0);
		acc.vocab.totalDurationMs = Number(row.totalDurationMs ?? 0);
	}

	// Assemble student items & org summary
	const studentItems: WeeklyReportStudentItem[] = [];
	const summary = createEmptyWeeklyReportSummary();
	const orgWeakTypeMap = new Map<string, WeakTypeCounter>();

	for (const acc of accumulators.values()) {
		const classes = [...acc.classesById.values()].sort((a, b) =>
			a.className.localeCompare(b.className, "vi", { sensitivity: "base" }),
		);

		const attendedDenominator =
			acc.attendance.presentCount +
			acc.attendance.lateCount +
			acc.attendance.excusedCount +
			acc.attendance.excusedShiftCount +
			acc.attendance.unexcusedCount;
		const scheduledCount = attendedDenominator + acc.attendance.unmarkedCount;
		const attendanceRate =
			attendedDenominator > 0
				? Math.round(
						((acc.attendance.presentCount + acc.attendance.lateCount) /
							attendedDenominator) *
							100,
					)
				: null;
		const notes = acc.attendance.notesWithDate
			.sort((a, b) => b.date.localeCompare(a.date))
			.slice(0, MAX_ATTENDANCE_NOTES)
			.map((n) => n.note);

		const sortedGrades = [...acc.attempts.gradedByAttemptId.values()].sort(
			(a, b) => b.gradedAtMs - a.gradedAtMs,
		);
		const recentGrades = sortedGrades
			.slice(0, MAX_RECENT_GRADES)
			.map((g) => g.grade);
		const extraGradedCount = Math.max(
			0,
			sortedGrades.length - recentGrades.length,
		);

		const totalQuestions = acc.objective.totalQuestions;
		const incorrectCount =
			acc.objective.wrongCount + acc.objective.skippedCount;
		const rates =
			totalQuestions > 0
				? computeAccuracyErrorRates(acc.objective.correctCount, totalQuestions)
				: null;

		const weakTypes: WeeklyReportWeakQuestionType[] = [];
		let hasUrgentQuestionType = false;
		for (const bucket of acc.objective.byType.values()) {
			const bucketIncorrect = bucket.wrongCount + bucket.skippedCount;
			const bucketRates = computeAccuracyErrorRates(
				bucket.correctCount,
				bucket.totalQuestions,
			);
			const priority = classifyQuestionTypePriority(
				bucket.totalQuestions,
				bucketRates.errorRate,
				bucketIncorrect,
			);
			if (priority === "urgent") {
				hasUrgentQuestionType = true;
			}
			if (bucketIncorrect > 0) {
				weakTypes.push({
					key: bucket.key,
					skill: bucket.skill,
					skillLabel: QUESTION_TYPE_SKILL_LABELS[bucket.skill],
					questionType: bucket.questionType,
					label: bucket.label,
					totalQuestions: bucket.totalQuestions,
					incorrectCount: bucketIncorrect,
					wrongCount: bucket.wrongCount,
					skippedCount: bucket.skippedCount,
					errorRate: bucketRates.errorRate,
					priority,
				});
			}

			// Gộp TẤT CẢ bucket (kể cả bucket đúng 100%) để giữ đúng mẫu số toàn tổ chức.
			let orgBucket = orgWeakTypeMap.get(bucket.key);
			if (!orgBucket) {
				orgBucket = {
					key: bucket.key,
					skill: bucket.skill,
					questionType: bucket.questionType,
					label: bucket.label,
					totalQuestions: 0,
					correctCount: 0,
					wrongCount: 0,
					skippedCount: 0,
				};
				orgWeakTypeMap.set(bucket.key, orgBucket);
			}
			orgBucket.totalQuestions += bucket.totalQuestions;
			orgBucket.correctCount += bucket.correctCount;
			orgBucket.wrongCount += bucket.wrongCount;
			orgBucket.skippedCount += bucket.skippedCount;
		}
		weakTypes.sort((a, b) => {
			if (b.incorrectCount !== a.incorrectCount) {
				return b.incorrectCount - a.incorrectCount;
			}
			if (b.errorRate !== a.errorRate) return b.errorRate - a.errorRate;
			if (b.totalQuestions !== a.totalQuestions) {
				return b.totalQuestions - a.totalQuestions;
			}
			if (a.skill !== b.skill) return a.skill.localeCompare(b.skill, "en");
			return a.label.localeCompare(b.label, "en", { sensitivity: "base" });
		});

		const retentionRate =
			acc.vocab.totalReviews > 0
				? Math.round((acc.vocab.goodReviews / acc.vocab.totalReviews) * 100)
				: null;

		const attendance = {
			presentCount: acc.attendance.presentCount,
			lateCount: acc.attendance.lateCount,
			excusedCount: acc.attendance.excusedCount,
			excusedShiftCount: acc.attendance.excusedShiftCount,
			unexcusedCount: acc.attendance.unexcusedCount,
			unmarkedCount: acc.attendance.unmarkedCount,
			upcomingRemainingCount: acc.attendance.upcomingRemainingCount,
			attendedDenominator,
			scheduledCount,
			attendanceRate,
			notes,
		};
		const assignments = {
			dueCount: acc.assignments.dueCount,
			submittedCount: acc.assignments.submittedCount,
			submittedLateCount: acc.assignments.submittedLateCount,
			overdueUnsubmittedCount: acc.assignments.overdueUnsubmittedCount,
			homeworkDueCount: acc.assignments.homeworkDueCount,
			homeworkSubmittedCount: acc.assignments.homeworkSubmittedCount,
			studyPackDueCount: acc.assignments.studyPackDueCount,
			studyPackSubmittedCount: acc.assignments.studyPackSubmittedCount,
		};
		const attempts = {
			totalSubmitted:
				acc.attempts.assignmentSubmitted + acc.attempts.practiceSubmitted,
			assignmentSubmitted: acc.attempts.assignmentSubmitted,
			practiceSubmitted: acc.attempts.practiceSubmitted,
			pendingGradingCount: acc.attempts.pendingGradingCount,
			gradedInPeriodCount: sortedGrades.length,
			recentGrades,
			extraGradedCount,
		};
		const objectiveQuiz = {
			totalQuestions,
			correctCount: acc.objective.correctCount,
			wrongCount: acc.objective.wrongCount,
			skippedCount: acc.objective.skippedCount,
			incorrectCount,
			accuracyRate: rates ? rates.accuracyRate : null,
			errorRate: rates ? rates.errorRate : null,
			hasUrgentQuestionType,
			topWeakestTypes: weakTypes.slice(0, WEEKLY_REPORT_TOP_WEAKEST_TYPES_MAX),
		};
		const vocab = {
			totalReviews: acc.vocab.totalReviews,
			goodReviews: acc.vocab.goodReviews,
			newWordsLearned: acc.vocab.newWordsLearned,
			uniqueCards: acc.vocab.uniqueCards,
			totalDurationMs: acc.vocab.totalDurationMs,
			retentionRate,
		};

		const evaluation = evaluateStudentWeeklyAttention({
			attendance,
			assignments,
			attempts,
			objectiveQuiz,
			vocab,
		});

		studentItems.push({
			studentId: acc.studentId,
			studentName: acc.studentName,
			classes,
			group: evaluation.group,
			attentionSeverity: evaluation.severity,
			attentionReasons: evaluation.reasons,
			attendance,
			assignments,
			attempts,
			objectiveQuiz,
			vocab,
		});

		summary.totalStudents += 1;
		if (evaluation.group === "attention") {
			summary.attentionCount += 1;
			if (evaluation.severity === "urgent") {
				summary.urgentCount += 1;
			} else {
				summary.watchCount += 1;
			}
		} else if (evaluation.group === "stable") {
			summary.stableCount += 1;
		} else {
			summary.inactiveCount += 1;
		}

		summary.totalSessionsAttendedDenominator += attendedDenominator;
		summary.totalSessionsPresentOrLate +=
			attendance.presentCount + attendance.lateCount;
		summary.totalSessionsLate += attendance.lateCount;
		summary.totalSessionsAbsent +=
			attendance.excusedCount +
			attendance.excusedShiftCount +
			attendance.unexcusedCount;
		summary.totalSessionsUnexcused += attendance.unexcusedCount;
		summary.totalAssignmentsDue += assignments.dueCount;
		summary.totalAssignmentsSubmitted += assignments.submittedCount;
		summary.totalAssignmentsOverdue += assignments.overdueUnsubmittedCount;
		summary.totalAttemptsSubmitted += attempts.totalSubmitted;
		summary.totalPendingGrading += attempts.pendingGradingCount;
		summary.totalVocabReviews += vocab.totalReviews;
		summary.totalQuizQuestions += totalQuestions;
		summary.totalQuizCorrect += acc.objective.correctCount;
		summary.totalQuizWrong += acc.objective.wrongCount;
		summary.totalQuizSkipped += acc.objective.skippedCount;
		summary.totalVocabGoodReviews += vocab.goodReviews;
	}

	summary.overallAttendanceRate =
		summary.totalSessionsAttendedDenominator > 0
			? Math.round(
					(summary.totalSessionsPresentOrLate /
						summary.totalSessionsAttendedDenominator) *
						100,
				)
			: null;
	summary.overallCompletionRate =
		summary.totalAssignmentsDue > 0
			? Math.round(
					(summary.totalAssignmentsSubmitted / summary.totalAssignmentsDue) *
						100,
				)
			: null;
	summary.overallQuizAccuracyRate =
		summary.totalQuizQuestions > 0
			? computeAccuracyErrorRates(
					summary.totalQuizCorrect,
					summary.totalQuizQuestions,
				).accuracyRate
			: null;
	summary.overallVocabRetentionRate =
		summary.totalVocabReviews > 0
			? Math.round(
					(summary.totalVocabGoodReviews / summary.totalVocabReviews) * 100,
				)
			: null;

	const orgWeakTypes: WeeklyReportWeakQuestionType[] = [];
	for (const bucket of orgWeakTypeMap.values()) {
		const bucketIncorrect = bucket.wrongCount + bucket.skippedCount;
		if (bucketIncorrect <= 0) continue;
		const bucketRates = computeAccuracyErrorRates(
			bucket.correctCount,
			bucket.totalQuestions,
		);
		const priority = classifyQuestionTypePriority(
			bucket.totalQuestions,
			bucketRates.errorRate,
			bucketIncorrect,
		);
		orgWeakTypes.push({
			key: bucket.key,
			skill: bucket.skill,
			skillLabel: QUESTION_TYPE_SKILL_LABELS[bucket.skill],
			questionType: bucket.questionType,
			label: bucket.label,
			totalQuestions: bucket.totalQuestions,
			incorrectCount: bucketIncorrect,
			wrongCount: bucket.wrongCount,
			skippedCount: bucket.skippedCount,
			errorRate: bucketRates.errorRate,
			priority,
		});
	}
	orgWeakTypes.sort((a, b) =>
		compareQuestionTypeStatItems(a, b, "incorrect_desc"),
	);
	summary.topWeakestTypes = orgWeakTypes.slice(
		0,
		WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX,
	);

	return {
		window,
		summary,
		students: sortWeeklyReportStudents(studentItems),
		truncated,
		excludedCorruptAttempts,
	};
}
