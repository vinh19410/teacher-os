import {
	type AdminZoomAccountListResponse,
	type AdminZoomAccountTestResponse,
	type AdminZoomAccountView,
	adminZoomAccountCreateSchema,
	adminZoomAccountUpdateSchema,
	ZOOM_ACCOUNT_ERROR_CODES,
	ZOOM_ACCOUNT_LICENSE_TYPES,
	type ZoomAccountLicenseType,
	type ZoomPoolMode,
} from "@teacher-os/api/contracts";
import { addDaysISO, vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import { classSessionMeeting, zoomAccount } from "@teacher-os/db/schema/index";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { type Context, Hono } from "hono";
import type { z } from "zod";
import type { Db } from "../app";
import { type AdminEnv, createRequireAdmin } from "../lib/require-admin";
import {
	decryptZoomSecret,
	encryptZoomSecret,
	maskZoomSecretHint,
} from "../lib/zoom/credentials-crypto";
import {
	createZoomClient,
	type FetchFn,
	isZoomConfigured,
	type ZoomConfig,
} from "../lib/zoom/zoom-client";
import type { SessionUser } from "../session";

export interface AdminZoomDeps {
	getDb(): Db;
	getSessionUser(headers: Headers): Promise<SessionUser | null>;
	adminEmails: string[];
	adminOrigins: string | string[];
	zoom?: ZoomConfig;
	zoomFetch?: FetchFn;
	zoomCredentialsSecret?: string;
	now?: () => Date;
}

const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"];
const VALID_LICENSE_SET = new Set<string>(ZOOM_ACCOUNT_LICENSE_TYPES);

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
			/UNIQUE constraint failed/i.test(msg) ||
			/SQLITE_CONSTRAINT_UNIQUE/i.test(msg) ||
			/SQLITE_CONSTRAINT_PRIMARYKEY/i.test(msg)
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

function toIsoOrNull(d: Date | null | undefined): string | null {
	if (d instanceof Date && !Number.isNaN(d.getTime())) {
		return d.toISOString();
	}
	return null;
}

function toIsoRequired(d: Date | null | undefined): string {
	return toIsoOrNull(d) ?? new Date(0).toISOString();
}

function normalizeLicenseType(
	raw: string | null | undefined,
): ZoomAccountLicenseType | null {
	if (!raw) return null;
	return VALID_LICENSE_SET.has(raw) ? (raw as ZoomAccountLicenseType) : null;
}

async function readJsonBody<S extends z.ZodType>(
	c: Context<AdminEnv>,
	schema: S,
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
		return {
			ok: false,
			response: c.json(
				{
					error:
						parsed.error.issues[0]?.message ??
						"Dữ liệu tài khoản Zoom không hợp lệ.",
				},
				400,
			),
		};
	}
	return { ok: true, data: parsed.data };
}

interface DependencyCounts {
	upcomingMeetingCount: number;
	pendingRecordingCount: number;
}

async function loadAccountDependencies(
	db: Db,
	now: Date,
	accountIdFilter?: string,
): Promise<Map<string, DependencyCounts>> {
	const nowMs = now.getTime();
	const todayISO = vietnamTodayISO(now);
	const minPendingDateISO = addDaysISO(todayISO, -4);

	const rows = await db
		.select({
			zoomAccountId: classSessionMeeting.zoomAccountId,
			date: classSessionMeeting.date,
			scheduledEndMs: classSessionMeeting.scheduledEndMs,
			recordingStorageKey: classSessionMeeting.recordingStorageKey,
			recordingStatus: classSessionMeeting.recordingStatus,
			recordingExpiresAt: classSessionMeeting.recordingExpiresAt,
			recordingZoomTrashStatus: classSessionMeeting.recordingZoomTrashStatus,
		})
		.from(classSessionMeeting)
		.where(
			and(
				isNotNull(classSessionMeeting.zoomMeetingId),
				accountIdFilter
					? eq(classSessionMeeting.zoomAccountId, accountIdFilter)
					: isNotNull(classSessionMeeting.zoomAccountId),
			),
		);

	const counts = new Map<string, DependencyCounts>();
	for (const row of rows) {
		const id = row.zoomAccountId;
		if (!id) continue;
		const entry = counts.get(id) ?? {
			upcomingMeetingCount: 0,
			pendingRecordingCount: 0,
		};

		const isUpcoming =
			row.scheduledEndMs !== null
				? row.scheduledEndMs >= nowMs
				: row.date >= todayISO;
		if (isUpcoming) {
			entry.upcomingMeetingCount += 1;
		}

		const isStorageLive =
			row.recordingStorageKey !== null &&
			(row.recordingExpiresAt === null ||
				row.recordingExpiresAt.getTime() > nowMs);
		const isPendingReup =
			row.recordingStorageKey === null &&
			(row.recordingStatus === "pending" || row.recordingStatus === "failed") &&
			row.date >= minPendingDateISO;
		const isPendingTrash =
			isStorageLive &&
			(row.recordingZoomTrashStatus === "pending" ||
				row.recordingZoomTrashStatus === "failed");

		if (isPendingReup || isPendingTrash) {
			entry.pendingRecordingCount += 1;
		}

		counts.set(id, entry);
	}
	return counts;
}

