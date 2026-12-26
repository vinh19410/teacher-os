/** Trang chi tiết lớp theo kiểu danh sách buổi + khung chi tiết: mọi thao tác
 * chỉ tác động lên buổi đang chọn, dùng được bằng bàn phím và trên điện thoại. */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
	addDaysISO,
	expectNoHorizontalOverflow,
	signUpViaApi,
	vietnamTodayISO,
} from "./helpers";
import { seedDatedClass } from "./helpers-dated-class";
import { API_ORIGIN, WEB_ORIGIN } from "./origins";

const SHOT_DIR = process.env.POT_SCREENSHOT_DIR;

async function shoot(page: Page, name: string) {
	if (!SHOT_DIR) return;
	mkdirSync(SHOT_DIR, { recursive: true });
	await page.screenshot({
		path: resolve(SHOT_DIR, `${name}.png`),
		fullPage: true,
		animations: "disabled",
	});
}

const dayMonth = (iso: string) => `${iso.slice(8)}/${iso.slice(5, 7)}`;

test("chọn buổi, giao bài đúng buổi và quay lại danh sách trên điện thoại", async ({
	page,
}) => {
	const post = async (path: string, data: unknown) => {
		const res = await page.request.post(`${API_ORIGIN}${path}`, {
			data,
			headers: { Origin: WEB_ORIGIN, "Content-Type": "application/json" },
		});
		expect(res.ok(), `${path}: ${res.status()}`).toBe(true);
		return (await res.json()) as { id: string };
	};
	const teacherEmail = await signUpViaApi(page);
	const lastWeek = addDaysISO(vietnamTodayISO(), -7);
	const nextWeek = addDaysISO(vietnamTodayISO(), 7);
	const classId = await seedDatedClass(page, {
		name: "Lớp thử bố cục buổi học",
		startDate: lastWeek,
		sessionsTotal: 9,
		students: {
			teacherEmail,
			names: ["An", "Bình", "Chi", "Dũng", "Em"].map((n) => `Học viên ${n}`),
		},
	});
	await post("/api/assignments/prompts", {
		skill: "writing",
		part: "task2",
		type: "opinion",
		title: "Bài viết gắn buổi",
		band: "7.0",
		source: "",
		prompt: "<p>Discuss the impact of technology on education.</p>",
		passage: "",
		intro: "",
		questions: [],
		transcript: "",
		cueTopic: "",
		cuePoints: "",
		audioName: "",
		imageUrl: "",
		optionBank: [],
		note: "",
		status: "ready",
	});

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto(`/teacher/classes/${classId}`);
	const detail = page.getByTestId("session-detail");
	const title = detail.getByRole("heading", { level: 2 });
	await expect(title).toContainText(dayMonth(vietnamTodayISO()));

	// Việc cần làm dẫn thẳng tới buổi bị bỏ sót điểm danh.
	await page
		.getByTestId("class-todo-strip")
		.getByRole("button", { name: `Điểm danh buổi ${dayMonth(lastWeek)}` })
		.click();
	await expect(title).toContainText(dayMonth(lastWeek));
	await shoot(page, "sessions-1440-light");

	// Chọn buổi bằng bàn phím rồi giao bài: hộp thoại gắn sẵn đúng buổi đó.
	await page.getByTestId(`session-select-${nextWeek}`).focus();
	await page.keyboard.press("Enter");
	await expect(title).toContainText(dayMonth(nextWeek));
	await detail.getByRole("button", { name: /Giao bài cho buổi này/ }).click();
	const assignDialog = page.getByRole("dialog", { name: /Giao bài tập/ });
	await expect(
		assignDialog.getByLabel("Gắn với buổi học (không bắt buộc)"),
	).toHaveValue(nextWeek);
	const [dueYear, dueMonth, dueDay] = addDaysISO(nextWeek, 1).split("-");
	await expect(assignDialog.locator("#assignment-due-input")).toHaveValue(
		`${dueDay}/${dueMonth}/${dueYear}`,
	);
	await expect(assignDialog.locator("#assignment-due-time-input")).toHaveValue(
		"23:59",
	);
	await assignDialog.getByRole("button", { name: /Bài viết gắn buổi/ }).click();
	await assignDialog
		.getByRole("button", { name: "Giao bài tập", exact: true })
		.click();
	await expect(assignDialog).toBeHidden();
	const item = detail.getByRole("article", { name: "Bài viết gắn buổi" });
	await expect(item).toContainText("0/5 đã nộp");
	await expect(item.locator(".sub-row")).toHaveCount(0);
	await item.getByRole("button", { name: "Xem tất cả 5 học viên" }).click();
	await expect(item.locator(".sub-row")).toHaveCount(5);

	// Đóng hộp thoại mở từ menu thì focus về đúng nút menu.
	const menu = item.getByRole("button", { name: /^Thao tác khác với bài/ });
	await menu.focus();
	await page.keyboard.press("Enter");
	await page.getByRole("menuitem", { name: "Đổi hạn nộp" }).press("Enter");
	const deadlineDialog = page.getByRole("dialog", {
		name: "Đổi hạn nộp bài tập",
	});
	await expect(deadlineDialog).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(deadlineDialog).toBeHidden();
	await expect(menu).toBeFocused();
	await shoot(page, "session-assignment-1440-light");

	// "Tất cả bài giao" và chi tiết buổi dẫn qua lại được, URL mở lại đúng chỗ.
	await page.getByRole("button", { name: /^Tất cả bài giao/ }).click();
	await expect(page).toHaveURL(/tab=assignments/);
	await page.reload();
	await expect(page.locator("#assigned-list")).toBeVisible();
	await shoot(page, "assignments-1440-light");
	await page.getByRole("button", { name: /^Mở buổi/ }).click();
	await expect(title).toContainText(dayMonth(nextWeek));

	// Dưới lg: danh sách và chi tiết thay chỗ nhau, focus đi theo.
	for (const [width, height] of [
		[768, 1024],
		[375, 812],
		[320, 812],
	] as const) {
		await page.setViewportSize({ width, height });
		await expect(detail).toBeVisible();
		await expect(page.getByTestId("session-row").first()).toBeHidden();
		await expectNoHorizontalOverflow(page, `chi tiết ${width}`);
		await shoot(page, `detail-${width}-light`);
		await detail.getByRole("button", { name: "Danh sách buổi" }).click();
		await expect(detail).toBeHidden();
		const selectedRow = page.getByTestId(`session-select-${nextWeek}`);
		await expect(selectedRow).toBeFocused();
		await expectNoHorizontalOverflow(page, `danh sách ${width}`);
		await selectedRow.press("Enter");
		await expect(detail).toBeVisible();
		expect(
			await detail.evaluate((el) => el.contains(document.activeElement)),
		).toBe(true);
	}
	await page.evaluate(() => document.documentElement.classList.add("dark"));
	await page.setViewportSize({ width: 375, height: 812 });
	await shoot(page, "detail-375-dark");
	await page.setViewportSize({ width: 1440, height: 900 });
	await shoot(page, "detail-1440-dark");
});
