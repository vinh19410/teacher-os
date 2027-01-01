import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
	fillRichEditor,
	orgIdForTeacherEmail,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
	vietnamTodayISO,
} from "./helpers";
import { seedQuizFixture } from "./helpers-quiz";
import {
	API_ORIGIN,
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	WEB_ORIGIN,
} from "./origins";

const PASSWORD = "password-8chars";
const DISNEY_TITLE = "Buổi 1 — Disney will open theme park in Middle East";
const ITALY_TITLE = "Buổi 3 — Italy’s new high-speed train line";
const FOUN_B02_TITLE = "Buổi 2 — My Wonderful Family";
const SAMPLE_WEBP_FIXTURE = resolve(
	import.meta.dirname,
	"../../../packages/ui/src/assets/study-pack-images/first-step-gt2/b03-italys-new-high-speed-train-line.webp",
);
const CAPTURE_POT_DIR = process.env.CAPTURE_POT_DIR ?? "";

async function capturePot(page: Page, filename: string): Promise<void> {
	if (!CAPTURE_POT_DIR) return;
	mkdirSync(CAPTURE_POT_DIR, { recursive: true });
	await page.screenshot({
		path: resolve(CAPTURE_POT_DIR, filename),
		animations: "disabled",
	});
}

async function assertLoadedIllustration(page: Page): Promise<void> {
	const img = page.locator('[data-testid="reading-passage-illustration"] img');
	await expect(img).toBeVisible();
	await expect
		.poll(async () =>
			img.evaluate(
				(el) =>
					el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0,
			),
		)
		.toBe(true);
}

async function assertNoOverflow(
	page: Page,
	width: number,
	height: number,
): Promise<void> {
	await page.setViewportSize({ width, height });
	const overflow = await page.evaluate(
		() =>
			document.documentElement.scrollWidth >
			document.documentElement.clientWidth + 1,
	);
	expect(overflow, `horizontal overflow at ${width}x${height}`).toBe(false);
}

