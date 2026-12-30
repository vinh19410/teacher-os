import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { verifyPassword } from "better-auth/crypto";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { expect, it } from "vitest";
import {
	parseMode,
	runStagingTestAccounts,
	runTestInvitationLinks,
	STAGING_TEST_ACCOUNTS,
	testInvitationToken,
} from "../scripts/staging-test-accounts";
import { createLibsqlAdminProvisionRunner } from "./provision-admin";

const PASSWORD = "a-long-random-rehearsal-password";

it("creates, re-keys and disables only the fixed rehearsal accounts", async () => {
	const client = createClient({ url: "file::memory:" });
	await migrate(drizzle(client), {
		migrationsFolder: fileURLToPath(
			new URL("../../db/src/migrations", import.meta.url).href,
		),
	});
	await client.execute(
		"INSERT INTO user (id, name, email, email_verified, role, created_at, updated_at) VALUES ('real', 'Real', 'real@test.local', 1, 'teacher', 1, 1)",
	);
	await client.execute(
		"INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES ('acc', 'real', 'credential', 'real', 'keep', 1, 1)",
	);
	await client.execute(
		"INSERT INTO organization (id, name) VALUES ('org', 'Org')",
	);
	const signIn = async (userId: string) => {
		await client.execute({
			sql: "INSERT INTO session (id, token, user_id, expires_at, created_at, updated_at) VALUES (?, ?, ?, 9999999999999, 1, 1)",
			args: [`s-${userId}`, `t-${userId}`, userId],
		});
		await client.execute({
			sql: "INSERT INTO mcp_token (id, org_id, user_id, name, token_prefix, token_hash) VALUES (?, 'org', ?, 'token', 'p', ?)",
			args: [`mcp-${userId}`, userId, `h-${userId}`],
		});
	};
	/** Users that can still get in through a session or an MCP token. */
	const stillInside = async () => {
		const { rows } = await client.execute(
			"SELECT user_id FROM session UNION SELECT user_id FROM mcp_token WHERE revoked_at IS NULL",
		);
		return rows.map((row) => row.user_id);
	};
	await signIn("real");
	// Someone registered a rehearsal email before the first run.
	await client.execute(
		"INSERT INTO user (id, name, email, email_verified, role, created_at, updated_at) VALUES ('squatter', 'Squatter', 'rehearsal-owner-a@smoke.teacheros.internal', 0, 'student', 1, 1)",
	);
	await client.execute(
		"INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at) VALUES ('sq', 'sq', 'google', 'squatter', 1, 1)",
	);
	await signIn("squatter");
	const runner = createLibsqlAdminProvisionRunner(client);
	const total = STAGING_TEST_ACCOUNTS.length;

	await expect(
		runStagingTestAccounts(runner, "apply", { password: "short" }),
	).rejects.toThrow(/at least 24/);

	expect(
		await runStagingTestAccounts(runner, "apply", { password: PASSWORD }),
	).toEqual({ created: total - 1, updated: 1, disabled: 0 });
	expect(await stillInside()).toEqual(["real"]);
	const taken = await client.execute(
		"SELECT a.provider_id, u.email_verified FROM account a JOIN user u ON u.id = a.user_id WHERE u.id = 'squatter'",
	);
	expect(taken.rows.map((r) => [r.provider_id, r.email_verified])).toEqual([
		["credential", 1],
	]);
	const admin = await client.execute(
		"SELECT u.role, a.password FROM user u JOIN account a ON a.user_id = u.id WHERE u.email = 'rehearsal-admin@smoke.teacheros.internal'",
	);
	expect(admin.rows[0]?.role).toBe("admin");
	expect(
		await verifyPassword({
			hash: String(admin.rows[0]?.password),
			password: PASSWORD,
		}),
	).toBe(true);

	// A rerun keeps a role that changed during a rehearsal.
	await client.execute(
		"UPDATE user SET role = 'teacher' WHERE email = 'rehearsal-owner-a@smoke.teacheros.internal'",
	);
	expect(
		await runStagingTestAccounts(runner, "apply", { password: PASSWORD }),
	).toEqual({ created: 0, updated: total, disabled: 0 });
	const owner = await client.execute(
		"SELECT role FROM user WHERE email = 'rehearsal-owner-a@smoke.teacheros.internal'",
	);
	expect(owner.rows[0]?.role).toBe("teacher");

	await client.execute("DELETE FROM mcp_token WHERE user_id = 'squatter'");
	await signIn("squatter");
	expect(await runStagingTestAccounts(runner, "disable")).toEqual({
		created: 0,
		updated: 0,
		disabled: total,
	});
	const left = await client.execute("SELECT user_id, password FROM account");
	expect(left.rows.map((r) => [r.user_id, r.password])).toEqual([
		["real", "keep"],
	]);
	expect(await stillInside()).toEqual(["real"]);

	await client.execute(
		"UPDATE user SET role = 'student' WHERE email = 'rehearsal-admin@smoke.teacheros.internal'",
	);
	await expect(
		runStagingTestAccounts(runner, "apply", { password: PASSWORD }),
	).rejects.toThrow(/without the admin role/);
	client.close();
});

it("gives a known link only to pending invitations of the rehearsal accounts", async () => {
	const client = createClient({ url: "file::memory:" });
	await migrate(drizzle(client), {
		migrationsFolder: fileURLToPath(
			new URL("../../db/src/migrations", import.meta.url).href,
		),
	});
	await client.execute(
		"INSERT INTO organization (id, name) VALUES ('org', 'Org')",
	);
	await client.execute(
		"INSERT INTO center (org_id, display_name) VALUES ('org', 'Org')",
	);
	for (const [id, email, status] of [
		["pending", "rehearsal-owner-a@smoke.teacheros.internal", "pending"],
		["used", "rehearsal-owner-a@smoke.teacheros.internal", "accepted"],
		["revoked", "rehearsal-owner-b@smoke.teacheros.internal", "revoked"],
		["real", "real@test.local", "pending"],
	]) {
		await client.execute({
			sql: "INSERT INTO staff_invitation (id, org_id, email, role, token_hash, status, expires_at) VALUES (?, 'org', ?, 'owner', ?, ?, 9999999999999)",
			args: [id, email, `old-${id}`, status],
		});
	}
	const runner = createLibsqlAdminProvisionRunner(client);
	await expect(runTestInvitationLinks(runner, "short")).rejects.toThrow(
		/at least 24/,
	);
	expect(await runTestInvitationLinks(runner, PASSWORD)).toEqual({
		relinked: 1,
	});
	const { rows } = await client.execute(
		"SELECT id, token_hash FROM staff_invitation ORDER BY id",
	);
	const token = testInvitationToken(PASSWORD, "pending");
	// Máy chủ từ chối mã không đúng 32 byte base64url trước khi tra cứu.
	expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
	expect(rows.map((row) => [row.id, row.token_hash])).toEqual([
		["pending", createHash("sha256").update(token).digest("hex")],
		["real", "old-real"],
		["revoked", "old-revoked"],
		["used", "old-used"],
	]);
	client.close();
});

it("accepts only an explicit mode and offers no way to choose an environment", () => {
	expect(parseMode(["--mode", "apply"])).toBe("apply");
	expect(parseMode(["--mode", "invitation-links"])).toBe("invitation-links");
	for (const argv of [
		[],
		["--mode", "remove"],
		["--mode", "apply", "--stage", "prod"],
		["--stage", "prod"],
	]) {
		expect(() => parseMode(argv)).toThrow(/usage/);
	}
});
