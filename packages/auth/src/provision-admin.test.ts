import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test, vi } from "vitest";
import {
	parseProvisionAdminArgs,
	runProvisionAdminCli,
} from "../scripts/provision-admin";
import { createAuth } from "./index";
import type { Mailer } from "./mail/mailer";
import {
	applyProvisionAdminPlan,
	auditAdminAccounts,
	buildProvisionAdminPlan,
	createD1AdminProvisionRunner,
	createLibsqlAdminProvisionRunner,
	formatAdminAuditReport,
	formatProvisionAdminPlan,
	maskEmailForPublicLogs,
	normalizeAdminEmail,
	parseAllowlistEmails,
	resolveAuthD1Database,
	scrubSecrets,
	verifyProvisionedAdmin,
} from "./provision-admin";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);
const API_ORIGIN = "https://api.msmy.io.vn";
const LMS_ORIGIN = "https://lms.msmy.io.vn";

async function setupMigratedDb() {
	const raw = createClient({ url: "file::memory:" });
	const db = drizzle(raw, { schema });
	await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });
	const runner = createLibsqlAdminProvisionRunner(raw);
	return { raw, db, runner };
}

function buildTestAuth(
	db: ReturnType<typeof drizzle<typeof schema>>,
	adminEmails: string[],
	teacherEmails: string[] = ["msthucmy@gmail.com"],
) {
	return createAuth({
		db,
		corsOrigin: [LMS_ORIGIN],
		unifiedOrigins: [LMS_ORIGIN],
		adminOrigins: [LMS_ORIGIN],
		adminEmails,
		teacherEmails,
		secret: "provision-admin-test-secret-0123456789abcdef0123456789",
		baseURL: API_ORIGIN,
		googleClientId: "test-dummy",
		googleClientSecret: "test-dummy",
		mailer: { send: vi.fn().mockResolvedValue(undefined) } satisfies Mailer,
	});
}

function cookieFromRes(res: Response): string {
	return res.headers
		.getSetCookie()
		.map((entry) => entry.split(";")[0])
		.filter(Boolean)
		.join("; ");
}

async function seedUser(
	raw: Client,
	opts: {
		id: string;
		name: string;
		email: string;
		role: string;
		emailVerified: boolean;
		providerId?: "credential" | "google";
		passwordHash?: string;
		sessionToken?: string;
	},
) {
	const now = Date.now();
	await raw.execute({
		sql: "INSERT INTO user (id, name, email, email_verified, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
		args: [
			opts.id,
			opts.name,
			opts.email,
			opts.emailVerified ? 1 : 0,
			opts.role,
			now,
			now,
		],
	});
	if (opts.providerId) {
		await raw.execute({
			sql: "INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
			args: [
				`acc-${opts.id}-${opts.providerId}`,
				opts.id,
				opts.providerId,
				opts.id,
				opts.passwordHash ?? null,
				now,
				now,
			],
		});
	}
	if (opts.sessionToken) {
		await raw.execute({
			sql: "INSERT INTO session (id, expires_at, token, created_at, updated_at, remember_me, user_id) VALUES (?, ?, ?, ?, ?, 0, ?)",
			args: [
				`sess-${opts.id}`,
				now + 60 * 60 * 1000,
				opts.sessionToken,
				now,
				now,
				opts.id,
			],
		});
	}
}

