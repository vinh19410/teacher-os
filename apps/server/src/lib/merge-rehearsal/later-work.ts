import { isoToLessonWeekday } from "@teacher-os/api/skeleton";
import { addDaysISO } from "@teacher-os/api/vietnam-date";
import * as schema from "@teacher-os/db/schema/index";
import type { D1Connection } from "./d1-connection";
import type { SeededClass } from "./seed-classes";
import type { SeedContext } from "./seed-context";
import { addAttempt, type SeededPrompt } from "./seed-homework";
import { addInvoice, type Till } from "./seed-money";
import type { SizeName } from "./seed-sizes";
import { addCard, type SeededWord } from "./seed-vocabulary";

/** Việc phát sinh thêm sau khi gộp, tính trên mỗi lớp hoặc mỗi học viên. */
export interface LaterSize {
	extraSessions: number;
	extraAssignments: number;
	learners: number;
	extraCards: number;
	reviewsPerCard: number;
}

export const LATER_SIZES: Readonly<Record<SizeName | "center", LaterSize>> = {
	real: {
		extraSessions: 5,
		extraAssignments: 3,
		learners: 30,
		extraCards: 10,
		reviewsPerCard: 3,
	},
	large: {
		extraSessions: 2,
		extraAssignments: 1,
		learners: 100,
		extraCards: 3,
		reviewsPerCard: 2,
	},
	"one-student": {
		extraSessions: 6,
		extraAssignments: 6,
		learners: 1,
		extraCards: 250,
		reviewsPerCard: 5,
	},
	center: {
		extraSessions: 5,
		extraAssignments: 3,
		learners: 8,
		extraCards: 10,
		reviewsPerCard: 3,
	},
};

/** Chạy lại thì phải chọn đúng những ngày cũ, nên buổi thêm lần trước không tính. */
export const LATE_PREFIX = "rehearsal-late";
/** Hóa đơn thêm sau nối tiếp dãy số riêng để không trùng mã chuyển khoản. */
const FIRST_LATE_INVOICE = 500_001;
const LATE_LESSON_TIME = "08:00";
const LATE_LESSON_MINUTES = 60;

/** Lớp và học viên đang học do công cụ này tạo, đọc theo nơi chúng đang ở. */
export async function readRoster(
	connection: D1Connection,
	orgId: string,
	classPrefix: string,
): Promise<SeededClass[]> {
	const { rows } = await connection.query(
		`SELECT e.id, e.class_id, e.student_id, c.tuition_fee
		FROM enrollment e JOIN class c ON c.id = e.class_id
		WHERE e.org_id = ?1 AND c.org_id = ?1 AND e.status = 'active'
			AND substr(c.id, 1, length(?2)) = ?2
		ORDER BY e.class_id, e.id`,
		[orgId, classPrefix],
	);
	const dates = await connection.query(
		`SELECT DISTINCT class_id, date FROM lesson
		WHERE org_id = ?1 AND substr(class_id, 1, length(?2)) = ?2 AND date IS NOT NULL
			AND substr(id, 1, length(?3)) <> ?3`,
		[orgId, classPrefix, LATE_PREFIX],
	);
	const classes = new Map<string, SeededClass>();
	for (const row of rows) {
		const id = String(row.class_id);
		const cls = classes.get(id) ?? {
			id,
			number: Number(id.slice(classPrefix.length)),
			tuitionFee: Number(row.tuition_fee),
			enrollments: [],
			heldDates: dates.rows
				.filter((other) => other.class_id === id)
				.map(({ date }) => String(date)),
		};
		cls.enrollments.push({
			id: String(row.id),
			studentId: String(row.student_id),
		});
		classes.set(id, cls);
	}
	return [...classes.values()];
}

/** Những ngày gần đây mà lớp chưa có buổi nào. */
function freeDates(
	context: SeedContext,
	cls: SeededClass,
	count: number,
): string[] {
	const taken = new Set(cls.heldDates);
	const free: string[] = [];
	for (let days = 2; free.length < count; days += 1) {
		const date = context.dayBefore(days);
		if (!taken.has(date)) free.push(date);
	}
	return free;
}

function addExtraSessions(
	context: SeedContext,
	cls: SeededClass,
	dates: readonly string[],
): void {
	for (const date of dates) {
		const endedAt = context.at(date, "09:10");
		context.add(
			schema.classSession,
			{
				id: context.id("session", cls.id, date),
				orgId: context.orgId,
				classId: cls.id,
				date,
				time: LATE_LESSON_TIME,
				dur: LATE_LESSON_MINUTES,
				topic: "Buổi học thêm sau khi gộp",
			},
			endedAt,
		);
		for (const enrollment of cls.enrollments) {
			context.add(
				schema.lesson,
				{
					id: context.id("lesson", enrollment.id, date),
					orgId: context.orgId,
					classId: cls.id,
					enrollmentId: enrollment.id,
					day: isoToLessonWeekday(date),
					time: LATE_LESSON_TIME,
					dur: LATE_LESSON_MINUTES,
					date,
					status: "completed",
					attendance: "present",
					completedAt: endedAt,
				},
				endedAt,
			);
		}
	}
}

