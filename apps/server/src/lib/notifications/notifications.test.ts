import { fileURLToPath } from "node:url";
import { createClient, type InArgs, type InStatement } from "@libsql/client";
import { NOTIFICATION_ERROR_CODES } from "@teacher-os/api/contracts";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import { user as authUser } from "@teacher-os/db/schema/auth";
import * as schema from "@teacher-os/db/schema/index";
import { membership } from "@teacher-os/db/schema/membership";
import { notificationRecord } from "@teacher-os/db/schema/notification-record";
import { organization } from "@teacher-os/db/schema/organization";
import { student } from "@teacher-os/db/schema/student";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { and, DrizzleQueryError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeAll, describe, expect, test, vi } from "vitest";
import type { Db } from "../../app";
import {
	buildDeliveryIdempotencyKey,
	deliverNotifications,
	renderHtml,
	renderText,
	sanitizeDeliveryError,
} from "./deliver";
import {
	DEFAULT_EMIT_SEND_INTERVAL_MS,
	emitNotifications,
	resolveNotificationSendIntervalMs,
} from "./emit";
import { enqueueNotifications } from "./enqueue";
import {
	buildOrgInvitationEmail,
	buildStudentPortalInviteEmail,
} from "./invite-email";
import {
	clampRequeueBatchLimit,
	requeueFailedNotifications,
	requeueSingleFailedNotification,
} from "./requeue";
import {
	classOpeningConfirmedEvents,
	dailyDeadlineReminderEvent,
	holidayCreatedEvents,
	invoiceIssuedEvent,
	placementSubmittedEvent,
	renderDailyDeadlineReminderHtml,
	renderDailyDeadlineReminderText,
	tuitionReminderEvent,
} from "./templates";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../../packages/db/src/migrations", import.meta.url).href,
);

function fakeMailer(impl: Mailer["send"] = async () => {}): Mailer {
	return { send: impl };
}

