/**
 * Chặng 2 (các buổi sau thi giữa kỳ) khóa khi học viên chưa đóng quá nửa học
 * phí: giáo viên tạo hóa đơn lần 1/lần 2 từ form, mở khóa tay được, và học
 * viên thấy khóa trên Hành trình học cho tới khi được mở.
 */
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
	acceptEnrollment,
	addDaysISO,
	expectNoHorizontalOverflow,
	isoInDaysFromTodayVN,
	seedStudent,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
	vietnamTodayISO,
	vnWeekdayMon0,
} from "./helpers";
import { seedDatedClass } from "./helpers-dated-class";
import {
	API_ORIGIN,
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	TEACHER_BASE_URL,
	WEB_ORIGIN,
} from "./origins";

const PASSWORD = "password-8chars";
const STUDENT_NAME = "Nguyễn Minh Anh";
const REPORTS_DIR = fileURLToPath(
	new URL("../../../plans/reports/", import.meta.url),
);
const JSON_HEADERS = { Origin: WEB_ORIGIN, "Content-Type": "application/json" };

async function runSql(sql: string, args: (string | number)[]) {
	const db = createClient({
		url: `file:${new URL("../local.db", import.meta.url).pathname}`,
	});
	try {
		await db.execute("PRAGMA busy_timeout = 5000;");
		await db.execute({ sql, args });
	} finally {
		db.close();
	}
}

/** Ảnh 3 khổ màn hình, sáng và tối; `subject` là phần phải nằm trong ảnh. */
async function shots(page: Page, name: string, subject: Locator) {
	if (process.env.CAPTURE_POT !== "1") return;
	for (const [width, height] of [
		[1440, 900],
		[768, 1024],
		[375, 812],
	] as const) {
		await page.setViewportSize({ width, height });
		await subject.scrollIntoViewIfNeeded();
		for (const theme of ["light", "dark"] as const) {
			await page.evaluate((next) => {
				document.documentElement.classList.toggle("dark", next === "dark");
			}, theme);
			await page.waitForTimeout(250);
			await page.screenshot({
				path: `${REPORTS_DIR}1442-${name}-${width}-${theme}.png`,
			});
		}
		await page.evaluate(() =>
			document.documentElement.classList.remove("dark"),
		);
	}
	await page.setViewportSize({ width: 1440, height: 900 });
}

/** Đi tới nút bằng phím Tab, kiểm tra vòng focus rồi nhấn Enter. */
async function pressWithKeyboard(page: Page, target: Locator) {
	for (let i = 0; i < 120; i += 1) {
		await page.keyboard.press("Tab");
		if (await target.evaluate((el) => el === document.activeElement)) break;
	}
	await expect(target).toBeFocused();
	expect(await target.evaluate((el) => el.matches(":focus-visible"))).toBe(
		true,
	);
	await page.keyboard.press("Enter");
}

