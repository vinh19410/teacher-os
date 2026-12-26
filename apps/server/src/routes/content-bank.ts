import {
	CONTENT_BANK_ERROR_CODES,
	type ContentBankShareKind,
	type ContentBankShareResponse,
	contentBankShareSchema,
} from "@teacher-os/api/contracts";
import { canManageContentBank } from "@teacher-os/auth/role";
import { assignmentPrompt } from "@teacher-os/db/schema/assignment-prompt";
import { assignmentTest } from "@teacher-os/db/schema/assignment-test";
import { material } from "@teacher-os/db/schema/material";
import { promptOwner } from "@teacher-os/db/schema/prompt-owner";
import { and, eq, isNull, not } from "drizzle-orm";
import { Hono } from "hono";
import type { Db, KernelCtx } from "../app";
import { testHasPrivatePromptSql } from "../lib/access/class-scope";
import {
	buildPrivatePromptsOfTestQuery,
	failureBody,
	privatePromptsFailure,
} from "../lib/access/private-prompts";

const SHAREABLE_TABLES = {
	prompt: assignmentPrompt,
	test: assignmentTest,
	material,
} as const satisfies Record<ContentBankShareKind, unknown>;

async function itemExists(
	db: Db,
	orgId: string,
	kind: ContentBankShareKind,
	itemId: string,
): Promise<boolean> {
	const table = SHAREABLE_TABLES[kind];
	const [row] = await db
		.select({ id: table.id })
		.from(table)
		.where(and(eq(table.id, itemId), eq(table.orgId, orgId)))
		.limit(1);
	return row !== undefined;
}

/**
 * Đưa nội dung riêng của giáo viên đứng lớp vào kho chung của trung tâm. Sau đó
 * mọi giáo viên thấy được, còn người soạn chỉ còn quyền đọc. Mục vốn đã thuộc
 * kho chung thì trả thành công mà không ghi gì. Bộ đề còn chứa đề riêng thì bị từ
 * chối kèm tên các đề đó, để người dùng chủ động chia sẻ từng đề trước.
 */
export function contentBankRoutes(deps: { getDb(): Db; now?: () => Date }) {
	const routes = new Hono<{ Variables: { kernelCtx: KernelCtx } }>();

	routes.post("/share", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (!canManageContentBank(ctx.role)) {
			return c.json({ error: "forbidden", code: "FORBIDDEN" }, 403);
		}
		let raw: unknown;
		try {
			raw = await c.req.json();
		} catch {
			return c.json({ error: "invalid json" }, 400);
		}
		const body = contentBankShareSchema.safeParse(raw);
		if (!body.success) return c.json({ error: "invalid body" }, 400);
		const { kind, itemId } = body.data;

		const db = deps.getDb();
		if (!(await itemExists(db, ctx.orgId, kind, itemId))) {
			return c.json(
				{
					error: "Không tìm thấy nội dung cần chia sẻ.",
					code: CONTENT_BANK_ERROR_CODES.ITEM_NOT_FOUND,
				},
				404,
			);
		}
		const markShared = db
			.update(promptOwner)
			.set({
				sharedAt: deps.now ? deps.now() : new Date(),
				sharedBy: ctx.userId,
			})
			.where(
				and(
					eq(promptOwner.kind, kind),
					eq(promptOwner.itemId, itemId),
					eq(promptOwner.orgId, ctx.orgId),
					isNull(promptOwner.sharedAt),
					kind === "test"
						? not(testHasPrivatePromptSql(ctx.orgId, promptOwner.itemId))
						: undefined,
				),
			);
		if (kind === "test") {
			// Cùng một batch: đề riêng ghép vào giữa chừng thì hoặc câu ghi thấy nó,
			// hoặc bộ đề đã là kho chung khi thao tác ghép chạy.
			const [, privatePrompts] = await db.batch([
				markShared,
				buildPrivatePromptsOfTestQuery(db, ctx.orgId, itemId),
			]);
			if (privatePrompts.length > 0) {
				const failure = privatePromptsFailure(privatePrompts);
				return c.json(failureBody(failure), failure.status);
			}
		} else {
			await markShared;
		}
		return c.json<ContentBankShareResponse>({ kind, id: itemId, shared: true });
	});

	return routes;
}
