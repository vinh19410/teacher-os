import { z } from "zod";
import {
	AT_RISK_ERROR_RATE_PCT,
	AT_RISK_URGENT_ERROR_RATE_PCT,
	MIN_RELIABLE_QUESTIONS,
	type QuestionTypePriority,
	type QuestionTypeStatsSkill,
} from "./question-type-stats-contracts";
import { addDaysISO, mondayOfISO, vietnamDateKeyOf } from "./vietnam-date";

export const WEEKLY_REPORT_MANUAL_COOLDOWN_MS = 60_000;
export const MAX_WEEKLY_ATTEMPTS_SCAN = 500;
export const GMAIL_CLIP_TARGET_HTML_BYTES = 80_000;
export const GMAIL_CLIP_HARD_CEILING_BYTES = 92_000;
export const COMPACT_STUDENT_THRESHOLD = 40;
export const WEEKLY_REPORT_SEND_INTERVAL_MS = 550;
export const WEEKLY_REPORT_CRON_BUDGET_MS = 25_000;
export const WEEKLY_REPORT_STUCK_RUNNING_MS = 15 * 60_000;
export const WEEKLY_REPORT_MAX_MANUAL_RETRIES = 5;
export const WEEKLY_REPORT_MAX_RETRY_AGE_DAYS = 30;
export const WEEKLY_REPORT_RUNS_PAGE_SIZE = 20;
export const WEEKLY_REPORT_CRON_TOLERANCE_MINUTES = 30;
export const WEEKLY_REPORT_SYNC_BATCH_THRESHOLD = 3;
export const WEEKLY_REPORT_TOP_WEAKEST_TYPES_MAX = 3;
export const WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX = 6;
export const WEEKLY_REPORT_EMAIL_TOP_WEAKEST_TYPES_MAX = 5;
export const WEEKLY_REPORT_DEFAULT_SEND_HOUR_VN = 18;
export const WEEKLY_REPORT_DEFAULT_SEND_MINUTE_VN = 0;
export const WEEKLY_REPORT_SLOT_MINUTES = [0, 10, 20, 30, 40, 50] as const;
export type WeeklyReportSlotMinute =
	(typeof WEEKLY_REPORT_SLOT_MINUTES)[number];

/** V1 chỉ hỗ trợ duy nhất chế độ `digest` (R-02). */
export const WEEKLY_REPORT_DELIVERY_MODES = ["digest"] as const;
export type WeeklyReportDeliveryMode =
	(typeof WEEKLY_REPORT_DELIVERY_MODES)[number];

export const WEEKLY_REPORT_TRIGGER_SOURCES = ["cron", "manual"] as const;
export type WeeklyReportTriggerSource =
	(typeof WEEKLY_REPORT_TRIGGER_SOURCES)[number];

export const WEEKLY_REPORT_RUN_STATUSES = [
	"running",
	"sent",
	"partial_failed",
	"failed",
	"skipped",
] as const;
export type WeeklyReportRunStatus = (typeof WEEKLY_REPORT_RUN_STATUSES)[number];

export const WEEKLY_REPORT_STUDENT_GROUPS = [
	"attention",
	"stable",
	"inactive",
] as const;
export type WeeklyReportStudentGroup =
	(typeof WEEKLY_REPORT_STUDENT_GROUPS)[number];

export const WEEKLY_REPORT_ATTENTION_SEVERITIES = ["urgent", "watch"] as const;
export type WeeklyReportAttentionSeverity =
	(typeof WEEKLY_REPORT_ATTENTION_SEVERITIES)[number];

export const WEEKLY_REPORT_ATTENTION_REASON_CODES = [
	"unexcused_absence",
	"overdue_assignments",
	"low_accuracy",
	"high_absence",
	"frequent_late",
] as const;
export type WeeklyReportAttentionReasonCode =
	(typeof WEEKLY_REPORT_ATTENTION_REASON_CODES)[number];

