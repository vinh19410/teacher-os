import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, expect, test } from "vitest";
import {
	createSessionCredentialGuard,
	type GuardContext,
} from "./session-credential-guard";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../db/src/migrations", import.meta.url).href,
);

let db: ReturnType<typeof drizzle<typeof schema>>;
let guard: ReturnType<typeof createSessionCredentialGuard>;

beforeEach(async () => {
	db = drizzle(createClient({ url: "file::memory:" }), { schema });
	await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });
	guard = createSessionCredentialGuard(db);
	const past = new Date(1);
	await db.insert(schema.user).values({
		id: "u",
		name: "U",
		email: "u@example.com",
		emailVerified: true,
	});
	await db.insert(schema.account).values({
		id: "password",
		accountId: "u",
		providerId: "credential",
		userId: "u",
		password: "hash",
		createdAt: past,
		updatedAt: past,
	});
	await db.insert(schema.session).values(
		["new", "older"].map((id) => ({
			id,
			token: id,
			userId: "u",
			expiresAt: new Date(Date.now() + 60_000),
		})),
	);
});

const from = (path: string): GuardContext => ({ path, headers: new Headers() });
const check = (ctx: GuardContext | null) =>
	guard.discardIfRevoked({ id: "new", userId: "u" }, ctx);
const sessionIds = async () =>
	(await db.select({ id: schema.session.id }).from(schema.session))
		.map((row) => row.id)
		.sort();

test("keeps a session whose password is still there", async () => {
	expect(await check(from("/sign-in/email"))).toBe(false);
	expect(await sessionIds()).toEqual(["new", "older"]);
});

test.each([
	["a route that was never reviewed", from("/change-password")],
	["a request that cannot be identified", { path: "/sign-in/email" }],
	["no request at all", null],
	["Google sign-in that touched no linked account", from("/callback/:id")],
])("discards only the new session for %s", async (_label, ctx) => {
	expect(await check(ctx)).toBe(true);
	expect(await sessionIds()).toEqual(["older"]);
});
