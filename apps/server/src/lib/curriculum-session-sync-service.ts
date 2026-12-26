import {
	CURRICULUM_SESSION_SYNC_ERROR_CODES,
	type SyncClassSessionsApplyResponse,
	type SyncClassSessionsPreviewResponse,
	type SyncCurriculumResponse,
} from "@teacher-os/api/contracts";
import {
	buildPlanDigest,
	type CurriculumSessionSyncPlan,
	computeCurriculumSessionSyncHash,
	hasPreservedRecording,
	type PlanCurriculumSessionSyncFailReason,
	planCurriculumSessionSync,
	type SyllabusLessonStatus,
	sha256Hex,
} from "@teacher-os/api/curriculum-session-sync";
import { vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { canManageClassSessions } from "@teacher-os/auth/role";
import { classTable } from "@teacher-os/db/schema/class";
import { classAssignment } from "@teacher-os/db/schema/class-assignment";
import { classSession } from "@teacher-os/db/schema/class-session";
import { classSessionMeeting } from "@teacher-os/db/schema/class-session-meeting";
import { enrollment } from "@teacher-os/db/schema/enrollment";
import { attendanceAbsenceShift, lesson } from "@teacher-os/db/schema/lesson";
import { lessonMaterial } from "@teacher-os/db/schema/material";
import {
	holidaySessionCancel,
	holidaySessionShift,
	organizationHoliday,
	organizationHolidayClass,
} from "@teacher-os/db/schema/organization-holiday";
import { sessionPackage } from "@teacher-os/db/schema/session-package";
import {
	syllabus,
	syllabusLesson,
	syllabusModule,
} from "@teacher-os/db/schema/syllabus";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Context } from "hono";

import type { Db, KernelCtx } from "../app";
import {
	loadClassCancels,
	loadClassHolidays,
	loadClassShifts,
} from "../routes/enrollment-activation";
import { isRollbackableConstraintError } from "../routes/holidays";
import {
	runZoomSyncTask,
	type ZoomRouteDeps,
	zoomDepsFrom,
} from "../routes/zoom-meeting";
import {
	buildSyncBatch,
	findClassCurriculum,
	findExistingMaterialIds,
	findTemplate,
	flattenSyllabusLessons,
	MAX_IMPORT_NODES,
	selectTemplateTree,
} from "./syllabus-curriculum";
import {
	liveR2RecordingSql,
	syncZoomMeetingsAfterReschedule,
	type ZoomRescheduleSyncPlan,
} from "./zoom/session-zoom-service";

type Env = { Variables: { kernelCtx: KernelCtx } };
type SyllabusContext = Context<Env>;

const CAS_ID_CHUNK = 40;
const CAS_REMOVE_DATE_CHUNK = 15;
const DELETE_ID_CHUNK = 50;
const DELETE_DATE_CHUNK = 30;
const SHIFT_INSERT_CHUNK = 10;
const CANCEL_INSERT_CHUNK = 15;

export interface HandleCurriculumSessionSyncInput {
	mode: "preview" | "apply";
	source: "class-copy" | "template";
	templateId?: string;
	markPastCompleted: boolean;
	syncHash?: string;
	/** Called when apply succeeds (or no-op) to heal stuck 0-lesson enrollments. */
	backfillStuckEnrollments: (
		db: Db,
		orgId: string,
		classId: string,
	) => Promise<number>;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
	const result: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		result.push(items.slice(i, i + size));
	}
	return result;
}

function canManageInKernel(role: string | undefined): boolean {
	return role === undefined ? true : canManageClassSessions(role);
}

function normalizeSyllabusStatus(raw: string): SyllabusLessonStatus {
	if (raw === "done" || raw === "current") return raw;
	return "upcoming";
}

async function digestSyllabusTree(input: {
	syllabus: typeof syllabus.$inferSelect;
	modules: (typeof syllabusModule.$inferSelect)[];
	lessons: (typeof syllabusLesson.$inferSelect)[];
	links: {
		syllabusLessonId: string;
		materialId: string;
		position: number;
	}[];
}): Promise<string> {
	const orderedLessons = flattenSyllabusLessons(input.modules, input.lessons);
	const linksByLesson = new Map<string, string[]>();
	for (const link of input.links) {
		const list = linksByLesson.get(link.syllabusLessonId) ?? [];
		list.push(`${link.position}:${link.materialId}`);
		linksByLesson.set(link.syllabusLessonId, list);
	}
	const lessonIndexById = new Map(orderedLessons.map((l, idx) => [l.id, idx]));
	const canonical = {
		name: input.syllabus.name,
		type: input.syllabus.type,
		level: input.syllabus.level,
		skills: input.syllabus.skills,
		description: input.syllabus.description,
		modules: input.modules.map((m) => ({
			title: m.title,
			description: m.description,
			position: m.position,
		})),
		lessons: orderedLessons.map((l) => ({
			title: l.title,
			objectives: l.objectives,
			materials: l.materials,
			kind: l.kind,
			position: l.position,
			moduleIdx: input.modules.findIndex((m) => m.id === l.moduleId),
			links: (linksByLesson.get(l.id) ?? []).sort(),
			ord: lessonIndexById.get(l.id) ?? -1,
		})),
	};
	return sha256Hex(JSON.stringify(canonical));
}

function failResponseForPlan(
	c: SyllabusContext,
	result: {
		ok: false;
		reason: PlanCurriculumSessionSyncFailReason;
		blockingDates?: string[];
		protectedCount?: number;
		targetLessonCount?: number;
		pastUnmarkedCount?: number;
		settledCount?: number;
	},
) {
	switch (result.reason) {
		case "empty-template":
			return c.json(
				{
					error:
						"Template chưa có bài học nào. Vui lòng thêm ít nhất 1 bài học trước khi đồng bộ.",
					reason: result.reason,
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_EMPTY_TEMPLATE,
				},
				422,
			);
		case "too-many-lessons":
			return c.json(
				{
					error: "Template vượt quá giới hạn 52 buổi học của lớp.",
					reason: result.reason,
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_TOO_MANY_LESSONS,
				},
				422,
			);
		case "legacy-undated":
			return c.json(
				{
					error:
						"Lớp có lịch học dạng cũ (thiếu ngày từng buổi) nên không thể tự động đồng bộ buổi học.",
					reason: result.reason,
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.LEGACY_UNDATED_CLASS,
				},
				422,
			);
		case "invalid-schedule":
		case "invalid-start-date":
			return c.json(
				{
					error:
						"Lớp cần có lịch học trong tuần và ngày khai giảng hợp lệ để tính buổi học mới.",
					reason: "invalid-class-schedule",
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_INVALID_CLASS_SCHEDULE,
				},
				422,
			);
		case "holiday-scan-cap":
			return c.json(
				{
					error:
						"Kỳ nghỉ lễ hiện tại phủ kín lịch học nên không thể tự động tính ngày cho buổi mới.",
					reason: result.reason,
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_HOLIDAY_SCAN_CAP,
				},
				422,
			);
		case "target-below-protected":
			return c.json(
				{
					error:
						"Số bài trong giáo trình mới ít hơn số buổi đã học hoặc đang được bảo vệ của lớp.",
					reason: result.reason,
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS,
					protectedCount: result.protectedCount ?? 0,
					targetLessonCount: result.targetLessonCount ?? 0,
					blockingDates: result.blockingDates ?? [],
					settledCount: result.settledCount ?? 0,
					pastUnmarkedCount: result.pastUnmarkedCount ?? 0,
				},
				409,
			);
		case "trim-has-assignments":
			return c.json(
				{
					error:
						"Không thể cắt buổi vì các buổi bị cắt đang có bài tập giao gắn kèm.",
					reason: result.reason,
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.TRIM_DATES_HAVE_ASSIGNMENTS,
					blockingDates: result.blockingDates ?? [],
				},
				409,
			);
		case "trim-has-materials":
			return c.json(
				{
					error:
						"Không thể cắt buổi vì các buổi bị cắt đang có tài liệu gắn riêng.",
					reason: result.reason,
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.TRIM_DATES_HAVE_MATERIALS,
					blockingDates: result.blockingDates ?? [],
				},
				409,
			);
		case "trim-has-absence-shift":
			return c.json(
				{
					error:
						"Không thể cắt buổi vì các buổi bị cắt đang liên quan đến lịch dời buổi cá nhân.",
					reason: result.reason,
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.TRIM_DATES_HAVE_ABSENCE_SHIFT,
					blockingDates: result.blockingDates ?? [],
				},
				409,
			);
	}
}

