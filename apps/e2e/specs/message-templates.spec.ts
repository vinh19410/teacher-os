import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import {
	addDaysISO,
	mondayWeekStartISO,
	orgIdForTeacherEmail,
	signUpViaApi,
	vietnamTodayISO,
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
		const issues: string[] = [];

		const describeEl = (el: Element): string => {
			const tag = el.tagName.toLowerCase();
			const tid = el.getAttribute("data-testid") ?? "";
			const cls =
				typeof el.className === "string"
					? el.className.split(/\s+/).slice(0, 4).join(".")
					: "";
			return `${tag}${tid ? `[${tid}]` : ""}${cls ? `.${cls}` : ""}`;
		};

		const sw = document.documentElement.scrollWidth;
		if (sw > vw + 1) {
			const offenders: string[] = [];
			for (const el of document.querySelectorAll("*")) {
				const rect = el.getBoundingClientRect();
				if (rect.right > vw + 1) {
					offenders.push(`${describeEl(el)}:right=${Math.round(rect.right)}`);
					if (offenders.length >= 12) break;
				}
			}
			issues.push(`document sw=${sw} > vw=${vw} (${offenders.join(", ")})`);
		}

		const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
		if (dialog) {
			const dialogRect = dialog.getBoundingClientRect();
			if (dialogRect.right > vw + 1) {
				issues.push(`dialog right=${Math.round(dialogRect.right)} > vw=${vw}`);
			}
			if (dialog.scrollWidth > dialog.clientWidth + 1) {
				issues.push(
					`dialog scrollWidth=${dialog.scrollWidth} > clientWidth=${dialog.clientWidth}`,
				);
			}
			const overlay = dialog.parentElement;
			if (overlay && overlay.scrollWidth > overlay.clientWidth + 1) {
				issues.push(
					`overlay scrollWidth=${overlay.scrollWidth} > clientWidth=${overlay.clientWidth}`,
				);
			}
			for (const scroller of dialog.querySelectorAll<HTMLElement>(
				".overflow-y-auto, [style*='overflow-y']",
			)) {
				if (scroller.scrollWidth > scroller.clientWidth + 1) {
					issues.push(
						`dialog-scroller(${describeEl(scroller)}) scrollWidth=${scroller.scrollWidth} > clientWidth=${scroller.clientWidth}`,
					);
				}
			}
		}

		return issues.length > 0 ? { vw, sw, issues } : null;
	});
	expect(
		report,
		`horizontal overflow at ${width}x${height}: ${JSON.stringify(report)}`,
	).toBeNull();
}

async function setTheme(page: Page, mode: "light" | "dark"): Promise<void> {
	const isDark = await page.evaluate(() =>
		document.documentElement.classList.contains("dark"),
	);
	const wantDark = mode === "dark";
	if (isDark !== wantDark) {
		await page.getByRole("switch", { name: "Giao diện tối" }).click();
	}
	if (wantDark) {
		await expect(page.locator("html")).toHaveClass(/dark/);
	} else {
		await expect(page.locator("html")).not.toHaveClass(/dark/);
	}
}

async function insertWeeklyVarsInEditor(page: Page): Promise<void> {
	const bodyField = page.getByTestId("template-editor-body");
	const keys = [
		"week_schedule",
		"week_lessons",
		"week_vocabulary",
		"week_range",
	] as const;
	let expected = "";
	for (let i = 0; i < keys.length; i++) {
		const key = keys[i];
		expected += `{{${key}}}`;
		await page.getByTestId(`template-var-chip-${key}`).click();
		await expect(bodyField).toHaveValue(expected);
		await expect
			.poll(() =>
				bodyField.evaluate((el) => {
					const textarea = el as HTMLTextAreaElement;
					return {
						start: textarea.selectionStart,
						end: textarea.selectionEnd,
						len: textarea.value.length,
					};
				}),
			)
			.toEqual({
				start: expected.length,
				end: expected.length,
				len: expected.length,
			});
		await expect(bodyField).toBeFocused();
		if (i < keys.length - 1) {
			await bodyField.press("Enter");
			expected += "\n";
			await expect(bodyField).toHaveValue(expected);
		}
	}
	await expect(bodyField).toHaveValue(
		"{{week_schedule}}\n{{week_lessons}}\n{{week_vocabulary}}\n{{week_range}}",
	);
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
	await expect(page.locator("[data-sonner-toast]"))
		.toHaveCount(0, { timeout: 8_000 })
		.catch(() => {});
}

