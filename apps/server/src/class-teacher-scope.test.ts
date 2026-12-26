import {
	classTeacherAssignment,
	membership,
} from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
	vi,
} from "vitest";
import type { Db, KernelCtx } from "./app";
import {
	buildRequest,
	IDS,
	isScopedKind,
	openRoutes,
	ownerOnlyRoutes,
} from "./class-teacher-requests.test-support";
import {
	type ScopeHarness,
	seedLeftClassContent,
	seedSharedStudent,
	setupScopeHarness,
} from "./class-teacher-scope.test-support";
import { requireRouteScope } from "./lib/access/require-route-scope";
import { ROUTE_SCOPES } from "./lib/access/route-scope-registry";
import { resolveApiCtxCookieNames } from "./lib/api-ctx-cookie";

const DENIED = { error: "forbidden", code: "CLASS_SCOPE_FORBIDDEN" };

const outOfScopeCases = openRoutes.flatMap(([key, rule]) =>
	(
		[
			["path", rule.params],
			["field", rule.fields],
		] as const
	).flatMap(([where, ids]) =>
		Object.entries(ids ?? {}).flatMap(([name, idRule]) =>
			isScopedKind(idRule)
				? Object.entries(IDS[idRule].bad).map(([reason, id]) => ({
						title: `${key} · ${where} ${name} · ${reason}`,
						request: buildRequest(key, rule, { where, name, id }),
					}))
				: [],
		),
	),
);

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
	warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
	warn.mockRestore();
});

describe("ma trận phạm vi trên ứng dụng thật", () => {
	let h: ScopeHarness;
	beforeAll(async () => {
		h = await setupScopeHarness();
		await seedSharedStudent(h);
		await seedLeftClassContent(h);
	});

	test.each(outOfScopeCases)("403: $title", async ({ request }) => {
		const res = await h.call("ct", request.path, request);
		expect(res.status).toBe(403);
		expect(await res.json()).toEqual(DENIED);
	});

	test.each(ownerOnlyRoutes)(
		"403: %s chỉ dành cho trung tâm",
		async (key, rule) => {
			const request = buildRequest(key, rule);
			const res = await h.call("ct", request.path, request);
			expect(res.status).toBe(403);
			expect(await res.json()).toEqual(DENIED);
		},
	);

	test("các vai trò khác không bị middleware chặn", async () => {
		for (const role of ["teacher", "owner"]) {
			for (const path of [
				"/api/classes/cls-b/materials",
				"/api/grading/att-b",
				"/api/materials/mat-own-b",
			]) {
				expect((await h.call(role, path)).status, `${role} ${path}`).toBe(200);
			}
		}
	});
});