export const WEEKLY_REPORT_ERROR_CODES = {
	RECIPIENT_REQUIRED: "WEEKLY_REPORT_RECIPIENT_REQUIRED",
	SEND_COOLDOWN: "WEEKLY_REPORT_SEND_COOLDOWN",
	SEND_IN_PROGRESS: "WEEKLY_REPORT_SEND_IN_PROGRESS",
	NO_ACTIVE_STUDENTS: "WEEKLY_REPORT_NO_ACTIVE_STUDENTS",
	MAILER_UNAVAILABLE: "WEEKLY_REPORT_MAILER_UNAVAILABLE",
	RUN_NOT_RETRYABLE: "WEEKLY_REPORT_RUN_NOT_RETRYABLE",
	RUN_IN_PROGRESS: "WEEKLY_REPORT_RUN_IN_PROGRESS",
	RETRY_LIMIT_REACHED: "WEEKLY_REPORT_RETRY_LIMIT_REACHED",
	INVALID_WEEK_RANGE: "WEEKLY_REPORT_INVALID_WEEK_RANGE",
} as const;

export type WeeklyReportErrorCode =
	(typeof WEEKLY_REPORT_ERROR_CODES)[keyof typeof WEEKLY_REPORT_ERROR_CODES];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Kiểm tra ký tự điều khiển C0/DEL/C1 và BiDi override (dùng trước khi trim). */
export function hasUnsafeEmailControlChars(value: string): boolean {
	for (let i = 0; i < value.length; i += 1) {
		const code = value.charCodeAt(i);
		if (
			code <= 0x1f ||
			code === 0x7f ||
			(code >= 0x80 && code <= 0x9f) ||
			(code >= 0x202a && code <= 0x202e) ||
			(code >= 0x2066 && code <= 0x2069)
		) {
			return true;
		}
	}
	return false;
}

export const weeklyReportSlotMinuteSchema = z.union([
	z.literal(0),
	z.literal(10),
	z.literal(20),
	z.literal(30),
	z.literal(40),
	z.literal(50),
]);

export const weeklyReportDeliveryModeSchema = z
	.literal("digest")
	.default("digest");

export const weeklyReportEmailSchema = z
	.string()
	.refine((v) => !hasUnsafeEmailControlChars(v), {
		message: "Email chứa ký tự điều khiển không hợp lệ",
	})
	.transform((v) => v.trim().toLowerCase())
	.refine((v) => v.length > 0 && v.length <= 254, {
		message: "Email phải có từ 1 đến 254 ký tự",
	})
	.refine((v) => !/\s/.test(v) && SIMPLE_EMAIL_RE.test(v), {
		message: "Địa chỉ email không hợp lệ",
	})
	.pipe(z.string().email("Địa chỉ email không hợp lệ"));

export const weeklyReportConfigUpdateSchema = z
	.object({
		enabled: z.boolean(),
		recipientEmail: weeklyReportEmailSchema.nullable(),
		sendHourVn: z.number().int().min(0).max(23),
		sendMinuteVn: weeklyReportSlotMinuteSchema.default(0),
		deliveryMode: weeklyReportDeliveryModeSchema,
	})
	.strict();
export type WeeklyReportConfigUpdateInput = z.infer<
	typeof weeklyReportConfigUpdateSchema
>;

export const weeklyReportPreviewQuerySchema = z.object({
	weekStart: z.string().regex(ISO_DATE_RE).optional(),
	includeHtml: z
		.enum(["0", "1", "true", "false"])
		.optional()
		.transform((v) => v === "1" || v === "true"),
});
export type WeeklyReportPreviewQuery = z.infer<
	typeof weeklyReportPreviewQuerySchema
>;

export const weeklyReportSendNowBodySchema = z
	.object({
		weekStart: z.string().regex(ISO_DATE_RE).optional(),
		deliveryMode: z.literal("digest").optional(),
	})
	.strict();
export type WeeklyReportSendNowBody = z.infer<
	typeof weeklyReportSendNowBodySchema
>;

export const weeklyReportRunsQuerySchema = z.object({
	page: z.coerce.number().int().min(1).max(1000).default(1),
	status: z.enum(WEEKLY_REPORT_RUN_STATUSES).optional(),
	triggerSource: z.enum(WEEKLY_REPORT_TRIGGER_SOURCES).optional(),
});
export type WeeklyReportRunsQuery = z.infer<typeof weeklyReportRunsQuerySchema>;

