/** Việc hằng ngày của chủ trung tâm ở `/admin`: từ trung tâm trống tới tạo lớp,
 * đưa nội dung của giáo viên vào kho chung và nhận xét bài bằng giọng nói. */
import { expect, type Page, test } from "@playwright/test";
import {
	installSyntheticMediaRecorder,
	recordAudioFeedback,
} from "./helpers-audio-feedback";
import {
	checkViewports,
	seedCenter,
	signedInPage,
	unique,
	writeDb,
} from "./helpers-center";
import { seedQuizFixture, seedSubmittedEssay } from "./helpers-quiz";
import { CENTER_BASE_URL } from "./origins";

/** Mục trên menu và tiêu đề trang mà nó mở. */
const MENU = [
	["Tổng quan", "Tổng quan"],
	["Lớp học", "Lớp học"],
	["Giáo viên", "Giáo viên"],
	["Học viên", "Học viên"],
	["Đăng ký mới", "Đăng ký mới"],
	["Bài test đầu vào", /test đầu vào/i],
	["Khóa học", /Khóa học/],
	["Doanh thu", /Doanh thu/],
	["Công nợ", /công nợ/i],
	["Giáo trình", /Giáo trình/],
	["Tài liệu", /Tài liệu/],
	["Từ vựng", "Từ vựng"],
	["Bài tập & chấm bài", "Bài tập & chấm bài"],
	["Mẫu tin nhắn", /Mẫu tin/],
	["Nhật ký gửi tin", "Nhật ký gửi tin"],
	["Khảo sát học viên", "Khảo sát học viên"],
] as const;

const menu = (page: Page) =>
	page.getByRole("navigation", { name: "Điều hướng chính" });

test.describe("Chủ trung tâm làm việc ở /admin", () => {
	test.setTimeout(180_000);

	test("trung tâm mới: mọi mục trên menu mở được, tạo lớp đầu tiên từ Tổng quan", async ({
		browser,
		request,
	}) => {
		const orgId = await seedCenter(unique("Trung tâm mới"));
		const { page } = await signedInPage(browser, request, {
			role: "teacher",
			orgId,
			memberRole: "owner",
		});
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));

		await page.goto("/admin/dashboard");
		await expect(
			page.getByRole("heading", { name: "Bắt đầu với trung tâm của bạn" }),
		).toBeVisible();
		await page.setViewportSize({ width: 1440, height: 900 });
		await expect(
			menu(page).getByRole("link", { name: "Khảo sát học viên" }),
		).toBeInViewport({ ratio: 1 });
		await checkViewports(page, "new-dashboard");

		for (const [label, heading] of MENU) {
			await menu(page).getByRole("link", { name: label, exact: true }).click();
			await expect(
				page.getByRole("heading", { level: 1, name: heading }).first(),
			).toBeVisible();
			await expect(page).toHaveURL(new RegExp(`^${CENTER_BASE_URL}/`));
			await checkViewports(
				page,
				`new-${new URL(page.url()).pathname.split("/")[2]}`,
			);
		}
		expect(errors).toEqual([]);

		await menu(page).getByRole("link", { name: "Tổng quan" }).click();
		await page.getByRole("link", { name: "Tạo lớp" }).click();
		const form = page.getByRole("dialog");
		await form.getByLabel(/Tên lớp/).fill("Writing tối");
		await form.getByRole("button", { name: "Writing", exact: true }).click();
		await form.getByRole("button", { name: "T2", exact: true }).click();
		await checkViewports(page, "new-class-form");
		await form.getByRole("button", { name: "Tạo lớp" }).click();
		await expect(page).toHaveURL(
			new RegExp(`^${CENTER_BASE_URL}/classes/[^/?]+$`),
		);
		await expect(
			page.getByRole("heading", { level: 1, name: "Writing tối" }),
		).toBeVisible();
	});

	test("đưa đề riêng của giáo viên vào kho chung và nhận xét bài bằng giọng nói", async ({
		browser,
		request,
	}) => {
		const centerName = unique("Trung tâm");
		const orgId = await seedCenter(centerName);
		const { page } = await signedInPage(browser, request, {
			role: "teacher",
			orgId,
			memberRole: "owner",
		});
		const { userId: teacherId } = await signedInPage(browser, request, {
			role: "teacher",
			orgId,
			memberRole: "class_teacher",
		});
		const title = unique("Viết Task 2");
		const fixture = await seedQuizFixture({
			orgId,
			orgName: centerName,
			className: "IELTS tối",
			studentName: "Ngọc",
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
		await writeDb([
			{
				sql: `INSERT INTO prompt_owner (kind, item_id, org_id, owner_user_id, class_id)
					SELECT 'prompt', id, org_id, ?, ? FROM assignment_prompt WHERE org_id = ? AND title = ?`,
				args: [teacherId, fixture.classId, orgId, title],
			},
		]);

		await page.goto("/admin/assignments?view=bank");
		await page.getByRole("button", { name: title }).first().click();
		await page
			.getByRole("button", { name: `Đưa vào kho chung: ${title}` })
			.click();
		await page
			.getByRole("dialog", { name: "Đưa vào kho chung?" })
			.getByRole("button", { name: "Đưa vào kho" })
			.click();
		await expect(
			page.getByText("Đã đưa vào kho chung. Mọi giáo viên đều dùng được."),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: `Đưa vào kho chung: ${title}` }),
		).toHaveCount(0);

		await installSyntheticMediaRecorder(page);
		await page.goto(`/admin/grading/${attemptId}`);
		await recordAudioFeedback(page);
		await expect(page.getByTestId("audio-feedback-status-badge")).toContainText(
			"Nháp · Chưa gửi học viên",
		);
		await page.getByTestId("save-draft").click();
		await page.reload();
		await expect(page.getByTestId("audio-feedback-status-badge")).toBeVisible();
		await checkViewports(page, "grading-voice");
	});
});
