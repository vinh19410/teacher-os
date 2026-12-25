import type { QuizAttemptItem } from "@teacher-os/api/contracts";
import {
	VERDICT_TEXT_CLASSES,
	VerdictIcon,
} from "@teacher-os/ui/components/quiz/quiz-verdict";
import { cn } from "@teacher-os/ui/lib/utils";

/**
 * List compact per câu (Selfomy parity): `n → icon verdict → đáp án học viên
 * ("—" nếu bỏ) → Đáp án: X`, đáp án học viên tô/gạch theo verdict, key xanh
 * khi có chấm (issue #351).
 *
 * `stemLayout` chọn cách đặt câu hỏi của item có `stem`: `inline` cho từ ngắn
 * của đề classify, `stacked` cho câu hỏi dài (câu hỏi trên, đáp án dưới).
 */
export function AttemptCompactList({
	items,
	stemLayout = "inline",
}: {
	items: readonly QuizAttemptItem[];
	stemLayout?: "inline" | "stacked";
}) {
	return (
		<ul
			data-testid="attempt-compact-list"
			aria-label="Bảng đáp án theo câu"
			className="overflow-hidden rounded-md rounded-xl border bg-card shadow-sm"
		>
			{items.map((item, index) =>
				item.stem && stemLayout === "stacked" ? (
					<li
						key={index}
						className="flex items-baseline gap-3 border-border border-b px-4 py-2.5 text-sm last:border-b-0"
					>
						<span className="w-6 shrink-0 text-right font-mono text-muted-foreground tabular-nums">
							{index + 1}
						</span>
						<div className="min-w-0 flex-1">
							<p
								data-testid="attempt-item-question"
								className="break-words text-foreground leading-normal"
							>
								{item.stem}
							</p>
							<div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
								<span
									data-verdict={item.verdict}
									className={cn(
										"inline-flex min-w-0 max-w-full items-baseline gap-1.5 font-medium",
										VERDICT_TEXT_CLASSES[item.verdict],
										item.verdict === "wrong" && "line-through",
									)}
								>
									<VerdictIcon
										verdict={item.verdict}
										className="size-3 self-center"
									/>
									<span className="min-w-0 break-words">
										{item.answer ?? "—"}
									</span>
								</span>
								<span className="min-w-0 max-w-full break-words font-medium text-[13px] text-verdict-correct">
									Đáp án: {item.key}
								</span>
							</div>
						</div>
					</li>
				) : item.stem ? (
					<li
						key={index}
						className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-border border-b px-4 py-2.5 text-sm last:border-b-0"
					>
						<div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 gap-y-1">
							<span className="w-5 shrink-0 text-right font-mono text-muted-foreground text-xs tabular-nums">
								{index + 1}
							</span>
							<span className="min-w-0 break-words font-sans font-semibold text-foreground">
								{item.stem}
							</span>
							<span
								data-verdict={item.verdict}
								className={cn(
									"inline-flex min-w-0 items-center gap-1 break-words font-medium font-sans",
									VERDICT_TEXT_CLASSES[item.verdict],
									item.verdict === "wrong" && "line-through",
								)}
							>
								<VerdictIcon verdict={item.verdict} className="size-3" />
								<span>{item.answer ?? "Chưa xếp"}</span>
							</span>
						</div>
						<span className="min-w-0 max-w-full break-words font-medium font-sans text-[13px] text-verdict-correct">
							Đáp án: {item.key}
						</span>
					</li>
				) : (
					<li
						key={index}
						className="flex items-center gap-3 border-border border-b px-4 py-2 text-sm last:border-b-0"
					>
						<span className="w-6 shrink-0 text-right font-mono text-muted-foreground">
							{index + 1}
						</span>
						<span
							data-verdict={item.verdict}
							className={cn(
								"inline-flex min-w-0 flex-1 items-center gap-1.5 font-medium",
								VERDICT_TEXT_CLASSES[item.verdict],
								item.verdict === "wrong" && "line-through",
							)}
						>
							<VerdictIcon verdict={item.verdict} className="size-3" />
							{/* truncate phải nằm trên text node (flex item ẩn danh không
							có ellipsis) — giữ hành vi cắt "…" như trước #351. */}
							<span className="truncate">{item.answer ?? "—"}</span>
						</span>
						{/* Key luôn xanh — cùng rule với dòng "Đáp án:" ở màn detail
						(review PR #355 F5: một ngôn ngữ cho cùng datum). */}
						<span className="min-w-0 max-w-[55%] break-words text-right font-mono text-[13px] text-verdict-correct sm:max-w-[50%]">
							Đáp án: {item.key}
						</span>
					</li>
				),
			)}
			{items.length === 0 && (
				<li className="px-4 py-3 text-muted-foreground text-sm">
					Đề này không có câu hỏi tự chấm.
				</li>
			)}
		</ul>
	);
}