export interface WeeklyReportVietnamWallClock {
	dateISO: string;
	/** 0 = CN, 1 = T2, ..., 6 = T7. */
	weekday: number;
	/** 0..23 theo `hourCycle: "h23"`. */
	hour: number;
	/** 0..59. */
	minute: number;
	slotMinute: WeeklyReportSlotMinute;
	minutesOfDay: number;
}

export interface WeeklyReportWindow {
	weekStartISO: string;
	weekEndISO: string;
	effectiveEndDateISO: string;
	periodStartAt: Date;
	periodEndAt: Date;
	sundayStartAt: Date;
	isPartialWeek: boolean;
}

export interface WeeklyReportWindowDto {
	weekStartISO: string;
	weekEndISO: string;
	effectiveEndDateISO: string;
	periodStartAt: string;
	periodEndAt: string;
	isPartialWeek: boolean;
}

export interface WeeklyReportStudentClass {
	classId: string;
	className: string;
	classType: string;
}

export interface WeeklyReportStudentAttendance {
	presentCount: number;
	lateCount: number;
	excusedCount: number;
	excusedShiftCount: number;
	unexcusedCount: number;
	unmarkedCount: number;
	upcomingRemainingCount: number;
	/** Tổng buổi đã diễn ra / có điểm danh (không gồm holiday, cancelled, upcoming). */
	attendedDenominator: number;
	/** Số buổi đã đến hoặc đã qua giờ kết thúc (gồm cả `unmarkedCount`). */
	scheduledCount: number;
	/** Làm tròn số nguyên 0..100; null khi `attendedDenominator === 0`. */
	attendanceRate: number | null;
	notes: string[];
}

export interface WeeklyReportStudentAssignments {
	dueCount: number;
	submittedCount: number;
	submittedLateCount: number;
	overdueUnsubmittedCount: number;
	homeworkDueCount: number;
	homeworkSubmittedCount: number;
	studyPackDueCount: number;
	studyPackSubmittedCount: number;
}

export interface WeeklyReportStudentRecentGrade {
	attemptId: string;
	title: string;
	skill: string;
	badge: string;
	gradedAt: string;
}

export interface WeeklyReportStudentAttempts {
	totalSubmitted: number;
	assignmentSubmitted: number;
	practiceSubmitted: number;
	pendingGradingCount: number;
	gradedInPeriodCount: number;
	recentGrades: WeeklyReportStudentRecentGrade[];
	extraGradedCount: number;
}

export interface WeeklyReportWeakQuestionType {
	key: string;
	skill: QuestionTypeStatsSkill;
	skillLabel: string;
	questionType: string;
	label: string;
	totalQuestions: number;
	incorrectCount: number;
	wrongCount: number;
	skippedCount: number;
	errorRate: number;
	priority: QuestionTypePriority;
}

export interface WeeklyReportStudentObjectiveQuiz {
	totalQuestions: number;
	correctCount: number;
	wrongCount: number;
	skippedCount: number;
	incorrectCount: number;
	/** null khi `totalQuestions === 0`. */
	accuracyRate: number | null;
	/** null khi `totalQuestions === 0`. */
	errorRate: number | null;
	hasUrgentQuestionType: boolean;
	topWeakestTypes: WeeklyReportWeakQuestionType[];
}

export interface WeeklyReportStudentVocab {
	totalReviews: number;
	goodReviews: number;
	newWordsLearned: number;
	uniqueCards: number;
	totalDurationMs: number;
	/** null khi `totalReviews === 0`. */
	retentionRate: number | null;
}

export interface WeeklyReportAttentionReason {
	code: WeeklyReportAttentionReasonCode;
	severity: WeeklyReportAttentionSeverity;
	label: string;
}

export interface WeeklyReportStudentMetricsInput {
	attendance: Pick<
		WeeklyReportStudentAttendance,
		| "unexcusedCount"
		| "excusedCount"
		| "excusedShiftCount"
		| "lateCount"
		| "scheduledCount"
	>;
	assignments: Pick<
		WeeklyReportStudentAssignments,
		"dueCount" | "overdueUnsubmittedCount"
	>;
	attempts: Pick<
		WeeklyReportStudentAttempts,
		"totalSubmitted" | "gradedInPeriodCount" | "pendingGradingCount"
	>;
	objectiveQuiz: Pick<
		WeeklyReportStudentObjectiveQuiz,
		"totalQuestions" | "errorRate" | "hasUrgentQuestionType"
	>;
	vocab: Pick<WeeklyReportStudentVocab, "totalReviews">;
}

