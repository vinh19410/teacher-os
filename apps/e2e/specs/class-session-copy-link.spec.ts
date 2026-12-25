import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import {
	addDaysISO,
	openSession,
	orgIdForTeacherEmail,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
	vietnamTodayISO,
	vnWeekdayMon0,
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

test.describe("teacher copies student preview link for class session", () => {
	test("teacher copies active session link (hidden on cancelled), checks 3 viewports light/dark, and student opens copied link via login returnUrl", async ({
		browser,
	}) => {
		test.setTimeout(120_000);

		const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
		const teacherEmail = `session.copylink.teacher.${runToken}@test.local`;
		const studentEmail = `session.copylink.student.${runToken}@test.local`;
		const className = `Lớp Buổi Học ${runToken}`;

		const todayISO = vietnamTodayISO();
		const completedDate = addDaysISO(todayISO, -7);
		const upcomingDate = addDaysISO(todayISO, 7);
		const cancelledDate = addDaysISO(todayISO, 14);

		const completedTopic = `Buổi 1 — Ôn tập ${runToken}`;
		const upcomingTopic = `Buổi 2 — Xem trước nội dung ${runToken}`;
		const cancelledTopic = `Buổi 3 — Đã hủy ${runToken}`;
		const lectureTitle = `Slide bài giảng Buổi 2 (${runToken})`;

		const classId = crypto.randomUUID();
		const studentId = crypto.randomUUID();
		const enrollmentId = crypto.randomUUID();
		const materialId = crypto.randomUUID();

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
				name: "Session Copy Link Teacher",
				email: teacherEmail,
				password: PASSWORD,
			});
			const orgId = await orgIdForTeacherEmail(teacherEmail);

			// 2) Seed dated v2 class, active enrollment, completed/upcoming/cancelled sessions, and preview lecture
			const now = Date.now();
			const schedule = JSON.stringify({
				days: [vnWeekdayMon0(completedDate)],
				start: "19:00",
				end: "20:30",
			});
			const weekday = new Date(`${completedDate}T00:00:00Z`).getUTCDay();
			const lessonDay = weekday === 0 ? 7 : weekday;

			const db = await openDb();
			try {
				await db.execute({
					sql: `INSERT INTO class (id, org_id, name, type, mode, schedule, sessions_total, sessions_done, status, start_date, created_at)
						VALUES (?,?,?, 'ielts', 'Online', ?, 3, 1, 'active', ?, ?)`,
					args: [classId, orgId, className, schedule, completedDate, now],
				});
				await db.execute({
					sql: `INSERT INTO student (id, org_id, name, email, onboarding_completed_at, created_at)
						VALUES (?,?,?,?,?,?)`,
					args: [
						studentId,
						orgId,
						"Session Preview Student",
						studentEmail,
						now,
						now,
					],
				});
				await db.execute({
					sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, created_at)
						VALUES (?,?,?,?, 'active', ?)`,
					args: [enrollmentId, orgId, classId, studentId, now],
				});

				const seededLessons = [
					{
						date: completedDate,
						status: "completed",
						attendance: "present",
						topic: completedTopic,
					},
					{
						date: upcomingDate,
						status: "upcoming",
						attendance: null,
						topic: upcomingTopic,
					},
					{
						date: cancelledDate,
						status: "cancelled",
						attendance: null,
						topic: cancelledTopic,
					},
				];
				for (const item of seededLessons) {
					await db.execute({
						sql: `INSERT INTO lesson (id, org_id, class_id, enrollment_id, day, time, dur, date, status, attendance, topic, created_at)
							VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
						args: [
							crypto.randomUUID(),
							orgId,
							classId,
							enrollmentId,
							lessonDay,
							"19:00",
							90,
							item.date,
							item.status,
							item.attendance,
							item.topic,
							now,
						],
					});
				}

				await db.execute({
					sql: `INSERT INTO material (id, org_id, title, description, kind, url, object_key, created_by, created_at, updated_at)
						VALUES (?,?,?,?, 'link', ?, NULL, 'e2e-seed', ?, ?)`,
					args: [
						materialId,
						orgId,
						lectureTitle,
						"Tài liệu xem trước buổi học",
						"https://example.com/preview-slides",
						now,
						now,
					],
				});
				await db.execute({
					sql: `INSERT INTO lesson_material (org_id, class_id, date, material_id, category, position, created_at)
						VALUES (?,?,?,?, 'lecture', 0, ?)`,
					args: [orgId, classId, upcomingDate, materialId, now],
				});
			} finally {
				db.close();
			}

			// 3) Student signs up & verifies email in separate context
			await studentSignupPage.goto(`${LMS_ORIGIN}/login?tab=signup`);
			await studentSignupPage
				.locator("#signup-name")
				.fill("Session Preview Student");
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

			// 4) Teacher opens class detail -> Buổi học & luyện tập
			await teacherPage.goto(`${TEACHER_BASE_URL}/classes/${classId}`);
			const upcomingCopyBtn = teacherPage.getByTestId(
				`session-copy-link-${upcomingDate}`,
			);
			const completedCopyBtn = teacherPage.getByTestId(
				`session-copy-link-${completedDate}`,
			);
			const sessionRow = (dateISO: string) =>
				teacherPage.getByTestId("session-row").filter({
					has: teacherPage.getByTestId(`session-select-${dateISO}`),
				});
			await openSession(teacherPage, sessionRow(completedDate));
			await expect(completedCopyBtn).toBeVisible();
			await openSession(teacherPage, sessionRow(cancelledDate));
			await expect(
				teacherPage.getByTestId(`session-copy-link-${cancelledDate}`),
			).toHaveCount(0);
			await openSession(teacherPage, sessionRow(upcomingDate));
			await expect(upcomingCopyBtn).toBeVisible();
			await expect(upcomingCopyBtn).toContainText("Sao chép link");

			// Click copy link and verify clipboard + feedback state
			await upcomingCopyBtn.click();
			await expect(upcomingCopyBtn).toContainText("Đã sao chép");

			const copiedUrl = await teacherPage.evaluate(() =>
				navigator.clipboard.readText(),
			);
			expect(copiedUrl).toBe(
				`${LMS_ORIGIN}/student/classes/${classId}/sessions/${upcomingDate}`,
			);

			// 5) Responsive overflow & Light/Dark POT captures on teacher class sessions view
			await assertNoOverflow(teacherPage, 1440, 900);
			await upcomingCopyBtn.scrollIntoViewIfNeeded();
			await capturePot(teacherPage, "1154-copy-session-link-1440-light.png");

			const themeSwitch = teacherPage.getByRole("switch", {
				name: "Giao diện tối",
			});
			await themeSwitch.click();
			await capturePot(teacherPage, "1154-copy-session-link-1440-dark.png");
			await themeSwitch.click();

			await assertNoOverflow(teacherPage, 768, 1024);
			await upcomingCopyBtn.scrollIntoViewIfNeeded();
			await capturePot(teacherPage, "1154-copy-session-link-768-light.png");

			await assertNoOverflow(teacherPage, 375, 812);
			await upcomingCopyBtn.scrollIntoViewIfNeeded();
			await expect(upcomingCopyBtn).toContainText("Sao chép link", {
				timeout: 5_000,
			});
			await teacherPage
				.locator("[data-sonner-toast]")
				.waitFor({ state: "detached", timeout: 6_000 })
				.catch(() => {});
			await capturePot(teacherPage, "1154-copy-session-link-375-light.png");

			await assertNoOverflow(teacherPage, 320, 812);
			await teacherPage.setViewportSize({ width: 1440, height: 900 });

			// 6) Unauthenticated student opens the copied URL -> login redirect -> lands on session detail
			await studentPage.setViewportSize({ width: 1440, height: 900 });
			await studentPage.goto(copiedUrl);
			await expect(studentPage).toHaveURL(
				new RegExp(
					`/login\\?returnUrl=${encodeURIComponent(`/student/classes/${classId}/sessions/${upcomingDate}`)}`,
				),
				{ timeout: 15_000 },
			);
			await studentPage.locator("#tab-signin").click();
			await studentPage.locator("#signin-email").fill(studentEmail);
			await studentPage.locator("#signin-password").fill(PASSWORD);
			await studentPage.locator("#panel-signin button[type='submit']").click();

			await expect(studentPage).toHaveURL(
				`${LMS_ORIGIN}/student/classes/${classId}/sessions/${upcomingDate}`,
				{ timeout: 30_000 },
			);
			await expect(
				studentPage.getByRole("heading", { name: upcomingTopic }),
			).toBeVisible({ timeout: 15_000 });
			await expect(
				studentPage.getByTestId("session-lectures-section"),
			).toContainText(lectureTitle);
			await capturePot(
				studentPage,
				"1154-copy-session-link-student-1440-light.png",
			);
		} finally {
			await teacherContext.close().catch(() => {});
			await studentSignupContext.close().catch(() => {});
			await studentLoginContext.close().catch(() => {});
		}
	});
});
