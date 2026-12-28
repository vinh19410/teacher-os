import { expect, type Page, test } from "@playwright/test";
import { signUpViaApi } from "./helpers";

/**
 * Thẻ tóm tắt «Bộ đề» chỉ được ghim khi trình soạn có hai cột. Ở một cột,
 * thẻ nằm ngay trên form nên ghim lại là che ô nhập (#1379).
 */
async function openBuilder(page: Page, width: number, height: number) {
	await page.setViewportSize({ width, height });
	await signUpViaApi(page);
	await page.goto("/teacher/assignments/tests/new");
	const form = page.locator("form").filter({ has: page.getByLabel("Tiêu đề") });
	await expect(form).toBeVisible();
	const summary = form.locator("xpath=preceding-sibling::*[1]");
	await expect(summary).toContainText("Bộ đề chưa đặt tên");
	return { form, summary };
}

for (const viewport of [
	{ width: 768, height: 1024 },
	{ width: 375, height: 812 },
]) {
	test(`thẻ tóm tắt không che form khi cuộn ở ${viewport.width}×${viewport.height}`, async ({
		page,
	}) => {
		const { form, summary } = await openBuilder(
			page,
			viewport.width,
			viewport.height,
		);
		const result = await form.evaluate(async (formEl) => {
			const summaryEl = formEl.previousElementSibling as HTMLElement;
			const max = document.documentElement.scrollHeight - window.innerHeight;
			let overlap = 0;
			for (let y = 0; ; y = Math.min(y + 60, max)) {
				window.scrollTo({ top: y, behavior: "instant" });
				await new Promise((resolve) => requestAnimationFrame(resolve));
				overlap = Math.max(
					overlap,
					summaryEl.getBoundingClientRect().bottom -
						formEl.getBoundingClientRect().top,
				);
				if (y >= max) break;
			}
			return { overlap, scrolled: window.scrollY };
		});
		// Trang phải cuộn được thật, nếu không phép đo chồng lấn vô nghĩa.
		expect(result.scrolled).toBeGreaterThan(300);
		expect(result.overlap).toBeLessThanOrEqual(1);
		await expect(summary).toHaveCSS("position", "static");
	});
}

test("thẻ tóm tắt vẫn ghim cách mép trên 24px ở 1440×900", async ({ page }) => {
	const { summary } = await openBuilder(page, 1440, 900);
	await expect(summary).toHaveCSS("position", "sticky");
	const result = await summary.evaluate(async (el) => {
		const initialTop = el.getBoundingClientRect().top;
		window.scrollTo({ top: initialTop + 60, behavior: "instant" });
		await new Promise((resolve) => requestAnimationFrame(resolve));
		return {
			initialTop,
			scrolled: window.scrollY,
			top: el.getBoundingClientRect().top,
		};
	});
	// Đã cuộn quá điểm bắt đầu ghim thì vị trí 24px mới là do ghim.
	expect(result.scrolled).toBeGreaterThan(result.initialTop - 24);
	expect(Math.abs(result.top - 24)).toBeLessThanOrEqual(1);
});
