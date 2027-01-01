import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDashboardReminders } from "@/components/dashboard/use-dashboard-reminders";
import { useRiskStudents } from "@/components/dashboard/use-risk-students";
import { countAwaitingGrade } from "@/components/homework-hub/homework-hub-search";
import { TodayFocusCard } from "@/components/today/today-focus-card";
import { TodaySessionList } from "@/components/today/today-session-list";
import { TodayTasks } from "@/components/today/today-tasks";
import { Button } from "@/components/ui/button";
import { PageHead } from "@/components/ui/page-head";
import { cn } from "@/lib/cn";
import {
	classesWithoutOpenHomework,
	type DashboardClassSession,
	groupLessonsByClassSession,
	hasPendingTodayAttendance,
	lessonsToday,
	nearestUpcomingGroup,
	resolveDashboardFocus,
	sessionDateIso,
	vietnamNowMinutes,
} from "@/lib/dashboard-from-kernel";
import { useData } from "@/lib/data-store";
import { examsWaitingForViewer } from "@/lib/exam-lock";
import { liveGradingQueueQueryOptions } from "@/lib/repos/grading";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Trang đầu của giao diện gọn: vào buổi dạy bằng một lần bấm, rồi tới việc còn chờ. */
export function TodayPage() {
	const { data, classById, refresh, sessionMeetingByClassDate } = useData();
	const { now, todayIso, reminders } = useDashboardReminders();
	const gradingQueue = useQuery(liveGradingQueueQueryOptions());
	const risk = useRiskStudents(now);
	const [refreshing, setRefreshing] = useState(false);

	// Nạp lại snapshot cũng làm mới bộ đếm nhắc việc và hàng chờ chấm.
	async function handleRefresh() {
		setRefreshing(true);
		const ok = await refresh();
		setRefreshing(false);
		if (!ok) {
			toast.error("Không làm mới được. Kiểm tra kết nối mạng rồi thử lại.");
		}
	}

	const queueItems = gradingQueue.data?.items ?? [];
	const dayAgo = now.getTime() - DAY_MS;
	const studyPackClassIds = reminders.data?.studyPackClassIds;

	const todayLessons = lessonsToday(data.lessons, now, data.classes);
	const todaySessions = groupLessonsByClassSession(todayLessons);
	const upcoming = nearestUpcomingGroup(data.lessons, now, data.classes);
	const focus = resolveDashboardFocus({
		todaySessions,
		upcomingGroups: upcoming ? [upcoming] : [],
		now,
	});

	const attendancePending = (session: DashboardClassSession) =>
		hasPendingTodayAttendance(todayLessons, session.classId, session.time);

	/** Cùng thứ tự ưu tiên với khung chi tiết buổi ở trang lớp. */
	const joinUrlFor = (session: DashboardClassSession) => {
		const dateIso = sessionDateIso(session);
		const classSession = dateIso
			? data.classSessions?.find(
					(cs) => cs.classId === session.classId && cs.date === dateIso,
				)
			: undefined;
		return (
			classSession?.zoom ||
			session.lessons.find((lesson) => lesson.zoom)?.zoom ||
			(dateIso &&
				sessionMeetingByClassDate(session.classId, dateIso)?.joinUrl) ||
			""
		);
	};

	return (
		<div data-testid="today-page">
			<PageHead
				kicker={
					<span className="inline-block first-letter:uppercase">
						{now.toLocaleDateString("vi-VN", {
							timeZone: "Asia/Ho_Chi_Minh",
							weekday: "long",
							day: "numeric",
							month: "long",
						})}
					</span>
				}
				title={
					todaySessions.length > 0
						? `Hôm nay có ${todaySessions.length} buổi dạy`
						: "Hôm nay không có buổi dạy"
				}
				action={
					<Button
						variant="outline"
						size="sm"
						onClick={() => void handleRefresh()}
						disabled={refreshing}
					>
						<RefreshCw
							aria-hidden="true"
							className={cn(
								"size-4",
								refreshing && "animate-spin motion-reduce:animate-none",
							)}
						/>
						{refreshing ? "Đang tải…" : "Làm mới"}
					</Button>
				}
			/>
			<div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1.6fr)_minmax(320px,1fr)]">
				<div className="min-w-0 space-y-8">
					<TodayFocusCard
						focus={focus}
						todayIso={todayIso}
						classById={classById}
						joinUrlFor={joinUrlFor}
						attendancePending={attendancePending}
					/>
					{todaySessions.length > 0 && (
						<TodaySessionList
							sessions={todaySessions}
							nowMin={vietnamNowMinutes(now)}
							todayIso={todayIso}
							classById={classById}
							attendancePending={attendancePending}
						/>
					)}
				</div>
				<div className="min-w-0">
					<TodayTasks
						headingRef={risk.headingRef}
						reminders={reminders.data}
						remindersStatus={reminders.status}
						grading={{
							waiting: countAwaitingGrade(queueItems),
							overADay: countAwaitingGrade(
								queueItems.filter(
									(item) => Date.parse(item.submittedAt) < dayAgo,
								),
							),
						}}
						gradingStatus={gradingQueue.status}
						// Server cũ chưa gửi danh sách lớp có Self Study Plan: không đoán.
						classesWithoutHomework={
							studyPackClassIds
								? classesWithoutOpenHomework(
										data.classes,
										data.lessons,
										data.classAssignments ?? [],
										studyPackClassIds,
										now,
									)
								: []
						}
						examsToOpen={examsWaitingForViewer(data)}
						riskRows={risk.rows}
						onSelectRisk={risk.onSelect}
						onRetry={() => {
							if (reminders.isError) void reminders.refetch();
							if (gradingQueue.isError) void gradingQueue.refetch();
						}}
						retrying={reminders.isFetching || gradingQueue.isFetching}
					/>
				</div>
			</div>
			{risk.drawer}
		</div>
	);
}
