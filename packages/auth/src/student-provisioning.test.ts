import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test } from "vitest";
import { provisionStudentForUser } from "./student-provisioning";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../db/src/migrations", import.meta.url).href,
);
const EMAIL = "pupil@example.com";

let db: LibSQLDatabase<typeof schema>;

beforeEach(async () => {
	const client = createClient({ url: "file::memory:" });
	await client.execute("PRAGMA foreign_keys = ON;");
	db = drizzle(client, { schema });
	await migrateTestDb(db, { migrationsFolder: MIGRATIONS_DIR });
	await db.insert(schema.organization).values([
		{ id: "legacy", name: "Legacy", createdAt: new Date(1) },
		{ id: "intake", name: "Intake", createdAt: new Date(2) },
		{ id: "inviting", name: "Inviting", createdAt: new Date(3) },
	]);
	await db.insert(schema.user).values({
		id: "teacher",
		name: "Teacher",
		email: "teacher@example.com",
		emailVerified: true,
		role: "teacher",
	});
	await db.insert(schema.membership).values({
		id: "m",
		orgId: "legacy",
		userId: "teacher",
		role: "teacher",
	});
});

async function provisionedOrg(email = EMAIL): Promise<string | undefined> {
	await provisionStudentForUser(
		db,
		{ name: "Pupil", email },
		{ teacherEmails: ["teacher@example.com"] },
	);
	const rows = await db.select().from(schema.student);
	return rows.find((row) => row.email === email)?.orgId;
}

async function inviteStudent(orgId: string, createdAt: Date) {
	await db.insert(schema.studentInvitation).values({
		id: `invite-${orgId}`,
		orgId,
		email: EMAIL,
		inviterUserId: "teacher",
		createdAt,
	});
}

const addCenter = (orgId: string, isDefaultIntake: boolean) =>
	db
		.insert(schema.center)
		.values({ orgId, displayName: orgId, isDefaultIntake });

describe("where an unknown student lands", () => {
	test("with the configured teacher while no center is the default intake", async () => {
		await addCenter("intake", false);
		expect(await provisionedOrg()).toBe("legacy");
	});

	test("in the default intake once one is chosen and active", async () => {
		await addCenter("intake", true);
		expect(await provisionedOrg()).toBe("intake");
		await db.update(schema.center).set({ status: "inactive" });
		expect(await provisionedOrg("second@example.com")).toBe("legacy");
	});

	test("in the center that invited them, the newest invitation first", async () => {
		await addCenter("intake", true);
		await addCenter("inviting", false);
		await inviteStudent("legacy", new Date(10));
		await inviteStudent("inviting", new Date(20));
		expect(await provisionedOrg()).toBe("inviting");
		const invitations = await db.select().from(schema.studentInvitation);
		expect(invitations.map((row) => [row.orgId, row.status]).sort()).toEqual([
			["inviting", "accepted"],
			["legacy", "pending"],
		]);
	});

	test("in the usual place when that is one of several inviting centers", async () => {
		await addCenter("intake", true);
		await addCenter("inviting", false);
		await inviteStudent("intake", new Date(10));
		await inviteStudent("inviting", new Date(20));
		expect(await provisionedOrg()).toBe("intake");
	});

	test("nowhere new when they already have a profile", async () => {
		await addCenter("intake", true);
		await db
			.insert(schema.student)
			.values({ id: "s", orgId: "legacy", name: "Pupil", email: EMAIL });
		expect(await provisionedOrg()).toBe("legacy");
		expect(await db.select().from(schema.student)).toHaveLength(1);
	});
});
