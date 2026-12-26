import { vietnamDateKeyOf } from "@teacher-os/api/vietnam-date";
import {
	resolveWeeklyReportWindow,
	serializeWeeklyReportWindow,
	WEEKLY_REPORT_ERROR_CODES,
	WEEKLY_REPORT_MANUAL_COOLDOWN_MS,
	WEEKLY_REPORT_MAX_MANUAL_RETRIES,
	WEEKLY_REPORT_MAX_RETRY_AGE_DAYS,
	WEEKLY_REPORT_RUNS_PAGE_SIZE,
	WEEKLY_REPORT_SEND_INTERVAL_MS,
	WEEKLY_REPORT_SYNC_BATCH_THRESHOLD,
	type WeeklyReportBatchMeta,
	type WeeklyReportConfigResponse,
	type WeeklyReportPreviewResponse,
	type WeeklyReportRunsResponse,
	weeklyReportConfigUpdateSchema,
	weeklyReportPreviewQuerySchema,
	weeklyReportRunsQuerySchema,
	weeklyReportSendNowBodySchema,
} from "@teacher-os/api/weekly-student-report-contracts";
import {
	buildWeeklyStudentReportEmails,
	renderWeeklyStudentReportFixedBatch,
} from "@teacher-os/api/weekly-student-report-email";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import {
	canManageWeeklyReports,
	canReadWeeklyReports,
} from "@teacher-os/auth/role";
import {
	weeklyStudentReportConfig,
	weeklyStudentReportRun,
} from "@teacher-os/db/schema/weekly-student-report";
import { and, count, desc, eq, inArray, isNull, lte, or } from "drizzle-orm";
import { type Context, Hono } from "hono";
import type { Db, KernelCtx } from "../app";
import { sanitizeDeliveryError } from "../lib/notifications/deliver";
import { resolveMailer } from "../lib/notifications/emit";
import { resolveOrgMailSender } from "../lib/notifications/org-mail-sender";
import { aggregateWeeklyStudentReport } from "../lib/weekly-student-report/aggregate";
import {
	loadWeeklyReportConfigState,
	parseRunBatchesJson,
	recoverStuckWeeklyReportRuns,
	sendWeeklyReportBatches,
	serializeWeeklyReportRunRow,
} from "../lib/weekly-student-report/service";

type Env = { Variables: { kernelCtx: KernelCtx } };
type WeeklyReportContext = Context<Env>;

const MANUAL_SYNC_MAIL_TIMEOUT_MS = 5_000;
const BACKGROUND_MAIL_TIMEOUT_MS = 10_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface WeeklyReportRouteDeps {
	getDb(): Db;
	mailer?: Mailer;
	appOrigin?: string;
	runInBackground?(promise: Promise<unknown>): void;
	notificationSendIntervalMs?: number;
	weeklyReportManualCooldownMs?: number;
	now?: () => Date;
}

function optionalQueryParam(raw: string | undefined): string | undefined {
	if (raw === undefined || raw === "") return undefined;
	return raw;
}

function formatConfigResponse(
	state: Awaited<ReturnType<typeof loadWeeklyReportConfigState>>,
	canManage: boolean,
	mailerConfigured: boolean,
): WeeklyReportConfigResponse {
	return {
		enabled: state.enabled,
		recipientEmail: canManage ? state.recipientEmail : null,
		fallbackEmail: canManage ? state.fallbackEmail : null,
		effectiveRecipientEmail: canManage ? state.effectiveRecipientEmail : null,
		sendHourVn: state.sendHourVn,
		sendMinuteVn: state.sendMinuteVn,
		deliveryMode: state.deliveryMode,
		canManage,
		mailerConfigured,
		lastManualSendAt: state.lastManualSendAt
			? state.lastManualSendAt.toISOString()
			: null,
		nextScheduledAtIso: state.nextScheduledAtIso,
	};
}

