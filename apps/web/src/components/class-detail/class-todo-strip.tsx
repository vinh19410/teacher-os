import { Button } from "@/components/ui/button";
import { formatDayMonth } from "@/lib/week-grid";

/** Các việc đang chờ giáo viên ở một lớp; bấm vào việc nào thì mở đúng chỗ
 * xử lý việc đó. Không có việc thì không render. */
export function ClassTodoStrip({
	unmarkedSessionDates,
	awaitingGradeCount,
	missingSubmissionCount,
	onOpenSession,
	onOpenToGrade,
	onOpenMissing,
}: {
	/** Buổi đã qua chưa điểm danh, cũ nhất trước. */
	unmarkedSessionDates: readonly string[];
	awaitingGradeCount: number;
	missingSubmissionCount: number;
	onOpenSession: (dateISO: string) => void;
	onOpenToGrade: () => void;
	onOpenMissing: () => void;
}) {
	const newestUnmarked = unmarkedSessionDates.at(-1);
	if (
		!newestUnmarked &&
		awaitingGradeCount === 0 &&
		missingSubmissionCount === 0
	) {
		return null;
	}
	return (
		<section
			aria-label="Việc cần làm"
			data-testid="class-todo-strip"
			className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-4 py-3"
		>
			<h2 className="mr-1 font-semibold text-sm">Việc cần làm</h2>
			{newestUnmarked && (
				<Button
					type="button"
					variant="outline"
					size="sm"
					className="border-warn/50 bg-warn-soft"
					onClick={() => onOpenSession(newestUnmarked)}
				>
					{unmarkedSessionDates.length === 1
						? `Điểm danh buổi ${formatDayMonth(newestUnmarked)}`
						: `${unmarkedSessionDates.length} buổi chưa điểm danh`}
				</Button>
			)}
			{awaitingGradeCount > 0 && (
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={onOpenToGrade}
				>
					{`Chấm ${awaitingGradeCount} bài đã nộp`}
				</Button>
			)}
			{missingSubmissionCount > 0 && (
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={onOpenMissing}
				>
					{`${missingSubmissionCount} bài hết hạn còn thiếu người nộp`}
				</Button>
			)}
		</section>
	);
}
