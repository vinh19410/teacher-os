import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import {
	adminSignInViaUi,
	ensureAdminAccount,
	expectNoHorizontalOverflow,
	signUpViaApi,
} from "./helpers";
import { API_ORIGIN } from "./origins";

const CAPTURE_POT = process.env.E2E_CAPTURE_POT === "1";
const REPORT_DIR = resolve(process.cwd(), "../../plans/reports");
const VIEWPORTS = [
	{ name: "desktop", width: 1440, height: 900 },
	{ name: "tablet", width: 768, height: 1024 },
	{ name: "mobile", width: 375, height: 812 },
] as const;

test.describe("Công tắc giao diện giáo viên (/platform/teacher-ui)", () => {
	test.setTimeout(90_000);

	test("đổi cho một giáo viên áp dụng ở lần tải sau, tắt cho tất cả đưa về giao diện cũ", async ({
		page,
		request,
		browser,
	}) => {
		const token = Date.now().toString(36);
		const teacherName = `Cô Giao Diện ${token}`;
		const teacherContext = await browser.newContext();
		const teacherPage = await teacherContext.newPage();
		await signUpViaApi(teacherPage, {
			name: teacherName,
			email: `ui-mode-${token}@e2e.local`,
		});
		const uiMode = async () => {
			const res = await teacherPage.request.get(`${API_ORIGIN}/api/kernel`);
			expect(res.status()).toBe(200);
			return (await res.json()).viewer.uiMode;
		};
		expect(await uiMode()).toBe("classic");

		await ensureAdminAccount(request);
		await adminSignInViaUi(page);
		await page.getByRole("link", { name: "Giao diện giáo viên" }).click();
		await expect(
			page.getByRole("heading", { name: "Giao diện giáo viên" }),
		).toBeVisible();

		const row = page
			.getByTestId("teacher-ui-row")
			.filter({ hasText: teacherName });
		await row.getByRole("button", { name: "Gọn" }).click();
		await expect(row.getByRole("button", { name: "Gọn" })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		expect(await uiMode()).toBe("simple");
		await expect(row.getByRole("button", { name: "Đầy đủ" })).toBeEnabled();

		for (const viewport of VIEWPORTS) {
			await page.setViewportSize(viewport);
			await expectNoHorizontalOverflow(page, `teacher-ui ${viewport.name}`);
			if (CAPTURE_POT) {
				mkdirSync(REPORT_DIR, { recursive: true });
				for (const dark of [false, true]) {
					await page.evaluate(
						(on) => document.documentElement.classList.toggle("dark", on),
						dark,
					);
					await page.screenshot({
						animations: "disabled",
						path: resolve(
							REPORT_DIR,
							`1362-teacher-ui-${viewport.name}${dark ? "-dark" : ""}.png`,
						),
					});
				}
				await page.evaluate(() =>
					document.documentElement.classList.remove("dark"),
				);
			}
		}

		await page.getByTestId("teacher-ui-disable-all").click();
		await expect(row.getByRole("button", { name: "Đầy đủ" })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		expect(await uiMode()).toBe("classic");
		await teacherContext.close();
	});
});
