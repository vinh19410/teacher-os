import {
	CLASS_ASSIGNMENT_BULK_MAX_PROMPTS,
	CLASS_ASSIGNMENT_ERROR_CODES,
	CLASS_ERROR_CODES,
	type ClassAssignmentDeadlineUpdateResponse,
	type ClassAssignmentRecallResponse,
	type ClassAssignmentTargetScope,
	optionBankKindFor,
	TIME_REGEX,
} from "@teacher-os/api/contracts";
import {
	isCompleteOptionBank,
	parseStrictOptionBank,
} from "@teacher-os/api/lib/option-bank";
import { parseStartDateStrict } from "@teacher-os/api/skeleton";
import {
	vietnamDateTimeMs,
	vietnamTodayISO,
} from "@teacher-os/api/vietnam-date";
import { aiGradingDraft } from "@teacher-os/db/schema/ai-grading-draft";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import { classTable } from "@teacher-os/db/schema/class";
import {
	classAssignment,
	classAssignmentTarget,
} from "@teacher-os/db/schema/class-assignment";
import { classSession } from "@teacher-os/db/schema/class-session";
import { enrollment } from "@teacher-os/db/schema/enrollment";
import { gradingFeedbackAudioDraft } from "@teacher-os/db/schema/grading-feedback-audio-draft";
import { lesson } from "@teacher-os/db/schema/lesson";
import { notificationRecord } from "@teacher-os/db/schema/notification-record";
import { holidaySessionShift } from "@teacher-os/db/schema/organization-holiday";
import { quizAttempt } from "@teacher-os/db/schema/quiz-attempt";
import { quizAttemptAnnotation } from "@teacher-os/db/schema/quiz-attempt-annotation";
import { quizAttemptMedia } from "@teacher-os/db/schema/quiz-attempt-media";
import { syllabusLesson, syllabusModule } from "@teacher-os/db/schema/syllabus";
import {
	and,
	asc,
	desc,
	eq,
	inArray,
	isNotNull,
	isNull,
	notLike,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../../app";
import { parseQuestions } from "../../routes/snapshot";
import type { MediaStore } from "../media-store";
import {
	emitNotifications,
	type NotificationDeps,
} from "../notifications/emit";
import {
	assignmentDeadlineUpdatedEvents,
	assignmentPublishedEvents,
	assignmentsBulkPublishedEvents,
	testDeadlineUpdatedEvents,
	testPublishedEvents,
} from "../notifications/templates";
import { findClassCurriculum } from "../syllabus-curriculum";
import {
	describeExamLocks,
	EXAM_LOCKED_UNTIL,
	type ExamLock,
	findUpcomingExam,
	isExamKind,
	isExamLocked,
} from "./exam-release";
import { wholeDeliveryIdsSql } from "./test-delivery";

export const CLASS_ASSIGNMENT_LIMIT_PER_CLASS = 200;
export const CLASS_ASSIGNMENT_MAX_STUDENTS = 100;
/** 15 rows * 5 bind columns = 75 < 100 D1 bind parameter limit. */
export const TARGET_INSERT_CHUNK_SIZE = 15;
/** Maximum statements per db.batch call for D1 safety. */
export const D1_BATCH_STATEMENT_LIMIT = 50;
/** Keeps `IN (...)` lists comfortably under D1's 100 bind parameter limit. */
export const MAX_QUERY_CHUNK = 50;

export const CLASS_ASSIGNMENT_SERVICE_CODES = {
	CLASS_NOT_FOUND: "CLASS_NOT_FOUND",
	CLASS_PAUSED: CLASS_ERROR_CODES.CLASS_PAUSED,
	PROMPT_NOT_FOUND: CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_NOT_FOUND,
	PROMPT_NOT_READY: CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_NOT_READY,
	PROMPT_OPTION_BANK_INVALID:
		CLASS_ASSIGNMENT_ERROR_CODES.PROMPT_OPTION_BANK_INVALID,
	DUPLICATE_PROMPTS: CLASS_ASSIGNMENT_ERROR_CODES.DUPLICATE_PROMPTS,
	INVALID_SESSION: CLASS_ASSIGNMENT_ERROR_CODES.INVALID_SESSION,
	INVALID_DATE: CLASS_ASSIGNMENT_ERROR_CODES.INVALID_DATE,
	PAST_TIME: CLASS_ASSIGNMENT_ERROR_CODES.PAST_TIME,
	DUPLICATE_STUDENTS: "DUPLICATE_STUDENTS",
	STUDENT_NOT_ENROLLED: "STUDENT_NOT_ENROLLED",
	NO_ACTIVE_STUDENTS: "NO_ACTIVE_STUDENTS",
	ROSTER_LIMIT_EXCEEDED: "ROSTER_LIMIT_EXCEEDED",
	ASSIGNMENT_LIMIT_REACHED:
		CLASS_ASSIGNMENT_ERROR_CODES.ASSIGNMENT_LIMIT_REACHED,
	DUPLICATE_SESSION_ASSIGNMENT: "DUPLICATE_SESSION_ASSIGNMENT",
	ASSIGNMENT_NOT_FOUND: CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND,
	ASSIGNMENT_HAS_SUBMISSIONS: CLASS_ASSIGNMENT_ERROR_CODES.HAS_SUBMISSIONS,
	DUE_BEFORE_RELEASE: CLASS_ASSIGNMENT_ERROR_CODES.DUE_BEFORE_RELEASE,
	TEST_NOT_FOUND: CLASS_ASSIGNMENT_ERROR_CODES.TEST_NOT_FOUND,
	TEST_EMPTY: CLASS_ASSIGNMENT_ERROR_CODES.TEST_EMPTY,
	TEST_DELIVERY_CONFLICT: CLASS_ASSIGNMENT_ERROR_CODES.TEST_DELIVERY_CONFLICT,
	ASSIGNMENT_IN_TEST: CLASS_ASSIGNMENT_ERROR_CODES.ASSIGNMENT_IN_TEST,
} as const;

export type ClassAssignmentAssignabilityStatus =
	| "ok"
	| "class_paused"
	| "legacy_undated_class"
	| "no_persisted_sessions"
	| "no_active_students"
	| "roster_limit_exceeded";

export interface OrgClassSummary {
	id: string;
	name: string;
	level: string;
	type: string;
	status: string;
	mode: string;
	schedule: string;
	schedulingMode: string;
	startDate: string;
	sessionsTotal: number;
	activeStudentCount: number;
	hasAssignableSessions: boolean;
}

export interface ListOrgClassesResult {
	todayVN: string;
	classes: OrgClassSummary[];
	total: number;
	hasMore: boolean;
	nextOffset?: number;
}

export interface ClassSessionAssignmentView {
	date: string;
	sessionIndex: number | null;
	weekday: number;
	time: string;
	durationMinutes: number;
	status: "completed" | "cancelled" | "holiday" | "upcoming";
	assignable: boolean;
	topic: string;
	curriculumTitle: string | null;
	moduleTitle: string | null;
	/** Buổi thi giữa kỳ hoặc cuối kỳ: bài giao trước giờ thi sẽ bị khóa tới lúc đó. */
	isExam: boolean;
	assignedCount: number;
}

export interface ListClassSessionsResult {
	todayVN: string;
	classId: string;
	className: string;
	classStatus: string;
	activeStudentCount: number;
	assignabilityStatus: ClassAssignmentAssignabilityStatus;
	sessions: ClassSessionAssignmentView[];
	total: number;
	hasMore: boolean;
	nextOffset?: number;
}

export interface ClassAssignmentSummaryView {
	id: string;
	promptId: string;
	title: string;
	skill: string | null;
	part: string | null;
	sessionDate: string | null;
	due: string;
	dueAt: string | null;
	note: string;
	targetScope: string;
	assignedStudentCount: number;
	submittedCount: number;
	/** Khác null khi bài của buổi thi chưa mở cho học viên. */
	examLock: ExamLock | null;
	createdAt: string;
}

export interface ListClassAssignmentsResult {
	classId: string;
	className: string;
	assignments: ClassAssignmentSummaryView[];
	total: number;
	hasMore: boolean;
	nextOffset?: number;
}

export type ClassAssignmentServiceFailure = {
	ok: false;
	status: 400 | 404 | 409;
	error: string;
	code: string;
	reason?: string;
};

export type ClassAssignmentServiceSuccess<T> = { ok: true; data: T };

export type ClassAssignmentServiceResult<T> =
	| ClassAssignmentServiceSuccess<T>
	| ClassAssignmentServiceFailure;

export type CreateClassAssignmentInput =
	| {
			mode: "explicit_students";
			promptId: string;
			due: string;
			dueTime?: string;
			note: string;
			sessionDate: string | null;
			studentIds: string[];
			targetScope?: ClassAssignmentTargetScope;
			requireActiveClass: false;
			rejectDuplicateOnSession: false;
	  }
	| {
			mode: "whole_class";
			promptId: string;
			due: string;
			dueTime?: string;
			note: string;
			sessionDate: string;
			requireActiveClass: true;
			rejectDuplicateOnSession: boolean;
	  };

export interface CreateClassAssignmentResult {
	id: string;
	classId: string;
	className: string;
	promptId: string;
	title: string;
	sessionDate: string | null;
	due: string;
	dueAt: string;
	targetScope: ClassAssignmentTargetScope;
	assignedStudentCount: number;
	notifiedStudentCount: number;
	/** Khác null khi bài chưa mở cho học viên và chưa gửi thông báo. */
	examLock: ExamLock | null;
	warnings: string[];
}

export interface CreateClassAssignmentsBulkInput {
	promptIds: string[];
	due: string;
	dueTime?: string;
	note: string;
	sessionDate: string | null;
	studentIds: string[];
	targetScope?: ClassAssignmentTargetScope;
	/** Các đề là các phần, đúng thứ tự, của một bộ đề. */
	delivery?: { key: string; title: string };
}

export interface CreateClassAssignmentsBulkResult {
	ids: string[];
	count: number;
	examLock: ExamLock | null;
	classId: string;
	className: string;
	sessionDate: string | null;
	due: string;
	dueAt: string;
	targetScope: ClassAssignmentTargetScope;
	assignedStudentCount: number;
	notifiedStudentCount: number;
}

export function isConstraintError(err: unknown): boolean {
	let current: unknown = err;
	for (let depth = 0; depth < 4 && current != null; depth += 1) {
		const message =
			current instanceof Error ? current.message : String(current);
		if (/UNIQUE|NOT NULL|FOREIGN KEY/i.test(message)) {
			return true;
		}
		current = current instanceof Error ? current.cause : null;
	}
	return false;
}

export function chunkItems<T>(items: readonly T[], size: number): T[][] {
	const chunks: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		chunks.push(items.slice(i, i + size));
	}
	return chunks;
}

function normalizeSearchText(raw: string): string {
	return raw
		.trim()
		.replace(/\s+/g, " ")
		.normalize("NFC")
		.toLocaleLowerCase("vi");
}

function clampPagination(
	limit: number | undefined,
	defaultLimit: number,
	maxLimit: number,
	offset: number | undefined,
): { limit: number; offset: number } {
	const resolvedLimit =
		typeof limit === "number" && Number.isFinite(limit)
			? Math.min(maxLimit, Math.max(1, Math.trunc(limit)))
			: defaultLimit;
	const resolvedOffset =
		typeof offset === "number" && Number.isFinite(offset)
			? Math.max(0, Math.trunc(offset))
			: 0;
	return { limit: resolvedLimit, offset: resolvedOffset };
}

