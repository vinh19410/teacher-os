import { Link } from "@tanstack/react-router";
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
import { type ReactNode, useId } from "react";
import { cn } from "@/lib/cn";
import type { QuizSaveState } from "@/lib/quiz-attempt-store";
import {
	type QuizRuntimeExitTarget,
	resolveQuizExitLabel,
	splitInternalReturnTo,
} from "@/lib/quiz-exit-target";

export type { QuizRuntimeExitTarget };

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
 * Header runtime của take screen (Selfomy parity): thoát về lớp/overview + tiêu
 * đề đề + trạng thái autosave + nút Nộp bài. `onSubmitClick === null` giấu
 * nút (màn start gate chưa có attempt); khi `submitDisabled` kèm
 * `submitDisabledReason`, nút giữ nguyên DOM node ổn định, nối `aria-describedby`
 * tới `sr-only` thường trực và hiện tooltip giải thích khi hover.
 */
export function QuizRuntimeHeader({
	title,
	dueText,
	saveState,
	onSubmitClick,
	submitDisabled,
	submitDisabledReason,
	exitTarget = { to: "/" },
	onExitClick,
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
	/** Đích nút Thoát — ưu tiên returnTo hợp lệ → lớp (/classes/$classId?tab=assignments) → "/" (LMS-FB-29). */
	exitTarget?: QuizRuntimeExitTarget;
	/** Khi đang làm dở bài, intercept nút Thoát để mở Exit Guard Modal trước khi rời trang. */
	onExitClick?: (() => void) | null;
	children?: ReactNode;
}) {
	const submitReasonId = useId();
	const disabledReason =
		submitDisabled && submitDisabledReason ? submitDisabledReason : null;
	const exitClassName = backButtonVariants({ size: "compact" });
	const exitLabel = resolveQuizExitLabel(exitTarget);

	const renderExitControl = () => {
		if (onExitClick) {
			return (
				<button
					type="button"
					data-testid="quiz-exit-button"
					onClick={onExitClick}
					className={exitClassName}
				>
					<BackButtonIcon />
					{exitLabel}
				</button>
			);
		}
		if (exitTarget.to === "/practice/$skill") {
			return (
				<Link
					to="/practice/$skill"
					params={exitTarget.params}
					className={exitClassName}
				>
					<BackButtonIcon />
					{exitLabel}
				</Link>
			);
		}
		if (exitTarget.to === "/practice") {
			return (
				<Link to="/practice" className={exitClassName}>
					<BackButtonIcon />
					{exitLabel}
				</Link>
			);
		}
		if (exitTarget.to === "/classes/$classId") {
			return (
				<Link
					to="/classes/$classId"
					params={exitTarget.params}
					search={exitTarget.search}
					className={exitClassName}
				>
					<BackButtonIcon />
					{exitLabel}
				</Link>
			);
		}
		if (exitTarget.to === "returnTo") {
			const { pathname, search } = splitInternalReturnTo(exitTarget.href);
			return (
				<Link
					to={pathname as "/"}
					search={search as never}
					className={exitClassName}
				>
					<BackButtonIcon />
					{exitLabel}
				</Link>
			);
		}
		return (
			<Link to="/" className={exitClassName}>
				<BackButtonIcon />
				{exitLabel}
			</Link>
		);
	};

	return (
		<header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-1.5 border-border border-b bg-background/95 px-2 backdrop-blur sm:gap-3 sm:px-4">
			<div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
				{renderExitControl()}
				<div className="flex min-w-0 flex-col justify-center">
					<h1 className="truncate font-semibold text-[15px] tracking-tight">
						{title}
					</h1>
					{dueText ? (
						<span
							data-testid="quiz-runtime-due"
							className="shrink-0 whitespace-nowrap font-mono text-[11px] text-muted-foreground tabular-nums"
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
