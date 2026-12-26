import { fileURLToPath } from "node:url";
import { createClient, type InStatement } from "@libsql/client";
import {
	createEmptyWeeklyReportSummary,
	resolveWeeklyReportWindow,
} from "@teacher-os/api/weekly-student-report-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test } from "vitest";
import type { Db } from "../../app";
import { aggregateWeeklyStudentReport } from "./aggregate";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);

const SAT_NOW = new Date("2026-12-19T11:00:00.000Z"); // Sat 18:00 VN
const WINDOW = (() => {
	const res = resolveWeeklyReportWindow({
		now: SAT_NOW,
		triggerSource: "cron",
	});
	if (!res.ok) throw new Error("unexpected invalid window");
	return res.window;
})();

function qItem(
	overrides: Partial<{
		stem: string;
		answer: string;
		type: string | null;
	}> = {},
) {
	return {
		stem: overrides.stem ?? "Statement",
		opts: null,
		answer: overrides.answer ?? "TRUE",
		alts: "",
		type: overrides.type === undefined ? "tfng" : overrides.type,
		pin: null,
	};
}

let rawClient: ReturnType<typeof createClient>;
let db: Db;

beforeEach(async () => {
	rawClient = createClient({ url: "file::memory:" });
	const rawDb = drizzle(rawClient, { schema });
	await migrateTestDb(rawDb, { migrationsFolder: MIGRATIONS_DIR });
	db = rawDb as unknown as Db;

	await db.insert(schema.organization).values({
		id: "org-1",
		name: "Trung tâm Mẫu",
	});
});

