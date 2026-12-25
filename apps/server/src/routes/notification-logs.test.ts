import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	type NotificationLogResponse,
	type NotificationResendResponse,
	notificationLogResponseSchema,
	notificationResendResponseSchema,
	studentInboxResponseSchema,
} from "@teacher-os/api/contracts";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { DrizzleQueryError, eq } from "drizzle-orm";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { type Context, Hono } from "hono";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { buildApp, type Db, type KernelCtx } from "../app";
import { deliverNotifications } from "../lib/notifications/deliver";
import {
	dailyDeadlineReminderEvent,
	sessionLinkReminderEvent,
} from "../lib/notifications/templates";
import { kernelRoutes } from "./kernel";
import { notificationLogRoutes } from "./notification-logs";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

type TestEnv = { Variables: { kernelCtx: KernelCtx } };

let db: Db;

beforeAll(async () => {
	const client = createClient({ url: "file::memory:" });
	const raw = drizzle(client, { schema });
	await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
	db = raw as unknown as Db;

	await raw
		.insert(schema.organization)
		.values([
			{ id: "org-1", name: "Academy 1" },
			{ id: "org-2", name: "Academy 2" },
		])
		.run();
	await raw
		.insert(schema.student)
		.values([
			{
				id: "st-1",
				orgId: "org-1",
				name: "Minh Tran",
				email: "minh@gmail.com",
				phone: "0901234567",
			},
			{
				id: "st-2",
				orgId: "org-1",
				name: "Hoa Nguyen",
				email: "hoa@gmail.com",
				phone: "0902234567",
			},
			{
				id: "st-x",
				orgId: "org-2",
				name: "Ky Phong",
				email: "phong@gmail.com",
				phone: "0903234567",
			},
		])
		.run();
	await raw
		.insert(schema.notificationRecord)
		.values([
			{
				id: "nt-1",
				orgId: "org-1",
				studentId: "st-1",
				eventType: "class_enrolled",
				eventGroup: "class_invite",
				idempotencyKey: "class_enrolled:st-1",
				title: "Mời vào lớp IELTS 6.5",
				body: "Bạn được mời vào lớp.",
				channels: "email,in_app",
				recipientEmail: "minh@gmail.com",
				senderName: "Cô Lan",
				replyToEmail: "lan@school.vn",
				status: "read",
				sentAt: new Date("2026-10-20T01:00:00Z"),
				readAt: new Date("2026-10-20T02:00:00Z"),
				createdAt: new Date("2026-10-20T01:00:00Z"),
			},
			{
				id: "nt-2",
				orgId: "org-1",
				studentId: "st-1",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade:task-1",
				title: "Đã trả điểm Writing Task 1",
				body: "Band 6.5.",
				channels: "in_app",
				status: "sent",
				sentAt: new Date("2026-10-21T01:00:00Z"),
				createdAt: new Date("2026-10-21T01:00:00Z"),
			},
			{
				id: "nt-3",
				orgId: "org-1",
				studentId: "st-2",
				eventType: "invoice_issued",
				eventGroup: "tuition",
				idempotencyKey: "invoice:inv-1",
				title: "Hóa đơn học phí tháng 10 (100%)",
				body: "Vui lòng thanh toán.",
				channels: "email",
				recipientEmail: "hoa@gmail.com",
				status: "queued",
				createdAt: new Date("2026-10-22T01:00:00Z"),
			},
			{
				id: "nt-4",
				orgId: "org-1",
				studentId: "st-2",
				eventType: "schedule_changed",
				eventGroup: "schedule",
				idempotencyKey: "schedule:les-1",
				title: "Đổi lịch buổi học",
				body: "Buổi học dời sang T5.",
				channels: "in_app",
				status: "failed",
				retryCount: 2,
				lastError: "SMTP timeout",
				createdAt: new Date("2026-10-23T01:00:00Z"),
			},
			{
				id: "nt-x",
				orgId: "org-2",
				studentId: "st-x",
				eventType: "class_enrolled",
				eventGroup: "class_invite",
				idempotencyKey: "class_enrolled:st-x",
				title: "Mời vào lớp org-2",
				body: ".",
				channels: "in_app",
				status: "sent",
				createdAt: new Date("2026-10-21T01:00:00Z"),
			},
		])
		.run();
});

/** App thử nghiệm: middleware đặt kernelCtx theo header x-test-org — thay
 * vai trò middleware role gate của kernel.ts (không được sửa trong phase 5). */
function buildTestApp(orgId: string) {
	const app = new Hono<TestEnv>();
	app.use("*", async (c: Context<TestEnv>, next) => {
		c.set("kernelCtx", { orgId, userId: "t-1" });
		await next();
	});
	app.route("/", notificationLogRoutes({ getDb: () => db }));
	return app;
}

async function getLog(
	orgId = "org-1",
	query = "",
): Promise<{ status: number; body: NotificationLogResponse }> {
	const res = await buildTestApp(orgId).request(`/${query}`);
	return { status: res.status, body: await res.json() };
}

describe("GET /api/notification-logs (#454)", () => {
	test("chỉ thấy thông báo của org mình (org-scoped)", async () => {
		const { status, body } = await getLog();
		expect(status).toBe(200);
		expect(body.rows.map((r) => r.id)).toEqual([
			"nt-4",
			"nt-3",
			"nt-2",
			"nt-1",
		]);
	});

	test("org khác chỉ thấy dữ liệu của org đó", async () => {
		const { body } = await getLog("org-2");
		expect(body.rows.map((r) => r.id)).toEqual(["nt-x"]);
		expect(body.total).toBe(1);
	});

	test("lọc theo event group", async () => {
		const { body } = await getLog("org-1", "?event=tuition");
		expect(body.rows.map((r) => r.id)).toEqual(["nt-3"]);
	});

	test("lọc theo status", async () => {
		const { body } = await getLog("org-1", "?status=failed");
		expect(body.rows.map((r) => r.id)).toEqual(["nt-4"]);
		expect(body.rows[0]?.lastError).toBe("SMTP timeout");
	});

	test("q tìm trên tên học viên, email và tiêu đề, không phân biệt hoa thường", async () => {
		const byName = await getLog("org-1", "?q=minh");
		expect(byName.body.rows.map((r) => r.id)).toEqual(["nt-2", "nt-1"]);
		const byEmail = await getLog("org-1", "?q=HOA@gmail");
		expect(byEmail.body.rows.map((r) => r.id)).toEqual(["nt-3"]);
		const byTitle = await getLog("org-1", "?q=hóa đơn");
		expect(byTitle.body.rows.map((r) => r.id)).toEqual(["nt-3"]);
	});

	test("q chứa % _ không thành wildcard", async () => {
		const { body } = await getLog("org-1", "?q=100%25");
		// "100%" là nghĩa đen — chỉ khớp đúng tiêu đề chứa chuỗi đó, không
		// thành wildcard khớp mọi dòng.
		expect(body.rows.map((r) => r.id)).toEqual(["nt-3"]);
		const underscore = await getLog("org-1", "?q=m_nh");
		// "m_nh" nếu _ là wildcard sẽ khớp "Minh" — phải là 0 dòng.
		expect(underscore.body.rows).toEqual([]);
	});

	test("phân trang: trang 2 đúng thứ tự created_at desc, id desc", async () => {
		const page1 = await getLog("org-1", "?page=1");
		expect(page1.body.rows.map((r) => r.id)).toEqual([
			"nt-4",
			"nt-3",
			"nt-2",
			"nt-1",
		]);
		const page2 = await getLog("org-1", "?page=2");
		expect(page2.body.rows).toEqual([]);
		// Seed 25 dòng org-1 thêm để vượt 1 trang.
	});
});

