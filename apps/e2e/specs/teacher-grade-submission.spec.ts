import { mkdirSync, readFileSync } from "node:fs";
import { createClient } from "@libsql/client";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
	openAssignedWork,
	orgIdForTeacherEmail,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
} from "./helpers";
import {
	type QuizFixture,
	seedQuizFixture,
	seedSubmittedEssay,
} from "./helpers-quiz";
import {
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	TEACHER_BASE_URL,
	WEB_ORIGIN,
} from "./origins";

/**
 * #319 — Teacher grades a submitted Writing/Speaking attempt, end to end on
 * the real apps. Seeding is direct-DB (precedent helpers-quiz): the fixture
 * lives in the org bootstrapped by the teacher's real UI signup. The
 * student account is REAL auth (portal signup + mail-log verification, same
 * as student-quiz-take-review.spec).
 *
 * Teacher session and student session are both cookies on `localhost`
 * (different ports, same cookie jar) — separate contexts per role. Student
 * logins always use a FRESH context: the portal login page redirects when
 * a session exists and the last tab persists in localStorage, hiding the
 * sign-in form.
 *
 * Two flows:
 *  - Writing: seeded submitted essay → teacher opens /grading/<id> from the
 *    class Assignments tab → grades 4 criteria → student sees band +
 *    feedback on the attempt summary.
 *  - Speaking: real student submit (media upload) → teacher plays the
 *    audio, grades → student reloads and sees the result.
 */
const PASSWORD = "password-8chars";
const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const studentEmail = `grader.student.${runToken}@test.local`;
/** MP3 thật (1 giây im lặng) để thẻ <audio> load được metadata. */
const SPEAKING_SAMPLE = readFileSync(
	new URL("../fixtures/speaking-sample.mp3", import.meta.url),
);

test.describe.configure({ mode: "serial" });

let teacherContext: BrowserContext;
let teacherPage: Page;
let fixture: QuizFixture;
let writingAttemptId = "";
const practiceWritingTitle = "Writing tự luyện: remote work";

async function seedPracticeWritingTest(orgId: string): Promise<string> {
	const db = createClient({
		url: `file:${new URL("../local.db", import.meta.url).pathname}`,
	});
	await db.execute("PRAGMA busy_timeout = 5000;");
	const now = Date.now();
	const testId = crypto.randomUUID();
	const promptId = crypto.randomUUID();

	await db.execute({
		sql: `INSERT INTO assignment_prompt (
				id, org_id, task, genre, skill, part, type, title, prompt, questions, status, created_at
			) VALUES (?,?, 'task2', 'essay', 'writing', 'task2', 'opinion', 'Task 2 Remote Work', '<p>Many employees now work from home.</p>', '[]', 'ready', ?)`,
		args: [promptId, orgId, now],
	});
	await db.execute({
		sql: `INSERT INTO assignment_test (id, org_id, title, skill, time_limit_seconds, collection, test_group, status, created_at, updated_at)
			VALUES (?,?,?, 'writing', 2400, 'Cambridge 18', 'TEST 2', 'ready', ?, ?)`,
		args: [testId, orgId, practiceWritingTitle, now, now],
	});
	await db.execute({
		sql: `INSERT INTO assignment_test_part (id, test_id, prompt_id, part, position)
			VALUES (?,?,?, 'task2', 1)`,
		args: [crypto.randomUUID(), testId, promptId],
	});
	db.close();
	return testId;
}

