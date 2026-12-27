import {
	STAFF_INVITATION_ERROR_CODES,
	type StaffInvitationErrorCode,
	type StaffInvitationRole,
} from "@teacher-os/api/center-contracts";
import { resolveSelfRegistrationOrgId } from "@teacher-os/auth/student-provisioning";
import {
	account,
	session,
	user,
	verification,
} from "@teacher-os/db/schema/auth";
import { center } from "@teacher-os/db/schema/center";
import { mcpToken } from "@teacher-os/db/schema/mcp-token";
import { membership } from "@teacher-os/db/schema/membership";
import { staffInvitation } from "@teacher-os/db/schema/staff-invitation";
import { student } from "@teacher-os/db/schema/student";
import { studentInvitation } from "@teacher-os/db/schema/student-invitation";
import { and, eq, isNull, ne, not, type SQL, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { isInUnverifiedMerge } from "../org-merge/unverified-merge";
import { orgHasDataSql, studentHasDataSql } from "./org-footprint";
import { hashStaffInvitationToken } from "./staff-invitation-token";

const CODES = STAFF_INVITATION_ERROR_CODES;

/** Người đang mở link; `null` khi chưa đăng nhập. */
export interface InvitationViewer {
	userId: string;
	sessionId: string;
}

export interface InvitationReview {
	id: string;
	orgId: string;
	centerName: string;
	role: StaffInvitationRole;
	email: string;
	expiresAt: Date;
	/** `null` khi người này nhận được lời mời ngay lúc này. */
	refusal: StaffInvitationErrorCode | null;
}

/**
 * Học viên đang học: có ghi danh ở bất kỳ trạng thái nào, có gói buổi hoặc có
 * hóa đơn, ở bất kỳ trung tâm nào. Hồ sơ học viên nối với tài khoản qua email.
 */
function isStudyingSql(email: SQL): SQL {
	return sql`EXISTS (
		SELECT 1 FROM student st
		WHERE lower(trim(st.email)) = ${email}
			AND st.id NOT LIKE 'demo-student:%'
			AND (
				EXISTS (SELECT 1 FROM enrollment en WHERE en.student_id = st.id)
				OR EXISTS (SELECT 1 FROM session_package sp WHERE sp.student_id = st.id)
				OR EXISTS (SELECT 1 FROM invoice iv WHERE iv.student_id = st.id)
			)
	)`;
}

function isSuspendedSql(userId: string): SQL {
	return sql`EXISTS (
		SELECT 1 FROM membership_suspension ms
		WHERE ms.user_id = ${userId} AND ms.restored_at IS NULL
	)`;
}

function isInAnyCenterSql(userId: string): SQL {
	return sql`EXISTS (
		SELECT 1 FROM membership m JOIN center c ON c.org_id = m.org_id
		WHERE m.user_id = ${userId}
	)`;
}

/**
 * Không gian riêng của người này đã có dữ liệu: có dòng do người dùng tạo ở bất
 * kỳ bảng nào của org, hoặc org đó còn thành viên khác.
 */
function ownsDataSql(userId: string): SQL {
	return sql`EXISTS (
		SELECT 1 FROM membership m
		WHERE m.user_id = ${userId}
			AND (
				EXISTS (
					SELECT 1 FROM membership om
					WHERE om.org_id = m.org_id AND om.user_id <> m.user_id
				)
				OR ${orgHasDataSql(sql`m.org_id`)}
			)
	)`;
}

function isEmailIn(email: string, list: readonly string[]): boolean {
	return list.some((entry) => entry.trim().toLowerCase() === email);
}

interface ReviewRow {
	id: string;
	org_id: string;
	center_name: string;
	center_status: string;
	role: StaffInvitationRole;
	email: string;
	status: string;
	expires_at: number;
	user_email: string | null;
	user_verified: number | null;
	user_role: string | null;
	already_member: number;
	suspended: number;
	in_center: number;
	owns_data: number;
	studying: number;
}

function linkRefusal(
	row: ReviewRow,
	now: Date,
): StaffInvitationErrorCode | null {
	if (row.status === "accepted") return CODES.USED;
	if (row.status !== "pending") return CODES.REVOKED;
	if (Number(row.expires_at) <= now.getTime()) return CODES.EXPIRED;
	return row.center_status === "active" ? null : CODES.CENTER_INACTIVE;
}

function accountRefusal(
	row: ReviewRow,
	adminEmails: readonly string[],
): StaffInvitationErrorCode | null {
	// Chưa đăng nhập, hoặc phiên không còn trong cơ sở dữ liệu.
	if (row.user_email === null) return CODES.SIGN_IN_REQUIRED;
	if (row.user_email !== row.email) return CODES.WRONG_ACCOUNT;
	if (Number(row.user_verified) !== 1) return CODES.EMAIL_UNVERIFIED;
	if (row.user_role === "admin" || isEmailIn(row.email, adminEmails)) {
		return CODES.ADMIN_ACCOUNT;
	}
	if (Number(row.suspended) === 1) return CODES.SUSPENDED;
	if (Number(row.already_member) === 1) return CODES.ALREADY_MEMBER;
	if (Number(row.in_center) === 1) return CODES.OTHER_CENTER;
	if (Number(row.owns_data) === 1) return CODES.OWN_CENTER_HAS_DATA;
	return row.user_role === "student" && Number(row.studying) === 1
		? CODES.STUDENT_STUDYING
		: null;
}

/**
 * Tra lời mời theo token và xét người đang mở link. Không cho biết email được
 * mời đã có tài khoản hay chưa: mọi thông tin về tài khoản chỉ được đọc cho
 * chính người đang đăng nhập.
 */
export async function reviewStaffInvitation(
	db: Db,
	input: {
		token: string;
		viewer: InvitationViewer | null;
		adminEmails: readonly string[];
		now: Date;
	},
): Promise<InvitationReview | null> {
	const tokenHash = await hashStaffInvitationToken(input.token);
	const userId = input.viewer?.userId ?? "";
	const sessionId = input.viewer?.sessionId ?? "";
	const [row] = (await db.all(sql`
		SELECT
			i.id, i.org_id, i.role, i.email, i.status, i.expires_at,
			c.display_name AS center_name,
			c.status AS center_status,
			lower(trim(u.email)) AS user_email,
			u.email_verified AS user_verified,
			u.role AS user_role,
			EXISTS (
				SELECT 1 FROM membership tm
				WHERE tm.org_id = i.org_id AND tm.user_id = u.id
			) AS already_member,
			${isSuspendedSql(userId)} AS suspended,
			${isInAnyCenterSql(userId)} AS in_center,
			${ownsDataSql(userId)} AS owns_data,
			${isStudyingSql(sql`i.email`)} AS studying
		FROM staff_invitation i
		JOIN center c ON c.org_id = i.org_id
		LEFT JOIN user u ON u.id = ${userId} AND EXISTS (
			SELECT 1 FROM session s
			WHERE s.id = ${sessionId} AND s.user_id = u.id
				AND s.expires_at > ${input.now.getTime()}
		)
		WHERE i.token_hash = ${tokenHash}
	`)) as ReviewRow[];
	if (!row) return null;
	return {
		id: row.id,
		orgId: row.org_id,
		centerName: row.center_name,
		role: row.role,
		email: row.email,
		expiresAt: new Date(Number(row.expires_at)),
		refusal:
			linkRefusal(row, input.now) ?? accountRefusal(row, input.adminEmails),
	};
}

export type AcceptInvitationResult =
	| { ok: true; review: InvitationReview }
	| { ok: false; code: StaffInvitationErrorCode };

/**
 * Nhận lời mời: nơi duy nhất nâng quyền một tài khoản.
 *
 * Mọi điều kiện được xét lại ngay trong câu lệnh đầu của một lô nguyên tử; câu
 * lệnh đó đồng thời giữ chỗ lời mời bằng một mã riêng. Các câu lệnh sau chỉ có
 * tác dụng khi đúng mã đó đã được ghi, nên lời mời bị thu hồi, hết hạn hoặc đã
 * được nhận giữa lúc đọc và lúc ghi thì không có gì thay đổi.
 *
 * Người khác có thể đã đăng ký trước bằng email được mời. Vì không phân biệt
 * được ai đã đặt mật khẩu hay liên kết tài khoản nào, mọi cách đăng nhập cũ,
 * mọi phiên khác, mã đặt lại mật khẩu đang chờ và token MCP đều bị gỡ. Chỉ
 * phiên đang nhận lời mời còn lại; chủ hộp thư vào lại bằng Google hoặc đặt mật
 * khẩu mới qua email.
 */
export async function acceptStaffInvitation(
	db: Db,
	input: {
		token: string;
		viewer: InvitationViewer | null;
		adminEmails: readonly string[];
		teacherEmails?: readonly string[];
		now: Date;
	},
): Promise<AcceptInvitationResult> {
	const review = await reviewStaffInvitation(db, input);
	if (!review) return { ok: false, code: CODES.INVALID };
	if (review.refusal) return { ok: false, code: review.refusal };
	const viewer = input.viewer;
	if (!viewer) return { ok: false, code: CODES.SIGN_IN_REQUIRED };

	const { now } = input;
	const { userId, sessionId } = viewer;
	const tokenHash = await hashStaffInvitationToken(input.token);
	const acceptanceId = crypto.randomUUID();
	const selfRegistrationOrgId = await resolveSelfRegistrationOrgId(db, [
		...(input.teacherEmails ?? []),
	]);
	const claimed = sql`EXISTS (
		SELECT 1 FROM staff_invitation ci
		WHERE ci.id = ${review.id} AND ci.acceptance_id = ${acceptanceId}
	)`;

	const [claim] = await db.batch([
		db
			.update(staffInvitation)
			.set({
				status: "accepted",
				acceptedAt: now,
				acceptedBy: userId,
				acceptanceId,
			})
			.where(
				and(
					eq(staffInvitation.id, review.id),
					eq(staffInvitation.tokenHash, tokenHash),
					eq(staffInvitation.status, "pending"),
					sql`${staffInvitation.expiresAt} > ${now.getTime()}`,
					sql`EXISTS (
						SELECT 1 FROM ${center} c
						WHERE c.org_id = ${review.orgId} AND c.status = 'active'
					)`,
					sql`EXISTS (
						SELECT 1 FROM ${user} u
						JOIN ${session} s ON s.user_id = u.id
						WHERE u.id = ${userId}
							AND lower(trim(u.email)) = ${review.email}
							AND u.email_verified = 1
							AND coalesce(u.role, 'teacher') IN ('teacher', 'student')
							AND s.id = ${sessionId}
							AND s.expires_at > ${now.getTime()}
							AND NOT (
								u.role IS 'student' AND ${isStudyingSql(sql`${review.email}`)}
							)
					)`,
					sql`NOT ${isSuspendedSql(userId)}`,
					sql`NOT ${isInAnyCenterSql(userId)}`,
					sql`NOT ${ownsDataSql(userId)}`,
				),
			)
			.returning({ id: staffInvitation.id }),
		db
			.update(user)
			.set({ role: "teacher", updatedAt: now })
			.where(and(eq(user.id, userId), claimed)),
		// Chỉ còn lại không gian riêng trống: điều kiện giữ chỗ đã loại mọi trường
		// hợp khác. Phải gỡ vì tư cách thành viên sớm nhất quyết định nơi làm việc.
		db.delete(membership).where(and(eq(membership.userId, userId), claimed)),
		db.insert(membership).select(sql`
			SELECT ${crypto.randomUUID()}, ${review.orgId}, ${userId}, ${review.role}, ${now.getTime()}
			WHERE ${claimed}
		`),
		// Chỉ gỡ hồ sơ học viên trống do chính việc tự đăng ký sinh ra: nằm ở nơi
		// nhận thường lệ hoặc ở trung tâm đã mời làm học viên, và có sau khi tài
		// khoản được tạo. Hồ sơ do một trung tâm tự nhập thì không phải của mình.
		db.delete(student).where(
			and(
				sql`(
						${student.orgId} = ${selfRegistrationOrgId ?? ""}
						OR EXISTS (
							SELECT 1 FROM ${studentInvitation} si
							WHERE si.org_id = ${student.orgId}
								AND si.status = 'accepted'
								AND lower(trim(si.email)) = ${review.email}
						)
					)`,
				sql`${student.createdAt} >= (
						SELECT u.created_at FROM ${user} u WHERE u.id = ${userId}
					)`,
				sql`lower(trim(${student.email})) = ${review.email}`,
				sql`${student.id} NOT LIKE 'demo-student:%'`,
				eq(student.phone, ""),
				eq(student.zalo, ""),
				eq(student.parentName, ""),
				eq(student.parentPhone, ""),
				isNull(student.entryScore),
				isNull(student.onboardingCompletedAt),
				isNull(student.lastInviteEmailAt),
				sql`NOT ${studentHasDataSql(student.id)}`,
				// Hồ sơ trống đã có trong sổ của một lần gộp đang chờ đối chiếu thì giữ lại:
				// thiếu một học viên trong sổ là hỏng, và không ai xác nhận được.
				not(isInUnverifiedMerge("student", student.id)),
				claimed,
			),
		),
		db
			.update(mcpToken)
			.set({ revokedAt: now })
			.where(
				and(eq(mcpToken.userId, userId), isNull(mcpToken.revokedAt), claimed),
			),
		db
			.delete(session)
			.where(
				and(eq(session.userId, userId), ne(session.id, sessionId), claimed),
			),
		db.delete(account).where(and(eq(account.userId, userId), claimed)),
		// Mã đặt lại mật khẩu và lượt liên kết tài khoản đang dở đều ghi mã người
		// dùng trong `value`.
		db
			.delete(verification)
			.where(and(sql`instr(${verification.value}, ${userId}) > 0`, claimed)),
	]);
	if (claim.length > 0) return { ok: true, review };

	const latest = await reviewStaffInvitation(db, input);
	return {
		ok: false,
		code: latest ? (latest.refusal ?? CODES.STATE_CHANGED) : CODES.INVALID,
	};
}
