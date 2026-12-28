import fs from "node:fs/promises";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { type Connect, defineConfig, type Plugin } from "vite";
import { changelogRawPlugin } from "./src/lib/changelog-plugin";
import {
	CENTER_PORTAL_TITLE,
	PORTAL_BASE_PATHS,
	parsePortal,
	splitPortalPath,
} from "./src/lib/portal";
import { resolvePreconnectOrigin } from "./src/lib/preconnect-origin";
import {
	isDotFilePath,
	isStaticAssetPath,
	isValidAppRoute,
} from "./src/routes-matcher";

const portal = parsePortal(process.env.VITE_PORTAL);

function spa404Plugin(): Plugin {
	const createMiddleware =
		(
			getRoot: () => string,
			transformHtml: (url: string, html: string) => Promise<string>,
		): Connect.NextHandleFunction =>
		async (req, res, next) => {
			const url = req.url ?? "/";
			const pathname = new URL(url, "http://localhost").pathname;
			const normalizedPathname = splitPortalPath(pathname)?.subPath ?? pathname;

			// 1. Vite dev internals pass through first
			if (
				normalizedPathname.startsWith("/@") ||
				normalizedPathname.startsWith("/src/") ||
				normalizedPathname.startsWith("/node_modules/")
			) {
				next();
				return;
			}

			// 2. Block dotfiles with 404 plain text
			if (isDotFilePath(pathname)) {
				res.statusCode = 404;
				res.setHeader("Content-Type", "text/plain; charset=utf-8");
				res.setHeader("Cache-Control", "no-store");
				res.end("Not Found");
				return;
			}

			// 3. Static assets pass through
			if (isStaticAssetPath(normalizedPathname)) {
				next();
				return;
			}

			// 4. Valid SPA routes pass through to Vite SPA fallback (200 OK)
			if (isValidAppRoute(normalizedPathname)) {
				next();
				return;
			}

			// 4. Unknown routes
			const isGetOrHead = req.method === "GET" || req.method === "HEAD";
			const accept = req.headers.accept ?? "";
			if (isGetOrHead && accept.includes("text/html")) {
				try {
					const indexPath = path.resolve(getRoot(), "index.html");
					const template = await fs.readFile(indexPath, "utf-8");
					const html = await transformHtml(url, template);
					res.statusCode = 404;
					res.setHeader("Content-Type", "text/html; charset=utf-8");
					res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
					res.end(html);
					return;
				} catch (e) {
					next(e);
					return;
				}
			}

			// Non-HTML curl / probe to unknown route
			res.statusCode = 404;
			res.setHeader("Content-Type", "text/plain; charset=utf-8");
			res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
			res.end("Not Found");
		};

	return {
		name: "spa-404-handler",
		configureServer(server) {
			server.middlewares.use(
				createMiddleware(
					() => server.config.root,
					(url, html) => server.transformIndexHtml(url, html),
				),
			);
		},
		configurePreviewServer(server) {
			server.middlewares.use(
				createMiddleware(
					() => path.resolve(server.config.root, server.config.build.outDir),
					async (_, html) => html,
				),
			);
		},
	};
}
function apiPreconnectPlugin(): Plugin {
	let apiOrigin: string | null = null;
	return {
		name: "api-preconnect-link",
		configResolved(config) {
			apiOrigin = resolvePreconnectOrigin(config, process.env);
		},
		transformIndexHtml() {
			if (!apiOrigin) return [];
			return [
				{
					tag: "link",
					attrs: {
						rel: "preconnect",
						href: apiOrigin,
						crossorigin: "use-credentials",
					},
					injectTo: "head-prepend",
				},
				{
					tag: "link",
					attrs: { rel: "dns-prefetch", href: apiOrigin },
					injectTo: "head-prepend",
				},
			];
		},
	};
}

/** `index.html` dùng chung mang tên thương hiệu; khu chủ trung tâm có tên riêng. */
function centerTitlePlugin(): Plugin {
	return {
		name: "center-portal-title",
		transformIndexHtml: (html) =>
			portal === "center"
				? html.replace(
						/<title>[^<]*<\/title>/,
						`<title>${CENTER_PORTAL_TITLE}</title>`,
					)
				: html,
	};
}

const rootPkg = JSON.parse(
	await fs.readFile(
		path.resolve(import.meta.dirname, "../../package.json"),
		"utf-8",
	),
) as { version?: string };

export default defineConfig({
	base: `${PORTAL_BASE_PATHS[portal]}/`,
	build: {
		// Mỗi khu một thư mục, để bản build này không ghi đè bản build kia.
		outDir: portal === "center" ? "dist-center" : "dist",
	},
	define: {
		// Bundle và `base` luôn lấy khu từ cùng một biến của tiến trình build.
		"import.meta.env.VITE_PORTAL": JSON.stringify(portal),
		__APP_VERSION__: JSON.stringify(rootPkg.version ?? "0.0.0"),
	},
	server: {
		port: 8001,
		strictPort: true,
	},
	resolve: {
		tsconfigPaths: true,
	},
	plugins: [
		changelogRawPlugin(path.resolve(import.meta.dirname, "../../CHANGELOG.md")),
		apiPreconnectPlugin(),
		centerTitlePlugin(),
		tailwindcss(),
		tanstackRouter({
			target: "react",
			autoCodeSplitting: true,
			routeFileIgnorePattern: "\\.test\\.tsx?$",
		}),
		react(),
		spa404Plugin(),
		// No service worker on purpose (issue #125): the vite-plugin-pwa SW
		// broke SPA boot and auth fetches in real browsers and precached
		// index.html served stale shells across deploys. public/sw.js only
		// self-unregisters the SW in browsers that still hold it.
	],
});
