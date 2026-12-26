import {
	type AdminFeedbackBatchView,
	type AdminFeedbackDispatchView,
	type AdminFeedbackFormDetail,
	type AdminFeedbackFormListItem,
	type AdminFeedbackManualDryRunPreview,
	type AdminFeedbackResponseListItem,
	type AdminFeedbackRuleBatchCreateResponse,
	type AdminFeedbackRuleView,
	type AdminFeedbackSummaryOptionStat,
	type AdminFeedbackSummaryQuestion,
	type AdminFeedbackSummaryResponse,
	type AdminFeedbackSummaryTextareaEntry,
	type AdminFeedbackTargetClassItem,
	type AdminFeedbackTargetOrgItem,
	type AdminFeedbackTargetStudentItem,
	adminFeedbackFormCreateSchema,
	adminFeedbackFormStatusPatchSchema,
	adminFeedbackFormUpdateSchema,
	adminFeedbackManualTriggerSchema,
	adminFeedbackRuleBatchCreateSchema,
	adminFeedbackRuleCreateSchema,
	adminFeedbackRuleUpdateSchema,
	buildFeedbackRuleUniquenessKey,
	FEEDBACK_DISPATCH_SOURCES,
	FEEDBACK_DISPATCH_STATUSES,
	FEEDBACK_EMPTY_ACTIVE_FORM_MESSAGE,
	FEEDBACK_ERROR_CODES,
	FEEDBACK_FORM_STATUSES,
	FEEDBACK_LIMITS,
	type FeedbackDispatchSource,
	type FeedbackDispatchStatus,
	type FeedbackFormSnapshot,
	type FeedbackFormStatus,
	type FeedbackQuestionInput,
	type FeedbackQuestionOption,
	type FeedbackQuestionType,
	type FeedbackQuestionView,
	type FeedbackRuleClassType,
	type FeedbackRuleScope,
	type StudentFeedbackAnswerInput,
	validateTriggerRuleInvariants,
} from "@teacher-os/api/feedback-contracts";
import {
	center,
	classTable,
	enrollment,
	feedbackDispatch,
	feedbackForm,
	feedbackManualBatch,
	feedbackQuestion,
	feedbackResponse,
	feedbackResponseAnswer,
	feedbackTriggerRule,
	organization,
	student,
} from "@teacher-os/db/schema/index";
import {
	and,
	asc,
	desc,
	eq,
	gte,
	inArray,
	isNotNull,
	isNull,
	lte,
	ne,
	notLike,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { Db } from "../app";
import {
	FEEDBACK_D1_BATCH_CHUNK,
	FEEDBACK_D1_IN_ARRAY_CHUNK,
	toEpochMs,
} from "../lib/feedback/trigger-engine";
import { type AdminEnv, createRequireAdmin } from "../lib/require-admin";
import type { SessionUser } from "../session";

export interface AdminFeedbackDeps {
	getDb(): Db;
	getSessionUser(headers: Headers): Promise<SessionUser | null>;
	adminEmails: string[];
	adminOrigins: string | string[];
	now?: () => Date;
}

const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"];
const MAX_SEARCH_QUERY_LEN = 100;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SUMMARY_TEXTAREA_ENTRIES_LIMIT = 100;

function toIsoRequired(value: Date | number | null | undefined): string {
	const ms = toEpochMs(value);
	return ms !== null ? new Date(ms).toISOString() : new Date(0).toISOString();
}

function toIsoOrNull(value: Date | number | null | undefined): string | null {
	const ms = toEpochMs(value);
	return ms !== null ? new Date(ms).toISOString() : null;
}

function isConstraintError(err: unknown): boolean {
	let current: unknown = err;
	for (let depth = 0; depth < 4 && current; depth += 1) {
		const msg =
			current instanceof Error
				? current.message
				: typeof current === "object" && "message" in current
					? String((current as { message?: unknown }).message ?? "")
					: String(current);
		if (
			/UNIQUE constraint failed|NOT NULL constraint failed|FOREIGN KEY constraint failed|CHECK constraint failed|SQLITE_CONSTRAINT/i.test(
				msg,
			)
		) {
			return true;
		}
		current =
			typeof current === "object" && current !== null && "cause" in current
				? (current as { cause?: unknown }).cause
				: null;
	}
	return false;
}

function isUniqueConstraintError(err: unknown): boolean {
	let current: unknown = err;
	for (let depth = 0; depth < 4 && current; depth += 1) {
		const msg =
			current instanceof Error
				? current.message
				: typeof current === "object" && "message" in current
					? String((current as { message?: unknown }).message ?? "")
					: String(current);
		if (
			/UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE|SQLITE_CONSTRAINT_PRIMARYKEY/i.test(
				msg,
			)
		) {
			return true;
		}
		current =
			typeof current === "object" && current !== null && "cause" in current
				? (current as { cause?: unknown }).cause
				: null;
	}
	return false;
}

function parsePagination(c: Context<AdminEnv>):
	| { ok: true; page: number; pageSize: number; offset: number }
	| {
			ok: false;
			response: Response;
	  } {
	const rawPage = c.req.query("page");
	const rawPageSize = c.req.query("pageSize");
	let page = 1;
	let pageSize = 20;
	if (rawPage !== undefined && rawPage !== "") {
		const parsed = Number(rawPage);
		if (!Number.isInteger(parsed) || parsed < 1) {
			return {
				ok: false,
				response: c.json({ error: "Tham số page không hợp lệ." }, 400),
			};
		}
		page = parsed;
	}
	if (rawPageSize !== undefined && rawPageSize !== "") {
		const parsed = Number(rawPageSize);
		if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
			return {
				ok: false,
				response: c.json({ error: "Tham số pageSize không hợp lệ." }, 400),
			};
		}
		pageSize = parsed;
	}
	return { ok: true, page, pageSize, offset: (page - 1) * pageSize };
}

function parseSearchQuery(
	raw: string | undefined,
): { ok: true; value: string | undefined } | { ok: false; error: string } {
	const trimmed = raw?.trim();
	if (!trimmed) return { ok: true, value: undefined };
	if (trimmed.length > MAX_SEARCH_QUERY_LEN) {
		return { ok: false, error: "Từ khóa tìm kiếm quá dài." };
	}
	return { ok: true, value: trimmed };
}

function parseDateBoundary(
	raw: string | undefined,
	edge: "from" | "to",
): { ok: true; date: Date | undefined } | { ok: false; error: string } {
	const trimmed = raw?.trim();
	if (!trimmed) return { ok: true, date: undefined };
	if (/^\d+$/.test(trimmed)) {
		const ms = Number(trimmed);
		if (!Number.isFinite(ms)) {
			return { ok: false, error: "Thời gian lọc không hợp lệ." };
		}
		return { ok: true, date: new Date(ms) };
	}
	if (ISO_DATE_RE.test(trimmed)) {
		const suffix =
			edge === "from" ? "T00:00:00.000+07:00" : "T23:59:59.999+07:00";
		const ms = Date.parse(`${trimmed}${suffix}`);
		if (!Number.isFinite(ms)) {
			return { ok: false, error: "Ngày lọc không hợp lệ." };
		}
		return { ok: true, date: new Date(ms) };
	}
	const ms = Date.parse(trimmed);
	if (!Number.isFinite(ms)) {
		return { ok: false, error: "Thời gian lọc không hợp lệ." };
	}
	return { ok: true, date: new Date(ms) };
}

async function readJsonBody<S extends z.ZodType>(
	c: Context<AdminEnv>,
	schema: S,
	options?: { mapEmptyActiveFormTo422?: boolean },
): Promise<{ ok: true; data: z.infer<S> } | { ok: false; response: Response }> {
	let raw: unknown;
	try {
		raw = await c.req.json();
	} catch {
		return {
			ok: false,
			response: c.json({ error: "Dữ liệu JSON không hợp lệ." }, 400),
		};
	}
	const parsed = schema.safeParse(raw);
	if (!parsed.success) {
		if (
			options?.mapEmptyActiveFormTo422 &&
			parsed.error.issues.length === 1 &&
			parsed.error.issues[0]?.message === FEEDBACK_EMPTY_ACTIVE_FORM_MESSAGE
		) {
			return {
				ok: false,
				response: c.json(
					{
						error: FEEDBACK_EMPTY_ACTIVE_FORM_MESSAGE,
						code: FEEDBACK_ERROR_CODES.FORM_EMPTY_QUESTIONS,
					},
					422,
				),
			};
		}
		return {
			ok: false,
			response: c.json(
				{
					error:
						parsed.error.issues[0]?.message ?? "Dữ liệu gửi lên không hợp lệ.",
				},
				400,
			),
		};
	}
	return { ok: true, data: parsed.data };
}

function serializeQuestionRow(
	formId: string,
	position: number,
	q: FeedbackQuestionInput,
	now: Date,
): typeof feedbackQuestion.$inferInsert {
	let optionsJson: string | null = null;
	let configJson: string | null = null;
	if (q.type === "single_choice" || q.type === "multiple_choice") {
		optionsJson = JSON.stringify(q.options);
	} else if (q.type === "rating") {
		configJson = JSON.stringify({
			minLabel: q.minLabel,
			maxLabel: q.maxLabel,
			ratingMin: FEEDBACK_LIMITS.RATING_MIN,
			ratingMax: FEEDBACK_LIMITS.RATING_MAX,
		});
	} else {
		configJson = JSON.stringify({
			placeholder: q.placeholder,
			maxLength: q.maxLength,
		});
	}
	return {
		id: q.id,
		formId,
		position,
		type: q.type,
		label: q.label,
		description: q.description,
		required: q.required,
		optionsJson,
		configJson,
		createdAt: now,
		updatedAt: now,
	};
}

