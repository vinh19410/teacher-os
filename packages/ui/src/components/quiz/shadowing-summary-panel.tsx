import type {
	ShadowingProgressSummary,
	ShadowingSentenceProgress,
} from "@teacher-os/api/lib/shadowing";
import { Button } from "@teacher-os/ui/components/button";
import { cn } from "@teacher-os/ui/lib/utils";
import type { ReactNode } from "react";

export interface ShadowingSummaryPanelProps {
	summary: ShadowingProgressSummary;
	progressByIndex: Readonly<
		Record<number, ShadowingSentenceProgress | undefined>
	>;
	/** Optional sentence texts (present in workspace/review/grading; omitted on student Summary route). */
	sentences?: ReadonlyArray<{ stem: string }>;
	perspective?: "student" | "teacher";
	onSelectSentence?: (index: number) => void;
	onPracticeWeak?: () => void;
	actions?: ReactNode;
	className?: string;
}

/**
 * Bảng KPI 4 ô + danh sách câu cần luyện lại dùng chung cho:
 * 1) Màn Tổng kết trong ShadowingLessonWorkspace,
 * 2) Trang AttemptSummary của học viên (không cần stem),
 * 3) Sidebar trang chấm/xem bài nộp của giáo viên.
 */
export function ShadowingSummaryPanel({
	summary,
	progressByIndex,
	sentences,
	perspective = "student",
	onSelectSentence,
	onPracticeWeak,
	actions,
	className,
}: ShadowingSummaryPanelProps) {
	const {
		totalCount,
		passedCount,
		retryCount,
		todoCount,
		totalAttempts,
		averageBest,
		retryIndices,
		weakIndices,
		passScore,
	} = summary;

	const isTeacher = perspective === "teacher";
	const leadText =
		todoCount === totalCount
			? isTeacher
				? "Học viên chưa luyện câu nào trong bài này."
				: "Bạn chưa luyện câu nào. Quay lại bài để bắt đầu nói đuổi theo từng câu."
			: averageBest === null
				? "Chưa có câu nào được chấm tự động, điểm trung bình sẽ hiện khi có lượt chấm."
				: todoCount > 0
					? `Điểm trung bình tính trên các câu đã chấm tự động. Còn ${todoCount} câu chưa luyện.`
					: "Điểm trung bình tính trên các câu đã chấm tự động, mỗi câu lấy lượt tốt nhất.";

	return (
		<section
			aria-label="Kết quả luyện tập shadowing"
			data-testid="shadowing-summary-panel"
			className={cn(
				"@container space-y-5 rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6",
				className,
			)}
		>
			<div className="space-y-1">
				<h2 className="font-semibold text-base text-foreground tracking-tight">
					Tổng kết buổi shadowing
				</h2>
				<p className="text-muted-foreground text-sm">{leadText}</p>
			</div>

			<dl className="grid @[440px]:grid-cols-4 grid-cols-2 gap-3">
				<div className="rounded-lg border border-border bg-muted/40 p-3">
					<dt className="font-mono text-[11px] text-muted-foreground uppercase tracking-wider">
						Điểm TB
					</dt>
					<dd
						data-testid="shadowing-kpi-avg"
						className="mt-1 font-bold font-mono text-2xl text-foreground tabular-nums"
					>
						{averageBest !== null ? `${averageBest}%` : "—"}
					</dd>
				</div>
				<div className="rounded-lg border border-border bg-muted/40 p-3">
					<dt className="font-mono text-[11px] text-muted-foreground uppercase tracking-wider">
						Đạt{passScore !== null ? ` (≥${passScore}%)` : null}
					</dt>
					<dd
						data-testid="shadowing-kpi-pass"
						className="mt-1 font-bold font-mono text-2xl text-success tabular-nums"
					>
						{passedCount}/{totalCount}
					</dd>
				</div>
				<div className="rounded-lg border border-border bg-muted/40 p-3">
					<dt className="font-mono text-[11px] text-muted-foreground uppercase tracking-wider">
						Cần luyện
					</dt>
					<dd
						data-testid="shadowing-kpi-retry"
						className="mt-1 font-bold font-mono text-2xl text-warn tabular-nums"
					>
						{retryCount}
					</dd>
				</div>
				<div className="rounded-lg border border-border bg-muted/40 p-3">
					<dt className="font-mono text-[11px] text-muted-foreground uppercase tracking-wider">
						{todoCount > 0 ? "Chưa luyện" : "Lượt đọc"}
					</dt>
					<dd
						data-testid="shadowing-kpi-todo"
						className="mt-1 font-bold font-mono text-2xl text-muted-foreground tabular-nums"
					>
						{todoCount > 0 ? todoCount : totalAttempts}
					</dd>
				</div>
			</dl>

			{retryIndices.length > 0 ? (
				<div className="space-y-2.5">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<h3 className="font-medium text-foreground text-sm">
							Câu cần luyện thêm ({retryIndices.length})
						</h3>
						{onPracticeWeak && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={onPracticeWeak}
							>
								Luyện lại câu yếu
							</Button>
						)}
					</div>
					<ol className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
						{retryIndices.map((index) => {
							const item = progressByIndex[index];
							const stem = sentences?.[index]?.stem;
							const scoreLabel =
								item?.best != null ? `${item.best}%` : "Tự đánh giá";
							return (
								<li
									key={index}
									className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm"
								>
									<div className="min-w-0 flex-1">
										{stem ? (
											<p
												lang="en"
												className="truncate font-medium text-foreground"
											>
												{index + 1}. {stem}
											</p>
										) : (
											<p className="font-medium text-foreground">
												Câu {String(index + 1).padStart(2, "0")}
											</p>
										)}
									</div>
									<span className="shrink-0 font-mono text-warn text-xs tabular-nums">
										{scoreLabel}
									</span>
									{onSelectSentence && (
										<Button
											type="button"
											variant="outline"
											size="xs"
											onClick={() => onSelectSentence(index)}
										>
											Luyện
										</Button>
									)}
								</li>
							);
						})}
					</ol>
				</div>
			) : todoCount === 0 && weakIndices.length === 0 ? (
				<p className="rounded-lg border border-success/30 bg-verdict-correct-soft px-3.5 py-2.5 text-sm text-verdict-correct">
					Không còn câu nào dưới ngưỡng
					{passScore !== null ? ` ${passScore}%` : " đạt"}. Tuyệt vời!
				</p>
			) : todoCount > 0 &&
				todoCount < totalCount &&
				weakIndices.length === 0 ? (
				<p className="rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-muted-foreground text-sm">
					Các câu đã luyện đều đạt ngưỡng
					{passScore !== null ? ` ${passScore}%` : ""}. Còn {todoCount} câu chưa
					luyện.
				</p>
			) : null}

			{actions ? (
				<div className="flex flex-wrap items-center justify-end gap-2 border-border border-t pt-4">
					{actions}
				</div>
			) : null}
		</section>
	);
}
