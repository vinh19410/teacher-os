import { expect, type Page, test } from "@playwright/test";
import { signUpViaApi } from "./helpers";
import { seedDatedClass } from "./helpers-dated-class";
import { API_ORIGIN, WEB_ORIGIN } from "./origins";

interface SnapshotBankMaterialRef {
	id: string;
}

interface SnapshotLessonWithBank {
	id: string;
	status: string;
	bankMaterials?: SnapshotBankMaterialRef[];
}

interface SnapshotModule {
	id: string;
	lessons: SnapshotLessonWithBank[];
}

interface SnapshotSyllabus {
	id: string;
	classId: string | null;
	sourceTemplateId: string | null;
	totalLessons: number;
	modules: SnapshotModule[];
}

interface KernelSnapshot {
	syllabi: SnapshotSyllabus[];
}

async function apiPost<T = Record<string, unknown>>(
	page: Page,
	path: string,
	data: unknown,
	expected = 201,
): Promise<T> {
	const response = await page.request.post(`${API_ORIGIN}${path}`, {
		data,
		headers: {
			Origin: WEB_ORIGIN,
			"Content-Type": "application/json",
		},
	});
	expect(response.status(), await response.text()).toBe(expected);
	return (await response.json()) as T;
}

async function fetchKernel(page: Page): Promise<KernelSnapshot> {
	const response = await page.request.get(`${API_ORIGIN}/api/kernel`, {
		headers: { Origin: WEB_ORIGIN },
	});
	expect(response.status(), await response.text()).toBe(200);
	return (await response.json()) as KernelSnapshot;
}

async function assertNoHorizontalOverflow(
	page: Page,
	label: string,
	includeDialog: boolean,
) {
	const viewports = [
		{ name: "1440x900", width: 1440, height: 900 },
		{ name: "768x1024", width: 768, height: 1024 },
		{ name: "375x812", width: 375, height: 812 },
	] as const;

	for (const theme of ["light", "dark"] as const) {
		await page.evaluate((isDark) => {
			document.documentElement.classList.toggle("dark", isDark);
		}, theme === "dark");

		for (const vp of viewports) {
			await page.setViewportSize({ width: vp.width, height: vp.height });
			await page.waitForTimeout(150);
			const result = await page.evaluate((checkDialog) => {
				const docOverflow =
					document.documentElement.scrollWidth - window.innerWidth;
				const dlgs = checkDialog
					? Array.from(document.querySelectorAll("[role='dialog']"))
					: [];
				const dlgOverflow = dlgs.some(
					(dlg) => dlg.scrollWidth > dlg.clientWidth + 1,
				);
				return { docOverflow, dlgOverflow };
			}, includeDialog);
			expect(
				result.docOverflow,
				`${label} (${vp.name} ${theme}) document overflow`,
			).toBeLessThanOrEqual(1);
			expect(
				result.dlgOverflow,
				`${label} (${vp.name} ${theme}) dialog overflow`,
			).toBe(false);
		}
	}

	await page.evaluate(() => {
		document.documentElement.classList.remove("dark");
	});
	await page.setViewportSize({ width: 1440, height: 900 });
}

