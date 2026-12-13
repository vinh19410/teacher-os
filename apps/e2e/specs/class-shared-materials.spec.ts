/**
 * End-to-end verification cho tab "Tài liệu chung" cấp lớp học (teacher & student):
 * - Giáo viên chọn tài liệu từ kho, tải file PDF trực tiếp, thêm liên kết mới, ghim/đổi ghim/bỏ ghim.
 * - Trang Ngân hàng tài liệu hiển thị badge "Dùng ở 1 lớp" và chặn xóa 409 khi đang gắn ở lớp.
 * - Học viên mở tab "Tài liệu chung" ở chế độ chỉ đọc: thấy khối "Đã ghim" ở trên cùng (không lặp),
 *   xem trước PDF, tải PDF đủ byte, nạp audio MP3, mở liên kết ngoài, không có nút ghi/ghim/xóa.
 * - Giáo viên gỡ khỏi lớp → tài liệu vẫn còn trong kho và xóa được sau khi gỡ.
 * - Kiểm chứng không tràn ngang ở 1440×900, 768×1024, 375×812 và 320×812 (light + dark).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	type BrowserContext,
	type Download,
	expect,
	type Page,
	test,
} from "@playwright/test";
import {
	acceptEnrollment,
	seedStudent,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
	vietnamTodayISO,
} from "./helpers";
import { seedDatedClass } from "./helpers-dated-class";
import {
	API_ORIGIN,
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	WEB_ORIGIN,
} from "./origins";

const PDF_SAMPLE = readFileSync(
	new URL("../fixtures/exam-import/cambridge-sample.pdf", import.meta.url),
);
const MP3_SAMPLE = readFileSync(
	new URL("../fixtures/speaking-sample.mp3", import.meta.url),
);
const REPORT_DIR = fileURLToPath(
	new URL("../../../plans/reports", import.meta.url),
);
const CAPTURE_POT = process.env.CAPTURE_POT === "1";

const VIEWPORTS = [
	{ name: "1440x900", width: 1440, height: 900 },
	{ name: "768x1024", width: 768, height: 1024 },
	{ name: "375x812", width: 375, height: 812 },
] as const;

async function readDownloadBytes(download: Download): Promise<Buffer> {
	const path = await download.path();
	return path ? readFileSync(path) : Buffer.alloc(0);
}

async function newIsolatedContext(context: BrowserContext) {
	const browser = context.browser();
	if (!browser) throw new Error("Playwright browser is unavailable");
	return browser.newContext();
}

async function verifyResponsiveAndCapture(page: Page, slug: string) {
	for (const vp of VIEWPORTS) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		await page.waitForTimeout(250);
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - window.innerWidth,
		);
		expect(
			overflow,
			`${slug} ${vp.name} light must not overflow horizontally`,
		).toBeLessThanOrEqual(1);
		if (CAPTURE_POT) {
			await page.screenshot({
				path: resolve(REPORT_DIR, `${slug}-${vp.name}-light.png`),
				fullPage: true,
			});
		}
	}

	// 320px reflow check (REVIEW.md)
	await page.setViewportSize({ width: 320, height: 812 });
	await page.waitForTimeout(200);
	const reflow320 = await page.evaluate(
		() => document.documentElement.scrollWidth - window.innerWidth,
	);
	expect(
		reflow320,
		`${slug} 320px reflow must not overflow horizontally`,
	).toBeLessThanOrEqual(1);

	// Dark theme check at desktop 1440x900
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.evaluate(() => document.documentElement.classList.add("dark"));
	await page.waitForTimeout(250);
	const darkOverflow = await page.evaluate(
		() => document.documentElement.scrollWidth - window.innerWidth,
	);
	expect(darkOverflow).toBeLessThanOrEqual(1);
	if (CAPTURE_POT) {
		await page.screenshot({
			path: resolve(REPORT_DIR, `${slug}-1440x900-dark.png`),
			fullPage: true,
		});
	}
	await page.evaluate(() => document.documentElement.classList.remove("dark"));
}

test("class shared materials: teacher pick/upload/link, bank protection, student read-only preview & download", async ({
	page,
	context,
}) => {
	const stamp = Date.now();
	const MP3_NAME = `Audio phát âm chung (${stamp}).mp3`;
	const PDF_NAME = `Đề cương khóa học (${stamp}).pdf`;
	const LINK_TITLE = `Thư mục tham khảo IELTS (${stamp})`;
	const LINK_URL = "https://learnenglish.britishcouncil.org/";

	const teacherEmail = await signUpViaApi(page, {
		name: `Trung tâm Tài Liệu ${stamp}`,
	});

	// 1. Seed 1 file MP3 sẵn trong Ngân hàng tài liệu để test thao tác "Chọn từ kho tài liệu".
	const seedBankUpload = await page.request.put(
		`${API_ORIGIN}/api/materials/files`,
		{
			data: MP3_SAMPLE,
			headers: {
				Origin: WEB_ORIGIN,
				"Content-Type": "audio/mpeg",
				"X-File-Name": encodeURIComponent(MP3_NAME),
			},
		},
	);
	expect(seedBankUpload.status()).toBe(201);

	// 2. Seed học viên và lớp học (kèm active enrollment).
	const studentEmail = `shared.materials.${stamp}@e2e.test`;
	const student = await seedStudent({
		teacherEmail,
		name: "Học viên Tài Liệu Chung",
		email: studentEmail,
		onboarded: true,
	});
	const classId = await seedDatedClass(page, {
		name: `IELTS Foundation ${stamp}`,
		startDate: vietnamTodayISO(),
		sessionsTotal: 2,
	});
	const enrollRes = await page.request.post(
		`${API_ORIGIN}/api/classes/${classId}/enroll`,
		{
			data: { studentId: student.id },
			headers: { Origin: WEB_ORIGIN, "Content-Type": "application/json" },
		},
	);
	expect(enrollRes.status()).toBe(201);
	const { id: enrollmentId } = (await enrollRes.json()) as { id: string };
	await acceptEnrollment(page, enrollmentId);

	// 3. Giáo viên mở trang Chi tiết lớp thẳng vào ?tab=materials.
	await page.goto(`/teacher/classes/${classId}?tab=materials`);
	const materialsTab = page.getByRole("tab", {
		name: "Tài liệu chung",
		exact: true,
	});
	await expect(materialsTab).toHaveAttribute("aria-selected", "true");
	await expect(page.getByTestId("class-shared-materials-empty")).toBeVisible();

	// 3a. Chọn từ kho tài liệu (gắn MP3).
	await page.getByRole("button", { name: "Chọn từ kho tài liệu" }).click();
	const pickerDialog = page.getByRole("dialog", {
		name: "Chọn từ kho tài liệu",
	});
	await expect(pickerDialog).toBeVisible();
	await pickerDialog.getByRole("button", { name: `Gắn ${MP3_NAME}` }).click();
	await expect(
		pickerDialog.getByRole("button", { name: `Đã gắn ${MP3_NAME}` }),
	).toBeDisabled();
	await pickerDialog.getByRole("button", { name: "Đóng" }).first().click();
	await expect(pickerDialog).toBeHidden();
	await expect(
		page.getByTestId("material-item").filter({ hasText: MP3_NAME }),
	).toBeVisible();

	// 3b. Tải file PDF trực tiếp lên lớp (tự lưu vào kho + gắn vào lớp).
	const uploadPromise = page.waitForResponse(
		(r) =>
			r.request().method() === "PUT" &&
			r.url().includes(`/api/classes/${classId}/materials/files`),
	);
	await page.getByLabel("Chọn file tải lên cho lớp học").setInputFiles({
		name: PDF_NAME,
		mimeType: "application/pdf",
		buffer: PDF_SAMPLE,
	});
	expect((await uploadPromise).status()).toBe(201);
	await expect(
		page.getByTestId("material-item").filter({ hasText: PDF_NAME }),
	).toBeVisible();

	// 3c. Thêm liên kết trực tiếp.
	await page.getByRole("button", { name: "Thêm liên kết" }).click();
	const linkDialog = page.getByRole("dialog", { name: "Thêm liên kết" });
	await expect(linkDialog).toBeVisible();
	await linkDialog.getByLabel("Tiêu đề").fill(LINK_TITLE);
	await linkDialog.getByLabel("Đường dẫn").fill(LINK_URL);
	await linkDialog
		.getByLabel("Mô tả (không bắt buộc)")
		.fill("Tài liệu đọc thêm dùng suốt khóa");
	await linkDialog.getByRole("button", { name: "Thêm liên kết" }).click();
	await expect(linkDialog).toBeHidden();
	await expect(
		page.getByTestId("material-item").filter({ hasText: LINK_TITLE }),
	).toBeVisible();

	// 3d. Giáo viên ghim liên kết lên trên cùng trước khi chụp/verify responsive.
	const pinLinkPromise = page.waitForResponse(
		(r) =>
			r.request().method() === "PATCH" &&
			r.url().includes(`/api/classes/${classId}/materials/`),
	);
	await page.getByRole("button", { name: `Ghim ${LINK_TITLE}` }).click();
	expect((await pinLinkPromise).status()).toBe(200);
	const firstTeacherRow = page.getByTestId("material-item").first();
	await expect(firstTeacherRow).toContainText(LINK_TITLE);
	await expect(firstTeacherRow).toHaveAttribute("data-pinned", "true");
	await expect(
		firstTeacherRow.getByTestId("class-material-pinned-badge"),
	).toContainText("Đã ghim");
	await expect(
		firstTeacherRow.getByRole("button", { name: `Bỏ ghim ${LINK_TITLE}` }),
	).toHaveAttribute("aria-pressed", "true");

	// Đợi thumbnail PDF render ổn định rồi kiểm chứng 3 viewport + dark mode (Teacher).
	await page.waitForTimeout(600);
	await verifyResponsiveAndCapture(page, "914-teacher-shared-materials");

	// 4. Kiểm tra Ngân hàng tài liệu hiển thị badge "Dùng ở 1 lớp" và chặn xóa 409.
	await page.goto("/teacher/materials");
	const pdfRowInBank = page
		.getByTestId("material-item")
		.filter({ hasText: PDF_NAME });
	await expect(pdfRowInBank).toBeVisible();
	await expect(pdfRowInBank.getByText("Dùng ở 1 lớp")).toBeVisible();
	await pdfRowInBank.getByRole("button", { name: `Xóa ${PDF_NAME}` }).click();
	const deleteDialog = page.getByRole("dialog", { name: "Xóa tài liệu" });
	await deleteDialog.getByRole("button", { name: "Xóa" }).click();
	await expect(deleteDialog.getByRole("alert")).toContainText("1 lớp học");
	await deleteDialog.getByRole("button", { name: "Hủy" }).click();
	await expect(deleteDialog).toBeHidden();

	// 5. Học viên đăng nhập ở context riêng, mở tab "Tài liệu chung" chỉ đọc.
	const studentContext = await newIsolatedContext(context);
	const studentPage = await studentContext.newPage();
	try {
		await studentPage.goto(`${LMS_ORIGIN}/login`);
		await studentPage.locator("#tab-signup").click();
		await studentPage.locator("#signup-name").fill("Học viên Tài Liệu Chung");
		await studentPage.locator("#signup-email").fill(studentEmail);
		await studentPage.locator("#signup-password").fill("password-8chars");
		await studentPage
			.locator("#signup-confirm-password")
			.fill("password-8chars");
		await studentPage.locator("#signup-accept-terms").check();
		await studentPage.locator("#panel-signup button[type='submit']").click();
		await expect(studentPage.getByText("Email chưa được xác thực")).toBeVisible(
			{ timeout: 15_000 },
		);
		await verifyStudentEmailFromMailLog(studentPage, studentEmail);
		await expect(studentPage).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}`), {
			timeout: 30_000,
		});

		await studentPage
			.getByTestId("class-card")
			.filter({ hasText: `IELTS Foundation ${stamp}` })
			.getByRole("link", { name: `IELTS Foundation ${stamp}` })
			.click();
		await expect(
			studentPage.getByRole("heading", {
				level: 1,
				name: `IELTS Foundation ${stamp}`,
			}),
		).toBeVisible();

		await studentPage.getByTestId("class-tab-materials").click();
		const pinnedSection = studentPage.getByTestId("class-materials-pinned");
		await expect(pinnedSection).toBeVisible();
		await expect(
			pinnedSection.getByRole("heading", { name: "Đã ghim" }),
		).toBeVisible();
		await expect(
			studentPage.locator("section[aria-labelledby^='mat-group-']").first(),
		).toHaveAttribute("data-testid", "class-materials-pinned");
		const pinnedRow = studentPage
			.getByTestId("class-materials-pinned-list")
			.getByTestId("class-material");
		await expect(pinnedRow).toHaveCount(1);
		await expect(pinnedRow).toContainText(LINK_TITLE);
		await expect(pinnedRow).toHaveAttribute("data-pinned", "true");
		await expect(
			studentPage.getByRole("list", { name: "Liên kết" }),
		).toHaveCount(0);

		const studentRows = studentPage.getByTestId("class-material");
		await expect(studentRows).toHaveCount(3);
		await expect(studentRows.filter({ hasText: MP3_NAME })).toBeVisible();
		await expect(studentRows.filter({ hasText: PDF_NAME })).toBeVisible();
		await expect(studentRows.filter({ hasText: LINK_TITLE })).toBeVisible();

		// Học viên tuyệt đối không có control ghi/ghim/xóa.
		await expect(
			studentPage.getByRole("button", {
				name: /Chọn từ kho|Tải file lên|Thêm liên kết|Gỡ|Ghim|Bỏ ghim/i,
			}),
		).toHaveCount(0);

		// Tải PDF về khớp nguyên vẹn byte gốc.
		const downloadPromise = studentPage.waitForEvent("download");
		await studentPage.getByRole("link", { name: `Tải ${PDF_NAME}` }).click();
		const download = await downloadPromise;
		const downloadedBytes = await readDownloadBytes(download);
		expect(downloadedBytes.equals(PDF_SAMPLE)).toBe(true);

		// Audio nạp được metadata trên trình duyệt.
		const audio = studentPage.locator("audio").first();
		await audio.evaluate((el) => {
			const media = el as HTMLAudioElement;
			media.preload = "metadata";
			media.load();
		});
		await expect
			.poll(async () =>
				audio.evaluate((el) => {
					const media = el as HTMLAudioElement;
					return (
						media.readyState >= 1 && media.error === null && media.duration > 0
					);
				}),
			)
			.toBe(true);

		// Xem trước PDF on-demand:
		// Lượt 1: bấm Escape ngay khi dialog vừa hiện (kiểm chứng useLayoutEffect gắn listener kịp trước Suspense).
		const previewBtn = studentPage.getByRole("button", {
			name: `Xem trước ${PDF_NAME}`,
		});
		await expect(previewBtn).toBeVisible();
		await previewBtn.click();
		const previewDialog = studentPage.getByRole("dialog", { name: PDF_NAME });
		await expect(previewDialog).toBeVisible({ timeout: 15_000 });
		await studentPage.keyboard.press("Escape");
		await expect(previewDialog).toBeHidden();
		await expect(previewBtn).toBeFocused();

		// Lượt 2: mở lại để xác nhận PDF render đủ số trang, nút Đóng ở footer nhận focus rồi mới Escape.
		await previewBtn.click();
		await expect(previewDialog).toBeVisible({ timeout: 15_000 });
		await expect(previewDialog.getByTestId("pdf-page-indicator")).toHaveText(
			"Trang 1 / 2",
		);
		await expect(
			previewDialog
				.getByRole("button", { name: "Đóng", exact: true })
				.filter({ hasText: "Đóng" }),
		).toBeFocused();
		await studentPage.keyboard.press("Escape");
		await expect(previewDialog).toBeHidden();
		await expect(previewBtn).toBeFocused();

		// Kiểm chứng 3 viewport + dark mode + 320px reflow (Student).
		await verifyResponsiveAndCapture(
			studentPage,
			"914-student-shared-materials",
		);

		// 5b. Giáo viên đổi ghim 1 chạm sang PDF → học viên reload thấy PDF lên khối Đã ghim, Link xuống nhóm Liên kết.
		await page.goto(`/teacher/classes/${classId}?tab=materials`);
		const swapPinPromise = page.waitForResponse(
			(r) =>
				r.request().method() === "PATCH" &&
				r.url().includes(`/api/classes/${classId}/materials/`),
		);
		await page.getByRole("button", { name: `Ghim ${PDF_NAME}` }).click();
		await expect(page.getByRole("dialog")).toHaveCount(0);
		expect((await swapPinPromise).status()).toBe(200);
		await expect(page.getByTestId("material-item").first()).toContainText(
			PDF_NAME,
		);
		await expect(page.getByTestId("material-item").first()).toHaveAttribute(
			"data-pinned",
			"true",
		);
		await expect(
			page.getByTestId("material-item").filter({ hasText: LINK_TITLE }),
		).not.toHaveAttribute("data-pinned", "true");

		await studentPage.reload();
		await studentPage.getByTestId("class-tab-materials").click();
		const swappedPinned = studentPage.getByTestId("class-materials-pinned");
		await expect(swappedPinned).toContainText(PDF_NAME);
		await expect(swappedPinned.getByTestId("class-material")).toHaveAttribute(
			"data-pinned",
			"true",
		);
		await expect(
			studentPage.getByRole("list", { name: "Liên kết" }),
		).toContainText(LINK_TITLE);

		// 5c. Giáo viên bỏ ghim → học viên reload thấy khối Đã ghim biến mất.
		const unpinPromise = page.waitForResponse(
			(r) =>
				r.request().method() === "PATCH" &&
				r.url().includes(`/api/classes/${classId}/materials/`),
		);
		await page.getByRole("button", { name: `Bỏ ghim ${PDF_NAME}` }).click();
		expect((await unpinPromise).status()).toBe(200);
		await expect(page.getByTestId("class-material-pinned-badge")).toHaveCount(
			0,
		);

		await studentPage.reload();
		await studentPage.getByTestId("class-tab-materials").click();
		await expect(studentPage.getByTestId("class-materials-pinned")).toHaveCount(
			0,
		);
		await expect(studentPage.getByTestId("class-material")).toHaveCount(3);
	} finally {
		await studentContext.close();
	}

	// 6. Giáo viên gỡ PDF khỏi lớp → file vẫn còn ở kho và nay xóa được.
	await page.goto(`/teacher/classes/${classId}?tab=materials`);
	await page.getByRole("button", { name: `Gỡ ${PDF_NAME}` }).click();
	await expect(
		page.getByTestId("material-item").filter({ hasText: PDF_NAME }),
	).toHaveCount(0);

	await page.goto("/teacher/materials");
	const detachedPdfRow = page
		.getByTestId("material-item")
		.filter({ hasText: PDF_NAME });
	await expect(detachedPdfRow).toBeVisible();
	await detachedPdfRow.getByRole("button", { name: `Xóa ${PDF_NAME}` }).click();
	const confirmDel = page.getByRole("dialog", { name: "Xóa tài liệu" });
	await confirmDel.getByRole("button", { name: "Xóa" }).click();
	await expect(confirmDel).toBeHidden();
	await expect(
		page.getByTestId("material-item").filter({ hasText: PDF_NAME }),
	).toHaveCount(0);
});
