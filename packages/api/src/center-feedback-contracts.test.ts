import { describe, expect, test } from "vitest";
import {
	centerFeedbackFormCreateSchema,
	centerFeedbackFormUpdateSchema,
	centerFeedbackRuleBatchCreateSchema,
	centerFeedbackRuleCreateSchema,
	centerFeedbackRuleUpdateSchema,
} from "./center-feedback-contracts";
import { FEEDBACK_EMPTY_ACTIVE_FORM_MESSAGE } from "./feedback-contracts";

const QUESTION = {
	id: "q-1",
	type: "rating",
	label: "Đánh giá buổi học",
} as const;

const VALID = [
	["form create", centerFeedbackFormCreateSchema, { title: "Khảo sát" }],
	[
		"form update",
		centerFeedbackFormUpdateSchema,
		{
			expectedVersion: 1,
			title: "Khảo sát",
			allowSkip: true,
			questions: [QUESTION],
		},
	],
	[
		"rule create",
		centerFeedbackRuleCreateSchema,
		{
			scope: "class",
			triggerType: "course_end",
			milestoneSessionNumber: null,
			classId: "class-1",
		},
	],
	[
		"rule batch",
		centerFeedbackRuleBatchCreateSchema,
		{ triggerType: "course_end", scopeType: "all_classes" },
	],
	["rule update", centerFeedbackRuleUpdateSchema, { enabled: false }],
] as const;

describe("center feedback requests", () => {
	test.each(VALID)("%s works without a center id", (_name, schema, body) => {
		expect(schema.safeParse(body).success).toBe(true);
	});

	test.each(VALID)("%s refuses any center id", (_name, schema, body) => {
		for (const orgId of ["org-b", null]) {
			expect(schema.safeParse({ ...body, orgId }).success).toBe(false);
		}
	});

	test("the platform-wide scope cannot be asked for", () => {
		const rule = {
			triggerType: "course_end",
			milestoneSessionNumber: null,
			classId: null,
		};
		expect(
			centerFeedbackRuleCreateSchema.safeParse({ ...rule, scope: "org" })
				.success,
		).toBe(true);
		expect(
			centerFeedbackRuleCreateSchema.safeParse({ ...rule, scope: "global" })
				.success,
		).toBe(false);
		expect(
			centerFeedbackRuleUpdateSchema.safeParse({ scope: "global" }).success,
		).toBe(false);
	});

	test("keeps the checks of the shared fields", () => {
		const empty = centerFeedbackFormCreateSchema.safeParse({
			title: "Khảo sát",
			status: "active",
		});
		expect(empty.error?.issues[0]?.message).toBe(
			FEEDBACK_EMPTY_ACTIVE_FORM_MESSAGE,
		);
		expect(
			centerFeedbackFormCreateSchema.safeParse({
				title: "Khảo sát",
				questions: [QUESTION, QUESTION],
			}).success,
		).toBe(false);
		expect(
			centerFeedbackRuleCreateSchema.safeParse({
				scope: "class",
				triggerType: "course_end",
				milestoneSessionNumber: null,
				classId: null,
			}).success,
		).toBe(false);
		expect(
			centerFeedbackRuleBatchCreateSchema.safeParse({
				triggerType: "session_milestone",
				scopeType: "all_classes",
			}).success,
		).toBe(false);
		expect(centerFeedbackRuleUpdateSchema.safeParse({}).success).toBe(false);
	});
});
