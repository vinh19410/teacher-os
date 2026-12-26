import {
	type AdminTeacherUiListResponse,
	type AdminTeacherUiRow,
	adminTeacherUiUpdateSchema,
} from "@teacher-os/api/contracts";
import { teacherUiMode, user } from "@teacher-os/db/schema/index";
import { and, asc, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { Db } from "../app";
import { type AdminEnv, createRequireAdmin } from "../lib/require-admin";
import type { SessionUser } from "../session";

export interface AdminTeacherUiDeps {
	getDb(): Db;
	getSessionUser(headers: Headers): Promise<SessionUser | null>;
	adminEmails: string[];
	adminOrigins: string | string[];
	now?: () => Date;
}

const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"];

const rowSelection = {
	userId: user.id,
	name: user.name,
	email: user.email,
	mode: teacherUiMode.mode,
	updatedAt: teacherUiMode.updatedAt,
};

function toRow(row: {
	userId: string;
	name: string;
	email: string;
	mode: string | null;
	updatedAt: Date | null;
}): AdminTeacherUiRow {
	return {
		userId: row.userId,
		name: row.name,
		email: row.email,
		mode: row.mode === "simple" ? "simple" : "classic",
		updatedAt: row.updatedAt?.toISOString() ?? null,
	};
}

/**
 * Công tắc giao diện giáo viên (chỉ super admin). Chỉ đổi cách hiển thị của
 * app giáo viên ở lần tải trang kế tiếp; không đổi quyền hay dữ liệu.
 */
export function adminTeacherUiRoutes(deps: AdminTeacherUiDeps) {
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

	router.get("/", async (c) => {
		const rows = await deps
			.getDb()
			.select(rowSelection)
			.from(user)
			.leftJoin(teacherUiMode, eq(teacherUiMode.userId, user.id))
			.where(eq(user.role, "teacher"))
			.orderBy(asc(sql`lower(${user.name})`), asc(user.id));
		return c.json({
			teachers: rows.map(toRow),
		} satisfies AdminTeacherUiListResponse);
	});

	router.put("/:userId", async (c) => {
		const parsed = adminTeacherUiUpdateSchema.safeParse(
			await c.req.json().catch(() => null),
		);
		if (!parsed.success) {
			return c.json({ error: "Chế độ giao diện không hợp lệ." }, 400);
		}
		const db = deps.getDb();
		const userId = c.req.param("userId");
		const session = await deps.getSessionUser(c.req.raw.headers);
		const [teacher] = await db
			.select({ id: user.id })
			.from(user)
			.where(and(eq(user.id, userId), eq(user.role, "teacher")));
		if (!teacher) {
			return c.json({ error: "Không tìm thấy giáo viên." }, 404);
		}
		const change = {
			mode: parsed.data.mode,
			updatedBy: session?.userId ?? null,
			updatedAt: getNow(),
		};
		await db
			.insert(teacherUiMode)
			.values({ userId, ...change })
			.onConflictDoUpdate({ target: teacherUiMode.userId, set: change });
		const [row] = await db
			.select(rowSelection)
			.from(user)
			.leftJoin(teacherUiMode, eq(teacherUiMode.userId, user.id))
			.where(eq(user.id, userId));
		if (!row) return c.json({ error: "Không tìm thấy giáo viên." }, 404);
		return c.json({ teacher: toRow(row) });
	});

	router.post("/disable-all", async (c) => {
		const session = await deps.getSessionUser(c.req.raw.headers);
		const disabled = await deps
			.getDb()
			.update(teacherUiMode)
			.set({
				mode: "classic",
				updatedBy: session?.userId ?? null,
				updatedAt: getNow(),
			})
			.where(eq(teacherUiMode.mode, "simple"))
			.returning({ userId: teacherUiMode.userId });
		return c.json({ disabled: disabled.length });
	});

	return router;
}
