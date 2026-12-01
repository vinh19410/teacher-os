import type { StudentClassLesson } from "@teacher-os/api/contracts";
import type { BadgeVariant } from "@/components/ui/badge";
import { formatShortDayMonth } from "@/lib/vietnam-display-date";

export interface StudentLessonBadgeStyle {
	label: string;
	variant: BadgeVariant;
	badgeClass: string;
}

/**
 * Resolve student-facing status badge for the 3 absence types without changing
 * legacy `status === "absent"` rows that carry no `attendance` detail.
 */
export function resolveStudentAttendanceBadge(
	lesson: Pick<
		StudentClassLesson,
		"status" | "attendance" | "absenceShiftedToDate"
	>,
	fallback: StudentLessonBadgeStyle,
): StudentLessonBadgeStyle {
	if (lesson.status === "absent" && lesson.attendance === "excused_shift") {
		return {
			label: lesson.absenceShiftedToDate
				? `Vắng dời buổi · Bù ${formatShortDayMonth(lesson.absenceShiftedToDate)}`
				: "Vắng dời buổi",
			variant: "outline",
			badgeClass:
				"border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
		};
	}
	if (lesson.status === "absent" && lesson.attendance === "excused") {
		return {
			label: "Bảo lưu buổi",
			variant: "secondary",
			badgeClass: "",
		};
	}
	if (lesson.status === "completed" && lesson.attendance === "unexcused") {
		return {
			label: "Vắng không bù",
			variant: "outline",
			badgeClass: "border-destructive/30 bg-destructive/10 text-destructive",
		};
	}
	return fallback;
}
