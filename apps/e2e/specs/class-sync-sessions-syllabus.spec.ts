import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
	addDaysISO,
	signUpViaApi,
	vietnamTodayISO,
	vnWeekdayMon0,
} from "./helpers";
import { seedDatedClass } from "./helpers-dated-class";
import { API_ORIGIN, WEB_ORIGIN } from "./origins";

const TEMP_POT_DIR = "/tmp/sync-class-sessions-e2e-pot";

const VIEWPORTS = [
	{ key: "1440", width: 1440, height: 900 },
	{ key: "768", width: 768, height: 1024 },
	{ key: "375", width: 375, height: 812 },
	{ key: "320", width: 320, height: 812 },
] as const;

interface SnapshotInvoice {
	id: string;
	studentId: string;
	enrollmentId: string | null;
	amount: number;
	due: string;
	status: string;
	note: string;
	paidAt?: string | null;
}

interface SnapshotShape {
	classes: Array<{
		id: string;
		name: string;
		sessionsTotal: number;
		sessionsDone: number;
		syllabusId: string | null;
		status: string;
	}>;
	enrollments: Array<{
		id: string;
		classId: string;
		studentId: string;
		status: string;
	}>;
	packages: Array<{
		id: string;
		enrollmentId: string;
		classId: string;
		studentId: string;
		total: number;
		status: string;
	}>;
	lessons: Array<{
		id: string;
		classId: string;
		enrollmentId: string;
		date: string | null;
		status: string;
		attendance: string | null;
		attendanceNote: string | null;
	}>;
	syllabi: Array<{
		id: string;
		name: string;
		classId: string | null;
		sourceTemplateId: string | null;
		totalLessons: number;
		modules: Array<{
			id: string;
			title: string;
			lessons: Array<{
				id: string;
				title: string;
				status: string;
			}>;
		}>;
	}>;
	invoices: SnapshotInvoice[];
}

