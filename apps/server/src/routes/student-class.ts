import {
	ATTENDANCE_STATUSES,
	type AttendanceStatus,
	type ClassStatus,
	type ClassType,
	classTypeUsesBand,
	type EnrollmentStatus,
	MAX_PACK_DAYS,
	normalizeClassLevel,
	RECORDING_STATUSES,
	type RecordingSource,
	type RecordingStatus,
	type StudentAssignment,
	type StudentClass,
	type StudentClassLesson,
	type StudentNextSession,
	type StudentTeacher,
	sanitizeStudentDisplayTitle,
	studentAssignmentScoresSchema,
} from "@teacher-os/api/contracts";
import { formatSchedule } from "@teacher-os/api/format-schedule";
import { communicationOverallScore } from "@teacher-os/api/lib/ielts-band";
import { normalizeObjectiveScore } from "@teacher-os/api/lib/objective-score";
import { isSafeMaterialUrl } from "@teacher-os/api/material-contracts";
import {
	computeStudentSessionProgress,
	type StudentSessionProgress,
} from "@teacher-os/api/student-session-progress";
import {
	addDaysISO,
	isRunningPastMidnight,
	vietnamSessionEndMs,
	vietnamTodayISO,
} from "@teacher-os/api/vietnam-date";
import { isValidZoomJoinUrl } from "@teacher-os/api/zoom-window";
import { CLASS_SCOPED_ROLE } from "@teacher-os/auth/role";
import {
	assignmentPrompt,
	classAssignment,
	classAssignmentTarget,
	classSessionMeeting,
	classStudyPack,
	classTable,
	classTeacherAssignment,
	enrollment,
	lesson,
	membership,
	quizAttempt,
	studyPackItem,
	user,
} from "@teacher-os/db/schema/index";
import { and, asc, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "../app";
import {
	accessibleAssignmentFilter,
	overviewAssignmentFilter,
	visibleAssignmentFilter,
} from "../lib/assignment-visibility";
import { testDeliveryOf } from "../lib/assignments/test-delivery";
import {
	computeStudyPackSchedule,
	extractPackItemIdFromAssignmentId,
} from "../lib/study-pack-assign";
import { D1_IN_ARRAY_CHUNK } from "../lib/study-pack-clone";
import { loadExistingHolidayDates } from "./holidays";

/** Cột lớp + enrollment mà overview và trang chi tiết lớp cùng select. */
export const studentClassColumns = {
	id: classTable.id,
	name: classTable.name,
	type: classTable.type,
	level: classTable.level,
	mode: classTable.mode,
	schedule: classTable.schedule,
	sessionsTotal: classTable.sessionsTotal,
	status: classTable.status,
	enrollmentId: enrollment.id,
	enrollmentStatus: enrollment.status,
};

interface StudentClassRow {
	id: string;
	name: string;
	type: string;
	level: string;
	mode: string;
	schedule: string;
	sessionsTotal: number;
	status: string;
	enrollmentId: string;
	enrollmentStatus: string;
}

/**
 * Giáo viên hiển thị của từng lớp trong trung tâm.
 *
 * Lớp có phân công thì hiện người được phân công; nhiều người thì ghép tên theo
 * thứ tự phân công, để client cũ chỉ biết một `teacher` vẫn hiện đủ. Lớp chưa có
 * phân công giữ cách cũ: membership `teacher` sớm nhất của trung tâm.
 *
 * Quyền riêng tư: không bao giờ select/trả `user.email` (email đăng nhập cá
 * nhân của giáo viên) qua API học viên; giữ `email: ""` để tương thích ngược
 * với các tab client đang mở dùng schema `z.string()` trong lúc rolling deploy.
 */
export async function loadClassTeachers(
	db: Db,
	orgId: string,
): Promise<(classId: string) => StudentTeacher | null> {
	const [assignedRows, orgTeacherRows] = await db.batch([
		db
			.select({
				classId: classTeacherAssignment.classId,
				name: user.name,
				image: user.image,
			})
			.from(classTeacherAssignment)
			.innerJoin(
				membership,
				and(
					eq(membership.orgId, classTeacherAssignment.orgId),
					eq(membership.userId, classTeacherAssignment.userId),
					eq(membership.role, CLASS_SCOPED_ROLE),
				),
			)
			.innerJoin(user, eq(user.id, classTeacherAssignment.userId))
			.where(eq(classTeacherAssignment.orgId, orgId))
			.orderBy(
				asc(classTeacherAssignment.createdAt),
				asc(classTeacherAssignment.id),
			),
		db
			.select({ name: user.name, image: user.image })
			.from(membership)
			.innerJoin(user, eq(membership.userId, user.id))
			.where(and(eq(membership.orgId, orgId), eq(membership.role, "teacher")))
			.orderBy(asc(membership.createdAt), asc(membership.id))
			.limit(1),
	]);
	const [orgTeacher] = orgTeacherRows;
	const fallback = orgTeacher ? { ...orgTeacher, email: "" } : null;
	const byClass = new Map<string, { name: string; image: string | null }[]>();
	for (const { classId, name, image } of assignedRows) {
		const list = byClass.get(classId) ?? [];
		list.push({ name, image });
		byClass.set(classId, list);
	}
	return (classId) => {
		const [first, ...others] = byClass.get(classId) ?? [];
		if (!first) return fallback;
		return {
			name: [first, ...others].map((teacher) => teacher.name).join(", "),
			email: "",
			image: others.length === 0 ? first.image : null,
		};
	};
}

export { isValidZoomJoinUrl };

/**
 * Buổi tới của lớp: buổi có ngày đầu tiên từ hôm nay (giờ VN) trở đi mà
 * CHƯA qua giờ kết thúc (date + time + dur). Bỏ qua buổi hôm nay đã qua giờ
 * (#395, đồng bộ `isLessonEnded` client #393 — predicate thuần thời gian,
 * không lọc `status`). Lớp legacy (`date` null) không có Buổi tới.
 *
 * Ca khuya bắt đầu hôm qua mà chưa hết giờ vẫn là Buổi tới. Riêng buổi hôm
 * qua đã huỷ/nghỉ lễ thì bỏ qua, vì giữ lại chỉ che buổi của hôm nay.
 *
 * Không bao giờ trả raw `joinUrl` — chỉ gắn `hasZoom: true` và `dur` để client
 * gọi endpoint `/zoom-join` kiểm tra khung giờ ở server.
 */
export async function loadNextSession(
	db: Db,
	orgId: string,
	classId: string,
	now: Date,
	enrollmentId?: string,
): Promise<StudentNextSession | null> {
	const todayISO = vietnamTodayISO(now);
	const rows = await db
		.select({
			date: lesson.date,
			time: lesson.time,
			dur: lesson.dur,
			topic: lesson.topic,
			status: lesson.status,
			attendance: lesson.attendance,
			zoom: lesson.zoom,
		})
		.from(lesson)
		.where(
			and(
				eq(lesson.orgId, orgId),
				eq(lesson.classId, classId),
				...(enrollmentId ? [eq(lesson.enrollmentId, enrollmentId)] : []),
				isNotNull(lesson.date),
				gte(lesson.date, addDaysISO(todayISO, -1)),
			),
		)
		.orderBy(asc(lesson.date), asc(lesson.day), asc(lesson.time));
	for (const row of rows) {
		if (row.date == null) continue;
		if (row.status === "absent" && row.attendance === "excused_shift") {
			continue;
		}
		if (
			row.date < todayISO &&
			(row.status === "cancelled" ||
				row.status === "holiday" ||
				!isRunningPastMidnight({ ...row, date: row.date }, now))
		) {
			continue;
		}
		const end = vietnamSessionEndMs(row.date, row.time, row.dur);
		// time lệch format (end == null) → không đoán, coi là chưa kết thúc
		// (phòng thủ invariant vỡ, nhất quán NaN→false với client #393).
		if (end == null || end > now.getTime()) {
			let rawJoinUrl = "";
			if (row.status !== "cancelled" && row.status !== "holiday") {
				const lessonZoom = row.zoom?.trim() ?? "";
				if (lessonZoom) {
					rawJoinUrl = lessonZoom;
				} else {
					const [meeting] = await db
						.select({ joinUrl: classSessionMeeting.joinUrl })
						.from(classSessionMeeting)
						.where(
							and(
								eq(classSessionMeeting.orgId, orgId),
								eq(classSessionMeeting.classId, classId),
								eq(classSessionMeeting.date, row.date),
							),
						)
						.limit(1);
					rawJoinUrl = meeting?.joinUrl?.trim() ?? "";
				}
			}
			const hasZoom = isValidZoomJoinUrl(rawJoinUrl);
			return {
				date: row.date,
				time: row.time,
				...(row.dur > 0 ? { dur: row.dur } : {}),
				topic: row.topic,
				...(hasZoom ? { hasZoom: true } : {}),
			};
		}
	}
	return null;
}

/**
 * Tính tiến độ buổi học per-enrollment từ bảng `lesson` cho danh sách lớp
 * của học viên. Chỉ query `lesson` cho enrollment `active` (chunk theo
 * `D1_IN_ARRAY_CHUNK` để giữ dưới trần bind param của D1); enrollment `invited`
 * luôn dùng mảng rỗng để fallback về `0 / class.sessions_total`.
 */
export async function loadStudentSessionProgressByEnrollment(
	db: Db,
	orgId: string,
	rows: readonly Pick<
		StudentClassRow,
		"enrollmentId" | "enrollmentStatus" | "sessionsTotal"
	>[],
): Promise<Map<string, StudentSessionProgress>> {
	const result = new Map<string, StudentSessionProgress>();
	if (rows.length === 0) return result;

	const activeEnrollmentIds = [
		...new Set(
			rows
				.filter((r) => r.enrollmentStatus === "active")
				.map((r) => r.enrollmentId),
		),
	];

	const lessonsByEnrollment = new Map<
		string,
		{ status: string; attendance: string | null }[]
	>();
	for (let i = 0; i < activeEnrollmentIds.length; i += D1_IN_ARRAY_CHUNK) {
		const slice = activeEnrollmentIds.slice(i, i + D1_IN_ARRAY_CHUNK);
		const chunkRows = await db
			.select({
				enrollmentId: lesson.enrollmentId,
				status: lesson.status,
				attendance: lesson.attendance,
			})
			.from(lesson)
			.where(and(eq(lesson.orgId, orgId), inArray(lesson.enrollmentId, slice)));
		for (const row of chunkRows) {
			const bucket = lessonsByEnrollment.get(row.enrollmentId) ?? [];
			bucket.push({ status: row.status, attendance: row.attendance });
			lessonsByEnrollment.set(row.enrollmentId, bucket);
		}
	}

	for (const row of rows) {
		const enrollmentLessons =
			row.enrollmentStatus === "active"
				? (lessonsByEnrollment.get(row.enrollmentId) ?? [])
				: [];
		result.set(
			row.enrollmentId,
			computeStudentSessionProgress(enrollmentLessons, row.sessionsTotal),
		);
	}
	return result;
}

export function toStudentClass(
	row: StudentClassRow,
	nextSession: StudentNextSession | null,
	teacher: StudentTeacher | null,
	progress: Pick<StudentSessionProgress, "held" | "total">,
): StudentClass {
	const type: ClassType =
		row.type === "communication" ? "communication" : "ielts";
	return {
		id: row.id,
		name: row.name,
		type,
		level: normalizeClassLevel(type, row.level),
		mode: row.mode,
		schedule: formatSchedule(row.schedule),
		sessionsDone: progress.held,
		sessionsTotal: progress.total,
		status: (row.status === "paused"
			? "paused"
			: "active") satisfies ClassStatus,
		enrollmentId: row.enrollmentId,
		// DB lưu text; lifecycle chỉ ghi 'invited' | 'active' (schema enrollment).
		enrollmentStatus: row.enrollmentStatus as EnrollmentStatus,
		nextSession,
		teacher,
	};
}

export type ClassAssignmentLoadMode =
	| "overview"
	| "class_detail"
	| "session_detail";

/**
 * Bài tập giáo viên giao cho học viên qua lớp (class_assignment targets),
 * mới nhất trước. `classId` thu hẹp về một lớp cho trang chi tiết lớp.
 */
export async function loadClassAssignmentItems(
	db: Db,
	orgId: string,
	studentId: string,
	classId?: string,
	now: Date = new Date(),
	options?: { mode?: ClassAssignmentLoadMode; testDeliveryKey?: string },
): Promise<StudentAssignment[]> {
	const mode: ClassAssignmentLoadMode = options?.mode ?? "overview";
	const visibilityPredicate =
		mode === "class_detail"
			? accessibleAssignmentFilter(now)
			: mode === "session_detail"
				? visibleAssignmentFilter(now)
				: overviewAssignmentFilter(now);

	const enrollmentJoin = db
		.select({
			id: classAssignment.id,
			title: classAssignment.title,
			classId: classAssignment.classId,
			className: classTable.name,
			classType: classTable.type,
			due: classAssignment.due,
			dueAt: classAssignment.dueAt,
			availableAt: classAssignment.availableAt,
			classStudyPackId: classAssignment.classStudyPackId,
			studyPackPackId: classStudyPack.packId,
			studyPackTitle: classStudyPack.title,
			studyPackStatus: classStudyPack.status,
			studyPackStartDate: classStudyPack.startDate,
			sessionDate: classAssignment.sessionDate,
			testDeliveryKey: classAssignment.testDeliveryKey,
			testTitle: classAssignment.testTitle,
			testPosition: classAssignment.testPosition,
			submittedAt: classAssignmentTarget.submittedAt,
			// TOS-30 #478: skill của đề — cổng học viên phân biệt nhãn chờ
			// chấm giáo viên (Writing/Speaking) với bài tự chấm.
			skill: assignmentPrompt.skill,
			writingPart: assignmentPrompt.writingPart,
			// TOS-30 #478: điểm/bài đã "Chốt trả bài" — phân biệt đã chấm với
			// đang chờ (scores luôn null trước PR #482 nên nhãn chờ chấm dính
			// mãi cả sau publish).
			gradeScores: quizAttempt.gradeScores,
			gradeScale: quizAttempt.gradeScale,
			gradedAt: quizAttempt.gradedAt,
			attemptStatus: quizAttempt.status,
			attemptSubmittedAt: quizAttempt.submittedAt,
			correctCount: quizAttempt.correctCount,
			totalQuestions: quizAttempt.totalQuestions,
		})
		.from(classAssignmentTarget)
		.innerJoin(
			classAssignment,
			and(
				eq(classAssignment.id, classAssignmentTarget.assignmentId),
				eq(classAssignment.orgId, orgId),
			),
		)
		.innerJoin(
			assignmentPrompt,
			and(
				eq(assignmentPrompt.id, classAssignment.promptId),
				eq(assignmentPrompt.orgId, orgId),
			),
		);
	const withEnrollmentScope =
		mode === "overview"
			? enrollmentJoin.innerJoin(
					enrollment,
					and(
						eq(enrollment.orgId, orgId),
						eq(enrollment.classId, classAssignment.classId),
						eq(enrollment.studentId, studentId),
						eq(enrollment.status, "active"),
					),
				)
			: enrollmentJoin;
	const targetRows = await withEnrollmentScope
		.leftJoin(classTable, eq(classAssignment.classId, classTable.id))
		.leftJoin(
			classStudyPack,
			and(
				eq(classStudyPack.id, classAssignment.classStudyPackId),
				eq(classStudyPack.orgId, orgId),
			),
		)
		.leftJoin(
			quizAttempt,
			and(
				eq(quizAttempt.orgId, orgId),
				eq(quizAttempt.assignmentId, classAssignment.id),
				eq(quizAttempt.studentId, classAssignmentTarget.studentId),
			),
		)
		.where(
			and(
				eq(classAssignmentTarget.orgId, orgId),
				eq(classAssignmentTarget.studentId, studentId),
				visibilityPredicate,
				classId === undefined
					? undefined
					: eq(classAssignment.classId, classId),
				options?.testDeliveryKey === undefined
					? undefined
					: eq(classAssignment.testDeliveryKey, options.testDeliveryKey),
			),
		)
		.orderBy(desc(classAssignment.createdAt));

	const packItemMetaById = new Map<
		string,
		{ dayIndex: number; position: number }
	>();
	const fallbackDayIndexByAssignmentId = new Map<string, number>();
	const fallbackPositionByAssignmentId = new Map<string, number>();

	if (mode === "class_detail") {
		const uniquePackIds = [
			...new Set(
				targetRows
					.map((r) => r.studyPackPackId)
					.filter((id): id is string => Boolean(id)),
			),
		];
		for (let i = 0; i < uniquePackIds.length; i += D1_IN_ARRAY_CHUNK) {
			const slice = uniquePackIds.slice(i, i + D1_IN_ARRAY_CHUNK);
			const itemRows = await db
				.select({
					id: studyPackItem.id,
					dayIndex: studyPackItem.dayIndex,
					position: studyPackItem.position,
				})
				.from(studyPackItem)
				.where(inArray(studyPackItem.packId, slice));
			for (const itemRow of itemRows) {
				packItemMetaById.set(itemRow.id, {
					dayIndex: itemRow.dayIndex,
					position: itemRow.position,
				});
			}
		}

		// Lazy fallback chỉ chạy khi có ít nhất 1 bài bộ đề thiếu item trong studyPackItem
		// (ví dụ template pack đã bị chỉnh sửa/xoá item sau khi gán vào lớp).
		const missingMetaRows = targetRows.filter((row) => {
			if (!row.classStudyPackId) return false;
			const itemId = extractPackItemIdFromAssignmentId(
				row.classStudyPackId,
				row.id,
			);
			return !itemId || !packItemMetaById.has(itemId);
		});

		if (missingMetaRows.length > 0) {
			const missingMetaIds = new Set(missingMetaRows.map((row) => row.id));
			const fallbackClassIds = [
				...new Set(missingMetaRows.map((row) => row.classId)),
			];
			const holidaysByClass = await loadExistingHolidayDates(
				db,
				orgId,
				fallbackClassIds,
			);
			const dayIndexByPackAndDate = new Map<string, Map<string, number>>();
			const matchedRowsByPack = new Map<string, typeof targetRows>();
			const missingRowsByPackAndDue = new Map<string, typeof targetRows>();

			for (const row of targetRows) {
				if (!row.classStudyPackId) continue;
				const list = matchedRowsByPack.get(row.classStudyPackId) ?? [];
				list.push(row);
				matchedRowsByPack.set(row.classStudyPackId, list);

				if (missingMetaIds.has(row.id)) {
					const key = `${row.classStudyPackId}|${row.due}`;
					const dueList = missingRowsByPackAndDue.get(key) ?? [];
					dueList.push(row);
					missingRowsByPackAndDue.set(key, dueList);
				}
			}

			for (const [classPackId, packRows] of matchedRowsByPack) {
				const firstRow = packRows[0];
				if (
					!firstRow?.studyPackStartDate ||
					!/^\d{4}-\d{2}-\d{2}$/.test(firstRow.studyPackStartDate)
				) {
					continue;
				}
				const classHolidays =
					holidaysByClass.get(firstRow.classId) ?? new Map<string, string>();
				const schedule = computeStudyPackSchedule(
					firstRow.studyPackStartDate,
					MAX_PACK_DAYS,
					classHolidays,
				);
				const dateMap = new Map<string, number>();
				for (const [dayIdx, dateISO] of schedule.dateByDayIndex) {
					dateMap.set(dateISO, dayIdx);
				}
				// Ưu tiên ánh xạ ngày từ item còn khớp trong studyPackItem (nếu có)
				for (const row of packRows) {
					const itemId = extractPackItemIdFromAssignmentId(classPackId, row.id);
					const meta = itemId ? packItemMetaById.get(itemId) : undefined;
					if (meta && row.due) {
						dateMap.set(row.due, meta.dayIndex);
					}
				}
				dayIndexByPackAndDate.set(classPackId, dateMap);
			}

			for (const [, group] of missingRowsByPackAndDue) {
				const sortedGroup = [...group].sort((a, b) => a.id.localeCompare(b.id));
				for (let idx = 0; idx < sortedGroup.length; idx += 1) {
					const row = sortedGroup[idx];
					if (!row?.classStudyPackId) continue;
					const resolvedDay = dayIndexByPackAndDate
						.get(row.classStudyPackId)
						?.get(row.due);
					if (resolvedDay !== undefined) {
						fallbackDayIndexByAssignmentId.set(row.id, resolvedDay);
						fallbackPositionByAssignmentId.set(row.id, idx);
					}
				}
			}
		}
	}

	return targetRows.map((row) => {
		// Chỉ lộ `scores` khi ĐÚNG shape IELTS Writing (Speaking lưu key
		// fluency/pronunciation — safeParse fail → null; trạng thái "đã chấm"
		// của Speaking do `gradedAt` lo, tránh vỡ zod ở client).
		const parsedScores = studentAssignmentScoresSchema.safeParse(
			row.gradeScores,
		);
		const itemId = row.classStudyPackId
			? extractPackItemIdFromAssignmentId(row.classStudyPackId, row.id)
			: null;
		const packItemMeta = itemId ? packItemMetaById.get(itemId) : undefined;
		const resolvedDayIndex =
			packItemMeta?.dayIndex ?? fallbackDayIndexByAssignmentId.get(row.id);
		const resolvedPosition =
			packItemMeta?.position ?? fallbackPositionByAssignmentId.get(row.id);
		const normalizedPackStatus =
			row.studyPackStatus === "active" || row.studyPackStatus === "cancelled"
				? row.studyPackStatus
				: null;
		const resolvedClassType: ClassType | undefined =
			row.classType === "communication"
				? "communication"
				: row.classType === "ielts"
					? "ielts"
					: undefined;

		const isComm100 =
			resolvedClassType === "communication" &&
			row.gradeScale === "communication_100" &&
			row.gradeScores !== null &&
			row.gradedAt !== null &&
			Object.keys(row.gradeScores).length > 0;
		const commScore =
			isComm100 && row.gradeScores
				? communicationOverallScore(Object.values(row.gradeScores))
				: null;

		// Các danh sách khác không hiện điểm tự chấm nên không mang theo.
		const objectiveScore =
			options?.testDeliveryKey !== undefined &&
			row.attemptStatus === "submitted"
				? normalizeObjectiveScore(row.correctCount, row.totalQuestions)
				: null;

		return {
			id: row.id,
			title: sanitizeStudentDisplayTitle(row.title, resolvedClassType),
			source: "class_assignment" as const,
			classId: row.classId,
			className: row.className ?? null,
			...(resolvedClassType ? { classType: resolvedClassType } : {}),
			due: row.due,
			dueAt: row.dueAt ? row.dueAt.toISOString() : null,
			submittedAt:
				row.attemptStatus === "submitted" && row.attemptSubmittedAt
					? row.attemptSubmittedAt.toISOString()
					: (row.submittedAt ?? null),
			scores:
				classTypeUsesBand(resolvedClassType) && parsedScores.success
					? parsedScores.data
					: null,
			skill: row.skill,
			gradedAt: row.gradedAt ? row.gradedAt.toISOString() : null,
			...(isComm100 && commScore !== null
				? {
						gradeScale: "communication_100" as const,
						gradeScore: commScore,
						gradeCriteria: row.gradeScores,
					}
				: {}),
			...(row.writingPart !== null ? { hasWriting: true } : {}),
			...(objectiveScore ? { objectiveScore } : {}),
			...testDeliveryOf({
				...row,
				testTitle:
					row.testTitle &&
					sanitizeStudentDisplayTitle(row.testTitle, resolvedClassType),
			}),
			...(row.sessionDate != null ? { sessionDate: row.sessionDate } : {}),
			...(row.classStudyPackId != null
				? {
						classStudyPackId: row.classStudyPackId,
						studyPackTitle: row.studyPackTitle
							? sanitizeStudentDisplayTitle(
									row.studyPackTitle,
									resolvedClassType,
								)
							: null,
						studyPackStatus: normalizedPackStatus,
					}
				: {}),
			...(row.availableAt != null
				? { availableAt: row.availableAt.toISOString() }
				: {}),
			...(mode === "class_detail" && resolvedDayIndex !== undefined
				? {
						studyPackDayIndex: resolvedDayIndex,
						studyPackPosition: resolvedPosition ?? 0,
					}
				: {}),
		};
	});
}

/** Số bài học viên phải làm: các phần của một bộ đề tính là một. */
export function countAssignedWork(
	items: readonly Pick<StudentAssignment, "id" | "testDelivery">[],
): number {
	return new Set(items.map((item) => item.testDelivery?.key ?? item.id)).size;
}

/** Hạng trạng thái trong một slot legacy: buổi đã diễn ra trước, rồi buổi
 * huỷ, rồi buổi sắp tới — cùng quy ước prefix của app giáo viên
 * (`apps/web/src/lib/class-sessions.ts`). */
const LEGACY_STATUS_RANK: Record<string, number> = {
	completed: 0,
	absent: 0,
	cancelled: 1,
	upcoming: 2,
};

/**
 * Thứ tự hiển thị buổi học của một enrollment. Lớp có ngày: theo ngày (row
 * đã sắp sẵn bởi query). Lớp legacy (`date` null theo cả lớp): row không có
 * danh tính buổi, nên nhóm theo slot (thứ + giờ), sắp trong slot theo hạng
 * trạng thái, rồi xen kẽ các slot (T2, T4, T2, T4…) để danh sách gần đúng
 * trình tự thời gian thay vì dồn hết buổi Thứ Hai lên trước.
 */
export function orderStudentLessons(
	lessons: StudentClassLesson[],
): StudentClassLesson[] {
	if (lessons.every((l) => l.date != null)) return lessons;

	const slots = new Map<string, StudentClassLesson[]>();
	for (const l of lessons) {
		const key = `${l.day}|${l.time}`;
		const slot = slots.get(key) ?? [];
		slot.push(l);
		slots.set(key, slot);
	}
	const rank = (l: StudentClassLesson) => LEGACY_STATUS_RANK[l.status] ?? 2;
	const ordered = [...slots.values()].map((slot) =>
		slot.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id)),
	);

	const result: StudentClassLesson[] = [];
	for (let i = 0; result.length < lessons.length; i++) {
		for (const slot of ordered) {
			const l = slot[i];
			if (l) result.push(l);
		}
	}
	return result;
}

