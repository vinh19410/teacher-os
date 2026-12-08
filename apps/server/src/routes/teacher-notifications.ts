import type {
	TeacherNotificationInboxResponse,
	TeacherNotificationItem,
	TeacherNotificationReadAllResponse,
	TeacherNotificationReadResponse,
} from "@teacher-os/api/contracts";
import { canAccessFinance, canPublishGrade } from "@teacher-os/auth/role";
import { teacherNotification } from "@teacher-os/db/schema/index";
import { and, count, desc, eq, isNull, ne, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import type { Db, KernelCtx } from "../app";

type Env = { Variables: { kernelCtx?: KernelCtx } };

const INBOX_PAGE_LIMIT = 50;

/**
 * Predicate RBAC thống nhất cho cả `GET /`, `POST /:id/read`, `POST /read-all`:
 * - `!canAccessFinance(role)` (vd `class_teacher`, `ta`) ẩn `public_placement_submitted` (chứa link `/leads`).
 * - `!canPublishGrade(role)` (vd `ta`) ẩn thêm `student_placement_submitted` (đồng bộ quyền route `/api/students/:id/placement-submission`).
 */
export function teacherNotificationVisibilityWhere(
	orgId: string,
	role: string | undefined,
): SQL {
	const safeRole = role ?? "";
	const conditions: SQL[] = [eq(teacherNotification.orgId, orgId)];
	if (!canAccessFinance(safeRole)) {
		conditions.push(
			ne(teacherNotification.eventType, "public_placement_submitted"),
		);
	}
	if (!canPublishGrade(safeRole)) {
		conditions.push(
			ne(teacherNotification.eventType, "student_placement_submitted"),
		);
	}
	const combined = and(...conditions);
	if (!combined) {
		throw new Error("teacherNotificationVisibilityWhere returned empty SQL");
	}
	return combined;
}

export interface TeacherNotificationRouteDeps {
	getDb(): Db;
}

export function teacherNotificationRoutes(deps: TeacherNotificationRouteDeps) {
	const routes = new Hono<Env>();

	routes.get("/", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const { orgId, role } = ctx;
		const db = deps.getDb();
		const where = teacherNotificationVisibilityWhere(orgId, role);

		const [rows, unreadRows] = await Promise.all([
			db
				.select()
				.from(teacherNotification)
				.where(where)
				.orderBy(
					desc(teacherNotification.createdAt),
					desc(teacherNotification.id),
				)
				.limit(INBOX_PAGE_LIMIT),
			db
				.select({ total: count() })
				.from(teacherNotification)
				.where(and(where, isNull(teacherNotification.readAt))),
		]);

		const items: TeacherNotificationItem[] = rows.map((r) => ({
			id: r.id,
			eventType: r.eventType,
			title: r.title,
			body: r.body,
			linkPath: r.linkPath,
			refType: r.refType,
			refId: r.refId,
			studentId: r.studentId,
			dot: r.dot,
			readAt: r.readAt ? r.readAt.toISOString() : null,
			createdAt: r.createdAt.toISOString(),
		}));

		const payload: TeacherNotificationInboxResponse = {
			items,
			unread: Number(unreadRows[0]?.total ?? 0),
		};
		return c.json(payload);
	});

	routes.post("/read-all", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const { orgId, role } = ctx;
		const db = deps.getDb();
		const where = teacherNotificationVisibilityWhere(orgId, role);
		const now = new Date();

		const updated = await db
			.update(teacherNotification)
			.set({ readAt: now })
			.where(and(where, isNull(teacherNotification.readAt)))
			.returning({ id: teacherNotification.id });

		const payload: TeacherNotificationReadAllResponse = {
			ok: true,
			updated: updated.length,
		};
		return c.json(payload);
	});

	routes.post("/:id/read", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const { orgId, role } = ctx;
		const id = c.req.param("id");
		if (!id) {
			return c.json({ error: "not found" }, 404);
		}
		const db = deps.getDb();
		const where = teacherNotificationVisibilityWhere(orgId, role);
		const now = new Date();

		const [existing] = await db
			.select({
				id: teacherNotification.id,
				readAt: teacherNotification.readAt,
			})
			.from(teacherNotification)
			.where(and(where, eq(teacherNotification.id, id)))
			.limit(1);

		if (!existing) {
			return c.json({ error: "not found" }, 404);
		}

		if (!existing.readAt) {
			await db
				.update(teacherNotification)
				.set({ readAt: now })
				.where(
					and(
						where,
						eq(teacherNotification.id, id),
						isNull(teacherNotification.readAt),
					),
				);
		}

		const payload: TeacherNotificationReadResponse = {
			ok: true,
		};
		return c.json(payload);
	});

	return routes;
}