export interface WeeklyReportAttentionEvaluation {
	group: WeeklyReportStudentGroup;
	severity: WeeklyReportAttentionSeverity | null;
	reasons: WeeklyReportAttentionReason[];
}

export interface WeeklyReportStudentItem {
	studentId: string;
	studentName: string;
	classes: WeeklyReportStudentClass[];
	group: WeeklyReportStudentGroup;
	attentionSeverity: WeeklyReportAttentionSeverity | null;
	attentionReasons: WeeklyReportAttentionReason[];
	attendance: WeeklyReportStudentAttendance;
	assignments: WeeklyReportStudentAssignments;
	attempts: WeeklyReportStudentAttempts;
	objectiveQuiz: WeeklyReportStudentObjectiveQuiz;
	vocab: WeeklyReportStudentVocab;
}

export interface WeeklyReportSummary {
	totalStudents: number;
	attentionCount: number;
	urgentCount: number;
	watchCount: number;
	stableCount: number;
	inactiveCount: number;
	totalSessionsAttendedDenominator: number;
	totalSessionsPresentOrLate: number;
	totalSessionsLate: number;
	totalSessionsAbsent: number;
	totalSessionsUnexcused: number;
	overallAttendanceRate: number | null;
	totalAssignmentsDue: number;
	totalAssignmentsSubmitted: number;
	totalAssignmentsOverdue: number;
	overallCompletionRate: number | null;
	totalAttemptsSubmitted: number;
	totalPendingGrading: number;
	totalVocabReviews: number;
	totalQuizQuestions: number;
	totalQuizCorrect: number;
	totalQuizWrong: number;
	totalQuizSkipped: number;
	/** 0..100 (1 chữ số thập phân từ computeAccuracyErrorRates); null khi totalQuizQuestions === 0. */
	overallQuizAccuracyRate: number | null;
	totalVocabGoodReviews: number;
	/** Số nguyên làm tròn 0..100; null khi totalVocabReviews === 0. */
	overallVocabRetentionRate: number | null;
	/**
	 * Top dạng bài hay sai toàn tổ chức, tối đa WEEKLY_REPORT_ORG_TOP_WEAKEST_TYPES_MAX (6).
	 * Sắp xếp deterministic qua compareQuestionTypeStatItems(..., "incorrect_desc").
	 */
	topWeakestTypes: WeeklyReportWeakQuestionType[];
}

export function createEmptyWeeklyReportSummary(): WeeklyReportSummary {
	return {
		totalStudents: 0,
		attentionCount: 0,
		urgentCount: 0,
		watchCount: 0,
		stableCount: 0,
		inactiveCount: 0,
		totalSessionsAttendedDenominator: 0,
		totalSessionsPresentOrLate: 0,
		totalSessionsLate: 0,
		totalSessionsAbsent: 0,
		totalSessionsUnexcused: 0,
		overallAttendanceRate: null,
		totalAssignmentsDue: 0,
		totalAssignmentsSubmitted: 0,
		totalAssignmentsOverdue: 0,
		overallCompletionRate: null,
		totalAttemptsSubmitted: 0,
		totalPendingGrading: 0,
		totalVocabReviews: 0,
		totalQuizQuestions: 0,
		totalQuizCorrect: 0,
		totalQuizWrong: 0,
		totalQuizSkipped: 0,
		overallQuizAccuracyRate: null,
		totalVocabGoodReviews: 0,
		overallVocabRetentionRate: null,
		topWeakestTypes: [],
	};
}

export function clampEmailPct(value: number): number {
	if (!Number.isFinite(value) || value <= 0) return 0;
	if (value >= 100) return 100;
	return Math.round(value);
}

/**
 * Chia độ rộng phần trăm nguyên cho thanh stacked trong email HTML.
 * Bất biến: count <= 0 / NaN -> 0; count > 0 -> >= 1; tổng === 100 khi có phần tử > 0.
 */