function lessonWeekdayUTC(dateISO: string): number {
	const day = new Date(`${dateISO}T00:00:00Z`).getUTCDay();
	return day === 0 ? 7 : day;
}

async function isSessionDateAssignable(
	db: Db,
	orgId: string,
	classId: string,
	sessionDate: string,
): Promise<boolean> {
	const sessionLessons = await db
		.select({ status: lesson.status })
		.from(lesson)
		.where(
			and(
				eq(lesson.orgId, orgId),
				eq(lesson.classId, classId),
				eq(lesson.date, sessionDate),
			),
		);
	if (
		sessionLessons.some(
			(row) => row.status !== "holiday" && row.status !== "cancelled",
		)
	) {
		return true;
	}

	const [csRow] = await db
		.select({ id: classSession.id })
		.from(classSession)
		.where(
			and(
				eq(classSession.orgId, orgId),
				eq(classSession.classId, classId),
				eq(classSession.date, sessionDate),
			),
		)
		.limit(1);
	if (!csRow || sessionLessons.some((row) => row.status === "cancelled")) {
		return false;
	}

	const [shiftRow] = await db
		.select({ id: holidaySessionShift.id })
		.from(holidaySessionShift)
		.where(
			and(
				eq(holidaySessionShift.orgId, orgId),
				eq(holidaySessionShift.classId, classId),
				eq(holidaySessionShift.originalDate, sessionDate),
			),
		)
		.limit(1);
	return !shiftRow;
}

export async function listOrgClasses(
	db: Db,
	orgId: string,
	opts: {
		query?: string;
		status?: "active" | "paused" | "all";
		limit?: number;
		offset?: number;
		now?: Date;
	} = {},
): Promise<ListOrgClassesResult> {
	const todayVN = vietnamTodayISO(opts.now ?? new Date());
	const statusFilter = opts.status ?? "active";
	const { limit, offset } = clampPagination(opts.limit, 20, 50, opts.offset);

	const conditions: SQL[] = [eq(classTable.orgId, orgId)];
	if (statusFilter !== "all") {
		conditions.push(eq(classTable.status, statusFilter));
	}

	const rows = await db
		.select({
			id: classTable.id,
			name: classTable.name,
			level: classTable.level,
			type: classTable.type,
			status: classTable.status,
			mode: classTable.mode,
			schedule: classTable.schedule,
			schedulingMode: classTable.schedulingMode,
			startDate: classTable.startDate,
			sessionsTotal: classTable.sessionsTotal,
		})
		.from(classTable)
		.where(and(...conditions))
		.orderBy(desc(classTable.createdAt), desc(classTable.id));

	const normalizedQuery = opts.query ? normalizeSearchText(opts.query) : "";
	const filtered = normalizedQuery
		? rows.filter((row) => {
				const haystackName = normalizeSearchText(row.name);
				const haystackLevel = normalizeSearchText(row.level);
				return (
					haystackName.includes(normalizedQuery) ||
					haystackLevel.includes(normalizedQuery)
				);
			})
		: rows;

	const total = filtered.length;
	const page = filtered.slice(offset, offset + limit);
	const pageClassIds = page.map((c) => c.id);

	const activeCountByClass = new Map<string, number>();
	const hasNullLessonByClass = new Set<string>();
	const hasActiveLessonByClass = new Set<string>();
	const cancelledDatesByClass = new Map<string, Set<string>>();
	const manualDatesByClass = new Map<string, Set<string>>();
	const shiftedDatesByClass = new Map<string, Set<string>>();

	for (const chunk of chunkItems(pageClassIds, MAX_QUERY_CHUNK)) {
		const [enrollRows, lessonRows, csRows, shiftRows] = await Promise.all([
			db
				.select({
					classId: enrollment.classId,
					studentId: enrollment.studentId,
				})
				.from(enrollment)
				.where(
					and(
						eq(enrollment.orgId, orgId),
						inArray(enrollment.classId, chunk),
						eq(enrollment.status, "active"),
						notLike(enrollment.studentId, "demo-student:%"),
					),
				),
			db
				.select({
					classId: lesson.classId,
					date: lesson.date,
					status: lesson.status,
				})
				.from(lesson)
				.where(and(eq(lesson.orgId, orgId), inArray(lesson.classId, chunk))),
			db
				.select({
					classId: classSession.classId,
					date: classSession.date,
				})
				.from(classSession)
				.where(
					and(
						eq(classSession.orgId, orgId),
						inArray(classSession.classId, chunk),
					),
				),
			db
				.select({
					classId: holidaySessionShift.classId,
					originalDate: holidaySessionShift.originalDate,
				})
				.from(holidaySessionShift)
				.where(
					and(
						eq(holidaySessionShift.orgId, orgId),
						inArray(holidaySessionShift.classId, chunk),
					),
				),
		]);

		for (const row of enrollRows) {
			activeCountByClass.set(
				row.classId,
				(activeCountByClass.get(row.classId) ?? 0) + 1,
			);
		}
		for (const row of lessonRows) {
			if (row.date === null) {
				hasNullLessonByClass.add(row.classId);
				continue;
			}
			if (row.status !== "holiday" && row.status !== "cancelled") {
				hasActiveLessonByClass.add(row.classId);
			} else if (row.status === "cancelled") {
				const set = cancelledDatesByClass.get(row.classId) ?? new Set<string>();
				set.add(row.date);
				cancelledDatesByClass.set(row.classId, set);
			}
		}
		for (const row of csRows) {
			const set = manualDatesByClass.get(row.classId) ?? new Set<string>();
			set.add(row.date);
			manualDatesByClass.set(row.classId, set);
		}
		for (const row of shiftRows) {
			const set = shiftedDatesByClass.get(row.classId) ?? new Set<string>();
			set.add(row.originalDate);
			shiftedDatesByClass.set(row.classId, set);
		}
	}

	const classes: OrgClassSummary[] = page.map((row) => {
		const activeStudentCount = activeCountByClass.get(row.id) ?? 0;
		const manualDates = manualDatesByClass.get(row.id);
		const cancelledDates = cancelledDatesByClass.get(row.id);
		const shiftedDates = shiftedDatesByClass.get(row.id);
		const isLegacyUndated =
			hasNullLessonByClass.has(row.id) &&
			(manualDates === undefined || manualDates.size === 0);

		let hasAssignableDate = hasActiveLessonByClass.has(row.id);
		if (!hasAssignableDate && manualDates) {
			for (const date of manualDates) {
				if (!cancelledDates?.has(date) && !shiftedDates?.has(date)) {
					hasAssignableDate = true;
					break;
				}
			}
		}

		const hasAssignableSessions =
			row.status === "active" &&
			activeStudentCount >= 1 &&
			activeStudentCount <= CLASS_ASSIGNMENT_MAX_STUDENTS &&
			!isLegacyUndated &&
			hasAssignableDate;

		return {
			...row,
			activeStudentCount,
			hasAssignableSessions,
		};
	});

	const hasMore = offset + classes.length < total;
	return {
		todayVN,
		classes,
		total,
		hasMore,
		...(hasMore ? { nextOffset: offset + classes.length } : {}),
	};
}

async function loadCurriculumLessonEntries(
	db: Db,
	orgId: string,
	classId: string,
): Promise<Array<{ title: string; moduleTitle: string; isExam: boolean }>> {
	const copy = await findClassCurriculum(db, classId, orgId);
	if (!copy) return [];

	const modules = await db
		.select({
			id: syllabusModule.id,
			title: syllabusModule.title,
		})
		.from(syllabusModule)
		.where(
			and(
				eq(syllabusModule.syllabusId, copy.id),
				eq(syllabusModule.orgId, orgId),
			),
		)
		.orderBy(asc(syllabusModule.position), asc(syllabusModule.createdAt));

	if (modules.length === 0) return [];

	const lessonRows: Array<{
		id: string;
		moduleId: string;
		title: string;
		kind: string;
		position: number;
		createdAt: Date;
	}> = [];
	for (const modChunk of chunkItems(
		modules.map((m) => m.id),
		MAX_QUERY_CHUNK,
	)) {
		const chunkRows = await db
			.select({
				id: syllabusLesson.id,
				moduleId: syllabusLesson.moduleId,
				title: syllabusLesson.title,
				kind: syllabusLesson.kind,
				position: syllabusLesson.position,
				createdAt: syllabusLesson.createdAt,
			})
			.from(syllabusLesson)
			.where(
				and(
					eq(syllabusLesson.orgId, orgId),
					inArray(syllabusLesson.moduleId, modChunk),
				),
			);
		lessonRows.push(...chunkRows);
	}

	const byModule = new Map<string, typeof lessonRows>();
	for (const row of lessonRows) {
		const list = byModule.get(row.moduleId) ?? [];
		list.push(row);
		byModule.set(row.moduleId, list);
	}

	const flat: Array<{ title: string; moduleTitle: string; isExam: boolean }> =
		[];
	for (const mod of modules) {
		const modLessons = (byModule.get(mod.id) ?? []).sort((a, b) => {
			if (a.position !== b.position) return a.position - b.position;
			const createdDiff = a.createdAt.getTime() - b.createdAt.getTime();
			if (createdDiff !== 0) return createdDiff;
			return a.id.localeCompare(b.id);
		});
		for (const row of modLessons) {
			flat.push({
				title: row.title,
				moduleTitle: mod.title,
				isExam: isExamKind(row.kind),
			});
		}
	}
	return flat;
}

