import {
	MAINTENANCE_CODE,
	MAINTENANCE_OFF,
	type MaintenanceErrorBody,
	type MaintenanceStatus,
} from "@teacher-os/api/maintenance-contracts";
import {
	MAINTENANCE_SETTING_ID,
	maintenanceSetting,
} from "@teacher-os/db/schema/maintenance-setting";
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import type { Db } from "../app";
import type { SessionUser } from "../session";

/** Request chỉ đọc dùng lại trạng thái vừa biết trong khoảng này. */
export const MAINTENANCE_CACHE_MS = 5_000;

export type MaintenanceRow = typeof maintenanceSetting.$inferSelect;

export async function loadMaintenanceRow(
	db: Db,
): Promise<MaintenanceRow | undefined> {
	const [row] = await db
		.select()
		.from(maintenanceSetting)
		.where(eq(maintenanceSetting.id, MAINTENANCE_SETTING_ID))
		.limit(1);
	return row;
}

/** Trạng thái cho người dùng; giờ của lần bảo trì đã tắt không được lộ ra. */
export function toMaintenanceStatus(
	row: MaintenanceRow | undefined,
): MaintenanceStatus {
	if (!row?.enabled) return MAINTENANCE_OFF;
	return {
		enabled: true,
		startsAt: row.startsAt?.toISOString() ?? null,
		endsAt: row.endsAt?.toISOString() ?? null,
	};
}

export interface MaintenanceReader {
	/** `fresh` bỏ qua bản nhớ: dùng cho request ghi, để không ghi lọt sau khi bật. */
	read(options?: { fresh?: boolean }): Promise<MaintenanceStatus>;
	remember(status: MaintenanceStatus): void;
}

/**
 * Chỉ nhớ kết quả, không nhớ promise: Workers không cho request này chờ I/O của
 * request khác. Đọc lỗi thì giữ trạng thái biết gần nhất (ban đầu là đang mở) và
 * cũng tính là vừa đọc, để không dội thêm truy vấn khi cơ sở dữ liệu đang lỗi.
 */
export function createMaintenanceReader(
	getDb: () => Db,
	nowMs: () => number,
): MaintenanceReader {
	let known = MAINTENANCE_OFF;
	let readAt = Number.NEGATIVE_INFINITY;
	const remember = (status: MaintenanceStatus): void => {
		known = status;
		readAt = nowMs();
	};
	return {
		remember,
		async read({ fresh = false } = {}) {
			const age = nowMs() - readAt;
			if (!fresh && age >= 0 && age < MAINTENANCE_CACHE_MS) return known;
			try {
				remember(toMaintenanceStatus(await loadMaintenanceRow(getDb())));
			} catch (error) {
				console.error("[maintenance] read failed", {
					error: error instanceof Error ? error.name : "unknown",
				});
				remember(known);
			}
			return known;
		},
	};
}

/** Đăng nhập và khu quản trị luôn mở, nếu không super admin không tắt được bảo trì. */
const OPEN_API_PREFIXES = ["/api/auth", "/api/admin"] as const;

export function isOpenDuringMaintenance(pathname: string): boolean {
	return OPEN_API_PREFIXES.some(
		(prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
	);
}

/**
 * Tài khoản thử được vào xem khi đang bảo trì. Danh sách rỗng, không có cookie,
 * email chưa xác minh hay đọc phiên lỗi đều tính là không phải tài khoản thử.
 */
export function createMaintenanceTesterCheck(
	testerEmails: readonly string[],
	getSessionUser: (headers: Headers) => Promise<SessionUser | null>,
): (headers: Headers) => Promise<boolean> {
	const testers = new Set(
		testerEmails.map((email) => email.trim().toLowerCase()).filter(Boolean),
	);
	return async (headers) => {
		if (testers.size === 0 || !headers.get("cookie")) return false;
		try {
			const session = await getSessionUser(headers);
			const email = session?.email?.trim().toLowerCase();
			return (
				session?.emailVerified === true &&
				email !== undefined &&
				testers.has(email)
			);
		} catch (error) {
			console.error("[maintenance] tester lookup failed", {
				error: error instanceof Error ? error.name : "unknown",
			});
			return false;
		}
	};
}

export function maintenanceResponse(
	c: Context,
	{ startsAt, endsAt }: MaintenanceStatus,
	{ readOnly = false }: { readOnly?: boolean } = {},
): Response {
	const body: MaintenanceErrorBody = {
		error: "Hệ thống đang bảo trì.",
		code: MAINTENANCE_CODE,
		startsAt,
		endsAt,
		...(readOnly ? { readOnly: true } : {}),
	};
	return c.json(body, 503, { "Cache-Control": "no-store" });
}
