import { z } from "zod";

/** Vai trò duy nhất được trao qua lời mời. */
export const STAFF_INVITATION_ROLES = ["owner", "class_teacher"] as const;
export type StaffInvitationRole = (typeof STAFF_INVITATION_ROLES)[number];

/**
 * Trang nhận lời mời ở gốc của LMS. Email dẫn tới `${origin}${path}#token=…`:
 * token nằm sau dấu `#` nên trình duyệt không gửi nó lên máy chủ khi mở trang.
 */
export const STAFF_INVITATION_PATH = "/staff-invitation";
/** Số ngày một lời mời có hiệu lực, tính lại sau mỗi lần gửi lại. */
export const STAFF_INVITATION_TTL_DAYS = 7;

// ---------------------------------------------------------------- Trung tâm

const centerNameSchema = z.string().trim().min(2).max(120);

export const adminCenterCreateSchema = z
	.object({
		displayName: centerNameSchema,
		isDefaultIntake: z.boolean().optional(),
	})
	.strict();
export type AdminCenterCreateInput = z.infer<typeof adminCenterCreateSchema>;

export const adminCenterUpdateSchema = z
	.object({
		displayName: centerNameSchema.optional(),
		/** Bật ở trung tâm này thì tự tắt ở trung tâm đang giữ. */
		isDefaultIntake: z.boolean().optional(),
		portalEnabled: z.boolean().optional(),
	})
	.strict()
	.refine((value) => Object.keys(value).length > 0);
export type AdminCenterUpdateInput = z.infer<typeof adminCenterUpdateSchema>;

export const adminCenterRowSchema = z
	.object({
		orgId: z.string(),
		displayName: z.string(),
		status: z.enum(["active", "inactive"]),
		isDefaultIntake: z.boolean(),
		portalEnabled: z.boolean(),
		createdAt: z.string(),
		/** Không tính người đang bị ngưng. */
		ownerCount: z.number().int(),
		classTeacherCount: z.number().int(),
		classCount: z.number().int(),
		studentCount: z.number().int(),
		/** Lời mời chưa nhận, kể cả lời mời đã quá hạn. */
		pendingInvitationCount: z.number().int(),
	})
	.strict();
export type AdminCenterRow = z.infer<typeof adminCenterRowSchema>;

export const adminCenterListResponseSchema = z
	.object({ centers: z.array(adminCenterRowSchema) })
	.strict();
export type AdminCenterListResponse = z.infer<
	typeof adminCenterListResponseSchema
>;

export const adminCenterResponseSchema = z
	.object({ center: adminCenterRowSchema })
	.strict();
export type AdminCenterResponse = z.infer<typeof adminCenterResponseSchema>;

// ---------------------------------------------------------------- Thành viên

export const adminCenterMemberSchema = z
	.object({
		membershipId: z.string(),
		userId: z.string(),
		name: z.string(),
		email: z.string(),
		role: z.string(),
		joinedAt: z.string(),
		/** `null` khi đang hoạt động. */
		suspension: z
			.object({
				id: z.string(),
				reason: z.string(),
				suspendedAt: z.string(),
			})
			.strict()
			.nullable(),
	})
	.strict();
export type AdminCenterMember = z.infer<typeof adminCenterMemberSchema>;

export const adminCenterMemberListResponseSchema = z
	.object({ members: z.array(adminCenterMemberSchema) })
	.strict();
export type AdminCenterMemberListResponse = z.infer<
	typeof adminCenterMemberListResponseSchema
>;

export const adminMemberSuspendSchema = z
	.object({
		reason: z.string().trim().min(1).max(500),
		/** Bắt buộc `true` khi người bị ngưng là chủ trung tâm cuối cùng. */
		confirmLastOwner: z.boolean().optional(),
	})
	.strict();
export type AdminMemberSuspendInput = z.infer<typeof adminMemberSuspendSchema>;

export interface AdminMemberSuspendResponse {
	suspensionId: string;
	suspendedAt: string;
}

export interface AdminMemberRestoreResponse {
	membershipId: string;
	restoredAt: string;
}

