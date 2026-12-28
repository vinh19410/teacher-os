import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { adminSignInViaUi, ensureAdminAccount } from "./helpers";
import { ADMIN_BASE_URL, ADMIN_ORIGIN, API_ORIGIN } from "./origins";

/**
 * Hồi quy layout bảng TestTable trên `/platform/library/tests` (#848):
 * `<span className="sr-only">Thao tác</span>` không được thoát khỏi wrapper
 * `overflow-x-auto` để kéo tràn `document.documentElement.scrollWidth` trên
 * viewport <= 768px, đồng thời bảng vẫn cuộn ngang nội bộ và giữ nguyên
 * accessible name "Thao tác".
 */

const CAPTURE_POT = process.env.E2E_CAPTURE_POT === "1";
const POT_PHASE: "before" | "after" =
	process.env.E2E_POT_PHASE === "before" ? "before" : "after";
const REPORT_DIR = fileURLToPath(
	new URL("../../../plans/reports", import.meta.url),
);

const VIEWPORTS = [
	{ name: "1440", width: 1440, height: 900 },
	{ name: "768", width: 768, height: 1024 },
	{ name: "375", width: 375, height: 812 },
	{ name: "320", width: 320, height: 568 },
] as const;

const THEMES = ["light", "dark"] as const;

async function waitForLayoutSettle(page: Page): Promise<void> {
	await page.evaluate(
		() =>
			new Promise<void>((resolveFrame) => {
				requestAnimationFrame(() => {
					requestAnimationFrame(() => resolveFrame());
				});
			}),
	);
}

async function measureLayout(page: Page) {
	return page.evaluate(() => {
		const innerWidth = window.innerWidth;
		const clientWidth = document.documentElement.clientWidth;
		const scrollWidth = document.documentElement.scrollWidth;
		const culprits: string[] = [];
		if (scrollWidth > innerWidth) {
			for (const el of document.querySelectorAll("*")) {
				const rect = el.getBoundingClientRect();
				if (rect.right > innerWidth + 1 || rect.width > innerWidth + 1) {
					const tag = el.tagName.toLowerCase();
					const cls =
						typeof el.className === "string" ? el.className.slice(0, 60) : "";
					culprits.push(
						`${tag}${el.id ? `#${el.id}` : ""}(r=${Math.round(rect.right)},w=${Math.round(rect.width)},cls=${cls})`,
					);
					if (culprits.length >= 8) break;
				}
			}
		}
		const wrapper = document.querySelector("table")?.parentElement;
		const tableWrapper = wrapper
			? {
					scrollWidth: wrapper.scrollWidth,
					clientWidth: wrapper.clientWidth,
					scrollHeight: wrapper.scrollHeight,
					clientHeight: wrapper.clientHeight,
					scrollLeft: wrapper.scrollLeft,
				}
			: null;
		return { innerWidth, clientWidth, scrollWidth, culprits, tableWrapper };
	});
}

