import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import {
	ACCOUNT_ERROR_CODES,
	STUDENT_ERROR_CODES,
} from "@teacher-os/api/contracts";
import { markWrongRoleNotice } from "@teacher-os/auth/wrong-role-notice";
import { authClient } from "@/lib/auth-client";
import { clearAllFeedbackSnoozeStorage } from "@/lib/feedback-snooze-storage";
import {
	ACTIVE_STUDENT_USER_KEY,
	clearActiveStudentOrgId,
	getActiveStudentOrgId,
	readStorageEventUserId,
	syncActiveStudentUser,
} from "@/lib/student-org-storage";
import { validateReturnUrl } from "@/lib/validate-return-url";

export class HttpError extends Error {
	readonly status: number;
	readonly code?: string;
	readonly sentOrgId?: string;

	constructor(
		status: number,
		message: string,
		options?: { code?: string; sentOrgId?: string },
	) {
		super(message);
		this.name = "HttpError";
		this.status = status;
		this.code = options?.code;
		this.sentOrgId = options?.sentOrgId;
	}
}

export function isHttpError(error: unknown): error is HttpError {
	return error instanceof HttpError;
}

export function isStudentOrgMismatchError(error: unknown): error is HttpError {
	return (
		isHttpError(error) &&
		error.status === 403 &&
		error.code === STUDENT_ERROR_CODES.ORG_MISMATCH
	);
}

export function isTeacherOnStudentPortalError(
	error: unknown,
): error is HttpError {
	return (
		isHttpError(error) &&
		error.status === 403 &&
		error.code === ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL
	);
}

export function healStudentOrgMismatch(
	client: QueryClient = studentQueryClient,
): void {
	clearActiveStudentOrgId();
	void client.invalidateQueries({ queryKey: ["student"] });
}

const REAUTH_SIGNOUT_TIMEOUT_MS = 2_000;

let reauthing = false;
let reauthEpoch = 0;
let activeTimer: ReturnType<typeof setTimeout> | undefined;
let redirectingForWrongRole = false;
let lastAuthenticatedUserId: string | null = null;

function cancelPendingReauth(): void {
	reauthing = false;
	reauthEpoch += 1;
	if (activeTimer !== undefined) {
		clearTimeout(activeTimer);
		activeTimer = undefined;
	}
}

/**
 * Đồng bộ danh tính phiên hiện tại với cả `localStorage` lẫn RAM `QueryClient`
 * (#675 review F2): khi hết phiên hoặc chuyển từ tài khoản A sang B qua SPA /
 * đa tab, xoá sạch cache trong bộ nhớ để tài khoản mới không đọc nhầm dữ liệu
 * `["student", "me"]` / `["student", "overview"]` của tài khoản trước.
 */
export function syncStudentSessionUser(
	userId: string | null | undefined,
	client: QueryClient = studentQueryClient,
): void {
	const trimmed = userId?.trim() || null;
	syncActiveStudentUser(trimmed);
	if (trimmed === null) {
		clearAllFeedbackSnoozeStorage();
		if (lastAuthenticatedUserId !== null) {
			lastAuthenticatedUserId = null;
			client.clear();
		}
		return;
	}
	if (lastAuthenticatedUserId !== null && lastAuthenticatedUserId !== trimmed) {
		clearAllFeedbackSnoozeStorage();
		client.clear();
	}
	lastAuthenticatedUserId = trimmed;
}

/**
 * Dọn RAM `QueryClient` khi hover preload phát hiện phiên hiện tại đã chuyển
 * sang học viên khác (ví dụ lỡ sự kiện `storage` sau bfcache), nhưng KHÔNG ghi
 * đè `localStorage` để tránh preload phá dữ liệu tab khác.
 */
export function clearStudentQueryCacheIfUserChanged(
	userId: string | null | undefined,
	client: QueryClient = studentQueryClient,
): void {
	const trimmed = userId?.trim() || null;
	if (!trimmed) return;
	if (lastAuthenticatedUserId !== null && lastAuthenticatedUserId !== trimmed) {
		client.clear();
	}
	lastAuthenticatedUserId = trimmed;
}

/**
 * Sự kiện `storage` báo tab khác đăng xuất hoặc đổi học viên. Tab khác ghi lại
 * đúng học viên đang dùng tab này thì không tính: dữ liệu đang hiện vẫn đúng.
 */
export function isStudentChangedInOtherTab(event: StorageEvent): boolean {
	if (event.key !== null && event.key !== ACTIVE_STUDENT_USER_KEY) return false;
	const userId = readStorageEventUserId(event);
	return userId === null || userId !== lastAuthenticatedUserId;
}

export function resetStudentSessionUserForTests(): void {
	lastAuthenticatedUserId = null;
}

