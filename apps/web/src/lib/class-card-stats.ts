/** Số liệu thẻ lớp (#973): buổi đã diễn ra tách khỏi điểm danh, và bài nộp
 * dùng cùng một mẫu số với dòng «đã nộp» trong panel bài tập. */

export function isSubmissionTargetSubmitted(target: {
	submittedAt: string | null;
	attemptId?: string | null;
}): boolean {
	return target.submittedAt !== null || target.attemptId != null;
}

export function classSessionProgress(input: {
	sessionsDone: number;
	sessionsElapsed?: number;
	sessionsTotal: number;
}): {
	elapsed: number;
	attended: number;
	headline: string;
	detail: string | null;
} {
	const attended = input.sessionsDone;
	const elapsed = Math.max(attended, input.sessionsElapsed ?? attended);
	const headline = `Đã diễn ra ${elapsed}/${input.sessionsTotal} buổi`;
	const detail =
		attended < elapsed ? `Đã điểm danh ${attended}/${elapsed}` : null;
	return { elapsed, attended, headline, detail };
}

export function classSubmissionStat(input: {
	submitted: number;
	totalSlots: number;
	assignmentCount: number;
	/** Bài thi đã giao nhưng chưa mở; không tính vào tỉ lệ nộp. */
	lockedCount?: number;
}): { num: string; label: string; sub: string } {
	if (input.assignmentCount === 0 || input.totalSlots === 0) {
		return {
			num: "—",
			label: "đã nộp",
			sub: input.lockedCount ? "Chưa mở bài nào" : "Chưa giao bài",
		};
	}
	const remaining = Math.max(0, input.totalSlots - input.submitted);
	return {
		num: `${input.submitted}/${input.totalSlots}`,
		label: "đã nộp",
		sub:
			remaining === 0
				? `Trên ${input.assignmentCount} bài đã giao`
				: `${remaining}/${input.totalSlots} còn lại`,
	};
}
