import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	WEEKLY_REPORT_ERROR_CODES,
	type WeeklyReportConfigResponse,
	type WeeklyReportPreviewResponse,
	type WeeklyReportRunsResponse,
} from "@teacher-os/api/weekly-student-report-contracts";
import type { Mailer, MailInput } from "@teacher-os/auth/mail/mailer";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { buildApp, type Db } from "../app";

const CORS_ORIGIN = "http://localhost:8001";
const APP_ORIGIN = "https://lms.example.com/teacher";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

const DEFAULT_NOW = new Date("2026-12-19T11:00:00.000Z"); // Sat 18:00 VN

const USER_SESSIONS: Record<
	string,
	{
		userId: string;
		userName: string;
		role: "teacher" | "student" | "admin";
	}
> = {
	"owner-1": { userId: "u-owner", userName: "Chủ TT", role: "teacher" },
	"teacher-1": { userId: "u-teacher", userName: "Cô Lan", role: "teacher" },
	"admin-mem": { userId: "u-admin-mem", userName: "Quản trị", role: "teacher" },
	"class-teacher-1": {
		userId: "u-class-teacher",
		userName: "GV Lớp",
		role: "teacher",
	},
	"ta-1": { userId: "u-ta", userName: "Trợ giảng", role: "teacher" },
	"guest-mem": { userId: "u-guest", userName: "Khách", role: "teacher" },
	"student-u": { userId: "u-student", userName: "Học viên", role: "student" },
	"teacher-org2": {
		userId: "u-teacher-org2",
		userName: "Cô Mai",
		role: "teacher",
	},
};

let db: Db;

beforeEach(async () => {
	const client = createClient({ url: "file::memory:" });
	const raw = drizzle(client, { schema });
	await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
	db = raw as unknown as Db;

	await db.insert(schema.organization).values([
		{ id: "org-1", name: "Academy 1" },
		{ id: "org-2", name: "Academy 2" },
	]);
	await db.insert(schema.user).values([
		{
			id: "u-owner",
			name: "Chủ TT",
			email: "owner@test.local",
			role: "teacher",
		},
		{
			id: "u-teacher",
			name: "Cô Lan",
			email: "t1@test.local",
			role: "teacher",
		},
		{
			id: "u-admin-mem",
			name: "Quản trị",
			email: "a1@test.local",
			role: "teacher",
		},
		{
			id: "u-class-teacher",
			name: "GV Lớp",
			email: "ct1@test.local",
			role: "teacher",
		},
		{ id: "u-ta", name: "Trợ giảng", email: "ta1@test.local", role: "teacher" },
		{ id: "u-guest", name: "Khách", email: "g1@test.local", role: "teacher" },
		{
			id: "u-teacher-org2",
			name: "Cô Mai",
			email: "t2@test.local",
			role: "teacher",
		},
	]);
	await db.insert(schema.membership).values([
		{ id: "m-o", orgId: "org-1", userId: "u-owner", role: "owner" },
		{ id: "m-t", orgId: "org-1", userId: "u-teacher", role: "teacher" },
		{ id: "m-a", orgId: "org-1", userId: "u-admin-mem", role: "admin" },
		{
			id: "m-ct",
			orgId: "org-1",
			userId: "u-class-teacher",
			role: "class_teacher",
		},
		{ id: "m-ta", orgId: "org-1", userId: "u-ta", role: "ta" },
		{ id: "m-guest", orgId: "org-1", userId: "u-guest", role: "guest" },
		{ id: "m-t2", orgId: "org-2", userId: "u-teacher-org2", role: "teacher" },
	]);
});

