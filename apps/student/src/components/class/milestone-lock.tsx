import { Link } from "@tanstack/react-router";
import { MILESTONE_LOCKED_MESSAGE } from "@teacher-os/api/tuition-milestone";
import { buttonVariants } from "@teacher-os/ui/components/button";
import { Lock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";

export function LockedSessionBadge({ className }: { className?: string }) {
	return (
		<Badge
			variant="outline"
			className={cn("border-warn/30 bg-warn-soft text-warn", className)}
		>
			<Lock aria-hidden="true" className="size-3" />
			Đang khóa
		</Badge>
	);
}

/** Vì sao chặng 2 đang khóa và làm gì để mở. */
export function MilestoneLockedNotice({ className }: { className?: string }) {
	return (
		<div
			data-testid="milestone-locked-notice"
			className={cn(
				"flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn/30 bg-warn-soft px-4 py-3.5 text-foreground text-sm sm:px-5",
				className,
			)}
		>
			<p className="flex min-w-0 flex-1 basis-[240px] items-start gap-2.5">
				<Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn" />
				<span>{MILESTONE_LOCKED_MESSAGE}</span>
			</p>
			<Link
				to="/tuition"
				className={buttonVariants({ variant: "outline", size: "sm" })}
			>
				Xem học phí
			</Link>
		</div>
	);
}
