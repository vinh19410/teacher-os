import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ACCOUNT_ERROR_CODES } from "@teacher-os/api/contracts";
import { useEffect, useSyncExternalStore } from "react";
import { StudentPageGate } from "@/components/layout/student-page-gate";
import Loader from "@/components/loader";
import { StudentErrorView } from "@/components/overview/student-error-view";
import {
	type ScheduleTab,
	StudentScheduleView,
} from "@/components/schedule/student-schedule-view";
import { isHttpError, studentQueryClient } from "@/lib/query-client";
import {
	studentMeQueryOptions,
	studentScheduleQueryOptions,
	useStudentMe,
	useStudentSchedule,
} from "@/lib/repos/student";
import {
	getActiveStudentOrgId,
	subscribeActiveStudentOrg,
} from "@/lib/student-org-storage";
import { hasEndedOvernightSession } from "@/lib/student-overview-selectors";
import { useNowMs } from "@/lib/use-now-ms";

export interface ScheduleSearch {
	tab?: ScheduleTab;
	classId?: string;
}

export const Route = createFileRoute("/_auth/schedule")({
	validateSearch: (search: Record<string, unknown>): ScheduleSearch => {
		const tab =
			search.tab === "upcoming" ||
			search.tab === "completed" ||
			search.tab === "all"
				? search.tab
				: undefined;
		const classId =
			typeof search.classId === "string" && search.classId.length > 0
				? search.classId
				: undefined;
		return { tab, classId };
	},
	loader: () => {
		void Promise.resolve(
			studentQueryClient.ensureQueryData(studentMeQueryOptions()),
		)
			.then((me) => {
				if (me?.student?.onboardingCompletedAt == null) return;
				const activeOrgId = getActiveStudentOrgId();
				const isOrgAligned = !activeOrgId || me.student.orgId === activeOrgId;
				if (!isOrgAligned) return;
				const resolvedOrgId = activeOrgId ?? me.student.orgId;
				void studentQueryClient.prefetchQuery(
					studentScheduleQueryOptions(resolvedOrgId, { staleTime: 30_000 }),
				);
			})
			.catch(() => undefined);
	},
	component: StudentSchedulePage,
});

export function StudentSchedulePage() {
	const { session } = Route.useRouteContext();
	const sessionEmail = session?.data?.user?.email;
	const { tab, classId } = Route.useSearch();
	const navigate = useNavigate();

	const meQuery = useStudentMe();
	const activeOrgId = useSyncExternalStore(
		subscribeActiveStudentOrg,
		getActiveStudentOrgId,
		getActiveStudentOrgId,
	);
	const isOrgAligned =
		!activeOrgId || meQuery.data?.student.orgId === activeOrgId;
	const resolvedOrgId = activeOrgId ?? meQuery.data?.student.orgId;

	const scheduleQuery = useStudentSchedule({
		enabled:
			isOrgAligned && meQuery.data?.student.onboardingCompletedAt != null,
		orgIdOverride: resolvedOrgId,
		staleTime: 30_000,
		refetchOnMount: true,
		refetchOnWindowFocus: true,
	});

	// Thẻ lớp hiện Buổi tới do server chọn: ca khuya từ hôm qua hết giờ thì tải
	// lại để thẻ chuyển sang buổi kế tiếp cùng lúc với danh sách bên dưới.
	const queryClient = useQueryClient();
	const nowMs = useNowMs();
	const classes = scheduleQuery.data?.classes;
	useEffect(() => {
		if (classes && hasEndedOvernightSession(classes, nowMs)) {
			void queryClient.invalidateQueries({ queryKey: ["student", "schedule"] });
		}
	}, [queryClient, classes, nowMs]);

	const handleTabChange = (newTab: ScheduleTab) => {
		void navigate({
			to: "/schedule",
			search: {
				tab: newTab === "upcoming" ? undefined : newTab,
				classId,
			},
			replace: true,
		});
	};

	const handleClassChange = (newClassId: string) => {
		void navigate({
			to: "/schedule",
			search: {
				tab,
				classId: newClassId === "all" ? undefined : newClassId,
			},
			replace: true,
		});
	};

	return (
		<StudentPageGate sessionEmail={sessionEmail}>
			{(me) => {
				if (scheduleQuery.isLoading) {
					return <Loader />;
				}

				if (scheduleQuery.error && !scheduleQuery.data) {
					const err = scheduleQuery.error;
					const code = isHttpError(err) ? err.code : undefined;
					if (code === ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL) {
						return <Loader />;
					}
					return (
						<StudentErrorView
							code={code}
							userEmail={sessionEmail ?? me.user.email}
						/>
					);
				}

				const data = scheduleQuery.data;
				if (!data) {
					return <Loader />;
				}

				return (
					<StudentScheduleView
						classes={data.classes}
						lessons={data.lessons}
						selectedTab={tab ?? "upcoming"}
						onTabChange={handleTabChange}
						selectedClassId={classId ?? "all"}
						onClassChange={handleClassChange}
					/>
				);
			}}
		</StudentPageGate>
	);
}