test("1. Nhân bản từ /syllabus và /syllabus/$id khi inUse > 0, giữ cây + buổi thi + tài liệu ngân hàng và độc lập 2 chiều", async ({
	page,
}) => {
	const stamp = Date.now();
	await signUpViaApi(page, { name: "GV Duplicate 1" });

	const matRes = await apiPost<{ material: { id: string } }>(
		page,
		"/api/materials/links",
		{
			title: `Tài liệu E2E ${stamp}`,
			url: "https://example.com/e2e-syllabus-mat",
			folderId: null,
		},
	);
	const matId = matRes.material.id;

	const sourceName = `IELTS Master ${stamp}`;
	const tpl = await apiPost<{ id: string }>(page, "/api/syllabus-templates", {
		name: sourceName,
		type: "ielts",
		level: "Band 7.0",
		skills: ["Writing"],
		description: "Mô tả gốc E2E",
		totalLessons: 0,
	});
	const sourceId = tpl.id;

	const mod1 = await apiPost<{ id: string }>(
		page,
		`/api/syllabus-templates/${sourceId}/modules`,
		{ title: "Module Alpha", description: "Desc Alpha" },
	);
	const mod2 = await apiPost<{ id: string }>(
		page,
		`/api/syllabus-templates/${sourceId}/modules`,
		{ title: "Module Beta", description: "Desc Beta" },
	);

	await apiPost(
		page,
		`/api/syllabus-templates/${sourceId}/modules/${mod1.id}/lessons`,
		{
			title: "Buổi 1 Nhập môn",
			objectives: "Mục tiêu 1",
			materials: "Giáo trình in",
			kind: "lesson",
			status: "upcoming",
			materialIds: [matId],
		},
	);
	await apiPost(
		page,
		`/api/syllabus-templates/${sourceId}/modules/${mod1.id}/lessons`,
		{
			title: "Kiểm tra giữa khóa",
			objectives: "Đánh giá giữa kỳ",
			materials: "Đề giữa kỳ",
			kind: "midterm",
			status: "upcoming",
		},
	);
	await apiPost(
		page,
		`/api/syllabus-templates/${sourceId}/modules/${mod2.id}/lessons`,
		{
			title: "Kiểm tra cuối khóa",
			objectives: "Đánh giá cuối kỳ",
			materials: "Đề cuối kỳ",
			kind: "final",
			status: "upcoming",
		},
	);

	const classId = await seedDatedClass(page, {
		name: `Lớp K12 Dup ${stamp}`,
		templateId: sourceId,
		startDate: "2026-11-16",
		schedule: { days: [0], start: "19:00", end: "20:30" },
		sessionsTotal: 3,
	});

	await page.goto("/teacher/syllabus");
	const sourceHeading = page.getByRole("heading", {
		level: 3,
		name: sourceName,
	});
	await expect(sourceHeading).toBeVisible();

	const sourceCard = sourceHeading.locator(
		"xpath=ancestor::*[@role='button'][1]",
	);
	await expect(
		sourceCard.getByText("Đang dùng 1 lớp", { exact: true }),
	).toBeVisible();
	await expect(sourceCard.getByRole("button", { name: "Xóa" })).toBeDisabled();
	const dupCardBtn = sourceCard.getByTestId(
		`duplicate-syllabus-btn-${sourceId}`,
	);
	await expect(dupCardBtn).toBeEnabled();

	// Bấm Nhân bản trên thẻ không điều hướng sang trang gốc
	await dupCardBtn.click();
	await expect(page).toHaveURL(/\/teacher\/syllabus$/);

	const dialog = page.getByRole("dialog", { name: "Nhân bản syllabus" });
	await expect(dialog).toBeVisible();
	const summary = dialog.getByTestId("duplicate-syllabus-source-summary");
	await expect(summary).toContainText(
		"2 module · 3 buổi học · 1 tài liệu ngân hàng",
	);
	await expect(summary).toContainText("1 lớp đang dùng giáo trình gốc");

	const nameInput = dialog.getByTestId("duplicate-syllabus-name-input");
	await expect(nameInput).toHaveValue(`${sourceName} (Bản sao)`);

	const copyName = `IELTS Writing & Speaking ${stamp}`;
	await nameInput.fill(copyName);
	await dialog
		.getByTestId("duplicate-syllabus-level-select")
		.selectOption("Band 6.5");
	await dialog
		.getByTestId("duplicate-syllabus-skills-group")
		.getByRole("button", { name: "Speaking" })
		.click();
	await dialog
		.getByTestId("duplicate-syllabus-description-input")
		.fill("Lộ trình nâng cao sau nhân bản");
	await dialog.getByTestId("duplicate-syllabus-submit-btn").click();

	await expect(
		page.getByText(`Đã nhân bản giáo trình "${copyName}".`),
	).toBeVisible();
	await expect(page).toHaveURL(/\/teacher\/syllabus\/[^/]+$/);
	const copyUrl = page.url();
	const copyId = copyUrl.split("/").pop() ?? "";
	expect(copyId).not.toBe("");
	expect(copyId).not.toBe(sourceId);

	await expect(
		page.getByRole("heading", { level: 1, name: copyName }),
	).toBeVisible();
	await expect(page.getByText("Writing", { exact: true })).toBeVisible();
	await expect(page.getByText("Speaking", { exact: true })).toBeVisible();
	await expect(page.getByText("Band 6.5", { exact: true })).toBeVisible();
	await expect(page.getByText(/Đang dùng 0 lớp/)).toBeVisible();
	await expect(page.getByText("Thi giữa kỳ", { exact: true })).toBeVisible();
	await expect(page.getByText("Thi cuối kỳ", { exact: true })).toBeVisible();
	await expect(page.getByTestId("test-session-row")).toHaveCount(2);

	const snap = await fetchKernel(page);
	const copiedTpl = snap.syllabi.find((s) => s.id === copyId);
	expect(copiedTpl).toBeDefined();
	expect(copiedTpl?.classId).toBeNull();
	expect(copiedTpl?.sourceTemplateId).toBeNull();
	expect(copiedTpl?.totalLessons).toBe(3);
	expect(
		copiedTpl?.modules.every((m) =>
			m.lessons.every((l) => l.status === "upcoming"),
		),
	).toBe(true);
	const copiedL1 = copiedTpl?.modules[0]?.lessons[0] as
		| SnapshotLessonWithBank
		| undefined;
	expect(copiedL1?.bankMaterials?.map((m) => m.id)).toEqual([matId]);

	// Sửa bản sao: thêm 1 buổi mới, reload xác nhận bền vững & bản gốc/lớp không đổi
	await page.getByRole("button", { name: "+ Thêm buổi học" }).last().click();
	const addLessonDialog = page.getByRole("dialog", { name: "Thêm buổi học" });
	await addLessonDialog.getByLabel(/Tên buổi/).fill("Buổi mở rộng bản sao");
	await addLessonDialog.getByRole("button", { name: "Thêm buổi" }).click();
	await expect(addLessonDialog).toBeHidden();
	await expect(page.getByText("Buổi mở rộng bản sao")).toBeVisible();

	await page.reload();
	await expect(
		page.getByRole("heading", { level: 1, name: copyName }),
	).toBeVisible();
	await expect(page.getByText("Buổi mở rộng bản sao")).toBeVisible();

	// Kiểm tra lớp đang dùng bản gốc vẫn giữ nguyên 3 buổi
	await page.goto(`/teacher/classes/${classId}`);
	await page.getByRole("tab", { name: "Giáo trình", exact: true }).click();
	await expect(page.getByText("Đã đồng bộ với template gốc")).toBeVisible();
	await page.getByRole("button", { name: "Sắp xếp buổi", exact: true }).click();
	const manageDialog = page.getByRole("dialog", {
		name: "Quản lý buổi của lớp",
	});
	await expect(manageDialog).toBeVisible();
	await expect(manageDialog.getByText("Buổi 1 Nhập môn")).toBeVisible();
	await expect(manageDialog.getByText("Buổi mở rộng bản sao")).toHaveCount(0);
	await page.keyboard.press("Escape");
	await expect(manageDialog).toBeHidden();

	// Điểm vào 2: Nhân bản trực tiếp từ /syllabus/$syllabusId giữ tên gợi ý mặc định
	await page.goto(`/teacher/syllabus/${sourceId}`);
	await expect(
		page.getByRole("heading", { level: 1, name: sourceName }),
	).toBeVisible();
	await expect(page.getByText("Mô tả gốc E2E · Đang dùng 1 lớp")).toBeVisible();
	await expect(page.getByText("Buổi mở rộng bản sao")).toHaveCount(0);

	await page.getByTestId("syllabus-detail-duplicate-btn").click();
	const detailDialog = page.getByRole("dialog", {
		name: "Nhân bản syllabus",
	});
	await expect(detailDialog).toBeVisible();
	await expect(
		detailDialog.getByTestId("duplicate-syllabus-name-input"),
	).toHaveValue(`${sourceName} (Bản sao)`);
	await detailDialog.getByTestId("duplicate-syllabus-submit-btn").click();

	await expect(detailDialog).toBeHidden();
	await expect(page).not.toHaveURL(
		new RegExp(`/teacher/syllabus/${sourceId}$`),
	);
	await expect(page).toHaveURL(/\/teacher\/syllabus\/[^/]+$/);
	const secondCopyId = page.url().split("/").pop() ?? "";
	expect(secondCopyId).not.toBe(sourceId);
	expect(secondCopyId).not.toBe(copyId);
	await expect(
		page.getByRole("heading", {
			level: 1,
			name: `${sourceName} (Bản sao)`,
		}),
	).toBeVisible();
});