describe("notifications service (#454 phase 2)", () => {
	const client = createClient({ url: "file::memory:" });
	const libsql = drizzle(client, { schema });
	let db: Db;

	beforeAll(async () => {
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
		db = libsql as unknown as Db;
	});

	async function seedOrg(orgId: string, name: string) {
		await libsql.insert(organization).values({ id: orgId, name });
	}

	async function seedOwner(orgId: string, userId: string, email: string) {
		await libsql.insert(authUser).values({ id: userId, name: "Owner", email });
		await libsql.insert(membership).values({
			id: crypto.randomUUID(),
			orgId,
			userId,
			role: "owner",
		});
	}

	async function seedStudent(orgId: string, studentId: string, email: string) {
		await libsql.insert(student).values({
			id: studentId,
			orgId,
			name: `Student ${studentId}`,
			email,
		});
	}

	async function rowsOf(studentId: string) {
		return libsql
			.select()
			.from(notificationRecord)
			.where(eq(notificationRecord.studentId, studentId));
	}

	async function rowOf(studentId: string) {
		const [row] = await rowsOf(studentId);
		if (!row) throw new Error(`no notification row for ${studentId}`);
		return row;
	}

	test("enqueue 2 sự kiện → 2 dòng queued, sender_name = tên org, reply_to_email = email chủ org; enqueue lại cùng khóa → 0 dòng mới", async () => {
		await seedOrg("org-1", "Academy One");
		await seedOwner("org-1", "user-1", "owner@academy.vn");
		await seedStudent("org-1", "stu-1", "stu1@example.com");

		const events = [
			{
				studentId: "stu-1",
				eventType: "grade_returned" as const,
				idempotencyKey: "grade_returned:att-1",
				title: "Bài đã có điểm",
				body: "Xem điểm tại cổng học viên.",
				linkPath: "/assignments/a-1",
				refType: "attempt",
				refId: "att-1",
			},
			{
				studentId: "stu-1",
				eventType: "assignment_published" as const,
				idempotencyKey: "assignment_published:ca-1:stu-1",
				title: "Bài tập mới",
				body: "Bạn có bài tập mới.",
				linkPath: "/assignments/a-2",
				refType: "class_assignment",
				refId: "ca-1",
			},
		];

		const first = await enqueueNotifications(db, "org-1", events);
		expect(first.createdIds).toHaveLength(2);

		const rows = await rowsOf("stu-1");
		expect(rows).toHaveLength(2);
		for (const row of rows) {
			expect(row.status).toBe("queued");
			expect(row.channels).toBe("email,in_app");
			expect(row.senderName).toBe("Academy One");
			expect(row.replyToEmail).toBe("owner@academy.vn");
			expect(row.recipientEmail).toBe("stu1@example.com");
			expect(row.retryCount).toBe(0);
			expect(row.eventGroup).toBe(
				row.eventType === "grade_returned" ? "assignment" : "assignment",
			);
		}

		const again = await enqueueNotifications(db, "org-1", events);
		expect(again.createdIds).toHaveLength(0);
		const rowsAfter = await rowsOf("stu-1");
		expect(rowsAfter).toHaveLength(2);
	});

	test("học viên không email → in_app + sent ngay khi enqueue", async () => {
		await seedOrg("org-2", "Academy Two");
		await seedStudent("org-2", "stu-2", "");

		const { createdIds } = await enqueueNotifications(db, "org-2", [
			{
				studentId: "stu-2",
				eventType: "class_enrolled",
				idempotencyKey: "class_enrolled:enr-1",
				title: "Bạn được thêm vào lớp",
				body: "Chào mừng bạn!",
				linkPath: "/classes",
				refType: "enrollment",
				refId: "enr-1",
			},
		]);
		expect(createdIds).toHaveLength(1);

		const row = await rowOf("stu-2");
		expect(row.channels).toBe("in_app");
		expect(row.status).toBe("sent");
		expect(row.sentAt).not.toBeNull();
		expect(row.recipientEmail).toBeNull();
	});

	test("học viên thuộc org khác → bị bỏ qua", async () => {
		await seedOrg("org-3", "Academy Three");
		await seedOrg("org-4", "Other Academy");
		await seedStudent("org-4", "stu-4", "stu4@example.com");

		const { createdIds } = await enqueueNotifications(db, "org-3", [
			{
				studentId: "stu-4",
				eventType: "invoice_issued",
				idempotencyKey: "invoice_issued:inv-1",
				title: "Hóa đơn mới",
				body: "Hóa đơn đã phát hành.",
				linkPath: "/tuition",
				refType: "invoice",
				refId: "inv-1",
			},
		]);
		expect(createdIds).toHaveLength(0);
		const rows = await libsql
			.select()
			.from(notificationRecord)
			.where(eq(notificationRecord.idempotencyKey, "invoice_issued:inv-1"));
		expect(rows).toHaveLength(0);
	});

	test("deliver OK → sent + sent_at; mailer nhận replyTo + fromName đúng", async () => {
		await seedOrg("org-5", "Academy Five");
		await seedOwner("org-5", "user-5", "owner5@academy.vn");
		await seedStudent("org-5", "stu-5", "stu5@example.com");
		const { createdIds } = await enqueueNotifications(db, "org-5", [
			{
				studentId: "stu-5",
				eventType: "grade_returned",
				idempotencyKey: "grade_returned:att-5",
				title: "Bài đã có điểm",
				body: "Điểm của bạn đã có.",
				linkPath: "/assignments/a-5",
				refType: "attempt",
				refId: "att-5",
			},
		]);

		const sentInputs: Parameters<Mailer["send"]>[0][] = [];
		await deliverNotifications(
			db,
			fakeMailer(async (input) => {
				sentInputs.push(input);
			}),
			createdIds,
		);

		const row = await rowOf("stu-5");
		expect(row.status).toBe("sent");
		expect(row.sentAt).not.toBeNull();
		expect(sentInputs).toHaveLength(1);
		const sentInput = sentInputs.at(0);
		if (!sentInput) throw new Error("mailer was not called");
		expect(sentInput.to).toBe("stu5@example.com");
		expect(sentInput.subject).toBe("Bài đã có điểm");
		expect(sentInput.replyTo).toBe("owner5@academy.vn");
		expect(sentInput.fromName).toBe("Academy Five qua Cô Mỹ Dạy Tiếng Anh");
	});

	test("studentOrigin inject → link tuyệt đối trong thư (regression: env là chuỗi thô)", async () => {
		await seedOrg("org-5b", "Academy Five B");
		await seedStudent("org-5b", "stu-5b", "stu5b@example.com");
		const { createdIds } = await enqueueNotifications(db, "org-5b", [
			{
				studentId: "stu-5b",
				eventType: "invoice_issued",
				idempotencyKey: "invoice_issued:inv-5b",
				title: "Hóa đơn học phí",
				body: "Hóa đơn đã phát hành.",
				linkPath: "/tuition",
				refType: "invoice",
				refId: "inv-5b",
			},
		]);

		const sentInputs: Parameters<Mailer["send"]>[0][] = [];
		await deliverNotifications(
			db,
			fakeMailer(async (input) => {
				sentInputs.push(input);
			}),
			createdIds,
			"https://hocVien.teacheros.example",
		);

		const sentInput = sentInputs.at(0);
		if (!sentInput) throw new Error("mailer was not called");
		// Link tuyệt đối = origin + linkPath, không lấy ký tự đầu của chuỗi env.
		expect(sentInput.text).toContain(
			"https://hocVien.teacheros.example/tuition",
		);
		expect(sentInput.html).toContain(
			"https://hocVien.teacheros.example/tuition",
		);
	});

	test("mailer luôn ném lỗi → thử đủ 3 lượt rồi chuyển failed kèm E-selfomy-alignment-010, redact secret và cắt ≤ 500 ký tự", async () => {
		await seedOrg("org-6", "Academy Six");
		await seedStudent("org-6", "stu-6", "stu6@example.com");
		const { createdIds } = await enqueueNotifications(db, "org-6", [
			{
				studentId: "stu-6",
				eventType: "tuition_reminder",
				idempotencyKey: "tuition_reminder:inv-6:2026-10-26",
				title: "Nhắc học phí",
				body: "Hóa đơn đến hạn.",
				linkPath: "/tuition",
				refType: "invoice",
				refId: "inv-6",
			},
		]);

		let attempts = 0;
		const longTail = "x".repeat(600);
		await deliverNotifications(
			db,
			fakeMailer(async () => {
				attempts += 1;
				throw new Error(
					`resend send failed: 500 boom Authorization: Bearer re_live_secret12345 ${longTail}`,
				);
			}),
			createdIds,
			"",
			{ retryDelaysMs: [0, 0] },
		);

		expect(attempts).toBe(3);
		const row = await rowOf("stu-6");
		expect(row.status).toBe("failed");
		expect(row.retryCount).toBe(3);
		expect(
			row.lastError?.startsWith(
				`${NOTIFICATION_ERROR_CODES.DELIVERY_FAILED}: `,
			),
		).toBe(true);
		expect(row.lastError).toContain("resend send failed: 500 boom");
		expect(row.lastError ?? "").not.toContain("re_live_secret12345");
		expect((row.lastError ?? "").length).toBeLessThanOrEqual(500);
	});

	test("mailer lỗi 2 lần đầu rồi lần 3 thành công → sent, retry_count = 2, xóa last_error = null", async () => {
		await seedOrg("org-6b", "Academy Six B");
		await seedStudent("org-6b", "stu-6b", "stu6b@example.com");
		const { createdIds } = await enqueueNotifications(db, "org-6b", [
			{
				studentId: "stu-6b",
				eventType: "tuition_reminder",
				idempotencyKey: "tuition_reminder:inv-6b:2026-10-26",
				title: "Nhắc học phí",
				body: "Hóa đơn đến hạn.",
				linkPath: "/tuition",
				refType: "invoice",
				refId: "inv-6b",
			},
		]);

		let attempts = 0;
		await deliverNotifications(
			db,
			fakeMailer(async () => {
				attempts += 1;
				if (attempts <= 2) {
					throw new Error(`temporary smtp error #${attempts}`);
				}
			}),
			createdIds,
			"",
			{ retryDelaysMs: [0, 0] },
		);

		expect(attempts).toBe(3);
		const row = await rowOf("stu-6b");
		expect(row.status).toBe("sent");
		expect(row.retryCount).toBe(2);
		expect(row.lastError).toBeNull();
		expect(row.sentAt).not.toBeNull();
	});

	test("batch 2 bản ghi, chỉ 1 lỗi → bản ghi OK chỉ gửi 1 lần ở lượt 1, không gửi lại ở lượt 2/3", async () => {
		await seedOrg("org-6c", "Academy Six C");
		await seedStudent("org-6c", "stu-6c-ok", "ok@example.com");
		await seedStudent("org-6c", "stu-6c-fail", "fail@example.com");
		const { createdIds } = await enqueueNotifications(db, "org-6c", [
			{
				studentId: "stu-6c-ok",
				eventType: "class_enrolled",
				idempotencyKey: "class_enrolled:enr-6c-ok",
				title: "Mời lớp",
				body: "Chào bạn",
				linkPath: "/classes/c1",
				refType: "enrollment",
				refId: "enr-6c-ok",
			},
			{
				studentId: "stu-6c-fail",
				eventType: "class_enrolled",
				idempotencyKey: "class_enrolled:enr-6c-fail",
				title: "Mời lớp",
				body: "Chào bạn",
				linkPath: "/classes/c1",
				refType: "enrollment",
				refId: "enr-6c-fail",
			},
		]);

		const callsByTo: Record<string, number> = {};
		await deliverNotifications(
			db,
			fakeMailer(async (input) => {
				callsByTo[input.to] = (callsByTo[input.to] ?? 0) + 1;
				if (input.to === "fail@example.com") {
					throw new Error("mailbox unavailable");
				}
			}),
			createdIds,
			"",
			{ retryDelaysMs: [0, 0] },
		);

		expect(callsByTo["ok@example.com"]).toBe(1);
		expect(callsByTo["fail@example.com"]).toBe(3);
		expect((await rowOf("stu-6c-ok")).status).toBe("sent");
		expect((await rowOf("stu-6c-fail")).status).toBe("failed");
	});

	test("bản ghi đã failed hoặc retry_count >= 3 → deliverNotifications không gọi mailer thêm", async () => {
		await seedOrg("org-6d", "Academy Six D");
		await seedStudent("org-6d", "stu-6d", "stu6d@example.com");
		const { createdIds } = await enqueueNotifications(db, "org-6d", [
			{
				studentId: "stu-6d",
				eventType: "class_enrolled",
				idempotencyKey: "class_enrolled:enr-6d",
				title: "Mời lớp",
				body: "Chào bạn",
				linkPath: "/classes/c1",
				refType: "enrollment",
				refId: "enr-6d",
			},
		]);
		const id = createdIds[0];
		if (!id) throw new Error("missing id");
		await libsql
			.update(notificationRecord)
			.set({ retryCount: 3, status: "queued" })
			.where(eq(notificationRecord.id, id));

		let calls = 0;
		await deliverNotifications(
			db,
			fakeMailer(async () => {
				calls += 1;
			}),
			createdIds,
			"",
			{ retryDelaysMs: [0, 0] },
		);
		expect(calls).toBe(0);
	});

	test("read_at có sẵn → deliver chuyển thẳng read", async () => {
		await seedOrg("org-7", "Academy Seven");
		await seedStudent("org-7", "stu-7", "stu7@example.com");
		const { createdIds } = await enqueueNotifications(db, "org-7", [
			{
				studentId: "stu-7",
				eventType: "assignment_published",
				idempotencyKey: "assignment_published:ca-7:stu-7",
				title: "Bài tập mới",
				body: "Bạn có bài tập mới.",
				linkPath: "/assignments/a-7",
				refType: "class_assignment",
				refId: "ca-7",
			},
		]);
		// Học viên đọc in-app trước khi email kịp gửi.
		const queuedId = createdIds.at(0);
		if (!queuedId) throw new Error("enqueue created no rows");
		await libsql
			.update(notificationRecord)
			.set({ readAt: new Date(), status: "queued" })
			.where(eq(notificationRecord.id, queuedId));

		await deliverNotifications(db, fakeMailer(), createdIds);

		const row = await rowOf("stu-7");
		expect(row.status).toBe("read");
		expect(row.readAt).not.toBeNull();
		expect(row.sentAt).not.toBeNull();
	});

	test("deliver bỏ qua id không tồn tại / đã sent", async () => {
		let calls = 0;
		await deliverNotifications(db, fakeMailer(), []);
		await deliverNotifications(
			db,
			fakeMailer(async () => {
				calls += 1;
			}),
			["no-such-id"],
		);
		expect(calls).toBe(0);
	});

	test("emitNotifications khi enqueue ném → không ném ra ngoài", async () => {
		const brokenDb = {
			select: () => {
				throw new Error("db down");
			},
		} as unknown as Db;
		await expect(
			emitNotifications({ db: brokenDb, mailer: fakeMailer() }, "org-x", [
				{
					studentId: "stu-x",
					eventType: "class_enrolled",
					idempotencyKey: "class_enrolled:enr-x",
					title: "T",
					body: "B",
					linkPath: "/",
					refType: "enrollment",
					refId: "enr-x",
				},
			]),
		).resolves.toEqual({ createdIds: [], queuedEmailIds: [] });
	});

	test("emitNotifications không có runInBackground → deliver await tuần tự", async () => {
		await seedOrg("org-8", "Academy Eight");
		await seedStudent("org-8", "stu-8", "stu8@example.com");
		let sent = false;
		await emitNotifications(
			{
				db,
				mailer: fakeMailer(async () => {
					sent = true;
				}),
			},
			"org-8",
			[
				{
					studentId: "stu-8",
					eventType: "schedule_changed",
					idempotencyKey: "schedule_changed:c-8:2026-10-27:1:stu-8",
					title: "Lịch học thay đổi",
					body: "Buổi học đã được dời.",
					linkPath: "/schedule",
					refType: "class",
					refId: "c-8",
				},
			],
		);
		expect(sent).toBe(true);
		const row = await rowOf("stu-8");
		expect(row.status).toBe("sent");
	});

	test("channels = in_app → sent ngay khi enqueue dù học viên có email; emitNotifications không gọi mailer hay log thiếu mailer", async () => {
		await seedOrg("org-8b", "Academy Eight B");
		await seedStudent("org-8b", "stu-8b", "stu8b@example.com");

		const event = placementSubmittedEvent({
			submissionId: "sub-8b",
			studentId: "stu-8b",
		});
		const enqueueResult = await enqueueNotifications(db, "org-8b", [event]);
		expect(enqueueResult.createdIds).toHaveLength(1);
		expect(enqueueResult.queuedEmailIds).toEqual([]);

		const row = await rowOf("stu-8b");
		expect(row.eventType).toBe("placement_submitted");
		expect(row.channels).toBe("in_app");
		expect(row.status).toBe("sent");
		expect(row.sentAt).not.toBeNull();
		expect(row.recipientEmail).toBeNull();

		// emitNotifications với mailer có mặt lẫn mailer vắng mặt đều không gửi thư hay cảnh báo
		await seedStudent("org-8b", "stu-8c", "stu8c@example.com");
		await seedStudent("org-8b", "stu-8d", "stu8d@example.com");
		let mailerCalls = 0;
		await emitNotifications(
			{
				db,
				mailer: fakeMailer(async () => {
					mailerCalls += 1;
				}),
			},
			"org-8b",
			[
				placementSubmittedEvent({
					submissionId: "sub-8c",
					studentId: "stu-8c",
				}),
			],
		);
		expect(mailerCalls).toBe(0);
		const row8c = await rowOf("stu-8c");
		expect(row8c.channels).toBe("in_app");
		expect(row8c.status).toBe("sent");
		expect(row8c.recipientEmail).toBeNull();

		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			await emitNotifications(
				{
					db,
					mailer: undefined,
				},
				"org-8b",
				[
					placementSubmittedEvent({
						submissionId: "sub-8d",
						studentId: "stu-8d",
					}),
				],
			);
			expect(warnSpy).not.toHaveBeenCalled();
		} finally {
			warnSpy.mockRestore();
		}
		const row8d = await rowOf("stu-8d");
		expect(row8d.channels).toBe("in_app");
		expect(row8d.status).toBe("sent");
		expect(row8d.recipientEmail).toBeNull();
	});

	test("htmlBody và textBody được lưu nguyên vẹn và gửi trực tiếp tới mailer; bản ghi null vẫn dùng renderHtml/renderText", async () => {
		await seedOrg("org-html-1", "HTML Academy");
		await seedOwner("org-html-1", "user-html-1", "owner@html-academy.vn");
		await seedStudent("org-html-1", "stu-html-1", "rich@example.com");
		await seedStudent("org-html-1", "stu-plain-1", "plain@example.com");

		const openingEvents = classOpeningConfirmedEvents({
			classId: "cls-html-1",
			className: "IELTS Speaking Pro",
			startDate: "2026-08-10",
			scheduleRaw: JSON.stringify({
				days: [0, 3],
				start: "19:30",
				end: "21:00",
			}),
			mode: "Online",
			sessionsTotal: 16,
			version: 1,
			isUpdate: false,
			teacherNote: "Chuẩn bị micro rõ tiếng",
			orgName: "HTML Academy",
			studentOrigin: "https://student.teacheros.example",
			students: [
				{ id: "stu-html-1", name: "Student stu-html-1", hasEmail: true },
			],
		});
		const expectedRichHtml = openingEvents[0]?.htmlBody ?? "";
		const expectedRichText = openingEvents[0]?.textBody ?? "";
		expect(expectedRichHtml.length).toBeGreaterThan(100);
		expect(expectedRichText).toContain("Chào Student stu-html-1,");
		expect(expectedRichText).toContain("Chuẩn bị micro rõ tiếng");

		const plainEvent = {
			studentId: "stu-plain-1",
			eventType: "class_enrolled" as const,
			idempotencyKey: "class_enrolled:enr-plain-1",
			title: "Được mời vào lớp",
			body: "Bạn được mời tham gia lớp IELTS Speaking Pro.",
			linkPath: "/classes",
			refType: "enrollment",
			refId: "enr-plain-1",
		};

		const sentInputs: Parameters<Mailer["send"]>[0][] = [];
		const result = await emitNotifications(
			{
				db,
				mailer: fakeMailer(async (input) => {
					sentInputs.push(input);
				}),
				studentOrigin: "https://student.teacheros.example///",
			},
			"org-html-1",
			[...openingEvents, plainEvent],
		);

		expect(result.createdIds).toHaveLength(2);
		expect(result.queuedEmailIds).toHaveLength(2);

		const richRow = await rowOf("stu-html-1");
		const plainRow = await rowOf("stu-plain-1");
		expect(richRow.htmlBody).toBe(expectedRichHtml);
		expect(richRow.textBody).toBe(expectedRichText);
		expect(plainRow.htmlBody).toBeNull();
		expect(plainRow.textBody).toBeNull();

		const richSent = sentInputs.find((s) => s.to === "rich@example.com");
		const plainSent = sentInputs.find((s) => s.to === "plain@example.com");
		expect(richSent?.html).toBe(expectedRichHtml);
		expect(richSent?.text).toBe(expectedRichText);
		expect(plainSent?.html).toBe(
			renderHtml(plainEvent.body, "https://student.teacheros.example/classes"),
		);
		expect(plainSent?.text).toBe(
			renderText(plainEvent.body, "https://student.teacheros.example/classes"),
		);
	});

	test("gửi lại bản ghi failed (requeueSingleFailedNotification + deliverNotifications) giữ nguyên htmlBody và textBody đã lưu", async () => {
		await seedOrg("org-html-resend", "Resend Academy");
		await seedStudent(
			"org-html-resend",
			"stu-html-resend",
			"retry@example.com",
		);

		const openingEvents = classOpeningConfirmedEvents({
			classId: "cls-resend-1",
			className: "IELTS Writing 7.0",
			startDate: "2026-09-01",
			scheduleRaw: JSON.stringify({
				days: [1, 4],
				start: "20:00",
				end: "21:30",
			}),
			mode: "Online",
			sessionsTotal: 20,
			version: 1,
			isUpdate: false,
			teacherNote: "Đọc trước bài mẫu unit 1",
			orgName: "Resend Academy",
			studentOrigin: "https://student.teacheros.example",
			students: [{ id: "stu-html-resend", name: "Minh Quân", hasEmail: true }],
		});
		const expectedHtml = openingEvents[0]?.htmlBody ?? "";
		const expectedText = openingEvents[0]?.textBody ?? "";

		const enqueued = await enqueueNotifications(
			db,
			"org-html-resend",
			openingEvents,
		);
		const recordId = enqueued.queuedEmailIds[0];
		if (!recordId) throw new Error("expected queued email id");

		await deliverNotifications(
			db,
			fakeMailer(async () => {
				throw new Error("temporary provider outage");
			}),
			[recordId],
			"https://student.teacheros.example",
			{ retryDelaysMs: [0, 0] },
		);

		const failedRow = await rowOf("stu-html-resend");
		expect(failedRow.status).toBe("failed");
		expect(failedRow.htmlBody).toBe(expectedHtml);
		expect(failedRow.textBody).toBe(expectedText);

		const requeued = await requeueSingleFailedNotification(
			db,
			"org-html-resend",
			recordId,
		);
		expect(requeued.kind).toBe("ok");
		if (requeued.kind !== "ok") throw new Error("expected ok requeue");

		const resentInputs: Parameters<Mailer["send"]>[0][] = [];
		await deliverNotifications(
			db,
			fakeMailer(async (input) => {
				resentInputs.push(input);
			}),
			requeued.requeuedIds,
			"https://student.teacheros.example",
			{ retryDelaysMs: [0, 0] },
		);

		expect(resentInputs).toHaveLength(1);
		expect(resentInputs[0]?.html).toBe(expectedHtml);
		expect(resentInputs[0]?.text).toBe(expectedText);
		const finalRow = await rowOf("stu-html-resend");
		expect(finalRow.status).toBe("sent");
	});

	test("enqueueNotifications chia nhỏ batch insert với 12 học viên để mọi câu SQL đều ≤ 100 tham số bind (giới hạn D1)", async () => {
		const trackedClient = createClient({ url: "file::memory:" });
		const executed: Array<{ sql: string; paramCount: number }> = [];
		let recording = false;
		const rawExecute = trackedClient.execute.bind(trackedClient);
		const wrappedClient = new Proxy(trackedClient, {
			get(target, prop) {
				if (prop === "execute") {
					return (stmt: InStatement, extraArgs?: InArgs) => {
						if (recording) {
							const sqlText = typeof stmt === "string" ? stmt : stmt.sql;
							const bound = typeof stmt === "string" ? extraArgs : stmt.args;
							const paramCount = Array.isArray(bound)
								? bound.length
								: bound
									? Object.keys(bound).length
									: 0;
							executed.push({ sql: sqlText, paramCount });
						}
						return typeof stmt === "string"
							? rawExecute(stmt, extraArgs)
							: rawExecute(stmt);
					};
				}
				const value: unknown = Reflect.get(target, prop, target);
				return typeof value === "function"
					? (value as (...args: unknown[]) => unknown).bind(target)
					: value;
			},
		});
		const trackedLibsql = drizzle(wrappedClient, { schema });
		await migrateTestDb(trackedLibsql, { migrationsFolder: MIGRATIONS_DIR });
		const trackedDb = trackedLibsql as unknown as Db;

		await trackedLibsql
			.insert(organization)
			.values({ id: "org-d1-chunk", name: "D1 Chunk Academy" });
		const studentList = Array.from({ length: 12 }, (_, idx) => ({
			id: `stu-d1-${idx + 1}`,
			name: `Học viên ${idx + 1}`,
			email: `stu-d1-${idx + 1}@example.com`,
		}));
		for (const s of studentList) {
			await trackedLibsql.insert(student).values({
				id: s.id,
				orgId: "org-d1-chunk",
				name: s.name,
				email: s.email,
			});
		}

		const openingEvents = classOpeningConfirmedEvents({
			classId: "cls-d1-12",
			className: "IELTS Batch 12",
			startDate: "2026-10-05",
			scheduleRaw: JSON.stringify({
				days: [0, 2, 4],
				start: "19:00",
				end: "20:30",
			}),
			mode: "Online",
			sessionsTotal: 24,
			version: 1,
			isUpdate: false,
			teacherNote: "Kiểm tra chia batch 4 dòng mỗi lần INSERT",
			orgName: "D1 Chunk Academy",
			studentOrigin: "https://student.teacheros.example",
			students: studentList.map((s) => ({
				id: s.id,
				name: s.name,
				hasEmail: true,
			})),
		});

		recording = true;
		try {
			const res = await enqueueNotifications(
				trackedDb,
				"org-d1-chunk",
				openingEvents,
			);
			expect(res.createdIds).toHaveLength(12);
			expect(res.queuedEmailIds).toHaveLength(12);
		} finally {
			recording = false;
		}

		const insertStatements = executed.filter((q) =>
			q.sql.toLowerCase().includes('insert into "notification_record"'),
		);
		expect(insertStatements).toHaveLength(3);
		for (const stmt of executed) {
			expect(stmt.paramCount).toBeLessThanOrEqual(100);
		}
		for (const stmt of insertStatements) {
			expect(stmt.paramCount).toBeGreaterThan(0);
			expect(stmt.paramCount).toBeLessThanOrEqual(100);
		}

		const persisted = await trackedLibsql
			.select()
			.from(notificationRecord)
			.where(eq(notificationRecord.orgId, "org-d1-chunk"));
		expect(persisted).toHaveLength(12);
		for (const row of persisted) {
			expect(row.htmlBody).toContain("<!DOCTYPE html>");
			expect(row.textBody).toContain(
				"Kiểm tra chia batch 4 dòng mỗi lần INSERT",
			);
		}
	});

	test("emitNotifications ẩn bí mật/raw error khi log lỗi ở cả nhánh sync và runInBackground", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const brokenDb = {
				select: () => {
					throw new Error(
						"query failed Authorization: Bearer re_live_secret_token_999",
					);
				},
			} as unknown as Db;

			await emitNotifications(
				{ db: brokenDb, mailer: fakeMailer() },
				"org-redact",
				[
					{
						studentId: "stu-redact",
						eventType: "class_enrolled",
						idempotencyKey: "class_enrolled:enr-redact",
						title: "T",
						body: "B",
						linkPath: "/classes",
						refType: "enrollment",
						refId: "enr-redact",
					},
				],
			);

			expect(errorSpy).toHaveBeenCalledTimes(1);
			const loggedArgs = errorSpy.mock.calls[0] ?? [];
			expect(typeof loggedArgs[1]).toBe("string");
			expect(String(loggedArgs[1])).toContain("Bearer [REDACTED]");
			expect(String(loggedArgs[1])).not.toContain("re_live_secret_token_999");

			errorSpy.mockClear();
			await seedOrg("org-redact-bg", "Redact BG");
			await seedStudent("org-redact-bg", "stu-redact-bg", "bg@example.com");

			let bgPromise: Promise<unknown> | undefined;
			let selectCount = 0;
			const failingSelectDb = new Proxy(db, {
				get(target, prop, receiver) {
					if (prop === "select") {
						return (...args: unknown[]) => {
							selectCount += 1;
							if (selectCount > 3) {
								throw new Error(
									"bg db failed re_live_bg_secret_456 Authorization: Bearer topsecret",
								);
							}
							return (target.select as (...a: unknown[]) => unknown)(...args);
						};
					}
					return Reflect.get(target, prop, receiver);
				},
			}) as Db;

			await emitNotifications(
				{
					db: failingSelectDb,
					mailer: fakeMailer(),
					runInBackground: (promise) => {
						bgPromise = promise;
					},
				},
				"org-redact-bg",
				[
					{
						studentId: "stu-redact-bg",
						eventType: "class_enrolled",
						idempotencyKey: "class_enrolled:enr-redact-bg",
						title: "T",
						body: "B",
						linkPath: "/classes",
						refType: "enrollment",
						refId: "enr-redact-bg",
					},
				],
			);
			await bgPromise;
			expect(errorSpy).toHaveBeenCalledTimes(1);
			const bgLoggedArgs = errorSpy.mock.calls[0] ?? [];
			expect(typeof bgLoggedArgs[1]).toBe("string");
			expect(String(bgLoggedArgs[1])).not.toContain("re_live_bg_secret_456");
			expect(String(bgLoggedArgs[1])).not.toContain("topsecret");
		} finally {
			errorSpy.mockRestore();
		}
	});

	test("channels = email: queues with htmlBody/textBody when student has email and skips when email is empty", async () => {
		await seedOrg("org-email-only", "Email Only Academy");
		await seedOwner("org-email-only", "owner-email-only", "teacher@academy.vn");
		await seedStudent("org-email-only", "stu-eo-1", "  minh@example.com  ");
		await seedStudent("org-email-only", "stu-eo-2", "   ");

		const eventWithEmail = dailyDeadlineReminderEvent({
			studentId: "stu-eo-1",
			studentName: "Minh",
			dateISO: "2026-05-15",
			studentOrigin: "https://lms.msmy.io.vn/student",
			homework: [
				{
					assignmentId: "hw-eo-1",
					title: "Writing Task 1",
					className: "IELTS 6.5",
					dueTimeLabel: "21:00",
				},
			],
			selfStudy: [],
		});
		const eventNoEmail = dailyDeadlineReminderEvent({
			studentId: "stu-eo-2",
			studentName: "Nam",
			dateISO: "2026-05-15",
			studentOrigin: "https://lms.msmy.io.vn/student",
			homework: [
				{
					assignmentId: "hw-eo-1",
					title: "Writing Task 1",
					className: "IELTS 6.5",
					dueTimeLabel: "21:00",
				},
			],
			selfStudy: [],
		});

		const result = await enqueueNotifications(db, "org-email-only", [
			eventWithEmail,
			eventNoEmail,
		]);
		expect(result.createdIds).toHaveLength(1);
		expect(result.queuedEmailIds).toHaveLength(1);

		const saved = await rowOf("stu-eo-1");
		expect(saved.channels).toBe("email");
		expect(saved.status).toBe("queued");
		expect(saved.sentAt).toBeNull();
		expect(saved.recipientEmail).toBe("minh@example.com");
		expect(saved.htmlBody).toBe(eventWithEmail.htmlBody);
		expect(saved.textBody).toBe(eventWithEmail.textBody);

		const skippedRows = await rowsOf("stu-eo-2");
		expect(skippedRows).toHaveLength(0);
	});

	test("deliverNotifications paces consecutive email sends using sendIntervalMs", async () => {
		await seedOrg("org-pace", "Paced Academy");
		const events = [];
		for (let i = 1; i <= 3; i += 1) {
			const studentId = `stu-pace-${i}`;
			await seedStudent("org-pace", studentId, `pace${i}@example.com`);
			events.push(
				dailyDeadlineReminderEvent({
					studentId,
					studentName: `Hoc Vien ${i}`,
					dateISO: "2026-05-15",
					studentOrigin: "https://lms.msmy.io.vn/student",
					homework: [
						{
							assignmentId: `hw-pace-${i}`,
							title: `Task ${i}`,
							className: "IELTS",
							dueTimeLabel: "20:00",
						},
					],
					selfStudy: [],
				}),
			);
		}

		const { queuedEmailIds } = await enqueueNotifications(
			db,
			"org-pace",
			events,
		);
		const sleepDelays: number[] = [];
		const timeoutSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
			fn: unknown,
			ms?: number,
		) => {
			sleepDelays.push(ms ?? 0);
			if (typeof fn === "function") (fn as () => void)();
			return 0 as unknown as ReturnType<typeof setTimeout>;
		}) as typeof setTimeout);

		try {
			await deliverNotifications(
				db,
				fakeMailer(),
				queuedEmailIds,
				"https://lms.msmy.io.vn/student",
				{ sendIntervalMs: 550 },
			);
		} finally {
			timeoutSpy.mockRestore();
		}

		expect(sleepDelays).toEqual([550, 550]);
	});

	test("emitNotifications spaces consecutive background emails by 550ms and honors explicit sendIntervalMs override", async () => {
		await seedOrg("org-emit-pace", "Emit Pace Academy");
		const makeEvents = async (prefix: string) => {
			const events = [];
			for (let i = 1; i <= 3; i += 1) {
				const studentId = `${prefix}-stu-${i}`;
				await seedStudent(
					"org-emit-pace",
					studentId,
					`${prefix}${i}@example.com`,
				);
				events.push({
					studentId,
					eventType: "class_enrolled" as const,
					idempotencyKey: `class_enrolled:${prefix}:${i}`,
					title: `Notice ${i}`,
					body: `Body ${i}`,
					linkPath: "/classes",
					refType: "enrollment",
					refId: `${prefix}-${i}`,
				});
			}
			return events;
		};

		const sleepDelays: number[] = [];
		const timeoutSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
			fn: unknown,
			ms?: number,
		) => {
			sleepDelays.push(ms ?? 0);
			if (typeof fn === "function") (fn as () => void)();
			return 0 as unknown as ReturnType<typeof setTimeout>;
		}) as typeof setTimeout);

		try {
			let bgPromise: Promise<unknown> | undefined;
			await emitNotifications(
				{
					db,
					mailer: fakeMailer(),
					runInBackground: (promise) => {
						bgPromise = promise;
					},
				},
				"org-emit-pace",
				await makeEvents("bg-default"),
			);
			await bgPromise;
			expect(sleepDelays).toEqual([550, 550]);

			sleepDelays.length = 0;
			let bgOverridePromise: Promise<unknown> | undefined;
			await emitNotifications(
				{
					db,
					mailer: fakeMailer(),
					sendIntervalMs: 0,
					runInBackground: (promise) => {
						bgOverridePromise = promise;
					},
				},
				"org-emit-pace",
				await makeEvents("bg-zero"),
			);
			await bgOverridePromise;
			expect(sleepDelays).toEqual([]);
		} finally {
			timeoutSpy.mockRestore();
		}
	});

	test("daily_deadline_reminder requeue resend preserves channels=email and digest HTML/text", async () => {
		await seedOrg("org-digest", "Digest Academy");
		await seedOwner("org-digest", "owner-digest", "owner@digest.vn");
		await seedStudent("org-digest", "stu-digest", "digest@example.com");

		const event = dailyDeadlineReminderEvent({
			studentId: "stu-digest",
			studentName: "Quỳnh",
			dateISO: "2026-05-15",
			studentOrigin: "https://lms.msmy.io.vn/student/",
			homework: [
				{
					assignmentId: "hw-d1",
					title: "Writing Task 2",
					className: "IELTS 7.0",
					dueTimeLabel: "23:59",
				},
			],
			selfStudy: [
				{
					assignmentId: "ss-d1",
					title: "Reading Day 4",
					className: "IELTS 7.0",
					dueTimeLabel: "17:00",
					opensAtLabel: "08:00",
				},
			],
		});

		const { queuedEmailIds } = await enqueueNotifications(db, "org-digest", [
			event,
		]);
		const recordId = queuedEmailIds[0];
		if (!recordId) throw new Error("expected queued record");

		await deliverNotifications(
			db,
			fakeMailer(async () => {
				throw new Error("temporary provider outage");
			}),
			queuedEmailIds,
			"https://lms.msmy.io.vn/student/",
			{ retryDelaysMs: [0, 0] },
		);

		const failedRow = await rowOf("stu-digest");
		expect(failedRow.status).toBe("failed");
		expect(failedRow.channels).toBe("email");
		expect(failedRow.htmlBody).toBe(event.htmlBody);
		expect(failedRow.textBody).toBe(event.textBody);

		const requeued = await requeueSingleFailedNotification(
			db,
			"org-digest",
			recordId,
		);
		expect(requeued.kind).toBe("ok");
		if (requeued.kind !== "ok") throw new Error("expected ok requeue");

		const afterRequeue = await rowOf("stu-digest");
		expect(afterRequeue.channels).toBe("email");
		expect(afterRequeue.status).toBe("queued");

		const sent: Parameters<Mailer["send"]>[0][] = [];
		await deliverNotifications(
			db,
			fakeMailer(async (input) => {
				sent.push(input);
			}),
			requeued.requeuedIds,
			"https://lms.msmy.io.vn/student/",
			{ retryDelaysMs: [0, 0] },
		);

		expect(sent).toHaveLength(1);
		const email = sent[0];
		if (!email) throw new Error("expected email");
		expect(email.to).toBe("digest@example.com");
		expect(email.subject).toBe("Nhắc bài tập đến hạn hôm nay (15/05/2026)");
		expect(email.html).toContain("Bài tập về nhà (1)");
		expect(email.html).toContain("Self Study Plan (1)");
		expect(email.html).toContain(
			'href="https://lms.msmy.io.vn/student/learn/quizzes/hw-d1"',
		);
		expect(email.html).toContain(
			'href="https://lms.msmy.io.vn/student/learn/quizzes/ss-d1"',
		);
		expect(email.html).toContain(
			'href="https://lms.msmy.io.vn/student/assignments"',
		);
		expect(email.html).toContain("Làm bài →");
		expect(email.html).toContain("Xem tất cả bài tập");
		expect(email.html).toContain("(mở lúc 08:00)");
		expect(email.text).toContain(
			"https://lms.msmy.io.vn/student/learn/quizzes/hw-d1",
		);
		expect(email.text).toContain(
			"https://lms.msmy.io.vn/student/learn/quizzes/ss-d1",
		);
		expect(email.text).toContain("https://lms.msmy.io.vn/student/assignments");

		const finalRow = await rowOf("stu-digest");
		expect(finalRow.status).toBe("sent");
		expect(finalRow.channels).toBe("email");
	});

	test("deliverNotifications gửi htmlBody và textBody đầy đủ cho invoiceIssuedEvent", async () => {
		await seedOrg("org-inv-html", "Minh Anh Academy");
		await seedStudent("org-inv-html", "stu-inv-html", "inv@example.com");

		const event = invoiceIssuedEvent({
			id: "inv-html-11223344",
			studentId: "stu-inv-html",
			amount: 1_800_000,
			due: "2026-12-12",
			studentName: "Nguyễn An",
			className: "IELTS 6.0",
			orgName: "Minh Anh Academy",
			payToken: "tok_deliver_1234567890",
			studentOrigin: "https://lms.msmy.io.vn/student",
			payment: {
				bankBrandName: "Vietcombank",
				accountNumber: "9988776655",
				holderName: "CO MY",
				memo: "MSMY11223344",
				qrUrl:
					"https://vietqr.app/img?acc=9988776655&bank=970436&amount=1800000&des=MSMY11223344&template=compact",
			},
		});

		const { queuedEmailIds } = await enqueueNotifications(db, "org-inv-html", [
			event,
		]);
		const sentInputs: Parameters<Mailer["send"]>[0][] = [];
		await deliverNotifications(
			db,
			fakeMailer(async (input) => {
				sentInputs.push(input);
			}),
			queuedEmailIds,
			"https://lms.msmy.io.vn/student",
		);

		expect(sentInputs).toHaveLength(1);
		const sent = sentInputs.at(0);
		if (!sent) throw new Error("mailer was not called");
		expect(sent.subject).toBe("Hóa đơn học phí INV-11223344 — 1.800.000đ");
		expect(sent.html).toContain("Thông tin chuyển khoản");
		expect(sent.html).toContain("https://vietqr.app/img?");
		expect(sent.html).toContain(
			"https://lms.msmy.io.vn/pay/tok_deliver_1234567890",
		);
		expect(sent.text).toContain("MSMY11223344");
		expect(sent.text).toContain(
			"https://lms.msmy.io.vn/pay/tok_deliver_1234567890",
		);
		const finalRow = await rowOf("stu-inv-html");
		expect(finalRow.status).toBe("sent");
	});
});

