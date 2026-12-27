/** Chủ trung tâm phân công giáo viên đứng lớp; giáo viên chỉ thấy lớp của mình. */
import { type Browser, expect, type Page, test } from "@playwright/test";
import { seedStudent } from "./helpers";
import {
	checkViewports,
	seedCenter,
	signedInPage,
	unique,
} from "./helpers-center";
import { seedQuizFixture, seedSubmittedEssay } from "./helpers-quiz";
import { API_ORIGIN, CENTER_BASE_URL, TEACHER_BASE_URL } from "./origins";

/** Tên các lớp mà máy chủ gửi cho người đang đăng nhập. */
async function classNames(page: Page): Promise<string[]> {
	const res = await page.request.get(`${API_ORIGIN}/api/kernel`);
	expect(res.status()).toBe(200);
	const body = (await res.json()) as { classes: { name: string }[] };
	return body.classes.map((cls) => cls.name);
}

async function signInOwner(
	browser: Browser,
	request: Parameters<typeof signedInPage>[1],
	orgId: string,
) {
	return signedInPage(browser, request, {
		role: "teacher",
		orgId,
		memberRole: "owner",
	});
}

test.describe("Phân công giáo viên đứng lớp", () => {
	test.setTimeout(180_000);

	test("lập lớp với hai giáo viên và học viên, mỗi giáo viên thấy đúng lớp đó", async ({
		browser,
		request,
	}) => {
		const orgId = await seedCenter(unique("Trung tâm"));
		const { page: owner, email } = await signInOwner(browser, request, orgId);
		const teachers = [];
		for (const name of ["Cô An", "Thầy Bình"]) {
			const { page } = await signedInPage(browser, request, {
				role: "teacher",
				orgId,
				memberRole: "class_teacher",
				name: unique(name),
			});
			teachers.push(page);
		}
		const students = [unique("Ngọc"), unique("Minh")];
		for (const name of students) {
			await seedStudent({
				teacherEmail: email,
				name,
				email: `${unique("student")}@test.local`,
			});
		}
		await seedQuizFixture({
			orgId,
			orgName: "",
			className: unique("Lớp khác"),
			studentName: unique("Người lạ"),
			studentEmail: `${unique("stranger")}@test.local`,
			prompts: [],
		});
		const className = unique("Writing tối");

		// Máy chủ ghi xong nhưng câu trả lời bị mất: làm lại đúng bước đó là đủ.
		let dropped = 0;
		await owner.route("**/api/classes/*/teachers", async (route) => {
			if (dropped++ > 0) return route.fallback();
			await route.fetch();
			await route.abort();
		});
		let enrollDropped = 0;
		await owner.route("**/api/classes/*/enroll", async (route) => {
			if (enrollDropped++ > 0) return route.fallback();
			await route.fetch();
			await route.abort();
		});

		await owner.goto("/admin/classes");
		await owner.getByRole("button", { name: "Tạo lớp" }).first().click();
		const form = owner.getByRole("dialog");
		await form.getByLabel(/Tên lớp/).fill(className);
		await form.getByRole("button", { name: "Writing", exact: true }).click();
		await form.getByRole("button", { name: "T2", exact: true }).click();
		for (const name of [/Cô An/, /Thầy Bình/, ...students]) {
			await form.getByRole("checkbox", { name }).check();
		}
		await form.getByRole("checkbox", { name: "Cho vào học ngay" }).check();
		await checkViewports(owner, "staffed-class-form");
		await form.getByRole("button", { name: "Tạo lớp" }).click();

		const setup = owner.getByRole("dialog", {
			name: `Đã lập lớp ${className}`,
		});
		await expect(setup).toContainText("Chưa gán được giáo viên");
		await expect(setup).toContainText("Chưa thêm được 1 học viên");
		await checkViewports(owner, "setup-incomplete");
		await setup.getByRole("button", { name: "Gán lại giáo viên" }).click();
		await expect(setup).toContainText("Gán 2 giáo viên");
		await setup.getByRole("button", { name: "Thêm lại học viên" }).click();
		await expect(setup).toContainText("Thêm 2 học viên");
		await setup.getByRole("button", { name: "Mở trang lớp" }).click();
		await expect(owner).toHaveURL(
			new RegExp(`^${CENTER_BASE_URL}/classes/[^/?]+$`),
		);
		const classId = new URL(owner.url()).pathname.split("/").at(-1) ?? "";
		const line = owner.getByTestId("class-teachers-line");
		await expect(line).toContainText("Cô An");
		await expect(line).toContainText("Thầy Bình");
		await owner.getByRole("tab", { name: /Học viên/ }).click();
		for (const name of students) {
			await expect(owner.getByText(name).first()).toBeVisible();
		}
		await checkViewports(owner, "staffed-class");

		await owner.goto("/admin/people");
		await expect(owner.getByText(/Cô An/).first()).toBeVisible();
		const unstaffed = owner.getByRole("region", { name: /chưa có giáo viên/i });
		await expect(unstaffed).toContainText("Lớp khác");
		await expect(unstaffed).not.toContainText(className);
		await checkViewports(owner, "people");

		for (const teacher of teachers) {
			expect(await classNames(teacher)).toEqual([className]);
			await teacher.goto("/teacher/classes");
			await expect(teacher.getByText(className).first()).toBeVisible();
			await expect(teacher.getByText("Lớp khác")).toHaveCount(0);
			await teacher.goto(`/teacher/classes/${classId}`);
			await teacher.getByRole("tab", { name: /Học viên/ }).click();
			for (const name of students) {
				await expect(teacher.getByText(name).first()).toBeVisible();
			}
			// Việc phân công là của chủ trung tâm.
			await expect(teacher.getByTestId("class-teachers-line")).toHaveCount(0);
			const refused = await teacher.request.get(
				`${API_ORIGIN}/api/class-teachers`,
			);
			expect(refused.status()).toBe(403);
			await expect(teacher).toHaveURL(new RegExp(`^${TEACHER_BASE_URL}/`));
		}
	});

	test("gỡ giáo viên cuối cùng khi còn bài chờ chấm", async ({
		browser,
		request,
	}) => {
		const orgId = await seedCenter(unique("Trung tâm"));
		const { page: owner } = await signInOwner(browser, request, orgId);
		const teacherName = unique("Cô An");
		const { page: teacher, userId: teacherId } = await signedInPage(
			browser,
			request,
			{
				role: "teacher",
				orgId,
				memberRole: "class_teacher",
				name: teacherName,
			},
		);
		const className = unique("IELTS tối");
		const title = unique("Viết Task 2");
		const fixture = await seedQuizFixture({
			orgId,
			orgName: "",
			className,
			studentName: unique("Ngọc"),
			studentEmail: `${unique("student")}@test.local`,
			prompts: [
				{
					title,
					skill: "writing",
					part: "t2",
					type: "essay",
					note: "",
					passage: "<p>Discuss both views.</p>",
					questions: [],
				},
			],
		});
		const attemptId = await seedSubmittedEssay({
			orgId,
			assignmentId: fixture.assignmentIds[0] ?? "",
			studentId: fixture.studentId,
			essay: "Some people think that studying online is better.",
		});

		// Lớp chưa có ai: Tổng quan nhắc, trang Giáo viên dẫn tới chỗ gán.
		await owner.goto("/admin/dashboard");
		await expect(owner.getByTestId("today-task-staffing")).toContainText(
			"1 lớp chưa có giáo viên",
		);
		await owner.goto(`/admin/people/${teacherId}`);
		await owner.getByRole("button", { name: "Gán thêm lớp" }).click();
		const assign = owner.getByRole("dialog", { name: "Gán thêm lớp" });
		await assign.getByRole("checkbox", { name: className }).check();
		await assign.getByRole("button", { name: "Gán vào lớp" }).click();
		await expect(assign).toBeHidden();
		await expect(owner.getByText("1 bài chờ chấm")).toBeVisible();
		await checkViewports(owner, "teacher-with-pending");
		expect(await classNames(teacher)).toEqual([className]);
		await teacher.goto(`/teacher/grading/${attemptId}`);
		await expect(
			teacher.getByText("Some people think that studying online"),
		).toBeVisible();

		await owner.goto(`/admin/classes/${fixture.classId}`);
		const line = owner.getByTestId("class-teachers-line");
		await expect(line).toContainText(teacherName);
		await line.getByRole("button", { name: "Đổi giáo viên" }).click();
		const dialog = owner.getByRole("dialog", { name: "Giáo viên của lớp" });
		await dialog.getByRole("checkbox", { name: teacherName }).uncheck();
		await dialog.getByRole("button", { name: "Lưu" }).click();
		await expect(dialog.getByRole("alert")).toContainText(
			"1 bài đã nộp đang chờ chấm vẫn giữ nguyên",
		);
		await checkViewports(owner, "remove-last-teacher");
		await dialog
			.getByRole("button", { name: "Vẫn để lớp chưa có giáo viên" })
			.click();
		await expect(dialog).toBeHidden();
		await expect(line).toContainText("Chưa có giáo viên");

		// Bài vẫn ở lớp và chủ trung tâm chấm được; giáo viên cũ không mở được nữa.
		expect(await classNames(teacher)).toEqual([]);
		await teacher.goto(`/teacher/grading/${attemptId}`);
		await expect(
			teacher.getByText("Some people think that studying online"),
		).toHaveCount(0);
		await owner.goto(`/admin/grading/${attemptId}`);
		await expect(
			owner.getByText("Some people think that studying online"),
		).toBeVisible();
	});
});
