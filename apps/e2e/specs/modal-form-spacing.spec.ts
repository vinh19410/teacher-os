import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { signUpViaApi } from "./helpers";

const REPORT_DIR = path.resolve(
	process.cwd(),
	"../../plans/reports/screenshots-416-modal-spacing",
);

test.beforeAll(() => {
	if (!fs.existsSync(REPORT_DIR)) {
		fs.mkdirSync(REPORT_DIR, { recursive: true });
	}
});

const VIEWPORTS = [
	{ name: "desktop", width: 1440, height: 900 },
	{ name: "tablet", width: 768, height: 1024 },
	{ name: "mobile", width: 375, height: 812 },
];

test("Modal 'Tạo syllabus mới' spacing và DOM measurements trên 3 viewports (issue #416)", async ({
	page,
}) => {
	await signUpViaApi(page);

	await page.goto("/teacher/syllabus");
	await page.getByRole("button", { name: "+ Tạo syllabus" }).click();

	const dialog = page.getByRole("dialog");
	await expect(dialog).toBeVisible();

	for (const vp of VIEWPORTS) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		await page.waitForTimeout(100);

		// Chụp ảnh bằng chứng
		await dialog.screenshot({
			path: path.join(REPORT_DIR, `add-syllabus-${vp.name}.png`),
		});

		// Đo DOM bằng getBoundingClientRect
		const metrics = await dialog.evaluate((d) => {
			const form = d.querySelector("form");
			if (!form) return null;

			// Direct children of form
			const children = Array.from(form.children).filter(
				(el) =>
					(el as HTMLElement).offsetWidth > 0 &&
					(el as HTMLElement).offsetHeight > 0,
			);
			const gaps: Array<{ prev: string; next: string; gap: number }> = [];
			for (let i = 0; i < children.length - 1; i++) {
				const c1 = children[i];
				const c2 = children[i + 1];
				if (!c1 || !c2) continue;
				const r1 = c1.getBoundingClientRect();
				const r2 = c2.getBoundingClientRect();
				gaps.push({
					prev: (c1 as HTMLElement).innerText.split("\n")[0] ?? "",
					next: (c2 as HTMLElement).innerText.split("\n")[0] ?? "",
					gap: Math.round(r2.top - r1.bottom),
				});
			}

			// Label to control inside first field
			const firstField = children[0];
			const label = firstField?.querySelector("label");
			const input = firstField?.querySelector("input");
			let labelToControl = null;
			if (label && input) {
				labelToControl = Math.round(
					input.getBoundingClientRect().top -
						label.getBoundingClientRect().bottom,
				);
			}

			return { gaps, labelToControl, childCount: children.length };
		});

		expect(metrics).not.toBeNull();
		if (!metrics) return;

		// Root font-size là 16px (mặc định trình duyệt) -> gap-4 = 1rem = 16px chuẩn
		for (const g of metrics.gaps) {
			expect(g.gap).toBe(16);
		}
		// Label -> control trong Field: gap-2 = 0.5rem = 8px chuẩn
		expect(metrics.labelToControl).toBe(8);
	}
	// 1. Khi chưa có lỗi/notice: wrapper trạng thái rỗng và bị ẩn hoàn toàn (empty:hidden)
	const emptyHiddenState = await dialog.evaluate((d) => {
		const wrapper = d.querySelector("form div.empty\\:hidden");
		if (!wrapper) return null;
		const style = window.getComputedStyle(wrapper);
		return {
			display: style.display,
			height: (wrapper as HTMLElement).offsetHeight,
		};
	});
	expect(emptyHiddenState).toEqual({ display: "none", height: 0 });

	// 2. Trigger error bằng cách bấm nút Tạo khi để trống tên
	await dialog.getByRole("button", { name: "Tạo", exact: true }).click();
	const alert = dialog.getByRole("alert");
	await expect(alert).toHaveCount(1);
	await expect(alert).toBeVisible();

	// 3. Thiếu tên chỉ báo ở ô tên (gap-2 = 8px dưới input, 16px đến field sau);
	// wrapper lỗi submit (div.empty:hidden) vẫn ẩn.
	const errorMetrics = await dialog.evaluate((d) => {
		const firstField = d.querySelector("form")?.firstElementChild;
		const input = firstField?.querySelector("input");
		const alertEl = firstField?.querySelector('[role="alert"]');
		const nextField = firstField?.nextElementSibling;
		const wrapper = d.querySelector("form div.empty\\:hidden");

		return {
			inputToAlert:
				input && alertEl
					? Math.round(
							alertEl.getBoundingClientRect().top -
								input.getBoundingClientRect().bottom,
						)
					: null,
			alertToNextField:
				alertEl && nextField
					? Math.round(
							nextField.getBoundingClientRect().top -
								alertEl.getBoundingClientRect().bottom,
						)
					: null,
			wrapperDisplay: wrapper ? window.getComputedStyle(wrapper).display : null,
		};
	});

	expect(errorMetrics).not.toBeNull();
	if (errorMetrics) {
		expect(errorMetrics.inputToAlert).toBe(8);
		expect(errorMetrics.alertToNextField).toBe(16);
		expect(errorMetrics.wrapperDisplay).toBe("none");
	}

	await dialog.screenshot({
		path: path.join(REPORT_DIR, "add-syllabus-with-error.png"),
	});

	// 4. Lỗi không thuộc ô tên: wrapper hiện ra, cách field trước 16px (gap-4)
	await dialog
		.getByRole("textbox", { name: "Tên syllabus" })
		.fill("IELTS Writing 7.0");
	await dialog.getByRole("button", { name: "Tạo", exact: true }).click();
	await expect(alert).toHaveCount(1);
	await expect(alert).toHaveText("Chọn ít nhất một kỹ năng.");
	const wrapperMetrics = await dialog.evaluate((d) => {
		const wrapper = d.querySelector("form div.empty\\:hidden");
		const prev = wrapper?.previousElementSibling;
		if (!wrapper || !prev) return null;
		return {
			display: window.getComputedStyle(wrapper).display,
			gap: Math.round(
				wrapper.getBoundingClientRect().top -
					prev.getBoundingClientRect().bottom,
			),
		};
	});
	expect(wrapperMetrics).toEqual({ display: "flex", gap: 16 });

	// Keyboard: Escape đóng modal
	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
});

