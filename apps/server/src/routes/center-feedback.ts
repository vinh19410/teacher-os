import type {
	CenterPlatformFormItem,
	CenterPlatformFormListResponse,
} from "@teacher-os/api/center-feedback-contracts";
import {
	FEEDBACK_ERROR_CODES,
	FEEDBACK_LIMITS,
} from "@teacher-os/api/feedback-contracts";
import { feedbackDispatch, feedbackForm } from "@teacher-os/db/schema/feedback";
import { and, desc, eq, isNull, ne, type SQL, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Db } from "../app";
import { requireCenterOwner } from "../lib/access/center-owner";
import {
	feedbackErrorHandler,
	feedbackManagementRoutes,
	insertFormCopy,
} from "../lib/feedback/management-routes";
import { centerFeedbackScope } from "../lib/feedback/management-scope";
import {
	loadFormDetailById,
	toIsoRequired,
} from "../lib/feedback/management-views";

export interface CenterFeedbackDeps {
	getDb(): Db;
	now?: () => Date;
}

const LOG_LABEL = "center-feedback";

/** Biểu mẫu dùng chung mà nền tảng đã phát hành; bản nháp không cho xem. */
const publishedPlatformForm = (): SQL =>
	sql`(${isNull(feedbackForm.orgId)} AND ${ne(feedbackForm.status, "draft")})`;

/**
 * Khảo sát học viên của một trung tâm, tại `/api/center-feedback`. Trung tâm luôn
 * lấy từ phiên đăng nhập; body gửi kèm mã trung tâm bị từ chối, query thì bị bỏ
 * qua. Các route quản lý dùng chung với super admin.
 */
export function centerFeedbackRoutes(deps: CenterFeedbackDeps) {
	const router = new Hono();
	router.onError(feedbackErrorHandler(LOG_LABEL));
	const requireOwner = (c: Context) => requireCenterOwner(c, deps.getDb);

	router.use(
		"*",
		bodyLimit({
			maxSize: FEEDBACK_LIMITS.ADMIN_BODY_MAX_BYTES,
			onError: (c) => c.json({ error: "payload too large" }, 413),
		}),
	);

	router.get("/platform-forms", async (c) => {
		const owner = await requireOwner(c);
		if (owner instanceof Response) return owner;
		const rows = await deps
			.getDb()
			.select({
				id: feedbackForm.id,
				title: feedbackForm.title,
				description: feedbackForm.description,
				status: feedbackForm.status,
				questionCount: feedbackForm.questionCount,
				updatedAt: feedbackForm.updatedAt,
				dispatchCount: sql<number>`count(${feedbackDispatch.id})`,
				submittedCount: sql<number>`coalesce(sum(${feedbackDispatch.status} = 'submitted'), 0)`,
			})
			.from(feedbackForm)
			.leftJoin(
				feedbackDispatch,
				and(
					eq(feedbackDispatch.formId, feedbackForm.id),
					eq(feedbackDispatch.orgId, owner.orgId),
					ne(feedbackDispatch.status, "cancelled"),
				),
			)
			.where(publishedPlatformForm())
			.groupBy(feedbackForm.id)
			.orderBy(desc(feedbackForm.updatedAt), desc(feedbackForm.id));
		return c.json({
			items: rows.flatMap((row): CenterPlatformFormItem[] =>
				row.status === "draft"
					? []
					: [
							{
								...row,
								status: row.status,
								updatedAt: toIsoRequired(row.updatedAt),
								dispatchCount: Number(row.dispatchCount),
								submittedCount: Number(row.submittedCount),
							},
						],
			),
		} satisfies CenterPlatformFormListResponse);
	});

	router.post("/platform-forms/:formId/copy", async (c) => {
		const owner = await requireOwner(c);
		if (owner instanceof Response) return owner;
		const db = deps.getDb();
		const [source] = await db
			.select()
			.from(feedbackForm)
			.where(
				and(
					eq(feedbackForm.id, c.req.param("formId")),
					publishedPlatformForm(),
				),
			)
			.limit(1);
		if (!source) {
			return c.json(
				{
					error: "Không tìm thấy form khảo sát.",
					code: FEEDBACK_ERROR_CODES.FORM_NOT_FOUND,
				},
				404,
			);
		}
		const formId = await insertFormCopy(db, source, {
			orgId: owner.orgId,
			title: source.title,
			actor: { userId: owner.userId, email: owner.email },
			now: deps.now ? deps.now() : new Date(),
		});
		const form = await loadFormDetailById(
			db,
			centerFeedbackScope(owner.orgId),
			formId,
		);
		return c.json({ form }, 201);
	});

	router.route(
		"/",
		feedbackManagementRoutes({
			getDb: deps.getDb,
			now: deps.now,
			label: LOG_LABEL,
			async authorize(c) {
				const owner = await requireOwner(c);
				if (owner instanceof Response) return owner;
				return {
					scope: centerFeedbackScope(owner.orgId),
					actor: { userId: owner.userId, email: owner.email },
				};
			},
		}),
	);

	return router;
}
