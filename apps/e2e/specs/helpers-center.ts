import { fileURLToPath } from "node:url";
import { createClient, type InStatement } from "@libsql/client";
import {
	type APIRequestContext,
	type Browser,
	expect,
	type Page,
} from "@playwright/test";
import { expectNoHorizontalOverflow, seedUserViaE2e } from "./helpers";
import { API_ORIGIN, LMS_ORIGIN } from "./origins";

export const PASSWORD = "password-8chars";
const LOCAL_DB_PATH = fileURLToPath(
	new URL("../local.db", import.meta.url).href,
);
/** Đặt thư mục này khi cần chụp ba khung hình làm bằng chứng. */
const SHOT_DIR = process.env.E2E_SHOT_DIR;
const VIEWPORTS = [
	{ name: "desktop", width: 1440, height: 900 },
	{ name: "tablet", width: 768, height: 1024 },
	{ name: "mobile", width: 375, height: 812 },
] as const;

export function unique(prefix: string): string {
	return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Ảnh nền sáng và nền tối; hộp thoại chụp đúng khung nhìn, trang chụp hết. */
async function saveShots(page: Page, path: string): Promise<void> {
	const fullPage =
		(await page.locator("[role=dialog], [role=alertdialog]").count()) === 0;
	for (const dark of [false, true]) {
		await page.evaluate(
			(on) => document.documentElement.classList.toggle("dark", on),
			dark,
		);
		await page.screenshot({
			path: `${path}${dark ? "-dark" : ""}.png`,
			animations: "disabled",
			fullPage,
		});
	}
	await page.evaluate(() => document.documentElement.classList.remove("dark"));
}

export async function checkViewports(page: Page, name: string): Promise<void> {
	const before = page.viewportSize();
	for (const viewport of VIEWPORTS) {
		await page.setViewportSize(viewport);
		// Biểu đồ giữ bề rộng cũ trong chốc lát sau khi đổi cỡ màn hình, nên chờ bố cục yên.
		await expect(() =>
			expectNoHorizontalOverflow(page, `${name} ${viewport.name}`),
		).toPass({ timeout: 3_000 });
		if (SHOT_DIR) await saveShots(page, `${SHOT_DIR}/${name}-${viewport.name}`);
	}
	if (before) await page.setViewportSize(before);
}

export async function signedInPage(
	browser: Browser,
	request: APIRequestContext,
	opts: {
		role: "teacher" | "student";
		orgId?: string;
		memberRole?: string;
		name?: string;
		/** Mặc định là một địa chỉ mới; học viên cần đúng email trong hồ sơ. */
		email?: string;
	},
): Promise<{ page: Page; email: string; userId: string }> {
	const email =
		opts.email ?? `${unique(opts.memberRole ?? opts.role)}@test.local`;
	const user = await seedUserViaE2e(request, {
		email,
		role: opts.role,
		name: opts.name,
	});
	if (opts.orgId && opts.memberRole) {
		await writeDb([
			{
				sql: "INSERT INTO membership (id, org_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)",
				args: [
					crypto.randomUUID(),
					opts.orgId,
					user.id,
					opts.memberRole,
					Date.now(),
				],
			},
		]);
	}
	const context = await browser.newContext();
	const signIn = await context.request.post(
		`${API_ORIGIN}/api/auth/sign-in/email`,
		{
			data: { email, password: PASSWORD },
			headers: { "Content-Type": "application/json", Origin: LMS_ORIGIN },
		},
	);
	expect(signIn.status()).toBe(200);
	return { page: await context.newPage(), email, userId: user.id };
}

export async function writeDb(statements: InStatement[]): Promise<void> {
	const client = createClient({ url: `file:${LOCAL_DB_PATH}` });
	try {
		await client.execute("PRAGMA busy_timeout = 5000;");
		await client.batch(statements, "write");
	} finally {
		client.close();
	}
}

/** Trung tâm đã bật khu chủ trung tâm, chưa có ai và chưa có dữ liệu. */
export async function seedCenter(name: string): Promise<string> {
	const orgId = crypto.randomUUID();
	await writeDb([
		{
			sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
			args: [orgId, name],
		},
		{
			sql: "INSERT INTO center (org_id, display_name, portal_enabled) VALUES (?, ?, 1)",
			args: [orgId, name],
		},
	]);
	return orgId;
}
