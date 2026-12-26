import {
	STAFF_INVITATION_ERROR_CODES,
	type StaffInvitationAcceptResponse,
	type StaffInvitationErrorCode,
	type StaffInvitationLookupResponse,
} from "@teacher-os/api/center-contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	captureStaffInvitationToken,
	clearStaffInvitationToken,
	readStaffInvitationToken,
} from "@/lib/staff-invitation";
import {
	acceptStaffInvitation,
	lookupStaffInvitation,
	StaffInvitationRequestError,
} from "@/lib/staff-invitation-api";

export type StaffInvitationStage =
	| { kind: "loading" }
	/** Tab này không có token: link xác minh mở ở tab khác, hoặc gõ thẳng địa chỉ. */
	| { kind: "missing" }
	| { kind: "found"; invitation: StaffInvitationLookupResponse }
	| { kind: "failed"; error: StaffInvitationRequestError }
	| { kind: "accepted"; result: StaffInvitationAcceptResponse };

const DEFAULT_RATE_LIMIT_SECONDS = 60;
/** Quay lại tab liên tục không được làm cạn hạn mức gọi API. */
const AUTO_RECHECK_GAP_MS = 5_000;

/** Link không bao giờ dùng lại được, nên không giữ token của nó nữa. */
const DEAD_LINK_CODES: ReadonlySet<StaffInvitationErrorCode | null> = new Set([
	STAFF_INVITATION_ERROR_CODES.INVALID,
	STAFF_INVITATION_ERROR_CODES.EXPIRED,
	STAFF_INVITATION_ERROR_CODES.USED,
	STAFF_INVITATION_ERROR_CODES.REVOKED,
]);

function toRequestError(error: unknown): StaffInvitationRequestError {
	return error instanceof StaffInvitationRequestError
		? error
		: new StaffInvitationRequestError();
}

/** Tra lời mời, tra lại khi quay về tab, và nhận lời mời. */
export function useStaffInvitation(refreshSession: () => Promise<unknown>) {
	const [stage, setStage] = useState<StaffInvitationStage>({ kind: "loading" });
	const [acceptError, setAcceptError] = useState<string | null>(null);
	const [accepting, setAccepting] = useState(false);
	const [checking, setChecking] = useState(false);
	const [waitSeconds, setWaitSeconds] = useState(0);
	const lastCheck = useRef<{
		id: number;
		at: number;
		token: string | null;
		pending: Promise<StaffInvitationStage | null> | null;
	}>({ id: 0, at: 0, token: null, pending: null });

	useEffect(() => {
		if (waitSeconds <= 0) return;
		const timer = setTimeout(() => setWaitSeconds((n) => n - 1), 1000);
		return () => clearTimeout(timer);
	}, [waitSeconds]);

	const noteRateLimit = useCallback((error: StaffInvitationRequestError) => {
		if (error.code !== STAFF_INVITATION_ERROR_CODES.RATE_LIMITED) return;
		setWaitSeconds(error.retryAfterSeconds ?? DEFAULT_RATE_LIMIT_SECONDS);
	}, []);

	/**
	 * Trả về trạng thái vừa tra được; `null` khi đã có lượt tra mới hơn. Cùng một
	 * link thì dùng chung lượt đang chờ thay vì gọi thêm.
	 */
	const check = useCallback((): Promise<StaffInvitationStage | null> => {
		const token = readStaffInvitationToken();
		if (lastCheck.current.pending && lastCheck.current.token === token) {
			return lastCheck.current.pending;
		}
		const id = lastCheck.current.id + 1;
		lastCheck.current = { id, at: Date.now(), token, pending: null };
		if (!token) {
			const missing: StaffInvitationStage = { kind: "missing" };
			setStage(missing);
			return Promise.resolve(missing);
		}
		const lookup = async () => {
			let next: StaffInvitationStage;
			try {
				next = {
					kind: "found",
					invitation: await lookupStaffInvitation(token),
				};
			} catch (caught) {
				const error = toRequestError(caught);
				if (DEAD_LINK_CODES.has(error.code)) clearStaffInvitationToken(token);
				noteRateLimit(error);
				next = { kind: "failed", error };
			}
			if (id !== lastCheck.current.id) return null;
			lastCheck.current.pending = null;
			setStage(next);
			return next;
		};
		const pending = lookup();
		lastCheck.current.pending = pending;
		return pending;
	}, [noteRateLimit]);

	useEffect(() => {
		void check();
		// Dán link lời mời khác vào chính tab này chỉ đổi phần `#`, trang không tải lại.
		const onHashChange = () => {
			if (!captureStaffInvitationToken()) return;
			setAcceptError(null);
			void check();
		};
		window.addEventListener("hashchange", onHashChange);
		return () => window.removeEventListener("hashchange", onHashChange);
	}, [check]);

	const waitingForAccount =
		stage.kind === "found" &&
		(stage.invitation.state === "sign_in_required" ||
			stage.invitation.state === "wrong_account" ||
			stage.invitation.state === "email_unverified");

	// Đăng nhập hoặc xác minh email thường xong ở tab khác.
	useEffect(() => {
		if (!waitingForAccount) return;
		const onReturn = () => {
			if (
				document.visibilityState !== "visible" ||
				Date.now() - lastCheck.current.at < AUTO_RECHECK_GAP_MS
			) {
				return;
			}
			void refreshSession();
			void check();
		};
		window.addEventListener("focus", onReturn);
		document.addEventListener("visibilitychange", onReturn);
		return () => {
			window.removeEventListener("focus", onReturn);
			document.removeEventListener("visibilitychange", onReturn);
		};
	}, [waitingForAccount, refreshSession, check]);

	const recheck = useCallback(async () => {
		setChecking(true);
		setAcceptError(null);
		try {
			await refreshSession();
			return await check();
		} finally {
			setChecking(false);
		}
	}, [refreshSession, check]);

	const accept = useCallback(async () => {
		const token = readStaffInvitationToken();
		if (!token) {
			setStage({ kind: "missing" });
			return;
		}
		setAccepting(true);
		setAcceptError(null);
		try {
			const result = await acceptStaffInvitation(token);
			clearStaffInvitationToken(token);
			// Bỏ qua mọi lượt tra còn đang bay.
			lastCheck.current = {
				id: lastCheck.current.id + 1,
				at: Date.now(),
				token: null,
				pending: null,
			};
			setStage({ kind: "accepted", result });
			await refreshSession();
		} catch (caught) {
			const error = toRequestError(caught);
			noteRateLimit(error);
			// Link khác vừa được dán vào thì lỗi này không phải của nó.
			if (readStaffInvitationToken() === token) setAcceptError(error.message);
			// Phiên hoặc lời mời có thể vừa đổi; mất mạng thì lời mời có thể đã được
			// nhận xong. Cả hai trường hợp chỉ máy chủ mới biết.
			if (error.code !== STAFF_INVITATION_ERROR_CODES.RATE_LIMITED) {
				await refreshSession();
				await check();
			}
		} finally {
			setAccepting(false);
		}
	}, [refreshSession, check, noteRateLimit]);

	return {
		stage,
		acceptError,
		accepting,
		checking,
		waitSeconds,
		recheck,
		accept,
	};
}