async function findClassForSync(db: Db, classId: string, orgId: string) {
	const [row] = await db
		.select({
			id: classTable.id,
			name: classTable.name,
			schedule: classTable.schedule,
			startDate: classTable.startDate,
			syllabusId: classTable.syllabusId,
			schedulingMode: classTable.schedulingMode,
			sessionsTotal: classTable.sessionsTotal,
			status: classTable.status,
		})
		.from(classTable)
		.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId)));
	return row;
}

async function findMissingMaterial(
	db: Db,
	orgId: string,
	links: readonly { materialId: string }[],
): Promise<string | undefined> {
	if (links.length === 0) return undefined;
	const materialIds = [...new Set(links.map((l) => l.materialId))];
	const existing = await findExistingMaterialIds(db, orgId, materialIds);
	return materialIds.find((id) => !existing.has(id));
}

async function loadSyncState(input: {
	db: Db;
	orgId: string;
	classId: string;
	cls: NonNullable<Awaited<ReturnType<typeof findClassForSync>>>;
	copy: typeof syllabus.$inferSelect;
	targetSyllabus: typeof syllabus.$inferSelect;
	source: "class-copy" | "template";
	markPastCompleted: boolean;
	nowMs: number;
	todayVN: string;
}) {
	const { db, orgId, classId, cls, copy, targetSyllabus, source } = input;
	const [
		targetTree,
		copyTree,
		classSessionCountRows,
		activeEnrollmentRows,
		activeLessonRows,
		allOccupiedDateRows,
		priorRemovedRows,
		holidays,
		holidayShifts,
		holidayCancels,
		absenceShiftRows,
		meetingRows,
		materialCountRows,
		assignmentCountRows,
	] = await Promise.all([
		selectTemplateTree(db, targetSyllabus.id, orgId),
		source === "class-copy"
			? Promise.resolve(null)
			: selectTemplateTree(db, copy.id, orgId),
		db
			.select({ count: sql<number>`count(*)` })
			.from(classSession)
			.where(
				and(eq(classSession.orgId, orgId), eq(classSession.classId, classId)),
			),
		db
			.select({
				id: enrollment.id,
				studentId: enrollment.studentId,
				currentPackageTotal: sessionPackage.total,
			})
			.from(enrollment)
			.leftJoin(
				sessionPackage,
				and(
					eq(sessionPackage.enrollmentId, enrollment.id),
					eq(sessionPackage.orgId, orgId),
				),
			)
			.where(
				and(
					eq(enrollment.orgId, orgId),
					eq(enrollment.classId, classId),
					eq(enrollment.status, "active"),
				),
			),
		db
			.select({
				id: lesson.id,
				enrollmentId: lesson.enrollmentId,
				date: lesson.date,
				day: lesson.day,
				time: lesson.time,
				dur: lesson.dur,
				status: lesson.status,
				attendance: lesson.attendance,
				attendanceNote: lesson.attendanceNote,
				topic: lesson.topic,
			})
			.from(lesson)
			.innerJoin(
				enrollment,
				and(
					eq(enrollment.id, lesson.enrollmentId),
					eq(enrollment.orgId, orgId),
					eq(enrollment.status, "active"),
				),
			)
			.where(and(eq(lesson.orgId, orgId), eq(lesson.classId, classId))),
		db
			.selectDistinct({ date: lesson.date })
			.from(lesson)
			.where(
				and(
					eq(lesson.orgId, orgId),
					eq(lesson.classId, classId),
					isNotNull(lesson.date),
				),
			),
		db
			.selectDistinct({
				studentId: enrollment.studentId,
				date: lesson.date,
			})
			.from(lesson)
			.innerJoin(
				enrollment,
				and(
					eq(enrollment.id, lesson.enrollmentId),
					eq(enrollment.orgId, orgId),
					eq(enrollment.classId, classId),
					eq(enrollment.status, "removed"),
				),
			)
			.where(
				and(
					eq(lesson.orgId, orgId),
					eq(lesson.classId, classId),
					isNotNull(lesson.date),
				),
			),
		loadClassHolidays(db, orgId, classId),
		loadClassShifts(db, orgId, classId),
		loadClassCancels(db, orgId, classId),
		db
			.select({
				id: attendanceAbsenceShift.id,
				enrollmentId: attendanceAbsenceShift.enrollmentId,
				sourceLessonId: attendanceAbsenceShift.sourceLessonId,
				makeupLessonId: attendanceAbsenceShift.makeupLessonId,
				originalDate: attendanceAbsenceShift.originalDate,
				makeupDate: attendanceAbsenceShift.makeupDate,
			})
			.from(attendanceAbsenceShift)
			.innerJoin(
				enrollment,
				and(
					eq(enrollment.id, attendanceAbsenceShift.enrollmentId),
					eq(enrollment.orgId, orgId),
					eq(enrollment.status, "active"),
				),
			)
			.where(
				and(
					eq(attendanceAbsenceShift.orgId, orgId),
					eq(attendanceAbsenceShift.classId, classId),
				),
			),
		db
			.select({
				id: classSessionMeeting.id,
				date: classSessionMeeting.date,
				joinUrl: classSessionMeeting.joinUrl,
				zoomMeetingId: classSessionMeeting.zoomMeetingId,
				zoomAccountId: classSessionMeeting.zoomAccountId,
				recordingUrl: classSessionMeeting.recordingUrl,
				recordingStorageKey: classSessionMeeting.recordingStorageKey,
				recordingStatus: classSessionMeeting.recordingStatus,
				recordingExpiresAt: classSessionMeeting.recordingExpiresAt,
			})
			.from(classSessionMeeting)
			.where(
				and(
					eq(classSessionMeeting.orgId, orgId),
					eq(classSessionMeeting.classId, classId),
				),
			),
		db
			.select({
				date: lessonMaterial.date,
				count: sql<number>`count(*)`,
			})
			.from(lessonMaterial)
			.where(
				and(
					eq(lessonMaterial.orgId, orgId),
					eq(lessonMaterial.classId, classId),
				),
			)
			.groupBy(lessonMaterial.date),
		db
			.select({
				date: classAssignment.sessionDate,
				count: sql<number>`count(*)`,
			})
			.from(classAssignment)
			.where(
				and(
					eq(classAssignment.orgId, orgId),
					eq(classAssignment.classId, classId),
					isNotNull(classAssignment.sessionDate),
				),
			)
			.groupBy(classAssignment.sessionDate),
	]);

	const effectiveCopyTree = copyTree ?? targetTree;
	const manualSessionCount = Number(classSessionCountRows[0]?.count ?? 0);
	const orderedTargetLessons = flattenSyllabusLessons(
		targetTree.modules,
		targetTree.lessons,
	);
	const orderedCopyLessons = flattenSyllabusLessons(
		effectiveCopyTree.modules,
		effectiveCopyTree.lessons,
	);

	const lessonCountByEnrollment = new Map<string, number>();
	for (const row of activeLessonRows) {
		lessonCountByEnrollment.set(
			row.enrollmentId,
			(lessonCountByEnrollment.get(row.enrollmentId) ?? 0) + 1,
		);
	}
	const priorDatesByStudent = new Map<string, Set<string>>();
	for (const row of priorRemovedRows) {
		if (!row.date) continue;
		const set = priorDatesByStudent.get(row.studentId) ?? new Set<string>();
		set.add(row.date);
		priorDatesByStudent.set(row.studentId, set);
	}
	const priorDatesByEnrollment = new Map<string, Set<string>>();
	for (const enr of activeEnrollmentRows) {
		const dates = priorDatesByStudent.get(enr.studentId);
		if (dates) priorDatesByEnrollment.set(enr.id, dates);
	}

	const materialCountsByDate = new Map<string, number>();
	let totalMaterialCount = 0;
	for (const row of materialCountRows) {
		const cnt = Number(row.count);
		materialCountsByDate.set(row.date, cnt);
		totalMaterialCount += cnt;
	}
	const assignmentCountsByDate = new Map<string, number>();
	let totalAssignmentCount = 0;
	for (const row of assignmentCountRows) {
		if (!row.date) continue;
		const cnt = Number(row.count);
		assignmentCountsByDate.set(row.date, cnt);
		totalAssignmentCount += cnt;
	}

	const [targetSyllabusDigest, copySyllabusDigest] = await Promise.all([
		digestSyllabusTree({ syllabus: targetSyllabus, ...targetTree }),
		source === "class-copy"
			? Promise.resolve("")
			: digestSyllabusTree({ syllabus: copy, ...effectiveCopyTree }),
	]);
	const resolvedCopyDigest =
		source === "class-copy" ? targetSyllabusDigest : copySyllabusDigest;
	const copyLessonStatusesDigest = await sha256Hex(
		JSON.stringify(orderedCopyLessons.map((l) => l.status)),
	);
	const syllabusTopicsChanged =
		source === "template" &&
		(copy.sourceTemplateId !== targetSyllabus.id ||
			targetSyllabusDigest !== resolvedCopyDigest);

	const previousLessonTitles = orderedCopyLessons.map((l) => l.title);
	const activeEnrollments = activeEnrollmentRows.map((enr) => ({
		id: enr.id,
		studentId: enr.studentId,
		currentPackageTotal: enr.currentPackageTotal ?? null,
		hasLessons: (lessonCountByEnrollment.get(enr.id) ?? 0) > 0,
	}));

	return {
		targetTree,
		effectiveCopyTree,
		orderedTargetLessons,
		orderedCopyLessons,
		manualSessionCount,
		activeEnrollments,
		activeLessonRows,
		allOccupiedDates: allOccupiedDateRows
			.map((r) => r.date)
			.filter((d): d is string => Boolean(d)),
		priorDatesByEnrollment,
		holidays,
		holidayShifts,
		holidayCancels,
		absenceShiftRows,
		meetingRows,
		materialCountsByDate,
		totalMaterialCount,
		assignmentCountsByDate,
		totalAssignmentCount,
		targetSyllabusDigest,
		copyLessonStatusesDigest,
		syllabusTopicsChanged,
		previousLessonTitles,
		planInput: {
			classId,
			schedule: cls.schedule,
			startDate: cls.startDate,
			currentSessionsTotal: cls.sessionsTotal,
			targetLessons: orderedTargetLessons.map((l, idx) => ({
				id: l.id,
				title: l.title,
				currentStatus:
					source === "class-copy"
						? normalizeSyllabusStatus(l.status)
						: normalizeSyllabusStatus(
								orderedCopyLessons[idx]?.status ?? "upcoming",
							),
			})),
			activeEnrollments,
			activeLessons: activeLessonRows,
			priorDatesByEnrollment,
			allOccupiedDates: allOccupiedDateRows
				.map((r) => r.date)
				.filter((d): d is string => Boolean(d)),
			holidays,
			holidayShifts,
			holidayCancels,
			absenceShifts: absenceShiftRows,
			meetings: meetingRows,
			materialCountsByDate,
			assignmentCountsByDate,
			markPastCompleted: input.markPastCompleted,
			nowMs: input.nowMs,
			todayVN: input.todayVN,
			syllabusTopicsChanged,
			previousLessonTitles,
		},
	};
}

