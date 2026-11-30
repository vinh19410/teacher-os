import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import {
	orgIdForTeacherEmail,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
} from "./helpers";
import { type QuizFixture, seedQuizFixture } from "./helpers-quiz";
import { LMS_ORIGIN, STUDENT_BASE_URL, WEB_ORIGIN } from "./origins";

const PASSWORD = "password-8chars";
const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const CAPTURE_POT_DIR = process.env.CAPTURE_POT_DIR ?? "";

const SHADOWING_TITLE = `E2E Shadowing ${runToken} — Do You Speak English?`;

const SHADOWING_QUESTIONS = [
	{
		stem: "Excuse me. Sorry. Do you speak English?",
		opts: null,
		answer: "PASS",
		alts: "",
		type: "shadowing",
		translation: "Xin lỗi, làm phiền chút. Bạn có nói tiếng Anh không?",
	},
	{
		stem: "No, I don't. Sorry.",
		opts: null,
		answer: "PASS",
		alts: "",
		type: "shadowing",
		translation: "Không, tôi không nói. Xin lỗi nhé.",
	},
	{
		stem: "If you go down that way — there's a village!",
		opts: null,
		answer: "PASS",
		alts: "",
		type: "shadowing",
		translation: "Nếu bạn đi xuống lối kia — có một ngôi làng đó!",
	},
];

async function assertNoOverflow(
	page: Page,
	width: number,
	height: number,
): Promise<void> {
	await page.setViewportSize({ width, height });
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth > window.innerWidth + 1,
	);
	expect(overflow, `horizontal overflow at ${width}x${height}`).toBe(false);
}

async function capturePot(page: Page, filename: string): Promise<void> {
	if (!CAPTURE_POT_DIR) return;
	mkdirSync(CAPTURE_POT_DIR, { recursive: true });
	await page.screenshot({
		path: `${CAPTURE_POT_DIR}/${filename}`,
		animations: "disabled",
	});
}

