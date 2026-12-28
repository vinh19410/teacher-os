import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import {
	ACCOUNT_ERROR_CODES,
	STUDENT_ERROR_CODES,
} from "@teacher-os/api/contracts";
import { vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { useCallback } from "react";
import {
	buildClassDetailSearch,
	type ClassDetailSearchState,
	parseClassDetailSearch,
} from "@/components/class/class-detail-helpers";
import {
	ClassDetailView,
	ClassNotFound,
} from "@/components/class/class-detail-view";
import { StudentShell } from "@/components/layout/student-shell";
import Loader from "@/components/loader";
import { StudentErrorView } from "@/components/overview/student-error-view";
import { isHttpError, studentQueryClient } from "@/lib/query-client";
import {
	studentClassDetailQueryOptions,
	studentMeQueryOptions,
	useStudentClassDetail,
	useStudentMe,
} from "@/lib/repos/student";

export const Route = createFileRoute("/_auth/classes/$classId")({
	validateSearch: (search: Record<string, unknown>): ClassDetailSearchState =>
		parseClassDetailSearch(search),
	loader: ({ params: { classId } }) => {
		void studentQueryClient.prefetchQuery(studentMeQueryOptions());
		void studentQueryClient.prefetchQuery(
			studentClassDetailQueryOptions(classId),
		);
	},
	component: StudentClassDetailPage,
});

function StudentClassDetailPage() {
	const { classId } = Route.useParams();
	const searchState = Route.useSearch();
	const navigate = useNavigate();

	const handleSearchChange = useCallback(
		(updater: (prev: ClassDetailSearchState) => ClassDetailSearchState) => {
			void navigate({
				to: "/classes/$classId",
				params: { classId },
				search: (prev) =>
					buildClassDetailSearch(
						updater(parseClassDetailSearch(prev as Record<string, unknown>)),
					),
				replace: true,
				resetScroll: false,
			});
		},
		[classId, navigate],
	);

	const { session } = Route.useRouteContext();
	const sessionEmail = session?.data?.user?.email;
	const meQuery = useStudentMe();
	const detailQuery = useStudentClassDetail(classId);

	if (meQuery.isLoading || detailQuery.isLoading) {
		return <Loader />;
	}

	if (meQuery.error) {
		const err = meQuery.error;
		const code = isHttpError(err) ? err.code : undefined;
		if (code === ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL) {
			return <Loader />;
		}
		if (code === STUDENT_ERROR_CODES.NOT_LINKED) {
			return (
				<StudentShell userEmail={sessionEmail}>
					<StudentErrorView code={code} userEmail={sessionEmail} />
				</StudentShell>
			);
		}
		return (
			<StudentErrorView
				code={code}
				userEmail={sessionEmail}
				showWrongRoleNotice
			/>
		);
	}

	if (meQuery.data?.student.onboardingCompletedAt == null) {
		return <Navigate to="/onboarding" />;
	}

	const me = meQuery.data;
	const userEmail = sessionEmail ?? me.user.email;

	if (detailQuery.error) {
		const err = detailQuery.error;
		// Đổi org khi đang ở trang lớp cũng rơi vào đây: lớp không thuộc org
		// mới → server 404.
		if (isHttpError(err) && err.status === 404) {
			return (
				<StudentShell userName={me.student.name} userEmail={userEmail}>
					<ClassNotFound />
				</StudentShell>
			);
		}
		const code = isHttpError(err) ? err.code : undefined;
		if (code === ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL) {
			return <Loader />;
		}
		return (
			<StudentShell userName={me.student.name} userEmail={userEmail}>
				<StudentErrorView code={code} userEmail={userEmail} />
			</StudentShell>
		);
	}

	if (!detailQuery.data) {
		return <Loader />;
	}

	// Một nguồn `now` duy nhất: todayISO suy ra từ chính now (#393).
	const now = new Date();

	return (
		<StudentShell userName={me.student.name} userEmail={me.user.email}>
			<ClassDetailView
				key={classId}
				detail={detailQuery.data}
				todayISO={vietnamTodayISO(now)}
				now={now}
				searchState={searchState}
				onSearchChange={handleSearchChange}
			/>
		</StudentShell>
	);
}