export function resetRedirectGuardsForTests(): void {
	cancelPendingReauth();
	redirectingForWrongRole = false;
}

if (
	typeof window !== "undefined" &&
	typeof window.addEventListener === "function"
) {
	window.addEventListener("pageshow", (event) => {
		if (event.persisted) {
			cancelPendingReauth();
			redirectingForWrongRole = false;
		}
	});
	window.addEventListener("pagehide", () => {
		cancelPendingReauth();
	});
	// Khi tab khác đăng xuất hoặc đổi học viên, xoá ngay RAM QueryClient
	// (không ghi lại localStorage) để hover preload không đọc nhầm cache cũ.
	window.addEventListener("storage", (event) => {
		if (isStudentChangedInOtherTab(event)) {
			lastAuthenticatedUserId = null;
			clearAllFeedbackSnoozeStorage();
			studentQueryClient.clear();
		}
	});
}

export function reauth(): void {
	if (reauthing) return;
	reauthing = true;
	const epoch = reauthEpoch;
	syncStudentSessionUser(null);
	authClient.clearSessionCache?.();
	const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
	const returnUrl = validateReturnUrl(current);
	const targetUrl = `/login?returnUrl=${encodeURIComponent(returnUrl)}`;

	let signOutPromise: Promise<unknown>;
	try {
		signOutPromise = Promise.resolve(authClient.signOut()).catch(
			() => undefined,
		);
	} catch {
		signOutPromise = Promise.resolve();
	}

	void (async () => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			await Promise.race([
				signOutPromise,
				new Promise<void>((resolve) => {
					timer = setTimeout(resolve, REAUTH_SIGNOUT_TIMEOUT_MS);
					activeTimer = timer;
				}),
			]);
		} finally {
			if (timer !== undefined) {
				clearTimeout(timer);
				if (activeTimer === timer) activeTimer = undefined;
			}
		}
		if (epoch !== reauthEpoch || typeof window === "undefined") return;
		window.location.assign(targetUrl);
	})();
}

export function redirectToLoginForWrongRole(
	client: QueryClient = studentQueryClient,
): void {
	syncStudentSessionUser(null, client);
	client.clear();
	authClient.clearSessionCache?.();
	if (typeof window === "undefined") return;
	if (window.location.pathname === "/" || window.location.pathname === "/login")
		return;
	if (redirectingForWrongRole) return;
	redirectingForWrongRole = true;
	markWrongRoleNotice("student");
	// Chuyển về root dispatcher `/` để tự điều hướng sang đúng cổng theo role
	// (`/teacher`, `/student`, `/platform`, hoặc `/login` nếu đã đăng xuất) mà
	// không phá phiên hiện tại.
	window.location.assign("/");
}

export function createStudentQueryClient(): QueryClient {
	let client!: QueryClient;
	client = new QueryClient({
		defaultOptions: {
			queries: {
				staleTime: 60_000,
				gcTime: 5 * 60_000,
				refetchOnWindowFocus: false,
				refetchOnReconnect: false,
				retry: (failureCount, error) => {
					if (
						failureCount < 1 &&
						isStudentOrgMismatchError(error) &&
						error.sentOrgId
					) {
						if (getActiveStudentOrgId() === error.sentOrgId) {
							clearActiveStudentOrgId();
							void client.invalidateQueries({
								queryKey: ["student", "orgs"],
								exact: true,
							});
						}
						return true;
					}
					return false;
				},
				retryDelay: (attemptIndex, error) =>
					isStudentOrgMismatchError(error)
						? 0
						: Math.min(1000 * 2 ** attemptIndex, 30_000),
				networkMode: "offlineFirst",
			},
		},
		queryCache: new QueryCache({
			onError: (error) => {
				if (isHttpError(error) && error.status === 401) {
					reauth();
					return;
				}
				if (isTeacherOnStudentPortalError(error)) {
					redirectToLoginForWrongRole(client);
					return;
				}
				if (isStudentOrgMismatchError(error) && error.sentOrgId) {
					healStudentOrgMismatch(client);
				}
			},
		}),
		mutationCache: new MutationCache({
			onError: (error) => {
				if (isHttpError(error) && error.status === 401) {
					reauth();
					return;
				}
				if (isTeacherOnStudentPortalError(error)) {
					redirectToLoginForWrongRole(client);
					return;
				}
				if (isStudentOrgMismatchError(error)) {
					healStudentOrgMismatch(client);
				}
			},
		}),
	});
	return client;
}

/**
 * App-scoped QueryClient duy nhất của student app — main.tsx mount vào
 * Provider và route loader (#283) dùng cho ensureQueryData để hai phía chia
 * cùng một cache.
 */
export const studentQueryClient = createStudentQueryClient();
