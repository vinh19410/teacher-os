import {
	ACCOUNT_ERROR_CODES,
	type KernelSnapshot,
} from "@teacher-os/api/contracts";
import * as schema from "@teacher-os/db/schema/index";
import { getTableName, sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import { inspectRoutes } from "hono/dev";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
	type CenterHarness,
	createCenterHarness,
} from "./lib/center-test-fixtures";
import { createMcpToken, verifyMcpBearerToken } from "./lib/mcp/token-service";
import { SCHEMA_TABLES } from "./lib/schema-tables";

const LEGACY = "legacy@example.com";
let h: CenterHarness;

beforeEach(async () => {
	h = await createCenterHarness({ teacherEmails: [LEGACY] });
});
afterEach(() => h.close());

async function gate(who: string, cookie?: string) {
	const res = await h.request(who, "/api/kernel", { cookie });
	const body = (await res.clone().json()) as { code?: string };
	return { res, result: res.status === 200 ? "ok" : body.code };
}

const orgCount = async () =>
	(await h.db.select().from(schema.organization)).length;

/** Số lượt đọc `membership` của một request. */
async function membershipReads(run: () => Promise<unknown>): Promise<number> {
	const execute = vi.spyOn(h.client, "execute");
	const batch = vi.spyOn(h.client, "batch");
	try {
		await run();
		return execute.mock.calls.filter((call) =>
			JSON.stringify(call[0]).includes(
				'from \\"membership\\" left join \\"center\\"',
			),
		).length;
	} finally {
		execute.mockRestore();
		batch.mockRestore();
	}
}

describe("entry to the teacher app", () => {
	test("owner and class teacher of an active center get in, with and without the cached context", async () => {
		await h.addCenter("center-a");
		for (const role of ["owner", "class_teacher"]) {
			await h.addUser(role);
			await h.addMember(role, "center-a", role);
			const first = await gate(role);
			expect(first.result).toBe("ok");
			const cached = h.apiCtxFrom(first.res);
			expect(cached?.length).toBeGreaterThan(50);
			const reads = await membershipReads(async () => {
				const second = await gate(role, cached ?? "");
				expect(second.result).toBe("ok");
				expect(((await second.res.json()) as KernelSnapshot).viewer?.role).toBe(
					role,
				);
			});
			expect(reads).toBe(0);
		}
	});

	test("refuses other roles in a center, inactive centers and ordinary organizations", async () => {
		await h.addCenter("center-a");
		await h.addCenter("center-off", { status: "inactive" });
		await h.addOrg("plain");
		for (const [id, orgId, role] of [
			["t1", "center-a", "teacher"],
			["t2", "center-a", "admin"],
			["t3", "center-a", "ta"],
			["t4", "center-off", "owner"],
			["t5", "center-off", "class_teacher"],
			["t6", "plain", "owner"],
			["t7", "plain", "class_teacher"],
		] as const) {
			await h.addUser(id);
			await h.addMember(id, orgId, role);
			expect([id, (await gate(id)).result]).toEqual([
				id,
				ACCOUNT_ERROR_CODES.TEACHER_NOT_ALLOWED,
			]);
		}
	});

	test("refuses a center owner whose email is not verified", async () => {
		await h.addCenter("center-a");
		await h.addUser("own", { emailVerified: false });
		await h.addMember("own", "center-a", "owner");
		expect((await gate("own")).result).toBe(
			ACCOUNT_ERROR_CODES.TEACHER_EMAIL_UNVERIFIED,
		);
	});

	test("student and admin accounts stay out even with a center membership", async () => {
		await h.addCenter("center-a");
		await h.addUser("pupil", { role: "student" });
		await h.addMember("pupil", "center-a", "owner");
		await h.addUser("boss", { role: "admin" });
		await h.addMember("boss", "center-a", "owner");
		expect((await gate("pupil")).result).toBe(
			ACCOUNT_ERROR_CODES.STUDENT_ON_TEACHER_APP,
		);
		expect((await gate("boss")).result).toBe(
			ACCOUNT_ERROR_CODES.ADMIN_ON_TEACHER_APP,
		);
	});

	test("the only organization that counts is the earliest one", async () => {
		await h.addOrg("plain");
		await h.addCenter("center-a");
		await h.addUser("own");
		await h.addMember("own", "plain", "teacher", new Date(1));
		await h.addMember("own", "center-a", "owner", new Date(2));
		expect((await gate("own")).result).toBe(
			ACCOUNT_ERROR_CODES.TEACHER_NOT_ALLOWED,
		);
	});

	test("a configured teacher keeps the same access at the same cost", async () => {
		await h.addUser("legacy");
		await h.addOrg("own");
		await h.addMember("legacy", "own", "teacher");
		let cached: string | null = null;
		expect(
			await membershipReads(async () => {
				const first = await gate("legacy");
				expect(first.result).toBe("ok");
				cached = h.apiCtxFrom(first.res);
			}),
		).toBe(1);
		expect(
			await membershipReads(async () => {
				expect((await gate("legacy", cached ?? "")).result).toBe("ok");
			}),
		).toBe(0);
	});

	test("a configured teacher without an organization still gets one", async () => {
		await h.addUser("legacy");
		expect((await gate("legacy")).result).toBe("ok");
		expect(await h.db.select().from(schema.membership)).toMatchObject([
			{ userId: "legacy", role: "teacher" },
		]);
	});
});

