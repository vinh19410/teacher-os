/**
 * Bộ đề nhiều kỹ năng: giáo viên ghép đề có sẵn, giao cả bộ cho lớp; học viên
 * làm lần lượt từng phần; giáo viên chấm phần viết và học viên thấy điểm của
 * riêng phần đó.
 */
import { resolve } from "node:path";
import { createClient, type InValue } from "@libsql/client";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
	expectNoHorizontalOverflow,
	openAssignedWork,
	orgIdForTeacherEmail,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
} from "./helpers";
import { seedQuizFixture } from "./helpers-quiz";
import { LMS_ORIGIN, STUDENT_BASE_URL, TEACHER_BASE_URL } from "./origins";

const PASSWORD = "password-8chars";
const CAPTURE_POT = process.env.CAPTURE_POT === "1";
const REPORT_DIR = resolve(process.cwd(), "../../plans/reports");

async function insertPrompt(args: InValue[]) {
	const db = createClient({
		url: `file:${new URL("../local.db", import.meta.url).pathname}`,
	});
	try {
		await db.execute("PRAGMA busy_timeout = 5000;");
		await db.execute({
			sql: `INSERT INTO assignment_prompt (
				id, org_id, task, genre, skill, part, type, title, prompt, questions, status, created_at
			) VALUES (?,?,?,?,?,?,?,?,?,?,'ready',?)`,
			args,
		});
	} finally {
		db.close();
	}
}

/** Không tràn ngang ở mọi khổ màn hình; kèm ảnh sáng và tối khi được yêu cầu. */
async function checkLayout(page: Page, name: string, subject?: Locator) {
	for (const [width, height] of [
		[1440, 900],
		[768, 1024],
		[375, 812],
		[320, 640],
	] as const) {
		await page.setViewportSize({ width, height });
		await expectNoHorizontalOverflow(page, `${name} ${width}`);
		if (!CAPTURE_POT || width === 320) continue;
		await subject?.evaluate((el) => el.scrollIntoView({ block: "center" }));
		for (const theme of ["light", "dark"] as const) {
			await page.evaluate((next) => {
				document.documentElement.classList.toggle("dark", next === "dark");
			}, theme);
			await page.waitForTimeout(250);
			await page.screenshot({
				path: resolve(REPORT_DIR, `1425-${name}-${width}-${theme}.png`),
				animations: "disabled",
			});
		}
		await page.evaluate(() =>
			document.documentElement.classList.remove("dark"),
		);
	}
	await page.setViewportSize({ width: 1440, height: 900 });
}

/** `fill()` không kích hoạt onChange của React trên input[type=range]. */
async function setBand(page: Page, label: string, band: string) {
	await page.getByLabel(label).evaluate((el, value) => {
		const setter = Object.getOwnPropertyDescriptor(
			HTMLInputElement.prototype,
			"value",
		)?.set;
		if (!setter) throw new Error("HTMLInputElement value setter unavailable");
		setter.call(el, value);
		el.dispatchEvent(new Event("input", { bubbles: true }));
		el.dispatchEvent(new Event("change", { bubbles: true }));
	}, band);
}

