import { useDashboardReminders } from "@/components/dashboard/use-dashboard-reminders";
import { TodayFocusCard } from "@/components/today/today-focus-card";
import { TodaySessionList } from "@/components/today/today-session-list";
import { TodayTasks } from "@/components/today/today-tasks";
import { PageHead } from "@/components/ui/page-head";
import {
	classesWithoutOpenHomework,
	type DashboardClassSession,
	groupLessonsByClassSession,
	hasPendingTodayAttendance,
	lessonsToday,
	nearestUpcomingGroup,
	resolveDashboardFocus,
	sessionDateIso,
	ungradedAssignmentsCount,
	vietnamNowMinutes,
} from "@/lib/dashboard-from-kernel";
import { useData } from "@/lib/data-store";

/** Trang đầu của giao diện gọn: vào buổi dạy bằng một lần bấm, rồi tới việc còn chờ. */
export function TodayPage() {
	const { data, classById, sessionMeetingByClassDate } = useData();
	const { now, todayIso, reminders } = useDashboardReminders();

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
						reminders={reminders.data}
						status={reminders.status}
						onRetry={() => void reminders.refetch()}
						retrying={reminders.isFetching}
						ungradedCount={ungradedAssignmentsCount(
							data.students,
							data.classes,
							data.classAssignments ?? [],
							data.assignmentPrompts,
						)}
						classesWithoutHomework={classesWithoutOpenHomework(
							data.classes,
							data.lessons,
							data.classAssignments ?? [],
							now,
						)}
					/>
				</div>
			</div>
		</div>
	);
}
