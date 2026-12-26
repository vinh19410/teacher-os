/** Một ngày làm việc của giáo viên đứng lớp: chỉ thấy lớp được phân công, làm
 * trọn việc dạy trên lớp đó, và không chạm tới việc của chủ trung tâm. */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type InValue } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import {
	addDaysISO,
	expectNoHorizontalOverflow,
	fillRichEditor,
	orgIdForTeacherEmail,
	seedOrgMember,
	selectWritingTask2,
	signUpViaApi,
	vietnamTodayISO,
} from "./helpers";
import { seedDatedClass } from "./helpers-dated-class";
import { seedSubmittedEssay } from "./helpers-quiz";

const SHOT_DIR = process.env.POT_SCREENSHOT_DIR;
const VIEWPORTS = [
	{ name: "desktop", width: 1440, height: 900 },
	{ name: "tablet", width: 768, height: 1024 },
	{ name: "mobile", width: 375, height: 812 },
] as const;
const FEE = 1_234_000;

async function queryDb(sql: string, args: InValue[]) {
	const db = createClient({
		url: `file:${new URL("../local.db", import.meta.url).pathname}`,
	});
	try {
		await db.execute("PRAGMA busy_timeout = 5000;");
		return (await db.execute({ sql, args })).rows;
	} finally {
		db.close();
	}
}

