// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetSession, mockSignOut, mockResetPassword } = vi.hoisted(() => ({
	mockGetSession: vi.fn(),
	mockSignOut: vi.fn(),
	mockResetPassword: vi.fn(),
}));

vi.mock("better-auth/react", () => ({
	createAuthClient: () => ({
		getSession: mockGetSession,
		signOut: mockSignOut,
		resetPassword: mockResetPassword,
	}),
}));

import { Route as AuthRoute } from "@/routes/_auth/route";
import { clearSessionCache, getCachedSession } from "./auth-client";
import {
	clearStudentQueryCacheIfUserChanged,
	resetStudentSessionUserForTests,
	studentQueryClient,
	syncStudentSessionUser,
} from "./query-client";
import { ACTIVE_STUDENT_USER_KEY } from "./student-org-storage";

describe("student auth-client cross-tab storage cache invalidation", () => {
	beforeEach(() => {
		clearSessionCache();
		resetStudentSessionUserForTests();
		studentQueryClient.clear();
		window.localStorage.clear();
		vi.clearAllMocks();
	});

	afterEach(() => {
		clearSessionCache();
		resetStudentSessionUserForTests();
		studentQueryClient.clear();
		window.localStorage.clear();
	});

	it("invalidates session cache immediately when another tab updates ACTIVE_STUDENT_USER_KEY or clears localStorage", async () => {
		const studentA = {
			data: {
				user: { id: "u-a", name: "Student A", role: "student" },
				session: { id: "s-a" },
			},
			error: null,
		};
		const studentB = {
			data: {
				user: { id: "u-b", name: "Student B", role: "student" },
				session: { id: "s-b" },
			},
			error: null,
		};
		mockGetSession
			.mockResolvedValueOnce(studentA)
			.mockResolvedValueOnce(studentB)
			.mockResolvedValueOnce({ data: null, error: null });

		expect(await getCachedSession()).toEqual(studentA);
		expect(mockGetSession).toHaveBeenCalledTimes(1);

		// Unrelated key must NOT invalidate cache
		window.dispatchEvent(
			new StorageEvent("storage", { key: "some_other_key", newValue: "1" }),
		);
		expect(await getCachedSession({ allowStale: true })).toEqual(studentA);
		expect(mockGetSession).toHaveBeenCalledTimes(1);

		// Another tab switches student user -> ACTIVE_STUDENT_USER_KEY storage event invalidates cache immediately
		window.dispatchEvent(
			new StorageEvent("storage", {
				key: ACTIVE_STUDENT_USER_KEY,
				oldValue: "u-a",
				newValue: "u-b",
			}),
		);
		expect(await getCachedSession({ allowStale: true })).toEqual(studentB);
		expect(mockGetSession).toHaveBeenCalledTimes(2);

		// Storage clear (key === null) also invalidates cache immediately
		window.dispatchEvent(new StorageEvent("storage", { key: null }));
		expect(await getCachedSession({ allowStale: true })).toEqual({
			data: null,
			error: null,
		});
		expect(mockGetSession).toHaveBeenCalledTimes(3);
	});

	it("clears studentQueryClient in RAM on cross-tab ACTIVE_STUDENT_USER_KEY storage event and preload user mismatch without overwriting localStorage", () => {
		syncStudentSessionUser("u-a");
		studentQueryClient.setQueryData(["student", "quiz", "a-1"], {
			owner: "u-a",
		});
		expect(window.localStorage.getItem(ACTIVE_STUDENT_USER_KEY)).toBe("u-a");

		// Another tab switches user in localStorage and fires storage event
		window.localStorage.setItem(ACTIVE_STUDENT_USER_KEY, "u-b");
		window.dispatchEvent(
			new StorageEvent("storage", {
				key: ACTIVE_STUDENT_USER_KEY,
				oldValue: "u-a",
				newValue: "u-b",
			}),
		);
		expect(
			studentQueryClient.getQueryData(["student", "quiz", "a-1"]),
		).toBeUndefined();
		expect(window.localStorage.getItem(ACTIVE_STUDENT_USER_KEY)).toBe("u-b");

		// Preloading u-b after storage clear tracks RAM owner so a subsequent switch clears RAM even if storage event is missed
		clearStudentQueryCacheIfUserChanged("u-b");
		studentQueryClient.setQueryData(["student", "quiz", "b-1"], {
			owner: "u-b",
		});
		clearStudentQueryCacheIfUserChanged("u-c");
		expect(
			studentQueryClient.getQueryData(["student", "quiz", "b-1"]),
		).toBeUndefined();

		// Fallback if storage event was missed (e.g. bfcache): preload helper clears RAM without mutating localStorage
		syncStudentSessionUser("u-a");
		studentQueryClient.setQueryData(["student", "quiz", "a-2"], {
			owner: "u-a",
		});
		const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
		clearStudentQueryCacheIfUserChanged("u-b");
		expect(
			studentQueryClient.getQueryData(["student", "quiz", "a-2"]),
		).toBeUndefined();
		expect(setItemSpy).not.toHaveBeenCalled();
		setItemSpy.mockRestore();
	});
});

