import { planAbsenceMakeupSlot } from "@teacher-os/api/absence-shift";
import {
	type AttendanceStatus,
	lessonStatusForAttendance,
} from "@teacher-os/api/contracts";
import {
	isoToLessonWeekday,
	parseStoredSchedule,
	skeletonOf,
} from "@teacher-os/api/skeleton";
import { addDaysISO } from "@teacher-os/api/vietnam-date";
import * as schema from "@teacher-os/db/schema/index";
import type { SeedContext } from "./seed-context";
import type { SeedSize } from "./seed-sizes";

/** Hồ sơ của một tài khoản học viên thử: cùng email thì ghép được với hồ sơ kia. */
export interface PairedProfile {
	email: string;
	/** Hồ sơ mang email này đã có sẵn ở nơi đó; dùng lại thay vì tạo thêm. */
	existingId?: string;
}

export interface SeededEnrollment {
	id: string;
	studentId: string;
}

export interface SeededClass {
	id: string;
	number: number;
	tuitionFee: number;
	enrollments: SeededEnrollment[];
	/** Các buổi đã học, theo thứ tự ngày. */
	heldDates: string[];
}

export interface Roster {
	studentIds: string[];
	classes: SeededClass[];
}

type SessionState = "held" | "upcoming" | "holiday" | "cancelled";

const LESSONS_BEFORE_LEAVING = 4;
const SAME_NAME_STUDENTS = 3;
const WEEKDAY_PAIRS = [
	[0, 2],
	[1, 3],
	[2, 4],
	[3, 5],
	[4, 6],
];
const START_TIMES = ["17:30", "19:00", "20:15"];
const LESSON_MINUTES = 75;

