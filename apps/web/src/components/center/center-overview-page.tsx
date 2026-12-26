import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { CenterClassTeachersResponse } from "@teacher-os/api/class-teacher-contracts";
import { OrgStatsSection } from "@/components/dashboard/org-stats-section";
import { TodaySessionList } from "@/components/today/today-session-list";
import { TodayTasks } from "@/components/today/today-tasks";
import {
	RefreshTodayButton,
	TodayKicker,
	useTodayWork,
} from "@/components/today/use-today-work";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHead } from "@/components/ui/page-head";
import { vietnamNowMinutes } from "@/lib/dashboard-from-kernel";
import { useData } from "@/lib/data-store";
import { classTeachersQueryOptions } from "@/lib/repos/class-teachers";
import { leadsQueryOptions } from "@/lib/repos/leads";
import { tuitionTotals } from "@/lib/tuition-from-kernel";
import { CenterSetupGuide } from "./center-setup-guide";

/**
 * Lớp đang học mà chưa ai đứng. Trung tâm chưa có giáo viên nào thì chủ trung tâm
 * tự dạy, nên không nhắc.
 */
function classesWithoutTeacher(staff: CenterClassTeachersResponse | undefined) {
	if (!staff || staff.teachers.length === 0) return [];
	return staff.classes
		.filter((cls) => cls.classStatus === "active" && !cls.teacherIds.length)
		.map((cls) => ({ id: cls.classId, name: cls.className }));
}

/**
 * Trang đầu của chủ trung tâm: việc đang chờ trước, rồi tới các buổi trong ngày
 * và quy mô trung tâm. Mọi con số đều đã có ở màn mà nó dẫn tới.
 */
export function CenterOverviewPage() {
	const { data, classById } = useData();
	const { now, todayIso, todaySessions, attendancePending, tasks, riskDrawer } =
		useTodayWork();
	// Cùng khóa cache với bộ lọc "Mới" ở màn Đăng ký mới.
	const newLeads = useQuery({
		...leadsQueryOptions({ status: "new" }),
		refetchOnMount: "always",
	});
	const staff = useQuery(classTeachersQueryOptions());
	const hasClass = data.classes.length > 0;
	const hasStudent = data.students.length > 0;

	return (
		<div data-testid="center-overview">
			<PageHead
				kicker={<TodayKicker now={now} />}
				title="Tổng quan"
				lead={
					hasClass
						? todaySessions.length > 0
							? `Hôm nay trung tâm có ${todaySessions.length} buổi học.`
							: "Hôm nay trung tâm không có buổi học."
						: undefined
				}
				action={
					<RefreshTodayButton
						onRefresh={async () =>
							(await Promise.all([newLeads.refetch(), staff.refetch()])).every(
								(result) => result.isSuccess,
							)
						}
					/>
				}
			/>
			{(!hasClass || !hasStudent) && (
				<CenterSetupGuide hasClass={hasClass} hasStudent={hasStudent} />
			)}
			<div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
				<div className="min-w-0">
					<TodayTasks
						{...tasks}
						office={{
							newLeads: newLeads.data?.counts.new ?? 0,
							leadsStatus: newLeads.status,
							classesWithoutTeacher: classesWithoutTeacher(staff.data),
							staffStatus: staff.status,
						}}
						onRetry={() => {
							tasks.onRetry();
							if (newLeads.isError) void newLeads.refetch();
							if (staff.isError) void staff.refetch();
						}}
						retrying={tasks.retrying || newLeads.isFetching || staff.isFetching}
					/>
				</div>
				{(hasClass || hasStudent) && (
					<div className="min-w-0 space-y-8">
						{todaySessions.length > 0 ? (
							<TodaySessionList
								sessions={todaySessions}
								nowMin={vietnamNowMinutes(now)}
								todayIso={todayIso}
								classById={classById}
								attendancePending={attendancePending}
							/>
						) : (
							<section aria-labelledby="overview-sessions-title">
								<h2
									id="overview-sessions-title"
									className="mb-3 font-semibold text-lg tracking-tight"
								>
									Các buổi hôm nay
								</h2>
								<Card className="p-4 text-muted-foreground text-sm">
									Hôm nay không có buổi học nào.
								</Card>
							</section>
						)}
						<Link
							to="/schedule"
							className={buttonVariants({
								variant: "outline",
								size: "sm",
							})}
						>
							Xem lịch cả tuần
						</Link>
						<OrgStatsSection
							activeClassCount={
								data.classes.filter((cls) => cls.status === "active").length
							}
							studentCount={data.students.length}
							canAccessFinance={data.viewer?.canAccessFinance === true}
							outstanding={tuitionTotals(data.invoices).outstanding}
						/>
					</div>
				)}
			</div>
			{riskDrawer}
		</div>
	);
}