test("Modal 'Tạo lớp mới' TemplatePicker 'Lớp trống' không bị khoảng hở kép (issue #416)", async ({
	page,
}) => {
	await signUpViaApi(page);

	await page.goto("/teacher/classes");
	await page.getByRole("button", { name: "+ Tạo lớp" }).click();

	const dialog = page.getByRole("dialog");
	await expect(dialog).toBeVisible();

	for (const vp of VIEWPORTS) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		await page.waitForTimeout(100);

		await dialog.screenshot({
			path: path.join(REPORT_DIR, `add-class-${vp.name}.png`),
		});

		const templateGap = await dialog.evaluate((d) => {
			const form = d.querySelector("form");
			if (!form) return null;
			const children = Array.from(form.children);
			const templateIdx = children.findIndex((c) =>
				c.textContent?.includes("Mẫu giáo trình"),
			);
			if (templateIdx === -1 || templateIdx >= children.length - 1) return null;
			const templateEl = children[templateIdx];
			const nextEl = children[templateIdx + 1];
			if (!templateEl || !nextEl) return null;
			const r1 = templateEl.getBoundingClientRect();
			const r2 = nextEl.getBoundingClientRect();
			return {
				gap: Math.round(r2.top - r1.bottom),
				templateClass: templateEl.className,
				nextClass: nextEl.className,
			};
		});

		expect(templateGap).not.toBeNull();
		if (templateGap) {
			// gap-4 = 1rem = 16px (root font-size 16px)
			expect(templateGap.gap).toBe(16);
		}
	}

	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
});

test("Modal 'Thêm học viên mới' trên /students nhận đúng gap-4 = 16px từ Modal body wrapper (#716)", async ({
	page,
}, testInfo) => {
	await signUpViaApi(page);

	await page.goto("/teacher/students");
	await page.getByRole("button", { name: "Thêm học viên" }).first().click();

	const dialog = page.getByRole("dialog", { name: "Thêm học viên mới" });
	await expect(dialog).toBeVisible();

	for (const vp of VIEWPORTS) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		await page.waitForTimeout(100);

		await dialog.screenshot({
			path: testInfo.outputPath(`add-student-${vp.name}.png`),
		});

		const metrics = await dialog.evaluate((d) => {
			const form = d.querySelector("form");
			if (!form) return null;
			const rowGap = window.getComputedStyle(form).rowGap;
			const children = Array.from(form.children).filter(
				(el) =>
					(el as HTMLElement).offsetWidth > 0 &&
					(el as HTMLElement).offsetHeight > 0,
			);
			const gaps: number[] = [];
			for (let i = 0; i < children.length - 1; i++) {
				const c1 = children[i];
				const c2 = children[i + 1];
				if (!c1 || !c2) continue;
				const r1 = c1.getBoundingClientRect();
				const r2 = c2.getBoundingClientRect();
				gaps.push(Math.round(r2.top - r1.bottom));
			}
			return { rowGap, gaps };
		});

		expect(metrics).not.toBeNull();
		if (metrics) {
			// Modal body wrapper ([&>form]:gap-4) ép form nhận gap-4 = 1rem = 16px (root font-size 16px)
			expect(metrics.rowGap).toBe("16px");
			for (const gap of metrics.gaps) {
				expect(gap).toBe(16);
			}
		}
	}

	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
});
