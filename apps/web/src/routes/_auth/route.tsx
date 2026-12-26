import type { QueryClient } from "@tanstack/react-query";
import { createFileRoute, isRedirect, redirect } from "@tanstack/react-router";
import {
	resolvePostAuthRedirectWithNotice,
	resolveUserRole,
} from "@teacher-os/auth/role";
import { isTransientSessionError } from "@teacher-os/auth/session-cache";
import { markWrongRoleNotice } from "@teacher-os/auth/wrong-role-notice";
import { env } from "@teacher-os/env/web";
import { AppShell } from "@/components/layout/app-shell";
import {
	type AuthSessionResult,
	authClient,
	getServerUrl,
} from "@/lib/auth-client";
import { toPortalReturnUrl } from "@/lib/kernel-load-state";
import { getAppQueryClient } from "@/lib/query-client";
import { reauth } from "@/lib/reauth";
import {
	discardSpeculativeKernelFetch,
	kernelQueryKey,
	kernelQueryOptions,
	startSpeculativeKernelFetch,
} from "@/lib/repos/kernel";
import { beginSessionRevalidation } from "@/lib/role-block";

export { toPortalReturnUrl };

const lastUserIdByClient = new WeakMap<QueryClient, string>();

/**
 * Cổng của tài khoản không phải giáo viên. Super admin mở địa chỉ cũ của cổng
 * quản trị (`/admin…`) sang thẳng `/platform…` và không bị báo là mở nhầm.
 */
function otherRoleTarget(
	role: string,
	locationHref: string,
	markNotice: boolean,
): string {
	const { target, deniedArea } = resolvePostAuthRedirectWithNotice(
		role,
		toPortalReturnUrl(locationHref),
	);
	if (markNotice && deniedArea) markWrongRoleNotice(deniedArea);
	return target;
}

function loginRedirectHref(locationHref: string): string {
	return `/login?returnUrl=${encodeURIComponent(toPortalReturnUrl(locationHref))}`;
}

export const Route = createFileRoute("/_auth")({
	component: AuthLayout,
	beforeLoad: async ({ location, preload }) => {
		const isPreload = Boolean(preload);
		const queryClient = getAppQueryClient();
		const clearWebCache = () => {
			queryClient.clear();
			lastUserIdByClient.delete(queryClient);
		};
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
		const hasWarmKernel =
			!isPreload && queryClient.getQueryData(kernelQueryKey) !== undefined;
		let revalidationHandle: ReturnType<typeof beginSessionRevalidation> | null =
			null;
		const endRevalidation = (suppressPending = false) => {
			const handle = revalidationHandle;
			revalidationHandle = null;
			handle?.({ suppressPending });
		};
		let session: AuthSessionResult;
		try {
			session = await (typeof authClient.getCachedSession === "function"
				? hasWarmKernel
					? authClient.getCachedSession({
							allowStale: false,
							staleWhileRevalidate: true,
							onRevalidateStart: () => {
								revalidationHandle = beginSessionRevalidation();
							},
							onRevalidateEnd: () => {
								endRevalidation(false);
							},
							onRevalidated: (fresh, staleSnapshot) => {
								if (fresh?.error && isTransientSessionError(fresh.error)) {
									return;
								}
								if (!fresh?.data) {
									endRevalidation(true);
									reauth();
									return;
								}
								const freshRole = (
									fresh.data.user as { role?: string | null } | undefined
								)?.role;
								if (freshRole && resolveUserRole(freshRole) !== "teacher") {
									endRevalidation(true);
									authClient.clearSessionCache?.();
									clearWebCache();
									const target = otherRoleTarget(
										freshRole,
										location.href,
										true,
									);
									if (typeof window !== "undefined") {
										window.location.assign(target);
									}
									return;
								}
								const prevUserId = (
									staleSnapshot?.data?.user as { id?: string } | undefined
								)?.id;
								const freshUserId = (
									fresh.data.user as { id?: string } | undefined
								)?.id;
								if (prevUserId && freshUserId && freshUserId !== prevUserId) {
									endRevalidation(true);
									authClient.clearSessionCache?.();
									clearWebCache();
									if (typeof window !== "undefined") {
										window.location.reload();
									}
								}
							},
						})
					: authClient.getCachedSession({ allowStale: isPreload })
				: authClient.getSession());
		} catch (error) {
			endRevalidation(true);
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
				clearWebCache();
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
				clearWebCache();
			}
			// Carry the current location with the portal's prefix so a re-auth on root
			// `/login` lands the person back where they were. `location.href` is
			// the full path incl. search + hash (no origin, stripped of basepath).
			throw redirect({
				href: loginRedirectHref(location.href),
				reloadDocument: true,
			});
		}

		// Cross-role auto-redirect: giữ nguyên cookie session (không gọi signOut)
		// và chuyển sang đúng cổng (`/student` hoặc `/platform`).
		const role = (session.data.user as { role?: string | null } | undefined)
			?.role;
		if (role && resolveUserRole(role) !== "teacher") {
			discardSpeculative();
			authClient.clearSessionCache?.();
			clearWebCache();
			throw redirect({
				href: otherRoleTarget(role, location.href, !isPreload),
				reloadDocument: true,
			});
		}

		const currentUserId = (session.data.user as { id?: string } | undefined)
			?.id;
		if (!isPreload && currentUserId) {
			const prevUserId = lastUserIdByClient.get(queryClient);
			if (prevUserId && prevUserId !== currentUserId) {
				clearWebCache();
			}
			lastUserIdByClient.set(queryClient, currentUserId);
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
