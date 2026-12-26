import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import {
	addDaysISO,
	gotoWeek,
	openClassScheduleTab,
	openSession,
	seedStudent,
	signUpViaApi,
	vietnamTodayISO,
	vnWeekdayMon0,
} from "./helpers";
import { seedDatedClass } from "./helpers-dated-class";
import { API_ORIGIN, WEB_ORIGIN } from "./origins";

/**
 * M1 DOD scenario (issue #59, docs/project-roadmap.md:44):
 * login → tạo lớp có lịch → thấy buổi sinh → buổi tương lai chưa điểm danh được
 * → reload giữ data. The create-class form cannot start a class today, so this
 * UI-created class is entirely in the future; the persisted check-in half of
 * the DOD runs on a class that starts today in the next test.
 *
 * Load-bearing facts (verified against the DOM):
 * - Lessons are generated when a STUDENT is added to the class
 *   (POST /api/students with classId), not at class creation.
 * - Tabs render role="tab" inside a tablist (issue #119 added the ARIA
 *   roles) — use getByRole("tab").
 * - Lesson blocks on /schedule carry the class name (issue #162) → .first().
 * - In ClassSessionModal, each student has a row with role="group"; the
 *   "Điểm danh" button only exists once the session date has arrived.
 * - Tab "Buổi học & luyện tập" (Issue #89, #520) renders "Đã học"/"Sắp tới" badges on the timeline;
 *   the exact-count asserts below only run while standing on "Buổi học & luyện tập".
 */
test("login → tạo lớp có lịch → thấy buổi → buổi tương lai không điểm danh được → reload giữ data", async ({
	page,
}) => {
	const CLASS_NAME = "E2E IELTS Writing nhóm tối";
	const STUDENT_NAME = "Nguyễn Văn E2E";

	// 1. Sign-up (org bootstrap happens on the first GET /api/kernel).
	const teacherEmail = await signUpViaApi(page);

	// 2. Create a scheduled auto class (T2+T4, Writing, 19:00–20:30, 12 buổi, start tomorrow).
	await page.getByText("Lớp học", { exact: true }).first().click();
	await expect(page).toHaveURL(/\/classes$/);
	await seedDatedClass(page, {
		name: CLASS_NAME,
		schedule: { days: [0, 2], start: "19:00", end: "20:30" },
		startDate: addDaysISO(vietnamTodayISO(), 1),
		sessionsTotal: 12,
		schedulingMode: "auto",
	});
	await page.reload();
	await expect(page.getByText(CLASS_NAME)).toBeVisible();
	await expect(page.getByText("0/12 buổi")).toBeVisible();
	// 3. Open the class and add a student — THIS generates the lessons.
	await page.getByText(CLASS_NAME).click();
	await seedStudent({ teacherEmail, name: STUDENT_NAME });
	await page.reload();
	await page.getByRole("tab", { name: "Học viên", exact: true }).click();
	await page.getByRole("button", { name: "+ Thêm học viên vào lớp" }).click();
	const enrollDialog1 = page.getByRole("dialog");
	await enrollDialog1.getByRole("option", { name: STUDENT_NAME }).click();
	await enrollDialog1.getByRole("button", { name: "Lưu", exact: true }).click();
	await expect(enrollDialog1).toBeHidden();
	await expect(
		page.locator("tbody tr", { hasText: STUDENT_NAME }),
	).toBeVisible();
	await page.getByRole("button", { name: "Kích hoạt" }).click();
	const confirmModal1 = page
		.getByRole("dialog")
		.filter({ hasText: "Kích hoạt học viên?" });
	await expect(confirmModal1).toBeVisible();
	await confirmModal1.getByRole("button", { name: "Kích hoạt" }).click();
	await expect(confirmModal1).toBeHidden();
	await expect(page.getByText("Đang học")).toBeVisible();

	// 4. See the generated sessions: "Buổi học & luyện tập" tab → 12 upcoming sessions.
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	await expect(
		page.getByRole("heading", { name: "Sắp tới (12)", exact: true }),
	).toBeVisible();
	// Issue #91: the class starts tomorrow → the VN date gate keeps every
	// occurrence future → badges only, never an in-place check-in button.
	await expect(page.getByRole("button", { name: "Điểm danh" })).toHaveCount(0);

	// 5. Open the session on /schedule. The class starts TOMORROW, so its dated rows
	// live in the week containing the first T2/T4 occurrence — pin that week
	// explicitly (issue #121): on a VN Sunday run "tomorrow" is a Monday and
	// the current-week grid would be empty once /schedule renders dated rows
	// only in their own week.
	const seedStartISO = addDaysISO(vietnamTodayISO(), 1);
	const firstSessionISO = Array.from({ length: 7 }, (_, i) =>
		addDaysISO(seedStartISO, i),
	).find((iso) => {
		const weekday = vnWeekdayMon0(iso);
		return weekday === 0 || weekday === 2; // T2 or T4
	});
	if (!firstSessionISO) throw new Error("no T2/T4 within 7 days — impossible");
	await gotoWeek(
		page,
		addDaysISO(firstSessionISO, -vnWeekdayMon0(firstSessionISO)),
	);
	await expect(page).toHaveURL(/\/schedule\?week=/);
	// The pinned week holds only the week's dated blocks (≤2: first T2 + T4),
	// all carrying the class name (issue #162) → strict mode needs .first().
	const lesson = page
		.locator("button.lesson-block", { hasText: CLASS_NAME })
		.first();
	await expect(lesson).toBeVisible();
	await lesson.click();

	// Modal lists the enrolled student, still "Sắp tới": a future session can be
	// edited or cancelled but never checked in (server answers 422 too).
	const studentRow = page.getByRole("group", { name: STUDENT_NAME });
	await expect(studentRow).toBeVisible();
	await expect(studentRow.getByText("Sắp tới")).toBeVisible();
	await expect(
		studentRow.getByRole("button", { name: "Điểm danh" }),
	).toHaveCount(0);
	await expect(studentRow.getByRole("button", { name: "Hủy" })).toBeVisible();
	await page.getByLabel("Đóng").click();

	// 6. Reload keeps the data: nothing was settled.
	await page.reload();
	await expect(
		page.locator("button.lesson-block", { hasText: CLASS_NAME }).first(),
	).not.toHaveClass(/opacity-60/);
	// Badge counts live on the class "Buổi học & luyện tập" tab, never on /schedule.
	await openClassScheduleTab(page, CLASS_NAME);
	await expect(page.getByText("đã điểm danh")).toHaveCount(0);
	await expect(
		page.getByRole("heading", { name: "Sắp tới (12)", exact: true }),
	).toBeVisible();
});