describe("no organization is created for", () => {
	beforeEach(async () => {
		await h.addCenter("center-a");
		await h.addUser("legacy");
	});

	test.each([
		["a pending invitation", {}],
		["an expired invitation", { expiresAt: new Date(1) }],
		["an accepted invitation", { status: "accepted" }],
	] as const)("someone with %s", async (_label, options) => {
		await h.invite(LEGACY, "center-a", options);
		const before = await orgCount();
		expect((await gate("legacy")).result).toBe(
			ACCOUNT_ERROR_CODES.STAFF_INVITATION_PENDING,
		);
		expect(await orgCount()).toBe(before);
		expect(await h.db.select().from(schema.membership)).toEqual([]);
	});

	test("someone who was ever suspended", async () => {
		await h.db.insert(schema.membershipSuspension).values({
			id: "sus",
			membershipId: "gone",
			userId: "legacy",
			orgId: "center-a",
			role: "owner",
			memberCreatedAt: new Date(1),
			holdingOrgId: "gone",
			suspendedAt: new Date(1),
			restoredAt: new Date(2),
		});
		const before = await orgCount();
		expect((await gate("legacy")).result).toBe(
			ACCOUNT_ERROR_CODES.MEMBERSHIP_SUSPENDED,
		);
		expect(await orgCount()).toBe(before);
	});

	test("but a revoked invitation no longer blocks", async () => {
		await h.invite(LEGACY, "center-a", { status: "revoked" });
		expect((await gate("legacy")).result).toBe("ok");
	});
});

