import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import { ACCOUNT_ERROR_CODES } from "@teacher-os/api/contracts";
import { WRONG_ROLE_NOTICE_STORAGE_KEY } from "@teacher-os/auth/wrong-role-notice";
import { WrongRoleNotice } from "@teacher-os/ui/components/wrong-role-notice";
import { Loader } from "@/components/loader";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";
import { StudentErrorView } from "@/components/overview/student-error-view";
import { isHttpError } from "@/lib/query-client";
import { useStudentMe } from "@/lib/repos/student";
import { resolveStudentInternalNavigation } from "@/lib/validate-return-url";

export const Route = createFileRoute("/_auth/onboarding")({
	validateSearch: (
		search: Record<string, unknown>,
	): { returnUrl?: string } => ({
		returnUrl:
			typeof search.returnUrl === "string" ? search.returnUrl : undefined,
	}),
	component: StudentOnboardingPage,
});

export function StudentOnboardingPage() {
	const navigate = useNavigate();
	const { returnUrl } = Route.useSearch();
	const { session } = Route.useRouteContext();
	const sessionEmail = session?.data?.user?.email;
	const meQuery = useStudentMe();
	const target = resolveStudentInternalNavigation(returnUrl, {
		disallowOnboarding: true,
	});
	const navigationTarget = {
		to: target.to as "/",
		...(target.search ? { search: target.search as never } : {}),
		...(target.hash ? { hash: target.hash } : {}),
	};

	if (meQuery.isLoading) return <Loader />;
	if (meQuery.error) {
		const err = meQuery.error;
		const code = isHttpError(err) ? err.code : undefined;
		if (code === ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL) {
			return <Loader />;
		}
		// User chưa verify vào thẳng /onboarding vẫn thấy màn chờ xác thực cũ
		return (
			<StudentErrorView
				code={code}
				userEmail={sessionEmail}
				showWrongRoleNotice
			/>
		);
	}
	if (meQuery.data?.student.onboardingCompletedAt != null) {
		return <Navigate {...navigationTarget} replace />;
	}
	return (
		<div className="flex min-h-screen flex-col items-center justify-center bg-background p-4 sm:p-6">
			<div className="w-full max-w-[560px]">
				<WrongRoleNotice storageKey={WRONG_ROLE_NOTICE_STORAGE_KEY} />
				<OnboardingWizard
					key={meQuery.data?.student.id ?? "onboarding-wizard"}
					onCompleted={() =>
						void navigate({ ...navigationTarget, replace: true })
					}
					initialEntryScore={meQuery.data?.student.entryScore}
					orgId={meQuery.data?.student.orgId}
				/>
			</div>
		</div>
	);
}
