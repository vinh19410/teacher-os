import { planAbsenceMakeupSlot } from "@teacher-os/api/absence-shift";
import {
	CLASS_ERROR_CODES,
	HOLIDAY_ERROR_CODES,
	type HolidayDraft,
	type HolidayMode,
	type HolidayPreview,
	holidayApplySchema,
	holidayDraftSchema,
	RECORDING_ERROR_CODES,
} from "@teacher-os/api/contracts";
import {
	type PlannedCancellation,
	type PlannedShift,
	planHolidayShift,
} from "@teacher-os/api/holiday-plan";
import { addDaysISO, vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { classTable } from "@teacher-os/db/schema/class";
import { classAssignment } from "@teacher-os/db/schema/class-assignment";
import { classSessionMeeting } from "@teacher-os/db/schema/class-session-meeting";
import { enrollment } from "@teacher-os/db/schema/enrollment";
import { attendanceAbsenceShift, lesson } from "@teacher-os/db/schema/lesson";
import { lessonMaterial } from "@teacher-os/db/schema/material";
import { notif } from "@teacher-os/db/schema/notif";
import {
	holidaySessionCancel,
	holidaySessionShift,
	organizationHoliday,
	organizationHolidayClass,
} from "@teacher-os/db/schema/organization-holiday";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { type Context, Hono } from "hono";
import type { z } from "zod";
import type { AppDeps, Db, KernelCtx } from "../app";
import {
	emitNotifications,
	notificationDepsFrom,
} from "../lib/notifications/emit";
import { holidayCreatedEvents } from "../lib/notifications/templates";
import {
	deleteRecordingObjectBestEffort,
	deleteZoomMeetingBestEffort,
	hasLiveR2Recording,
	liveR2RecordingSql,
	nonLiveR2RecordingSql,
	syncZoomOnSessionEdit,
} from "../lib/zoom/session-zoom-service";
import { runZoomSyncTask, zoomDepsFrom } from "./zoom-meeting";

/** Chia nhỏ inArray theo ngưỡng 50 để tránh trần bind parameter của D1 (#366 RT-F2). */
const D1_IN_ARRAY_CHUNK = 50;

/** Trần số câu lệnh trong một batch apply (I5) — vượt thì 422, không cắt âm thầm. */
const MAX_APPLY_STATEMENTS = 500;

type Env = { Variables: { kernelCtx: KernelCtx } };
type HolidayContext = Context<Env>;

interface ApplicableClass {
	id: string;
	name: string;
	schedule: string;
	schedulingMode: string;
}

interface PlanClassLessonRow {
	id: string;
	classId: string;
	date: string | null;
	day: number;
	time: string;
	dur: number;
	status: string;
	enrollmentId: string;
	zoom: string;
}

interface PersonalMakeupMove {
	shiftId: string;
	classId: string;
	enrollmentId: string;
	lessonId: string;
	oldDate: string;
	newDate: string;
	newDay: number;
	newTime: string;
	newDur: number;
	zoom: string;
	oldDateHasOtherActive: boolean;
}

/** dd/MM HH:mm theo giờ VN — Workers chạy UTC, getter local lệch ngày
 * trước 07:00 Asia/Ho_Chi_Minh (giống formatDayMonth của activation). */
function formatNotifTime(date: Date): string {
	return new Intl.DateTimeFormat("en-GB", {
		timeZone: "Asia/Ho_Chi_Minh",
		day: "2-digit",
		month: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	}).format(date);
}

/** Hash ổn định của danh sách shift/cancellation (I7 + TOS-13) — preview trả, apply gửi lại. */
async function planHashOf(
	mode: HolidayMode,
	shifts: PlannedShift[],
	cancellations: PlannedCancellation[],
	personalMakeupMoves: readonly PersonalMakeupMove[] = [],
): Promise<string> {
	const basePayload =
		mode === "cancel"
			? `cancel\n${cancellations
					.map((c) => `${c.classId}|${c.date}|${c.enrollmentIds.length}`)
					.join("\n")}`
			: shifts
					.map(
						(shift) =>
							`${shift.classId}|${shift.originalDate}|${shift.makeupDate}|${shift.enrollmentIds.length}`,
					)
					.join("\n");
	const absPayload =
		personalMakeupMoves.length > 0
			? `\nabs:${[...personalMakeupMoves]
					.sort((a, b) => a.lessonId.localeCompare(b.lessonId))
					.map((m) => `${m.shiftId}|${m.lessonId}|${m.oldDate}|${m.newDate}`)
					.join("\n")}`
			: "";
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(`${basePayload}${absPayload}`),
	);
	return [...new Uint8Array(digest)]
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");
}

/** Lớp áp dụng (loader bước 1): scope org → mọi lớp active; scope classes →
 * đúng các `classIds` thuộc org (lớp lạ/lệch org → 404, NFR-005; lớp tạm dừng → 409 CLASS_PAUSED). */
async function loadApplicableClasses(
	db: Db,
	orgId: string,
	draft: HolidayDraft,
): Promise<ApplicableClass[] | "class-not-found" | "class-paused"> {
	if (draft.scope === "org") {
		return db
			.select({
				id: classTable.id,
				name: classTable.name,
				schedule: classTable.schedule,
				schedulingMode: classTable.schedulingMode,
			})
			.from(classTable)
			.where(and(eq(classTable.orgId, orgId), eq(classTable.status, "active")));
	}
	const wanted = [...new Set(draft.classIds)];
	const found: Array<ApplicableClass & { status: string }> = [];
	for (let i = 0; i < wanted.length; i += D1_IN_ARRAY_CHUNK) {
		const slice = wanted.slice(i, i + D1_IN_ARRAY_CHUNK);
		const rows = await db
			.select({
				id: classTable.id,
				name: classTable.name,
				schedule: classTable.schedule,
				schedulingMode: classTable.schedulingMode,
				status: classTable.status,
			})
			.from(classTable)
			.where(and(eq(classTable.orgId, orgId), inArray(classTable.id, slice)));
		found.push(...rows);
	}
	if (found.length !== wanted.length) return "class-not-found";
	if (found.some((row) => row.status !== "active")) return "class-paused";
	return found.map(({ id, name, schedule, schedulingMode }) => ({
		id,
		name,
		schedule,
		schedulingMode,
	}));
}

const activeEnrollmentLessonSql = sql`EXISTS (SELECT 1 FROM ${enrollment} e WHERE e.id = ${lesson.enrollmentId} AND e.status = 'active')`;
const notAbsenceMakeupSql = sql`NOT EXISTS (SELECT 1 FROM ${attendanceAbsenceShift} aas WHERE aas.org_id = ${lesson.orgId} AND aas.makeup_lesson_id = ${lesson.id})`;

async function loadAbsenceShiftsByClassIds(
	db: Db,
	orgId: string,
	classIds: string[],
) {
	const shifts: Array<{
		id: string;
		classId: string;
		enrollmentId: string;
		makeupLessonId: string;
		originalDate: string;
		makeupDate: string;
	}> = [];
	for (let i = 0; i < classIds.length; i += D1_IN_ARRAY_CHUNK) {
		const slice = classIds.slice(i, i + D1_IN_ARRAY_CHUNK);
		const chunk = await db
			.select({
				id: attendanceAbsenceShift.id,
				classId: attendanceAbsenceShift.classId,
				enrollmentId: attendanceAbsenceShift.enrollmentId,
				makeupLessonId: attendanceAbsenceShift.makeupLessonId,
				originalDate: attendanceAbsenceShift.originalDate,
				makeupDate: attendanceAbsenceShift.makeupDate,
			})
			.from(attendanceAbsenceShift)
			.where(
				and(
					eq(attendanceAbsenceShift.orgId, orgId),
					inArray(attendanceAbsenceShift.classId, slice),
				),
			);
		shifts.push(...chunk);
	}
	return shifts;
}

/** Lesson của các lớp (loader bước 2) — chỉ cột planner cần, chunk 50. */
async function loadClassLessons(
	db: Db,
	orgId: string,
	classIds: string[],
): Promise<PlanClassLessonRow[]> {
	const rows: PlanClassLessonRow[] = [];
	for (let i = 0; i < classIds.length; i += D1_IN_ARRAY_CHUNK) {
		const slice = classIds.slice(i, i + D1_IN_ARRAY_CHUNK);
		const chunk = await db
			.select({
				id: lesson.id,
				classId: lesson.classId,
				date: lesson.date,
				day: lesson.day,
				time: lesson.time,
				dur: lesson.dur,
				status: lesson.status,
				enrollmentId: lesson.enrollmentId,
				zoom: lesson.zoom,
			})
			.from(lesson)
			.innerJoin(
				enrollment,
				and(
					eq(lesson.enrollmentId, enrollment.id),
					eq(enrollment.status, "active"),
				),
			)
			.where(and(eq(lesson.orgId, orgId), inArray(lesson.classId, slice)));
		rows.push(...chunk);
	}
	return rows;
}

/** Kỳ nghỉ hiện có giao với từng lớp (loader bước 3): scope org hiệu lực
 * với mọi lớp; scope classes chỉ với các lớp trong organization_holiday_class.
 * Trả classId → (date → tên kỳ nghỉ); duyệt theo createdAt ASC, id — kỳ
 * khai báo trước thắng khi hai kỳ chồng ngày (red-team I2). */
