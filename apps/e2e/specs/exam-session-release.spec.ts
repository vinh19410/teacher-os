/**
 * Bài giao cho buổi thi: học viên không thấy cho tới giờ thi, giáo viên mở sớm
 * được, và tới giờ thì bài tự hiện khi học viên mở trang.
 */
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
	acceptEnrollment,
	addDaysISO,
	expectNoHorizontalOverflow,
	orgIdForTeacherEmail,
	seedStudent,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
	vietnamTodayISO,
	vnWeekdayMon0,
} from "./helpers";
import { seedDatedClass } from "./helpers-dated-class";
import {
	API_ORIGIN,
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	TEACHER_BASE_URL,
	WEB_ORIGIN,
} from "./origins";

const PASSWORD = "password-8chars";
const REPORTS_DIR = fileURLToPath(
	new URL("../../../plans/reports/", import.meta.url),
);
const JSON_HEADERS = { Origin: WEB_ORIGIN, "Content-Type": "application/json" };

async function runSql(
	statements: { sql: string; args: (string | number)[] }[],
) {
	const db = createClient({
		url: `file:${new URL("../local.db", import.meta.url).pathname}`,
	});
	try {
		await db.execute("PRAGMA busy_timeout = 5000;");
		for (const statement of statements) await db.execute(statement);
	} finally {
		db.close();
	}
}

/** Ảnh 3 khổ màn hình, sáng và tối; `subject` là phần phải nằm trong ảnh. */
async function shots(page: Page, name: string, subject: Locator) {
	if (process.env.CAPTURE_POT !== "1") return;
	for (const [width, height] of [
		[1440, 900],
		[768, 1024],
		[375, 812],
	] as const) {
		await page.setViewportSize({ width, height });
		await subject.scrollIntoViewIfNeeded();
		for (const theme of ["light", "dark"] as const) {
			await page.evaluate((next) => {
				document.documentElement.classList.toggle("dark", next === "dark");
			}, theme);
			await page.waitForTimeout(250);
			await page.screenshot({
				path: `${REPORTS_DIR}1418-${name}-${width}-${theme}.png`,
			});
		}
		await page.evaluate(() =>
			document.documentElement.classList.remove("dark"),
		);
	}
	await page.setViewportSize({ width: 1440, height: 900 });
}