function addExtraAssignments(
	context: SeedContext,
	cls: SeededClass,
	dates: readonly string[],
	prompts: readonly SeededPrompt[],
	count: number,
): void {
	for (let n = 1; n <= count; n += 1) {
		const prompt = prompts[(cls.number + n * 5) % prompts.length];
		const sessionDate = dates[n % dates.length];
		if (!prompt || !sessionDate) continue;
		const due = addDaysISO(sessionDate, 1);
		const assignmentId = context.id("assignment", cls.id, n);
		const assignedAt = context.at(sessionDate, "10:00");
		context.add(
			schema.classAssignment,
			{
				id: assignmentId,
				orgId: context.orgId,
				classId: cls.id,
				promptId: prompt.id,
				title: prompt.title,
				due,
				dueAt: context.at(due, "00:30"),
				sessionDate,
			},
			assignedAt,
		);
		for (const { studentId } of cls.enrollments) {
			const id = `${assignmentId}-${studentId}`;
			const submittedAt =
				context.chance(id) < 0.9 ? context.at(sessionDate, "20:00") : null;
			context.add(
				schema.classAssignmentTarget,
				{
					id: `${id}-target`,
					orgId: context.orgId,
					assignmentId,
					studentId,
					submittedAt: submittedAt?.toISOString() ?? null,
				},
				assignedAt,
			);
			if (!submittedAt) continue;
			addAttempt(context, {
				id,
				prompt,
				studentId,
				assignmentId,
				startedAt: context.at(sessionDate, "19:00"),
				submittedAt,
			});
		}
	}
}

/**
 * Lớp tiếp tục học ở trung tâm: buổi và điểm danh mới, bài giao và bài nộp mới, thẻ
 * từ và lượt ôn mới, hóa đơn mới với tiền vào tài khoản của trung tâm. Mọi mốc giờ
 * lùi về mấy tuần trước để không việc nào trông như đang diễn ra.
 */
export function addLaterWork(
	context: SeedContext,
	size: LaterSize,
	work: {
		classes: readonly SeededClass[];
		prompts: readonly SeededPrompt[];
		/** Từ mà học viên mang số này chưa có thẻ. */
		newWords: (learner: number) => readonly SeededWord[];
		till: Till;
	},
): void {
	const { classes, prompts, till } = work;
	let invoiceNumber = FIRST_LATE_INVOICE;
	for (const cls of classes) {
		const dates = freeDates(context, cls, size.extraSessions);
		addExtraSessions(context, cls, dates);
		addExtraAssignments(context, cls, dates, prompts, size.extraAssignments);
		for (const enrollment of cls.enrollments) {
			const id = context.id("invoice", enrollment.id);
			const roll = context.chance(id);
			addInvoice(context, till, {
				id,
				enrollment,
				number: invoiceNumber,
				amount: cls.tuitionFee / 2,
				due: context.dayBefore(3),
				createdAt: context.ago(15),
				receipts:
					roll < 0.4
						? [{ share: 1, via: "bank", paidAt: context.ago(6) }]
						: roll < 0.7
							? [{ share: 0.5, via: "cash", paidAt: context.ago(5) }]
							: [],
			});
			invoiceNumber += 1;
		}
	}
	for (const [learner, studentId] of learnersIn(classes, size.learners)) {
		const words = work.newWords(learner).slice(0, size.extraCards);
		for (const [c, word] of words.entries()) {
			addCard(context, {
				id: context.id("card", learner, c + 1),
				studentId,
				word,
				learnedAt: context.ago(45 - (c % 20), learner % 12).getTime(),
				reviews: size.reviewsPerCard,
			});
		}
	}
}

/**
 * Số thứ tự của học viên nằm ở cuối mã ghi danh và không đổi khi hồ sơ được ghép sang
 * hồ sơ của trung tâm.
 */
function learnersIn(
	classes: readonly SeededClass[],
	count: number,
): Map<number, string> {
	const learners = new Map<number, string>();
	for (const { id, studentId } of classes.flatMap((cls) => cls.enrollments)) {
		const number = Number(id.split("-").at(-1));
		if (number <= count) learners.set(number, studentId);
	}
	return learners;
}
