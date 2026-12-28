import { TodayFocusCard } from "@/components/today/today-focus-card";
import { TodaySessionList } from "@/components/today/today-session-list";
import { TodayTasks } from "@/components/today/today-tasks";
import {
	RefreshTodayButton,
	TodayKicker,
	useTodayWork,
} from "@/components/today/use-today-work";
import { PageHead } from "@/components/ui/page-head";
import {
	type DashboardClassSession,
	nearestUpcomingGroup,
	resolveDashboardFocus,
	sessionDateIso,
	vietnamNowMinutes,
} from "@/lib/dashboard-from-kernel";
import { useData } from "@/lib/data-store";

/** Trang đầu của giao diện gọn: vào buổi dạy bằng một lần bấm, rồi tới việc còn chờ. */
export function TodayPage() {
	const { data, classById, sessionMeetingByClassDate } = useData();
	const { now, todayIso, todaySessions, attendancePending, tasks, riskDrawer } =
		useTodayWork();
	const upcoming = nearestUpcomingGroup(data.lessons, now, data.classes);
	const focus = resolveDashboardFocus({
		todaySessions,
		upcomingGroups: upcoming ? [upcoming] : [],
		now,
	});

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
				kicker={<TodayKicker now={now} />}
				title={
					todaySessions.length > 0
						? `Hôm nay có ${todaySessions.length} buổi dạy`
						: "Hôm nay không có buổi dạy"
				}
				action={<RefreshTodayButton />}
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
					<TodayTasks {...tasks} />
				</div>
			</div>
			{riskDrawer}
		</div>
	);
}
