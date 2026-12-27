/**
 * reauth single-flight, bounded signOut ordering, and bfcache cancellation —
 * real module, mocked auth-client transport only.
 */
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const signOutMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const clearSessionCacheMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth-client", () => ({
	authClient: {
		signOut: signOutMock,
		clearSessionCache: clearSessionCacheMock,
	},
}));

import {
	holdReauth,
	reauth,
	registerReauthCacheClearer,
	resetReauthForTests,
} from "@/lib/reauth";

beforeEach(() => {
	signOutMock.mockReset().mockResolvedValue(undefined);
	clearSessionCacheMock.mockReset();
	resetReauthForTests();
});

afterEach(() => {
	resetReauthForTests();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

test("reauth() is single-flight, calls signOut synchronously, and waits before assigning /teacher returnUrl", async () => {
	let resolveSignOut!: () => void;
	signOutMock.mockImplementationOnce(
		() =>
			new Promise<void>((resolve) => {
				resolveSignOut = resolve;
			}),
	);

	const assign = vi.fn();
	vi.stubGlobal("window", {
		location: {
			assign,
			pathname: "/teacher/grading",
			search: "?tab=pending",
			hash: "#top",
		},
	});

	reauth();
	reauth();

	expect(clearSessionCacheMock).toHaveBeenCalledTimes(1);
	expect(signOutMock).toHaveBeenCalledTimes(1);
	expect(assign).not.toHaveBeenCalled();

	resolveSignOut();
	await vi.waitFor(() => {
		expect(assign).toHaveBeenCalledTimes(1);
	});
	expect(assign).toHaveBeenCalledWith(
		"/login?returnUrl=%2Fteacher%2Fgrading%3Ftab%3Dpending%23top",
	);
});

test("reauth() redirects after 2000ms timeout when signOut hangs", async () => {
	vi.useFakeTimers();
	signOutMock.mockImplementationOnce(() => new Promise(() => {}));

	const assign = vi.fn();
	vi.stubGlobal("window", {
		location: {
			assign,
			pathname: "/teacher/classes",
			search: "",
			hash: "",
		},
	});

	reauth();
	expect(signOutMock).toHaveBeenCalledTimes(1);

	await vi.advanceTimersByTimeAsync(1_999);
	expect(assign).not.toHaveBeenCalled();

	await vi.advanceTimersByTimeAsync(1);
	expect(assign).toHaveBeenCalledTimes(1);
	expect(assign).toHaveBeenCalledWith("/login?returnUrl=%2Fteacher%2Fclasses");
});

test("reauth() still redirects when signOut rejects", async () => {
	signOutMock.mockRejectedValueOnce(new Error("network error"));

	const assign = vi.fn();
	vi.stubGlobal("window", {
		location: {
			assign,
			pathname: "/teacher/classes",
			search: "",
			hash: "",
		},
	});

	reauth();
	expect(signOutMock).toHaveBeenCalledTimes(1);

	await vi.waitFor(() => {
		expect(assign).toHaveBeenCalledTimes(1);
	});
	expect(assign).toHaveBeenCalledWith("/login?returnUrl=%2Fteacher%2Fclasses");
});

test("reauth() cancels pending continuation when reset/pageshow fires before signOut settles", async () => {
	let resolveSignOut!: () => void;
	signOutMock.mockImplementationOnce(
		() =>
			new Promise<void>((resolve) => {
				resolveSignOut = resolve;
			}),
	);

	const assign = vi.fn();
	vi.stubGlobal("window", {
		location: {
			assign,
			pathname: "/teacher/classes",
			search: "",
			hash: "",
		},
	});

	reauth();
	expect(signOutMock).toHaveBeenCalledTimes(1);
	expect(assign).not.toHaveBeenCalled();

	resetReauthForTests();
	resolveSignOut();
	await Promise.resolve();
	await Promise.resolve();
	expect(assign).not.toHaveBeenCalled();
});

test("reauth() cancels pending continuation on persisted pageshow and pagehide events", async () => {
	const listeners = new Map<
		string,
		Array<(event: { persisted?: boolean }) => void>
	>();
	const assign = vi.fn();
	vi.stubGlobal("window", {
		location: {
			assign,
			pathname: "/teacher/classes",
			search: "",
			hash: "",
		},
		addEventListener: (
			type: string,
			handler: (event: { persisted?: boolean }) => void,
		) => {
			const list = listeners.get(type) ?? [];
			list.push(handler);
			listeners.set(type, list);
		},
	});

	vi.resetModules();
	const fresh = await import("@/lib/reauth");

	let resolveA!: () => void;
	signOutMock.mockImplementationOnce(
		() =>
			new Promise<void>((resolve) => {
				resolveA = resolve;
			}),
	);
	fresh.reauth();
	for (const fn of listeners.get("pageshow") ?? []) fn({ persisted: true });
	resolveA();
	await Promise.resolve();
	await Promise.resolve();
	expect(assign).not.toHaveBeenCalled();

	let resolveB!: () => void;
	signOutMock.mockImplementationOnce(
		() =>
			new Promise<void>((resolve) => {
				resolveB = resolve;
			}),
	);
	fresh.reauth();
	for (const fn of listeners.get("pagehide") ?? []) fn({});
	resolveB();
	await Promise.resolve();
	await Promise.resolve();
	expect(assign).not.toHaveBeenCalled();
});

test("reauth() invokes registered cache clearers right before assign, not while signOut is pending or cancelled", async () => {
	const clearCache = vi.fn();
	const unregister = registerReauthCacheClearer(clearCache);
	try {
		let resolveSignOut!: () => void;
		signOutMock.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					resolveSignOut = resolve;
				}),
		);
		const assign = vi.fn();
		vi.stubGlobal("window", {
			location: {
				assign,
				pathname: "/teacher/classes",
				search: "",
				hash: "",
			},
		});

		reauth();
		expect(clearCache).not.toHaveBeenCalled();

		// Cancelled before signOut resolves -> clearer must NOT run.
		resetReauthForTests();
		resolveSignOut();
		await Promise.resolve();
		await Promise.resolve();
		expect(clearCache).not.toHaveBeenCalled();
		expect(assign).not.toHaveBeenCalled();

		// Fresh reauth completes -> clearer runs right before assign.
		const callOrder: string[] = [];
		clearCache.mockImplementationOnce(() => callOrder.push("clear"));
		assign.mockImplementationOnce(() => callOrder.push("assign"));
		let resolveSecond!: () => void;
		signOutMock.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					resolveSecond = resolve;
				}),
		);
		reauth();
		expect(clearCache).not.toHaveBeenCalled();
		resolveSecond();
		await vi.waitFor(() => {
			expect(assign).toHaveBeenCalledTimes(1);
		});
		expect(callOrder).toEqual(["clear", "assign"]);
	} finally {
		unregister();
	}
});

