import {
	type AdminStaffInvitation,
	CENTER_ERROR_CODES,
	type CenterErrorCode,
	STAFF_INVITATION_ERROR_CODES,
	STAFF_INVITATION_PATH,
	STAFF_INVITATION_TTL_DAYS,
	type StaffInvitationCreateInput,
	type StaffInvitationErrorCode,
} from "@teacher-os/api/center-contracts";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import { user } from "@teacher-os/db/schema/auth";
import { center } from "@teacher-os/db/schema/center";
import { membership } from "@teacher-os/db/schema/membership";
import { membershipSuspension } from "@teacher-os/db/schema/membership-suspension";
import { staffInvitation } from "@teacher-os/db/schema/staff-invitation";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { formatSenderName } from "../brand";
import { sanitizeDeliveryError } from "../notifications/deliver";
import { buildStaffInvitationEmail } from "../notifications/invite-email";
import {
	createStaffInvitationToken,
	hashStaffInvitationToken,
} from "./staff-invitation-token";

const CODES = STAFF_INVITATION_ERROR_CODES;
const TTL_MS = STAFF_INVITATION_TTL_DAYS * 86_400_000;
const MAIL_TIMEOUT_MS = 5_000;
export const DEFAULT_STAFF_INVITATION_COOLDOWN_MS = 60_000;

type InvitationRow = typeof staffInvitation.$inferSelect;

export type StaffInvitationResult =
	| { ok: true; invitation: AdminStaffInvitation }
	| {
			ok: false;
			code: StaffInvitationErrorCode | CenterErrorCode;
			retryAfterSeconds?: number;
	  };

export interface StaffInvitationSender {
	mailer: Mailer | undefined;
	/** Gốc của LMS, ví dụ `https://lms.example.com`; thiếu thì không gửi được. */
	lmsOrigin: string | null;
}

/** Không trả token hay giá trị băm của nó. */
export function toAdminStaffInvitation(
	row: InvitationRow,
	now: Date,
): AdminStaffInvitation {
	return {
		id: row.id,
		orgId: row.orgId,
		email: row.email,
		role: row.role,
		status:
			row.status === "pending" && row.expiresAt.getTime() <= now.getTime()
				? "expired"
				: row.status,
		createdAt: row.createdAt.toISOString(),
		lastSentAt: row.lastSentAt.toISOString(),
		expiresAt: row.expiresAt.toISOString(),
		acceptedAt: row.acceptedAt?.toISOString() ?? null,
	};
}

export async function listStaffInvitations(
	db: Db,
	orgId: string,
	now: Date,
): Promise<AdminStaffInvitation[]> {
	const rows = await db
		.select()
		.from(staffInvitation)
		.where(eq(staffInvitation.orgId, orgId))
		.orderBy(desc(staffInvitation.createdAt), desc(staffInvitation.id));
	return rows.map((row) => toAdminStaffInvitation(row, now));
}

async function sendInvitation(
	sender: { mailer: Mailer; lmsOrigin: string },
	row: InvitationRow,
	centerName: string,
	token: string,
): Promise<boolean> {
	const built = buildStaffInvitationEmail({
		centerName,
		role: row.role,
		acceptUrl: `${sender.lmsOrigin}${STAFF_INVITATION_PATH}#token=${token}`,
		ttlDays: STAFF_INVITATION_TTL_DAYS,
	});
	try {
		await sender.mailer.send({
			to: row.email,
			subject: built.subject,
			html: built.html,
			text: built.text,
			fromName: formatSenderName(centerName),
			idempotencyKey: `staff_invite:${row.id}:${row.lastSentAt.getTime()}`,
			timeoutMs: MAIL_TIMEOUT_MS,
		});
		return true;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(
			"[staff-invitation] failed to send email:",
			sanitizeDeliveryError(message).rawError.replaceAll(token, "[redacted]"),
		);
		return false;
	}
}

async function loadCenter(db: Db, orgId: string) {
	const [row] = await db
		.select({ displayName: center.displayName, status: center.status })
		.from(center)
		.where(eq(center.orgId, orgId));
	return row;
}

/**
 * Tạo lời mời và gửi email. Tạo lời mời không cấp quyền gì; việc tài khoản có
 * nhận được hay không chỉ được xét cho chính người mở link.
 */
