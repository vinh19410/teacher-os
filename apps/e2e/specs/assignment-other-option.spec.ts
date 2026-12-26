import { expect, type Page, test } from "@playwright/test";
import {
	fillRichEditor,
	openAssignedWork,
	orgIdForTeacherEmail,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
} from "./helpers";
import { seedQuizFixture } from "./helpers-quiz";
import { LMS_ORIGIN, STUDENT_BASE_URL } from "./origins";

/** Hai hàng chip đều có "Khác", nên phải bấm theo tên nhóm. */
function otherChip(page: Page, row: string) {
	return page
		.getByRole("group", { name: row, exact: true })
		.getByRole("button", { name: "Khác", exact: true });
}

test("cả 6 kỹ năng có Khác ở hai hàng; đề Writing Khác lưu được và lọc được trong ngân hàng", async ({
	page,
}) => {
	const TITLE = "Viết email xin nghỉ phép";
	await signUpViaApi(page);
	await page.goto("/teacher/assignments/new");

	for (const [skill, partRow, typeRow] of [
		["Reading", "Phần thi", "Dạng câu hỏi"],
		["Listening", "Phần thi", "Dạng câu hỏi"],
		["Speaking", "Phần thi", "Dạng đề"],
		["Grammar", "Phần thi", "Dạng câu hỏi"],
		["Vocabulary", "Phần thi", "Dạng câu hỏi"],
		["Writing", "Dạng bài", "Dạng đề"],
	] as const) {
		await page.getByRole("button", { name: skill, exact: true }).click();
		await otherChip(page, typeRow).click();
		await expect(otherChip(page, typeRow)).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		await otherChip(page, partRow).click();
		await expect(otherChip(page, partRow)).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		await expect(otherChip(page, typeRow)).toHaveAttribute(
			"aria-pressed",
			"true",
		);
	}

	await page.getByLabel("Tiêu đề").fill(TITLE);
	await fillRichEditor(page, "Nội dung đề", "Write an email to your manager.");
	await page.getByRole("button", { name: "Lưu vào ngân hàng" }).first().click();
	await expect(
		page.getByRole("heading", { name: "Đã thêm vào ngân hàng" }),
	).toBeVisible();

	await page.goto("/teacher/assignments?part=writing_other");
	await expect(page.getByText(TITLE).first()).toBeVisible();
	await expect(page.getByLabel("Phần thi")).toHaveValue(
		"writing:writing_other",
	);
	await page.getByLabel("Phần thi").selectOption("writing:task1");
	await expect(page.getByText(TITLE)).toHaveCount(0);
});

test("đề Grammar Khác: giáo viên giao, học viên trả lời bằng chữ và được chấm tự động", async ({
	page,
	browser,
}) => {
	const TITLE = "Sửa lỗi sai trong câu";
	const stamp = Date.now();
	const studentEmail = `other-student-${stamp}@example.com`;
	const teacherEmail = await signUpViaApi(page);
	await page.goto("/teacher/assignments/new");
	await page.getByRole("button", { name: "Grammar", exact: true }).click();
	await otherChip(page, "Phần thi").click();
	await page.getByLabel("Tiêu đề").fill(TITLE);
	await page
		.getByLabel("Nội dung câu hỏi phía học viên")
		.first()
		.fill("Find and correct the mistake: She go to school.");
	await page.getByLabel("Đáp án chấm tự động").first().fill("goes");
	await page.getByRole("button", { name: "Lưu vào ngân hàng" }).first().click();
	await expect(
		page.getByRole("heading", { name: "Đã thêm vào ngân hàng" }),
	).toBeVisible();

	const fixture = await seedQuizFixture({
		orgName: "Org dạng khác",
		orgId: await orgIdForTeacherEmail(teacherEmail),
		className: "Lớp dạng khác",
		studentName: "Học viên dạng khác",
		studentEmail,
		prompts: [],
	});
	await page.goto(`/teacher/classes/${fixture.classId}`);
	await openAssignedWork(page);
	await page.getByRole("button", { name: "Giao bài tập", exact: true }).click();
	const assignDialog = page.getByRole("dialog", { name: /Giao bài tập/ });
	await assignDialog.getByRole("button", { name: new RegExp(TITLE) }).click();
	await assignDialog
		.getByRole("button", { name: "Giao bài tập", exact: true })
		.click();
	await expect(assignDialog).toBeHidden();

	const studentCtx = await browser.newContext();
	try {
		const student = await studentCtx.newPage();
		await student.goto(`${LMS_ORIGIN}/login`);
		await student.locator("#tab-signup").click();
		await student.locator("#signup-name").fill("Học viên dạng khác");
		await student.locator("#signup-email").fill(studentEmail);
		await student.locator("#signup-password").fill("password-8chars");
		await student.locator("#signup-confirm-password").fill("password-8chars");
		await student.locator("#signup-accept-terms").check();
		await student.locator("#panel-signup button[type='submit']").click();
		await expect(student.getByText("Email chưa được xác thực")).toBeVisible({
			timeout: 15_000,
		});
		await verifyStudentEmailFromMailLog(student, studentEmail);
		await expect(student).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}/?$`), {
			timeout: 30_000,
		});

		await student.getByRole("link", { name: `Làm bài: ${TITLE}` }).click();
		const startDialog = student.getByRole("alertdialog", {
			name: "Bắt đầu làm bài",
		});
		const progress = student.getByTestId("navigator-progress");
		await expect(progress.or(startDialog)).toBeVisible();
		if (await startDialog.isVisible()) {
			await startDialog.getByRole("button", { name: "Bắt đầu" }).click();
		}
		await expect(progress).toBeVisible();
		await expect(
			student.getByText("Answer the questions below."),
		).toBeVisible();
		await expect(student.getByText(/grammar_other/)).toHaveCount(0);

		await student.locator('[data-question="0"] input').fill("goes");
		await expect(student.getByTestId("save-state")).toHaveAttribute(
			"data-state",
			"saved",
		);
		await student.getByRole("button", { name: "Nộp bài" }).click();
		await student
			.getByRole("alertdialog", { name: "Xác nhận nộp bài" })
			.getByRole("button", { name: "Nộp bài" })
			.click();
		await expect(student).toHaveURL(/\/learn\/quizzes\/attempt\//);
		await expect(
			student.getByRole("region", { name: "Kết quả bài làm" }),
		).toContainText(/Câu đúng\s*1\s*Câu sai\s*0/);
	} finally {
		await studentCtx.close();
	}
});
