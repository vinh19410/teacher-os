import { resolveClassExpectedEndDate } from "@teacher-os/api/class-opening-email";
import type {
	BillingTimelineEvent,
	BillingTimelineResponse,
	ClassAssignmentBulkCreatedResponse,
	ClassAssignmentCreatedResponse,
	ClassAssignmentDeadlineUpdateResponse,
	ClassAssignmentReleaseResponse,
	ClassConfirmOpeningResponse,
	ClassStatusResponse,
	ClassTestAssignedResponse,
	CreatedResponse,
	DebtReminderResponse,
	InvoicePaymentMethod,
	InvoiceTransactionItem,
	OccurrenceMutationResponse,
	StudentCreateResponse,
	StudentInviteResendResponse,
} from "@teacher-os/api/contracts";
import {
	addManualSessionSchema,
	CLASS_ASSIGNMENT_ERROR_CODES,
	CLASS_ERROR_CODES,
	classAssignmentAddTargetsSchema,
	classAssignmentBulkCreateSchema,
	classAssignmentCreateSchema,
	classAssignmentDeadlineUpdateSchema,
	classAssignmentReleaseSchema,
	classConfirmOpeningSchema,
	classCreateSchema,
	classNotesSchema,
	classStatusUpdateSchema,
	classTestAssignSchema,
	classTuitionFeeUpdateSchema,
	classUpdateSchema,
	debtReminderCreateSchema,
	ENROLLMENT_ERROR_CODES,
	enrollStudentSchema,
	IELTS_SKILLS,
	INVOICE_PAYMENT_METHOD_LABEL,
	invoiceCreateSchema,
	invoiceMarkPaidSchema,
	invoicePaymentCreateSchema,
	lessonActionSchema,
	lessonEditSchema,
	MAX_EMAIL_ATTEMPTS,
	milestoneTwoUnlockSchema,
	normalizeClassLevel,
	ORG_MERGE_UNVERIFIED_ERROR,
	occurrenceEditSchema,
	placementCommentSuggestInputSchema,
	RECORDING_ERROR_CODES,
	resendStudentInviteSchema,
	STUDENT_INVITATION_ERROR_CODES,
	sessionAttendanceSaveSchema,
	singleLessonAttendanceSaveSchema,
	studentCreateSchema,
	studentInviteSchema,
} from "@teacher-os/api/contracts";
import {
	generatePaymentCode,
	generatePayToken,
} from "@teacher-os/api/lib/payment-code";
import {
	placementSubmissionDraftPatchSchema,
	placementTeacherGradeSchema,
} from "@teacher-os/api/placement-test-contracts";
import {
	isoToLessonWeekday,
	parseStartDateStrict,
	parseStoredSchedule,
} from "@teacher-os/api/skeleton";
import {
	installmentInvoiceType,
	installmentOfInvoiceType,
	splitTuitionFee,
} from "@teacher-os/api/tuition-milestone";
import { vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import {
	canManageClassSessions,
	canManageClassStatus,
	canPublishGrade,
} from "@teacher-os/auth/role";
import { user as authUser } from "@teacher-os/db/schema/auth";
import { classTable } from "@teacher-os/db/schema/class";
import {
	classAssignment,
	classAssignmentTarget,
} from "@teacher-os/db/schema/class-assignment";
import { classSession } from "@teacher-os/db/schema/class-session";
import { classSessionMeeting } from "@teacher-os/db/schema/class-session-meeting";
import { enrollment } from "@teacher-os/db/schema/enrollment";
import { gradingFeedbackAudioDraft } from "@teacher-os/db/schema/grading-feedback-audio-draft";
import { invoice } from "@teacher-os/db/schema/invoice";
import { attendanceAbsenceShift, lesson } from "@teacher-os/db/schema/lesson";
import { lessonMaterial } from "@teacher-os/db/schema/material";
import { notificationRecord } from "@teacher-os/db/schema/notification-record";
import { orgBankLink } from "@teacher-os/db/schema/org-bank-link";
import { organization } from "@teacher-os/db/schema/organization";
import {
	holidaySessionCancel,
	holidaySessionShift,
} from "@teacher-os/db/schema/organization-holiday";
import { paymentTransaction } from "@teacher-os/db/schema/payment-transaction";
import { quizAttempt } from "@teacher-os/db/schema/quiz-attempt";
import { quizAttemptMedia } from "@teacher-os/db/schema/quiz-attempt-media";
import { sessionPackage } from "@teacher-os/db/schema/session-package";
import { student } from "@teacher-os/db/schema/student";
import { studentInvitation } from "@teacher-os/db/schema/student-invitation";
import {
	syllabus,
	syllabusLesson,
	syllabusModule,
} from "@teacher-os/db/schema/syllabus";
import {
	and,
	desc,
	eq,
	inArray,
	isNull,
	lte,
	ne,
	not,
	notInArray,
	notLike,
	or,
	sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { type Context, Hono } from "hono";
import type { z } from "zod";
import type { Db, KernelCtx } from "../app";
import { classScopeOf } from "../lib/access/class-scope";
import { findPromptReadRefusal } from "../lib/access/unreadable-test-parts";
import type { AiGrader } from "../lib/ai-grading/grader";
import {
	addWholeDeliveryTargets,
	createClassAssignment,
	createClassAssignmentsBulk,
	recallClassAssignment,
	updateClassAssignmentDeadline,
} from "../lib/assignments/class-assignment-service";
import {
	isExamLocked,
	releaseExamAssignments,
} from "../lib/assignments/exam-release";
import { wholeDeliveryIdsSql } from "../lib/assignments/test-delivery";
import {
	assignTestToClass,
	findTestDelivery,
	loadAssignableTestParts,
} from "../lib/assignments/test-delivery-service";
import { applyAttendanceChanges } from "../lib/attendance-service";
import { formatSenderName } from "../lib/brand";
import { isManualClass } from "../lib/class-mode";
import { applyClassStartDateChange } from "../lib/class-start-date-reschedule";
import {
	type CommentSuggestionRateLimiter,
	createCommentSuggestionRateLimiter,
} from "../lib/comment-suggestion/rate-limit";
import { suggestPlacementCommentResponse } from "../lib/comment-suggestion/service";
import type { CommentSuggester } from "../lib/comment-suggestion/suggester";
import { runFeedbackAutoTriggerHook } from "../lib/feedback/trigger-engine";
import type { MediaStore } from "../lib/media-store";
import { createInstallmentCoverageLoader } from "../lib/milestone-lock";
import {
	buildDeliveryIdempotencyKey,
	deliverNotifications,
	renderHtml,
	renderText,
	sanitizeDeliveryError,
} from "../lib/notifications/deliver";
import {
	emitNotifications,
	notificationDepsFrom,
	resolveMailer,
	resolveNotificationSendIntervalMs,
} from "../lib/notifications/emit";
import { enqueueNotifications } from "../lib/notifications/enqueue";
import {
	buildOrgInvitationEmail,
	buildStudentPortalInviteEmail,
} from "../lib/notifications/invite-email";
import { resolveOrgMailSender } from "../lib/notifications/org-mail-sender";
import {
	assignmentPublishedEvents,
	classEnrolledEvent,
	classOpeningConfirmedEvents,
	invoiceIssuedEvent,
	isOpeningStudentNotified,
	scheduleChangedEvents,
	testPublishedEvents,
	tuitionReminderEvent,
} from "../lib/notifications/templates";
import { hasUnverifiedMerge } from "../lib/org-merge/unverified-merge";
import {
	buildEmailPaymentInfo,
	ensurePaymentRefs,
	loadPaymentInstructions,
} from "../lib/payment-instructions";
import { recordManualPayment } from "../lib/payments/record-manual-payment";
import type { PlacementAiGrader } from "../lib/placement-ai/grader";
import {
	findLatestSubmissionForStudent,
	getPlacementSubmissionDetailResponse,
	getPlacementSubmissionMediaResponse,
	gradePlacementSubmissionResponse,
	retryPlacementSubmissionAiResponse,
	savePlacementSubmissionDraftResponse,
} from "../lib/placement-submission-service";
import type { QuizExplanationGenerator } from "../lib/quiz-explanation/generator";
import type { RecordingStore } from "../lib/recording-store";
import { requireFinanceRole } from "../lib/require-finance-role";
import type { SpeakingTranscriptAnalyzer } from "../lib/speaking-analysis/analyzer";
import {
	createSpeakingAnalysisRateLimiter,
	type SpeakingAnalysisRateLimiter,
} from "../lib/speaking-analysis/rate-limit";
import {
	isHistoryStudentSql,
	isListedStudentSql,
} from "../lib/students/listed-students";
import {
	buildImportBatch,
	findClassCurriculum,
	findExistingMaterialIds,
	findSyllabus,
	MAX_IMPORT_NODES,
	selectTemplateTree,
} from "../lib/syllabus-curriculum";
import type { VocabAudioGenerator } from "../lib/vocab/audio-generator";
import type { VocabImageGenerator } from "../lib/vocab/image-generator";
import {
	autoProvisionMeetingsForNewClass,
	deleteRecordingObjectBestEffort,
	deleteZoomMeetingBestEffort,
	ensureSessionMeeting,
	hasLiveR2Recording,
	liveR2RecordingSql,
	nonLiveR2RecordingSql,
	syncZoomMeetingsAfterReschedule,
	syncZoomOnSessionCancelOrDelete,
	syncZoomOnSessionEdit,
} from "../lib/zoom/session-zoom-service";
import type { ZoomClient, ZoomConfig } from "../lib/zoom/zoom-client";
import { assignmentRoutes } from "./assignments";
import { bankLinkRoutes } from "./bank-link";
import { centerFeedbackRoutes } from "./center-feedback";
import { classTeacherRoutes } from "./class-teachers";
import { contentBankRoutes } from "./content-bank";
import { courseRoutes } from "./courses";
import { dailyAttendanceRoutes } from "./daily-attendance";
import {
	dashboardReminderRoutes,
	resolveReminderScope,
} from "./dashboard-reminders";
import {
	activateEnrollment,
	loadClassCancels,
	loadClassShifts,
} from "./enrollment-activation";
import { eventRoutes } from "./events";
import { gradingRoutes } from "./grading";
import { holidayRoutes, isRollbackableConstraintError } from "./holidays";
import { leadRoutes } from "./leads";
import { materialRoutes } from "./materials";
import { mcpTokenRoutes } from "./mcp-tokens";
import { messageTemplateRoutes } from "./message-templates";
import { notificationLogRoutes } from "./notification-logs";
import { paymentTransactionRoutes } from "./payment-transactions";
import { placementTestRoutes } from "./placement-test";
import { questionTypeStatsRoutes } from "./question-type-stats";
import { commentBankRoutes, notifRoutes, reportRoutes } from "./reporting";
import { loadInvoices, loadSnapshot, snapshotViewer } from "./snapshot";
import { studyPackRoutes } from "./study-pack";
import { backfillStuckEnrollments, syllabusRoutes } from "./syllabus";
import { teacherNotificationRoutes } from "./teacher-notifications";
import { vocabLibraryRoutes } from "./vocab-library";
import { vocabTeacherRoutes } from "./vocab-teacher";
import { weeklyReportRoutes } from "./weekly-reports";
import { runZoomSyncTask, zoomDepsFrom } from "./zoom-meeting";

// Re-export để giữ import path cũ của test (kernel.test.ts) sau khi helper
// chuyển sang enrollment-activation.ts.
export { generateScheduleLessons } from "./enrollment-activation";

type Env = { Variables: { kernelCtx: KernelCtx } };
type KernelContext = Context<Env>;

export function kernelRoutes(deps: {
	getDb(): Db;
	getMediaStore?(): MediaStore | undefined;
	getLibraryAudioStore?(): MediaStore | undefined;
	getMaterialsStore?(): MediaStore | undefined;
	getRecordingStore?(): RecordingStore | undefined;
	leadOrgId?: string;
	teacherEmails?: string[];
	corsOrigin?: string | string[];
	corsOrigins?: string | string[];
	/** #454 phase 3: thông báo qua queue — route phát sau khi ghi thành công. */
	mailer?: Parameters<typeof emitNotifications>[0]["mailer"];
	runInBackground?: Parameters<typeof emitNotifications>[0]["runInBackground"];
	/** #454: origin cổng học viên cho link tuyệt đối trong thư (notificationDepsFrom). */
	studentOrigin?: Parameters<typeof emitNotifications>[0]["studentOrigin"];
	/** Origin app web cho link `/pay/<token>` khi `studentOrigin` không thuộc unified LMS. */
	appOrigin?: string;
	/** #463: khoảng chờ giữa các lượt retry email thông báo (test/E2E truyền [0, 0]). */
	notificationRetryDelaysMs?: number[];
	/** #1110: khoảng giãn (ms) giữa hai email liên tiếp khi gửi nền. */
	notificationSendIntervalMs?: number;
	/** #570: cooldown (ms) giữa các lượt gửi lại email lời mời (mặc định 60_000; E2E truyền 0). */
	inviteResendCooldownMs?: number;
	/** Cooldown (ms) giữa các lượt gửi báo cáo tuần thủ công (mặc định 60_000; test/E2E truyền 0). */
	weeklyReportManualCooldownMs?: number;
	/** TOS-33 (#481): grader + vòng retry cho "Thử chấm lại AI" — cùng DI
	 * nguồn buildApp với submit route. */
	getAiGrader?(): AiGrader | undefined;
	/** #730: grader nháp AI placement + origin profile cho link kết quả. */
	getPlacementAiGrader?(): PlacementAiGrader | undefined;
	/** #1180: gợi ý nhận xét tổng quan AI on-demand + rate limiter dùng chung. */
	getCommentSuggester?(): CommentSuggester | undefined;
	commentSuggestionRateLimiter?: CommentSuggestionRateLimiter;
	/** Speaking Transcript & Grammar/Idea Analysis. */
	getSpeakingTranscriptAnalyzer?(): SpeakingTranscriptAnalyzer | undefined;
	speakingAnalysisRateLimiter?: SpeakingAnalysisRateLimiter;
	speakingAnalysisRetryCooldownMs?: number;
	getQuizExplanationGenerator?(): QuizExplanationGenerator | undefined;
	getVocabImageGenerator?(): VocabImageGenerator | undefined;
	getVocabAudioGenerator?(): VocabAudioGenerator | undefined;
	quizExplanationRetryCooldownMs?: number;
	leadOrigins?: string[];
	aiRetryDelaysMs?: number[];
	aiGradingTimeoutMs?: number;
	fetchExternalAudio?: typeof fetch;
	zoom?: ZoomConfig;
	zoomFetch?: typeof fetch;
	getZoomClient?: () => ZoomClient;
	now?: () => Date;
}) {
	const kernel = new Hono<Env>();
	// Không spread `{ ...deps }` để giữ nguyên các lazy getter (như `deps.mailer`);
	// truyền `commentSuggestionRateLimiter` qua tham số thứ 2 tới sub-router.
	const commentSuggestionRateLimiter =
		deps.commentSuggestionRateLimiter ??
		createCommentSuggestionRateLimiter({
			now: deps.now ? () => deps.now?.().getTime() ?? Date.now() : undefined,
		});
	const speakingAnalysisRateLimiter =
		deps.speakingAnalysisRateLimiter ??
		createSpeakingAnalysisRateLimiter({
			now: deps.now ? () => deps.now?.().getTime() ?? Date.now() : undefined,
		});
	const allowedOrigins = Array.isArray(deps.corsOrigins)
		? deps.corsOrigins
		: typeof deps.corsOrigins === "string"
			? [deps.corsOrigins]
			: Array.isArray(deps.corsOrigin)
				? deps.corsOrigin
				: typeof deps.corsOrigin === "string"
					? [deps.corsOrigin]
					: [];

	// Cookies are SameSite=None, so CSRF defense is an explicit Origin check:
	// cross-site writes (POST/PUT/PATCH/DELETE, or non-browser calls without
	// the right Origin) fail closed.
	// POST bodies are JSON-only; form posts die on content-type before parsing.
	kernel.use("*", async (c, next) => {
		if (["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method)) {
			const origin = c.req.header("Origin") ?? "";
			if (!allowedOrigins.includes(origin)) {
				return c.json({ error: "origin not allowed" }, 403);
			}
			if (c.req.method === "POST") {
				const contentType = c.req.header("Content-Type") ?? "";
				if (!contentType.toLowerCase().startsWith("application/json")) {
					return c.json(
						{ error: "content-type must be application/json" },
						415,
					);
				}
			}
		}
		return next();
	});

	// TOS-17 (#451): mọi route /api/invoices và /api/invoices/* đòi quyền tài chính.
	kernel.use("/invoices", requireFinanceRole);
	kernel.use("/invoices/*", requireFinanceRole);

	function unauthorized(c: KernelContext) {
		return c.json({ error: "unauthorized" }, 401);
	}
	const DEFAULT_INVITE_COOLDOWN_MS = 60_000;
	const SYNC_INVITE_MAIL_TIMEOUT_MS = 5_000;

	function canManageStudentInvites(role: string | undefined): boolean {
		return role === undefined ? true : canPublishGrade(role);
	}

	function canGradeStudentPlacement(role: string | undefined): boolean {
		return role === undefined ? true : canPublishGrade(role);
	}

	async function loadOwnedStudentAndPlacementSubmission(
		db: Db,
		orgId: string,
		studentId: string,
	) {
		const [studentRow] = await db
			.select()
			.from(student)
			.where(
				and(
					eq(student.id, studentId),
					eq(student.orgId, orgId),
					isListedStudentSql(student.id),
				),
			)
			.limit(1);
		if (!studentRow) return null;
		const sub = await findLatestSubmissionForStudent(db, orgId, studentRow);
		return { studentRow, sub };
	}

	function canManageClassStatusInKernel(role: string | undefined): boolean {
		return role === undefined ? true : canManageClassStatus(role);
	}

	function classPausedResponse(c: KernelContext) {
		return c.json(
			{
				error: "Lớp đang tạm dừng, không thể thực hiện thao tác này.",
				code: CLASS_ERROR_CODES.CLASS_PAUSED,
				reason: CLASS_ERROR_CODES.CLASS_PAUSED,
			},
			409,
		);
	}

	function forbiddenInviteRole(c: KernelContext) {
		return c.json(
			{
				error: "Trợ giảng không có quyền quản lý lời mời học viên",
				code: "FORBIDDEN",
			},
			403,
		);
	}

	function cooldownResponse(
		c: KernelContext,
		previousAtMs: number,
		nowMs: number,
		cooldownMs: number,
	) {
		const retryAfterSeconds = Math.max(
			1,
			Math.ceil((previousAtMs + cooldownMs - nowMs) / 1000),
		);
		c.header("Retry-After", String(retryAfterSeconds));
		return c.json(
			{
				error: `Vui lòng đợi ${retryAfterSeconds} giây trước khi gửi lại lời mời.`,
				code: STUDENT_INVITATION_ERROR_CODES.RESEND_COOLDOWN,
				retryAfterSeconds,
			},
			429,
		);
	}

	async function loadInviterDisplayName(
		db: Db,
		userId: string,
	): Promise<string> {
		const [row] = await db
			.select({ name: authUser.name })
			.from(authUser)
			.where(eq(authUser.id, userId))
			.limit(1);
		return row?.name?.trim() ?? "";
	}

	async function deliverSingleClassInviteSync(input: {
		db: Db;
		recordId: string;
		idempotencyKey: string;
		now: Date;
	}): Promise<boolean> {
		const mailer = resolveMailer(deps);
		if (!mailer) return false;
		const [row] = await input.db
			.select()
			.from(notificationRecord)
			.where(eq(notificationRecord.id, input.recordId))
			.limit(1);
		if (!row?.recipientEmail) return false;
		const studentOrigin = (deps.studentOrigin ?? "").trim().replace(/\/+$/, "");
		const linkUrl = row.linkPath
			? `${studentOrigin}${row.linkPath}`
			: studentOrigin;
		try {
			await mailer.send({
				to: row.recipientEmail,
				subject: row.title,
				html: renderHtml(row.body, linkUrl),
				text: renderText(row.body, linkUrl),
				idempotencyKey: input.idempotencyKey,
				timeoutMs: SYNC_INVITE_MAIL_TIMEOUT_MS,
				...(row.replyToEmail ? { replyTo: row.replyToEmail } : {}),
				...(row.senderName
					? { fromName: formatSenderName(row.senderName) }
					: {}),
			});
			await input.db
				.update(notificationRecord)
				.set({
					status: sql`CASE WHEN ${notificationRecord.readAt} IS NULL THEN 'sent' ELSE 'read' END`,
					sentAt: input.now,
					lastError: null,
				})
				.where(
					and(
						eq(notificationRecord.id, row.id),
						eq(notificationRecord.resendEpoch, row.resendEpoch),
					),
				);
			return true;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const { rawError, failedError } = sanitizeDeliveryError(message);
			console.error("[invite] class invite email failed:", rawError);
			try {
				await input.db
					.update(notificationRecord)
					.set({
						retryCount: MAX_EMAIL_ATTEMPTS,
						status: "failed",
						lastError: failedError,
					})
					.where(
						and(
							eq(notificationRecord.id, row.id),
							eq(notificationRecord.resendEpoch, row.resendEpoch),
							inArray(notificationRecord.status, ["queued", "failed"]),
						),
					);
			} catch (dbErr) {
				console.error("[invite] failed to persist notification failure", dbErr);
			}
			return false;
		}
	}

	/**
	 * Check-in on a session whose date is after today (VN) is refused. 422, not
	 * 409: the web client maps 409 to a "heal stale snapshot" copy. `error`
	 * carries the machine code too because the client reads `error ?? reason`.
	 */
	function futureSession(c: KernelContext) {
		return c.json({ error: "future-session", reason: "future-session" }, 422);
	}

	/**
	 * #454 phase 3: phát thông báo SAU khi ghi nghiệp vụ thành công, TRƯỚC
	 * return c.json. emitNotifications tự nuốt lỗi (fail-open) nên thao tác
	 * gốc không bao giờ vỡ vì lỗi thông báo.
	 */
	function notify(
		orgId: string,
		events: Parameters<typeof emitNotifications>[2],
	) {
		return emitNotifications(notificationDepsFrom(deps), orgId, events);
	}

	/** #454: studentIds có dòng lesson trong bucket (classId, date) — người nhận schedule_changed. */
	async function bucketStudentIds(
		db: Db,
		classId: string,
		dateISO: string,
		orgId: string,
	): Promise<string[]> {
		const rows = await db
			.select({ studentId: enrollment.studentId })
			.from(lesson)
			.innerJoin(enrollment, eq(lesson.enrollmentId, enrollment.id))
			.where(
				and(
					eq(lesson.orgId, orgId),
					eq(lesson.classId, classId),
					eq(lesson.date, dateISO),
					ne(enrollment.status, "removed"),
				),
			);
		return [...new Set(rows.map((r) => r.studentId))];
	}

	async function readBody<S extends z.ZodType>(
		c: KernelContext,
		schema: S,
	): Promise<
		{ ok: true; data: z.infer<S> } | { ok: false; response: Response }
	> {
		const contentType = c.req.header("Content-Type") ?? "";
		if (!contentType.toLowerCase().startsWith("application/json")) {
			return {
				ok: false,
				response: c.json(
					{ error: "content-type must be application/json" },
					415,
				),
			};
		}
		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return { ok: false, response: c.json({ error: "invalid json" }, 400) };
		}
		const parsed = schema.safeParse(raw);
		if (!parsed.success) {
			return { ok: false, response: c.json({ error: "invalid body" }, 400) };
		}
		return { ok: true, data: parsed.data };
	}
	/**
	 * Class row for write paths: notes only needs existence, while
	 * student-create also reads schedule + sessionsTotal + startDate to
	 * generate dated lessons (issue #98: the skeleton needs startISO) and
	 * curriculum writes read the syllabus pointer.
	 */
	async function findClass(db: Db, classId: string, orgId: string) {
		const [row] = await db
			.select({
				id: classTable.id,
				name: classTable.name,
				level: classTable.level,
				schedule: classTable.schedule,
				sessionsTotal: classTable.sessionsTotal,
				startDate: classTable.startDate,
				syllabusId: classTable.syllabusId,
				mode: classTable.mode,
				tuitionFee: classTable.tuitionFee,
				schedulingMode: classTable.schedulingMode,
				status: classTable.status,
				openingConfirmedAt: classTable.openingConfirmedAt,
				openingNote: classTable.openingNote,
				openingAnnouncementVersion: classTable.openingAnnouncementVersion,
			})
			.from(classTable)
			.where(and(eq(classTable.id, classId), eq(classTable.orgId, orgId)));
		return row;
	}

	/**
	 * Lesson joined with its enrollment so lesson writes can enforce the
	 * class↔enrollment pairing (invariant 2): a lesson claiming class A while
	 * its enrollment sits in class B is a conflict, never a valid check-in.
	 * The five mutable fields ride along for edit, whose conditional WHERE
	 * re-checks them against this pre-read.
	 */
	async function findLessonAction(db: Db, lessonId: string, orgId: string) {
		const [row] = await db
			.select({
				id: lesson.id,
				status: lesson.status,
				classId: lesson.classId,
				classStatus: classTable.status,
				classSchedule: classTable.schedule,
				classSchedulingMode: classTable.schedulingMode,
				studentId: enrollment.studentId,
				enrollmentId: lesson.enrollmentId,
				enrollmentClassId: enrollment.classId,
				enrollmentStatus: enrollment.status,
				day: lesson.day,
				time: lesson.time,
				dur: lesson.dur,
				topic: lesson.topic,
				zoom: lesson.zoom,
				date: lesson.date,
			})
			.from(lesson)
			.innerJoin(enrollment, eq(lesson.enrollmentId, enrollment.id))
			.innerJoin(
				classTable,
				and(eq(lesson.classId, classTable.id), eq(classTable.orgId, orgId)),
			)
			.where(and(eq(lesson.id, lessonId), eq(lesson.orgId, orgId)));
		return row;
	}

	kernel.get("/kernel", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		return c.json(
			await loadSnapshot(
				deps.getDb(),
				ctx.orgId,
				snapshotViewer(ctx, deps.now?.()),
			),
		);
	});

	kernel.get("/students", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const snapshot = await loadSnapshot(
			deps.getDb(),
			ctx.orgId,
			snapshotViewer(ctx),
		);
		return c.json(snapshot.students);
	});

	kernel.post("/students", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, studentCreateSchema);
		if (!body.ok) return body.response;
		const input = body.data;
		const db = deps.getDb();
		const normalizedEmail = input.email.trim().toLowerCase();
		const classId = input.classId?.trim() ?? "";

		const cls =
			classId !== "" ? await findClass(db, classId, ctx.orgId) : undefined;
		if (classId !== "" && !cls) {
			return c.json({ error: "class not found" }, 404);
		}
		if (cls && cls.status !== "active") {
			return classPausedResponse(c);
		}

		async function findExistingByEmail() {
			if (normalizedEmail === "") return undefined;
			const [row] = await db
				.select({
					id: student.id,
					name: student.name,
					onboardingCompletedAt: student.onboardingCompletedAt,
				})
				.from(student)
				.where(
					and(
						eq(student.orgId, ctx.orgId),
						sql`lower(trim(${student.email})) = ${normalizedEmail}`,
						isListedStudentSql(student.id),
					),
				)
				.limit(1);
			return row;
		}

		const existingStudent = await findExistingByEmail();
		if (existingStudent) {
			return c.json(
				{
					error: `Email này đã được dùng cho học viên ${existingStudent.name}`,
					code: STUDENT_INVITATION_ERROR_CODES.ALREADY_IN_ORG,
					existingStudentId: existingStudent.id,
					existingStudentName: existingStudent.name,
					portalLinked: existingStudent.onboardingCompletedAt != null,
				},
				409,
			);
		}

		const studentId = crypto.randomUUID();
		const enrollmentId = cls ? crypto.randomUUID() : undefined;
		const now = deps.now ? deps.now() : new Date();
		const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			db.insert(student).values({
				id: studentId,
				orgId: ctx.orgId,
				name: input.name,
				phone: input.phone,
				email: normalizedEmail,
				zalo: input.phone,
				parentName: input.parentName,
				parentPhone: input.parentPhone,
				entryScore: input.entryScore || null,
				createdAt: now,
			}),
		];
		const deferInvitationAcceptance = Boolean(cls);
		if (normalizedEmail !== "" && !deferInvitationAcceptance) {
			statements.push(
				db
					.update(studentInvitation)
					.set({ status: "accepted", updatedAt: now })
					.where(
						and(
							eq(studentInvitation.orgId, ctx.orgId),
							sql`lower(trim(${studentInvitation.email})) = ${normalizedEmail}`,
							eq(studentInvitation.status, "pending"),
						),
					),
			);
		}
		if (cls && enrollmentId) {
			statements.push(
				db.insert(enrollment).values({
					id: enrollmentId,
					orgId: ctx.orgId,
					classId: cls.id,
					studentId,
					status: sql`CASE WHEN EXISTS (SELECT 1 FROM ${classTable} WHERE ${classTable.id} = ${cls.id} AND ${classTable.orgId} = ${ctx.orgId} AND ${classTable.status} = 'active') THEN 'invited' ELSE NULL END`,
				}),
			);
		}

		try {
			await db.batch(statements);
		} catch (cause) {
			const raced = await findExistingByEmail();
			if (raced) {
				return c.json(
					{
						error: `Email này đã được dùng cho học viên ${raced.name}`,
						code: STUDENT_INVITATION_ERROR_CODES.ALREADY_IN_ORG,
						existingStudentId: raced.id,
						existingStudentName: raced.name,
						portalLinked: raced.onboardingCompletedAt != null,
					},
					409,
				);
			}
			if (cls && isRollbackableConstraintError(cause)) {
				const clsAfter = await findClass(db, cls.id, ctx.orgId);
				if (!clsAfter) {
					return c.json({ error: "class not found" }, 404);
				}
				if (clsAfter.status !== "active") {
					return classPausedResponse(c);
				}
			}
			throw cause;
		}

		async function sendDirectPortalInviteBestEffort(
			className?: string,
		): Promise<boolean | undefined> {
			if (normalizedEmail === "") return undefined;
			const mailer = resolveMailer(deps);
			if (!mailer) return false;
			try {
				const { senderName, replyToEmail } = await resolveOrgMailSender(
					db,
					ctx.orgId,
				);
				const built = buildStudentPortalInviteEmail({
					orgName: senderName,
					studentName: input.name,
					className,
					studentOrigin: deps.studentOrigin,
				});
				await mailer.send({
					to: normalizedEmail,
					subject: built.subject,
					html: built.html,
					text: built.text,
					idempotencyKey: `student_portal_invite:${studentId}:initial`,
					timeoutMs: SYNC_INVITE_MAIL_TIMEOUT_MS,
					...(replyToEmail ? { replyTo: replyToEmail } : {}),
					...(senderName ? { fromName: formatSenderName(senderName) } : {}),
				});
				await db
					.update(student)
					.set({ lastInviteEmailAt: now })
					.where(eq(student.id, studentId));
				return true;
			} catch (error) {
				const msg = error instanceof Error ? error.message : String(error);
				console.error(
					"[invite] portal invite on student create failed:",
					sanitizeDeliveryError(msg).rawError,
				);
				return false;
			}
		}

		if (cls && enrollmentId) {
			const cleanupCreatedStudentAndEnrollment = async () => {
				await db
					.delete(enrollment)
					.where(
						and(
							eq(enrollment.id, enrollmentId),
							eq(enrollment.orgId, ctx.orgId),
							eq(enrollment.status, "invited"),
							sql`NOT EXISTS (SELECT 1 FROM ${lesson} WHERE ${lesson.enrollmentId} = ${enrollmentId} AND ${lesson.orgId} = ${ctx.orgId})`,
						),
					);
				await db
					.delete(student)
					.where(
						and(
							eq(student.id, studentId),
							eq(student.orgId, ctx.orgId),
							sql`NOT EXISTS (SELECT 1 FROM ${enrollment} WHERE ${enrollment.studentId} = ${studentId} AND ${enrollment.orgId} = ${ctx.orgId})`,
							sql`NOT EXISTS (SELECT 1 FROM ${lesson} WHERE ${lesson.enrollmentId} IN (SELECT id FROM ${enrollment} WHERE ${enrollment.studentId} = ${studentId} AND ${enrollment.orgId} = ${ctx.orgId}))`,
						),
					);
			};
			const acceptPendingInvitation = async () => {
				if (normalizedEmail !== "") {
					await db
						.update(studentInvitation)
						.set({ status: "accepted", updatedAt: now })
						.where(
							and(
								eq(studentInvitation.orgId, ctx.orgId),
								sql`lower(trim(${studentInvitation.email})) = ${normalizedEmail}`,
								eq(studentInvitation.status, "pending"),
							),
						);
				}
			};
			if (input.activateNow) {
				const act = await activateEnrollment(db, ctx.orgId, enrollmentId, now);
				if (!act.ok) {
					await cleanupCreatedStudentAndEnrollment();
					if (act.error === "class-paused") {
						return classPausedResponse(c);
					}
					if (act.error === "class") {
						return c.json({ error: "class not found" }, 404);
					}
					return c.json({ error: "enrollment activation failed" }, 500);
				}
				await acceptPendingInvitation();
				const inviteEmailSent = await sendDirectPortalInviteBestEffort(
					cls.name,
				);
				return c.json(
					{
						id: studentId,
						enrollmentId,
						activated: true,
						...(inviteEmailSent !== undefined ? { inviteEmailSent } : {}),
					} satisfies StudentCreateResponse,
					201,
				);
			}
			const clsBeforeNotify = await findClass(db, cls.id, ctx.orgId);
			if (!clsBeforeNotify) {
				await cleanupCreatedStudentAndEnrollment();
				return c.json({ error: "class not found" }, 404);
			}
			if (clsBeforeNotify.status !== "active") {
				await cleanupCreatedStudentAndEnrollment();
				return classPausedResponse(c);
			}
			await acceptPendingInvitation();
			if (normalizedEmail === "") {
				await notify(ctx.orgId, [
					classEnrolledEvent({
						enrollmentId,
						studentId,
						className: cls.name,
					}),
				]);
				return c.json(
					{
						id: studentId,
						enrollmentId,
						activated: false,
					} satisfies StudentCreateResponse,
					201,
				);
			}
			const { createdIds } = await enqueueNotifications(db, ctx.orgId, [
				classEnrolledEvent({
					enrollmentId,
					studentId,
					className: cls.name,
				}),
			]);
			const createdRecordId = createdIds[0];
			const inviteEmailSent = createdRecordId
				? await deliverSingleClassInviteSync({
						db,
						recordId: createdRecordId,
						idempotencyKey: buildDeliveryIdempotencyKey(createdRecordId, 0),
						now,
					})
				: false;
			if (inviteEmailSent) {
				await db
					.update(student)
					.set({ lastInviteEmailAt: now })
					.where(eq(student.id, studentId));
			}
			return c.json(
				{
					id: studentId,
					enrollmentId,
					activated: false,
					inviteEmailSent,
				} satisfies StudentCreateResponse,
				201,
			);
		}

		const inviteEmailSent = await sendDirectPortalInviteBestEffort();
		return c.json(
			{
				id: studentId,
				...(inviteEmailSent !== undefined ? { inviteEmailSent } : {}),
			} satisfies StudentCreateResponse,
			201,
		);
	});

	kernel.post("/students/invite", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canManageStudentInvites(ctx.role)) return forbiddenInviteRole(c);
		const body = await readBody(c, studentInviteSchema);
		if (!body.ok) return body.response;
		const normalizedEmail = body.data.email.trim().toLowerCase();
		const db = deps.getDb();
		const cooldownMs =
			deps.inviteResendCooldownMs ?? DEFAULT_INVITE_COOLDOWN_MS;

		async function findOrgStudentByEmail() {
			const [row] = await db
				.select({
					id: student.id,
					name: student.name,
					onboardingCompletedAt: student.onboardingCompletedAt,
				})
				.from(student)
				.where(
					and(
						eq(student.orgId, ctx.orgId),
						sql`lower(trim(${student.email})) = ${normalizedEmail}`,
						isListedStudentSql(student.id),
					),
				)
				.limit(1);
			return row;
		}

		async function findPendingInviteByEmail() {
			const [row] = await db
				.select({
					id: studentInvitation.id,
					updatedAt: studentInvitation.updatedAt,
				})
				.from(studentInvitation)
				.where(
					and(
						eq(studentInvitation.orgId, ctx.orgId),
						sql`lower(trim(${studentInvitation.email})) = ${normalizedEmail}`,
						eq(studentInvitation.status, "pending"),
					),
				)
				.limit(1);
			return row;
		}

		const existingStudent = await findOrgStudentByEmail();
		if (existingStudent) {
			return c.json(
				{
					error: "Học viên này đã ở trong tổ chức của bạn",
					code: STUDENT_INVITATION_ERROR_CODES.ALREADY_IN_ORG,
					existingStudentId: existingStudent.id,
					existingStudentName: existingStudent.name,
					portalLinked: existingStudent.onboardingCompletedAt != null,
				},
				409,
			);
		}

		const existingInvite = await findPendingInviteByEmail();
		if (existingInvite) {
			return c.json(
				{
					error: "Lời mời đang chờ học viên phản hồi",
					code: STUDENT_INVITATION_ERROR_CODES.INVITATION_ALREADY_PENDING,
					invitationId: existingInvite.id,
					updatedAt: existingInvite.updatedAt,
				},
				409,
			);
		}

		const now = new Date();
		const nowMs = now.getTime();
		if (cooldownMs > 0) {
			const [recentCanceled] = await db
				.select({ createdAt: studentInvitation.createdAt })
				.from(studentInvitation)
				.where(
					and(
						eq(studentInvitation.orgId, ctx.orgId),
						sql`lower(trim(${studentInvitation.email})) = ${normalizedEmail}`,
						eq(studentInvitation.status, "canceled"),
					),
				)
				.orderBy(desc(studentInvitation.createdAt))
				.limit(1);
			if (
				recentCanceled &&
				recentCanceled.createdAt.getTime() > nowMs - cooldownMs
			) {
				return cooldownResponse(
					c,
					recentCanceled.createdAt.getTime(),
					nowMs,
					cooldownMs,
				);
			}
		}

		const mailer = resolveMailer(deps);
		if (!mailer) {
			return c.json(
				{
					error: "Hệ thống gửi email chưa sẵn sàng. Vui lòng thử lại sau.",
					code: STUDENT_INVITATION_ERROR_CODES.EMAIL_UNAVAILABLE,
				},
				503,
			);
		}

		const id = crypto.randomUUID();
		try {
			await db.insert(studentInvitation).values({
				id,
				orgId: ctx.orgId,
				inviterUserId: ctx.userId,
				email: normalizedEmail,
				status: "pending",
				createdAt: now,
				updatedAt: now,
			});
		} catch (cause) {
			const racedStudent = await findOrgStudentByEmail();
			if (racedStudent) {
				return c.json(
					{
						error: "Học viên này đã ở trong tổ chức của bạn",
						code: STUDENT_INVITATION_ERROR_CODES.ALREADY_IN_ORG,
						existingStudentId: racedStudent.id,
						existingStudentName: racedStudent.name,
						portalLinked: racedStudent.onboardingCompletedAt != null,
					},
					409,
				);
			}
			const racedInvite = await findPendingInviteByEmail();
			if (racedInvite) {
				return c.json(
					{
						error: "Lời mời đang chờ học viên phản hồi",
						code: STUDENT_INVITATION_ERROR_CODES.INVITATION_ALREADY_PENDING,
						invitationId: racedInvite.id,
						updatedAt: racedInvite.updatedAt,
					},
					409,
				);
			}
			throw cause;
		}

		try {
			const [{ senderName, replyToEmail }, inviterName] = await Promise.all([
				resolveOrgMailSender(db, ctx.orgId),
				loadInviterDisplayName(db, ctx.userId),
			]);
			const built = buildOrgInvitationEmail({
				orgName: senderName,
				inviterName,
				studentOrigin: deps.studentOrigin,
			});
			await mailer.send({
				to: normalizedEmail,
				subject: built.subject,
				html: built.html,
				text: built.text,
				idempotencyKey: `student_invite:${id}`,
				timeoutMs: SYNC_INVITE_MAIL_TIMEOUT_MS,
				...(replyToEmail ? { replyTo: replyToEmail } : {}),
				...(senderName ? { fromName: formatSenderName(senderName) } : {}),
			});
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			console.error(
				"[invite] failed to send org invitation email:",
				sanitizeDeliveryError(msg).rawError,
			);
			const deleted = await db
				.delete(studentInvitation)
				.where(
					and(
						eq(studentInvitation.id, id),
						eq(studentInvitation.status, "pending"),
					),
				)
				.returning({ id: studentInvitation.id });
			if (deleted.length === 0) {
				const [settled] = await db
					.select()
					.from(studentInvitation)
					.where(eq(studentInvitation.id, id));
				if (settled && settled.status === "accepted") {
					return c.json(settled, 201);
				}
			}
			return c.json(
				{
					error:
						"Không gửi được email lời mời. Vui lòng kiểm tra địa chỉ email hoặc thử lại sau.",
					code: STUDENT_INVITATION_ERROR_CODES.EMAIL_SEND_FAILED,
				},
				502,
			);
		}

		const [created] = await db
			.select()
			.from(studentInvitation)
			.where(eq(studentInvitation.id, id));

		return c.json(created, 201);
	});

	kernel.get("/students/invitations", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const db = deps.getDb();
		const rows = await db
			.select()
			.from(studentInvitation)
			.where(eq(studentInvitation.orgId, ctx.orgId))
			.orderBy(desc(studentInvitation.createdAt));

		return c.json(rows);
	});

	kernel.post("/students/invitations/:id/resend", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canManageStudentInvites(ctx.role)) return forbiddenInviteRole(c);
		const mailer = resolveMailer(deps);
		if (!mailer) {
			return c.json(
				{
					error: "Hệ thống gửi email chưa sẵn sàng. Vui lòng thử lại sau.",
					code: STUDENT_INVITATION_ERROR_CODES.EMAIL_UNAVAILABLE,
				},
				503,
			);
		}

		const id = c.req.param("id");
		const db = deps.getDb();
		const cooldownMs =
			deps.inviteResendCooldownMs ?? DEFAULT_INVITE_COOLDOWN_MS;

		const [existing] = await db
			.select()
			.from(studentInvitation)
			.where(
				and(
					eq(studentInvitation.id, id),
					eq(studentInvitation.orgId, ctx.orgId),
				),
			)
			.limit(1);

		if (existing?.status !== "pending") {
			return c.json(
				{
					error: "Lời mời không tồn tại hoặc đã được xử lý",
					code: STUDENT_INVITATION_ERROR_CODES.INVITATION_NOT_FOUND,
				},
				404,
			);
		}

		const now = new Date();
		const nowMs = now.getTime();
		const previousUpdatedAt = existing.updatedAt;
		if (cooldownMs > 0 && previousUpdatedAt.getTime() > nowMs - cooldownMs) {
			return cooldownResponse(
				c,
				previousUpdatedAt.getTime(),
				nowMs,
				cooldownMs,
			);
		}

		const claimed = await db
			.update(studentInvitation)
			.set({ updatedAt: now })
			.where(
				and(
					eq(studentInvitation.id, id),
					eq(studentInvitation.orgId, ctx.orgId),
					eq(studentInvitation.status, "pending"),
					eq(studentInvitation.updatedAt, previousUpdatedAt),
				),
			)
			.returning({ id: studentInvitation.id });

		if (claimed.length === 0) {
			const [reloaded] = await db
				.select()
				.from(studentInvitation)
				.where(
					and(
						eq(studentInvitation.id, id),
						eq(studentInvitation.orgId, ctx.orgId),
					),
				)
				.limit(1);
			if (reloaded?.status !== "pending") {
				return c.json(
					{
						error: "Lời mời không tồn tại hoặc đã được xử lý",
						code: STUDENT_INVITATION_ERROR_CODES.INVITATION_NOT_FOUND,
					},
					404,
				);
			}
			return cooldownResponse(
				c,
				reloaded.updatedAt.getTime(),
				nowMs,
				Math.max(cooldownMs, 1_000),
			);
		}

		try {
			const [{ senderName, replyToEmail }, inviterName] = await Promise.all([
				resolveOrgMailSender(db, ctx.orgId),
				loadInviterDisplayName(db, ctx.userId),
			]);
			const built = buildOrgInvitationEmail({
				orgName: senderName,
				inviterName,
				studentOrigin: deps.studentOrigin,
			});
			const resendToken = crypto.randomUUID();
			await mailer.send({
				to: existing.email.trim().toLowerCase(),
				subject: built.subject,
				html: built.html,
				text: built.text,
				idempotencyKey: `student_invite:${id}:resend:${resendToken}`,
				timeoutMs: SYNC_INVITE_MAIL_TIMEOUT_MS,
				...(replyToEmail ? { replyTo: replyToEmail } : {}),
				...(senderName ? { fromName: formatSenderName(senderName) } : {}),
			});
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			console.error(
				"[invite] failed to resend org invitation email:",
				sanitizeDeliveryError(msg).rawError,
			);
			await db
				.update(studentInvitation)
				.set({ updatedAt: previousUpdatedAt })
				.where(
					and(
						eq(studentInvitation.id, id),
						eq(studentInvitation.status, "pending"),
						eq(studentInvitation.updatedAt, now),
					),
				);
			return c.json(
				{
					error:
						"Không gửi được email lời mời. Vui lòng kiểm tra địa chỉ email hoặc thử lại sau.",
					code: STUDENT_INVITATION_ERROR_CODES.EMAIL_SEND_FAILED,
				},
				502,
			);
		}

		return c.json({
			ok: true,
			id,
			updatedAt: now,
		} satisfies StudentInviteResendResponse);
	});

	kernel.post("/students/:id/resend-invite", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canManageStudentInvites(ctx.role)) return forbiddenInviteRole(c);
		const body = await readBody(c, resendStudentInviteSchema);
		if (!body.ok) return body.response;
		const mailer = resolveMailer(deps);
		if (!mailer) {
			return c.json(
				{
					error: "Hệ thống gửi email chưa sẵn sàng. Vui lòng thử lại sau.",
					code: STUDENT_INVITATION_ERROR_CODES.EMAIL_UNAVAILABLE,
				},
				503,
			);
		}

		const studentId = c.req.param("id");
		const db = deps.getDb();
		const cooldownMs =
			deps.inviteResendCooldownMs ?? DEFAULT_INVITE_COOLDOWN_MS;

		const [studentRow] = await db
			.select()
			.from(student)
			.where(
				and(
					eq(student.id, studentId),
					eq(student.orgId, ctx.orgId),
					isListedStudentSql(student.id),
				),
			)
			.limit(1);

		if (!studentRow) {
			return c.json(
				{
					error: "Không tìm thấy học viên",
					code: STUDENT_INVITATION_ERROR_CODES.INVITATION_NOT_FOUND,
				},
				404,
			);
		}

		const recipientEmail = studentRow.email.trim().toLowerCase();
		if (!recipientEmail) {
			return c.json({ error: "Học viên chưa có địa chỉ email" }, 400);
		}

		const requestedEnrollmentId = body.data.enrollmentId?.trim() ?? "";
		type ResendTargetResult =
			| {
					ok: true;
					invitedEnrollment:
						| { id: string; classId: string; className: string }
						| undefined;
					activeClassForPortal: { className: string } | undefined;
			  }
			| { ok: false; kind: "not-found" | "paused" };

		const resolveResendTarget = async (): Promise<ResendTargetResult> => {
			if (requestedEnrollmentId !== "") {
				const [matched] = await db
					.select({
						id: enrollment.id,
						classId: enrollment.classId,
						className: classTable.name,
						classStatus: classTable.status,
					})
					.from(enrollment)
					.innerJoin(
						classTable,
						and(
							eq(enrollment.classId, classTable.id),
							eq(classTable.orgId, ctx.orgId),
						),
					)
					.where(
						and(
							eq(enrollment.id, requestedEnrollmentId),
							eq(enrollment.studentId, studentRow.id),
							eq(enrollment.orgId, ctx.orgId),
							eq(enrollment.status, "invited"),
						),
					)
					.limit(1);
				if (!matched) {
					return { ok: false, kind: "not-found" };
				}
				if (matched.classStatus !== "active") {
					return { ok: false, kind: "paused" };
				}
				return {
					ok: true,
					invitedEnrollment: {
						id: matched.id,
						classId: matched.classId,
						className: matched.className,
					},
					activeClassForPortal: undefined,
				};
			}

			const [[latestInvited], activeClassRows, pausedEnrollmentRows] =
				await Promise.all([
					db
						.select({
							id: enrollment.id,
							classId: enrollment.classId,
							className: classTable.name,
						})
						.from(enrollment)
						.innerJoin(
							classTable,
							and(
								eq(enrollment.classId, classTable.id),
								eq(classTable.orgId, ctx.orgId),
							),
						)
						.where(
							and(
								eq(enrollment.studentId, studentRow.id),
								eq(enrollment.orgId, ctx.orgId),
								eq(enrollment.status, "invited"),
								eq(classTable.status, "active"),
							),
						)
						.orderBy(desc(enrollment.createdAt), desc(enrollment.id))
						.limit(1),
					db
						.select({ className: classTable.name })
						.from(enrollment)
						.innerJoin(
							classTable,
							and(
								eq(enrollment.classId, classTable.id),
								eq(classTable.orgId, ctx.orgId),
							),
						)
						.where(
							and(
								eq(enrollment.studentId, studentRow.id),
								eq(enrollment.orgId, ctx.orgId),
								eq(enrollment.status, "active"),
								eq(classTable.status, "active"),
							),
						)
						.orderBy(desc(enrollment.createdAt), desc(enrollment.id))
						.limit(1),
					db
						.select({ id: enrollment.id })
						.from(enrollment)
						.innerJoin(
							classTable,
							and(
								eq(enrollment.classId, classTable.id),
								eq(classTable.orgId, ctx.orgId),
							),
						)
						.where(
							and(
								eq(enrollment.studentId, studentRow.id),
								eq(enrollment.orgId, ctx.orgId),
								inArray(enrollment.status, ["invited", "active"]),
								ne(classTable.status, "active"),
							),
						)
						.limit(1),
				]);

			if (
				!latestInvited &&
				!activeClassRows[0] &&
				pausedEnrollmentRows.length > 0
			) {
				return { ok: false, kind: "paused" };
			}
			return {
				ok: true,
				invitedEnrollment: latestInvited,
				activeClassForPortal: activeClassRows[0],
			};
		};

		const rejectResendTarget = (kind: "not-found" | "paused") =>
			kind === "paused"
				? classPausedResponse(c)
				: c.json(
						{
							error: "Lời mời vào lớp không tồn tại hoặc đã được xử lý",
							code: STUDENT_INVITATION_ERROR_CODES.INVITATION_NOT_FOUND,
						},
						404,
					);

		const initialTarget = await resolveResendTarget();
		if (!initialTarget.ok) {
			return rejectResendTarget(initialTarget.kind);
		}

		if (
			studentRow.onboardingCompletedAt != null &&
			!initialTarget.invitedEnrollment
		) {
			return c.json(
				{
					error: "Học viên này đã tham gia cổng học viên",
					code: STUDENT_INVITATION_ERROR_CODES.ALREADY_JOINED,
				},
				409,
			);
		}

		const now = new Date();
		const nowMs = now.getTime();
		const previousLastInviteAt = studentRow.lastInviteEmailAt;
		if (
			cooldownMs > 0 &&
			previousLastInviteAt &&
			previousLastInviteAt.getTime() > nowMs - cooldownMs
		) {
			return cooldownResponse(
				c,
				previousLastInviteAt.getTime(),
				nowMs,
				cooldownMs,
			);
		}

		const claimed = await db
			.update(student)
			.set({ lastInviteEmailAt: now })
			.where(
				and(
					eq(student.id, studentRow.id),
					eq(student.orgId, ctx.orgId),
					previousLastInviteAt
						? eq(student.lastInviteEmailAt, previousLastInviteAt)
						: isNull(student.lastInviteEmailAt),
				),
			)
			.returning({ id: student.id });

		if (claimed.length === 0) {
			const racedTarget = await resolveResendTarget();
			if (!racedTarget.ok) {
				return rejectResendTarget(racedTarget.kind);
			}
			const [reloaded] = await db
				.select({ lastInviteEmailAt: student.lastInviteEmailAt })
				.from(student)
				.where(and(eq(student.id, studentRow.id), eq(student.orgId, ctx.orgId)))
				.limit(1);
			const refMs = reloaded?.lastInviteEmailAt?.getTime() ?? nowMs;
			return cooldownResponse(c, refMs, nowMs, Math.max(cooldownMs, 1_000));
		}

		const rollbackClaimedInvite = async () => {
			await db
				.update(student)
				.set({ lastInviteEmailAt: previousLastInviteAt })
				.where(
					and(
						eq(student.id, studentRow.id),
						eq(student.lastInviteEmailAt, now),
					),
				);
		};

		// Re-check class status after claiming cooldown timestamp so a concurrent pause
		// never sends an email or queues notifications and rolls back `lastInviteEmailAt`.
		const postClaimTarget = await resolveResendTarget();
		if (!postClaimTarget.ok) {
			await rollbackClaimedInvite();
			return rejectResendTarget(postClaimTarget.kind);
		}
		if (
			studentRow.onboardingCompletedAt != null &&
			!postClaimTarget.invitedEnrollment
		) {
			await rollbackClaimedInvite();
			return c.json(
				{
					error: "Học viên này đã tham gia cổng học viên",
					code: STUDENT_INVITATION_ERROR_CODES.ALREADY_JOINED,
				},
				409,
			);
		}

		const invitedEnrollment = postClaimTarget.invitedEnrollment;
		const activeClassForPortal = postClaimTarget.activeClassForPortal;

		const resendToken = crypto.randomUUID();
		if (invitedEnrollment) {
			const baseKey = `class_enrolled:${invitedEnrollment.id}`;
			await enqueueNotifications(db, ctx.orgId, [
				classEnrolledEvent({
					enrollmentId: invitedEnrollment.id,
					studentId: studentRow.id,
					className: invitedEnrollment.className,
				}),
			]);
			const [recordRow] = await db
				.select({ id: notificationRecord.id })
				.from(notificationRecord)
				.where(
					and(
						eq(notificationRecord.orgId, ctx.orgId),
						eq(notificationRecord.idempotencyKey, baseKey),
					),
				)
				.limit(1);

			const ok = recordRow
				? await deliverSingleClassInviteSync({
						db,
						recordId: recordRow.id,
						idempotencyKey: `${baseKey}:resend:${resendToken}`,
						now,
					})
				: false;
			if (!ok) {
				await rollbackClaimedInvite();
				return c.json(
					{
						error:
							"Không gửi được email lời mời. Vui lòng kiểm tra địa chỉ email hoặc thử lại sau.",
						code: STUDENT_INVITATION_ERROR_CODES.EMAIL_SEND_FAILED,
					},
					502,
				);
			}
			return c.json({
				ok: true,
				id: studentRow.id,
				updatedAt: now,
			} satisfies StudentInviteResendResponse);
		}

		try {
			const activeClass =
				activeClassForPortal ??
				(
					await db
						.select({ className: classTable.name })
						.from(enrollment)
						.innerJoin(
							classTable,
							and(
								eq(enrollment.classId, classTable.id),
								eq(classTable.orgId, ctx.orgId),
							),
						)
						.where(
							and(
								eq(enrollment.studentId, studentRow.id),
								eq(enrollment.orgId, ctx.orgId),
								eq(enrollment.status, "active"),
								eq(classTable.status, "active"),
							),
						)
						.orderBy(desc(enrollment.createdAt), desc(enrollment.id))
						.limit(1)
				)[0];
			const { senderName, replyToEmail } = await resolveOrgMailSender(
				db,
				ctx.orgId,
			);
			const built = buildStudentPortalInviteEmail({
				orgName: senderName,
				studentName: studentRow.name,
				className: activeClass?.className,
				studentOrigin: deps.studentOrigin,
			});
			await mailer.send({
				to: recipientEmail,
				subject: built.subject,
				html: built.html,
				text: built.text,
				idempotencyKey: `student_portal_invite:${studentRow.id}:resend:${resendToken}`,
				timeoutMs: SYNC_INVITE_MAIL_TIMEOUT_MS,
				...(replyToEmail ? { replyTo: replyToEmail } : {}),
				...(senderName ? { fromName: formatSenderName(senderName) } : {}),
			});
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			console.error(
				"[invite] failed to resend student portal invite:",
				sanitizeDeliveryError(msg).rawError,
			);
			await rollbackClaimedInvite();
			return c.json(
				{
					error:
						"Không gửi được email lời mời. Vui lòng kiểm tra địa chỉ email hoặc thử lại sau.",
					code: STUDENT_INVITATION_ERROR_CODES.EMAIL_SEND_FAILED,
				},
				502,
			);
		}

		return c.json({
			ok: true,
			id: studentRow.id,
			updatedAt: now,
		} satisfies StudentInviteResendResponse);
	});

	kernel.delete("/students/invitations/:id", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canManageStudentInvites(ctx.role)) return forbiddenInviteRole(c);
		const id = c.req.param("id");
		const db = deps.getDb();

		const [existing] = await db
			.select()
			.from(studentInvitation)
			.where(
				and(
					eq(studentInvitation.id, id),
					eq(studentInvitation.orgId, ctx.orgId),
					eq(studentInvitation.status, "pending"),
				),
			);

		if (!existing) {
			return c.json(
				{
					error: "Lời mời không tồn tại hoặc đã được xử lý",
					code: STUDENT_INVITATION_ERROR_CODES.INVITATION_NOT_FOUND,
				},
				404,
			);
		}

		await db
			.update(studentInvitation)
			.set({ status: "canceled", updatedAt: new Date() })
			.where(eq(studentInvitation.id, id));

		return c.json({ ok: true });
	});

	// Issue #122 / Issue #257: enroll an EXISTING student into a class —
	// this is the ONLY way teachers attach students to classes.
	// Students originate from student portal provisioning on first portal login.
	kernel.post("/classes/:id/enroll", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, enrollStudentSchema);
		if (!body.ok) return body.response;
		const input = body.data;
		const db = deps.getDb();
		const classId = c.req.param("id");

		const cls = await findClass(db, classId, ctx.orgId);
		if (!cls) {
			return c.json({ error: "class not found" }, 404);
		}
		if (cls.status !== "active") {
			return classPausedResponse(c);
		}
		const [existingStudent] = await db
			.select({ id: student.id })
			.from(student)
			.where(
				and(
					eq(student.id, input.studentId),
					eq(student.orgId, ctx.orgId),
					// Hồ sơ chỉ giữ lịch sử không quay lại học được.
					sql`NOT ${isHistoryStudentSql(student.id)}`,
				),
			);
		if (!existingStudent) {
			return c.json({ error: "student not found" }, 404);
		}
		const [dupe] = await db
			.select({ id: enrollment.id })
			.from(enrollment)
			.where(
				and(
					eq(enrollment.orgId, ctx.orgId),
					eq(enrollment.classId, classId),
					eq(enrollment.studentId, input.studentId),
					ne(enrollment.status, "removed"),
				),
			);
		if (dupe) {
			return c.json({ error: "student already enrolled" }, 409);
		}

		const enrollmentId = crypto.randomUUID();
		try {
			await db.insert(enrollment).values({
				id: enrollmentId,
				orgId: ctx.orgId,
				classId: cls.id,
				studentId: input.studentId,
				status: sql`CASE WHEN EXISTS (SELECT 1 FROM ${classTable} WHERE ${classTable.id} = ${cls.id} AND ${classTable.orgId} = ${ctx.orgId} AND ${classTable.status} = 'active') THEN 'invited' ELSE NULL END`,
			});
		} catch (err) {
			if (isRollbackableConstraintError(err)) {
				const [clsAfter, dupeAfter, studentAfter] = await Promise.all([
					findClass(db, classId, ctx.orgId),
					db
						.select({ id: enrollment.id })
						.from(enrollment)
						.where(
							and(
								eq(enrollment.orgId, ctx.orgId),
								eq(enrollment.classId, classId),
								eq(enrollment.studentId, input.studentId),
								ne(enrollment.status, "removed"),
							),
						)
						.limit(1),
					db
						.select({ id: student.id })
						.from(student)
						.where(
							and(
								eq(student.id, input.studentId),
								eq(student.orgId, ctx.orgId),
							),
						)
						.limit(1),
				]);
				if (!clsAfter) {
					return c.json({ error: "class not found" }, 404);
				}
				if (studentAfter.length === 0) {
					return c.json({ error: "student not found" }, 404);
				}
				if (dupeAfter.length > 0) {
					return c.json({ error: "student already enrolled" }, 409);
				}
				if (clsAfter.status !== "active") {
					return classPausedResponse(c);
				}
			}
			throw err;
		}
		if (input.activateNow === true) {
			const now = deps.now ? deps.now() : new Date();
			const act = await activateEnrollment(db, ctx.orgId, enrollmentId, now);
			if (!act.ok) {
				await db
					.delete(enrollment)
					.where(
						and(
							eq(enrollment.id, enrollmentId),
							eq(enrollment.orgId, ctx.orgId),
							eq(enrollment.status, "invited"),
							sql`NOT EXISTS (SELECT 1 FROM ${lesson} WHERE ${lesson.enrollmentId} = ${enrollmentId} AND ${lesson.orgId} = ${ctx.orgId})`,
						),
					);
				if (act.error === "class-paused") {
					return classPausedResponse(c);
				}
				if (act.error === "removed") {
					return c.json(
						{
							error: "Học viên đã bị xóa khỏi lớp.",
							code: ENROLLMENT_ERROR_CODES.ALREADY_REMOVED,
						},
						409,
					);
				}
				if (act.error === "enrollment-status-changed") {
					return c.json(
						{
							error: "Trạng thái ghi danh đã thay đổi.",
							code: ENROLLMENT_ERROR_CODES.STATUS_CHANGED,
						},
						409,
					);
				}
				if (act.error === "class") {
					return c.json({ error: "class not found" }, 404);
				}
				return c.json({ error: "enrollment activation failed" }, 500);
			}
		} else {
			const clsBeforeNotify = await findClass(db, cls.id, ctx.orgId);
			if (clsBeforeNotify?.status !== "active") {
				await db
					.delete(enrollment)
					.where(
						and(
							eq(enrollment.id, enrollmentId),
							eq(enrollment.orgId, ctx.orgId),
							eq(enrollment.status, "invited"),
							sql`NOT EXISTS (SELECT 1 FROM ${lesson} WHERE ${lesson.enrollmentId} = ${enrollmentId} AND ${lesson.orgId} = ${ctx.orgId})`,
						),
					);
				if (!clsBeforeNotify) {
					return c.json({ error: "class not found" }, 404);
				}
				return classPausedResponse(c);
			}
			await notify(ctx.orgId, [
				classEnrolledEvent({
					enrollmentId,
					studentId: input.studentId,
					className: cls.name,
				}),
			]);
		}
		return c.json({ id: enrollmentId } satisfies CreatedResponse, 201);
	});

	/**
	 * POST /api/enrollments/:enrollmentId/accept
	 *
	 * Kích hoạt enrollment: chuyển 'invited' -> 'active' và sinh sessionPackage + lessons.
	 * 1 endpoint, 2 caller: nút "Kích hoạt" của teacher trên roster admin và nút
	 * "Tham gia lớp" của student portal (POST /api/student/enrollments/:id/accept).
	 * Logic dùng chung (idempotent, CAS) nằm ở enrollment-activation.ts.
	 */
	kernel.post("/enrollments/:enrollmentId/accept", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const db = deps.getDb();
		const enrollmentId = c.req.param("enrollmentId");

		const now = deps.now ? deps.now() : new Date();
		const result = await activateEnrollment(db, ctx.orgId, enrollmentId, now);
		if (result.ok) {
			return c.json({ ok: true });
		}
		if (result.error === "class-paused") {
			return classPausedResponse(c);
		}
		if (result.error === "removed") {
			return c.json(
				{
					error: "Học viên đã bị xóa khỏi lớp.",
					code: ENROLLMENT_ERROR_CODES.ALREADY_REMOVED,
				},
				409,
			);
		}
		if (result.error === "enrollment-status-changed") {
			return c.json(
				{
					error: "Trạng thái ghi danh đã thay đổi.",
					code: ENROLLMENT_ERROR_CODES.STATUS_CHANGED,
				},
				409,
			);
		}
		return c.json(
			{
				error:
					result.error === "class" ? "class not found" : "enrollment not found",
			},
			404,
		);
	});

	/**
	 * DELETE /api/enrollments/:enrollmentId
	 *
	 * - Với `invited`: xóa cứng nguyên tử khi status vẫn là `invited`.
	 * - Với `active`: soft delete (`status = 'removed'`, `removed_at = now`)
	 *   trong 1 `db.batch` dùng forced NOT NULL violation guard ở Statement 0:
	 *   hủy gói buổi đang active, giữ buổi đã học/điểm danh và xóa buổi chưa
	 *   điểm danh, xóa draft quiz_attempt + dọn R2 media best-effort qua
	 *   `.returning()`, xóa target bài tập chưa nộp (`NOT EXISTS` submitted).
	 */
	kernel.delete("/enrollments/:enrollmentId", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canManageClassStatusInKernel(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const db = deps.getDb();
		const enrollmentId = c.req.param("enrollmentId");

		const [row] = await db
			.select({
				id: enrollment.id,
				classId: enrollment.classId,
				studentId: enrollment.studentId,
				status: enrollment.status,
			})
			.from(enrollment)
			.where(
				and(eq(enrollment.id, enrollmentId), eq(enrollment.orgId, ctx.orgId)),
			);
		if (!row) {
			return c.json({ error: "enrollment not found" }, 404);
		}
		if (row.status === "removed") {
			return c.json(
				{
					error: "Học viên đã bị xóa khỏi lớp.",
					code: ENROLLMENT_ERROR_CODES.ALREADY_REMOVED,
				},
				409,
			);
		}
		if (row.status === "invited") {
			const deleted = await db
				.delete(enrollment)
				.where(
					and(
						eq(enrollment.id, enrollmentId),
						eq(enrollment.orgId, ctx.orgId),
						eq(enrollment.status, "invited"),
					),
				)
				.returning({ id: enrollment.id });
			if (deleted.length === 0) {
				const [after] = await db
					.select({ status: enrollment.status })
					.from(enrollment)
					.where(
						and(
							eq(enrollment.id, enrollmentId),
							eq(enrollment.orgId, ctx.orgId),
						),
					);
				if (!after) {
					return c.json({ error: "enrollment not found" }, 404);
				}
				return c.json(
					{
						error:
							after.status === "removed"
								? "Học viên đã bị xóa khỏi lớp."
								: "Trạng thái ghi danh đã thay đổi.",
						code:
							after.status === "removed"
								? ENROLLMENT_ERROR_CODES.ALREADY_REMOVED
								: ENROLLMENT_ERROR_CODES.STATUS_CHANGED,
					},
					409,
				);
			}
			return c.json({ ok: true });
		}
		if (row.status !== "active") {
			return c.json(
				{
					error: "Trạng thái ghi danh đã thay đổi.",
					code: ENROLLMENT_ERROR_CODES.STATUS_CHANGED,
				},
				409,
			);
		}

		const now = deps.now ? deps.now() : new Date();
		const classAssignmentIdsSubquery = db
			.select({ id: classAssignment.id })
			.from(classAssignment)
			.where(
				and(
					eq(classAssignment.orgId, ctx.orgId),
					eq(classAssignment.classId, row.classId),
				),
			);
		const removedAttemptIdsSubquery = db
			.select({ id: quizAttempt.id })
			.from(quizAttempt)
			.where(
				and(
					eq(quizAttempt.orgId, ctx.orgId),
					eq(quizAttempt.studentId, row.studentId),
					eq(quizAttempt.mode, "assignment"),
					eq(quizAttempt.status, "in_progress"),
					inArray(quizAttempt.assignmentId, classAssignmentIdsSubquery),
				),
			);
		const removedGuardSql = sql`EXISTS (SELECT 1 FROM ${enrollment} WHERE ${enrollment.id} = ${enrollmentId} AND ${enrollment.orgId} = ${ctx.orgId} AND ${enrollment.status} = 'removed')`;

		let batchResults: unknown[];
		try {
			batchResults = await db.batch([
				db
					.update(enrollment)
					.set({
						status: sql`CASE WHEN ${enrollment.status} = 'active' THEN 'removed' ELSE NULL END`,
						removedAt: now,
					})
					.where(
						and(
							eq(enrollment.id, enrollmentId),
							eq(enrollment.orgId, ctx.orgId),
						),
					)
					.returning({ id: enrollment.id }),
				db
					.update(sessionPackage)
					.set({ status: "cancelled" })
					.where(
						and(
							eq(sessionPackage.orgId, ctx.orgId),
							eq(sessionPackage.enrollmentId, enrollmentId),
							eq(sessionPackage.status, "active"),
						),
					),
				db.delete(attendanceAbsenceShift).where(
					and(
						eq(attendanceAbsenceShift.orgId, ctx.orgId),
						eq(attendanceAbsenceShift.enrollmentId, enrollmentId),
						inArray(
							attendanceAbsenceShift.makeupLessonId,
							db
								.select({ id: lesson.id })
								.from(lesson)
								.where(
									and(
										eq(lesson.orgId, ctx.orgId),
										eq(lesson.enrollmentId, enrollmentId),
										notInArray(lesson.status, ["completed", "absent"]),
										isNull(lesson.attendance),
										or(
											isNull(lesson.attendanceNote),
											eq(lesson.attendanceNote, ""),
										),
									),
								),
						),
					),
				),
				db
					.delete(lesson)
					.where(
						and(
							eq(lesson.orgId, ctx.orgId),
							eq(lesson.enrollmentId, enrollmentId),
							notInArray(lesson.status, ["completed", "absent"]),
							isNull(lesson.attendance),
							or(isNull(lesson.attendanceNote), eq(lesson.attendanceNote, "")),
						),
					),
				db
					.delete(gradingFeedbackAudioDraft)
					.where(
						and(
							eq(gradingFeedbackAudioDraft.orgId, ctx.orgId),
							inArray(
								gradingFeedbackAudioDraft.attemptId,
								removedAttemptIdsSubquery,
							),
							removedGuardSql,
						),
					)
					.returning({ audioKey: gradingFeedbackAudioDraft.audioKey }),
				db
					.delete(quizAttemptMedia)
					.where(
						and(
							eq(quizAttemptMedia.orgId, ctx.orgId),
							inArray(quizAttemptMedia.attemptId, removedAttemptIdsSubquery),
							removedGuardSql,
						),
					)
					.returning({ mediaKey: quizAttemptMedia.mediaKey }),
				db
					.delete(quizAttempt)
					.where(
						and(
							eq(quizAttempt.orgId, ctx.orgId),
							eq(quizAttempt.studentId, row.studentId),
							eq(quizAttempt.mode, "assignment"),
							eq(quizAttempt.status, "in_progress"),
							inArray(quizAttempt.assignmentId, classAssignmentIdsSubquery),
							removedGuardSql,
						),
					)
					.returning({
						mediaKey: quizAttempt.mediaKey,
						feedbackAudioKey: quizAttempt.feedbackAudioKey,
					}),
				db
					.delete(classAssignmentTarget)
					.where(
						and(
							eq(classAssignmentTarget.orgId, ctx.orgId),
							eq(classAssignmentTarget.studentId, row.studentId),
							isNull(classAssignmentTarget.submittedAt),
							inArray(
								classAssignmentTarget.assignmentId,
								classAssignmentIdsSubquery,
							),
							sql`NOT EXISTS (SELECT 1 FROM ${quizAttempt} qa WHERE qa.org_id = ${ctx.orgId} AND qa.assignment_id = ${classAssignmentTarget.assignmentId} AND qa.student_id = ${row.studentId} AND qa.mode = 'assignment' AND qa.status = 'submitted')`,
							removedGuardSql,
						),
					),
			]);
		} catch (err) {
			if (
				isRollbackableConstraintError(err) ||
				(err instanceof Error && isRollbackableConstraintError(err.cause))
			) {
				const [after] = await db
					.select({ status: enrollment.status })
					.from(enrollment)
					.where(
						and(
							eq(enrollment.id, enrollmentId),
							eq(enrollment.orgId, ctx.orgId),
						),
					);
				if (!after) {
					return c.json({ error: "enrollment not found" }, 404);
				}
				return c.json(
					{
						error:
							after.status === "removed"
								? "Học viên đã bị xóa khỏi lớp."
								: "Trạng thái ghi danh đã thay đổi.",
						code:
							after.status === "removed"
								? ENROLLMENT_ERROR_CODES.ALREADY_REMOVED
								: ENROLLMENT_ERROR_CODES.STATUS_CHANGED,
					},
					409,
				);
			}
			throw err;
		}

		const [
			updatedEnrRaw,
			,
			,
			,
			deletedAudioDraftsRaw,
			deletedAttemptMediaRaw,
			deletedAttemptsRaw,
		] = batchResults;
		const updatedEnr = updatedEnrRaw as Array<{ id: string }> | undefined;
		if (!updatedEnr || updatedEnr.length === 0) {
			return c.json({ error: "enrollment not found" }, 404);
		}

		const deletedAudioDrafts =
			(deletedAudioDraftsRaw as
				| Array<{ audioKey: string | null }>
				| undefined) ?? [];
		const deletedAttemptMedia =
			(deletedAttemptMediaRaw as Array<{ mediaKey: string }> | undefined) ?? [];
		const deletedAttempts =
			(deletedAttemptsRaw as
				| Array<{
						mediaKey: string | null;
						feedbackAudioKey: string | null;
				  }>
				| undefined) ?? [];
		const store = deps.getMediaStore?.();
		if (store) {
			const keysToClean = Array.from(
				new Set(
					[
						...deletedAudioDrafts.map((r) => r.audioKey),
						...deletedAttemptMedia.map((r) => r.mediaKey),
						...deletedAttempts.flatMap((r) => [r.mediaKey, r.feedbackAudioKey]),
					].filter((k): k is string => typeof k === "string" && k.length > 0),
				),
			);
			for (const key of keysToClean) {
				const work = store.delete(key).catch((error: unknown) => {
					console.error("[kernel] cleanup removed enrollment media failed", {
						key,
						error,
					});
				});
				if (deps.runInBackground) deps.runInBackground(work);
			}
		}

		return c.json({ ok: true });
	});

	// #208: giao một đề ngân hàng cho lớp — ủy quyền sang class-assignment-service
	// (atomic db.batch, catch-up ngoài batch cho D1, thông báo sau commit).
	/** Từ chối khi giáo viên đứng lớp giao đề mà họ không đọc được. */
	async function refuseUnreadablePrompts(
		c: Context<Env>,
		ctx: KernelCtx,
		promptIds: readonly string[],
	): Promise<Response | null> {
		const scope = classScopeOf(ctx);
		if (!scope) return null;
		const refusal = await findPromptReadRefusal(deps.getDb(), scope, promptIds);
		return refusal && c.json(refusal, 403);
	}

	kernel.post("/classes/:id/assignments", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (ctx.role !== undefined && !canPublishGrade(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const body = await readBody(c, classAssignmentCreateSchema);
		if (!body.ok) return body.response;
		const input = body.data;
		const refused = await refuseUnreadablePrompts(c, ctx, [input.promptId]);
		if (refused) return refused;
		const classId = c.req.param("id");

		const result = await createClassAssignment(
			deps.getDb(),
			ctx.orgId,
			classId,
			{
				mode: "explicit_students",
				promptId: input.promptId,
				due: input.due,
				dueTime: input.dueTime,
				note: input.note,
				sessionDate: input.sessionDate ?? null,
				studentIds: input.studentIds,
				targetScope: input.targetScope,
				requireActiveClass: false,
				rejectDuplicateOnSession: false,
			},
			{
				getNotificationDeps: () => notificationDepsFrom(deps),
				now: deps.now,
			},
		);
		if (!result.ok) {
			return c.json(
				{
					error: result.error,
					...(result.code ? { code: result.code } : {}),
					...(result.reason ? { reason: result.reason } : {}),
				},
				result.status,
			);
		}
		return c.json(
			{
				id: result.data.id,
				examLock: result.data.examLock,
			} satisfies ClassAssignmentCreatedResponse,
			201,
		);
	});

	kernel.post("/classes/:id/assignments/bulk", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (ctx.role !== undefined && !canPublishGrade(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const body = await readBody(c, classAssignmentBulkCreateSchema);
		if (!body.ok) return body.response;
		const input = body.data;
		const refused = await refuseUnreadablePrompts(c, ctx, input.promptIds);
		if (refused) return refused;
		const classId = c.req.param("id");

		const result = await createClassAssignmentsBulk(
			deps.getDb(),
			ctx.orgId,
			classId,
			{
				promptIds: input.promptIds,
				due: input.due,
				dueTime: input.dueTime,
				note: input.note,
				sessionDate: input.sessionDate ?? null,
				studentIds: input.studentIds,
				targetScope: input.targetScope,
			},
			{
				getNotificationDeps: () => notificationDepsFrom(deps),
				now: deps.now,
			},
		);
		if (!result.ok) {
			return c.json(
				{
					error: result.error,
					code: result.code,
					...(result.reason ? { reason: result.reason } : {}),
				},
				result.status,
			);
		}
		return c.json(
			{
				ids: result.data.ids,
				count: result.data.count,
				examLock: result.data.examLock,
			} satisfies ClassAssignmentBulkCreatedResponse,
			201,
		);
	});

	kernel.post("/classes/:id/assignments/test", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (ctx.role !== undefined && !canPublishGrade(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const body = await readBody(c, classTestAssignSchema);
		if (!body.ok) return body.response;
		const classId = c.req.param("id");
		const db = deps.getDb();

		const sent = await findTestDelivery(
			db,
			ctx.orgId,
			classId,
			body.data.deliveryKey,
			deps.now ? deps.now() : new Date(),
		);
		if (sent) {
			return sent.ok
				? c.json(sent.data satisfies ClassTestAssignedResponse, 201)
				: c.json({ error: sent.error, code: sent.code }, sent.status);
		}
		const parts = await loadAssignableTestParts(
			db,
			ctx.orgId,
			classScopeOf(ctx),
			body.data.testId,
		);
		if (!parts.ok) {
			return c.json({ error: parts.error, code: parts.code }, parts.status);
		}
		const refused = await refuseUnreadablePrompts(
			c,
			ctx,
			parts.data.parts.map((part) => part.promptId),
		);
		if (refused) return refused;
		const result = await assignTestToClass(
			db,
			ctx.orgId,
			classId,
			parts.data,
			body.data,
			{
				getNotificationDeps: () => notificationDepsFrom(deps),
				now: deps.now,
			},
		);
		if (!result.ok) {
			return c.json(
				{
					error: result.error,
					code: result.code,
					...(result.reason ? { reason: result.reason } : {}),
					...(result.parts ? { parts: result.parts } : {}),
				},
				result.status,
			);
		}
		return c.json(result.data satisfies ClassTestAssignedResponse, 201);
	});

	kernel.post("/classes/:id/assignments/:assignmentId/targets", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (ctx.role !== undefined && !canPublishGrade(ctx.role)) {
			return c.json({ error: "forbidden" }, 403);
		}
		const body = await readBody(c, classAssignmentAddTargetsSchema);
		if (!body.ok) return body.response;
		const input = body.data;
		const db = deps.getDb();
		const classId = c.req.param("id");
		const assignmentId = c.req.param("assignmentId");

		const cls = await findClass(db, classId, ctx.orgId);
		if (!cls) {
			return c.json({ error: "class not found" }, 404);
		}
		if (cls.status !== "active") {
			return classPausedResponse(c);
		}

		const [ca] = await db
			.select({
				id: classAssignment.id,
				title: classAssignment.title,
				due: classAssignment.due,
				dueAt: classAssignment.dueAt,
				testDeliveryKey: classAssignment.testDeliveryKey,
				testTitle: classAssignment.testTitle,
			})
			.from(classAssignment)
			.where(
				and(
					eq(classAssignment.id, assignmentId),
					eq(classAssignment.classId, classId),
					eq(classAssignment.orgId, ctx.orgId),
					isNull(classAssignment.classStudyPackId),
				),
			);
		if (!ca) {
			return c.json({ error: "assignment not found" }, 404);
		}

		if (new Set(input.studentIds).size !== input.studentIds.length) {
			return c.json({ error: "duplicate student ids" }, 400);
		}

		const rosterRows = await db
			.select({ studentId: enrollment.studentId })
			.from(enrollment)
			.where(
				and(
					eq(enrollment.classId, classId),
					eq(enrollment.orgId, ctx.orgId),
					eq(enrollment.status, "active"),
					notLike(enrollment.studentId, "demo-student:%"),
				),
			);
		const roster = new Set(rosterRows.map((row) => row.studentId));
		if (input.studentIds.some((sid) => !roster.has(sid))) {
			return c.json({ error: "student not enrolled" }, 400);
		}

		// Bài là một phần của bộ đề thì học viên nhận mọi phần của bộ.
		const groupIds = wholeDeliveryIdsSql(ctx.orgId, classId, [assignmentId]);
		const guardClassActive = db
			.update(classAssignment)
			.set({
				classId: sql`CASE WHEN EXISTS (SELECT 1 FROM ${classTable} WHERE ${classTable.id} = ${classId} AND ${classTable.orgId} = ${ctx.orgId} AND ${classTable.status} = 'active') THEN ${classAssignment.classId} ELSE NULL END`,
			})
			.where(sql`${classAssignment.id} IN ${groupIds}`)
			.returning({ availableAt: classAssignment.availableAt });

		const upgradeScopeStmt = db
			.update(classAssignment)
			.set({ targetScope: "class" })
			.where(
				and(
					sql`${classAssignment.id} IN ${groupIds}`,
					sql`NOT EXISTS (SELECT 1 FROM ${enrollment} e JOIN ${classAssignment} part ON part.id IN ${groupIds} WHERE e.org_id = ${ctx.orgId} AND e.class_id = ${classId} AND e.status = 'active' AND e.student_id NOT LIKE 'demo-student:%' AND NOT EXISTS (SELECT 1 FROM ${classAssignmentTarget} t WHERE t.org_id = ${ctx.orgId} AND t.assignment_id = part.id AND t.student_id = e.student_id))`,
				),
			);

		let guarded: Array<{ availableAt: Date | null }>;
		let addedRows: Array<{ studentId: string }>;
		try {
			[guarded, addedRows] = await db.batch([
				guardClassActive,
				addWholeDeliveryTargets(db, ctx.orgId, groupIds, input.studentIds),
				upgradeScopeStmt,
			]);
		} catch (err) {
			const isConstraintErr =
				isRollbackableConstraintError(err) ||
				(err instanceof Error && isRollbackableConstraintError(err.cause));
			if (isConstraintErr) {
				const clsAfter = await findClass(db, classId, ctx.orgId);
				if (!clsAfter) {
					return c.json({ error: "class not found" }, 404);
				}
				if (clsAfter.status !== "active") {
					return classPausedResponse(c);
				}
			}
			throw err;
		}

		const actuallyAddedIds = [
			...new Set(addedRows.map((row) => row.studentId)),
		];

		// `guarded` đọc trong chính batch thêm học viên: bài có thể vừa được mở sau
		// lần đọc đầu.
		if (
			actuallyAddedIds.length > 0 &&
			!isExamLocked(guarded[0]?.availableAt ?? null)
		) {
			const given = {
				due: ca.due,
				dueAt: ca.dueAt ? ca.dueAt.toISOString() : undefined,
				studentIds: actuallyAddedIds,
			};
			await notify(
				ctx.orgId,
				ca.testDeliveryKey === null
					? assignmentPublishedEvents({
							...given,
							classAssignmentId: assignmentId,
							title: ca.title,
						})
					: testPublishedEvents({
							...given,
							deliveryKey: ca.testDeliveryKey,
							title: ca.testTitle ?? "",
							partCount: guarded.length,
						}),
			);
		}

		return c.json({ id: assignmentId, added: actuallyAddedIds.length });
	});

	kernel.post("/classes/:id/assignments/release", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (ctx.role !== undefined && !canPublishGrade(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const body = await readBody(c, classAssignmentReleaseSchema);
		if (!body.ok) return body.response;
		const result = await releaseExamAssignments(
			deps.getDb(),
			ctx.orgId,
			c.req.param("id"),
			body.data.assignmentIds,
			deps.now ? deps.now() : new Date(),
			() => notificationDepsFrom(deps),
		);
		if (!result.ok) {
			return c.json(
				{
					error: "assignment not found",
					code: CLASS_ASSIGNMENT_ERROR_CODES.NOT_FOUND,
				},
				404,
			);
		}
		return c.json({
			releasedIds: result.releasedIds,
			notifiedStudentCount: result.notifiedStudentCount,
		} satisfies ClassAssignmentReleaseResponse);
	});

	kernel.delete("/classes/:id/assignments/:assignmentId", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (ctx.role !== undefined && !canPublishGrade(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const classId = c.req.param("id");
		const assignmentId = c.req.param("assignmentId");
		const result = await recallClassAssignment(
			deps.getDb(),
			ctx.orgId,
			classId,
			assignmentId,
			{
				getMediaStore: deps.getMediaStore,
				runInBackground: deps.runInBackground,
				deliveryKey: c.req.query("delivery"),
			},
		);
		if (!result.ok) {
			return c.json({ error: result.error, code: result.code }, result.status);
		}
		return c.json(result.data, 200);
	});

	kernel.patch("/classes/:id/assignments/:assignmentId", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (ctx.role !== undefined && !canPublishGrade(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const body = await readBody(c, classAssignmentDeadlineUpdateSchema);
		if (!body.ok) return body.response;
		const classId = c.req.param("id");
		const assignmentId = c.req.param("assignmentId");

		const result = await updateClassAssignmentDeadline(
			deps.getDb(),
			ctx.orgId,
			classId,
			assignmentId,
			body.data,
			{
				getNotificationDeps: () => notificationDepsFrom(deps),
				now: deps.now,
			},
		);
		if (!result.ok) {
			return c.json(
				{
					error: result.error,
					code: result.code,
					...(result.reason ? { reason: result.reason } : {}),
				},
				result.status,
			);
		}
		return c.json(
			result.data satisfies ClassAssignmentDeadlineUpdateResponse,
			200,
		);
	});

	kernel.get("/classes", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const snapshot = await loadSnapshot(
			deps.getDb(),
			ctx.orgId,
			snapshotViewer(ctx),
		);
		return c.json(snapshot.classes);
	});

	kernel.get("/invoices", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		return c.json(await loadInvoices(deps.getDb(), ctx.orgId));
	});

	kernel.post("/classes", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, classCreateSchema);
		if (!body.ok) return body.response;
		const input = body.data;
		const db = deps.getDb();

		// Resolve the template (org + class_id IS NULL) BEFORE any write — a
		// bad template must not leave a half-created class behind.
		let template:
			| {
					template: typeof syllabus.$inferSelect;
					modules: (typeof syllabusModule.$inferSelect)[];
					lessons: (typeof syllabusLesson.$inferSelect)[];
					links: {
						syllabusLessonId: string;
						materialId: string;
						position: number;
					}[];
			  }
			| undefined;
		if (input.templateId !== "") {
			const tpl = await findSyllabus(db, input.templateId, ctx.orgId);
			if (!tpl || tpl.classId !== null) {
				return c.json({ error: "syllabus not found" }, 404);
			}
			const tree = await selectTemplateTree(db, tpl.id, ctx.orgId);
			if (tree.modules.length + tree.lessons.length > MAX_IMPORT_NODES) {
				return c.json({ error: "Template quá lớn để import" }, 422);
			}
			template = { template: tpl, ...tree };
		}

		const classId = crypto.randomUUID();
		// Batch order is pinned (issue #79): syllabus copy + modules + lessons
		// first, the class row LAST — class.syllabus_id is a real FK (NO
		// ACTION), so inserting the class before its copy aborts the batch.
		const imported = template
			? buildImportBatch(db, { ...template, classId, orgId: ctx.orgId })
			: undefined;
		// Issue #649: chế độ lớp được server suy ra — client không thể gắn
		// "manual" cho một lớp có template (trạng thái không được định nghĩa).
		// Lớp không template luôn là manual với 0 buổi khởi tạo; templateId
		// rỗng + schedulingMode không gửi (client cũ) cũng là manual.
		const schedulingMode =
			input.templateId !== "" ? "auto" : (input.schedulingMode ?? "manual");

		const scheduleJson = JSON.stringify({
			...input.schedule,
			days: [...new Set(input.schedule.days)].sort((a, b) => a - b),
		});
		const classInsert = db.insert(classTable).values({
			id: classId,
			orgId: ctx.orgId,
			name: input.name,
			level: normalizeClassLevel(input.type, input.level),
			type: input.type,
			skills: JSON.stringify(input.skills),
			mode: input.mode,
			syllabusId: imported?.copyId ?? null,
			schedule: scheduleJson,
			sessionsTotal: schedulingMode === "manual" ? 0 : input.sessionsTotal,
			sessionsDone: 0,
			status: "active",
			startDate: input.startDate,
			schedulingMode,
			tuitionFee: input.tuitionFee ?? null,
			notes: "",
		});
		const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = imported
			? [...imported.statements, classInsert]
			: [classInsert];
		await db.batch(statements);
		if (
			schedulingMode === "auto" &&
			input.mode === "Online" &&
			input.sessionsTotal > 0
		) {
			await runZoomSyncTask(deps, () =>
				autoProvisionMeetingsForNewClass(zoomDepsFrom(deps), {
					orgId: ctx.orgId,
					classId,
					mode: input.mode,
					schedule: scheduleJson,
					startDate: input.startDate,
					sessionsTotal: input.sessionsTotal,
				}),
			);
		}
		return c.json({ id: classId } satisfies CreatedResponse, 201);
	});

	kernel.post("/classes/:id/notes", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, classNotesSchema);
		if (!body.ok) return body.response;
		const input = body.data;
		const db = deps.getDb();
		const classId = c.req.param("id");

		const cls = await findClass(db, classId, ctx.orgId);
		if (!cls) {
			return c.json({ error: "class not found" }, 404);
		}

		await db
			.update(classTable)
			.set({ notes: input.notes })
			.where(and(eq(classTable.id, classId), eq(classTable.orgId, ctx.orgId)));
		return c.json({ ok: true });
	});

	kernel.post("/classes/:id/tuition-fee", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, classTuitionFeeUpdateSchema);
		if (!body.ok) return body.response;
		const input = body.data;
		const db = deps.getDb();
		const classId = c.req.param("id");

		const cls = await findClass(db, classId, ctx.orgId);
		if (!cls) {
			return c.json({ error: "class not found" }, 404);
		}

		await db
			.update(classTable)
			.set({ tuitionFee: input.tuitionFee })
			.where(and(eq(classTable.id, classId), eq(classTable.orgId, ctx.orgId)));
		return c.json({ ok: true });
	});

	kernel.post("/classes/:id/status", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canManageClassStatusInKernel(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const body = await readBody(c, classStatusUpdateSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();
		const classId = c.req.param("id");

		const cls = await findClass(db, classId, ctx.orgId);
		if (!cls) {
			return c.json({ error: "class not found" }, 404);
		}

		const nextStatus = body.data.status;
		if (nextStatus === "paused") {
			await db
				.update(classTable)
				.set({ status: "paused" })
				.where(
					and(eq(classTable.id, classId), eq(classTable.orgId, ctx.orgId)),
				);
			return c.json({
				ok: true,
				status: "paused",
			} satisfies ClassStatusResponse);
		}

		const transitioned = await db
			.update(classTable)
			.set({ status: "active" })
			.where(
				and(
					eq(classTable.id, classId),
					eq(classTable.orgId, ctx.orgId),
					eq(classTable.status, "paused"),
				),
			)
			.returning({ id: classTable.id });

		if (transitioned.length > 0) {
			const refreshed = await findClass(db, classId, ctx.orgId);
			if (
				refreshed &&
				refreshed.status === "active" &&
				refreshed.schedulingMode === "auto" &&
				refreshed.sessionsTotal > 0
			) {
				await backfillStuckEnrollments(db, ctx.orgId, classId);
			}
		}

		return c.json({
			ok: true,
			status: "active",
		} satisfies ClassStatusResponse);
	});

	async function hasRealClassSessions(
		db: Db,
		orgId: string,
		classId: string,
	): Promise<boolean> {
		const [existingLesson, existingSession] = await Promise.all([
			db
				.select({ id: lesson.id })
				.from(lesson)
				.where(and(eq(lesson.orgId, orgId), eq(lesson.classId, classId)))
				.limit(1),
			db
				.select({ id: classSession.id })
				.from(classSession)
				.where(
					and(eq(classSession.orgId, orgId), eq(classSession.classId, classId)),
				)
				.limit(1),
		]);
		return existingLesson.length > 0 || existingSession.length > 0;
	}

	function scheduleLockedResponse(c: KernelContext) {
		return c.json(
			{
				error:
					"Lớp đã đến ngày khai giảng hoặc đã có buổi học thực tế nên không thể đổi lịch học hoặc số buổi.",
				code: CLASS_ERROR_CODES.SCHEDULE_LOCKED,
			},
			409,
		);
	}

	function startDateLockedResponse(c: KernelContext) {
		return c.json(
			{
				error:
					"Lớp đã bắt đầu học hoặc lịch không thể tự động dời nên không thể đổi ngày khai giảng.",
				code: CLASS_ERROR_CODES.START_DATE_LOCKED,
			},
			409,
		);
	}

	/**
	 * Cập nhật thông tin lớp học (#693).
	 * - Thông tin chung (`name`, `type`, `level`, `skills`, `mode`, `tuitionFee`) luôn sửa được.
	 * - `sessionsTotal` chỉ sửa được khi lớp chưa có buổi học thực tế (`lesson` hoặc `class_session`),
	 *   bảo vệ nguyên tử bằng `WHERE NOT EXISTS (...)` chống race với `activateEnrollment` / `POST /sessions`.
	 * - `schedule` sửa được khi lớp chưa có buổi học thực tế HOẶC chưa đến ngày khai giảng thực tế
	 *   (`todayVN < startDate`) và chưa có buổi nào bắt đầu/diễn ra, yêu cầu quyền quản lý lớp
	 *   (`canManageClassStatusInKernel`) và đồng bộ nguyên tử qua `applyClassStartDateChange`.
	 * - `startDate` sửa được khi lớp chưa bắt đầu (kể cả khi đã có học viên ghi danh hoặc buổi thủ công dự kiến),
	 *   yêu cầu quyền quản lý lớp (`canManageClassStatusInKernel`) và đồng bộ nguyên tử qua `applyClassStartDateChange`.
	 * - `syllabusId` và `schedulingMode` không thay đổi qua route này.
	 */
	kernel.patch("/classes/:id", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, classUpdateSchema);
		if (!body.ok) return body.response;
		const input = body.data;
		const db = deps.getDb();
		const classId = c.req.param("id");

		const cls = await findClass(db, classId, ctx.orgId);
		if (!cls) {
			return c.json({ error: "class not found" }, 404);
		}

		const copy = await findClassCurriculum(db, classId, ctx.orgId);
		if (copy) {
			let copySkillsRaw: unknown = [];
			try {
				copySkillsRaw = JSON.parse(copy.skills);
			} catch {
				copySkillsRaw = [];
			}
			const copySkills = Array.isArray(copySkillsRaw)
				? IELTS_SKILLS.filter((skill) => copySkillsRaw.includes(skill))
				: [];
			if (copySkills.length > 0) {
				const normalizedInputSkills = IELTS_SKILLS.filter((skill) =>
					input.skills.includes(skill),
				);
				if (
					input.type !== "ielts" ||
					normalizedInputSkills.length !== copySkills.length ||
					normalizedInputSkills.some((skill, idx) => skill !== copySkills[idx])
				) {
					return c.json({ error: "skills locked by curriculum" }, 400);
				}
			}

			const lessonRows = await db
				.select({ id: syllabusLesson.id })
				.from(syllabusLesson)
				.innerJoin(
					syllabusModule,
					and(
						eq(syllabusLesson.moduleId, syllabusModule.id),
						eq(syllabusModule.orgId, ctx.orgId),
					),
				)
				.where(
					and(
						eq(syllabusModule.syllabusId, copy.id),
						eq(syllabusLesson.orgId, ctx.orgId),
					),
				);
			const curriculumLessonCount = lessonRows.length;
			if (
				curriculumLessonCount > 0 &&
				input.sessionsTotal !== undefined &&
				input.sessionsTotal !== cls.sessionsTotal &&
				input.sessionsTotal !== curriculumLessonCount
			) {
				return c.json({ error: "sessionsTotal locked by curriculum" }, 400);
			}
		}

		const normalizedInputSchedule =
			input.schedule !== undefined
				? JSON.stringify({
						days: [...new Set(input.schedule.days)].sort((a, b) => a - b),
						start: input.schedule.start,
						end: input.schedule.end,
					})
				: undefined;

		let scheduleChanged = false;
		let nextSchedule = cls.schedule;
		if (normalizedInputSchedule !== undefined) {
			const parsedExisting = parseStoredSchedule(cls.schedule);
			if (
				parsedExisting !== null &&
				JSON.stringify(parsedExisting) === normalizedInputSchedule
			) {
				scheduleChanged = false;
				nextSchedule = cls.schedule;
			} else {
				scheduleChanged = true;
				nextSchedule = normalizedInputSchedule;
			}
		}

		const nextStartDate =
			input.startDate !== undefined ? input.startDate : cls.startDate;
		const nextSessionsTotal =
			input.sessionsTotal !== undefined
				? input.sessionsTotal
				: cls.sessionsTotal;
		const nextTuitionFee =
			input.tuitionFee !== undefined ? input.tuitionFee : cls.tuitionFee;

		const now = deps.now ? deps.now() : new Date();
		const todayVN = vietnamTodayISO(now);
		const startDateChanged = nextStartDate !== cls.startDate;

		if (
			(startDateChanged || scheduleChanged) &&
			!canManageClassStatusInKernel(ctx.role)
		) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}

		if (startDateChanged && nextStartDate !== "" && nextStartDate < todayVN) {
			return c.json({ error: "startDate cannot be in the past" }, 400);
		}

		if (nextSessionsTotal !== cls.sessionsTotal) {
			const isManual = await isManualClass(
				db,
				ctx.orgId,
				classId,
				cls.syllabusId,
				cls.schedulingMode,
			);
			if (isManual) {
				if (await hasRealClassSessions(db, ctx.orgId, classId)) {
					return scheduleLockedResponse(c);
				}
				return c.json(
					{ error: "cannot change sessionsTotal on manual class" },
					400,
				);
			}
		}

		const sessionsTotalChanged = nextSessionsTotal !== cls.sessionsTotal;
		const touchesStructure = scheduleChanged || sessionsTotalChanged;

		const normalizedLevel = normalizeClassLevel(input.type, input.level);

		if (!touchesStructure && !startDateChanged) {
			const updated = await db
				.update(classTable)
				.set({
					name: input.name,
					type: input.type,
					level: normalizedLevel,
					skills: JSON.stringify(input.skills),
					mode: input.mode,
					tuitionFee: nextTuitionFee,
				})
				.where(and(eq(classTable.id, classId), eq(classTable.orgId, ctx.orgId)))
				.returning({ id: classTable.id });
			if (updated.length === 0) {
				return c.json({ error: "class not found" }, 404);
			}
			return c.json({ ok: true });
		}

		if (startDateChanged || scheduleChanged) {
			const rescheduled = await applyClassStartDateChange({
				db,
				orgId: ctx.orgId,
				classId,
				nextStartDate,
				todayVN,
				now,
				classFieldPatch: {
					name: input.name,
					type: input.type,
					level: normalizedLevel,
					skills: JSON.stringify(input.skills),
					mode: input.mode,
					tuitionFee: nextTuitionFee,
					...(scheduleChanged ? { schedule: nextSchedule } : {}),
					...(sessionsTotalChanged ? { sessionsTotal: nextSessionsTotal } : {}),
				},
				nextSchedule: scheduleChanged ? nextSchedule : undefined,
				nextSessionsTotal: sessionsTotalChanged ? nextSessionsTotal : undefined,
				requireActiveStatus: false,
				requireNoRealSessionsForSessionsTotal: sessionsTotalChanged,
				syncPackageTotal: sessionsTotalChanged ? nextSessionsTotal : undefined,
				expectedSchedulingMode: cls.schedulingMode,
				expectedSyllabusId: cls.syllabusId,
			});

			if (!rescheduled.ok) {
				switch (rescheduled.error) {
					case "not-found":
						return c.json({ error: "class not found" }, 404);
					case "empty-start-date":
						return c.json(
							{
								error:
									"Lớp đã có buổi học nên không thể xóa trống ngày khai giảng.",
							},
							400,
						);
					case "holiday-scan-cap":
						return c.json(
							{
								error:
									"Không thể sắp lịch bù trong 364 ngày tới do kỳ nghỉ lễ phủ kín lịch học.",
							},
							422,
						);
					case "schedule-locked":
						return scheduleLockedResponse(c);
					case "start-date-locked":
						return startDateLockedResponse(c);
					case "class-paused":
						return classPausedResponse(c);
					case "recording-locked":
						return c.json(
							{
								error:
									"Buổi học đang có video ghi hình còn hạn lưu trữ nên chưa thể đổi lịch học hoặc ngày khai giảng.",
								code: RECORDING_ERROR_CODES.LOCKED,
								reason: "recording-locked",
							},
							409,
						);
					default:
						return c.json(
							{
								error:
									"Lớp vừa thay đổi trạng thái lịch học, vui lòng thử lại.",
							},
							409,
						);
				}
			}

			if (
				rescheduled.zoomSyncPlan.movedMeetings.length > 0 ||
				rescheduled.zoomSyncPlan.deletedZoomMeetingIds.length > 0
			) {
				await runZoomSyncTask(deps, () =>
					syncZoomMeetingsAfterReschedule(zoomDepsFrom(deps), {
						orgId: ctx.orgId,
						classId,
						className: rescheduled.updatedRow.name,
						plan: rescheduled.zoomSyncPlan,
					}),
				);
			}

			const recordingStore = deps.getRecordingStore?.();
			if (
				recordingStore &&
				rescheduled.zoomSyncPlan.deletedRecordingKeys &&
				rescheduled.zoomSyncPlan.deletedRecordingKeys.length > 0
			) {
				for (const storageKey of rescheduled.zoomSyncPlan
					.deletedRecordingKeys) {
					await deleteRecordingObjectBestEffort(
						recordingStore,
						storageKey,
						{
							orgId: ctx.orgId,
							classId,
							reason: "class-start-date-reschedule",
						},
						deps.runInBackground,
					);
				}
			}

			return c.json({ ok: true });
		}

		const casWhere = and(
			eq(classTable.id, classId),
			eq(classTable.orgId, ctx.orgId),
			eq(classTable.schedulingMode, cls.schedulingMode),
			cls.syllabusId === null
				? isNull(classTable.syllabusId)
				: eq(classTable.syllabusId, cls.syllabusId),
			sql`NOT EXISTS (SELECT 1 FROM ${lesson} WHERE ${lesson.classId} = ${classId} AND ${lesson.orgId} = ${ctx.orgId})`,
			sql`NOT EXISTS (SELECT 1 FROM ${classSession} WHERE ${classSession.classId} = ${classId} AND ${classSession.orgId} = ${ctx.orgId})`,
		);

		const updateClassStmt = db
			.update(classTable)
			.set({
				name: input.name,
				type: input.type,
				level: normalizedLevel,
				skills: JSON.stringify(input.skills),
				mode: input.mode,
				tuitionFee: nextTuitionFee,
				schedule: nextSchedule,
				startDate: nextStartDate,
				sessionsTotal: nextSessionsTotal,
			})
			.where(casWhere)
			.returning({ id: classTable.id });

		const updated =
			nextSessionsTotal !== cls.sessionsTotal
				? (
						await db.batch([
							updateClassStmt,
							db
								.update(sessionPackage)
								.set({ total: nextSessionsTotal })
								.where(
									and(
										eq(sessionPackage.orgId, ctx.orgId),
										eq(sessionPackage.status, "active"),
										inArray(
											sessionPackage.enrollmentId,
											db
												.select({ id: enrollment.id })
												.from(enrollment)
												.where(
													and(
														eq(enrollment.orgId, ctx.orgId),
														eq(enrollment.classId, classId),
														ne(enrollment.status, "removed"),
													),
												),
										),
										sql`EXISTS (
											SELECT 1 FROM ${classTable}
											WHERE ${classTable.id} = ${classId}
												AND ${classTable.orgId} = ${ctx.orgId}
												AND ${classTable.sessionsTotal} = ${nextSessionsTotal}
												AND NOT EXISTS (SELECT 1 FROM ${lesson} WHERE ${lesson.classId} = ${classId} AND ${lesson.orgId} = ${ctx.orgId})
												AND NOT EXISTS (SELECT 1 FROM ${classSession} WHERE ${classSession.classId} = ${classId} AND ${classSession.orgId} = ${ctx.orgId})
										)`,
									),
								),
						])
					)[0]
				: await updateClassStmt;

		if (updated.length === 0) {
			if (await hasRealClassSessions(db, ctx.orgId, classId)) {
				return scheduleLockedResponse(c);
			}
			const stillExists = await findClass(db, classId, ctx.orgId);
			if (!stillExists) {
				return c.json({ error: "class not found" }, 404);
			}
			return c.json(
				{ error: "Lớp vừa thay đổi chế độ lịch học, vui lòng thử lại." },
				409,
			);
		}

		return c.json({ ok: true });
	});

	async function loadOpeningNotifState(
		db: Db,
		orgId: string,
		classId: string,
	): Promise<{
		channelsByStudent: Map<string, Set<string>>;
		emailByStudent: Map<string, string>;
	}> {
		const rows = await db
			.selectDistinct({
				studentId: notificationRecord.studentId,
				channels: notificationRecord.channels,
				email: student.email,
			})
			.from(notificationRecord)
			.innerJoin(
				student,
				and(
					eq(student.id, notificationRecord.studentId),
					eq(student.orgId, orgId),
				),
			)
			.where(
				and(
					eq(notificationRecord.orgId, orgId),
					eq(notificationRecord.eventType, "class_opening_confirmed"),
					eq(notificationRecord.refType, "class"),
					eq(notificationRecord.refId, classId),
				),
			);
		const channelsByStudent = new Map<string, Set<string>>();
		const emailByStudent = new Map<string, string>();
		for (const row of rows) {
			let channels = channelsByStudent.get(row.studentId);
			if (!channels) {
				channels = new Set();
				channelsByStudent.set(row.studentId, channels);
			}
			channels.add(row.channels);
			emailByStudent.set(row.studentId, row.email);
		}
		return { channelsByStudent, emailByStudent };
	}

	function computeOpeningNotifiedStudentIds(
		channelsByStudent: ReadonlyMap<string, ReadonlySet<string>>,
		emailByStudent: ReadonlyMap<string, string>,
	): string[] {
		const ids: string[] = [];
		for (const [studentId, channels] of channelsByStudent) {
			if (
				isOpeningStudentNotified(emailByStudent.get(studentId) ?? "", channels)
			) {
				ids.push(studentId);
			}
		}
		return ids;
	}

	/**
	 * Chốt hoặc gửi lại thông báo lịch khai giảng lớp học kèm email HTML thương hiệu.
	 * Chế độ `initial` / `all` bảo vệ bằng CAS trên `openingAnnouncementVersion`
	 * (và khóa đổi `startDate` nguyên tử bằng `NOT EXISTS` khi lớp đã có buổi học
	 * thực tế); chế độ `new_only` giữ nguyên `startDate`, `openingConfirmedAt`,
	 * `openingAnnouncementVersion`, và nếu caller truyền `note` mới khi có học
	 * viên mới (`targets.length > 0`) thì cập nhật `openingNote` bằng CAS (khóa
	 * `status`, `openingAnnouncementVersion`, `openingNote`) trước khi gửi email.
	 */
	kernel.post("/classes/:id/confirm-opening", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canManageClassStatusInKernel(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const body = await readBody(c, classConfirmOpeningSchema);
		if (!body.ok) return body.response;
		const input = body.data;
		const db = deps.getDb();
		const classId = c.req.param("id");

		const cls = await findClass(db, classId, ctx.orgId);
		if (!cls) {
			return c.json({ error: "class not found" }, 404);
		}
		if (cls.status !== "active") {
			return classPausedResponse(c);
		}

		const currentVersion = cls.openingAnnouncementVersion ?? 0;
		if (input.expectedVersion !== currentVersion) {
			return c.json(
				{
					error:
						"Trạng thái chốt khai giảng của lớp vừa thay đổi, vui lòng tải lại.",
					code: CLASS_ERROR_CODES.OPENING_VERSION_CONFLICT,
				},
				409,
			);
		}
		if (currentVersion === 0 && input.mode !== "initial") {
			return c.json({ error: "Lớp chưa chốt khai giảng lần đầu." }, 400);
		}
		if (currentVersion > 0 && input.mode === "initial") {
			return c.json(
				{
					error: "Lớp đã được chốt khai giảng trước đó.",
					code: CLASS_ERROR_CODES.OPENING_VERSION_CONFLICT,
				},
				409,
			);
		}

		const now = deps.now ? deps.now() : new Date();
		const existingStartDate = cls.startDate.trim();
		const effectiveStartDate =
			input.startDate !== undefined ? input.startDate : existingStartDate;
		const startDateChanged =
			input.startDate !== undefined && input.startDate !== existingStartDate;

		if (input.mode === "new_only" && startDateChanged) {
			return c.json(
				{
					error:
						"Không thể đổi ngày khai giảng khi chỉ gửi bổ sung. Hãy chọn gửi thông báo cập nhật cho cả lớp.",
				},
				400,
			);
		}
		if (!effectiveStartDate) {
			return c.json(
				{
					error:
						"Lớp chưa có ngày khai giảng. Vui lòng chọn ngày khai giảng trước khi chốt.",
				},
				400,
			);
		}
		if (startDateChanged && effectiveStartDate < vietnamTodayISO(now)) {
			return c.json(
				{ error: "Ngày khai giảng mới phải từ hôm nay trở đi." },
				400,
			);
		}

		const effectiveNote =
			input.note !== undefined
				? input.note
				: input.mode === "new_only"
					? cls.openingNote
					: "";

		let confirmedAt: Date;
		let announcementVersion: number;
		let persistedStartDate: string;
		let persistedNote: string;
		let emailClassName = cls.name;
		let emailScheduleRaw = cls.schedule;
		let emailMode = cls.mode;
		let emailSessionsTotal = cls.sessionsTotal;

		if (input.mode === "new_only") {
			confirmedAt = cls.openingConfirmedAt ?? now;
			announcementVersion = currentVersion;
			persistedStartDate = existingStartDate;
			persistedNote = cls.openingNote;
		} else if (startDateChanged) {
			const nextVersion = currentVersion + 1;
			const rescheduled = await applyClassStartDateChange({
				db,
				orgId: ctx.orgId,
				classId,
				nextStartDate: effectiveStartDate,
				todayVN: vietnamTodayISO(now),
				now,
				classFieldPatch: {
					openingConfirmedAt: now,
					openingNote: effectiveNote,
					openingAnnouncementVersion: nextVersion,
				},
				requireActiveStatus: true,
				expectedOpeningVersion: currentVersion,
			});

			if (!rescheduled.ok) {
				switch (rescheduled.error) {
					case "not-found":
						return c.json({ error: "class not found" }, 404);
					case "class-paused":
						return classPausedResponse(c);
					case "start-date-locked":
						return startDateLockedResponse(c);
					case "schedule-locked":
						return scheduleLockedResponse(c);
					case "empty-start-date":
						return c.json(
							{
								error:
									"Lớp chưa có ngày khai giảng. Vui lòng chọn ngày khai giảng trước khi chốt.",
							},
							400,
						);
					case "holiday-scan-cap":
						return c.json(
							{
								error:
									"Không thể sắp lịch bù trong 364 ngày tới do kỳ nghỉ lễ phủ kín lịch học.",
							},
							422,
						);
					case "recording-locked":
						return c.json(
							{
								error:
									"Buổi học đang có video ghi hình còn hạn lưu trữ nên chưa thể đổi ngày khai giảng.",
								code: RECORDING_ERROR_CODES.LOCKED,
								reason: "recording-locked",
							},
							409,
						);
					default:
						return c.json(
							{
								error:
									"Trạng thái chốt khai giảng của lớp vừa thay đổi, vui lòng tải lại.",
								code: CLASS_ERROR_CODES.OPENING_VERSION_CONFLICT,
							},
							409,
						);
				}
			}

			if (
				rescheduled.zoomSyncPlan.movedMeetings.length > 0 ||
				rescheduled.zoomSyncPlan.deletedZoomMeetingIds.length > 0
			) {
				await runZoomSyncTask(deps, () =>
					syncZoomMeetingsAfterReschedule(zoomDepsFrom(deps), {
						orgId: ctx.orgId,
						classId,
						className: rescheduled.updatedRow.name,
						plan: rescheduled.zoomSyncPlan,
					}),
				);
			}

			const recordingStore = deps.getRecordingStore?.();
			if (
				recordingStore &&
				rescheduled.zoomSyncPlan.deletedRecordingKeys &&
				rescheduled.zoomSyncPlan.deletedRecordingKeys.length > 0
			) {
				for (const storageKey of rescheduled.zoomSyncPlan
					.deletedRecordingKeys) {
					await deleteRecordingObjectBestEffort(
						recordingStore,
						storageKey,
						{
							orgId: ctx.orgId,
							classId,
							reason: "confirm-opening-reschedule",
						},
						deps.runInBackground,
					);
				}
			}

			confirmedAt = rescheduled.updatedRow.openingConfirmedAt ?? now;
			announcementVersion = rescheduled.updatedRow.openingAnnouncementVersion;
			persistedStartDate = rescheduled.updatedRow.startDate;
			persistedNote = rescheduled.updatedRow.openingNote;
			emailClassName = rescheduled.updatedRow.name;
			emailScheduleRaw = rescheduled.updatedRow.schedule;
			emailMode = rescheduled.updatedRow.mode;
			emailSessionsTotal = rescheduled.updatedRow.sessionsTotal;
		} else {
			const nextVersion = currentVersion + 1;
			const updated = await db
				.update(classTable)
				.set({
					openingConfirmedAt: now,
					openingNote: effectiveNote,
					openingAnnouncementVersion: nextVersion,
				})
				.where(
					and(
						eq(classTable.id, classId),
						eq(classTable.orgId, ctx.orgId),
						eq(classTable.status, "active"),
						eq(classTable.openingAnnouncementVersion, currentVersion),
					),
				)
				.returning({
					id: classTable.id,
					name: classTable.name,
					schedule: classTable.schedule,
					sessionsTotal: classTable.sessionsTotal,
					mode: classTable.mode,
					openingConfirmedAt: classTable.openingConfirmedAt,
					openingAnnouncementVersion: classTable.openingAnnouncementVersion,
					startDate: classTable.startDate,
					openingNote: classTable.openingNote,
				});

			const updatedRow = updated[0];
			if (!updatedRow) {
				const stillExists = await findClass(db, classId, ctx.orgId);
				if (!stillExists) {
					return c.json({ error: "class not found" }, 404);
				}
				if (stillExists.status !== "active") {
					return classPausedResponse(c);
				}
				return c.json(
					{
						error:
							"Trạng thái chốt khai giảng của lớp vừa thay đổi, vui lòng tải lại.",
						code: CLASS_ERROR_CODES.OPENING_VERSION_CONFLICT,
					},
					409,
				);
			}

			confirmedAt = updatedRow.openingConfirmedAt ?? now;
			announcementVersion = updatedRow.openingAnnouncementVersion;
			persistedStartDate = updatedRow.startDate;
			persistedNote = updatedRow.openingNote;
			emailClassName = updatedRow.name;
			emailScheduleRaw = updatedRow.schedule;
			emailMode = updatedRow.mode;
			emailSessionsTotal = updatedRow.sessionsTotal;
		}

		const [rosterRows, priorNotifState, { senderName }] = await Promise.all([
			db
				.select({
					studentId: student.id,
					studentName: student.name,
					email: student.email,
				})
				.from(enrollment)
				.innerJoin(
					student,
					and(
						eq(student.id, enrollment.studentId),
						eq(student.orgId, ctx.orgId),
					),
				)
				.where(
					and(
						eq(enrollment.orgId, ctx.orgId),
						eq(enrollment.classId, classId),
						inArray(enrollment.status, ["active", "invited"]),
					),
				),
			input.mode === "new_only"
				? loadOpeningNotifState(db, ctx.orgId, classId)
				: Promise.resolve(null),
			resolveOrgMailSender(db, ctx.orgId),
		]);

		const seenStudentIds = new Set<string>();
		const roster: typeof rosterRows = [];
		for (const row of rosterRows) {
			if (seenStudentIds.has(row.studentId)) continue;
			seenStudentIds.add(row.studentId);
			roster.push(row);
		}

		const targets =
			input.mode === "new_only"
				? roster.filter(
						(r) =>
							!isOpeningStudentNotified(
								r.email,
								priorNotifState?.channelsByStudent.get(r.studentId),
							),
					)
				: roster;
		const skippedAlreadySentCount =
			input.mode === "new_only" ? roster.length - targets.length : 0;

		if (input.mode === "new_only" && targets.length === 0) {
			const notifiedStudentIds = priorNotifState
				? computeOpeningNotifiedStudentIds(
						priorNotifState.channelsByStudent,
						priorNotifState.emailByStudent,
					)
				: [];
			const payload = {
				ok: true as const,
				openingConfirmedAt: confirmedAt.toISOString(),
				openingAnnouncementVersion: announcementVersion,
				startDate: persistedStartDate,
				openingNote: persistedNote,
				queuedEmailCount: 0,
				inAppOnlyCount: 0,
				skippedNoEmail: [],
				skippedAlreadySentCount: roster.length,
				notifiedStudentIds,
			} satisfies ClassConfirmOpeningResponse;
			return c.json(payload, 200);
		}

		if (input.mode === "new_only" && effectiveNote !== cls.openingNote) {
			const updatedNoteRows = await db
				.update(classTable)
				.set({ openingNote: effectiveNote })
				.where(
					and(
						eq(classTable.id, classId),
						eq(classTable.orgId, ctx.orgId),
						eq(classTable.status, "active"),
						eq(classTable.openingAnnouncementVersion, currentVersion),
						eq(classTable.openingNote, cls.openingNote),
					),
				)
				.returning({ openingNote: classTable.openingNote });
			const updatedNoteRow = updatedNoteRows[0];
			if (!updatedNoteRow) {
				const stillExists = await findClass(db, classId, ctx.orgId);
				if (!stillExists) {
					return c.json({ error: "class not found" }, 404);
				}
				if (stillExists.status !== "active") {
					return classPausedResponse(c);
				}
				return c.json(
					{
						error:
							"Trạng thái chốt khai giảng của lớp vừa thay đổi, vui lòng tải lại.",
						code: CLASS_ERROR_CODES.OPENING_VERSION_CONFLICT,
					},
					409,
				);
			}
			persistedNote = updatedNoteRow.openingNote;
		}

		const skippedNoEmail = targets
			.filter((r) => r.email.trim() === "")
			.map((r) => ({
				studentId: r.studentId,
				studentName: r.studentName,
			}));

		let queuedEmailCount = 0;
		let inAppOnlyCount = 0;
		if (targets.length > 0) {
			const [
				classLessonRows,
				classSessionRows,
				curriculumCopy,
				classHolidayShifts,
				classHolidayCancels,
			] = await Promise.all([
				db
					.select({ date: lesson.date, status: lesson.status })
					.from(lesson)
					.innerJoin(
						enrollment,
						and(
							eq(lesson.enrollmentId, enrollment.id),
							ne(enrollment.status, "removed"),
						),
					)
					.where(and(eq(lesson.orgId, ctx.orgId), eq(lesson.classId, classId))),
				db
					.select({ date: classSession.date })
					.from(classSession)
					.where(
						and(
							eq(classSession.orgId, ctx.orgId),
							eq(classSession.classId, classId),
						),
					),
				findClassCurriculum(db, classId, ctx.orgId),
				loadClassShifts(db, ctx.orgId, classId),
				loadClassCancels(db, ctx.orgId, classId),
			]);
			const isManualForEmail =
				!curriculumCopy &&
				(cls.schedulingMode === "manual" || classSessionRows.length > 0);
			let effectiveSessionsTotal = emailSessionsTotal;
			if (
				!isManualForEmail &&
				effectiveSessionsTotal === 0 &&
				curriculumCopy &&
				classLessonRows.length === 0
			) {
				const [countRow] = await db
					.select({ count: sql<number>`count(*)` })
					.from(syllabusLesson)
					.innerJoin(
						syllabusModule,
						and(
							eq(syllabusLesson.moduleId, syllabusModule.id),
							eq(syllabusModule.orgId, ctx.orgId),
						),
					)
					.where(
						and(
							eq(syllabusLesson.orgId, ctx.orgId),
							eq(syllabusModule.syllabusId, curriculumCopy.id),
						),
					);
				effectiveSessionsTotal = Number(countRow?.count ?? 0);
			}
			const expectedEndDate = resolveClassExpectedEndDate({
				startDate: persistedStartDate,
				scheduleRaw: emailScheduleRaw,
				sessionsTotal: effectiveSessionsTotal,
				isManual: isManualForEmail,
				lessons: classLessonRows,
				classSessions: classSessionRows,
				holidayShiftOriginalDates: classHolidayShifts.map(
					(s) => s.originalDate,
				),
				holidayCancelDates: classHolidayCancels.map((hc) => hc.date),
			});

			const events = classOpeningConfirmedEvents({
				classId,
				className: emailClassName,
				startDate: persistedStartDate,
				scheduleRaw: emailScheduleRaw,
				mode: emailMode,
				sessionsTotal: effectiveSessionsTotal,
				expectedEndDate,
				version: announcementVersion,
				isUpdate: input.mode === "all",
				teacherNote: persistedNote,
				orgName: senderName,
				studentOrigin: deps.studentOrigin,
				students: targets.map((t) => ({
					id: t.studentId,
					name: t.studentName,
					hasEmail: t.email.trim().length > 0,
				})),
			});

			const { createdIds, queuedEmailIds } = await emitNotifications(
				notificationDepsFrom(deps),
				ctx.orgId,
				events,
			);
			queuedEmailCount = queuedEmailIds.length;
			inAppOnlyCount = Math.max(0, createdIds.length - queuedEmailIds.length);
		}

		const afterNotifState = await loadOpeningNotifState(db, ctx.orgId, classId);
		const notifiedStudentIds = computeOpeningNotifiedStudentIds(
			afterNotifState.channelsByStudent,
			afterNotifState.emailByStudent,
		);

		const payload = {
			ok: true as const,
			openingConfirmedAt: confirmedAt.toISOString(),
			openingAnnouncementVersion: announcementVersion,
			startDate: persistedStartDate,
			openingNote: persistedNote,
			queuedEmailCount,
			inAppOnlyCount,
			skippedNoEmail,
			skippedAlreadySentCount,
			notifiedStudentIds,
		} satisfies ClassConfirmOpeningResponse;

		return c.json(payload, 200);
	});

	// isoToLessonWeekday sống ở @teacher-os/api/skeleton (TOS-11 M5) — route
	// holidays và activation cùng dùng một nguồn, không giữ bản mirror.

	/**
	 * C2 (TOS-11): nhóm buổi có dòng `holiday` bị khóa sửa/dời — bảng
	 * `holiday_session_shift` là nguồn sự thật cho cặp gốc→bù; moveDate nhóm
	 * này làm `originalDate`/`makeupDate` lệch, vỡ nhãn "Đã dời sang" và D6.
	 */
	async function holidayBucketLocked(
		db: Db,
		orgId: string,
		classId: string,
		dateISO: string,
	): Promise<boolean> {
		const [holidayRows, cancelRows] = await Promise.all([
			db
				.select({ id: lesson.id })
				.from(lesson)
				.where(
					and(
						eq(lesson.orgId, orgId),
						eq(lesson.classId, classId),
						eq(lesson.date, dateISO),
						eq(lesson.status, "holiday"),
					),
				)
				.limit(1),
			db
				.select({ id: holidaySessionCancel.id })
				.from(holidaySessionCancel)
				.where(
					and(
						eq(holidaySessionCancel.orgId, orgId),
						eq(holidaySessionCancel.classId, classId),
						eq(holidaySessionCancel.date, dateISO),
					),
				)
				.limit(1),
		]);
		return holidayRows.length > 0 || cancelRows.length > 0;
	}

	function invalidDateResponse(c: KernelContext) {
		return c.json({ error: "invalid date", reason: "invalid-date" }, 400);
	}

	/**
	 * Advisory pre-read for one occurrence bucket (#98 K5/RT5). Rows are
	 * pairing-checked like every other write (invariant 2): the lesson's
	 * enrollment must live in the same class. `total` distinguishes an
	 * empty bucket (404) from a fully settled one (200 `{updated:0}`).
	 */
	async function bucketCounts(
		db: Db,
		classId: string,
		dateISO: string,
		orgId: string,
		options?: { includeRemoved?: boolean },
	): Promise<{ total: number; upcoming: number }> {
		const rows = await db
			.select({ status: lesson.status })
			.from(lesson)
			.innerJoin(
				enrollment,
				and(
					eq(lesson.enrollmentId, enrollment.id),
					eq(enrollment.classId, lesson.classId),
					...(options?.includeRemoved
						? []
						: [ne(enrollment.status, "removed" as const)]),
				),
			)
			.where(
				and(
					eq(lesson.orgId, orgId),
					eq(lesson.classId, classId),
					eq(lesson.date, dateISO),
				),
			);
		return {
			total: rows.length,
			upcoming: rows.filter((r) => r.status === "upcoming").length,
		};
	}

	/**
	 * Occurrence mutations address the bucket by identity `(class_id, date)`
	 * in ONE guarded statement — org predicate + pairing subquery ride in the
	 * WHERE so even a TOCTOU window cannot cross tenants or classes (#98 RT7).
	 */
	function occurrenceUpdate(
		db: Db,
		classId: string,
		dateISO: string,
		orgId: string,
		set: Partial<typeof lesson.$inferInsert>,
		statusFilter: boolean,
		requireActiveClass = false,
		blockAbsenceMakeup = false,
	) {
		return db
			.update(lesson)
			.set(set)
			.where(
				and(
					eq(lesson.orgId, orgId),
					eq(lesson.classId, classId),
					eq(lesson.date, dateISO),
					inArray(
						lesson.enrollmentId,
						db
							.select({ id: enrollment.id })
							.from(enrollment)
							.where(
								and(
									eq(enrollment.classId, classId),
									ne(enrollment.status, "removed"),
								),
							),
					),
					// C2 (TOS-11): dòng `holiday` không bao giờ bị ghi đè qua occurrenceUpdate.
					ne(lesson.status, "holiday"),
					...(statusFilter ? [eq(lesson.status, "upcoming" as const)] : []),
					...(requireActiveClass
						? [
								sql`EXISTS (SELECT 1 FROM ${classTable} WHERE ${classTable.id} = ${classId} AND ${classTable.orgId} = ${orgId} AND ${classTable.status} = 'active')`,
							]
						: []),
					...(blockAbsenceMakeup
						? [
								sql`NOT EXISTS (SELECT 1 FROM ${attendanceAbsenceShift} aas WHERE aas.org_id = ${orgId} AND aas.makeup_lesson_id = ${lesson.id})`,
							]
						: []),
				),
			)
			.returning({ id: lesson.id, enrollmentId: lesson.enrollmentId });
	}

	/**
	 * Wave 4 lesson status actions. Status transitions are fixed — check-in
	 * upcoming→completed, cancel upcoming→cancelled, anything else 409 — and
	 * the body must be exactly `{}` so a client can never forge a status.
	 * Only the lesson row is written; package/class counters stay derived.
	 */
	async function lessonStatusAction(
		c: KernelContext,
		lessonId: string,
		nextStatus: "completed" | "cancelled",
	) {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, lessonActionSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();

		const row = await findLessonAction(db, lessonId, ctx.orgId);
		if (!row) {
			return c.json({ error: "lesson not found" }, 404);
		}
		if (row.enrollmentClassId !== row.classId) {
			return c.json({ error: "lesson enrollment mismatch" }, 409);
		}
		if (row.enrollmentStatus === "removed") {
			return c.json(
				{
					error: "Học viên đã bị xóa khỏi lớp.",
					code: ENROLLMENT_ERROR_CODES.ALREADY_REMOVED,
				},
				409,
			);
		}
		const checkingIn = nextStatus === "completed";
		if (checkingIn && row.classStatus !== "active") {
			return classPausedResponse(c);
		}
		if (row.status !== "upcoming") {
			return c.json({ error: "lesson is not upcoming" }, 409);
		}
		if (nextStatus === "cancelled") {
			const [lockedShift] = await db
				.select({ id: attendanceAbsenceShift.id })
				.from(attendanceAbsenceShift)
				.where(
					and(
						eq(attendanceAbsenceShift.orgId, ctx.orgId),
						eq(attendanceAbsenceShift.makeupLessonId, lessonId),
					),
				)
				.limit(1);
			if (lockedShift) {
				return c.json(
					{
						error:
							"Buổi bù do vắng dời buổi không thể hủy hoặc xóa trực tiếp — hãy đổi điểm danh ở buổi gốc.",
						reason: "absence-makeup-locked",
					},
					409,
				);
			}
		}
		// Undated legacy rows carry no date to compare — the web UI gates them.
		const now = deps.now ? deps.now() : new Date();
		const today = vietnamTodayISO(now);
		if (checkingIn && row.date !== null && row.date > today) {
			return futureSession(c);
		}

		// Conditional write: the status guard must also live in the WHERE
		// clause so two concurrent POSTs (two tabs) cannot both pass the
		// pre-read and race past the transition matrix.
		const updated = await db
			.update(lesson)
			.set(
				checkingIn
					? { status: nextStatus, completedAt: now }
					: { status: nextStatus },
			)
			.where(
				and(
					eq(lesson.id, lessonId),
					eq(lesson.orgId, ctx.orgId),
					eq(lesson.status, "upcoming"),
					sql`EXISTS (SELECT 1 FROM ${enrollment} WHERE ${enrollment.id} = ${lesson.enrollmentId} AND ${enrollment.status} != 'removed')`,
					// Re-assert the date guard in the write itself: the row may have
					// been moved between the pre-read and this UPDATE.
					checkingIn
						? or(isNull(lesson.date), lte(lesson.date, today))
						: undefined,
					checkingIn
						? sql`EXISTS (SELECT 1 FROM ${classTable} WHERE ${classTable.id} = ${row.classId} AND ${classTable.orgId} = ${ctx.orgId} AND ${classTable.status} = 'active')`
						: undefined,
					nextStatus === "cancelled"
						? sql`NOT EXISTS (SELECT 1 FROM ${attendanceAbsenceShift} aas WHERE aas.org_id = ${ctx.orgId} AND aas.makeup_lesson_id = ${lesson.id})`
						: undefined,
				),
			)
			.returning({ id: lesson.id });
		if (updated.length === 0) {
			if (checkingIn) {
				const clsAfter = await findClass(db, row.classId, ctx.orgId);
				if (!clsAfter) {
					return c.json({ error: "class not found" }, 404);
				}
				if (clsAfter.status !== "active") {
					return classPausedResponse(c);
				}
			} else {
				const [lockedAfter] = await db
					.select({ id: attendanceAbsenceShift.id })
					.from(attendanceAbsenceShift)
					.where(
						and(
							eq(attendanceAbsenceShift.orgId, ctx.orgId),
							eq(attendanceAbsenceShift.makeupLessonId, lessonId),
						),
					)
					.limit(1);
				if (lockedAfter) {
					return c.json(
						{
							error:
								"Buổi bù do vắng dời buổi không thể hủy hoặc xóa trực tiếp — hãy đổi điểm danh ở buổi gốc.",
							reason: "absence-makeup-locked",
						},
						409,
					);
				}
			}
			return c.json({ error: "lesson is not upcoming" }, 409);
		}
		// #454 phase 3: hủy buổi học là thay đổi lịch thật sự — phát cho học
		// viên của dòng lesson. Check-in (completed) không phát. Lớp tạm dừng
		// cũng không phát nhắc lịch hàng ngày cho học viên.
		if (
			nextStatus === "cancelled" &&
			row.classStatus === "active" &&
			(await findClass(db, row.classId, ctx.orgId))?.status === "active"
		) {
			await notify(ctx.orgId, [
				...scheduleChangedEvents({
					classId: row.classId,
					date: row.date ?? "",
					editedAtMs: Date.now(),
					studentIds: [row.studentId],
				}),
			]);
		}
		if (nextStatus === "cancelled" && row.date !== null) {
			const cancelledDate = row.date;
			await runZoomSyncTask(deps, async () => {
				const counts = await bucketCounts(
					db,
					row.classId,
					cancelledDate,
					ctx.orgId,
				);
				if (counts.upcoming === 0) {
					await syncZoomOnSessionCancelOrDelete(zoomDepsFrom(deps), {
						orgId: ctx.orgId,
						classId: row.classId,
						dateISO: cancelledDate,
					});
				}
			});
		}
		if (checkingIn) {
			await runFeedbackAutoTriggerHook(deps, {
				orgId: ctx.orgId,
				classId: row.classId,
				completedEnrollmentIds: [row.enrollmentId],
				now,
			});
		}
		return c.json({ ok: true });
	}

	kernel.post("/lessons/:id/check-in", (c) =>
		lessonStatusAction(c, c.req.param("id"), "completed"),
	);

	kernel.post("/lessons/:id/cancel", (c) =>
		lessonStatusAction(c, c.req.param("id"), "cancelled"),
	);

	/**
	 * Lesson edit (issue #55 / #98 K3). Split by dated-identity:
	 *
	 * - Dated row → OCCURRENCE-AWARE policy: a `day` that differs from the
	 *   bucket's calendar weekday is refused with 409
	 *   `{reason:"use-occurrence-endpoint"}` (moving an occurrence is the new
	 *   endpoint's job — day-change would break date↔weekday). The remaining
	 *   fields apply bucket-wide last-write-wins to EVERY row of
	 *   `(class_id, date)` including settled rows (move/edit-wholly is one
	 *   physical session, plan Behavior Changes 4/6); the old per-row
	 *   conditional guard cannot survive multi-value buckets.
	 * - Undated row → byte-for-byte legacy: upcoming-only full-replace with
	 *   optimistic concurrency (the field guards in the WHERE clause).
	 */
	kernel.post("/lessons/:id/edit", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, lessonEditSchema);
		if (!body.ok) return body.response;
		const lessonId = c.req.param("id");
		const db = deps.getDb();

		const pre = await findLessonAction(db, lessonId, ctx.orgId);
		if (!pre) {
			return c.json({ error: "lesson not found" }, 404);
		}
		if (pre.enrollmentClassId !== pre.classId) {
			return c.json({ error: "lesson enrollment mismatch" }, 409);
		}
		if (pre.enrollmentStatus === "removed") {
			return c.json(
				{
					error: "Học viên đã bị xóa khỏi lớp.",
					code: ENROLLMENT_ERROR_CODES.ALREADY_REMOVED,
				},
				409,
			);
		}

		if (pre.date !== null) {
			const bucketWeekday = isoToLessonWeekday(pre.date);
			if (body.data.day !== bucketWeekday) {
				return c.json(
					{
						error: "day change requires the occurrence endpoint",
						reason: "use-occurrence-endpoint",
					},
					409,
				);
			}
			// C2 (TOS-11): bucket có dòng `holiday` bị khóa sửa.
			if (await holidayBucketLocked(db, ctx.orgId, pre.classId, pre.date)) {
				return c.json(
					{ error: "holiday occurrence is locked", reason: "holiday-locked" },
					409,
				);
			}
			await occurrenceUpdate(
				db,
				pre.classId,
				pre.date,
				ctx.orgId,
				{
					day: bucketWeekday,
					time: body.data.time,
					dur: body.data.dur,
					topic: body.data.topic,
					zoom: body.data.zoom,
				},
				false,
			);
			// #454: phát khi giờ học THỰC SỰ đổi — người nhận là mọi học viên
			// có dòng lesson trong bucket (occurrence edit áp cả bucket).
			if (
				body.data.time !== pre.time &&
				pre.classStatus === "active" &&
				(await findClass(db, pre.classId, ctx.orgId))?.status === "active"
			) {
				const studentIds = await bucketStudentIds(
					db,
					pre.classId,
					pre.date,
					ctx.orgId,
				);
				await notify(
					ctx.orgId,
					scheduleChangedEvents({
						classId: pre.classId,
						date: pre.date,
						editedAtMs: Date.now(),
						studentIds,
					}),
				);
			}
			const editedDate = pre.date;
			await runZoomSyncTask(deps, () =>
				syncZoomOnSessionEdit(zoomDepsFrom(deps), {
					orgId: ctx.orgId,
					classId: pre.classId,
					oldDateISO: editedDate,
					newDateISO: editedDate,
					time: body.data.time,
					dur: body.data.dur,
					topic: body.data.topic,
					...(body.data.zoom !== pre.zoom ? { zoom: body.data.zoom } : {}),
				}),
			);
			return c.json({ ok: true });
		}

		if (pre.status !== "upcoming") {
			return c.json({ error: "lesson is not upcoming" }, 409);
		}

		const updated = await db
			.update(lesson)
			.set({
				day: body.data.day,
				time: body.data.time,
				dur: body.data.dur,
				topic: body.data.topic,
				zoom: body.data.zoom,
			})
			.where(
				and(
					eq(lesson.id, lessonId),
					eq(lesson.orgId, ctx.orgId),
					eq(lesson.status, "upcoming"),
					eq(lesson.day, pre.day),
					eq(lesson.time, pre.time),
					eq(lesson.dur, pre.dur),
					eq(lesson.topic, pre.topic),
					eq(lesson.zoom, pre.zoom),
					sql`EXISTS (SELECT 1 FROM ${enrollment} WHERE ${enrollment.id} = ${lesson.enrollmentId} AND ${enrollment.status} != 'removed')`,
				),
			)
			.returning({ id: lesson.id });
		if (updated.length === 0) {
			return c.json({ error: "lesson changed or is not upcoming" }, 409);
		}
		// #454: lesson không ngày — phát cho đúng học viên của dòng khi giờ đổi.
		if (
			body.data.time !== pre.time &&
			pre.classStatus === "active" &&
			(await findClass(db, pre.classId, ctx.orgId))?.status === "active"
		) {
			await notify(
				ctx.orgId,
				scheduleChangedEvents({
					classId: pre.classId,
					date: "",
					editedAtMs: Date.now(),
					studentIds: [pre.studentId],
				}),
			);
		}
		return c.json({ ok: true });
	});

	/**
	 * Occurrence mutations (issue #98). Identity-addressed: `:date` must be a
	 * real calendar day. Edit applies to the WHOLE bucket regardless of
	 * status (move-wholly); check-in/cancel keep the upcoming-only matrix.
	 * The COUNT pre-reads are advisory (`{updated, skipped}` is informational,
	 * never transactional — RT5).
	 */
	async function parseOccurrenceContext(c: KernelContext): Promise<
		| { ok: false; response: Response }
		| {
				ok: true;
				ctx: KernelCtx;
				db: Db;
				classId: string;
				dateISO: string;
		  }
	> {
		const kernelCtx = c.get("kernelCtx");
		if (!kernelCtx) return { ok: false, response: unauthorized(c) };
		const classId = c.req.param("id") ?? "";
		const dateISO = parseStartDateStrict(c.req.param("date") ?? "");
		if (!dateISO) {
			return { ok: false, response: invalidDateResponse(c) };
		}
		return { ok: true, ctx: kernelCtx, db: deps.getDb(), classId, dateISO };
	}

	kernel.post("/classes/:id/sessions/:date/edit", async (c) => {
		const parsed = await parseOccurrenceContext(c);
		if (!parsed.ok) return parsed.response;
		const { ctx, db, classId, dateISO } = parsed;
		const body = await readBody(c, occurrenceEditSchema);
		if (!body.ok) return body.response;

		const cls = await findClass(db, classId, ctx.orgId);
		if (!cls) {
			return c.json({ error: "class not found", reason: "not-found" }, 404);
		}

		let moveDateISO: string | null = null;
		if (body.data.moveDate !== undefined) {
			moveDateISO = parseStartDateStrict(body.data.moveDate);
			if (!moveDateISO) return invalidDateResponse(c);
		}
		const now = deps.now ? deps.now() : new Date();
		const nowMs = now.getTime();

		// Collision pre-check (reduces races, does not eliminate them — RT6):
		// the destination bucket must be empty unless it IS this bucket.
		if (moveDateISO && moveDateISO !== dateISO) {
			const dest = await bucketCounts(db, classId, moveDateISO, ctx.orgId, {
				includeRemoved: true,
			});
			const destCs = await db
				.select({ id: classSession.id })
				.from(classSession)
				.where(
					and(
						eq(classSession.orgId, ctx.orgId),
						eq(classSession.classId, classId),
						eq(classSession.date, moveDateISO),
					),
				)
				.limit(1);
			if (dest.total > 0 || destCs.length > 0) {
				return c.json(
					{ error: "destination date occupied", reason: "date-occupied" },
					409,
				);
			}
			const [destMeeting] = await db
				.select({
					id: classSessionMeeting.id,
					recordingStorageKey: classSessionMeeting.recordingStorageKey,
					recordingExpiresAt: classSessionMeeting.recordingExpiresAt,
				})
				.from(classSessionMeeting)
				.where(
					and(
						eq(classSessionMeeting.orgId, ctx.orgId),
						eq(classSessionMeeting.classId, classId),
						eq(classSessionMeeting.date, moveDateISO),
					),
				)
				.limit(1);
			if (destMeeting && hasLiveR2Recording(destMeeting, now)) {
				return c.json(
					{
						error:
							"Ngày đích đang có video recording lưu trên hệ thống — hãy chọn ngày khác.",
						code: RECORDING_ERROR_CODES.LOCKED,
						reason: "recording-locked",
					},
					409,
				);
			}
		}

		const set: Partial<typeof lesson.$inferInsert> = {};
		if (body.data.topic !== undefined) set.topic = body.data.topic;
		if (body.data.time !== undefined) set.time = body.data.time;
		if (body.data.dur !== undefined) set.dur = body.data.dur;
		if (body.data.zoom !== undefined) set.zoom = body.data.zoom;
		if (moveDateISO) {
			set.date = moveDateISO;
			set.day = isoToLessonWeekday(moveDateISO);
		}

		const before = await bucketCounts(db, classId, dateISO, ctx.orgId);
		const existingClassSession = await db
			.select()
			.from(classSession)
			.where(
				and(
					eq(classSession.orgId, ctx.orgId),
					eq(classSession.classId, classId),
					eq(classSession.date, dateISO),
				),
			)
			.limit(1);

		// Identity addressing an EMPTY bucket is a stale client (moved/deleted
		// under another tab) — never a silent success (#98 review F2).
		if (before.total === 0 && existingClassSession.length === 0) {
			return c.json(
				{ error: "occurrence not found", reason: "not-found" },
				404,
			);
		}
		// #454: chụp người nhận + miền so sánh TRƯỚC khi ghi để chỉ phát
		// schedule_changed khi lịch THỰC SỰ đổi (dời ngày hoặc đổi giờ).
		const notifyStudentIds = await bucketStudentIds(
			db,
			classId,
			dateISO,
			ctx.orgId,
		);
		const beforeTimes = await db
			.select({ time: lesson.time })
			.from(lesson)
			.where(
				and(
					eq(lesson.orgId, ctx.orgId),
					eq(lesson.classId, classId),
					eq(lesson.date, dateISO),
				),
			);
		const moved = moveDateISO !== null && moveDateISO !== dateISO;
		const timeChanged =
			body.data.time !== undefined &&
			beforeTimes.some((r) => r.time !== body.data.time);
		// C2 (TOS-11): bucket có dòng `holiday` bị khóa sửa/dời — nhãn "Đã dời
		// sang" và D6 đọc `holiday_session_shift` theo ngày gốc/ngày bù.
		// Đặt sau phần chụp (chỉ đọc) — khóa thì 409, không phát thông báo.
		if (await holidayBucketLocked(db, ctx.orgId, classId, dateISO)) {
			return c.json(
				{ error: "holiday occurrence is locked", reason: "holiday-locked" },
				409,
			);
		}
		const csSet: Partial<typeof classSession.$inferInsert> = {};
		if (body.data.topic !== undefined) csSet.topic = body.data.topic;
		if (body.data.time !== undefined) csSet.time = body.data.time;
		if (body.data.dur !== undefined) csSet.dur = body.data.dur;
		if (body.data.zoom !== undefined) csSet.zoom = body.data.zoom;
		if (moveDateISO) csSet.date = moveDateISO;

		try {
			let rows: Array<{ id: string }>;
			let overwrittenMeetings: Array<{
				zoomMeetingId: string | null;
				zoomAccountId?: string | null;
				recordingStorageKey: string | null;
			}> = [];
			if (moveDateISO && moveDateISO !== dateISO) {
				// C2: dời lesson, class_session và kéo `holiday_session_shift.makeupDate` trong
				// CÙNG một db.batch nguyên tử để không bao giờ lệch trạng thái.
				// Tài liệu buổi học (`lesson_material`) gắn theo ngày nên dời
				// theo, nhưng CHỈ khi bucket thật sự đã dời (ngày gốc hết dòng
				// lesson, ngày đích có dòng lesson hoặc class_session — #658:
				// buổi manual 0 học viên không có dòng lesson) — thua race thì
				// giữ nguyên. Câu dọn đích phía dưới chỉ xoá materialId trùng
				// ngày gốc (tránh đụng khoá chính), không xoá link mồ côi khác
				// ở đích.
				const bucketMoved = and(
					sql`not exists (select 1 from ${lesson} l inner join ${enrollment} e on l.enrollment_id = e.id where l.org_id = ${ctx.orgId} and l.class_id = ${classId} and l.date = ${dateISO} and e.status != 'removed')`,
					or(
						sql`exists (select 1 from ${lesson} l inner join ${enrollment} e on l.enrollment_id = e.id where l.org_id = ${ctx.orgId} and l.class_id = ${classId} and l.date = ${moveDateISO} and e.status != 'removed')`,
						sql`exists (select 1 from ${classSession} where ${classSession.orgId} = ${ctx.orgId} and ${classSession.classId} = ${classId} and ${classSession.date} = ${moveDateISO})`,
					),
				);
				try {
					// CAS guard đặt tại index 0 để chặn cả 2 race: lớp `auto` dời
					// đồng thời vào cùng ngày đích và video R2 live vừa xuất hiện
					// ở ngày đích; `occurrenceUpdate` đứng ở index 1.
					const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
						db
							.update(classTable)
							.set({
								name: sql`CASE WHEN EXISTS (SELECT 1 FROM ${lesson} WHERE ${lesson.orgId} = ${ctx.orgId} AND ${lesson.classId} = ${classId} AND ${lesson.date} = ${moveDateISO}) OR EXISTS (SELECT 1 FROM ${classSession} WHERE ${classSession.orgId} = ${ctx.orgId} AND ${classSession.classId} = ${classId} AND ${classSession.date} = ${moveDateISO}) OR EXISTS (SELECT 1 FROM ${classSessionMeeting} WHERE ${classSessionMeeting.orgId} = ${ctx.orgId} AND ${classSessionMeeting.classId} = ${classId} AND ${classSessionMeeting.date} = ${moveDateISO} AND ${liveR2RecordingSql(nowMs)}) THEN NULL ELSE ${classTable.name} END`,
							})
							.where(
								and(
									eq(classTable.id, classId),
									eq(classTable.orgId, ctx.orgId),
								),
							),
						occurrenceUpdate(db, classId, dateISO, ctx.orgId, set, false),
						// #658: class_session phải dời TRƯỚC các câu lessonMaterial/meeting —
						// `bucketMoved` nhìn thấy class_session ở đích qua subquery
						// đánh giá từng câu trong batch (buổi manual 0 học viên
						// không có dòng lesson để báo hiệu đích).
						...(existingClassSession.length > 0
							? [
									db
										.update(classSession)
										.set(csSet)
										.where(
											and(
												eq(classSession.orgId, ctx.orgId),
												eq(classSession.classId, classId),
												eq(classSession.date, dateISO),
											),
										),
								]
							: []),
						db
							.update(holidaySessionShift)
							.set({ makeupDate: moveDateISO })
							.where(
								and(
									eq(holidaySessionShift.orgId, ctx.orgId),
									eq(holidaySessionShift.classId, classId),
									eq(holidaySessionShift.makeupDate, dateISO),
								),
							),
						db
							.update(attendanceAbsenceShift)
							.set({ makeupDate: moveDateISO })
							.where(
								and(
									eq(attendanceAbsenceShift.orgId, ctx.orgId),
									eq(attendanceAbsenceShift.classId, classId),
									eq(attendanceAbsenceShift.makeupDate, dateISO),
								),
							),
						db
							.update(attendanceAbsenceShift)
							.set({ originalDate: moveDateISO })
							.where(
								and(
									eq(attendanceAbsenceShift.orgId, ctx.orgId),
									eq(attendanceAbsenceShift.classId, classId),
									eq(attendanceAbsenceShift.originalDate, dateISO),
								),
							),
						// #658: dọn đích CHỈ ở mức cần tránh đụng khoá chính
						// `lesson_material_pk (classId, date, materialId)` — xoá dòng
						// đích có materialId TRÙNG với ngày gốc. Không gate theo
						// `bucketMoved`: double-submit dời cùng D→X — batch sau
						// khớp 0 dòng ở gốc nhưng `bucketMoved` vẫn đúng (X đã có
						// class_session do batch trước) và sẽ xoá mất tài liệu vừa
						// dời. MaterialId khác nguồn (link mồ côi ở đích) được giữ
						// nguyên — move không được xoá tài liệu không liên quan.
						db
							.delete(lessonMaterial)
							.where(
								and(
									eq(lessonMaterial.orgId, ctx.orgId),
									eq(lessonMaterial.classId, classId),
									eq(lessonMaterial.date, moveDateISO),
									sql`${lessonMaterial.materialId} in (select material_id from ${lessonMaterial} where ${lessonMaterial.orgId} = ${ctx.orgId} and ${lessonMaterial.classId} = ${classId} and ${lessonMaterial.date} = ${dateISO})`,
								),
							),
						db
							.update(lessonMaterial)
							.set({ date: moveDateISO })
							.where(
								and(
									eq(lessonMaterial.orgId, ctx.orgId),
									eq(lessonMaterial.classId, classId),
									eq(lessonMaterial.date, dateISO),
									bucketMoved,
								),
							),
						db
							.update(classAssignment)
							.set({ sessionDate: moveDateISO })
							.where(
								and(
									eq(classAssignment.orgId, ctx.orgId),
									eq(classAssignment.classId, classId),
									eq(classAssignment.sessionDate, dateISO),
									bucketMoved,
								),
							),
					];
					const destMeetingDeleteIdx = statements.length;
					statements.push(
						db
							.delete(classSessionMeeting)
							.where(
								and(
									eq(classSessionMeeting.orgId, ctx.orgId),
									eq(classSessionMeeting.classId, classId),
									eq(classSessionMeeting.date, moveDateISO),
									bucketMoved,
									nonLiveR2RecordingSql(nowMs),
									sql`exists (select 1 from ${classSessionMeeting} src where src.org_id = ${ctx.orgId} and src.class_id = ${classId} and src.date = ${dateISO})`,
								),
							)
							.returning({
								zoomMeetingId: classSessionMeeting.zoomMeetingId,
								zoomAccountId: classSessionMeeting.zoomAccountId,
								recordingStorageKey: classSessionMeeting.recordingStorageKey,
							}),
						db
							.update(classSessionMeeting)
							.set({ date: moveDateISO })
							.where(
								and(
									eq(classSessionMeeting.orgId, ctx.orgId),
									eq(classSessionMeeting.classId, classId),
									eq(classSessionMeeting.date, dateISO),
									bucketMoved,
								),
							),
					);
					const batchResults = await db.batch(statements);
					rows = batchResults[1] as Array<{ id: string }>;
					overwrittenMeetings =
						(batchResults[destMeetingDeleteIdx] as
							| typeof overwrittenMeetings
							| undefined) ?? [];
				} catch (shiftCause) {
					const isConstraintErr =
						isRollbackableConstraintError(shiftCause) ||
						(shiftCause instanceof Error &&
							isRollbackableConstraintError(shiftCause.cause));
					if (isConstraintErr) {
						const [destAfter] = await db
							.select({
								id: classSessionMeeting.id,
								recordingStorageKey: classSessionMeeting.recordingStorageKey,
								recordingExpiresAt: classSessionMeeting.recordingExpiresAt,
							})
							.from(classSessionMeeting)
							.where(
								and(
									eq(classSessionMeeting.orgId, ctx.orgId),
									eq(classSessionMeeting.classId, classId),
									eq(classSessionMeeting.date, moveDateISO),
								),
							)
							.limit(1);
						if (destAfter && hasLiveR2Recording(destAfter, now)) {
							return c.json(
								{
									error:
										"Ngày đích đang có video recording lưu trên hệ thống — hãy chọn ngày khác.",
									code: RECORDING_ERROR_CODES.LOCKED,
									reason: "recording-locked",
								},
								409,
							);
						}
						return c.json(
							{
								error: "destination date occupied",
								reason: "date-occupied",
							},
							409,
						);
					}
					throw shiftCause;
				}
			} else {
				if (existingClassSession.length > 0 && before.total > 0) {
					const [updatedRows] = await db.batch([
						occurrenceUpdate(db, classId, dateISO, ctx.orgId, set, false),
						db
							.update(classSession)
							.set(csSet)
							.where(
								and(
									eq(classSession.orgId, ctx.orgId),
									eq(classSession.classId, classId),
									eq(classSession.date, dateISO),
								),
							),
					]);
					rows = updatedRows;
				} else if (existingClassSession.length > 0) {
					await db
						.update(classSession)
						.set(csSet)
						.where(
							and(
								eq(classSession.orgId, ctx.orgId),
								eq(classSession.classId, classId),
								eq(classSession.date, dateISO),
							),
						);
					rows = [];
				} else {
					rows = await occurrenceUpdate(
						db,
						classId,
						dateISO,
						ctx.orgId,
						set,
						false,
					);
				}
			}
			// Unique-index race backstop (never parse SQLite error strings —
			// re-check state instead): if the destination shows occupancy now,
			// a concurrent move won and this write lost cleanly.
			if (
				moveDateISO &&
				rows.length === 0 &&
				existingClassSession.length === 0 &&
				moveDateISO !== dateISO
			) {
				const after = await bucketCounts(db, classId, moveDateISO, ctx.orgId);
				if (after.total > 0) {
					return c.json(
						{ error: "destination date occupied", reason: "date-occupied" },
						409,
					);
				}
			}
			if (
				(moved || timeChanged) &&
				cls.status === "active" &&
				(await findClass(db, classId, ctx.orgId))?.status === "active"
			) {
				await notify(
					ctx.orgId,
					scheduleChangedEvents({
						classId,
						date: dateISO,
						editedAtMs: Date.now(),
						studentIds: notifyStudentIds,
					}),
				);
			}
			for (const om of overwrittenMeetings) {
				if (om.recordingStorageKey) {
					await deleteRecordingObjectBestEffort(
						deps.getRecordingStore?.(),
						om.recordingStorageKey,
						{
							classId,
							date: moveDateISO ?? dateISO,
							reason: "session-move-overwrite",
						},
						deps.runInBackground,
					);
				}
				if (om.zoomMeetingId) {
					const meetingIdToDelete = om.zoomMeetingId;
					const targetDate = moveDateISO ?? dateISO;
					await runZoomSyncTask(deps, () =>
						deleteZoomMeetingBestEffort(zoomDepsFrom(deps), meetingIdToDelete, {
							classId,
							date: targetDate,
							zoomAccountId: om.zoomAccountId,
						}),
					);
				}
			}
			const effectiveDateISO = moveDateISO ?? dateISO;
			await runZoomSyncTask(deps, () =>
				syncZoomOnSessionEdit(zoomDepsFrom(deps), {
					orgId: ctx.orgId,
					classId,
					oldDateISO: effectiveDateISO,
					newDateISO: effectiveDateISO,
					time: body.data.time,
					dur: body.data.dur,
					topic: body.data.topic,
					...(body.data.zoom !== undefined ? { zoom: body.data.zoom } : {}),
				}),
			);
			return c.json({
				updated: Math.max(rows.length, existingClassSession.length),
				skipped: Math.max(0, before.total - rows.length),
			} satisfies OccurrenceMutationResponse);
		} catch (cause) {
			const isConstraintErr =
				isRollbackableConstraintError(cause) ||
				(cause instanceof Error && isRollbackableConstraintError(cause.cause));
			if (isConstraintErr) {
				return c.json(
					{ error: "destination date occupied", reason: "date-occupied" },
					409,
				);
			}
			if (moveDateISO && moveDateISO !== dateISO) {
				const after = await bucketCounts(db, classId, moveDateISO, ctx.orgId);
				const afterCs = await db
					.select({ id: classSession.id })
					.from(classSession)
					.where(
						and(
							eq(classSession.orgId, ctx.orgId),
							eq(classSession.classId, classId),
							eq(classSession.date, moveDateISO),
						),
					)
					.limit(1);
				if (after.total > 0 || afterCs.length > 0) {
					return c.json(
						{ error: "destination date occupied", reason: "date-occupied" },
						409,
					);
				}
			}
			throw new Error("occurrence edit failed", { cause });
		}
	});
	kernel.post("/classes/:id/sessions", async (c) => {
		const kernelCtx = c.get("kernelCtx");
		if (!kernelCtx) return unauthorized(c);
		const classId = c.req.param("id") ?? "";
		const db = deps.getDb();
		const cls = await findClass(db, classId, kernelCtx.orgId);
		if (!cls) {
			return c.json({ error: "class not found", reason: "not-found" }, 404);
		}
		if (cls.status !== "active") {
			return classPausedResponse(c);
		}
		if (await findClassCurriculum(db, classId, kernelCtx.orgId)) {
			return c.json(
				{
					error: "cannot add manual session to class with syllabus",
					reason: "class-has-syllabus",
				},
				409,
			);
		}
		const manual = await isManualClass(
			db,
			kernelCtx.orgId,
			classId,
			cls.syllabusId,
			cls.schedulingMode,
		);
		if (!manual) {
			const [hasLessons] = await db
				.select({ id: lesson.id })
				.from(lesson)
				.where(
					and(eq(lesson.orgId, kernelCtx.orgId), eq(lesson.classId, classId)),
				)
				.limit(1);
			if (hasLessons) {
				return c.json(
					{
						error: "class is not in manual sessions mode",
						reason: "not-manual-class",
					},
					409,
				);
			}
		}
		const body = await readBody(c, addManualSessionSchema);
		if (!body.ok) return body.response;

		const dateISO = parseStartDateStrict(body.data.date);
		if (!dateISO) {
			return invalidDateResponse(c);
		}

		const destLessons = await bucketCounts(
			db,
			classId,
			dateISO,
			kernelCtx.orgId,
			{ includeRemoved: true },
		);
		const destClassSessions = await db
			.select({ id: classSession.id })
			.from(classSession)
			.where(
				and(
					eq(classSession.orgId, kernelCtx.orgId),
					eq(classSession.classId, classId),
					eq(classSession.date, dateISO),
				),
			)
			.limit(1);

		if (destLessons.total > 0 || destClassSessions.length > 0) {
			return c.json(
				{ error: "date already has a session", reason: "date-occupied" },
				409,
			);
		}

		// #655: tài liệu ngân hàng gắn ngay lúc tạo buổi — validate org-scoped
		// TRƯỚC batch (id lạ không được để batch nổ giữa chừng), dedupe giữ
		// thứ tự để không đâm PK (classId, date, materialId).
		const materialIds = [...new Set(body.data.materialIds)];
		if (materialIds.length > 0) {
			const existing = await findExistingMaterialIds(
				db,
				kernelCtx.orgId,
				materialIds,
			);
			const missing = materialIds.find((id) => !existing.has(id));
			if (missing !== undefined) {
				return c.json(
					{ error: "material-not-found", materialId: missing },
					422,
				);
			}
		}

		const newId = crypto.randomUUID();
		const activeEnrollments = await db
			.select({ id: enrollment.id, studentId: enrollment.studentId })
			.from(enrollment)
			.where(
				and(
					eq(enrollment.orgId, kernelCtx.orgId),
					eq(enrollment.classId, classId),
					eq(enrollment.status, "active"),
				),
			);

		const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			db.insert(classSession).values({
				id: newId,
				orgId: kernelCtx.orgId,
				classId,
				date: sql<string>`CASE WHEN EXISTS (SELECT 1 FROM ${classTable} WHERE ${classTable.id} = ${classId} AND ${classTable.orgId} = ${kernelCtx.orgId} AND ${classTable.status} = 'active') THEN ${dateISO} ELSE NULL END`,
				time: body.data.time,
				dur: body.data.dur,
				topic: body.data.topic.trim(),
				zoom: body.data.zoom.trim(),
			}),
		];

		const day = isoToLessonWeekday(dateISO);
		for (const enr of activeEnrollments) {
			statements.push(
				db.insert(lesson).values({
					id: crypto.randomUUID(),
					orgId: kernelCtx.orgId,
					classId,
					enrollmentId: enr.id,
					day,
					time: body.data.time,
					dur: body.data.dur,
					date: dateISO,
					type: "1:1",
					status: "upcoming",
					topic: body.data.topic.trim(),
					zoom: body.data.zoom.trim(),
				}),
			);
		}

		// #655: links tài liệu vào CÙNG batch với class_session + lesson —
		// position i theo thứ tự gửi lên; batch nổ thì cả buổi biến mất.
		for (const [position, materialId] of materialIds.entries()) {
			statements.push(
				db.insert(lessonMaterial).values({
					orgId: kernelCtx.orgId,
					classId,
					date: dateISO,
					materialId,
					position,
				}),
			);
		}

		statements.push(
			db
				.update(classTable)
				.set({
					sessionsTotal: sql`(SELECT count(*) FROM class_session WHERE class_id = ${classId} AND org_id = ${kernelCtx.orgId})`,
					schedulingMode: sql`CASE WHEN EXISTS (SELECT 1 FROM ${syllabus} WHERE ${syllabus.classId} = ${classId} AND ${syllabus.orgId} = ${kernelCtx.orgId}) THEN NULL ELSE 'manual' END`,
				})
				.where(
					and(
						eq(classTable.orgId, kernelCtx.orgId),
						eq(classTable.id, classId),
					),
				),
		);

		for (const enr of activeEnrollments) {
			statements.push(
				db
					.update(sessionPackage)
					.set({
						total: sql`(SELECT count(*) FROM ${lesson} WHERE ${lesson.orgId} = ${kernelCtx.orgId} AND ${lesson.enrollmentId} = ${enr.id} AND ${lesson.status} != 'holiday' AND NOT (${lesson.status} = 'absent' AND ${lesson.attendance} = 'excused_shift'))`,
					})
					.where(
						and(
							eq(sessionPackage.orgId, kernelCtx.orgId),
							eq(sessionPackage.enrollmentId, enr.id),
						),
					),
			);
		}

		try {
			await db.batch(statements);
		} catch (err) {
			// #655: tài liệu bị xoá giữa lúc validate và lúc batch → FK lỗi.
			// Re-check rồi trả đúng nghĩa nghiệp vụ thay vì 409 date-occupied
			// (isRollbackableConstraintError match cả FOREIGN KEY).
			const message = err instanceof Error ? err.message : String(err);
			if (/FOREIGN KEY/i.test(message) && materialIds.length > 0) {
				const existing = await findExistingMaterialIds(
					db,
					kernelCtx.orgId,
					materialIds,
				);
				const missing = materialIds.find((id) => !existing.has(id));
				if (missing !== undefined) {
					return c.json(
						{ error: "material-not-found", materialId: missing },
						422,
					);
				}
			}
			if (isRollbackableConstraintError(err)) {
				const clsAfter = await findClass(db, classId, kernelCtx.orgId);
				if (!clsAfter) {
					return c.json({ error: "class not found", reason: "not-found" }, 404);
				}
				if (clsAfter.status !== "active") {
					return classPausedResponse(c);
				}
				if (await findClassCurriculum(db, classId, kernelCtx.orgId)) {
					return c.json(
						{
							error: "cannot add manual session to class with syllabus",
							reason: "class-has-syllabus",
						},
						409,
					);
				}
				return c.json(
					{ error: "date already has a session", reason: "date-occupied" },
					409,
				);
			}
			throw err;
		}
		if (cls.mode === "Online" && body.data.zoom.trim() === "") {
			await runZoomSyncTask(deps, async () => {
				await ensureSessionMeeting(zoomDepsFrom(deps), {
					orgId: kernelCtx.orgId,
					classId,
					dateISO,
				});
			});
		}
		return c.json({ ok: true, id: newId, date: dateISO }, 201);
	});

	kernel.delete("/classes/:id/sessions/:date", async (c) => {
		const parsed = await parseOccurrenceContext(c);
		if (!parsed.ok) return parsed.response;
		const { ctx, db, classId, dateISO } = parsed;

		const cls = await findClass(db, classId, ctx.orgId);
		if (!cls) {
			return c.json({ error: "class not found", reason: "not-found" }, 404);
		}
		if (await findClassCurriculum(db, classId, ctx.orgId)) {
			return c.json(
				{
					error: "cannot delete session from class with syllabus",
					reason: "class-has-syllabus",
				},
				409,
			);
		}
		const manual = await isManualClass(
			db,
			ctx.orgId,
			classId,
			cls.syllabusId,
			cls.schedulingMode,
		);
		if (!manual) {
			return c.json(
				{
					error: "class is not in manual sessions mode",
					reason: "not-manual-class",
				},
				409,
			);
		}
		const [existingSession] = await db
			.select({ id: classSession.id })
			.from(classSession)
			.where(
				and(
					eq(classSession.orgId, ctx.orgId),
					eq(classSession.classId, classId),
					eq(classSession.date, dateISO),
				),
			)
			.limit(1);

		const lessonRows = await db
			.select({
				id: lesson.id,
				status: lesson.status,
				attendance: lesson.attendance,
				attendanceNote: lesson.attendanceNote,
			})
			.from(lesson)
			.where(
				and(
					eq(lesson.orgId, ctx.orgId),
					eq(lesson.classId, classId),
					eq(lesson.date, dateISO),
				),
			);
		if (!existingSession && lessonRows.length === 0) {
			return c.json(
				{ error: "occurrence not found", reason: "not-found" },
				404,
			);
		}

		if (
			lessonRows.some(
				(l) =>
					l.status === "completed" ||
					l.status === "absent" ||
					l.attendance !== null ||
					(l.attendanceNote !== null && l.attendanceNote !== ""),
			)
		) {
			return c.json(
				{
					error: "cannot delete completed session",
					reason: "cannot-delete-completed",
				},
				409,
			);
		}
		if (lessonRows.length > 0) {
			const [lockedShift] = await db
				.select({ id: attendanceAbsenceShift.id })
				.from(attendanceAbsenceShift)
				.where(
					and(
						eq(attendanceAbsenceShift.orgId, ctx.orgId),
						inArray(
							attendanceAbsenceShift.makeupLessonId,
							lessonRows.map((l) => l.id),
						),
					),
				)
				.limit(1);
			if (lockedShift) {
				return c.json(
					{
						error:
							"Buổi bù do vắng dời buổi không thể hủy hoặc xóa trực tiếp — hãy đổi điểm danh ở buổi gốc.",
						reason: "absence-makeup-locked",
					},
					409,
				);
			}
		}

		const now = deps.now ? deps.now() : new Date();
		const nowMs = now.getTime();
		const [existingMeeting] = await db
			.select({
				id: classSessionMeeting.id,
				recordingStorageKey: classSessionMeeting.recordingStorageKey,
				recordingExpiresAt: classSessionMeeting.recordingExpiresAt,
			})
			.from(classSessionMeeting)
			.where(
				and(
					eq(classSessionMeeting.orgId, ctx.orgId),
					eq(classSessionMeeting.classId, classId),
					eq(classSessionMeeting.date, dateISO),
				),
			)
			.limit(1);
		if (existingMeeting && hasLiveR2Recording(existingMeeting, now)) {
			return c.json(
				{
					error:
						"Buổi học đang có video recording lưu trên hệ thống nên không thể xóa buổi.",
					code: RECORDING_ERROR_CODES.LOCKED,
					reason: "recording-locked",
				},
				409,
			);
		}

		const deleteStatements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			db
				.delete(classSession)
				.where(
					and(
						eq(classSession.orgId, ctx.orgId),
						eq(classSession.classId, classId),
						eq(classSession.date, dateISO),
					),
				),
		];
		deleteStatements.push(
			db
				.delete(lessonMaterial)
				.where(
					and(
						eq(lessonMaterial.orgId, ctx.orgId),
						eq(lessonMaterial.classId, classId),
						eq(lessonMaterial.date, dateISO),
					),
				),
			db
				.update(classAssignment)
				.set({ sessionDate: null })
				.where(
					and(
						eq(classAssignment.orgId, ctx.orgId),
						eq(classAssignment.classId, classId),
						eq(classAssignment.sessionDate, dateISO),
					),
				),
		);

		if (lessonRows.length > 0) {
			deleteStatements.push(
				db
					.delete(lesson)
					.where(
						and(
							eq(lesson.orgId, ctx.orgId),
							eq(lesson.classId, classId),
							eq(lesson.date, dateISO),
							sql`EXISTS (SELECT 1 FROM ${enrollment} e WHERE e.id = ${lesson.enrollmentId} AND e.status = 'active')`,
						),
					),
			);
		}

		deleteStatements.push(
			db
				.update(classTable)
				.set({
					sessionsTotal: sql`(SELECT count(*) FROM class_session WHERE class_id = ${classId} AND org_id = ${ctx.orgId})`,
					schedulingMode: sql`CASE WHEN EXISTS (SELECT 1 FROM ${syllabus} WHERE ${syllabus.classId} = ${classId} AND ${syllabus.orgId} = ${ctx.orgId}) OR EXISTS (SELECT 1 FROM ${classSessionMeeting} WHERE ${classSessionMeeting.orgId} = ${ctx.orgId} AND ${classSessionMeeting.classId} = ${classId} AND ${classSessionMeeting.date} = ${dateISO} AND ${liveR2RecordingSql(nowMs)}) OR EXISTS (SELECT 1 FROM ${attendanceAbsenceShift} aas INNER JOIN ${lesson} l ON l.id = aas.makeup_lesson_id WHERE aas.org_id = ${ctx.orgId} AND l.org_id = ${ctx.orgId} AND l.class_id = ${classId} AND l.date = ${dateISO}) THEN NULL ELSE ${classTable.schedulingMode} END`,
				})
				.where(
					and(eq(classTable.orgId, ctx.orgId), eq(classTable.id, classId)),
				),
		);
		const meetingDeleteIdx = deleteStatements.length;
		deleteStatements.push(
			db
				.delete(classSessionMeeting)
				.where(
					and(
						eq(classSessionMeeting.orgId, ctx.orgId),
						eq(classSessionMeeting.classId, classId),
						eq(classSessionMeeting.date, dateISO),
						nonLiveR2RecordingSql(nowMs),
					),
				)
				.returning({
					zoomMeetingId: classSessionMeeting.zoomMeetingId,
					zoomAccountId: classSessionMeeting.zoomAccountId,
					recordingStorageKey: classSessionMeeting.recordingStorageKey,
				}),
		);

		const activeEnrollments = await db
			.select({ id: enrollment.id })
			.from(enrollment)
			.where(
				and(
					eq(enrollment.orgId, ctx.orgId),
					eq(enrollment.classId, classId),
					eq(enrollment.status, "active"),
				),
			);
		for (const enr of activeEnrollments) {
			deleteStatements.push(
				db
					.update(sessionPackage)
					.set({
						total: sql`(SELECT count(*) FROM ${lesson} WHERE ${lesson.orgId} = ${ctx.orgId} AND ${lesson.enrollmentId} = ${enr.id} AND ${lesson.status} != 'holiday' AND NOT (${lesson.status} = 'absent' AND ${lesson.attendance} = 'excused_shift'))`,
					})
					.where(
						and(
							eq(sessionPackage.orgId, ctx.orgId),
							eq(sessionPackage.enrollmentId, enr.id),
						),
					),
			);
		}

		let batchResults: unknown[];
		try {
			batchResults = await db.batch(deleteStatements);
		} catch (err) {
			const isConstraintErr =
				isRollbackableConstraintError(err) ||
				(err instanceof Error && isRollbackableConstraintError(err.cause));
			if (isConstraintErr) {
				if (await findClassCurriculum(db, classId, ctx.orgId)) {
					return c.json(
						{
							error: "cannot delete session from class with syllabus",
							reason: "class-has-syllabus",
						},
						409,
					);
				}
				const [afterMeeting] = await db
					.select({
						id: classSessionMeeting.id,
						recordingStorageKey: classSessionMeeting.recordingStorageKey,
						recordingExpiresAt: classSessionMeeting.recordingExpiresAt,
					})
					.from(classSessionMeeting)
					.where(
						and(
							eq(classSessionMeeting.orgId, ctx.orgId),
							eq(classSessionMeeting.classId, classId),
							eq(classSessionMeeting.date, dateISO),
						),
					)
					.limit(1);
				if (afterMeeting && hasLiveR2Recording(afterMeeting, now)) {
					return c.json(
						{
							error:
								"Buổi học đang có video recording lưu trên hệ thống nên không thể xóa buổi.",
							code: RECORDING_ERROR_CODES.LOCKED,
							reason: "recording-locked",
						},
						409,
					);
				}
			}
			throw err;
		}
		const deletedMeetings =
			(batchResults[meetingDeleteIdx] as
				| Array<{
						zoomMeetingId: string | null;
						zoomAccountId?: string | null;
						recordingStorageKey: string | null;
				  }>
				| undefined) ?? [];
		for (const deletedMeeting of deletedMeetings) {
			if (deletedMeeting.recordingStorageKey) {
				await deleteRecordingObjectBestEffort(
					deps.getRecordingStore?.(),
					deletedMeeting.recordingStorageKey,
					{
						classId,
						date: dateISO,
						reason: "session-delete",
					},
					deps.runInBackground,
				);
			}
			if (deletedMeeting.zoomMeetingId) {
				const meetingIdToDelete = deletedMeeting.zoomMeetingId;
				await runZoomSyncTask(deps, () =>
					deleteZoomMeetingBestEffort(zoomDepsFrom(deps), meetingIdToDelete, {
						classId,
						date: dateISO,
						zoomAccountId: deletedMeeting.zoomAccountId,
					}),
				);
			}
		}
		return c.json({ ok: true, deleted: true, date: dateISO });
	});

	async function occurrenceStatusAction(
		c: KernelContext,
		nextStatus: "completed" | "cancelled",
		classId: string,
		dateISO: string,
		orgId: string,
		db: Db,
		classStatus: string,
	): Promise<Response> {
		const counts = await bucketCounts(db, classId, dateISO, orgId);
		// Bucket trống vs settled-toàn-bộ phải phân biệt được (K5/R9).
		if (counts.total === 0) {
			return c.json(
				{ error: "occurrence not found", reason: "not-found" },
				404,
			);
		}
		if (nextStatus === "completed" && dateISO > vietnamTodayISO()) {
			return futureSession(c);
		}
		if (nextStatus === "cancelled") {
			const [lockedShift] = await db
				.select({ id: attendanceAbsenceShift.id })
				.from(attendanceAbsenceShift)
				.innerJoin(
					lesson,
					and(
						eq(attendanceAbsenceShift.makeupLessonId, lesson.id),
						eq(lesson.orgId, orgId),
					),
				)
				.where(
					and(
						eq(attendanceAbsenceShift.orgId, orgId),
						eq(lesson.classId, classId),
						eq(lesson.date, dateISO),
						eq(lesson.status, "upcoming"),
					),
				)
				.limit(1);
			if (lockedShift) {
				return c.json(
					{
						error:
							"Buổi bù do vắng dời buổi không thể hủy hoặc xóa trực tiếp — hãy đổi điểm danh ở buổi gốc.",
						reason: "absence-makeup-locked",
					},
					409,
				);
			}
		}
		// #454: chụp người nhận trước khi hủy ghi đè trạng thái bucket.
		const notifyStudentIds =
			nextStatus === "cancelled" && classStatus === "active"
				? await bucketStudentIds(db, classId, dateISO, orgId)
				: [];
		const requireActiveClass = nextStatus === "completed";
		const blockAbsenceMakeup = nextStatus === "cancelled";
		const now = deps.now ? deps.now() : new Date();
		const rows = await occurrenceUpdate(
			db,
			classId,
			dateISO,
			orgId,
			nextStatus === "completed"
				? { status: nextStatus, completedAt: now }
				: { status: nextStatus },
			true,
			requireActiveClass,
			blockAbsenceMakeup,
		);
		if (blockAbsenceMakeup && rows.length === 0) {
			const [lockedAfter] = await db
				.select({ id: attendanceAbsenceShift.id })
				.from(attendanceAbsenceShift)
				.innerJoin(
					lesson,
					and(
						eq(attendanceAbsenceShift.makeupLessonId, lesson.id),
						eq(lesson.orgId, orgId),
					),
				)
				.where(
					and(
						eq(attendanceAbsenceShift.orgId, orgId),
						eq(lesson.classId, classId),
						eq(lesson.date, dateISO),
						eq(lesson.status, "upcoming"),
					),
				)
				.limit(1);
			if (lockedAfter) {
				return c.json(
					{
						error:
							"Buổi bù do vắng dời buổi không thể hủy hoặc xóa trực tiếp — hãy đổi điểm danh ở buổi gốc.",
						reason: "absence-makeup-locked",
					},
					409,
				);
			}
		}
		if (requireActiveClass && rows.length === 0) {
			const clsAfter = await findClass(db, classId, orgId);
			if (!clsAfter) {
				return c.json({ error: "class not found", reason: "not-found" }, 404);
			}
			if (clsAfter.status !== "active") {
				return classPausedResponse(c);
			}
		}
		// #454: hủy buổi học là thay đổi lịch thật sự — chỉ phát khi có dòng
		// bị hủy (replay trên bucket đã hủy không phát lại; lớp tạm dừng không phát).
		if (
			nextStatus === "cancelled" &&
			rows.length > 0 &&
			classStatus === "active" &&
			(await findClass(db, classId, orgId))?.status === "active"
		) {
			await notify(
				orgId,
				scheduleChangedEvents({
					classId,
					date: dateISO,
					editedAtMs: Date.now(),
					studentIds: notifyStudentIds,
				}),
			);
		}
		if (nextStatus === "cancelled" && rows.length > 0) {
			await runZoomSyncTask(deps, () =>
				syncZoomOnSessionCancelOrDelete(zoomDepsFrom(deps), {
					orgId,
					classId,
					dateISO,
				}),
			);
		}
		if (nextStatus === "completed" && rows.length > 0) {
			await runFeedbackAutoTriggerHook(deps, {
				orgId,
				classId,
				completedEnrollmentIds: rows.map((r) => r.enrollmentId),
				now,
			});
		}
		// Skipped = bucket rows this action did NOT touch — i.e. the ones
		// already settled. Advisory number, not transactional truth (RT5).
		return c.json({
			updated: rows.length,
			skipped: Math.max(0, counts.total - rows.length),
		} satisfies OccurrenceMutationResponse);
	}

	kernel.post("/classes/:id/sessions/:date/check-in", async (c) => {
		const parsed = await parseOccurrenceContext(c);
		if (!parsed.ok) return parsed.response;
		const { ctx, db, classId, dateISO } = parsed;
		const body = await readBody(c, lessonActionSchema);
		if (!body.ok) return body.response;
		const cls = await findClass(db, classId, ctx.orgId);
		if (!cls) {
			return c.json({ error: "class not found", reason: "not-found" }, 404);
		}
		if (cls.status !== "active") {
			return classPausedResponse(c);
		}
		return occurrenceStatusAction(
			c,
			"completed",
			classId,
			dateISO,
			ctx.orgId,
			db,
			cls.status,
		);
	});

	kernel.post("/classes/:id/sessions/:date/cancel", async (c) => {
		const parsed = await parseOccurrenceContext(c);
		if (!parsed.ok) return parsed.response;
		const { ctx, db, classId, dateISO } = parsed;
		const body = await readBody(c, lessonActionSchema);
		if (!body.ok) return body.response;
		const cls = await findClass(db, classId, ctx.orgId);
		if (!cls) {
			return c.json({ error: "class not found", reason: "not-found" }, 404);
		}
		return occurrenceStatusAction(
			c,
			"cancelled",
			classId,
			dateISO,
			ctx.orgId,
			db,
			cls.status,
		);
	});

	kernel.put("/classes/:id/sessions/:date/attendance", async (c) => {
		const parsed = await parseOccurrenceContext(c);
		if (!parsed.ok) return parsed.response;
		const { ctx, db, classId, dateISO } = parsed;
		const body = await readBody(c, sessionAttendanceSaveSchema);
		if (!body.ok) return body.response;

		const scope = resolveReminderScope(ctx);
		if (scope.kind === "assigned" && !scope.classIds.includes(classId)) {
			return c.json({ error: "class not found", reason: "not-found" }, 404);
		}
		const cls = await findClass(db, classId, ctx.orgId);
		if (!cls) {
			return c.json({ error: "class not found", reason: "not-found" }, 404);
		}

		const now = deps.now ? deps.now() : new Date();
		const result = await applyAttendanceChanges({
			db,
			orgId: ctx.orgId,
			cls: {
				id: cls.id,
				status: cls.status,
				schedule: cls.schedule,
				schedulingMode: cls.schedulingMode,
			},
			dateISO,
			entries: body.data.entries,
			mode: "session",
			preserveExcusedShift: c.req.query("v") !== "2",
			now,
		});
		if (!result.ok) {
			return c.json(result.body, result.status);
		}
		await runFeedbackAutoTriggerHook(deps, {
			orgId: ctx.orgId,
			classId,
			completedEnrollmentIds: result.completedEnrollmentIds,
			revertedEnrollmentIds: result.revertedEnrollmentIds,
			now,
		});
		return c.json({
			updated: result.updated,
			recorded: true,
			makeupDatesByLessonId: result.makeupDatesByLessonId,
		});
	});

	kernel.put("/lessons/:id/attendance", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, singleLessonAttendanceSaveSchema);
		if (!body.ok) return body.response;

		const lessonId = c.req.param("id");
		const db = deps.getDb();
		const row = await findLessonAction(db, lessonId, ctx.orgId);
		if (!row) {
			return c.json({ error: "lesson not found" }, 404);
		}
		const scope = resolveReminderScope(ctx);
		if (scope.kind === "assigned" && !scope.classIds.includes(row.classId)) {
			return c.json({ error: "lesson not found" }, 404);
		}
		if (row.enrollmentClassId !== row.classId) {
			return c.json({ error: "lesson enrollment mismatch" }, 409);
		}
		if (row.enrollmentStatus === "removed") {
			return c.json(
				{
					error: "Học viên đã bị xóa khỏi lớp.",
					code: ENROLLMENT_ERROR_CODES.ALREADY_REMOVED,
				},
				409,
			);
		}
		if (row.status === "cancelled" || row.status === "holiday") {
			return c.json(
				{ error: "lesson cannot be attended", reason: "invalid-status" },
				409,
			);
		}
		if (row.date === null) {
			return c.json(
				{
					error: "Buổi học chưa có ngày cố định.",
					reason: "undated-lesson",
				},
				422,
			);
		}

		const now = deps.now ? deps.now() : new Date();
		const result = await applyAttendanceChanges({
			db,
			orgId: ctx.orgId,
			cls: {
				id: row.classId,
				status: row.classStatus,
				schedule: row.classSchedule,
				schedulingMode: row.classSchedulingMode,
			},
			dateISO: row.date,
			entries: [
				{
					lessonId,
					attendance: body.data.attendance,
					note: body.data.note ?? "",
				},
			],
			mode: "single",
			now,
		});
		if (!result.ok) {
			return c.json(result.body, result.status);
		}
		await runFeedbackAutoTriggerHook(deps, {
			orgId: ctx.orgId,
			classId: row.classId,
			completedEnrollmentIds: result.completedEnrollmentIds,
			revertedEnrollmentIds: result.revertedEnrollmentIds,
			now,
		});
		return c.json({
			updated: result.updated,
			recorded: true,
			makeupDate: result.makeupDatesByLessonId[lessonId] ?? null,
		});
	});

	/**
	 * PUT /api/classes/:id/students/:studentId/milestone-two
	 *
	 * Giáo viên mở (hoặc bỏ mở) chặng 2 cho một học viên chưa đóng quá nửa học
	 * phí. Gắn với enrollment: học viên rời lớp rồi ghi danh lại thì theo học
	 * phí như ban đầu.
	 */
	kernel.put("/classes/:id/students/:studentId/milestone-two", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (ctx.role !== undefined && !canManageClassSessions(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		const body = await readBody(c, milestoneTwoUnlockSchema);
		if (!body.ok) return body.response;
		const { unlocked } = body.data;
		const now = deps.now ? deps.now() : new Date();
		const updated = await deps
			.getDb()
			.update(enrollment)
			.set({
				milestoneTwoUnlockedAt: unlocked ? now : null,
				milestoneTwoUnlockedBy: unlocked ? ctx.userId : null,
			})
			.where(
				and(
					eq(enrollment.orgId, ctx.orgId),
					eq(enrollment.classId, c.req.param("id")),
					eq(enrollment.studentId, c.req.param("studentId")),
					eq(enrollment.status, "active"),
				),
			)
			.returning({ id: enrollment.id });
		if (updated.length === 0) {
			return c.json({ error: "enrollment not found" }, 404);
		}
		return c.json({ ok: true });
	});

	// Issue #60 — creation is non-idempotent, consistent with POST /api/syllabus-templates.
	kernel.post("/invoices", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, invoiceCreateSchema);
		if (!body.ok) return body.response;
		const input = body.data;
		const db = deps.getDb();

		// Both lookups are tenant-predicated so unknown and foreign ids stay
		// indistinguishable. The student re-check keeps the new row visible to
		// snapshot reads, which innerJoin student on the same org.
		const [enrollmentRow] = await db
			.select({
				studentId: enrollment.studentId,
				classId: enrollment.classId,
				status: enrollment.status,
				className: classTable.name,
				tuitionFee: classTable.tuitionFee,
			})
			.from(enrollment)
			.leftJoin(
				classTable,
				and(
					eq(classTable.id, enrollment.classId),
					eq(classTable.orgId, ctx.orgId),
				),
			)
			.where(
				and(
					eq(enrollment.id, input.enrollmentId),
					eq(enrollment.orgId, ctx.orgId),
				),
			);
		if (!enrollmentRow) {
			return c.json({ error: "enrollment not found" }, 404);
		}
		if (enrollmentRow.status === "removed") {
			return c.json(
				{
					error: "Học viên đã bị xóa khỏi lớp.",
					code: ENROLLMENT_ERROR_CODES.ALREADY_REMOVED,
				},
				409,
			);
		}
		if (enrollmentRow.status !== "active") {
			return c.json({ error: "Học viên chưa đồng ý tham gia lớp" }, 409);
		}
		const [enrolledStudent] = await db
			.select({ id: student.id, name: student.name })
			.from(student)
			.where(
				and(
					eq(student.id, enrollmentRow.studentId),
					eq(student.orgId, ctx.orgId),
				),
			);
		if (!enrolledStudent) {
			return c.json({ error: "enrollment not found" }, 404);
		}

		// Regex alone accepts 2026-02-30; roundtrip-guard against the real calendar.
		const due = parseStartDateStrict(input.due);
		if (!due) return c.json({ error: "invalid body" }, 400);

		// Số tiền của từng lần do máy chủ quyết định. Học phí vừa đổi mà form còn
		// giữ số cũ thì từ chối, để không lập hóa đơn sai số tiền đã hiện ra.
		if (input.installment !== undefined) {
			const fee = enrollmentRow.tuitionFee ?? 0;
			if (fee <= 0) {
				return c.json(
					{ error: "Lớp chưa đặt học phí. Hãy nhập số tiền hóa đơn." },
					409,
				);
			}
			if (splitTuitionFee(fee)[input.installment] !== input.amount) {
				return c.json(
					{ error: "Học phí của lớp đã thay đổi. Hãy tải lại trang." },
					409,
				);
			}
		}

		const invoiceId = crypto.randomUUID();
		const paymentCode = generatePaymentCode();
		const payToken = generatePayToken();
		await db.insert(invoice).values({
			id: invoiceId,
			orgId: ctx.orgId,
			studentId: enrollmentRow.studentId,
			enrollmentId: input.enrollmentId,
			amount: input.amount,
			...(input.installment !== undefined
				? { type: installmentInvoiceType(input.installment) }
				: {}),
			due,
			note: input.note,
			// #320: every new invoice gets its transfer code + public pay token.
			paymentCode,
			payToken,
		});
		let orgName = "";
		let payment: ReturnType<typeof buildEmailPaymentInfo> = null;
		try {
			const [[orgRow], [bankLink]] = await Promise.all([
				db
					.select({ name: organization.name })
					.from(organization)
					.where(eq(organization.id, ctx.orgId))
					.limit(1),
				db
					.select()
					.from(orgBankLink)
					.where(eq(orgBankLink.orgId, ctx.orgId))
					.limit(1),
			]);
			orgName = orgRow?.name ?? "";
			payment = buildEmailPaymentInfo(
				{
					amount: input.amount,
					paidAmount: 0,
					status: "unpaid",
					paymentCode,
				},
				bankLink,
			);
		} catch (error) {
			console.error(
				"[invoices] failed to load payment email context:",
				error instanceof Error ? error.message : String(error),
			);
		}
		const coverage = input.installment
			? await createInstallmentCoverageLoader(db, ctx.orgId)(
					enrollmentRow.classId,
					input.installment,
				)
			: null;
		await notify(ctx.orgId, [
			invoiceIssuedEvent({
				id: invoiceId,
				studentId: enrollmentRow.studentId,
				amount: input.amount,
				due,
				studentName: enrolledStudent.name,
				className: enrollmentRow.className ?? undefined,
				installment: input.installment,
				coverage,
				note: input.note,
				orgName,
				payToken,
				payment,
				studentOrigin: deps.studentOrigin,
				appOrigin: deps.appOrigin,
			}),
		]);
		return c.json({ id: invoiceId } satisfies CreatedResponse, 201);
	});

	kernel.post("/invoices/:id/mark-paid", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, invoiceMarkPaidSchema);
		if (!body.ok) return body.response;

		// Paid replay intentionally overwrites the method (compatibility lock).
		// The tenant predicate makes unknown and foreign ids indistinguishable.
		const db = deps.getDb();
		const ownInvoice = and(
			eq(invoice.id, c.req.param("id")),
			eq(invoice.orgId, ctx.orgId),
		);
		const [updatedInvoice] = await db
			.update(invoice)
			.set({ status: "paid", method: body.data.method })
			.where(and(ownInvoice, not(hasUnverifiedMerge(ctx.orgId))))
			.returning({ id: invoice.id });
		if (updatedInvoice) return c.json({ ok: true });

		const [refused] = await db
			.select({ id: invoice.id })
			.from(invoice)
			.where(ownInvoice)
			.limit(1);
		return refused
			? c.json(ORG_MERGE_UNVERIFIED_ERROR, 409)
			: c.json({ error: "invoice not found" }, 404);
	});

	// #450: manual tuition receipt (partial or full) recorded from the debts
	// screen. One matched `payment_transaction` row (provider "manual") plus
	// recompute in a single atomic batch — same ledger source of truth as the
	// QR flow. Idempotent on the dialog's clientRequestId; the overpay /
	// already-paid guards live inside the INSERT…SELECT.
	kernel.post("/invoices/:id/payments", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, invoicePaymentCreateSchema);
		if (!body.ok) return body.response;
		const db = deps.getDb();
		const invoiceId = c.req.param("id");
		const [inv] = await db
			.select({ id: invoice.id })
			.from(invoice)
			.where(and(eq(invoice.id, invoiceId), eq(invoice.orgId, ctx.orgId)));
		// Tenant predicate makes unknown and foreign ids indistinguishable.
		if (!inv) return c.json({ error: "invoice not found" }, 404);
		const outcome = await recordManualPayment(db, {
			orgId: ctx.orgId,
			invoiceId,
			userId: ctx.userId,
			clientRequestId: body.data.clientRequestId,
			amount: body.data.amount,
			method: body.data.method,
			note: body.data.note,
		});
		switch (outcome.kind) {
			case "created":
				return c.json(
					{
						id: outcome.id,
						paidAmount: outcome.paidAmount,
						remaining: outcome.remaining,
						status: outcome.status,
					},
					201,
				);
			case "replayed":
				return c.json({
					id: outcome.id,
					paidAmount: outcome.paidAmount,
					remaining: outcome.remaining,
					status: outcome.status,
				});
			case "key-conflict":
				return c.json({ error: "client-request-id-conflict" }, 409);
			case "settled":
				return c.json({ error: "invoice-settled" }, 422);
			case "exceeds":
				return c.json(
					{
						error: "amount-exceeds-debt",
						remaining: outcome.remaining,
					},
					422,
				);
		}
	});

	// #320: rotate the public pay token (old links die — the modal confirms).
	kernel.post("/invoices/:id/rotate-pay-token", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const db = deps.getDb();
		const [updated] = await db
			.update(invoice)
			.set({ payToken: generatePayToken() })
			.where(
				and(eq(invoice.id, c.req.param("id")), eq(invoice.orgId, ctx.orgId)),
			)
			.returning({ payToken: invoice.payToken });
		if (!updated) return c.json({ error: "invoice not found" }, 404);
		return c.json({ payToken: updated.payToken });
	});

	// #320: transfer instructions for one invoice (teacher view, org-scoped).
	kernel.get("/invoices/:id/payment", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const db = deps.getDb();
		const row = await ensurePaymentRefs(db, c.req.param("id"), ctx.orgId);
		if (!row) return c.json({ error: "invoice not found" }, 404);
		const instructions = await loadPaymentInstructions({ db, invoice: row });
		return c.json({ ...instructions, payToken: row.payToken });
	});

	// #345: matched bank transactions for one invoice (teacher detail page,
	// org-scoped; raw/provider payloads stay server-side per #320 retention).
	kernel.get("/invoices/:id/transactions", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const db = deps.getDb();
		const invoiceId = c.req.param("id");
		const [inv] = await db
			.select({ id: invoice.id })
			.from(invoice)
			.where(and(eq(invoice.id, invoiceId), eq(invoice.orgId, ctx.orgId)));
		if (!inv) return c.json({ error: "invoice not found" }, 404);
		const rows = await db
			.select()
			.from(paymentTransaction)
			.where(
				and(
					eq(paymentTransaction.orgId, ctx.orgId),
					eq(paymentTransaction.invoiceId, invoiceId),
					eq(paymentTransaction.matchStatus, "matched"),
				),
			)
			.orderBy(desc(paymentTransaction.createdAt), desc(paymentTransaction.id))
			.limit(100);
		return c.json(
			rows.map((tx) => ({
				id: tx.id,
				amount: tx.amount,
				content: tx.content,
				referenceCode: tx.referenceCode,
				transactionDate: tx.transactionDate,
				createdAt: tx.createdAt.toISOString(),
				// Display label only — the provider enum stays server-side
				// (display-fields-only DTO, #345 invariant).
				method:
					tx.provider === "manual"
						? (INVOICE_PAYMENT_METHOD_LABEL[
								tx.method as InvoicePaymentMethod
							] ?? "")
						: "",
			})) satisfies InvoiceTransactionItem[],
		);
	});

	// TOS-18 (#452): dòng thời gian hóa đơn & giao dịch theo học viên trên Sổ
	// công nợ (/debts). Gắn requireFinanceRole tường minh (route dưới /students/*
	// không thuộc prefix /invoices*); không trả raw/provider/content gốc của
	// bank-hub để giữ PII retention (#320).
	kernel.get(
		"/students/:id/billing-timeline",
		requireFinanceRole,
		async (c) => {
			const ctx = c.get("kernelCtx");
			if (!ctx) return unauthorized(c);
			const db = deps.getDb();
			const studentId = c.req.param("id") ?? "";
			const [stu] = await db
				.select({ id: student.id })
				.from(student)
				.where(and(eq(student.id, studentId), eq(student.orgId, ctx.orgId)));
			if (!stu) return c.json({ error: "student not found" }, 404);

			const [invoiceRows, txRows] = await Promise.all([
				db
					.select({
						id: invoice.id,
						type: invoice.type,
						amount: invoice.amount,
						due: invoice.due,
						status: invoice.status,
						createdAt: invoice.createdAt,
					})
					.from(invoice)
					.where(
						and(eq(invoice.orgId, ctx.orgId), eq(invoice.studentId, studentId)),
					)
					.orderBy(desc(invoice.createdAt), desc(invoice.id))
					.limit(200),
				db
					.select({
						id: paymentTransaction.id,
						invoiceId: paymentTransaction.invoiceId,
						amount: paymentTransaction.amount,
						provider: paymentTransaction.provider,
						method: paymentTransaction.method,
						content: paymentTransaction.content,
						createdAt: paymentTransaction.createdAt,
					})
					.from(paymentTransaction)
					.innerJoin(invoice, eq(paymentTransaction.invoiceId, invoice.id))
					.where(
						and(
							eq(paymentTransaction.orgId, ctx.orgId),
							eq(paymentTransaction.matchStatus, "matched"),
							eq(invoice.orgId, ctx.orgId),
							eq(invoice.studentId, studentId),
						),
					)
					.orderBy(
						desc(paymentTransaction.createdAt),
						desc(paymentTransaction.id),
					)
					.limit(200),
			]);

			const fmtCode = (id: string) => `INV-${id.slice(-8).toUpperCase()}`;
			const entries: Array<{
				event: BillingTimelineEvent;
				ts: number;
				tieKey: string;
			}> = [];

			for (const inv of invoiceRows) {
				entries.push({
					ts: inv.createdAt.getTime(),
					tieKey: inv.id,
					event: {
						kind: "invoice_issued",
						at: inv.createdAt.toISOString(),
						invoiceId: inv.id,
						code: fmtCode(inv.id),
						type: inv.type.trim() || "Khác",
						amount: inv.amount,
						due: inv.due,
						status: inv.status === "paid" ? "paid" : "unpaid",
					},
				});
			}

			for (const tx of txRows) {
				const invId = tx.invoiceId ?? "";
				const isManual = tx.provider === "manual";
				entries.push({
					ts: tx.createdAt.getTime(),
					tieKey: tx.id,
					event: {
						kind: "payment",
						id: tx.id,
						at: tx.createdAt.toISOString(),
						invoiceId: invId,
						code: fmtCode(invId),
						amount: tx.amount,
						source: isManual ? "manual" : "bank_hub",
						method: isManual
							? (INVOICE_PAYMENT_METHOD_LABEL[
									tx.method as InvoicePaymentMethod
								] ?? "Khác")
							: "",
						note: isManual ? tx.content : "",
					},
				});
			}

			entries.sort((a, b) => {
				if (b.ts !== a.ts) return b.ts - a.ts;
				if (a.event.kind !== b.event.kind) {
					return a.event.kind === "payment" ? -1 : 1;
				}
				return b.tieKey.localeCompare(a.tieKey);
			});

			return c.json({
				events: entries.map((e) => e.event),
			} satisfies BillingTimelineResponse);
		},
	);

	// #748: xem, chấm, AI-retry và stream audio Speaking bài test đầu vào từ hồ sơ học viên.
	kernel.get("/students/:id/placement-submission", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canGradeStudentPlacement(ctx.role)) {
			return c.json(
				{ error: "placement-forbidden", code: "placement-forbidden" },
				403,
			);
		}
		const loaded = await loadOwnedStudentAndPlacementSubmission(
			deps.getDb(),
			ctx.orgId,
			c.req.param("id") ?? "",
		);
		if (!loaded) {
			return c.json(
				{ error: "STUDENT_NOT_FOUND", code: "STUDENT_NOT_FOUND" },
				404,
			);
		}
		if (!loaded.sub) {
			return c.json(
				{
					error: "PLACEMENT_SUBMISSION_NOT_FOUND",
					code: "PLACEMENT_SUBMISSION_NOT_FOUND",
				},
				404,
			);
		}
		return getPlacementSubmissionDetailResponse(
			c,
			deps,
			{ kind: "student", row: loaded.studentRow },
			loaded.sub,
		);
	});

	kernel.get("/students/:id/placement-submission/media", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canGradeStudentPlacement(ctx.role)) {
			return c.json(
				{ error: "placement-forbidden", code: "placement-forbidden" },
				403,
			);
		}
		const loaded = await loadOwnedStudentAndPlacementSubmission(
			deps.getDb(),
			ctx.orgId,
			c.req.param("id") ?? "",
		);
		if (!loaded) {
			return c.json(
				{ error: "STUDENT_NOT_FOUND", code: "STUDENT_NOT_FOUND" },
				404,
			);
		}
		if (!loaded.sub) {
			return c.json(
				{
					error: "PLACEMENT_SUBMISSION_NOT_FOUND",
					code: "PLACEMENT_SUBMISSION_NOT_FOUND",
				},
				404,
			);
		}
		return getPlacementSubmissionMediaResponse(c, deps, loaded.sub);
	});

	kernel.post("/students/:id/placement-submission/ai-retry", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canGradeStudentPlacement(ctx.role)) {
			return c.json(
				{ error: "placement-forbidden", code: "placement-forbidden" },
				403,
			);
		}
		const loaded = await loadOwnedStudentAndPlacementSubmission(
			deps.getDb(),
			ctx.orgId,
			c.req.param("id") ?? "",
		);
		if (!loaded) {
			return c.json(
				{ error: "STUDENT_NOT_FOUND", code: "STUDENT_NOT_FOUND" },
				404,
			);
		}
		if (!loaded.sub) {
			return c.json(
				{
					error: "PLACEMENT_SUBMISSION_NOT_FOUND",
					code: "PLACEMENT_SUBMISSION_NOT_FOUND",
				},
				404,
			);
		}
		return retryPlacementSubmissionAiResponse(
			c,
			deps,
			{ kind: "student", row: loaded.studentRow },
			loaded.sub,
		);
	});

	kernel.post(
		"/students/:id/placement-submission/suggest-comment",
		async (c) => {
			const ctx = c.get("kernelCtx");
			if (!ctx) return unauthorized(c);
			if (!canGradeStudentPlacement(ctx.role)) {
				return c.json(
					{ error: "placement-forbidden", code: "placement-forbidden" },
					403,
				);
			}
			const body = await readBody(c, placementCommentSuggestInputSchema);
			if (!body.ok) return body.response;

			const loaded = await loadOwnedStudentAndPlacementSubmission(
				deps.getDb(),
				ctx.orgId,
				c.req.param("id") ?? "",
			);
			if (!loaded) {
				return c.json(
					{ error: "STUDENT_NOT_FOUND", code: "STUDENT_NOT_FOUND" },
					404,
				);
			}
			if (!loaded.sub) {
				return c.json(
					{
						error: "PLACEMENT_SUBMISSION_NOT_FOUND",
						code: "PLACEMENT_SUBMISSION_NOT_FOUND",
					},
					404,
				);
			}

			return suggestPlacementCommentResponse(
				c,
				{
					getCommentSuggester: deps.getCommentSuggester,
					commentSuggestionRateLimiter,
				},
				{
					userId: ctx.userId,
					sub: loaded.sub,
					input: body.data,
				},
			);
		},
	);

	kernel.patch("/students/:id/placement-submission/draft", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canGradeStudentPlacement(ctx.role)) {
			return c.json(
				{ error: "placement-forbidden", code: "placement-forbidden" },
				403,
			);
		}
		const body = await readBody(c, placementSubmissionDraftPatchSchema);
		if (!body.ok) return body.response;

		const loaded = await loadOwnedStudentAndPlacementSubmission(
			deps.getDb(),
			ctx.orgId,
			c.req.param("id") ?? "",
		);
		if (!loaded) {
			return c.json(
				{ error: "STUDENT_NOT_FOUND", code: "STUDENT_NOT_FOUND" },
				404,
			);
		}
		if (!loaded.sub) {
			return c.json(
				{
					error: "PLACEMENT_SUBMISSION_NOT_FOUND",
					code: "PLACEMENT_SUBMISSION_NOT_FOUND",
				},
				404,
			);
		}
		return savePlacementSubmissionDraftResponse(
			c,
			deps,
			ctx,
			loaded.sub,
			body.data,
		);
	});

	kernel.patch("/students/:id/placement-submission", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		if (!canGradeStudentPlacement(ctx.role)) {
			return c.json(
				{ error: "placement-forbidden", code: "placement-forbidden" },
				403,
			);
		}
		const body = await readBody(c, placementTeacherGradeSchema);
		if (!body.ok) return body.response;

		const loaded = await loadOwnedStudentAndPlacementSubmission(
			deps.getDb(),
			ctx.orgId,
			c.req.param("id") ?? "",
		);
		if (!loaded) {
			return c.json(
				{ error: "STUDENT_NOT_FOUND", code: "STUDENT_NOT_FOUND" },
				404,
			);
		}
		if (!loaded.sub) {
			return c.json(
				{
					error: "PLACEMENT_SUBMISSION_NOT_FOUND",
					code: "PLACEMENT_SUBMISSION_NOT_FOUND",
				},
				404,
			);
		}
		return gradePlacementSubmissionResponse(
			c,
			deps,
			ctx,
			{ kind: "student", row: loaded.studentRow },
			loaded.sub,
			body.data,
		);
	});

	// TOS-18 (#452): gửi nhắc học phí hàng loạt cho học viên đang nợ qua hàng
	// đợi thông báo Email + In-app của TOS-21 (#454). Gọi trực tiếp
	// enqueueNotifications + deliverNotifications để trả đúng { queued, skipped }
	// theo đơn vị hóa đơn còn nợ và không nuốt lỗi DB.
	kernel.post("/debt-reminders", requireFinanceRole, async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return unauthorized(c);
		const body = await readBody(c, debtReminderCreateSchema);
		if (!body.ok) return body.response;

		const db = deps.getDb();
		const { studentIds, classId } = body.data;
		let orgName = "";
		let bankLink: typeof orgBankLink.$inferSelect | undefined;
		try {
			const [[orgRow], [linkRow]] = await Promise.all([
				db
					.select({ name: organization.name })
					.from(organization)
					.where(eq(organization.id, ctx.orgId))
					.limit(1),
				db
					.select()
					.from(orgBankLink)
					.where(eq(orgBankLink.orgId, ctx.orgId))
					.limit(1),
			]);
			orgName = orgRow?.name ?? "";
			bankLink = linkRow;
		} catch (error) {
			console.error(
				"[debt-reminders] failed to load payment email context:",
				error instanceof Error ? error.message : String(error),
			);
		}
		const D1_CHUNK = 50;
		const openInvoices: Array<{
			id: string;
			studentId: string;
			amount: number;
			paidAmount: number;
			due: string;
			note: string;
			paymentCode: string | null;
			payToken: string | null;
			type: string;
			studentName: string;
			classId: string | null;
			enrollmentStatus: string | null;
			className: string | null;
		}> = [];

		for (let i = 0; i < studentIds.length; i += D1_CHUNK) {
			const chunk = studentIds.slice(i, i + D1_CHUNK);
			const baseWhere = and(
				eq(invoice.orgId, ctx.orgId),
				inArray(invoice.studentId, chunk),
				ne(invoice.status, "paid"),
				sql`${invoice.paidAmount} < ${invoice.amount}`,
			);
			const selectFields = {
				id: invoice.id,
				studentId: invoice.studentId,
				amount: invoice.amount,
				paidAmount: invoice.paidAmount,
				due: invoice.due,
				note: invoice.note,
				paymentCode: invoice.paymentCode,
				payToken: invoice.payToken,
				type: invoice.type,
				studentName: student.name,
				classId: enrollment.classId,
				enrollmentStatus: enrollment.status,
				className: classTable.name,
			};
			const rows = classId
				? await db
						.select(selectFields)
						.from(invoice)
						.innerJoin(
							enrollment,
							and(
								eq(enrollment.id, invoice.enrollmentId),
								eq(enrollment.orgId, ctx.orgId),
								eq(enrollment.classId, classId),
							),
						)
						.innerJoin(
							student,
							and(
								eq(student.id, invoice.studentId),
								eq(student.orgId, ctx.orgId),
							),
						)
						.leftJoin(
							classTable,
							and(
								eq(classTable.id, enrollment.classId),
								eq(classTable.orgId, ctx.orgId),
							),
						)
						.where(baseWhere)
				: await db
						.select(selectFields)
						.from(invoice)
						.innerJoin(
							student,
							and(
								eq(student.id, invoice.studentId),
								eq(student.orgId, ctx.orgId),
							),
						)
						.leftJoin(
							enrollment,
							and(
								eq(enrollment.id, invoice.enrollmentId),
								eq(enrollment.orgId, ctx.orgId),
							),
						)
						.leftJoin(
							classTable,
							and(
								eq(classTable.id, enrollment.classId),
								eq(classTable.orgId, ctx.orgId),
							),
						)
						.where(baseWhere);
			openInvoices.push(...rows);
		}

		const vnToday = vietnamTodayISO(deps.now?.());
		const loadCoverage = createInstallmentCoverageLoader(db, ctx.orgId);
		const coverages = await Promise.all(
			openInvoices.map((inv) => {
				const installment = installmentOfInvoiceType(inv.type);
				// Học viên đã rời lớp vẫn còn nợ nhưng không còn được học các buổi đó.
				return installment && inv.classId && inv.enrollmentStatus === "active"
					? loadCoverage(inv.classId, installment)
					: null;
			}),
		);
		const events = openInvoices.map((inv, index) => {
			const amountDue = inv.amount - Math.min(inv.paidAmount, inv.amount);
			const payment = buildEmailPaymentInfo(
				{
					amount: inv.amount,
					paidAmount: inv.paidAmount,
					status: "unpaid",
					paymentCode: inv.paymentCode,
				},
				bankLink,
			);
			return tuitionReminderEvent(
				{
					id: inv.id,
					studentId: inv.studentId,
					amount: amountDue,
					totalAmount: inv.amount,
					paidAmount: inv.paidAmount,
					due: inv.due,
					studentName: inv.studentName,
					className: inv.className ?? undefined,
					installment: installmentOfInvoiceType(inv.type),
					coverage: coverages[index],
					note: inv.note,
					orgName,
					payToken: inv.payToken,
					payment,
					studentOrigin: deps.studentOrigin,
					appOrigin: deps.appOrigin,
				},
				vnToday,
			);
		});

		const notifDeps = notificationDepsFrom(deps);
		const { createdIds, queuedEmailIds } = await enqueueNotifications(
			notifDeps.db,
			ctx.orgId,
			events,
		);
		if (queuedEmailIds.length > 0) {
			const sendIntervalMs = resolveNotificationSendIntervalMs(notifDeps);
			const deliverOptions: {
				retryDelaysMs?: number[];
				sendIntervalMs?: number;
				expectedEpochById: Map<string, number>;
			} = {
				expectedEpochById: new Map(queuedEmailIds.map((id) => [id, 0])),
			};
			if (notifDeps.retryDelaysMs) {
				deliverOptions.retryDelaysMs = notifDeps.retryDelaysMs;
			}
			if (sendIntervalMs > 0) {
				deliverOptions.sendIntervalMs = sendIntervalMs;
			}
			const delivery = deliverNotifications(
				notifDeps.db,
				notifDeps.mailer,
				queuedEmailIds,
				notifDeps.studentOrigin,
				deliverOptions,
			);
			if (notifDeps.runInBackground) {
				notifDeps.runInBackground(
					delivery.catch((error) => {
						const message =
							error instanceof Error ? error.message : String(error);
						console.error(
							"[debt-reminders] background deliver failed:",
							sanitizeDeliveryError(message).rawError,
						);
					}),
				);
			} else {
				await delivery;
			}
		}

		return c.json({
			queued: createdIds.length,
			skipped: events.length - createdIds.length,
		} satisfies DebtReminderResponse);
	});

	// Mounted after the Origin/content-type middleware above, so the
	// sub-router's POSTs are CSRF-guarded exactly like the kernel writes.
	kernel.route("/", syllabusRoutes(deps));
	kernel.route("/", studyPackRoutes(deps));
	kernel.route("/", materialRoutes(deps));
	kernel.route("/assignments", assignmentRoutes(deps));
	// Đưa nội dung riêng của giáo viên đứng lớp vào kho chung — /api/content-bank.
	kernel.route("/content-bank", contentBankRoutes(deps));
	// Chủ trung tâm: phân công giáo viên đứng lớp và khảo sát học viên.
	kernel.route("/", classTeacherRoutes(deps));
	kernel.route("/center-feedback", centerFeedbackRoutes(deps));
	kernel.route("/mcp-tokens", mcpTokenRoutes(deps));
	kernel.route("/reports", reportRoutes(deps));
	kernel.route("/notifs", notifRoutes(deps));
	kernel.route("/comment-bank", commentBankRoutes(deps));
	kernel.route("/bank-link", bankLinkRoutes(deps));
	kernel.route("/payment-transactions", paymentTransactionRoutes(deps));
	kernel.route(
		"/grading",
		gradingRoutes(deps, {
			commentSuggestionRateLimiter,
			speakingAnalysisRateLimiter,
		}),
	);
	// #454 phase 5: log thông báo cho teacher — GET /api/notification-logs.
	kernel.route("/notification-logs", notificationLogRoutes(deps));
	// #1193: inbox thông báo nộp bài cho giáo viên — GET /api/teacher-notifications.
	kernel.route("/teacher-notifications", teacherNotificationRoutes(deps));
	// #506 phase 3: quản lý lead đăng ký — GET/PATCH /api/leads.
	kernel.route("/leads", leadRoutes(deps, { commentSuggestionRateLimiter }));
	// Danh mục khóa học master data 2 cấp — /api/courses.
	kernel.route("/courses", courseRoutes(deps));
	// Ngân hàng mẫu tin nhắn theo tổ chức — /api/message-templates.
	kernel.route("/message-templates", messageTemplateRoutes(deps));
	// #515 phase 2: soạn và phát hành bộ đề kiểm tra đầu vào — /api/placement-test.
	kernel.route("/placement-test", placementTestRoutes(deps));
	// TOS-6 (#439): bộ đếm 3 thẻ "Việc cần làm hôm nay" — GET /api/dashboard/reminders.
	kernel.route("/dashboard", dashboardReminderRoutes(deps));
	// Thống kê dạng bài học viên làm đúng/sai — GET /api/analytics/question-types.
	kernel.route("/analytics", questionTypeStatsRoutes(deps));
	// Báo cáo học tập hằng tuần gửi email giáo viên — /api/weekly-reports/*.
	kernel.route("/weekly-reports", weeklyReportRoutes(deps));
	// TOS-7 (#440): danh sách ca điểm danh theo ngày — GET /api/attendance/daily.
	kernel.route("/attendance", dailyAttendanceRoutes(deps));
	kernel.route("/holidays", holidayRoutes(deps));
	// TOS-14 (#447): sự kiện vận hành ngoài lịch lớp — POST/DELETE /api/events.
	kernel.route("/events", eventRoutes(deps));
	// #359: duy nhất /api/kernel/vocab/* — web kernelCommand gọi đúng path này;
	// mount /vocab trùng (/api/vocab/*) đã bỏ để không mở surface thừa.
	kernel.route("/kernel/vocab", vocabTeacherRoutes(deps));
	// #361: catalog thư viện từ vựng read-global cho mọi org đã đăng nhập (vẫn 401 khi chưa đăng nhập),
	// POST /clone kiểm tra org-guard trên classId.
	kernel.route("/kernel/vocab-library", vocabLibraryRoutes(deps));

	return kernel;
}
