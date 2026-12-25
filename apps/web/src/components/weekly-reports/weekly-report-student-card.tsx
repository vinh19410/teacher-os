import { Link } from "@tanstack/react-router";
import type { WeeklyReportStudentItem } from "@teacher-os/api/weekly-student-report-contracts";
import { ArrowRight } from "lucide-react";
import {
	fmtViInt,
	fmtViPct,
} from "@/components/analytics/question-type-stats-search";
import { Avatar } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import {
	buildStudentCardMiniBars,
	type StudentCardBarMetric,
} from "./weekly-report-charts-data";
import { getStudentInitials } from "./weekly-report-search";

function StudentMiniProgressBar({
	testId,
	label,
	metric,
}: {
	testId: string;
	label: string;
	metric: StudentCardBarMetric;
}) {
	return (
		<div data-testid={testId} className="space-y-1">
			<div className="flex items-center justify-between gap-2">
				<span className="font-medium text-muted-foreground">{label}</span>
				<span className="font-mono font-semibold text-foreground tabular-nums">
					{metric.displayValue}
				</span>
			</div>
			<div
				role="progressbar"
				aria-valuenow={metric.ariaValueNow}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-label={metric.ariaLabel}
				className="h-1.5 w-full overflow-hidden rounded-full bg-border/80 dark:bg-foreground/15"
			>
				<div
					aria-hidden="true"
					className={cn(
						"h-full rounded-full transition-[width] duration-150 motion-reduce:transition-none",
						metric.barClass,
						metric.isZeroActual && "min-w-[3px]",
					)}
					style={{ width: `${metric.widthPct}%` }}
				/>
			</div>
		</div>
	);
}

export interface WeeklyReportStudentCardProps {
	student: WeeklyReportStudentItem;
}

const GROUP_BADGE: Record<
	WeeklyReportStudentItem["group"],
	{ label: string; badgeCls: string; dotCls: string }
> = {
	attention: {
		label: "Cần chú ý",
		badgeCls: "border-destructive/40 bg-destructive-soft text-foreground",
		dotCls: "bg-destructive",
	},
	stable: {
		label: "Ổn định",
		badgeCls: "border-success/40 bg-success-soft text-foreground",
		dotCls: "bg-success",
	},
	inactive: {
		label: "Chưa có hoạt động",
		badgeCls: "border-border bg-muted text-muted-foreground",
		dotCls: "bg-muted-foreground",
	},
};