test.describe("Reading passage illustration (#1145)", () => {
	test("teacher preview + study pack assign materialization + student take/review + responsive light/dark", async ({
		browser,
	}) => {
		test.setTimeout(120_000);
		const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
		const studentEmail = `disney.reading.${runToken}@test.local`;

		// 1. Teacher opens seeded First Step/GT2 pack & checks illustration in viewer + simulation tab
		const teacherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
		const teacherPage = await teacherContext.newPage();

		try {
			const teacherEmail = await signUpViaApi(teacherPage, {
				name: "Cô Reading Disney",
			});
			const orgId = await orgIdForTeacherEmail(teacherEmail);

			await teacherPage.goto(
				"/teacher/assignments/packs/syspack-first-step-gt2",
			);
			await expect(
				teacherPage.getByRole("heading", { name: DISNEY_TITLE }),
			).toBeVisible();
			await assertLoadedIllustration(teacherPage);

			await teacherPage.getByRole("tab", { name: "Làm thử" }).click();
			await assertLoadedIllustration(teacherPage);
			await teacherPage
				.getByRole("button", { name: "Đóng", exact: true })
				.click();

			// Verify newly illustrated exercises in both First Step/GT2 and Foun/GT1
			await teacherPage
				.getByRole("button", { name: new RegExp(ITALY_TITLE) })
				.click();
			await assertLoadedIllustration(teacherPage);

			await teacherPage.goto(
				"/teacher/assignments/packs/syspack-foun-gt1-discipline",
			);
			await teacherPage
				.getByRole("button", { name: new RegExp(FOUN_B02_TITLE) })
				.click();
			await assertLoadedIllustration(teacherPage);

			// Seed class + student in this org, then assign syspack-first-step-gt2 so clone materializes b01 imageUrl
			const fixture = await seedQuizFixture({
				orgId,
				orgName: "unused",
				className: `Lớp Reading ${runToken}`,
				studentName: "Học Viên Disney",
				studentEmail,
				prompts: [],
			});

			const assignRes = await teacherPage.request.post(
				`${API_ORIGIN}/api/classes/${fixture.classId}/study-packs`,
				{
					headers: { Origin: WEB_ORIGIN },
					data: {
						packId: "syspack-first-step-gt2",
						startDate: vietnamTodayISO(),
						releaseTime: "00:00",
						dueTime: "23:59",
					},
				},
			);
			expect([200, 201]).toContain(assignRes.status());
		} finally {
			await teacherContext.close();
		}

		// 2. Student registers, verifies email, opens Buổi 1 Disney, verifies illustration & layout
		const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
		const page = await studentContext.newPage();

		try {
			await page.goto(`${LMS_ORIGIN}/login?tab=signup`);
			await page.locator("#signup-name").fill("Học Viên Disney");
			await page.locator("#signup-email").fill(studentEmail);
			await page.locator("#signup-password").fill(PASSWORD);
			await page.locator("#signup-confirm-password").fill(PASSWORD);
			await page.locator("#signup-accept-terms").check();
			await page.locator("#panel-signup button[type='submit']").click();
			await expect(page.getByText("Email chưa được xác thực")).toBeVisible({
				timeout: 15_000,
			});
			await verifyStudentEmailFromMailLog(page, studentEmail);
			await expect(page).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}/?$`), {
				timeout: 30_000,
			});

			const dismissPlacement = page.getByRole("button", { name: "Để sau" });
			if (
				await dismissPlacement.isVisible({ timeout: 2_000 }).catch(() => false)
			) {
				await dismissPlacement.click();
			}

			await page
				.getByRole("link", { name: `Làm bài: ${DISNEY_TITLE}` })
				.click();
			const startDialog = page.getByRole("alertdialog", {
				name: "Bắt đầu làm bài",
			});
			await expect(
				startDialog.or(page.getByTestId("navigator-progress")).first(),
			).toBeVisible();
			if (await startDialog.isVisible()) {
				await startDialog.getByRole("button", { name: "Bắt đầu" }).click();
			}
			await expect(page.getByTestId("navigator-progress")).toBeVisible();

			// Illustration loads cleanly outside reading-passage-content so highlights never shift
			await assertLoadedIllustration(page);
			const insidePassage = await page.evaluate(() => {
				const content = document.querySelector(
					'[data-testid="reading-passage-content"]',
				);
				const figure = document.querySelector(
					'[data-testid="reading-passage-illustration"]',
				);
				return Boolean(content && figure && content.contains(figure));
			});
			expect(insidePassage).toBe(false);

			// Answer question 1 to verify quiz interaction alongside illustration
			await page.getByText("On Yas Island in the United Arab Emirates").click();

			// Responsive & Light/Dark checks + POT screenshots
			await assertNoOverflow(page, 1440, 900);
			await capturePot(page, "1145-disney-reading-take-1440-light.png");

			await page.evaluate(() => {
				document.documentElement.classList.add("dark");
			});
			await assertNoOverflow(page, 1440, 900);
			await capturePot(page, "1145-disney-reading-take-1440-dark.png");
			await page.evaluate(() => {
				document.documentElement.classList.remove("dark");
			});

			await assertNoOverflow(page, 768, 1024);
			await capturePot(page, "1145-disney-reading-take-768-light.png");

			await assertNoOverflow(page, 375, 812);
			await capturePot(page, "1145-disney-reading-take-375-light.png");

			await assertNoOverflow(page, 320, 812);
			await page.setViewportSize({ width: 1440, height: 900 });

			// 3. Submit and verify Review Detail renders the illustration cleanly
			await page.getByRole("button", { name: "Nộp bài" }).click();
			const guard = page.getByRole("alertdialog", {
				name: "Bạn còn câu hỏi chưa làm",
			});
			await expect(guard).toBeVisible();
			await guard.getByRole("button", { name: "Nộp bài" }).click();

			await expect(page).toHaveURL(/\/learn\/quizzes\/attempt\/[^/]+$/);
			await page.getByRole("link", { name: "Xem chi tiết bài làm" }).click();
			await expect(page).toHaveURL(/\/learn\/quizzes\/attempt\/[^/]+\/detail$/);

			await assertLoadedIllustration(page);
			await assertNoOverflow(page, 1440, 900);
			await capturePot(page, "1145-disney-reading-review-1440-light.png");
		} finally {
			await studentContext.close();
		}
	});

	test("teacher uploads reading illustration on /assignments/new, assigns homework, and student views take + review (#1150)", async ({
		browser,
	}) => {
		test.setTimeout(120_000);
		const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
		const studentEmail = `hw.reading.${runToken}@test.local`;
		const hwTitle = `Homework Reading Train ${runToken}`;

		const teacherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
		const teacherPage = await teacherContext.newPage();

		try {
			const teacherEmail = await signUpViaApi(teacherPage, {
				name: "Cô Reading Homework",
			});
			const orgId = await orgIdForTeacherEmail(teacherEmail);
			const fixture = await seedQuizFixture({
				orgId,
				orgName: "unused",
				className: `Lớp HW Reading ${runToken}`,
				studentName: "Học Viên Homework",
				studentEmail,
				prompts: [],
			});

			await teacherPage.goto("/teacher/assignments/new");
			await teacherPage
				.getByRole("button", { name: "Reading", exact: true })
				.click();
			await teacherPage.getByLabel("Tiêu đề").fill(hwTitle);
			await fillRichEditor(
				teacherPage,
				"Đoạn đọc",
				"Italy introduced a high-speed rail service connecting major cities quickly and cleanly.",
			);

			// Upload a real WebP image via PUT /api/assignments/images
			const uploadSection = teacherPage.getByTestId(
				"composer-reading-illustration-section",
			);
			await expect(uploadSection).toBeVisible();
			const uploadResPromise = teacherPage.waitForResponse(
				(r) =>
					r.url().includes("/api/assignments/images") &&
					r.request().method() === "PUT",
			);
			await uploadSection
				.locator('input[type="file"]')
				.setInputFiles(SAMPLE_WEBP_FIXTURE);
			const uploadRes = await uploadResPromise;
			expect(uploadRes.status()).toBe(201);

			await assertLoadedIllustration(teacherPage);
			await expect(
				uploadSection.getByLabel("Link ảnh minh hoạ bài đọc"),
			).toHaveValue(/^\/public\/library-images\/hw-.*\.webp$/);

			await teacherPage
				.getByLabel("Nội dung câu hỏi phía học viên")
				.first()
				.fill(
					"Italy introduced a high-speed rail service connecting major cities.",
				);
			await teacherPage
				.getByRole("button", { name: "Câu 1: TRUE", exact: true })
				.click();

			// Composer responsive + Light/Dark visual checks & POT screenshots
			await assertNoOverflow(teacherPage, 1440, 900);
			await uploadSection.scrollIntoViewIfNeeded();
			await capturePot(teacherPage, "1150-reading-composer-1440-light.png");

			await teacherPage.evaluate(() => {
				document.documentElement.classList.add("dark");
			});
			await assertNoOverflow(teacherPage, 1440, 900);
			await uploadSection.scrollIntoViewIfNeeded();
			await capturePot(teacherPage, "1150-reading-composer-1440-dark.png");
			await teacherPage.evaluate(() => {
				document.documentElement.classList.remove("dark");
			});

			await assertNoOverflow(teacherPage, 768, 1024);
			await uploadSection.scrollIntoViewIfNeeded();
			await capturePot(teacherPage, "1150-reading-composer-768-light.png");

			await assertNoOverflow(teacherPage, 375, 812);
			await uploadSection.scrollIntoViewIfNeeded();
			await capturePot(teacherPage, "1150-reading-composer-375-light.png");
			await teacherPage.setViewportSize({ width: 1440, height: 900 });

			const savePromise = teacherPage.waitForResponse(
				(r) =>
					r.url().includes("/api/assignments/prompts") &&
					r.request().method() === "POST",
			);
			await teacherPage
				.getByRole("button", { name: "Lưu vào ngân hàng" })
				.first()
				.click();
			const saveRes = await savePromise;
			expect(saveRes.status()).toBe(201);
			const saved = (await saveRes.json()) as { id: string };

			const assignRes = await teacherPage.request.post(
				`${API_ORIGIN}/api/classes/${fixture.classId}/assignments`,
				{
					headers: { Origin: WEB_ORIGIN },
					data: {
						promptId: saved.id,
						due: vietnamTodayISO(),
						studentIds: [fixture.studentId],
					},
				},
			);
			expect([200, 201]).toContain(assignRes.status());
		} finally {
			await teacherContext.close();
		}

		const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
		const page = await studentContext.newPage();

		try {
			await page.goto(`${LMS_ORIGIN}/login?tab=signup`);
			await page.locator("#signup-name").fill("Học Viên Homework");
			await page.locator("#signup-email").fill(studentEmail);
			await page.locator("#signup-password").fill(PASSWORD);
			await page.locator("#signup-confirm-password").fill(PASSWORD);
			await page.locator("#signup-accept-terms").check();
			await page.locator("#panel-signup button[type='submit']").click();
			await expect(page.getByText("Email chưa được xác thực")).toBeVisible({
				timeout: 15_000,
			});
			await verifyStudentEmailFromMailLog(page, studentEmail);
			await expect(page).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}/?$`), {
				timeout: 30_000,
			});

			const dismissPlacement = page.getByRole("button", { name: "Để sau" });
			if (
				await dismissPlacement.isVisible({ timeout: 2_000 }).catch(() => false)
			) {
				await dismissPlacement.click();
			}

			await page.getByRole("link", { name: `Làm bài: ${hwTitle}` }).click();
			const startDialog = page.getByRole("alertdialog", {
				name: "Bắt đầu làm bài",
			});
			await expect(
				startDialog.or(page.getByTestId("navigator-progress")).first(),
			).toBeVisible();
			if (await startDialog.isVisible()) {
				await startDialog.getByRole("button", { name: "Bắt đầu" }).click();
			}
			await expect(page.getByTestId("navigator-progress")).toBeVisible();

			await assertLoadedIllustration(page);
			await assertNoOverflow(page, 1440, 900);
			await capturePot(page, "1150-reading-student-1440-light.png");
			await assertNoOverflow(page, 375, 812);
			await capturePot(page, "1150-reading-student-375-light.png");
			await page.setViewportSize({ width: 1440, height: 900 });

			await page.getByText("TRUE", { exact: true }).first().click();
			await page.getByRole("button", { name: "Nộp bài" }).click();
			const confirmDialog = page.getByRole("alertdialog", {
				name: "Xác nhận nộp bài",
			});
			await expect(confirmDialog).toBeVisible();
			await confirmDialog.getByRole("button", { name: "Nộp bài" }).click();
			await expect(page).toHaveURL(/\/learn\/quizzes\/attempt\/[^/]+$/);
			await page.getByRole("link", { name: "Xem chi tiết bài làm" }).click();
			await expect(page).toHaveURL(/\/learn\/quizzes\/attempt\/[^/]+\/detail$/);
			await assertLoadedIllustration(page);
		} finally {
			await studentContext.close();
		}
	});
});