async function apiPost<T = { id?: string; error?: string }>(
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

async function fetchKernelSnapshot(page: Page): Promise<SnapshotShape> {
	const response = await page.request.get(`${API_ORIGIN}/api/kernel`, {
		headers: { Origin: WEB_ORIGIN },
	});
	expect(response.status(), await response.text()).toBe(200);
	return (await response.json()) as SnapshotShape;
}

async function seedTemplateWithLessons(
	page: Page,
	name: string,
	lessonTitles: readonly string[],
): Promise<{ templateId: string; moduleId: string; lessonIds: string[] }> {
	const tpl = await apiPost(page, "/api/syllabus-templates", {
		name,
		type: "ielts",
		level: "Band 7.0",
		skills: ["Writing"],
		description: "Template E2E tự sinh",
		totalLessons: 0,
	});
	const templateId = tpl.id ?? "";
	expect(templateId).not.toBe("");
	const mod = await apiPost(
		page,
		`/api/syllabus-templates/${templateId}/modules`,
		{ title: "Module 1", description: "" },
	);
	const moduleId = mod.id ?? "";
	expect(moduleId).not.toBe("");
	const lessonIds: string[] = [];
	for (const title of lessonTitles) {
		const created = await apiPost(
			page,
			`/api/syllabus-templates/${templateId}/modules/${moduleId}/lessons`,
			{ title, objectives: "", materials: "", status: "upcoming" },
		);
		expect(created.id ?? "").not.toBe("");
		lessonIds.push(created.id ?? "");
	}
	return { templateId, moduleId, lessonIds };
}

function formatViDate(iso: string): string {
	return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

function formatDayMonth(iso: string): string {
	return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

function buildTomorrowCadence() {
	const todayVN = vietnamTodayISO();
	const tomorrow = addDaysISO(todayVN, 1);
	const weekday = vnWeekdayMon0(tomorrow);
	return {
		todayVN,
		tomorrow,
		weekday,
		schedule: { days: [weekday], start: "19:00", end: "20:30" },
	};
}

async function assertNoHorizontalOverflow(
	page: Page,
	includeDialog: boolean,
	label: string,
) {
	const report = await page.evaluate((checkDialog) => {
		const issues: string[] = [];
		const doc = document.documentElement;
		if (doc.scrollWidth > window.innerWidth) {
			issues.push(
				`document scrollWidth=${doc.scrollWidth} > innerWidth=${window.innerWidth}`,
			);
		}
		if (checkDialog) {
			const dialogs = Array.from(
				document.querySelectorAll<HTMLElement>("[role='dialog']"),
			);
			for (const [idx, dlg] of dialogs.entries()) {
				const dlgLabel = dlg.getAttribute("aria-label") ?? `dialog#${idx}`;
				if (dlg.scrollWidth > dlg.clientWidth) {
					issues.push(
						`${dlgLabel} scrollWidth=${dlg.scrollWidth} > clientWidth=${dlg.clientWidth}`,
					);
				}
				const overlay = dlg.parentElement;
				if (overlay && overlay.scrollWidth > overlay.clientWidth) {
					issues.push(
						`${dlgLabel} overlay scrollWidth=${overlay.scrollWidth} > clientWidth=${overlay.clientWidth}`,
					);
				}
				const bodies = Array.from(
					dlg.querySelectorAll<HTMLElement>("div.overflow-y-auto"),
				);
				for (const body of bodies) {
					if (body.scrollWidth > body.clientWidth) {
						issues.push(
							`${dlgLabel} body scrollWidth=${body.scrollWidth} > clientWidth=${body.clientWidth}`,
						);
					}
				}
			}
		}
		return issues;
	}, includeDialog);
	expect(report, `Không tràn ngang ở ${label}`).toEqual([]);
}

async function captureTempPot(page: Page, fileName: string, fullPage = false) {
	if (process.env.CAPTURE_POT !== "1") return;
	mkdirSync(TEMP_POT_DIR, { recursive: true });
	await page.screenshot({
		path: resolve(TEMP_POT_DIR, fileName),
		fullPage,
	});
}

test("AC-18: Luồng 1 mở rộng lịch có 2 buổi quá khứ, né kỳ nghỉ lễ và giữ nguyên hóa đơn", async ({
	page,
}) => {
	const stamp = Date.now();
	const teacherEmail = await signUpViaApi(page);
	const { tomorrow, weekday, schedule } = buildTomorrowCadence();

	const d1 = addDaysISO(tomorrow, -14);
	const d2 = addDaysISO(tomorrow, -7);
	const d3 = tomorrow;
	const d4 = addDaysISO(tomorrow, 7);
	const d5 = addDaysISO(tomorrow, 14);
	const d6 = addDaysISO(tomorrow, 21);

	const tpl3 = await seedTemplateWithLessons(page, `E2E Sync3 ${stamp}`, [
		"Bài 1 Gốc",
		"Bài 2 Gốc",
		"Bài 3 Gốc",
	]);
	const tpl5Name = `E2E Sync5 ${stamp}`;
	const tpl5 = await seedTemplateWithLessons(page, tpl5Name, [
		"Bài 1 Mới",
		"Bài 2 Mới",
		"Bài 3 Mới",
		"Bài 4 Mới",
		"Bài 5 Mới",
	]);

	const classId = await seedDatedClass(page, {
		name: `E2E Sync Flow1 ${stamp}`,
		templateId: tpl3.templateId,
		startDate: d1,
		schedule,
		sessionsTotal: 3,
		students: {
			teacherEmail,
			names: ["Học viên Luồng 1"],
		},
	});

	// Lớp phụ có buổi học đúng ngày d4 để POST /api/holidays không trả 422 NO_SESSIONS.
	await seedDatedClass(page, {
		name: `E2E Holiday Anchor ${stamp}`,
		startDate: d4,
		schedule: { days: [weekday], start: "17:00", end: "18:00" },
		sessionsTotal: 2,
		students: {
			teacherEmail,
			names: ["Học viên Giữ Chỗ Lễ"],
		},
	});

	const holidayDraft = {
		name: `Nghỉ lễ E2E ${stamp}`,
		fromDate: d4,
		toDate: d4,
		scope: "org" as const,
		classIds: [] as string[],
		mode: "shift" as const,
		notify: false,
	};
	const holidayPreview = await apiPost<{ planHash: string }>(
		page,
		"/api/holidays/preview",
		holidayDraft,
		200,
	);
	expect(holidayPreview.planHash).toBeTruthy();
	await apiPost(
		page,
		"/api/holidays",
		{
			...holidayDraft,
			planHash: holidayPreview.planHash,
		},
		200,
	);

	const snapBefore = await fetchKernelSnapshot(page);
	const enrollment = snapBefore.enrollments.find(
		(e) => e.classId === classId && e.status === "active",
	);
	expect(enrollment).toBeDefined();
	const createdInvoice = await apiPost<{ id: string }>(
		page,
		"/api/invoices",
		{
			enrollmentId: enrollment?.id,
			amount: 3_500_000,
			due: addDaysISO(tomorrow, 30),
			note: `Hóa đơn E2E ${stamp}`,
		},
		201,
	);
	const snapWithInvoice = await fetchKernelSnapshot(page);
	const invoiceBefore = snapWithInvoice.invoices.find(
		(inv) => inv.id === createdInvoice.id,
	);
	expect(invoiceBefore).toBeDefined();
	const pkgBefore = snapWithInvoice.packages.find(
		(pkg) => pkg.enrollmentId === enrollment?.id,
	);
	expect(pkgBefore?.total).toBe(3);

	await page.goto(`/teacher/classes/${classId}`);
	const curriculumTab = page.getByRole("tab", {
		name: "Giáo trình",
		exact: true,
	});
	await curriculumTab.click();

	// Gỡ giáo trình cũ và nhập template mới dài hơn (3 -> 5 bài).
	await page
		.getByRole("button", { name: "Gỡ giáo trình", exact: true })
		.click();
	const removeDialog = page.getByRole("dialog", {
		name: "Gỡ giáo trình khỏi lớp?",
	});
	await expect(removeDialog).toBeVisible();
	await removeDialog
		.getByRole("button", { name: "Gỡ giáo trình", exact: true })
		.click();
	await expect(removeDialog).toBeHidden();
	await expect(page.getByText("Đã gỡ giáo trình.")).toBeVisible();

	await page
		.getByRole("button", { name: "Nhập từ template", exact: true })
		.click();
	const importDialog = page.getByRole("dialog", {
		name: "Nhập giáo trình từ template",
	});
	await expect(importDialog).toBeVisible();
	await importDialog.getByLabel("Mẫu giáo trình").selectOption(tpl5.templateId);
	await importDialog
		.getByRole("button", { name: "Nhập giáo trình", exact: true })
		.click();
	await expect(importDialog).toBeHidden();
	await expect(page.getByText(tpl5Name)).toBeVisible();

	// Đặt cố tình Bài 3 Mới = 'current' để xác nhận sau đồng bộ không sót 'current'.
	await page.getByRole("button", { name: "Sắp xếp buổi", exact: true }).click();
	const manageDialog = page.getByRole("dialog", {
		name: "Quản lý buổi của lớp",
	});
	await expect(manageDialog).toBeVisible();
	const lesson3Row = manageDialog
		.locator("div[class*='grid-cols-[20px_1fr_auto']")
		.filter({ hasText: "Bài 3 Mới" });
	await lesson3Row.getByRole("button", { name: "Sửa", exact: true }).click();
	const editDialog = page.getByRole("dialog", { name: "Sửa buổi học" });
	await editDialog.getByLabel("Trạng thái").selectOption("current");
	await editDialog.getByRole("button", { name: "Lưu thay đổi" }).click();
	await expect(editDialog).toBeHidden();
	await expect(lesson3Row.getByText("Đang học", { exact: true })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(manageDialog).toBeHidden();

	await curriculumTab.click();
	const driftBanner = page.getByTestId("curriculum-session-sync-banner");
	await expect(driftBanner).toBeVisible();
	await expect(driftBanner).toContainText("3 buổi");
	await expect(driftBanner).toContainText("5 bài");
	await expect(driftBanner).toContainText(
		"2 buổi đã qua ngày chưa đánh dấu Đã học",
	);

	await driftBanner
		.getByRole("button", {
			name: "Đồng bộ buổi học theo giáo trình",
			exact: true,
		})
		.click();
	const syncDialog = page.getByRole("dialog", {
		name: "Đồng bộ buổi học theo giáo trình",
	});
	await expect(syncDialog).toBeVisible();

	const markPastToggle = syncDialog.getByTestId("sync-mark-past-done-toggle");
	await expect(markPastToggle).toBeChecked();

	// Xác minh Preview trước khi áp dụng.
	const panel = syncDialog.getByTestId("session-sync-preview-panel");
	await expect(panel).toContainText("3→thành5 buổi");
	await expect(panel).toContainText("+2 buổi");
	await expect(panel).toContainText("Áp dụng cho 1 học viên");
	await expect(panel).toContainText("Đã dạy: 0 → 2 bài");
	await expect(panel).toContainText("Đang học: 1 → 0 bài");
	await expect(panel).toContainText("Sắp tới: 4 → 3 bài");

	const markDoneDates = syncDialog.getByTestId("sync-preview-mark-done-dates");
	await expect(markDoneDates).toContainText(formatViDate(d1));
	await expect(markDoneDates).toContainText(formatViDate(d2));

	const addedDates = syncDialog.getByTestId("sync-preview-added-dates");
	await expect(addedDates).toContainText(
		`${formatViDate(d4)} (rơi vào kỳ nghỉ — dời bù)`,
	);
	await expect(addedDates).toContainText(formatViDate(d5));
	await expect(addedDates).toContainText(formatViDate(d6));

	await expect(
		syncDialog.getByTestId("sync-preview-invoice-notice"),
	).toContainText("Không ảnh hưởng hóa đơn đã phát hành:");

	const confirmBtn = syncDialog.getByTestId("sync-sessions-confirm-btn");
	await expect(confirmBtn).toHaveText("Xác nhận đồng bộ");
	await confirmBtn.click();
	await expect(syncDialog).toBeHidden();
	await expect(
		page.getByText("Đã đồng bộ buổi học theo giáo trình."),
	).toBeVisible();

	// Xác minh UI sau đồng bộ.
	await expect(driftBanner).toHaveCount(0);
	const doneCard = page.locator("div.rounded-xl", {
		has: page.getByText("buổi đã diễn ra", { exact: true }),
	});
	await expect(doneCard.getByText("2/5", { exact: true })).toBeVisible();
	await expect(
		doneCard.getByText("40% giáo trình", { exact: true }),
	).toBeVisible();
	const syCard = page.locator("div.rounded-xl", {
		has: page.getByText("bài trong giáo trình", { exact: true }),
	});
	await expect(syCard.getByText("5", { exact: true })).toBeVisible();

	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	const sessionRows = page.getByTestId("session-row");
	await expect(sessionRows).toHaveCount(6);
	await expect(
		sessionRows
			.filter({ hasText: formatDayMonth(d4) })
			.filter({ hasText: "Nghỉ lễ" }),
	).toHaveCount(1);
	await expect(
		sessionRows
			.filter({ hasText: formatDayMonth(d5) })
			.filter({ hasText: "Bài 4 Mới" }),
	).toHaveCount(1);
	await expect(
		sessionRows
			.filter({ hasText: formatDayMonth(d6) })
			.filter({ hasText: "Bài 5 Mới" }),
	).toHaveCount(1);
	await expect(
		page.getByTestId("session-row").filter({ hasText: "Bài 1 Mới" }),
	).toBeVisible();
	await expect(
		page.getByTestId("session-row").filter({ hasText: "Bài 4 Mới" }),
	).toBeVisible();
	await expect(
		page.getByTestId("session-row").filter({ hasText: "Bài 5 Mới" }),
	).toBeVisible();

	await page.getByRole("tab", { name: "Học viên", exact: true }).click();
	const rosterRow = page.locator("tbody tr", { hasText: "Học viên Luồng 1" });
	await expect(rosterRow.getByText("3/5", { exact: true })).toBeVisible();

	await page.getByRole("button", { name: "Sắp xếp buổi", exact: true }).click();
	const manageSynced = page.getByRole("dialog", {
		name: "Quản lý buổi của lớp",
	});
	await expect(
		manageSynced.getByTestId("manage-modal-session-sync-banner"),
	).toHaveCount(0);
	for (const doneTitle of ["Bài 1 Mới", "Bài 2 Mới"]) {
		const row = manageSynced
			.locator("div[class*='grid-cols-[20px_1fr_auto']")
			.filter({ hasText: doneTitle });
		await expect(row.getByText("Đã dạy", { exact: true })).toBeVisible();
	}
	for (const upcomingTitle of ["Bài 3 Mới", "Bài 4 Mới", "Bài 5 Mới"]) {
		const row = manageSynced
			.locator("div[class*='grid-cols-[20px_1fr_auto']")
			.filter({ hasText: upcomingTitle });
		await expect(row.getByText("Sắp tới", { exact: true })).toBeVisible();
	}
	await expect(manageSynced.getByText("Đang học", { exact: true })).toHaveCount(
		0,
	);
	await page.keyboard.press("Escape");
	await expect(manageSynced).toBeHidden();

	// Xác minh DB snapshot sau đồng bộ.
	const snapAfter = await fetchKernelSnapshot(page);
	const clsAfter = snapAfter.classes.find((c) => c.id === classId);
	expect(clsAfter?.sessionsTotal).toBe(5);

	const pkgAfter = snapAfter.packages.find(
		(pkg) => pkg.enrollmentId === enrollment?.id,
	);
	expect(pkgAfter?.total).toBe(5);

	const classLessonsAfter = snapAfter.lessons
		.filter((l) => l.classId === classId && l.enrollmentId === enrollment?.id)
		.sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
	expect(classLessonsAfter.map((l) => [l.date, l.status])).toEqual([
		[d1, "completed"],
		[d2, "completed"],
		[d3, "upcoming"],
		[d4, "holiday"],
		[d5, "upcoming"],
		[d6, "upcoming"],
	]);
	for (const pastRow of classLessonsAfter.filter(
		(l) => l.date === d1 || l.date === d2,
	)) {
		expect(pastRow.attendance).toBeNull();
	}

	const classSyllabusAfter = snapAfter.syllabi.find(
		(s) => s.classId === classId,
	);
	expect(
		classSyllabusAfter?.modules.flatMap((m) => m.lessons.map((l) => l.status)),
	).toEqual(["done", "done", "upcoming", "upcoming", "upcoming"]);

	const invoiceAfter = snapAfter.invoices.find(
		(inv) => inv.id === createdInvoice.id,
	);
	expect(invoiceAfter).toEqual(invoiceBefore);
});

test("AC-19: Luồng 2 đổi sang template ngắn hơn khi template gốc còn tồn tại và bật đồng bộ cắt buổi", async ({
	page,
}) => {
	const stamp = Date.now();
	const teacherEmail = await signUpViaApi(page);
	const { tomorrow, schedule } = buildTomorrowCadence();

	const d1 = addDaysISO(tomorrow, -7);
	const d2 = tomorrow;
	const d3 = addDaysISO(tomorrow, 7);
	const d4 = addDaysISO(tomorrow, 14);
	const d5 = addDaysISO(tomorrow, 21);

	const tpl5Name = `E2E Flow2 Source5 ${stamp}`;
	const tpl5 = await seedTemplateWithLessons(page, tpl5Name, [
		"Gốc 1",
		"Gốc 2",
		"Gốc 3",
		"Gốc 4",
		"Gốc 5",
	]);
	const tpl3Name = `E2E Flow2 Short3 ${stamp}`;
	const tpl3 = await seedTemplateWithLessons(page, tpl3Name, [
		"Ngắn 1",
		"Ngắn 2",
		"Ngắn 3",
	]);

	const classId = await seedDatedClass(page, {
		name: `E2E Sync Flow2 ${stamp}`,
		templateId: tpl5.templateId,
		startDate: d1,
		schedule,
		sessionsTotal: 5,
		students: {
			teacherEmail,
			names: ["Học viên Luồng 2"],
		},
	});

	await page.goto(`/teacher/classes/${classId}`);
	await page.getByRole("tab", { name: "Giáo trình", exact: true }).click();
	await expect(page.getByText("Đã đồng bộ với template gốc")).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Đồng bộ lại", exact: true }),
	).toBeDisabled();

	const changeTemplateBtn = page.getByTestId("curriculum-change-template-btn");
	await expect(changeTemplateBtn).toBeEnabled();
	await changeTemplateBtn.click();

	const dialog = page.getByRole("dialog", {
		name: "Đổi giáo trình từ template khác",
	});
	await expect(dialog).toBeVisible();

	const select = dialog.getByLabel("Mẫu giáo trình");
	await expect(
		select.locator("option", { hasText: `${tpl5Name} (Template gốc)` }),
	).toHaveCount(1);
	await select.selectOption(tpl3.templateId);

	// Checkbox 1 mặc định TẮT và giữ copy #700.
	const syncSessionsToggle = dialog.getByTestId("sync-sessions-toggle");
	await expect(syncSessionsToggle).not.toBeChecked();
	await expect(
		dialog.getByText(
			"Lưu ý: Lớp đã có lịch buổi học thực tế (5 buổi) — lịch điểm danh và gói buổi của học viên vẫn giữ nguyên.",
		),
	).toBeVisible();
	await expect(
		dialog.getByRole("button", { name: "Đồng bộ giáo trình", exact: true }),
	).toBeVisible();

	// Bật Checkbox 1 → tự hiện Checkbox 2 mặc định BẬT → chuyển sang bước Preview.
	await syncSessionsToggle.check();
	const markPastToggle = dialog.getByTestId("sync-mark-past-done-toggle");
	await expect(markPastToggle).toBeChecked();
	await dialog
		.getByRole("button", { name: "Xem trước thay đổi", exact: true })
		.click();

	const previewDialog = page.getByRole("dialog", {
		name: "Xem trước đồng bộ giáo trình & buổi học",
	});
	await expect(previewDialog).toBeVisible();
	const panel = previewDialog.getByTestId("session-sync-preview-panel");
	await expect(panel).toContainText("5→thành3 buổi");
	await expect(panel).toContainText("-2 buổi");
	await expect(panel).toContainText("Áp dụng cho 1 học viên");
	await expect(
		previewDialog.getByTestId("sync-preview-mark-done-dates"),
	).toContainText(formatViDate(d1));
	const removedDates = previewDialog.getByTestId("sync-preview-removed-dates");
	await expect(removedDates).toContainText(formatViDate(d4));
	await expect(removedDates).toContainText(formatViDate(d5));

	const confirmBtn = previewDialog.getByTestId("sync-sessions-confirm-btn");
	await expect(confirmBtn).toHaveText("Xác nhận cắt buổi & đồng bộ");
	await confirmBtn.click();
	await expect(previewDialog).toBeHidden();
	await expect(
		page.getByText("Đã đồng bộ giáo trình và buổi học."),
	).toBeVisible();

	await expect(page.getByText(tpl3Name)).toBeVisible();
	await expect(page.getByText("Đã đồng bộ với template gốc")).toBeVisible();
	await expect(page.getByTestId("curriculum-session-sync-banner")).toHaveCount(
		0,
	);

	const doneCard = page.locator("div.rounded-xl", {
		has: page.getByText("buổi đã diễn ra", { exact: true }),
	});
	await expect(doneCard.getByText("1/3", { exact: true })).toBeVisible();
	const syCard = page.locator("div.rounded-xl", {
		has: page.getByText("bài trong giáo trình", { exact: true }),
	});
	await expect(syCard.getByText("3", { exact: true })).toBeVisible();

	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	await expect(page.getByTestId("session-row")).toHaveCount(3);
	await expect(
		page.getByTestId("session-row").filter({ hasText: "Ngắn 1" }),
	).toBeVisible();
	await expect(
		page.getByTestId("session-row").filter({ hasText: "Ngắn 2" }),
	).toBeVisible();
	await expect(
		page.getByTestId("session-row").filter({ hasText: "Ngắn 3" }),
	).toBeVisible();

	const snapAfter = await fetchKernelSnapshot(page);
	const clsAfter = snapAfter.classes.find((c) => c.id === classId);
	expect(clsAfter?.sessionsTotal).toBe(3);

	const enrollment = snapAfter.enrollments.find(
		(e) => e.classId === classId && e.status === "active",
	);
	const pkgAfter = snapAfter.packages.find(
		(pkg) => pkg.enrollmentId === enrollment?.id,
	);
	expect(pkgAfter?.total).toBe(3);

	const classLessonsAfter = snapAfter.lessons
		.filter((l) => l.classId === classId && l.enrollmentId === enrollment?.id)
		.sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
	expect(classLessonsAfter.map((l) => [l.date, l.status])).toEqual([
		[d1, "completed"],
		[d2, "upcoming"],
		[d3, "upcoming"],
	]);

	const classSyllabusAfter = snapAfter.syllabi.find(
		(s) => s.classId === classId,
	);
	expect(classSyllabusAfter?.sourceTemplateId).toBe(tpl3.templateId);
	expect(
		classSyllabusAfter?.modules.flatMap((m) => m.lessons.map((l) => l.status)),
	).toEqual(["done", "upcoming", "upcoming"]);
});

test("AC-20: Guardrail chặn cắt buổi, Escape stack và reflow 4 viewport Light/Dark", async ({
	page,
}) => {
	const stamp = Date.now();
	const teacherEmail = await signUpViaApi(page);
	const { tomorrow, schedule } = buildTomorrowCadence();

	const d1 = addDaysISO(tomorrow, -14);
	const d2 = addDaysISO(tomorrow, -7);
	const d4 = addDaysISO(tomorrow, 7);

	const tpl4 = await seedTemplateWithLessons(page, `E2E Guard4 ${stamp}`, [
		"Bài 1",
		"Bài 2",
		"Bài 3",
		"Bài 4",
	]);
	const tpl3 = await seedTemplateWithLessons(page, `E2E Guard3 ${stamp}`, [
		"Cắt 1",
		"Cắt 2",
		"Cắt 3",
	]);
	const tpl1 = await seedTemplateWithLessons(page, `E2E Guard1 ${stamp}`, [
		"Ngắn 1",
	]);

	const classId = await seedDatedClass(page, {
		name: `E2E Sync Guardrail ${stamp}`,
		templateId: tpl4.templateId,
		startDate: d1,
		schedule,
		sessionsTotal: 4,
		students: {
			teacherEmail,
			names: ["Học viên Guardrail"],
		},
	});

	const snapInitial = await fetchKernelSnapshot(page);
	const enrollment = snapInitial.enrollments.find(
		(e) => e.classId === classId && e.status === "active",
	);
	expect(enrollment).toBeDefined();

	const prompt = await apiPost<{ id: string }>(
		page,
		"/api/assignments/prompts",
		{
			skill: "writing",
			part: "task2",
			type: "discuss",
			title: `E2E Guardrail Prompt ${stamp}`,
			band: "6.5",
			source: "E2E",
			prompt: "<p>Discuss both views and give your opinion.</p>",
			passage: "",
			intro: "",
			transcript: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			questions: [],
			optionBank: [],
			note: "",
			status: "ready",
		},
		201,
	);
	await apiPost(
		page,
		`/api/classes/${classId}/assignments`,
		{
			promptId: prompt.id,
			due: addDaysISO(d4, 3),
			studentIds: [enrollment?.studentId],
			sessionDate: d4,
			targetScope: "class",
			note: "Bài tập chặn cắt buổi",
		},
		201,
	);

	await page.goto(`/teacher/classes/${classId}`);
	await page.getByRole("tab", { name: "Giáo trình", exact: true }).click();

	// Phần A: Guardrail chặn (bài tập gắn ngày bị cắt & ít hơn số buổi bảo vệ).
	await page.getByTestId("curriculum-change-template-btn").click();
	const changeDialog = page.getByRole("dialog", {
		name: "Đổi giáo trình từ template khác",
	});
	await expect(changeDialog).toBeVisible();
	await changeDialog.getByLabel("Mẫu giáo trình").selectOption(tpl3.templateId);
	await changeDialog.getByTestId("sync-sessions-toggle").check();
	await changeDialog
		.getByRole("button", { name: "Xem trước thay đổi", exact: true })
		.click();

	const previewDialog = page.getByRole("dialog", {
		name: "Xem trước đồng bộ giáo trình & buổi học",
	});
	await expect(previewDialog).toBeVisible();
	const assignmentAlert = previewDialog.getByRole("alert");
	await expect(assignmentAlert).toContainText(
		"Không thể cắt buổi vì 1 buổi bị cắt đã có bài tập giao gắn kèm",
	);
	await expect(assignmentAlert).toContainText(formatViDate(d4));
	await expect(
		previewDialog.getByTestId("sync-sessions-confirm-btn"),
	).toBeDisabled();

	await previewDialog
		.getByRole("button", { name: "Quay lại", exact: true })
		.click();
	await expect(changeDialog).toBeVisible();
	await changeDialog.getByLabel("Mẫu giáo trình").selectOption(tpl1.templateId);
	await changeDialog
		.getByRole("button", { name: "Xem trước thay đổi", exact: true })
		.click();

	await expect(previewDialog).toBeVisible();
	const protectedAlert = previewDialog.getByRole("alert");
	await expect(protectedAlert).toContainText(
		"Giáo trình đích có 1 bài nhưng lớp có 2 buổi được bảo vệ",
	);
	await expect(protectedAlert).toContainText(formatViDate(d1));
	await expect(protectedAlert).toContainText(formatViDate(d2));
	await expect(
		previewDialog.getByTestId("sync-sessions-confirm-btn"),
	).toBeDisabled();

	await page.keyboard.press("Escape");
	await expect(previewDialog).toBeHidden();

	const snapAfterBlocked = await fetchKernelSnapshot(page);
	expect(
		snapAfterBlocked.classes.find((c) => c.id === classId)?.sessionsTotal,
	).toBe(4);
	expect(
		snapAfterBlocked.lessons.filter(
			(l) => l.classId === classId && l.enrollmentId === enrollment?.id,
		),
	).toHaveLength(4);

	// Phần B: Reflow 4 viewport Light/Dark trên tab Giáo trình + SyncClassSessionsModal.
	const driftBanner = page.getByTestId("curriculum-session-sync-banner");
	await expect(driftBanner).toBeVisible();
	const bannerCta = driftBanner.getByRole("button", {
		name: "Đồng bộ buổi học theo giáo trình",
		exact: true,
	});

	for (const vp of VIEWPORTS) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		for (const theme of ["light", "dark"] as const) {
			await page.evaluate(
				(isDark) => document.documentElement.classList.toggle("dark", isDark),
				theme === "dark",
			);
			await page.waitForTimeout(120);
			await expect(bannerCta).toBeVisible();
			await assertNoHorizontalOverflow(
				page,
				false,
				`tab Giáo trình ${vp.key} ${theme}`,
			);
			await captureTempPot(page, `sync-banner-${vp.key}-${theme}.png`, true);
		}
	}

	await page.evaluate(() => document.documentElement.classList.remove("dark"));
	await page.setViewportSize({ width: 1280, height: 720 });
	await bannerCta.click();
	const syncDialog = page.getByRole("dialog", {
		name: "Đồng bộ buổi học theo giáo trình",
	});
	await expect(syncDialog).toBeVisible();
	await expect(
		syncDialog.getByTestId("sync-preview-mark-done-dates"),
	).toBeVisible();

	for (const vp of VIEWPORTS) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		for (const theme of ["light", "dark"] as const) {
			await page.evaluate(
				(isDark) => document.documentElement.classList.toggle("dark", isDark),
				theme === "dark",
			);
			await page.waitForTimeout(120);
			await expect(syncDialog).toBeVisible();
			await assertNoHorizontalOverflow(
				page,
				true,
				`SyncClassSessionsModal ${vp.key} ${theme}`,
			);
			await captureTempPot(page, `sync-modal-${vp.key}-${theme}.png`, false);
		}
	}

	await page.evaluate(() => document.documentElement.classList.remove("dark"));
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.keyboard.press("Escape");
	await expect(syncDialog).toBeHidden();

	// Phần C: Escape stack khi mở SyncClassSessionsModal từ ClassSessionsManageModal.
	await page.getByRole("button", { name: "Sắp xếp buổi", exact: true }).click();
	const manageDialog = page.getByRole("dialog", {
		name: "Quản lý buổi của lớp",
	});
	await expect(manageDialog).toBeVisible();
	const manageBanner = manageDialog.getByTestId(
		"manage-modal-session-sync-banner",
	);
	await expect(manageBanner).toBeVisible();
	await manageBanner
		.getByRole("button", {
			name: "Đồng bộ buổi học theo giáo trình",
			exact: true,
		})
		.click();

	const nestedSyncDialog = page.getByRole("dialog", {
		name: "Đồng bộ buổi học theo giáo trình",
	});
	await expect(nestedSyncDialog).toBeVisible();
	await expect(manageDialog).toBeVisible();

	const isSiblingDialog = await page.evaluate(() => {
		const manage = document.querySelector(
			'[role="dialog"][aria-label="Quản lý buổi của lớp"]',
		);
		const sync = document.querySelector(
			'[role="dialog"][aria-label="Đồng bộ buổi học theo giáo trình"]',
		);
		return Boolean(manage && sync && !manage.contains(sync));
	});
	expect(isSiblingDialog).toBe(true);

	await page.setViewportSize({ width: 320, height: 812 });
	for (const theme of ["light", "dark"] as const) {
		await page.evaluate(
			(isDark) => document.documentElement.classList.toggle("dark", isDark),
			theme === "dark",
		);
		await page.waitForTimeout(120);
		await assertNoHorizontalOverflow(
			page,
			true,
			`nested SyncClassSessionsModal 320 ${theme}`,
		);
	}
	await page.evaluate(() => document.documentElement.classList.remove("dark"));
	await page.setViewportSize({ width: 1280, height: 720 });

	await page.keyboard.press("Escape");
	await expect(nestedSyncDialog).toBeHidden();
	await expect(manageDialog).toBeVisible();

	await page.keyboard.press("Escape");
	await expect(manageDialog).toBeHidden();
});
