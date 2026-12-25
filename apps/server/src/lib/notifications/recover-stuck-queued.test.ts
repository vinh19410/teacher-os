import { fileURLToPath } from "node:url";
import { createClient, type InArgs, type InStatement } from "@libsql/client";
import { NOTIFICATION_ERROR_CODES } from "@teacher-os/api/contracts";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { describe, expect, test, vi } from "vitest";
import type { Db } from "../../app";
import {
	AUTO_RETRY_BATCH_LIMIT,
	FAIL_RECLAIM_BATCH_LIMIT,
	MAX_AUTO_RETRY_AGE_MS,
	parseSessionLinkReminderSlot,
	runStuckNotificationRecoveryCron,
	STUCK_QUEUED_THRESHOLD_MS,
} from "./recover-stuck-queued";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);

const BASE_NOW_MS = Date.parse("2026-11-20T10:00:00.000Z");

async function createTestContext() {
	const rawClient = createClient({ url: "file::memory:" });
	const executed: Array<{ sql: string; paramCount: number }> = [];
	let recording = false;

	function countBoundArgs(bound: unknown): number {
		if (!bound) return 0;
		if (Array.isArray(bound)) return bound.length;
		if (typeof bound === "object") return Object.keys(bound).length;
		return 0;
	}

	const rawExecute = rawClient.execute.bind(rawClient);
	const rawBatch = rawClient.batch.bind(rawClient);

	const proxiedClient = new Proxy(rawClient, {
		get(target, prop) {
			if (prop === "execute") {
				return (stmt: InStatement, extraArgs?: InArgs) => {
					if (recording) {
						const sqlText = typeof stmt === "string" ? stmt : stmt.sql;
						const bound = typeof stmt === "string" ? extraArgs : stmt.args;
						executed.push({
							sql: sqlText,
							paramCount: countBoundArgs(bound),
						});
					}
					return typeof stmt === "string"
						? rawExecute(stmt, extraArgs)
						: rawExecute(stmt);
				};
			}
			if (prop === "batch") {
				return (stmts: InStatement[], mode?: "read" | "write" | "deferred") => {
					if (recording) {
						for (const stmt of stmts) {
							const sqlText = typeof stmt === "string" ? stmt : stmt.sql;
							const bound = typeof stmt === "string" ? undefined : stmt.args;
							executed.push({
								sql: sqlText,
								paramCount: countBoundArgs(bound),
							});
						}
					}
					return rawBatch(stmts, mode);
				};
			}
			const value: unknown = Reflect.get(target, prop, target);
			return typeof value === "function"
				? (value as (...args: unknown[]) => unknown).bind(target)
				: value;
		},
	});

	const libsql = drizzle(proxiedClient, { schema });
	await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
	const db = libsql as unknown as Db;

	return {
		db,
		libsql,
		executed,
		startRecording() {
			executed.length = 0;
			recording = true;
		},
		stopRecording() {
			recording = false;
		},
	};
}

async function seedOrgAndStudent(
	libsql: Awaited<ReturnType<typeof createTestContext>>["libsql"],
	orgId = "org-1",
	studentId = "stu-1",
	email = "student@example.com",
) {
	await libsql
		.insert(schema.organization)
		.values({ id: orgId, name: `Org ${orgId}` })
		.onConflictDoNothing();
	await libsql
		.insert(schema.student)
		.values({
			id: studentId,
			orgId,
			name: `Student ${studentId}`,
			email,
		})
		.onConflictDoNothing();
}