export async function listClassSessionsForAssignment(
	db: Db,
	orgId: string,
	classId: string,
	opts: {
		fromDate?: string;
		toDate?: string;
		onlyAssignable?: boolean;
		limit?: number;
		offset?: number;
		now?: Date;
	} = {},
): Promise<ClassAssignmentServiceResult<ListClassSessionsResult>> {
	const [cls] = await db
		.select({
			id: classTable.id,
			name: classTable.name,
			status: classTable.status,
		})
		.from(classTable)
		.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId)))
		.limit(1);
	if (!cls) {
		return {
			ok: false,
			status: 404,
			error: "class not found",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.CLASS_NOT_FOUND,
		};
	}

	let fromDateParsed: string | undefined;
	if (opts.fromDate !== undefined) {
		const parsed = parseStartDateStrict(opts.fromDate);
		if (!parsed) {
			return {
				ok: false,
				status: 400,
				error: "invalid from_date",
				code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_DATE,
			};
		}
		fromDateParsed = parsed;
	}
	let toDateParsed: string | undefined;
	if (opts.toDate !== undefined) {
		const parsed = parseStartDateStrict(opts.toDate);
		if (!parsed) {
			return {
				ok: false,
				status: 400,
				error: "invalid to_date",
				code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_DATE,
			};
		}
		toDateParsed = parsed;
	}
	if (fromDateParsed && toDateParsed && fromDateParsed > toDateParsed) {
		return {
			ok: false,
			status: 400,
			error: "from_date must be on or before to_date",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_DATE,
		};
	}

	const todayVN = vietnamTodayISO(opts.now ?? new Date());
	const [
		lessonRows,
		classSessionRows,
		shiftRows,
		activeEnrollRows,
		assignmentRows,
		curriculumFlat,
	] = await Promise.all([
		db
			.select({
				id: lesson.id,
				date: lesson.date,
				time: lesson.time,
				dur: lesson.dur,
				status: lesson.status,
				attendance: lesson.attendance,
				topic: lesson.topic,
			})
			.from(lesson)
			.where(and(eq(lesson.orgId, orgId), eq(lesson.classId, classId))),
		db
			.select({
				date: classSession.date,
				time: classSession.time,
				dur: classSession.dur,
				topic: classSession.topic,
			})
			.from(classSession)
			.where(
				and(eq(classSession.orgId, orgId), eq(classSession.classId, classId)),
			),
		db
			.select({ originalDate: holidaySessionShift.originalDate })
			.from(holidaySessionShift)
			.where(
				and(
					eq(holidaySessionShift.orgId, orgId),
					eq(holidaySessionShift.classId, classId),
				),
			),
		db
			.select({ studentId: enrollment.studentId })
			.from(enrollment)
			.where(
				and(
					eq(enrollment.orgId, orgId),
					eq(enrollment.classId, classId),
					eq(enrollment.status, "active"),
					notLike(enrollment.studentId, "demo-student:%"),
				),
			),
		db
			.select({ sessionDate: classAssignment.sessionDate })
			.from(classAssignment)
			.where(
				and(
					eq(classAssignment.orgId, orgId),
					eq(classAssignment.classId, classId),
					isNull(classAssignment.classStudyPackId),
					isNotNull(classAssignment.sessionDate),
				),
			),
		loadCurriculumLessonEntries(db, orgId, classId),
	]);

	const activeStudentCount = activeEnrollRows.length;
	const isLegacyUndated =
		lessonRows.length > 0 &&
		lessonRows.some((row) => row.date === null) &&
		classSessionRows.length === 0;

	const lessonsByDate = new Map<string, typeof lessonRows>();
	for (const row of lessonRows) {
		if (!row.date) continue;
		const list = lessonsByDate.get(row.date) ?? [];
		list.push(row);
		lessonsByDate.set(row.date, list);
	}
	const csByDate = new Map(classSessionRows.map((row) => [row.date, row]));
	const shiftedOriginalDates = new Set(
		shiftRows.map((row) => row.originalDate),
	);
	const assignedCountByDate = new Map<string, number>();
	for (const row of assignmentRows) {
		if (!row.sessionDate) continue;
		assignedCountByDate.set(
			row.sessionDate,
			(assignedCountByDate.get(row.sessionDate) ?? 0) + 1,
		);
	}

	const allDates = isLegacyUndated
		? []
		: [...new Set([...lessonsByDate.keys(), ...csByDate.keys()])].sort();

	let assignabilityStatus: ClassAssignmentAssignabilityStatus;
	if (cls.status !== "active") {
		assignabilityStatus = "class_paused";
	} else if (isLegacyUndated) {
		assignabilityStatus = "legacy_undated_class";
	} else if (allDates.length === 0) {
		assignabilityStatus = "no_persisted_sessions";
	} else if (activeStudentCount === 0) {
		assignabilityStatus = "no_active_students";
	} else if (activeStudentCount > CLASS_ASSIGNMENT_MAX_STUDENTS) {
		assignabilityStatus = "roster_limit_exceeded";
	} else {
		assignabilityStatus = "ok";
	}

	let teachingIndex = 0;
	const sessionsAll: ClassSessionAssignmentView[] = allDates.map((date) => {
		const rows = lessonsByDate.get(date) ?? [];
		const csRow = csByDate.get(date);
		const isShiftedOriginal = shiftedOriginalDates.has(date);

		const isNonTeaching =
			(rows.length > 0 &&
				rows.every(
					(r) =>
						r.status === "holiday" ||
						(r.status === "absent" && r.attendance === "excused_shift"),
				)) ||
			(rows.length === 0 && isShiftedOriginal);

		let sessionIndex: number | null = null;
		if (!isNonTeaching) {
			teachingIndex += 1;
			sessionIndex = teachingIndex;
		}

		let status: ClassSessionAssignmentView["status"];
		if (rows.length > 0) {
			if (rows.every((r) => r.status === "completed")) {
				status = "completed";
			} else if (rows.every((r) => r.status === "cancelled")) {
				status = "cancelled";
			} else if (rows.every((r) => r.status === "holiday")) {
				status = "holiday";
			} else {
				status = "upcoming";
			}
		} else {
			status = isShiftedOriginal ? "holiday" : "upcoming";
		}

		const hasActiveLesson = rows.some(
			(r) => r.status !== "holiday" && r.status !== "cancelled",
		);
		const hasActiveManualSession =
			!hasActiveLesson &&
			Boolean(csRow) &&
			!rows.some((r) => r.status === "cancelled") &&
			!isShiftedOriginal;
		const sessionAssignable = hasActiveLesson || hasActiveManualSession;

		const curr =
			sessionIndex !== null ? curriculumFlat[sessionIndex - 1] : undefined;
		const topic =
			rows.find((r) => r.topic.trim() !== "")?.topic.trim() ??
			csRow?.topic.trim() ??
			"";

		return {
			date,
			sessionIndex,
			weekday: lessonWeekdayUTC(date),
			time: rows[0]?.time ?? csRow?.time ?? "",
			durationMinutes: rows[0]?.dur ?? csRow?.dur ?? 0,
			status,
			assignable: sessionAssignable,
			topic,
			curriculumTitle: curr?.title ?? null,
			moduleTitle: curr?.moduleTitle ?? null,
			isExam: curr?.isExam ?? false,
			assignedCount: assignedCountByDate.get(date) ?? 0,
		};
	});

	const onlyAssignable = opts.onlyAssignable ?? true;
	const filtered = sessionsAll.filter((s) => {
		if (onlyAssignable && !s.assignable) return false;
		if (fromDateParsed && s.date < fromDateParsed) return false;
		if (toDateParsed && s.date > toDateParsed) return false;
		return true;
	});

	const { limit, offset } = clampPagination(opts.limit, 50, 100, opts.offset);
	const page = filtered.slice(offset, offset + limit);
	const hasMore = offset + page.length < filtered.length;

	return {
		ok: true,
		data: {
			todayVN,
			classId: cls.id,
			className: cls.name,
			classStatus: cls.status,
			activeStudentCount,
			assignabilityStatus,
			sessions: page,
			total: filtered.length,
			hasMore,
			...(hasMore ? { nextOffset: offset + page.length } : {}),
		},
	};
}

export async function listClassAssignments(
	db: Db,
	orgId: string,
	classId: string,
	opts: {
		sessionDate?: string;
		limit?: number;
		offset?: number;
		now?: Date;
	} = {},
): Promise<ClassAssignmentServiceResult<ListClassAssignmentsResult>> {
	const [cls] = await db
		.select({ id: classTable.id, name: classTable.name })
		.from(classTable)
		.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId)))
		.limit(1);
	if (!cls) {
		return {
			ok: false,
			status: 404,
			error: "class not found",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.CLASS_NOT_FOUND,
		};
	}

	let parsedSessionDate: string | undefined;
	if (opts.sessionDate !== undefined) {
		const valid = parseStartDateStrict(opts.sessionDate);
		if (!valid) {
			return {
				ok: false,
				status: 400,
				error: "invalid session_date filter",
				code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_DATE,
				reason: "invalid-date",
			};
		}
		parsedSessionDate = valid;
	}

	const conditions: SQL[] = [
		eq(classAssignment.orgId, orgId),
		eq(classAssignment.classId, classId),
		isNull(classAssignment.classStudyPackId),
	];
	if (parsedSessionDate) {
		conditions.push(eq(classAssignment.sessionDate, parsedSessionDate));
	}

	const rows = await db
		.select({
			id: classAssignment.id,
			promptId: classAssignment.promptId,
			title: classAssignment.title,
			skill: assignmentPrompt.skill,
			part: assignmentPrompt.part,
			sessionDate: classAssignment.sessionDate,
			due: classAssignment.due,
			dueAt: classAssignment.dueAt,
			note: classAssignment.note,
			targetScope: classAssignment.targetScope,
			classId: classAssignment.classId,
			availableAt: classAssignment.availableAt,
			createdAt: classAssignment.createdAt,
		})
		.from(classAssignment)
		.leftJoin(
			assignmentPrompt,
			and(
				eq(assignmentPrompt.id, classAssignment.promptId),
				eq(assignmentPrompt.orgId, orgId),
			),
		)
		.where(and(...conditions))
		.orderBy(desc(classAssignment.createdAt), desc(classAssignment.id));

	const { limit, offset } = clampPagination(opts.limit, 20, 50, opts.offset);
	const page = rows.slice(offset, offset + limit);
	const pageIds = page.map((r) => r.id);

	const assignedCountById = new Map<string, number>();
	const submittedCountById = new Map<string, number>();

	for (const chunk of chunkItems(pageIds, MAX_QUERY_CHUNK)) {
		const [targetRows, attemptRows] = await Promise.all([
			db
				.select({
					assignmentId: classAssignmentTarget.assignmentId,
					studentId: classAssignmentTarget.studentId,
					submittedAt: classAssignmentTarget.submittedAt,
				})
				.from(classAssignmentTarget)
				.where(
					and(
						eq(classAssignmentTarget.orgId, orgId),
						inArray(classAssignmentTarget.assignmentId, chunk),
						notLike(classAssignmentTarget.studentId, "demo-student:%"),
					),
				),
			db
				.select({
					assignmentId: quizAttempt.assignmentId,
					studentId: quizAttempt.studentId,
				})
				.from(quizAttempt)
				.where(
					and(
						eq(quizAttempt.orgId, orgId),
						inArray(quizAttempt.assignmentId, chunk),
						eq(quizAttempt.mode, "assignment"),
						eq(quizAttempt.status, "submitted"),
						notLike(quizAttempt.studentId, "demo-student:%"),
					),
				),
		]);

		const submittedAttemptKeys = new Set(
			attemptRows
				.filter((a): a is { assignmentId: string; studentId: string } =>
					Boolean(a.assignmentId && a.studentId),
				)
				.map((a) => `${a.assignmentId}:${a.studentId}`),
		);

		const seenStudentsByAssignment = new Map<string, Set<string>>();
		for (const target of targetRows) {
			const seen =
				seenStudentsByAssignment.get(target.assignmentId) ?? new Set<string>();
			if (seen.has(target.studentId)) continue;
			seen.add(target.studentId);
			seenStudentsByAssignment.set(target.assignmentId, seen);

			assignedCountById.set(
				target.assignmentId,
				(assignedCountById.get(target.assignmentId) ?? 0) + 1,
			);
			const isSubmitted =
				target.submittedAt !== null ||
				submittedAttemptKeys.has(`${target.assignmentId}:${target.studentId}`);
			if (isSubmitted) {
				submittedCountById.set(
					target.assignmentId,
					(submittedCountById.get(target.assignmentId) ?? 0) + 1,
				);
			}
		}
	}

	const examLocks = await describeExamLocks(
		db,
		orgId,
		page,
		opts.now ?? new Date(),
	);
	const assignments: ClassAssignmentSummaryView[] = page.map((row) => ({
		id: row.id,
		promptId: row.promptId,
		title: row.title,
		skill: row.skill ?? null,
		part: row.part ?? null,
		sessionDate: row.sessionDate ?? null,
		due: row.due,
		dueAt: row.dueAt ? row.dueAt.toISOString() : null,
		note: row.note,
		targetScope: row.targetScope,
		assignedStudentCount: assignedCountById.get(row.id) ?? 0,
		submittedCount: submittedCountById.get(row.id) ?? 0,
		examLock: examLocks.get(row.id) ?? null,
		createdAt: row.createdAt.toISOString(),
	}));

	const hasMore = offset + assignments.length < rows.length;
	return {
		ok: true,
		data: {
			classId: cls.id,
			className: cls.name,
			assignments,
			total: rows.length,
			hasMore,
			...(hasMore ? { nextOffset: offset + assignments.length } : {}),
		},
	};
}

