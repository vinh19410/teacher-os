import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import {
	CURRENT_MESSAGE_TEMPLATE_SEED_VERSION,
	DEFAULT_MESSAGE_TEMPLATES,
	MESSAGE_TEMPLATE_ERROR_CODES,
	MESSAGE_TEMPLATE_TITLE_MAX,
	type MessageTemplateDto,
	type MessageTemplateListResponse,
	type MessageTemplateResetResponse,
	WEEKLY_LESSON_DEFAULT_SLUG,
} from "@teacher-os/api/message-template-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import { createD1TestClient } from "../lib/d1-test-client";
import { createD1TestDatabase } from "../lib/d1-test-database";

const CORS_ORIGIN = "http://localhost:8001";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

function jsonHeaders(user: string): Record<string, string> {
	return {
		"x-test-user": user,
		origin: CORS_ORIGIN,
		"content-type": "application/json",
	};
}

describe("message template bank routes (/api/message-templates)", () => {
	let client: Client;
	let db: Db;
	let app: ServerApp;

	beforeEach(async () => {
		// Giới hạn như D1: libsql nhận cả câu lệnh mà production từ chối.
		const d1 = createD1TestClient();
		client = d1 as unknown as Client;
		await migrateTestDb(drizzle(client, { schema }), {
			migrationsFolder: MIGRATIONS_DIR,
		});
		db = createD1TestDatabase(d1);

		await db.insert(schema.organization).values([
			{ id: "org-1", name: "Trung tâm Cô Mỹ" },
			{ id: "org-2", name: "Trung tâm Khác" },
		]);
		await db.insert(schema.user).values([
			{
				id: "u-teacher",
				name: "Cô Mỹ",
				email: "teacher@test.local",
				role: "teacher",
			},
			{
				id: "u-owner",
				name: "Chủ trung tâm",
				email: "owner@test.local",
				role: "teacher",
			},
			{
				id: "u-admin",
				name: "Quản trị org",
				email: "admin@test.local",
				role: "teacher",
			},
			{
				id: "u-ct",
				name: "GV đứng lớp",
				email: "ct@test.local",
				role: "teacher",
			},
			{
				id: "u-ta",
				name: "Trợ giảng",
				email: "ta@test.local",
				role: "teacher",
			},
			{
				id: "u-weird",
				name: "Role lạ",
				email: "weird@test.local",
				role: "teacher",
			},
			{
				id: "u-org2",
				name: "Chủ B",
				email: "org2@test.local",
				role: "teacher",
			},
		]);
		await db.insert(schema.membership).values([
			{ id: "m-teacher", orgId: "org-1", userId: "u-teacher", role: "teacher" },
			{ id: "m-owner", orgId: "org-1", userId: "u-owner", role: "owner" },
			{ id: "m-admin", orgId: "org-1", userId: "u-admin", role: "admin" },
			{ id: "m-ct", orgId: "org-1", userId: "u-ct", role: "class_teacher" },
			{ id: "m-ta", orgId: "org-1", userId: "u-ta", role: "ta" },
			{ id: "m-weird", orgId: "org-1", userId: "u-weird", role: "guest" },
			{ id: "m-org2", orgId: "org-2", userId: "u-org2", role: "teacher" },
		]);

		app = buildApp({
			getDb: () => db,
			corsOrigin: CORS_ORIGIN,
			authHandler: async () => new Response("unused", { status: 404 }),
			getSessionUser: async (headers) => {
				const tag = headers.get("x-test-user");
				if (tag === "teacher") {
					return { userId: "u-teacher", userName: "Cô Mỹ", role: "teacher" };
				}
				if (tag === "owner") {
					return {
						userId: "u-owner",
						userName: "Chủ trung tâm",
						role: "teacher",
					};
				}
				if (tag === "admin") {
					return {
						userId: "u-admin",
						userName: "Quản trị org",
						role: "teacher",
					};
				}
				if (tag === "ct") {
					return { userId: "u-ct", userName: "GV đứng lớp", role: "teacher" };
				}
				if (tag === "ta") {
					return { userId: "u-ta", userName: "Trợ giảng", role: "teacher" };
				}
				if (tag === "weird") {
					return { userId: "u-weird", userName: "Role lạ", role: "teacher" };
				}
				if (tag === "org2") {
					return { userId: "u-org2", userName: "Chủ B", role: "teacher" };
				}
				return null;
			},
		});
	});

	test("lazy seeds 10 default templates with seed_version=2 idempotently under concurrent reads and does not respawn after deleting all", async () => {
		const [resA, resB] = await Promise.all([
			app.request("/api/message-templates", {
				headers: { "x-test-user": "teacher" },
			}),
			app.request("/api/message-templates", {
				headers: { "x-test-user": "owner" },
			}),
		]);
		expect(resA.status).toBe(200);
		expect(resB.status).toBe(200);
		expect(resA.headers.get("cache-control")).toBe("no-store");

		const body = (await resA.json()) as MessageTemplateListResponse;
		expect(body.items).toHaveLength(10);
		expect(body.counts).toEqual({
			all: 10,
			tuition: 3,
			feedback: 3,
			daily_lesson: 4,
		});
		expect(body.items.every((item) => item.isDefault)).toBe(true);
		const weekly = body.items.find(
			(item) => item.defaultSlug === WEEKLY_LESSON_DEFAULT_SLUG,
		);
		expect(weekly?.sortOrder).toBe(3);
		expect(weekly?.category).toBe("daily_lesson");
		expect(weekly?.title).toBe("Gửi lịch học & bài giảng cả tuần");

		const [seedRow] = await db
			.select()
			.from(schema.messageTemplateSeed)
			.where(eq(schema.messageTemplateSeed.orgId, "org-1"));
		expect(seedRow?.seedVersion).toBe(CURRENT_MESSAGE_TEMPLATE_SEED_VERSION);

		for (const item of body.items) {
			const delRes = await app.request(`/api/message-templates/${item.id}`, {
				method: "DELETE",
				headers: jsonHeaders("teacher"),
			});
			expect(delRes.status).toBe(200);
		}

		const afterRes = await app.request("/api/message-templates", {
			headers: { "x-test-user": "teacher" },
		});
		expect(afterRes.status).toBe(200);
		const afterBody = (await afterRes.json()) as MessageTemplateListResponse;
		expect(afterBody.items).toEqual([]);
		expect(afterBody.counts).toEqual({
			all: 0,
			tuition: 0,
			feedback: 0,
			daily_lesson: 0,
		});
	});

	test("filters by category and Vietnamese accent-insensitive query while keeping full category counts", async () => {
		const catRes = await app.request(
			"/api/message-templates?category=daily_lesson",
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(catRes.status).toBe(200);
		const catBody = (await catRes.json()) as MessageTemplateListResponse;
		expect(catBody.items).toHaveLength(4);
		expect(catBody.items.every((i) => i.category === "daily_lesson")).toBe(
			true,
		);
		expect(catBody.counts).toEqual({
			all: 10,
			tuition: 3,
			feedback: 3,
			daily_lesson: 4,
		});

		const searchRes = await app.request("/api/message-templates?q=hoc%20phi", {
			headers: { "x-test-user": "teacher" },
		});
		expect(searchRes.status).toBe(200);
		const searchBody = (await searchRes.json()) as MessageTemplateListResponse;
		expect(searchBody.items.length).toBeGreaterThanOrEqual(3);
		expect(searchBody.items.every((i) => i.category === "tuition")).toBe(true);

		const invalidCatRes = await app.request(
			"/api/message-templates?category=unknown",
			{ headers: { "x-test-user": "teacher" } },
		);
		expect(invalidCatRes.status).toBe(400);
	});

	test("supports create, update, duplicate (truncating title to max), delete, and cross-org isolation", async () => {
		const longTitle = "A".repeat(MESSAGE_TEMPLATE_TITLE_MAX);
		const createRes = await app.request("/api/message-templates", {
			method: "POST",
			headers: jsonHeaders("teacher"),
			body: JSON.stringify({
				category: "feedback",
				title: longTitle,
				description: "Mẫu tự tạo",
				body: "Chào {{student_name}}, cảm nhận hôm nay thế nào ạ?",
			}),
		});
		expect(createRes.status).toBe(201);
		const created = (
			(await createRes.json()) as { template: MessageTemplateDto }
		).template;
		expect(created.isDefault).toBe(false);
		expect(created.defaultSlug).toBeNull();
		expect(created.title).toBe(longTitle);

		// Duplicate truncates original title cleanly so result stays <= MESSAGE_TEMPLATE_TITLE_MAX
		const dupRes = await app.request(
			`/api/message-templates/${created.id}/duplicate`,
			{
				method: "POST",
				headers: jsonHeaders("owner"),
				body: "{}",
			},
		);
		expect(dupRes.status).toBe(201);
		const dup = ((await dupRes.json()) as { template: MessageTemplateDto })
			.template;
		expect(dup.id).not.toBe(created.id);
		expect(dup.isDefault).toBe(false);
		expect(dup.title.length).toBeLessThanOrEqual(MESSAGE_TEMPLATE_TITLE_MAX);
		expect(dup.title.endsWith(" (Bản sao)")).toBe(true);

		// Update
		const patchRes = await app.request(`/api/message-templates/${created.id}`, {
			method: "PATCH",
			headers: jsonHeaders("admin"),
			body: JSON.stringify({ title: "Tiêu đề đã sửa" }),
		});
		expect(patchRes.status).toBe(200);
		const patched = (
			(await patchRes.json()) as { template: MessageTemplateDto }
		).template;
		expect(patched.title).toBe("Tiêu đề đã sửa");

		// Cross-org isolation: org-2 cannot read/patch/duplicate/delete org-1 template
		const org2Patch = await app.request(
			`/api/message-templates/${created.id}`,
			{
				method: "PATCH",
				headers: jsonHeaders("org2"),
				body: JSON.stringify({ title: "Hack" }),
			},
		);
		expect(org2Patch.status).toBe(404);

		const org2Dup = await app.request(
			`/api/message-templates/${created.id}/duplicate`,
			{
				method: "POST",
				headers: jsonHeaders("org2"),
				body: "{}",
			},
		);
		expect(org2Dup.status).toBe(404);

		const org2Del = await app.request(`/api/message-templates/${created.id}`, {
			method: "DELETE",
			headers: jsonHeaders("org2"),
		});
		expect(org2Del.status).toBe(404);
	});

	test("detaches defaultSlug when changing category of a default template and supports missing_only vs restore_all reset", async () => {
		const initialRes = await app.request("/api/message-templates", {
			headers: { "x-test-user": "teacher" },
		});
		const initial = (await initialRes.json()) as MessageTemplateListResponse;
		const firstTuition = initial.items.find((i) => i.category === "tuition");
		const firstFeedback = initial.items.find((i) => i.category === "feedback");
		const firstDaily = initial.items.find((i) => i.category === "daily_lesson");
		if (!firstTuition || !firstFeedback || !firstDaily) {
			throw new Error(
				"Expected all 3 default template categories to be seeded",
			);
		}

		// Create custom template (must never be touched by reset-defaults)
		const customRes = await app.request("/api/message-templates", {
			method: "POST",
			headers: jsonHeaders("teacher"),
			body: JSON.stringify({
				category: "feedback",
				title: "Mẫu riêng của cô",
				body: "Chào {{student_name}}!",
			}),
		});
		const custom = (
			(await customRes.json()) as { template: MessageTemplateDto }
		).template;

		// 1) Move default tuition template to feedback -> detaches defaultSlug
		const movedRes = await app.request(
			`/api/message-templates/${firstTuition.id}`,
			{
				method: "PATCH",
				headers: jsonHeaders("teacher"),
				body: JSON.stringify({ category: "feedback" }),
			},
		);
		expect(movedRes.status).toBe(200);
		const moved = ((await movedRes.json()) as { template: MessageTemplateDto })
			.template;
		expect(moved.category).toBe("feedback");
		expect(moved.defaultSlug).toBeNull();
		expect(moved.isDefault).toBe(false);

		// 2) Edit a default feedback template in-place
		await app.request(`/api/message-templates/${firstFeedback.id}`, {
			method: "PATCH",
			headers: jsonHeaders("teacher"),
			body: JSON.stringify({ title: "Tiêu đề feedback đã tùy chỉnh" }),
		});

		// 3) Delete a default daily_lesson template
		await app.request(`/api/message-templates/${firstDaily.id}`, {
			method: "DELETE",
			headers: jsonHeaders("teacher"),
		});

		// 4) Reset missing_only (default with empty {}): restores deleted daily + detached tuition (2), keeps edited feedback & custom
		const missingRes = await app.request(
			"/api/message-templates/reset-defaults",
			{
				method: "POST",
				headers: jsonHeaders("teacher"),
				body: "{}",
			},
		);
		expect(missingRes.status).toBe(200);
		const missingBody =
			(await missingRes.json()) as MessageTemplateResetResponse;
		expect(missingBody.restoredCount).toBe(2);
		expect(
			missingBody.items.find((i) => i.id === firstFeedback.id)?.title,
		).toBe("Tiêu đề feedback đã tùy chỉnh");
		expect(missingBody.items.find((i) => i.id === custom.id)?.title).toBe(
			"Mẫu riêng của cô",
		);
		expect(missingBody.items.find((i) => i.id === moved.id)?.category).toBe(
			"feedback",
		);

		// 5) Reset restore_all: resets default feedback title back to seed, preserves custom & moved
		const restoreAllRes = await app.request(
			"/api/message-templates/reset-defaults",
			{
				method: "POST",
				headers: jsonHeaders("teacher"),
				body: JSON.stringify({ mode: "restore_all" }),
			},
		);
		expect(restoreAllRes.status).toBe(200);
		const restoreAllBody =
			(await restoreAllRes.json()) as MessageTemplateResetResponse;
		expect(
			restoreAllBody.items.find((i) => i.id === firstFeedback.id)?.title,
		).toBe(firstFeedback.title);
		expect(restoreAllBody.items.find((i) => i.id === custom.id)?.title).toBe(
			"Mẫu riêng của cô",
		);
		expect(restoreAllBody.items.find((i) => i.id === moved.id)?.category).toBe(
			"feedback",
		);
	});

	test("missing_only restores every default template after all are deleted and counts only what it adds", async () => {
		await app.request("/api/message-templates", {
			headers: { "x-test-user": "teacher" },
		});
		await db
			.delete(schema.messageTemplate)
			.where(eq(schema.messageTemplate.orgId, "org-1"));

		const restoreMissing = async () => {
			const res = await app.request("/api/message-templates/reset-defaults", {
				method: "POST",
				headers: jsonHeaders("teacher"),
				body: JSON.stringify({ mode: "missing_only" }),
			});
			expect(res.status).toBe(200);
			return (await res.json()) as MessageTemplateResetResponse;
		};

		const first = await restoreMissing();
		expect(first.restoredCount).toBe(DEFAULT_MESSAGE_TEMPLATES.length);
		expect(first.items.map((i) => i.defaultSlug).sort()).toEqual(
			DEFAULT_MESSAGE_TEMPLATES.map((seed) => seed.slug).sort(),
		);

		const second = await restoreMissing();
		expect(second.restoredCount).toBe(0);
		expect(second.items).toHaveLength(DEFAULT_MESSAGE_TEMPLATES.length);
	});

	test("enforces TOS-17 RBAC matrix across teacher/owner/admin/class_teacher/ta/unauthenticated/unknown", async () => {
		// Unauthenticated -> 401
		expect((await app.request("/api/message-templates")).status).toBe(401);

		// Unknown role -> 403 fail-closed
		expect(
			(
				await app.request("/api/message-templates", {
					headers: { "x-test-user": "weird" },
				})
			).status,
		).toBe(403);

		// If ta is the very first caller on a fresh org, lazy seed STILL seeds all 10 rows,
		// while hiding tuition from ta's response and reporting counts.tuition = 0.
		const taFirstRes = await app.request("/api/message-templates", {
			headers: { "x-test-user": "ta" },
		});
		expect(taFirstRes.status).toBe(200);
		const taBody = (await taFirstRes.json()) as MessageTemplateListResponse;
		expect(taBody.items).toHaveLength(7);
		expect(taBody.items.some((i) => i.category === "tuition")).toBe(false);
		expect(taBody.counts).toEqual({
			all: 7,
			tuition: 0,
			feedback: 3,
			daily_lesson: 4,
		});

		// Owner still sees all 10 seeded templates
		const ownerRes = await app.request("/api/message-templates", {
			headers: { "x-test-user": "owner" },
		});
		const ownerBody = (await ownerRes.json()) as MessageTemplateListResponse;
		expect(ownerBody.items).toHaveLength(10);
		const tuitionTpl = ownerBody.items.find((i) => i.category === "tuition");
		const feedbackTpl = ownerBody.items.find((i) => i.category === "feedback");
		if (!tuitionTpl || !feedbackTpl) {
			throw new Error("Expected seeded tuition and feedback templates");
		}

		// class_teacher: blocked from tuition read/filter and any tuition writes
		const ctListRes = await app.request("/api/message-templates", {
			headers: { "x-test-user": "ct" },
		});
		expect(ctListRes.status).toBe(200);
		const ctList = (await ctListRes.json()) as MessageTemplateListResponse;
		expect(ctList.items).toHaveLength(7);
		expect(ctList.counts.tuition).toBe(0);

		const ctTuitionQuery = await app.request(
			"/api/message-templates?category=tuition",
			{ headers: { "x-test-user": "ct" } },
		);
		expect(ctTuitionQuery.status).toBe(403);
		const ctTuitionBody = (await ctTuitionQuery.json()) as { code?: string };
		expect(ctTuitionBody.code).toBe(MESSAGE_TEMPLATE_ERROR_CODES.FORBIDDEN);

		expect(
			(
				await app.request("/api/message-templates", {
					method: "POST",
					headers: jsonHeaders("ct"),
					body: JSON.stringify({
						category: "tuition",
						title: "Test",
						body: "Body",
					}),
				})
			).status,
		).toBe(403);

		expect(
			(
				await app.request(`/api/message-templates/${tuitionTpl.id}`, {
					method: "PATCH",
					headers: jsonHeaders("ct"),
					body: JSON.stringify({ title: "Hack" }),
				})
			).status,
		).toBe(403);

		expect(
			(
				await app.request(`/api/message-templates/${feedbackTpl.id}`, {
					method: "PATCH",
					headers: jsonHeaders("ct"),
					body: JSON.stringify({ category: "tuition" }),
				})
			).status,
		).toBe(403);

		expect(
			(
				await app.request(`/api/message-templates/${tuitionTpl.id}/duplicate`, {
					method: "POST",
					headers: jsonHeaders("ct"),
					body: "{}",
				})
			).status,
		).toBe(403);

		expect(
			(
				await app.request(`/api/message-templates/${tuitionTpl.id}`, {
					method: "DELETE",
					headers: jsonHeaders("ct"),
				})
			).status,
		).toBe(403);

		expect(
			(
				await app.request("/api/message-templates/reset-defaults", {
					method: "POST",
					headers: jsonHeaders("ct"),
					body: JSON.stringify({ category: "tuition" }),
				})
			).status,
		).toBe(403);

		// Owner deletes a tuition template; class_teacher cannot reset the bank, so it stays deleted.
		await app.request(`/api/message-templates/${tuitionTpl.id}`, {
			method: "DELETE",
			headers: jsonHeaders("owner"),
		});
		const ctResetAll = await app.request(
			"/api/message-templates/reset-defaults",
			{
				method: "POST",
				headers: jsonHeaders("ct"),
				body: "{}",
			},
		);
		expect(ctResetAll.status).toBe(403);

		const remainingTuitionRows = await db
			.select()
			.from(schema.messageTemplate)
			.where(eq(schema.messageTemplate.orgId, "org-1"));
		expect(
			remainingTuitionRows.filter((r) => r.category === "tuition"),
		).toHaveLength(2);

		// class_teacher chỉ xem và sao chép mẫu, không thêm mẫu ở nhóm nào
		const ctCreateFeedback = await app.request("/api/message-templates", {
			method: "POST",
			headers: jsonHeaders("ct"),
			body: JSON.stringify({
				category: "feedback",
				title: "Mẫu GV đứng lớp",
				body: "Chào {{student_name}}",
			}),
		});
		expect(ctCreateFeedback.status).toBe(403);

		// ta: blocked from ?category=tuition and ALL write endpoints
		expect(
			(
				await app.request("/api/message-templates?category=tuition", {
					headers: { "x-test-user": "ta" },
				})
			).status,
		).toBe(403);
		expect(
			(
				await app.request("/api/message-templates", {
					method: "POST",
					headers: jsonHeaders("ta"),
					body: JSON.stringify({
						category: "feedback",
						title: "TA",
						body: "Body",
					}),
				})
			).status,
		).toBe(403);
		expect(
			(
				await app.request(`/api/message-templates/${feedbackTpl.id}`, {
					method: "PATCH",
					headers: jsonHeaders("ta"),
					body: JSON.stringify({ title: "TA" }),
				})
			).status,
		).toBe(403);
		expect(
			(
				await app.request(
					`/api/message-templates/${feedbackTpl.id}/duplicate`,
					{
						method: "POST",
						headers: jsonHeaders("ta"),
						body: "{}",
					},
				)
			).status,
		).toBe(403);
		expect(
			(
				await app.request(`/api/message-templates/${feedbackTpl.id}`, {
					method: "DELETE",
					headers: jsonHeaders("ta"),
				})
			).status,
		).toBe(403);
		expect(
			(
				await app.request("/api/message-templates/reset-defaults", {
					method: "POST",
					headers: jsonHeaders("ta"),
					body: "{}",
				})
			).status,
		).toBe(403);
	});

	test("reset-defaults by class_teacher on a brand-new org is refused and owner still gets every default", async () => {
		const resetRes = await app.request(
			"/api/message-templates/reset-defaults",
			{
				method: "POST",
				headers: jsonHeaders("ct"),
				body: JSON.stringify({ mode: "restore_all" }),
			},
		);
		expect(resetRes.status).toBe(403);

		const ownerRes = await app.request("/api/message-templates", {
			headers: { "x-test-user": "owner" },
		});
		expect(ownerRes.status).toBe(200);
		const ownerBody = (await ownerRes.json()) as MessageTemplateListResponse;
		expect(ownerBody.items).toHaveLength(10);
		expect(ownerBody.counts).toEqual({
			all: 10,
			tuition: 3,
			feedback: 3,
			daily_lesson: 4,
		});
	});

	async function seedV1Org(opts: {
		orgId: string;
		includeSeedRow?: boolean;
		seededAt?: Date;
		excludeSlugs?: readonly string[];
		editedTitleBySlug?: Record<string, string>;
	}) {
		const now = new Date("2026-12-01T00:00:00.000Z");
		const exclude = new Set(opts.excludeSlugs ?? []);
		if (opts.includeSeedRow !== false) {
			await db.insert(schema.messageTemplateSeed).values({
				orgId: opts.orgId,
				seedVersion: 1,
				seededAt: opts.seededAt ?? now,
			});
		}
		const v1Seeds = DEFAULT_MESSAGE_TEMPLATES.filter(
			(seed) => seed.seedVersion === 1 && !exclude.has(seed.slug),
		);
		if (v1Seeds.length > 0) {
			await db.insert(schema.messageTemplate).values(
				v1Seeds.map((seed) => ({
					id: `v1-${seed.slug}`,
					orgId: opts.orgId,
					category: seed.category,
					defaultSlug: seed.slug,
					title: opts.editedTitleBySlug?.[seed.slug] ?? seed.title,
					description: seed.description,
					body: seed.body,
					sortOrder: seed.sortOrder,
					createdBy: null,
					createdAt: now,
					updatedAt: now,
				})),
			);
		}
	}

	test("upgrades v1 org by adding only v2 template, preserving edits/deletions and original seededAt", async () => {
		const originalSeededAt = new Date("2026-11-15T08:30:00.000Z");
		await seedV1Org({
			orgId: "org-1",
			seededAt: originalSeededAt,
			excludeSlugs: ["tuition-reminder-overdue", "daily-lesson-prep"],
			editedTitleBySlug: {
				"daily-lesson-recap": "Tổng kết đã chỉnh sửa riêng",
			},
		});

		const res = await app.request("/api/message-templates", {
			headers: { "x-test-user": "teacher" },
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as MessageTemplateListResponse;
		expect(body.items).toHaveLength(8);
		expect(body.counts).toEqual({
			all: 8,
			tuition: 2,
			feedback: 3,
			daily_lesson: 3,
		});
		expect(
			body.items.some((i) => i.defaultSlug === "tuition-reminder-overdue"),
		).toBe(false);
		expect(body.items.some((i) => i.defaultSlug === "daily-lesson-prep")).toBe(
			false,
		);
		expect(
			body.items.find((i) => i.defaultSlug === "daily-lesson-recap")?.title,
		).toBe("Tổng kết đã chỉnh sửa riêng");
		expect(
			body.items.some((i) => i.defaultSlug === WEEKLY_LESSON_DEFAULT_SLUG),
		).toBe(true);

		const [seedRow] = await db
			.select()
			.from(schema.messageTemplateSeed)
			.where(eq(schema.messageTemplateSeed.orgId, "org-1"));
		expect(seedRow?.seedVersion).toBe(CURRENT_MESSAGE_TEMPLATE_SEED_VERSION);
		expect(seedRow?.seededAt.getTime()).toBe(originalSeededAt.getTime());
	});

	test("upgrades v1 org with all 9 v1 templates deleted to only 1 v2 template, and deleting v2 does not respawn", async () => {
		await seedV1Org({
			orgId: "org-1",
			excludeSlugs: DEFAULT_MESSAGE_TEMPLATES.filter(
				(s) => s.seedVersion === 1,
			).map((s) => s.slug),
		});

		const res = await app.request("/api/message-templates", {
			headers: { "x-test-user": "teacher" },
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as MessageTemplateListResponse;
		expect(body.items).toHaveLength(1);
		expect(body.items[0]?.defaultSlug).toBe(WEEKLY_LESSON_DEFAULT_SLUG);
		expect(body.counts).toEqual({
			all: 1,
			tuition: 0,
			feedback: 0,
			daily_lesson: 1,
		});

		const [seedRow] = await db
			.select()
			.from(schema.messageTemplateSeed)
			.where(eq(schema.messageTemplateSeed.orgId, "org-1"));
		expect(seedRow?.seedVersion).toBe(2);

		const delRes = await app.request(
			`/api/message-templates/${body.items[0]?.id}`,
			{
				method: "DELETE",
				headers: jsonHeaders("teacher"),
			},
		);
		expect(delRes.status).toBe(200);

		const afterRes = await app.request("/api/message-templates", {
			headers: { "x-test-user": "teacher" },
		});
		expect(afterRes.status).toBe(200);
		const afterBody = (await afterRes.json()) as MessageTemplateListResponse;
		expect(afterBody.items).toEqual([]);
		expect(afterBody.counts).toEqual({
			all: 0,
			tuition: 0,
			feedback: 0,
			daily_lesson: 0,
		});
	});

	test("handles concurrent v1 -> v2 upgrade idempotently with exactly 1 v2 row", async () => {
		await seedV1Org({ orgId: "org-1" });

		const [resA, resB] = await Promise.all([
			app.request("/api/message-templates", {
				headers: { "x-test-user": "teacher" },
			}),
			app.request("/api/message-templates", {
				headers: { "x-test-user": "owner" },
			}),
		]);
		expect(resA.status).toBe(200);
		expect(resB.status).toBe(200);

		const bodyA = (await resA.json()) as MessageTemplateListResponse;
		const bodyB = (await resB.json()) as MessageTemplateListResponse;
		expect(bodyA.items).toHaveLength(10);
		expect(bodyB.items).toHaveLength(10);

		const rows = await db
			.select()
			.from(schema.messageTemplate)
			.where(eq(schema.messageTemplate.orgId, "org-1"));
		expect(
			rows.filter((r) => r.defaultSlug === WEEKLY_LESSON_DEFAULT_SLUG),
		).toHaveLength(1);
		const [seedRow] = await db
			.select()
			.from(schema.messageTemplateSeed)
			.where(eq(schema.messageTemplateSeed.orgId, "org-1"));
		expect(seedRow?.seedVersion).toBe(2);
	});

	test("ta calling first on v1 org upgrades full org while hiding tuition; owner then sees all 10", async () => {
		await seedV1Org({ orgId: "org-1" });

		const taRes = await app.request("/api/message-templates", {
			headers: { "x-test-user": "ta" },
		});
		expect(taRes.status).toBe(200);
		const taBody = (await taRes.json()) as MessageTemplateListResponse;
		expect(taBody.items).toHaveLength(7);
		expect(taBody.counts).toEqual({
			all: 7,
			tuition: 0,
			feedback: 3,
			daily_lesson: 4,
		});
		expect(
			taBody.items.some((i) => i.defaultSlug === WEEKLY_LESSON_DEFAULT_SLUG),
		).toBe(true);

		const ownerRes = await app.request("/api/message-templates", {
			headers: { "x-test-user": "owner" },
		});
		expect(ownerRes.status).toBe(200);
		const ownerBody = (await ownerRes.json()) as MessageTemplateListResponse;
		expect(ownerBody.items).toHaveLength(10);
		expect(ownerBody.counts).toEqual({
			all: 10,
			tuition: 3,
			feedback: 3,
			daily_lesson: 4,
		});
	});

	test("legacy org missing message_template_seed row creates seed_version=2 and inserts only v2 without resurrecting v1", async () => {
		await seedV1Org({
			orgId: "org-1",
			includeSeedRow: false,
			excludeSlugs: [
				"tuition-invoice-new",
				"tuition-reminder-gentle",
				"tuition-reminder-overdue",
				"feedback-first-week",
				"feedback-midterm",
				"feedback-end-course",
				"daily-lesson-prep",
				"daily-lesson-checkin",
			],
		});

		const res = await app.request("/api/message-templates", {
			headers: { "x-test-user": "teacher" },
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as MessageTemplateListResponse;
		expect(body.items).toHaveLength(2);
		expect(body.items.map((i) => i.defaultSlug).sort()).toEqual([
			"daily-lesson-recap",
			WEEKLY_LESSON_DEFAULT_SLUG,
		]);

		const [seedRow] = await db
			.select()
			.from(schema.messageTemplateSeed)
			.where(eq(schema.messageTemplateSeed.orgId, "org-1"));
		expect(seedRow?.seedVersion).toBe(2);
	});

	test("reset-defaults restores deleted/edited v2 template in one category without touching tuition", async () => {
		const initialRes = await app.request("/api/message-templates", {
			headers: { "x-test-user": "owner" },
		});
		const initial = (await initialRes.json()) as MessageTemplateListResponse;
		const weekly = initial.items.find(
			(i) => i.defaultSlug === WEEKLY_LESSON_DEFAULT_SLUG,
		);
		const tuition = initial.items.find((i) => i.category === "tuition");
		if (!weekly || !tuition) {
			throw new Error("Expected weekly and tuition templates");
		}

		// Delete both weekly (v2) and one tuition (v1)
		await app.request(`/api/message-templates/${weekly.id}`, {
			method: "DELETE",
			headers: jsonHeaders("owner"),
		});
		await app.request(`/api/message-templates/${tuition.id}`, {
			method: "DELETE",
			headers: jsonHeaders("owner"),
		});

		// missing_only on daily_lesson restores ONLY weekly (v2), not tuition
		const missingRes = await app.request(
			"/api/message-templates/reset-defaults",
			{
				method: "POST",
				headers: jsonHeaders("owner"),
				body: JSON.stringify({
					category: "daily_lesson",
					mode: "missing_only",
				}),
			},
		);
		expect(missingRes.status).toBe(200);
		const missing = (await missingRes.json()) as MessageTemplateResetResponse;
		expect(missing.restoredCount).toBe(1);
		expect(
			missing.items.some((i) => i.defaultSlug === WEEKLY_LESSON_DEFAULT_SLUG),
		).toBe(true);

		const restoredWeekly = missing.items.find(
			(i) => i.defaultSlug === WEEKLY_LESSON_DEFAULT_SLUG,
		);
		if (!restoredWeekly) throw new Error("Expected restored weekly template");

		// Edit weekly template then restore_all on daily_lesson -> resets weekly, leaves tuition missing
		await app.request(`/api/message-templates/${restoredWeekly.id}`, {
			method: "PATCH",
			headers: jsonHeaders("owner"),
			body: JSON.stringify({ title: "Lịch tuần đã chỉnh sửa" }),
		});
		const restoreRes = await app.request(
			"/api/message-templates/reset-defaults",
			{
				method: "POST",
				headers: jsonHeaders("owner"),
				body: JSON.stringify({ category: "daily_lesson", mode: "restore_all" }),
			},
		);
		expect(restoreRes.status).toBe(200);
		const restored = (await restoreRes.json()) as MessageTemplateResetResponse;
		expect(
			restored.items.find((i) => i.defaultSlug === WEEKLY_LESSON_DEFAULT_SLUG)
				?.title,
		).toBe(weekly.title);

		const dbTuitionRows = await db
			.select()
			.from(schema.messageTemplate)
			.where(eq(schema.messageTemplate.orgId, "org-1"));
		expect(dbTuitionRows.filter((r) => r.category === "tuition")).toHaveLength(
			2,
		);
	});

	test("migration 0140 journal timestamp advances past 0139, snapshot chains prevId, and existing seed rows default to seed_version=1", async () => {
		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as { entries: Array<{ idx: number; tag: string; when: number }> };
		const entry139 = journal.entries.find((e) => e.idx === 139);
		const entry140 = journal.entries.find((e) => e.idx === 140);
		expect(entry139?.tag).toBe("0139_student_feedback_form");
		expect(entry140?.tag).toBe("0140_message_template_seed_version");
		expect(entry140?.when).toBe(1797936000000);
		expect(entry140?.when).toBeGreaterThan(entry139?.when ?? 0);

		const snap139 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0139_snapshot.json`, "utf8"),
		) as { id: string };
		const snap140 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0140_snapshot.json`, "utf8"),
		) as {
			id: string;
			prevId: string;
			tables: {
				message_template_seed: {
					columns: Record<string, { default?: number; notNull?: boolean }>;
				};
			};
		};
		expect(snap140.prevId).toBe(snap139.id);
		expect(snap140.id).not.toBe(snap139.id);
		expect(snap140.tables.message_template_seed.columns.seed_version).toEqual({
			name: "seed_version",
			type: "integer",
			primaryKey: false,
			notNull: true,
			autoincrement: false,
			default: 1,
		});

		// Verify additive SQL defaults pre-existing rows to seed_version = 1
		const migClient = createClient({ url: ":memory:" });
		try {
			const files = readdirSync(MIGRATIONS_DIR)
				.filter((name) => /^\d{4}_.+\.sql$/.test(name))
				.sort();
			for (const fileName of files) {
				if (fileName.startsWith("0140_")) break;
				const sqlText = readFileSync(`${MIGRATIONS_DIR}/${fileName}`, "utf8");
				for (const stmt of sqlText
					.split("--> statement-breakpoint")
					.map((p) => p.trim())
					.filter(Boolean)) {
					await migClient.execute(stmt);
				}
			}
			await migClient.execute({
				sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
				args: ["org-legacy", "Legacy Org"],
			});
			await migClient.execute({
				sql: "INSERT INTO message_template_seed (org_id) VALUES (?)",
				args: ["org-legacy"],
			});

			const sql0140 = readFileSync(
				`${MIGRATIONS_DIR}/0140_message_template_seed_version.sql`,
				"utf8",
			);
			await migClient.execute(sql0140.trim());
			const res = await migClient.execute({
				sql: "SELECT seed_version FROM message_template_seed WHERE org_id = ?",
				args: ["org-legacy"],
			});
			expect(Number(res.rows[0]?.seed_version)).toBe(1);
		} finally {
			migClient.close();
		}
	});
});
