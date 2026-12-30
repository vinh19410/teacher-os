import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { hashPassword } from "better-auth/crypto";
import { drizzle } from "drizzle-orm/libsql";
import { expect, test } from "vitest";
import { createAuth } from "./index";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../db/src/migrations", import.meta.url).href,
);
const ORIGIN = "http://lms.test";

test("a password removed while signing in does not leave a session behind", async () => {
	const client = createClient({ url: "file::memory:" });
	const db = drizzle(client, { schema });
	await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });
	const auth = createAuth({
		db,
		corsOrigin: [ORIGIN],
		unifiedOrigins: [ORIGIN],
		secret: "test-secret-0123456789abcdef0123456789abcdef",
		baseURL: ORIGIN,
		googleClientId: "test-dummy",
		googleClientSecret: "test-dummy",
		mailer: { send: async () => {} },
	});
	await db.insert(schema.user).values({
		id: "u",
		name: "U",
		email: "u@example.com",
		emailVerified: true,
		role: "teacher",
	});
	await db.insert(schema.account).values({
		id: "a",
		accountId: "u",
		providerId: "credential",
		userId: "u",
		password: await hashPassword("password-8chars"),
	});
	const signIn = () =>
		auth.handler(
			new Request(`${ORIGIN}/api/auth/sign-in/email`, {
				method: "POST",
				headers: { "content-type": "application/json", origin: ORIGIN },
				body: JSON.stringify({
					email: "u@example.com",
					password: "password-8chars",
				}),
			}),
		);
	expect((await signIn()).status).toBe(200);
	await db.delete(schema.session);

	// Mật khẩu bị gỡ sau khi đã kiểm đúng, ngay trước lúc phiên được ghi.
	await client.execute(
		"CREATE TRIGGER remove_password BEFORE INSERT ON session BEGIN DELETE FROM account WHERE user_id = NEW.user_id; END",
	);
	expect((await signIn()).status).toBe(401);
	expect(await db.select().from(schema.session)).toEqual([]);
});