// ---------------------------------------------------------------- Lời mời

export const staffInvitationCreateSchema = z
	.object({
		email: z.string().trim().toLowerCase().max(254).email(),
		role: z.enum(STAFF_INVITATION_ROLES),
	})
	.strict();
export type StaffInvitationCreateInput = z.infer<
	typeof staffInvitationCreateSchema
>;

export const STAFF_INVITATION_STATUSES = [
	"pending",
	"expired",
	"accepted",
	"revoked",
] as const;

/** Không bao giờ chứa token: token chỉ đi qua email. */
export const adminStaffInvitationSchema = z
	.object({
		id: z.string(),
		orgId: z.string(),
		email: z.string(),
		role: z.enum(STAFF_INVITATION_ROLES),
		status: z.enum(STAFF_INVITATION_STATUSES),
		createdAt: z.string(),
		lastSentAt: z.string(),
		expiresAt: z.string(),
		acceptedAt: z.string().nullable(),
	})
	.strict();
export type AdminStaffInvitation = z.infer<typeof adminStaffInvitationSchema>;

export const adminStaffInvitationListResponseSchema = z
	.object({ invitations: z.array(adminStaffInvitationSchema) })
	.strict();
export type AdminStaffInvitationListResponse = z.infer<
	typeof adminStaffInvitationListResponseSchema
>;

export const adminStaffInvitationResponseSchema = z
	.object({ invitation: adminStaffInvitationSchema })
	.strict();
export type AdminStaffInvitationResponse = z.infer<
	typeof adminStaffInvitationResponseSchema
>;

export const staffInvitationTokenSchema = z
	.object({ token: z.string().trim().min(1).max(200) })
	.strict();
export type StaffInvitationTokenInput = z.infer<
	typeof staffInvitationTokenSchema
>;

/** Việc người mở link cần làm tiếp theo. */
export const STAFF_INVITATION_STATES = [
	"sign_in_required",
	"wrong_account",
	"email_unverified",
	"blocked",
	"ready",
] as const;
export type StaffInvitationState = (typeof STAFF_INVITATION_STATES)[number];

export const CENTER_ERROR_CODES = {
	CENTER_NOT_FOUND: "CENTER_NOT_FOUND",
	CENTER_INACTIVE: "CENTER_INACTIVE",
	MEMBER_NOT_FOUND: "CENTER_MEMBER_NOT_FOUND",
	ALREADY_SUSPENDED: "CENTER_MEMBER_ALREADY_SUSPENDED",
	LAST_OWNER: "CENTER_LAST_OWNER",
	SUSPENSION_NOT_FOUND: "CENTER_SUSPENSION_NOT_FOUND",
	ALREADY_RESTORED: "CENTER_MEMBER_ALREADY_RESTORED",
	RESTORE_CONFLICT: "CENTER_RESTORE_CONFLICT",
} as const;
export type CenterErrorCode =
	(typeof CENTER_ERROR_CODES)[keyof typeof CENTER_ERROR_CODES];

export const CENTER_ERROR_MESSAGES: Record<CenterErrorCode, string> = {
	CENTER_NOT_FOUND: "Không tìm thấy trung tâm.",
	CENTER_INACTIVE: "Trung tâm này đang tạm dừng.",
	CENTER_MEMBER_NOT_FOUND: "Không tìm thấy thành viên trong trung tâm.",
	CENTER_MEMBER_ALREADY_SUSPENDED: "Thành viên này đã bị ngưng từ trước.",
	CENTER_LAST_OWNER:
		"Đây là chủ trung tâm cuối cùng. Xác nhận lại nếu vẫn muốn ngưng.",
	CENTER_SUSPENSION_NOT_FOUND: "Không tìm thấy lượt ngưng này.",
	CENTER_MEMBER_ALREADY_RESTORED: "Thành viên này đã được khôi phục.",
	CENTER_RESTORE_CONFLICT:
		"Không khôi phục được vì tư cách thành viên đã thay đổi trong lúc ngưng.",
};

