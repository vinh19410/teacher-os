import { readFileSync } from "node:fs";
import { type Download, expect, type Page, test } from "@playwright/test";
import {
	acceptEnrollment,
	seedStudent,
	seedUserViaE2e,
	signUpViaApi,
	vietnamTodayISO,
} from "./helpers";
import { seedDatedClass } from "./helpers-dated-class";
import {
	API_ORIGIN,
	LMS_ORIGIN,
	TEACHER_BASE_URL,
	WEB_ORIGIN,
} from "./origins";

const PDF_SAMPLE = readFileSync(
	new URL("../fixtures/exam-import/cambridge-sample.pdf", import.meta.url),
);
const MP3_SAMPLE = readFileSync(
	new URL("../fixtures/speaking-sample.mp3", import.meta.url),
);
const DOCX_MIME =
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document";
// Minimal ZIP local file header matching matchesMaterialMagic (PK\x03\x04, method 0, nameLen 1).
const DOCX_SAMPLE = (() => {
	const out = Buffer.alloc(31);
	out.set([0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0, 0, 0]);
	out[26] = 1;
	out[30] = 0x61;
	return out;
})();
const PASSWORD = "password-8chars";

async function readDownloadBytes(download: Download): Promise<Buffer> {
	const path = await download.path();
	return path ? readFileSync(path) : Buffer.alloc(0);
}

async function assertResponsiveLightAndDark(
	page: Page,
	label: string,
): Promise<void> {
	const viewports = [
		{ width: 1440, height: 900 },
		{ width: 768, height: 1024 },
		{ width: 375, height: 812 },
		{ width: 320, height: 812 },
	];

	for (const vp of viewports) {
		await page.setViewportSize(vp);
		await page.waitForTimeout(150);
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - window.innerWidth,
		);
		expect(
			overflow,
			`${label} ${vp.width}x${vp.height} light must not overflow horizontally`,
		).toBeLessThanOrEqual(1);
	}

	await page.evaluate(() => document.documentElement.classList.add("dark"));
	try {
		for (const vp of viewports) {
			await page.setViewportSize(vp);
			await page.waitForTimeout(150);
			const darkOverflow = await page.evaluate(
				() => document.documentElement.scrollWidth - window.innerWidth,
			);
			expect(
				darkOverflow,
				`${label} ${vp.width}x${vp.height} dark must not overflow horizontally`,
			).toBeLessThanOrEqual(1);
		}
	} finally {
		await page.evaluate(() =>
			document.documentElement.classList.remove("dark"),
		);
		await page.setViewportSize({ width: 1440, height: 900 });
	}
}

