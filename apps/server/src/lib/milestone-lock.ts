import type {
	StudentAssignment,
	StudentClassLesson,
	StudentNextSession,
} from "@teacher-os/api/contracts";
import type { TuitionCoverage } from "@teacher-os/api/invoice-email";
import {
	isTuitionMilestoneLocked,
	MILESTONE_LOCKED_CODE,
	MILESTONE_LOCKED_MESSAGE,
	type TuitionInstallment,
} from "@teacher-os/api/tuition-milestone";
import { classTable } from "@teacher-os/db/schema/class";
import { enrollment } from "@teacher-os/db/schema/enrollment";
import { invoice } from "@teacher-os/db/schema/invoice";
import { attendanceAbsenceShift } from "@teacher-os/db/schema/lesson";
import { and, eq, gt, inArray, type SQL, sql } from "drizzle-orm";
import type { Db } from "../app";
import {
	type ClassCurriculumSessionEntry,
	type ClassCurriculumSummary,
	loadClassCurriculumSummary,
} from "./session-curriculum-materials";

/** Body 403 chung cho mọi route mở nội dung của buổi đang khóa. */
export const MILESTONE_LOCKED_ERROR = {
	error: MILESTONE_LOCKED_MESSAGE,
	code: MILESTONE_LOCKED_CODE,
};

export interface MilestoneLock {
	/** Ngày thi giữa kỳ; các buổi sau ngày này bị khóa. */
	midtermDate: string;
	covers(date: string | null | undefined): boolean;
	/**
	 * Bài giáo trình xếp vào ngày này mà học viên được xem tới đâu. Buổi bù của
	 * chặng 1 vẫn mở, nhưng nếu giáo trình xếp bài chặng 2 vào ngày đó thì chỉ
	 * còn tên bài.
	 */
	visibleCurriculum(
		date: string | null,
		entry: ClassCurriculumSessionEntry | undefined,
	): ClassCurriculumSessionEntry | undefined;
}

export type MilestoneLocks = ReadonlyMap<string, MilestoneLock>;

/**
 * Tổng tiền đã thu theo cặp lớp–học viên, cùng cách tính `invoiceReceived` của
 * trang Doanh thu. Gộp cả các lần ghi danh trước: học viên rời lớp rồi quay lại
 * có enrollment mới, nhưng tiền đã đóng cho lớp đó vẫn là tiền đã đóng.
 */
export function buildClassPaidQuery(
	db: Db,
	orgId: string,
	where?: SQL | undefined,
) {
	return db
		.select({
			classId: enrollment.classId,
			studentId: enrollment.studentId,
			paid: sql<number>`sum(case when ${invoice.status} = 'paid' then ${invoice.amount} else min(${invoice.paidAmount}, ${invoice.amount}) end)`
				.mapWith(Number)
				.as("paid_total"),
		})
		.from(invoice)
		.innerJoin(
			enrollment,
			and(
				eq(enrollment.id, invoice.enrollmentId),
				eq(enrollment.orgId, invoice.orgId),
			),
		)
		.where(and(eq(invoice.orgId, orgId), where))
		.groupBy(enrollment.classId, enrollment.studentId);
}

/** Ngày của buổi thi giữa kỳ đầu tiên theo lịch hiện tại; null = không có. */
export function findFirstMidtermDate(
	curriculum: ClassCurriculumSummary,
): string | null {
	let first: string | null = null;
	for (const [date, entry] of curriculum.byDate) {
		if (entry.kind !== "midterm") continue;
		if (first === null || date < first) first = date;
	}
	return first;
}

/**
 * Các buổi mà một lần đóng học phí chi trả, chia ở đúng buổi giữa kỳ mà khóa
 * chặng 2 dùng. null = lịch lớp chưa cho biết buổi nào.
 */
export function findInstallmentCoverage(
	curriculum: ClassCurriculumSummary,
	installment: TuitionInstallment,
): TuitionCoverage | null {
	const midtermDate = findFirstMidtermDate(curriculum);
	if (midtermDate === null) return null;
	const dates = [...curriculum.byDate.keys()].sort();
	const midtermIndex = dates.indexOf(midtermDate);
	const fromIndex = installment === 1 ? 0 : midtermIndex + 1;
	const fromDate = dates[fromIndex];
	if (!fromDate) return null;
	return {
		fromSession: fromIndex + 1,
		fromDate,
		midterm:
			installment === 1
				? { session: midtermIndex + 1, date: midtermDate }
				: null,
	};
}