async function checkViewports(page: Page, name: string) {
	for (const viewport of VIEWPORTS) {
		await page.setViewportSize(viewport);
		await expectNoHorizontalOverflow(page, `${name} ${viewport.name}`);
		if (!SHOT_DIR) continue;
		mkdirSync(SHOT_DIR, { recursive: true });
		for (const dark of [false, true]) {
			await page.evaluate(
				(on) => document.documentElement.classList.toggle("dark", on),
				dark,
			);
			await page.screenshot({
				path: resolve(
					SHOT_DIR,
					`${name}-${viewport.name}${dark ? "-dark" : ""}.png`,
				),
				animations: "disabled",
			});
		}
		await page.evaluate(() =>
			document.documentElement.classList.remove("dark"),
		);
	}
	await page.setViewportSize(VIEWPORTS[0]);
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

/** Mọi request bị từ chối vì ngoài phạm vi: giao diện không được tạo ra cái nào. */
function watchForbidden(page: Page): string[] {
	const forbidden: string[] = [];
	page.on("response", (response) => {
		if (response.status() !== 403) return;
		forbidden.push(
			`${response.request().method()} ${new URL(response.url()).pathname}`,
		);
	});
	return forbidden;
}

/** Trung tâm có hai lớp; giáo viên đứng lớp chỉ được phân công lớp thứ nhất.
 * Kết thúc, `page` đang đăng nhập bằng giáo viên đứng lớp. */
async function seedCenter(page: Page) {
	const token = Date.now().toString(36);
	const today = vietnamTodayISO();
	const teacherEmail = await signUpViaApi(page);
	const orgId = await orgIdForTeacherEmail(teacherEmail);
	const names = {
		ownClass: `Lớp của tôi ${token}`,
		otherClass: `Lớp người khác ${token}`,
		paid: `Học viên An ${token}`,
		unpaid: `Học viên Bình ${token}`,
		stranger: `Học viên Lạ ${token}`,
		exercise: `Đề của trung tâm ${token}`,
		template: `Nhận xét sau buổi ${token}`,
	};
	const dated = {
		startDate: addDaysISO(today, -7),
		sessionsTotal: 3,
		schedule: { start: "00:00", end: "23:59" },
	};
	const ownClassId = await seedDatedClass(page, {
		...dated,
		name: names.ownClass,
		students: { teacherEmail, names: [names.paid, names.unpaid] },
	});
	const otherClassId = await seedDatedClass(page, {
		...dated,
		name: names.otherClass,
		students: { teacherEmail, names: [names.stranger] },
	});

	const now = Date.now();
	const promptId = crypto.randomUUID();
	const templateId = crypto.randomUUID();
	await queryDb(
		`INSERT INTO assignment_prompt (
			id, org_id, task, genre, skill, part, type, title, prompt, questions, status, created_at
		) VALUES (?,?, 'task2', 'opinion', 'writing', 'task2', 'opinion', ?, '<p>Some people prefer big cities.</p>', '[]', 'ready', ?)`,
		[promptId, orgId, names.exercise, now],
	);
	await queryDb(
		`INSERT INTO message_template (id, org_id, category, title, description, body, sort_order, created_at, updated_at)
			VALUES (?,?, 'feedback', ?, '', 'Hôm nay em học rất tốt.', 0, ?, ?)`,
		[templateId, orgId, names.template, now, now],
	);
	const enrollments = await queryDb(
		"SELECT e.id, e.student_id, s.name FROM enrollment e JOIN student s ON s.id = e.student_id WHERE e.class_id = ?",
		[ownClassId],
	);
	for (const row of enrollments) {
		const paid = row.name === names.paid;
		await queryDb("DELETE FROM invoice WHERE enrollment_id = ?", [
			String(row.id),
		]);
		await queryDb(
			`INSERT INTO invoice (id, org_id, student_id, enrollment_id, amount, paid_amount, status, due, date, created_at)
				VALUES (?,?,?,?,?,?,?,?,?,?)`,
			[
				crypto.randomUUID(),
				orgId,
				String(row.student_id),
				String(row.id),
				FEE,
				paid ? FEE : 0,
				paid ? "paid" : "pending",
				addDaysISO(today, 30),
				today,
				now,
			],
		);
	}

	const member = await seedOrgMember(page, {
		teacherEmail,
		role: "class_teacher",
	});
	await queryDb(
		"INSERT INTO class_teacher_assignment (id, org_id, class_id, user_id, created_at) VALUES (?,?,?,?,?)",
		[crypto.randomUUID(), orgId, ownClassId, member.id, now],
	);
	return {
		names,
		orgId,
		ownClassId,
		otherClassId,
		promptId,
		templateId,
		today,
	};
}

test("giáo viên đứng lớp làm trọn một ngày trên lớp được phân công", async ({
	browser,
}) => {
	test.setTimeout(240_000);
	const context = await browser.newContext({
		permissions: ["clipboard-read", "clipboard-write"],
	});
	const page = await context.newPage();
	await page.setViewportSize(VIEWPORTS[0]);
	const { names, orgId, ownClassId, promptId, templateId, today } =
		await seedCenter(page);
	const forbidden = watchForbidden(page);

	// Hôm nay: đúng năm mục, chỉ lớp của mình.
	await page.goto("/teacher/dashboard");
	const nav = page.getByRole("navigation", { name: "Điều hướng chính" });
	await expect(nav.getByRole("link")).toHaveCount(5);
	const focus = page.getByTestId("today-focus");
	await expect(focus).toContainText(names.ownClass);
	await expect(page.getByText(names.otherClass)).toHaveCount(0);
	await checkViewports(page, "today");

	// Vào buổi dạy và điểm danh.
	await focus.getByRole("link", { name: "Vào buổi dạy" }).click();
	await expect(page).toHaveURL(new RegExp(`${ownClassId}\\?session=${today}$`));
	await expect(page.getByTestId("session-detail")).toBeVisible();
	await checkViewports(page, "session");
	await page.goto(
		`/teacher/classes/${ownClassId}?session=${today}&action=attendance`,
	);
	const attendance = page.getByRole("dialog", { name: /^Điểm danh/ });
	const picker = attendance.getByRole("radiogroup", {
		name: `Trạng thái điểm danh của ${names.paid}`,
	});
	await picker.getByRole("radio", { name: "Đi muộn" }).click();
	await expect(picker.getByRole("radio", { name: "Đi muộn" })).toBeChecked();
	await expect(page.getByText("Đã cập nhật điểm danh.")).toBeVisible();
	await attendance.getByRole("button", { name: "Đóng" }).last().click();

	// Học viên: chỉ nhãn đóng phí, không số tiền và không nút ghi danh.
	await page.getByRole("tab", { name: "Học viên" }).click();
	const student = (name: string) =>
		page.getByRole("row").filter({ hasText: name });
	await expect(student(names.paid)).toContainText("Đã đóng phí");
	await expect(student(names.unpaid)).toContainText("Chưa đóng phí");
	await expect(page.locator("body")).not.toContainText("1.234.000");
	await expect(
		page.getByRole("button", { name: /Thêm học viên|Tạm dừng|Xóa khỏi lớp/ }),
	).toHaveCount(0);
	await checkViewports(page, "roster");

	// Giao một đề có sẵn của trung tâm cho lớp mình.
	await page.goto("/teacher/assignments?view=bank");
	await expect(page.getByText(names.exercise).first()).toBeVisible();
	await page
		.getByRole("complementary", { name: "Xem trước đề" })
		.getByRole("button", { name: "Giao cho lớp" })
		.click();
	const assign = page.getByRole("dialog", { name: "Giao đề cho lớp" });
	await expect(assign).not.toContainText(names.otherClass);
	await assign.getByRole("checkbox", { name: names.ownClass }).check();
	await assign.getByRole("button", { name: "Giao đề" }).click();
	await expect(assign).toBeHidden();

	// Thêm một đề riêng cho lớp: có nhãn của mình, sửa được; đề chung thì không.
	const ownExercise = `${names.exercise} bản riêng`;
	await page.goto("/teacher/assignments/new");
	await expect(page.getByLabel("Dùng cho lớp")).toHaveValue(ownClassId);
	await checkViewports(page, "new-exercise");
	await selectWritingTask2(page);
	await page.getByLabel("Tiêu đề").fill(ownExercise);
	await fillRichEditor(page, "Nội dung đề", "Describe your home town.");
	await page.getByRole("button", { name: "Lưu vào ngân hàng" }).first().click();
	await expect(
		page.getByRole("heading", { name: "Đã thêm vào ngân hàng" }),
	).toBeVisible();
	await page.goto("/teacher/assignments?view=bank");
	await expect(page.getByText(ownExercise).first()).toBeVisible();
	await expect(page.getByText("Của bạn").first()).toBeVisible();
	await checkViewports(page, "bank");
	await page.goto(`/teacher/assignments/new?promptId=${promptId}`);
	await expect(page.getByText("Bạn không sửa được đề này")).toBeVisible();

	// Học viên nộp bài, giáo viên chấm và gửi điểm.
	const [assignment] = await queryDb(
		"SELECT id FROM class_assignment WHERE prompt_id = ?",
		[promptId],
	);
	const [submitter] = await queryDb(
		"SELECT s.id FROM student s JOIN enrollment e ON e.student_id = s.id WHERE e.class_id = ? AND s.name = ?",
		[ownClassId, names.paid],
	);
	await seedSubmittedEssay({
		orgId,
		assignmentId: String(assignment?.id),
		studentId: String(submitter?.id),
		essay: "Living in a city has many benefits.",
	});
	await page.goto("/teacher/assignments");
	await page.getByRole("link", { name: `Chấm bài của ${names.paid}` }).click();
	for (const label of [
		"Task Response",
		"Coherence & Cohesion",
		"Lexical Resource",
		"Grammatical Range & Accuracy",
	]) {
		await setBand(page, label, "6");
	}
	await page.getByRole("button", { name: "Gửi điểm" }).click();
	await page.getByTestId("confirm-publish-grade").click();
	await expect(page.getByTestId("grade-saved")).toContainText("Đã gửi điểm");

	// Soạn tin từ mẫu có sẵn; mẫu do trung tâm quản lý nên không có nút sửa.
	await page.goto("/teacher/templates");
	await expect(
		page.getByRole("heading", { name: names.template }),
	).toBeVisible();
	await expect(page.getByTestId("templates-create-btn")).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: `Sửa ${names.template}` }),
	).toHaveCount(0);
	await checkViewports(page, "templates");
	await page.getByTestId(`template-use-btn-${templateId}`).click();
	await page
		.getByTestId("composer-student-select")
		.selectOption({ label: names.paid });
	await page.getByTestId("template-composer-copy-btn").click();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
		"Hôm nay em học rất tốt.",
	);

	expect(forbidden).toEqual([]);
	await context.close();
});