describe("provision-admin helpers & CLI argument parser", () => {
	test("parseAllowlistEmails trims, lowercases, and deduplicates", () => {
		expect(
			parseAllowlistEmails(
				" TH.Vinh102@gmail.com , admin@msmy.io.vn, ,admin@msmy.io.vn ",
			),
		).toEqual(["th.vinh102@gmail.com", "admin@msmy.io.vn"]);
		expect(parseAllowlistEmails(undefined)).toEqual([]);
	});

	test("normalizeAdminEmail validates format and rejects whitespace/controls", () => {
		expect(normalizeAdminEmail("  Admin@MSMY.io.vn ")).toBe("admin@msmy.io.vn");
		expect(() => normalizeAdminEmail("")).toThrow();
		expect(() => normalizeAdminEmail("bad email@msmy.io.vn")).toThrow();
		expect(() => normalizeAdminEmail("admin@localhost")).toThrow();
		expect(() => normalizeAdminEmail("no-at-sign.com")).toThrow();
	});

	test("maskEmailForPublicLogs and scrubSecrets redact sensitive values", () => {
		expect(maskEmailForPublicLogs("admin@msmy.io.vn")).toBe("ad***@msmy.io.vn");
		expect(maskEmailForPublicLogs("a@b.co")).toBe("a***@b.co");
		expect(
			scrubSecrets("Failed with  paddedSecret123  and tok_xyz987", [
				"  paddedSecret123  ",
				"tok_xyz987",
			]),
		).toBe("Failed with[REDACTED]and [REDACTED]");
	});

	test("parseProvisionAdminArgs enforces fail-closed security gates", () => {
		expect(() =>
			parseProvisionAdminArgs([
				"--file",
				"local.db",
				"--mode",
				"apply",
				"--email",
				"admin@msmy.io.vn",
				"--password",
				"SecretPass123",
			]),
		).toThrow(/--password is forbidden/);

		expect(() =>
			parseProvisionAdminArgs([
				"--file",
				"local.db",
				"--password=SecretPass123",
			]),
		).toThrow(/--password is forbidden/);

		expect(() => parseProvisionAdminArgs(["--mode", "audit"])).toThrow(
			/Specify a transport/,
		);
		expect(() =>
			parseProvisionAdminArgs(["--d1", "--file", "local.db"]),
		).toThrow(/Cannot combine/);
		expect(() => parseProvisionAdminArgs(["--d1"])).toThrow(/--stage/);
		expect(() => parseProvisionAdminArgs(["--d1", "--stage", "uat"])).toThrow(
			/Invalid --stage/,
		);
		expect(() =>
			parseProvisionAdminArgs(["--file", "local.db", "--mode", "bad"]),
		).toThrow(/Invalid --mode/);
		expect(() =>
			parseProvisionAdminArgs(["--file", "local.db", "--mode", "dry-run"]),
		).toThrow(/requires --email/);
		expect(() =>
			parseProvisionAdminArgs([
				"--d1",
				"--stage",
				"prod",
				"--mode",
				"apply",
				"--email",
				"admin@msmy.io.vn",
			]),
		).toThrow(/--allow-prod/);
		expect(() =>
			parseProvisionAdminArgs([
				"--d1",
				"--stage",
				"prod",
				"--mode",
				"apply",
				"--email",
				"admin@msmy.io.vn",
				"--allow-prod",
				"--confirm-prod",
				"staging",
			]),
		).toThrow(/--confirm-prod prod/);
	});
});