/** Lý do 403 của các route chỉ dành cho chủ một trung tâm đang hoạt động. */
export const CENTER_ACCESS_ERROR_CODES = {
	OWNER_ONLY: "CENTER_OWNER_ONLY",
	/** Tổ chức của người gọi không phải trung tâm đang hoạt động. */
	CENTER_REQUIRED: "CENTER_REQUIRED",
} as const;
export type CenterAccessErrorCode =
	(typeof CENTER_ACCESS_ERROR_CODES)[keyof typeof CENTER_ACCESS_ERROR_CODES];

export const CENTER_ACCESS_ERROR_MESSAGES: Record<
	CenterAccessErrorCode,
	string
> = {
	CENTER_OWNER_ONLY: "Chỉ chủ trung tâm mới dùng được chức năng này.",
	CENTER_REQUIRED: "Chức năng này chỉ có ở trung tâm đang hoạt động.",
};

export const STAFF_INVITATION_ERROR_CODES = {
	// Phía người mời
	NOT_FOUND: "STAFF_INVITATION_NOT_FOUND",
	ALREADY_PENDING: "STAFF_INVITATION_ALREADY_PENDING",
	NOT_PENDING: "STAFF_INVITATION_NOT_PENDING",
	RESEND_COOLDOWN: "STAFF_INVITATION_RESEND_COOLDOWN",
	EMAIL_UNAVAILABLE: "STAFF_INVITATION_EMAIL_UNAVAILABLE",
	EMAIL_SEND_FAILED: "STAFF_INVITATION_EMAIL_FAILED",
	// Phía người nhận: tình trạng của link
	INVALID: "STAFF_INVITATION_INVALID",
	EXPIRED: "STAFF_INVITATION_EXPIRED",
	USED: "STAFF_INVITATION_USED",
	REVOKED: "STAFF_INVITATION_REVOKED",
	RATE_LIMITED: "STAFF_INVITATION_RATE_LIMITED",
	// Phía người nhận: tình trạng của phiên đăng nhập
	SIGN_IN_REQUIRED: "STAFF_INVITATION_SIGN_IN_REQUIRED",
	WRONG_ACCOUNT: "STAFF_INVITATION_WRONG_ACCOUNT",
	EMAIL_UNVERIFIED: "STAFF_INVITATION_EMAIL_UNVERIFIED",
	// Phía người nhận: tài khoản không nhận được lời mời
	ADMIN_ACCOUNT: "STAFF_INVITATION_ADMIN_ACCOUNT",
	STUDENT_STUDYING: "STAFF_INVITATION_STUDENT_STUDYING",
	OWN_CENTER_HAS_DATA: "STAFF_INVITATION_OWN_CENTER_HAS_DATA",
	ALREADY_MEMBER: "STAFF_INVITATION_ALREADY_MEMBER",
	OTHER_CENTER: "STAFF_INVITATION_OTHER_CENTER",
	SUSPENDED: "STAFF_INVITATION_SUSPENDED",
	CENTER_INACTIVE: "STAFF_INVITATION_CENTER_INACTIVE",
	STATE_CHANGED: "STAFF_INVITATION_STATE_CHANGED",
} as const;
export type StaffInvitationErrorCode =
	(typeof STAFF_INVITATION_ERROR_CODES)[keyof typeof STAFF_INVITATION_ERROR_CODES];

export const STAFF_INVITATION_ERROR_MESSAGES: Record<
	StaffInvitationErrorCode,
	string