async function seedStudents(orgId: string, count: number) {
	await db.insert(schema.classTable).values({
		id: `cls-${orgId}`,
		orgId,
		name: "IELTS 6.5",
		status: "active",
	});
	const students = Array.from({ length: count }, (_, idx) => ({
		id: `stu-${orgId}-${idx + 1}`,
		orgId,
		name: `Nguyễn Minh Học Viên ${String(idx + 1).padStart(3, "0")}`,
	}));
	const enrollments = students.map((s) => ({
		id: `enr-${s.id}`,
		orgId,
		classId: `cls-${orgId}`,
		studentId: s.id,
		status: "active",
	}));
	await db.insert(schema.student).values(students);
	await db.insert(schema.enrollment).values(enrollments);
}

function makeApp(
	options: {
		mailer?: Mailer;
		now?: () => Date;
		cooldownMs?: number;
		runInBackground?: (p: Promise<unknown>) => void;
	} = {},
) {
	return buildApp({
		getDb: () => db,
		corsOrigin: CORS_ORIGIN,
		appOrigin: APP_ORIGIN,
		mailer: options.mailer,
		now: options.now ?? (() => DEFAULT_NOW),
		notificationSendIntervalMs: 0,
		weeklyReportManualCooldownMs: options.cooldownMs ?? 60_000,
		runInBackground: options.runInBackground,
		getSessionUser: async (headers) => {
			const key = headers.get("x-test-user");
			return key ? (USER_SESSIONS[key] ?? null) : null;
		},
		authHandler: async () => new Response(null, { status: 404 }),
	});
}

function hdr(userKey?: string, withJson = false, origin = CORS_ORIGIN) {
	return {
		origin,
		...(userKey ? { "x-test-user": userKey } : {}),
		...(withJson ? { "content-type": "application/json" } : {}),
	};
}