describe("aggregateWeeklyStudentReport", () => {
	test("keeps every statement <= 100 bind params and runs O(1) D1 round-trips for 65 students + 60 classes", async () => {
		const classValues = Array.from({ length: 60 }, (_, idx) => ({
			id: `cls-${idx}`,
			orgId: "org-1",
			name: `Lớp ${String(idx + 1).padStart(2, "0")}`,
			schedule: "T2 18:00",
			status: "active",
		}));
		const studentValues = Array.from({ length: 65 }, (_, idx) => ({
			id: `stu-${idx}`,
			orgId: "org-1",
			name: `Học viên ${String(idx + 1).padStart(2, "0")}`,
		}));
		const enrollmentValues = Array.from({ length: 65 }, (_, idx) => ({
			id: `enr-${idx}`,
			orgId: "org-1",
			classId: `cls-${idx % 60}`,
			studentId: `stu-${idx}`,
			status: "active",
		}));

		await db.insert(schema.classTable).values(classValues);
		await db.insert(schema.student).values(studentValues);
		await db.insert(schema.enrollment).values(enrollmentValues);

		// Wrap db.batch and libsql client execute to spy bind-param count and round-trips
		const originalBatch = db.batch.bind(db);
		const originalExecute = rawClient.execute.bind(rawClient);
		const originalClientBatch = rawClient.batch.bind(rawClient);

		let batchCallCount = 0;
		let singleExecuteCount = 0;
		let maxParams = 0;

		const inspectStmt = (stmt: InStatement) => {
			if (typeof stmt === "string") return;
			const args = stmt.args;
			const count = Array.isArray(args)
				? args.length
				: args
					? Object.keys(args).length
					: 0;
			if (count > maxParams) maxParams = count;
		};

		(db as unknown as { batch: typeof db.batch }).batch = (async (
			items: Parameters<typeof db.batch>[0],
		) => {
			batchCallCount += 1;
			return originalBatch(items);
		}) as unknown as typeof db.batch;

		rawClient.execute = (async (stmt: InStatement) => {
			singleExecuteCount += 1;
			inspectStmt(stmt);
			return originalExecute(stmt);
		}) as typeof rawClient.execute;

		rawClient.batch = (async (stmts: InStatement[]) => {
			for (const stmt of stmts) inspectStmt(stmt);
			return originalClientBatch(stmts);
		}) as typeof rawClient.batch;

		try {
			const res = await aggregateWeeklyStudentReport(db, "org-1", WINDOW);
			expect(res.summary.totalStudents).toBe(65);
			expect(maxParams).toBeLessThanOrEqual(100);
			// Q1 (1 execute) + 2 chunks * 6 queries = 12 statements <= 1 db.batch call (<= 20 stmts)
			expect(singleExecuteCount).toBe(1);
			expect(batchCallCount).toBe(1);
		} finally {
			rawClient.execute = originalExecute;
			rawClient.batch = originalClientBatch;
		}
	});

	test("uses expected indexes in EXPLAIN QUERY PLAN for lesson, quiz_attempt, and vocab_review_log", async () => {
		const lessonPlan = await rawClient.execute({
			sql: "EXPLAIN QUERY PLAN SELECT id FROM lesson WHERE +org_id = ? AND class_id IN (?, ?) AND date >= ? AND date <= ?",
			args: ["org-1", "cls-1", "cls-2", "2026-12-14", "2026-12-19"],
		});
		expect(
			lessonPlan.rows.some((r) =>
				String(r.detail ?? "").includes("lesson_class_date_idx"),
			),
		).toBe(true);
		expect(
			lessonPlan.rows.some((r) =>
				/\bSCAN lesson\b/.test(String(r.detail ?? "")),
			),
		).toBe(false);

		const attemptPlan = await rawClient.execute({
			sql: "EXPLAIN QUERY PLAN SELECT id FROM quiz_attempt WHERE org_id = ? AND student_id IN (?, ?) AND mode = 'assignment' AND +status = 'submitted' AND submitted_at IS NOT NULL AND submitted_at >= ? AND submitted_at < ?",
			args: [
				"org-1",
				"stu-1",
				"stu-2",
				WINDOW.periodStartAt.getTime(),
				WINDOW.periodEndAt.getTime(),
			],
		});
		expect(
			attemptPlan.rows.some((r) =>
				String(r.detail ?? "").includes("quiz_attempt_student_mode_idx"),
			),
		).toBe(true);
		expect(
			attemptPlan.rows.some((r) =>
				/\bSCAN quiz_attempt\b/.test(String(r.detail ?? "")),
			),
		).toBe(false);

		const vocabPlan = await rawClient.execute({
			sql: "EXPLAIN QUERY PLAN SELECT student_id, count(*) FROM vocab_review_log WHERE student_id IN (?, ?) AND reviewed_at >= ? AND reviewed_at < ? GROUP BY student_id",
			args: [
				"stu-1",
				"stu-2",
				WINDOW.periodStartAt.getTime(),
				WINDOW.periodEndAt.getTime(),
			],
		});
		expect(
			vocabPlan.rows.some((r) =>
				String(r.detail ?? "").includes(
					"vocab_review_log_student_reviewed_idx",
				),
			),
		).toBe(true);
		expect(
			vocabPlan.rows.some((r) =>
				/\bSCAN vocab_review_log\b/.test(String(r.detail ?? "")),
			),
		).toBe(false);
	});

	test("computes R-04, R-05, R-06 rules accurately and excludes demo, inactive, cancelled, shadowing, and corrupt data", async () => {
		await db.insert(schema.classTable).values([
			{
				id: "cls-a",
				orgId: "org-1",
				name: "IELTS B",
				status: "active",
				type: "ielts",
			},
			{
				id: "cls-b",
				orgId: "org-1",
				name: "Giao tiếp A",
				status: "active",
				type: "communication",
			},
			{
				id: "cls-paused",
				orgId: "org-1",
				name: "Paused",
				status: "paused",
				type: "ielts",
			},
		]);
		await db.insert(schema.student).values([
			{ id: "stu-1", orgId: "org-1", name: "An Nguyễn" },
			{ id: "stu-2", orgId: "org-1", name: "Bình Trần" },
			{ id: "stu-removed", orgId: "org-1", name: "Removed" },
			{ id: "stu-paused", orgId: "org-1", name: "Paused Only" },
			{ id: "demo-student:1", orgId: "org-1", name: "Demo" },
		]);
		await db.insert(schema.enrollment).values([
			{
				id: "e-1a",
				orgId: "org-1",
				classId: "cls-a",
				studentId: "stu-1",
				status: "active",
			},
			{
				id: "e-1b",
				orgId: "org-1",
				classId: "cls-b",
				studentId: "stu-1",
				status: "active",
			},
			{
				id: "e-2a",
				orgId: "org-1",
				classId: "cls-a",
				studentId: "stu-2",
				status: "active",
			},
			{
				id: "e-rem",
				orgId: "org-1",
				classId: "cls-a",
				studentId: "stu-removed",
				status: "removed",
			},
			{
				id: "e-p",
				orgId: "org-1",
				classId: "cls-paused",
				studentId: "stu-paused",
				status: "active",
			},
			{
				id: "e-demo",
				orgId: "org-1",
				classId: "cls-a",
				studentId: "demo-student:1",
				status: "active",
			},
		]);

		// Lessons: stu-1 has unexcused (status='completed'!), present, holiday, cancelled, upcoming past, upcoming future
		await db.insert(schema.lesson).values([
			{
				id: "l-unexc",
				orgId: "org-1",
				classId: "cls-a",
				enrollmentId: "e-1a",
				day: 1,
				time: "18:00",
				dur: 90,
				date: "2026-12-14",
				status: "completed",
				attendance: "unexcused",
				attendanceNote: "Nghỉ không báo trước",
			},
			{
				id: "l-pres",
				orgId: "org-1",
				classId: "cls-b",
				enrollmentId: "e-1b",
				day: 3,
				time: "18:00",
				dur: 90,
				date: "2026-12-16",
				status: "completed",
				attendance: "present",
			},
			{
				id: "l-hol",
				orgId: "org-1",
				classId: "cls-a",
				enrollmentId: "e-1a",
				day: 2,
				time: "18:00",
				dur: 90,
				date: "2026-12-15",
				status: "holiday",
			},
			{
				id: "l-can",
				orgId: "org-1",
				classId: "cls-a",
				enrollmentId: "e-1a",
				day: 4,
				time: "18:00",
				dur: 90,
				date: "2026-12-17",
				status: "cancelled",
			},
			{
				id: "l-unmarked",
				orgId: "org-1",
				classId: "cls-a",
				enrollmentId: "e-1a",
				day: 5,
				time: "10:00",
				dur: 60,
				date: "2026-12-18",
				status: "upcoming",
			},
			{
				id: "l-upcoming",
				orgId: "org-1",
				classId: "cls-a",
				enrollmentId: "e-1a",
				day: 6,
				time: "20:00",
				dur: 60,
				date: "2026-12-19",
				status: "upcoming",
			},
			// Legacy null date ignored
			{
				id: "l-null",
				orgId: "org-1",
				classId: "cls-a",
				enrollmentId: "e-1a",
				day: 1,
				time: "18:00",
				dur: 60,
				date: null,
				status: "absent",
			},
		]);

		// Prompts & Tests
		await db.insert(schema.assignmentPrompt).values([
			{
				id: "p-read",
				orgId: "org-1",
				task: "task1",
				genre: "reading",
				skill: "reading",
				type: "tfng",
				title: "Reading TFNG",
				prompt: "Read",
			},
			{
				id: "p-writ",
				orgId: "org-1",
				task: "task2",
				genre: "essay",
				skill: "writing",
				part: "task2",
				title: "Writing Essay",
				prompt: "Write",
			},
			{
				id: "p-shad",
				orgId: "org-1",
				task: "task1",
				genre: "shadowing",
				skill: "listening",
				type: "shadowing",
				title: "Shadowing",
				prompt: "Shadow",
			},
		]);
		await db.insert(schema.studyPack).values({
			id: "sp-1",
			orgId: "org-1",
			title: "Pack",
		});
		await db.insert(schema.classStudyPack).values({
			id: "csp-cancel",
			orgId: "org-1",
			classId: "cls-a",
			packId: "sp-1",
			title: "Cancelled Pack",
			startDate: "2026-12-14",
			status: "cancelled",
			cancelledAt: new Date("2026-12-15T00:00:00.000Z"),
		});
		await db.insert(schema.classAssignment).values([
			{
				id: "ca-due-overdue",
				orgId: "org-1",
				classId: "cls-a",
				promptId: "p-read",
				title: "Overdue HW",
				due: "2026-12-15",
				dueAt: new Date("2026-12-15T10:00:00.000Z"),
			},
			{
				id: "ca-writ-pending",
				orgId: "org-1",
				classId: "cls-a",
				promptId: "p-writ",
				title: "Pending Writing",
				due: "2026-12-16",
				dueAt: new Date("2026-12-16T10:00:00.000Z"),
			},
			{
				id: "ca-writ-graded",
				orgId: "org-1",
				classId: "cls-b",
				promptId: "p-writ",
				title: "Comm Writing",
				due: "2026-12-17",
				dueAt: new Date("2026-12-17T10:00:00.000Z"),
			},
			{
				id: "ca-future-open",
				orgId: "org-1",
				classId: "cls-a",
				promptId: "p-read",
				title: "Not Open Yet",
				due: "2026-12-18",
				dueAt: new Date("2026-12-18T10:00:00.000Z"),
				availableAt: new Date("2026-12-20T00:00:00.000Z"),
			},
			{
				id: "ca-cancelled-pack",
				orgId: "org-1",
				classId: "cls-a",
				promptId: "p-read",
				title: "Cancelled SSP",
				due: "2026-12-18",
				dueAt: new Date("2026-12-18T10:00:00.000Z"),
				classStudyPackId: "csp-cancel",
			},
			{
				id: "ca-shad",
				orgId: "org-1",
				classId: "cls-a",
				promptId: "p-shad",
				title: "Shadowing",
				due: "2026-12-18",
				dueAt: new Date("2026-12-18T10:00:00.000Z"),
			},
		]);
		await db.insert(schema.classAssignmentTarget).values([
			{
				id: "t-1",
				orgId: "org-1",
				assignmentId: "ca-due-overdue",
				studentId: "stu-1",
				submittedAt: null,
			},
			{
				id: "t-2",
				orgId: "org-1",
				assignmentId: "ca-writ-pending",
				studentId: "stu-2",
				submittedAt: "2026-12-16T08:00:00.000Z",
			},
			{
				id: "t-3",
				orgId: "org-1",
				assignmentId: "ca-writ-graded",
				studentId: "stu-2",
				submittedAt: "2026-12-17T08:00:00.000Z",
			},
			{
				id: "t-4",
				orgId: "org-1",
				assignmentId: "ca-future-open",
				studentId: "stu-1",
				submittedAt: null,
			},
			{
				id: "t-5",
				orgId: "org-1",
				assignmentId: "ca-cancelled-pack",
				studentId: "stu-1",
				submittedAt: null,
			},
		]);

		// Legacy practice test missing q.type (tests lazy Q4C fallback!)
		await db.insert(schema.assignmentTest).values({
			id: "test-1",
			orgId: "org-1",
			skill: "reading",
			title: "Legacy Reading Test",
		});
		await db.insert(schema.assignmentTestPart).values({
			id: "tp-1",
			testId: "test-1",
			promptId: "p-read",
			part: "p1",
			position: 0,
		});

		const readQs = JSON.stringify([
			qItem({ answer: "TRUE", type: "tfng" }),
			qItem({ answer: "FALSE", type: "tfng" }),
			qItem({ answer: "NOT GIVEN", type: "tfng" }),
			qItem({ answer: "TRUE", type: "tfng" }),
			qItem({ answer: "FALSE", type: "tfng" }),
		]);
		const legacyQs = JSON.stringify([
			qItem({ answer: "TRUE", type: null }),
			qItem({ answer: "FALSE", type: null }),
		]);

		await db.insert(schema.quizAttempt).values([
			// stu-1: 3 wrong/skipped out of 5 -> 60% error (urgent low_accuracy!)
			{
				id: "qa-1",
				orgId: "org-1",
				assignmentId: "ca-due-overdue",
				studentId: "stu-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: readQs,
				answers: JSON.stringify({ "0": "TRUE", "1": "FALSE", "2": "TRUE" }),
				submittedAt: new Date("2026-12-16T09:00:00.000Z"), // late -> cross-checked submitted!
			},
			// stu-1 practice legacy missing q.type (falls back to tfng via Q4C)
			{
				id: "qp-legacy",
				orgId: "org-1",
				testId: "test-1",
				studentId: "stu-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: legacyQs,
				answers: JSON.stringify({ "0": "TRUE", "1": "TRUE" }),
				submittedAt: new Date("2026-12-17T09:00:00.000Z"),
			},
			// stu-1 corrupt attempt -> counted in excludedCorruptAttempts, does not crash
			{
				id: "qp-corrupt",
				orgId: "org-1",
				testId: "test-1",
				studentId: "stu-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: "{broken",
				answers: "{}",
				submittedAt: new Date("2026-12-17T10:00:00.000Z"),
			},
			// stu-1 shadowing attempt -> excluded from objective quiz
			{
				id: "qa-shad",
				orgId: "org-1",
				assignmentId: "ca-shad",
				studentId: "stu-1",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: JSON.stringify([qItem({ type: "shadowing" })]),
				answers: "{}",
				submittedAt: new Date("2026-12-18T09:00:00.000Z"),
			},
			// demo attempt ignored
			{
				id: "demo-attempt:1",
				orgId: "org-1",
				testId: "test-1",
				studentId: "stu-1",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: readQs,
				answers: "{}",
				submittedAt: new Date("2026-12-17T11:00:00.000Z"),
			},
			// stu-2: pending writing (must NOT trigger attention!)
			{
				id: "qa-writ-pend",
				orgId: "org-1",
				assignmentId: "ca-writ-pending",
				studentId: "stu-2",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: "[]",
				answers: "{}",
				submittedAt: new Date("2026-12-16T08:00:00.000Z"),
			},
			// stu-2: graded communication_100 essay
			{
				id: "qa-writ-grad",
				orgId: "org-1",
				assignmentId: "ca-writ-graded",
				studentId: "stu-2",
				mode: "assignment",
				status: "submitted",
				questionsSnapshot: "[]",
				answers: "{}",
				gradeScale: "communication_100",
				gradeScores: { task: 80, coherence: 84, lexical: 76, grammar: 80 },
				submittedAt: new Date("2026-12-17T08:00:00.000Z"),
				gradedAt: new Date("2026-12-18T08:00:00.000Z"),
			},
		]);

		await db.insert(schema.vocabReviewLog).values([
			{
				id: "vrl-1",
				studentId: "stu-1",
				cardId: "card-1",
				deckId: "deck-1",
				sessionKind: "learn",
				grade: "good",
				durationMs: 12000,
				reviewedAt: new Date("2026-12-15T10:00:00.000Z"),
				word: "ubiquitous",
			},
			{
				id: "vrl-2",
				studentId: "stu-1",
				cardId: "card-2",
				deckId: "deck-1",
				sessionKind: "review",
				grade: "again",
				durationMs: 8000,
				reviewedAt: new Date("2026-12-16T10:00:00.000Z"),
				word: "ephemeral",
			},
		]);

		const res = await aggregateWeeklyStudentReport(db, "org-1", WINDOW);
		// Only stu-1 and stu-2 (removed, paused-class, demo excluded)
		expect(res.summary.totalStudents).toBe(2);
		expect(res.excludedCorruptAttempts).toBe(1);

		const s1 = res.students.find((s) => s.studentId === "stu-1");
		const s2 = res.students.find((s) => s.studentId === "stu-2");
		expect(s1).toBeDefined();
		expect(s2).toBeDefined();

		// Multi-class deduped and sorted vi
		expect(s1?.classes.map((c) => c.className)).toEqual([
			"Giao tiếp A",
			"IELTS B",
		]);
		// Attendance: unexcused checked BEFORE status='completed'
		expect(s1?.attendance).toMatchObject({
			presentCount: 1,
			unexcusedCount: 1,
			unmarkedCount: 1,
			upcomingRemainingCount: 1,
			attendedDenominator: 2,
			scheduledCount: 3,
			attendanceRate: 50,
			notes: ["Nghỉ không báo trước"],
		});
		// Assignment future open & cancelled pack excluded; cross-check qa-1 submitted late
		expect(s1?.assignments).toMatchObject({
			dueCount: 1,
			submittedCount: 1,
			submittedLateCount: 1,
			overdueUnsubmittedCount: 0,
		});
		// Objective quiz includes qa-1 (5q, 2 correct) + qp-legacy (2q via Q4C, 1 correct) = 7q, 3 correct, 4 incorrect
		expect(s1?.objectiveQuiz.totalQuestions).toBe(7);
		expect(s1?.objectiveQuiz.correctCount).toBe(3);
		expect(s1?.objectiveQuiz.incorrectCount).toBe(4);
		expect(s1?.objectiveQuiz.topWeakestTypes[0]?.questionType).toBe("tfng");
		expect(s1?.objectiveQuiz.hasUrgentQuestionType).toBe(true);
		// Vocab SQL GROUP BY
		expect(s1?.vocab).toMatchObject({
			totalReviews: 2,
			goodReviews: 1,
			newWordsLearned: 1,
			uniqueCards: 2,
			totalDurationMs: 20000,
			retentionRate: 50,
		});
		expect(s1?.group).toBe("attention");
		expect(s1?.attentionSeverity).toBe("urgent");

		// stu-2 has pendingGradingCount = 1 + communication 80/100 -> STABLE (never attention!)
		expect(s2?.group).toBe("stable");
		expect(s2?.attempts.pendingGradingCount).toBe(1);
		expect(s2?.attempts.gradedInPeriodCount).toBe(1);
		expect(s2?.attempts.recentGrades[0]?.badge).toBe("80/100");
		expect(res.students[0]?.studentId).toBe("stu-1");

		// Extended org summary fields for charts (8 new additive fields)
		expect(res.summary.totalQuizQuestions).toBe(7);
		expect(res.summary.totalQuizCorrect).toBe(3);
		expect(res.summary.totalQuizWrong).toBe(2);
		expect(res.summary.totalQuizSkipped).toBe(2);
		expect(res.summary.overallQuizAccuracyRate).toBe(42.9);
		expect(res.summary.totalVocabGoodReviews).toBe(1);
		expect(res.summary.overallVocabRetentionRate).toBe(50);
		expect(res.summary.topWeakestTypes).toHaveLength(1);
		expect(res.summary.topWeakestTypes[0]).toMatchObject({
			key: "reading:tfng",
			totalQuestions: 7,
			incorrectCount: 4,
			wrongCount: 2,
			skippedCount: 2,
			errorRate: 57.1,
			priority: "urgent",
		});
	});

	test("includes 100%-correct student buckets in orgWeakTypeMap denominator (40% not 80%)", async () => {
		await db.insert(schema.classTable).values({
			id: "cls-denom",
			orgId: "org-1",
			name: "IELTS Denom",
			status: "active",
			type: "ielts",
		});
		await db.insert(schema.student).values([
			{ id: "stu-a", orgId: "org-1", name: "Học viên A" },
			{ id: "stu-b", orgId: "org-1", name: "Học viên B" },
		]);
		await db.insert(schema.enrollment).values([
			{
				id: "enr-a",
				orgId: "org-1",
				classId: "cls-denom",
				studentId: "stu-a",
				status: "active",
			},
			{
				id: "enr-b",
				orgId: "org-1",
				classId: "cls-denom",
				studentId: "stu-b",
				status: "active",
			},
		]);
		await db.insert(schema.assignmentTest).values({
			id: "test-denom",
			orgId: "org-1",
			skill: "reading",
			title: "TFNG Test",
		});

		const tenTfng = Array.from({ length: 10 }, () =>
			qItem({ answer: "TRUE", type: "tfng" }),
		);
		const allCorrect = Object.fromEntries(
			Array.from({ length: 10 }, (_, i) => [String(i), "TRUE"]),
		);
		const twoCorrect = Object.fromEntries(
			Array.from({ length: 10 }, (_, i) => [
				String(i),
				i < 2 ? "TRUE" : "FALSE",
			]),
		);
		await db.insert(schema.quizAttempt).values([
			{
				id: "qp-a",
				orgId: "org-1",
				testId: "test-denom",
				studentId: "stu-a",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: JSON.stringify(tenTfng),
				answers: JSON.stringify(allCorrect),
				submittedAt: new Date("2026-12-16T09:00:00.000Z"),
			},
			{
				id: "qp-b",
				orgId: "org-1",
				testId: "test-denom",
				studentId: "stu-b",
				mode: "practice",
				status: "submitted",
				questionsSnapshot: JSON.stringify(tenTfng),
				answers: JSON.stringify(twoCorrect),
				submittedAt: new Date("2026-12-17T09:00:00.000Z"),
			},
		]);

		const res = await aggregateWeeklyStudentReport(db, "org-1", WINDOW);
		expect(res.summary.totalQuizQuestions).toBe(20);
		expect(res.summary.totalQuizCorrect).toBe(12);
		expect(res.summary.totalQuizWrong).toBe(8);
		expect(res.summary.totalQuizSkipped).toBe(0);
		expect(res.summary.overallQuizAccuracyRate).toBe(60);
		expect(res.summary.topWeakestTypes).toHaveLength(1);
		expect(res.summary.topWeakestTypes[0]).toMatchObject({
			key: "reading:tfng",
			totalQuestions: 20,
			incorrectCount: 8,
			wrongCount: 8,
			skippedCount: 0,
			errorRate: 40,
		});
	});

	test("caps summary.topWeakestTypes at 6 in deterministic incorrect_desc order", async () => {
		await db.insert(schema.classTable).values({
			id: "cls-top6",
			orgId: "org-1",
			name: "IELTS Top6",
			status: "active",
			type: "ielts",
		});
		await db
			.insert(schema.student)
			.values({ id: "stu-top6", orgId: "org-1", name: "An" });
		await db.insert(schema.enrollment).values({
			id: "enr-top6",
			orgId: "org-1",
			classId: "cls-top6",
			studentId: "stu-top6",
			status: "active",
		});
		await db.insert(schema.assignmentTest).values({
			id: "test-top6",
			orgId: "org-1",
			skill: "reading",
			title: "8 Types Test",
		});

		const types = [
			{ type: "tfng", wrong: 8 },
			{ type: "ynng", wrong: 7 },
			{ type: "headings", wrong: 6 },
			{ type: "info", wrong: 5 },
			{ type: "features", wrong: 4 },
			{ type: "sentend", wrong: 3 },
			{ type: "summary", wrong: 2 },
			{ type: "shortans", wrong: 1 },
		];
		const questions: ReturnType<typeof qItem>[] = [];
		const answers: Record<string, string> = {};
		let idx = 0;
		for (const spec of types) {
			for (let j = 0; j < spec.wrong; j += 1) {
				questions.push(qItem({ answer: "TRUE", type: spec.type }));
				answers[String(idx)] = "FALSE";
				idx += 1;
			}
		}
		await db.insert(schema.quizAttempt).values({
			id: "qp-top6",
			orgId: "org-1",
			testId: "test-top6",
			studentId: "stu-top6",
			mode: "practice",
			status: "submitted",
			questionsSnapshot: JSON.stringify(questions),
			answers: JSON.stringify(answers),
			submittedAt: new Date("2026-12-17T09:00:00.000Z"),
		});

		const res = await aggregateWeeklyStudentReport(db, "org-1", WINDOW);
		expect(res.summary.topWeakestTypes).toHaveLength(6);
		expect(res.summary.topWeakestTypes.map((wt) => wt.questionType)).toEqual([
			"tfng",
			"ynng",
			"headings",
			"info",
			"features",
			"sentend",
		]);
		expect(res.summary.topWeakestTypes.map((wt) => wt.incorrectCount)).toEqual([
			8, 7, 6, 5, 4, 3,
		]);
	});

	test("handles empty cohort, 0 quiz/vocab, 100% quiz accuracy, and 0% vocab retention", async () => {
		// 0 students
		const empty = await aggregateWeeklyStudentReport(db, "org-1", WINDOW);
		expect(empty.summary).toEqual(createEmptyWeeklyReportSummary());

		// Seed 1 active student
		await db.insert(schema.classTable).values({
			id: "cls-edge",
			orgId: "org-1",
			name: "IELTS Edge",
			status: "active",
			type: "ielts",
		});
		await db
			.insert(schema.student)
			.values({ id: "stu-edge", orgId: "org-1", name: "Edge" });
		await db.insert(schema.enrollment).values({
			id: "enr-edge",
			orgId: "org-1",
			classId: "cls-edge",
			studentId: "stu-edge",
			status: "active",
		});

		// 0 quiz & 0 vocab
		const zeroRes = await aggregateWeeklyStudentReport(db, "org-1", WINDOW);
		expect(zeroRes.summary.overallQuizAccuracyRate).toBeNull();
		expect(zeroRes.summary.overallVocabRetentionRate).toBeNull();
		expect(zeroRes.summary.topWeakestTypes).toEqual([]);

		// 100% correct quiz + 0% vocab retention
		await db.insert(schema.assignmentTest).values({
			id: "test-perfect",
			orgId: "org-1",
			skill: "reading",
			title: "Perfect",
		});
		await db.insert(schema.quizAttempt).values({
			id: "qp-perfect",
			orgId: "org-1",
			testId: "test-perfect",
			studentId: "stu-edge",
			mode: "practice",
			status: "submitted",
			questionsSnapshot: JSON.stringify([
				qItem({ answer: "TRUE", type: "tfng" }),
				qItem({ answer: "FALSE", type: "tfng" }),
			]),
			answers: JSON.stringify({ "0": "TRUE", "1": "FALSE" }),
			submittedAt: new Date("2026-12-17T09:00:00.000Z"),
		});
		await db.insert(schema.vocabReviewLog).values({
			id: "vrl-again",
			studentId: "stu-edge",
			cardId: "card-edge",
			deckId: "deck-edge",
			sessionKind: "review",
			grade: "again",
			durationMs: 5000,
			reviewedAt: new Date("2026-12-16T10:00:00.000Z"),
			word: "resilient",
		});

		const edgeRes = await aggregateWeeklyStudentReport(db, "org-1", WINDOW);
		expect(edgeRes.summary.totalQuizQuestions).toBe(2);
		expect(edgeRes.summary.overallQuizAccuracyRate).toBe(100);
		expect(edgeRes.summary.topWeakestTypes).toEqual([]);
		expect(edgeRes.summary.totalVocabReviews).toBe(1);
		expect(edgeRes.summary.totalVocabGoodReviews).toBe(0);
		expect(edgeRes.summary.overallVocabRetentionRate).toBe(0);
	});
});
