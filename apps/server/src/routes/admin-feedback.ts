import {
	type AdminFeedbackTargetOrgItem,
	FEEDBACK_LIMITS,
} from "@teacher-os/api/feedback-contracts";
import { classTable, organization, student } from "@teacher-os/db/schema/index";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Db } from "../app";
import {
	feedbackErrorHandler,
	feedbackManagementRoutes,
	parseSearchQuery,
} from "../lib/feedback/management-routes";
import { PLATFORM_FEEDBACK_SCOPE } from "../lib/feedback/management-scope";
import { FEEDBACK_D1_IN_ARRAY_CHUNK } from "../lib/feedback/trigger-engine";
import { type AdminEnv, createRequireAdmin } from "../lib/require-admin";
import { isListedStudentSql } from "../lib/students/listed-students";
import type { SessionUser } from "../session";

export interface AdminFeedbackDeps {
	getDb(): Db;
	getSessionUser(headers: Headers): Promise<SessionUser | null>;
	adminEmails: string[];
	adminOrigins: string | string[];
	now?: () => Date;
}

const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"];
const LOG_LABEL = "admin-feedback";

/**
 * Khảo sát của nền tảng, dành cho super admin: biểu mẫu dùng chung và khảo sát của
 * các tổ chức chưa thuộc trung tâm nào.
 */
export function adminFeedbackRoutes(deps: AdminFeedbackDeps) {
	const router = new Hono<AdminEnv>();
	router.onError(feedbackErrorHandler(LOG_LABEL));
	const allowedOrigins = [deps.adminOrigins].flat();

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

	router.get("/targets/orgs", async (c) => {
		const searchQ = parseSearchQuery(c.req.query("q"));
		if (!searchQ.ok) return c.json({ error: searchQ.error }, 400);

		const db = deps.getDb();
		const orgRows = await db
			.select({ id: organization.id, name: organization.name })
			.from(organization)
			.where(
				and(
					PLATFORM_FEEDBACK_SCOPE.visible(organization.id),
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
						and(inArray(student.orgId, slice), isListedStudentSql(student.id)),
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

	router.route(
		"/",
		feedbackManagementRoutes({
			getDb: deps.getDb,
			now: deps.now,
			label: LOG_LABEL,
			async authorize(c) {
				const session = await deps.getSessionUser(c.req.raw.headers);
				if (!session) return c.json({ error: "unauthorized" }, 401);
				return {
					scope: PLATFORM_FEEDBACK_SCOPE,
					actor: { userId: session.userId, email: session.email ?? "" },
				};
			},
		}),
	);

	return router;
}