/**
 * Các buổi của từng lần đóng để ghi vào email hóa đơn. Mỗi lớp chỉ tải giáo
 * trình một lần; lỗi thì email thiếu dòng này chứ không bị chặn.
 */
export function createInstallmentCoverageLoader(db: Db, orgId: string) {
	const curricula = new Map<string, Promise<ClassCurriculumSummary | null>>();
	return async (
		classId: string,
		installment: TuitionInstallment,
	): Promise<TuitionCoverage | null> => {
		let loading = curricula.get(classId);
		if (!loading) {
			loading = loadClassCurriculumSummary(db, orgId, classId).catch(
				(error) => {
					console.error(
						"[invoices] failed to load the sessions a payment covers:",
						error instanceof Error ? error.message : String(error),
					);
					return null;
				},
			);
			curricula.set(classId, loading);
		}
		const curriculum = await loading;
		return curriculum && findInstallmentCoverage(curriculum, installment);
	};
}

/**
 * Các lớp mà học viên đang bị khóa chặng 2, theo `classId`. Học viên đã đóng đủ
 * chỉ tốn hai truy vấn nhẹ; giáo trình chỉ được tải cho lớp chưa đủ học phí.
 */
export async function loadMilestoneLocks(
	db: Db,
	orgId: string,
	studentId: string,
	options: {
		classId?: string;
		/** Giáo trình nơi gọi đã tải sẵn, để không tải hai lần. */
		loadCurriculum?: (classId: string) => Promise<ClassCurriculumSummary>;
	} = {},
): Promise<MilestoneLocks> {
	const inClass = options.classId
		? eq(enrollment.classId, options.classId)
		: undefined;
	const [candidates, paidRows] = await Promise.all([
		db
			.select({
				enrollmentId: enrollment.id,
				classId: enrollment.classId,
				tuitionFee: classTable.tuitionFee,
				unlockedAt: enrollment.milestoneTwoUnlockedAt,
			})
			.from(enrollment)
			.innerJoin(
				classTable,
				and(
					eq(classTable.id, enrollment.classId),
					eq(classTable.orgId, enrollment.orgId),
					gt(classTable.tuitionFee, 0),
				),
			)
			.where(
				and(
					eq(enrollment.orgId, orgId),
					eq(enrollment.studentId, studentId),
					eq(enrollment.status, "active"),
					inClass,
				),
			),
		buildClassPaidQuery(
			db,
			orgId,
			and(eq(enrollment.studentId, studentId), inClass),
		),
	]);
	const paidByClass = new Map(paidRows.map((row) => [row.classId, row.paid]));
	const unpaid = candidates.filter(
		(row) =>
			row.unlockedAt === null &&
			isTuitionMilestoneLocked({
				tuitionFee: row.tuitionFee,
				paid: paidByClass.get(row.classId) ?? 0,
			}),
	);
	const locks = new Map<string, MilestoneLock>();
	if (unpaid.length === 0) return locks;

	const loadCurriculum =
		options.loadCurriculum ??
		((classId: string) => loadClassCurriculumSummary(db, orgId, classId));
	const [curricula, makeups] = await Promise.all([
		Promise.all(unpaid.map((row) => loadCurriculum(row.classId))),
		db
			.select({
				classId: attendanceAbsenceShift.classId,
				originalDate: attendanceAbsenceShift.originalDate,
				makeupDate: attendanceAbsenceShift.makeupDate,
			})
			.from(attendanceAbsenceShift)
			.where(
				and(
					eq(attendanceAbsenceShift.orgId, orgId),
					inArray(
						attendanceAbsenceShift.enrollmentId,
						unpaid.map((row) => row.enrollmentId),
					),
				),
			),
	]);
	unpaid.forEach((row, index) => {
		const curriculum = curricula[index];
		const midtermDate = curriculum ? findFirstMidtermDate(curriculum) : null;
		if (!curriculum || midtermDate === null) return;
		const makeupSource = new Map(
			makeups
				.filter((m) => m.classId === row.classId)
				.map((m) => [m.makeupDate, m.originalDate]),
		);
		locks.set(row.classId, {
			midtermDate,
			covers(date) {
				if (!date || date <= midtermDate) return false;
				// Buổi bù luôn xếp cuối khóa nhưng dạy lại buổi gốc, nên theo ngày
				// buổi gốc. Khi cả lớp không học ngày gốc (lớp một học viên) thì
				// các bài trượt ra sau và ngày cuối dạy bài của chặng 2.
				// Vắng cả buổi bù thì lần theo tới buổi gốc đầu tiên.
				let source = makeupSource.get(date);
				const seen = new Set([date]);
				while (source && !seen.has(source) && makeupSource.has(source)) {
					seen.add(source);
					source = makeupSource.get(source);
				}
				return !(
					source &&
					source <= midtermDate &&
					curriculum.byDate.has(source)
				);
			},
			visibleCurriculum(date, entry) {
				if (!entry || !date || date <= midtermDate) return entry;
				return { ...entry, objectives: "", bankMaterialIds: [] };
			},
		});
	});
	return locks;
}

