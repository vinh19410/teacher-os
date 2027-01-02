import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import {
	dismissPlacementPromptWhenBlocking,
	expectNoHorizontalOverflow,
	orgIdForTeacherEmail,
	seedStudent,
	seedUserViaE2e,
	signUpViaApi,
} from "./helpers";
import { LMS_ORIGIN, STUDENT_BASE_URL } from "./origins";

const PASSWORD = "password-8chars";
const REPORT_DIR = resolve(process.cwd(), "../../plans/reports");

async function seedInbox(orgId: string, studentId: string, count: number) {
	const db = createClient({
		url: `file:${fileURLToPath(new URL("../local.db", import.meta.url))}`,
	});
	try {
		await db.execute("PRAGMA busy_timeout = 5000;");
		const now = Date.now();
		for (let i = 0; i < count; i++) {
			const createdAt = now - i * 3_600_000;
			await db.execute({
				sql: `INSERT INTO notification_record
						(id, org_id, student_id, event_type, event_group, idempotency_key, title, body, link_path, channels, status, sent_at, created_at)
					VALUES (?, ?, ?, 'grade_returned', 'grade', ?, ?, ?, '/classes', 'in_app', 'sent', ?, ?)`,
				args: [
					crypto.randomUUID(),
					orgId,
					studentId,
					`box-${studentId}-${i}`,
					`Bài kiểm tra số ${count - i} đã được chấm`,
					"Giáo viên đã trả điểm bài kiểm tra IELTS Reading giữa kỳ. Mở lớp để xem nhận xét.",
					createdAt,
					createdAt,
				],
			});
		}
	} finally {
		db.close();
	}
}

async function signInStudent(page: Page, email: string) {
	await page.goto(`${LMS_ORIGIN}/login`);
	await page.locator("#tab-signin").click();
	await page.locator("#signin-email").fill(email);
	await page.locator("#signin-password").fill(PASSWORD);
	await page.locator("#panel-signin button[type='submit']").click();
	await expect(page).toHaveURL(new RegExp(`^${STUDENT_BASE_URL}/?$`), {
		timeout: 30_000,
	});
}

test("the student notification box stays on screen at every width", async ({
	page,
	browser,
}) => {
	const teacherContext = await browser.newContext();
	const email = `notif.box.${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.local`;
	try {
		const teacherEmail = await signUpViaApi(await teacherContext.newPage());
		const student = await seedStudent({
			teacherEmail,
			name: "Nguyễn Minh Anh",
			email,
			onboarded: true,
			placementPromptDismissed: true,
		});
		await seedInbox(await orgIdForTeacherEmail(teacherEmail), student.id, 12);
		await seedUserViaE2e(page.request, {
			email,
			password: PASSWORD,
			name: student.name,
			role: "student",
		});
	} finally {
		await teacherContext.close();
	}

	await dismissPlacementPromptWhenBlocking(page);
	await signInStudent(page, email);

	const bell = page.getByRole("button", { name: /^Thông báo/ });
	const box = page.getByRole("dialog", { name: "Danh sách thông báo" });

	for (const vp of [
		{ width: 320, height: 568 },
		{ width: 360, height: 740 },
		{ width: 375, height: 812 },
		// Điện thoại xoay ngang: hộp phải thấp đi theo màn hình.
		{ width: 568, height: 320 },
		{ width: 812, height: 375 },
		{ width: 768, height: 1024 },
		{ width: 1440, height: 900 },
	]) {
		const label = `${vp.width}×${vp.height}`;
		await page.setViewportSize(vp);
		await page.evaluate(() => window.scrollTo(0, 0));
		await bell.click();
		await expect(box.getByTestId("inbox-item")).toHaveCount(12);

		const rect = await box.boundingBox();
		const bellRect = await bell.boundingBox();
		if (!rect || !bellRect) throw new Error(`${label}: box or bell not shown`);
		expect.soft(rect.x, `${label}: left gap`).toBeGreaterThanOrEqual(8);
		expect
			.soft(vp.width - (rect.x + rect.width), `${label}: right gap`)
			.toBeGreaterThanOrEqual(8);
		expect
			.soft(rect.y, `${label}: below the bell`)
			.toBeGreaterThanOrEqual(bellRect.y + bellRect.height);
		expect
			.soft(vp.height - (rect.y + rect.height), `${label}: bottom gap`)
			.toBeGreaterThanOrEqual(8);
		await expectNoHorizontalOverflow(page, label);

		if (vp.width >= 640) {
			expect(rect.width, `${label}: width`).toBeCloseTo(320, 0);
			expect(
				rect.x + rect.width,
				`${label}: lines up with the bell`,
			).toBeCloseTo(bellRect.x + bellRect.width, 0);
		}

		// Danh sách dài cuộn bên trong hộp, tới được mục cuối.
		await box.hover();
		await page.mouse.wheel(0, 5_000);
		await expect(box.getByTestId("inbox-item").last()).toBeInViewport();
		expect(await box.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);

		await page.mouse.click(4, vp.height - 4);
		await expect(box, `${label}: closes on outside click`).toBeHidden();
	}

	if (process.env.E2E_CAPTURE_POT !== "1") return;
	for (const vp of [
		{ width: 1440, height: 900 },
		{ width: 768, height: 1024 },
		{ width: 375, height: 812 },
		{ width: 320, height: 568 },
	]) {
		await page.setViewportSize(vp);
		await page.evaluate(() => window.scrollTo(0, 0));
		await bell.click();
		await expect(box).toBeVisible();
		for (const theme of ["light", "dark"] as const) {
			await page.evaluate((dark) => {
				document.documentElement.classList.toggle("dark", dark);
				document.documentElement.style.colorScheme = dark ? "dark" : "light";
			}, theme === "dark");
			await page.screenshot({
				path: resolve(
					REPORT_DIR,
					`1457-notification-box-${vp.width}-${theme}.png`,
				),
				animations: "disabled",
			});
		}
		await page.keyboard.press("Escape");
		await expect(box).toBeHidden();
	}
});
