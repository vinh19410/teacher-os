import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import {
	MESSAGE_TEMPLATE_ERROR_CODES,
	MESSAGE_TEMPLATE_TITLE_MAX,
	type MessageTemplateDto,
	type MessageTemplateListResponse,
	type MessageTemplateResetResponse,
} from "@teacher-os/api/message-template-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeEach, describe, expect, test } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";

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
		client = createClient({ url: "file::memory:" });
		const raw = drizzle(client, { schema });
		await migrate(raw, { migrationsFolder: MIGRATIONS_DIR });
		db = raw as unknown as Db;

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

	test("lazy seeds 9 default templates idempotently under concurrent reads and does not respawn after deleting all", async () => {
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
		expect(body.items).toHaveLength(9);
		expect(body.counts).toEqual({
			all: 9,
			tuition: 3,
			feedback: 3,
			daily_lesson: 3,
		});
		expect(body.items.every((item) => item.isDefault)).toBe(true);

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
		expect(catBody.items).toHaveLength(3);
		expect(catBody.items.every((i) => i.category === "daily_lesson")).toBe(
			true,
		);
		expect(catBody.counts).toEqual({
			all: 9,
			tuition: 3,
			feedback: 3,
			daily_lesson: 3,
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

		// If ta is the very first caller on a fresh org, lazy seed STILL seeds all 9 rows,
		// while hiding tuition from ta's response and reporting counts.tuition = 0.
		const taFirstRes = await app.request("/api/message-templates", {
			headers: { "x-test-user": "ta" },
		});
		expect(taFirstRes.status).toBe(200);
		const taBody = (await taFirstRes.json()) as MessageTemplateListResponse;
		expect(taBody.items).toHaveLength(6);
		expect(taBody.items.some((i) => i.category === "tuition")).toBe(false);
		expect(taBody.counts).toEqual({
			all: 6,
			tuition: 0,
			feedback: 3,
			daily_lesson: 3,
		});

		// Owner still sees all 9 seeded templates
		const ownerRes = await app.request("/api/message-templates", {
			headers: { "x-test-user": "owner" },
		});
		const ownerBody = (await ownerRes.json()) as MessageTemplateListResponse;
		expect(ownerBody.items).toHaveLength(9);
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
		expect(ctList.items).toHaveLength(6);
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

		// Owner deletes a tuition template; class_teacher calls reset-defaults without category ->
		// must ONLY reset non-finance categories and NOT touch tuition.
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
		expect(ctResetAll.status).toBe(200);
		const ctResetBody =
			(await ctResetAll.json()) as MessageTemplateResetResponse;
		expect(ctResetBody.counts.tuition).toBe(0);

		const remainingTuitionRows = await db
			.select()
			.from(schema.messageTemplate)
			.where(eq(schema.messageTemplate.orgId, "org-1"));
		expect(
			remainingTuitionRows.filter((r) => r.category === "tuition"),
		).toHaveLength(2);

		// class_teacher CAN create/update/duplicate/delete feedback & daily_lesson
		const ctCreateFeedback = await app.request("/api/message-templates", {
			method: "POST",
			headers: jsonHeaders("ct"),
			body: JSON.stringify({
				category: "feedback",
				title: "Mẫu GV đứng lớp",
				body: "Chào {{student_name}}",
			}),
		});
		expect(ctCreateFeedback.status).toBe(201);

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

	test("reset-defaults by class_teacher on a brand-new org still seeds tuition defaults for owner", async () => {
		const resetRes = await app.request(
			"/api/message-templates/reset-defaults",
			{
				method: "POST",
				headers: jsonHeaders("ct"),
				body: JSON.stringify({ mode: "restore_all" }),
			},
		);
		expect(resetRes.status).toBe(200);
		const resetBody = (await resetRes.json()) as MessageTemplateResetResponse;
		expect(resetBody.counts.tuition).toBe(0);
		expect(resetBody.items).toHaveLength(6);

		const ownerRes = await app.request("/api/message-templates", {
			headers: { "x-test-user": "owner" },
		});
		expect(ownerRes.status).toBe(200);
		const ownerBody = (await ownerRes.json()) as MessageTemplateListResponse;
		expect(ownerBody.items).toHaveLength(9);
		expect(ownerBody.counts).toEqual({
			all: 9,
			tuition: 3,
			feedback: 3,
			daily_lesson: 3,
		});
	});
});
