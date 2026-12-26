import {
	CENTER_ERROR_CODES,
	type CenterErrorCode,
} from "@teacher-os/api/center-contracts";
import { CLASS_SCOPED_ROLE } from "@teacher-os/auth/role";
import { session, user } from "@teacher-os/db/schema/auth";
import { center } from "@teacher-os/db/schema/center";
import { mcpToken } from "@teacher-os/db/schema/mcp-token";
import { membership } from "@teacher-os/db/schema/membership";
import { membershipSuspension } from "@teacher-os/db/schema/membership-suspension";
import { organization } from "@teacher-os/db/schema/organization";
import { staffInvitation } from "@teacher-os/db/schema/staff-invitation";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../../app";

const CODES = CENTER_ERROR_CODES;

/** Tên org rỗng mà người bị ngưng thấy khi chạy bản code cũ. */
const HOLDING_ORG_NAME = "Tài khoản tạm ngưng";

/**
 * Vai trò trong org rỗng. Đây là vai trò ít quyền nhất, và không bản code nào
 * chọn org của vai trò này làm nơi nhận đăng ký website hay học viên lạ.
 */
const HOLDING_ROLE = CLASS_SCOPED_ROLE;

export type SuspensionResult<T> =
	| ({ ok: true } & T)
	| { ok: false; code: CenterErrorCode };

/**
 * Ngưng một thành viên của trung tâm: lưu dòng gốc rồi chuyển dòng `membership`
 * sang một org rỗng tạo riêng cho lượt ngưng này. Bản code hiện tại chặn hẳn ở
 * cổng vào; bản code cũ thấy một trung tâm trống, không có dữ liệu của ai.
 *
 * Phiên đăng nhập bị xóa, token MCP bị thu hồi và lời mời đang chờ của người đó
 * bị hủy trong cùng lô. Bản lưu tạm `api_ctx` còn hiệu lực tối đa 300 giây.
 */
export async function suspendMembership(
	db: Db,
	input: {
		membershipId: string;
		orgId: string;
		reason: string;
		suspendedBy: string | null;
		confirmLastOwner: boolean;
		now: Date;
	},
): Promise<SuspensionResult<{ suspensionId: string; suspendedAt: Date }>> {
	const { membershipId, orgId, now } = input;
	const suspensionId = crypto.randomUUID();
	const holdingOrgId = crypto.randomUUID();
	const suspended = sql`EXISTS (
		SELECT 1 FROM membership_suspension ns WHERE ns.id = ${suspensionId}
	)`;
	const memberUserId = sql`(
		SELECT ns.user_id FROM membership_suspension ns WHERE ns.id = ${suspensionId}
	)`;

	const [created] = await db.batch([
		db
			.insert(membershipSuspension)
			.select(sql`
				SELECT ${suspensionId}, m.id, m.user_id, m.org_id, m.role, m.created_at,
					${holdingOrgId}, ${input.reason}, ${input.suspendedBy}, ${now.getTime()}, NULL, NULL
				FROM ${membership} m
				JOIN ${center} c ON c.org_id = m.org_id
				WHERE m.id = ${membershipId}
					AND m.org_id = ${orgId}
					AND NOT EXISTS (
						SELECT 1 FROM membership_suspension ms
						WHERE ms.membership_id = m.id AND ms.restored_at IS NULL
					)
					AND (
						${input.confirmLastOwner ? 1 : 0} = 1
						OR m.role <> 'owner'
						OR EXISTS (
							SELECT 1 FROM membership om
							WHERE om.org_id = m.org_id AND om.role = 'owner' AND om.id <> m.id
						)
					)
			`)
			.returning({ id: membershipSuspension.id }),
		db.insert(organization).select(sql`
			SELECT ${holdingOrgId}, ${HOLDING_ORG_NAME}, ${now.getTime()}
			WHERE ${suspended}
		`),
		db
			.update(membership)
			.set({ orgId: holdingOrgId, role: HOLDING_ROLE })
			.where(and(eq(membership.id, membershipId), suspended)),
		db.delete(session).where(sql`${session.userId} = ${memberUserId}`),
		db
			.update(mcpToken)
			.set({ revokedAt: now })
			.where(
				and(
					sql`${mcpToken.userId} = ${memberUserId}`,
					isNull(mcpToken.revokedAt),
				),
			),
		db
			.update(staffInvitation)
			.set({ status: "revoked" })
			.where(
				and(
					eq(staffInvitation.status, "pending"),
					sql`${staffInvitation.email} = (
						SELECT lower(trim(u.email)) FROM ${user} u WHERE u.id = ${memberUserId}
					)`,
				),
			),
	]);
	if (created.length > 0) {
		return { ok: true, suspensionId, suspendedAt: now };
	}

	const [active] = await db
		.select({ id: membershipSuspension.id })
		.from(membershipSuspension)
		.where(
			and(
				eq(membershipSuspension.membershipId, membershipId),
				eq(membershipSuspension.orgId, orgId),
				isNull(membershipSuspension.restoredAt),
			),
		);
	if (active) return { ok: false, code: CODES.ALREADY_SUSPENDED };
	const [member] = await db
		.select({ id: membership.id })
		.from(membership)
		.innerJoin(center, eq(center.orgId, membership.orgId))
		.where(and(eq(membership.id, membershipId), eq(membership.orgId, orgId)));
	return {
		ok: false,
		code: member ? CODES.LAST_OWNER : CODES.MEMBER_NOT_FOUND,
	};
}

