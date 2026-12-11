import { Check, Circle, CircleCheck, Copy } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

function ProgressItem({ done, text }: { done: boolean; text: string }) {
	return (
		<li
			className={cn(
				"inline-flex items-center gap-1.5 whitespace-nowrap",
				done ? "text-foreground" : "text-muted-foreground",
			)}
		>
			{done ? (
				<CircleCheck aria-hidden="true" className="size-4 text-success" />
			) : (
				<Circle aria-hidden="true" className="size-4" />
			)}
			<span>{text}</span>
			<span className="sr-only">{done ? "(đã xong)" : "(chưa xong)"}</span>
		</li>
	);
}

/**
 * Thanh hành động sticky dưới đáy panel chấm bài đầu vào: checklist tiến độ
 * (Writing · Speaking · Khóa học · thay đổi chưa lưu) + 2 nút chốt/sao chép
 * Zalo + gợi ý còn thiếu. Điều kiện chốt (`canSave`) do panel quyết định.
 */
export function PlacementGradingActionBar({
	writingFilled,
	writingDone,
	speakingIncluded,
	speakingFilled,
	speakingDone,
	courseDone,
	dirty,
	draftSaved = false,
	canSave,
	hint,
	copiedZalo,
	onCopyZalo,
	saving,
	saveLabel,
	onSave,
	autoSaveBadge,
}: {
	writingFilled: number;
	writingDone: boolean;
	speakingIncluded: boolean;
	speakingFilled: number;
	speakingDone: boolean;
	courseDone: boolean;
	dirty: boolean;
	draftSaved?: boolean;
	canSave: boolean;
	hint: string;
	copiedZalo: boolean;
	onCopyZalo: () => void;
	saving: boolean;
	saveLabel: string;
	onSave: () => void;
	autoSaveBadge?: ReactNode;
}) {
	return (
		<div
			data-testid="placement-grading-action-bar"
			className="sticky bottom-2 z-10 flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3 shadow-sm"
		>
			<div className="flex flex-wrap items-center justify-between gap-3">
				<ul
					data-testid="placement-grading-checklist"
					aria-label="Tiến độ chấm"
					aria-live="polite"
					className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm"
				>
					<ProgressItem
						done={writingDone}
						text={`Writing ${writingFilled}/4`}
					/>
					<ProgressItem
						done={speakingDone}
						text={
							speakingIncluded
								? `Speaking ${speakingFilled}/4`
								: "Speaking không tính"
						}
					/>
					<ProgressItem done={courseDone} text="Khóa học" />
					{dirty && (
						<li className="inline-flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
							<span
								aria-hidden="true"
								className={cn(
									"size-2 rounded-full",
									draftSaved ? "bg-muted-foreground/60" : "bg-warn",
								)}
							/>
							{draftSaved
								? "Đã lưu nháp — chưa chốt điểm"
								: "Có thay đổi chưa lưu"}
						</li>
					)}
				</ul>
				<div className="flex flex-wrap items-center gap-2">
					{autoSaveBadge}
					<Button
						variant="outline"
						className="@md:flex-none flex-1"
						onClick={onCopyZalo}
						data-testid="copy-zalo-result-btn"
					>
						{copiedZalo ? (
							<Check className="size-3.5" />
						) : (
							<Copy className="size-3.5" />
						)}
						{copiedZalo ? "Đã sao chép Zalo" : "Sao chép tin nhắn Zalo"}
					</Button>
					<Button
						variant="primary"
						className="@md:flex-none flex-1"
						disabled={saving || !canSave}
						aria-busy={saving}
						onClick={onSave}
						aria-describedby={!canSave ? "placement-save-hint" : undefined}
						data-testid="save-placement-grade-btn"
					>
						{saveLabel}
					</Button>
				</div>
			</div>
			{!canSave && (
				<p
					id="placement-save-hint"
					data-testid="save-placement-grade-hint"
					className="text-muted-foreground text-xs"
				>
					{hint}
				</p>
			)}
		</div>
	);
}
