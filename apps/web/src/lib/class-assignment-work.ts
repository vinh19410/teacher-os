import { hasGradableTask } from "@teacher-os/api/lib/ielts-band";
import { hasValidGradedBand } from "@teacher-os/api/lib/objective-score";
import { rollupStatus } from "@/components/assignments/assignment-status";
import type { AssignmentPrompt, ClassAssignment } from "@/lib/mock-data";

type AssignmentTarget = ClassAssignment["targets"][number];

export function isTargetSubmitted(target: AssignmentTarget): boolean {
	return target.submittedAt !== null || target.attemptId != null;
}

export function isAssignmentGradable(
	ca: ClassAssignment,
	prompts?: readonly AssignmentPrompt[],
): boolean {
	if (typeof ca.hasGradableTask === "boolean") {
		return ca.hasGradableTask;
	}
	const promptRow = prompts?.find((p) => p.id === ca.promptId);
	return promptRow ? hasGradableTask(promptRow) : false;
}

/** Bài đã nộp nhưng giáo viên chưa chấm; bài tự chấm không bao giờ nằm ở đây. */
export function targetsAwaitingGrade(
	ca: ClassAssignment,
	prompts?: readonly AssignmentPrompt[],
): AssignmentTarget[] {
	if (!isAssignmentGradable(ca, prompts)) return [];
	return ca.targets.filter(
		(t) => t.attemptId != null && !hasValidGradedBand(t),
	);
}

export const ASSIGNMENT_FILTERS = [
	{ id: "all", label: "Tất cả" },
	{ id: "to-grade", label: "Cần chấm" },
	{ id: "missing", label: "Còn thiếu bài nộp" },
	{ id: "open", label: "Đang mở" },
	{ id: "locked", label: "Chưa mở" },
] as const;
export type AssignmentFilter = (typeof ASSIGNMENT_FILTERS)[number]["id"];

export function matchesAssignmentFilter(
	ca: ClassAssignment,
	filter: AssignmentFilter,
	ctx: {
		prompts?: readonly AssignmentPrompt[];
		todayISO: string;
		nowMs: number;
	},
): boolean {
	if (filter === "all") return true;
	if (filter === "to-grade") {
		return targetsAwaitingGrade(ca, ctx.prompts).length > 0;
	}
	const { label } = rollupStatus(ca, ctx.todayISO, ctx.nowMs);
	if (filter === "locked") return label === "Chưa mở";
	return filter === "missing" ? label === "Quá hạn" : label === "Đang mở";
}
