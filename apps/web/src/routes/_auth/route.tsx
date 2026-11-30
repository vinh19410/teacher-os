import { createFileRoute, isRedirect, redirect } from "@tanstack/react-router";
import { resolveUserRole, roleHomePath } from "@teacher-os/auth/role";
import { markWrongRoleNotice } from "@teacher-os/auth/wrong-role-notice";
import { env } from "@teacher-os/env/web";
import { AppShell } from "@/components/layout/app-shell";
import {
	type AuthSessionResult,
	authClient,
	getServerUrl,
} from "@/lib/auth-client";
import { toTeacherReturnUrl } from "@/lib/kernel-load-state";
import { getAppQueryClient } from "@/lib/query-client";
import {
	discardSpeculativeKernelFetch,
	kernelQueryKey,
	kernelQueryOptions,
	startSpeculativeKernelFetch,
} from "@/lib/repos/kernel";

export { toTeacherReturnUrl };

function loginRedirectHref(locationHref: string): string {
	return `/login?returnUrl=${encodeURIComponent(toTeacherReturnUrl(locationHref))}`;
}

export const Route = createFileRoute("/_auth")({
	component: AuthLayout,
	beforeLoad: async ({ location, preload }) => {
		const isPreload = Boolean(preload);
		const queryClient = getAppQueryClient();
		const baseUrl =
			typeof window !== "undefined" && !isPreload
				? getServerUrl(env.VITE_SERVER_URL)
				: null;
		// #960: bắn raw fetch song song với get-session, chỉ handoff vào QueryCache
		// sau khi xác nhận đúng phiên teacher — tránh 401/403 làm kích hoạt reauth()
		// hoặc markRoleBlocked() trên preload, khách chưa đăng nhập, hay học viên.
		const speculativeToken =
			baseUrl !== null &&
			queryClient.getQueryData(kernelQueryKey) === undefined &&
			queryClient.isFetching({ queryKey: kernelQueryKey }) === 0
				? startSpeculativeKernelFetch(baseUrl)
				: null;
		const discardSpeculative = () => {
			if (speculativeToken !== null) {
				discardSpeculativeKernelFetch(speculativeToken);
			}
		};
		let session: AuthSessionResult;
		try {
			session = await (typeof authClient.getCachedSession === "function"
				? authClient.getCachedSession({ allowStale: isPreload })
				: authClient.getSession());
		} catch (error) {
			discardSpeculative();
			if (
				(typeof isRedirect === "function" && isRedirect(error)) ||
				(typeof error === "object" &&
					error !== null &&
					("to" in error || "href" in error || "isRedirect" in error))
			) {
				throw error;
			}
			if (!isPreload) {
				authClient.clearSessionCache?.();
			}
			throw redirect({
				href: loginRedirectHref(location.href),
				reloadDocument: true,
			});
		}

		if (!session?.data) {
			discardSpeculative();
			if (!isPreload) {
				authClient.clearSessionCache?.();
			}
			// Carry the current location with `/teacher` prefix so a re-auth on root
			// `/login` lands the teacher back where they were. `location.href` is
			// the full path incl. search + hash (no origin, stripped of basepath).
			throw redirect({
				href: loginRedirectHref(location.href),
				reloadDocument: true,
			});
		}

		// Cross-role auto-redirect: giữ nguyên cookie session (không gọi signOut)
		// và chuyển sang đúng cổng (`/student` hoặc `/admin`).
		const role = (session.data.user as { role?: string | null } | undefined)
			?.role;
		if (role && resolveUserRole(role) !== "teacher") {
			discardSpeculative();
			authClient.clearSessionCache?.();
			if (!isPreload) markWrongRoleNotice();
			throw redirect({
				href: roleHomePath(role),
				reloadDocument: true,
			});
		}

		if (speculativeToken !== null && baseUrl !== null) {
			void queryClient
				.prefetchQuery(kernelQueryOptions(baseUrl))
				.catch(() => undefined);
		}

		return { session };
	},
});

function AuthLayout() {
	return <AppShell />;
}