interface ValidatedAssignmentTargetContext {
	cls: { id: string; name: string; status: string };
	validSessionDate: string | null;
	now: Date;
	dueAtDate: Date;
	normalizedNote: string;
	resolvedTargetScope: ClassAssignmentTargetScope;
	effectiveStudentIds: string[];
}

function buildSessionAssignableSqlGuard(
	orgId: string,
	classId: string,
	validSessionDate: string,
): SQL {
	return sql`(
			EXISTS (
				SELECT 1 FROM ${lesson}
				WHERE ${lesson.orgId} = ${orgId}
					AND ${lesson.classId} = ${classId}
					AND ${lesson.date} = ${validSessionDate}
					AND ${lesson.status} NOT IN ('holiday', 'cancelled')
			)
			OR (
				EXISTS (
					SELECT 1 FROM ${classSession}
					WHERE ${classSession.orgId} = ${orgId}
						AND ${classSession.classId} = ${classId}
						AND ${classSession.date} = ${validSessionDate}
				)
				AND NOT EXISTS (
					SELECT 1 FROM ${holidaySessionShift}
					WHERE ${holidaySessionShift.orgId} = ${orgId}
						AND ${holidaySessionShift.classId} = ${classId}
						AND ${holidaySessionShift.originalDate} = ${validSessionDate}
				)
				AND NOT EXISTS (
					SELECT 1 FROM ${lesson}
					WHERE ${lesson.orgId} = ${orgId}
						AND ${lesson.classId} = ${classId}
						AND ${lesson.date} = ${validSessionDate}
						AND ${lesson.status} = 'cancelled'
				)
			)
		)`;
}

/** Hạn phải còn sau lúc bài mở, nếu không học viên vừa thấy bài đã bị tính trễ. */
function dueBeforeRelease(): ClassAssignmentServiceFailure {
	return {
		ok: false,
		status: 400,
		error: "due must be after the test session starts",
		code: CLASS_ASSIGNMENT_SERVICE_CODES.DUE_BEFORE_RELEASE,
		reason: "due-before-release",
	};
}

/** Bài giao cho buổi thi chưa bắt đầu hoặc không rõ giờ thì khóa; đã bắt đầu thì mở ngay. */
async function resolveExamLockForNewAssignment(
	db: Db,
	orgId: string,
	classId: string,
	sessionDate: string | null,
	dueAt: Date,
	now: Date,
): Promise<ClassAssignmentServiceResult<{ lock: ExamLock | null }>> {
	const exam = await findUpcomingExam(db, orgId, classId, sessionDate, now);
	if (exam === null) return { ok: true, data: { lock: null } };
	const { startMs } = exam;
	if (startMs === null) return { ok: true, data: { lock: { opensAt: null } } };
	if (dueAt.getTime() <= startMs) return dueBeforeRelease();
	return {
		ok: true,
		data: { lock: { opensAt: new Date(startMs).toISOString() } },
	};
}

function buildTargetInsertStatements(
	db: Db,
	orgId: string,
	pairs: ReadonlyArray<{ assignmentId: string; studentId: string }>,
): BatchItem<"sqlite">[] {
	const statements: BatchItem<"sqlite">[] = [];
	for (const chunk of chunkItems(pairs, TARGET_INSERT_CHUNK_SIZE)) {
		statements.push(
			db
				.insert(classAssignmentTarget)
				.values(
					chunk.map((pair) => ({
						id: `cat_ca_${pair.assignmentId}_${pair.studentId}`,
						orgId,
						assignmentId: pair.assignmentId,
						studentId: pair.studentId,
						submittedAt: null,
					})),
				)
				.onConflictDoNothing(),
		);
	}
	return statements;
}

/**
 * Giao mọi bài trong `assignmentIds` cho các học viên đã cho, bằng một câu lệnh.
 * Học viên đang học đã có một phần của bộ đề cũng nhận nốt phần còn thiếu, nên các
 * phần không lệch người nhận. Trả về học viên của các dòng vừa thêm.
 */
export function addWholeDeliveryTargets(
	db: Db,
	orgId: string,
	assignmentIds: SQL,
	studentIds: readonly string[],
) {
	return db
		.insert(classAssignmentTarget)
		.select(
			sql`SELECT 'cat_ca_' || ca_n.id || '_' || people.student_id, ${orgId}, ca_n.id, people.student_id, NULL
				FROM ${classAssignment} ca_n
				JOIN (
					SELECT value AS student_id FROM json_each(${JSON.stringify(studentIds)})
					UNION
					SELECT cat_n.student_id FROM ${classAssignmentTarget} cat_n
					JOIN ${classAssignment} ca_h ON ca_h.id = cat_n.assignment_id
					JOIN ${enrollment} e_n ON e_n.org_id = ca_h.org_id
						AND e_n.class_id = ca_h.class_id
						AND e_n.student_id = cat_n.student_id
						AND e_n.status = 'active'
					WHERE cat_n.assignment_id IN ${assignmentIds}
				) people
				WHERE ca_n.id IN ${assignmentIds}`,
		)
		.onConflictDoNothing()
		.returning({ studentId: classAssignmentTarget.studentId });
}

async function isDeliveryKeyUsed(
	db: Db,
	orgId: string,
	deliveryKey: string,
): Promise<boolean> {
	const [row] = await db
		.select({ id: classAssignment.id })
		.from(classAssignment)
		.where(
			and(
				eq(classAssignment.orgId, orgId),
				eq(classAssignment.testDeliveryKey, deliveryKey),
			),
		)
		.limit(1);
	return row !== undefined;
}

export interface ValidatedAssignmentDeadline {
	todayVN: string;
	effectiveDueTime: string;
	dueAtMs: number;
	dueAtDate: Date;
}

export function validateAssignmentDeadline(
	input: { due: string; dueTime?: string },
	now: Date = new Date(),
): ClassAssignmentServiceResult<ValidatedAssignmentDeadline> {
	const todayVN = vietnamTodayISO(now);
	if (!parseStartDateStrict(input.due) || input.due < todayVN) {
		return {
			ok: false,
			status: 400,
			error: "invalid due date",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_DATE,
			reason: "invalid-date",
		};
	}
	if (input.dueTime !== undefined && !TIME_REGEX.test(input.dueTime)) {
		return {
			ok: false,
			status: 400,
			error: "invalid due time",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_DATE,
			reason: "invalid-date",
		};
	}
	const effectiveDueTime = input.dueTime ?? "23:59";
	const dueAtMs = vietnamDateTimeMs(input.due, effectiveDueTime);
	if (Number.isNaN(dueAtMs)) {
		return {
			ok: false,
			status: 400,
			error: "invalid due date",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_DATE,
			reason: "invalid-date",
		};
	}
	if (
		!(input.due === todayVN && effectiveDueTime === "23:59") &&
		dueAtMs <= now.getTime()
	) {
		return {
			ok: false,
			status: 400,
			error: "invalid due time",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.PAST_TIME,
			reason: "past-time",
		};
	}
	return {
		ok: true,
		data: {
			todayVN,
			effectiveDueTime,
			dueAtMs,
			dueAtDate: new Date(dueAtMs),
		},
	};
}

async function validateAssignmentTargetContext(
	db: Db,
	orgId: string,
	classId: string,
	input: {
		due: string;
		dueTime?: string;
		note: string;
		sessionDate: string | null;
		requireActiveClass: boolean;
		studentMode: "explicit_students" | "whole_class";
		studentIds?: string[];
		targetScope?: ClassAssignmentTargetScope;
	},
	now: Date,
): Promise<ClassAssignmentServiceResult<ValidatedAssignmentTargetContext>> {
	const [cls] = await db
		.select({
			id: classTable.id,
			name: classTable.name,
			status: classTable.status,
		})
		.from(classTable)
		.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId)))
		.limit(1);
	if (!cls) {
		return {
			ok: false,
			status: 404,
			error: "class not found",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.CLASS_NOT_FOUND,
		};
	}
	if (input.requireActiveClass && cls.status !== "active") {
		return {
			ok: false,
			status: 409,
			error: "class is paused",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.CLASS_PAUSED,
			reason: CLASS_ERROR_CODES.CLASS_PAUSED,
		};
	}

	let validSessionDate: string | null = null;
	if (input.sessionDate != null) {
		const parsedSessionDate = parseStartDateStrict(input.sessionDate);
		if (!parsedSessionDate) {
			return {
				ok: false,
				status: 400,
				error: "invalid session date",
				code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_SESSION,
				reason: "invalid-session",
			};
		}
		const assignable = await isSessionDateAssignable(
			db,
			orgId,
			classId,
			parsedSessionDate,
		);
		if (!assignable) {
			return {
				ok: false,
				status: 400,
				error: "invalid session date",
				code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_SESSION,
				reason: "invalid-session",
			};
		}
		validSessionDate = parsedSessionDate;
	} else if (input.studentMode === "whole_class") {
		return {
			ok: false,
			status: 400,
			error: "invalid session date",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_SESSION,
			reason: "invalid-session",
		};
	}

	const deadlineResult = validateAssignmentDeadline(
		{ due: input.due, dueTime: input.dueTime },
		now,
	);
	if (!deadlineResult.ok) return deadlineResult;
	const { dueAtDate } = deadlineResult.data;
	const normalizedNote = input.note.trim().slice(0, 2000);

	const explicitIds = input.studentIds ?? [];
	if (
		input.studentMode === "explicit_students" &&
		new Set(explicitIds).size !== explicitIds.length
	) {
		return {
			ok: false,
			status: 400,
			error: "duplicate student ids",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.DUPLICATE_STUDENTS,
		};
	}

	const rosterRows = await db
		.select({ studentId: enrollment.studentId })
		.from(enrollment)
		.where(
			and(
				eq(enrollment.classId, classId),
				eq(enrollment.orgId, orgId),
				eq(enrollment.status, "active"),
				notLike(enrollment.studentId, "demo-student:%"),
			),
		);
	const roster = new Set(rosterRows.map((row) => row.studentId));

	let resolvedTargetScope: ClassAssignmentTargetScope;
	let effectiveStudentIds: string[];

	if (input.studentMode === "explicit_students") {
		if (explicitIds.some((sid) => !roster.has(sid))) {
			return {
				ok: false,
				status: 400,
				error: "student not enrolled",
				code: CLASS_ASSIGNMENT_SERVICE_CODES.STUDENT_NOT_ENROLLED,
			};
		}
		resolvedTargetScope =
			input.targetScope === "selected"
				? "selected"
				: input.targetScope === "class"
					? roster.size <= CLASS_ASSIGNMENT_MAX_STUDENTS
						? "class"
						: "selected"
					: explicitIds.length === roster.size
						? "class"
						: "selected";
		effectiveStudentIds =
			resolvedTargetScope === "class" && input.targetScope === "class"
				? [...roster]
				: explicitIds;
	} else {
		if (roster.size === 0) {
			return {
				ok: false,
				status: 400,
				error: "class has no active enrolled students",
				code: CLASS_ASSIGNMENT_SERVICE_CODES.NO_ACTIVE_STUDENTS,
			};
		}
		if (roster.size > CLASS_ASSIGNMENT_MAX_STUDENTS) {
			return {
				ok: false,
				status: 400,
				error: `class has ${roster.size} active students, exceeding the ${CLASS_ASSIGNMENT_MAX_STUDENTS}-student limit for MCP assignment`,
				code: CLASS_ASSIGNMENT_SERVICE_CODES.ROSTER_LIMIT_EXCEEDED,
			};
		}
		resolvedTargetScope = "class";
		effectiveStudentIds = [...roster];
	}

	return {
		ok: true,
		data: {
			cls,
			validSessionDate,
			now,
			dueAtDate,
			normalizedNote,
			resolvedTargetScope,
			effectiveStudentIds,
		},
	};
}

