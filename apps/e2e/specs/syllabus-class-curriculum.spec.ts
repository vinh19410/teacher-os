import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { signUpViaApi } from "./helpers";
import { API_ORIGIN, WEB_ORIGIN } from "./origins";

const API = API_ORIGIN;
const ORIGIN = WEB_ORIGIN;
const REPORT_DIR = fileURLToPath(
	new URL("../../../plans/reports", import.meta.url),
);
/**
 * Issue #394 — luồng chính của refactor Template vs Giáo trình của lớp:
 * tạo lớp kèm template, gán sau, sửa bản copy không đổi template, gỡ,
 * và id bản copy không mở được như template.
 */

async function apiPost(
	page: Page,
	path: string,
	data: unknown,
	expected = 201,
): Promise<{ id?: string; error?: string }> {
	const response = await page.request.post(`${API}${path}`, {
		data,
		headers: {
			Origin: ORIGIN,
			"Content-Type": "application/json",
		},
	});
	expect(response.status(), await response.text()).toBe(expected);
	return (await response.json()) as { id?: string; error?: string };
}

/** Template 2 module / 3 lesson (một buổi thi giữa kỳ) qua API — seed dùng chung. */
async function seedTemplate(page: Page, name: string): Promise<string> {
	const tpl = await apiPost(page, "/api/syllabus-templates", {
		name,
		type: "ielts",
		level: "Band 7.0",
		skills: ["Writing"],
		description: "",
		totalLessons: 0,
	});
	const templateId = tpl.id ?? "";
	expect(templateId).not.toBe("");
	const modA = await apiPost(
		page,
		`/api/syllabus-templates/${templateId}/modules`,
		{ title: "Module Alpha", description: "" },
	);
	const modB = await apiPost(
		page,
		`/api/syllabus-templates/${templateId}/modules`,
		{ title: "Module Beta", description: "" },
	);
	const a = modA.id ?? "";
	const b = modB.id ?? "";
	await apiPost(
		page,
		`/api/syllabus-templates/${templateId}/modules/${a}/lessons`,
		{ title: "Buổi A1", objectives: "", materials: "", status: "upcoming" },
	);
	await apiPost(
		page,
		`/api/syllabus-templates/${templateId}/modules/${a}/lessons`,
		{
			title: "Thi giữa kỳ A",
			objectives: "",
			materials: "",
			kind: "midterm",
			status: "upcoming",
		},
	);
	await apiPost(
		page,
		`/api/syllabus-templates/${templateId}/modules/${b}/lessons`,
		{ title: "Buổi B1", objectives: "", materials: "", status: "upcoming" },
	);
	return templateId;
}

async function openClassFromList(page: Page, className: string) {
	await page.goto("/teacher/classes");
	await page.getByText(className).first().click();
	await expect(page).toHaveURL(/\/classes\/.+/);
}

test("A: tạo lớp kèm template qua TemplatePicker — tab Giáo trình thấy giáo trình", async ({
	page,
}) => {
	const stamp = Date.now();
	await signUpViaApi(page);
	await seedTemplate(page, `E2E 394 Template ${stamp}`);

	await page.goto("/teacher/classes");
	await page.getByRole("button", { name: "+ Tạo lớp" }).click();
	const dialog = page.getByRole("dialog");
	await dialog
		.getByPlaceholder("VD: IELTS Writing 7.0 — Nhóm tối")
		.fill(`E2E 394 Lớp ${stamp}`);
	// TemplatePicker: chọn template, preview hiện số buổi + kỹ năng.
	await dialog
		.getByLabel("Mẫu giáo trình")
		.selectOption({ label: `E2E 394 Template ${stamp} · 3 buổi` });
	// Preview nằm trong vùng aria-live — scope để không đụng text của <option>.
	const preview = dialog.locator('[aria-live="polite"]');
	await expect(preview.getByText("3 buổi")).toBeVisible();
	await expect(preview.getByText("Writing", { exact: true })).toBeVisible();
	// Preview cây nội dung: "Xem nội dung" mở ra thấy module + buổi thi.
	await dialog.getByText("Xem nội dung").click();
	await expect(preview.getByText("Module Alpha")).toBeVisible();
	await expect(preview.getByText("Thi giữa kỳ A")).toBeVisible();
	// Lịch bắt buộc: chọn tối thiểu một ngày (chip T2).
	await dialog.getByRole("button", { name: "T2", exact: true }).click();
	await dialog.getByRole("button", { name: "Tạo lớp", exact: true }).click();
	await expect(dialog).toBeHidden();

	await openClassFromList(page, `E2E 394 Lớp ${stamp}`);
	// #391: thẻ giáo trình chuyển sang tab "Giáo trình".
	await page.getByRole("tab", { name: "Giáo trình", exact: true }).click();
	await expect(page.getByText(`E2E 394 Template ${stamp}`)).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Gỡ giáo trình", exact: true }),
	).toBeVisible();
});