describe("recover-stuck-queued (#905)", () => {
	test("Kịch bản 1 & 2: bỏ qua bản ghi < 15m (kể cả dòng vừa manual requeue có createdAt cũ) và im lặng khi nhàn rỗi", async () => {
		const { db, libsql } = await createTestContext();
		await seedOrgAndStudent(libsql);

		const now = new Date(BASE_NOW_MS);
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		const getMailer = vi.fn<() => Mailer | undefined>(() => ({
			send: vi.fn(async () => {}),
		}));

		try {
			// Tick nhàn rỗi: không gọi getMailer, không log
			const idleRes = await runStuckNotificationRecoveryCron({
				db,
				getMailer,
				now: () => now,
				sendIntervalMs: 0,
			});
			expect(idleRes).toEqual({
				checkedAtISO: now.toISOString(),
				finalizedInApp: 0,
				failedExpired: 0,
				failedUndeliverable: 0,
				failedExpiredSessionLink: 0,
				failedNoMailer: 0,
				retriedAttempted: 0,
				retriedSent: 0,
				retriedFailed: 0,
				retriedStillQueued: 0,
			});
			expect(getMailer).not.toHaveBeenCalled();
			expect(infoSpy).not.toHaveBeenCalled();
			expect(warnSpy).not.toHaveBeenCalled();

			// Dòng mới enqueue (< 15m) và dòng tạo 24h trước nhưng vừa manual requeue 5m trước
			await libsql.insert(schema.notificationRecord).values([
				{
					id: "rec-fresh",
					orgId: "org-1",
					studentId: "stu-1",
					eventType: "grade_returned",
					eventGroup: "assignment",
					idempotencyKey: "grade:fresh",
					title: "Fresh",
					body: "Body",
					channels: "email,in_app",
					recipientEmail: "student@example.com",
					status: "queued",
					createdAt: new Date(BASE_NOW_MS - 10 * 60_000),
				},
				{
					id: "rec-requeued-fresh",
					orgId: "org-1",
					studentId: "stu-1",
					eventType: "grade_returned",
					eventGroup: "assignment",
					idempotencyKey: "grade:requeued-fresh",
					title: "Requeued Fresh",
					body: "Body",
					channels: "email,in_app",
					recipientEmail: "student@example.com",
					status: "queued",
					resendEpoch: 1,
					createdAt: new Date(BASE_NOW_MS - 24 * 60 * 60_000),
					queuedAt: new Date(BASE_NOW_MS - 5 * 60_000),
				},
			]);

			const res = await runStuckNotificationRecoveryCron({
				db,
				getMailer,
				now: () => now,
				sendIntervalMs: 0,
			});
			expect(res.retriedAttempted).toBe(0);
			expect(res.failedExpired).toBe(0);
			expect(getMailer).not.toHaveBeenCalled();
			expect(infoSpy).not.toHaveBeenCalled();
		} finally {
			infoSpy.mockRestore();
			warnSpy.mockRestore();
		}
	});

	test("Kịch bản 3: bản ghi >= 2h bị thu hồi sang failed (0 gọi mailer, bảo toàn lastError/retryCount/readAt) và không làm đói Pha B [15m, 2h)", async () => {
		const { db, libsql } = await createTestContext();
		await seedOrgAndStudent(libsql);

		const now = new Date(BASE_NOW_MS);
		const readAt = new Date(BASE_NOW_MS - 3 * 60 * 60_000);

		// 60 dòng >= 2h (vượt FAIL_RECLAIM_BATCH_LIMIT = 50)
		for (let i = 0; i < 60; i += 10) {
			await libsql.insert(schema.notificationRecord).values(
				Array.from({ length: 10 }, (_, offset) => {
					const idx = i + offset;
					return {
						id: `rec-old-${String(idx).padStart(2, "0")}`,
						orgId: "org-1",
						studentId: "stu-1",
						eventType: "tuition_reminder" as const,
						eventGroup: "tuition" as const,
						idempotencyKey: `tuition:old:${idx}`,
						title: `Old ${idx}`,
						body: "Body",
						channels: "email,in_app",
						recipientEmail: "student@example.com",
						status: "queued" as const,
						retryCount: idx === 0 ? 2 : 0,
						lastError:
							idx === 0 ? "503 upstream timeout Bearer re_secret_abc" : null,
						readAt: idx === 0 ? readAt : null,
						createdAt: new Date(
							BASE_NOW_MS - MAX_AUTO_RETRY_AGE_MS - (60 - idx) * 60_000,
						),
					};
				}),
			);
		}

		// 1 dòng mới bị kẹt ở cửa sổ [15m, 2h) — không được bị 60 dòng cũ chặn đói
		await libsql.insert(schema.notificationRecord).values({
			id: "rec-recoverable",
			orgId: "org-1",
			studentId: "stu-1",
			eventType: "grade_returned",
			eventGroup: "assignment",
			idempotencyKey: "grade:recoverable",
			title: "Recoverable",
			body: "Body",
			channels: "email,in_app",
			recipientEmail: "student@example.com",
			status: "queued",
			createdAt: new Date(BASE_NOW_MS - 20 * 60_000),
		});

		const sentIds: string[] = [];
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		try {
			const res = await runStuckNotificationRecoveryCron({
				db,
				getMailer: () => ({
					send: async (input) => {
						sentIds.push(input.idempotencyKey ?? "");
					},
				}),
				now: () => now,
				sendIntervalMs: 0,
			});

			expect(res.failedExpired).toBe(FAIL_RECLAIM_BATCH_LIMIT);
			expect(res.retriedAttempted).toBe(1);
			expect(res.retriedSent).toBe(1);
			expect(sentIds).toEqual(["rec-recoverable"]);

			// Dòng cũ nhất (rec-old-00) phải được thu hồi trước và bảo toàn retryCount, readAt, lastError đã che bí mật
			const [oldest] = await libsql
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.id, "rec-old-00"));
			expect(oldest?.status).toBe("failed");
			expect(oldest?.retryCount).toBe(2);
			expect(oldest?.readAt?.getTime()).toBe(readAt.getTime());
			expect(oldest?.lastError).toBe(
				`${NOTIFICATION_ERROR_CODES.DELIVERY_FAILED}: 503 upstream timeout Bearer [REDACTED]`,
			);

			const [oldDefaultErr] = await libsql
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.id, "rec-old-01"));
			expect(oldDefaultErr?.status).toBe("failed");
			expect(oldDefaultErr?.lastError).toContain(
				NOTIFICATION_ERROR_CODES.DELIVERY_FAILED,
			);

			// Dòng mới nhất trong nhóm >= 2h (rec-old-59) chưa tới lượt trong tick 1
			const [remainingOld] = await libsql
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.id, "rec-old-59"));
			expect(remainingOld?.status).toBe("queued");
		} finally {
			infoSpy.mockRestore();
		}
	});

	test("Kịch bản 4 & 5: cửa sổ [15m, 2h) giữ nguyên resendEpoch, cập nhật read/sent và retry lỗi qua 3 tick -> failed", async () => {
		const { db, libsql } = await createTestContext();
		await seedOrgAndStudent(libsql);

		const readAt = new Date(BASE_NOW_MS - 30 * 60_000);
		await libsql.insert(schema.notificationRecord).values([
			{
				id: "rec-ok-e0",
				orgId: "org-1",
				studentId: "stu-1",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade:e0",
				title: "E0",
				body: "B",
				channels: "email,in_app",
				recipientEmail: "student@example.com",
				status: "queued",
				resendEpoch: 0,
				createdAt: new Date(BASE_NOW_MS - 25 * 60_000),
			},
			{
				id: "rec-ok-e1-read",
				orgId: "org-1",
				studentId: "stu-1",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade:e1",
				title: "E1",
				body: "B",
				channels: "email,in_app",
				recipientEmail: "student@example.com",
				status: "queued",
				resendEpoch: 1,
				readAt,
				createdAt: new Date(BASE_NOW_MS - 30 * 60_000),
				queuedAt: new Date(BASE_NOW_MS - 20 * 60_000),
			},
		]);

		const sentKeys: string[] = [];
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		try {
			const resOk = await runStuckNotificationRecoveryCron({
				db,
				mailer: {
					send: async (input) => {
						sentKeys.push(input.idempotencyKey ?? "");
					},
				},
				now: () => new Date(BASE_NOW_MS),
				sendIntervalMs: 0,
			});
			expect(resOk.retriedAttempted).toBe(2);
			expect(resOk.retriedSent).toBe(2);
			expect(sentKeys).toEqual(["rec-ok-e0", "rec-ok-e1-read:resend:1"]);

			const [rowE0] = await libsql
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.id, "rec-ok-e0"));
			const [rowE1] = await libsql
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.id, "rec-ok-e1-read"));
			expect(rowE0?.status).toBe("sent");
			expect(rowE0?.resendEpoch).toBe(0);
			expect(rowE1?.status).toBe("read");
			expect(rowE1?.resendEpoch).toBe(1);

			// Kịch bản 5: lỗi qua 3 tick liên tiếp (maxPasses: 1 mỗi tick)
			await libsql.insert(schema.notificationRecord).values({
				id: "rec-flaky-3ticks",
				orgId: "org-1",
				studentId: "stu-1",
				eventType: "invoice_issued",
				eventGroup: "tuition",
				idempotencyKey: "inv:flaky",
				title: "Flaky",
				body: "B",
				channels: "email,in_app",
				recipientEmail: "student@example.com",
				status: "queued",
				readAt,
				createdAt: new Date(BASE_NOW_MS - 20 * 60_000),
			});

			const failingMailer: Mailer = {
				send: async () => {
					throw new Error("resend 503 down");
				},
			};
			for (let tick = 0; tick < 2; tick += 1) {
				const r = await runStuckNotificationRecoveryCron({
					db,
					mailer: failingMailer,
					now: () => new Date(BASE_NOW_MS + tick * 10 * 60_000),
					sendIntervalMs: 0,
					retryDelaysMs: [0, 0],
				});
				expect(r.retriedStillQueued).toBe(1);
				expect(r.retriedFailed).toBe(0);
			}
			const tick3 = await runStuckNotificationRecoveryCron({
				db,
				mailer: failingMailer,
				now: () => new Date(BASE_NOW_MS + 20 * 60_000),
				sendIntervalMs: 0,
				retryDelaysMs: [0, 0],
			});
			expect(tick3.retriedFailed).toBe(1);

			const [failedRow] = await libsql
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.id, "rec-flaky-3ticks"));
			expect(failedRow?.status).toBe("failed");
			expect(failedRow?.retryCount).toBe(3);
			expect(failedRow?.readAt?.getTime()).toBe(readAt.getTime());
			expect(failedRow?.lastError).toBe(
				`${NOTIFICATION_ERROR_CODES.DELIVERY_FAILED}: resend 503 down`,
			);
		} finally {
			infoSpy.mockRestore();
		}
	});

	test("Kịch bản 6: dòng [15m, 2h) khi !mailer được chuyển failed ngay", async () => {
		const { db, libsql } = await createTestContext();
		await seedOrgAndStudent(libsql);

		await libsql.insert(schema.notificationRecord).values({
			id: "rec-no-mailer",
			orgId: "org-1",
			studentId: "stu-1",
			eventType: "grade_returned",
			eventGroup: "assignment",
			idempotencyKey: "grade:nomailer",
			title: "No Mailer",
			body: "B",
			channels: "email",
			recipientEmail: "student@example.com",
			status: "queued",
			createdAt: new Date(BASE_NOW_MS - 20 * 60_000),
		});

		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		try {
			const res = await runStuckNotificationRecoveryCron({
				db,
				getMailer: () => undefined,
				now: () => new Date(BASE_NOW_MS),
				sendIntervalMs: 0,
			});
			expect(res.failedNoMailer).toBe(1);

			const [row] = await libsql
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.id, "rec-no-mailer"));
			expect(row?.status).toBe("failed");
			expect(row?.lastError).toBe(
				`${NOTIFICATION_ERROR_CODES.DELIVERY_FAILED}: Hệ thống gửi email chưa sẵn sàng khi xử lý hàng đợi`,
			);
		} finally {
			infoSpy.mockRestore();
		}
	});

	test("Kịch bản 7: session_link_reminder kiểm tra slot parser, too_early, started/malformed, quyền sống DB và chống starvation Pha B", async () => {
		expect(
			parseSessionLinkReminderSlot({
				refId: "cls:1:2026-11-20",
				idempotencyKey: "session_link_reminder:cls:1:2026-11-20:19:00:stu:1",
				studentId: "stu:1",
			}),
		).toEqual({ classId: "cls:1", date: "2026-11-20", time: "19:00" });

		expect(
			parseSessionLinkReminderSlot({
				refId: "2026-11-20",
				idempotencyKey: "session_link_reminder:2026-11-20:19:00:stu-1",
				studentId: "stu-1",
			}),
		).toBeNull();
		expect(
			parseSessionLinkReminderSlot({
				refId: ":2026-11-20",
				idempotencyKey: "session_link_reminder::2026-11-20:19:00:stu-1",
				studentId: "stu-1",
			}),
		).toBeNull();
		expect(
			parseSessionLinkReminderSlot({
				refId: "cls-1:2026-11-20",
				idempotencyKey: "session_link_reminder:cls-1:2026-11-20:19:00:",
				studentId: "",
			}),
		).toBeNull();

		const { db, libsql } = await createTestContext();
		await seedOrgAndStudent(libsql, "org-1", "stu:1", "due@example.com");
		await seedOrgAndStudent(libsql, "org-1", "stu-removed", "rem@example.com");
		await seedOrgAndStudent(libsql, "org-1", "stu-cancel", "can@example.com");
		await seedOrgAndStudent(libsql, "org-1", "stu-paused", "pau@example.com");

		// Lớp active + enrollment active + lesson upcoming (buổi 19:00 VN = 12:00 UTC)
		await libsql.insert(schema.classTable).values([
			{
				id: "cls:1",
				orgId: "org-1",
				name: "IELTS Online",
				schedule: "T2",
				mode: "Online",
				status: "active",
			},
			{
				id: "cls-paused",
				orgId: "org-1",
				name: "Paused Online",
				schedule: "T2",
				mode: "Online",
				status: "paused",
			},
		]);
		await libsql.insert(schema.enrollment).values([
			{
				id: "enr-active",
				orgId: "org-1",
				classId: "cls:1",
				studentId: "stu:1",
				status: "active",
			},
			{
				id: "enr-removed",
				orgId: "org-1",
				classId: "cls:1",
				studentId: "stu-removed",
				status: "removed",
			},
			{
				id: "enr-cancel",
				orgId: "org-1",
				classId: "cls:1",
				studentId: "stu-cancel",
				status: "active",
			},
			{
				id: "enr-paused",
				orgId: "org-1",
				classId: "cls-paused",
				studentId: "stu-paused",
				status: "active",
			},
		]);
		await libsql.insert(schema.lesson).values([
			{
				id: "les-due",
				orgId: "org-1",
				classId: "cls:1",
				enrollmentId: "enr-active",
				day: 5,
				date: "2026-11-20",
				time: "19:00",
				dur: 60,
				status: "upcoming",
			},
			{
				id: "les-removed",
				orgId: "org-1",
				classId: "cls:1",
				enrollmentId: "enr-removed",
				day: 5,
				date: "2026-11-20",
				time: "19:00",
				dur: 60,
				status: "upcoming",
			},
			{
				id: "les-cancel",
				orgId: "org-1",
				classId: "cls:1",
				enrollmentId: "enr-cancel",
				day: 5,
				date: "2026-11-20",
				time: "19:00",
				dur: 60,
				status: "cancelled",
			},
			{
				id: "les-paused",
				orgId: "org-1",
				classId: "cls-paused",
				enrollmentId: "enr-paused",
				day: 5,
				date: "2026-11-20",
				time: "19:00",
				dur: 60,
				status: "upcoming",
			},
		]);

		// Now = 18:00 VN = 11:00 UTC -> 19:00 VN là "due", 23:00 VN là "too_early", 17:00 VN là "started"
		const testNowMs = Date.parse("2026-11-20T11:00:00.000Z");

		// 35 dòng session_link_reminder hết hạn (17:00 VN) cũ hơn email hợp lệ phía sau -> kiểm chống starvation Pha B
		for (let i = 0; i < 35; i += 1) {
			await libsql.insert(schema.notificationRecord).values({
				id: `rec-sl-exp-${String(i).padStart(2, "0")}`,
				orgId: "org-1",
				studentId: "stu:1",
				eventType: "session_link_reminder",
				eventGroup: "schedule",
				idempotencyKey: `session_link_reminder:cls-exp-${i}:2026-11-20:17:00:stu:1`,
				title: `Expired ${i}`,
				body: "Body",
				channels: "email",
				recipientEmail: "due@example.com",
				refType: "lesson",
				refId: `cls-exp-${i}:2026-11-20`,
				status: "queued",
				createdAt: new Date(testNowMs - (55 - i) * 60_000),
			});
		}

		await libsql.insert(schema.notificationRecord).values([
			{
				id: "rec-sl-due",
				orgId: "org-1",
				studentId: "stu:1",
				eventType: "session_link_reminder",
				eventGroup: "schedule",
				idempotencyKey: "session_link_reminder:cls:1:2026-11-20:19:00:stu:1",
				title: "Due",
				body: "Zoom link",
				channels: "email",
				recipientEmail: "due@example.com",
				refType: "lesson",
				refId: "cls:1:2026-11-20",
				status: "queued",
				createdAt: new Date(testNowMs - 19 * 60_000),
			},
			{
				id: "rec-sl-early",
				orgId: "org-1",
				studentId: "stu:1",
				eventType: "session_link_reminder",
				eventGroup: "schedule",
				idempotencyKey: "session_link_reminder:cls:1:2026-11-20:23:00:stu:1",
				title: "Early",
				body: "Zoom link",
				channels: "email",
				recipientEmail: "due@example.com",
				refType: "lesson",
				refId: "cls:1:2026-11-20",
				status: "queued",
				createdAt: new Date(testNowMs - 18 * 60_000),
			},
			{
				id: "rec-sl-malformed",
				orgId: "org-1",
				studentId: "stu:1",
				eventType: "session_link_reminder",
				eventGroup: "schedule",
				idempotencyKey: "session_link_reminder:2026-11-20:19:00:stu:1",
				title: "Malformed",
				body: "Zoom link",
				channels: "email",
				recipientEmail: "due@example.com",
				refType: "lesson",
				refId: "2026-11-20",
				status: "queued",
				createdAt: new Date(testNowMs - 17 * 60_000),
			},
			{
				id: "rec-sl-removed",
				orgId: "org-1",
				studentId: "stu-removed",
				eventType: "session_link_reminder",
				eventGroup: "schedule",
				idempotencyKey:
					"session_link_reminder:cls:1:2026-11-20:19:00:stu-removed",
				title: "Removed student",
				body: "Zoom link",
				channels: "email",
				recipientEmail: "rem@example.com",
				refType: "lesson",
				refId: "cls:1:2026-11-20",
				status: "queued",
				createdAt: new Date(testNowMs - 17 * 60_000),
			},
			{
				id: "rec-sl-cancelled",
				orgId: "org-1",
				studentId: "stu-cancel",
				eventType: "session_link_reminder",
				eventGroup: "schedule",
				idempotencyKey:
					"session_link_reminder:cls:1:2026-11-20:19:00:stu-cancel",
				title: "Cancelled lesson",
				body: "Zoom link",
				channels: "email",
				recipientEmail: "can@example.com",
				refType: "lesson",
				refId: "cls:1:2026-11-20",
				status: "queued",
				createdAt: new Date(testNowMs - 17 * 60_000),
			},
			{
				id: "rec-sl-paused",
				orgId: "org-1",
				studentId: "stu-paused",
				eventType: "session_link_reminder",
				eventGroup: "schedule",
				idempotencyKey:
					"session_link_reminder:cls-paused:2026-11-20:19:00:stu-paused",
				title: "Paused class",
				body: "Zoom link",
				channels: "email",
				recipientEmail: "pau@example.com",
				refType: "lesson",
				refId: "cls-paused:2026-11-20",
				status: "queued",
				createdAt: new Date(testNowMs - 17 * 60_000),
			},
			{
				id: "rec-after-sl",
				orgId: "org-1",
				studentId: "stu:1",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade:after-sl",
				title: "Grade after expired SL",
				body: "Grade",
				channels: "email",
				recipientEmail: "due@example.com",
				status: "queued",
				createdAt: new Date(testNowMs - 16 * 60_000),
			},
		]);

		const sentKeys: string[] = [];
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		try {
			const res = await runStuckNotificationRecoveryCron({
				db,
				mailer: {
					send: async (input) => {
						sentKeys.push(input.idempotencyKey ?? "");
					},
				},
				now: () => new Date(testNowMs),
				sendIntervalMs: 0,
			});

			// Chỉ gửi rec-sl-due và rec-after-sl (không bị 35 dòng hết hạn chặn đói)
			expect(sentKeys).toEqual(["rec-sl-due", "rec-after-sl"]);
			expect(res.retriedSent).toBe(2);
			expect(res.failedExpiredSessionLink).toBe(39); // 35 expired + 1 malformed + 3 revoked/cancelled/paused

			const [earlyRow] = await libsql
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.id, "rec-sl-early"));
			expect(earlyRow?.status).toBe("queued");

			for (const id of [
				"rec-sl-malformed",
				"rec-sl-removed",
				"rec-sl-cancelled",
				"rec-sl-paused",
			]) {
				const [row] = await libsql
					.select()
					.from(schema.notificationRecord)
					.where(eq(schema.notificationRecord.id, id));
				expect(row?.status).toBe("failed");
				expect(row?.lastError).toContain(
					NOTIFICATION_ERROR_CODES.DELIVERY_FAILED,
				);
			}
		} finally {
			infoSpy.mockRestore();
		}
	});

	test("Kịch bản 8: dữ liệu bẩn (in_app, email khoảng trắng, channels rỗng, retryCount >= 3, queued đã có sentAt)", async () => {
		const { db, libsql } = await createTestContext();
		await seedOrgAndStudent(libsql);

		const now = new Date(BASE_NOW_MS);
		const readAt = new Date(BASE_NOW_MS - 18 * 60_000);
		const prevSentAt = new Date(BASE_NOW_MS - 19 * 60_000);

		await libsql.insert(schema.notificationRecord).values([
			{
				id: "rec-dirty-inapp-unread",
				orgId: "org-1",
				studentId: "stu-1",
				eventType: "placement_submitted",
				eventGroup: "assignment",
				idempotencyKey: "dirty:inapp:1",
				title: "InApp Unread",
				body: "B",
				channels: "in_app",
				status: "queued",
				createdAt: new Date(BASE_NOW_MS - 20 * 60_000),
			},
			{
				id: "rec-dirty-inapp-read",
				orgId: "org-1",
				studentId: "stu-1",
				eventType: "placement_submitted",
				eventGroup: "assignment",
				idempotencyKey: "dirty:inapp:2",
				title: "InApp Read",
				body: "B",
				channels: "in_app",
				status: "queued",
				readAt,
				createdAt: new Date(BASE_NOW_MS - 20 * 60_000),
			},
			{
				id: "rec-dirty-ws-email",
				orgId: "org-1",
				studentId: "stu-1",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "dirty:ws",
				title: "WS Email",
				body: "B",
				channels: "email,in_app",
				recipientEmail: "   ",
				status: "queued",
				createdAt: new Date(BASE_NOW_MS - 20 * 60_000),
			},
			{
				id: "rec-dirty-nochan",
				orgId: "org-1",
				studentId: "stu-1",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "dirty:nochan",
				title: "No Chan",
				body: "B",
				channels: "",
				recipientEmail: "student@example.com",
				status: "queued",
				createdAt: new Date(BASE_NOW_MS - 20 * 60_000),
			},
			{
				id: "rec-dirty-maxretry",
				orgId: "org-1",
				studentId: "stu-1",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "dirty:maxretry",
				title: "Max Retry",
				body: "B",
				channels: "email",
				recipientEmail: "student@example.com",
				status: "queued",
				retryCount: 3,
				lastError: "429 rate limited",
				createdAt: new Date(BASE_NOW_MS - 20 * 60_000),
			},
			{
				id: "rec-dirty-alreadysent",
				orgId: "org-1",
				studentId: "stu-1",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "dirty:alreadysent",
				title: "Already Sent",
				body: "B",
				channels: "email",
				recipientEmail: "student@example.com",
				status: "queued",
				sentAt: prevSentAt,
				createdAt: new Date(BASE_NOW_MS - 20 * 60_000),
			},
		]);

		const mailerSend = vi.fn(async () => {});
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		try {
			const res = await runStuckNotificationRecoveryCron({
				db,
				mailer: { send: mailerSend },
				now: () => now,
				sendIntervalMs: 0,
			});

			expect(mailerSend).not.toHaveBeenCalled();
			expect(res.finalizedInApp).toBe(3); // 2 in_app + 1 already sent
			expect(res.failedUndeliverable).toBe(3); // ws-email + nochan + maxretry

			const [rInApp1] = await libsql
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.id, "rec-dirty-inapp-unread"));
			const [rInApp2] = await libsql
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.id, "rec-dirty-inapp-read"));
			const [rSent] = await libsql
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.id, "rec-dirty-alreadysent"));
			expect(rInApp1?.status).toBe("sent");
			expect(rInApp1?.sentAt?.getTime()).toBe(now.getTime());
			expect(rInApp2?.status).toBe("read");
			expect(rSent?.status).toBe("sent");
			expect(rSent?.sentAt?.getTime()).toBe(prevSentAt.getTime());

			const [rMaxRetry] = await libsql
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.id, "rec-dirty-maxretry"));
			expect(rMaxRetry?.status).toBe("failed");
			expect(rMaxRetry?.lastError).toBe(
				`${NOTIFICATION_ERROR_CODES.DELIVERY_FAILED}: 429 rate limited`,
			);
		} finally {
			infoSpy.mockRestore();
		}
	});

	test("Kịch bản 9, 10 & 11: giới hạn batch 15 (cũ nhất trước, clamp 0/NaN), tickBudgetMs dừng sớm, CAS race safety và D1 <= 100 bind params trên execute + batch", async () => {
		const ctx = await createTestContext();
		const { db, libsql, executed } = ctx;
		await seedOrgAndStudent(libsql);

		// 20 dòng kẹt ở [15m, 2h) + 2 dòng sẽ fail để kiểm tra cả db.batch trong Proxy
		await libsql.insert(schema.notificationRecord).values([
			...Array.from({ length: 20 }, (_, i) => ({
				id: `rec-batch-${String(i).padStart(2, "0")}`,
				orgId: "org-1",
				studentId: "stu-1",
				eventType: "grade_returned" as const,
				eventGroup: "assignment" as const,
				idempotencyKey: `grade:batch:${i}`,
				title: `Batch ${i}`,
				body: "Body",
				channels: "email",
				recipientEmail: `stu${String(i).padStart(2, "0")}@example.com`,
				status: "queued" as const,
				createdAt: new Date(
					BASE_NOW_MS - STUCK_QUEUED_THRESHOLD_MS - (20 - i) * 60_000,
				),
			})),
			{
				id: "rec-batch-fail-ws",
				orgId: "org-1",
				studentId: "stu-1",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade:batch:fail-ws",
				title: "Fail WS",
				body: "Body",
				channels: "email",
				recipientEmail: "",
				status: "queued",
				createdAt: new Date(BASE_NOW_MS - 30 * 60_000),
			},
		]);

		const sentRecipients: string[] = [];
		let fakeClockMs = 0;
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		try {
			// Với autoRetryBatchLimit: 0 (clamp về 1) và 20 dòng -> chỉ gửi đúng 1 dòng cũ nhất
			const clampedZero = await runStuckNotificationRecoveryCron({
				db,
				mailer: {
					send: async (input) => {
						sentRecipients.push(input.to);
					},
				},
				autoRetryBatchLimit: 0,
				now: () => new Date(BASE_NOW_MS),
				sendIntervalMs: 0,
			});
			expect(clampedZero.retriedAttempted).toBe(1);
			expect(sentRecipients).toEqual(["stu00@example.com"]);
			expect(clampedZero.failedUndeliverable).toBe(1);

			// Bây giờ còn 19 dòng (01..19): mặc định AUTO_RETRY_BATCH_LIMIT = 15, thêm budgetMs dừng sau 3 email
			sentRecipients.length = 0;
			ctx.startRecording();
			const res = await runStuckNotificationRecoveryCron({
				db,
				mailer: {
					send: async (input) => {
						sentRecipients.push(input.to);
						fakeClockMs += 1_000;
					},
				},
				now: () => new Date(BASE_NOW_MS),
				sendIntervalMs: 0,
				tickBudgetMs: 2_500,
				monotonicNow: () => fakeClockMs,
			});
			ctx.stopRecording();

			expect(AUTO_RETRY_BATCH_LIMIT).toBe(15);
			expect(sentRecipients).toEqual([
				"stu01@example.com",
				"stu02@example.com",
				"stu03@example.com",
			]);
			expect(res.retriedAttempted).toBe(15);
			expect(res.retriedSent).toBe(3);
			expect(res.retriedStillQueued).toBe(12);

			// Kịch bản 11: kiểm tra Proxy ghi nhận cả SELECT lẫn UPDATE (từ db.batch / deliver) và <= 100 bind params
			// Chạy thêm 1 dòng old để kích hoạt Pha A db.batch trong lúc recording
			await libsql.insert(schema.notificationRecord).values({
				id: "rec-batch-old-trace",
				orgId: "org-1",
				studentId: "stu-1",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade:batch:old-trace",
				title: "Old Trace",
				body: "Body",
				channels: "email",
				recipientEmail: "trace@example.com",
				status: "queued",
				createdAt: new Date(BASE_NOW_MS - MAX_AUTO_RETRY_AGE_MS - 60_000),
			});
			ctx.startRecording();
			await runStuckNotificationRecoveryCron({
				db,
				mailer: { send: async () => {} },
				now: () => new Date(BASE_NOW_MS),
				sendIntervalMs: 0,
			});
			ctx.stopRecording();

			expect(executed.some((q) => q.sql.toLowerCase().includes("select"))).toBe(
				true,
			);
			expect(executed.some((q) => q.sql.toLowerCase().includes("update"))).toBe(
				true,
			);
			for (const stmt of executed) {
				expect(stmt.paramCount).toBeLessThanOrEqual(100);
			}

			// Kịch bản 10: CAS race safety — giả lập dòng đã bị gửi / tăng epoch giữa lúc chạy
			await libsql.insert(schema.notificationRecord).values({
				id: "rec-cas-race",
				orgId: "org-1",
				studentId: "stu-1",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade:cas:race",
				title: "CAS Race",
				body: "Body",
				channels: "email",
				recipientEmail: "cas@example.com",
				status: "queued",
				resendEpoch: 0,
				createdAt: new Date(BASE_NOW_MS - MAX_AUTO_RETRY_AGE_MS - 60_000),
			});
			const raceProxyDb = new Proxy(db, {
				get(target, prop) {
					if (prop === "batch") {
						return async (
							stmts: Parameters<Db["batch"]>[0],
						): Promise<unknown> => {
							// Ngay trước khi Pha A batch UPDATE chạy, giả lập luồng khác đã resend -> tăng epoch & status='sent'
							await libsql
								.update(schema.notificationRecord)
								.set({ status: "sent", resendEpoch: 1 })
								.where(
									and(
										eq(schema.notificationRecord.id, "rec-cas-race"),
										eq(schema.notificationRecord.resendEpoch, 0),
									),
								);
							return target.batch(stmts);
						};
					}
					const value: unknown = Reflect.get(target, prop, target);
					return typeof value === "function"
						? (value as (...args: unknown[]) => unknown).bind(target)
						: value;
				},
			});
			const raceRes = await runStuckNotificationRecoveryCron({
				db: raceProxyDb,
				now: () => new Date(BASE_NOW_MS),
				sendIntervalMs: 0,
			});
			expect(raceRes.failedExpired).toBe(0);
			const [raceRow] = await libsql
				.select()
				.from(schema.notificationRecord)
				.where(eq(schema.notificationRecord.id, "rec-cas-race"));
			expect(raceRow?.status).toBe("sent");
			expect(raceRow?.resendEpoch).toBe(1);
		} finally {
			ctx.stopRecording();
			infoSpy.mockRestore();
		}
	});
});
