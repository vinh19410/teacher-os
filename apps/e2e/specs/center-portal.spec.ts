import { expect, type Page, test } from "@playwright/test";
import {
	ADMIN_EMAIL,
	adminSignInViaUi,
	ensureAdminAccount,
	signUpViaApi,
} from "./helpers";
import {
	checkViewports,
	PASSWORD,
	signedInPage,
	unique,
	writeDb,
} from "./helpers-center";
import {
	ADMIN_BASE_URL,
	API_ORIGIN,
	CENTER_BASE_URL,
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	TEACHER_BASE_URL,
} from "./origins";

const NOT_FOUND = "Trang không tồn tại";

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
		// Trước khi biết tên trung tâm, tab đã mang tên của khu chứ không phải thương hiệu.
		const shell = await owner.request.get(`${CENTER_BASE_URL}/dashboard`);
		expect(await shell.text()).toContain("<title>Khu chủ trung tâm</title>");
		// Trang chỉ có ở khu này, mở nhầm từ địa chỉ /teacher.
		await owner.goto("/teacher/feedback/new?tu=link");
		await expect(owner).toHaveURL(`${CENTER_BASE_URL}/feedback/new?tu=link`);
		await owner.goto("/teacher/people");
		await expect(owner).toHaveURL(`${CENTER_BASE_URL}/people`);
		await expect(
			owner.getByRole("heading", { level: 1, name: "Giáo viên" }),
		).toBeVisible();
		await expect(owner).toHaveTitle(`${centerName} · Khu chủ trung tâm`);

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
		// Tiêu đề tab không được trở lại tên chung sau khi chuyển trang.
		await expect(
			fresh.getByRole("heading", { level: 1, name: "Lớp học" }),
		).toBeVisible();
		await fresh.waitForTimeout(500);
		expect(await fresh.title()).toBe(`${centerName} · Khu chủ trung tâm`);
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
		for (const path of ["/teacher/people", "/teacher/feedback"]) {
			await classTeacher.goto(path);
			await expect(classTeacher.getByText(NOT_FOUND)).toBeVisible();
			await expect(classTeacher).toHaveURL(`${LMS_ORIGIN}${path}`);
		}
		await expect(classTeacher).toHaveTitle(/^Cô Mỹ Dạy Tiếng Anh/);
		// Máy chủ lỗi thì chưa biết là ai: mời thử lại, chưa nói trang không tồn tại.
		await classTeacher.route("**/api/kernel", (route) =>
			route.fulfill({ status: 503, json: {} }),
		);
		for (const path of ["/teacher/people", "/teacher/feedback/new"]) {
			await classTeacher.goto(path);
			await expect(
				classTeacher.getByRole("button", { name: "Thử lại" }),
			).toBeVisible();
			await expect(classTeacher.getByText(NOT_FOUND)).toHaveCount(0);
		}
		await classTeacher.unroute("**/api/kernel");
		await classTeacher.getByRole("button", { name: "Thử lại" }).click();
		await expect(classTeacher.getByText(NOT_FOUND)).toBeVisible();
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

		// Hết phiên khi đang xem một hóa đơn: đăng nhập lại rồi về đúng trang đó.
		const invoiceId = crypto.randomUUID();
		await writeDb([
			{
				sql: "INSERT INTO student (id, org_id, name, created_at) VALUES (?, ?, 'Ngọc', ?)",
				args: [`student-${invoiceId}`, orgId, Date.now()],
			},
			{
				sql: `INSERT INTO invoice (id, org_id, student_id, enrollment_id, amount, status, due, note, date, type, method, paid_amount, created_at)
					VALUES (?, ?, ?, '', 1200000, 'pending', '', '', '', 'Học phí', '—', 0, ?)`,
				args: [invoiceId, orgId, `student-${invoiceId}`, Date.now()],
			},
		]);
		const invoicePath = `/admin/tuition/${invoiceId}?ky=year`;
		await owner.goto(invoicePath);
		await expect(owner.getByText("1.200.000").first()).toBeVisible();
		await owner.context().clearCookies();
		await owner.reload();
		await expect(owner).toHaveURL(
			`${LMS_ORIGIN}/login?returnUrl=${encodeURIComponent(invoicePath)}`,
		);
		await owner.locator("#signin-email").fill(ownerEmail);
		await owner.locator("#signin-password").fill(PASSWORD);
		await owner.locator("#panel-signin [type='submit']").click();
		await expect(owner).toHaveURL(`${LMS_ORIGIN}${invoicePath}`);
		await expect(owner.getByText("1.200.000").first()).toBeVisible();

		// Tắt khu: từ lần tải trang kế tiếp chủ trung tâm về /teacher.
		await admin.getByRole("button", { name: "Tắt khu chủ trung tâm" }).click();
		await admin
			.getByRole("dialog")
			.getByRole("button", { name: "Tắt", exact: true })
			.click();
		await expect(admin.getByRole("dialog")).toBeHidden();
		await owner.reload();
		await expect(owner.getByText("Chưa mở được khu làm việc")).toHaveCount(0);
		await expect(owner).toHaveURL(
			`${LMS_ORIGIN}${invoicePath.replace("/admin", "/teacher")}`,
		);

		// Trang chỉ có ở khu chủ trung tâm: về trang bắt đầu kèm lời giải thích.
		for (const path of ["/admin/people", "/admin/feedback/new"]) {
			await owner.goto(path);
			await expect(owner).toHaveURL(`${TEACHER_BASE_URL}/dashboard`);
			await expect(owner.getByTestId("wrong-role-notice")).toContainText(
				"chỉ có trong khu chủ trung tâm",
			);
		}
		await checkViewports(owner, "portal-off-notice");
		await owner.getByRole("button", { name: "Đã hiểu" }).click();
		await owner.reload();
		await expect(owner.getByTestId("wrong-role-notice")).toHaveCount(0);
		await owner.goto("/teacher/people");
		await expect(owner.getByText(NOT_FOUND)).toBeVisible();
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
		// Khảo sát nay có ở cả hai khu; link cũ của quản trị viên vẫn tới bản của mình.
		await admin.goto("/admin/feedback/form-cu?tab=results");
		await expect(admin).toHaveURL(
			`${ADMIN_BASE_URL}/feedback/form-cu?tab=results`,
		);
		await expect(admin.getByTestId("wrong-role-notice")).toHaveCount(0);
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