test("B: gán sau — lớp trống nhập từ template; nhập lần hai bằng API là 409", async ({
	page,
}) => {
	const stamp = Date.now();
	await signUpViaApi(page);
	const templateId = await seedTemplate(page, `E2E 394 Assign ${stamp}`);

	await page.goto("/teacher/classes");
	await page.getByRole("button", { name: "+ Tạo lớp" }).click();
	const dialog = page.getByRole("dialog");
	await dialog
		.getByPlaceholder("VD: IELTS Writing 7.0 — Nhóm tối")
		.fill(`E2E 394 Trống ${stamp}`);
	// Không chọn template — "— Lớp trống —" là mặc định.
	await expect(
		dialog.getByLabel("Mẫu giáo trình").locator("option", {
			hasText: "— Lớp trống —",
		}),
	).toHaveCount(1);
	// Lớp trống: tự chọn kỹ năng + ngày (không có template auto-fill).
	await dialog.getByRole("button", { name: "Writing", exact: true }).click();
	await dialog.getByRole("button", { name: "T2", exact: true }).click();
	await dialog.getByRole("button", { name: "Tạo lớp", exact: true }).click();
	await expect(dialog).toBeHidden();

	await openClassFromList(page, `E2E 394 Trống ${stamp}`);
	// #649: lớp trống (không template) là lớp manual — page head đổi
	// "Sắp xếp buổi" thành "+ Thêm buổi học" và tab "Buổi học & luyện tập"
	// hiện empty state thay vì 12 buổi chiếu trước. Modal "Quản lý buổi"
	// (empty CTA của #521) không còn lối vào khi lớp chưa có giáo trình.
	await expect(
		page.getByRole("button", { name: "Sắp xếp buổi", exact: true }),
	).toHaveCount(0);
	await expect(page.getByText("Chưa có buổi học nào")).toBeVisible();
	await expect(
		page.getByRole("button", { name: "+ Thêm buổi thủ công", exact: true }),
	).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "+ Thêm buổi học", exact: true }),
	).toHaveCount(2);
	const importBtn = page.getByRole("button", {
		name: "Nhập buổi từ giáo trình",
		exact: true,
	});
	await expect(importBtn).toBeEnabled();
	await importBtn.focus();
	await expect(importBtn).toBeFocused();
	for (const vp of [
		{ name: "desktop-1440x900", width: 1440, height: 900 },
		{ name: "tablet-768x1024", width: 768, height: 1024 },
		{ name: "mobile-375x812", width: 375, height: 812 },
		{ name: null, width: 320, height: 812 },
	]) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		await page.waitForTimeout(250);
		await expect(importBtn).toBeVisible();
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth >
				document.documentElement.clientWidth,
		);
		expect(overflow, `Overflow at ${vp.width}x${vp.height}`).toBe(false);
		if (vp.name) {
			await page.screenshot({
				path: resolve(REPORT_DIR, `691-empty-sessions-${vp.name}-light.png`),
				fullPage: true,
			});
			await page.evaluate(() => document.documentElement.classList.add("dark"));
			await page.screenshot({
				path: resolve(REPORT_DIR, `691-empty-sessions-${vp.name}-dark.png`),
				fullPage: true,
			});
			await page.evaluate(() =>
				document.documentElement.classList.remove("dark"),
			);
		}
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.evaluate(() => document.documentElement.classList.remove("dark"));

	// Nút đầu tiên là page head; nút thứ hai là CTA của empty state.
	const addSessionBtn = page
		.getByRole("button", { name: "+ Thêm buổi học", exact: true })
		.first();
	await expect(addSessionBtn).toBeEnabled();
	await addSessionBtn.focus();
	await expect(addSessionBtn).toBeFocused();
	await page.keyboard.press("Enter");
	const addSessionDialog = page.getByRole("dialog", {
		name: "Thêm buổi học thủ công",
	});
	await expect(addSessionDialog).toBeVisible();
	for (const vp of [
		{ width: 1440, height: 900 },
		{ width: 768, height: 1024 },
		{ width: 375, height: 812 },
	]) {
		await page.setViewportSize(vp);
		await expect(addSessionDialog).toBeVisible();
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth >
				document.documentElement.clientWidth,
		);
		expect(overflow, `Overflow at ${vp.width}x${vp.height}`).toBe(false);
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	// Base Modal đóng bằng Escape.
	await page.keyboard.press("Escape");
	await expect(addSessionDialog).toBeHidden();

	// #691: nhập giáo trình trực tiếp từ empty state trong tab "Buổi học & luyện tập".
	await importBtn.click();
	const importDialog = page.getByRole("dialog", {
		name: "Nhập giáo trình từ template",
	});
	await importDialog.getByLabel("Mẫu giáo trình").selectOption({ index: 0 });
	await importDialog.getByRole("button", { name: "Nhập giáo trình" }).click();
	await expect(importDialog).toBeHidden();

	// Có giáo trình rồi thì page head quay lại "Sắp xếp buổi".
	await expect(
		page.getByRole("button", { name: "Sắp xếp buổi", exact: true }),
	).toBeEnabled();
	// #670, #973: StatCard cập nhật sang 0/3 buổi đã diễn ra & 3 bài trong giáo trình;
	// tab "Buổi học & luyện tập" chiếu ngay đủ 3 buổi dự kiến theo giáo trình.
	const doneStatCard = page.locator("div.rounded-xl", {
		has: page.getByText("buổi đã diễn ra", { exact: true }),
	});
	await expect(doneStatCard.getByText("0/3", { exact: true })).toBeVisible();
	const syllabusStatCard = page.locator("div.rounded-xl", {
		has: page.getByText("bài trong giáo trình", { exact: true }),
	});
	await expect(syllabusStatCard.getByText("3", { exact: true })).toBeVisible();

	await expect(page.getByText("Chưa có buổi học nào")).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "+ Thêm buổi học", exact: true }),
	).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "+ Thêm buổi thủ công", exact: true }),
	).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "Nhập buổi từ giáo trình", exact: true }),
	).toHaveCount(0);
	const sessionRows = page.getByTestId("session-row");
	await expect(sessionRows).toHaveCount(3);
	await expect(
		page.getByTestId("session-row").filter({ hasText: "Buổi A1" }),
	).toBeVisible();
	await expect(
		page.getByTestId("session-row").filter({ hasText: "Thi giữa kỳ A" }),
	).toBeVisible();
	await expect(
		page.getByTestId("session-row").filter({ hasText: "Buổi B1" }),
	).toBeVisible();

	for (const vp of [
		{ name: "desktop-1440x900", width: 1440, height: 900 },
		{ name: "tablet-768x1024", width: 768, height: 1024 },
		{ name: "mobile-375x812", width: 375, height: 812 },
	]) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		await expect(sessionRows).toHaveCount(3);
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth >
				document.documentElement.clientWidth,
		);
		expect(overflow, `Overflow at ${vp.width}x${vp.height}`).toBe(false);
		await page.screenshot({
			path: resolve(REPORT_DIR, `670-projected-sessions-${vp.name}-light.png`),
			fullPage: true,
		});
		await page.evaluate(() => document.documentElement.classList.add("dark"));
		await page.screenshot({
			path: resolve(REPORT_DIR, `670-projected-sessions-${vp.name}-dark.png`),
			fullPage: true,
		});
		await page.evaluate(() =>
			document.documentElement.classList.remove("dark"),
		);
	}
	await page.setViewportSize({ width: 1280, height: 720 });

	// Tab "Giáo trình" đồng bộ trạng thái đã nhập.
	const curriculumTab = page.getByRole("tab", {
		name: "Giáo trình",
		exact: true,
	});
	await curriculumTab.click();
	await expect(curriculumTab).toHaveAttribute("aria-selected", "true");
	await expect(page.getByText(`E2E 394 Assign ${stamp}`)).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Gỡ giáo trình", exact: true }),
	).toBeVisible();

	// Nhập lần hai qua API trực tiếp → 409.
	const classUrl = page.url();
	const classId = /\/classes\/([^/?#]+)/.exec(classUrl)?.[1] ?? "";
	expect(classId).not.toBe("");
	const res = await page.request.post(
		`${API}/api/classes/${classId}/curriculum/import`,
		{
			data: { templateId },
			headers: { Origin: ORIGIN, "Content-Type": "application/json" },
		},
	);
	expect(res.status()).toBe(409);
});

