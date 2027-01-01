import { Link } from "@tanstack/react-router";
import type { DashboardReminders } from "@teacher-os/api/contracts";
import { AlertTriangle, Check } from "lucide-react";
import { type ReactNode, type RefObject, useState } from "react";
import { RISK_LABEL } from "@/components/dashboard/risk-students-section";
import { SessionAttendanceLink } from "@/components/today/session-links";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/cn";
import type { DashboardRiskRow } from "@/lib/dashboard-from-kernel";
import type { WaitingExam } from "@/lib/exam-lock";
import { fmtVND } from "@/lib/mock-data";
import { formatDayMonth } from "@/lib/week-grid";

const PREVIEW_LIMIT = 3;
const ITEM_CLASS =
	"flex min-h-9 w-full min-w-0 items-baseline gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:shadow-[var(--focus-ring)]";

type LoadStatus = "pending" | "error" | "success";

export interface TodayTasksProps {
	headingRef: RefObject<HTMLHeadingElement | null>;
	reminders: DashboardReminders | undefined;
	remindersStatus: LoadStatus;
	/** Cùng cách đếm với "Cần chấm" ở khu Bài tập & chấm bài. */
	grading: { waiting: number; overADay: number };
	gradingStatus: LoadStatus;
	/** Rỗng khi chưa đủ dữ liệu để khẳng định lớp nào chưa có bài. */
	classesWithoutHomework: readonly { id: string; name: string }[];
	/** Bài của buổi thi đã hủy hoặc dời: không tự mở, học viên chưa thấy. */
	examsToOpen: readonly WaitingExam[];
	riskRows: readonly DashboardRiskRow[];
	onSelectRisk: (row: DashboardRiskRow, trigger: HTMLButtonElement) => void;
	onRetry: () => void;
	retrying: boolean;
	/** Việc tuyển sinh và học phí, chỉ Tổng quan của chủ trung tâm truyền vào.
	 * Trang Hôm nay của giáo viên cố ý không nhắc nợ học phí. */
	office?: {
		newLeads: number;
		leadsStatus: LoadStatus;
		/** Trung tâm chưa có lớp hoặc học viên: chưa có việc không có nghĩa là
		 * đã làm xong. */
		settingUp: boolean;
	};
}

/**
 * Việc cần làm: điểm danh, chấm bài, giao bài và học viên cần kiểm tra; thêm
 * tuyển sinh và học phí khi có `office`.
 */