test("class shared material deep-link: copy URL, auth/onboarding returnUrl, PDF/link/audio viewer, detached not-found, wrong-role guard", async ({
	browser,
}) => {
	test.setTimeout(150_000);

	const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
	const teacherEmail = `mat.deeplink.teacher.${runToken}@test.local`;
	const studentEmail = `mat.deeplink.student.${runToken}@test.local`;
	const onboardingStudentEmail = `mat.deeplink.new.${runToken}@test.local`;
	const className = `Lớp Deep-link Tài liệu ${runToken}`;
	const pdfName = `De-cuong-IELTS-${runToken}.pdf`;
	const mp3Name = `Audio-phat-am-${runToken}.mp3`;
	const docxName = `Mau-Writing-${runToken}.docx`;
	const linkTitle = `Từ điển Mẫu (${runToken})`;
	const linkUrl = "https://dictionary.example.invalid/guide";

	const teacherContext = await browser.newContext({
		baseURL: WEB_ORIGIN,
		permissions: ["clipboard-read", "clipboard-write"],
	});
	const teacherPage = await teacherContext.newPage();

	const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
	const studentPage = await studentContext.newPage();

	const onboardingContext = await browser.newContext({ baseURL: LMS_ORIGIN });
	const onboardingPage = await onboardingContext.newPage();

	try {
		// 1) Teacher signs up, creates class, uploads PDF + MP3 + HTTPS link
		await signUpViaApi(teacherPage, {
			name: "Deep Link Teacher",
			email: teacherEmail,
			password: PASSWORD,
		});
		const classId = await seedDatedClass(teacherPage, {
			name: className,
			startDate: vietnamTodayISO(),
			sessionsTotal: 2,
		});

		const pdfRes = await teacherPage.request.put(
			`${API_ORIGIN}/api/classes/${classId}/materials/files`,
			{
				data: PDF_SAMPLE,
				headers: {
					Origin: WEB_ORIGIN,
					"Content-Type": "application/pdf",
					"X-File-Name": encodeURIComponent(pdfName),
				},
			},
		);
		expect(pdfRes.status()).toBe(201);
		const { item: pdfItem } = (await pdfRes.json()) as {
			item: { id: string };
		};

		const mp3Res = await teacherPage.request.put(
			`${API_ORIGIN}/api/classes/${classId}/materials/files`,
			{
				data: MP3_SAMPLE,
				headers: {
					Origin: WEB_ORIGIN,
					"Content-Type": "audio/mpeg",
					"X-File-Name": encodeURIComponent(mp3Name),
				},
			},
		);
		expect(mp3Res.status()).toBe(201);
		const { item: mp3Item } = (await mp3Res.json()) as {
			item: { id: string };
		};

		const docxRes = await teacherPage.request.put(
			`${API_ORIGIN}/api/classes/${classId}/materials/files`,
			{
				data: DOCX_SAMPLE,
				headers: {
					Origin: WEB_ORIGIN,
					"Content-Type": DOCX_MIME,
					"X-File-Name": encodeURIComponent(docxName),
				},
			},
		);
		expect(docxRes.status()).toBe(201);
		const { item: docxItem } = (await docxRes.json()) as {
			item: { id: string };
		};

		const linkRes = await teacherPage.request.post(
			`${API_ORIGIN}/api/classes/${classId}/materials/links`,
			{
				data: {
					title: linkTitle,
					url: linkUrl,
					description: "Tài liệu tra cứu ngoài",
				},
				headers: {
					Origin: WEB_ORIGIN,
					"Content-Type": "application/json",
				},
			},
		);
		expect(linkRes.status()).toBe(201);
		const { item: linkItem } = (await linkRes.json()) as {
			item: { id: string };
		};

		// Seed onboarded student and non-onboarded student enrolled in the class
		const onboardedStudent = await seedStudent({
			teacherEmail,
			name: "Học viên Deep Link",
			email: studentEmail,
			onboarded: true,
		});
		const enroll1 = await teacherPage.request.post(
			`${API_ORIGIN}/api/classes/${classId}/enroll`,
			{
				data: { studentId: onboardedStudent.id },
				headers: { Origin: WEB_ORIGIN, "Content-Type": "application/json" },
			},
		);
		expect(enroll1.status()).toBe(201);
		await acceptEnrollment(
			teacherPage,
			((await enroll1.json()) as { id: string }).id,
		);
		await seedUserViaE2e(teacherPage.request, {
			email: studentEmail,
			password: PASSWORD,
			name: "Học viên Deep Link",
			role: "student",
			emailVerified: true,
		});

		const newStudent = await seedStudent({
			teacherEmail,
			name: "Học viên Onboarding",
			email: onboardingStudentEmail,
			onboarded: false,
		});
		const enroll2 = await teacherPage.request.post(
			`${API_ORIGIN}/api/classes/${classId}/enroll`,
			{
				data: { studentId: newStudent.id },
				headers: { Origin: WEB_ORIGIN, "Content-Type": "application/json" },
			},
		);
		expect(enroll2.status()).toBe(201);
		await acceptEnrollment(
			teacherPage,
			((await enroll2.json()) as { id: string }).id,
		);
		await seedUserViaE2e(teacherPage.request, {
			email: onboardingStudentEmail,
			password: PASSWORD,
			name: "Học viên Onboarding",
			role: "student",
			emailVerified: true,
		});

		// 2) Teacher copies canonical PDF link and HTTPS link URL
		await teacherPage.goto(
			`${TEACHER_BASE_URL}/classes/${classId}?tab=materials`,
		);
		const pdfCopyBtn = teacherPage.locator(
			`[data-testid="class-material-copy-link-button"][data-material-id="${pdfItem.id}"]`,
		);
		const linkCopyBtn = teacherPage.locator(
			`[data-testid="class-material-copy-link-button"][data-material-id="${linkItem.id}"]`,
		);
		await expect(pdfCopyBtn).toBeVisible({ timeout: 15_000 });
		await pdfCopyBtn.click();
		await expect(pdfCopyBtn).toContainText("Đã sao chép");

		const expectedPdfUrl = `${LMS_ORIGIN}/student/classes/${classId}/materials/${pdfItem.id}`;
		const copiedPdfUrl = await teacherPage.evaluate(() =>
			navigator.clipboard.readText(),
		);
		expect(copiedPdfUrl).toBe(expectedPdfUrl);
		await expect(pdfCopyBtn).toContainText("Sao chép link", {
			timeout: 5_000,
		});

		await linkCopyBtn.click();
		const expectedLinkUrl = `${LMS_ORIGIN}/student/classes/${classId}/materials/${linkItem.id}`;
		const copiedLinkUrl = await teacherPage.evaluate(() =>
			navigator.clipboard.readText(),
		);
		expect(copiedLinkUrl).toBe(expectedLinkUrl);

		// 3) Responsive & Light/Dark check on teacher tab
		await assertResponsiveLightAndDark(teacherPage, "teacher-shared-materials");

		// 4) Unauthenticated onboarded student opens copied PDF URL -> login returnUrl -> PDF auto preview
		await studentPage.goto(copiedPdfUrl);
		await expect(studentPage).toHaveURL(
			new RegExp(
				`/login\\?returnUrl=${encodeURIComponent(`/student/classes/${classId}/materials/${pdfItem.id}`)}`,
			),
			{ timeout: 15_000 },
		);
		await studentPage.locator("#signin-email").fill(studentEmail);
		await studentPage.locator("#signin-password").fill(PASSWORD);
		await studentPage.locator("#panel-signin button[type='submit']").click();

		await expect(studentPage).toHaveURL(expectedPdfUrl, { timeout: 30_000 });
		await expect(
			studentPage.getByTestId("student-shared-material-view"),
		).toBeVisible({ timeout: 15_000 });
		await expect(studentPage.getByTestId("pdf-page-indicator")).toHaveText(
			"Trang 1 / 2",
			{ timeout: 15_000 },
		);
		await expect(
			studentPage.getByRole("button", {
				name: /Chọn từ kho|Tải file lên|Thêm liên kết|Gỡ|Ghim|Bỏ ghim/i,
			}),
		).toHaveCount(0);

		const downloadPromise = studentPage.waitForEvent("download");
		await studentPage
			.getByTestId("student-shared-material-download-link")
			.click();
		const downloadedBytes = await readDownloadBytes(await downloadPromise);
		expect(downloadedBytes.equals(PDF_SAMPLE)).toBe(true);

		await assertResponsiveLightAndDark(studentPage, "student-pdf-deep-link");

		await studentPage.getByTestId("student-shared-material-back-link").click();
		await expect(studentPage).toHaveURL(
			new RegExp(`/student/classes/${classId}\\?tab=materials`),
			{ timeout: 15_000 },
		);

		// 5) Student opens Link deep-link (no auto-redirect) and MP3 deep-link
		await studentPage.goto(copiedLinkUrl);
		await expect(studentPage).toHaveURL(expectedLinkUrl, { timeout: 15_000 });
		await expect(
			studentPage.getByTestId("student-shared-material-link-host"),
		).toContainText("dictionary.example.invalid");
		const extLink = studentPage.getByTestId(
			"student-shared-material-external-link",
		);
		await expect(extLink).toHaveAttribute("href", linkUrl);
		await expect(extLink).toHaveAttribute("target", "_blank");
		await expect(extLink).toHaveAttribute("rel", "noopener noreferrer");

		await studentPage.goto(
			`${LMS_ORIGIN}/student/classes/${classId}/materials/${mp3Item.id}`,
		);
		const audio = studentPage.getByTestId(
			"student-shared-material-audio-player",
		);
		await expect(audio).toBeVisible({ timeout: 15_000 });
		await expect(audio).toHaveAttribute("preload", "metadata");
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

		// Office DOCX deep-link: renders office card without preview /file request
		const docxFileRequests: string[] = [];
		const onDocxRequest = (req: { url: () => string }) => {
			if (req.url().includes(`/materials/${docxItem.id}/file`)) {
				docxFileRequests.push(req.url());
			}
		};
		studentPage.on("request", onDocxRequest);
		await studentPage.goto(
			`${LMS_ORIGIN}/student/classes/${classId}/materials/${docxItem.id}`,
		);
		await expect(
			studentPage.getByTestId("student-shared-material-office-card"),
		).toBeVisible({ timeout: 15_000 });
		await expect(
			studentPage.getByTestId("student-shared-material-filename"),
		).toHaveText(docxName);
		const docxDownloadLinks = studentPage.getByTestId(
			"student-shared-material-download-link",
		);
		await expect(docxDownloadLinks).toHaveCount(1);
		await expect(docxDownloadLinks).toContainText("Tải xuống tài liệu");
		expect(docxFileRequests).toEqual([]);
		studentPage.off("request", onDocxRequest);

		const docxDownloadPromise = studentPage.waitForEvent("download");
		await docxDownloadLinks.click();
		const docxBytes = await readDownloadBytes(await docxDownloadPromise);
		expect(docxBytes.equals(DOCX_SAMPLE)).toBe(true);

		// 6) Non-onboarded student preserves deep-link returnUrl across /onboarding
		await onboardingPage.goto(copiedPdfUrl);
		await expect(onboardingPage).toHaveURL(/\/login\?returnUrl=/, {
			timeout: 15_000,
		});
		await onboardingPage.locator("#signin-email").fill(onboardingStudentEmail);
		await onboardingPage.locator("#signin-password").fill(PASSWORD);
		await onboardingPage.locator("#panel-signin button[type='submit']").click();
		await expect(onboardingPage).toHaveURL(
			/\/student\/onboarding\?returnUrl=/,
			{
				timeout: 20_000,
			},
		);
		await onboardingPage.getByRole("button", { name: /IELTS/ }).click();
		await onboardingPage.getByRole("button", { name: "Tiếp tục" }).click();
		await onboardingPage.getByRole("button", { name: /4.5 – 5.5/ }).click();
		await onboardingPage.getByRole("button", { name: "Tiếp tục" }).click();
		await onboardingPage.getByRole("button", { name: "Band 6.5" }).click();
		await onboardingPage.getByRole("button", { name: "Tiếp tục" }).click();
		await onboardingPage.getByRole("button", { name: "Du học" }).click();
		await onboardingPage.getByRole("button", { name: "Tiếp tục" }).click();
		await onboardingPage.getByRole("button", { name: "1–2 giờ" }).click();
		await onboardingPage.getByRole("button", { name: "Tiếp tục" }).click();
		await onboardingPage.getByRole("button", { name: "Hoàn thành" }).click();
		await expect(onboardingPage).toHaveURL(expectedPdfUrl, { timeout: 25_000 });
		await expect(
			onboardingPage.getByTestId("student-shared-material-view"),
		).toBeVisible({ timeout: 15_000 });

		// 7) Teacher detaches PDF -> student reloading old URL sees material not-found
		const detachRes = await teacherPage.request.delete(
			`${API_ORIGIN}/api/classes/${classId}/materials/${pdfItem.id}`,
			{ headers: { Origin: WEB_ORIGIN } },
		);
		expect(detachRes.status()).toBe(200);
		await studentPage.goto(copiedPdfUrl);
		await expect(
			studentPage.getByTestId("student-shared-material-not-found"),
		).toBeVisible({ timeout: 15_000 });
		await expect(
			studentPage.getByRole("heading", { name: "Không tìm thấy tài liệu" }),
		).toBeVisible();
		await expect(
			studentPage.getByTestId("student-shared-material-view-all-link"),
		).toContainText("Xem tất cả tài liệu chung");

		// 8) Teacher opens student deep-link -> redirected back to /teacher with wrong-role notice
		await teacherPage.goto(copiedLinkUrl);
		await expect(teacherPage).toHaveURL(/\/teacher/, { timeout: 15_000 });
		await expect(teacherPage.getByTestId("wrong-role-notice")).toBeVisible({
			timeout: 15_000,
		});
	} finally {
		await teacherContext.close().catch(() => {});
		await studentContext.close().catch(() => {});
		await onboardingContext.close().catch(() => {});
	}
});