export function hasValidPromptOptionBank(prompt: {
	id: string;
	skill: string;
	type: string;
	questions: string;
	optionBank: string;
	libraryRef: string | null;
}): boolean {
	if ((prompt.libraryRef ?? "").trim().length > 0) return true;
	const questions = parseQuestions(prompt.questions, prompt.id);
	const bankKind = optionBankKindFor(
		prompt.skill,
		prompt.type,
		questions.map((question) => question.type),
	);
	if (!bankKind) return true;
	const optionBank = parseStrictOptionBank(prompt.optionBank);
	if (optionBank === null) return false;
	return isCompleteOptionBank({
		skill: prompt.skill,
		type: prompt.type,
		questions,
		optionBank,
	});
}

export async function createClassAssignment(
	db: Db,
	orgId: string,
	classId: string,
	input: CreateClassAssignmentInput,
	deps: {
		getNotificationDeps: () => NotificationDeps;
		now?: () => Date;
	},
): Promise<ClassAssignmentServiceResult<CreateClassAssignmentResult>> {
	const now = deps.now ? deps.now() : new Date();
	const contextResult = await validateAssignmentTargetContext(
		db,
		orgId,
		classId,
		{
			due: input.due,
			dueTime: input.dueTime,
			note: input.note,
			sessionDate: input.sessionDate,
			requireActiveClass: input.requireActiveClass,
			studentMode: input.mode,
			studentIds:
				input.mode === "explicit_students" ? input.studentIds : undefined,
			targetScope:
				input.mode === "explicit_students" ? input.targetScope : undefined,
		},
		now,
	);
	if (!contextResult.ok) return contextResult;

	const {
		cls,
		validSessionDate,
		dueAtDate,
		normalizedNote,
		resolvedTargetScope,
		effectiveStudentIds,
	} = contextResult.data;

	const examLock = await resolveExamLockForNewAssignment(
		db,
		orgId,
		classId,
		validSessionDate,
		dueAtDate,
		now,
	);
	if (!examLock.ok) return examLock;
	const { lock } = examLock.data;

	const [prompt] = await db
		.select({
			id: assignmentPrompt.id,
			title: assignmentPrompt.title,
			status: assignmentPrompt.status,
			skill: assignmentPrompt.skill,
			type: assignmentPrompt.type,
			questions: assignmentPrompt.questions,
			optionBank: assignmentPrompt.optionBank,
			libraryRef: assignmentPrompt.libraryRef,
		})
		.from(assignmentPrompt)
		.where(
			and(
				eq(assignmentPrompt.id, input.promptId),
				eq(assignmentPrompt.orgId, orgId),
			),
		)
		.limit(1);
	if (!prompt) {
		return {
			ok: false,
			status: 404,
			error: "prompt not found",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.PROMPT_NOT_FOUND,
		};
	}
	if (prompt.status !== "ready") {
		return {
			ok: false,
			status: 400,
			error: "prompt not ready",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.PROMPT_NOT_READY,
		};
	}
	if (!hasValidPromptOptionBank(prompt)) {
		return {
			ok: false,
			status: 400,
			error: "prompt option bank incomplete",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.PROMPT_OPTION_BANK_INVALID,
		};
	}

	const [existingCountRow] = await db
		.select({ count: sql<number>`count(*)` })
		.from(classAssignment)
		.where(
			and(
				eq(classAssignment.classId, classId),
				eq(classAssignment.orgId, orgId),
				isNull(classAssignment.classStudyPackId),
			),
		);
	if (
		Number(existingCountRow?.count ?? 0) >= CLASS_ASSIGNMENT_LIMIT_PER_CLASS
	) {
		return {
			ok: false,
			status: 400,
			error: "assignment limit reached",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.ASSIGNMENT_LIMIT_REACHED,
		};
	}

	const warnings: string[] = [];
	if (input.mode === "whole_class") {
		const samePromptRows = await db
			.select({ sessionDate: classAssignment.sessionDate })
			.from(classAssignment)
			.where(
				and(
					eq(classAssignment.orgId, orgId),
					eq(classAssignment.classId, classId),
					eq(classAssignment.promptId, prompt.id),
					isNull(classAssignment.classStudyPackId),
				),
			);
		const sameSessionExists = samePromptRows.some(
			(row) => row.sessionDate === validSessionDate,
		);
		if (input.rejectDuplicateOnSession && sameSessionExists) {
			return {
				ok: false,
				status: 409,
				error: "prompt is already assigned to this session",
				code: CLASS_ASSIGNMENT_SERVICE_CODES.DUPLICATE_SESSION_ASSIGNMENT,
			};
		}
		if (sameSessionExists) {
			warnings.push(
				`Đề "${prompt.title}" đã được giao trước đó cho buổi ${validSessionDate} và được giao lại theo yêu cầu (allow_duplicate=true).`,
			);
		}
		const otherDates = [
			...new Set(
				samePromptRows
					.map((row) => row.sessionDate)
					.filter((d): d is string => Boolean(d) && d !== validSessionDate),
			),
		].sort();
		if (otherDates.length > 0) {
			warnings.push(
				`Đề "${prompt.title}" cũng đã được giao ở buổi khác trong cùng lớp: ${otherDates.join(", ")}.`,
			);
		}
		if (samePromptRows.some((row) => row.sessionDate === null)) {
			warnings.push(
				`Đề "${prompt.title}" cũng từng được giao chung cấp lớp (không gắn buổi).`,
			);
		}
	}

	const assignmentId = crypto.randomUUID();
	const sqlGuards: SQL[] = [];
	if (validSessionDate) {
		sqlGuards.push(
			buildSessionAssignableSqlGuard(orgId, classId, validSessionDate),
		);
	}
	if (input.requireActiveClass) {
		sqlGuards.push(
			sql`EXISTS (SELECT 1 FROM ${classTable} WHERE ${classTable.id} = ${classId} AND ${classTable.orgId} = ${orgId} AND ${classTable.status} = 'active')`,
		);
	}
	if (input.rejectDuplicateOnSession && validSessionDate) {
		sqlGuards.push(
			sql`NOT EXISTS (SELECT 1 FROM ${classAssignment} ca_dup WHERE ca_dup.org_id = ${orgId} AND ca_dup.class_id = ${classId} AND ca_dup.prompt_id = ${prompt.id} AND ca_dup.session_date = ${validSessionDate} AND ca_dup.class_study_pack_id IS NULL)`,
		);
	}
	sqlGuards.push(
		sql`(SELECT count(*) FROM ${classAssignment} ca_cap WHERE ca_cap.org_id = ${orgId} AND ca_cap.class_id = ${classId} AND ca_cap.class_study_pack_id IS NULL) < ${CLASS_ASSIGNMENT_LIMIT_PER_CLASS}`,
	);
	sqlGuards.push(
		sql`EXISTS (SELECT 1 FROM ${assignmentPrompt} ap_ready WHERE ap_ready.id = ${prompt.id} AND ap_ready.org_id = ${orgId} AND ap_ready.status = 'ready')`,
	);

	const guardedTitle =
		sqlGuards.length > 0
			? sql<string>`CASE WHEN (${sql.join(sqlGuards, sql` AND `)}) THEN ${prompt.title} ELSE NULL END`
			: prompt.title;

	const targetInsertStatements = buildTargetInsertStatements(
		db,
		orgId,
		effectiveStudentIds.map((studentId) => ({ assignmentId, studentId })),
	);

	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		db.insert(classAssignment).values({
			id: assignmentId,
			orgId,
			classId,
			promptId: prompt.id,
			title: guardedTitle,
			due: input.due,
			dueAt: dueAtDate,
			note: normalizedNote,
			sessionDate: validSessionDate,
			targetScope: resolvedTargetScope,
			availableAt: lock ? EXAM_LOCKED_UNTIL : null,
		}),
		...targetInsertStatements,
	];

	try {
		await db.batch(statements);
	} catch (err) {
		if (sqlGuards.length > 0 && isConstraintError(err)) {
			const [capRowAfter] = await db
				.select({ count: sql<number>`count(*)` })
				.from(classAssignment)
				.where(
					and(
						eq(classAssignment.classId, classId),
						eq(classAssignment.orgId, orgId),
						isNull(classAssignment.classStudyPackId),
					),
				);
			if (Number(capRowAfter?.count ?? 0) >= CLASS_ASSIGNMENT_LIMIT_PER_CLASS) {
				return {
					ok: false,
					status: 400,
					error: "assignment limit reached",
					code: CLASS_ASSIGNMENT_SERVICE_CODES.ASSIGNMENT_LIMIT_REACHED,
				};
			}

			if (input.mode === "explicit_students") {
				return {
					ok: false,
					status: 409,
					error: "session no longer available",
					code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_SESSION,
					reason: "invalid-session",
				};
			}

			const [clsAfter] = await db
				.select({ id: classTable.id, status: classTable.status })
				.from(classTable)
				.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId)))
				.limit(1);
			if (!clsAfter) {
				return {
					ok: false,
					status: 404,
					error: "class not found",
					code: CLASS_ASSIGNMENT_SERVICE_CODES.CLASS_NOT_FOUND,
				};
			}
			if (input.requireActiveClass && clsAfter.status !== "active") {
				return {
					ok: false,
					status: 409,
					error: "class is paused",
					code: CLASS_ASSIGNMENT_SERVICE_CODES.CLASS_PAUSED,
					reason: CLASS_ERROR_CODES.CLASS_PAUSED,
				};
			}

			const [promptAfter] = await db
				.select({ id: assignmentPrompt.id, status: assignmentPrompt.status })
				.from(assignmentPrompt)
				.where(
					and(
						eq(assignmentPrompt.id, prompt.id),
						eq(assignmentPrompt.orgId, orgId),
					),
				)
				.limit(1);
			if (!promptAfter) {
				return {
					ok: false,
					status: 404,
					error: "prompt not found",
					code: CLASS_ASSIGNMENT_SERVICE_CODES.PROMPT_NOT_FOUND,
				};
			}
			if (promptAfter.status !== "ready") {
				return {
					ok: false,
					status: 400,
					error: "prompt not ready",
					code: CLASS_ASSIGNMENT_SERVICE_CODES.PROMPT_NOT_READY,
				};
			}

			if (input.rejectDuplicateOnSession && validSessionDate) {
				const [dupRow] = await db
					.select({ id: classAssignment.id })
					.from(classAssignment)
					.where(
						and(
							eq(classAssignment.orgId, orgId),
							eq(classAssignment.classId, classId),
							eq(classAssignment.promptId, prompt.id),
							eq(classAssignment.sessionDate, validSessionDate),
							isNull(classAssignment.classStudyPackId),
						),
					)
					.limit(1);
				if (dupRow) {
					return {
						ok: false,
						status: 409,
						error: "prompt is already assigned to this session",
						code: CLASS_ASSIGNMENT_SERVICE_CODES.DUPLICATE_SESSION_ASSIGNMENT,
					};
				}
			}

			return {
				ok: false,
				status: 409,
				error: "session no longer available",
				code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_SESSION,
				reason: "invalid-session",
			};
		}
		throw err;
	}

	// Standalone catch-up after db.batch (drizzle-orm/d1 cannot prepare SQLiteRaw
	// inside batch): closes the TOCTOU window if a student activated concurrently.
	let catchUpStudentIds: string[] = [];
	if (resolvedTargetScope === "class") {
		const catchUpRows = await db.all<{ student_id: string }>(
			sql`INSERT OR IGNORE INTO ${classAssignmentTarget} (id, org_id, assignment_id, student_id, submitted_at) SELECT 'cat_ca_' || ${assignmentId} || '_' || ${enrollment.studentId}, ${orgId}, ${assignmentId}, ${enrollment.studentId}, NULL FROM ${enrollment} WHERE ${enrollment.orgId} = ${orgId} AND ${enrollment.classId} = ${classId} AND ${enrollment.status} = 'active' AND ${enrollment.studentId} NOT LIKE 'demo-student:%' RETURNING student_id`,
		);
		catchUpStudentIds = catchUpRows
			.map((row) => row.student_id)
			.filter((id): id is string => typeof id === "string");
	}
	const notifiedStudentIds = [
		...new Set([...effectiveStudentIds, ...catchUpStudentIds]),
	];
	// Thông báo có tên đề nên chỉ gửi khi học viên đã được thấy bài.
	const enqueued = lock
		? null
		: await emitNotifications(
				deps.getNotificationDeps(),
				orgId,
				assignmentPublishedEvents({
					classAssignmentId: assignmentId,
					title: prompt.title,
					due: input.due,
					dueAt: dueAtDate.toISOString(),
					studentIds: notifiedStudentIds,
				}),
			);

	return {
		ok: true,
		data: {
			id: assignmentId,
			classId: cls.id,
			className: cls.name,
			promptId: prompt.id,
			title: prompt.title,
			sessionDate: validSessionDate,
			due: input.due,
			dueAt: dueAtDate.toISOString(),
			targetScope: resolvedTargetScope,
			assignedStudentCount: notifiedStudentIds.length,
			notifiedStudentCount: enqueued?.createdIds.length ?? 0,
			examLock: lock,
			warnings,
		},
	};
}

