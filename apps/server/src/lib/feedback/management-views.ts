import {
	type AdminFeedbackBatchView,
	type AdminFeedbackFormDetail,
	type AdminFeedbackFormListItem,
	type AdminFeedbackRuleView,
	FEEDBACK_LIMITS,
	type FeedbackFormStatus,
	type FeedbackQuestionOption,
	type FeedbackQuestionView,
} from "@teacher-os/api/feedback-contracts";
import {
	classTable,
	feedbackDispatch,
	feedbackForm,
	type feedbackManualBatch,
	feedbackQuestion,
	feedbackResponse,
	feedbackTriggerRule,
	organization,
} from "@teacher-os/db/schema/index";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../../app";
import { type FeedbackScope, managedForm } from "./management-scope";
import { FEEDBACK_D1_IN_ARRAY_CHUNK, toEpochMs } from "./trigger-engine";

export function toIsoRequired(value: Date | number | null | undefined): string {
	const ms = toEpochMs(value);
	return ms !== null ? new Date(ms).toISOString() : new Date(0).toISOString();
}

export function toIsoOrNull(
	value: Date | number | null | undefined,
): string | null {
	const ms = toEpochMs(value);
	return ms !== null ? new Date(ms).toISOString() : null;
}

export function parseQuestionOptions(
	raw: string | null,
): FeedbackQuestionOption[] {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.flatMap((item) => {
			if (!item || typeof item !== "object") return [];
			const rec = item as Record<string, unknown>;
			if (typeof rec.id !== "string" || typeof rec.label !== "string") {
				return [];
			}
			return [{ id: rec.id, label: rec.label }];
		});
	} catch {
		return [];
	}
}

export function toFeedbackQuestionView(
	row: typeof feedbackQuestion.$inferSelect,
): FeedbackQuestionView {
	const base = {
		id: row.id,
		position: row.position,
		label: row.label,
		description: row.description,
		required: Boolean(row.required),
	};
	if (row.type === "single_choice" || row.type === "multiple_choice") {
		return {
			...base,
			type: row.type,
			options: parseQuestionOptions(row.optionsJson),
		};
	}
	let cfg: Record<string, unknown> = {};
	if (row.configJson) {
		try {
			const parsed: unknown = JSON.parse(row.configJson);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				cfg = parsed as Record<string, unknown>;
			}
		} catch {
			cfg = {};
		}
	}
	if (row.type === "rating") {
		return {
			...base,
			type: "rating",
			minLabel: typeof cfg.minLabel === "string" ? cfg.minLabel : "",
			maxLabel: typeof cfg.maxLabel === "string" ? cfg.maxLabel : "",
			ratingMin:
				typeof cfg.ratingMin === "number"
					? cfg.ratingMin
					: FEEDBACK_LIMITS.RATING_MIN,
			ratingMax:
				typeof cfg.ratingMax === "number"
					? cfg.ratingMax
					: FEEDBACK_LIMITS.RATING_MAX,
		};
	}
	return {
		...base,
		type: "textarea",
		placeholder: typeof cfg.placeholder === "string" ? cfg.placeholder : "",
		maxLength:
			typeof cfg.maxLength === "number"
				? cfg.maxLength
				: FEEDBACK_LIMITS.TEXTAREA_DEFAULT_MAX,
	};
}

export function parseJsonObject(raw: string | null): Record<string, unknown> {
	if (!raw) return {};
	try {
		const parsed: unknown = JSON.parse(raw);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			return parsed as Record<string, unknown>;
		}
		return {};
	} catch {
		return {};
	}
}

function parseStringArray(raw: string | null): string[] {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed)
			? parsed.filter((v): v is string => typeof v === "string")
			: [];
	} catch {
		return [];
	}
}

export function computeResponseRate(
	submittedCount: number,
	totalDispatches: number,
): number {
	return totalDispatches > 0
		? Math.round((submittedCount / totalDispatches) * 1000) / 10
		: 0;
}