describe("templates builder", () => {
	test("tuitionReminderEvent: khóa gồm ngày VN + nội dung tiếng Việt", () => {
		const event = tuitionReminderEvent(
			{
				id: "inv-9",
				studentId: "stu-9",
				amount: 1_500_000,
				due: "2026-11-01",
			},
			"2026-10-26",
		);
		expect(event.eventType).toBe("tuition_reminder");
		expect(event.idempotencyKey).toBe("tuition_reminder:inv-9:2026-10-26");
		expect(event.studentId).toBe("stu-9");
		expect(event.refType).toBe("invoice");
		expect(event.refId).toBe("inv-9");
		expect(event.body).toContain("1.500.000đ");
		expect(event.body).toContain("01/11/2026");
		expect(event.body).not.toContain("2026-11-01");
		expect(event.title.startsWith("Nhắc học phí")).toBe(true);
		expect(event.htmlBody).toContain("<!DOCTYPE html>");
		expect(event.textBody).toContain("01/11/2026");
	});

	test("holidayCreatedEvents: 1 sự kiện mỗi học viên, khóa theo holidayId+studentId", () => {
		const events = holidayCreatedEvents({
			holidayId: "hol-1",
			title: "Nghỉ lễ 30/4",
			date: "2026-04-30",
			studentIds: ["stu-a", "stu-b"],
		});
		expect(events).toHaveLength(2);
		expect(events.map((e) => e.studentId)).toEqual(["stu-a", "stu-b"]);
		for (const event of events) {
			expect(event.eventType).toBe("holiday_created");
			expect(event.idempotencyKey).toBe(
				`holiday_created:hol-1:${event.studentId}`,
			);
		}
	});

	test("Resend body có reply_to + from có tên (fetch mock)", async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			text: async () => JSON.stringify({ id: "email-x" }),
		});
		vi.stubGlobal("fetch", fetchMock);
		const { createResendMailer } = await import("@teacher-os/auth/mail/mailer");
		const mailer = createResendMailer({
			apiKey: "test-api-key",
			from: "noreply@teacheros.vn",
		});
		await mailer.send({
			to: "stu@example.com",
			subject: "Nhắc học phí",
			html: "<p>Nhắc học phí</p>",
			text: "Nhắc học phí",
			replyTo: "owner@academy.vn",
			fromName: "Academy qua Cô Mỹ Dạy Tiếng Anh",
		});
		const fetchArgs = fetchMock.mock.calls.at(0);
		if (!fetchArgs) throw new Error("fetch was not called");
		const body = JSON.parse(String(fetchArgs[1].body));
		expect(body.reply_to).toBe("owner@academy.vn");
		expect(body.from).toBe(
			'"Academy qua Cô Mỹ Dạy Tiếng Anh" <noreply@teacheros.vn>',
		);
		vi.unstubAllGlobals();
	});

	test("invite-email builders escape HTML, dùng nhãn Mở cổng học viên và chặn scheme lạ (#570)", () => {
		const orgMail = buildOrgInvitationEmail({
			orgName: 'Alpha <script>"Academy"</script>',
			inviterName: "Cô Mỹ",
			studentOrigin: "https://student.staging.teacheros.io.vn/",
		});
		expect(orgMail.subject).toContain("Lời mời tham gia");
		expect(orgMail.html).toContain("Mở cổng học viên");
		expect(orgMail.html).toContain(
			'href="https://student.staging.teacheros.io.vn/login"',
		);
		expect(orgMail.html).not.toContain("<script>");
		expect(orgMail.html).toContain("&lt;script&gt;&quot;Academy&quot;");

		const portalMail = buildStudentPortalInviteEmail({
			orgName: "Alpha Academy",
			studentName: "Minh",
			className: "IELTS 6.5",
			studentOrigin: "javascript:alert(1)",
		});
		expect(portalMail.subject).toBe(
			"Lời mời tham gia lớp IELTS 6.5 tại Alpha Academy",
		);
		expect(portalMail.html).not.toContain("javascript:");
		expect(portalMail.html).not.toContain("<a ");

		const attrEscape = renderHtml(
			"Kiểm tra link",
			'https://student.test/login?next=" onclick="alert(1)',
			"Mở cổng học viên",
		);
		expect(attrEscape).toContain("&quot; onclick=&quot;alert(1)");
	});

	test("invite-email builders route unified /student base to root /login", () => {
		const orgMail = buildOrgInvitationEmail({
			orgName: "Alpha Academy",
			inviterName: "Cô Mỹ",
			studentOrigin: "https://lms.msmy.io.vn/student",
		});
		expect(orgMail.html).toContain('href="https://lms.msmy.io.vn/login"');
		expect(orgMail.text).toContain("https://lms.msmy.io.vn/login");
		expect(orgMail.html).not.toContain("/student/login");

		const portalMail = buildStudentPortalInviteEmail({
			orgName: "Alpha Academy",
			studentName: "Minh",
			studentOrigin: "https://lms.msmy.io.vn/student/",
		});
		expect(portalMail.html).toContain('href="https://lms.msmy.io.vn/login"');
		expect(portalMail.text).toContain("https://lms.msmy.io.vn/login");
		expect(portalMail.html).not.toContain("/student/login");
	});

	test("renderDailyDeadlineReminderHtml escapes XSS, encodes IDs, omits empty sections, and blocks unsafe origins", () => {
		const xssDigest = {
			dateISO: "2026-05-15",
			studentName: '<img src=x onerror="alert(1)">',
			homework: [
				{
					assignmentId: "a/b?c=1",
					title: '<script>alert("hw")</script>',
					className: 'IELTS "Pro" & <A>',
					dueTimeLabel: "23:59",
				},
			],
			selfStudy: [],
		};

		const html = renderDailyDeadlineReminderHtml(
			xssDigest,
			"https://lms.msmy.io.vn/student/",
		);
		expect(html).not.toContain("<script>");
		expect(html).not.toContain("<img ");
		expect(html).toContain(
			"&lt;script&gt;alert(&quot;hw&quot;)&lt;/script&gt;",
		);
		expect(html).toContain("IELTS &quot;Pro&quot; &amp; &lt;A&gt;");
		expect(html).toContain("Bài tập về nhà (1)");
		expect(html).not.toContain("Self Study Plan");
		expect(html).toContain(
			'href="https://lms.msmy.io.vn/student/learn/quizzes/a%2Fb%3Fc%3D1"',
		);
		expect(html).toContain('href="https://lms.msmy.io.vn/student/assignments"');
		expect(html).toContain("Email tự động từ Cô Mỹ Dạy Tiếng Anh.");

		const unsafeHtml = renderDailyDeadlineReminderHtml(
			xssDigest,
			"javascript:alert(1)",
		);
		expect(unsafeHtml).not.toContain("javascript:");
		expect(unsafeHtml).not.toContain("<a ");

		const relativeText = renderDailyDeadlineReminderText(
			{
				dateISO: "2026-05-15",
				studentName: "",
				homework: [],
				selfStudy: [
					{
						assignmentId: "ss-9",
						title: "Reading Day 9",
						className: "IELTS 6.0",
						dueTimeLabel: "17:00",
						opensAtLabel: "08:00",
					},
				],
			},
			"",
		);
		expect(relativeText).toContain("Chào bạn,");
		expect(relativeText).not.toContain("Bài tập về nhà");
		expect(relativeText).toContain("Self Study Plan (1):");
		expect(relativeText).toContain(
			"- Reading Day 9 (IELTS 6.0) — Hạn 17:00 (mở lúc 08:00)",
		);
		expect(relativeText).toContain("Làm bài: /learn/quizzes/ss-9");
		expect(relativeText).toContain("Xem tất cả bài tập: /assignments");
	});
});

