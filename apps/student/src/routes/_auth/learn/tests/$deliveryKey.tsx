import { createFileRoute } from "@tanstack/react-router";
import { ACCOUNT_ERROR_CODES } from "@teacher-os/api/contracts";
import { MILESTONE_LOCKED_CODE } from "@teacher-os/api/tuition-milestone";
import { vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { MilestoneLockedNotice } from "@/components/class/milestone-lock";
import { StudentPageGate } from "@/components/layout/student-page-gate";
import Loader from "@/components/loader";
import { StudentErrorView } from "@/components/overview/student-error-view";
import {
	TestDeliveryNotFound,
	TestDeliveryView,
} from "@/components/quiz/test-delivery-view";
import { isHttpError } from "@/lib/query-client";
import { useStudentTestDelivery } from "@/lib/repos/student";

export const Route = createFileRoute("/_auth/learn/tests/$deliveryKey")({
	component: StudentTestPage,
});

function StudentTestPage() {
	const { deliveryKey } = Route.useParams();
	const { session } = Route.useRouteContext();
	const sessionEmail = session?.data?.user?.email;
	const query = useStudentTestDelivery(deliveryKey);

	return (
		<StudentPageGate sessionEmail={sessionEmail}>
			{(me) => {
				const status = isHttpError(query.error) ? query.error.status : null;
				if (status === 404) return <TestDeliveryNotFound />;
				// Mất mạng khi tải lại thì giữ nội dung đang xem.
				if (query.error && (!query.data || status === 401 || status === 403)) {
					const code = isHttpError(query.error) ? query.error.code : undefined;
					if (code === ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL) {
						return <Loader />;
					}
					if (code === MILESTONE_LOCKED_CODE) return <MilestoneLockedNotice />;
					return (
						<StudentErrorView
							code={code}
							userEmail={sessionEmail ?? me.user.email}
						/>
					);
				}
				if (!query.data) return <Loader />;
				const now = new Date();
				return (
					<TestDeliveryView
						delivery={query.data}
						todayISO={vietnamTodayISO(now)}
						nowMs={now.getTime()}
					/>
				);
			}}
		</StudentPageGate>
	);
}
