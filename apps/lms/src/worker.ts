import { resolveLegacyHostRedirect } from "./legacy-redirect.ts";
import {
	isDotFilePath,
	isFormerAdminAssetPath,
	isHashedBuildAssetPath,
	isPlatformPath,
	isStaffInvitationPath,
	isStaticAssetPath,
	isValidLmsRootRoute,
	isValidTeacherSubRoute,
	resolveFormerAdminPath,
	resolveStaticPublicHtmlPath,
} from "./routes-matcher.ts";
import {
	applySecurityHeaders,
	HSTS_HEADER_VALUE,
	shouldRedirectToHttps,
} from "./security-headers.ts";

export interface WorkerAssetsBinding {
	fetch(input: Request | string): Promise<Response>;
}

export interface WorkerEnv {
	ASSETS?: WorkerAssetsBinding;
	VITE_SERVER_URL?: string;
}

export interface WorkerExecutionContext {
	waitUntil(promise: Promise<unknown>): void;
}

type ShellPath = "/" | "/teacher/" | "/student/" | "/platform/";

const NO_CACHE_VALUE = "no-cache, no-store, must-revalidate";
const IMMUTABLE_ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable";
const ROBOTS_TXT_BODY = "User-agent: *\nDisallow: /\n";

function permanentRedirect(
	location: string,
	cacheControl?: "no-store",
): Response {
	return new Response(null, {
		status: 301,
		statusText: "Moved Permanently",
		headers: {
			Location: location,
			...(cacheControl && { "Cache-Control": cacheControl }),
			"Strict-Transport-Security": HSTS_HEADER_VALUE,
		},
	});
}

const SIGNUP_ALIAS_PATHS = new Set(["/register", "/signup", "/auth/register"]);

/** GET /register, /signup, /auth/register → /login?tab=signup (#895). */
export function signupAliasLocation(url: URL): string | null {
	const pathname = url.pathname.replace(/\/+$/, "") || "/";
	if (!SIGNUP_ALIAS_PATHS.has(pathname)) return null;
	const dest = new URL(url.href);
	dest.pathname = "/login";
	const existingTab = dest.searchParams.get("tab");
	if (existingTab !== "signin" && existingTab !== "signup") {
		dest.searchParams.set("tab", "signup");
	}
	return dest.toString();
}

function temporaryRedirect(location: string): Response {
	return new Response(null, {
		status: 302,
		statusText: "Found",
		headers: {
			Location: location,
			"Cache-Control": "no-store",
			"Strict-Transport-Security": HSTS_HEADER_VALUE,
		},
	});
}

function plainTextNotFound(
	request: Request,
	env: WorkerEnv,
	cacheControl: string = NO_CACHE_VALUE,
): Response {
	return new Response("Not Found", {
		status: 404,
		statusText: "Not Found",
		headers: applySecurityHeaders(
			request,
			new Headers({
				"Content-Type": "text/plain; charset=utf-8",
				"Cache-Control": cacheControl,
			}),
			env.VITE_SERVER_URL,
		),
	});
}

async function serveShell(
	request: Request,
	env: WorkerEnv,
	shellPath: ShellPath,
	status: 200 | 404,
): Promise<Response> {
	if (!env.ASSETS) {
		return plainTextNotFound(request, env);
	}
	// Strip conditional headers (If-None-Match, If-Modified-Since) so ASSETS
	// never returns an empty 304 when serving an SPA shell.
	const shellRequest = new Request(new URL(shellPath, request.url), {
		method: request.method === "HEAD" ? "HEAD" : "GET",
	});
	const shell = await env.ASSETS.fetch(shellRequest);
	const headers = applySecurityHeaders(
		request,
		shell.headers,
		env.VITE_SERVER_URL,
	);
	if (status === 404) {
		headers.delete("etag");
		headers.delete("last-modified");
		headers.set("Cache-Control", NO_CACHE_VALUE);
		return new Response(shell.body, {
			status: 404,
			statusText: "Not Found",
			headers,
		});
	}
	if (isStaffInvitationPath(new URL(request.url).pathname)) {
		headers.delete("etag");
		headers.delete("last-modified");
		headers.set("Cache-Control", NO_CACHE_VALUE);
	}
	return new Response(shell.body, {
		status: shell.status,
		statusText: shell.statusText,
		headers,
	});
}

