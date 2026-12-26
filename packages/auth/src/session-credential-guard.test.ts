import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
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

afterEach(() => {
	vi.restoreAllMocks();
});

async function acceptInvitation() {
	await db
		.insert(schema.organization)
		.values({ id: "center-a", name: "Center A" });
	await db
		.insert(schema.center)
		.values({ orgId: "center-a", displayName: "Center A" });
	await db.insert(schema.staffInvitation).values({
		id: "invitation",
		orgId: "center-a",
		email: "u@example.com",
		role: "owner",
		tokenHash: "hash",
		status: "accepted",
		acceptedBy: "u",
		acceptanceId: "acceptance",
		acceptedAt: new Date(),
		expiresAt: new Date(Date.now() + 60_000),
	});
}

/** Mật khẩu ghi bởi một máy có đồng hồ chạy nhanh hơn. */
const writePasswordInTheFuture = () =>
	db
		.update(schema.account)
		.set({ updatedAt: new Date(Date.now() + 60_000) })
		.where(eq(schema.account.id, "password"));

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

test("accepts a password written by a machine whose clock runs ahead", async () => {
	await writePasswordInTheFuture();
	expect(await check(from("/sign-in/email"))).toBe(false);
	expect(await sessionIds()).toEqual(["new", "older"]);
});

test("discards a password sign-in when the password changed after an acceptance", async () => {
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
	await acceptInvitation();
	expect(await check(from("/sign-in/email"))).toBe(false);
	await writePasswordInTheFuture();
	expect(await check(from("/sign-in/email"))).toBe(true);
	expect(await sessionIds()).toEqual(["older"]);
	expect(warn).toHaveBeenCalledTimes(1);
	expect(warn.mock.calls[0]?.[1]).toEqual({
		route: "/sign-in/email",
		userId: "u",
	});
});
