/** Gộp một giáo viên vào trung tâm từ màn hình quản trị rồi trả về như cũ. */
import { type Browser, expect, type Page, test } from "@playwright/test";
import { adminSignInViaUi, ensureAdminAccount } from "./helpers";
import {
	checkViewports,
	signedInPage,
	unique,
	writeDb,
} from "./helpers-center";
import {
	afterTheWait,
	seedMergeSource,
	seedMergeTarget,
} from "./helpers-org-merge";
import { seedQuizFixture, seedSubmittedEssay } from "./helpers-quiz";
import { ADMIN_BASE_URL, CENTER_BASE_URL, TEACHER_BASE_URL } from "./origins";

const MERGE_URL = `${ADMIN_BASE_URL}/centers/merge`;
const ESSAY = {
	skill: "writing",
	part: "t2",
	type: "essay",
	note: "",
	passage: "<p>Discuss both views.</p>",
	questions: [],
};

/** Mỗi lần gọi là một máy khác của người quản trị. */
async function openMerges(browser: Browser): Promise<Page> {
	const page = await (await browser.newContext()).newPage();
	await adminSignInViaUi(page);
	await page.goto(MERGE_URL);
	await expect(
		page.getByRole("heading", { level: 1, name: "Gộp trung tâm" }),
	).toBeVisible();
	return page;
}

/** Chờ hết giờ rồi bấm Hoàn tất ở một máy khác với máy đã bắt đầu. */
async function finishElsewhere(
	browser: Browser,
	request: Parameters<typeof afterTheWait>[0],
	name: string,
	done: RegExp,
): Promise<Page> {
	const admin = await openMerges(browser);
	await afterTheWait(request, async () => {
		await admin.reload();
		const finish = admin
			.getByTestId("locked-merge")
			.getByRole("button", { name: "Hoàn tất" });
		await expect(finish).toBeEnabled();
		await checkViewports(admin, name);
		await finish.click();
		await expect(admin.getByText(done)).toBeVisible();
	});
	await expect(admin.getByTestId("locked-merge")).toHaveCount(0);
	return admin;
}

