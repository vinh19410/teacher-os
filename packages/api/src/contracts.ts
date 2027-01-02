import { z } from "zod";
import type { KernelEventRow } from "./event-contracts";
import {
	CLASSIFY_COLUMN_MAX,
	CLASSIFY_COLUMN_MIN,
	CLASSIFY_EXAMPLE_MAX,
	CLASSIFY_TITLE_MAX,
	CLASSIFY_TYPE,
	hasLeadingEmptyClassifyTitle,
	normalizeClassifyColumnTitle,
	parseClassifyColumn,
	validateClassifyAlts,
} from "./lib/classify";
import { GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC } from "./lib/feedback-audio";
import {
	AUTO_GRADABLE_SKILLS,
	GRADING_SCALES,
	type GradingScale,
	isBandStep,
	isCommunicationScore,
} from "./lib/ielts-band";
import { CLOZE_MARKER_SOURCE } from "./lib/infer-question-types";
import {
	hasShadowingVideo,
	readShadowingTiming,
	SHADOWING_TYPE,
	YOUTUBE_ID_REGEX,
} from "./lib/shadowing";
import {
	ASSIGNMENT_WORD_BANK_ITEM_MAX,
	ASSIGNMENT_WORD_BANK_MAX,
} from "./lib/speaking-word-bank";
import {
	cleanVocabParaphraseText,
	normalizeVocabParaphrasePairs,
	VOCAB_PARAPHRASE_NOTE_MAX_LENGTH,
	VOCAB_PARAPHRASE_PAIRS_MAX_COUNT,
	VOCAB_PARAPHRASE_SIDE_MAX_LENGTH,
} from "./lib/vocab-paraphrase-pairs";
import {
	normalizeVocabSynonyms,
	VOCAB_SYNONYM_MAX_LENGTH,
	VOCAB_SYNONYMS_MAX_COUNT,
} from "./lib/vocab-synonyms";
import type {
	StudentLessonMaterialView,
	SyllabusBankMaterialRef,
} from "./material-contracts";
import {
	CEFR_TARGET_LEVELS,
	IELTS_TARGET_BANDS,
	validateOnboardingConsistency,
} from "./onboarding-consistency";
import { isEmptyRichText, richTextField } from "./rich-text";

export * from "./event-contracts";
export * from "./feedback-contracts";
export {
	GRADING_FEEDBACK_AUDIO_MAX_BYTES,
	GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC,
	GRADING_FEEDBACK_AUDIO_MIN_DURATION_SEC,
} from "./lib/feedback-audio";
export { GRADING_SCALES, type GradingScale } from "./lib/ielts-band";
export {
	ASSIGNMENT_WORD_BANK_ITEM_MAX,
	ASSIGNMENT_WORD_BANK_MAX,
} from "./lib/speaking-word-bank";
export * from "./lib/vocab-paraphrase-pairs";
export * from "./lib/vocab-synonyms";
export * from "./onboarding-consistency";

/**
 * Kernel API contracts — Wave 0.
 * Writes are POST-only with JSON bodies; ids are assigned by the server.
 * Every request is org-scoped from the session membership (no tenant header).
 */

/**
 * Issue #122 / Issue #251 — enroll an EXISTING student into a class.
 * Package derives from class via D1 pattern (sessionsTotal, tuitionFee ?? 0, mode).
 * Client only sends studentId.
 */
export const PHONE_DIGITS_REGEX = /^[0-9]{1,20}$/;

/** Điểm đầu vào — text tự do (vd "7.0 IELTS", "800 TOEIC", "B2"); rỗng/vắng = chưa có. */
export const ENTRY_SCORE_MAX_LENGTH = 50;
export const entryScoreSchema = z
	.string()
	.trim()
	.max(
		ENTRY_SCORE_MAX_LENGTH,
		`Điểm đầu vào tối đa ${ENTRY_SCORE_MAX_LENGTH} ký tự`,
	)
	.optional();

export const studentCreateSchema = z
	.object({
		name: z
			.string()
			.trim()
			.min(1, "Vui lòng nhập họ tên học viên")
			.max(120, "Họ tên tối đa 120 ký tự"),
		phone: z
			.string()
			.trim()
			.refine((v) => v === "" || PHONE_DIGITS_REGEX.test(v), {
				message: "Số điện thoại chỉ gồm chữ số (tối đa 20 số)",
			})
			.default(""),
		email: z
			.string()
			.trim()
			.toLowerCase()
			.refine((v) => v === "" || z.string().email().safeParse(v).success, {
				message: "Email không hợp lệ",
			})
			.default(""),
		parentName: z.string().trim().max(120).default(""),
		parentPhone: z
			.string()
			.trim()
			.refine((v) => v === "" || PHONE_DIGITS_REGEX.test(v), {
				message: "Số điện thoại phụ huynh chỉ gồm chữ số (tối đa 20 số)",
			})
			.default(""),
		entryScore: entryScoreSchema,
		classId: z.string().trim().optional(),
		activateNow: z.boolean().default(true),
	})
	.strict();
export type StudentCreateInput = z.infer<typeof studentCreateSchema>;

export interface StudentCreateResponse {
	id: string;
	enrollmentId?: string;
	activated?: boolean;
	/** #570: true nếu email lời mời đã gửi thành công; false nếu gửi lỗi/thiếu mailer; undefined khi không nhập email. */
	inviteEmailSent?: boolean;
}

export const enrollStudentSchema = z.object({
	studentId: z.string().min(1),
	activateNow: z.boolean().optional(),
});
export type EnrollStudent = z.infer<typeof enrollStudentSchema>;

export const CLASS_TYPES = ["ielts", "communication"] as const;
export type ClassType = (typeof CLASS_TYPES)[number];

/** Trả về true nếu loại lớp/giáo trình dùng thang Band IELTS (lớp Giao tiếp không dùng Band). */
export function classTypeUsesBand(
	type: ClassType | string | null | undefined,
): boolean {
	return type !== "communication";
}

/** Chuẩn hóa level theo loại lớp/giáo trình: lớp Giao tiếp luôn lưu rỗng "". */
export function normalizeClassLevel(
	type: ClassType,
	level: string | null | undefined,
): string {
	return classTypeUsesBand(type) ? (level ?? "").trim() : "";
}

/**
 * Lọc nhãn `level` bài tập khi trả xuống Student mode (LMS-FB-28):
 * lớp không dùng Band (Giao tiếp) ẩn hoàn toàn nhãn cấp độ kiểu IELTS (vd "IELTS First Step")
 * để không hiển thị sai trên ShadowingLessonWorkspace và QuizPaper.
 */
export function resolveStudentQuizLevel(
	level: string | null | undefined,
	classType: ClassType | string | null | undefined,
): string | undefined {
	if (!classTypeUsesBand(classType)) return undefined;
	const trimmed = level?.trim() ?? "";
	return trimmed.length > 0 ? trimmed : undefined;
}

const INTERNAL_PACK_ID_PREFIX_RE =
	/^(?:syspackitem|syspack|sysex)-[a-z0-9_-]+(?:\s*[-–—:|]\s*|\s+)?/i;
const SHARED_IELTS_PACK_PREFIX_RE =
	/^(?:(?:course|homework)\s+)?(?:ielts\s+)?(?:first\s+step(?:\/gt2)?|foun\/gt1|ielts\s+foundation|ielts\s+bridge)\s*[-–—:|]\s*/i;

/**
 * Chuẩn hoá tiêu đề bài tập / study pack khi hiển thị ở Student mode (LMS-FB-28):
 * - Luôn ẩn mã gói nội bộ thô (`syspackitem-*`, `syspack-*`, `sysex-*`).
 * - Với lớp không dùng Band (Giao tiếp), bỏ tiền tố gói dùng chung IELTS như
 *   `"First Step/GT2 — "` hoặc `"Course Foun/GT1 — "` mà không sửa tên gốc trong Teacher library.
 */
export function sanitizeStudentDisplayTitle(
	rawTitle: string,
	classType: ClassType | string | null | undefined,
): string {
	const original = rawTitle.trim();
	if (original.length === 0) return "";
	let cleaned = original.replace(INTERNAL_PACK_ID_PREFIX_RE, "").trim();
	if (!classTypeUsesBand(classType)) {
		cleaned = cleaned.replace(SHARED_IELTS_PACK_PREFIX_RE, "").trim();
	}
	if (cleaned.length > 0) return cleaned;
	if (INTERNAL_PACK_ID_PREFIX_RE.test(original)) {
		return "Self Study Plan";
	}
	return original;
}

export const IELTS_SKILLS = [
	"Writing",
	"Speaking",
	"Reading",
	"Listening",
] as const;

export const classTypeSchema = z.enum(CLASS_TYPES);

export const syllabusSkillsSchema = z
	.array(z.enum(IELTS_SKILLS))
	.max(IELTS_SKILLS.length)
	.refine((skills) => new Set(skills).size === skills.length, {
		message: "Kỹ năng không được trùng lặp",
	});

/** Strict HH:MM (00:00–23:59) — shared by the contract and web parsing. */
export const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export const classScheduleInputSchema = z.object({
	/** 0 = Monday … 6 = Sunday (dayNames index convention). */
	days: z
		.array(z.number().int().min(0).max(6))
		.min(1)
		.max(7)
		.refine((days) => new Set(days).size === days.length),
	start: z.string().regex(TIME_REGEX),
	end: z.string().regex(TIME_REGEX),
});

function refineClassFields(
	input: {
		type: ClassType;
		skills: readonly string[];
		schedule?: { start: string; end: string };
	},
	ctx: z.RefinementCtx,
) {
	// Issue #105: creation/update rejects end <= start. Legacy stored rows with
	// end < start still parse (parseStoredSchedule guards only start ===
	// end) — the cross-midnight duration math stays for display only.
	if (input.schedule && input.schedule.end <= input.schedule.start) {
		ctx.addIssue({
			code: "custom",
			path: ["schedule", "end"],
			message: "Giờ kết thúc phải sau giờ bắt đầu",
		});
	}
	if (input.type === "ielts" && input.skills.length === 0) {
		ctx.addIssue({
			code: "custom",
			path: ["skills"],
			message: "Lớp IELTS cần ít nhất một kỹ năng",
		});
	}
	if (input.type === "communication" && input.skills.length > 0) {
		ctx.addIssue({
			code: "custom",
			path: ["skills"],
			message: "Lớp Giao tiếp không chọn kỹ năng",
		});
	}
}

export const classCreateSchema = z
	.object({
		name: z.string().min(1),
		type: z.enum(CLASS_TYPES).default("ielts"),
		level: z.string().default(""),
		skills: z
			.array(z.enum(IELTS_SKILLS))
			.max(IELTS_SKILLS.length)
			.refine((skills) => new Set(skills).size === skills.length)
			.default([]),
		mode: z.string().default("Online"),
		/** Template to import a per-class curriculum copy from; "" = empty class. */
		templateId: z.string().default(""),
		schedule: classScheduleInputSchema,
		/** Capped: each enrollment generates this many lesson rows in one D1 batch; editable via PATCH /classes/:id only before real sessions exist. */
		sessionsTotal: z.number().int().min(1).max(52).default(12),
		/** Học phí mỗi học viên (VND) cho toàn khóa; null/undefined = chưa thiết lập, sửa được sau khi tạo. */
		tuitionFee: z.number().int().min(1).nullish(),
		startDate: z.string().default(""),
		schedulingMode: z.enum(["auto", "manual"]).default("auto"),
	})
	.superRefine(refineClassFields);
export type ClassCreate = z.infer<typeof classCreateSchema>;

/**
 * Mã lỗi trả về từ POST /api/classes/:id/curriculum/import để server và web
 * dùng chung một nguồn chân lý.
 */
export const CURRICULUM_IMPORT_ERROR_CODES = {
	MANUAL_SESSIONS_EXIST: "MANUAL_SESSIONS_EXIST",
	MANUAL_SESSIONS_COMPLETED: "MANUAL_SESSIONS_COMPLETED",
	CURRICULUM_EMPTY_TEMPLATE: "CURRICULUM_EMPTY_TEMPLATE",
	CURRICULUM_TOO_MANY_LESSONS: "CURRICULUM_TOO_MANY_LESSONS",
	CURRICULUM_TEMPLATE_TOO_LARGE: "CURRICULUM_TEMPLATE_TOO_LARGE",
	CURRICULUM_ALREADY_EXISTS: "CURRICULUM_ALREADY_EXISTS",
	CURRICULUM_MATERIAL_NOT_FOUND: "CURRICULUM_MATERIAL_NOT_FOUND",
	CURRICULUM_INVALID_CLASS_SCHEDULE: "CURRICULUM_INVALID_CLASS_SCHEDULE",
	CURRICULUM_HOLIDAY_SCAN_CAP: "CURRICULUM_HOLIDAY_SCAN_CAP",
	CLASS_STATE_CHANGED: "CLASS_STATE_CHANGED",
} as const;
export type CurriculumImportErrorCode =
	(typeof CURRICULUM_IMPORT_ERROR_CODES)[keyof typeof CURRICULUM_IMPORT_ERROR_CODES];

/** Import a deep copy of a syllabus template into a class (issue #79). */
export const importSyllabusSchema = z
	.object({
		templateId: z.string().min(1),
		overwriteManualSessions: z.boolean().optional(),
		overwriteHash: z.string().min(1).max(128).optional(),
	})
	.strict();
export type ImportSyllabus = z.infer<typeof importSyllabusSchema>;

/** Sync a class's curriculum copy from its linked template (or a replacement template when source was deleted). Extended for optional atomic session sync while staying 100% backward-compatible with #700 when syncSessions is omitted or false. */
const SYNC_HASH_REGEX = /^[a-f0-9]{64}$/;

export const syncCurriculumSchema = z
	.object({
		templateId: z.string().min(1).optional(),
		syncSessions: z.boolean().optional(),
		markPastCompleted: z.boolean().optional(),
		syncHash: z.string().regex(SYNC_HASH_REGEX).optional(),
	})
	.strict()
	.superRefine((input, ctx) => {
		if (input.syncSessions === true) {
			if (!input.syncHash) {
				ctx.addIssue({
					code: "custom",
					path: ["syncHash"],
					message: "Thiếu syncHash xác nhận xem trước khi bật syncSessions.",
				});
			}
		} else {
			if (input.syncHash !== undefined) {
				ctx.addIssue({
					code: "custom",
					path: ["syncHash"],
					message: "Không gửi syncHash khi syncSessions chưa bật.",
				});
			}
			if (input.markPastCompleted !== undefined) {
				ctx.addIssue({
					code: "custom",
					path: ["markPastCompleted"],
					message: "markPastCompleted chỉ dùng khi syncSessions = true.",
				});
			}
		}
	});
export type SyncCurriculum = z.infer<typeof syncCurriculumSchema>;

/** Remove a class curriculum: deletes the imported copy tree, nulls the pointer. */
export const removeCurriculumSchema = z.object({}).strict();
export type RemoveCurriculum = z.infer<typeof removeCurriculumSchema>;
/** Xóa một syllabus template (hard delete cây module/lesson). Bản copy
 * của các lớp đã import không bị ảnh hưởng — deep-copy độc lập. */
export const deleteSyllabusSchema = z.object({}).strict();
export type DeleteSyllabus = z.infer<typeof deleteSyllabusSchema>;
export const classNotesSchema = z.object({
	notes: z.string(),
});
export type ClassNotes = z.infer<typeof classNotesSchema>;

/** Cập nhật học phí mỗi học viên của lớp; null = xóa học phí. */
export const classTuitionFeeUpdateSchema = z
	.object({ tuitionFee: z.number().int().min(1).nullable() })
	.strict();
export type ClassTuitionFeeUpdate = z.infer<typeof classTuitionFeeUpdateSchema>;

/**
 * Mã 409 khóa lịch học của PATCH /classes/:id (#693). Server trả
 * kèm `code` trong body lỗi; web tra ánh xạ thông báo theo mã này.
 */
export const CLASS_STATUSES = ["active", "paused"] as const;
export type ClassStatus = (typeof CLASS_STATUSES)[number];

export const classStatusUpdateSchema = z
	.object({
		status: z.enum(CLASS_STATUSES),
	})
	.strict();
export type ClassStatusUpdateInput = z.infer<typeof classStatusUpdateSchema>;

export const classStatusResponseSchema = z
	.object({
		ok: z.literal(true),
		status: z.enum(CLASS_STATUSES),
	})
	.strict();
export type ClassStatusResponse = z.infer<typeof classStatusResponseSchema>;

export const CLASS_ERROR_CODES = {
	/** Lớp đã đến ngày khai giảng thực tế, đã bắt đầu học, hoặc không thể sửa số buổi — không được đổi lịch học hoặc tổng số buổi. */
	SCHEDULE_LOCKED: "CLASS_SCHEDULE_LOCKED",
	/** Lớp đã bắt đầu học hoặc lịch không thể tự động tính lại — không được đổi ngày khai giảng. */
	START_DATE_LOCKED: "CLASS_START_DATE_LOCKED",
	/** Lớp đang tạm dừng — chặn tuyển sinh mới và thao tác ghi giảng dạy (#694). */
	CLASS_PAUSED: "CLASS_PAUSED",
	/** Phiên bản thông báo khai giảng đã thay đổi bởi thao tác đồng thời khác. */
	OPENING_VERSION_CONFLICT: "CLASS_OPENING_VERSION_CONFLICT",
} as const;
export type ClassErrorCode =
	(typeof CLASS_ERROR_CODES)[keyof typeof CLASS_ERROR_CODES];

export const CURRICULUM_SESSION_SYNC_ERROR_CODES = {
	...CURRICULUM_IMPORT_ERROR_CODES,
	CURRICULUM_NOT_FOUND: "CURRICULUM_NOT_FOUND",
	CURRICULUM_SOURCE_TEMPLATE_MISSING: "CURRICULUM_SOURCE_TEMPLATE_MISSING",
	CLASS_PAUSED: CLASS_ERROR_CODES.CLASS_PAUSED,
	FORBIDDEN: "FORBIDDEN",
	MANUAL_CLASS_NOT_SUPPORTED: "MANUAL_CLASS_NOT_SUPPORTED",
	LEGACY_UNDATED_CLASS: "LEGACY_UNDATED_CLASS",
	SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS:
		"SYLLABUS_FEWER_THAN_PROTECTED_SESSIONS",
	TRIM_DATES_HAVE_ASSIGNMENTS: "TRIM_DATES_HAVE_ASSIGNMENTS",
	TRIM_DATES_HAVE_MATERIALS: "TRIM_DATES_HAVE_MATERIALS",
	TRIM_DATES_HAVE_ABSENCE_SHIFT: "TRIM_DATES_HAVE_ABSENCE_SHIFT",
	SYNC_HASH_MISMATCH: "SYNC_HASH_MISMATCH",
} as const;
export type CurriculumSessionSyncErrorCode =
	(typeof CURRICULUM_SESSION_SYNC_ERROR_CODES)[keyof typeof CURRICULUM_SESSION_SYNC_ERROR_CODES];

/**
 * Endpoint mới: POST /api/classes/:id/curriculum/sync-sessions
 * - mode: "preview" hỗ trợ cả source "class-copy" (Luồng 1) và "template" (Luồng 2 dry-run).
 * - mode: "apply" chỉ cho source "class-copy" (Luồng 2 apply đi qua POST /curriculum/sync).
 */
export const syncClassSessionsSchema = z
	.object({
		mode: z.enum(["preview", "apply"]),
		source: z.enum(["class-copy", "template"]).default("class-copy"),
		templateId: z.string().min(1).optional(),
		markPastCompleted: z.boolean().default(true),
		syncHash: z.string().regex(SYNC_HASH_REGEX).optional(),
	})
	.strict()
	.superRefine((input, ctx) => {
		if (input.mode === "apply") {
			if (input.source !== "class-copy") {
				ctx.addIssue({
					code: "custom",
					path: ["source"],
					message:
						"Chế độ apply tại endpoint sync-sessions chỉ hỗ trợ giáo trình hiện tại của lớp.",
				});
			}
			if (!input.syncHash) {
				ctx.addIssue({
					code: "custom",
					path: ["syncHash"],
					message: "Thiếu syncHash xác nhận xem trước.",
				});
			}
		} else if (input.syncHash !== undefined) {
			ctx.addIssue({
				code: "custom",
				path: ["syncHash"],
				message: "Không gửi syncHash trong chế độ preview.",
			});
		}
		if (input.source === "class-copy" && input.templateId !== undefined) {
			ctx.addIssue({
				code: "custom",
				path: ["templateId"],
				message: "Không truyền templateId khi đồng bộ từ bản copy của lớp.",
			});
		}
	});
export type SyncClassSessionsInput = z.infer<typeof syncClassSessionsSchema>;

export const syncClassSessionsSummarySchema = z
	.object({
		source: z.enum(["class-copy", "template"]),
		targetSyllabusId: z.string(),
		targetSyllabusName: z.string(),
		isZeroLessonClass: z.boolean(),
		direction: z.enum(["grow", "shrink", "same"]),
		beforeSessionsTotal: z.number().int().min(0),
		afterSessionsTotal: z.number().int().min(1).max(52),
		beforeTeachingCount: z.number().int().min(0),
		afterTeachingCount: z.number().int().min(1).max(52),
		nonTeachingCount: z.number().int().min(0),
		protectedTeachingCount: z.number().int().min(0),
		syllabusProgress: z
			.object({
				doneBefore: z.number().int().min(0),
				doneAfter: z.number().int().min(0),
				currentBefore: z.number().int().min(0),
				currentAfter: z.number().int().min(0),
				upcomingBefore: z.number().int().min(0),
				upcomingAfter: z.number().int().min(0),
			})
			.strict(),
		packageImpact: z
			.object({
				affectedEnrollmentCount: z.number().int().min(0),
				beforeMin: z.number().int().min(0).nullable(),
				beforeMax: z.number().int().min(0).nullable(),
				afterMin: z.number().int().min(0).nullable(),
				afterMax: z.number().int().min(0).nullable(),
			})
			.strict(),
		addedSessions: z.array(
			z
				.object({
					date: z.string(),
					time: z.string(),
					dur: z.number().int().positive(),
					status: z.enum(["upcoming", "holiday", "cancelled"]),
				})
				.strict(),
		),
		trimmedTeachingDates: z.array(z.string()),
		trimmedTrailingHolidayDates: z.array(z.string()),
		pastUpcomingSessions: z.array(
			z
				.object({
					date: z.string(),
					time: z.string(),
					dur: z.number().int().positive(),
					unmarkedActiveCount: z.number().int().min(0),
					willMarkCompleted: z.boolean(),
				})
				.strict(),
		),
		protectedSessions: z.array(
			z
				.object({
					date: z.string(),
					reason: z.enum([
						"settled",
						"past-ended",
						"in-progress",
						"cancelled-manual",
						"invalid-time",
					]),
				})
				.strict(),
		),
		preservedRecordingDates: z.array(z.string()),
		zoomDeletedDates: z.array(z.string()),
		zoomUpdatedCount: z.number().int().min(0),
		surplusProjectedDates: z.array(z.string()),
		isNoOp: z.boolean(),
	})
	.strict();
export type SyncClassSessionsSummary = z.infer<
	typeof syncClassSessionsSummarySchema
>;

export const syncClassSessionsPreviewResponseSchema = z
	.object({
		ok: z.literal(true),
		mode: z.literal("preview"),
		markPastCompleted: z.boolean(),
		todayVN: z.string(),
		cutoffAtISO: z.string(),
		syncHash: z.string().regex(SYNC_HASH_REGEX),
		preview: syncClassSessionsSummarySchema,
	})
	.strict();
export type SyncClassSessionsPreviewResponse = z.infer<
	typeof syncClassSessionsPreviewResponseSchema
>;

export const syncClassSessionsApplyResponseSchema = z
	.object({
		ok: z.literal(true),
		mode: z.literal("apply"),
		applied: z.boolean(),
		sessionsTotal: z.number().int().min(1).max(52),
		markedCompletedLessonCount: z.number().int().min(0),
		addedTeachingCount: z.number().int().min(0),
		trimmedTeachingCount: z.number().int().min(0),
		preservedRecordingDates: z.array(z.string()),
		updatedPackageCount: z.number().int().min(0),
	})
	.strict();
export type SyncClassSessionsApplyResponse = z.infer<
	typeof syncClassSessionsApplyResponseSchema
>;

export const syncCurriculumResponseSchema = z
	.object({
		ok: z.literal(true),
		id: z.string().min(1),
		sessionSync: syncClassSessionsApplyResponseSchema
			.omit({ ok: true, mode: true })
			.optional(),
	})
	.strict();
export type SyncCurriculumResponse = z.infer<
	typeof syncCurriculumResponseSchema
>;

const ISO_CALENDAR_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoCalendarDate(value: string): boolean {
	if (!ISO_CALENDAR_DATE_REGEX.test(value)) return false;
	const year = Number.parseInt(value.slice(0, 4), 10);
	if (year < 2000 || year > 2100) return false;
	const check = new Date(`${value}T00:00:00Z`);
	return (
		!Number.isNaN(check.getTime()) && check.toISOString().slice(0, 10) === value
	);
}

/** Cập nhật thông tin lớp học (#693); `sessionsTotal` chỉ đổi khi 0 buổi thực tế; `schedule` và `startDate` tuân theo điều kiện chỉnh sửa trước khi lớp bắt đầu/khai giảng. */
export const classUpdateSchema = z
	.object({
		name: z
			.string()
			.trim()
			.min(1, "Vui lòng nhập tên lớp")
			.max(120, "Tên lớp tối đa 120 ký tự"),
		type: z.enum(CLASS_TYPES),
		level: z.string().trim().max(120).default(""),
		skills: z
			.array(z.enum(IELTS_SKILLS))
			.max(IELTS_SKILLS.length)
			.refine((skills) => new Set(skills).size === skills.length)
			.default([]),
		mode: z.string().trim().min(1, "Vui lòng chọn hình thức").max(60),
		tuitionFee: z.number().int().min(1).nullable().optional(),
		schedule: classScheduleInputSchema.optional(),
		startDate: z
			.string()
			.trim()
			.refine(
				(v) => v === "" || isValidIsoCalendarDate(v),
				"Ngày khai giảng không hợp lệ",
			)
			.optional(),
		sessionsTotal: z.number().int().min(1).max(52).optional(),
	})
	.strict()
	.superRefine(refineClassFields);
export type ClassUpdate = z.infer<typeof classUpdateSchema>;

export const CLASS_OPENING_SEND_MODES = ["initial", "new_only", "all"] as const;
export type ClassOpeningSendMode = (typeof CLASS_OPENING_SEND_MODES)[number];

export const CLASS_OPENING_NOTE_MAX_LENGTH = 1000;

export const classConfirmOpeningSchema = z
	.object({
		mode: z.enum(CLASS_OPENING_SEND_MODES),
		startDate: z
			.string()
			.trim()
			.refine((v) => isValidIsoCalendarDate(v), "Ngày khai giảng không hợp lệ")
			.optional(),
		note: z
			.string()
			.trim()
			.max(CLASS_OPENING_NOTE_MAX_LENGTH, "Lời nhắn tối đa 1.000 ký tự")
			.optional(),
		expectedVersion: z.number().int().min(0),
	})
	.strict();
export type ClassConfirmOpeningInput = z.infer<
	typeof classConfirmOpeningSchema
>;

export const classConfirmOpeningSkippedStudentSchema = z
	.object({
		studentId: z.string(),
		studentName: z.string(),
	})
	.strict();
export type ClassConfirmOpeningSkippedStudent = z.infer<
	typeof classConfirmOpeningSkippedStudentSchema
>;

export const classConfirmOpeningResponseSchema = z
	.object({
		ok: z.literal(true),
		openingConfirmedAt: z.string(),
		openingAnnouncementVersion: z.number().int().min(1),
		startDate: z.string(),
		openingNote: z.string(),
		queuedEmailCount: z.number().int().min(0),
		inAppOnlyCount: z.number().int().min(0),
		skippedNoEmail: z.array(classConfirmOpeningSkippedStudentSchema),
		skippedAlreadySentCount: z.number().int().min(0),
		notifiedStudentIds: z.array(z.string()),
	})
	.strict();
export type ClassConfirmOpeningResponse = z.infer<
	typeof classConfirmOpeningResponseSchema
>;

/**
 * Bulk content cho syllabus create (Excel/CSV import).
 * Mirror moduleUpsertSchema/lessonUpsertSchema + import-only caps
 * (server-side bound: client 2MB file cap không áp dụng cho caller trực tiếp).
 */
export const syllabusModuleContentSchema = z.object({
	title: z.string().min(1).max(500),
	description: z.string().max(10_000).default(""),
	lessons: z
		.array(
			z.object({
				title: z.string().min(1).max(500),
				objectives: z.string().max(10_000).default(""),
				materials: z.string().max(10_000).default(""),
				// Loại buổi (issue #154): default "lesson" — payload create/
				// replace luôn có kind, file import 4 cột v3 chạy như cũ.
				kind: z.enum(["lesson", "midterm", "final"]).default("lesson"),
				status: z.enum(["done", "current", "upcoming"]).default("upcoming"),
			}),
		)
		.default([]),
});
export type SyllabusModuleContent = z.infer<typeof syllabusModuleContentSchema>;

export const syllabusCreateSchema = z
	.object({
		name: z.string().min(1),
		type: classTypeSchema.default("ielts"),
		level: z.string().default(""),
		skills: syllabusSkillsSchema.default([]),
		description: z.string().default(""),
		totalLessons: z.number().int().min(0).default(0),
		modules: z.array(syllabusModuleContentSchema).optional(),
	})
	.superRefine((input, ctx) => {
		if (input.modules) {
			const nodes =
				input.modules.length +
				input.modules.reduce((sum, m) => sum + m.lessons.length, 0);
			if (nodes > 500) {
				ctx.addIssue({
					code: "custom",
					path: ["modules"],
					message: "Tổng số module và buổi học vượt giới hạn 500",
				});
			}
		}
		if (input.type === "ielts" && input.skills.length === 0) {
			ctx.addIssue({
				code: "custom",
				path: ["skills"],
				message: "Syllabus IELTS cần ít nhất một kỹ năng",
			});
		}
		if (input.type === "communication" && input.skills.length > 0) {
			ctx.addIssue({
				code: "custom",
				path: ["skills"],
				message: "Syllabus Giao tiếp không chọn kỹ năng",
			});
		}
	});
export type SyllabusCreate = z.infer<typeof syllabusCreateSchema>;

export const SYLLABUS_NAME_MAX_LENGTH = 500;
export const SYLLABUS_LEVEL_MAX_LENGTH = 120;
export const SYLLABUS_DESCRIPTION_MAX_LENGTH = 10_000;
export const SYLLABUS_DUPLICATE_SUFFIX = " (Bản sao)";

/**
 * Tạo tên gợi ý `${sourceName} (Bản sao)` cắt an toàn trong giới hạn 500 ký tự UTF-16,
 * không cắt đôi cặp surrogate (emoji) và không để đuôi khoảng trắng thừa.
 */
export function buildDuplicateSyllabusName(sourceName: string): string {
	const base = sourceName.trim();
	if (base.length === 0) {
		return `Giáo trình${SYLLABUS_DUPLICATE_SUFFIX}`;
	}
	const maxBaseLength =
		SYLLABUS_NAME_MAX_LENGTH - SYLLABUS_DUPLICATE_SUFFIX.length;
	if (base.length <= maxBaseLength) {
		return `${base}${SYLLABUS_DUPLICATE_SUFFIX}`;
	}
	let acc = "";
	for (const ch of base) {
		if (acc.length + ch.length > maxBaseLength) {
			break;
		}
		acc += ch;
	}
	const prefix = acc.trimEnd();
	if (prefix.length === 0) {
		return `Giáo trình${SYLLABUS_DUPLICATE_SUFFIX}`;
	}
	return `${prefix}${SYLLABUS_DUPLICATE_SUFFIX}`;
}

/**
 * Nhân bản một syllabus template thành template độc lập mới (Gap-3).
 * `name` bắt buộc; `type`, `level`, `skills`, `description` là tùy chọn
 * (vắng mặt = kế thừa từ template gốc, có mặt = ghi đè trên bản sao).
 */
export const duplicateSyllabusSchema = z
	.object({
		name: z
			.string()
			.trim()
			.min(1, "Vui lòng nhập tên syllabus")
			.max(
				SYLLABUS_NAME_MAX_LENGTH,
				`Tên syllabus tối đa ${SYLLABUS_NAME_MAX_LENGTH} ký tự`,
			),
		type: classTypeSchema.optional(),
		level: z
			.string()
			.trim()
			.max(
				SYLLABUS_LEVEL_MAX_LENGTH,
				`Trình độ tối đa ${SYLLABUS_LEVEL_MAX_LENGTH} ký tự`,
			)
			.optional(),
		skills: syllabusSkillsSchema.optional(),
		description: z
			.string()
			.trim()
			.max(
				SYLLABUS_DESCRIPTION_MAX_LENGTH,
				`Mô tả tối đa ${SYLLABUS_DESCRIPTION_MAX_LENGTH} ký tự`,
			)
			.optional(),
	})
	.strict()
	.superRefine((input, ctx) => {
		if (
			input.type === "ielts" &&
			input.skills !== undefined &&
			input.skills.length === 0
		) {
			ctx.addIssue({
				code: "custom",
				path: ["skills"],
				message: "Syllabus IELTS cần ít nhất một kỹ năng",
			});
		}
		if (
			input.type === "communication" &&
			input.skills !== undefined &&
			input.skills.length > 0
		) {
			ctx.addIssue({
				code: "custom",
				path: ["skills"],
				message: "Syllabus Giao tiếp không chọn kỹ năng",
			});
		}
	});
export type DuplicateSyllabusInput = z.infer<typeof duplicateSyllabusSchema>;

export const duplicateSyllabusResponseSchema = z
	.object({
		ok: z.literal(true),
		id: z.string().min(1),
	})
	.strict();
export type DuplicateSyllabusResponse = z.infer<
	typeof duplicateSyllabusResponseSchema
>;

export const moduleUpsertSchema = z.object({
	title: z.string().min(1),
	description: z.string().default(""),
});
export type ModuleUpsert = z.infer<typeof moduleUpsertSchema>;

/** Trần số tài liệu ngân hàng gắn trên một bài học/buổi khi tạo (#655) —
 * server (2 schema) và picker web dùng chung một nguồn. */
export const MATERIAL_LINKS_MAX = 20;

export const lessonUpsertSchema = z.object({
	title: z.string().min(1),
	objectives: z.string().default(""),
	materials: z.string().default(""),
	// Loại buổi (issue #154): optional như status — form mở từ màn hình lớp
	// không gửi kind; route edit preserve giá trị existing, route add default
	// "lesson" khi vắng.
	kind: z.enum(["lesson", "midterm", "final"]).optional(),
	// Optional: form thêm/sửa buổi học mở từ màn hình syllabus không gửi status.
	// Route edit preserve giá trị existing; route add default "upcoming" khi vắng.
	status: z.enum(["done", "current", "upcoming"]).optional(),
	// Issue #655: tài liệu ngân hàng gắn trên bài học — optional, vắng mặt
	// = giữ nguyên links hiện có (route edit) / rỗng (route add).
	materialIds: z.array(z.string().min(1)).max(MATERIAL_LINKS_MAX).optional(),
});
export type LessonUpsert = z.infer<typeof lessonUpsertSchema>;

export const moduleRemoveSchema = z.object({}).strict();
export type ModuleRemove = z.infer<typeof moduleRemoveSchema>;
export const lessonRemoveSchema = z.object({}).strict();
export type LessonRemove = z.infer<typeof lessonRemoveSchema>;

/** Cap matches MAX_IMPORT_NODES — one D1 batch of UPDATEs. */
export const reorderModulesSchema = z
	.object({
		moduleIds: z.array(z.string().min(1)).min(1).max(500),
	})
	.strict();
export type ReorderModules = z.infer<typeof reorderModulesSchema>;
export const reorderLessonsSchema = z
	.object({
		lessonIds: z.array(z.string().min(1)).min(1).max(500),
	})
	.strict();
export type ReorderLessons = z.infer<typeof reorderLessonsSchema>;

/** Bulk replace nội dung syllabus (import ghi đè ở màn hình detail). */
export const syllabusReplaceContentSchema = z
	.object({
		modules: z.array(syllabusModuleContentSchema).min(1),
	})
	.strict()
	.superRefine((input, ctx) => {
		const nodes =
			input.modules.length +
			input.modules.reduce((sum, m) => sum + m.lessons.length, 0);
		if (nodes > 500) {
			ctx.addIssue({
				code: "custom",
				path: ["modules"],
				message: "Tổng số module và buổi học vượt giới hạn 500",
			});
		}
	});
export type SyllabusReplaceContent = z.infer<
	typeof syllabusReplaceContentSchema
>;

/**
 * IELTS rubric scores — strict shape, float 0–9 on purpose: half-bands
 * (6.5, 7.5) are the domain norm, so the repo-wide `.int()` convention
 * would reject most real grades.
 */
export const gradeScoresSchema = z
	.object({
		task: z.number().min(0).max(9),
		coherence: z.number().min(0).max(9),
		lexical: z.number().min(0).max(9),
		grammar: z.number().min(0).max(9),
	})
	.strict();
export type GradeScores = z.infer<typeof gradeScoresSchema>;

export const assignmentGradeSchema = z.object({
	scores: gradeScoresSchema,
});
export type AssignmentGrade = z.infer<typeof assignmentGradeSchema>;

/** Canonical v5 skill/part/type ids shared by server validation and web catalog. */
export const ASSIGNMENT_SKILLS = [
	"writing",
	"reading",
	"listening",
	"speaking",
	"grammar",
	"vocabulary",
] as const;
export type AssignmentSkill = (typeof ASSIGNMENT_SKILLS)[number];
/** Kỹ năng có đề luyện tập trong thư viện `assignment_test`. */
export const PRACTICE_SKILLS = [
	"reading",
	"listening",
	"writing",
	"speaking",
] as const;
export type PracticeSkill = (typeof PRACTICE_SKILLS)[number];
/** Loại bộ đề soạn được: theo kỹ năng, hoặc tự do (`ASSIGNMENT_TEST_OTHER_SKILL`). */
export const ASSIGNMENT_TEST_SKILLS = [...PRACTICE_SKILLS, "other"] as const;
export type AssignmentTestSkill = (typeof ASSIGNMENT_TEST_SKILLS)[number];

type AssignmentPartTypes = Record<
	AssignmentSkill,
	{ parts: readonly string[]; types: Record<string, readonly string[]> }
>;

/**
 * Danh mục phần/dạng chuẩn, không có lựa chọn "Khác" — dùng cho thư viện
 * admin và bước nhận dạng của import đề. Đề do giáo viên soạn dùng
 * `ASSIGNMENT_PART_TYPES`.
 */
export const ASSIGNMENT_STANDARD_PART_TYPES: AssignmentPartTypes = {
	writing: {
		parts: ["task1", "task2"],
		types: {
			task1: ["chart", "table", "map", "process"],
			task2: ["discuss", "opinion", "advantage", "problem"],
		},
	},
	reading: {
		parts: ["p1", "p2", "p3"],
		types: {
			p1: ["tfng", "sent", "note", "shortans", "diagram", "classify"],
			p2: ["headings", "info", "summary", "sentend", "tablecomp", "classify"],
			p3: ["ynng", "mcq", "features", "flowchart", "classify"],
		},
	},
	listening: {
		parts: ["s1", "s2", "s3", "s4"],
		types: {
			s1: ["form", "mcq1", "classify"],
			s2: ["map", "match2", "classify"],
			s3: ["mcq3", "flow", "classify"],
			s4: ["notes", "sent4", "classify"],
		},
	},
	speaking: {
		parts: ["part1", "part2", "part3"],
		types: {
			part1: ["hometown", "work"],
			part2: ["place", "person", "object"],
			part3: ["cities", "education"],
		},
	},
	grammar: {
		parts: ["g1"],
		types: {
			g1: ["mcq", "gap", "transform", "classify"],
		},
	},
	vocabulary: {
		parts: ["v1"],
		types: {
			v1: ["mcq", "match", "gap", "classify"],
		},
	},
};

/** Dạng đề/câu hỏi "Khác": đáp án chữ tự do, trùng nhóm "Dạng khác" của thống kê. */
export const ASSIGNMENT_OTHER_TYPE = "other";
export const ASSIGNMENT_OTHER_LABEL = "Khác";

/**
 * Phần thi/dạng bài "Khác" của một kỹ năng. Id gắn theo kỹ năng vì bộ lọc
 * ngân hàng đề suy ra kỹ năng từ id phần.
 */
export function otherPartOf(skill: AssignmentSkill): string {
	return `${skill}_other`;
}

export function isOtherPart(part: string): boolean {
	return ASSIGNMENT_SKILLS.some((skill) => otherPartOf(skill) === part);
}

function withOtherOption(
	skill: AssignmentSkill,
): AssignmentPartTypes[AssignmentSkill] {
	const { parts, types } = ASSIGNMENT_STANDARD_PART_TYPES[skill];
	// `mcq3` trùng nhãn và cách chấm với `mcq1`, nên phần gộp chỉ giữ một.
	const allTypes = [...new Set(parts.flatMap((part) => types[part] ?? []))];
	const otherPartTypes = allTypes.filter((type) => type !== "mcq3");
	return {
		parts: [...parts, otherPartOf(skill)],
		types: {
			...Object.fromEntries(
				parts.map((part) => [
					part,
					[...(types[part] ?? []), ASSIGNMENT_OTHER_TYPE],
				]),
			),
			[otherPartOf(skill)]: [...otherPartTypes, ASSIGNMENT_OTHER_TYPE],
		},
	};
}

/**
 * Danh mục cho đề giáo viên soạn: danh mục chuẩn, thêm dạng "Khác" ở mọi phần
 * và phần "Khác" nhận mọi dạng của kỹ năng.
 */
export const ASSIGNMENT_PART_TYPES: AssignmentPartTypes = {
	writing: withOtherOption("writing"),
	reading: withOtherOption("reading"),
	listening: withOtherOption("listening"),
	speaking: withOtherOption("speaking"),
	grammar: withOtherOption("grammar"),
	vocabulary: withOtherOption("vocabulary"),
};

/**
 * Dạng "Khác" chấm theo chữ tự do và màn làm bài không vẽ lựa chọn A–D, nên
 * câu kèm `opts` sẽ mất lựa chọn. Câu trắc nghiệm phải dùng dạng trắc nghiệm.
 */
export function otherTypeOptionsIssue(
	type: string,
	opts?: readonly string[] | null,
): string | null {
	return type === ASSIGNMENT_OTHER_TYPE && opts?.length
		? "type 'other' is free-text and cannot have options"
		: null;
}

/**
 * Phần "Khác" gộp mọi dạng, nhưng ảnh và ghim chỉ soạn được khi cả đề là dạng
 * ảnh; một câu lẻ dạng ảnh sẽ đến tay học viên mà không có ảnh.
 */
export function otherPartImageIssue(prompt: {
	skill: string;
	part: string;
	type: string;
	questionType?: string | null;
}): string | null {
	return isOtherPart(prompt.part) &&
		prompt.questionType &&
		isImageBasedType(prompt.skill, prompt.questionType) &&
		!isImageBasedType(prompt.skill, prompt.type)
		? "image-based questions require an image-based prompt type"
		: null;
}

/** Nhãn phần Writing trong đề gộp: "Task 1", "Task 2" hoặc "Khác". */
export function writingPartLabel(part: string): string {
	if (isOtherPart(part)) return ASSIGNMENT_OTHER_LABEL;
	return part === "task1" ? "Task 1" : "Task 2";
}

/**
 * Full-test builder: slot layout per skill — mỗi slot là MỘT prompt ngân hàng
 * (design "IELTS Full Test Builder", 2026-09-28). Slot id khớp key `parts`
 * của ASSIGNMENT_PART_TYPES; label là display text cho UI builder/preview.
 */
export const ASSIGNMENT_TEST_PRESETS: Record<
	AssignmentSkill,
	{ slots: { part: string; label: string }[] }
> = {
	reading: {
		slots: [
			{ part: "p1", label: "Passage 1" },
			{ part: "p2", label: "Passage 2" },
			{ part: "p3", label: "Passage 3" },
		],
	},
	listening: {
		slots: [
			{ part: "s1", label: "Section 1" },
			{ part: "s2", label: "Section 2" },
			{ part: "s3", label: "Section 3" },
			{ part: "s4", label: "Section 4" },
		],
	},
	writing: {
		slots: [
			{ part: "task1", label: "Task 1" },
			{ part: "task2", label: "Task 2" },
		],
	},
	speaking: {
		slots: [
			{ part: "part1", label: "Part 1" },
			{ part: "part2", label: "Part 2" },
			{ part: "part3", label: "Part 3" },
		],
	},
	grammar: {
		slots: [{ part: "g1", label: "Grammar" }],
	},
	vocabulary: {
		slots: [{ part: "v1", label: "Vocabulary" }],
	},
};

/**
 * Bộ đề tự do: số phần tùy giáo viên, mỗi phần là một đề bất kỳ trong ngân hàng.
 * Mã phần chỉ để định danh, còn thứ tự và nhãn đi theo vị trí.
 */
export const ASSIGNMENT_TEST_OTHER_SKILL = "other";
export const ASSIGNMENT_TEST_OTHER_MAX_PARTS = 10;
export const ASSIGNMENT_TEST_OTHER_SLOTS: readonly string[] = Array.from(
	{ length: ASSIGNMENT_TEST_OTHER_MAX_PARTS },
	(_, index) => `o${index + 1}`,
);

/** Nhãn hiển thị của một phần trong bộ đề; `position` tính từ 0. */
export function assignmentTestPartLabel(
	skill: string,
	part: string,
	position: number,
): string {
	if (skill === ASSIGNMENT_TEST_OTHER_SKILL) return `Part ${position + 1}`;
	const preset = Object.entries(ASSIGNMENT_TEST_PRESETS).find(
		([key]) => key === skill,
	)?.[1];
	return preset?.slots.find((slot) => slot.part === part)?.label ?? part;
}

export const ASSIGNMENT_ANSWER_CHOICES = {
	tfng: ["TRUE", "FALSE", "NOT GIVEN"],
	ynng: ["YES", "NO", "NOT GIVEN"],
	mcq4: ["A", "B", "C", "D"],
	mcq3: ["A", "B", "C"],
	roman: ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii"],
	letter: ["A", "B", "C", "D", "E", "F", "G", "H"],
} as const;

export const LIBRARY_OPTION_BANK_MAX = 20;
export const LIBRARY_ANSWER_CHOICES = {
	roman: [
		"i",
		"ii",
		"iii",
		"iv",
		"v",
		"vi",
		"vii",
		"viii",
		"ix",
		"x",
		"xi",
		"xii",
		"xiii",
		"xiv",
		"xv",
		"xvi",
		"xvii",
		"xviii",
		"xix",
		"xx",
	],
	letter: [
		"A",
		"B",
		"C",
		"D",
		"E",
		"F",
		"G",
		"H",
		"I",
		"J",
		"K",
		"L",
		"M",
		"N",
		"O",
		"P",
		"Q",
		"R",
		"S",
		"T",
	],
} as const;

/** Extended answer choices for library option banks (up to 20 A–T / i–xx). */
export function extendedAnswerChoices(
	kind: keyof typeof ASSIGNMENT_ANSWER_CHOICES,
): readonly string[] {
	if (kind === "letter" || kind === "roman") {
		return LIBRARY_ANSWER_CHOICES[kind];
	}
	return ASSIGNMENT_ANSWER_CHOICES[kind];
}

/**
 * Exported so the web catalog can sync its KIND map against this one —
 * without the export, a drifted web kind map ships silently (#269).
 */
export const answerKindByType: Record<
	string,
	keyof typeof ASSIGNMENT_ANSWER_CHOICES
> = {
	tfng: "tfng",
	headings: "roman",
	info: "letter",
	ynng: "ynng",
	mcq: "mcq4",
	mcq_many: "letter",
	mcq1: "mcq3",
	map: "letter",
	match2: "letter",
	match_names: "letter",
	matching: "letter",
	mcq3: "mcq3",
	features: "letter",
	sentend: "letter",
	match: "letter",
	classify: "letter",
};

/**
 * Resolve valid answer choices for a question. For single-choice MCQ (`mcq4` /
 * `mcq3`), slice the choice labels to `opts.length` when options are provided
 * (supporting 2–4 choices on `mcq`), keeping legacy fallback when `opts` is
 * null/empty.
 */
export function effectiveAnswerChoices(
	kind: keyof typeof ASSIGNMENT_ANSWER_CHOICES,
	opts?: readonly string[] | null,
): readonly string[] {
	const base = ASSIGNMENT_ANSWER_CHOICES[kind];
	if ((kind !== "mcq4" && kind !== "mcq3") || !opts?.length) {
		return base;
	}
	return base.slice(0, Math.min(opts.length, base.length));
}

/** Validate `opts` length bounds for `mcq4`/`mcq3` when `opts` is provided. */
export function mcqOptionsIssue(
	kind: keyof typeof ASSIGNMENT_ANSWER_CHOICES,
	opts?: readonly string[] | null,
): string | null {
	if ((kind !== "mcq4" && kind !== "mcq3") || !opts?.length) {
		return null;
	}
	const max = ASSIGNMENT_ANSWER_CHOICES[kind].length;
	return opts.length < 2 || opts.length > max
		? `mcq options must have 2–${max} items`
		: null;
}

/**
 * Structured option bank (phase-02 FR2) — the (skill, type) pairs whose
 * prompts carry `optionBank`. Skill-qualified ON PURPOSE: `map` is shared
 * with writing task1 (a prompt-only type with no questions), which is NOT
 * bankable. Only these 5 matching kinds + listening map render a labeled
 * choice list; labels are positional (A–H letters or i–viii romans), so
 * the bank is capped at `ASSIGNMENT_OPTION_BANK_MAX` = 8 items.
 */
export const ASSIGNMENT_OPTION_BANK_MAX = 8;
export const ASSIGNMENT_OPTION_BANK_TYPES: Record<
	AssignmentSkill,
	readonly string[]
> = {
	writing: [],
	reading: ["headings", "info", "sentend", "features", "classify"],
	listening: ["match2", "map", "classify"],
	speaking: [],
	grammar: ["classify"],
	vocabulary: ["match", "classify"],
};

export const REUSABLE_ASSIGNMENT_BANK_TYPES: ReadonlySet<string> = new Set([
	CLASSIFY_TYPE,
]);

export function allowsOptionBankReuse(type: string): boolean {
	return REUSABLE_ASSIGNMENT_BANK_TYPES.has(type);
}

/**
 * Option-bank item schema: guards against leading empty title before `\t`
 * (e.g. `"\tplace"`) BEFORE Zod `.trim()` strips leading whitespace/tabs.
 */
export const optionBankItemSchema = z
	.string()
	.refine((raw) => !hasLeadingEmptyClassifyTitle(raw), {
		message: "column title is required before example",
	})
	.transform((raw) => raw.trim())
	.pipe(z.string().min(1).max(200));
export function isOptionBankable(skill: string, type: string): boolean {
	return (
		ASSIGNMENT_OPTION_BANK_TYPES[skill as AssignmentSkill] ?? []
	).includes(type);
}

/**
 * Kind của option bank cần hiển thị (#286, đề trộn dạng): bank vẫn là
 * PROMPT-level nhưng hiển thị khi type đề HOẶC bất kỳ câu bankable — nếu
 * không, cụm bankable trong đề không-bankable có instruction "choose from
 * the option bank" mà học viên không có list nào để chọn. Trả về undefined
 * khi không ai cần bank.
 */
export function optionBankKindFor(
	skill: string,
	promptType: string,
	questionTypes: readonly (string | null | undefined)[],
): keyof typeof ASSIGNMENT_ANSWER_CHOICES | undefined {
	if (isOptionBankable(skill, promptType)) return answerKindByType[promptType];
	for (const type of questionTypes) {
		const effective = type ?? promptType;
		if (isOptionBankable(skill, effective)) {
			return answerKindByType[effective];
		}
	}
	return undefined;
}

/**
 * Hiển thị chuẩn của từng dạng câu hỏi (label + instruction EN theo nguyên
 * văn đề IELTS) — nguồn DUY NHẤT cho header cụm trên take/review screen và
 * cho nhãn dạng bài ở authoring. Type lạ (đề cũ, snapshot fallback) rơi vào
 * `quizTypeDisplay()` thay vì crash renderer.
 */
export const QUIZ_TYPE_DISPLAY: Record<
	string,
	{ label: string; instruction: string }
> = {
	tfng: {
		label: "True / False / Not Given",
		instruction:
			"Do the following statements agree with the information given in the passage? Write TRUE / FALSE / NOT GIVEN.",
	},
	ynng: {
		label: "Yes / No / Not Given",
		instruction:
			"Do the following statements agree with the views of the writer? Write YES / NO / NOT GIVEN.",
	},
	mcq: {
		label: "Multiple choice (One answer)",
		instruction: "Choose the correct letter A, B, C or D.",
	},
	mcq_many: {
		label: "Multiple choice (Multiple answers)",
		instruction: "Choose the correct letters from the list.",
	},
	mcq1: {
		label: "Multiple choice",
		instruction: "Choose the correct letter A, B or C.",
	},
	mcq3: {
		label: "Multiple choice",
		instruction: "Choose the correct letter A, B or C.",
	},
	headings: {
		label: "Matching headings",
		instruction:
			"Choose the correct heading for each paragraph from the list of headings. Write the correct roman numeral i–viii.",
	},
	info: {
		label: "Matching information",
		instruction:
			"Which section contains the following information? Write the correct letter A–H.",
	},
	features: {
		label: "Matching features",
		instruction:
			"Match each statement with the correct person/place. Choose from the option bank.",
	},
	match_names: {
		label: "Matching names",
		instruction: "Match each statement with the correct person from the list.",
	},
	matching: {
		label: "Matching",
		instruction: "Match each item with the correct option from the list.",
	},
	sentend: {
		label: "Matching sentence endings",
		instruction: "Complete each sentence with the correct ending A–H.",
	},
	sent: {
		label: "Sentence completion",
		instruction:
			"Complete the sentences below. Choose NO MORE THAN THREE WORDS from the passage for each answer.",
	},
	fill_blank: {
		label: "Fill in the blank",
		instruction:
			"Complete the text below. Choose NO MORE THAN THREE WORDS AND/OR A NUMBER from the passage for each answer.",
	},
	sent4: {
		label: "Sentence completion",
		instruction:
			"Complete the sentences below. Write ONE WORD ONLY for each answer.",
	},
	note: {
		label: "Note completion",
		instruction:
			"Complete the notes below. Choose NO MORE THAN THREE WORDS from the passage for each answer.",
	},
	notes: {
		label: "Note completion",
		instruction:
			"Complete the notes below. Choose NO MORE THAN THREE WORDS from the passage for each answer.",
	},
	shortans: {
		label: "Short-answer questions",
		instruction:
			"Answer the questions below. Choose NO MORE THAN THREE WORDS AND/OR A NUMBER from the passage.",
	},
	diagram: {
		label: "Map / Diagram labelling",
		instruction:
			"Label the map or diagram below. Choose NO MORE THAN TWO WORDS from the passage for each answer.",
	},
	summary: {
		label: "Summary completion",
		instruction:
			"Complete the summary below. Choose ONE WORD ONLY from the passage for each answer.",
	},
	tablecomp: {
		label: "Table completion",
		instruction:
			"Complete the table below. Choose NO MORE THAN THREE WORDS from the passage for each answer.",
	},
	flowchart: {
		label: "Flow-chart completion",
		instruction:
			"Complete the flow-chart below. Choose ONE WORD ONLY from the passage for each answer.",
	},
	flow: {
		label: "Flow-chart completion",
		instruction:
			"Complete the flow-chart below. Choose ONE WORD ONLY from the passage for each answer.",
	},
	form: {
		label: "Form completion",
		instruction:
			"Complete the form below. Write ONE WORD AND/OR A NUMBER for each answer.",
	},
	map: {
		label: "Map labelling",
		instruction:
			"Label the map below. Write the correct letter A–H for each location.",
	},
	match2: {
		label: "Matching",
		instruction: "Choose your answers from the option bank A–H.",
	},
	match: {
		label: "Matching",
		instruction: "Choose your answers from the option bank A–H.",
	},
	gap: {
		label: "Gap-fill",
		instruction: "Complete each sentence by filling in the blank.",
	},
	transform: {
		label: "Sentence transformation",
		instruction:
			"Rewrite each sentence using the word given so that it has a similar meaning.",
	},
	shadowing: {
		label: "Shadowing",
		instruction:
			"Listen carefully to each sentence and shadow aloud clearly. Nghe kỹ từng câu và đọc nhại lại theo nhịp điệu tự nhiên.",
	},
	classify: {
		label: "Classify into columns",
		instruction: "Drag and drop each word into the correct column.",
	},
	[ASSIGNMENT_OTHER_TYPE]: {
		label: ASSIGNMENT_OTHER_LABEL,
		instruction: "Answer the questions below.",
	},
};

/** Entry hiển thị cho type bất kỳ — type lạ giữ nguyên id làm label. */
export function quizTypeDisplay(type: string): {
	label: string;
	instruction: string;
} {
	return (
		(Object.hasOwn(QUIZ_TYPE_DISPLAY, type)
			? QUIZ_TYPE_DISPLAY[type]
			: undefined) ?? { label: type, instruction: "" }
	);
}

/**
 * Phase-04 FR2 — the (skill, type) pairs whose prompts label an IMAGE:
 * reading `diagram` + listening `map`. Skill-qualified ON PURPOSE (same
 * red-team rule as the option bank): writing task1 shares the `map` type id
 * but is a prompt-only type with no questions — it must never be gated on
 * image/pin. Pin coordinates are percents of the image box, so the pin rule
 * only applies where an image is required.
 */
export const ASSIGNMENT_IMAGE_BASED_TYPES: Record<
	AssignmentSkill,
	readonly string[]
> = {
	writing: [],
	reading: ["diagram"],
	listening: ["map"],
	speaking: [],
	grammar: [],
	vocabulary: [],
};
export function isImageBasedType(skill: string, type: string): boolean {
	return (
		ASSIGNMENT_IMAGE_BASED_TYPES[skill as AssignmentSkill] ?? []
	).includes(type);
}

/**
 * Diagram images are teacher-pasted URLs: https-only blocks `javascript:`,
 * `data:` and mixed content at the contract layer. The web editor and the
 * preview renderer (client-side draft path, no contract) re-use this same
 * pattern — single source for the scheme policy (#269).
 */
export const ASSIGNMENT_IMAGE_SRC_PATTERN = /^https:\/\/\S+$/;
export const STUDY_PACK_IMAGE_PATH_PATTERN =
	/^\/study-pack-images\/[a-z0-9-]+\/[a-z0-9-]+\.(?:webp|png|jpe?g)$/;
export const PUBLIC_LIBRARY_IMAGE_PATH_PATTERN =
	/^\/public\/library-images\/[a-zA-Z0-9_-]{1,128}\.(?:webp|png|jpe?g)$/;
export const ASSIGNMENT_IMAGE_URL_MAX_LENGTH = 500;
export const ASSIGNMENT_IMAGE_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
export const ASSIGNMENT_IMAGE_UPLOAD_MIME: Readonly<
	Record<string, "png" | "jpg" | "webp">
> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/webp": "webp",
};

export const ASSIGNMENT_AUDIO_R2_PREFIX = "assignment-audio/";
export const ASSIGNMENT_AUDIO_FILE_ID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|m4a|aac|wav|webm|ogg)$/i;

export function isValidAssignmentAudioFileId(id: string): boolean {
	return ASSIGNMENT_AUDIO_FILE_ID_RE.test(id);
}

export const assignmentAudioFileIdSchema = z
	.string()
	.trim()
	.regex(ASSIGNMENT_AUDIO_FILE_ID_RE, "invalid audioFileId");

export function buildAssignmentAudioKey(orgId: string, fileId: string): string {
	return `${ASSIGNMENT_AUDIO_R2_PREFIX}${orgId}/${fileId}`;
}

export function isManagedAssignmentAudioKey(
	key: string | null | undefined,
): boolean {
	const trimmed = key?.trim() ?? "";
	return (
		trimmed.startsWith(ASSIGNMENT_AUDIO_R2_PREFIX) && !trimmed.includes("..")
	);
}

export function isExternalAssignmentImageUrl(value: string): boolean {
	const trimmed = value.trim();
	return (
		trimmed.length > 0 &&
		trimmed.length <= ASSIGNMENT_IMAGE_URL_MAX_LENGTH &&
		ASSIGNMENT_IMAGE_SRC_PATTERN.test(trimmed)
	);
}

export function isStudyPackImagePath(value: string): boolean {
	const trimmed = value.trim();
	return (
		trimmed.length > 0 &&
		trimmed.length <= ASSIGNMENT_IMAGE_URL_MAX_LENGTH &&
		STUDY_PACK_IMAGE_PATH_PATTERN.test(trimmed)
	);
}

export function isPublicLibraryImagePath(value: string): boolean {
	const trimmed = value.trim();
	return (
		trimmed.length > 0 &&
		trimmed.length <= ASSIGNMENT_IMAGE_URL_MAX_LENGTH &&
		PUBLIC_LIBRARY_IMAGE_PATH_PATTERN.test(trimmed)
	);
}

/** Full URL/asset-path policy shared by schema fields and client validation
 * blocks, so client `canSave` never disagrees with a 400 (#269). */
export function isAssignmentImageUrl(value: string): boolean {
	return (
		isExternalAssignmentImageUrl(value) ||
		isStudyPackImagePath(value) ||
		isPublicLibraryImagePath(value)
	);
}

function countPromptBlanks(stem: string): number {
	return stem.split(new RegExp(CLOZE_MARKER_SOURCE)).length - 1;
}

/**
 * Một câu hỏi trong đề reading/listening — tách riêng để thư viện đề
 * (library-contracts) tái dùng nguyên văn, không nhân bản (#413). Field
 * giữ nguyên thứ tự và shape cũ; schema này là MỘT nguồn sự thật cho cả
 * assignment_prompt lẫn library_test_part.
 */
export const assignmentQuestionSchema = z
	.object({
		stem: z.string().trim().max(500),
		opts: z.array(z.string().max(500)).max(8).nullish(),
		answer: z.string().trim().max(200),
		alts: z.string().max(500).default(""),
		/**
		 * Dạng bài riêng của câu này (đề trộn nhiều dạng trong 1
		 * prompt). Optional — câu không khai type nhận fallback
		 * `prompt.type` khi server dựng payload student, đề cũ
		 * không cần migration.
		 */
		type: z.string().trim().min(1).max(20).nullish(),
		/**
		 * Phase-04 FR1 — label pin on the prompt image, percents of
		 * the image box (0–100, center of the pin). Nullish for
		 * non-image types and legacy image rows. `.strict()` on the
		 * inner object ON PURPOSE (red-team #2/#12): the old strip
		 * mode silently dropped unknown fields — a typo'd field or
		 * a drifted client now 400s instead of vanishing data.
		 */
		pin: z
			.object({
				x: z.number().min(0).max(100),
				y: z.number().min(0).max(100),
			})
			.nullish(),
		/**
		 * Giải thích đáp án (rich text) hiển thị sau khi nộp — tương ứng
		 * "Feedback" của từng đáp án bên Selfomy. Optional, KHÔNG default để
		 * câu cũ giữ nguyên shape.
		 */
		explanation: richTextField(2000).optional(),
		/**
		 * Khóa tập đáp án không thứ tự (IELTS "Choose TWO"): các câu cùng
		 * khóa trong một snapshot được chấm như một tập — đáp án đúng ở câu
		 * này được chấp nhận ở câu kia. Null/absent = chấm theo vị trí.
		 */
		answerSet: z.string().trim().min(1).max(20).nullish(),
		/**
		 * Nghĩa tiếng Việt tham khảo cho từng câu shadowing (tùy chọn).
		 */
		translation: z.string().trim().max(500).optional(),
		/** Đoạn của câu trong video và MP3 của bài shadowing; có cả hai hoặc không có. */
		startMs: z.number().int().min(0).optional(),
		endMs: z.number().int().min(1).optional(),
	})
	.strict()
	.superRefine((question, ctx) => {
		if (question.startMs === undefined && question.endMs === undefined) return;
		if (readShadowingTiming(question)) return;
		ctx.addIssue({
			code: "custom",
			path: [question.startMs === undefined ? "startMs" : "endMs"],
			message: "startMs and endMs must come together with startMs < endMs",
		});
	});

/**
 * Phần Writing đính kèm tuỳ chọn trên đề tự chấm (#574): giáo viên gộp trắc
 * nghiệm + Writing trong một đề. Tách write schema (ràng buộc catalog +
 * richTextField) với wire read schema (`studentWritingSectionSchema`) để client
 * không bao giờ vỡ `.strict()` / DOMParser khi đọc lại dữ liệu đã lưu.
 */
export const assignmentWritingSectionSchema = z
	.object({
		part: z.string().trim().min(1).max(20),
		type: z.string().trim().min(1).max(20),
		prompt: richTextField(5000),
	})
	.strict()
	.superRefine((writing, ctx) => {
		const wConfig = ASSIGNMENT_PART_TYPES.writing;
		if (!wConfig.parts.includes(writing.part)) {
			ctx.addIssue({
				code: "custom",
				path: ["part"],
				message: "invalid writing part",
			});
			return;
		}
		if (!(wConfig.types[writing.part] ?? []).includes(writing.type)) {
			ctx.addIssue({
				code: "custom",
				path: ["type"],
				message: "invalid writing type",
			});
		}
		if (isEmptyRichText(writing.prompt)) {
			ctx.addIssue({
				code: "custom",
				path: ["prompt"],
				message: "writing prompt required",
			});
		}
	});
export type AssignmentWritingSection = z.infer<
	typeof assignmentWritingSectionSchema
>;

export const studentWritingSectionSchema = z
	.object({
		part: z.string(),
		type: z.string(),
		prompt: z.string(),
	})
	.strict();
export type StudentWritingSection = z.infer<typeof studentWritingSectionSchema>;

export const ASSIGNMENT_BANDS = [
	"5.0",
	"5.5",
	"6.0",
	"6.5",
	"7.0",
	"7.5",
	"8.0",
] as const;
export type AssignmentBand = (typeof ASSIGNMENT_BANDS)[number];
export const DEFAULT_ASSIGNMENT_BAND: AssignmentBand = "7.0";

/**
 * Ngân hàng đề IELTS 4 kỹ năng. `status` luôn tường minh trên wire:
 * ready = hiện khi giao từ trang Lớp học, draft = bản nháp riêng tư.
 */
/**
 * Lớp mà giáo viên đứng lớp soạn nội dung cho: giáo viên cùng lớp thấy và sửa
 * được. Các vai trò quản lý kho thêm thẳng vào kho chung nên trường này bị bỏ
 * qua.
 */
const ownContentClassIdSchema = z.string().trim().min(1).max(128);

const assignmentPromptBaseSchema = z
	.object({
		skill: z.enum(ASSIGNMENT_SKILLS),
		part: z.string().trim().min(1).max(20),
		type: z.string().trim().max(20),
		title: z.string().trim().min(1).max(200),
		band: z.enum(ASSIGNMENT_BANDS),
		level: z.string().trim().max(100).optional(),
		source: z.string().trim().max(200),
		// Rich text (HTML string) — the meaningful cap is measured on the
		// plain text without markup; raw cap guards transport. intro/transcript/
		// note gain a leading trim of the HTML string (harmless around tags).
		prompt: richTextField(5000),
		passage: richTextField(20000),
		intro: richTextField(2000),
		transcript: richTextField(10000),
		cueTopic: z.string().trim().max(500),
		// cuePoints stays PLAIN text (one idea per line) — do not convert.
		cuePoints: z.string().max(2000),
		audioName: z.string().trim().max(200),
		audioUrl: z.string().trim().max(500).optional(),
		audioFileId: assignmentAudioFileIdSchema.nullable().optional(),
		imageUrl: z.string().trim().max(500).default(""),
		questions: z.array(assignmentQuestionSchema).max(40),
		/**
		 * Phase-02 FR2 — structured option bank for the bankable matching
		 * pairs (`ASSIGNMENT_OPTION_BANK_TYPES`). Every item must be 1–200
		 * chars after trim (empty rows never parse, even as drafts — the web
		 * editor mirrors this). Rules tying bank ↔ answers only gate `ready`;
		 * see the superRefine below.
		 */
		optionBank: z
			.array(optionBankItemSchema)
			.max(ASSIGNMENT_OPTION_BANK_MAX)
			.default([]),
		/**
		 * Ngân hàng cụm từ gợi ý (Word Bank) chỉ dành cho đề Speaking (tối đa 40
		 * mục, 1–200 ký tự). Optional (không `.default([])`) để PATCH không tự
		 * điền `[]` và giữ tương thích cho caller tạo đề không truyền key này.
		 */
		wordBank: z
			.array(z.string().trim().min(1).max(ASSIGNMENT_WORD_BANK_ITEM_MAX))
			.max(ASSIGNMENT_WORD_BANK_MAX)
			.optional(),
		note: richTextField(2000),
		status: z.enum(["draft", "ready"]),
		/** #574: phần Writing tuỳ chọn cho đề tự chấm — optional (không default)
		 * để AssignmentPromptCreate giữ tương thích ngược và PATCH phân biệt
		 * `undefined` (không chạm) với `null` (gỡ phần Writing). */
		writing: assignmentWritingSectionSchema.nullable().optional(),
	})
	.strict();

function validateClassifyOptionBankItems(
	ctx: z.RefinementCtx,
	optionBank: readonly string[],
	pathPrefix: readonly (string | number)[],
	checkDuplicates: boolean,
) {
	if (optionBank.length > CLASSIFY_COLUMN_MAX) {
		ctx.addIssue({
			code: "custom",
			path: [...pathPrefix],
			message: `classify supports at most ${CLASSIFY_COLUMN_MAX} columns`,
		});
	}
	const seenTitles = new Map<string, number>();
	for (const [index, raw] of optionBank.entries()) {
		if (hasLeadingEmptyClassifyTitle(raw)) {
			ctx.addIssue({
				code: "custom",
				path: [...pathPrefix, index],
				message: "column title is required before example",
			});
			continue;
		}
		const col = parseClassifyColumn(raw, index);
		if (!col.title) {
			ctx.addIssue({
				code: "custom",
				path: [...pathPrefix, index],
				message: "column title required",
			});
			continue;
		}
		if (col.title.length > CLASSIFY_TITLE_MAX) {
			ctx.addIssue({
				code: "custom",
				path: [...pathPrefix, index],
				message: `column title must be at most ${CLASSIFY_TITLE_MAX} characters`,
			});
		}
		if (col.example.length > CLASSIFY_EXAMPLE_MAX) {
			ctx.addIssue({
				code: "custom",
				path: [...pathPrefix, index],
				message: `column example must be at most ${CLASSIFY_EXAMPLE_MAX} characters`,
			});
		}
		if (checkDuplicates) {
			const normalized = normalizeClassifyColumnTitle(col.title);
			if (seenTitles.has(normalized)) {
				ctx.addIssue({
					code: "custom",
					path: [...pathPrefix, index],
					message: "duplicate classify column title",
				});
			} else {
				seenTitles.set(normalized, index);
			}
		}
	}
}

function validateQuestionChoices(
	ctx: z.RefinementCtx,
	questions: ReadonlyArray<{
		type?: string | null;
		opts?: readonly string[] | null;
		answer: string;
	}>,
	fallbackType: string,
	allowExtendedBankChoices = false,
) {
	for (const [index, question] of questions.entries()) {
		const effectiveType = question.type ?? fallbackType;
		const kind = answerKindByType[effectiveType] ?? null;
		if (!kind) continue;
		const optsError = mcqOptionsIssue(kind, question.opts);
		if (optsError) {
			ctx.addIssue({
				code: "custom",
				path: ["questions", index, "opts"],
				message: optsError,
			});
		}
		const allowed =
			allowExtendedBankChoices && effectiveType !== CLASSIFY_TYPE
				? extendedAnswerChoices(kind)
				: effectiveAnswerChoices(kind, question.opts);
		const validChoices =
			kind === "mcq4" || kind === "mcq3"
				? effectiveAnswerChoices(kind, question.opts)
				: allowed;
		if (question.answer && !validChoices.includes(question.answer)) {
			ctx.addIssue({
				code: "custom",
				path: ["questions", index, "answer"],
				message: "invalid answer choice",
			});
		}
	}
}

export const assignmentPromptCreateSchema = assignmentPromptBaseSchema
	.extend({
		copyAudioFromPromptId: z.string().trim().min(1).max(128).optional(),
		classId: ownContentClassIdSchema.optional(),
	})
	.strict()
	.superRefine((value, ctx) => {
		const config = ASSIGNMENT_PART_TYPES[value.skill];
		if (!config.parts.includes(value.part)) {
			ctx.addIssue({ code: "custom", path: ["part"], message: "invalid part" });
			return;
		}
		const partTypes = config.types[value.part] ?? [];
		if (value.status === "ready") {
			if (!value.type || !partTypes.includes(value.type)) {
				ctx.addIssue({
					code: "custom",
					path: ["type"],
					message: "invalid type",
				});
			}
		} else if (value.skill === "writing") {
			if (value.type && !partTypes.includes(value.type)) {
				ctx.addIssue({
					code: "custom",
					path: ["type"],
					message: "invalid type",
				});
			}
		} else if (!value.type || !partTypes.includes(value.type)) {
			ctx.addIssue({ code: "custom", path: ["type"], message: "invalid type" });
		}
		// Đề trộn dạng: type riêng của câu phải thuộc catalog type của part,
		// đồng thời cô lập hoàn toàn `classify` khỏi các dạng bài khác (AC-8).
		for (const [index, question] of value.questions.entries()) {
			if (question.type && !partTypes.includes(question.type)) {
				ctx.addIssue({
					code: "custom",
					path: ["questions", index, "type"],
					message: "invalid type",
				});
			}
			const optionsIssue = otherTypeOptionsIssue(
				question.type ?? value.type,
				question.opts,
			);
			if (optionsIssue) {
				ctx.addIssue({
					code: "custom",
					path: ["questions", index, "opts"],
					message: optionsIssue,
				});
			}
			const imageIssue = otherPartImageIssue({
				skill: value.skill,
				part: value.part,
				type: value.type,
				questionType: question.type,
			});
			if (imageIssue) {
				ctx.addIssue({
					code: "custom",
					path: ["questions", index, "type"],
					message: imageIssue,
				});
			}
			if (value.type === CLASSIFY_TYPE) {
				if (question.type && question.type !== CLASSIFY_TYPE) {
					ctx.addIssue({
						code: "custom",
						path: ["questions", index, "type"],
						message: "classify prompts cannot mix with other question types",
					});
				}
			} else if (question.type === CLASSIFY_TYPE) {
				ctx.addIssue({
					code: "custom",
					path: ["questions", index, "type"],
					message: "classify questions require prompt type classify",
				});
			}
		}
		if (value.type === CLASSIFY_TYPE) {
			validateClassifyOptionBankItems(
				ctx,
				value.optionBank,
				["optionBank"],
				value.status === "ready",
			);
		}
		const auto =
			value.skill === "reading" ||
			value.skill === "listening" ||
			value.skill === "grammar" ||
			value.skill === "vocabulary";
		if (!auto && value.questions.length)
			ctx.addIssue({
				code: "custom",
				path: ["questions"],
				message: "questions only apply to reading or listening",
			});
		if (!auto && value.writing != null)
			ctx.addIssue({
				code: "custom",
				path: ["writing"],
				message: "writing section only applies to auto-graded skills",
			});
		if (value.skill === "writing" && isEmptyRichText(value.prompt))
			ctx.addIssue({
				code: "custom",
				path: ["prompt"],
				message: "prompt required",
			});
		if (value.skill === "reading") {
			if (isEmptyRichText(value.passage))
				ctx.addIssue({
					code: "custom",
					path: ["passage"],
					message: "passage required",
				});
			if (
				value.questions.length < 1 ||
				!value.questions.some((question) => question.stem.trim())
			)
				ctx.addIssue({
					code: "custom",
					path: ["questions"],
					message: "question stem required",
				});
		}
		if (value.skill === "listening") {
			if (
				value.questions.length < 1 ||
				!value.questions.some((question) => question.stem.trim())
			)
				ctx.addIssue({
					code: "custom",
					path: ["questions"],
					message: "question stem required",
				});
			const hasRealAudio = Boolean(
				value.audioFileId ||
					(value.audioUrl ?? "").trim() ||
					value.copyAudioFromPromptId,
			);
			if (value.status === "ready" && !hasRealAudio)
				ctx.addIssue({
					code: "custom",
					path: ["audioName"],
					message: "audio required when ready",
				});
		}
		if (value.skill === "grammar" || value.skill === "vocabulary") {
			if (
				value.questions.length < 1 ||
				!value.questions.some((question) => question.stem.trim())
			)
				ctx.addIssue({
					code: "custom",
					path: ["questions"],
					message: "question stem required",
				});
		}
		// Phase-04 FR2 — image-based pairs are (skill, type)-qualified:
		// reading `diagram` + listening `map`. Writing task1 shares the `map`
		// type id and must NEVER be gated on image/pin (red-team #1). Ready
		// prompts on these pairs need the image AND a pin on every question —
		// a key without a place on the image is the old blind-text behavior.
		if (isImageBasedType(value.skill, value.type)) {
			if (value.status === "ready" && !value.imageUrl.trim())
				ctx.addIssue({
					code: "custom",
					path: ["imageUrl"],
					message: "image required when ready",
				});
			if (value.status === "ready") {
				for (const [index, question] of value.questions.entries()) {
					if (!question.pin)
						ctx.addIssue({
							code: "custom",
							path: ["questions", index, "pin"],
							message: "pin required when ready",
						});
				}
			}
		}
		if (value.imageUrl && !isAssignmentImageUrl(value.imageUrl))
			ctx.addIssue({
				code: "custom",
				path: ["imageUrl"],
				message: "imageUrl must be an https URL",
			});
		if (value.audioUrl?.trim()) {
			if (value.skill !== "listening") {
				ctx.addIssue({
					code: "custom",
					path: ["audioUrl"],
					message: "audioUrl only applies to listening prompts",
				});
			} else if (!isAllowedStudyPackAudioUrl(value.audioUrl)) {
				ctx.addIssue({
					code: "custom",
					path: ["audioUrl"],
					message: "invalid listening audioUrl",
				});
			}
		}
		if (value.audioFileId != null && value.skill !== "listening") {
			ctx.addIssue({
				code: "custom",
				path: ["audioFileId"],
				message: "audioFileId only applies to listening prompts",
			});
		}
		if (value.copyAudioFromPromptId && value.skill !== "listening") {
			ctx.addIssue({
				code: "custom",
				path: ["copyAudioFromPromptId"],
				message: "copyAudioFromPromptId only applies to listening prompts",
			});
		}
		if (auto && value.status === "ready") {
			for (const [index, question] of value.questions.entries()) {
				const effectiveType = question.type ?? value.type;
				if (
					!question.stem.trim() ||
					(effectiveType === CLASSIFY_TYPE && isEmptyRichText(question.stem))
				)
					ctx.addIssue({
						code: "custom",
						path: ["questions", index, "stem"],
						message: "stem required when ready",
					});
				if (
					effectiveType === "gap" &&
					question.stem.trim() &&
					countPromptBlanks(question.stem) !== 1
				)
					ctx.addIssue({
						code: "custom",
						path: ["questions", index, "stem"],
						message: "gap question requires exactly one blank (____)",
					});
				if (!question.answer.trim())
					ctx.addIssue({
						code: "custom",
						path: ["questions", index, "answer"],
						message: "answer required when ready",
					});
			}
		}
		if (value.skill === "speaking") {
			if (value.part === "part2" && !value.cueTopic.trim())
				ctx.addIssue({
					code: "custom",
					path: ["cueTopic"],
					message: "cue topic required",
				});
			if (value.part !== "part2" && isEmptyRichText(value.prompt))
				ctx.addIssue({
					code: "custom",
					path: ["prompt"],
					message: "prompt required",
				});
		}
		if ((value.wordBank?.length ?? 0) > 0 && value.skill !== "speaking") {
			ctx.addIssue({
				code: "custom",
				path: ["wordBank"],
				message: "wordBank only applies to speaking prompts",
			});
		}
		// Answer-choice validation theo type HIỆU DỤNG của từng câu (type câu
		// ?? type prompt) — đề trộn dạng chấm khớp kind của câu chứa nó.
		validateQuestionChoices(
			ctx,
			value.questions,
			value.type,
			value.optionBank.length > 0,
		);
		// Phase-02 FR2 — option bank rules. Bankable is (skill, type)-qualified
		// (red-team #1): writing task1 shares the `map` type id but is NOT
		// bankable, so a bank arriving there is rejected outright. The 2..8 /
		// ≥ questions / label-in-bank / sentend-distinct rules gate `ready`
		// only — drafts may carry a partial bank while the teacher is keying.
		// #286: đề trộn dạng — bank áp khi type ĐỀ hoặc bất kỳ CÂU bankable
		// (`optionBankKindFor`); câu tự do trong đề trộn không bị ép nhãn.
		const bankKind = optionBankKindFor(
			value.skill,
			value.type,
			value.questions.map((question) => question.type),
		);
		if (!bankKind) {
			if (value.optionBank.length > 0)
				ctx.addIssue({
					code: "custom",
					path: ["optionBank"],
					message: "optionBank only applies to bankable matching types",
				});
		} else if (value.status === "ready") {
			const { optionBank } = value;
			// Chỉ những câu có kind hiệu dụng trùng bankKind dùng bank này.
			const bankQuestions = value.questions
				.map((question, index) => ({ question, index }))
				.filter(
					({ question }) =>
						answerKindByType[question.type ?? value.type] === bankKind,
				);
			const isClassifyPrompt = value.type === CLASSIFY_TYPE;
			const reuseAllowed =
				isClassifyPrompt ||
				(bankQuestions.length > 0 &&
					bankQuestions.every(({ question }) =>
						allowsOptionBankReuse(question.type ?? value.type),
					));
			if (
				optionBank.length < CLASSIFY_COLUMN_MIN ||
				optionBank.length > ASSIGNMENT_OPTION_BANK_MAX ||
				(!reuseAllowed && optionBank.length < bankQuestions.length)
			)
				ctx.addIssue({
					code: "custom",
					path: ["optionBank"],
					message: reuseAllowed
						? `bank must have ${CLASSIFY_COLUMN_MIN}–${ASSIGNMENT_OPTION_BANK_MAX} items`
						: `bank must have ${CLASSIFY_COLUMN_MIN}–${ASSIGNMENT_OPTION_BANK_MAX} items and cover every bankable question`,
				});
			if (!reuseAllowed && bankQuestions.length > ASSIGNMENT_OPTION_BANK_MAX)
				ctx.addIssue({
					code: "custom",
					path: ["questions"],
					message: `bankable types allow at most ${ASSIGNMENT_OPTION_BANK_MAX} questions (label alphabet size)`,
				});
			const labels = ASSIGNMENT_ANSWER_CHOICES[bankKind];
			const used = new Set<string>();
			for (const { question, index } of bankQuestions) {
				if (!question.answer.trim()) continue;
				const labelIndex = labels.indexOf(question.answer as never);
				if (labelIndex < 0 || labelIndex >= optionBank.length)
					ctx.addIssue({
						code: "custom",
						path: ["questions", index, "answer"],
						message: "answer must be a label inside the option bank",
					});
				const effectiveType = question.type ?? value.type;
				if (effectiveType === CLASSIFY_TYPE && question.alts.trim()) {
					const altsError = validateClassifyAlts(
						question.answer,
						question.alts,
						optionBank.length,
					);
					if (altsError) {
						ctx.addIssue({
							code: "custom",
							path: ["questions", index, "alts"],
							message: altsError,
						});
					}
				}
				if (effectiveType === "sentend") {
					// Formal-format rule: sentend uses each option exactly once;
					// features and the other matching kinds may reuse labels.
					if (used.has(question.answer))
						ctx.addIssue({
							code: "custom",
							path: ["questions", index, "answer"],
							message: "duplicate answer — each option is used once",
						});
					used.add(question.answer);
				}
			}
		}
	});
export type AssignmentPromptCreate = z.infer<
	typeof assignmentPromptCreateSchema
>;

/**
 * PATCH /assignments/prompts/:id (full-test builder phase-2): partial của
 * create, giữ validate từng question (inner schema strict + answer choice
 * theo `type` khi body có). `skill`/`part` KHÔNG patch được — legacy
 * `task`/`genre` derive từ chúng lúc create, đổi là lệch round-trip; các
 * rule phụ thuộc skill (part/type membership, questions-per-skill, ready
 * gating) cần row DB nên route kiểm sau khi load prompt theo org.
 */
export const assignmentPromptUpdateSchema = assignmentPromptBaseSchema
	.omit({ skill: true, part: true })
	.extend({
		imageUrl: z.string().trim().max(500),
		optionBank: z.array(optionBankItemSchema).max(ASSIGNMENT_OPTION_BANK_MAX),
	})
	.partial()
	.strict()
	.superRefine((value, ctx) => {
		if (value.imageUrl && !isAssignmentImageUrl(value.imageUrl))
			ctx.addIssue({
				code: "custom",
				path: ["imageUrl"],
				message: "imageUrl must be an https URL",
			});
		// Answer-choice theo type HIỆU DỤNG từng câu (mirror create — #286):
		// ép kind của type prompt lên mọi câu sẽ false-reject đề trộn dạng
		// (prompt tfng + câu note answer tự do) ngay tại schema, mù field.
		if (value.audioUrl?.trim() && !isAllowedStudyPackAudioUrl(value.audioUrl))
			ctx.addIssue({
				code: "custom",
				path: ["audioUrl"],
				message: "invalid listening audioUrl",
			});
		if (value.questions) {
			if (value.type !== undefined) {
				for (const [index, question] of value.questions.entries()) {
					if (value.type === CLASSIFY_TYPE) {
						if (question.type && question.type !== CLASSIFY_TYPE) {
							ctx.addIssue({
								code: "custom",
								path: ["questions", index, "type"],
								message:
									"classify prompts cannot mix with other question types",
							});
						}
					} else if (question.type === CLASSIFY_TYPE) {
						ctx.addIssue({
							code: "custom",
							path: ["questions", index, "type"],
							message: "classify questions require prompt type classify",
						});
					}
				}
			}
			validateQuestionChoices(ctx, value.questions, value.type ?? "");
		}
		if (value.type === CLASSIFY_TYPE && value.optionBank !== undefined) {
			validateClassifyOptionBankItems(
				ctx,
				value.optionBank,
				["optionBank"],
				value.status === "ready",
			);
		}
	});
export type AssignmentPromptUpdate = z.infer<
	typeof assignmentPromptUpdateSchema
>;

/**
 * Mã 409 khóa nội dung của PATCH /assignments/prompts/:id (#630). Server trả
 * kèm `code` trong body lỗi; web tra ánh xạ thông báo theo mã này.
 */
export const ASSIGNMENT_PROMPT_ERROR_CODES = {
	/** Đề đã có quiz_attempt — trường nội dung không được đổi. */
	CONTENT_LOCKED: "PROMPT_CONTENT_LOCKED",
	/** Phần Writing bị khóa vì đề đã giao / nằm trong bộ đề, study pack. */
	WRITING_SECTION_LOCKED: "WRITING_SECTION_LOCKED",
	/** Chỉ cho phép xóa bản nháp; đề ready không được xóa. */
	DELETE_NOT_DRAFT: "PROMPT_DELETE_NOT_DRAFT",
	/** Đề đang được tham chiếu ở lớp học, bộ đề thi hoặc bộ đề tự học. */
	DELETE_REFERENCED: "PROMPT_DELETE_REFERENCED",
	/** Bài thay thế không dùng được ở mọi nơi đang gắn bản nháp. */
	REPLACEMENT_INVALID: "PROMPT_REPLACEMENT_INVALID",
	/** Mọi nơi đang dùng bản nháp đều đã có bài làm nên phải giữ đề cũ. */
	REPLACEMENT_LOCKED: "PROMPT_REPLACEMENT_LOCKED",
	/** Bài thay thế đã có sẵn trong cùng ngày của một Self Study Plan. */
	REPLACEMENT_CONFLICT: "PROMPT_REPLACEMENT_CONFLICT",
	/** Số bản làm dở sẽ bị xóa nhiều hơn số giáo viên đã được cảnh báo. */
	REPLACEMENT_IN_PROGRESS: "PROMPT_REPLACEMENT_IN_PROGRESS",
	/** File nghe upload không hợp lệ hoặc không còn tồn tại trong kho lưu trữ. */
	INVALID_AUDIO_FILE: "INVALID_AUDIO_FILE",
	/** Kho lưu trữ file nghe tạm thời chưa sẵn sàng. */
	AUDIO_STORAGE_UNAVAILABLE: "AUDIO_STORAGE_UNAVAILABLE",
} as const;
export type AssignmentPromptErrorCode =
	(typeof ASSIGNMENT_PROMPT_ERROR_CODES)[keyof typeof ASSIGNMENT_PROMPT_ERROR_CODES];

/** POST /assignments/prompts/:id/replace — thay bản nháp đang dùng rồi xóa nó. */
export const assignmentPromptReplaceSchema = z
	.object({
		replacementId: z.string().trim().min(1).max(200),
		/** Số bản làm dở giáo viên đã được cảnh báo là sẽ bị xóa. */
		confirmedInProgressCount: z.number().int().min(0),
	})
	.strict();
export type AssignmentPromptReplace = z.infer<
	typeof assignmentPromptReplaceSchema
>;

/** GET /assignments/prompts/:id/usage — những nơi đang gắn một đề. */
export interface AssignmentPromptUsage {
	classAssignments: {
		id: string;
		classId: string;
		className: string;
		sessionDate: string | null;
		due: string;
		/** Tên Self Study Plan khi lượt giao sinh ra từ bộ đó. */
		studyPackTitle: string | null;
		/** Đã có học viên nộp bài — giữ đề cũ. */
		locked: boolean;
		inProgressCount: number;
	}[];
	tests: {
		id: string;
		title: string;
		part: string;
		/** Đã có lượt làm bộ đề — giữ đề cũ. */
		locked: boolean;
	}[];
	studyPacks: {
		id: string;
		/** null khi bộ thuộc trung tâm khác. */
		title: string | null;
		dayIndex: number;
	}[];
}

export interface AssignmentPromptReplaceResponse {
	id: string;
	/** Số nơi đã chuyển sang bài thay thế. */
	updated: number;
	/** Số nơi vẫn giữ bản nháp cũ. */
	skipped: number;
	/** 1 khi bản nháp đã bị xóa, 0 khi còn nơi giữ nó. */
	deleted: number;
	deletedDraftCount: number;
}

/**
 * Mã 409 khóa parts của PUT /assignments/tests/:id/parts (#633). Server trả
 * kèm `code` trong body lỗi; web tra ánh xạ thông báo theo mã này.
 */
export const ASSIGNMENT_TEST_ERROR_CODES = {
	/** Bộ đề đã có học viên làm bài (quiz_attempt) — không được thay đổi hoặc gỡ part. */
	PARTS_LOCKED: "TEST_PARTS_LOCKED",
} as const;
export type AssignmentTestErrorCode =
	(typeof ASSIGNMENT_TEST_ERROR_CODES)[keyof typeof ASSIGNMENT_TEST_ERROR_CODES];

/**
 * Full test CRUD (design "IELTS Full Test Builder"). `timeLimitSeconds`
 * null = không giới hạn (Writing/Speaking); cap 3*3600 = full IELTS timed
 * paper. Parts KHÔNG nằm ở create — dùng PUT parts riêng (replace-all).
 */
export const assignmentTestCreateSchema = z
	.object({
		title: z.string().trim().min(1).max(200),
		description: richTextField(2000).optional(),
		skill: z.enum(ASSIGNMENT_TEST_SKILLS),
		timeLimitSeconds: z
			.number()
			.int()
			.gt(0)
			.max(3 * 3600)
			.nullable(),
		collection: z.string().trim().max(200).optional(),
		testGroup: z.string().trim().max(100).optional(),
		classId: ownContentClassIdSchema.optional(),
	})
	.strict();
export type AssignmentTestCreate = z.infer<typeof assignmentTestCreateSchema>;

/** Meta/status update — partial của create; parts đổi qua parts-set riêng. */
export const assignmentTestUpdateSchema = assignmentTestCreateSchema
	.omit({ classId: true })
	.partial()
	.extend({ status: z.enum(["draft", "ready"]).optional() })
	.strict();
export type AssignmentTestUpdate = z.infer<typeof assignmentTestUpdateSchema>;

/**
 * Replace-all parts body (PUT /assignments/tests/:id/parts). Slot id phải
 * thuộc UNION các preset và slot của bộ tự do (slot id toàn cục duy nhất);
 * membership theo skill CỦA TEST và cap "≤ số slot preset" do service kiểm (có
 * test.skill từ DB). Contract chặn: slot lạ, trùng part, quá số phần tối đa (4
 * khi có slot preset, vì listening là preset lớn nhất).
 */
export const assignmentTestPartsSetSchema = z
	.array(
		z
			.object({
				part: z.string().trim().min(1).max(20),
				promptId: z.string().trim().min(1).max(100),
				qStartOverride: z.number().int().gt(0).optional(),
			})
			.strict(),
	)
	.max(ASSIGNMENT_TEST_OTHER_MAX_PARTS)
	.superRefine((parts, ctx) => {
		const presetSlots = new Set(
			Object.values(ASSIGNMENT_TEST_PRESETS).flatMap((preset) =>
				preset.slots.map((slot) => slot.part),
			),
		);
		if (parts.length > 4 && parts.some(({ part }) => presetSlots.has(part))) {
			ctx.addIssue({ code: "custom", message: "too many parts" });
		}
		const seen = new Set<string>();
		for (const [index, item] of parts.entries()) {
			if (
				!presetSlots.has(item.part) &&
				!ASSIGNMENT_TEST_OTHER_SLOTS.includes(item.part)
			) {
				ctx.addIssue({
					code: "custom",
					path: [index, "part"],
					message: "invalid part slot",
				});
				continue;
			}
			if (seen.has(item.part)) {
				ctx.addIssue({
					code: "custom",
					path: [index, "part"],
					message: "duplicate part",
				});
				continue;
			}
			seen.add(item.part);
		}
	});
export type AssignmentTestPartsSet = z.infer<
	typeof assignmentTestPartsSetSchema
>;

/** Phản hồi của `PUT /api/assignments/tests/:id/parts`. */
export interface AssignmentTestPartsSavedResponse {
	id: string;
	/**
	 * Mã các đề thật sự được gắn, cùng thứ tự và số lượng với danh sách đã gửi. Mã
	 * khác với mã đã gửi khi đề riêng của giáo viên khác được chép lại cho bộ đề:
	 * lần sửa và lần lưu sau phải dùng mã này.
	 */
	promptIds: string[];
}

export const CLASS_ASSIGNMENT_TARGET_SCOPES = ["class", "selected"] as const;
export type ClassAssignmentTargetScope =
	(typeof CLASS_ASSIGNMENT_TARGET_SCOPES)[number];

/** Số đề tối đa có thể chọn giao trong một lần qua POST /classes/:id/assignments/bulk. */
export const CLASS_ASSIGNMENT_BULK_MAX_PROMPTS = 20;

export const CLASS_ASSIGNMENT_ERROR_CODES = {
	ASSIGNMENT_LIMIT_REACHED: "ASSIGNMENT_LIMIT_REACHED",
	PROMPT_NOT_READY: "PROMPT_NOT_READY",
	PROMPT_NOT_FOUND: "PROMPT_NOT_FOUND",
	PROMPT_OPTION_BANK_INVALID: "PROMPT_OPTION_BANK_INVALID",
	DUPLICATE_PROMPTS: "DUPLICATE_PROMPTS",
	INVALID_SESSION: "INVALID_SESSION",
	/** Ngày hạn nộp không hợp lệ lịch, sai định dạng hoặc ở quá khứ theo giờ VN. */
	INVALID_DATE: "INVALID_DATE",
	/** Giờ hạn nộp trong ngày hôm nay đã trôi qua so với thời điểm hiện tại (trừ 23:59). */
	PAST_TIME: "PAST_TIME",
	/** Lượt giao đã có ít nhất một học viên nộp bài nên không thể thu hồi. */
	HAS_SUBMISSIONS: "ASSIGNMENT_HAS_SUBMISSIONS",
	/** Lượt giao không tồn tại hoặc không thuộc lớp/tổ chức. */
	NOT_FOUND: "ASSIGNMENT_NOT_FOUND",
	/** Hạn nộp không sau giờ bắt đầu buổi thi, tức là hết hạn trước khi bài mở. */
	DUE_BEFORE_RELEASE: "DUE_BEFORE_RELEASE",
	/** Bộ đề không tồn tại hoặc người giao không đọc được. */
	TEST_NOT_FOUND: "TEST_NOT_FOUND",
	/** Bộ đề chưa gắn đề nào. */
	TEST_EMPTY: "TEST_EMPTY",
	/** Khóa giao bộ đề đã dùng cho một lớp khác. */
	TEST_DELIVERY_CONFLICT: "TEST_DELIVERY_CONFLICT",
	/** Bài là một phần của bộ đề đã giao: phải thu hồi cả bộ bằng đúng khóa giao. */
	ASSIGNMENT_IN_TEST: "ASSIGNMENT_IN_TEST",
} as const;
export type ClassAssignmentErrorCode =
	(typeof CLASS_ASSIGNMENT_ERROR_CODES)[keyof typeof CLASS_ASSIGNMENT_ERROR_CODES];

const classAssignmentBaseFields = {
	due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
	dueTime: z.string().regex(TIME_REGEX).optional(),
	note: z.string().trim().max(2000).default(""),
	studentIds: z.array(z.string().trim().min(1)).min(1).max(100),
	/** Ngày buổi học (yyyy-mm-dd) nếu gắn bài tập vào buổi cụ thể; null/vắng = bài tập chung của lớp. */
	sessionDate: z
		.string()
		.regex(/^\d{4}-\d{2}-\d{2}$/)
		.nullable()
		.optional(),
	targetScope: z.enum(CLASS_ASSIGNMENT_TARGET_SCOPES).optional(),
};

/**
 * Giao đề ngân hàng cho lớp (#208, #572). `due` là ISO yyyy-mm-dd; `dueTime`
 * tùy chọn là giờ 24h `HH:MM` theo múi giờ Việt Nam (mặc định `"23:59"` khi
 * vắng mặt để tương thích ngược với caller cũ). Kiểm tra ngày/giờ quá khứ theo
 * giờ VN nằm ở route sau `parseStartDateStrict`. studentIds ≤ 100/lượt.
 */
export const classAssignmentCreateSchema = z
	.object({
		promptId: z.string().trim().min(1).max(100),
		...classAssignmentBaseFields,
	})
	.strict();
export type ClassAssignmentCreate = z.infer<typeof classAssignmentCreateSchema>;

/**
 * Giao nhiều đề ngân hàng cho lớp trong một lần (tối đa 20 đề/lượt).
 */
export const classAssignmentBulkCreateSchema = z
	.object({
		promptIds: z
			.array(z.string().trim().min(1).max(100))
			.min(1)
			.max(CLASS_ASSIGNMENT_BULK_MAX_PROMPTS),
		...classAssignmentBaseFields,
	})
	.strict();
export type ClassAssignmentBulkCreate = z.infer<
	typeof classAssignmentBulkCreateSchema
>;

export const classAssignmentBulkCreatedResponseSchema = z
	.object({
		ids: z.array(z.string().min(1)).min(1),
		count: z.number().int().min(1),
		examLock: z.object({ opensAt: z.string().nullable() }).nullable(),
	})
	.strict();
export type ClassAssignmentBulkCreatedResponse = z.infer<
	typeof classAssignmentBulkCreatedResponseSchema
>;

/**
 * Giao cả bộ đề cho một lớp: mỗi phần thành một bài giao, dùng chung
 * `deliveryKey`. Khóa do client sinh, mỗi lớp một khóa; gửi lại cùng khóa nhận
 * lại kết quả cũ thay vì giao thêm lần nữa.
 */
export const classTestAssignSchema = z
	.object({
		testId: z.string().trim().min(1).max(100),
		deliveryKey: z.string().uuid(),
		...classAssignmentBaseFields,
	})
	.strict();
export type ClassTestAssign = z.infer<typeof classTestAssignSchema>;

export interface ClassTestAssignedResponse
	extends ClassAssignmentBulkCreatedResponse {
	deliveryKey: string;
	/** Chỉ có khi khóa đã được dùng: hạn của lượt đã giao, có thể khác hạn vừa gửi. */
	dueAt?: string | null;
}

/** Bài giao là một phần của bộ đề. Các phần cùng `key` được giao một lượt. */
export const testDeliverySchema = z.object({
	key: z.string(),
	title: z.string(),
	/** Thứ tự phần, tính từ 0. */
	position: z.number().int().min(0),
});
export type TestDelivery = z.infer<typeof testDeliverySchema>;

/** `examLock` null: học viên thấy đề ngay; khác null: đề đang được giữ. */
export interface ClassAssignmentCreatedResponse {
	id: string;
	examLock: ClassAssignmentExamLock | null;
}

/** Bổ sung học viên đang học vào một lượt giao đề thường đã tồn tại (tối đa 100 HV/lần). */
export const classAssignmentAddTargetsSchema = z
	.object({
		studentIds: z.array(z.string().trim().min(1)).min(1).max(100),
	})
	.strict();
export type ClassAssignmentAddTargets = z.infer<
	typeof classAssignmentAddTargetsSchema
>;

/** Giáo viên mở sớm bài của buổi thi cho cả lớp. */
export const classAssignmentReleaseSchema = z
	.object({
		assignmentIds: z
			.array(z.string().trim().min(1).max(100))
			.min(1)
			.max(CLASS_ASSIGNMENT_BULK_MAX_PROMPTS),
	})
	.strict();
export type ClassAssignmentRelease = z.infer<
	typeof classAssignmentReleaseSchema
>;

export interface ClassAssignmentReleaseResponse {
	/** Các bài lượt này vừa mở; bài đã mở từ trước không có mặt. */
	releasedIds: string[];
	notifiedStudentCount: number;
}

/**
 * Bài của buổi thi học viên chưa thấy. `opensAt` là giờ tự mở theo lịch hiện
 * tại; null khi buổi đã hủy, dời hoặc không còn là buổi thi: chỉ giáo viên mở được.
 */
export interface ClassAssignmentExamLock {
	opensAt: string | null;
}

export interface ClassAssignmentRecallResponse {
	id: string;
	deletedDraftCount: number;
}

/**
 * Cập nhật hạn nộp (ngày + giờ VN) cho lượt giao bài tập thường (`class_study_pack_id IS NULL`).
 * - `due`: ISO `yyyy-mm-dd` bắt buộc; kiểm tra ngày lịch thực & >= todayVN ở service.
 * - `dueTime`: giờ 24h `HH:MM` theo múi giờ Việt Nam (tùy chọn, mặc định `"23:59"`).
 * - `notifyStudents`: tùy chọn, mặc định `true` — gửi thông báo `assignment_deadline_updated`
 *   cho học viên đang học chưa nộp bài khi có thay đổi thực sự.
 */
export const classAssignmentDeadlineUpdateSchema = z
	.object({
		due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		dueTime: z.string().regex(TIME_REGEX).optional(),
		notifyStudents: z.boolean().optional(),
	})
	.strict();
export type ClassAssignmentDeadlineUpdate = z.infer<
	typeof classAssignmentDeadlineUpdateSchema
>;

export const classAssignmentDeadlineUpdateResponseSchema = z
	.object({
		id: z.string().min(1),
		classId: z.string().min(1),
		due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		dueAt: z.string().datetime(),
		previousDue: z.string(),
		previousDueAt: z.string().datetime().nullable(),
		changed: z.boolean(),
		notifiedStudentCount: z.number().int().min(0),
	})
	.strict();
export type ClassAssignmentDeadlineUpdateResponse = z.infer<
	typeof classAssignmentDeadlineUpdateResponseSchema
>;

/** Feedback is teacher-authored and may contain sensitive education data. */
export const commentBankCreateSchema = z
	.object({
		text: z.string().trim().min(1).max(2000),
		operationId: z.string().uuid(),
	})
	.strict();
export type CommentBankCreate = z.infer<typeof commentBankCreateSchema>;

/**
 * Weekly parent-report creation (#173). A "sent" report requires content —
 * an empty send would create a log entry for a message that never existed.
 * Drafts may be empty; `channel` is metadata only (no real delivery yet).
 */
export const reportCreateSchema = z
	.object({
		studentId: z.string().min(1),
		period: z.string().trim().min(1).max(120),
		content: z.string().max(4000),
		channel: z.enum(["Zalo OA", "Email"]),
		status: z.enum(["draft", "sent"]),
	})
	.strict()
	.refine((v) => v.status !== "sent" || v.content.trim().length > 0, {
		message: "content required when sending",
	});
export type ReportCreate = z.infer<typeof reportCreateSchema>;

/**
 * Scheduled-lesson status actions (Wave 4) — NOT syllabus_lesson (invariant 5).
 * The body is exactly `{}`: the target status comes from the endpoint, never
 * the client; anything else is rejected so a forged `status` cannot ride along.
 */
export const lessonActionSchema = z.object({}).strict();
export type LessonAction = z.infer<typeof lessonActionSchema>;

/**
 * TOS-7 (issue #440) — trạng thái điểm danh chi tiết trên dòng `lesson`.
 * Đây là CHÍNH SÁCH MỚI do user chốt (Validation Session 1, 2026-10-26):
 * vắng không phép trừ 1 buổi, vắng có phép không trừ. Setting cũ
 * `unexcused_deduct` trong `workspace_settings` là tombstone (#321) và
 * chưa từng được enforce (chỉ echo ở form Cài đặt, commit `603e05b3`) —
 * không đọc lại; cấu hình theo tổ chức cần một bảng preference mới.
 */
export const UNEXCUSED_CONSUMES_SESSION = true;

/** #948 — Hạn mức tối đa số buổi "Vắng dời buổi" (`excused_shift`) cho mỗi enrollment. */
export const EXCUSED_SHIFT_QUOTA = 3;

export const ATTENDANCE_STATUSES = [
	"present",
	"late",
	"excused_shift",
	"unexcused",
	"excused",
] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
export const attendanceStatusSchema = z.enum(ATTENDANCE_STATUSES);

/**
 * Ánh xạ D2 — trạng thái điểm danh quyết `lesson.status`, tức quyết số
 * buổi đã học của gói (invariant 6):
 * - present / late / unexcused (`Vắng không bù`) → `completed` (trừ buổi gói)
 * - excused_shift (`Vắng dời buổi`, ≤ 3 buổi/enrollment) → `absent` (không trừ buổi, sinh buổi bù cuối khóa)
 * - excused (`Bảo lưu buổi`) → `absent` (không trừ buổi, không tính hạn mức 3, không sinh buổi bù)
 * Hàm thuần duy nhất để server và test dùng chung, không viết chuỗi rời.
 */
export function lessonStatusForAttendance(
	attendance: AttendanceStatus,
): "completed" | "absent" {
	if (attendance === "excused" || attendance === "excused_shift") {
		return "absent";
	}
	if (attendance === "unexcused" && !UNEXCUSED_CONSUMES_SESSION) {
		return "absent";
	}
	return "completed";
}

/**
 * Body của PUT /api/lessons/:id/attendance — lưu/cập nhật điểm danh cho 1
 * học viên ở 1 buổi học có ngày (dùng cho modal lớp học và popup /schedule).
 */
export const singleLessonAttendanceSaveSchema = z
	.object({
		attendance: attendanceStatusSchema,
		note: z.string().trim().max(255).optional(),
	})
	.strict();
export type SingleLessonAttendanceSave = z.infer<
	typeof singleLessonAttendanceSaveSchema
>;

/**
 * Body của PUT /api/classes/:id/sessions/:date/attendance — lưu điểm danh
 * cả ca trong một request. Đủ sĩ số do server kiểm (đối chiếu roster của
 * bucket, thiếu → 422 incomplete-roster, thừa → 422 unknown-lesson).
 */
export const sessionAttendanceSaveSchema = z
	.object({
		entries: z
			.array(
				z
					.object({
						lessonId: z.string().min(1),
						attendance: attendanceStatusSchema,
						note: z.string().trim().max(255).default(""),
					})
					.strict(),
			)
			.min(1),
	})
	.strict()
	.refine(
		(v) => new Set(v.entries.map((e) => e.lessonId)).size === v.entries.length,
		{ message: "lessonId trùng" },
	);
export type SessionAttendanceSave = z.infer<typeof sessionAttendanceSaveSchema>;

/**
 * Response của GET /api/attendance/daily?date= — danh sách ca học trong
 * ngày. Bucket định danh theo `(classId, date)` (invariant "one physical
 * session"); `time`/`dur` là field hiển thị lấy từ các dòng trong bucket.
 * `students[].lessonId` null với lớp legacy (date IS NULL — chỉ xem, D4);
 * `attendance` null với dòng cũ (`completed+NULL` hiển thị default
 * "present", `absent+NULL` hiển thị "Chưa rõ" — không coerce dữ liệu).
 */
export const dailyAttendanceResponseSchema = z
	.object({
		date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		sessions: z.array(
			z
				.object({
					classId: z.string().min(1),
					className: z.string(),
					time: z.string(),
					dur: z.number().int().min(1),
					mode: z.enum(["dated", "legacy"]),
					recorded: z.boolean(),
					/** #694: lớp đang tạm dừng — UI hiển thị badge Tạm dừng và khóa chỉ-xem. */
					classPaused: z.boolean().optional(),
					students: z.array(
						z.object({
							lessonId: z.string().min(1).nullable(),
							studentId: z.string().min(1),
							studentName: z.string(),
							attendance: attendanceStatusSchema.nullable(),
							note: z.string(),
							/** #948 (chỉ emit khi `?v=2`): số buổi Vắng dời buổi đã dùng / hạn mức 3 và ngày buổi bù (nếu có). */
							excusedShiftUsed: z.number().int().min(0).optional(),
							excusedShiftLimit: z.number().int().min(1).optional(),
							makeupDate: z
								.string()
								.regex(/^\d{4}-\d{2}-\d{2}$/)
								.nullable()
								.optional(),
						}),
					),
				})
				.strict(),
		),
		counts: z
			.object({
				all: z.number().int().min(0),
				pending: z.number().int().min(0),
				completed: z.number().int().min(0),
			})
			.strict(),
	})
	.strict();
export type DailyAttendanceResponse = z.infer<
	typeof dailyAttendanceResponseSchema
>;

/**
 * Một ca học quá hạn (`date < today` giờ VN) còn tối thiểu 1 dòng `upcoming`
 * trên lớp `active` với ghi danh `active` (issue #959). Nạp đủ toàn bộ roster
 * teaching rows (kể cả học viên đã `completed`/`absent` trong ca chấm dở dang)
 * để `PUT /api/classes/:id/sessions/:date/attendance` không lỗi 422.
 */
export const overdueAttendanceSessionSchema = z
	.object({
		date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		classId: z.string().min(1),
		className: z.string(),
		time: z.string(),
		dur: z.number().int().min(1),
		mode: z.literal("dated"),
		recorded: z.literal(false),
		students: z
			.array(
				z
					.object({
						lessonId: z.string().min(1),
						studentId: z.string().min(1),
						studentName: z.string(),
						attendance: attendanceStatusSchema.nullable(),
						note: z.string(),
						/** #948 (chỉ emit khi `?v=2` để không vỡ client `.strict()` cũ trong cửa sổ rolling deploy). */
						excusedShiftUsed: z.number().int().min(0).optional(),
						excusedShiftLimit: z.number().int().min(1).optional(),
						makeupDate: z
							.string()
							.regex(/^\d{4}-\d{2}-\d{2}$/)
							.nullable()
							.optional(),
					})
					.strict(),
			)
			.min(1),
	})
	.strict();
export type OverdueAttendanceSession = z.infer<
	typeof overdueAttendanceSessionSchema
>;

/** Response của GET /api/attendance/overdue — danh sách ca quá hạn chưa điểm danh. */
export const overdueAttendanceResponseSchema = z
	.object({
		today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		totalCount: z.number().int().min(0),
		hasMore: z.boolean(),
		sessions: z.array(overdueAttendanceSessionSchema),
	})
	.strict();
export type OverdueAttendanceResponse = z.infer<
	typeof overdueAttendanceResponseSchema
>;

/**
 * Lesson edit (issue #55) — full-replace, upcoming-only. day: 1 = Monday …
 * 7 = Sunday (lesson-day convention; the class schedule JSON is 0-based —
 * the off-by-one is pinned here). WARNING for consumers (#56): omitted
 * optional fields reset to "" — send all five fields or topic/zoom are wiped.
 * zoom only accepts "" or an https:// URL (it lands in the Zalo reminder
 * template, so scheme injection must die at the boundary).
 */
export const lessonEditSchema = z
	.object({
		day: z.number().int().min(1).max(7),
		time: z.string().regex(TIME_REGEX),
		dur: z.number().int().min(1).max(1440),
		topic: z.string().max(500).default(""),
		zoom: z
			.string()
			.max(2048)
			.default("")
			.refine((value) => value === "" || value.startsWith("https://"), {
				message: "zoom phải là URL https:// hoặc rỗng",
			}),
	})
	.strict();
export type LessonEdit = z.infer<typeof lessonEditSchema>;

/**
 * Occurrence-level edit (issue #98) — `≥1` field, never `day`: the server
 * derives the weekday from `moveDate`. Every shared field MUST stay
 * constraint-identical to lessonEditSchema above (.strict(), zoom only "" or
 * https:// — it lands in the Zalo reminder template so scheme injection dies
 * at the boundary; topic ≤500; dur ≤1440 with midnight wrap handled by the
 * generator formula). moveDate is pattern-checked here and roundtrip-guarded
 * against the real calendar server-side (`parseStartDateStrict`) because a
 * regex alone accepts 2026-02-30.
 */
export const occurrenceEditSchema = z
	.object({
		moveDate: z
			.string()
			.regex(/^\d{4}-\d{2}-\d{2}$/)
			.optional(),
		time: z.string().regex(TIME_REGEX).optional(),
		dur: z.number().int().min(1).max(1440).optional(),
		topic: z.string().max(500).optional(),
		zoom: z
			.string()
			.max(2048)
			.optional()
			.refine(
				(value) =>
					value === undefined || value === "" || value.startsWith("https://"),
				{
					message: "zoom phải là URL https:// hoặc rỗng",
				},
			),
	})
	.strict()
	.refine(
		(body) =>
			body.moveDate !== undefined ||
			body.time !== undefined ||
			body.dur !== undefined ||
			body.topic !== undefined ||
			body.zoom !== undefined,
		{ message: "cần ít nhất một trường để chỉnh" },
	);
export type OccurrenceEdit = z.infer<typeof occurrenceEditSchema>;

/** Occurrence mutations report what landed (advisory numbers — see plan #98 K5/RT5). */
export interface OccurrenceMutationResponse {
	updated: number;
	skipped: number;
}

/** Mark-paid accepts only the display method; amount/status remain server-owned. */
export const invoiceMarkPaidSchema = z
	.object({ method: z.string().trim().min(1).max(32) })
	.strict();
export type InvoiceMarkPaid = z.infer<typeof invoiceMarkPaidSchema>;

/**
 * Lỗi 409 khi bấm «Đã nhận» trong lúc dữ liệu vừa gộp hoặc vừa hoàn tác chưa được đối
 * chiếu. Nút đó không để lại giao dịch nào, nên bước đối chiếu sẽ coi là dữ liệu hỏng.
 */
export const ORG_MERGE_UNVERIFIED_ERROR = {
	code: "ORG_MERGE_UNVERIFIED",
	error:
		"Dữ liệu vừa được gộp hoặc hoàn tác và đang chờ đối chiếu nên chưa dùng được «Đã nhận». Hãy ghi khoản tiền bằng nút «Thu» ở trang Công nợ, hoặc thử lại sau khi đối chiếu xong.",
} as const;

/**
 * Lỗi 409 cùng mã khi super admin xóa dữ liệu của một nơi như vậy: dòng đã xóa không
 * tạo lại được, nên lần gộp hay hoàn tác đó sẽ không bao giờ đối chiếu xong.
 */
export const ORG_MERGE_DELETE_REFUSED_ERROR = {
	code: ORG_MERGE_UNVERIFIED_ERROR.code,
	error:
		"Dữ liệu của tổ chức này vừa được gộp hoặc hoàn tác và đang chờ đối chiếu nên chưa xóa được. Hãy thử lại sau khi đối chiếu xong.",
} as const;

/**
 * Issue #450 — record a manual tuition receipt (partial or full) on the
 * debts ledger. `clientRequestId` is the idempotency key: the dialog
 * generates it once per opening and the server stores it as
 * `provider_txn_id` (provider "manual"), so a network retry replays to the
 * same ledger row instead of recording the money twice. `amount` is integer
 * VND and must be positive. `note` is stored as the ledger `content`.
 */
export const invoicePaymentMethodSchema = z.enum(["transfer", "cash", "other"]);
export type InvoicePaymentMethod = z.infer<typeof invoicePaymentMethodSchema>;

/** Display labels for manual receipt methods (matches `invoice.method`). */
export const INVOICE_PAYMENT_METHOD_LABEL: Record<
	InvoicePaymentMethod,
	string
> = {
	transfer: "Chuyển khoản",
	cash: "Tiền mặt",
	other: "Khác",
};

export const invoicePaymentCreateSchema = z
	.object({
		clientRequestId: z.string().uuid(),
		amount: z.number().int().min(1),
		method: invoicePaymentMethodSchema,
		note: z.string().trim().max(255).default(""),
	})
	.strict();
export type InvoicePaymentCreate = z.infer<typeof invoicePaymentCreateSchema>;

/** 201 (new receipt) and 200 (idempotent replay) response shape. */
export interface InvoicePaymentResult {
	id: string;
	paidAmount: number;
	remaining: number;
	status: string;
}

/** 422/409 guard payload: the receipt was rejected, nothing was written.
 * `error` carries the machine code (`invoice-settled` / `amount-exceeds-debt`
 * / `client-request-id-conflict`) — the web reads it back as `reason`. */
export interface InvoicePaymentRejected {
	error: string;
	remaining?: number;
}

/**
 * Issue #60 — create a tuition invoice for an enrollment. `due` is ISO
 * yyyy-mm-dd and is roundtrip-guarded server-side (`parseStartDateStrict`,
 * same precedent as `moveDate`) because the regex alone accepts 2026-02-30.
 * `amount` is integer VND and must be positive — unlike package `price`
 * (min 0), an invoice is a concrete amount due. Creation is non-idempotent,
 * consistent with POST /api/syllabus-templates.
 */
export const invoiceCreateSchema = z
	.object({
		enrollmentId: z.string().min(1),
		amount: z.number().int().min(1),
		due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		note: z.string().trim().max(500).default(""),
		/** Hóa đơn học phí lần 1/2: `amount` phải đúng bằng số tiền của lần đó
		 * theo học phí lớp hiện tại. Bỏ trống = số tiền nhập tự do. */
		installment: z.union([z.literal(1), z.literal(2)]).optional(),
	})
	.strict();
export type InvoiceCreate = z.infer<typeof invoiceCreateSchema>;

// --- Kernel snapshot rows (server → web adapter) ---

export interface KernelStudentRow {
	id: string;
	name: string;
	phone: string;
	/** Email học viên — danh tính đăng nhập tương lai (username) cùng phone; "" với row legacy. */
	email: string;
	zalo: string;
	parentName: string;
	parentPhone: string;
	/** Điểm đầu vào tự do ("" khi chưa có). Optional để chịu deploy skew. */
	entryScore?: string;
	/** #570: true khi học viên đã hoàn tất onboarding trên cổng học viên; false khi chưa xác nhận tham gia. */
	portalLinked?: boolean;
}

export interface KernelClassRow {
	id: string;
	name: string;
	level: string;
	type: ClassType;
	skills: string[];
	mode: string;
	syllabusId: string | null;
	/** Raw string: JSON `{days,start,end}` (new) or legacy free text. Web formats it. */
	schedule: string;
	sessionsTotal: number;
	/**
	 * Stored legacy column with no writer since Wave 4 — the display value
	 * derives from completed lessons (invariant 7). Do not trust it.
	 */
	sessionsDone: number;
	status: ClassStatus;
	startDate: string;
	/** Học phí mỗi học viên (VND) cho toàn khóa; null = chưa thiết lập. */
	/** Luôn là `null` với giáo viên đứng lớp (`viewer.role === "class_teacher"`). */
	tuitionFee: number | null;
	notes: string;
	schedulingMode?: "auto" | "manual" | string;
	openingConfirmedAt?: string | null;
	openingNote?: string;
	openingAnnouncementVersion?: number;
	openingNotifiedStudentIds?: string[];
}

export const ENROLLMENT_STATUSES = ["invited", "active"] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];

export const KERNEL_ENROLLMENT_STATUSES = [
	"invited",
	"active",
	"removed",
] as const;
export type KernelEnrollmentStatus =
	(typeof KERNEL_ENROLLMENT_STATUSES)[number];

export const ENROLLMENT_ERROR_CODES = {
	ALREADY_REMOVED: "ENROLLMENT_ALREADY_REMOVED",
	STATUS_CHANGED: "ENROLLMENT_STATUS_CHANGED",
} as const;
export type EnrollmentErrorCode =
	(typeof ENROLLMENT_ERROR_CODES)[keyof typeof ENROLLMENT_ERROR_CODES];

export type EnrollmentPaymentStatus = "paid" | "unpaid";

/** PUT /api/classes/:id/students/:studentId/milestone-two */
export const milestoneTwoUnlockSchema = z
	.object({ unlocked: z.boolean() })
	.strict();
export type MilestoneTwoUnlock = z.infer<typeof milestoneTwoUnlockSchema>;

export interface KernelEnrollmentRow {
	id: string;
	classId: string;
	studentId: string;
	status: KernelEnrollmentStatus | string;
	removedAt?: string | null;
	createdAt: string;
	/**
	 * Chỉ gửi cho giáo viên đứng lớp, thay cho số tiền. Đóng một phần là
	 * `unpaid`; vắng mặt nghĩa là chưa có hóa đơn nào nên không hiện nhãn.
	 */
	paymentStatus?: EnrollmentPaymentStatus;
	/**
	 * Khóa chặng 2 (#1442), chỉ có với enrollment `active`. `feeLocked` mới xét
	 * học phí: lớp không có buổi thi giữa kỳ thì không có gì để khóa.
	 */
	milestoneTwo?: { feeLocked: boolean; unlockedByTeacher: boolean };
}

/**
 * Entitlement owned by a student; enrollment is the optional class attachment
 * (issue #104 — a package can exist before the student joins a class, so
 * `enrollmentId`/`classId` are null for parked packages).
 * done/remaining are derived downstream, never stored.
 */
export interface KernelPackageRow {
	id: string;
	enrollmentId: string | null;
	classId: string | null;
	studentId: string;
	total: number;
	/** Luôn là 0 với giáo viên đứng lớp (`viewer.role === "class_teacher"`). */
	price: number;
	mode: "Online" | "Offline" | string;
	start: string;
	expiry: string;
	status: string;
	createdAt: string;
}

export interface KernelSyllabusLessonRow {
	id: string;
	title: string;
	objectives: string;
	materials: string;
	/** Tài liệu ngân hàng gắn trên bài (#655) — vắng mặt với snapshot cũ. */
	bankMaterials?: SyllabusBankMaterialRef[];
	/** Loại buổi (issue #154): "lesson" | "midterm" | "final"; `| string` cho forward-compat. */
	kind: "lesson" | "midterm" | "final" | string;
	status: "done" | "current" | "upcoming" | string;
}

export interface KernelSyllabusModuleRow {
	id: string;
	title: string;
	description: string;
	lessons: KernelSyllabusLessonRow[];
}

export interface KernelSyllabusRow {
	id: string;
	name: string;
	level: string;
	type: ClassType;
	skills: string[];
	description: string;
	/** NULL = shared template; a class id = that class's imported copy. */
	classId: string | null;
	/** Template the copy was imported from (null on templates). */
	sourceTemplateId: string | null;
	/** Stored form value; the adapter recomputes from the tree. */
	totalLessons: number;
	modules: KernelSyllabusModuleRow[];
	/** Chỉ có ở giáo trình mẫu là nội dung riêng hoặc từng là nội dung riêng. */
	ownership?: ContentOwnership;
}

export interface KernelAssignmentRow {
	id: string;
	studentId: string;
	title: string;
	type: string;
	/** Display-formatted dd/mm text, like every other date on the wire. */
	due: string;
	status: "not-submitted" | "late" | "graded" | string;
	scores: {
		task: number;
		coherence: number;
		lexical: number;
		grammar: number;
	} | null;
}

/**
 * A delivered/plan session (Wave 4). The student is never on this row —
 * the adapter resolves `sid` via the enrollment (invariant 2). done/remaining
 * derive from completed rows of the enrollment (invariant 6).
 * `date` (issue #98): occurrence identity yyyy-mm-dd — every row sharing
 * `(classId, date)` IS one physical session; NULL means the class diverged
 * from its schedule heuristic and renders through the frozen legacy path.
 */
export interface KernelLessonRow {
	id: string;
	classId: string;
	enrollmentId: string;
	day: number;
	time: string;
	dur: number;
	date: string | null;
	type: string;
	/**
	 * `holiday` (TOS-11) = buổi gốc bị Lịch nghỉ chung dời — "không diễn
	 * ra": không trừ buổi (BR-003), không điểm danh, cặp gốc→bù ở
	 * `holiday_session_shift`.
	 */
	status:
		| "completed"
		| "upcoming"
		| "cancelled"
		| "absent"
		| "holiday"
		| string;
	/**
	 * TOS-7 — trạng thái điểm danh chi tiết (`present | late | excused |
	 * unexcused`); null = chưa ghi chi tiết (dòng cũ / 1-click). Required
	 * trong type: mọi fixture snapshot phải gửi tường minh hai field này.
	 */
	attendance: AttendanceStatus | null;
	/** Teacher-only ghi chú học vụ (≤255); không chiếu vào /api/student. */
	attendanceNote: string | null;
	topic: string;
	zoom: string;
}

export interface KernelClassSessionRow {
	id: string;
	classId: string;
	date: string;
	time: string;
	dur: number;
	topic: string;
	zoom: string;
}

export const addManualSessionSchema = z
	.object({
		date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date format"),
		time: z
			.string()
			.regex(TIME_REGEX, "Giờ học phải theo định dạng HH:mm (00:00–23:59)"),
		dur: z.number().int().min(15).max(360).default(90),
		topic: z.string().min(1, "Chủ đề không được để trống").max(500),
		zoom: z
			.string()
			.max(2000)
			.default("")
			.refine((val) => val === "" || val.startsWith("https://"), {
				message: "Link Zoom phải là URL https:// hoặc để trống",
			}),
		// Issue #655: tài liệu ngân hàng gắn ngay lúc tạo buổi manual — server
		// validate org + tồn tại rồi insert `lesson_material` cùng batch.
		materialIds: z.array(z.string().min(1)).max(MATERIAL_LINKS_MAX).default([]),
	})
	.strict();
export type AddManualSessionInput = z.infer<typeof addManualSessionSchema>;

export interface KernelInvoiceRow {
	id: string;
	studentId: string;
	/**
	 * Issue #60 — ISO yyyy-mm-dd, unlike `date`'s display dd/mm and unlike
	 * the "every other date on the wire" dd/mm docblock on
	 * KernelAssignmentRow.due: the year is required for overdue math.
	 * Display formatting is a web concern (issue #61).
	 */
	due: string;
	note: string;
	enrollmentId: string;
	amount: number;
	status: "paid" | "overdue" | "unpaid" | string;
	date: string;
	type: string;
	method: string;
	/**
	 * #320 — ledger-recomputed paid total (SUM of matched
	 * payment_transaction amounts). Stays 0 for manually mark-paid invoices.
	 */
	paidAmount: number;
	/**
	 * #343 — ISO 8601 creation timestamp (server clock); the anchor for
	 * revenue-by-period bucketing. Drizzle `timestamp_ms` maps to a JS
	 * `Date`, so the snapshot loader serializes it explicitly with
	 * `.toISOString()` — never `Number()` this on the wire.
	 */
	createdAt: string;
}

export interface AssignmentQuestion {
	stem: string;
	opts: string[] | null;
	answer: string;
	alts: string;
	/** Dạng bài riêng của câu — nullish khi câu đi theo type của prompt. */
	type?: string | null;
	/** Phase-04 FR1 — image label pin (percents of the image box). Null for
	 * non-image types and legacy image rows. */
	pin?: { x: number; y: number } | null;
	/** Giải thích đáp án (rich text) — mirror schema ở assignmentQuestionSchema,
	 * optional không default để câu cũ giữ nguyên shape. */
	explanation?: string;
	/** Khóa tập đáp án không thứ tự (IELTS "Choose TWO") — mirror schema. */
	answerSet?: string | null;
	/** Nghĩa tiếng Việt tham khảo cho từng câu shadowing (tùy chọn). */
	translation?: string;
	/** Đoạn của câu trong video và MP3 của bài shadowing. */
	startMs?: number;
	endMs?: number;
}

/**
 * Có mặt khi nội dung do giáo viên đứng lớp thêm. Vắng mặt nghĩa là nội dung
 * thuộc kho chung từ trước, với giáo viên đứng lớp là chỉ đọc.
 */
export interface ContentOwnership {
	/** Tên người soạn; `null` khi tài khoản đã bị xóa. */
	ownerName: string | null;
	isMine: boolean;
	/** Lớp mà nội dung được soạn cho. */
	classId: string | null;
	/** Đã được đưa vào kho chung; khi đó người soạn không sửa được nữa. */
	shared: boolean;
	/** Người đang xem có được sửa và xóa không. */
	canEdit: boolean;
}

export interface KernelAssignmentPromptRow {
	id: string;
	task: string;
	genre: string;
	skill: AssignmentSkill | string;
	part: string;
	type: string;
	title: string;
	band: string;
	level?: string;
	source: string;
	prompt: string;
	intro: string;
	passage: string;
	transcript: string;
	cueTopic: string;
	cuePoints: string;
	audioName: string;
	audioUrl?: string;
	hasAudio?: boolean;
	/** Mã video YouTube — chỉ có ở bài shadowing. */
	youtubeId?: string;
	imageUrl: string;
	questions: AssignmentQuestion[];
	/** Phase-02 FR7 — structured option bank (labeled choice list). */
	optionBank: string[];
	/** Speaking-only suggested chunks (Word Bank). */
	wordBank?: string[];
	note: string;
	status: "draft" | "ready" | string;
	/** #574: phần Writing đính kèm cho đề gộp (null = đề đơn kỹ năng). */
	writing?: AssignmentWritingSection | null;
	/** ISO datetime string — snapshot convention (bank sort + `Thêm {date}`). */
	createdAt: string;
	ownership?: ContentOwnership;
}

/** One lượt giao (#208): header + targets embedded. `title` là snapshot tên
 * đề lúc giao; `submittedAt` null = chưa nộp (display-only, derived). */
export interface KernelClassAssignmentRow {
	id: string;
	classId: string;
	promptId: string;
	title: string;
	due: string;
	/** ISO datetime hạn nộp (UTC, tính từ giờ VN lúc giao); null trên dữ liệu cũ trước #572. */
	dueAt?: string | null;
	/** Phạm vi giao bài: cả lớp (tự bù học viên mới kích hoạt trước hạn) hay chỉ học viên đã chọn. */
	targetScope?: ClassAssignmentTargetScope;
	/** Server-derived: đề có phần Writing/Speaking cần giáo viên chấm (an toàn cả với prompt libraryRef != null). */
	hasGradableTask?: boolean;
	note: string;
	/** Ngày buổi học (yyyy-mm-dd) gắn với lượt giao bài; null nếu giao chung cho lớp. */
	sessionDate?: string | null;
	/** Có mặt khi bài của buổi thi chưa mở cho học viên. */
	examLock?: ClassAssignmentExamLock | null;
	/** Có mặt khi bài là một phần của bộ đề đã giao. */
	testDelivery?: TestDelivery;
	/** Số học viên đang làm dở (quiz_attempt status='in_progress', loại trừ demo-student) để cảnh báo trước khi thu hồi. */
	inProgressCount?: number;
	createdAt: string;
	targets: Array<{
		studentId: string;
		/** ISO datetime nộp bài — fallback sang `quizAttempt.submittedAt` trong cửa sổ flip-first; null = chưa nộp. */
		submittedAt: string | null;
		/** Attempt đã nộp (status submitted) — null khi chưa nộp/chưa có attempt. */
		attemptId: string | null;
		/** ISO datetime lần chấm gần nhất — null khi chưa chấm. */
		gradedAt: string | null;
		/** Band tổng (ieltsOverallBand) hoặc điểm tổng Giao tiếp (0–100) — null khi chưa chấm. */
		band: number | null;
		/** Phương thức chấm của lần chấm hiện tại ("ielts" | "communication_100"); optional cho tương thích ngược. */
		gradeScale?: GradingScale | null;
		/** Số câu đúng tự chấm — null khi chưa nộp hoặc đề không có câu trắc nghiệm. */
		correctCount?: number | null;
		/** Tổng số câu trong questionsSnapshot lúc làm bài — null khi chưa nộp hoặc đề không có câu trắc nghiệm. */
		totalQuestions?: number | null;
	}>;
}

/** Một slot của full test — position là thứ tự slot trong preset. */
export interface KernelAssignmentTestPartRow {
	testId: string;
	promptId: string;
	part: string;
	position: number;
	qStartOverride: number | null;
}

/**
 * Full test snapshot row (parts đã group theo test). Không nhúng passage/
 * transcript — UI lấy prompt detail từ assignmentPrompts theo promptId.
 */
export interface KernelAssignmentTestRow {
	id: string;
	title: string;
	description: string | null;
	skill: AssignmentSkill | string;
	timeLimitSeconds: number | null;
	collection: string | null;
	testGroup: string | null;
	status: "draft" | "ready" | string;
	parts: KernelAssignmentTestPartRow[];
	ownership?: ContentOwnership;
}

export interface KernelReportRow {
	id: string;
	studentId: string;
	period: string;
	sessions: number;
	status: "read" | "sent" | "draft";
	sent: string;
	read: string;
}
export interface KernelNotifRow {
	id: string;
	text: string;
	time: string;
	channel: string;
	dot: "accent" | "danger" | "warn";
}

export interface KernelCommentBankRow {
	id: string;
	tag: string;
	text: string;
}

/** Loại nội dung của giáo viên đứng lớp mà trung tâm đưa được vào kho chung. */
/**
 * `POST /api/content-bank/share` nhận `{ kind, itemId }`, chỉ dành cho người sửa
 * được kho chung (giáo viên đứng lớp nhận 403). Trả lời:
 * - 200: mục đã ở kho chung; gọi lại không đổi gì.
 * - 404: không có mục đó ở trung tâm, hoặc là giáo trình, bộ từ của riêng một lớp.
 * - 409 `PRIVATE_PROMPTS_NOT_SHARED` (`test`, `study_pack`) kèm `privatePrompts`,
 *   409 `PRIVATE_MATERIALS_NOT_SHARED` (`syllabus`) kèm `privateMaterials`: chia sẻ
 *   từng mục trong danh sách trước rồi gọi lại.
 *
 * Mục nào còn là của riêng một người thì có `ownership` với `shared: false`: giáo
 * trình và bộ từ trong snapshot, bộ đề tự học trong `/api/study-packs`.
 */
export const CONTENT_BANK_SHARE_KINDS = [
	"prompt",
	"test",
	"material",
	"study_pack",
	"syllabus",
	"vocab_deck",
] as const;
export type ContentBankShareKind = (typeof CONTENT_BANK_SHARE_KINDS)[number];

export const contentBankShareSchema = z
	.object({
		kind: z.enum(CONTENT_BANK_SHARE_KINDS),
		itemId: z.string().trim().min(1).max(128),
	})
	.strict();
export type ContentBankShareInput = z.infer<typeof contentBankShareSchema>;

export interface ContentBankShareResponse {
	kind: ContentBankShareKind;
	id: string;
	shared: true;
}

export const CONTENT_BANK_ERROR_CODES = {
	ITEM_NOT_FOUND: "CONTENT_BANK_ITEM_NOT_FOUND",
} as const;

/**
 * Mã lỗi 409 khi nội dung của kho chung (bộ đề, Self Study Plan) sẽ chứa đề
 * riêng của giáo viên. Các đề được liệt kê phải vào kho chung trước.
 */
export const PRIVATE_PROMPTS_CODE = "PRIVATE_PROMPTS_NOT_SHARED";

export interface PrivatePromptRef {
	id: string;
	title: string;
}

export interface PrivatePromptsErrorResponse {
	error: string;
	code: typeof PRIVATE_PROMPTS_CODE;
	/** Không bao giờ rỗng, xếp theo tên. */
	privatePrompts: PrivatePromptRef[];
}

/**
 * Mã lỗi 403 khi giáo viên đứng lớp giao bộ đề còn chứa đề riêng của giáo viên
 * khác mà họ không đọc được. `error` là câu hiển thị được, đã nêu các phần cần
 * thay.
 */
export const UNREADABLE_TEST_PARTS_CODE = "UNREADABLE_TEST_PARTS";

export interface UnreadableTestPart {
	testId: string;
	testTitle: string;
	part: string;
	/** Tên phần như trên màn hình soạn bộ đề, ví dụ "Task 2". */
	partLabel: string;
	promptId: string;
}

export interface UnreadableTestPartsErrorResponse {
	error: string;
	code: typeof UNREADABLE_TEST_PARTS_CODE;
	/** Không bao giờ rỗng, xếp theo tên bộ đề rồi thứ tự phần. */
	unreadableParts: UnreadableTestPart[];
}

/** Mã lỗi 409 khi chia sẻ giáo trình mẫu còn gắn tài liệu riêng. */
export const PRIVATE_MATERIALS_CODE = "PRIVATE_MATERIALS_NOT_SHARED";

export interface PrivateMaterialsErrorResponse {
	error: string;
	code: typeof PRIVATE_MATERIALS_CODE;
	/** Không bao giờ rỗng, xếp theo tên. */
	privateMaterials: { id: string; title: string }[];
}

/** Mã lỗi 403 khi giáo viên đứng lớp chạm vào dữ liệu ngoài lớp được phân công. */
export const CLASS_SCOPE_FORBIDDEN_CODE = "CLASS_SCOPE_FORBIDDEN";

/** Chế độ giao diện giáo viên: `classic` là menu đầy đủ, `simple` là menu gọn. */
export const TEACHER_UI_MODES = ["classic", "simple"] as const;
export type TeacherUiMode = (typeof TEACHER_UI_MODES)[number];

/** `teacher` là app ở `/teacher`, `center` là khu chủ trung tâm ở `/admin`. */
export const VIEWER_PORTALS = ["teacher", "center"] as const;
export type ViewerPortal = (typeof VIEWER_PORTALS)[number];

/**
 * TOS-17 (#451): ngữ cảnh phân quyền tài chính của thành viên hiện tại trong
 * tổ chức (`membership.role`). Gửi kèm snapshot để web ẩn mục điều hướng
 * Doanh thu / Công nợ và điều hướng về `/dashboard` khi truy cập trực tiếp.
 */
export interface KernelViewer {
	role: string;
	canAccessFinance: boolean;
	/** Vắng mặt (server cũ) thì client coi là `classic`. */
	uiMode?: TeacherUiMode;
	/** Tên trung tâm; vắng mặt khi giáo viên dùng không gian riêng theo cách cũ. */
	centerName?: string;
	/**
	 * Khu làm việc của người này. Chỉ để chọn giao diện, không phải quyền. Vắng
	 * mặt (server cũ) thì client coi là `teacher`.
	 */
	portal?: ViewerPortal;
}

export interface KernelAbsenceShiftRow {
	id: string;
	classId: string;
	enrollmentId: string;
	sourceLessonId: string;
	makeupLessonId: string;
	originalDate: string;
	makeupDate: string;
}

export interface KernelSnapshot {
	students: KernelStudentRow[];
	/**
	 * Hồ sơ chỉ giữ lịch sử của lớp cũ sau khi học viên đã sang nơi khác. Dùng để
	 * hiện tên ở hóa đơn và bài cũ; không phải học viên của trung tâm.
	 */
	historyStudents?: { id: string; name: string }[];
	classes: KernelClassRow[];
	syllabi: KernelSyllabusRow[];
	enrollments: KernelEnrollmentRow[];
	packages: KernelPackageRow[];
	lessons: KernelLessonRow[];
	classSessions?: KernelClassSessionRow[];
	/** TOS-14 (#447): optional như vocabSuggestions — server cũ trong lúc deploy
	 * skew không gửi events, web dùng `?? []` vẫn chạy. */
	events?: KernelEventRow[];
	assignments: KernelAssignmentRow[];
	invoices: KernelInvoiceRow[];
	reports: KernelReportRow[];
	assignmentPrompts: KernelAssignmentPromptRow[];
	notifs: KernelNotifRow[];
	commentBank: KernelCommentBankRow[];
	classAssignments: KernelClassAssignmentRow[];
	assignmentTests: KernelAssignmentTestRow[];
	vocabGroups?: KernelVocabGroupRow[];
	vocabDecks: KernelVocabDeckRow[];
	vocabSuggestions?: KernelVocabSuggestionRow[];
	/** TOS-11: lịch tuần vẽ nhãn kỳ nghỉ + "Đã dời sang dd/MM" không cần gọi thêm endpoint. Optional — fixtures cũ không gửi. */
	holidays?: KernelHolidaySummary[];
	holidayShifts?: KernelHolidayShiftRow[];
	/** TOS-13: các buổi bị kỳ nghỉ mode "cancel" hủy (nhãn "Đã hủy — «kỳ nghỉ»"). */
	holidayCancels?: KernelHolidayCancelRow[];
	/** #948: các cặp buổi gốc `excused_shift` → buổi bù cuối khóa. Optional — server/fixture cũ không gửi. */
	absenceShifts?: KernelAbsenceShiftRow[];
	/** TOS-17 (#451): quyền tài chính của thành viên đang xem. Optional để
	 * tương thích ngược với snapshot fixture cũ trong test. */
	viewer?: KernelViewer;
	/** Metadata Zoom & recording theo buổi (classId, date). Optional để
	 * tương thích ngược với snapshot fixture cũ trong test. */
	sessionMeetings?: KernelSessionMeetingRow[];
}

export type KernelWritePatch =
	| {
			kind: "prompt-status";
			id: string;
			status: "draft" | "ready";
	  }
	| {
			kind: "prompt";
			prompt: KernelAssignmentPromptRow;
	  }
	| {
			kind: "prompt-deleted";
			id: string;
	  }
	| {
			kind: "test-meta";
			id: string;
			title: string;
			description: string | null;
			timeLimitSeconds: number | null;
			collection: string | null;
			testGroup: string | null;
			status: "draft" | "ready" | string;
	  }
	| {
			kind: "test-deleted";
			id: string;
	  }
	| {
			kind: "vocab-group-renamed";
			id: string;
			name: string;
			updatedAt: string;
	  }
	| {
			kind: "vocab-group-deleted";
			id: string;
	  }
	| {
			kind: "vocab-deck-meta";
			id: string;
			title: string;
			groupId: string | null;
			lessonNumber: number | null;
			topic: string | null;
			lang: string;
	  }
	| {
			kind: "vocab-decks-group-moved";
			deckIds: string[];
			groupId: string | null;
	  }
	| {
			kind: "vocab-decks-deleted";
			deckIds: string[];
	  }
	| {
			kind: "vocab-suggestion-revoked";
			id: string;
	  };

export interface CreatedResponse {
	id: string;
	patch?: KernelWritePatch;
}

/**
 * Student Portal API contracts.
 * Endpoints mounted under /api/student (GET /me, GET /overview, and POST /onboarding written by students).
 * Trust anchor is session email + bridge provisioning.
 */
export const STUDENT_ERROR_CODES = {
	NOT_LINKED: "STUDENT_NOT_LINKED",
	AMBIGUOUS: "STUDENT_AMBIGUOUS",
	EMAIL_UNVERIFIED: "STUDENT_EMAIL_UNVERIFIED",
	/** 403 khi x-student-org-id hoặc ?org= (trên GET/HEAD) khác rỗng nhưng không khớp hồ sơ nào của phiên (#675). */
	ORG_MISMATCH: "STUDENT_ORG_MISMATCH",
	/** 400 khi câu trả lời onboarding mâu thuẫn giữa trình độ hiện tại, điểm đầu vào và mục tiêu (#898). */
	ONBOARDING_CONTRADICTION: "STUDENT_ONBOARDING_CONTRADICTION",
} as const;
export type StudentErrorCode =
	(typeof STUDENT_ERROR_CODES)[keyof typeof STUDENT_ERROR_CODES];

/**
 * Account-role gate errors (plan #260): a session whose `user.role` does not
 * match the app is rejected at the API middleware layer — the student portal
 * and the teacher app share one cross-subdomain cookie zone, so the form-level
 * sign-in rejection alone is not enough.
 */
export const ACCOUNT_ERROR_CODES = {
	STUDENT_ON_TEACHER_APP: "ACCOUNT_STUDENT_ROLE",
	TEACHER_ON_STUDENT_PORTAL: "ACCOUNT_TEACHER_ROLE",
	/** Role admin chạm kernel tree của teacher app (plan #413). */
	ADMIN_ON_TEACHER_APP: "ACCOUNT_ADMIN_ROLE",
	/** Sign-up trên origin admin với email ngoài ADMIN_EMAILS (plan #413). */
	ADMIN_SIGNUP_FORBIDDEN: "ACCOUNT_ADMIN_SIGNUP_FORBIDDEN",
	/** requireAdmin: session không thỏa admin gate (plan #413). */
	NOT_ADMIN: "ACCOUNT_NOT_ADMIN",
	/** Sign-up teacher với email ngoài TEACHER_EMAILS (single-org). */
	TEACHER_SIGNUP_FORBIDDEN: "ACCOUNT_TEACHER_SIGNUP_FORBIDDEN",
	/** Session teacher có email ngoài TEACHER_EMAILS chạm kernel tree. */
	TEACHER_NOT_ALLOWED: "ACCOUNT_TEACHER_NOT_ALLOWED",
	/** Session teacher trong TEACHER_EMAILS nhưng chưa xác thực email (#524). */
	TEACHER_EMAIL_UNVERIFIED: "ACCOUNT_TEACHER_EMAIL_UNVERIFIED",
	/** Giáo viên chưa thuộc trung tâm nào và có lời mời: phải nhận lời mời trước. */
	STAFF_INVITATION_PENDING: "ACCOUNT_STAFF_INVITATION_PENDING",
	/** Tư cách thành viên đang bị ngưng. */
	MEMBERSHIP_SUSPENDED: "ACCOUNT_MEMBERSHIP_SUSPENDED",
} as const;
/** Trả kèm mã 423 khi tài khoản đang được chuyển sang trung tâm khác. */
export const WRITE_LOCKED_ERROR = {
	code: "WRITE_LOCKED",
	error:
		"Dữ liệu của bạn đang được chuyển, tạm thời chưa lưu được. Vui lòng thử lại sau ít phút.",
} as const;
export type AccountErrorCode =
	(typeof ACCOUNT_ERROR_CODES)[keyof typeof ACCOUNT_ERROR_CODES];

/** Hướng học học viên được chọn ở wizard onboarding (TOEIC đã ngừng nhận mới). */
export const EXAM_INTERESTS = ["ielts", "communication"] as const;
export type ExamInterest = (typeof EXAM_INTERESTS)[number];
/** Mọi giá trị có thể nằm trong DB — gồm "toeic" của học viên onboarding trước đây. */
export const STORED_EXAM_INTERESTS = [
	"ielts",
	"toeic",
	"communication",
] as const;
export type StoredExamInterest = (typeof STORED_EXAM_INTERESTS)[number];

export const TOEIC_TARGET_SCORES = [
	"450",
	"550",
	"650",
	"750",
	"850",
	"990",
] as const;

const TARGET_SCORE_OPTIONS: Record<StoredExamInterest, readonly string[]> = {
	ielts: IELTS_TARGET_BANDS,
	toeic: TOEIC_TARGET_SCORES,
	communication: CEFR_TARGET_LEVELS,
};

/** Các giá trị targetScore hợp lệ theo hướng học (IELTS khi không xác định). */
export function getTargetScoreOptions(
	examInterest: string | null | undefined,
): readonly string[] {
	return examInterest && Object.hasOwn(TARGET_SCORE_OPTIONS, examInterest)
		? TARGET_SCORE_OPTIONS[examInterest as StoredExamInterest]
		: IELTS_TARGET_BANDS;
}

export const LEARNING_GOAL_OPTIONS = [
	"study-abroad",
	"career",
	"certification",
	"communication",
	"academic",
	"other",
] as const;
export type LearningGoalOption = (typeof LEARNING_GOAL_OPTIONS)[number];

export const DAILY_STUDY_HOUR_OPTIONS = [
	"under-1",
	"1-2",
	"2-3",
	"3-plus",
] as const;
export type DailyStudyHourOption = (typeof DAILY_STUDY_HOUR_OPTIONS)[number];

export const CURRENT_LEVEL_OPTIONS = [
	"beginner",
	"basic",
	"intermediate",
	"upper-intermediate",
	"advanced",
	"unsure",
] as const;
export type CurrentLevelOption = (typeof CURRENT_LEVEL_OPTIONS)[number];

/** Payload POST /api/student/onboarding — wizard 5 bước (đầy đủ, không skip). */
const onboardingPayloadBase = z.object({
	examInterest: z.enum(EXAM_INTERESTS),
	currentLevel: z.enum(CURRENT_LEVEL_OPTIONS),
	/** Chuỗi hiển thị; hợp lệ phải nằm trong mảng tương ứng examInterest (superRefine). */
	targetScore: z.string().min(1),
	learningGoals: z
		.array(z.enum(LEARNING_GOAL_OPTIONS))
		.min(1)
		.refine((goals) => new Set(goals).size === goals.length),
	learningGoalsNote: z.string().trim().max(200).optional(),
	dailyStudyHours: z.enum(DAILY_STUDY_HOUR_OPTIONS),
	entryScore: entryScoreSchema,
});
export const studentOnboardingStructureSchema =
	onboardingPayloadBase.superRefine((value, ctx) => {
		const allowed = getTargetScoreOptions(value.examInterest);
		if (!allowed.includes(value.targetScore)) {
			ctx.addIssue({
				code: "custom",
				path: ["targetScore"],
				message: `targetScore must be one of ${allowed.join(", ")}`,
			});
		}
	});
export const studentOnboardingPayloadSchema =
	studentOnboardingStructureSchema.superRefine((value, ctx) => {
		for (const issue of validateOnboardingConsistency(value)) {
			ctx.addIssue({
				code: "custom",
				path: [issue.field],
				message: issue.message,
			});
		}
	});
export type StudentOnboardingPayload = z.infer<
	typeof studentOnboardingPayloadSchema
>;

export const studentMeSchema = z.object({
	user: z.object({
		name: z.string(),
		email: z.string(),
	}),
	student: z.object({
		id: z.string(),
		name: z.string(),
		email: z.string(),
		orgId: z.string(),
		examInterest: z.string().nullable().catch(null),
		currentLevel: z.string().nullable().catch(null),
		targetScore: z.string().nullable().catch(null),
		entryScore: z.string().nullable().catch(null),
		learningGoals: z
			.array(z.enum(LEARNING_GOAL_OPTIONS))
			.nullable()
			.catch(null),
		learningGoalsNote: z.string().nullable().catch(null),
		dailyStudyHours: z.string().nullable().catch(null),
		/** ISO 8601 string — precedent: studentAssignmentSchema.submittedAt. */
		onboardingCompletedAt: z.string().nullable().catch(null),
	}),
});
export type StudentMe = z.infer<typeof studentMeSchema>;

export const studentNextSessionSchema = z.object({
	date: z.string(),
	time: z.string(),
	dur: z.number().int().positive().optional(),
	topic: z.string(),
	hasZoom: z.boolean().optional(),
	joinUrl: z.string().nullable().optional(),
	/** Buổi thuộc chặng 2 đang khóa vì học phí (#1442). */
	locked: z.boolean().optional(),
});
export type StudentNextSession = z.infer<typeof studentNextSessionSchema>;

/** Giáo viên phụ trách lớp = giáo viên sở hữu org (membership role 'teacher' sớm nhất). */
export const studentTeacherSchema = z.object({
	name: z.string(),
	/** Không trả email đăng nhập cá nhân của giáo viên; `.catch("")` giữ tương thích ngược khi payload lược bớt hoặc truyền null. */
	email: z.string().catch(""),
	image: z.string().nullable().catch(null),
});
export type StudentTeacher = z.infer<typeof studentTeacherSchema>;

export const studentClassSchema = z.object({
	id: z.string(),
	name: z.string(),
	type: z.enum(CLASS_TYPES).catch("ielts"),
	level: z.string(),
	mode: z.string(),
	schedule: z.string(),
	/** Suy dẫn per-enrollment từ bảng `lesson` qua `computeStudentSessionProgress` (`held`, không đọc cột legacy `class.sessions_done`). */
	sessionsDone: z.number().int(),
	/** Suy dẫn per-enrollment từ bảng `lesson` qua `computeStudentSessionProgress` (`total`: bỏ `holiday`/`excused_shift`, giữ `cancelled`); fallback `class.sessions_total` khi chưa có dòng `lesson`. */
	sessionsTotal: z.number().int(),
	status: z.enum(CLASS_STATUSES).catch("active"),
	nextSession: studentNextSessionSchema.nullable(),
	/**
	 * Enrollment của học viên trong lớp này. 'invited' = giáo viên đã thêm vào
	 * lớp nhưng học viên chưa xác nhận (issue #264): portal hiển thị trạng thái
	 * chờ kích hoạt và gọi POST /api/student/enrollments/:enrollmentId/accept.
	 * `.catch` fallback giữ hành vi "đang học" khi server cũ chưa trả field.
	 */
	enrollmentId: z.string().catch(""),
	enrollmentStatus: z.enum(ENROLLMENT_STATUSES).catch("active"),
	/** null = org không có membership giáo viên; `.catch` giữ client chạy với server cũ. */
	teacher: studentTeacherSchema.nullable().catch(null),
});
export type StudentClass = z.infer<typeof studentClassSchema>;

export const studentAssignmentScoresSchema = z.object({
	task: z.number(),
	coherence: z.number(),
	lexical: z.number(),
	grammar: z.number(),
});
export type StudentAssignmentScores = z.infer<
	typeof studentAssignmentScoresSchema
>;

export const studentAssignmentSchema = z.object({
	id: z.string(),
	title: z.string(),
	source: z.enum(["class_assignment", "grading"]),
	classId: z.string().nullable(),
	className: z.string().nullable(),
	due: z.string(),
	submittedAt: z.string().nullable(),
	scores: studentAssignmentScoresSchema.nullable(),
	/** TOS-30 #478: kỹ năng của đề — phân biệt nhãn chờ chấm (Writing/
	 * Speaking cần giáo viên chấm tay) với bài tự chấm (Reading/Listening).
	 * Optional: server cũ không gửi. */
	skill: z.string().nullable().optional(),
	/** TOS-30 #478: ISO datetime giáo viên "Chốt trả bài" (quiz_attempt.
	 * graded_at) — phân biệt đã chấm với đang chờ khi scores chưa đủ band.
	 * Optional: server cũ không gửi. */
	gradedAt: z.string().nullable().optional(),
	dueAt: z.string().nullable().optional(),
	/** #574: đề tự chấm có kèm phần Writing chờ giáo viên chấm. */
	hasWriting: z.boolean().optional(),
	/** Ngày buổi học (yyyy-mm-dd) gắn với bài tập nếu giáo viên chọn buổi; null/vắng = bài tập cấp lớp. */
	sessionDate: z.string().nullable().optional(),
	/** ID lượt gán bộ đề tự học (`class_study_pack.id`); null/vắng = bài tập homework giao tay. */
	classStudyPackId: z.string().nullable().optional(),
	/** Tiêu đề bộ đề tự học gắn với bài tập này. */
	studyPackTitle: z.string().nullable().optional(),
	/** Trạng thái bộ đề tự học (`active` | `cancelled`). */
	studyPackStatus: z.enum(["active", "cancelled"]).nullable().optional(),
	/** ISO datetime mở bài dự kiến (`class_assignment.available_at`). */
	availableAt: z.string().nullable().optional(),
	/** Thứ tự ngày (1-based) trong bộ đề tự học. */
	studyPackDayIndex: z.number().int().positive().nullable().optional(),
	/** Thứ tự bài trong cùng ngày của bộ đề tự học (0-based). */
	studyPackPosition: z.number().int().min(0).nullable().optional(),
	/** Loại lớp chứa bài tập ("ielts" | "communication"); optional cho tương thích ngược. */
	classType: z.enum(CLASS_TYPES).optional(),
	/** Thang chấm của bài tập ("ielts" | "communication_100"); optional cho tương thích ngược. */
	gradeScale: z.enum(GRADING_SCALES).optional(),
	/** Điểm tổng Giao tiếp (0–100) khi lớp Giao tiếp chấm theo thang 100. */
	gradeScore: z.number().nullable().optional(),
	/** Điểm từng tiêu chí thang 100 khi lớp Giao tiếp chấm theo thang 100. */
	gradeCriteria: z.record(z.string(), z.number()).nullable().optional(),
	/** Có mặt khi bài là một phần của bộ đề đã giao. */
	testDelivery: testDeliverySchema
		.extend({
			/** Số phần chưa nộp đang ẩn vì chặng 2 của lớp còn khóa. */
			lockedParts: z.number().int().positive().optional(),
		})
		.optional(),
	/** Số câu đúng của phần tự chấm đã nộp; chỉ trang bộ đề trả về. */
	objectiveScore: z
		.object({
			correctCount: z.number().int().min(0),
			totalQuestions: z.number().int().positive(),
		})
		.optional(),
});
export type StudentAssignment = z.infer<typeof studentAssignmentSchema>;

/** `GET /api/student/test-deliveries/:key`: các phần học viên được giao, đúng thứ tự. */
export const studentTestDeliveryResponseSchema = z.object({
	key: z.string(),
	title: z.string(),
	assignments: z.array(studentAssignmentSchema).min(1),
});
export type StudentTestDeliveryResponse = z.infer<
	typeof studentTestDeliveryResponseSchema
>;

export const studentOverviewSchema = z.object({
	student: z.object({
		id: z.string(),
		name: z.string(),
	}),
	classes: z.array(studentClassSchema),
	assignments: z.array(studentAssignmentSchema),
});
export type StudentOverview = z.infer<typeof studentOverviewSchema>;

export const RECORDING_RETENTION_DAYS = 90;

export const RECORDING_STATUSES = [
	"none",
	"pending",
	"ready",
	"failed",
	"expired",
] as const;
export type RecordingStatus = (typeof RECORDING_STATUSES)[number];

export const RECORDING_SOURCES = ["r2", "external"] as const;
export type RecordingSource = (typeof RECORDING_SOURCES)[number];

export const RECORDING_ZOOM_TRASH_STATUSES = [
	"none",
	"pending",
	"trashed",
	"failed",
] as const;
export type RecordingZoomTrashStatus =
	(typeof RECORDING_ZOOM_TRASH_STATUSES)[number];

export const RECORDING_ERROR_CODES = {
	DISABLED: "RECORDINGS_DISABLED",
	EXPIRED: "RECORDING_EXPIRED",
	NOT_FOUND: "RECORDING_NOT_FOUND",
	LOCKED: "RECORDING_LOCKED",
} as const;

/** Buổi học của chính học viên trong lớp (GET /api/student/classes/:classId). */
export const studentClassLessonSchema = z.object({
	id: z.string(),
	/** yyyy-mm-dd; null = lớp legacy (null theo cả lớp). */
	date: z.string().nullable(),
	/** Thứ trong tuần, Monday = 1. */
	day: z.number().int(),
	time: z.string(),
	dur: z.number().int(),
	status: z.string(),
	/** #948: chi tiết điểm danh & buổi bù cho Student Portal (KHÔNG bao giờ chứa `attendanceNote`). */
	attendance: attendanceStatusSchema.nullable().optional(),
	absenceShiftedToDate: z
		.string()
		.regex(/^\d{4}-\d{2}-\d{2}$/)
		.nullable()
		.optional(),
	makeupFromDate: z
		.string()
		.regex(/^\d{4}-\d{2}-\d{2}$/)
		.nullable()
		.optional(),
	topic: z.string(),
	hasZoom: z.boolean().optional(),
	joinUrl: z.string().nullable().optional(),
	recordingUrl: z.string().nullable().optional(),
	recordingPassword: z.string().nullable().optional(),
	recordingStatus: z.enum(RECORDING_STATUSES).optional(),
	recordingSource: z.enum(RECORDING_SOURCES).optional(),
	recordingExpiresAt: z.string().nullable().optional(),
	hasRecordingVideo: z.boolean().optional(),
	/** Metadata giáo trình ánh xạ theo buổi N ↔ bài N (optional cho tương thích ngược). */
	moduleId: z.string().nullable().optional(),
	moduleTitle: z.string().nullable().optional(),
	syllabusTitle: z.string().nullable().optional(),
	objectives: z.string().nullable().optional(),
	lessonKind: z.string().nullable().optional(),
	lectureCount: z.number().int().min(0).optional(),
	/** Số tài liệu mở rộng của buổi (`lesson_material.category = "homework"`, giữ tên trường cũ để tương thích ngược). */
	homeworkCount: z.number().int().min(0).optional(),
	/** Số bài tập tương tác được giao gắn buổi (`class_assignment.sessionDate`). */
	assignmentCount: z.number().int().min(0).optional(),
	/** Buổi thuộc chặng 2 đang khóa vì học phí (#1442): server đã bỏ link, recording, tài liệu và bài tập. */
	locked: z.boolean().optional(),
});
export type StudentClassLesson = z.infer<typeof studentClassLessonSchema>;

export const studentScheduleLessonSchema = studentClassLessonSchema.extend({
	classId: z.string(),
	className: z.string(),
});
export type StudentScheduleLesson = z.infer<typeof studentScheduleLessonSchema>;

export const studentScheduleResponseSchema = z.object({
	classes: z.array(studentClassSchema),
	lessons: z.array(studentScheduleLessonSchema),
});
export type StudentScheduleResponse = z.infer<
	typeof studentScheduleResponseSchema
>;

export const studentClassSyllabusModuleSchema = z.object({
	id: z.string(),
	title: z.string(),
	description: z.string(),
});
export type StudentClassSyllabusModule = z.infer<
	typeof studentClassSyllabusModuleSchema
>;

export const studentClassSyllabusSummarySchema = z.object({
	name: z.string(),
	description: z.string(),
	modules: z.array(studentClassSyllabusModuleSchema),
});
export type StudentClassSyllabusSummary = z.infer<
	typeof studentClassSyllabusSummarySchema
>;

export const studentClassDetailSchema = z.object({
	class: studentClassSchema.extend({ startDate: z.string() }),
	lessons: z.array(studentClassLessonSchema),
	assignments: z.array(studentAssignmentSchema),
	/** Cấu trúc giáo trình gắn với lớp (null = lớp chưa gắn giáo trình; optional cho tương thích server cũ). */
	syllabus: studentClassSyllabusSummarySchema.nullable().optional(),
});
export type StudentClassDetail = z.infer<typeof studentClassDetailSchema>;

/** Whitelist trường giáo trình an toàn cho học viên (không có ghi chú nội bộ hay trạng thái giáo viên). */
export const studentSessionCurriculumSchema = z.object({
	syllabusName: z.string(),
	moduleId: z.string(),
	moduleTitle: z.string(),
	title: z.string(),
	objectives: z.string(),
	kind: z.string(),
});
export type StudentSessionCurriculum = z.infer<
	typeof studentSessionCurriculumSchema
>;

/** Shape runtime của tài liệu buổi trong response chi tiết buổi (khớp `StudentLessonMaterialView`, không tạo vòng import runtime với `material-contracts.ts`). */
const studentSessionMaterialItemSchema: z.ZodType<StudentLessonMaterialView> =
	z.object({
		id: z.string(),
		title: z.string(),
		description: z.string(),
		kind: z.enum(["file", "link", "media"]),
		url: z.string().nullable(),
		mimeType: z.string().nullable(),
		sizeBytes: z.number().nullable(),
		originalName: z.string().nullable(),
		position: z.number().int(),
		category: z.enum(["lecture", "homework"]).optional(),
		sourceTitle: z.string().nullable().optional(),
		sourcePageStart: z.number().int().nullable().optional(),
		sourcePageEnd: z.number().int().nullable().optional(),
	});

/** Chi tiết một buổi học của học viên (GET /api/student/classes/:classId/sessions/:date). */
export const studentSessionDetailResponseSchema = z.object({
	class: z.object({
		id: z.string(),
		name: z.string(),
		type: z.enum(CLASS_TYPES).catch("ielts"),
		level: z.string(),
		mode: z.string(),
		status: z.enum(CLASS_STATUSES).catch("active"),
		teacher: studentTeacherSchema.nullable().catch(null),
	}),
	session: studentClassLessonSchema.extend({
		sessionNumber: z.number().int().min(1).nullable(),
		totalTeachingSessions: z.number().int().min(0),
	}),
	curriculum: studentSessionCurriculumSchema.nullable(),
	lectures: z.array(studentSessionMaterialItemSchema),
	/** Tài liệu mở rộng của buổi (`lesson_material.category = "homework"`, giữ tên trường cũ để tương thích ngược). */
	homeworkMaterials: z.array(studentSessionMaterialItemSchema),
	/** Danh sách bài tập tương tác được giáo viên giao gắn buổi (`class_assignment.sessionDate`). */
	assignments: z.array(studentAssignmentSchema),
	prevSessionDate: z.string().nullable(),
	nextSessionDate: z.string().nullable(),
});
export type StudentSessionDetailResponse = z.infer<
	typeof studentSessionDetailResponseSchema
>;

/** Roster "Bạn cùng lớp" — CHỈ tên + chữ tắt, không bao giờ trả
 * email/band/học phí/điểm (quy ước quyền riêng lớp học #378). */
export const classmatesResponseSchema = z.array(
	z.object({
		id: z.string(),
		name: z.string(),
		initials: z.string(),
		isMe: z.boolean(),
	}),
);
export type ClassmatesResponse = z.infer<typeof classmatesResponseSchema>;

// --- Tự luyện (phase 10, #378) — /api/student/practice domain --------------
// KHÔNG có "dictation": kỹ năng này chưa có đề trong thư viện.

/** Số đề mỗi trang catalog (design-v2 SkillCatalog PER=12). */
export const PRACTICE_CATALOG_PAGE_SIZE = 12;

/** Trần độ dài mỗi tham số filter/query của catalog tự luyện. */
export const PRACTICE_FILTER_MAX_LENGTH = 200;

/** Trần số trang hợp lệ cho catalog tự luyện — chặn tràn int64 OFFSET. */
export const PRACTICE_CATALOG_MAX_PAGE = 100_000;

/**
 * Parse tham số `page` của catalog tự luyện thành số nguyên dương trong
 * `1..PRACTICE_CATALOG_MAX_PAGE`. Trả về `null` khi vắng, sai định dạng,
 * có số 0 ở đầu, hoặc vượt ngưỡng an toàn.
 */
export function parsePracticePageParam(raw: string | undefined): number | null {
	if (raw === undefined || !/^[1-9]\d*$/.test(raw)) {
		return null;
	}
	const parsed = Number(raw);
	if (!Number.isSafeInteger(parsed) || parsed > PRACTICE_CATALOG_MAX_PAGE) {
		return null;
	}
	return parsed;
}

/** Kết quả gần nhất của CHÍNH học viên này với một đề luyện tập. `score`
 * là chuỗi hiển thị sẵn ("8/13" tự chấm, "Band 6.5" đã chấm Writing/
 * Speaking), null khi đề tự chấm mà server không derive được. */
export const practiceAttemptSummarySchema = z
	.object({
		/** ISO datetime lần nộp gần nhất. */
		submittedAt: z.string(),
		/** "graded" = giáo viên đã chấm (gradeScores có mặt). */
		status: z.enum(["submitted", "graded"]),
		score: z.string().nullable(),
	})
	.strict();
export type PracticeAttemptSummary = z.infer<
	typeof practiceAttemptSummarySchema
>;

/** Một đề luyện tập trong catalog — MỘT row `assignment_test` status ready. */
export const practiceCatalogItemSchema = z
	.object({
		testId: z.string(),
		title: z.string(),
		skill: z.enum(PRACTICE_SKILLS),
		/** Số part đã ghép trong đề (số slot `assignment_test_part`). */
		parts: z.number().int().min(1),
		/** Bộ sưu tập nguồn — null khi giáo viên không đặt. */
		collection: z.string().nullable(),
		testGroup: z.string().nullable(),
		/** Thời lượng theo phút (từ `timeLimitSeconds`) — null = không giới hạn. */
		durationMin: z.number().int().nullable(),
		/** Lượt tự luyện gần nhất của chính học viên — null = chưa làm. */
		lastAttempt: practiceAttemptSummarySchema.nullable(),
	})
	.strict();
export type PracticeCatalogItem = z.infer<typeof practiceCatalogItemSchema>;

/** Bộ facet toàn catalog (độc lập trang và bộ lọc đang chọn) — opt-in qua `?facets=1`. */
export const practiceCatalogFacetsSchema = z
	.object({
		collections: z.array(z.string()),
		types: z.array(z.string()),
		parts: z.array(z.string()),
		bands: z.array(z.string()),
	})
	.strict();
export type PracticeCatalogFacets = z.infer<typeof practiceCatalogFacetsSchema>;

/** GET /api/student/practice?skill=&collection=&part=&type=&band=&q=&page=&facets=1 — phân trang 12. */
export const practiceCatalogResponseSchema = z
	.object({
		items: z.array(practiceCatalogItemSchema),
		page: z.number().int().min(1),
		pages: z.number().int().min(1),
		total: z.number().int().min(0),
		facets: practiceCatalogFacetsSchema.optional(),
	})
	.strict();
export type PracticeCatalogResponse = z.infer<
	typeof practiceCatalogResponseSchema
>;

/** POST /api/student/practice/:testId/attempts — 201 lượt mới / 200 resume
 * lượt đang làm (cùng shape với start attempt luồng assignment). */
export const startPracticeResponseSchema = z
	.object({ attemptId: z.string().min(1) })
	.strict();
export type StartPracticeResponse = z.infer<typeof startPracticeResponseSchema>;

// --- Lịch sử học tập (phase 11, #378) — /api/student/history domain --------
// Nguồn: quiz_attempt đã nộp (practice + assignment) và vocab_review_log
// (sessionKind='review'), gom ngày theo giờ Việt Nam (vietnam-date.ts).
// KHÔNG có Dictation/Mock test — hai loại này chưa có dữ liệu thật.

/** Kỹ năng hiển thị trên trang Lịch sử: 4 skill có đề + Từ vựng (SRS). */
export const HISTORY_SKILLS = [...PRACTICE_SKILLS, "vocabulary"] as const;
export type HistorySkill = (typeof HISTORY_SKILLS)[number];

/** Số dòng mỗi trang danh sách chi tiết. */
export const HISTORY_PAGE_SIZE = 20;

/** Một ngày có hoạt động. Chỉ ngày count > 0 mới xuất hiện trong mảng —
 * client dựng lưới tháng và coi ngày vắng mặt là 0. */
export const historyDaySchema = z
	.object({
		/** yyyy-mm-dd theo giờ Việt Nam. */
		date: z.string(),
		/** Số hoạt động: lượt nộp bài + thẻ từ vựng đã ôn. */
		count: z.number().int().min(0),
		/** Tổng phút học (làm bài + ôn từ) rơi vào ngày này. */
		minutes: z.number().int().min(0),
	})
	.strict();
export type HistoryDay = z.infer<typeof historyDaySchema>;

/** GET /api/student/history/month?ym=yyyy-mm (mặc định tháng hiện tại VN). */
export const historyMonthResponseSchema = z
	.object({
		ym: z.string(),
		days: z.array(historyDaySchema),
	})
	.strict();
export type HistoryMonthResponse = z.infer<typeof historyMonthResponseSchema>;

/** Một dòng bảng tuần: đếm hoạt động theo 7 ngày Thứ 2 → Chủ nhật. */
export const historyWeekRowSchema = z
	.object({
		skill: z.enum(HISTORY_SKILLS),
		days: z.array(z.number().int().min(0)).length(7),
	})
	.strict();
export type HistoryWeekRow = z.infer<typeof historyWeekRowSchema>;

/** GET /api/student/history/week?monday=yyyy-mm-dd — ngày lẻ được chuẩn hóa
 * về Thứ Hai của tuần chứa nó; `minutes` là tổng phút mỗi ngày cho cột
 * "Thời gian" của WeekTable. */
export const historyWeekResponseSchema = z
	.object({
		monday: z.string(),
		rows: z.array(historyWeekRowSchema),
		minutes: z.array(z.number().int().min(0)).length(7),
	})
	.strict();
export type HistoryWeekResponse = z.infer<typeof historyWeekResponseSchema>;

/** Nguồn một dòng lịch sử: luyện tập / bài tập lớp / ôn từ vựng. */
export const HISTORY_ENTRY_KINDS = ["practice", "assignment", "vocab"] as const;
export type HistoryEntryKind = (typeof HISTORY_ENTRY_KINDS)[number];

/** Một dòng trong danh sách chi tiết. Vocab gộp theo ngày: 1 dòng
 * "Từ vựng" = mọi thẻ đã ôn trong ngày đó (id `vocab-<date>`). */
export const historyEntrySchema = z
	.object({
		id: z.string(),
		kind: z.enum(HISTORY_ENTRY_KINDS),
		skill: z.enum(HISTORY_SKILLS),
		title: z.string(),
		/** yyyy-mm-dd giờ Việt Nam của thời điểm nộp/ôn. */
		date: z.string(),
		/** ISO datetime — dùng sắp xếp mới nhất trước. */
		submittedAt: z.string(),
		minutes: z.number().int().min(0),
		/** Chuỗi hiển thị sẵn ("Band 6.0", "8/13") — null = chưa có điểm. */
		score: z.string().nullable(),
		/** auto = tự chấm · graded = giáo viên đã chấm · awaiting = chờ chấm. */
		status: z.enum(["auto", "graded", "awaiting"]),
		/** Attempt nguồn để mở xem lại (Writing đã chấm) — vocab luôn null. */
		attemptId: z.string().nullable(),
		/** #574: bài gộp có phần Writing để mở xem lại nhận xét ở tab kỹ năng chính. */
		hasWriting: z.boolean().optional(),
	})
	.strict();
export type HistoryEntry = z.infer<typeof historyEntrySchema>;

/** GET /api/student/history?skill=&page= — mới nhất trước, 20 dòng/trang. */
export const historyListResponseSchema = z
	.object({
		entries: z.array(historyEntrySchema),
		page: z.number().int().min(1),
		pages: z.number().int().min(1),
		total: z.number().int().min(0),
	})
	.strict();
export type HistoryListResponse = z.infer<typeof historyListResponseSchema>;

// --- Student quiz take & review (#283) — /api/student quiz attempt domain ---

export const QUIZ_ATTEMPT_STATUSES = ["in_progress", "submitted"] as const;
export type QuizAttemptStatus = (typeof QUIZ_ATTEMPT_STATUSES)[number];

/** Verdict per question — tính server-side từ questionsSnapshot (Phase 1). */
export const QUIZ_VERDICTS = ["correct", "wrong", "skipped"] as const;
export type QuizVerdict = (typeof QUIZ_VERDICTS)[number];

/** Cap answer value per autosave PATCH (RT#16) — matches the 4096-byte body cap. */
export const QUIZ_ANSWER_VALUE_MAX = 500;

/** Cap bài viết Writing (#304): Task 2 thường 250–400 từ ≈ 2.500 ký tự,
 * 10.000 là dư ~4 lần. Riêng route /essay có body cap 48KB (đủ cho 10.000
 * ký tự UTF-8 3 byte cộng escape JSON, vẫn dưới giới hạn 64KB của fetch
 * keepalive); các route quiz khác giữ cap 4096 byte. */
export const QUIZ_ESSAY_MAX = 10000;
export const QUIZ_ESSAY_BODY_MAX = 48 * 1024;

/** Autosave bài viết Writing: route PATCH /attempts/:id/essay, body `{ text }`.
 * Tách khỏi map `answers` vì map đó gắn với index câu hỏi, cap 500 ký tự và
 * đi vào gradeQuiz — đề Writing không có câu nào. */
export const quizEssayPatchSchema = z
	.object({
		text: z.string().max(QUIZ_ESSAY_MAX),
	})
	.strict();
export type QuizEssayPatch = z.infer<typeof quizEssayPatchSchema>;

/** Bài nói Speaking (#305): 1 file audio/video mỗi attempt, user chốt 50MB —
 * dưới trần 100MB body request của Worker gói Free/Pro, đủ cho audio và
 * video 720p ngắn. Upload là raw body PUT stream thẳng vào R2. */
export const QUIZ_MEDIA_MAX_BYTES = 50 * 1024 * 1024;
export const QUIZ_MEDIA_NAME_MAX = 200;

/** Tổng số file bài nói Speaking tối đa cho mỗi attempt. */
export const SPEAKING_MEDIA_MAX_FILES = 10;
/** Trần file audio Speaking (đầu vào client, sau tách video, và upload POST/PUT /media — 50 MB). */
export const SPEAKING_AUDIO_MAX_BYTES = 50 * 1024 * 1024;
/** Trần cứng OpenAI Audio Transcriptions (/v1/audio/transcriptions) & guard RAM Workers (25 MB). */
export const SPEAKING_STT_MAX_BYTES = 25 * 1024 * 1024;
/** Trần file video Speaking đầu vào trên trình duyệt học viên (200 MB). */
export const SPEAKING_VIDEO_INPUT_MAX_BYTES = 200 * 1024 * 1024;
/** Trần file video cho nhánh fallback Web Audio decode trên trình duyệt (100 MB). */
export const SPEAKING_VIDEO_WEBAUDIO_FALLBACK_MAX_BYTES = 100 * 1024 * 1024;

/** Mã lỗi chuẩn cho luồng upload/xoá/nộp bài nói Speaking của học viên. */
export const STUDENT_MEDIA_ERROR_CODES = {
	ATTEMPT_SUBMITTED: "ATTEMPT_SUBMITTED",
	MEDIA_CONFLICT: "MEDIA_CONFLICT",
	MEDIA_LIMIT_EXCEEDED: "MEDIA_LIMIT_EXCEEDED",
	MEDIA_REQUIRED: "MEDIA_REQUIRED",
} as const;
export type StudentMediaErrorCode =
	(typeof STUDENT_MEDIA_ERROR_CODES)[keyof typeof STUDENT_MEDIA_ERROR_CODES];

/** Allowlist MIME bài nói → nhãn định dạng hiển thị. Server chỉ nhận
 * Content-Type trong map này; client chuẩn hoá theo đuôi file trước khi gửi
 * (`resolveQuizMediaType`). */
export const QUIZ_MEDIA_TYPES: Readonly<Record<string, string>> = {
	"audio/mpeg": "MP3",
	"audio/mp4": "M4A",
	"audio/x-m4a": "M4A",
	"audio/aac": "AAC",
	"audio/wav": "WAV",
	"audio/x-wav": "WAV",
	"audio/wave": "WAV",
	"audio/webm": "WEBM",
	"audio/ogg": "OGG",
	"video/mp4": "MP4",
	"video/quicktime": "MOV",
	"video/webm": "WEBM",
};

/** File bài nói đã tải lên của một attempt (không lộ object key). */
export const quizAttemptMediaSchema = z
	.object({
		name: z.string(),
		type: z.string(),
		size: z.number().int().min(0),
		/** ISO datetime. */
		uploadedAt: z.string(),
	})
	.strict();
export type QuizAttemptMedia = z.infer<typeof quizAttemptMediaSchema>;

/** Phần tử bài nói Speaking có định danh & thứ tự ổn định (multi-upload). */
export const quizAttemptMediaItemSchema = z
	.object({
		id: z.string(),
		position: z.number().int().min(1),
		name: z.string(),
		type: z.string(),
		size: z.number().int().min(0),
		/** ISO datetime. */
		uploadedAt: z.string(),
	})
	.strict();
export type QuizAttemptMediaItem = z.infer<typeof quizAttemptMediaItemSchema>;

/** Response 201 của POST /api/student/attempts/:attemptId/media. */
export const quizMediaItemUploadResponseSchema = z
	.object({
		item: quizAttemptMediaItemSchema,
		/** Mirror file đầu tiên (giữ đồng bộ cache/legacy consumers). */
		media: quizAttemptMediaSchema,
		count: z.number().int().min(1).max(SPEAKING_MEDIA_MAX_FILES),
	})
	.strict();
export type QuizMediaItemUploadResponse = z.infer<
	typeof quizMediaItemUploadResponseSchema
>;

/** Response 200 của DELETE /api/student/attempts/:attemptId/media/:mediaId. */
export const quizMediaItemDeleteResponseSchema = z
	.object({
		ok: z.literal(true),
		/** Mirror file đầu tiên còn lại, hoặc null nếu đã xoá hết. */
		media: quizAttemptMediaSchema.nullable(),
		count: z.number().int().min(0).max(SPEAKING_MEDIA_MAX_FILES),
	})
	.strict();
export type QuizMediaItemDeleteResponse = z.infer<
	typeof quizMediaItemDeleteResponseSchema
>;

/** Nhận xét giáo viên cho bài Writing/Speaking — plain text. */
export const QUIZ_FEEDBACK_MAX = 5000;
export const gradingScaleSchema = z.enum(GRADING_SCALES);
/** Điểm một tiêu chí IELTS: 0–9, bước 0.5. */
export const bandScoreSchema = z
	.number()
	.refine(isBandStep, "band step 0.5 in 0..9");
/** Điểm một tiêu chí Giao tiếp: số nguyên 0–100. */
export const communicationScoreSchema = z
	.number()
	.refine(isCommunicationScore, "communication score integer 0..100");

/**
 * Chấm nháp AI Writing/Speaking (TOS-30 #478). Trạng thái của bảng
 * `ai_grading_draft` (máy trạng thái `AiGradingDraft` trong SRS):
 * `ai_processing → ai_drafted | manual_pending`; `ai_drafted →
 * teacher_reviewing | published`; `teacher_reviewing → teacher_reviewing |
 * published`; `manual_pending → published` (chấm tay).
 */
export const AI_GRADING_STATUSES = [
	"ai_processing",
	"ai_drafted",
	"teacher_reviewing",
	"manual_pending",
	"published",
] as const;
export type AiGradingStatus = (typeof AI_GRADING_STATUSES)[number];

/** Type guard trạng thái draft (đọc từ DB string → union an toàn). */
export function isAiGradingStatus(value: string): value is AiGradingStatus {
	return (AI_GRADING_STATUSES as readonly string[]).includes(value);
}

/** Chế độ chấm nháp AI (TOS-30 standard, TOS-32 quick). */
export const AI_GRADING_MODES = ["standard", "quick"] as const;
export type AiGradingMode = (typeof AI_GRADING_MODES)[number];
export function isAiGradingMode(value: string): value is AiGradingMode {
	return (AI_GRADING_MODES as readonly string[]).includes(value);
}

/**
 * Bản nháp AI nhìn từ giáo viên (GET /api/grading/:attemptId trả
 * `aiDraft`) — shape này TUYỆT ĐỐI không xuất hiện ở API học viên (BR-001,
 * test hợp đồng chặn rò rỉ). Bài chấm tay cũ (không draft) → `null`.
 */
export const aiGradingDraftViewSchema = z
	.object({
		status: z.enum(AI_GRADING_STATUSES),
		aiScores: z.record(z.string(), z.number()).nullable(),
		aiFeedback: z.string(),
		/** Điểm/nhận xét giáo viên đã "Lưu bản nháp" — null khi chưa lưu lần nào. */
		reviewedScores: z.record(z.string(), z.number()).nullable(),
		reviewedFeedback: z.string(),
		gradingMode: z.string(),
		version: z.number().int().min(1),
		errorCode: z.string().nullable(),
		/** ISO datetime "Chốt trả bài"; null khi chưa publish. */
		publishedAt: z.string().nullable(),
		/** Thang chấm của draft ("ielts" | "communication_100"); optional khi là IELTS để giữ nguyên payload cũ. */
		gradeScale: gradingScaleSchema.optional(),
	})
	.strict();
export type AiGradingDraftView = z.infer<typeof aiGradingDraftViewSchema>;

/** PATCH /api/grading/:attemptId/draft — "Lưu bản nháp" với optimistic
 * concurrency: `version` client đang thấy; lệch → 409 (nền chống lưu đè
 * E-011 của TOS-33). */
export const aiDraftPatchSchema = z
	.object({
		scores: z.record(z.string(), z.number()),
		feedback: z.string().max(QUIZ_FEEDBACK_MAX),
		version: z.number().int().min(0).optional(),
	})
	.strict();
export type AiDraftPatch = z.infer<typeof aiDraftPatchSchema>;

export const writingGradeScoresSchema = z
	.object({
		task: bandScoreSchema,
		coherence: bandScoreSchema,
		lexical: bandScoreSchema,
		grammar: bandScoreSchema,
	})
	.strict();
export const speakingGradeScoresSchema = z
	.object({
		fluency: bandScoreSchema,
		lexical: bandScoreSchema,
		grammar: bandScoreSchema,
		pronunciation: bandScoreSchema,
	})
	.strict();
export const writingCommunicationScoresSchema = z
	.object({
		task: communicationScoreSchema,
		coherence: communicationScoreSchema,
		lexical: communicationScoreSchema,
		grammar: communicationScoreSchema,
	})
	.strict();
export const speakingCommunicationScoresSchema = z
	.object({
		fluency: communicationScoreSchema,
		lexical: communicationScoreSchema,
		grammar: communicationScoreSchema,
		pronunciation: communicationScoreSchema,
	})
	.strict();
export const GRADING_FEEDBACK_AUDIO_ERROR_CODES = {
	MEDIA_STORAGE_UNAVAILABLE: "MEDIA_STORAGE_UNAVAILABLE",
	AUDIO_TOO_LARGE: "AUDIO_TOO_LARGE",
	AUDIO_TOO_SHORT: "AUDIO_TOO_SHORT",
	AUDIO_TOO_LONG: "AUDIO_TOO_LONG",
	INVALID_AUDIO_DURATION: "INVALID_AUDIO_DURATION",
	UNSUPPORTED_AUDIO_TYPE: "UNSUPPORTED_AUDIO_TYPE",
	SIZE_MISMATCH: "SIZE_MISMATCH",
	FEEDBACK_AUDIO_CONFLICT: "FEEDBACK_AUDIO_CONFLICT",
	FEEDBACK_AUDIO_LOCKED_PUBLISHED: "FEEDBACK_AUDIO_LOCKED_PUBLISHED",
	FEEDBACK_AUDIO_DRAFT_NOT_FOUND: "FEEDBACK_AUDIO_DRAFT_NOT_FOUND",
} as const;
export type GradingFeedbackAudioErrorCode =
	(typeof GRADING_FEEDBACK_AUDIO_ERROR_CODES)[keyof typeof GRADING_FEEDBACK_AUDIO_ERROR_CODES];

export const gradingFeedbackAudioSchema = z
	.object({
		type: z.string(),
		size: z.number().int().min(0),
		durationSec: z
			.number()
			.int()
			.min(0)
			.max(GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC)
			.nullable(),
		/** ISO datetime lần tải bản ghi lên server. */
		uploadedAt: z.string(),
	})
	.strict();
export type GradingFeedbackAudio = z.infer<typeof gradingFeedbackAudioSchema>;

export const gradingFeedbackAudioDraftViewSchema = z
	.object({
		action: z.enum(["replace", "delete"]),
		audio: gradingFeedbackAudioSchema.nullable(),
		version: z.number().int().min(1),
		updatedAt: z.string(),
	})
	.strict();
export type GradingFeedbackAudioDraftView = z.infer<
	typeof gradingFeedbackAudioDraftViewSchema
>;

export const gradingFeedbackAudioUploadResponseSchema = z
	.object({
		draft: gradingFeedbackAudioDraftViewSchema,
	})
	.strict();

export const gradingFeedbackAudioDeleteResponseSchema = z
	.object({
		draft: gradingFeedbackAudioDraftViewSchema.nullable(),
	})
	.strict();

/** POST /api/grading/:attemptId/grade — scores validate theo skill ở server. */
export const quizGradeInputSchema = z
	.object({
		scores: z.record(z.string(), z.number()),
		feedback: z.string().max(QUIZ_FEEDBACK_MAX),
		/** TOS-33 D4: `version` draft client đang thấy — BẮT BUỘC khi attempt
		 * có draft AI (thiếu → 409 E-011); bài chấm tay cũ không draft thì bỏ
		 * qua. Đặt ở đây thay vì schema riêng để giữ shape POST /grade. */
		version: z.number().int().min(1).optional(),
		feedbackAudioAction: z.enum(["keep", "commit_draft", "delete"]).optional(),
		feedbackAudioVersion: z.number().int().min(1).nullable().optional(),
	})
	.strict();
export type QuizGradeInput = z.infer<typeof quizGradeInputSchema>;
/** Điểm đã chấm — band luôn derive từ scores (ieltsOverallBand). */
export const quizAttemptGradeSchema = z
	.object({
		scores: z.record(z.string(), z.number()),
		band: z.number(),
		feedback: z.string(),
		/** ISO datetime lần lưu gần nhất. */
		gradedAt: z.string(),
		/** Thang chấm ("ielts" | "communication_100"); optional khi là IELTS để giữ nguyên wire cũ. */
		scale: gradingScaleSchema.optional(),
		/** Bản ghi âm nhận xét giáo viên đã công bố; optional để giữ tương thích ngược wire cũ. */
		feedbackAudio: gradingFeedbackAudioSchema.optional(),
	})
	.strict();
export type QuizAttemptGrade = z.infer<typeof quizAttemptGradeSchema>;

/**
 * Gợi ý nhận xét tổng quan bằng AI (LMS-FB-18 / #1180 — Human-in-the-Loop).
 * Dùng chung cho cả bài Placement (max 2000 ký tự) và bài Grading Writing/Speaking
 * (thang IELTS & Giao tiếp 100, max 5000 ký tự). Endpoint tuyệt đối không mutate DB.
 */
export const COMMENT_SUGGESTION_TONES = [
	"concise",
	"detailed",
	"encouraging",
] as const;
export type CommentSuggestionTone = (typeof COMMENT_SUGGESTION_TONES)[number];
export const commentSuggestionToneSchema = z.enum(COMMENT_SUGGESTION_TONES);

export const COMMENT_SUGGESTION_LANGUAGES = ["vi", "bilingual"] as const;
export type CommentSuggestionLanguage =
	(typeof COMMENT_SUGGESTION_LANGUAGES)[number];
export const commentSuggestionLanguageSchema = z.enum(
	COMMENT_SUGGESTION_LANGUAGES,
);

export const COMMENT_SUGGESTION_ERROR_CODES = {
	DISABLED: "AI_COMMENT_DISABLED",
	TIMEOUT: "AI_COMMENT_TIMEOUT",
	FAILED: "AI_COMMENT_FAILED",
	RATE_LIMITED: "AI_COMMENT_RATE_LIMITED",
} as const;
export type CommentSuggestionErrorCode =
	(typeof COMMENT_SUGGESTION_ERROR_CODES)[keyof typeof COMMENT_SUGGESTION_ERROR_CODES];

const PLACEMENT_SUGGEST_RUBRIC_SCORE = z
	.number()
	.finite()
	.min(0)
	.max(9)
	.nullable()
	.optional();

const PLACEMENT_SUGGEST_CRITERION_COMMENT = z.string().max(1000).optional();

export const placementCommentSuggestInputSchema = z
	.object({
		tone: commentSuggestionToneSchema.default("concise"),
		language: commentSuggestionLanguageSchema.default("vi"),
		writingRubric: z
			.object({
				task: PLACEMENT_SUGGEST_RUBRIC_SCORE,
				coherence: PLACEMENT_SUGGEST_RUBRIC_SCORE,
				lexical: PLACEMENT_SUGGEST_RUBRIC_SCORE,
				grammar: PLACEMENT_SUGGEST_RUBRIC_SCORE,
			})
			.strict()
			.optional(),
		writingScore: PLACEMENT_SUGGEST_RUBRIC_SCORE,
		writingCriterionComments: z
			.object({
				task: PLACEMENT_SUGGEST_CRITERION_COMMENT,
				coherence: PLACEMENT_SUGGEST_CRITERION_COMMENT,
				lexical: PLACEMENT_SUGGEST_CRITERION_COMMENT,
				grammar: PLACEMENT_SUGGEST_CRITERION_COMMENT,
			})
			.strict()
			.optional(),
		includeSpeaking: z.boolean().optional(),
		speakingRubric: z
			.object({
				fluency: PLACEMENT_SUGGEST_RUBRIC_SCORE,
				lexical: PLACEMENT_SUGGEST_RUBRIC_SCORE,
				grammar: PLACEMENT_SUGGEST_RUBRIC_SCORE,
				pronunciation: PLACEMENT_SUGGEST_RUBRIC_SCORE,
			})
			.strict()
			.nullable()
			.optional(),
		speakingScore: PLACEMENT_SUGGEST_RUBRIC_SCORE,
		speakingCriterionComments: z
			.object({
				fluency: PLACEMENT_SUGGEST_CRITERION_COMMENT,
				lexical: PLACEMENT_SUGGEST_CRITERION_COMMENT,
				grammar: PLACEMENT_SUGGEST_CRITERION_COMMENT,
				pronunciation: PLACEMENT_SUGGEST_CRITERION_COMMENT,
			})
			.strict()
			.nullable()
			.optional(),
		recommendedCourse: z.string().max(200).nullable().optional(),
		existingFeedback: z.string().max(2000).optional(),
	})
	.strict();
export type PlacementCommentSuggestInput = z.input<
	typeof placementCommentSuggestInputSchema
>;
export type PlacementCommentSuggestRequest = z.output<
	typeof placementCommentSuggestInputSchema
>;

export const gradingCommentSuggestInputSchema = z
	.object({
		tone: commentSuggestionToneSchema.default("concise"),
		language: commentSuggestionLanguageSchema.default("vi"),
		scores: z
			.record(z.string(), z.number().finite().min(0).max(100).nullable())
			.optional(),
		existingFeedback: z.string().max(QUIZ_FEEDBACK_MAX).optional(),
	})
	.strict();
export type GradingCommentSuggestInput = z.input<
	typeof gradingCommentSuggestInputSchema
>;
export type GradingCommentSuggestRequest = z.output<
	typeof gradingCommentSuggestInputSchema
>;

export const commentSuggestionResponseSchema = z
	.object({
		comment: z.string().min(1),
		tone: commentSuggestionToneSchema,
		language: commentSuggestionLanguageSchema,
		model: z.string().min(1).optional(),
		truncated: z.boolean().optional(),
	})
	.strict();
export type CommentSuggestionResponse = z.infer<
	typeof commentSuggestionResponseSchema
>;

/**
 * Chuẩn hóa nhận xét AI trả về: bỏ ký tự điều khiển (giữ `\n`), gộp dòng trống
 * thừa và cắt an toàn trong giới hạn `maxLength` tại ranh giới câu/từ hợp lý.
 */
export function normalizeSuggestedComment(
	raw: string,
	maxLength: number,
): { comment: string; truncated: boolean } {
	let cleaned = "";
	const normalizedNewlines = raw.replace(/\r\n?/g, "\n");
	for (let i = 0; i < normalizedNewlines.length; i += 1) {
		const code = normalizedNewlines.charCodeAt(i);
		if (code === 0x0a || code === 0x09 || (code >= 0x20 && code !== 0x7f)) {
			cleaned += normalizedNewlines[i];
		}
	}
	cleaned = cleaned
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();

	if (maxLength <= 0) {
		return { comment: "", truncated: cleaned.length > 0 };
	}
	if (cleaned.length <= maxLength) {
		return { comment: cleaned, truncated: false };
	}
	if (maxLength === 1) {
		return { comment: "…", truncated: true };
	}
	const budget = maxLength - 1;
	let slice = cleaned.slice(0, budget).trimEnd();
	const lastSentenceEnd = Math.max(
		slice.lastIndexOf(". "),
		slice.lastIndexOf("! "),
		slice.lastIndexOf("? "),
		slice.lastIndexOf("\n"),
	);
	if (lastSentenceEnd >= Math.floor(budget * 0.6)) {
		slice = slice.slice(0, lastSentenceEnd + 1).trimEnd();
	} else {
		const lastSpace = slice.lastIndexOf(" ");
		if (lastSpace >= Math.floor(budget * 0.7)) {
			slice = slice.slice(0, lastSpace).trimEnd();
		}
	}
	const result = `${slice}…`;
	return {
		comment: result.length <= maxLength ? result : cleaned.slice(0, maxLength),
		truncated: true,
	};
}

/** Highlight + ghi chú giáo viên trên essay Writing (#332). Offset là index
 * UTF-16 (String.slice) trên essay đã nộp — essay đóng băng sau nộp. */
export const QUIZ_ANNOTATION_NOTE_MAX = 1000;
export const QUIZ_ANNOTATIONS_MAX = 200;
export const QUIZ_ANNOTATION_SPAN_MAX = 1000;

// ─── Speaking Transcript, Grammar Highlights & Idea Expansion ───────────────

export const SPEAKING_ANALYSIS_STATUSES = [
	"processing",
	"transcribed",
	"ready",
	"failed",
] as const;
export type SpeakingAnalysisStatus =
	(typeof SPEAKING_ANALYSIS_STATUSES)[number];

export const SPEAKING_ANALYSIS_ERROR_CODES = {
	DISABLED: "SPEAKING_ANALYSIS_DISABLED",
	MEDIA_MISSING: "SPEAKING_ANALYSIS_MEDIA_MISSING",
	MEDIA_TOO_LARGE: "SPEAKING_ANALYSIS_MEDIA_TOO_LARGE",
	UNSUPPORTED_MEDIA: "SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA",
	NO_AUDIO_TRACK: "SPEAKING_ANALYSIS_NO_AUDIO_TRACK",
	AUDIO_EXTRACT_FAILED: "SPEAKING_ANALYSIS_AUDIO_EXTRACT_FAILED",
	AUDIO_TOO_LARGE: "SPEAKING_ANALYSIS_AUDIO_TOO_LARGE",
	NO_TRANSCRIPT: "SPEAKING_ANALYSIS_NO_TRANSCRIPT",
	TIMEOUT: "SPEAKING_ANALYSIS_TIMEOUT",
	FAILED: "SPEAKING_ANALYSIS_FAILED",
	RATE_LIMITED: "SPEAKING_ANALYSIS_RATE_LIMITED",
	LOCKED: "SPEAKING_ANALYSIS_LOCKED",
} as const;
export type SpeakingAnalysisErrorCode =
	(typeof SPEAKING_ANALYSIS_ERROR_CODES)[keyof typeof SPEAKING_ANALYSIS_ERROR_CODES];

const SPEAKING_ANALYSIS_RETRYABLE_ERROR_CODES = new Set<string>([
	SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_MISSING,
	SPEAKING_ANALYSIS_ERROR_CODES.NO_TRANSCRIPT,
	SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT,
	SPEAKING_ANALYSIS_ERROR_CODES.FAILED,
	SPEAKING_ANALYSIS_ERROR_CODES.RATE_LIMITED,
]);

export function isSpeakingAnalysisRetryableError(
	code: string | null | undefined,
): boolean {
	return (
		typeof code === "string" &&
		SPEAKING_ANALYSIS_RETRYABLE_ERROR_CODES.has(code)
	);
}

export const SPEAKING_GRAMMAR_CATEGORIES = [
	"grammar",
	"lexical",
	"fluency",
	"pronunciation",
] as const;
export type SpeakingGrammarCategory =
	(typeof SPEAKING_GRAMMAR_CATEGORIES)[number];

export const SPEAKING_IDEA_CATEGORIES = [
	"expand",
	"example",
	"follow_up",
	"vocabulary",
	"structure",
] as const;
export type SpeakingIdeaCategory = (typeof SPEAKING_IDEA_CATEGORIES)[number];

export const SPEAKING_ITEM_SOURCES = ["ai", "teacher"] as const;
export type SpeakingItemSource = (typeof SPEAKING_ITEM_SOURCES)[number];

export const SPEAKING_TRANSCRIPT_MAX = 40_000;
export const SPEAKING_ANALYSIS_MIN_WORDS_FOR_AI = 15;
export const SPEAKING_GRAMMAR_ISSUES_AI_MAX = 20;
export const SPEAKING_GRAMMAR_ISSUES_MAX = 60;
export const SPEAKING_IDEA_SUGGESTIONS_AI_MAX = 8;
export const SPEAKING_IDEA_SUGGESTIONS_MAX = 20;
export const SPEAKING_QUOTE_MAX = 300;
export const SPEAKING_CORRECTION_MAX = 300;
export const SPEAKING_EXPLANATION_MAX = 600;
export const SPEAKING_IDEA_TITLE_MAX = 160;
export const SPEAKING_IDEA_GAP_MAX = 400;
export const SPEAKING_IDEA_SUGGESTION_MAX = 800;
export const SPEAKING_IDEA_SAMPLE_MAX = 400;

export const speakingGrammarIssueSchema = z
	.object({
		id: z.string().trim().min(1).max(64),
		category: z.enum(SPEAKING_GRAMMAR_CATEGORIES).default("grammar"),
		quote: z.string().trim().min(1).max(SPEAKING_QUOTE_MAX),
		start: z.number().int().min(0).nullable().default(null),
		end: z.number().int().min(1).nullable().default(null),
		correction: z.string().max(SPEAKING_CORRECTION_MAX).default(""),
		explanation: z.string().max(SPEAKING_EXPLANATION_MAX).default(""),
		source: z.enum(SPEAKING_ITEM_SOURCES).default("ai"),
	})
	.strict()
	.refine(
		(v) =>
			(v.start === null && v.end === null) ||
			(v.start !== null && v.end !== null && v.end > v.start),
		"start and end must both be null or form a valid non-empty span",
	);
export type SpeakingGrammarIssue = z.infer<typeof speakingGrammarIssueSchema>;

export const speakingIdeaSuggestionSchema = z
	.object({
		id: z.string().trim().min(1).max(64),
		category: z.enum(SPEAKING_IDEA_CATEGORIES).default("expand"),
		title: z.string().trim().min(1).max(SPEAKING_IDEA_TITLE_MAX),
		currentGap: z.string().max(SPEAKING_IDEA_GAP_MAX).default(""),
		suggestion: z.string().trim().min(1).max(SPEAKING_IDEA_SUGGESTION_MAX),
		samplePhrase: z.string().max(SPEAKING_IDEA_SAMPLE_MAX).default(""),
		targetQuote: z
			.string()
			.trim()
			.min(1)
			.max(SPEAKING_QUOTE_MAX)
			.nullable()
			.default(null),
		start: z.number().int().min(0).nullable().default(null),
		end: z.number().int().min(1).nullable().default(null),
		source: z.enum(SPEAKING_ITEM_SOURCES).default("ai"),
	})
	.strict()
	.refine(
		(v) =>
			(v.start === null && v.end === null) ||
			(v.start !== null && v.end !== null && v.end > v.start),
		"start and end must both be null or form a valid non-empty span",
	)
	.refine(
		(v) => v.targetQuote !== null || (v.start === null && v.end === null),
		"start and end must be null when targetQuote is null",
	);
export type SpeakingIdeaSuggestion = z.infer<
	typeof speakingIdeaSuggestionSchema
>;

export const SPEAKING_ANALYSIS_SKIPPED_REASONS = [
	"media_too_large",
	"unsupported_media",
	"no_audio_track",
	"audio_extract_failed",
	"no_transcript",
	"failed",
] as const;
export type SpeakingAnalysisSkippedReason =
	(typeof SPEAKING_ANALYSIS_SKIPPED_REASONS)[number];

export const speakingAnalysisSkippedFileSchema = z
	.object({
		mediaId: z.string(),
		position: z.number().int().min(1),
		ordinal: z.number().int().min(1),
		name: z.string(),
		size: z.number().int().min(0),
		reason: z.enum(SPEAKING_ANALYSIS_SKIPPED_REASONS),
	})
	.strict();
export type SpeakingAnalysisSkippedFile = z.infer<
	typeof speakingAnalysisSkippedFileSchema
>;

export const speakingTranscriptAnalysisViewSchema = z
	.object({
		status: z.enum(SPEAKING_ANALYSIS_STATUSES),
		transcript: z.string(),
		wordCount: z.number().int().min(0),
		grammarIssues: z.array(speakingGrammarIssueSchema),
		ideaSuggestions: z.array(speakingIdeaSuggestionSchema),
		errorCode: z.string().nullable(),
		transcribeModel: z.string().nullable().optional(),
		analysisModel: z.string().nullable().optional(),
		startedAt: z.string(),
		completedAt: z.string().nullable(),
		updatedAt: z.string(),
		skippedFiles: z.array(speakingAnalysisSkippedFileSchema).optional(),
	})
	.strict();
export type SpeakingTranscriptAnalysisView = z.infer<
	typeof speakingTranscriptAnalysisViewSchema
>;

export const speakingAnalysisTriggerInputSchema = z
	.object({
		mode: z.enum(["reanalyze", "full"]).default("reanalyze"),
	})
	.strict();
export type SpeakingAnalysisTriggerInput = z.input<
	typeof speakingAnalysisTriggerInputSchema
>;

export const speakingAnalysisPatchInputSchema = z
	.object({
		grammarIssues: z
			.array(
				speakingGrammarIssueSchema.refine(
					(v) =>
						v.correction.trim().length > 0 || v.explanation.trim().length > 0,
					"grammar issue requires correction or explanation",
				),
			)
			.max(SPEAKING_GRAMMAR_ISSUES_MAX)
			.optional(),
		ideaSuggestions: z
			.array(speakingIdeaSuggestionSchema)
			.max(SPEAKING_IDEA_SUGGESTIONS_MAX)
			.optional(),
	})
	.strict()
	.refine(
		(v) => v.grammarIssues !== undefined || v.ideaSuggestions !== undefined,
		"at least one field must be provided",
	);
export type SpeakingAnalysisPatchInput = z.infer<
	typeof speakingAnalysisPatchInputSchema
>;
export const essayAnnotationSchema = z
	.object({
		id: z.string(),
		start: z.number().int().min(0),
		end: z.number().int().min(1),
		note: z.string(),
	})
	.strict();
export type EssayAnnotation = z.infer<typeof essayAnnotationSchema>;
/** POST /api/grading/:attemptId/annotations — biên kiểm thêm theo essay ở server. */
export const essayAnnotationCreateSchema = z
	.object({
		start: z.number().int().min(0),
		end: z.number().int().min(1),
		note: z.string().max(QUIZ_ANNOTATION_NOTE_MAX),
	})
	.strict()
	.refine((v) => v.end > v.start, "end must be greater than start");
export type EssayAnnotationCreate = z.infer<typeof essayAnnotationCreateSchema>;
/** PATCH /api/grading/:attemptId/annotations/:annotationId. */
export const essayAnnotationPatchSchema = z
	.object({ note: z.string().max(QUIZ_ANNOTATION_NOTE_MAX) })
	.strict();
export type EssayAnnotationPatch = z.infer<typeof essayAnnotationPatchSchema>;

/** Một phần đề trong bài nộp Writing/Speaking nhiều phần (LMS-FB-17 / #1179). */
export const teacherSubmissionPromptPartSchema = z
	.object({
		part: z.string(),
		title: z.string().optional(),
		prompt: z.string(),
		imageUrl: z.string(),
		cueTopic: z.string(),
		cuePoints: z.string(),
		note: z.string(),
		intro: z.string().optional(),
		wordBank: z.array(z.string()).optional(),
	})
	.strict();
export type TeacherSubmissionPromptPart = z.infer<
	typeof teacherSubmissionPromptPartSchema
>;

/** GET /api/grading/:attemptId — bài nộp Writing/Speaking cho giáo viên chấm. */
export const teacherSubmissionSchema = z
	.object({
		attemptId: z.string(),
		classAssignmentId: z.string(),
		classId: z.string(),
		className: z.string(),
		title: z.string(),
		due: z.string(),
		student: z.object({ id: z.string(), name: z.string() }).strict(),
		skill: z.enum(["writing", "speaking"]),
		part: z.string(),
		prompt: z
			.object({
				prompt: z.string(),
				imageUrl: z.string(),
				cueTopic: z.string(),
				cuePoints: z.string(),
				note: z.string(),
				intro: z.string().optional(),
				wordBank: z.array(z.string()).optional(),
			})
			.strict(),
		/** Danh sách đầy đủ các phần đề (không bị cắt bởi `.limit(1)` trên đề nhiều phần);
		 * optional để tương thích ngược với payload cũ. */
		promptParts: z.array(teacherSubmissionPromptPartSchema).optional(),
		startedAt: z.string(),
		submittedAt: z.string(),
		essay: z.string().nullable(),
		media: quizAttemptMediaSchema.nullable(),
		mediaItems: z
			.array(quizAttemptMediaItemSchema)
			.max(SPEAKING_MEDIA_MAX_FILES)
			.optional(),
		grade: quizAttemptGradeSchema.nullable(),
		/** Highlight + ghi chú trên essay (#332) — server luôn gửi; optional
		 * để bundle mới + server cũ không throw. Speaking luôn `[]`. */
		annotations: z.array(essayAnnotationSchema).optional(),
		/** Bài tự luyện (phase 10, #378): KHÔNG gắn lớp — `classId`/
		 * `classAssignmentId` là chuỗi rỗng, `className` là nhãn "Luyện tập",
		 * `due` rỗng. Optional để bundle cũ + server mới không throw. */
		practice: z.literal(true).optional(),
		/** TOS-30: bản nháp AI + nháp rà của giáo viên. Optional cho bundle
		 * cũ; `null` = bài chấm tay cũ không có draft. Học viên không bao giờ
		 * nhận shape này (BR-001). */
		aiDraft: aiGradingDraftViewSchema.nullable().optional(),
		/** #574: kết quả phần trắc nghiệm tự chấm của bài gộp (chỉ gửi khi bài gộp). */
		objective: z
			.object({
				correctCount: z.number().int().min(0),
				totalCount: z.number().int().min(0),
			})
			.strict()
			.optional(),
		/** Loại lớp ("communication" khi thuộc lớp Giao tiếp); optional để giữ nguyên payload IELTS. */
		classType: z.enum(CLASS_TYPES).optional(),
		/** Phương thức chấm của bài này ("communication_100" khi thuộc lớp Giao tiếp). */
		gradingScale: gradingScaleSchema.optional(),
		/** Transcript & phân tích Speaking cho giáo viên (chỉ serialize khi skill === "speaking"). */
		speakingAnalysis: speakingTranscriptAnalysisViewSchema
			.nullable()
			.optional(),
		/** Bản ghi âm nhận xét đang ở staging/nháp; chỉ serialize khi bài chưa publish và có dòng staging. */
		feedbackAudioDraft: gradingFeedbackAudioDraftViewSchema.optional(),
	})
	.strict();
export type TeacherSubmission = z.infer<typeof teacherSubmissionSchema>;

/** Một dòng trong hàng chờ chấm Writing/Speaking (GET /api/grading, #383) —
 * hợp nhất cả bài giao theo lớp (mode='assignment') và tự luyện
 * (mode='practice', classId='', className='Luyện tập', due=''). */
export const gradingQueueItemSchema = z
	.object({
		attemptId: z.string(),
		mode: z.enum(["assignment", "practice"]),
		classId: z.string(),
		className: z.string(),
		title: z.string(),
		due: z.string(),
		student: z.object({ id: z.string(), name: z.string() }).strict(),
		skill: z.enum(["writing", "speaking"]),
		part: z.string(),
		submittedAt: z.string(),
		grade: quizAttemptGradeSchema.nullable(),
		/** TOS-30: trạng thái draft AI của attempt; `null` khi bài không có
		 * draft (chấm tay cũ). Optional để bundle cũ không throw. */
		aiStatus: z.enum(AI_GRADING_STATUSES).nullable().optional(),
		/** TOS-32: chế độ chấm nháp AI ("standard" | "quick"); `null` khi bài không có draft. */
		aiGradingMode: z.enum(AI_GRADING_MODES).nullable().optional(),
		/** Loại lớp ("communication" khi thuộc lớp Giao tiếp); optional để giữ nguyên payload IELTS. */
		classType: z.enum(CLASS_TYPES).optional(),
	})
	.strict();
export type GradingQueueItem = z.infer<typeof gradingQueueItemSchema>;

/** GET /api/grading — danh sách bài nộp Writing/Speaking cho giáo viên chấm. */
export const gradingQueueResponseSchema = z
	.object({
		items: z.array(gradingQueueItemSchema),
	})
	.strict();
export type GradingQueueResponse = z.infer<typeof gradingQueueResponseSchema>;

export const gradingQueueAutoScoreSchema = z
	.object({
		correctCount: z.number().int().min(0),
		totalCount: z.number().int().min(0),
	})
	.strict();
export type GradingQueueAutoScore = z.infer<typeof gradingQueueAutoScoreSchema>;

/**
 * GET /api/grading?includeAuto=1 — dòng hàng chờ mở rộng gồm cả 6 kỹ năng (#978).
 * Giữ `gradingQueueItemSchema` v1 nguyên vẹn để tránh vỡ deploy skew `.strict()`.
 */
export const gradingQueueItemV2Schema = gradingQueueItemSchema
	.omit({ skill: true })
	.extend({
		skill: z.enum(["writing", "speaking", ...AUTO_GRADABLE_SKILLS]),
		autoScore: gradingQueueAutoScoreSchema.nullable().optional(),
	})
	.strict();
export type GradingQueueItemV2 = z.infer<typeof gradingQueueItemV2Schema>;

export const gradingQueueV2ResponseSchema = z
	.object({
		items: z.array(gradingQueueItemV2Schema),
	})
	.strict();
export type GradingQueueV2Response = z.infer<
	typeof gradingQueueV2ResponseSchema
>;

/** Một ca học chưa điểm danh — lớp dated có `date` (yyyy-mm-dd), lớp legacy bỏ qua `date`. */
export const dashboardReminderItemSchema = z
	.object({
		classId: z.string(),
		className: z.string(),
		time: z.string(),
		dur: z.number(),
		date: z
			.string()
			.regex(/^\d{4}-\d{2}-\d{2}$/)
			.optional(),
	})
	.strict();
export type DashboardReminderItem = z.infer<typeof dashboardReminderItemSchema>;

/** GET /api/dashboard/reminders — bộ đếm 3 thẻ "Việc cần làm hôm nay" (TOS-6,
 * issue #439; mở rộng nợ quá hạn ở #959). `tuition` vắng mặt khi scope không
 * có quyền tài chính (TA), không trả `null` hay số 0. `date` là yyyy-mm-dd giờ
 * Việt Nam dùng cho link `/attendance?date=`. `today`, `overdue` và
 * `items[].date` là optional để an toàn deploy skew 2 chiều với client `.strict()`
 * (client mới opt-in qua `?v=2`). */
export const dashboardRemindersResponseSchema = z
	.object({
		date: z.string(),
		attendance: z
			.object({
				pending: z.number(),
				today: z.number().int().min(0).optional(),
				overdue: z.number().int().min(0).optional(),
				items: z.array(dashboardReminderItemSchema),
			})
			.strict(),
		overdueGrading: z
			.object({
				count: z.number(),
				writing: z.number(),
				speaking: z.number(),
			})
			.strict(),
		tuition: z
			.object({
				students: z.number(),
				outstanding: z.number(),
			})
			.strict()
			.optional(),
		/** Lớp đang có Self Study Plan còn bài chưa hết hạn. Snapshot không chứa các
		 * bài này nên client không tự suy ra được. Chỉ gửi khi client yêu cầu
		 * `?studyPacks=1`, vì bundle cũ đọc `?v=2` bằng schema `.strict()`. */
		studyPackClassIds: z.array(z.string()).optional(),
	})
	.strict();
export type DashboardReminders = z.infer<
	typeof dashboardRemindersResponseSchema
>;

/** Mục tiêu số từ tối thiểu IELTS Writing theo part — chỉ cảnh báo ở client,
 * không chặn nộp (user chốt #304). Part lạ → không hiện mục tiêu. */
export const WRITING_MIN_WORDS: Readonly<Record<string, number>> = {
	task1: 150,
	task2: 250,
};

/** Body của POST start/submit — exactly `{}` (mirror lessonActionSchema). */
export const quizAttemptActionSchema = z.object({}).strict();
export type QuizAttemptAction = z.infer<typeof quizAttemptActionSchema>;

/** Autosave 1 câu: `q` là index 0-based; range check chạy server-side với
 * snapshot length (contract không biết độ dài đề). */
export const quizAnswerPatchSchema = z
	.object({
		q: z.number().int().min(0),
		value: z.string().max(QUIZ_ANSWER_VALUE_MAX),
	})
	.strict();
export type QuizAnswerPatch = z.infer<typeof quizAnswerPatchSchema>;

/** Câu hỏi đã sanitize cho take surface — `answer`/`alts` bị strip (RT#6). */
export const studentQuizQuestionSchema = z
	.object({
		stem: z.string(),
		opts: z.array(z.string()).nullable(),
		/** Dạng bài hiệu dụng của câu (server resolve `question.type ??
		 * prompt.type`). OPTIONAL phía client dù server luôn gửi: client
		 * student strict-parse payload, bundle cũ + server mới không được
		 * throw trong cửa sổ deploy — client đọc `question.type ??
		 * detail.type` (fallback kép). */
		type: z.string().optional(),
		pin: z.object({ x: z.number(), y: z.number() }).nullish(),
		/** Khóa tập đáp án không thứ tự cho `mcq_many` — optional để tương thích ngược. */
		answerSet: z.string().trim().min(1).max(20).nullish(),
		/** Nghĩa tiếng Việt tham khảo cho từng câu shadowing — optional trên wire. */
		translation: z.string().optional(),
		/** Đoạn của câu trong video và MP3 — chỉ gửi cho bài shadowing. */
		startMs: z.number().int().min(0).optional(),
		endMs: z.number().int().min(1).optional(),
	})
	.strict();
export type StudentQuizQuestion = z.infer<typeof studentQuizQuestionSchema>;

/** Nhóm câu hỏi gửi xuống màn làm bài học viên (giữ nguyên hướng dẫn + optionBank riêng từng nhóm). */
export const studentQuizGroupSchema = z
	.object({
		id: z.string(),
		type: z.string(),
		instruction: z.string(),
		startIndex: z.number().int().min(0),
		count: z.number().int().min(1).max(40),
		optionBank: z.array(z.string()).default([]),
		answersInline: z.boolean().optional(),
		splitContent: z.boolean().optional(),
		dragDrop: z.boolean().optional(),
	})
	.strict();
export type StudentQuizGroup = z.infer<typeof studentQuizGroupSchema>;

/**
 * GET /api/student/assignments/:assignmentId/quiz — đề sạch cho take screen.
 * Paper fields đọc từ prompt hiện tại; `questions` lấy từ `questionsSnapshot`
 * của attempt khi đã start (RT#3), còn `note`, `transcript` (nguồn suy ra đáp
 * án listening) và answer key không bao giờ xuống wire — transcript không có
 * mặt trong payload. `attempt.answers` cho resume; null khi chưa start.
 */
export const studentQuizDetailSchema = z
	.object({
		assignmentId: z.string(),
		/** ID lớp của lượt giao bài (null/undefined với đề tự luyện hoặc dữ liệu cũ — LMS-FB-29). */
		classId: z.string().nullable().optional(),
		title: z.string(),
		due: z.string(),
		/** ISO datetime hạn nộp (UTC, tính từ giờ VN lúc giao); null/undefined trên dữ liệu cũ hoặc bài tự luyện (#572, #587). */
		dueAt: z.string().nullable().optional(),
		/** Thời lượng làm bài (giây) của đề tự luyện; null = không giới hạn, undefined = không gửi (assignment/bundle cũ) (#880, #883). */
		timeLimitSeconds: z.number().int().positive().nullable().optional(),
		/** Số phần (slot) ghép trong đề tự luyện (#883). */
		partsCount: z.number().int().min(1).optional(),
		/** Bộ sưu tập nguồn của đề tự luyện (#883). */
		collection: z.string().nullable().optional(),
		/** Nhóm đề trong bộ sưu tập (#883). */
		testGroup: z.string().nullable().optional(),
		/** Mô tả đề tự luyện (rich-text HTML từ thư viện/giáo viên) (#883). */
		description: z.string().nullable().optional(),
		skill: z.string(),
		part: z.string(),
		type: z.string(),
		band: z.string(),
		level: z.string().optional(),
		intro: z.string(),
		prompt: z.string(),
		passage: z.string(),
		cueTopic: z.string(),
		cuePoints: z.string(),
		audioName: z.string(),
		hasAudio: z.boolean().optional(),
		/** Mã video YouTube — chỉ gửi cho bài shadowing có ít nhất một câu có mốc. */
		youtubeId: z.string().regex(YOUTUBE_ID_REGEX).optional(),
		imageUrl: z.string(),
		optionBank: z.array(z.string()),
		/** Ngân hàng cụm từ gợi ý (Word Bank) của đề Speaking — chỉ gửi khi khác rỗng. */
		wordBank: z.array(z.string()).optional(),
		/** "Hướng dẫn thêm" của giáo viên — CHỈ có với đề Speaking (#305):
		 * đề Speaking không có answer key nên note là hướng dẫn cho học viên;
		 * đề tự chấm vẫn giữ kín note tới sau khi nộp (RT#6). */
		note: z.string().optional(),
		questions: z.array(studentQuizQuestionSchema),
		/** Nhóm câu hỏi có cấu trúc từ thư viện đề — giữ optionBank + instruction riêng từng nhóm. */
		groups: z.array(studentQuizGroupSchema).optional(),
		/** #574: đề phần Writing đính kèm của bài gộp (chỉ gửi khi có). */
		writing: studentWritingSectionSchema.optional(),
		attempt: z
			.object({
				id: z.string(),
				status: z.enum(QUIZ_ATTEMPT_STATUSES),
				answers: z.record(z.string(), z.string()),
				/** Bài viết Writing đã autosave — optional để bundle cũ + server
				 * mới không throw trong cửa sổ deploy (#304). */
				essay: z.string().optional(),
				/** File bài nói Speaking đã tải lên (#305) — optional cùng lý
				 * do với `essay`. */
				media: quizAttemptMediaSchema.nullable().optional(),
				/** Danh sách file bài nói Speaking theo thứ tự (opt-in qua `?mediaV=2` hoặc khi `>= 2` file). */
				mediaItems: z
					.array(quizAttemptMediaItemSchema)
					.max(SPEAKING_MEDIA_MAX_FILES)
					.optional(),
				/** ISO datetime thời điểm bắt đầu lượt làm bài (server-authored) để neo đồng hồ đếm ngược. */
				startedAt: z.string().optional(),
			})
			.nullable(),
	})
	.strict();
export type StudentQuizDetail = z.infer<typeof studentQuizDetailSchema>;

/** POST submit → counters (idempotent: double submit trả đúng shape này). */
export const quizSubmitResultSchema = z
	.object({
		correctCount: z.number().int().min(0),
		totalCount: z.number().int().min(0),
		wrongCount: z.number().int().min(0),
		skippedCount: z.number().int().min(0),
	})
	.strict();
export type QuizSubmitResult = z.infer<typeof quizSubmitResultSchema>;

/** Một dòng compact cho summary list: n → đáp án học viên → đáp án đúng. */
export const quizAttemptItemSchema = z
	.object({
		verdict: z.enum(QUIZ_VERDICTS),
		key: z.string(),
		answer: z.string().nullable(),
		/** Câu hỏi dạng plain text lấy từ snapshot. Summary của học viên gửi cho mọi
		 * dạng câu; payload chấm của giáo viên chỉ gửi cho câu `classify`. Vắng mặt
		 * khi stem rỗng hoặc server cũ. */
		stem: z.string().optional(),
	})
	.strict();
export type QuizAttemptItem = z.infer<typeof quizAttemptItemSchema>;

/**
 * GET /api/student/attempts/:attemptId — summary sau nộp. 409 khi attempt
 * còn `in_progress` (RT#6) nên payload thành công luôn là đã submit.
 */
export const quizAttemptSummarySchema = z
	.object({
		id: z.string(),
		assignmentId: z.string(),
		/** ID lớp của lượt giao bài để nút Thoát trên màn kết quả quay đúng lớp (LMS-FB-29). */
		classId: z.string().nullable().optional(),
		title: z.string(),
		status: z.enum(QUIZ_ATTEMPT_STATUSES),
		correctCount: z.number().int().min(0),
		wrongCount: z.number().int().min(0),
		skippedCount: z.number().int().min(0),
		totalCount: z.number().int().min(0),
		/** ISO datetime — duration hiển thị = submittedAt − startedAt. */
		startedAt: z.string(),
		submittedAt: z.string(),
		items: z.array(quizAttemptItemSchema),
		/** Bài viết Writing đã nộp — null/undefined khi đề không phải Writing.
		 * Optional bảo vệ chiều client mới + server cũ (key vắng mặt không
		 * throw). CHIỀU NGƯỢC lại không bảo vệ được: schema này `.strict()`
		 * nên bundle cũ (chưa có key essay) parse payload mới sẽ throw
		 * Unrecognized key cho tới khi reload lấy bundle mới (#304,
		 * code-review F2 — cùng cửa sổ đã chấp nhận ở precedent `type`
		 * #286; server + student phải deploy cùng release). */
		essay: z.string().nullable().optional(),
		/** Skill của đề (#305) — summary rẽ nhánh Speaking theo field này.
		 * Optional cùng precedent `essay`: vắng mặt = server cũ, xử lý như đề
		 * không phải Speaking. */
		skill: z.string().optional(),
		/** File bài nói đã nộp — null khi đề không phải Speaking hoặc bài
		 * Speaking cũ nộp trước #305. */
		media: quizAttemptMediaSchema.nullable().optional(),
		/** Danh sách file bài nói Speaking đã nộp theo thứ tự (opt-in qua `?mediaV=2` hoặc khi `>= 2` file). */
		mediaItems: z
			.array(quizAttemptMediaItemSchema)
			.max(SPEAKING_MEDIA_MAX_FILES)
			.optional(),
		/** Điểm giáo viên chấm (Writing/Speaking). Server CHỈ gửi key khi đã
		 * chấm — bundle cũ (strict) chỉ lỗi parse ở attempt đã chấm. */
		grade: quizAttemptGradeSchema.nullable().optional(),
		/** Part của đề (task1/task2/part1…) — server CHỈ gửi kèm `grade`, để
		 * nhãn tiêu chí Writing đúng TA/TR; cùng lý do strict ở trên. */
		part: z.string().optional(),
		/** Highlight + ghi chú giáo viên (#332) — server CHỈ gửi khi đã chấm +
		 * Writing + có ít nhất 1 highlight, cùng lý do strict của `grade`. */
		annotations: z.array(essayAnnotationSchema).optional(),
		/** Lượt tự luyện (phase 10) — server CHỈ gửi khi attempt practice;
		 * `testId` là đề thư viện nguồn để client dựng URL take/review. */
		practice: z.literal(true).optional(),
		testId: z.string().optional(),
		/** Dạng bài cấp snapshot (vd `"shadowing"`) — server CHỈ gửi khi là bài
		 * shadowing theo snapshot đã đóng băng để an toàn trước `.strict()` ở
		 * bundle cũ hơn cho mọi attempt thường. */
		type: z.string().optional(),
		/** Loại lớp (vd `"communication"`) — server CHỈ gửi khi là lớp Giao tiếp
		 * để ẩn Band IELTS ước tính mà vẫn an toàn với `.strict()` ở lớp IELTS/tự luyện. */
		classType: z.enum(CLASS_TYPES).optional(),
	})
	.strict();
export type QuizAttemptSummary = z.infer<typeof quizAttemptSummarySchema>;

export const QUIZ_EXPLANATION_STATUSES = [
	"generating",
	"ready",
	"unavailable",
] as const;
export type QuizExplanationStatus = (typeof QUIZ_EXPLANATION_STATUSES)[number];

export const QUIZ_EXPLANATION_REF_SOURCES = [
	"passage",
	"transcript",
	"question",
] as const;
export type QuizExplanationRefSource =
	(typeof QUIZ_EXPLANATION_REF_SOURCES)[number];
export const QUIZ_EXPLANATION_REF_QUOTE_MAX = 240;
export const QUIZ_EXPLANATION_REFS_MAX = 3;

export const quizExplanationRefSchema = z
	.object({
		quote: z.string().trim().min(1).max(QUIZ_EXPLANATION_REF_QUOTE_MAX),
		source: z.enum(QUIZ_EXPLANATION_REF_SOURCES),
	})
	.strict();
export type QuizExplanationRef = z.infer<typeof quizExplanationRefSchema>;

/**
 * GET /api/student/attempts/:attemptId/detail — review đầy đủ: paper render
 * từ snapshot (stem/opts/pin) + key/alts/verdict/đáp án học viên per câu +
 * `note` của đề (withhold ở take, chỉ reveal sau submit). Cùng gate 409
 * in_progress như summary.
 */
export const quizAttemptDetailSchema = quizAttemptSummarySchema
	.omit({ items: true })
	.extend({
		note: z.string(),
		transcript: z.string().optional(),
		hasAudio: z.boolean().optional(),
		writing: studentWritingSectionSchema.optional(),
		/** Ngân hàng lựa chọn & nhóm câu đã đóng băng (hoặc suy ra cho lượt làm cũ) — phát khi attempt có `classify` hoặc có bank/groups để bảo toàn `.strict()`. */
		optionBank: z.array(z.string()).optional(),
		groups: z.array(studentQuizGroupSchema).optional(),
		explanationStatus: z.enum(QUIZ_EXPLANATION_STATUSES).optional(),
		questions: z.array(
			studentQuizQuestionSchema
				.extend({
					key: z.string(),
					alts: z.string(),
					verdict: z.enum(QUIZ_VERDICTS),
					answer: z.string().nullable(),
					/** Giải thích đáp án riêng của câu (rich text, #358) — soạn từ
					 * #423, CHỈ xuống wire ở detail sau nộp (route 409 khi
					 * in_progress); take payload `studentQuizQuestionSchema` không
					 * bao giờ có field này. Server chỉ gửi key khi câu có giải
					 * thích — optional để bundle cũ/payload cũ không vỡ. */
					explanation: z.string().optional(),
					/** Cụm từ tiếng Anh dẫn chứng đã được server kiểm chứng (chỉ phát khi `?includeRefs=1`). */
					explanationRefs: z
						.array(quizExplanationRefSchema)
						.max(QUIZ_EXPLANATION_REFS_MAX)
						.optional(),
				})
				.strict(),
		),
	})
	.strict();
export type QuizAttemptDetail = z.infer<typeof quizAttemptDetailSchema>;

/** Câu hỏi trong payload xem bài tự chấm phía giáo viên (`GET /api/grading/:attemptId?v=2`, #978). */
export const teacherAutoSubmissionQuestionSchema = studentQuizQuestionSchema
	.extend({
		key: z.string(),
		alts: z.string(),
		verdict: z.enum(QUIZ_VERDICTS),
		answer: z.string().nullable(),
		explanation: z.string().optional(),
		explanationRefs: z
			.array(quizExplanationRefSchema)
			.max(QUIZ_EXPLANATION_REFS_MAX)
			.optional(),
	})
	.strict();
export type TeacherAutoSubmissionQuestion = z.infer<
	typeof teacherAutoSubmissionQuestionSchema
>;

/** Paper chrome dựng `QuizPaper mode="review"` cho bài tự chấm phía giáo viên (#978). */
export const teacherAutoSubmissionDetailSchema = z
	.object({
		skill: z.enum(AUTO_GRADABLE_SKILLS),
		type: z.string(),
		band: z.string(),
		level: z.string().optional(),
		intro: z.string(),
		prompt: z.string(),
		passage: z.string(),
		cueTopic: z.string(),
		cuePoints: z.string(),
		audioName: z.string(),
		hasAudio: z.boolean().optional(),
		imageUrl: z.string(),
		optionBank: z.array(z.string()),
		note: z.string(),
	})
	.strict();
export type TeacherAutoSubmissionDetail = z.infer<
	typeof teacherAutoSubmissionDetailSchema
>;

/** GET /api/grading/:attemptId?v=2 — bài nộp tự chấm (Reading/Listening/Grammar/Vocab) cho giáo viên xem lại (#978). */
export const teacherAutoSubmissionSchema = z
	.object({
		kind: z.literal("auto"),
		attemptId: z.string(),
		classAssignmentId: z.string(),
		classId: z.string(),
		className: z.string(),
		title: z.string(),
		due: z.string(),
		student: z.object({ id: z.string(), name: z.string() }).strict(),
		skill: z.enum(AUTO_GRADABLE_SKILLS),
		part: z.string(),
		startedAt: z.string(),
		submittedAt: z.string(),
		practice: z.literal(true).optional(),
		correctCount: z.number().int().min(0),
		wrongCount: z.number().int().min(0),
		skippedCount: z.number().int().min(0),
		totalCount: z.number().int().min(0),
		items: z.array(quizAttemptItemSchema),
		detail: teacherAutoSubmissionDetailSchema,
		groups: z.array(studentQuizGroupSchema).optional(),
		transcript: z.string().optional(),
		questions: z.array(teacherAutoSubmissionQuestionSchema),
		explanationStatus: z.enum(QUIZ_EXPLANATION_STATUSES).optional(),
		/** Loại lớp (vd `"communication"`) — server CHỈ gửi khi là lớp Giao tiếp
		 * để ẩn Band IELTS ước tính mà vẫn an toàn với `.strict()` ở lớp IELTS/tự luyện. */
		classType: z.enum(CLASS_TYPES).optional(),
	})
	.strict();
export type TeacherAutoSubmission = z.infer<typeof teacherAutoSubmissionSchema>;

export const teacherAttemptReviewSchema = z.union([
	teacherSubmissionSchema,
	teacherAutoSubmissionSchema,
]);
export type TeacherAttemptReview = z.infer<typeof teacherAttemptReviewSchema>;

/**
 * Student Invitation & Multi-Org Contracts (Phase 2).
 */
export const STUDENT_INVITATION_ERROR_CODES = {
	ALREADY_IN_ORG: "STUDENT_ALREADY_IN_ORG",
	INVITATION_ALREADY_PENDING: "INVITATION_ALREADY_PENDING",
	INVITATION_NOT_FOUND: "INVITATION_NOT_FOUND",
	EMAIL_SEND_FAILED: "INVITATION_EMAIL_FAILED",
	EMAIL_UNAVAILABLE: "INVITATION_EMAIL_UNAVAILABLE",
	RESEND_COOLDOWN: "INVITATION_RESEND_COOLDOWN",
	ALREADY_JOINED: "STUDENT_ALREADY_JOINED",
} as const;
export type StudentInvitationErrorCode =
	(typeof STUDENT_INVITATION_ERROR_CODES)[keyof typeof STUDENT_INVITATION_ERROR_CODES];

export const studentInviteSchema = z.object({
	email: z.string().trim().email("Email không hợp lệ"),
});
export type StudentInviteInput = z.infer<typeof studentInviteSchema>;

export const resendStudentInviteSchema = z
	.object({
		enrollmentId: z.string().trim().min(1).optional(),
	})
	.strict();
export type ResendStudentInviteInput = z.infer<
	typeof resendStudentInviteSchema
>;

export interface StudentInviteResendResponse {
	ok: true;
	id: string;
	updatedAt: string | number | Date;
}

export interface StudentInvitationItem {
	id: string;
	orgId: string;
	orgName?: string;
	inviterUserId: string;
	inviterName?: string;
	email: string;
	status: "pending" | "accepted" | "rejected" | "canceled";
	createdAt: string | number | Date;
	updatedAt?: string | number | Date;
}
export interface StudentOrgItem {
	id: string;
	name: string;
	isCurrent: boolean;
}

// --- SePay bank account configuration (#320) ---

export const BANK_LINK_ERROR_CODES = {
	SEPAY_DISABLED: "SEPAY_DISABLED",
	SEPAY_RECONCILE_DISABLED: "SEPAY_RECONCILE_DISABLED",
	SEPAY_UPSTREAM: "SEPAY_UPSTREAM",
	SEPAY_RATE_LIMITED: "SEPAY_RATE_LIMITED",
	ACCOUNT_ALREADY_IN_USE: "BANK_LINK_ACCOUNT_ALREADY_IN_USE",
	NO_LINKED_ACCOUNT: "BANK_LINK_NO_LINKED_ACCOUNT",
	INVALID_BANK: "BANK_LINK_INVALID_BANK",
} as const;
export type BankLinkErrorCode =
	(typeof BANK_LINK_ERROR_CODES)[keyof typeof BANK_LINK_ERROR_CODES];

export const bankLinkStatusSchema = z.object({
	enabled: z.boolean(),
	reconcileEnabled: z.boolean().default(false),
	status: z.enum(["none", "linked", "inactive", "unlinked"]),
	brandName: z.string(),
	bankBin: z.string().default(""),
	bankCode: z.string().default(""),
	accountNumber: z.string().default(""),
	accountNumberMasked: z.string(),
	vaCode: z.string().default(""),
	holderName: z.string(),
	linkedAt: z.string().nullable(),
});
export type BankLinkStatus = z.infer<typeof bankLinkStatusSchema>;

export const bankLinkUpsertSchema = z
	.object({
		bankBin: z
			.string()
			.trim()
			.regex(/^\d{6}$/),
		accountNumber: z
			.string()
			.trim()
			.transform((v) => v.replace(/[\s-]+/g, ""))
			.pipe(
				z
					.string()
					.min(4)
					.max(30)
					.regex(/^[A-Za-z0-9]+$/),
			),
		vaCode: z
			.string()
			.trim()
			.transform((v) => v.replace(/[\s-]+/g, "").toUpperCase())
			.pipe(
				z.union([
					z.literal(""),
					z
						.string()
						.min(2)
						.max(20)
						.regex(/^[A-Z0-9]+$/),
				]),
			)
			.optional()
			.default(""),
		holderName: z.string().trim().min(2).max(100),
	})
	.strict();
export type BankLinkUpsertInput = z.input<typeof bankLinkUpsertSchema>;

// --- Invoice payment instructions (#320) ---

export const PAYMENT_ERROR_CODES = {
	INVOICE_NOT_FOUND: "PAYMENT_INVOICE_NOT_FOUND",
	NO_BANK_LINK: "PAYMENT_NO_BANK_LINK",
} as const;

export interface PaymentBankInfo {
	brandName: string;
	accountNumber: string;
	holderName: string;
}

export interface PaymentInstructions {
	invoiceCode: string;
	amount: number;
	paidAmount: number;
	amountDue: number;
	status: string;
	due: string;
	note: string;
	/** false when the org has no linked account or the invoice is settled. */
	payable: boolean;
	reason?: "NO_BANK_LINK" | "PAID";
	bank?: PaymentBankInfo;
	memo?: string;
	qrUrl?: string;
}

/** Public /pay/<token> view: no teacher free-text (note) and no due date. */
export type PublicPayView = Omit<PaymentInstructions, "note" | "due"> & {
	orgName: string;
	studentName: string;
};

export interface StudentInvoiceItem {
	id: string;
	invoiceCode: string;
	amount: number;
	paidAmount: number;
	amountDue: number;
	status: string;
	due: string;
	type: string;
}

/** #320 — one row of the teacher's unmatched-transaction queue. */
export interface PaymentTransactionItem {
	id: string;
	amount: number;
	/** Null on foreign_code rows — another org's transfer memo is secret. */
	content: string | null;
	referenceCode: string;
	transactionDate: string;
	unmatchedReason:
		| ""
		| "unknown_code"
		| "invoice_paid"
		| "no_code"
		| "foreign_code"
		| string;
	paymentCode: string | null;
}

export const paymentAssignSchema = z
	.object({ invoiceId: z.string().min(1) })
	.strict();
export type PaymentAssignInput = z.infer<typeof paymentAssignSchema>;

/** #345 — one matched bank transaction on the teacher's invoice detail page. */
export interface InvoiceTransactionItem {
	id: string;
	amount: number;
	/** Transfer memo as typed by the payer, or the teacher's note on manual receipts (#450). */
	content: string;
	referenceCode: string;
	/** Provider timestamp string, as stored (e.g. "2026-10-05 10:00:00"). */
	transactionDate: string;
	/** ISO 8601 — server ingest time (Drizzle timestamp_ms → Date → toISOString()). */
	createdAt: string;
	/**
	 * #450 — display label of a manual receipt ("Tiền mặt"/"Chuyển khoản"/
	 * "Khác"); bank-hub rows stay "" (their channel is the transfer itself).
	 * The ledger `provider` enum stays server-side (display-fields-only DTO).
	 */
	method: string;
}

export interface ReconcileResult {
	scanned: number;
	matched: number;
	unmatched: number;
}

// --- Student Vocab SRS Game (#359) & Built-in Vocab Library (#361) ---
// RELEASE TRAIN NOTE (#304, #361): All vocab response/request schemas use `.strict()`.
// `apps/server` and `apps/student` MUST be deployed on the same release train.
// Note on `hasAudio` (#361): `.default(false)` makes old payloads backward-compatible
// with the new schema, but an older student bundle parsing `.strict()` at runtime will
// reject the new `hasAudio` field from a newer server — always deploy worker + student together.

/** Server-side upper bound for clamping `durationMs` (1 hour) — never rejects client input. */
export const VOCAB_DURATION_MAX_MS = 3_600_000;

/** Upper bound (5 MB) for proxying remote library audio files (#361). */
export const LIBRARY_AUDIO_MAX_BYTES = 5 * 1024 * 1024;

export const VOCAB_ERROR_CODES = {
	DECK_NOT_FOUND: "VOCAB_DECK_NOT_FOUND",
	WORD_NOT_FOUND: "VOCAB_WORD_NOT_FOUND",
	CARD_NOT_FOUND: "VOCAB_CARD_NOT_FOUND",
	/** Review first-result trên card chưa học (state='new') — phải qua Learn. */
	CARD_NOT_DUE: "VOCAB_CARD_NOT_DUE",
	AUDIO_NOT_FOUND: "VOCAB_AUDIO_NOT_FOUND",
	INVALID_AUDIO: "VOCAB_INVALID_AUDIO",
	IMAGE_NOT_FOUND: "VOCAB_IMAGE_NOT_FOUND",
	INVALID_IMAGE: "VOCAB_INVALID_IMAGE",
	IMAGE_GEN_DISABLED: "VOCAB_IMAGE_GEN_DISABLED",
	IMAGE_GEN_RATE_LIMITED: "VOCAB_IMAGE_GEN_RATE_LIMITED",
	IMAGE_GEN_CONTENT_BLOCKED: "VOCAB_IMAGE_GEN_CONTENT_BLOCKED",
	IMAGE_GEN_FAILED: "VOCAB_IMAGE_GEN_FAILED",
	IMAGE_GEN_TIMEOUT: "VOCAB_IMAGE_GEN_TIMEOUT",
	IMAGE_ALREADY_EXISTS: "VOCAB_IMAGE_ALREADY_EXISTS",
	AUDIO_GEN_DISABLED: "VOCAB_AUDIO_GEN_DISABLED",
	AUDIO_GEN_RATE_LIMITED: "VOCAB_AUDIO_GEN_RATE_LIMITED",
	AUDIO_GEN_QUOTA_EXCEEDED: "VOCAB_AUDIO_GEN_QUOTA_EXCEEDED",
	AUDIO_GEN_INVALID_INPUT: "VOCAB_AUDIO_GEN_INVALID_INPUT",
	AUDIO_GEN_FAILED: "VOCAB_AUDIO_GEN_FAILED",
	AUDIO_GEN_TIMEOUT: "VOCAB_AUDIO_GEN_TIMEOUT",
	AUDIO_ALREADY_EXISTS: "VOCAB_AUDIO_ALREADY_EXISTS",
	LIBRARY_COURSE_NOT_FOUND: "LIBRARY_COURSE_NOT_FOUND",
	LIBRARY_DECK_NOT_FOUND: "LIBRARY_DECK_NOT_FOUND",
	LIBRARY_CLONE_TOO_LARGE: "LIBRARY_CLONE_TOO_LARGE",
	LIBRARY_CLONE_DUPLICATE_DECK: "LIBRARY_CLONE_DUPLICATE_DECK",
	DECK_CLONE_TOO_LARGE: "VOCAB_DECK_CLONE_TOO_LARGE",
	DECK_CLONE_DUPLICATE_DECK: "VOCAB_DECK_CLONE_DUPLICATE_DECK",
	SUGGESTION_NOT_FOUND: "VOCAB_SUGGESTION_NOT_FOUND",
	SUGGESTION_ALREADY_ACCEPTED: "VOCAB_SUGGESTION_ALREADY_ACCEPTED",
	GROUP_NOT_FOUND: "VOCAB_GROUP_NOT_FOUND",
	GROUP_NAME_EXISTS: "VOCAB_GROUP_NAME_EXISTS",
} as const;
export type VocabErrorCode =
	(typeof VOCAB_ERROR_CODES)[keyof typeof VOCAB_ERROR_CODES];

/** Chuẩn hoá tên nhóm bộ từ để kiểm tra trùng không phân biệt hoa/thường và tổ hợp dấu tiếng Việt. */
export function normalizeVocabGroupName(name: string): string {
	return name.trim().normalize("NFC").toLocaleLowerCase("vi");
}

export const vocabEntryTypeSchema = z.enum(["word", "chunk"]);
export type VocabEntryType = z.infer<typeof vocabEntryTypeSchema>;

export interface KernelVocabGroupRow {
	id: string;
	name: string;
	createdAt: string;
	updatedAt: string;
}

export interface KernelVocabDeckRow {
	id: string;
	classId: string | null;
	groupId?: string | null;
	title: string;
	lessonNumber?: number | null;
	topic?: string | null;
	lang: string;
	wordCount: number;
	createdAt: string;
	sourceLibraryDeckId: string | null;
	sourceDeckId?: string | null;
	/** Chỉ có ở bộ từ không gắn lớp. */
	ownership?: ContentOwnership;
}
export interface KernelVocabSuggestionRow {
	id: string;
	deckId: string;
	studentId: string;
	note: string | null;
	createdAt: string;
}

export const vocabGroupCreateSchema = z
	.object({
		id: z.string().min(1).max(128).optional(),
		name: z.string().trim().min(1).max(100),
	})
	.strict();
export type VocabGroupCreateInput = z.infer<typeof vocabGroupCreateSchema>;

export const vocabGroupRenameSchema = z
	.object({
		groupId: z.string().min(1),
		name: z.string().trim().min(1).max(100),
	})
	.strict();
export type VocabGroupRenameInput = z.infer<typeof vocabGroupRenameSchema>;

export const vocabGroupDeleteSchema = z
	.object({
		groupId: z.string().min(1),
	})
	.strict();
export type VocabGroupDeleteInput = z.infer<typeof vocabGroupDeleteSchema>;

export const RESERVED_LIBRARY_ID_PREFIX_REGEX =
	/^(libcourse|libdeck|libword)-/i;

export const vocabDeckCreateSchema = z
	.object({
		id: z
			.string()
			.min(1)
			.max(128)
			.refine(
				(id) => !RESERVED_LIBRARY_ID_PREFIX_REGEX.test(id),
				"Reserved library ID prefix",
			)
			.optional(),
		classId: z.string().min(1).nullable().optional().default(null),
		groupId: z.string().min(1).nullable().optional(),
		title: z.string().trim().min(1).max(200),
		lessonNumber: z.number().int().min(1).max(9999).nullable().optional(),
		topic: z.string().trim().max(200).nullable().optional(),
		lang: z.string().trim().min(1).max(16).default("en"),
	})
	.strict();
export type VocabDeckCreateInput = z.infer<typeof vocabDeckCreateSchema>;

export const vocabDeckRenameSchema = z
	.object({
		deckId: z.string().min(1),
		title: z.string().trim().min(1).max(200),
		lessonNumber: z.number().int().min(1).max(9999).nullable().optional(),
		topic: z.string().trim().max(200).nullable().optional(),
		lang: z.string().trim().min(1).max(16).optional(),
		groupId: z.string().min(1).nullable().optional(),
	})
	.strict();
export type VocabDeckRenameInput = z.infer<typeof vocabDeckRenameSchema>;

export const vocabDeckDeleteSchema = z
	.object({
		deckId: z.string().min(1),
	})
	.strict();
export type VocabDeckDeleteInput = z.infer<typeof vocabDeckDeleteSchema>;

export const VOCAB_DECK_BULK_GROUP_MAX = 50;

export const vocabDeckBulkGroupSchema = z
	.object({
		deckIds: z
			.array(z.string().trim().min(1).max(128))
			.min(1)
			.max(VOCAB_DECK_BULK_GROUP_MAX),
		groupId: z.string().trim().min(1).max(128).nullable(),
	})
	.strict();
export type VocabDeckBulkGroupInput = z.infer<typeof vocabDeckBulkGroupSchema>;

export const vocabDecksGroupMovedPatchSchema = z
	.object({
		kind: z.literal("vocab-decks-group-moved"),
		deckIds: z.array(z.string().min(1)),
		groupId: z.string().min(1).nullable(),
	})
	.strict();

export const vocabDeckBulkGroupResponseSchema = z
	.object({
		updated: z.number().int().min(0),
		groupId: z.string().min(1).nullable(),
		patch: vocabDecksGroupMovedPatchSchema.optional(),
	})
	.strict();
export type VocabDeckBulkGroupResponse = z.infer<
	typeof vocabDeckBulkGroupResponseSchema
>;

export const VOCAB_DECK_BULK_DELETE_MAX = 50;

export const vocabDeckBulkDeleteSchema = z
	.object({
		deckIds: z
			.array(z.string().trim().min(1).max(128))
			.min(1)
			.max(VOCAB_DECK_BULK_DELETE_MAX),
	})
	.strict();
export type VocabDeckBulkDeleteInput = z.infer<
	typeof vocabDeckBulkDeleteSchema
>;

export const vocabDecksDeletedPatchSchema = z
	.object({
		kind: z.literal("vocab-decks-deleted"),
		deckIds: z.array(z.string().min(1)),
	})
	.strict();

export const vocabDeckBulkDeleteResponseSchema = z
	.object({
		deleted: z.number().int().min(0),
		patch: vocabDecksDeletedPatchSchema.optional(),
	})
	.strict();
export type VocabDeckBulkDeleteResponse = z.infer<
	typeof vocabDeckBulkDeleteResponseSchema
>;

export const vocabSynonymsInputSchema = z
	.array(z.string().trim().min(1).max(VOCAB_SYNONYM_MAX_LENGTH))
	.max(VOCAB_SYNONYMS_MAX_COUNT)
	.transform((items) => normalizeVocabSynonyms(items));

export const vocabParaphrasePairSchema = z
	.object({
		source: z.string().min(1).max(VOCAB_PARAPHRASE_SIDE_MAX_LENGTH),
		target: z.string().min(1).max(VOCAB_PARAPHRASE_SIDE_MAX_LENGTH),
		note: z.string().min(1).max(VOCAB_PARAPHRASE_NOTE_MAX_LENGTH).optional(),
	})
	.strict();

export const vocabParaphrasePairInputSchema = z
	.object({
		source: z
			.string()
			.transform(cleanVocabParaphraseText)
			.pipe(z.string().min(1).max(VOCAB_PARAPHRASE_SIDE_MAX_LENGTH)),
		target: z
			.string()
			.transform(cleanVocabParaphraseText)
			.pipe(z.string().min(1).max(VOCAB_PARAPHRASE_SIDE_MAX_LENGTH)),
		note: z
			.string()
			.transform(cleanVocabParaphraseText)
			.pipe(z.string().max(VOCAB_PARAPHRASE_NOTE_MAX_LENGTH))
			.nullable()
			.optional(),
	})
	.strict()
	.refine(
		(pair) =>
			pair.source.toLocaleLowerCase("en") !==
			pair.target.toLocaleLowerCase("en"),
		{
			message: "Cặp paraphrase không được có vế nguồn và vế đích giống nhau",
		},
	)
	.transform((pair) => {
		if (pair.note && pair.note.length > 0) {
			return { source: pair.source, target: pair.target, note: pair.note };
		}
		return { source: pair.source, target: pair.target };
	});

export const vocabParaphrasePairsInputSchema = z
	.array(vocabParaphrasePairInputSchema)
	.max(VOCAB_PARAPHRASE_PAIRS_MAX_COUNT)
	.transform((items) => normalizeVocabParaphrasePairs(items));

/**
 * Teacher word upsert contract. Note: `audioKey` and `imageKey` are intentionally
 * omitted here (red-team F3) — media keys are generated and set exclusively by the
 * server after verified uploads to `/words/:wordId/audio` and `/words/:wordId/image`.
 */
export const vocabWordUpsertSchema = z
	.object({
		id: z
			.string()
			.min(1)
			.max(128)
			.refine(
				(id) => !RESERVED_LIBRARY_ID_PREFIX_REGEX.test(id),
				"Reserved library ID prefix",
			)
			.optional(),
		deckId: z.string().min(1),
		word: z.string().trim().min(1).max(200),
		entryType: vocabEntryTypeSchema.default("word"),
		ipa: z.string().trim().max(200).nullable().optional(),
		pos: z.string().trim().max(100).nullable().optional(),
		translation: z.string().trim().max(500).default(""),
		example: z.string().trim().max(1000).nullable().optional(),
		synonyms: vocabSynonymsInputSchema.optional().default([]),
		paraphrasePairs: vocabParaphrasePairsInputSchema.optional().default([]),
		sortOrder: z.number().int().min(0).default(0),
	})
	.strict();
export type VocabWordUpsertInput = z.infer<typeof vocabWordUpsertSchema>;

export const vocabWordRemoveSchema = z
	.object({
		wordId: z.string().min(1),
	})
	.strict();
export type VocabWordRemoveInput = z.infer<typeof vocabWordRemoveSchema>;

export const vocabWordImageGenerateSchema = z
	.object({
		force: z.boolean().optional().default(false),
	})
	.strict();
export type VocabWordImageGenerateInput = z.infer<
	typeof vocabWordImageGenerateSchema
>;

export interface VocabWordImageGenerateResponse {
	id: string;
	imageKey: string;
}

export const vocabWordAudioGenerateSchema = z
	.object({
		force: z.boolean().optional().default(false),
	})
	.strict();
export type VocabWordAudioGenerateInput = z.infer<
	typeof vocabWordAudioGenerateSchema
>;

export interface VocabWordAudioGenerateResponse {
	id: string;
	audioKey: string;
	reused?: boolean;
}

export const vocabTeacherWordSchema = z
	.object({
		id: z.string().min(1),
		deckId: z.string().min(1),
		word: z.string(),
		entryType: vocabEntryTypeSchema.optional(),
		ipa: z.string().nullable(),
		pos: z.string().nullable().optional(),
		translation: z.string(),
		example: z.string().nullable().optional(),
		audioKey: z.string().nullable(),
		audioUrl: z.string().nullable(),
		imageKey: z.string().nullable().optional(),
		imageUrl: z.string().nullable().optional(),
		synonyms: z.array(z.string()).optional(),
		paraphrasePairs: z.array(vocabParaphrasePairSchema).optional(),
		sortOrder: z.number().int(),
	})
	.strict();
export type VocabTeacherWord = z.infer<typeof vocabTeacherWordSchema>;

export const VOCAB_CSV_IMPORT_MAX_DECKS = 50;
export const VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST = 500;

export const vocabWordImportItemSchema = z
	.object({
		word: z.string().trim().min(1).max(200),
		entryType: vocabEntryTypeSchema.default("word"),
		ipa: z.string().trim().max(200).nullable().optional().default(null),
		pos: z.string().trim().max(100).nullable().optional().default(null),
		translation: z.string().trim().max(500).default(""),
		example: z.string().trim().max(1000).nullable().optional().default(null),
		synonyms: vocabSynonymsInputSchema.optional().default([]),
		paraphrasePairs: vocabParaphrasePairsInputSchema.optional().default([]),
	})
	.strict();
export type VocabWordImportItem = z.infer<typeof vocabWordImportItemSchema>;

export const vocabDeckCsvImportItemSchema = z
	.object({
		title: z.string().trim().min(1).max(200),
		lessonNumber: z
			.number()
			.int()
			.min(1)
			.max(9999)
			.nullable()
			.optional()
			.default(null),
		topic: z.string().trim().max(200).nullable().optional().default(null),
		lang: z.string().trim().min(1).max(16).default("en"),
		words: z
			.array(vocabWordImportItemSchema)
			.min(1)
			.max(VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST),
	})
	.strict();
export type VocabDeckCsvImportItem = z.infer<
	typeof vocabDeckCsvImportItemSchema
>;

export const vocabDeckCsvImportSchema = z
	.object({
		classId: z.string().min(1).nullable().optional().default(null),
		groupId: z.string().min(1).nullable().optional(),
		decks: z
			.array(vocabDeckCsvImportItemSchema)
			.min(1)
			.max(VOCAB_CSV_IMPORT_MAX_DECKS),
	})
	.strict()
	.refine(
		(data) =>
			data.decks.reduce((sum, d) => sum + d.words.length, 0) <=
			VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST,
		{
			message: `Total imported words must not exceed ${VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST}`,
		},
	);
export type VocabDeckCsvImportInput = z.infer<typeof vocabDeckCsvImportSchema>;

export const vocabDeckWordsImportSchema = z
	.object({
		words: z
			.array(vocabWordImportItemSchema)
			.min(1)
			.max(VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST),
	})
	.strict();
export type VocabDeckWordsImportInput = z.infer<
	typeof vocabDeckWordsImportSchema
>;

export const vocabCsvImportResponseSchema = z
	.object({
		id: z.string().min(1),
		deckIds: z.array(z.string().min(1)),
		importedDecks: z.number().int().min(0),
		importedWords: z.number().int().min(0),
	})
	.strict();
export type VocabCsvImportResponse = z.infer<
	typeof vocabCsvImportResponseSchema
>;

export const vocabTeacherWordsResponseSchema = z
	.object({
		words: z.array(vocabTeacherWordSchema),
	})
	.strict();
export type VocabTeacherWordsResponse = z.infer<
	typeof vocabTeacherWordsResponseSchema
>;

export const vocabLibraryCourseSchema = z
	.object({
		id: z.string().min(1),
		name: z.string(),
		description: z.string().nullable(),
		target: z.string().nullable(),
		deckCount: z.number().int().min(0),
		sortOrder: z.number().int(),
	})
	.strict();
export type VocabLibraryCourse = z.infer<typeof vocabLibraryCourseSchema>;

export const vocabLibraryCoursesResponseSchema = z
	.object({
		courses: z.array(vocabLibraryCourseSchema),
	})
	.strict();
export type VocabLibraryCoursesResponse = z.infer<
	typeof vocabLibraryCoursesResponseSchema
>;

export const vocabLibraryDeckSchema = z
	.object({
		id: z.string().min(1),
		courseId: z.string().min(1),
		title: z.string(),
		description: z.string().nullable(),
		imageUrl: z.string().nullable(),
		wordCount: z.number().int().min(0),
		sortOrder: z.number().int(),
	})
	.strict();
export type VocabLibraryDeck = z.infer<typeof vocabLibraryDeckSchema>;

export const vocabLibraryDecksResponseSchema = z
	.object({
		decks: z.array(vocabLibraryDeckSchema),
	})
	.strict();
export type VocabLibraryDecksResponse = z.infer<
	typeof vocabLibraryDecksResponseSchema
>;

export const vocabLibraryWordSchema = z
	.object({
		id: z.string().min(1),
		word: z.string(),
		ipa: z.string().nullable(),
		pos: z.string().nullable(),
		translation: z.string(),
		sentenceVi: z.string().nullable(),
		sentenceEn: z.string().nullable(),
		pictureUrl: z.string().nullable(),
		audioUrl: z.string().nullable(),
		paraphrasePairs: z.array(vocabParaphrasePairSchema).optional(),
		sortOrder: z.number().int(),
	})
	.strict();
export type VocabLibraryWord = z.infer<typeof vocabLibraryWordSchema>;

export const vocabLibraryWordsResponseSchema = z
	.object({
		deck: z
			.object({
				id: z.string().min(1),
				title: z.string(),
			})
			.strict(),
		words: z.array(vocabLibraryWordSchema),
	})
	.strict();
export type VocabLibraryWordsResponse = z.infer<
	typeof vocabLibraryWordsResponseSchema
>;

export const vocabLibraryCloneSchema = z
	.object({
		classId: z.string().min(1).nullable().optional().default(null),
		deckIds: z.array(z.string().min(1)).min(1).max(50),
		groupByCourse: z.boolean().optional(),
		skipDuplicates: z.boolean().optional(),
	})
	.strict();
export type VocabLibraryCloneInput = z.infer<typeof vocabLibraryCloneSchema>;

export const vocabDeckCloneSchema = z
	.object({
		classId: z.string().min(1).nullable().optional().default(null),
		deckIds: z.array(z.string().min(1)).min(1).max(50),
		skipDuplicates: z.boolean().optional(),
	})
	.strict();
export type VocabDeckCloneInput = z.infer<typeof vocabDeckCloneSchema>;

export const vocabStudentLibraryCourseSchema = z
	.object({
		id: z.string().min(1),
		name: z.string(),
		description: z.string().nullable(),
		target: z.string().nullable(),
		deckCount: z.number().int().min(0),
		wordCount: z.number().int().min(0),
		reviewWordCount: z.number().int().min(0),
		learnedWordCount: z.number().int().min(0),
		dueWordCount: z.number().int().min(0),
		sortOrder: z.number().int(),
	})
	.strict();
export type VocabStudentLibraryCourse = z.infer<
	typeof vocabStudentLibraryCourseSchema
>;

export const vocabStudentLibraryCoursesResponseSchema = z
	.object({
		courses: z.array(vocabStudentLibraryCourseSchema),
	})
	.strict();
export type VocabStudentLibraryCoursesResponse = z.infer<
	typeof vocabStudentLibraryCoursesResponseSchema
>;

export const vocabStudentLibraryCourseSummarySchema = z
	.object({
		id: z.string().min(1),
		name: z.string(),
		description: z.string().nullable(),
		target: z.string().nullable(),
	})
	.strict();
export type VocabStudentLibraryCourseSummary = z.infer<
	typeof vocabStudentLibraryCourseSummarySchema
>;

export const vocabStudentLibraryDeckSchema = z
	.object({
		id: z.string().min(1),
		courseId: z.string().min(1),
		title: z.string(),
		description: z.string().nullable(),
		imageUrl: z.string().nullable(),
		wordCount: z.number().int().min(0),
		newCount: z.number().int().min(0),
		reviewCount: z.number().int().min(0),
		dueCount: z.number().int().min(0),
		learnedCount: z.number().int().min(0),
		sortOrder: z.number().int(),
	})
	.strict();
export type VocabStudentLibraryDeck = z.infer<
	typeof vocabStudentLibraryDeckSchema
>;

export const vocabStudentLibraryDecksResponseSchema = z
	.object({
		course: vocabStudentLibraryCourseSummarySchema.optional(),
		decks: z.array(vocabStudentLibraryDeckSchema),
	})
	.strict();
export type VocabStudentLibraryDecksResponse = z.infer<
	typeof vocabStudentLibraryDecksResponseSchema
>;

export const vocabSuggestDeckSchema = z
	.object({
		id: z.string().min(1).max(128).optional(),
		deckId: z.string().min(1),
		studentId: z.string().min(1),
		note: z.string().trim().max(500).nullable().optional(),
	})
	.strict();
export type VocabSuggestDeckInput = z.infer<typeof vocabSuggestDeckSchema>;

export const vocabRevokeSuggestionSchema = z
	.object({
		suggestionId: z.string().min(1),
	})
	.strict();
export type VocabRevokeSuggestionInput = z.infer<
	typeof vocabRevokeSuggestionSchema
>;

export const vocabTeacherSuggestionSchema = z
	.object({
		id: z.string().min(1),
		deckId: z.string().min(1),
		studentId: z.string().min(1),
		note: z.string().nullable(),
		status: z.enum(["pending", "accepted", "dismissed"]),
		createdAt: z.string(),
		respondedAt: z.string().nullable(),
	})
	.strict();
export type VocabTeacherSuggestion = z.infer<
	typeof vocabTeacherSuggestionSchema
>;

export const vocabTeacherSuggestionsResponseSchema = z
	.object({
		suggestions: z.array(vocabTeacherSuggestionSchema),
	})
	.strict();
export type VocabTeacherSuggestionsResponse = z.infer<
	typeof vocabTeacherSuggestionsResponseSchema
>;

export const vocabStudentProgressDeckSchema = z
	.object({
		deckId: z.string().min(1),
		title: z.string(),
		classId: z.string().nullable(),
		className: z.string().catch(""),
		source: z.enum(["class", "suggested", "library"]).catch("class"),
		total: z.number().int().min(0),
		byLevel: z.tuple([
			z.number().int().min(0),
			z.number().int().min(0),
			z.number().int().min(0),
			z.number().int().min(0),
			z.number().int().min(0),
		]),
		dueToday: z.number().int().min(0),
		stateNew: z.number().int().min(0),
		stateReview: z.number().int().min(0),
		lastActivityAt: z.string().nullable(),
	})
	.strict();
export type VocabStudentProgressDeck = z.infer<
	typeof vocabStudentProgressDeckSchema
>;

export const vocabStudentProgressActivityDaySchema = z
	.object({
		dateISO: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		sessions: z.number().int().min(0),
		correct: z.number().int().min(0),
	})
	.strict();
export type VocabStudentProgressActivityDay = z.infer<
	typeof vocabStudentProgressActivityDaySchema
>;

export const vocabStudentProgressResponseSchema = z
	.object({
		studentId: z.string().min(1),
		decks: z.array(vocabStudentProgressDeckSchema),
		activity7Days: z.array(vocabStudentProgressActivityDaySchema),
	})
	.strict();
export type VocabStudentProgressResponse = z.infer<
	typeof vocabStudentProgressResponseSchema
>;

export const vocabProgressOverviewStudentSchema = z
	.object({
		studentId: z.string().min(1),
		name: z.string(),
		phone: z.string(),
		email: z.string(),
		streak: z.number().int().min(0),
		lastActivityAt: z.string().nullable(),
		decks: z.array(vocabStudentProgressDeckSchema),
		activity30Days: z.array(vocabStudentProgressActivityDaySchema).length(30),
	})
	.strict();
export type VocabProgressOverviewStudent = z.infer<
	typeof vocabProgressOverviewStudentSchema
>;

export const vocabProgressOverviewResponseSchema = z
	.object({
		todayISO: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		scope: z.enum(["class", "unassigned", "student"]),
		classId: z.string().nullable(),
		students: z.array(vocabProgressOverviewStudentSchema),
	})
	.strict();
export type VocabProgressOverviewResponse = z.infer<
	typeof vocabProgressOverviewResponseSchema
>;

export const vocabSuggestionItemSchema = z
	.object({
		id: z.string().min(1),
		deckId: z.string().min(1),
		title: z.string(),
		wordCount: z.number().int().min(0),
		groupName: z.string().min(1).nullable().catch(null),
		note: z.string().nullable().catch(null),
		createdAt: z.string(),
	})
	.strict();
export type VocabSuggestionItem = z.infer<typeof vocabSuggestionItemSchema>;

export const vocabSuggestionMutationResponseSchema = z
	.object({
		id: z.string().min(1),
		deckId: z.string().min(1),
		status: z.enum(["accepted", "dismissed"]),
		respondedAt: z.string(),
	})
	.strict();
export type VocabSuggestionMutationResponse = z.infer<
	typeof vocabSuggestionMutationResponseSchema
>;

export const vocabOverviewDeckSchema = z
	.object({
		deckId: z.string().min(1),
		title: z.string(),
		lessonNumber: z.number().int().nullable().optional().catch(null),
		className: z.string().catch(""),
		source: z.enum(["class", "suggested", "library"]).catch("class"),
		groupId: z.string().min(1).nullable().catch(null),
		groupName: z.string().min(1).nullable().catch(null),
		courseId: z.string().min(1).nullable().catch(null),
		total: z.number().int().min(0),
		newCount: z.number().int().min(0),
		dueCount: z.number().int().min(0),
		levelDistribution: z
			.tuple([
				z.number().int().min(0),
				z.number().int().min(0),
				z.number().int().min(0),
				z.number().int().min(0),
				z.number().int().min(0),
			])
			.catch(() => [0, 0, 0, 0, 0] as [number, number, number, number, number]),
	})
	.strict();
export type VocabOverviewDeck = z.infer<typeof vocabOverviewDeckSchema>;

export const vocabOverviewSchema = z
	.object({
		dueCount: z.number().int().min(0),
		nextDueAt: z.number().int().nullable(),
		upcomingCount: z.number().int().min(0).nullable(),
		learnedCount: z.number().int().min(0),
		matureCount: z.number().int().min(0),
		levelDistribution: z.tuple([
			z.number().int().min(0),
			z.number().int().min(0),
			z.number().int().min(0),
			z.number().int().min(0),
			z.number().int().min(0),
		]),
		streak: z.number().int().min(0),
		streakDays: z
			.tuple([
				z.boolean(),
				z.boolean(),
				z.boolean(),
				z.boolean(),
				z.boolean(),
				z.boolean(),
				z.boolean(),
			])
			.catch(
				() =>
					[false, false, false, false, false, false, false] as [
						boolean,
						boolean,
						boolean,
						boolean,
						boolean,
						boolean,
						boolean,
					],
			),
		retention: z.number().int().min(0).max(100).nullable(),
		forecast: z.tuple([
			z.number().int().min(0),
			z.number().int().min(0),
			z.number().int().min(0),
			z.number().int().min(0),
			z.number().int().min(0),
			z.number().int().min(0),
			z.number().int().min(0),
		]),
		decks: z.array(vocabOverviewDeckSchema),
		suggestions: z.array(vocabSuggestionItemSchema).catch([]),
	})
	.strict();
export type VocabOverview = z.infer<typeof vocabOverviewSchema>;

export const vocabSessionDeckSchema = z
	.object({
		id: z.string().min(1),
		title: z.string(),
		lessonNumber: z.number().int().nullable().optional(),
		topic: z.string().nullable().optional(),
		lang: z.string(),
	})
	.strict();
export type VocabSessionDeck = z.infer<typeof vocabSessionDeckSchema>;

export const vocabSessionCardSchema = z
	.object({
		id: z.string().min(1),
		wordId: z.string().min(1),
		word: z.string(),
		entryType: vocabEntryTypeSchema.optional(),
		translation: z.string(),
		ipa: z.string().nullable(),
		pos: z.string().nullable().optional(),
		example: z.string().nullable().optional(),
		audioKey: z.string().nullable(),
		hasAudio: z.boolean().default(false),
		hasImage: z.boolean().optional(),
		synonyms: z.array(z.string()).optional(),
		paraphrasePairs: z.array(vocabParaphrasePairSchema).optional(),
		level: z.number().int().min(1).max(5),
		isWarning: z.boolean(),
		state: z.enum(["new", "review"]),
		intervalDays: z.number().int().min(0),
		dueAt: z.number().int(),
		lapses: z.number().int().min(0),
	})
	.strict();
export type VocabSessionCard = z.infer<typeof vocabSessionCardSchema>;

export const vocabPoolItemSchema = z
	.object({
		wordId: z.string().min(1),
		word: z.string(),
		translation: z.string(),
		lang: z.string(),
		deckId: z.string().min(1),
	})
	.strict();
export type VocabPoolItem = z.infer<typeof vocabPoolItemSchema>;

export const vocabSessionDataSchema = z
	.object({
		deck: vocabSessionDeckSchema,
		cards: z.array(vocabSessionCardSchema),
		pool: z.array(vocabPoolItemSchema),
	})
	.strict();
export type VocabSessionData = z.infer<typeof vocabSessionDataSchema>;

export const vocabAnswerSchema = z
	.object({
		clientLogId: z.string().uuid(),
		cardId: z.string().min(1),
		correct: z.boolean(),
		durationMs: z.number().int().min(0),
	})
	.strict();
export type VocabAnswerInput = z.infer<typeof vocabAnswerSchema>;

export const vocabLearnCommitSchema = z
	.object({
		clientLogId: z.string().uuid(),
		cardId: z.string().min(1),
		/**
		 * Equivalent to `firstTryCorrect` across all scored steps of the word
		 * (`docs/srs-spec.md` §3b rule 7; a word with only "intro" is true).
		 */
		gradeGood: z.boolean(),
		durationMs: z.number().int().min(0),
	})
	.strict();
export type VocabLearnCommitInput = z.infer<typeof vocabLearnCommitSchema>;

export const vocabCardMutationResponseSchema = z
	.object({
		card: vocabSessionCardSchema,
	})
	.strict();
export type VocabCardMutationResponse = z.infer<
	typeof vocabCardMutationResponseSchema
>;

// --- Lịch nghỉ chung (TOS-11, issue #445) ---

export const HOLIDAY_NAME_MIN = 2;
export const HOLIDAY_NAME_MAX = 100;
/** Số ngày tối đa tính CẢ HAI ĐẦU khoảng nghỉ. */
export const HOLIDAY_MAX_DAYS = 30;

export const HOLIDAY_SCOPES = ["org", "classes"] as const;
export type HolidayScope = (typeof HOLIDAY_SCOPES)[number];
export const HOLIDAY_MODES = ["shift", "cancel"] as const;
export type HolidayMode = (typeof HOLIDAY_MODES)[number];

/** Mã lỗi riêng của pipeline lịch nghỉ — route trả kèm HTTP 409/422. */
export const HOLIDAY_ERROR_CODES = {
	/** Khoảng ngày không trúng buổi nào (422). */
	NO_SESSIONS: "no-sessions",
	/** fromDate đã qua (422) — chỉ dời buổi chưa diễn ra. */
	PAST_RANGE: "past-range",
	/** Số buổi × lớp vượt ngưỡng batch D1 (422). */
	TOO_LARGE: "too-large",
	/** DB đổi giữa preview và apply — client phải xem lại bảng (409). */
	STALE_PREVIEW: "stale-preview",
	/** Nhóm buổi có dòng `holiday` — bị khóa sửa/dời (409). */
	HOLIDAY_LOCKED: "holiday-locked",
	/** Kỳ nghỉ đã bắt đầu (fromDate <= hôm nay giờ VN) — không hoàn tác (422, TOS-13 D3). */
	HOLIDAY_STARTED: "holiday-started",
	/** Buổi bù của kỳ nghỉ đã bị đụng (điểm danh / kỳ khác dời-hủy) — hoàn tác bị chặn (409, TOS-13 D4). */
	MAKEUP_TOUCHED: "makeup-touched",
} as const;
export type HolidayErrorCode =
	(typeof HOLIDAY_ERROR_CODES)[keyof typeof HOLIDAY_ERROR_CODES];

/** Strict yyyy-mm-dd: pattern VÀ roundtrip UTC (2026-02-30 lặng lẽ thành
 * tháng 3 nếu chỉ regex — mirror `parseStartDateStrict` skeleton). Refine
 * tự guard format: zod vẫn chạy check sau khi regex fail (chuỗi rỗng). */
const holidayISODate = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/)
	.refine((value) => {
		if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
		const date = new Date(`${value}T00:00:00Z`);
		if (Number.isNaN(date.getTime())) return false;
		return date.toISOString().slice(0, 10) === value;
	});

export const holidayDraftSchema = z
	.object({
		name: z.string().trim().min(HOLIDAY_NAME_MIN).max(HOLIDAY_NAME_MAX),
		fromDate: holidayISODate,
		toDate: holidayISODate,
		scope: z.enum(HOLIDAY_SCOPES),
		/** Bắt buộc ≥ 1 khi scope = "classes"; bỏ qua khi scope = "org". */
		classIds: z
			.array(z.string().min(1))
			.max(200)
			.default([])
			.transform((ids) => [...new Set(ids)]),
		/** TOS-13 (#448): "shift" dời buổi; "cancel" hủy buổi không bù. */
		mode: z.enum(HOLIDAY_MODES),
		notify: z.boolean().default(true),
	})
	.superRefine((input, ctx) => {
		if (input.toDate < input.fromDate) {
			ctx.addIssue({
				code: "custom",
				path: ["toDate"],
				message: "Ngày kết thúc phải từ ngày bắt đầu trở đi",
			});
			return;
		}
		const days =
			(Date.parse(`${input.toDate}T00:00:00Z`) -
				Date.parse(`${input.fromDate}T00:00:00Z`)) /
				86_400_000 +
			1;
		if (days > HOLIDAY_MAX_DAYS) {
			ctx.addIssue({
				code: "custom",
				path: ["toDate"],
				message: `Khoảng nghỉ tối đa ${HOLIDAY_MAX_DAYS} ngày`,
			});
		}
		if (input.scope === "classes" && input.classIds.length === 0) {
			ctx.addIssue({
				code: "custom",
				path: ["classIds"],
				message: "Chọn ít nhất một lớp",
			});
		}
	});
export type HolidayDraft = z.infer<typeof holidayDraftSchema>;

/** Apply = draft + planHash của lần preview GV đã xác nhận (I7). */
export const holidayApplySchema = holidayDraftSchema.and(
	z.object({ planHash: z.string().min(1) }),
);
export type HolidayApplyInput = z.infer<typeof holidayApplySchema>;

/** Một ngày bù bị nhảy qua vì trùng kỳ nghỉ. `holidayName` null = ngày thuộc
 * chính kỳ nghỉ đang tạo — client tự điền tên từ form (previewKey cố ý bỏ
 * `name` nên server không trả tên draft, quyết định review TOS-11). */
export interface HolidaySkippedDay {
	/** yyyy-mm-dd ngày bị nhảy qua. */
	date: string;
	holidayName: string | null;
}

/** Một dòng bảng xem trước: buổi gốc bị dời + buổi bù cuối khóa. */
export interface HolidayPlannedShift {
	classId: string;
	className: string;
	/** yyyy-mm-dd buổi gốc. */
	originalDate: string;
	/** Buổi thứ mấy theo đúng định nghĩa index tab Lịch học (I4 — không đếm nhóm `holiday`). */
	sessionOrdinal: number;
	/** yyyy-mm-dd buổi bù (thứ ∈ schedule.days, sau buổi cuối, không trùng kỳ nghỉ). */
	makeupDate: string;
	/** HH:MM khung giờ chuẩn của lớp. */
	time: string;
	/** Phút, cùng công thức `generateScheduleLessons`. */
	dur: number;
	/** 1 = Thứ 2 … 7 = Chủ nhật (lesson weekday). */
	weekday: number;
	/** Các ngày bị nhảy qua vì trùng kỳ nghỉ — TOS-12 hiển thị "(*)" và ghi chú tên. */
	skippedHolidays: HolidaySkippedDay[];
}

/** Buổi có dòng đã điểm danh — giữ nguyên (D1), nhãn chi tiết ở TOS-12. */
export interface HolidayKeptCompleted {
	classId: string;
	className: string;
	date: string;
	sessionOrdinal: number;
}

/** Lớp không dời được: lịch legacy hoặc còn dòng không có `date`. */
export interface HolidayUnsupported {
	classId: string;
	className: string;
	reason: "legacy-schedule" | "undated";
}

/** Một buổi (nhóm occurrence cùng ngày) bị hủy bởi kỳ nghỉ mode "cancel"
 * (TOS-13 D2) — không sinh buổi bù, không đổi ngày kết thúc khóa. */
export interface HolidayPlannedCancellation {
	classId: string;
	className: string;
	/** yyyy-mm-dd buổi bị hủy. */
	date: string;
	/** Buổi thứ mấy theo đúng định nghĩa index tab Lịch học (I4 — không đếm nhóm `holiday`/`cancelled`). */
	sessionOrdinal: number;
}

export interface HolidayPreview {
	shifts: HolidayPlannedShift[];
	/** TOS-13 mode "cancel": các buổi sẽ chuyển `cancelled`; `shifts` rỗng. */
	cancellations: HolidayPlannedCancellation[];
	keptCompleted: HolidayKeptCompleted[];
	unsupported: HolidayUnsupported[];
	affectedClassCount: number;
	/** SHA-256 ổn định của danh sách shift — apply phải gửi lại (I7). */
	planHash: string;
}

/** Kết quả apply — `holidayId` để hoàn tác/đối chiếu (TOS-13). */
export interface HolidayApplyResult {
	holidayId: string;
	shiftedCount: number;
	/** TOS-13 mode "cancel": số buổi đã hủy; mode "shift" = 0. */
	cancelledCount: number;
	classCount: number;
}

/** Kết quả hoàn tác `DELETE /api/holidays/:id` (TOS-13 D5). */
export interface HolidayDeleteResult {
	/** Số buổi gốc + buổi hủy được khôi phục về `upcoming`. */
	restoredCount: number;
	/** Số buổi bù chưa diễn ra bị thu hồi (mode "shift"); mode "cancel" = 0. */
	removedMakeupCount: number;
}

/** Wire schema bảng xem trước — web repos parse trước khi render (I7 kèm planHash). */
export const holidayPreviewResponseSchema = z.object({
	shifts: z.array(
		z.object({
			classId: z.string(),
			className: z.string(),
			originalDate: z.string(),
			sessionOrdinal: z.number().int(),
			makeupDate: z.string(),
			time: z.string(),
			dur: z.number().int(),
			weekday: z.number().int().min(1).max(7),
			skippedHolidays: z.array(
				z.object({
					date: z.string(),
					holidayName: z.string().nullable(),
				}),
			),
		}),
	),
	cancellations: z.array(
		z.object({
			classId: z.string(),
			className: z.string(),
			date: z.string(),
			sessionOrdinal: z.number().int(),
		}),
	),
	keptCompleted: z.array(
		z.object({
			classId: z.string(),
			className: z.string(),
			date: z.string(),
			sessionOrdinal: z.number().int(),
		}),
	),
	unsupported: z.array(
		z.object({
			classId: z.string(),
			className: z.string(),
			reason: z.enum(["legacy-schedule", "undated"]),
		}),
	),
	affectedClassCount: z.number().int(),
	planHash: z.string().min(1),
});

export const holidayApplyResultSchema = z.object({
	holidayId: z.string().min(1),
	shiftedCount: z.number().int(),
	cancelledCount: z.number().int(),
	classCount: z.number().int(),
});

/** Wire schema kết quả hoàn tác (TOS-13). */
export const holidayDeleteResultSchema = z.object({
	restoredCount: z.number().int(),
	removedMakeupCount: z.number().int(),
});

/** Snapshot kernel thêm phần lịch nghỉ để lịch tuần vẽ nhãn không cần gọi thêm endpoint (phase 5). */
export interface KernelHolidaySummary {
	id: string;
	name: string;
	fromDate: string;
	toDate: string;
	scope: HolidayScope;
	/** TOS-13: "shift" | "cancel" — nút hoàn tác + nhãn hủy đọc từ đây. */
	mode: HolidayMode;
}

export interface KernelHolidayShiftRow {
	holidayId?: string;
	classId: string;
	originalDate: string;
	makeupDate: string;
}

/** TOS-13: buổi bị kỳ nghỉ mode "cancel" hủy — nguồn khôi phục khi hoàn tác
 * (không khôi phục nhầm buổi giáo viên hủy tay). */
export interface KernelHolidayCancelRow {
	holidayId?: string;
	classId: string;
	date: string;
}

/** Nhãn dùng chung web + student (phase 4) — một nguồn duy nhất. */
export const LESSON_STATUS_LABEL: Record<string, string> = {
	upcoming: "Chưa diễn ra",
	completed: "Đã hoàn thành",
	absent: "Vắng mặt",
	cancelled: "Đã hủy",
	holiday: "Nghỉ lễ — Đã dời lịch",
};
/** #454 — loại sự kiện chi tiết của 1 thông báo (nội dung thư cần biết sự kiện cụ thể). */
export const NOTIFICATION_EVENT_TYPES = [
	"class_enrolled",
	"assignment_published",
	"assignment_deadline_updated",
	"grade_returned",
	"placement_submitted",
	"daily_deadline_reminder",
	"invoice_issued",
	"tuition_reminder",
	"schedule_changed",
	"holiday_created",
	"class_opening_confirmed",
	"session_link_reminder",
] as const;

/** #454 — 4 nhóm chip lọc màn notification log (plan TOS-21 D2). */
export const NOTIFICATION_EVENT_GROUPS = [
	"class_invite",
	"assignment",
	"tuition",
	"schedule",
] as const;

export type NotificationEventType = (typeof NOTIFICATION_EVENT_TYPES)[number];
export type NotificationEventGroup = (typeof NOTIFICATION_EVENT_GROUPS)[number];

/** Ánh xạ event_type → event_group cho chip lọc (D2). */
export const NOTIFICATION_EVENT_GROUP_BY_TYPE: Record<
	NotificationEventType,
	NotificationEventGroup
> = {
	class_enrolled: "class_invite",
	assignment_published: "assignment",
	assignment_deadline_updated: "assignment",
	grade_returned: "assignment",
	placement_submitted: "assignment",
	daily_deadline_reminder: "assignment",
	invoice_issued: "tuition",
	tuition_reminder: "tuition",
	schedule_changed: "schedule",
	holiday_created: "schedule",
	class_opening_confirmed: "schedule",
	session_link_reminder: "schedule",
};

export const NOTIFICATION_STATUSES = [
	"queued",
	"sent",
	"read",
	"failed",
] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

/** TOS-22 (#463): tối đa 3 lần thử gửi Email tự động; hết lượt chuyển failed kèm E-selfomy-alignment-010. */
export const MAX_EMAIL_ATTEMPTS = 3;
export const NOTIFICATION_ERROR_CODES = {
	DELIVERY_FAILED: "E-selfomy-alignment-010",
} as const;

/** GET /api/notification-logs?q=&event=&status=&page= — 20 dòng/trang. */
export const notificationLogQuerySchema = z.object({
	q: z.string().optional(),
	event: z.enum(NOTIFICATION_EVENT_GROUPS).optional(),
	status: z.enum(NOTIFICATION_STATUSES).optional(),
	page: z.number().int().min(1).optional(),
});
export type NotificationLogQuery = z.infer<typeof notificationLogQuerySchema>;

export const notificationLogRowSchema = z.object({
	id: z.string(),
	createdAt: z.string(),
	recipientName: z.string(),
	recipientEmail: z.string().nullable(),
	eventType: z.enum(NOTIFICATION_EVENT_TYPES),
	eventGroup: z.enum(NOTIFICATION_EVENT_GROUPS),
	channels: z.string(),
	status: z.enum(NOTIFICATION_STATUSES),
	title: z.string(),
	body: z.string(),
	linkPath: z.string(),
	senderName: z.string(),
	replyToEmail: z.string().nullable(),
	sentAt: z.string().nullable(),
	readAt: z.string().nullable(),
	retryCount: z.number().int(),
	lastError: z.string().nullable(),
	refType: z.string(),
	refId: z.string(),
});
export type NotificationLogRow = z.infer<typeof notificationLogRowSchema>;

export const notificationLogResponseSchema = z.object({
	rows: z.array(notificationLogRowSchema),
	total: z.number().int(),
	counts: z.record(z.enum([...NOTIFICATION_STATUSES, "all"]), z.number().int()),
	page: z.number().int().min(1),
	pageSize: z.literal(20),
});
export type NotificationLogResponse = z.infer<
	typeof notificationLogResponseSchema
>;

/** TOS-23 (#464): giới hạn số bản ghi failed được đặt lại mỗi lần "Gửi lại tất cả". */
export const RESEND_BATCH_LIMIT = 50;

/** POST /api/notification-logs/resend-failed — áp bộ lọc q + event hiện tại (không nhận status). */
export const resendFailedBodySchema = z
	.object({
		q: z.string().optional(),
		event: z.enum(NOTIFICATION_EVENT_GROUPS).optional(),
	})
	.strict();
export type ResendFailedBody = z.infer<typeof resendFailedBodySchema>;

export const notificationResendSkippedItemSchema = z.object({
	id: z.string(),
	reason: z.literal("no_email"),
});
export type NotificationResendSkippedItem = z.infer<
	typeof notificationResendSkippedItemSchema
>;

export const notificationResendResponseSchema = z.object({
	requeued: z.number().int().min(0),
	skipped: z.array(notificationResendSkippedItemSchema),
	remaining: z.number().int().min(0),
});
export type NotificationResendResponse = z.infer<
	typeof notificationResendResponseSchema
>;

/** Mục inbox in-app của học viên (GET /api/student/inbox). */
export const studentInboxItemSchema = z.object({
	id: z.string(),
	eventType: z.enum(NOTIFICATION_EVENT_TYPES),
	title: z.string(),
	body: z.string(),
	linkPath: z.string(),
	status: z.enum(NOTIFICATION_STATUSES),
	readAt: z.string().nullable(),
	createdAt: z.string(),
});
export type StudentInboxItem = z.infer<typeof studentInboxItemSchema>;

export const studentInboxResponseSchema = z.object({
	items: z.array(studentInboxItemSchema),
	unread: z.number().int(),
});
export type StudentInboxResponse = z.infer<typeof studentInboxResponseSchema>;

export const TEACHER_NOTIFICATION_EVENT_TYPES = [
	"assignment_submitted",
	"study_pack_submitted",
	"student_placement_submitted",
	"public_placement_submitted",
] as const;

export type TeacherNotificationEventType =
	(typeof TEACHER_NOTIFICATION_EVENT_TYPES)[number];

/** Mục inbox in-app ở teacher mode (GET /api/teacher-notifications). */
export const teacherNotificationItemSchema = z.object({
	id: z.string(),
	eventType: z.enum(TEACHER_NOTIFICATION_EVENT_TYPES),
	title: z.string(),
	body: z.string(),
	linkPath: z.string(),
	refType: z.string(),
	refId: z.string(),
	studentId: z.string().nullable(),
	dot: z.enum(["accent", "danger", "warn"]),
	readAt: z.string().nullable(),
	createdAt: z.string(),
});
export type TeacherNotificationItem = z.infer<
	typeof teacherNotificationItemSchema
>;

export const teacherNotificationInboxResponseSchema = z.object({
	items: z.array(teacherNotificationItemSchema),
	unread: z.number().int().min(0),
});
export type TeacherNotificationInboxResponse = z.infer<
	typeof teacherNotificationInboxResponseSchema
>;

export const teacherNotificationReadResponseSchema = z.object({
	ok: z.literal(true),
});
export type TeacherNotificationReadResponse = z.infer<
	typeof teacherNotificationReadResponseSchema
>;

export const teacherNotificationReadAllResponseSchema = z.object({
	ok: z.literal(true),
	updated: z.number().int().min(0),
});
export type TeacherNotificationReadAllResponse = z.infer<
	typeof teacherNotificationReadAllResponseSchema
>;

/**
 * TOS-18 (#452) — Dòng thời gian hóa đơn & giao dịch thanh toán theo học viên
 * (`GET /api/students/:id/billing-timeline`).
 * - `at` là ISO 8601 (`createdAt.toISOString()`), sắp xếp giảm dần theo `createdAt`.
 * - Giao dịch `bank_hub` luôn có `note: ""` và `method: ""` để không lộ nội
 *   dung chuyển khoản gốc (`content`) hay `raw` payload (#320 PII retention).
 */
export const billingTimelineInvoiceIssuedEventSchema = z
	.object({
		kind: z.literal("invoice_issued"),
		at: z.string(),
		invoiceId: z.string().min(1),
		code: z.string().min(1),
		type: z.string().min(1),
		amount: z.number().int(),
		due: z.string(),
		status: z.enum(["unpaid", "paid"]),
	})
	.strict();

export const billingTimelinePaymentEventSchema = z
	.object({
		kind: z.literal("payment"),
		id: z.string().min(1),
		at: z.string(),
		invoiceId: z.string().min(1),
		code: z.string().min(1),
		amount: z.number().int(),
		source: z.enum(["bank_hub", "manual"]),
		method: z.string(),
		note: z.string(),
	})
	.strict();

export const billingTimelineEventSchema = z.discriminatedUnion("kind", [
	billingTimelineInvoiceIssuedEventSchema,
	billingTimelinePaymentEventSchema,
]);
export type BillingTimelineEvent = z.infer<typeof billingTimelineEventSchema>;

export const billingTimelineResponseSchema = z
	.object({
		events: z.array(billingTimelineEventSchema),
	})
	.strict();
export type BillingTimelineResponse = z.infer<
	typeof billingTimelineResponseSchema
>;

/**
 * TOS-18 (#452) — Gửi nhắc học phí hàng loạt (`POST /api/debt-reminders`).
 * `queued` và `skipped` đều tính theo đơn vị hóa đơn còn nợ.
 */
export const debtReminderCreateSchema = z
	.object({
		studentIds: z
			.array(z.string().trim().min(1).max(64))
			.min(1)
			.max(100)
			.refine((ids) => new Set(ids).size === ids.length, {
				message: "Duplicate studentIds are not allowed",
			}),
		classId: z.string().trim().min(1).max(64).optional(),
	})
	.strict();
export type DebtReminderCreate = z.infer<typeof debtReminderCreateSchema>;

export const debtReminderResponseSchema = z
	.object({
		queued: z.number().int().min(0),
		skipped: z.number().int().min(0),
	})
	.strict();
export type DebtReminderResponse = z.infer<typeof debtReminderResponseSchema>;

// ============================================================================
// TOS-24 (#470) — Nhập đề thi bằng AI: Ví Credit + exam import
// ============================================================================

/** Giá một dịch vụ tiêu Credit (mở rộng bởi TOS-42+). */
export const CREDIT_COSTS = { examImport: 5 } as const;

/** Ví tạo lười với 30 Credit Dùng thử cho tổ chức chưa có gói (E-001). */
export const TRIAL_CREDITS = 30;

/** Trần Credit cá nhân (US-010 / TOS-49) — hook no-op ở plan này. */
export const EXAM_IMPORT_LIMITS = {
	maxBytes: 15 * 1024 * 1024,
	maxPages: 20,
	timeoutMs: 120_000,
	reviewConfidence: 0.8,
} as const;

/** MIME nhận của dropzone + route (phase-02). */
export const EXAM_IMPORT_MIME = [
	"application/pdf",
	"image/png",
	"image/jpeg",
] as const;

/** Mã lỗi của luồng exam import + ví (plan phase-02, plan TOS-27 mở rộng). */
export const EXAM_IMPORT_ERROR_CODES = {
	/** Ví không đủ Credit (HTTP 402). */
	INSUFFICIENT_CREDITS: "E-selfomy-alignment-001",
	/** File sai MIME / quá 15 MB / quá 20 trang / có mật khẩu (HTTP 400). */
	INVALID_FILE: "E-selfomy-alignment-003",
	/** Binding AI hoặc kho file chưa cấu hình (HTTP 503). */
	DISABLED: "EXAM_IMPORT_DISABLED",
	/** AI lỗi / timeout / 0 nhóm câu hỏi hợp lệ — credit đã hoàn (HTTP 502). */
	EXAM_FAILED: "E-selfomy-alignment-004",
	/** Extractor lỗi/timeout — credit đã hoàn (HTTP 502). */
	FAILED: "EXAM_IMPORT_FAILED",
	/** Job/file không thuộc org hiện tại hoặc không tồn tại (HTTP 404). */
	NOT_FOUND: "exam_import_not_found",
	/** Retry chỉ nhận job `failed_refunded` (HTTP 409). */
	NOT_RETRYABLE: "exam_import_not_retryable",
	/** File gốc trên R2 đã mất khi retry (HTTP 410). */
	FILE_MISSING: "exam_import_file_missing",
	/** Đề còn câu gắn nhãn Cần rà soát lại nhưng chưa tích xác nhận (HTTP 422). */
	REVIEW_CONFIRMATION_REQUIRED: "REVIEW_CONFIRMATION_REQUIRED",
	/** Số part vượt quá số slot tối đa của kỹ năng trong ASSIGNMENT_TEST_PRESETS (HTTP 422). */
	TOO_MANY_PARTS: "TOO_MANY_PARTS",
	/** Kỹ năng đang là mixed — cần chọn kỹ năng cụ thể trước khi xuất bản (HTTP 422). */
	SKILL_MIXED_NOT_ALLOWED: "SKILL_MIXED_NOT_ALLOWED",
	/** Câu hỏi thiếu nội dung/đáp án hoặc không khớp giới hạn ngân hàng đề (HTTP 422). */
	INVALID_DRAFT: "INVALID_DRAFT",
	/** Job chưa hoàn tất bóc tách (HTTP 409). */
	INVALID_STATE: "EXAM_IMPORT_INVALID_STATE",
} as const;
export type ExamImportErrorCode =
	(typeof EXAM_IMPORT_ERROR_CODES)[keyof typeof EXAM_IMPORT_ERROR_CODES];

/** Lý do chặn tệp E-003 — trước khi giữ Credit (plan TOS-27 D1). */
export const EXAM_IMPORT_FILE_ERROR_REASONS = [
	"type",
	"size",
	"pages",
	"password",
] as const;
export type ExamImportFileErrorReason =
	(typeof EXAM_IMPORT_FILE_ERROR_REASONS)[number];

/** Lý do thất bại E-004 — sau khi giữ Credit, đã hoàn đủ (plan TOS-27 D2). */
export const EXAM_IMPORT_FAIL_REASONS = [
	"timeout",
	"ai_error",
	"empty_result",
] as const;
export type ExamImportFailReason = (typeof EXAM_IMPORT_FAIL_REASONS)[number];

/** Giá Credit mỗi lượt chấm nháp AI theo kỹ năng (BR-001: Writing 1,
 * Speaking 2 — Speaking chấm phát âm nên giá cao hơn; TOS-42 mở gói tháng). */
export const AI_GRADING_COST: Record<"writing" | "speaking", number> = {
	writing: 1,
	speaking: 2,
};

/** Hạn mức lượt Chấm nhanh Writing hỗ trợ thêm mỗi tháng khi gói tháng hết Credit chính (TOS-32, BR-007). */
export const QUICK_GRADE_MONTHLY_LIMIT = 30;

/** Mã lỗi pipeline chấm nháp AI — cột `error_code` của draft (TOS-33 bổ
 * sung retry + E-004 riêng). Null = không lỗi. */
export const AI_GRADING_ERROR_CODES = {
	/** AI quá hạn (20s) hoặc bị hủy — Credit đã hoàn. */
	TIMEOUT: "AI_GRADING_TIMEOUT",
	/** AI trả kết quả không hợp lệ / lỗi khác — Credit đã hoàn. */
	FAILED: "AI_GRADING_FAILED",
	/** Binding AI chưa cấu hình — fail-closed, Credit đã hoàn. */
	DISABLED: "AI_GRADING_DISABLED",
	/** Speaking chưa có transcript (TOS-30 stub; TOS-31 gắn STT). */
	NO_TRANSCRIPT: "AI_GRADING_NO_TRANSCRIPT",
	/** Hết sạch Credit AI cho tác vụ chi phí cao / ngoài gói tháng (E-001). */
	INSUFFICIENT_CREDITS: "E-selfomy-alignment-001",
	/** Hết cả Credit chính lẫn 30 lượt Chấm nhanh Writing trong tháng (E-002). */
	QUOTA_EXHAUSTED: "E-selfomy-alignment-002",
} as const;
export type AiGradingErrorCode =
	(typeof AI_GRADING_ERROR_CODES)[keyof typeof AI_GRADING_ERROR_CODES];

/**
 * TOS-33 (#481, D2): 2 mã kỹ thuật được sinh SAU khi đã reserve (đủ vòng
 * retry) ánh xạ sang lỗi người dùng E-selfomy-alignment-004 — "Thử chấm
 * lại AI" hợp lệ cho đúng các mã này. `DISABLED`/`NO_TRANSCRIPT` không
 * reserve (hoặc vô ích khi retry) → KHÔNG hiện nút retry.
 */
const AI_GRADING_E004_CODE_SET: ReadonlySet<string> = new Set([
	AI_GRADING_ERROR_CODES.TIMEOUT,
	AI_GRADING_ERROR_CODES.FAILED,
]);

export function isAiGradingRetryableError(
	errorCode: string | null | undefined,
): boolean {
	return (
		typeof errorCode === "string" && AI_GRADING_E004_CODE_SET.has(errorCode)
	);
}

/** Mã xung đột 409 trên wire (TOS-33 D4) — thay `DRAFT_VERSION_CONFLICT`
 * của TOS-30 cho PATCH /draft + POST /grade + ai-retry đang xử lý. */
export const AI_GRADING_CONFLICT_CODE = "E-selfomy-alignment-011";

/** Thông điệp nguyên văn E-selfomy-alignment-004 (spec Error Matrix) —
 * hiển thị khi grader lỗi đủ 2 lần tự thử lại (Credit đã hoàn 100%). */
export const AI_GRADING_E004_MESSAGE =
	"Hệ thống AI đang phản hồi chậm hoặc không đọc được cấu trúc tệp này. Số Credit tạm giữ đã được hoàn lại đầy đủ vào ví của bạn. Vui lòng thử lại sau.";

/** Thông điệp nguyên văn E-selfomy-alignment-011 (spec Error Matrix) —
 * xung đột lưu đè / gọi trùng; UI kèm nút "Tải lại bản mới nhất". */
export const AI_GRADING_E011_MESSAGE =
	"Bài làm này vừa được cập nhật bởi một nhân sự khác hoặc đang trong tiến trình chấm AI. Vui lòng tải lại dữ liệu mới nhất trước khi lưu.";

/**
 * Thông điệp cảnh báo nguyên văn cột "Screen state" của spec Error Matrix
 * (`docs/selfomy-alignment/srs/selfomy-alignment-spec.md:111-112`, E-001 & E-002)
 * hiển thị trên màn chấm bài [7] khi thiếu Credit / hết hạn mức Chấm nhanh (TOS-32 D5).
 */
export const AI_GRADING_ERROR_MESSAGES: Record<
	| typeof AI_GRADING_ERROR_CODES.INSUFFICIENT_CREDITS
	| typeof AI_GRADING_ERROR_CODES.QUOTA_EXHAUSTED,
	string
> = {
	[AI_GRADING_ERROR_CODES.INSUFFICIENT_CREDITS]:
		"Tổ chức của bạn đã dùng hết Credit AI trong kỳ. Vui lòng mua thêm gói 100 Credit (149.000đ) hoặc nâng cấp gói tháng để tiếp tục sử dụng tính năng này.",
	[AI_GRADING_ERROR_CODES.QUOTA_EXHAUSTED]:
		"Bạn đã sử dụng hết hạn mức Credit AI và 30 lượt chấm nhanh Writing hỗ trợ thêm trong tháng này. Vui lòng nạp thêm Credit để tiếp tục chấm tự động.",
};

/**
 * Thông điệp lỗi nguyên văn cột "Thông điệp" của spec
 * (`docs/selfomy-alignment/srs/selfomy-alignment-spec.md` Error Matrix
 * E-001/003/004) — một nguồn chữ cho web + test (plan TOS-27 D6).
 * `EXAM_IMPORT_FAILED` (nhánh hiếm: settled rồi mới lỗi ghi job — credit ĐÃ
 * trừ, KHÔNG hoàn) cố ý KHÔNG có thông điệp E-004 vì sẽ nói sai sự thật.
 */
export const EXAM_IMPORT_ERROR_MESSAGES: Record<
	| typeof EXAM_IMPORT_ERROR_CODES.INSUFFICIENT_CREDITS
	| typeof EXAM_IMPORT_ERROR_CODES.INVALID_FILE
	| typeof EXAM_IMPORT_ERROR_CODES.EXAM_FAILED,
	string
> = {
	[EXAM_IMPORT_ERROR_CODES.INSUFFICIENT_CREDITS]:
		"Tổ chức của bạn đã dùng hết Credit AI trong kỳ. Vui lòng mua thêm gói 100 Credit (149.000đ) hoặc nâng cấp gói tháng để tiếp tục sử dụng tính năng này.",
	[EXAM_IMPORT_ERROR_CODES.INVALID_FILE]:
		"Tệp tải lên vượt quá giới hạn cho phép (tối đa 20 trang, 15 MB, định dạng PDF/PNG/JPG không khóa mật khẩu). Vui lòng tách nhỏ hoặc đổi tệp khác.",
	[EXAM_IMPORT_ERROR_CODES.EXAM_FAILED]:
		"Hệ thống AI đang phản hồi chậm hoặc không đọc được cấu trúc tệp này. Số Credit tạm giữ đã được hoàn lại đầy đủ vào ví của bạn. Vui lòng thử lại sau.",
};

/** Body lỗi có cấu trúc của exam import (400/402/502). */
export const examImportErrorSchema = z.object({
	error: z.string(),
	code: z.string(),
	reason: z.string().nullish(),
	jobId: z.string().nullish(),
	balance: z.number().int().nullish(),
	available: z.number().int().nullish(),
});
export type ExamImportError = z.infer<typeof examImportErrorSchema>;

export const EXAM_IMPORT_SKILLS = [
	"reading",
	"listening",
	"writing",
	"speaking",
	"mixed",
] as const;
export type ExamImportSkill = (typeof EXAM_IMPORT_SKILLS)[number];

/**
 * Một câu hỏi bóc tách thô từ LLM (json_schema). `confidence` 0–1 do model
 * tự chấm; hậu xử lý gán `needsReview` (xem `reviewedQuestionSchema`) —
 * schema này KHÔNG có `needsReview` để tái sử dụng làm json_schema của
 * `AI.run` nguyên văn.
 */
export const extractedQuestionSchema = z
	.object({
		stem: z.string().trim().min(1).max(500),
		opts: z.array(z.string().trim().min(1).max(500)).max(6).nullish(),
		answer: z.string().trim().max(200).nullish(),
		type: z.string().trim().min(1).max(20).nullish(),
		explanation: z.string().trim().max(2000).nullish(),
		confidence: z.number().min(0).max(1),
	})
	.strict();
export type ExtractedQuestion = z.infer<typeof extractedQuestionSchema>;

/** Câu hỏi đã hậu xử lý — `needsReview` do server tính, UI chỉ đọc. */
export const reviewedQuestionSchema = extractedQuestionSchema.extend({
	explanation: richTextField(2000).nullish(),
	needsReview: z.boolean(),
});
export type ReviewedQuestion = z.infer<typeof reviewedQuestionSchema>;

/** Một part của đề bóc tách thô (đầu ra LLM). */
export const extractedPartSchema = z
	.object({
		passage: z.string().max(20_000).nullish(),
		questions: z.array(extractedQuestionSchema).max(40),
	})
	.strict();
export type ExtractedPart = z.infer<typeof extractedPartSchema>;

/** Cấu trúc đề nháp đầu ra extractor (giới hạn kỳ vọng của prompt). */
export const extractedExamSchema = z
	.object({
		title: z.string().trim().min(1).max(200),
		skill: z.enum(EXAM_IMPORT_SKILLS),
		timeLimitMinutes: z.number().int().min(1).max(300).nullish(),
		parts: z.array(extractedPartSchema).min(1).max(10),
	})
	.strict();
export type ExtractedExam = z.infer<typeof extractedExamSchema>;

/** Bản nháp lưu `draft_json` + trả wire: câu đã gắn `needsReview`. */
export const extractedExamDraftSchema = extractedExamSchema
	.extend({
		parts: z
			.array(
				extractedPartSchema.extend({
					passage: richTextField(20000).nullish(),
					questions: z.array(reviewedQuestionSchema).max(40),
				}),
			)
			.min(1)
			.max(10),
	})
	.strict();
export type ExtractedExamDraft = z.infer<typeof extractedExamDraftSchema>;

/** Body của `PATCH /api/exam-imports/:id/draft` (0 Credit, TOS-26 #472). */
export const examImportDraftUpdateSchema = z
	.object({
		draft: extractedExamDraftSchema,
	})
	.strict();
export type ExamImportDraftUpdate = z.infer<typeof examImportDraftUpdateSchema>;

/** Body của `POST /api/exam-imports/:id/publish` (TOS-26 #472). */
export const examImportPublishSchema = z
	.object({
		draft: extractedExamDraftSchema,
		reviewConfirmed: z.boolean(),
	})
	.strict();
export type ExamImportPublish = z.infer<typeof examImportPublishSchema>;

/** Response 200 của `POST /api/exam-imports/:id/publish`. */
export const examImportPublishResponseSchema = z
	.object({
		testId: z.string().min(1),
		status: z.enum(["ready", "draft"]),
	})
	.strict();
export type ExamImportPublishResponse = z.infer<
	typeof examImportPublishResponseSchema
>;

/** Wire DTO của một job nhập đề (không lộ R2 key). */
export const examImportJobSchema = z
	.object({
		id: z.string().min(1),
		fileName: z.string().min(1).max(500),
		mimeType: z.string().min(1).max(100),
		sizeBytes: z.number().int().min(0),
		pageCount: z.number().int().min(0).nullish(),
		contentFingerprint: z.string().min(64).max(64),
		heldCredits: z.number().int().min(0),
		importStatus: z.enum(["processing", "completed", "failed_refunded"]),
		draft: extractedExamDraftSchema.nullish(),
		errorCode: z.string().nullish(),
		// Lý do thất bại khi `errorCode` = E-004: timeout | ai_error | empty_result.
		errorReason: z.string().nullish(),
		publishedTestId: z.string().min(1).nullish(),
		createdAt: z.string().min(1),
		startedAt: z.string().min(1),
		completedAt: z.string().nullish(),
	})
	.strict();
export type ExamImportJob = z.infer<typeof examImportJobSchema>;

// --- TOS-25 (#471): chống trùng mã băm, mở lại bản nháp cũ 0 Credit ---

/** Vân tay SHA-256 hex (64 ký tự) — query param của `GET /exam-imports/lookup`. */
export const fingerprintSchema = z.string().regex(/^[a-f0-9]{64}$/);

/** Bản ghi trùng: dùng chung cho lookup lẫn nhánh POST. `title` lấy từ
 * `draft_json` (fallback `fileName`), `completedAt` ISO — server luôn điền
 * đủ, nhưng wire để nullish để client cũ/row lạ không nổ parse. */
export const examImportDuplicateSchema = z
	.object({
		jobId: z.string().min(1),
		title: z.string().min(1).max(500).nullish(),
		completedAt: z.string().min(1).nullish(),
	})
	.strict();
export type ExamImportDuplicate = z.infer<typeof examImportDuplicateSchema>;

/** `GET /api/exam-imports/lookup` — `{ duplicate } | { duplicate: null }`. */
export const examImportLookupResponseSchema = z
	.object({ duplicate: examImportDuplicateSchema.nullable() })
	.strict();

/** Response 200 của `POST /api/exam-imports` (TOS-25): job mới tạo **hoặc**
 * trùng mã băm — client phân biệt bằng presence của key `duplicateOf`. */
export const examImportCreateResponseSchema = z.union([
	examImportJobSchema,
	z.object({ duplicateOf: examImportDuplicateSchema }).strict(),
]);

/** `GET /api/credits/wallet` — khả dụng = balance − held. */
export const creditWalletSchema = z
	.object({
		balance: z.number().int().min(0),
		held: z.number().int().min(0),
		available: z.number().int().min(0),
	})
	.strict();
export type CreditWallet = z.infer<typeof creditWalletSchema>;

// --- #533: Study Pack — bộ đề tự học gán vào lớp, hiển thị theo lịch ---

export const STUDY_PACK_SKILLS = [
	"reading",
	"listening",
	"grammar",
	"vocabulary",
] as const;
export type StudyPackSkill = (typeof STUDY_PACK_SKILLS)[number];

export const STUDY_PACK_LEVELS = [
	"IELTS Foundation",
	"IELTS First Step",
	"IELTS Bridge",
	"Pre IELTS",
	"IELTS Advanced",
] as const;
export type StudyPackLevel = (typeof STUDY_PACK_LEVELS)[number];

export const STUDY_PACK_AUDIO_HOSTS = [
	"www.listenaminute.com",
	"listenaminute.com",
	"lingua.com",
	"www.lingua.com",
] as const;

export const STUDY_PACK_AUDIO_KEY_PATTERN =
	/^study-packs\/[a-z0-9-]+\/[a-z0-9-]+\.mp3$/;

export function isValidStudyPackAudioKey(raw: string): boolean {
	const trimmed = raw.trim();
	return (
		trimmed.length > 0 &&
		trimmed.length <= 500 &&
		STUDY_PACK_AUDIO_KEY_PATTERN.test(trimmed)
	);
}

export function isAllowedStudyPackAudioUrl(raw: string): boolean {
	const trimmed = raw.trim();
	if (!trimmed || trimmed.length > 500) return false;
	try {
		const url = new URL(trimmed);
		return (
			url.protocol === "https:" &&
			url.username === "" &&
			url.password === "" &&
			url.port === "" &&
			(STUDY_PACK_AUDIO_HOSTS as readonly string[]).includes(url.hostname) &&
			/\.mp3$/i.test(url.pathname)
		);
	} catch {
		return false;
	}
}

export const STUDY_PACK_SOURCE_KINDS = [
	"org_prompt",
	"library_test_part",
	"library_exercise",
] as const;
export type StudyPackSourceKind = (typeof STUDY_PACK_SOURCE_KINDS)[number];

export const LIBRARY_EXERCISE_SKILLS = [
	"reading",
	"listening",
	"grammar",
	"vocabulary",
] as const;
export type LibraryExerciseSkill = (typeof LIBRARY_EXERCISE_SKILLS)[number];

export const MAX_PACK_DAYS = 366;
export const MAX_PACK_ITEMS_PER_DAY = 10;
export const MAX_PACK_TOTAL_ITEMS = 200;
export const STUDY_PACK_TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
export const STUDY_PACK_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const studyPackItemInputSchema = z
	.object({
		dayIndex: z.number().int().min(1).max(MAX_PACK_DAYS),
		sourceKind: z.enum(STUDY_PACK_SOURCE_KINDS).default("org_prompt"),
		sourceId: z.string().trim().min(1).max(100),
		note: z.string().trim().max(2000).default(""),
	})
	.strict();
export type StudyPackItemInput = z.infer<typeof studyPackItemInputSchema>;

const studyPackBaseSchema = z
	.object({
		title: z.string().trim().min(1).max(200),
		description: z.string().trim().max(2000).default(""),
		level: z.string().trim().max(100).default(""),
		status: z.enum(["draft", "ready"]).default("draft"),
		items: z
			.array(studyPackItemInputSchema)
			.max(MAX_PACK_TOTAL_ITEMS)
			.default([]),
	})
	.strict()
	.superRefine((value, ctx) => {
		if (value.status === "ready" && value.items.length < 1) {
			ctx.addIssue({
				code: "custom",
				path: ["items"],
				message: "at least one item is required when status is ready",
			});
		}
		const countByDay = new Map<number, number>();
		const seenKeys = new Set<string>();
		for (const [index, item] of value.items.entries()) {
			const nextCount = (countByDay.get(item.dayIndex) ?? 0) + 1;
			countByDay.set(item.dayIndex, nextCount);
			if (nextCount > MAX_PACK_ITEMS_PER_DAY) {
				ctx.addIssue({
					code: "custom",
					path: ["items", index, "dayIndex"],
					message: `at most ${MAX_PACK_ITEMS_PER_DAY} items per day`,
				});
			}
			const dedupeKey = `${item.dayIndex}:${item.sourceKind}:${item.sourceId}`;
			if (seenKeys.has(dedupeKey)) {
				ctx.addIssue({
					code: "custom",
					path: ["items", index, "sourceId"],
					message: "duplicate item in the same day",
				});
			}
			seenKeys.add(dedupeKey);
		}
	});

export const studyPackCreateSchema = studyPackBaseSchema;
export type StudyPackCreateInput = z.infer<typeof studyPackCreateSchema>;

export const studyPackUpdateSchema = studyPackBaseSchema;
export type StudyPackUpdateInput = z.infer<typeof studyPackUpdateSchema>;

export const LIBRARY_GROUP_MAX = 20;
export const libraryQuestionGroupSchema = z
	.object({
		id: z.string().trim().min(1).max(40),
		type: z.string().trim().min(1).max(20),
		instruction: richTextField(5000),
		startIndex: z.number().int().min(0),
		count: z.number().int().min(1).max(40),
		optionBank: z
			.array(optionBankItemSchema)
			.max(LIBRARY_OPTION_BANK_MAX)
			.default([]),
		answersInline: z.boolean().default(false),
		splitContent: z.boolean().default(false),
		dragDrop: z.boolean().default(false),
	})
	.strict();
export type LibraryQuestionGroup = z.infer<typeof libraryQuestionGroupSchema>;

export const STUDY_PACK_SOURCE_URL_MAX_LENGTH = 500;
export const STUDY_PACK_SOURCE_CHECKSUM_MAX_LENGTH = 128;
export const STUDY_PACK_CONTENT_VERSION_MAX = 10_000;

export function isValidStudyPackSourceUrl(raw: string): boolean {
	const trimmed = raw.trim();
	if (!trimmed) return true;
	if (trimmed.length > STUDY_PACK_SOURCE_URL_MAX_LENGTH) return false;
	try {
		const url = new URL(trimmed);
		return (
			(url.protocol === "https:" || url.protocol === "http:") &&
			url.username === "" &&
			url.password === ""
		);
	} catch {
		return false;
	}
}

const libraryExerciseCoreFields = {
	skill: z.enum(LIBRARY_EXERCISE_SKILLS),
	part: z.string().trim().min(1).max(20),
	type: z.string().trim().min(1).max(20),
	title: z.string().trim().min(1).max(200),
	band: z.enum(ASSIGNMENT_BANDS).default(DEFAULT_ASSIGNMENT_BAND),
	level: z.string().trim().max(100).default(""),
	intro: richTextField(2000).default(""),
	passage: richTextField(20000).default(""),
	audioUrl: z.string().trim().max(500).default(""),
	transcript: richTextField(10000).default(""),
	questions: z.array(assignmentQuestionSchema).max(40).default([]),
	optionBank: z
		.array(optionBankItemSchema)
		.max(LIBRARY_OPTION_BANK_MAX)
		.default([]),
	note: richTextField(2000).default(""),
	status: z.enum(["draft", "ready"]).default("draft"),
	/** Mã video YouTube của bài shadowing. Khi cập nhật: `null` là xóa. */
	youtubeId: z.string().regex(YOUTUBE_ID_REGEX).nullable().optional(),
};

type LibraryExerciseCandidate = z.infer<
	z.ZodObject<typeof libraryExerciseCoreFields>
> & {
	imageUrl?: string;
	groups?: LibraryQuestionGroup[];
	sourceUrl?: string | null;
	sourceChecksum?: string | null;
	contentVersion?: number;
};

export function libraryExerciseAllowedTypes(
	skill: LibraryExerciseSkill,
): readonly string[] {
	const config = ASSIGNMENT_STANDARD_PART_TYPES[skill];
	return [
		...new Set([
			...Object.values(config.types).flat(),
			...(skill === "reading"
				? ["mcq_many", "fill_blank", "match_names", "matching"]
				: skill === "listening"
					? [
							"mcq",
							"mcq_many",
							"shadowing",
							"tablecomp",
							"summary",
							"fill_blank",
							"shortans",
							"diagram",
							"matching",
							"info",
							"match_names",
							"features",
						]
					: []),
		]),
	];
}

function libraryExerciseOptionBankKindFor(
	skill: LibraryExerciseSkill,
	exerciseType: string,
	questionTypes: readonly (string | null | undefined)[],
	optionBank: readonly string[],
): keyof typeof ASSIGNMENT_ANSWER_CHOICES | undefined {
	const requiredReading: Readonly<Record<string, "roman" | "letter">> = {
		headings: "roman",
		info: "letter",
		features: "letter",
		match_names: "letter",
		matching: "letter",
		sentend: "letter",
		classify: "letter",
	};
	const requiredListening: Readonly<Record<string, "letter">> = {
		match2: "letter",
		matching: "letter",
		info: "letter",
		match_names: "letter",
		features: "letter",
		map: "letter",
		classify: "letter",
	};
	if (skill === "reading" || skill === "listening") {
		const requiredMap =
			skill === "reading" ? requiredReading : requiredListening;
		const topKind = requiredMap[exerciseType];
		if (topKind) return topKind;
		let hasOptionalWordBank =
			exerciseType === "summary" ||
			(skill === "listening" && exerciseType === "flow");
		for (const type of questionTypes) {
			const effective = type ?? exerciseType;
			const kind = requiredMap[effective];
			if (kind) return kind;
			if (
				effective === "summary" ||
				(skill === "listening" && effective === "flow")
			) {
				hasOptionalWordBank = true;
			}
		}
		if (hasOptionalWordBank && optionBank.length > 0) {
			return "letter";
		}
		return undefined;
	}
	return optionBankKindFor(skill, exerciseType, questionTypes);
}

function validateLibraryExercise(
	value: LibraryExerciseCandidate,
	ctx: z.RefinementCtx,
	options: { requireAudioUrlForListeningReady?: boolean } = {},
) {
	const { requireAudioUrlForListeningReady = true } = options;
	const config = ASSIGNMENT_STANDARD_PART_TYPES[value.skill];
	if (!config.parts.includes(value.part)) {
		ctx.addIssue({ code: "custom", path: ["part"], message: "invalid part" });
		return;
	}
	const allowedTypes = libraryExerciseAllowedTypes(value.skill);
	if (!allowedTypes.includes(value.type)) {
		ctx.addIssue({ code: "custom", path: ["type"], message: "invalid type" });
	}
	for (const [index, question] of value.questions.entries()) {
		if (question.type && !allowedTypes.includes(question.type)) {
			ctx.addIssue({
				code: "custom",
				path: ["questions", index, "type"],
				message: "invalid type",
			});
		}
	}
	if (value.skill === "reading" && isEmptyRichText(value.passage)) {
		ctx.addIssue({
			code: "custom",
			path: ["passage"],
			message: "passage required",
		});
	}
	if (value.imageUrl && !isAssignmentImageUrl(value.imageUrl)) {
		ctx.addIssue({
			code: "custom",
			path: ["imageUrl"],
			message: "imageUrl must be an https URL or study pack image path",
		});
	}
	if (value.sourceUrl && !isValidStudyPackSourceUrl(value.sourceUrl)) {
		ctx.addIssue({
			code: "custom",
			path: ["sourceUrl"],
			message: "sourceUrl must be a valid http(s) URL",
		});
	}
	const isShadowing =
		value.skill === "listening" && value.type === SHADOWING_TYPE;
	if (value.youtubeId && !isShadowing) {
		ctx.addIssue({
			code: "custom",
			path: ["youtubeId"],
			message: "youtubeId only applies to shadowing exercises",
		});
	}
	if (value.skill === "listening") {
		const trimmedAudioUrl = value.audioUrl.trim();
		if (
			requireAudioUrlForListeningReady &&
			!hasShadowingVideo(value) &&
			value.status === "ready" &&
			!isAllowedStudyPackAudioUrl(trimmedAudioUrl)
		) {
			ctx.addIssue({
				code: "custom",
				path: ["audioUrl"],
				message: "valid https mp3 audioUrl required for listening exercise",
			});
		} else if (
			trimmedAudioUrl &&
			!isAllowedStudyPackAudioUrl(trimmedAudioUrl)
		) {
			ctx.addIssue({
				code: "custom",
				path: ["audioUrl"],
				message: "invalid listening audioUrl",
			});
		}
	} else if (value.audioUrl.trim()) {
		ctx.addIssue({
			code: "custom",
			path: ["audioUrl"],
			message: "audioUrl only applies to listening exercises",
		});
	}
	if (
		value.questions.length < 1 ||
		!value.questions.some((q) => q.stem.trim())
	) {
		ctx.addIssue({
			code: "custom",
			path: ["questions"],
			message: "question stem required",
		});
	}
	if (value.status === "ready") {
		for (const [index, question] of value.questions.entries()) {
			const effectiveType = question.type ?? value.type;
			if (
				!question.stem.trim() ||
				(effectiveType === CLASSIFY_TYPE && isEmptyRichText(question.stem))
			)
				ctx.addIssue({
					code: "custom",
					path: ["questions", index, "stem"],
					message: "stem required when ready",
				});
			if (
				effectiveType === "gap" &&
				question.stem.trim() &&
				countPromptBlanks(question.stem) !== 1
			)
				ctx.addIssue({
					code: "custom",
					path: ["questions", index, "stem"],
					message: "gap question requires exactly one blank (____)",
				});
			if (!question.answer.trim())
				ctx.addIssue({
					code: "custom",
					path: ["questions", index, "answer"],
					message: "answer required when ready",
				});
		}
	}
	const groups = value.groups ?? [];
	const hasRealGroups = groups.length > 0;

	// answerSet >= 2 câu mỗi khóa; nếu có groups thì nằm trọn trong một nhóm.
	const answerSetIndexes = new Map<string, number[]>();
	for (const [index, question] of value.questions.entries()) {
		if (!question.answerSet) continue;
		const list = answerSetIndexes.get(question.answerSet) ?? [];
		list.push(index);
		answerSetIndexes.set(question.answerSet, list);
	}
	for (const indexes of answerSetIndexes.values()) {
		const [firstIndex] = indexes;
		if (firstIndex === undefined) continue;
		if (indexes.length < 2) {
			ctx.addIssue({
				code: "custom",
				path: ["questions", firstIndex],
				message: "answer set needs at least two questions",
			});
			continue;
		}
		if (
			hasRealGroups &&
			!groups.some((group) =>
				indexes.every(
					(i) => i >= group.startIndex && i < group.startIndex + group.count,
				),
			)
		) {
			const gi = groups.findIndex(
				(group) =>
					firstIndex >= group.startIndex &&
					firstIndex < group.startIndex + group.count,
			);
			ctx.addIssue({
				code: "custom",
				path: gi >= 0 ? ["groups", gi] : ["groups"],
				message: "answer set must stay inside one group",
			});
		}
	}

	const reusableTypes = new Set([
		"info",
		"features",
		"match_names",
		"matching",
		"match2",
		"map",
		"summary",
		"flow",
		CLASSIFY_TYPE,
	]);

	if (hasRealGroups) {
		const firstGroup = groups[0];
		if (firstGroup) {
			if (firstGroup.startIndex !== 0) {
				ctx.addIssue({
					code: "custom",
					path: ["groups", 0, "startIndex"],
					message: "first group must start at 0",
				});
			}
			let previous = firstGroup;
			const seenIds = new Set<string>();
			for (const [gi, group] of groups.entries()) {
				if (
					gi > 0 &&
					group.startIndex !== previous.startIndex + previous.count
				) {
					ctx.addIssue({
						code: "custom",
						path: ["groups", gi, "startIndex"],
						message: "groups must be contiguous",
					});
				}
				previous = group;
				if (seenIds.has(group.id)) {
					ctx.addIssue({
						code: "custom",
						path: ["groups", gi, "id"],
						message: "duplicate group id",
					});
				}
				seenIds.add(group.id);
				if (!allowedTypes.includes(group.type)) {
					ctx.addIssue({
						code: "custom",
						path: ["groups", gi, "type"],
						message: "invalid type for skill",
					});
				}
			}
			if (
				groups.reduce((sum, group) => sum + group.count, 0) !==
				value.questions.length
			) {
				ctx.addIssue({
					code: "custom",
					path: ["groups"],
					message: "group counts must cover every question",
				});
			}
			if (value.optionBank.length > 0) {
				ctx.addIssue({
					code: "custom",
					path: ["optionBank"],
					message: "optionBank lives on groups when groups exist",
				});
			}
			if (value.type !== firstGroup.type) {
				ctx.addIssue({
					code: "custom",
					path: ["type"],
					message: "exercise type must equal first group type",
				});
			}
		}

		for (const [gi, group] of groups.entries()) {
			const groupQuestions = value.questions.slice(
				group.startIndex,
				group.startIndex + group.count,
			);
			const bankKind = libraryExerciseOptionBankKindFor(
				value.skill,
				group.type,
				groupQuestions.map((question) => question.type),
				group.optionBank,
			);
			const allowExtended = group.optionBank.length > 0;
			for (const [offset, question] of groupQuestions.entries()) {
				const absIndex = group.startIndex + offset;
				if ((question.type ?? group.type) !== group.type) {
					ctx.addIssue({
						code: "custom",
						path: ["questions", absIndex, "type"],
						message: "question type must match its group",
					});
				}
				const kind = answerKindByType[question.type ?? group.type] ?? null;
				if (kind) {
					const optsError = mcqOptionsIssue(kind, question.opts);
					if (optsError) {
						ctx.addIssue({
							code: "custom",
							path: ["questions", absIndex, "opts"],
							message: optsError,
						});
					}
					const effectiveType = question.type ?? group.type;
					const allowed =
						allowExtended && effectiveType !== CLASSIFY_TYPE
							? extendedAnswerChoices(kind)
							: effectiveAnswerChoices(kind, question.opts);
					const validChoices =
						kind === "mcq4" || kind === "mcq3"
							? effectiveAnswerChoices(kind, question.opts)
							: allowed;
					if (question.answer && !validChoices.includes(question.answer)) {
						ctx.addIssue({
							code: "custom",
							path: ["questions", absIndex, "answer"],
							message: "invalid answer choice",
						});
					}
				}
				if (
					value.status === "ready" &&
					(question.type ?? group.type) === "mcq_many"
				) {
					const opts = question.opts ?? [];
					if (opts.filter((o) => o.trim().length > 0).length < 2) {
						ctx.addIssue({
							code: "custom",
							path: ["questions", absIndex, "opts"],
							message: "mcq_many requires at least 2 options",
						});
					}
					const answerIndex = ASSIGNMENT_ANSWER_CHOICES.letter.indexOf(
						question.answer.trim() as never,
					);
					if (
						answerIndex < 0 ||
						answerIndex >= opts.length ||
						(opts[answerIndex] ?? "").trim().length === 0
					) {
						ctx.addIssue({
							code: "custom",
							path: ["questions", absIndex, "answer"],
							message:
								"mcq_many answer must be a non-empty choice A–H within opts",
						});
					}
					if (!question.answerSet) {
						ctx.addIssue({
							code: "custom",
							path: ["questions", absIndex, "answerSet"],
							message: "mcq_many requires answerSet",
						});
					}
				}
			}

			if (group.type === CLASSIFY_TYPE) {
				validateClassifyOptionBankItems(
					ctx,
					group.optionBank,
					["groups", gi, "optionBank"],
					value.status === "ready",
				);
			}
			if (!bankKind) {
				if (group.optionBank.length > 0) {
					ctx.addIssue({
						code: "custom",
						path: ["groups", gi, "optionBank"],
						message: "optionBank only applies to bankable matching types",
					});
				}
			} else if (value.status === "ready") {
				const isOptionalWordBank =
					group.optionBank.length > 0 && bankKind === "letter";
				const bankQuestions = groupQuestions
					.map((question, offset) => ({
						question,
						index: group.startIndex + offset,
					}))
					.filter(({ question }) => {
						const effective = question.type ?? group.type;
						return (
							answerKindByType[effective] === bankKind ||
							(isOptionalWordBank &&
								(effective === "summary" ||
									(value.skill === "listening" && effective === "flow")))
						);
					});
				const allowsBankReuse = bankQuestions.every(({ question }) =>
					reusableTypes.has(question.type ?? group.type),
				);
				const isClassifyGroup = group.type === CLASSIFY_TYPE;
				const maxBank = isClassifyGroup
					? CLASSIFY_COLUMN_MAX
					: LIBRARY_OPTION_BANK_MAX;
				if (
					group.optionBank.length < CLASSIFY_COLUMN_MIN ||
					group.optionBank.length > maxBank ||
					(!allowsBankReuse && group.optionBank.length < bankQuestions.length)
				) {
					ctx.addIssue({
						code: "custom",
						path: ["groups", gi, "optionBank"],
						message: allowsBankReuse
							? `bank must have ${CLASSIFY_COLUMN_MIN}–${maxBank} items`
							: `bank must have ${CLASSIFY_COLUMN_MIN}–${maxBank} items and cover every bankable question`,
					});
				}
				const labels = isClassifyGroup
					? ASSIGNMENT_ANSWER_CHOICES.letter
					: extendedAnswerChoices(bankKind);
				for (const { question, index } of bankQuestions) {
					if (!question.answer.trim()) continue;
					const labelIndex = labels.indexOf(question.answer as never);
					if (labelIndex < 0 || labelIndex >= group.optionBank.length) {
						ctx.addIssue({
							code: "custom",
							path: ["questions", index, "answer"],
							message: "answer must be a label inside the option bank",
						});
					}
					if (
						(question.type ?? group.type) === CLASSIFY_TYPE &&
						question.alts.trim()
					) {
						const altsError = validateClassifyAlts(
							question.answer,
							question.alts,
							group.optionBank.length,
						);
						if (altsError) {
							ctx.addIssue({
								code: "custom",
								path: ["questions", index, "alts"],
								message: altsError,
							});
						}
					}
				}
			}
		}
		return;
	}

	for (const [index, question] of value.questions.entries()) {
		if (value.type === CLASSIFY_TYPE) {
			if (question.type && question.type !== CLASSIFY_TYPE) {
				ctx.addIssue({
					code: "custom",
					path: ["questions", index, "type"],
					message: "classify exercises cannot mix with other question types",
				});
			}
		} else if (question.type === CLASSIFY_TYPE) {
			ctx.addIssue({
				code: "custom",
				path: ["questions", index, "type"],
				message: "classify questions require exercise type classify",
			});
		}
	}
	if (value.type === CLASSIFY_TYPE) {
		validateClassifyOptionBankItems(
			ctx,
			value.optionBank,
			["optionBank"],
			value.status === "ready",
		);
	}
	validateQuestionChoices(
		ctx,
		value.questions,
		value.type,
		value.optionBank.length > 0,
	);
	if (value.status === "ready") {
		for (const [index, question] of value.questions.entries()) {
			if ((question.type ?? value.type) !== "mcq_many") continue;
			const opts = question.opts ?? [];
			if (opts.filter((o) => o.trim().length > 0).length < 2) {
				ctx.addIssue({
					code: "custom",
					path: ["questions", index, "opts"],
					message: "mcq_many requires at least 2 options",
				});
			}
			const answerIndex = ASSIGNMENT_ANSWER_CHOICES.letter.indexOf(
				question.answer.trim() as never,
			);
			if (
				answerIndex < 0 ||
				answerIndex >= opts.length ||
				(opts[answerIndex] ?? "").trim().length === 0
			) {
				ctx.addIssue({
					code: "custom",
					path: ["questions", index, "answer"],
					message: "mcq_many answer must be a non-empty choice A–H within opts",
				});
			}
			if (!question.answerSet) {
				ctx.addIssue({
					code: "custom",
					path: ["questions", index, "answerSet"],
					message: "mcq_many requires answerSet",
				});
			}
		}
	}
	const bankKind = libraryExerciseOptionBankKindFor(
		value.skill,
		value.type,
		value.questions.map((question) => question.type),
		value.optionBank,
	);
	if (!bankKind) {
		if (value.optionBank.length > 0)
			ctx.addIssue({
				code: "custom",
				path: ["optionBank"],
				message: "optionBank only applies to bankable matching types",
			});
	} else if (value.status === "ready") {
		const isOptionalWordBank =
			value.optionBank.length > 0 && bankKind === "letter";
		const bankQuestions = value.questions
			.map((question, index) => ({ question, index }))
			.filter(({ question }) => {
				const effective = question.type ?? value.type;
				return (
					answerKindByType[effective] === bankKind ||
					(isOptionalWordBank &&
						(effective === "summary" ||
							(value.skill === "listening" && effective === "flow")))
				);
			});
		const allowsBankReuse = bankQuestions.every(({ question }) =>
			reusableTypes.has(question.type ?? value.type),
		);
		const isClassifyExercise = value.type === CLASSIFY_TYPE;
		const maxBank = isClassifyExercise
			? CLASSIFY_COLUMN_MAX
			: LIBRARY_OPTION_BANK_MAX;
		if (
			value.optionBank.length < CLASSIFY_COLUMN_MIN ||
			value.optionBank.length > maxBank ||
			(!allowsBankReuse && value.optionBank.length < bankQuestions.length)
		)
			ctx.addIssue({
				code: "custom",
				path: ["optionBank"],
				message: allowsBankReuse
					? `bank must have ${CLASSIFY_COLUMN_MIN}–${maxBank} items`
					: `bank must have ${CLASSIFY_COLUMN_MIN}–${maxBank} items and cover every bankable question`,
			});
		const labels = isClassifyExercise
			? ASSIGNMENT_ANSWER_CHOICES.letter
			: extendedAnswerChoices(bankKind);
		for (const { question, index } of bankQuestions) {
			if (!question.answer.trim()) continue;
			const labelIndex = labels.indexOf(question.answer as never);
			if (labelIndex < 0 || labelIndex >= value.optionBank.length)
				ctx.addIssue({
					code: "custom",
					path: ["questions", index, "answer"],
					message: "answer must be a label inside the option bank",
				});
			if (
				(question.type ?? value.type) === CLASSIFY_TYPE &&
				question.alts.trim()
			) {
				const altsError = validateClassifyAlts(
					question.answer,
					question.alts,
					value.optionBank.length,
				);
				if (altsError) {
					ctx.addIssue({
						code: "custom",
						path: ["questions", index, "alts"],
						message: altsError,
					});
				}
			}
		}
	}
}

export const EXERCISE_IMAGE_CUSTOM_PROMPT_MAX_LENGTH = 600;

export const EXERCISE_IMAGE_ERROR_CODES = {
	EXERCISE_NOT_FOUND: "EXERCISE_NOT_FOUND",
	NOT_SUPPORTED: "EXERCISE_IMAGE_NOT_SUPPORTED",
	STORAGE_DISABLED: "EXERCISE_IMAGE_STORAGE_DISABLED",
	INVALID_IMAGE: "EXERCISE_INVALID_IMAGE",
	IMAGE_TOO_LARGE: "EXERCISE_IMAGE_TOO_LARGE",
	UNSUPPORTED_IMAGE_TYPE: "EXERCISE_UNSUPPORTED_IMAGE_TYPE",
	IMAGE_CHANGED: "EXERCISE_IMAGE_CHANGED",
	IMAGE_ALREADY_EXISTS: "EXERCISE_IMAGE_ALREADY_EXISTS",
	GEN_DISABLED: "EXERCISE_IMAGE_GEN_DISABLED",
	GEN_RATE_LIMITED: "EXERCISE_IMAGE_GEN_RATE_LIMITED",
	GEN_CONTENT_BLOCKED: "EXERCISE_IMAGE_GEN_CONTENT_BLOCKED",
	GEN_TIMEOUT: "EXERCISE_IMAGE_GEN_TIMEOUT",
	GEN_FAILED: "EXERCISE_IMAGE_GEN_FAILED",
} as const;
export type ExerciseImageErrorCode =
	(typeof EXERCISE_IMAGE_ERROR_CODES)[keyof typeof EXERCISE_IMAGE_ERROR_CODES];

export function isReadingExerciseIllustrationEligible(input: {
	skill: string;
	type?: string | null;
	questions?: ReadonlyArray<{ type?: string | null; pin?: unknown }>;
	groups?: ReadonlyArray<{ type?: string | null }>;
}): boolean {
	if (input.skill.trim() !== "reading") return false;
	const exerciseType = input.type?.trim() ?? "";
	if (exerciseType && isImageBasedType("reading", exerciseType)) {
		return false;
	}
	if (
		input.questions?.some((question) => {
			const questionType = question.type?.trim() ?? "";
			return (
				(questionType !== "" && isImageBasedType("reading", questionType)) ||
				(question.pin !== null && question.pin !== undefined)
			);
		})
	) {
		return false;
	}
	if (
		input.groups?.some((group) => {
			const groupType = group.type?.trim() ?? "";
			return groupType !== "" && isImageBasedType("reading", groupType);
		})
	) {
		return false;
	}
	return true;
}

export const libraryExerciseImagePatchSchema = z
	.object({
		imageUrl: z
			.string()
			.trim()
			.max(ASSIGNMENT_IMAGE_URL_MAX_LENGTH)
			.refine((value) => value === "" || isAssignmentImageUrl(value), {
				message:
					"imageUrl must be empty, an https URL, /public/library-images/..., or /study-pack-images/...",
			}),
	})
	.strict();
export type LibraryExerciseImagePatchInput = z.infer<
	typeof libraryExerciseImagePatchSchema
>;

export const libraryExerciseImageGenerateSchema = z
	.object({
		prompt: z
			.string()
			.trim()
			.max(EXERCISE_IMAGE_CUSTOM_PROMPT_MAX_LENGTH)
			.optional(),
		force: z.boolean().default(false),
	})
	.strict();
export type LibraryExerciseImageGenerateInput = z.infer<
	typeof libraryExerciseImageGenerateSchema
>;

export const EXERCISE_AUDIO_ERROR_CODES = {
	EXERCISE_NOT_FOUND: "EXERCISE_NOT_FOUND",
	EXERCISE_AUDIO_REQUIRED: "EXERCISE_AUDIO_REQUIRED",
	EXERCISE_AUDIO_NOT_SUPPORTED: "EXERCISE_AUDIO_NOT_SUPPORTED",
	EXERCISE_AUDIO_READY_LOCKED: "EXERCISE_AUDIO_READY_LOCKED",
	EXERCISE_CHANGED: "EXERCISE_CHANGED",
	SKILL_IMMUTABLE: "SKILL_IMMUTABLE",
	AUDIO_CHANGED: "AUDIO_CHANGED",
	INVALID_AUDIO: "INVALID_AUDIO",
	AUDIO_TOO_LARGE: "AUDIO_TOO_LARGE",
	UNSUPPORTED_AUDIO_TYPE: "UNSUPPORTED_AUDIO_TYPE",
	LIBRARY_AUDIO_DISABLED: "LIBRARY_AUDIO_DISABLED",
} as const;
export type ExerciseAudioErrorCode =
	(typeof EXERCISE_AUDIO_ERROR_CODES)[keyof typeof EXERCISE_AUDIO_ERROR_CODES];

export const libraryExerciseCreateSchema = z
	.object({
		...libraryExerciseCoreFields,
		imageUrl: z
			.string()
			.trim()
			.max(ASSIGNMENT_IMAGE_URL_MAX_LENGTH)
			.default(""),
		groups: z
			.array(libraryQuestionGroupSchema)
			.max(LIBRARY_GROUP_MAX)
			.default([]),
		sourceUrl: z
			.string()
			.trim()
			.max(STUDY_PACK_SOURCE_URL_MAX_LENGTH)
			.nullable()
			.optional()
			.default(null),
		sourceChecksum: z
			.string()
			.trim()
			.max(STUDY_PACK_SOURCE_CHECKSUM_MAX_LENGTH)
			.nullable()
			.optional()
			.default(null),
		contentVersion: z
			.number()
			.int()
			.min(1)
			.max(STUDY_PACK_CONTENT_VERSION_MAX)
			.default(1),
	})
	.strict()
	.superRefine((value, ctx) =>
		validateLibraryExercise(value, ctx, {
			requireAudioUrlForListeningReady: true,
		}),
	);
export type LibraryExerciseCreateInput = z.infer<
	typeof libraryExerciseCreateSchema
>;

export const libraryExerciseUpdateSchema = z
	.object({
		...libraryExerciseCoreFields,
		imageUrl: z.string().trim().max(ASSIGNMENT_IMAGE_URL_MAX_LENGTH).optional(),
		groups: z
			.array(libraryQuestionGroupSchema)
			.max(LIBRARY_GROUP_MAX)
			.optional(),
		sourceUrl: z
			.string()
			.trim()
			.max(STUDY_PACK_SOURCE_URL_MAX_LENGTH)
			.nullable()
			.optional(),
		sourceChecksum: z
			.string()
			.trim()
			.max(STUDY_PACK_SOURCE_CHECKSUM_MAX_LENGTH)
			.nullable()
			.optional(),
		contentVersion: z
			.number()
			.int()
			.min(1)
			.max(STUDY_PACK_CONTENT_VERSION_MAX)
			.optional(),
	})
	.strict()
	.superRefine((value, ctx) =>
		validateLibraryExercise(value, ctx, {
			requireAudioUrlForListeningReady: false,
		}),
	);
export type LibraryExerciseUpdateInput = z.infer<
	typeof libraryExerciseUpdateSchema
>;

export const EXERCISE_STATUS_ERROR_CODES = {
	EXERCISE_NOT_FOUND: EXERCISE_AUDIO_ERROR_CODES.EXERCISE_NOT_FOUND,
	EXERCISE_NOT_READY: "EXERCISE_NOT_READY",
	EXERCISE_AUDIO_REQUIRED: EXERCISE_AUDIO_ERROR_CODES.EXERCISE_AUDIO_REQUIRED,
	EXERCISE_REFERENCED_BY_PACK: "EXERCISE_REFERENCED_BY_PACK",
	EXERCISE_CHANGED: EXERCISE_AUDIO_ERROR_CODES.EXERCISE_CHANGED,
} as const;
export type ExerciseStatusErrorCode =
	(typeof EXERCISE_STATUS_ERROR_CODES)[keyof typeof EXERCISE_STATUS_ERROR_CODES];

export const libraryExerciseStatusPatchSchema = z
	.object({
		status: z.enum(["draft", "ready"]),
	})
	.strict();
export type LibraryExerciseStatusPatchInput = z.infer<
	typeof libraryExerciseStatusPatchSchema
>;

export const assignStudyPackSchema = z
	.object({
		packId: z.string().trim().min(1).max(100),
		startDate: z
			.string()
			.regex(STUDY_PACK_DATE_REGEX)
			.refine((value) => {
				if (!STUDY_PACK_DATE_REGEX.test(value)) return false;
				const date = new Date(`${value}T00:00:00Z`);
				return (
					!Number.isNaN(date.getTime()) &&
					date.toISOString().slice(0, 10) === value
				);
			}, "invalid startDate")
			.optional(),
		releaseTime: z.string().regex(STUDY_PACK_TIME_REGEX).default("06:00"),
		dueTime: z.string().regex(STUDY_PACK_TIME_REGEX).default("17:00"),
		/** Tên hiển thị tuỳ biến theo lớp (lưu vào `class_study_pack.title`, bỏ trống dùng `study_pack.title`). */
		title: z.string().trim().min(1).max(200).optional(),
	})
	.strict()
	.superRefine((value, ctx) => {
		if (value.dueTime <= value.releaseTime) {
			ctx.addIssue({
				code: "custom",
				path: ["dueTime"],
				message: "dueTime must be greater than releaseTime",
			});
		}
	});
export type AssignStudyPackInput = z.infer<typeof assignStudyPackSchema>;

export interface StudyPackItemView {
	id: string;
	dayIndex: number;
	position: number;
	sourceKind: StudyPackSourceKind;
	sourceId: string;
	title: string;
	skill: StudyPackSkill | string;
	part: string;
	type: string;
	level: string;
	status: string;
	note: string;
}

export interface StudyPackSummaryView {
	id: string;
	orgId: string | null;
	scope: "org" | "system";
	title: string;
	description: string;
	level: string;
	status: "draft" | "ready";
	sourcePackId: string | null;
	dayCount: number;
	itemCount: number;
	createdAt: string;
	updatedAt: string;
	ownership?: ContentOwnership;
}

export interface StudyPackDetailView extends StudyPackSummaryView {
	items: StudyPackItemView[];
}

export interface StudyPackItemDetailView extends StudyPackItemView {
	band: string;
	source: string;
	prompt: string;
	intro: string;
	passage: string;
	transcript: string;
	audioName: string;
	hasAudio: boolean;
	youtubeId?: string;
	imageUrl: string;
	questions: AssignmentQuestion[];
	optionBank: string[];
	groups?: LibraryQuestionGroup[];
	exerciseNote: string;
}

export interface LibraryExerciseView {
	id: string;
	skill: LibraryExerciseSkill;
	part: string;
	type: string;
	title: string;
	band: string;
	level: string;
	intro: string;
	passage: string;
	audioUrl: string;
	hasAudio: boolean;
	audioName: string;
	audioSource: "none" | "r2" | "external";
	youtubeId: string | null;
	imageUrl: string;
	transcript: string;
	questions: AssignmentQuestion[];
	optionBank: string[];
	groups?: LibraryQuestionGroup[];
	sourceUrl?: string | null;
	sourceChecksum?: string | null;
	contentVersion?: number;
	note: string;
	status: "draft" | "ready";
	createdAt: string;
	updatedAt: string;
}

export interface AdminLibraryExerciseUpdateResponse {
	exercise: LibraryExerciseView;
	propagatedCount: number;
}

export interface AdminLibraryExerciseAudioResponse {
	exercise: LibraryExerciseView;
	propagatedCount: number;
}

export interface AdminLibraryExerciseImageResponse {
	exercise: LibraryExerciseView;
	propagatedCount: number;
}

export interface ClassStudyPackAssignmentView {
	assignmentId: string;
	promptId: string;
	title: string;
	skill: string;
	dayIndex: number;
	date: string;
	availableAt: string;
	dueAt: string;
	isReleased: boolean;
	targetsTotal: number;
	submittedCount: number;
	submittedLateCount: number;
	overdueCount: number;
	pendingCount: number;
}

export interface ClassStudyPackView {
	id: string;
	classId: string;
	packId: string;
	title: string;
	startDate: string;
	releaseTime: string;
	dueTime: string;
	status: "active" | "cancelled";
	createdAt: string;
	cancelledAt: string | null;
	assignments: ClassStudyPackAssignmentView[];
}

export interface ClassStudyPacksResponse {
	packs: ClassStudyPackView[];
	holidays: { date: string; name: string }[];
}

export const classStudyPackSubmissionTargetSchema = z
	.object({
		studentId: z.string(),
		studentName: z.string(),
		submittedAt: z.string().nullable(),
		isLate: z.boolean(),
		attemptId: z.string().nullable(),
		correctCount: z.number().int().min(0).nullable(),
		totalQuestions: z.number().int().min(0).nullable(),
	})
	.strict();
export type ClassStudyPackSubmissionTargetView = z.infer<
	typeof classStudyPackSubmissionTargetSchema
>;

export const classStudyPackAssignmentSubmissionsResponseSchema = z
	.object({
		assignmentId: z.string(),
		due: z.string(),
		dueAt: z.string(),
		targets: z.array(classStudyPackSubmissionTargetSchema),
	})
	.strict();
export type ClassStudyPackAssignmentSubmissionsResponse = z.infer<
	typeof classStudyPackAssignmentSubmissionsResponseSchema
>;

export interface KernelSessionMeetingRow {
	id: string;
	classId: string;
	date: string;
	joinUrl: string;
	zoomMeetingId: string | null;
	recordingPassword: string | null;
	recordingUrl: string;
	recordingStatus: RecordingStatus | string;
	recordingError: string | null;
	recordingSyncedAt: string | null;
	recordingSource?: RecordingSource | null;
	hasRecordingVideo?: boolean;
	recordingSizeBytes?: number | null;
	recordingUploadedAt?: string | null;
	recordingExpiresAt?: string | null;
	recordingZoomTrashStatus?: RecordingZoomTrashStatus | string;
	recordingPartial?: boolean;
}

export const ZOOM_ERROR_CODES = {
	NOT_CONFIGURED: "ZOOM_NOT_CONFIGURED",
	INVALID_CONFIG: "ZOOM_INVALID_CONFIG",
	API_ERROR: "ZOOM_API_ERROR",
	RATE_LIMITED: "ZOOM_RATE_LIMITED",
} as const;

export const sessionZoomCreateResponseSchema = z.object({
	joinUrl: z.string(),
	zoomMeetingId: z.string().nullable(),
	warning: z.string().nullable().optional(),
});
export type SessionZoomCreateResponse = z.infer<
	typeof sessionZoomCreateResponseSchema
>;

export const ZOOM_MANUAL_TOPIC_MAX = 120;
export const ZOOM_MANUAL_DURATION_MIN = 15;
export const ZOOM_MANUAL_DURATION_MAX = 240;
export const ZOOM_MANUAL_DEFAULT_DURATION = 90;

export const zoomManualResetRequestSchema = z
	.object({
		topic: z
			.string()
			.refine((val) => !/[\r\n\0]/.test(val), {
				message: "Tiêu đề phòng Zoom không được chứa ký tự xuống dòng",
			})
			.trim()
			.min(1, "Tiêu đề phòng Zoom không được để trống")
			.max(
				ZOOM_MANUAL_TOPIC_MAX,
				`Tiêu đề phòng Zoom tối đa ${ZOOM_MANUAL_TOPIC_MAX} ký tự`,
			)
			.optional(),
		durMinutes: z
			.number()
			.int("Thời lượng phải là số nguyên phút")
			.min(
				ZOOM_MANUAL_DURATION_MIN,
				`Thời lượng tối thiểu ${ZOOM_MANUAL_DURATION_MIN} phút`,
			)
			.max(
				ZOOM_MANUAL_DURATION_MAX,
				`Thời lượng tối đa ${ZOOM_MANUAL_DURATION_MAX} phút`,
			)
			.optional(),
	})
	.strict();
export type ZoomManualResetRequest = z.infer<
	typeof zoomManualResetRequestSchema
>;

export const sessionZoomResetRequestSchema = z.object({}).strict();
export type SessionZoomResetRequest = z.infer<
	typeof sessionZoomResetRequestSchema
>;

export const zoomManualResetResponseSchema = z
	.object({
		joinUrl: z.string(),
		zoomMeetingId: z.string().nullable(),
		topic: z.string().nullable().optional(),
		endedMeetingsCount: z.number().int().nonnegative(),
		warning: z.string().nullable(),
		warnings: z.array(z.string()).optional(),
		scopeMissing: z.boolean().optional(),
		/** Phòng đang chạy được để yên vì người gọi không được phép đóng. */
		outOfScopeLiveCount: z.number().int().positive().optional(),
	})
	.strict();
export type ZoomManualResetResponse = z.infer<
	typeof zoomManualResetResponseSchema
>;

export const classZoomBulkCreateResponseSchema = z.object({
	created: z.number().int().nonnegative(),
	skipped: z.number().int().nonnegative(),
	failed: z.number().int().nonnegative(),
	errors: z.array(
		z.object({
			date: z.string(),
			message: z.string(),
		}),
	),
});
export type ClassZoomBulkCreateResponse = z.infer<
	typeof classZoomBulkCreateResponseSchema
>;

export const sessionRecordingSyncResponseSchema = z.object({
	status: z.enum(RECORDING_STATUSES),
	recordingUrl: z.string(),
	recordingPassword: z.string().nullable().optional(),
	recordingSource: z.enum(RECORDING_SOURCES).nullable().optional(),
	hasRecordingVideo: z.boolean().optional(),
	recordingExpiresAt: z.string().nullable().optional(),
	recordingZoomTrashStatus: z.enum(RECORDING_ZOOM_TRASH_STATUSES).optional(),
	recordingPartial: z.boolean().optional(),
	syncedAt: z.string().nullable(),
	message: z.string().nullable().optional(),
});
export type SessionRecordingSyncResponse = z.infer<
	typeof sessionRecordingSyncResponseSchema
>;

export const sessionRecordingUpdateSchema = z
	.object({
		recordingUrl: z
			.string()
			.max(2000)
			.refine(
				(val) => {
					const trimmed = val.trim();
					if (!trimmed) return true;
					if (/\s/.test(trimmed)) return false;
					try {
						const parsed = new URL(trimmed);
						return parsed.protocol === "https:" && parsed.hostname.length > 0;
					} catch {
						return false;
					}
				},
				{
					message: "Link recording phải là URL https:// hợp lệ hoặc để trống",
				},
			),
	})
	.strict();
export type SessionRecordingUpdateInput = z.infer<
	typeof sessionRecordingUpdateSchema
>;

/** Phản hồi khi học viên lấy link Zoom trong khung giờ hợp lệ `[start - 30 phút, end)`. */
export const studentZoomJoinResponseSchema = z.object({
	joinUrl: z.string(),
	openAt: z.string(),
	closeAt: z.string(),
});
export type StudentZoomJoinResponse = z.infer<
	typeof studentZoomJoinResponseSchema
>;

/** Phản hồi lỗi khi học viên không được phép mở link Zoom (ngoài khung giờ, chưa có link, buổi không hoạt động...). */
export const studentZoomJoinErrorSchema = z.object({
	error: z.string(),
	code: z.string(),
	date: z.string().optional(),
	time: z.string().optional(),
	dur: z.number().int().optional(),
	openAt: z.string().optional(),
	closeAt: z.string().optional(),
});
export type StudentZoomJoinError = z.infer<typeof studentZoomJoinErrorSchema>;

export const ZOOM_ACCOUNT_LICENSE_TYPES = [
	"licensed",
	"basic",
	"on_prem",
	"unknown",
] as const;
export type ZoomAccountLicenseType =
	(typeof ZOOM_ACCOUNT_LICENSE_TYPES)[number];

export const ZOOM_ACCOUNT_ERROR_CODES = {
	DUPLICATE: "ZOOM_ACCOUNT_DUPLICATE",
	NOT_FOUND: "ZOOM_ACCOUNT_NOT_FOUND",
	IN_USE: "ZOOM_ACCOUNT_IN_USE",
	INVALID_HOST_USER: "ZOOM_ACCOUNT_INVALID_HOST_USER",
	ENCRYPTION_UNAVAILABLE: "ZOOM_ENCRYPTION_UNAVAILABLE",
} as const;

const ZOOM_EMAIL_LOCAL_REGEX =
	/^[A-Za-z0-9!#$%&'*+_~-]+(?:\.[A-Za-z0-9!#$%&'*+_~-]+)*$/;
const ZOOM_EMAIL_DOMAIN_LABEL_REGEX =
	/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const ZOOM_USER_ID_REGEX = /^[A-Za-z0-9_-]{16,64}$/;

export function isValidZoomEmail(value: string): boolean {
	if (value.length > 254) return false;
	const atIndex = value.indexOf("@");
	if (atIndex <= 0 || atIndex !== value.lastIndexOf("@")) return false;
	const local = value.slice(0, atIndex);
	const domain = value.slice(atIndex + 1);
	if (local.length > 64 || !ZOOM_EMAIL_LOCAL_REGEX.test(local)) return false;
	const labels = domain.split(".");
	if (labels.length < 2) return false;
	const tld = labels[labels.length - 1] ?? "";
	if (tld.length < 2) return false;
	return labels.every((label) => ZOOM_EMAIL_DOMAIN_LABEL_REGEX.test(label));
}

export function isValidZoomHostUser(value: string): boolean {
	const trimmed = value.trim();
	if (!trimmed) return false;
	return (
		trimmed.toLowerCase() === "me" ||
		isValidZoomEmail(trimmed) ||
		ZOOM_USER_ID_REGEX.test(trimmed)
	);
}

export function normalizeZoomHostUserInput(raw?: string | null): string {
	const trimmed = (raw ?? "").trim();
	if (!trimmed || trimmed.toLowerCase() === "me") return "me";
	return trimmed;
}

const zoomHostUserField = z
	.string()
	.trim()
	.max(254, "ZOOM_HOST_USER tối đa 254 ký tự")
	.refine(
		(val) => {
			if (val === "") return true;
			return isValidZoomHostUser(val);
		},
		{
			message:
				'Host User phải là "me", email tài khoản Zoom hoặc Zoom User ID (không dùng tên hiển thị)',
		},
	)
	.transform((val) => normalizeZoomHostUserInput(val));

export const adminZoomAccountCreateSchema = z
	.object({
		label: z
			.string()
			.trim()
			.min(1, "Vui lòng nhập tên gợi nhớ tài khoản")
			.max(100, "Tên gợi nhớ tối đa 100 ký tự"),
		accountId: z
			.string()
			.trim()
			.min(1, "Vui lòng nhập Zoom Account ID")
			.max(128, "Account ID tối đa 128 ký tự")
			.refine((val) => !/\s/.test(val), {
				message: "Account ID không được chứa khoảng trắng",
			}),
		clientId: z
			.string()
			.trim()
			.min(1, "Vui lòng nhập Zoom Client ID")
			.max(128, "Client ID tối đa 128 ký tự")
			.refine((val) => !/\s/.test(val), {
				message: "Client ID không được chứa khoảng trắng",
			}),
		clientSecret: z
			.string()
			.trim()
			.min(1, "Vui lòng nhập Zoom Client Secret")
			.max(256, "Client Secret tối đa 256 ký tự"),
		hostUser: zoomHostUserField.optional().default("me"),
		enabled: z.boolean().optional().default(true),
	})
	.strict();
export type AdminZoomAccountCreateInput = z.infer<
	typeof adminZoomAccountCreateSchema
>;

export const adminZoomAccountUpdateSchema = z
	.object({
		label: z
			.string()
			.trim()
			.min(1, "Tên gợi nhớ không được để trống")
			.max(100, "Tên gợi nhớ tối đa 100 ký tự")
			.optional(),
		accountId: z
			.string()
			.trim()
			.min(1, "Account ID không được để trống")
			.max(128, "Account ID tối đa 128 ký tự")
			.refine((val) => !/\s/.test(val), {
				message: "Account ID không được chứa khoảng trắng",
			})
			.optional(),
		clientId: z
			.string()
			.trim()
			.min(1, "Client ID không được để trống")
			.max(128, "Client ID tối đa 128 ký tự")
			.refine((val) => !/\s/.test(val), {
				message: "Client ID không được chứa khoảng trắng",
			})
			.optional(),
		clientSecret: z
			.string()
			.trim()
			.max(256, "Client Secret tối đa 256 ký tự")
			.optional(),
		hostUser: zoomHostUserField.optional(),
		enabled: z.boolean().optional(),
		clearCooldown: z.boolean().optional(),
	})
	.strict();
export type AdminZoomAccountUpdateInput = z.infer<
	typeof adminZoomAccountUpdateSchema
>;

export const adminZoomAccountViewSchema = z
	.object({
		id: z.string(),
		label: z.string(),
		accountId: z.string(),
		clientId: z.string(),
		clientSecretHint: z.string(),
		hostUser: z.string(),
		enabled: z.boolean(),
		cooldownUntil: z.string().nullable(),
		lastError: z.string().nullable(),
		lastErrorCode: z.string().nullable(),
		lastErrorAt: z.string().nullable(),
		lastUsedAt: z.string().nullable(),
		lastVerifiedAt: z.string().nullable(),
		zoomLicenseType: z.enum(ZOOM_ACCOUNT_LICENSE_TYPES).nullable(),
		upcomingMeetingCount: z.number().int().nonnegative(),
		pendingRecordingCount: z.number().int().nonnegative(),
		createdAt: z.string(),
		updatedAt: z.string(),
	})
	.strict();
export type AdminZoomAccountView = z.infer<typeof adminZoomAccountViewSchema>;

/** Một giáo viên trên trang "Giao diện giáo viên" của khu quản trị. */
export const adminTeacherUiRowSchema = z
	.object({
		userId: z.string(),
		name: z.string(),
		email: z.string(),
		/** Chế độ giáo viên thật sự thấy, không phải giá trị đang lưu. */
		mode: z.enum(TEACHER_UI_MODES),
		/** Giáo viên đứng lớp luôn dùng giao diện gọn, công tắc không áp dụng. */
		locked: z.boolean(),
		updatedAt: z.string().nullable(),
	})
	.strict();
export type AdminTeacherUiRow = z.infer<typeof adminTeacherUiRowSchema>;

export const adminTeacherUiListResponseSchema = z
	.object({ teachers: z.array(adminTeacherUiRowSchema) })
	.strict();
export type AdminTeacherUiListResponse = z.infer<
	typeof adminTeacherUiListResponseSchema
>;

export const adminTeacherUiUpdateSchema = z
	.object({ mode: z.enum(TEACHER_UI_MODES) })
	.strict();
export type AdminTeacherUiUpdateInput = z.infer<
	typeof adminTeacherUiUpdateSchema
>;

export const ZOOM_POOL_MODES = [
	"pool",
	"env_fallback",
	"unconfigured",
] as const;
export type ZoomPoolMode = (typeof ZOOM_POOL_MODES)[number];

export const adminZoomAccountListResponseSchema = z
	.object({
		mode: z.enum(ZOOM_POOL_MODES),
		envFallbackConfigured: z.boolean(),
		accounts: z.array(adminZoomAccountViewSchema),
	})
	.strict();
export type AdminZoomAccountListResponse = z.infer<
	typeof adminZoomAccountListResponseSchema
>;

export const adminZoomAccountTestResponseSchema = z
	.object({
		ok: z.boolean(),
		oauthOk: z.boolean(),
		userCheckStatus: z.enum(["verified", "scope_missing", "failed"]),
		zoomLicenseType: z.enum(ZOOM_ACCOUNT_LICENSE_TYPES).nullable(),
		hostEmail: z.string().nullable().optional(),
		warning: z.string().nullable().optional(),
		error: z.string().nullable().optional(),
		account: adminZoomAccountViewSchema,
	})
	.strict();
export type AdminZoomAccountTestResponse = z.infer<
	typeof adminZoomAccountTestResponseSchema
>;

// ─── Quick Dictionary Lookup (LMS-FB-24 / STORY-3.2b) ───────────────────────

export const DICTIONARY_WORD_MAX = 64;

const DICTIONARY_NORMALIZED_WORD_RE = /^[a-z]+(?:['-][a-z]+)*$/;

export const DICTIONARY_ERROR_CODES = {
	INVALID_WORD: "INVALID_WORD",
	RATE_LIMITED: "DICTIONARY_RATE_LIMITED",
	UPSTREAM_UNAVAILABLE: "DICTIONARY_UPSTREAM_UNAVAILABLE",
	AUDIO_NOT_FOUND: "DICTIONARY_AUDIO_NOT_FOUND",
} as const;

export type DictionaryErrorCode =
	(typeof DICTIONARY_ERROR_CODES)[keyof typeof DICTIONARY_ERROR_CODES];

/**
 * Chuẩn hóa & kiểm tra từ tra cứu từ điển:
 * - trim, chuẩn hóa dấu nháy cong (`’`/`‘` → `'`), lowercase
 * - dài 1..64 ký tự, chỉ chữ cái ASCII cùng gạch nối / nháy đơn nội từ hợp lệ.
 */
export function normalizeDictionaryWord(raw: string): string | null {
	const cleaned = raw.trim().replace(/[’‘]/g, "'").toLowerCase();
	if (cleaned.length < 1 || cleaned.length > DICTIONARY_WORD_MAX) {
		return null;
	}
	if (!DICTIONARY_NORMALIZED_WORD_RE.test(cleaned)) {
		return null;
	}
	return cleaned;
}

export const dictionaryDefinitionSchema = z
	.object({
		definition: z.string().min(1),
		example: z.string().nullable().optional(),
	})
	.strict();
export type DictionaryDefinition = z.infer<typeof dictionaryDefinitionSchema>;

export const dictionaryMeaningSchema = z
	.object({
		partOfSpeech: z.string(),
		definitions: z.array(dictionaryDefinitionSchema),
	})
	.strict();
export type DictionaryMeaning = z.infer<typeof dictionaryMeaningSchema>;

export const dictionaryExampleSchema = z
	.object({
		en: z.string().min(1),
		vi: z.string().nullable().optional(),
	})
	.strict();
export type DictionaryExample = z.infer<typeof dictionaryExampleSchema>;

export const DICTIONARY_LOOKUP_SOURCES = [
	"vocab_library",
	"wiktionary_vi",
	"cache",
	"upstream",
	"not_found",
] as const;
export type DictionaryLookupSource = (typeof DICTIONARY_LOOKUP_SOURCES)[number];

export const dictionaryLookupResponseSchema = z
	.object({
		word: z.string().min(1).max(DICTIONARY_WORD_MAX),
		found: z.boolean(),
		source: z.enum(DICTIONARY_LOOKUP_SOURCES),
		phonetic: z.string().nullable(),
		translation: z.string().nullable(),
		meanings: z.array(dictionaryMeaningSchema),
		examples: z.array(dictionaryExampleSchema),
		audioUrl: z
			.string()
			.refine(
				(val) => val.startsWith("/api/student/"),
				"audioUrl must be a first-party student API path",
			)
			.nullable(),
	})
	.strict();
export type DictionaryLookupResponse = z.infer<
	typeof dictionaryLookupResponseSchema
>;
