import {
	CURRENT_MESSAGE_TEMPLATE_SEED_VERSION,
	DEFAULT_MESSAGE_TEMPLATES,
	type DefaultMessageTemplateSeed,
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
import { and, asc, eq, lt, sql } from "drizzle-orm";
import type { Db } from "../app";
import { isSqliteUniqueError } from "./course-catalog";
import { isMergedAway } from "./org-merge/linked-orgs";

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

function toSeedRow(orgId: string, seed: DefaultMessageTemplateSeed, now: Date) {
	return {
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
	};
}

/** D1 nhận tối đa 100 tham số mỗi câu lệnh; mỗi mẫu dùng 11 tham số. */
const SEED_ROWS_PER_INSERT = 9;

function insertSeedStatements(
	db: Db,
	orgId: string,
	seeds: readonly DefaultMessageTemplateSeed[],
	now: Date,
) {
	const rows = seeds.map((seed) => toSeedRow(orgId, seed, now));
	const chunks: (typeof rows)[] = [];
	for (let i = 0; i < rows.length; i += SEED_ROWS_PER_INSERT) {
		chunks.push(rows.slice(i, i + SEED_ROWS_PER_INSERT));
	}
	return chunks.map((chunk) =>
		db
			.insert(messageTemplate)
			.values(chunk)
			.onConflictDoNothing({
				target: [messageTemplate.orgId, messageTemplate.defaultSlug],
			}),
	);
}

/**
 * Khởi tạo / nâng cấp idempotent bộ mẫu tin nhắn mặc định theo `seed_version`
 * (10 mẫu: 3 Gửi học phí, 3 Xin feedback, 4 Gửi bài học daily).
 * - Đã ở `seedVersion >= CURRENT_MESSAGE_TEMPLATE_SEED_VERSION`: no-op.
 * - Org cũ (`seedVersion < CURRENT`): chỉ chèn mẫu có `seedVersion > row.seedVersion`
 *   và nâng `seed_version` nguyên tử trong `db.batch`, giữ nguyên `seededAt`,
 *   không hồi sinh mẫu v1 đã xóa và không ghi đè mẫu v1 đã sửa.
 * - Org legacy thiếu dòng `message_template_seed` nhưng đã có mẫu: ghi cờ
 *   `seed_version = CURRENT` và chỉ chèn mẫu `seedVersion > 1`.
 * - Org mới hoàn toàn: ghi cờ + toàn bộ 10 mẫu trong cùng batch nguyên tử, luôn
 *   seed đủ cả 3 nhóm dù người mở đầu tiên là `ta` hoặc `class_teacher`.
 */
export async function ensureDefaultMessageTemplates(
	db: Db,
	orgId: string,
): Promise<void> {
	const [seedRow] = await db
		.select({
			orgId: messageTemplateSeed.orgId,
			seedVersion: messageTemplateSeed.seedVersion,
		})
		.from(messageTemplateSeed)
		.where(eq(messageTemplateSeed.orgId, orgId))
		.limit(1);

	// Trạng thái 1: đã ở phiên bản mới nhất
	if (seedRow && seedRow.seedVersion >= CURRENT_MESSAGE_TEMPLATE_SEED_VERSION) {
		return;
	}
	// Dữ liệu của nơi này đã chuyển đi; tạo mẫu ở đây chỉ để lại dòng thừa.
	if (await isMergedAway(db, orgId)) return;

	const now = new Date();

	// Trạng thái 2: org hiện có ở seedVersion cũ (ví dụ 1 -> 2)
	if (seedRow) {
		const pendingSeeds = DEFAULT_MESSAGE_TEMPLATES.filter(
			(seed) => seed.seedVersion > seedRow.seedVersion,
		);
		const bumpStmt = db
			.update(messageTemplateSeed)
			.set({ seedVersion: CURRENT_MESSAGE_TEMPLATE_SEED_VERSION })
			.where(
				and(
					eq(messageTemplateSeed.orgId, orgId),
					lt(
						messageTemplateSeed.seedVersion,
						CURRENT_MESSAGE_TEMPLATE_SEED_VERSION,
					),
				),
			);

		try {
			if (pendingSeeds.length > 0) {
				await db.batch([
					bumpStmt,
					...insertSeedStatements(db, orgId, pendingSeeds, now),
				]);
			} else {
				await bumpStmt;
			}
		} catch (err: unknown) {
			if (!isSqliteUniqueError(err)) {
				throw err;
			}
		}
		return;
	}

	// Chưa có dòng trong message_template_seed -> phân biệt legacy vs org mới
	const [existingTemplate] = await db
		.select({ id: messageTemplate.id })
		.from(messageTemplate)
		.where(eq(messageTemplate.orgId, orgId))
		.limit(1);

	const targetSeeds = existingTemplate
		? // Trạng thái 3 (legacy thiếu cờ seed): không hồi sinh mẫu v1, chỉ thêm mẫu > v1
			DEFAULT_MESSAGE_TEMPLATES.filter((seed) => seed.seedVersion > 1)
		: // Trạng thái 4 (org mới hoàn toàn): chèn toàn bộ 10 mẫu (v1 + v2)
			DEFAULT_MESSAGE_TEMPLATES;

	try {
		if (targetSeeds.length > 0) {
			await db.batch([
				db.insert(messageTemplateSeed).values({
					orgId,
					seedVersion: CURRENT_MESSAGE_TEMPLATE_SEED_VERSION,
				}),
				...insertSeedStatements(db, orgId, targetSeeds, now),
			]);
		} else {
			await db
				.insert(messageTemplateSeed)
				.values({
					orgId,
					seedVersion: CURRENT_MESSAGE_TEMPLATE_SEED_VERSION,
				})
				.onConflictDoNothing();
		}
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
			const [firstInsert, ...restInserts] = insertSeedStatements(
				db,
				orgId,
				targetSeeds,
				now,
			).map((insert) => insert.returning({ id: messageTemplate.id }));
			if (firstInsert) {
				const inserted = await db.batch([firstInsert, ...restInserts]);
				restoredCount = inserted.flat().length;
			}
		} else {
			const upserts = targetSeeds.map((seed) =>
				db
					.insert(messageTemplate)
					.values(toSeedRow(orgId, seed, now))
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
