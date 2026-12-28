import { z } from "zod";
import {
	type FeedbackFormStatus,
	feedbackFormCreateFields,
	feedbackFormUpdateFields,
	feedbackRuleBatchCreateFields,
	feedbackRuleCreateFields,
	feedbackRuleUpdateFields,
	validateFeedbackFormCreate,
	validateFeedbackQuestionIds,
	validateFeedbackRuleBatch,
	validateFeedbackRuleUpdate,
	validateTriggerRuleInvariants,
} from "./feedback-contracts";

/*
 * Khảo sát học viên của một trung tâm, tại `/api/center-feedback`.
 *
 * Máy chủ lấy trung tâm từ phiên đăng nhập. Body có `orgId` bị từ chối (400);
 * `orgId` trong query bị bỏ qua. Mã lỗi dùng chung `FEEDBACK_ERROR_CODES`.
 *
 * Đường dẫn và phản hồi giống `/api/admin/feedback`, trừ các điểm sau:
 *
 * | Route                                | Khác biệt                              |
 * | ------------------------------------ | -------------------------------------- |
 * | POST /forms                          | body `CenterFeedbackFormCreateInput`   |
 * | PUT /forms/:formId                   | body `CenterFeedbackFormUpdateInput`   |
 * | POST /forms/:formId/rules            | body `CenterFeedbackRuleCreateInput`   |
 * | POST /forms/:formId/rules/batch      | body `CenterFeedbackRuleBatchInput`    |
 * | PATCH /rules/:ruleId                 | body `CenterFeedbackRuleUpdateInput`   |
 * | GET /targets/orgs                    | không có                               |
 * | GET /platform-forms                  | mới, `CenterPlatformFormListResponse`  |
 * | POST /platform-forms/:formId/copy    | mới, 201 `{ form: AdminFeedbackFormDetail }` |
 */

export const centerFeedbackFormCreateSchema = z
	.object(feedbackFormCreateFields)
	.strict()
	.superRefine(validateFeedbackFormCreate);
export type CenterFeedbackFormCreateInput = z.input<
	typeof centerFeedbackFormCreateSchema
>;

export const centerFeedbackFormUpdateSchema = z
	.object(feedbackFormUpdateFields)
	.strict()
	.superRefine(validateFeedbackQuestionIds);
export type CenterFeedbackFormUpdateInput = z.input<
	typeof centerFeedbackFormUpdateSchema
>;

/** `org` là mọi lớp của trung tâm. Phạm vi toàn hệ thống không gửi được. */
export const CENTER_FEEDBACK_RULE_SCOPES = ["org", "class"] as const;
export type CenterFeedbackRuleScope =
	(typeof CENTER_FEEDBACK_RULE_SCOPES)[number];

export const centerFeedbackRuleCreateSchema = z
	.object({
		scope: z.enum(CENTER_FEEDBACK_RULE_SCOPES),
		...feedbackRuleCreateFields,
	})
	.strict()
	.superRefine((val, ctx) =>
		// Trung tâm luôn có, do máy chủ điền; ở đây chỉ kiểm các trường còn lại.
		validateTriggerRuleInvariants({ ...val, orgId: "session" }, ctx),
	);
export type CenterFeedbackRuleCreateInput = z.input<
	typeof centerFeedbackRuleCreateSchema
>;

export const centerFeedbackRuleBatchCreateSchema = z
	.object(feedbackRuleBatchCreateFields)
	.strict()
	.superRefine(validateFeedbackRuleBatch);
export type CenterFeedbackRuleBatchInput = z.input<
	typeof centerFeedbackRuleBatchCreateSchema
>;

export const centerFeedbackRuleUpdateSchema = z
	.object({
		scope: z.enum(CENTER_FEEDBACK_RULE_SCOPES).optional(),
		...feedbackRuleUpdateFields,
	})
	.strict()
	.superRefine(validateFeedbackRuleUpdate);
export type CenterFeedbackRuleUpdateInput = z.input<
	typeof centerFeedbackRuleUpdateSchema
>;

/**
 * Biểu mẫu dùng chung của nền tảng. Trung tâm không sửa và không gửi được, chỉ
 * sao chép về thành biểu mẫu nháp của mình.
 */
export interface CenterPlatformFormItem {
	id: string;
	title: string;
	description: string;
	/** Biểu mẫu nháp của nền tảng không có trong danh sách. */
	status: Exclude<FeedbackFormStatus, "draft">;
	questionCount: number;
	updatedAt: string;
	/**
	 * Lượt gửi cho học viên của chính trung tâm này. Lớn hơn 0 thì xem được kết
	 * quả cũ qua `/forms/:formId/summary` và `/forms/:formId/responses`.
	 */
	dispatchCount: number;
	submittedCount: number;
}

export interface CenterPlatformFormListResponse {
	items: CenterPlatformFormItem[];
}
