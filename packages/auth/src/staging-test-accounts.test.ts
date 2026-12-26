import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { verifyPassword } from "better-auth/crypto";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { expect, it } from "vitest";
import {
	parseMode,
	runStagingTestAccounts,
	STAGING_TEST_ACCOUNTS,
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
	const runner = createLibsqlAdminProvisionRunner(client);
	const total = STAGING_TEST_ACCOUNTS.length;

	await expect(
		runStagingTestAccounts(runner, "apply", { password: "short" }),
	).rejects.toThrow(/at least 24/);

	expect(
		await runStagingTestAccounts(runner, "apply", { password: PASSWORD }),
	).toEqual({ created: total, updated: 0, disabled: 0 });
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

	expect(await runStagingTestAccounts(runner, "disable")).toEqual({
		created: 0,
		updated: 0,
		disabled: total,
	});
	const left = await client.execute("SELECT user_id, password FROM account");
	expect(left.rows.map((r) => [r.user_id, r.password])).toEqual([
		["real", "keep"],
	]);
	client.close();
});

it("accepts only an explicit mode and offers no way to choose an environment", () => {
	expect(parseMode(["--mode", "apply"])).toBe("apply");
	for (const argv of [
		[],
		["--mode", "remove"],
		["--mode", "apply", "--stage", "prod"],
		["--stage", "prod"],
	]) {
		expect(() => parseMode(argv)).toThrow(/usage/);
	}
});
