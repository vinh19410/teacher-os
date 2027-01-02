import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { canPublishGrade } from "@teacher-os/auth/role";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { PageHead } from "@/components/ui/page-head";
import { cn } from "@/lib/cn";
import { useData } from "@/lib/data-store";
import { liveGradingQueueQueryOptions } from "@/lib/repos/grading";
import { groupDeliveries } from "@/lib/test-delivery";
import {
	countAwaitingGrade,
	type HomeworkHubView,
} from "./homework-hub-search";

const LEADS: Record<HomeworkHubView, string> = {
	grading: "Bài học viên đã nộp và đang chờ bạn chấm.",
	assigned: "Bài đã giao cho từng lớp, kèm hạn nộp và số học viên đã nộp.",
	tests: "Mở lại bộ đề nhiều phần đã lưu, hoặc giao cả bộ cho lớp.",
	bank: "Chọn một đề, xem trước như học viên thấy, rồi bấm “Giao cho lớp”.",
};

function viewTabClass(active: boolean): string {
	return cn(
		"inline-flex min-h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-sm px-3 font-medium text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
		active
			? "bg-background text-foreground shadow-xs ring-1 ring-border"
			: "text-muted-foreground hover:text-foreground",
	);
}

function ViewCount({ value }: { value: number | undefined }) {
	if (value === undefined) return null;
	return (
		<span
			aria-hidden="true"
			className="font-mono text-muted-foreground text-xs tabular-nums"
		>
			{value}
		</span>
	);
}

/**
 * Khung chung của khu Bài tập & chấm bài: tiêu đề, thanh chuyển khung nhìn và
 * phần thân. Khung nhìn là link thật nên nút Back và mở tab mới đều đúng; lớp
 * đang lọc được mang theo khi chuyển.
 */
export function HomeworkHubFrame({
	view,
	classId,
	action,
	children,
}: {
	/** `null` khi chưa chọn được khung nhìn. */
	view: HomeworkHubView | null;
	classId?: string;
	action?: ReactNode;
	children: ReactNode;
}) {
	const { data } = useData();
	const { data: queue } = useQuery(liveGradingQueueQueryOptions());
	const canManage =
		data.viewer?.role === undefined || canPublishGrade(data.viewer.role);
	const classSearch = classId ? { classId } : {};
	const assignedCount = groupDeliveries(data.classAssignments ?? []).filter(
		(ca) => !classId || ca.classId === classId,
	).length;

	return (
		<div className="min-w-0" data-testid="homework-hub">
			<PageHead
				title="Bài tập & chấm bài"
				lead={view ? LEADS[view] : undefined}
				action={
					<>
						{action}
						{view !== "bank" && view !== "tests" && canManage && (
							<Link
								to="/assignments"
								search={{ view: "bank", ...classSearch }}
								className={buttonVariants()}
							>
								Giao bài tập
							</Link>
						)}
					</>
				}
			/>
			<nav
				aria-label="Khu bài tập và chấm bài"
				className="no-scrollbar mb-5 flex w-fit max-w-full items-center gap-1 overflow-x-auto rounded-md bg-muted p-1"
			>
				<Link
					to="/grading"
					search={classSearch}
					aria-current={view === "grading" ? "page" : undefined}
					className={viewTabClass(view === "grading")}
				>
					Cần chấm
					<ViewCount
						value={queue && countAwaitingGrade(queue.items, classId)}
					/>
				</Link>
				<Link
					to="/assignments"
					search={{ view: "assigned", ...classSearch }}
					aria-current={view === "assigned" ? "page" : undefined}
					className={viewTabClass(view === "assigned")}
				>
					Đã giao
					<ViewCount value={assignedCount} />
				</Link>
				<Link
					to="/assignments"
					search={{ view: "bank", ...classSearch }}
					aria-current={view === "bank" ? "page" : undefined}
					className={viewTabClass(view === "bank")}
				>
					Kho đề
					<ViewCount value={data.assignmentPrompts.length} />
				</Link>
				<Link
					to="/assignments"
					search={{ view: "tests", ...classSearch }}
					aria-current={view === "tests" ? "page" : undefined}
					className={viewTabClass(view === "tests")}
				>
					Bộ đề
					<ViewCount value={data.assignmentTests.length} />
				</Link>
			</nav>
			{children}
		</div>
	);
}
