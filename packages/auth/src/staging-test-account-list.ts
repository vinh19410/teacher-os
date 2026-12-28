/**
 * Các tài khoản thử cố định trên D1 staging. Tên miền nội bộ, không nhận thư.
 * Mọi công cụ diễn tập chỉ được chạm vào đúng những tài khoản này.
 */
const TEST_ACCOUNT_DOMAIN = "smoke.teacheros.internal";
const MIN_PASSWORD_LENGTH = 24;

/** Vai trò lúc tạo; tài khoản đã có thì giữ nguyên vai trò hiện tại. */
export const STAGING_TEST_ACCOUNTS = [
	{ slug: "rehearsal-admin", role: "admin" },
	{ slug: "rehearsal-teacher-a", role: "teacher" },
	{ slug: "rehearsal-teacher-b", role: "teacher" },
	{ slug: "rehearsal-teacher-c", role: "teacher" },
	{ slug: "rehearsal-owner-a", role: "student" },
	{ slug: "rehearsal-owner-b", role: "student" },
	{ slug: "rehearsal-student-a", role: "student" },
	{ slug: "rehearsal-student-b", role: "student" },
] as const;

export type TestAccountSlug = (typeof STAGING_TEST_ACCOUNTS)[number]["slug"];

export const testAccountEmail = (slug: string): string =>
	`${slug}@${TEST_ACCOUNT_DOMAIN}`;

export function requireTestAccountPassword(
	password: string | undefined,
): string {
	if (!password || password.trim().length < MIN_PASSWORD_LENGTH) {
		throw new Error(
			`STAGING_TEST_ACCOUNT_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters.`,
		);
	}
	return password;
}