export function TodayTasks({
	headingRef,
	reminders,
	remindersStatus,
	grading,
	gradingStatus,
	classesWithoutHomework,
	examsToOpen,
	riskRows,
	onSelectRisk,
	onRetry,
	retrying,
	office,
}: TodayTasksProps) {
	const attendance = reminders?.attendance;
	const newLeads = office?.newLeads ?? 0;
	const tuition = office ? reminders?.tuition : undefined;
	const pending =
		remindersStatus === "pending" ||
		gradingStatus === "pending" ||
		office?.leadsStatus === "pending";
	const failed = [
		office?.leadsStatus === "error" ? "số đăng ký mới" : null,
		remindersStatus === "error"
			? office
				? "số ca chưa điểm danh, số học viên đến hạn học phí"
				: "số ca chưa điểm danh"
			: null,
		gradingStatus === "error" ? "số bài chờ chấm" : null,
	].filter((name) => name !== null);
	const nothingToDo =
		!pending &&
		failed.length === 0 &&
		newLeads === 0 &&
		(tuition?.students ?? 0) === 0 &&
		attendance?.pending === 0 &&
		grading.waiting === 0 &&
		classesWithoutHomework.length === 0 &&
		examsToOpen.length === 0 &&
		riskRows.length === 0;

	return (
		<section aria-labelledby="today-tasks-title" aria-busy={pending}>
			<h2
				id="today-tasks-title"
				ref={headingRef}
				tabIndex={-1}
				className="mb-3 font-semibold text-lg tracking-tight outline-none"
			>
				Việc cần làm
			</h2>
			<div className="space-y-3">
				{pending && (
					<div
						aria-hidden="true"
						className="h-24 animate-pulse rounded-xl bg-muted motion-reduce:animate-none"
					/>
				)}
				{failed.length > 0 && (
					<Card
						role="alert"
						className="flex flex-wrap items-center gap-3 p-4 text-sm"
					>
						<AlertTriangle
							className="size-4 shrink-0 text-destructive"
							aria-hidden="true"
						/>
						<span className="min-w-0 flex-1 basis-40">
							{`Không tải được ${failed.join(" và ")}. Kiểm tra kết nối mạng rồi thử lại.`}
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
				{nothingToDo &&
					(office?.settingUp ? (
						<Card className="p-4 text-muted-foreground text-sm">
							Việc cần làm sẽ hiện ở đây khi lớp bắt đầu học.
						</Card>
					) : (
						<Card className="flex items-center gap-2 p-4 text-sm">
							<Check aria-hidden="true" className="size-4 text-success" />
							Không còn việc nào đang chờ.
						</Card>
					))}
				{newLeads > 0 && (
					<Task
						testId="today-task-leads"
						title={`${newLeads} đăng ký mới chưa liên hệ`}
						action={
							<Link
								to="/leads"
								search={{ status: "new" }}
								className={buttonVariants({ variant: "outline", size: "sm" })}
							>
								Xem đăng ký
							</Link>
						}
					/>
				)}
				{tuition && tuition.students > 0 && (
					<Task
						testId="today-task-tuition"
						title={`${tuition.students} học viên đến hạn học phí`}
						note={`Cần thu ${fmtVND(tuition.outstanding)}`}
						action={
							<Link
								to="/debts"
								className={buttonVariants({ variant: "outline", size: "sm" })}
							>
								Xem công nợ
							</Link>
						}
					/>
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
						items={attendance.items.map((item) => ({
							key: `${item.classId}-${item.date ?? ""}-${item.time}`,
							node: (
								<SessionAttendanceLink
									classId={item.classId}
									dateIso={item.date ?? null}
									todayIso={reminders.date}
									className={ITEM_CLASS}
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
							),
						}))}
					/>
				)}
				{grading.waiting > 0 && (
					<Task
						testId="today-task-grading"
						title={`${grading.waiting} bài chờ chấm`}
						note={
							grading.overADay > 0
								? `${grading.overADay} bài đã chờ hơn 24 giờ`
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
				<ExamsToOpenTask exams={examsToOpen} />
				{classesWithoutHomework.length > 0 && (
					<Task
						testId="today-task-homework"
						title={`${classesWithoutHomework.length} lớp chưa giao bài`}
						note="Không có bài nào đang mở cho học viên làm."
						items={classesWithoutHomework.map((cls) => ({
							key: cls.id,
							node: (
								<Link
									to="/classes/$classId"
									params={{ classId: cls.id }}
									search={{ tab: "assignments" }}
									className={ITEM_CLASS}
								>
									<span className="min-w-0 truncate font-medium">
										{cls.name}
									</span>
								</Link>
							),
						}))}
					/>
				)}
				{riskRows.length > 0 && (
					<Task
						testId="today-task-risk"
						title={`${riskRows.length} học viên cần kiểm tra`}
						items={riskRows.map((row) => ({
							key: row.student.id,
							node: (
								<button
									type="button"
									aria-haspopup="dialog"
									onClick={(e) => onSelectRisk(row, e.currentTarget)}
									className={cn(
										ITEM_CLASS,
										"flex-wrap justify-between gap-y-0",
									)}
								>
									<span className="min-w-0 truncate font-medium">
										{row.student.name}
									</span>{" "}
									<span className="text-muted-foreground text-xs">
										{row.reasons.map((r) => RISK_LABEL[r]).join(" · ")}
									</span>
								</button>
							),
						}))}
					/>
				)}
			</div>
		</section>
	);
}

/** Bài thi không tự mở được; dùng chung cho mọi trang mở đầu của giáo viên. Dẫn
 * tới trang lớp vì nút mở có ở đó trong cả hai kiểu giao diện. */
export function ExamsToOpenTask({ exams }: { exams: readonly WaitingExam[] }) {
	if (exams.length === 0) return null;
	return (
		<Task
			testId="today-task-exams"
			title={`${exams.length} bài thi chờ bạn mở`}
			note="Buổi thi đã hủy, dời hoặc qua lâu nên bài không tự mở. Học viên chưa thấy."
			items={exams.map((exam) => ({
				key: exam.id,
				node: (
					<Link
						to="/classes/$classId"
						params={{ classId: exam.classId }}
						search={{ tab: "assignments" }}
						className={cn(ITEM_CLASS, "flex-wrap justify-between gap-y-0")}
					>
						<span className="min-w-0 truncate font-medium">{exam.title}</span>{" "}
						<span className="min-w-0 truncate text-muted-foreground text-xs">
							{exam.className}
						</span>
					</Link>
				),
			}))}
		/>
	);
}

/** Một nhóm việc. Danh sách dài chỉ hiện vài mục đầu và mở rộng ngay tại chỗ. */
function Task({
	testId,
	title,
	note,
	action,
	items = [],
}: {
	testId: string;
	title: string;
	note?: string;
	action?: ReactNode;
	items?: readonly { key: string; node: ReactNode }[];
}) {
	const [expanded, setExpanded] = useState(false);
	const hiddenCount = items.length - PREVIEW_LIMIT;
	return (
		<Card data-testid={testId} className="p-4">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="min-w-0">
					<h3 className="font-medium tabular-nums">{title}</h3>
					{note && <p className="text-muted-foreground text-sm">{note}</p>}
				</div>
				{action}
			</div>
			{items.length > 0 && (
				<ul className="-mx-2 mt-2">
					{(expanded ? items : items.slice(0, PREVIEW_LIMIT)).map(
						({ key, node }) => (
							<li key={key}>{node}</li>
						),
					)}
				</ul>
			)}
			{hiddenCount > 0 && (
				<Button
					variant="ghost"
					size="sm"
					className="mt-1 -ml-2 px-2"
					aria-expanded={expanded}
					onClick={() => setExpanded((prev) => !prev)}
				>
					{expanded ? "Thu gọn" : `Xem thêm ${hiddenCount}`}
				</Button>
			)}
		</Card>
	);
}