function toAccountView(
	row: typeof zoomAccount.$inferSelect,
	depsCount?: DependencyCounts,
): AdminZoomAccountView {
	return {
		id: row.id,
		label: row.label,
		accountId: row.accountId,
		clientId: row.clientId,
		clientSecretHint: row.clientSecretHint || "••••",
		hostUser: row.hostUser,
		enabled: Boolean(row.enabled),
		cooldownUntil: toIsoOrNull(row.cooldownUntil),
		lastError: row.lastError ?? null,
		lastErrorCode: row.lastErrorCode ?? null,
		lastErrorAt: toIsoOrNull(row.lastErrorAt),
		lastUsedAt: toIsoOrNull(row.lastUsedAt),
		lastVerifiedAt: toIsoOrNull(row.lastVerifiedAt),
		zoomLicenseType: normalizeLicenseType(row.zoomLicenseType),
		upcomingMeetingCount: depsCount?.upcomingMeetingCount ?? 0,
		pendingRecordingCount: depsCount?.pendingRecordingCount ?? 0,
		createdAt: toIsoRequired(row.createdAt),
		updatedAt: toIsoRequired(row.updatedAt),
	};
}

export function adminZoomRoutes(deps: AdminZoomDeps) {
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
		console.error("[admin-zoom] unhandled error", {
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
		if (c.req.method === "DELETE" || c.req.path.endsWith("/test")) {
			return next();
		}
		const contentType = c.req.header("Content-Type") ?? "";
		if (!contentType.toLowerCase().startsWith("application/json")) {
			return c.json({ error: "content-type must be application/json" }, 415);
		}
		return next();
	});

	router.get("/accounts", async (c) => {
		const db = withDb();
		const now = getNow();
		const [rows, depCounts] = await Promise.all([
			db
				.select()
				.from(zoomAccount)
				.orderBy(asc(zoomAccount.createdAt), asc(zoomAccount.id)),
			loadAccountDependencies(db, now),
		]);
		const envFallbackConfigured = isZoomConfigured(deps.zoom);
		const mode: ZoomPoolMode =
			rows.length > 0
				? "pool"
				: envFallbackConfigured
					? "env_fallback"
					: "unconfigured";

		const body: AdminZoomAccountListResponse = {
			mode,
			envFallbackConfigured,
			accounts: rows.map((row) => toAccountView(row, depCounts.get(row.id))),
		};
		return c.json(body);
	});

	router.post("/accounts", async (c) => {
		const parsed = await readJsonBody(c, adminZoomAccountCreateSchema);
		if (!parsed.ok) return parsed.response;

		const masterSecret = deps.zoomCredentialsSecret?.trim() ?? "";
		if (!masterSecret) {
			return c.json(
				{
					error: "Thiếu khóa mã hóa thông tin Zoom trên máy chủ.",
					code: ZOOM_ACCOUNT_ERROR_CODES.ENCRYPTION_UNAVAILABLE,
				},
				503,
			);
		}

		const encryptedSecret = await encryptZoomSecret(
			parsed.data.clientSecret,
			masterSecret,
		);
		const hint = maskZoomSecretHint(parsed.data.clientSecret);
		const id = crypto.randomUUID();
		const db = withDb();

		try {
			const [inserted] = await db
				.insert(zoomAccount)
				.values({
					id,
					label: parsed.data.label,
					accountId: parsed.data.accountId,
					clientId: parsed.data.clientId,
					clientSecretEncrypted: encryptedSecret,
					clientSecretHint: hint,
					hostUser: parsed.data.hostUser,
					enabled: parsed.data.enabled,
				})
				.returning();
			if (!inserted) {
				return c.json({ error: "Không lưu được tài khoản Zoom." }, 500);
			}
			return c.json({ account: toAccountView(inserted) }, 201);
		} catch (err) {
			if (isUniqueConstraintError(err)) {
				return c.json(
					{
						error: "Cặp Account ID và Client ID này đã tồn tại trong pool.",
						code: ZOOM_ACCOUNT_ERROR_CODES.DUPLICATE,
					},
					409,
				);
			}
			throw err;
		}
	});

	router.patch("/accounts/:id", async (c) => {
		const id = c.req.param("id") ?? "";
		const parsed = await readJsonBody(c, adminZoomAccountUpdateSchema);
		if (!parsed.ok) return parsed.response;

		const db = withDb();
		const [existing] = await db
			.select()
			.from(zoomAccount)
			.where(eq(zoomAccount.id, id))
			.limit(1);
		if (!existing) {
			return c.json(
				{
					error: "Không tìm thấy tài khoản Zoom.",
					code: ZOOM_ACCOUNT_ERROR_CODES.NOT_FOUND,
				},
				404,
			);
		}

		const patch: Partial<typeof zoomAccount.$inferInsert> = {};
		let credentialsChanged = false;

		if (parsed.data.label !== undefined) {
			patch.label = parsed.data.label;
		}
		if (
			parsed.data.accountId !== undefined &&
			parsed.data.accountId !== existing.accountId
		) {
			patch.accountId = parsed.data.accountId;
			credentialsChanged = true;
		}
		if (
			parsed.data.clientId !== undefined &&
			parsed.data.clientId !== existing.clientId
		) {
			patch.clientId = parsed.data.clientId;
			credentialsChanged = true;
		}
		if (
			parsed.data.hostUser !== undefined &&
			parsed.data.hostUser !== existing.hostUser
		) {
			patch.hostUser = parsed.data.hostUser;
			credentialsChanged = true;
		}
		if (
			parsed.data.clientSecret !== undefined &&
			parsed.data.clientSecret.length > 0
		) {
			const masterSecret = deps.zoomCredentialsSecret?.trim() ?? "";
			if (!masterSecret) {
				return c.json(
					{
						error: "Thiếu khóa mã hóa thông tin Zoom trên máy chủ.",
						code: ZOOM_ACCOUNT_ERROR_CODES.ENCRYPTION_UNAVAILABLE,
					},
					503,
				);
			}
			patch.clientSecretEncrypted = await encryptZoomSecret(
				parsed.data.clientSecret,
				masterSecret,
			);
			patch.clientSecretHint = maskZoomSecretHint(parsed.data.clientSecret);
			credentialsChanged = true;
		}
		if (parsed.data.enabled !== undefined) {
			patch.enabled = parsed.data.enabled;
		}
		if (credentialsChanged) {
			patch.cooldownUntil = null;
			patch.lastError = null;
			patch.lastErrorCode = null;
			patch.lastErrorAt = null;
			patch.lastVerifiedAt = null;
			patch.zoomLicenseType = null;
		} else if (parsed.data.clearCooldown) {
			patch.cooldownUntil = null;
			patch.lastError = null;
			patch.lastErrorCode = null;
			patch.lastErrorAt = null;
		}

		let updated = existing;
		if (Object.keys(patch).length > 0) {
			try {
				const [row] = await db
					.update(zoomAccount)
					.set(patch)
					.where(eq(zoomAccount.id, id))
					.returning();
				if (!row) {
					return c.json(
						{
							error: "Không tìm thấy tài khoản Zoom.",
							code: ZOOM_ACCOUNT_ERROR_CODES.NOT_FOUND,
						},
						404,
					);
				}
				updated = row;
			} catch (err) {
				if (isUniqueConstraintError(err)) {
					return c.json(
						{
							error: "Cặp Account ID và Client ID này đã tồn tại trong pool.",
							code: ZOOM_ACCOUNT_ERROR_CODES.DUPLICATE,
						},
						409,
					);
				}
				throw err;
			}
		}

		const depCounts = await loadAccountDependencies(db, getNow(), id);
		return c.json({
			account: toAccountView(updated, depCounts.get(id)),
		});
	});

	router.post("/accounts/:id/test", async (c) => {
		const id = c.req.param("id") ?? "";
		const db = withDb();
		const [existing] = await db
			.select()
			.from(zoomAccount)
			.where(eq(zoomAccount.id, id))
			.limit(1);
		if (!existing) {
			return c.json(
				{
					error: "Không tìm thấy tài khoản Zoom.",
					code: ZOOM_ACCOUNT_ERROR_CODES.NOT_FOUND,
				},
				404,
			);
		}

		const masterSecret = deps.zoomCredentialsSecret?.trim() ?? "";
		if (!masterSecret) {
			return c.json(
				{
					error: "Thiếu khóa giải mã thông tin Zoom trên máy chủ.",
					code: ZOOM_ACCOUNT_ERROR_CODES.ENCRYPTION_UNAVAILABLE,
				},
				503,
			);
		}

		let clientSecret: string;
		try {
			clientSecret = await decryptZoomSecret(
				existing.clientSecretEncrypted,
				masterSecret,
			);
		} catch (err) {
			const now = getNow();
			const message =
				err instanceof Error
					? err.message
					: "Không giải mã được Client Secret.";
			const [saved] = await db
				.update(zoomAccount)
				.set({
					lastError: message.slice(0, 300),
					lastErrorCode: "ZOOM_DECRYPT_ERROR",
					lastErrorAt: now,
				})
				.where(eq(zoomAccount.id, id))
				.returning();
			const depCounts = await loadAccountDependencies(db, now, id);
			const result: AdminZoomAccountTestResponse = {
				ok: false,
				oauthOk: false,
				userCheckStatus: "failed",
				zoomLicenseType: null,
				error: message,
				account: toAccountView(saved ?? existing, depCounts.get(id)),
			};
			return c.json(result);
		}

		const client = createZoomClient(
			{
				accountId: existing.accountId,
				clientId: existing.clientId,
				clientSecret,
				hostUser: existing.hostUser,
			},
			deps.zoomFetch,
		);
		const verifyRes = await client.verifyAccount();
		const now = getNow();

		const [saved] = await db
			.update(zoomAccount)
			.set(
				verifyRes.ok
					? {
							lastVerifiedAt: now,
							zoomLicenseType: verifyRes.zoomLicenseType,
							cooldownUntil: null,
							lastError: null,
							lastErrorCode: null,
							lastErrorAt: null,
						}
					: {
							lastError: (
								verifyRes.error ?? "Kiểm tra kết nối thất bại."
							).slice(0, 300),
							lastErrorCode: verifyRes.oauthOk
								? "ZOOM_HOST_CHECK_FAILED"
								: "ZOOM_OAUTH_FAILED",
							lastErrorAt: now,
						},
			)
			.where(eq(zoomAccount.id, id))
			.returning();

		const depCounts = await loadAccountDependencies(db, now, id);
		const responseBody: AdminZoomAccountTestResponse = {
			ok: verifyRes.ok,
			oauthOk: verifyRes.oauthOk,
			userCheckStatus: verifyRes.userCheckStatus,
			zoomLicenseType: verifyRes.zoomLicenseType,
			...(verifyRes.hostEmail !== undefined
				? { hostEmail: verifyRes.hostEmail }
				: {}),
			...(verifyRes.warning !== undefined
				? { warning: verifyRes.warning }
				: {}),
			...(verifyRes.error !== undefined ? { error: verifyRes.error } : {}),
			account: toAccountView(saved ?? existing, depCounts.get(id)),
		};
		return c.json(responseBody);
	});

	router.delete("/accounts/:id", async (c) => {
		const id = c.req.param("id") ?? "";
		const db = withDb();
		const [existing] = await db
			.select({ id: zoomAccount.id })
			.from(zoomAccount)
			.where(eq(zoomAccount.id, id))
			.limit(1);
		if (!existing) {
			return c.json(
				{
					error: "Không tìm thấy tài khoản Zoom.",
					code: ZOOM_ACCOUNT_ERROR_CODES.NOT_FOUND,
				},
				404,
			);
		}

		const depCounts = await loadAccountDependencies(db, getNow(), id);
		const counts = depCounts.get(id) ?? {
			upcomingMeetingCount: 0,
			pendingRecordingCount: 0,
		};
		if (counts.upcomingMeetingCount > 0 || counts.pendingRecordingCount > 0) {
			return c.json(
				{
					error:
						"Tài khoản này vẫn còn buổi học sắp tới hoặc recording chưa đồng bộ/dọn xong. Hãy chọn Tạm tắt để ngừng tạo phòng mới mà vẫn giữ đồng bộ cho các buổi cũ.",
					code: ZOOM_ACCOUNT_ERROR_CODES.IN_USE,
					upcomingMeetingCount: counts.upcomingMeetingCount,
					pendingRecordingCount: counts.pendingRecordingCount,
				},
				409,
			);
		}

		await db.delete(zoomAccount).where(eq(zoomAccount.id, id));
		return c.json({ deleted: true, id });
	});

	return router;
}
