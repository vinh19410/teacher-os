import type { ClassAssignmentExamLock } from "@teacher-os/api/contracts";
import {
	addDaysISO,
	vietnamDateKeyOf,
	vietnamDateTimeMs,
	vietnamTodayISO,
} from "@teacher-os/api/vietnam-date";
import {
	classAssignment,
	classAssignmentTarget,
	classTable,
	enrollment,
	lesson,
} from "@teacher-os/db/schema/index";
import {
	and,
	eq,
	gte,
	inArray,
	isNull,
	lte,
	notLike,
	type SQL,
	sql,
} from "drizzle-orm";
import type { Db } from "../../app";
import { loadMaintenanceRow } from "../maintenance";
import {
	emitNotifications,
	type NotificationDeps,
} from "../notifications/emit";
import type { NotificationEvent } from "../notifications/templates";
import { assignmentsBulkPublishedEvents } from "../notifications/templates";
import { loadClassCurriculumSummary } from "../session-curriculum-materials";

/**
 * Mốc `available_at` của bài giao cho buổi thi chưa mở. Giờ mở thật KHÔNG lưu ở
 * đây mà tính từ lịch lúc cần, nên dời, hủy hay nghỉ lễ không làm lộ đề ở giờ cũ.
 */
export const EXAM_LOCKED_UNTIL = new Date("9999-12-31T00:00:00.000Z");

/** Buổi thi đã bắt đầu lâu hơn khoảng này thì không tự mở nữa, giáo viên quyết định. */
const AUTO_OPEN_WINDOW_MS = 24 * 60 * 60_000;
const ID_CHUNK = 50;

export type ExamLock = ClassAssignmentExamLock;

export function isExamLocked(availableAt: Date | null): boolean {
	return availableAt?.getTime() === EXAM_LOCKED_UNTIL.getTime();
}

export function isExamKind(kind: string): boolean {
	return kind === "midterm" || kind === "final";
}

/**
 * Giờ bắt đầu (ms) của các buổi thi còn diễn ra trong lớp, theo ngày. Loại buổi
 * suy từ giáo trình theo lịch hiện tại; buổi bị hủy, nghỉ lễ hoặc mọi học viên
 * đều dời thì không có mặt.
 */
export async function loadExamSessionStarts(
	db: Db,
	orgId: string,
	classId: string,
): Promise<Map<string, number>> {
	const { byDate } = await loadClassCurriculumSummary(db, orgId, classId);
	const examDates = [...byDate]
		.filter(([, entry]) => isExamKind(entry.kind))
		.map(([date]) => date);
	const starts = new Map<string, number>();
	for (let i = 0; i < examDates.length; i += ID_CHUNK) {
		const rows = await db
			.select({
				date: lesson.date,
				time: lesson.time,
				status: lesson.status,
				attendance: lesson.attendance,
			})
			.from(lesson)
			.where(
				and(
					eq(lesson.orgId, orgId),
					eq(lesson.classId, classId),
					inArray(lesson.date, examDates.slice(i, i + ID_CHUNK)),
				),
			);
		for (const row of rows) {
			if (row.date === null) continue;
			if (row.status === "holiday" || row.status === "cancelled") continue;
			if (row.status === "absent" && row.attendance === "excused_shift") {
				continue;
			}
			const startMs = vietnamDateTimeMs(row.date, row.time);
			if (!Number.isFinite(startMs)) continue;
			const known = starts.get(row.date);
			if (known === undefined || startMs < known) starts.set(row.date, startMs);
		}
	}
	return starts;
}

/** Giờ mở nếu bài giao cho `sessionDate` phải chờ buổi thi; null = mở ngay. */
export async function findUpcomingExamStart(
	db: Db,
	orgId: string,
	classId: string,
	sessionDate: string | null,
	now: Date,
): Promise<number | null> {
	if (sessionDate === null || sessionDate < vietnamTodayISO(now)) return null;
	const starts = await loadExamSessionStarts(db, orgId, classId);
	const startMs = starts.get(sessionDate);
	return startMs !== undefined && startMs > now.getTime() ? startMs : null;
}

