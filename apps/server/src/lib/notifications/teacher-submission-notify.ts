import type { Mailer } from "@teacher-os/auth/mail/mailer";
import {
	CLASS_SCOPED_ROLE,
	canAccessFinance,
	canPublishGrade,
} from "@teacher-os/auth/role";
import {
	classAssignment,
	classTeacherAssignment,
	enrollment,
	membership,
	type NotifDot,
	quizAttempt,
	type TeacherNotificationEventType,
	teacherNotification,
	user,
} from "@teacher-os/db/schema/index";
import {
	and,
	eq,
	isNull,
	ne,
	notInArray,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import type { Db } from "../../app";
import { renderHtml, renderText, sanitizeDeliveryError } from "./deliver";
import { resolveMailer, resolveNotificationSendIntervalMs } from "./emit";

const MAX_DISPLAY_NAME_LEN = 80;
const MAX_TITLE_LEN = 160;
const MAX_BODY_LEN = 320;
const DEMO_STUDENT_PREFIX = "demo-student:";

/** Loại ký tự điều khiển (\r, \n, ASCII control) và gom whitespace để chống header/log/body injection. */
export function sanitizeInlineText(
	raw: string | null | undefined,
	fallback = "",
	maxLen = MAX_DISPLAY_NAME_LEN,
): string {
	let cleaned = "";
	if (typeof raw === "string") {
		let prevSpace = false;
		for (let i = 0; i < raw.length; i += 1) {
			const code = raw.charCodeAt(i);
			if (
				code < 0x20 ||
				code === 0x7f ||
				(code >= 0x80 && code <= 0x9f) ||
				(code >= 0x202a && code <= 0x202e) ||
				(code >= 0x2066 && code <= 0x2069)
			) {
				if (!prevSpace && cleaned.length > 0) {
					cleaned += " ";
					prevSpace = true;
				}
				continue;
			}
			const ch = raw[i] ?? "";
			if (/\s/.test(ch)) {
				if (!prevSpace && cleaned.length > 0) {
					cleaned += " ";
					prevSpace = true;
				}
			} else {
				cleaned += ch;
				prevSpace = false;
			}
		}
	}
	cleaned = cleaned.trim();
	if (!cleaned) return fallback;
	return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function hashRecipientHex8(value: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < value.length; i += 1) {
		h = Math.imul(h ^ value.charCodeAt(i), 0x01000193) >>> 0;
	}
	return h.toString(16).padStart(8, "0");
}

function sleep(ms: number): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	const { promise, resolve } = Promise.withResolvers<void>();
	setTimeout(resolve, ms);
	return promise;
}

export interface TeacherSubmissionNotifyInput {
	orgId: string;
	eventType: TeacherNotificationEventType;
	idempotencyKey: string;
	title: string;
	body: string;
	linkPath: string;
	refType: string;
	refId: string;
	studentId: string | null;
	dot: NotifDot;
	emailSubject: string;
	emailBody: string;
}

export interface AssignmentSubmissionNotifyParams {
	orgId: string;
	attemptId: string;
	studentId: string;
	studentName: string | null | undefined;
	assignmentTitle: string | null | undefined;
	className: string | null | undefined;
	isStudyPack: boolean;
	needsManualGrading: boolean;
	correctCount: number;
	totalCount: number;
}

export function buildAssignmentSubmissionNotification(
	params: AssignmentSubmissionNotifyParams,
): TeacherSubmissionNotifyInput {
	const safeStudent = sanitizeInlineText(params.studentName, "Học viên");
	const safeAssignment = sanitizeInlineText(params.assignmentTitle, "Bài tập");
	const safeClass = sanitizeInlineText(params.className, "");
	const eventType: TeacherNotificationEventType = params.isStudyPack
		? "study_pack_submitted"
		: "assignment_submitted";

	const actionTitle = params.isStudyPack
		? `${safeStudent} đã nộp bài Self Study Plan`
		: `${safeStudent} đã nộp bài tập`;
	const title = sanitizeInlineText(
		actionTitle,
		"Có bài nộp mới",
		MAX_TITLE_LEN,
	);

	const scoreOrStatus = params.needsManualGrading
		? "Chờ chấm"
		: `${params.correctCount}/${params.totalCount} câu đúng`;
	const detailParts = [safeAssignment];
	if (safeClass) detailParts.push(safeClass);
	detailParts.push(scoreOrStatus);
	const body = sanitizeInlineText(
		detailParts.join(" · "),
		scoreOrStatus,
		MAX_BODY_LEN,
	);

	const emailBody = `${title}: ${body}.`;

	return {
		orgId: params.orgId,
		eventType,
		idempotencyKey: `${eventType}:${params.attemptId}`,
		title,
		body,
		linkPath: `/grading/${params.attemptId}`,
		refType: "quiz_attempt",
		refId: params.attemptId,
		studentId: params.studentId,
		dot: params.needsManualGrading ? "warn" : "accent",
		emailSubject: title,
		emailBody,
	};
}