export async function loadExistingHolidayDates(
	db: Db,
	orgId: string,
	classIds: string[],
): Promise<Map<string, Map<string, string>>> {
	const datesByClass = new Map<string, Map<string, string>>();
	if (classIds.length === 0) return datesByClass;
	const orgHolidays = await db
		.select({
			id: organizationHoliday.id,
			name: organizationHoliday.name,
			fromDate: organizationHoliday.fromDate,
			toDate: organizationHoliday.toDate,
			scope: organizationHoliday.scope,
		})
		.from(organizationHoliday)
		.where(eq(organizationHoliday.orgId, orgId))
		.orderBy(asc(organizationHoliday.createdAt), asc(organizationHoliday.id));
	if (orgHolidays.length === 0) return datesByClass;
	const holidayIds = orgHolidays.map((row) => row.id);
	const scopedRows: Array<{ holidayId: string; classId: string }> = [];
	for (let i = 0; i < holidayIds.length; i += D1_IN_ARRAY_CHUNK) {
		const slice = holidayIds.slice(i, i + D1_IN_ARRAY_CHUNK);
		const chunk = await db
			.select({
				holidayId: organizationHolidayClass.holidayId,
				classId: organizationHolidayClass.classId,
			})
			.from(organizationHolidayClass)
			.where(inArray(organizationHolidayClass.holidayId, slice));
		scopedRows.push(...chunk);
	}
	const scopedByHoliday = new Map<string, string[]>();
	for (const row of scopedRows) {
		const list = scopedByHoliday.get(row.holidayId);
		if (list) list.push(row.classId);
		else scopedByHoliday.set(row.holidayId, [row.classId]);
	}
	const addDate = (classId: string, date: string, name: string) => {
		let byDate = datesByClass.get(classId);
		if (!byDate) {
			byDate = new Map<string, string>();
			datesByClass.set(classId, byDate);
		}
		if (!byDate.has(date)) byDate.set(date, name);
	};
	const classIdSet = new Set(classIds);
	for (const holiday of orgHolidays) {
		const targets =
			holiday.scope === "org"
				? classIds
				: (scopedByHoliday.get(holiday.id) ?? []).filter((classId) =>
						classIdSet.has(classId),
					);
		for (let d = holiday.fromDate; d <= holiday.toDate; d = addDaysISO(d, 1)) {
			for (const classId of targets) addDate(classId, d, holiday.name);
		}
	}
	return datesByClass;
}

/** Loader + planner chung cho preview và apply (D7) — apply luôn gọi lại từ
 * DB, không tin bảng preview của client. `shifts` giữ enrollmentIds để
 * guard batch đếm chính xác; response map bỏ chúng trước khi rời server. */
async function buildPlan(
	db: Db,
	orgId: string,
	draft: HolidayDraft,
	now?: Date,
): Promise<
	| { ok: false; reason: "class-not-found" | "class-paused" | "no-makeup-slot" }
	| {
			ok: true;
			shifts: PlannedShift[];
			cancellations: PlannedCancellation[];
			personalMakeupMoves: PersonalMakeupMove[];
			preview: HolidayPreview;
	  }
> {
	const classes = await loadApplicableClasses(db, orgId, draft);
	if (classes === "class-not-found" || classes === "class-paused") {
		return { ok: false, reason: classes };
	}
	const classIds = classes.map((cls) => cls.id);
	const [lessons, absenceShifts, existingHolidayDates] = await Promise.all([
		classes.length > 0 ? loadClassLessons(db, orgId, classIds) : [],
		classes.length > 0 ? loadAbsenceShiftsByClassIds(db, orgId, classIds) : [],
		loadExistingHolidayDates(db, orgId, classIds),
	]);
	const absenceMakeupLessonIds = new Set(
		absenceShifts.map((s) => s.makeupLessonId),
	);
	const lessonsByClass = new Map<string, PlanClassLessonRow[]>();
	const lessonsByEnrollment = new Map<string, PlanClassLessonRow[]>();
	const lessonById = new Map<string, PlanClassLessonRow>();
	for (const row of lessons) {
		lessonById.set(row.id, row);
		const clsList = lessonsByClass.get(row.classId);
		if (clsList) clsList.push(row);
		else lessonsByClass.set(row.classId, [row]);
		const enrList = lessonsByEnrollment.get(row.enrollmentId);
		if (enrList) enrList.push(row);
		else lessonsByEnrollment.set(row.enrollmentId, [row]);
	}
	const todayISO = vietnamTodayISO(now);
	const planned = planHolidayShift({
		range: { fromDate: draft.fromDate, toDate: draft.toDate },
		classes: classes.map((cls) => ({
			id: cls.id,
			name: cls.name,
			schedule: cls.schedule,
			lessons: (lessonsByClass.get(cls.id) ?? []).map((row) => ({
				id: row.id,
				date: row.date,
				status: row.status,
				enrollmentId: row.enrollmentId,
				isAbsenceMakeup: absenceMakeupLessonIds.has(row.id),
			})),
		})),
		existingHolidayDates,
		todayISO,
		mode: draft.mode,
	});

	// #948: Dời in-place các buổi bù cá nhân (attendance_absence_shift) rơi vào
	// khoảng ngày nghỉ (áp dụng cho cả mode "shift" lẫn "cancel").
	const classById = new Map(classes.map((cls) => [cls.id, cls]));
	const extraDatesByEnrollment = new Map<string, Set<string>>();
	const extraDatesByClass = new Map<string, Set<string>>();
	for (const s of planned.shifts) {
		let classSet = extraDatesByClass.get(s.classId);
		if (!classSet) {
			classSet = new Set<string>();
			extraDatesByClass.set(s.classId, classSet);
		}
		classSet.add(s.makeupDate);
		for (const enrId of s.enrollmentIds) {
			let set = extraDatesByEnrollment.get(enrId);
			if (!set) {
				set = new Set<string>();
				extraDatesByEnrollment.set(enrId, set);
			}
			set.add(s.makeupDate);
		}
	}
	const personalMakeupMoves: PersonalMakeupMove[] = [];
	const sortedAbsenceShifts = [...absenceShifts].sort((a, b) =>
		`${a.classId}|${a.makeupDate}|${a.id}`.localeCompare(
			`${b.classId}|${b.makeupDate}|${b.id}`,
		),
	);
	for (const abShift of sortedAbsenceShifts) {
		const mkLesson = lessonById.get(abShift.makeupLessonId);
		if (mkLesson?.status !== "upcoming" || !mkLesson.date) {
			continue;
		}
		if (mkLesson.date < draft.fromDate || mkLesson.date > draft.toDate) {
			continue;
		}
		const cls = classById.get(mkLesson.classId);
		if (!cls) continue;

		const enrLessons = lessonsByEnrollment.get(mkLesson.enrollmentId) ?? [];
		const occupied = new Set<string>(
			enrLessons.map((r) => r.date).filter((d): d is string => Boolean(d)),
		);
		for (const extra of extraDatesByEnrollment.get(mkLesson.enrollmentId) ??
			[]) {
			occupied.add(extra);
		}
		for (const extra of extraDatesByClass.get(cls.id) ?? []) {
			occupied.add(extra);
		}
		const holidayDates = new Set<string>(
			existingHolidayDates.get(cls.id)?.keys() ?? [],
		);
		for (let d = draft.fromDate; d <= draft.toDate; d = addDaysISO(d, 1)) {
			holidayDates.add(d);
		}

		const nextSlot = planAbsenceMakeupSlot({
			classSchedule: cls.schedule,
			schedulingMode: cls.schedulingMode,
			sourceLesson: {
				date: mkLesson.date,
				day: mkLesson.day,
				time: mkLesson.time,
				dur: mkLesson.dur,
			},
			enrollmentLessonDates: [...occupied],
			holidayDates,
			todayISO,
		});
		if (!nextSlot) {
			return { ok: false, reason: "no-makeup-slot" };
		}

		let enrExtra = extraDatesByEnrollment.get(mkLesson.enrollmentId);
		if (!enrExtra) {
			enrExtra = new Set<string>();
			extraDatesByEnrollment.set(mkLesson.enrollmentId, enrExtra);
		}
		enrExtra.add(nextSlot.date);

		personalMakeupMoves.push({
			shiftId: abShift.id,
			classId: cls.id,
			enrollmentId: mkLesson.enrollmentId,
			lessonId: mkLesson.id,
			oldDate: mkLesson.date,
			newDate: nextSlot.date,
			newDay: nextSlot.day,
			newTime: nextSlot.time,
			newDur: nextSlot.dur,
			zoom: mkLesson.zoom,
			oldDateHasOtherActive: false,
		});
	}

	const movedPersonalLessonIds = new Set(
		personalMakeupMoves.map((m) => m.lessonId),
	);
	const holidayAffectedOldDates = new Set(
		draft.mode === "cancel"
			? planned.cancellations.map((c) => `${c.classId}|${c.date}`)
			: planned.shifts.map((s) => `${s.classId}|${s.originalDate}`),
	);
	for (const move of personalMakeupMoves) {
		const key = `${move.classId}|${move.oldDate}`;
		move.oldDateHasOtherActive = (lessonsByClass.get(move.classId) ?? []).some(
			(r) => {
				if (r.date !== move.oldDate) return false;
				if (r.status === "cancelled" || r.status === "holiday") return false;
				if (movedPersonalLessonIds.has(r.id)) return false;
				if (r.status === "upcoming" && holidayAffectedOldDates.has(key)) {
					return false;
				}
				return true;
			},
		);
	}

	const affectedClassIds = new Set([
		...planned.shifts.map((s) => s.classId),
		...planned.cancellations.map((c) => c.classId),
		...personalMakeupMoves.map((m) => m.classId),
	]);
	return {
		ok: true,
		shifts: planned.shifts,
		cancellations: planned.cancellations,
		personalMakeupMoves,
		preview: {
			shifts: planned.shifts.map(({ enrollmentIds, ...shift }) => {
				void enrollmentIds;
				return shift;
			}),
			cancellations: planned.cancellations.map(
				({ enrollmentIds, ...cancel }) => {
					void enrollmentIds;
					return cancel;
				},
			),
			keptCompleted: planned.keptCompleted,
			unsupported: planned.unsupported,
			affectedClassCount: affectedClassIds.size,
			planHash: await planHashOf(
				draft.mode,
				planned.shifts,
				planned.cancellations,
				personalMakeupMoves,
			),
		},
	};
}