export interface ClassSessionMeetingProjection {
	classId: string;
	date: string;
	joinUrl: string;
	recordingUrl: string;
	recordingPassword: string | null;
	recordingStatus: string;
	recordingStorageKey?: string | null;
	recordingExpiresAt?: Date | null;
}

const VALID_RECORDING_STATUSES = new Set<string>(RECORDING_STATUSES);

/**
 * Gắn `hasZoom` (kiểm tra `lesson.zoom`, fallback `class_session_meeting.joinUrl` —
 * không bao giờ trả raw `joinUrl` trên payload danh sách/chi tiết) và metadata
 * recording (nguồn R2 hoặc link ngoài, hạn 90 ngày, trạng thái hết hạn) vào item
 * buổi học của học viên — tuyệt đối không lộ `recordingStorageKey`,
 * `recordingError` hay `recordingZoomTrashStatus`.
 * Buổi đã `cancelled` hoặc `holiday`, hoặc buổi legacy chưa gắn ngày (`date == null`),
 * không đánh dấu `hasZoom`.
 */
export function toStudentClassLessonWithMeeting(
	row: {
		id: string;
		date: string | null;
		day: number;
		time: string;
		dur: number;
		status: string;
		attendance?: string | null;
		topic: string;
		zoom?: string;
	},
	meeting?: ClassSessionMeetingProjection,
	now: Date = new Date(),
	absenceInfo?: {
		absenceShiftedToDate?: string | null;
		makeupFromDate?: string | null;
	},
): StudentClassLesson {
	const safeAttendance =
		row.attendance &&
		(ATTENDANCE_STATUSES as readonly string[]).includes(row.attendance)
			? (row.attendance as AttendanceStatus)
			: undefined;
	const isInactive = row.status === "cancelled" || row.status === "holiday";
	const rawJoinUrl = !isInactive
		? row.zoom?.trim() || meeting?.joinUrl?.trim() || ""
		: "";
	const hasZoom = row.date != null && isValidZoomJoinUrl(rawJoinUrl);

	const isExpiredKey = Boolean(
		meeting?.recordingStorageKey &&
			meeting.recordingExpiresAt &&
			meeting.recordingExpiresAt.getTime() <= now.getTime(),
	);
	const hasRecordingVideo =
		!isInactive && Boolean(meeting?.recordingStorageKey) && !isExpiredKey;
	const rawRecStatus = isExpiredKey ? "expired" : meeting?.recordingStatus;
	const recordingStatus =
		!isInactive &&
		rawRecStatus &&
		rawRecStatus !== "none" &&
		VALID_RECORDING_STATUSES.has(rawRecStatus)
			? (rawRecStatus as RecordingStatus)
			: undefined;
	const isExpired = recordingStatus === "expired" || isExpiredKey;
	const rawRecordingUrl =
		!isInactive && !hasRecordingVideo && !isExpired
			? meeting?.recordingUrl?.trim() || ""
			: "";
	const recordingUrl =
		rawRecordingUrl && isSafeMaterialUrl(rawRecordingUrl)
			? rawRecordingUrl
			: "";
	const recordingPassword =
		recordingUrl && meeting?.recordingPassword ? meeting.recordingPassword : "";
	const recordingSource: RecordingSource | undefined = hasRecordingVideo
		? "r2"
		: recordingUrl
			? "external"
			: undefined;
	const recordingExpiresAt =
		!isInactive &&
		(hasRecordingVideo || recordingStatus === "expired") &&
		meeting?.recordingExpiresAt
			? meeting.recordingExpiresAt.toISOString()
			: undefined;

	return {
		id: row.id,
		date: row.date,
		day: row.day,
		time: row.time,
		dur: row.dur,
		status: row.status,
		...(safeAttendance !== undefined ? { attendance: safeAttendance } : {}),
		...(absenceInfo?.absenceShiftedToDate
			? { absenceShiftedToDate: absenceInfo.absenceShiftedToDate }
			: {}),
		...(absenceInfo?.makeupFromDate
			? { makeupFromDate: absenceInfo.makeupFromDate }
			: {}),
		topic: row.topic,
		...(hasZoom ? { hasZoom: true } : {}),
		...(recordingUrl ? { recordingUrl } : {}),
		...(recordingPassword ? { recordingPassword } : {}),
		...(recordingStatus ? { recordingStatus } : {}),
		...(recordingSource ? { recordingSource } : {}),
		...(recordingExpiresAt ? { recordingExpiresAt } : {}),
		...(hasRecordingVideo ? { hasRecordingVideo: true } : {}),
	};
}