/**
 * Buổi đang khóa chỉ còn tên, lịch và vị trí trong giáo trình. Liệt kê trường
 * được giữ, để trường mới thêm vào buổi học không tự lộ ra.
 */
export function redactLockedLesson<T extends StudentClassLesson>(
	item: T,
	lock: MilestoneLock | undefined,
): T | StudentClassLesson {
	if (!lock?.covers(item.date)) return item;
	return {
		id: item.id,
		date: item.date,
		day: item.day,
		time: item.time,
		dur: item.dur,
		status: item.status,
		attendance: item.attendance,
		absenceShiftedToDate: item.absenceShiftedToDate,
		makeupFromDate: item.makeupFromDate,
		topic: item.topic,
		moduleId: item.moduleId,
		moduleTitle: item.moduleTitle,
		syllabusTitle: item.syllabusTitle,
		lessonKind: item.lessonKind,
		locked: true,
	};
}

export function redactLockedNextSession(
	next: StudentNextSession | null,
	lock: MilestoneLock | undefined,
): StudentNextSession | null {
	if (!next || !lock?.covers(next.date)) return next;
	const { date, time, dur, topic } = next;
	return { date, time, ...(dur ? { dur } : {}), topic, locked: true };
}

/** Bỏ bài của buổi đang khóa; bài đã nộp ở lại để học viên xem điểm. */
export function withoutLockedAssignments<
	T extends Pick<
		StudentAssignment,
		"classId" | "sessionDate" | "submittedAt" | "testDelivery"
	>,
>(items: T[], locks: MilestoneLocks): T[] {
	if (locks.size === 0) return items;
	const lockedParts = new Map<string, number>();
	const visible = items.filter((item) => {
		const isHidden =
			item.submittedAt === null &&
			Boolean(
				item.classId && locks.get(item.classId)?.covers(item.sessionDate),
			);
		if (isHidden && item.testDelivery) {
			const { key } = item.testDelivery;
			lockedParts.set(key, (lockedParts.get(key) ?? 0) + 1);
		}
		return !isHidden;
	});
	// Bộ đề đã nộp dở: nói còn bao nhiêu phần, không để trông như đã xong.
	return visible.map((item) => {
		const count = item.testDelivery && lockedParts.get(item.testDelivery.key);
		return item.testDelivery && count
			? {
					...item,
					testDelivery: { ...item.testDelivery, lockedParts: count },
				}
			: item;
	});
}

/** Một buổi của một lớp có đang khóa với học viên này không. */
export async function isSessionLocked(
	db: Db,
	orgId: string,
	studentId: string,
	classId: string,
	date: string | null,
): Promise<boolean> {
	if (!date) return false;
	const locks = await loadMilestoneLocks(db, orgId, studentId, { classId });
	return locks.get(classId)?.covers(date) ?? false;
}

/**
 * Bộ kiểm khóa cho lượt cron quét nhiều học viên: mỗi học viên chỉ hỏi cơ sở dữ
 * liệu một lần, giáo trình mỗi lớp cũng vậy.
 */
export function createMilestoneLockChecker(db: Db) {
	const locksByStudent = new Map<string, Promise<MilestoneLocks>>();
	const curriculumByClass = new Map<string, Promise<ClassCurriculumSummary>>();
	return async (input: {
		orgId: string;
		studentId: string;
		classId: string;
		date: string | null;
	}): Promise<boolean> => {
		const { orgId, studentId, classId, date } = input;
		if (!date) return false;
		const key = `${orgId}:${studentId}`;
		let locks = locksByStudent.get(key);
		if (!locks) {
			locks = loadMilestoneLocks(db, orgId, studentId, {
				loadCurriculum: (id) => {
					const known = curriculumByClass.get(id);
					if (known) return known;
					const loading = loadClassCurriculumSummary(db, orgId, id);
					curriculumByClass.set(id, loading);
					return loading;
				},
			});
			locksByStudent.set(key, locks);
		}
		return (await locks).get(classId)?.covers(date) ?? false;
	};
}