export async function loadFormStatsMap(
	db: Db,
	scope: FeedbackScope,
	formIds: readonly string[],
) {
	const activeRulesByForm = new Map<string, number>();
	const dispatchCountsByForm = new Map<
		string,
		{
			pending: number;
			submitted: number;
			dismissed: number;
			cancelled: number;
		}
	>();
	const responseCountsByForm = new Map<string, number>();

	for (let i = 0; i < formIds.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
		const slice = formIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
		const [ruleAgg, dispatchAgg, responseAgg] = await Promise.all([
			db
				.select({
					formId: feedbackTriggerRule.formId,
					count: sql<number>`count(*)`,
				})
				.from(feedbackTriggerRule)
				.where(
					and(
						inArray(feedbackTriggerRule.formId, slice),
						scope.visible(feedbackTriggerRule.orgId),
						eq(feedbackTriggerRule.enabled, true),
					),
				)
				.groupBy(feedbackTriggerRule.formId),
			db
				.select({
					formId: feedbackDispatch.formId,
					pending: sql<number>`sum(case when ${feedbackDispatch.status} = 'pending' then 1 else 0 end)`,
					submitted: sql<number>`sum(case when ${feedbackDispatch.status} = 'submitted' then 1 else 0 end)`,
					dismissed: sql<number>`sum(case when ${feedbackDispatch.status} = 'dismissed' then 1 else 0 end)`,
					cancelled: sql<number>`sum(case when ${feedbackDispatch.status} = 'cancelled' then 1 else 0 end)`,
				})
				.from(feedbackDispatch)
				.where(
					and(
						inArray(feedbackDispatch.formId, slice),
						scope.visible(feedbackDispatch.orgId),
					),
				)
				.groupBy(feedbackDispatch.formId),
			db
				.select({
					formId: feedbackResponse.formId,
					count: sql<number>`count(*)`,
				})
				.from(feedbackResponse)
				.where(
					and(
						inArray(feedbackResponse.formId, slice),
						scope.visible(feedbackResponse.orgId),
					),
				)
				.groupBy(feedbackResponse.formId),
		]);
		for (const r of ruleAgg) {
			activeRulesByForm.set(r.formId, Number(r.count ?? 0));
		}
		for (const d of dispatchAgg) {
			dispatchCountsByForm.set(d.formId, {
				pending: Number(d.pending ?? 0),
				submitted: Number(d.submitted ?? 0),
				dismissed: Number(d.dismissed ?? 0),
				cancelled: Number(d.cancelled ?? 0),
			});
		}
		for (const resp of responseAgg) {
			responseCountsByForm.set(resp.formId, Number(resp.count ?? 0));
		}
	}

	return { activeRulesByForm, dispatchCountsByForm, responseCountsByForm };
}

export async function loadFormListItemById(
	db: Db,
	scope: FeedbackScope,
	formId: string,
): Promise<AdminFeedbackFormListItem | null> {
	const [row] = await db
		.select({
			form: feedbackForm,
			orgName: organization.name,
		})
		.from(feedbackForm)
		.leftJoin(organization, eq(feedbackForm.orgId, organization.id))
		.where(managedForm(scope, formId))
		.limit(1);
	if (!row) return null;

	const stats = await loadFormStatsMap(db, scope, [formId]);
	const counts = stats.dispatchCountsByForm.get(formId) ?? {
		pending: 0,
		submitted: 0,
		dismissed: 0,
		cancelled: 0,
	};
	const totalDispatches = counts.pending + counts.submitted + counts.dismissed;
	return {
		id: row.form.id,
		orgId: row.form.orgId,
		orgName: row.orgName ?? null,
		title: row.form.title,
		description: row.form.description,
		status: row.form.status,
		allowSkip: Boolean(row.form.allowSkip),
		version: row.form.version,
		questionCount: row.form.questionCount,
		activeRuleCount: stats.activeRulesByForm.get(formId) ?? 0,
		pendingDispatchCount: counts.pending,
		submittedCount: counts.submitted,
		dismissedCount: counts.dismissed,
		cancelledCount: counts.cancelled,
		totalDispatches,
		responseCount: stats.responseCountsByForm.get(formId) ?? 0,
		responseRate: computeResponseRate(counts.submitted, totalDispatches),
		createdByEmail: row.form.createdByEmail,
		updatedByEmail: row.form.updatedByEmail,
		createdAt: toIsoRequired(row.form.createdAt),
		updatedAt: toIsoRequired(row.form.updatedAt),
	};
}

