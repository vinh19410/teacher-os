import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	adminTeacherUiListResponseSchema,
	type KernelSnapshot,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { drizzle } from "drizzle-orm/libsql";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import type { SessionUser } from "../session";

const ORIGIN = "http://localhost:8001";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);

function sessionOf(
	userId: string,
	role: "admin" | "teacher" | "student",
): SessionUser {
	return {
		userId,
		userName: userId,
		email: `${userId}@test.local`,
		emailVerified: true,
		role,
	};
}

const SESSIONS: Record<string, SessionUser> = {
	admin: sessionOf("admin", "admin"),
	"teacher-a": sessionOf("teacher-a", "teacher"),
	"teacher-b": sessionOf("teacher-b", "teacher"),
	"class-teacher": sessionOf("class-teacher", "teacher"),
	student: sessionOf("student", "student"),
};

describe("Teacher UI mode toggle (/api/admin/teacher-ui)", () => {
	let app: ServerApp;
	let db: Db;

	beforeEach(async () => {
		const client = createClient({ url: "file::memory:" });
		await client.execute("PRAGMA foreign_keys = ON;");
		const raw = drizzle(client, { schema });
		await migrateTestDb(raw, { migrationsFolder: MIGRATIONS_DIR });
		db = raw as unknown as Db;
		await db.insert(schema.user).values(
			Object.values(SESSIONS).map((s) => ({
				id: s.userId,
				name: s.userName,
				email: s.email ?? "",
				emailVerified: true,
				role: s.role ?? "student",
			})),
		);
		await db.insert(schema.organization).values([
			{ id: "org", name: "Org" },
			{ id: "org-later", name: "Org later" },
		]);
		await db.insert(schema.membership).values([
			{ id: "m-a", orgId: "org", userId: "teacher-a", role: "teacher" },
			{ id: "m-b", orgId: "org", userId: "teacher-b", role: "teacher" },
			{
				id: "m-c",
				orgId: "org",
				userId: "class-teacher",
				role: "class_teacher",
				createdAt: new Date(1_000),
			},
			// Trung tâm vào sau không quyết định vai trò.
			{
				id: "m-c-later",
				orgId: "org-later",
				userId: "class-teacher",
				role: "teacher",
				createdAt: new Date(2_000),
			},
		]);
		app = buildApp({
			getDb: () => db,
			corsOrigin: [ORIGIN],
			adminOrigins: [ORIGIN],
			adminEmails: ["admin@test.local"],
			getSessionUser: async (headers) =>
				SESSIONS[headers.get("x-test-user") ?? ""] ?? null,
			authHandler: () => new Response("not-found", { status: 404 }),
		});
	});

	function call(
		who: string | null,
		path: string,
		method = "GET",
		body?: unknown,
		headers: Record<string, string> = {},
	) {
		return app.request(path, {
			method,
			headers: {
				...(who ? { "x-test-user": who } : {}),
				Origin: ORIGIN,
				"Content-Type": "application/json",
				...headers,
			},
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
	}

	const setMode = (userId: string, mode: string, who = "admin") =>
		call(who, `/api/admin/teacher-ui/${userId}`, "PUT", { mode });

	async function viewerOf(who: string) {
		const res = await call(who, "/api/kernel");
		expect(res.status).toBe(200);
		return ((await res.json()) as KernelSnapshot).viewer;
	}

	it("lists the interface each teacher actually sees", async () => {
		const res = await call("admin", "/api/admin/teacher-ui");
		expect(res.status).toBe(200);
		const { teachers } = adminTeacherUiListResponseSchema.parse(
			await res.json(),
		);
		expect(teachers.map((t) => [t.userId, t.mode, t.locked])).toEqual([
			["class-teacher", "simple", true],
			["teacher-a", "classic", false],
			["teacher-b", "classic", false],
		]);
	});

	it("applies to the next snapshot of that teacher only and can be reverted", async () => {
		expect((await viewerOf("teacher-a"))?.uiMode).toBe("classic");

		expect((await setMode("teacher-a", "simple")).status).toBe(200);
		expect(await viewerOf("teacher-a")).toEqual({
			role: "teacher",
			canAccessFinance: true,
			uiMode: "simple",
			portal: "teacher",
		});
		expect((await viewerOf("teacher-b"))?.uiMode).toBe("classic");
		const [stored] = await db.select().from(schema.teacherUiMode);
		expect(stored).toMatchObject({ userId: "teacher-a", updatedBy: "admin" });

		expect((await setMode("teacher-a", "classic")).status).toBe(200);
		expect((await viewerOf("teacher-a"))?.uiMode).toBe("classic");
	});

	it("keeps class teachers on the simple UI whatever the toggle says", async () => {
		expect((await viewerOf("class-teacher"))?.uiMode).toBe("simple");
		expect((await setMode("class-teacher", "classic")).status).toBe(409);
		expect(await db.select().from(schema.teacherUiMode)).toEqual([]);
		expect((await viewerOf("class-teacher"))?.uiMode).toBe("simple");
	});

	it("turns the simple UI off for everyone in one call", async () => {
		await setMode("teacher-a", "simple");
		await setMode("teacher-b", "simple");
		const res = await call(
			"admin",
			"/api/admin/teacher-ui/disable-all",
			"POST",
			{},
		);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ disabled: 2 });
		expect((await viewerOf("teacher-a"))?.uiMode).toBe("classic");
		expect((await viewerOf("teacher-b"))?.uiMode).toBe("classic");
	});

	it("rejects guests, teachers and students on every route", async () => {
		for (const [who, status] of [
			[null, 401],
			["teacher-a", 403],
			["student", 403],
		] as const) {
			expect((await call(who, "/api/admin/teacher-ui")).status).toBe(status);
			expect(
				(
					await call(who, "/api/admin/teacher-ui/teacher-a", "PUT", {
						mode: "simple",
					})
				).status,
			).toBe(status);
			expect(
				(await call(who, "/api/admin/teacher-ui/disable-all", "POST", {}))
					.status,
			).toBe(status);
		}
		expect((await viewerOf("teacher-a"))?.uiMode).toBe("classic");
	});

	it("rejects foreign origins, unknown modes and non-teacher accounts", async () => {
		const foreign = await call(
			"admin",
			"/api/admin/teacher-ui/teacher-a",
			"PUT",
			{ mode: "simple" },
			{ Origin: "https://evil.example" },
		);
		expect(foreign.status).toBe(403);
		const foreignDisable = await call(
			"admin",
			"/api/admin/teacher-ui/disable-all",
			"POST",
			{},
			{ Origin: "https://evil.example" },
		);
		expect(foreignDisable.status).toBe(403);
		const formPost = await call(
			"admin",
			"/api/admin/teacher-ui/disable-all",
			"POST",
			{},
			{ "Content-Type": "text/plain" },
		);
		expect(formPost.status).toBe(415);
		expect((await setMode("teacher-a", "compact")).status).toBe(400);
		expect((await setMode("student", "simple")).status).toBe(404);
		expect((await setMode("missing", "simple")).status).toBe(404);
	});
});
