import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
	type BrowserContext,
	expect,
	type Locator,
	type Page,
	test,
} from "@playwright/test";
import {
	ADMIN_PASSWORD,
	addDaysISO,
	adminSignInViaUi,
	ensureAdminAccount,
	expectNoHorizontalOverflow,
	orgIdForTeacherEmail,
	seedStudent,
	seedUserViaE2e,
	signUpViaApi,
	vietnamTodayISO,
} from "./helpers";
import { seedDatedClass } from "./helpers-dated-class";
import {
	ADMIN_BASE_URL,
	API_ORIGIN,
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	TEACHER_BASE_URL,
	WEB_ORIGIN,
} from "./origins";

const CAPTURE_POT = process.env.E2E_CAPTURE_POT === "1";
const REPORT_DIR = resolve(process.cwd(), "../../plans/reports");

const VIEWPORTS = [
	{ name: "1440", width: 1440, height: 900 },
	{ name: "768", width: 768, height: 1024 },
	{ name: "375", width: 375, height: 812 },
] as const;

type AttendanceValue =
	| "present"
	| "late"
	| "excused"
	| "excused_shift"
	| "unexcused";

async function setPageTheme(page: Page, theme: "light" | "dark") {
	await page.evaluate((nextTheme) => {
		const isDark = nextTheme === "dark";
		document.documentElement.classList.toggle("dark", isDark);
		document.documentElement.style.colorScheme = isDark ? "dark" : "light";
	}, theme);
	await page.waitForTimeout(150);
}

async function captureViewportMatrix(
	page: Page,
	prefix: string,
	opts: { fullPage?: boolean } = {},
) {
	if (CAPTURE_POT) {
		mkdirSync(REPORT_DIR, { recursive: true });
		await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, {
			timeout: 15_000,
		});
	}

	try {
		for (const vp of VIEWPORTS) {
			await page.setViewportSize({ width: vp.width, height: vp.height });
			for (const theme of ["light", "dark"] as const) {
				await setPageTheme(page, theme);
				await expectNoHorizontalOverflow(page, `${prefix}-${vp.name}-${theme}`);
				if (CAPTURE_POT) {
					await page.screenshot({
						path: resolve(REPORT_DIR, `${prefix}-${vp.name}-${theme}.png`),
						fullPage: opts.fullPage ?? true,
						animations: "disabled",
					});
				}
			}
		}
	} finally {
		await setPageTheme(page, "light");
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.waitForTimeout(100);
	}
}

async function enrollAndAcceptStudent(
	teacherPage: Page,
	classId: string,
	studentId: string,
): Promise<string> {
	const enrollRes = await teacherPage.request.post(
		`${API_ORIGIN}/api/classes/${classId}/enroll`,
		{
			data: { studentId },
			headers: {
				Origin: WEB_ORIGIN,
				"Content-Type": "application/json",
			},
		},
	);
	expect(enrollRes.status()).toBe(201);
	const { id: enrollmentId } = (await enrollRes.json()) as { id: string };

	const acceptRes = await teacherPage.request.post(
		`${API_ORIGIN}/api/enrollments/${enrollmentId}/accept`,
		{
			data: {},
			headers: {
				Origin: WEB_ORIGIN,
				"Content-Type": "application/json",
			},
		},
	);
	expect(acceptRes.status()).toBe(200);
	return enrollmentId;
}

async function markSessionAttendance(
	teacherPage: Page,
	classId: string,
	dateISO: string,
	statusByStudentId: Record<string, AttendanceValue>,
): Promise<void> {
	const dailyRes = await teacherPage.request.get(
		`${API_ORIGIN}/api/attendance/daily?date=${dateISO}&v=2`,
		{ headers: { Origin: WEB_ORIGIN } },
	);
	expect(dailyRes.status()).toBe(200);
	const dailyBody = (await dailyRes.json()) as {
		sessions: Array<{
			classId: string;
			students: Array<{ lessonId: string; studentId: string }>;
		}>;
	};
	const targetSession = dailyBody.sessions.find((s) => s.classId === classId);
	if (!targetSession) {
		throw new Error(`Không tìm thấy ca học lớp ${classId} ngày ${dateISO}`);
	}

	const entries = targetSession.students.map((st) => {
		const attendance = statusByStudentId[st.studentId];
		if (!attendance) {
			throw new Error(
				`Thiếu trạng thái điểm danh cho học viên ${st.studentId}`,
			);
		}
		return {
			lessonId: st.lessonId,
			attendance,
			note: "",
		};
	});

	const saveRes = await teacherPage.request.put(
		`${API_ORIGIN}/api/classes/${classId}/sessions/${dateISO}/attendance?v=2`,
		{
			data: { entries },
			headers: {
				Origin: WEB_ORIGIN,
				"Content-Type": "application/json",
			},
		},
	);
	expect(saveRes.status()).toBe(200);
}

