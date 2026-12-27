import { authClient } from "@/lib/auth-client";
import { toPortalReturnUrl, validateReturnUrl } from "@/lib/kernel-load-state";

const REAUTH_SIGNOUT_TIMEOUT_MS = 2_000;
/** Còn ở lại trang sau chừng này tức là người dùng đã từ chối rời trang. */
const REAUTH_REFUSED_AFTER_MS = 3_000;

let started = false;
let reauthEpoch = 0;
let activeTimer: ReturnType<typeof setTimeout> | undefined;
const cacheClearers = new Set<() => void>();
let holder: { path: string; notify: () => void; wait: Promise<void> } | null =
	null;

/**
 * Trang đang làm dở việc nhiều bước tự báo phiên hết hạn: `notify` được gọi
 * ngay, còn việc sang trang đăng nhập đợi tới khi gọi hàm trả về. Đăng nhập xong
 * thì về `path` thay vì trang đang mở.
 */
export function holdReauth(path: string, notify: () => void): () => void {
	let release: () => void = () => undefined;
	const wait = new Promise<void>((resolve) => {
		release = resolve;
	});
	const mine = { path, notify, wait };
	holder = mine;
	return () => {
		if (holder === mine) holder = null;
		release();
	};
}

export function registerReauthCacheClearer(clear: () => void): () => void {
	cacheClearers.add(clear);
	return () => {
		cacheClearers.delete(clear);
	};
}

function cancelPendingReauth(): void {
	started = false;
	reauthEpoch += 1;
	if (activeTimer !== undefined) {
		clearTimeout(activeTimer);
		activeTimer = undefined;
	}
}

export function resetReauthForTests(): void {
	cancelPendingReauth();
}

// Back/forward cache restores the page (and this module's flag) without a
// fresh load — cancel any stale continuation and allow a later 401 to
// re-authenticate cleanly.
if (
	typeof window !== "undefined" &&
	typeof window.addEventListener === "function"
) {
	window.addEventListener("pageshow", (event) => {
		if (event.persisted) cancelPendingReauth();
	});
	window.addEventListener("pagehide", () => {
		cancelPendingReauth();
	});
}

/**
 * 401 = the session is dead. Clear client caches and invoke `signOut()`
 * synchronously, waiting for it to settle (bounded by a 2s timeout) so the
 * browser does not abort the cookie-clearing request before bouncing to
 * `/login` with a validated return URL.
 *
 * Single-flight: read (QueryCache.onError) and write (bus onAuthLost) paths
 * can both observe a 401 at the same moment — the module flag guarantees the
 * sign-out/redirect pair runs exactly once per document.
 */
export function reauth(): void {
	if (started) return;
	started = true;
	const epoch = reauthEpoch;
	authClient.clearSessionCache?.();
	const held = holder;
	const current =
		held?.path ??
		`${window.location.pathname}${window.location.search}${window.location.hash}`;
	const returnUrl = toPortalReturnUrl(validateReturnUrl(current));
	const targetUrl = `/login?returnUrl=${encodeURIComponent(returnUrl)}`;

	let signOutPromise: Promise<unknown>;
	try {
		signOutPromise = Promise.resolve(authClient.signOut()).catch(
			() => undefined,
		);
	} catch {
		signOutPromise = Promise.resolve();
	}

	held?.notify();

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
		await held?.wait;
		if (epoch !== reauthEpoch || typeof window === "undefined") return;
		for (const clear of cacheClearers) {
			try {
				clear();
			} catch {
				// Không để lỗi clear cache chặn redirect đăng nhập lại.
			}
		}
		window.location.assign(targetUrl);
		// Người dùng có thể chọn ở lại khi trang hỏi trước lúc rời đi: lần 401 kế
		// tiếp phải đưa được họ sang trang đăng nhập.
		activeTimer = setTimeout(() => {
			started = false;
			activeTimer = undefined;
		}, REAUTH_REFUSED_AFTER_MS);
	})();
}