describe("GET /api/notification-logs — phân trang 20 dòng/trang", () => {
	let seedDb: Db;
	let app: Hono<TestEnv>;

	beforeAll(async () => {
		const client = createClient({ url: "file::memory:" });
		const raw = drizzle(client, { schema });
		await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
		seedDb = raw as unknown as Db;
		await raw
			.insert(schema.organization)
			.values({ id: "org-1", name: "Academy" })
			.run();
		await raw
			.insert(schema.student)
			.values({
				id: "st-1",
				orgId: "org-1",
				name: "Học viên",
				email: "",
				phone: "",
			})
			.run();
		await raw
			.insert(schema.notificationRecord)
			.values(
				Array.from({ length: 25 }, (_, i) => ({
					id: `n-${String(i).padStart(2, "0")}`,
					orgId: "org-1",
					studentId: "st-1",
					eventType: "class_enrolled",
					eventGroup: "class_invite",
					idempotencyKey: `k-${i}`,
					title: `Thông báo ${i}`,
					body: "",
					status: "queued" as const,
					createdAt: new Date(Date.UTC(2026, 9, 1, 0, 0, i)),
				})),
			)
			.run();
		const a = new Hono<TestEnv>();
		a.use("*", async (c: Context<TestEnv>, next) => {
			c.set("kernelCtx", { orgId: "org-1", userId: "t-1" });
			await next();
		});
		a.route("/", notificationLogRoutes({ getDb: () => seedDb }));
		app = a;
	});

	test("trang 1 có 20 dòng mới nhất, trang 2 có 5 dòng còn lại", async () => {
		const res1 = await app.request("/?page=1");
		const body1 = notificationLogResponseSchema.parse(await res1.json());
		expect(body1.rows).toHaveLength(20);
		expect(body1.total).toBe(25);
		expect(body1.pageSize).toBe(20);
		expect(body1.rows[0]?.id).toBe("n-24");
		const res2 = await app.request("/?page=2");
		const body2 = notificationLogResponseSchema.parse(await res2.json());
		expect(body2.rows).toHaveLength(5);
		expect(body2.rows[0]?.id).toBe("n-04");
	});

	test("counts đúng theo bộ lọc q + event và không áp status; gồm tổng 'all'", async () => {
		const res = await app.request("/?status=queued");
		const body = notificationLogResponseSchema.parse(await res.json());
		// Cả 25 dòng queued: counts.all = 25 dù status filter đã áp lên rows.
		expect(body.counts).toEqual({
			queued: 25,
			sent: 0,
			read: 0,
			failed: 0,
			all: 25,
		});

		const resQ = await app.request("/?q=thông báo 1");
		const bodyQ = notificationLogResponseSchema.parse(await resQ.json());
		// "thông báo 1" khớp n-10..n-19 và n-1 (tổng 11) — counts tính trên q.
		expect(bodyQ.counts.all).toBe(11);
		expect(bodyQ.counts.queued).toBe(11);
		expect(bodyQ.total).toBe(11);
	});

	test("query param lạ trả 400", async () => {
		const res = await app.request("/?event=khac");
		expect(res.status).toBe(400);
	});
});

