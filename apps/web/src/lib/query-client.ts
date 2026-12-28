import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { isHttpError } from "@/lib/kernel-load-state";
import * as reauthModule from "@/lib/reauth";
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
const clientUnsubscribes = new WeakMap<QueryClient, () => void>();

/** QueryClient sống suốt phiên tab giáo viên — `main.tsx` và prefetch kernel dùng chung. */
export function getAppQueryClient(): QueryClient {
	appQueryClient ??= createKernelQueryClient();
	return appQueryClient;
}

export function resetAppQueryClientForTest(): void {
	if (appQueryClient) {
		clientUnsubscribes.get(appQueryClient)?.();
		clientUnsubscribes.delete(appQueryClient);
		appQueryClient.clear();
		appQueryClient = null;
	}
}

function handleQueryOrMutationError(error: unknown): void {
	if (!isHttpError(error)) return;
	// A dead session on either read or write paths re-authenticates through the
	// same single-flight guard.
	if (error.status === 401) {
		reauthModule.reauth();
		return;
	}
	// A student-role session (plan #260) triggers the blocked view
	// through the same single-flight flag the write path (bus
	// onRoleBlocked) uses; other 403s keep their own error surfaces.
	if (isStudentRoleRejected(error)) {
		markRoleBlockedFromRead(error.reason);
	}
}

export function createKernelQueryClient(): QueryClient {
	const client = new QueryClient({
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
			// Mất mạng thì lượt ghi lỗi ngay. Mặc định của thư viện là chờ có mạng rồi tự
			// gửi, trong khi người bấm có thể đã bỏ ý định hoặc làm cách khác.
			mutations: { networkMode: "always" },
		},
		queryCache: new QueryCache({
			onError: handleQueryOrMutationError,
		}),
		mutationCache: new MutationCache({
			onError: handleQueryOrMutationError,
		}),
	});
	// Guarded Object.hasOwn lookup avoids Vitest's strict mock Proxy throw when
	// tests mock `@/lib/reauth` with `{ reauth }` only.
	const register = Object.hasOwn(reauthModule, "registerReauthCacheClearer")
		? (
				reauthModule as {
					registerReauthCacheClearer?: (clear: () => void) => () => void;
				}
			).registerReauthCacheClearer
		: undefined;
	if (typeof register === "function") {
		const clientRef = new WeakRef(client);
		const unsubscribe = register(() => {
			const target = clientRef.deref();
			if (target) {
				target.clear();
			} else {
				unsubscribe();
			}
		});
		clientUnsubscribes.set(client, unsubscribe);
	}
	return client;
}
