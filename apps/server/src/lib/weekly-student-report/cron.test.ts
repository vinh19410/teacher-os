import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import type { Mailer, MailInput } from "@teacher-os/auth/mail/mailer";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Db } from "../../app";
import { runWeeklyStudentReportCron } from "./cron";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);

let db: Db;

async function seedOrgWithActiveStudent(orgId: string, ownerEmail?: string) {
	await db.insert(schema.organization).values({
		id: orgId,
		name: `Org ${orgId}`,
	});
	if (ownerEmail) {
		await db.insert(schema.user).values({
			id: `u-${orgId}`,
			name: `Owner ${orgId}`,
			email: ownerEmail,
			role: "teacher",
		});
		await db.insert(schema.membership).values({
			id: `m-${orgId}`,
			orgId,
			userId: `u-${orgId}`,
			role: "owner",
		});
	}
	await db.insert(schema.classTable).values({
		id: `cls-${orgId}`,
		orgId,
		name: "IELTS 6.0",
		status: "active",
	});
	await db.insert(schema.student).values({
		id: `stu-${orgId}`,
		orgId,
		name: "Nguyễn An",
	});
	await db.insert(schema.enrollment).values({
		id: `enr-${orgId}`,
		orgId,
		classId: `cls-${orgId}`,
		studentId: `stu-${orgId}`,
		status: "active",
	});
}

beforeEach(async () => {
	const client = createClient({ url: "file::memory:" });
	const rawDb = drizzle(client, { schema });
	await migrateTestDb(rawDb, { migrationsFolder: MIGRATIONS_DIR });
	db = rawDb as unknown as Db;
});

