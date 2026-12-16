import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { expect, test } from "@playwright/test";
import {
	addDaysISO,
	orgIdForTeacherEmail,
	seedUserViaE2e,
	signUpViaApi,
	vietnamTodayISO,
} from "./helpers";
import { seedQuizFixture } from "./helpers-quiz";
import { API_ORIGIN, LMS_ORIGIN } from "./origins";

const LOCAL_DB_PATH = fileURLToPath(
	new URL("../local.db", import.meta.url).href,
);

function toViDateInput(iso: string): string {
	const [year, month, day] = iso.split("-");
	return `${day}/${month}/${year}`;
}

test.describe("Edit Assignment Deadline (INIT-EAD)", () => {
	test("giáo viên gia hạn bài quá hạn (có HV nộp trễ & HV đang làm dở) → đồng bộ Teacher Web, Nhật ký thông báo và Student Portal", async ({
		page,
		browser,
	}) => {
		const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
		const teacherEmail = `teacher.ead.${token}@test.local`;
		const studentBEmail = `student.b.ead.${token}@test.local`;
		const draftEssay = `In-progress essay preserved across deadline edit ${token}`;

		const todayVN = vietnamTodayISO();
		const overdueDueISO = addDaysISO(todayVN, -2);
		const lateSubmittedISO = addDaysISO(todayVN, -1);
		const newDueISO = addDaysISO(todayVN, 5);
		const newDueDisplay = toViDateInput(newDueISO);

		// 1. Đăng ký giáo viên + seed lớp + bài tập Writing + 3 học viên (A đã nộp trễ, B đang làm dở, C chưa làm)
		await signUpViaApi(page, {
			name: "Cô Lan",
			email: teacherEmail,
		});
		const orgId = await orgIdForTeacherEmail(teacherEmail);

		const fixture = await seedQuizFixture({
			orgId,
			orgName: `Academy EAD ${token}`,
			className: "IELTS 6.5 EAD",
			studentName: "Học viên B (Đang làm dở)",
			studentEmail: studentBEmail,
			prompts: [
				{
					title: `Writing Task 2 EAD ${token}`,
					skill: "writing",
					part: "task2",
					type: "opinion",
					note: "",
					passage: "",
					prompt: "<p>Discuss deadline flexibility in learning.</p>",
					questions: [],
				},
			],
		});

		const assignmentId = fixture.assignmentIds[0];
		expect(assignmentId).toBeTruthy();
		if (!assignmentId) return;

		const db = createClient({ url: `file:${LOCAL_DB_PATH}` });
		await db.execute("PRAGMA busy_timeout = 5000;");
		try {
			const now = Date.now();
			const overdueDueAtMs = Date.parse(`${overdueDueISO}T23:59:00+07:00`);
			const lateSubmittedAtMs = Date.parse(
				`${lateSubmittedISO}T10:00:00+07:00`,
			);
			const lateSubmittedIsoStr = new Date(lateSubmittedAtMs).toISOString();

			await db.execute({
				sql: "UPDATE class_assignment SET due = ?, due_at = ? WHERE id = ?",
				args: [overdueDueISO, overdueDueAtMs, assignmentId],
			});

			// Student A: active, submitted late against overdue deadline
			const studentAId = crypto.randomUUID();
			await db.execute({
				sql: "INSERT INTO student (id, org_id, name, email, onboarding_completed_at, placement_prompt_dismissed_at, created_at) VALUES (?,?,?,?,?,?,?)",
				args: [
					studentAId,
					orgId,
					"Học viên A (Nộp trễ)",
					`student.a.ead.${token}@test.local`,
					now,
					now,
					now,
				],
			});
			await db.execute({
				sql: "INSERT INTO enrollment (id, org_id, class_id, student_id, status, created_at) VALUES (?,?,?,?, 'active', ?)",
				args: [crypto.randomUUID(), orgId, fixture.classId, studentAId, now],
			});
			await db.execute({
				sql: "INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at) VALUES (?,?,?,?,?)",
				args: [
					crypto.randomUUID(),
					orgId,
					assignmentId,
					studentAId,
					lateSubmittedIsoStr,
				],
			});
			await db.execute({
				sql: "INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, mode, status, questions_snapshot, answers, essay, started_at, submitted_at) VALUES (?,?,?,?, 'assignment', 'submitted', '[]', '{}', 'Late essay body', ?, ?)",
				args: [
					crypto.randomUUID(),
					orgId,
					assignmentId,
					studentAId,
					lateSubmittedAtMs - 600_000,
					lateSubmittedAtMs,
				],
			});

			// Student B: active, in_progress with essay draft
			await db.execute({
				sql: "INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, mode, status, questions_snapshot, answers, essay, started_at) VALUES (?,?,?,?, 'assignment', 'in_progress', '[]', '{}', ?, ?)",
				args: [
					crypto.randomUUID(),
					orgId,
					assignmentId,
					fixture.studentId,
					draftEssay,
					now - 300_000,
				],
			});

			// Student C: active, unsubmitted
			const studentCId = crypto.randomUUID();
			await db.execute({
				sql: "INSERT INTO student (id, org_id, name, email, onboarding_completed_at, placement_prompt_dismissed_at, created_at) VALUES (?,?,?,?,?,?,?)",
				args: [
					studentCId,
					orgId,
					"Học viên C (Chưa làm)",
					`student.c.ead.${token}@test.local`,
					now,
					now,
					now,
				],
			});
			await db.execute({
				sql: "INSERT INTO enrollment (id, org_id, class_id, student_id, status, created_at) VALUES (?,?,?,?, 'active', ?)",
				args: [crypto.randomUUID(), orgId, fixture.classId, studentCId, now],
			});
			await db.execute({
				sql: "INSERT INTO class_assignment_target (id, org_id, assignment_id, student_id, submitted_at) VALUES (?,?,?,?, NULL)",
				args: [crypto.randomUUID(), orgId, assignmentId, studentCId],
			});
		} finally {
			db.close();
		}

		// 2. Teacher Web: kiểm tra trạng thái quá hạn, nút Đổi hạn (Thu hồi ẩn), mở Modal & gia hạn
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto(`/teacher/classes/${fixture.classId}?tab=assignments`);

		const assignedList = page.locator("#assigned-list");
		await expect(assignedList).toBeVisible({ timeout: 20_000 });
		const card = assignedList.locator("article.assign-item").first();
		await expect(card).toContainText("Quá hạn");
		await expect(card).toContainText("1/3 đã nộp");
		await expect(
			card.getByTestId(`recall-assignment-btn-${assignmentId}`),
		).toHaveCount(0);

		const toggleBtn = card.locator("button[aria-expanded]");
		if ((await toggleBtn.getAttribute("aria-expanded")) !== "true") {
			await toggleBtn.click();
		}
		await expect(card).toContainText("Đã nộp · trễ hạn");

		const editBtn = card.getByTestId(`edit-deadline-btn-${assignmentId}`);
		await expect(editBtn).toBeVisible();
		await editBtn.click();

		const modal = page.getByRole("dialog", { name: "Đổi hạn nộp bài tập" });
		await expect(modal).toBeVisible();
		await expect(
			modal.getByTestId("edit-deadline-overdue-badge"),
		).toContainText("Quá hạn");
		await expect(
			modal.getByTestId("edit-deadline-in-progress-count"),
		).toContainText("1 đang làm dở");
		await expect(
			modal.getByTestId("edit-deadline-notify-checkbox"),
		).toBeChecked();
		await expect(modal).toContainText(
			"Thông báo hạn nộp mới cho 2 học viên chưa nộp",
		);

		await modal.getByTestId("edit-deadline-date-input").fill(newDueDisplay);
		await modal.getByTestId("edit-deadline-time-input").fill("21:00");

		const patchPromise = page.waitForResponse(
			(r) =>
				r
					.url()
					.includes(
						`/api/classes/${fixture.classId}/assignments/${assignmentId}`,
					) && r.request().method() === "PATCH",
		);
		await modal.getByTestId("edit-deadline-submit-btn").click();
		const patchRes = await patchPromise;
		expect(patchRes.status()).toBe(200);
		await expect(modal).toBeHidden();

		// Verify Teacher Web đồng bộ ngay: badge đổi sang Đang mở, HV A hết trễ hạn, hạn mới 21:00
		await expect(card).toContainText("Đang mở");
		await expect(card).not.toContainText("Quá hạn");
		await expect(card).toContainText(`21:00 ${newDueDisplay}`);
		await expect(card).not.toContainText("Đã nộp · trễ hạn");
		await expect(card).toContainText("Đã nộp");

		// Kiểm tra Nhật ký thông báo có "Đổi hạn nộp"
		await page.goto("/teacher/notifications");
		const notifTable = page.getByTestId("notifications-table");
		await expect(notifTable).toBeVisible({ timeout: 20_000 });
		await expect(notifTable).toContainText("Đổi hạn nộp");

		// 3. Student Portal: đăng nhập học viên B, kiểm tra hạn mới + thông báo + bài nháp nguyên vẹn
		const studentCtx = await browser.newContext();
		try {
			const studentPage = await studentCtx.newPage();
			await seedUserViaE2e(studentPage.request, {
				email: studentBEmail,
				name: "Học viên B (Đang làm dở)",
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
					data: { email: studentBEmail, password: "password-8chars" },
				},
			);
			expect(signInRes.status()).toBe(200);

			await studentPage.setViewportSize({ width: 1440, height: 900 });
			await studentPage.goto("/student");
			const nextTask = studentPage.getByRole("region", {
				name: "Việc tiếp theo",
			});
			await expect(
				nextTask.getByText(`Writing Task 2 EAD ${token}`),
			).toBeVisible({ timeout: 20_000 });
			await expect(studentPage.getByText(/1 bài quá hạn/)).toHaveCount(0);
			await expect(nextTask).toContainText("21:00");
			await expect(nextTask).not.toContainText("Quá hạn");

			const assignmentLink = studentPage.getByRole("link", {
				name: `Làm bài: Writing Task 2 EAD ${token}`,
			});
			await expect(assignmentLink).toContainText("21:00");
			await expect(assignmentLink).toContainText("Chưa nộp");
			await expect(assignmentLink).not.toContainText("Quá hạn");

			await expect(studentPage.getByTestId("notification-badge")).toBeVisible({
				timeout: 20_000,
			});
			const bellBtn = studentPage.getByRole("button", {
				name: /mục chưa xử lý|^Thông báo$/,
			});
			await bellBtn.click();
			const bellDialog = studentPage.getByRole("dialog", {
				name: "Danh sách thông báo",
			});
			await expect(bellDialog).toBeVisible();
			const notifItem = bellDialog
				.getByTestId("inbox-item")
				.filter({ hasText: "Cập nhật hạn nộp bài tập" })
				.first();
			await expect(notifItem).toBeVisible();
			await notifItem.click();

			await expect(studentPage).toHaveURL(
				new RegExp(`/student/learn/quizzes/${assignmentId}`),
				{ timeout: 20_000 },
			);

			const resumeDialog = studentPage.getByRole("alertdialog", {
				name: "Tiếp tục bài làm",
			});
			await expect(resumeDialog).toBeVisible({ timeout: 20_000 });
			await resumeDialog.getByRole("button", { name: "Tiếp tục" }).click();

			const essayInput = studentPage.getByLabel("Bài viết của bạn");
			await expect(essayInput).toBeVisible();
			await expect(essayInput).toHaveValue(draftEssay);
		} finally {
			await studentCtx.close();
		}
	});
});
