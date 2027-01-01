import { canPublishGrade } from "@teacher-os/auth/role";
import { fmtDueDisplay } from "@/components/assignments/assignment-status";
import type { ClassAssignment, ClassGroup } from "@/lib/mock-data";
import { groupDeliveries } from "@/lib/test-delivery";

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

export interface WaitingExam {
	id: string;
	title: string;
	classId: string;
	className: string;
}

/**
 * Bài thi không có giờ tự mở nên chờ người đang xem mở. Lớp tạm dừng thì chưa
 * cần mở; trợ giảng không mở được bài nên không nhắc.
 */
export function examsWaitingForViewer(data: {
	classAssignments?: readonly ClassAssignment[];
	classes: readonly Pick<ClassGroup, "id" | "name" | "status">[];
	viewer?: { role?: string } | null;
}): WaitingExam[] {
	const { classAssignments = [], classes, viewer } = data;
	if (viewer?.role !== undefined && !canPublishGrade(viewer.role)) return [];
	const activeNames = new Map(
		classes.filter((c) => c.status !== "paused").map((c) => [c.id, c.name]),
	);
	return groupDeliveries(classAssignments).flatMap(
		({ id, title, classId, examLock }) => {
			const className = activeNames.get(classId);
			return examLock?.opensAt === null && className !== undefined
				? [{ id, title, classId, className }]
				: [];
		},
	);
}

/** Bài của một buổi được phép nêu tên trong tin nhắn gửi học viên. Bộ đề được
 * nêu một lần bằng tên của bộ. */
export function shareableSessionAssignments(
	classAssignments: readonly ClassAssignment[],
	classId: string,
	sessionDateISO: string,
): { title: string; due: string }[] {
	return groupDeliveries(classAssignments)
		.filter(
			(ca) =>
				ca.classId === classId &&
				ca.sessionDate === sessionDateISO &&
				!isExamLocked(ca),
		)
		.map((ca) => ({ title: ca.title, due: ca.due }));
}
