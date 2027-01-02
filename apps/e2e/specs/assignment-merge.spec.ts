import { expect, type Page, test } from "@playwright/test";
import {
	openAssignedWork,
	orgIdForTeacherEmail,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
} from "./helpers";
import { seedQuizFixture } from "./helpers-quiz";
import { API_ORIGIN, LMS_ORIGIN, STUDENT_BASE_URL } from "./origins";

const BASE_TITLE = "Final Test · Reading S2 – Hire Me!";
const HEADINGS_TITLE = `${BASE_TITLE} (Matching Headings)`;
const TFNG_TITLE = `${BASE_TITLE} (True/False/Not Given)`;
const NOTES_TITLE = `${BASE_TITLE} (Note completion)`;
const PASSAGE =
	"<p><strong>Hire Me!</strong></p><p>A. Employers often read a hundred letters in one morning, so the first line matters most.</p><p>B. The interview frightens many candidates, yet most questions are easy to predict.</p>";

async function createPrompt(page: Page, data: Record<string, unknown>) {
	const response = await page.request.post(
		`${API_ORIGIN}/api/assignments/prompts`,
		{
			data: {
				skill: "reading",
				band: "6.5",
				source: "Final Test",
				prompt: "",
				passage: PASSAGE,
				intro: "",
				transcript: "",
				cueTopic: "",
				cuePoints: "",
				audioName: "",
				imageUrl: "",
				optionBank: [],
				note: "",
				status: "ready",
				...data,
			},
			headers: { "Content-Type": "application/json", Origin: LMS_ORIGIN },
		},
	);
	expect(response.status()).toBe(201);
}

const question = (stem: string, answer: string) => ({
	stem,
	opts: null,
	answer,
	alts: "",
});

test("giáo viên gộp ba bài cùng bài đọc, học viên làm một bài có ba nhóm câu và được chấm đúng", async ({
	page,
	browser,
}) => {
	const studentEmail = `merge-student-${Date.now()}@example.com`;
	const teacherEmail = await signUpViaApi(page);
	await createPrompt(page, {
		part: "p2",
		type: "headings",
		title: HEADINGS_TITLE,
		intro:
			"<p>Questions 14–15</p><p>Choose the correct heading for each paragraph.</p>",
		questions: [question("Paragraph A", "ii"), question("Paragraph B", "i")],
		optionBank: ["Facing the panel", "A hundred letters", "Saying no"],
	});
	await createPrompt(page, {
		part: "p1",
		type: "tfng",
		title: TFNG_TITLE,
		intro: "<p>Do the statements agree with the passage?</p>",
		questions: [
			question("Employers read letters slowly.", "FALSE"),
			question("Many candidates fear the interview.", "TRUE"),
		],
	});
	await createPrompt(page, {
		part: "p1",
		type: "note",
		title: NOTES_TITLE,
		intro:
			"<p>Write ONE WORD ONLY from the passage.</p><ul><li>The first [1] matters most.</li><li>Most [2] are easy to predict.</li></ul>",
		questions: [
			question("The first ____", "line"),
			question("Most ____", "questions"),
		],
	});

	await page.goto("/teacher/assignments");
	await page.getByRole("button", { name: HEADINGS_TITLE, exact: true }).click();
	await page.getByRole("button", { name: "Gộp bài", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Gộp bài cùng bài đọc" });
	await dialog.getByRole("checkbox", { name: /True\/False/ }).check();
	await dialog.getByRole("checkbox", { name: /Note completion/ }).check();
	await expect(dialog.getByLabel("Tên bài gộp")).toHaveValue(BASE_TITLE);
	for (const range of ["Câu 1–2", "Câu 3–4", "Câu 5–6"])
		await expect(dialog.getByText(range, { exact: true })).toBeVisible();
	await dialog.getByRole("button", { name: "Xem trước bài gộp" }).click();
	const preview = dialog.getByRole("region", { name: "Xem trước bài gộp" });
	await expect(preview.getByText("Questions 5–6")).toBeVisible();
	await dialog.getByRole("button", { name: "Tạo bài gộp" }).click();
	await expect(dialog).toBeHidden();

	// Bài gốc còn nguyên, bài gộp là bản nháp đang mở trong panel.
	for (const title of [HEADINGS_TITLE, TFNG_TITLE, NOTES_TITLE, BASE_TITLE])
		await expect(
			page.getByRole("heading", { name: title, exact: true }),
		).toBeVisible();
	await page
		.getByRole("button", { name: "Chuyển sang Sẵn sàng" })
		.last()
		.click();
	await expect(page.getByText("Đã chuyển đề sang Sẵn sàng.")).toBeVisible();

	const fixture = await seedQuizFixture({
		orgName: "Org gộp bài",
		orgId: await orgIdForTeacherEmail(teacherEmail),
		className: "Lớp gộp bài",
		studentName: "Học viên gộp bài",
		studentEmail,
		prompts: [],
	});
	await page.goto(`/teacher/classes/${fixture.classId}`);
	await openAssignedWork(page);
	await page.getByRole("button", { name: "Giao bài tập", exact: true }).click();
	const assignDialog = page.getByRole("dialog", { name: /Giao bài tập/ });
	await assignDialog.getByRole("button", { name: /Hire Me!(?! \()/ }).click();
	await assignDialog
		.getByRole("button", { name: "Giao bài tập", exact: true })
		.click();
	await expect(assignDialog).toBeHidden();

	const studentCtx = await browser.newContext();
	try {
		const student = await studentCtx.newPage();
		await student.goto(`${LMS_ORIGIN}/login`);
		await student.locator("#tab-signup").click();
		await student.locator("#signup-name").fill("Học viên gộp bài");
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

		await student.getByRole("link", { name: `Làm bài: ${BASE_TITLE}` }).click();
		const startDialog = student.getByRole("alertdialog", {
			name: "Bắt đầu làm bài",
		});
		const progress = student.getByTestId("navigator-progress");
		await expect(progress.or(startDialog)).toBeVisible();
		if (await startDialog.isVisible())
			await startDialog.getByRole("button", { name: "Bắt đầu" }).click();
		await expect(progress).toBeVisible();

		for (const label of ["Questions 1–2", "Questions 3–4", "Questions 5–6"])
			await expect(student.getByText(label, { exact: true })).toBeVisible();
		await expect(
			student.getByText("Choose the correct heading for each paragraph."),
		).toBeVisible();
		await expect(
			student.getByText("Do the statements agree with the passage?"),
		).toBeVisible();
		await expect(student.getByText("Saying no")).toHaveCount(1);
		const answers = ["ii", "i", "FALSE", "TRUE"];
		for (const [index, answer] of answers.entries())
			await student
				.getByRole("group", { name: `Câu ${index + 1}`, exact: true })
				.getByRole("radio", { name: answer, exact: true })
				.check();
		// Chỗ trống nằm trong hướng dẫn mang số câu mới của bài gộp.
		await student.getByLabel("Điền đáp án câu 5").fill("line");
		await student.getByLabel("Điền đáp án câu 6").fill("letters");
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
		).toContainText(/Câu đúng\s*5\s*Câu sai\s*1/);
	} finally {
		await studentCtx.close();
	}
});