/** Sign in through the portal login form (fresh context → sign-in tab). */
async function signIn(page: Page): Promise<void> {
	await page.goto(`${LMS_ORIGIN}/login`);
	await page.locator("#tab-signin").click();
	await page.locator("#signin-email").fill(studentEmail);
	await page.locator("#signin-password").fill(PASSWORD);
	await page.locator("#panel-signin button[type='submit']").click();
	await expect(page).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}/?$`), {
		timeout: 30_000,
	});
	await expect(page.getByRole("heading", { name: "Bài tập" })).toBeVisible();
}

/** Open the take screen for `title`; start the attempt if the gate dialog
 * shows (first entry), then wait for the paper. */
async function openPaper(page: Page, title: string): Promise<void> {
	await page.getByRole("link", { name: `Làm bài: ${title}` }).click();
	const paper = page.getByTestId("navigator-progress");
	const startDialog = page.getByRole("alertdialog", {
		name: "Bắt đầu làm bài",
	});
	await expect(paper.or(startDialog)).toBeVisible();
	if (await startDialog.isVisible()) {
		await startDialog.getByRole("button", { name: "Bắt đầu" }).click();
	}
	await expect(paper).toBeVisible();
}

/** #331 — Set band trên input[type=range] qua native prototype setter rồi
 * dispatch `input`. Playwright `fill()` không dùng được: nó gán value bằng
 * JS thường, tracker của React 19 đồng bộ ngay trong instance setter nên
 * event `input` sau đó bị coi là "không đổi" và onChange không chạy. */
async function setBand(page: Page, label: string, band: string): Promise<void> {
	await page.getByLabel(label).evaluate((el, value) => {
		const input = el as HTMLInputElement;
		const setter = Object.getOwnPropertyDescriptor(
			HTMLInputElement.prototype,
			"value",
		)?.set;
		if (!setter) throw new Error("HTMLInputElement value setter unavailable");
		setter.call(input, value);
		input.dispatchEvent(new Event("input", { bubbles: true }));
		input.dispatchEvent(new Event("change", { bubbles: true }));
	}, band);
}

test.beforeAll(async ({ browser }) => {
	test.setTimeout(120_000);
	teacherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
	teacherPage = await teacherContext.newPage();
	const teacherEmail = await signUpViaApi(teacherPage, {
		name: "Cô Chấm Bài",
	});

	// Org + membership only exist after the teacher's first /api request
	// bootstraps them — orgIdForTeacherEmail retries until then.
	const orgId = await orgIdForTeacherEmail(teacherEmail);
	fixture = await seedQuizFixture({
		orgId,
		orgName: "unused",
		className: `Lớp Chấm ${runToken}`,
		studentName: "Học Viên Chấm",
		studentEmail,
		prompts: [
			{
				title: "Writing chấm: city life",
				skill: "writing",
				part: "task2",
				type: "opinion",
				note: "",
				passage: "",
				prompt: "<p>Some people prefer to live in a big city.</p>",
				questions: [],
			},
			{
				title: "Speaking chấm: a place",
				skill: "speaking",
				part: "part2",
				type: "place",
				cueTopic: "a place you like to visit",
				cuePoints: "where it is\nwhy you like it",
				note: "",
				passage: "",
				questions: [],
			},
			{
				title: "Grammar tự chấm: quick check 3 câu",
				skill: "grammar",
				part: "g1",
				type: "mcq",
				note: "",
				passage: "",
				questions: [
					{
						stem: "She ___ to school every day.",
						opts: ["goes", "go", "going", "gone"],
						answer: "A",
						alts: "",
					},
					{
						stem: "They ___ the report yesterday.",
						opts: ["finish", "finished", "finishing", "finishes"],
						answer: "B",
						alts: "",
					},
					{
						stem: "We have lived here ___ 2020.",
						opts: ["for", "from", "since", "at"],
						answer: "C",
						alts: "",
					},
				],
			},
		],
	});
	writingAttemptId = await seedSubmittedEssay({
		orgId,
		assignmentId: fixture.assignmentIds[0] ?? "",
		studentId: fixture.studentId,
		essay: "Living in a city has many benefits.\nFirst, jobs are plentiful.",
	});
	await seedPracticeWritingTest(orgId);

	// Real portal signup once (fresh context → signup tab), then close —
	// later student logins must open their own fresh context (signIn).
	const signupContext = await browser.newContext();
	const page = await signupContext.newPage();
	await page.goto(`${LMS_ORIGIN}/login`);
	await page.locator("#tab-signup").click();
	await page.locator("#signup-name").fill("Học Viên Chấm");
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
	await expect(page.getByRole("heading", { name: "Bài tập" })).toBeVisible();
	await signupContext.close();
});

test.afterAll(async () => {
	await teacherContext.close();
});

test.describe("Teacher grades Writing/Speaking submissions", () => {
	test("teacher grades a submitted writing essay and the student sees band and feedback", async ({
		browser,
	}) => {
		test.setTimeout(
			process.env.CAPTURE_POT_ISSUE === "1202" ? 180_000 : 120_000,
		);
		await teacherPage.goto(
			`${TEACHER_BASE_URL}/classes/${fixture.classId}?tab=assignments`,
		);
		await expect(teacherPage.locator("#assigned-list")).toBeVisible();
		const row = teacherPage.locator("article.assign-item", {
			hasText: "Writing chấm: city life",
		});
		await row.getByRole("link", { name: "Chấm bài" }).click();
		await expect(teacherPage).toHaveURL(
			new RegExp(`/grading/${writingAttemptId}(\\?from=class)?$`),
		);

		await expect(
			teacherPage.getByText("Some people prefer to live in a big city."),
		).toBeVisible();
		await expect(teacherPage.getByTestId("essay-text")).toContainText(
			"First, jobs are plentiful.",
		);
		await expect(teacherPage.getByTestId("essay-word-count")).toContainText(
			"· tối thiểu 250",
		);

		// Nút thu gọn đề bài không được gãy dòng trên điện thoại (#1456).
		const promptToggle = teacherPage.getByTestId("submission-prompt-toggle");
		const toggleTextLines = () =>
			promptToggle.evaluate((button) => {
				const range = document.createRange();
				range.selectNodeContents(button.firstChild as Node);
				return range.getClientRects().length;
			});
		const gradingViewport = teacherPage.viewportSize();
		for (const width of [320, 375]) {
			await teacherPage.setViewportSize({ width, height: 812 });
			await expect(promptToggle).toHaveText("Thu gọn");
			await expect.poll(toggleTextLines).toBe(1);
			await promptToggle.click();
			await expect(promptToggle).toHaveText("Mở rộng");
			await expect.poll(toggleTextLines).toBe(1);
			await promptToggle.click();
		}
		if (gradingViewport) await teacherPage.setViewportSize(gradingViewport);

		const save = teacherPage.getByRole("button", { name: "Gửi điểm" });
		const saveDraft = teacherPage.getByTestId("save-draft");
		await expect(save).toBeDisabled();
		await expect(saveDraft).toBeDisabled();

		// Bấm giữa track khi chưa chọn vẫn ghi 4.5 (#331); Gửi điểm vẫn khoá nhưng Lưu nháp bật.
		// aria-valuetext flip "Chưa chấm" → "4.5" mới chứng minh commit xảy
		// ra — toHaveValue không falsifiable vì placeholder cũng là 4.5.
		const taskSlider = teacherPage.getByLabel("Task Response");
		await taskSlider.click();
		await expect(taskSlider).toHaveValue("4.5");
		await expect(taskSlider).toHaveAttribute("aria-valuetext", "4.5");
		await expect(save).toBeDisabled();
		await expect(saveDraft).toBeEnabled();

		// Chấm dang dở 2 tiêu chí + nhận xét nháp -> Lưu nháp -> reload giữ nguyên, học viên chưa thấy điểm
		await setBand(teacherPage, "Task Response", "6");
		await setBand(teacherPage, "Coherence & Cohesion", "6.5");
		await teacherPage
			.locator("#grade-feedback")
			.fill("Đang chấm dang dở phần mở bài.");
		await saveDraft.click();
		await expect(teacherPage.getByTestId("grade-saved")).toContainText(
			"Đã lưu nháp",
		);
		await expect(teacherPage.getByTestId("draft-status-banner")).toBeVisible();

		// Reload trang chấm: 2 tiêu chí đã lưu + nhận xét giữ nguyên, 2 tiêu chí còn lại vẫn "Chưa chấm"
		await teacherPage.reload();
		await expect(teacherPage.getByTestId("draft-status-banner")).toBeVisible();
		await expect(teacherPage.getByLabel("Task Response")).toHaveAttribute(
			"aria-valuetext",
			"6.0",
		);
		await expect(
			teacherPage.getByLabel("Coherence & Cohesion"),
		).toHaveAttribute("aria-valuetext", "6.5");
		await expect(teacherPage.getByLabel("Lexical Resource")).toHaveAttribute(
			"aria-valuetext",
			"Chưa chấm",
		);
		await expect(teacherPage.locator("#grade-feedback")).toHaveValue(
			"Đang chấm dang dở phần mở bài.",
		);

		if (process.env.CAPTURE_POT_ISSUE === "1202") {
			const potDir = new URL("../../../plans/reports", import.meta.url)
				.pathname;
			mkdirSync(potDir, { recursive: true });
			const potViewports: Array<[string, number, number]> = [
				["desktop", 1440, 900],
				["tablet", 768, 1024],
				["phone", 375, 812],
				["reflow-320", 320, 812],
			];
			try {
				for (const theme of ["light", "dark"] as const) {
					await teacherPage.evaluate((t) => {
						localStorage.setItem("theme", t);
						document.documentElement.classList.toggle("dark", t === "dark");
					}, theme);
					for (const [label, width, height] of potViewports) {
						await teacherPage.setViewportSize({ width, height });
						const overflow = await teacherPage.evaluate(
							() =>
								document.documentElement.scrollWidth >
								document.documentElement.clientWidth,
						);
						expect(
							overflow,
							`grading draft overflow at ${label} (${width}x${height}) ${theme}`,
						).toBe(false);
						if (label !== "reflow-320") {
							await teacherPage.screenshot({
								path: `${potDir}/1202-grading-draft-${label}-${theme}.png`,
								fullPage: true,
								animations: "disabled",
							});
						}
					}
				}
			} finally {
				await teacherPage.evaluate(() => {
					localStorage.setItem("theme", "light");
					document.documentElement.classList.remove("dark");
				});
				await teacherPage.setViewportSize({ width: 1280, height: 720 });
			}
		}

		// Hàng chờ /grading hiện badge "Đã lưu nháp" hoặc "Đang rà soát" nhưng vẫn ở trạng thái Chờ chấm
		await teacherPage.goto(`${TEACHER_BASE_URL}/grading`);
		const draftQueueRow = teacherPage
			.getByTestId("grading-queue-table")
			.getByRole("row")
			.filter({ hasText: "Writing chấm: city life" });
		await expect(draftQueueRow).toContainText("Chờ chấm");
		await expect(draftQueueRow.getByTestId("grading-draft-badge")).toHaveText(
			"Đã lưu nháp",
		);
		await expect(draftQueueRow.getByText("Đang rà soát")).toHaveCount(0);

		// Học viên mở bài làm khi giáo viên mới Lưu nháp -> vẫn chỉ thấy Đang chờ giáo viên chấm
		const draftStudentCtx = await browser.newContext();
		const draftStudentPage = await draftStudentCtx.newPage();
		await signIn(draftStudentPage);
		await draftStudentPage.goto(
			`${STUDENT_BASE_URL}/learn/quizzes/attempt/${writingAttemptId}`,
		);
		await expect(
			draftStudentPage.getByText("Giáo viên sẽ chấm bài viết của bạn."),
		).toBeVisible();
		await expect(draftStudentPage.getByTestId("grade-band")).toHaveCount(0);
		await draftStudentCtx.close();

		// Quay lại trang chấm để hoàn tất 4 tiêu chí -> bấm Gửi điểm -> kiểm tra popup xác nhận
		await teacherPage.goto(
			`${TEACHER_BASE_URL}/grading/${writingAttemptId}?from=class`,
		);
		await setBand(teacherPage, "Lexical Resource", "6");
		await setBand(teacherPage, "Grammatical Range & Accuracy", "6.5");
		await expect(teacherPage.getByTestId("grade-overall-band")).toHaveText(
			"6.5",
		);
		await expect(save).toBeEnabled();

		await teacherPage
			.locator("#grade-feedback")
			.fill("Ý rõ ràng.\nCần thêm ví dụ cụ thể.");
		await save.click();

		const confirmDialog = teacherPage.getByRole("dialog", {
			name: "Xác nhận gửi điểm cho học viên",
		});
		await expect(confirmDialog).toBeVisible();
		await expect(confirmDialog.getByTestId("confirm-publish-band")).toHaveText(
			"6.5",
		);
		await expect(confirmDialog).toContainText("Cần thêm ví dụ cụ thể.");

		if (process.env.CAPTURE_POT_ISSUE === "1202") {
			const potDir = new URL("../../../plans/reports", import.meta.url)
				.pathname;
			mkdirSync(potDir, { recursive: true });
			const potViewports: Array<[string, number, number]> = [
				["desktop", 1440, 900],
				["tablet", 768, 1024],
				["phone", 375, 812],
				["reflow-320", 320, 812],
			];
			try {
				for (const theme of ["light", "dark"] as const) {
					await teacherPage.evaluate((t) => {
						localStorage.setItem("theme", t);
						document.documentElement.classList.toggle("dark", t === "dark");
					}, theme);
					for (const [label, width, height] of potViewports) {
						await teacherPage.setViewportSize({ width, height });
						const overflow = await teacherPage.evaluate(
							() =>
								document.documentElement.scrollWidth >
								document.documentElement.clientWidth,
						);
						expect(
							overflow,
							`grading confirm modal overflow at ${label} (${width}x${height}) ${theme}`,
						).toBe(false);
						if (label !== "reflow-320") {
							await teacherPage.screenshot({
								path: `${potDir}/1202-grading-confirm-${label}-${theme}.png`,
								animations: "disabled",
							});
						}
					}
				}
			} finally {
				await teacherPage.evaluate(() => {
					localStorage.setItem("theme", "light");
					document.documentElement.classList.remove("dark");
				});
				await teacherPage.setViewportSize({ width: 1280, height: 720 });
			}
		}

		// Bấm Hủy -> chưa gửi điểm
		await confirmDialog.getByTestId("cancel-publish-grade").click();
		await expect(confirmDialog).toBeHidden();
		await expect(teacherPage.getByTestId("grade-saved")).toHaveCount(0);

		// Bấm lại Gửi điểm -> Xác nhận gửi điểm
		await save.click();
		await expect(confirmDialog).toBeVisible();
		await confirmDialog.getByTestId("confirm-publish-grade").click();
		await expect(confirmDialog).toBeHidden();
		await expect(teacherPage.getByTestId("grade-saved")).toContainText(
			"Đã gửi điểm",
		);
		await expect(teacherPage.getByTestId("save-draft")).toHaveCount(0);
		await expect(
			teacherPage.getByRole("button", { name: "Cập nhật điểm" }),
		).toBeVisible();

		// Sửa lại điểm sau khi đã gửi -> popup xác nhận cập nhật -> thành công
		await setBand(teacherPage, "Task Response", "6.5");
		await teacherPage.getByRole("button", { name: "Cập nhật điểm" }).click();
		const updateDialog = teacherPage.getByRole("dialog", {
			name: "Xác nhận cập nhật kết quả chấm",
		});
		await expect(updateDialog).toBeVisible();
		await updateDialog.getByTestId("confirm-publish-grade").click();
		await expect(updateDialog).toBeHidden();
		await expect(teacherPage.getByTestId("grade-saved")).toContainText(
			"Đã cập nhật điểm",
		);

		// Khôi phục về 6.0 để giữ nguyên các assertion Band 6.5 ở phần tiếp theo của test
		await setBand(teacherPage, "Task Response", "6");
		await teacherPage.getByRole("button", { name: "Cập nhật điểm" }).click();
		await expect(updateDialog).toBeVisible();
		await updateDialog.getByTestId("confirm-publish-grade").click();
		await expect(updateDialog).toBeHidden();
		await expect(teacherPage.getByTestId("grade-saved")).toContainText(
			"Đã cập nhật điểm",
		);

		await teacherPage.getByRole("link", { name: "Về lớp" }).click();
		await expect(teacherPage).toHaveURL(/tab=assignments/);
		await expect(row).toContainText("Đã chấm · Band 6.5");

		// Điều hướng SPA sang chi tiết học viên → tab Bài tập để xác minh cache
		// kernelQueryKey đã đồng bộ Band và trạng thái Đã chấm mà không reload trang.
		await teacherPage
			.getByRole("navigation", { name: "Điều hướng chính" })
			.getByRole("link", { name: "Học viên", exact: true })
			.click();
		await expect(teacherPage).toHaveURL(/\/students\/?$/);
		await teacherPage.getByRole("row", { name: /Học Viên Chấm/ }).click();
		await expect(teacherPage).toHaveURL(
			new RegExp(`/students/${fixture.studentId}$`),
		);
		const assignTab = teacherPage.getByRole("tab", {
			name: "Bài tập",
			exact: true,
		});
		await assignTab.click();
		await expect(assignTab).toHaveAttribute("aria-selected", "true");

		const studentWritingRow = teacherPage
			.getByRole("row")
			.filter({ hasText: "Writing chấm: city life" });
		await expect(studentWritingRow.locator("td").nth(3)).toHaveText("6.5");
		await expect(studentWritingRow.locator("td").nth(4)).toHaveText("Đã chấm");

		const studentSpeakingRow = teacherPage
			.getByRole("row")
			.filter({ hasText: "Speaking chấm: a place" });
		await expect(studentSpeakingRow.locator("td").nth(3)).toHaveText("—");
		await expect(studentSpeakingRow.locator("td").nth(4)).toHaveText(
			"Chưa nộp",
		);

		if (process.env.CAPTURE_POT_ISSUE === "957") {
			try {
				const profileTab = teacherPage.getByRole("tab", {
					name: "Hồ sơ",
					exact: true,
				});
				await profileTab.click();
				await expect(profileTab).toHaveAttribute("aria-selected", "true");
				await profileTab.focus();
				await teacherPage.keyboard.press("Tab");
				await teacherPage.keyboard.press("Tab");
				await teacherPage.keyboard.press("Tab");
				await expect(assignTab).toBeFocused();
				await teacherPage.keyboard.press("Enter");
				await expect(assignTab).toHaveAttribute("aria-selected", "true");
				await expect(studentWritingRow.locator("td").nth(3)).toHaveText("6.5");

				const potDir = new URL("../../../plans/reports", import.meta.url)
					.pathname;
				mkdirSync(potDir, { recursive: true });
				const potViewports: Array<[string, number, number]> = [
					["desktop", 1440, 900],
					["tablet", 768, 1024],
					["phone", 375, 812],
					["reflow-320", 320, 812],
				];
				for (const theme of ["light", "dark"] as const) {
					await teacherPage.evaluate((t) => {
						localStorage.setItem("theme", t);
						document.documentElement.classList.toggle("dark", t === "dark");
					}, theme);
					for (const [label, width, height] of potViewports) {
						await teacherPage.setViewportSize({ width, height });
						const overflow = await teacherPage.evaluate(
							() =>
								document.documentElement.scrollWidth >
								document.documentElement.clientWidth,
						);
						expect(
							overflow,
							`student assignments tab overflow at ${label} (${width}x${height}) ${theme}`,
						).toBe(false);
						if (label !== "reflow-320") {
							await teacherPage.screenshot({
								path: `${potDir}/957-student-assignments-band-${label}-${theme}.png`,
								animations: "disabled",
							});
						}
					}
				}
			} finally {
				await teacherPage.evaluate(() => {
					localStorage.setItem("theme", "light");
					document.documentElement.classList.remove("dark");
				});
				await teacherPage.setViewportSize({ width: 1280, height: 720 });
			}
		}

		// Student sees the grade on the attempt summary (fresh context).
		const sc = await browser.newContext();
		const sp = await sc.newPage();
		await signIn(sp);
		await sp.goto(
			`${STUDENT_BASE_URL}/learn/quizzes/attempt/${writingAttemptId}`,
		);
		await expect(
			sp.getByRole("heading", { name: "Kết quả chấm của giáo viên" }),
		).toBeVisible();
		await expect(sp.getByTestId("grade-band")).toHaveText("6.5");
		await expect(sp.getByTestId("grade-feedback")).toContainText(
			"Cần thêm ví dụ cụ thể.",
		);
		await expect(
			sp.getByText("Giáo viên sẽ chấm bài viết của bạn."),
		).toHaveCount(0);
		await sc.close();
	});

	test("teacher plays a submitted speaking file, grades it, and the student sees the result", async ({
		browser,
	}) => {
		// Student submits a real speaking attempt (media upload → submit).
		const sc = await browser.newContext();
		const sp = await sc.newPage();
		sp.on("dialog", (dialog) => void dialog.accept());
		await signIn(sp);
		await openPaper(sp, "Speaking chấm: a place");
		await sp.getByTestId("media-dropzone-input").setInputFiles({
			name: "bai-noi.mp3",
			mimeType: "audio/mpeg",
			buffer: SPEAKING_SAMPLE,
		});
		await expect(sp.getByTestId("speaking-media-name")).toHaveText(
			"bai-noi.mp3",
		);
		await sp.getByRole("button", { name: "Nộp bài" }).click();
		const confirmSpeaking = sp.getByRole("alertdialog", {
			name: "Xác nhận nộp bài",
		});
		await expect(confirmSpeaking).toBeVisible();
		await confirmSpeaking.getByRole("button", { name: "Nộp bài" }).click();
		await expect(
			sp.getByRole("heading", { name: "Bài nói của bạn" }),
		).toBeVisible();
		// Summary là full-page navigation (window.location.assign) — đợi URL
		// sang /attempt/<id> trước khi parse, nếu không vẫn đọc được URL take
		// screen (/learn/quizzes/<assignmentId>) và nhận nhầm assignment id.
		// Poll URL thay vì waitForURL: nếu lượt điều hướng đầu bị lượt sau huỷ
		// (ERR_ABORTED), waitForURL fail dù trang vẫn tới đúng summary.
		await expect(sp).toHaveURL(/\/learn\/quizzes\/attempt\//, {
			timeout: 30_000,
		});
		const speakingAttemptId = new URL(sp.url()).pathname.split("/").pop() ?? "";

		// Teacher opens the grading page from the class assignments tab.
		await teacherPage.goto(
			`${TEACHER_BASE_URL}/classes/${fixture.classId}?tab=assignments`,
		);
		await expect(teacherPage.locator("#assigned-list")).toBeVisible();
		const row = teacherPage.locator("article.assign-item", {
			hasText: "Speaking chấm: a place",
		});
		await row.getByRole("link", { name: "Chấm bài" }).click();
		await expect(teacherPage).toHaveURL(
			new RegExp(`/grading/${speakingAttemptId}(\\?from=class)?$`),
		);

		await expect(
			teacherPage.getByText("Describe a place you like to visit"),
		).toBeVisible();
		await teacherPage.getByRole("button", { name: "Nghe bài nói" }).click();
		await expect(teacherPage.locator('audio[src^="blob:"]')).toBeAttached();

		await setBand(teacherPage, "Fluency & Coherence", "7");
		await setBand(teacherPage, "Lexical Resource", "7");
		await setBand(teacherPage, "Grammatical Range & Accuracy", "7");
		await setBand(teacherPage, "Pronunciation", "7");
		await teacherPage.getByRole("button", { name: "Gửi điểm" }).click();
		await teacherPage.getByTestId("confirm-publish-grade").click();
		await expect(teacherPage.getByTestId("grade-saved")).toBeVisible();
		await expect(teacherPage.getByTestId("grade-overall-band")).toHaveText(
			"7.0",
		);

		// Student reload: full page load picks the fresh summary payload.
		await sp.reload();
		await expect(sp.getByTestId("grade-band")).toHaveText("7.0");
		await expect(sp.getByText("Pronunciation")).toBeVisible();
		await sc.close();
	});

	test("student submits practice writing → teacher grades from Luyện tập queue → student sees band in history (#383)", async ({
		browser,
	}) => {
		const sc = await browser.newContext();
		const sp = await sc.newPage();
		await signIn(sp);

		// 1) Học viên mở Luyện tập › Writing, bắt đầu đề tự luyện và nộp bài.
		await sp.goto(`${STUDENT_BASE_URL}/practice/writing`);
		const card = sp
			.getByTestId("practice-test-card")
			.filter({ hasText: practiceWritingTitle });
		await expect(card).toContainText("Cambridge 18");
		await card.click();
		await expect(sp).toHaveURL(/\/learn\/quizzes\/practice\//);
		await sp.getByTestId("practice-start-btn").click();

		const textarea = sp.getByLabel("Bài viết của bạn");
		await expect(textarea).toBeVisible();
		await textarea.fill(
			"Working from home offers flexibility and saves commuting time for workers.",
		);
		await expect(sp.getByTestId("save-state")).toHaveAttribute(
			"data-state",
			"saved",
		);
		await sp.getByRole("button", { name: "Nộp bài" }).click();
		const guard = sp.getByRole("alertdialog", {
			name: "Bài viết chưa đủ số từ",
		});
		await expect(guard).toBeVisible();
		await guard.getByRole("button", { name: "Nộp bài" }).click();
		await expect(sp).toHaveURL(/\/learn\/quizzes\/attempt\//, {
			timeout: 30_000,
		});
		const practiceAttemptId = new URL(sp.url()).pathname.split("/").pop() ?? "";

		// 2) Học viên vào Lịch sử thấy trạng thái thống nhất "Đã nộp — Đang
		// chờ giáo viên chấm" (TOS-30 #478; không còn "Đã nộp — tự luyện").
		await sp.goto(`${STUDENT_BASE_URL}/history`);
		const historyRow = sp
			.getByTestId("history-entry-row")
			.filter({ hasText: practiceWritingTitle });
		await expect(historyRow).toContainText("Đã nộp — Đang chờ giáo viên chấm");
		await expect(historyRow).not.toContainText("Đã nộp — tự luyện");

		// 3) Giáo viên bấm mục nav "Chấm bài" trong sidebar → lọc "Luyện tập" → bấm "Chấm bài".
		await teacherPage.goto(`${TEACHER_BASE_URL}/dashboard`);
		await teacherPage
			.getByRole("navigation", { name: "Điều hướng chính" })
			.getByRole("link", { name: "Chấm bài", exact: true })
			.click();
		await expect(teacherPage).toHaveURL(/\/grading(\?|$)/);

		await teacherPage
			.getByRole("group", { name: "Nguồn bài" })
			.getByRole("button", { name: "Luyện tập" })
			.click();
		await expect(teacherPage).toHaveURL(/mode=practice/);

		const queueRow = teacherPage
			.getByTestId("grading-queue-table")
			.getByRole("row")
			.filter({ hasText: practiceWritingTitle });
		await expect(queueRow).toContainText("Luyện tập");
		await expect(queueRow).toContainText("Chờ chấm");
		await queueRow
			.getByRole("link", { name: "Chấm bài của Học Viên Chấm" })
			.click();
		await expect(teacherPage).toHaveURL(
			new RegExp(`/grading/${practiceAttemptId}(\\?from=grading)?$`),
		);

		// 4) Giáo viên chấm 4 tiêu chí + nhận xét rồi quay lại hàng chờ chấm.
		await expect(
			teacherPage.getByRole("link", { name: "Về hàng chờ chấm" }),
		).toBeVisible();
		await setBand(teacherPage, "Task Response", "7");
		await setBand(teacherPage, "Coherence & Cohesion", "7");
		await setBand(teacherPage, "Lexical Resource", "6.5");
		await setBand(teacherPage, "Grammatical Range & Accuracy", "6.5");
		await expect(teacherPage.getByTestId("grade-overall-band")).toHaveText(
			"7.0",
		);
		await teacherPage
			.locator("#grade-feedback")
			.fill("Bố cục mạch lạc, từ vựng tự nhiên.");
		await teacherPage.getByRole("button", { name: "Gửi điểm" }).click();
		await teacherPage.getByTestId("confirm-publish-grade").click();
		await expect(teacherPage.getByTestId("grade-saved")).toBeVisible();

		await teacherPage.getByRole("link", { name: "Về hàng chờ chấm" }).click();
		await expect(teacherPage).toHaveURL(/\/grading\?mode=practice/);
		await expect(queueRow).toContainText("Đã chấm · Band 7.0");

		// Kiểm chứng REVIEW.md: 3 viewport (1440×900, 768×1024, 375×812) + 320px × 2 theme (light/dark) không tràn ngang.
		const screenshotDir = new URL(
			"../../../plans/reports/screenshots-383-grading-queue",
			import.meta.url,
		).pathname;
		mkdirSync(screenshotDir, { recursive: true });
		const viewports: Array<[string, number, number]> = [
			["desktop", 1440, 900],
			["tablet", 768, 1024],
			["phone", 375, 812],
			["reflow-320", 320, 812],
		];
		for (const theme of ["light", "dark"] as const) {
			await teacherPage.evaluate((t) => {
				localStorage.setItem("theme", t);
				document.documentElement.classList.toggle("dark", t === "dark");
			}, theme);
			for (const [label, width, height] of viewports) {
				await teacherPage.setViewportSize({ width, height });
				const overflow = await teacherPage.evaluate(
					() =>
						document.documentElement.scrollWidth >
						document.documentElement.clientWidth,
				);
				expect(
					overflow,
					`overflow at ${label} (${width}x${height}) ${theme}`,
				).toBe(false);
				if (label !== "reflow-320") {
					await teacherPage.screenshot({
						path: `${screenshotDir}/grading-queue-${label}-${theme}.png`,
						animations: "disabled",
					});
				}
			}
		}
		await teacherPage.evaluate(() => {
			localStorage.setItem("theme", "light");
			document.documentElement.classList.remove("dark");
		});
		await teacherPage.setViewportSize({ width: 1280, height: 720 });
		// 5) Học viên tải lại Lịch sử → thấy điểm Band 7.0 + trạng thái Đã chấm + Xem nhận xét.
		await sp.reload();
		await expect(historyRow).toContainText("Band 7.0");
		await expect(historyRow).toContainText("Đã chấm");
		await historyRow.getByRole("button", { name: "Xem nhận xét" }).click();
		const review = sp.getByTestId("writing-review");
		await expect(review).toBeVisible();
		await expect(review).toContainText("7.0");
		await expect(review).toContainText("Bố cục mạch lạc, từ vựng tự nhiên.");
		await sc.close();
	});

	test("student submits auto-graded MCQ quiz → teacher sees 3/3 in class panel, student Bài tập tab (Điểm column), and Dashboard excludes it from ungraded count (#977)", async ({
		browser,
	}) => {
		test.setTimeout(
			process.env.CAPTURE_POT_ISSUE === "977" ? 180_000 : 120_000,
		);
		const quizTitle = "Grammar tự chấm: quick check 3 câu";

		async function capturePotSurface(
			page: Page,
			slug: string,
			focusLocator?: ReturnType<Page["locator"]>,
		): Promise<void> {
			const potDir = new URL("../../../plans/reports", import.meta.url)
				.pathname;
			mkdirSync(potDir, { recursive: true });
			const potViewports: Array<[string, number, number]> = [
				["desktop", 1440, 900],
				["tablet", 768, 1024],
				["phone", 375, 812],
				["reflow-320", 320, 812],
			];
			try {
				for (const theme of ["light", "dark"] as const) {
					await page.evaluate((t) => {
						localStorage.setItem("theme", t);
						document.documentElement.classList.toggle("dark", t === "dark");
					}, theme);
					for (const [label, width, height] of potViewports) {
						await page.setViewportSize({ width, height });
						if (focusLocator) {
							await focusLocator.scrollIntoViewIfNeeded();
						}
						const metrics = await page.evaluate(() => {
							const de = document.documentElement;
							const overflow = de.scrollWidth > de.clientWidth;
							const offenders: string[] = [];
							if (overflow) {
								for (const el of document.querySelectorAll("*")) {
									const rect = el.getBoundingClientRect();
									if (rect.width > 0 && rect.right > de.clientWidth + 0.5) {
										const cls =
											typeof el.className === "string"
												? el.className.trim().slice(0, 60)
												: "";
										offenders.push(
											`${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${cls ? `.${cls.replace(/\s+/g, ".")}` : ""}(right=${Math.round(rect.right)})`,
										);
										if (offenders.length >= 6) break;
									}
								}
							}
							return {
								overflow,
								scrollWidth: de.scrollWidth,
								clientWidth: de.clientWidth,
								innerWidth: window.innerWidth,
								offenders,
							};
						});
						expect(
							metrics.overflow,
							`${slug} overflow at ${label} (${width}x${height}) ${theme}: scrollWidth=${metrics.scrollWidth}, clientWidth=${metrics.clientWidth}, innerWidth=${metrics.innerWidth}, offenders=${JSON.stringify(metrics.offenders)}`,
						).toBe(false);
						if (label !== "reflow-320") {
							await page.screenshot({
								path: `${potDir}/977-${slug}-${label}-${theme}.png`,
								animations: "disabled",
							});
						}
					}
				}
			} finally {
				await page.evaluate(() => {
					localStorage.setItem("theme", "light");
					document.documentElement.classList.remove("dark");
				});
				await page.setViewportSize({ width: 1280, height: 720 });
			}
		}

		// 1) Học viên làm và nộp bài trắc nghiệm Grammar 3 câu (đúng cả 3/3).
		const sc = await browser.newContext();
		const sp = await sc.newPage();
		await signIn(sp);
		await openPaper(sp, quizTitle);

		const progress = sp.getByTestId("navigator-progress");
		await expect(progress).toHaveText("Đã trả lời 0/3 câu");
		await sp.locator('[data-question="0"] label', { hasText: "goes" }).click();
		await sp
			.locator('[data-question="1"] label', { hasText: "finished" })
			.click();
		await sp.locator('[data-question="2"] label', { hasText: "since" }).click();
		await expect(progress).toHaveText("Đã trả lời 3/3 câu");
		await expect(sp.getByTestId("save-state")).toHaveAttribute(
			"data-state",
			"saved",
		);

		await sp.getByRole("button", { name: "Nộp bài" }).click();
		const confirmQuiz = sp.getByRole("alertdialog", {
			name: "Xác nhận nộp bài",
		});
		await expect(confirmQuiz).toBeVisible();
		await confirmQuiz.getByRole("button", { name: "Nộp bài" }).click();
		await expect(sp).toHaveURL(/\/learn\/quizzes\/attempt\//, {
			timeout: 30_000,
		});
		await expect(sp.getByTestId("attempt-correct-count")).toHaveText("3");
		await expect(sp.getByText("trên tổng 3 câu")).toBeVisible();
		await sc.close();

		// 2) Giáo viên mở chi tiết lớp (không gắn ?tab=assignments) → kiểm chứng panel bài tập lớp.
		await teacherPage.goto(`${TEACHER_BASE_URL}/classes/${fixture.classId}`);
		await openAssignedWork(teacherPage);
		await expect(teacherPage.locator("#assigned-list")).toBeVisible();
		const quizItem = teacherPage.locator("article.assign-item", {
			hasText: quizTitle,
		});
		await expect(quizItem).toBeVisible();
		await expect(quizItem).toContainText("Tự chấm · 3/3");
		await expect(quizItem).not.toContainText("Chấm bài");
		await expect(
			quizItem.getByRole("link", { name: /Xem bài làm/ }),
		).toBeVisible();
		if (process.env.CAPTURE_POT_ISSUE === "977") {
			await capturePotSurface(teacherPage, "class-assignments", quizItem);
		}

		// 3) Điều hướng SPA sang chi tiết học viên → tab Bài tập → kiểm chứng cột Điểm & Tự chấm.
		await teacherPage
			.getByRole("navigation", { name: "Điều hướng chính" })
			.getByRole("link", { name: "Học viên", exact: true })
			.click();
		await expect(teacherPage).toHaveURL(/\/students\/?$/);
		await teacherPage.getByRole("row", { name: /Học Viên Chấm/ }).click();
		await expect(teacherPage).toHaveURL(
			new RegExp(`/students/${fixture.studentId}$`),
		);
		const assignTab = teacherPage.getByRole("tab", {
			name: "Bài tập",
			exact: true,
		});
		if (process.env.CAPTURE_POT_ISSUE === "977") {
			const profileTab = teacherPage.getByRole("tab", {
				name: "Hồ sơ",
				exact: true,
			});
			await profileTab.focus();
			await teacherPage.keyboard.press("Tab");
			await teacherPage.keyboard.press("Tab");
			await teacherPage.keyboard.press("Tab");
			await expect(assignTab).toBeFocused();
			await teacherPage.keyboard.press("Enter");
		} else {
			await assignTab.click();
		}
		await expect(assignTab).toHaveAttribute("aria-selected", "true");

		const columnHeaders = teacherPage.getByRole("columnheader");
		await expect(columnHeaders.nth(3)).toHaveText("Điểm");
		const quizStudentRow = teacherPage
			.getByRole("row")
			.filter({ hasText: quizTitle });
		await expect(quizStudentRow.locator("td").nth(3)).toHaveText("3/3");
		await expect(quizStudentRow.locator("td").nth(4)).toHaveText("Tự chấm");

		const writingStudentRow = teacherPage
			.getByRole("row")
			.filter({ hasText: "Writing chấm: city life" });
		await expect(writingStudentRow.locator("td").nth(3)).toHaveText("6.5");
		await expect(writingStudentRow.locator("td").nth(4)).toHaveText("Đã chấm");

		if (process.env.CAPTURE_POT_ISSUE === "977") {
			await capturePotSurface(
				teacherPage,
				"student-assignments",
				quizStudentRow,
			);
		}

		// 4) Điều hướng SPA sang Dashboard → khối Toàn trung tâm loại trừ bài tự chấm khỏi "Bài tập chưa có điểm".
		await teacherPage
			.getByRole("navigation", { name: "Điều hướng chính" })
			.getByRole("link", { name: "Tổng quan", exact: true })
			.click();
		await expect(teacherPage).toHaveURL(/\/dashboard\/?$/);
		const orgStatsSection = teacherPage.locator("section").filter({
			has: teacherPage.getByRole("heading", { name: "Toàn trung tâm" }),
		});
		await expect(orgStatsSection).toBeVisible();
		await expect(orgStatsSection).toContainText("Bài tập chưa có điểm");
		await expect(orgStatsSection).toContainText(
			"Writing & Speaking giao lớp chờ chấm",
		);
		await expect(
			orgStatsSection.getByTestId("org-stats-ungraded-count"),
		).toHaveText("0");

		if (process.env.CAPTURE_POT_ISSUE === "977") {
			await capturePotSurface(
				teacherPage,
				"dashboard-org-stats",
				orgStatsSection,
			);
		}
	});

	test("communication class uses 100-point FOU&FT rubric across /grading, draft/publish, class/student tabs, and student portal (#1214)", async ({
		browser,
	}) => {
		test.setTimeout(
			process.env.CAPTURE_POT_ISSUE === "1214" ? 240_000 : 120_000,
		);

		async function capturePot1214(page: Page, slug: string): Promise<void> {
			if (process.env.CAPTURE_POT_ISSUE !== "1214") return;
			const potDir = new URL("../../../plans/reports", import.meta.url)
				.pathname;
			mkdirSync(potDir, { recursive: true });
			const potViewports: Array<[string, number, number]> = [
				["desktop", 1440, 900],
				["tablet", 768, 1024],
				["phone", 375, 812],
				["reflow-320", 320, 812],
			];
			try {
				for (const theme of ["light", "dark"] as const) {
					await page.evaluate((t) => {
						localStorage.setItem("theme", t);
						document.documentElement.classList.toggle("dark", t === "dark");
					}, theme);
					for (const [label, width, height] of potViewports) {
						await page.setViewportSize({ width, height });
						const overflow = await page.evaluate(
							() =>
								document.documentElement.scrollWidth >
								document.documentElement.clientWidth,
						);
						expect(
							overflow,
							`1214-${slug} overflow at ${label} (${width}x${height}) ${theme}`,
						).toBe(false);
						if (label !== "reflow-320") {
							await page.screenshot({
								path: `${potDir}/1214-comm-grading-${slug}-${label}-${theme}.png`,
								animations: "disabled",
							});
						}
					}
				}
			} finally {
				await page.evaluate(() => {
					localStorage.setItem("theme", "light");
					document.documentElement.classList.remove("dark");
				});
				await page.setViewportSize({ width: 1280, height: 720 });
			}
		}

		const db = createClient({
			url: `file:${new URL("../local.db", import.meta.url).pathname}`,
		});
		await db.execute("PRAGMA busy_timeout = 5000;");
		const now = Date.now();
		const nowISO = new Date(now).toISOString();
		const commClassId = crypto.randomUUID();
		const commPromptWritingId = crypto.randomUUID();
		const commAssignWritingId = crypto.randomUUID();
		const commPromptSpeakingId = crypto.randomUUID();
		const commAssignSpeakingId = crypto.randomUUID();
		const commWritingAttemptId = crypto.randomUUID();
		const commSpeakingAttemptId = crypto.randomUUID();
		const commWritingTitle = "Writing giao tiếp: email xin nghỉ";
		const commSpeakingTitle = "Speaking giao tiếp: daily routine";

		try {
			await db.execute({
				sql: `INSERT INTO class (id, org_id, name, type, level, mode, status, created_at)
					VALUES (?,?, 'Giao tiếp A2 — Tối 2/4', 'communication', '', 'standard', 'active', ?)`,
				args: [commClassId, fixture.orgId, now],
			});
			await db.execute({
				sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, created_at)
					VALUES (?,?,?,?,'active',?)`,
				args: [
					crypto.randomUUID(),
					fixture.orgId,
					commClassId,
					fixture.studentId,
					now,
				],
			});
			await db.execute({
				sql: `INSERT INTO assignment_prompt (
						id, org_id, task, genre, skill, part, type, title, band, source,
						prompt, intro, passage, transcript, cue_topic, cue_points,
						audio_name, image_url, questions, option_bank, groups, note, status, created_at
					) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'ready', ?)`,
				args: [
					commPromptWritingId,
					fixture.orgId,
					"task2",
					"",
					"writing",
					"task1",
					"email",
					commWritingTitle,
					"",
					"",
					"<p>Write a short email to your manager asking for a day off.</p>",
					"",
					"",
					"",
					"",
					"",
					"",
					"",
					"[]",
					"[]",
					"[]",
					"",
					now,
				],
			});
			await db.execute({
				sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, note, created_at)
					VALUES (?,?,?,?,?,'2030-01-15','',?)`,
				args: [
					commAssignWritingId,
					fixture.orgId,
					commClassId,
					commPromptWritingId,
					commWritingTitle,
					now,
				],
			});
			await db.execute({
				sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
					VALUES (?,?,?,?,?)`,
				args: [
					crypto.randomUUID(),
					fixture.orgId,
					commAssignWritingId,
					fixture.studentId,
					nowISO,
				],
			});
			await db.execute({
				sql: `INSERT INTO quiz_attempt (
						id, org_id, assignment_id, student_id, status, questions_snapshot, answers, essay, started_at, submitted_at
					) VALUES (?,?,?,?,'submitted','[]','{}',?,?,?)`,
				args: [
					commWritingAttemptId,
					fixture.orgId,
					commAssignWritingId,
					fixture.studentId,
					"Dear Ms. Lan, I am writing to request one day of leave tomorrow because of a family matter.",
					now - 300_000,
					now,
				],
			});

			await db.execute({
				sql: `INSERT INTO assignment_prompt (
						id, org_id, task, genre, skill, part, type, title, band, source,
						prompt, intro, passage, transcript, cue_topic, cue_points,
						audio_name, image_url, questions, option_bank, groups, note, status, created_at
					) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'ready', ?)`,
				args: [
					commPromptSpeakingId,
					fixture.orgId,
					"task2",
					"",
					"speaking",
					"part1",
					"daily",
					commSpeakingTitle,
					"",
					"",
					"<p>Talk about your daily routine on weekdays.</p>",
					"",
					"",
					"",
					"",
					"",
					"",
					"",
					"[]",
					"[]",
					"[]",
					"",
					now + 1,
				],
			});
			await db.execute({
				sql: `INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due, note, created_at)
					VALUES (?,?,?,?,?,'2030-01-16','',?)`,
				args: [
					commAssignSpeakingId,
					fixture.orgId,
					commClassId,
					commPromptSpeakingId,
					commSpeakingTitle,
					now + 1,
				],
			});
			await db.execute({
				sql: `INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at)
					VALUES (?,?,?,?,?)`,
				args: [
					crypto.randomUUID(),
					fixture.orgId,
					commAssignSpeakingId,
					fixture.studentId,
					nowISO,
				],
			});
			await db.execute({
				sql: `INSERT INTO quiz_attempt (
						id, org_id, assignment_id, student_id, status, questions_snapshot, answers, essay, started_at, submitted_at
					) VALUES (?,?,?,?,'submitted','[]','{}','',?,?)`,
				args: [
					commSpeakingAttemptId,
					fixture.orgId,
					commAssignSpeakingId,
					fixture.studentId,
					now - 200_000,
					now + 1,
				],
			});
		} finally {
			db.close();
		}

		// 1) Giáo viên mở /grading: thấy filter Phương thức (IELTS / Giao tiếp) + tag
		await teacherPage.goto(`${TEACHER_BASE_URL}/grading`);
		const methodGroup = teacherPage.getByRole("group", { name: "Phương thức" });
		await expect(methodGroup).toBeVisible();
		await expect(teacherPage.getByText(commWritingTitle)).toBeVisible();
		await capturePot1214(teacherPage, "queue");

		await methodGroup.getByRole("button", { name: /Giao tiếp/ }).click();
		await expect(teacherPage).toHaveURL(/program=communication/);
		await expect(teacherPage.getByText(commWritingTitle)).toBeVisible();
		await expect(teacherPage.getByText("Writing chấm: city life")).toHaveCount(
			0,
		);

		// 2) Mở trang chấm bài lớp Giao tiếp → mở modal Rubric → lưu nháp → gửi điểm
		await teacherPage.goto(
			`${TEACHER_BASE_URL}/grading/${commWritingAttemptId}?from=queue`,
		);
		await expect(teacherPage.getByTestId("grading-method-label")).toContainText(
			"Thang điểm 100",
		);
		await expect(
			teacherPage.getByTestId("grade-form-method-badge"),
		).toContainText("Giao tiếp");

		await teacherPage.getByTestId("open-communication-rubric").click();
		const rubricModal = teacherPage.getByTestId("communication-rubric-table");
		await expect(rubricModal).toBeVisible();
		await expect(rubricModal).toContainText("90–100 (Band 5)");
		await expect(rubricModal).toContainText("Task Response");
		await capturePot1214(teacherPage, "rubric");
		await teacherPage.getByTestId("close-rubric-modal").click();
		await expect(rubricModal).toBeHidden();

		// Lưu nháp 2 tiêu chí trước -> reload -> giữ nguyên nháp
		await teacherPage.getByTestId("grade-task-preset-80").click();
		await teacherPage.getByTestId("grade-coherence-preset-80").click();
		await expect(
			teacherPage.getByTestId("grade-task-rubric-desc"),
		).toContainText("80 (Band 4)");
		await teacherPage.getByTestId("save-draft").click();
		await expect(teacherPage.getByTestId("grade-saved")).toContainText(
			"Đã lưu nháp",
		);
		await teacherPage.reload();
		await expect(teacherPage.getByTestId("draft-status-banner")).toBeVisible();

		// Nhập đủ 4 tiêu chí (80, 80, 90, 85 -> 84/100) + nhận xét -> gửi điểm
		await teacherPage.locator("#grade-lexical-number").fill("90");
		await teacherPage.locator("#grade-grammar-number").fill("85");
		await expect(teacherPage.getByTestId("grade-overall-band")).toHaveText(
			"84/100",
		);
		await teacherPage
			.locator("#grade-feedback")
			.fill("Cấu trúc email rõ ràng, diễn đạt tự nhiên.");
		await capturePot1214(teacherPage, "form");

		await teacherPage.getByTestId("publish-grade").click();
		const confirmModal = teacherPage.getByRole("dialog", {
			name: "Xác nhận gửi điểm cho học viên",
		});
		await expect(confirmModal).toBeVisible();
		await expect(confirmModal.getByTestId("confirm-publish-band")).toHaveText(
			"84/100",
		);
		await confirmModal.getByTestId("confirm-publish-grade").click();
		await expect(confirmModal).toBeHidden();
		await expect(teacherPage.getByTestId("grade-saved")).toContainText(
			"Đã gửi điểm",
		);

		// 3) Kiểm chứng tab Bài tập lớp & tab Bài tập học viên
		await teacherPage.goto(
			`${TEACHER_BASE_URL}/classes/${commClassId}?tab=assignments`,
		);
		const commAssignItem = teacherPage.locator("article.assign-item", {
			hasText: commWritingTitle,
		});
		await expect(commAssignItem).toContainText("Đã chấm · 84/100");
		await expect(commAssignItem).not.toContainText("Band");

		await teacherPage.goto(
			`${TEACHER_BASE_URL}/students/${fixture.studentId}?tab=assign`,
		);
		const studentCommRow = teacherPage
			.getByRole("row")
			.filter({ hasText: commWritingTitle });
		await expect(studentCommRow.locator("td").nth(3)).toHaveText("84/100");
		await expect(studentCommRow.locator("td").nth(4)).toHaveText("Đã chấm");

		// 4) Cổng học viên: AttemptGradeCard & ClassDetailView hiển thị XX/100
		const sc = await browser.newContext();
		const sp = await sc.newPage();
		await signIn(sp);
		await sp.goto(
			`${STUDENT_BASE_URL}/learn/quizzes/attempt/${commWritingAttemptId}`,
		);
		await expect(sp.getByText("Giao tiếp · Thang điểm 100")).toBeVisible();
		await expect(sp.getByText("Điểm tổng")).toBeVisible();
		await expect(sp.getByTestId("grade-band")).toHaveText("84/100");
		await expect(sp.getByText("Band tổng")).toHaveCount(0);
		await capturePot1214(sp, "student-grade");

		await sp.goto(`${STUDENT_BASE_URL}/classes/${commClassId}`);
		await expect(sp.getByText("Điểm trung bình")).toBeVisible();
		await expect(sp.getByText("84/100").first()).toBeVisible();
		await expect(sp.getByText("Trên 1 bài đã chấm")).toBeVisible();
		await expect(sp.getByText("Band trung bình")).toHaveCount(0);
		await capturePot1214(sp, "student-class");
		await sc.close();
	});
});