export function computeEmailSegmentWidths(counts: readonly number[]): number[] {
	const safe = counts.map((c) => (Number.isFinite(c) && c > 0 ? c : 0));
	const total = safe.reduce((acc, c) => acc + c, 0);
	if (total <= 0) return safe.map(() => 0);

	const widths = safe.map((c) =>
		c > 0 ? Math.max(1, Math.round((c / total) * 100)) : 0,
	);
	let maxIdx = 0;
	let maxVal = safe[0] ?? 0;
	for (let i = 1; i < safe.length; i += 1) {
		const val = safe[i] ?? 0;
		if (val > maxVal) {
			maxVal = val;
			maxIdx = i;
		}
	}

	let delta = 100 - widths.reduce((acc, w) => acc + w, 0);
	if (delta > 0) {
		widths[maxIdx] = (widths[maxIdx] ?? 0) + delta;
	} else if (delta < 0) {
		const maxWidth = widths[maxIdx] ?? 0;
		const reduceMax = Math.min(Math.max(0, maxWidth - 1), -delta);
		widths[maxIdx] = maxWidth - reduceMax;
		delta += reduceMax;

		if (delta < 0) {
			const order = widths
				.map((w, idx) => ({ w, idx }))
				.sort((a, b) => (b.w !== a.w ? b.w - a.w : a.idx - b.idx));
			for (const entry of order) {
				if (delta === 0) break;
				const current = widths[entry.idx] ?? 0;
				if (current <= 1) continue;
				widths[entry.idx] = current - 1;
				delta += 1;
			}
		}
	}
	return widths;
}

export interface WeeklyReportBatchMeta {
	partIndex: number;
	partTotal: number;
	studentIds: string[];
	studentCount: number;
	htmlBytes: number;
	status: "pending" | "sent" | "failed";
	sentAt: string | null;
	lastError: string | null;
}

export interface WeeklyReportEmailPart {
	partIndex: number;
	partTotal: number;
	subject: string;
	htmlBytes: number;
	html: string;
	text: string;
	studentIds: string[];
}

export interface WeeklyReportEstimatedBatch {
	partIndex: number;
	partTotal: number;
	studentCount: number;
	htmlBytes: number;
}

export interface WeeklyReportConfigResponse {
	enabled: boolean;
	recipientEmail: string | null;
	fallbackEmail: string | null;
	effectiveRecipientEmail: string | null;
	sendHourVn: number;
	sendMinuteVn: WeeklyReportSlotMinute;
	deliveryMode: WeeklyReportDeliveryMode;
	canManage: boolean;
	mailerConfigured: boolean;
	lastManualSendAt: string | null;
	nextScheduledAtIso: string | null;
}

export interface WeeklyReportPreviewResponse {
	window: WeeklyReportWindowDto;
	effectiveRecipientEmail: string | null;
	deliveryMode: WeeklyReportDeliveryMode;
	summary: WeeklyReportSummary;
	students: WeeklyReportStudentItem[];
	estimatedBatches: WeeklyReportEstimatedBatch[];
	truncated: boolean;
	excludedCorruptAttempts: number;
	emailParts?: Array<{
		partIndex: number;
		partTotal: number;
		subject: string;
		htmlBytes: number;
		html: string;
		text: string;
	}>;
}

