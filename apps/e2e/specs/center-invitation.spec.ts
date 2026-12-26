import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
	type APIRequestContext,
	type Browser,
	type BrowserContext,
	expect,
	type Page,
	test,
} from "@playwright/test";
import {
	adminSignInViaUi,
	ensureAdminAccount,
	expectNoHorizontalOverflow,
	readVerificationEmails,
	seedUserViaE2e,
} from "./helpers";
import { ADMIN_BASE_URL, API_ORIGIN, LMS_ORIGIN } from "./origins";

const PASSWORD = "password-8chars";
const INVITATION_PAGE = `${LMS_ORIGIN}/staff-invitation`;
const CAPTURE_POT = process.env.E2E_CAPTURE_POT === "1";
const REPORT_DIR = resolve(process.cwd(), "../../plans/reports");
const VIEWPORTS = [
	{ name: "desktop", width: 1440, height: 900 },
	{ name: "tablet", width: 768, height: 1024 },
	{ name: "mobile", width: 375, height: 812 },
] as const;

function unique(prefix: string): string {
	return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Kiểm tràn ngang ở ba khung hình; chụp cả sáng lẫn tối khi được yêu cầu. */
async function checkViewports(page: Page, name: string): Promise<void> {
	const before = page.viewportSize();
	for (const viewport of VIEWPORTS) {
		await page.setViewportSize(viewport);
		await expectNoHorizontalOverflow(page, `${name} ${viewport.name}`);
		if (!CAPTURE_POT) continue;
		mkdirSync(REPORT_DIR, { recursive: true });
		for (const theme of ["light", "dark"] as const) {
			await page.evaluate(
				(dark) => document.documentElement.classList.toggle("dark", dark),
				theme === "dark",
			);
			await page.screenshot({
				path: resolve(
					REPORT_DIR,
					`centers-${name}-${viewport.name}-${theme}.png`,
				),
				fullPage: true,
				animations: "disabled",
			});
		}
		await page.evaluate(() =>
			document.documentElement.classList.remove("dark"),
		);
	}
	if (before) await page.setViewportSize(before);
}

/** Thư mới nhất gửi tới `email` thỏa điều kiện, chờ tới khi có. */
async function latestMail(
	email: string,
	pick: (text: string, url: string) => string | undefined,
	after = 0,
): Promise<{ value: string; count: number }> {
	let found: { value: string; count: number } | undefined;
	await expect(async () => {
		const values = (await readVerificationEmails())
			.filter((mail) => mail.to.toLowerCase() === email.toLowerCase())
			.map((mail) => pick(mail.text ?? "", mail.url ?? ""))
			.filter((value): value is string => value !== undefined);
		expect(values.length).toBeGreaterThan(after);
		found = { value: values.at(-1) ?? "", count: values.length };
	}).toPass({ timeout: 15_000 });
	if (!found) throw new Error(`no mail for ${email}`);
	return found;
}

const invitationLink = (email: string, after = 0) =>
	latestMail(
		email,
		(text) => /https?:\/\/\S+\/staff-invitation#token=[\w-]+/.exec(text)?.[0],
		after,
	);
const verificationLink = (email: string) =>
	latestMail(email, (_text, url) =>
		url.includes("/verify-email?") ? url : undefined,
	);
const resetLink = (email: string) =>
	latestMail(email, (_text, url) =>
		url.includes("/reset-password/") ? url : undefined,
	);

/** Ghi lại mọi địa chỉ trình duyệt gọi tới, để chứng minh token không nằm trong đó. */
function recordUrls(context: BrowserContext): string[] {
	const urls: string[] = [];
	context.on("request", (request) => {
		urls.push(request.url(), request.headers().referer ?? "");
	});
	return urls;
}

function expectTokenNeverSent(urls: string[], link: string): void {
	const token = link.split("#token=")[1] ?? "";
	expect(token.length).toBeGreaterThan(20);
	expect(urls.length).toBeGreaterThan(0);
	expect(urls.filter((url) => url.includes(token))).toEqual([]);
}

async function openAdminConsole(
	browser: Browser,
	request: APIRequestContext,
): Promise<Page> {
	await ensureAdminAccount(request);
	const page = await (await browser.newContext()).newPage();
	await adminSignInViaUi(page);
	await page.getByRole("link", { name: "Trung tâm", exact: true }).click();
	await expect(
		page.getByRole("heading", { name: "Trung tâm", exact: true }),
	).toBeVisible();
	return page;
}

async function createCenter(admin: Page, name: string): Promise<void> {
	await admin.getByRole("button", { name: "Tạo trung tâm" }).click();
	const dialog = admin.getByRole("dialog", { name: "Tạo trung tâm" });
	await dialog.getByLabel("Tên trung tâm").fill(name);
	await checkViewports(admin, "create");
	await dialog.getByRole("button", { name: "Tạo trung tâm" }).click();
	await expect(admin.getByRole("heading", { name, level: 1 })).toBeVisible();
	await expect(admin).toHaveURL(new RegExp(`^${ADMIN_BASE_URL}/centers/.+`));
}

async function invite(
	admin: Page,
	email: string,
	role: "owner" | "class_teacher",
): Promise<string> {
	await admin.getByRole("button", { name: "Mời nhân sự" }).click();
	const dialog = admin.getByRole("dialog", { name: "Mời nhân sự" });
	await dialog.getByLabel("Email").fill(email);
	await dialog.getByLabel("Vai trò").selectOption(role);
	await checkViewports(admin, "invite");
	await dialog.getByRole("button", { name: "Gửi lời mời" }).click();
	await expect(dialog).toBeHidden();
	await expect(
		admin.getByTestId("center-invitation").filter({ hasText: email }),
	).toContainText("Chờ nhận");
	return (await invitationLink(email)).value;
}

function apiPost(context: BrowserContext, path: string, data: object) {
	return context.request.post(`${API_ORIGIN}${path}`, {
		data,
		headers: { "Content-Type": "application/json", Origin: LMS_ORIGIN },
	});
}

async function hasSession(context: BrowserContext): Promise<boolean> {
	const response = await context.request.get(
		`${API_ORIGIN}/api/auth/get-session`,
	);
	expect(response.status()).toBe(200);
	return Boolean((await response.json())?.user);
}

test.describe("Trung tâm và lời mời nhân sự", () => {
	test.setTimeout(150_000);

	test("người đăng ký trước mất quyền; chủ hộp thư nhận, bị ngưng rồi được khôi phục", async ({
		browser,
		request,
	}) => {
		const centerName = unique("Trung tâm Một");
		const email = `${unique("owner")}@test.local`;

		const strangerContext = await browser.newContext();
		const signUp = await apiPost(strangerContext, "/api/auth/sign-up/email", {
			name: "Người Lạ",
			email,
			password: PASSWORD,
			callbackURL: `${LMS_ORIGIN}/verify-email?verified=ok`,
		});
		expect(signUp.status()).toBe(200);
		expect(await hasSession(strangerContext)).toBe(true);

		const admin = await openAdminConsole(browser, request);
		await createCenter(admin, centerName);
		const link = await invite(admin, email, "owner");

		// Chủ hộp thư mở link khi chưa đăng nhập.
		const ownerContext = await browser.newContext();
		const urls = recordUrls(ownerContext);
		const owner = await ownerContext.newPage();
		const response = await owner.goto(link);
		expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
		expect(response?.headers()["cache-control"]).toContain("no-store");
		await expect(
			owner.getByRole("heading", { name: `Lời mời vào ${centerName}` }),
		).toBeVisible();
		expect(owner.url()).toBe(INVITATION_PAGE);
		await checkViewports(owner, "invitation-sign-in");
		await owner.getByRole("button", { name: "Đăng nhập" }).click();
		await expect(owner).toHaveURL(
			`${LMS_ORIGIN}/login?returnUrl=%2Fstaff-invitation`,
		);

		// Thư xác minh của lượt đăng ký kia nằm trong hộp thư của chủ email.
		const mailTab = await ownerContext.newPage();
		await mailTab.goto((await verificationLink(email)).value);
		await expect(mailTab.getByText("Email đã được xác thực")).toBeVisible();
		await mailTab.close();

		await owner.reload();
		const acceptButton = owner.getByRole("button", { name: "Nhận lời mời" });
		await expect(acceptButton).toBeVisible();
		expect(owner.url()).toBe(INVITATION_PAGE);
		await expect(owner.getByText(email)).toBeVisible();
		await expect(owner.getByText("Khi bạn nhận, mọi cách")).toBeVisible();
		await checkViewports(owner, "invitation-ready");
		await acceptButton.focus();
		await owner.keyboard.press("Enter");
		const done = owner.getByRole("heading", {
			name: `Bạn đã vào ${centerName}`,
		});
		await expect(done).toBeFocused();
		await expect(owner.getByText("đã bị gỡ")).toBeVisible();
		await checkViewports(owner, "invitation-accepted");
		await owner.getByRole("button", { name: "Vào trung tâm" }).click();
		await expect(owner).toHaveURL(/\/teacher\//);
		await expect(owner.getByText(centerName).first()).toBeVisible();
		expectTokenNeverSent(urls, link);

		// Mật khẩu và phiên của người đăng ký trước không còn dùng được.
		expect(await hasSession(strangerContext)).toBe(false);
		const signIn = await apiPost(strangerContext, "/api/auth/sign-in/email", {
			email,
			password: PASSWORD,
		});
		expect(signIn.status()).toBe(401);
		const stranger = await strangerContext.newPage();
		await stranger.goto(link);
		await expect(stranger.getByText("Lời mời này đã được nhận.")).toBeVisible();

		// Ngưng chủ cuối cùng phải xác nhận hai lần.
		await admin.reload();
		const member = admin
			.getByTestId("center-member")
			.filter({ hasText: email });
		await member.getByRole("button", { name: /^Ngưng / }).click();
		const dialog = admin.getByRole("dialog");
		await expect(dialog).toContainText("trong tối đa 5 phút");
		await dialog.getByLabel("Lý do").fill("Kiểm thử ngưng thành viên");
		await dialog.getByRole("button", { name: "Ngưng", exact: true }).click();
		await expect(dialog).toContainText("Đây là chủ trung tâm cuối cùng");
		await checkViewports(admin, "suspend");
		await dialog
			.getByRole("button", { name: "Vẫn ngưng chủ cuối cùng" })
			.click();
		await expect(member).toContainText("Đang bị ngưng");
		await expect(member).toContainText("Kiểm thử ngưng thành viên");
		await checkViewports(admin, "center-detail");
		expect(await hasSession(ownerContext)).toBe(false);

		// Chủ hộp thư đặt mật khẩu mới qua email, vào lại thì thấy đang bị ngưng.
		const returning = await (await browser.newContext()).newPage();
		await returning.goto("/forgot-password");
		await returning.locator("#forgot-email").fill(email);
		await returning
			.getByRole("button", { name: "Gửi liên kết đặt lại" })
			.click();
		await returning.goto((await resetLink(email)).value);
		const newPassword = `${PASSWORD}-new`;
		await returning.getByLabel(/^Mật khẩu mới/).fill(newPassword);
		await returning.getByLabel(/^Nhập lại mật khẩu/).fill(newPassword);
		await returning.locator("#reset-password-form [type='submit']").click();
		await returning.getByRole("link", { name: "Quay lại đăng nhập" }).click();
		await returning.locator("#signin-email").fill(email);
		await returning.locator("#signin-password").fill(newPassword);
		await returning.locator("#panel-signin [type='submit']").click();
		await expect(
			returning.getByRole("heading", { name: "Tài khoản đang bị tạm ngưng" }),
		).toBeVisible();
		await checkViewports(returning, "blocked-suspended");

		await member.getByRole("button", { name: /^Khôi phục / }).click();
		await expect(member).not.toContainText("Đang bị ngưng");
		await returning.getByRole("button", { name: "Kiểm tra lại" }).click();
		await expect(returning.getByText(centerName).first()).toBeVisible();
	});

	test("người mới đăng ký từ trang lời mời, xác minh email ở tab khác", async ({
		browser,
		request,
	}) => {
		const centerName = unique("Trung tâm Hai");
		const email = `${unique("teacher")}@test.local`;
		const admin = await openAdminConsole(browser, request);
		await createCenter(admin, centerName);
		await admin.goto(`${ADMIN_BASE_URL}/centers`);
		await admin.getByRole("link", { name: centerName }).click();
		const link = await invite(admin, email, "class_teacher");

		const context = await browser.newContext();
		const urls = recordUrls(context);
		const page = await context.newPage();
		await page.goto(link);
		await page.getByRole("button", { name: "Tạo tài khoản" }).click();
		await expect(
			page.getByRole("heading", { name: "Tạo tài khoản" }),
		).toBeVisible();
		await checkViewports(page, "login-from-invitation");
		await page.locator("#signup-name").fill("Giáo Viên Mới");
		await page.locator("#signup-email").fill(email);
		await page.locator("#signup-password").fill(PASSWORD);
		await page.locator("#signup-confirm-password").fill(PASSWORD);
		await page.locator("#signup-accept-terms").check();
		await page.locator("#panel-signup [type='submit']").click();

		// Về thẳng trang lời mời, không qua phần thiết lập của học viên.
		await expect(page).toHaveURL(INVITATION_PAGE);
		await expect(
			page.getByRole("button", { name: "Tôi đã xác minh" }),
		).toBeVisible();
		await checkViewports(page, "invitation-unverified");

		const mailTab = await context.newPage();
		await mailTab.goto((await verificationLink(email)).value);
		await expect(
			mailTab.getByText(/quay lại tab đang mở lời mời/),
		).toBeVisible();
		await mailTab
			.getByRole("button", { name: "Tiếp tục nhận lời mời" })
			.click();
		await expect(
			mailTab.getByRole("heading", { name: "Mở lại link trong email lời mời" }),
		).toBeVisible();
		await checkViewports(mailTab, "invitation-missing");
		await mailTab.close();

		await page.bringToFront();
		await page.getByRole("button", { name: "Tôi đã xác minh" }).click();
		await page.getByRole("button", { name: "Nhận lời mời" }).click();
		await page.getByRole("button", { name: "Vào trung tâm" }).click();
		await expect(page).toHaveURL(/\/teacher\//);
		await expect(page.getByText(centerName).first()).toBeVisible();
		expectTokenNeverSent(urls, link);

		await admin.goto(`${ADMIN_BASE_URL}/centers`);
		await expect(
			admin.getByTestId("center-card").filter({ hasText: centerName }),
		).toBeVisible();
		await checkViewports(admin, "center-list");
	});

	test("sai tài khoản, hủy đăng nhập Google, link cũ, link bị thu hồi và link hết hạn", async ({
		browser,
		request,
	}) => {
		const email = `${unique("invited")}@test.local`;
		const other = `${unique("other")}@test.local`;
		await seedUserViaE2e(request, {
			email: other,
			role: "student",
			name: "Tài Khoản Khác",
		});
		const admin = await openAdminConsole(browser, request);
		await createCenter(admin, unique("Trung tâm Ba"));
		const firstLink = await invite(admin, email, "owner");
		await checkViewports(admin, "center-pending");
		const intakeButton = admin.getByRole("button", {
			name: "Đặt làm nơi nhận mặc định",
		});
		await intakeButton.click();
		await expect(admin.getByRole("dialog")).toContainText("có công tắc riêng");
		await checkViewports(admin, "default-intake");
		await admin.keyboard.press("Escape");
		await expect(admin.getByRole("dialog")).toBeHidden();
		await expect(intakeButton).toBeFocused();

		const context = await browser.newContext();
		const page = await context.newPage();
		const signIn = await apiPost(context, "/api/auth/sign-in/email", {
			email: other,
			password: PASSWORD,
		});
		expect(signIn.status()).toBe(200);
		await page.goto(firstLink);
		await expect(page.getByText(/bằng email khác/)).toBeVisible();
		await expect(page.getByText(other)).toBeVisible();
		await checkViewports(page, "invitation-wrong-account");
		await expect(
			page.getByRole("button", { name: "Nhận lời mời" }),
		).toHaveCount(0);
		await page
			.getByRole("button", { name: "Đăng xuất để dùng email khác" })
			.click();
		const loginUrl = `${LMS_ORIGIN}/login?returnUrl=%2Fstaff-invitation`;
		await expect(page).toHaveURL(loginUrl);

		// Bấm hủy ở trang của Google rồi quay về vẫn còn dấu hiệu lời mời.
		await page.route("https://accounts.google.com/**", (route) => {
			const google = new URL(route.request().url());
			const back = new URL(`${API_ORIGIN}/api/auth/callback/google`);
			back.searchParams.set("error", "access_denied");
			back.searchParams.set("state", google.searchParams.get("state") ?? "");
			return route.fulfill({
				status: 302,
				headers: { Location: back.toString() },
			});
		});
		await page.getByRole("button", { name: "Tiếp tục với Google" }).click();
		await expect(page.getByText(/Đăng nhập Google thất bại/)).toBeVisible();
		await expect(page).toHaveURL(loginUrl);

		const row = admin
			.getByTestId("center-invitation")
			.filter({ hasText: email });
		await row.getByRole("button", { name: /^Gửi lại/ }).click();
		const secondLink = (await invitationLink(email, 1)).value;
		expect(secondLink).not.toBe(firstLink);

		await page.goto(firstLink);
		await expect(
			page.getByText(/đã được thay bằng link mới hơn/),
		).toBeVisible();

		try {
			const inEightDays = new Date(Date.now() + 8 * 86_400_000);
			await request.post(`${API_ORIGIN}/__e2e/clock`, {
				data: { nowIso: inEightDays.toISOString() },
			});
			// Cùng trang, chỉ khác phần sau dấu `#`: trình duyệt không tải lại.
			await page.goto(secondLink);
			await expect(page.getByText("Lời mời đã hết hạn.")).toBeVisible();
			expect(page.url()).toBe(INVITATION_PAGE);
		} finally {
			await request.post(`${API_ORIGIN}/__e2e/clock`, {
				data: { nowIso: null },
			});
		}

		await row.getByRole("button", { name: /^Thu hồi/ }).click();
		await admin
			.getByRole("dialog")
			.getByRole("button", { name: "Thu hồi" })
			.click();
		await expect(row).toContainText("Đã thu hồi");
		// Token của link hết hạn đã bị xóa khỏi tab, nên phải mở lại link.
		await page.reload();
		await expect(
			page.getByRole("heading", { name: "Mở lại link trong email lời mời" }),
		).toBeVisible();
		await page.goto(secondLink);
		await expect(page.getByText("Lời mời này đã bị thu hồi.")).toBeVisible();
		await checkViewports(page, "invitation-revoked");
	});
});
