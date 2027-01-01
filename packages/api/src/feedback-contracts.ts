import { z } from "zod";

export const FEEDBACK_QUESTION_TYPES = [
	"single_choice",
	"multiple_choice",
	"rating",
	"textarea",
] as const;
export type FeedbackQuestionType = (typeof FEEDBACK_QUESTION_TYPES)[number];

export const FEEDBACK_FORM_STATUSES = ["draft", "active", "archived"] as const;
export type FeedbackFormStatus = (typeof FEEDBACK_FORM_STATUSES)[number];

export const FEEDBACK_TRIGGER_TYPES = [
	"session_milestone",
	"course_end",
] as const;
export type FeedbackTriggerType = (typeof FEEDBACK_TRIGGER_TYPES)[number];

export const FEEDBACK_RULE_SCOPES = ["global", "org", "class"] as const;
export type FeedbackRuleScope = (typeof FEEDBACK_RULE_SCOPES)[number];

export const FEEDBACK_RULE_BATCH_SCOPE_TYPES = [
	"all_classes",
	"class_type",
	"specific_classes",
] as const;
export type FeedbackRuleBatchScopeType =
	(typeof FEEDBACK_RULE_BATCH_SCOPE_TYPES)[number];

export const FEEDBACK_RULE_CLASS_TYPES = ["ielts", "communication"] as const;
export type FeedbackRuleClassType = (typeof FEEDBACK_RULE_CLASS_TYPES)[number];

export const FEEDBACK_DISPATCH_SOURCES = ["auto", "manual"] as const;
export type FeedbackDispatchSource = (typeof FEEDBACK_DISPATCH_SOURCES)[number];

export const FEEDBACK_DISPATCH_STATUSES = [
	"pending",
	"submitted",
	"dismissed",
	"cancelled",
] as const;
export type FeedbackDispatchStatus =
	(typeof FEEDBACK_DISPATCH_STATUSES)[number];

export const FEEDBACK_DISMISS_SCOPES = ["permanent", "session"] as const;
export type FeedbackDismissScope = (typeof FEEDBACK_DISMISS_SCOPES)[number];

export const FEEDBACK_LIMITS = {
	TITLE_MAX: 150,
	DESCRIPTION_MAX: 2000,
	QUESTION_LABEL_MAX: 300,
	QUESTION_DESC_MAX: 200,
	OPTION_LABEL_MAX: 150,
	OPTIONS_MIN: 2,
	OPTIONS_MAX: 10,
	QUESTIONS_MIN: 1,
	QUESTIONS_MAX: 20,
	RATING_MIN: 1,
	RATING_MAX: 5,
	RATING_LABEL_MAX: 50,
	TEXTAREA_PLACEHOLDER_MAX: 150,
	TEXTAREA_MIN_MAX: 100,
	TEXTAREA_DEFAULT_MAX: 1000,
	TEXTAREA_HARD_MAX: 2000,
	MILESTONE_MIN: 1,
	MILESTONE_MAX: 200,
	MILESTONES_PER_BATCH_MAX: 10,
	RULE_BATCH_MAX_CLASSES: 50,
	MANUAL_NOTE_MAX: 200,
	MANUAL_MAX_CLASSES: 20,
	MANUAL_MAX_STUDENTS: 200,
	STUDENT_PENDING_LIMIT: 10,
	ADMIN_BODY_MAX_BYTES: 128 * 1024,
	STUDENT_BODY_MAX_BYTES: 64 * 1024,
} as const;

