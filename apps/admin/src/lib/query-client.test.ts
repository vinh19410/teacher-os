// @vitest-environment jsdom
import { onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const signOutMock = vi.fn().mockResolvedValue({ data: null, error: null });
const clearSessionCacheMock = vi.fn();

vi.mock("@/lib/auth-client", () => ({
	authClient: {
		signOut: (...args: unknown[]) => signOutMock(...args),
		clearSessionCache: () => clearSessionCacheMock(),
	},
}));

describe("admin reauth", () => {
	const originalLocation = window.location;
	const assignMock = vi.fn();

	beforeEach(() => {
		vi.resetModules();
		signOutMock.mockClear();
		clearSessionCacheMock.mockClear();
		assignMock.mockClear();
	});

	afterEach(() => {
		Object.defineProperty(window, "location", {
			configurable: true,
			value: originalLocation,
		});
	});

	it("preserves /platform returnUrl when redirecting to unified /login", async () => {
		Object.defineProperty(window, "location", {
			configurable: true,
			value: {
				pathname: "/platform/library/tests",
				search: "?page=2",
				hash: "#top",
				assign: assignMock,
			},
		});

		const { reauth } = await import("./query-client");
		reauth();

		expect(signOutMock).toHaveBeenCalledTimes(1);
		await vi.waitFor(() => {
			expect(assignMock).toHaveBeenCalledWith(
				"/login?returnUrl=%2Fplatform%2Flibrary%2Ftests%3Fpage%3D2%23top",
			);
		});
	});

	it("falls back to /platform returnUrl if current pathname is outside /platform", async () => {
		Object.defineProperty(window, "location", {
			configurable: true,
			value: {
				pathname: "/",
				search: "",
				hash: "",
				assign: assignMock,
			},
		});

		const { reauth } = await import("./query-client");
		reauth();

		await vi.waitFor(() => {
			expect(assignMock).toHaveBeenCalledWith("/login?returnUrl=%2Fplatform");
		});
	});

	it("calls signOut synchronously and waits for it to settle before calling location.assign", async () => {
		Object.defineProperty(window, "location", {
			configurable: true,
			value: {
				pathname: "/platform/library/tests",
				search: "",
				hash: "",
				assign: assignMock,
			},
		});

		let resolveSignOut!: () => void;
		signOutMock.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					resolveSignOut = resolve;
				}),
		);

		const { reauth } = await import("./query-client");
		reauth();
		reauth();

		expect(clearSessionCacheMock).toHaveBeenCalledTimes(1);
		expect(signOutMock).toHaveBeenCalledTimes(1);
		expect(assignMock).not.toHaveBeenCalled();

		resolveSignOut();
		await vi.waitFor(() => {
			expect(assignMock).toHaveBeenCalledTimes(1);
		});
		expect(assignMock).toHaveBeenCalledWith(
			"/login?returnUrl=%2Fplatform%2Flibrary%2Ftests",
		);
	});

	it("still redirects after 2000ms timeout when signOut hangs and after signOut rejects", async () => {
		Object.defineProperty(window, "location", {
			configurable: true,
			value: {
				pathname: "/platform/library/tests",
				search: "",
				hash: "",
				assign: assignMock,
			},
		});

		vi.useFakeTimers();
		try {
			signOutMock.mockImplementationOnce(() => new Promise(() => {}));
			const { reauth } = await import("./query-client");
			reauth();

			expect(signOutMock).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(1_999);
			expect(assignMock).not.toHaveBeenCalled();

			await vi.advanceTimersByTimeAsync(1);
			expect(assignMock).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}

		// Reject fallback
		vi.resetModules();
		signOutMock.mockClear();
		assignMock.mockClear();
		signOutMock.mockRejectedValueOnce(new Error("network down"));
		const { reauth: reauthReject } = await import("./query-client");
		reauthReject();

		await vi.waitFor(() => {
			expect(assignMock).toHaveBeenCalledTimes(1);
		});
	});

	it("cancels pending reauth continuation on persisted pageshow (bfcache)", async () => {
		Object.defineProperty(window, "location", {
			configurable: true,
			value: {
				pathname: "/platform/library/tests",
				search: "",
				hash: "",
				assign: assignMock,
			},
		});

		let resolveSignOut!: () => void;
		signOutMock.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					resolveSignOut = resolve;
				}),
		);

		const { reauth } = await import("./query-client");
		reauth();
		expect(clearSessionCacheMock).toHaveBeenCalledTimes(1);
		expect(signOutMock).toHaveBeenCalledTimes(1);
		expect(assignMock).not.toHaveBeenCalled();

		const persistedEvent = new Event("pageshow") as PageTransitionEvent;
		Object.defineProperty(persistedEvent, "persisted", { value: true });
		window.dispatchEvent(persistedEvent);

		resolveSignOut();
		await Promise.resolve();
		await Promise.resolve();
		expect(assignMock).not.toHaveBeenCalled();
	});

	it("clears adminQueryClient right before assign on reauth() and triggers reauth from MutationCache.onError 401", async () => {
		const callOrder: string[] = [];
		Object.defineProperty(window, "location", {
			configurable: true,
			value: {
				pathname: "/platform/library/packs",
				search: "",
				hash: "",
				assign: (url: string) => {
					callOrder.push(`assign:${url}`);
					assignMock(url);
				},
			},
		});

		const { adminQueryClient, HttpError } = await import("./query-client");
		adminQueryClient.setQueryData(["admin", "secret"], { data: "sensitive" });
		const clearSpy = vi
			.spyOn(adminQueryClient, "clear")
			.mockImplementation(() => {
				callOrder.push("clear");
			});

		const mutation = adminQueryClient
			.getMutationCache()
			.build(adminQueryClient, {
				mutationFn: () => Promise.reject(new HttpError(401, "API 401")),
			});
		await mutation.execute(undefined).catch(() => undefined);

		expect(signOutMock).toHaveBeenCalledTimes(1);
		await vi.waitFor(() => {
			expect(assignMock).toHaveBeenCalledTimes(1);
		});
		expect(clearSpy).toHaveBeenCalledTimes(1);
		expect(callOrder).toEqual([
			"clear",
			"assign:/login?returnUrl=%2Fplatform%2Flibrary%2Fpacks",
		]);
		clearSpy.mockRestore();
	});
});

describe("admin writes made offline", () => {
	it("fail at once and are never sent on reconnect", async () => {
		const { createAdminQueryClient } = await import("@/lib/query-client");
		const client = createAdminQueryClient();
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
});