export async function handleLmsRequest(
	request: Request,
	env: WorkerEnv,
	ctx?: WorkerExecutionContext,
): Promise<Response> {
	const url = new URL(request.url);
	const { pathname } = url;

	// 0a. Legacy subdomain redirects -> canonical https://lms.<domain>
	const legacyRedirect = resolveLegacyHostRedirect(request);
	if (legacyRedirect) {
		// Browsers keep a bare 301 forever. Builds older than `/platform` answer
		// it with 404, so the console redirect must not outlive a code rollback.
		return permanentRedirect(
			legacyRedirect,
			isPlatformPath(new URL(legacyRedirect).pathname) ? "no-store" : undefined,
		);
	}

	// 0b. Plain HTTP -> HTTPS redirect (non-local hosts)
	const httpsRedirect = shouldRedirectToHttps(request);
	if (httpsRedirect) {
		return permanentRedirect(httpsRedirect);
	}

	// 0c. Alias đăng ký phổ biến → tab Đăng ký trên /login (#895).
	if (request.method === "GET" || request.method === "HEAD") {
		const signupAlias = signupAliasLocation(url);
		if (signupAlias) {
			return temporaryRedirect(signupAlias);
		}
	}

	// 1. Block dotfiles and path traversal immediately
	if (isDotFilePath(pathname)) {
		return plainTextNotFound(request, env, "no-store");
	}

	// 1b. Former console address: /admin and /admin/* -> /platform (302, no-store)
	const formerAdminPath = resolveFormerAdminPath(pathname);
	const isFormerAdminAsset = isFormerAdminAssetPath(pathname);
	if (
		formerAdminPath &&
		!isFormerAdminAsset &&
		(request.method === "GET" || request.method === "HEAD")
	) {
		const target = new URL(url.href);
		target.pathname = formerAdminPath;
		return temporaryRedirect(target.toString());
	}

	// 2. Serve /robots.txt with guaranteed 200 text/plain
	if (pathname === "/robots.txt") {
		if (env.ASSETS) {
			const res = await env.ASSETS.fetch(
				new Request(new URL("/robots.txt", request.url), {
					method: request.method === "HEAD" ? "HEAD" : "GET",
				}),
			);
			if (res.ok) {
				const headers = applySecurityHeaders(
					request,
					res.headers,
					env.VITE_SERVER_URL,
				);
				if (!headers.has("Content-Type")) {
					headers.set("Content-Type", "text/plain; charset=utf-8");
				}
				return new Response(res.body, {
					status: res.status,
					statusText: res.statusText,
					headers,
				});
			}
		}
		return new Response(ROBOTS_TXT_BODY, {
			status: 200,
			statusText: "OK",
			headers: applySecurityHeaders(
				request,
				new Headers({
					"Content-Type": "text/plain; charset=utf-8",
					"Cache-Control": "public, max-age=86400",
				}),
				env.VITE_SERVER_URL,
			),
		});
	}

	// 2b. Serve SW self-unregister stubs with guaranteed text/javascript & no-cache
	if (pathname === "/sw.js" || pathname === "/registerSW.js") {
		if (!env.ASSETS) {
			return plainTextNotFound(request, env);
		}
		const stubReq = new Request(new URL(pathname, request.url), {
			method: request.method === "HEAD" ? "HEAD" : "GET",
		});
		const res = await env.ASSETS.fetch(stubReq);
		const headers = applySecurityHeaders(
			request,
			res.headers,
			env.VITE_SERVER_URL,
		);
		if (res.ok) {
			headers.set("Content-Type", "text/javascript; charset=utf-8");
			headers.set("Cache-Control", NO_CACHE_VALUE);
		}
		return new Response(res.body, {
			status: res.status,
			statusText: res.statusText,
			headers,
		});
	}

	// 3. Static assets pass directly through ASSETS
	if (isStaticAssetPath(pathname)) {
		if (!env.ASSETS) {
			return plainTextNotFound(request, env);
		}
		const isHashedAsset = isHashedBuildAssetPath(pathname);
		const canEdgeCache =
			isHashedAsset &&
			(request.method === "GET" || request.method === "HEAD") &&
			!request.headers.has("range");
		const edgeCache =
			canEdgeCache && typeof caches !== "undefined"
				? (caches as unknown as { default?: Cache }).default
				: undefined;
		const cacheKey = edgeCache
			? new Request(`${url.origin}${url.pathname}`, { method: "GET" })
			: undefined;

		if (edgeCache && cacheKey) {
			try {
				const cached = await edgeCache.match(cacheKey);
				if (cached) {
					if (request.method === "HEAD") {
						void cached.body?.cancel();
					}
					return new Response(request.method === "HEAD" ? null : cached.body, {
						status: cached.status,
						statusText: cached.statusText,
						headers: applySecurityHeaders(
							request,
							cached.headers,
							env.VITE_SERVER_URL,
						),
					});
				}
			} catch {
				// Fail-open on edge cache lookup error and fall through to ASSETS.
			}
		}

		// Unchanged chunks keep their content hash across builds, so a console tab
		// opened under /admin can still load them; the rest is a 404, on which the
		// router reloads the page and lands on /platform.
		const assetRequest =
			formerAdminPath && isFormerAdminAsset
				? new Request(
						new URL(`${formerAdminPath}${url.search}`, url.origin),
						request,
					)
				: request;
		const res = await env.ASSETS.fetch(assetRequest);
		const headers = applySecurityHeaders(
			request,
			res.headers,
			env.VITE_SERVER_URL,
		);
		if (isHashedAsset && res.status === 200) {
			headers.set("Cache-Control", IMMUTABLE_ASSET_CACHE_CONTROL);
		}
		const out = new Response(res.body, {
			status: res.status,
			statusText: res.statusText,
			headers,
		});
		if (
			edgeCache &&
			cacheKey &&
			res.status === 200 &&
			request.method === "GET"
		) {
			const putPromise = edgeCache.put(cacheKey, out.clone()).catch(() => {});
			if (ctx) {
				ctx.waitUntil(putPromise);
			} else {
				void putPromise;
			}
		}
		return out;
	}

	// 3b. Standalone static public HTML pages served directly from ASSETS
	const staticHtmlAssetPath = resolveStaticPublicHtmlPath(pathname);
	if (staticHtmlAssetPath) {
		if (request.method !== "GET" && request.method !== "HEAD") {
			return plainTextNotFound(request, env);
		}
		if (!env.ASSETS) {
			return plainTextNotFound(request, env);
		}
		// Strip conditional headers (If-None-Match, If-Modified-Since) so ASSETS
		// never returns an empty 304 for static HTML pages.
		const assetRequest = new Request(
			new URL(staticHtmlAssetPath, request.url),
			{
				method: request.method === "HEAD" ? "HEAD" : "GET",
			},
		);
		const res = await env.ASSETS.fetch(assetRequest);
		const headers = applySecurityHeaders(
			request,
			res.headers,
			env.VITE_SERVER_URL,
		);
		if (res.ok && !headers.has("Content-Type")) {
			headers.set("Content-Type", "text/html; charset=utf-8");
		}
		if (request.method === "HEAD") {
			void res.body?.cancel();
		}
		return new Response(request.method === "HEAD" ? null : res.body, {
			status: res.status,
			statusText: res.statusText,
			headers,
		});
	}

	// 4. Prefix SPA dispatch
	const isGetOrHead = request.method === "GET" || request.method === "HEAD";
	const acceptsHtml = (request.headers.get("accept") ?? "").includes(
		"text/html",
	);

	// 4a. Teacher portal: /teacher or /teacher/*
	if (pathname === "/teacher" || pathname.startsWith("/teacher/")) {
		const subPath =
			pathname === "/teacher" ? "/" : pathname.slice("/teacher".length) || "/";
		if (isGetOrHead && isValidTeacherSubRoute(subPath)) {
			return serveShell(request, env, "/teacher/", 200);
		}
		if (isGetOrHead && acceptsHtml) {
			return serveShell(request, env, "/teacher/", 404);
		}
		return plainTextNotFound(request, env);
	}

	// 4b. Student portal: /student or /student/*
	if (pathname === "/student" || pathname.startsWith("/student/")) {
		if (isGetOrHead && acceptsHtml) {
			return serveShell(request, env, "/student/", 200);
		}
		return plainTextNotFound(request, env);
	}

	// 4c. Platform console (apps/admin): /platform or /platform/*
	if (isPlatformPath(pathname)) {
		if (isGetOrHead && acceptsHtml) {
			return serveShell(request, env, "/platform/", 200);
		}
		return plainTextNotFound(request, env);
	}

	// 4d. Root unified LMS gateway routes
	if (isGetOrHead && isValidLmsRootRoute(pathname)) {
		return serveShell(request, env, "/", 200);
	}

	if (isGetOrHead && acceptsHtml) {
		return serveShell(request, env, "/", 404);
	}

	return plainTextNotFound(request, env);
}

export default {
	fetch: handleLmsRequest,
};