export async function createStaffInvitation(
	db: Db,
	sender: StaffInvitationSender,
	input: StaffInvitationCreateInput & {
		orgId: string;
		invitedBy: string | null;
		adminEmails: readonly string[];
		now: Date;
	},
): Promise<StaffInvitationResult> {
	const { orgId, email, now } = input;
	const target = await loadCenter(db, orgId);
	if (!target) return { ok: false, code: CENTER_ERROR_CODES.CENTER_NOT_FOUND };
	if (target.status !== "active") {
		return { ok: false, code: CENTER_ERROR_CODES.CENTER_INACTIVE };
	}
	if (input.adminEmails.some((e) => e.trim().toLowerCase() === email)) {
		return { ok: false, code: CODES.ADMIN_ACCOUNT };
	}
	const sameEmail = sql`lower(trim(${user.email})) = ${email}`;
	const [members, suspensions] = await Promise.all([
		db
			.select({ id: membership.id })
			.from(membership)
			.innerJoin(user, eq(user.id, membership.userId))
			.where(and(eq(membership.orgId, orgId), sameEmail)),
		db
			.select({ id: membershipSuspension.id })
			.from(membershipSuspension)
			.innerJoin(user, eq(user.id, membershipSuspension.userId))
			.where(and(isNull(membershipSuspension.restoredAt), sameEmail)),
	]);
	if (members.length > 0) return { ok: false, code: CODES.ALREADY_MEMBER };
	if (suspensions.length > 0) return { ok: false, code: CODES.SUSPENDED };
	const { mailer, lmsOrigin } = sender;
	if (!mailer || !lmsOrigin) {
		return { ok: false, code: CODES.EMAIL_UNAVAILABLE };
	}

	const token = createStaffInvitationToken();
	const [row] = await db
		.insert(staffInvitation)
		.values({
			id: crypto.randomUUID(),
			orgId,
			email,
			role: input.role,
			tokenHash: await hashStaffInvitationToken(token),
			expiresAt: new Date(now.getTime() + TTL_MS),
			invitedBy: input.invitedBy,
			createdAt: now,
			lastSentAt: now,
		})
		// Trùng lời mời đang chờ của cùng email; giá trị băm ngẫu nhiên không trùng.
		.onConflictDoNothing()
		.returning();
	if (!row) return { ok: false, code: CODES.ALREADY_PENDING };

	const sent = await sendInvitation(
		{ mailer, lmsOrigin },
		row,
		target.displayName,
		token,
	);
	if (!sent) {
		await db
			.delete(staffInvitation)
			.where(
				and(
					eq(staffInvitation.id, row.id),
					eq(staffInvitation.status, "pending"),
				),
			);
		return { ok: false, code: CODES.EMAIL_SEND_FAILED };
	}
	return { ok: true, invitation: toAdminStaffInvitation(row, now) };
}

/** Gửi lại bằng token mới và hạn mới; link cũ hết tác dụng ngay. */
export async function resendStaffInvitation(
	db: Db,
	sender: StaffInvitationSender,
	input: {
		orgId: string;
		invitationId: string;
		cooldownMs: number;
		now: Date;
	},
): Promise<StaffInvitationResult> {
	const { orgId, invitationId, now, cooldownMs } = input;
	const byId = and(
		eq(staffInvitation.id, invitationId),
		eq(staffInvitation.orgId, orgId),
	);
	const [existing] = await db.select().from(staffInvitation).where(byId);
	if (!existing) return { ok: false, code: CODES.NOT_FOUND };
	if (existing.status !== "pending") {
		return { ok: false, code: CODES.NOT_PENDING };
	}
	const target = await loadCenter(db, orgId);
	if (target?.status !== "active") {
		return { ok: false, code: CENTER_ERROR_CODES.CENTER_INACTIVE };
	}
	const waitMs = existing.lastSentAt.getTime() + cooldownMs - now.getTime();
	if (cooldownMs > 0 && waitMs > 0) {
		return {
			ok: false,
			code: CODES.RESEND_COOLDOWN,
			retryAfterSeconds: Math.ceil(waitMs / 1000),
		};
	}
	const { mailer, lmsOrigin } = sender;
	if (!mailer || !lmsOrigin) {
		return { ok: false, code: CODES.EMAIL_UNAVAILABLE };
	}

	const token = createStaffInvitationToken();
	const tokenHash = await hashStaffInvitationToken(token);
	const [row] = await db
		.update(staffInvitation)
		.set({
			tokenHash,
			expiresAt: new Date(now.getTime() + TTL_MS),
			lastSentAt: now,
		})
		.where(
			and(
				byId,
				eq(staffInvitation.status, "pending"),
				eq(staffInvitation.tokenHash, existing.tokenHash),
			),
		)
		.returning();
	// Lượt gửi khác vừa đổi token, hoặc lời mời vừa được nhận hay thu hồi.
	if (!row) return { ok: false, code: CODES.STATE_CHANGED };

	const sent = await sendInvitation(
		{ mailer, lmsOrigin },
		row,
		target.displayName,
		token,
	);
	if (!sent) {
		// Thư mới không tới nơi nên trả lại token của thư trước.
		await db
			.update(staffInvitation)
			.set({
				tokenHash: existing.tokenHash,
				expiresAt: existing.expiresAt,
				lastSentAt: existing.lastSentAt,
			})
			.where(
				and(
					byId,
					eq(staffInvitation.status, "pending"),
					eq(staffInvitation.tokenHash, tokenHash),
				),
			);
		return { ok: false, code: CODES.EMAIL_SEND_FAILED };
	}
	return { ok: true, invitation: toAdminStaffInvitation(row, now) };
}

export async function revokeStaffInvitation(
	db: Db,
	input: { orgId: string; invitationId: string; now: Date },
): Promise<StaffInvitationResult> {
	const byId = and(
		eq(staffInvitation.id, input.invitationId),
		eq(staffInvitation.orgId, input.orgId),
	);
	const [revoked] = await db
		.update(staffInvitation)
		.set({ status: "revoked" })
		.where(and(byId, eq(staffInvitation.status, "pending")))
		.returning();
	if (revoked) {
		return { ok: true, invitation: toAdminStaffInvitation(revoked, input.now) };
	}
	const [existing] = await db
		.select({ id: staffInvitation.id })
		.from(staffInvitation)
		.where(byId);
	return { ok: false, code: existing ? CODES.NOT_PENDING : CODES.NOT_FOUND };
}
