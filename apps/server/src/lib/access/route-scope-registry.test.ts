import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Hono } from "hono";
import { inspectRoutes } from "hono/dev";
import { beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../app";
import { ID_FIELD_PATTERN } from "./collect-route-ids";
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

/**
 * Trường kiểu chuỗi đã được đọc lại từng trường: chữ tự do, nhãn, ngày giờ, cờ
 * hoặc tham số phân trang, không trỏ tới dữ liệu nào. Chỉ thêm tên vào đây sau khi
 * chắc chắn handler không dùng giá trị để tra dữ liệu; nếu có tra, khai báo trường
 * trong `fields` của route.
 */
const REVIEWED_NON_ID_FIELDS: ReadonlySet<string> = new Set([
	"activeOnly",
	"alts",
	"answer",
	"answerSet",
	"audioName",
	"audioUrl",
	"autoAnalyze",
	"category",
	"coherence",
	"correction",
	"cuePoints",
	"cueTopic",
	"currentGap",
	"date",
	"description",
	"download",
	"due",
	"dueTime",
	"endMs",
	"example",
	"existingFeedback",
	"explanation",
	"feedback",
	"fluency",
	"grammar",
	"imageUrl",
	"includeAuto",
	"includeRefs",
	"intro",
	"ipa",
	"lang",
	"length",
	"level",
	"lexical",
	"limit",
	"mediaV",
	"mode",
	"moveDate",
	"note",
	"notes",
	"objectives",
	"offset",
	"optionBank",
	"opts",
	"pageEnd",
	"pageStart",
	"part",
	"passage",
	"period",
	"pos",
	"pronunciation",
	"q",
	"quote",
	"recordingUrl",
	"releaseTime",
	"samplePhrase",
	"scores",
	"sessionDate",
	"skill",
	"sortBy",
	"sourceTitle",
	"startDate",
	"startMs",
	"stem",
	"studyPacks",
	"syncHash",
	"synonyms",
	"targetQuote",
	"teacherFeedback",
	"testGroup",
	"time",
	"title",
	"topic",
	"transcript",
	"translation",
	"type",
	"url",
	"v",
	"wordBank",
	"zoom",
]);

/**
 * Tên trùng với tên một loại dữ liệu nên dễ bị dùng lại để chứa ID: chỉ được xác
 * nhận ở đúng các route này.
 */
const REVIEWED_NON_ID_FIELDS_BY_ROUTE: Readonly<
	Record<string, readonly string[]>
> = {
	// Tài liệu của bài học giáo trình, dạng chữ tự do.
	materials: [
		"POST /api/classes/:id/curriculum/modules/:mid/lessons",
		"POST /api/classes/:id/curriculum/modules/:mid/lessons/:lid",
		"POST /api/syllabus-templates/:id/replace-content",
		"POST /api/syllabus-templates/:id/modules/:mid/lessons",
		"POST /api/syllabus-templates/:id/modules/:mid/lessons/:lid",
	],
	// Tên của bản sao.
	name: ["POST /api/syllabus-templates/:id/duplicate"],
	// Nội dung đề và câu hỏi ví dụ.
	prompt: [
		"POST /api/assignments/prompts",
		"PATCH /api/assignments/prompts/:id",
	],
	question: ["POST /api/assignments/prompts"],
	// Tên khóa gợi ý, đưa vào lời nhắc cho AI.
	recommendedCourse: [
		"POST /api/students/:id/placement-submission/suggest-comment",
	],
	// Lời gợi ý của phần phân tích bài nói.
	suggestion: ["PATCH /api/grading/:attemptId/speaking-analysis"],
	// `task1`, `task2` của bài kiểm tra đầu vào.
	task: [
		"POST /api/students/:id/placement-submission/suggest-comment",
		"PATCH /api/students/:id/placement-submission/draft",
		"PATCH /api/students/:id/placement-submission",
	],
	// Từ vựng và cặp diễn đạt lại.
	word: [
		"POST /api/kernel/vocab/decks/import-csv",
		"POST /api/kernel/vocab/decks/:deckId/words/import",
		"POST /api/kernel/vocab/words/upsert",
	],
	target: [
		"POST /api/kernel/vocab/decks/import-csv",
		"POST /api/kernel/vocab/decks/:deckId/words/import",
		"POST /api/kernel/vocab/words/upsert",
	],
	// Xuất xứ của đề, vế gốc của cặp diễn đạt lại, loại audio nhận xét.
	source: [
		"POST /api/assignments/prompts",
		"PATCH /api/assignments/prompts/:id",
		"GET /api/grading/:attemptId/feedback-audio",
		"POST /api/kernel/vocab/decks/import-csv",
		"POST /api/kernel/vocab/decks/:deckId/words/import",
		"POST /api/kernel/vocab/words/upsert",
	],
	// Loại tài liệu: link, file hoặc văn bản.
	kind: ["GET /api/materials"],
	// Thứ tự cột và nhãn nhóm câu hỏi trong nội dung đề.
	index: [
		"POST /api/assignments/prompts",
		"PATCH /api/assignments/prompts/:id",
	],
	label: [
		"POST /api/assignments/prompts",
		"PATCH /api/assignments/prompts/:id",
	],
	// Nội dung báo cáo gửi phụ huynh.
	content: ["POST /api/reports"],
	// Tên bộ sưu tập, chữ tự do.
	collection: [
		"POST /api/assignments/tests",
		"PATCH /api/assignments/tests/:id",
	],
	// Một trong vài giá trị cố định.
	scope: [
		"DELETE /api/grading/:attemptId/feedback-audio",
		"GET /api/kernel/vocab/progress/overview",
	],
};

/** Các nhánh không bao giờ có `kernelCtx`: chúng tự gắn guard riêng. */
const OTHER_PORTALS = [
	"/api/auth/",
	"/api/student/",
	"/api/admin/",
	"/api/staff-invitations/",
];

function isTeacherSide(path: string): boolean {
	return (
		path.startsWith("/api/") &&
		!OTHER_PORTALS.some((prefix) => `${path}/`.startsWith(prefix))
	);
}

function routeKeys(app: Pick<Hono, "routes">): string[] {
	// Middleware cũng đăng ký với method `ALL`; `.all()` thật thì phải khai báo.
	const keys = inspectRoutes(app as Hono)
		.filter((route) => !route.isMiddleware && isTeacherSide(route.path))
		.map((route) => `${route.method} ${route.path}`);
	return [...new Set(keys)].sort();
}

function realTeacherRoutes(): string[] {
	return routeKeys(anonymousApp());
}

function anonymousApp() {
	return buildApp({
		getDb: () => {
			throw new Error("người chưa đăng nhập không được chạm DB");
		},
		corsOrigin: "http://localhost:8001",
		adminOrigins: "http://localhost:8001",
		getSessionUser: async () => null,
		authHandler: () => new Response(null),
	});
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

function isReviewedNonId(key: string, field: string): boolean {
	return (
		REVIEWED_NON_ID_FIELDS.has(field) ||
		(Object.hasOwn(REVIEWED_NON_ID_FIELDS_BY_ROUTE, field) &&
			(REVIEWED_NON_ID_FIELDS_BY_ROUTE[field] ?? []).includes(key))
	);
}

/** Trường một route nhận mà chưa khai báo, cũng chưa xác nhận không phải ID. */
function undeclaredFields(routes: readonly ScannedRoute[]): string[] {
	return routes.flatMap(({ key, fields }) => {
		const rule = ROUTE_SCOPES[key];
		if (rule?.scope === "owner-only") return [];
		return [...fields]
			.filter(
				(field) =>
					!Object.hasOwn(rule?.fields ?? {}, field) &&
					!isReviewedNonId(key, field),
			)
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

	test("mọi route của giáo viên và của super admin từ chối người chưa đăng nhập", async () => {
		const app = anonymousApp();
		const open: string[] = [];
		for (const route of inspectRoutes(app)) {
			if (route.isMiddleware) continue;
			if (!isTeacherSide(route.path) && !route.path.startsWith("/api/admin/")) {
				continue;
			}
			const method = route.method === "ALL" ? "POST" : route.method;
			const res = await app.request(route.path, {
				method,
				headers: {
					Origin: "http://localhost:8001",
					"Content-Type": "application/json",
				},
			});
			if (res.status !== 401) open.push(`${method} ${route.path}`);
		}
		expect(open).toEqual([]);
	});

	test("nhánh nhận lời mời, nơi không có kernelCtx, chỉ gồm hai route", () => {
		const keys = inspectRoutes(anonymousApp())
			.filter(
				(route) =>
					!route.isMiddleware &&
					route.path.startsWith("/api/staff-invitations"),
			)
			.map((route) => `${route.method} ${route.path}`);
		expect(keys.sort()).toEqual([
			"POST /api/staff-invitations/accept",
			"POST /api/staff-invitations/lookup",
		]);
	});

	test("route khai báo bằng .all() không bị bỏ sót", () => {
		const app = new Hono();
		app.use("/api/*", async (_c, next) => next());
		app.all("/api/everything", async (c) => c.json({}));
		app.get("/api/one", (c) => c.json({}));
		expect(routeKeys(app)).toEqual(["ALL /api/everything", "GET /api/one"]);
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

describe("mọi trường chuỗi trong body và query phải được khai báo hoặc xác nhận", () => {
	let scanned: ScannedRoute[] = [];
	beforeAll(() => {
		scanned = scanTeacherRoutes();
	}, SCAN_TIMEOUT_MS);

	test("bộ quét mã nguồn nhìn thấy đúng các route thật", () => {
		expect(scanned.map((route) => route.key).sort()).toEqual(
			realTeacherRoutes(),
		);
	});

	test("không có trường nào bị bỏ sót", () => {
		expect(undeclaredFields(scanned)).toEqual([]);
	});

	test("danh sách đã xác nhận không chứa tên ID và không có mục thừa", () => {
		const reviewed = [
			...REVIEWED_NON_ID_FIELDS,
			...Object.keys(REVIEWED_NON_ID_FIELDS_BY_ROUTE),
		];
		expect(reviewed.filter((name) => ID_FIELD_PATTERN.test(name))).toEqual([]);
		const used = new Set(
			scanned
				.filter(({ key }) => ROUTE_SCOPES[key]?.scope !== "owner-only")
				.flatMap(({ fields }) => [...fields]),
		);
		expect(reviewed.filter((name) => !used.has(name))).toEqual([]);
	});

	test(
		"trường chuỗi mang tên bất kỳ thêm vào schema đều bị phát hiện",
		() => {
			const overrides = overrideFile(
				resolve(API_SRC, "contracts.ts"),
				"export const syncClassSessionsSchema = z\n\t.object({",
				`const sharedRefSchema = z.string().trim();
export const syncClassSessionsSchema = z
	.object({
		class_id: z.string(),
		targets: z.array(z.string().min(1)).max(50),
		refs: z.array(sharedRefSchema).optional(),
		owner: z.union([z.string(), z.null()]).nullish(),
		people: z.array(z.object({ key: z.string() })),
		size: z.number(),
		variant: z.enum(["a", "b"]),
		enabled: z.boolean(),
		prompt: z.string(),`,
			);
			// `prompt` đã xác nhận cho route soạn đề, không cho route này. Số, cờ và
			// danh sách giá trị cố định không thể mang ID.
			expect(undeclaredFields(scanTeacherRoutes(overrides))).toEqual(
				["class_id", "targets", "refs", "owner", "key", "prompt"].map(
					(field) =>
						`POST /api/classes/:id/curriculum/sync-sessions → ${field}`,
				),
			);
		},
		SCAN_TIMEOUT_MS,
	);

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
		"đọc thêm một query thì test canh phải phát hiện",
		() => {
			const overrides = overrideFile(
				resolve(SERVER_SRC, "routes/study-pack.ts"),
				'routes.get("/study-packs", async (c) => {',
				'routes.get("/study-packs", async (c) => {\n\t\tvoid c.req.query("owner");',
			);
			expect(undeclaredFields(scanTeacherRoutes(overrides))).toEqual([
				"GET /api/study-packs → owner",
			]);
		},
		SCAN_TIMEOUT_MS,
	);

	test.each(["get", "all"])(
		"thêm route .%s() mới mà quên khai báo thì bộ quét liệt kê được route đó",
		(method) => {
			const overrides = overrideFile(
				resolve(SERVER_SRC, "routes/study-pack.ts"),
				'routes.get("/study-packs", async (c) => {',
				`routes.${method}("/study-packs/export", async (c) => c.json({}));\n\troutes.get("/study-packs", async (c) => {`,
			);
			const undeclared = scanTeacherRoutes(overrides)
				.map((route) => route.key)
				.filter((key) => !Object.hasOwn(ROUTE_SCOPES, key));
			expect(undeclared).toEqual([
				`${method.toUpperCase()} /api/study-packs/export`,
			]);
		},
		SCAN_TIMEOUT_MS,
	);
});