export async function loadFormDetailById(
	db: Db,
	scope: FeedbackScope,
	formId: string,
): Promise<AdminFeedbackFormDetail | null> {
	const item = await loadFormListItemById(db, scope, formId);
	if (!item) return null;
	const questionRows = await db
		.select()
		.from(feedbackQuestion)
		.where(eq(feedbackQuestion.formId, formId))
		.orderBy(asc(feedbackQuestion.position), asc(feedbackQuestion.id));
	return {
		...item,
		questions: questionRows.map(toFeedbackQuestionView),
	};
}

export async function loadRulesForForm(
	db: Db,
	scope: FeedbackScope,
	formId: string,
): Promise<AdminFeedbackRuleView[]> {
	const rows = await db
		.select({
			rule: feedbackTriggerRule,
			formTitle: feedbackForm.title,
			formStatus: feedbackForm.status,
			orgName: organization.name,
			className: classTable.name,
		})
		.from(feedbackTriggerRule)
		.innerJoin(feedbackForm, eq(feedbackTriggerRule.formId, feedbackForm.id))
		.leftJoin(organization, eq(feedbackTriggerRule.orgId, organization.id))
		.leftJoin(classTable, eq(feedbackTriggerRule.classId, classTable.id))
		.where(
			and(
				eq(feedbackTriggerRule.formId, formId),
				scope.visible(feedbackTriggerRule.orgId),
			),
		)
		.orderBy(desc(feedbackTriggerRule.createdAt), desc(feedbackTriggerRule.id));

	if (rows.length === 0) return [];
	const ruleIds = rows.map((r) => r.rule.id);
	const triggeredCounts = new Map<string, number>();
	for (let i = 0; i < ruleIds.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
		const slice = ruleIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
		const agg = await db
			.select({
				triggerRuleId: feedbackDispatch.triggerRuleId,
				count: sql<number>`count(*)`,
			})
			.from(feedbackDispatch)
			.where(
				and(
					inArray(feedbackDispatch.triggerRuleId, slice),
					scope.visible(feedbackDispatch.orgId),
					sql`${feedbackDispatch.status} != 'cancelled'`,
				),
			)
			.groupBy(feedbackDispatch.triggerRuleId);
		for (const a of agg) {
			if (a.triggerRuleId) {
				triggeredCounts.set(a.triggerRuleId, Number(a.count ?? 0));
			}
		}
	}

	return rows.map((r) =>
		toAdminFeedbackRuleView(r, triggeredCounts.get(r.rule.id) ?? 0),
	);
}

function toAdminFeedbackRuleView(
	r: {
		rule: typeof feedbackTriggerRule.$inferSelect;
		formTitle: string;
		formStatus: FeedbackFormStatus;
		orgName: string | null;
		className: string | null;
	},
	triggeredCount: number,
): AdminFeedbackRuleView {
	return {
		id: r.rule.id,
		formId: r.rule.formId,
		formTitle: r.formTitle,
		formStatus: r.formStatus,
		triggerType: r.rule.triggerType,
		milestoneSessionNumber: r.rule.milestoneSessionNumber,
		scope: r.rule.scope,
		orgId: r.rule.orgId,
		orgName: r.orgName ?? null,
		classId: r.rule.classId,
		className: r.className ?? null,
		classType: r.rule.classType ?? null,
		uniquenessKey: r.rule.uniquenessKey,
		enabled: Boolean(r.rule.enabled),
		effectiveFrom: toIsoRequired(r.rule.effectiveFrom),
		triggeredCount,
		createdByEmail: r.rule.createdByEmail,
		createdAt: toIsoRequired(r.rule.createdAt),
		updatedAt: toIsoRequired(r.rule.updatedAt),
	};
}

