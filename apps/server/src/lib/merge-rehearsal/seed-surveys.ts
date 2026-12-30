import {
	buildFeedbackRuleUniquenessKey,
	type FeedbackFormSnapshot,
	type FeedbackQuestionView,
} from "@teacher-os/api/feedback-contracts";
import * as schema from "@teacher-os/db/schema/index";
import type { SeededClass, SeededEnrollment } from "./seed-classes";
import type { SeedContext } from "./seed-context";

const SURVEYED_CLASSES = 4;
const MILESTONE = 8;

function questionsOf(formId: string): FeedbackQuestionView[] {
	const shared = { description: "", required: true };
	return [
		{
			...shared,
			id: `${formId}-q1`,
			position: 0,
			type: "rating",
			label: "Bạn hài lòng với lớp học tới mức nào?",
			minLabel: "Chưa hài lòng",
			maxLabel: "Rất hài lòng",
			ratingMin: 1,
			ratingMax: 5,
		},
		{
			...shared,
			id: `${formId}-q2`,
			position: 1,
			type: "single_choice",
			label: "Tốc độ dạy có phù hợp không?",
			options: [
				{ id: "ok", label: "Phù hợp" },
				{ id: "fast", label: "Hơi nhanh" },
			],
		},
		{
			...shared,
			id: `${formId}-q3`,
			position: 2,
			type: "textarea",
			label: "Góp ý thêm",
			required: false,
			placeholder: "",
			maxLength: 1000,
		},
	];
}

function storedQuestion(question: FeedbackQuestionView) {
	switch (question.type) {
		case "rating":
			return {
				optionsJson: null,
				configJson: JSON.stringify({
					minLabel: question.minLabel,
					maxLabel: question.maxLabel,
				}),
			};
		case "textarea":
			return {
				optionsJson: null,
				configJson: JSON.stringify({
					placeholder: question.placeholder,
					maxLength: question.maxLength,
				}),
			};
		default:
			return {
				optionsJson: JSON.stringify(question.options),
				configJson: null,
			};
	}
}

interface Survey {
	form: FeedbackFormSnapshot;
	ruleId: string;
	batchId: string;
}

function addForm(context: SeedContext): Survey {
	const { userId, email } = context.owner;
	const id = context.id("form", 1);
	const form: FeedbackFormSnapshot = {
		id,
		version: 1,
		title: "Khảo sát thử",
		description: "",
		allowSkip: true,
		questions: questionsOf(id),
	};
	const author = {
		createdByUserId: userId,
		createdByEmail: email,
	};
	context.add(
		schema.feedbackForm,
		{
			id,
			orgId: context.orgId,
			title: form.title,
			status: "active",
			questionCount: form.questions.length,
			...author,
			updatedByUserId: userId,
			updatedByEmail: email,
		},
		context.ago(66),
	);
	for (const question of form.questions) {
		context.add(
			schema.feedbackQuestion,
			{
				id: question.id,
				formId: id,
				position: question.position,
				type: question.type,
				label: question.label,
				required: question.required,
				...storedQuestion(question),
			},
			context.ago(66),
		);
	}
	const ruleId = context.id("survey-rule", 1);
	const rule = {
		formId: id,
		scope: "org" as const,
		orgId: context.orgId,
		classId: null,
		classType: null,
		triggerType: "session_milestone" as const,
		milestoneSessionNumber: MILESTONE,
	};
	context.add(
		schema.feedbackTriggerRule,
		{
			id: ruleId,
			...rule,
			uniquenessKey: buildFeedbackRuleUniquenessKey(rule),
			effectiveFrom: context.ago(65),
			...author,
		},
		context.ago(65),
	);
	return { form, ruleId, batchId: context.id("survey-batch", 1) };
}

