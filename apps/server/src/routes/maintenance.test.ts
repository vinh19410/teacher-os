import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { maintenanceStatusSchema } from "@teacher-os/api/maintenance-contracts";
import * as schema from "@teacher-os/db/schema/index";
import { migrateTestDb } from "@teacher-os/db/testing/migrate-test-db";
import { drizzle } from "drizzle-orm/libsql";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp, type Db, type ServerApp } from "../app";
import type { SessionUser } from "../session";

const ORIGIN = "http://localhost:8001";
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../../packages/db/src/migrations", import.meta.url).href,
);
const HOURS = {
	startsAt: "2026-12-30T15:00:00.000Z",
	endsAt: "2026-12-30T17:00:00.000Z",
};
const LATER = { ...HOURS, endsAt: "2026-12-30T19:00:00.000Z" };
const PATH = "/api/admin/maintenance";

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
	teacher: sessionOf("teacher", "teacher"),
	student: sessionOf("student", "student"),
	testerTeacher: sessionOf("tester-teacher", "teacher"),
	testerStudent: sessionOf("tester-student", "student"),
	testerUnverified: {
		...sessionOf("tester-unverified", "teacher"),
		emailVerified: false,
	},
};
const TESTERS = [
	" Tester-Teacher@Test.local ",
	"tester-student@test.local",
	"tester-unverified@test.local",
];