async function computeHashFromLoaded(
	loaded: Awaited<ReturnType<typeof loadSyncState>>,
	plan: CurriculumSessionSyncPlan,
	meta: {
		classId: string;
		classStatus: string;
		schedulingMode: string;
		schedule: string;
		startDate: string;
		sessionsTotal: number;
		source: "class-copy" | "template";
		targetSyllabusId: string;
		copySyllabusId: string;
		markPastCompleted: boolean;
	},
) {
	const activeLessonFingerprints = await Promise.all(
		loaded.activeLessonRows.map(async (row) => {
			const noteHash = await sha256Hex(row.attendanceNote ?? "");
			return `${row.id}:${row.enrollmentId}:${row.date ?? "null"}:${row.time}:${row.dur}:${row.status}:${row.attendance ?? ""}:${noteHash}`;
		}),
	);
	return computeCurriculumSessionSyncHash({
		classId: meta.classId,
		classStatus: meta.classStatus,
		schedulingMode: meta.schedulingMode,
		schedule: meta.schedule,
		startDate: meta.startDate,
		sessionsTotal: meta.sessionsTotal,
		source: meta.source,
		targetSyllabusId: meta.targetSyllabusId,
		targetSyllabusDigest: loaded.targetSyllabusDigest,
		copySyllabusId: meta.copySyllabusId,
		copyLessonStatusesDigest: loaded.copyLessonStatusesDigest,
		markPastCompleted: meta.markPastCompleted,
		manualSessionCount: loaded.manualSessionCount,
		activeEnrollmentFingerprints: loaded.activeEnrollments.map(
			(enr) => `${enr.id}:${enr.currentPackageTotal ?? "null"}`,
		),
		activeLessonFingerprints,
		holidayFingerprints: loaded.holidays.map(
			(h) => `${h.id}:${h.fromDate}:${h.toDate}:${h.mode}`,
		),
		holidayShiftFingerprints: loaded.holidayShifts.map(
			(s) => `${s.id}:${s.holidayId}:${s.originalDate}:${s.makeupDate}`,
		),
		holidayCancelFingerprints: loaded.holidayCancels.map(
			(c) => `${c.id}:${c.holidayId}:${c.date}`,
		),
		absenceShiftFingerprints: loaded.absenceShiftRows.map(
			(a) =>
				`${a.id}:${a.enrollmentId}:${a.sourceLessonId}:${a.makeupLessonId}:${a.originalDate}:${a.makeupDate}`,
		),
		meetingFingerprints: loaded.meetingRows.map(
			(m) =>
				`${m.id}:${m.date}:${m.zoomMeetingId ?? ""}:${m.recordingStorageKey ?? ""}:${m.recordingUrl}:${m.recordingStatus}:${m.recordingExpiresAt ? m.recordingExpiresAt.getTime() : ""}`,
		),
		materialDateFingerprints: [...loaded.materialCountsByDate.entries()].map(
			([d, c]) => `${d}:${c}`,
		),
		assignmentDateFingerprints: [
			...loaded.assignmentCountsByDate.entries(),
		].map(([d, c]) => `${d}:${c}`),
		planDigest: buildPlanDigest(plan),
	});
}

function buildPreviewSummary(
	loaded: Awaited<ReturnType<typeof loadSyncState>>,
	plan: CurriculumSessionSyncPlan,
	meta: {
		source: "class-copy" | "template";
		targetSyllabusId: string;
		targetSyllabusName: string;
		beforeSessionsTotal: number;
	},
): SyncClassSessionsPreviewResponse["preview"] {
	const countStatuses = (statuses: readonly string[]) => {
		let done = 0;
		let current = 0;
		let upcoming = 0;
		for (const status of statuses) {
			if (status === "done") done += 1;
			else if (status === "current") current += 1;
			else upcoming += 1;
		}
		return { done, current, upcoming };
	};
	const beforeProgress = countStatuses(
		loaded.orderedCopyLessons.map((l) => l.status),
	);
	const afterProgress = countStatuses(
		plan.syllabusLessonStatuses.map((l) => l.nextStatus),
	);
	return {
		source: meta.source,
		targetSyllabusId: meta.targetSyllabusId,
		targetSyllabusName: meta.targetSyllabusName,
		isZeroLessonClass: plan.isZeroLessonClass,
		direction: plan.direction,
		beforeSessionsTotal: meta.beforeSessionsTotal,
		afterSessionsTotal: plan.targetLessonCount,
		beforeTeachingCount: plan.currentTeachingCount,
		afterTeachingCount: plan.targetLessonCount,
		nonTeachingCount: plan.nonTeachingCount,
		protectedTeachingCount: plan.protectedTeachingCount,
		syllabusProgress: {
			doneBefore: beforeProgress.done,
			doneAfter: afterProgress.done,
			currentBefore: beforeProgress.current,
			currentAfter: afterProgress.current,
			upcomingBefore: beforeProgress.upcoming,
			upcomingAfter: afterProgress.upcoming,
		},
		packageImpact: {
			affectedEnrollmentCount: plan.packageImpact.affectedEnrollmentCount,
			beforeMin: plan.packageImpact.beforeMin,
			beforeMax: plan.packageImpact.beforeMax,
			afterMin: plan.packageImpact.afterMin,
			afterMax: plan.packageImpact.afterMax,
		},
		addedSessions: plan.addedSlots.map((slot) => ({
			date: slot.date,
			time: slot.time,
			dur: slot.dur,
			status: slot.status,
		})),
		trimmedTeachingDates: plan.trimmedTeachingDates,
		trimmedTrailingHolidayDates: plan.trimmedTrailingHolidayDates,
		pastUpcomingSessions: plan.pastUpcomingSessions.map((s) => ({
			date: s.date,
			time: s.time,
			dur: s.dur,
			unmarkedActiveCount: s.unmarkedActiveCount,
			willMarkCompleted: s.willMarkCompleted,
		})),
		protectedSessions: plan.protectedSessions,
		preservedRecordingDates: plan.preservedRecordingDates,
		zoomDeletedDates: plan.zoomDeletedMeetings.map((m) => m.dateISO),
		zoomUpdatedCount: plan.zoomUpdatedMeetings.length,
		surplusProjectedDates: plan.surplusProjectedDates,
		isNoOp: plan.isNoOp,
	};
}