test("sessions after the midterm stay locked until more than half the fee is paid or the teacher opens them", async ({
	page,
	context,
}) => {
	test.setTimeout(240_000);
	const stamp = Date.now();
	const beforeDate = addDaysISO(vietnamTodayISO(), 1);
	const midtermDate = addDaysISO(beforeDate, 7);
	const afterDate = addDaysISO(midtermDate, 7);
	const className = `IELTS Chặng 2 ${stamp}`;
	const studentEmail = `student.1442.${stamp}@test.local`;

	const teacherEmail = await signUpViaApi(page, { name: `Cô Lan ${stamp}` });
	const template = await page.request.post(
		`${API_ORIGIN}/api/syllabus-templates`,
		{
			data: {
				name: `Giáo trình ${stamp}`,
				type: "ielts",
				level: "Band 6.5",
				skills: ["Writing"],
				description: "",
				totalLessons: 3,
				modules: [
					{
						title: "Module 1",
						description: "",
						lessons: [
							{
								title: "Đọc biểu đồ đường",
								objectives: "",
								materials: "",
								kind: "lesson",
							},
							{
								title: "Mid-term test",
								objectives: "",
								materials: "",
								kind: "midterm",
							},
							{
								title: "Viết mở bài Task 2",
								objectives: "",
								materials: "",
								kind: "lesson",
							},
						],
					},
				],
			},
			headers: JSON_HEADERS,
		},
	);
	expect(template.status()).toBe(201);
	const classId = await seedDatedClass(page, {
		name: className,
		templateId: ((await template.json()) as { id: string }).id,
		startDate: beforeDate,
		schedule: {
			days: [vnWeekdayMon0(beforeDate)],
			start: "19:00",
			end: "20:30",
		},
		sessionsTotal: 3,
	});
	await runSql("UPDATE class SET tuition_fee = ? WHERE id = ?", [
		10_000_001,
		classId,
	]);
	const student = await seedStudent({
		teacherEmail,
		name: STUDENT_NAME,
		email: studentEmail,
		onboarded: true,
		placementPromptDismissed: true,
	});
	const enroll = await page.request.post(
		`${API_ORIGIN}/api/classes/${classId}/enroll`,
		{ data: { studentId: student.id }, headers: JSON_HEADERS },
	);
	expect(enroll.status()).toBe(201);
	await acceptEnrollment(page, ((await enroll.json()) as { id: string }).id);

	/** Tạo hóa đơn theo lần đóng từ form rồi ghi nhận đã thu. */
	const payInstallment = async (label: string, amount: string) => {
		await page.goto(`${TEACHER_BASE_URL}/tuition`);
		await page.getByTestId("create-invoice").click();
		const dialog = page.getByRole("dialog");
		await dialog.getByLabel("Học viên *").selectOption({ label: STUDENT_NAME });
		await dialog.getByLabel("Khóa học *").selectOption({ label: className });
		await dialog
			.getByLabel("Lần đóng *")
			.selectOption({ label: `Học phí ${label}` });
		await expect(
			dialog.getByLabel("Số tiền (VND)", { exact: true }),
		).toHaveValue(`${amount}đ`);
		await dialog.getByLabel("Ngày đến hạn *").fill(isoInDaysFromTodayVN(30));
		await shots(page, `invoice-${label.replace("lần ", "lan-")}`, dialog);
		await pressWithKeyboard(
			page,
			dialog.getByRole("button", { name: "Tạo hóa đơn", exact: true }),
		);
		await expect(dialog).toBeHidden();
		const row = page
			.getByTestId("tuition-invoices-section")
			.locator("tbody tr")
			.filter({ hasText: `${amount}đ` });
		await row.getByRole("button", { name: "Đã nhận" }).click();
		await expect(row.getByText("Đã thu")).toBeVisible();
	};

	await page.setViewportSize({ width: 1440, height: 900 });
	await payInstallment("lần 1", "5.000.000");

	const browser = context.browser();
	if (!browser) throw new Error("Playwright browser is unavailable");
	const studentContext = await browser.newContext();
	try {
		const studentPage = await studentContext.newPage();
		await studentPage.setViewportSize({ width: 1440, height: 900 });
		await studentPage.goto(`${LMS_ORIGIN}/login?tab=signup`);
		await studentPage.locator("#signup-name").fill(STUDENT_NAME);
		await studentPage.locator("#signup-email").fill(studentEmail);
		await studentPage.locator("#signup-password").fill(PASSWORD);
		await studentPage.locator("#signup-confirm-password").fill(PASSWORD);
		await studentPage.locator("#signup-accept-terms").check();
		await studentPage.locator("#panel-signup button[type='submit']").click();
		await expect(studentPage.getByText("Email chưa được xác thực")).toBeVisible(
			{ timeout: 15_000 },
		);
		await verifyStudentEmailFromMailLog(studentPage, studentEmail);
		await expect(studentPage).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}/?$`), {
			timeout: 30_000,
		});

		const classUrl = `${STUDENT_BASE_URL}/classes/${classId}`;
		const notice = studentPage.getByTestId("milestone-locked-notice");
		const lockedRow = studentPage
			.getByRole("listitem")
			.filter({ hasText: "Viết mở bài Task 2" });
		const expectOpen = async () => {
			await studentPage.goto(classUrl);
			await expect(lockedRow).toBeVisible();
			await expect(notice).toBeHidden();
			await expect(lockedRow).not.toContainText("Đang khóa");
		};
		const expectLocked = async () => {
			await studentPage.goto(classUrl);
			await expect(notice).toBeVisible();
			await expect(lockedRow).toContainText("Đang khóa");
		};
		const joinCode = async () => {
			const res = await studentPage.request.get(
				`${API_ORIGIN}/api/student/classes/${classId}/sessions/${afterDate}/zoom-join`,
			);
			return ((await res.json()) as { code?: string }).code;
		};

		// Buổi ngay trước giữa kỳ chưa học: buổi sau khóa nhưng chưa nhắc học phí.
		await studentPage.goto(classUrl);
		await expect(lockedRow).toContainText("Đang khóa");
		await expect(notice).toBeHidden();
		await shots(
			studentPage,
			"journey-before-notice",
			studentPage.getByText("Lộ trình chinh phục"),
		);
		// Học xong buổi đó thì nhắc.
		await runSql("UPDATE lesson SET date = ? WHERE class_id = ? AND date = ?", [
			addDaysISO(vietnamTodayISO(), -1),
			classId,
			beforeDate,
		]);

		// Mới đóng lần 1: buổi giữa kỳ vẫn mở, buổi sau đó khóa.
		await expectLocked();
		await expect(
			studentPage.getByRole("listitem").filter({ hasText: "Mid-term test" }),
		).not.toContainText("Đang khóa");
		await expectNoHorizontalOverflow(studentPage, "student journey");
		await shots(studentPage, "journey-notice", notice);
		await shots(studentPage, "journey-locked", lockedRow);
		expect(await joinCode()).toBe("MILESTONE_LOCKED");

		await studentPage.goto(`${classUrl}/sessions/${afterDate}`);
		await expect(notice).toBeVisible();
		await expect(
			studentPage.getByTestId("session-lectures-section"),
		).toBeHidden();
		await shots(studentPage, "session-locked", notice);
		await pressWithKeyboard(
			studentPage,
			notice.getByRole("link", { name: "Xem học phí" }),
		);
		await expect(studentPage).toHaveURL(/\/tuition$/);

		// Giáo viên mở tay, rồi khóa lại.
		await page.goto(`${TEACHER_BASE_URL}/classes/${classId}?tab=roster`);
		const unlock = page.getByRole("button", {
			name: `Mở chặng 2 cho ${STUDENT_NAME}`,
		});
		await expect(unlock).toBeVisible();
		await expectNoHorizontalOverflow(page, "class roster");
		await shots(page, "roster-locked", unlock);
		await pressWithKeyboard(page, unlock);
		const relock = page.getByRole("button", {
			name: `Khóa lại cho ${STUDENT_NAME}`,
		});
		await expect(relock).toBeVisible();
		await expectOpen();
		await shots(studentPage, "journey-open", lockedRow);
		expect(await joinCode()).not.toBe("MILESTONE_LOCKED");
		// Bấm xong focus vẫn ở nút đó, không nhảy sang «Xóa khỏi lớp».
		await expect(relock).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(unlock).toBeVisible();
		await expectLocked();

		// Đóng nốt lần 2: tự mở, không cần giáo viên bấm.
		await payInstallment("lần 2", "5.000.001");
		await expectOpen();
	} finally {
		await studentContext.close();
	}
});