export interface StudentPlacementNotifyParams {
	orgId: string;
	submissionId: string;
	studentId: string;
	studentName: string | null | undefined;
}

export function buildStudentPlacementNotification(
	params: StudentPlacementNotifyParams,
): TeacherSubmissionNotifyInput {
	const safeStudent = sanitizeInlineText(params.studentName, "Học viên");
	const title = sanitizeInlineText(
		`${safeStudent} đã nộp bài kiểm tra đầu vào`,
		"Học viên đã nộp bài kiểm tra đầu vào",
		MAX_TITLE_LEN,
	);
	const body = `${safeStudent} vừa hoàn thành bài kiểm tra đầu vào · Chờ chấm`;
	return {
		orgId: params.orgId,
		eventType: "student_placement_submitted",
		idempotencyKey: `student_placement_submitted:${params.submissionId}`,
		title,
		body,
		linkPath: `/students/${params.studentId}?tab=profile`,
		refType: "placement_submission",
		refId: params.submissionId,
		studentId: params.studentId,
		dot: "warn",
		emailSubject: title,
		emailBody: `${title}. Mở hồ sơ học viên để xem kết quả và chấm bài.`,
	};
}

export interface PublicPlacementNotifyParams {
	orgId: string;
	submissionId: string;
	leadId: string;
	leadName: string | null | undefined;
	leadStatus: string | null | undefined;
}

export function buildPublicPlacementNotification(
	params: PublicPlacementNotifyParams,
): TeacherSubmissionNotifyInput {
	const safeGuest = sanitizeInlineText(params.leadName, "Khách");
	const title = "Bài kiểm tra đầu vào mới";
	const body = sanitizeInlineText(
		`${safeGuest} vừa hoàn thành bài kiểm tra đầu vào công khai.`,
		"Có bài kiểm tra đầu vào công khai mới.",
		MAX_BODY_LEN,
	);
	return {
		orgId: params.orgId,
		eventType: "public_placement_submitted",
		idempotencyKey: `public_placement_submitted:${params.submissionId}`,
		title,
		body,
		linkPath: params.leadStatus === "new" ? "/leads?status=new" : "/leads",
		refType: "placement_submission",
		refId: params.submissionId,
		studentId: null,
		dot: "warn",
		// Subject tĩnh an toàn — không nhúng raw guest input để tránh spam/phishing.
		emailSubject: title,
		emailBody: `${body} Mở danh sách học viên tiềm năng để xem chi tiết.`,
	};
}

export interface TeacherSubmissionNotifyDeps {
	getDb(): Db;
	mailer?: Mailer;
	appOrigin?: string;
	runInBackground?(promise: Promise<unknown>): void;
	notificationSendIntervalMs?: number;
}

function isRecipientAuthorizedForEvent(
	memberRole: string,
	eventType: TeacherNotificationEventType,
): boolean {
	if (eventType === "public_placement_submitted") {
		return canAccessFinance(memberRole);
	}
	return canPublishGrade(memberRole);
}

/**
 * Lớp mà sự kiện thuộc về: lớp của lượt giao, hoặc mọi lớp học viên đang học
 * hay từng học với bài test đầu vào. Giáo viên đứng lớp chỉ nhận email khi được
 * phân công một trong các lớp này.
 */
function eventClassIds(input: TeacherSubmissionNotifyInput): SQL {
	if (input.refType === "quiz_attempt") {
		return sql`(
			SELECT eca.class_id FROM ${quizAttempt} ea
			JOIN ${classAssignment} eca ON eca.id = ea.assignment_id
			WHERE ea.id = ${input.refId} AND ea.org_id = ${input.orgId}
				AND eca.org_id = ${input.orgId}
		)`;
	}
	return sql`(
		SELECT ee.class_id FROM ${enrollment} ee
		WHERE ee.student_id = ${input.studentId ?? ""}
			AND ee.org_id = ${input.orgId}
	)`;
}