/**
 * Thu hồi một lượt giao bài tập thường (`class_study_pack_id IS NULL`) khi chưa
 * có học viên nào nộp bài. Chạy toàn bộ xoá bản nháp/target/thông báo/lượt giao
 * trong 1 `db.batch` gắn `canRecallGuard` để chống TOCTOU nếu học viên vừa nộp
 * song song; dọn Speaking media trên R2 qua `runInBackground` nếu có.
 *
 * Bài là một phần của bộ đề thì cả bộ được thu hồi hoặc không phần nào. Người gọi
 * phải gửi đúng khóa giao: màn hình cũ chưa biết bộ đề mà thu hồi một phần sẽ
 * nhận lỗi thay vì xóa luôn các phần khác.
 */
export async function recallClassAssignment(
	db: Db,
	orgId: string,
	classId: string,
	assignmentId: string,
	deps?: {
		getMediaStore?: () => MediaStore | undefined;
		runInBackground?: (promise: Promise<unknown>) => void;
		deliveryKey?: string;
	},
): Promise<ClassAssignmentServiceResult<ClassAssignmentRecallResponse>> {
	const [known] = await db
		.select({ testDeliveryKey: classAssignment.testDeliveryKey })
		.from(classAssignment)
		.where(
			and(
				eq(classAssignment.id, assignmentId),
				eq(classAssignment.classId, classId),
				eq(classAssignment.orgId, orgId),
				isNull(classAssignment.classStudyPackId),
			),
		)
		.limit(1);
	if (known && known.testDeliveryKey !== (deps?.deliveryKey ?? null)) {
		return {
			ok: false,
			status: 409,
			error: "assignment is part of a test",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.ASSIGNMENT_IN_TEST,
		};
	}
	const recalledIds = wholeDeliveryIdsSql(orgId, classId, [assignmentId]);
	const aboutRecalled = known?.testDeliveryKey
		? or(
				and(
					eq(notificationRecord.refType, "class_assignment"),
					sql`${notificationRecord.refId} IN ${recalledIds}`,
				),
				and(
					eq(notificationRecord.refType, "class_test_delivery"),
					eq(notificationRecord.refId, known.testDeliveryKey),
				),
			)
		: and(
				eq(notificationRecord.refType, "class_assignment"),
				eq(notificationRecord.refId, assignmentId),
			);

	const canRecallGuard = sql`(
		EXISTS (
			SELECT 1 FROM ${classAssignment} ca_g
			WHERE ca_g.id = ${assignmentId}
				AND ca_g.class_id = ${classId}
				AND ca_g.org_id = ${orgId}
				AND ca_g.class_study_pack_id IS NULL
		)
		AND NOT EXISTS (
			SELECT 1 FROM ${classAssignmentTarget} cat_g
			WHERE cat_g.org_id = ${orgId}
				AND cat_g.assignment_id IN ${recalledIds}
				AND cat_g.submitted_at IS NOT NULL
				AND cat_g.student_id NOT LIKE 'demo-student:%'
		)
		AND NOT EXISTS (
			SELECT 1 FROM ${quizAttempt} qa_g
			WHERE qa_g.org_id = ${orgId}
				AND qa_g.assignment_id IN ${recalledIds}
				AND qa_g.mode = 'assignment'
				AND qa_g.status = 'submitted'
				AND qa_g.student_id NOT LIKE 'demo-student:%'
		)
	)`;

	const attemptIdsSubquery = db
		.select({ id: quizAttempt.id })
		.from(quizAttempt)
		.where(
			and(
				eq(quizAttempt.orgId, orgId),
				sql`${quizAttempt.assignmentId} IN ${recalledIds}`,
				eq(quizAttempt.mode, "assignment"),
			),
		);

	const batchResults = await db.batch([
		db
			.delete(quizAttemptAnnotation)
			.where(
				and(
					eq(quizAttemptAnnotation.orgId, orgId),
					inArray(quizAttemptAnnotation.attemptId, attemptIdsSubquery),
					canRecallGuard,
				),
			),
		db
			.delete(aiGradingDraft)
			.where(
				and(
					eq(aiGradingDraft.orgId, orgId),
					inArray(aiGradingDraft.attemptId, attemptIdsSubquery),
					canRecallGuard,
				),
			),
		db
			.delete(gradingFeedbackAudioDraft)
			.where(
				and(
					eq(gradingFeedbackAudioDraft.orgId, orgId),
					inArray(gradingFeedbackAudioDraft.attemptId, attemptIdsSubquery),
					canRecallGuard,
				),
			)
			.returning({ audioKey: gradingFeedbackAudioDraft.audioKey }),
		db
			.delete(quizAttemptMedia)
			.where(
				and(
					eq(quizAttemptMedia.orgId, orgId),
					inArray(quizAttemptMedia.attemptId, attemptIdsSubquery),
					canRecallGuard,
				),
			)
			.returning({ mediaKey: quizAttemptMedia.mediaKey }),
		db
			.delete(quizAttempt)
			.where(
				and(
					eq(quizAttempt.orgId, orgId),
					sql`${quizAttempt.assignmentId} IN ${recalledIds}`,
					eq(quizAttempt.mode, "assignment"),
					canRecallGuard,
				),
			)
			.returning({
				id: quizAttempt.id,
				studentId: quizAttempt.studentId,
				mediaKey: quizAttempt.mediaKey,
				feedbackAudioKey: quizAttempt.feedbackAudioKey,
			}),
		db
			.delete(classAssignmentTarget)
			.where(
				and(
					eq(classAssignmentTarget.orgId, orgId),
					sql`${classAssignmentTarget.assignmentId} IN ${recalledIds}`,
					canRecallGuard,
				),
			),
		db
			.delete(notificationRecord)
			.where(
				and(
					eq(notificationRecord.orgId, orgId),
					inArray(notificationRecord.eventType, [
						"assignment_published",
						"assignment_deadline_updated",
					]),
					aboutRecalled,
					or(
						inArray(notificationRecord.status, ["queued", "failed"]),
						sql`instr(',' || ${notificationRecord.channels} || ',', ',email,') = 0`,
					),
					canRecallGuard,
				),
			),
		db
			.update(notificationRecord)
			.set({ channels: "email" })
			.where(
				and(
					eq(notificationRecord.orgId, orgId),
					inArray(notificationRecord.eventType, [
						"assignment_published",
						"assignment_deadline_updated",
					]),
					aboutRecalled,
					inArray(notificationRecord.status, ["sent", "read"]),
					sql`instr(',' || ${notificationRecord.channels} || ',', ',in_app,') > 0`,
					sql`instr(',' || ${notificationRecord.channels} || ',', ',email,') > 0`,
					canRecallGuard,
				),
			),
		db
			.delete(classAssignment)
			.where(and(sql`${classAssignment.id} IN ${recalledIds}`, canRecallGuard))
			.returning({ id: classAssignment.id }),
	]);

	const [
		,
		,
		deletedAudioDraftsRaw,
		deletedAttemptMediaRaw,
		deletedAttemptsRaw,
		,
		,
		,
		deletedAssignmentsRaw,
	] = batchResults;
	const deletedAssignments =
		(deletedAssignmentsRaw as Array<{ id: string }> | undefined) ?? [];
	if (deletedAssignments.length === 0) {
		const [existing] = await db
			.select({ id: classAssignment.id })
			.from(classAssignment)
			.where(
				and(
					eq(classAssignment.id, assignmentId),
					eq(classAssignment.classId, classId),
					eq(classAssignment.orgId, orgId),
					isNull(classAssignment.classStudyPackId),
				),
			)
			.limit(1);
		if (!existing) {
			return {
				ok: false,
				status: 404,
				error: "assignment not found",
				code: CLASS_ASSIGNMENT_SERVICE_CODES.ASSIGNMENT_NOT_FOUND,
			};
		}
		return {
			ok: false,
			status: 409,
			error: "assignment already has submissions",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.ASSIGNMENT_HAS_SUBMISSIONS,
		};
	}

	const deletedAudioDrafts =
		(deletedAudioDraftsRaw as Array<{ audioKey: string | null }> | undefined) ??
		[];
	const deletedAttemptMedia =
		(deletedAttemptMediaRaw as Array<{ mediaKey: string }> | undefined) ?? [];
	const deletedAttempts =
		(deletedAttemptsRaw as
			| Array<{
					id: string;
					studentId: string;
					mediaKey: string | null;
					feedbackAudioKey: string | null;
			  }>
			| undefined) ?? [];
	const deletedDraftCount = deletedAttempts.filter(
		(row) => !row.studentId.startsWith("demo-student:"),
	).length;
	const mediaKeys = Array.from(
		new Set(
			[
				...deletedAudioDrafts.map((row) => row.audioKey),
				...deletedAttemptMedia.map((row) => row.mediaKey),
				...deletedAttempts.flatMap((row) => [
					row.mediaKey,
					row.feedbackAudioKey,
				]),
			].filter(
				(key): key is string => typeof key === "string" && key.length > 0,
			),
		),
	);
	const store = deps?.getMediaStore?.();
	if (store && mediaKeys.length > 0) {
		const cleanupWork = Promise.allSettled(
			mediaKeys.map((key) =>
				store.delete(key).catch((error: unknown) => {
					console.error("[class-assignment] recall media cleanup failed", {
						key,
						error,
					});
				}),
			),
		);
		if (deps?.runInBackground) {
			deps.runInBackground(cleanupWork);
		} else {
			await cleanupWork;
		}
	}

	return {
		ok: true,
		data: {
			id: assignmentId,
			deletedDraftCount,
		},
	};
}

