import {
	type AdminMaintenanceResponse,
	type MaintenanceWindow,
	maintenanceWindowSchema,
} from "@teacher-os/api/maintenance-contracts";
import {
	MAINTENANCE_SETTING_ID,
	maintenanceSetting,
} from "@teacher-os/db/schema/maintenance-setting";
import { and, eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import type { Db } from "../app";
import {
	loadMaintenanceRow,
	type MaintenanceReader,
	type MaintenanceRow,
	toMaintenanceStatus,
} from "../lib/maintenance";
import { type AdminEnv, createRequireAdmin } from "../lib/require-admin";
import type { SessionUser } from "../session";

export interface AdminMaintenanceDeps {
	getDb(): Db;
	getSessionUser(headers: Headers): Promise<SessionUser | null>;
	adminEmails: string[];
	adminOrigins: string | string[];
	reader: MaintenanceReader;
	now?: () => Date;
}

const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"];

function toResponse(row: MaintenanceRow | undefined): AdminMaintenanceResponse {
	return {
		maintenance: {
			enabled: row?.enabled ?? false,
			startsAt: row?.startsAt?.toISOString() ?? null,
			endsAt: row?.endsAt?.toISOString() ?? null,
			updatedAt: row?.updatedAt.toISOString() ?? null,
		},
	};
}

/**
 * Bật, sửa giờ và tắt bảo trì (chỉ super admin). Ba thao tác tách riêng để một tab
 * cũ lưu lại giờ không thể bật bảo trì trở lại sau khi người khác đã tắt.
 */
export function adminMaintenanceRoutes(deps: AdminMaintenanceDeps) {
	const router = new Hono<AdminEnv>();
	const allowedOrigins = [deps.adminOrigins].flat();
	const getNow = () => (deps.now ? deps.now() : new Date());

	router.use("*", createRequireAdmin(deps));
	router.use("*", async (c, next) => {
		if (!WRITE_METHODS.includes(c.req.method)) return next();
		if (!allowedOrigins.includes(c.req.header("Origin") ?? "")) {
			return c.json({ error: "origin not allowed" }, 403);
		}
		const contentType = c.req.header("Content-Type") ?? "";
		if (!contentType.toLowerCase().startsWith("application/json")) {
			return c.json({ error: "content-type must be application/json" }, 415);
		}
		return next();
	});

	async function readWindow(
		c: Context<AdminEnv>,
	): Promise<MaintenanceWindow | null> {
		const parsed = maintenanceWindowSchema.safeParse(
			await c.req.json().catch(() => null),
		);
		return parsed.success ? parsed.data : null;
	}
	const invalidWindow = (c: Context<AdminEnv>) =>
		c.json(
			{
				error:
					"Nhập đủ giờ bắt đầu và giờ dự kiến xong. Giờ dự kiến xong phải sau giờ bắt đầu.",
			},
			400,
		);
	const auditOf = async (c: Context<AdminEnv>) => ({
		updatedBy: (await deps.getSessionUser(c.req.raw.headers))?.userId ?? null,
		updatedAt: getNow(),
	});
	const saved = (c: Context<AdminEnv>, row: MaintenanceRow | undefined) => {
		deps.reader.remember(toMaintenanceStatus(row));
		return c.json(toResponse(row));
	};

	router.get("/", async (c) =>
		c.json(toResponse(await loadMaintenanceRow(deps.getDb()))),
	);

	router.put("/", async (c) => {
		const window = await readWindow(c);
		if (!window) return invalidWindow(c);
		const change = {
			enabled: true,
			startsAt: new Date(window.startsAt),
			endsAt: new Date(window.endsAt),
			...(await auditOf(c)),
		};
		const [row] = await deps
			.getDb()
			.insert(maintenanceSetting)
			.values({ id: MAINTENANCE_SETTING_ID, ...change })
			.onConflictDoUpdate({ target: maintenanceSetting.id, set: change })
			.returning();
		return saved(c, row);
	});

	router.patch("/", async (c) => {
		const window = await readWindow(c);
		if (!window) return invalidWindow(c);
		const [row] = await deps
			.getDb()
			.update(maintenanceSetting)
			.set({
				startsAt: new Date(window.startsAt),
				endsAt: new Date(window.endsAt),
				...(await auditOf(c)),
			})
			.where(
				and(
					eq(maintenanceSetting.id, MAINTENANCE_SETTING_ID),
					eq(maintenanceSetting.enabled, true),
				),
			)
			.returning();
		if (!row) {
			return c.json(
				{ error: "Bảo trì đã được tắt nên giờ chưa được lưu." },
				409,
			);
		}
		return saved(c, row);
	});

	router.post("/disable", async (c) => {
		const [row] = await deps
			.getDb()
			.update(maintenanceSetting)
			.set({ enabled: false, ...(await auditOf(c)) })
			.where(eq(maintenanceSetting.id, MAINTENANCE_SETTING_ID))
			.returning();
		return saved(c, row);
	});

	return router;
}
