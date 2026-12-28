import type { AssignmentSkill } from "@teacher-os/api/contracts";
import { gradeQuiz } from "@teacher-os/api/lib/grade-quiz";
import { addDaysISO } from "@teacher-os/api/vietnam-date";
import * as schema from "@teacher-os/db/schema/index";
import { studyPackSourceKey } from "../study-pack-clone";
import type { SeededClass } from "./seed-classes";
import type { SeedContext } from "./seed-context";
import type { SeedSize } from "./seed-sizes";

interface Question {
	stem: string;
	opts: string[] | null;
	answer: string;
	alts: string;
	type: string;
}

export interface SeededPrompt {
	id: string;
	title: string;
	skill: AssignmentSkill;
	type: string;
	questions: Question[];
}

const PROMPT_KINDS = [
	{ skill: "reading", part: "p3", type: "mcq" },
	{ skill: "listening", part: "s1", type: "mcq1" },
	{ skill: "writing", part: "task2", type: "opinion" },
	{ skill: "speaking", part: "part1", type: "hometown" },
	{ skill: "grammar", part: "g1", type: "mcq" },
	{ skill: "vocabulary", part: "v1", type: "gap" },
] as const;
const PROMPTS = 12;
const QUESTIONS_PER_PROMPT = 8;
const OPTIONS = ["one", "two", "three", "four"];
const ESSAY =
	"In my opinion, practising a little every day is better than studying for a long time once a week. First, short lessons are easier to remember. Second, students stay motivated.";

/** Đúng dạng đường dẫn của ứng dụng, nhưng trong kho không có file nào ở đó. */
const mediaKeyOf = (context: SeedContext, attemptId: string): string =>
	`quiz-media/${context.orgId}/${attemptId}/no-file`;

const isMarkedByTeacher = (skill: AssignmentSkill): boolean =>
	skill === "writing" || skill === "speaking";

function questionsFor(skill: AssignmentSkill, type: string): Question[] {
	if (isMarkedByTeacher(skill)) return [];
	return Array.from({ length: QUESTIONS_PER_PROMPT }, (_, i) =>
		type === "gap"
			? {
					stem: `Test sentence ${i + 1} has a ____ word.`,
					opts: null,
					answer: "missing",
					alts: "",
					type,
				}
			: {
					stem: `Test question ${i + 1}?`,
					opts: OPTIONS,
					answer: "ABCD"[i % 4] ?? "A",
					alts: "",
					type,
				},
	);
}

/** Ngân hàng đề, bộ đề, và một đề lấy từ thư viện chung mà trung tâm cũng có. */
export function addPrompts(context: SeedContext): SeededPrompt[] {
	const prompts = Array.from({ length: PROMPTS }, (_, i): SeededPrompt => {
		const { skill, part, type } =
			PROMPT_KINDS[i % PROMPT_KINDS.length] ?? PROMPT_KINDS[0];
		const prompt = {
			id: context.id("prompt", i + 1),
			title: `Đề thử ${skill} ${i + 1}`,
			skill,
			type,
			questions: questionsFor(skill, type),
		};
		const isShared = i === 4;
		context.add(
			schema.assignmentPrompt,
			{
				id: prompt.id,
				orgId: context.orgId,
				task: skill === "writing" ? part : "",
				genre: skill === "writing" ? type : "",
				skill,
				part,
				type,
				title: prompt.title,
				band: "6.5",
				prompt: "<p>Nội dung đề thử, chỉ để diễn tập.</p>",
				passage:
					skill === "reading" ? `<p>${"Test passage. ".repeat(40)}</p>` : "",
				transcript: skill === "listening" ? "Test transcript." : "",
				questions: JSON.stringify(prompt.questions),
				status: "ready",
				libraryRef: isShared
					? studyPackSourceKey("library_exercise", "rehearsal-shared")
					: null,
			},
			context.ago(120, i),
		);
		return prompt;
	});
	for (const [i, prompt] of prompts.slice(0, 4).entries()) {
		const testId = context.id("test", i + 1);
		context.add(
			schema.assignmentTest,
			{
				id: testId,
				orgId: context.orgId,
				title: `Bộ đề thử ${i + 1}`,
				skill: prompt.skill,
				status: "ready",
			},
			context.ago(118),
		);
		context.add(schema.assignmentTestPart, {
			id: `${testId}-part`,
			testId,
			promptId: prompt.id,
			part: PROMPT_KINDS[i]?.part ?? "p1",
			position: 0,
		});
	}
	return prompts;
}

const testIdOf = (context: SeedContext) => context.id("test", 1);

