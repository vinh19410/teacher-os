import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { adminSignInViaUi, ensureAdminAccount } from "./helpers";
import { ADMIN_BASE_URL } from "./origins";

const CAPTURE_POT = process.env.E2E_CAPTURE_POT === "1";
const VIEWPORTS = [
	{ name: "desktop", width: 1440, height: 900 },
	{ name: "tablet", width: 768, height: 1024 },
	{ name: "mobile", width: 375, height: 812 },
] as const;
const REPORT_DIR = resolve(process.cwd(), "../../plans/reports");

async function assertNoHorizontalOverflow(page: Page) {
	const overflow = await page.evaluate(
		() =>
			document.documentElement.scrollWidth >
			document.documentElement.clientWidth,
	);
	expect(overflow).toBe(false);
}

test.describe("Admin Zoom account pool (/platform/zoom)", () => {
	test.setTimeout(90_000);

	test("thêm, kiểm tra kết nối, sửa, bật/tắt, xóa tài khoản Zoom Pro và kiểm tra 3 viewport", async ({
		page,
		request,
	}) => {
		const token = Date.now().toString(36);
		const secretPlaintext = `e2e-zoom-secret-${token}-9f2a`;

		await ensureAdminAccount(request);
		await adminSignInViaUi(page);

		// Điều hướng qua sidebar "Tài khoản Zoom"
		await page.getByRole("link", { name: "Tài khoản Zoom" }).click();
		await expect(page).toHaveURL(new RegExp(`^${ADMIN_BASE_URL}/zoom/?$`));
		await expect(
			page.getByRole("heading", { name: "Tài khoản Zoom" }),
		).toBeVisible();

		// 1. Thêm tài khoản #1
		await page.getByTestId("zoom-add-button").click();
		await page.getByTestId("zoom-form-label").fill(`Zoom Pro #1 (${token})`);
		await page.getByTestId("zoom-form-account-id").fill(`acc-e2e-1-${token}`);
		await page.getByTestId("zoom-form-client-id").fill(`cid-e2e-1-${token}`);
		await page.getByTestId("zoom-form-client-secret").fill(secretPlaintext);
		await page.getByTestId("zoom-form-host-user").fill("me");
		await page.getByTestId("zoom-form-submit").click();

		await expect(page.getByText(`Zoom Pro #1 (${token})`)).toBeVisible();
		await expect(page.getByTestId("zoom-mode-banner")).toContainText(
			"Đang chạy chế độ Pool DB",
		);
		// Secret plaintext tuyệt đối không xuất hiện trong DOM
		const bodyText = await page.locator("body").innerText();
		expect(bodyText).not.toContain(secretPlaintext);
		await expect(page.getByTestId("zoom-secret-hint").first()).toContainText(
			"••••9f2a",
		);

		// 2. Kiểm tra kết nối -> Pro · Licensed
		const card = page
			.locator('[data-testid^="zoom-account-card-"]')
			.filter({ hasText: `Zoom Pro #1 (${token})` });
		await card.locator('[data-testid^="zoom-test-"]').click();
		await expect(card).toContainText("Pro · Licensed");

		// 3. Thêm tài khoản #2 (Basic warning) để có 2 card trên màn hình
		await page.getByTestId("zoom-add-button").click();
		await page.getByTestId("zoom-form-label").fill(`Zoom Backup #2 (${token})`);
		await page.getByTestId("zoom-form-account-id").fill(`acc-e2e-2-${token}`);
		await page.getByTestId("zoom-form-client-id").fill(`cid-e2e-2-${token}`);
		await page
			.getByTestId("zoom-form-client-secret")
			.fill(`sec-backup-${token}-3c1d`);
		await page.getByTestId("zoom-form-host-user").fill("basic@e2e.local");
		await page.getByTestId("zoom-form-submit").click();
		await expect(page.getByText(`Zoom Backup #2 (${token})`)).toBeVisible();

		const card2 = page
			.locator('[data-testid^="zoom-account-card-"]')
			.filter({ hasText: `Zoom Backup #2 (${token})` });
		await card2.locator('[data-testid^="zoom-test-"]').click();
		await expect(card2).toContainText("Basic · Giới hạn 40p");

		// 4. Tạm tắt rồi bật lại tài khoản #2
		await card2.locator('[data-testid^="zoom-toggle-"]').click();
		await expect(card2).toContainText("Tạm tắt");
		await card2.locator('[data-testid^="zoom-toggle-"]').click();
		await expect(card2).toContainText("Đang bật");

		// 5. Chỉnh sửa tên gợi nhớ tài khoản #1 (giữ nguyên secret cũ)
		await card.locator('[data-testid^="zoom-edit-"]').click();
		await page.getByTestId("zoom-form-label").fill(`Zoom Pro Chính (${token})`);
		await page.getByTestId("zoom-form-submit").click();
		await expect(page.getByText(`Zoom Pro Chính (${token})`)).toBeVisible();

		// 6. Kiểm tra focus bàn phím & responsive 3 viewport + chụp ảnh POT (light & dark)
		await page.getByTestId("zoom-add-button").focus();
		await expect(page.getByTestId("zoom-add-button")).toBeFocused();

		if (CAPTURE_POT) {
			mkdirSync(REPORT_DIR, { recursive: true });
			// Đợi Sonner toast tự ẩn (hoặc đóng hết toast) để ảnh chụp POT không bị che nút thao tác.
			await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, {
				timeout: 10_000,
			});
		}
		for (const vp of VIEWPORTS) {
			await page.setViewportSize({ width: vp.width, height: vp.height });
			await assertNoHorizontalOverflow(page);
			if (CAPTURE_POT) {
				await page.screenshot({
					path: resolve(REPORT_DIR, `1189-admin-zoom-${vp.name}.png`),
					fullPage: true,
				});
			}
		}
		await page.setViewportSize({ width: 320, height: 700 });
		await assertNoHorizontalOverflow(page);

		await page.setViewportSize({ width: 1440, height: 900 });
		if (CAPTURE_POT) {
			await page.evaluate(() => {
				document.documentElement.classList.add("dark");
			});
			await page.waitForTimeout(300);
			await assertNoHorizontalOverflow(page);
			await page.screenshot({
				path: resolve(REPORT_DIR, "1189-admin-zoom-desktop-dark.png"),
				fullPage: true,
				animations: "disabled",
			});
			await page.evaluate(() => {
				document.documentElement.classList.remove("dark");
			});
			await page.waitForTimeout(300);
		}

		// 7. Dọn sạch tài khoản E2E
		for (const label of [
			`Zoom Pro Chính (${token})`,
			`Zoom Backup #2 (${token})`,
		]) {
			const targetCard = page
				.locator('[data-testid^="zoom-account-card-"]')
				.filter({ hasText: label });
			await targetCard.locator('[data-testid^="zoom-delete-"]').click();
			await page.getByTestId("zoom-delete-confirm").click();
			await expect(targetCard).toHaveCount(0);
		}
	});
});
