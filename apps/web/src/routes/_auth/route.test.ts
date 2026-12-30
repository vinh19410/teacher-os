import { WRONG_ROLE_NOTICE_STORAGE_KEY } from "@teacher-os/auth/wrong-role-notice";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCachedSession, mockClearSessionCache, mockSignOut, mockReauth } =
	vi.hoisted(() => ({
		mockGetCachedSession: vi.fn(),
		mockClearSessionCache: vi.fn(),
		mockSignOut: vi.fn(),
		mockReauth: vi.fn(),
	}));

vi.mock("@/lib/auth-client", () => ({
	authClient: {
		signOut: mockSignOut,
		getCachedSession: mockGetCachedSession,
		clearSessionCache: mockClearSessionCache,
	},
	getCachedSession: mockGetCachedSession,
	getServerUrl: (base?: string) => base ?? "http://localhost:8000",
}));

vi.mock("@/lib/reauth", () => ({
	reauth: mockReauth,
}));

import { Route } from "./route";

type BeforeLoadContext = Parameters<
	NonNullable<typeof Route.options.beforeLoad>
>[0];

describe("_auth route beforeLoad guard", () => {
	const noticeStore = new Map<string, string>();

	beforeEach(() => {
		vi.clearAllMocks();
		noticeStore.clear();
		vi.stubGlobal("sessionStorage", {
			getItem: (key: string) => noticeStore.get(key) ?? null,
			setItem: (key: string, value: string) => {
				noticeStore.set(key, value);
			},
			removeItem: (key: string) => {
				noticeStore.delete(key);
			},
		});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	function callBeforeLoad(overrides: Partial<BeforeLoadContext>) {
		const beforeLoad = Route.options.beforeLoad;
		if (!beforeLoad) throw new Error("beforeLoad is undefined");
		const ctx = {
			location: { href: "/dashboard" },
			context: {},
			...overrides,
		} as unknown as BeforeLoadContext;
		return beforeLoad(ctx);
	}

	it("returns session when getCachedSession resolves with teacher user data", async () => {
		const sampleSession = {
			data: {
				user: {
					id: "u-1",
					name: "Teacher A",
					email: "a@test.local",
					role: "teacher",
				},
				session: { id: "s-1" },
			},
		};
		mockGetCachedSession.mockResolvedValue(sampleSession);

		const result = await callBeforeLoad({
			location: {
				href: "/dashboard",
			} as unknown as BeforeLoadContext["location"],
		});

		expect(result).toEqual({ session: sampleSession });
		expect(mockSignOut).not.toHaveBeenCalled();
	});

	it("treats session with undefined role as teacher for backward compatibility", async () => {
		const sampleSession = {
			data: {
				user: { id: "u-1", name: "Teacher A", email: "a@test.local" },
				session: { id: "s-1" },
			},
		};
		mockGetCachedSession.mockResolvedValue(sampleSession);

		const result = await callBeforeLoad({
			location: {
				href: "/dashboard",
			} as unknown as BeforeLoadContext["location"],
		});

		expect(result).toEqual({ session: sampleSession });
		expect(mockSignOut).not.toHaveBeenCalled();
	});

	it("redirects to root /login carrying /teacher-prefixed returnUrl when session has no data", async () => {
		mockGetCachedSession.mockResolvedValue({ data: null });

		await expect(
			callBeforeLoad({
				location: {
					href: "/grading",
				} as unknown as BeforeLoadContext["location"],
			}),
		).rejects.toMatchObject({
			options: {
				href: "/login?returnUrl=%2Fteacher%2Fgrading",
				reloadDocument: true,
			},
		});
		expect(mockClearSessionCache).toHaveBeenCalledTimes(1);
		expect(mockSignOut).not.toHaveBeenCalled();
	});

	it("preserves existing /teacher prefix and query string on unauthenticated returnUrl", async () => {
		mockGetCachedSession.mockResolvedValue({ data: null });

		await expect(
			callBeforeLoad({
				location: {
					href: "/teacher/grading?a=1",
				} as unknown as BeforeLoadContext["location"],
			}),
		).rejects.toMatchObject({
			options: {
				href: "/login?returnUrl=%2Fteacher%2Fgrading%3Fa%3D1",
				reloadDocument: true,
			},
		});

		await expect(
			callBeforeLoad({
				location: {
					href: "/",
				} as unknown as BeforeLoadContext["location"],
			}),
		).rejects.toMatchObject({
			options: {
				href: "/login?returnUrl=%2Fteacher",
				reloadDocument: true,
			},
		});
	});

	it("redirects to root /login on network error", async () => {
		mockGetCachedSession.mockRejectedValue(new Error("Network timeout"));

		await expect(
			callBeforeLoad({
				location: {
					href: "/grading",
				} as unknown as BeforeLoadContext["location"],
			}),
		).rejects.toMatchObject({
			options: {
				href: "/login?returnUrl=%2Fteacher%2Fgrading",
				reloadDocument: true,
			},
		});
		expect(mockClearSessionCache).toHaveBeenCalledTimes(1);
		expect(mockSignOut).not.toHaveBeenCalled();
	});

	it("auto-redirects student session to /student without calling signOut", async () => {
		mockGetCachedSession.mockResolvedValue({
			data: {
				user: {
					id: "u-s1",
					name: "Student A",
					email: "s@test.local",
					role: "student",
				},
				session: { id: "s-s1" },
			},
		});

		await expect(
			callBeforeLoad({
				location: {
					href: "/dashboard",
				} as unknown as BeforeLoadContext["location"],
			}),
		).rejects.toMatchObject({
			options: {
				href: "/student",
				reloadDocument: true,
			},
		});
		expect(mockClearSessionCache).toHaveBeenCalledTimes(1);
		expect(mockSignOut).not.toHaveBeenCalled();
		expect(noticeStore.get(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe("teacher");
	});

	it("auto-redirects admin session to /platform without calling signOut", async () => {
		mockGetCachedSession.mockResolvedValue({
			data: {
				user: {
					id: "u-a1",
					name: "Admin A",
					email: "admin@test.local",
					role: "admin",
				},
				session: { id: "s-a1" },
			},
		});

		await expect(
			callBeforeLoad({
				location: {
					href: "/dashboard",
				} as unknown as BeforeLoadContext["location"],
			}),
		).rejects.toMatchObject({
			options: {
				href: "/platform",
				reloadDocument: true,
			},
		});
		expect(mockClearSessionCache).toHaveBeenCalledTimes(1);
		expect(mockSignOut).not.toHaveBeenCalled();
		expect(noticeStore.get(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe("teacher");
	});

	it.each([
		// `/admin` tự mở `/dashboard`, trang mà cổng quản trị không có.
		["/admin/dashboard", "/platform"],
		["/admin/feedback?tab=new", "/platform/feedback?tab=new"],
	])(
		"sends an admin at the old console address %s to %s without a wrong-role notice",
		async (href, target) => {
			mockGetCachedSession.mockResolvedValue({
				data: { user: { id: "u-a1", role: "admin" }, session: { id: "s-a1" } },
			});
			await expect(
				callBeforeLoad({
					location: { href } as unknown as BeforeLoadContext["location"],
				}),
			).rejects.toMatchObject({ options: { href: target } });
			expect(noticeStore.has(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe(false);
		},
	);

	it("forwards allowStale: true on preload and avoids clearing cache on preload failure", async () => {
		mockGetCachedSession.mockResolvedValueOnce({ data: null });

		await expect(
			callBeforeLoad({
				location: {
					href: "/grading",
				} as unknown as BeforeLoadContext["location"],
				preload: true,
			}),
		).rejects.toMatchObject({
			options: {
				href: "/login?returnUrl=%2Fteacher%2Fgrading",
				reloadDocument: true,
			},
		});
		expect(mockGetCachedSession).toHaveBeenCalledWith({ allowStale: true });
		expect(mockClearSessionCache).not.toHaveBeenCalled();

		vi.clearAllMocks();
		mockGetCachedSession.mockRejectedValueOnce(new Error("transient error"));
		await expect(
			callBeforeLoad({
				location: {
					href: "/grading",
				} as unknown as BeforeLoadContext["location"],
				preload: true,
			}),
		).rejects.toMatchObject({
			options: {
				href: "/login?returnUrl=%2Fteacher%2Fgrading",
				reloadDocument: true,
			},
		});
		expect(mockClearSessionCache).not.toHaveBeenCalled();
	});

	it("still clears wrong-role session cache on hover preload", async () => {
		mockGetCachedSession.mockResolvedValueOnce({
			data: {
				user: {
					id: "u-s1",
					name: "Student A",
					email: "s@test.local",
					role: "student",
				},
				session: { id: "s-s1" },
			},
		});

		await expect(
			callBeforeLoad({
				location: {
					href: "/grading",
				} as unknown as BeforeLoadContext["location"],
				preload: true,
			}),
		).rejects.toMatchObject({
			options: {
				href: "/student",
				reloadDocument: true,
			},
		});
		expect(mockClearSessionCache).toHaveBeenCalledTimes(1);
		expect(noticeStore.has(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe(false);
	});

	it("uses staleWhileRevalidate on warm navigation and handles revocation, role change, transient error, undefined role, and user change (#960)", async () => {
		const { getAppQueryClient, resetAppQueryClientForTest } = await import(
			"@/lib/query-client"
		);
		const { kernelQueryKey } = await import("@/lib/repos/kernel");
		const { resetRoleBlockedForTest } = await import("@/lib/role-block");
		const assignSpy = vi.fn();
		const reloadSpy = vi.fn();
		vi.stubGlobal("window", {
			location: { assign: assignSpy, reload: reloadSpy },
		});

		const teacherSession = {
			data: {
				user: {
					id: "u-t1",
					name: "Cô Lan",
					email: "lan@test.local",
					role: "teacher",
				},
				session: { id: "s-1" },
			},
			error: null,
		};

		try {
			resetAppQueryClientForTest();
			resetRoleBlockedForTest();
			const qc = getAppQueryClient();
			qc.setQueryData(kernelQueryKey, { ok: true });

			let capturedOpts:
				| {
						staleWhileRevalidate?: boolean;
						onRevalidated?: (fresh: unknown, stale?: unknown) => void;
						onRevalidateStart?: () => void;
						onRevalidateEnd?: () => void;
				  }
				| undefined;
			mockGetCachedSession.mockImplementation(async (opts) => {
				capturedOpts = opts;
				return teacherSession;
			});

			const res = await callBeforeLoad({
				location: {
					href: "/classes",
				} as unknown as BeforeLoadContext["location"],
			});
			expect(res).toEqual({ session: teacherSession });
			expect(capturedOpts?.staleWhileRevalidate).toBe(true);

			// Transient 503 -> stay put
			capturedOpts?.onRevalidated?.(
				{ data: null, error: { status: 503 } },
				teacherSession,
			);
			expect(mockReauth).not.toHaveBeenCalled();

			// Missing role (role: undefined) -> stay put (no loop)
			capturedOpts?.onRevalidated?.(
				{ data: { user: { id: "u-t1" }, session: { id: "s-1" } }, error: null },
				teacherSession,
			);
			expect(assignSpy).not.toHaveBeenCalled();

			// Cross-role -> clear cache, mark notice, assign /student WITHOUT signOut
			capturedOpts?.onRevalidated?.(
				{
					data: {
						user: { id: "u-s1", role: "student" },
						session: { id: "s-2" },
					},
					error: null,
				},
				teacherSession,
			);
			expect(mockSignOut).not.toHaveBeenCalled();
			expect(mockClearSessionCache).toHaveBeenCalledTimes(1);
			expect(noticeStore.get(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe("teacher");
			expect(assignSpy).toHaveBeenCalledWith("/student");

			// Cross-account teacher -> clear cache & QueryClient + reload
			capturedOpts?.onRevalidated?.(
				{
					data: {
						user: { id: "u-t2", role: "teacher" },
						session: { id: "s-3" },
					},
					error: null,
				},
				teacherSession,
			);
			expect(qc.getQueryData(kernelQueryKey)).toBeUndefined();
			expect(reloadSpy).toHaveBeenCalledTimes(1);

			// Revoked session -> reauth()
			capturedOpts?.onRevalidated?.(
				{ data: null, error: null },
				teacherSession,
			);
			expect(mockReauth).toHaveBeenCalledTimes(1);

			// Race guard: 403 ACCOUNT_STUDENT_ROLE arriving via QueryCache.onError while
			// SWR is in flight stays deferred and is suppressed if onRevalidated redirects.
			const { HttpError } = await import("@/lib/kernel-load-state");
			const { ACCOUNT_ERROR_CODES } = await import("@teacher-os/api/contracts");
			const { isRoleBlocked } = await import("@/lib/role-block");
			capturedOpts?.onRevalidateStart?.();
			qc.getQueryCache().config.onError?.(
				Object.assign(new HttpError(403, "student role"), {
					code: ACCOUNT_ERROR_CODES.STUDENT_ON_TEACHER_APP,
					reason: ACCOUNT_ERROR_CODES.STUDENT_ON_TEACHER_APP,
				}),
				{} as never,
			);
			expect(isRoleBlocked()).toBe(false);
			capturedOpts?.onRevalidated?.(
				{
					data: {
						user: { id: "u-s2", role: "student" },
						session: { id: "s-4" },
					},
					error: null,
				},
				teacherSession,
			);
			capturedOpts?.onRevalidateEnd?.();
			expect(isRoleBlocked()).toBe(false);
		} finally {
			resetAppQueryClientForTest();
			resetRoleBlockedForTest();
		}
	});

	it("clears QueryClient on non-preload unauthenticated, wrong-role, and cross-account beforeLoad", async () => {
		const { getAppQueryClient, resetAppQueryClientForTest } = await import(
			"@/lib/query-client"
		);
		try {
			resetAppQueryClientForTest();
			const qc = getAppQueryClient();

			// Preload with null session preserves warm cache (no premature clear on hover)
			qc.setQueryData(["warm"], { a: 1 });
			mockGetCachedSession.mockResolvedValueOnce({ data: null });
			await expect(
				callBeforeLoad({ preload: true } as Partial<BeforeLoadContext>),
			).rejects.toMatchObject({ options: { reloadDocument: true } });
			expect(qc.getQueryData(["warm"])).toEqual({ a: 1 });

			// Non-preload with null session clears QueryClient
			mockGetCachedSession.mockResolvedValueOnce({ data: null });
			await expect(callBeforeLoad({})).rejects.toMatchObject({
				options: { reloadDocument: true },
			});
			expect(qc.getQueryData(["warm"])).toBeUndefined();

			// Wrong role clears QueryClient
			qc.setQueryData(["warm"], { a: 2 });
			mockGetCachedSession.mockResolvedValueOnce({
				data: { user: { id: "u-stu", role: "student" } },
			});
			await expect(callBeforeLoad({})).rejects.toMatchObject({
				options: { reloadDocument: true },
			});
			expect(qc.getQueryData(["warm"])).toBeUndefined();

			// Teacher A -> seed cache -> Teacher B triggers QueryClient clear
			mockGetCachedSession.mockResolvedValueOnce({
				data: { user: { id: "u-t1", role: "teacher" } },
			});
			await callBeforeLoad({});
			qc.setQueryData(["teacher-a-cache"], { secret: "a" });

			mockGetCachedSession.mockResolvedValueOnce({
				data: { user: { id: "u-t2", role: "teacher" } },
			});
			await callBeforeLoad({});
			expect(qc.getQueryData(["teacher-a-cache"])).toBeUndefined();
		} finally {
			resetAppQueryClientForTest();
		}
	});
});
