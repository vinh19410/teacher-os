import {
	ACCOUNT_ERROR_CODES,
	type AccountErrorCode,
} from "@teacher-os/api/contracts";
import { isCenterStaffRole } from "@teacher-os/auth/role";
import { session } from "@teacher-os/db/schema/auth";
import { center } from "@teacher-os/db/schema/center";
import { membership } from "@teacher-os/db/schema/membership";
import { membershipSuspension } from "@teacher-os/db/schema/membership-suspension";
import { userWriteLock } from "@teacher-os/db/schema/org-merge";
import { staffInvitation } from "@teacher-os/db/schema/staff-invitation";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../../app";
import type { SessionUser } from "../../session";

export interface MembershipAccess {
	orgId: string;
	role: string;
	/** Org này nằm trong bảng `center` và đang hoạt động. */
	inActiveCenter: boolean;
	suspended: boolean;
	/**
	 * Thuộc một trung tâm nhưng phiên đang gọi không còn. Nhận lời mời xóa mọi
	 * phiên khác, nên một request đã xác thực trước đó không được mang quyền mới.
	 */
	sessionEnded: boolean;
	/** Dữ liệu của người này đang được chuyển; xem `isWriteLocked`. */
	writeLocked: boolean;
}

/** Điều kiện nối: org của tư cách thành viên là trung tâm đang hoạt động. */
export const activeCenterOfMembership = and(
	eq(center.orgId, membership.orgId),
	eq(center.status, "active"),
);

/**
 * Mọi tư cách thành viên của một người, sớm nhất trước, kèm đủ thông tin để xét
 * cổng vào trong đúng một lượt đọc.
 */
export async function loadMembershipAccess(
	db: Db,
	caller: Pick<SessionUser, "userId" | "sessionId">,
): Promise<MembershipAccess[]> {
	const rows = await db
		.select({
			orgId: membership.orgId,
			role: membership.role,
			// Không lấy `center.org_id`: hai cột trùng tên `org_id` sẽ đè lên nhau
			// khi D1 trả mỗi dòng dưới dạng object.
			centerStatus: center.status,
			suspensionId: membershipSuspension.id,
			// Đọc cùng câu lệnh với tư cách thành viên để không có khe hở giữa hai
			// lần đọc. Chỉ xét ở trung tâm: đó là nơi duy nhất lời mời dẫn tới.
			sessionEnded: sql<number>`CASE WHEN ${center.orgId} IS NULL THEN 0 ELSE NOT EXISTS (
				SELECT 1 FROM ${session} live
				WHERE live.id = ${caller.sessionId ?? ""} AND live.user_id = ${membership.userId}
			) END`,
			writeLocked: sql<number>`EXISTS (
				SELECT 1 FROM ${userWriteLock} held WHERE held.user_id = ${membership.userId}
			)`,
		})
		.from(membership)
		.leftJoin(center, activeCenterOfMembership)
		.leftJoin(
			membershipSuspension,
			and(
				eq(membershipSuspension.membershipId, membership.id),
				isNull(membershipSuspension.restoredAt),
			),
		)
		.where(eq(membership.userId, caller.userId))
		.orderBy(asc(membership.createdAt), asc(membership.id));
	return rows.map((row) => ({
		orgId: row.orgId,
		role: row.role,
		inActiveCenter: row.centerStatus !== null,
		suspended: row.suspensionId !== null,
		sessionEnded: Number(row.sessionEnded) === 1,
		writeLocked: Number(row.writeLocked) === 1,
	}));
}

export function isTeacherEmailAllowed(
	email: string | null | undefined,
	teacherEmails: readonly string[],
): boolean {
	const normalized = email?.trim().toLowerCase() ?? "";
	return (
		normalized !== "" &&
		teacherEmails.some((entry) => entry.trim().toLowerCase() === normalized)
	);
}

/**
 * Cổng vào app giáo viên khi `TEACHER_EMAILS` khác rỗng: email phải nằm trong
 * danh sách đó, hoặc người này đang là chủ hay giáo viên đứng lớp của một trung
 * tâm đang hoạt động. Cả hai trường hợp đều cần email đã xác minh.
 */
export function teacherGateError(
	session: Pick<SessionUser, "email" | "emailVerified">,
	teacherEmails: readonly string[],
	access: Pick<MembershipAccess, "role" | "inActiveCenter"> | undefined,
): AccountErrorCode | null {
	if (teacherEmails.length === 0) return null;
	const viaCenter =
		access?.inActiveCenter === true && isCenterStaffRole(access.role);
	if (!viaCenter && !isTeacherEmailAllowed(session.email, teacherEmails)) {
		return ACCOUNT_ERROR_CODES.TEACHER_NOT_ALLOWED;
	}
	return session.emailVerified === true
		? null
		: ACCOUNT_ERROR_CODES.TEACHER_EMAIL_UNVERIFIED;
}

/**
 * Lý do không được tự tạo không gian riêng: người đang có lời mời phải nhận lời
 * mời đó, người từng bị ngưng phải được khôi phục. Lời mời quá hạn vẫn chặn cho
 * tới khi bị thu hồi. Chỉ gọi khi người này chưa có tư cách thành viên nào.
 */
export async function selfProvisionBlocker(
	db: Db,
	session: Pick<SessionUser, "userId" | "email">,
): Promise<AccountErrorCode | null> {
	const email = session.email?.trim().toLowerCase() ?? "";
	const row = (await db.get(sql`SELECT
		EXISTS (
			SELECT 1 FROM ${membershipSuspension} WHERE user_id = ${session.userId}
		) AS suspended,
		EXISTS (
			SELECT 1 FROM ${staffInvitation}
			WHERE email = ${email} AND status IN ('pending', 'accepted')
		) AS invited`)) as { suspended?: number; invited?: number } | undefined;
	if (Number(row?.suspended ?? 0) === 1) {
		return ACCOUNT_ERROR_CODES.MEMBERSHIP_SUSPENDED;
	}
	return Number(row?.invited ?? 0) === 1
		? ACCOUNT_ERROR_CODES.STAFF_INVITATION_PENDING
		: null;
}