/**
 * Trả lại đúng dòng `membership` ban đầu: cùng mã, trung tâm, vai trò và thời
 * điểm vào. Từ chối khi dòng đó không còn ở org rỗng của lượt ngưng này, hoặc
 * người đó đã có tư cách khác trong trung tâm.
 */
export async function restoreMembership(
	db: Db,
	input: {
		suspensionId: string;
		orgId: string;
		restoredBy: string | null;
		now: Date;
	},
): Promise<SuspensionResult<{ membershipId: string; restoredAt: Date }>> {
	const { suspensionId, orgId, now } = input;
	const [restored] = await db.batch([
		db
			.update(membershipSuspension)
			.set({ restoredAt: now, restoredBy: input.restoredBy })
			.where(
				and(
					eq(membershipSuspension.id, suspensionId),
					eq(membershipSuspension.orgId, orgId),
					isNull(membershipSuspension.restoredAt),
					sql`EXISTS (
						SELECT 1 FROM membership hm
						WHERE hm.id = ${membershipSuspension.membershipId}
							AND hm.org_id = ${membershipSuspension.holdingOrgId}
					)`,
					sql`NOT EXISTS (
						SELECT 1 FROM membership xm
						WHERE xm.user_id = ${membershipSuspension.userId}
							AND xm.org_id = ${membershipSuspension.orgId}
					)`,
				),
			)
			.returning({ membershipId: membershipSuspension.membershipId }),
		db
			.update(membership)
			.set({
				orgId: sql`(SELECT s.org_id FROM membership_suspension s WHERE s.id = ${suspensionId})`,
				role: sql`(SELECT s.role FROM membership_suspension s WHERE s.id = ${suspensionId})`,
				createdAt: sql`(SELECT s.member_created_at FROM membership_suspension s WHERE s.id = ${suspensionId})`,
			})
			.where(
				sql`EXISTS (
					SELECT 1 FROM membership_suspension s
					WHERE s.id = ${suspensionId}
						AND s.restored_at IS NOT NULL
						AND s.membership_id = ${membership.id}
						AND s.holding_org_id = ${membership.orgId}
				)`,
			),
	]);
	const [row] = restored;
	if (row) return { ok: true, membershipId: row.membershipId, restoredAt: now };

	const [existing] = await db
		.select({ restoredAt: membershipSuspension.restoredAt })
		.from(membershipSuspension)
		.where(
			and(
				eq(membershipSuspension.id, suspensionId),
				eq(membershipSuspension.orgId, orgId),
			),
		);
	if (!existing) return { ok: false, code: CODES.SUSPENSION_NOT_FOUND };
	return {
		ok: false,
		code: existing.restoredAt ? CODES.ALREADY_RESTORED : CODES.RESTORE_CONFLICT,
	};
}
