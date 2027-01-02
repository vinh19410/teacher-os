import {
	attendanceAbsenceShift,
	enrollment,
	lesson,
} from "@teacher-os/db/schema/index";
import { and, eq, isNotNull, type SQL, sql } from "drizzle-orm";
import type { Db } from "../app";

/** Một ngày đang có dòng `lesson` trong lớp, không tính buổi bù riêng. */
interface ClassDate {
	/** Có học viên đang học; `false` là chỉ còn buổi của người đã rời lớp. */
	active: boolean;
	/** Mọi dòng đều là buổi nghỉ lễ. */
	holiday: boolean;
}

export interface ClassCalendar {
	dates: ReadonlyMap<string, ClassDate>;
	/** Mọi ngày có dòng, kể cả buổi bù riêng; dùng cho `noNewDateSql`. */
	all: readonly string[];
}

export async function loadClassCalendar(
	db: Db,
	orgId: string,
	classId: string,
): Promise<ClassCalendar> {
	const shared = sql`${attendanceAbsenceShift.id} IS NULL`;
	const rows = await db
		.select({
			date: sql<string>`${lesson.date}`,
			shared: sql<number>`max(${shared})`,
			active: sql<number>`max(${shared} AND ${enrollment.status} = 'active')`,
			holiday: sql<number>`min(${lesson.status} = 'holiday')`,
		})
		.from(lesson)
		.innerJoin(enrollment, eq(enrollment.id, lesson.enrollmentId))
		.leftJoin(
			attendanceAbsenceShift,
			eq(attendanceAbsenceShift.makeupLessonId, lesson.id),
		)
		.where(
			and(
				eq(lesson.orgId, orgId),
				eq(lesson.classId, classId),
				isNotNull(lesson.date),
			),
		)
		.groupBy(lesson.date);
	return {
		dates: new Map(
			rows
				.filter((row) => row.shared)
				.map((row) => [
					row.date,
					{ active: Boolean(row.active), holiday: Boolean(row.holiday) },
				]),
		),
		all: rows.map((row) => row.date),
	};
}

/**
 * Giáo viên dời buổi cho cả lớp thì chỉ dòng của học viên lúc đó đổi ngày, thời
 * khóa biểu gốc giữ nguyên. Trả về ngày gốc → ngày hiện tại của các buổi đã dời:
 * ngày trong thời khóa biểu mà lớp không học, ghép với ngày lớp học mà thời khóa
 * biểu không có.
 *
 * Ngày chỉ còn ở người đã rời lớp thì chưa chắc còn đúng, nên xét sau ngày của
 * học viên đang học và không ghép hai ngày như vậy với nhau. Trong cùng mức thì
 * cặp gần nhau trước. Buổi bù của lịch nghỉ được áp riêng (`holidayShifts`);
 * buổi nghỉ không còn trong đó là dấu vết cũ, không phải ngày học.
 */
export function findMovedDates(
	scheduled: readonly string[],
	calendar: ClassCalendar,
	holidayShifts: ReadonlyArray<{ originalDate: string; makeupDate: string }>,
): Map<string, string> {
	const originals = new Set(holidayShifts.map((s) => s.originalDate));
	const makeups = new Set(holidayShifts.map((s) => s.makeupDate));
	const taught = new Map(
		[...calendar.dates].filter(
			([date, { holiday }]) =>
				!makeups.has(date) && (!holiday || originals.has(date)),
		),
	);
	const known = new Set(scheduled);
	const pairs = scheduled
		.filter((from) => !taught.get(from)?.active)
		.flatMap((from) =>
			[...taught]
				.filter(
					([to, { active }]) => !known.has(to) && (active || !taught.has(from)),
				)
				.map(([to, { active }]) => ({
					from,
					to,
					rank: active ? (taught.has(from) ? 1 : 0) : 2,
					distance: Math.abs(Date.parse(to) - Date.parse(from)),
				})),
		)
		.sort(
			(a, b) =>
				a.rank - b.rank ||
				a.distance - b.distance ||
				a.from.localeCompare(b.from) ||
				a.to.localeCompare(b.to),
		);
	const moved = new Map<string, string>();
	const taken = new Set<string>();
	for (const { from, to } of pairs) {
		if (moved.has(from) || taken.has(to)) continue;
		moved.set(from, to);
		taken.add(to);
	}
	return moved;
}

/**
 * Đúng khi lớp chưa có ngày nào ngoài `calendar`. Dời buổi luôn đưa tới một ngày
 * trống, nên đây là cách biết có buổi vừa bị dời sau lúc đọc.
 */
export function noNewDateSql(
	orgId: string,
	classId: string,
	calendar: ClassCalendar,
): SQL {
	return sql`NOT EXISTS (SELECT 1 FROM ${lesson} WHERE ${lesson.orgId} = ${orgId} AND ${lesson.classId} = ${classId} AND ${lesson.date} IS NOT NULL AND ${lesson.date} NOT IN (SELECT value FROM json_each(${JSON.stringify(calendar.all)})))`;
}