/**
 * Issue #91: in-place attendance on the "Buổi học & luyện tập" tab.
 *
 * The create-class UI never offers a start date ≤ today, so the class is
 * seeded through POST /api/classes directly (schema has no future-only
 * guard). Load-bearing details:
 * - API is API_ORIGIN (mặc định :8000) while Playwright's baseURL is the Vite
 *   origin :8001 — a relative page.request.post would 404.
 * - CSRF demands the Vite Origin header plus the session cookie that
 *   page.request carries after signUpViaApi.
 * - The ['kernel'] query cache is staleTime: Infinity — only a reload (never
 *   a goto-heal) makes the SPA refetch the seeded class.
 * - Lessons are generated when a STUDENT is added, not at class creation.
 * - One weekly slot starting today: after the first check-in the next head
 *   is 7 days out → future → badge, no one-click button.
 * - "Điểm danh" must match exactly: the attended row keeps a "Sửa điểm danh"
 *   link that a substring match would also pick up.
 */
test("điểm danh tại chỗ trên tab Buổi học & luyện tập (lớp start hôm nay)", async ({
	page,
}) => {
	const CLASS_NAME = `E2E Attendance CTA ${Date.now()}`;
	const STUDENT_NAME = "Trần Atten E2E";

	const teacherEmail2 = await signUpViaApi(page);

	const startDate = vietnamTodayISO();
	const response = await page.request.post(`${API_ORIGIN}/api/classes`, {
		data: {
			name: CLASS_NAME,
			type: "ielts",
			level: "",
			skills: ["Writing"],
			mode: "Online",
			templateId: "",
			schedule: {
				days: [vnWeekdayMon0(startDate)],
				start: "19:00",
				end: "20:30",
			},
			sessionsTotal: 12,
			startDate,
		},
		headers: {
			Origin: WEB_ORIGIN,
			"Content-Type": "application/json",
		},
	});
	// 403 = Origin, 401 = cookie, 415 = content-type — fail loud with the code.
	expect(response.status(), await response.text()).toBe(201);

	// goto would reuse the SPA's ['kernel'] cache — reload refetches instead.
	await page.reload();
	await page.getByText("Lớp học", { exact: true }).first().click();
	await expect(page).toHaveURL(/\/classes$/);
	await page.getByText(CLASS_NAME).click();

	// Lessons appear only after a student joins the class. Add the student on
	// the roster tab — the name would match all 12 rows of "Buổi học & luyện tập".
	await seedStudent({ teacherEmail: teacherEmail2, name: STUDENT_NAME });
	await page.reload();
	await page.getByRole("tab", { name: "Học viên", exact: true }).click();
	await page.getByRole("button", { name: "+ Thêm học viên vào lớp" }).click();
	const enrollDialog2 = page.getByRole("dialog");
	await enrollDialog2.getByRole("option", { name: STUDENT_NAME }).click();
	await enrollDialog2.getByRole("button", { name: "Lưu", exact: true }).click();
	await expect(enrollDialog2).toBeHidden();
	await expect(
		page.locator("tbody tr", { hasText: STUDENT_NAME }),
	).toBeVisible();
	await page.getByRole("button", { name: "Kích hoạt" }).click();
	const confirmModal2 = page
		.getByRole("dialog")
		.filter({ hasText: "Kích hoạt học viên?" });
	await expect(confirmModal2).toBeVisible();
	await confirmModal2.getByRole("button", { name: "Kích hoạt" }).click();
	await expect(confirmModal2).toBeHidden();
	await expect(page.getByText("Đang học")).toBeVisible();

	// 1:1 class → sequential head today renders a one-click button.
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	const checkInButton = page.getByRole("button", {
		name: "Điểm danh",
		exact: true,
	});
	await expect(checkInButton).toHaveCount(1);
	await checkInButton.click();
	await expect(page.getByText("Đã điểm danh.")).toBeVisible();
	// Badge flip is the deterministic completion barrier (toast is transient).
	await expect(page.getByText("1/1 đã điểm danh")).toHaveCount(1);
	await expect(
		page.getByRole("heading", { name: "Sắp tới (11)", exact: true }),
	).toBeVisible();

	// Persisted server-side: survives a reload; next head is a week out →
	// future → no CTA left on the tab.
	await page.reload();
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	await expect(page.getByText("1/1 đã điểm danh")).toHaveCount(1);
	await expect(checkInButton).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Sửa điểm danh" })).toHaveCount(
		1,
	);
});