function cooldownResponse(
	c: WeeklyReportContext,
	lastMs: number,
	nowMs: number,
	cooldownMs: number,
) {
	const retryAfterSec = Math.max(
		1,
		Math.ceil((cooldownMs - (nowMs - lastMs)) / 1000),
	);
	c.header("Retry-After", String(retryAfterSec));
	return c.json(
		{
			error: `Vui lòng đợi ${retryAfterSec} giây trước khi gửi lại báo cáo`,
			code: WEEKLY_REPORT_ERROR_CODES.SEND_COOLDOWN,
			retryAfterSec,
		},
		429,
	);
}

/**
 * Resolve send interval: giữ pacing 550ms trong background/nhiều lô;
 * test/E2E có thể truyền `notificationSendIntervalMs: 0`.
 */
function resolveSendIntervalMs(deps: WeeklyReportRouteDeps): number {
	if (
		typeof deps.notificationSendIntervalMs === "number" &&
		Number.isFinite(deps.notificationSendIntervalMs)
	) {
		return Math.max(0, deps.notificationSendIntervalMs);
	}
	return WEEKLY_REPORT_SEND_INTERVAL_MS;
}

export function weeklyReportRoutes(deps: WeeklyReportRouteDeps) {
	const routes = new Hono<Env>();
	const readNow = () => (deps.now ? deps.now() : new Date());

	// 1. GET /api/weekly-reports/config
	routes.get("/config", async (c: WeeklyReportContext) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (ctx.role !== undefined && !canReadWeeklyReports(ctx.role)) {
			return c.json({ error: "forbidden" }, 403);
		}
		const canManage =
			ctx.role === undefined || canManageWeeklyReports(ctx.role);
		const db = deps.getDb();
		const now = readNow();
		const state = await loadWeeklyReportConfigState(db, ctx.orgId, now);
		const mailerConfigured = resolveMailer(deps) !== undefined;
		c.header("Cache-Control", "private, no-store");
		return c.json(formatConfigResponse(state, canManage, mailerConfigured));
	});

	// 2. PUT /api/weekly-reports/config
	routes.put("/config", async (c: WeeklyReportContext) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (ctx.role !== undefined && !canManageWeeklyReports(ctx.role)) {
			return c.json({ error: "forbidden" }, 403);
		}
		let rawBody: unknown;
		try {
			rawBody = await c.req.json();
		} catch {
			return c.json({ error: "invalid JSON body" }, 400);
		}
		const parsed = weeklyReportConfigUpdateSchema.safeParse(rawBody);
		if (!parsed.success) {
			return c.json(
				{ error: "invalid request body", issues: parsed.error.issues },
				400,
			);
		}

		const db = deps.getDb();
		const now = readNow();
		const orgSender = await resolveOrgMailSender(db, ctx.orgId);
		const fallbackEmail = orgSender.replyToEmail?.trim().toLowerCase() ?? null;
		const effectiveEmail = parsed.data.recipientEmail ?? fallbackEmail;

		if (parsed.data.enabled && !effectiveEmail) {
			return c.json(
				{
					error:
						"Cần nhập email nhận báo cáo trước khi bật gửi tự động mỗi Thứ 7",
					code: WEEKLY_REPORT_ERROR_CODES.RECIPIENT_REQUIRED,
				},
				422,
			);
		}

		await db
			.insert(weeklyStudentReportConfig)
			.values({
				orgId: ctx.orgId,
				enabled: parsed.data.enabled,
				recipientEmail: parsed.data.recipientEmail,
				sendHourVn: parsed.data.sendHourVn,
				sendMinuteVn: parsed.data.sendMinuteVn,
				deliveryMode: parsed.data.deliveryMode,
				updatedByUserId: ctx.userId,
				createdAt: now,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: weeklyStudentReportConfig.orgId,
				set: {
					enabled: parsed.data.enabled,
					recipientEmail: parsed.data.recipientEmail,
					sendHourVn: parsed.data.sendHourVn,
					sendMinuteVn: parsed.data.sendMinuteVn,
					deliveryMode: parsed.data.deliveryMode,
					updatedByUserId: ctx.userId,
					updatedAt: now,
				},
			});

		const updatedState = await loadWeeklyReportConfigState(db, ctx.orgId, now);
		const mailerConfigured = resolveMailer(deps) !== undefined;
		return c.json(formatConfigResponse(updatedState, true, mailerConfigured));
	});

	// 3. GET /api/weekly-reports/preview
	routes.get("/preview", async (c: WeeklyReportContext) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (ctx.role !== undefined && !canReadWeeklyReports(ctx.role)) {
			return c.json({ error: "forbidden" }, 403);
		}
		const canManage =
			ctx.role === undefined || canManageWeeklyReports(ctx.role);
		const parsed = weeklyReportPreviewQuerySchema.safeParse({
			weekStart: optionalQueryParam(c.req.query("weekStart")),
			includeHtml: optionalQueryParam(c.req.query("includeHtml")),
		});
		if (!parsed.success) {
			return c.json(
				{ error: "invalid query parameters", issues: parsed.error.issues },
				400,
			);
		}

		const now = readNow();
		const windowRes = resolveWeeklyReportWindow({
			now,
			weekStartISO: parsed.data.weekStart,
			triggerSource: "preview",
		});
		if (!windowRes.ok) {
			return c.json({ error: windowRes.error, code: windowRes.code }, 400);
		}

		const db = deps.getDb();
		const [configState, agg] = await Promise.all([
			loadWeeklyReportConfigState(db, ctx.orgId, now),
			aggregateWeeklyStudentReport(db, ctx.orgId, windowRes.window),
		]);

		const windowDto = serializeWeeklyReportWindow(windowRes.window);
		const emailParts = buildWeeklyStudentReportEmails({
			orgName: configState.orgName,
			recipientEmail: canManage
				? (configState.effectiveRecipientEmail ?? undefined)
				: undefined,
			includeRecipientInFooter: canManage,
			appOrigin: deps.appOrigin,
			window: windowDto,
			summary: agg.summary,
			students: agg.students,
			truncated: agg.truncated,
			excludedCorruptAttempts: agg.excludedCorruptAttempts,
		});

		const response: WeeklyReportPreviewResponse = {
			window: windowDto,
			effectiveRecipientEmail: canManage
				? configState.effectiveRecipientEmail
				: null,
			deliveryMode: "digest",
			summary: agg.summary,
			students: agg.students,
			estimatedBatches: emailParts.map((p) => ({
				partIndex: p.partIndex,
				partTotal: p.partTotal,
				studentCount: p.studentIds.length,
				htmlBytes: p.htmlBytes,
			})),
			truncated: agg.truncated,
			excludedCorruptAttempts: agg.excludedCorruptAttempts,
			...(parsed.data.includeHtml
				? {
						emailParts: emailParts.map((p) => ({
							partIndex: p.partIndex,
							partTotal: p.partTotal,
							subject: p.subject,
							htmlBytes: p.htmlBytes,
							html: p.html,
							text: p.text,
						})),
					}
				: {}),
		};

		c.header("Cache-Control", "private, no-store");
		return c.json(response);
	});

	// 4. POST /api/weekly-reports/send-now
	routes.post("/send-now", async (c: WeeklyReportContext) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (ctx.role !== undefined && !canManageWeeklyReports(ctx.role)) {
			return c.json({ error: "forbidden" }, 403);
		}
		let rawBody: unknown;
		try {
			rawBody = await c.req.json();
		} catch {
			return c.json({ error: "invalid JSON body" }, 400);
		}
		const parsed = weeklyReportSendNowBodySchema.safeParse(rawBody);
		if (!parsed.success) {
			return c.json(
				{ error: "invalid request body", issues: parsed.error.issues },
				400,
			);
		}

		const now = readNow();
		const nowMs = now.getTime();
		const windowRes = resolveWeeklyReportWindow({
			now,
			weekStartISO: parsed.data.weekStart,
			triggerSource: "manual",
		});
		if (!windowRes.ok) {
			return c.json({ error: windowRes.error, code: windowRes.code }, 400);
		}

		const db = deps.getDb();
		await recoverStuckWeeklyReportRuns(db, { orgId: ctx.orgId, now });

		// Ensure config row exists so CAS cooldown works on first manual send
		await db
			.insert(weeklyStudentReportConfig)
			.values({
				orgId: ctx.orgId,
				createdAt: now,
				updatedAt: now,
			})
			.onConflictDoNothing({ target: weeklyStudentReportConfig.orgId });

		const [activeRun] = await db
			.select({ id: weeklyStudentReportRun.id })
			.from(weeklyStudentReportRun)
			.where(
				and(
					eq(weeklyStudentReportRun.orgId, ctx.orgId),
					eq(weeklyStudentReportRun.status, "running"),
				),
			)
			.limit(1);
		if (activeRun) {
			return c.json(
				{
					error: "Một lượt gửi báo cáo tuần khác đang chạy",
					code: WEEKLY_REPORT_ERROR_CODES.SEND_IN_PROGRESS,
				},
				409,
			);
		}

		const [configBefore] = await db
			.select({ lastManualSendAt: weeklyStudentReportConfig.lastManualSendAt })
			.from(weeklyStudentReportConfig)
			.where(eq(weeklyStudentReportConfig.orgId, ctx.orgId))
			.limit(1);
		const previousLastManualSendAt = configBefore?.lastManualSendAt ?? null;
		const cooldownMs = Math.max(
			0,
			deps.weeklyReportManualCooldownMs ?? WEEKLY_REPORT_MANUAL_COOLDOWN_MS,
		);

		const claimConds = [eq(weeklyStudentReportConfig.orgId, ctx.orgId)];
		if (cooldownMs > 0) {
			const cutoff = new Date(nowMs - cooldownMs);
			const cooldownClause = or(
				isNull(weeklyStudentReportConfig.lastManualSendAt),
				lte(weeklyStudentReportConfig.lastManualSendAt, cutoff),
			);
			if (cooldownClause) claimConds.push(cooldownClause);
		}

		const claimed = await db
			.update(weeklyStudentReportConfig)
			.set({ lastManualSendAt: now, updatedAt: now })
			.where(and(...claimConds))
			.returning({ orgId: weeklyStudentReportConfig.orgId });

		if (claimed.length === 0) {
			const refMs = previousLastManualSendAt?.getTime() ?? nowMs;
			return cooldownResponse(c, refMs, nowMs, Math.max(cooldownMs, 1_000));
		}

		const rollbackCooldown = async () => {
			await db
				.update(weeklyStudentReportConfig)
				.set({
					lastManualSendAt: previousLastManualSendAt,
					updatedAt: readNow(),
				})
				.where(
					and(
						eq(weeklyStudentReportConfig.orgId, ctx.orgId),
						eq(weeklyStudentReportConfig.lastManualSendAt, now),
					),
				);
		};

		// Re-check running state after claiming cooldown
		const [racedRun] = await db
			.select({ id: weeklyStudentReportRun.id })
			.from(weeklyStudentReportRun)
			.where(
				and(
					eq(weeklyStudentReportRun.orgId, ctx.orgId),
					eq(weeklyStudentReportRun.status, "running"),
				),
			)
			.limit(1);
		if (racedRun) {
			await rollbackCooldown();
			return c.json(
				{
					error: "Một lượt gửi báo cáo tuần khác đang chạy",
					code: WEEKLY_REPORT_ERROR_CODES.SEND_IN_PROGRESS,
				},
				409,
			);
		}

		const configState = await loadWeeklyReportConfigState(db, ctx.orgId, now);
		const recipientEmail = configState.effectiveRecipientEmail;
		if (!recipientEmail) {
			await rollbackCooldown();
			return c.json(
				{
					error: "Chưa có email nhận báo cáo hợp lệ trong cấu hình tổ chức",
					code: WEEKLY_REPORT_ERROR_CODES.RECIPIENT_REQUIRED,
				},
				422,
			);
		}

		const mailer = resolveMailer(deps);
		if (!mailer) {
			await rollbackCooldown();
			return c.json(
				{
					error: "Hệ thống gửi email chưa sẵn sàng",
					code: WEEKLY_REPORT_ERROR_CODES.MAILER_UNAVAILABLE,
				},
				503,
			);
		}

		const agg = await aggregateWeeklyStudentReport(
			db,
			ctx.orgId,
			windowRes.window,
		);
		if (agg.summary.totalStudents === 0) {
			await rollbackCooldown();
			return c.json(
				{
					error: "Chưa có học viên đang học để gửi báo cáo tuần",
					code: WEEKLY_REPORT_ERROR_CODES.NO_ACTIVE_STUDENTS,
				},
				422,
			);
		}

		const windowDto = serializeWeeklyReportWindow(windowRes.window);
		const emailParts = buildWeeklyStudentReportEmails({
			orgName: configState.orgName,
			recipientEmail,
			appOrigin: deps.appOrigin,
			window: windowDto,
			summary: agg.summary,
			students: agg.students,
			truncated: agg.truncated,
			excludedCorruptAttempts: agg.excludedCorruptAttempts,
		});

		const batchesMeta: WeeklyReportBatchMeta[] = emailParts.map((part) => ({
			partIndex: part.partIndex,
			partTotal: part.partTotal,
			studentIds: part.studentIds,
			studentCount: part.studentIds.length,
			htmlBytes: part.htmlBytes,
			status: "pending",
			sentAt: null,
			lastError: null,
		}));

		const runId = crypto.randomUUID();
		await db.insert(weeklyStudentReportRun).values({
			id: runId,
			orgId: ctx.orgId,
			triggerSource: "manual",
			idempotencyKey: `manual:${windowRes.window.weekStartISO}:${runId}`,
			weekStartIso: windowRes.window.weekStartISO,
			weekEndIso: windowRes.window.weekEndISO,
			periodStartAt: windowRes.window.periodStartAt,
			periodEndAt: windowRes.window.periodEndAt,
			recipientEmail,
			deliveryMode: "digest",
			status: "running",
			studentCount: agg.summary.totalStudents,
			attentionCount: agg.summary.attentionCount,
			batchCount: batchesMeta.length,
			batchesSent: 0,
			batchesJson: JSON.stringify(batchesMeta),
			summaryJson: JSON.stringify(agg.summary),
			retryCount: 0,
			retryEpoch: 0,
			triggeredByUserId: ctx.userId,
			startedAt: now,
			createdAt: now,
			updatedAt: now,
		});

		const sendIntervalMs = resolveSendIntervalMs(deps);
		const shouldRunAsync =
			emailParts.length > WEEKLY_REPORT_SYNC_BATCH_THRESHOLD &&
			Boolean(deps.runInBackground);

		if (shouldRunAsync && deps.runInBackground) {
			deps.runInBackground(
				sendWeeklyReportBatches({
					db,
					runId,
					orgId: ctx.orgId,
					retryEpoch: 0,
					recipientEmail,
					orgName: configState.orgName,
					replyToEmail: configState.fallbackEmail,
					mailer,
					allBatchesMeta: batchesMeta,
					partsToSend: emailParts,
					sendIntervalMs,
					timeoutMs: BACKGROUND_MAIL_TIMEOUT_MS,
					now: readNow,
				}).catch((err) => {
					const message = err instanceof Error ? err.message : String(err);
					console.error(
						"[weekly-reports] background send failed:",
						sanitizeDeliveryError(message).rawError,
					);
				}),
			);
			return c.json(
				{
					runId,
					status: "running",
					recipientEmail,
					studentCount: agg.summary.totalStudents,
					attentionCount: agg.summary.attentionCount,
					batchCount: batchesMeta.length,
					batchesSent: 0,
				},
				202,
			);
		}

		const delivery = await sendWeeklyReportBatches({
			db,
			runId,
			orgId: ctx.orgId,
			retryEpoch: 0,
			recipientEmail,
			orgName: configState.orgName,
			replyToEmail: configState.fallbackEmail,
			mailer,
			allBatchesMeta: batchesMeta,
			partsToSend: emailParts,
			sendIntervalMs,
			timeoutMs: MANUAL_SYNC_MAIL_TIMEOUT_MS,
			now: readNow,
		});

		return c.json({
			runId,
			status: delivery.status,
			recipientEmail,
			studentCount: agg.summary.totalStudents,
			attentionCount: agg.summary.attentionCount,
			batchCount: delivery.batchCount,
			batchesSent: delivery.batchesSent,
			lastError: delivery.lastError,
			batches: delivery.batches,
		});
	});

	// 5. GET /api/weekly-reports/runs (R-10: chỉ canManageWeeklyReports)
	routes.get("/runs", async (c: WeeklyReportContext) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (ctx.role !== undefined && !canManageWeeklyReports(ctx.role)) {
			return c.json({ error: "forbidden" }, 403);
		}
		const parsed = weeklyReportRunsQuerySchema.safeParse({
			page: optionalQueryParam(c.req.query("page")),
			status: optionalQueryParam(c.req.query("status")),
			triggerSource: optionalQueryParam(c.req.query("triggerSource")),
		});
		if (!parsed.success) {
			return c.json(
				{ error: "invalid query parameters", issues: parsed.error.issues },
				400,
			);
		}

		const db = deps.getDb();
		const now = readNow();
		await recoverStuckWeeklyReportRuns(db, { orgId: ctx.orgId, now });

		const conds = [eq(weeklyStudentReportRun.orgId, ctx.orgId)];
		if (parsed.data.status) {
			conds.push(eq(weeklyStudentReportRun.status, parsed.data.status));
		}
		if (parsed.data.triggerSource) {
			conds.push(
				eq(weeklyStudentReportRun.triggerSource, parsed.data.triggerSource),
			);
		}

		const pageSize = WEEKLY_REPORT_RUNS_PAGE_SIZE;
		const offset = (parsed.data.page - 1) * pageSize;

		const [rows, totalRows] = await Promise.all([
			db
				.select()
				.from(weeklyStudentReportRun)
				.where(and(...conds))
				.orderBy(
					desc(weeklyStudentReportRun.createdAt),
					desc(weeklyStudentReportRun.id),
				)
				.limit(pageSize)
				.offset(offset),
			db
				.select({ total: count() })
				.from(weeklyStudentReportRun)
				.where(and(...conds)),
		]);

		const response: WeeklyReportRunsResponse = {
			rows: rows.map(serializeWeeklyReportRunRow),
			total: Number(totalRows[0]?.total ?? 0),
			page: parsed.data.page,
			pageSize,
		};

		c.header("Cache-Control", "private, no-store");
		return c.json(response);
	});

	// 6. POST /api/weekly-reports/runs/:runId/retry
	routes.post("/runs/:runId/retry", async (c: WeeklyReportContext) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (ctx.role !== undefined && !canManageWeeklyReports(ctx.role)) {
			return c.json({ error: "forbidden" }, 403);
		}

		const runId = c.req.param("runId");
		if (!runId) {
			return c.json({ error: "run not found" }, 404);
		}
		const db = deps.getDb();
		const now = readNow();
		await recoverStuckWeeklyReportRuns(db, { orgId: ctx.orgId, now });

		const [existing] = await db
			.select()
			.from(weeklyStudentReportRun)
			.where(
				and(
					eq(weeklyStudentReportRun.id, runId),
					eq(weeklyStudentReportRun.orgId, ctx.orgId),
				),
			)
			.limit(1);

		if (!existing) {
			return c.json({ error: "run not found" }, 404);
		}
		if (existing.status === "running") {
			return c.json(
				{
					error: "Lượt gửi này đang được xử lý",
					code: WEEKLY_REPORT_ERROR_CODES.RUN_IN_PROGRESS,
				},
				409,
			);
		}
		if (existing.status !== "failed" && existing.status !== "partial_failed") {
			return c.json(
				{
					error: "Chỉ có thể gửi lại lượt báo cáo bị lỗi hoặc lỗi một phần",
					code: WEEKLY_REPORT_ERROR_CODES.RUN_NOT_RETRYABLE,
				},
				409,
			);
		}
		if (existing.retryCount >= WEEKLY_REPORT_MAX_MANUAL_RETRIES) {
			return c.json(
				{
					error: `Đã đạt giới hạn ${WEEKLY_REPORT_MAX_MANUAL_RETRIES} lần gửi lại cho lượt này`,
					code: WEEKLY_REPORT_ERROR_CODES.RETRY_LIMIT_REACHED,
				},
				429,
			);
		}
		if (
			now.getTime() - existing.periodEndAt.getTime() >
			WEEKLY_REPORT_MAX_RETRY_AGE_DAYS * DAY_MS
		) {
			return c.json(
				{
					error: `Không thể gửi lại báo cáo đã quá ${WEEKLY_REPORT_MAX_RETRY_AGE_DAYS} ngày`,
					code: WEEKLY_REPORT_ERROR_CODES.RUN_NOT_RETRYABLE,
				},
				422,
			);
		}

		// Đọc lại email đích mới nhất từ cấu hình tổ chức (R-11)
		const configState = await loadWeeklyReportConfigState(db, ctx.orgId, now);
		const recipientEmail = configState.effectiveRecipientEmail;
		if (!recipientEmail) {
			return c.json(
				{
					error: "Chưa có email nhận báo cáo hợp lệ trong cấu hình tổ chức",
					code: WEEKLY_REPORT_ERROR_CODES.RECIPIENT_REQUIRED,
				},
				422,
			);
		}

		const mailer = resolveMailer(deps);
		if (!mailer) {
			return c.json(
				{
					error: "Hệ thống gửi email chưa sẵn sàng",
					code: WEEKLY_REPORT_ERROR_CODES.MAILER_UNAVAILABLE,
				},
				503,
			);
		}

		// Atomic CAS tăng retry_count + 1, retry_epoch + 1
		const prevEpoch = existing.retryEpoch;
		const nextEpoch = prevEpoch + 1;
		const nextRetryCount = existing.retryCount + 1;

		const claimed = await db
			.update(weeklyStudentReportRun)
			.set({
				status: "running",
				retryCount: nextRetryCount,
				retryEpoch: nextEpoch,
				recipientEmail,
				updatedAt: now,
			})
			.where(
				and(
					eq(weeklyStudentReportRun.id, runId),
					eq(weeklyStudentReportRun.orgId, ctx.orgId),
					inArray(weeklyStudentReportRun.status, ["failed", "partial_failed"]),
					eq(weeklyStudentReportRun.retryEpoch, prevEpoch),
				),
			)
			.returning({ id: weeklyStudentReportRun.id });

		if (claimed.length === 0) {
			return c.json(
				{
					error: "Trạng thái lượt gửi đã thay đổi, vui lòng tải lại",
					code: WEEKLY_REPORT_ERROR_CODES.RUN_IN_PROGRESS,
				},
				409,
			);
		}

		// Tái dựng dữ liệu đúng [periodStartAt, periodEndAt) của lượt gốc
		const sundayISO = new Date(
			Date.parse(`${existing.weekEndIso}T00:00:00Z`) + DAY_MS,
		)
			.toISOString()
			.slice(0, 10);
		const sundayStartAt = new Date(`${sundayISO}T00:00:00.000+07:00`);
		const periodEndMs = existing.periodEndAt.getTime();
		const endKeyVN = vietnamDateKeyOf(
			new Date(Math.max(existing.periodStartAt.getTime(), periodEndMs - 1)),
		);
		const effectiveEndDateISO =
			endKeyVN < existing.weekEndIso ? endKeyVN : existing.weekEndIso;
		const isPartialWeek =
			existing.triggerSource === "manual" &&
			effectiveEndDateISO < existing.weekEndIso;
		const runWindow = {
			weekStartISO: existing.weekStartIso,
			weekEndISO: existing.weekEndIso,
			effectiveEndDateISO,
			periodStartAt: existing.periodStartAt,
			periodEndAt: existing.periodEndAt,
			sundayStartAt,
			isPartialWeek,
		};

		const agg = await aggregateWeeklyStudentReport(db, ctx.orgId, runWindow);
		const windowDto = serializeWeeklyReportWindow(runWindow);
		const studentById = new Map(agg.students.map((s) => [s.studentId, s]));

		// Giữ nguyên batchCount và studentIds từng lô (R-11)
		const existingBatches = parseRunBatchesJson(existing.batchesJson);
		const pendingBatchesMeta = existingBatches.filter(
			(b) => b.status !== "sent",
		);
		const partsToSend = [];
		let startRankCursor = 1;
		for (const batch of existingBatches) {
			const batchStudents = batch.studentIds
				.map((id) => studentById.get(id))
				.filter((s): s is NonNullable<typeof s> => Boolean(s));
			if (batch.status !== "sent" && batchStudents.length > 0) {
				partsToSend.push(
					renderWeeklyStudentReportFixedBatch(
						{
							orgName: configState.orgName,
							recipientEmail,
							appOrigin: deps.appOrigin,
							window: windowDto,
							summary: agg.summary,
							students: agg.students,
							truncated: agg.truncated,
							excludedCorruptAttempts: agg.excludedCorruptAttempts,
						},
						{
							partIndex: batch.partIndex,
							partTotal: existingBatches.length,
							students: batchStudents,
							startRank: startRankCursor,
						},
					),
				);
			}
			startRankCursor += batch.studentIds.length;
		}

		// Nếu không có part hợp lệ nào (vd dữ liệu cũ không có batch metadata), tái tạo 1 lần từ existingBatches
		if (partsToSend.length === 0 && pendingBatchesMeta.length > 0) {
			const finishAt = readNow();
			const updatedBatches = existingBatches.map((b) =>
				b.status === "sent"
					? b
					: {
							...b,
							status: "failed" as const,
							lastError: "Không tìm thấy học viên trong lô cần gửi lại",
						},
			);
			const sentCount = updatedBatches.filter(
				(b) => b.status === "sent",
			).length;
			const finalStatus = sentCount > 0 ? "partial_failed" : "failed";
			await db
				.update(weeklyStudentReportRun)
				.set({
					status: finalStatus,
					batchesJson: JSON.stringify(updatedBatches),
					batchesSent: sentCount,
					lastError: "Không tìm thấy học viên trong lô cần gửi lại",
					finishedAt: finishAt,
					updatedAt: finishAt,
				})
				.where(
					and(
						eq(weeklyStudentReportRun.id, runId),
						eq(weeklyStudentReportRun.retryEpoch, nextEpoch),
					),
				);
			return c.json({
				runId,
				status: finalStatus,
				recipientEmail,
				retryCount: nextRetryCount,
				retryEpoch: nextEpoch,
				batchCount: updatedBatches.length,
				batchesSent: sentCount,
				batches: updatedBatches,
				lastError: "Không tìm thấy học viên trong lô cần gửi lại",
			});
		}

		const sendIntervalMs = resolveSendIntervalMs(deps);
		const shouldRunAsync =
			partsToSend.length > WEEKLY_REPORT_SYNC_BATCH_THRESHOLD &&
			Boolean(deps.runInBackground);

		if (shouldRunAsync && deps.runInBackground) {
			deps.runInBackground(
				sendWeeklyReportBatches({
					db,
					runId,
					orgId: ctx.orgId,
					retryEpoch: nextEpoch,
					recipientEmail,
					orgName: configState.orgName,
					replyToEmail: configState.fallbackEmail,
					mailer,
					allBatchesMeta: existingBatches,
					partsToSend,
					sendIntervalMs,
					timeoutMs: BACKGROUND_MAIL_TIMEOUT_MS,
					now: readNow,
				}).catch((err) => {
					const message = err instanceof Error ? err.message : String(err);
					console.error(
						"[weekly-reports] background retry failed:",
						sanitizeDeliveryError(message).rawError,
					);
				}),
			);
			return c.json(
				{
					runId,
					status: "running",
					recipientEmail,
					retryCount: nextRetryCount,
					retryEpoch: nextEpoch,
					batchCount: existingBatches.length,
					batchesSent: existingBatches.filter((b) => b.status === "sent")
						.length,
				},
				202,
			);
		}

		const delivery = await sendWeeklyReportBatches({
			db,
			runId,
			orgId: ctx.orgId,
			retryEpoch: nextEpoch,
			recipientEmail,
			orgName: configState.orgName,
			replyToEmail: configState.fallbackEmail,
			mailer,
			allBatchesMeta: existingBatches,
			partsToSend,
			sendIntervalMs,
			timeoutMs: MANUAL_SYNC_MAIL_TIMEOUT_MS,
			now: readNow,
		});

		return c.json({
			runId,
			status: delivery.status,
			recipientEmail,
			retryCount: nextRetryCount,
			retryEpoch: nextEpoch,
			batchCount: delivery.batchCount,
			batchesSent: delivery.batchesSent,
			batches: delivery.batches,
			lastError: delivery.lastError,
		});
	});

	return routes;
}
