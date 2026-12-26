import {
	RECORDING_ERROR_CODES,
	sessionRecordingUpdateSchema,
	sessionZoomResetRequestSchema,
	ZOOM_ERROR_CODES,
	zoomManualResetRequestSchema,
} from "@teacher-os/api/contracts";
import { parseStartDateStrict } from "@teacher-os/api/skeleton";
import {
	canManageZoomMeetings,
	canResetZoomPool,
	isClassScopedRole,
} from "@teacher-os/auth/role";
import { classTable } from "@teacher-os/db/schema/class";
import { classSessionMeeting } from "@teacher-os/db/schema/class-session-meeting";
import { and, eq } from "drizzle-orm";
import { type Context, Hono, type Next } from "hono";
import type { AppDeps, KernelCtx } from "../app";
import { recordingVideoResponse } from "../lib/recording-video-response";
import {
	bulkCreateMeetingsForClass,
	ensureSessionMeeting,
	forceCreateManualZoomMeeting,
	forceResetSessionZoomMeeting,
	syncRecordingForOccurrence,
	updateSessionRecordingManual,
	type ZoomServiceDeps,
} from "../lib/zoom/session-zoom-service";
import { ZoomIntegrationError } from "../lib/zoom/zoom-client";
import { hasAnyZoomSource } from "../lib/zoom/zoom-pool";

export type ZoomRouteDeps = Pick<
	AppDeps,
	| "getDb"
	| "runInBackground"
	| "zoom"
	| "zoomFetch"
	| "getZoomClient"
	| "zoomCredentialsSecret"
	| "getRecordingStore"
	| "now"
>;

export function zoomDepsFrom(deps: ZoomRouteDeps): ZoomServiceDeps {
	return {
		db: deps.getDb(),
		zoom: deps.zoom,
		fetchFn: deps.zoomFetch,
		getZoomClient: deps.getZoomClient,
		zoomCredentialsSecret: deps.zoomCredentialsSecret,
		recordingStore: deps.getRecordingStore?.(),
		runInBackground: deps.runInBackground,
		now: deps.now,
	};
}

export async function runZoomSyncTask(
	deps: ZoomRouteDeps,
	task: () => Promise<void>,
): Promise<void> {
	if (!(await hasAnyZoomSource(zoomDepsFrom(deps)))) return;
	const wrapped = task().catch((err) => {
		console.warn("[zoom] background sync error", err);
	});
	if (deps.runInBackground) {
		deps.runInBackground(wrapped);
	} else {
		await wrapped;
	}
}

/**
 * Chủ trung tâm chỉ kết thúc phòng của trung tâm mình. Giáo viên một-trung-tâm
 * giữ tầm với cũ, vì phòng tạo thủ công không có dòng nào để biết thuộc nơi nào.
 */
function centerForceEndReach(role: string | undefined): "pool" | "org" {
	return role === "owner" ? "org" : "pool";
}