export const FEEDBACK_ERROR_CODES = {
	FORM_NOT_FOUND: "FEEDBACK_FORM_NOT_FOUND",
	FORM_VERSION_CONFLICT: "FEEDBACK_FORM_VERSION_CONFLICT",
	FORM_QUESTION_TYPE_LOCKED: "FEEDBACK_QUESTION_TYPE_LOCKED",
	FORM_IN_USE: "FEEDBACK_FORM_IN_USE",
	FORM_NOT_ACTIVE: "FEEDBACK_FORM_NOT_ACTIVE",
	FORM_EMPTY_QUESTIONS: "FEEDBACK_FORM_EMPTY_QUESTIONS",
	RULE_NOT_FOUND: "FEEDBACK_RULE_NOT_FOUND",
	RULE_DUPLICATE: "FEEDBACK_RULE_DUPLICATE",
	BATCH_NOT_FOUND: "FEEDBACK_BATCH_NOT_FOUND",
	ORG_NOT_FOUND: "FEEDBACK_ORG_NOT_FOUND",
	CLASS_NOT_FOUND: "FEEDBACK_CLASS_NOT_FOUND",
	ORG_SCOPE_MISMATCH: "FEEDBACK_ORG_SCOPE_MISMATCH",
	TARGET_NOT_FOUND: "FEEDBACK_TARGET_NOT_FOUND",
	TARGET_NOT_IN_CLASS: "FEEDBACK_TARGET_NOT_IN_CLASS",
	TARGET_EMPTY: "FEEDBACK_TARGET_EMPTY",
	DISPATCH_NOT_FOUND: "FEEDBACK_DISPATCH_NOT_FOUND",
	DISPATCH_ALREADY_RESOLVED: "FEEDBACK_DISPATCH_ALREADY_RESOLVED",
	FORM_VERSION_CHANGED: "FEEDBACK_FORM_VERSION_CHANGED",
	SKIP_NOT_ALLOWED: "FEEDBACK_SKIP_NOT_ALLOWED",
	INVALID_ANSWERS: "FEEDBACK_INVALID_ANSWERS",
	REQUIRED_QUESTION_MISSING: "FEEDBACK_REQUIRED_QUESTION_MISSING",
} as const;
export type FeedbackErrorCode =
	(typeof FEEDBACK_ERROR_CODES)[keyof typeof FEEDBACK_ERROR_CODES];

export function hasFeedbackControlOrBidiChars(value: string): boolean {
	return /[\p{Cc}\p{Cf}]/u.test(value);
}