function addResponse(
	context: SeedContext,
	form: FeedbackFormSnapshot,
	cls: SeededClass,
	enrollment: SeededEnrollment,
	dispatch: { id: string; source: "auto" | "manual" },
	submittedAt: Date,
): void {
	const [rating, choice, comment] = form.questions;
	if (!rating || !comment || choice?.type !== "single_choice") return;
	const stars = 3 + Math.floor(context.chance(dispatch.id) * 3);
	const option = choice.options[stars === 3 ? 1 : 0] ?? choice.options[0];
	if (!option) return;
	const responseId = `${dispatch.id}-response`;
	const answers = [
		{ questionId: rating.id, type: "rating", rating: stars },
		{ questionId: choice.id, type: "single_choice", optionId: option.id },
		{ questionId: comment.id, type: "textarea", text: "Góp ý thử." },
	];
	context.add(schema.feedbackResponse, {
		id: responseId,
		dispatchId: dispatch.id,
		orgId: context.orgId,
		formId: form.id,
		formVersion: form.version,
		studentId: enrollment.studentId,
		classId: cls.id,
		enrollmentId: enrollment.id,
		source: dispatch.source,
		formSnapshotJson: JSON.stringify(form),
		answersJson: JSON.stringify(answers),
		submittedAt,
	});
	const shared = {
		responseId,
		orgId: context.orgId,
		formId: form.id,
		submittedAt,
	};
	context.add(schema.feedbackResponseAnswer, {
		...shared,
		id: `${responseId}-1`,
		questionId: rating.id,
		questionType: "rating",
		questionLabelSnapshot: rating.label,
		ratingValue: stars,
	});
	context.add(schema.feedbackResponseAnswer, {
		...shared,
		id: `${responseId}-2`,
		questionId: choice.id,
		questionType: "single_choice",
		questionLabelSnapshot: choice.label,
		singleOptionId: option.id,
		singleOptionLabelSnapshot: option.label,
	});
	context.add(schema.feedbackResponseAnswer, {
		...shared,
		id: `${responseId}-3`,
		questionId: comment.id,
		questionType: "textarea",
		questionLabelSnapshot: comment.label,
		textValue: "Góp ý thử.",
	});
}

/** Một biểu mẫu, một quy tắc tự gửi và một đợt gửi tay; phần lớn đã trả lời. */
export function addSurveys(
	context: SeedContext,
	classes: readonly SeededClass[],
): void {
	const { form, ruleId, batchId } = addForm(context);
	const surveyed = classes.slice(0, SURVEYED_CLASSES);
	const people = surveyed.flatMap((cls) =>
		cls.enrollments.map((enrollment) => ({ cls, enrollment })),
	);
	context.add(
		schema.feedbackManualBatch,
		{
			id: batchId,
			formId: form.id,
			orgId: context.orgId,
			targetType: "class",
			classId: surveyed[0]?.id ?? null,
			targetClassIdsJson: JSON.stringify(surveyed.map(({ id }) => id)),
			targetedCount: people.length,
			createdCount: people.length,
			triggeredByUserId: context.owner.userId,
			triggeredByEmail: context.owner.email,
		},
		context.ago(30),
	);
	for (const { cls, enrollment } of people) {
		for (const source of ["auto", "manual"] as const) {
			const id = `${enrollment.id}-survey-${source}`;
			const sentAt = context.ago(source === "auto" ? 55 : 30);
			const roll = context.chance(id);
			const submittedAt =
				roll < 0.7 ? new Date(sentAt.getTime() + 36 * 3_600_000) : null;
			const isDismissed = submittedAt === null && roll < 0.8;
			context.add(
				schema.feedbackDispatch,
				{
					id,
					orgId: context.orgId,
					formId: form.id,
					studentId: enrollment.studentId,
					classId: cls.id,
					enrollmentId: enrollment.id,
					source,
					...(source === "auto"
						? {
								triggerRuleId: ruleId,
								autoDedupeKey: `auto:${ruleId}:${enrollment.id}`,
								triggerContextJson: JSON.stringify({
									triggerType: "session_milestone",
									milestoneSessionNumber: MILESTONE,
								}),
							}
						: {
								manualBatchId: batchId,
								manualDedupeKey: `manual:${form.id}:${enrollment.studentId}:${cls.id}`,
							}),
					status: submittedAt
						? "submitted"
						: isDismissed
							? "dismissed"
							: "pending",
					submittedAt,
					dismissedAt: isDismissed ? new Date(sentAt.getTime() + 60_000) : null,
				},
				sentAt,
			);
			if (submittedAt) {
				addResponse(
					context,
					form,
					cls,
					enrollment,
					{ id, source },
					submittedAt,
				);
			}
		}
	}
}