const POT_REPORT_DIR = fileURLToPath(
	new URL("../../../plans/reports", import.meta.url),
);

test("thẻ lớp học giáo viên chỉ hiện STT · loại lớp và ẩn cụm Band · kỹ năng · hình thức (#1117)", async ({
	page,
}) => {
	await signUpViaApi(page);

	const startDate = addDaysISO(vietnamTodayISO(), 1);
	const headers = {
		Origin: WEB_ORIGIN,
		"Content-Type": "application/json",
	};

	const resIelts = await page.request.post(`${API_ORIGIN}/api/classes`, {
		data: {
			name: "[IB] Vy 1-1",
			type: "ielts",
			level: "Band 5.5",
			skills: ["Writing", "Speaking", "Reading", "Listening"],
			mode: "Offline",
			templateId: "",
			schedule: { days: [0, 2], start: "19:00", end: "20:30" },
			sessionsTotal: 26,
			startDate,
		},
		headers,
	});
	expect(resIelts.status(), await resIelts.text()).toBe(201);

	const resComm = await page.request.post(`${API_ORIGIN}/api/classes`, {
		data: {
			name: "Giao tiếp công sở",
			type: "communication",
			level: "",
			skills: [],
			mode: "Online",
			templateId: "",
			schedule: { days: [1, 3], start: "18:30", end: "20:00" },
			sessionsTotal: 16,
			startDate,
		},
		headers,
	});
	expect(resComm.status(), await resComm.text()).toBe(201);

	await page.goto("/teacher/classes");
	await expect(page).toHaveURL(/\/classes$/);

	const ieltsCard = page.locator("button", { hasText: "[IB] Vy 1-1" });
	await expect(ieltsCard).toBeVisible();
	await expect(ieltsCard).toContainText("01 · IELTS");
	await expect(ieltsCard).toContainText("[IB] Vy 1-1");
	await expect(ieltsCard).toContainText("19:00–20:30");
	await expect(ieltsCard).toContainText("0 học viên");
	await expect(ieltsCard).toContainText("Đã diễn ra 0/26 buổi");
	await expect(ieltsCard).toContainText("Đang học");
	for (const hidden of [
		"Band 5.5",
		"Writing",
		"Speaking",
		"Reading",
		"Listening",
		"Offline",
	]) {
		await expect(ieltsCard).not.toContainText(hidden);
	}

	const commCard = page.locator("button", { hasText: "Giao tiếp công sở" });
	await expect(commCard).toBeVisible();
	await expect(commCard).toContainText("02 · Giao tiếp");
	await expect(commCard).not.toContainText("Online");

	await page.getByRole("button", { name: "Trực tiếp", exact: true }).click();
	await expect(ieltsCard).toBeVisible();
	await expect(commCard).toHaveCount(0);

	await page.getByRole("button", { name: "Trực tuyến", exact: true }).click();
	await expect(commCard).toBeVisible();
	await expect(ieltsCard).toHaveCount(0);

	await page.getByRole("button", { name: "Tất cả", exact: true }).click();
	await expect(ieltsCard).toBeVisible();
	await expect(commCard).toBeVisible();

	await ieltsCard.focus();
	await expect(ieltsCard).toBeFocused();

	const viewports = [
		{ label: "desktop", width: 1440, height: 900, capture: true },
		{ label: "tablet", width: 768, height: 1024, capture: true },
		{ label: "mobile", width: 375, height: 812, capture: true },
		{ label: "reflow-320", width: 320, height: 568, capture: false },
	] as const;

	if (process.env.CAPTURE_POT === "1") {
		mkdirSync(POT_REPORT_DIR, { recursive: true });
	}

	for (const vp of viewports) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		await page.evaluate(() =>
			document.documentElement.classList.remove("dark"),
		);
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth > window.innerWidth,
		);
		expect(overflow, `horizontal overflow at ${vp.label}`).toBe(false);

		if (vp.capture && process.env.CAPTURE_POT === "1") {
			await page.waitForTimeout(150);
			await page.screenshot({
				path: resolve(
					POT_REPORT_DIR,
					`1117-remove-teacher-class-card-meta-${vp.label}-light.png`,
				),
				fullPage: true,
			});
			await page.evaluate(() => document.documentElement.classList.add("dark"));
			await page.waitForTimeout(150);
			await page.screenshot({
				path: resolve(
					POT_REPORT_DIR,
					`1117-remove-teacher-class-card-meta-${vp.label}-dark.png`,
				),
				fullPage: true,
			});
		}
	}

	await page.evaluate(() => document.documentElement.classList.remove("dark"));
	await page.setViewportSize({ width: 1440, height: 900 });
});

