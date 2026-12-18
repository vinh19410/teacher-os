/**
 * Shared atomic attendance engine (#948): handles all 5 statuses
 * (`present`, `late`, `excused_shift`, `unexcused`, `excused`), including
 * 3-absence quota enforcement per enrollment, automatic makeup lesson
 * creation at the end of the student's schedule, idempotent re-save, and
 * atomic reversal with untouched + live-R2 guards.
 *
 * Used by both `PUT /api/classes/:id/sessions/:date/attendance` (whole session)
 * and `PUT /api/lessons/:id/attendance` (single student on a dated session).
 */

import { planAbsenceMakeupSlot } from "@teacher-os/api/absence-shift";
import {
	type AttendanceStatus,
	CLASS_ERROR_CODES,
	EXCUSED_SHIFT_QUOTA,
	lessonStatusForAttendance,
	RECORDING_ERROR_CODES,
	type SessionAttendanceSave,
} from "@teacher-os/api/contracts";
import { vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { classTable } from "@teacher-os/db/schema/class";
import { classSession } from "@teacher-os/db/schema/class-session";
import { classSessionMeeting } from "@teacher-os/db/schema/class-session-meeting";
import { enrollment } from "@teacher-os/db/schema/enrollment";
import { attendanceAbsenceShift, lesson } from "@teacher-os/db/schema/lesson";
import {
	and,
	eq,
	inArray,
	isNull,
	lte,
	ne,
	notInArray,
	or,
	sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../app";
import {
	isRollbackableConstraintError,
	loadExistingHolidayDates,
} from "../routes/holidays";
import {
	hasLiveR2Recording,
	liveR2RecordingSql,
} from "./zoom/session-zoom-service";

const D1_IN_ARRAY_CHUNK = 50;
const MAX_COLLISION_RETRIES = 3;

export interface AttendanceTargetClass {
	id: string;
	status: string;
	schedule: string;
	schedulingMode: string;
}

export type ApplyAttendanceResult =
	| {
			ok: true;
			updated: number;
			recorded: true;
			makeupDatesByLessonId: Record<string, string | null>;
			completedEnrollmentIds: string[];
			revertedEnrollmentIds: string[];
	  }
	| {
			ok: false;
			status: 400 | 404 | 409 | 422;
			body: Record<string, unknown>;
	  };

interface RosterLessonRow {
	id: string;
	enrollmentId: string;
	day: number;
	time: string;
	dur: number;
	date: string | null;
	type: string;
	status: string;
	attendance: string | null;
	attendanceNote: string | null;
	zoom: string;
}

interface ShiftRow {
	id: string;
	sourceLessonId: string;
	makeupLessonId: string;
	enrollmentId: string;
	originalDate: string;
	makeupDate: string;
}

interface MakeupLessonRow {
	id: string;
	date: string | null;
	status: string;
	attendance: string | null;
	attendanceNote: string | null;
}

function isUntouchedMakeup(m: MakeupLessonRow): boolean {
	return (
		m.status === "upcoming" &&
		m.attendance === null &&
		(m.attendanceNote === null || m.attendanceNote === "")
	);
}

async function loadRowsByEnrollmentIds(
	db: Db,
	orgId: string,
	enrollmentIds: readonly string[],
) {
	const unique = [...new Set(enrollmentIds)];
	const allLessons: Array<{
		id: string;
		enrollmentId: string;
		date: string | null;
		attendance: string | null;
	}> = [];
	const allShifts: ShiftRow[] = [];

	for (let i = 0; i < unique.length; i += D1_IN_ARRAY_CHUNK) {
		const slice = unique.slice(i, i + D1_IN_ARRAY_CHUNK);
		const [lessonChunk, shiftChunk] = await Promise.all([
			db
				.select({
					id: lesson.id,
					enrollmentId: lesson.enrollmentId,
					date: lesson.date,
					attendance: lesson.attendance,
				})
				.from(lesson)
				.where(
					and(eq(lesson.orgId, orgId), inArray(lesson.enrollmentId, slice)),
				),
			db
				.select({
					id: attendanceAbsenceShift.id,
					sourceLessonId: attendanceAbsenceShift.sourceLessonId,
					makeupLessonId: attendanceAbsenceShift.makeupLessonId,
					enrollmentId: attendanceAbsenceShift.enrollmentId,
					originalDate: attendanceAbsenceShift.originalDate,
					makeupDate: attendanceAbsenceShift.makeupDate,
				})
				.from(attendanceAbsenceShift)
				.where(
					and(
						eq(attendanceAbsenceShift.orgId, orgId),
						inArray(attendanceAbsenceShift.enrollmentId, slice),
					),
				),
		]);
		allLessons.push(...lessonChunk);
		allShifts.push(...shiftChunk);
	}
	return { allLessons, allShifts };
}

async function loadMakeupLessons(
	db: Db,
	orgId: string,
	makeupIds: readonly string[],
): Promise<Map<string, MakeupLessonRow>> {
	const map = new Map<string, MakeupLessonRow>();
	const unique = [...new Set(makeupIds)];
	for (let i = 0; i < unique.length; i += D1_IN_ARRAY_CHUNK) {
		const slice = unique.slice(i, i + D1_IN_ARRAY_CHUNK);
		const rows = await db
			.select({
				id: lesson.id,
				date: lesson.date,
				status: lesson.status,
				attendance: lesson.attendance,
				attendanceNote: lesson.attendanceNote,
			})
			.from(lesson)
			.where(and(eq(lesson.orgId, orgId), inArray(lesson.id, slice)));
		for (const r of rows) {
			map.set(r.id, r);
		}
	}
	return map;
}

export async function applyAttendanceChanges(input: {
	db: Db;
	orgId: string;
	cls: AttendanceTargetClass;
	dateISO: string;
	entries: SessionAttendanceSave["entries"];
	mode: "session" | "single";
	/**
	 * Client không opt-in `?v=2` thấy `excused_shift` dưới dạng `excused`, nên
	 * `excused` gửi lại trên dòng đó nghĩa là "giữ nguyên", không phải hoàn tác.
	 */
	preserveExcusedShift?: boolean;
	now?: Date;
}): Promise<ApplyAttendanceResult> {
	const { db, orgId, cls, dateISO, mode } = input;
	const now = input.now ?? new Date();
	const nowMs = now.getTime();
	const today = vietnamTodayISO(now);

	if (cls.status !== "active") {
		return {
			ok: false,
			status: 409,
			body: {
				error: "class is paused",
				code: CLASS_ERROR_CODES.CLASS_PAUSED,
			},
		};
	}
	if (dateISO > today) {
		return {
			ok: false,
			status: 422,
			body: { error: "future-session", reason: "future-session" },
		};
	}

	const holidayDatesByClass = await loadExistingHolidayDates(db, orgId, [
		cls.id,
	]);
	const holidayDates = new Set<string>(
		holidayDatesByClass.get(cls.id)?.keys() ?? [],
	);

	for (let attempt = 0; attempt < MAX_COLLISION_RETRIES; attempt += 1) {
		const rosterRows: RosterLessonRow[] = await db
			.select({
				id: lesson.id,
				enrollmentId: lesson.enrollmentId,
				day: lesson.day,
				time: lesson.time,
				dur: lesson.dur,
				date: lesson.date,
				type: lesson.type,
				status: lesson.status,
				attendance: lesson.attendance,
				attendanceNote: lesson.attendanceNote,
				zoom: lesson.zoom,
			})
			.from(lesson)
			.innerJoin(
				enrollment,
				and(
					eq(lesson.enrollmentId, enrollment.id),
					eq(enrollment.classId, lesson.classId),
					eq(enrollment.orgId, orgId),
					eq(enrollment.status, "active"),
				),
			)
			.where(
				and(
					eq(lesson.orgId, orgId),
					eq(lesson.classId, cls.id),
					eq(lesson.date, dateISO),
					ne(lesson.status, "cancelled"),
					ne(lesson.status, "holiday"),
				),
			);

		if (rosterRows.length === 0) {
			return {
				ok: false,
				status: 404,
				body: { error: "occurrence not found", reason: "not-found" },
			};
		}

		const rosterById = new Map(rosterRows.map((r) => [r.id, r]));
		const sentIdSet = new Set(input.entries.map((e) => e.lessonId));
		if (sentIdSet.size !== input.entries.length) {
			return {
				ok: false,
				status: 400,
				body: { error: "duplicate lessonId", reason: "invalid-body" },
			};
		}

		if (mode === "session") {
			for (const sentId of sentIdSet) {
				if (!rosterById.has(sentId)) {
					return {
						ok: false,
						status: 422,
						body: { error: "unknown lesson", reason: "unknown-lesson" },
					};
				}
			}
			const missing = rosterRows
				.map((r) => r.id)
				.filter((id) => !sentIdSet.has(id));
			if (missing.length > 0) {
				return {
					ok: false,
					status: 422,
					body: {
						error: "incomplete roster",
						reason: "incomplete-roster",
						missing,
					},
				};
			}
		} else {
			for (const entry of input.entries) {
				if (!rosterById.has(entry.lessonId)) {
					return {
						ok: false,
						status: 409,
						body: { error: "roster changed", reason: "roster-changed" },
					};
				}
			}
		}

		// Tính lại mỗi lượt retry vì trạng thái đã lưu có thể vừa đổi.
		const entries = input.preserveExcusedShift
			? input.entries.map((e) =>
					e.attendance === "excused" &&
					rosterById.get(e.lessonId)?.attendance === "excused_shift"
						? { ...e, attendance: "excused_shift" as const }
						: e,
				)
			: input.entries;

		const targetEnrollmentIds = entries
			.map((e) => rosterById.get(e.lessonId)?.enrollmentId)
			.filter((id): id is string => Boolean(id));
		const { allLessons, allShifts } = await loadRowsByEnrollmentIds(
			db,
			orgId,
			targetEnrollmentIds,
		);

		const datesByEnrollment = new Map<string, string[]>();
		for (const r of allLessons) {
			if (!r.date) continue;
			const list = datesByEnrollment.get(r.enrollmentId);
			if (list) list.push(r.date);
			else datesByEnrollment.set(r.enrollmentId, [r.date]);
		}

		const shiftsByEnrollment = new Map<string, ShiftRow[]>();
		const shiftBySourceId = new Map<string, ShiftRow>();
		for (const s of allShifts) {
			shiftBySourceId.set(s.sourceLessonId, s);
			const list = shiftsByEnrollment.get(s.enrollmentId);
			if (list) list.push(s);
			else shiftsByEnrollment.set(s.enrollmentId, [s]);
		}

		const makeupIdsToCheck: string[] = [];
		for (const entry of entries) {
			const row = rosterById.get(entry.lessonId);
			if (!row) continue;
			if (
				row.attendance === "excused_shift" &&
				entry.attendance !== "excused_shift"
			) {
				const sh = shiftBySourceId.get(row.id);
				if (sh) makeupIdsToCheck.push(sh.makeupLessonId);
			}
		}
		const makeupById = await loadMakeupLessons(db, orgId, makeupIdsToCheck);
		const deletingMakeupIds = [...makeupById.keys()];

		// Tải metadata meeting của lớp để vừa kiểm tra R2 recording còn hạn
		// khi hoàn tác buổi bù, vừa quyết định giá trị `zoom` cho buổi bù mới.
		const classMeetings = await db
			.select({
				date: classSessionMeeting.date,
				joinUrl: classSessionMeeting.joinUrl,
				recordingStorageKey: classSessionMeeting.recordingStorageKey,
				recordingExpiresAt: classSessionMeeting.recordingExpiresAt,
			})
			.from(classSessionMeeting)
			.where(
				and(
					eq(classSessionMeeting.orgId, orgId),
					eq(classSessionMeeting.classId, cls.id),
				),
			);
		const liveR2Dates = new Set<string>();
		const joinUrlByDate = new Map<string, string>();
		for (const m of classMeetings) {
			if (m.joinUrl) joinUrlByDate.set(m.date, m.joinUrl);
			if (hasLiveR2Recording(m, now)) {
				liveR2Dates.add(m.date);
			}
		}

		const targetLessonIds = entries.map((e) => e.lessonId);
		const targetCountGuard = sql`(SELECT count(*) FROM ${lesson} INNER JOIN ${enrollment} ON ${lesson.enrollmentId} = ${enrollment.id} AND ${enrollment.classId} = ${lesson.classId} WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${cls.id} AND ${lesson.date} = ${dateISO} AND ${inArray(lesson.id, targetLessonIds)} AND ${lesson.status} != 'cancelled' AND ${lesson.status} != 'holiday' AND ${lesson.date} <= ${today} AND ${enrollment.orgId} = ${orgId} AND ${enrollment.status} = 'active') = ${targetLessonIds.length}`;
		const classAndRosterCasGuard =
			mode === "session"
				? sql`status = 'active' AND (SELECT count(*) FROM ${lesson} INNER JOIN ${enrollment} ON ${lesson.enrollmentId} = ${enrollment.id} AND ${enrollment.classId} = ${lesson.classId} WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${cls.id} AND ${lesson.date} = ${dateISO} AND ${lesson.status} != 'cancelled' AND ${lesson.status} != 'holiday' AND ${enrollment.orgId} = ${orgId} AND ${enrollment.status} = 'active') = ${entries.length} AND ${targetCountGuard}`
				: sql`status = 'active' AND ${targetCountGuard}`;

		const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			db
				.update(classTable)
				.set({
					name: sql`CASE WHEN ${classAndRosterCasGuard} THEN ${classTable.name} ELSE NULL END`,
				})
				.where(and(eq(classTable.id, cls.id), eq(classTable.orgId, orgId))),
		];

		const makeupDatesByLessonId: Record<string, string | null> = {};
		const completedEnrollmentIds = new Set<string>();
		const revertedEnrollmentIds = new Set<string>();
		let hasShiftMutation = false;

		for (const entry of entries) {
			const row = rosterById.get(entry.lessonId);
			if (!row) continue;
			const oldAttendance = row.attendance as AttendanceStatus | null;
			const newAttendance = entry.attendance;
			const targetStatus = lessonStatusForAttendance(newAttendance);
			if (row.status !== "completed" && targetStatus === "completed") {
				completedEnrollmentIds.add(row.enrollmentId);
			} else if (row.status === "completed" && targetStatus !== "completed") {
				revertedEnrollmentIds.add(row.enrollmentId);
			}
			const completedAtValue =
				targetStatus === "completed"
					? sql`COALESCE(${lesson.completedAt}, ${nowMs})`
					: null;

			const activeEnrollmentSql = sql`EXISTS (SELECT 1 FROM ${enrollment} e WHERE e.id = ${row.enrollmentId} AND e.org_id = ${orgId} AND e.class_id = ${cls.id} AND e.status = 'active')`;

			if (
				oldAttendance === "excused_shift" &&
				newAttendance === "excused_shift"
			) {
				// Idempotent re-save: giữ nguyên buổi bù hiện tại, chỉ cập nhật ghi chú.
				const existingShift = shiftBySourceId.get(row.id);
				makeupDatesByLessonId[row.id] = existingShift?.makeupDate ?? null;
				statements.push(
					db
						.update(lesson)
						.set({
							status: sql`CASE WHEN ${activeEnrollmentSql} AND ${lesson.attendance} = 'excused_shift' AND ${lesson.status} = 'absent' THEN 'absent' ELSE NULL END`,
							attendance: "excused_shift",
							attendanceNote: entry.note,
							completedAt: null,
						})
						.where(
							and(
								eq(lesson.id, row.id),
								eq(lesson.orgId, orgId),
								eq(lesson.classId, cls.id),
								eq(lesson.date, dateISO),
								ne(lesson.status, "cancelled"),
								ne(lesson.status, "holiday"),
								lte(lesson.date, today),
							),
						),
				);
				continue;
			}

			if (
				oldAttendance !== "excused_shift" &&
				newAttendance === "excused_shift"
			) {
				hasShiftMutation = true;
				const usedShifts = shiftsByEnrollment.get(row.enrollmentId) ?? [];
				const used = usedShifts.length;
				if (used >= EXCUSED_SHIFT_QUOTA) {
					return {
						ok: false,
						status: 422,
						body: {
							error: `Học viên đã dùng hết hạn mức ${EXCUSED_SHIFT_QUOTA} buổi vắng dời buổi.`,
							reason: "absence-quota-exceeded",
							limit: EXCUSED_SHIFT_QUOTA,
							used,
							lessonId: row.id,
						},
					};
				}

				const enrollmentDates = datesByEnrollment.get(row.enrollmentId) ?? [];
				const slot = planAbsenceMakeupSlot({
					classSchedule: cls.schedule,
					schedulingMode: cls.schedulingMode,
					sourceLesson: {
						date: dateISO,
						day: row.day,
						time: row.time,
						dur: row.dur,
					},
					enrollmentLessonDates: enrollmentDates,
					holidayDates,
					todayISO: today,
				});
				if (!slot) {
					return {
						ok: false,
						status: 422,
						body: {
							error: "Không tìm thấy ngày học bù phù hợp trong 364 ngày tới.",
							reason: "no-makeup-slot",
							lessonId: row.id,
						},
					};
				}

				const makeupLessonId = `absmk-${crypto.randomUUID()}`;
				const shiftId = `absh-${crypto.randomUUID()}`;
				makeupDatesByLessonId[row.id] = slot.date;

				// Cập nhật in-memory để các entry tiếp theo trong cùng batch thấy slot mới.
				datesByEnrollment.set(row.enrollmentId, [
					...enrollmentDates,
					slot.date,
				]);
				const updatedShifts = [
					...usedShifts,
					{
						id: shiftId,
						sourceLessonId: row.id,
						makeupLessonId,
						enrollmentId: row.enrollmentId,
						originalDate: dateISO,
						makeupDate: slot.date,
					},
				];
				shiftsByEnrollment.set(row.enrollmentId, updatedShifts);

				const targetDateJoinUrl = joinUrlByDate.get(slot.date);
				const sourceDateJoinUrl = joinUrlByDate.get(dateISO);
				const makeupZoom = targetDateJoinUrl
					? targetDateJoinUrl
					: sourceDateJoinUrl && row.zoom === sourceDateJoinUrl
						? ""
						: row.zoom;

				const guardCase = sql`CASE WHEN ${activeEnrollmentSql} AND (${lesson.attendance} IS NULL OR ${lesson.attendance} != 'excused_shift') AND (SELECT count(*) FROM ${attendanceAbsenceShift} aas WHERE aas.org_id = ${orgId} AND aas.enrollment_id = ${row.enrollmentId}) < ${EXCUSED_SHIFT_QUOTA} AND NOT EXISTS (SELECT 1 FROM ${lesson} l2 WHERE l2.org_id = ${orgId} AND l2.enrollment_id = ${row.enrollmentId} AND l2.date = ${slot.date}) AND NOT EXISTS (SELECT 1 FROM ${attendanceAbsenceShift} aas2 WHERE aas2.source_lesson_id = ${row.id}) THEN 'absent' ELSE NULL END`;

				statements.push(
					db
						.update(lesson)
						.set({
							status: guardCase,
							attendance: "excused_shift",
							attendanceNote: entry.note,
							completedAt: null,
						})
						.where(
							and(
								eq(lesson.id, row.id),
								eq(lesson.orgId, orgId),
								eq(lesson.classId, cls.id),
								eq(lesson.date, dateISO),
								ne(lesson.status, "cancelled"),
								ne(lesson.status, "holiday"),
								lte(lesson.date, today),
							),
						),
					db.insert(lesson).values({
						id: makeupLessonId,
						orgId,
						classId: cls.id,
						enrollmentId: row.enrollmentId,
						day: slot.day,
						time: slot.time,
						dur: slot.dur,
						date: slot.date,
						type: row.type,
						status: "upcoming",
						attendance: null,
						attendanceNote: null,
						topic: "",
						zoom: makeupZoom,
					}),
					db.insert(attendanceAbsenceShift).values({
						id: shiftId,
						orgId,
						classId: cls.id,
						enrollmentId: row.enrollmentId,
						sourceLessonId: row.id,
						makeupLessonId,
						originalDate: dateISO,
						makeupDate: slot.date,
					}),
				);
				continue;
			}

			if (
				oldAttendance === "excused_shift" &&
				newAttendance !== "excused_shift"
			) {
				hasShiftMutation = true;
				makeupDatesByLessonId[row.id] = null;
				const shift = shiftBySourceId.get(row.id);
				const makeupRow = shift
					? makeupById.get(shift.makeupLessonId)
					: undefined;

				if (shift && makeupRow) {
					if (!isUntouchedMakeup(makeupRow)) {
						return {
							ok: false,
							status: 409,
							body: {
								error:
									"Buổi bù đã được điểm danh hoặc chỉnh sửa nên không thể đổi trạng thái buổi gốc.",
								reason: "makeup-touched",
								makeupDate: makeupRow.date ?? shift.makeupDate,
								lessonId: row.id,
							},
						};
					}
					const makeupDate = makeupRow.date ?? shift.makeupDate;
					const excludeIds =
						deletingMakeupIds.length > 0
							? deletingMakeupIds
							: [shift.makeupLessonId];
					if (liveR2Dates.has(makeupDate)) {
						const otherRowsOnDate = await db
							.select({ id: lesson.id })
							.from(lesson)
							.where(
								and(
									eq(lesson.orgId, orgId),
									eq(lesson.classId, cls.id),
									eq(lesson.date, makeupDate),
									notInArray(lesson.id, excludeIds),
								),
							)
							.limit(1);
						const csOnDate = await db
							.select({ id: classSession.id })
							.from(classSession)
							.where(
								and(
									eq(classSession.orgId, orgId),
									eq(classSession.classId, cls.id),
									eq(classSession.date, makeupDate),
								),
							)
							.limit(1);
						if (otherRowsOnDate.length === 0 && csOnDate.length === 0) {
							return {
								ok: false,
								status: 409,
								body: {
									error:
										"Buổi bù đang có video recording lưu trên hệ thống nên không thể xóa khi đổi điểm danh.",
									code: RECORDING_ERROR_CODES.LOCKED,
									reason: "recording-locked",
								},
							};
						}
					}

					const lastLessonR2LockSql = sql`(NOT EXISTS (SELECT 1 FROM ${lesson} lo WHERE lo.org_id = ${orgId} AND lo.class_id = ${cls.id} AND lo.date = ${makeupDate} AND ${sql.raw("lo.id")} NOT IN (${sql.join(
						excludeIds.map((id) => sql`${id}`),
						sql`, `,
					)})) AND NOT EXISTS (SELECT 1 FROM ${classSession} cs WHERE cs.org_id = ${orgId} AND cs.class_id = ${cls.id} AND cs.date = ${makeupDate}) AND EXISTS (SELECT 1 FROM ${classSessionMeeting} WHERE ${classSessionMeeting.orgId} = ${orgId} AND ${classSessionMeeting.classId} = ${cls.id} AND ${classSessionMeeting.date} = ${makeupDate} AND ${liveR2RecordingSql(nowMs)}))`;
					const reverseGuard = sql`CASE WHEN ${activeEnrollmentSql} AND ${lesson.attendance} = 'excused_shift' AND EXISTS (SELECT 1 FROM ${lesson} m WHERE m.id = ${shift.makeupLessonId} AND m.org_id = ${orgId} AND m.status = 'upcoming' AND m.attendance IS NULL AND (m.attendance_note IS NULL OR m.attendance_note = '')) AND NOT ${lastLessonR2LockSql} THEN ${targetStatus} ELSE NULL END`;

					statements.push(
						db
							.update(lesson)
							.set({
								status: reverseGuard,
								attendance: newAttendance,
								attendanceNote: entry.note,
								completedAt: completedAtValue,
							})
							.where(
								and(
									eq(lesson.id, row.id),
									eq(lesson.orgId, orgId),
									eq(lesson.classId, cls.id),
									eq(lesson.date, dateISO),
									ne(lesson.status, "cancelled"),
									ne(lesson.status, "holiday"),
									lte(lesson.date, today),
								),
							),
						// Xóa tường minh trước khi xóa lesson (không dựa ON DELETE CASCADE trên D1).
						db
							.delete(attendanceAbsenceShift)
							.where(
								and(
									eq(attendanceAbsenceShift.id, shift.id),
									eq(attendanceAbsenceShift.orgId, orgId),
								),
							),
						db
							.delete(lesson)
							.where(
								and(
									eq(lesson.id, shift.makeupLessonId),
									eq(lesson.orgId, orgId),
									eq(lesson.status, "upcoming"),
									isNull(lesson.attendance),
									or(
										isNull(lesson.attendanceNote),
										eq(lesson.attendanceNote, ""),
									),
								),
							),
					);
				} else {
					// Defensive fallback nếu shift đã không còn
					statements.push(
						db
							.update(lesson)
							.set({
								status: sql`CASE WHEN ${activeEnrollmentSql} THEN ${targetStatus} ELSE NULL END`,
								attendance: newAttendance,
								attendanceNote: entry.note,
								completedAt: completedAtValue,
							})
							.where(
								and(
									eq(lesson.id, row.id),
									eq(lesson.orgId, orgId),
									eq(lesson.classId, cls.id),
									eq(lesson.date, dateISO),
									ne(lesson.status, "cancelled"),
									ne(lesson.status, "holiday"),
									lte(lesson.date, today),
								),
							),
					);
					if (shift) {
						statements.push(
							db
								.delete(attendanceAbsenceShift)
								.where(
									and(
										eq(attendanceAbsenceShift.id, shift.id),
										eq(attendanceAbsenceShift.orgId, orgId),
									),
								),
						);
					}
				}
				continue;
			}

			// Normal transition (neither old nor new is excused_shift)
			makeupDatesByLessonId[row.id] = null;
			statements.push(
				db
					.update(lesson)
					.set({
						status: sql`CASE WHEN ${activeEnrollmentSql} AND (${lesson.attendance} IS NULL OR ${lesson.attendance} != 'excused_shift') THEN ${targetStatus} ELSE NULL END`,
						attendance: newAttendance,
						attendanceNote: entry.note,
						completedAt: completedAtValue,
					})
					.where(
						and(
							eq(lesson.id, row.id),
							eq(lesson.orgId, orgId),
							eq(lesson.classId, cls.id),
							eq(lesson.date, dateISO),
							ne(lesson.status, "cancelled"),
							ne(lesson.status, "holiday"),
							lte(lesson.date, today),
						),
					),
			);
		}

		try {
			await db.batch(statements);
			return {
				ok: true,
				updated: entries.length,
				recorded: true,
				makeupDatesByLessonId,
				completedEnrollmentIds: [...completedEnrollmentIds],
				revertedEnrollmentIds: [...revertedEnrollmentIds],
			};
		} catch (err: unknown) {
			const isConstraintErr =
				isRollbackableConstraintError(err) ||
				(err instanceof Error && isRollbackableConstraintError(err.cause));
			if (!isConstraintErr) {
				throw err;
			}

			const [clsAfter] = await db
				.select({ id: classTable.id, status: classTable.status })
				.from(classTable)
				.where(and(eq(classTable.id, cls.id), eq(classTable.orgId, orgId)))
				.limit(1);
			if (!clsAfter) {
				return {
					ok: false,
					status: 404,
					body: { error: "class not found", reason: "not-found" },
				};
			}
			if (clsAfter.status !== "active") {
				return {
					ok: false,
					status: 409,
					body: {
						error: "class is paused",
						code: CLASS_ERROR_CODES.CLASS_PAUSED,
					},
				};
			}

			// Nếu có mutation tạo/hoàn tác buổi bù bị race, thử đọc lại và retry
			// nếu chưa vượt quá số lần thử (ví dụ 2 request cùng tạo buổi bù trên 1 ngày).
			if (hasShiftMutation && attempt + 1 < MAX_COLLISION_RETRIES) {
				continue;
			}

			return {
				ok: false,
				status: 409,
				body: { error: "roster changed", reason: "roster-changed" },
			};
		}
	}

	return {
		ok: false,
		status: 409,
		body: { error: "roster changed", reason: "roster-changed" },
	};
}
