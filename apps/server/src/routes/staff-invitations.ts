import {
	STAFF_INVITATION_ERROR_CODES,
	STAFF_INVITATION_ERROR_MESSAGES,
	type StaffInvitationAcceptResponse,
	type StaffInvitationErrorCode,
	type StaffInvitationLookupResponse,
	type StaffInvitationState,
	staffInvitationTokenSchema,
} from "@teacher-os/api/center-contracts";
import { WRITE_LOCKED_ERROR } from "@teacher-os/api/contracts";
import { ROLE_HOME_PATH } from "@teacher-os/auth/role";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Db } from "../app";
import {
	acceptStaffInvitation,
	type InvitationViewer,
	reviewStaffInvitation,
} from "../lib/access/staff-invitation-acceptance";
import { isStaffInvitationToken } from "../lib/access/staff-invitation-token";
import { isWriteLocked } from "../lib/access/write-lock";
import { createDictionaryRateLimiter } from "../lib/dictionary/rate-limit";
import type { SessionUser } from "../session";

const CODES = STAFF_INVITATION_ERROR_CODES;
const BODY_MAX_BYTES = 2048;
export const STAFF_INVITATION_RATE_LIMIT = 20;
export const STAFF_INVITATION_RATE_WINDOW_MS = 60_000;

export interface StaffInvitationRouteDeps {
	getDb(): Db;
	/**
	 * Đọc thẳng phiên trong cơ sở dữ liệu. Không dùng bản lưu tạm `api_ctx`: phiên
	 * đã bị thu hồi thì không được nhận lời mời.
	 */
	getSessionUser(headers: Headers): Promise<SessionUser | null>;
	adminEmails: readonly string[];
	/** Quyết định nơi học viên tự đăng ký được xếp vào khi chưa có nơi nhận mặc định. */
	teacherEmails: readonly string[];
	/** Các origin của LMS được phép gọi. */
	allowedOrigins: readonly string[];
	/** Xóa bản lưu tạm của phiên vì vai trò và trung tâm vừa đổi. */
	clearCachedContext(c: Context): void;
	now?: () => Date;
}

type FailureStatus = 401 | 403 | 404 | 409 | 410 | 429;

function statusOf(code: StaffInvitationErrorCode): FailureStatus {
	switch (code) {
		case CODES.INVALID:
			return 404;
		case CODES.EXPIRED:
		case CODES.USED:
		case CODES.REVOKED:
			return 410;
		case CODES.SIGN_IN_REQUIRED:
			return 401;
		case CODES.WRONG_ACCOUNT:
		case CODES.EMAIL_UNVERIFIED:
			return 403;
		case CODES.RATE_LIMITED:
			return 429;
		default:
			return 409;
	}
}

function fail(c: Context, code: StaffInvitationErrorCode): Response {
	return c.json(
		{ error: STAFF_INVITATION_ERROR_MESSAGES[code], code },
		statusOf(code),
	);
}

/** `null` khi chính link không dùng được nữa, bất kể ai đang mở. */
function stateOf(
	refusal: StaffInvitationErrorCode | null,
): StaffInvitationState | null {
	switch (refusal) {
		case null:
			return "ready";
		case CODES.SIGN_IN_REQUIRED:
			return "sign_in_required";
		case CODES.WRONG_ACCOUNT:
			return "wrong_account";
		case CODES.EMAIL_UNVERIFIED:
			return "email_unverified";
		case CODES.EXPIRED:
		case CODES.USED:
		case CODES.REVOKED:
		case CODES.CENTER_INACTIVE:
			return null;
		default:
			return "blocked";
	}
}

function maskEmail(email: string): string {
	const at = email.lastIndexOf("@");
	return `${email.slice(0, 1)}•••${email.slice(at)}`;
}

/**
 * Trang nhận lời mời của chủ trung tâm và giáo viên đứng lớp. Người gọi có thể
 * chưa đăng nhập hoặc còn là học viên, nên nhánh này không đi qua kernel. Token
 * luôn nằm trong body để không vào log truy cập.
 */
export function staffInvitationRoutes(deps: StaffInvitationRouteDeps) {
	const router = new Hono();
	const getNow = () => (deps.now ? deps.now() : new Date());
	const limiter = createDictionaryRateLimiter({
		limit: STAFF_INVITATION_RATE_LIMIT,
		windowMs: STAFF_INVITATION_RATE_WINDOW_MS,
		now: () => getNow().getTime(),
	});

	router.use("*", async (c, next) => {
		c.header("Cache-Control", "no-store");
		if (!deps.allowedOrigins.includes(c.req.header("Origin") ?? "")) {
			return c.json({ error: "origin not allowed" }, 403);
		}
		const contentType = c.req.header("Content-Type") ?? "";
		if (!contentType.toLowerCase().startsWith("application/json")) {
			return c.json({ error: "content-type must be application/json" }, 415);
		}
		const quota = limiter.consume(
			c.req.header("CF-Connecting-IP") ?? "unknown",
		);
		if (!quota.allowed) {
			c.header("Retry-After", String(quota.retryAfterSeconds));
			return fail(c, CODES.RATE_LIMITED);
		}
		return next();
	});
	router.use(
		"*",
		bodyLimit({
			maxSize: BODY_MAX_BYTES,
			onError: (c) => c.json({ error: "payload too large" }, 413),
		}),
	);

	async function readToken(c: Context): Promise<string | null> {
		const parsed = staffInvitationTokenSchema.safeParse(
			await c.req.json().catch(() => null),
		);
		return parsed.success && isStaffInvitationToken(parsed.data.token)
			? parsed.data.token
			: null;
	}

	async function readViewer(c: Context): Promise<InvitationViewer | null> {
		const session = await deps.getSessionUser(c.req.raw.headers);
		return session?.sessionId
			? { userId: session.userId, sessionId: session.sessionId }
			: null;
	}

	router.post("/lookup", async (c) => {
		const token = await readToken(c);
		if (!token) return fail(c, CODES.INVALID);
		const review = await reviewStaffInvitation(deps.getDb(), {
			token,
			viewer: await readViewer(c),
			adminEmails: deps.adminEmails,
			now: getNow(),
		});
		if (!review) return fail(c, CODES.INVALID);
		const state = stateOf(review.refusal);
		if (state === null) return fail(c, review.refusal ?? CODES.INVALID);
		return c.json({
			centerName: review.centerName,
			role: review.role,
			emailHint: maskEmail(review.email),
			expiresAt: review.expiresAt.toISOString(),
			state,
			reason: review.refusal && {
				code: review.refusal,
				message: STAFF_INVITATION_ERROR_MESSAGES[review.refusal],
			},
		} satisfies StaffInvitationLookupResponse);
	});

	router.post("/accept", async (c) => {
		const token = await readToken(c);
		if (!token) return fail(c, CODES.INVALID);
		const viewer = await readViewer(c);
		if (viewer && (await isWriteLocked(deps.getDb(), viewer.userId))) {
			return c.json(WRITE_LOCKED_ERROR, 423);
		}
		const result = await acceptStaffInvitation(deps.getDb(), {
			token,
			viewer,
			adminEmails: deps.adminEmails,
			teacherEmails: deps.teacherEmails,
			now: getNow(),
		});
		if (!result.ok) return fail(c, result.code);
		deps.clearCachedContext(c);
		return c.json({
			orgId: result.review.orgId,
			centerName: result.review.centerName,
			role: result.review.role,
			redirectTo: ROLE_HOME_PATH.teacher,
			signInMethodsCleared: true,
		} satisfies StaffInvitationAcceptResponse);
	});

	return router;
}