/** Điểm từ 5 tới 7,5 theo từng tiêu chí của kỹ năng. */
function scoresFor(context: SeedContext, id: string, skill: AssignmentSkill) {
	const criteria =
		skill === "writing"
			? ["task", "coherence", "lexical", "grammar"]
			: ["fluency", "lexical", "grammar", "pronunciation"];
	return Object.fromEntries(
		criteria.map((name) => [
			name,
			5 + Math.floor(context.chance(`${id}:${name}`) * 6) / 2,
		]),
	);
}

function addTeacherMarkedWork(
	context: SeedContext,
	attemptId: string,
	skill: AssignmentSkill,
	graded: boolean,
	submittedAt: Date,
	gradedAt: Date,
): void {
	if (skill === "speaking") {
		context.add(schema.quizAttemptMedia, {
			id: `${attemptId}-media`,
			attemptId,
			orgId: context.orgId,
			position: 1,
			mediaKey: mediaKeyOf(context, attemptId),
			mediaName: "bai-noi-thu.webm",
			mediaType: "audio/webm",
			mediaSize: 1024,
			uploadedAt: submittedAt,
		});
		context.add(
			schema.speakingTranscriptAnalysis,
			{
				attemptId,
				orgId: context.orgId,
				mediaKey: mediaKeyOf(context, attemptId),
				status: "ready",
				transcript: "I live in a small test town.",
				wordCount: 7,
				completedAt: gradedAt,
			},
			submittedAt,
		);
		return;
	}
	if (!graded) return;
	const scores = scoresFor(context, attemptId, skill);
	context.add(
		schema.aiGradingDraft,
		{
			attemptId,
			orgId: context.orgId,
			skill,
			status: "published",
			aiScores: scores,
			aiFeedback: "Nhận xét thử do công cụ diễn tập tạo.",
			reviewedScores: scores,
			gradingMode: "quick",
			draftedAt: submittedAt,
			publishedAt: gradedAt,
		},
		submittedAt,
	);
	context.add(
		schema.creditUsageLog,
		{
			id: `${attemptId}-quick-grade`,
			orgId: context.orgId,
			actorUserId: context.owner.userId,
			actionType: "quick_grade_writing",
			creditDelta: 0,
			txStatus: "settled",
			refId: attemptId,
			idempotencyKey: `quick_grade_writing:${attemptId}:claim`,
		},
		submittedAt,
	);
	context.add(
		schema.quizAttemptAnnotation,
		{
			id: `${attemptId}-note`,
			orgId: context.orgId,
			attemptId,
			startOffset: 0,
			endOffset: 13,
			note: "Ghi chú thử",
		},
		gradedAt,
	);
}

/** Bài làm một đề: câu trả lời và số câu đúng khớp nhau vì tính bằng hàm chấm thật. */
export function addAttempt(
	context: SeedContext,
	input: {
		id: string;
		prompt: SeededPrompt;
		studentId: string;
		assignmentId?: string;
		testId?: string;
		startedAt: Date;
		submittedAt: Date | null;
	},
): void {
	const { id, prompt, submittedAt } = input;
	const answers = Object.fromEntries(
		prompt.questions.map((question, i) => [
			String(i),
			context.chance(`${id}:${i}`) < 0.7 ? question.answer : "wrong",
		]),
	);
	const marked = isMarkedByTeacher(prompt.skill);
	const graded = marked && submittedAt !== null && context.chance(id) < 0.7;
	const gradedAt = graded
		? new Date(submittedAt.getTime() + 20 * 3_600_000)
		: null;
	const media =
		prompt.skill === "speaking" && submittedAt
			? {
					mediaKey: mediaKeyOf(context, id),
					mediaName: "bai-noi-thu.webm",
					mediaType: "audio/webm",
					mediaSize: 1024,
					mediaUploadedAt: submittedAt,
				}
			: {};
	context.add(schema.quizAttempt, {
		id,
		orgId: context.orgId,
		assignmentId: input.assignmentId ?? null,
		testId: input.testId ?? null,
		mode: input.assignmentId ? "assignment" : "practice",
		studentId: input.studentId,
		status: submittedAt ? "submitted" : "in_progress",
		questionsSnapshot: JSON.stringify(prompt.questions),
		answers: JSON.stringify(answers),
		essay: prompt.skill === "writing" ? ESSAY : "",
		totalQuestions: prompt.questions.length,
		correctCount:
			submittedAt && !marked
				? gradeQuiz(prompt.questions, answers, { promptType: prompt.type })
						.correctCount
				: null,
		gradeScores: graded ? scoresFor(context, id, prompt.skill) : null,
		gradeFeedback: graded ? "Bài làm thử, nhận xét thử." : "",
		gradedAt,
		startedAt: input.startedAt,
		submittedAt,
		...media,
	});
	if (marked && submittedAt) {
		addTeacherMarkedWork(
			context,
			id,
			prompt.skill,
			graded,
			submittedAt,
			gradedAt ?? submittedAt,
		);
	}
}