test("a test paper stays hidden until the teacher opens it early or the session starts", async ({
	page,
	context,
}) => {
	test.setTimeout(240_000);
	const stamp = Date.now();
	const today = vietnamTodayISO();
	const examDate = addDaysISO(today, 1);
	const className = `IELTS Giữa kỳ ${stamp}`;
	const earlyTitle = `Writing Task 2 · Giáo dục ${stamp}`;
	const onTimeTitle = `Writing Task 2 · Môi trường ${stamp}`;
	const studentEmail = `student.1418.${stamp}@test.local`;

	const teacherEmail = await signUpViaApi(page, { name: `Cô Lan ${stamp}` });
	const orgId = await orgIdForTeacherEmail(teacherEmail);
	const template = await page.request.post(
		`${API_ORIGIN}/api/syllabus-templates`,
		{
			data: {
				name: `Giáo trình ${stamp}`,
				type: "ielts",
				level: "Band 6.5",
				skills: ["Writing"],
				description: "",
				totalLessons: 2,
				modules: [
					{
						title: "Module 1",
						description: "",
						lessons: [
							{
								title: "Mid-term test",
								objectives: "",
								materials: "",
								kind: "midterm",
							},
							{
								title: "Chữa bài",
								objectives: "",
								materials: "",
								kind: "lesson",
							},
						],
					},
				],
			},
			headers: JSON_HEADERS,
		},
	);
	expect(template.status()).toBe(201);
	const { id: templateId } = (await template.json()) as { id: string };
	const classId = await seedDatedClass(page, {
		name: className,
		templateId,
		startDate: examDate,
		schedule: {
			days: [vnWeekdayMon0(examDate)],
			start: "19:00",
			end: "20:30",
		},
		sessionsTotal: 2,
	});
	const student = await seedStudent({
		teacherEmail,
		name: "Nguyễn Minh Anh",
		email: studentEmail,
		onboarded: true,
		placementPromptDismissed: true,
	});
	const enroll = await page.request.post(
		`${API_ORIGIN}/api/classes/${classId}/enroll`,
		{ data: { studentId: student.id }, headers: JSON_HEADERS },
	);
	expect(enroll.status()).toBe(201);
	await acceptEnrollment(page, ((await enroll.json()) as { id: string }).id);
	await runSql(
		[earlyTitle, onTimeTitle].map((title) => ({
			sql: `INSERT INTO assignment_prompt (
				id, org_id, task, genre, skill, part, type, title, band, source, prompt, status, created_at
			) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			args: [
				crypto.randomUUID(),
				orgId,
				"task2",
				"opinion",
				"writing",
				"task2",
				"opinion",
				title,
				"6.5",
				"",
				"<p>Some people believe university education should be free.</p>",
				"ready",
				Date.now(),
			],
		})),
	);

	// Giáo viên giao hai đề cho buổi thi ngày mai.
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto(`${TEACHER_BASE_URL}/classes/${classId}?tab=assignments`);
	await page
		.getByRole("button", { name: /Giao bài tập/ })
		.first()
		.click();
	const assignDialog = page.getByRole("dialog", {
		name: new RegExp(`Giao bài tập · ${className}`),
	});
	await assignDialog
		.getByLabel("Gắn với buổi học (không bắt buộc)")
		.selectOption(examDate);
	await expect(assignDialog.getByTestId("assign-exam-lock-note")).toContainText(
		"tự mở lúc 19:00",
	);
	for (const title of [earlyTitle, onTimeTitle]) {
		await assignDialog.getByRole("button").filter({ hasText: title }).click();
	}
	await shots(
		page,
		"assign-exam",
		assignDialog.getByTestId("assign-exam-lock-note"),
	);
	await assignDialog.getByRole("button", { name: "Giao 2 bài tập" }).click();
	await expect(assignDialog).toBeHidden({ timeout: 15_000 });

	const lockedRow = (title: string) =>
		page.getByRole("article", { name: title });
	await expect(lockedRow(earlyTitle)).toContainText(
		"Chưa mở · Tự mở lúc 19:00",
	);
	await expectNoHorizontalOverflow(page, "class assignments");
	await shots(page, "class-locked", lockedRow(earlyTitle));

	// Học viên vào trang buổi thi: chưa thấy đề.
	const browser = context.browser();
	if (!browser) throw new Error("Playwright browser is unavailable");
	const studentContext = await browser.newContext();
	try {
		const studentPage = await studentContext.newPage();
		await studentPage.setViewportSize({ width: 1440, height: 900 });
		await studentPage.goto(`${LMS_ORIGIN}/login?tab=signup`);
		await studentPage.locator("#signup-name").fill("Nguyễn Minh Anh");
		await studentPage.locator("#signup-email").fill(studentEmail);
		await studentPage.locator("#signup-password").fill(PASSWORD);
		await studentPage.locator("#signup-confirm-password").fill(PASSWORD);
		await studentPage.locator("#signup-accept-terms").check();
		await studentPage.locator("#panel-signup button[type='submit']").click();
		await expect(studentPage.getByText("Email chưa được xác thực")).toBeVisible(
			{ timeout: 15_000 },
		);
		await verifyStudentEmailFromMailLog(studentPage, studentEmail);
		await expect(studentPage).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}/?$`), {
			timeout: 30_000,
		});

		const sessionUrl = (date: string) =>
			`${STUDENT_BASE_URL}/classes/${classId}/sessions/${date}`;
		await studentPage.goto(sessionUrl(examDate));
		const papers = studentPage.getByTestId("session-assignments-section");
		await expect(papers).toContainText(
			"Bài thi sẽ hiện ở đây khi tới giờ bắt đầu buổi.",
		);
		await shots(studentPage, "student-before", papers);
		const overview = await studentPage.request.get(
			`${API_ORIGIN}/api/student/classes/${classId}`,
		);
		expect(overview.status()).toBe(200);
		expect(await overview.text()).not.toContain("Writing Task 2 ·");

		// Giáo viên mở sớm một đề, đề còn lại vẫn khóa.
		await lockedRow(earlyTitle)
			.getByRole("button", { name: `Mở sớm bài ${earlyTitle}` })
			.click();
		const releaseDialog = page.getByRole("dialog", { name: "Mở bài thi sớm?" });
		await expect(releaseDialog.getByRole("checkbox")).toHaveCount(2);
		await releaseDialog.getByRole("checkbox", { name: onTimeTitle }).uncheck();
		await shots(page, "release-dialog", releaseDialog);
		await releaseDialog.getByRole("button", { name: "Mở 1 bài" }).click();
		await expect(releaseDialog).toBeHidden({ timeout: 15_000 });
		await expect(lockedRow(earlyTitle)).toContainText("Đang mở");
		await expect(lockedRow(onTimeTitle)).toContainText("Chưa mở");

		await studentPage.reload();
		await expect(papers).toContainText(earlyTitle);
		await expect(papers).not.toContainText(onTimeTitle);
		await shots(studentPage, "student-after", papers);

		// Buổi thi bị hủy: bài không tự mở nữa nên giáo viên được nhắc.
		await runSql([
			{
				sql: "UPDATE lesson SET status = 'cancelled' WHERE class_id = ? AND date = ?",
				args: [classId, examDate],
			},
		]);
		await page.goto(`${TEACHER_BASE_URL}/dashboard`);
		const reminder = page.getByTestId("today-task-exams");
		await expect(reminder).toContainText("1 bài thi chờ bạn mở");
		await shots(page, "today-reminder", reminder);
		await reminder.getByRole("link", { name: onTimeTitle }).click();
		await expect(lockedRow(onTimeTitle)).toContainText("Chờ bạn mở");
		await page.getByRole("button", { name: /^Chưa mở/ }).click();
		await expect(lockedRow(earlyTitle)).toHaveCount(0);
		await expect(
			lockedRow(onTimeTitle).getByRole("button", { name: /^Mở sớm/ }),
		).toBeVisible();
		await shots(page, "locked-filter", lockedRow(onTimeTitle));

		// Buổi thi dời về hôm nay và đã bắt đầu: học viên mở trang là thấy đề.
		await runSql([
			{
				sql: "UPDATE lesson SET date = ?, day = ?, time = '00:00', status = 'upcoming' WHERE class_id = ? AND date = ?",
				args: [today, vnWeekdayMon0(today), classId, examDate],
			},
			{
				sql: "UPDATE class_assignment SET session_date = ? WHERE class_id = ?",
				args: [today, classId],
			},
		]);
		await studentPage.goto(sessionUrl(today));
		await expect(papers).toContainText(onTimeTitle);
	} finally {
		await studentContext.close();
	}
});
