/**
 * QueryClient defaults + the global 401 re-auth wiring. `reauth` runs REAL
 * here — only the auth-client transport is mocked, so the single-flight
 * guard itself is the thing under test (F3).
 */
import { onlineManager } from "@tanstack/react-query";
import { afterEach, describe, expect, test, vi } from "vitest";
import { HttpError } from "@/lib/kernel-load-state";

const signOutMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("@/lib/auth-client", () => ({
	authClient: { signOut: signOutMock },
}));

import { createKernelQueryClient } from "@/lib/query-client";
import { resetReauthForTests } from "@/lib/reauth";
import { kernelQueryOptions } from "@/lib/repos/kernel";

afterEach(() => {
	resetReauthForTests();
	signOutMock.mockClear();
	vi.unstubAllGlobals();
});

describe("createKernelQueryClient", () => {
	test("defaults pin 60s staleTime, no retry, no background refetch, never paused, while kernelQueryOptions pins Infinity", () => {
		const defaults = createKernelQueryClient().getDefaultOptions().queries;
		expect(defaults?.retry).toBe(false);
		expect(defaults?.staleTime).toBe(60_000);
		expect(defaults?.refetchOnWindowFocus).toBe(false);
		expect(defaults?.refetchOnReconnect).toBe(false);
		// A paused query would make refetchQueries resolve without fetching —
		// the bus would report a fake "refreshed" while offline.
		expect(defaults?.networkMode).toBe("offlineFirst");
		expect(kernelQueryOptions("http://localhost:8000").staleTime).toBe(
			Number.POSITIVE_INFINITY,
		);
	});

	test("a write made offline fails at once and is never sent on reconnect", async () => {
		const client = createKernelQueryClient();
		client.mount();
		const send = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
		const mutation = client.getMutationCache().build(client, {
			mutationFn: send,
		});
		try {
			onlineManager.setOnline(false);
			void mutation.execute(undefined).catch(() => undefined);
			await vi.waitFor(() => expect(mutation.state.status).toBe("error"));
			expect(send).toHaveBeenCalledTimes(1);
			onlineManager.setOnline(true);
			await new Promise((done) => setTimeout(done, 20));
			expect(send).toHaveBeenCalledTimes(1);
		} finally {
			onlineManager.setOnline(true);
			client.unmount();
		}
	});

	test("QueryCache.onError re-authenticates exactly once for concurrent 401 reads", async () => {
		const assign = vi.fn();
		vi.stubGlobal("window", {
			location: { assign, pathname: "/teacher/dash", search: "", hash: "" },
		});
		const client = createKernelQueryClient();
		// Two distinct query keys → QueryCache.onError fires twice; the
		// single-flight guard must collapse them into one redirect.
		const first = client
			.fetchQuery({
				queryKey: ["a"],
				queryFn: () => Promise.reject(new HttpError(401, "GET /a failed: 401")),
			})
			.catch(() => undefined);
		const second = client
			.fetchQuery({
				queryKey: ["b"],
				queryFn: () => Promise.reject(new HttpError(401, "GET /b failed: 401")),
			})
			.catch(() => undefined);
		await Promise.all([first, second]);

		expect(signOutMock).toHaveBeenCalledTimes(1);
		await vi.waitFor(() => {
			expect(assign).toHaveBeenCalledTimes(1);
		});
		expect(assign).toHaveBeenCalledWith("/login?returnUrl=%2Fteacher%2Fdash");
	});

	test("MutationCache.onError triggers reauth on 401 and clears the QueryClient cache right before redirect", async () => {
		const assign = vi.fn();
		vi.stubGlobal("window", {
			location: { assign, pathname: "/teacher/classes", search: "", hash: "" },
		});
		const client = createKernelQueryClient();
		client.setQueryData(["study-packs"], [{ id: "pack-1" }]);

		const mutation = client.getMutationCache().build(client, {
			mutationFn: () =>
				Promise.reject(new HttpError(401, "POST /api/study-packs failed: 401")),
		});
		await mutation.execute(undefined).catch(() => undefined);

		expect(signOutMock).toHaveBeenCalledTimes(1);
		await vi.waitFor(() => {
			expect(assign).toHaveBeenCalledTimes(1);
		});
		expect(client.getQueryData(["study-packs"])).toBeUndefined();
		expect(assign).toHaveBeenCalledWith(
			"/login?returnUrl=%2Fteacher%2Fclasses",
		);
	});
});
