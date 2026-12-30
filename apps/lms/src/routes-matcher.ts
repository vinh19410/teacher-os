/**
 * Page where an invited owner or class teacher accepts. Same value as
 * `STAFF_INVITATION_PATH` in the API contract, repeated here so the Worker and
 * the entry bundle do not carry the contract's schemas.
 */
export const STAFF_INVITATION_ROUTE = "/staff-invitation";

/**
 * Known exact routes served by the unified LMS gateway at root.
 */
export const VALID_LMS_EXACT_ROUTES: Record<string, true> = {
	"/": true,
	"/login": true,
	"/forgot-password": true,
	"/reset-password": true,
	"/verify-email": true,
	[STAFF_INVITATION_ROUTE]: true,
};

/**
 * Known dynamic single-segment route prefixes at the unified LMS root.
 */
export const VALID_LMS_DYNAMIC_PREFIXES: readonly string[] = ["/pay/"];

/**
 * Known exact routes of `apps/web`, served under both `/teacher` and `/admin`.
 */
export const VALID_TEACHER_EXACT_ROUTES: Record<string, true> = {
	"/": true,
	"/login": true,
	"/verify-email": true,
	"/forgot-password": true,
	"/reset-password": true,
	"/dashboard": true,
	"/attendance": true,
	"/profile": true,
	"/changelog": true,
	"/reports": true,
	"/schedule": true,
	"/tuition": true,
	"/debts": true,
	"/assignments": true,
	"/assignments/new": true,
	"/assignments/preview": true,
	"/assignments/packs": true,
	"/assignments/tests/new": true,
	"/assignments/tests/preview": true,
	"/grading": true,
	"/classes": true,
	"/students": true,
	"/people": true,
	"/feedback": true,
	"/notifications": true,
	"/leads": true,
	"/placement-test": true,
	"/courses": true,
	"/syllabus": true,
	"/vocab": true,
	"/analytics": true,
	"/materials": true,
	"/templates": true,
};

/**
 * Known dynamic single-segment route prefixes of `apps/web`.
 */
export const VALID_TEACHER_DYNAMIC_PREFIXES: readonly string[] = [
	"/assignments/",
	"/assignments/tests/",
	"/assignments/packs/",
	"/classes/",
	"/grading/",
	"/students/",
	"/people/",
	"/feedback/",
	"/feedback/platform-forms/",
	"/syllabus/",
	"/tuition/",
	"/vocab/groups/",
];

/** Mount prefix of the platform console (`apps/admin`). */
export const PLATFORM_PREFIX = "/platform";

/** Mount prefix of the teacher app (`apps/web`). */
export const TEACHER_PREFIX = "/teacher";

/**
 * Mount prefix of the center owner's portal: the second build of `apps/web`.
 * The platform console was served here before it moved to `/platform`.
 */
export const CENTER_PREFIX = "/admin";

/**
 * Who owns each first path segment the console once had under `/admin`. Old
 * links to a `platform` route are redirected; a `center` route belongs to the
 * owner's portal, which itself sends super admins on to `/platform`.
 */
export const FORMER_CONSOLE_ROUTE_OWNERS: Readonly<
	Record<string, "platform" | "center">
> = {
	"": "center",
	login: "center",
	"forgot-password": "center",
	"reset-password": "center",
	feedback: "center",
	register: "platform",
	centers: "platform",
	library: "platform",
	maintenance: "platform",
	"teacher-ui": "platform",
	zoom: "platform",
};

