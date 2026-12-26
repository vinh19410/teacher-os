import { Link } from "@tanstack/react-router";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { Loader2 } from "lucide-react";
import {
	type QuizRuntimeExitTarget,
	resolveQuizExitLabel,
	splitInternalReturnTo,
} from "@/lib/quiz-exit-target";

export interface QuizRoutePendingProps {
	label?: string;
	exitTo?: "/" | "/practice";
	exitTarget?: QuizRuntimeExitTarget;
}

/**
 * Khung chờ tức thì (`pendingMs: 0`) cho các route quiz tách khỏi `StudentShell`:
 * giữ nguyên bố cục header h-14 + nền `bg-muted/30` của màn làm bài/xem kết quả,
 * chỉ dùng các dependency đã nằm trong main bundle để render đồng bộ ở `t=0ms`.
 */
export function QuizRoutePending({
	label = "Đang tải bài tập…",
	exitTo = "/",
	exitTarget,
}: QuizRoutePendingProps) {
	const resolvedTarget: QuizRuntimeExitTarget = exitTarget ?? { to: exitTo };
	const exitLabel = resolveQuizExitLabel(resolvedTarget);
	const exitClassName = backButtonVariants({ size: "compact" });

	const renderExitLink = () => {
		if (resolvedTarget.to === "/practice/$skill") {
			return (
				<Link
					to="/practice/$skill"
					params={resolvedTarget.params}
					className={exitClassName}
				>
					<BackButtonIcon />
					{exitLabel}
				</Link>
			);
		}
		if (resolvedTarget.to === "/practice") {
			return (
				<Link to="/practice" className={exitClassName}>
					<BackButtonIcon />
					{exitLabel}
				</Link>
			);
		}
		if (resolvedTarget.to === "/classes/$classId") {
			return (
				<Link
					to="/classes/$classId"
					params={resolvedTarget.params}
					search={resolvedTarget.search}
					className={exitClassName}
				>
					<BackButtonIcon />
					{exitLabel}
				</Link>
			);
		}
		if (resolvedTarget.to === "returnTo") {
			const { pathname, search } = splitInternalReturnTo(resolvedTarget.href);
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
		<div
			data-testid="quiz-route-pending"
			className="flex min-h-svh flex-col bg-muted/30"
		>
			<header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-1.5 border-border border-b bg-background/95 px-2 backdrop-blur sm:gap-3 sm:px-4">
				<div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-3">
					{renderExitLink()}
					<div
						aria-hidden="true"
						className="h-4 w-36 max-w-full animate-pulse rounded bg-muted motion-reduce:animate-none sm:w-52"
					/>
				</div>
			</header>
			<main className="mx-auto w-full max-w-[720px] flex-1 px-4 py-6">
				<div
					role="status"
					aria-live="polite"
					className="mb-4 flex items-center gap-2 text-muted-foreground text-sm"
				>
					<Loader2
						aria-hidden="true"
						className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
					/>
					<span>{label}</span>
				</div>
				<div
					aria-hidden="true"
					className="space-y-5 rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6"
				>
					<div className="space-y-2.5">
						<div className="h-3 w-24 animate-pulse rounded bg-muted motion-reduce:animate-none" />
						<div className="h-6 w-3/4 max-w-md animate-pulse rounded bg-muted motion-reduce:animate-none" />
						<div className="h-3.5 w-2/5 max-w-xs animate-pulse rounded bg-muted motion-reduce:animate-none" />
					</div>
					<div className="space-y-3 border-border border-t pt-5">
						<div className="h-4 w-full animate-pulse rounded bg-muted motion-reduce:animate-none" />
						<div className="h-4 w-5/6 animate-pulse rounded bg-muted motion-reduce:animate-none" />
						<div className="grid gap-2.5 pt-1">
							<div className="h-10 w-full animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
							<div className="h-10 w-full animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
							<div className="h-10 w-full animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
						</div>
					</div>
				</div>
			</main>
		</div>
	);
}
