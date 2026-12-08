import { expect, type Route, test } from "@playwright/test";
import { API_ORIGIN, LMS_ORIGIN, WEB_ORIGIN } from "./origins";

/**
 * Sign-in validation semantics (issue #114): empty fields must say
 * "required" (not sign-up format/length copy), and a short password must NOT
 * be client-blocked on sign-in — the client sends the request and the server
 * (better-auth) verifies credentials. The sign-up min-8 rule stays (case c).
 *
 * Each case is its own test() with a fresh page: after a failed submit,
 * TanStack Form keeps canSubmit=false until the next submit event (onSubmit
 * validators only run on submit), so a follow-up submit on the same page
 * would be silently dropped.
 *
 * Cross-origin fidelity (web :8001 → api :8000): every fulfilled route needs
 * CORS headers and an OPTIONS preflight answer — same contract as
 * auth-fail-loudly.spec.ts.
 */

const CORS_BASE = {
	"access-control-allow-origin": WEB_ORIGIN,
	"access-control-allow-credentials": "true",
};

function fulfillJson(route: Route, status: number, body: string) {
	if (route.request().method() === "OPTIONS") {
		return route.fulfill({
			status: 204,
			headers: {
				...CORS_BASE,
				"access-control-allow-headers": "content-type",
				"access-control-allow-methods": "POST",
			},
		});
	}
	return route.fulfill({
		status,
		headers: { "content-type": "application/json", ...CORS_BASE },
		body,
	});
}

async function openSignInTab(page: import("@playwright/test").Page) {
	await page.goto("/login");
	await page.getByRole("tab", { name: "Đăng nhập" }).click();
	await expect(page.locator("#panel-signin")).toBeVisible();
}

test("empty submit reports required fields, not sign-up copy (#114)", async ({
	page,
}) => {
	await openSignInTab(page);
	await page.locator("#panel-signin button[type='submit']").click();

	await expect(page.locator("#signin-email-error")).toHaveText(
		"Vui lòng nhập email",
	);
	await expect(page.locator("#signin-password-error")).toHaveText(
		"Vui lòng nhập mật khẩu",
	);
	await expect(page.locator("#signin-password-error")).not.toContainText(
		"8 ký tự",
	);
});

test("short password is not client-blocked; client sends the sign-in request with a trimmed email (#114)", async ({
	page,
}) => {
	let capturedPayload: {
		email?: string;
		password?: string;
		rememberMe?: boolean;
	} | null = null;
	await page.route("**/api/auth/sign-in/email", async (route) => {
		capturedPayload = route.request().postDataJSON();
		// 401 with a body lacking `message` so the toast falls back to the
		// generic copy — the assertion is toast presence, never its text.
		await fulfillJson(route, 401, '{"code":"INVALID_EMAIL_OR_PASSWORD"}');
	});

	await openSignInTab(page);
	await page.locator("#signin-email").fill("  signin-validation@test.local ");
	await page.locator("#signin-password").fill("abc");
	await page.locator("#panel-signin button[type='submit']").click();

	await expect(page.locator("[data-sonner-toast]").first()).toBeVisible();
	expect(capturedPayload).toEqual({
		email: "signin-validation@test.local",
		password: "abc",
		rememberMe: true,
	});
});

test("sign-up still enforces min 8 characters client-side (regression guard)", async ({
	page,
}) => {
	await page.goto("/login?tab=signup");
	await page.locator("#signup-name").fill("Validation Guard");
	await page.locator("#signup-email").fill("signup-guard@test.local");
	await page.locator("#signup-password").fill("abc");
	await page.locator("#signup-confirm-password").fill("abc");
	await page.locator("#signup-accept-terms").check();
	await page.locator("#panel-signup button[type='submit']").click();

	await expect(page.locator("#signup-password-error")).toHaveText(
		"Mật khẩu phải có ít nhất 8 ký tự",
	);
	await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
});

test("Ghi nhớ đăng nhập defaults to checked (400d cookie) and unchecking issues 30d cookie without dont_remember", async ({
	page,
}) => {
	const email = `e2e-remember-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@test.local`;
	const password = "password-8chars";

	const signUpRes = await page.request.post(
		`${API_ORIGIN}/api/auth/sign-up/email`,
		{
			data: { name: "Remember E2E", email, password },
			headers: { "Content-Type": "application/json", Origin: LMS_ORIGIN },
		},
	);
	expect(signUpRes.status()).toBe(200);
	await page.context().clearCookies();

	// 1. Default checked -> 400-day session cookie
	await openSignInTab(page);
	const checkbox = page.locator("#signin-remember-me");
	await expect(checkbox).toBeChecked();
	await page.locator("#signin-email").fill(email);
	await page.locator("#signin-password").fill(password);
	await page.locator("#panel-signin button[type='submit']").click();
	await expect(page).toHaveURL(/\/student/, { timeout: 30_000 });

	const cookies400 = await page.context().cookies(API_ORIGIN);
	const token400 = cookies400.find((c) =>
		c.name.endsWith("better-auth.session_token"),
	);
	expect(token400).toBeDefined();
	const nowSec = Date.now() / 1000;
	expect((token400?.expires ?? 0) - nowSec).toBeGreaterThan(390 * 86_400);
	expect(cookies400.some((c) => c.name.includes("dont_remember"))).toBe(false);

	// 2. Sign out clears session cleanly
	const signOutRes = await page.request.post(
		`${API_ORIGIN}/api/auth/sign-out`,
		{
			data: {},
			headers: { "Content-Type": "application/json", Origin: LMS_ORIGIN },
		},
	);
	expect(signOutRes.status()).toBe(200);
	const afterSignOut = await page.context().cookies(API_ORIGIN);
	expect(
		afterSignOut.some((c) => c.name.endsWith("better-auth.session_token")),
	).toBe(false);

	// 3. Unchecked -> 30-day session cookie without dont_remember
	await openSignInTab(page);
	await checkbox.uncheck();
	await expect(checkbox).not.toBeChecked();
	await page.locator("#signin-email").fill(email);
	await page.locator("#signin-password").fill(password);
	await page.locator("#panel-signin button[type='submit']").click();
	await expect(page).toHaveURL(/\/student/, { timeout: 30_000 });

	const cookies30 = await page.context().cookies(API_ORIGIN);
	const token30 = cookies30.find((c) =>
		c.name.endsWith("better-auth.session_token"),
	);
	expect(token30).toBeDefined();
	const remaining30 = (token30?.expires ?? 0) - Date.now() / 1000;
	expect(remaining30).toBeGreaterThan(25 * 86_400);
	expect(remaining30).toBeLessThan(35 * 86_400);
	expect(cookies30.some((c) => c.name.includes("dont_remember"))).toBe(false);
});
