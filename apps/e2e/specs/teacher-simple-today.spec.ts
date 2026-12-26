/** Trang Hôm nay và link thẳng tới buổi học: một lần bấm là tới đúng buổi, địa
 * chỉ trang giữ buổi đang chọn, và link dùng được ở cả hai giao diện. */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
	type APIRequestContext,
	expect,
	type Page,
	test,
} from "@playwright/test";
import {
	ADMIN_EMAIL,
	ADMIN_PASSWORD,
	addDaysISO,
	ensureAdminAccount,
	expectNoHorizontalOverflow,
	signUpViaApi,
	vietnamTodayISO,
} from "./helpers";
import { seedDatedClass } from "./helpers-dated-class";
import { API_ORIGIN, LMS_ORIGIN } from "./origins";

const SHOT_DIR = process.env.POT_SCREENSHOT_DIR;
const VIEWPORTS = [
	{ name: "desktop", width: 1440, height: 900 },
	{ name: "tablet", width: 768, height: 1024 },
	{ name: "mobile", width: 375, height: 812 },
] as const;
const JSON_HEADERS = {
	Origin: LMS_ORIGIN,
	"Content-Type": "application/json",
};

const dayMonth = (iso: string) => `${iso.slice(8)}/${iso.slice(5, 7)}`;

async function shoot(page: Page, name: string) {
	if (!SHOT_DIR) return;
	mkdirSync(SHOT_DIR, { recursive: true });
	const setDark = (dark: boolean) =>
		page.evaluate(
			(on) => document.documentElement.classList.toggle("dark", on),
			dark,
		);
	for (const dark of [false, true]) {
		await setDark(dark);
		await page.screenshot({
			path: resolve(SHOT_DIR, `${name}${dark ? "-dark" : ""}.png`),
			animations: "disabled",
		});
	}
	await setDark(false);
}

/** `request` có cookie riêng nên phiên admin không đè phiên giáo viên của `page`. */
async function useSimpleInterface(
	request: APIRequestContext,
	teacherEmail: string,
) {
	await ensureAdminAccount(request);
	const signIn = await request.post(`${API_ORIGIN}/api/auth/sign-in/email`, {
		headers: JSON_HEADERS,
		data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
	});
	expect(signIn.status()).toBe(200);
	const list = await request.get(`${API_ORIGIN}/api/admin/teacher-ui`);
	const { teachers } = (await list.json()) as {
		teachers: { userId: string; email: string }[];
	};
	const teacher = teachers.find((t) => t.email === teacherEmail.toLowerCase());
	const update = await request.put(
		`${API_ORIGIN}/api/admin/teacher-ui/${teacher?.userId}`,
		{ headers: JSON_HEADERS, data: { mode: "simple" } },
	);
	expect(update.status()).toBe(200);
}

/** Lớp có buổi tuần trước, hôm nay và tuần sau. Ca kéo dài cả ngày để buổi hôm
 * nay luôn đang diễn ra, bất kể test chạy lúc mấy giờ. */
async function seedClassMeetingToday(page: Page, teacherEmail: string) {
	const today = vietnamTodayISO();
	const classId = await seedDatedClass(page, {
		name: "Lớp dạy hôm nay",
		startDate: addDaysISO(today, -7),
		sessionsTotal: 3,
		schedule: { start: "00:00", end: "23:59" },
		students: { teacherEmail, names: ["Học viên An", "Học viên Bình"] },
	});
	return {
		classId,
		today,
		lastWeek: addDaysISO(today, -7),
		nextWeek: addDaysISO(today, 7),
	};
}

const sessionTitle = (page: Page) =>
	page.getByTestId("session-detail").getByRole("heading", { level: 2 });

test("giao diện gọn: từ Hôm nay bấm một lần tới đúng buổi và đúng hộp điểm danh", async ({
	page,
	request,
}) => {
	test.setTimeout(120_000);
	const teacherEmail = await signUpViaApi(page);
	const { classId, today, lastWeek, nextWeek } = await seedClassMeetingToday(
		page,
		teacherEmail,
	);
	await useSimpleInterface(request, teacherEmail);

	await page.goto("/teacher/dashboard");
	const focus = page.getByTestId("today-focus");
	await expect(focus).toContainText("Lớp dạy hôm nay");
	await expect(page.getByTestId("today-task-homework")).toBeVisible();
	// Buổi tuần trước chưa điểm danh nên cả hai học viên đều cần kiểm tra.
	await page
		.getByTestId("today-task-risk")
		.getByRole("button", { name: /Học viên An/ })
		.click();
	await expect(
		page.getByRole("dialog", { name: "Chi tiết học viên" }),
	).toContainText(dayMonth(lastWeek));
	await page.keyboard.press("Escape");
	for (const viewport of VIEWPORTS) {
		await page.setViewportSize(viewport);
		await expectNoHorizontalOverflow(page, `Hôm nay ${viewport.name}`);
		await shoot(page, `today-${viewport.name}`);
	}
	await page.setViewportSize(VIEWPORTS[0]);

	await focus.getByRole("link", { name: "Vào buổi dạy" }).click();
	await expect(page).toHaveURL(
		new RegExp(`/teacher/classes/${classId}\\?session=${today}$`),
	);
	await expect(sessionTitle(page)).toContainText(dayMonth(today));

	// Chọn buổi khác thì địa chỉ đổi theo, nên tải lại vẫn ở buổi đó.
	await page.getByTestId(`session-select-${nextWeek}`).click();
	await expect(page).toHaveURL(new RegExp(`session=${nextWeek}$`));
	await page.reload();
	await expect(sessionTitle(page)).toContainText(dayMonth(nextWeek));

	await page.goto("/teacher/dashboard");
	await page
		.getByTestId("today-session-row")
		.getByRole("link", { name: /Lớp dạy hôm nay/ })
		.first()
		.click();
	await expect(sessionTitle(page)).toContainText(dayMonth(today));

	await page.goto("/teacher/dashboard");
	await focus.getByRole("link", { name: "Điểm danh" }).click();
	const dialog = page.getByRole("dialog", {
		name: new RegExp(`Điểm danh.*${dayMonth(today)}`),
	});
	await expect(dialog).toContainText("Học viên An");
	await dialog.getByRole("button", { name: "Đóng" }).last().click();
	await expect(dialog).toBeHidden();
	await expect(page).toHaveURL(new RegExp(`\\?session=${today}$`));

	// Việc còn sót của tuần trước cũng mở thẳng hộp điểm danh của buổi đó.
	await page.goto("/teacher/dashboard");
	await page
		.getByTestId("today-task-attendance")
		.getByRole("link", { name: new RegExp(dayMonth(lastWeek)) })
		.click();
	await expect(
		page.getByRole("dialog", {
			name: new RegExp(`Điểm danh.*${dayMonth(lastWeek)}`),
		}),
	).toBeVisible();
});