function createResendIdempotencyFakeMailer(opts?: {
	shouldFail?: (
		input: Parameters<Mailer["send"]>[0],
		callIndex: number,
	) => boolean;
}): {
	mailer: Mailer;
	calls: Parameters<Mailer["send"]>[0][];
} {
	const seenByKey = new Map<string, string>();
	const calls: Parameters<Mailer["send"]>[0][] = [];
	const mailer: Mailer = {
		async send(input) {
			calls.push(input);
			const key = input.idempotencyKey;
			if (key) {
				const payload = JSON.stringify({
					to: input.to,
					subject: input.subject,
					html: input.html,
					text: input.text,
				});
				const prevPayload = seenByKey.get(key);
				if (prevPayload !== undefined && prevPayload !== payload) {
					throw new Error("resend send failed: 409 invalid_idempotent_request");
				}
				seenByKey.set(key, payload);
			}
			if (opts?.shouldFail?.(input, calls.length - 1)) {
				throw new Error("550 mailbox unavailable");
			}
		},
	};
	return { mailer, calls };
}

describe("Resend Idempotency-Key theo resend_epoch (#904)", () => {
	const client = createClient({ url: "file::memory:" });
	const libsql = drizzle(client, { schema });
	let db: Db;

	beforeAll(async () => {
		await migrateTestDb(libsql, { migrationsFolder: MIGRATIONS_DIR });
		db = libsql as unknown as Db;
	});

	async function seedScenario(suffix: string, initialEmail: string) {
		const orgId = `org-904-${suffix}`;
		const studentId = `stu-904-${suffix}`;
		await libsql
			.insert(organization)
			.values({ id: orgId, name: `Org ${suffix}` });
		await libsql.insert(student).values({
			id: studentId,
			orgId,
			name: `Student ${suffix}`,
			email: initialEmail,
		});
		return { orgId, studentId };
	}

	async function getRecord(id: string) {
		const [row] = await libsql
			.select()
			.from(notificationRecord)
			.where(eq(notificationRecord.id, id));
		if (!row) throw new Error(`missing notification_record ${id}`);
		return row;
	}

	test("buildDeliveryIdempotencyKey sinh khóa đúng theo epoch và bảo toàn hậu tố trong giới hạn 255 ký tự", () => {
		const id = "550e8400-e29b-41d4-a716-446655440000";
		expect(buildDeliveryIdempotencyKey(id, 0)).toBe(id);
		expect(buildDeliveryIdempotencyKey(id, 1)).toBe(`${id}:resend:1`);
		expect(buildDeliveryIdempotencyKey(id, 2)).toBe(`${id}:resend:2`);
		expect(buildDeliveryIdempotencyKey(id, -1)).toBe(id);
		expect(buildDeliveryIdempotencyKey(id, Number.NaN)).toBe(id);
		expect(buildDeliveryIdempotencyKey(id, 1.5)).toBe(id);
		expect(buildDeliveryIdempotencyKey(id, Number.POSITIVE_INFINITY)).toBe(id);

		const longA = `${"a".repeat(245)}-1`;
		const longB = `${"a".repeat(245)}-2`;
		const keyA = buildDeliveryIdempotencyKey(longA, 1);
		const keyB = buildDeliveryIdempotencyKey(longB, 1);
		expect(keyA.length).toBeLessThanOrEqual(255);
		expect(keyB.length).toBeLessThanOrEqual(255);
		expect(keyA.endsWith(":resend:1")).toBe(true);
		expect(keyB.endsWith(":resend:1")).toBe(true);
		expect(keyA).not.toBe(keyB);
		expect(keyA).not.toBe(longA.slice(0, 255));
	});

	test("multi-epoch 0 -> 1 (fail) -> 2 (sent): giữ chung khóa trong cùng đợt auto-retry và đổi khóa mới khi gửi lại sau khi sửa email", async () => {
		const { orgId, studentId } = await seedScenario(
			"multi",
			"sai1@bounce.test",
		);
		const { queuedEmailIds } = await enqueueNotifications(db, orgId, [
			{
				studentId,
				eventType: "grade_returned",
				idempotencyKey: "grade_returned:att-904-multi",
				title: "Đã có điểm",
				body: "Xem kết quả.",
				linkPath: "/assignments/a-1",
				refType: "attempt",
				refId: "att-904-multi",
			},
		]);
		const recordId = queuedEmailIds[0];
		if (!recordId) throw new Error("expected queued record");

		const { mailer, calls } = createResendIdempotencyFakeMailer({
			shouldFail: (input) => input.to.endsWith("@bounce.test"),
		});

		// Epoch 0: 3 auto-retry dùng chung khóa recordId
		await deliverNotifications(db, mailer, [recordId], "", {
			retryDelaysMs: [0, 0],
		});
		expect(calls).toHaveLength(3);
		expect(calls.map((c) => c.idempotencyKey)).toEqual([
			recordId,
			recordId,
			recordId,
		]);
		const afterEpoch0 = await getRecord(recordId);
		expect(afterEpoch0.status).toBe("failed");
		expect(afterEpoch0.resendEpoch).toBe(0);

		// Sửa email lần 1 (vẫn bounce) -> requeue lên epoch 1 -> 3 auto-retry dùng chung khóa :resend:1
		await libsql
			.update(student)
			.set({ email: "sai2@bounce.test" })
			.where(eq(student.id, studentId));
		const req1 = await requeueSingleFailedNotification(db, orgId, recordId);
		expect(req1.kind).toBe("ok");
		const afterReq1 = await getRecord(recordId);
		expect(afterReq1.resendEpoch).toBe(1);
		expect(afterReq1.idempotencyKey).toBe("grade_returned:att-904-multi");

		await deliverNotifications(db, mailer, [recordId], "", {
			retryDelaysMs: [0, 0],
		});
		expect(calls).toHaveLength(6);
		expect(calls.slice(3, 6).map((c) => c.idempotencyKey)).toEqual([
			`${recordId}:resend:1`,
			`${recordId}:resend:1`,
			`${recordId}:resend:1`,
		]);
		expect((await getRecord(recordId)).status).toBe("failed");

		// Sửa email lần 2 sang hợp lệ -> requeue lên epoch 2 -> gửi thành công bằng :resend:2, không dính 409
		await libsql
			.update(student)
			.set({ email: "hople@example.com" })
			.where(eq(student.id, studentId));
		const req2 = await requeueSingleFailedNotification(db, orgId, recordId);
		expect(req2.kind).toBe("ok");
		const afterReq2 = await getRecord(recordId);
		expect(afterReq2.resendEpoch).toBe(2);

		await deliverNotifications(db, mailer, [recordId], "", {
			retryDelaysMs: [0, 0],
		});
		expect(calls).toHaveLength(7);
		expect(calls[6]?.to).toBe("hople@example.com");
		expect(calls[6]?.idempotencyKey).toBe(`${recordId}:resend:2`);
		const finalRow = await getRecord(recordId);
		expect(finalRow.status).toBe("sent");
		expect(finalRow.resendEpoch).toBe(2);
		expect(finalRow.idempotencyKey).toBe("grade_returned:att-904-multi");
	});

	test("skip (no_email / not_failed / not_found) không tăng resendEpoch và double-click requeue chỉ tăng đúng 1", async () => {
		const { orgId, studentId } = await seedScenario(
			"conc",
			"valid@example.com",
		);
		const recordId = "rec-904-conc";
		await libsql.insert(notificationRecord).values({
			id: recordId,
			orgId,
			studentId,
			eventType: "invoice_issued",
			eventGroup: "tuition",
			idempotencyKey: "invoice_issued:inv-904-conc",
			title: "Hóa đơn",
			body: "Nội dung",
			channels: "email,in_app",
			recipientEmail: "old@bounce.test",
			status: "failed",
			retryCount: 3,
			lastError: "E-selfomy-alignment-010: bounce",
		});

		const [r1, r2] = await Promise.all([
			requeueSingleFailedNotification(db, orgId, recordId),
			requeueSingleFailedNotification(db, orgId, recordId),
		]);
		const kinds = [r1.kind, r2.kind].sort();
		expect(kinds).toEqual(["not_failed", "ok"]);
		expect((await getRecord(recordId)).resendEpoch).toBe(1);

		// Bản ghi không phải failed không bị tăng epoch
		const r3 = await requeueSingleFailedNotification(db, orgId, recordId);
		expect(r3.kind).toBe("not_failed");
		expect((await getRecord(recordId)).resendEpoch).toBe(1);

		// Học viên trống email -> skipped no_email, giữ nguyên resendEpoch = 0
		const noMailStu = "stu-904-noemail";
		await libsql.insert(student).values({
			id: noMailStu,
			orgId,
			name: "No Email",
			email: "  ",
		});
		const noMailRec = "rec-904-noemail";
		await libsql.insert(notificationRecord).values({
			id: noMailRec,
			orgId,
			studentId: noMailStu,
			eventType: "invoice_issued",
			eventGroup: "tuition",
			idempotencyKey: "invoice_issued:inv-904-noemail",
			title: "Hóa đơn",
			body: "Nội dung",
			channels: "email,in_app",
			recipientEmail: "old@bounce.test",
			status: "failed",
			retryCount: 3,
			lastError: "E-selfomy-alignment-010: bounce",
		});
		const noMailRes = await requeueSingleFailedNotification(
			db,
			orgId,
			noMailRec,
		);
		expect(noMailRes.kind).toBe("ok");
		expect((await getRecord(noMailRec)).resendEpoch).toBe(0);

		const missingRes = await requeueSingleFailedNotification(
			db,
			orgId,
			"non-existent-id",
		);
		expect(missingRes.kind).toBe("not_found");
	});

	test("CAS guard chặn stale worker epoch 0 reject và resolve muộn sau khi đã requeue lên epoch 1", async () => {
		// 1. Stale fail after requeue
		const s1 = await seedScenario("cas-fail", "old1@bounce.test");
		const id1 = "rec-904-cas-fail";
		await libsql.insert(notificationRecord).values({
			id: id1,
			orgId: s1.orgId,
			studentId: s1.studentId,
			eventType: "grade_returned",
			eventGroup: "assignment",
			idempotencyKey: "grade_returned:cas-fail",
			title: "Điểm",
			body: "B",
			channels: "email",
			recipientEmail: "old1@bounce.test",
			status: "queued",
			retryCount: 0,
		});
		const enteredSend1 = Promise.withResolvers<void>();
		const releaseSend1 = Promise.withResolvers<void>();
		let sendCalls1 = 0;
		const worker1 = deliverNotifications(
			db,
			fakeMailer(async () => {
				sendCalls1 += 1;
				enteredSend1.resolve();
				await releaseSend1.promise;
				throw new Error("late failure from epoch 0");
			}),
			[id1],
			"",
			{ retryDelaysMs: [0, 0] },
		);
		await enteredSend1.promise;
		await libsql
			.update(notificationRecord)
			.set({
				status: "failed",
				retryCount: 3,
				lastError: "E-selfomy-alignment-010: prior",
			})
			.where(eq(notificationRecord.id, id1));
		await libsql
			.update(student)
			.set({ email: "new1@example.com" })
			.where(eq(student.id, s1.studentId));
		await requeueSingleFailedNotification(db, s1.orgId, id1);

		releaseSend1.reject(new Error("ignored"));
		await worker1;

		const row1 = await getRecord(id1);
		expect(sendCalls1).toBe(1);
		expect(row1.status).toBe("queued");
		expect(row1.retryCount).toBe(0);
		expect(row1.lastError).toBeNull();
		expect(row1.resendEpoch).toBe(1);

		// 2. Stale late success after requeue
		const s2 = await seedScenario("cas-ok", "old2@bounce.test");
		const id2 = "rec-904-cas-ok";
		await libsql.insert(notificationRecord).values({
			id: id2,
			orgId: s2.orgId,
			studentId: s2.studentId,
			eventType: "grade_returned",
			eventGroup: "assignment",
			idempotencyKey: "grade_returned:cas-ok",
			title: "Điểm",
			body: "B",
			channels: "email",
			recipientEmail: "old2@bounce.test",
			status: "queued",
			retryCount: 0,
		});
		const enteredSend2 = Promise.withResolvers<void>();
		const releaseSend2 = Promise.withResolvers<void>();
		const worker2 = deliverNotifications(
			db,
			fakeMailer(async () => {
				enteredSend2.resolve();
				await releaseSend2.promise;
			}),
			[id2],
			"",
			{ retryDelaysMs: [0, 0] },
		);
		await enteredSend2.promise;
		await libsql
			.update(notificationRecord)
			.set({ status: "failed", retryCount: 3 })
			.where(eq(notificationRecord.id, id2));
		await libsql
			.update(student)
			.set({ email: "new2@example.com" })
			.where(eq(student.id, s2.studentId));
		await requeueSingleFailedNotification(db, s2.orgId, id2);

		releaseSend2.resolve();
		await worker2;

		const row2 = await getRecord(id2);
		expect(row2.status).toBe("queued");
		expect(row2.sentAt).toBeNull();
		expect(row2.resendEpoch).toBe(1);
		expect(row2.recipientEmail).toBe("new2@example.com");
	});

	test("pinnedEpochById + expectedEpochById chặn cross-pass wake-up, delayed worker ở pass 0, và stale snapshot sau pacing sleep", async () => {
		// 1. Cross-pass wake-up bị pinnedEpochById chặn (deterministic setTimeout spy)
		const sCross = await seedScenario("cross-pass", "old3@bounce.test");
		const idCross = "rec-904-cross";
		await libsql.insert(notificationRecord).values({
			id: idCross,
			orgId: sCross.orgId,
			studentId: sCross.studentId,
			eventType: "grade_returned",
			eventGroup: "assignment",
			idempotencyKey: "grade_returned:cross",
			title: "Điểm",
			body: "B",
			channels: "email",
			recipientEmail: "old3@bounce.test",
			status: "queued",
			retryCount: 0,
		});

		const origSetTimeout = globalThis.setTimeout;
		const sleepEntered = Promise.withResolvers<void>();
		const sleepRelease = Promise.withResolvers<void>();
		const SENTINEL_DELAY = 12345;
		const spy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
			fn: unknown,
			ms?: number,
			...args: unknown[]
		) => {
			if (ms === SENTINEL_DELAY && typeof fn === "function") {
				sleepEntered.resolve();
				void sleepRelease.promise.then(() => (fn as () => void)());
				return 0 as unknown as ReturnType<typeof setTimeout>;
			}
			return origSetTimeout(fn as (...a: unknown[]) => void, ms, ...args);
		}) as typeof setTimeout);

		let crossCalls = 0;
		try {
			const workerCross = deliverNotifications(
				db,
				fakeMailer(async () => {
					crossCalls += 1;
					throw new Error("pass 0 error");
				}),
				[idCross],
				"",
				{ retryDelaysMs: [SENTINEL_DELAY, 0] },
			);
			await sleepEntered.promise;
			await libsql
				.update(notificationRecord)
				.set({ status: "failed", retryCount: 3 })
				.where(eq(notificationRecord.id, idCross));
			await libsql
				.update(student)
				.set({ email: "new3@example.com" })
				.where(eq(student.id, sCross.studentId));
			await requeueSingleFailedNotification(db, sCross.orgId, idCross);

			sleepRelease.resolve();
			await workerCross;
		} finally {
			spy.mockRestore();
		}
		expect(crossCalls).toBe(1);
		expect((await getRecord(idCross)).resendEpoch).toBe(1);

		// 2. Delayed worker từ emitNotifications bị expectedEpochById chặn ngay tại pass 0
		const sDelayed = await seedScenario("delayed", "old4@bounce.test");
		const idDelayed = "rec-904-delayed";
		await libsql.insert(notificationRecord).values({
			id: idDelayed,
			orgId: sDelayed.orgId,
			studentId: sDelayed.studentId,
			eventType: "grade_returned",
			eventGroup: "assignment",
			idempotencyKey: "grade_returned:delayed",
			title: "Điểm",
			body: "B",
			channels: "email",
			recipientEmail: "new4@example.com",
			status: "queued",
			retryCount: 0,
			resendEpoch: 1,
		});
		let delayedCalls = 0;
		await deliverNotifications(
			db,
			fakeMailer(async () => {
				delayedCalls += 1;
			}),
			[idDelayed],
			"",
			{
				retryDelaysMs: [0, 0],
				expectedEpochById: new Map([[idDelayed, 0]]),
			},
		);
		expect(delayedCalls).toBe(0);
		expect((await getRecord(idDelayed)).status).toBe("queued");

		// 3. Pacing re-check sau sleep(sendIntervalMs): dòng thứ 2 bị requeue trong lúc ngủ pacing -> bỏ qua
		const sPace = await seedScenario("pace-recheck", "p1@example.com");
		await libsql.insert(student).values({
			id: "stu-904-pace2",
			orgId: sPace.orgId,
			name: "Pace 2",
			email: "p2-old@bounce.test",
		});
		const idP1 = "rec-904-p1";
		const idP2 = "rec-904-p2";
		await libsql.insert(notificationRecord).values([
			{
				id: idP1,
				orgId: sPace.orgId,
				studentId: sPace.studentId,
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade_returned:p1",
				title: "T1",
				body: "B1",
				channels: "email",
				recipientEmail: "p1@example.com",
				status: "queued",
				retryCount: 0,
			},
			{
				id: idP2,
				orgId: sPace.orgId,
				studentId: "stu-904-pace2",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade_returned:p2",
				title: "T2",
				body: "B2",
				channels: "email",
				recipientEmail: "p2-old@bounce.test",
				status: "queued",
				retryCount: 0,
			},
		]);

		const paceSentTo: string[] = [];
		const paceSleepEntered = Promise.withResolvers<void>();
		const paceSleepRelease = Promise.withResolvers<void>();
		const PACE_SENTINEL = 54321;
		const paceSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
			fn: unknown,
			ms?: number,
			...args: unknown[]
		) => {
			if (ms === PACE_SENTINEL && typeof fn === "function") {
				paceSleepEntered.resolve();
				void paceSleepRelease.promise.then(() => (fn as () => void)());
				return 0 as unknown as ReturnType<typeof setTimeout>;
			}
			return origSetTimeout(fn as (...a: unknown[]) => void, ms, ...args);
		}) as typeof setTimeout);

		try {
			const paceWorker = deliverNotifications(
				db,
				fakeMailer(async (input) => {
					paceSentTo.push(input.to);
				}),
				[idP1, idP2],
				"",
				{ retryDelaysMs: [0, 0], sendIntervalMs: PACE_SENTINEL },
			);
			await paceSleepEntered.promise;
			await libsql
				.update(notificationRecord)
				.set({
					status: "queued",
					resendEpoch: 1,
					recipientEmail: "p2-new@example.com",
				})
				.where(and(eq(notificationRecord.id, idP2)));
			paceSleepRelease.resolve();
			await paceWorker;
		} finally {
			paceSpy.mockRestore();
		}

		expect(paceSentTo).toEqual(["p1@example.com"]);
		expect((await getRecord(idP2)).resendEpoch).toBe(1);
	});

	test("requeue đặt queuedAt=now và sentAt=null mà giữ nguyên createdAt cũ (#905)", async () => {
		const orgId = "org-905-requeue";
		const oldCreatedAt = new Date("2026-10-01T00:00:00.000Z");
		const oldSentAt = new Date("2026-10-01T00:01:00.000Z");
		const requeueNow = new Date("2026-11-15T12:30:00.000Z");
		await libsql
			.insert(organization)
			.values({ id: orgId, name: "Academy 905" });
		await libsql.insert(student).values([
			{
				id: "stu-905-r1",
				orgId,
				name: "Student R1",
				email: "r1@example.com",
			},
			{
				id: "stu-905-r2",
				orgId,
				name: "Student R2",
				email: "r2@example.com",
			},
		]);

		await libsql.insert(notificationRecord).values([
			{
				id: "rec-905-single",
				orgId,
				studentId: "stu-905-r1",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade:905:single",
				title: "Single",
				body: "Body",
				channels: "email,in_app",
				recipientEmail: "r1@example.com",
				status: "failed",
				retryCount: 3,
				lastError: "E-selfomy-alignment-010: old",
				sentAt: oldSentAt,
				createdAt: oldCreatedAt,
			},
			{
				id: "rec-905-bulk",
				orgId,
				studentId: "stu-905-r2",
				eventType: "tuition_reminder",
				eventGroup: "tuition",
				idempotencyKey: "tuition:905:bulk",
				title: "Bulk",
				body: "Body",
				channels: "email,in_app",
				recipientEmail: "r2@example.com",
				status: "failed",
				retryCount: 3,
				lastError: "E-selfomy-alignment-010: old",
				sentAt: oldSentAt,
				createdAt: oldCreatedAt,
			},
		]);

		const singleRes = await requeueSingleFailedNotification(
			db,
			orgId,
			"rec-905-single",
			{ now: () => requeueNow },
		);
		expect(singleRes.kind).toBe("ok");

		const bulkRes = await requeueFailedNotifications(db, orgId, {
			event: "tuition",
			now: () => requeueNow,
		});
		expect(bulkRes.response.requeued).toBe(1);

		const [singleRow] = await libsql
			.select()
			.from(notificationRecord)
			.where(eq(notificationRecord.id, "rec-905-single"));
		const [bulkRow] = await libsql
			.select()
			.from(notificationRecord)
			.where(eq(notificationRecord.id, "rec-905-bulk"));

		expect(singleRow?.status).toBe("queued");
		expect(singleRow?.createdAt.getTime()).toBe(oldCreatedAt.getTime());
		expect(singleRow?.queuedAt?.getTime()).toBe(requeueNow.getTime());
		expect(singleRow?.sentAt).toBeNull();
		expect(singleRow?.resendEpoch).toBe(1);

		expect(bulkRow?.status).toBe("queued");
		expect(bulkRow?.createdAt.getTime()).toBe(oldCreatedAt.getTime());
		expect(bulkRow?.queuedAt?.getTime()).toBe(requeueNow.getTime());
		expect(bulkRow?.sentAt).toBeNull();
		expect(bulkRow?.resendEpoch).toBe(1);
	});

	test("deliverNotifications hỗ trợ maxPasses=1, budgetMs + timeoutMs, now, giữ thứ tự ids và bỏ qua email khoảng trắng (#905)", async () => {
		const orgId = "org-905-deliver";
		await libsql
			.insert(organization)
			.values({ id: orgId, name: "Academy 905 Deliver" });
		await libsql.insert(student).values([
			{
				id: "stu-905-d1",
				orgId,
				name: "Student D1",
				email: "d1@example.com",
			},
			{
				id: "stu-905-d2",
				orgId,
				name: "Student D2",
				email: "d2@example.com",
			},
			{
				id: "stu-905-d3",
				orgId,
				name: "Student D3",
				email: "d3@example.com",
			},
		]);

		await libsql.insert(notificationRecord).values([
			{
				id: "rec-905-z",
				orgId,
				studentId: "stu-905-d1",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade:905:z",
				title: "Z",
				body: "Z",
				channels: "email",
				recipientEmail: "z@example.com",
				status: "queued",
				retryCount: 0,
			},
			{
				id: "rec-905-a",
				orgId,
				studentId: "stu-905-d2",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade:905:a",
				title: "A",
				body: "A",
				channels: "email",
				recipientEmail: "a@example.com",
				status: "queued",
				retryCount: 2,
			},
			{
				id: "rec-905-ws",
				orgId,
				studentId: "stu-905-d3",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade:905:ws",
				title: "WS",
				body: "WS",
				channels: "email",
				recipientEmail: "   ",
				status: "queued",
				retryCount: 0,
			},
		]);

		const sentOrder: Array<{ to: string; timeoutMs?: number }> = [];

		// 1. maxPasses: 1 chỉ thử 1 lần; rec-905-z (0->1) giữ queued, rec-905-a (2->3) -> failed; rec-905-ws bị bỏ qua
		await deliverNotifications(
			db,
			fakeMailer(async (input) => {
				sentOrder.push({ to: input.to, timeoutMs: input.timeoutMs });
				throw new Error("smtp temporary error");
			}),
			["rec-905-z", "rec-905-a", "rec-905-ws"],
			"",
			{
				maxPasses: 1,
				retryDelaysMs: [0, 0],
			},
		);
		expect(sentOrder.map((c) => c.to)).toEqual([
			"z@example.com",
			"a@example.com",
		]);
		expect(sentOrder[0]?.timeoutMs).toBeUndefined();

		const [rowZ1] = await libsql
			.select()
			.from(notificationRecord)
			.where(eq(notificationRecord.id, "rec-905-z"));
		const [rowA1] = await libsql
			.select()
			.from(notificationRecord)
			.where(eq(notificationRecord.id, "rec-905-a"));
		const [rowWs1] = await libsql
			.select()
			.from(notificationRecord)
			.where(eq(notificationRecord.id, "rec-905-ws"));
		expect(rowZ1?.status).toBe("queued");
		expect(rowZ1?.retryCount).toBe(1);
		expect(rowA1?.status).toBe("failed");
		expect(rowA1?.retryCount).toBe(3);
		expect(rowWs1?.retryCount).toBe(0);

		// 2. budgetMs + monotonicNow + now + thứ tự ids: dừng trước email thứ 2, không sleep(delayMs) vượt ngân sách
		await libsql.insert(notificationRecord).values([
			{
				id: "rec-905-b1",
				orgId,
				studentId: "stu-905-d1",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade:905:b1",
				title: "B1",
				body: "B1",
				channels: "email",
				recipientEmail: "b1@example.com",
				status: "queued",
				retryCount: 0,
			},
			{
				id: "rec-905-b2",
				orgId,
				studentId: "stu-905-d2",
				eventType: "grade_returned",
				eventGroup: "assignment",
				idempotencyKey: "grade:905:b2",
				title: "B2",
				body: "B2",
				channels: "email",
				recipientEmail: "b2@example.com",
				status: "queued",
				retryCount: 0,
			},
		]);

		let fakeClockMs = 1_000;
		const fixedSentAt = new Date("2026-11-20T08:00:00.000Z");
		const budgetCalls: Array<{ to: string; timeoutMs?: number }> = [];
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
			await deliverNotifications(
				db,
				fakeMailer(async (input) => {
					budgetCalls.push({ to: input.to, timeoutMs: input.timeoutMs });
					fakeClockMs += 4_500;
				}),
				["rec-905-b2", "rec-905-b1"],
				"",
				{
					budgetMs: 5_000,
					sendIntervalMs: 550,
					retryDelaysMs: [2_000, 5_000],
					monotonicNow: () => fakeClockMs,
					now: () => fixedSentAt,
				},
			);
		} finally {
			timeoutSpy.mockRestore();
		}

		// Thứ tự ids ["rec-905-b2", "rec-905-b1"], còn 500ms < sendIntervalMs(550) nên dừng ngay và không sleep
		expect(budgetCalls).toEqual([{ to: "b2@example.com", timeoutMs: 5_000 }]);
		expect(sleepDelays).toEqual([]);
		const [rowB2] = await libsql
			.select()
			.from(notificationRecord)
			.where(eq(notificationRecord.id, "rec-905-b2"));
		const [rowB1] = await libsql
			.select()
			.from(notificationRecord)
			.where(eq(notificationRecord.id, "rec-905-b1"));
		expect(rowB2?.status).toBe("sent");
		expect(rowB2?.sentAt?.getTime()).toBe(fixedSentAt.getTime());
		expect(rowB1?.status).toBe("queued");

		// 3. pass > 0 không sleep(delayMs) nếu delayMs >= remainingBudgetMs
		await libsql.insert(notificationRecord).values({
			id: "rec-905-p2",
			orgId,
			studentId: "stu-905-d1",
			eventType: "grade_returned",
			eventGroup: "assignment",
			idempotencyKey: "grade:905:p2",
			title: "P2",
			body: "P2",
			channels: "email",
			recipientEmail: "p2@example.com",
			status: "queued",
			retryCount: 0,
		});
		let passClockMs = 0;
		let pass2Attempts = 0;
		const pass2Sleeps: number[] = [];
		const pass2Spy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
			cb: unknown,
			ms?: number,
		) => {
			pass2Sleeps.push(ms ?? 0);
			if (typeof cb === "function") (cb as () => void)();
			return 0 as unknown as ReturnType<typeof setTimeout>;
		}) as typeof setTimeout);
		try {
			await deliverNotifications(
				db,
				fakeMailer(async () => {
					pass2Attempts += 1;
					passClockMs += 1_500;
					throw new Error("fail pass 0");
				}),
				["rec-905-p2"],
				"",
				{
					maxPasses: 2,
					budgetMs: 2_500,
					retryDelaysMs: [2_000],
					monotonicNow: () => passClockMs,
				},
			);
		} finally {
			pass2Spy.mockRestore();
		}
		expect(pass2Attempts).toBe(1);
		expect(pass2Sleeps).toEqual([]);
	});
});