test.describe("Admin library tests layout (/platform/library/tests, #848)", () => {
	test.setTimeout(90_000);

	test("TestTable không gây tràn ngang toàn trang ở 1440/768/375/320 (light & dark) và vẫn cuộn ngang nội bộ", async ({
		page,
		request,
	}) => {
		await ensureAdminAccount(request);
		await adminSignInViaUi(page);

		const runToken = `e2e848-${Date.now().toString(36)}`;
		const createdIds: string[] = [];

		try {
			const seeds = [
				{
					title: `Cambridge 18 Academic Reading Test 1 — ${runToken}`,
					skill: "reading" as const,
					collection: "Cambridge 18",
					testGroup: "TEST 1",
				},
				{
					title: `Cambridge 18 Academic Listening Test 2 — ${runToken}`,
					skill: "listening" as const,
					collection: "Cambridge 18",
					testGroup: "TEST 2",
				},
			] as const;

			for (const seed of seeds) {
				const res = await page.request.post(
					`${API_ORIGIN}/api/admin/library/tests`,
					{
						headers: {
							Origin: ADMIN_ORIGIN,
							"Content-Type": "application/json",
						},
						data: seed,
					},
				);
				expect(res.status()).toBe(201);
				const body = (await res.json()) as { id: string };
				createdIds.push(body.id);
			}

			await page.goto(
				`${ADMIN_BASE_URL}/library/tests?q=${encodeURIComponent(runToken)}`,
			);
			await expect(page.locator("table tbody tr")).toHaveCount(2);
			await expect(page.getByText(seeds[0].title)).toBeVisible();

			if (CAPTURE_POT) {
				mkdirSync(REPORT_DIR, { recursive: true });
			}

			const themeSwitch = page.getByRole("switch", { name: "Giao diện tối" });

			for (const theme of THEMES) {
				// Chuyển theme ở vòng ngoài để không phải bấm toggle trên viewport 320px.
				await page.setViewportSize({ width: 1440, height: 900 });
				const isDark = theme === "dark";
				const currentChecked =
					(await themeSwitch.getAttribute("aria-checked")) === "true";
				if (currentChecked !== isDark) {
					await themeSwitch.click();
				}
				await expect(themeSwitch).toHaveAttribute(
					"aria-checked",
					isDark ? "true" : "false",
				);
				if (isDark) {
					await expect(page.locator("html")).toHaveClass(/\bdark\b/);
				} else {
					await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
				}
				await waitForLayoutSettle(page);

				for (const vp of VIEWPORTS) {
					await page.setViewportSize({ width: vp.width, height: vp.height });
					await waitForLayoutSettle(page);

					if (CAPTURE_POT) {
						await page.screenshot({
							path: resolve(
								REPORT_DIR,
								`848-test-table-${POT_PHASE}-${vp.name}-${theme}.png`,
							),
							fullPage: true,
							animations: "disabled",
						});
					}

					const m = await measureLayout(page);
					if (CAPTURE_POT) {
						console.log(
							`[848:${POT_PHASE}] ${vp.name}x${vp.height} ${theme}: doc=${m.scrollWidth}/${m.innerWidth} wrapper=${m.tableWrapper?.scrollWidth}/${m.tableWrapper?.clientWidth} h=${m.tableWrapper?.scrollHeight}/${m.tableWrapper?.clientHeight}`,
						);
					}

					expect
						.soft(
							m.scrollWidth,
							`tràn ngang toàn trang ở ${vp.name}×${vp.height} (${theme}): scrollWidth=${m.scrollWidth} > innerWidth=${m.innerWidth}; culprits=${m.culprits.join("; ")}`,
						)
						.toBeLessThanOrEqual(m.innerWidth);

					const actionHeader = page.getByRole("columnheader", {
						name: "Thao tác",
					});
					await expect.soft(actionHeader).toHaveCount(1);
					await expect.soft(actionHeader).toBeVisible();

					expect.soft(m.tableWrapper).not.toBeNull();
					if (m.tableWrapper) {
						expect
							.soft(
								m.tableWrapper.scrollHeight,
								`scrollbar dọc ảo trên wrapper ở ${vp.name}×${vp.height} (${theme})`,
							)
							.toBeLessThanOrEqual(m.tableWrapper.clientHeight + 1);

						if (vp.width <= 768) {
							expect
								.soft(
									m.tableWrapper.scrollWidth,
									`wrapper phải cuộn ngang được ở ${vp.name}×${vp.height} (${theme})`,
								)
								.toBeGreaterThan(m.tableWrapper.clientWidth);

							const afterScroll = await page.evaluate(() => {
								const wrapper = document.querySelector("table")?.parentElement;
								if (!wrapper) {
									return { scrollLeft: 0, docScrollWidth: 0, innerWidth: 0 };
								}
								wrapper.scrollLeft = wrapper.scrollWidth;
								return new Promise<{
									scrollLeft: number;
									docScrollWidth: number;
									innerWidth: number;
								}>((resolveScroll) => {
									requestAnimationFrame(() => {
										const result = {
											scrollLeft: wrapper.scrollLeft,
											docScrollWidth: document.documentElement.scrollWidth,
											innerWidth: window.innerWidth,
										};
										wrapper.scrollLeft = 0;
										resolveScroll(result);
									});
								});
							});

							expect
								.soft(
									afterScroll.scrollLeft,
									`không cuộn ngang được wrapper ở ${vp.name}×${vp.height} (${theme})`,
								)
								.toBeGreaterThan(0);
							expect
								.soft(
									afterScroll.docScrollWidth,
									`tràn ngang toàn trang sau khi cuộn wrapper ở ${vp.name}×${vp.height} (${theme})`,
								)
								.toBeLessThanOrEqual(afterScroll.innerWidth);
						}
					}
				}
			}

			// Đưa về light mặc định sau khi kiểm xong dark.
			await page.setViewportSize({ width: 1440, height: 900 });
			if ((await themeSwitch.getAttribute("aria-checked")) === "true") {
				await themeSwitch.click();
			}
		} finally {
			for (const id of createdIds) {
				try {
					const delRes = await page.request.delete(
						`${API_ORIGIN}/api/admin/library/tests/${id}`,
						{ headers: { Origin: ADMIN_ORIGIN } },
					);
					if (delRes.status() !== 200 && delRes.status() !== 404) {
						console.warn(
							`[848 cleanup] DELETE ${id} returned ${delRes.status()}`,
						);
					}
				} catch (err) {
					console.warn(`[848 cleanup] DELETE ${id} failed:`, err);
				}
			}
		}
	});
});