test("a test of mixed skills goes from the builder to the class and back with a score per part", async ({
	browser,
}) => {
	test.setTimeout(240_000);
	const token = Date.now().toString(36);
	const className = `Lớp Bộ Đề ${token}`;
	const testTitle = `Đề tổng hợp giữa kỳ ${token}`;
	const grammarTitle = `Grammar · Thì hiện tại ${token}`;
	const writingTitle = `Writing · Sống ở thành phố ${token}`;
	const studentEmail = `test.delivery.${token}@test.local`;

	const teacherContext = await browser.newContext({ baseURL: LMS_ORIGIN });
	const teacher = await teacherContext.newPage();
	const teacherEmail = await signUpViaApi(teacher, { name: "Cô Mai" });
	const orgId = await orgIdForTeacherEmail(teacherEmail);
	const { classId } = await seedQuizFixture({
		orgId,
		orgName: "unused",
		className,
		studentName: "Nguyễn Minh Anh",
		studentEmail,
		prompts: [],
	});
	await insertPrompt([
		crypto.randomUUID(),
		orgId,
		"task1",
		"",
		"grammar",
		"grammar",
		"mcq",
		grammarTitle,
		"",
		JSON.stringify([
			{
				stem: "She ___ coffee every morning.",
				opts: ["drink", "drinks", "drinking", "drank"],
				answer: "B",
				alts: "",
			},
			{
				stem: "They ___ football on Sundays.",
				opts: ["play", "plays", "playing", "played"],
				answer: "A",
				alts: "",
			},
		]),
		Date.now(),
	]);
	await insertPrompt([
		crypto.randomUUID(),
		orgId,
		"task2",
		"opinion",
		"writing",
		"task2",
		"opinion",
		writingTitle,
		"<p>Some people prefer big cities. Do you agree?</p>",
		"[]",
		Date.now(),
	]);

	// Giáo viên ghép bộ đề tự do từ hai kỹ năng khác nhau.
	await teacher.goto(`${TEACHER_BASE_URL}/assignments/tests/new`);
	await teacher.getByLabel("Tiêu đề").fill(testTitle);
	await teacher.getByLabel("Preset").selectOption({ label: "Other" });
	const builder = teacher.locator("form");
	const pick = async (title: string) => {
		await builder
			.getByRole("button", { name: "Chọn từ ngân hàng" })
			.last()
			.click();
		await teacher
			.getByRole("dialog")
			.getByRole("button", { name: new RegExp(title) })
			.click();
	};
	await pick(grammarTitle);
	await builder.getByRole("button", { name: "Thêm part" }).click();
	await pick(writingTitle);
	await checkLayout(teacher, "builder");
	await builder.getByRole("button", { name: "Tạo bộ đề" }).click();
	await expect(teacher).toHaveURL(/\/assignments\/tests\/(?!new)[^/]+$/);
	await teacher.reload();
	await expect(builder.getByText(grammarTitle)).toBeVisible();
	await expect(builder.getByText(writingTitle)).toBeVisible();

	// Mở lại từ danh sách bộ đề rồi giao cho lớp chỉ bằng bàn phím.
	await teacher.goto(`${TEACHER_BASE_URL}/assignments`);
	await teacher.getByRole("link", { name: "Bộ đề", exact: true }).click();
	const give = teacher.getByRole("button", {
		name: `Giao cho lớp: ${testTitle}`,
	});
	await expect(give).toBeVisible();
	await checkLayout(teacher, "tests-list");
	await give.focus();
	await teacher.keyboard.press("Enter");
	const assign = teacher.getByRole("dialog", { name: "Giao bộ đề cho lớp" });
	await expect(assign).toContainText(`Part 1: ${grammarTitle}`);
	await expect(assign).toContainText(`Part 2: ${writingTitle}`);
	const classBox = assign.getByRole("checkbox", { name: className });
	await classBox.focus();
	await teacher.keyboard.press("Space");
	await expect(classBox).toBeChecked();
	await checkLayout(teacher, "assign-dialog");
	const submit = assign.getByRole("button", { name: "Giao bộ đề" });
	await submit.focus();
	await teacher.keyboard.press("Enter");
	await expect(assign).toBeHidden();
	await expect(give).toBeFocused();

	// Học viên thấy một dòng cho cả bộ.
	const studentContext = await browser.newContext();
	const student = await studentContext.newPage();
	await student.goto(`${LMS_ORIGIN}/login`);
	await student.locator("#tab-signup").click();
	await student.locator("#signup-name").fill("Nguyễn Minh Anh");
	await student.locator("#signup-email").fill(studentEmail);
	await student.locator("#signup-password").fill(PASSWORD);
	await student.locator("#signup-confirm-password").fill(PASSWORD);
	await student.locator("#signup-accept-terms").check();
	await student.locator("#panel-signup button[type='submit']").click();
	await expect(student.getByText("Email chưa được xác thực")).toBeVisible({
		timeout: 15_000,
	});
	await verifyStudentEmailFromMailLog(student, studentEmail);
	await expect(student).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}/?$`), {
		timeout: 30_000,
	});
	await student.goto(`${STUDENT_BASE_URL}/assignments`);
	await expect(student.getByText(testTitle).first()).toBeVisible();
	await expect(student.getByText(grammarTitle)).toHaveCount(0);
	await expect(student.getByText("Bộ đề · 0/2 phần").first()).toBeVisible();
	await checkLayout(student, "student-list");
	await student
		.getByRole("link", { name: new RegExp(testTitle) })
		.first()
		.click();
	const testPage = student.getByTestId("student-test-page");
	await expect(testPage).toContainText("Đã nộp 0/2 phần");
	await checkLayout(student, "student-test");

	// Phần 1: tự chấm, rồi đi thẳng sang phần 2.
	await testPage
		.getByRole("link", { name: `Làm bài: Phần 1, ${grammarTitle}` })
		.click();
	const start = student.getByRole("alertdialog", { name: "Bắt đầu làm bài" });
	await start.getByRole("button", { name: "Bắt đầu" }).click();
	for (const [name, value] of [
		["Câu 1", "B"],
		["Câu 2", "B"],
	] as const) {
		await student
			.getByRole("radiogroup", { name })
			.locator(`input[value="${value}"]`)
			.check({ force: true });
	}
	const handIn = async () => {
		await student.getByRole("button", { name: "Nộp bài" }).click();
		await student
			.getByRole("alertdialog")
			.getByRole("button", { name: "Nộp bài" })
			.click();
	};
	await handIn();
	const nextStep = student.getByTestId("test-next-step");
	await expect(nextStep).toContainText("Đã nộp 1/2 phần", { timeout: 20_000 });
	await checkLayout(student, "student-part-result");
	await nextStep.getByRole("link", { name: "Làm phần tiếp theo" }).click();

	// Phần 2: bài viết chờ giáo viên chấm.
	await start.getByRole("button", { name: "Bắt đầu" }).click();
	await student
		.getByRole("textbox")
		.first()
		.fill("Living in a big city gives people more choices for work and study.");
	await handIn();
	await expect(nextStep).toContainText("Đã nộp 2/2 phần", { timeout: 20_000 });
	await nextStep.getByRole("link", { name: "Về bộ đề" }).click();
	await expect(testPage).toContainText("Đúng 1/2 câu");

	// Giáo viên thấy một khối, đã đủ bài, và chấm riêng phần viết.
	await teacher.goto(`${TEACHER_BASE_URL}/classes/${classId}`);
	await openAssignedWork(teacher);
	const given = teacher.locator("article.assign-item", { hasText: testTitle });
	await expect(given).toHaveCount(1);
	await expect(given).toContainText("Bộ đề · 2 phần");
	await expect(given).toContainText("1/1 đã nộp");
	await checkLayout(teacher, "class-tab", given);
	await given
		.getByRole("button", { name: `Thao tác khác với bộ đề ${testTitle}` })
		.click();
	await expect(
		teacher.getByRole("menuitem", { name: "Đổi hạn nộp" }),
	).toBeVisible();
	await expect(teacher.getByRole("menuitem", { name: /Thu hồi/ })).toHaveCount(
		0,
	);
	await teacher.keyboard.press("Escape");
	await given
		.getByRole("link", { name: "Chấm bài của Nguyễn Minh Anh" })
		.click();
	for (const label of [
		"Task Response",
		"Coherence & Cohesion",
		"Lexical Resource",
		"Grammatical Range & Accuracy",
	]) {
		await setBand(teacher, label, "6.5");
	}
	await teacher.getByTestId("publish-grade").click();
	await teacher.getByTestId("confirm-publish-grade").click();
	await expect(teacher.getByTestId("grade-saved")).toBeVisible();

	await student.reload();
	await expect(
		testPage.getByRole("listitem").filter({ hasText: writingTitle }),
	).toContainText("6.5");
	await expect(
		testPage.getByRole("listitem").filter({ hasText: grammarTitle }),
	).toContainText("Đúng 1/2 câu");
	await checkLayout(student, "student-test-done");

	await studentContext.close();
	await teacherContext.close();
});