export async function loadRuleViewById(
	db: Db,
	scope: FeedbackScope,
	ruleId: string,
): Promise<AdminFeedbackRuleView | null> {
	const [row] = await db
		.select({
			rule: feedbackTriggerRule,
			formTitle: feedbackForm.title,
			formStatus: feedbackForm.status,
			orgName: organization.name,
			className: classTable.name,
		})
		.from(feedbackTriggerRule)
		.innerJoin(feedbackForm, eq(feedbackTriggerRule.formId, feedbackForm.id))
		.leftJoin(organization, eq(feedbackTriggerRule.orgId, organization.id))
		.leftJoin(classTable, eq(feedbackTriggerRule.classId, classTable.id))
		.where(
			and(
				eq(feedbackTriggerRule.id, ruleId),
				scope.visible(feedbackTriggerRule.orgId),
			),
		)
		.limit(1);
	if (!row) return null;

	const [agg] = await db
		.select({ count: sql<number>`count(*)` })
		.from(feedbackDispatch)
		.where(
			and(
				eq(feedbackDispatch.triggerRuleId, ruleId),
				scope.visible(feedbackDispatch.orgId),
				sql`${feedbackDispatch.status} != 'cancelled'`,
			),
		);

	return toAdminFeedbackRuleView(row, Number(agg?.count ?? 0));
}

export async function loadRulesByIds(
	db: Db,
	scope: FeedbackScope,
	ruleIds: readonly string[],
	options?: { defaultTriggeredCountZero?: boolean },
): Promise<AdminFeedbackRuleView[]> {
	const uniqueIds = [...new Set(ruleIds.filter(Boolean))];
	if (uniqueIds.length === 0) return [];

	const rowById = new Map<
		string,
		{
			rule: typeof feedbackTriggerRule.$inferSelect;
			formTitle: string;
			formStatus: FeedbackFormStatus;
			orgName: string | null;
			className: string | null;
		}
	>();
	for (let i = 0; i < uniqueIds.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
		const slice = uniqueIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
		const rows = await db
			.select({
				rule: feedbackTriggerRule,
				formTitle: feedbackForm.title,
				formStatus: feedbackForm.status,
				orgName: organization.name,
				className: classTable.name,
			})
			.from(feedbackTriggerRule)
			.innerJoin(feedbackForm, eq(feedbackTriggerRule.formId, feedbackForm.id))
			.leftJoin(organization, eq(feedbackTriggerRule.orgId, organization.id))
			.leftJoin(classTable, eq(feedbackTriggerRule.classId, classTable.id))
			.where(
				and(
					inArray(feedbackTriggerRule.id, slice),
					scope.visible(feedbackTriggerRule.orgId),
				),
			);
		for (const r of rows) {
			rowById.set(r.rule.id, r);
		}
	}

	const triggeredCounts = new Map<string, number>();
	if (!options?.defaultTriggeredCountZero) {
		for (let i = 0; i < uniqueIds.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
			const slice = uniqueIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
			const agg = await db
				.select({
					triggerRuleId: feedbackDispatch.triggerRuleId,
					count: sql<number>`count(*)`,
				})
				.from(feedbackDispatch)
				.where(
					and(
						inArray(feedbackDispatch.triggerRuleId, slice),
						scope.visible(feedbackDispatch.orgId),
						sql`${feedbackDispatch.status} != 'cancelled'`,
					),
				)
				.groupBy(feedbackDispatch.triggerRuleId);
			for (const a of agg) {
				if (a.triggerRuleId) {
					triggeredCounts.set(a.triggerRuleId, Number(a.count ?? 0));
				}
			}
		}
	}

	const views: AdminFeedbackRuleView[] = [];
	for (const id of ruleIds) {
		const row = rowById.get(id);
		if (!row) continue;
		views.push(
			toAdminFeedbackRuleView(
				row,
				options?.defaultTriggeredCountZero
					? 0
					: (triggeredCounts.get(row.rule.id) ?? 0),
			),
		);
	}
	return views;
}