test("danh sách buổi học giáo viên ẩn section Tài liệu / Mục tiêu mở rộng và giữ nguyên nút Tài liệu, Sao chép link, Điều chỉnh (#1158)", async ({
	page,
}) => {
	test.setTimeout(90_000);
	await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);

	const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
	const teacherEmail = await signUpViaApi(page);
	const headers = {
		Origin: WEB_ORIGIN,
		"Content-Type": "application/json",
	};

	const tplRes = await page.request.post(
		`${API_ORIGIN}/api/syllabus-templates`,
		{
			data: {
				name: `Giáo trình Buổi Học ${runToken}`,
				type: "ielts",
				level: "Band 6.5",
				skills: ["Speaking", "Listening"],
				description: "",
				totalLessons: 0,
			},
			headers,
		},
	);
	expect(tplRes.status(), await tplRes.text()).toBe(201);
	const { id: templateId } = (await tplRes.json()) as { id: string };

	const modRes = await page.request.post(
		`${API_ORIGIN}/api/syllabus-templates/${templateId}/modules`,
		{
			data: {
				title: "Module 6 — Internet & Changing World",
				description: "",
			},
			headers,
		},
	);
	expect(modRes.status(), await modRes.text()).toBe(201);
	const { id: moduleId } = (await modRes.json()) as { id: string };

	const l1Res = await page.request.post(
		`${API_ORIGIN}/api/syllabus-templates/${templateId}/modules/${moduleId}/lessons`,
		{
			data: {
				title: "Buổi 19",
				materials:
					"IELTS Bridge Textbook tr. 108–112; Audio Guide; Cambridge IELTS 13",
				objectives: "Speaking chủ đề Internet · Listening Family (Basic)",
				status: "upcoming",
			},
			headers,
		},
	);
	expect(l1Res.status(), await l1Res.text()).toBe(201);

	const l2Res = await page.request.post(
		`${API_ORIGIN}/api/syllabus-templates/${templateId}/modules/${moduleId}/lessons`,
		{
			data: {
				title: "Buổi 20",
				materials: "",
				objectives: "",
				status: "upcoming",
			},
			headers,
		},
	);
	expect(l2Res.status(), await l2Res.text()).toBe(201);

	const startDate = addDaysISO(vietnamTodayISO(), 1);
	const classId = await seedDatedClass(page, {
		name: `Lớp IELTS ${runToken}`,
		templateId,
		schedule: { days: [0, 2], start: "19:00", end: "20:30" },
		startDate,
		sessionsTotal: 2,
		students: {
			teacherEmail,
			names: ["Nguyễn Minh Anh E2E"],
		},
	});

	await page.goto(`/teacher/classes/${classId}`);
	await expect(page).toHaveURL(new RegExp(`/classes/${classId}$`), {
		timeout: 15_000,
	});

	const rows = page.getByTestId("session-row");
	await expect(rows).toHaveCount(2, { timeout: 15_000 });
	await expect(
		page.getByRole("button", {
			name: /Mở rộng chi tiết bài học|Thu gọn chi tiết bài học/,
		}),
	).toHaveCount(0);

	const firstRow = rows.first();
	await expect(firstRow).toContainText("Module 6 — Internet & Changing World");

	for (const [idx, topic] of ["Buổi 19", "Buổi 20"].entries()) {
		const row = await openSession(page, rows.nth(idx));
		await expect(row).toContainText(topic);
		for (const forbidden of [
			"Tài liệu:",
			"Mục tiêu:",
			"IELTS Bridge Textbook",
			"Speaking chủ đề Internet",
			"Chưa có tài liệu",
			"Chưa có mục tiêu",
		]) {
			await expect(row).not.toContainText(forbidden);
		}
	}

	const detail = await openSession(page, firstRow);
	const materialsBtn = detail.getByRole("button", { name: /^Tài liệu buổi/ });
	const copyLinkBtn = detail.getByRole("button", { name: /^Sao chép link/ });
	const adjustBtn = detail.getByRole("button", {
		name: "Dời, sửa hoặc hủy buổi",
	});
	await expect(materialsBtn).toBeVisible();
	await expect(copyLinkBtn).toBeVisible();
	await expect(adjustBtn).toBeVisible();

	await materialsBtn.click();
	const materialsDialog = page.getByRole("dialog", { name: /^Tài liệu buổi/ });
	await expect(materialsDialog).toBeVisible();
	await materialsDialog.getByText("Đóng", { exact: true }).click();
	await expect(materialsDialog).toBeHidden();

	await copyLinkBtn.click();
	await expect(
		detail.getByRole("button", { name: /^Đã sao chép/ }),
	).toBeVisible();
	const copiedUrl = await page.evaluate(() => navigator.clipboard.readText());
	expect(copiedUrl).toContain(`/student/classes/${classId}/sessions/`);

	await materialsBtn.focus();
	await expect(materialsBtn).toBeFocused();
	await adjustBtn.focus();
	await expect(adjustBtn).toBeFocused();

	const viewports = [
		{ label: "desktop", width: 1440, height: 900, capture: true },
		{ label: "tablet", width: 768, height: 1024, capture: true },
		{ label: "mobile", width: 375, height: 812, capture: true },
		{ label: "reflow-320", width: 320, height: 568, capture: false },
	] as const;

	if (process.env.CAPTURE_POT === "1") {
		mkdirSync(POT_REPORT_DIR, { recursive: true });
		await expect(copyLinkBtn).toBeVisible({ timeout: 5_000 });
		await page
			.locator("[data-sonner-toast]")
			.waitFor({ state: "detached", timeout: 6_000 })
			.catch(() => {});
		await page.evaluate(() =>
			(document.activeElement as HTMLElement | null)?.blur(),
		);
	}

	for (const vp of viewports) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		await page.evaluate(() =>
			document.documentElement.classList.remove("dark"),
		);
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth > window.innerWidth + 1,
		);
		expect(overflow, `horizontal overflow at ${vp.label}`).toBe(false);

		if (vp.capture && process.env.CAPTURE_POT === "1") {
			await firstRow.scrollIntoViewIfNeeded();
			await page.waitForTimeout(150);
			await page.screenshot({
				path: resolve(
					POT_REPORT_DIR,
					`1158-remove-teacher-session-materials-${vp.label}-light.png`,
				),
				animations: "disabled",
			});
			await page.evaluate(() => document.documentElement.classList.add("dark"));
			await page.waitForTimeout(150);
			await page.screenshot({
				path: resolve(
					POT_REPORT_DIR,
					`1158-remove-teacher-session-materials-${vp.label}-dark.png`,
				),
				animations: "disabled",
			});
		}
	}

	await page.evaluate(() => document.documentElement.classList.remove("dark"));
	await page.setViewportSize({ width: 1440, height: 900 });
});
