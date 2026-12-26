// Thuần/hệ thống helpers cho harness design:compare (#546) — không phụ thuộc
// capture.mjs, mọi hàm đều kiểm thử độc lập qua scripts/design-compare.test.mjs.
// Không thêm dependency mới: PNG nạp từ chuỗi phụ thuộc sẵn có của harness
// (@playwright/test → playwright-core/lib/utilsBundle), fallback qua root `e2e`.
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, statSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";

// SHA ghim trong fetch-design.sh — khi nâng SHA phải kiểm tra lại chữ ký
// `/` (`<div id="root"></div>`) và `/src/lib/art.tsx` (`TeacherDesk`).
export const DESIGN_V2_PINNED_SHA = "7a53fc0fcbf415367d245539cedc3855606266a7";

// ── CLI args ─────────────────────────────────────────────────────────────
const VALUE_FLAGS = new Set(["--screens", "--side", "--label"]);
const BOOL_FLAGS = new Set(["--keep-design", "--force"]);

/** Parse + validate argv của capture.mjs. Sai cờ/thiếu giá trị → throw. */
export function parseCliArgs(argv) {
	const res = {
		screens: "all",
		side: "both",
		label: "new",
		keepDesign: false,
		force: false,
	};
	for (let i = 0; i < argv.length; i++) {
		const tok = argv[i];
		if (VALUE_FLAGS.has(tok)) {
			const val = argv[i + 1];
			if (val === undefined || val.startsWith("--"))
				throw new Error(`cờ ${tok} thiếu giá trị`);
			i += 1;
			if (tok === "--screens") {
				res.screens = val;
			} else if (tok === "--side") {
				if (!["design", "app", "both"].includes(val))
					throw new Error(`--side không hợp lệ: ${val}`);
				res.side = val;
			} else {
				if (!/^[a-z0-9_-]{1,32}$/.test(val))
					throw new Error(`--label không hợp lệ: ${val}`);
				res.label = val;
			}
		} else if (BOOL_FLAGS.has(tok)) {
			if (tok === "--keep-design") res.keepDesign = true;
			else res.force = true;
		} else {
			throw new Error(`cờ không hợp lệ: ${tok}`);
		}
	}
	return res;
}

// ── child env (unified LMS #939 + signup flag #539) ───────────────────────
const STRIPPED_INHERITED_ENV_KEYS = [
	"E2E_API_PORT",
	"E2E_LMS_PORT",
	"E2E_WEB_PORT",
	"E2E_STUDENT_PORT",
	"VITE_SERVER_URL",
	"LMS_SKIP_PORTAL_ASSEMBLE",
	"LMS_REBUILD_PORTALS",
	"E2E_TEACHER_EMAILS",
	"E2E_ADMIN_EMAILS",
	"ALCHEMY_CLOUDFLARE_VITE_INJECTED",
	"NODE_ENV",
];

function validatePortValue(name, val) {
	if (
		typeof val !== "number" ||
		!Number.isInteger(val) ||
		val < 1 ||
		val > 65_535
	) {
		throw new Error(`${name} port không hợp lệ: ${String(val)}`);
	}
	return val;
}

/** Env cho child server/build của harness: làm sạch biến môi trường kế thừa
 * gây xung đột, ánh xạ 2 port hợp nhất (apiPort + lmsPort/webPort), luôn bật
 * form đăng ký giáo viên và menu tự luyện học viên. */
export function buildChildEnv(
	baseEnv,
	{ apiPort, lmsPort, webPort, extraEnv } = {},
) {
	const env = { ...baseEnv };
	for (const key of STRIPPED_INHERITED_ENV_KEYS) {
		delete env[key];
	}
	if (apiPort !== undefined) {
		const validApi = validatePortValue("apiPort", apiPort);
		env.E2E_API_PORT = String(validApi);
		env.VITE_SERVER_URL = `http://localhost:${validApi}`;
	}
	const effectiveLmsPort = lmsPort ?? webPort;
	if (effectiveLmsPort !== undefined) {
		const validLms = validatePortValue(
			lmsPort !== undefined ? "lmsPort" : "webPort",
			effectiveLmsPort,
		);
		env.E2E_LMS_PORT = String(validLms);
		env.E2E_WEB_PORT = String(validLms);
	}
	env.VITE_TEACHER_SIGNUP_ENABLED = "true";
	env.VITE_STUDENT_PRACTICE_ENABLED = "true";
	if (extraEnv) {
		Object.assign(env, extraEnv);
	}
	return env;
}

// ── unified LMS URL & landing regex helpers (#939) ───────────────────────
function hasControlCharacter(value) {
	for (let i = 0; i < value.length; i += 1) {
		const code = value.charCodeAt(i);
		if (code <= 0x1f || code === 0x7f) return true;
	}
	return false;
}