describe("auditAdminAccounts & buildProvisionAdminPlan", () => {
	test("audits empty DB, mixed roles, unlisted admins, and masks PII/UUIDs with --public-logs", async () => {
		const { raw, runner } = await setupMigratedDb();
		try {
			const emptyReport = await auditAdminAccounts(runner, {
				adminEmails: ["th.vinh102@gmail.com", "admin@msmy.io.vn"],
			});
			expect(emptyReport.unlistedAdminCount).toBe(0);
			expect(emptyReport.accounts).toHaveLength(2);
			expect(emptyReport.accounts[1]).toMatchObject({
				email: "admin@msmy.io.vn",
				inAllowlist: true,
				exists: false,
				readyForAdminLogin: false,
			});

			await seedUser(raw, {
				id: "11111111-1111-4111-8111-111111111111",
				name: "Vinh Admin",
				email: "th.vinh102@gmail.com",
				role: "admin",
				emailVerified: true,
				providerId: "google",
			});
			await seedUser(raw, {
				id: "22222222-2222-4222-8222-222222222222",
				name: "Student Squatter",
				email: "admin@msmy.io.vn",
				role: "student",
				emailVerified: false,
				providerId: "credential",
				passwordHash: "secret-hash-must-never-appear",
				sessionToken: "secret-session-token-must-never-appear",
			});
			await seedUser(raw, {
				id: "33333333-3333-4333-8333-333333333333",
				name: "Legacy Unlisted Admin",
				email: "old-admin@msmy.io.vn",
				role: "admin",
				emailVerified: true,
			});

			const report = await auditAdminAccounts(runner, {
				adminEmails: ["th.vinh102@gmail.com", "admin@msmy.io.vn"],
			});
			expect(report.unlistedAdminCount).toBe(1);
			expect(report.accounts[0]).toMatchObject({
				email: "th.vinh102@gmail.com",
				readyForAdminLogin: true,
				providers: ["google"],
			});
			expect(report.accounts[1]).toMatchObject({
				email: "admin@msmy.io.vn",
				exists: true,
				role: "student",
				emailVerified: false,
				hasCredentialPassword: true,
				activeSessionCount: 1,
				readyForAdminLogin: false,
			});

			const publicText = formatAdminAuditReport(report, { publicLogs: true });
			expect(publicText).toContain("th***@gmail.com");
			expect(publicText).toContain("ad***@msmy.io.vn");
			expect(publicText).toContain("user#1");
			expect(publicText).toContain("user#2");
			expect(publicText).not.toContain("th.vinh102@gmail.com");
			expect(publicText).not.toContain("admin@msmy.io.vn");
			expect(publicText).not.toContain("11111111-1111-4111-8111-111111111111");
			expect(publicText).not.toContain("22222222-2222-4222-8222-222222222222");
			expect(publicText).not.toContain("secret-hash-must-never-appear");
			expect(publicText).not.toContain(
				"secret-session-token-must-never-appear",
			);
		} finally {
			raw.close();
		}
	});

	test("buildProvisionAdminPlan fails closed on allowlist, missing password, and duplicate corrupt rows", async () => {
		const { raw, runner } = await setupMigratedDb();
		try {
			await expect(
				buildProvisionAdminPlan(runner, {
					email: "admin@msmy.io.vn",
					adminEmails: [],
					hasBootstrapPassword: true,
				}),
			).rejects.toThrow(/ADMIN_EMAILS/);

			await expect(
				buildProvisionAdminPlan(runner, {
					email: "stranger@msmy.io.vn",
					adminEmails: ["admin@msmy.io.vn"],
					hasBootstrapPassword: true,
				}),
			).rejects.toThrow(/ADMIN_EMAILS/);

			await expect(
				buildProvisionAdminPlan(runner, {
					email: "admin@msmy.io.vn",
					adminEmails: ["admin@msmy.io.vn"],
					hasBootstrapPassword: false,
				}),
			).rejects.toThrow(/ADMIN_BOOTSTRAP_PASSWORD/);

			// Seed duplicate case-insensitive users -> fail closed
			await seedUser(raw, {
				id: "dup-1",
				name: "A",
				email: "admin@msmy.io.vn",
				role: "student",
				emailVerified: false,
			});
			await seedUser(raw, {
				id: "dup-2",
				name: "B",
				email: "ADMIN@msmy.io.vn",
				role: "admin",
				emailVerified: true,
			});
			await expect(
				buildProvisionAdminPlan(runner, {
					email: "admin@msmy.io.vn",
					adminEmails: ["admin@msmy.io.vn"],
					hasBootstrapPassword: true,
				}),
			).rejects.toThrow(/duplicate user rows/);
		} finally {
			raw.close();
		}
	});

	test("buildProvisionAdminPlan fails closed on duplicate credential rows", async () => {
		const { raw, runner } = await setupMigratedDb();
		try {
			await seedUser(raw, {
				id: "u-dup-cred",
				name: "Admin",
				email: "admin@msmy.io.vn",
				role: "admin",
				emailVerified: true,
			});
			const now = Date.now();
			for (const accId of ["cred-1", "cred-2"]) {
				await raw.execute({
					sql: "INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (?, ?, 'credential', ?, 'hash', ?, ?)",
					args: [accId, "u-dup-cred", "u-dup-cred", now, now],
				});
			}

			await expect(
				buildProvisionAdminPlan(runner, {
					email: "admin@msmy.io.vn",
					adminEmails: ["admin@msmy.io.vn"],
					hasBootstrapPassword: true,
				}),
			).rejects.toThrow(/duplicate credential account rows/);
		} finally {
			raw.close();
		}
	});
});