export async function loadBatchViews(
	db: Db,
	scope: FeedbackScope,
	rows: Array<{
		batch: typeof feedbackManualBatch.$inferSelect;
		formTitle: string;
		orgName: string | null;
		className: string | null;
	}>,
): Promise<AdminFeedbackBatchView[]> {
	if (rows.length === 0) return [];
	const batchIds = rows.map((r) => r.batch.id);
	const allTargetClassIds = [
		...new Set(
			rows.flatMap((r) => parseStringArray(r.batch.targetClassIdsJson)),
		),
	];

	const dispatchStats = new Map<
		string,
		{
			pending: number;
			submitted: number;
			dismissed: number;
			cancelled: number;
		}
	>();
	for (let i = 0; i < batchIds.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
		const slice = batchIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
		const agg = await db
			.select({
				batchId: feedbackDispatch.manualBatchId,
				pending: sql<number>`sum(case when ${feedbackDispatch.status} = 'pending' then 1 else 0 end)`,
				submitted: sql<number>`sum(case when ${feedbackDispatch.status} = 'submitted' then 1 else 0 end)`,
				dismissed: sql<number>`sum(case when ${feedbackDispatch.status} = 'dismissed' then 1 else 0 end)`,
				cancelled: sql<number>`sum(case when ${feedbackDispatch.status} = 'cancelled' then 1 else 0 end)`,
			})
			.from(feedbackDispatch)
			.where(
				and(
					inArray(feedbackDispatch.manualBatchId, slice),
					scope.visible(feedbackDispatch.orgId),
				),
			)
			.groupBy(feedbackDispatch.manualBatchId);
		for (const a of agg) {
			if (a.batchId) {
				dispatchStats.set(a.batchId, {
					pending: Number(a.pending ?? 0),
					submitted: Number(a.submitted ?? 0),
					dismissed: Number(a.dismissed ?? 0),
					cancelled: Number(a.cancelled ?? 0),
				});
			}
		}
	}

	const classInfoMap = new Map<
		string,
		{ id: string; name: string; orgName: string }
	>();
	/** Lớp của trung tâm ngoài phạm vi trong một đợt gửi chung nhiều tổ chức. */
	const hiddenClassIds = new Set<string>();
	for (
		let i = 0;
		i < allTargetClassIds.length;
		i += FEEDBACK_D1_IN_ARRAY_CHUNK
	) {
		const slice = allTargetClassIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
		const clsRows = await db
			.select({
				id: classTable.id,
				name: classTable.name,
				orgName: organization.name,
				visible: sql<number>`${scope.visible(classTable.orgId)}`,
			})
			.from(classTable)
			.innerJoin(organization, eq(classTable.orgId, organization.id))
			.where(inArray(classTable.id, slice));
		for (const { visible, ...cls } of clsRows) {
			if (visible) classInfoMap.set(cls.id, cls);
			else hiddenClassIds.add(cls.id);
		}
	}

	return rows.map((r) => {
		const targetClassIds = parseStringArray(r.batch.targetClassIdsJson).filter(
			(id) => !hiddenClassIds.has(id),
		);
		const targetClasses = targetClassIds
			.map((id) => classInfoMap.get(id))
			.filter((c): c is { id: string; name: string; orgName: string } =>
				Boolean(c),
			);
		const counts = dispatchStats.get(r.batch.id) ?? {
			pending: 0,
			submitted: 0,
			dismissed: 0,
			cancelled: 0,
		};
		const totalDispatches =
			counts.pending + counts.submitted + counts.dismissed;
		return {
			id: r.batch.id,
			formId: r.batch.formId,
			formTitle: r.formTitle,
			orgId: r.batch.orgId,
			orgName: r.orgName ?? null,
			targetType: r.batch.targetType,
			classId: r.batch.classId,
			className: r.className ?? null,
			targetClassIds,
			targetClasses,
			note: r.batch.note,
			targetedCount: r.batch.targetedCount,
			createdCount: r.batch.createdCount,
			skippedExistingCount: r.batch.skippedExistingCount,
			pendingCount: counts.pending,
			submittedCount: counts.submitted,
			dismissedCount: counts.dismissed,
			cancelledCount: counts.cancelled,
			totalDispatches,
			triggeredByEmail: r.batch.triggeredByEmail,
			createdAt: toIsoRequired(r.batch.createdAt),
		};
	});
}