describe("pacing sendIntervalMs và clamp limit requeue (#1110)", () => {
	test("resolveNotificationSendIntervalMs chuẩn hoá đúng mặc định 550ms/0ms và override/invalid input", () => {
		const bg = () => {};
		expect(resolveNotificationSendIntervalMs({ runInBackground: bg })).toBe(
			DEFAULT_EMIT_SEND_INTERVAL_MS,
		);
		expect(resolveNotificationSendIntervalMs({})).toBe(0);
		expect(
			resolveNotificationSendIntervalMs({
				runInBackground: bg,
				sendIntervalMs: 0,
			}),
		).toBe(0);
		expect(
			resolveNotificationSendIntervalMs({
				runInBackground: bg,
				sendIntervalMs: 250,
			}),
		).toBe(250);
		expect(resolveNotificationSendIntervalMs({ sendIntervalMs: 120 })).toBe(
			120,
		);
		expect(
			resolveNotificationSendIntervalMs({
				runInBackground: bg,
				sendIntervalMs: -10,
			}),
		).toBe(0);
		expect(
			resolveNotificationSendIntervalMs({
				runInBackground: bg,
				sendIntervalMs: Number.NaN,
			}),
		).toBe(DEFAULT_EMIT_SEND_INTERVAL_MS);
		expect(
			resolveNotificationSendIntervalMs({
				runInBackground: bg,
				sendIntervalMs: Number.POSITIVE_INFINITY,
			}),
		).toBe(DEFAULT_EMIT_SEND_INTERVAL_MS);
		expect(
			resolveNotificationSendIntervalMs({
				runInBackground: bg,
				sendIntervalMs: Number.NEGATIVE_INFINITY,
			}),
		).toBe(DEFAULT_EMIT_SEND_INTERVAL_MS);
		expect(
			resolveNotificationSendIntervalMs({ sendIntervalMs: Number.NaN }),
		).toBe(0);
	});

	test("clampRequeueBatchLimit kẹp limit vào [1, RESEND_BATCH_LIMIT] và giữ nguyên D1 <= 100 bind params", async () => {
		expect(clampRequeueBatchLimit(undefined)).toBe(50);
		expect(clampRequeueBatchLimit(Number.NaN)).toBe(50);
		expect(clampRequeueBatchLimit(Number.POSITIVE_INFINITY)).toBe(50);
		expect(clampRequeueBatchLimit(Number.NEGATIVE_INFINITY)).toBe(50);
		expect(clampRequeueBatchLimit(120)).toBe(50);
		expect(clampRequeueBatchLimit(51)).toBe(50);
		expect(clampRequeueBatchLimit(50)).toBe(50);
		expect(clampRequeueBatchLimit(25)).toBe(25);
		expect(clampRequeueBatchLimit(3.9)).toBe(3);
		expect(clampRequeueBatchLimit(1)).toBe(1);
		expect(clampRequeueBatchLimit(0.5)).toBe(1);
		expect(clampRequeueBatchLimit(0)).toBe(1);
		expect(clampRequeueBatchLimit(-5)).toBe(1);

		const trackedClient = createClient({ url: "file::memory:" });
		const executed: Array<{ sql: string; paramCount: number }> = [];
		let recording = false;
		const rawExecute = trackedClient.execute.bind(trackedClient);
		const wrappedClient = new Proxy(trackedClient, {
			get(target, prop) {
				if (prop === "execute") {
					return (stmt: InStatement, extraArgs?: InArgs) => {
						if (recording) {
							const sqlText = typeof stmt === "string" ? stmt : stmt.sql;
							const bound = typeof stmt === "string" ? extraArgs : stmt.args;
							const paramCount = Array.isArray(bound)
								? bound.length
								: bound
									? Object.keys(bound).length
									: 0;
							executed.push({ sql: sqlText, paramCount });
						}
						return typeof stmt === "string"
							? rawExecute(stmt, extraArgs)
							: rawExecute(stmt);
					};
				}
				const value: unknown = Reflect.get(target, prop, target);
				return typeof value === "function"
					? (value as (...args: unknown[]) => unknown).bind(target)
					: value;
			},
		});
		const trackedLibsql = drizzle(wrappedClient, { schema });
		await migrateTestDb(trackedLibsql, { migrationsFolder: MIGRATIONS_DIR });
		const trackedDb = trackedLibsql as unknown as Db;

		await trackedLibsql
			.insert(organization)
			.values({ id: "org-1110-clamp", name: "Clamp Academy" });
		await trackedLibsql.insert(student).values({
			id: "stu-1110-clamp",
			orgId: "org-1110-clamp",
			name: "Minh Clamp",
			email: "clamp@example.com",
		});

		for (let i = 0; i < 60; i += 10) {
			await trackedLibsql.insert(notificationRecord).values(
				Array.from({ length: 10 }, (_, offset) => {
					const idx = i + offset;
					return {
						id: `rec-1110-${String(idx).padStart(2, "0")}`,
						orgId: "org-1110-clamp",
						studentId: "stu-1110-clamp",
						eventType: "tuition_reminder",
						eventGroup: "tuition",
						idempotencyKey: `tuition:clamp:${idx}`,
						title: `Nhắc ${idx}`,
						body: "Nội dung",
						channels: "email,in_app",
						recipientEmail: "clamp@example.com",
						status: "failed" as const,
						retryCount: 3,
						lastError: "E-selfomy-alignment-010: timeout",
						createdAt: new Date(Date.UTC(2026, 10, 1, 0, 0, idx)),
					};
				}),
			);
		}

		recording = true;
		try {
			const resOver = await requeueFailedNotifications(
				trackedDb,
				"org-1110-clamp",
				{ limit: 120 },
			);
			expect(resOver.response.requeued).toBe(50);
			expect(resOver.requeuedIds).toHaveLength(50);
			expect(resOver.response.remaining).toBe(10);
		} finally {
			recording = false;
		}

		expect(executed.length).toBeGreaterThanOrEqual(4);
		const updateStatements = executed.filter((q) =>
			q.sql.toLowerCase().includes('update "notification_record"'),
		);
		expect(updateStatements.length).toBeGreaterThanOrEqual(1);
		for (const stmt of updateStatements) {
			expect(stmt.paramCount).toBeGreaterThan(0);
			expect(stmt.paramCount).toBeLessThanOrEqual(100);
		}
		for (const stmt of executed) {
			expect(stmt.paramCount).toBeLessThanOrEqual(100);
		}

		const resZero = await requeueFailedNotifications(
			trackedDb,
			"org-1110-clamp",
			{ limit: 0 },
		);
		expect(resZero.response.requeued).toBe(1);
		expect(resZero.response.remaining).toBe(9);

		const resNeg = await requeueFailedNotifications(
			trackedDb,
			"org-1110-clamp",
			{ limit: -5 },
		);
		expect(resNeg.response.requeued).toBe(1);
		expect(resNeg.response.remaining).toBe(8);

		const resFloat = await requeueFailedNotifications(
			trackedDb,
			"org-1110-clamp",
			{ limit: 3.9 },
		);
		expect(resFloat.response.requeued).toBe(3);
		expect(resFloat.response.remaining).toBe(5);

		const resNaN = await requeueFailedNotifications(
			trackedDb,
			"org-1110-clamp",
			{ limit: Number.NaN },
		);
		expect(resNaN.response.requeued).toBe(5);
		expect(resNaN.response.remaining).toBe(0);
	});
});

