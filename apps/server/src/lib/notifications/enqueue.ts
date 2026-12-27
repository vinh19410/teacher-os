import { notificationRecord } from "@teacher-os/db/schema/notification-record";
import { student } from "@teacher-os/db/schema/student";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { isHistoryStudentSql } from "../students/listed-students";
import { resolveOrgMailSender } from "./org-mail-sender";
import { eventGroupOf, type NotificationEvent } from "./templates";

/** Giới hạn tham số bind của Cloudflare D1 (≤ 100): SELECT `IN (...)` tối đa 50 id (≤ 51 params). */
const SELECT_CHUNK = 50;
/** Mỗi dòng `notification_record` bind ~20 tham số (kể cả `html_body` + `text_body`): 4 × 20 = 80 ≤ 100. */
const INSERT_ROW_CHUNK = 4;

export interface EnqueueResult {
	/** id của các bản ghi MỚI được tạo (trùng khóa bị onConflictDoNothing bỏ). */
	createdIds: string[];
	/** id của các bản ghi mới có kênh email đang `queued` cần deliverNotifications gửi. */
	queuedEmailIds: string[];
}

/**
 * Điền thông tin người nhận + snapshot sender/reply-to rồi chèn bản ghi
 * notification_record. Trùng (org_id, idempotency_key) → bỏ qua. Trả id dòng mới.
 */
export async function enqueueNotifications(
	db: Db,
	orgId: string,
	events: NotificationEvent[],
): Promise<EnqueueResult> {
	if (events.length === 0) return { createdIds: [], queuedEmailIds: [] };

	const studentIds = [...new Set(events.map((e) => e.studentId))];
	const emailByStudent = new Map<string, string>();
	for (let i = 0; i < studentIds.length; i += SELECT_CHUNK) {
		const chunk = studentIds.slice(i, i + SELECT_CHUNK);
		const students = await db
			.select({ id: student.id, email: student.email })
			.from(student)
			.where(
				and(
					eq(student.orgId, orgId),
					inArray(student.id, chunk),
					sql`NOT ${isHistoryStudentSql(student.id)}`,
				),
			);
		for (const s of students) {
			emailByStudent.set(s.id, s.email);
		}
	}
	const { senderName, replyToEmail } = await resolveOrgMailSender(db, orgId);
	const now = new Date();
	// Học viên không thuộc org → bỏ qua hoàn toàn; sự kiện chỉ gửi email (`channels: "email"`) khi trống email cũng bỏ qua.
	const rows = events.flatMap((event) => {
		if (!emailByStudent.has(event.studentId)) return [];
		const recipientEmail = (emailByStudent.get(event.studentId) ?? "").trim();
		const hasEmail = recipientEmail.length > 0;

		if (event.channels === "email") {
			if (!hasEmail) return [];
			return [
				{
					id: crypto.randomUUID(),
					orgId,
					studentId: event.studentId,
					eventType: event.eventType,
					eventGroup: eventGroupOf(event.eventType),
					idempotencyKey: event.idempotencyKey,
					title: event.title,
					body: event.body,
					htmlBody: event.htmlBody ?? null,
					textBody: event.textBody ?? null,
					linkPath: event.linkPath,
					refType: event.refType,
					refId: event.refId,
					channels: "email",
					recipientEmail,
					senderName,
					replyToEmail,
					status: "queued" as const,
					sentAt: null,
				},
			];
		}

		const shouldSendEmail = event.channels !== "in_app" && hasEmail;
		return [
			{
				id: crypto.randomUUID(),
				orgId,
				studentId: event.studentId,
				eventType: event.eventType,
				eventGroup: eventGroupOf(event.eventType),
				idempotencyKey: event.idempotencyKey,
				title: event.title,
				body: event.body,
				htmlBody: event.htmlBody ?? null,
				textBody: event.textBody ?? null,
				linkPath: event.linkPath,
				refType: event.refType,
				refId: event.refId,
				channels: shouldSendEmail ? "email,in_app" : "in_app",
				recipientEmail: shouldSendEmail ? recipientEmail : null,
				senderName,
				replyToEmail,
				// Chỉ in-app → đã "gửi" ngay khi tạo, không có gì để deliver.
				status: shouldSendEmail ? ("queued" as const) : ("sent" as const),
				sentAt: shouldSendEmail ? null : now,
			},
		];
	});

	const createdIds: string[] = [];
	const queuedEmailIds: string[] = [];
	for (let i = 0; i < rows.length; i += INSERT_ROW_CHUNK) {
		const chunk = rows.slice(i, i + INSERT_ROW_CHUNK);
		const inserted = await db
			.insert(notificationRecord)
			.values(chunk)
			.onConflictDoNothing()
			.returning({
				id: notificationRecord.id,
				status: notificationRecord.status,
			});
		for (const row of inserted) {
			createdIds.push(row.id);
			if (row.status === "queued") {
				queuedEmailIds.push(row.id);
			}
		}
	}
	return { createdIds, queuedEmailIds };
}