/**
 * Ghi 1 thông báo vào `teacher_notification` (idempotent theo `(org_id, idempotency_key)`),
 * rồi phát email không PII tuần tự tới các thành viên hợp lệ của org khi dòng được tạo mới.
 * Fail-open hoàn toàn: lỗi DB hoặc lỗi mailer không làm hỏng thao tác nộp bài gốc.
 */
export async function emitTeacherSubmissionNotification(
	deps: TeacherSubmissionNotifyDeps,
	input: TeacherSubmissionNotifyInput,
): Promise<{ createdId: string | null }> {
	if (input.studentId?.startsWith(DEMO_STUDENT_PREFIX)) {
		return { createdId: null };
	}

	try {
		const db = deps.getDb();
		const id = crypto.randomUUID();
		const inserted = await db
			.insert(teacherNotification)
			.values({
				id,
				orgId: input.orgId,
				eventType: input.eventType,
				idempotencyKey: input.idempotencyKey,
				title: input.title,
				body: input.body,
				linkPath: input.linkPath,
				refType: input.refType,
				refId: input.refId,
				studentId: input.studentId,
				dot: input.dot,
			})
			.onConflictDoNothing({
				target: [teacherNotification.orgId, teacherNotification.idempotencyKey],
			})
			.returning({ id: teacherNotification.id });

		const createdId = inserted[0]?.id ?? null;
		if (!createdId) {
			return { createdId: null };
		}

		const mailer = resolveMailer(deps);
		if (!mailer) {
			return { createdId };
		}

		const rows = await db
			.select({
				memberRole: membership.role,
				email: user.email,
			})
			.from(membership)
			.innerJoin(user, eq(membership.userId, user.id))
			.where(
				and(
					eq(membership.orgId, input.orgId),
					or(isNull(user.role), notInArray(user.role, ["student", "admin"])),
					or(
						ne(membership.role, CLASS_SCOPED_ROLE),
						sql`EXISTS (
							SELECT 1 FROM ${classTeacherAssignment} rcta
							WHERE rcta.org_id = ${input.orgId}
								AND rcta.user_id = ${membership.userId}
								AND rcta.class_id IN ${eventClassIds(input)}
						)`,
					),
				),
			);

		const seenEmails = new Set<string>();
		const recipients: string[] = [];
		for (const row of rows) {
			if (!isRecipientAuthorizedForEvent(row.memberRole, input.eventType)) {
				continue;
			}
			const email = row.email.trim().toLowerCase();
			if (!email || seenEmails.has(email)) continue;
			seenEmails.add(email);
			recipients.push(email);
		}

		if (recipients.length === 0) {
			return { createdId };
		}

		const normalizedOrigin = (deps.appOrigin ?? "").trim().replace(/\/+$/, "");
		const linkUrl = normalizedOrigin
			? `${normalizedOrigin}${input.linkPath}`
			: input.linkPath;
		const html = renderHtml(input.emailBody, linkUrl, "Mở xem");
		const text = renderText(input.emailBody, linkUrl);
		const sendIntervalMs = resolveNotificationSendIntervalMs({
			sendIntervalMs: deps.notificationSendIntervalMs,
			runInBackground: deps.runInBackground,
		});

		const deliverAll = async () => {
			for (let idx = 0; idx < recipients.length; idx += 1) {
				if (idx > 0 && sendIntervalMs > 0) {
					await sleep(sendIntervalMs);
				}
				const to = recipients[idx];
				if (!to) continue;
				const recipientKey =
					`tn:${createdId}:${idx}:${hashRecipientHex8(to)}`.slice(0, 255);
				try {
					await mailer.send({
						to,
						subject: input.emailSubject,
						html,
						text,
						idempotencyKey: recipientKey,
					});
				} catch (err) {
					const message = err instanceof Error ? err.message : String(err);
					console.error(
						"[teacher-notifications] email send failed (non-blocking):",
						sanitizeDeliveryError(message).rawError,
					);
				}
			}
		};

		if (deps.runInBackground) {
			deps.runInBackground(
				deliverAll().catch((err) => {
					const message = err instanceof Error ? err.message : String(err);
					console.error(
						"[teacher-notifications] background send failed (non-blocking):",
						sanitizeDeliveryError(message).rawError,
					);
				}),
			);
		} else {
			await deliverAll();
		}

		return { createdId };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(
			"[teacher-notifications] emit failed (submission unaffected):",
			sanitizeDeliveryError(message).rawError,
		);
		return { createdId: null };
	}
}
