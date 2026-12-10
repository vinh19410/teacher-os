import {
	formatObjectiveIeltsBandValue,
	type ObjectiveIeltsBand,
} from "@teacher-os/api/lib/ielts-band";
import type { ReactNode } from "react";

/**
 * Thẻ điểm trang kết quả (Selfomy parity): "Điểm" = số câu đúng ở dạng lớn
 * (RAW count, không percent — quyết định validation plan), kèm Band IELTS /
 * Band ước tính cho Reading/Listening hợp lệ, hàng đếm Câu đúng / Câu sai /
 * Câu bỏ qua, và CTA tùy ngữ cảnh qua `action`.
 */
export function AttemptScoreCard({
	correctCount,
	wrongCount,
	skippedCount,
	totalCount,
	ieltsBand = null,
	action,
}: {
	correctCount: number;
	wrongCount: number;
	skippedCount: number;
	totalCount: number;
	ieltsBand?: ObjectiveIeltsBand | null;
	action?: ReactNode;
}) {
	const scoreBlock = (
		<div>
			<p className="font-mono text-[11px] text-muted-foreground uppercase tracking-[0.2em]">
				Điểm
			</p>
			<p
				data-testid="attempt-correct-count"
				className="mt-2 font-extrabold text-6xl text-foreground tabular-nums leading-none tracking-[-0.03em]"
			>
				{correctCount}
			</p>
			<p className="mt-2 text-muted-foreground text-sm">
				trên tổng {totalCount} câu
			</p>
		</div>
	);

	const bandBlock = ieltsBand ? (
		<div className="border-t @[440px]:border-t-0 @[440px]:border-l @[440px]:pt-0 pt-5 @[440px]:pl-6">
			<p className="font-mono text-[11px] text-muted-foreground uppercase tracking-[0.2em]">
				{ieltsBand.isExact ? "Band IELTS" : "Band ước tính"}
			</p>
			<p
				data-testid="attempt-estimated-band"
				className="mt-2 font-extrabold text-6xl text-primary tabular-nums leading-none tracking-[-0.03em]"
			>
				{formatObjectiveIeltsBandValue(ieltsBand)}
			</p>
			{!ieltsBand.isExact ? (
				<p className="mt-2 text-muted-foreground text-sm tabular-nums">
					Quy đổi {ieltsBand.scaledScore}/40
				</p>
			) : null}
			{ieltsBand.isShortQuiz ? (
				<p
					data-testid="attempt-band-short-note"
					className="mt-1.5 text-muted-foreground text-xs leading-relaxed"
				>
					Mang tính tham khảo — bài ngắn dưới 10 câu có độ chênh lệch lớn theo
					từng câu.
				</p>
			) : null}
		</div>
	) : null;

	return (
		<section
			aria-label="Kết quả bài làm"
			className="@container rounded-xl border bg-card p-6 shadow-sm"
		>
			{bandBlock ? (
				<div className="grid @[440px]:grid-cols-2 @[440px]:items-start gap-6">
					{scoreBlock}
					{bandBlock}
				</div>
			) : (
				scoreBlock
			)}

			<dl className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
				<div className="flex items-baseline gap-1.5">
					<dt className="text-muted-foreground">Câu đúng</dt>
					<dd
						data-testid="attempt-correct"
						className="font-medium font-mono text-success"
					>
						{correctCount}
					</dd>
				</div>
				<div className="flex items-baseline gap-1.5">
					<dt className="text-muted-foreground">Câu sai</dt>
					<dd
						data-testid="attempt-wrong"
						className="font-medium font-mono text-destructive"
					>
						{wrongCount}
					</dd>
				</div>
				<div className="flex items-baseline gap-1.5">
					<dt className="text-muted-foreground">Câu bỏ qua</dt>
					<dd
						data-testid="attempt-skipped"
						className="font-medium font-mono text-muted-foreground"
					>
						{skippedCount}
					</dd>
				</div>
			</dl>

			{action}
		</section>
	);
}
