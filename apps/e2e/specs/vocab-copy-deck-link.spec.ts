import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import {
	orgIdForTeacherEmail,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
} from "./helpers";
import { LMS_ORIGIN, TEACHER_BASE_URL, WEB_ORIGIN } from "./origins";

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
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth > window.innerWidth + 1,
	);
	expect(overflow, `horizontal overflow at ${width}x${height}`).toBe(false);
}

async function capturePot(page: Page, filename: string): Promise<void> {
	if (!CAPTURE_POT_DIR) return;
	mkdirSync(CAPTURE_POT_DIR, { recursive: true });
	await page.screenshot({
		path: resolve(CAPTURE_POT_DIR, filename),
		animations: "disabled",
	});
}

test.describe("teacher copies student link for class vocab deck", () => {
	test("teacher copies class deck link (hidden on bank deck), checks 3 viewports light/dark, and student opens copied link via login returnUrl", async ({
		browser,
	}) => {
		test.setTimeout(120_000);

		const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
		const teacherEmail = `vocab.copylink.teacher.${runToken}@test.local`;
		const studentEmail = `vocab.copylink.student.${runToken}@test.local`;
		const className = `Lớp Từ Vựng ${runToken}`;
		const classDeckTitle = `Topic 01 — Environment ${runToken}`;
		const indepDeckTitle = `Bank Deck ${runToken}`;

		const classId = crypto.randomUUID();
		const studentId = crypto.randomUUID();
		const classDeckId = crypto.randomUUID();
		const indepDeckId = crypto.randomUUID();

		const teacherContext = await browser.newContext({
			baseURL: WEB_ORIGIN,
			permissions: ["clipboard-read", "clipboard-write"],
		});
		const teacherPage = await teacherContext.newPage();

		const studentSignupContext = await browser.newContext({
			baseURL: LMS_ORIGIN,
		});
		const studentSignupPage = await studentSignupContext.newPage();

		const studentLoginContext = await browser.newContext({
			baseURL: LMS_ORIGIN,
		});
		const studentPage = await studentLoginContext.newPage();

		try {
			// 1) Teacher signs up & org bootstraps
			await signUpViaApi(teacherPage, {
				name: "Vocab Copy Link Teacher",
				email: teacherEmail,
				password: PASSWORD,
			});
			const orgId = await orgIdForTeacherEmail(teacherEmail);

			// 2) Seed class, enrolled student, class deck (+ words), and independent bank deck
			const now = Date.now();
			const db = await openDb();
			try {
				await db.execute({
					sql: "INSERT INTO class (id, org_id, name, created_at) VALUES (?,?,?,?)",
					args: [classId, orgId, className, now],
				});
				await db.execute({
					sql: `INSERT INTO student (id, org_id, name, email, onboarding_completed_at, created_at)
						VALUES (?,?,?,?,?,?)`,
					args: [studentId, orgId, "Copy Link Student", studentEmail, now, now],
				});
				await db.execute({
					sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, created_at)
						VALUES (?,?,?,?, 'active', ?)`,
					args: [crypto.randomUUID(), orgId, classId, studentId, now],
				});
				await db.execute({
					sql: `INSERT INTO vocab_deck (id, org_id, class_id, title, lesson_number, topic, lang, created_at, updated_at)
						VALUES (?,?,?,?,?,?,?,?,?)`,
					args: [
						classDeckId,
						orgId,
						classId,
						classDeckTitle,
						1,
						"Environment",
						"en",
						now,
						now,
					],
				});
				await db.execute({
					sql: `INSERT INTO vocab_word (id, deck_id, word, translation, sort_order, created_at, updated_at)
						VALUES (?,?,?,?,?,?,?)`,
					args: [
						crypto.randomUUID(),
						classDeckId,
						"sustainable",
						"bền vững",
						0,
						now,
						now,
					],
				});
				await db.execute({
					sql: `INSERT INTO vocab_word (id, deck_id, word, translation, sort_order, created_at, updated_at)
						VALUES (?,?,?,?,?,?,?)`,
					args: [
						crypto.randomUUID(),
						classDeckId,
						"resilient",
						"kiên cường",
						1,
						now,
						now,
					],
				});
				await db.execute({
					sql: `INSERT INTO vocab_deck (id, org_id, class_id, title, lang, created_at, updated_at)
						VALUES (?,?,NULL,?,?,?,?)`,
					args: [indepDeckId, orgId, indepDeckTitle, "en", now + 1, now + 1],
				});
			} finally {
				db.close();
			}

			// 3) Student signs up & verifies email in separate context so login exists later
			await studentSignupPage.goto(`${LMS_ORIGIN}/login?tab=signup`);
			await studentSignupPage.locator("#signup-name").fill("Copy Link Student");
			await studentSignupPage.locator("#signup-email").fill(studentEmail);
			await studentSignupPage.locator("#signup-password").fill(PASSWORD);
			await studentSignupPage
				.locator("#signup-confirm-password")
				.fill(PASSWORD);
			await studentSignupPage.locator("#signup-accept-terms").check();
			await studentSignupPage
				.locator("#panel-signup button[type='submit']")
				.click();
			await expect(
				studentSignupPage.getByText("Email chưa được xác thực"),
			).toBeVisible({ timeout: 15_000 });
			await verifyStudentEmailFromMailLog(studentSignupPage, studentEmail);
			await studentSignupContext.close();

			// 4) Teacher opens class detail -> Từ vựng tab
			await teacherPage.goto(
				`${TEACHER_BASE_URL}/classes/${classId}?tab=vocab`,
			);
			const copyBtn = teacherPage.getByTestId(
				`vocab-copy-link-deck-${classDeckId}`,
			);
			await expect(copyBtn).toBeVisible({ timeout: 15_000 });
			await expect(copyBtn).toContainText("Sao chép link");

			// Click copy link and verify clipboard + feedback state
			await copyBtn.click();
			await expect(copyBtn).toContainText("Đã sao chép");
			await expect(
				teacherPage.getByText(`Đã sao chép link bộ từ "${classDeckTitle}".`),
			).toBeVisible();

			const copiedUrl = await teacherPage.evaluate(() =>
				navigator.clipboard.readText(),
			);
			expect(copiedUrl).toBe(
				`${LMS_ORIGIN}/student/practice/vocabulary/${classDeckId}`,
			);

			// 5) Responsive overflow & Light/Dark POT captures on teacher class vocab tab
			await assertNoOverflow(teacherPage, 1440, 900);
			await capturePot(teacherPage, "1148-copy-vocab-link-1440-light.png");

			const themeSwitch = teacherPage.getByRole("switch", {
				name: "Giao diện tối",
			});
			await themeSwitch.click();
			await capturePot(teacherPage, "1148-copy-vocab-link-1440-dark.png");
			await themeSwitch.click();

			await assertNoOverflow(teacherPage, 768, 1024);
			await teacherPage
				.getByTestId(`vocab-deck-row-${classDeckId}`)
				.scrollIntoViewIfNeeded();
			await capturePot(teacherPage, "1148-copy-vocab-link-768-light.png");

			await assertNoOverflow(teacherPage, 375, 812);
			await teacherPage
				.getByTestId(`vocab-deck-row-${classDeckId}`)
				.scrollIntoViewIfNeeded();
			// Wait for the copied button state to return to idle and toast to clear so mobile row buttons are unobstructed
			await expect(copyBtn).toContainText("Sao chép link", { timeout: 5_000 });
			await teacherPage
				.locator("[data-sonner-toast]")
				.waitFor({ state: "detached", timeout: 6_000 })
				.catch(() => {});
			await capturePot(teacherPage, "1148-copy-vocab-link-375-light.png");

			await assertNoOverflow(teacherPage, 320, 812);
			await teacherPage.setViewportSize({ width: 1440, height: 900 });

			// 6) Teacher opens /teacher/vocab hub -> independent bank deck has NO copy button
			await teacherPage.goto(`${TEACHER_BASE_URL}/vocab`);
			await expect(
				teacherPage.getByTestId(`vocab-deck-row-${indepDeckId}`),
			).toBeVisible({ timeout: 15_000 });
			await expect(
				teacherPage.getByTestId(`vocab-copy-link-deck-${indepDeckId}`),
			).toHaveCount(0);

			// 7) Unauthenticated student opens the copied URL -> login redirect -> lands on vocab deck detail
			await studentPage.setViewportSize({ width: 1440, height: 900 });
			await studentPage.goto(copiedUrl);
			await expect(studentPage).toHaveURL(
				new RegExp(
					`/login\\?returnUrl=${encodeURIComponent(`/student/practice/vocabulary/${classDeckId}`)}`,
				),
				{ timeout: 15_000 },
			);
			await studentPage.locator("#tab-signin").click();
			await studentPage.locator("#signin-email").fill(studentEmail);
			await studentPage.locator("#signin-password").fill(PASSWORD);
			await studentPage.locator("#panel-signin button[type='submit']").click();

			await expect(studentPage).toHaveURL(
				`${LMS_ORIGIN}/student/practice/vocabulary/${classDeckId}`,
				{ timeout: 30_000 },
			);
			await expect(studentPage.getByTestId("vocab-deck-title")).toHaveText(
				classDeckTitle,
				{ timeout: 15_000 },
			);
			await expect(studentPage.getByTestId("vocab-deck-word-row")).toHaveCount(
				2,
			);
			await capturePot(
				studentPage,
				"1148-copy-vocab-link-student-1440-light.png",
			);
		} finally {
			await teacherContext.close().catch(() => {});
			await studentSignupContext.close().catch(() => {});
			await studentLoginContext.close().catch(() => {});
		}
	});
});