/** Bài tập đã giao từng lớp, người nhận, bài nộp và điểm. */
export function addHomework(
	context: SeedContext,
	size: SeedSize,
	classes: readonly SeededClass[],
	prompts: readonly SeededPrompt[],
): void {
	for (const cls of classes) {
		const studentIds = cls.enrollments.map(({ studentId }) => studentId);
		for (let n = 1; n <= size.assignmentsPerClass; n += 1) {
			const prompt = prompts[(cls.number + n) % prompts.length];
			const sessionDate = cls.heldDates[n];
			if (!prompt || !sessionDate) continue;
			const assignmentId = context.id("assignment", cls.number, n);
			const due = addDaysISO(sessionDate, 2);
			const onlySome = n % 5 === 0 && studentIds.length > 2;
			context.add(
				schema.classAssignment,
				{
					id: assignmentId,
					orgId: context.orgId,
					classId: cls.id,
					promptId: prompt.id,
					title: prompt.title,
					due,
					dueAt: context.at(due, "23:59"),
					sessionDate,
					targetScope: onlySome ? "students" : "class",
				},
				context.at(sessionDate, "21:55"),
			);
			for (const studentId of onlySome ? studentIds.slice(0, 2) : studentIds) {
				const attemptId = `${assignmentId}-${studentId}`;
				const roll = context.chance(`submits:${attemptId}`);
				const submittedAt =
					roll < 0.8
						? context.at(due, `${10 + Math.floor(roll * 15)}:15`)
						: null;
				context.add(
					schema.classAssignmentTarget,
					{
						id: `${attemptId}-target`,
						orgId: context.orgId,
						assignmentId,
						studentId,
						submittedAt: submittedAt?.toISOString() ?? null,
					},
					context.at(sessionDate, "21:55"),
				);
				if (!submittedAt && roll < 0.95) continue;
				addAttempt(context, {
					id: attemptId,
					prompt,
					studentId,
					assignmentId,
					startedAt: context.at(due, "07:30"),
					submittedAt,
				});
			}
		}
	}
}

/** Vài lượt tự luyện, không gắn với bài đã giao. */
export function addPractice(
	context: SeedContext,
	studentIds: readonly string[],
	prompts: readonly SeededPrompt[],
): void {
	const [prompt] = prompts;
	if (!prompt) return;
	for (const [i, studentId] of studentIds.slice(0, 5).entries()) {
		addAttempt(context, {
			id: context.id("practice", i + 1),
			prompt,
			studentId,
			testId: testIdOf(context),
			startedAt: context.ago(15 + i, 2),
			submittedAt: i === 4 ? null : context.ago(15 + i, 1),
		});
	}
}

/** Bộ đề tự soạn, gán cho lớp đầu tiên. */
export function addStudyPack(
	context: SeedContext,
	classes: readonly SeededClass[],
	prompts: readonly SeededPrompt[],
): void {
	const packId = context.id("pack", 1);
	const classPackId = context.id("class-pack", 1);
	const [cls] = classes;
	const chosen = prompts.filter(({ skill }) => !isMarkedByTeacher(skill));
	context.add(
		schema.studyPack,
		{
			id: packId,
			orgId: context.orgId,
			title: "Bộ tự học thử",
			status: "ready",
			createdBy: context.owner.userId,
		},
		context.ago(70),
	);
	const startDate = context.dayBefore(50);
	if (cls) {
		context.add(
			schema.classStudyPack,
			{
				id: classPackId,
				orgId: context.orgId,
				classId: cls.id,
				packId,
				title: "Bộ tự học thử",
				startDate,
				createdBy: context.owner.userId,
			},
			context.ago(52),
		);
	}
	for (const [i, prompt] of chosen.slice(0, 3).entries()) {
		context.add(schema.studyPackItem, {
			id: `${packId}-item-${i + 1}`,
			packId,
			dayIndex: i + 1,
			position: 0,
			sourceKind: "org_prompt",
			sourceId: prompt.id,
		});
		if (!cls) continue;
		const due = addDaysISO(startDate, i);
		const assignmentId = `${classPackId}-day-${i + 1}`;
		context.add(
			schema.classAssignment,
			{
				id: assignmentId,
				orgId: context.orgId,
				classId: cls.id,
				promptId: prompt.id,
				title: prompt.title,
				due,
				dueAt: context.at(due, "17:00"),
				availableAt: context.at(due, "06:00"),
				classStudyPackId: classPackId,
			},
			context.ago(52),
		);
		for (const { studentId } of cls.enrollments) {
			context.add(
				schema.classAssignmentTarget,
				{
					id: `${assignmentId}-${studentId}-target`,
					orgId: context.orgId,
					assignmentId,
					studentId,
				},
				context.ago(52),
			);
		}
	}
}
