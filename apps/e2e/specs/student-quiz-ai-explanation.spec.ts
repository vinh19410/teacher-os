import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import {
	expectNoHorizontalOverflow,
	orgIdForTeacherEmail,
	seedUserViaE2e,
	signUpViaApi,
} from "./helpers";
import { seedQuizFixture } from "./helpers-quiz";
import {
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	TEACHER_BASE_URL,
	WEB_ORIGIN,
} from "./origins";

const PASSWORD = "password-8chars";
const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const CAPTURE_POT = process.env.CAPTURE_POT === "1";
const CAPTURE_POT_ISSUE = process.env.CAPTURE_POT_ISSUE ?? "1244";
const REPORT_DIR = fileURLToPath(
	new URL("../../../plans/reports", import.meta.url).href,
);
const LOCAL_DB_PATH = fileURLToPath(
	new URL("../local.db", import.meta.url).href,
);

const EXTERNAL_SOURCE_NOTE =
	"Nguồn: https://mini-ielts.com/408/reading/an-introduction-to-film-sound";
const MANUAL_EXPLANATION = "Giải thích thủ công cho câu 1 từ giáo viên.";
const QUIZ_TITLE = "Reading: An Introduction to Film Sound";

async function signInStudent(page: Page, email: string): Promise<void> {
	await page.goto(`${LMS_ORIGIN}/login`);
	await page.locator("#tab-signin").click();
	await page.locator("#signin-email").fill(email);
	await page.locator("#signin-password").fill(PASSWORD);
	await page.locator("#panel-signin button[type='submit']").click();
	await expect(page).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}/?$`), {
		timeout: 30_000,
	});
	await expect(page.getByRole("heading", { name: "Bài tập" })).toBeVisible();
}

async function enrollSecondStudent(opts: {
	orgId: string;
	classId: string;
	assignmentId: string;
	name: string;
	email: string;
}): Promise<void> {
	const db = createClient({ url: `file:${LOCAL_DB_PATH}` });
	await db.execute("PRAGMA busy_timeout = 5000;");
	try {
		const studentId = crypto.randomUUID();
		const now = Date.now();
		await db.execute({
			sql: `INSERT INTO student (id, org_id, name, email, onboarding_completed_at, placement_prompt_dismissed_at, created_at)
				VALUES (?,?,?,?,?,?,?)`,
			args: [studentId, opts.orgId, opts.name, opts.email, now, now, now],
		});
		await db.execute({
			sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, created_at)
				VALUES (?,?,?,?, 'active', ?)`,
			args: [crypto.randomUUID(), opts.orgId, opts.classId, studentId, now],
		});
		await db.execute({
			sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
				VALUES (?,?,?,?, NULL)`,
			args: [crypto.randomUUID(), opts.orgId, opts.assignmentId, studentId],
		});
	} finally {
		db.close();
	}
}

async function submitAndOpenDetail(
	page: Page,
	selectOptionCForQ1: boolean,
): Promise<string> {
	const row = page.getByRole("link", { name: `Làm bài: ${QUIZ_TITLE}` });
	await expect(row).toBeVisible();
	await row.click();
	const paper = page.getByTestId("navigator-progress");
	const startDialog = page.getByRole("alertdialog", {
		name: "Bắt đầu làm bài",
	});
	await expect(paper.or(startDialog)).toBeVisible();
	if (await startDialog.isVisible()) {
		await startDialog.getByRole("button", { name: "Bắt đầu" }).click();
	}
	await expect(paper).toBeVisible();
	await expect(page).toHaveURL(/\/learn\/quizzes\//);

	// Trả lời hết các câu (câu 1 có thể chọn sai C để thấy hiển thị câu sai giống màn review)
	await page
		.locator(`[data-question="0"] label`, {
			hasText: selectOptionCForQ1
				? "There is a mismatch between the speed of the dialogue"
				: "The nature of the dialogue emphasises key elements",
		})
		.click();
	await page
		.locator('[data-question="1"] label', {
			hasText: "may be modified in order to manipulate the audience",
		})
		.click();
	await page.locator('[data-question="2"] label', { hasText: "TRUE" }).click();

	await expect(page.getByTestId("save-state")).toHaveAttribute(
		"data-state",
		"saved",
	);

	await page.getByRole("button", { name: "Nộp bài" }).click();
	const confirmDialog = page.getByRole("alertdialog");
	await expect(confirmDialog).toBeVisible();
	await confirmDialog.getByRole("button", { name: "Nộp bài" }).click();

	await expect(page).toHaveURL(/\/learn\/quizzes\/attempt\/[^/]+$/);
	const attemptUrl = page.url();
	const attemptId = attemptUrl.split("/").pop() ?? "";

	await page.getByRole("link", { name: "Xem chi tiết bài làm" }).click();
	await expect(page).toHaveURL(/\/learn\/quizzes\/attempt\/[^/]+\/detail$/);
	return attemptId;
}

test.describe("AI quiz explanations shared once per exam", () => {
	const teacherEmail = `teacher.exp.${runToken}@test.local`;
	const student1Email = `student1.exp.${runToken}@test.local`;
	const student2Email = `student2.exp.${runToken}@test.local`;
	let orgId = "";
	let assignmentId = "";
	let attempt1Id = "";

	test("replaces external source note with reusable AI explanations across students and teacher view", async ({
		browser,
	}) => {
		test.setTimeout(120_000);

		const teacherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
		const teacherPage = await teacherContext.newPage();
		await signUpViaApi(teacherPage, {
			name: "Cô Kiểm Đề",
			email: teacherEmail,
		});
		orgId = await orgIdForTeacherEmail(teacherEmail);

		await seedUserViaE2e(teacherPage.request, {
			email: student1Email,
			password: PASSWORD,
			name: "Học Viên 1",
			role: "student",
		});
		await seedUserViaE2e(teacherPage.request, {
			email: student2Email,
			password: PASSWORD,
			name: "Học Viên 2",
			role: "student",
		});

		const fixture = await seedQuizFixture({
			orgId,
			orgName: "unused",
			className: `IELTS Reading (${runToken})`,
			studentName: "Học Viên 1",
			studentEmail: student1Email,
			prompts: [
				{
					title: QUIZ_TITLE,
					skill: "reading",
					part: "p1",
					type: "mcq",
					note: EXTERNAL_SOURCE_NOTE,
					passage:
						"<p>In Bringing Up Baby, the rapid-fire dialogue underscores key elements of the film. Realistic sounds such as the click of a door may be modified in order to manipulate the audience's response.</p>",
					intro: "<p>Choose the correct letter, A, B, C or D.</p>",
					questions: [
						{
							stem: "What does the writer suggest about Bringing Up Baby?",
							opts: [
								"The plot suffers from the filmmaker's wish to focus on humorous dialogue.",
								"The dialogue helps to make it one of the best comedy films ever produced.",
								"There is a mismatch between the speed of the dialogue and the speed of actions.",
								"The nature of the dialogue emphasises key elements of the film.",
							],
							answer: "D",
							alts: "",
							explanation: `<p>${MANUAL_EXPLANATION}</p>`,
						},
						{
							stem: "The writer refers to the 'click' of a door to make the point that realistic sounds",
							opts: [
								"are often used to give the audience a false impression of events in the film.",
								"may be interpreted in different ways by different members of the audience.",
								"may be modified in order to manipulate the audience's response to the film.",
								"tend to be more significant in films presenting realistic situations.",
							],
							answer: "C",
							alts: "",
						},
						{
							stem: "Realistic sounds are always left completely unaltered.",
							opts: null,
							answer: "FALSE",
							alts: "",
							type: "tfng",
						},
					],
				},
			],
		});
		assignmentId = fixture.assignmentIds[0] ?? "";

		await enrollSecondStudent({
			orgId,
			classId: fixture.classId,
			assignmentId,
			name: "Học Viên 2",
			email: student2Email,
		});

		// 1. Học viên 1 làm bài và mở xem lại — giữ trạng thái loading giải thích ở lượt tải đầu
		// để xác minh nhãn loading trung tính (không nhắc AI) trên 3 viewport + dark mode
		const s1Context = await browser.newContext({ baseURL: LMS_ORIGIN });
		const s1Page = await s1Context.newPage();
		let holdLoadingState = true;
		const detailRoutePattern = "**/api/student/attempts/*/detail*";
		await s1Page.route(detailRoutePattern, async (route) => {
			if (!holdLoadingState) {
				await route.continue();
				return;
			}
			const response = await route.fetch();
			if (!response.ok()) {
				await route.fulfill({ response });
				return;
			}
			const json = (await response.json()) as {
				explanationStatus?: string;
				questions?: Array<Record<string, unknown>>;
			};
			const masked = {
				...json,
				explanationStatus: "generating",
				questions: Array.isArray(json.questions)
					? json.questions.map((q, idx) => {
							if (idx === 0) return q;
							const { explanation: _exp, explanationRefs: _refs, ...rest } = q;
							return rest;
						})
					: [],
			};
			await route.fulfill({
				status: response.status(),
				contentType: "application/json",
				body: JSON.stringify(masked),
			});
		});

		await signInStudent(s1Page, student1Email);
		attempt1Id = await submitAndOpenDetail(s1Page, true);

		const q1 = s1Page.locator('fieldset[data-question="0"]');
		const q2 = s1Page.locator('fieldset[data-question="1"]');
		const q3 = s1Page.locator('fieldset[data-question="2"]');

		const loadingBanner = s1Page.getByTestId("quiz-explanation-generating");
		await expect(loadingBanner).toBeVisible();
		await expect(loadingBanner).toHaveText("Đang tải phần giải thích…");
		await expect(loadingBanner).not.toContainText(/\bAI\b/i);

		const q2Pending = q2.getByTestId("quiz-review-explanation-pending");
		const q3Pending = q3.getByTestId("quiz-review-explanation-pending");
		await expect(q2Pending).toHaveText("Đang tải phần giải thích…");
		await expect(q2Pending).not.toContainText(/\bAI\b/i);
		await expect(q3Pending).toHaveText("Đang tải phần giải thích…");
		await expect(q3Pending).not.toContainText(/\bAI\b/i);
		await expect(q1.getByTestId("quiz-review-explanation")).toBeVisible();

		const captureLoadingPot =
			CAPTURE_POT &&
			CAPTURE_POT_ISSUE !== "1094" &&
			CAPTURE_POT_ISSUE !== "1244";
		if (captureLoadingPot) {
			mkdirSync(REPORT_DIR, { recursive: true });
		}
		const loadingViewports: Array<[string, number, number, boolean]> = [
			["desktop", 1440, 900, true],
			["tablet", 768, 1024, true],
			["mobile", 375, 812, true],
			["mobile-320", 320, 568, false],
		];
		for (const [label, width, height, capture] of loadingViewports) {
			await s1Page.setViewportSize({ width, height });
			await expectNoHorizontalOverflow(s1Page, `loading-${label}-light`);
			if (captureLoadingPot && capture) {
				await s1Page.screenshot({
					path: `${REPORT_DIR}/${CAPTURE_POT_ISSUE}-explanation-loading-${label}-light.png`,
					animations: "disabled",
				});
			}
		}
		if (captureLoadingPot) {
			await s1Page.setViewportSize({ width: 1440, height: 900 });
			await s1Page.evaluate(() => {
				localStorage.setItem("theme", "dark");
				document.documentElement.classList.add("dark");
			});
			await expectNoHorizontalOverflow(s1Page, "loading-desktop-dark");
			await s1Page.screenshot({
				path: `${REPORT_DIR}/${CAPTURE_POT_ISSUE}-explanation-loading-desktop-dark.png`,
				animations: "disabled",
			});
			await s1Page.evaluate(() => {
				localStorage.setItem("theme", "light");
				document.documentElement.classList.remove("dark");
			});
		}
		await s1Page.setViewportSize({ width: 1280, height: 720 });

		holdLoadingState = false;
		await s1Page.unroute(detailRoutePattern);

		await expect(q1.getByTestId("quiz-review-explanation")).toBeVisible();
		await expect(q2.getByTestId("quiz-review-explanation")).toBeVisible({
			timeout: 15_000,
		});
		await expect(q3.getByTestId("quiz-review-explanation")).toBeVisible({
			timeout: 15_000,
		});
		await expect(loadingBanner).toHaveCount(0);

		// Không bao giờ lộ link nguồn ngoài
		await expect(s1Page.locator("body")).not.toContainText("mini-ielts.com");
		await expect(s1Page.locator("body")).not.toContainText("Nguồn:");

		// Câu 1 giữ nguyên giải thích thủ công; câu 2 & 3 dùng giải thích AI (hỗ trợ bàn phím)
		await q1.getByTestId("quiz-review-explanation").locator("summary").click();
		await expect(q1.getByText(MANUAL_EXPLANATION)).toBeVisible();
		await expect(q1.getByTestId("quiz-review-evidence-ref")).toHaveCount(0);

		const q2Summary = q2
			.getByTestId("quiz-review-explanation")
			.locator("summary");
		await q2Summary.focus();
		await s1Page.keyboard.press("Enter");
		await expect(
			q2.getByText(/Giải thích AI \(GPT-6 Luna\) cho câu 2/),
		).toBeVisible();
		const q2RefChip = q2.getByTestId("quiz-review-evidence-ref").first();
		await expect(q2RefChip).toBeVisible();
		await expect(q2RefChip).toBeEnabled();
		await expect(q2.locator("mark.evidence-hl")).toHaveCount(1);

		await q3.getByTestId("quiz-review-explanation").locator("summary").click();
		await expect(
			q3.getByText(/Giải thích AI \(GPT-6 Luna\) cho câu 3/),
		).toBeVisible();
		await expect(
			q3.getByTestId("quiz-review-evidence-ref").first(),
		).toBeVisible();

		// Kiểm tra highlight chồng lấn Q2 & Q3 trong Reading passage, toggle & nhảy hai chiều
		const passagePane = s1Page.getByTestId("reading-passage-pane");
		await expect(passagePane.locator("mark.evidence-hl")).toHaveCount(1);
		await expect(
			passagePane.getByTestId("evidence-question-badge"),
		).toHaveCount(2);

		const toggleBtn = passagePane.getByTestId("toggle-evidence-highlights");
		await expect(toggleBtn).toHaveAttribute("aria-pressed", "true");
		await toggleBtn.click();
		await expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
		await expect(passagePane.locator("mark.evidence-hl")).toHaveCount(0);

		// Bấm ref chip khi toggle đang tắt → tự bật lại và highlight active
		await q2RefChip.click();
		await expect(toggleBtn).toHaveAttribute("aria-pressed", "true");
		await expect(
			passagePane.locator('mark.evidence-hl[data-active="true"]'),
		).toBeVisible();

		// Đóng Q3 rồi bấm badge "Câu 3" ở bài đọc → tự mở Q3
		await q3.getByTestId("quiz-review-explanation").locator("summary").click();
		await expect(
			q3.getByText(/Giải thích AI \(GPT-6 Luna\) cho câu 3/),
		).toBeHidden();
		await passagePane
			.getByTestId("evidence-question-badge")
			.filter({ hasText: "Câu 3" })
			.click();
		await expect(
			q3.getByText(/Giải thích AI \(GPT-6 Luna\) cho câu 3/),
		).toBeVisible();

		// Focus lại Q2 ref trước khi chụp POT để nhìn rõ ref chip active + passage highlight
		await q2RefChip.click();
		await expect(
			passagePane.locator('mark.evidence-hl[data-active="true"]'),
		).toBeVisible();

		// Kiểm tra 3 viewport + 320px + dark mode & chụp POT nếu CAPTURE_POT=1 (1094/1244)
		const captureHighlightPot =
			CAPTURE_POT &&
			(CAPTURE_POT_ISSUE === "1094" || CAPTURE_POT_ISSUE === "1244");
		if (captureHighlightPot) {
			mkdirSync(REPORT_DIR, { recursive: true });
		}
		const potPrefix =
			CAPTURE_POT_ISSUE === "1094"
				? "1094-ai-explanation"
				: "1244-answer-explanation-highlight";
		const viewports: Array<[string, number, number, boolean]> = [
			["desktop", 1440, 900, true],
			["tablet", 768, 1024, true],
			["mobile", 375, 812, true],
			["mobile-320", 320, 568, false],
		];
		for (const [label, width, height, capture] of viewports) {
			await s1Page.setViewportSize({ width, height });
			await expectNoHorizontalOverflow(s1Page, `${label}-light`);
			if (captureHighlightPot && capture) {
				await s1Page.screenshot({
					path: `${REPORT_DIR}/${potPrefix}-${label}-light.png`,
					animations: "disabled",
				});
			}
		}
		await s1Page.setViewportSize({ width: 1440, height: 900 });
		await s1Page.evaluate(() => {
			localStorage.setItem("theme", "dark");
			document.documentElement.classList.add("dark");
		});
		await expectNoHorizontalOverflow(s1Page, "desktop-dark");
		if (captureHighlightPot) {
			await s1Page.screenshot({
				path: `${REPORT_DIR}/${potPrefix}-desktop-dark.png`,
				animations: "disabled",
			});
		}
		await s1Context.close();

		// 2. Học viên 2 nộp cùng đề → nhận ngay giải thích AI + refs đã cache
		const s2Context = await browser.newContext({ baseURL: LMS_ORIGIN });
		const s2Page = await s2Context.newPage();
		await signInStudent(s2Page, student2Email);
		await submitAndOpenDetail(s2Page, false);

		const s2q2 = s2Page.locator('fieldset[data-question="1"]');
		await expect(s2q2.getByTestId("quiz-review-explanation")).toBeVisible({
			timeout: 10_000,
		});
		await s2q2
			.getByTestId("quiz-review-explanation")
			.locator("summary")
			.click();
		await expect(
			s2q2.getByText(/Giải thích AI \(GPT-6 Luna\) cho câu 2/),
		).toBeVisible();
		await expect(
			s2q2.getByTestId("quiz-review-evidence-ref").first(),
		).toBeVisible();
		await expect(s2Page.locator("body")).not.toContainText("mini-ielts.com");
		await s2Context.close();

		// 3. Giáo viên mở màn xem bài tự chấm → thấy passage highlight, bấm ref chip highlight active, không lộ nguồn
		await teacherPage.goto(`${TEACHER_BASE_URL}/grading/${attempt1Id}`);
		await expect(teacherPage.getByTestId("auto-submission-view")).toBeVisible();
		const tQ2 = teacherPage.locator('fieldset[data-question="1"]');
		await expect(tQ2.getByTestId("quiz-review-explanation")).toBeVisible();
		await tQ2.getByTestId("quiz-review-explanation").locator("summary").click();
		await expect(
			tQ2.getByText(/Giải thích AI \(GPT-6 Luna\) cho câu 2/),
		).toBeVisible();
		const tQ2Ref = tQ2.getByTestId("quiz-review-evidence-ref").first();
		await expect(tQ2Ref).toBeVisible();
		await tQ2Ref.click();
		await expect(
			teacherPage.locator(
				'mark.evidence-hl[data-evidence-ids*="ev-passage-q1-r0"][data-active="true"]',
			),
		).toBeVisible();
		await expect(teacherPage.locator("body")).not.toContainText(
			"mini-ielts.com",
		);

		await teacherContext.close();
	});
});