test.describe("Shadowing practice UI (#1091)", () => {
	test("teacher preview in study pack + student take, reload resume, responsive reflow, summary & detail review", async ({
		browser,
	}) => {
		test.setTimeout(120_000);

		const teacherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
		const teacherPage = await teacherContext.newPage();
		const studentEmail = `shadow.student.${runToken}@test.local`;
		let fixture: QuizFixture;

		try {
			const teacherEmail = await signUpViaApi(teacherPage, {
				name: "Cô Shadowing",
			});
			const orgId = await orgIdForTeacherEmail(teacherEmail);

			fixture = await seedQuizFixture({
				orgId,
				orgName: "unused",
				className: `Lớp Shadowing ${runToken}`,
				studentName: "Học Viên Shadowing",
				studentEmail,
				prompts: [
					{
						title: SHADOWING_TITLE,
						skill: "listening",
						part: "s1",
						type: "shadowing",
						note: "",
						passage: "",
						intro: "Nghe mẫu từng câu và nói đuổi theo nhịp.",
						questions: SHADOWING_QUESTIONS,
					},
				],
			});

			// 1. Teacher opens seeded First Step/GT2 study pack and previews Day 2 (shadowing)
			await teacherPage.goto(
				"/teacher/assignments/packs/syspack-first-step-gt2",
			);
			await teacherPage
				.getByRole("navigation", { name: "Danh sách buổi học" })
				.getByRole("button", { name: /Buổi 2 — Do You Speak English\?/i })
				.click();

			await expect(
				teacherPage.getByText(/Danh sách câu shadowing/i),
			).toBeVisible();
			await expect(
				teacherPage.getByText(
					"Xin lỗi, làm phiền chút. Bạn có nói tiếng Anh không?",
				),
			).toBeVisible();

			await teacherPage.getByRole("tab", { name: "Làm thử" }).click();
			await expect(
				teacherPage.getByTestId("shadowing-sentence-pos"),
			).toContainText("Câu 01/");
			await expect(
				teacherPage.getByTestId("shadowing-mic-disabled-hint"),
			).toBeVisible();
			await expect(
				teacherPage.getByRole("button", { name: /Bắt đầu ghi âm/i }),
			).toHaveCount(0);

			await teacherPage
				.getByRole("button", { name: /Gõ câu để kiểm tra/i })
				.click();
			await teacherPage
				.getByLabel(/Gõ lại câu bạn vừa nói/i)
				.fill("Excuse me sorry do you speak English");
			await teacherPage.getByRole("button", { name: /Chấm thử/i }).click();
			await expect(teacherPage.getByTestId("shadowing-score")).toHaveText(
				"100%",
			);

			await teacherPage.setViewportSize({ width: 1440, height: 900 });
			await capturePot(teacherPage, "1091-shadowing-teacher-preview.png");
		} finally {
			await teacherContext.close();
		}

		// 2. Register & verify student portal account via real mail-log flow
		const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
		const page = await studentContext.newPage();
		page.on("dialog", (d) => void d.accept());

		try {
			await page.goto(`${LMS_ORIGIN}/login?tab=signup`);
			await page.locator("#signup-name").fill("Học Viên Shadowing");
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

			// Open shadowing assignment
			await page
				.getByRole("link", { name: `Làm bài: ${SHADOWING_TITLE}` })
				.click();
			const startDialog = page.getByRole("alertdialog", {
				name: "Bắt đầu làm bài",
			});
			await expect(startDialog).toBeVisible();
			await startDialog.getByRole("button", { name: "Bắt đầu" }).click();

			await expect(page.getByTestId("shadowing-sentence-pos")).toHaveText(
				"Câu 01/03",
			);
			await expect(page.getByText("Nhấn để nói theo câu mẫu")).toBeVisible();

			// Toggle translation & check sentence 1 via typed fallback
			await page.getByRole("button", { name: /Nghĩa tiếng Việt/i }).click();
			await expect(
				page.getByText("Xin lỗi, làm phiền chút. Bạn có nói tiếng Anh không?"),
			).toBeVisible();

			await page.getByRole("button", { name: /Gõ câu để kiểm tra/i }).click();
			await page
				.getByLabel(/Gõ lại câu bạn vừa nói/i)
				.fill("Excuse me sorry do you speak English");
			await page.getByRole("button", { name: /Chấm thử/i }).click();
			await expect(page.getByTestId("shadowing-score")).toHaveText("100%");

			// Responsive checks & desktop/tablet/mobile Light/Dark POT captures
			await assertNoOverflow(page, 1440, 900);
			await capturePot(page, "1091-shadowing-desktop-light.png");

			const themeSwitch = page.getByRole("switch", { name: "Giao diện tối" });
			await themeSwitch.click();
			await capturePot(page, "1091-shadowing-desktop-dark.png");
			await themeSwitch.click();

			await assertNoOverflow(page, 768, 1024);
			await capturePot(page, "1091-shadowing-tablet.png");

			await assertNoOverflow(page, 375, 812);
			await capturePot(page, "1091-shadowing-mobile.png");

			await assertNoOverflow(page, 320, 812);
			await page.setViewportSize({ width: 1440, height: 900 });

			// Next sentence -> self assess Cần luyện thêm
			await page.getByRole("button", { name: /Câu sau/i }).click();
			await expect(page.getByTestId("shadowing-sentence-pos")).toHaveText(
				"Câu 02/03",
			);
			await page.getByRole("button", { name: /Cần luyện thêm/i }).click();

			await expect(page.getByTestId("save-state")).toHaveAttribute(
				"data-state",
				"saved",
			);

			// Reload -> Resume dialog restores persisted state
			await page.reload();
			const resumeDialog = page.getByRole("alertdialog", {
				name: "Tiếp tục bài làm",
			});
			await expect(resumeDialog).toBeVisible();
			await resumeDialog.getByRole("button", { name: "Tiếp tục" }).click();

			await expect(page.getByTestId("shadowing-score")).toHaveText("100%");
			await expect(page.getByText(/2\/3 câu đã luyện/i)).toBeVisible();

			// Submit with 1 remaining todo sentence -> guard copy for shadowing
			await page.getByRole("button", { name: "Nộp bài" }).click();
			const guard = page.getByRole("alertdialog", {
				name: "Bạn còn câu chưa luyện",
			});
			await expect(guard).toContainText("1 câu chưa luyện shadowing");
			await guard.getByRole("button", { name: "Nộp bài" }).click();

			// Summary page
			await expect(page).toHaveURL(/\/learn\/quizzes\/attempt\/[^/]+$/);
			await expect(page.getByTestId("shadowing-summary-panel")).toBeVisible();
			await expect(page.getByTestId("shadowing-kpi-avg")).toHaveText("100%");
			await expect(page.getByTestId("shadowing-kpi-pass")).toHaveText("1/3");
			await expect(page.getByText("Bảng đáp án")).toHaveCount(0);
			await capturePot(page, "1091-shadowing-summary.png");

			// Detail review page
			await page
				.getByRole("link", { name: /Xem chi tiết & luyện lại/i })
				.click();
			await expect(page).toHaveURL(/\/learn\/quizzes\/attempt\/[^/]+\/detail$/);
			await expect(page.getByTestId("shadowing-sentence-pos")).toHaveText(
				"Câu 01/03",
			);
			await expect(page.getByText("Nhấn để nói theo câu mẫu")).toBeVisible();
			await expect(page.getByTestId("shadowing-score")).toHaveText("100%");
			expect(fixture.assignmentIds.length).toBe(1);
		} finally {
			await studentContext.close();
		}
	});
});