test("2. Template rỗng, validation inline, chuyển Giao tiếp, keyboard A11y, lỗi 404 cạnh tranh và responsive 3 viewport Light/Dark", async ({
	page,
}) => {
	const stamp = Date.now();
	await signUpViaApi(page, { name: "GV Duplicate 2" });

	const emptyName = `Khung Trống ${stamp}`;
	const emptyTpl = await apiPost<{ id: string }>(
		page,
		"/api/syllabus-templates",
		{
			name: emptyName,
			type: "ielts",
			level: "Band 7.0",
			skills: ["Writing"],
			description: "",
			totalLessons: 0,
		},
	);
	const emptyId = emptyTpl.id;

	await page.goto("/teacher/syllabus");
	const cardTrigger = page.getByTestId(`duplicate-syllabus-btn-${emptyId}`);
	await expect(cardTrigger).toBeVisible();
	await assertNoHorizontalOverflow(page, "syllabus-gallery", false);

	// A11y bàn phím: Enter trên nút mở modal không điều hướng Card; Escape đóng modal
	await cardTrigger.focus();
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\/teacher\/syllabus$/);
	const dialog = page.getByRole("dialog", { name: "Nhân bản syllabus" });
	await expect(dialog).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();

	// Mở lại để kiểm tra template rỗng, validation inline, chuyển loại Giao tiếp & responsive modal
	await cardTrigger.click();
	await expect(dialog).toBeVisible();
	await expect(
		dialog.getByTestId("duplicate-syllabus-source-summary"),
	).toContainText("0 module · 0 buổi học · 0 tài liệu ngân hàng");
	await expect(
		dialog.getByTestId("duplicate-syllabus-source-summary"),
	).toContainText("Template gốc chưa có module hay buổi học nào");

	const nameInput = dialog.getByTestId("duplicate-syllabus-name-input");
	await nameInput.fill("   ");
	await dialog.getByTestId("duplicate-syllabus-submit-btn").click();
	await expect(
		dialog.getByText("Vui lòng nhập tên syllabus mới."),
	).toBeVisible();

	const commCopyName = `Giao Tiếp Khung ${stamp}`;
	await nameInput.fill(commCopyName);
	await dialog
		.getByTestId("duplicate-syllabus-skills-group")
		.getByRole("button", { name: "Writing" })
		.click();
	await dialog.getByTestId("duplicate-syllabus-submit-btn").click();
	await expect(dialog.getByText("Chọn ít nhất một kỹ năng.")).toBeVisible();

	// Chuyển sang Giao tiếp -> ẩn Trình độ & Kỹ năng
	await dialog
		.getByTestId("duplicate-syllabus-type-group")
		.getByRole("button", { name: "Giao tiếp" })
		.click();
	await expect(
		dialog.getByTestId("duplicate-syllabus-level-select"),
	).toHaveCount(0);
	await expect(
		dialog.getByTestId("duplicate-syllabus-skills-group"),
	).toHaveCount(0);

	await assertNoHorizontalOverflow(page, "duplicate-modal", true);

	await dialog.getByTestId("duplicate-syllabus-submit-btn").click();
	await expect(page).toHaveURL(/\/teacher\/syllabus\/[^/]+$/);
	await expect(
		page.getByRole("heading", { level: 1, name: commCopyName }),
	).toBeVisible();
	await expect(page.getByText("Giao tiếp", { exact: true })).toBeVisible();
	await expect(page.getByText("tổng buổi", { exact: true })).toBeVisible();

	// Xử lý cạnh tranh 404: mở modal cho template gốc, xóa gốc qua API, bấm Nhân bản -> báo lỗi + tải lại nền
	await page.goto("/teacher/syllabus");
	await expect(
		page.getByRole("heading", { level: 3, name: emptyName }),
	).toBeVisible();
	await page.getByTestId(`duplicate-syllabus-btn-${emptyId}`).click();
	await expect(dialog).toBeVisible();

	await apiPost(page, `/api/syllabus-templates/${emptyId}/remove`, {}, 200);
	await dialog.getByTestId("duplicate-syllabus-submit-btn").click();

	await expect(dialog.getByTestId("duplicate-syllabus-error")).toHaveText(
		"Giáo trình gốc không còn tồn tại hoặc đã bị xóa. Dữ liệu đã được tải lại.",
	);
	await expect(dialog).toBeVisible();
	await expect(
		page.getByRole("heading", { level: 3, name: emptyName }),
	).toHaveCount(0);
});