export interface UpdateClassAssignmentDeadlineInput {
	due: string;
	dueTime?: string;
	notifyStudents?: boolean;
}

export interface UpdateClassAssignmentDeadlineDeps {
	getNotificationDeps?: () => NotificationDeps;
	now?: () => Date;
}

/**
 * Điều chỉnh hạn nộp (`due` & `dueAt`) cho lượt giao bài tập thường (`class_study_pack_id IS NULL`).
 * Chỉ cập nhật đúng 2 cột `due` & `due_at` trên `class_assignment`, bảo toàn 100%
 * target, attempt (kể cả `in_progress` / đã chấm), annotation, draft và file R2.
 * Bài là một phần của bộ đề thì mọi phần cùng nhận hạn mới và học viên còn ít nhất
 * một phần chưa nộp nhận một thông báo cho cả bộ.
 */
export async function updateClassAssignmentDeadline(
	db: Db,
	orgId: string,
	classId: string,
	assignmentId: string,
	input: UpdateClassAssignmentDeadlineInput,
	deps?: UpdateClassAssignmentDeadlineDeps,
): Promise<
	ClassAssignmentServiceResult<ClassAssignmentDeadlineUpdateResponse>
> {
	const now = deps?.now ? deps.now() : new Date();
	const validated = validateAssignmentDeadline(
		{ due: input.due, dueTime: input.dueTime },
		now,
	);
	if (!validated.ok) return validated;

	const { dueAtMs, dueAtDate } = validated.data;

	const groupIds = wholeDeliveryIdsSql(orgId, classId, [assignmentId]);

	// 1. Pre-read có lọc orgId + classId + classStudyPackId IS NULL.
	//    KHÔNG lọc classTable.status = 'active' để cho phép gia hạn ở cả lớp active & paused (BR-04).
	const group = await db
		.select({
			id: classAssignment.id,
			classId: classAssignment.classId,
			title: classAssignment.title,
			due: classAssignment.due,
			dueAt: classAssignment.dueAt,
			sessionDate: classAssignment.sessionDate,
			availableAt: classAssignment.availableAt,
			testDeliveryKey: classAssignment.testDeliveryKey,
			testTitle: classAssignment.testTitle,
		})
		.from(classAssignment)
		.where(sql`${classAssignment.id} IN ${groupIds}`);
	const existing = group.find((row) => row.id === assignmentId);

	if (!existing) {
		return {
			ok: false,
			status: 404,
			error: "assignment not found",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.ASSIGNMENT_NOT_FOUND,
		};
	}

	const opensAt = (await describeExamLocks(db, orgId, [existing], now)).get(
		existing.id,
	)?.opensAt;
	if (opensAt && dueAtMs <= Date.parse(opensAt)) return dueBeforeRelease();

	const needsMove = (row: (typeof group)[number]) =>
		row.due !== input.due || row.dueAt?.getTime() !== dueAtMs;
	// Các phần đã lệch hạn nhau thì hạn cũ là của phần thật sự đổi.
	const moved = needsMove(existing) ? existing : group.find(needsMove);
	const previousDue = (moved ?? existing).due;
	const previousDueAt = (moved ?? existing).dueAt?.toISOString() ?? null;

	// 2. Idempotent No-op (chỉ tính no-op khi bản ghi đã có dueAt khác null).
	if (!moved) {
		return {
			ok: true,
			data: {
				id: existing.id,
				classId: existing.classId,
				due: existing.due,
				dueAt: dueAtDate.toISOString(),
				previousDue,
				previousDueAt,
				changed: false,
				notifiedStudentCount: 0,
			},
		};
	}

	// 3. Atomic single-statement UPDATE (chỉ chạm 2 cột due & due_at, giữ nguyên 100% targets/attempts/media).
	const updatedRows = await db
		.update(classAssignment)
		.set({
			due: input.due,
			dueAt: dueAtDate,
		})
		.where(sql`${classAssignment.id} IN ${groupIds}`)
		.returning({
			id: classAssignment.id,
			classId: classAssignment.classId,
			title: classAssignment.title,
			due: classAssignment.due,
			dueAt: classAssignment.dueAt,
			availableAt: classAssignment.availableAt,
		});
	const updated = updatedRows.find((row) => row.id === assignmentId);

	// Phòng thủ race condition nếu bài vừa bị recallClassAssignment xóa giữa Pre-read và UPDATE.
	if (!updated) {
		return {
			ok: false,
			status: 404,
			error: "assignment not found",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.ASSIGNMENT_NOT_FOUND,
		};
	}

	const newDueAtIso = (updated.dueAt ?? dueAtDate).toISOString();

	// 4. Phát thông báo cho học viên active chưa nộp (fail-open tuyệt đối).
	let notifiedStudentCount = 0;
	if (
		input.notifyStudents !== false &&
		deps?.getNotificationDeps &&
		!isExamLocked(updated.availableAt)
	) {
		try {
			const unsubmittedRows = await db
				.select({ studentId: classAssignmentTarget.studentId })
				.from(classAssignmentTarget)
				.innerJoin(
					enrollment,
					and(
						eq(enrollment.orgId, orgId),
						eq(enrollment.classId, classId),
						eq(enrollment.studentId, classAssignmentTarget.studentId),
						eq(enrollment.status, "active"),
					),
				)
				.where(
					and(
						eq(classAssignmentTarget.orgId, orgId),
						sql`${classAssignmentTarget.assignmentId} IN ${groupIds}`,
						isNull(classAssignmentTarget.submittedAt),
						notLike(classAssignmentTarget.studentId, "demo-student:%"),
						sql`NOT EXISTS (
							SELECT 1 FROM ${quizAttempt}
							WHERE ${quizAttempt.orgId} = ${orgId}
								AND ${quizAttempt.assignmentId} = ${classAssignmentTarget.assignmentId}
								AND ${quizAttempt.studentId} = ${classAssignmentTarget.studentId}
								AND ${quizAttempt.mode} = 'assignment'
								AND ${quizAttempt.status} = 'submitted'
						)`,
					),
				);

			const recipientIds = [
				...new Set(unsubmittedRows.map((r) => r.studentId)),
			];
			if (recipientIds.length > 0) {
				const change = {
					previousDue,
					previousDueAt,
					due: updated.due,
					dueAt: newDueAtIso,
					editedAtMs: now.getTime(),
					studentIds: recipientIds,
				};
				const enqueued = await emitNotifications(
					deps.getNotificationDeps(),
					orgId,
					existing.testDeliveryKey === null
						? assignmentDeadlineUpdatedEvents({
								...change,
								classAssignmentId: updated.id,
								title: updated.title,
							})
						: testDeadlineUpdatedEvents({
								...change,
								deliveryKey: existing.testDeliveryKey,
								title: existing.testTitle ?? "",
							}),
				);
				notifiedStudentCount = enqueued.createdIds.length;
			}
		} catch (error) {
			console.error(
				"[class-assignment] deadline update notification failed (update preserved):",
				error,
			);
		}
	}

	return {
		ok: true,
		data: {
			id: updated.id,
			classId: updated.classId,
			due: updated.due,
			dueAt: newDueAtIso,
			previousDue,
			previousDueAt,
			changed: true,
			notifiedStudentCount,
		},
	};
}

/**
 * Giao nhiều đề ngân hàng cho một lớp trong cùng một lượt (tối đa 20 đề/lượt).
 * Kiểm tra điều kiện all-or-nothing trước khi ghi, đóng gói toàn bộ `K` lệnh
 * `class_assignment` trong Batch #1 an toàn D1 (`<= 50` stmts/batch, `<= 100`
 * binds/stmt), chạy dọn bù khi Batch #2+ lỗi, và phát 1 thông báo gộp/học viên.
 *
 * Có `delivery` thì các đề là các phần của một bộ đề: mọi câu ghi nằm trong đúng
 * một batch, và khóa giao đã dùng thì không ghi gì.
 */