const endOf = (start: string): string => {
	const [hours = 0, minutes = 0] = start.split(":").map(Number);
	const end = hours * 60 + minutes + LESSON_MINUTES;
	return `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
};

/** Phần lớn đi học; còn lại rải đủ các kiểu vắng mà màn điểm danh có. */
function attendanceFor(roll: number): AttendanceStatus {
	if (roll < 0.86) return "present";
	if (roll < 0.92) return "late";
	if (roll < 0.95) return "unexcused";
	return roll < 0.98 ? "excused" : "excused_shift";
}

function addStudents(
	context: SeedContext,
	size: SeedSize,
	paired: readonly PairedProfile[],
): string[] {
	const ids: string[] = [];
	for (let n = 1; n <= size.classes * size.studentsPerClass; n += 1) {
		const profile = paired[n - 1];
		const id = profile?.existingId ?? context.id("student", n);
		ids.push(id);
		if (profile?.existingId) continue;
		context.add(
			schema.student,
			{
				id,
				orgId: context.orgId,
				// Vài tên giống hệt nhau ở mọi nơi: trùng tên không phải là trùng người.
				name:
					n <= SAME_NAME_STUDENTS
						? `Học viên Trùng Tên ${n}`
						: `Học viên Thử ${n} (${context.owner.prefix})`,
				email: profile?.email ?? "",
				parentName: n % 3 === 0 ? `Phụ huynh Thử ${n}` : "",
				currentLevel: n % 2 === 0 ? "basic" : "intermediate",
				targetScore: n % 4 === 0 ? "6.5" : null,
			},
			context.ago(110, n),
		);
	}
	return ids;
}

/** Nghỉ toàn bộ có học bù, và nghỉ riêng vài lớp thì hủy buổi. */
function addHolidays(context: SeedContext, classIds: readonly string[]) {
	const shift = { from: context.dayBefore(41), to: context.dayBefore(40) };
	const cancel = { from: context.dayBefore(27), to: context.dayBefore(24) };
	const cancelledClasses = classIds.slice(0, 2);
	const shiftId = context.id("holiday", "all");
	const cancelId = context.id("holiday", "some");
	context.add(
		schema.organizationHoliday,
		{
			id: shiftId,
			orgId: context.orgId,
			name: "Nghỉ lễ thử",
			fromDate: shift.from,
			toDate: shift.to,
			scope: "org",
			mode: "shift",
			notify: false,
			createdByUserId: context.owner.userId,
		},
		context.ago(60),
	);
	context.add(
		schema.organizationHoliday,
		{
			id: cancelId,
			orgId: context.orgId,
			name: "Nghỉ riêng vài lớp",
			fromDate: cancel.from,
			toDate: cancel.to,
			scope: "classes",
			mode: "cancel",
			notify: false,
			createdByUserId: context.owner.userId,
		},
		context.ago(50),
	);
	for (const classId of cancelledClasses) {
		context.add(schema.organizationHolidayClass, {
			id: `${cancelId}-${classId}`,
			holidayId: cancelId,
			classId,
		});
	}
	const within = (range: { from: string; to: string }, date: string) =>
		date >= range.from && date <= range.to;
	return {
		shiftId,
		cancelId,
		isShifted: (date: string) => within(shift, date),
		isCancelled: (classId: string, date: string) =>
			cancelledClasses.includes(classId) && within(cancel, date),
		dates: new Set([shift.from, shift.to]),
	};
}

type Holidays = ReturnType<typeof addHolidays>;

/** Lịch của cả lớp, kể cả buổi nghỉ và các buổi bù nối vào cuối. */
function sessionsOf(
	context: SeedContext,
	cls: { id: string; schedule: string; startDate: string; total: number },
	holidays: Holidays,
): { date: string; state: SessionState }[] {
	const parsed = parseStoredSchedule(cls.schedule);
	const skeleton = parsed && skeletonOf(parsed, cls.startDate, cls.total);
	if (!parsed || !skeleton) throw new Error("the seeded schedule is not valid");
	const dates = [...skeleton.values()].flat().sort();
	const plain = (date: string): SessionState =>
		date < context.todayISO ? "held" : "upcoming";
	const makeups: string[] = [];
	const sessions = dates.map((date) => {
		if (holidays.isCancelled(cls.id, date)) {
			context.add(
				schema.holidaySessionCancel,
				{
					id: context.id("holiday-cancel", cls.id, date),
					orgId: context.orgId,
					holidayId: holidays.cancelId,
					classId: cls.id,
					date,
				},
				context.ago(50),
			);
			return { date, state: "cancelled" as const };
		}
		if (!holidays.isShifted(date)) return { date, state: plain(date) };
		let makeup = addDaysISO(makeups.at(-1) ?? dates.at(-1) ?? date, 1);
		while (!parsed.days.includes(isoToLessonWeekday(makeup) - 1)) {
			makeup = addDaysISO(makeup, 1);
		}
		makeups.push(makeup);
		context.add(
			schema.holidaySessionShift,
			{
				id: context.id("holiday-shift", cls.id, date),
				orgId: context.orgId,
				holidayId: holidays.shiftId,
				classId: cls.id,
				originalDate: date,
				makeupDate: makeup,
			},
			context.ago(60),
		);
		return { date, state: "holiday" as const };
	});
	return [
		...sessions,
		...makeups.map((date) => ({ date, state: plain(date) })),
	];
}

function addLessons(
	context: SeedContext,
	cls: { id: string; schedule: string; start: string },
	enrollment: SeededEnrollment,
	sessions: readonly { date: string; state: SessionState }[],
	holidayDates: ReadonlySet<string>,
): void {
	let hasMakeup = false;
	const lessonId = (date: string) => `${enrollment.id}-${date}`;
	const add = (
		date: string,
		values: Pick<typeof schema.lesson.$inferInsert, "status"> &
			Partial<typeof schema.lesson.$inferInsert>,
	) =>
		context.add(
			schema.lesson,
			{
				id: lessonId(date),
				orgId: context.orgId,
				classId: cls.id,
				enrollmentId: enrollment.id,
				day: isoToLessonWeekday(date),
				time: cls.start,
				dur: LESSON_MINUTES,
				date,
				...values,
			},
			context.ago(95),
		);

	for (const { date, state } of sessions) {
		if (state !== "held") {
			add(date, { status: state });
			continue;
		}
		let attendance = attendanceFor(
			context.chance(`attendance:${enrollment.id}:${date}`),
		);
		const makeup =
			attendance === "excused_shift" && !hasMakeup
				? planAbsenceMakeupSlot({
						classSchedule: cls.schedule,
						schedulingMode: "auto",
						sourceLesson: {
							date,
							day: isoToLessonWeekday(date),
							time: cls.start,
							dur: LESSON_MINUTES,
						},
						enrollmentLessonDates: sessions.map((session) => session.date),
						holidayDates,
						todayISO: date,
					})
				: null;
		if (attendance === "excused_shift" && !makeup) attendance = "present";
		const status = lessonStatusForAttendance(attendance);
		add(date, {
			status,
			attendance,
			attendanceNote: attendance === "excused" ? "Báo ốm" : null,
			completedAt: status === "completed" ? context.at(date, "21:45") : null,
		});
		if (!makeup) continue;
		hasMakeup = true;
		add(makeup.date, { status: "upcoming" });
		context.add(
			schema.attendanceAbsenceShift,
			{
				id: `${lessonId(date)}-makeup`,
				orgId: context.orgId,
				classId: cls.id,
				enrollmentId: enrollment.id,
				sourceLessonId: lessonId(date),
				makeupLessonId: lessonId(makeup.date),
				originalDate: date,
				makeupDate: makeup.date,
			},
			context.at(date, "21:45"),
		);
	}
}

/** Học viên, lớp, lịch học, điểm danh và gói buổi học. */
export function addClasses(
	context: SeedContext,
	size: SeedSize,
	paired: readonly PairedProfile[] = [],
): Roster {
	const studentIds = addStudents(context, size, paired);
	const numbers = Array.from({ length: size.classes }, (_, i) => i + 1);
	const classId = (number: number) => context.id("class", number);
	const holidays = addHolidays(context, numbers.map(classId));
	const startDate = context.dayBefore((size.sessionsPerClass / 2 - 1) * 7);

	const classes = numbers.map((number): SeededClass => {
		const id = classId(number);
		const start = START_TIMES[number % START_TIMES.length] ?? "19:00";
		const schedule = JSON.stringify({
			days: WEEKDAY_PAIRS[number % WEEKDAY_PAIRS.length],
			start,
			end: endOf(start),
		});
		const tuitionFee = 2_400_000 + number * 50_000;
		context.add(
			schema.classTable,
			{
				id,
				orgId: context.orgId,
				name:
					number === 1
						? "Lớp Thử Trùng Tên"
						: `Lớp Thử ${number} (${context.owner.prefix})`,
				type: number % 4 === 0 ? "communication" : "ielts",
				level: "Pre-IELTS",
				skills: "[]",
				mode: "Offline",
				syllabusId: context.id("syllabus-class", number),
				schedule,
				sessionsTotal: size.sessionsPerClass,
				startDate,
				tuitionFee,
			},
			context.ago(100, number),
		);
		const sessions = sessionsOf(
			context,
			{ id, schedule, startDate, total: size.sessionsPerClass },
			holidays,
		);
		const heldDates = sessions
			.filter(({ state }) => state === "held")
			.map(({ date }) => date);
		for (const [i, date] of heldDates.entries()) {
			context.add(
				schema.classSession,
				{
					id: `${id}-session-${date}`,
					orgId: context.orgId,
					classId: id,
					date,
					time: start,
					dur: LESSON_MINUTES,
					topic: `Buổi ${i + 1}: nội dung thử`,
				},
				context.at(date, "21:50"),
			);
		}

		const first = (number - 1) * size.studentsPerClass;
		const members = studentIds.slice(first, first + size.studentsPerClass);
		const guests = studentIds
			.slice(0, size.secondClassStudents)
			.filter((_, i) => (i % (size.classes - 1)) + 2 === number)
			.filter((studentId) => !members.includes(studentId));
		const enroll = (studentId: string, removed = false): SeededEnrollment => {
			const student = String(studentIds.indexOf(studentId) + 1);
			const enrollment = {
				id: context.id("enrollment", number, student.padStart(3, "0")),
				studentId,
			};
			context.add(
				schema.enrollment,
				{
					id: enrollment.id,
					orgId: context.orgId,
					classId: id,
					studentId,
					status: removed ? "removed" : "active",
					removedAt: removed ? context.ago(45) : null,
				},
				context.ago(96),
			);
			addLessons(
				context,
				{ id, schedule, start },
				enrollment,
				removed ? sessions.slice(0, LESSONS_BEFORE_LEAVING) : sessions,
				holidays.dates,
			);
			context.add(
				schema.sessionPackage,
				{
					id: `${enrollment.id}-package`,
					orgId: context.orgId,
					studentId,
					enrollmentId: enrollment.id,
					total: size.sessionsPerClass,
					price: tuitionFee,
					mode: "Offline",
					start: startDate.split("-").slice(1).reverse().join("/"),
				},
				context.ago(96),
			);
			return enrollment;
		};
		const enrollments = [...members, ...guests].map((studentId) =>
			enroll(studentId),
		);
		// Cách một lớp lại có một người học thử vài buổi rồi thôi.
		const leaver =
			number % 2 === 0
				? studentIds[first + size.studentsPerClass + 1]
				: undefined;
		if (leaver) enroll(leaver, true);
		return { id, number, tuitionFee, enrollments, heldDates };
	});
	return { studentIds, classes };
}
