/**
 * QC #121 regression — "tạo lớp có lịch không sinh buổi".
 *
 * A class created with a structured schedule and NO students must show its
 * projected sessions: chronologically on the "Buổi học & luyện tập" tab and ONLY in the
 * weeks that contain them on /schedule, with zero write targets; the first
 * enrollment (in-page, no reload) flips the projection to real generated
 * rows with identical dates.
 *
 * Fixture uses a FIXED far-future Monday (2027-01-04): the add-class modal
 * enforces strictly-future start dates, so a fixed-date QC repro must be
 * API-seeded (helpers-dated-class), and every pinned week derives from the
 * constant — 12 weekly Mondays, 04/01 … 22/03/2027.
 */
import { expect, test } from "@playwright/test";
import { gotoWeek, seedStudent, signUpViaApi } from "./helpers";
import { seedDatedClass } from "./helpers-dated-class";

const START = "2027-01-04"; // Monday
const LAST = "2027-03-22"; // START + 11 weeks (12th session)
const WEEK_BEFORE = "2026-12-28";
const WEEK_AFTER = "2027-03-29";

test("lớp có lịch chưa có học viên → buổi dự kiến đúng tuần, không CTA, enroll thay buổi thật", async ({
	page,
}) => {
	const CLASS_NAME = `E2E Projected ${Date.now()}`;
	const STUDENT_NAME = "Trần Dự Kiến E2E";

	const teacherEmail = await signUpViaApi(page);
	await seedDatedClass(page, {
		name: CLASS_NAME,
		schedule: { days: [0], start: "19:00", end: "20:30" },
		startDate: START,
		sessionsTotal: 12,
	});
	await page.reload();
	await page.getByText("Lớp học", { exact: true }).first().click();
	await expect(page).toHaveURL(/\/classes$/);
	await page.getByText(CLASS_NAME).click();

	// Buổi học & luyện tập tab: all 12 projected sessions, chronological, muted badges.
	const sessionsTab = page.getByRole("tab", {
		name: "Buổi học & luyện tập",
		exact: true,
	});
	await sessionsTab.click();
	await sessionsTab.focus();
	await expect(sessionsTab).toBeFocused();
	await expect(page.getByText("Từ 04/01/2027", { exact: true })).toBeVisible();
	await expect(page.getByText("Từ 2027-01-04")).toHaveCount(0);
	for (const vp of [
		{ width: 1440, height: 900 },
		{ width: 768, height: 1024 },
		{ width: 375, height: 812 },
	]) {
		await page.setViewportSize(vp);
		await expect(sessionsTab).toBeVisible();
		await expect(
			page.getByText("Từ 04/01/2027", { exact: true }),
		).toBeVisible();
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth >
				document.documentElement.clientWidth,
		);
		expect(overflow, `Overflow at ${vp.width}x${vp.height}`).toBe(false);
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	// Danh sách dài chỉ mở sẵn vài buổi sắp tới; mở hết để kiểm đủ khóa.
	await page.getByTestId("session-group-toggle-upcoming").click();
	await expect(page.locator("[data-testid='session-row']")).toHaveCount(12);
	const firstRow = page.locator("[data-testid='session-row']").first();
	await expect(firstRow).toContainText("04/01");
	await expect(
		page.locator("[data-testid='session-row']").last(),
	).toContainText("22/03");
	await expect(page.getByTestId("session-detail")).toContainText("Dự kiến");
	await expect(page.getByRole("button", { name: "Điểm danh" })).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "Dời, sửa hoặc hủy buổi" }),
	).toHaveCount(0);

	// /schedule: the session exists ONLY in the weeks that contain it.
	await gotoWeek(page, WEEK_BEFORE);
	await expect(
		page.locator("div.lesson-block", { hasText: CLASS_NAME }),
	).toHaveCount(0);
	await gotoWeek(page, START);
	const block = page.locator("div.lesson-block", { hasText: CLASS_NAME });
	await expect(block).toHaveCount(1);
	await expect(block).toContainText("19:00");
	await expect(block).toContainText("chưa có học viên");
	// Projection is display-only: not a button, click opens no LessonModal.
	await expect(
		page.locator("button.lesson-block", { hasText: CLASS_NAME }),
	).toHaveCount(0);
	await block.click();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	// Continuation weeks + course tail.
	await gotoWeek(page, "2027-01-11");
	await expect(
		page.locator("div.lesson-block", { hasText: CLASS_NAME }),
	).toHaveCount(1);
	await gotoWeek(page, LAST);
	await expect(
		page.locator("div.lesson-block", { hasText: CLASS_NAME }),
	).toHaveCount(1);
	await gotoWeek(page, WEEK_AFTER);
	await expect(
		page.locator("div.lesson-block", { hasText: CLASS_NAME }),
	).toHaveCount(0);

	// First enrollment creates an 'invited' student.
	// Invariant (D2 / red-team #7): while all enrollments are invited,
	// projection "Dự kiến" REMAINS (does NOT flip to real lessons yet).
	await page.getByText("Lớp học", { exact: true }).first().click();
	await page.getByText(CLASS_NAME).click();
	await seedStudent({ teacherEmail, name: STUDENT_NAME });
	await page.reload();
	await page.getByRole("tab", { name: "Học viên", exact: true }).click();
	await page.getByRole("button", { name: "+ Thêm học viên vào lớp" }).click();
	const enrollDialog = page.getByRole("dialog");
	await enrollDialog.getByRole("option", { name: STUDENT_NAME }).click();
	await enrollDialog.getByRole("button", { name: "Lưu", exact: true }).click();
	await expect(enrollDialog).toBeHidden();
	await expect(
		page.locator("tbody tr", { hasText: STUDENT_NAME }),
	).toBeVisible();
	await expect(page.getByText("Đã mời")).toBeVisible();

	// Projection still shows "Dự kiến" because enrollment is invited
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	// Danh sách dài chỉ mở sẵn vài buổi sắp tới; mở hết để kiểm đủ khóa.
	await page.getByTestId("session-group-toggle-upcoming").click();
	await expect(page.locator("[data-testid='session-row']")).toHaveCount(12);
	await expect(page.getByTestId("session-detail")).toContainText("Dự kiến");

	// Now activate the student via "Kích hoạt" on the roster tab
	await page.getByRole("tab", { name: "Học viên", exact: true }).click();
	await page.getByRole("button", { name: "Kích hoạt" }).click();
	const confirmModal = page
		.getByRole("dialog")
		.filter({ hasText: "Kích hoạt học viên?" });
	await expect(confirmModal).toBeVisible();
	await confirmModal.getByRole("button", { name: "Kích hoạt" }).click();
	await expect(confirmModal).toBeHidden();
	await expect(page.getByText("Đang học")).toBeVisible();

	// Now projection flips to real rows: same dates, no "Dự kiến", real targets.
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	// Danh sách dài chỉ mở sẵn vài buổi sắp tới; mở hết để kiểm đủ khóa.
	await page.getByTestId("session-group-toggle-upcoming").click();
	await expect(page.locator("[data-testid='session-row']")).toHaveCount(12);
	await expect(page.getByText("Dự kiến", { exact: true })).toHaveCount(0);
	await expect(
		page.locator("[data-testid='session-row']").first(),
	).toContainText("04/01");
	await expect(
		page.getByRole("button", { name: "Dời, sửa hoặc hủy buổi" }),
	).toBeVisible();
});