function parseQuestionOptions(raw: string | null): FeedbackQuestionOption[] {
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

function parseJsonObject(raw: string | null): Record<string, unknown> {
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

function computeResponseRate(
	submittedCount: number,
	totalDispatches: number,
): number {
	return totalDispatches > 0
		? Math.round((submittedCount / totalDispatches) * 1000) / 10
		: 0;
}

export function adminFeedbackRoutes(deps: AdminFeedbackDeps) {
	const router = new Hono<AdminEnv>();
	router.onError((error, c) => {
		const causeMessage =
			error instanceof Error && error.cause !== undefined
				? error.cause instanceof Error
					? error.cause.message
					: String(error.cause)
				: undefined;
		const rawMessage = error instanceof Error ? error.message : String(error);
		const safeMessage = rawMessage.startsWith("Failed query:")
			? "Failed query"
			: rawMessage;
		console.error("[admin-feedback] unhandled error", {
			method: c.req.method,
			path: c.req.path,
			message: safeMessage,
			...(causeMessage ? { cause: causeMessage } : {}),
		});
		return c.json({ error: "internal server error" }, 500);
	});

	let dbRef: Db | undefined;
	const withDb = (): Db => (dbRef ??= deps.getDb());
	const allowedOrigins = Array.isArray(deps.adminOrigins)
		? deps.adminOrigins
		: typeof deps.adminOrigins === "string"
			? [deps.adminOrigins]
			: [];
	const getNow = () => (deps.now ? deps.now() : new Date());

	router.use("*", createRequireAdmin(deps));
	router.use("*", async (c, next) => {
		if (!WRITE_METHODS.includes(c.req.method)) return next();
		const origin = c.req.header("Origin") ?? "";
		if (!allowedOrigins.includes(origin)) {
			return c.json({ error: "origin not allowed" }, 403);
		}
		if (c.req.method === "DELETE") {
			return next();
		}
		const contentType = c.req.header("Content-Type") ?? "";
		if (!contentType.toLowerCase().startsWith("application/json")) {
			return c.json({ error: "content-type must be application/json" }, 415);
		}
		return bodyLimit({
			maxSize: FEEDBACK_LIMITS.ADMIN_BODY_MAX_BYTES,
			onError: (bc) => bc.json({ error: "payload too large" }, 413),
		})(c, next);
	});

	async function loadFormStatsMap(db: Db, formIds: readonly string[]) {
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
					.where(inArray(feedbackDispatch.formId, slice))
					.groupBy(feedbackDispatch.formId),
				db
					.select({
						formId: feedbackResponse.formId,
						count: sql<number>`count(*)`,
					})
					.from(feedbackResponse)
					.where(inArray(feedbackResponse.formId, slice))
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

	async function loadFormListItemById(
		db: Db,
		formId: string,
	): Promise<AdminFeedbackFormListItem | null> {
		const [row] = await db
			.select({
				form: feedbackForm,
				orgName: organization.name,
			})
			.from(feedbackForm)
			.leftJoin(organization, eq(feedbackForm.orgId, organization.id))
			.where(eq(feedbackForm.id, formId))
			.limit(1);
		if (!row) return null;

		const stats = await loadFormStatsMap(db, [formId]);
		const counts = stats.dispatchCountsByForm.get(formId) ?? {
			pending: 0,
			submitted: 0,
			dismissed: 0,
			cancelled: 0,
		};
		const totalDispatches =
			counts.pending + counts.submitted + counts.dismissed;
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

	async function loadFormDetailById(
		db: Db,
		formId: string,
	): Promise<AdminFeedbackFormDetail | null> {
		const item = await loadFormListItemById(db, formId);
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

	async function loadRulesForForm(
		db: Db,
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
			.where(eq(feedbackTriggerRule.formId, formId))
			.orderBy(
				desc(feedbackTriggerRule.createdAt),
				desc(feedbackTriggerRule.id),
			);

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

	async function loadRuleViewById(
		db: Db,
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
			.where(eq(feedbackTriggerRule.id, ruleId))
			.limit(1);
		if (!row) return null;

		const [agg] = await db
			.select({ count: sql<number>`count(*)` })
			.from(feedbackDispatch)
			.where(
				and(
					eq(feedbackDispatch.triggerRuleId, ruleId),
					sql`${feedbackDispatch.status} != 'cancelled'`,
				),
			);

		return toAdminFeedbackRuleView(row, Number(agg?.count ?? 0));
	}

	async function loadRulesByIds(
		db: Db,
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
				.innerJoin(
					feedbackForm,
					eq(feedbackTriggerRule.formId, feedbackForm.id),
				)
				.leftJoin(organization, eq(feedbackTriggerRule.orgId, organization.id))
				.leftJoin(classTable, eq(feedbackTriggerRule.classId, classTable.id))
				.where(inArray(feedbackTriggerRule.id, slice));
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

	async function findConflictingForeignQuestionId(
		db: Db,
		questionIds: readonly string[],
		excludeFormId?: string,
	): Promise<string | null> {
		const uniqueIds = [...new Set(questionIds.filter(Boolean))];
		for (let i = 0; i < uniqueIds.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
			const slice = uniqueIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
			const whereClause =
				excludeFormId !== undefined
					? and(
							inArray(feedbackQuestion.id, slice),
							ne(feedbackQuestion.formId, excludeFormId),
						)
					: inArray(feedbackQuestion.id, slice);
			const [conflict] = await db
				.select({ id: feedbackQuestion.id })
				.from(feedbackQuestion)
				.where(whereClause)
				.limit(1);
			if (conflict) return conflict.id;
		}
		return null;
	}

	async function loadBatchViews(
		db: Db,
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
				.where(inArray(feedbackDispatch.manualBatchId, slice))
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
				})
				.from(classTable)
				.innerJoin(organization, eq(classTable.orgId, organization.id))
				.where(inArray(classTable.id, slice));
			for (const cls of clsRows) {
				classInfoMap.set(cls.id, cls);
			}
		}

		return rows.map((r) => {
			const targetClassIds = parseStringArray(r.batch.targetClassIdsJson);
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

	// ---- 1. GET /forms ----
	router.get("/forms", async (c) => {
		const pagination = parsePagination(c);
		if (!pagination.ok) return pagination.response;

		const rawStatus = c.req.query("status");
		const statusConditions: SQL[] = [];
		if (rawStatus !== undefined && rawStatus !== "" && rawStatus !== "all") {
			if (!(FEEDBACK_FORM_STATUSES as readonly string[]).includes(rawStatus)) {
				return c.json({ error: "Trạng thái lọc không hợp lệ." }, 400);
			}
			statusConditions.push(
				eq(feedbackForm.status, rawStatus as FeedbackFormStatus),
			);
		}

		const rawOrgId = c.req.query("orgId")?.trim();
		if (rawOrgId) {
			if (rawOrgId === "__global__") {
				statusConditions.push(isNull(feedbackForm.orgId));
			} else {
				statusConditions.push(eq(feedbackForm.orgId, rawOrgId));
			}
		}

		const searchQ = parseSearchQuery(c.req.query("q"));
		if (!searchQ.ok) return c.json({ error: searchQ.error }, 400);
		if (searchQ.value) {
			const q = searchQ.value;
			statusConditions.push(
				or(
					sql`instr(lower(${feedbackForm.title}), lower(${q})) > 0`,
					sql`instr(lower(${feedbackForm.description}), lower(${q})) > 0`,
				) as SQL,
			);
		}

		const whereClause =
			statusConditions.length > 0 ? and(...statusConditions) : undefined;
		const db = withDb();

		const [countRow] = await db
			.select({ total: sql<number>`count(*)` })
			.from(feedbackForm)
			.where(whereClause);
		const total = Number(countRow?.total ?? 0);

		const rows = await db
			.select({
				form: feedbackForm,
				orgName: organization.name,
			})
			.from(feedbackForm)
			.leftJoin(organization, eq(feedbackForm.orgId, organization.id))
			.where(whereClause)
			.orderBy(desc(feedbackForm.updatedAt), desc(feedbackForm.id))
			.limit(pagination.pageSize)
			.offset(pagination.offset);

		const formIds = rows.map((r) => r.form.id);
		const stats = await loadFormStatsMap(db, formIds);

		const items: AdminFeedbackFormListItem[] = rows.map((r) => {
			const counts = stats.dispatchCountsByForm.get(r.form.id) ?? {
				pending: 0,
				submitted: 0,
				dismissed: 0,
				cancelled: 0,
			};
			const totalDispatches =
				counts.pending + counts.submitted + counts.dismissed;
			return {
				id: r.form.id,
				orgId: r.form.orgId,
				orgName: r.orgName ?? null,
				title: r.form.title,
				description: r.form.description,
				status: r.form.status,
				allowSkip: Boolean(r.form.allowSkip),
				version: r.form.version,
				questionCount: r.form.questionCount,
				activeRuleCount: stats.activeRulesByForm.get(r.form.id) ?? 0,
				pendingDispatchCount: counts.pending,
				submittedCount: counts.submitted,
				dismissedCount: counts.dismissed,
				cancelledCount: counts.cancelled,
				totalDispatches,
				responseCount: stats.responseCountsByForm.get(r.form.id) ?? 0,
				responseRate: computeResponseRate(counts.submitted, totalDispatches),
				createdByEmail: r.form.createdByEmail,
				updatedByEmail: r.form.updatedByEmail,
				createdAt: toIsoRequired(r.form.createdAt),
				updatedAt: toIsoRequired(r.form.updatedAt),
			};
		});

		return c.json({
			items,
			total,
			page: pagination.page,
			pageSize: pagination.pageSize,
		});
	});

	// ---- 2. POST /forms ----
	router.post("/forms", async (c) => {
		const parsed = await readJsonBody(c, adminFeedbackFormCreateSchema, {
			mapEmptyActiveFormTo422: true,
		});
		if (!parsed.ok) return parsed.response;

		const adminSession = await deps.getSessionUser(c.req.raw.headers);
		if (!adminSession) return c.json({ error: "unauthorized" }, 401);

		const db = withDb();
		if (parsed.data.orgId !== null) {
			const [orgRow] = await db
				.select({ id: organization.id })
				.from(organization)
				.where(eq(organization.id, parsed.data.orgId))
				.limit(1);
			if (!orgRow) {
				return c.json(
					{
						error: "Không tìm thấy tổ chức.",
						code: FEEDBACK_ERROR_CODES.ORG_NOT_FOUND,
					},
					404,
				);
			}
		}

		const conflictingQuestionId = await findConflictingForeignQuestionId(
			db,
			parsed.data.questions.map((q) => q.id),
		);
		if (conflictingQuestionId) {
			return c.json({ error: "ID câu hỏi đã tồn tại ở biểu mẫu khác." }, 400);
		}

		const now = getNow();
		const formId = crypto.randomUUID();
		const adminEmail = adminSession.email ?? "";
		const stmts: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			db.insert(feedbackForm).values({
				id: formId,
				orgId: parsed.data.orgId,
				title: parsed.data.title,
				description: parsed.data.description,
				status: parsed.data.status,
				allowSkip: parsed.data.allowSkip,
				version: 1,
				questionCount: parsed.data.questions.length,
				createdByUserId: adminSession.userId,
				createdByEmail: adminEmail,
				updatedByUserId: adminSession.userId,
				updatedByEmail: adminEmail,
				createdAt: now,
				updatedAt: now,
			}),
			...parsed.data.questions.map((q, idx) =>
				db
					.insert(feedbackQuestion)
					.values(serializeQuestionRow(formId, idx, q, now)),
			),
		];
		await db.batch(stmts);

		const form = await loadFormDetailById(db, formId);
		return c.json({ form }, 201);
	});

	// ---- 3. GET /forms/:formId ----
	router.get("/forms/:formId", async (c) => {
		const formId = c.req.param("formId");
		const db = withDb();
		const form = await loadFormDetailById(db, formId);
		if (!form) {
			return c.json(
				{
					error: "Không tìm thấy form khảo sát.",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_FOUND,
				},
				404,
			);
		}
		const rules = await loadRulesForForm(db, formId);
		return c.json({ form, rules });
	});

	// ---- 4. PUT /forms/:formId ----
	router.put("/forms/:formId", async (c) => {
		const formId = c.req.param("formId");
		const parsed = await readJsonBody(c, adminFeedbackFormUpdateSchema);
		if (!parsed.ok) return parsed.response;

		const adminSession = await deps.getSessionUser(c.req.raw.headers);
		if (!adminSession) return c.json({ error: "unauthorized" }, 401);

		const db = withDb();
		const [existing] = await db
			.select()
			.from(feedbackForm)
			.where(eq(feedbackForm.id, formId))
			.limit(1);
		if (!existing) {
			return c.json(
				{
					error: "Không tìm thấy form khảo sát.",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_FOUND,
				},
				404,
			);
		}

		if (existing.version !== parsed.data.expectedVersion) {
			return c.json(
				{
					error: "Form đã được chỉnh sửa ở phiên khác, vui lòng tải lại.",
					code: FEEDBACK_ERROR_CODES.FORM_VERSION_CONFLICT,
					latestVersion: existing.version,
				},
				409,
			);
		}

		if (
			existing.status === "active" &&
			parsed.data.questions.length < FEEDBACK_LIMITS.QUESTIONS_MIN
		) {
			return c.json(
				{
					error: FEEDBACK_EMPTY_ACTIVE_FORM_MESSAGE,
					code: FEEDBACK_ERROR_CODES.FORM_EMPTY_QUESTIONS,
				},
				422,
			);
		}

		if (parsed.data.orgId !== null) {
			const [orgRow] = await db
				.select({ id: organization.id })
				.from(organization)
				.where(eq(organization.id, parsed.data.orgId))
				.limit(1);
			if (!orgRow) {
				return c.json(
					{
						error: "Không tìm thấy tổ chức.",
						code: FEEDBACK_ERROR_CODES.ORG_NOT_FOUND,
					},
					404,
				);
			}
		}

		if (parsed.data.orgId !== existing.orgId && parsed.data.orgId !== null) {
			const incompatibleRules = await db
				.select({
					id: feedbackTriggerRule.id,
					scope: feedbackTriggerRule.scope,
					orgId: feedbackTriggerRule.orgId,
				})
				.from(feedbackTriggerRule)
				.where(eq(feedbackTriggerRule.formId, formId));

			const hasConflict = incompatibleRules.some(
				(r) =>
					r.scope === "global" ||
					(r.orgId !== null && r.orgId !== parsed.data.orgId),
			);
			if (hasConflict) {
				return c.json(
					{
						error:
							"Không thể đổi tổ chức của form vì đã có quy tắc tự động thuộc phạm vi khác.",
						code: FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH,
					},
					400,
				);
			}
		}

		// Decision 3: Khóa đổi `type` của các câu hỏi đã tồn tại khi form đã có phản hồi.
		const [hasResp] = await db
			.select({ id: feedbackResponse.id })
			.from(feedbackResponse)
			.where(eq(feedbackResponse.formId, formId))
			.limit(1);
		if (hasResp) {
			const existingQuestions = await db
				.select({ id: feedbackQuestion.id, type: feedbackQuestion.type })
				.from(feedbackQuestion)
				.where(eq(feedbackQuestion.formId, formId));
			const existingTypeMap = new Map(
				existingQuestions.map((q) => [q.id, q.type]),
			);
			for (const q of parsed.data.questions) {
				const oldType = existingTypeMap.get(q.id);
				if (oldType !== undefined && oldType !== q.type) {
					return c.json(
						{
							error: "Không thể thay đổi loại câu hỏi đã có dữ liệu phản hồi.",
							code: FEEDBACK_ERROR_CODES.FORM_QUESTION_TYPE_LOCKED,
							questionId: q.id,
						},
						409,
					);
				}
			}
		}

		const conflictingQuestionId = await findConflictingForeignQuestionId(
			db,
			parsed.data.questions.map((q) => q.id),
			formId,
		);
		if (conflictingQuestionId) {
			return c.json({ error: "ID câu hỏi đã tồn tại ở biểu mẫu khác." }, 400);
		}

		const now = getNow();
		const adminEmail = adminSession.email ?? "";
		const nextVersion = parsed.data.expectedVersion + 1;

		const stmts: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			db
				.update(feedbackForm)
				.set({
					orgId: parsed.data.orgId,
					title: sql`CASE WHEN ${feedbackForm.version} = ${parsed.data.expectedVersion} THEN ${parsed.data.title} ELSE NULL END`,
					description: parsed.data.description,
					allowSkip: parsed.data.allowSkip,
					version: nextVersion,
					questionCount: parsed.data.questions.length,
					updatedByUserId: adminSession.userId,
					updatedByEmail: adminEmail,
					updatedAt: now,
				})
				.where(eq(feedbackForm.id, formId)),
			db.delete(feedbackQuestion).where(eq(feedbackQuestion.formId, formId)),
			...parsed.data.questions.map((q, idx) =>
				db
					.insert(feedbackQuestion)
					.values(serializeQuestionRow(formId, idx, q, now)),
			),
		];

		try {
			await db.batch(stmts);
		} catch (err) {
			if (isConstraintError(err)) {
				const [after] = await db
					.select({ version: feedbackForm.version })
					.from(feedbackForm)
					.where(eq(feedbackForm.id, formId))
					.limit(1);
				if (!after) {
					return c.json(
						{
							error: "Không tìm thấy form khảo sát.",
							code: FEEDBACK_ERROR_CODES.FORM_NOT_FOUND,
						},
						404,
					);
				}
				if (
					after.version === parsed.data.expectedVersion &&
					isUniqueConstraintError(err)
				) {
					return c.json(
						{ error: "ID câu hỏi đã tồn tại ở biểu mẫu khác." },
						400,
					);
				}
				return c.json(
					{
						error: "Form đã được chỉnh sửa ở phiên khác, vui lòng tải lại.",
						code: FEEDBACK_ERROR_CODES.FORM_VERSION_CONFLICT,
						latestVersion: after.version,
					},
					409,
				);
			}
			throw err;
		}

		const form = await loadFormDetailById(db, formId);
		return c.json({ form });
	});

	// ---- 5. POST /forms/:formId/duplicate ----
	router.post("/forms/:formId/duplicate", async (c) => {
		const formId = c.req.param("formId");
		const adminSession = await deps.getSessionUser(c.req.raw.headers);
		if (!adminSession) return c.json({ error: "unauthorized" }, 401);

		const db = withDb();
		const [existing] = await db
			.select()
			.from(feedbackForm)
			.where(eq(feedbackForm.id, formId))
			.limit(1);
		if (!existing) {
			return c.json(
				{
					error: "Không tìm thấy form khảo sát.",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_FOUND,
				},
				404,
			);
		}

		const questionRows = await db
			.select()
			.from(feedbackQuestion)
			.where(eq(feedbackQuestion.formId, formId))
			.orderBy(asc(feedbackQuestion.position), asc(feedbackQuestion.id));

		const suffix = " (Bản sao)";
		const maxBaseLen = FEEDBACK_LIMITS.TITLE_MAX - suffix.length;
		const trimmedBase = existing.title.trim().slice(0, maxBaseLen).trimEnd();
		const newTitle = `${trimmedBase || "Form khảo sát"}${suffix}`;

		const now = getNow();
		const newFormId = crypto.randomUUID();
		const adminEmail = adminSession.email ?? "";

		const duplicatedQuestions = questionRows.map((row, idx) => {
			let newOptionsJson: string | null = null;
			if (row.type === "single_choice" || row.type === "multiple_choice") {
				const opts = parseQuestionOptions(row.optionsJson).map((opt) => ({
					id: crypto.randomUUID(),
					label: opt.label,
				}));
				newOptionsJson = JSON.stringify(opts);
			}
			return {
				id: crypto.randomUUID(),
				formId: newFormId,
				position: idx,
				type: row.type,
				label: row.label,
				description: row.description,
				required: Boolean(row.required),
				optionsJson: newOptionsJson,
				configJson: row.configJson,
				createdAt: now,
				updatedAt: now,
			};
		});

		const stmts: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			db.insert(feedbackForm).values({
				id: newFormId,
				orgId: existing.orgId,
				title: newTitle,
				description: existing.description,
				status: "draft",
				allowSkip: Boolean(existing.allowSkip),
				version: 1,
				questionCount: duplicatedQuestions.length,
				createdByUserId: adminSession.userId,
				createdByEmail: adminEmail,
				updatedByUserId: adminSession.userId,
				updatedByEmail: adminEmail,
				createdAt: now,
				updatedAt: now,
			}),
			...duplicatedQuestions.map((q) => db.insert(feedbackQuestion).values(q)),
		];
		await db.batch(stmts);

		const form = await loadFormDetailById(db, newFormId);
		return c.json({ form }, 201);
	});

	// ---- 6. PATCH /forms/:formId/status ----
	router.patch("/forms/:formId/status", async (c) => {
		const formId = c.req.param("formId");
		const parsed = await readJsonBody(c, adminFeedbackFormStatusPatchSchema);
		if (!parsed.ok) return parsed.response;

		const adminSession = await deps.getSessionUser(c.req.raw.headers);
		if (!adminSession) return c.json({ error: "unauthorized" }, 401);

		const db = withDb();
		const [existing] = await db
			.select()
			.from(feedbackForm)
			.where(eq(feedbackForm.id, formId))
			.limit(1);
		if (!existing) {
			return c.json(
				{
					error: "Không tìm thấy form khảo sát.",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_FOUND,
				},
				404,
			);
		}

		if (existing.status !== "draft" && parsed.data.status === "draft") {
			return c.json(
				{
					error:
						"Không thể chuyển biểu mẫu đã kích hoạt hoặc lưu trữ về trạng thái nháp.",
				},
				409,
			);
		}

		if (parsed.data.status === "active") {
			const [qCountRow] = await db
				.select({ count: sql<number>`count(*)` })
				.from(feedbackQuestion)
				.where(eq(feedbackQuestion.formId, formId));
			const actualCount = Number(qCountRow?.count ?? 0);
			if (
				existing.questionCount < FEEDBACK_LIMITS.QUESTIONS_MIN ||
				actualCount < FEEDBACK_LIMITS.QUESTIONS_MIN
			) {
				return c.json(
					{
						error: FEEDBACK_EMPTY_ACTIVE_FORM_MESSAGE,
						code: FEEDBACK_ERROR_CODES.FORM_EMPTY_QUESTIONS,
					},
					422,
				);
			}
		}

		const now = getNow();
		const adminEmail = adminSession.email ?? "";

		if (parsed.data.status === "archived") {
			// Decision 3: lưu trữ nguyên tử — tắt mọi rule & chuyển toàn bộ pending sang cancelled.
			await db.batch([
				db
					.update(feedbackForm)
					.set({
						status: "archived",
						updatedByUserId: adminSession.userId,
						updatedByEmail: adminEmail,
						updatedAt: now,
					})
					.where(eq(feedbackForm.id, formId)),
				db
					.update(feedbackTriggerRule)
					.set({ enabled: false, updatedAt: now })
					.where(eq(feedbackTriggerRule.formId, formId)),
				db
					.update(feedbackDispatch)
					.set({
						status: "cancelled",
						cancelledAt: now,
						snoozedSessionId: null,
						snoozedAt: null,
					})
					.where(
						and(
							eq(feedbackDispatch.formId, formId),
							eq(feedbackDispatch.status, "pending"),
						),
					),
			]);
		} else if (
			existing.status !== "active" &&
			parsed.data.status === "active"
		) {
			// P1-1: Forward-only khi kích hoạt draft/archived -> active: reset effectiveFrom cho các rule đang bật.
			await db.batch([
				db
					.update(feedbackForm)
					.set({
						status: "active",
						updatedByUserId: adminSession.userId,
						updatedByEmail: adminEmail,
						updatedAt: now,
					})
					.where(eq(feedbackForm.id, formId)),
				db
					.update(feedbackTriggerRule)
					.set({
						effectiveFrom: now,
						updatedAt: now,
					})
					.where(
						and(
							eq(feedbackTriggerRule.formId, formId),
							eq(feedbackTriggerRule.enabled, true),
						),
					),
			]);
		} else {
			await db
				.update(feedbackForm)
				.set({
					status: parsed.data.status,
					updatedByUserId: adminSession.userId,
					updatedByEmail: adminEmail,
					updatedAt: now,
				})
				.where(eq(feedbackForm.id, formId));
		}

		const form = await loadFormDetailById(db, formId);
		return c.json({ form });
	});

	// ---- 7. DELETE /forms/:formId ----
	router.delete("/forms/:formId", async (c) => {
		const formId = c.req.param("formId");
		const db = withDb();

		const deleted = await db
			.delete(feedbackForm)
			.where(
				and(
					eq(feedbackForm.id, formId),
					sql`NOT EXISTS (SELECT 1 FROM ${feedbackDispatch} WHERE ${feedbackDispatch.formId} = ${formId})`,
					sql`NOT EXISTS (SELECT 1 FROM ${feedbackResponse} WHERE ${feedbackResponse.formId} = ${formId})`,
				),
			)
			.returning({ id: feedbackForm.id });

		if (deleted.length === 0) {
			const [stillExists] = await db
				.select({ id: feedbackForm.id })
				.from(feedbackForm)
				.where(eq(feedbackForm.id, formId))
				.limit(1);
			if (!stillExists) {
				return c.json(
					{
						error: "Không tìm thấy form khảo sát.",
						code: FEEDBACK_ERROR_CODES.FORM_NOT_FOUND,
					},
					404,
				);
			}
			return c.json(
				{
					error:
						"Form đã có lịch sử phát hoặc phản hồi, không thể xóa vĩnh viễn. Vui lòng chuyển sang lưu trữ.",
					code: FEEDBACK_ERROR_CODES.FORM_IN_USE,
				},
				409,
			);
		}

		return c.json({ deleted: true, id: formId });
	});

	// ---- 8. GET /forms/:formId/rules ----
	router.get("/forms/:formId/rules", async (c) => {
		const formId = c.req.param("formId");
		const db = withDb();
		const [formRow] = await db
			.select({ id: feedbackForm.id })
			.from(feedbackForm)
			.where(eq(feedbackForm.id, formId))
			.limit(1);
		if (!formRow) {
			return c.json(
				{
					error: "Không tìm thấy form khảo sát.",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_FOUND,
				},
				404,
			);
		}
		const rules = await loadRulesForForm(db, formId);
		return c.json({ rules });
	});

	/**
	 * Biểu mẫu dùng chung không áp dụng cho trung tâm trong bảng `center`, dù gửi
	 * tay hay gửi tự động. Trả về lỗi khi có ít nhất một org như vậy.
	 */
	async function refuseSharedFormForCenters(
		c: Context,
		db: Db,
		formOrgId: string | null,
		orgIds: readonly (string | null)[],
	): Promise<Response | null> {
		const targets = [...new Set(orgIds.filter((id) => id !== null))];
		if (formOrgId !== null || targets.length === 0) return null;
		const [found] = await db
			.select({ orgId: center.orgId })
			.from(center)
			.where(
				sql`${center.orgId} IN (SELECT value FROM json_each(${JSON.stringify(targets)}))`,
			)
			.limit(1);
		return found
			? c.json(
					{
						error:
							"Biểu mẫu dùng chung không áp dụng cho trung tâm. Hãy tạo biểu mẫu riêng cho trung tâm đó.",
						code: FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH,
					},
					400,
				)
			: null;
	}

	async function validateRuleOrgAndClassScope(
		db: Db,
		formOrgId: string | null,
		input: {
			scope: FeedbackRuleScope;
			orgId: string | null;
			classId: string | null;
		},
	): Promise<Response | null> {
		if (formOrgId !== null) {
			if (input.scope === "global" || input.orgId !== formOrgId) {
				return new Response(
					JSON.stringify({
						error: "Phạm vi quy tắc không khớp với tổ chức của form.",
						code: FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH,
					}),
					{
						status: 400,
						headers: { "Content-Type": "application/json" },
					},
				);
			}
		}

		if (input.orgId !== null) {
			const [orgRow] = await db
				.select({ id: organization.id })
				.from(organization)
				.where(eq(organization.id, input.orgId))
				.limit(1);
			if (!orgRow) {
				return new Response(
					JSON.stringify({
						error: "Không tìm thấy tổ chức.",
						code: FEEDBACK_ERROR_CODES.ORG_NOT_FOUND,
					}),
					{
						status: 404,
						headers: { "Content-Type": "application/json" },
					},
				);
			}
		}

		if (input.classId !== null) {
			const [clsRow] = await db
				.select({ id: classTable.id, orgId: classTable.orgId })
				.from(classTable)
				.where(eq(classTable.id, input.classId))
				.limit(1);
			if (!clsRow) {
				return new Response(
					JSON.stringify({
						error: "Không tìm thấy lớp học.",
						code: FEEDBACK_ERROR_CODES.CLASS_NOT_FOUND,
					}),
					{
						status: 404,
						headers: { "Content-Type": "application/json" },
					},
				);
			}
			if (clsRow.orgId !== input.orgId) {
				return new Response(
					JSON.stringify({
						error: "Lớp học không thuộc tổ chức đã chọn.",
						code: FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH,
					}),
					{
						status: 400,
						headers: { "Content-Type": "application/json" },
					},
				);
			}
		}
		return null;
	}

	// ---- 9. POST /forms/:formId/rules ----
	router.post("/forms/:formId/rules", async (c) => {
		const formId = c.req.param("formId");
		const parsed = await readJsonBody(c, adminFeedbackRuleCreateSchema);
		if (!parsed.ok) return parsed.response;

		const adminSession = await deps.getSessionUser(c.req.raw.headers);
		if (!adminSession) return c.json({ error: "unauthorized" }, 401);

		const db = withDb();
		const [formRow] = await db
			.select({
				id: feedbackForm.id,
				orgId: feedbackForm.orgId,
				status: feedbackForm.status,
			})
			.from(feedbackForm)
			.where(eq(feedbackForm.id, formId))
			.limit(1);
		if (!formRow) {
			return c.json(
				{
					error: "Không tìm thấy form khảo sát.",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_FOUND,
				},
				404,
			);
		}
		if (formRow.status === "archived") {
			return c.json(
				{
					error: "Không thể thêm quy tắc cho form đã lưu trữ.",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_ACTIVE,
				},
				409,
			);
		}

		const scopeError = await validateRuleOrgAndClassScope(db, formRow.orgId, {
			scope: parsed.data.scope,
			orgId: parsed.data.orgId,
			classId: parsed.data.classId,
		});
		if (scopeError) return scopeError;

		const uniquenessKey = buildFeedbackRuleUniquenessKey({
			formId,
			scope: parsed.data.scope,
			orgId: parsed.data.orgId,
			classId: parsed.data.classId,
			classType: parsed.data.classType,
			triggerType: parsed.data.triggerType,
			milestoneSessionNumber: parsed.data.milestoneSessionNumber,
		});
		const now = getNow();
		const ruleId = crypto.randomUUID();
		const adminEmail = adminSession.email ?? "";

		try {
			await db.insert(feedbackTriggerRule).values({
				id: ruleId,
				formId,
				triggerType: parsed.data.triggerType,
				milestoneSessionNumber: parsed.data.milestoneSessionNumber,
				scope: parsed.data.scope,
				orgId: parsed.data.orgId,
				classId: parsed.data.classId,
				classType: parsed.data.classType,
				uniquenessKey,
				enabled: parsed.data.enabled,
				effectiveFrom: now,
				createdByUserId: adminSession.userId,
				createdByEmail: adminEmail,
				createdAt: now,
				updatedAt: now,
			});
		} catch (err) {
			if (isUniqueConstraintError(err)) {
				return c.json(
					{
						error: "Quy tắc tự động này đã tồn tại.",
						code: FEEDBACK_ERROR_CODES.RULE_DUPLICATE,
					},
					409,
				);
			}
			throw err;
		}

		const rule = await loadRuleViewById(db, ruleId);
		return c.json({ rule }, 201);
	});

	// ---- 10. POST /forms/:formId/rules/batch ----
	router.post("/forms/:formId/rules/batch", async (c) => {
		const formId = c.req.param("formId");
		const parsed = await readJsonBody(c, adminFeedbackRuleBatchCreateSchema);
		if (!parsed.ok) return parsed.response;

		const adminSession = await deps.getSessionUser(c.req.raw.headers);
		if (!adminSession) return c.json({ error: "unauthorized" }, 401);

		const db = withDb();
		const [formRow] = await db
			.select({
				id: feedbackForm.id,
				orgId: feedbackForm.orgId,
				status: feedbackForm.status,
			})
			.from(feedbackForm)
			.where(eq(feedbackForm.id, formId))
			.limit(1);
		if (!formRow) {
			return c.json(
				{
					error: "Không tìm thấy form khảo sát.",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_FOUND,
				},
				404,
			);
		}
		if (formRow.status === "archived") {
			return c.json(
				{
					error: "Không thể thêm quy tắc cho form đã lưu trữ.",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_ACTIVE,
				},
				409,
			);
		}

		const input = parsed.data;
		if (input.orgId !== null) {
			const [orgRow] = await db
				.select({ id: organization.id })
				.from(organization)
				.where(eq(organization.id, input.orgId))
				.limit(1);
			if (!orgRow) {
				return c.json(
					{
						error: "Không tìm thấy tổ chức.",
						code: FEEDBACK_ERROR_CODES.ORG_NOT_FOUND,
					},
					404,
				);
			}
			if (formRow.orgId !== null && formRow.orgId !== input.orgId) {
				return c.json(
					{
						error: "Phạm vi tổ chức không khớp với tổ chức của form.",
						code: FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH,
					},
					400,
				);
			}
		}

		type ScopeTarget = {
			scope: FeedbackRuleScope;
			orgId: string | null;
			classId: string | null;
			classType: FeedbackRuleClassType | null;
		};
		const scopeTargets: ScopeTarget[] = [];

		if (input.scopeType === "all_classes") {
			const resolvedOrgId = input.orgId ?? formRow.orgId;
			if (formRow.orgId !== null && resolvedOrgId !== formRow.orgId) {
				return c.json(
					{
						error: "Phạm vi quy tắc không khớp với tổ chức của form.",
						code: FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH,
					},
					400,
				);
			}
			scopeTargets.push({
				scope: resolvedOrgId === null ? "global" : "org",
				orgId: resolvedOrgId,
				classId: null,
				classType: null,
			});
		} else if (input.scopeType === "class_type") {
			const resolvedOrgId = input.orgId ?? formRow.orgId;
			if (formRow.orgId !== null && resolvedOrgId !== formRow.orgId) {
				return c.json(
					{
						error: "Phạm vi quy tắc không khớp với tổ chức của form.",
						code: FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH,
					},
					400,
				);
			}
			for (const ct of input.classTypes ?? []) {
				scopeTargets.push({
					scope: resolvedOrgId === null ? "global" : "org",
					orgId: resolvedOrgId,
					classId: null,
					classType: ct,
				});
			}
		} else {
			const requestedClassIds = input.classIds ?? [];
			const loadedClasses: Array<{ id: string; orgId: string }> = [];
			for (
				let i = 0;
				i < requestedClassIds.length;
				i += FEEDBACK_D1_IN_ARRAY_CHUNK
			) {
				const slice = requestedClassIds.slice(
					i,
					i + FEEDBACK_D1_IN_ARRAY_CHUNK,
				);
				const clsRows = await db
					.select({ id: classTable.id, orgId: classTable.orgId })
					.from(classTable)
					.where(inArray(classTable.id, slice));
				loadedClasses.push(...clsRows);
			}
			if (loadedClasses.length !== requestedClassIds.length) {
				return c.json(
					{
						error: "Không tìm thấy lớp học đã chọn.",
						code: FEEDBACK_ERROR_CODES.CLASS_NOT_FOUND,
					},
					404,
				);
			}
			const classById = new Map(loadedClasses.map((cls) => [cls.id, cls]));
			for (const cid of requestedClassIds) {
				const cls = classById.get(cid);
				if (!cls) continue;
				if (
					(input.orgId !== null && cls.orgId !== input.orgId) ||
					(formRow.orgId !== null && cls.orgId !== formRow.orgId)
				) {
					return c.json(
						{
							error: "Lớp học không thuộc tổ chức hợp lệ của quy tắc/form.",
							code: FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH,
						},
						400,
					);
				}
				scopeTargets.push({
					scope: "class",
					orgId: cls.orgId,
					classId: cls.id,
					classType: null,
				});
			}
		}

		const sharedFormError = await refuseSharedFormForCenters(
			c,
			db,
			formRow.orgId,
			scopeTargets.map((target) => target.orgId),
		);
		if (sharedFormError) return sharedFormError;

		const milestones: Array<number | null> =
			input.triggerType === "session_milestone"
				? [...(input.milestoneSessionNumbers ?? [])]
				: [null];

		const candidates: Array<{
			milestoneSessionNumber: number | null;
			target: ScopeTarget;
			uniquenessKey: string;
		}> = [];
		for (const milestone of milestones) {
			for (const target of scopeTargets) {
				const uniquenessKey = buildFeedbackRuleUniquenessKey({
					formId,
					scope: target.scope,
					orgId: target.orgId,
					classId: target.classId,
					classType: target.classType,
					triggerType: input.triggerType,
					milestoneSessionNumber: milestone,
				});
				candidates.push({
					milestoneSessionNumber: milestone,
					target,
					uniquenessKey,
				});
			}
		}

		const existingKeys = new Set<string>();
		const allKeys = candidates.map((cand) => cand.uniquenessKey);
		for (let i = 0; i < allKeys.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
			const slice = allKeys.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
			const existingRows = await db
				.select({ uniquenessKey: feedbackTriggerRule.uniquenessKey })
				.from(feedbackTriggerRule)
				.where(inArray(feedbackTriggerRule.uniquenessKey, slice));
			for (const row of existingRows) {
				existingKeys.add(row.uniquenessKey);
			}
		}

		const toInsert = candidates.filter(
			(cand) => !existingKeys.has(cand.uniquenessKey),
		);
		if (toInsert.length === 0) {
			return c.json(
				{
					error: "Tất cả quy tắc được chọn đã tồn tại.",
					code: FEEDBACK_ERROR_CODES.RULE_DUPLICATE,
				},
				409,
			);
		}

		const now = getNow();
		const adminEmail = adminSession.email ?? "";
		const insertedIds: string[] = [];

		for (let i = 0; i < toInsert.length; i += FEEDBACK_D1_BATCH_CHUNK) {
			const slice = toInsert.slice(i, i + FEEDBACK_D1_BATCH_CHUNK);
			const [firstStmt, ...restStmts] = slice.map((cand) =>
				db
					.insert(feedbackTriggerRule)
					.values({
						id: crypto.randomUUID(),
						formId,
						triggerType: input.triggerType,
						milestoneSessionNumber: cand.milestoneSessionNumber,
						scope: cand.target.scope,
						orgId: cand.target.orgId,
						classId: cand.target.classId,
						classType: cand.target.classType,
						uniquenessKey: cand.uniquenessKey,
						enabled: input.enabled,
						effectiveFrom: now,
						createdByUserId: adminSession.userId,
						createdByEmail: adminEmail,
						createdAt: now,
						updatedAt: now,
					})
					.onConflictDoNothing()
					.returning({ id: feedbackTriggerRule.id }),
			);
			if (!firstStmt) continue;
			const batchRes = await db.batch([firstStmt, ...restStmts]);
			for (const resRows of batchRes) {
				for (const r of resRows as Array<{ id: string }>) {
					insertedIds.push(r.id);
				}
			}
		}

		if (insertedIds.length === 0) {
			return c.json(
				{
					error: "Tất cả quy tắc được chọn đã tồn tại.",
					code: FEEDBACK_ERROR_CODES.RULE_DUPLICATE,
				},
				409,
			);
		}

		const rules = await loadRulesByIds(db, insertedIds, {
			defaultTriggeredCountZero: true,
		});

		const body: AdminFeedbackRuleBatchCreateResponse = {
			rules,
			createdCount: insertedIds.length,
			skippedDuplicateCount: candidates.length - insertedIds.length,
		};
		return c.json(body, 201);
	});

	// ---- 11. PATCH /rules/:ruleId ----
	router.patch("/rules/:ruleId", async (c) => {
		const ruleId = c.req.param("ruleId");
		const parsed = await readJsonBody(c, adminFeedbackRuleUpdateSchema);
		if (!parsed.ok) return parsed.response;

		const db = withDb();
		const [existingRow] = await db
			.select({
				rule: feedbackTriggerRule,
				formOrgId: feedbackForm.orgId,
				formStatus: feedbackForm.status,
			})
			.from(feedbackTriggerRule)
			.innerJoin(feedbackForm, eq(feedbackTriggerRule.formId, feedbackForm.id))
			.where(eq(feedbackTriggerRule.id, ruleId))
			.limit(1);
		if (!existingRow) {
			return c.json(
				{
					error: "Không tìm thấy quy tắc tự động.",
					code: FEEDBACK_ERROR_CODES.RULE_NOT_FOUND,
				},
				404,
			);
		}

		const existing = existingRow.rule;
		const nextTriggerType = parsed.data.triggerType ?? existing.triggerType;
		const nextMilestone =
			parsed.data.milestoneSessionNumber !== undefined
				? parsed.data.milestoneSessionNumber
				: nextTriggerType === "course_end"
					? null
					: existing.milestoneSessionNumber;
		const nextScope = parsed.data.scope ?? existing.scope;
		const nextOrgId =
			parsed.data.orgId !== undefined
				? parsed.data.orgId
				: nextScope === "global"
					? null
					: existing.orgId;
		const nextClassId =
			parsed.data.classId !== undefined
				? parsed.data.classId
				: nextScope === "class"
					? existing.classId
					: null;
		const nextClassType =
			parsed.data.classType !== undefined
				? parsed.data.classType
				: nextScope === "class"
					? null
					: existing.classType;
		const nextEnabled = parsed.data.enabled ?? Boolean(existing.enabled);

		if (
			existingRow.formStatus === "archived" &&
			(nextEnabled ||
				parsed.data.triggerType !== undefined ||
				parsed.data.milestoneSessionNumber !== undefined ||
				parsed.data.scope !== undefined ||
				parsed.data.orgId !== undefined ||
				parsed.data.classId !== undefined ||
				parsed.data.classType !== undefined)
		) {
			return c.json(
				{
					error: "Không thể bật hoặc sửa quy tắc khi form đang lưu trữ.",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_ACTIVE,
				},
				409,
			);
		}

		const mergedCheck = z
			.object({
				triggerType: z.enum(["session_milestone", "course_end"]),
				milestoneSessionNumber: z
					.number()
					.int()
					.min(FEEDBACK_LIMITS.MILESTONE_MIN)
					.max(FEEDBACK_LIMITS.MILESTONE_MAX)
					.nullable(),
				scope: z.enum(["global", "org", "class"]),
				orgId: z.string().min(1).nullable(),
				classId: z.string().min(1).nullable(),
				classType: z.enum(["ielts", "communication"]).nullable(),
			})
			.superRefine((val, ctx) => validateTriggerRuleInvariants(val, ctx))
			.safeParse({
				triggerType: nextTriggerType,
				milestoneSessionNumber: nextMilestone,
				scope: nextScope,
				orgId: nextOrgId,
				classId: nextClassId,
				classType: nextClassType ?? null,
			});

		if (!mergedCheck.success) {
			return c.json(
				{
					error:
						mergedCheck.error.issues[0]?.message ??
						"Thông số quy tắc sau cập nhật không hợp lệ.",
				},
				400,
			);
		}

		const scopeError = await validateRuleOrgAndClassScope(
			db,
			existingRow.formOrgId,
			{
				scope: nextScope,
				orgId: nextOrgId,
				classId: nextClassId,
			},
		);
		if (scopeError) return scopeError;
		const sharedFormError = await refuseSharedFormForCenters(
			c,
			db,
			existingRow.formOrgId,
			// Tắt một quy tắc luôn được, kể cả khi nó trỏ tới trung tâm.
			nextEnabled ? [nextOrgId] : [],
		);
		if (sharedFormError) return sharedFormError;

		const nextUniquenessKey = buildFeedbackRuleUniquenessKey({
			formId: existing.formId,
			scope: nextScope,
			orgId: nextOrgId,
			classId: nextClassId,
			classType: nextClassType ?? null,
			triggerType: nextTriggerType,
			milestoneSessionNumber: nextMilestone,
		});

		const now = getNow();
		const reEnabled = !existing.enabled && nextEnabled;
		const ruleParamsChanged = nextUniquenessKey !== existing.uniquenessKey;
		const nextEffectiveFrom =
			reEnabled || ruleParamsChanged ? now : existing.effectiveFrom;

		try {
			await db
				.update(feedbackTriggerRule)
				.set({
					triggerType: nextTriggerType,
					milestoneSessionNumber: nextMilestone,
					scope: nextScope,
					orgId: nextOrgId,
					classId: nextClassId,
					classType: nextClassType ?? null,
					uniquenessKey: nextUniquenessKey,
					enabled: nextEnabled,
					effectiveFrom: nextEffectiveFrom,
					updatedAt: now,
				})
				.where(eq(feedbackTriggerRule.id, ruleId));
		} catch (err) {
			if (isUniqueConstraintError(err)) {
				return c.json(
					{
						error: "Quy tắc tự động bị trùng lặp.",
						code: FEEDBACK_ERROR_CODES.RULE_DUPLICATE,
					},
					409,
				);
			}
			throw err;
		}

		const rule = await loadRuleViewById(db, ruleId);
		return c.json({ rule });
	});

	// ---- 12. DELETE /rules/:ruleId ----
	router.delete("/rules/:ruleId", async (c) => {
		const ruleId = c.req.param("ruleId");
		const db = withDb();
		const deleted = await db
			.delete(feedbackTriggerRule)
			.where(eq(feedbackTriggerRule.id, ruleId))
			.returning({ id: feedbackTriggerRule.id });
		if (deleted.length === 0) {
			return c.json(
				{
					error: "Không tìm thấy quy tắc tự động.",
					code: FEEDBACK_ERROR_CODES.RULE_NOT_FOUND,
				},
				404,
			);
		}
		return c.json({ deleted: true, id: ruleId });
	});

	// ---- 13. GET /targets/orgs ----
	router.get("/targets/orgs", async (c) => {
		const searchQ = parseSearchQuery(c.req.query("q"));
		if (!searchQ.ok) return c.json({ error: searchQ.error }, 400);

		const db = withDb();
		const orgRows = await db
			.select({ id: organization.id, name: organization.name })
			.from(organization)
			.where(
				and(
					searchQ.value
						? sql`instr(lower(${organization.name}), lower(${searchQ.value})) > 0`
						: undefined,
					// Org rỗng của người bị ngưng không phải nơi nhận khảo sát.
					sql`NOT EXISTS (
						SELECT 1 FROM membership_suspension ms
						WHERE ms.holding_org_id = ${organization.id}
					)`,
				),
			)
			.orderBy(asc(organization.name), asc(organization.id));

		const orgIds = orgRows.map((o) => o.id);
		const classCounts = new Map<string, number>();
		const studentCounts = new Map<string, number>();

		for (let i = 0; i < orgIds.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
			const slice = orgIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
			const [clsAgg, stuAgg] = await Promise.all([
				db
					.select({
						orgId: classTable.orgId,
						count: sql<number>`count(*)`,
					})
					.from(classTable)
					.where(
						and(
							inArray(classTable.orgId, slice),
							eq(classTable.status, "active"),
						),
					)
					.groupBy(classTable.orgId),
				db
					.select({
						orgId: student.orgId,
						count: sql<number>`count(*)`,
					})
					.from(student)
					.where(
						and(
							inArray(student.orgId, slice),
							notLike(student.id, "demo-student:%"),
						),
					)
					.groupBy(student.orgId),
			]);
			for (const r of clsAgg) classCounts.set(r.orgId, Number(r.count ?? 0));
			for (const r of stuAgg) studentCounts.set(r.orgId, Number(r.count ?? 0));
		}

		const items: AdminFeedbackTargetOrgItem[] = orgRows.map((o) => ({
			id: o.id,
			name: o.name,
			activeClassCount: classCounts.get(o.id) ?? 0,
			activeStudentCount: studentCounts.get(o.id) ?? 0,
		}));

		return c.json({ items });
	});

	// ---- 14. GET /targets/classes ----
	router.get("/targets/classes", async (c) => {
		const pagination = parsePagination(c);
		if (!pagination.ok) return pagination.response;

		const orgId = c.req.query("orgId")?.trim();
		const statusParam = c.req.query("status")?.trim();
		const searchQ = parseSearchQuery(c.req.query("q"));
		if (!searchQ.ok) return c.json({ error: searchQ.error }, 400);

		const conditions: SQL[] = [];
		if (orgId) conditions.push(eq(classTable.orgId, orgId));
		if (statusParam && statusParam !== "all") {
			if (statusParam !== "active" && statusParam !== "paused") {
				return c.json({ error: "Trạng thái lớp không hợp lệ." }, 400);
			}
			conditions.push(eq(classTable.status, statusParam));
		}
		if (searchQ.value) {
			conditions.push(
				sql`instr(lower(${classTable.name}), lower(${searchQ.value})) > 0`,
			);
		}
		const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
		const db = withDb();

		const [countRow] = await db
			.select({ total: sql<number>`count(*)` })
			.from(classTable)
			.where(whereClause);
		const total = Number(countRow?.total ?? 0);

		const rows = await db
			.select({
				id: classTable.id,
				orgId: classTable.orgId,
				orgName: organization.name,
				name: classTable.name,
				level: classTable.level,
				type: classTable.type,
				status: classTable.status,
				schedulingMode: classTable.schedulingMode,
				sessionsTotal: classTable.sessionsTotal,
			})
			.from(classTable)
			.innerJoin(organization, eq(classTable.orgId, organization.id))
			.where(whereClause)
			.orderBy(asc(classTable.name), asc(classTable.id))
			.limit(pagination.pageSize)
			.offset(pagination.offset);

		const classIds = rows.map((r) => r.id);
		const activeStudentCounts = new Map<string, number>();
		for (let i = 0; i < classIds.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
			const slice = classIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
			const agg = await db
				.select({
					classId: enrollment.classId,
					count: sql<number>`count(*)`,
				})
				.from(enrollment)
				.innerJoin(student, eq(enrollment.studentId, student.id))
				.where(
					and(
						inArray(enrollment.classId, slice),
						eq(enrollment.status, "active"),
						notLike(student.id, "demo-student:%"),
					),
				)
				.groupBy(enrollment.classId);
			for (const a of agg) {
				activeStudentCounts.set(a.classId, Number(a.count ?? 0));
			}
		}

		const items: AdminFeedbackTargetClassItem[] = rows.map((r) => ({
			id: r.id,
			orgId: r.orgId,
			orgName: r.orgName,
			name: r.name,
			level: r.level,
			type: r.type === "communication" ? "communication" : "ielts",
			status: r.status,
			schedulingMode: r.schedulingMode,
			sessionsTotal: r.sessionsTotal,
			activeStudentCount: activeStudentCounts.get(r.id) ?? 0,
		}));

		return c.json({
			items,
			total,
			page: pagination.page,
			pageSize: pagination.pageSize,
		});
	});

	// ---- 15. GET /targets/students ----
	router.get("/targets/students", async (c) => {
		const pagination = parsePagination(c);
		if (!pagination.ok) return pagination.response;

		const orgId = c.req.query("orgId")?.trim();
		const classId = c.req.query("classId")?.trim();
		const searchQ = parseSearchQuery(c.req.query("q"));
		if (!searchQ.ok) return c.json({ error: searchQ.error }, 400);

		const conditions: SQL[] = [notLike(student.id, "demo-student:%")];
		if (orgId) conditions.push(eq(student.orgId, orgId));
		if (classId) {
			conditions.push(
				sql`EXISTS (SELECT 1 FROM ${enrollment} e WHERE e.student_id = ${student.id} AND e.org_id = ${student.orgId} AND e.class_id = ${classId} AND e.status = 'active')`,
			);
		}
		if (searchQ.value) {
			const q = searchQ.value;
			conditions.push(
				or(
					sql`instr(lower(${student.name}), lower(${q})) > 0`,
					sql`instr(lower(${student.email}), lower(${q})) > 0`,
					sql`instr(lower(${student.phone}), lower(${q})) > 0`,
				) as SQL,
			);
		}

		const whereClause = and(...conditions);
		const db = withDb();

		const [countRow] = await db
			.select({ total: sql<number>`count(*)` })
			.from(student)
			.where(whereClause);
		const total = Number(countRow?.total ?? 0);

		const rows = await db
			.select({
				id: student.id,
				orgId: student.orgId,
				orgName: organization.name,
				name: student.name,
				email: student.email,
				phone: student.phone,
			})
			.from(student)
			.innerJoin(organization, eq(student.orgId, organization.id))
			.where(whereClause)
			.orderBy(asc(student.name), asc(student.id))
			.limit(pagination.pageSize)
			.offset(pagination.offset);

		const studentIds = rows.map((r) => r.id);
		const classesByStudent = new Map<
			string,
			Array<{ id: string; name: string }>
		>();
		for (let i = 0; i < studentIds.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
			const slice = studentIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
			const enrRows = await db
				.select({
					studentId: enrollment.studentId,
					classId: classTable.id,
					className: classTable.name,
				})
				.from(enrollment)
				.innerJoin(classTable, eq(enrollment.classId, classTable.id))
				.where(
					and(
						inArray(enrollment.studentId, slice),
						eq(enrollment.status, "active"),
					),
				)
				.orderBy(asc(classTable.name), asc(classTable.id));
			for (const r of enrRows) {
				const list = classesByStudent.get(r.studentId);
				const item = { id: r.classId, name: r.className };
				if (list) list.push(item);
				else classesByStudent.set(r.studentId, [item]);
			}
		}

		const items: AdminFeedbackTargetStudentItem[] = rows.map((r) => ({
			id: r.id,
			orgId: r.orgId,
			orgName: r.orgName,
			name: r.name,
			email: r.email,
			phone: r.phone,
			activeClasses: classesByStudent.get(r.id) ?? [],
		}));

		return c.json({
			items,
			total,
			page: pagination.page,
			pageSize: pagination.pageSize,
		});
	});

	// ---- 16. POST /triggers/manual ----
	router.post("/triggers/manual", async (c) => {
		const parsed = await readJsonBody(c, adminFeedbackManualTriggerSchema);
		if (!parsed.ok) return parsed.response;

		const adminSession = await deps.getSessionUser(c.req.raw.headers);
		if (!adminSession) return c.json({ error: "unauthorized" }, 401);

		const db = withDb();
		const input = parsed.data;
		const [formRow] = await db
			.select({
				id: feedbackForm.id,
				orgId: feedbackForm.orgId,
				status: feedbackForm.status,
				title: feedbackForm.title,
			})
			.from(feedbackForm)
			.where(eq(feedbackForm.id, input.formId))
			.limit(1);
		if (!formRow) {
			return c.json(
				{
					error: "Không tìm thấy form khảo sát.",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_FOUND,
				},
				404,
			);
		}
		if (formRow.status !== "active") {
			return c.json(
				{
					error: "Chỉ có thể gửi thủ công form đang hoạt động (active).",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_ACTIVE,
				},
				409,
			);
		}

		interface ManualTarget {
			studentId: string;
			orgId: string;
			orgName: string;
			classId: string | null;
			className: string | null;
			enrollmentId: string | null;
			manualDedupeKey: string;
		}

		const targets: ManualTarget[] = [];
		const seenTargetKeys = new Set<string>();
		let uniqueClassIds: string[] = [];

		if (input.targetType === "class") {
			uniqueClassIds = [...new Set(input.classIds)];
			const classRows: Array<{
				id: string;
				orgId: string;
				name: string;
				orgName: string;
			}> = [];
			for (
				let i = 0;
				i < uniqueClassIds.length;
				i += FEEDBACK_D1_IN_ARRAY_CHUNK
			) {
				const slice = uniqueClassIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
				const rows = await db
					.select({
						id: classTable.id,
						orgId: classTable.orgId,
						name: classTable.name,
						orgName: organization.name,
					})
					.from(classTable)
					.innerJoin(organization, eq(classTable.orgId, organization.id))
					.where(inArray(classTable.id, slice));
				classRows.push(...rows);
			}
			if (classRows.length !== uniqueClassIds.length) {
				return c.json(
					{
						error: "Không tìm thấy lớp học đã chọn.",
						code: FEEDBACK_ERROR_CODES.CLASS_NOT_FOUND,
					},
					404,
				);
			}
			if (
				formRow.orgId !== null &&
				classRows.some((cls) => cls.orgId !== formRow.orgId)
			) {
				return c.json(
					{
						error: "Lớp học đã chọn không thuộc tổ chức của form.",
						code: FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH,
					},
					400,
				);
			}

			const classMap = new Map(classRows.map((cls) => [cls.id, cls]));
			for (
				let i = 0;
				i < uniqueClassIds.length;
				i += FEEDBACK_D1_IN_ARRAY_CHUNK
			) {
				const slice = uniqueClassIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
				const enrRows = await db
					.select({
						enrollmentId: enrollment.id,
						classId: enrollment.classId,
						studentId: enrollment.studentId,
						orgId: enrollment.orgId,
					})
					.from(enrollment)
					.innerJoin(student, eq(enrollment.studentId, student.id))
					.where(
						and(
							inArray(enrollment.classId, slice),
							eq(enrollment.status, "active"),
							notLike(student.id, "demo-student:%"),
						),
					)
					.orderBy(asc(enrollment.classId), asc(enrollment.studentId));

				for (const r of enrRows) {
					const cls = classMap.get(r.classId);
					if (!cls) continue;
					const manualDedupeKey = `manual:${formRow.id}:${r.studentId}:${cls.id}`;
					const uniquePairKey = `${r.orgId}:${manualDedupeKey}`;
					if (seenTargetKeys.has(uniquePairKey)) continue;
					seenTargetKeys.add(uniquePairKey);
					targets.push({
						studentId: r.studentId,
						orgId: r.orgId,
						orgName: cls.orgName,
						classId: cls.id,
						className: cls.name,
						enrollmentId: r.enrollmentId,
						manualDedupeKey,
					});
				}
			}
		} else {
			const uniqueStudentIds = [...new Set(input.studentIds)];
			const studentRows: Array<{
				id: string;
				orgId: string;
				orgName: string;
			}> = [];
			for (
				let i = 0;
				i < uniqueStudentIds.length;
				i += FEEDBACK_D1_IN_ARRAY_CHUNK
			) {
				const slice = uniqueStudentIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
				const rows = await db
					.select({
						id: student.id,
						orgId: student.orgId,
						orgName: organization.name,
					})
					.from(student)
					.innerJoin(organization, eq(student.orgId, organization.id))
					.where(
						and(
							inArray(student.id, slice),
							notLike(student.id, "demo-student:%"),
						),
					);
				studentRows.push(...rows);
			}
			if (studentRows.length !== uniqueStudentIds.length) {
				return c.json(
					{
						error: "Không tìm thấy một hoặc nhiều học viên đã chọn.",
						code: FEEDBACK_ERROR_CODES.TARGET_NOT_FOUND,
					},
					404,
				);
			}
			if (
				formRow.orgId !== null &&
				studentRows.some((stu) => stu.orgId !== formRow.orgId)
			) {
				return c.json(
					{
						error: "Học viên đã chọn không thuộc tổ chức của form.",
						code: FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH,
					},
					400,
				);
			}

			let contextClass: {
				id: string;
				orgId: string;
				name: string;
			} | null = null;
			const enrollmentByStudent = new Map<string, string>();
			if (input.classId) {
				const [clsRow] = await db
					.select({
						id: classTable.id,
						orgId: classTable.orgId,
						name: classTable.name,
					})
					.from(classTable)
					.where(eq(classTable.id, input.classId))
					.limit(1);
				if (!clsRow) {
					return c.json(
						{
							error: "Không tìm thấy lớp học gắn kèm.",
							code: FEEDBACK_ERROR_CODES.CLASS_NOT_FOUND,
						},
						404,
					);
				}
				if (formRow.orgId !== null && clsRow.orgId !== formRow.orgId) {
					return c.json(
						{
							error: "Lớp học không thuộc tổ chức của form.",
							code: FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH,
						},
						400,
					);
				}
				if (studentRows.some((stu) => stu.orgId !== clsRow.orgId)) {
					return c.json(
						{
							error: "Học viên không cùng tổ chức với lớp học đã chọn.",
							code: FEEDBACK_ERROR_CODES.ORG_SCOPE_MISMATCH,
						},
						400,
					);
				}
				for (
					let i = 0;
					i < uniqueStudentIds.length;
					i += FEEDBACK_D1_IN_ARRAY_CHUNK
				) {
					const slice = uniqueStudentIds.slice(
						i,
						i + FEEDBACK_D1_IN_ARRAY_CHUNK,
					);
					const enrRows = await db
						.select({
							id: enrollment.id,
							studentId: enrollment.studentId,
						})
						.from(enrollment)
						.where(
							and(
								eq(enrollment.classId, clsRow.id),
								eq(enrollment.orgId, clsRow.orgId),
								eq(enrollment.status, "active"),
								inArray(enrollment.studentId, slice),
							),
						);
					for (const e of enrRows) {
						enrollmentByStudent.set(e.studentId, e.id);
					}
				}
				if (enrollmentByStudent.size !== uniqueStudentIds.length) {
					return c.json(
						{
							error: "Một hoặc nhiều học viên chưa ghi danh active trong lớp.",
							code: FEEDBACK_ERROR_CODES.TARGET_NOT_IN_CLASS,
						},
						400,
					);
				}
				contextClass = clsRow;
			}

			const studentMap = new Map(studentRows.map((stu) => [stu.id, stu]));
			for (const stuId of uniqueStudentIds) {
				const stu = studentMap.get(stuId);
				if (!stu) continue;
				const clsId = contextClass?.id ?? null;
				const manualDedupeKey = `manual:${formRow.id}:${stu.id}:${clsId ?? "direct"}`;
				const uniquePairKey = `${stu.orgId}:${manualDedupeKey}`;
				if (seenTargetKeys.has(uniquePairKey)) continue;
				seenTargetKeys.add(uniquePairKey);
				targets.push({
					studentId: stu.id,
					orgId: stu.orgId,
					orgName: stu.orgName,
					classId: clsId,
					className: contextClass?.name ?? null,
					enrollmentId: enrollmentByStudent.get(stu.id) ?? null,
					manualDedupeKey,
				});
			}
		}

		const sharedFormError = await refuseSharedFormForCenters(
			c,
			db,
			formRow.orgId,
			targets.map((target) => target.orgId),
		);
		if (sharedFormError) return sharedFormError;

		const targetedCount = targets.length;
		const uniqueStudentCount = new Set(
			targets.map((t) => `${t.orgId}:${t.studentId}`),
		).size;

		const existingPendingByPair = new Map<string, string>();
		const manualKeysByOrg = new Map<string, Set<string>>();
		for (const target of targets) {
			const set = manualKeysByOrg.get(target.orgId) ?? new Set<string>();
			set.add(target.manualDedupeKey);
			manualKeysByOrg.set(target.orgId, set);
		}
		for (const [targetOrgId, keySet] of manualKeysByOrg) {
			const orgKeys = [...keySet];
			for (let i = 0; i < orgKeys.length; i += FEEDBACK_D1_IN_ARRAY_CHUNK) {
				const slice = orgKeys.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
				const existingRows = await db
					.select({
						id: feedbackDispatch.id,
						orgId: feedbackDispatch.orgId,
						manualDedupeKey: feedbackDispatch.manualDedupeKey,
					})
					.from(feedbackDispatch)
					.where(
						and(
							eq(feedbackDispatch.orgId, targetOrgId),
							inArray(feedbackDispatch.manualDedupeKey, slice),
							eq(feedbackDispatch.status, "pending"),
							isNotNull(feedbackDispatch.manualDedupeKey),
						),
					);
				for (const r of existingRows) {
					if (r.manualDedupeKey) {
						existingPendingByPair.set(`${r.orgId}:${r.manualDedupeKey}`, r.id);
					}
				}
			}
		}

		const newTargets: ManualTarget[] = [];
		const existingPendingIds: string[] = [];
		for (const target of targets) {
			const existingId = existingPendingByPair.get(
				`${target.orgId}:${target.manualDedupeKey}`,
			);
			if (existingId) {
				existingPendingIds.push(existingId);
			} else {
				newTargets.push(target);
			}
		}

		if (input.dryRun) {
			const preview: AdminFeedbackManualDryRunPreview = {
				targetedCount,
				uniqueStudentCount,
				netNewCount: newTargets.length,
				skippedExistingCount: existingPendingIds.length,
			};
			return c.json({ preview });
		}

		if (targetedCount === 0) {
			return c.json(
				{
					error:
						"Không có học viên đang học (active) nào trong các lớp đã chọn.",
					code: FEEDBACK_ERROR_CODES.TARGET_EMPTY,
				},
				422,
			);
		}

		const distinctTargetOrgs = [...new Set(targets.map((t) => t.orgId))];
		const batchOrgId =
			formRow.orgId ??
			(distinctTargetOrgs.length === 1
				? (distinctTargetOrgs[0] ?? null)
				: null);
		const batchClassId =
			input.targetType === "class"
				? uniqueClassIds.length === 1
					? (uniqueClassIds[0] ?? null)
					: null
				: (input.classId ?? null);
		const targetClassIdsJson =
			input.targetType === "class" ? JSON.stringify(uniqueClassIds) : null;

		const now = getNow();
		const batchId = crypto.randomUUID();
		const adminEmail = adminSession.email ?? "";

		await db.insert(feedbackManualBatch).values({
			id: batchId,
			formId: formRow.id,
			orgId: batchOrgId,
			targetType: input.targetType,
			classId: batchClassId,
			targetClassIdsJson,
			note: input.note,
			targetedCount,
			createdCount: 0,
			skippedExistingCount: 0,
			triggeredByUserId: adminSession.userId,
			triggeredByEmail: adminEmail,
			createdAt: now,
		});

		let actualCreatedCount = 0;
		for (let i = 0; i < newTargets.length; i += FEEDBACK_D1_BATCH_CHUNK) {
			const slice = newTargets.slice(i, i + FEEDBACK_D1_BATCH_CHUNK);
			const [firstStmt, ...restStmts] = slice.map((target) =>
				db
					.insert(feedbackDispatch)
					.values({
						id: crypto.randomUUID(),
						orgId: target.orgId,
						formId: formRow.id,
						studentId: target.studentId,
						classId: target.classId,
						enrollmentId: target.enrollmentId,
						source: "manual",
						triggerRuleId: null,
						manualBatchId: batchId,
						autoDedupeKey: null,
						manualDedupeKey: target.manualDedupeKey,
						triggerContextJson: JSON.stringify({
							...(target.className ? { className: target.className } : {}),
							orgName: target.orgName,
						}),
						status: "pending",
						snoozedSessionId: null,
						snoozedAt: null,
						createdAt: now,
						submittedAt: null,
						dismissedAt: null,
						cancelledAt: null,
					})
					.onConflictDoNothing()
					.returning({ id: feedbackDispatch.id }),
			);
			if (!firstStmt) continue;
			const batchRes = await db.batch([firstStmt, ...restStmts]);
			for (const resRows of batchRes) {
				actualCreatedCount += (resRows as Array<{ id: string }>).length;
			}
		}

		// Reset snooze cho những học viên đã có pending trùng để lần đăng nhập tiếp theo hiện lại ngay.
		for (
			let i = 0;
			i < existingPendingIds.length;
			i += FEEDBACK_D1_IN_ARRAY_CHUNK
		) {
			const slice = existingPendingIds.slice(i, i + FEEDBACK_D1_IN_ARRAY_CHUNK);
			await db
				.update(feedbackDispatch)
				.set({
					snoozedSessionId: null,
					snoozedAt: null,
					manualBatchId: batchId,
				})
				.where(
					and(
						inArray(feedbackDispatch.id, slice),
						eq(feedbackDispatch.status, "pending"),
					),
				);
		}

		const finalSkippedExistingCount = Math.max(
			0,
			targetedCount - actualCreatedCount,
		);
		await db
			.update(feedbackManualBatch)
			.set({
				createdCount: actualCreatedCount,
				skippedExistingCount: finalSkippedExistingCount,
			})
			.where(eq(feedbackManualBatch.id, batchId));

		const [batchRow] = await db
			.select({
				batch: feedbackManualBatch,
				formTitle: feedbackForm.title,
				orgName: organization.name,
				className: classTable.name,
			})
			.from(feedbackManualBatch)
			.innerJoin(feedbackForm, eq(feedbackManualBatch.formId, feedbackForm.id))
			.leftJoin(organization, eq(feedbackManualBatch.orgId, organization.id))
			.leftJoin(classTable, eq(feedbackManualBatch.classId, classTable.id))
			.where(eq(feedbackManualBatch.id, batchId))
			.limit(1);

		const [batchView] = batchRow ? await loadBatchViews(db, [batchRow]) : [];
		return c.json({ batch: batchView }, 201);
	});

	// ---- 17. POST /batches/:batchId/cancel ----
	router.post("/batches/:batchId/cancel", async (c) => {
		const batchId = c.req.param("batchId");
		const db = withDb();

		const [batchRow] = await db
			.select({ id: feedbackManualBatch.id })
			.from(feedbackManualBatch)
			.where(eq(feedbackManualBatch.id, batchId))
			.limit(1);
		if (!batchRow) {
			return c.json(
				{
					error: "Không tìm thấy đợt gửi thủ công.",
					code: FEEDBACK_ERROR_CODES.BATCH_NOT_FOUND,
				},
				404,
			);
		}

		const now = getNow();
		const updated = await db
			.update(feedbackDispatch)
			.set({
				status: "cancelled",
				cancelledAt: now,
				snoozedSessionId: null,
				snoozedAt: null,
			})
			.where(
				and(
					eq(feedbackDispatch.manualBatchId, batchId),
					eq(feedbackDispatch.status, "pending"),
				),
			)
			.returning({ id: feedbackDispatch.id });

		return c.json({
			batchId,
			cancelledCount: updated.length,
		});
	});

	// ---- 18. GET /batches ----
	router.get("/batches", async (c) => {
		const pagination = parsePagination(c);
		if (!pagination.ok) return pagination.response;

		const formId = c.req.query("formId")?.trim();
		const orgId = c.req.query("orgId")?.trim();
		const conditions: SQL[] = [];
		if (formId) conditions.push(eq(feedbackManualBatch.formId, formId));
		if (orgId) conditions.push(eq(feedbackManualBatch.orgId, orgId));
		const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
		const db = withDb();

		const [countRow] = await db
			.select({ total: sql<number>`count(*)` })
			.from(feedbackManualBatch)
			.where(whereClause);
		const total = Number(countRow?.total ?? 0);

		const rows = await db
			.select({
				batch: feedbackManualBatch,
				formTitle: feedbackForm.title,
				orgName: organization.name,
				className: classTable.name,
			})
			.from(feedbackManualBatch)
			.innerJoin(feedbackForm, eq(feedbackManualBatch.formId, feedbackForm.id))
			.leftJoin(organization, eq(feedbackManualBatch.orgId, organization.id))
			.leftJoin(classTable, eq(feedbackManualBatch.classId, classTable.id))
			.where(whereClause)
			.orderBy(
				desc(feedbackManualBatch.createdAt),
				desc(feedbackManualBatch.id),
			)
			.limit(pagination.pageSize)
			.offset(pagination.offset);

		const items = await loadBatchViews(db, rows);
		return c.json({
			items,
			total,
			page: pagination.page,
			pageSize: pagination.pageSize,
		});
	});

	// ---- 19. GET /dispatches ----
	router.get("/dispatches", async (c) => {
		const pagination = parsePagination(c);
		if (!pagination.ok) return pagination.response;

		const formId = c.req.query("formId")?.trim();
		const batchId = c.req.query("batchId")?.trim();
		const orgId = c.req.query("orgId")?.trim();
		const classId = c.req.query("classId")?.trim();
		const statusParam = c.req.query("status")?.trim();
		const sourceParam = c.req.query("source")?.trim();
		const searchQ = parseSearchQuery(c.req.query("q"));
		if (!searchQ.ok) return c.json({ error: searchQ.error }, 400);

		const conditions: SQL[] = [];
		if (formId) conditions.push(eq(feedbackDispatch.formId, formId));
		if (batchId) conditions.push(eq(feedbackDispatch.manualBatchId, batchId));
		if (orgId) conditions.push(eq(feedbackDispatch.orgId, orgId));
		if (classId) conditions.push(eq(feedbackDispatch.classId, classId));
		if (statusParam && statusParam !== "all") {
			if (
				!(FEEDBACK_DISPATCH_STATUSES as readonly string[]).includes(statusParam)
			) {
				return c.json({ error: "Trạng thái dispatch không hợp lệ." }, 400);
			}
			conditions.push(
				eq(feedbackDispatch.status, statusParam as FeedbackDispatchStatus),
			);
		}
		if (sourceParam && sourceParam !== "all") {
			if (
				!(FEEDBACK_DISPATCH_SOURCES as readonly string[]).includes(sourceParam)
			) {
				return c.json({ error: "Nguồn dispatch không hợp lệ." }, 400);
			}
			conditions.push(
				eq(feedbackDispatch.source, sourceParam as FeedbackDispatchSource),
			);
		}
		if (searchQ.value) {
			const q = searchQ.value;
			conditions.push(
				or(
					sql`instr(lower(${student.name}), lower(${q})) > 0`,
					sql`instr(lower(${student.email}), lower(${q})) > 0`,
				) as SQL,
			);
		}

		const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
		const db = withDb();

		const [countRow] = await db
			.select({ total: sql<number>`count(*)` })
			.from(feedbackDispatch)
			.innerJoin(student, eq(feedbackDispatch.studentId, student.id))
			.where(whereClause);
		const total = Number(countRow?.total ?? 0);

		const rows = await db
			.select({
				dispatch: feedbackDispatch,
				orgName: organization.name,
				formTitle: feedbackForm.title,
				studentName: student.name,
				studentEmail: student.email,
				className: classTable.name,
			})
			.from(feedbackDispatch)
			.innerJoin(organization, eq(feedbackDispatch.orgId, organization.id))
			.innerJoin(feedbackForm, eq(feedbackDispatch.formId, feedbackForm.id))
			.innerJoin(student, eq(feedbackDispatch.studentId, student.id))
			.leftJoin(classTable, eq(feedbackDispatch.classId, classTable.id))
			.where(whereClause)
			.orderBy(desc(feedbackDispatch.createdAt), desc(feedbackDispatch.id))
			.limit(pagination.pageSize)
			.offset(pagination.offset);

		const items: AdminFeedbackDispatchView[] = rows.map((r) => {
			const rawCtx = parseJsonObject(r.dispatch.triggerContextJson);
			return {
				id: r.dispatch.id,
				orgId: r.dispatch.orgId,
				orgName: r.orgName,
				formId: r.dispatch.formId,
				formTitle: r.formTitle,
				studentId: r.dispatch.studentId,
				studentName: r.studentName,
				studentEmail: r.studentEmail,
				classId: r.dispatch.classId,
				className: r.className ?? null,
				source: r.dispatch.source,
				triggerRuleId: r.dispatch.triggerRuleId,
				manualBatchId: r.dispatch.manualBatchId,
				triggerContext: {
					...(rawCtx.triggerType === "session_milestone" ||
					rawCtx.triggerType === "course_end"
						? { triggerType: rawCtx.triggerType }
						: {}),
					...(typeof rawCtx.milestoneSessionNumber === "number"
						? { milestoneSessionNumber: rawCtx.milestoneSessionNumber }
						: {}),
					...(typeof rawCtx.className === "string"
						? { className: rawCtx.className }
						: r.className
							? { className: r.className }
							: {}),
					orgName: r.orgName,
				},
				status: r.dispatch.status,
				createdAt: toIsoRequired(r.dispatch.createdAt),
				submittedAt: toIsoOrNull(r.dispatch.submittedAt),
				dismissedAt: toIsoOrNull(r.dispatch.dismissedAt),
				cancelledAt: toIsoOrNull(r.dispatch.cancelledAt),
			};
		});

		return c.json({
			items,
			total,
			page: pagination.page,
			pageSize: pagination.pageSize,
		});
	});

	function parseAnalyticsFilters(c: Context<AdminEnv>):
		| {
				ok: true;
				orgId?: string;
				classId?: string;
				source?: FeedbackDispatchSource;
				batchId?: string;
				q?: string;
				fromDate?: Date;
				toDate?: Date;
		  }
		| { ok: false; response: Response } {
		const orgId = c.req.query("orgId")?.trim() || undefined;
		const classId = c.req.query("classId")?.trim() || undefined;
		const batchId = c.req.query("batchId")?.trim() || undefined;
		const rawSource = c.req.query("source")?.trim();
		let source: FeedbackDispatchSource | undefined;
		if (rawSource && rawSource !== "all") {
			if (
				!(FEEDBACK_DISPATCH_SOURCES as readonly string[]).includes(rawSource)
			) {
				return {
					ok: false,
					response: c.json({ error: "Nguồn trigger không hợp lệ." }, 400),
				};
			}
			source = rawSource as FeedbackDispatchSource;
		}
		const searchQ = parseSearchQuery(c.req.query("q"));
		if (!searchQ.ok) {
			return { ok: false, response: c.json({ error: searchQ.error }, 400) };
		}
		const fromParsed = parseDateBoundary(c.req.query("from"), "from");
		if (!fromParsed.ok) {
			return { ok: false, response: c.json({ error: fromParsed.error }, 400) };
		}
		const toParsed = parseDateBoundary(c.req.query("to"), "to");
		if (!toParsed.ok) {
			return { ok: false, response: c.json({ error: toParsed.error }, 400) };
		}
		return {
			ok: true,
			orgId,
			classId,
			source,
			batchId,
			q: searchQ.value,
			fromDate: fromParsed.date,
			toDate: toParsed.date,
		};
	}

	// ---- 20A. GET /forms/:formId/summary ----
	router.get("/forms/:formId/summary", async (c) => {
		const formId = c.req.param("formId");
		const filters = parseAnalyticsFilters(c);
		if (!filters.ok) return filters.response;

		const db = withDb();
		const [formRow] = await db
			.select({ id: feedbackForm.id, title: feedbackForm.title })
			.from(feedbackForm)
			.where(eq(feedbackForm.id, formId))
			.limit(1);
		if (!formRow) {
			return c.json(
				{
					error: "Không tìm thấy form khảo sát.",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_FOUND,
				},
				404,
			);
		}

		const dispatchConditions: SQL[] = [eq(feedbackDispatch.formId, formId)];
		const responseConditions: SQL[] = [eq(feedbackResponse.formId, formId)];
		const answerResponseConditions: SQL[] = [
			eq(feedbackResponseAnswer.formId, formId),
		];

		if (filters.orgId) {
			dispatchConditions.push(eq(feedbackDispatch.orgId, filters.orgId));
			responseConditions.push(eq(feedbackResponse.orgId, filters.orgId));
			answerResponseConditions.push(
				eq(feedbackResponseAnswer.orgId, filters.orgId),
			);
		}
		if (filters.classId) {
			dispatchConditions.push(eq(feedbackDispatch.classId, filters.classId));
			responseConditions.push(eq(feedbackResponse.classId, filters.classId));
			answerResponseConditions.push(
				eq(feedbackResponse.classId, filters.classId),
			);
		}
		if (filters.source) {
			dispatchConditions.push(eq(feedbackDispatch.source, filters.source));
			responseConditions.push(eq(feedbackResponse.source, filters.source));
			answerResponseConditions.push(
				eq(feedbackResponse.source, filters.source),
			);
		}
		if (filters.batchId) {
			dispatchConditions.push(
				eq(feedbackDispatch.manualBatchId, filters.batchId),
			);
			responseConditions.push(
				eq(feedbackDispatch.manualBatchId, filters.batchId),
			);
			answerResponseConditions.push(
				eq(feedbackDispatch.manualBatchId, filters.batchId),
			);
		}
		if (filters.q) {
			const q = filters.q;
			const studentMatchDispatch = or(
				sql`instr(lower(${student.name}), lower(${q})) > 0`,
				sql`instr(lower(${student.email}), lower(${q})) > 0`,
			) as SQL;
			dispatchConditions.push(studentMatchDispatch);
			responseConditions.push(studentMatchDispatch);
			answerResponseConditions.push(studentMatchDispatch);
		}
		if (filters.fromDate) {
			const fromMs = filters.fromDate.getTime();
			dispatchConditions.push(
				sql`COALESCE(${feedbackDispatch.submittedAt}, ${feedbackDispatch.dismissedAt}, ${feedbackDispatch.cancelledAt}, ${feedbackDispatch.createdAt}) >= ${fromMs}`,
			);
			responseConditions.push(
				gte(feedbackResponse.submittedAt, filters.fromDate),
			);
			answerResponseConditions.push(
				gte(feedbackResponseAnswer.submittedAt, filters.fromDate),
			);
		}
		if (filters.toDate) {
			const toMs = filters.toDate.getTime();
			dispatchConditions.push(
				sql`COALESCE(${feedbackDispatch.submittedAt}, ${feedbackDispatch.dismissedAt}, ${feedbackDispatch.cancelledAt}, ${feedbackDispatch.createdAt}) <= ${toMs}`,
			);
			responseConditions.push(
				lte(feedbackResponse.submittedAt, filters.toDate),
			);
			answerResponseConditions.push(
				lte(feedbackResponseAnswer.submittedAt, filters.toDate),
			);
		}

		const [kpiRow] = await db
			.select({
				pending: sql<number>`sum(case when ${feedbackDispatch.status} = 'pending' then 1 else 0 end)`,
				submitted: sql<number>`sum(case when ${feedbackDispatch.status} = 'submitted' then 1 else 0 end)`,
				dismissed: sql<number>`sum(case when ${feedbackDispatch.status} = 'dismissed' then 1 else 0 end)`,
				cancelled: sql<number>`sum(case when ${feedbackDispatch.status} = 'cancelled' then 1 else 0 end)`,
			})
			.from(feedbackDispatch)
			.innerJoin(student, eq(feedbackDispatch.studentId, student.id))
			.where(and(...dispatchConditions));

		const pendingCount = Number(kpiRow?.pending ?? 0);
		const submittedCount = Number(kpiRow?.submitted ?? 0);
		const dismissedCount = Number(kpiRow?.dismissed ?? 0);
		const cancelledCount = Number(kpiRow?.cancelled ?? 0);
		const totalDispatches = pendingCount + submittedCount + dismissedCount;

		const currentQuestionRows = await db
			.select()
			.from(feedbackQuestion)
			.where(eq(feedbackQuestion.formId, formId))
			.orderBy(asc(feedbackQuestion.position), asc(feedbackQuestion.id));
		const currentQuestions = currentQuestionRows.map(toFeedbackQuestionView);

		const answerWhere = and(...answerResponseConditions);

		const [
			ratingStatsRows,
			singleChoiceRows,
			multiAnsweredRows,
			multiOptionRows,
			textareaCountRows,
			textareaRows,
		] = await Promise.all([
			db
				.select({
					questionId: feedbackResponseAnswer.questionId,
					labelSnapshot: sql<string>`max(${feedbackResponseAnswer.questionLabelSnapshot})`,
					answeredCount: sql<number>`count(*)`,
					avgRating: sql<
						number | null
					>`avg(${feedbackResponseAnswer.ratingValue})`,
					r1: sql<number>`sum(case when ${feedbackResponseAnswer.ratingValue} = 1 then 1 else 0 end)`,
					r2: sql<number>`sum(case when ${feedbackResponseAnswer.ratingValue} = 2 then 1 else 0 end)`,
					r3: sql<number>`sum(case when ${feedbackResponseAnswer.ratingValue} = 3 then 1 else 0 end)`,
					r4: sql<number>`sum(case when ${feedbackResponseAnswer.ratingValue} = 4 then 1 else 0 end)`,
					r5: sql<number>`sum(case when ${feedbackResponseAnswer.ratingValue} = 5 then 1 else 0 end)`,
				})
				.from(feedbackResponseAnswer)
				.innerJoin(
					feedbackResponse,
					eq(feedbackResponseAnswer.responseId, feedbackResponse.id),
				)
				.innerJoin(
					feedbackDispatch,
					eq(feedbackResponse.dispatchId, feedbackDispatch.id),
				)
				.innerJoin(student, eq(feedbackResponse.studentId, student.id))
				.where(
					and(answerWhere, eq(feedbackResponseAnswer.questionType, "rating")),
				)
				.groupBy(feedbackResponseAnswer.questionId),
			db
				.select({
					questionId: feedbackResponseAnswer.questionId,
					labelSnapshot: sql<string>`max(${feedbackResponseAnswer.questionLabelSnapshot})`,
					optionId: feedbackResponseAnswer.singleOptionId,
					optionLabelSnapshot: sql<
						string | null
					>`max(${feedbackResponseAnswer.singleOptionLabelSnapshot})`,
					count: sql<number>`count(*)`,
				})
				.from(feedbackResponseAnswer)
				.innerJoin(
					feedbackResponse,
					eq(feedbackResponseAnswer.responseId, feedbackResponse.id),
				)
				.innerJoin(
					feedbackDispatch,
					eq(feedbackResponse.dispatchId, feedbackDispatch.id),
				)
				.innerJoin(student, eq(feedbackResponse.studentId, student.id))
				.where(
					and(
						answerWhere,
						eq(feedbackResponseAnswer.questionType, "single_choice"),
					),
				)
				.groupBy(
					feedbackResponseAnswer.questionId,
					feedbackResponseAnswer.singleOptionId,
				),
			db
				.select({
					questionId: feedbackResponseAnswer.questionId,
					labelSnapshot: sql<string>`max(${feedbackResponseAnswer.questionLabelSnapshot})`,
					answeredCount: sql<number>`count(*)`,
				})
				.from(feedbackResponseAnswer)
				.innerJoin(
					feedbackResponse,
					eq(feedbackResponseAnswer.responseId, feedbackResponse.id),
				)
				.innerJoin(
					feedbackDispatch,
					eq(feedbackResponse.dispatchId, feedbackDispatch.id),
				)
				.innerJoin(student, eq(feedbackResponse.studentId, student.id))
				.where(
					and(
						answerWhere,
						eq(feedbackResponseAnswer.questionType, "multiple_choice"),
					),
				)
				.groupBy(feedbackResponseAnswer.questionId),
			db.all(sql`
				SELECT
					${feedbackResponseAnswer.questionId} AS question_id,
					je.value AS option_id,
					count(*) AS opt_count
				FROM ${feedbackResponseAnswer}
				INNER JOIN ${feedbackResponse} ON ${feedbackResponseAnswer.responseId} = ${feedbackResponse.id}
				INNER JOIN ${feedbackDispatch} ON ${feedbackResponse.dispatchId} = ${feedbackDispatch.id}
				INNER JOIN ${student} ON ${feedbackResponse.studentId} = ${student.id}
				JOIN json_each(${feedbackResponseAnswer.selectedOptionsJson}) AS je
				WHERE ${and(answerWhere, eq(feedbackResponseAnswer.questionType, "multiple_choice"))}
				GROUP BY ${feedbackResponseAnswer.questionId}, je.value
			`) as Promise<
				Array<{ question_id: string; option_id: string; opt_count: number }>
			>,
			db
				.select({
					questionId: feedbackResponseAnswer.questionId,
					labelSnapshot: sql<string>`max(${feedbackResponseAnswer.questionLabelSnapshot})`,
					answeredCount: sql<number>`count(*)`,
				})
				.from(feedbackResponseAnswer)
				.innerJoin(
					feedbackResponse,
					eq(feedbackResponseAnswer.responseId, feedbackResponse.id),
				)
				.innerJoin(
					feedbackDispatch,
					eq(feedbackResponse.dispatchId, feedbackDispatch.id),
				)
				.innerJoin(student, eq(feedbackResponse.studentId, student.id))
				.where(
					and(answerWhere, eq(feedbackResponseAnswer.questionType, "textarea")),
				)
				.groupBy(feedbackResponseAnswer.questionId),
			db
				.select({
					responseId: feedbackResponseAnswer.responseId,
					questionId: feedbackResponseAnswer.questionId,
					labelSnapshot: feedbackResponseAnswer.questionLabelSnapshot,
					studentId: feedbackResponse.studentId,
					studentName: student.name,
					studentEmail: student.email,
					orgId: feedbackResponse.orgId,
					orgName: organization.name,
					classId: feedbackResponse.classId,
					className: classTable.name,
					source: feedbackResponse.source,
					textValue: feedbackResponseAnswer.textValue,
					submittedAt: feedbackResponseAnswer.submittedAt,
				})
				.from(feedbackResponseAnswer)
				.innerJoin(
					feedbackResponse,
					eq(feedbackResponseAnswer.responseId, feedbackResponse.id),
				)
				.innerJoin(
					feedbackDispatch,
					eq(feedbackResponse.dispatchId, feedbackDispatch.id),
				)
				.innerJoin(student, eq(feedbackResponse.studentId, student.id))
				.innerJoin(organization, eq(feedbackResponse.orgId, organization.id))
				.leftJoin(classTable, eq(feedbackResponse.classId, classTable.id))
				.where(
					and(answerWhere, eq(feedbackResponseAnswer.questionType, "textarea")),
				)
				.orderBy(
					desc(feedbackResponseAnswer.submittedAt),
					desc(feedbackResponseAnswer.id),
				)
				.limit(SUMMARY_TEXTAREA_ENTRIES_LIMIT),
		]);

		const currentById = new Map(currentQuestions.map((q) => [q.id, q]));

		// Khi có lựa chọn cũ trong `multiple_choice` không còn trên câu hỏi hiện hành,
		// đọc `formSnapshotJson` theo từng version để lấy đúng nhãn lịch sử.
		const missingMultiOptionLabels = new Map<string, string>();
		const needHistoricalMultiLabel = multiOptionRows.some((row) => {
			const curQ = currentById.get(row.question_id);
			if (
				!curQ ||
				(curQ.type !== "multiple_choice" && curQ.type !== "single_choice")
			) {
				return true;
			}
			return !curQ.options.some((o) => o.id === String(row.option_id));
		});
		if (needHistoricalMultiLabel) {
			const snapshotRows = await db
				.select({
					formVersion: feedbackResponse.formVersion,
					formSnapshotJson: sql<string>`max(${feedbackResponse.formSnapshotJson})`,
				})
				.from(feedbackResponse)
				.innerJoin(
					feedbackDispatch,
					eq(feedbackResponse.dispatchId, feedbackDispatch.id),
				)
				.innerJoin(student, eq(feedbackResponse.studentId, student.id))
				.where(and(...responseConditions))
				.groupBy(feedbackResponse.formVersion)
				.orderBy(asc(feedbackResponse.formVersion));
			for (const sr of snapshotRows) {
				try {
					const snap = JSON.parse(sr.formSnapshotJson) as FeedbackFormSnapshot;
					for (const sq of snap.questions ?? []) {
						if (sq.type === "multiple_choice" || sq.type === "single_choice") {
							for (const opt of sq.options ?? []) {
								missingMultiOptionLabels.set(`${sq.id}:${opt.id}`, opt.label);
							}
						}
					}
				} catch {
					// Bỏ qua snapshot lỗi
				}
			}
		}

		// Tập hợp toàn bộ questionId (hiện hành + lịch sử)
		const ratingMap = new Map(
			ratingStatsRows.map((r) => [r.questionId, r] as const),
		);
		const singleByQuestion = new Map<
			string,
			{
				labelSnapshot: string;
				items: Array<{
					optionId: string;
					optionLabelSnapshot: string | null;
					count: number;
				}>;
			}
		>();
		for (const row of singleChoiceRows) {
			if (!row.optionId) continue;
			const bucket = singleByQuestion.get(row.questionId) ?? {
				labelSnapshot: row.labelSnapshot,
				items: [],
			};
			bucket.items.push({
				optionId: row.optionId,
				optionLabelSnapshot: row.optionLabelSnapshot,
				count: Number(row.count ?? 0),
			});
			singleByQuestion.set(row.questionId, bucket);
		}
		const multiAnsweredMap = new Map(
			multiAnsweredRows.map((r) => [
				r.questionId,
				{
					labelSnapshot: r.labelSnapshot,
					answeredCount: Number(r.answeredCount ?? 0),
				},
			]),
		);
		const multiOptionsByQuestion = new Map<
			string,
			Array<{ optionId: string; count: number }>
		>();
		for (const row of multiOptionRows) {
			const list = multiOptionsByQuestion.get(row.question_id) ?? [];
			list.push({
				optionId: String(row.option_id),
				count: Number(row.opt_count ?? 0),
			});
			multiOptionsByQuestion.set(row.question_id, list);
		}
		const textareaAnsweredMap = new Map(
			textareaCountRows.map((r) => [
				r.questionId,
				{
					labelSnapshot: r.labelSnapshot,
					answeredCount: Number(r.answeredCount ?? 0),
				},
			]),
		);
		const textareaByQuestion = new Map<
			string,
			{
				labelSnapshot: string;
				entries: AdminFeedbackSummaryTextareaEntry[];
			}
		>();
		for (const row of textareaRows) {
			const bucket = textareaByQuestion.get(row.questionId) ?? {
				labelSnapshot: row.labelSnapshot,
				entries: [],
			};
			bucket.entries.push({
				responseId: row.responseId,
				studentId: row.studentId,
				studentName: row.studentName,
				studentEmail: row.studentEmail,
				orgId: row.orgId,
				orgName: row.orgName,
				classId: row.classId,
				className: row.className ?? null,
				source: row.source,
				text: row.textValue ?? "",
				submittedAt: toIsoRequired(row.submittedAt),
			});
			textareaByQuestion.set(row.questionId, bucket);
		}

		const buildQuestionStat = (
			questionId: string,
			type: FeedbackQuestionType,
			label: string,
			position: number,
			isArchivedQuestion: boolean,
			currentOptions?: FeedbackQuestionOption[],
		): AdminFeedbackSummaryQuestion => {
			if (type === "rating") {
				const stat = ratingMap.get(questionId);
				const answeredCount = Number(stat?.answeredCount ?? 0);
				const countsByStar = [
					{ rating: 1, count: Number(stat?.r1 ?? 0) },
					{ rating: 2, count: Number(stat?.r2 ?? 0) },
					{ rating: 3, count: Number(stat?.r3 ?? 0) },
					{ rating: 4, count: Number(stat?.r4 ?? 0) },
					{ rating: 5, count: Number(stat?.r5 ?? 0) },
				];
				return {
					questionId,
					type: "rating",
					label,
					position,
					isArchivedQuestion,
					answeredCount,
					averageRating:
						answeredCount > 0 &&
						stat?.avgRating !== null &&
						stat?.avgRating !== undefined
							? Math.round(Number(stat.avgRating) * 10) / 10
							: null,
					distribution: countsByStar.map((s) => ({
						rating: s.rating,
						count: s.count,
						percentage:
							answeredCount > 0
								? Math.round((s.count / answeredCount) * 1000) / 10
								: 0,
					})),
				};
			}

			if (type === "single_choice") {
				const bucket = singleByQuestion.get(questionId);
				const items = bucket?.items ?? [];
				const countByOpt = new Map(
					items.map((it) => [it.optionId, it] as const),
				);
				const answeredCount = items.reduce((sum, it) => sum + it.count, 0);
				const stats: AdminFeedbackSummaryOptionStat[] = [];
				const seenOptIds = new Set<string>();
				for (const opt of currentOptions ?? []) {
					const found = countByOpt.get(opt.id);
					const count = found?.count ?? 0;
					seenOptIds.add(opt.id);
					stats.push({
						id: opt.id,
						label: opt.label,
						count,
						percentage:
							answeredCount > 0
								? Math.round((count / answeredCount) * 1000) / 10
								: 0,
						isArchivedOption: false,
					});
				}
				for (const it of items) {
					if (seenOptIds.has(it.optionId)) continue;
					const labelText =
						it.optionLabelSnapshot ??
						missingMultiOptionLabels.get(`${questionId}:${it.optionId}`) ??
						it.optionId;
					stats.push({
						id: it.optionId,
						label: labelText,
						count: it.count,
						percentage:
							answeredCount > 0
								? Math.round((it.count / answeredCount) * 1000) / 10
								: 0,
						isArchivedOption: true,
					});
				}
				return {
					questionId,
					type: "single_choice",
					label,
					position,
					isArchivedQuestion,
					answeredCount,
					options: stats,
				};
			}

			if (type === "multiple_choice") {
				const answeredMeta = multiAnsweredMap.get(questionId);
				const answeredCount = answeredMeta?.answeredCount ?? 0;
				const optCounts = multiOptionsByQuestion.get(questionId) ?? [];
				const countByOpt = new Map(
					optCounts.map((it) => [it.optionId, it.count]),
				);
				const stats: AdminFeedbackSummaryOptionStat[] = [];
				const seenOptIds = new Set<string>();
				for (const opt of currentOptions ?? []) {
					const count = countByOpt.get(opt.id) ?? 0;
					seenOptIds.add(opt.id);
					stats.push({
						id: opt.id,
						label: opt.label,
						count,
						percentage:
							answeredCount > 0
								? Math.round((count / answeredCount) * 1000) / 10
								: 0,
						isArchivedOption: false,
					});
				}
				for (const it of optCounts) {
					if (seenOptIds.has(it.optionId)) continue;
					const labelText =
						missingMultiOptionLabels.get(`${questionId}:${it.optionId}`) ??
						it.optionId;
					stats.push({
						id: it.optionId,
						label: labelText,
						count: it.count,
						percentage:
							answeredCount > 0
								? Math.round((it.count / answeredCount) * 1000) / 10
								: 0,
						isArchivedOption: true,
					});
				}
				return {
					questionId,
					type: "multiple_choice",
					label,
					position,
					isArchivedQuestion,
					answeredCount,
					options: stats,
				};
			}

			const txtBucket = textareaByQuestion.get(questionId);
			const entries = txtBucket?.entries ?? [];
			const answeredCount =
				textareaAnsweredMap.get(questionId)?.answeredCount ?? entries.length;
			return {
				questionId,
				type: "textarea",
				label,
				position,
				isArchivedQuestion,
				answeredCount,
				entries,
			};
		};

		const questionsSummary: AdminFeedbackSummaryQuestion[] = [];
		for (const q of currentQuestions) {
			questionsSummary.push(
				buildQuestionStat(
					q.id,
					q.type,
					q.label,
					q.position,
					false,
					q.type === "single_choice" || q.type === "multiple_choice"
						? q.options
						: undefined,
				),
			);
		}

		// Bổ sung các câu hỏi cũ đã bị xóa khỏi phiên bản hiện tại của form (`isArchivedQuestion: true`)
		let archivedPos = currentQuestions.length;
		const seenArchived = new Set<string>(currentById.keys());
		for (const r of ratingStatsRows) {
			if (seenArchived.has(r.questionId)) continue;
			seenArchived.add(r.questionId);
			questionsSummary.push(
				buildQuestionStat(
					r.questionId,
					"rating",
					r.labelSnapshot,
					archivedPos++,
					true,
				),
			);
		}
		for (const [qId, bucket] of singleByQuestion) {
			if (seenArchived.has(qId)) continue;
			seenArchived.add(qId);
			questionsSummary.push(
				buildQuestionStat(
					qId,
					"single_choice",
					bucket.labelSnapshot,
					archivedPos++,
					true,
				),
			);
		}
		for (const [qId, meta] of multiAnsweredMap) {
			if (seenArchived.has(qId)) continue;
			seenArchived.add(qId);
			questionsSummary.push(
				buildQuestionStat(
					qId,
					"multiple_choice",
					meta.labelSnapshot,
					archivedPos++,
					true,
				),
			);
		}
		for (const [qId, meta] of textareaAnsweredMap) {
			if (seenArchived.has(qId)) continue;
			seenArchived.add(qId);
			questionsSummary.push(
				buildQuestionStat(
					qId,
					"textarea",
					meta.labelSnapshot,
					archivedPos++,
					true,
				),
			);
		}

		const summary: AdminFeedbackSummaryResponse = {
			formId: formRow.id,
			formTitle: formRow.title,
			totalDispatches,
			pendingCount,
			submittedCount,
			dismissedCount,
			cancelledCount,
			responseRate: computeResponseRate(submittedCount, totalDispatches),
			questions: questionsSummary,
		};
		return c.json(summary);
	});

	// ---- 20B. GET /forms/:formId/responses ----
	router.get("/forms/:formId/responses", async (c) => {
		const formId = c.req.param("formId");
		const pagination = parsePagination(c);
		if (!pagination.ok) return pagination.response;

		const filters = parseAnalyticsFilters(c);
		if (!filters.ok) return filters.response;

		const db = withDb();
		const [formRow] = await db
			.select({ id: feedbackForm.id })
			.from(feedbackForm)
			.where(eq(feedbackForm.id, formId))
			.limit(1);
		if (!formRow) {
			return c.json(
				{
					error: "Không tìm thấy form khảo sát.",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_FOUND,
				},
				404,
			);
		}

		const conditions: SQL[] = [eq(feedbackResponse.formId, formId)];
		if (filters.orgId) {
			conditions.push(eq(feedbackResponse.orgId, filters.orgId));
		}
		if (filters.classId) {
			conditions.push(eq(feedbackResponse.classId, filters.classId));
		}
		if (filters.source) {
			conditions.push(eq(feedbackResponse.source, filters.source));
		}
		if (filters.batchId) {
			conditions.push(eq(feedbackDispatch.manualBatchId, filters.batchId));
		}
		if (filters.q) {
			const q = filters.q;
			conditions.push(
				or(
					sql`instr(lower(${student.name}), lower(${q})) > 0`,
					sql`instr(lower(${student.email}), lower(${q})) > 0`,
				) as SQL,
			);
		}
		if (filters.fromDate) {
			conditions.push(gte(feedbackResponse.submittedAt, filters.fromDate));
		}
		if (filters.toDate) {
			conditions.push(lte(feedbackResponse.submittedAt, filters.toDate));
		}

		const whereClause = and(...conditions);

		const [countRow] = await db
			.select({ total: sql<number>`count(*)` })
			.from(feedbackResponse)
			.innerJoin(
				feedbackDispatch,
				eq(feedbackResponse.dispatchId, feedbackDispatch.id),
			)
			.innerJoin(student, eq(feedbackResponse.studentId, student.id))
			.where(whereClause);
		const total = Number(countRow?.total ?? 0);

		const rows = await db
			.select({
				response: feedbackResponse,
				studentName: student.name,
				studentEmail: student.email,
				orgName: organization.name,
				className: classTable.name,
			})
			.from(feedbackResponse)
			.innerJoin(
				feedbackDispatch,
				eq(feedbackResponse.dispatchId, feedbackDispatch.id),
			)
			.innerJoin(student, eq(feedbackResponse.studentId, student.id))
			.innerJoin(organization, eq(feedbackResponse.orgId, organization.id))
			.leftJoin(classTable, eq(feedbackResponse.classId, classTable.id))
			.where(whereClause)
			.orderBy(desc(feedbackResponse.submittedAt), desc(feedbackResponse.id))
			.limit(pagination.pageSize)
			.offset(pagination.offset);

		const items: AdminFeedbackResponseListItem[] = rows.map((r) => {
			let formSnapshot: FeedbackFormSnapshot = {
				id: r.response.formId,
				version: r.response.formVersion,
				title: "",
				description: "",
				allowSkip: true,
				questions: [],
			};
			try {
				formSnapshot = JSON.parse(
					r.response.formSnapshotJson,
				) as FeedbackFormSnapshot;
			} catch {
				// fallback giữ nguyên snapshot rỗng
			}
			let answers: StudentFeedbackAnswerInput[] = [];
			try {
				const parsed: unknown = JSON.parse(r.response.answersJson);
				if (Array.isArray(parsed)) {
					answers = parsed as StudentFeedbackAnswerInput[];
				}
			} catch {
				answers = [];
			}

			return {
				id: r.response.id,
				dispatchId: r.response.dispatchId,
				orgId: r.response.orgId,
				orgName: r.orgName,
				formId: r.response.formId,
				formVersion: r.response.formVersion,
				studentId: r.response.studentId,
				studentName: r.studentName,
				studentEmail: r.studentEmail,
				classId: r.response.classId,
				className: r.className ?? null,
				source: r.response.source,
				submittedAt: toIsoRequired(r.response.submittedAt),
				formSnapshot,
				answers,
			};
		});

		return c.json({
			items,
			total,
			page: pagination.page,
			pageSize: pagination.pageSize,
		});
	});

	return router;
}