> = {
	STAFF_INVITATION_NOT_FOUND: "Không tìm thấy lời mời.",
	STAFF_INVITATION_ALREADY_PENDING:
		"Email này đã có lời mời đang chờ. Hãy gửi lại hoặc thu hồi lời mời đó.",
	STAFF_INVITATION_NOT_PENDING: "Lời mời đã được nhận hoặc đã bị thu hồi.",
	STAFF_INVITATION_RESEND_COOLDOWN:
		"Vui lòng đợi một lát trước khi gửi lại lời mời.",
	STAFF_INVITATION_EMAIL_UNAVAILABLE:
		"Hệ thống gửi email chưa sẵn sàng. Vui lòng thử lại sau.",
	STAFF_INVITATION_EMAIL_FAILED:
		"Không gửi được email lời mời. Vui lòng kiểm tra địa chỉ email hoặc thử lại sau.",
	STAFF_INVITATION_INVALID:
		"Link lời mời không đúng hoặc đã được thay bằng link mới hơn. Hãy mở email lời mời gần nhất.",
	STAFF_INVITATION_EXPIRED:
		"Lời mời đã hết hạn. Hãy nhờ người mời gửi lại lời mời.",
	STAFF_INVITATION_USED: "Lời mời này đã được nhận.",
	STAFF_INVITATION_REVOKED: "Lời mời này đã bị thu hồi.",
	STAFF_INVITATION_RATE_LIMITED:
		"Bạn thao tác quá nhanh. Vui lòng thử lại sau một phút.",
	STAFF_INVITATION_SIGN_IN_REQUIRED:
		"Hãy đăng nhập hoặc tạo tài khoản bằng đúng email nhận lời mời.",
	STAFF_INVITATION_WRONG_ACCOUNT:
		"Bạn đang đăng nhập bằng email khác với email nhận lời mời.",
	STAFF_INVITATION_EMAIL_UNVERIFIED:
		"Hãy xác minh email của bạn trước khi nhận lời mời.",
	STAFF_INVITATION_ADMIN_ACCOUNT:
		"Tài khoản quản trị nền tảng không nhận được lời mời này. Hãy dùng email khác.",
	STAFF_INVITATION_STUDENT_STUDYING:
		"Email này đang là tài khoản của một học viên đang học. Hãy nhờ người mời gửi tới email khác.",
	STAFF_INVITATION_OWN_CENTER_HAS_DATA:
		"Tài khoản này đã có lớp học và dữ liệu riêng nên phải gộp trước khi vào trung tâm. Hãy liên hệ quản trị viên.",
	STAFF_INVITATION_ALREADY_MEMBER:
		"Tài khoản này đã là thành viên của trung tâm.",
	STAFF_INVITATION_OTHER_CENTER: "Tài khoản này đang thuộc một trung tâm khác.",
	STAFF_INVITATION_SUSPENDED:
		"Tài khoản này đang bị tạm ngưng. Hãy liên hệ quản trị viên.",
	STAFF_INVITATION_CENTER_INACTIVE: "Trung tâm này đang tạm dừng.",
	STAFF_INVITATION_STATE_CHANGED:
		"Lời mời hoặc tài khoản vừa thay đổi. Vui lòng tải lại trang và thử lại.",
};

export const staffInvitationLookupResponseSchema = z
	.object({
		centerName: z.string(),
		role: z.enum(STAFF_INVITATION_ROLES),
		/** Email đã che bớt, ví dụ `g•••@example.com`. */
		emailHint: z.string(),
		expiresAt: z.string(),
		state: z.enum(STAFF_INVITATION_STATES),
		/** Lý do khi `state` khác `ready`; `null` khi nhận được ngay. */
		reason: z
			.object({
				code: z.enum(STAFF_INVITATION_ERROR_CODES),
				message: z.string(),
			})
			.strict()
			.nullable(),
	})
	.strict();
export type StaffInvitationLookupResponse = z.infer<
	typeof staffInvitationLookupResponseSchema
>;

export const staffInvitationAcceptResponseSchema = z
	.object({
		orgId: z.string(),
		centerName: z.string(),
		role: z.enum(STAFF_INVITATION_ROLES),
		/** Nơi chuyển tới sau khi nhận. */
		redirectTo: z.string(),
		/**
		 * Mọi cách đăng nhập cũ đã bị gỡ. Lần sau người dùng đăng nhập bằng Google
		 * với đúng email này, hoặc đặt mật khẩu mới qua "Quên mật khẩu".
		 */
		signInMethodsCleared: z.literal(true),
	})
	.strict();
export type StaffInvitationAcceptResponse = z.infer<
	typeof staffInvitationAcceptResponseSchema
>;
