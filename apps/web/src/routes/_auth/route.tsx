import { createFileRoute, isRedirect, redirect } from "@tanstack/react-router";
import { resolveUserRole, roleHomePath } from "@teacher-os/auth/role";
import { env } from "@teacher-os/env/web";
import { AppShell } from "@/components/layout/app-shell";
import {
	type AuthSessionResult,
	authClient,
	getServerUrl,
} from "@/lib/auth-client";
import { toTeacherReturnUrl } from "@/lib/kernel-load-state";
import { getAppQueryClient } from "@/lib/query-client";
import { kernelQueryOptions } from "@/lib/repos/kernel";

export { toTeacherReturnUrl };

function loginRedirectHref(locationHref: string): string {
	return `/login?returnUrl=${encodeURIComponent(toTeacherReturnUrl(locationHref))}`;
}

export const Route = createFileRoute("/_auth")({
	component: AuthLayout,
	beforeLoad: async ({ location, preload }) => {
		const isPreload = Boolean(preload);
		// #960: snapshot kernel không chờ get-session xong. Prefetch dùng chung
		// cache `['kernel']` (staleTime Infinity) nên lần điều hướng sau không tải lại.
		if (typeof window !== "undefined") {
			const baseUrl = getServerUrl(env.VITE_SERVER_URL);
			void getAppQueryClient()
				.prefetchQuery(kernelQueryOptions(baseUrl))
				.catch(() => undefined);
		}
		let session: AuthSessionResult;
		try {
			session = await (typeof authClient.getCachedSession === "function"
				? authClient.getCachedSession({ allowStale: isPreload })
				: authClient.getSession());
		} catch (error) {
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
			authClient.clearSessionCache?.();
			throw redirect({
				href: roleHomePath(role),
				reloadDocument: true,
			});
		}

		return { session };
	},
});

function AuthLayout() {
	return <AppShell />;
}
