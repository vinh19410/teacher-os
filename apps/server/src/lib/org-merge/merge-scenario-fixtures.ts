import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import {
	daysAgo,
	insertRows,
	type MergeHarness,
	SOURCE,
} from "./merge-test-fixtures";

const QUESTIONS = JSON.stringify([
	{ stem: "Thủ đô của Pháp?", opts: ["Paris", "Lyon"], answer: "A" },
]);

/** Lớp thứ hai của giáo viên, dùng được qua mọi màn hình. */
export const CLASS = "live-class";
/** Học viên đã nhận khảo sát trước khi gộp, và học viên chưa. */
export const SURVEYED = "live-surveyed";
export const PENDING = "live-pending";
export const STUDENTS = [SURVEYED, PENDING] as const;
export const FORM = "live-form";
export const ORG_RULE = "live-rule";
export const PROMPT = "live-prompt";

/** Buổi thứ `number` của một học viên; buổi 1 và 2 đã học. */
const lessonOf = (studentId: string, number: number, done: boolean) => ({
	id: `lesson-${studentId}-${number}`,
	orgId: SOURCE,
	classId: CLASS,
	enrollmentId: `enroll-${studentId}`,
	day: 1,
	time: "19:00",
	dur: 90,
	date: `2026-05-${String(number).padStart(2, "0")}`,
	status: done ? "completed" : "upcoming",
	completedAt: done ? daysAgo(20 - number) : null,
});

/**
 * Một giáo viên đang dạy: hai học viên đăng nhập được, bài đã nộp, hóa đơn chưa
 * đóng và quy tắc khảo sát cho mọi lớp đã chạy cho cả hai.
 */
export async function seedLiveClass({ db, addUser }: MergeHarness) {
	const orgId = SOURCE;
	for (const id of STUDENTS) await addUser(`user-${id}`, { role: "student" });
	await db
		.insert(schema.classTable)
		.values({ id: CLASS, orgId, name: "Lớp tối thứ Hai", sessionsTotal: 10 });
	await insertRows(
		db,
		schema.student,
		STUDENTS.map((id) => ({
			id,
			orgId,
			name: `Học viên ${id}`,
			email: `user-${id}@example.com`,
		})),
	);
	await insertRows(
		db,
		schema.enrollment,
		STUDENTS.map((id) => ({
			id: `enroll-${id}`,
			orgId,
			classId: CLASS,
			studentId: id,
		})),
	);
	await insertRows(
		db,
		schema.lesson,
		STUDENTS.flatMap((id) =>
			[1, 2, 3, 4].map((number) => lessonOf(id, number, number <= 2)),
		),
	);
	await db.insert(schema.assignmentPrompt).values({
		id: PROMPT,
		orgId,
		task: "task1",
		genre: "reading",
		skill: "reading",
		type: "mcq",
		title: "Bài đọc riêng",
		prompt: "",
		passage: "Đoạn văn",
		questions: QUESTIONS,
		status: "ready",
	});
	await db.insert(schema.classAssignment).values({
		id: "live-assignment",
		orgId,
		classId: CLASS,
		promptId: PROMPT,
		title: "Bài về nhà",
		due: "2026-06-20",
	});
	await insertRows(
		db,
		schema.classAssignmentTarget,
		STUDENTS.map((id) => ({
			id: `target-${id}`,
			orgId,
			assignmentId: "live-assignment",
			studentId: id,
			submittedAt: id === SURVEYED ? "2026-05-30" : null,
		})),
	);
	await db.insert(schema.quizAttempt).values({
		id: "live-attempt",
		orgId,
		assignmentId: "live-assignment",
		studentId: SURVEYED,
		status: "submitted",
		questionsSnapshot: QUESTIONS,
		answers: '{"0":"A"}',
		correctCount: 1,
		totalQuestions: 1,
		startedAt: daysAgo(2),
		submittedAt: daysAgo(2),
	});
	await db.insert(schema.invoice).values({
		id: "live-invoice",
		orgId,
		studentId: PENDING,
		enrollmentId: `enroll-${PENDING}`,
		amount: 500_000,
		paymentCode: "TOSAB12CD34",
	});
	await seedSurvey({ db });
}

async function seedSurvey({ db }: Pick<MergeHarness, "db">) {
	const author = {
		createdByUserId: "teacher-one",
		createdByEmail: "teacher-one@example.com",
	};
	await db.insert(schema.feedbackForm).values({
		id: FORM,
		orgId: SOURCE,
		title: "Khảo sát buổi 2",
		status: "active",
		questionCount: 1,
		...author,
		updatedByUserId: author.createdByUserId,
		updatedByEmail: author.createdByEmail,
	});
	await db.insert(schema.feedbackQuestion).values({
		id: "live-question",
		formId: FORM,
		position: 0,
		type: "textarea",
		label: "Em thấy lớp thế nào?",
	});
	await db.insert(schema.feedbackTriggerRule).values(
		[2, 3].map((milestone) => ({
			id: `${ORG_RULE}-${milestone}`,
			formId: FORM,
			triggerType: "session_milestone" as const,
			milestoneSessionNumber: milestone,
			scope: "org" as const,
			orgId: SOURCE,
			uniquenessKey: `${FORM}:org:${SOURCE}:all:all:session_milestone:${milestone}`,
			effectiveFrom: daysAgo(100),
			...author,
		})),
	);
	await insertRows(
		db,
		schema.feedbackDispatch,
		STUDENTS.map((id) => ({
			id: `dispatch-${id}`,
			orgId: SOURCE,
			formId: FORM,
			studentId: id,
			classId: CLASS,
			enrollmentId: `enroll-${id}`,
			source: "auto" as const,
			triggerRuleId: `${ORG_RULE}-2`,
			autoDedupeKey: `auto:${ORG_RULE}-2:enroll-${id}`,
			triggerContextJson: JSON.stringify({
				trigger: "session_milestone",
				milestoneSessionNumber: 2,
				completedSessionCount: 2,
			}),
			status: id === SURVEYED ? ("submitted" as const) : ("pending" as const),
			submittedAt: id === SURVEYED ? daysAgo(1) : null,
		})),
	);
}

/** Buổi học tiếp theo của cả lớp đã dạy xong. */
export async function completeLesson(
	{ db, clock }: MergeHarness,
	number: number,
): Promise<void> {
	for (const id of STUDENTS) {
		await db
			.update(schema.lesson)
			.set({ status: "completed", completedAt: new Date(clock.now) })
			.where(eq(schema.lesson.id, `lesson-${id}-${number}`));
	}
}

/** Học viên gọi API với mã trung tâm mà ứng dụng của họ đang nhớ. */
export async function asStudent(
	h: MergeHarness,
	studentId: string,
	path: string,
	options: { orgId?: string; method?: string; body?: unknown } = {},
): Promise<Response> {
	const { orgId, ...init } = options;
	return h.request(`user-${studentId}`, `/api/student${path}`, {
		...init,
		headers: orgId ? { "x-student-org-id": orgId } : {},
	});
}