/** Áp dụng một shift trong batch (D7 + red-team C1): guard INSERT-CASE biến
 * `originalDate` thành NULL khi trạng thái lệch (buổi vừa bị điểm danh /
 * ngày bù đã có dòng / makeup đã bị chiếm) — cột NOT NULL làm TOÀN batch
 * rollback, vì D1 không rollback UPDATE-khớp-0-dòng. Buổi bù sinh bằng một
 * câu INSERT…SELECT từ các dòng `holiday` vừa tạo (~5 câu/shift, I5). */
function shiftStatements(
	db: Db,
	orgId: string,
	holidayId: string,
	shift: PlannedShift,
	nowMs: number,
) {
	const guard = sql`CASE WHEN (SELECT count(*) FROM ${lesson} WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${shift.classId} AND ${lesson.date} = ${shift.originalDate} AND ${lesson.status} = 'upcoming' AND ${activeEnrollmentLessonSql}) = ${shift.enrollmentIds.length} AND (SELECT count(*) FROM ${lesson} WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${shift.classId} AND ${lesson.date} = ${shift.makeupDate} AND ${activeEnrollmentLessonSql}) = 0 AND (SELECT count(*) FROM ${holidaySessionShift} WHERE ${holidaySessionShift.classId} = ${shift.classId} AND ${holidaySessionShift.makeupDate} = ${shift.makeupDate}) = 0 AND EXISTS (SELECT 1 FROM ${classTable} WHERE ${classTable.id} = ${shift.classId} AND ${classTable.orgId} = ${orgId} AND ${classTable.status} = 'active') AND NOT EXISTS (SELECT 1 FROM ${classSessionMeeting} WHERE ${classSessionMeeting.orgId} = ${orgId} AND ${classSessionMeeting.classId} = ${shift.classId} AND ${classSessionMeeting.date} = ${shift.makeupDate} AND ${liveR2RecordingSql(nowMs)}) THEN ${shift.originalDate} ELSE NULL END`;
	const stmts = [
		db.insert(holidaySessionShift).values({
			id: crypto.randomUUID(),
			orgId,
			holidayId,
			classId: shift.classId,
			originalDate: guard,
			makeupDate: shift.makeupDate,
		}),
		db
			.update(lesson)
			.set({ status: "holiday" })
			.where(
				and(
					eq(lesson.orgId, orgId),
					eq(lesson.classId, shift.classId),
					eq(lesson.date, shift.originalDate),
					eq(lesson.status, "upcoming"),
					activeEnrollmentLessonSql,
				),
			),
		db.insert(lesson).select(
			db
				.select({
					id: sql<string>`'holmk-' || lower(hex(randomblob(12)))`.as("id"),
					orgId: lesson.orgId,
					classId: lesson.classId,
					enrollmentId: lesson.enrollmentId,
					day: sql<number>`${shift.weekday}`.as("day"),
					time: sql<string>`${shift.time}`.as("time"),
					dur: sql<number>`${shift.dur}`.as("dur"),
					date: sql<string>`${shift.makeupDate}`.as("date"),
					type: lesson.type,
					status: sql<string>`'upcoming'`.as("status"),
					attendance: sql`null`.as("attendance"),
					attendanceNote: sql`null`.as("attendance_note"),
					completedAt: sql`null`.as("completed_at"),
					topic: sql<string>`''`.as("topic"),
					zoom: lesson.zoom,
					createdAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`.as(
						"created_at",
					),
				})
				.from(lesson)
				.where(
					and(
						eq(lesson.orgId, orgId),
						eq(lesson.classId, shift.classId),
						eq(lesson.date, shift.originalDate),
						eq(lesson.status, "holiday"),
						activeEnrollmentLessonSql,
					),
				),
		),
		// #645: tài liệu gắn theo (classId, date) phải theo buổi sang ngày bù.
		// Dọn TRƯỚC khi dời các dòng trùng materialId (giữ bản sẽ bị move) để
		// UPDATE không đụng khoá chính (classId, date, materialId) — pattern
		// cleanup-trùng giống undo. KHÔNG xoá các dòng khác ở makeupDate: từ
		// #658, ngày chỉ có buổi manual `class_session` là buổi thật nên
		// tài liệu ở đó không phải mồ côi (kém nữa cũng phải giữ để không
		// mất dữ liệu user khi shift trùng ngày makeup với buổi manual).
		db.delete(lessonMaterial).where(
			and(
				eq(lessonMaterial.orgId, orgId),
				eq(lessonMaterial.classId, shift.classId),
				eq(lessonMaterial.date, shift.makeupDate),
				inArray(
					lessonMaterial.materialId,
					db
						.select({ mid: lessonMaterial.materialId })
						.from(lessonMaterial)
						.where(
							and(
								eq(lessonMaterial.orgId, orgId),
								eq(lessonMaterial.classId, shift.classId),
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
					eq(lessonMaterial.classId, shift.classId),
					eq(lessonMaterial.date, shift.originalDate),
				),
			),
		db
			.update(classAssignment)
			.set({ sessionDate: shift.makeupDate })
			.where(
				and(
					eq(classAssignment.orgId, orgId),
					eq(classAssignment.classId, shift.classId),
					eq(classAssignment.sessionDate, shift.originalDate),
				),
			),
		db
			.delete(classSessionMeeting)
			.where(
				and(
					eq(classSessionMeeting.orgId, orgId),
					eq(classSessionMeeting.classId, shift.classId),
					eq(classSessionMeeting.date, shift.makeupDate),
					nonLiveR2RecordingSql(nowMs),
					sql`EXISTS (SELECT 1 FROM ${classSessionMeeting} src WHERE src.org_id = ${orgId} AND src.class_id = ${shift.classId} AND src.date = ${shift.originalDate})`,
				),
			)
			.returning({
				zoomMeetingId: classSessionMeeting.zoomMeetingId,
				zoomAccountId: classSessionMeeting.zoomAccountId,
				recordingStorageKey: classSessionMeeting.recordingStorageKey,
			}),
		db
			.update(classSessionMeeting)
			.set({ date: shift.makeupDate })
			.where(
				and(
					eq(classSessionMeeting.orgId, orgId),
					eq(classSessionMeeting.classId, shift.classId),
					eq(classSessionMeeting.date, shift.originalDate),
				),
			),
	] as const;
	return { stmts, deleteMeetingOffset: stmts.length - 2 };
}

/** Áp dụng một cancellation trong batch (TOS-13 D1): guard INSERT-CASE biến
 * `date` thành NULL khi trạng thái lệch (buổi vừa bị điểm danh hoặc ngày đó
 * đã có dòng trong `holiday_session_cancel`) — cột NOT NULL làm toàn batch
 * rollback. Sau đó UPDATE các dòng `upcoming` cùng ngày sang `cancelled`. */
function cancelStatements(
	db: Db,
	orgId: string,
	holidayId: string,
	cancellation: PlannedCancellation,
) {
	const guard = sql`CASE WHEN (SELECT count(*) FROM ${lesson} WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${cancellation.classId} AND ${lesson.date} = ${cancellation.date} AND ${lesson.status} = 'upcoming' AND ${activeEnrollmentLessonSql} AND ${notAbsenceMakeupSql}) = ${cancellation.enrollmentIds.length} AND (SELECT count(*) FROM ${lesson} WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${cancellation.classId} AND ${lesson.date} = ${cancellation.date} AND ${lesson.status} != 'upcoming' AND ${activeEnrollmentLessonSql} AND ${notAbsenceMakeupSql}) = 0 AND (SELECT count(*) FROM ${holidaySessionCancel} WHERE ${holidaySessionCancel.classId} = ${cancellation.classId} AND ${holidaySessionCancel.date} = ${cancellation.date}) = 0 AND EXISTS (SELECT 1 FROM ${classTable} WHERE ${classTable.id} = ${cancellation.classId} AND ${classTable.orgId} = ${orgId} AND ${classTable.status} = 'active') THEN ${cancellation.date} ELSE NULL END`;
	return [
		db.insert(holidaySessionCancel).values({
			id: crypto.randomUUID(),
			orgId,
			holidayId,
			classId: cancellation.classId,
			date: guard,
		}),
		db
			.update(lesson)
			.set({ status: "cancelled", zoom: "" })
			.where(
				and(
					eq(lesson.orgId, orgId),
					eq(lesson.classId, cancellation.classId),
					eq(lesson.date, cancellation.date),
					eq(lesson.status, "upcoming"),
					activeEnrollmentLessonSql,
					notAbsenceMakeupSql,
				),
			),
		db
			.update(classSessionMeeting)
			.set({
				zoomMeetingId: null,
				zoomAccountId: null,
				scheduledStartMs: null,
				scheduledEndMs: null,
				joinUrl: "",
				recordingZoomTrashNextRetryAt: null,
				recordingStatus: sql`CASE WHEN ${classSessionMeeting.recordingStorageKey} IS NOT NULL OR ${classSessionMeeting.recordingStatus} = 'expired' THEN ${classSessionMeeting.recordingStatus} WHEN ${classSessionMeeting.recordingUrl} != '' THEN 'ready' ELSE 'none' END`,
			})
			.where(
				and(
					eq(classSessionMeeting.orgId, orgId),
					eq(classSessionMeeting.classId, cancellation.classId),
					eq(classSessionMeeting.date, cancellation.date),
				),
			),
	];
}

async function loadMeetingsForClassDatePairs(
	db: Db,
	orgId: string,
	pairs: ReadonlyArray<{ classId: string; date: string }>,
) {
	const byKey = new Map<
		string,
		{
			zoomMeetingId: string | null;
			zoomAccountId: string | null;
			joinUrl: string;
			recordingStorageKey: string | null;
			recordingExpiresAt: Date | null;
		}
	>();
	if (pairs.length === 0) return byKey;
	const wantedKeys = new Set(pairs.map((p) => `${p.classId}|${p.date}`));
	const classIds = [...new Set(pairs.map((p) => p.classId))];
	for (let i = 0; i < classIds.length; i += D1_IN_ARRAY_CHUNK) {
		const slice = classIds.slice(i, i + D1_IN_ARRAY_CHUNK);
		const rows = await db
			.select({
				classId: classSessionMeeting.classId,
				date: classSessionMeeting.date,
				zoomMeetingId: classSessionMeeting.zoomMeetingId,
				zoomAccountId: classSessionMeeting.zoomAccountId,
				joinUrl: classSessionMeeting.joinUrl,
				recordingStorageKey: classSessionMeeting.recordingStorageKey,
				recordingExpiresAt: classSessionMeeting.recordingExpiresAt,
			})
			.from(classSessionMeeting)
			.where(
				and(
					eq(classSessionMeeting.orgId, orgId),
					inArray(classSessionMeeting.classId, slice),
				),
			);
		for (const row of rows) {
			const k = `${row.classId}|${row.date}`;
			if (wantedKeys.has(k)) {
				byKey.set(k, row);
			}
		}
	}
	return byKey;
}

async function findLiveR2Collision(
	db: Db,
	orgId: string,
	pairs: ReadonlyArray<{ classId: string; targetDate: string }>,
	now: Date,
): Promise<boolean> {
	if (pairs.length === 0) return false;
	const byKey = await loadMeetingsForClassDatePairs(
		db,
		orgId,
		pairs.map((p) => ({ classId: p.classId, date: p.targetDate })),
	);
	for (const p of pairs) {
		const row = byKey.get(`${p.classId}|${p.targetDate}`);
		if (row && hasLiveR2Recording(row, now)) return true;
	}
	return false;
}

/** Lỗi constraint (UNIQUE/NOT NULL) từ guard CASE — batch đã rollback sạch,
 * caller xử lý 409 hoặc retry đọc lại. Lỗi khác là sự cố thật, phải ném. */
export function isRollbackableConstraintError(err: unknown): boolean {
	const message = err instanceof Error ? err.message : String(err);
	return /UNIQUE|NOT NULL|FOREIGN KEY/i.test(message);
}

export function holidayRoutes(deps: {
	getDb(): Db;
	/** #454 D9: phát holiday_created sau khi apply thành công. */
	mailer?: Parameters<typeof emitNotifications>[0]["mailer"];
	runInBackground?: Parameters<typeof emitNotifications>[0]["runInBackground"];
	/** #454: origin cổng học viên cho link tuyệt đối trong thư. */
	studentOrigin?: Parameters<typeof emitNotifications>[0]["studentOrigin"];
	/** #463: khoảng chờ giữa các lượt retry email thông báo (test/E2E truyền [0, 0]). */
	notificationRetryDelaysMs?: number[];
	/** #1110: khoảng giãn (ms) giữa hai email liên tiếp khi gửi nền. */
	notificationSendIntervalMs?: number;
	zoom?: AppDeps["zoom"];
	zoomFetch?: AppDeps["zoomFetch"];
	getZoomClient?: AppDeps["getZoomClient"];
	getRecordingStore?: AppDeps["getRecordingStore"];
	now?: AppDeps["now"];
}) {
	const holiday = new Hono<Env>();

	function unauthorized(c: HolidayContext) {
		return c.json({ error: "unauthorized" }, 401);
	}

	async function readBody<S extends z.ZodType>(
		c: HolidayContext,
		schema: S,
	): Promise<
		{ ok: true; data: z.infer<S> } | { ok: false; response: Response }
	> {
		const contentType = c.req.header("Content-Type") ?? "";
		if (!contentType.toLowerCase().startsWith("application/json")) {
			return {
				ok: false,
				response: c.json(
					{ error: "content-type must be application/json" },
					415,
				),
			};
		}
		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return { ok: false, response: c.json({ error: "invalid json" }, 400) };
		}
		const parsed = schema.safeParse(raw);
		if (!parsed.success) {
			return { ok: false, response: c.json({ error: "invalid body" }, 400) };
		}
		return { ok: true, data: parsed.data };
	}

	function holidayPlanErrorResponse(
		c: HolidayContext,
		reason: "class-not-found" | "class-paused" | "no-makeup-slot",
	) {
		if (reason === "class-paused") {
			return c.json(
				{
					error: "Lớp đang tạm dừng, không thể xếp lịch nghỉ cho lớp này.",
					code: CLASS_ERROR_CODES.CLASS_PAUSED,
					reason: CLASS_ERROR_CODES.CLASS_PAUSED,
				},
				409,
			);
		}
		if (reason === "no-makeup-slot") {
			return c.json(
				{
					error: "Không tìm thấy ngày học bù phù hợp cho buổi bù cá nhân.",
					reason: "no-makeup-slot",
				},
				422,
			);
		}
		return c.json({ error: "class not found", reason: "class" }, 404);
	}

	holiday.post("/preview", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, holidayDraftSchema);
		if (!body.ok) return body.response;
		const plan = await buildPlan(
			deps.getDb(),
			ctx.orgId,
			body.data,
			deps.now ? deps.now() : undefined,
		);
		if (!plan.ok) {
			return holidayPlanErrorResponse(c, plan.reason);
		}
		return c.json(plan.preview);
	});

	holiday.post("/", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, holidayApplySchema);
		if (!body.ok) return body.response;
		const input = body.data;
		const now = deps.now ? deps.now() : new Date();
		const nowMs = now.getTime();
		// I2: chỉ dời buổi chưa diễn ra — khoảng đã qua bị từ chối 422.
		if (input.fromDate < vietnamTodayISO(now)) {
			return c.json(
				{
					error: HOLIDAY_ERROR_CODES.PAST_RANGE,
					reason: HOLIDAY_ERROR_CODES.PAST_RANGE,
				},
				422,
			);
		}
		const db = deps.getDb();
		// D7: tính lại từ DB — planHash lệch nghĩa là bảng GV đã xem không còn đúng.
		const plan = await buildPlan(db, ctx.orgId, input, now);
		if (!plan.ok) {
			return holidayPlanErrorResponse(c, plan.reason);
		}
		const activeCount =
			(input.mode === "cancel"
				? plan.cancellations.length
				: plan.shifts.length) + plan.personalMakeupMoves.length;
		if (activeCount === 0) {
			return c.json(
				{
					error: HOLIDAY_ERROR_CODES.NO_SESSIONS,
					reason: HOLIDAY_ERROR_CODES.NO_SESSIONS,
				},
				422,
			);
		}
		if (
			(await planHashOf(
				input.mode,
				plan.shifts,
				plan.cancellations,
				plan.personalMakeupMoves,
			)) !== input.planHash
		) {
			return c.json(
				{
					error: HOLIDAY_ERROR_CODES.STALE_PREVIEW,
					reason: HOLIDAY_ERROR_CODES.STALE_PREVIEW,
				},
				409,
			);
		}
		const r2Pairs: Array<{ classId: string; targetDate: string }> = [
			...(input.mode === "shift"
				? plan.shifts.map((s) => ({
						classId: s.classId,
						targetDate: s.makeupDate,
					}))
				: []),
			...plan.personalMakeupMoves.flatMap((m) => [
				{ classId: m.classId, targetDate: m.newDate },
				...(!m.oldDateHasOtherActive
					? [{ classId: m.classId, targetDate: m.oldDate }]
					: []),
			]),
		];
		if (await findLiveR2Collision(db, ctx.orgId, r2Pairs, now)) {
			return c.json(
				{
					error:
						"Ngày học bù đang có video recording lưu trên hệ thống nên không thể áp dụng kỳ nghỉ dời buổi.",
					code: RECORDING_ERROR_CODES.LOCKED,
					reason: "recording-locked",
				},
				409,
			);
		}

		const cancelledZoomTargets: Array<{
			classId: string;
			zoomMeetingId: string;
			zoomAccountId?: string | null;
			dateISO: string;
		}> = [];
		if (input.mode === "cancel" && plan.cancellations.length > 0) {
			const cancelMeetings = await loadMeetingsForClassDatePairs(
				db,
				ctx.orgId,
				plan.cancellations.map((cancel) => ({
					classId: cancel.classId,
					date: cancel.date,
				})),
			);
			for (const cancel of plan.cancellations) {
				const m = cancelMeetings.get(`${cancel.classId}|${cancel.date}`);
				if (m?.zoomMeetingId) {
					cancelledZoomTargets.push({
						classId: cancel.classId,
						zoomMeetingId: m.zoomMeetingId,
						zoomAccountId: m.zoomAccountId,
						dateISO: cancel.date,
					});
				}
			}
		}

		const moveMeetings =
			plan.personalMakeupMoves.length > 0
				? await loadMeetingsForClassDatePairs(db, ctx.orgId, [
						...plan.personalMakeupMoves.flatMap((m) => [
							{ classId: m.classId, date: m.oldDate },
							{ classId: m.classId, date: m.newDate },
						]),
						...(input.mode === "shift"
							? plan.shifts.map((s) => ({
									classId: s.classId,
									date: s.originalDate,
								}))
							: []),
					])
				: new Map();
		const shiftOriginalKeys = new Set(
			input.mode === "shift"
				? plan.shifts.map((s) => `${s.classId}|${s.originalDate}`)
				: [],
		);
		const shiftMakeupKeys = new Set(
			input.mode === "shift"
				? plan.shifts.map((s) => `${s.classId}|${s.makeupDate}`)
				: [],
		);
		const cancelDateKeys = new Set(
			input.mode === "cancel"
				? plan.cancellations.map((cancel) => `${cancel.classId}|${cancel.date}`)
				: [],
		);
		const shiftJoinUrlByNewKey = new Map<string, string>();
		if (input.mode === "shift") {
			for (const s of plan.shifts) {
				const m = moveMeetings.get(`${s.classId}|${s.originalDate}`);
				if (m?.joinUrl) {
					shiftJoinUrlByNewKey.set(`${s.classId}|${s.makeupDate}`, m.joinUrl);
				}
			}
		}
		const vacatedOldKeyMoves = new Map<string, PersonalMakeupMove[]>();
		for (const m of plan.personalMakeupMoves) {
			const oldKey = `${m.classId}|${m.oldDate}`;
			if (
				m.oldDateHasOtherActive ||
				shiftOriginalKeys.has(oldKey) ||
				cancelDateKeys.has(oldKey)
			) {
				continue;
			}
			const list = vacatedOldKeyMoves.get(oldKey);
			if (list) list.push(m);
			else vacatedOldKeyMoves.set(oldKey, [m]);
		}
		const movedMeetingTargetByOldKey = new Map<string, string>();
		const movedZoomByNewKey = new Map<string, string>(shiftJoinUrlByNewKey);
		const claimedDestMeetingKeys = new Set<string>(shiftMakeupKeys);
		const clearedMeetingKeys: Array<{ classId: string; date: string }> = [];
		const personalZoomSyncTargets: Array<{ classId: string; dateISO: string }> =
			[];

		for (const [oldKey, movesAtOld] of vacatedOldKeyMoves) {
			const sourceMeeting = moveMeetings.get(oldKey);
			if (!sourceMeeting) continue;
			const destDates = new Set(movesAtOld.map((m) => m.newDate));
			const sample = movesAtOld[0];
			if (!sample) continue;
			const soleNewDate = destDates.size === 1 ? [...destDates][0] : undefined;
			const newKey = soleNewDate
				? `${sample.classId}|${soleNewDate}`
				: undefined;
			if (
				soleNewDate &&
				newKey &&
				!claimedDestMeetingKeys.has(newKey) &&
				!moveMeetings.get(newKey)?.joinUrl
			) {
				movedMeetingTargetByOldKey.set(oldKey, soleNewDate);
				claimedDestMeetingKeys.add(newKey);
				if (sourceMeeting.joinUrl) {
					movedZoomByNewKey.set(newKey, sourceMeeting.joinUrl);
				}
				if (sourceMeeting.zoomMeetingId) {
					personalZoomSyncTargets.push({
						classId: sample.classId,
						dateISO: soleNewDate,
					});
				}
			} else {
				clearedMeetingKeys.push({
					classId: sample.classId,
					date: sample.oldDate,
				});
				if (sourceMeeting.zoomMeetingId) {
					cancelledZoomTargets.push({
						classId: sample.classId,
						zoomMeetingId: sourceMeeting.zoomMeetingId,
						zoomAccountId: sourceMeeting.zoomAccountId,
						dateISO: sample.oldDate,
					});
				}
			}
		}

		const holidayId = crypto.randomUUID();
		const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			db.insert(organizationHoliday).values({
				id: holidayId,
				orgId: ctx.orgId,
				name: input.name,
				fromDate: input.fromDate,
				toDate: input.toDate,
				scope: input.scope,
				mode: input.mode,
				notify: input.notify,
				createdByUserId: ctx.userId,
			}),
		];
		if (input.scope === "classes") {
			for (const classId of new Set(input.classIds)) {
				statements.push(
					db.insert(organizationHolidayClass).values({
						id: crypto.randomUUID(),
						holidayId,
						classId,
					}),
				);
			}
		}
		for (const move of plan.personalMakeupMoves) {
			const oldKey = `${move.classId}|${move.oldDate}`;
			const newKey = `${move.classId}|${move.newDate}`;
			const sourceMeeting = moveMeetings.get(oldKey);
			const targetMeeting = moveMeetings.get(newKey);
			const movedZoomAtDest = movedZoomByNewKey.get(newKey);
			const nextZoom =
				movedMeetingTargetByOldKey.get(oldKey) === move.newDate
					? sourceMeeting?.joinUrl || move.zoom
					: targetMeeting?.joinUrl
						? targetMeeting.joinUrl
						: movedZoomAtDest
							? movedZoomAtDest
							: sourceMeeting?.joinUrl && move.zoom === sourceMeeting.joinUrl
								? ""
								: move.zoom;
			const r2OldGuard = move.oldDateHasOtherActive
				? sql``
				: sql` AND NOT EXISTS (SELECT 1 FROM ${classSessionMeeting} WHERE ${classSessionMeeting.orgId} = ${ctx.orgId} AND ${classSessionMeeting.classId} = ${move.classId} AND ${classSessionMeeting.date} = ${move.oldDate} AND ${liveR2RecordingSql(nowMs)})`;
			statements.push(
				db
					.update(lesson)
					.set({
						date: move.newDate,
						day: move.newDay,
						time: move.newTime,
						dur: move.newDur,
						zoom: nextZoom,
						status: sql`CASE WHEN ${lesson.status} = 'upcoming' AND ${lesson.attendance} IS NULL AND NOT EXISTS (SELECT 1 FROM ${lesson} l2 WHERE l2.org_id = ${ctx.orgId} AND l2.enrollment_id = ${move.enrollmentId} AND l2.date = ${move.newDate}) AND NOT EXISTS (SELECT 1 FROM ${classSessionMeeting} WHERE ${classSessionMeeting.orgId} = ${ctx.orgId} AND ${classSessionMeeting.classId} = ${move.classId} AND ${classSessionMeeting.date} = ${move.newDate} AND ${liveR2RecordingSql(nowMs)})${r2OldGuard} THEN 'upcoming' ELSE NULL END`,
					})
					.where(
						and(
							eq(lesson.orgId, ctx.orgId),
							eq(lesson.id, move.lessonId),
							eq(lesson.date, move.oldDate),
						),
					),
				db
					.update(attendanceAbsenceShift)
					.set({
						makeupDate: sql`CASE WHEN EXISTS (SELECT 1 FROM ${lesson} l WHERE l.id = ${move.lessonId} AND l.org_id = ${ctx.orgId} AND l.date = ${move.newDate} AND l.status = 'upcoming') THEN ${move.newDate} ELSE NULL END`,
					})
					.where(
						and(
							eq(attendanceAbsenceShift.orgId, ctx.orgId),
							eq(attendanceAbsenceShift.id, move.shiftId),
						),
					),
			);
		}
		const shiftMeetingDeleteEntries: Array<{
			idx: number;
			classId: string;
			targetDate: string;
		}> = [];
		for (const [oldKey, soleNewDate] of movedMeetingTargetByOldKey) {
			const [classId, oldDate] = oldKey.split("|");
			if (!classId || !oldDate) continue;
			shiftMeetingDeleteEntries.push({
				idx: statements.length,
				classId,
				targetDate: soleNewDate,
			});
			statements.push(
				db
					.delete(classSessionMeeting)
					.where(
						and(
							eq(classSessionMeeting.orgId, ctx.orgId),
							eq(classSessionMeeting.classId, classId),
							eq(classSessionMeeting.date, soleNewDate),
							nonLiveR2RecordingSql(nowMs),
							sql`EXISTS (SELECT 1 FROM ${classSessionMeeting} src WHERE src.org_id = ${ctx.orgId} AND src.class_id = ${classId} AND src.date = ${oldDate})`,
						),
					)
					.returning({
						zoomMeetingId: classSessionMeeting.zoomMeetingId,
						zoomAccountId: classSessionMeeting.zoomAccountId,
						recordingStorageKey: classSessionMeeting.recordingStorageKey,
					}),
				db
					.update(classSessionMeeting)
					.set({ date: soleNewDate })
					.where(
						and(
							eq(classSessionMeeting.orgId, ctx.orgId),
							eq(classSessionMeeting.classId, classId),
							eq(classSessionMeeting.date, oldDate),
						),
					),
			);
		}
		for (const cleared of clearedMeetingKeys) {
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
						recordingStatus: sql`CASE WHEN ${classSessionMeeting.recordingStorageKey} IS NOT NULL OR ${classSessionMeeting.recordingStatus} = 'expired' THEN ${classSessionMeeting.recordingStatus} WHEN ${classSessionMeeting.recordingUrl} != '' THEN 'ready' ELSE 'none' END`,
					})
					.where(
						and(
							eq(classSessionMeeting.orgId, ctx.orgId),
							eq(classSessionMeeting.classId, cleared.classId),
							eq(classSessionMeeting.date, cleared.date),
						),
					),
			);
		}
		if (input.mode === "cancel") {
			for (const cancellation of plan.cancellations) {
				statements.push(
					...cancelStatements(db, ctx.orgId, holidayId, cancellation),
				);
			}
		} else {
			for (const shift of plan.shifts) {
				const { stmts, deleteMeetingOffset } = shiftStatements(
					db,
					ctx.orgId,
					holidayId,
					shift,
					nowMs,
				);
				shiftMeetingDeleteEntries.push({
					idx: statements.length + deleteMeetingOffset,
					classId: shift.classId,
					targetDate: shift.makeupDate,
				});
				statements.push(...stmts);
			}
		}
		if (input.notify) {
			const affectedClassCount =
				new Set([
					...plan.shifts.map((s) => s.classId),
					...plan.cancellations.map((c) => c.classId),
					...plan.personalMakeupMoves.map((m) => m.classId),
				]).size || plan.preview.affectedClassCount;
			const shiftedTotal = plan.shifts.length + plan.personalMakeupMoves.length;
			const notifText =
				input.mode === "cancel"
					? plan.cancellations.length === 0 &&
						plan.personalMakeupMoves.length > 0
						? `Lịch nghỉ «${input.name}»: dời ${plan.personalMakeupMoves.length} buổi bù của ${affectedClassCount} lớp`
						: plan.personalMakeupMoves.length > 0
							? `Lịch nghỉ «${input.name}»: hủy ${plan.cancellations.length} buổi và dời ${plan.personalMakeupMoves.length} buổi bù của ${affectedClassCount} lớp`
							: `Lịch nghỉ «${input.name}»: hủy ${plan.cancellations.length} buổi của ${affectedClassCount} lớp`
					: `Lịch nghỉ «${input.name}»: dời ${shiftedTotal} buổi của ${affectedClassCount} lớp`;
			statements.push(
				db.insert(notif).values({
					id: crypto.randomUUID(),
					orgId: ctx.orgId,
					text: notifText,
					time: formatNotifTime(new Date()),
					channel: "schedule",
					dot: "warn",
				}),
			);
		}
		if (statements.length > MAX_APPLY_STATEMENTS) {
			return c.json(
				{
					error: HOLIDAY_ERROR_CODES.TOO_LARGE,
					reason: HOLIDAY_ERROR_CODES.TOO_LARGE,
				},
				422,
			);
		}
		let batchResults: unknown[];
		try {
			batchResults = await db.batch(statements);
		} catch (err: unknown) {
			// Guard CASE (C1) hoặc unique makeup (C3) vi phạm → rollback toàn
			// batch, DB sạch — client phải tải lại preview và thử lại.
			const isConstraintErr =
				isRollbackableConstraintError(err) ||
				(err instanceof Error && isRollbackableConstraintError(err.cause));
			if (isConstraintErr) {
				if (
					r2Pairs.length > 0 &&
					(await findLiveR2Collision(db, ctx.orgId, r2Pairs, now))
				) {
					return c.json(
						{
							error:
								"Ngày học bù đang có video recording lưu trên hệ thống nên không thể áp dụng kỳ nghỉ dời buổi.",
							code: RECORDING_ERROR_CODES.LOCKED,
							reason: "recording-locked",
						},
						409,
					);
				}
				if (input.scope === "classes") {
					const targetIds = [...new Set(input.classIds)];
					const currentClasses: Array<{ id: string; status: string }> = [];
					for (let i = 0; i < targetIds.length; i += D1_IN_ARRAY_CHUNK) {
						const slice = targetIds.slice(i, i + D1_IN_ARRAY_CHUNK);
						const chunk = await db
							.select({ id: classTable.id, status: classTable.status })
							.from(classTable)
							.where(
								and(
									eq(classTable.orgId, ctx.orgId),
									inArray(classTable.id, slice),
								),
							);
						currentClasses.push(...chunk);
					}
					if (currentClasses.length !== targetIds.length) {
						return holidayPlanErrorResponse(c, "class-not-found");
					}
					if (currentClasses.some((cls) => cls.status !== "active")) {
						return holidayPlanErrorResponse(c, "class-paused");
					}
				}
				return c.json(
					{
						error: HOLIDAY_ERROR_CODES.STALE_PREVIEW,
						reason: HOLIDAY_ERROR_CODES.STALE_PREVIEW,
					},
					409,
				);
			}
			throw err;
		}
		const result = {
			holidayId,
			shiftedCount: plan.shifts.length,
			cancelledCount: plan.cancellations.length,
			classCount: plan.preview.affectedClassCount,
		};
		const deletedZoomTargets: Array<{
			classId: string;
			dateISO: string;
			zoomMeetingId: string;
			zoomAccountId?: string | null;
		}> = [];
		for (const entry of shiftMeetingDeleteEntries) {
			const deletedRows =
				(batchResults[entry.idx] as
					| Array<{
							zoomMeetingId: string | null;
							zoomAccountId?: string | null;
							recordingStorageKey: string | null;
					  }>
					| undefined) ?? [];
			for (const row of deletedRows) {
				if (row.recordingStorageKey) {
					await deleteRecordingObjectBestEffort(
						deps.getRecordingStore?.(),
						row.recordingStorageKey,
						{
							classId: entry.classId,
							date: entry.targetDate,
							reason: "holiday-shift-overwrite",
						},
						deps.runInBackground,
					);
				}
				if (row.zoomMeetingId) {
					deletedZoomTargets.push({
						classId: entry.classId,
						dateISO: entry.targetDate,
						zoomMeetingId: row.zoomMeetingId,
						zoomAccountId: row.zoomAccountId,
					});
				}
			}
		}
		await runZoomSyncTask(deps, async () => {
			const gDeps = zoomDepsFrom(deps);
			for (const target of deletedZoomTargets) {
				await deleteZoomMeetingBestEffort(gDeps, target.zoomMeetingId, {
					classId: target.classId,
					date: target.dateISO,
					zoomAccountId: target.zoomAccountId,
				});
			}
			for (const shift of plan.shifts) {
				await syncZoomOnSessionEdit(gDeps, {
					orgId: ctx.orgId,
					classId: shift.classId,
					oldDateISO: shift.makeupDate,
					newDateISO: shift.makeupDate,
				});
			}
			for (const target of personalZoomSyncTargets) {
				await syncZoomOnSessionEdit(gDeps, {
					orgId: ctx.orgId,
					classId: target.classId,
					oldDateISO: target.dateISO,
					newDateISO: target.dateISO,
				});
			}
			for (const cancel of cancelledZoomTargets) {
				await deleteZoomMeetingBestEffort(gDeps, cancel.zoomMeetingId, {
					classId: cancel.classId,
					date: cancel.dateISO,
					zoomAccountId: cancel.zoomAccountId,
				});
			}
		});
		// #454 D9: notify=true → holiday_created cho học viên ACTIVE của các
		// lớp bị ảnh hưởng; emit tự fail-open nên không đổi response 200.
		if (input.notify) {
			const affectedClassIds = [
				...new Set([
					...plan.shifts.map((shift) => shift.classId),
					...plan.cancellations.map((cancel) => cancel.classId),
					...plan.personalMakeupMoves.map((move) => move.classId),
				]),
			];
			const studentIds = new Set<string>();
			for (let i = 0; i < affectedClassIds.length; i += D1_IN_ARRAY_CHUNK) {
				const slice = affectedClassIds.slice(i, i + D1_IN_ARRAY_CHUNK);
				const rows = await db
					.select({ studentId: enrollment.studentId })
					.from(enrollment)
					.innerJoin(
						classTable,
						and(
							eq(classTable.id, enrollment.classId),
							eq(classTable.orgId, ctx.orgId),
							eq(classTable.status, "active"),
						),
					)
					.where(
						and(
							eq(enrollment.orgId, ctx.orgId),
							inArray(enrollment.classId, slice),
							eq(enrollment.status, "active"),
						),
					);
				for (const row of rows) studentIds.add(row.studentId);
			}
			await emitNotifications(
				notificationDepsFrom(deps),
				ctx.orgId,
				holidayCreatedEvents({
					holidayId,
					title: input.name,
					date: input.fromDate,
					studentIds: [...studentIds],
				}),
			);
		}
		return c.json(result);
	});

	holiday.delete("/:id", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const holidayId = c.req.param("id");
		const db = deps.getDb();

		const [existing] = await db
			.select({
				id: organizationHoliday.id,
				name: organizationHoliday.name,
				fromDate: organizationHoliday.fromDate,
			})
			.from(organizationHoliday)
			.where(
				and(
					eq(organizationHoliday.id, holidayId),
					eq(organizationHoliday.orgId, ctx.orgId),
				),
			);
		if (!existing) {
			return c.json({ error: "holiday not found", reason: "holiday" }, 404);
		}
		// D3: chỉ hoàn tác kỳ nghỉ tương lai (fromDate > hôm nay theo giờ VN).
		if (existing.fromDate <= vietnamTodayISO()) {
			return c.json(
				{
					error: HOLIDAY_ERROR_CODES.HOLIDAY_STARTED,
					reason: HOLIDAY_ERROR_CODES.HOLIDAY_STARTED,
				},
				422,
			);
		}

		const shifts = await db
			.select({
				id: holidaySessionShift.id,
				classId: holidaySessionShift.classId,
				originalDate: holidaySessionShift.originalDate,
				makeupDate: holidaySessionShift.makeupDate,
			})
			.from(holidaySessionShift)
			.where(
				and(
					eq(holidaySessionShift.orgId, ctx.orgId),
					eq(holidaySessionShift.holidayId, holidayId),
				),
			)
			.orderBy(
				asc(holidaySessionShift.classId),
				asc(holidaySessionShift.originalDate),
			);
		const cancels = await db
			.select({
				id: holidaySessionCancel.id,
				classId: holidaySessionCancel.classId,
				date: holidaySessionCancel.date,
			})
			.from(holidaySessionCancel)
			.where(
				and(
					eq(holidaySessionCancel.orgId, ctx.orgId),
					eq(holidaySessionCancel.holidayId, holidayId),
				),
			)
			.orderBy(
				asc(holidaySessionCancel.classId),
				asc(holidaySessionCancel.date),
			);

		// D4: tải lesson của các lớp liên quan theo chunk 50 (không N+1), kiểm tra
		// mọi buổi bù còn nguyên `upcoming` và mọi buổi cancel còn nguyên `cancelled`.
		const affectedClassIds = [
			...new Set([
				...shifts.map((s) => s.classId),
				...cancels.map((cancel) => cancel.classId),
			]),
		];
		const [allLessons, absenceShifts] =
			affectedClassIds.length > 0
				? await Promise.all([
						loadClassLessons(db, ctx.orgId, affectedClassIds),
						loadAbsenceShiftsByClassIds(db, ctx.orgId, affectedClassIds),
					])
				: [[], []];
		const absenceMakeupIds = new Set(
			absenceShifts.map((s) => s.makeupLessonId),
		);
		const lessonsByClassDate = new Map<string, PlanClassLessonRow[]>();
		for (const row of allLessons) {
			if (!row.date) continue;
			const key = `${row.classId}|${row.date}`;
			const list = lessonsByClassDate.get(key);
			if (list) list.push(row);
			else lessonsByClassDate.set(key, [row]);
		}

		const touched: Array<{ classId: string; makeupDate: string }> = [];
		const shiftCounts: Array<{
			shift: (typeof shifts)[number];
			origCount: number;
			makeupCount: number;
		}> = [];
		for (const shift of shifts) {
			const makeupRows = (
				lessonsByClassDate.get(`${shift.classId}|${shift.makeupDate}`) ?? []
			).filter((row) => !absenceMakeupIds.has(row.id));
			const origRows =
				lessonsByClassDate.get(`${shift.classId}|${shift.originalDate}`) ?? [];
			const origHolidayRows = origRows.filter(
				(row) => row.status === "holiday",
			);
			if (origRows.length === 0 && makeupRows.length === 0) {
				shiftCounts.push({
					shift,
					origCount: 0,
					makeupCount: 0,
				});
				continue;
			}
			if (
				origHolidayRows.length === 0 ||
				makeupRows.some((row) => row.status !== "upcoming") ||
				makeupRows.length !== origHolidayRows.length
			) {
				touched.push({
					classId: shift.classId,
					makeupDate: shift.makeupDate,
				});
				continue;
			}
			shiftCounts.push({
				shift,
				origCount: origHolidayRows.length,
				makeupCount: makeupRows.length,
			});
		}

		const cancelCounts: Array<{
			cancel: (typeof cancels)[number];
			cancelledCount: number;
		}> = [];
		for (const cancel of cancels) {
			const bucketRows = (
				lessonsByClassDate.get(`${cancel.classId}|${cancel.date}`) ?? []
			).filter((row) => !absenceMakeupIds.has(row.id));
			const cancelledRows = bucketRows.filter(
				(row) => row.status === "cancelled",
			);
			if (bucketRows.length === 0) {
				cancelCounts.push({
					cancel,
					cancelledCount: 0,
				});
				continue;
			}
			if (
				cancelledRows.length === 0 ||
				cancelledRows.length !== bucketRows.length
			) {
				touched.push({
					classId: cancel.classId,
					makeupDate: cancel.date,
				});
				continue;
			}
			cancelCounts.push({
				cancel,
				cancelledCount: cancelledRows.length,
			});
		}

		if (touched.length > 0) {
			return c.json(
				{
					error: HOLIDAY_ERROR_CODES.MAKEUP_TOUCHED,
					reason: HOLIDAY_ERROR_CODES.MAKEUP_TOUCHED,
					touched,
				},
				409,
			);
		}

		const now = deps.now ? deps.now() : new Date();
		const nowMs = now.getTime();
		if (
			await findLiveR2Collision(
				db,
				ctx.orgId,
				shiftCounts.map(({ shift }) => ({
					classId: shift.classId,
					targetDate: shift.originalDate,
				})),
				now,
			)
		) {
			return c.json(
				{
					error:
						"Ngày học gốc đang có video recording lưu trên hệ thống nên không thể hoàn tác kỳ nghỉ.",
					code: RECORDING_ERROR_CODES.LOCKED,
					reason: "recording-locked",
				},
				409,
			);
		}

		// D5: 1 batch nguyên tử — chia nhỏ các guard điều kiện (tối đa 6 phần
		// tử/câu để mỗi câu <= 70 binds, dưới trần 100 binds của D1) cộng thêm
		// 1 câu CAS 4-bind chặn R2 live trên ngày gốc (nếu lệch biến `name`
		// NOT NULL thành NULL → rollback toàn batch).
		const guardParts = [
			sql`(SELECT count(*) FROM ${holidaySessionShift} WHERE ${holidaySessionShift.holidayId} = ${holidayId}) = ${shifts.length}`,
			sql`(SELECT count(*) FROM ${holidaySessionCancel} WHERE ${holidaySessionCancel.holidayId} = ${holidayId}) = ${cancels.length}`,
			...shiftCounts.map(
				({ shift, origCount, makeupCount }) =>
					sql`(SELECT count(*) FROM ${lesson} WHERE ${lesson.orgId} = ${ctx.orgId} AND ${lesson.classId} = ${shift.classId} AND ${lesson.date} = ${shift.makeupDate} AND ${lesson.status} = 'upcoming' AND ${activeEnrollmentLessonSql} AND ${notAbsenceMakeupSql}) = ${makeupCount} AND (SELECT count(*) FROM ${lesson} WHERE ${lesson.orgId} = ${ctx.orgId} AND ${lesson.classId} = ${shift.classId} AND ${lesson.date} = ${shift.makeupDate} AND ${lesson.status} != 'upcoming' AND ${activeEnrollmentLessonSql} AND ${notAbsenceMakeupSql}) = 0 AND (SELECT count(*) FROM ${lesson} WHERE ${lesson.orgId} = ${ctx.orgId} AND ${lesson.classId} = ${shift.classId} AND ${lesson.date} = ${shift.originalDate} AND ${lesson.status} = 'holiday' AND ${activeEnrollmentLessonSql}) = ${origCount}`,
			),
			...cancelCounts.map(
				({ cancel, cancelledCount }) =>
					sql`(SELECT count(*) FROM ${lesson} WHERE ${lesson.orgId} = ${ctx.orgId} AND ${lesson.classId} = ${cancel.classId} AND ${lesson.date} = ${cancel.date} AND ${lesson.status} = 'cancelled' AND ${activeEnrollmentLessonSql}) = ${cancelledCount} AND (SELECT count(*) FROM ${lesson} WHERE ${lesson.orgId} = ${ctx.orgId} AND ${lesson.classId} = ${cancel.classId} AND ${lesson.date} = ${cancel.date} AND ${lesson.status} != 'cancelled' AND ${activeEnrollmentLessonSql} AND ${notAbsenceMakeupSql}) = 0`,
			),
		];
		const GUARD_CHUNK_SIZE = 6;
		const guardCasStatements: BatchItem<"sqlite">[] = [];
		for (let i = 0; i < guardParts.length; i += GUARD_CHUNK_SIZE) {
			const chunkGuard = sql.join(
				guardParts.slice(i, i + GUARD_CHUNK_SIZE),
				sql` AND `,
			);
			guardCasStatements.push(
				db
					.update(organizationHoliday)
					.set({
						name: sql`CASE WHEN ${chunkGuard} THEN ${organizationHoliday.name} ELSE NULL END`,
					})
					.where(
						and(
							eq(organizationHoliday.id, holidayId),
							eq(organizationHoliday.orgId, ctx.orgId),
						),
					),
			);
		}
		const recordingGuardCas: BatchItem<"sqlite"> = db
			.update(organizationHoliday)
			.set({
				name: sql`CASE WHEN NOT EXISTS (SELECT 1 FROM ${holidaySessionShift} hss INNER JOIN ${classSessionMeeting} ON ${classSessionMeeting.orgId} = ${ctx.orgId} AND ${classSessionMeeting.classId} = hss.class_id AND ${classSessionMeeting.date} = hss.original_date WHERE hss.org_id = ${ctx.orgId} AND hss.holiday_id = ${holidayId} AND ${liveR2RecordingSql(nowMs)}) THEN ${organizationHoliday.name} ELSE NULL END`,
			})
			.where(
				and(
					eq(organizationHoliday.id, holidayId),
					eq(organizationHoliday.orgId, ctx.orgId),
				),
			);

		const undoStatements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			recordingGuardCas,
			...guardCasStatements,
		];
		const undoMeetingDeleteEntries: Array<{
			idx: number;
			classId: string;
			targetDate: string;
		}> = [];
		for (const { shift } of shiftCounts) {
			// #645: hoàn tác shift không xoá sạch tài liệu ở ngày bù mà DỜI
			// NGƯỢC toàn bộ về ngày gốc. Bản trùng materialId với ngày gốc bị
			// xoá (giữ bản ngày gốc) để UPDATE move-back không đụng khoá chính
			// (classId, date, materialId). Dữ liệu ở makeupDate lúc undo là
			// dữ liệu hợp lệ (khác apply, nơi makeupDate chỉ chứa mồ côi).
			undoStatements.push(
				db.delete(lessonMaterial).where(
					and(
						eq(lessonMaterial.orgId, ctx.orgId),
						eq(lessonMaterial.classId, shift.classId),
						eq(lessonMaterial.date, shift.makeupDate),
						inArray(
							lessonMaterial.materialId,
							db
								.select({ mid: lessonMaterial.materialId })
								.from(lessonMaterial)
								.where(
									and(
										eq(lessonMaterial.orgId, ctx.orgId),
										eq(lessonMaterial.classId, shift.classId),
										eq(lessonMaterial.date, shift.originalDate),
									),
								),
						),
					),
				),
				db
					.update(lessonMaterial)
					.set({ date: shift.originalDate })
					.where(
						and(
							eq(lessonMaterial.orgId, ctx.orgId),
							eq(lessonMaterial.classId, shift.classId),
							eq(lessonMaterial.date, shift.makeupDate),
						),
					),
				db
					.update(classAssignment)
					.set({ sessionDate: shift.originalDate })
					.where(
						and(
							eq(classAssignment.orgId, ctx.orgId),
							eq(classAssignment.classId, shift.classId),
							eq(classAssignment.sessionDate, shift.makeupDate),
						),
					),
				db
					.delete(lesson)
					.where(
						and(
							eq(lesson.orgId, ctx.orgId),
							eq(lesson.classId, shift.classId),
							eq(lesson.date, shift.makeupDate),
							eq(lesson.status, "upcoming"),
							activeEnrollmentLessonSql,
							notAbsenceMakeupSql,
						),
					),
				db
					.update(lesson)
					.set({ status: "upcoming" })
					.where(
						and(
							eq(lesson.orgId, ctx.orgId),
							eq(lesson.classId, shift.classId),
							eq(lesson.date, shift.originalDate),
							eq(lesson.status, "holiday"),
							activeEnrollmentLessonSql,
						),
					),
			);
			undoMeetingDeleteEntries.push({
				idx: undoStatements.length,
				classId: shift.classId,
				targetDate: shift.originalDate,
			});
			undoStatements.push(
				db
					.delete(classSessionMeeting)
					.where(
						and(
							eq(classSessionMeeting.orgId, ctx.orgId),
							eq(classSessionMeeting.classId, shift.classId),
							eq(classSessionMeeting.date, shift.originalDate),
							nonLiveR2RecordingSql(nowMs),
							sql`EXISTS (SELECT 1 FROM ${classSessionMeeting} src WHERE src.org_id = ${ctx.orgId} AND src.class_id = ${shift.classId} AND src.date = ${shift.makeupDate})`,
						),
					)
					.returning({
						zoomMeetingId: classSessionMeeting.zoomMeetingId,
						zoomAccountId: classSessionMeeting.zoomAccountId,
						recordingStorageKey: classSessionMeeting.recordingStorageKey,
					}),
				db
					.update(classSessionMeeting)
					.set({ date: shift.originalDate })
					.where(
						and(
							eq(classSessionMeeting.orgId, ctx.orgId),
							eq(classSessionMeeting.classId, shift.classId),
							eq(classSessionMeeting.date, shift.makeupDate),
						),
					),
			);
		}
		for (const { cancel } of cancelCounts) {
			undoStatements.push(
				db
					.update(lesson)
					.set({ status: "upcoming" })
					.where(
						and(
							eq(lesson.orgId, ctx.orgId),
							eq(lesson.classId, cancel.classId),
							eq(lesson.date, cancel.date),
							eq(lesson.status, "cancelled"),
							activeEnrollmentLessonSql,
						),
					),
			);
		}
		// Xóa tường minh các bảng con + bảng chính (không phụ thuộc PRAGMA foreign_keys).
		undoStatements.push(
			db
				.delete(holidaySessionShift)
				.where(
					and(
						eq(holidaySessionShift.orgId, ctx.orgId),
						eq(holidaySessionShift.holidayId, holidayId),
					),
				),
			db
				.delete(holidaySessionCancel)
				.where(
					and(
						eq(holidaySessionCancel.orgId, ctx.orgId),
						eq(holidaySessionCancel.holidayId, holidayId),
					),
				),
			db
				.delete(organizationHolidayClass)
				.where(eq(organizationHolidayClass.holidayId, holidayId)),
			db
				.delete(organizationHoliday)
				.where(
					and(
						eq(organizationHoliday.id, holidayId),
						eq(organizationHoliday.orgId, ctx.orgId),
					),
				),
		);
		const restoredCount = shifts.length + cancels.length;
		const removedMakeupCount = shifts.length;
		undoStatements.push(
			db.insert(notif).values({
				id: crypto.randomUUID(),
				orgId: ctx.orgId,
				text: `Đã xóa kỳ nghỉ «${existing.name}»: khôi phục ${restoredCount} buổi`,
				time: formatNotifTime(new Date()),
				channel: "schedule",
				dot: "warn",
			}),
		);

		if (undoStatements.length > MAX_APPLY_STATEMENTS) {
			return c.json(
				{
					error: HOLIDAY_ERROR_CODES.TOO_LARGE,
					reason: HOLIDAY_ERROR_CODES.TOO_LARGE,
				},
				422,
			);
		}
		let undoResults: unknown[];
		try {
			undoResults = await db.batch(undoStatements);
		} catch (err: unknown) {
			const isConstraintErr =
				isRollbackableConstraintError(err) ||
				(err instanceof Error && isRollbackableConstraintError(err.cause));
			if (isConstraintErr) {
				if (
					await findLiveR2Collision(
						db,
						ctx.orgId,
						shiftCounts.map(({ shift }) => ({
							classId: shift.classId,
							targetDate: shift.originalDate,
						})),
						now,
					)
				) {
					return c.json(
						{
							error:
								"Ngày học gốc đang có video recording lưu trên hệ thống nên không thể hoàn tác kỳ nghỉ.",
							code: RECORDING_ERROR_CODES.LOCKED,
							reason: "recording-locked",
						},
						409,
					);
				}
				return c.json(
					{
						error: HOLIDAY_ERROR_CODES.MAKEUP_TOUCHED,
						reason: HOLIDAY_ERROR_CODES.MAKEUP_TOUCHED,
						touched: [],
					},
					409,
				);
			}
			throw err;
		}

		const undoDeletedZoomTargets: Array<{
			classId: string;
			dateISO: string;
			zoomMeetingId: string;
			zoomAccountId?: string | null;
		}> = [];
		for (const entry of undoMeetingDeleteEntries) {
			const deletedRows =
				(undoResults[entry.idx] as
					| Array<{
							zoomMeetingId: string | null;
							zoomAccountId?: string | null;
							recordingStorageKey: string | null;
					  }>
					| undefined) ?? [];
			for (const row of deletedRows) {
				if (row.recordingStorageKey) {
					await deleteRecordingObjectBestEffort(
						deps.getRecordingStore?.(),
						row.recordingStorageKey,
						{
							classId: entry.classId,
							date: entry.targetDate,
							reason: "holiday-undo-overwrite",
						},
						deps.runInBackground,
					);
				}
				if (row.zoomMeetingId) {
					undoDeletedZoomTargets.push({
						classId: entry.classId,
						dateISO: entry.targetDate,
						zoomMeetingId: row.zoomMeetingId,
						zoomAccountId: row.zoomAccountId,
					});
				}
			}
		}

		await runZoomSyncTask(deps, async () => {
			const gDeps = zoomDepsFrom(deps);
			for (const target of undoDeletedZoomTargets) {
				await deleteZoomMeetingBestEffort(gDeps, target.zoomMeetingId, {
					classId: target.classId,
					date: target.dateISO,
					zoomAccountId: target.zoomAccountId,
				});
			}
			for (const { shift } of shiftCounts) {
				await syncZoomOnSessionEdit(gDeps, {
					orgId: ctx.orgId,
					classId: shift.classId,
					oldDateISO: shift.originalDate,
					newDateISO: shift.originalDate,
				});
			}
		});

		return c.json({
			restoredCount,
			removedMakeupCount,
		});
	});

	return holiday;
}
