/**
 * Tạo hoặc khóa các tài khoản thử cố định trên D1 **staging** để diễn tập luồng
 * nhiều vai trò. Email đặc quyền không tự đăng ký được bằng mật khẩu, nên
 * không có cách nào khác để có tài khoản giáo viên/quản trị thử.
 *
 * Không có tham số chọn môi trường: script chỉ phân giải D1 staging, và
 * `resolveAuthD1Database` từ chối tên D1 giống production. Chỉ chạm vào đúng
 * danh sách email bên dưới (tên miền nội bộ, không nhận thư).
 *
 *   STAGING_TEST_ACCOUNT_PASSWORD=... CLOUDFLARE_ACCOUNT_ID=... \
 *   CLOUDFLARE_API_TOKEN=... \
 *     pnpm --filter @teacher-os/auth exec tsx scripts/staging-test-accounts.ts --mode apply
 *
 * `--mode invitation-links` dành cho lời mời nhân sự: email thử không nhận được
 * thư, nên mã trong link được thay bằng mã tính từ mật khẩu thử và id lời mời.
 * Chỉ người giữ mật khẩu thử mới tính lại được; mã không bao giờ được in ra.
 */
import { createHash, createHmac, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword } from "better-auth/crypto";
import {
	type AdminProvisionSqlRunner,
	type AdminProvisionSqlStatement,
	createD1AdminProvisionRunner,
	resolveAuthD1Database,
	scrubSecrets,
} from "../src/provision-admin";

export const TEST_ACCOUNT_DOMAIN = "smoke.teacheros.internal";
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

const MODES = ["apply", "disable", "invitation-links"] as const;
export type StagingTestAccountsMode = (typeof MODES)[number];

export function parseMode(argv: readonly string[]): StagingTestAccountsMode {
	const [flag, value, ...rest] = argv;
	const mode = MODES.find((candidate) => candidate === value);
	if (flag !== "--mode" || !mode || rest.length > 0) {
		throw new Error(
			`usage: staging-test-accounts.ts --mode <${MODES.join("|")}>`,
		);
	}
	return mode;
}

function requirePassword(password: string | undefined): string {
	if (!password || password.trim().length < MIN_PASSWORD_LENGTH) {
		throw new Error(
			`STAGING_TEST_ACCOUNT_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters.`,
		);
	}
	return password;
}

/** Mã trong link mời của một tài khoản thử, cùng dạng với mã thật. */
export function testInvitationToken(
	password: string,
	invitationId: string,
): string {
	return createHmac("sha256", password)
		.update(`staff-invitation:${invitationId}`)
		.digest("base64url");
}

/** Chỉ đổi mã của lời mời đang chờ gửi tới đúng các email thử. */
export async function runTestInvitationLinks(
	runner: AdminProvisionSqlRunner,
	testPassword: string | undefined,
): Promise<{ relinked: number }> {
	const password = requirePassword(testPassword);
	let relinked = 0;
	for (const { slug } of STAGING_TEST_ACCOUNTS) {
		const pending = await runner.queryRows(
			"SELECT id FROM staff_invitation WHERE email = ? AND status = 'pending'",
			[`${slug}@${TEST_ACCOUNT_DOMAIN}`],
		);
		for (const row of pending) {
			const id = String(row.id);
			const hash = createHash("sha256")
				.update(testInvitationToken(password, id))
				.digest("hex");
			await runner.run([
				{
					sql: "UPDATE staff_invitation SET token_hash = ? WHERE id = ? AND status = 'pending'",
					args: [hash, id],
				},
			]);
			relinked += 1;
		}
	}
	return { relinked };
}

export async function runStagingTestAccounts(
	runner: AdminProvisionSqlRunner,
	mode: "apply" | "disable",
	options: {
		password?: string;
		nowMs?: number;
		hash?: (password: string) => Promise<string>;
	} = {},
): Promise<{ created: number; updated: number; disabled: number }> {
	const result = { created: 0, updated: 0, disabled: 0 };
	const password = mode === "apply" ? requirePassword(options.password) : "";
	const nowMs = options.nowMs ?? Date.now();
	const hash = options.hash ?? hashPassword;

	for (const account of STAGING_TEST_ACCOUNTS) {
		const email = `${account.slug}@${TEST_ACCOUNT_DOMAIN}`;
		const [existing] = await runner.queryRows(
			"SELECT id, role FROM user WHERE email = ?",
			[email],
		);
		if (
			mode === "apply" &&
			existing &&
			account.role === "admin" &&
			existing.role !== "admin"
		) {
			throw new Error(`${account.slug} exists without the admin role.`);
		}
		const userId = existing ? String(existing.id) : randomUUID();
		// Danh sách email này công khai, nên người khác có thể đã đăng ký trước.
		// Cả hai chế độ đều thu hồi mọi đường vào cũ. Xóa cách đăng nhập trước
		// phiên: các câu lệnh D1 chạy rời nhau, làm ngược lại thì một lần đăng
		// nhập chen giữa sẽ để sót phiên mới.
		const statements: AdminProvisionSqlStatement[] = existing
			? [
					{ sql: "DELETE FROM account WHERE user_id = ?", args: [userId] },
					{ sql: "DELETE FROM session WHERE user_id = ?", args: [userId] },
					{
						sql: "UPDATE mcp_token SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
						args: [nowMs, userId],
					},
				]
			: [];

		if (mode === "disable") {
			if (!existing) continue;
			result.disabled += 1;
		} else {
			if (existing) {
				statements.push({
					sql: "UPDATE user SET email_verified = 1, updated_at = ? WHERE id = ?",
					args: [nowMs, userId],
				});
				result.updated += 1;
			} else {
				statements.push({
					sql: "INSERT INTO user (id, name, email, email_verified, role, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)",
					args: [userId, account.slug, email, account.role, nowMs, nowMs],
				});
				result.created += 1;
			}
			statements.push({
				sql: "INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (?, ?, 'credential', ?, ?, ?, ?)",
				args: [
					randomUUID(),
					userId,
					userId,
					await hash(password),
					nowMs,
					nowMs,
				],
			});
		}
		await runner.run(statements);
	}
	return result;
}

async function main(): Promise<void> {
	const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
	const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim() ?? "";
	const password = process.env.STAGING_TEST_ACCOUNT_PASSWORD;
	try {
		const mode = parseMode(process.argv.slice(2));
		if (!accountId || !apiToken) {
			throw new Error("Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN.");
		}
		const db = await resolveAuthD1Database({
			stage: "staging",
			accountId,
			apiToken,
		});
		const runner = createD1AdminProvisionRunner({
			accountId,
			databaseId: db.id,
			apiToken,
			extraSecrets: [password],
		});
		const result =
			mode === "invitation-links"
				? await runTestInvitationLinks(runner, password)
				: await runStagingTestAccounts(runner, mode, { password });
		console.log(`[staging-test-accounts] ${mode}: ${JSON.stringify(result)}`);
	} catch (error) {
		console.error(
			scrubSecrets(error instanceof Error ? error.message : String(error), [
				accountId,
				apiToken,
				password,
			]),
		);
		process.exitCode = 1;
	}
}

if (
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	await main();
}