function buildAtomicBatch(input: {
	db: Db;
	orgId: string;
	classId: string;
	cls: NonNullable<Awaited<ReturnType<typeof findClassForSync>>>;
	copy: typeof syllabus.$inferSelect;
	targetSyllabus: typeof syllabus.$inferSelect;
	source: "class-copy" | "template";
	loaded: Awaited<ReturnType<typeof loadSyncState>>;
	plan: CurriculumSessionSyncPlan;
	nowMs: number;
}): [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] {
	const {
		db,
		orgId,
		classId,
		cls,
		copy,
		targetSyllabus,
		source,
		loaded,
		plan,
		nowMs,
	} = input;

	const countByStatus = (status: string) =>
		loaded.activeLessonRows.filter((row) => row.status === status).length;
	const attendanceNotNullCount = loaded.activeLessonRows.filter(
		(row) => row.attendance !== null,
	).length;
	const nonEmptyNoteCount = loaded.activeLessonRows.filter(
		(row) => row.attendanceNote !== null && row.attendanceNote.trim() !== "",
	).length;
	const preservedRecordingCount = loaded.meetingRows.filter(
		hasPreservedRecording,
	).length;
	const liveR2Count = loaded.meetingRows.filter(
		(m) =>
			m.recordingStorageKey !== null &&
			(m.recordingExpiresAt === null || m.recordingExpiresAt.getTime() > nowMs),
	).length;
	const pendingRecordingCount = loaded.meetingRows.filter(
		(m) => m.recordingStatus === "pending",
	).length;

	const templateExistsGuard =
		source === "template"
			? sql` AND EXISTS (SELECT 1 FROM ${syllabus} WHERE ${syllabus.id} = ${targetSyllabus.id} AND ${syllabus.orgId} = ${orgId} AND ${syllabus.classId} IS NULL) AND (SELECT count(*) FROM ${syllabusModule} WHERE ${syllabusModule.orgId} = ${orgId} AND ${syllabusModule.syllabusId} = ${targetSyllabus.id}) = ${loaded.targetTree.modules.length}`
			: sql``;

	// Stmt 0a: lock class row + active enrollment/lesson counts + status breakdown + target syllabus lesson count.
	const stmt0a = db
		.update(classTable)
		.set({
			syllabusId: copy.id,
			sessionsTotal: plan.targetLessonCount,
			schedulingMode: sql`CASE WHEN ${classTable.status} = 'active' AND ${classTable.schedulingMode} = 'auto' AND ${classTable.schedule} = ${cls.schedule} AND ${classTable.startDate} = ${cls.startDate} AND ${classTable.sessionsTotal} = ${cls.sessionsTotal} AND ${classTable.syllabusId} IS ${cls.syllabusId} AND EXISTS (SELECT 1 FROM ${syllabus} WHERE ${syllabus.id} = ${copy.id} AND ${syllabus.classId} = ${classId} AND ${syllabus.orgId} = ${orgId}) AND NOT EXISTS (SELECT 1 FROM ${classSession} WHERE ${classSession.orgId} = ${orgId} AND ${classSession.classId} = ${classId}) AND NOT EXISTS (SELECT 1 FROM ${lesson} INNER JOIN ${enrollment} e_u ON e_u.id = ${lesson.enrollmentId} AND e_u.org_id = ${orgId} AND e_u.status = 'active' WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${classId} AND (${lesson.date} IS NULL OR trim(${lesson.date}) = '')) AND (SELECT count(*) FROM ${enrollment} WHERE ${enrollment.orgId} = ${orgId} AND ${enrollment.classId} = ${classId} AND ${enrollment.status} = 'active') = ${loaded.activeEnrollments.length} AND (SELECT count(*) FROM ${lesson} INNER JOIN ${enrollment} e_l ON e_l.id = ${lesson.enrollmentId} AND e_l.org_id = ${orgId} AND e_l.status = 'active' WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${classId}) = ${loaded.activeLessonRows.length} AND (SELECT count(*) FROM ${lesson} INNER JOIN ${enrollment} e_c ON e_c.id = ${lesson.enrollmentId} AND e_c.org_id = ${orgId} AND e_c.status = 'active' WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${classId} AND ${lesson.status} = 'completed') = ${countByStatus("completed")} AND (SELECT count(*) FROM ${lesson} INNER JOIN ${enrollment} e_a ON e_a.id = ${lesson.enrollmentId} AND e_a.org_id = ${orgId} AND e_a.status = 'active' WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${classId} AND ${lesson.status} = 'absent') = ${countByStatus("absent")} AND (SELECT count(*) FROM ${lesson} INNER JOIN ${enrollment} e_x ON e_x.id = ${lesson.enrollmentId} AND e_x.org_id = ${orgId} AND e_x.status = 'active' WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${classId} AND ${lesson.status} = 'cancelled') = ${countByStatus("cancelled")} AND (SELECT count(*) FROM ${lesson} INNER JOIN ${enrollment} e_h ON e_h.id = ${lesson.enrollmentId} AND e_h.org_id = ${orgId} AND e_h.status = 'active' WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${classId} AND ${lesson.status} = 'holiday') = ${countByStatus("holiday")} AND (SELECT count(*) FROM ${lesson} INNER JOIN ${enrollment} e_at ON e_at.id = ${lesson.enrollmentId} AND e_at.org_id = ${orgId} AND e_at.status = 'active' WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${classId} AND ${lesson.attendance} IS NOT NULL) = ${attendanceNotNullCount} AND (SELECT count(*) FROM ${lesson} INNER JOIN ${enrollment} e_nt ON e_nt.id = ${lesson.enrollmentId} AND e_nt.org_id = ${orgId} AND e_nt.status = 'active' WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${classId} AND ${lesson.attendanceNote} IS NOT NULL AND trim(${lesson.attendanceNote}) != '') = ${nonEmptyNoteCount} AND (SELECT count(*) FROM ${syllabusLesson} INNER JOIN ${syllabusModule} ON ${syllabusModule.id} = ${syllabusLesson.moduleId} WHERE ${syllabusLesson.orgId} = ${orgId} AND ${syllabusModule.orgId} = ${orgId} AND ${syllabusModule.syllabusId} = ${targetSyllabus.id}) = ${plan.targetLessonCount}${templateExistsGuard} THEN 'auto' ELSE NULL END`,
		})
		.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId)));

	// Stmt 0b: lock holidays, shifts, cancels, absence shifts, meetings, recordings, materials, assignments.
	const stmt0b = db
		.update(classTable)
		.set({
			schedulingMode: sql`CASE WHEN ((SELECT count(*) FROM ${organizationHoliday} WHERE ${organizationHoliday.orgId} = ${orgId} AND ${organizationHoliday.scope} = 'org') + (SELECT count(*) FROM ${organizationHoliday} INNER JOIN ${organizationHolidayClass} ON ${organizationHolidayClass.holidayId} = ${organizationHoliday.id} WHERE ${organizationHoliday.orgId} = ${orgId} AND ${organizationHolidayClass.classId} = ${classId})) = ${loaded.holidays.length} AND (SELECT count(*) FROM ${holidaySessionShift} WHERE ${holidaySessionShift.orgId} = ${orgId} AND ${holidaySessionShift.classId} = ${classId}) = ${loaded.holidayShifts.length} AND (SELECT count(*) FROM ${holidaySessionCancel} WHERE ${holidaySessionCancel.orgId} = ${orgId} AND ${holidaySessionCancel.classId} = ${classId}) = ${loaded.holidayCancels.length} AND (SELECT count(*) FROM ${attendanceAbsenceShift} INNER JOIN ${enrollment} e_as ON e_as.id = ${attendanceAbsenceShift.enrollmentId} AND e_as.org_id = ${orgId} AND e_as.status = 'active' WHERE ${attendanceAbsenceShift.orgId} = ${orgId} AND ${attendanceAbsenceShift.classId} = ${classId}) = ${loaded.absenceShiftRows.length} AND (SELECT count(*) FROM ${classSessionMeeting} WHERE ${classSessionMeeting.orgId} = ${orgId} AND ${classSessionMeeting.classId} = ${classId}) = ${loaded.meetingRows.length} AND (SELECT count(*) FROM ${classSessionMeeting} WHERE ${classSessionMeeting.orgId} = ${orgId} AND ${classSessionMeeting.classId} = ${classId} AND (trim(${classSessionMeeting.recordingUrl}) != '' OR ${classSessionMeeting.recordingStorageKey} IS NOT NULL OR ${classSessionMeeting.recordingStatus} = 'expired')) = ${preservedRecordingCount} AND (SELECT count(*) FROM ${classSessionMeeting} WHERE ${classSessionMeeting.orgId} = ${orgId} AND ${classSessionMeeting.classId} = ${classId} AND ${liveR2RecordingSql(nowMs)}) = ${liveR2Count} AND (SELECT count(*) FROM ${classSessionMeeting} WHERE ${classSessionMeeting.orgId} = ${orgId} AND ${classSessionMeeting.classId} = ${classId} AND ${classSessionMeeting.recordingStatus} = 'pending') = ${pendingRecordingCount} AND (SELECT count(*) FROM ${lessonMaterial} WHERE ${lessonMaterial.orgId} = ${orgId} AND ${lessonMaterial.classId} = ${classId}) = ${loaded.totalMaterialCount} AND (SELECT count(*) FROM ${classAssignment} WHERE ${classAssignment.orgId} = ${orgId} AND ${classAssignment.classId} = ${classId} AND ${classAssignment.sessionDate} IS NOT NULL) = ${loaded.totalAssignmentCount} THEN 'auto' ELSE NULL END`,
		})
		.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId)));

	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		stmt0a,
		stmt0b,
	];

	// Stmt 0c-1: exact active enrollment IDs.
	for (const idChunk of chunk(
		loaded.activeEnrollments.map((e) => e.id),
		CAS_ID_CHUNK,
	)) {
		statements.push(
			db
				.update(classTable)
				.set({
					schedulingMode: sql`CASE WHEN (SELECT count(*) FROM ${enrollment} WHERE ${enrollment.orgId} = ${orgId} AND ${enrollment.classId} = ${classId} AND ${enrollment.status} = 'active' AND ${enrollment.id} IN (${sql.join(
						idChunk.map((id) => sql`${id}`),
						sql`, `,
					)})) = ${idChunk.length} THEN 'auto' ELSE NULL END`,
				})
				.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId))),
		);
	}

	// Stmt 0c-2: active lesson row counts per date.
	const activeDateCounts = new Map<string, number>();
	for (const row of loaded.activeLessonRows) {
		if (!row.date) continue;
		activeDateCounts.set(row.date, (activeDateCounts.get(row.date) ?? 0) + 1);
	}
	for (const entryChunk of chunk(
		[...activeDateCounts.entries()],
		CAS_ID_CHUNK,
	)) {
		const dateParams = entryChunk.map(([date]) => sql`${date}`);
		const expectedSum = entryChunk.reduce((sum, [, count]) => sum + count, 0);
		statements.push(
			db
				.update(classTable)
				.set({
					schedulingMode: sql`CASE WHEN (SELECT count(*) FROM ${lesson} INNER JOIN ${enrollment} e_d ON e_d.id = ${lesson.enrollmentId} AND e_d.org_id = ${orgId} AND e_d.status = 'active' WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${classId} AND ${lesson.date} IN (${sql.join(
						dateParams,
						sql`, `,
					)})) = ${expectedSum} THEN 'auto' ELSE NULL END`,
				})
				.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId))),
		);
	}

	// Stmt 0c-3: exact target syllabus_lesson IDs.
	for (const idChunk of chunk(
		loaded.orderedTargetLessons.map((l) => l.id),
		CAS_ID_CHUNK,
	)) {
		statements.push(
			db
				.update(classTable)
				.set({
					schedulingMode: sql`CASE WHEN (SELECT count(*) FROM ${syllabusLesson} INNER JOIN ${syllabusModule} ON ${syllabusModule.id} = ${syllabusLesson.moduleId} WHERE ${syllabusLesson.orgId} = ${orgId} AND ${syllabusModule.orgId} = ${orgId} AND ${syllabusModule.syllabusId} = ${targetSyllabus.id} AND ${syllabusLesson.id} IN (${sql.join(
						idChunk.map((id) => sql`${id}`),
						sql`, `,
					)})) = ${idChunk.length} THEN 'auto' ELSE NULL END`,
				})
				.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId))),
		);
	}

	// Stmt 0c-4: safety guards on removed dates (chunk 15 keeps binds <= 87).
	for (const dateChunk of chunk(plan.allRemovedDates, CAS_REMOVE_DATE_CHUNK)) {
		const dateList = sql.join(
			dateChunk.map((d) => sql`${d}`),
			sql`, `,
		);
		statements.push(
			db
				.update(classTable)
				.set({
					schedulingMode: sql`CASE WHEN NOT EXISTS (SELECT 1 FROM ${lesson} INNER JOIN ${enrollment} e_r ON e_r.id = ${lesson.enrollmentId} AND e_r.org_id = ${orgId} AND e_r.status = 'active' WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${classId} AND ${lesson.date} IN (${dateList}) AND (${lesson.status} IN ('completed', 'absent') OR ${lesson.attendance} IS NOT NULL OR (${lesson.attendanceNote} IS NOT NULL AND trim(${lesson.attendanceNote}) != ''))) AND NOT EXISTS (SELECT 1 FROM ${attendanceAbsenceShift} INNER JOIN ${enrollment} e_as ON e_as.id = ${attendanceAbsenceShift.enrollmentId} AND e_as.org_id = ${orgId} AND e_as.status = 'active' WHERE ${attendanceAbsenceShift.orgId} = ${orgId} AND ${attendanceAbsenceShift.classId} = ${classId} AND (${attendanceAbsenceShift.originalDate} IN (${dateList}) OR ${attendanceAbsenceShift.makeupDate} IN (${dateList}))) AND NOT EXISTS (SELECT 1 FROM ${lessonMaterial} WHERE ${lessonMaterial.orgId} = ${orgId} AND ${lessonMaterial.classId} = ${classId} AND ${lessonMaterial.date} IN (${dateList})) AND NOT EXISTS (SELECT 1 FROM ${classAssignment} WHERE ${classAssignment.orgId} = ${orgId} AND ${classAssignment.classId} = ${classId} AND ${classAssignment.sessionDate} IN (${dateList})) THEN 'auto' ELSE NULL END`,
				})
				.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId))),
		);
	}

	// Stmt 0c-5: newly referenced holiday IDs still exist in org.
	const newHolidayIds = [
		...new Set([
			...plan.newHolidayShifts.map((s) => s.holidayId),
			...plan.newHolidayCancels.map((c) => c.holidayId),
		]),
	];
	for (const idChunk of chunk(newHolidayIds, CAS_ID_CHUNK)) {
		statements.push(
			db
				.update(classTable)
				.set({
					schedulingMode: sql`CASE WHEN (SELECT count(*) FROM ${organizationHoliday} WHERE ${organizationHoliday.orgId} = ${orgId} AND ${organizationHoliday.id} IN (${sql.join(
						idChunk.map((id) => sql`${id}`),
						sql`, `,
					)})) = ${idChunk.length} THEN 'auto' ELSE NULL END`,
				})
				.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId))),
		);
	}

	// Group 1: Syllabus updates.
	if (source === "template") {
		const previousStatuses = loaded.orderedCopyLessons.map((l) => l.status);
		const syncBatch = buildSyncBatch(db, {
			copyId: copy.id,
			template: targetSyllabus,
			...loaded.targetTree,
			previousStatuses,
			statusOverrides: plan.isZeroLessonClass
				? undefined
				: plan.syllabusLessonStatuses.map((s) =>
						s.nextStatus === "done" ? "done" : "upcoming",
					),
			orgId,
		});
		statements.push(...syncBatch.statements);
	} else {
		statements.push(
			db
				.update(syllabus)
				.set({ totalLessons: plan.targetLessonCount })
				.where(and(eq(syllabus.id, copy.id), eq(syllabus.orgId, orgId))),
		);
		if (!plan.isZeroLessonClass) {
			const toDone = plan.syllabusLessonStatuses
				.filter((s) => s.changed && s.nextStatus === "done")
				.map((s) => s.id);
			const toUpcoming = plan.syllabusLessonStatuses
				.filter((s) => s.changed && s.nextStatus === "upcoming")
				.map((s) => s.id);
			for (const idChunk of chunk(toDone, CAS_ID_CHUNK)) {
				statements.push(
					db
						.update(syllabusLesson)
						.set({ status: "done" })
						.where(
							and(
								eq(syllabusLesson.orgId, orgId),
								inArray(syllabusLesson.id, idChunk),
							),
						),
				);
			}
			for (const idChunk of chunk(toUpcoming, CAS_ID_CHUNK)) {
				statements.push(
					db
						.update(syllabusLesson)
						.set({ status: "upcoming" })
						.where(
							and(
								eq(syllabusLesson.orgId, orgId),
								inArray(syllabusLesson.id, idChunk),
							),
						),
				);
			}
		}
	}

	// Group 2: markPastCompleted updates (completed_at = sessionEndMs, attendance stays NULL, active enrollments only).
	for (const pc of plan.pastCompletions) {
		statements.push(
			db
				.update(lesson)
				.set({
					status: "completed",
					completedAt: new Date(pc.completedAtMs),
				})
				.where(
					and(
						eq(lesson.orgId, orgId),
						eq(lesson.classId, classId),
						eq(lesson.date, pc.date),
						eq(lesson.status, "upcoming"),
						isNull(lesson.attendance),
						sql`(${lesson.attendanceNote} IS NULL OR trim(${lesson.attendanceNote}) = '')`,
						sql`EXISTS (SELECT 1 FROM ${enrollment} e WHERE e.id = ${lesson.enrollmentId} AND e.org_id = ${orgId} AND e.status = 'active')`,
					),
				),
		);
	}

	// Group 3: Shrink (child metadata -> meetings -> lessons).
	for (const idChunk of chunk(plan.deletedHolidayShiftIds, DELETE_ID_CHUNK)) {
		statements.push(
			db
				.delete(holidaySessionShift)
				.where(
					and(
						eq(holidaySessionShift.orgId, orgId),
						eq(holidaySessionShift.classId, classId),
						inArray(holidaySessionShift.id, idChunk),
					),
				),
		);
	}
	for (const idChunk of chunk(plan.deletedHolidayCancelIds, DELETE_ID_CHUNK)) {
		statements.push(
			db
				.delete(holidaySessionCancel)
				.where(
					and(
						eq(holidaySessionCancel.orgId, orgId),
						eq(holidaySessionCancel.classId, classId),
						inArray(holidaySessionCancel.id, idChunk),
					),
				),
		);
	}
	for (const dateChunk of chunk(plan.meetingDatesToDelete, DELETE_DATE_CHUNK)) {
		statements.push(
			db
				.delete(classSessionMeeting)
				.where(
					and(
						eq(classSessionMeeting.orgId, orgId),
						eq(classSessionMeeting.classId, classId),
						inArray(classSessionMeeting.date, dateChunk),
						sql`trim(${classSessionMeeting.recordingUrl}) = '' AND ${classSessionMeeting.recordingStorageKey} IS NULL AND ${classSessionMeeting.recordingStatus} != 'expired'`,
					),
				),
		);
	}
	for (const dateChunk of chunk(
		plan.meetingDatesToClearJoin,
		DELETE_DATE_CHUNK,
	)) {
		statements.push(
			db
				.update(classSessionMeeting)
				.set({
					zoomMeetingId: null,
					zoomAccountId: null,
					scheduledStartMs: null,
					scheduledEndMs: null,
					joinUrl: "",
					recordingZoomTrashNextRetryAt: null,
					recordingStatus: sql`CASE WHEN ${classSessionMeeting.recordingStatus} = 'expired' THEN 'expired' ELSE ${classSessionMeeting.recordingStatus} END`,
				})
				.where(
					and(
						eq(classSessionMeeting.orgId, orgId),
						eq(classSessionMeeting.classId, classId),
						inArray(classSessionMeeting.date, dateChunk),
					),
				),
		);
	}
	for (const dateChunk of chunk(plan.allRemovedDates, DELETE_DATE_CHUNK)) {
		statements.push(
			db
				.delete(lesson)
				.where(
					and(
						eq(lesson.orgId, orgId),
						eq(lesson.classId, classId),
						inArray(lesson.date, dateChunk),
						sql`EXISTS (SELECT 1 FROM ${enrollment} e WHERE e.id = ${lesson.enrollmentId} AND e.org_id = ${orgId} AND e.status = 'active')`,
						sql`NOT EXISTS (SELECT 1 FROM ${attendanceAbsenceShift} aas WHERE aas.org_id = ${orgId} AND (aas.source_lesson_id = ${lesson.id} OR aas.makeup_lesson_id = ${lesson.id}))`,
					),
				),
		);
	}

	// Group 4: Grow (shifts, cancels, O(1)-in-students INSERT...SELECT per slot, material moves).
	for (const shiftChunk of chunk(plan.newHolidayShifts, SHIFT_INSERT_CHUNK)) {
		statements.push(
			db.insert(holidaySessionShift).values(
				shiftChunk.map((shift) => ({
					id: crypto.randomUUID(),
					orgId,
					holidayId: shift.holidayId,
					classId,
					originalDate: shift.originalDate,
					makeupDate: shift.makeupDate,
				})),
			),
		);
	}
	for (const cancelChunk of chunk(
		plan.newHolidayCancels,
		CANCEL_INSERT_CHUNK,
	)) {
		statements.push(
			db.insert(holidaySessionCancel).values(
				cancelChunk.map((cancel) => ({
					id: crypto.randomUUID(),
					orgId,
					holidayId: cancel.holidayId,
					classId,
					date: cancel.date,
				})),
			),
		);
	}
	for (const slot of plan.addedSlots) {
		statements.push(
			db.insert(lesson).select(
				db
					.select({
						id: sql<string>`'syn-' || lower(hex(randomblob(12)))`.as("id"),
						orgId: sql<string>`${orgId}`.as("org_id"),
						classId: sql<string>`${classId}`.as("class_id"),
						enrollmentId: enrollment.id,
						day: sql<number>`${slot.day}`.as("day"),
						time: sql<string>`${slot.time}`.as("time"),
						dur: sql<number>`${slot.dur}`.as("dur"),
						date: sql<string>`${slot.date}`.as("date"),
						type: sql<string>`'1:1'`.as("type"),
						status: sql<string>`${slot.status}`.as("status"),
						attendance: sql`null`.as("attendance"),
						attendanceNote: sql`null`.as("attendance_note"),
						completedAt: sql`null`.as("completed_at"),
						topic: sql<string>`''`.as("topic"),
						zoom: sql<string>`${slot.joinUrl}`.as("zoom"),
						createdAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`.as(
							"created_at",
						),
					})
					.from(enrollment)
					.where(
						and(
							eq(enrollment.orgId, orgId),
							eq(enrollment.classId, classId),
							eq(enrollment.status, "active"),
							sql`EXISTS (SELECT 1 FROM ${lesson} l_any WHERE l_any.org_id = ${orgId} AND l_any.enrollment_id = ${enrollment.id})`,
							sql`NOT EXISTS (SELECT 1 FROM ${lesson} l_dup WHERE l_dup.org_id = ${orgId} AND l_dup.enrollment_id = ${enrollment.id} AND l_dup.date = ${slot.date})`,
							sql`NOT EXISTS (SELECT 1 FROM ${lesson} l_prior INNER JOIN ${enrollment} e_rem ON e_rem.id = l_prior.enrollment_id WHERE l_prior.org_id = ${orgId} AND l_prior.class_id = ${classId} AND l_prior.date = ${slot.date} AND e_rem.org_id = ${orgId} AND e_rem.class_id = ${classId} AND e_rem.student_id = ${enrollment.studentId} AND e_rem.status = 'removed')`,
						),
					),
			),
		);
	}
	for (const shift of plan.newHolidayShifts) {
		statements.push(
			db.delete(lessonMaterial).where(
				and(
					eq(lessonMaterial.orgId, orgId),
					eq(lessonMaterial.classId, classId),
					eq(lessonMaterial.date, shift.makeupDate),
					inArray(
						lessonMaterial.materialId,
						db
							.select({ mid: lessonMaterial.materialId })
							.from(lessonMaterial)
							.where(
								and(
									eq(lessonMaterial.orgId, orgId),
									eq(lessonMaterial.classId, classId),
									eq(lessonMaterial.date, shift.originalDate),
								),
							),
					),
				),
			),
			db
				.update(lessonMaterial)
				.set({ date: shift.makeupDate })
				.where(
					and(
						eq(lessonMaterial.orgId, orgId),
						eq(lessonMaterial.classId, classId),
						eq(lessonMaterial.date, shift.originalDate),
					),
				),
			db
				.update(classAssignment)
				.set({ sessionDate: shift.makeupDate })
				.where(
					and(
						eq(classAssignment.orgId, orgId),
						eq(classAssignment.classId, classId),
						eq(classAssignment.sessionDate, shift.originalDate),
					),
				),
		);
	}

	// Group 5: Sync session_package.total in 1 statement (5 binds).
	statements.push(
		db
			.update(sessionPackage)
			.set({
				total: sql`(SELECT count(*) FROM ${lesson} WHERE ${lesson.orgId} = ${orgId} AND ${lesson.enrollmentId} = ${sessionPackage.enrollmentId} AND ${lesson.status} != 'holiday' AND NOT (${lesson.status} = 'absent' AND COALESCE(${lesson.attendance}, '') = 'excused_shift'))`,
			})
			.where(
				and(
					eq(sessionPackage.orgId, orgId),
					inArray(
						sessionPackage.enrollmentId,
						db
							.select({ id: enrollment.id })
							.from(enrollment)
							.where(
								and(
									eq(enrollment.orgId, orgId),
									eq(enrollment.classId, classId),
									eq(enrollment.status, "active"),
								),
							),
					),
					sql`EXISTS (SELECT 1 FROM ${lesson} l_has WHERE l_has.org_id = ${orgId} AND l_has.enrollment_id = ${sessionPackage.enrollmentId})`,
				),
			),
	);

	return statements;
}

export async function handleCurriculumSessionSync(
	c: SyllabusContext,
	deps: ZoomRouteDeps,
	input: HandleCurriculumSessionSyncInput,
) {
	const ctx = c.get("kernelCtx");
	if (!ctx) return c.json({ error: "unauthorized" }, 401);
	if (!canManageInKernel(ctx.role)) {
		return c.json(
			{
				error:
					"Chỉ giáo viên phụ trách hoặc quản trị viên mới có quyền đồng bộ buổi học của lớp.",
				reason: "forbidden",
				code: CURRICULUM_SESSION_SYNC_ERROR_CODES.FORBIDDEN,
			},
			403,
		);
	}

	const classId = c.req.param("id");
	if (classId === undefined) return c.json({ error: "class not found" }, 404);
	const db = deps.getDb();

	const cls = await findClassForSync(db, classId, ctx.orgId);
	if (!cls) return c.json({ error: "class not found" }, 404);

	const copy = await findClassCurriculum(db, classId, ctx.orgId);
	if (!copy) {
		return c.json(
			{
				error: "Lớp chưa có giáo trình để đồng bộ.",
				reason: "curriculum-not-found",
				code: CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_NOT_FOUND,
			},
			409,
		);
	}

	let targetSyllabus = copy;
	if (input.source === "template") {
		if (input.templateId !== undefined) {
			const tpl = await findTemplate(db, input.templateId, ctx.orgId);
			if (!tpl) return c.json({ error: "syllabus not found" }, 404);
			targetSyllabus = tpl;
		} else {
			if (!copy.sourceTemplateId) {
				return c.json(
					{
						error:
							"Template gốc đã bị xóa. Vui lòng chọn một template khác để đồng bộ.",
						reason: "source-template-missing",
						code: CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_SOURCE_TEMPLATE_MISSING,
					},
					422,
				);
			}
			const tpl = await findTemplate(db, copy.sourceTemplateId, ctx.orgId);
			if (!tpl) {
				return c.json(
					{
						error:
							"Template gốc đã bị xóa. Vui lòng chọn một template khác để đồng bộ.",
						reason: "source-template-missing",
						code: CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_SOURCE_TEMPLATE_MISSING,
					},
					422,
				);
			}
			targetSyllabus = tpl;
		}
	}

	if (cls.status !== "active") {
		return c.json(
			{
				error: "Lớp đang tạm dừng — mở lại lớp trước khi đồng bộ buổi học.",
				reason: "CLASS_PAUSED",
				code: CURRICULUM_SESSION_SYNC_ERROR_CODES.CLASS_PAUSED,
			},
			409,
		);
	}
	if (cls.schedulingMode === "manual") {
		return c.json(
			{
				error:
					"Lớp đang dùng lịch buổi học thủ công nên không thể tự động đồng bộ buổi học theo giáo trình.",
				reason: "manual-class-not-supported",
				code: CURRICULUM_SESSION_SYNC_ERROR_CODES.MANUAL_CLASS_NOT_SUPPORTED,
			},
			409,
		);
	}

	const now = deps.now ? deps.now() : new Date();
	const nowMs = now.getTime();
	const todayVN = vietnamTodayISO(now);

	const loaded = await loadSyncState({
		db,
		orgId: ctx.orgId,
		classId,
		cls,
		copy,
		targetSyllabus,
		source: input.source,
		markPastCompleted: input.markPastCompleted,
		nowMs,
		todayVN,
	});

	if (loaded.manualSessionCount > 0) {
		return c.json(
			{
				error:
					"Lớp đang dùng lịch buổi học thủ công nên không thể tự động đồng bộ buổi học theo giáo trình.",
				reason: "manual-class-not-supported",
				code: CURRICULUM_SESSION_SYNC_ERROR_CODES.MANUAL_CLASS_NOT_SUPPORTED,
			},
			409,
		);
	}

	if (input.source === "template") {
		if (
			loaded.targetTree.modules.length +
				loaded.targetTree.lessons.length +
				loaded.targetTree.links.length >
			MAX_IMPORT_NODES
		) {
			return c.json(
				{
					error: "Template quá lớn để đồng bộ.",
					reason: "template-too-large",
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_TEMPLATE_TOO_LARGE,
				},
				422,
			);
		}
		const missingMaterial = await findMissingMaterial(
			db,
			ctx.orgId,
			loaded.targetTree.links,
		);
		if (missingMaterial !== undefined) {
			return c.json(
				{
					error: "material-not-found",
					materialId: missingMaterial,
					reason: "material-not-found",
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_MATERIAL_NOT_FOUND,
				},
				422,
			);
		}
	}

	const planned = planCurriculumSessionSync(loaded.planInput);
	if (!planned.ok) {
		return failResponseForPlan(c, planned);
	}
	const plan = planned.plan;
	const freshSyncHash = await computeHashFromLoaded(loaded, plan, {
		classId,
		classStatus: cls.status,
		schedulingMode: cls.schedulingMode,
		schedule: cls.schedule,
		startDate: cls.startDate,
		sessionsTotal: cls.sessionsTotal,
		source: input.source,
		targetSyllabusId: targetSyllabus.id,
		copySyllabusId: copy.id,
		markPastCompleted: input.markPastCompleted,
	});

	if (input.mode === "preview") {
		const response: SyncClassSessionsPreviewResponse = {
			ok: true,
			mode: "preview",
			markPastCompleted: input.markPastCompleted,
			todayVN,
			cutoffAtISO: now.toISOString(),
			syncHash: freshSyncHash,
			preview: buildPreviewSummary(loaded, plan, {
				source: input.source,
				targetSyllabusId: targetSyllabus.id,
				targetSyllabusName: targetSyllabus.name,
				beforeSessionsTotal: cls.sessionsTotal,
			}),
		};
		return c.json(response, 200);
	}

	if (input.syncHash !== freshSyncHash) {
		return c.json(
			{
				error:
					"Dữ liệu buổi học hoặc giáo trình của lớp vừa thay đổi. Vui lòng tải lại xem trước trước khi xác nhận.",
				reason: "sync-hash-mismatch",
				code: CURRICULUM_SESSION_SYNC_ERROR_CODES.SYNC_HASH_MISMATCH,
			},
			409,
		);
	}

	const markedCompletedLessonCount = plan.pastCompletions.reduce(
		(sum, pc) => sum + pc.lessonIds.length,
		0,
	);
	const addedTeachingCount = plan.addedSlots.filter(
		(s) => s.status !== "holiday",
	).length;
	const applyStats = {
		applied: !plan.isNoOp,
		sessionsTotal: plan.targetLessonCount,
		markedCompletedLessonCount,
		addedTeachingCount,
		trimmedTeachingCount: plan.trimmedTeachingDates.length,
		preservedRecordingDates: plan.preservedRecordingDates,
		updatedPackageCount: plan.packageImpact.items.filter(
			(item) => item.beforeTotal !== item.afterTotal,
		).length,
	};

	if (plan.isNoOp) {
		await input.backfillStuckEnrollments(db, ctx.orgId, classId);
		if (input.source === "template") {
			const response: SyncCurriculumResponse = {
				ok: true,
				id: copy.id,
				sessionSync: applyStats,
			};
			return c.json(response, 200);
		}
		const response: SyncClassSessionsApplyResponse = {
			ok: true,
			mode: "apply",
			...applyStats,
		};
		return c.json(response, 200);
	}

	const statements = buildAtomicBatch({
		db,
		orgId: ctx.orgId,
		classId,
		cls,
		copy,
		targetSyllabus,
		source: input.source,
		loaded,
		plan,
		nowMs,
	});

	try {
		await db.batch(statements);
	} catch (err: unknown) {
		if (!isRollbackableConstraintError(err)) {
			throw err;
		}
		const message = err instanceof Error ? err.message : String(err);
		if (
			/FOREIGN KEY/i.test(message) &&
			input.source === "template" &&
			loaded.targetTree.links.length > 0
		) {
			const missing = await findMissingMaterial(
				db,
				ctx.orgId,
				loaded.targetTree.links,
			);
			if (missing !== undefined) {
				return c.json(
					{
						error: "material-not-found",
						materialId: missing,
						reason: "material-not-found",
						code: CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_MATERIAL_NOT_FOUND,
					},
					422,
				);
			}
		}

		const latestCls = await findClassForSync(db, classId, ctx.orgId);
		if (!latestCls) return c.json({ error: "class not found" }, 404);
		const latestCopy = await findClassCurriculum(db, classId, ctx.orgId);
		if (!latestCopy || latestCopy.id !== copy.id) {
			return c.json(
				{
					error: "Lớp chưa có giáo trình để đồng bộ.",
					reason: "curriculum-not-found",
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_NOT_FOUND,
				},
				409,
			);
		}
		let latestTarget = latestCopy;
		if (input.source === "template") {
			const afterTpl = await findTemplate(db, targetSyllabus.id, ctx.orgId);
			if (!afterTpl) {
				if (input.templateId !== undefined) {
					return c.json({ error: "syllabus not found" }, 404);
				}
				return c.json(
					{
						error:
							"Template gốc đã bị xóa. Vui lòng chọn một template khác để đồng bộ.",
						reason: "source-template-missing",
						code: CURRICULUM_SESSION_SYNC_ERROR_CODES.CURRICULUM_SOURCE_TEMPLATE_MISSING,
					},
					422,
				);
			}
			latestTarget = afterTpl;
		}
		if (latestCls.status !== "active") {
			return c.json(
				{
					error: "Lớp đang tạm dừng — mở lại lớp trước khi đồng bộ buổi học.",
					reason: "CLASS_PAUSED",
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.CLASS_PAUSED,
				},
				409,
			);
		}
		if (latestCls.schedulingMode === "manual") {
			return c.json(
				{
					error:
						"Lớp đang dùng lịch buổi học thủ công nên không thể tự động đồng bộ buổi học theo giáo trình.",
					reason: "manual-class-not-supported",
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.MANUAL_CLASS_NOT_SUPPORTED,
				},
				409,
			);
		}

		const latestLoaded = await loadSyncState({
			db,
			orgId: ctx.orgId,
			classId,
			cls: latestCls,
			copy: latestCopy,
			targetSyllabus: latestTarget,
			source: input.source,
			markPastCompleted: input.markPastCompleted,
			nowMs,
			todayVN,
		});
		if (latestLoaded.manualSessionCount > 0) {
			return c.json(
				{
					error:
						"Lớp đang dùng lịch buổi học thủ công nên không thể tự động đồng bộ buổi học theo giáo trình.",
					reason: "manual-class-not-supported",
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.MANUAL_CLASS_NOT_SUPPORTED,
				},
				409,
			);
		}
		const latestPlan = planCurriculumSessionSync(latestLoaded.planInput);
		if (!latestPlan.ok) {
			return failResponseForPlan(c, latestPlan);
		}
		const latestHash = await computeHashFromLoaded(
			latestLoaded,
			latestPlan.plan,
			{
				classId,
				classStatus: latestCls.status,
				schedulingMode: latestCls.schedulingMode,
				schedule: latestCls.schedule,
				startDate: latestCls.startDate,
				sessionsTotal: latestCls.sessionsTotal,
				source: input.source,
				targetSyllabusId: latestTarget.id,
				copySyllabusId: latestCopy.id,
				markPastCompleted: input.markPastCompleted,
			},
		);
		if (latestHash !== input.syncHash) {
			return c.json(
				{
					error:
						"Dữ liệu buổi học hoặc giáo trình của lớp vừa thay đổi. Vui lòng tải lại xem trước trước khi xác nhận.",
					reason: "sync-hash-mismatch",
					code: CURRICULUM_SESSION_SYNC_ERROR_CODES.SYNC_HASH_MISMATCH,
				},
				409,
			);
		}
		return c.json(
			{
				error:
					"Trạng thái buổi học của lớp vừa thay đổi. Vui lòng tải lại xem trước trước khi xác nhận.",
				reason: "class-state-changed",
				code: CURRICULUM_SESSION_SYNC_ERROR_CODES.CLASS_STATE_CHANGED,
			},
			409,
		);
	}

	// Post-commit best-effort Zoom Cloud sync (never deletes R2 objects).
	if (
		plan.zoomDeletedMeetings.length > 0 ||
		plan.zoomUpdatedMeetings.length > 0
	) {
		const zoomSyncPlan: ZoomRescheduleSyncPlan = {
			movedMeetings: plan.zoomUpdatedMeetings,
			deletedZoomMeetingIds: plan.zoomDeletedMeetings,
		};
		await runZoomSyncTask(deps, () =>
			syncZoomMeetingsAfterReschedule(zoomDepsFrom(deps), {
				orgId: ctx.orgId,
				classId,
				className: cls.name,
				plan: zoomSyncPlan,
			}),
		);
	}

	const clsAfter = await findClassForSync(db, classId, ctx.orgId);
	if (clsAfter?.status === "active" && plan.targetLessonCount > 0) {
		await input.backfillStuckEnrollments(db, ctx.orgId, classId);
	}

	if (input.source === "template") {
		const response: SyncCurriculumResponse = {
			ok: true,
			id: copy.id,
			sessionSync: applyStats,
		};
		return c.json(response, 200);
	}
	const response: SyncClassSessionsApplyResponse = {
		ok: true,
		mode: "apply",
		...applyStats,
	};
	return c.json(response, 200);
}
