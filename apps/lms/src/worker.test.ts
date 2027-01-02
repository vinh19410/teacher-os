import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
	CENTER_PORTAL_PATH,
	ROLE_HOME_PATH,
	TEACHER_PORTAL_PATH,
} from "@teacher-os/auth/role";
import { describe, expect, it, vi } from "vitest";
import {
	VALID_DYNAMIC_PREFIXES,
	VALID_EXACT_ROUTES,
} from "../../web/src/routes-matcher.ts";
import {
	CENTER_PREFIX,
	PLATFORM_PREFIX,
	resolveFormerConsolePath,
	TEACHER_PREFIX,
	VALID_LMS_DYNAMIC_PREFIXES,
	VALID_TEACHER_DYNAMIC_PREFIXES,
	VALID_TEACHER_EXACT_ROUTES,
} from "./routes-matcher.ts";
import { buildContentSecurityPolicy } from "./security-headers.ts";
import worker, { handleLmsRequest, type WorkerEnv } from "./worker.ts";

const LMS_SHELL = "<!doctype html><title>LMS Gateway</title>";
const TEACHER_SHELL = "<!doctype html><title>Teacher Portal</title>";
const STUDENT_SHELL = "<!doctype html><title>Student Portal</title>";
const CENTER_SHELL = "<!doctype html><title>Center Portal</title>";
const ADMIN_SHELL = "<!doctype html><title>Admin Console</title>";
const GAME_HTML = "<!DOCTYPE html><title>Communication English Level 2</title>";
const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));

function createMockEnv(
	assetsHandler?: (req: Request) => Promise<Response>,
): WorkerEnv {
	return {
		ASSETS: {
			fetch: vi.fn(async (input: Request | string) => {
				const req = typeof input === "string" ? new Request(input) : input;
				if (assetsHandler) {
					return assetsHandler(req);
				}
				// Mirror Cloudflare ASSETS conditional 304 behavior to catch missing header stripping
				if (
					req.headers.has("if-none-match") ||
					req.headers.has("if-modified-since")
				) {
					return new Response(null, { status: 304 });
				}

				const { pathname } = new URL(req.url);
				if (pathname === "/") {
					return new Response(LMS_SHELL, {
						status: 200,
						headers: {
							"Content-Type": "text/html; charset=utf-8",
							ETag: '"lms-1"',
							"Last-Modified": "Wed, 21 Oct 2026 07:28:00 GMT",
						},
					});
				}
				if (pathname === "/teacher/") {
					return new Response(TEACHER_SHELL, {
						status: 200,
						headers: {
							"Content-Type": "text/html; charset=utf-8",
							ETag: '"teacher-1"',
						},
					});
				}
				if (pathname === "/admin/") {
					return new Response(CENTER_SHELL, {
						status: 200,
						headers: { "Content-Type": "text/html; charset=utf-8" },
					});
				}
				if (pathname === "/student/") {
					return new Response(STUDENT_SHELL, {
						status: 200,
						headers: { "Content-Type": "text/html; charset=utf-8" },
					});
				}
				if (pathname === "/platform/") {
					return new Response(ADMIN_SHELL, {
						status: 200,
						headers: { "Content-Type": "text/html; charset=utf-8" },
					});
				}
				if (pathname === "/games/communication-english-level-2/") {
					return new Response(req.method === "HEAD" ? null : GAME_HTML, {
						status: 200,
						headers: {
							"Content-Type": "text/html; charset=utf-8",
							ETag: '"game-1"',
						},
					});
				}
				if (pathname === "/games/communication-english-level-2/app.js") {
					return new Response("const D=[];", {
						status: 200,
						headers: { "Content-Type": "text/javascript; charset=utf-8" },
					});
				}
				if (pathname === "/sw.js") {
					return new Response(
						"self.registration.unregister(); caches.delete('workbox');",
						{
							status: 200,
							headers: { "Content-Type": "application/javascript" },
						},
					);
				}
				if (pathname === "/registerSW.js") {
					return new Response("// No-op SW stub", {
						status: 200,
						headers: { "Content-Type": "application/javascript" },
					});
				}
				if (pathname === "/robots.txt") {
					return new Response("User-agent: *\nDisallow: /\n", {
						status: 200,
						headers: { "Content-Type": "text/plain; charset=utf-8" },
					});
				}
				if (
					pathname === "/assets/app.js" ||
					pathname === "/teacher/assets/main.js" ||
					pathname === "/student/assets/chunk.css" ||
					pathname === "/platform/assets/admin.js" ||
					pathname === "/theme-init.js"
				) {
					return new Response("/* asset */", {
						status: 200,
						headers: { "Content-Type": "text/javascript; charset=utf-8" },
					});
				}
				return new Response("Not Found", { status: 404 });
			}),
		},
	};
}

