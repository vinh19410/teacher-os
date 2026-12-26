import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app";
import { ROUTE_SCOPES } from "./route-scope-registry";
import {
	RouteIdScanner,
	type ScannedRoute,
} from "./scan-route-id-fields.test-support";

const SERVER_SRC = resolve(import.meta.dirname, "../..");
const API_SRC = resolve(SERVER_SRC, "../../../packages/api/src");
const APP_FILE = resolve(SERVER_SRC, "app.ts");
const PACKAGE_ROOTS = new Map([["@teacher-os/api", API_SRC]]);
const SCAN_TIMEOUT_MS = 120_000;

/** Ba nhánh không bao giờ có `kernelCtx`: chúng tự gắn guard riêng. */
const OTHER_PORTALS = ["/api/auth/", "/api/student/", "/api/admin/"];

function isTeacherSide(path: string): boolean {
	return (
		path.startsWith("/api/") &&
		!OTHER_PORTALS.some((prefix) => `${path}/`.startsWith(prefix))
	);
}

function realTeacherRoutes(): string[] {
	const app = buildApp({
		getDb: () => {
			throw new Error("liệt kê route không được chạm DB");
		},
		corsOrigin: "http://localhost:8001",
		getSessionUser: async () => null,
		authHandler: () => new Response(null),
	});
	const keys = app.routes
		.filter((route) => route.method !== "ALL" && isTeacherSide(route.path))
		.map((route) => `${route.method} ${route.path}`);
	return [...new Set(keys)].sort();
}

function scanTeacherRoutes(
	overrides?: ReadonlyMap<string, string>,
): ScannedRoute[] {
	const routes = new RouteIdScanner(PACKAGE_ROOTS, overrides).scan(
		APP_FILE,
		"buildApp",
	);
	return [...routes.values()].filter((route) =>
		isTeacherSide(route.key.slice(route.key.indexOf(" ") + 1)),
	);
}

/** Trường ID mà một route nhận nhưng chưa khai báo cách phân giải. */
function undeclaredFields(routes: readonly ScannedRoute[]): string[] {
	return routes.flatMap(({ key, fields }) => {
		const rule = ROUTE_SCOPES[key];
		if (rule?.scope === "owner-only") return [];
		return [...fields]
			.filter((field) => !Object.hasOwn(rule?.fields ?? {}, field))
			.map((field) => `${key} → ${field}`);
	});
}

function overrideFile(
	path: string,
	from: string,
	to: string,
): ReadonlyMap<string, string> {
	const source = readFileSync(path, "utf8");
	expect(source).toContain(from);
	return new Map([[path, source.replace(from, to)]]);
}

describe("mọi route phía giáo viên phải khai báo phạm vi", () => {
	test("route thật của Hono khớp đúng với danh sách khai báo", () => {
		const real = realTeacherRoutes();
		expect(real.length).toBeGreaterThan(200);
		expect(Object.keys(ROUTE_SCOPES).sort()).toEqual(real);
	});

	test("mọi tham số path của route mở cho giáo viên đứng lớp đều có quy tắc", () => {
		const missing = Object.entries(ROUTE_SCOPES).flatMap(([key, rule]) => {
			if (rule.scope === "owner-only") return [];
			return [...key.matchAll(/:(\w+)/g)]
				.map((match) => match[1] ?? "")
				.filter((name) => !Object.hasOwn(rule.params ?? {}, name))
				.map((name) => `${key} → ${name}`);
		});
		expect(missing).toEqual([]);
	});
});

describe("mọi trường ID trong body và query phải khai báo cách phân giải", () => {
	let scanned: ScannedRoute[] = [];
	beforeAll(() => {
		scanned = scanTeacherRoutes();
	}, SCAN_TIMEOUT_MS);

	test("bộ quét mã nguồn nhìn thấy đúng các route thật", () => {
		expect(scanned.map((route) => route.key).sort()).toEqual(
			realTeacherRoutes(),
		);
	});

	test("không có trường ID nào chưa khai báo", () => {
		expect(undeclaredFields(scanned)).toEqual([]);
	});

	test(
		"thêm trường ID vào schema dùng chung thì test canh phải phát hiện",
		() => {
			const overrides = overrideFile(
				resolve(API_SRC, "contracts.ts"),
				"export const syncClassSessionsSchema = z\n\t.object({",
				"export const syncClassSessionsSchema = z\n\t.object({\n\t\totherClassId: z.string(),",
			);
			expect(undeclaredFields(scanTeacherRoutes(overrides))).toEqual([
				"POST /api/classes/:id/curriculum/sync-sessions → otherClassId",
			]);
		},
		SCAN_TIMEOUT_MS,
	);

	test(
		"đọc thêm một query ID thì test canh phải phát hiện",
		() => {
			const overrides = overrideFile(
				resolve(SERVER_SRC, "routes/study-pack.ts"),
				'routes.get("/study-packs", async (c) => {',
				'routes.get("/study-packs", async (c) => {\n\t\tvoid c.req.query("ownerId");',
			);
			expect(undeclaredFields(scanTeacherRoutes(overrides))).toEqual([
				"GET /api/study-packs → ownerId",
			]);
		},
		SCAN_TIMEOUT_MS,
	);

	test(
		"thêm route mới mà quên khai báo thì bộ quét liệt kê được route đó",
		() => {
			const overrides = overrideFile(
				resolve(SERVER_SRC, "routes/study-pack.ts"),
				'routes.get("/study-packs", async (c) => {',
				'routes.get("/study-packs/export", async (c) => c.json({}));\n\troutes.get("/study-packs", async (c) => {',
			);
			const undeclared = scanTeacherRoutes(overrides)
				.map((route) => route.key)
				.filter((key) => !Object.hasOwn(ROUTE_SCOPES, key));
			expect(undeclared).toEqual(["GET /api/study-packs/export"]);
		},
		SCAN_TIMEOUT_MS,
	);
});