function normalizeStrictOrigin(rawOrigin) {
	if (typeof rawOrigin !== "string" || rawOrigin.trim().length === 0) {
		throw new Error(`origin không hợp lệ: ${String(rawOrigin)}`);
	}
	let parsed;
	try {
		parsed = new URL(rawOrigin);
	} catch {
		throw new Error(`origin không hợp lệ: ${rawOrigin}`);
	}
	if (
		(parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
		parsed.username !== "" ||
		parsed.password !== "" ||
		parsed.search !== "" ||
		parsed.hash !== "" ||
		parsed.pathname !== "/"
	) {
		throw new Error(`origin không hợp lệ: ${rawOrigin}`);
	}
	return parsed.origin;
}

function escapeRegExp(s) {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Ánh xạ đường dẫn màn trong screens.json sang URL tuyệt đối của cổng LMS hợp
 * nhất theo `auth` (`null` → root, `"teacher"` → `/teacher`, `"student"` → `/student`).
 * Fail-closed với auth lạ, origin bất thường, traversal `..`, backslash và ký tự điều khiển. */
export function resolveAppScreenUrl(lmsOrigin, auth, appPath) {
	const origin = normalizeStrictOrigin(lmsOrigin);
	if (auth !== null && auth !== "teacher" && auth !== "student") {
		throw new Error(`auth không hợp lệ: ${String(auth)}`);
	}
	if (
		typeof appPath !== "string" ||
		!appPath.startsWith("/") ||
		appPath.startsWith("//") ||
		appPath.includes("\\") ||
		hasControlCharacter(appPath)
	) {
		throw new Error(`appPath không hợp lệ: ${String(appPath)}`);
	}
	const rawPathname = appPath.split(/[?#]/, 1)[0];
	let candidate = rawPathname;
	for (let round = 0; round < 3; round += 1) {
		if (
			candidate.startsWith("//") ||
			candidate.includes("\\") ||
			hasControlCharacter(candidate) ||
			candidate.split("/").includes("..")
		) {
			throw new Error(`appPath không hợp lệ: ${appPath}`);
		}
		if (round === 2) break;
		let decoded;
		try {
			decoded = decodeURIComponent(candidate);
		} catch {
			throw new Error(`appPath không hợp lệ (URI encoding): ${appPath}`);
		}
		if (decoded === candidate) break;
		candidate = decoded;
	}

	let prefixedPath = appPath;
	if (auth === "teacher") {
		prefixedPath = /^\/teacher(?:\/|\?|#|$)/.test(appPath)
			? appPath
			: `/teacher${appPath}`;
	} else if (auth === "student") {
		prefixedPath = /^\/student(?:\/|\?|#|$)/.test(appPath)
			? appPath
			: `/student${appPath}`;
	}

	let parsed;
	try {
		parsed = new URL(prefixedPath, origin);
	} catch {
		throw new Error(`appPath không hợp lệ: ${appPath}`);
	}
	if (parsed.origin !== origin) {
		throw new Error(`appPath không hợp lệ (lệch origin): ${appPath}`);
	}
	if (
		auth === "teacher" &&
		parsed.pathname !== "/teacher" &&
		!parsed.pathname.startsWith("/teacher/")
	) {
		throw new Error(`appPath không hợp lệ (thoát /teacher): ${appPath}`);
	}
	if (
		auth === "student" &&
		parsed.pathname !== "/student" &&
		!parsed.pathname.startsWith("/student/")
	) {
		throw new Error(`appPath không hợp lệ (thoát /student): ${appPath}`);
	}
	return parsed.href;
}

/** Regex neo origin cho đích sau khi giáo viên đăng nhập trên cổng LMS hợp nhất. */
export function buildTeacherDashboardRegex(lmsOrigin) {
	const origin = normalizeStrictOrigin(lmsOrigin);
	return new RegExp(`^${escapeRegExp(origin)}/teacher/dashboard(?:[/?#].*)?$`);
}

/** Regex neo origin cho đích sau khi học viên đăng nhập (`/student` có hoặc
 * không có trailing slash và query). */
export function buildStudentLandingRegex(lmsOrigin) {
	const origin = normalizeStrictOrigin(lmsOrigin);
	return new RegExp(`^${escapeRegExp(origin)}/student/?(?:\\?.*)?$`);
}

/** Kiểm tra cookie jar có cookie phiên Better-Auth khác rỗng (khớp
 * `assertVerifiedEmailRedirect` của design-seed). */
export function hasSessionTokenCookie(cookies) {
	if (!Array.isArray(cookies)) return false;
	return cookies.some(
		(cookie) =>
			typeof cookie?.name === "string" &&
			typeof cookie?.value === "string" &&
			cookie.value.length > 0 &&
			(cookie.name === "better-auth.session_token" ||
				cookie.name === "__Secure-better-auth.session_token" ||
				cookie.name.endsWith(".session_token")),
	);
}

/** Chờ `page.url()` khớp `pattern` bằng polling thay vì `page.waitForURL`
 * (chịu được double-redirect `location.assign` + `location.replace` mà không
 * văng `net::ERR_ABORTED`, đồng thời fail-fast nếu page đóng và redact URL
 * khi timeout — #939). */
export async function waitForUrlMatch(
	page,
	pattern,
	{ timeoutMs = 30_000, pollMs = 50 } = {},
) {
	if (!(pattern instanceof RegExp) || pattern.global || pattern.sticky) {
		throw new Error("waitForUrlMatch: pattern phải là RegExp không có cờ g/y");
	}
	if (
		typeof timeoutMs !== "number" ||
		!Number.isFinite(timeoutMs) ||
		timeoutMs <= 0
	) {
		throw new Error(
			`waitForUrlMatch: timeoutMs không hợp lệ: ${String(timeoutMs)}`,
		);
	}
	if (typeof pollMs !== "number" || !Number.isFinite(pollMs) || pollMs <= 0) {
		throw new Error(`waitForUrlMatch: pollMs không hợp lệ: ${String(pollMs)}`);
	}
	const deadline = Date.now() + timeoutMs;
	let lastUrl = "";
	for (;;) {
		if (typeof page?.isClosed === "function" && page.isClosed()) {
			throw new Error("waitForUrlMatch: page đã đóng trước khi URL khớp đích");
		}
		lastUrl = String(page.url());
		if (pattern.test(lastUrl)) return lastUrl;
		const remaining = deadline - Date.now();
		if (remaining <= 0) break;
		await new Promise((resolve) =>
			setTimeout(resolve, Math.min(pollMs, remaining)),
		);
	}
	if (typeof page?.isClosed === "function" && page.isClosed()) {
		throw new Error("waitForUrlMatch: page đã đóng trước khi URL khớp đích");
	}
	lastUrl = String(page.url());
	if (pattern.test(lastUrl)) return lastUrl;
	throw new Error(
		`waitForUrlMatch: timeout ${timeoutMs}ms chờ URL khớp ${pattern} (cuối cùng: ${redactLog(lastUrl)})`,
	);
}

/**
 * Hàm chạy trực tiếp trong browser context (`page.evaluate`) để kiểm tra xem
 * màn hình đã thực sự mount xong UI thật hay vẫn đang ở trạng thái boot/loading/error.
 * Bắt buộc tự khép kín (zero module-scope closures) để Playwright serialize an toàn.
 */
export function evaluateAppScreenReadiness(authMode, env) {
	const doc = env?.document ?? document;
	const win = env?.window ?? window;
	if (!doc?.body) {
		return { ready: false, reason: "no-body" };
	}

	const normalizeText = (raw) =>
		String(raw ?? "")
			.replace(/\s+/g, " ")
			.trim();
	const isVisible = (el) => {
		let cur = el;
		while (cur && cur.nodeType === 1) {
			if (cur.hasAttribute?.("hidden")) return false;
			const style = win.getComputedStyle?.(cur);
			if (style) {
				if (
					style.display === "none" ||
					style.visibility === "hidden" ||
					style.visibility === "collapse"
				) {
					return false;
				}
				const op = Number.parseFloat(style.opacity);
				if (Number.isFinite(op) && op === 0) return false;
			}
			cur = cur.parentElement;
		}
		if (typeof el.getBoundingClientRect === "function") {
			const rect = el.getBoundingClientRect();
			if (!rect || rect.width <= 1 || rect.height <= 1) return false;
		}
		return true;
	};

	if (doc.querySelector?.("#boot-status")) {
		return { ready: false, reason: "boot-status" };
	}

	const skeletons = Array.from(
		doc.querySelectorAll?.('[data-testid="workspace-loading-skeleton"]') ?? [],
	);
	if (skeletons.some(isVisible)) {
		return { ready: false, reason: "workspace-loading-skeleton" };
	}

	const visibleMain =
		Array.from(doc.querySelectorAll?.("main") ?? []).find(isVisible) ?? null;

	if ((authMode === "teacher" || authMode === "student") && !visibleMain) {
		for (const alertEl of Array.from(
			doc.querySelectorAll?.('[role="alert"]') ?? [],
		)) {
			if (alertEl.closest?.("[data-sonner-toaster]") || !isVisible(alertEl)) {
				continue;
			}
			const heading = Array.from(alertEl.querySelectorAll?.("h1") ?? []).find(
				isVisible,
			);
			if (heading) {
				const msg = normalizeText(heading.textContent);
				if (msg.length > 0) {
					return { ready: false, reason: "fatal-alert", fatal: msg };
				}
			}
		}
	}

	if (authMode === "teacher" || authMode === "student") {
		const h1List = Array.from(doc.querySelectorAll?.("h1") ?? []).filter(
			isVisible,
		);
		const h2List = Array.from(doc.querySelectorAll?.("h2") ?? []).filter(
			isVisible,
		);
		const has404 =
			h1List.some((h) => normalizeText(h.textContent) === "404") &&
			h2List.some(
				(h) => normalizeText(h.textContent) === "Trang không tồn tại",
			);
		if (has404) {
			return {
				ready: false,
				reason: "fatal-view",
				fatal: "404 Trang không tồn tại",
			};
		}
		const fatalTitles = [
			"Đây là tài khoản học viên",
			"Không tìm thấy bài làm",
			"Không tải được kết quả",
			"Không thể truy cập cổng học viên",
			"Tài khoản chưa được liên kết",
		];
		for (const node of [...h1List, ...h2List]) {
			const text = normalizeText(node.textContent);
			if (fatalTitles.includes(text)) {
				return { ready: false, reason: "fatal-view", fatal: text };
			}
		}
	} else if (authMode === null) {
		const payFailed = Array.from(doc.querySelectorAll?.("main p") ?? []).find(
			(el) =>
				isVisible(el) &&
				normalizeText(el.textContent) ===
					"Link thanh toán không tồn tại hoặc đã bị thu hồi.",
		);
		if (payFailed) {
			return {
				ready: false,
				reason: "fatal-view",
				fatal: normalizeText(payFailed.textContent),
			};
		}
	}

	const spinners = Array.from(doc.querySelectorAll?.("svg.animate-spin") ?? []);
	if (spinners.some(isVisible)) {
		return { ready: false, reason: "spinner" };
	}

	let contentRoot = null;
	if (authMode === "teacher" || authMode === "student") {
		if (!visibleMain) {
			return { ready: false, reason: "missing-main" };
		}
		const hasText =
			normalizeText(visibleMain.innerText ?? visibleMain.textContent).length >
			0;
		const hasVisual = Array.from(
			visibleMain.querySelectorAll?.(
				"img, svg, canvas, table, form, button, a, input",
			) ?? [],
		).some(isVisible);
		if (!hasText && !hasVisual) {
			return { ready: false, reason: "empty-main" };
		}
		contentRoot = visibleMain;
	} else {
		for (const el of Array.from(
			doc.querySelectorAll?.("main, section[aria-label]") ?? [],
		)) {
			if (
				el.hasAttribute?.("data-sonner-toaster") ||
				el.closest?.("[data-sonner-toaster]") ||
				!isVisible(el)
			) {
				continue;
			}
			const hasPublicChild = Array.from(
				el.querySelectorAll?.("h1, form") ?? [],
			).some(isVisible);
			if (hasPublicChild) {
				contentRoot = el;
				break;
			}
		}
		if (!contentRoot) {
			return { ready: false, reason: "missing-public-content" };
		}
	}

	const selfBusy =
		contentRoot.getAttribute?.("aria-busy") === "true" &&
		isVisible(contentRoot);
	const childBusy = Array.from(
		contentRoot.querySelectorAll?.('[aria-busy="true"]') ?? [],
	).some(isVisible);
	if (selfBusy || childBusy) {
		return { ready: false, reason: "aria-busy" };
	}

	const ignoredTags = new Set([
		"SCRIPT",
		"STYLE",
		"NOSCRIPT",
		"TEMPLATE",
		"OPTION",
	]);
	for (const el of Array.from(contentRoot.querySelectorAll?.("*") ?? [])) {
		if (ignoredTags.has(el.tagName)) continue;
		if ((el.children?.length ?? 0) > 0) continue;
		if (!/^Đang tải/i.test(String(el.textContent ?? "").trim())) continue;
		if (isVisible(el)) {
			return { ready: false, reason: "loading-placeholder" };
		}
	}

	return { ready: true, reason: "ready" };
}

function sanitizeSingleLine(value, maxLen = 200) {
	let cleaned = "";
	const str = String(value ?? "");
	for (let i = 0; i < str.length; i += 1) {
		const ch = str[i];
		const code = str.charCodeAt(i);
		if (ch === "\r" || ch === "\n" || ch === "\t") {
			cleaned += " ";
		} else if (code > 0x1f && code !== 0x7f) {
			cleaned += ch;
		}
	}
	return cleaned.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function isTransientNavigationError(err) {
	return /Execution context was destroyed|Cannot find context|Frame was detached|navigation/i.test(
		String(err?.message ?? err ?? ""),
	);
}

function isTimeoutError(err) {
	return (
		err?.name === "TimeoutError" ||
		/timeout/i.test(String(err?.message ?? err ?? ""))
	);
}

async function awaitWithTimeout(promise, ms) {
	if (ms <= 0) return undefined;
	let timer;
	const guarded = Promise.resolve(promise);
	void guarded.catch(() => {});
	try {
		return await Promise.race([
			guarded,
			new Promise((_, reject) => {
				timer = setTimeout(() => {
					const err = new Error(`Timeout ${ms}ms exceeded`);
					err.name = "TimeoutError";
					reject(err);
				}, ms);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

const VALID_PUBLIC_LMS_PATHS = new Set([
	"/",
	"/login",
	"/forgot-password",
	"/reset-password",
	"/verify-email",
]);

function assertPortalUrlMatchesAuth(rawUrl, auth, expectedOrigin) {
	const safeUrl = redactLog(sanitizeSingleLine(rawUrl, 300));
	let parsed;
	try {
		parsed = new URL(rawUrl);
	} catch {
		throw new Error(`waitForAppScreenReady: URL không hợp lệ (${safeUrl})`);
	}
	if (expectedOrigin && parsed.origin !== expectedOrigin) {
		throw new Error(
			`waitForAppScreenReady: lệch origin (auth=${String(auth)}, expected=${expectedOrigin}, url=${safeUrl})`,
		);
	}
	if (auth === "teacher") {
		if (
			parsed.pathname !== "/teacher" &&
			!parsed.pathname.startsWith("/teacher/")
		) {
			throw new Error(
				`waitForAppScreenReady: bị chuyển hướng khỏi /teacher (${safeUrl})`,
			);
		}
	} else if (auth === "student") {
		if (
			parsed.pathname !== "/student" &&
			!parsed.pathname.startsWith("/student/")
		) {
			throw new Error(
				`waitForAppScreenReady: bị chuyển hướng khỏi /student (${safeUrl})`,
			);
		}
	} else {
		const normPath = parsed.pathname.replace(/\/+$/, "") || "/";
		if (
			!VALID_PUBLIC_LMS_PATHS.has(normPath) &&
			!/^\/pay\/[^/]+$/.test(normPath)
		) {
			throw new Error(
				`waitForAppScreenReady: URL ngoài allowlist công khai (${safeUrl})`,
			);
		}
	}
}

/**
 * Chờ ứng dụng SPA mount xong dữ liệu + DOM thật theo `auth` trên đúng `origin`,
 * sau đó settle hậu-mount (`fonts.ready` + tối đa 1 lượt `networkidle` mỗi document
 * với headroom + double-`rAF` + re-check) trước khi `runSteps`/`shoot`.
 */
export async function waitForAppScreenReady(
	page,
	{
		auth,
		origin,
		timeoutMs = 30_000,
		settleTimeoutMs = 4_000,
		pollMs = 100,
	} = {},
) {
	if (auth !== null && auth !== "teacher" && auth !== "student") {
		throw new Error(
			`waitForAppScreenReady: auth không hợp lệ: ${String(auth)}`,
		);
	}
	const expectedOrigin =
		origin !== undefined ? normalizeStrictOrigin(origin) : null;
	if (
		typeof timeoutMs !== "number" ||
		!Number.isFinite(timeoutMs) ||
		timeoutMs <= 0
	) {
		throw new Error(
			`waitForAppScreenReady: timeoutMs không hợp lệ: ${String(timeoutMs)}`,
		);
	}
	if (
		typeof settleTimeoutMs !== "number" ||
		!Number.isFinite(settleTimeoutMs) ||
		settleTimeoutMs < 0
	) {
		throw new Error(
			`waitForAppScreenReady: settleTimeoutMs không hợp lệ: ${String(settleTimeoutMs)}`,
		);
	}
	if (typeof pollMs !== "number" || !Number.isFinite(pollMs) || pollMs <= 0) {
		throw new Error(
			`waitForAppScreenReady: pollMs không hợp lệ: ${String(pollMs)}`,
		);
	}

	const deadline = Date.now() + timeoutMs;
	let lastReason = "pending";
	let lastUrl = "";
	let networkIdleAttempted = false;
	const headroom = Math.min(1_500, Math.floor(timeoutMs / 4));

	const assertOpenAndOnPortal = () => {
		if (typeof page?.isClosed === "function" && page.isClosed()) {
			throw new Error(
				`waitForAppScreenReady: page đã đóng (auth=${String(auth)})`,
			);
		}
		lastUrl = String(page.url());
		assertPortalUrlMatchesAuth(lastUrl, auth, expectedOrigin);
	};

	const sleepRemaining = async () => {
		const remaining = deadline - Date.now();
		if (remaining <= 0) return false;
		await new Promise((resolve) =>
			setTimeout(resolve, Math.min(pollMs, remaining)),
		);
		return true;
	};

	const throwIfFatal = (probeResult) => {
		if (!probeResult?.fatal) return;
		const safeFatal = redactLog(sanitizeSingleLine(probeResult.fatal));
		const safeUrl = redactLog(sanitizeSingleLine(lastUrl, 300));
		throw new Error(
			`waitForAppScreenReady: ${probeResult.reason ?? "fatal"} (${safeFatal}) trên ${safeUrl}`,
		);
	};

	const handleWaitError = async (err, { allowTimeout = false } = {}) => {
		assertOpenAndOnPortal();
		if (isTransientNavigationError(err)) {
			networkIdleAttempted = false;
			lastReason = "navigating";
			const hasBudget = await sleepRemaining();
			return hasBudget ? "retry" : "timeout";
		}
		if (allowTimeout && isTimeoutError(err)) return "continue";
		throw err;
	};

	for (;;) {
		assertOpenAndOnPortal();

		let probe;
		try {
			probe = await page.evaluate(evaluateAppScreenReadiness, auth);
		} catch (err) {
			const action = await handleWaitError(err);
			if (action === "retry") continue;
			break;
		}

		throwIfFatal(probe);

		if (!probe?.ready) {
			lastReason = probe?.reason ?? "unknown";
			if (!(await sleepRemaining())) break;
			continue;
		}

		// Phase 2: settle hậu-mount trong phần ngân sách còn lại.
		let phase2Action = "continue";
		const remFonts = deadline - Date.now();
		if (remFonts >= 50) {
			try {
				await awaitWithTimeout(
					page.evaluate(() => document.fonts?.ready),
					Math.min(2_000, remFonts),
				);
			} catch (err) {
				phase2Action = await handleWaitError(err, { allowTimeout: true });
			}
		}
		if (phase2Action === "retry") continue;
		if (phase2Action === "timeout") break;

		const remIdle = deadline - Date.now();
		const idleBudget = Math.min(
			settleTimeoutMs,
			Math.max(0, remIdle - headroom),
		);
		if (
			!networkIdleAttempted &&
			settleTimeoutMs > 0 &&
			idleBudget >= 50 &&
			typeof page.waitForLoadState === "function"
		) {
			networkIdleAttempted = true;
			try {
				await page.waitForLoadState("networkidle", { timeout: idleBudget });
			} catch (err) {
				phase2Action = await handleWaitError(err, { allowTimeout: true });
			}
		}
		if (phase2Action === "retry") continue;
		if (phase2Action === "timeout") break;

		const remRaf = deadline - Date.now();
		if (remRaf >= 50) {
			try {
				await awaitWithTimeout(
					page.evaluate(
						() =>
							new Promise((resolve) => {
								let finished = false;
								const done = () => {
									if (!finished) {
										finished = true;
										resolve();
									}
								};
								setTimeout(done, 250);
								if (typeof requestAnimationFrame === "function") {
									requestAnimationFrame(() => requestAnimationFrame(done));
								} else {
									done();
								}
							}),
					),
					Math.min(500, remRaf),
				);
			} catch (err) {
				phase2Action = await handleWaitError(err, { allowTimeout: true });
			}
		}
		if (phase2Action === "retry") continue;
		if (phase2Action === "timeout") break;

		assertOpenAndOnPortal();
		let recheck;
		try {
			recheck = await page.evaluate(evaluateAppScreenReadiness, auth);
		} catch (err) {
			const action = await handleWaitError(err);
			if (action === "retry") continue;
			break;
		}

		throwIfFatal(recheck);

		if (recheck?.ready) {
			return;
		}

		lastReason = recheck?.reason ?? "unknown";
		if (!(await sleepRemaining())) break;
	}

	const safeUrl = redactLog(sanitizeSingleLine(lastUrl, 300));
	throw new Error(
		`waitForAppScreenReady: timeout ${timeoutMs}ms (auth=${String(auth)}, reason=${lastReason}, url=${safeUrl})`,
	);
}

/** Inline ESM boot script khởi chạy programmatic `startLmsServer` từ
 * `apps/lms/scripts/serve-lms.mjs` với `distDir` cô lập. Đọc `process.argv.slice(2)`
 * vì `process.argv[1]` luôn là sentinel `"design-compare-lms"` để guard
 * `isDirectRun` trong `serve-lms.mjs` luôn là `false` (#939). */
export const SERVE_LMS_BOOT_SCRIPT = [
	'import { pathToFileURL } from "node:url";',
	"const [modPath, distDir, host, port] = process.argv.slice(2);",
	"const portNum = Number(port);",
	'if (!modPath || !distDir || !host || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) { throw new Error("serve-lms boot args không hợp lệ"); }',
	"const { startLmsServer } = await import(pathToFileURL(modPath).href);",
	"startLmsServer({ distDir, host, port: portNum });",
].join(" ");

/** Tạo mảng argv cho `node` khởi chạy `startLmsServer({ distDir, host, port })`
 * với sentinel `"design-compare-lms"` ở `argv[1]` (chặn `serve-lms.mjs` tự gọi
 * `startLmsServer()` lần 2 qua `isDirectRun`). */
export function buildServeLmsBootArgs({
	modulePath,
	distDir,
	host = "127.0.0.1",
	port,
} = {}) {
	if (typeof modulePath !== "string" || modulePath.trim().length === 0) {
		throw new Error("modulePath không hợp lệ");
	}
	if (typeof distDir !== "string" || distDir.trim().length === 0) {
		throw new Error("distDir không hợp lệ");
	}
	if (typeof host !== "string" || host.trim().length === 0) {
		throw new Error("host không hợp lệ");
	}
	const validPort = validatePortValue("lmsPort", port);
	return [
		"--input-type=module",
		"-e",
		SERVE_LMS_BOOT_SCRIPT,
		"--",
		"design-compare-lms",
		modulePath,
		distDir,
		host,
		String(validPort),
	];
}

// ── log redact ───────────────────────────────────────────────────────────
const TOKEN_RE = /([?&]token=)[^\s&"']+/gi;
const RESET_TOKEN_RE = /(\/api\/auth\/reset-password\/)[^?\s"'&]+/gi;
const PAY_TOKEN_RE = /(\/pay\/)[A-Za-z0-9_-]{6,}/gi;
const ENCODED_TOKEN_RE = /((?:%3F|%26)token%3D)(?:(?!%26|%23)[^\s"'&])+/gi;
const ENCODED_RESET_TOKEN_RE =
	/(%2Fapi%2Fauth%2Freset-password%2F)(?:(?!%3F|%26|%23)[^\s"'&])+/gi;
const ENCODED_PAY_TOKEN_RE = /(%2Fpay%2F)[A-Za-z0-9_-]{6,}/gi;
const GH_BEARER_RE = /((?:x-access-token:|Bearer\s+))[^\s@"']+/gi;
const GH_PAT_RE =
	/\b(gh[pousr]_[A-Za-z0-9_]{10,}|github_pat_[A-Za-z0-9_]{10,})\b/g;

/** Redact capability token (verify/reset/pay/GitHub, cả dạng thường lẫn percent-encoded) khỏi log (#546, #987). */
export function redactLog(s) {
	return String(s ?? "")
		.replace(TOKEN_RE, "$1[redacted]")
		.replace(RESET_TOKEN_RE, "$1[redacted]")
		.replace(PAY_TOKEN_RE, "$1[redacted]")
		.replace(ENCODED_TOKEN_RE, "$1[redacted]")
		.replace(ENCODED_RESET_TOKEN_RE, "$1[redacted]")
		.replace(ENCODED_PAY_TOKEN_RE, "$1[redacted]")
		.replace(GH_BEARER_RE, "$1[redacted]")
		.replace(GH_PAT_RE, "$1[redacted]");
}

/** Processor chunk → buffer tail (≤maxBytes) đã redact; rawTail ~100 ký tự
 * để nối với chunk kế trước khi redact (tiền lệ #397 — token cắt ngang biên
 * chunk lẫn biên tail nên redact 2 lượt). Gọi không đối số để lấy tail. */
export function createLogCollector(maxBytes = 4_000) {
	let rawTail = "";
	let buf = "";
	const processor = (chunk) => {
		if (chunk === undefined) return buf;
		const raw = rawTail + chunk;
		rawTail = raw.slice(-100);
		buf = redactLog(redactLog(raw)).slice(-maxBytes);
		return buf;
	};
	return processor;
}

// ── port probing (dual-stack loopback) ───────────────────────────────────
const listenOnce = (srv, port, host) =>
	new Promise((resolve) => {
		const onError = (err) => {
			srv.removeListener("error", onError);
			resolve({ ok: false, code: err?.code });
		};
		srv.on("error", onError);
		srv.listen(port, host, () => {
			srv.removeListener("error", onError);
			resolve({ ok: true, code: null });
		});
	});

/** true khi cổng có thể bind trên CẢ 127.0.0.1 lẫn ::1 (::1 lỗi
 * EADDRNOTAVAIL/EAFNOSUPPORT coi như máy tắt IPv6 → không chặn). */
export async function isPortFreeOnLoopback(port) {
	const v4 = net.createServer();
	const r4 = await listenOnce(v4, port, "127.0.0.1");
	if (!r4.ok) return false;
	const v6 = net.createServer();
	const r6 = await listenOnce(v6, port, "::1");
	v4.close();
	if (r6.ok) v6.close();
	if (r6.ok) return true;
	return r6.code === "EADDRNOTAVAIL" || r6.code === "EAFNOSUPPORT";
}

/** Cấp một cổng trống dual-stack, tránh các cổng trong excludePorts.
 * TOCTOU còn lại (cổng bị chiếm sau khi trả) do caller xử lý qua retry
 * (`--strictPort` fail → thử lại). */
export async function probeFreePort({ excludePorts } = {}) {
	const taken =
		excludePorts instanceof Set ? excludePorts : new Set(excludePorts ?? []);
	for (let attempt = 0; attempt < 10; attempt++) {
		const v4 = net.createServer();
		const r4 = await listenOnce(v4, 0, "127.0.0.1");
		if (!r4.ok) continue;
		const port = v4.address().port;
		if (taken.has(port)) {
			v4.close();
			continue;
		}
		const v6 = net.createServer();
		const r6 = await listenOnce(v6, port, "::1");
		if (r6.ok) {
			v4.close();
			v6.close();
			return port;
		}
		v4.close();
		if (r6.code === "EADDRNOTAVAIL" || r6.code === "EAFNOSUPPORT") return port;
		// ::1 đã có người nghe (dual-stack chiếm cổng) → thử cổng khác
	}
	throw new Error(
		"probeFreePort: 10 lần thử không tìm được cổng trống dual-stack",
	);
}

function createHoldServer() {
	const sockets = new Set();
	const srv = net.createServer((socket) => {
		sockets.add(socket);
		socket.on("error", () => {});
		socket.once("close", () => sockets.delete(socket));
		socket.destroy();
	});
	return { srv, sockets };
}

function closeServerQuietly(srv, sockets) {
	if (!srv) return Promise.resolve();
	if (sockets) {
		for (const s of sockets) s.destroy();
	}
	return new Promise((resolve) => {
		try {
			srv.close(() => resolve());
		} catch {
			resolve();
		}
	});
}

/** Cấp và GIỮ CHỖ một cổng trống dual-stack (127.0.0.1 + ::1 khi khả dụng) cho
 * tới khi caller gọi `release()`. Hủy ngay mọi kết nối TCP lọt vào cổng đang
 * giữ chỗ để `srv.close()` không bao giờ bị treo deadlock (`net.Server` không
 * có `closeAllConnections`). Dùng để đóng cửa sổ TOCTOU trong thời gian build
 * bundle trước khi spawn tiến trình thật (#939). */
export async function reserveFreePort({ excludePorts } = {}) {
	const taken =
		excludePorts instanceof Set ? excludePorts : new Set(excludePorts ?? []);
	for (let attempt = 0; attempt < 10; attempt += 1) {
		const h4 = createHoldServer();
		const r4 = await listenOnce(h4.srv, 0, "127.0.0.1");
		if (!r4.ok) {
			await closeServerQuietly(h4.srv, h4.sockets);
			continue;
		}
		h4.srv.on("error", () => {});
		const port = h4.srv.address().port;
		if (taken.has(port)) {
			await closeServerQuietly(h4.srv, h4.sockets);
			continue;
		}
		const h6 = createHoldServer();
		const r6 = await listenOnce(h6.srv, port, "::1");
		if (r6.ok || r6.code === "EADDRNOTAVAIL" || r6.code === "EAFNOSUPPORT") {
			const heldV6 = r6.ok ? h6 : null;
			if (heldV6) {
				heldV6.srv.on("error", () => {});
			} else {
				await closeServerQuietly(h6.srv, h6.sockets);
			}
			let releasePromise = null;
			const release = () => {
				if (!releasePromise) {
					releasePromise = Promise.all([
						closeServerQuietly(h4.srv, h4.sockets),
						heldV6
							? closeServerQuietly(heldV6.srv, heldV6.sockets)
							: Promise.resolve(),
					]).then(() => {});
				}
				return releasePromise;
			};
			return { port, release };
		}
		await closeServerQuietly(h4.srv, h4.sockets);
		await closeServerQuietly(h6.srv, h6.sockets);
	}
	throw new Error(
		"reserveFreePort: 10 lần thử không giữ được cổng trống dual-stack",
	);
}

// ── design-v2 fingerprint ────────────────────────────────────────────────
export function isDesignV2Fingerprint({ rootHtml, artModuleSource }) {
	return (
		typeof rootHtml === "string" &&
		rootHtml.includes('<div id="root"></div>') &&
		typeof artModuleSource === "string" &&
		artModuleSource.includes("TeacherDesk")
	);
}

async function readBodyCapped(res, maxBytes) {
	const declared = Number(res.headers.get("content-length") ?? 0);
	if (declared > maxBytes)
		throw new Error(`body quá lớn (${declared} > ${maxBytes})`);
	const reader = res.body.getReader();
	const chunks = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > maxBytes) {
			await reader.cancel().catch(() => {});
			throw new Error(`body quá lớn (> ${maxBytes})`);
		}
		chunks.push(Buffer.from(value));
	}
	return Buffer.concat(chunks).toString("utf8");
}

/** Probe chữ ký design-v2: chặn redirect (SSRF) + trần 256KiB (OOM). */
export async function verifyDesignV2Server(
	baseUrl,
	{ timeoutMs = 3_000, maxBytes = 256 * 1024 } = {},
) {
	const init = { redirect: "error", signal: AbortSignal.timeout(timeoutMs) };
	try {
		const [rootRes, artRes] = await Promise.all([
			fetch(`${baseUrl}/`, init),
			fetch(`${baseUrl}/src/lib/art.tsx`, init),
		]);
		if (!rootRes.ok || !artRes.ok)
			return { ok: false, reason: `HTTP ${rootRes.status}/${artRes.status}` };
		const rootHtml = await readBodyCapped(rootRes, maxBytes);
		const artModuleSource = await readBodyCapped(artRes, maxBytes);
		if (!isDesignV2Fingerprint({ rootHtml, artModuleSource }))
			return { ok: false, reason: "nội dung không khớp chữ ký design-v2" };
		return { ok: true };
	} catch (err) {
		return { ok: false, reason: String(err?.message ?? err) };
	}
}

// ── pngjs nạp không đụng lockfile ────────────────────────────────────────
/** Ưu tiên chuỗi phụ thuộc harness đã sở hữu (apps/e2e → @playwright/test →
 * playwright-core/lib/utilsBundle), fallback root `e2e` → pngjs. */
export function loadPngJs(rootDir) {
	try {
		const e2eRequire = createRequire(
			path.join(rootDir, "apps/e2e/package.json"),
		);
		const pwEntry = e2eRequire.resolve("@playwright/test");
		const utils = createRequire(pwEntry)("playwright-core/lib/utilsBundle");
		if (typeof utils?.PNG?.sync?.read === "function")
			return { PNG: utils.PNG, source: "playwright-core" };
	} catch {
		/* fallback */
	}
	try {
		const rootRequire = createRequire(path.join(rootDir, "package.json"));
		const e2eEntry = rootRequire.resolve("e2e");
		const { PNG } = createRequire(e2eEntry)("pngjs");
		return { PNG, source: "pngjs" };
	} catch (err) {
		throw new Error(
			`Không nạp được pngjs (thử playwright-core/lib/utilsBundle rồi root e2e): ${err.message}`,
		);
	}
}

// ── pixel sanity check ───────────────────────────────────────────────────
/** Giải mã PNG buffer và đánh giá trắng/rỗng:
 * - nonWhiteRatio: tỷ lệ pixel khác trắng sau khi alpha-composite lên nền trắng
 *   (ảnh trong suốt 100% → trắng 100% → bị chặn).
 * - nonDominantRatio: 1 − tỷ lệ bucket màu chủ đạo (quantize 5 bit/kênh RGBA)
 *   → chặn ảnh đồng màu (trắng lẫn tối) lẫn ảnh trắng 99.x% chỉ có viền/badge
 *   góc nhỏ (< 1% pixel khác màu chủ đạo; min thực đo trên ảnh thật là 4.36%). */
export function inspectPngBuffer(
	buf,
	PNG,
	{ minNonWhiteRatio = 0.001, minNonDominantRatio = 0.01 } = {},
) {
	let png;
	try {
		png = PNG.sync.read(buf);
	} catch (err) {
		return { ok: false, reason: `PNG hỏng: ${err.message}` };
	}
	const { width, height, data } = png;
	const total = width * height;
	if (total === 0) return { ok: false, reason: "PNG rỗng", width, height };
	let nonWhite = 0;
	const buckets = new Map();
	for (let i = 0; i < data.length; i += 4) {
		const r = data[i];
		const g = data[i + 1];
		const b = data[i + 2];
		const a = data[i + 3];
		const alpha = a / 255;
		const er = Math.round(r * alpha + 255 * (1 - alpha));
		const eg = Math.round(g * alpha + 255 * (1 - alpha));
		const eb = Math.round(b * alpha + 255 * (1 - alpha));
		if (er < 250 || eg < 250 || eb < 250) nonWhite += 1;
		const key = ((r >> 3) << 11) | ((g >> 3) << 6) | ((b >> 3) << 1) | (a >> 7);
		buckets.set(key, (buckets.get(key) ?? 0) + 1);
	}
	let maxBucket = 0;
	for (const count of buckets.values())
		if (count > maxBucket) maxBucket = count;
	const nonWhiteRatio = nonWhite / total;
	const nonDominantRatio = (total - maxBucket) / total;
	const ok =
		nonWhiteRatio >= minNonWhiteRatio &&
		nonDominantRatio >= minNonDominantRatio;
	return { ok, nonWhiteRatio, nonDominantRatio, width, height };
}

/** Kiểm tra ảnh chụp; trắng/rỗng → xoá file khỏi .state/raw rồi throw (fail
 * loud, không để ảnh hỏng poison cache raw cho lần chạy sau). */
export async function assertNonBlankPngFile(filePath, PNG, opts) {
	let buf;
	try {
		buf = await readFile(filePath);
	} catch (err) {
		await rm(filePath, { force: true }).catch(() => {});
		throw new Error(`Không đọc được PNG ${filePath}: ${err.message}`);
	}
	const res = inspectPngBuffer(buf, PNG, opts);
	if (!res.ok) {
		await rm(filePath, { force: true });
		const detail =
			res.nonWhiteRatio === undefined
				? res.reason
				: `nonWhite=${(res.nonWhiteRatio * 100).toFixed(3)}% nonDominant=${(res.nonDominantRatio * 100).toFixed(3)}%`;
		throw new Error(`Ảnh chụp trắng/rỗng (${filePath}): ${detail}`);
	}
	return res;
}

// ── compose staleness ────────────────────────────────────────────────────
/** true khi cần (ghi đè) compose: force, outFile chưa có, hoặc có input
 * mới hơn outFile (so sánh mtimeMs nghiêm `>`). Không input tồn tại → false
 * (caller tự xử lý lỗi thiếu raw bắt buộc). */
export function shouldCompose(outFile, inputFiles, { force = false } = {}) {
	const stats = [];
	for (const f of inputFiles) {
		try {
			stats.push(statSync(f));
		} catch {
			/* input chưa có */
		}
	}
	if (stats.length === 0) return false;
	if (force) return true;
	let outStat;
	try {
		outStat = statSync(outFile);
	} catch {
		return true;
	}
	return Math.max(...stats.map((s) => s.mtimeMs)) > outStat.mtimeMs;
}

// ── private state dir ────────────────────────────────────────────────────
/** Tạo (hoặc ép lại) mode 0o700 cho thư mục chứa state nhạy cảm — mkdir với
 * mode là no-op khi thư mục đã tồn tại từ lần chạy cũ. */
export function ensurePrivateDir(dir) {
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	chmodSync(dir, 0o700);
	return dir;
}

// ── process group helpers ────────────────────────────────────────────────
const groupAlive = (pgid) => {
	try {
		process.kill(-pgid, 0);
		return true;
	} catch {
		return false;
	}
};

/** Backstop đồng bộ cho handler 'exit': SIGKILL thẳng vào -pgid. Caller phải
 * chỉ truyền pgid của child CÒN SỐNG (đã thoát/reap → PGID có thể tái chế). */
export function killProcessGroupSync(pgid) {
	if (!Number.isInteger(pgid) || pgid <= 1) return;
	try {
		process.kill(-pgid, "SIGKILL");
	} catch {
		/* group đã tan */
	}
}

/** SIGTERM → poll tới graceMs → SIGKILL cho cả process group (POSIX). */
export async function killProcessGroup(
	pgid,
	{ graceMs = 3_000, pollMs = 100 } = {},
) {
	if (!Number.isInteger(pgid) || pgid <= 1) return;
	if (!groupAlive(pgid)) return;
	try {
		process.kill(-pgid, "SIGTERM");
	} catch {
		return;
	}
	const deadline = Date.now() + graceMs;
	while (Date.now() < deadline) {
		if (!groupAlive(pgid)) return;
		await new Promise((resolve) => setTimeout(resolve, pollMs));
	}
	if (!groupAlive(pgid)) return;
	try {
		process.kill(-pgid, "SIGKILL");
	} catch {
		return;
	}
	const hardDeadline = Date.now() + 2_000;
	while (groupAlive(pgid) && Date.now() < hardDeadline)
		await new Promise((resolve) => setTimeout(resolve, 50));
}

/** Spawn bất đồng bộ KHÔNG shell, nhóm tiến trình riêng (detached), thu log
 * redact, timeout tự leo thang kill cả group. */
export function spawnAsync(
	cmd,
	args,
	{ cwd, env, timeoutMs = 0, onChild, onCleanup } = {},
) {
	return new Promise((resolve, reject) => {
		let child;
		try {
			child = spawn(cmd, args, {
				cwd,
				env,
				detached: process.platform !== "win32",
				stdio: ["ignore", "pipe", "pipe"],
			});
		} catch (err) {
			reject(err);
			return;
		}
		onChild?.(child);
		const collect = createLogCollector();
		child.stdout.on("data", (d) => collect(String(d)));
		child.stderr.on("data", (d) => collect(String(d)));
		let timer = null;
		let settled = false;
		let timedOut = false;
		const finish = (fn, value) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			onCleanup?.();
			fn(value);
		};
		if (timeoutMs > 0) {
			timer = setTimeout(() => {
				timedOut = true;
				void killProcessGroup(child.pid, { graceMs: 1_000 }).then(() => {
					finish(
						reject,
						new Error(
							`timeout ${timeoutMs}ms chạy ${cmd}\n--- log ---\n${collect()}`,
						),
					);
				});
			}, timeoutMs);
		}
		child.on("error", (err) => finish(reject, err));
		child.on("exit", (code, signal) => {
			if (timedOut) {
				finish(
					reject,
					new Error(
						`timeout ${timeoutMs}ms chạy ${cmd}\n--- log ---\n${collect()}`,
					),
				);
				return;
			}
			finish(resolve, { code, signal, log: collect() });
		});
	});
}