describe("POST /api/notification-logs resend (#464)", () => {
	let resendDb: Db;
	let rawDb: LibSQLDatabase<typeof schema>;

	beforeEach(async () => {
		const client = createClient({ url: "file::memory:" });
		const raw = drizzle(client, { schema });
		await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
		rawDb = raw;
		resendDb = rawDb as unknown as Db;

		await rawDb
			.insert(schema.organization)
			.values([
				{ id: "org-1", name: "Academy 1" },
				{ id: "org-2", name: "Academy 2" },
			])
			.run();
		await rawDb
			.insert(schema.student)
			.values([
				{
					id: "st-1",
					orgId: "org-1",
					name: "Minh Tran",
					email: "minh@gmail.com",
					phone: "0901234567",
				},
				{
					id: "st-2",
					orgId: "org-1",
					name: "Hoa Nguyen",
					email: "hoa@gmail.com",
					phone: "0902234567",
				},
				{
					id: "st-no-email",
					orgId: "org-1",
					name: "Nam Khong Email",
					email: "   ",
					phone: "0904234567",
				},
				{
					id: "st-x",
					orgId: "org-2",
					name: "Ky Phong",
					email: "phong@gmail.com",
					phone: "0903234567",
				},
			])
			.run();
		await rawDb
			.insert(schema.notificationRecord)
			.values([
				{
					id: "nt-failed-1",
					orgId: "org-1",
					studentId: "st-1",
					eventType: "class_enrolled",
					eventGroup: "class_invite",
					idempotencyKey: "class_enrolled:st-1",
					title: "Mời vào lớp IELTS 6.5",
					body: "Bạn được mời vào lớp.",
					linkPath: "/student",
					channels: "email,in_app",
					recipientEmail: "minh.cu@wrong.vn",
					senderName: "Cô Lan",
					replyToEmail: "lan@school.vn",
					status: "failed",
					retryCount: 3,
					lastError: "E-selfomy-alignment-010: mailbox unavailable",
					createdAt: new Date("2026-10-23T01:00:00Z"),
				},
				{
					id: "nt-sent-1",
					orgId: "org-1",
					studentId: "st-1",
					eventType: "grade_returned",
					eventGroup: "assignment",
					idempotencyKey: "grade:task-1",
					title: "Đã trả điểm Writing Task 1",
					body: "Band 6.5.",
					channels: "email,in_app",
					recipientEmail: "minh@gmail.com",
					status: "sent",
					sentAt: new Date("2026-10-21T01:00:00Z"),
					createdAt: new Date("2026-10-21T01:00:00Z"),
				},
				{
					id: "nt-failed-org2",
					orgId: "org-2",
					studentId: "st-x",
					eventType: "class_enrolled",
					eventGroup: "class_invite",
					idempotencyKey: "class_enrolled:st-x",
					title: "Mời vào lớp org-2",
					body: ".",
					channels: "email,in_app",
					recipientEmail: "phong@gmail.com",
					status: "failed",
					retryCount: 3,
					lastError: "E-selfomy-alignment-010: smtp error",
					createdAt: new Date("2026-10-21T01:00:00Z"),
				},
			])
			.run();
	});

	function buildResendApp(opts?: {
		orgId?: string;
		getDb?: () => Db;
		mailer?: Mailer;
		runInBackground?: (promise: Promise<unknown>) => void;
		notificationSendIntervalMs?: number;
	}) {
		const app = new Hono<TestEnv>();
		app.use("*", async (c: Context<TestEnv>, next) => {
			c.set("kernelCtx", {
				orgId: opts?.orgId ?? "org-1",
				userId: "t-1",
				role: "owner",
			});
			await next();
		});
		app.route(
			"/",
			notificationLogRoutes({
				getDb: opts?.getDb ?? (() => resendDb),
				mailer: opts?.mailer,
				runInBackground: opts?.runInBackground,
				studentOrigin: "https://student.example.com",
				notificationRetryDelaysMs: [0, 0],
				notificationSendIntervalMs: opts?.notificationSendIntervalMs,
			}),
		);
		return app;
	}

	test("resend 1 bản ghi failed → về queued (retry_count=0, last_error=null) rồi gửi lại 1 lần, không nhân bản bản ghi hay inbox học viên", async () => {
		const sentCalls: Parameters<Mailer["send"]>[0][] = [];
		const backgroundJobs: Promise<unknown>[] = [];
		const app = buildResendApp({
			mailer: {
				async send(input) {
					sentCalls.push(input);
				},
			},
			runInBackground: (promise) => {
				backgroundJobs.push(promise);
			},
		});

		const res = await app.request("/nt-failed-1/resend", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(res.status).toBe(200);
		const body = notificationResendResponseSchema.parse(await res.json());
		expect(body).toEqual({ requeued: 1, skipped: [], remaining: 0 });

		// Trước khi background job hoàn tất (hoặc ngay tại bước reset), retryCount=0, lastError=null
		await Promise.all(backgroundJobs);
		expect(sentCalls).toHaveLength(1);
		expect(sentCalls[0]?.to).toBe("minh@gmail.com");

		const rows = await rawDb
			.select()
			.from(schema.notificationRecord)
			.where(eq(schema.notificationRecord.studentId, "st-1"));
		// Vẫn đúng 2 bản ghi ban đầu của st-1 (nt-failed-1 + nt-sent-1), không tạo thêm dòng
		expect(rows).toHaveLength(2);
		const updated = rows.find((r) => r.id === "nt-failed-1");
		expect(updated?.status).toBe("sent");
		expect(updated?.retryCount).toBe(0);
		expect(updated?.lastError).toBeNull();
		expect(updated?.recipientEmail).toBe("minh@gmail.com");

		// Inbox học viên st-1 vẫn chỉ có đúng 2 mục (1 class_enrolled + 1 grade_returned)
		const fullApp = buildApp({
			getDb: () => resendDb,
			corsOrigin: ["http://localhost:8003"],
			getSessionUser: async () => ({
				userId: "u-st-1",
				userName: "Minh Tran",
				email: "minh@gmail.com",
				emailVerified: true,
				role: "student" as const,
			}),
			authHandler: () => new Response("auth OK"),
		});
		const inboxRes = await fullApp.request("/api/student/inbox", {
			headers: { "x-student-org-id": "org-1" },
		});
		expect(inboxRes.status).toBe(200);
		const inbox = studentInboxResponseSchema.parse(await inboxRes.json());
		expect(
			inbox.items.filter((i) => i.eventType === "class_enrolled"),
		).toHaveLength(1);
	});

	test("email học viên đổi trước khi resend → mailer nhận địa chỉ mới, recipient_email cập nhật; bảo toàn read_at chuyển thẳng sang read", async () => {
		const readTime = new Date("2026-10-23T02:00:00Z");
		await rawDb
			.update(schema.student)
			.set({ email: "  minh.moi@school.edu.vn  " })
			.where(eq(schema.student.id, "st-1"))
			.run();
		await rawDb
			.update(schema.notificationRecord)
			.set({ readAt: readTime })
			.where(eq(schema.notificationRecord.id, "nt-failed-1"))
			.run();

		const sentCalls: Parameters<Mailer["send"]>[0][] = [];
		const app = buildResendApp({
			mailer: {
				async send(input) {
					sentCalls.push(input);
				},
			},
		});

		const res = await app.request("/nt-failed-1/resend", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(res.status).toBe(200);
		expect(sentCalls).toHaveLength(1);
		expect(sentCalls[0]?.to).toBe("minh.moi@school.edu.vn");

		const [updated] = await rawDb
			.select()
			.from(schema.notificationRecord)
			.where(eq(schema.notificationRecord.id, "nt-failed-1"));
		expect(updated?.recipientEmail).toBe("minh.moi@school.edu.vn");
		expect(updated?.status).toBe("read");
		expect(updated?.readAt?.toISOString()).toBe(readTime.toISOString());
	});

	test("bản ghi sent → 409; id org khác hoặc không tồn tại → 404; resend 2 lần liên tiếp → lần 2 409, mailer chỉ gọi 1 lần", async () => {
		const sentCalls: Parameters<Mailer["send"]>[0][] = [];
		const app = buildResendApp({
			mailer: {
				async send(input) {
					sentCalls.push(input);
				},
			},
		});

		const resSent = await app.request("/nt-sent-1/resend", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(resSent.status).toBe(409);
		expect(await resSent.json()).toEqual({ error: "not_failed" });

		const resOtherOrg = await app.request("/nt-failed-org2/resend", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(resOtherOrg.status).toBe(404);

		const resMissing = await app.request("/khong-ton-tai/resend", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(resMissing.status).toBe(404);

		const resFirst = await app.request("/nt-failed-1/resend", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(resFirst.status).toBe(200);

		const resSecond = await app.request("/nt-failed-1/resend", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(resSecond.status).toBe(409);
		expect(sentCalls).toHaveLength(1);
	});

	test("học viên email trống → skipped với reason no_email, giữ nguyên failed", async () => {
		await rawDb
			.insert(schema.notificationRecord)
			.values({
				id: "nt-no-email",
				orgId: "org-1",
				studentId: "st-no-email",
				eventType: "invoice_issued",
				eventGroup: "tuition",
				idempotencyKey: "invoice:no-email",
				title: "Hóa đơn học phí",
				body: ".",
				channels: "email,in_app",
				status: "failed",
				retryCount: 3,
				lastError: "E-selfomy-alignment-010: invalid recipient",
				createdAt: new Date("2026-10-24T01:00:00Z"),
			})
			.run();

		let calls = 0;
		const app = buildResendApp({
			mailer: {
				async send() {
					calls++;
				},
			},
		});

		const res = await app.request("/nt-no-email/resend", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(res.status).toBe(200);
		const body: NotificationResendResponse =
			notificationResendResponseSchema.parse(await res.json());
		expect(body).toEqual({
			requeued: 0,
			skipped: [{ id: "nt-no-email", reason: "no_email" }],
			remaining: 0,
		});
		expect(calls).toBe(0);
	});

	test("resend-failed lọc theo event + q, giới hạn 50 bản ghi, tính đúng remaining và không bị nghẽn bởi học viên thiếu email", async () => {
		// Thêm 54 bản ghi failed hợp lệ thuộc nhóm tuition (tổng 54 tuition + 1 class_invite = 55 hợp lệ)
		// và 2 bản ghi failed mới nhất của học viên không có email
		await rawDb
			.insert(schema.notificationRecord)
			.values([
				...Array.from({ length: 54 }, (_, i) => ({
					id: `nt-bulk-${String(i).padStart(2, "0")}`,
					orgId: "org-1",
					studentId: "st-2",
					eventType: "tuition_reminder" as const,
					eventGroup: "tuition" as const,
					idempotencyKey: `bulk:${i}`,
					title: `Nhắc học phí đợt ${i}`,
					body: "Vui lòng đóng học phí.",
					channels: "email,in_app",
					recipientEmail: "hoa@gmail.com",
					status: "failed" as const,
					retryCount: 3,
					lastError: "E-selfomy-alignment-010: timeout",
					createdAt: new Date(Date.UTC(2026, 9, 24, 0, 0, i)),
				})),
				{
					id: "nt-skip-1",
					orgId: "org-1",
					studentId: "st-no-email",
					eventType: "tuition_reminder" as const,
					eventGroup: "tuition" as const,
					idempotencyKey: "skip:1",
					title: "Nhắc học phí thiếu email 1",
					body: ".",
					channels: "email,in_app",
					status: "failed" as const,
					retryCount: 3,
					lastError: "E-selfomy-alignment-010: no email",
					createdAt: new Date(Date.UTC(2026, 9, 25, 1, 0, 0)),
				},
				{
					id: "nt-skip-2",
					orgId: "org-1",
					studentId: "st-no-email",
					eventType: "tuition_reminder" as const,
					eventGroup: "tuition" as const,
					idempotencyKey: "skip:2",
					title: "Nhắc học phí thiếu email 2",
					body: ".",
					channels: "email,in_app",
					status: "failed" as const,
					retryCount: 3,
					lastError: "E-selfomy-alignment-010: no email",
					createdAt: new Date(Date.UTC(2026, 9, 25, 2, 0, 0)),
				},
			])
			.run();

		const app = buildResendApp({
			mailer: {
				async send() {},
			},
		});

		// Lọc chỉ event=tuition: có 54 bản ghi hợp lệ + 2 bản ghi no_email
		const res1 = await app.request("/resend-failed", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ event: "tuition" }),
		});
		expect(res1.status).toBe(200);
		const body1 = notificationResendResponseSchema.parse(await res1.json());
		expect(body1.requeued).toBe(50);
		expect(body1.skipped).toHaveLength(2);
		expect(body1.remaining).toBe(4);

		// nt-failed-1 (eventGroup = class_invite) không bị đụng tới
		const [classInviteRow] = await rawDb
			.select()
			.from(schema.notificationRecord)
			.where(eq(schema.notificationRecord.id, "nt-failed-1"));
		expect(classInviteRow?.status).toBe("failed");

		// Lần bấm thứ 2 cho event=tuition: giải quyết nốt 4 bản ghi còn lại
		const res2 = await app.request("/resend-failed", {
			method: "POST",
			headers: { "content-type": "application/json" },
		});
		expect(res2.status).toBe(200);
		const body2 = notificationResendResponseSchema.parse(await res2.json());
		// Không truyền filter → lấy cả 4 tuition còn lại + 1 class_invite = 5
		expect(body2.requeued).toBe(5);
		expect(body2.remaining).toBe(0);
	});

	test("gửi lại vẫn lỗi → thử đủ 3 lượt rồi quay lại failed kèm E-selfomy-alignment-010", async () => {
		let attempts = 0;
		const app = buildResendApp({
			mailer: {
				async send() {
					attempts++;
					throw new Error("mailbox still full");
				},
			},
		});

		const res = await app.request("/nt-failed-1/resend", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(res.status).toBe(200);
		expect(attempts).toBe(3);

		const [row] = await rawDb
			.select()
			.from(schema.notificationRecord)
			.where(eq(schema.notificationRecord.id, "nt-failed-1"));
		expect(row?.status).toBe("failed");
		expect(row?.retryCount).toBe(3);
		expect(row?.lastError).toBe("E-selfomy-alignment-010: mailbox still full");
	});

	test("request qua kernelRoutes thiếu Origin hợp lệ → 403; thiếu Content-Type application/json → 415", async () => {
		const kApp = new Hono<TestEnv>();
		kApp.use("*", async (c, next) => {
			c.set("kernelCtx", { orgId: "org-1", userId: "t-1", role: "owner" });
			await next();
		});
		kApp.route(
			"/api",
			kernelRoutes({
				getDb: () => resendDb,
				corsOrigins: ["http://localhost:5173"],
			}),
		);

		const noOriginRes = await kApp.request(
			"/api/notification-logs/nt-failed-1/resend",
			{
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
			},
		);
		expect(noOriginRes.status).toBe(403);

		const noContentTypeRes = await kApp.request(
			"/api/notification-logs/nt-failed-1/resend",
			{
				method: "POST",
				headers: { Origin: "http://localhost:5173" },
			},
		);
		expect(noContentTypeRes.status).toBe(415);
	});

	test("daily_deadline_reminder failed hiện ở GET /notification-logs và resend giữ nguyên channels=email cùng HTML digest có link từng bài", async () => {
		const event = dailyDeadlineReminderEvent({
			studentId: "st-1",
			studentName: "Minh Tran",
			dateISO: "2026-11-24",
			homework: [
				{
					assignmentId: "asg-hw-1",
					title: "Writing Task 2",
					className: "IELTS 6.5",
					dueTimeLabel: "21:00",
				},
			],
			selfStudy: [
				{
					assignmentId: "asg-ss-1",
					title: "Reading Day 5",
					className: "IELTS 6.5",
					dueTimeLabel: "17:00",
					opensAtLabel: "08:00",
				},
			],
			studentOrigin: "https://student.example.com",
		});

		await rawDb
			.insert(schema.notificationRecord)
			.values({
				id: "nt-daily-failed",
				orgId: "org-1",
				studentId: "st-1",
				eventType: event.eventType,
				eventGroup: "assignment",
				idempotencyKey: event.idempotencyKey,
				title: event.title,
				body: event.body,
				htmlBody: event.htmlBody ?? null,
				textBody: event.textBody ?? null,
				linkPath: event.linkPath,
				refType: event.refType,
				refId: event.refId,
				channels: "email",
				recipientEmail: "minh@gmail.com",
				senderName: "Academy 1",
				replyToEmail: "teacher@academy1.vn",
				status: "failed",
				retryCount: 3,
				lastError: "E-selfomy-alignment-010: temporary smtp error",
				createdAt: new Date("2026-11-24T00:00:00Z"),
			})
			.run();

		const sentCalls: Parameters<Mailer["send"]>[0][] = [];
		const app = buildResendApp({
			mailer: {
				async send(input) {
					sentCalls.push(input);
				},
			},
		});

		const listRes = await app.request("/?event=assignment&status=failed");
		expect(listRes.status).toBe(200);
		const listBody = notificationLogResponseSchema.parse(await listRes.json());
		const listed = listBody.rows.find((r) => r.id === "nt-daily-failed");
		expect(listed).toBeDefined();
		expect(listed?.eventType).toBe("daily_deadline_reminder");
		expect(listed?.channels).toBe("email");
		expect("htmlBody" in (listed ?? {})).toBe(false);
		expect("textBody" in (listed ?? {})).toBe(false);

		const resendRes = await app.request("/nt-daily-failed/resend", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(resendRes.status).toBe(200);
		expect(
			notificationResendResponseSchema.parse(await resendRes.json()),
		).toEqual({
			requeued: 1,
			skipped: [],
			remaining: 0,
		});

		expect(sentCalls).toHaveLength(1);
		expect(sentCalls[0]?.to).toBe("minh@gmail.com");
		expect(sentCalls[0]?.html).toContain("Bài tập về nhà (1)");
		expect(sentCalls[0]?.html).toContain("Self Study Plan (1)");
		expect(sentCalls[0]?.html).toContain(
			"https://student.example.com/learn/quizzes/asg-hw-1",
		);
		expect(sentCalls[0]?.html).toContain(
			"https://student.example.com/learn/quizzes/asg-ss-1",
		);
		expect(sentCalls[0]?.html).toContain("mở lúc 08:00");
		expect(sentCalls[0]?.html).toContain(
			"https://student.example.com/assignments",
		);

		const [updated] = await rawDb
			.select()
			.from(schema.notificationRecord)
			.where(eq(schema.notificationRecord.id, "nt-daily-failed"));
		expect(updated?.status).toBe("sent");
		expect(updated?.channels).toBe("email");
		expect(updated?.retryCount).toBe(0);
		expect(updated?.lastError).toBeNull();
	});

	test("session_link_reminder failed hiện ở GET /notification-logs và resend giữ nguyên channels=email cùng link Zoom", async () => {
		const event = sessionLinkReminderEvent({
			classId: "cls-1",
			className: "IELTS Speaking 7.0",
			dateISO: "2026-11-28",
			time: "19:00",
			dur: 90,
			joinUrl: "https://zoom.us/j/555666777",
			studentId: "st-1",
			studentName: "Minh Tran",
			studentOrigin: "https://student.example.com",
		});

		await rawDb
			.insert(schema.notificationRecord)
			.values({
				id: "nt-session-link-failed",
				orgId: "org-1",
				studentId: "st-1",
				eventType: event.eventType,
				eventGroup: "schedule",
				idempotencyKey: event.idempotencyKey,
				title: event.title,
				body: event.body,
				htmlBody: event.htmlBody ?? null,
				textBody: event.textBody ?? null,
				linkPath: event.linkPath,
				refType: event.refType,
				refId: event.refId,
				channels: "email",
				recipientEmail: "minh@gmail.com",
				senderName: "Academy 1",
				replyToEmail: "teacher@academy1.vn",
				status: "failed",
				retryCount: 3,
				lastError: "E-selfomy-alignment-010: temporary smtp error",
				createdAt: new Date("2026-11-28T10:00:00Z"),
			})
			.run();

		const sentCalls: Parameters<Mailer["send"]>[0][] = [];
		const app = buildResendApp({
			mailer: {
				async send(input) {
					sentCalls.push(input);
				},
			},
		});

		const listRes = await app.request("/?event=schedule&status=failed");
		expect(listRes.status).toBe(200);
		const listBody = notificationLogResponseSchema.parse(await listRes.json());
		const listed = listBody.rows.find((r) => r.id === "nt-session-link-failed");
		expect(listed?.eventType).toBe("session_link_reminder");
		expect(listed?.channels).toBe("email");

		const resendRes = await app.request("/nt-session-link-failed/resend", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(resendRes.status).toBe(200);
		expect(sentCalls).toHaveLength(1);
		expect(sentCalls[0]?.html).toContain("https://zoom.us/j/555666777");
		expect(sentCalls[0]?.html).toContain(
			"https://student.example.com/classes/cls-1/sessions/2026-11-28",
		);
	});

	function createFake409ResendMailer(
		shouldFail: (input: Parameters<Mailer["send"]>[0]) => boolean,
	) {
		const seen = new Map<string, string>();
		const sent: Parameters<Mailer["send"]>[0][] = [];
		const mailer: Mailer = {
			async send(input) {
				sent.push(input);
				if (input.idempotencyKey) {
					const payload = JSON.stringify({
						to: input.to,
						subject: input.subject,
						html: input.html,
						text: input.text,
					});
					const prev = seen.get(input.idempotencyKey);
					if (prev !== undefined && prev !== payload) {
						throw new Error(
							"resend send failed: 409 invalid_idempotent_request",
						);
					}
					seen.set(input.idempotencyKey, payload);
				}
				if (shouldFail(input)) {
					throw new Error("550 invalid recipient");
				}
			},
		};
		return { mailer, sent };
	}

	test("POST /:id/resend sau khi sửa email học viên gửi khóa :resend:1 không bị Resend 409 và giữ nguyên readAt", async () => {
		const readAt = new Date("2026-10-23T02:00:00Z");
		await rawDb
			.update(schema.student)
			.set({ email: "minh.sai@bounce.test" })
			.where(eq(schema.student.id, "st-1"))
			.run();
		await rawDb
			.insert(schema.notificationRecord)
			.values({
				id: "nt-409-single",
				orgId: "org-1",
				studentId: "st-1",
				eventType: "invoice_issued",
				eventGroup: "tuition",
				idempotencyKey: "invoice_issued:409-single",
				title: "Hóa đơn học phí",
				body: "Thanh toán.",
				linkPath: "/tuition",
				channels: "email,in_app",
				recipientEmail: "minh.sai@bounce.test",
				status: "queued",
				retryCount: 0,
				readAt,
				createdAt: new Date("2026-10-23T01:00:00Z"),
			})
			.run();

		const { mailer, sent } = createFake409ResendMailer((input) =>
			input.to.endsWith("@bounce.test"),
		);

		// Epoch 0 fail 3 lần qua chính instance fake Resend mailer (ghi vào seen map)
		await deliverNotifications(
			resendDb,
			mailer,
			["nt-409-single"],
			"https://student.example.com",
			{ retryDelaysMs: [0, 0] },
		);
		expect(sent).toHaveLength(3);
		expect(sent.every((s) => s.idempotencyKey === "nt-409-single")).toBe(true);

		// Sửa email học viên -> bấm Gửi lại đơn lẻ
		await rawDb
			.update(schema.student)
			.set({ email: "minh.moi@example.com" })
			.where(eq(schema.student.id, "st-1"))
			.run();
		const app = buildResendApp({ mailer });
		const res = await app.request("/nt-409-single/resend", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(res.status).toBe(200);
		expect(sent).toHaveLength(4);
		expect(sent[3]?.to).toBe("minh.moi@example.com");
		expect(sent[3]?.idempotencyKey).toBe("nt-409-single:resend:1");

		const [row] = await rawDb
			.select()
			.from(schema.notificationRecord)
			.where(eq(schema.notificationRecord.id, "nt-409-single"));
		expect(row?.status).toBe("read");
		expect(row?.readAt?.toISOString()).toBe(readAt.toISOString());
		expect(row?.resendEpoch).toBe(1);
	});

	test("POST /resend-failed sau khi sửa email học viên gửi khóa :resend:1 không bị 409, skip giữ resendEpoch=0, và GET / không rò rỉ resendEpoch", async () => {
		await rawDb
			.update(schema.student)
			.set({ email: "hoa.sai@bounce.test" })
			.where(eq(schema.student.id, "st-2"))
			.run();
		await rawDb
			.insert(schema.notificationRecord)
			.values([
				{
					id: "nt-409-bulk-1",
					orgId: "org-1",
					studentId: "st-2",
					eventType: "tuition_reminder",
					eventGroup: "tuition",
					idempotencyKey: "tuition_reminder:409-bulk-1",
					title: "Nhắc học phí",
					body: "Đóng học phí.",
					channels: "email,in_app",
					recipientEmail: "hoa.sai@bounce.test",
					status: "queued",
					retryCount: 0,
					createdAt: new Date("2026-10-25T01:00:00Z"),
				},
				{
					id: "nt-409-bulk-skip",
					orgId: "org-1",
					studentId: "st-no-email",
					eventType: "tuition_reminder",
					eventGroup: "tuition",
					idempotencyKey: "tuition_reminder:409-bulk-skip",
					title: "Nhắc học phí thiếu email",
					body: ".",
					channels: "email,in_app",
					status: "failed",
					retryCount: 3,
					lastError: "E-selfomy-alignment-010: no email",
					createdAt: new Date("2026-10-25T02:00:00Z"),
				},
			])
			.run();

		const { mailer, sent } = createFake409ResendMailer((input) =>
			input.to.endsWith("@bounce.test"),
		);
		await deliverNotifications(
			resendDb,
			mailer,
			["nt-409-bulk-1"],
			"https://student.example.com",
			{ retryDelaysMs: [0, 0] },
		);
		expect(sent).toHaveLength(3);

		await rawDb
			.update(schema.student)
			.set({ email: "hoa.moi@example.com" })
			.where(eq(schema.student.id, "st-2"))
			.run();

		const app = buildResendApp({ mailer });
		const res = await app.request("/resend-failed", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ event: "tuition" }),
		});
		expect(res.status).toBe(200);
		const body = notificationResendResponseSchema.parse(await res.json());
		expect(body.requeued).toBe(1);
		expect(body.skipped).toEqual([
			{ id: "nt-409-bulk-skip", reason: "no_email" },
		]);

		expect(sent).toHaveLength(4);
		expect(sent[3]?.to).toBe("hoa.moi@example.com");
		expect(sent[3]?.idempotencyKey).toBe("nt-409-bulk-1:resend:1");

		const [requeuedRow] = await rawDb
			.select()
			.from(schema.notificationRecord)
			.where(eq(schema.notificationRecord.id, "nt-409-bulk-1"));
		const [skippedRow] = await rawDb
			.select()
			.from(schema.notificationRecord)
			.where(eq(schema.notificationRecord.id, "nt-409-bulk-skip"));
		expect(requeuedRow?.status).toBe("sent");
		expect(requeuedRow?.resendEpoch).toBe(1);
		expect(skippedRow?.resendEpoch).toBe(0);

		const listRes = await app.request("/?event=tuition");
		expect(listRes.status).toBe(200);
		const listJson = (await listRes.json()) as {
			rows: Array<Record<string, unknown>>;
		};
		expect(listJson.rows.length).toBeGreaterThan(0);
		for (const row of listJson.rows) {
			expect("resendEpoch" in row).toBe(false);
			expect("queuedAt" in row).toBe(false);
		}
	});

	async function seedFailedTuitionBatch(prefix: string, count = 3) {
		await rawDb
			.insert(schema.notificationRecord)
			.values(
				Array.from({ length: count }, (_, i) => ({
					id: `${prefix}-${i + 1}`,
					orgId: "org-1",
					studentId: "st-2",
					eventType: "tuition_reminder" as const,
					eventGroup: "tuition" as const,
					idempotencyKey: `${prefix}:${i + 1}`,
					title: `Nhắc học phí ${prefix} ${i + 1}`,
					body: "Vui lòng đóng học phí.",
					channels: "email,in_app",
					recipientEmail: "hoa@gmail.com",
					status: "failed" as const,
					retryCount: 3,
					lastError: "E-selfomy-alignment-010: timeout",
					createdAt: new Date(Date.UTC(2026, 10, 2, 0, 0, i)),
				})),
			)
			.run();
	}

	test("POST /resend-failed giãn nhịp 550ms khi chạy qua runInBackground, tôn trọng notificationSendIntervalMs=0 và 0ms khi sync (#1110)", async () => {
		const runWithSpy = async (fn: (delays: number[]) => Promise<void>) => {
			const sleepDelays: number[] = [];
			const timeoutSpy = vi
				.spyOn(globalThis, "setTimeout")
				.mockImplementation(((cb: unknown, ms?: number) => {
					sleepDelays.push(ms ?? 0);
					if (typeof cb === "function") (cb as () => void)();
					return 0 as unknown as ReturnType<typeof setTimeout>;
				}) as typeof setTimeout);
			try {
				await fn(sleepDelays);
			} finally {
				timeoutSpy.mockRestore();
			}
		};

		// 1. runInBackground không override -> 550ms giữa 3 email ([550, 550])
		await seedFailedTuitionBatch("nt-pace-bg", 3);
		const sentBg: Parameters<Mailer["send"]>[0][] = [];
		const bgJobs: Promise<unknown>[] = [];
		const bgApp = buildResendApp({
			mailer: {
				async send(input) {
					sentBg.push(input);
				},
			},
			runInBackground: (promise) => {
				bgJobs.push(promise);
			},
		});
		await runWithSpy(async (sleepDelays) => {
			const res = await bgApp.request("/resend-failed", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ event: "tuition" }),
			});
			expect(res.status).toBe(200);
			await Promise.all(bgJobs);
			expect(sentBg).toHaveLength(3);
			expect(sleepDelays).toEqual([550, 550]);
		});

		// 2. runInBackground + notificationSendIntervalMs: 0 -> []
		await seedFailedTuitionBatch("nt-pace-zero", 3);
		const sentZero: Parameters<Mailer["send"]>[0][] = [];
		const zeroJobs: Promise<unknown>[] = [];
		const zeroApp = buildResendApp({
			mailer: {
				async send(input) {
					sentZero.push(input);
				},
			},
			runInBackground: (promise) => {
				zeroJobs.push(promise);
			},
			notificationSendIntervalMs: 0,
		});
		await runWithSpy(async (sleepDelays) => {
			const res = await zeroApp.request("/resend-failed", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ event: "tuition" }),
			});
			expect(res.status).toBe(200);
			await Promise.all(zeroJobs);
			expect(sentZero).toHaveLength(3);
			expect(sleepDelays).toEqual([]);
		});

		// 3. Sync mode (không runInBackground) -> []
		await seedFailedTuitionBatch("nt-pace-sync", 3);
		const sentSync: Parameters<Mailer["send"]>[0][] = [];
		const syncApp = buildResendApp({
			mailer: {
				async send(input) {
					sentSync.push(input);
				},
			},
		});
		await runWithSpy(async (sleepDelays) => {
			const res = await syncApp.request("/resend-failed", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ event: "tuition" }),
			});
			expect(res.status).toBe(200);
			expect(sentSync).toHaveLength(3);
			expect(sleepDelays).toEqual([]);
		});
	});

	test("POST /:id/resend đơn lẻ với runInBackground không ngủ pacing (#1110)", async () => {
		const sentCalls: Parameters<Mailer["send"]>[0][] = [];
		const bgJobs: Promise<unknown>[] = [];
		const app = buildResendApp({
			mailer: {
				async send(input) {
					sentCalls.push(input);
				},
			},
			runInBackground: (promise) => {
				bgJobs.push(promise);
			},
		});

		const sleepDelays: number[] = [];
		const timeoutSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
			cb: unknown,
			ms?: number,
		) => {
			sleepDelays.push(ms ?? 0);
			if (typeof cb === "function") (cb as () => void)();
			return 0 as unknown as ReturnType<typeof setTimeout>;
		}) as typeof setTimeout);
		try {
			const res = await app.request("/nt-failed-1/resend", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
			});
			expect(res.status).toBe(200);
			await Promise.all(bgJobs);
		} finally {
			timeoutSpy.mockRestore();
		}

		expect(sentCalls).toHaveLength(1);
		expect(sleepDelays).toEqual([]);
	});

	test("bản ghi queued quá hạn trả 409 not_failed, sau khi recovery chuyển failed thì POST /:id/resend thành công (#905)", async () => {
		const createdAt = new Date("2026-10-01T00:00:00.000Z");
		const recoveryNow = new Date("2026-10-01T03:00:00.000Z");
		await rawDb
			.insert(schema.notificationRecord)
			.values({
				id: "nt-stuck-905",
				orgId: "org-1",
				studentId: "st-1",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade:stuck:905",
				title: "Thông báo bị kẹt",
				body: "Nội dung thông báo",
				channels: "email,in_app",
				recipientEmail: "minh@gmail.com",
				status: "queued",
				retryCount: 0,
				createdAt,
			})
			.run();

		const sentCalls: Parameters<Mailer["send"]>[0][] = [];
		const app = buildResendApp({
			mailer: {
				async send(input) {
					sentCalls.push(input);
				},
			},
		});

		const beforeRes = await app.request("/nt-stuck-905/resend", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(beforeRes.status).toBe(409);
		expect(await beforeRes.json()).toEqual({ error: "not_failed" });

		const { runStuckNotificationRecoveryCron } = await import(
			"../lib/notifications/recover-stuck-queued"
		);
		const recovered = await runStuckNotificationRecoveryCron({
			db: resendDb,
			now: () => recoveryNow,
			sendIntervalMs: 0,
		});
		expect(recovered.failedExpired).toBe(1);

		const afterRes = await app.request("/nt-stuck-905/resend", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(afterRes.status).toBe(200);
		expect(sentCalls).toHaveLength(1);
		expect(sentCalls[0]?.idempotencyKey).toBe("nt-stuck-905:resend:1");

		const [row] = await rawDb
			.select()
			.from(schema.notificationRecord)
			.where(eq(schema.notificationRecord.id, "nt-stuck-905"));
		expect(row?.status).toBe("sent");
		expect(row?.resendEpoch).toBe(1);
		expect(row?.queuedAt).not.toBeNull();
	});

	function createDeliverSelectFailingDb(throwError: () => unknown): Db {
		return {
			select() {
				throw throwError();
			},
		} as unknown as Db;
	}

	test("POST /:id/resend chế độ sync che Bearer token và Resend API key khi deliverNotifications lỗi", async () => {
		let getDbCalls = 0;
		const app = buildResendApp({
			getDb: () => {
				getDbCalls += 1;
				return getDbCalls === 1
					? resendDb
					: createDeliverSelectFailingDb(
							() =>
								new Error(
									"HTTP 401 Authorization: Bearer top-secret-bearer-token key=re_live_resend_secret_123",
								),
						);
			},
			mailer: { async send() {} },
		});

		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await app.request("/nt-failed-1/resend", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
			});
			expect(res.status).toBe(200);
			expect(errorSpy).toHaveBeenCalledTimes(1);
			const loggedArgs = errorSpy.mock.calls[0] ?? [];
			expect(loggedArgs).toHaveLength(2);
			expect(loggedArgs[0]).toBe("[notifications] resend deliver failed:");
			expect(typeof loggedArgs[1]).toBe("string");
			expect(loggedArgs[1]).not.toBeInstanceOf(Error);
			expect(String(loggedArgs[1])).toContain("Bearer [REDACTED]");
			expect(String(loggedArgs[1])).toContain("key=[REDACTED]");
			const serialized = JSON.stringify(loggedArgs);
			expect(serialized).not.toContain("top-secret-bearer-token");
			expect(serialized).not.toContain("re_live_resend_secret_123");
		} finally {
			errorSpy.mockRestore();
		}
	});

	test("POST /:id/resend chế độ runInBackground che params PII trong DrizzleQueryError", async () => {
		let getDbCalls = 0;
		const bgJobs: Promise<unknown>[] = [];
		const app = buildResendApp({
			getDb: () => {
				getDbCalls += 1;
				return getDbCalls === 1
					? resendDb
					: createDeliverSelectFailingDb(
							() =>
								new DrizzleQueryError(
									"SELECT * FROM notification_record WHERE recipient_email = ?",
									["minh@gmail.com", "Minh Tran"],
								),
						);
			},
			mailer: { async send() {} },
			runInBackground: (promise) => {
				bgJobs.push(promise);
			},
		});

		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await app.request("/nt-failed-1/resend", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
			});
			expect(res.status).toBe(200);
			expect(bgJobs).toHaveLength(1);
			await Promise.all(bgJobs);

			expect(errorSpy).toHaveBeenCalledTimes(1);
			const loggedArgs = errorSpy.mock.calls[0] ?? [];
			expect(loggedArgs).toHaveLength(2);
			expect(loggedArgs[0]).toBe("[notifications] resend deliver failed:");
			expect(typeof loggedArgs[1]).toBe("string");
			expect(loggedArgs[1]).not.toBeInstanceOf(Error);
			expect(String(loggedArgs[1])).toContain("Failed query:");
			expect(String(loggedArgs[1])).toContain("params: [REDACTED]");
			const serialized = JSON.stringify(loggedArgs);
			expect(serialized).not.toContain("minh@gmail.com");
			expect(serialized).not.toContain("Minh Tran");
		} finally {
			errorSpy.mockRestore();
		}
	});

	test("POST /resend-failed chế độ runInBackground che bí mật khi lỗi ném ra không phải Error", async () => {
		let getDbCalls = 0;
		const bgJobs: Promise<unknown>[] = [];
		const app = buildResendApp({
			getDb: () => {
				getDbCalls += 1;
				return getDbCalls === 1
					? resendDb
					: createDeliverSelectFailingDb(
							() =>
								"upstream rejected Authorization: Bearer raw-non-error-secret re_live_non_error_456",
						);
			},
			mailer: { async send() {} },
			runInBackground: (promise) => {
				bgJobs.push(promise);
			},
		});

		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await app.request("/resend-failed", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
			});
			expect(res.status).toBe(200);
			expect(bgJobs).toHaveLength(1);
			await Promise.all(bgJobs);

			expect(errorSpy).toHaveBeenCalledTimes(1);
			const loggedArgs = errorSpy.mock.calls[0] ?? [];
			expect(loggedArgs).toHaveLength(2);
			expect(loggedArgs[0]).toBe("[notifications] resend deliver failed:");
			expect(typeof loggedArgs[1]).toBe("string");
			expect(String(loggedArgs[1])).toContain("Bearer [REDACTED]");
			expect(String(loggedArgs[1])).toContain("[REDACTED]");
			const serialized = JSON.stringify(loggedArgs);
			expect(serialized).not.toContain("raw-non-error-secret");
			expect(serialized).not.toContain("re_live_non_error_456");
		} finally {
			errorSpy.mockRestore();
		}
	});

	test("POST /resend-failed chế độ sync che Bearer token và Resend API key khi deliverNotifications lỗi", async () => {
		let getDbCalls = 0;
		const app = buildResendApp({
			getDb: () => {
				getDbCalls += 1;
				return getDbCalls === 1
					? resendDb
					: createDeliverSelectFailingDb(
							() =>
								new Error(
									"sync bulk failure Authorization: Bearer sync-bulk-secret key=re_live_sync_bulk_789",
								),
						);
			},
			mailer: { async send() {} },
		});

		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await app.request("/resend-failed", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
			});
			expect(res.status).toBe(200);
			expect(errorSpy).toHaveBeenCalledTimes(1);
			const loggedArgs = errorSpy.mock.calls[0] ?? [];
			expect(loggedArgs).toHaveLength(2);
			expect(loggedArgs[0]).toBe("[notifications] resend deliver failed:");
			expect(typeof loggedArgs[1]).toBe("string");
			expect(String(loggedArgs[1])).toContain("Bearer [REDACTED]");
			expect(String(loggedArgs[1])).toContain("key=[REDACTED]");
			const serialized = JSON.stringify(loggedArgs);
			expect(serialized).not.toContain("sync-bulk-secret");
			expect(serialized).not.toContain("re_live_sync_bulk_789");
		} finally {
			errorSpy.mockRestore();
		}
	});

	test("POST /:id/resend vẫn fail-open 200 và che log khi deps.getDb() ném lỗi ở triggerResendDelivery", async () => {
		let getDbCalls = 0;
		const app = buildResendApp({
			getDb: () => {
				getDbCalls += 1;
				if (getDbCalls === 1) return resendDb;
				throw new Error(
					"getDb failed Authorization: Bearer getdb-secret-token re_live_getdb_111",
				);
			},
			mailer: { async send() {} },
		});

		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const res = await app.request("/nt-failed-1/resend", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
			});
			expect(res.status).toBe(200);
			expect(errorSpy).toHaveBeenCalledTimes(1);
			const loggedArgs = errorSpy.mock.calls[0] ?? [];
			expect(loggedArgs).toHaveLength(2);
			expect(loggedArgs[0]).toBe("[notifications] resend deliver failed:");
			expect(typeof loggedArgs[1]).toBe("string");
			expect(String(loggedArgs[1])).toContain("Bearer [REDACTED]");
			expect(String(loggedArgs[1])).toContain("[REDACTED]");
			const serialized = JSON.stringify(loggedArgs);
			expect(serialized).not.toContain("getdb-secret-token");
			expect(serialized).not.toContain("re_live_getdb_111");
		} finally {
			errorSpy.mockRestore();
		}
	});

	test("POST /resend-failed chỉ khớp 1 bản ghi failed với runInBackground không ngủ pacing", async () => {
		await rawDb
			.insert(schema.notificationRecord)
			.values({
				id: "nt-single-bulk-pace",
				orgId: "org-1",
				studentId: "st-2",
				eventType: "tuition_reminder",
				eventGroup: "tuition",
				idempotencyKey: "single-bulk-pace:1",
				title: "Nhắc học phí single-bulk-pace",
				body: "Vui lòng đóng học phí.",
				channels: "email,in_app",
				recipientEmail: "hoa@gmail.com",
				status: "failed",
				retryCount: 3,
				lastError: "E-selfomy-alignment-010: timeout",
				createdAt: new Date("2026-11-01T00:00:00Z"),
			})
			.run();

		const sentCalls: Parameters<Mailer["send"]>[0][] = [];
		const bgJobs: Promise<unknown>[] = [];
		const app = buildResendApp({
			mailer: {
				async send(input) {
					sentCalls.push(input);
				},
			},
			runInBackground: (promise) => {
				bgJobs.push(promise);
			},
		});

		const sleepDelays: number[] = [];
		const timeoutSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
			cb: unknown,
			ms?: number,
		) => {
			sleepDelays.push(ms ?? 0);
			if (typeof cb === "function") (cb as () => void)();
			return 0 as unknown as ReturnType<typeof setTimeout>;
		}) as typeof setTimeout);
		try {
			const res = await app.request("/resend-failed", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ q: "single-bulk-pace" }),
			});
			expect(res.status).toBe(200);
			const body = notificationResendResponseSchema.parse(await res.json());
			expect(body).toEqual({ requeued: 1, skipped: [], remaining: 0 });
			await Promise.all(bgJobs);
		} finally {
			timeoutSpy.mockRestore();
		}

		expect(sentCalls).toHaveLength(1);
		expect(sleepDelays).toEqual([]);
	});

	test("buildApp chuyển tiếp notificationSendIntervalMs qua kernelRoutes xuống POST /api/notification-logs/resend-failed", async () => {
		await rawDb
			.insert(schema.user)
			.values({
				id: "t-buildapp",
				name: "Cô Test",
				email: "cotest@example.com",
			})
			.run();
		await rawDb
			.insert(schema.membership)
			.values({
				id: "mem-buildapp",
				orgId: "org-1",
				userId: "t-buildapp",
				role: "owner",
			})
			.run();

		const runWithSpy = async (fn: (delays: number[]) => Promise<void>) => {
			const sleepDelays: number[] = [];
			const timeoutSpy = vi
				.spyOn(globalThis, "setTimeout")
				.mockImplementation(((cb: unknown, ms?: number) => {
					sleepDelays.push(ms ?? 0);
					if (typeof cb === "function") (cb as () => void)();
					return 0 as unknown as ReturnType<typeof setTimeout>;
				}) as typeof setTimeout);
			try {
				await fn(sleepDelays);
			} finally {
				timeoutSpy.mockRestore();
			}
		};

		// Lô 1: mặc định runInBackground -> 550ms giữa 3 email ([550, 550])
		await seedFailedTuitionBatch("nt-buildapp-bg", 3);
		const sentDefault: Parameters<Mailer["send"]>[0][] = [];
		const defaultJobs: Promise<unknown>[] = [];
		const defaultApp = buildApp({
			getDb: () => resendDb,
			corsOrigin: ["http://localhost:8001"],
			authHandler: () => new Response("unused", { status: 404 }),
			mailer: {
				async send(input) {
					sentDefault.push(input);
				},
			},
			notificationRetryDelaysMs: [0, 0],
			getSessionUser: async () => ({
				userId: "t-buildapp",
				userName: "Cô Test",
				role: "teacher" as const,
			}),
			runInBackground: (promise) => {
				defaultJobs.push(promise);
			},
		});
		await runWithSpy(async (sleepDelays) => {
			const res = await defaultApp.request(
				"/api/notification-logs/resend-failed",
				{
					method: "POST",
					headers: {
						Origin: "http://localhost:8001",
						"content-type": "application/json",
					},
					body: JSON.stringify({ event: "tuition" }),
				},
			);
			expect(res.status).toBe(200);
			const body = notificationResendResponseSchema.parse(await res.json());
			expect(body.requeued).toBe(3);
			await Promise.all(defaultJobs);
			expect(sentDefault).toHaveLength(3);
			expect(sleepDelays).toEqual([550, 550]);
		});

		// Lô 2: truyền notificationSendIntervalMs: 0 qua AppDeps -> []
		await seedFailedTuitionBatch("nt-buildapp-zero", 3);
		const sentZero: Parameters<Mailer["send"]>[0][] = [];
		const zeroJobs: Promise<unknown>[] = [];
		const zeroApp = buildApp({
			getDb: () => resendDb,
			corsOrigin: ["http://localhost:8001"],
			authHandler: () => new Response("unused", { status: 404 }),
			mailer: {
				async send(input) {
					sentZero.push(input);
				},
			},
			notificationRetryDelaysMs: [0, 0],
			notificationSendIntervalMs: 0,
			getSessionUser: async () => ({
				userId: "t-buildapp",
				userName: "Cô Test",
				role: "teacher" as const,
			}),
			runInBackground: (promise) => {
				zeroJobs.push(promise);
			},
		});
		await runWithSpy(async (sleepDelays) => {
			const res = await zeroApp.request(
				"/api/notification-logs/resend-failed",
				{
					method: "POST",
					headers: {
						Origin: "http://localhost:8001",
						"content-type": "application/json",
					},
					body: JSON.stringify({ event: "tuition" }),
				},
			);
			expect(res.status).toBe(200);
			const body = notificationResendResponseSchema.parse(await res.json());
			expect(body.requeued).toBe(3);
			await Promise.all(zeroJobs);
			expect(sentZero).toHaveLength(3);
			expect(sleepDelays).toEqual([]);
		});
	});
});
