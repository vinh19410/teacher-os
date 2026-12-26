import { Link } from "@tanstack/react-router";
import type { DashboardReminders } from "@teacher-os/api/contracts";
import { AlertTriangle, Check } from "lucide-react";
import type { ReactNode } from "react";
import { SessionAttendanceLink } from "@/components/today/session-links";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatDayMonth } from "@/lib/week-grid";

const MAX_CLASSES = 3;
const ITEM_LINK_CLASS =
	"flex min-h-9 min-w-0 items-baseline gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-muted focus-visible:shadow-[var(--focus-ring)]";

/**
 * Việc cần làm của giáo viên. Số ca chưa điểm danh và bài chờ quá 24 giờ lấy từ
 * cùng bộ đếm với các thẻ nhắc việc; nợ học phí cố ý không nằm ở đây.
 */
export function TodayTasks({
	reminders,
	status,
	onRetry,
	retrying,
	ungradedCount,
	classesWithoutHomework,
}: {
	reminders: DashboardReminders | undefined;
	status: "pending" | "error" | "success";
	onRetry: () => void;
	retrying: boolean;
	/** Bài đã nộp chưa có điểm, tính cả bài mới nộp trong 24 giờ. */
	ungradedCount: number;
	classesWithoutHomework: readonly { id: string; name: string }[];
}) {
	const attendance = reminders?.attendance;
	const overdueGrading = reminders?.overdueGrading.count ?? 0;
	const waitingCount = Math.max(ungradedCount, overdueGrading);
	const nothingToDo =
		status === "success" &&
		attendance?.pending === 0 &&
		waitingCount === 0 &&
		classesWithoutHomework.length === 0;

	return (
		<section
			aria-labelledby="today-tasks-title"
			aria-busy={status === "pending"}
		>
			<h2
				id="today-tasks-title"
				className="mb-3 font-semibold text-lg tracking-tight"
			>
				Việc cần làm
			</h2>
			<div className="space-y-3">
				{status === "pending" && (
					<div
						aria-hidden="true"
						className="h-24 animate-pulse rounded-xl bg-muted motion-reduce:animate-none"
					/>
				)}
				{status === "error" && (
					<Card
						role="alert"
						className="flex flex-wrap items-center gap-3 p-4 text-sm"
					>
						<AlertTriangle
							className="size-4 shrink-0 text-destructive"
							aria-hidden="true"
						/>
						<span className="min-w-0 flex-1 basis-40">
							Không tải được số ca chưa điểm danh. Kiểm tra kết nối mạng rồi thử
							lại.
						</span>
						<Button
							variant="outline"
							size="sm"
							onClick={onRetry}
							disabled={retrying}
						>
							Thử lại
						</Button>
					</Card>
				)}
				{nothingToDo && (
					<Card className="flex items-center gap-2 p-4 text-sm">
						<Check aria-hidden="true" className="size-4 text-success" />
						Không còn việc nào đang chờ.
					</Card>
				)}
				{reminders && attendance && attendance.pending > 0 && (
					<Task
						testId="today-task-attendance"
						title={`${attendance.pending} ca chưa điểm danh`}
						action={
							<Link
								to="/attendance"
								search={{
									date: reminders.date,
									status:
										(attendance.today ?? attendance.pending) === 0
											? "overdue"
											: "pending",
								}}
								className={buttonVariants({ variant: "outline", size: "sm" })}
							>
								Xem tất cả
							</Link>
						}
					>
						{attendance.items.map((item) => (
							<li key={`${item.classId}-${item.date ?? ""}-${item.time}`}>
								<SessionAttendanceLink
									classId={item.classId}
									dateIso={item.date ?? null}
									todayIso={reminders.date}
									className={ITEM_LINK_CLASS}
								>
									<span className="shrink-0 text-muted-foreground tabular-nums">
										{item.date && item.date < reminders.date
											? `${formatDayMonth(item.date)} · ${item.time}`
											: item.time}
									</span>{" "}
									<span className="min-w-0 truncate font-medium">
										{item.className}
									</span>
								</SessionAttendanceLink>
							</li>
						))}
					</Task>
				)}
				{waitingCount > 0 && (
					<Task
						testId="today-task-grading"
						title={`${waitingCount} bài chờ chấm`}
						note={
							overdueGrading > 0
								? `${overdueGrading} bài đã chờ hơn 24 giờ`
								: undefined
						}
						action={
							<Link
								to="/grading"
								search={{ status: "awaiting" }}
								className={buttonVariants({ variant: "outline", size: "sm" })}
							>
								Chấm bài
							</Link>
						}
					/>
				)}
				{classesWithoutHomework.length > 0 && (
					<Task
						testId="today-task-homework"
						title={`${classesWithoutHomework.length} lớp chưa giao bài`}
						note="Không có bài nào đang mở cho học viên làm."
						action={
							classesWithoutHomework.length > MAX_CLASSES ? (
								<Link
									to="/classes"
									className={buttonVariants({ variant: "outline", size: "sm" })}
								>
									Xem lớp học
								</Link>
							) : undefined
						}
					>
						{classesWithoutHomework.slice(0, MAX_CLASSES).map((cls) => (
							<li key={cls.id}>
								<Link
									to="/classes/$classId"
									params={{ classId: cls.id }}
									search={{ tab: "assignments" }}
									className={ITEM_LINK_CLASS}
								>
									<span className="min-w-0 truncate font-medium">
										{cls.name}
									</span>
								</Link>
							</li>
						))}
					</Task>
				)}
			</div>
		</section>
	);
}

function Task({
	testId,
	title,
	note,
	action,
	children,
}: {
	testId: string;
	title: string;
	note?: string;
	action?: ReactNode;
	children?: ReactNode;
}) {
	return (
		<Card data-testid={testId} className="p-4">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="min-w-0">
					<h3 className="font-medium tabular-nums">{title}</h3>
					{note && <p className="text-muted-foreground text-sm">{note}</p>}
				</div>
				{action}
			</div>
			{children && <ul className="-mx-2 mt-2">{children}</ul>}
		</Card>
	);
}
