import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import {
	addDaysISO,
	orgIdForTeacherEmail,
	signUpViaApi,
	vietnamTodayISO,
	vnWeekdayMon0,
} from "./helpers";
import { TEACHER_BASE_URL, WEB_ORIGIN } from "./origins";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const LOCAL_DB_PATH = fileURLToPath(
	new URL("../local.db", import.meta.url).href,
);
const RAW_POT_DIR = process.env.CAPTURE_POT_DIR?.trim() ?? "";
const CAPTURE_POT_DIR = RAW_POT_DIR
	? isAbsolute(RAW_POT_DIR)
		? RAW_POT_DIR
		: resolve(REPO_ROOT, RAW_POT_DIR)
	: "";

const PASSWORD = "password-8chars";

async function openDb(): Promise<Client> {
	const client = createClient({
		url: `file:${LOCAL_DB_PATH}`,
	});
	await client.execute("PRAGMA busy_timeout = 5000;");
	return client;
}

async function assertNoOverflow(
	page: Page,
	width: number,
	height: number,
): Promise<void> {
	await page.setViewportSize({ width, height });
	const report = await page.evaluate(() => {
		const vw = window.innerWidth;
		const sw = document.documentElement.scrollWidth;
		if (sw <= vw + 1) return null;
		const offenders: string[] = [];
		for (const el of document.querySelectorAll("*")) {
			const rect = el.getBoundingClientRect();
			if (rect.right > vw + 1) {
				const tag = el.tagName.toLowerCase();
				const tid = el.getAttribute("data-testid") ?? "";
				const cls =
					typeof el.className === "string"
						? el.className.split(/\s+/).slice(0, 4).join(".")
						: "";
				offenders.push(
					`${tag}${tid ? `[${tid}]` : ""}${cls ? `.${cls}` : ""}:right=${Math.round(rect.right)}`,
				);
				if (offenders.length >= 12) break;
			}
		}
		return { vw, sw, offenders };
	});
	expect(
		report,
		`horizontal overflow at ${width}x${height}: ${JSON.stringify(report)}`,
	).toBeNull();
}

async function capturePot(page: Page, filename: string): Promise<void> {
	if (!CAPTURE_POT_DIR) return;
	mkdirSync(CAPTURE_POT_DIR, { recursive: true });
	await page.screenshot({
		path: resolve(CAPTURE_POT_DIR, filename),
		animations: "disabled",
	});
}

async function waitForToastsToClear(page: Page): Promise<void> {
	await page
		.locator("[data-sonner-toast]")
		.waitFor({ state: "detached", timeout: 6_000 })
		.catch(() => {});
}