export function hasDisallowedMultiLineControlChars(value: string): boolean {
	if (/\p{Cf}/u.test(value)) {
		return true;
	}
	for (let i = 0; i < value.length; i += 1) {
		const code = value.charCodeAt(i);
		if (
			code === 0x7f ||
			(code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
			(code >= 0x80 && code <= 0x9f)
		) {
			return true;
		}
	}
	return false;
}

const singleLineText = (max: number, min = 1) =>
	z
		.string()
		.trim()
		.min(min)
		.max(max)
		.refine((v) => !hasFeedbackControlOrBidiChars(v), {
			message: "Văn bản chứa ký tự điều khiển không hợp lệ.",
		});

const optionalSingleLineText = (max: number) =>
	z
		.string()
		.trim()
		.max(max)
		.refine((v) => v.length === 0 || !hasFeedbackControlOrBidiChars(v), {
			message: "Văn bản chứa ký tự điều khiển không hợp lệ.",
		});

const multiLineText = (max: number, min = 0) =>
	z
		.string()
		.trim()
		.min(min)
		.max(max)
		.refine((v) => !hasDisallowedMultiLineControlChars(v), {
			message: "Văn bản chứa ký tự điều khiển không hợp lệ.",
		});

const idSchema = z.string().trim().min(1).max(128);

export const feedbackQuestionOptionSchema = z
	.object({
		id: idSchema,
		label: singleLineText(FEEDBACK_LIMITS.OPTION_LABEL_MAX),
	})
	.strict();
export type FeedbackQuestionOption = z.infer<
	typeof feedbackQuestionOptionSchema
>;

function ensureUniqueOptions(
	options: Array<{ id: string; label: string }>,
	ctx: z.RefinementCtx,
) {
	const seenIds = new Set<string>();
	const seenLabels = new Set<string>();
	for (const [idx, opt] of options.entries()) {
		if (seenIds.has(opt.id)) {
			ctx.addIssue({
				code: "custom",
				path: ["options", idx, "id"],
				message: "ID phương án bị trùng lặp.",
			});
		}
		seenIds.add(opt.id);
		const norm = opt.label.trim().toLowerCase();
		if (seenLabels.has(norm)) {
			ctx.addIssue({
				code: "custom",
				path: ["options", idx, "label"],
				message: "Nội dung phương án bị trùng lặp.",
			});
		}
		seenLabels.add(norm);
	}
}

const baseQuestionFields = {
	id: idSchema,
	label: singleLineText(FEEDBACK_LIMITS.QUESTION_LABEL_MAX),
	description: multiLineText(FEEDBACK_LIMITS.QUESTION_DESC_MAX, 0).default(""),
	required: z.boolean().default(true),
};

export const feedbackQuestionInputSchema = z
	.discriminatedUnion("type", [
		z
			.object({
				...baseQuestionFields,
				type: z.literal("single_choice"),
				options: z
					.array(feedbackQuestionOptionSchema)
					.min(FEEDBACK_LIMITS.OPTIONS_MIN)
					.max(FEEDBACK_LIMITS.OPTIONS_MAX),
			})
			.strict(),
		z
			.object({
				...baseQuestionFields,
				type: z.literal("multiple_choice"),
				options: z
					.array(feedbackQuestionOptionSchema)
					.min(FEEDBACK_LIMITS.OPTIONS_MIN)
					.max(FEEDBACK_LIMITS.OPTIONS_MAX),
			})
			.strict(),
		z
			.object({
				...baseQuestionFields,
				type: z.literal("rating"),
				minLabel: optionalSingleLineText(
					FEEDBACK_LIMITS.RATING_LABEL_MAX,
				).default(""),
				maxLabel: optionalSingleLineText(
					FEEDBACK_LIMITS.RATING_LABEL_MAX,
				).default(""),
			})
			.strict(),
		z
			.object({
				...baseQuestionFields,
				type: z.literal("textarea"),
				placeholder: optionalSingleLineText(
					FEEDBACK_LIMITS.TEXTAREA_PLACEHOLDER_MAX,
				).default(""),
				maxLength: z
					.number()
					.int()
					.min(FEEDBACK_LIMITS.TEXTAREA_MIN_MAX)
					.max(FEEDBACK_LIMITS.TEXTAREA_HARD_MAX)
					.default(FEEDBACK_LIMITS.TEXTAREA_DEFAULT_MAX),
			})
			.strict(),
	])
	.superRefine((val, ctx) => {
		if (val.type === "single_choice" || val.type === "multiple_choice") {
			ensureUniqueOptions(val.options, ctx);
		}
	});
export type FeedbackQuestionInput = z.infer<typeof feedbackQuestionInputSchema>;

export function validateFeedbackQuestionIds(
	{ questions }: { questions: Array<{ id: string }> },
	ctx: z.RefinementCtx,
): void {
	const seen = new Set<string>();
	for (const [idx, q] of questions.entries()) {
		if (seen.has(q.id)) {
			ctx.addIssue({
				code: "custom",
				path: ["questions", idx, "id"],
				message: "ID câu hỏi bị trùng lặp.",
			});
		}
		seen.add(q.id);
	}
}

export const FEEDBACK_EMPTY_ACTIVE_FORM_MESSAGE =
	"Form cần ít nhất 1 câu hỏi hợp lệ trước khi kích hoạt.";

/*
 * Các trường và điều kiện dưới đây dùng chung cho hai bên gọi: super admin gửi
 * kèm `orgId`, còn chủ trung tâm thì không (xem `center-feedback-contracts`).
 */

export const feedbackFormCreateFields = {
	title: singleLineText(FEEDBACK_LIMITS.TITLE_MAX),
	description: multiLineText(FEEDBACK_LIMITS.DESCRIPTION_MAX, 0).default(""),
	allowSkip: z.boolean().default(true),
	status: z.enum(["draft", "active"]).default("draft"),
	questions: z
		.array(feedbackQuestionInputSchema)
		.max(FEEDBACK_LIMITS.QUESTIONS_MAX)
		.default([]),
};

export function validateFeedbackFormCreate(
	val: { status: "draft" | "active"; questions: Array<{ id: string }> },
	ctx: z.RefinementCtx,
): void {
	validateFeedbackQuestionIds(val, ctx);
	if (
		val.status === "active" &&
		val.questions.length < FEEDBACK_LIMITS.QUESTIONS_MIN
	) {
		ctx.addIssue({
			code: "custom",
			path: ["questions"],
			message: FEEDBACK_EMPTY_ACTIVE_FORM_MESSAGE,
		});
	}
}

export const adminFeedbackFormCreateSchema = z
	.object({
		orgId: idSchema.nullable().default(null),
		...feedbackFormCreateFields,
	})
	.strict()
	.superRefine(validateFeedbackFormCreate);
export type AdminFeedbackFormCreateInput = z.infer<
	typeof adminFeedbackFormCreateSchema
>;

export const feedbackFormUpdateFields = {
	expectedVersion: z.number().int().min(1),
	title: singleLineText(FEEDBACK_LIMITS.TITLE_MAX),
	description: multiLineText(FEEDBACK_LIMITS.DESCRIPTION_MAX, 0).default(""),
	allowSkip: z.boolean(),
	questions: z
		.array(feedbackQuestionInputSchema)
		.max(FEEDBACK_LIMITS.QUESTIONS_MAX),
};

export const adminFeedbackFormUpdateSchema = z
	.object({ orgId: idSchema.nullable(), ...feedbackFormUpdateFields })
	.strict()
	.superRefine(validateFeedbackQuestionIds);
export type AdminFeedbackFormUpdateInput = z.infer<
	typeof adminFeedbackFormUpdateSchema
>;

export const adminFeedbackFormStatusPatchSchema = z
	.object({
		status: z.enum(FEEDBACK_FORM_STATUSES),
	})
	.strict();
export type AdminFeedbackFormStatusPatchInput = z.infer<
	typeof adminFeedbackFormStatusPatchSchema
>;

export function buildFeedbackRuleUniquenessKey(input: {
	formId: string;
	scope: FeedbackRuleScope;
	orgId: string | null;
	classId: string | null;
	classType: FeedbackRuleClassType | null;
	triggerType: FeedbackTriggerType;
	milestoneSessionNumber: number | null;
}): string {
	return `${input.formId}:${input.scope}:${input.orgId ?? "global"}:${input.classId ?? "all"}:${input.classType ?? "all"}:${input.triggerType}:${input.milestoneSessionNumber ?? "end"}`;
}

export function validateTriggerRuleInvariants(
	val: {
		triggerType: FeedbackTriggerType;
		milestoneSessionNumber: number | null;
		scope: FeedbackRuleScope;
		orgId: string | null;
		classId: string | null;
		classType: FeedbackRuleClassType | null;
	},
	ctx: z.RefinementCtx,
): void {
	if (
		val.triggerType === "session_milestone" &&
		val.milestoneSessionNumber === null
	) {
		ctx.addIssue({
			code: "custom",
			path: ["milestoneSessionNumber"],
			message: "Cần nhập số buổi N cho rule theo mốc buổi.",
		});
	}
	if (val.triggerType === "course_end" && val.milestoneSessionNumber !== null) {
		ctx.addIssue({
			code: "custom",
			path: ["milestoneSessionNumber"],
			message: "Rule cuối khóa không được truyền milestoneSessionNumber.",
		});
	}
	if (val.scope === "global" && (val.orgId !== null || val.classId !== null)) {
		ctx.addIssue({
			code: "custom",
			path: ["scope"],
			message: "Phạm vi toàn hệ thống không được gắn orgId hay classId.",
		});
	}
	if (val.scope === "org" && (val.orgId === null || val.classId !== null)) {
		ctx.addIssue({
			code: "custom",
			path: ["orgId"],
			message: "Phạm vi tổ chức cần orgId và không được gắn classId.",
		});
	}
	if (val.scope === "class" && (val.orgId === null || val.classId === null)) {
		ctx.addIssue({
			code: "custom",
			path: ["classId"],
			message: "Phạm vi lớp học cần cả orgId và classId.",
		});
	}
	if (val.scope === "class" && val.classType !== null) {
		ctx.addIssue({
			code: "custom",
			path: ["classType"],
			message: "Rule theo lớp cụ thể không được gắn thêm classType.",
		});
	}
}

const milestoneSessionNumberSchema = z
	.number()
	.int()
	.min(FEEDBACK_LIMITS.MILESTONE_MIN)
	.max(FEEDBACK_LIMITS.MILESTONE_MAX);

export const feedbackRuleCreateFields = {
	triggerType: z.enum(FEEDBACK_TRIGGER_TYPES),
	milestoneSessionNumber: milestoneSessionNumberSchema.nullable(),
	classId: idSchema.nullable(),
	classType: z.enum(FEEDBACK_RULE_CLASS_TYPES).nullable().default(null),
	enabled: z.boolean().default(true),
};

export const adminFeedbackRuleCreateSchema = z
	.object({
		scope: z.enum(FEEDBACK_RULE_SCOPES),
		orgId: idSchema.nullable(),
		...feedbackRuleCreateFields,
	})
	.strict()
	.superRefine(validateTriggerRuleInvariants);
export type AdminFeedbackRuleCreateInput = z.infer<
	typeof adminFeedbackRuleCreateSchema
>;

export const feedbackRuleBatchCreateFields = {
	triggerType: z.enum(FEEDBACK_TRIGGER_TYPES),
	milestoneSessionNumbers: z
		.array(milestoneSessionNumberSchema)
		.max(FEEDBACK_LIMITS.MILESTONES_PER_BATCH_MAX)
		.optional(),
	scopeType: z.enum(FEEDBACK_RULE_BATCH_SCOPE_TYPES),
	classTypes: z
		.array(z.enum(FEEDBACK_RULE_CLASS_TYPES))
		.max(FEEDBACK_RULE_CLASS_TYPES.length)
		.optional(),
	classIds: z
		.array(idSchema)
		.max(FEEDBACK_LIMITS.RULE_BATCH_MAX_CLASSES)
		.optional(),
	enabled: z.boolean().default(true),
};

export function validateFeedbackRuleBatch(
	val: {
		triggerType: FeedbackTriggerType;
		milestoneSessionNumbers?: number[];
		scopeType: FeedbackRuleBatchScopeType;
		classTypes?: FeedbackRuleClassType[];
		classIds?: string[];
	},
	ctx: z.RefinementCtx,
): void {
	const milestones = val.milestoneSessionNumbers ?? [];
	if (val.triggerType === "session_milestone") {
		if (milestones.length === 0) {
			ctx.addIssue({
				code: "custom",
				path: ["milestoneSessionNumbers"],
				message: "Cần chọn ít nhất 1 mốc buổi học.",
			});
		} else if (new Set(milestones).size !== milestones.length) {
			ctx.addIssue({
				code: "custom",
				path: ["milestoneSessionNumbers"],
				message: "Các mốc buổi học không được trùng nhau.",
			});
		}
	} else if (milestones.length > 0) {
		ctx.addIssue({
			code: "custom",
			path: ["milestoneSessionNumbers"],
			message: "Rule cuối khóa không nhận milestoneSessionNumbers.",
		});
	}

	const classTypes = val.classTypes ?? [];
	const classIds = val.classIds ?? [];

	if (val.scopeType === "all_classes") {
		if (classTypes.length > 0) {
			ctx.addIssue({
				code: "custom",
				path: ["classTypes"],
				message: "Phạm vi tất cả lớp không chọn classTypes.",
			});
		}
		if (classIds.length > 0) {
			ctx.addIssue({
				code: "custom",
				path: ["classIds"],
				message: "Phạm vi tất cả lớp không chọn classIds.",
			});
		}
	} else if (val.scopeType === "class_type") {
		if (classTypes.length === 0) {
			ctx.addIssue({
				code: "custom",
				path: ["classTypes"],
				message: "Cần chọn ít nhất 1 loại lớp.",
			});
		} else if (new Set(classTypes).size !== classTypes.length) {
			ctx.addIssue({
				code: "custom",
				path: ["classTypes"],
				message: "Loại lớp không được trùng lặp.",
			});
		}
		if (classIds.length > 0) {
			ctx.addIssue({
				code: "custom",
				path: ["classIds"],
				message: "Phạm vi loại lớp không chọn classIds.",
			});
		}
	} else if (val.scopeType === "specific_classes") {
		if (classIds.length === 0) {
			ctx.addIssue({
				code: "custom",
				path: ["classIds"],
				message: "Cần chọn ít nhất 1 lớp học cụ thể.",
			});
		} else if (new Set(classIds).size !== classIds.length) {
			ctx.addIssue({
				code: "custom",
				path: ["classIds"],
				message: "Danh sách lớp không được trùng lặp.",
			});
		}
		if (classTypes.length > 0) {
			ctx.addIssue({
				code: "custom",
				path: ["classTypes"],
				message: "Phạm vi lớp cụ thể không chọn classTypes.",
			});
		}
	}
}

export const adminFeedbackRuleBatchCreateSchema = z
	.object({
		orgId: idSchema.nullable().default(null),
		...feedbackRuleBatchCreateFields,
	})
	.strict()
	.superRefine(validateFeedbackRuleBatch);
export type AdminFeedbackRuleBatchCreateInput = z.infer<
	typeof adminFeedbackRuleBatchCreateSchema
>;

export const feedbackRuleUpdateFields = {
	enabled: z.boolean().optional(),
	triggerType: z.enum(FEEDBACK_TRIGGER_TYPES).optional(),
	milestoneSessionNumber: milestoneSessionNumberSchema.nullable().optional(),
	classId: idSchema.nullable().optional(),
	classType: z.enum(FEEDBACK_RULE_CLASS_TYPES).nullable().optional(),
};

export function validateFeedbackRuleUpdate(
	val: Record<string, unknown>,
	ctx: z.RefinementCtx,
): void {
	if (Object.values(val).every((value) => value === undefined)) {
		ctx.addIssue({
			code: "custom",
			message: "Cần ít nhất một trường để cập nhật quy tắc.",
		});
	}
}

export const adminFeedbackRuleUpdateSchema = z
	.object({
		scope: z.enum(FEEDBACK_RULE_SCOPES).optional(),
		orgId: idSchema.nullable().optional(),
		...feedbackRuleUpdateFields,
	})
	.strict()
	.superRefine(validateFeedbackRuleUpdate);
export type AdminFeedbackRuleUpdateInput = z.infer<
	typeof adminFeedbackRuleUpdateSchema
>;

export const adminFeedbackManualTriggerSchema = z.discriminatedUnion(
	"targetType",
	[
		z
			.object({
				formId: idSchema,
				targetType: z.literal("class"),
				classIds: z
					.array(idSchema)
					.min(1)
					.max(FEEDBACK_LIMITS.MANUAL_MAX_CLASSES),
				note: optionalSingleLineText(FEEDBACK_LIMITS.MANUAL_NOTE_MAX).default(
					"",
				),
				dryRun: z.boolean().default(false),
			})
			.strict(),
		z
			.object({
				formId: idSchema,
				targetType: z.literal("students"),
				studentIds: z
					.array(idSchema)
					.min(1)
					.max(FEEDBACK_LIMITS.MANUAL_MAX_STUDENTS),
				classId: idSchema.nullable().optional(),
				note: optionalSingleLineText(FEEDBACK_LIMITS.MANUAL_NOTE_MAX).default(
					"",
				),
				dryRun: z.boolean().default(false),
			})
			.strict(),
	],
);
export type AdminFeedbackManualTriggerInput = z.infer<
	typeof adminFeedbackManualTriggerSchema
>;

export const studentFeedbackAnswerInputSchema = z.discriminatedUnion("type", [
	z
		.object({
			questionId: idSchema,
			type: z.literal("single_choice"),
			optionId: idSchema,
		})
		.strict(),
	z
		.object({
			questionId: idSchema,
			type: z.literal("multiple_choice"),
			optionIds: z.array(idSchema).min(1).max(FEEDBACK_LIMITS.OPTIONS_MAX),
		})
		.strict()
		.refine((v) => new Set(v.optionIds).size === v.optionIds.length, {
			message: "optionIds bị trùng.",
		}),
	z
		.object({
			questionId: idSchema,
			type: z.literal("rating"),
			rating: z
				.number()
				.int()
				.min(FEEDBACK_LIMITS.RATING_MIN)
				.max(FEEDBACK_LIMITS.RATING_MAX),
		})
		.strict(),
	z
		.object({
			questionId: idSchema,
			type: z.literal("textarea"),
			text: multiLineText(FEEDBACK_LIMITS.TEXTAREA_HARD_MAX, 1),
		})
		.strict(),
]);
export type StudentFeedbackAnswerInput = z.infer<
	typeof studentFeedbackAnswerInputSchema
>;

export const studentFeedbackSubmitSchema = z
	.object({
		formVersion: z.number().int().min(1),
		answers: z
			.array(studentFeedbackAnswerInputSchema)
			.max(FEEDBACK_LIMITS.QUESTIONS_MAX),
	})
	.strict()
	.refine(
		(v) =>
			new Set(v.answers.map((a) => a.questionId)).size === v.answers.length,
		{ message: "Mỗi câu hỏi chỉ được trả lời một lần." },
	);
export type StudentFeedbackSubmitInput = z.infer<
	typeof studentFeedbackSubmitSchema
>;

export const studentFeedbackDismissSchema = z
	.object({
		scope: z.enum(FEEDBACK_DISMISS_SCOPES).default("permanent"),
	})
	.strict();
export type StudentFeedbackDismissInput = z.infer<
	typeof studentFeedbackDismissSchema
>;

export type FeedbackQuestionView =
	| {
			id: string;
			position: number;
			type: "single_choice" | "multiple_choice";
			label: string;
			description: string;
			required: boolean;
			options: FeedbackQuestionOption[];
	  }
	| {
			id: string;
			position: number;
			type: "rating";
			label: string;
			description: string;
			required: boolean;
			minLabel: string;
			maxLabel: string;
			ratingMin: number;
			ratingMax: number;
	  }
	| {
			id: string;
			position: number;
			type: "textarea";
			label: string;
			description: string;
			required: boolean;
			placeholder: string;
			maxLength: number;
	  };

export interface FeedbackFormSnapshot {
	id: string;
	version: number;
	title: string;
	description: string;
	allowSkip: boolean;
	questions: FeedbackQuestionView[];
}

export interface AdminFeedbackFormListItem {
	id: string;
	orgId: string | null;
	orgName: string | null;
	title: string;
	description: string;
	status: FeedbackFormStatus;
	allowSkip: boolean;
	version: number;
	questionCount: number;
	activeRuleCount: number;
	pendingDispatchCount: number;
	submittedCount: number;
	dismissedCount: number;
	cancelledCount: number;
	totalDispatches: number;
	responseCount: number;
	responseRate: number;
	createdByEmail: string;
	updatedByEmail: string;
	createdAt: string;
	updatedAt: string;
}

export interface AdminFeedbackFormDetail extends AdminFeedbackFormListItem {
	questions: FeedbackQuestionView[];
}

export interface AdminFeedbackRuleView {
	id: string;
	formId: string;
	formTitle?: string;
	formStatus?: FeedbackFormStatus;
	triggerType: FeedbackTriggerType;
	milestoneSessionNumber: number | null;
	scope: FeedbackRuleScope;
	orgId: string | null;
	orgName: string | null;
	classId: string | null;
	className: string | null;
	classType: FeedbackRuleClassType | null;
	uniquenessKey: string;
	enabled: boolean;
	effectiveFrom: string;
	triggeredCount: number;
	createdByEmail: string;
	createdAt: string;
	updatedAt: string;
}

export interface AdminFeedbackRuleBatchCreateResponse {
	rules: AdminFeedbackRuleView[];
	createdCount: number;
	skippedDuplicateCount: number;
}

export interface AdminFeedbackBatchView {
	id: string;
	formId: string;
	formTitle: string;
	orgId: string | null;
	orgName: string | null;
	targetType: "class" | "students";
	classId: string | null;
	className: string | null;
	targetClassIds: string[];
	targetClasses: Array<{ id: string; name: string; orgName: string }>;
	note: string;
	targetedCount: number;
	createdCount: number;
	skippedExistingCount: number;
	pendingCount: number;
	submittedCount: number;
	dismissedCount: number;
	cancelledCount: number;
	totalDispatches: number;
	triggeredByEmail: string;
	createdAt: string;
}

export interface AdminFeedbackManualDryRunPreview {
	targetedCount: number;
	uniqueStudentCount: number;
	netNewCount: number;
	skippedExistingCount: number;
}

export interface AdminFeedbackDispatchView {
	id: string;
	orgId: string;
	orgName: string;
	formId: string;
	formTitle: string;
	studentId: string;
	studentName: string;
	studentEmail: string;
	classId: string | null;
	className: string | null;
	source: FeedbackDispatchSource;
	triggerRuleId: string | null;
	manualBatchId: string | null;
	triggerContext: {
		triggerType?: FeedbackTriggerType;
		milestoneSessionNumber?: number;
		className?: string;
		orgName?: string;
	};
	status: FeedbackDispatchStatus;
	createdAt: string;
	submittedAt: string | null;
	dismissedAt: string | null;
	cancelledAt: string | null;
}

export interface AdminFeedbackSummaryOptionStat {
	id: string;
	label: string;
	count: number;
	percentage: number;
	isArchivedOption: boolean;
}

export interface AdminFeedbackSummaryTextareaEntry {
	responseId: string;
	studentId: string;
	studentName: string;
	studentEmail: string;
	orgId: string;
	orgName: string;
	classId: string | null;
	className: string | null;
	source: FeedbackDispatchSource;
	text: string;
	submittedAt: string;
}

export type AdminFeedbackSummaryQuestion =
	| {
			questionId: string;
			type: "single_choice" | "multiple_choice";
			label: string;
			position: number;
			isArchivedQuestion: boolean;
			answeredCount: number;
			options: AdminFeedbackSummaryOptionStat[];
	  }
	| {
			questionId: string;
			type: "rating";
			label: string;
			position: number;
			isArchivedQuestion: boolean;
			answeredCount: number;
			averageRating: number | null;
			distribution: Array<{
				rating: number;
				count: number;
				percentage: number;
			}>;
	  }
	| {
			questionId: string;
			type: "textarea";
			label: string;
			position: number;
			isArchivedQuestion: boolean;
			answeredCount: number;
			entries: AdminFeedbackSummaryTextareaEntry[];
	  };

export interface AdminFeedbackSummaryResponse {
	formId: string;
	formTitle: string;
	totalDispatches: number;
	pendingCount: number;
	submittedCount: number;
	dismissedCount: number;
	cancelledCount: number;
	responseRate: number;
	questions: AdminFeedbackSummaryQuestion[];
}

export interface AdminFeedbackResponseListItem {
	id: string;
	dispatchId: string;
	orgId: string;
	orgName: string;
	formId: string;
	formVersion: number;
	studentId: string;
	studentName: string;
	studentEmail: string;
	classId: string | null;
	className: string | null;
	source: FeedbackDispatchSource;
	submittedAt: string;
	formSnapshot: FeedbackFormSnapshot;
	answers: StudentFeedbackAnswerInput[];
}

export interface AdminFeedbackTargetOrgItem {
	id: string;
	name: string;
	activeClassCount: number;
	activeStudentCount: number;
}

export interface AdminFeedbackTargetClassItem {
	id: string;
	orgId: string;
	orgName: string;
	name: string;
	level: string;
	type: FeedbackRuleClassType;
	status: string;
	schedulingMode: string;
	sessionsTotal: number;
	activeStudentCount: number;
}

export interface AdminFeedbackTargetStudentItem {
	id: string;
	orgId: string;
	orgName: string;
	name: string;
	email: string;
	phone: string;
	activeClasses: Array<{ id: string; name: string }>;
}

export type StudentFeedbackQuestionView = FeedbackQuestionView;

export interface StudentFeedbackPendingItem {
	dispatchId: string;
	source: FeedbackDispatchSource;
	orgId: string;
	orgName: string;
	classId: string | null;
	className: string | null;
	triggerContext: {
		triggerType?: FeedbackTriggerType;
		milestoneSessionNumber?: number;
		className?: string;
		orgName?: string;
	};
	createdAt: string;
	form: FeedbackFormSnapshot;
}

export interface StudentFeedbackPendingResponse {
	orgId: string;
	orgName: string;
	sessionKey: string | null;
	/** Khảo sát chưa bị đóng trong phiên này: cổng học viên tự bật popup. */
	items: StudentFeedbackPendingItem[];
	/**
	 * Khảo sát chưa nộp mà học viên đã đóng trong phiên này: không tự bật popup,
	 * chỉ mở lại từ thẻ nhắc ở trang tổng quan. Worker cũ không trả trường này.
	 */
	deferredItems?: StudentFeedbackPendingItem[];
}

export interface StudentFeedbackSubmitResponse {
	submitted: true;
	dispatchId: string;
	responseId: string;
	submittedAt: string;
}

export interface StudentFeedbackDismissResponse {
	ok: true;
	dispatchId: string;
	scope: FeedbackDismissScope;
	status: "pending" | "dismissed";
}