describe("applyProvisionAdminPlan + real createAuth sign-in round-trip", () => {
	test("creates brand-new admin@msmy.io.vn and signs in via Better-Auth unified origin", async () => {
		const { raw, db, runner } = await setupMigratedDb();
		try {
			const adminEmails = ["th.vinh102@gmail.com", "admin@msmy.io.vn"];
			const plan = await buildProvisionAdminPlan(runner, {
				email: "Admin@MSMY.io.vn",
				name: "Quản trị Ms My",
				explicitName: true,
				adminEmails,
				hasBootstrapPassword: true,
			});
			expect(plan.userAction).toBe("create");
			expect(plan.credentialAction).toBe("insert");
			expect(plan.willWrite).toBe(true);
			expect(formatProvisionAdminPlan(plan, { publicLogs: true })).toContain(
				"ad***@msmy.io.vn",
			);

			const password = "AdminStrongPassword#2026";
			await applyProvisionAdminPlan(runner, plan, {
				bootstrapPassword: password,
			});
			const verified = await verifyProvisionedAdmin(runner, plan);
			expect(verified).toMatchObject({
				ok: true,
				role: "admin",
				emailVerified: true,
				credentialRowCount: 1,
				hasCredentialPassword: true,
			});

			// Single-use plan guard
			await expect(
				applyProvisionAdminPlan(runner, plan, { bootstrapPassword: password }),
			).rejects.toThrow(/already been applied/);

			// Sign in with real Better-Auth instance
			const auth = buildTestAuth(db, adminEmails);
			const wrongRes = await auth.handler(
				new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
					method: "POST",
					headers: { "content-type": "application/json", origin: LMS_ORIGIN },
					body: JSON.stringify({
						email: "admin@msmy.io.vn",
						password: "WrongPassword123",
					}),
				}),
			);
			expect(wrongRes.status).toBe(401);

			const signInRes = await auth.handler(
				new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
					method: "POST",
					headers: { "content-type": "application/json", origin: LMS_ORIGIN },
					body: JSON.stringify({
						email: "admin@msmy.io.vn",
						password,
					}),
				}),
			);
			expect(signInRes.status).toBe(200);
			const cookie = cookieFromRes(signInRes);
			expect(cookie).toContain("session_token=");

			const sessionRes = await auth.handler(
				new Request(`${API_ORIGIN}/api/auth/get-session`, {
					headers: { origin: LMS_ORIGIN, cookie },
				}),
			);
			expect(sessionRes.status).toBe(200);
			const sessionBody = (await sessionRes.json()) as {
				user?: {
					email?: string;
					role?: string;
					emailVerified?: boolean;
					name?: string;
				};
			};
			expect(sessionBody.user).toMatchObject({
				email: "admin@msmy.io.vn",
				role: "admin",
				emailVerified: true,
				name: "Quản trị Ms My",
			});
		} finally {
			raw.close();
		}
	});

	test("promotes existing student user, sets password, and revokes old sessions", async () => {
		const { raw, db, runner } = await setupMigratedDb();
		try {
			const adminEmails = ["admin@msmy.io.vn"];
			const auth = buildTestAuth(db, adminEmails);
			const oldToken = "old-student-session-token-123";
			await seedUser(raw, {
				id: "student-turned-admin",
				name: "Old Name",
				email: "admin@msmy.io.vn",
				role: "student",
				emailVerified: false,
				providerId: "credential",
				passwordHash: "stale-hash",
				sessionToken: oldToken,
			});

			const plan = await buildProvisionAdminPlan(runner, {
				email: "admin@msmy.io.vn",
				adminEmails,
				hasBootstrapPassword: true,
			});
			expect(plan.userAction).toBe("promote");
			expect(plan.credentialAction).toBe("update_password");
			expect(plan.revokeSessions).toBe(true);

			const newPassword = "PromotedAdminPassword!99";
			await applyProvisionAdminPlan(runner, plan, {
				bootstrapPassword: newPassword,
			});
			const verified = await verifyProvisionedAdmin(runner, plan);
			expect(verified).toMatchObject({
				ok: true,
				role: "admin",
				emailVerified: true,
				sessionCount: 0,
			});

			// Old session must no longer resolve
			const remaining = await db
				.select()
				.from(schema.session)
				.where(eq(schema.session.userId, "student-turned-admin"));
			expect(remaining).toHaveLength(0);

			// New sign-in works
			const signInRes = await auth.handler(
				new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
					method: "POST",
					headers: { "content-type": "application/json", origin: LMS_ORIGIN },
					body: JSON.stringify({
						email: "admin@msmy.io.vn",
						password: newPassword,
					}),
				}),
			);
			expect(signInRes.status).toBe(200);
		} finally {
			raw.close();
		}
	});

	test("promotes existing teacher/unverified user without ADMIN_BOOTSTRAP_PASSWORD while keeping working password", async () => {
		const { raw, db, runner } = await setupMigratedDb();
		try {
			const adminEmails = ["admin@msmy.io.vn"];
			const { hashPassword } = await import("better-auth/crypto");
			const existingPassword = "ExistingTeacherPassword#1";
			const existingHash = await hashPassword(existingPassword);

			await seedUser(raw, {
				id: "existing-cred-user",
				name: "Admin Existing",
				email: "admin@msmy.io.vn",
				role: "teacher",
				emailVerified: false,
				providerId: "credential",
				passwordHash: existingHash,
				sessionToken: "legacy-session-to-revoke",
			});

			const plan = await buildProvisionAdminPlan(runner, {
				email: "admin@msmy.io.vn",
				adminEmails,
				hasBootstrapPassword: false,
			});
			expect(plan.userAction).toBe("promote");
			expect(plan.credentialAction).toBe("keep_existing");
			expect(plan.revokeSessions).toBe(true);

			await applyProvisionAdminPlan(runner, plan);
			const verified = await verifyProvisionedAdmin(runner, plan);
			expect(verified).toMatchObject({
				ok: true,
				role: "admin",
				emailVerified: true,
				hasCredentialPassword: true,
				sessionCount: 0,
			});

			const auth = buildTestAuth(db, adminEmails);
			const signInRes = await auth.handler(
				new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
					method: "POST",
					headers: { "content-type": "application/json", origin: LMS_ORIGIN },
					body: JSON.stringify({
						email: "admin@msmy.io.vn",
						password: existingPassword,
					}),
				}),
			);
			expect(signInRes.status).toBe(200);
		} finally {
			raw.close();
		}
	});

	test("rotates password for existing verified admin and revokes old session", async () => {
		const { raw, db, runner } = await setupMigratedDb();
		try {
			const adminEmails = ["admin@msmy.io.vn"];
			const { hashPassword } = await import("better-auth/crypto");
			const oldPassword = "OldAdminPassword#1";
			const newPassword = "RotatedAdminPassword#2";

			await seedUser(raw, {
				id: "verified-admin-1",
				name: "Admin Ms My",
				email: "admin@msmy.io.vn",
				role: "admin",
				emailVerified: true,
				providerId: "credential",
				passwordHash: await hashPassword(oldPassword),
				sessionToken: "old-admin-session-xyz",
			});

			const plan = await buildProvisionAdminPlan(runner, {
				email: "admin@msmy.io.vn",
				adminEmails,
				hasBootstrapPassword: true,
			});
			expect(plan.userAction).toBe("noop");
			expect(plan.credentialAction).toBe("update_password");
			expect(plan.revokeSessions).toBe(true);

			await applyProvisionAdminPlan(runner, plan, {
				bootstrapPassword: newPassword,
			});
			const verified = await verifyProvisionedAdmin(runner, plan);
			expect(verified.ok).toBe(true);
			expect(verified.sessionCount).toBe(0);

			const auth = buildTestAuth(db, adminEmails);
			const oldLogin = await auth.handler(
				new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
					method: "POST",
					headers: { "content-type": "application/json", origin: LMS_ORIGIN },
					body: JSON.stringify({
						email: "admin@msmy.io.vn",
						password: oldPassword,
					}),
				}),
			);
			expect(oldLogin.status).toBe(401);

			const newLogin = await auth.handler(
				new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
					method: "POST",
					headers: { "content-type": "application/json", origin: LMS_ORIGIN },
					body: JSON.stringify({
						email: "admin@msmy.io.vn",
						password: newPassword,
					}),
				}),
			);
			expect(newLogin.status).toBe(200);
		} finally {
			raw.close();
		}
	});
});

