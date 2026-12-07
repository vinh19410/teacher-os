import { statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import {
	orgIdForTeacherEmail,
	readVerificationEmails,
	seedUserViaE2e,
	signUpViaApi,
} from "./helpers";
import { seedQuizFixture } from "./helpers-quiz";
import { API_ORIGIN, LMS_ORIGIN } from "./origins";

const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url).href);
const REPORT_SCREENSHOTS = {
	desktop: path.join(REPO_ROOT, "plans/reports/1193-teacher-notif-1440.png"),
	tablet: path.join(REPO_ROOT, "plans/reports/1193-teacher-notif-768.png"),
	mobile: path.join(REPO_ROOT, "plans/reports/1193-teacher-notif-375.png"),
};

test.describe("Teacher submission notifications (#1193)", () => {
	test("học viên nộp bài → chuông hiện badge, panel 3 viewport, Escape trả focus, click chấm & email không PII", async ({
		page,
		browser,
	}) => {
		const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
		const teacherEmail = `teacher.notif.${token}@test.local`;
		const studentEmail = `student.notif.${token}@test.local`;
		const secretEssay = `Secret essay body marker ${token}`;

		// 1. Tạo tài khoản giáo viên và seed lớp + bài tập Writing + học viên
		await signUpViaApi(page, {
			name: "Cô Mỹ",
			email: teacherEmail,
		});
		const orgId = await orgIdForTeacherEmail(teacherEmail);

		const fixture = await seedQuizFixture({
			orgId,
			orgName: `Academy ${token}`,
			className: "IELTS 6.5 Tối",
			studentName: "Nguyễn Minh Anh",
			studentEmail,
			prompts: [
				{
					title: "Writing Homework 1",
					skill: "writing",
					part: "Task 2",
					type: "essay",
					note: "",
					passage: "",
					prompt: "<p>Discuss technology in education.</p>",
					questions: [],
				},
			],
		});
		const assignmentId = fixture.assignmentIds[0];
		expect(assignmentId).toBeTruthy();

		// 2. Tạo session học viên thật, làm và nộp bài Writing
		const studentCtx = await browser.newContext();
		let attemptId = "";
		try {
			const studentPage = await studentCtx.newPage();
			await seedUserViaE2e(studentPage.request, {
				email: studentEmail,
				name: "Nguyễn Minh Anh",
				role: "student",
				emailVerified: true,
			});

			const signInRes = await studentPage.request.post(
				`${API_ORIGIN}/api/auth/sign-in/email`,
				{
					headers: {
						"Content-Type": "application/json",
						Origin: LMS_ORIGIN,
					},
					data: { email: studentEmail, password: "password-8chars" },
				},
			);
			expect(signInRes.status()).toBe(200);

			const startRes = await studentPage.request.post(
				`${API_ORIGIN}/api/student/assignments/${assignmentId}/quiz/start`,
				{
					headers: {
						"Content-Type": "application/json",
						Origin: LMS_ORIGIN,
					},
					data: {},
				},
			);
			expect(startRes.status()).toBe(201);
			const started = (await startRes.json()) as { attemptId: string };
			attemptId = started.attemptId;

			const essayRes = await studentPage.request.patch(
				`${API_ORIGIN}/api/student/attempts/${attemptId}/essay`,
				{
					headers: {
						"Content-Type": "application/json",
						Origin: LMS_ORIGIN,
					},
					data: { text: `<p>${secretEssay}</p>` },
				},
			);
			expect(essayRes.status()).toBe(200);

			const submitRes = await studentPage.request.post(
				`${API_ORIGIN}/api/student/attempts/${attemptId}/submit`,
				{
					headers: {
						"Content-Type": "application/json",
						Origin: LMS_ORIGIN,
					},
					data: {},
				},
			);
			expect(submitRes.status()).toBe(200);
		} finally {
			await studentCtx.close();
		}

		// 3. Giáo viên mở /teacher/dashboard → kiểm badge "1" + mở panel
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto("/teacher/dashboard");

		const badge = page.getByTestId("notif-badge");
		await expect(badge).toBeVisible({ timeout: 20_000 });
		await expect(badge).toHaveText("1");

		const bell = page.getByTestId("teacher-notif-bell");
		await bell.click();

		const dialog = page.getByRole("dialog", { name: "Danh sách thông báo" });
		await expect(dialog).toBeVisible();
		const firstItem = dialog.getByTestId("teacher-notif-item").first();
		await expect(firstItem).toContainText("Nguyễn Minh Anh đã nộp bài tập");
		await expect(firstItem).toContainText("Chờ chấm");

		// Chụp ảnh POT cho 3 viewport: 1440×900, 768×1024, 375×812
		await page.screenshot({ path: REPORT_SCREENSHOTS.desktop });

		await page.setViewportSize({ width: 768, height: 1024 });
		await expect(dialog).toBeVisible();
		await page.screenshot({ path: REPORT_SCREENSHOTS.tablet });

		await page.setViewportSize({ width: 375, height: 812 });
		await expect(dialog).toBeVisible();
		await page.screenshot({ path: REPORT_SCREENSHOTS.mobile });

		for (const filePath of Object.values(REPORT_SCREENSHOTS)) {
			expect(statSync(filePath).size).toBeGreaterThan(5_000);
		}

		// 4. Đóng bằng Escape → focus quay về nút chuông
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await expect(bell).toBeFocused();

		// 5. Mở lại và bấm item → chuyển trang /teacher/grading/:attemptId & badge biến mất
		await bell.click();
		await expect(dialog).toBeVisible();
		await dialog.getByTestId("teacher-notif-item").first().click();

		await expect(page).toHaveURL(new RegExp(`/teacher/grading/${attemptId}$`), {
			timeout: 20_000,
		});
		await expect(page.getByTestId("notif-badge")).toBeHidden();

		// Reload vẫn giữ trạng thái đã đọc
		await page.reload();
		await expect(page.getByTestId("teacher-notif-bell")).toBeVisible();
		await expect(page.getByTestId("notif-badge")).toBeHidden();

		// 6. Kiểm tra email ghi nhận trong .mail-log.jsonl không chứa PII hay bài viết
		let matchedMail:
			| { to: string; subject?: string; text?: string }
			| undefined;
		for (let i = 0; i < 15; i += 1) {
			const mails = await readVerificationEmails();
			matchedMail = mails.find(
				(m) =>
					m.to.toLowerCase() === teacherEmail.toLowerCase() &&
					m.text?.includes(`/teacher/grading/${attemptId}`),
			);
			if (matchedMail) break;
			await page.waitForTimeout(300);
		}
		expect(matchedMail).toBeDefined();
		expect(matchedMail?.text).not.toContain(secretEssay);
		expect(matchedMail?.text).not.toContain(studentEmail);
		expect(matchedMail?.text).not.toContain("090");
	});
});