describe("isolation between two centers", () => {
	const SECRET = "BÍ MẬT CỦA B";

	async function seedCenter(orgId: string, key: string, label: string) {
		await h.addCenter(orgId);
		await h.db
			.insert(schema.classTable)
			.values({ id: `class-${key}`, orgId, name: `Lớp ${label}` });
		await h.db
			.insert(schema.student)
			.values({ id: `student-${key}`, orgId, name: `Học viên ${label}` });
		await h.db.insert(schema.enrollment).values({
			id: `enrollment-${key}`,
			orgId,
			classId: `class-${key}`,
			studentId: `student-${key}`,
		});
		await h.db.insert(schema.lesson).values({
			id: `lesson-${key}`,
			orgId,
			classId: `class-${key}`,
			enrollmentId: `enrollment-${key}`,
			day: 1,
			time: "19:00",
			dur: 90,
			date: "2026-06-01",
			topic: label,
		});
	}

	/** Mọi dòng của một org ở mọi bảng có cột `org_id`. */
	async function dump(orgId: string): Promise<string> {
		const rows: unknown[] = [];
		for (const table of SCHEMA_TABLES) {
			if (!getTableConfig(table).columns.some((c) => c.name === "org_id")) {
				continue;
			}
			rows.push([
				getTableName(table),
				await h.db.all(
					sql`SELECT * FROM ${table} WHERE org_id = ${orgId} ORDER BY 1`,
				),
			]);
		}
		return JSON.stringify(rows);
	}

	test("no teacher route lets the owner of one center see or change the other", async () => {
		const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
		await seedCenter("center-a", "a", "của A");
		await seedCenter("center-b", "b", SECRET);
		await h.addUser("own");
		await h.addMember("own", "center-a", "owner");
		const text = await (await gate("own")).res.text();
		expect(text).toContain("Lớp của A");
		const before = await dump("center-b");
		expect(before).toContain(SECRET);

		const routes = inspectRoutes(h.app).filter(
			(route) =>
				!route.isMiddleware &&
				route.path.startsWith("/api/") &&
				!/^\/api\/(auth|student|admin|staff-invitations)(\/|$)/.test(
					route.path,
				),
		);
		expect(routes.length).toBeGreaterThan(150);
		const crashed = new Set<string>();
		for (const route of routes) {
			for (const id of ["class-b", "student-b", "enrollment-b", "lesson-b"]) {
				const path = route.path
					.replace(/:date\b(\{[^}]*\})?/g, "2026-06-01")
					.replace(/:\w+(\{[^}]*\})?/g, id);
				if (path === route.path && id !== "class-b") continue;
				const query =
					"?classId=class-b&studentId=student-b&enrollmentId=enrollment-b";
				const res = await h.request("own", `${path}${query}`, {
					method: route.method,
					...(route.method === "GET"
						? {}
						: {
								body: {
									name: "Đổi",
									status: "paused",
									classId: "class-b",
									classIds: ["class-b"],
									studentId: "student-b",
									studentIds: ["student-b"],
									enrollmentId: "enrollment-b",
								},
							}),
				});
				if (res.status === 500) crashed.add(`${route.method} ${route.path}`);
				expect(`${route.method} ${path}: ${await res.text()}`).not.toContain(
					SECRET,
				);
			}
		}
		expect(await dump("center-b")).toBe(before);
		// Trung tâm mới tinh trên driver D1 thật: không route nào được sập.
		expect([...crashed]).toEqual([]);
		quiet.mockRestore();
	}, 60_000);

	test("a write that works in the own center is refused for the other one", async () => {
		await seedCenter("center-a", "a", "của A");
		await seedCenter("center-b", "b", SECRET);
		await h.addUser("own");
		await h.addMember("own", "center-a", "owner");
		const before = await dump("center-b");
		const writes: [string, string, (key: string) => unknown][] = [
			["POST", "/api/classes/class-?/notes", () => ({ notes: "Đổi" })],
			[
				"PATCH",
				"/api/classes/class-?",
				() => ({ name: "Đổi", type: "communication", mode: "Online" }),
			],
			["POST", "/api/classes/class-?/status", () => ({ status: "paused" })],
			["POST", "/api/classes/class-?/status", () => ({ status: "active" })],
			["POST", "/api/lessons/lesson-?/cancel", () => ({})],
			[
				"POST",
				"/api/invoices",
				(key) => ({
					enrollmentId: `enrollment-${key}`,
					amount: 1000,
					due: "2026-07-01",
				}),
			],
			["DELETE", "/api/enrollments/enrollment-?", () => undefined],
		];
		for (const [method, path, body] of writes) {
			const send = (key: string) =>
				h.request("own", path.replace("?", key), { method, body: body(key) });
			// Thử trung tâm kia trước; sau đó chính lệnh này phải chạy được ở nhà.
			const other = await send("b");
			const own = await send("a");
			expect([method, path, other.status, own.ok]).toEqual([
				method,
				path,
				404,
				true,
			]);
			expect(await dump("center-b")).toBe(before);
		}
	});
});

describe("MCP access", () => {
	test("follows the same gate for a center owner", async () => {
		await h.addCenter("center-a");
		await h.addUser("own");
		await h.addMember("own", "center-a", "owner");
		const created = await createMcpToken(
			h.db,
			{ orgId: "center-a", userId: "own" },
			{ name: "pat", expiresInDays: 30 },
		);
		if (!created.ok) throw new Error(created.error);
		const check = () =>
			verifyMcpBearerToken(h.db, created.rawToken, { teacherEmails: [LEGACY] });
		expect(await check()).toMatchObject({ ok: true });

		await h.db.update(schema.membership).set({ role: "class_teacher" });
		expect(await check()).toMatchObject({ error: "forbidden_membership" });
		await h.db.update(schema.membership).set({ role: "teacher" });
		expect(await check()).toMatchObject({ error: "forbidden_teacher" });
		await h.db.update(schema.membership).set({ role: "owner" });
		await h.db.update(schema.user).set({ emailVerified: false });
		expect(await check()).toMatchObject({ error: "forbidden_teacher" });
		await h.db.update(schema.user).set({ emailVerified: true });
		await h.db.update(schema.center).set({ status: "inactive" });
		expect(await check()).toMatchObject({ error: "forbidden_teacher" });
	});
});
