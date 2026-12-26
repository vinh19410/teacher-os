import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import {
	type APIRequestContext,
	type Browser,
	expect,
	type Page,
	test,
} from "@playwright/test";
import {
	ADMIN_EMAIL,
	adminSignInViaUi,
	ensureAdminAccount,
	expectNoHorizontalOverflow,
	seedUserViaE2e,
	signUpViaApi,
} from "./helpers";
import {
	ADMIN_BASE_URL,
	API_ORIGIN,
	CENTER_BASE_URL,
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	TEACHER_BASE_URL,
} from "./origins";

const PASSWORD = "password-8chars";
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

function unique(prefix: string): string {
	return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function checkViewports(page: Page, name: string): Promise<void> {
	const before = page.viewportSize();
	for (const viewport of VIEWPORTS) {
		await page.setViewportSize(viewport);
		await expectNoHorizontalOverflow(page, `${name} ${viewport.name}`);
		if (SHOT_DIR) {
			await page.screenshot({
				path: `${SHOT_DIR}/${name}-${viewport.name}.png`,
				animations: "disabled",
			});
		}
	}
	if (before) await page.setViewportSize(before);
}

async function signedInPage(
	browser: Browser,
	request: APIRequestContext,
	opts: { role: "teacher" | "student"; orgId?: string; memberRole?: string },
): Promise<{ page: Page; email: string }> {
	const email = `${unique(opts.memberRole ?? opts.role)}@test.local`;
	const user = await seedUserViaE2e(request, { email, role: opts.role });
	if (opts.orgId && opts.memberRole) {
		const client = createClient({ url: `file:${LOCAL_DB_PATH}` });
		try {
			await client.execute("PRAGMA busy_timeout = 5000;");
			await client.execute({
				sql: "INSERT INTO membership (id, org_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)",
				args: [
					crypto.randomUUID(),
					opts.orgId,
					user.id,
					opts.memberRole,
					Date.now(),
				],
			});
		} finally {
			client.close();
		}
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
	return { page: await context.newPage(), email };
}

/** Địa chỉ của mọi trang mà tab này đã mở, theo thứ tự. */
function recordPages(page: Page): string[] {
	const urls: string[] = [];
	page.on("request", (request) => {
		if (
			request.isNavigationRequest() &&
			request.frame() === page.mainFrame() &&
			request.url().startsWith(LMS_ORIGIN)
		) {
			urls.push(new URL(request.url()).pathname);
		}
	});
	return urls;
}

test.describe("Khu chủ trung tâm ở /admin", () => {
	test.setTimeout(150_000);

	test("chủ trung tâm vào /admin khi khu được bật, người khác được trả về đúng khu", async ({
		browser,
		request,
	}) => {
		await ensureAdminAccount(request);
		const admin = await (await browser.newContext()).newPage();
		await adminSignInViaUi(admin);
		await admin.goto(`${ADMIN_BASE_URL}/centers`);
		const centerName = unique("Trung tâm");
		await admin.getByRole("button", { name: "Tạo trung tâm" }).click();
		const createDialog = admin.getByRole("dialog", { name: "Tạo trung tâm" });
		await createDialog.getByLabel("Tên trung tâm").fill(centerName);
		await createDialog.getByRole("button", { name: "Tạo trung tâm" }).click();
		await expect(admin).toHaveURL(new RegExp(`^${ADMIN_BASE_URL}/centers/.+`));
		const orgId = decodeURIComponent(admin.url().split("/").at(-1) ?? "");

		const { page: owner, email: ownerEmail } = await signedInPage(
			browser,
			request,
			{ role: "teacher", orgId, memberRole: "owner" },
		);
		const { page: classTeacher } = await signedInPage(browser, request, {
			role: "teacher",
			orgId,
			memberRole: "class_teacher",
		});

		// Khu đang tắt: chủ trung tâm vẫn ở /teacher như trước nay.
		await owner.goto("/teacher/tuition?ky=year#top");
		await expect(owner.getByText(centerName).first()).toBeVisible();
		await expect(owner).toHaveURL(`${TEACHER_BASE_URL}/tuition?ky=year#top`);
		await owner.goto("/admin/tuition?ky=year#top");
		await expect(owner).toHaveURL(`${TEACHER_BASE_URL}/tuition?ky=year#top`);
		await expect(owner.getByText(centerName).first()).toBeVisible();
		await owner.goto("about:blank");

		await admin.reload();
		await admin.getByRole("button", { name: "Bật khu chủ trung tâm" }).click();
		const portalDialog = admin.getByRole("dialog");
		await expect(portalDialog).toContainText("/admin thay cho /teacher");
		await checkViewports(admin, "switch-dialog");
		await portalDialog
			.getByRole("button", { name: "Bật", exact: true })
			.click();
		await expect(portalDialog).toBeHidden();
		await expect(admin.getByText("Chủ dùng /admin")).toBeVisible();
		await checkViewports(admin, "center-detail");

		// Link cũ sang thẳng cùng trang, đúng một lần chuyển.
		const opened = recordPages(owner);
		await owner.goto("/teacher/tuition?ky=year#top");
		await expect(owner).toHaveURL(`${CENTER_BASE_URL}/tuition?ky=year#top`);
		await expect(owner.getByText("Khu chủ trung tâm").first()).toBeVisible();
		expect(opened).toEqual(["/teacher/tuition", "/admin/tuition"]);

		// Mở từ đầu trong tab mới: chỉ tải tài nguyên của khu này, không có lỗi.
		const fresh = await owner.context().newPage();
		const assets: string[] = [];
		const problems: string[] = [];
		fresh.on("pageerror", (error) => problems.push(error.message));
		fresh.on("response", (response) => {
			const url = new URL(response.url());
			if (url.origin === LMS_ORIGIN && url.pathname.includes("/assets/")) {
				assets.push(url.pathname);
			}
			if (response.status() >= 400) {
				problems.push(`${response.status()} ${response.url()}`);
			}
		});
		await fresh.goto("/admin/tuition");
		await expect(
			fresh.getByRole("heading", { name: /Doanh thu/ }).first(),
		).toBeVisible();
		await checkViewports(fresh, "owner-tuition");
		await fresh
			.getByRole("navigation", { name: "Điều hướng chính" })
			.getByRole("link", { name: "Lớp học", exact: true })
			.click();
		await expect(fresh).toHaveURL(new RegExp(`^${CENTER_BASE_URL}/classes`));
		await fresh.reload();
		await expect(fresh.getByText("Khu chủ trung tâm").first()).toBeVisible();
		await expect(fresh).toHaveURL(new RegExp(`^${CENTER_BASE_URL}/classes`));
		expect(assets.length).toBeGreaterThan(0);
		expect(assets.filter((path) => !path.startsWith("/admin/assets/"))).toEqual(
			[],
		);
		expect(problems).toEqual([]);
		await fresh.close();

		// Giáo viên đứng lớp cùng trung tâm và giáo viên thường về /teacher.
		const classTeacherOpened = recordPages(classTeacher);
		await classTeacher.goto("/admin/schedule");
		await expect(classTeacher).toHaveURL(
			new RegExp(`^${TEACHER_BASE_URL}/schedule`),
		);
		await expect(classTeacher.getByText(centerName).first()).toBeVisible();
		expect(classTeacherOpened).toEqual([
			"/admin/schedule",
			"/teacher/schedule",
		]);
		const invoices = await classTeacher.request.get(
			`${API_ORIGIN}/api/invoices`,
		);
		expect(invoices.status()).toBe(403);

		const legacy = await (await browser.newContext()).newPage();
		await signUpViaApi(legacy);
		await legacy.goto("/admin/tuition");
		await expect(legacy).toHaveURL(new RegExp(`^${TEACHER_BASE_URL}/tuition`));
		await expect(
			legacy.getByRole("heading", { name: /Doanh thu/ }).first(),
		).toBeVisible();

		// Hết phiên ở /admin: đăng nhập lại rồi về đúng trang đang mở.
		await owner.goto("about:blank");
		await owner.context().clearCookies();
		await owner.goto("/admin/tuition");
		await expect(owner).toHaveURL(
			`${LMS_ORIGIN}/login?returnUrl=${encodeURIComponent("/admin/tuition")}`,
		);
		await owner.locator("#signin-email").fill(ownerEmail);
		await owner.locator("#signin-password").fill(PASSWORD);
		await owner.locator("#panel-signin [type='submit']").click();
		await expect(owner).toHaveURL(new RegExp(`^${CENTER_BASE_URL}/tuition`));

		// Tắt khu: từ lần tải trang kế tiếp chủ trung tâm về /teacher.
		await admin.getByRole("button", { name: "Tắt khu chủ trung tâm" }).click();
		await admin
			.getByRole("dialog")
			.getByRole("button", { name: "Tắt", exact: true })
			.click();
		await expect(admin.getByRole("dialog")).toBeHidden();
		await owner.reload();
		await expect(owner.getByText("Chưa mở được khu làm việc")).toHaveCount(0);
		await expect(owner).toHaveURL(new RegExp(`^${TEACHER_BASE_URL}/tuition`));
	});

	test("link cũ của quản trị viên sang /platform, học viên về /student", async ({
		browser,
		request,
	}) => {
		await ensureAdminAccount(request);
		const admin = await (await browser.newContext()).newPage();
		await adminSignInViaUi(admin);
		await admin.goto("/admin/library/tests?page=2");
		await expect(admin).toHaveURL(
			new RegExp(`^${ADMIN_BASE_URL}/library/tests`),
		);
		// Trang chủ của cổng quản trị tự mở thư viện đề.
		await admin.goto("/admin");
		await expect(admin).toHaveURL(
			new RegExp(`^${ADMIN_BASE_URL}/library/tests`),
		);
		await expect(
			admin.getByRole("heading", { name: "Thư viện đề" }),
		).toBeVisible();
		await expect(admin.getByTestId("wrong-role-notice")).toHaveCount(0);

		// Hết phiên: bookmark /admin vẫn dẫn quản trị viên về /platform.
		await admin.goto("about:blank");
		await admin.context().clearCookies();
		await admin.goto("/admin");
		await expect(admin).toHaveURL(
			new RegExp(`^${LMS_ORIGIN}/login\\?returnUrl=`),
		);
		await admin.locator("#signin-email").fill(ADMIN_EMAIL);
		await admin.locator("#signin-password").fill(PASSWORD);
		await admin.locator("#panel-signin [type='submit']").click();
		await expect(admin).toHaveURL(
			new RegExp(`^${ADMIN_BASE_URL}/library/tests`),
		);

		const { page: student } = await signedInPage(browser, request, {
			role: "student",
		});
		await student.goto("/admin/tuition");
		await expect(student).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}`));
	});
});
