import { describe, expect, test } from "vitest";
import {
	adminFeedbackFormCreateSchema,
	adminFeedbackFormStatusPatchSchema,
	adminFeedbackFormUpdateSchema,
	adminFeedbackManualTriggerSchema,
	adminFeedbackRuleBatchCreateSchema,
	adminFeedbackRuleCreateSchema,
	adminFeedbackRuleUpdateSchema,
	buildFeedbackRuleUniquenessKey,
	FEEDBACK_ERROR_CODES,
	FEEDBACK_LIMITS,
	studentFeedbackDismissSchema,
	studentFeedbackSubmitSchema,
} from "./feedback-contracts";

const SAMPLE_QUESTIONS = [
	{
		id: "q-single",
		type: "single_choice" as const,
		label: "Bạn đánh giá thế nào về tốc độ giảng dạy?",
		description: "Chọn 1 đáp án phù hợp nhất",
		required: true,
		options: [
			{ id: "opt-1", label: "Quá nhanh" },
			{ id: "opt-2", label: "Vừa phải" },
			{ id: "opt-3", label: "Hơi chậm" },
		],
	},
	{
		id: "q-multi",
		type: "multiple_choice" as const,
		label: "Bạn thích hoạt động nào nhất?",
		description: "",
		required: false,
		options: [
			{ id: "m-1", label: "Speaking 1:1" },
			{ id: "m-2", label: "Chữa bài Writing" },
		],
	},
	{
		id: "q-rating",
		type: "rating" as const,
		label: "Mức độ hài lòng chung",
		minLabel: "Rất chưa hài lòng",
		maxLabel: "Rất hài lòng",
	},
	{
		id: "q-text",
		type: "textarea" as const,
		label: "Góp ý thêm cho lớp học",
		required: false,
		placeholder: "Nhập chia sẻ của bạn...",
		maxLength: 500,
	},
];