test.describe("message template bank & contextual composers", () => {
	test("manages /templates CRUD/filters/reset, checks 3 viewports light/dark, and auto-fills 3 contextual composers", async ({
		browser,
	}) => {
		test.setTimeout(150_000);

		const potPrefix = process.env.POT_ISSUE_PREFIX?.trim() || "templates";
		const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
		const teacherEmail = `templates.teacher.${runToken}@test.local`;
		const accountNumber = `99${String(Date.now()).slice(-6)}1234`;

		const todayISO = vietnamTodayISO();
		const upcomingDate = addDaysISO(todayISO, 3);
		const dueDate = addDaysISO(todayISO, 5);
		const topic = `Task 2 Opinion (${runToken})`;

		const classId = crypto.randomUUID();
		const studentId = crypto.randomUUID();
		const enrollmentId = crypto.randomUUID();
		const invoiceId = crypto.randomUUID();
		const payToken = `e2e-tpl-pay-${runToken}`;

		const context = await browser.newContext({
			baseURL: WEB_ORIGIN,
			permissions: ["clipboard-read", "clipboard-write"],
		});
		const page = await context.newPage();

		try {
			// 1) Sign up teacher & link bank account so tuition payment/bank vars auto-fill
			await signUpViaApi(page, {
				name: "Cô Mỹ E2E",
				email: teacherEmail,
				password: PASSWORD,
			});
			const orgId = await orgIdForTeacherEmail(teacherEmail);

			await page.goto(`${TEACHER_BASE_URL}/profile`);
			await page.getByTestId("bank-bin-select").selectOption("970422");
			await page.getByTestId("bank-account-number").fill(accountNumber);
			await page.getByTestId("bank-holder-name").fill("CO MY E2E");
			await page.getByTestId("bank-link-submit").click();
			await expect(page.getByText("Đã liên kết")).toBeVisible({
				timeout: 15_000,
			});

			// 2) Navigate to /templates via Sidebar link
			await page.getByRole("link", { name: "Mẫu tin nhắn" }).click();
			await expect(page).toHaveURL(/\/teacher\/templates/, { timeout: 15_000 });
			await expect(
				page.getByRole("heading", { name: "Mẫu tin nhắn" }),
			).toBeVisible();

			const cards = page.locator('[data-testid^="template-card-"]');
			await expect(cards).toHaveCount(9, { timeout: 15_000 });

			// 3) Category chip & debounced search URL sync
			const filterGroup = page.getByRole("group", {
				name: "Lọc theo nhóm mẫu tin nhắn",
			});
			await filterGroup.getByRole("button", { name: /Gửi học phí/ }).click();
			await expect(page).toHaveURL(/category=tuition/);
			await expect(cards).toHaveCount(3);

			await filterGroup.getByRole("button", { name: /Tất cả/ }).click();
			await expect(cards).toHaveCount(9);

			const searchInput = page.getByTestId("templates-search-input");
			await searchInput.fill("feedback");
			await expect(page).toHaveURL(/q=feedback/, { timeout: 5_000 });
			await searchInput.fill("");
			await expect(page).not.toHaveURL(/q=/, { timeout: 5_000 });
			await expect(cards).toHaveCount(9);

			// 4) Create custom template with quick variable chip -> Edit -> Duplicate -> Delete -> Reset Defaults
			await page.getByTestId("templates-create-btn").click();
			await page.getByTestId("template-editor-title").fill("Nhắc học phí E2E");
			await page
				.getByTestId("template-editor-description")
				.fill("Mẫu tạo mới trong E2E");
			await page.getByTestId("template-var-chip-student_name").click();
			const bodyField = page.getByTestId("template-editor-body");
			await bodyField.fill(
				`${await bodyField.inputValue()} vui lòng đóng {{remaining_amount}}.`,
			);
			await page.getByTestId("template-editor-submit-btn").click();
			await expect(
				page.getByRole("heading", { name: "Nhắc học phí E2E" }),
			).toBeVisible({ timeout: 10_000 });
			await expect(cards).toHaveCount(10);

			// Edit created template
			await page.getByRole("button", { name: "Sửa Nhắc học phí E2E" }).click();
			await page
				.getByTestId("template-editor-title")
				.fill("Nhắc học phí E2E Đã Sửa");
			await page.getByTestId("template-editor-submit-btn").click();
			await expect(
				page.getByRole("heading", { name: "Nhắc học phí E2E Đã Sửa" }),
			).toBeVisible({ timeout: 10_000 });

			// Duplicate custom template
			await page
				.getByRole("button", { name: "Nhân bản Nhắc học phí E2E Đã Sửa" })
				.click();
			await expect(
				page.getByRole("heading", {
					name: "Nhắc học phí E2E Đã Sửa (Bản sao)",
				}),
			).toBeVisible({ timeout: 10_000 });
			await expect(cards).toHaveCount(11);

			// Delete duplicate
			await page
				.getByRole("button", {
					name: "Xóa Nhắc học phí E2E Đã Sửa (Bản sao)",
				})
				.click();
			await page.getByTestId("template-delete-confirm-btn").click();
			await expect(cards).toHaveCount(10, { timeout: 10_000 });

			// Delete one default template, then test safe reset (missing_only) keeps custom & restores default
			const firstDeleteBtn = page
				.locator('[data-testid^="template-delete-btn-"]')
				.first();
			const firstDeleteLabel = await firstDeleteBtn.getAttribute("aria-label");
			await firstDeleteBtn.click();
			await page.getByTestId("template-delete-confirm-btn").click();
			await expect(cards).toHaveCount(9, { timeout: 10_000 });

			await page.getByTestId("templates-reset-defaults-btn").click();
			await expect(
				page.locator('input[name="reset-mode"][value="missing_only"]'),
			).toBeChecked();
			await expect(page.getByTestId("template-reset-scope")).toHaveValue("all");
			await page.getByTestId("template-reset-confirm-btn").click();
			await expect(cards).toHaveCount(10, { timeout: 10_000 });
			expect(firstDeleteLabel).toBeTruthy();
			await expect(
				page.getByRole("button", { name: firstDeleteLabel as string }),
			).toBeVisible();
			await expect(
				page.getByRole("heading", { name: "Nhắc học phí E2E Đã Sửa" }),
			).toBeVisible();

			// Clean up custom template so POT captures show the clean 9-card default bank
			await page
				.getByRole("button", { name: "Xóa Nhắc học phí E2E Đã Sửa" })
				.click();
			await page.getByTestId("template-delete-confirm-btn").click();
			await expect(cards).toHaveCount(9, { timeout: 10_000 });

			// 5) Responsive overflow & 4 Light/Dark POT captures on /templates
			await waitForToastsToClear(page);
			await assertNoOverflow(page, 1440, 900);
			await capturePot(page, `${potPrefix}-message-templates-1440-light.png`);

			const themeSwitch = page.getByRole("switch", { name: "Giao diện tối" });
			await themeSwitch.click();
			await expect(page.locator("html")).toHaveClass(/dark/);
			await capturePot(page, `${potPrefix}-message-templates-1440-dark.png`);
			await themeSwitch.click();
			await expect(page.locator("html")).not.toHaveClass(/dark/);

			await assertNoOverflow(page, 768, 1024);
			await capturePot(page, `${potPrefix}-message-templates-768-light.png`);

			await assertNoOverflow(page, 375, 812);
			await capturePot(page, `${potPrefix}-message-templates-375-light.png`);

			await page.setViewportSize({ width: 1440, height: 900 });

			// 6) Seed student + active class + upcoming session + unpaid invoice in DB for Flow 2
			const db = await openDb();
			try {
				const now = Date.now();
				const schedule = JSON.stringify({
					days: [vnWeekdayMon0(upcomingDate)],
					start: "19:00",
					end: "20:30",
				});
				const weekday = new Date(`${upcomingDate}T00:00:00Z`).getUTCDay();
				const lessonDay = weekday === 0 ? 7 : weekday;

				await db.execute({
					sql: `INSERT INTO student (id, org_id, name, phone, zalo, exam_interest, target_score, onboarding_completed_at, created_at)
						VALUES (?,?,?,?,?,?,?,?,?)`,
					args: [
						studentId,
						orgId,
						"Nguyễn Minh Anh",
						"0901234567",
						"0901234567",
						"ielts",
						"7.5",
						now,
						now,
					],
				});
				await db.execute({
					sql: `INSERT INTO class (id, org_id, name, type, mode, schedule, sessions_total, sessions_done, status, start_date, created_at)
						VALUES (?,?,?, 'ielts', 'Online', ?, 12, 0, 'active', ?, ?)`,
					args: [
						classId,
						orgId,
						`IELTS Writing ${runToken}`,
						schedule,
						upcomingDate,
						now,
					],
				});
				await db.execute({
					sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, created_at)
						VALUES (?,?,?,?, 'active', ?)`,
					args: [enrollmentId, orgId, classId, studentId, now],
				});
				await db.execute({
					sql: `INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status, attendance, topic, created_at)
						VALUES (?,?,?,?,?,?,?,?, 'upcoming', NULL, ?, ?)`,
					args: [
						crypto.randomUUID(),
						orgId,
						classId,
						enrollmentId,
						lessonDay,
						"19:00",
						90,
						upcomingDate,
						topic,
						now,
					],
				});
				const uniquePayCode = `TOS${runToken
					.replace(/[^A-Z0-9]/gi, "")
					.slice(0, 8)
					.toUpperCase()}`;
				await db.execute({
					sql: `INSERT INTO invoice (id, org_id, student_id, enrollment_id, amount, status, due, note, date, type, method, payment_code, pay_token, paid_amount, created_at)
						VALUES (?, ?, ?, ?, 2500000, 'unpaid', ?, 'Học phí khóa IELTS', '05/12', 'Học phí', 'CK', ?, ?, 0, ?)`,
					args: [
						invoiceId,
						orgId,
						studentId,
						enrollmentId,
						dueDate,
						uniquePayCode,
						payToken,
						now,
					],
				});
			} finally {
				db.close();
			}

			// 7) Contextual trigger 1: Student detail (/students/$studentId)
			await page.goto(`${TEACHER_BASE_URL}/students/${studentId}`);
			const studentTrigger = page.getByTestId("student-open-template-btn");
			await expect(studentTrigger).toBeVisible({ timeout: 15_000 });
			await studentTrigger.click();
			const studentPreview = page.getByTestId("template-composer-preview");
			await expect(studentPreview).toHaveValue(/Nguyễn Minh Anh/, {
				timeout: 10_000,
			});
			await page.keyboard.press("Escape");
			await expect(page.getByRole("dialog")).toHaveCount(0);

			// 8) Contextual trigger 2: Class session row (/classes/$classId)
			await page.goto(`${TEACHER_BASE_URL}/classes/${classId}`);
			const sessionTrigger = page.getByTestId(
				`session-template-open-${upcomingDate}`,
			);
			await expect(sessionTrigger).toBeVisible({ timeout: 15_000 });
			await sessionTrigger.click();
			const sessionPreview = page.getByTestId("template-composer-preview");
			await expect(sessionPreview).toHaveValue(
				new RegExp(topic.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
				{ timeout: 10_000 },
			);
			await expect(sessionPreview).toHaveValue(
				new RegExp(`/student/classes/${classId}/sessions/${upcomingDate}`),
			);
			await page.keyboard.press("Escape");
			await expect(page.getByRole("dialog")).toHaveCount(0);

			// 9) Contextual trigger 3: Invoice detail (/tuition/$invoiceId) + Copy + Composer POT capture
			await page.goto(`${TEACHER_BASE_URL}/tuition/${invoiceId}`);
			await expect(page.getByText("Sao chép link thanh toán")).toBeVisible({
				timeout: 15_000,
			});
			await page.getByTestId("invoice-open-template-btn").click();
			const invoicePreview = page.getByTestId("template-composer-preview");
			await expect(invoicePreview).toHaveValue(/Nguyễn Minh Anh/, {
				timeout: 10_000,
			});
			await expect(invoicePreview).toHaveValue(/2\.500\.000/);
			await expect(invoicePreview).toHaveValue(new RegExp(`/pay/${payToken}`));
			await waitForToastsToClear(page);
			await capturePot(
				page,
				`${potPrefix}-message-templates-composer-1440-light.png`,
			);

			const expectedText = await invoicePreview.inputValue();
			await page.getByTestId("template-composer-copy-btn").click();
			await expect(
				page.getByTestId("template-composer-copy-btn"),
			).toContainText("Đã sao chép");
			const clipboardText = await page.evaluate(() =>
				navigator.clipboard.readText(),
			);
			expect(clipboardText).toBe(expectedText);

			await page.keyboard.press("Escape");
			await expect(page.getByRole("dialog")).toHaveCount(0);
		} finally {
			await context.close().catch(() => {});
		}
	});
});
