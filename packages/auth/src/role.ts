export type AppRole = "teacher" | "student" | "admin";

/**
 * State key stamped server-side into the OAuth `additionalData` (verification
 * table) at `/sign-in/social` initiation so the `/callback/:id` request — which
 * carries no Origin header on top-level GET navigation — can still resolve the
 * originating app (plan #260 D5).
 */
export const OAUTH_APP_STATE_KEY = "app";
export const OAUTH_REMEMBER_ME_STATE_KEY = "rememberMe";

/** DB role column → AppRole. NULL/unknown falls back to teacher (defensive for
 * out-of-band rows; migration 0024 guarantees no NULL rows after backfill).
 * `admin` là role thật trong DB (plan #413) — không rơi vào nhánh teacher. */
export function resolveUserRole(role: string | null | undefined): AppRole {
	if (role === "student") return "student";
	if (role === "admin") return "admin";
	return "teacher";
}

/** App giáo viên và khu chủ trung tâm: hai khu cùng dành cho `user.role = teacher`. */
export const TEACHER_PORTAL_PATH = "/teacher";
export const CENTER_PORTAL_PATH = "/admin";

export const ROLE_HOME_PATH: Record<AppRole, string> = {
	teacher: TEACHER_PORTAL_PATH,
	student: "/student",
	admin: "/platform",
};

export function roleHomePath(role: string | null | undefined): string {
	return ROLE_HOME_PATH[resolveUserRole(role)];
}

