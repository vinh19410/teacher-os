import type { StudentClassLesson } from "@teacher-os/api/contracts";
import { vietnamSessionEndMs } from "@teacher-os/api/vietnam-date";

/** Buổi đã hủy hoặc nghỉ lễ thì nói lý do đó, không nói đang khóa. */
export function isLockedSession(
	lesson: Pick<StudentClassLesson, "locked" | "status">,
): boolean {
	return (
		Boolean(lesson.locked) &&
		lesson.status !== "cancelled" &&
		lesson.status !== "holiday"
	);
}

type DatedLesson = StudentClassLesson & { date: string };

/**
 * Chỉ nhắc đóng học phí lần 2 khi buổi ngay trước buổi giữa kỳ đã học xong,
 * dù chặng 2 khóa từ đầu khóa (#1487). Server chỉ khóa các ngày sau buổi giữa
 * kỳ đầu tiên, nên khi học viên không có buổi đó trong lịch (vào lớp muộn, vắng
 * có lịch bù) thì buổi khóa đầu tiên thay làm mốc.
 */
export function isMilestoneNoticeDue(
	lessons: StudentClassLesson[],
	now: Date,
	isPaused: boolean,
): boolean {
	if (!lessons.some(isLockedSession)) return false;
	const dated = lessons
		.filter((l): l is DatedLesson => l.date !== null)
		.sort((a, b) => a.date.localeCompare(b.date));
	const midterm = dated.find((l) => l.locked || l.lessonKind === "midterm");
	if (!midterm) return true;
	const previous = dated.findLast(
		(l) =>
			l.date < midterm.date &&
			l.status !== "cancelled" &&
			l.status !== "holiday" &&
			l.attendance !== "excused_shift",
	);
	if (!previous) return true;
	// Lớp tạm dừng thì ngày trôi qua không có nghĩa là đã học: cần có buổi được
	// ghi nhận từ buổi đó trở đi.
	const isReached = dated.some(
		(l) =>
			l.date >= previous.date &&
			(l.status === "completed" || l.status === "absent"),
	);
	if (isPaused && !isReached) return false;
	const end = vietnamSessionEndMs(previous.date, previous.time, previous.dur);
	return end === null || end <= now.getTime();
}