describe("runWeeklyStudentReportCron", () => {
	test("returns early with 0 DB queries and 0 mailer calls outside Saturday VN", async () => {
		const getMailer = vi.fn(() => undefined);
		const res = await runWeeklyStudentReportCron({
			db: {} as Db, // throws if touched
			getMailer,
			now: () => new Date("2026-12-18T11:00:00.000Z"), // Fri 18:00 VN
		});
		expect(res.isSaturday).toBe(false);
		expect(res.orgsMatched).toBe(0);
		expect(getMailer).not.toHaveBeenCalled();
	});

	test("sends once per week inside 30-min Saturday window, is idempotent on retry and hour change", async () => {
		await seedOrgWithActiveStudent("org-1", "owner@example.com");
		await db.insert(schema.weeklyStudentReportConfig).values({
			orgId: "org-1",
			enabled: true,
			recipientEmail: null, // fallback to owner@example.com
			sendHourVn: 18,
			sendMinuteVn: 0,
			deliveryMode: "digest",
		});

		const sent: MailInput[] = [];
		const mailer: Mailer = {
			send: vi.fn(async (input) => {
				sent.push(input);
			}),
		};

		// Tick 1: Sat 18:00 VN (11:00Z)
		const r1 = await runWeeklyStudentReportCron({
			db,
			getMailer: () => mailer,
			appOrigin: "https://lms.example.com/teacher",
			sendIntervalMs: 0,
			now: () => new Date("2026-12-19T11:00:00.000Z"),
		});
		expect(r1.runsSent).toBe(1);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.to).toBe("owner@example.com");
		expect(sent[0]?.idempotencyKey).toMatch(/^wsr:.+:e0:p1$/);

		// Tick 2: Sat 18:10 VN (same 30m window) -> idempotency skips
		const r2 = await runWeeklyStudentReportCron({
			db,
			getMailer: () => mailer,
			sendIntervalMs: 0,
			now: () => new Date("2026-12-19T11:10:00.000Z"),
		});
		expect(r2.runsCreated).toBe(0);
		expect(sent).toHaveLength(1);

		// Teacher changes sendHourVn to 20:00 later same Saturday -> still skipped!
		await db
			.update(schema.weeklyStudentReportConfig)
			.set({ sendHourVn: 20 })
			.where(eq(schema.weeklyStudentReportConfig.orgId, "org-1"));
		const r3 = await runWeeklyStudentReportCron({
			db,
			getMailer: () => mailer,
			sendIntervalMs: 0,
			now: () => new Date("2026-12-19T13:00:00.000Z"),
		});
		expect(r3.runsCreated).toBe(0);
		expect(sent).toHaveLength(1);

		// Outside 30m tolerance (18:30 vs 18:00) -> 0 match
		await db
			.update(schema.weeklyStudentReportConfig)
			.set({ sendHourVn: 18 })
			.where(eq(schema.weeklyStudentReportConfig.orgId, "org-1"));
		const r4 = await runWeeklyStudentReportCron({
			db,
			getMailer: () => mailer,
			sendIntervalMs: 0,
			now: () => new Date("2026-12-19T11:30:00.000Z"),
		});
		expect(r4.orgsMatched).toBe(0);
	});

	test("records skipped when missing recipient or 0 active students, and recovers stuck running runs", async () => {
		await seedOrgWithActiveStudent("org-no-mail"); // no owner email, no custom email
		await db.insert(schema.organization).values({
			id: "org-empty",
			name: "Empty Org",
		});
		await db.insert(schema.weeklyStudentReportConfig).values([
			{
				orgId: "org-no-mail",
				enabled: true,
				recipientEmail: null,
				sendHourVn: 18,
				sendMinuteVn: 0,
			},
			{
				orgId: "org-empty",
				enabled: true,
				recipientEmail: "teacher@example.com",
				sendHourVn: 18,
				sendMinuteVn: 0,
			},
		]);

		const oldTime = new Date("2026-12-19T10:30:00.000Z"); // 30 mins ago
		await db.insert(schema.weeklyStudentReportRun).values([
			{
				id: "stuck-0",
				orgId: "org-empty",
				triggerSource: "manual",
				idempotencyKey: "manual:stuck-0",
				weekStartIso: "2026-12-14",
				weekEndIso: "2026-12-19",
				periodStartAt: new Date("2026-12-13T17:00:00.000Z"),
				periodEndAt: oldTime,
				status: "running",
				batchCount: 2,
				batchesSent: 0,
				updatedAt: oldTime,
			},
			{
				id: "stuck-1",
				orgId: "org-empty",
				triggerSource: "manual",
				idempotencyKey: "manual:stuck-1",
				weekStartIso: "2026-12-14",
				weekEndIso: "2026-12-19",
				periodStartAt: new Date("2026-12-13T17:00:00.000Z"),
				periodEndAt: oldTime,
				status: "running",
				batchCount: 2,
				batchesSent: 1,
				updatedAt: oldTime,
			},
		]);

		const res = await runWeeklyStudentReportCron({
			db,
			getMailer: () => ({ send: vi.fn(async () => {}) }),
			sendIntervalMs: 0,
			now: () => new Date("2026-12-19T11:00:00.000Z"),
		});
		expect(res.stuckRecovered).toBe(2);
		expect(res.runsSkipped).toBe(2);

		const [s0] = await db
			.select()
			.from(schema.weeklyStudentReportRun)
			.where(eq(schema.weeklyStudentReportRun.id, "stuck-0"));
		const [s1] = await db
			.select()
			.from(schema.weeklyStudentReportRun)
			.where(eq(schema.weeklyStudentReportRun.id, "stuck-1"));
		expect(s0?.status).toBe("failed");
		expect(s1?.status).toBe("partial_failed");
	});

	test("isolates per-org errors and redacts secrets in lastError", async () => {
		await seedOrgWithActiveStudent("org-a", "a@example.com");
		await seedOrgWithActiveStudent("org-b", "b@example.com");
		await db.insert(schema.weeklyStudentReportConfig).values([
			{
				orgId: "org-a",
				enabled: true,
				recipientEmail: "a@example.com",
				sendHourVn: 18,
				sendMinuteVn: 0,
			},
			{
				orgId: "org-b",
				enabled: true,
				recipientEmail: "b@example.com",
				sendHourVn: 18,
				sendMinuteVn: 0,
			},
		]);

		const mailer: Mailer = {
			send: vi.fn(async (input) => {
				if (input.to === "a@example.com") {
					throw new Error("resend error Bearer re_live_secret_999");
				}
			}),
		};

		const res = await runWeeklyStudentReportCron({
			db,
			getMailer: () => mailer,
			sendIntervalMs: 0,
			now: () => new Date("2026-12-19T11:00:00.000Z"),
		});
		expect(res.runsFailed).toBe(1);
		expect(res.runsSent).toBe(1);

		const [runA] = await db
			.select()
			.from(schema.weeklyStudentReportRun)
			.where(eq(schema.weeklyStudentReportRun.orgId, "org-a"));
		expect(runA?.status).toBe("failed");
		expect(runA?.lastError).not.toContain("re_live_secret_999");
		expect(runA?.lastError).toContain("Bearer [REDACTED]");
	});

	test("stops cleanly when cron budgetMs is exhausted", async () => {
		await seedOrgWithActiveStudent("org-1", "a@example.com");
		await seedOrgWithActiveStudent("org-2", "b@example.com");
		await db.insert(schema.weeklyStudentReportConfig).values([
			{
				orgId: "org-1",
				enabled: true,
				recipientEmail: "a@example.com",
				sendHourVn: 18,
				sendMinuteVn: 0,
			},
			{
				orgId: "org-2",
				enabled: true,
				recipientEmail: "b@example.com",
				sendHourVn: 18,
				sendMinuteVn: 0,
			},
		]);

		let mono = 0;
		const mailer: Mailer = {
			send: vi.fn(async () => {
				mono += 30_000;
			}),
		};
		const res = await runWeeklyStudentReportCron({
			db,
			getMailer: () => mailer,
			sendIntervalMs: 0,
			budgetMs: 25_000,
			monotonicNow: () => mono,
			now: () => new Date("2026-12-19T11:00:00.000Z"),
		});
		expect(res.budgetExhausted).toBe(true);
		expect(res.runsCreated).toBe(1);
		expect(res.runsSent).toBe(1);
	});
});