/** Trạng thái khóa để giáo viên xem, theo id; bài không khóa thì không có mặt. */
export async function describeExamLocks(
	db: Db,
	orgId: string,
	rows: ReadonlyArray<{
		id: string;
		classId: string;
		sessionDate: string | null;
		availableAt: Date | null;
	}>,
	now: Date,
): Promise<Map<string, ExamLock>> {
	const locked = rows.filter((row) => isExamLocked(row.availableAt));
	const activeClassIds = new Set<string>();
	const classIds = [...new Set(locked.map((row) => row.classId))];
	for (let i = 0; i < classIds.length; i += ID_CHUNK) {
		const active = await db
			.select({ id: classTable.id })
			.from(classTable)
			.where(
				and(
					eq(classTable.orgId, orgId),
					eq(classTable.status, "active"),
					inArray(classTable.id, classIds.slice(i, i + ID_CHUNK)),
				),
			);
		for (const row of active) activeClassIds.add(row.id);
	}
	const startsByClass = new Map(
		await Promise.all(
			[...activeClassIds].map(
				async (classId) =>
					[classId, await loadExamSessionStarts(db, orgId, classId)] as const,
			),
		),
	);
	return new Map(
		locked.map((row) => {
			const startMs =
				row.sessionDate === null
					? undefined
					: startsByClass.get(row.classId)?.get(row.sessionDate);
			const canOpenItself =
				startMs !== undefined && startMs > now.getTime() - AUTO_OPEN_WINDOW_MS;
			return [
				row.id,
				{ opensAt: canOpenItself ? new Date(startMs).toISOString() : null },
			];
		}),
	);
}

interface OpenedAssignment {
	id: string;
	classId: string;
	title: string;
	due: string;
	dueAt: Date | null;
	sessionDate: string | null;
}

/**
 * Mở các bài còn khóa khớp `where`. Mốc khóa là điều kiện của câu UPDATE nên mỗi
 * bài chỉ có một lượt mở thành công, và chỉ lượt đó được gửi thông báo. Hạn đã
 * qua lúc mở được nâng lên 23:59 ngày mở để học viên không bị tính trễ ngay.
 */
async function openLocked(
	db: Db,
	openAt: Date,
	where: SQL | undefined,
): Promise<OpenedAssignment[]> {
	const openDay = vietnamDateKeyOf(openAt);
	const endOfOpenDay = vietnamDateTimeMs(openDay, "23:59");
	const dueIsOver = sql`(${classAssignment.dueAt} IS NOT NULL AND ${classAssignment.dueAt} <= ${openAt.getTime()})`;
	return db
		.update(classAssignment)
		.set({
			availableAt: openAt,
			due: sql`CASE WHEN ${dueIsOver} THEN ${openDay} ELSE ${classAssignment.due} END`,
			dueAt: sql`CASE WHEN ${dueIsOver} THEN ${endOfOpenDay} ELSE ${classAssignment.dueAt} END`,
		})
		.where(
			and(
				isNull(classAssignment.classStudyPackId),
				eq(classAssignment.availableAt, EXAM_LOCKED_UNTIL),
				where,
			),
		)
		.returning({
			id: classAssignment.id,
			classId: classAssignment.classId,
			title: classAssignment.title,
			due: classAssignment.due,
			dueAt: classAssignment.dueAt,
			sessionDate: classAssignment.sessionDate,
		});
}

