import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { Button } from "@teacher-os/ui/components/button";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@teacher-os/ui/components/tooltip";
import { cn } from "@teacher-os/ui/lib/utils";
import { type ReactNode, useId } from "react";

export type QuizSaveState = "saving" | "saved" | "error";

export const QUIZ_SAVE_STATE_LABELS: Record<QuizSaveState, string> = {
	saving: "Đang lưu…",
	saved: "Đã lưu",
	error: "Lỗi lưu",
};

const SAVE_STATE_CLASSES: Record<QuizSaveState, string> = {
	saving: "text-muted-foreground",
	saved: "text-primary",
	error: "text-danger",
};

/**
 * Class nút thoát gọn trong thanh đầu màn làm bài (#1449): dưới `sm` co về ô
 * vuông tối thiểu 40×40 chỉ hiện mũi tên để chừa chỗ cho tiêu đề đề; từ `sm`
 * (640px) trở lên giữ nguyên kích thước `compact` có chữ (#1123).
 */
export function quizRuntimeExitClassName(className?: string): string {
	return backButtonVariants({
		size: "compact",
		className: cn("relative min-w-10 px-0 sm:min-w-0 sm:px-3", className),
	});
}

/**
 * Nội dung nút thoát dùng chung cho màn học viên và bản xem trước giáo viên:
 * dưới `sm` ẩn chữ bằng `sr-only` để giữ nguyên accessible name đầy đủ; từ `sm`
 * hiện lại 1 dòng (`sm:whitespace-nowrap` bù `white-space: normal` của
 * `not-sr-only`).
 */
export function QuizRuntimeExitContent({ label }: { label: string }) {
	return (
		<>
			<BackButtonIcon />
			<span className="sr-only sm:not-sr-only sm:whitespace-nowrap">
				{label}
			</span>
		</>
	);
}

/**
 * Thanh header của màn làm bài: nút thoát, tiêu đề đề, trạng thái autosave và
 * nút Nộp bài. Dùng chung cho màn học viên và bản xem trước của giáo viên; mỗi
 * bên tự truyền `exitControl` vì đích điều hướng khác nhau.
 *
 * `onSubmitClick === null` giấu nút (chưa có lượt làm bài). Khi
 * `submitDisabled` kèm `submitDisabledReason`, nút giữ nguyên DOM node, nối
 * `aria-describedby` tới `sr-only` thường trực và hiện tooltip khi hover.
 */
export function QuizRuntimeHeaderBar({
	title,
	dueText,
	saveState,
	onSubmitClick,
	submitDisabled,
	submitDisabledReason,
	exitControl,
	children,
}: {
	title: string;
	/** Hạn nộp đã định dạng, ví dụ "Hạn: 17:00 15/11" (#587). Rỗng/null = giấu hoàn toàn. */
	dueText?: string | null;
	/** null = chưa có attempt (start gate) — không hiện save-state. */
	saveState: QuizSaveState | null;
	/** null = giấu nút Nộp bài. */
	onSubmitClick: (() => void) | null;
	submitDisabled?: boolean;
	/** Lý do khóa nút Nộp bài để giải thích qua tooltip + aria-describedby. */
	submitDisabledReason?: string | null;
	/** Nút hoặc link thoát, dùng `quizRuntimeExitClassName()` cùng `<QuizRuntimeExitContent />`. */
	exitControl: ReactNode;
	children?: ReactNode;
}) {
	const submitReasonId = useId();
	const disabledReason =
		submitDisabled && submitDisabledReason ? submitDisabledReason : null;

	return (
		<header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-1.5 border-border border-b bg-background/95 px-2 backdrop-blur sm:gap-3 sm:px-4">
			<div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
				{exitControl}
				<div className="flex min-w-0 flex-col justify-center">
					<h1 className="truncate font-semibold text-[15px] tracking-tight">
						{title}
					</h1>
					{dueText ? (
						<span
							data-testid="quiz-runtime-due"
							className="shrink-0 truncate whitespace-nowrap font-mono text-[11px] text-muted-foreground tabular-nums"
						>
							{dueText}
						</span>
					) : null}
				</div>
			</div>
			<div className="flex flex-none items-center gap-1.5 sm:gap-3">
				{saveState !== null && (
					<span
						role="status"
						data-testid="save-state"
						data-state={saveState}
						aria-live="polite"
						className={cn(
							"whitespace-nowrap font-mono text-[11px] uppercase tracking-normal sm:text-xs sm:tracking-[0.08em]",
							SAVE_STATE_CLASSES[saveState],
						)}
					>
						{QUIZ_SAVE_STATE_LABELS[saveState]}
					</span>
				)}
				{children}
				{onSubmitClick !== null && (
					<TooltipProvider delay={0}>
						<Tooltip disabled={disabledReason === null}>
							<TooltipTrigger
								render={
									<span
										data-testid={
											disabledReason !== null
												? "submit-disabled-trigger"
												: undefined
										}
										className={cn(
											"inline-flex shrink-0",
											disabledReason !== null && "cursor-not-allowed",
										)}
									/>
								}
							>
								<Button
									onClick={onSubmitClick}
									disabled={submitDisabled}
									aria-describedby={disabledReason ? submitReasonId : undefined}
									className="shrink-0 rounded-lg px-2.5 sm:px-4"
								>
									Nộp bài
								</Button>
							</TooltipTrigger>
							<TooltipContent
								side="bottom"
								align="end"
								className={cn(
									"max-w-[calc(100vw-16px)] rounded-md text-center",
									disabledReason === null && "hidden",
								)}
							>
								{disabledReason}
							</TooltipContent>
						</Tooltip>
						{disabledReason !== null && (
							<span id={submitReasonId} className="sr-only">
								{disabledReason}
							</span>
						)}
					</TooltipProvider>
				)}
			</div>
		</header>
	);
}
