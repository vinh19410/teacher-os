import { ACCOUNT_ERROR_CODES } from "@teacher-os/api/contracts";

let blocked = false;
let blockReason: string | undefined;
let activeRevalidations = 0;
let deferredBlockPending = false;
let deferredBlockReason: string | undefined;
const listeners = new Set<() => void>();

/**
 * Role-block exit (plan #260, #513, #524): any 403 carrying
 * `ACCOUNT_STUDENT_ROLE`, `ACCOUNT_TEACHER_NOT_ALLOWED`,
 * `ACCOUNT_TEACHER_EMAIL_UNVERIFIED`, `ACCOUNT_STAFF_INVITATION_PENDING`, or
 * `ACCOUNT_MEMBERSHIP_SUSPENDED` — read or write path — marks the document
 * role-blocked exactly once; DataProvider swaps the workspace for the
 * blocked view via `useSyncExternalStore`.
 */
export function markRoleBlocked(reason?: string): void {
	if (blocked) {
		if (blockReason === undefined && reason !== undefined) {
			blockReason = reason;
		}
		return;
	}
	blocked = true;
	blockReason = reason;
	for (const listener of listeners) listener();
}

/**
 * Tracks in-flight background SWR session revalidations (#960). If a 403
 * student-role read error arrives while SWR is still validating the cookie,
 * defer `markRoleBlocked` until revalidation settles so cross-role redirects
 * do not race behind a permanent AccountBlockedView flash.
 */
export function beginSessionRevalidation(): (opts?: {
	suppressPending?: boolean;
}) => void {
	let ended = false;
	activeRevalidations += 1;
	return (opts?: { suppressPending?: boolean }) => {
		if (ended) return;
		ended = true;
		activeRevalidations = Math.max(0, activeRevalidations - 1);
		if (opts?.suppressPending) {
			deferredBlockPending = false;
			deferredBlockReason = undefined;
			return;
		}
		if (activeRevalidations === 0 && deferredBlockPending) {
			const reason = deferredBlockReason;
			deferredBlockPending = false;
			deferredBlockReason = undefined;
			markRoleBlocked(reason);
		}
	};
}

export function markRoleBlockedFromRead(reason?: string): void {
	if (activeRevalidations > 0) {
		deferredBlockPending = true;
		if (deferredBlockReason === undefined && reason !== undefined) {
			deferredBlockReason = reason;
		}
		return;
	}
	markRoleBlocked(reason);
}

export function isRoleBlocked(): boolean {
	return blocked;
}

export function getRoleBlockReason(): string | undefined {
	return blockReason;
}

export function resetRoleBlockedForTest(): void {
	blocked = false;
	blockReason = undefined;
	activeRevalidations = 0;
	deferredBlockPending = false;
	deferredBlockReason = undefined;
	listeners.clear();
}

export function subscribeRoleBlocked(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** Lời giải thích cho người đúng là giáo viên nhưng chưa vào được trung tâm. */
const MEMBERSHIP_BLOCK_COPY: Record<string, { title: string; body: string }> = {
	[ACCOUNT_ERROR_CODES.STAFF_INVITATION_PENDING]: {
		title: "Bạn có lời mời chưa nhận",
		body: "Bạn được mời vào một trung tâm. Hãy mở link trong email lời mời gần nhất để nhận, rồi quay lại trang này. Nếu không tìm thấy email hoặc link đã hết hạn, hãy nhờ người mời gửi lại.",
	},
	[ACCOUNT_ERROR_CODES.MEMBERSHIP_SUSPENDED]: {
		title: "Tài khoản đang bị tạm ngưng",
		body: "Tư cách thành viên của bạn ở trung tâm đang bị tạm ngưng nên bạn chưa vào được. Hãy liên hệ người quản lý trung tâm.",
	},
};

export function getMembershipBlockCopy(
	reason: string | undefined,
): { title: string; body: string } | null {
	return reason === undefined ? null : (MEMBERSHIP_BLOCK_COPY[reason] ?? null);
}
