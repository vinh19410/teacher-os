import { QueryClientContext } from "@tanstack/react-query";
import { useCallback, useContext, useSyncExternalStore } from "react";
import { kernelQueryKey } from "./repos/kernel";

/**
 * Vai trò người đang xem, đọc từ snapshot trong cache và tự cập nhật khi
 * snapshot tải lại. `undefined` khi chưa có snapshot. Không cần `DataProvider`,
 * nên component dùng được cả ngoài khung trang.
 */
export function useViewerRole(): string | undefined {
	const queryClient = useContext(QueryClientContext);
	const subscribe = useCallback(
		(onStoreChange: () => void) =>
			queryClient?.getQueryCache().subscribe(onStoreChange) ??
			(() => undefined),
		[queryClient],
	);
	return useSyncExternalStore(
		subscribe,
		() =>
			queryClient?.getQueryData<{ viewer?: { role?: string } }>(kernelQueryKey)
				?.viewer?.role,
		() => undefined,
	);
}