test("C: sửa buổi trên bản copy không đổi template gốc", async ({ page }) => {
	const stamp = Date.now();
	await signUpViaApi(page);
	const templateId = await seedTemplate(page, `E2E 394 Copy ${stamp}`);

	// Tạo lớp kèm template bằng API cho nhanh — focus của test là edit copy.
	await page.goto("/teacher/classes");
	await page.getByRole("button", { name: "+ Tạo lớp" }).click();
	const dialog = page.getByRole("dialog");
	await dialog
		.getByPlaceholder("VD: IELTS Writing 7.0 — Nhóm tối")
		.fill(`E2E 394 Copy Lớp ${stamp}`);
	await dialog
		.getByLabel("Mẫu giáo trình")
		.selectOption({ label: `E2E 394 Copy ${stamp} · 3 buổi` });
	await dialog.getByRole("button", { name: "T2", exact: true }).click();
	await dialog.getByRole("button", { name: "Tạo lớp", exact: true }).click();
	await expect(dialog).toBeHidden();
	await openClassFromList(page, `E2E 394 Copy Lớp ${stamp}`);

	// "Sắp xếp buổi" nằm ở page head (#391) — mở thẳng modal Quản lý buổi.
	await page.getByRole("button", { name: "Sắp xếp buổi", exact: true }).click();
	const manageDialog = page.getByRole("dialog");
	// Hàng buổi trong modal dùng grid cố định (#221) — lọc đúng hàng, không
	// bắt nhầm div cha chứa tiêu đề module.
	const a1Row = manageDialog
		.locator("div[class*='grid-cols-[20px_1fr_auto]']")
		.filter({ hasText: "Buổi A1" })
		.first();
	await a1Row.getByRole("button", { name: "Sửa", exact: true }).click();
	const editDialog = page.getByRole("dialog").last();
	// Mirror #221 spec: ô tiêu đề là textbox đầu tiên của dialog sửa buổi.
	const titleInput = editDialog.getByRole("textbox").first();
	await titleInput.fill("Buổi A1 (bản copy)");
	await editDialog.getByRole("button", { name: "Lưu thay đổi" }).click();
	// .last() sau khi save sẽ re-resolve sang manage dialog (vẫn mở có chủ
	// đích) — assert dialog sửa theo đúng aria-label của nó.
	await expect(page.getByRole("dialog", { name: "Sửa buổi học" })).toBeHidden();
	await expect(manageDialog.getByText("Buổi A1 (bản copy)")).toBeVisible();

	// Template gốc giữ tiêu đề cũ.
	await page.goto(`/teacher/syllabus/${templateId}`);
	await expect(page.getByText("Buổi A1", { exact: true })).toBeVisible();
	await expect(page.getByText("Buổi A1 (bản copy)")).toHaveCount(0);
});

