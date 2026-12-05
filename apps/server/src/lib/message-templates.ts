import {
	DEFAULT_MESSAGE_TEMPLATES,
	isMessageTemplateCategory,
	MESSAGE_TEMPLATE_CATEGORIES,
	type MessageTemplateCategory,
	type MessageTemplateCategoryCounts,
	type MessageTemplateDto,
	type MessageTemplateListResponse,
	type MessageTemplateResetMode,
	type MessageTemplateResetResponse,
} from "@teacher-os/api/message-template-contracts";
import {
	messageTemplate,
	messageTemplateSeed,
} from "@teacher-os/db/schema/message-template";
import { asc, eq, sql } from "drizzle-orm";
import type { Db } from "../app";
import { isSqliteUniqueError } from "./course-catalog";

type MessageTemplateRow = typeof messageTemplate.$inferSelect;

export function normalizeVietnameseSearch(raw: string): string {
	return raw
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/đ/g, "d")
		.replace(/Đ/g, "D")
		.toLowerCase()
		.trim();
}

export function toMessageTemplateDto(
	row: MessageTemplateRow,
): MessageTemplateDto {
	const category: MessageTemplateCategory = isMessageTemplateCategory(
		row.category,
	)
		? row.category
		: "feedback";
	return {
		id: row.id,
		category,
		defaultSlug: row.defaultSlug ?? null,
		isDefault: row.defaultSlug !== null,
		title: row.title,
		description: row.description,
		body: row.body,
		sortOrder: row.sortOrder,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

/**
 * Khởi tạo idempotent 9 mẫu tin nhắn mặc định cho tổ chức (3 mẫu/nhóm).
 * Ghi cờ vào `message_template_seed` trong cùng batch nguyên tử để nếu giáo
 * viên chủ động xóa hết mẫu thì các lần đọc kế tiếp không tự mọc lại, và luôn
 * seed đủ cả 3 nhóm dù người mở đầu tiên là `ta` hoặc `class_teacher`.
 */
export async function ensureDefaultMessageTemplates(
	db: Db,
	orgId: string,
): Promise<void> {
	const [alreadySeeded] = await db
		.select({ orgId: messageTemplateSeed.orgId })
		.from(messageTemplateSeed)
		.where(eq(messageTemplateSeed.orgId, orgId))
		.limit(1);
	if (alreadySeeded) return;

	const [existingTemplate] = await db
		.select({ id: messageTemplate.id })
		.from(messageTemplate)
		.where(eq(messageTemplate.orgId, orgId))
		.limit(1);
	if (existingTemplate) {
		await db
			.insert(messageTemplateSeed)
			.values({ orgId })
			.onConflictDoNothing();
		return;
	}

	const now = new Date();
	const rows = DEFAULT_MESSAGE_TEMPLATES.map((seed) => ({
		id: crypto.randomUUID(),
		orgId,
		category: seed.category,
		defaultSlug: seed.slug,
		title: seed.title,
		description: seed.description,
		body: seed.body,
		sortOrder: seed.sortOrder,
		createdBy: null,
		createdAt: now,
		updatedAt: now,
	}));

	try {
		await db.batch([
			db.insert(messageTemplateSeed).values({ orgId }),
			db.insert(messageTemplate).values(rows).onConflictDoNothing(),
		]);
	} catch (err: unknown) {
		if (!isSqliteUniqueError(err)) {
			throw err;
		}
	}
}

export async function listMessageTemplates(
	db: Db,
	orgId: string,
	opts: {
		canAccessFinance: boolean;
		category?: MessageTemplateCategory;
		q?: string;
	},
): Promise<MessageTemplateListResponse> {
	await ensureDefaultMessageTemplates(db, orgId);

	const rows = await db
		.select()
		.from(messageTemplate)
		.where(eq(messageTemplate.orgId, orgId))
		.orderBy(
			asc(messageTemplate.sortOrder),
			asc(messageTemplate.createdAt),
			asc(messageTemplate.id),
		);

	const allowedDtos = rows
		.map(toMessageTemplateDto)
		.filter((item) => opts.canAccessFinance || item.category !== "tuition");

	const counts: MessageTemplateCategoryCounts = {
		all: allowedDtos.length,
		tuition: 0,
		feedback: 0,
		daily_lesson: 0,
	};
	for (const item of allowedDtos) {
		counts[item.category] += 1;
	}

	const normalizedQuery = opts.q ? normalizeVietnameseSearch(opts.q) : "";
	const filtered = allowedDtos.filter((item) => {
		if (opts.category && item.category !== opts.category) {
			return false;
		}
		if (!normalizedQuery) return true;
		const haystack = normalizeVietnameseSearch(
			`${item.title} ${item.description} ${item.body}`,
		);
		return haystack.includes(normalizedQuery);
	});

	return { items: filtered, counts };
}

export async function getNextMessageTemplateSortOrder(
	db: Db,
	orgId: string,
	category: MessageTemplateCategory,
): Promise<number> {
	const [row] = await db
		.select({
			maxSort: sql<number | null>`max(${messageTemplate.sortOrder})`,
		})
		.from(messageTemplate)
		.where(eq(messageTemplate.orgId, orgId));
	void category;
	return typeof row?.maxSort === "number" ? row.maxSort + 1 : 0;
}

export async function resetDefaultMessageTemplates(
	db: Db,
	orgId: string,
	opts: {
		mode: MessageTemplateResetMode;
		categories: readonly MessageTemplateCategory[];
		canAccessFinance: boolean;
	},
): Promise<MessageTemplateResetResponse> {
	await ensureDefaultMessageTemplates(db, orgId);

	const allowedSet = new Set<MessageTemplateCategory>(opts.categories);
	const targetSeeds = DEFAULT_MESSAGE_TEMPLATES.filter((seed) =>
		allowedSet.has(seed.category),
	);

	const now = new Date();
	let restoredCount = 0;

	if (targetSeeds.length > 0) {
		if (opts.mode === "missing_only") {
			const inserted = await db
				.insert(messageTemplate)
				.values(
					targetSeeds.map((seed) => ({
						id: crypto.randomUUID(),
						orgId,
						category: seed.category,
						defaultSlug: seed.slug,
						title: seed.title,
						description: seed.description,
						body: seed.body,
						sortOrder: seed.sortOrder,
						createdBy: null,
						createdAt: now,
						updatedAt: now,
					})),
				)
				.onConflictDoNothing({
					target: [messageTemplate.orgId, messageTemplate.defaultSlug],
				})
				.returning({ id: messageTemplate.id });
			restoredCount = inserted.length;
		} else {
			const upserts = targetSeeds.map((seed) =>
				db
					.insert(messageTemplate)
					.values({
						id: crypto.randomUUID(),
						orgId,
						category: seed.category,
						defaultSlug: seed.slug,
						title: seed.title,
						description: seed.description,
						body: seed.body,
						sortOrder: seed.sortOrder,
						createdBy: null,
						createdAt: now,
						updatedAt: now,
					})
					.onConflictDoUpdate({
						target: [messageTemplate.orgId, messageTemplate.defaultSlug],
						set: {
							category: seed.category,
							title: seed.title,
							description: seed.description,
							body: seed.body,
							sortOrder: seed.sortOrder,
							updatedAt: now,
						},
					}),
			);
			const [firstUpsert, ...restUpserts] = upserts;
			if (firstUpsert) {
				await db.batch([firstUpsert, ...restUpserts]);
			}
			restoredCount = targetSeeds.length;
		}
	}

	const list = await listMessageTemplates(db, orgId, {
		canAccessFinance: opts.canAccessFinance,
	});
	return {
		...list,
		restoredCount,
	};
}

export const NON_FINANCE_TEMPLATE_CATEGORIES =
	MESSAGE_TEMPLATE_CATEGORIES.filter(
		(cat): cat is Exclude<MessageTemplateCategory, "tuition"> =>
			cat !== "tuition",
	);