export interface WeeklyReportRunItem {
	id: string;
	triggerSource: WeeklyReportTriggerSource;
	weekStartIso: string;
	weekEndIso: string;
	periodStartAt: string;
	periodEndAt: string;
	recipientEmail: string;
	deliveryMode: WeeklyReportDeliveryMode;
	status: WeeklyReportRunStatus;
	studentCount: number;
	attentionCount: number;
	batchCount: number;
	batchesSent: number;
	batches: WeeklyReportBatchMeta[];
	summary: Partial<WeeklyReportSummary>;
	retryCount: number;
	retryEpoch: number;
	lastError: string | null;
	startedAt: string;
	sentAt: string | null;
	finishedAt: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface WeeklyReportRunsResponse {
	rows: WeeklyReportRunItem[];
	total: number;
	page: number;
	pageSize: number;
}

function parseCalendarISOStrict(raw: string): string | null {
	const trimmed = raw.trim();
	if (!ISO_DATE_RE.test(trimmed)) return null;
	const parsed = new Date(`${trimmed}T00:00:00Z`);
	if (Number.isNaN(parsed.getTime())) return null;
	return parsed.toISOString().slice(0, 10) === trimmed ? trimmed : null;
}

/**
 * Chuyển `Date` sang ngày/thứ/giờ/phút theo `Asia/Ho_Chi_Minh` (UTC+7).
 * Bắt buộc `hourCycle: "h23"` để nửa đêm là `00`, không bao giờ là `24`.
 */
export function resolveVietnamWallClock(
	date: Date,
): WeeklyReportVietnamWallClock {
	const parts = new Intl.DateTimeFormat("en-GB", {
		timeZone: "Asia/Ho_Chi_Minh",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	}).formatToParts(date);
	const get = (type: Intl.DateTimeFormatPartTypes) =>
		parts.find((p) => p.type === type)?.value ?? "00";
	const dateISO = `${get("year")}-${get("month")}-${get("day")}`;
	const hour = Number.parseInt(get("hour"), 10) % 24;
	const minute = Number.parseInt(get("minute"), 10);
	const weekday = new Date(`${dateISO}T00:00:00Z`).getUTCDay();
	const slotMinute = (Math.floor(minute / 10) * 10) as WeeklyReportSlotMinute;
	return {
		dateISO,
		weekday,
		hour,
		minute,
		slotMinute,
		minutesOfDay: hour * 60 + minute,
	};
}

export function isVietnamSaturday(date: Date): boolean {
	return resolveVietnamWallClock(date).weekday === 6;
}

/**
 * Cửa sổ chịu trễ 30 phút vào Thứ 7 giờ VN: `0 <= nowMinVN - schedMinVN < 30`.
 */
export function isWithinSaturdayCronWindow(
	now: Date,
	sendHourVn: number,
	sendMinuteVn: number,
): boolean {
	const clock = resolveVietnamWallClock(now);
	if (clock.weekday !== 6) return false;
	const schedMinutes = sendHourVn * 60 + sendMinuteVn;
	const diff = clock.minutesOfDay - schedMinutes;
	return diff >= 0 && diff < WEEKLY_REPORT_CRON_TOLERANCE_MINUTES;
}

/**
 * Xác định kỳ báo cáo tuần theo giờ Việt Nam (R-03).
 */
export function resolveWeeklyReportWindow(input: {
	now: Date;
	weekStartISO?: string;
	triggerSource?: "cron" | "manual" | "preview";
}):
	| { ok: true; window: WeeklyReportWindow }
	| {
			ok: false;
			code: typeof WEEKLY_REPORT_ERROR_CODES.INVALID_WEEK_RANGE;
			error: string;
	  } {
	const clock = resolveVietnamWallClock(input.now);
	const currentMondayISO = mondayOfISO(clock.dateISO);
	let targetMondayISO = currentMondayISO;

	if (input.weekStartISO !== undefined) {
		const validDate = parseCalendarISOStrict(input.weekStartISO);
		if (!validDate) {
			return {
				ok: false,
				code: WEEKLY_REPORT_ERROR_CODES.INVALID_WEEK_RANGE,
				error: "Ngày bắt đầu tuần không hợp lệ",
			};
		}
		targetMondayISO = mondayOfISO(validDate);
		if (targetMondayISO > currentMondayISO) {
			return {
				ok: false,
				code: WEEKLY_REPORT_ERROR_CODES.INVALID_WEEK_RANGE,
				error: "Không thể xem hoặc gửi báo cáo cho tuần tương lai",
			};
		}
	}

	const weekEndISO = addDaysISO(targetMondayISO, 5);
	const sundayISO = addDaysISO(targetMondayISO, 6);
	const periodStartAt = new Date(`${targetMondayISO}T00:00:00.000+07:00`);
	const sundayStartAt = new Date(`${sundayISO}T00:00:00.000+07:00`);

	if (targetMondayISO < currentMondayISO) {
		return {
			ok: true,
			window: {
				weekStartISO: targetMondayISO,
				weekEndISO,
				effectiveEndDateISO: weekEndISO,
				periodStartAt,
				periodEndAt: sundayStartAt,
				sundayStartAt,
				isPartialWeek: false,
			},
		};
	}

	// Tuần hiện tại trên Chủ Nhật: trọn Thứ 2 00:00 -> hết Thứ 7 23:59:59.999
	if (clock.weekday === 0 && input.triggerSource !== "cron") {
		return {
			ok: true,
			window: {
				weekStartISO: targetMondayISO,
				weekEndISO,
				effectiveEndDateISO: weekEndISO,
				periodStartAt,
				periodEndAt: sundayStartAt,
				sundayStartAt,
				isPartialWeek: false,
			},
		};
	}

	// Cron hoặc Thứ 7: [periodStartAt, now), isPartialWeek = false
	if (input.triggerSource === "cron" || clock.weekday === 6) {
		return {
			ok: true,
			window: {
				weekStartISO: targetMondayISO,
				weekEndISO,
				effectiveEndDateISO: weekEndISO,
				periodStartAt,
				periodEndAt: input.now,
				sundayStartAt,
				isPartialWeek: false,
			},
		};
	}

	// Preview / Manual vào Thứ 2..Thứ 6: tạm tính đến hiện tại
	return {
		ok: true,
		window: {
			weekStartISO: targetMondayISO,
			weekEndISO,
			effectiveEndDateISO: clock.dateISO,
			periodStartAt,
			periodEndAt: input.now,
			sundayStartAt,
			isPartialWeek: true,
		},
	};
}

export function serializeWeeklyReportWindow(
	window: WeeklyReportWindow,
): WeeklyReportWindowDto {
	return {
		weekStartISO: window.weekStartISO,
		weekEndISO: window.weekEndISO,
		effectiveEndDateISO: window.effectiveEndDateISO,
		periodStartAt: window.periodStartAt.toISOString(),
		periodEndAt: window.periodEndAt.toISOString(),
		isPartialWeek: window.isPartialWeek,
	};
}

/**
 * Tính thời điểm UTC ISO của lượt cron Thứ 7 kế tiếp theo giờ Việt Nam.
 */
export function computeNextSaturdayScheduledAtIso(input: {
	now: Date;
	enabled: boolean;
	sendHourVn: number;
	sendMinuteVn: number;
	alreadySentThisWeek?: boolean;
}): string | null {
	if (!input.enabled) return null;
	const todayVN = vietnamDateKeyOf(input.now);
	const thisMondayISO = mondayOfISO(todayVN);
	const thisSaturdayISO = addDaysISO(thisMondayISO, 5);
	const hh = String(input.sendHourVn).padStart(2, "0");
	const mm = String(input.sendMinuteVn).padStart(2, "0");
	const thisSatAt = new Date(`${thisSaturdayISO}T${hh}:${mm}:00.000+07:00`);
	if (!input.alreadySentThisWeek && thisSatAt.getTime() > input.now.getTime()) {
		return thisSatAt.toISOString();
	}
	const nextSaturdayISO = addDaysISO(thisSaturdayISO, 7);
	return new Date(`${nextSaturdayISO}T${hh}:${mm}:00.000+07:00`).toISOString();
}

/**
 * Phân nhóm 3 nhóm & gắn cờ "Cần chú ý" 100% deterministic theo R-05.
 * Bất biến:
 * - `pendingGradingCount > 0` KHÔNG kích hoạt `attention`.
 * - KHÔNG gắn cờ `attention` theo mức Band Writing/Speaking cố định.
 */
export function evaluateStudentWeeklyAttention(
	metrics: WeeklyReportStudentMetricsInput,
): WeeklyReportAttentionEvaluation {
	const reasons: WeeklyReportAttentionReason[] = [];
	const { attendance, assignments, attempts, objectiveQuiz, vocab } = metrics;

	if (attendance.unexcusedCount >= 1) {
		reasons.push({
			code: "unexcused_absence",
			severity: "urgent",
			label: `Vắng không bù (${attendance.unexcusedCount} buổi)`,
		});
	}

	if (assignments.overdueUnsubmittedCount >= 1) {
		const count = assignments.overdueUnsubmittedCount;
		reasons.push({
			code: "overdue_assignments",
			severity: count >= 2 ? "urgent" : "watch",
			label: `Quá hạn chưa nộp (${count} bài)`,
		});
	}

	const totalAbsent =
		attendance.unexcusedCount +
		attendance.excusedCount +
		attendance.excusedShiftCount;
	if (totalAbsent >= 2) {
		reasons.push({
			code: "high_absence",
			severity: "watch",
			label: `Vắng ${totalAbsent} buổi`,
		});
	}

	if (attendance.lateCount >= 2) {
		reasons.push({
			code: "frequent_late",
			severity: "watch",
			label: `Đi trễ ${attendance.lateCount} buổi`,
		});
	}

	const errorRate = objectiveQuiz.errorRate ?? 0;
	if (
		objectiveQuiz.totalQuestions >= MIN_RELIABLE_QUESTIONS &&
		(errorRate >= AT_RISK_ERROR_RATE_PCT || objectiveQuiz.hasUrgentQuestionType)
	) {
		const isUrgent =
			errorRate >= AT_RISK_URGENT_ERROR_RATE_PCT ||
			objectiveQuiz.hasUrgentQuestionType;
		const rateText = `${errorRate}%`;
		reasons.push({
			code: "low_accuracy",
			severity: isUrgent ? "urgent" : "watch",
			label: isUrgent
				? `Tỉ lệ sai cao (${rateText})`
				: `Độ chính xác cần lưu ý (${rateText})`,
		});
	}

	if (reasons.length > 0) {
		const severity: WeeklyReportAttentionSeverity = reasons.some(
			(r) => r.severity === "urgent",
		)
			? "urgent"
			: "watch";
		return { group: "attention", severity, reasons };
	}

	const isInactive =
		attendance.scheduledCount === 0 &&
		assignments.dueCount === 0 &&
		attempts.totalSubmitted === 0 &&
		attempts.gradedInPeriodCount === 0 &&
		vocab.totalReviews === 0;
	if (isInactive) {
		return { group: "inactive", severity: null, reasons: [] };
	}

	return { group: "stable", severity: null, reasons: [] };
}

function groupSortRank(group: WeeklyReportStudentGroup): number {
	if (group === "attention") return 0;
	if (group === "stable") return 1;
	return 2;
}

function hasUnexcusedReason(
	reasons: readonly WeeklyReportAttentionReason[],
): boolean {
	return reasons.some((r) => r.code === "unexcused_absence");
}

/**
 * Sắp xếp học viên xác định (deterministic) theo R-05:
 * 1. `attention`: `urgent` trước `watch` -> `reasons.length DESC` -> có `unexcused_absence`
 *    -> `overdueUnsubmittedCount DESC` -> `objectiveQuiz.errorRate DESC` (null cuối) -> tên vi ASC -> id ASC.
 * 2. `stable`: tên vi ASC -> id ASC.
 * 3. `inactive`: tên vi ASC -> id ASC.
 */
export function sortWeeklyReportStudents<T extends WeeklyReportStudentItem>(
	students: readonly T[],
): T[] {
	return [...students].sort((a, b) => {
		const gDiff = groupSortRank(a.group) - groupSortRank(b.group);
		if (gDiff !== 0) return gDiff;

		if (a.group === "attention" && b.group === "attention") {
			const aUrgent = a.attentionSeverity === "urgent" ? 0 : 1;
			const bUrgent = b.attentionSeverity === "urgent" ? 0 : 1;
			if (aUrgent !== bUrgent) return aUrgent - bUrgent;

			const reasonLenDiff =
				b.attentionReasons.length - a.attentionReasons.length;
			if (reasonLenDiff !== 0) return reasonLenDiff;

			const aUnexc = hasUnexcusedReason(a.attentionReasons) ? 0 : 1;
			const bUnexc = hasUnexcusedReason(b.attentionReasons) ? 0 : 1;
			if (aUnexc !== bUnexc) return aUnexc - bUnexc;

			const overdueDiff =
				b.assignments.overdueUnsubmittedCount -
				a.assignments.overdueUnsubmittedCount;
			if (overdueDiff !== 0) return overdueDiff;

			const aErr = a.objectiveQuiz.errorRate ?? -1;
			const bErr = b.objectiveQuiz.errorRate ?? -1;
			if (bErr !== aErr) return bErr - aErr;
		}

		const byName = a.studentName.localeCompare(b.studentName, "vi", {
			sensitivity: "base",
		});
		if (byName !== 0) return byName;
		return a.studentId.localeCompare(b.studentId);
	});
}
