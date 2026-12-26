import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type InValue } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import {
	adminSignInViaUi,
	ensureAdminAccount,
	expectNoHorizontalOverflow,
	orgIdForTeacherEmail,
	signUpViaApi,
} from "./helpers";
import { seedQuizFixture, seedSubmittedEssay } from "./helpers-quiz";
import { TEACHER_BASE_URL } from "./origins";

const CAPTURE_POT = process.env.E2E_CAPTURE_POT === "1";
const REPORT_DIR = resolve(process.cwd(), "../../plans/reports");
const VIEWPORTS = [
	{ name: "desktop", width: 1440, height: 900 },
	{ name: "tablet", width: 768, height: 1024 },
	{ name: "mobile", width: 375, height: 812 },
] as const;

async function queryDb(sql: string, args: InValue[]) {
	const db = createClient({
		url: `file:${new URL("../local.db", import.meta.url).pathname}`,
	});
	try {
		await db.execute("PRAGMA busy_timeout = 5000;");
		return (await db.execute({ sql, args })).rows;
	} finally {
		db.close();
	}
}

/** `fill()` không kích hoạt onChange của React trên input[type=range]. */
async function setBand(page: Page, label: string, band: string): Promise<void> {
	await page.getByLabel(label).evaluate((el, value) => {
		const setter = Object.getOwnPropertyDescriptor(
			HTMLInputElement.prototype,
			"value",
		)?.set;
		if (!setter) throw new Error("HTMLInputElement value setter unavailable");
		setter.call(el, value);
		el.dispatchEvent(new Event("input", { bubbles: true }));
		el.dispatchEvent(new Event("change", { bubbles: true }));
	}, band);
}

async function checkViewports(page: Page, view: string): Promise<void> {
	for (const viewport of VIEWPORTS) {
		await page.setViewportSize(viewport);
		await expectNoHorizontalOverflow(page, `${view} ${viewport.name}`);
		if (CAPTURE_POT) {
			mkdirSync(REPORT_DIR, { recursive: true });
			await page.screenshot({
				path: resolve(
					REPORT_DIR,
					`1362-homework-hub-${view}-${viewport.name}.png`,
				),
				animations: "disabled",
			});
		}
	}
	await page.setViewportSize(VIEWPORTS[0]);
}

test("giao bài rồi chấm bài mà không rời khu Bài tập & chấm bài", async ({
	page,
	request,
	browser,
}) => {
	test.setTimeout(150_000);
	const token = Date.now().toString(36);
	const teacherName = `Cô Bài Tập ${token}`;
	const className = `Lớp Khu Bài Tập ${token}`;
	const exercise = `Writing khu bài tập ${token}`;

	const teacherContext = await browser.newContext();
	const teacher = await teacherContext.newPage();
	const email = await signUpViaApi(teacher, { name: teacherName });
	const orgId = await orgIdForTeacherEmail(email);
	const fixture = await seedQuizFixture({
		orgId,
		orgName: "unused",
		className,
		studentName: "Học Viên Khu Bài Tập",
		studentEmail: `hub.student.${token}@test.local`,
		prompts: [],
	});
	const promptId = crypto.randomUUID();
	await queryDb(
		`INSERT INTO assignment_prompt (
			id, org_id, task, genre, skill, part, type, title, prompt, questions, status, created_at
		) VALUES (?,?, 'task2', 'opinion', 'writing', 'task2', 'opinion', ?, '<p>Some people prefer big cities.</p>', '[]', 'ready', ?)`,
		[promptId, orgId, exercise, Date.now()],
	);

	await ensureAdminAccount(request);
	await adminSignInViaUi(page);
	await page.getByRole("link", { name: "Giao diện giáo viên" }).click();
	const row = page
		.getByTestId("teacher-ui-row")
		.filter({ hasText: teacherName });
	await row.getByRole("button", { name: "Gọn" }).click();
	await expect(row.getByRole("button", { name: "Gọn" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);

	const hub = teacher.getByTestId("homework-hub");
	const views = teacher.getByRole("navigation", {
		name: "Khu bài tập và chấm bài",
	});
	const view = (name: string) => views.getByRole("link", { name });

	// Chưa có bài chờ chấm nên khu mở ở "Đã giao"; giao một đề có sẵn từ kho đề.
	await teacher.goto(`${TEACHER_BASE_URL}/assignments`);
	await expect(view("Đã giao")).toHaveAttribute("aria-current", "page");
	await hub.getByRole("link", { name: "Giao bài tập" }).click();
	await expect(view("Kho đề")).toHaveAttribute("aria-current", "page");
	await checkViewports(teacher, "bank");
	await teacher
		.getByRole("complementary", { name: "Xem trước đề" })
		.getByRole("button", { name: "Giao cho lớp" })
		.click();
	const assignDialog = teacher.getByRole("dialog", { name: "Giao đề cho lớp" });
	await assignDialog.getByRole("checkbox", { name: className }).check();
	await assignDialog.getByRole("button", { name: "Giao đề" }).click();
	await expect(assignDialog).toBeHidden();

	await view("Đã giao").click();
	const given = hub.getByRole("listitem").filter({ hasText: exercise });
	await expect(given).toContainText(className);
	await expect(given).toContainText("Đã nộp 0/1");
	await checkViewports(teacher, "assigned");

	const [assignment] = await queryDb(
		"SELECT id FROM class_assignment WHERE prompt_id = ?",
		[promptId],
	);
	await seedSubmittedEssay({
		orgId,
		assignmentId: String(assignment?.id),
		studentId: fixture.studentId,
		essay: "Living in a city has many benefits.",
	});

	// Có bài chờ chấm: cùng địa chỉ đó giờ mở "Cần chấm".
	await teacher.goto(`${TEACHER_BASE_URL}/assignments`);
	await expect(view("Cần chấm")).toHaveAttribute("aria-current", "page");
	await teacher
		.getByRole("group", { name: "Lớp" })
		.getByRole("button", { name: className })
		.click();
	await expect(teacher).toHaveURL(new RegExp(`classId=${fixture.classId}`));
	await teacher.reload();
	const gradeLink = hub.getByRole("link", {
		name: "Chấm bài của Học Viên Khu Bài Tập",
	});
	await expect(gradeLink).toBeVisible();
	await checkViewports(teacher, "grading");

	await gradeLink.click();
	for (const [label, band] of [
		["Task Response", "6"],
		["Coherence & Cohesion", "6.5"],
		["Lexical Resource", "6"],
		["Grammatical Range & Accuracy", "6.5"],
	] as const) {
		await setBand(teacher, label, band);
	}
	await teacher.getByRole("button", { name: "Gửi điểm" }).click();
	await teacher.getByTestId("confirm-publish-grade").click();
	await expect(teacher.getByTestId("grade-saved")).toContainText("Đã gửi điểm");

	await teacher.getByRole("link", { name: "Về hàng chờ chấm" }).click();
	await expect(view("Cần chấm")).toHaveAttribute("aria-current", "page");
	await expect(hub.getByText("Không còn bài nào chờ chấm.")).toBeVisible();
	await view("Đã giao").click();
	await expect(given).toContainText("Đã nộp 1/1");
	await expect(
		given.getByRole("link", { name: `Xem bài nộp: ${exercise}` }),
	).toBeVisible();

	await teacherContext.close();
});