describe("sanitizeDeliveryError", () => {
	test("che phần params của DrizzleQueryError (thô, bọc prefix, lặp tiền tố, nhiều dòng) và giữ nguyên thông điệp thường", () => {
		const drizzleErr = new DrizzleQueryError(
			"SELECT * FROM student WHERE email = ?",
			["minh@gmail.com", "Minh Tran"],
		);
		const direct = sanitizeDeliveryError(drizzleErr.message);
		expect(direct.rawError).toContain(
			"Failed query: SELECT * FROM student WHERE email = ?",
		);
		expect(direct.rawError).toContain("params: [REDACTED]");
		expect(direct.rawError).not.toContain("minh@gmail.com");
		expect(direct.rawError).not.toContain("Minh Tran");
		expect(direct.failedError).toBe(
			`${NOTIFICATION_ERROR_CODES.DELIVERY_FAILED}: ${direct.rawError}`,
		);

		const wrapped = sanitizeDeliveryError(
			"DrizzleQueryError: Failed query: SELECT 1\nparams: minh@gmail.com,Minh Tran",
		);
		expect(wrapped.rawError).toBe(
			"DrizzleQueryError: Failed query: SELECT 1\nparams: [REDACTED]",
		);
		expect(wrapped.rawError).not.toContain("minh@gmail.com");

		const newlineWrapped = sanitizeDeliveryError(
			"DB wrapper failed\nFailed query: SELECT 1\nparams: minh@gmail.com",
		);
		expect(newlineWrapped.rawError).toBe(
			"DB wrapper failed\nFailed query: SELECT 1\nparams: [REDACTED]",
		);
		expect(newlineWrapped.rawError).not.toContain("minh@gmail.com");

		const doublePrefixed = sanitizeDeliveryError(
			`${NOTIFICATION_ERROR_CODES.DELIVERY_FAILED}: ${NOTIFICATION_ERROR_CODES.DELIVERY_FAILED}: Failed query: UPDATE notification_record SET body = ? WHERE id = ?\nparams: secret@example.com,Nguyen Van A`,
		);
		expect(doublePrefixed.rawError).toBe(
			"Failed query: UPDATE notification_record SET body = ? WHERE id = ?\nparams: [REDACTED]",
		);
		expect(doublePrefixed.failedError).toBe(
			`${NOTIFICATION_ERROR_CODES.DELIVERY_FAILED}: Failed query: UPDATE notification_record SET body = ? WHERE id = ?\nparams: [REDACTED]`,
		);
		expect(doublePrefixed.failedError).not.toContain("secret@example.com");
		expect(doublePrefixed.failedError).not.toContain("Nguyen Van A");

		const multilineParams = sanitizeDeliveryError(
			"Failed query: INSERT INTO notification_record VALUES (?)\r\nparams: line1\nminh@gmail.com\nMinh Tran",
		);
		expect(multilineParams.rawError).toBe(
			"Failed query: INSERT INTO notification_record VALUES (?)\nparams: [REDACTED]",
		);
		expect(multilineParams.rawError).not.toContain("minh@gmail.com");

		const nonDrizzle = sanitizeDeliveryError(
			"upstream validation failed\nparams: invalid field",
		);
		expect(nonDrizzle.rawError).toBe(
			"upstream validation failed\nparams: invalid field",
		);
	});

	test("che Bearer token, Resend API key, cắt <= 500 ký tự và xử lý chuỗi rỗng", () => {
		const longTail = "x".repeat(600);
		const combined = sanitizeDeliveryError(
			`Authorization: Bearer secret-jwt-123 key=re_live_abc_999 ${longTail}`,
		);
		expect(combined.rawError).toContain("Bearer [REDACTED]");
		expect(combined.rawError).toContain("key=[REDACTED]");
		expect(combined.rawError).not.toContain("secret-jwt-123");
		expect(combined.rawError).not.toContain("re_live_abc_999");
		expect(combined.rawError.length).toBeLessThanOrEqual(500);
		expect(combined.failedError.length).toBeLessThanOrEqual(500);

		const blank = sanitizeDeliveryError("   ");
		expect(blank.rawError).toBe("Unknown delivery error");
		expect(blank.failedError).toBe(
			`${NOTIFICATION_ERROR_CODES.DELIVERY_FAILED}: Unknown delivery error`,
		);
	});

	test("deliverNotifications che params của DrizzleQueryError trước khi lưu lastError vào DB khi db.update lỗi", async () => {
		const client = createClient({ url: "file::memory:" });
		const localLibsql = drizzle(client, { schema });
		await migrateTestDb(localLibsql, { migrationsFolder: MIGRATIONS_DIR });
		const realDb = localLibsql as unknown as Db;

		await localLibsql
			.insert(organization)
			.values({ id: "org-upd-err", name: "Academy Update Err" });
		await localLibsql.insert(student).values({
			id: "stu-upd-err",
			orgId: "org-upd-err",
			name: "Minh Tran",
			email: "minh@gmail.com",
		});
		await localLibsql.insert(notificationRecord).values({
			id: "nt-upd-err",
			orgId: "org-upd-err",
			studentId: "stu-upd-err",
			eventType: "class_enrolled",
			eventGroup: "class_invite",
			idempotencyKey: "class_enrolled:upd-err",
			title: "Mời lớp",
			body: "Nội dung",
			channels: "email,in_app",
			recipientEmail: "minh@gmail.com",
			status: "queued",
			retryCount: 0,
		});

		const dbWithFailingSuccessUpdate = new Proxy(realDb, {
			get(target, prop, receiver) {
				if (prop === "update") {
					return (...args: unknown[]) => {
						const builder = Reflect.apply(
							target.update as (...a: unknown[]) => {
								set: (vals: Record<string, unknown>) => {
									where: (...w: unknown[]) => unknown;
								};
							},
							target,
							args,
						);
						const origSet = builder.set.bind(builder);
						builder.set = (vals: Record<string, unknown>) => {
							const setChain = origSet(vals);
							if ("sentAt" in vals) {
								return {
									where: async () => {
										throw new DrizzleQueryError(
											"UPDATE notification_record SET status = ?, sent_at = ? WHERE id = ?",
											["sent", "minh@gmail.com", "Minh Tran"],
										);
									},
								};
							}
							return setChain;
						};
						return builder;
					};
				}
				const value: unknown = Reflect.get(target, prop, receiver);
				return typeof value === "function"
					? (value as (...args: unknown[]) => unknown).bind(target)
					: value;
			},
		}) as Db;

		await deliverNotifications(
			dbWithFailingSuccessUpdate,
			fakeMailer(),
			["nt-upd-err"],
			"https://student.example.com",
			{ retryDelaysMs: [0, 0] },
		);

		const [row] = await localLibsql
			.select()
			.from(notificationRecord)
			.where(eq(notificationRecord.id, "nt-upd-err"));
		expect(row?.status).toBe("failed");
		expect(row?.retryCount).toBe(3);
		expect(row?.lastError).toContain(
			`${NOTIFICATION_ERROR_CODES.DELIVERY_FAILED}: Failed query:`,
		);
		expect(row?.lastError).toContain("params: [REDACTED]");
		expect(row?.lastError).not.toContain("minh@gmail.com");
		expect(row?.lastError).not.toContain("Minh Tran");
	});
});