test.describe("message template bank & contextual composers", () => {
	test("manages /templates CRUD/filters/reset, checks 3 viewports light/dark, and auto-fills weekly & contextual composers", async ({
		browser,
	}) => {
		test.setTimeout(180_000);

		const potPrefix = process.env.POT_ISSUE_PREFIX?.trim() || "templates";
		const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
		const teacherEmail = `templates.teacher.${runToken}@test.local`;
		const accountNumber = `99${String(Date.now()).slice(-6)}1234`;

		const todayISO = vietnamTodayISO();
		const currentWeekMon = mondayWeekStartISO(todayISO);
		const nextWeekMon = addDaysISO(currentWeekMon, 7);
		const nextWeekWed = addDaysISO(nextWeekMon, 2);
		const dueDate = addDaysISO(todayISO, 5);
		const className = `IELTS Writing ${runToken}`;
		const topic1 = `Task 2 Opinion (${runToken})`;
		const topic2 = `Reading Matching Headings (${runToken})`;

		const classId = crypto.randomUUID();
		const studentId = crypto.randomUUID();
		const enrollmentId = crypto.randomUUID();
		const invoiceId = crypto.randomUUID();
		const classVocabGroupId = crypto.randomUUID();
		const classVocabDeckId = crypto.randomUUID();
		const externalVocabGroupId = crypto.randomUUID();
		const externalVocabDeckId = crypto.randomUUID();
		const payToken = `e2e-tpl-pay-${runToken}`;

		const expectedWeeklyText = [
			`Chào các bạn, lớp ${className} có lịch học lúc 19:00–20:30 (T2+T4) nhé ạ ⏰`,
			"",
			"🔗 Xem trước bài giảng & tài liệu tại:",
			`Lesson 1: ${WEB_ORIGIN}/student/classes/${classId}/sessions/${nextWeekMon}`,
			`Lesson 2: ${WEB_ORIGIN}/student/classes/${classId}/sessions/${nextWeekWed}`,
			`Vocabulary (WEEK 1): ${WEB_ORIGIN}/student/practice/vocabulary/groups/${classVocabGroupId}`,
			"",
			"NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ, ĐỂ CÓ THỂ SỬA ĐƯỢC NHIỀU BÀI LUYỆN TẬP HƠN EM NHÉ!!!",
		].join("\n");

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
			await expect(cards).toHaveCount(10, { timeout: 15_000 });

			// 3) Category chip & debounced search URL sync
			const filterGroup = page.getByRole("group", {
				name: "Lọc theo nhóm mẫu tin nhắn",
			});
			await filterGroup.getByRole("button", { name: /Gửi học phí/ }).click();
			await expect(page).toHaveURL(/category=tuition/);
			await expect(cards).toHaveCount(3);

			await filterGroup
				.getByRole("button", { name: /Gửi bài học daily/ })
				.click();
			await expect(page).toHaveURL(/category=daily_lesson/);
			await expect(cards).toHaveCount(4);
			await expect(
				page.getByRole("heading", {
					name: "Gửi lịch học & bài giảng cả tuần",
				}),
			).toBeVisible();

			await filterGroup.getByRole("button", { name: /Tất cả/ }).click();
			await expect(cards).toHaveCount(10);

			const searchInput = page.getByTestId("templates-search-input");
			await searchInput.fill("feedback");
			await expect(page).toHaveURL(/q=feedback/, { timeout: 5_000 });
			await searchInput.fill("");
			await expect(page).not.toHaveURL(/q=/, { timeout: 5_000 });
			await expect(cards).toHaveCount(10);

			// 4) Create custom template with quick variable chip -> Edit -> Duplicate -> Delete -> Reset Defaults
			await page.getByTestId("templates-create-btn").click();
			await page.getByTestId("template-editor-title").fill("Nhắc học phí E2E");
			await page
				.getByTestId("template-editor-description")
				.fill("Mẫu tạo mới trong E2E");
			await page.getByTestId("template-var-chip-student_name").click();
			const bodyField = page.getByTestId("template-editor-body");
			await expect(bodyField).toHaveValue("{{student_name}}");
			await bodyField.fill(
				`${await bodyField.inputValue()} vui lòng đóng {{remaining_amount}}.`,
			);
			await page.getByTestId("template-editor-submit-btn").click();
			await expect(
				page.getByRole("heading", { name: "Nhắc học phí E2E" }),
			).toBeVisible({ timeout: 10_000 });
			await expect(cards).toHaveCount(11);

			// Edit created template
			await page.getByRole("button", { name: "Sửa Nhắc học phí E2E" }).click();
			await page
				.getByTestId("template-editor-title")
				.fill("Nhắc học phí E2E Đã Sửa");
			await page.getByTestId("template-editor-submit-btn").click();
			await expect(
				page.getByRole("heading", { name: "Nhắc học phí E2E Đã Sửa" }),
			).toBeVisible({ timeout: 10_000 });
			await expect(cards).toHaveCount(11);

			// Duplicate custom template
			await page
				.getByRole("button", { name: "Nhân bản Nhắc học phí E2E Đã Sửa" })
				.click();
			await expect(
				page.getByRole("heading", {
					name: "Nhắc học phí E2E Đã Sửa (Bản sao)",
				}),
			).toBeVisible({ timeout: 10_000 });
			await expect(cards).toHaveCount(12);

			// Delete duplicate
			await page
				.getByRole("button", {
					name: "Xóa Nhắc học phí E2E Đã Sửa (Bản sao)",
				})
				.click();
			await page.getByTestId("template-delete-confirm-btn").click();
			await expect(cards).toHaveCount(11, { timeout: 10_000 });

			// Delete one default template, then test safe reset (missing_only) keeps custom & restores default
			const firstDeleteBtn = page
				.locator('[data-testid^="template-delete-btn-"]')
				.first();
			const firstDeleteLabel = await firstDeleteBtn.getAttribute("aria-label");
			await firstDeleteBtn.click();
			await page.getByTestId("template-delete-confirm-btn").click();
			await expect(cards).toHaveCount(10, { timeout: 10_000 });

			await page.getByTestId("templates-reset-defaults-btn").click();
			await expect(
				page.locator('input[name="reset-mode"][value="missing_only"]'),
			).toBeChecked();
			await expect(page.getByTestId("template-reset-scope")).toHaveValue("all");
			await page.getByTestId("template-reset-confirm-btn").click();
			await expect(cards).toHaveCount(11, { timeout: 10_000 });
			expect(firstDeleteLabel).toBeTruthy();
			await expect(
				page.getByRole("button", { name: firstDeleteLabel as string }),
			).toBeVisible();
			await expect(
				page.getByRole("heading", { name: "Nhắc học phí E2E Đã Sửa" }),
			).toBeVisible();

			// Clean up custom template so POT captures show the clean 10-card default bank
			await page
				.getByRole("button", { name: "Xóa Nhắc học phí E2E Đã Sửa" })
				.click();
			await page.getByTestId("template-delete-confirm-btn").click();
			await expect(cards).toHaveCount(10, { timeout: 10_000 });

			// 5) Responsive overflow & Light/Dark POT captures on /templates (10 cards)
			await waitForToastsToClear(page);
			await assertNoOverflow(page, 1440, 900);
			await page.evaluate(() => window.scrollTo(0, 0));
			await capturePot(page, `${potPrefix}-templates-grid-10-1440-light.png`);

			await assertNoOverflow(page, 768, 1024);
			await page.evaluate(() => window.scrollTo(0, 0));
			await capturePot(page, `${potPrefix}-templates-grid-10-768-light.png`);

			await assertNoOverflow(page, 375, 812);
			await page.evaluate(() => window.scrollTo(0, 0));
			await capturePot(page, `${potPrefix}-templates-grid-10-375-light.png`);

			await page.setViewportSize({ width: 1440, height: 900 });
			await setTheme(page, "dark");
			await assertNoOverflow(page, 1440, 900);
			await page.evaluate(() => window.scrollTo(0, 0));
			await capturePot(page, `${potPrefix}-templates-grid-10-1440-dark.png`);

			await assertNoOverflow(page, 375, 812);
			await page.evaluate(() => window.scrollTo(0, 0));
			await capturePot(page, `${potPrefix}-templates-grid-10-375-dark.png`);

			await page.setViewportSize({ width: 1440, height: 900 });
			await setTheme(page, "light");

			// 5B) Flow 1B: TemplateEditorModal daily_lesson grouped variable chips & sample preview
			await page.getByTestId("templates-create-btn").click();
			await page
				.getByTestId("template-editor-category")
				.selectOption("daily_lesson");
			await expect(page.getByTestId("template-var-group-common")).toBeVisible();
			await expect(
				page.getByTestId("template-var-group-session"),
			).toBeVisible();
			const weekGroup = page.getByTestId("template-var-group-week");
			await expect(weekGroup).toBeVisible();
			await expect(
				weekGroup.getByTestId("template-var-chip-week_schedule"),
			).toBeVisible();
			await expect(
				weekGroup.getByTestId("template-var-chip-week_lessons"),
			).toBeVisible();
			await expect(
				weekGroup.getByTestId("template-var-chip-week_vocabulary"),
			).toBeVisible();
			await expect(
				weekGroup.getByTestId("template-var-chip-week_range"),
			).toBeVisible();

			await insertWeeklyVarsInEditor(page);
			const editorSamplePreview = page.getByTestId(
				"template-editor-sample-preview",
			);
			await expect(editorSamplePreview).toContainText("19:00–20:30 (T2+T4)");
			await expect(editorSamplePreview).toContainText("Lesson 20:");
			await expect(editorSamplePreview).toContainText("Vocabulary (WEEK 7):");
			await expect(editorSamplePreview).toContainText("21–27/12");

			await assertNoOverflow(page, 1440, 900);
			await waitForToastsToClear(page);
			await capturePot(page, `${potPrefix}-editor-daily-vars-1440-light.png`);
			await editorSamplePreview.scrollIntoViewIfNeeded();
			await expect(editorSamplePreview).toBeVisible();
			await capturePot(
				page,
				`${potPrefix}-editor-sample-preview-1440-light.png`,
			);
			await page
				.getByTestId("template-editor-category")
				.scrollIntoViewIfNeeded();
			await assertNoOverflow(page, 375, 812);
			await capturePot(page, `${potPrefix}-editor-daily-vars-375-light.png`);
			await assertNoOverflow(page, 320, 812);

			// Close modal before toggling theme (overlay covers topbar)
			await page.keyboard.press("Escape");
			await expect(page.getByRole("dialog")).toHaveCount(0);
			await page.setViewportSize({ width: 1440, height: 900 });
			await setTheme(page, "dark");

			await page.getByTestId("templates-create-btn").click();
			await page
				.getByTestId("template-editor-category")
				.selectOption("daily_lesson");
			await insertWeeklyVarsInEditor(page);
			await expect(
				page.getByTestId("template-editor-sample-preview"),
			).toContainText("Vocabulary (WEEK 7):");

			await assertNoOverflow(page, 1440, 900);
			await capturePot(page, `${potPrefix}-editor-daily-vars-1440-dark.png`);
			await assertNoOverflow(page, 375, 812);
			await capturePot(page, `${potPrefix}-editor-daily-vars-375-dark.png`);
			await assertNoOverflow(page, 320, 812);

			await page.keyboard.press("Escape");
			await expect(page.getByRole("dialog")).toHaveCount(0);
			await page.setViewportSize({ width: 1440, height: 900 });
			await setTheme(page, "light");

			// 6) Seed student + active class + 2 sessions in next ISO week (Mon & Wed) + class & external vocab + unpaid invoice
			const db = await openDb();
			try {
				const now = Date.now();
				const schedule = JSON.stringify({
					days: [0, 2],
					start: "19:00",
					end: "20:30",
				});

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
					args: [classId, orgId, className, schedule, nextWeekMon, now],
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
						1,
						"19:00",
						90,
						nextWeekMon,
						topic1,
						now,
					],
				});
				await db.execute({
					sql: `INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status, attendance, topic, created_at)
						VALUES (?,?,?,?,?,?,?,?, 'upcoming', NULL, ?, ?)`,
					args: [
						crypto.randomUUID(),
						orgId,
						classId,
						enrollmentId,
						3,
						"19:00",
						90,
						nextWeekWed,
						topic2,
						now,
					],
				});
				await db.execute({
					sql: `INSERT INTO vocab_group (id, org_id, name, normalized_name, created_at, updated_at)
						VALUES (?, ?, 'WEEK 1', 'week 1', ?, ?)`,
					args: [classVocabGroupId, orgId, now, now],
				});
				await db.execute({
					sql: `INSERT INTO vocab_deck (id, org_id, class_id, group_id, title, lesson_number, lang, created_at, updated_at)
						VALUES (?, ?, ?, ?, 'Lesson 1: Reading Vocabulary', 1, 'en', ?, ?)`,
					args: [classVocabDeckId, orgId, classId, classVocabGroupId, now, now],
				});
				await db.execute({
					sql: `INSERT INTO vocab_group (id, org_id, name, normalized_name, created_at, updated_at)
						VALUES (?, ?, 'IELTS General Org', 'ielts general org', ?, ?)`,
					args: [externalVocabGroupId, orgId, now, now],
				});
				await db.execute({
					sql: `INSERT INTO vocab_deck (id, org_id, class_id, group_id, title, lesson_number, lang, created_at, updated_at)
						VALUES (?, ?, NULL, ?, 'General Academic Words', NULL, 'en', ?, ?)`,
					args: [externalVocabDeckId, orgId, externalVocabGroupId, now, now],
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

			// 7) Contextual trigger: Student detail (/students/$studentId) — zero regression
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

			// 8) Weekly Entry Point 1: class-weekly-template-open-btn on /classes/$classId
			await page.goto(`${TEACHER_BASE_URL}/classes/${classId}`);
			const weeklyBtn = page.getByTestId("class-weekly-template-open-btn");
			await expect(weeklyBtn).toBeVisible({ timeout: 15_000 });
			await weeklyBtn.scrollIntoViewIfNeeded();
			await waitForToastsToClear(page);

			await assertNoOverflow(page, 1440, 900);
			await weeklyBtn.scrollIntoViewIfNeeded();
			await capturePot(page, `${potPrefix}-sessions-btn-1440-light.png`);

			await assertNoOverflow(page, 768, 1024);
			await weeklyBtn.scrollIntoViewIfNeeded();
			await capturePot(page, `${potPrefix}-sessions-btn-768-light.png`);

			await assertNoOverflow(page, 375, 812);
			await weeklyBtn.scrollIntoViewIfNeeded();
			await capturePot(page, `${potPrefix}-sessions-btn-375-light.png`);

			await page.setViewportSize({ width: 1440, height: 900 });
			await setTheme(page, "dark");
			await assertNoOverflow(page, 1440, 900);
			await weeklyBtn.scrollIntoViewIfNeeded();
			await capturePot(page, `${potPrefix}-sessions-btn-1440-dark.png`);

			await assertNoOverflow(page, 375, 812);
			await weeklyBtn.scrollIntoViewIfNeeded();
			await capturePot(page, `${potPrefix}-sessions-btn-375-dark.png`);

			await page.setViewportSize({ width: 1440, height: 900 });
			await setTheme(page, "light");

			await weeklyBtn.click();
			const selectedTemplateBtn = page.locator(
				'[data-testid^="composer-template-item-"][aria-pressed="true"]',
			);
			await expect(selectedTemplateBtn).toContainText(
				"Gửi lịch học & bài giảng cả tuần",
				{ timeout: 10_000 },
			);
			await expect(page.getByTestId("composer-student-select")).toHaveValue("");
			await expect(page.getByTestId("composer-class-select")).toHaveValue(
				classId,
			);
			await expect(page.getByTestId("composer-class-select")).toBeDisabled();
			await expect(page.getByTestId("composer-week-select")).toBeEnabled();
			await expect(page.getByTestId("composer-week-select")).toHaveValue(
				nextWeekMon,
			);
			await expect(
				page.getByTestId("composer-week-schedule-hint"),
			).toContainText("19:00–20:30 (T2+T4)");
			await expect(
				page.getByTestId("composer-vocab-group-select"),
			).toBeEnabled();
			await expect(page.getByTestId("composer-vocab-group-select")).toHaveValue(
				"auto",
			);
			await expect(
				page.getByTestId("composer-vocab-auto-status"),
			).toContainText("Tự động chọn: WEEK 1");
			await expect(
				page.getByTestId("template-composer-missing-vars"),
			).toHaveCount(0);

			const weeklyPreview = page.getByTestId("template-composer-preview");
			await expect(weeklyPreview).toHaveValue(expectedWeeklyText, {
				timeout: 10_000,
			});

			await waitForToastsToClear(page);
			await assertNoOverflow(page, 1440, 900);
			await capturePot(page, `${potPrefix}-composer-full-1440-light.png`);
			await assertNoOverflow(page, 768, 1024);
			await capturePot(page, `${potPrefix}-composer-full-768-light.png`);
			await assertNoOverflow(page, 375, 812);
			await expect
				.poll(() =>
					selectedTemplateBtn.evaluate((el) => {
						const list = el.closest("ul");
						if (!list) return false;
						const rect = el.getBoundingClientRect();
						const listRect = list.getBoundingClientRect();
						return (
							rect.top >= listRect.top - 1 && rect.bottom <= listRect.bottom + 1
						);
					}),
				)
				.toBe(true);
			await capturePot(page, `${potPrefix}-composer-full-375-light.png`);

			// Re-open composer in dark mode for dark POT captures
			await page.keyboard.press("Escape");
			await expect(page.getByRole("dialog")).toHaveCount(0);
			await page.setViewportSize({ width: 1440, height: 900 });
			await setTheme(page, "dark");

			await weeklyBtn.click();
			await expect(page.getByTestId("template-composer-preview")).toHaveValue(
				expectedWeeklyText,
				{ timeout: 10_000 },
			);
			await assertNoOverflow(page, 1440, 900);
			await capturePot(page, `${potPrefix}-composer-full-1440-dark.png`);
			await assertNoOverflow(page, 375, 812);
			await expect
				.poll(() =>
					selectedTemplateBtn.evaluate((el) => {
						const list = el.closest("ul");
						if (!list) return false;
						const rect = el.getBoundingClientRect();
						const listRect = list.getBoundingClientRect();
						return (
							rect.top >= listRect.top - 1 && rect.bottom <= listRect.bottom + 1
						);
					}),
				)
				.toBe(true);
			await capturePot(page, `${potPrefix}-composer-full-375-dark.png`);

			await page.keyboard.press("Escape");
			await expect(page.getByRole("dialog")).toHaveCount(0);
			await page.setViewportSize({ width: 1440, height: 900 });
			await setTheme(page, "light");

			// Re-open in light mode to verify clipboard, vocab switch & manual edit reset
			await weeklyBtn.click();
			await expect(weeklyPreview).toHaveValue(expectedWeeklyText, {
				timeout: 10_000,
			});

			const copyBtn = page.getByTestId("template-composer-copy-btn");
			await copyBtn.click();
			await expect(copyBtn).toContainText("Đã sao chép");
			const weeklyClipboardText = await page.evaluate(() =>
				navigator.clipboard.readText(),
			);
			expect(weeklyClipboardText).toBe(expectedWeeklyText);
			await waitForToastsToClear(page);

			// Switch to external org vocab group -> warning shown, copy remains enabled
			await page
				.getByTestId("composer-vocab-group-select")
				.selectOption(`group:${externalVocabGroupId}`);
			await expect(
				page.getByTestId("composer-vocab-external-warning"),
			).toBeVisible();
			await expect(copyBtn).toBeEnabled();
			await expect(weeklyPreview).toHaveValue(
				new RegExp(
					`Vocabulary (IELTS General Org): ${WEB_ORIGIN}/student/practice/vocabulary/groups/${externalVocabGroupId}`.replace(
						/[.*+?^${}()|[\]\\]/g,
						"\\$&",
					),
				),
			);
			await capturePot(
				page,
				`${potPrefix}-composer-external-vocab-1440-light.png`,
			);

			// Switch to "none" -> Vocabulary line stripped cleanly without blank gap or missing vars
			await page
				.getByTestId("composer-vocab-group-select")
				.selectOption("none");
			await expect(weeklyPreview).not.toHaveValue(/Vocabulary/);
			const noVocabText = await weeklyPreview.inputValue();
			expect(noVocabText).not.toContain("Vocabulary");
			expect(noVocabText).not.toContain("{{week_vocabulary}}");
			expect(noVocabText).not.toContain("\n\n\n");
			expect(noVocabText).toContain(
				`Lesson 1: ${WEB_ORIGIN}/student/classes/${classId}/sessions/${nextWeekMon}`,
			);
			expect(noVocabText).toContain(
				`Lesson 2: ${WEB_ORIGIN}/student/classes/${classId}/sessions/${nextWeekWed}`,
			);
			expect(noVocabText).toContain(
				"NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ, ĐỂ CÓ THỂ SỬA ĐƯỢC NHIỀU BÀI LUYỆN TẬP HƠN EM NHÉ!!!",
			);
			await expect(
				page.getByTestId("template-composer-missing-vars"),
			).toHaveCount(0);
			await expect(
				page.getByTestId("composer-vocab-external-warning"),
			).toHaveCount(0);

			// Manual edit -> reset draft button appears and restores generated text
			await weeklyPreview.fill(`${noVocabText}\nGhi chú thêm từ GV`);
			const resetDraftBtn = page.getByTestId(
				"template-composer-reset-draft-btn",
			);
			await expect(resetDraftBtn).toBeVisible();
			await capturePot(
				page,
				`${potPrefix}-composer-no-vocab-and-reset-1440-light.png`,
			);
			await resetDraftBtn.click();
			await expect(resetDraftBtn).toHaveCount(0);
			await expect(weeklyPreview).toHaveValue(noVocabText);

			await page.keyboard.press("Escape");
			await expect(page.getByRole("dialog")).toHaveCount(0);

			// 9) Weekly Entry Point 2: session-template-open-<dateISO> (zero regression + switch to weekly)
			await page.getByTestId(`session-select-${nextWeekWed}`).click();
			const sessionTrigger = page.getByTestId(
				`session-template-open-${nextWeekWed}`,
			);
			await expect(sessionTrigger).toBeVisible({ timeout: 15_000 });
			await sessionTrigger.click();
			const sessionPreview = page.getByTestId("template-composer-preview");
			await expect(sessionPreview).toHaveValue(
				new RegExp(topic2.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
				{ timeout: 10_000 },
			);
			await expect(sessionPreview).toHaveValue(
				new RegExp(`/student/classes/${classId}/sessions/${nextWeekWed}`),
			);
			await expect(page.getByTestId("composer-week-select")).toHaveCount(0);

			await page
				.locator('[data-testid^="composer-template-item-"]', {
					hasText: "Gửi lịch học & bài giảng cả tuần",
				})
				.click();
			await expect(page.getByTestId("composer-week-select")).toHaveValue(
				nextWeekMon,
			);
			await expect(sessionPreview).toHaveValue(/19:00–20:30 \(T2\+T4\)/);
			await expect(sessionPreview).toHaveValue(
				new RegExp(
					`Lesson 1: ${WEB_ORIGIN}/student/classes/${classId}/sessions/${nextWeekMon}`.replace(
						/[.*+?^${}()|[\]\\]/g,
						"\\$&",
					),
				),
			);
			await expect(sessionPreview).toHaveValue(
				new RegExp(
					`Lesson 2: ${WEB_ORIGIN}/student/classes/${classId}/sessions/${nextWeekWed}`.replace(
						/[.*+?^${}()|[\]\\]/g,
						"\\$&",
					),
				),
			);
			await expect(sessionPreview).toHaveValue(
				new RegExp(
					`Vocabulary (WEEK 1): ${WEB_ORIGIN}/student/practice/vocabulary/groups/${classVocabGroupId}`.replace(
						/[.*+?^${}()|[\]\\]/g,
						"\\$&",
					),
				),
			);
			await page.keyboard.press("Escape");
			await expect(page.getByRole("dialog")).toHaveCount(0);

			// 10) Weekly Entry Point 3: /templates -> disabled selectors until class is picked
			await page.goto(`${TEACHER_BASE_URL}/templates`);
			const weeklyCard = page.locator('[data-testid^="template-card-"]', {
				hasText: "Gửi lịch học & bài giảng cả tuần",
			});
			await expect(weeklyCard).toBeVisible({ timeout: 15_000 });
			await weeklyCard.locator('[data-testid^="template-use-btn-"]').click();

			await expect(page.getByTestId("composer-week-select")).toBeDisabled();
			await expect(
				page.getByTestId("composer-vocab-group-select"),
			).toBeDisabled();
			await expect(
				page.getByTestId("template-composer-missing-vars"),
			).toBeVisible();
			await waitForToastsToClear(page);
			await capturePot(
				page,
				`${potPrefix}-composer-from-templates-empty-1440-light.png`,
			);

			await page.getByTestId("composer-class-select").selectOption(classId);
			await expect(page.getByTestId("composer-week-select")).toBeEnabled();
			await expect(page.getByTestId("composer-week-select")).toHaveValue(
				nextWeekMon,
			);
			await expect(
				page.getByTestId("composer-vocab-group-select"),
			).toBeEnabled();
			await expect(page.getByTestId("composer-vocab-group-select")).toHaveValue(
				"auto",
			);
			await expect(
				page.getByTestId("composer-vocab-auto-status"),
			).toContainText("Tự động chọn: WEEK 1");
			await expect(
				page.getByTestId("template-composer-missing-vars"),
			).toHaveCount(0);
			await expect(page.getByTestId("template-composer-preview")).toHaveValue(
				expectedWeeklyText,
				{ timeout: 10_000 },
			);
			await page.keyboard.press("Escape");
			await expect(page.getByRole("dialog")).toHaveCount(0);

			// 11) Contextual trigger: Invoice detail (/tuition/$invoiceId) + Copy + Composer POT capture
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
