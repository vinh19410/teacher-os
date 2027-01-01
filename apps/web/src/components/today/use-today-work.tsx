import { useQuery } from "@tanstack/react-query";
import { canPublishGrade } from "@teacher-os/auth/role";
import { RefreshCw } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { useDashboardReminders } from "@/components/dashboard/use-dashboard-reminders";
import { useRiskStudents } from "@/components/dashboard/use-risk-students";
import { countAwaitingGrade } from "@/components/homework-hub/homework-hub-search";
import type { TodayTasksProps } from "@/components/today/today-tasks";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import {
	classesWithoutOpenHomework,
	type DashboardClassSession,
	groupLessonsByClassSession,
	hasPendingTodayAttendance,
	lessonsToday,
} from "@/lib/dashboard-from-kernel";
import { useData } from "@/lib/data-store";
import { examsWaitingForTeacher } from "@/lib/exam-lock";
import { liveGradingQueueQueryOptions } from "@/lib/repos/grading";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Buổi học trong ngày và việc đang chờ, dùng chung cho Hôm nay của giáo viên và
 * Tổng quan của chủ trung tâm để hai trang luôn đếm giống nhau.
 */
export function useTodayWork(): {
	now: Date;
	todayIso: string;
	todaySessions: DashboardClassSession[];
	attendancePending: (session: DashboardClassSession) => boolean;
	tasks: TodayTasksProps;
	/** Ngăn chi tiết của học viên cần kiểm tra; trang phải dựng nó. */
	riskDrawer: ReactNode;
} {
	const { data } = useData();
	const { now, todayIso, reminders } = useDashboardReminders();
	const gradingQueue = useQuery(liveGradingQueueQueryOptions());
	const risk = useRiskStudents(now);

	const queueItems = gradingQueue.data?.items ?? [];
	const dayAgo = now.getTime() - DAY_MS;
	const studyPackClassIds = reminders.data?.studyPackClassIds;
	const todayLessons = lessonsToday(data.lessons, now, data.classes);

	return {
		now,
		todayIso,
		todaySessions: groupLessonsByClassSession(todayLessons),
		attendancePending: (session) =>
			hasPendingTodayAttendance(todayLessons, session.classId, session.time),
		tasks: {
			headingRef: risk.headingRef,
			reminders: reminders.data,
			remindersStatus: reminders.status,
			grading: {
				waiting: countAwaitingGrade(queueItems),
				overADay: countAwaitingGrade(
					queueItems.filter((item) => Date.parse(item.submittedAt) < dayAgo),
				),
			},
			gradingStatus: gradingQueue.status,
			// Server cũ chưa gửi danh sách lớp có Self Study Plan: không đoán.
			classesWithoutHomework: studyPackClassIds
				? classesWithoutOpenHomework(
						data.classes,
						data.lessons,
						data.classAssignments ?? [],
						studyPackClassIds,
						now,
					)
				: [],
			// Trợ giảng không mở được bài nên không nhắc.
			examsToOpen:
				data.viewer?.role === undefined || canPublishGrade(data.viewer.role)
					? examsWaitingForTeacher(data.classAssignments ?? [], data.classes)
					: 0,
			riskRows: risk.rows,
			onSelectRisk: risk.onSelect,
			onRetry: () => {
				if (reminders.isError) void reminders.refetch();
				if (gradingQueue.isError) void gradingQueue.refetch();
			},
			retrying: reminders.isFetching || gradingQueue.isFetching,
		},
		riskDrawer: risk.drawer,
	};
}

/** Nạp lại snapshot; việc đó cũng làm mới bộ đếm nhắc việc và hàng chờ chấm. */
export function RefreshTodayButton({
	onRefresh,
}: {
	/** Dữ liệu riêng của trang cần nạp lại cùng lúc; `false` khi nạp lỗi. */
	onRefresh?: () => Promise<boolean>;
}) {
	const { refresh } = useData();
	const [refreshing, setRefreshing] = useState(false);

	async function handleRefresh() {
		setRefreshing(true);
		const results = await Promise.all([refresh(), onRefresh?.() ?? true]);
		setRefreshing(false);
		if (results.includes(false)) {
			toast.error("Không làm mới được. Kiểm tra kết nối mạng rồi thử lại.");
		}
	}

	return (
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
	);
}

/** "Thứ Tư, 7 tháng 10" theo giờ Việt Nam. */
export function TodayKicker({ now }: { now: Date }) {
	return (
		<span className="inline-block first-letter:uppercase">
			{now.toLocaleDateString("vi-VN", {
				timeZone: "Asia/Ho_Chi_Minh",
				weekday: "long",
				day: "numeric",
				month: "long",
			})}
		</span>
	);
}