describe("feedback-contracts", () => {
	test("validates draft (0..20 questions) vs active (1..20 questions) form create schemas", () => {
		const draftEmpty = adminFeedbackFormCreateSchema.safeParse({
			title: "  Khảo sát nháp  ",
			status: "draft",
			questions: [],
		});
		expect(draftEmpty.success).toBe(true);
		if (draftEmpty.success) {
			expect(draftEmpty.data.title).toBe("Khảo sát nháp");
			expect(draftEmpty.data.orgId).toBeNull();
			expect(draftEmpty.data.allowSkip).toBe(true);
			expect(draftEmpty.data.questions).toEqual([]);
		}

		const activeEmpty = adminFeedbackFormCreateSchema.safeParse({
			title: "Khảo sát kích hoạt sớm",
			status: "active",
			questions: [],
		});
		expect(activeEmpty.success).toBe(false);

		const activeValid = adminFeedbackFormCreateSchema.safeParse({
			orgId: "org-1",
			title: "Khảo sát giữa khóa",
			description: "Dòng 1\nDòng 2\tGhi chú",
			allowSkip: false,
			status: "active",
			questions: SAMPLE_QUESTIONS,
		});
		expect(activeValid.success).toBe(true);
		if (activeValid.success) {
			expect(activeValid.data.questions[2]).toMatchObject({
				type: "rating",
				required: true,
			});
			expect(activeValid.data.questions[3]).toMatchObject({
				type: "textarea",
				maxLength: 500,
			});
		}
	});

	test("accepts a form description of 2000 characters and rejects 2001 on create and update", () => {
		const create = (length: number) =>
			adminFeedbackFormCreateSchema.safeParse({
				title: "Khảo sát",
				description: "ả".repeat(length),
				status: "draft",
				questions: [],
			}).success;
		const update = (length: number) =>
			adminFeedbackFormUpdateSchema.safeParse({
				expectedVersion: 1,
				orgId: null,
				title: "Khảo sát",
				description: "ả".repeat(length),
				allowSkip: true,
				questions: [],
			}).success;

		expect(create(2000)).toBe(true);
		expect(create(2001)).toBe(false);
		expect(update(2000)).toBe(true);
		expect(update(2001)).toBe(false);
	});

	test("enforces FEEDBACK_LIMITS boundaries and .strict() across form schemas", () => {
		expect(
			adminFeedbackFormCreateSchema.safeParse({
				title: "a".repeat(FEEDBACK_LIMITS.TITLE_MAX),
				description: "b".repeat(FEEDBACK_LIMITS.DESCRIPTION_MAX),
				status: "draft",
				questions: [],
			}).success,
		).toBe(true);

		expect(
			adminFeedbackFormCreateSchema.safeParse({
				title: "a".repeat(FEEDBACK_LIMITS.TITLE_MAX + 1),
				status: "draft",
				questions: [],
			}).success,
		).toBe(false);

		expect(
			adminFeedbackFormCreateSchema.safeParse({
				title: "Hợp lệ",
				description: "b".repeat(FEEDBACK_LIMITS.DESCRIPTION_MAX + 1),
				status: "draft",
				questions: [],
			}).success,
		).toBe(false);

		expect(
			adminFeedbackFormCreateSchema.safeParse({
				title: "Extra field",
				status: "draft",
				questions: [],
				unknownKey: true,
			}).success,
		).toBe(false);

		const tooManyQuestions = Array.from(
			{ length: FEEDBACK_LIMITS.QUESTIONS_MAX + 1 },
			(_, idx) => ({
				id: `q-${idx}`,
				type: "rating" as const,
				label: `Câu ${idx + 1}`,
			}),
		);
		expect(
			adminFeedbackFormCreateSchema.safeParse({
				title: "Quá 20 câu",
				status: "draft",
				questions: tooManyQuestions,
			}).success,
		).toBe(false);

		const updateOk = adminFeedbackFormUpdateSchema.safeParse({
			expectedVersion: 2,
			orgId: null,
			title: "Cập nhật",
			description: "",
			allowSkip: true,
			questions: [],
		});
		expect(updateOk.success).toBe(true);

		expect(
			adminFeedbackFormUpdateSchema.safeParse({
				expectedVersion: 1,
				orgId: null,
				title: "Trùng ID câu hỏi",
				allowSkip: true,
				questions: [
					{ id: "dup", type: "rating", label: "Câu 1" },
					{ id: "dup", type: "rating", label: "Câu 2" },
				],
			}).success,
		).toBe(false);

		expect(
			adminFeedbackFormStatusPatchSchema.safeParse({
				status: "archived",
			}).success,
		).toBe(true);
		expect(
			adminFeedbackFormStatusPatchSchema.safeParse({
				status: "archived",
				extra: 1,
			}).success,
		).toBe(false);
	});

	test("validates question options, textarea bounds, and rejects control/BiDi chars", () => {
		expect(
			adminFeedbackFormCreateSchema.safeParse({
				title: "Thiếu option",
				status: "active",
				questions: [
					{
						id: "q-1",
						type: "single_choice",
						label: "Chọn 1",
						options: [{ id: "o-1", label: "Chỉ 1" }],
					},
				],
			}).success,
		).toBe(false);

		expect(
			adminFeedbackFormCreateSchema.safeParse({
				title: "Trùng nhãn option",
				status: "active",
				questions: [
					{
						id: "q-1",
						type: "multiple_choice",
						label: "Chọn nhiều",
						options: [
							{ id: "o-1", label: "Tốt" },
							{ id: "o-2", label: "  tốt " },
						],
					},
				],
			}).success,
		).toBe(false);

		expect(
			adminFeedbackFormCreateSchema.safeParse({
				title: "Trùng ID option",
				status: "active",
				questions: [
					{
						id: "q-1",
						type: "single_choice",
						label: "Chọn 1",
						options: [
							{ id: "same", label: "A" },
							{ id: "same", label: "B" },
						],
					},
				],
			}).success,
		).toBe(false);

		expect(
			adminFeedbackFormCreateSchema.safeParse({
				title: "Textarea min maxLength",
				status: "active",
				questions: [
					{
						id: "q-1",
						type: "textarea",
						label: "Góp ý",
						maxLength: FEEDBACK_LIMITS.TEXTAREA_MIN_MAX - 1,
					},
				],
			}).success,
		).toBe(false);

		expect(
			adminFeedbackFormCreateSchema.safeParse({
				title: "BiDi \u202E override",
				status: "draft",
				questions: [],
			}).success,
		).toBe(false);

		expect(
			adminFeedbackFormCreateSchema.safeParse({
				title: "Hợp lệ",
				description: "Có null byte \u0000",
				status: "draft",
				questions: [],
			}).success,
		).toBe(false);
	});

	test("validates auto-trigger rule create, batch create, update, and uniqueness key", () => {
		const singleRule = adminFeedbackRuleCreateSchema.safeParse({
			triggerType: "session_milestone",
			milestoneSessionNumber: 3,
			scope: "org",
			orgId: "org-1",
			classId: null,
			classType: "ielts",
		});
		expect(singleRule.success).toBe(true);

		expect(
			adminFeedbackRuleCreateSchema.safeParse({
				triggerType: "session_milestone",
				milestoneSessionNumber: 3,
				scope: "class",
				orgId: "org-1",
				classId: "cls-1",
				classType: "ielts",
			}).success,
		).toBe(false);

		expect(
			adminFeedbackRuleCreateSchema.safeParse({
				triggerType: "course_end",
				milestoneSessionNumber: 10,
				scope: "global",
				orgId: null,
				classId: null,
			}).success,
		).toBe(false);

		const batchRules = adminFeedbackRuleBatchCreateSchema.safeParse({
			triggerType: "session_milestone",
			milestoneSessionNumbers: [3, 20],
			scopeType: "class_type",
			orgId: "org-1",
			classTypes: ["ielts", "communication"],
			enabled: true,
		});
		expect(batchRules.success).toBe(true);

		expect(
			adminFeedbackRuleBatchCreateSchema.safeParse({
				triggerType: "course_end",
				milestoneSessionNumbers: [3],
				scopeType: "all_classes",
				orgId: null,
			}).success,
		).toBe(false);

		expect(
			adminFeedbackRuleBatchCreateSchema.safeParse({
				triggerType: "course_end",
				scopeType: "specific_classes",
				orgId: "org-1",
				classIds: [],
			}).success,
		).toBe(false);

		expect(adminFeedbackRuleUpdateSchema.safeParse({}).success).toBe(false);
		expect(
			adminFeedbackRuleUpdateSchema.safeParse({ enabled: false }).success,
		).toBe(true);

		expect(
			buildFeedbackRuleUniquenessKey({
				formId: "f-1",
				scope: "org",
				orgId: "org-1",
				classId: null,
				classType: "communication",
				triggerType: "session_milestone",
				milestoneSessionNumber: 20,
			}),
		).toBe("f-1:org:org-1:all:communication:session_milestone:20");
	});

	test("validates manual trigger and student submit/dismiss schemas", () => {
		const classManual = adminFeedbackManualTriggerSchema.safeParse({
			formId: "f-1",
			targetType: "class",
			classIds: ["cls-1", "cls-2"],
			note: "Đợt khảo sát giữa kỳ",
		});
		expect(classManual.success).toBe(true);
		if (classManual.success) {
			expect(classManual.data.dryRun).toBe(false);
		}

		expect(
			adminFeedbackManualTriggerSchema.safeParse({
				formId: "f-1",
				targetType: "class",
				classIds: Array.from(
					{ length: FEEDBACK_LIMITS.MANUAL_MAX_CLASSES + 1 },
					(_, i) => `c-${i}`,
				),
			}).success,
		).toBe(false);

		const studentManual = adminFeedbackManualTriggerSchema.safeParse({
			formId: "f-1",
			targetType: "students",
			studentIds: ["stu-1", "stu-2"],
			dryRun: true,
		});
		expect(studentManual.success).toBe(true);

		const submitOk = studentFeedbackSubmitSchema.safeParse({
			formVersion: 1,
			answers: [
				{ questionId: "q-single", type: "single_choice", optionId: "opt-2" },
				{
					questionId: "q-multi",
					type: "multiple_choice",
					optionIds: ["m-1", "m-2"],
				},
				{ questionId: "q-rating", type: "rating", rating: 5 },
				{
					questionId: "q-text",
					type: "textarea",
					text: "Giáo viên nhiệt tình\nRất dễ hiểu",
				},
			],
		});
		expect(submitOk.success).toBe(true);

		expect(
			studentFeedbackSubmitSchema.safeParse({
				formVersion: 1,
				answers: [
					{ questionId: "q-1", type: "rating", rating: 5 },
					{ questionId: "q-1", type: "rating", rating: 4 },
				],
			}).success,
		).toBe(false);

		expect(
			studentFeedbackSubmitSchema.safeParse({
				formVersion: 1,
				answers: [{ questionId: "q-1", type: "rating", rating: 6 }],
			}).success,
		).toBe(false);

		const dismissDefault = studentFeedbackDismissSchema.safeParse({});
		expect(dismissDefault.success).toBe(true);
		if (dismissDefault.success) {
			expect(dismissDefault.data.scope).toBe("permanent");
		}
		expect(
			studentFeedbackDismissSchema.safeParse({ scope: "session" }).success,
		).toBe(true);
		expect(
			studentFeedbackDismissSchema.safeParse({
				scope: "session",
				extra: "bad",
			}).success,
		).toBe(false);

		expect(FEEDBACK_ERROR_CODES.FORM_QUESTION_TYPE_LOCKED).toBe(
			"FEEDBACK_QUESTION_TYPE_LOCKED",
		);
		expect(FEEDBACK_ERROR_CODES.BATCH_NOT_FOUND).toBe(
			"FEEDBACK_BATCH_NOT_FOUND",
		);
	});
});