describe("LMS maintenance", () => {
	let db: Db;
	let app: ServerApp;
	let nowMs: number;

	const getSessionUser = vi.fn(
		async (headers: Headers): Promise<SessionUser | null> =>
			SESSIONS[headers.get("x-test-user") ?? ""] ?? null,
	);

	const appOn = (getDb: () => Db, maintenanceTesterEmails?: string[]) =>
		buildApp({
			getDb,
			corsOrigin: [ORIGIN],
			adminOrigins: [ORIGIN],
			adminEmails: ["admin@test.local"],
			maintenanceTesterEmails,
			getSessionUser,
			authHandler: () => new Response("auth", { status: 200 }),
			now: () => new Date(nowMs),
		});

	beforeEach(async () => {
		nowMs = Date.parse("2026-12-30T14:00:00.000Z");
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
		app = appOn(() => db);
		getSessionUser.mockClear();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	function call(
		who: string | null,
		path: string,
		method = "GET",
		body?: unknown,
		target = app,
	) {
		return target.request(path, {
			method,
			headers: {
				...(who ? { "x-test-user": who, Cookie: "session=test" } : {}),
				Origin: ORIGIN,
				"Content-Type": "application/json",
			},
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
	}

	const turnOn = () => call("admin", PATH, "PUT", HOURS);
	const turnOff = () => call("admin", `${PATH}/disable`, "POST", {});

	async function status(target = app) {
		const res = await call(
			null,
			"/public/maintenance",
			"GET",
			undefined,
			target,
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toBe("no-store");
		return maintenanceStatusSchema.parse(await res.json());
	}

	it("is off until a super admin turns it on, and off again after they turn it off", async () => {
		const off = { enabled: false, startsAt: null, endsAt: null };
		expect(await status()).toEqual(off);
		expect((await call("teacher", "/api/kernel")).status).toBe(200);

		expect((await turnOn()).status).toBe(200);
		expect(await status()).toEqual({ enabled: true, ...HOURS });
		expect((await call("teacher", "/api/kernel")).status).toBe(503);

		expect((await turnOff()).status).toBe(200);
		expect(await status()).toEqual(off);
		expect((await call("teacher", "/api/kernel")).status).toBe(200);
	});

	it("only lets a super admin change it, from the console, with valid hours", async () => {
		for (const [path, method] of [
			[PATH, "GET"],
			[PATH, "PUT"],
			[PATH, "PATCH"],
			[`${PATH}/disable`, "POST"],
		] as const) {
			const body = method === "GET" ? undefined : HOURS;
			expect((await call(null, path, method, body)).status).toBe(401);
			expect((await call("teacher", path, method, body)).status).toBe(403);
			expect((await call("student", path, method, body)).status).toBe(403);
		}
		const foreign = await app.request(PATH, {
			method: "PUT",
			headers: {
				"x-test-user": "admin",
				Origin: "https://evil.example",
				"Content-Type": "application/json",
			},
			body: JSON.stringify(HOURS),
		});
		expect(foreign.status).toBe(403);
		for (const bad of [
			{},
			{ startsAt: HOURS.startsAt },
			{ startsAt: HOURS.endsAt, endsAt: HOURS.startsAt },
		]) {
			expect((await call("admin", PATH, "PUT", bad)).status).toBe(400);
		}
		expect((await status()).enabled).toBe(false);
	});

	it("changes the hours while on, and never turns maintenance back on that way", async () => {
		await turnOn();
		expect((await call("admin", PATH, "PATCH", LATER)).status).toBe(200);
		expect(await status()).toEqual({ enabled: true, ...LATER });

		await turnOff();
		expect((await call("admin", PATH, "PATCH", HOURS)).status).toBe(409);
		expect((await status()).enabled).toBe(false);
		const saved = await call("admin", PATH);
		expect(await saved.json()).toMatchObject({
			maintenance: { enabled: false, ...LATER },
		});
	});

	it("blocks the teacher, student, invitation and MCP endpoints", async () => {
		await turnOn();
		for (const [path, method] of [
			["/api/kernel", "GET"],
			["/api/classes", "POST"],
			["/api/student/overview", "GET"],
			["/api/staff-invitations/lookup", "POST"],
			["/mcp", "POST"],
			["/mcp/", "POST"],
		] as const) {
			const res = await call(
				null,
				path,
				method,
				method === "POST" ? {} : undefined,
			);
			expect(res.status, path).toBe(503);
			expect(res.headers.get("cache-control"), path).toBe("no-store");
			expect(await res.json()).toMatchObject({ code: "MAINTENANCE", ...HOURS });
		}
	});

	it("keeps sign-in, the console, webhooks, public pages and probes open", async () => {
		await turnOn();
		expect((await call(null, "/api/auth/get-session")).status).toBe(200);
		expect((await call("admin", "/api/admin/me")).status).toBe(200);
		expect((await call("admin", PATH)).status).toBe(200);
		expect((await call(null, "/readyz")).status).toBe(200);
		for (const [path, method] of [
			["/webhooks/sepay", "POST"],
			["/public/pay/unknown", "GET"],
			["/public/placement-test", "GET"],
		] as const) {
			const res = await call(
				null,
				path,
				method,
				method === "POST" ? {} : undefined,
			);
			expect(await res.text(), path).not.toContain("MAINTENANCE");
		}
		// Chỉ đúng đoạn đường dẫn được miễn, không phải mọi tên bắt đầu giống vậy.
		expect((await call(null, "/api/administrator")).status).toBe(503);
	});

	it("lets the browser read the refusal", async () => {
		await turnOn();
		const refused = await call("teacher", "/api/kernel");
		expect(refused.headers.get("access-control-allow-origin")).toBe(ORIGIN);
		expect(refused.headers.get("access-control-allow-credentials")).toBe(
			"true",
		);
		const preflight = await app.request("/api/kernel", {
			method: "OPTIONS",
			headers: { Origin: ORIGIN, "Access-Control-Request-Method": "PUT" },
		});
		expect(preflight.status).toBe(204);
	});

	it("blocks writes at once and reads within five seconds on another instance", async () => {
		const other = appOn(() => db);
		const kernel = () =>
			call("teacher", "/api/kernel", "GET", undefined, other);
		expect((await kernel()).status).toBe(200);
		await turnOn();
		expect((await kernel()).status).toBe(200);
		expect(
			(await call("teacher", "/api/classes", "POST", {}, other)).status,
		).toBe(503);
		// Bản nhớ tạm còn nói đang bật, nhưng tắt xong là vào được ngay.
		expect((await kernel()).status).toBe(503);
		await turnOff();
		expect((await kernel()).status).toBe(200);
		await turnOn();

		const third = appOn(() => db);
		await turnOff();
		expect((await status(third)).enabled).toBe(false);
		await turnOn();
		nowMs += 5_000;
		expect((await status(third)).enabled).toBe(true);
	});

	it("stays open when the setting cannot be read, without asking again for each request", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const getDb = vi.fn((): Db => {
			throw new Error("D1 down");
		});
		const broken = appOn(getDb);
		// Không có phiên nên ngoài cấu hình bảo trì không có gì đọc cơ sở dữ liệu.
		const read = () => call(null, "/api/kernel", "GET", undefined, broken);
		expect((await read()).status).toBe(401);
		expect((await read()).status).toBe(401);
		expect(getDb).toHaveBeenCalledTimes(1);
	});

	it("keeps the last known state when a later read fails", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		let down = false;
		const flaky = appOn(() => {
			if (down) throw new Error("D1 down");
			return db;
		});
		await turnOn();
		expect((await status(flaky)).enabled).toBe(true);
		down = true;
		nowMs += 60_000;
		expect((await status(flaky)).enabled).toBe(true);
	});

	describe("tester accounts", () => {
		let trial: ServerApp;

		beforeEach(() => {
			trial = appOn(() => db, TESTERS);
		});

		const on = (who: string | null, path: string, method = "GET") =>
			call(who, path, method, method === "GET" ? undefined : {}, trial);
		const publicStatus = async (who: string | null, target = trial) => {
			const res = await call(
				who,
				"/public/maintenance",
				"GET",
				undefined,
				target,
			);
			expect(res.status).toBe(200);
			expect(res.headers.get("cache-control")).toBe("no-store");
			return res.json();
		};
		const expectPlainRefusal = async (res: Response) => {
			expect(res.status).toBe(503);
			expect(await res.json()).toEqual({
				error: "Hệ thống đang bảo trì.",
				code: "MAINTENANCE",
				...HOURS,
			});
		};

		it("lets a listed teacher and a listed student read", async () => {
			await turnOn();
			expect((await on("testerTeacher", "/api/kernel")).status).toBe(200);
			expect((await on("testerStudent", "/api/student/overview")).status).toBe(
				200,
			);
		});

		it("refuses their writes and says the account is read-only", async () => {
			await turnOn();
			for (const [who, path, method] of [
				["testerTeacher", "/api/classes", "POST"],
				["testerTeacher", "/api/classes/any", "PATCH"],
				["testerTeacher", "/api/classes/any", "DELETE"],
				["testerStudent", "/api/student/feedback", "PUT"],
				["testerStudent", "/api/staff-invitations/accept", "POST"],
			] as const) {
				const res = await on(who, path, method);
				expect(res.status, path).toBe(503);
				expect(res.headers.get("cache-control"), path).toBe("no-store");
				expect(await res.json(), path).toMatchObject({
					code: "MAINTENANCE",
					readOnly: true,
					...HOURS,
				});
			}
		});

		it("never opens the MCP endpoint", async () => {
			await turnOn();
			for (const method of ["GET", "POST"]) {
				await expectPlainRefusal(await on("testerTeacher", "/mcp", method));
			}
			expect(getSessionUser).toHaveBeenCalledTimes(1);
		});

		it("still blocks everyone else", async () => {
			await turnOn();
			for (const who of ["teacher", "student", "testerUnverified", null]) {
				await expectPlainRefusal(await on(who, "/api/kernel"));
				await expectPlainRefusal(await on(who, "/api/classes", "POST"));
			}
		});

		it("blocks everyone and looks up no session when the list is empty", async () => {
			await turnOn();
			getSessionUser.mockClear();
			for (const emails of [undefined, [], ["", "  "]]) {
				trial = appOn(() => db, emails);
				await expectPlainRefusal(await on("testerTeacher", "/api/kernel"));
				expect(await publicStatus("testerTeacher")).toEqual({
					enabled: true,
					...HOURS,
				});
			}
			expect(getSessionUser).not.toHaveBeenCalled();
		});

		it("treats a failed session lookup as not a tester", async () => {
			const logged = vi.spyOn(console, "error").mockImplementation(() => {});
			await turnOn();
			getSessionUser.mockRejectedValueOnce(new Error("tester@test.local"));
			await expectPlainRefusal(await on("testerTeacher", "/api/kernel"));
			getSessionUser.mockRejectedValueOnce(new Error("tester@test.local"));
			expect(await publicStatus("testerTeacher")).toEqual({
				enabled: true,
				...HOURS,
			});
			expect(JSON.stringify(logged.mock.calls)).not.toContain("@");
		});

		it("looks up a session only while maintenance is on and a cookie was sent", async () => {
			expect(await publicStatus("testerTeacher")).toEqual({
				enabled: false,
				startsAt: null,
				endsAt: null,
			});
			expect(getSessionUser).not.toHaveBeenCalled();

			await turnOn();
			nowMs += 5_000;
			getSessionUser.mockClear();
			await expectPlainRefusal(await on(null, "/api/kernel"));
			expect(await publicStatus(null)).toMatchObject({ enabled: true });
			expect(getSessionUser).not.toHaveBeenCalled();
		});

		it("tells only a tester's app to stay open, and lets it send the cookie", async () => {
			await turnOn();
			for (const who of ["testerTeacher", "testerStudent"]) {
				expect(await publicStatus(who)).toEqual({
					enabled: false,
					startsAt: null,
					endsAt: null,
					readOnly: true,
				});
			}
			for (const who of ["teacher", "testerUnverified", null]) {
				expect(await publicStatus(who)).toEqual({ enabled: true, ...HOURS });
			}
			const res = await on("testerTeacher", "/public/maintenance");
			expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
			expect(res.headers.get("access-control-allow-credentials")).toBe("true");
		});
	});
});