export function zoomMeetingRoutes(deps: AppDeps) {
	const router = new Hono<{ Variables: { kernelCtx: KernelCtx } }>();
	const allowedOrigins = Array.isArray(deps.corsOrigin)
		? deps.corsOrigin
		: typeof deps.corsOrigin === "string"
			? [deps.corsOrigin]
			: [];

	async function setNoStore(c: Context, next: Next) {
		c.header("Cache-Control", "no-store");
		return next();
	}

	async function requireWriteCsrf(c: Context, next: Next) {
		const origin = c.req.header("Origin") ?? "";
		if (!allowedOrigins.includes(origin)) {
			return c.json({ error: "origin not allowed" }, 403);
		}
		const contentType = c.req.header("Content-Type") ?? "";
		if (!contentType.toLowerCase().startsWith("application/json")) {
			return c.json({ error: "content-type must be application/json" }, 415);
		}
		return next();
	}

	router.post("/zoom/manual-reset", setNoStore, requireWriteCsrf, async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (!canResetZoomPool(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}

		const raw = await c.req.json().catch(() => null);
		if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
			return c.json({ error: "invalid body" }, 400);
		}
		const parsed = zoomManualResetRequestSchema.safeParse(raw);
		if (!parsed.success) {
			return c.json(
				{
					error:
						parsed.error.issues[0]?.message ?? "Dữ liệu yêu cầu không hợp lệ.",
				},
				400,
			);
		}

		try {
			const res = await forceCreateManualZoomMeeting(zoomDepsFrom(deps), {
				orgId: ctx.orgId,
				reach: centerForceEndReach(ctx.role),
				actorUserId: ctx.userId,
				topic: parsed.data.topic,
				durMinutes: parsed.data.durMinutes,
			});
			return c.json(res);
		} catch (err) {
			if (err instanceof ZoomIntegrationError) {
				return c.json(
					{ error: err.message, code: err.code },
					err.status as 400 | 404 | 409 | 429 | 502 | 503 | 504,
				);
			}
			return c.json(
				{
					error: "Không tạo được phòng Zoom thủ công.",
					code: ZOOM_ERROR_CODES.API_ERROR,
				},
				502,
			);
		}
	});

	router.post(
		"/classes/:classId/sessions/:date/zoom/reset",
		setNoStore,
		requireWriteCsrf,
		async (c) => {
			const ctx = c.get("kernelCtx");
			if (!ctx) return c.json({ error: "unauthorized" }, 401);
			if (!canManageZoomMeetings(ctx.role)) {
				return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
			}
			const classId = c.req.param("classId") ?? "";
			const dateISO = parseStartDateStrict(c.req.param("date") ?? "");
			if (!dateISO) {
				return c.json({ error: "invalid date", reason: "invalid-date" }, 400);
			}

			const raw = await c.req.json().catch(() => null);
			if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
				return c.json({ error: "invalid body" }, 400);
			}
			const parsed = sessionZoomResetRequestSchema.safeParse(raw);
			if (!parsed.success) {
				return c.json(
					{
						error:
							parsed.error.issues[0]?.message ??
							"Dữ liệu yêu cầu không hợp lệ.",
					},
					400,
				);
			}

			const db = deps.getDb();
			const [cls] = await db
				.select({ id: classTable.id })
				.from(classTable)
				.where(and(eq(classTable.id, classId), eq(classTable.orgId, ctx.orgId)))
				.limit(1);
			if (!cls) {
				return c.json({ error: "class not found" }, 404);
			}

			try {
				const res = await forceResetSessionZoomMeeting(zoomDepsFrom(deps), {
					orgId: ctx.orgId,
					classId,
					dateISO,
					reach: isClassScopedRole(ctx.role)
						? "session"
						: centerForceEndReach(ctx.role),
					actorUserId: ctx.userId,
				});
				return c.json(res);
			} catch (err) {
				if (err instanceof ZoomIntegrationError) {
					return c.json(
						{ error: err.message, code: err.code },
						err.status as 400 | 404 | 409 | 429 | 502 | 503 | 504,
					);
				}
				return c.json(
					{
						error: "Không tạo lại được Zoom cho buổi học.",
						code: ZOOM_ERROR_CODES.API_ERROR,
					},
					502,
				);
			}
		},
	);

	router.post(
		"/classes/:classId/sessions/:date/zoom",
		requireWriteCsrf,
		async (c) => {
			const ctx = c.get("kernelCtx");
			if (!ctx) return c.json({ error: "unauthorized" }, 401);
			const classId = c.req.param("classId") ?? "";
			const dateISO = parseStartDateStrict(c.req.param("date") ?? "");
			if (!dateISO) {
				return c.json({ error: "invalid date", reason: "invalid-date" }, 400);
			}
			const db = deps.getDb();
			const [cls] = await db
				.select({ id: classTable.id })
				.from(classTable)
				.where(and(eq(classTable.id, classId), eq(classTable.orgId, ctx.orgId)))
				.limit(1);
			if (!cls) {
				return c.json({ error: "class not found" }, 404);
			}

			try {
				const res = await ensureSessionMeeting(zoomDepsFrom(deps), {
					orgId: ctx.orgId,
					classId,
					dateISO,
				});
				return c.json(res);
			} catch (err) {
				if (err instanceof ZoomIntegrationError) {
					return c.json(
						{ error: err.message, code: err.code },
						err.status as 400 | 404 | 409 | 429 | 502 | 503 | 504,
					);
				}
				return c.json(
					{
						error: "Không tạo được Zoom.",
						code: ZOOM_ERROR_CODES.API_ERROR,
					},
					502,
				);
			}
		},
	);

	router.post("/classes/:classId/zoom/bulk", requireWriteCsrf, async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const classId = c.req.param("classId") ?? "";
		const db = deps.getDb();
		const [cls] = await db
			.select({ id: classTable.id })
			.from(classTable)
			.where(and(eq(classTable.id, classId), eq(classTable.orgId, ctx.orgId)))
			.limit(1);
		if (!cls) {
			return c.json({ error: "class not found" }, 404);
		}

		try {
			const res = await bulkCreateMeetingsForClass(zoomDepsFrom(deps), {
				orgId: ctx.orgId,
				classId,
			});
			return c.json(res);
		} catch (err) {
			if (err instanceof ZoomIntegrationError) {
				return c.json(
					{ error: err.message, code: err.code },
					err.status as 400 | 404 | 409 | 429 | 502 | 503 | 504,
				);
			}
			return c.json(
				{
					error: "Không tạo được Zoom cho lớp.",
					code: ZOOM_ERROR_CODES.API_ERROR,
				},
				502,
			);
		}
	});

	router.post(
		"/classes/:classId/sessions/:date/recording/sync",
		requireWriteCsrf,
		async (c) => {
			const ctx = c.get("kernelCtx");
			if (!ctx) return c.json({ error: "unauthorized" }, 401);
			const classId = c.req.param("classId") ?? "";
			const dateISO = parseStartDateStrict(c.req.param("date") ?? "");
			if (!dateISO) {
				return c.json({ error: "invalid date", reason: "invalid-date" }, 400);
			}
			const db = deps.getDb();
			const [cls] = await db
				.select({ id: classTable.id })
				.from(classTable)
				.where(and(eq(classTable.id, classId), eq(classTable.orgId, ctx.orgId)))
				.limit(1);
			if (!cls) {
				return c.json({ error: "class not found" }, 404);
			}

			if (!(await hasAnyZoomSource(zoomDepsFrom(deps)))) {
				return c.json(
					{
						error: "Chưa cấu hình Zoom cho hệ thống.",
						code: ZOOM_ERROR_CODES.NOT_CONFIGURED,
					},
					503,
				);
			}

			try {
				const res = await syncRecordingForOccurrence(zoomDepsFrom(deps), {
					orgId: ctx.orgId,
					classId,
					dateISO,
				});
				return c.json(res);
			} catch (err) {
				if (err instanceof ZoomIntegrationError) {
					return c.json(
						{ error: err.message, code: err.code },
						err.status as 400 | 404 | 409 | 429 | 502 | 503 | 504,
					);
				}
				return c.json(
					{
						error: "Không đồng bộ được recording từ Zoom.",
						code: ZOOM_ERROR_CODES.API_ERROR,
					},
					502,
				);
			}
		},
	);

	router.put(
		"/classes/:classId/sessions/:date/recording",
		requireWriteCsrf,
		async (c) => {
			const ctx = c.get("kernelCtx");
			if (!ctx) return c.json({ error: "unauthorized" }, 401);
			const classId = c.req.param("classId") ?? "";
			const dateISO = parseStartDateStrict(c.req.param("date") ?? "");
			if (!dateISO) {
				return c.json({ error: "invalid date", reason: "invalid-date" }, 400);
			}
			const db = deps.getDb();
			const [cls] = await db
				.select({ id: classTable.id })
				.from(classTable)
				.where(and(eq(classTable.id, classId), eq(classTable.orgId, ctx.orgId)))
				.limit(1);
			if (!cls) {
				return c.json({ error: "class not found" }, 404);
			}

			const raw = await c.req.json().catch(() => null);
			const parsed = sessionRecordingUpdateSchema.safeParse(raw);
			if (!parsed.success) {
				return c.json(
					{
						error:
							parsed.error.issues[0]?.message ?? "Link recording không hợp lệ.",
					},
					400,
				);
			}

			const updated = await updateSessionRecordingManual(
				db,
				{
					orgId: ctx.orgId,
					classId,
					dateISO,
					recordingUrl: parsed.data.recordingUrl,
				},
				{
					recordingStore: deps.getRecordingStore?.(),
					runInBackground: deps.runInBackground,
					now: deps.now,
				},
			);
			if (!updated) {
				return c.json(
					{
						error:
							"Buổi học đang có video lưu trên hệ thống nên không gán link tay được.",
						code: RECORDING_ERROR_CODES.LOCKED,
					},
					409,
				);
			}
			return c.json({
				status: updated.status,
				recordingUrl: updated.recordingUrl,
				recordingSource: updated.recordingUrl ? "external" : null,
				hasRecordingVideo: false,
				recordingExpiresAt: null,
				recordingPartial: false,
				syncedAt: updated.syncedAt,
				message: null,
			});
		},
	);

	router.get("/classes/:classId/sessions/:date/recording/video", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) {
			c.header("Cache-Control", "no-store");
			return c.json({ error: "unauthorized" }, 401);
		}
		const classId = c.req.param("classId") ?? "";
		const dateISO = parseStartDateStrict(c.req.param("date") ?? "");
		if (!dateISO) {
			c.header("Cache-Control", "no-store");
			return c.json({ error: "invalid date", reason: "invalid-date" }, 400);
		}
		const db = deps.getDb();
		const [cls] = await db
			.select({ id: classTable.id })
			.from(classTable)
			.where(and(eq(classTable.id, classId), eq(classTable.orgId, ctx.orgId)))
			.limit(1);
		if (!cls) {
			c.header("Cache-Control", "no-store");
			return c.json({ error: "class not found" }, 404);
		}

		const store = deps.getRecordingStore?.();
		if (!store) {
			c.header("Cache-Control", "no-store");
			return c.json(
				{
					error: "Chưa cấu hình kho lưu trữ recording.",
					code: RECORDING_ERROR_CODES.DISABLED,
				},
				503,
			);
		}

		const [meeting] = await db
			.select({
				recordingStatus: classSessionMeeting.recordingStatus,
				recordingStorageKey: classSessionMeeting.recordingStorageKey,
				recordingMimeType: classSessionMeeting.recordingMimeType,
				recordingSizeBytes: classSessionMeeting.recordingSizeBytes,
				recordingExpiresAt: classSessionMeeting.recordingExpiresAt,
			})
			.from(classSessionMeeting)
			.where(
				and(
					eq(classSessionMeeting.orgId, ctx.orgId),
					eq(classSessionMeeting.classId, classId),
					eq(classSessionMeeting.date, dateISO),
				),
			)
			.limit(1);

		if (!meeting) {
			c.header("Cache-Control", "no-store");
			return c.json(
				{
					error: "Không tìm thấy recording.",
					code: RECORDING_ERROR_CODES.NOT_FOUND,
				},
				404,
			);
		}

		const now = deps.now ? deps.now() : new Date();
		const isExpired =
			meeting.recordingStatus === "expired" ||
			Boolean(
				meeting.recordingStorageKey &&
					meeting.recordingExpiresAt &&
					meeting.recordingExpiresAt.getTime() <= now.getTime(),
			);
		if (isExpired) {
			c.header("Cache-Control", "no-store");
			return c.json(
				{
					error: "Recording đã hết hạn lưu trữ (90 ngày).",
					code: RECORDING_ERROR_CODES.EXPIRED,
				},
				410,
			);
		}

		if (!meeting.recordingStorageKey) {
			c.header("Cache-Control", "no-store");
			return c.json(
				{
					error: "Buổi học chưa có video recording lưu trữ.",
					code: RECORDING_ERROR_CODES.NOT_FOUND,
				},
				404,
			);
		}

		const response = await recordingVideoResponse(
			store,
			{
				storageKey: meeting.recordingStorageKey,
				mimeType: meeting.recordingMimeType,
				sizeBytes: meeting.recordingSizeBytes,
				fileName: `recording-${dateISO}.mp4`,
			},
			{ rangeHeader: c.req.header("Range") },
		);

		if (!response) {
			c.header("Cache-Control", "no-store");
			return c.json(
				{
					error: "Không tìm thấy file video recording trong kho lưu trữ.",
					code: RECORDING_ERROR_CODES.NOT_FOUND,
				},
				404,
			);
		}

		return response;
	});

	return router;
}
