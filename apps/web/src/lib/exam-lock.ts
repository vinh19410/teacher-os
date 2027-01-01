import { canPublishGrade } from "@teacher-os/auth/role";
import { fmtDueDisplay } from "@/components/assignments/assignment-status";
import type { ClassAssignment, ClassGroup } from "@/lib/mock-data";

type ExamLockSource = Pick<ClassAssignment, "examLock">;

/** Bài của buổi thi học viên chưa thấy. */
export function isExamLocked(ca: ExamLockSource): boolean {
	return ca.examLock != null;
}

/** Mốc mở bài "HH:mm dd/mm/yyyy" theo giờ Việt Nam. */
export function fmtExamOpening(opensAt: string): string {
	return fmtDueDisplay("", opensAt);
}

/** null khi bài không bị khóa. */
export function examLockText(ca: ExamLockSource): string | null {
	if (!ca.examLock) return null;
	return ca.examLock.opensAt
		? `Tự mở lúc ${fmtExamOpening(ca.examLock.opensAt)}`
		: "Chờ bạn mở";
}

/**
 * Số bài thi không có giờ tự mở nên chờ người đang xem mở. Lớp tạm dừng thì chưa
 * cần mở; trợ giảng không mở được bài nên không nhắc.
 */
export function examsWaitingForViewer(data: {
	classAssignments?: readonly Pick<ClassAssignment, "classId" | "examLock">[];
	classes: readonly Pick<ClassGroup, "id" | "status">[];
	viewer?: { role?: string } | null;
}): number {
	const { classAssignments = [], classes, viewer } = data;
	if (viewer?.role !== undefined && !canPublishGrade(viewer.role)) return 0;
	const active = new Set(
		classes.filter((c) => c.status !== "paused").map((c) => c.id),
	);
	return classAssignments.filter(
		(ca) => ca.examLock?.opensAt === null && active.has(ca.classId),
	).length;
}

/** Bài của một buổi được phép nêu tên trong tin nhắn gửi học viên. */
export function shareableSessionAssignments(
	classAssignments: readonly ClassAssignment[],
	classId: string,
	sessionDateISO: string,
): { title: string; due: string }[] {
	return classAssignments
		.filter(
			(ca) =>
				ca.classId === classId &&
				ca.sessionDate === sessionDateISO &&
				!isExamLocked(ca),
		)
		.map((ca) => ({ title: ca.title, due: ca.due }));
}