export async function createClassAssignmentsBulk(
	db: Db,
	orgId: string,
	classId: string,
	input: CreateClassAssignmentsBulkInput,
	deps: {
		getNotificationDeps: () => NotificationDeps;
		now?: () => Date;
	},
): Promise<ClassAssignmentServiceResult<CreateClassAssignmentsBulkResult>> {
	if (
		input.promptIds.length === 0 ||
		input.promptIds.length > CLASS_ASSIGNMENT_BULK_MAX_PROMPTS
	) {
		return {
			ok: false,
			status: 400,
			error: "invalid promptIds count",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.PROMPT_NOT_FOUND,
		};
	}
	if (new Set(input.promptIds).size !== input.promptIds.length) {
		return {
			ok: false,
			status: 400,
			error: "duplicate prompt ids",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.DUPLICATE_PROMPTS,
		};
	}

	const { delivery } = input;
	const now = deps.now ? deps.now() : new Date();
	const contextResult = await validateAssignmentTargetContext(
		db,
		orgId,
		classId,
		{
			due: input.due,
			dueTime: input.dueTime,
			note: input.note,
			sessionDate: input.sessionDate,
			requireActiveClass: false,
			studentMode: "explicit_students",
			studentIds: input.studentIds,
			targetScope: input.targetScope,
		},
		now,
	);
	if (!contextResult.ok) return contextResult;

	const {
		cls,
		validSessionDate,
		dueAtDate,
		normalizedNote,
		resolvedTargetScope,
		effectiveStudentIds,
	} = contextResult.data;

	const examLock = await resolveExamLockForNewAssignment(
		db,
		orgId,
		classId,
		validSessionDate,
		dueAtDate,
		now,
	);
	if (!examLock.ok) return examLock;
	const { lock } = examLock.data;

	const promptRows = await db
		.select({
			id: assignmentPrompt.id,
			title: assignmentPrompt.title,
			status: assignmentPrompt.status,
			skill: assignmentPrompt.skill,
			type: assignmentPrompt.type,
			questions: assignmentPrompt.questions,
			optionBank: assignmentPrompt.optionBank,
			libraryRef: assignmentPrompt.libraryRef,
		})
		.from(assignmentPrompt)
		.where(
			and(
				eq(assignmentPrompt.orgId, orgId),
				inArray(assignmentPrompt.id, input.promptIds),
			),
		);
	const promptById = new Map(promptRows.map((row) => [row.id, row]));

	const orderedPrompts: Array<{ id: string; title: string; status: string }> =
		[];
	for (const promptId of input.promptIds) {
		const row = promptById.get(promptId);
		if (!row) {
			return {
				ok: false,
				status: 404,
				error: "prompt not found",
				code: CLASS_ASSIGNMENT_SERVICE_CODES.PROMPT_NOT_FOUND,
			};
		}
		if (row.status !== "ready") {
			return {
				ok: false,
				status: 400,
				error: "prompt not ready",
				code: CLASS_ASSIGNMENT_SERVICE_CODES.PROMPT_NOT_READY,
			};
		}
		if (!hasValidPromptOptionBank(row)) {
			return {
				ok: false,
				status: 400,
				error: "prompt option bank incomplete",
				code: CLASS_ASSIGNMENT_SERVICE_CODES.PROMPT_OPTION_BANK_INVALID,
			};
		}
		orderedPrompts.push(row);
	}

	const [existingCountRow] = await db
		.select({ count: sql<number>`count(*)` })
		.from(classAssignment)
		.where(
			and(
				eq(classAssignment.classId, classId),
				eq(classAssignment.orgId, orgId),
				isNull(classAssignment.classStudyPackId),
			),
		);
	if (
		Number(existingCountRow?.count ?? 0) + orderedPrompts.length >
		CLASS_ASSIGNMENT_LIMIT_PER_CLASS
	) {
		return {
			ok: false,
			status: 400,
			error: "assignment limit reached",
			code: CLASS_ASSIGNMENT_SERVICE_CODES.ASSIGNMENT_LIMIT_REACHED,
		};
	}

	const assignmentIds = orderedPrompts.map(() => crypto.randomUUID());
	const baseMs = now.getTime();
	const promptCount = orderedPrompts.length;

	const assignmentInsertStatements: BatchItem<"sqlite">[] = orderedPrompts.map(
		(prompt, index) => {
			const assignmentId = assignmentIds[index] as string;
			const guards: SQL[] = [];
			if (index === 0 && validSessionDate) {
				guards.push(
					buildSessionAssignableSqlGuard(orgId, classId, validSessionDate),
				);
			}
			if (index === 0 && delivery) {
				guards.push(
					sql`NOT EXISTS (SELECT 1 FROM ${classAssignment} ca_sent WHERE ca_sent.org_id = ${orgId} AND ca_sent.test_delivery_key = ${delivery.key})`,
				);
			}
			// Sequential SQL guard within Batch #1: at statement `index`, `index`
			// rows have been inserted, so remaining headroom must cover `K - index`.
			guards.push(
				sql`(SELECT count(*) FROM ${classAssignment} ca_cap WHERE ca_cap.org_id = ${orgId} AND ca_cap.class_id = ${classId} AND ca_cap.class_study_pack_id IS NULL) <= ${CLASS_ASSIGNMENT_LIMIT_PER_CLASS - (promptCount - index)}`,
			);
			guards.push(
				sql`EXISTS (SELECT 1 FROM ${assignmentPrompt} ap_ready WHERE ap_ready.id = ${prompt.id} AND ap_ready.org_id = ${orgId} AND ap_ready.status = 'ready')`,
			);
			const guardedTitle = sql<string>`CASE WHEN (${sql.join(guards, sql` AND `)}) THEN ${prompt.title} ELSE NULL END`;

			return db.insert(classAssignment).values({
				id: assignmentId,
				orgId,
				classId,
				promptId: prompt.id,
				title: guardedTitle,
				due: input.due,
				dueAt: dueAtDate,
				note: normalizedNote,
				sessionDate: validSessionDate,
				targetScope: resolvedTargetScope,
				availableAt: lock ? EXAM_LOCKED_UNTIL : null,
				...(delivery
					? {
							testDeliveryKey: delivery.key,
							testTitle: delivery.title,
							testPosition: index,
						}
					: {}),
				createdAt: new Date(baseMs - index),
			});
		},
	);

	const targetInsertStatements = delivery
		? [
				addWholeDeliveryTargets(
					db,
					orgId,
					wholeDeliveryIdsSql(orgId, classId, assignmentIds),
					effectiveStudentIds,
				),
			]
		: buildTargetInsertStatements(
				db,
				orgId,
				assignmentIds.flatMap((assignmentId) =>
					effectiveStudentIds.map((studentId) => ({
						assignmentId,
						studentId,
					})),
				),
			);
	const allStatements: BatchItem<"sqlite">[] = [
		...assignmentInsertStatements,
		...targetInsertStatements,
	];
	const batches = chunkItems(allStatements, D1_BATCH_STATEMENT_LIMIT);

	const firstBatch = batches[0];
	if (firstBatch && firstBatch.length > 0) {
		const [firstStmt, ...restStmts] = firstBatch;
		try {
			if (firstStmt) {
				await db.batch([firstStmt, ...restStmts]);
			}
		} catch (err) {
			if (isConstraintError(err)) {
				if (delivery && (await isDeliveryKeyUsed(db, orgId, delivery.key))) {
					return {
						ok: false,
						status: 409,
						error: "delivery key already used",
						code: CLASS_ASSIGNMENT_SERVICE_CODES.TEST_DELIVERY_CONFLICT,
					};
				}
				const [capRowAfter] = await db
					.select({ count: sql<number>`count(*)` })
					.from(classAssignment)
					.where(
						and(
							eq(classAssignment.classId, classId),
							eq(classAssignment.orgId, orgId),
							isNull(classAssignment.classStudyPackId),
						),
					);
				if (
					Number(capRowAfter?.count ?? 0) + promptCount >
					CLASS_ASSIGNMENT_LIMIT_PER_CLASS
				) {
					return {
						ok: false,
						status: 400,
						error: "assignment limit reached",
						code: CLASS_ASSIGNMENT_SERVICE_CODES.ASSIGNMENT_LIMIT_REACHED,
					};
				}

				const promptsAfter = await db
					.select({ id: assignmentPrompt.id, status: assignmentPrompt.status })
					.from(assignmentPrompt)
					.where(
						and(
							eq(assignmentPrompt.orgId, orgId),
							inArray(assignmentPrompt.id, input.promptIds),
						),
					);
				const promptAfterById = new Map(
					promptsAfter.map((row) => [row.id, row]),
				);
				for (const promptId of input.promptIds) {
					const afterRow = promptAfterById.get(promptId);
					if (!afterRow) {
						return {
							ok: false,
							status: 404,
							error: "prompt not found",
							code: CLASS_ASSIGNMENT_SERVICE_CODES.PROMPT_NOT_FOUND,
						};
					}
					if (afterRow.status !== "ready") {
						return {
							ok: false,
							status: 400,
							error: "prompt not ready",
							code: CLASS_ASSIGNMENT_SERVICE_CODES.PROMPT_NOT_READY,
						};
					}
				}

				const [clsAfter] = await db
					.select({ id: classTable.id })
					.from(classTable)
					.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId)))
					.limit(1);
				if (!clsAfter) {
					return {
						ok: false,
						status: 404,
						error: "class not found",
						code: CLASS_ASSIGNMENT_SERVICE_CODES.CLASS_NOT_FOUND,
					};
				}

				if (validSessionDate !== null) {
					return {
						ok: false,
						status: 409,
						error: "session no longer available",
						code: CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_SESSION,
						reason: "invalid-session",
					};
				}
			}
			throw err;
		}
	}

	if (batches.length > 1) {
		try {
			for (const batch of batches.slice(1)) {
				const [firstStmt, ...restStmts] = batch;
				if (!firstStmt) continue;
				await db.batch([firstStmt, ...restStmts]);
			}
		} catch (err) {
			try {
				await db.batch([
					db
						.delete(classAssignmentTarget)
						.where(
							and(
								eq(classAssignmentTarget.orgId, orgId),
								inArray(classAssignmentTarget.assignmentId, assignmentIds),
							),
						),
					db
						.delete(classAssignment)
						.where(
							and(
								eq(classAssignment.orgId, orgId),
								inArray(classAssignment.id, assignmentIds),
							),
						),
				]);
			} catch (cleanupErr) {
				console.error(
					"[createClassAssignmentsBulk] compensating cleanup failed",
					cleanupErr,
				);
			}
			throw err;
		}
	}

	let catchUpStudentIds: string[] = [];
	if (resolvedTargetScope === "class") {
		// Bài đã ghi xong: lỗi ở bước bù này không được làm mất thông báo, và báo
		// lỗi thì giáo viên sẽ giao lại lần nữa.
		try {
			const catchUpRows = await db.all<{ student_id: string }>(
				sql`INSERT OR IGNORE INTO ${classAssignmentTarget} (id, org_id, assignment_id, student_id, submitted_at) SELECT 'cat_ca_' || ${classAssignment.id} || '_' || ${enrollment.studentId}, ${orgId}, ${classAssignment.id}, ${enrollment.studentId}, NULL FROM ${classAssignment} INNER JOIN ${enrollment} ON ${enrollment.orgId} = ${classAssignment.orgId} AND ${enrollment.classId} = ${classAssignment.classId} WHERE ${classAssignment.orgId} = ${orgId} AND ${inArray(classAssignment.id, assignmentIds)} AND ${enrollment.status} = 'active' AND ${enrollment.studentId} NOT LIKE 'demo-student:%' RETURNING student_id`,
			);
			catchUpStudentIds = catchUpRows
				.map((row) => row.student_id)
				.filter((id): id is string => typeof id === "string");
		} catch (error) {
			console.error(
				"[createClassAssignmentsBulk] catch-up for new students failed",
				error,
			);
		}
	}

	const notifiedStudentIds = [
		...new Set([...effectiveStudentIds, ...catchUpStudentIds]),
	];
	const notifDeps = lock ? null : deps.getNotificationDeps();
	const enqueued =
		notifDeps &&
		(await emitNotifications(
			notifDeps,
			orgId,
			delivery
				? testPublishedEvents({
						deliveryKey: delivery.key,
						title: delivery.title,
						partCount: promptCount,
						due: input.due,
						dueAt: dueAtDate.toISOString(),
						studentIds: notifiedStudentIds,
					})
				: assignmentsBulkPublishedEvents({
						batchId: crypto.randomUUID(),
						classId: cls.id,
						className: cls.name,
						sessionDate: validSessionDate,
						items: orderedPrompts.map((prompt, index) => ({
							id: assignmentIds[index] as string,
							title: prompt.title,
						})),
						due: input.due,
						dueAt: dueAtDate.toISOString(),
						studentIds: notifiedStudentIds,
						studentOrigin: notifDeps.studentOrigin,
					}),
		));

	return {
		ok: true,
		data: {
			ids: assignmentIds,
			count: assignmentIds.length,
			examLock: lock,
			classId: cls.id,
			className: cls.name,
			sessionDate: validSessionDate,
			due: input.due,
			dueAt: dueAtDate.toISOString(),
			targetScope: resolvedTargetScope,
			assignedStudentCount: notifiedStudentIds.length,
			notifiedStudentCount: enqueued?.createdIds.length ?? 0,
		},
	};
}
