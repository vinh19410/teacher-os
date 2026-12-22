import { createFileRoute, Navigate } from "@tanstack/react-router";
import {
	ACCOUNT_ERROR_CODES,
	STUDENT_ERROR_CODES,
} from "@teacher-os/api/contracts";
import { parseSafeClassMaterialEntityId } from "@/components/class/class-detail-helpers";
import { ClassNotFound } from "@/components/class/class-detail-view";
import {
	StudentSharedMaterialError,
	StudentSharedMaterialLoading,
	StudentSharedMaterialNotFound,
	StudentSharedMaterialView,
} from "@/components/class/student-shared-material-view";
import { StudentShell } from "@/components/layout/student-shell";
import Loader from "@/components/loader";
import { StudentErrorView } from "@/components/overview/student-error-view";
import { isHttpError } from "@/lib/query-client";
import {
	useClassMaterials,
	useStudentClassDetail,
	useStudentMe,
} from "@/lib/repos/student";
import { toStudentReturnUrl } from "@/lib/validate-return-url";

export const Route = createFileRoute(
	"/_auth/classes/$classId_/materials/$materialId",
)({
	component: StudentSharedMaterialPage,
});

export function StudentSharedMaterialPage() {
	const { classId, materialId } = Route.useParams();
	const { session } = Route.useRouteContext();
	const sessionEmail = session?.data?.user?.email;

	const safeClassId = parseSafeClassMaterialEntityId(classId);
	const safeMaterialId = parseSafeClassMaterialEntityId(materialId);
	const isValidIds = safeClassId !== null && safeMaterialId !== null;

	const meQuery = useStudentMe();
	const detailQuery = useStudentClassDetail(safeClassId ?? "", isValidIds);
	const materialsQuery = useClassMaterials(safeClassId ?? "", isValidIds);

	if (meQuery.isLoading) {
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

	if (!meQuery.data) {
		return <Loader />;
	}

	const me = meQuery.data;
	const userEmail = sessionEmail ?? me.user.email;

	if (me.student.onboardingCompletedAt == null) {
		return (
			<Navigate
				to="/onboarding"
				search={
					isValidIds
						? {
								returnUrl: toStudentReturnUrl(
									`/classes/${encodeURIComponent(safeClassId)}/materials/${encodeURIComponent(safeMaterialId)}`,
								),
							}
						: {}
				}
				replace
			/>
		);
	}

	if (!isValidIds) {
		return (
			<StudentShell userName={me.student.name} userEmail={userEmail}>
				<ClassNotFound />
			</StudentShell>
		);
	}

	if (detailQuery.isLoading || materialsQuery.isLoading) {
		return (
			<StudentShell userName={me.student.name} userEmail={userEmail}>
				<StudentSharedMaterialLoading />
			</StudentShell>
		);
	}

	const detailErr = detailQuery.error;
	const materialsErr = materialsQuery.error;
	if (
		(isHttpError(detailErr) &&
			detailErr.code === ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL) ||
		(isHttpError(materialsErr) &&
			materialsErr.code === ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL)
	) {
		return <Loader />;
	}

	if (
		(isHttpError(detailErr) && detailErr.status === 404) ||
		(isHttpError(materialsErr) && materialsErr.status === 404)
	) {
		return (
			<StudentShell userName={me.student.name} userEmail={userEmail}>
				<ClassNotFound />
			</StudentShell>
		);
	}

	if (detailQuery.isError || materialsQuery.isError) {
		return (
			<StudentShell userName={me.student.name} userEmail={userEmail}>
				<StudentSharedMaterialError
					classId={safeClassId}
					isFetching={detailQuery.isFetching || materialsQuery.isFetching}
					onRetry={() => {
						void detailQuery.refetch();
						void materialsQuery.refetch();
					}}
				/>
			</StudentShell>
		);
	}

	if (!detailQuery.data || !materialsQuery.data) {
		return (
			<StudentShell userName={me.student.name} userEmail={userEmail}>
				<StudentSharedMaterialLoading />
			</StudentShell>
		);
	}

	const material = materialsQuery.data.find((m) => m.id === safeMaterialId);
	if (!material) {
		return (
			<StudentShell userName={me.student.name} userEmail={userEmail}>
				<StudentSharedMaterialNotFound classId={safeClassId} />
			</StudentShell>
		);
	}

	return (
		<StudentShell userName={me.student.name} userEmail={userEmail}>
			<StudentSharedMaterialView
				key={`${safeClassId}:${safeMaterialId}`}
				cls={detailQuery.data.class}
				material={material}
				expectedOrgId={me.student.orgId}
			/>
		</StudentShell>
	);
}
