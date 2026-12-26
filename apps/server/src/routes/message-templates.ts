import {
	isMessageTemplateCategory,
	MESSAGE_TEMPLATE_CATEGORIES,
	MESSAGE_TEMPLATE_ERROR_CODES,
	MESSAGE_TEMPLATE_SEARCH_MAX,
	MESSAGE_TEMPLATE_TITLE_MAX,
	messageTemplateCreateSchema,
	messageTemplateResetDefaultsSchema,
	messageTemplateUpdateSchema,
} from "@teacher-os/api/message-template-contracts";
import {
	canAccessFinance,
	canReadMessageTemplates,
	canWriteMessageTemplates,
} from "@teacher-os/auth/role";
import { messageTemplate } from "@teacher-os/db/schema/message-template";
import { and, eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import type { z } from "zod";
import type { Db, KernelCtx } from "../app";
import {
	ensureDefaultMessageTemplates,
	getNextMessageTemplateSortOrder,
	listMessageTemplates,
	NON_FINANCE_TEMPLATE_CATEGORIES,
	resetDefaultMessageTemplates,
	toMessageTemplateDto,
} from "../lib/message-templates";

type Env = { Variables: { kernelCtx: KernelCtx } };
type TemplateContext = Context<Env>;

export interface MessageTemplateRouteDeps {
	getDb(): Db;
}

function forbidden(c: TemplateContext, message?: string) {
	return c.json(
		{
			error: MESSAGE_TEMPLATE_ERROR_CODES.FORBIDDEN,
			code: MESSAGE_TEMPLATE_ERROR_CODES.FORBIDDEN,
			message: message ?? "Bạn không có quyền truy cập mẫu tin nhắn này.",
		},
		403,
	);
}

function notFound(c: TemplateContext) {
	return c.json(
		{
			error: MESSAGE_TEMPLATE_ERROR_CODES.NOT_FOUND,
			code: MESSAGE_TEMPLATE_ERROR_CODES.NOT_FOUND,
			message: "Không tìm thấy mẫu tin nhắn.",
		},
		404,
	);
}

async function readJsonBody<S extends z.ZodType>(
	c: TemplateContext,
	schema: S,
	options?: { allowEmpty?: boolean },
): Promise<{ ok: true; data: z.infer<S> } | { ok: false; response: Response }> {
	let raw: unknown = {};
	try {
		const text = await c.req.text();
		if (text.trim().length === 0) {
			if (!options?.allowEmpty) {
				return { ok: false, response: c.json({ error: "invalid body" }, 400) };
			}
			raw = {};
		} else {
			raw = JSON.parse(text);
		}
	} catch {
		return { ok: false, response: c.json({ error: "invalid body" }, 400) };
	}
	const parsed = schema.safeParse(raw);
	if (!parsed.success) {
		return {
			ok: false,
			response: c.json(
				{
					error: "invalid body",
					message: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.",
				},
				400,
			),
		};
	}
	return { ok: true, data: parsed.data };
}

function buildDuplicateTitle(originalTitle: string): string {
	const suffix = " (Bản sao)";
	const maxBase = MESSAGE_TEMPLATE_TITLE_MAX - suffix.length;
	const trimmed = originalTitle.trim();
	const base =
		trimmed.length > maxBase ? trimmed.slice(0, maxBase).trimEnd() : trimmed;
	return `${base}${suffix}`;
}

/**
 * API Ngân hàng mẫu tin nhắn (`/api/message-templates`) — mount trong
 * `kernelRoutes` để thừa hưởng session bootstrap + CSRF Origin/Content-Type.
 * - Đọc: `canReadMessageTemplates(ctx.role)`.
 * - Ghi: `canWriteMessageTemplates(ctx.role)` (`ta` bị chặn `403`).
 * - Nhóm `tuition`: chặn ở cả đọc lẫn ghi khi `!canAccessFinance(ctx.role)` (TOS-17).
 */
export function messageTemplateRoutes(deps: MessageTemplateRouteDeps) {
	const routes = new Hono<Env>();

	routes.get("/", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (!canReadMessageTemplates(ctx.role)) return forbidden(c);

		const financeAllowed = canAccessFinance(ctx.role);
		const rawCategory = c.req.query("category");
		let category: (typeof MESSAGE_TEMPLATE_CATEGORIES)[number] | undefined;
		if (rawCategory !== undefined && rawCategory !== "") {
			if (!isMessageTemplateCategory(rawCategory)) {
				return c.json(
					{
						error: "invalid query",
						message: "Danh mục mẫu tin nhắn không hợp lệ.",
					},
					400,
				);
			}
			if (rawCategory === "tuition" && !financeAllowed) {
				return forbidden(c);
			}
			category = rawCategory;
		}

		const rawQ = c.req.query("q");
		const q =
			typeof rawQ === "string" && rawQ.trim().length > 0
				? rawQ.trim().slice(0, MESSAGE_TEMPLATE_SEARCH_MAX)
				: undefined;

		const result = await listMessageTemplates(deps.getDb(), ctx.orgId, {
			canAccessFinance: financeAllowed,
			category,
			q,
		});
		c.header("Cache-Control", "no-store");
		return c.json(result);
	});

	routes.post("/", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (!canWriteMessageTemplates(ctx.role)) return forbidden(c);

		const body = await readJsonBody(c, messageTemplateCreateSchema);
		if (!body.ok) return body.response;

		const financeAllowed = canAccessFinance(ctx.role);
		if (body.data.category === "tuition" && !financeAllowed) {
			return forbidden(c);
		}

		const db = deps.getDb();
		await ensureDefaultMessageTemplates(db, ctx.orgId);

		const sortOrder = await getNextMessageTemplateSortOrder(
			db,
			ctx.orgId,
			body.data.category,
		);
		const now = new Date();
		const [inserted] = await db
			.insert(messageTemplate)
			.values({
				id: crypto.randomUUID(),
				orgId: ctx.orgId,
				category: body.data.category,
				defaultSlug: null,
				title: body.data.title,
				description: body.data.description,
				body: body.data.body,
				sortOrder,
				createdBy: ctx.userId,
				createdAt: now,
				updatedAt: now,
			})
			.returning();

		if (!inserted) {
			return c.json({ error: "insert failed" }, 500);
		}
		return c.json({ template: toMessageTemplateDto(inserted) }, 201);
	});

	routes.post("/reset-defaults", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (!canWriteMessageTemplates(ctx.role)) return forbidden(c);

		const body = await readJsonBody(c, messageTemplateResetDefaultsSchema, {
			allowEmpty: true,
		});
		if (!body.ok) return body.response;

		const financeAllowed = canAccessFinance(ctx.role);
		if (body.data.category === "tuition" && !financeAllowed) {
			return forbidden(c);
		}

		const categories = body.data.category
			? [body.data.category]
			: financeAllowed
				? MESSAGE_TEMPLATE_CATEGORIES
				: NON_FINANCE_TEMPLATE_CATEGORIES;

		const result = await resetDefaultMessageTemplates(deps.getDb(), ctx.orgId, {
			mode: body.data.mode,
			categories,
			canAccessFinance: financeAllowed,
		});
		return c.json(result);
	});

	routes.patch("/:id", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (!canWriteMessageTemplates(ctx.role)) return forbidden(c);

		const body = await readJsonBody(c, messageTemplateUpdateSchema);
		if (!body.ok) return body.response;

		const db = deps.getDb();
		const id = c.req.param("id");
		const [existing] = await db
			.select()
			.from(messageTemplate)
			.where(
				and(eq(messageTemplate.id, id), eq(messageTemplate.orgId, ctx.orgId)),
			)
			.limit(1);
		if (!existing) return notFound(c);

		const financeAllowed = canAccessFinance(ctx.role);
		if (
			!financeAllowed &&
			(existing.category === "tuition" || body.data.category === "tuition")
		) {
			return forbidden(c);
		}

		const nextCategory = body.data.category ?? existing.category;
		const categoryChanged =
			body.data.category !== undefined &&
			body.data.category !== existing.category;

		const [updated] = await db
			.update(messageTemplate)
			.set({
				...(body.data.category !== undefined ? { category: nextCategory } : {}),
				...(categoryChanged ? { defaultSlug: null } : {}),
				...(body.data.title !== undefined ? { title: body.data.title } : {}),
				...(body.data.description !== undefined
					? { description: body.data.description }
					: {}),
				...(body.data.body !== undefined ? { body: body.data.body } : {}),
				updatedAt: new Date(),
			})
			.where(
				and(eq(messageTemplate.id, id), eq(messageTemplate.orgId, ctx.orgId)),
			)
			.returning();

		if (!updated) return notFound(c);
		return c.json({ template: toMessageTemplateDto(updated) });
	});

	routes.post("/:id/duplicate", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (!canWriteMessageTemplates(ctx.role)) return forbidden(c);

		const db = deps.getDb();
		const id = c.req.param("id");
		const [existing] = await db
			.select()
			.from(messageTemplate)
			.where(
				and(eq(messageTemplate.id, id), eq(messageTemplate.orgId, ctx.orgId)),
			)
			.limit(1);
		if (!existing) return notFound(c);

		if (!canAccessFinance(ctx.role) && existing.category === "tuition") {
			return forbidden(c);
		}

		const category = isMessageTemplateCategory(existing.category)
			? existing.category
			: "feedback";
		const sortOrder = await getNextMessageTemplateSortOrder(
			db,
			ctx.orgId,
			category,
		);
		const now = new Date();
		const [inserted] = await db
			.insert(messageTemplate)
			.values({
				id: crypto.randomUUID(),
				orgId: ctx.orgId,
				category,
				defaultSlug: null,
				title: buildDuplicateTitle(existing.title),
				description: existing.description,
				body: existing.body,
				sortOrder,
				createdBy: ctx.userId,
				createdAt: now,
				updatedAt: now,
			})
			.returning();

		if (!inserted) {
			return c.json({ error: "duplicate failed" }, 500);
		}
		return c.json({ template: toMessageTemplateDto(inserted) }, 201);
	});

	routes.delete("/:id", async (c) => {
		const ctx = c.get("kernelCtx");
		if (!ctx) return c.json({ error: "unauthorized" }, 401);
		if (!canWriteMessageTemplates(ctx.role)) return forbidden(c);

		const db = deps.getDb();
		const id = c.req.param("id");
		const [existing] = await db
			.select()
			.from(messageTemplate)
			.where(
				and(eq(messageTemplate.id, id), eq(messageTemplate.orgId, ctx.orgId)),
			)
			.limit(1);
		if (!existing) return notFound(c);

		if (!canAccessFinance(ctx.role) && existing.category === "tuition") {
			return forbidden(c);
		}

		await db
			.delete(messageTemplate)
			.where(
				and(eq(messageTemplate.id, id), eq(messageTemplate.orgId, ctx.orgId)),
			);
		return c.json({ deleted: true });
	});

	return routes;
}