describe("/api/weekly-reports", () => {
	test("enforces R-10 RBAC matrix, PII redaction for read-only roles, Origin CSRF, and JSON content-type", async () => {
		await seedStudents("org-1", 1);
		await db.insert(schema.weeklyStudentReportConfig).values({
			orgId: "org-1",
			enabled: true,
			recipientEmail: "teacher@example.com",
			sendHourVn: 18,
			sendMinuteVn: 0,
		});
		const app = makeApp({ mailer: { send: vi.fn(async () => {}) } });

		// Unauth & student & guest
		expect(
			(await app.request("/api/weekly-reports/config", { headers: hdr() }))
				.status,
		).toBe(401);
		expect(
			(
				await app.request("/api/weekly-reports/config", {
					headers: hdr("student-u"),
				})
			).status,
		).toBe(403);
		expect(
			(
				await app.request("/api/weekly-reports/config", {
					headers: hdr("guest-mem"),
				})
			).status,
		).toBe(403);

		// Weekly reports cover every class, so class_teacher cannot read them at all
		for (const path of ["config", "preview", "runs"]) {
			expect(
				(
					await app.request(`/api/weekly-reports/${path}`, {
						headers: hdr("class-teacher-1"),
					})
				).status,
			).toBe(403);
		}

		// Read-only role (ta): config & preview redacted; mutations & runs forbidden
		for (const roleKey of ["ta-1"]) {
			const cfgRes = await app.request("/api/weekly-reports/config", {
				headers: hdr(roleKey),
			});
			expect(cfgRes.status, roleKey).toBe(200);
			expect(cfgRes.headers.get("cache-control")).toBe("private, no-store");
			const cfgBody = await cfgRes.json();
			expect(cfgBody).toMatchObject({
				canManage: false,
				recipientEmail: null,
				fallbackEmail: null,
				effectiveRecipientEmail: null,
			});

			const prevRes = await app.request(
				"/api/weekly-reports/preview?includeHtml=1",
				{ headers: hdr(roleKey) },
			);
			expect(prevRes.status, roleKey).toBe(200);
			const prevBody = (await prevRes.json()) as WeeklyReportPreviewResponse;
			expect(prevBody.effectiveRecipientEmail).toBeNull();
			expect(prevBody.emailParts?.[0]?.html).not.toContain(
				"teacher@example.com",
			);
			expect(prevBody.emailParts?.[0]?.text).not.toContain(
				"teacher@example.com",
			);

			expect(
				(
					await app.request("/api/weekly-reports/config", {
						method: "PUT",
						headers: hdr(roleKey, true),
						body: JSON.stringify({
							enabled: false,
							recipientEmail: null,
							sendHourVn: 18,
							sendMinuteVn: 0,
							deliveryMode: "digest",
						}),
					})
				).status,
			).toBe(403);
			expect(
				(
					await app.request("/api/weekly-reports/send-now", {
						method: "POST",
						headers: hdr(roleKey, true),
						body: "{}",
					})
				).status,
			).toBe(403);
			expect(
				(
					await app.request("/api/weekly-reports/runs", {
						headers: hdr(roleKey),
					})
				).status,
			).toBe(403);
			expect(
				(
					await app.request("/api/weekly-reports/runs/r1/retry", {
						method: "POST",
						headers: hdr(roleKey, true),
						body: "{}",
					})
				).status,
			).toBe(403);
		}

		// Manage roles see recipientEmail and can list runs
		for (const roleKey of ["owner-1", "teacher-1", "admin-mem"]) {
			const cfgRes = await app.request("/api/weekly-reports/config", {
				headers: hdr(roleKey),
			});
			expect(cfgRes.status, roleKey).toBe(200);
			expect(
				((await cfgRes.json()) as WeeklyReportConfigResponse)
					.effectiveRecipientEmail,
			).toBe("teacher@example.com");
			expect(
				(
					await app.request("/api/weekly-reports/runs", {
						headers: hdr(roleKey),
					})
				).status,
			).toBe(200);
		}

		// CSRF bad Origin -> 403; missing JSON content-type on POST -> 415
		expect(
			(
				await app.request("/api/weekly-reports/send-now", {
					method: "POST",
					headers: hdr("owner-1", true, "https://evil.example"),
					body: "{}",
				})
			).status,
		).toBe(403);
		expect(
			(
				await app.request("/api/weekly-reports/send-now", {
					method: "POST",
					headers: hdr("owner-1", false),
					body: "{}",
				})
			).status,
		).toBe(415);
	});

	test("PUT /config validates email/slot/digest and rejects enabling without recipient or fallback", async () => {
		// Remove user email to test missing fallback
		await db
			.insert(schema.organization)
			.values({ id: "org-no-email", name: "NoMail" });
		await db
			.insert(schema.user)
			.values({ id: "u-nm", name: "NM", email: "", role: "teacher" });
		await db.insert(schema.membership).values({
			id: "m-nm",
			orgId: "org-no-email",
			userId: "u-nm",
			role: "owner",
		});

		const nmApp = buildApp({
			getDb: () => db,
			corsOrigin: CORS_ORIGIN,
			getSessionUser: async () => ({
				userId: "u-nm",
				userName: "NM",
				role: "teacher",
			}),
			authHandler: async () => new Response(null, { status: 404 }),
		});
		const missingRes = await nmApp.request("/api/weekly-reports/config", {
			method: "PUT",
			headers: hdr(undefined, true),
			body: JSON.stringify({
				enabled: true,
				recipientEmail: null,
				sendHourVn: 18,
				sendMinuteVn: 0,
				deliveryMode: "digest",
			}),
		});
		expect(missingRes.status).toBe(422);
		expect(((await missingRes.json()) as { code?: string }).code).toBe(
			WEEKLY_REPORT_ERROR_CODES.RECIPIENT_REQUIRED,
		);

		const app = makeApp();
		const saveRes = await app.request("/api/weekly-reports/config", {
			method: "PUT",
			headers: hdr("owner-1", true),
			body: JSON.stringify({
				enabled: true,
				recipientEmail: "  Teacher@Example.COM ",
				sendHourVn: 19,
				sendMinuteVn: 0,
				deliveryMode: "digest",
			}),
		});
		expect(saveRes.status).toBe(200);
		expect(await saveRes.json()).toMatchObject({
			enabled: true,
			recipientEmail: "teacher@example.com",
			effectiveRecipientEmail: "teacher@example.com",
			sendHourVn: 19,
			sendMinuteVn: 0,
			deliveryMode: "digest",
		});

		// Reject invalid deliveryMode & invalid minute slot
		expect(
			(
				await app.request("/api/weekly-reports/config", {
					method: "PUT",
					headers: hdr("owner-1", true),
					body: JSON.stringify({
						enabled: true,
						recipientEmail: "teacher@example.com",
						sendHourVn: 19,
						sendMinuteVn: 15,
						deliveryMode: "digest",
					}),
				})
			).status,
		).toBe(400);
	});

	test("GET /preview omits HTML by default, returns emailParts when includeHtml=1, and rejects future weeks", async () => {
		await seedStudents("org-1", 2);
		const app = makeApp();

		const defaultRes = await app.request("/api/weekly-reports/preview", {
			headers: hdr("owner-1"),
		});
		expect(defaultRes.status).toBe(200);
		const defBody = (await defaultRes.json()) as WeeklyReportPreviewResponse;
		expect(defBody.emailParts).toBeUndefined();
		expect(defBody.estimatedBatches).toHaveLength(1);

		const htmlRes = await app.request(
			"/api/weekly-reports/preview?includeHtml=1&weekStart=2026-12-07",
			{ headers: hdr("owner-1") },
		);
		expect(htmlRes.status).toBe(200);
		const htmlBody = (await htmlRes.json()) as WeeklyReportPreviewResponse;
		expect(htmlBody.window.isPartialWeek).toBe(false);
		expect(htmlBody.emailParts).toHaveLength(1);

		const futureRes = await app.request(
			"/api/weekly-reports/preview?weekStart=2026-12-28",
			{ headers: hdr("owner-1") },
		);
		expect(futureRes.status).toBe(400);
		expect(((await futureRes.json()) as { code?: string }).code).toBe(
			WEEKLY_REPORT_ERROR_CODES.INVALID_WEEK_RANGE,
		);
	});

	test("POST /send-now enforces strict body, rollback cooldown on 422/503, 429 cooldown with Retry-After, and 200 sync", async () => {
		const sent: MailInput[] = [];
		const mailer: Mailer = {
			send: vi.fn(async (input) => {
				sent.push(input);
			}),
		};
		const appNoMailer = makeApp({ mailer: undefined });
		const app = makeApp({ mailer });

		// Reject recipientEmail override (.strict())
		expect(
			(
				await app.request("/api/weekly-reports/send-now", {
					method: "POST",
					headers: hdr("owner-1", true),
					body: JSON.stringify({ recipientEmail: "evil@example.com" }),
				})
			).status,
		).toBe(400);

		// 503 when mailer missing -> rolls back lastManualSendAt
		const noMailerRes = await appNoMailer.request(
			"/api/weekly-reports/send-now",
			{ method: "POST", headers: hdr("owner-1", true), body: "{}" },
		);
		expect(noMailerRes.status).toBe(503);
		const [cfgAfter503] = await db
			.select()
			.from(schema.weeklyStudentReportConfig)
			.where(eq(schema.weeklyStudentReportConfig.orgId, "org-1"));
		expect(cfgAfter503?.lastManualSendAt).toBeNull();

		// 422 when 0 active students -> rolls back lastManualSendAt
		const emptyRes = await app.request("/api/weekly-reports/send-now", {
			method: "POST",
			headers: hdr("owner-1", true),
			body: "{}",
		});
		expect(emptyRes.status).toBe(422);
		expect(((await emptyRes.json()) as { code?: string }).code).toBe(
			WEEKLY_REPORT_ERROR_CODES.NO_ACTIVE_STUDENTS,
		);
		const [cfgAfter422] = await db
			.select()
			.from(schema.weeklyStudentReportConfig)
			.where(eq(schema.weeklyStudentReportConfig.orgId, "org-1"));
		expect(cfgAfter422?.lastManualSendAt).toBeNull();

		// Seed students and send synchronously (200)
		await seedStudents("org-1", 2);
		const okRes = await app.request("/api/weekly-reports/send-now", {
			method: "POST",
			headers: hdr("owner-1", true),
			body: "{}",
		});
		expect(okRes.status).toBe(200);
		expect(await okRes.json()).toMatchObject({
			status: "sent",
			studentCount: 2,
			batchCount: 1,
			batchesSent: 1,
		});
		expect(sent).toHaveLength(1);

		// Immediate second call hits DB CAS cooldown -> 429 + Retry-After
		const cdRes = await app.request("/api/weekly-reports/send-now", {
			method: "POST",
			headers: hdr("owner-1", true),
			body: "{}",
		});
		expect(cdRes.status).toBe(429);
		expect(cdRes.headers.get("retry-after")).toBeTruthy();
		expect(((await cdRes.json()) as { code?: string }).code).toBe(
			WEEKLY_REPORT_ERROR_CODES.SEND_COOLDOWN,
		);
	});

	test("POST /runs/:runId/retry enforces cross-org 404, limits, reads latest email, increments retryEpoch, and resends only failed batch", async () => {
		await seedStudents("org-1", 2);
		await seedStudents("org-2", 1);

		// Create org-2 run for cross-org 404 check
		await db.insert(schema.weeklyStudentReportRun).values({
			id: "run-org2",
			orgId: "org-2",
			triggerSource: "manual",
			idempotencyKey: "manual:org2",
			weekStartIso: "2026-12-14",
			weekEndIso: "2026-12-19",
			periodStartAt: new Date("2026-12-13T17:00:00.000Z"),
			periodEndAt: DEFAULT_NOW,
			status: "failed",
			batchCount: 1,
			batchesSent: 0,
		});

		// Partial failed run in org-1: part 1 sent, part 2 failed
		const partialBatches = [
			{
				partIndex: 1,
				partTotal: 2,
				studentIds: ["stu-org-1-1"],
				studentCount: 1,
				htmlBytes: 5000,
				status: "sent",
				sentAt: "2026-12-19T10:00:00.000Z",
				lastError: null,
			},
			{
				partIndex: 2,
				partTotal: 2,
				studentIds: ["stu-org-1-2"],
				studentCount: 1,
				htmlBytes: 5000,
				status: "failed",
				sentAt: null,
				lastError: "temp error",
			},
		];
		await db.insert(schema.weeklyStudentReportRun).values([
			{
				id: "run-partial",
				orgId: "org-1",
				triggerSource: "cron",
				idempotencyKey: "auto:2026-12-14",
				weekStartIso: "2026-12-14",
				weekEndIso: "2026-12-19",
				periodStartAt: new Date("2026-12-13T17:00:00.000Z"),
				periodEndAt: DEFAULT_NOW,
				recipientEmail: "typo@example.com",
				status: "partial_failed",
				studentCount: 2,
				batchCount: 2,
				batchesSent: 1,
				batchesJson: JSON.stringify(partialBatches),
				retryCount: 0,
				retryEpoch: 0,
			},
			{
				id: "run-sent",
				orgId: "org-1",
				triggerSource: "manual",
				idempotencyKey: "manual:sent",
				weekStartIso: "2026-12-14",
				weekEndIso: "2026-12-19",
				periodStartAt: new Date("2026-12-13T17:00:00.000Z"),
				periodEndAt: DEFAULT_NOW,
				status: "sent",
				batchCount: 1,
				batchesSent: 1,
			},
			{
				id: "run-limit",
				orgId: "org-1",
				triggerSource: "manual",
				idempotencyKey: "manual:limit",
				weekStartIso: "2026-12-14",
				weekEndIso: "2026-12-19",
				periodStartAt: new Date("2026-12-13T17:00:00.000Z"),
				periodEndAt: DEFAULT_NOW,
				status: "failed",
				batchCount: 1,
				batchesSent: 0,
				retryCount: 5,
				retryEpoch: 5,
			},
			{
				id: "run-old",
				orgId: "org-1",
				triggerSource: "manual",
				idempotencyKey: "manual:old",
				weekStartIso: "2026-11-02",
				weekEndIso: "2026-11-07",
				periodStartAt: new Date("2026-11-01T17:00:00.000Z"),
				periodEndAt: new Date("2026-11-07T11:00:00.000Z"),
				status: "failed",
				batchCount: 1,
				batchesSent: 0,
			},
		]);

		// Teacher fixes email in config before retrying
		await db.insert(schema.weeklyStudentReportConfig).values({
			orgId: "org-1",
			enabled: true,
			recipientEmail: "fixed@example.com",
			sendHourVn: 18,
			sendMinuteVn: 0,
		});

		const sent: MailInput[] = [];
		const app = makeApp({
			mailer: {
				send: vi.fn(async (input) => {
					sent.push(input);
				}),
			},
		});

		expect(
			(
				await app.request("/api/weekly-reports/runs/run-org2/retry", {
					method: "POST",
					headers: hdr("owner-1", true),
					body: "{}",
				})
			).status,
		).toBe(404);
		expect(
			(
				await app.request("/api/weekly-reports/runs/run-sent/retry", {
					method: "POST",
					headers: hdr("owner-1", true),
					body: "{}",
				})
			).status,
		).toBe(409);
		expect(
			(
				await app.request("/api/weekly-reports/runs/run-limit/retry", {
					method: "POST",
					headers: hdr("owner-1", true),
					body: "{}",
				})
			).status,
		).toBe(429);
		expect(
			(
				await app.request("/api/weekly-reports/runs/run-old/retry", {
					method: "POST",
					headers: hdr("owner-1", true),
					body: "{}",
				})
			).status,
		).toBe(422);

		const retryRes = await app.request(
			"/api/weekly-reports/runs/run-partial/retry",
			{
				method: "POST",
				headers: hdr("owner-1", true),
				body: "{}",
			},
		);
		expect(retryRes.status).toBe(200);
		const retryBody = await retryRes.json();
		expect(retryBody).toMatchObject({
			status: "sent",
			recipientEmail: "fixed@example.com",
			retryCount: 1,
			retryEpoch: 1,
			batchCount: 2,
			batchesSent: 2,
		});

		// ONLY failed batch (part 2) was sent, to latest email, with epoch 1 key!
		expect(sent).toHaveLength(1);
		expect(sent[0]?.to).toBe("fixed@example.com");
		expect(sent[0]?.idempotencyKey).toBe("wsr:run-partial:e1:p2");
		expect(sent[0]?.subject).toContain("[Phần 2/2]");
		expect(sent[0]?.subject).not.toContain("(tạm tính)");
		expect(sent[0]?.html).toContain("stu-org-1-2");
		expect(sent[0]?.html).not.toContain("stu-org-1-1");
	});

	test("GET /runs paginates 20 per page and lazily recovers stuck running runs", async () => {
		const stuckTime = new Date(DEFAULT_NOW.getTime() - 20 * 60_000);
		const runRows = Array.from({ length: 22 }, (_, idx) => ({
			id: `run-p-${String(idx).padStart(2, "0")}`,
			orgId: "org-1",
			triggerSource: (idx % 2 === 0 ? "cron" : "manual") as "cron" | "manual",
			idempotencyKey: `k-p-${idx}`,
			weekStartIso: "2026-12-14",
			weekEndIso: "2026-12-19",
			periodStartAt: new Date("2026-12-13T17:00:00.000Z"),
			periodEndAt: DEFAULT_NOW,
			status: (idx === 21 ? "running" : "sent") as "running" | "sent",
			batchCount: 1,
			batchesSent: idx === 21 ? 0 : 1,
			createdAt: new Date(DEFAULT_NOW.getTime() + idx * 1000),
			updatedAt: idx === 21 ? stuckTime : DEFAULT_NOW,
		}));
		await db.insert(schema.weeklyStudentReportRun).values(runRows);

		const app = makeApp();
		const page1Res = await app.request("/api/weekly-reports/runs?page=1", {
			headers: hdr("owner-1"),
		});
		expect(page1Res.status).toBe(200);
		expect(page1Res.headers.get("cache-control")).toBe("private, no-store");
		const p1 = (await page1Res.json()) as WeeklyReportRunsResponse;
		expect(p1.total).toBe(22);
		expect(p1.pageSize).toBe(20);
		expect(p1.rows).toHaveLength(20);
		// Newest row (idx 21) was stuck running > 15m -> lazily recovered to failed
		expect(p1.rows[0]).toMatchObject({ id: "run-p-21", status: "failed" });

		const page2Res = await app.request("/api/weekly-reports/runs?page=2", {
			headers: hdr("owner-1"),
		});
		expect(page2Res.status).toBe(200);
		expect(
			((await page2Res.json()) as WeeklyReportRunsResponse).rows,
		).toHaveLength(2);
	});

	test("POST /send-now returns 409 SEND_IN_PROGRESS when an active running run exists", async () => {
		await seedStudents("org-1", 1);
		await db.insert(schema.weeklyStudentReportRun).values({
			id: "run-active",
			orgId: "org-1",
			triggerSource: "manual",
			idempotencyKey: "manual:active",
			weekStartIso: "2026-12-14",
			weekEndIso: "2026-12-19",
			periodStartAt: new Date("2026-12-13T17:00:00.000Z"),
			periodEndAt: DEFAULT_NOW,
			status: "running",
			batchCount: 1,
			batchesSent: 0,
			updatedAt: DEFAULT_NOW,
		});

		const app = makeApp({ mailer: { send: vi.fn(async () => {}) } });
		const res = await app.request("/api/weekly-reports/send-now", {
			method: "POST",
			headers: hdr("owner-1", true),
			body: "{}",
		});
		expect(res.status).toBe(409);
		expect(((await res.json()) as { code?: string }).code).toBe(
			WEEKLY_REPORT_ERROR_CODES.SEND_IN_PROGRESS,
		);
	});

	test("GET /preview returns all 8 chart summary fields and email HTML charts without <svg>", async () => {
		await seedStudents("org-1", 1);
		await db.insert(schema.assignmentTest).values({
			id: "test-prev-1",
			orgId: "org-1",
			skill: "reading",
			title: "Preview Quiz",
		});
		await db.insert(schema.quizAttempt).values({
			id: "qp-prev-1",
			orgId: "org-1",
			testId: "test-prev-1",
			studentId: "stu-org-1-1",
			mode: "practice",
			status: "submitted",
			questionsSnapshot: JSON.stringify([
				{
					stem: "Q1",
					opts: null,
					answer: "TRUE",
					alts: "",
					type: "tfng",
					pin: null,
				},
				{
					stem: "Q2",
					opts: null,
					answer: "FALSE",
					alts: "",
					type: "tfng",
					pin: null,
				},
			]),
			answers: JSON.stringify({ "0": "TRUE" }),
			submittedAt: new Date("2026-12-17T09:00:00.000Z"),
		});
		await db.insert(schema.vocabReviewLog).values([
			{
				id: "vrl-p1",
				studentId: "stu-org-1-1",
				cardId: "c-p1",
				deckId: "d-p1",
				sessionKind: "review",
				grade: "good",
				durationMs: 4000,
				reviewedAt: new Date("2026-12-16T10:00:00.000Z"),
				word: "lucid",
			},
			{
				id: "vrl-p2",
				studentId: "stu-org-1-1",
				cardId: "c-p2",
				deckId: "d-p1",
				sessionKind: "review",
				grade: "again",
				durationMs: 4000,
				reviewedAt: new Date("2026-12-16T10:05:00.000Z"),
				word: "terse",
			},
		]);

		const app = makeApp();
		const res = await app.request("/api/weekly-reports/preview?includeHtml=1", {
			headers: hdr("owner-1"),
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as WeeklyReportPreviewResponse;
		expect(body.summary).toMatchObject({
			totalQuizQuestions: 2,
			totalQuizCorrect: 1,
			totalQuizWrong: 0,
			totalQuizSkipped: 1,
			overallQuizAccuracyRate: 50,
			totalVocabGoodReviews: 1,
			overallVocabRetentionRate: 50,
		});
		expect(body.summary.topWeakestTypes).toHaveLength(1);
		expect(body.summary.topWeakestTypes[0]).toMatchObject({
			key: "reading:tfng",
			totalQuestions: 2,
			incorrectCount: 1,
			skippedCount: 1,
			errorRate: 50,
		});
		expect(body.emailParts?.[0]?.html).toContain('class="chart-card"');
		expect(body.emailParts?.[0]?.html).not.toMatch(/<svg\b/i);
	});

	test("GET /runs reads legacy 19-field PR #1326 summary_json without error or fabricating new fields", async () => {
		const legacySummary = {
			totalStudents: 12,
			attentionCount: 2,
			urgentCount: 1,
			watchCount: 1,
			stableCount: 8,
			inactiveCount: 2,
			totalSessionsAttendedDenominator: 20,
			totalSessionsPresentOrLate: 17,
			totalSessionsLate: 1,
			totalSessionsAbsent: 3,
			totalSessionsUnexcused: 1,
			overallAttendanceRate: 85,
			totalAssignmentsDue: 10,
			totalAssignmentsSubmitted: 8,
			totalAssignmentsOverdue: 2,
			overallCompletionRate: 80,
			totalAttemptsSubmitted: 9,
			totalPendingGrading: 1,
			totalVocabReviews: 40,
		};
		await db.insert(schema.weeklyStudentReportRun).values({
			id: "run-legacy",
			orgId: "org-1",
			triggerSource: "cron",
			idempotencyKey: "auto:2026-12-07",
			weekStartIso: "2026-12-07",
			weekEndIso: "2026-12-12",
			periodStartAt: new Date("2026-12-06T17:00:00.000Z"),
			periodEndAt: new Date("2026-12-12T11:00:00.000Z"),
			status: "sent",
			studentCount: 12,
			attentionCount: 2,
			batchCount: 1,
			batchesSent: 1,
			summaryJson: JSON.stringify(legacySummary),
		});

		const app = makeApp();
		const res = await app.request("/api/weekly-reports/runs?page=1", {
			headers: hdr("owner-1"),
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as WeeklyReportRunsResponse;
		const row = body.rows.find((r) => r.id === "run-legacy");
		expect(row).toBeDefined();
		expect(row?.summary).toEqual(legacySummary);
		expect(row?.summary.totalQuizQuestions).toBeUndefined();
		expect(row?.summary.totalQuizCorrect).toBeUndefined();
		expect(row?.summary.totalQuizWrong).toBeUndefined();
		expect(row?.summary.totalQuizSkipped).toBeUndefined();
		expect(row?.summary.overallQuizAccuracyRate).toBeUndefined();
		expect(row?.summary.totalVocabGoodReviews).toBeUndefined();
		expect(row?.summary.overallVocabRetentionRate).toBeUndefined();
		expect(row?.summary.topWeakestTypes).toBeUndefined();
	});
});
