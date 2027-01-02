import type { StudentClassLesson } from "@teacher-os/api/contracts";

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