/** Một thông báo cho mỗi học viên, chỉ gồm các bài được giao cho chính họ. */
async function buildOpenedEvents(
	db: Db,
	orgId: string,
	opened: readonly OpenedAssignment[],
	openAt: Date,
	studentOrigin: string | undefined,
): Promise<NotificationEvent[]> {
	const first = opened[0];
	if (!first) return [];
	const [cls] = await db
		.select({ name: classTable.name })
		.from(classTable)
		.where(and(eq(classTable.id, first.classId), eq(classTable.orgId, orgId)))
		.limit(1);
	const targets: Array<{ assignmentId: string; studentId: string }> = [];
	for (let i = 0; i < opened.length; i += ID_CHUNK) {
		targets.push(
			...(await db
				.select({
					assignmentId: classAssignmentTarget.assignmentId,
					studentId: classAssignmentTarget.studentId,
				})
				.from(classAssignmentTarget)
				.innerJoin(
					enrollment,
					and(
						eq(enrollment.orgId, orgId),
						eq(enrollment.classId, first.classId),
						eq(enrollment.studentId, classAssignmentTarget.studentId),
						eq(enrollment.status, "active"),
					),
				)
				.where(
					and(
						eq(classAssignmentTarget.orgId, orgId),
						inArray(
							classAssignmentTarget.assignmentId,
							opened.slice(i, i + ID_CHUNK).map((a) => a.id),
						),
						isNull(classAssignmentTarget.submittedAt),
						notLike(classAssignmentTarget.studentId, "demo-student:%"),
					),
				)),
		);
	}
	const idsByStudent = new Map<string, Set<string>>();
	for (const target of targets) {
		const ids = idsByStudent.get(target.studentId) ?? new Set<string>();
		ids.add(target.assignmentId);
		idsByStudent.set(target.studentId, ids);
	}
	const groups = new Map<
		string,
		{ items: OpenedAssignment[]; studentIds: string[] }
	>();
	for (const [studentId, ids] of idsByStudent) {
		const items = opened.filter((a) => ids.has(a.id));
		const key = items.map((a) => a.id).join("|");
		const group = groups.get(key) ?? { items, studentIds: [] };
		group.studentIds.push(studentId);
		groups.set(key, group);
	}
	return [...groups.values()].flatMap(({ items, studentIds }) => {
		// Thông báo gộp chỉ có một dòng hạn: lấy hạn sớm nhất để không ai bị trễ.
		const soonest = items.reduce((a, b) =>
			(b.dueAt?.getTime() ?? Number.POSITIVE_INFINITY) <
			(a.dueAt?.getTime() ?? Number.POSITIVE_INFINITY)
				? b
				: a,
		);
		return assignmentsBulkPublishedEvents({
			batchId: `exam:${first.classId}:${openAt.getTime()}:${items[0]?.id}`,
			classId: first.classId,
			className: cls?.name ?? "",
			sessionDate: items.every((a) => a.sessionDate === first.sessionDate)
				? first.sessionDate
				: null,
			items: items.map((a) => ({ id: a.id, title: a.title })),
			due: soonest.due,
			dueAt: soonest.dueAt?.toISOString() ?? null,
			studentIds,
			studentOrigin,
		});
	});
}

/** Lỗi thông báo không được làm hỏng việc mở bài đã ghi xong. */
async function announceOpened(
	db: Db,
	orgId: string,
	opened: readonly OpenedAssignment[],
	openAt: Date,
	getNotificationDeps: () => NotificationDeps,
): Promise<number> {
	try {
		const notificationDeps = getNotificationDeps();
		const events = await buildOpenedEvents(
			db,
			orgId,
			opened,
			openAt,
			notificationDeps.studentOrigin,
		);
		const sent = await emitNotifications(notificationDeps, orgId, events);
		return sent.createdIds.length;
	} catch (error) {
		console.error("[exam-release] notification failed (papers stay open):", {
			error: error instanceof Error ? error.name : "unknown",
		});
		return 0;
	}
}

/**
 * Mở mọi bài đã tới giờ thi, của một học viên (khi họ tải trang) hoặc của cả hệ
 * thống (cron). Chỉ xét buổi hôm qua và hôm nay nên truy vấn thường rỗng.
 */