function isUnderPrefix(pathname: string, prefix: string): boolean {
	return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** Đoạn đầu của các trang mà cổng quản trị từng có dưới `/admin`. */
export const FORMER_CONSOLE_SEGMENTS: readonly string[] = [
	"",
	"centers",
	"feedback",
	"library",
	"maintenance",
	"teacher-ui",
	"zoom",
];

/**
 * `/admin` là khu chủ trung tâm của tài khoản `teacher`; khu đó tự xét tiếp theo
 * `membership.role`. Với mọi vai trò khác, đây là địa chỉ trước đây của cổng
 * quản trị (bookmark, `returnUrl` lưu từ trước): trang cổng quản trị còn có thì
 * giữ đường dẫn, trang chỉ có ở khu trung tâm (`/admin` tự mở `/dashboard`) thì
 * về trang đầu.
 */
function toCurrentPortalPath(pathname: string, role: AppRole): string {
	if (role === "teacher" || !isUnderPrefix(pathname, CENTER_PORTAL_PATH)) {
		return pathname;
	}
	return FORMER_CONSOLE_SEGMENTS.includes(pathname.split("/")[2] ?? "")
		? `${ROLE_HOME_PATH.admin}${pathname.slice(CENTER_PORTAL_PATH.length)}`
		: ROLE_HOME_PATH.admin;
}

export function isPathForRole(pathname: string, role: AppRole): boolean {
	return (
		isUnderPrefix(pathname, ROLE_HOME_PATH[role]) ||
		(role === "teacher" && isUnderPrefix(pathname, CENTER_PORTAL_PATH))
	);
}

const REDIRECT_SCHEME_PREFIX_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const REDIRECT_BASE_ORIGIN = "https://lms.invalid";
const PORTAL_ROLES: readonly AppRole[] = ["teacher", "student", "admin"];
const TRAVERSAL_SEGMENTS = new Set(["..", "%2e%2e", ".%2e", "%2e."]);

function hasControlCharacter(value: string): boolean {
	for (let i = 0; i < value.length; i += 1) {
		const code = value.charCodeAt(i);
		if (code <= 0x1f || code === 0x7f) return true;
	}
	return false;
}

function parseSafeRelativeReturnUrl(
	returnUrl: string | null | undefined,
): URL | null {
	if (typeof returnUrl !== "string" || returnUrl.length === 0) {
		return null;
	}
	if (hasControlCharacter(returnUrl)) {
		return null;
	}

	let candidate = returnUrl;
	for (let round = 0; round < 2; round += 1) {
		let decoded: string;
		try {
			decoded = decodeURIComponent(candidate);
		} catch {
			return null;
		}
		if (hasControlCharacter(decoded)) {
			return null;
		}
		if (decoded === candidate) {
			break;
		}
		candidate = decoded;
	}

	if (
		!candidate.startsWith("/") ||
		candidate.startsWith("//") ||
		candidate.startsWith("/\\") ||
		REDIRECT_SCHEME_PREFIX_RE.test(candidate)
	) {
		return null;
	}

	const pathEnd = candidate.search(/[?#]/);
	const rawPathname = pathEnd === -1 ? candidate : candidate.slice(0, pathEnd);
	const hasPathTraversal =
		rawPathname.includes("\\") ||
		rawPathname
			.split("/")
			.some((segment) => TRAVERSAL_SEGMENTS.has(segment.toLowerCase()));
	if (hasPathTraversal) {
		return null;
	}

	let parsed: URL;
	try {
		parsed = new URL(candidate, REDIRECT_BASE_ORIGIN);
	} catch {
		return null;
	}

	if (parsed.origin !== REDIRECT_BASE_ORIGIN) {
		return null;
	}

	return parsed;
}

export interface PostAuthRedirectResult {
	target: string;
	deniedArea: AppRole | null;
}

/**
 * Chuẩn hóa đích redirect sau đăng nhập theo role hiện tại, đồng thời xác định
 * khu vực cổng bị từ chối khi `returnUrl` thuộc một cổng hợp lệ khác (không
 * gắn cờ đối với open-redirect, URL ngoài hoặc path traversal).
 */
export function resolvePostAuthRedirectWithNotice(
	role: string | null | undefined,
	returnUrl: string | null | undefined,
): PostAuthRedirectResult {
	const resolvedRole = resolveUserRole(role);
	const fallback = ROLE_HOME_PATH[resolvedRole];
	const parsed = parseSafeRelativeReturnUrl(returnUrl);
	if (!parsed) {
		return { target: fallback, deniedArea: null };
	}

	const pathname = toCurrentPortalPath(parsed.pathname, resolvedRole);
	if (isPathForRole(pathname, resolvedRole)) {
		return {
			target: `${pathname}${parsed.search}${parsed.hash}`,
			deniedArea: null,
		};
	}

	const deniedArea =
		PORTAL_ROLES.find(
			(area) => area !== resolvedRole && isPathForRole(pathname, area),
		) ?? null;
	return { target: fallback, deniedArea };
}

/**
 * Chuẩn hóa đích redirect sau đăng nhập theo role hiện tại. Chặn open redirect
 * (scheme, protocol-relative `//`, backslash `/\`, ký tự điều khiển, URI lỗi,
 * path traversal) và chỉ chấp nhận đường dẫn thuộc namespace của role đó.
 */
export function resolvePostAuthRedirect(
	role: string | null | undefined,
	returnUrl: string | null | undefined,
): string {
	return resolvePostAuthRedirectWithNotice(role, returnUrl).target;
}

/**
 * Xác định role khi đăng ký qua domain hợp nhất dựa trên allowlist email.
 * Ưu tiên: `adminEmails` > `teacherEmails` > `"student"` (least privilege).
 */
export function resolveAllowlistRole(
	email: string | null | undefined,
	options: { adminEmails?: string[]; teacherEmails?: string[] } = {},
): AppRole {
	const normalized = (email ?? "").trim().toLowerCase();
	if (!normalized) return "student";
	if (
		(options.adminEmails ?? []).some(
			(entry) => entry.trim().toLowerCase() === normalized,
		)
	) {
		return "admin";
	}
	if (
		(options.teacherEmails ?? []).some(
			(entry) => entry.trim().toLowerCase() === normalized,
		)
	) {
		return "teacher";
	}
	return "student";
}

function matchOrigin(origin: string, known: string[]): boolean {
	const normalized = origin.trim().toLowerCase();
	return (
		normalized.length > 0 &&
		normalized !== "null" &&
		known.some((o) => o.trim().toLowerCase() === normalized)
	);
}

/**
 * App nguồn của request sign-up/session. Chỉ origin khớp CHÍNH XÁC một origin
 * đã biết mới đáng tin; origin lạ / chuỗi "null" / thiếu → rơi về oauthApp
 * (server-side stamp), cuối cùng mặc định "student" (least privilege — không
 * bao giờ default teacher với tín hiệu không tin cậy, plan #260 D3).
 */
export function resolveRequestApp(input: {
	origin: string | null | undefined;
	oauthApp?: string | null;
	studentOrigins: string[];
	teacherOrigins: string[];
	adminOrigins?: string[];
}): AppRole {
	// matchOrigin tự loại origin rỗng/"null", nên null|undefined chỉ cần về "".
	const origin = input.origin ?? "";
	if (matchOrigin(origin, input.studentOrigins)) {
		return "student";
	}
	if (matchOrigin(origin, input.teacherOrigins)) {
		return "teacher";
	}
	if (matchOrigin(origin, input.adminOrigins ?? [])) {
		return "admin";
	}
	if (
		input.oauthApp === "teacher" ||
		input.oauthApp === "student" ||
		input.oauthApp === "admin"
	) {
		return input.oauthApp;
	}
	return "student";
}

/**
 * TOS-17 (#451) / FR-selfomy-alignment-029: vocabulary vai trò thành viên tổ
 * chức (`membership.role`).
 * - `"teacher"`: giáo viên độc lập hiện có (chủ org khi tự đăng ký) — giữ quyền
 *   tài chính.
 * - `"owner"`, `"admin"`: chủ trung tâm / quản trị viên — có quyền tài chính.
 * - `"class_teacher"`: Giáo viên đứng lớp (TOS-48) — KHÔNG có quyền tài chính.
 * - `"ta"`: Trợ giảng (TOS-48) — KHÔNG có quyền tài chính.
 *
 * Allowlist nghiêm ngặt (least privilege): mọi giá trị khác (rỗng, null, lạ)
 * đều bị chặn truy cập Sổ công nợ / Doanh thu / API tài chính.
 */
export const FINANCE_ROLES = ["teacher", "owner", "admin"] as const;
export type FinanceRole = (typeof FINANCE_ROLES)[number];
export type OrgMemberRole = FinanceRole | "class_teacher" | "ta";

const FINANCE_ROLE_MAP: Record<string, true> = {
	teacher: true,
	owner: true,
	admin: true,
};

export function canAccessFinance(role: string | null | undefined): boolean {
	return typeof role === "string" && FINANCE_ROLE_MAP[role] === true;
}

/**
 * TOS-24 (#470): vai trò được nhập đề bằng AI (plan D8) — chỉ `teacher` +
 * `owner`; `ta` chỉ xem, `class_teacher`/giá trị lạ bị chặn. Allowlist
 * nghiêm ngặt least-privilege như `canAccessFinance`.
 */
export const EXAM_IMPORT_ROLES = ["teacher", "owner"] as const;

const EXAM_IMPORT_ROLE_MAP: Record<string, true> = {
	teacher: true,
	owner: true,
};

export function canImportExam(role: string | null | undefined): boolean {
	return typeof role === "string" && EXAM_IMPORT_ROLE_MAP[role] === true;
}

/**
 * TOS-33 (#481, AC-004): vai trò chấm/rà trên màn "Rà soát chấm bài AI" [7].
 * Hai allowlist RIÊNG (không copy `canImportExam` — nó chặn
 * `class_teacher`):
 * - `canPublishGrade` ("Chốt trả bài" + "Thử chấm lại AI" — hành vi tiêu
 *   Credit của tổ chức): `teacher`, `owner`, `admin`, `class_teacher`.
 *   `ta` chỉ lưu bản nháp, bị chặn publish/retry (403).
 * - `canReviewGrade` ("Lưu bản nháp" `teacher_reviewing`): các vai trên
 *   + `ta`.
 * Allowlist nghiêm ngặt least-privilege như `canAccessFinance`.
 */
export const GRADING_PUBLISH_ROLES = [
	"teacher",
	"owner",
	"admin",
	"class_teacher",
] as const;
export const GRADING_REVIEW_ROLES = [...GRADING_PUBLISH_ROLES, "ta"] as const;

const GRADING_PUBLISH_ROLE_MAP: Record<string, true> = {
	teacher: true,
	owner: true,
	admin: true,
	class_teacher: true,
};

const GRADING_REVIEW_ROLE_MAP: Record<string, true> = {
	...GRADING_PUBLISH_ROLE_MAP,
	ta: true,
};

export function canPublishGrade(role: string | null | undefined): boolean {
	return typeof role === "string" && GRADING_PUBLISH_ROLE_MAP[role] === true;
}

export function canReviewGrade(role: string | null | undefined): boolean {
	return typeof role === "string" && GRADING_REVIEW_ROLE_MAP[role] === true;
}

/**
 * `class_teacher` là vai trò duy nhất chỉ được làm việc trong các lớp được
 * phân công. Server chặn mọi route chưa khai báo phạm vi cho vai trò này; giao
 * diện dùng helper để biết khi nào phải ẩn thao tác cấp trung tâm.
 */
export const CLASS_SCOPED_ROLE = "class_teacher";

export function isClassScopedRole(role: string | null | undefined): boolean {
	return role === CLASS_SCOPED_ROLE;
}

/**
 * Vai trò được trao qua lời mời của một trung tâm. Người giữ vai trò này trong
 * một trung tâm đang hoạt động vào được app giáo viên mà không cần nằm trong
 * `TEACHER_EMAILS`.
 */
export const CENTER_STAFF_ROLES = ["owner", CLASS_SCOPED_ROLE] as const;

const CENTER_STAFF_ROLE_MAP: Record<string, true> = {
	owner: true,
	class_teacher: true,
};

export function isCenterStaffRole(role: string | null | undefined): boolean {
	return typeof role === "string" && CENTER_STAFF_ROLE_MAP[role] === true;
}

/**
 * #646: vai trò đọc/ghi Ngân hàng tài liệu và tài liệu gắn lớp — tách độc lập
 * hoàn toàn khỏi `GRADING_*` để thay đổi chính sách chấm bài không làm trôi
 * quyền học liệu:
 * - `canWriteMaterials`: sửa kho gốc của trung tâm (thư mục, thêm, sửa, xóa) —
 *   `teacher`, `owner`, `admin`.
 * - `canWriteClassMaterials`: gắn, gỡ, thêm tài liệu cho lớp và buổi học — các
 *   vai trên + `class_teacher` (server giới hạn trong lớp được phân công).
 * - `canReadMaterials`: các vai trên + `ta` (chỉ đọc/mở/chọn từ ngân hàng).
 */
export const MATERIAL_WRITE_ROLES = ["teacher", "owner", "admin"] as const;
export const CLASS_MATERIAL_WRITE_ROLES = [
	...MATERIAL_WRITE_ROLES,
	"class_teacher",
] as const;
export const MATERIAL_READ_ROLES = [
	...CLASS_MATERIAL_WRITE_ROLES,
	"ta",
] as const;

const MATERIAL_WRITE_ROLE_MAP: Record<string, true> = {
	teacher: true,
	owner: true,
	admin: true,
};

const CLASS_MATERIAL_WRITE_ROLE_MAP: Record<string, true> = {
	...MATERIAL_WRITE_ROLE_MAP,
	class_teacher: true,
};

const MATERIAL_READ_ROLE_MAP: Record<string, true> = {
	...CLASS_MATERIAL_WRITE_ROLE_MAP,
	ta: true,
};

export function canWriteMaterials(role: string | null | undefined): boolean {
	return typeof role === "string" && MATERIAL_WRITE_ROLE_MAP[role] === true;
}

export function canWriteClassMaterials(
	role: string | null | undefined,
): boolean {
	return (
		typeof role === "string" && CLASS_MATERIAL_WRITE_ROLE_MAP[role] === true
	);
}

export function canReadMaterials(role: string | null | undefined): boolean {
	return typeof role === "string" && MATERIAL_READ_ROLE_MAP[role] === true;
}

/**
 * #694: vai trò quản lý lớp ở cấp trung tâm — tạo, tạm dừng, chốt khai giảng,
 * đổi lịch gốc, ghi danh và gỡ ghi danh, thay giáo trình: `teacher`, `owner`,
 * `admin`. Khác với wrapper ở `kernel.ts` (giữ `role === undefined` cho test
 * harness), helper trong `@teacher-os/auth` luôn fail-closed.
 */
export const CLASS_STATUS_MANAGE_ROLES = ["teacher", "owner", "admin"] as const;

const CLASS_STATUS_MANAGE_ROLE_MAP: Record<string, true> = {
	teacher: true,
	owner: true,
	admin: true,
};

export function canManageClassStatus(role: string | null | undefined): boolean {
	return (
		typeof role === "string" && CLASS_STATUS_MANAGE_ROLE_MAP[role] === true
	);
}

/**
 * Vai trò xếp buổi của một lớp đã có: dời, hủy, thêm, sắp xếp buổi, điểm danh
 * và đồng bộ buổi theo giáo trình của chính lớp đó. Tách khỏi
 * `canManageClassStatus` để `class_teacher` dạy được lớp mình mà không quản lý
 * lớp; `ta` vẫn bị chặn.
 */
export const CLASS_SESSION_MANAGE_ROLES = [
	...CLASS_STATUS_MANAGE_ROLES,
	"class_teacher",
] as const;

const CLASS_SESSION_MANAGE_ROLE_MAP: Record<string, true> = {
	...CLASS_STATUS_MANAGE_ROLE_MAP,
	class_teacher: true,
};

export function canManageClassSessions(
	role: string | null | undefined,
): boolean {
	return (
		typeof role === "string" && CLASS_SESSION_MANAGE_ROLE_MAP[role] === true
	);
}

/**
 * Vai trò đọc/ghi Ngân hàng mẫu tin nhắn — tách độc lập khỏi `MATERIAL_*`
 * và `GRADING_*`:
 * - `canWriteMessageTemplates`: `teacher`, `owner`, `admin`.
 * - `canReadMessageTemplates`: các vai trên + `class_teacher`, `ta` (chỉ xem và
 *   sao chép để gửi).
 * Lưu ý: quyền xem/ghi nhóm mẫu `tuition` vẫn chịu ràng buộc riêng bởi
 * `canAccessFinance(role)` (TOS-17).
 */
export const MESSAGE_TEMPLATE_WRITE_ROLES = [
	"teacher",
	"owner",
	"admin",
] as const;
export const MESSAGE_TEMPLATE_READ_ROLES = [
	...MESSAGE_TEMPLATE_WRITE_ROLES,
	"class_teacher",
	"ta",
] as const;

const MESSAGE_TEMPLATE_WRITE_ROLE_MAP: Record<string, true> = {
	teacher: true,
	owner: true,
	admin: true,
};

const MESSAGE_TEMPLATE_READ_ROLE_MAP: Record<string, true> = {
	...MESSAGE_TEMPLATE_WRITE_ROLE_MAP,
	class_teacher: true,
	ta: true,
};

export function canReadMessageTemplates(
	role: string | null | undefined,
): boolean {
	return (
		typeof role === "string" && MESSAGE_TEMPLATE_READ_ROLE_MAP[role] === true
	);
}

export function canWriteMessageTemplates(
	role: string | null | undefined,
): boolean {
	return (
		typeof role === "string" && MESSAGE_TEMPLATE_WRITE_ROLE_MAP[role] === true
	);
}

/**
 * Quyền đọc thống kê học vụ (dạng bài đúng/sai, biểu đồ phân tích lỗi sớm):
 * mở cho toàn bộ thành viên giảng dạy trong org (`teacher`, `owner`, `admin`,
 * `class_teacher`, `ta`). Allowlist độc lập, fail-closed theo chuẩn TOS-17.
 */
export const ANALYTICS_READ_ROLES = [
	"teacher",
	"owner",
	"admin",
	"class_teacher",
	"ta",
] as const;

const ANALYTICS_READ_ROLE_MAP: Record<string, true> = {
	teacher: true,
	owner: true,
	admin: true,
	class_teacher: true,
	ta: true,
};

export function canReadAnalytics(role: string | null | undefined): boolean {
	return typeof role === "string" && ANALYTICS_READ_ROLE_MAP[role] === true;
}

/**
 * Quyền đọc và quản lý báo cáo học tập hằng tuần gửi email giáo viên (R-10).
 * Hai allowlist độc lập, fail-closed theo chuẩn TOS-17:
 * - `canManageWeeklyReports`: chỉ `owner`, `teacher`, `admin` được sửa email
 *   đích, bật/tắt cron, gửi ngay, xem lịch sử gửi và retry.
 * - `canReadWeeklyReports`: các vai trên + `ta` (chỉ xem cấu hình không kèm
 *   email đích và xem trước báo cáo học thuật). Báo cáo gộp mọi lớp của trung
 *   tâm nên `class_teacher` không đọc được.
 */
export const WEEKLY_REPORT_MANAGE_ROLES = [
	"owner",
	"teacher",
	"admin",
] as const;

export const WEEKLY_REPORT_READ_ROLES = [
	"owner",
	"teacher",
	"admin",
	"ta",
] as const;

const WEEKLY_REPORT_MANAGE_ROLE_MAP: Record<string, true> = {
	owner: true,
	teacher: true,
	admin: true,
};

const WEEKLY_REPORT_READ_ROLE_MAP: Record<string, true> = {
	owner: true,
	teacher: true,
	admin: true,
	ta: true,
};

export function canManageWeeklyReports(
	role: string | null | undefined,
): boolean {
	return (
		typeof role === "string" && WEEKLY_REPORT_MANAGE_ROLE_MAP[role] === true
	);
}

export function canReadWeeklyReports(role: string | null | undefined): boolean {
	return typeof role === "string" && WEEKLY_REPORT_READ_ROLE_MAP[role] === true;
}

/**
 * Vai trò tạo lại phòng Zoom của một buổi học. Allowlist độc lập, fail-closed:
 * chỉ `teacher`, `owner`, `admin`, `class_teacher`; `ta`, `student`, `null`,
 * `undefined`, `""` và mọi giá trị lạ đều bị chặn (`false`). Với
 * `class_teacher`, server chỉ kết thúc phòng đã ghim của buổi đó.
 */
export const ZOOM_MANAGE_ROLES = [
	"teacher",
	"owner",
	"admin",
	"class_teacher",
] as const;

const ZOOM_MANAGE_ROLE_MAP: Record<string, true> = {
	teacher: true,
	owner: true,
	admin: true,
	class_teacher: true,
};

export function canManageZoomMeetings(
	role: string | null | undefined,
): boolean {
	return typeof role === "string" && ZOOM_MANAGE_ROLE_MAP[role] === true;
}

/**
 * Vai trò được đặt lại phòng Zoom khẩn cấp ở cấp trung tâm (kết thúc các phòng
 * đang chạy rồi tạo phòng mới không gắn buổi học): `teacher`, `owner`, `admin`.
 */
export const ZOOM_POOL_RESET_ROLES = ["teacher", "owner", "admin"] as const;

const ZOOM_POOL_RESET_ROLE_MAP: Record<string, true> = {
	teacher: true,
	owner: true,
	admin: true,
};

export function canResetZoomPool(role: string | null | undefined): boolean {
	return typeof role === "string" && ZOOM_POOL_RESET_ROLE_MAP[role] === true;
}

/**
 * Vai trò được tạo và dùng token MCP: `teacher`, `owner`, `admin`. MCP làm việc
 * trên dữ liệu cả trung tâm nên `class_teacher` và `ta` bị chặn ở cả bước cấp
 * lẫn bước dùng token, kể cả token tạo trước khi đổi vai trò.
 */
export const MCP_ROLES = ["teacher", "owner", "admin"] as const;

const MCP_ROLE_MAP: Record<string, true> = {
	teacher: true,
	owner: true,
	admin: true,
};

export function canUseMcp(role: string | null | undefined): boolean {
	return typeof role === "string" && MCP_ROLE_MAP[role] === true;
}

/**
 * Vai trò quản lý kho chung của trung tâm và chọn nội dung riêng của giáo viên
 * để đưa vào kho: `teacher`, `owner`, `admin`.
 */
export const CONTENT_BANK_MANAGE_ROLES = ["teacher", "owner", "admin"] as const;

const CONTENT_BANK_MANAGE_ROLE_MAP: Record<string, true> = {
	teacher: true,
	owner: true,
	admin: true,
};

export function canManageContentBank(role: string | null | undefined): boolean {
	return (
		typeof role === "string" && CONTENT_BANK_MANAGE_ROLE_MAP[role] === true
	);
}