export function WeeklyReportStudentCard({
	student,
}: WeeklyReportStudentCardProps) {
	const badge = GROUP_BADGE[student.group];
	const { attendance, assignments, attempts, objectiveQuiz, vocab } = student;

	const attendanceParts: string[] = [];
	if (attendance.lateCount > 0) {
		attendanceParts.push(`${attendance.lateCount} đi trễ`);
	}
	if (attendance.unexcusedCount > 0) {
		attendanceParts.push(`${attendance.unexcusedCount} vắng không bù`);
	}
	if (attendance.excusedShiftCount > 0) {
		attendanceParts.push(`${attendance.excusedShiftCount} vắng dời buổi`);
	}
	if (attendance.excusedCount > 0) {
		attendanceParts.push(`${attendance.excusedCount} bảo lưu buổi`);
	}
	if (attendance.unmarkedCount > 0) {
		attendanceParts.push(`${attendance.unmarkedCount} chưa điểm danh`);
	}
	if (attendance.upcomingRemainingCount > 0) {
		attendanceParts.push(`${attendance.upcomingRemainingCount} buổi sắp tới`);
	}

	const latestGrade = attempts.recentGrades[0] ?? null;
	const miniBars = buildStudentCardMiniBars(student);

	return (
		<article
			data-testid={`weekly-report-student-card-${student.studentId}`}
			className={cn(
				"@container rounded-xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-5",
				student.group === "attention" && "border-l-[3px] border-l-destructive",
			)}
		>
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="flex min-w-0 items-center gap-3">
					<Avatar text={getStudentInitials(student.studentName)} size="sm" />
					<div className="min-w-0">
						<h3 className="break-words font-semibold text-base text-foreground leading-snug">
							{student.studentName}
						</h3>
						<p className="break-words text-muted-foreground text-xs">
							{student.classes.map((cls) => cls.className).join(" · ")}
						</p>
					</div>
				</div>

				<span
					className={cn(
						"inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium text-xs",
						badge.badgeCls,
					)}
				>
					<span
						aria-hidden="true"
						className={cn("size-1.5 rounded-full", badge.dotCls)}
					/>
					{badge.label}
				</span>
			</div>

			{student.group === "attention" && student.attentionReasons.length > 0 && (
				<div
					data-testid={`weekly-report-student-attention-${student.studentId}`}
					className="mt-3 rounded-md bg-destructive-soft px-3 py-1.5 text-foreground text-xs"
				>
					<span className="font-medium">Lý do: </span>
					{student.attentionReasons.map((r) => r.label).join(" · ")}
				</div>
			)}

			<div className="mt-3 grid @md:grid-cols-3 grid-cols-1 gap-3 text-xs">
				<div className="space-y-1 rounded-lg bg-muted/40 p-3">
					{miniBars.attendance ? (
						<StudentMiniProgressBar
							testId={`weekly-report-student-bar-attendance-${student.studentId}`}
							label="Chuyên cần tuần"
							metric={miniBars.attendance}
						/>
					) : (
						<p className="font-medium text-muted-foreground">Chuyên cần tuần</p>
					)}
					{attendance.attendedDenominator === 0 &&
					attendance.unmarkedCount === 0 &&
					attendance.upcomingRemainingCount === 0 ? (
						<p className="text-foreground">Không có lịch học tuần này</p>
					) : (
						<>
							<p className="font-semibold text-foreground tabular-nums">
								{attendance.attendedDenominator > 0
									? `${attendance.presentCount + attendance.lateCount}/${attendance.attendedDenominator} buổi có mặt`
									: "Chưa có buổi đã điểm danh"}
								{attendance.attendanceRate !== null
									? ` (${attendance.attendanceRate}%)`
									: ""}
							</p>
							{attendanceParts.length > 0 && (
								<p className="text-muted-foreground tabular-nums">
									{attendanceParts.join(" · ")}
								</p>
							)}
						</>
					)}
				</div>

				<div className="space-y-1 rounded-lg bg-muted/40 p-3">
					{miniBars.assignments ? (
						<StudentMiniProgressBar
							testId={`weekly-report-student-bar-assignments-${student.studentId}`}
							label="Hoàn thành BT"
							metric={miniBars.assignments}
						/>
					) : (
						<p className="font-medium text-muted-foreground">
							Bài tập &amp; Self Study Plan
						</p>
					)}
					{assignments.dueCount === 0 &&
					attempts.totalSubmitted === 0 &&
					attempts.pendingGradingCount === 0 &&
					!latestGrade &&
					vocab.totalReviews === 0 ? (
						<p className="text-foreground">Không có bài đến hạn trong tuần</p>
					) : (
						<>
							<p className="font-semibold text-foreground tabular-nums">
								{assignments.dueCount > 0
									? `${assignments.submittedCount}/${assignments.dueCount} bài đã nộp`
									: `${attempts.totalSubmitted} lượt nộp tuần`}
								{assignments.overdueUnsubmittedCount > 0 && (
									<span className="font-normal text-destructive">
										{` · ${assignments.overdueUnsubmittedCount} quá hạn`}
									</span>
								)}
							</p>
							{assignments.studyPackDueCount > 0 && (
								<p className="text-muted-foreground tabular-nums">
									Self Study Plan: {assignments.studyPackSubmittedCount}/
									{assignments.studyPackDueCount} bài
								</p>
							)}
							<div className="flex flex-wrap items-center gap-1.5">
								{attempts.pendingGradingCount > 0 && (
									<span className="inline-flex items-center rounded-full border border-border bg-card px-2 py-0.5 font-medium text-[11px] text-foreground tabular-nums">
										Chờ chấm: {fmtViInt(attempts.pendingGradingCount)}
									</span>
								)}
								{latestGrade && (
									<span className="text-muted-foreground tabular-nums">
										Điểm mới: {latestGrade.badge} ({latestGrade.skill})
									</span>
								)}
							</div>
							{vocab.totalReviews > 0 && (
								<p className="text-muted-foreground tabular-nums">
									Từ vựng: {fmtViInt(vocab.totalReviews)} lượt ôn
									{vocab.retentionRate !== null
										? ` · ${vocab.retentionRate}% nhớ`
										: ""}
								</p>
							)}
						</>
					)}
				</div>

				<div className="space-y-1 rounded-lg bg-muted/40 p-3">
					{miniBars.quiz ? (
						<>
							<StudentMiniProgressBar
								testId={`weekly-report-student-bar-quiz-${student.studentId}`}
								label="Độ chính xác Quiz"
								metric={miniBars.quiz}
							/>
							<p className="text-muted-foreground tabular-nums">
								Đúng {fmtViInt(objectiveQuiz.correctCount)}/
								{fmtViInt(objectiveQuiz.totalQuestions)} câu
							</p>
						</>
					) : (
						<p className="font-medium text-muted-foreground">
							Top dạng bài hay sai
						</p>
					)}
					{objectiveQuiz.totalQuestions === 0 ? (
						<p className="text-foreground">Chưa có bài tự chấm tuần này</p>
					) : objectiveQuiz.topWeakestTypes.length === 0 ? (
						<p className="text-foreground">Không có câu sai (100% đúng)</p>
					) : (
						<ul className="space-y-1">
							{objectiveQuiz.topWeakestTypes.slice(0, 3).map((wt) => (
								<li key={wt.key} className="space-y-0.5">
									<div className="flex flex-wrap items-center gap-1.5">
										<span className="font-medium text-foreground">
											{wt.label}
										</span>
										<span className="text-muted-foreground">
											({wt.skillLabel})
										</span>
										{wt.priority === "insufficient_data" && (
											<span className="rounded border border-border bg-card px-1 py-0.5 text-[10px] text-muted-foreground">
												Ít dữ liệu
											</span>
										)}
									</div>
									<p className="text-muted-foreground tabular-nums">
										{fmtViInt(wt.incorrectCount)}/{fmtViInt(wt.totalQuestions)}{" "}
										chưa đúng ({fmtViPct(wt.errorRate)}%)
									</p>
								</li>
							))}
						</ul>
					)}
				</div>
			</div>

			<div className="mt-4 flex flex-wrap justify-end gap-2 border-border border-t pt-3">
				<Link
					to="/students/$studentId"
					params={{ studentId: student.studentId }}
					data-testid={`weekly-report-student-profile-link-${student.studentId}`}
					className={buttonVariants({
						variant: "outline",
						size: "sm",
						className: "min-h-9",
					})}
				>
					Hồ sơ học viên
				</Link>
				<Link
					to="/students/$studentId"
					params={{ studentId: student.studentId }}
					search={{ tab: "stats", period: "7d" }}
					data-testid={`weekly-report-student-stats-link-${student.studentId}`}
					className={buttonVariants({
						variant: "ghost",
						size: "sm",
						className: "min-h-9",
					})}
				>
					<span>Thống kê dạng bài</span>
					<ArrowRight aria-hidden="true" className="size-3.5" />
				</Link>
			</div>
		</article>
	);
}