export function matchesSegmentPrefix(
	pathname: string,
	prefix: string,
): boolean {
	return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isPlatformPath(pathname: string): boolean {
	return matchesSegmentPrefix(pathname, PLATFORM_PREFIX);
}

/**
 * Maps `/admin` and `/admin/*` to the same path under `/platform`; `null` for
 * every other path, including look-alikes such as `/administrator`. Only for
 * the legacy `admin.<domain>` host, where every path meant the console.
 */
export function resolveFormerAdminPath(pathname: string): string | null {
	return matchesSegmentPrefix(pathname, CENTER_PREFIX)
		? `${PLATFORM_PREFIX}${pathname.slice(CENTER_PREFIX.length)}`
		: null;
}

/**
 * Maps an old console link on the LMS host to `/platform`; `null` when the
 * path belongs to the center portal or is not under `/admin`.
 */
export function resolveFormerConsolePath(pathname: string): string | null {
	const target = resolveFormerAdminPath(pathname);
	const segment = pathname.split("/")[2] ?? "";
	return target !== null &&
		Object.hasOwn(FORMER_CONSOLE_ROUTE_OWNERS, segment) &&
		FORMER_CONSOLE_ROUTE_OWNERS[segment] === "platform"
		? target
		: null;
}

const STATIC_ASSET_PREFIXES = [
	"/assets/",
	`${TEACHER_PREFIX}/assets/`,
	`${CENTER_PREFIX}/assets/`,
	"/student/assets/",
	`${PLATFORM_PREFIX}/assets/`,
] as const;

const STATIC_ASSET_EXT_REGEX =
	/\.(?:js|mjs|cjs|css|png|jpg|jpeg|gif|webp|svg|ico|woff|woff2|ttf|eot|otf|json|webmanifest|map|txt|xml|wasm|mp3)$/i;

/**
 * Vite hashed build assets under `assets/` with an 8-char content hash and an
 * immutable static asset extension (excludes `.html`, `.json`, `.txt`, etc.).
 */
const HASHED_BUILD_ASSET_REGEX =
	/-[A-Za-z0-9_-]{8}\.(?:js|mjs|css|woff2?|ttf|eot|otf|svg|png|jpe?g|gif|webp|ico|wasm|mp3)$/i;

const KNOWN_PUBLIC_ASSETS: Record<string, true> = {
	"/sw.js": true,
	"/registerSW.js": true,
	"/dev-sw.js": true,
	"/robots.txt": true,
	"/theme-init.js": true,
	"/favicon.ico": true,
	"/logo.png": true,
	"/manifest.webmanifest": true,
};

function stripQueryAndHash(pathname: string): string {
	return pathname.split("?")[0].split("#")[0];
}

function normalizeRoutePath(pathname: string): string {
	return stripQueryAndHash(pathname).replace(/\/+$/, "") || "/";
}

function matchesDynamicPrefix(
	normalized: string,
	prefixes: readonly string[],
): boolean {
	for (const prefix of prefixes) {
		if (normalized.startsWith(prefix) && normalized.length > prefix.length) {
			const sub = normalized.slice(prefix.length);
			if (!sub.includes("/")) {
				return true;
			}
		}
	}
	return false;
}

/**
 * Blocks hidden dotfiles (e.g. `/.env`, `/.git`) and path traversal (`..`)
 * while allowing `/.well-known/*`.
 */
export function isDotFilePath(pathname: string): boolean {
	let decoded: string;
	try {
		decoded = decodeURIComponent(pathname);
	} catch {
		decoded = pathname;
	}

	if (decoded.includes("..")) {
		return true;
	}

	const segments = decoded.split("/").filter(Boolean);
	return segments.some(
		(segment) => segment.startsWith(".") && segment !== ".well-known",
	);
}

/**
 * Identifies static bundle/public assets that must be served directly from ASSETS.
 */
export function isStaticAssetPath(pathname: string): boolean {
	if (isDotFilePath(pathname)) {
		return false;
	}

	const normalized = stripQueryAndHash(pathname);

	if (STATIC_ASSET_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
		return true;
	}

	if (KNOWN_PUBLIC_ASSETS[normalized]) {
		return true;
	}

	return STATIC_ASSET_EXT_REGEX.test(normalized);
}

/**
 * Returns true only for Vite content-hashed build assets under an `assets/`
 * prefix — safe for long-lived `immutable` and edge caching when status is 200.
 */
export function isHashedBuildAssetPath(pathname: string): boolean {
	if (isDotFilePath(pathname)) {
		return false;
	}

	const normalized = stripQueryAndHash(pathname);
	if (!STATIC_ASSET_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
		return false;
	}

	const fileName = normalized.split("/").pop() ?? "";
	return HASHED_BUILD_ASSET_REGEX.test(fileName);
}

/**
 * Checks whether a sub-path (with the mount prefix stripped) is a route of `apps/web`.
 */
export function isValidTeacherSubRoute(subPath: string): boolean {
	if (isDotFilePath(subPath)) {
		return false;
	}

	const normalized = normalizeRoutePath(subPath);
	if (VALID_TEACHER_EXACT_ROUTES[normalized]) {
		return true;
	}

	return matchesDynamicPrefix(normalized, VALID_TEACHER_DYNAMIC_PREFIXES);
}

/**
 * The invitation page is never stored by a cache and never sent as a referrer.
 */
export function isStaffInvitationPath(pathname: string): boolean {
	return normalizeRoutePath(pathname) === STAFF_INVITATION_ROUTE;
}

/**
 * Checks whether a root pathname is a valid unified LMS gateway route.
 */
export function isValidLmsRootRoute(pathname: string): boolean {
	if (isDotFilePath(pathname)) {
		return false;
	}

	const normalized = normalizeRoutePath(pathname);
	if (VALID_LMS_EXACT_ROUTES[normalized]) {
		return true;
	}

	return matchesDynamicPrefix(normalized, VALID_LMS_DYNAMIC_PREFIXES);
}

/**
 * Standalone static HTML pages under `apps/lms/public` served directly from
 * `ASSETS` (bypassing SPA shells). Maps normalized route paths to their
 * canonical directory asset path ending with `/`.
 */
export const STATIC_PUBLIC_HTML_PAGES: Record<string, string> = {
	"/games/communication-english-level-2":
		"/games/communication-english-level-2/",
	"/games/communication-english-level-2/index.html":
		"/games/communication-english-level-2/",
};

/**
 * Resolves a request pathname to the canonical `ASSETS` path for a
 * registered standalone static HTML page, or `null` if none matches.
 */
export function resolveStaticPublicHtmlPath(pathname: string): string | null {
	if (isDotFilePath(pathname)) {
		return null;
	}
	const normalized = normalizeRoutePath(pathname);
	return STATIC_PUBLIC_HTML_PAGES[normalized] ?? null;
}