describe("apps/lms worker fetch handler", () => {
	it("exports default.fetch pointing to handleLmsRequest", () => {
		expect(worker.fetch).toBe(handleLmsRequest);
	});

	it("returns 301 with Location and HSTS for legacy subdomains without hitting ASSETS", async () => {
		const env = createMockEnv();
		const cases = [
			{
				from: "https://app.msmy.io.vn/classes/c-1?tab=students",
				to: "https://lms.msmy.io.vn/teacher/classes/c-1?tab=students",
			},
			{
				from: "https://student.msmy.io.vn/assignments",
				to: "https://lms.msmy.io.vn/student/assignments",
			},
			{
				from: "https://admin.msmy.io.vn/",
				to: "https://lms.msmy.io.vn/platform",
			},
			{
				from: "https://www.lms.msmy.io.vn/login",
				to: "https://lms.msmy.io.vn/login",
			},
		];

		for (const { from, to } of cases) {
			const res = await handleLmsRequest(new Request(from), env);
			expect(res.status, from).toBe(301);
			expect(res.headers.get("location"), from).toBe(to);
			expect(res.headers.get("strict-transport-security")).toBe(
				"max-age=31536000; includeSubDomains",
			);
		}
		expect(env.ASSETS?.fetch).not.toHaveBeenCalled();
	});

	it("serves /sw.js and /registerSW.js as 200 text/javascript no-cache on BOTH lms. and legacy app. hosts", async () => {
		const env = createMockEnv();
		const urls = [
			"https://lms.msmy.io.vn/sw.js",
			"https://lms.msmy.io.vn/registerSW.js",
			"https://app.msmy.io.vn/sw.js",
			"https://app.msmy.io.vn/registerSW.js",
			"https://app.staging.teacheros.io.vn/sw.js",
			"https://app.staging.teacheros.io.vn/registerSW.js",
		];

		for (const url of urls) {
			const res = await handleLmsRequest(
				new Request(url, { headers: { "If-None-Match": '"old"' } }),
				env,
			);
			expect(res.status, url).toBe(200);
			expect(res.headers.get("location"), url).toBeNull();
			expect(res.headers.get("content-type"), url).toBe(
				"text/javascript; charset=utf-8",
			);
			expect(res.headers.get("cache-control"), url).toBe(
				"no-cache, no-store, must-revalidate",
			);
			const body = await res.text();
			expect(body.length, url).toBeGreaterThan(0);
		}
	});

	it("redirects plain HTTP to HTTPS on non-local canonical host, but never on localhost or terminated TLS", async () => {
		const env = createMockEnv();

		const httpRes = await handleLmsRequest(
			new Request("http://lms.msmy.io.vn/login?returnUrl=%2Fteacher"),
			env,
		);
		expect(httpRes.status).toBe(301);
		expect(httpRes.headers.get("location")).toBe(
			"https://lms.msmy.io.vn/login?returnUrl=%2Fteacher",
		);
		expect(httpRes.headers.get("strict-transport-security")).toBe(
			"max-age=31536000; includeSubDomains",
		);

		const multiHopRes = await handleLmsRequest(
			new Request("http://lms.msmy.io.vn/login", {
				headers: { "x-forwarded-proto": "http, https" },
			}),
			env,
		);
		expect(multiHopRes.status).toBe(301);

		const terminatedRes = await handleLmsRequest(
			new Request("http://lms.msmy.io.vn/login", {
				headers: { "x-forwarded-proto": "https" },
			}),
			env,
		);
		expect(terminatedRes.status).toBe(200);

		const alreadyHttpsRes = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/login", {
				headers: { "x-forwarded-proto": "http" },
			}),
			env,
		);
		expect(alreadyHttpsRes.status).toBe(200);

		const localRes = await handleLmsRequest(
			new Request("http://localhost:8001/login"),
			env,
		);
		expect(localRes.status).toBe(200);
		expect(localRes.headers.get("content-security-policy")).toBeNull();
	});

	it("blocks dotfiles and path traversal immediately with plain-text 404", async () => {
		const env = createMockEnv();
		for (const path of [
			"/.env",
			"/.git/config",
			"/teacher/..%2F.env",
			"/student/.htaccess",
		]) {
			const res = await handleLmsRequest(
				new Request(`https://lms.msmy.io.vn${path}`, {
					headers: { Accept: "text/html" },
				}),
				env,
			);
			expect(res.status, path).toBe(404);
			expect(res.headers.get("content-type")).toContain("text/plain");
			expect(res.headers.get("cache-control")).toBe("no-store");
			expect(res.headers.get("x-frame-options")).toBe("DENY");
			expect(await res.text()).toBe("Not Found");
		}
		expect(env.ASSETS?.fetch).not.toHaveBeenCalled();
	});

	it("serves /robots.txt with 200 text/plain from ASSETS and falls back when ASSETS returns 404", async () => {
		const env = createMockEnv();
		const res = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/robots.txt"),
			env,
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("text/plain");
		expect(await res.text()).toContain("Disallow: /");

		const emptyEnv = createMockEnv(
			async () => new Response("Not Found", { status: 404 }),
		);
		const fallbackRes = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/robots.txt"),
			emptyEnv,
		);
		expect(fallbackRes.status).toBe(200);
		expect(fallbackRes.headers.get("content-type")).toContain("text/plain");
		expect(await fallbackRes.text()).toBe("User-agent: *\nDisallow: /\n");
	});

	it("serves static assets directly from ASSETS with security headers and 404s missing assets", async () => {
		const env = createMockEnv();
		for (const path of [
			"/assets/app.js",
			"/teacher/assets/main.js",
			"/student/assets/chunk.css",
			"/platform/assets/admin.js",
			"/theme-init.js",
		]) {
			const res = await handleLmsRequest(
				new Request(`https://lms.msmy.io.vn${path}`),
				env,
			);
			expect(res.status, path).toBe(200);
			expect(res.headers.get("x-content-type-options")).toBe("nosniff");
			expect(await res.text()).toBe("/* asset */");
		}

		const missingAsset = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/student/assets/missing.js", {
				headers: { Accept: "text/html" },
			}),
			env,
		);
		expect(missingAsset.status).toBe(404);
		expect(await missingAsset.text()).toBe("Not Found");
	});

	it("serves valid /teacher routes with teacher shell, only the YouTube frame, and microphone=(self)", async () => {
		const env = createMockEnv();
		for (const path of [
			"/teacher",
			"/teacher/",
			"/teacher/dashboard",
			"/teacher/analytics",
			"/teacher/changelog",
			"/teacher/classes/c-123",
			"/teacher/grading/att-1",
			"/teacher/assignments/tests/t-9",
			"/teacher/assignments/packs/p-4",
			"/teacher/tuition/inv-1",
			"/teacher/vocab/groups/grp-1",
		]) {
			const res = await handleLmsRequest(
				new Request(`https://lms.msmy.io.vn${path}`, {
					headers: { "If-None-Match": '"cached"' },
				}),
				env,
			);
			expect(res.status, path).toBe(200);
			expect(await res.text()).toBe(TEACHER_SHELL);
			expect(res.headers.get("permissions-policy")).toBe(
				"camera=(), microphone=(self), geolocation=(), browsing-topics=()",
			);
			const csp = res.headers.get("content-security-policy") ?? "";
			expect(csp).toContain("frame-src https://www.youtube-nocookie.com;");
			expect(csp).not.toContain("bankhub.sepay.vn");
			expect(csp).toContain("frame-ancestors 'none'");
		}
	});

	it("returns 404 teacher shell for HTML unknown /teacher routes and plain-text 404 for non-HTML", async () => {
		const env = createMockEnv();

		const htmlRes = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/teacher/does-not-exist", {
				headers: {
					Accept: "text/html,application/xhtml+xml",
					"If-None-Match": '"teacher-1"',
				},
			}),
			env,
		);
		expect(htmlRes.status).toBe(404);
		expect(htmlRes.headers.get("cache-control")).toBe(
			"no-cache, no-store, must-revalidate",
		);
		expect(htmlRes.headers.get("etag")).toBeNull();
		expect(await htmlRes.text()).toBe(TEACHER_SHELL);

		const curlRes = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/teacher/does-not-exist"),
			env,
		);
		expect(curlRes.status).toBe(404);
		expect(curlRes.headers.get("content-type")).toContain("text/plain");
		expect(await curlRes.text()).toBe("Not Found");

		const nestedGroupRes = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/teacher/vocab/groups/grp-1/extra"),
			env,
		);
		expect(nestedGroupRes.status).toBe(404);
		expect(await nestedGroupRes.text()).toBe("Not Found");
	});

	it("serves /student routes with student shell, microphone=(self), and worker-src 'self'", async () => {
		const env = createMockEnv();

		for (const path of [
			"/student",
			"/student/",
			"/student/classes/c-1",
			"/student/classes/c-1/materials/m-1",
		]) {
			const res = await handleLmsRequest(
				new Request(`https://lms.msmy.io.vn${path}`, {
					headers: { Accept: "text/html", "If-None-Match": '"s1"' },
				}),
				env,
			);
			expect(res.status, path).toBe(200);
			expect(await res.text()).toBe(STUDENT_SHELL);
			expect(res.headers.get("permissions-policy")).toBe(
				"camera=(), microphone=(self), geolocation=(), browsing-topics=()",
			);
			const csp = res.headers.get("content-security-policy") ?? "";
			expect(csp).toContain("worker-src 'self'");
			expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
			expect(csp).not.toContain("'unsafe-eval'");
			expect(csp).toContain("blob:");
			expect(csp).toContain("frame-src https://www.youtube-nocookie.com;");
		}

		const traversalRes = await handleLmsRequest(
			new Request(
				"https://lms.msmy.io.vn/student/classes/c-1/materials/..%2F.env",
				{ headers: { Accept: "text/html" } },
			),
			env,
		);
		expect(traversalRes.status).toBe(404);
		expect(traversalRes.headers.get("content-type")).toContain("text/plain");
		expect(traversalRes.headers.get("cache-control")).toBe("no-store");

		const legacyMaterialRes = await handleLmsRequest(
			new Request("https://student.msmy.io.vn/classes/c-1/materials/m-1"),
			env,
		);
		expect(legacyMaterialRes.status).toBe(301);
		expect(legacyMaterialRes.headers.get("location")).toBe(
			"https://lms.msmy.io.vn/student/classes/c-1/materials/m-1",
		);

		const nonHtml = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/student/classes/c-1"),
			env,
		);
		expect(nonHtml.status).toBe(404);
		expect(nonHtml.headers.get("content-type")).toContain("text/plain");
	});

	it("serves /platform routes with admin shell for HTML GET/HEAD and 404 plain text for non-HTML", async () => {
		const env = createMockEnv();

		for (const path of [
			"/platform",
			"/platform/",
			"/platform/library/tests",
			"/platform/feedback",
			"/platform/feedback/form-123",
		]) {
			const res = await handleLmsRequest(
				new Request(`https://lms.msmy.io.vn${path}`, {
					headers: { Accept: "text/html", "If-None-Match": '"a1"' },
				}),
				env,
			);
			expect(res.status, path).toBe(200);
			expect(await res.text()).toBe(ADMIN_SHELL);
			expect(res.headers.get("permissions-policy")).toBe(
				"camera=(), microphone=(), geolocation=(), browsing-topics=()",
			);
			const csp = res.headers.get("content-security-policy") ?? "";
			expect(csp).not.toContain("worker-src");
			expect(csp).not.toContain("wasm-unsafe-eval");
			expect(csp).toContain("frame-src https://www.youtube-nocookie.com;");
		}

		const nonHtml = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/platform/library/tests"),
			env,
		);
		expect(nonHtml.status).toBe(404);
		expect(nonHtml.headers.get("content-type")).toContain("text/plain");
	});

	it("keeps YouTube out of every public page and lets no page load its scripts", () => {
		for (const path of ["/", "/login", "/staff-invitation", "/studentx"]) {
			expect(buildContentSecurityPolicy(path), path).not.toContain("youtube");
		}
		for (const path of ["/student", "/teacher", "/platform"]) {
			const scripts = buildContentSecurityPolicy(path)
				.split("; ")
				.find((directive) => directive.startsWith("script-src"));
			expect(scripts, path).not.toContain("youtube");
		}
	});

	it("mounts each portal where the shared role map sends its people", () => {
		expect(PLATFORM_PREFIX).toBe(ROLE_HOME_PATH.admin);
		expect(TEACHER_PREFIX).toBe(TEACHER_PORTAL_PATH);
		expect(CENTER_PREFIX).toBe(CENTER_PORTAL_PATH);
	});

	it("serves the center portal under /admin with the headers of /teacher, minus the YouTube frame", async () => {
		const env = createMockEnv();
		for (const subPath of [
			"",
			"/",
			"/dashboard",
			"/tuition?status=unpaid",
			"/syllabus/s-1",
			"/login",
		]) {
			const [center, teacher] = await Promise.all(
				["/admin", "/teacher"].map((prefix) =>
					handleLmsRequest(
						new Request(`https://lms.msmy.io.vn${prefix}${subPath}`),
						env,
					),
				),
			);
			expect(center?.status, subPath).toBe(200);
			expect(await center?.text()).toBe(CENTER_SHELL);
			const centerCsp = center?.headers.get("content-security-policy");
			expect(centerCsp).not.toContain("youtube");
			expect(centerCsp).toBe(
				teacher?.headers
					.get("content-security-policy")
					?.replace(" frame-src https://www.youtube-nocookie.com;", ""),
			);
			for (const name of [
				"permissions-policy",
				"strict-transport-security",
				"cache-control",
			]) {
				expect(center?.headers.get(name), name).toBe(
					teacher?.headers.get(name) ?? null,
				);
			}
			expect(center?.headers.get("permissions-policy")).toContain(
				"microphone=(self)",
			);
		}
	});

	it("answers an unknown /admin page with the center shell and status 404", async () => {
		const env = createMockEnv();
		const html = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/admin/no-such-page", {
				headers: { Accept: "text/html" },
			}),
			env,
		);
		expect(html.status).toBe(404);
		expect(await html.text()).toBe(CENTER_SHELL);
		const other = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/admin/no-such-page"),
			env,
		);
		expect(other.status).toBe(404);
		expect(other.headers.get("content-type")).toContain("text/plain");
	});

	it("answers old console links under /admin with one uncached 302 to /platform", async () => {
		const env = createMockEnv();
		for (const [from, to] of [
			["/admin/library", "/platform/library"],
			["/admin/library/tests", "/platform/library/tests"],
			[
				"/admin/library/packs?q=a%20b&page=2",
				"/platform/library/packs?q=a%20b&page=2",
			],
			["/admin/zoom", "/platform/zoom"],
			["/admin/teacher-ui/", "/platform/teacher-ui/"],
			["/admin/centers/c1", "/platform/centers/c1"],
			["/admin/register", "/platform/register"],
		] as const) {
			for (const method of ["GET", "HEAD"]) {
				const res = await handleLmsRequest(
					new Request(`https://lms.msmy.io.vn${from}`, { method }),
					env,
				);
				expect(res.status, from).toBe(302);
				expect(res.headers.get("location"), from).toBe(
					`https://lms.msmy.io.vn${to}`,
				);
				expect(res.headers.get("cache-control"), from).toBe("no-store");
				expect(res.headers.get("strict-transport-security")).toBeTruthy();
			}
			// The target is never redirected again.
			expect(resolveFormerConsolePath(to.split("?")[0] ?? "")).toBeNull();
		}
		expect(env.ASSETS?.fetch).not.toHaveBeenCalled();
	});

	it("does not redirect center routes, look-alike names, dotfiles, the API path or non-GET requests", async () => {
		const env = createMockEnv();
		for (const path of [
			"/admin/feedback",
			"/admin/feedback/new",
			"/admin/feedback/form-123",
			"/admin/feedback/platform-forms/form-123",
			"/admin/people",
			"/admin/people/user-123",
		]) {
			const own = await handleLmsRequest(
				new Request(`https://lms.msmy.io.vn${path}`, {
					headers: { Accept: "text/html" },
				}),
				env,
			);
			expect(own.status, path).toBe(200);
			expect(own.headers.get("location"), path).toBeNull();
		}
		for (const path of [
			"/admin/libraryx",
			"/admin/constructor",
			"/admin//evil.com",
			"/administrator",
			"/admin-tools",
			"/admin.html",
			"/admins/library",
			"/teacher/admin",
			"/api/admin/me",
			"/admin/.hidden",
			"/admin/..%2fteacher",
		]) {
			const res = await handleLmsRequest(
				new Request(`https://lms.msmy.io.vn${path}`, {
					headers: { Accept: "text/html" },
				}),
				env,
			);
			expect(res.status, path).toBe(404);
			expect(res.headers.get("location"), path).toBeNull();
		}
		const post = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/admin/library/tests", {
				method: "POST",
			}),
			env,
		);
		expect(post.status).toBe(404);
	});

	it("never answers an /admin asset with a file of another portal", async () => {
		const asset = "assets/react-AbCd1234.js";
		const requested: string[] = [];
		const env = createMockEnv(async (req) => {
			const { pathname } = new URL(req.url);
			requested.push(pathname);
			return pathname === `/admin/${asset}`
				? new Response("/* center */", {
						status: 200,
						headers: { "Content-Type": "text/javascript; charset=utf-8" },
					})
				: new Response("Not Found", { status: 404 });
		});
		const own = await handleLmsRequest(
			new Request(`https://lms.msmy.io.vn/admin/${asset}`),
			env,
		);
		expect(await own.text()).toBe("/* center */");
		expect(own.headers.get("cache-control")).toBe(
			"public, max-age=31536000, immutable",
		);

		// A tab of the console opened before it moved: the missing chunk makes its
		// router reload, and that navigation is what moves the tab to /platform.
		const gone = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/admin/assets/zoom-Gone1234.js"),
			env,
		);
		expect(gone.status).toBe(404);
		expect(gone.headers.get("location")).toBeNull();
		expect(gone.headers.get("cache-control") ?? "").not.toContain("immutable");
		expect(requested).toEqual([
			`/admin/${asset}`,
			"/admin/assets/zoom-Gone1234.js",
		]);
	});

	it("keeps the legacy admin domain redirect out of browser caches so an older build can serve /admin again", async () => {
		const env = createMockEnv();
		for (const [from, to] of [
			["https://admin.msmy.io.vn/", "https://lms.msmy.io.vn/platform"],
			[
				"https://admin.msmy.io.vn/admin/library/tests?page=2",
				"https://lms.msmy.io.vn/platform/library/tests?page=2",
			],
		] as const) {
			const res = await handleLmsRequest(new Request(from), env);
			expect(res.status, from).toBe(301);
			expect(res.headers.get("location"), from).toBe(to);
			expect(res.headers.get("cache-control"), from).toBe("no-store");
		}
		const student = await handleLmsRequest(
			new Request("https://student.msmy.io.vn/schedule"),
			env,
		);
		expect(student.headers.get("cache-control")).toBeNull();
	});

	it("serves valid root LMS routes with 200 and handles unknown root routes with 404 HTML vs plain text", async () => {
		const env = createMockEnv();

		for (const path of [
			"/",
			"/login",
			"/forgot-password",
			"/reset-password",
			"/verify-email",
			"/pay/token-123",
		]) {
			const res = await handleLmsRequest(
				new Request(`https://lms.msmy.io.vn${path}`),
				env,
			);
			expect(res.status, path).toBe(200);
			expect(await res.text()).toBe(LMS_SHELL);
			expect(res.headers.get("cross-origin-resource-policy")).toBe(
				"cross-origin",
			);
			expect(res.headers.get("referrer-policy")).toBe(
				"strict-origin-when-cross-origin",
			);
			expect(res.headers.get("permissions-policy"), path).toBe(
				"camera=(), microphone=(), geolocation=(), browsing-topics=()",
			);
			expect(res.headers.get("content-security-policy")).toContain(
				"form-action 'self' https://accounts.google.com",
			);
			expect(res.headers.get("content-security-policy"), path).toContain(
				"script-src 'self' https://static.cloudflareinsights.com;",
			);
		}

		// Trang nhận lời mời: không để địa chỉ của nó đi theo bất kỳ request nào.
		const invitation = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/staff-invitation"),
			env,
		);
		expect(invitation.status).toBe(200);
		expect(await invitation.text()).toBe(LMS_SHELL);
		expect(invitation.headers.get("referrer-policy")).toBe("no-referrer");
		expect(invitation.headers.get("cache-control")).toContain("no-store");
		expect(invitation.headers.get("etag")).toBeNull();
		expect(invitation.headers.get("content-security-policy")).toContain(
			"script-src 'self';",
		);

		const html404 = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/unknown-root-page", {
				headers: {
					Accept: "text/html",
					"If-None-Match": '"lms-1"',
				},
			}),
			env,
		);
		expect(html404.status).toBe(404);
		expect(html404.headers.get("etag")).toBeNull();
		expect(html404.headers.get("last-modified")).toBeNull();
		expect(html404.headers.get("cache-control")).toBe(
			"no-cache, no-store, must-revalidate",
		);
		expect(await html404.text()).toBe(LMS_SHELL);

		const curl404 = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/unknown-root-page"),
			env,
		);
		expect(curl404.status).toBe(404);
		expect(curl404.headers.get("content-type")).toContain("text/plain");
		expect(await curl404.text()).toBe("Not Found");

		const post404 = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/unknown-root-page", {
				method: "POST",
				headers: { Accept: "text/html" },
			}),
			env,
		);
		expect(post404.status).toBe(404);
		expect(post404.headers.get("content-type")).toContain("text/plain");
	});

	it("redirects signup aliases to /login?tab=signup and preserves other query params", async () => {
		const env = createMockEnv();
		const cases = [
			{
				from: "https://lms.msmy.io.vn/register",
				to: "https://lms.msmy.io.vn/login?tab=signup",
			},
			{
				from: "https://lms.msmy.io.vn/signup/",
				to: "https://lms.msmy.io.vn/login?tab=signup",
			},
			{
				from: "https://lms.msmy.io.vn/auth/register?returnUrl=%2Fstudent",
				to: "https://lms.msmy.io.vn/login?returnUrl=%2Fstudent&tab=signup",
			},
			{
				from: "https://lms.staging.teacheros.io.vn/register?tab=signin",
				to: "https://lms.staging.teacheros.io.vn/login?tab=signin",
			},
			{
				from: "https://lms.msmy.io.vn/register?tab=",
				to: "https://lms.msmy.io.vn/login?tab=signup",
			},
			{
				from: "https://lms.msmy.io.vn/register?tab=unknown",
				to: "https://lms.msmy.io.vn/login?tab=signup",
			},
		];
		for (const { from, to } of cases) {
			const res = await handleLmsRequest(
				new Request(from, { headers: { Accept: "text/html" } }),
				env,
			);
			expect(res.status, from).toBe(302);
			expect(res.headers.get("location"), from).toBe(to);
			expect(res.headers.get("cache-control"), from).toBe("no-store");
		}
		expect(env.ASSETS?.fetch).not.toHaveBeenCalled();

		const post = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/register", {
				method: "POST",
				headers: { Accept: "text/html" },
			}),
			env,
		);
		expect(post.status).toBe(404);
	});

	it("forwards /favicon.ico to ASSETS instead of the SPA 404 shell", async () => {
		const env = createMockEnv(async (req) => {
			const { pathname } = new URL(req.url);
			if (pathname === "/favicon.ico") {
				return new Response("icon-bytes", {
					status: 200,
					headers: { "Content-Type": "image/x-icon" },
				});
			}
			return new Response("Not Found", { status: 404 });
		});
		const res = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/favicon.ico"),
			env,
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("image/x-icon");
		expect(await res.text()).toBe("icon-bytes");
	});

	it("includes runtime env.VITE_SERVER_URL origin in CSP media-src and connect-src across all portals", async () => {
		const env: WorkerEnv = {
			...createMockEnv(),
			VITE_SERVER_URL: "https://api.msmy.io.vn/extra/path",
		};
		for (const path of [
			"/",
			"/teacher/dashboard",
			"/student/classes",
			"/platform/library/tests",
		]) {
			const res = await handleLmsRequest(
				new Request(`https://lms.msmy.io.vn${path}`, {
					headers: { Accept: "text/html" },
				}),
				env,
			);
			expect(res.status, path).toBe(200);
			const csp = res.headers.get("content-security-policy") ?? "";
			expect(csp, path).toContain(
				"media-src 'self' blob: https://api.msmy.io.vn;",
			);
			expect(csp, path).toContain(
				"connect-src 'self' blob: https://api.msmy.io.vn https:;",
			);
		}

		const malformedEnv: WorkerEnv = {
			...createMockEnv(),
			VITE_SERVER_URL: "not-a-valid-url",
		};
		const res = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/"),
			malformedEnv,
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-security-policy") ?? "").toContain(
			"media-src 'self' blob:;",
		);
	});

	it("caches 200 content-hashed build assets as immutable + edge cache, never caching unhashed files or 404s", async () => {
		const cacheStore = new Map<string, Response>();
		const mockCache = {
			match: vi.fn(async (req: Request | string) => {
				const key = typeof req === "string" ? req : req.url;
				return cacheStore.get(key)?.clone();
			}),
			put: vi.fn(async (req: Request | string, res: Response) => {
				const key = typeof req === "string" ? req : req.url;
				cacheStore.set(key, res);
			}),
		};
		vi.stubGlobal("caches", { default: mockCache });

		const assetsFetch = vi.fn(async (input: Request | string) => {
			const req = typeof input === "string" ? new Request(input) : input;
			const { pathname } = new URL(req.url);
			if (
				pathname === "/teacher/assets/index-BaWKVRMy.js" ||
				pathname === "/student/assets/app-AbCd1234.css" ||
				pathname === "/assets/font-12345678.woff2" ||
				pathname === "/student/assets/english-ipa-AbCd1234.txt" ||
				pathname === "/robots.txt" ||
				pathname === "/teacher/assets/main.js" ||
				pathname === "/teacher/assets/pdf-worker.mjs" ||
				pathname === "/theme-init.js"
			) {
				return new Response("/* asset */", {
					status: 200,
					headers: {
						"Content-Type": "text/javascript; charset=utf-8",
						"Cache-Control": "public, max-age=0, must-revalidate",
					},
				});
			}
			return new Response("Not Found", {
				status: 404,
				headers: { "Cache-Control": "public, max-age=0, must-revalidate" },
			});
		});

		const env: WorkerEnv = { ASSETS: { fetch: assetsFetch } };
		const pending: Promise<unknown>[] = [];
		const ctx = {
			waitUntil: (p: Promise<unknown>) => {
				pending.push(p);
			},
		};

		try {
			// 1. Hashed 200 asset: sets immutable + stores in caches.default normalized without query string
			const firstHit = await handleLmsRequest(
				new Request(
					"https://lms.msmy.io.vn/teacher/assets/index-BaWKVRMy.js?cb=1",
				),
				env,
				ctx,
			);
			expect(firstHit.status).toBe(200);
			expect(firstHit.headers.get("cache-control")).toBe(
				"public, max-age=31536000, immutable",
			);
			expect(firstHit.headers.get("x-content-type-options")).toBe("nosniff");
			expect(await firstHit.text()).toBe("/* asset */");
			await Promise.all(pending);
			expect(mockCache.put).toHaveBeenCalledTimes(1);
			expect(
				cacheStore.has(
					"https://lms.msmy.io.vn/teacher/assets/index-BaWKVRMy.js",
				),
			).toBe(true);

			// 2. Second request (even with different query string) hits edge cache without ASSETS.fetch
			const callsBeforeHit = assetsFetch.mock.calls.length;
			const secondHit = await handleLmsRequest(
				new Request(
					"https://lms.msmy.io.vn/teacher/assets/index-BaWKVRMy.js?cb=2",
				),
				env,
				ctx,
			);
			expect(secondHit.status).toBe(200);
			expect(secondHit.headers.get("cache-control")).toBe(
				"public, max-age=31536000, immutable",
			);
			expect(assetsFetch).toHaveBeenCalledTimes(callsBeforeHit);

			// 3. HEAD request hits edge cache cleanly without returning a body
			const headHit = await handleLmsRequest(
				new Request("https://lms.msmy.io.vn/teacher/assets/index-BaWKVRMy.js", {
					method: "HEAD",
				}),
				env,
				ctx,
			);
			expect(headHit.status).toBe(200);
			expect(headHit.body).toBeNull();
			expect(assetsFetch).toHaveBeenCalledTimes(callsBeforeHit);

			// 4. Unhashed assets (including names with >=8 chars after '-') MUST NOT become immutable or enter edge cache
			for (const unhashedPath of [
				"/theme-init.js",
				"/robots.txt",
				"/teacher/assets/main.js",
				"/teacher/assets/pdf-worker.mjs",
			]) {
				const res = await handleLmsRequest(
					new Request(`https://lms.msmy.io.vn${unhashedPath}`),
					env,
					ctx,
				);
				expect(res.status, unhashedPath).toBe(200);
				expect(res.headers.get("cache-control"), unhashedPath).not.toContain(
					"immutable",
				);
			}
			expect(mockCache.put).toHaveBeenCalledTimes(1);

			// 5. 404 on hashed path MUST NOT become immutable or enter edge cache
			const missing = await handleLmsRequest(
				new Request(
					"https://lms.msmy.io.vn/teacher/assets/missing-12345678.js",
				),
				env,
				ctx,
			);
			expect(missing.status).toBe(404);
			expect(missing.headers.get("cache-control")).not.toContain("immutable");
			expect(mockCache.put).toHaveBeenCalledTimes(1);

			// 6. Hashed data files are as immutable as hashed scripts
			const dataFile = await handleLmsRequest(
				new Request(
					"https://lms.msmy.io.vn/student/assets/english-ipa-AbCd1234.txt",
				),
				env,
				ctx,
			);
			expect(dataFile.headers.get("cache-control")).toBe(
				"public, max-age=31536000, immutable",
			);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("serves standalone static game HTML and external JS with strict CSP and blocks traversal", async () => {
		const env = createMockEnv();
		const paths = [
			"/games/communication-english-level-2",
			"/games/communication-english-level-2/",
			"/games/communication-english-level-2/index.html",
		];

		for (const p of paths) {
			for (const accept of ["text/html", "*/*"]) {
				const res = await handleLmsRequest(
					new Request(`https://lms.msmy.io.vn${p}`, {
						headers: { Accept: accept, "If-None-Match": '"game-1"' },
					}),
					env,
				);
				expect(res.status, `${p} (${accept})`).toBe(200);
				expect(res.headers.get("content-type"), p).toContain("text/html");
				expect(res.headers.get("x-frame-options"), p).toBe("DENY");
				expect(res.headers.get("content-security-policy"), p).toContain(
					"script-src 'self'",
				);
				expect(await res.text(), p).toBe(GAME_HTML);
			}

			const headRes = await handleLmsRequest(
				new Request(`https://lms.msmy.io.vn${p}`, {
					method: "HEAD",
					headers: { "If-None-Match": '"game-1"' },
				}),
				env,
			);
			expect(headRes.status, `HEAD ${p}`).toBe(200);
			expect(headRes.headers.get("content-type"), `HEAD ${p}`).toContain(
				"text/html",
			);
			expect(headRes.body, `HEAD ${p}`).toBeNull();
		}

		const postRes = await handleLmsRequest(
			new Request(
				"https://lms.msmy.io.vn/games/communication-english-level-2",
				{ method: "POST", headers: { Accept: "text/html" } },
			),
			env,
		);
		expect(postRes.status).toBe(404);
		expect(postRes.headers.get("content-type")).toContain("text/plain");

		const jsRes = await handleLmsRequest(
			new Request(
				"https://lms.msmy.io.vn/games/communication-english-level-2/app.js",
			),
			env,
		);
		expect(jsRes.status).toBe(200);
		expect(jsRes.headers.get("x-content-type-options")).toBe("nosniff");
		expect(jsRes.headers.get("cache-control") ?? "").not.toContain("immutable");

		const unknownHtml = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/games/does-not-exist", {
				headers: { Accept: "text/html" },
			}),
			env,
		);
		expect(unknownHtml.status).toBe(404);
		expect(await unknownHtml.text()).toBe(LMS_SHELL);

		const unknownPlain = await handleLmsRequest(
			new Request("https://lms.msmy.io.vn/games/does-not-exist"),
			env,
		);
		expect(unknownPlain.status).toBe(404);
		expect(unknownPlain.headers.get("content-type")).toContain("text/plain");

		const assetsFetch = env.ASSETS?.fetch as
			| ReturnType<typeof vi.fn>
			| undefined;
		expect(assetsFetch).toBeDefined();
		const fetchCallsBeforeTraversal = assetsFetch?.mock.calls.length ?? 0;
		const traversal = await handleLmsRequest(
			new Request(
				"https://lms.msmy.io.vn/games/communication-english-level-2/..%2F.env",
				{ headers: { Accept: "text/html" } },
			),
			env,
		);
		expect(traversal.status).toBe(404);
		expect(traversal.headers.get("content-type")).toContain("text/plain");
		expect(assetsFetch).toHaveBeenCalledTimes(fetchCallsBeforeTraversal);
	});

	it("keeps Communication English Level 2 static files CSP-safe and syntactically valid with all 22 lessons", () => {
		const gameDir = path.resolve(
			CURRENT_DIR,
			"../public/games/communication-english-level-2",
		);
		const html = readFileSync(path.join(gameDir, "index.html"), "utf8");
		const appJs = readFileSync(path.join(gameDir, "app.js"), "utf8");

		expect(html).toContain(
			'<script src="/games/communication-english-level-2/app.js"></script>',
		);
		const scriptMatches = [
			...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi),
		];
		expect(scriptMatches).toHaveLength(1);
		expect(scriptMatches[0]?.[1].trim()).toBe("");
		expect(html).not.toMatch(/\son[a-z]+\s*=/i);

		expect(() => new vm.Script(appJs, { filename: "app.js" })).not.toThrow();

		const match = appJs.match(/^const D=(\[[\s\S]*?\]);/m);
		expect(match).not.toBeNull();
		const lessons = JSON.parse(match?.[1] ?? "[]") as Array<{
			n: number;
			t: string;
			i: unknown[];
		}>;
		expect(lessons.map((l) => l.n)).toEqual([
			1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22,
			23,
		]);
		expect(appJs).toContain("TOPIC12");
		expect(appJs).toContain("TOPIC24");
	});

	it("keeps VALID_TEACHER_EXACT_ROUTES and dynamic prefixes in sync with apps/web/src/routes-matcher.ts", () => {
		const webExact = Object.keys(VALID_EXACT_ROUTES).sort();
		const lmsTeacherExact = Object.keys(VALID_TEACHER_EXACT_ROUTES).sort();
		expect(lmsTeacherExact).toEqual(webExact);

		const webDynamic = [...VALID_DYNAMIC_PREFIXES].sort();
		const lmsDynamic = [
			...new Set([
				...VALID_TEACHER_DYNAMIC_PREFIXES,
				...VALID_LMS_DYNAMIC_PREFIXES,
			]),
		].sort();
		expect(lmsDynamic).toEqual(webDynamic);
	});
});
