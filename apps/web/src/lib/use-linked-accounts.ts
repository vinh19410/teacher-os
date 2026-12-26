import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { authClient } from "@/lib/auth-client";
import { HttpError } from "@/lib/kernel-load-state";

export const LINKED_ACCOUNTS_STALE_TIME_MS = 60_000;
export const linkedAccountsQueryKey = ["auth", "linked-accounts"] as const;

export interface LinkedAccountsState {
	/** true/false once loaded; null while nothing is known yet. */
	googleLinked: boolean | null;
	loading: boolean;
	/** Set when listAccounts itself fails — the card must surface it (with a
	 * retry) instead of sticking on an empty state forever. */
	error: string | null;
	reload: () => Promise<void>;
}

export function useLinkedAccounts(): LinkedAccountsState {
	const query = useQuery({
		queryKey: linkedAccountsQueryKey,
		queryFn: async () => {
			const { data, error } = await authClient.listAccounts();
			if (error) {
				const message =
					error.message ||
					error.statusText ||
					"Không tải được trạng thái liên kết.";
				const rawError = error as {
					status?: unknown;
					code?: unknown;
					reason?: unknown;
				};
				if (typeof rawError.status === "number" && rawError.status > 0) {
					const code =
						typeof rawError.code === "string" ? rawError.code : undefined;
					const reason =
						typeof rawError.reason === "string" ? rawError.reason : code;
					throw new HttpError(rawError.status, message, { code, reason });
				}
				throw new Error(message);
			}
			return (
				Array.isArray(data) &&
				data.some((account) => account.providerId === "google")
			);
		},
		staleTime: LINKED_ACCOUNTS_STALE_TIME_MS,
	});

	const reload = useCallback(async () => {
		await query.refetch();
	}, [query]);

	const loading = query.isPending || (query.isFetching && query.isError);
	const error = query.isError
		? query.error instanceof Error
			? query.error.message
			: "Không tải được trạng thái liên kết."
		: null;
	const googleLinked = query.isError ? null : (query.data ?? null);

	return { googleLinked, loading, error, reload };
}
