import {
	createFileRoute,
	Outlet,
	redirect,
	useRouterState,
} from "@tanstack/react-router";
import { roleHomePath } from "@teacher-os/auth/role";
import { markWrongRoleNotice } from "@teacher-os/auth/wrong-role-notice";
import { StudentFeedbackPopupHost } from "@/components/feedback/student-feedback-popup-host";
import {
	authClient,
	getSessionUserRole,
	isStudentSession,
} from "@/lib/auth-client";
import {
	clearStudentQueryCacheIfUserChanged,
	syncStudentSessionUser,
} from "@/lib/query-client";
import { toStudentReturnUrl } from "@/lib/validate-return-url";

export { toStudentReturnUrl };

export const Route = createFileRoute("/_auth")({
	component: AuthLayout,
	beforeLoad: async ({ location, preload }) => {
		const isPreload = Boolean(preload);
		let session: Awaited<ReturnType<typeof authClient.getCachedSession>> | null;
		try {
			session = await authClient.getCachedSession({ allowStale: isPreload });
		} catch {
			session = null;
		}
		if (!session?.data) {
			if (!isPreload) {
				syncStudentSessionUser(null);
				authClient.clearSessionCache?.();
			}
			throw redirect({
				href: `/login?returnUrl=${encodeURIComponent(toStudentReturnUrl(location.href))}`,
				reloadDocument: true,
			});
		}
		if (!isStudentSession(session.data)) {
			const role = getSessionUserRole(session.data);
			// Luôn xoá cache phiên sai vai trò (kể cả khi preload) để tránh giữ nhầm
			// phiên giáo viên/admin trong cổng học viên; chỉ dọn QueryClient/storage
			// cục bộ khi là điều hướng thật.
			authClient.clearSessionCache?.();
			if (!isPreload) {
				syncStudentSessionUser(null);
				// Hover preload không được ghi cờ — nếu không, lần vào cổng đúng
				// sau đó sẽ hiện banner dù người dùng chưa bị chuyển hướng.
				if (role) markWrongRoleNotice("student");
			}
			throw redirect({
				href: role ? roleHomePath(role) : "/login",
				reloadDocument: true,
			});
		}
		if (session.data.user?.id) {
			if (isPreload) {
				clearStudentQueryCacheIfUserChanged(session.data.user.id);
			} else {
				syncStudentSessionUser(session.data.user.id);
			}
		}
		return { session };
	},
});

function AuthLayout() {
	const { session } = Route.useRouteContext();
	const isNotFound = useRouterState({
		select: (s) =>
			s.matches.some(
				(m) =>
					m.status === "notFound" ||
					Boolean((m as { globalNotFound?: unknown }).globalNotFound) ||
					Boolean((m as { _notFound?: unknown })._notFound),
			),
	});
	return (
		<>
			<Outlet />
			{!isNotFound && (
				<StudentFeedbackPopupHost userId={session?.data?.user?.id} />
			)}
		</>
	);
}
