import type { AttendanceStatus } from "./contracts";

export interface StudentSessionProgressLesson {
	status: string;
	attendance?: AttendanceStatus | string | null;
}

export interface StudentSessionProgress {
	/** Số buổi đã diễn ra (`completed` hoặc `absent`, trừ `excused_shift`). */
	held: number;
	/** Số buổi học viên có mặt (`completed` và không phải `unexcused`). */
	attended: number;
	/**
	 * Tổng số buổi học (bỏ `holiday` và `excused_shift`; giữ `cancelled`).
	 * Khi chưa có dòng lesson nào, fallback về `fallbackTotal`.
	 */
	total: number;
}

export function isExcusedShiftLesson(
	lesson: StudentSessionProgressLesson,
): boolean {
	return lesson.status === "absent" && lesson.attendance === "excused_shift";
}

export function computeStudentSessionProgress(
	lessons: readonly StudentSessionProgressLesson[],
	fallbackTotal = 0,
): StudentSessionProgress {
	let held = 0;
	let attended = 0;
	let teaching = 0;

	for (const l of lessons) {
		if (isExcusedShiftLesson(l)) continue;
		if (l.status !== "holiday") {
			teaching += 1;
		}
		if (l.status === "completed" || l.status === "absent") {
			held += 1;
			if (l.status === "completed" && l.attendance !== "unexcused") {
				attended += 1;
			}
		}
	}

	const safeFallback =
		Number.isFinite(fallbackTotal) && fallbackTotal > 0
			? Math.trunc(fallbackTotal)
			: 0;
	const total = lessons.length > 0 ? teaching : safeFallback;

	return { held, attended, total };
}