function stubLocation(pathname: string) {
	const assign = vi.fn();
	vi.stubGlobal("window", {
		location: { assign, pathname, search: "", hash: "" },
	});
	return assign;
}

test("reauth() can send someone who refused to leave the page to sign in later", async () => {
	vi.useFakeTimers();
	const assign = stubLocation("/teacher/classes");
	reauth();
	await vi.advanceTimersByTimeAsync(0);
	expect(assign).toHaveBeenCalledTimes(1);

	// Trang còn đó: người dùng đã chọn ở lại. Các 401 dồn cùng lúc vẫn chỉ tính một.
	reauth();
	await vi.advanceTimersByTimeAsync(2_900);
	expect(assign).toHaveBeenCalledTimes(1);
	await vi.advanceTimersByTimeAsync(200);
	reauth();
	await vi.advanceTimersByTimeAsync(0);
	expect(assign).toHaveBeenCalledTimes(2);
});

test("holdReauth() waits for the page and returns to the path it named", async () => {
	vi.useFakeTimers();
	const assign = stubLocation("/teacher/classes");
	const notify = vi.fn();
	const signIn = holdReauth("/classes/c-1", notify);
	reauth();
	expect(notify).toHaveBeenCalledTimes(1);
	await vi.advanceTimersByTimeAsync(10_000);
	expect(assign).not.toHaveBeenCalled();
	signIn();
	await vi.advanceTimersByTimeAsync(0);
	expect(assign).toHaveBeenCalledExactlyOnceWith(
		"/login?returnUrl=%2Fteacher%2Fclasses%2Fc-1",
	);
});

test("holdReauth() has no effect once the page has let go", async () => {
	const assign = stubLocation("/teacher/grading");
	const notify = vi.fn();
	holdReauth("/classes/c-1", notify)();
	reauth();
	await vi.waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
	expect(notify).not.toHaveBeenCalled();
	expect(assign).toHaveBeenCalledWith("/login?returnUrl=%2Fteacher%2Fgrading");
});
