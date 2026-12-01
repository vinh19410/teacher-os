import { QueryCache, QueryClient } from "@tanstack/react-query";
import { isHttpError } from "@/lib/kernel-load-state";
import { reauth } from "@/lib/reauth";
import { isStudentRoleRejected } from "@/lib/repos/kernel";
import { markRoleBlockedFromRead } from "@/lib/role-block";

/**
 * Factory for the app's QueryClient — created once at module scope in
 * main.tsx so the cache survives re-renders. Defaults mirror the kernel's
 * fail-safe contract: no auto-retry (a failed load shows the blocking error
 * screen immediately; the bus manages its own 2-attempt refresh), and no
 * background refetching — the `['kernel']` entry is refreshed only through
 * the command bus or an explicit retry.
 */
let appQueryClient: QueryClient | null = null;

/** QueryClient sống suốt phiên tab giáo viên — `main.tsx` và prefetch kernel dùng chung. */
export function getAppQueryClient(): QueryClient {
	appQueryClient ??= createKernelQueryClient();
	return appQueryClient;
}

export function resetAppQueryClientForTest(): void {
	appQueryClient?.clear();
	appQueryClient = null;
}

export function createKernelQueryClient(): QueryClient {
	return new QueryClient({
		defaultOptions: {
			queries: {
				staleTime: Number.POSITIVE_INFINITY,
				gcTime: 5 * 60_000,
				refetchOnWindowFocus: false,
				refetchOnReconnect: false,
				retry: false,
				// Never pause on navigator.onLine=false: a paused query makes
				// refetchQueries resolve without fetching (a fake "refreshed"),
				// and an offline first load would gate on pending forever.
				// Offline attempts must RUN and fail like plain fetch did.
				networkMode: "offlineFirst",
			},
		},
		queryCache: new QueryCache({
			onError: (error) => {
				if (!isHttpError(error)) return;
				// A dead session on the read path re-authenticates through the
				// same single-flight guard the write path (bus onAuthLost) uses.
				if (error.status === 401) {
					reauth();
					return;
				}
				// A student-role session (plan #260) triggers the blocked view
				// through the same single-flight flag the write path (bus
				// onRoleBlocked) uses; other 403s keep their own error surfaces.
				if (isStudentRoleRejected(error)) {
					markRoleBlockedFromRead(error.reason);
				}
			},
		}),
	});
}