test.describe("Gộp giáo viên vào trung tâm", () => {
	test.setTimeout(300_000);

	test("xem trước, gộp, giáo viên tạm chỉ xem được, hoàn tất rồi hoàn tác", async ({
		browser,
		request,
	}) => {
		await ensureAdminAccount(request);
		const centerName = unique("Trung tâm");
		const targetOrgId = await seedMergeTarget(centerName);
		const { page: owner } = await signedInPage(browser, request, {
			role: "teacher",
			orgId: targetOrgId,
			memberRole: "owner",
		});
		const sourceOrgId = await seedMergeSource(unique("Lớp riêng"));
		const teacherName = unique("Cô Hoa");
		const { page: teacher } = await signedInPage(browser, request, {
			role: "teacher",
			orgId: sourceOrgId,
			memberRole: "teacher",
			name: teacherName,
		});

		// Một học viên đã có hồ sơ ở cả hai nơi, một học viên chỉ học với cô giáo.
		const className = unique("IELTS tối");
		const sharedEmail = `${unique("student")}@test.local`;
		const { classId, assignmentIds, studentId } = await seedQuizFixture({
			orgId: sourceOrgId,
			orgName: "",
			className,
			studentName: "Ngọc",
			studentEmail: `${unique("student")}@test.local`,
			prompts: [{ ...ESSAY, title: unique("Viết Task 2") }],
		});
		const attemptId = await seedSubmittedEssay({
			orgId: sourceOrgId,
			assignmentId: assignmentIds[0] ?? "",
			studentId,
			essay: "Some people think that studying online is better.",
			submittedAtMs: Date.now() - 60 * 60_000,
		});
		await seedQuizFixture({
			orgId: targetOrgId,
			orgName: "",
			className: unique("Lớp của trung tâm"),
			studentName: "Minh Trần",
			studentEmail: sharedEmail,
			prompts: [],
		});
		const minhId = crypto.randomUUID();
		await writeDb([
			{
				sql: "INSERT INTO student (id, org_id, name, email) VALUES (?, ?, ?, ?)",
				args: [minhId, sourceOrgId, "Minh", sharedEmail],
			},
			{
				sql: "INSERT INTO enrollment (id, org_id, class_id, student_id, status) VALUES (?, ?, ?, ?, 'active')",
				args: [crypto.randomUUID(), sourceOrgId, classId, minhId],
			},
		]);

		const admin = await openMerges(browser);
		await expect(
			admin.locator("nav a[aria-current=page]").getByText("Gộp trung tâm"),
		).toBeVisible();
		await expect(admin.locator("nav a[aria-current=page]")).toHaveCount(1);
		await admin.getByRole("button", { name: "Gộp một giáo viên" }).click();
		await admin.getByRole("radio", { name: teacherName }).check();
		await admin.getByLabel("Trung tâm nhận").selectOption(targetOrgId);
		await admin.getByRole("button", { name: "Xem trước", exact: true }).click();
		const plan = admin.getByTestId("merge-plan");
		await expect(plan).toContainText("Chưa gộp được");
		await checkViewports(admin, "merge-pair-needed");
		await plan.getByRole("checkbox", { name: /Minh/ }).check();
		await plan.getByRole("button", { name: "Xem trước lại" }).click();
		await expect(plan.getByText("Gộp được", { exact: true })).toBeVisible();
		await checkViewports(admin, "merge-ready");
		// Địa chỉ không mang mã hay tên nào.
		expect(admin.url()).toBe(MERGE_URL);

		await plan.getByRole("button", { name: "Gộp vào trung tâm…" }).click();
		const confirm = admin.getByRole("dialog");
		await expect(confirm).toContainText("Chỉ xem được, không lưu được");
		await checkViewports(admin, "merge-confirm");
		await confirm.getByRole("button", { name: "Gộp vào trung tâm" }).click();
		const locked = admin.getByTestId("locked-merge");
		await expect(locked).toContainText(
			`${teacherName} đang chỉ xem được, không lưu được gì`,
		);
		await expect(locked.getByTestId("merge-countdown")).toHaveText(/^5:\d\d$/);
		await expect(
			locked.getByRole("button", { name: "Hoàn tất" }),
		).toBeDisabled();
		await checkViewports(admin, "merge-waiting");
		await admin.context().close();

		// Giáo viên vẫn đọc được lớp và bài; lưu thì bị từ chối và chữ đã gõ còn nguyên.
		await teacher.goto(`${TEACHER_BASE_URL}/classes`);
		await expect(teacher.getByText(className).first()).toBeVisible();
		await teacher.goto(`${TEACHER_BASE_URL}/grading/${attemptId}`);
		const feedback = teacher.locator("#grade-feedback");
		const comment = "Bố cục rõ ràng, cần thêm ví dụ.";
		await feedback.fill(comment);
		await teacher.getByTestId("save-draft").click();
		await expect(
			teacher.getByText(/Tài khoản của bạn đang được chuyển/).first(),
		).toBeVisible();
		await expect(feedback).toHaveValue(comment);
		await checkViewports(teacher, "write-refused");

		const second = await finishElsewhere(
			browser,
			request,
			"merge-to-verify",
			/Đã gộp xong/,
		);
		const merged = second.getByTestId("merge-card").filter({
			hasText: teacherName,
		});
		await expect(merged).toContainText("Đã gộp");
		await checkViewports(second, "merge-done");

		// Cùng trang đang mở dở: bấm lại là lưu được, tải lại vẫn còn.
		await teacher.getByTestId("save-draft").click();
		await expect(teacher.getByTestId("grade-saved")).toBeVisible();
		await teacher.reload();
		await expect(feedback).toHaveValue(comment);
		await owner.goto(`${CENTER_BASE_URL}/classes`);
		await expect(owner.getByText(className).first()).toBeVisible();

		await merged.getByRole("button", { name: "Hoàn tác" }).click();
		const undo = second.getByRole("dialog");
		await expect(undo).toContainText(`Trả dữ liệu về cho ${teacherName}?`);
		await checkViewports(second, "undo-confirm");
		await undo.getByRole("button", { name: "Hoàn tác" }).click();
		await expect(second.getByTestId("locked-merge")).toContainText(
			"Dữ liệu đã trả về nơi cũ, chưa đối chiếu.",
		);
		await checkViewports(second, "undo-waiting");
		await second.context().close();

		await finishElsewhere(
			browser,
			request,
			"undo-to-verify",
			/Đã hoàn tác xong/,
		);
		await owner.reload();
		await expect(
			owner.getByRole("heading", { level: 1, name: "Lớp học" }),
		).toBeVisible();
		await expect(owner.getByText(className)).toHaveCount(0);
		// Bản nháp chấm bài theo lớp về lại chỗ cũ và giáo viên lưu tiếp được.
		await teacher.goto(`${TEACHER_BASE_URL}/grading/${attemptId}`);
		await expect(feedback).toHaveValue(comment);
		await feedback.fill(`${comment} Tốt hơn lần trước.`);
		await teacher.getByTestId("save-draft").click();
		await expect(teacher.getByTestId("grade-saved")).toBeVisible();
	});
});