export async function openDueExamAssignments(
	db: Db,
	scope: { orgId: string; studentId: string } | "all",
	now: Date,
	getNotificationDeps: () => NotificationDeps,
): Promise<number> {
	const today = vietnamTodayISO(now);
	const waiting = await db
		.selectDistinct({
			orgId: classAssignment.orgId,
			classId: classAssignment.classId,
			sessionDate: classAssignment.sessionDate,
		})
		.from(classAssignment)
		.innerJoin(
			classTable,
			and(
				eq(classTable.id, classAssignment.classId),
				eq(classTable.orgId, classAssignment.orgId),
				eq(classTable.status, "active"),
			),
		)
		.where(
			and(
				isNull(classAssignment.classStudyPackId),
				eq(classAssignment.availableAt, EXAM_LOCKED_UNTIL),
				gte(classAssignment.sessionDate, addDaysISO(today, -1)),
				lte(classAssignment.sessionDate, today),
				scope === "all"
					? undefined
					: and(
							eq(classAssignment.orgId, scope.orgId),
							sql`${classAssignment.classId} IN (SELECT e.class_id FROM ${enrollment} e WHERE e.org_id = ${scope.orgId} AND e.student_id = ${scope.studentId} AND e.status = 'active')`,
						),
			),
		);
	const startsByClass = new Map<string, Map<string, number>>();
	let openedCount = 0;
	for (const { orgId, classId, sessionDate } of waiting) {
		if (sessionDate === null) continue;
		const starts =
			startsByClass.get(classId) ??
			(await loadExamSessionStarts(db, orgId, classId));
		startsByClass.set(classId, starts);
		const startMs = starts.get(sessionDate);
		if (
			startMs === undefined ||
			startMs > now.getTime() ||
			startMs <= now.getTime() - AUTO_OPEN_WINDOW_MS
		) {
			continue;
		}
		const openAt = new Date(startMs);
		const opened = await openLocked(
			db,
			openAt,
			and(
				eq(classAssignment.orgId, orgId),
				eq(classAssignment.classId, classId),
				eq(classAssignment.sessionDate, sessionDate),
			),
		);
		openedCount += opened.length;
		await announceOpened(db, orgId, opened, openAt, getNotificationDeps);
	}
	return openedCount;
}

export type ReleaseExamAssignmentsResult =
	| { ok: true; releasedIds: string[]; notifiedStudentCount: number }
	| { ok: false };

/** Giáo viên mở sớm cho cả lớp. Có id không thuộc lớp thì không mở bài nào. */
export async function releaseExamAssignments(
	db: Db,
	orgId: string,
	classId: string,
	assignmentIds: readonly string[],
	now: Date,
	getNotificationDeps: () => NotificationDeps,
): Promise<ReleaseExamAssignmentsResult> {
	const ids = [...new Set(assignmentIds)];
	const inThisClass = and(
		eq(classAssignment.orgId, orgId),
		eq(classAssignment.classId, classId),
		inArray(classAssignment.id, ids),
	);
	const known = await db
		.select({ id: classAssignment.id })
		.from(classAssignment)
		.where(and(inThisClass, isNull(classAssignment.classStudyPackId)));
	if (known.length !== ids.length) return { ok: false };
	const opened = await openLocked(db, now, inThisClass);
	return {
		ok: true,
		releasedIds: opened.map((a) => a.id),
		notifiedStudentCount: await announceOpened(
			db,
			orgId,
			opened,
			now,
			getNotificationDeps,
		),
	};
}

/**
 * Lượt cron. Đang bảo trì thì chưa mở: học viên không vào được mà đã nhận thông
 * báo. Lượt đầu tiên sau bảo trì sẽ mở và báo.
 */
export async function runExamReleaseCron(
	deps: Omit<NotificationDeps, "mailer"> & {
		getMailer?: () => NotificationDeps["mailer"];
		now?: () => Date;
	},
): Promise<number> {
	if ((await loadMaintenanceRow(deps.db))?.enabled) return 0;
	const { getMailer, now, ...notificationDeps } = deps;
	return openDueExamAssignments(deps.db, "all", now?.() ?? new Date(), () => ({
		...notificationDeps,
		mailer: getMailer?.(),
	}));
}