test("lớp chưa được phân công và trang của chủ trung tâm bị chặn", async ({
	page,
}) => {
	test.setTimeout(120_000);
	const { names, ownClassId, otherClassId } = await seedCenter(page);
	const forbidden = watchForbidden(page);

	await page.goto("/teacher/classes");
	await expect(page.getByText(names.ownClass).first()).toBeVisible();
	await expect(page.getByText(names.otherClass)).toHaveCount(0);
	await expect(page.getByRole("button", { name: "+ Tạo lớp" })).toHaveCount(0);
	await checkViewports(page, "classes");

	await page.goto(`/teacher/classes/${otherClassId}`);
	await expect(page.getByText(/chưa được phân công lớp này/)).toBeVisible();
	await checkViewports(page, "class-refused");

	for (const path of [
		"leads",
		"courses",
		"syllabus",
		"notifications",
		"placement-test",
		"assignments/tests/import",
	]) {
		await page.goto(`/teacher/${path}`);
		await expect(page).toHaveURL(/\/teacher\/dashboard$/);
		await expect(
			page.getByText("Trang này chỉ dành cho chủ trung tâm."),
		).toBeVisible();
	}

	await page.goto("/teacher/profile");
	await expect(
		page.getByText("Tên hiển thị, ảnh đại diện và liên kết Google."),
	).toBeVisible();
	await expect(page.locator("main")).not.toContainText("MCP");
	await checkViewports(page, "profile");
	expect(forbidden).toEqual([]);

	// Gỡ phân công có hiệu lực ngay: lần mở trang kế tiếp không còn lớp nào.
	await queryDb("DELETE FROM class_teacher_assignment WHERE class_id = ?", [
		ownClassId,
	]);
	await page.goto(`/teacher/classes/${ownClassId}`);
	await expect(page.getByText(/chưa được phân công lớp này/)).toBeVisible();
});
