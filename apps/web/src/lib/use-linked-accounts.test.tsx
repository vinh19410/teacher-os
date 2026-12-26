// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isHttpError } from "@/lib/kernel-load-state";

const listAccountsMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth-client", () => ({
	authClient: {
		listAccounts: () => listAccountsMock(),
	},
}));

import {
	LINKED_ACCOUNTS_STALE_TIME_MS,
	linkedAccountsQueryKey,
	useLinkedAccounts,
} from "./use-linked-accounts";

function createTestClient() {
	return new QueryClient({
		defaultOptions: {
			queries: {
				staleTime: Number.POSITIVE_INFINITY,
				retry: false,
			},
		},
	});
}

function createWrapper(client: QueryClient) {
	return ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>{children}</QueryClientProvider>
	);
}

describe("useLinkedAccounts", () => {
	beforeEach(() => {
		listAccountsMock.mockReset();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("caches linked accounts across unmount/remount within staleTime and resets on queryClient.clear()", async () => {
		listAccountsMock.mockResolvedValue({
			data: [{ providerId: "google" }],
			error: null,
		});

		const client = createTestClient();
		const wrapper = createWrapper(client);

		const first = renderHook(() => useLinkedAccounts(), { wrapper });
		expect(first.result.current.loading).toBe(true);
		await waitFor(() => expect(first.result.current.loading).toBe(false));
		expect(first.result.current.googleLinked).toBe(true);
		expect(first.result.current.error).toBeNull();
		expect(listAccountsMock).toHaveBeenCalledTimes(1);

		const state = client.getQueryState(linkedAccountsQueryKey);
		expect(state?.data).toBe(true);
		expect(LINKED_ACCOUNTS_STALE_TIME_MS).toBe(60_000);

		first.unmount();
		const second = renderHook(() => useLinkedAccounts(), { wrapper });
		expect(second.result.current.loading).toBe(false);
		expect(second.result.current.googleLinked).toBe(true);
		expect(listAccountsMock).toHaveBeenCalledTimes(1);

		second.unmount();
		act(() => {
			client.clear();
		});
		const third = renderHook(() => useLinkedAccounts(), { wrapper });
		await waitFor(() => expect(third.result.current.loading).toBe(false));
		expect(listAccountsMock).toHaveBeenCalledTimes(2);
	});

	it("surfaces errors, allows reload(), and throws HttpError on HTTP 401/403 status", async () => {
		listAccountsMock
			.mockResolvedValueOnce({
				data: null,
				error: { status: 401, statusText: "Unauthorized", message: "expired" },
			})
			.mockResolvedValueOnce({
				data: [{ providerId: "credential" }],
				error: null,
			});

		const observedErrors: unknown[] = [];
		const client = new QueryClient({
			defaultOptions: {
				queries: { retry: false },
			},
		});
		client.getQueryCache().config.onError = (err) => {
			observedErrors.push(err);
		};

		const wrapper = createWrapper(client);
		const { result } = renderHook(() => useLinkedAccounts(), { wrapper });

		await waitFor(() => expect(result.current.loading).toBe(false));
		expect(result.current.googleLinked).toBeNull();
		expect(result.current.error).toBe("expired");
		expect(observedErrors).toHaveLength(1);
		expect(isHttpError(observedErrors[0])).toBe(true);
		if (isHttpError(observedErrors[0])) {
			expect(observedErrors[0].status).toBe(401);
		}

		await act(async () => {
			await result.current.reload();
		});

		await waitFor(() => expect(result.current.error).toBeNull());
		expect(result.current.googleLinked).toBe(false);
		expect(listAccountsMock).toHaveBeenCalledTimes(2);
	});
});