describe("middleware phạm vi", () => {
	let h: ScopeHarness;
	beforeAll(async () => {
		h = await setupScopeHarness();
	});

	/** Handler giả ghi lại phạm vi và body nhận được, không ghi gì xuống DB. */
	function stubApp(userId = "u-ct", getDb: () => Db = () => h.db) {
		const app = new Hono<{ Variables: { kernelCtx: KernelCtx } }>();
		app.use("/api/*", async (c, next) => {
			c.set("kernelCtx", { orgId: "org-1", userId, role: "class_teacher" });
			return next();
		});
		app.use("/api/*", requireRouteScope({ getDb }));
		for (const key of Object.keys(ROUTE_SCOPES)) {
			const [method = "", path = ""] = key.split(" ");
			app.on(method, path, async (c) =>
				c.json({
					classIds: c.get("kernelCtx").classScope?.assignedClassIds,
					body: await c.req.text(),
				}),
			);
		}
		app.get("/api/chua-khai-bao", (c) => c.json({ ok: true }));
		return app;
	}

	function send(
		app: ReturnType<typeof stubApp>,
		request: { path: string; method: string; body?: unknown },
	) {
		return app.request(request.path, {
			method: request.method,
			...(request.body === undefined
				? {}
				: { body: JSON.stringify(request.body) }),
		});
	}

	test.each(openRoutes)(
		"cho qua khi mọi ID thuộc phạm vi: %s",
		async (key, rule) => {
			const request = buildRequest(key, rule);
			const res = await send(stubApp(), request);
			expect(res.status).toBe(200);
			expect(await res.json()).toEqual({
				classIds: ["cls-a"],
				body: request.body === undefined ? "" : JSON.stringify(request.body),
			});
		},
	);

	test("route chưa khai báo và route không tồn tại đều bị chặn", async () => {
		for (const path of ["/api/chua-khai-bao", "/api/khong-co"]) {
			const res = await stubApp().request(path);
			expect(res.status).toBe(403);
			expect(await res.json()).toEqual(DENIED);
		}
	});

	test("trường ID chưa khai báo bị chặn ở mọi độ sâu, kể cả khi rỗng", async () => {
		for (const body of [
			{ otherClassId: "cls-a" },
			{ nested: [{ deep: { otherClassId: null } }] },
			{ ids: [], id: "cls-a" },
		]) {
			const res = await send(stubApp(), {
				method: "POST",
				path: "/api/classes/cls-a/notes",
				body,
			});
			expect(res.status, JSON.stringify(body)).toBe(403);
		}
	});

	test("một phần tử sai trong mảng làm hỏng cả request", async () => {
		const res = await send(stubApp(), {
			method: "POST",
			path: "/api/classes/cls-a/assignments/bulk",
			body: { promptIds: ["prm-a"], studentIds: ["stu-a", "stu-b"] },
		});
		expect(res.status).toBe(403);
	});

	test("khoảng trắng, mã hóa URL và query lặp không lách được", async () => {
		for (const path of [
			"/api/classes/cls-b%20/materials",
			"/api/classes/%63ls-b/materials",
			"/api/dashboard/reminders?classId=cls-a&classId=cls-b",
		]) {
			expect((await stubApp().request(path)).status, path).toBe(403);
		}
	});

	test("body không khai Content-Type hay Content-Length vẫn được kiểm", async () => {
		const res = await stubApp().request("/api/reports", {
			method: "POST",
			headers: { "content-type": "text/plain" },
			body: new Blob([JSON.stringify({ studentId: "stu-b" })]).stream(),
			duplex: "half",
		} as RequestInit);
		expect(res.status).toBe(403);
	});

	test("đồng bộ buổi không nhận giáo trình gốc", async () => {
		const res = await send(stubApp(), {
			method: "POST",
			path: "/api/classes/cls-a/curriculum/sync-sessions",
			body: { mode: "preview", templateId: "syl-a" },
		});
		expect(res.status).toBe(403);
	});

	test("bộ từ mới phải gắn lớp được phân công", async () => {
		for (const body of [
			{},
			{ classId: null },
			{ decks: [{ classId: "cls-a" }] },
		]) {
			const res = await send(stubApp(), {
				method: "POST",
				path: "/api/kernel/vocab/decks",
				body,
			});
			expect(res.status, JSON.stringify(body)).toBe(403);
		}
	});

	test("body quá lớn bị từ chối trước khi tới handler", async () => {
		const res = await send(stubApp(), {
			method: "POST",
			path: "/api/classes/cls-a/notes",
			body: { notes: "x".repeat(5 * 1024 * 1024) },
		});
		expect(res.status).toBe(413);
	});

	test("lỗi DB khi đọc phân công không mở quyền", async () => {
		const res = await stubApp("u-ct", () => {
			throw new Error("db down");
		}).request("/api/classes");
		expect(res.status).toBe(500);
	});

	test("nhiều ID hơn trần tham số của D1 vẫn phân giải trong một lượt gọi", async () => {
		const batch = vi.spyOn(h.db, "batch");
		const res = await send(stubApp(), {
			method: "POST",
			path: "/api/classes/cls-a/assignments",
			body: {
				promptId: "prm-a",
				studentIds: Array.from({ length: 500 }, () => "stu-a").concat("stu-x"),
			},
		});
		expect(res.status).toBe(403);
		expect(batch).toHaveBeenCalledTimes(1);
		batch.mockRestore();
	});

	test("trường ID đặt tên khác `*Id` vẫn được phân giải khi đã khai báo", async () => {
		const key = "POST /api/classes/:id/notes";
		const rule = ROUTE_SCOPES[key];
		if (!rule) throw new Error(`thiếu ${key}`);
		const original = Object.getOwnPropertyDescriptor(ROUTE_SCOPES, key);
		Object.defineProperty(ROUTE_SCOPES, key, {
			...original,
			value: { ...rule, fields: { refs: "class" } },
		});
		try {
			const status = async (refs: string[]) =>
				(
					await send(stubApp(), {
						method: "POST",
						path: "/api/classes/cls-a/notes",
						body: { refs },
					})
				).status;
			expect(await status(["cls-a"])).toBe(200);
			expect(await status(["cls-a", "cls-b"])).toBe(403);
		} finally {
			if (original) Object.defineProperty(ROUTE_SCOPES, key, original);
		}
	});

	test("người đã rời trung tâm hoặc đổi vai trò không còn quyền nào", async () => {
		// `u-teacher` có phiên ghi class_teacher nhưng DB ghi vai trò khác, `u-la`
		// không còn dòng thành viên nào.
		await h.db.insert(classTeacherAssignment).values({
			id: "cta-stale",
			orgId: "org-1",
			classId: "cls-a",
			userId: "u-teacher",
		});
		for (const userId of ["u-teacher", "u-la"]) {
			for (const path of [
				"/api/kernel",
				"/api/materials",
				"/api/kernel/vocab-library/courses",
				"/api/classes/cls-a/materials",
			]) {
				const res = await stubApp(userId).request(path);
				expect(res.status, `${userId} ${path}`).toBe(403);
				expect(await res.json()).toEqual(DENIED);
			}
		}
	});

	test("rời trung tâm thì bản lưu tạm của phiên hết tác dụng ngay", async () => {
		const secret = "secret-chi-dung-trong-test";
		const own = await setupScopeHarness({
			apiCtxCookie: { secret, secure: false },
		});
		const names = resolveApiCtxCookieNames({ secure: false });
		const read = (apiCtx: string) =>
			own.app.request("/api/kernel", {
				headers: {
					"x-test-user": "ct",
					cookie: `${names.sessionCookieName}=phien; ${apiCtx}`,
				},
			});
		const first = await read("");
		expect(first.status).toBe(200);
		const [apiCtx = ""] = (first.headers.get("set-cookie") ?? "").split(";");
		expect(apiCtx).toContain(names.apiCtxCookieName);
		expect((await read(apiCtx)).status).toBe(200);

		await own.db.delete(membership).where(eq(membership.userId, "u-ct"));
		const stale = await read(apiCtx);
		expect(stale.status).toBe(403);
		// Trình duyệt nhận lệnh xóa bản lưu tạm để lần sau đọc lại từ DB.
		expect(stale.headers.get("set-cookie")).toContain(
			`${names.apiCtxCookieName}=;`,
		);
	});
});
