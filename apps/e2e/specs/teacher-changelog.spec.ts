import { expect, type Page, test } from "@playwright/test";
import { signUpViaApi } from "./helpers";

async function expectNoHorizontalOverflow(page: Page) {
	const overflow = await page.evaluate(
		() =>
			document.documentElement.scrollWidth -
			document.documentElement.clientWidth,
	);
	expect(overflow).toBeLessThanOrEqual(1);
}

test("giáo viên mở /teacher/changelog qua sidebar, VersionBadge, reload trực tiếp và lọc URL", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await signUpViaApi(page);

	// 1. Điều hướng từ sidebar
	await page
		.locator("aside.sidebar")
		.getByRole("link", { name: "Nhật ký cập nhật", exact: true })
		.click();
	await expect(page).toHaveURL(/\/teacher\/changelog$/);
	await expect(
		page.getByRole("heading", { level: 1, name: "Nhật ký cập nhật" }),
	).toBeVisible();
	await expect(page.getByText("Mới nhất", { exact: true })).toBeVisible();

	// 2. Quay lại dashboard rồi bấm VersionBadge để điều hướng tới /teacher/changelog
	await page
		.locator("aside.sidebar")
		.getByRole("link", { name: "Tổng quan" })
		.click();
	await expect(page).toHaveURL(/\/teacher\/dashboard$/);
	await page.getByTestId("app-version").click();
	await expect(page).toHaveURL(/\/teacher\/changelog$/);
	await expect(
		page.getByRole("heading", { level: 1, name: "Nhật ký cập nhật" }),
	).toBeVisible();

	// 3. Direct reload với query filter trả 200 và giữ nguyên bộ lọc
	const reloadResponse = await page.goto(
		"/teacher/changelog?type=fixed&q=zoom",
	);
	expect(reloadResponse?.status()).toBe(200);
	await expect(
		page.getByRole("heading", { level: 1, name: "Nhật ký cập nhật" }),
	).toBeVisible();
	await expect(page.getByLabel("Tìm trong nhật ký cập nhật")).toHaveValue(
		"zoom",
	);
	await expect(page.getByRole("button", { name: "Sửa lỗi" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);

	// 4. Xóa bộ lọc và kiểm tra không tràn ngang trên 4 viewport + Light/Dark
	await page.getByRole("button", { name: "Xóa bộ lọc" }).click();
	await expect(page).toHaveURL(/\/teacher\/changelog$/);

	for (const vp of [
		{ width: 1440, height: 900 },
		{ width: 768, height: 1024 },
		{ width: 375, height: 812 },
		{ width: 320, height: 568 },
	]) {
		await page.setViewportSize(vp);
		await expectNoHorizontalOverflow(page);
	}

	// Kiểm tra Dark mode không tràn ngang và toggle hoạt động
	const themeSwitch = page.getByRole("switch", { name: "Giao diện tối" });
	await themeSwitch.click();
	await expect(themeSwitch).toHaveAttribute("aria-checked", "true");
	await expectNoHorizontalOverflow(page);
});

test("mobile < 1024px: bấm VersionBadge khi đang ở /teacher/changelog tự đóng drawer", async ({
	page,
}) => {
	await page.setViewportSize({ width: 375, height: 812 });
	await signUpViaApi(page);
	await page.goto("/teacher/changelog");

	const menuBtn = page.locator("button[aria-label='Mở điều hướng']");
	const drawer = page.locator("aside.sidebar");
	await menuBtn.click();
	await expect(drawer).toBeVisible();

	await drawer.getByTestId("app-version").click();
	await expect(drawer).toBeHidden();
	await expect(page).toHaveURL(/\/teacher\/changelog$/);
});
