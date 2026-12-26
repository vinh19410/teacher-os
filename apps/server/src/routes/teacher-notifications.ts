import type {
	TeacherNotificationInboxResponse,
	TeacherNotificationItem,
	TeacherNotificationReadAllResponse,
	TeacherNotificationReadResponse,
} from "@teacher-os/api/contracts";
import {
	canAccessFinance,
	canPublishGrade,
	isClassScopedRole,
} from "@teacher-os/auth/role";
import {
	quizAttempt,
	teacherNotification,
	teacherNotificationRead,
} from "@teacher-os/db/schema/index";
import { and, count, desc, eq, isNull, ne, type SQL, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { Db, KernelCtx } from "../app";
import {
	classScopeOf,
	inScopeAttempt,
	inScopeStudent,
} from "../lib/access/class-scope";

type Env = { Variables: { kernelCtx?: KernelCtx } };

const INBOX_PAGE_LIMIT = 50;

/**
 * Predicate RBAC thống nhất cho cả `GET /`, `POST /:id/read`, `POST /read-all`:
 * - `!canAccessFinance(role)` (vd `class_teacher`, `ta`) ẩn `public_placement_submitted` (chứa link `/leads`).
 * - Giáo viên đứng lớp chỉ thấy bài của lượt giao thuộc lớp được phân công và
 *   bài test đầu vào của học viên các lớp đó.
 * - `!canPublishGrade(role)` (vd `ta`) ẩn thêm `student_placement_submitted` (đồng bộ quyền route `/api/students/:id/placement-submission`).
 */
function teacherNotificationVisibilityWhere(ctx: KernelCtx): SQL {
	const safeRole = ctx.role ?? "";
	const conditions: SQL[] = [eq(teacherNotification.orgId, ctx.orgId)];
	const scope = classScopeOf(ctx);
	if (scope) {
		conditions.push(sql`(
			(
				${teacherNotification.refType} = 'quiz_attempt'
				AND ${teacherNotification.refId} IN (
					SELECT na.id FROM ${quizAttempt} na
					WHERE na.org_id = ${ctx.orgId}
						AND ${inScopeAttempt(scope, sql`na.assignment_id`)}
				)
			)
			OR (
				${teacherNotification.eventType} = 'student_placement_submitted'
				AND ${inScopeStudent(scope, teacherNotification.studentId)}
			)
		)`);
	}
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

/** Thông báo chưa được chính người này đọc, độc lập với trạng thái của trung tâm. */
function unreadBy(userId: string): SQL {
	return sql`${teacherNotification.id} NOT IN (
		SELECT nr.notification_id FROM ${teacherNotificationRead} nr
		WHERE nr.user_id = ${userId}
	)`;
}

export interface TeacherNotificationRouteDeps {
	getDb(): Db;
}

export function teacherNotificationRoutes(deps: TeacherNotificationRouteDeps) {
	const routes = new Hono<Env>();

	routes.get("/", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		const db = deps.getDb();
		const where = teacherNotificationVisibilityWhere(ctx);
		const perUser = isClassScopedRole(ctx.role);

		const [rows, unreadRows] = await db.batch([
			db
				.select({
					id: teacherNotification.id,
					eventType: teacherNotification.eventType,
					title: teacherNotification.title,
					body: teacherNotification.body,
					linkPath: teacherNotification.linkPath,
					refType: teacherNotification.refType,
					refId: teacherNotification.refId,
					studentId: teacherNotification.studentId,
					dot: teacherNotification.dot,
					createdAt: teacherNotification.createdAt,
					sharedReadAt: sql`${teacherNotification.readAt}`
						.mapWith(teacherNotification.readAt)
						.as("shared_read_at"),
					ownReadAt: sql`${teacherNotificationRead.readAt}`
						.mapWith(teacherNotificationRead.readAt)
						.as("own_read_at"),
				})
				.from(teacherNotification)
				.leftJoin(
					teacherNotificationRead,
					and(
						eq(teacherNotificationRead.notificationId, teacherNotification.id),
						eq(teacherNotificationRead.userId, ctx.userId),
					),
				)
				.where(where)
				.orderBy(
					desc(teacherNotification.createdAt),
					desc(teacherNotification.id),
				)
				.limit(INBOX_PAGE_LIMIT),
			db
				.select({ total: count() })
				.from(teacherNotification)
				.where(
					and(
						where,
						perUser ? unreadBy(ctx.userId) : isNull(teacherNotification.readAt),
					),
				),
		]);

		const readAtOf = (row: (typeof rows)[number]): Date | null =>
			perUser ? row.ownReadAt : row.sharedReadAt;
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
			readAt: readAtOf(r)?.toISOString() ?? null,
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
		const db = deps.getDb();
		const where = teacherNotificationVisibilityWhere(ctx);
		const now = new Date();

		const updated = isClassScopedRole(ctx.role)
			? await db
					.insert(teacherNotificationRead)
					.select(
						db
							.select({
								notificationId: teacherNotification.id,
								userId: sql<string>`${ctx.userId}`.as("user_id"),
								readAt: sql<number>`${now.getTime()}`.as("read_at"),
							})
							.from(teacherNotification)
							.where(and(where, unreadBy(ctx.userId))),
					)
					.onConflictDoNothing()
					.returning({ id: teacherNotificationRead.notificationId })
			: await db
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
		const id = c.req.param("id");
		if (!id) {
			return c.json({ error: "not found" }, 404);
		}
		const db = deps.getDb();
		const where = teacherNotificationVisibilityWhere(ctx);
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

		if (isClassScopedRole(ctx.role)) {
			await db
				.insert(teacherNotificationRead)
				.values({ notificationId: id, userId: ctx.userId, readAt: now })
				.onConflictDoNothing();
		} else if (!existing.readAt) {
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