async function signInStudentAndAwaitPending(
	page: Page,
	email: string,
): Promise<void> {
	await page.goto(`${LMS_ORIGIN}/login`);
	await page.locator("#signin-email").fill(email);
	await page.locator("#signin-password").fill(ADMIN_PASSWORD);

	const pendingPromise = page.waitForResponse(
		(r) =>
			r.url().includes("/api/student/feedback/pending") &&
			r.request().method() === "GET" &&
			r.status() === 200,
		{ timeout: 30_000 },
	);

	await page.locator("#panel-signin button[type='submit']").click();
	await expect(page).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}/?$`), {
		timeout: 30_000,
	});
	await expect(
		page.getByRole("heading", { name: "Lớp học của tôi" }),
	).toBeVisible();
	await pendingPromise;
}

async function reloadStudentAndAwaitPending(page: Page): Promise<void> {
	const pendingPromise = page.waitForResponse(
		(r) =>
			r.url().includes("/api/student/feedback/pending") &&
			r.request().method() === "GET" &&
			r.status() === 200,
		{ timeout: 30_000 },
	);
	await page.reload();
	await expect(
		page.getByRole("heading", { name: "Lớp học của tôi" }),
	).toBeVisible();
	await pendingPromise;
}

async function fillAndSubmitStudentFeedbackModal(
	modal: Locator,
	page: Page,
	opts: {
		singleOptionIndex?: number;
		multiOptionIndices?: number[];
		ratingStars: 1 | 2 | 3 | 4 | 5;
		textareaValue: string;
	},
): Promise<void> {
	await modal
		.locator('[data-question-type="single_choice"] label')
		.nth(opts.singleOptionIndex ?? 0)
		.click();

	const mcQuestion = modal.locator('[data-question-type="multiple_choice"]');
	for (const idx of opts.multiOptionIndices ?? [0]) {
		await mcQuestion.locator("label").nth(idx).click();
	}

	await modal
		.locator('[data-question-type="rating"] button[role="radio"]')
		.nth(opts.ratingStars - 1)
		.click();

	await modal
		.locator('[data-question-type="textarea"] textarea')
		.fill(opts.textareaValue);

	const submitPromise = page.waitForResponse(
		(r) =>
			r.url().includes("/api/student/feedback/") &&
			r.url().endsWith("/submit") &&
			r.request().method() === "POST" &&
			r.status() === 201,
		{ timeout: 30_000 },
	);
	await page.getByTestId("student-feedback-submit-btn").click();
	await submitPromise;

	await expect(page.getByTestId("student-feedback-thank-you")).toBeVisible();
	await page.getByTestId("student-feedback-done-btn").click();
	await expect(page.getByTestId("student-feedback-modal")).toHaveCount(0);
}

test.describe("Student Feedback Form & Popup Trigger E2E", () => {
	test.setTimeout(180_000);

	test("luồng end-to-end Admin Builder, Auto-Rule buổi 3, excused_shift, Snooze/Logout, Results/Snapshot, Manual Trigger/Cancel, RBAC & Suppress", async ({
		browser,
		request,
	}) => {
		const token = Date.now().toString(36);
		const today = vietnamTodayISO();
		const formTitle = `Khảo sát E2E Buổi 3 (${token})`;
		const className = `IELTS Feedback K1 (${token})`;
		const textareaFeedback =
			"Giảng viên giải thích rất dễ hiểu, ví dụ sát đề thi thật.";

		await ensureAdminAccount(request);

		let adminCtx: BrowserContext | null = null;
		let teacherCtx: BrowserContext | null = null;
		let student1Ctx: BrowserContext | null = null;
		let student2Ctx: BrowserContext | null = null;

		try {
			// ---- Khởi tạo Teacher + Lớp dated (6 buổi từ today-5 đến today) + 2 Học viên ----
			teacherCtx = await browser.newContext({
				viewport: { width: 1440, height: 900 },
			});
			const teacherPage = await teacherCtx.newPage();
			const teacherEmail = await signUpViaApi(teacherPage, {
				name: "GV Feedback E2E",
			});
			const orgId = await orgIdForTeacherEmail(teacherEmail);

			const classId = await seedDatedClass(teacherPage, {
				name: className,
				startDate: addDaysISO(today, -5),
				schedule: { days: [0, 1, 2, 3, 4, 5, 6], start: "19:00", end: "20:30" },
				sessionsTotal: 6,
			});

			const s1Email = `fb.stu1.${token}@e2e.test`;
			const s2Email = `fb.stu2.${token}@e2e.test`;
			const s1 = await seedStudent({
				teacherEmail,
				name: "Nguyễn Minh Anh",
				email: s1Email,
				onboarded: true,
				placementPromptDismissed: true,
			});
			const s2 = await seedStudent({
				teacherEmail,
				name: "Trần Gia Huy",
				email: s2Email,
				onboarded: true,
				placementPromptDismissed: true,
			});

			await seedUserViaE2e(request, {
				email: s1Email,
				password: ADMIN_PASSWORD,
				name: s1.name,
				role: "student",
				emailVerified: true,
			});
			await seedUserViaE2e(request, {
				email: s2Email,
				password: ADMIN_PASSWORD,
				name: s2.name,
				role: "student",
				emailVerified: true,
			});

			await enrollAndAcceptStudent(teacherPage, classId, s1.id);
			await enrollAndAcceptStudent(teacherPage, classId, s2.id);

			// ---- LUỒNG 1: Admin tạo form 4 loại câu hỏi, kiểm Live Preview, kích hoạt & tạo Auto-rule buổi 3 ----
			adminCtx = await browser.newContext({
				viewport: { width: 1440, height: 900 },
			});
			const adminPage = await adminCtx.newPage();
			await adminSignInViaUi(adminPage);

			await adminPage.getByTestId("admin-nav-feedback").click();
			await expect(adminPage).toHaveURL(
				new RegExp(`^${ADMIN_BASE_URL}/feedback/?$`),
			);
			await expect(
				adminPage.getByRole("heading", { name: "Khảo sát học viên" }),
			).toBeVisible();

			await adminPage.getByTestId("admin-feedback-create-btn").click();
			await expect(adminPage).toHaveURL(
				new RegExp(`^${ADMIN_BASE_URL}/feedback/new/?$`),
			);

			await adminPage.getByTestId("feedback-title-input").fill(formTitle);
			await adminPage
				.getByTestId("feedback-description-input")
				.fill(
					"Đánh giá trải nghiệm lớp học để trung tâm cải thiện chất lượng.",
				);

			const orgSelect = adminPage.getByTestId("feedback-org-select");
			if (await orgSelect.isVisible()) {
				await orgSelect.selectOption(orgId);
			}

			// Câu 1: single_choice
			await adminPage
				.getByTestId("feedback-add-question-single_choice")
				.click();
			await adminPage
				.getByTestId("feedback-question-prompt-0")
				.fill("Nhịp độ buổi học như thế nào?");
			await adminPage
				.getByTestId("feedback-question-0-option-0")
				.fill("Vừa phải");
			await adminPage
				.getByTestId("feedback-question-0-option-1")
				.fill("Hơi nhanh");

			// Câu 2: multiple_choice
			await adminPage
				.getByTestId("feedback-add-question-multiple_choice")
				.click();
			await adminPage
				.getByTestId("feedback-question-prompt-1")
				.fill("Điểm bạn hài lòng nhất?");
			await adminPage
				.getByTestId("feedback-question-1-option-0")
				.fill("Tài liệu chi tiết");
			await adminPage
				.getByTestId("feedback-question-1-option-1")
				.fill("Chữa bài kỹ");
			await adminPage.getByTestId("feedback-question-1-add-option").click();
			await adminPage
				.getByTestId("feedback-question-1-option-2")
				.fill("Tương tác tốt");

			// Câu 3: rating 1–5
			await adminPage.getByTestId("feedback-add-question-rating").click();
			await adminPage
				.getByTestId("feedback-question-prompt-2")
				.fill("Đánh giá tổng quan lớp học");

			// Câu 4: textarea
			await adminPage.getByTestId("feedback-add-question-textarea").click();
			await adminPage
				.getByTestId("feedback-question-prompt-3")
				.fill("Góp ý chi tiết cho giảng viên");

			// Kiểm tra Live Preview phản ánh đủ tiêu đề & 4 câu hỏi
			const livePreview = adminPage.getByTestId("feedback-live-preview");
			await expect(livePreview).toBeVisible();
			await expect(livePreview).toContainText(formTitle);
			await expect(livePreview).toContainText("Nhịp độ buổi học như thế nào?");
			await expect(livePreview).toContainText("Điểm bạn hài lòng nhất?");
			await expect(livePreview).toContainText("Đánh giá tổng quan lớp học");
			await expect(livePreview).toContainText("Góp ý chi tiết cho giảng viên");

			await adminPage.getByTestId("feedback-preview-mode-mobile").click();
			await expect(
				adminPage.getByTestId("feedback-preview-mode-mobile"),
			).toHaveAttribute("aria-pressed", "true");
			await adminPage.getByTestId("feedback-preview-mode-desktop").click();
			await expect(
				adminPage.getByTestId("feedback-preview-mode-desktop"),
			).toHaveAttribute("aria-pressed", "true");

			// Kích hoạt form
			await adminPage.getByTestId("feedback-activate-btn").click();
			await expect(adminPage).toHaveURL(
				new RegExp(`^${ADMIN_BASE_URL}/feedback/([0-9a-f-]+)`),
				{ timeout: 30_000 },
			);
			const urlMatch = adminPage
				.url()
				.match(/\/platform\/feedback\/([0-9a-f-]+)/);
			const formId = urlMatch?.[1] ?? "";
			expect(formId).toBeTruthy();

			await expect(
				adminPage.getByRole("heading", { name: formTitle, level: 1 }),
			).toBeVisible();

			// Chụp POT Admin Builder (3 viewport Light/Dark)
			await captureViewportMatrix(adminPage, "student-feedback-admin-builder", {
				fullPage: true,
			});

			// Sang tab Quy tắc tự động và tạo rule mốc buổi 3 cho lớp E2E
			await adminPage.getByRole("tab", { name: /Quy tắc tự động/ }).click();
			await adminPage.getByTestId("feedback-rule-add-btn").click();
			await expect(adminPage.getByTestId("feedback-rule-dialog")).toBeVisible();

			await adminPage.getByTestId("feedback-rule-milestone-input").fill("3");
			await adminPage.getByTestId("feedback-rule-milestone-add-btn").click();
			await expect(
				adminPage.getByTestId("feedback-rule-milestone-chip-3"),
			).toBeVisible();

			await adminPage
				.getByTestId("feedback-rule-scope-specific_classes")
				.click();
			await adminPage
				.getByTestId(`feedback-rule-class-item-${classId}`)
				.click();

			await adminPage.getByTestId("feedback-rule-submit-btn").click();
			await expect(adminPage.getByTestId("feedback-rule-dialog")).toHaveCount(
				0,
			);
			await expect(adminPage.getByTestId("feedback-rules-panel")).toContainText(
				"Sau buổi học thứ 3",
			);

			// ---- LUỒNG 2: Điểm danh buổi 1, 2, 3 (excused_shift), 4 (present) + Student Popup ----
			await markSessionAttendance(teacherPage, classId, addDaysISO(today, -5), {
				[s1.id]: "present",
				[s2.id]: "present",
			});
			await markSessionAttendance(teacherPage, classId, addDaysISO(today, -4), {
				[s1.id]: "present",
				[s2.id]: "excused",
			});
			await markSessionAttendance(teacherPage, classId, addDaysISO(today, -3), {
				[s1.id]: "excused_shift",
				[s2.id]: "excused",
			});

			// Sau buổi 3 là excused_shift, student1 mới có 2 buổi completed -> chưa thấy popup
			student1Ctx = await browser.newContext({
				viewport: { width: 1440, height: 900 },
			});
			const student1Page = await student1Ctx.newPage();
			await signInStudentAndAwaitPending(student1Page, s1Email);
			await student1Page.waitForTimeout(300);
			await expect(
				student1Page.getByTestId("student-feedback-modal"),
			).toHaveCount(0);

			// Điểm danh buổi 4 (present) -> student1 đạt đủ 3 buổi completed -> kích hoạt popup tự động
			await markSessionAttendance(teacherPage, classId, addDaysISO(today, -2), {
				[s1.id]: "present",
				[s2.id]: "excused",
			});

			await reloadStudentAndAwaitPending(student1Page);
			const s1Modal = student1Page.getByTestId("student-feedback-modal");
			await expect(s1Modal).toBeVisible({ timeout: 15_000 });
			await expect(s1Modal).toContainText(formTitle);
			await expect(
				student1Page.getByTestId("student-feedback-context"),
			).toContainText("Sau buổi học thứ 3");

			// Chụp POT Student Popup (3 viewport Light/Dark)
			await captureViewportMatrix(student1Page, "student-feedback-popup", {
				fullPage: false,
			});

			// Bấm "Để sau" -> ẩn modal, F5 vẫn ẩn trong cùng phiên
			await Promise.all([
				student1Page.waitForResponse(
					(r) =>
						r.url().includes("/api/student/feedback/") &&
						r.url().endsWith("/dismiss") &&
						r.request().method() === "POST" &&
						r.status() === 200,
				),
				student1Page.getByTestId("student-feedback-defer-btn").click(),
			]);
			await expect(s1Modal).toHaveCount(0);

			await reloadStudentAndAwaitPending(student1Page);
			await student1Page.waitForTimeout(300);
			await expect(s1Modal).toHaveCount(0);

			// Thẻ nhắc đỏ ở trang tổng quan vẫn còn sau F5 và mở lại được popup
			const s1Card = student1Page.getByTestId("pending-feedback-card");
			await expect(s1Card).toContainText("1 khảo sát chưa hoàn thành");
			await expect(s1Card).toContainText(formTitle);
			await captureViewportMatrix(student1Page, "student-feedback-card", {
				fullPage: false,
			});
			await student1Page.getByTestId("pending-feedback-open-btn").focus();
			await student1Page.keyboard.press("Enter");
			await expect(s1Modal).toBeVisible();
			await student1Page.keyboard.press("Escape");
			await expect(s1Modal).toHaveCount(0);
			await expect(
				student1Page.getByTestId("pending-feedback-open-btn"),
			).toBeFocused();

			// Đăng xuất & đăng nhập lại -> popup hiện lại ngay
			await student1Page
				.getByRole("button", { name: "Tài khoản học viên" })
				.click();
			await student1Page.getByRole("menuitem", { name: "Đăng xuất" }).click();
			await expect(student1Page).toHaveURL(/\/login/, { timeout: 30_000 });

			await signInStudentAndAwaitPending(student1Page, s1Email);
			await expect(s1Modal).toBeVisible({ timeout: 15_000 });

			// Điền đủ 4 câu hỏi và gửi -> màn Cảm ơn
			await fillAndSubmitStudentFeedbackModal(s1Modal, student1Page, {
				singleOptionIndex: 0,
				multiOptionIndices: [0, 1],
				ratingStars: 5,
				textareaValue: textareaFeedback,
			});
			await expect(s1Card).toHaveCount(0);

			// ---- LUỒNG 3: Admin Results KPI, Snapshot Preservation, Manual Trigger & Thu hồi ----
			await adminPage.goto(`${ADMIN_BASE_URL}/feedback/${formId}?tab=results`);
			await expect(
				adminPage.getByTestId("feedback-results-panel"),
			).toBeVisible();
			await expect(adminPage.getByTestId("feedback-kpi-sent")).toContainText(
				"1",
			);
			await expect(
				adminPage.getByTestId("feedback-kpi-responded"),
			).toContainText("1");
			await expect(adminPage.getByTestId("feedback-kpi-rate")).toContainText(
				"100%",
			);
			await expect(adminPage.getByTestId("feedback-kpi-pending")).toContainText(
				"0",
			);

			const resultsPanel = adminPage.getByTestId("feedback-results-panel");
			await expect(resultsPanel).toContainText("5");
			await expect(resultsPanel).toContainText("/ 5");
			await expect(resultsPanel).toContainText(textareaFeedback);

			// Sửa chữ câu hỏi trên form -> lưu v2 -> kiểm tra snapshot cũ bảo toàn ở chi tiết phản hồi
			await adminPage.getByRole("tab", { name: /Nội dung form/ }).click();
			await adminPage
				.getByTestId("feedback-question-prompt-0")
				.fill("Nhịp độ buổi học hiện tại (v2) ra sao?");
			await adminPage.getByTestId("feedback-save-btn").click();
			await expect(adminPage.getByText(/· v2\b/)).toBeVisible({
				timeout: 15_000,
			});

			await adminPage.getByRole("tab", { name: /Kết quả & Phân tích/ }).click();
			const firstToggle = adminPage
				.locator('[data-testid^="feedback-response-toggle-"]')
				.first();
			await firstToggle.click();
			await expect(
				adminPage.locator('[data-testid^="feedback-response-detail-"]').first(),
			).toContainText("Nhịp độ buổi học như thế nào?");

			// Manual Trigger Cả lớp
			await adminPage
				.getByRole("tab", { name: /Gửi thủ công & Lịch sử/ })
				.click();
			await adminPage.getByTestId("feedback-triggers-open-manual-btn").click();
			await expect(adminPage.getByTestId("manual-trigger-modal")).toBeVisible();

			await adminPage
				.getByTestId(`manual-trigger-class-item-${classId}`)
				.click();
			await expect(
				adminPage.getByTestId("manual-trigger-summary"),
			).toContainText("2 học viên");
			await adminPage
				.getByPlaceholder("Ví dụ: Xin góp ý sau buổi ôn tập Speaking…")
				.fill("Đợt thủ công cả lớp E2E");
			await adminPage.getByTestId("manual-trigger-submit-btn").click();
			await expect(adminPage.getByTestId("manual-trigger-modal")).toHaveCount(
				0,
			);

			// student1 nhận popup v2 và nộp (4 sao để tổng TB = 4,5)
			await reloadStudentAndAwaitPending(student1Page);
			await expect(s1Modal).toBeVisible({ timeout: 15_000 });
			await expect(s1Modal).toContainText(
				"Nhịp độ buổi học hiện tại (v2) ra sao?",
			);
			await fillAndSubmitStudentFeedbackModal(s1Modal, student1Page, {
				singleOptionIndex: 0,
				multiOptionIndices: [0],
				ratingStars: 4,
				textareaValue: "Phản hồi đợt 2 rất ổn",
			});

			// student2 nhận popup Manual: không có nút "Bỏ qua", đóng rồi mở lại từ thẻ còn nguyên chữ đã gõ
			student2Ctx = await browser.newContext({
				viewport: { width: 1440, height: 900 },
			});
			const student2Page = await student2Ctx.newPage();
			await signInStudentAndAwaitPending(student2Page, s2Email);
			const s2Modal = student2Page.getByTestId("student-feedback-modal");
			await expect(s2Modal).toBeVisible({ timeout: 15_000 });
			await expect(s2Modal.getByRole("button", { name: "Bỏ qua" })).toHaveCount(
				0,
			);
			const s2Textarea = s2Modal.locator(
				'[data-question-type="textarea"] textarea',
			);
			await s2Textarea.fill("Đang viết dở");

			await Promise.all([
				student2Page.waitForResponse(
					(r) =>
						r.url().includes("/api/student/feedback/") &&
						r.url().endsWith("/dismiss") &&
						r.request().method() === "POST" &&
						r.status() === 200,
				),
				student2Page.getByTestId("student-feedback-close-btn").click(),
			]);
			await expect(s2Modal).toHaveCount(0);
			await student2Page.getByTestId("pending-feedback-open-btn").click();
			await expect(s2Textarea).toHaveValue("Đang viết dở");
			await student2Page.getByTestId("student-feedback-defer-btn").click();
			await expect(s2Modal).toHaveCount(0);

			await reloadStudentAndAwaitPending(student2Page);
			await student2Page.waitForTimeout(300);
			await expect(s2Modal).toHaveCount(0);
			await expect(
				student2Page.getByTestId("pending-feedback-card"),
			).toBeVisible();

			// Kiểm Results KPI sau đợt 2 & chụp POT Admin Results
			await adminPage.goto(`${ADMIN_BASE_URL}/feedback/${formId}?tab=results`);
			await expect(adminPage.getByTestId("feedback-kpi-sent")).toContainText(
				"3",
			);
			await expect(
				adminPage.getByTestId("feedback-kpi-responded"),
			).toContainText("2");
			await expect(
				adminPage.getByTestId("feedback-kpi-responded"),
			).not.toContainText("bỏ qua");
			await expect(adminPage.getByTestId("feedback-kpi-pending")).toContainText(
				"1",
			);
			await expect(adminPage.getByTestId("feedback-kpi-rate")).toContainText(
				"66,7%",
			);
			await expect(resultsPanel).toContainText("4,5");

			await captureViewportMatrix(adminPage, "student-feedback-admin-results", {
				fullPage: true,
			});

			// Manual Trigger Cá nhân cho student1 + Suppress trên /student/placement-test + Thu hồi phần đang chờ
			await adminPage
				.getByRole("tab", { name: /Gửi thủ công & Lịch sử/ })
				.click();
			await adminPage.getByTestId("feedback-triggers-open-manual-btn").click();
			await adminPage.getByTestId("manual-trigger-tab-student").click();
			await adminPage
				.getByTestId(`manual-trigger-student-item-${s1.id}`)
				.click();
			await expect(
				adminPage.getByTestId("manual-trigger-summary"),
			).toContainText("1 học viên");
			await adminPage
				.getByPlaceholder("Ví dụ: Xin góp ý sau buổi ôn tập Speaking…")
				.fill("Đợt cá nhân sẽ thu hồi");
			await adminPage.getByTestId("manual-trigger-submit-btn").click();
			await expect(adminPage.getByTestId("manual-trigger-modal")).toHaveCount(
				0,
			);

			// ---- LUỒNG 4B: Suppress popup trên route cấm (/student/placement-test) ----
			await student1Page.goto(`${STUDENT_BASE_URL}/placement-test`);
			await expect(student1Page).toHaveURL(/\/student\/placement-test/, {
				timeout: 15_000,
			});
			await expect(
				student1Page.getByRole("link", { name: /Về trang chủ/ }),
			).toBeVisible({ timeout: 15_000 });
			await student1Page.waitForTimeout(400);
			await expect(s1Modal).toHaveCount(0);

			// Quay về /student/ -> popup hiện lại ngay
			const pendingHomePromise = student1Page.waitForResponse(
				(r) =>
					r.url().includes("/api/student/feedback/pending") &&
					r.request().method() === "GET" &&
					r.status() === 200,
			);
			await student1Page.goto(`${STUDENT_BASE_URL}/`);
			await pendingHomePromise;
			await expect(s1Modal).toBeVisible({ timeout: 15_000 });

			// Admin bấm "Thu hồi phần đang chờ" cho đợt cá nhân -> student1 reload không còn popup
			const batchRow = adminPage
				.locator('[data-testid^="feedback-trigger-batch-row-"]')
				.filter({ hasText: "Đợt cá nhân sẽ thu hồi" })
				.first();
			await expect(batchRow).toBeVisible();
			await batchRow
				.locator('[data-testid^="feedback-trigger-batch-cancel-"]')
				.click();
			await adminPage.getByRole("button", { name: "Xác nhận thu hồi" }).click();
			await expect(
				adminPage.getByText("Đã thu hồi 1 lượt khảo sát đang chờ nộp."),
			).toBeVisible();

			await reloadStudentAndAwaitPending(student1Page);
			await student1Page.waitForTimeout(300);
			await expect(s1Modal).toHaveCount(0);

			// Admin về /platform/feedback kiểm tra danh sách & chụp POT Admin List (3 viewport Light/Dark)
			await adminPage.goto(`${ADMIN_BASE_URL}/feedback`);
			await expect(adminPage.getByText(formTitle).first()).toBeVisible();
			await captureViewportMatrix(adminPage, "student-feedback-admin-list", {
				fullPage: true,
			});

			// ---- LUỒNG 4A: RBAC BR-FB-01 phía Teacher ----
			const rbacRes = await teacherPage.request.get(
				`${API_ORIGIN}/api/admin/feedback/forms`,
				{ headers: { Origin: LMS_ORIGIN } },
			);
			expect(rbacRes.status()).toBe(403);
			expect((await rbacRes.json()) as { code?: string }).toMatchObject({
				code: "ACCOUNT_NOT_ADMIN",
			});

			await teacherPage.goto(`${TEACHER_BASE_URL}/dashboard`);
			await expect(
				teacherPage
					.getByRole("heading", { name: /Việc cần làm hôm nay|Tổng quan/i })
					.first(),
			).toBeVisible({ timeout: 15_000 });
			await expect(
				teacherPage.locator('a[href*="/platform/feedback"]'),
			).toHaveCount(0);
			await expect(teacherPage.getByText("Khảo sát học viên")).toHaveCount(0);
		} finally {
			await Promise.allSettled([
				adminCtx?.close(),
				teacherCtx?.close(),
				student1Ctx?.close(),
				student2Ctx?.close(),
			]);
		}
	});
});