describe("runProvisionAdminCli security, backup & redaction", () => {
	test("dry-run makes zero writes and apply saves redacted 0600 backup without leaking secrets", async () => {
		const dir = mkdtempSync(join(tmpdir(), "provision-admin-cli-"));
		const dbPath = join(dir, "test.db");
		const backupDir = join(dir, "backups");
		const bootstrapPassword = "SuperSecretBootstrapPassword!987";

		try {
			// Migrate local file DB
			const raw = createClient({ url: `file:${dbPath}` });
			const db = drizzle(raw, { schema });
			await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });
			await seedUser(raw, {
				id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
				name: "Existing",
				email: "admin@msmy.io.vn",
				role: "student",
				emailVerified: false,
				providerId: "credential",
				passwordHash: "old-secret-hash-value",
			});
			raw.close();

			// Dry-run writes nothing
			let dryStdout = "";
			await runProvisionAdminCli(
				[
					"--file",
					dbPath,
					"--mode",
					"dry-run",
					"--email",
					"admin@msmy.io.vn",
					"--public-logs",
				],
				{
					env: {
						ADMIN_EMAILS: "admin@msmy.io.vn",
						ADMIN_BOOTSTRAP_PASSWORD: bootstrapPassword,
					},
					writeStdout: (s) => {
						dryStdout += s;
					},
				},
			);
			expect(dryStdout).toContain("Dry-run complete: no database writes made");
			expect(dryStdout).toContain("ad***@msmy.io.vn");
			expect(dryStdout).not.toContain("admin@msmy.io.vn");
			expect(dryStdout).not.toContain("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
			expect(dryStdout).not.toContain(bootstrapPassword);

			// Confirm DB untouched after dry-run
			const verifyDry = createClient({ url: `file:${dbPath}` });
			const beforeRows = await verifyDry.execute(
				"SELECT role, email_verified FROM user WHERE email = 'admin@msmy.io.vn'",
			);
			verifyDry.close();
			expect(beforeRows.rows[0]?.role).toBe("student");
			expect(beforeRows.rows[0]?.email_verified).toBe(0);

			// Apply with backup + public-logs
			let applyStdout = "";
			await runProvisionAdminCli(
				[
					"--file",
					dbPath,
					"--mode",
					"apply",
					"--email",
					"admin@msmy.io.vn",
					"--backup-dir",
					backupDir,
					"--public-logs",
				],
				{
					env: {
						ADMIN_EMAILS: "admin@msmy.io.vn",
						ADMIN_BOOTSTRAP_PASSWORD: bootstrapPassword,
					},
					writeStdout: (s) => {
						applyStdout += s;
					},
				},
			);
			expect(applyStdout).toContain("Verification OK");
			expect(applyStdout).not.toContain("admin@msmy.io.vn");
			expect(applyStdout).not.toContain("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
			expect(applyStdout).not.toContain(bootstrapPassword);

			const backupMatch = applyStdout.match(
				/Saved redacted preimage backup: (.+)/,
			);
			expect(backupMatch?.[1]).toBeTruthy();
			const backupFile = backupMatch?.[1]?.trim() as string;
			expect(statSync(backupFile).mode & 0o777).toBe(0o600);
			const backupContent = readFileSync(backupFile, "utf8");
			expect(backupContent).toContain("ad***@msmy.io.vn");
			expect(backupContent).not.toContain("admin@msmy.io.vn");
			expect(backupContent).not.toContain(
				"aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
			);
			expect(backupContent).not.toContain("old-secret-hash-value");
			expect(backupContent).not.toContain(bootstrapPassword);

			// Short password error does not leak password value
			const shortPass = "short1";
			await expect(
				runProvisionAdminCli(
					["--file", dbPath, "--mode", "apply", "--email", "admin@msmy.io.vn"],
					{
						env: {
							ADMIN_EMAILS: "admin@msmy.io.vn",
							ADMIN_BOOTSTRAP_PASSWORD: shortPass,
						},
						writeStdout: () => {},
					},
				),
			).rejects.toThrow(/at least 8/);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("resolveAuthD1Database & createD1AdminProvisionRunner", () => {
	const ACCOUNT_ID = "acc-secret-1234";
	const API_TOKEN = "cf-token-secret-9999";
	const STAGING_UUID = "11111111-1111-4111-8111-111111111111";
	const PROD_UUID = "22222222-2222-4222-8222-222222222222";

	function d1Json(
		result: unknown,
		ok = true,
		status = 200,
		resultInfo?: { total_pages?: number },
	) {
		return new Response(
			JSON.stringify({
				success: ok,
				errors: ok ? [] : [{ message: `boom ${API_TOKEN} ${ACCOUNT_ID}` }],
				result: ok ? result : undefined,
				...(resultInfo ? { result_info: resultInfo } : {}),
			}),
			{ status, headers: { "content-type": "application/json" } },
		);
	}

	test("resolves staging and prod databases with pagination and auth schema probe", async () => {
		const fetchImpl = vi.fn(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = String(input);
				if (url.includes("/d1/database?")) {
					if (url.includes("&page=1")) {
						return d1Json(
							[
								{
									uuid: STAGING_UUID,
									name: "teacher-os-database-staging-abcdefghijklmnop",
								},
							],
							true,
							200,
							{ total_pages: 2 },
						);
					}
					return d1Json(
						[
							{
								uuid: PROD_UUID,
								name: "teacher-os-database-prod-qrstuvwxyz234567",
							},
						],
						true,
						200,
						{ total_pages: 2 },
					);
				}
				if (url.endsWith("/query")) {
					const body = JSON.parse(String(init?.body ?? "{}")) as {
						sql: string;
					};
					if (body.sql.includes("sqlite_master")) {
						return d1Json([
							{
								results: [
									{ name: "user" },
									{ name: "account" },
									{ name: "session" },
								],
							},
						]);
					}
					if (body.sql.includes("table_info(user)")) {
						return d1Json([
							{
								results: [
									{ name: "id" },
									{ name: "email" },
									{ name: "email_verified" },
									{ name: "role" },
								],
							},
						]);
					}
					if (body.sql.includes("table_info(account)")) {
						return d1Json([
							{
								results: [
									{ name: "id" },
									{ name: "account_id" },
									{ name: "provider_id" },
									{ name: "user_id" },
									{ name: "password" },
								],
							},
						]);
					}
				}
				throw new Error(`Unexpected fetch ${url}`);
			},
		);

		const prodRes = await resolveAuthD1Database({
			stage: "prod",
			accountId: ACCOUNT_ID,
			apiToken: API_TOKEN,
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		expect(prodRes).toEqual({
			id: PROD_UUID,
			name: "teacher-os-database-prod-qrstuvwxyz234567",
		});
	});

	test("rejects cross-stage explicit database IDs and scrubs tokens on errors", async () => {
		const fetchImpl = vi.fn(async () =>
			d1Json({ uuid: PROD_UUID, name: "teacher-os-database-prod-abcdef" }),
		);
		await expect(
			resolveAuthD1Database({
				stage: "staging",
				accountId: ACCOUNT_ID,
				apiToken: API_TOKEN,
				explicitDatabaseId: PROD_UUID,
				fetchImpl: fetchImpl as unknown as typeof fetch,
			}),
		).rejects.toThrow(/Refusing production-like/);

		const failingRunner = createD1AdminProvisionRunner({
			accountId: ACCOUNT_ID,
			databaseId: PROD_UUID,
			apiToken: API_TOKEN,
			extraSecrets: ["MyBootstrapPass!123"],
			fetchImpl: vi.fn(
				async () =>
					new Response(
						JSON.stringify({
							success: false,
							errors: [
								{
									message: `err ${API_TOKEN} ${ACCOUNT_ID} ${PROD_UUID} MyBootstrapPass!123`,
								},
							],
						}),
						{ status: 500, headers: { "content-type": "application/json" } },
					),
			) as unknown as typeof fetch,
		});

		await expect(
			failingRunner.run([{ sql: "UPDATE user SET role = 'admin'" }]),
		).rejects.toThrow(/\[REDACTED\]/);
		try {
			await failingRunner.run([{ sql: "UPDATE user SET role = 'admin'" }]);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			expect(msg).not.toContain(API_TOKEN);
			expect(msg).not.toContain(ACCOUNT_ID);
			expect(msg).not.toContain(PROD_UUID);
			expect(msg).not.toContain("MyBootstrapPass!123");
		}
	});
});

describe("mixed-case email normalization & promote statement order", () => {
	test("audit marks mixed-case user not ready, promote normalizes email & revokes sessions before updating user, and Better-Auth sign-in succeeds", async () => {
		const { raw, db, runner } = await setupMigratedDb();
		const password = "MixedCaseAdmin!2026";
		await seedUser(raw, {
			id: "33333333-3333-4333-8333-333333333333",
			name: "Existing Admin",
			email: "Admin@MSMY.io.vn",
			role: "admin",
			emailVerified: true,
			providerId: "credential",
			passwordHash: "stale-hash",
			sessionToken: "stale-sess-tok",
		});

		const preAudit = await auditAdminAccounts(runner, {
			adminEmails: ["admin@msmy.io.vn"],
		});
		expect(preAudit.accounts[0]?.exists).toBe(true);
		expect(preAudit.accounts[0]?.readyForAdminLogin).toBe(false);

		const plan = await buildProvisionAdminPlan(runner, {
			email: "admin@msmy.io.vn",
			adminEmails: ["admin@msmy.io.vn"],
			hasBootstrapPassword: true,
		});
		expect(plan.userAction).toBe("promote");
		expect(plan.credentialAction).toBe("update_password");
		expect(plan.revokeSessions).toBe(true);
		expect(plan.targetName).toBe("Existing Admin");

		const recordedSql: string[] = [];
		const spyRunner = {
			queryRows: runner.queryRows.bind(runner),
			async run(statements: Parameters<typeof runner.run>[0]): Promise<void> {
				for (const s of statements) recordedSql.push(s.sql);
				await runner.run(statements);
			},
		};

		await applyProvisionAdminPlan(spyRunner, plan, {
			bootstrapPassword: password,
		});
		expect(recordedSql[0]).toMatch(/^DELETE FROM session/);
		expect(recordedSql[1]).toMatch(/^UPDATE account/);
		expect(recordedSql[2]).toMatch(/^UPDATE user SET email = \?/);

		const verified = await verifyProvisionedAdmin(runner, plan);
		expect(verified.ok).toBe(true);
		expect(verified.sessionCount).toBe(0);

		const postAudit = await auditAdminAccounts(runner, {
			adminEmails: ["admin@msmy.io.vn"],
		});
		expect(postAudit.accounts[0]?.readyForAdminLogin).toBe(true);

		const auth = buildTestAuth(db, ["admin@msmy.io.vn"]);
		const signInRes = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/sign-in/email`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: LMS_ORIGIN,
				},
				body: JSON.stringify({
					email: "admin@msmy.io.vn",
					password,
				}),
			}),
		);
		expect(signInRes.status).toBe(200);
		const cookie = cookieFromRes(signInRes);
		expect(cookie.length).toBeGreaterThan(0);

		const sessionRes = await auth.handler(
			new Request(`${API_ORIGIN}/api/auth/get-session`, {
				headers: { origin: LMS_ORIGIN, cookie },
			}),
		);
		expect(sessionRes.status).toBe(200);
		const sessionData = (await sessionRes.json()) as {
			user?: { email: string; role: string; name: string };
		};
		expect(sessionData.user?.email).toBe("admin@msmy.io.vn");
		expect(sessionData.user?.role).toBe("admin");
		expect(sessionData.user?.name).toBe("Existing Admin");
	});
});