test("D: gỡ giáo trình — tab trở về trạng thái trống, template còn", async ({
	page,
}) => {
	const stamp = Date.now();
	await signUpViaApi(page);
	const templateId = await seedTemplate(page, `E2E 394 Remove ${stamp}`);

	await page.goto("/teacher/classes");
	await page.getByRole("button", { name: "+ Tạo lớp" }).click();
	const dialog = page.getByRole("dialog");
	await dialog
		.getByPlaceholder("VD: IELTS Writing 7.0 — Nhóm tối")
		.fill(`E2E 394 Remove Lớp ${stamp}`);
	await dialog
		.getByLabel("Mẫu giáo trình")
		.selectOption({ label: `E2E 394 Remove ${stamp} · 3 buổi` });
	await dialog.getByRole("button", { name: "T2", exact: true }).click();
	await dialog.getByRole("button", { name: "Tạo lớp", exact: true }).click();
	await expect(dialog).toBeHidden();
	await openClassFromList(page, `E2E 394 Remove Lớp ${stamp}`);
	await page.getByRole("tab", { name: "Giáo trình", exact: true }).click();
	await expect(page.getByText(`E2E 394 Remove ${stamp}`)).toBeVisible();

	await page
		.getByRole("button", { name: "Gỡ giáo trình", exact: true })
		.click();
	const confirmDialog = page.getByRole("dialog");
	await expect(
		confirmDialog.getByRole("heading", { name: "Gỡ giáo trình khỏi lớp?" }),
	).toBeVisible();
	await confirmDialog
		.getByRole("button", { name: "Gỡ giáo trình", exact: true })
		.click();
	await expect(confirmDialog).toBeHidden();
	await expect(
		page.getByText("Lớp chưa có giáo trình", { exact: false }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Nhập từ template" }),
	).toBeVisible();

	// Template vẫn còn nguyên.
	await page.goto(`/teacher/syllabus/${templateId}`);
	await expect(page.getByText(`E2E 394 Remove ${stamp}`)).toBeVisible();
});

test("E: id bản copy không mở được như template — 404 branded", async ({
	page,
}) => {
	const stamp = Date.now();
	await signUpViaApi(page);
	const templateId = await seedTemplate(page, `E2E 394 Guard ${stamp}`);

	// Import bằng API vào một lớp tạo nhanh.
	const cls = await apiPost(page, "/api/classes", {
		name: `E2E 394 Guard Lớp ${stamp}`,
		type: "ielts",
		level: "Band 7.0",
		skills: ["Writing"],
		mode: "Online",
		templateId: "",
		schedule: { days: [2], start: "19:00", end: "20:30" },
		sessionsTotal: 8,
		startDate: "01/09",
	});
	const classId = cls.id ?? "";
	expect(classId).not.toBe("");
	const copy = await apiPost(
		page,
		`/api/classes/${classId}/curriculum/import`,
		{ templateId },
	);
	const copyId = copy.id ?? "";
	expect(copyId).not.toBe("");

	await page.goto(`/teacher/syllabus/${copyId}`);
	await expect(
		page.getByText("Không tìm thấy syllabus", { exact: true }),
	).toBeVisible();

	// Còn template id thật thì vẫn mở được.
	await page.goto(`/teacher/syllabus/${templateId}`);
	await expect(page.getByText(`E2E 394 Guard ${stamp}`)).toBeVisible();
});

function futureMondayForE2E(): {
	startMonday: string;
	otherTuesday: string;
	startMondayDMY: string;
	otherTuesdayDMY: string;
} {
	const now = new Date();
	const vn = new Date(now.getTime() + 7 * 3600 * 1000);
	const base = new Date(
		Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate() + 14),
	);
	const delta = (8 - base.getUTCDay()) % 7;
	base.setUTCDate(base.getUTCDate() + delta);
	const tue = new Date(base.getTime() + 86400 * 1000);
	const fmtISO = (d: Date) => d.toISOString().slice(0, 10);
	const fmtDMY = (d: Date) =>
		`${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
	return {
		startMonday: fmtISO(base),
		otherTuesday: fmtISO(tue),
		startMondayDMY: fmtDMY(base),
		otherTuesdayDMY: fmtDMY(tue),
	};
}

test("F: nhập giáo trình vào lớp có buổi thủ công trùng ngày — hiện cảnh báo, đồng ý ghi đè chuyển hẳn sang giáo trình (#995)", async ({
	page,
}) => {
	const stamp = Date.now();
	await signUpViaApi(page);
	const templateName = `E2E 995 Template ${stamp}`;
	await seedTemplate(page, templateName);
	const { startMonday, otherTuesday, startMondayDMY, otherTuesdayDMY } =
		futureMondayForE2E();

	const cls = await apiPost(page, "/api/classes", {
		name: `E2E 995 Lớp Manual ${stamp}`,
		type: "ielts",
		level: "Band 7.0",
		skills: ["Writing"],
		mode: "Online",
		templateId: "",
		schedulingMode: "manual",
		schedule: { days: [0], start: "19:00", end: "20:30" },
		sessionsTotal: 12,
		startDate: startMonday,
	});
	const classId = cls.id ?? "";
	expect(classId).not.toBe("");

	await apiPost(page, `/api/classes/${classId}/sessions`, {
		date: startMonday,
		time: "14:00",
		dur: 60,
		topic: "Buổi thủ công trùng ngày",
	});
	await apiPost(page, `/api/classes/${classId}/sessions`, {
		date: otherTuesday,
		time: "15:00",
		dur: 60,
		topic: "Buổi thủ công ngày khác",
	});

	await page.goto(`/teacher/classes/${classId}`);
	await expect(
		page
			.getByTestId("session-row")
			.filter({ hasText: "Buổi thủ công trùng ngày" }),
	).toBeVisible();
	await expect(
		page
			.getByTestId("session-row")
			.filter({ hasText: "Buổi thủ công ngày khác" }),
	).toBeVisible();

	// Chuyển sang tab "Giáo trình" và mở modal "Nhập từ template"
	await page.getByRole("tab", { name: "Giáo trình", exact: true }).click();
	await page
		.getByRole("button", { name: "Nhập từ template", exact: true })
		.click();
	const importDialog = page.getByRole("dialog", {
		name: "Nhập giáo trình từ template",
	});
	await importDialog
		.getByLabel("Mẫu giáo trình")
		.selectOption({ label: `${templateName} · 3 buổi` });
	await importDialog
		.getByRole("button", { name: "Nhập giáo trình", exact: true })
		.click();

	// Cảnh báo hiện rõ ngày trùng + ngày khác + nút Đồng ý ghi đè
	const warning = importDialog.getByTestId("curriculum-overwrite-warning");
	await expect(warning).toBeVisible();
	await expect(warning).toContainText(startMondayDMY);
	await expect(warning).toContainText(otherTuesdayDMY);

	const confirmBtn = importDialog.getByRole("button", {
		name: "Đồng ý ghi đè",
		exact: true,
	});
	await expect(confirmBtn).toBeEnabled();
	await confirmBtn.focus();
	await expect(confirmBtn).toBeFocused();

	const capturePot = process.env.CAPTURE_POT === "1";

	// Kiểm tra 3 viewport Light/Dark + 320px reflow cho modal cảnh báo ghi đè
	for (const vp of [
		{ name: "desktop-1440x900", width: 1440, height: 900 },
		{ name: "tablet-768x1024", width: 768, height: 1024 },
		{ name: "mobile-375x812", width: 375, height: 812 },
		{ name: null, width: 320, height: 812 },
	]) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		await page.waitForTimeout(200);
		await expect(warning).toBeVisible();
		await expect(confirmBtn).toBeVisible();
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth >
				document.documentElement.clientWidth,
		);
		expect(overflow, `Overflow at ${vp.width}x${vp.height}`).toBe(false);
		if (capturePot && vp.name) {
			await page.screenshot({
				path: resolve(REPORT_DIR, `995-overwrite-confirm-${vp.name}-light.png`),
			});
			await page.evaluate(() => document.documentElement.classList.add("dark"));
			await page.screenshot({
				path: resolve(REPORT_DIR, `995-overwrite-confirm-${vp.name}-dark.png`),
			});
			await page.evaluate(() =>
				document.documentElement.classList.remove("dark"),
			);
		}
	}
	await page.setViewportSize({ width: 1440, height: 900 });

	// Bấm Đồng ý ghi đè → modal đóng, lớp chuyển hẳn sang giáo trình 3 buổi
	await confirmBtn.click();
	await expect(importDialog).toBeHidden();
	await expect(
		page.getByRole("button", { name: "Gỡ giáo trình", exact: true }),
	).toBeVisible();

	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	await expect(
		page.getByRole("button", { name: "Sắp xếp buổi", exact: true }),
	).toBeVisible();
	await expect(page.getByTestId("session-row")).toHaveCount(3);
	await expect(
		page.getByTestId("session-row").filter({ hasText: "Buổi A1" }),
	).toBeVisible();
	await expect(
		page.getByTestId("session-row").filter({ hasText: "Thi giữa kỳ A" }),
	).toBeVisible();
	await expect(
		page.getByTestId("session-row").filter({ hasText: "Buổi B1" }),
	).toBeVisible();
	await expect(page.getByText("Buổi thủ công trùng ngày")).toHaveCount(0);
	await expect(page.getByText("Buổi thủ công ngày khác")).toHaveCount(0);

	for (const vp of [
		{ name: "desktop-1440x900", width: 1440, height: 900 },
		{ name: "tablet-768x1024", width: 768, height: 1024 },
		{ name: "mobile-375x812", width: 375, height: 812 },
	]) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		await page.waitForTimeout(200);
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth >
				document.documentElement.clientWidth,
		);
		expect(overflow, `Result overflow at ${vp.width}x${vp.height}`).toBe(false);
		if (capturePot) {
			await page.screenshot({
				path: resolve(REPORT_DIR, `995-overwrite-result-${vp.name}-light.png`),
				fullPage: true,
			});
			await page.evaluate(() => document.documentElement.classList.add("dark"));
			await page.screenshot({
				path: resolve(REPORT_DIR, `995-overwrite-result-${vp.name}-dark.png`),
				fullPage: true,
			});
			await page.evaluate(() =>
				document.documentElement.classList.remove("dark"),
			);
		}
	}
});
