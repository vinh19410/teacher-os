import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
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
	const hasClass = data.classes.length > 0;
	const hasStudent = data.students.length > 0;
	const settingUp = !hasClass || !hasStudent;
	const staff = useQuery({
		...classTeachersQueryOptions(),
		enabled: settingUp,
	});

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
						onRefresh={async () => {
							// Chỉ bước hướng dẫn dùng tới; không tải được cũng không mất gì.
							if (settingUp) void staff.refetch();
							return (await newLeads.refetch()).isSuccess;
						}}
					/>
				}
			/>
			{settingUp && (
				<CenterSetupGuide
					hasClass={hasClass}
					hasStudent={hasStudent}
					hasTeacher={(staff.data?.teachers.length ?? 0) > 0}
				/>
			)}
			<div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
				<div className="min-w-0">
					<TodayTasks
						{...tasks}
						office={{
							newLeads: newLeads.data?.counts.new ?? 0,
							leadsStatus: newLeads.status,
							settingUp,
						}}
						onRetry={() => {
							tasks.onRetry();
							if (newLeads.isError) void newLeads.refetch();
						}}
						retrying={tasks.retrying || newLeads.isFetching}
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