test("giao diện gọn: trang lớp có 4 tab, link tab cũ mở đúng nội dung và không tràn ngang", async ({
	page,
	request,
}) => {
	test.setTimeout(120_000);
	const teacherEmail = await signUpViaApi(page);
	const { classId, today } = await seedClassMeetingToday(page, teacherEmail);
	await useSimpleInterface(request, teacherEmail);

	const pages = [
		{ query: `session=${today}`, tab: "Buổi học" },
		{ query: "tab=curriculum", tab: "Buổi học" },
		{ query: "tab=assignments", tab: "Bài tập" },
		{ query: "tab=stats", tab: "Bài tập" },
		{ query: "tab=notes", tab: "Học viên" },
		{ query: "tab=vocab", tab: "Học liệu" },
	];
	for (const { query, tab } of pages) {
		await page.setViewportSize(VIEWPORTS[0]);
		await page.goto(`/teacher/classes/${classId}?${query}`);
		await expect(page.getByRole("tab", { name: tab })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		await expect(page.getByRole("tab")).toHaveCount(4);
		await expect(page).toHaveURL(new RegExp(`\\?${query}$`));
		for (const viewport of VIEWPORTS) {
			await page.setViewportSize(viewport);
			await expectNoHorizontalOverflow(page, `${query} ${viewport.name}`);
			await shoot(
				page,
				`class-${query.replace(/=.*-.*|=/g, "-")}-${viewport.name}`,
			);
		}
	}

	// Trên điện thoại link thẳng mở luôn chi tiết buổi, vẫn quay về được danh sách.
	await page.goto(`/teacher/classes/${classId}?session=${today}`);
	await expect(sessionTitle(page)).toBeVisible();
	await page.getByRole("button", { name: "Danh sách buổi" }).click();
	await expect(page.getByTestId(`session-select-${today}`)).toBeVisible();

	// Thao tác quản lý lớp nằm trong menu Thêm và dùng được bằng bàn phím.
	await page.getByTestId("class-more-actions").focus();
	await page.keyboard.press("Enter");
	await expect(
		page.getByRole("menuitem", { name: "Tạm dừng lớp" }),
	).toBeVisible();
	await shoot(page, "class-more-menu-mobile");
	await page.getByRole("menuitem", { name: "Chỉnh sửa" }).click();
	const editDialog = page.getByRole("dialog");
	await expect(editDialog.locator(":focus")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(editDialog).toBeHidden();
	await expect(page.getByTestId("class-more-actions")).toBeFocused();
});

test("giao diện đầy đủ: trang đầu giữ nguyên và link tới buổi vẫn mở đúng", async ({
	page,
}) => {
	const teacherEmail = await signUpViaApi(page);
	const { classId, today, lastWeek, nextWeek } = await seedClassMeetingToday(
		page,
		teacherEmail,
	);

	await page.goto("/teacher/dashboard");
	await expect(
		page.getByRole("heading", { name: "Lịch hôm nay" }),
	).toBeVisible();
	await expect(page.getByTestId("today-page")).toHaveCount(0);

	await page.goto(`/teacher/classes/${classId}?session=${lastWeek}`);
	await expect(page.getByRole("tab")).toHaveCount(7);
	await expect(sessionTitle(page)).toContainText(dayMonth(lastWeek));
	await page.getByTestId(`session-select-${nextWeek}`).click();
	await page.reload();
	await expect(sessionTitle(page)).toContainText(dayMonth(nextWeek));

	await page.goto(
		`/teacher/classes/${classId}?session=${today}&action=attendance`,
	);
	const dialog = page.getByRole("dialog", {
		name: new RegExp(`Điểm danh.*${dayMonth(today)}`),
	});
	await expect(dialog).toContainText("Học viên An");
	await dialog.getByRole("button", { name: "Đóng" }).last().click();
	await expect(page).toHaveURL(new RegExp(`\\?session=${today}$`));

	// Không mở bằng link thẳng thì chọn buổi không đụng tới địa chỉ trang.
	await page.goto(`/teacher/classes/${classId}`);
	await page.getByTestId(`session-select-${lastWeek}`).click();
	await expect(sessionTitle(page)).toContainText(dayMonth(lastWeek));
	await expect(page).toHaveURL(new RegExp(`/classes/${classId}$`));
});
