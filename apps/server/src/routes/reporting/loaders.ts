import type { KernelSnapshot } from "@teacher-os/api/contracts";
import { commentBank } from "@teacher-os/db/schema/comment-bank";
import { notif } from "@teacher-os/db/schema/notif";
import { report } from "@teacher-os/db/schema/report";
import { student } from "@teacher-os/db/schema/student";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { type ClassScope, inScopeStudent } from "../../lib/access/class-scope";

export function buildReportsQuery(
	db: Db,
	orgId: string,
	scope: ClassScope | null,
) {
	return db
		.select({
			id: report.id,
			studentId: report.studentId,
			period: report.period,
			sessions: report.sessions,
			status: report.status,
			sent: report.sent,
			read: report.read,
		})
		.from(report)
		.innerJoin(
			student,
			and(eq(report.studentId, student.id), eq(report.orgId, student.orgId)),
		)
		.where(
			and(
				eq(report.orgId, orgId),
				scope ? inScopeStudent(scope, report.studentId) : undefined,
			),
		)
		.orderBy(asc(report.createdAt), asc(report.id));
}

export function loadReports(
	db: Db,
	orgId: string,
	scope: ClassScope | null,
): Promise<KernelSnapshot["reports"]> {
	return buildReportsQuery(db, orgId, scope);
}

/**
 * Dòng `notif` là câu chữ tự do của cả trung tâm, không gắn lớp nào và có thể
 * nhắc học phí, nên người bị giới hạn theo lớp không nhận dòng nào.
 */
export function buildNotifsQuery(
	db: Db,
	orgId: string,
	scope: ClassScope | null,
) {
	return db
		.select({
			id: notif.id,
			text: notif.text,
			time: notif.time,
			channel: notif.channel,
			dot: notif.dot,
		})
		.from(notif)
		.where(and(eq(notif.orgId, orgId), scope ? sql`0` : undefined))
		.orderBy(asc(notif.createdAt), asc(notif.id));
}

export function loadNotifs(
	db: Db,
	orgId: string,
	scope: ClassScope | null,
): Promise<KernelSnapshot["notifs"]> {
	return buildNotifsQuery(db, orgId, scope);
}

export function buildCommentBankQuery(db: Db, orgId: string) {
	return db
		.select({
			id: commentBank.id,
			tag: commentBank.tag,
			text: commentBank.text,
		})
		.from(commentBank)
		.where(eq(commentBank.orgId, orgId))
		.orderBy(asc(commentBank.createdAt), asc(commentBank.id));
}

export function loadCommentBank(
	db: Db,
	orgId: string,
): Promise<KernelSnapshot["commentBank"]> {
	return buildCommentBankQuery(db, orgId);
}