describe("student tabs opened at the same time", () => {
	const session = (userId: string) => ({
		data: {
			user: { id: userId, name: userId, role: "student" },
			session: { id: `s-${userId}` },
		},
		error: null,
	});
	const signedOut = { data: null, error: null };

	/** Ghi vào localStorage như một tab khác rồi báo cho tab này. */
	function writeFromAnotherTab(newValue: string | null): void {
		const oldValue = window.localStorage.getItem(ACTIVE_STUDENT_USER_KEY);
		if (newValue === null) {
			window.localStorage.removeItem(ACTIVE_STUDENT_USER_KEY);
		} else {
			window.localStorage.setItem(ACTIVE_STUDENT_USER_KEY, newValue);
		}
		window.dispatchEvent(
			new StorageEvent("storage", {
				key: ACTIVE_STUDENT_USER_KEY,
				oldValue,
				newValue,
			}),
		);
	}

	/** Giữ lượt get-session kế tiếp cho tới khi test trả lời. */
	function holdNextSessionCheck() {
		const held = {
			signal: undefined as AbortSignal | undefined,
			respond: (_result: unknown): void => {},
		};
		mockGetSession.mockImplementationOnce(
			({ fetchOptions }: { fetchOptions: { signal: AbortSignal } }) => {
				held.signal = fetchOptions.signal;
				return new Promise((resolve, reject) => {
					held.respond = resolve;
					fetchOptions.signal.addEventListener("abort", () =>
						reject(new DOMException("Aborted", "AbortError")),
					);
				});
			},
		);
		return held;
	}

	function openProtectedPage() {
		const beforeLoad = AuthRoute.options.beforeLoad as unknown as (ctx: {
			location: { href: string };
			preload: boolean;
		}) => Promise<{ session: unknown }>;
		return beforeLoad({
			location: { href: "/student/assignments" },
			preload: false,
		});
	}

	beforeEach(() => {
		clearSessionCache();
		resetStudentSessionUserForTests();
		studentQueryClient.clear();
		window.localStorage.clear();
		mockGetSession.mockReset();
	});

	afterEach(() => {
		clearSessionCache();
		resetStudentSessionUserForTests();
		studentQueryClient.clear();
		window.localStorage.clear();
	});

	it("keeps the running session check when another tab records the same student", async () => {
		const held = holdNextSessionCheck();
		const opening = openProtectedPage();

		writeFromAnotherTab("u-a");
		expect(held.signal?.aborted).toBe(false);
		held.respond(session("u-a"));

		expect(await opening).toEqual({ session: session("u-a") });
		expect(mockGetSession).toHaveBeenCalledTimes(1);
		expect(window.localStorage.getItem(ACTIVE_STUDENT_USER_KEY)).toBe("u-a");
	});

	it("keeps the verified session and running queries when another tab records the same student again", async () => {
		mockGetSession.mockResolvedValueOnce(session("u-a"));
		await openProtectedPage();
		let finishQuery!: (value: string) => void;
		const loading = studentQueryClient.fetchQuery({
			queryKey: ["student", "overview"],
			queryFn: () =>
				new Promise<string>((resolve) => {
					finishQuery = resolve;
				}),
		});

		writeFromAnotherTab("u-a");
		finishQuery("overview of u-a");

		expect(await loading).toBe("overview of u-a");
		expect(studentQueryClient.getQueryData(["student", "overview"])).toBe(
			"overview of u-a",
		);
		expect(await getCachedSession()).toEqual(session("u-a"));
		expect(mockGetSession).toHaveBeenCalledTimes(1);
	});

	it("asks again instead of trusting the old answer when another tab switches student mid-check", async () => {
		const held = holdNextSessionCheck();
		mockGetSession.mockResolvedValueOnce(session("u-b"));
		const opening = openProtectedPage();

		writeFromAnotherTab("u-b");
		held.respond(session("u-a"));

		expect(await opening).toEqual({ session: session("u-b") });
		expect(window.localStorage.getItem(ACTIVE_STUDENT_USER_KEY)).toBe("u-b");
		expect(await getCachedSession()).toEqual(session("u-b"));
		expect(mockGetSession).toHaveBeenCalledTimes(2);
	});

	it("ends on the last student when another tab signs out and signs in as someone else during one check", async () => {
		window.localStorage.setItem(ACTIVE_STUDENT_USER_KEY, "u-a");
		const firstAsk = holdNextSessionCheck();
		const secondAsk = holdNextSessionCheck();
		mockGetSession.mockResolvedValueOnce(session("u-b"));
		const opening = openProtectedPage();

		writeFromAnotherTab(null);
		firstAsk.respond(session("u-a"));
		await vi.waitFor(() => expect(mockGetSession).toHaveBeenCalledTimes(2));
		writeFromAnotherTab("u-b");
		secondAsk.respond(signedOut);

		expect(await opening).toEqual({ session: session("u-b") });
		expect(mockGetSession).toHaveBeenCalledTimes(3);
	});

	it("sends the tab to login when another tab signs out mid-check", async () => {
		window.localStorage.setItem(ACTIVE_STUDENT_USER_KEY, "u-a");
		const held = holdNextSessionCheck();
		mockGetSession.mockResolvedValueOnce(signedOut);
		const opening = openProtectedPage();

		writeFromAnotherTab(null);
		held.respond(session("u-a"));

		await expect(opening).rejects.toMatchObject({
			options: { href: "/login?returnUrl=%2Fstudent%2Fassignments" },
		});
		expect(window.localStorage.getItem(ACTIVE_STUDENT_USER_KEY)).toBeNull();
	});

	it("stays signed in when another tab drops the student key but the session is still valid", async () => {
		window.localStorage.setItem(ACTIVE_STUDENT_USER_KEY, "u-a");
		const held = holdNextSessionCheck();
		mockGetSession.mockResolvedValueOnce(session("u-a"));
		const opening = openProtectedPage();

		writeFromAnotherTab(null);
		held.respond(session("u-a"));

		expect(await opening).toEqual({ session: session("u-a") });
		expect(window.localStorage.getItem(ACTIVE_STUDENT_USER_KEY)).toBe("u-a");
	});

	it("does not reuse the previous student's session after another tab signs out and the next check fails", async () => {
		mockGetSession.mockResolvedValueOnce(session("u-a"));
		await openProtectedPage();
		const held = holdNextSessionCheck();
		mockGetSession.mockResolvedValue({ data: null, error: { status: 401 } });
		const checking = getCachedSession({ force: true });

		writeFromAnotherTab(null);
		held.respond({ data: null, error: { status: 503 } });

		expect((await checking).data).toBeNull();
	});
});
