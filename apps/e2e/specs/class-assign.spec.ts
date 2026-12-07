import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import {
	fillRichEditor,
	isoInDaysFromTodayVN,
	seedStudent,
	seedUserViaE2e,
	selectWritingTask2,
	signUpViaApi,
	vnWeekdayMon0,
} from "./helpers";
import {
	API_ORIGIN,
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	WEB_ORIGIN,
} from "./origins";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/**
 * Issue #208 / #717 — Giao bài trên lớp:
 * class detail → Buổi học & luyện tập → mở AssignClassPromptModal → chọn đề,
 * kiểm tra Escape/backdrop/calendar popover, giao bài -> auto-expand item mới
 * trong #assigned-list → reload → verify "Đã giao 1 lớp" in bank → reassign
 * warning → verify "Đã giao 1 lớp" stays distinct after reassign.
 */
test("class detail → assign prompt → verify list, bank tag, and reassign", async ({
	page,
}) => {
	const CLASS_NAME = "E2E 208 Lớp Writing";
	const STUDENT_NAME = "QC-208 Học viên";
	const PROMPT_TITLE = "QC-208 Prompt Ready";

	// 1. Sign-up & seed student
	const teacherEmail = await signUpViaApi(page);
	await seedStudent({ teacherEmail, name: STUDENT_NAME });
	// 3. Create class
	await page.getByText("Lớp học", { exact: true }).first().click();
	await page.getByRole("button", { name: "+ Tạo lớp" }).click();
	const classDialog = page.getByRole("dialog");
	await classDialog.getByLabel("Tên lớp *").fill(CLASS_NAME);
	await classDialog
		.getByRole("button", { name: "Writing", exact: true })
		.click();
	await classDialog.getByRole("button", { name: "T2", exact: true }).click();
	await classDialog.getByRole("button", { name: "T4", exact: true }).click();
	await classDialog
		.getByRole("button", { name: "Tạo lớp", exact: true })
		.click();
	await expect(classDialog).toBeHidden();

	// 4. Enroll student into class
	await page.getByText(CLASS_NAME).click();
	await page.getByRole("tab", { name: "Học viên", exact: true }).click();
	await page.getByRole("button", { name: "+ Thêm học viên vào lớp" }).click();
	const enrollDialog = page.getByRole("dialog");
	const option = enrollDialog.getByRole("option", { name: STUDENT_NAME });
	await option.click();
	await enrollDialog.getByRole("button", { name: "Lưu", exact: true }).click();
	await expect(enrollDialog).toBeHidden();
	await page.getByRole("button", { name: "Kích hoạt" }).click();
	const confirmModal = page
		.getByRole("dialog")
		.filter({ hasText: "Kích hoạt học viên?" });
	await expect(confirmModal).toBeVisible();
	await confirmModal.getByRole("button", { name: "Kích hoạt" }).click();
	await expect(confirmModal).toBeHidden();
	await expect(page.getByText("Đang học")).toBeVisible();
	// 5. Create 1 ready prompt and 1 draft prompt in the bank
	await page.goto("/teacher/assignments/new");
	await selectWritingTask2(page);
	await page.getByLabel("Tiêu đề").fill(PROMPT_TITLE);
	await fillRichEditor(
		page,
		"Nội dung đề",
		"Some people think that university education should be free...",
	);
	await page.getByRole("button", { name: "Lưu vào ngân hàng" }).first().click();
	await expect(
		page.getByRole("heading", { name: "Đã thêm vào ngân hàng" }),
	).toBeVisible();

	await page.getByRole("button", { name: "Tạo đề khác" }).click();
	await page.getByRole("button", { name: "Bản nháp" }).first().click();
	await page.getByLabel("Tiêu đề").fill("QC-208 Draft Prompt");
	await fillRichEditor(
		page,
		"Nội dung đề",
		"Draft body not ready to assign...",
	);
	await page.getByRole("button", { name: "Lưu bản nháp" }).first().click();
	await expect(
		page.getByRole("heading", { name: "Đã lưu bản nháp" }),
	).toBeVisible();

	// 6. Go to class detail → tab Bài tập
	await page.getByText("Lớp học", { exact: true }).first().click();
	await expect(page).toHaveURL(/\/classes$/);
	await page.getByText(CLASS_NAME).click();
	await expect(page).toHaveURL(/\/classes\/[a-zA-Z0-9_-]+$/);

	// Initial stats: chưa có bài nào → "đã nộp" = "—", sub "Chưa giao bài" (#973).
	const submissionCard = page.locator("div.rounded-xl", {
		has: page.getByText("đã nộp", { exact: true }),
	});
	await expect(submissionCard.getByText("—", { exact: true })).toBeVisible();
	await expect(
		submissionCard.getByText("Chưa giao bài", { exact: true }),
	).toBeVisible();
	await expect(page.getByText(/^Từ \d{2}\/\d{2}\/\d{4}$/)).toBeVisible();

	// #391, #520: tab gộp "Buổi học & luyện tập" chứa accordion bài đã giao.
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	await expect(page.getByText("Chưa giao bài nào cho lớp này.")).toBeVisible();

	// 7. Click "Giao bài tập" -> opens Modal over class page (list behind stays mounted)
	await page.getByRole("button", { name: "Giao bài tập", exact: true }).click();
	const assignDialog = page.getByRole("dialog", {
		name: new RegExp(`Giao bài tập · ${CLASS_NAME}`),
	});
	await expect(assignDialog).toBeVisible();
	await expect(page.getByText("Bài đã giao lớp này")).toBeAttached();

	// 7b. Cancel via "Huỷ" button and Escape key returns cleanly without mutating
	await assignDialog.getByLabel("Tìm đề sẵn sàng").fill(PROMPT_TITLE);
	await assignDialog
		.getByRole("button", { name: new RegExp(PROMPT_TITLE) })
		.click();
	await assignDialog.getByRole("button", { name: "Huỷ", exact: true }).click();
	await expect(assignDialog).toBeHidden();
	await expect(page.getByText("Chưa giao bài nào cho lớp này.")).toBeVisible();

	await page.getByRole("button", { name: "Giao bài tập", exact: true }).click();
	await expect(assignDialog).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(assignDialog).toBeHidden();
	await expect(page.getByText("Chưa giao bài nào cho lớp này.")).toBeVisible();

	// Re-open cleanly (search reset) & verify ready vs draft prompts
	await page.getByRole("button", { name: "Giao bài tập", exact: true }).click();
	await expect(assignDialog).toBeVisible();
	await expect(assignDialog.getByLabel("Tìm đề sẵn sàng")).toHaveValue("");

	// Picker shows ready prompt, but DOES NOT show draft prompt
	await expect(assignDialog.getByText(PROMPT_TITLE)).toBeVisible();
	await expect(assignDialog.getByText("QC-208 Draft Prompt")).toHaveCount(0);

	// Select ready prompt
	await assignDialog
		.getByRole("button", { name: new RegExp(PROMPT_TITLE) })
		.click();

	// Preview bar appears when selected & action bar copy reflects selection
	await expect(assignDialog.getByText("Xem trước phía học viên")).toBeVisible();
	await expect(assignDialog.getByText("Giao cho 1 học viên")).toBeVisible();

	// 8. Submit assignment -> Modal closes immediately, toast shows, new item expanded at top
	await assignDialog
		.getByRole("button", { name: "Giao bài tập", exact: true })
		.click();
	await expect(assignDialog).toBeHidden();
	await expect(
		page.getByText(`Đã giao “${PROMPT_TITLE}” cho 1 học viên.`),
	).toBeVisible();
	await expect(page.getByText("Bài đã giao lớp này")).toBeVisible();
	await expect(
		page.locator(".assign-item button[aria-expanded]").first(),
	).toHaveAttribute("aria-expanded", "true");
	await expect(
		page.locator("#assigned-list").getByText(PROMPT_TITLE),
	).toBeVisible();
	await expect(page.getByText("Đang mở").first()).toBeVisible();
	await expect(page.getByText("Chưa có bài nộp").first()).toBeVisible();
	await expect(page.getByText("Chưa nộp").first()).toBeVisible();

	// 11. Full reload keeps the assignment (tab resets to roster, switch to Bài tập)
	await page.reload();
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	await expect(page.getByText(PROMPT_TITLE)).toBeVisible();
	await expect(page.getByText("Đang mở").first()).toBeVisible();

	// 12. Go to /assignments → prompt has tag "Đã giao 1 lớp"
	await page.goto("/teacher/assignments");
	await expect(page.getByRole("heading", { name: PROMPT_TITLE })).toBeVisible();
	await expect(page.getByText("Đã giao 1 lớp").first()).toBeVisible();

	// 13. Return to class → reassign the SAME prompt to the SAME class
	await page.goto("/teacher/classes");
	await expect(page).toHaveURL(/\/classes$/);
	await page.getByText(CLASS_NAME).click();
	await expect(page).toHaveURL(/\/classes\/[a-zA-Z0-9_-]+$/);
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	await expect(
		page.getByRole("button", { name: "Giao bài tập", exact: true }),
	).toHaveCount(0);
	await page
		.getByRole("button", { name: "+ Giao bài tập", exact: true })
		.click();
	await expect(assignDialog).toBeVisible();

	// Pick same prompt → warning note appears
	await assignDialog
		.getByRole("button", { name: new RegExp(PROMPT_TITLE) })
		.click();
	await expect(
		assignDialog.getByText("Đề này đã giao lớp này, hạn"),
	).toBeVisible();
	await expect(
		assignDialog.getByText("Giao lại sẽ thêm lượt mới cho học viên đã chọn."),
	).toBeVisible();

	// Submit reassign
	await assignDialog
		.getByRole("button", { name: "Giao bài tập", exact: true })
		.click();
	await expect(assignDialog).toBeHidden();

	// Now there are 2 items in class assignments
	const items = page.locator(".assign-item");
	await expect(items).toHaveCount(2);

	// 14. Return to /assignments: tag MUST STILL BE "Đã giao 1 lớp" (distinct classId)
	await page.goto("/teacher/assignments");
	await expect(page.getByRole("heading", { name: PROMPT_TITLE })).toBeVisible();
	await expect(page.getByText("Đã giao 1 lớp").first()).toBeVisible();
	await expect(page.getByText("Đã giao 2 lớp")).toHaveCount(0);
});

test("#572 (en-US locale): dd/mm/yyyy typing without segment jump, calendar popover, 24h dueTime, 3 viewports + 320px reflow, and VN overdue transition", async ({
	browser,
	request,
}) => {
	const CLASS_NAME = "E2E 572 Lớp Hạn Nộp";
	const STUDENT_NAME = "QC-572 Học viên";
	const PROMPT_TITLE = "QC-572 Prompt Timed";

	const context = await browser.newContext({
		locale: "en-US",
		timezoneId: "America/New_York",
		baseURL: WEB_ORIGIN,
	});
	const page = await context.newPage();

	try {
		const teacherEmail = await signUpViaApi(page);
		await seedStudent({ teacherEmail, name: STUDENT_NAME });

		// Create class & activate student
		await page.getByText("Lớp học", { exact: true }).first().click();
		await page.getByRole("button", { name: "+ Tạo lớp" }).click();
		const classDialog = page.getByRole("dialog");
		await classDialog.getByLabel("Tên lớp *").fill(CLASS_NAME);
		await classDialog
			.getByRole("button", { name: "Writing", exact: true })
			.click();
		await classDialog.getByRole("button", { name: "T2", exact: true }).click();
		await classDialog
			.getByRole("button", { name: "Tạo lớp", exact: true })
			.click();
		await expect(classDialog).toBeHidden();

		await page.getByText(CLASS_NAME).click();
		await page.getByRole("tab", { name: "Học viên", exact: true }).click();
		await page.getByRole("button", { name: "+ Thêm học viên vào lớp" }).click();
		const enrollDialog = page.getByRole("dialog");
		await enrollDialog.getByRole("option", { name: STUDENT_NAME }).click();
		await enrollDialog
			.getByRole("button", { name: "Lưu", exact: true })
			.click();
		await expect(enrollDialog).toBeHidden();
		await page.getByRole("button", { name: "Kích hoạt" }).click();
		const confirmModal = page
			.getByRole("dialog")
			.filter({ hasText: "Kích hoạt học viên?" });
		await expect(confirmModal).toBeVisible();
		await confirmModal.getByRole("button", { name: "Kích hoạt" }).click();
		await expect(confirmModal).toBeHidden();

		// Create 1 ready prompt
		await page.goto("/teacher/assignments/new");
		await selectWritingTask2(page);
		await page.getByLabel("Tiêu đề").fill(PROMPT_TITLE);
		await fillRichEditor(
			page,
			"Nội dung đề",
			"Discuss both views and give your own opinion.",
		);
		await page
			.getByRole("button", { name: "Lưu vào ngân hàng" })
			.first()
			.click();
		await expect(
			page.getByRole("heading", { name: "Đã thêm vào ngân hàng" }),
		).toBeVisible();

		// Navigate to class assign modal
		await page.goto("/teacher/classes");
		await page.getByText(CLASS_NAME).click();
		await page
			.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
			.click();
		await page
			.getByRole("button", { name: "Giao bài tập", exact: true })
			.click();
		const assignDialog = page.getByRole("dialog", {
			name: new RegExp(`Giao bài tập · ${CLASS_NAME}`),
		});
		const calendarDialog = page.locator(
			"[data-base-ui-portal] [role='dialog']",
		);
		await expect(assignDialog).toBeVisible();
		await assignDialog
			.getByRole("button", { name: new RegExp(PROMPT_TITLE) })
			.click();

		const dueInput = assignDialog.locator("#assignment-due-input");
		const calendarBtn = assignDialog.getByRole("button", { name: "Chọn ngày" });
		const dueTimeInput = assignDialog.locator("#assignment-due-time-input");

		// 1. Keyboard focus order & Escape closes calendar popover WITHOUT closing Modal
		await dueInput.focus();
		await expect(dueInput).toBeFocused();
		await page.keyboard.press("Tab");
		await expect(calendarBtn).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(calendarDialog).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(calendarDialog).toBeHidden();
		await expect(assignDialog).toBeVisible();
		await expect(calendarBtn).toBeFocused();
		await page.keyboard.press("Tab");
		await expect(dueTimeInput).toBeFocused();

		// Clicking outer dark overlay while calendar popover is open must close ONLY calendar popover, keeping Modal open
		await calendarBtn.click();
		await expect(calendarDialog).toBeVisible();
		await page.mouse.click(5, 5);
		await expect(calendarDialog).toBeHidden();
		await expect(assignDialog).toBeVisible();

		// 2. Sequential typing under en-US locale: "06/11/2027" stays Nov 6 (never June 11)
		await dueInput.click();
		await dueInput.fill("");
		await dueInput.pressSequentially("06/11/2027");
		await expect(dueInput).toHaveValue("06/11/2027");
		await expect(
			assignDialog.getByTestId("assignment-due-preview"),
		).toContainText("Thứ Bảy, 06/11/2027");

		// 3. 8-digit typing "09112027" never jumps segments ("10/09"); normalizes on blur
		await dueInput.fill("");
		await dueInput.pressSequentially("09112027");
		await dueInput.blur();
		await expect(dueInput).toHaveValue("09/11/2027");

		await dueTimeInput.fill("17:30");
		await dueTimeInput.blur();
		await expect(
			assignDialog.getByTestId("assignment-due-preview"),
		).toContainText("09/11/2027 lúc 17:30 (giờ Việt Nam)");

		// 4. Calendar popover opens on November 2027 & picking Nov 15 updates input + preview
		await calendarBtn.click();
		await expect(calendarDialog.getByText("Tháng 11, 2027")).toBeVisible();
		await calendarDialog.getByRole("button", { name: "15/11/2027" }).click();
		await expect(dueInput).toHaveValue("15/11/2027");
		await expect(
			assignDialog.getByTestId("assignment-due-preview"),
		).toContainText("15/11/2027 lúc 17:30 (giờ Việt Nam)");

		// 5. REVIEW.md: 3 viewports (1440×900, 768×1024, 375×812) + 320px reflow across light & dark
		const shotDir = "/tmp/572-screenshots";
		mkdirSync(shotDir, { recursive: true });
		const viewports = [
			{ name: "1440x900", width: 1440, height: 900, capture: true },
			{ name: "768x1024", width: 768, height: 1024, capture: true },
			{ name: "375x812", width: 375, height: 812, capture: true },
			{ name: "320x812", width: 320, height: 812, capture: false },
		] as const;

		for (const vp of viewports) {
			await page.setViewportSize({ width: vp.width, height: vp.height });
			for (const theme of ["light", "dark"] as const) {
				await page.evaluate((t) => {
					if (t === "dark") {
						window.localStorage.setItem("theme", "dark");
						document.documentElement.classList.add("dark");
					} else {
						window.localStorage.removeItem("theme");
						document.documentElement.classList.remove("dark");
					}
				}, theme);
				const hasDark = await page.evaluate(() =>
					document.documentElement.classList.contains("dark"),
				);
				expect(hasDark).toBe(theme === "dark");

				const overflowClosed = await page.evaluate(
					() => document.documentElement.scrollWidth > window.innerWidth,
				);
				expect(overflowClosed).toBe(false);
				const modalOverflow = await assignDialog.evaluate(
					(el) => el.scrollWidth > el.clientWidth + 1,
				);
				expect(modalOverflow).toBe(false);
				await assignDialog
					.getByLabel("Tìm đề sẵn sàng")
					.scrollIntoViewIfNeeded();
				if (vp.capture) {
					await page.screenshot({
						path: `${shotDir}/assign-form-${vp.name}-${theme}.png`,
					});
				}

				await calendarBtn.click();
				await expect(calendarDialog).toBeVisible();
				const overflowOpen = await page.evaluate(
					() => document.documentElement.scrollWidth > window.innerWidth,
				);
				expect(overflowOpen).toBe(false);

				if (vp.capture) {
					await page.screenshot({
						path: `${shotDir}/assign-calendar-${vp.name}-${theme}.png`,
					});
				}

				await page.keyboard.press("Escape");
				await expect(calendarDialog).toBeHidden();
				await expect(assignDialog).toBeVisible();
			}
		}

		await page.setViewportSize({ width: 1280, height: 800 });
		await page.evaluate(() => {
			window.localStorage.removeItem("theme");
			document.documentElement.classList.remove("dark");
		});

		// 6. Submit assignment and capture created assignmentId
		const createResPromise = page.waitForResponse(
			(r) =>
				r.url().includes("/api/classes/") &&
				r.url().endsWith("/assignments") &&
				r.request().method() === "POST",
		);
		await assignDialog
			.getByRole("button", { name: "Giao bài tập", exact: true })
			.click();
		const createRes = await createResPromise;
		expect(createRes.status()).toBe(201);
		const { id: assignmentId } = (await createRes.json()) as { id: string };
		expect(assignmentId).toBeTruthy();

		await expect(assignDialog).toBeHidden();
		await expect(page.getByText(/Hạn 17:30 15\/11\/2027/)).toBeVisible();
		await expect(page.getByText("Đang mở").first()).toBeVisible();
		await expect(
			page.locator("#assigned-list button[aria-expanded]").first(),
		).toHaveAttribute("aria-expanded", "true");
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.evaluate(() => {
			window.localStorage.removeItem("theme");
			document.documentElement.classList.remove("dark");
		});
		await page.screenshot({
			path: `${shotDir}/class-assigned-list-1440x900-light.png`,
		});
		for (const vp of [
			{ name: "1440x900", width: 1440, height: 900 },
			{ name: "768x1024", width: 768, height: 1024 },
			{ name: "375x812", width: 375, height: 812 },
			{ name: "320x812", width: 320, height: 812 },
		] as const) {
			await page.setViewportSize({ width: vp.width, height: vp.height });
			for (const theme of ["light", "dark"] as const) {
				await page.evaluate((t) => {
					if (t === "dark") {
						window.localStorage.setItem("theme", "dark");
						document.documentElement.classList.add("dark");
					} else {
						window.localStorage.removeItem("theme");
						document.documentElement.classList.remove("dark");
					}
				}, theme);
				const listOverflow = await page.evaluate(
					() => document.documentElement.scrollWidth > window.innerWidth,
				);
				expect(listOverflow).toBe(false);
			}
		}
		await page.evaluate(() => {
			window.localStorage.removeItem("theme");
			document.documentElement.classList.remove("dark");
		});
		await page.setViewportSize({ width: 1280, height: 800 });

		// 7. Shift due_at to 1 minute ago -> verify immediate VN overdue transition
		const shiftRes = await request.post(
			`${API_ORIGIN}/__e2e/study-pack-shift`,
			{
				data: {
					assignmentId,
					dueAtMs: Date.now() - 60_000,
				},
			},
		);
		expect(shiftRes.ok()).toBe(true);
		expect(await shiftRes.json()).toMatchObject({ ok: true, rowsAffected: 1 });

		await page.reload();
		await page
			.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
			.click();
		await expect(page.getByText("Quá hạn").first()).toBeVisible();
		await expect(page.getByText("Chưa nộp · quá hạn").first()).toBeVisible();
		await expect(page.getByText("15/11/2027")).toHaveCount(0);
	} finally {
		await context.close();
	}
});

test("late activation auto-backfills class assignment (0/1 → 0/2 + Student Portal 200), overdue unsubmitted warns on dashboard grading card, and supplemental assign adds late joiner", async ({
	page,
	browser,
	request,
}) => {
	const CLASS_NAME = "E2E Lớp Backfill & Chấm bài";
	const STUDENT_1 = "Leah Học viên 1";
	const STUDENT_2 = "Alex Học viên 2";
	const STUDENT_3 = "Maya Học viên 3";
	const PROMPT_TITLE = "Bài kiểm nhanh GrammarI";
	const DAY_LABELS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"] as const;
	// Pick tomorrow's Vietnam weekday so today has 0 pending attendance sessions (openTasks === 0).
	const tomorrowWeekdayLabel =
		DAY_LABELS[vnWeekdayMon0(isoInDaysFromTodayVN(1))];

	const teacherEmail = await signUpViaApi(page);
	const st2Email = `alex-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@student.local`;
	await seedStudent({ teacherEmail, name: STUDENT_1 });
	await seedStudent({
		teacherEmail,
		name: STUDENT_2,
		email: st2Email,
		onboarded: true,
	});
	await seedStudent({ teacherEmail, name: STUDENT_3 });
	await seedUserViaE2e(request, {
		email: st2Email,
		name: STUDENT_2,
		role: "student",
		emailVerified: true,
	});

	// 1. Create class scheduled on a non-today Vietnam weekday
	await page.getByText("Lớp học", { exact: true }).first().click();
	await page.getByRole("button", { name: "+ Tạo lớp" }).click();
	const classDialog = page.getByRole("dialog");
	await classDialog.getByLabel("Tên lớp *").fill(CLASS_NAME);
	await classDialog
		.getByRole("button", { name: "Writing", exact: true })
		.click();
	await classDialog
		.getByRole("button", { name: tomorrowWeekdayLabel, exact: true })
		.click();
	await classDialog
		.getByRole("button", { name: "Tạo lớp", exact: true })
		.click();
	await expect(classDialog).toBeHidden();

	// 2. Enroll HV1 (active) and HV2 (stays invited)
	await page.getByText(CLASS_NAME).click();
	await page.getByRole("tab", { name: "Học viên", exact: true }).click();
	await page.getByRole("button", { name: "+ Thêm học viên vào lớp" }).click();
	let enrollDialog = page.getByRole("dialog");
	await enrollDialog.getByRole("option", { name: STUDENT_1 }).click();
	await enrollDialog.getByRole("button", { name: "Lưu", exact: true }).click();
	await expect(enrollDialog).toBeHidden();

	await page.getByRole("button", { name: "Kích hoạt" }).click();
	const confirmModal = page
		.getByRole("dialog")
		.filter({ hasText: "Kích hoạt học viên?" });
	await expect(confirmModal).toBeVisible();
	await confirmModal.getByRole("button", { name: "Kích hoạt" }).click();
	await expect(confirmModal).toBeHidden();
	await expect(page.getByText("Đang học")).toBeVisible();

	await page.getByRole("button", { name: "+ Thêm học viên vào lớp" }).click();
	enrollDialog = page.getByRole("dialog");
	await enrollDialog.getByRole("option", { name: STUDENT_2 }).click();
	await enrollDialog.getByRole("button", { name: "Lưu", exact: true }).click();
	await expect(enrollDialog).toBeHidden();

	// 3. Create 1 ready prompt
	await page.goto("/teacher/assignments/new");
	await selectWritingTask2(page);
	await page.getByLabel("Tiêu đề").fill(PROMPT_TITLE);
	await fillRichEditor(
		page,
		"Nội dung đề",
		"Complete the grammar review and write a short paragraph.",
	);
	await page.getByRole("button", { name: "Lưu vào ngân hàng" }).first().click();
	await expect(
		page.getByRole("heading", { name: "Đã thêm vào ngân hàng" }),
	).toBeVisible();

	// 4. Open class -> Assign prompt -> verify invited student notice -> initially 0/1 đã nộp
	await page.goto("/teacher/classes");
	await page.getByText(CLASS_NAME).click();
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	await page.getByRole("button", { name: "Giao bài tập", exact: true }).click();
	const assignDialog = page.getByRole("dialog", {
		name: new RegExp(`Giao bài tập · ${CLASS_NAME}`),
	});
	await expect(assignDialog).toBeVisible();
	await expect(
		assignDialog.getByTestId("assign-modal-invited-notice"),
	).toContainText(
		"Còn 1 học viên đang chờ xác nhận — sẽ tự nhận bài khi kích hoạt trước hạn nộp.",
	);

	await assignDialog
		.getByRole("button", { name: new RegExp(PROMPT_TITLE) })
		.click();
	const createResPromise = page.waitForResponse(
		(r) =>
			r.url().includes("/api/classes/") &&
			r.url().endsWith("/assignments") &&
			r.request().method() === "POST",
	);
	await assignDialog
		.getByRole("button", { name: "Giao bài tập", exact: true })
		.click();
	const createRes = await createResPromise;
	expect(createRes.status()).toBe(201);
	const { id: assignmentId } = (await createRes.json()) as { id: string };
	await expect(assignDialog).toBeHidden();
	await expect(page.locator("#assigned-list")).toContainText("0/1 đã nộp");

	// 5. Activate HV2 -> denominator auto-updates to 0/2 đã nộp & HV2 opens quiz with 200
	await page.getByRole("tab", { name: "Học viên", exact: true }).click();
	await page.getByRole("button", { name: "Kích hoạt" }).click();
	await expect(confirmModal).toBeVisible();
	await confirmModal.getByRole("button", { name: "Kích hoạt" }).click();
	await expect(confirmModal).toBeHidden();

	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	await expect(page.locator("#assigned-list")).toContainText("0/2 đã nộp");
	await expect(page.locator("#assigned-list")).toContainText(STUDENT_1);
	await expect(page.locator("#assigned-list")).toContainText(STUDENT_2);

	const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
	try {
		const signInRes = await studentContext.request.post(
			`${API_ORIGIN}/api/auth/sign-in/email`,
			{
				headers: {
					"Content-Type": "application/json",
					Origin: LMS_ORIGIN,
				},
				data: {
					email: st2Email,
					password: "password-8chars",
				},
			},
		);
		expect(signInRes.status()).toBe(200);

		const quizRes = await studentContext.request.get(
			`${API_ORIGIN}/api/student/assignments/${assignmentId}/quiz`,
			{ headers: { Origin: LMS_ORIGIN } },
		);
		expect(quizRes.status()).toBe(200);
	} finally {
		await studentContext.close();
	}

	// 6. Shift due_at into the past -> verify Dashboard Card 2 & Hero summary
	const shiftRes = await request.post(`${API_ORIGIN}/__e2e/study-pack-shift`, {
		data: {
			assignmentId,
			dueAtMs: Date.now() - 60_000,
		},
	});
	expect(shiftRes.ok()).toBe(true);

	await page.goto("/teacher/dashboard");
	const gradingCard = page.getByTestId("reminder-card-grading");
	await expect(gradingCard).toBeVisible();
	await expect(gradingCard).toContainText("Không còn bài quá hạn chấm");
	await expect(gradingCard).not.toContainText("Đã hoàn tất hôm nay");
	await expect(
		gradingCard.getByTestId("reminder-card-grading-overdue-unsubmitted"),
	).toContainText("Còn 2 bài quá hạn chưa nộp (2 học viên)");

	const heroSummary = page.getByTestId("dashboard-hero-summary");
	await expect(heroSummary).toContainText("Còn 2 học viên cần kiểm tra.");
	await expect(heroSummary).not.toContainText("Mọi việc hôm nay đã xong.");

	// 7. Enroll & activate HV3 AFTER deadline -> shows "Giao 2/3 HV" + "Giao bổ sung" -> click -> 0/3 đã nộp
	await page.goto("/teacher/classes");
	await page.getByText(CLASS_NAME).click();
	await page.getByRole("tab", { name: "Học viên", exact: true }).click();
	await page.getByRole("button", { name: "+ Thêm học viên vào lớp" }).click();
	enrollDialog = page.getByRole("dialog");
	await enrollDialog.getByRole("option", { name: STUDENT_3 }).click();
	await enrollDialog.getByRole("button", { name: "Lưu", exact: true }).click();
	await expect(enrollDialog).toBeHidden();

	await page.getByRole("button", { name: "Kích hoạt" }).click();
	await expect(confirmModal).toBeVisible();
	await confirmModal.getByRole("button", { name: "Kích hoạt" }).click();
	await expect(confirmModal).toBeHidden();

	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	const assignedList = page.locator("#assigned-list");
	await expect(assignedList).toContainText("0/2 đã nộp");
	await expect(assignedList).toContainText("Giao 2/3 HV");
	await expect(assignedList).toContainText("Còn 1 học viên chưa được giao");
	const addTargetsBtn = assignedList.getByRole("button", {
		name: "Giao bổ sung",
	});
	await expect(addTargetsBtn).toBeVisible();
	await addTargetsBtn.click();

	await expect(assignedList).toContainText("0/3 đã nộp");
	await expect(assignedList).toContainText(STUDENT_3);
	await expect(
		assignedList.getByRole("button", { name: "Giao bổ sung" }),
	).toHaveCount(0);
});

test("#982: checkbox học viên bấm trực tiếp không bị span chặn, hoạt động bàn phím, và Chọn tất cả 3 trạng thái", async ({
	page,
}) => {
	const CLASS_NAME = "E2E 982 Lớp Checkbox";
	const STUDENT_1 = "An Học viên 1";
	const STUDENT_2 = "Bình Học viên 2";
	const PROMPT_TITLE = "QC-982 Prompt Checkbox";

	const teacherEmail = await signUpViaApi(page);
	await seedStudent({ teacherEmail, name: STUDENT_1 });
	await seedStudent({ teacherEmail, name: STUDENT_2 });

	// 1. Tạo lớp
	await page.getByText("Lớp học", { exact: true }).first().click();
	await page.getByRole("button", { name: "+ Tạo lớp" }).click();
	const classDialog = page.getByRole("dialog");
	await classDialog.getByLabel("Tên lớp *").fill(CLASS_NAME);
	await classDialog
		.getByRole("button", { name: "Writing", exact: true })
		.click();
	await classDialog.getByRole("button", { name: "T2", exact: true }).click();
	await classDialog
		.getByRole("button", { name: "Tạo lớp", exact: true })
		.click();
	await expect(classDialog).toBeHidden();

	// 2. Enroll & kích hoạt đúng thứ tự An trước -> Bình sau (khớp classGroup.studentIds)
	await page.getByText(CLASS_NAME).click();
	await page.getByRole("tab", { name: "Học viên", exact: true }).click();
	const confirmModal = page
		.getByRole("dialog")
		.filter({ hasText: "Kích hoạt học viên?" });

	for (const studentName of [STUDENT_1, STUDENT_2]) {
		await page.getByRole("button", { name: "+ Thêm học viên vào lớp" }).click();
		const enrollDialog = page.getByRole("dialog");
		await enrollDialog.getByRole("option", { name: studentName }).click();
		await enrollDialog
			.getByRole("button", { name: "Lưu", exact: true })
			.click();
		await expect(enrollDialog).toBeHidden();

		await page.getByRole("button", { name: "Kích hoạt" }).first().click();
		await expect(confirmModal).toBeVisible();
		await confirmModal.getByRole("button", { name: "Kích hoạt" }).click();
		await expect(confirmModal).toBeHidden();
	}

	// 3. Tạo 1 đề ready
	await page.goto("/teacher/assignments/new");
	await selectWritingTask2(page);
	await page.getByLabel("Tiêu đề").fill(PROMPT_TITLE);
	await fillRichEditor(
		page,
		"Nội dung đề",
		"Some people believe public libraries are essential.",
	);
	await page.getByRole("button", { name: "Lưu vào ngân hàng" }).first().click();
	await expect(
		page.getByRole("heading", { name: "Đã thêm vào ngân hàng" }),
	).toBeVisible();

	// 4. Mở hộp thoại Giao bài tập
	await page.goto("/teacher/classes");
	await page.getByText(CLASS_NAME).click();
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	await page.getByRole("button", { name: "Giao bài tập", exact: true }).click();
	const assignDialog = page.getByRole("dialog", {
		name: new RegExp(`Giao bài tập · ${CLASS_NAME}`),
	});
	await expect(assignDialog).toBeVisible();

	const selectAll = assignDialog.getByRole("checkbox", {
		name: "Chọn tất cả",
		exact: true,
	});
	const scopeBadge = assignDialog.getByTestId("assign-students-scope-badge");
	const submitBtn = assignDialog.getByRole("button", {
		name: "Giao bài tập",
		exact: true,
	});
	await expect(selectAll).toBeVisible();
	await expect(selectAll).toBeChecked();
	await expect(scopeBadge).toHaveText("Cả lớp");
	await expect(assignDialog.getByText("(2/2)")).toBeVisible();

	// Chọn đề sẵn sàng trước để kiểm chứng disabled tại (0/2) phản ánh đúng studentsOk === false
	await assignDialog
		.getByRole("button", { name: new RegExp(PROMPT_TITLE) })
		.click();
	await expect(submitBtn).toBeEnabled();

	// 5. Kiểm chứng accessible name sạch (không dính Avatar) và hit-test tâm checkbox trúng INPUT
	const st1Checkbox = assignDialog.getByRole("checkbox", {
		name: STUDENT_1,
		exact: true,
	});
	const st2Checkbox = assignDialog.getByRole("checkbox", {
		name: STUDENT_2,
		exact: true,
	});
	await st2Checkbox.scrollIntoViewIfNeeded();
	const st2Box = await st2Checkbox.boundingBox();
	expect(st2Box).not.toBeNull();
	if (!st2Box) throw new Error("Missing bounding box for st2Checkbox");
	expect(st2Box.width).toBeGreaterThanOrEqual(16);
	expect(st2Box.height).toBeGreaterThanOrEqual(16);

	const hitResult = await page.evaluate(
		({ cx, cy }) => {
			const el = document.elementFromPoint(cx, cy);
			return {
				tagName: el?.tagName ?? null,
				type: el instanceof HTMLInputElement ? el.type : null,
			};
		},
		{
			cx: st2Box.x + st2Box.width / 2,
			cy: st2Box.y + st2Box.height / 2,
		},
	);
	expect(hitResult).toEqual({ tagName: "INPUT", type: "checkbox" });

	// 6. Bỏ tick trực tiếp (KHÔNG force: true) -> indeterminate + Chọn lọc
	await st2Checkbox.uncheck();
	await expect(st2Checkbox).not.toBeChecked();
	await expect(selectAll).not.toBeChecked();
	await expect(selectAll).toHaveJSProperty("indeterminate", true);
	await expect(selectAll).toHaveAttribute("aria-checked", "mixed");
	await expect(scopeBadge).toHaveText("Chọn lọc");
	await expect(assignDialog.getByText("(1/2)")).toBeVisible();

	// 7. Điều hướng bàn phím (Tab + Space) qua 3 trạng thái
	await selectAll.focus();
	await expect(selectAll).toBeFocused();
	await page.keyboard.press("Space");
	await expect(selectAll).toBeChecked();
	await expect(selectAll).toHaveJSProperty("indeterminate", false);
	await expect(scopeBadge).toHaveText("Cả lớp");
	await expect(submitBtn).toBeEnabled();

	await page.keyboard.press("Space");
	await expect(selectAll).not.toBeChecked();
	await expect(selectAll).toHaveJSProperty("indeterminate", false);
	await expect(scopeBadge).toHaveText("Chưa chọn");
	await expect(assignDialog.getByText("(0/2)")).toBeVisible();
	await expect(assignDialog.getByText("Chưa chọn học viên")).toBeVisible();
	await expect(submitBtn).toBeDisabled();

	await page.keyboard.press("Tab");
	await expect(st1Checkbox).toBeFocused();
	await page.keyboard.press("Space");
	await expect(st1Checkbox).toBeChecked();
	await expect(selectAll).toHaveJSProperty("indeterminate", true);
	await expect(selectAll).toHaveAttribute("aria-checked", "mixed");
	await expect(scopeBadge).toHaveText("Chọn lọc");
	await expect(assignDialog.getByText("(1/2)")).toBeVisible();
	await expect(submitBtn).toBeEnabled();

	// 8. Kiểm tra reflow 4 viewport × 2 theme Light/Dark + chụp 6 ảnh POT opt-in
	const capturePot = process.env.CAPTURE_POT_982 === "1";
	const potDir = resolve(REPO_ROOT, "plans/reports");
	if (capturePot) {
		mkdirSync(potDir, { recursive: true });
	}
	const studentsFieldset = assignDialog.locator(
		'fieldset[aria-labelledby="assignment-students-heading"]',
	);
	const modalBody = assignDialog.locator("> div.overflow-y-auto");
	const studentScrollList = studentsFieldset.locator(".overflow-y-auto");

	for (const vp of [
		{ name: "1440x900", width: 1440, height: 900, capture: true },
		{ name: "768x1024", width: 768, height: 1024, capture: true },
		{ name: "375x812", width: 375, height: 812, capture: true },
		{ name: "320x812", width: 320, height: 812, capture: false },
	] as const) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		for (const theme of ["light", "dark"] as const) {
			await page.evaluate((t) => {
				if (t === "dark") {
					window.localStorage.setItem("theme", "dark");
					document.documentElement.classList.add("dark");
				} else {
					window.localStorage.removeItem("theme");
					document.documentElement.classList.remove("dark");
				}
			}, theme);
			const hasDark = await page.evaluate(() =>
				document.documentElement.classList.contains("dark"),
			);
			expect(hasDark).toBe(theme === "dark");

			await studentsFieldset.scrollIntoViewIfNeeded();
			const docOverflow = await page.evaluate(
				() => document.documentElement.scrollWidth > window.innerWidth,
			);
			expect(docOverflow).toBe(false);
			const dialogOverflow = await assignDialog.evaluate(
				(el) => el.scrollWidth > el.clientWidth + 1,
			);
			expect(dialogOverflow).toBe(false);
			const bodyOverflow = await modalBody.evaluate(
				(el) => el.scrollWidth > el.clientWidth + 1,
			);
			expect(bodyOverflow).toBe(false);
			const listOverflow = await studentScrollList.evaluate(
				(el) => el.scrollWidth > el.clientWidth + 1,
			);
			expect(listOverflow).toBe(false);

			if (capturePot && vp.capture) {
				await page.screenshot({
					path: resolve(potDir, `982-assign-modal-${vp.name}-${theme}.png`),
				});
			}
		}
	}

	await page.evaluate(() => {
		window.localStorage.removeItem("theme");
		document.documentElement.classList.remove("dark");
	});
	await page.setViewportSize({ width: 1280, height: 800 });

	// 9. Giao chọn lọc (1/2 học viên) -> kiểm chứng payload targetScope: "selected" & danh sách đã giao
	const createResPromise = page.waitForResponse(
		(r) =>
			r.url().includes("/api/classes/") &&
			r.url().endsWith("/assignments") &&
			r.request().method() === "POST",
	);
	await submitBtn.click();
	const createRes = await createResPromise;
	expect(createRes.status()).toBe(201);
	const submittedBody = createRes.request().postDataJSON() as {
		studentIds?: string[];
		targetScope?: string;
	} | null;
	expect(submittedBody).not.toBeNull();
	expect(submittedBody?.studentIds).toHaveLength(1);
	expect(submittedBody?.targetScope).toBe("selected");

	await expect(assignDialog).toBeHidden();
	await expect(
		page.getByText(`Đã giao “${PROMPT_TITLE}” cho 1 học viên.`),
	).toBeVisible();
	const assignedList = page.locator("#assigned-list");
	const assignedRows = assignedList.locator(".sub-row");
	const missingBanner = assignedList.locator(
		'[data-testid^="assign-missing-students-"]',
	);
	await expect(assignedList).toContainText("0/1 đã nộp");
	await expect(assignedList).toContainText("Giao 1/2 HV");
	await expect(assignedRows).toHaveCount(1);
	await expect(
		assignedRows.getByText(STUDENT_1, { exact: true }),
	).toBeVisible();
	await expect(assignedRows.getByText(STUDENT_2)).toHaveCount(0);
	await expect(missingBanner).toContainText(
		`Còn 1 học viên chưa được giao: ${STUDENT_2}`,
	);
	await expect(
		missingBanner.getByRole("button", { name: "Giao bổ sung", exact: true }),
	).toBeVisible();
});

test("assigned homework section displays full titles, metadata, tags, and progress bar without overlap or truncation across narrow and small viewports", async ({
	page,
}) => {
	const CLASS_NAME = "E2E Lớp Bố Cục Bài Tập";
	const STUDENT_1 = "Nguyễn Trần Minh Anh";
	const STUDENT_2 = "Lê Hoàng Gia Bảo";
	const LONG_PROMPT_1 =
		"Lesson 1 Homework 5.1 – Reading Passage & Vocabulary Extended Review";
	const LONG_PROMPT_2 =
		"Mindset Task 2 – Academic Essay & Supporting Arguments Practice";
	const DAY_LABELS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"] as const;
	const todayISO = isoInDaysFromTodayVN(0);
	const todayLabel = DAY_LABELS[vnWeekdayMon0(todayISO)];

	const teacherEmail = await signUpViaApi(page);
	await seedStudent({ teacherEmail, name: STUDENT_1 });
	await seedStudent({ teacherEmail, name: STUDENT_2 });

	// 1. Tạo lớp có lịch hôm nay để có buổi học gắn vào bài giao
	await page.getByText("Lớp học", { exact: true }).first().click();
	await page.getByRole("button", { name: "+ Tạo lớp" }).click();
	const classDialog = page.getByRole("dialog");
	await classDialog.getByLabel("Tên lớp *").fill(CLASS_NAME);
	await classDialog
		.getByRole("button", { name: "Writing", exact: true })
		.click();
	await classDialog
		.getByRole("button", { name: todayLabel, exact: true })
		.click();
	await classDialog
		.getByRole("button", { name: "Tạo lớp", exact: true })
		.click();
	await expect(classDialog).toBeHidden();

	// 2. Thêm và kích hoạt 2 học viên
	await page.getByText(CLASS_NAME).click();
	await page.getByRole("tab", { name: "Học viên", exact: true }).click();
	const confirmModal = page
		.getByRole("dialog")
		.filter({ hasText: "Kích hoạt học viên?" });

	for (const studentName of [STUDENT_1, STUDENT_2]) {
		await page.getByRole("button", { name: "+ Thêm học viên vào lớp" }).click();
		const enrollDialog = page.getByRole("dialog");
		await enrollDialog.getByRole("option", { name: studentName }).click();
		await enrollDialog
			.getByRole("button", { name: "Lưu", exact: true })
			.click();
		await expect(enrollDialog).toBeHidden();

		await page.getByRole("button", { name: "Kích hoạt" }).first().click();
		await expect(confirmModal).toBeVisible();
		await confirmModal.getByRole("button", { name: "Kích hoạt" }).click();
		await expect(confirmModal).toBeHidden();
	}

	// 3. Tạo 2 đề có tiêu đề dài trong ngân hàng
	for (const promptTitle of [LONG_PROMPT_1, LONG_PROMPT_2]) {
		await page.goto("/teacher/assignments/new");
		await selectWritingTask2(page);
		await page.getByLabel("Tiêu đề").fill(promptTitle);
		await fillRichEditor(
			page,
			"Nội dung đề",
			`Detailed instructions for ${promptTitle}.`,
		);
		await page
			.getByRole("button", { name: "Lưu vào ngân hàng" })
			.first()
			.click();
		await expect(
			page.getByRole("heading", { name: "Đã thêm vào ngân hàng" }),
		).toBeVisible();
	}

	// 4. Thêm 1 buổi học thủ công để có buổi gắn vào bài tập, rồi giao bài 1 (23:59) và bài 2 (gắn buổi, 21:00, chọn lọc 1/2 HV)
	await page.goto("/teacher/classes");
	await page.getByText(CLASS_NAME).click();
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();

	await page
		.getByRole("button", { name: "+ Thêm buổi học", exact: true })
		.first()
		.click();
	const addSessionDialog = page.getByRole("dialog", {
		name: "Thêm buổi học thủ công",
	});
	await expect(addSessionDialog).toBeVisible();
	await addSessionDialog
		.getByLabel("Chủ đề buổi học *")
		.fill("Buổi 1: Reading & Writing");
	await addSessionDialog
		.getByRole("button", { name: "Thêm buổi học", exact: true })
		.click();
	await expect(addSessionDialog).toBeHidden();

	await page.getByRole("button", { name: "Giao bài tập", exact: true }).click();
	const assignDialog = page.getByRole("dialog", {
		name: new RegExp(`Giao bài tập · ${CLASS_NAME}`),
	});
	await expect(assignDialog).toBeVisible();
	await assignDialog
		.getByRole("button", { name: new RegExp(LONG_PROMPT_1) })
		.click();
	await assignDialog
		.getByRole("button", { name: "Một tuần", exact: true })
		.click();
	await assignDialog.locator("#assignment-due-time-input").fill("23:59");
	await assignDialog
		.getByRole("button", { name: "Giao bài tập", exact: true })
		.click();
	await expect(assignDialog).toBeHidden();

	await page
		.getByRole("button", { name: "+ Giao bài tập", exact: true })
		.click();
	await expect(assignDialog).toBeVisible();
	await assignDialog
		.getByRole("button", { name: new RegExp(LONG_PROMPT_2) })
		.click();
	await assignDialog
		.getByRole("button", { name: "Một tuần", exact: true })
		.click();
	await assignDialog.locator("#assignment-due-time-input").fill("21:00");
	await assignDialog
		.locator("#assignment-session-select")
		.selectOption({ index: 1 });
	await assignDialog
		.getByRole("checkbox", { name: new RegExp(STUDENT_2) })
		.uncheck();
	await assignDialog
		.getByRole("button", { name: "Giao bài tập", exact: true })
		.click();
	await expect(assignDialog).toBeHidden();

	const assignedList = page.locator("#assigned-list");
	await expect(assignedList.locator("article.assign-item")).toHaveCount(2);
	await expect(assignedList).toContainText(LONG_PROMPT_1);
	await expect(assignedList).toContainText(LONG_PROMPT_2);
	await expect(assignedList).toContainText("Giao 1/2 HV");

	// 5. Kiểm tra hình học trên 5 viewports (bao gồm 1440/1280 cột 50% và 375/320 màn nhỏ) × 2 theme Light/Dark
	const potDirEnv = process.env.POT_SCREENSHOT_DIR;
	const potIssueNum = process.env.POT_ISSUE_NUM || "assigned-layout";
	const potDir = potDirEnv ? resolve(REPO_ROOT, potDirEnv) : null;
	if (potDir) {
		mkdirSync(potDir, { recursive: true });
	}

	const viewports = [
		{ name: "1440x900", width: 1440, height: 900, capture: true },
		{ name: "1280x800", width: 1280, height: 800, capture: true },
		{ name: "768x1024", width: 768, height: 1024, capture: true },
		{ name: "375x812", width: 375, height: 812, capture: true },
		{ name: "320x812", width: 320, height: 812, capture: false },
	] as const;

	const assignedSection = page.locator("section", {
		hasText: "Bài đã giao lớp này",
	});

	for (const vp of viewports) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		for (const theme of ["light", "dark"] as const) {
			await page.evaluate((t) => {
				if (t === "dark") {
					window.localStorage.setItem("theme", "dark");
					document.documentElement.classList.add("dark");
				} else {
					window.localStorage.removeItem("theme");
					document.documentElement.classList.remove("dark");
				}
			}, theme);

			await assignedSection.scrollIntoViewIfNeeded();

			const metrics = await page.evaluate(() => {
				const docOverflow =
					document.documentElement.scrollWidth > window.innerWidth;
				const list = document.querySelector("#assigned-list");
				const listOverflow = list
					? list.scrollWidth > list.clientWidth + 1
					: true;
				const items = Array.from(
					document.querySelectorAll("article.assign-item"),
				);

				const overlaps = (a: DOMRect, b: DOMRect) =>
					a.left < b.right - 1 &&
					a.right > b.left + 1 &&
					a.top < b.bottom - 1 &&
					a.bottom > b.top + 1;

				const itemErrors: string[] = [];
				for (const item of items) {
					if (item.scrollWidth > item.clientWidth + 1) {
						itemErrors.push(
							`item overflow ${item.scrollWidth} > ${item.clientWidth}`,
						);
					}
					const title = item.querySelector('[data-testid^="assign-title-"]');
					const meta = item.querySelector('[data-testid^="assign-meta-"]');
					const tags = item.querySelector('[data-testid^="assign-tags-"]');
					const progress = item.querySelector(
						'[data-testid^="assign-progress-"]',
					);
					const chevron = item.querySelector("svg.lucide-chevron-down");
					if (!title || !meta || !tags || !progress || !chevron) {
						itemErrors.push("missing expected layout element");
						continue;
					}
					const titleStyle = window.getComputedStyle(title);
					if (titleStyle.textOverflow === "ellipsis") {
						itemErrors.push("title still has text-overflow: ellipsis");
					}
					if (title.scrollWidth > title.clientWidth + 1) {
						itemErrors.push(
							`title overflow ${title.scrollWidth} > ${title.clientWidth}`,
						);
					}
					const progressRect = progress.getBoundingClientRect();
					if (progressRect.height < 4 || progressRect.width <= 20) {
						itemErrors.push(
							`progress bar hidden or too small (${progressRect.width}x${progressRect.height})`,
						);
					}

					const rects = [
						{ name: "title", rect: title.getBoundingClientRect() },
						{ name: "meta", rect: meta.getBoundingClientRect() },
						{ name: "tags", rect: tags.getBoundingClientRect() },
						{ name: "progress", rect: progressRect },
						{ name: "chevron", rect: chevron.getBoundingClientRect() },
					];
					for (let i = 0; i < rects.length; i++) {
						for (let j = i + 1; j < rects.length; j++) {
							const a = rects[i];
							const b = rects[j];
							if (a && b && overlaps(a.rect, b.rect)) {
								itemErrors.push(`overlap between ${a.name} and ${b.name}`);
							}
						}
					}
				}
				return {
					docOverflow,
					listOverflow,
					itemCount: items.length,
					itemErrors,
				};
			});

			expect(metrics.docOverflow).toBe(false);
			expect(metrics.listOverflow).toBe(false);
			expect(metrics.itemCount).toBe(2);
			expect(metrics.itemErrors).toEqual([]);

			if (potDir && vp.capture) {
				await page.screenshot({
					path: resolve(
						potDir,
						`${potIssueNum}-teacher-assigned-layout-${vp.name}-${theme}.png`,
					),
				});
			}
		}
	}

	await page.evaluate(() => {
		window.localStorage.removeItem("theme");
		document.documentElement.classList.remove("dark");
	});
});

test("#1217: recall unsubmitted duplicate assignment from class detail and bank history without blocking submitted or losing prompt", async ({
	page,
	browser,
	request,
}) => {
	const CLASS_NAME = "IELTS Bridge W5";
	const STUDENT_1 = "Minh Anh Recall";
	const STUDENT_2 = "Gia Bảo Recall";
	const PROMPT_DUP =
		"IELTS Bridge W5 · Writing Practice 1 – Advantages of Technology";
	const PROMPT_SUBMITTED =
		"IELTS Bridge W5 · Writing Homework – Technology & Education";
	const DAY_LABELS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"] as const;
	const todayLabel = DAY_LABELS[vnWeekdayMon0(isoInDaysFromTodayVN(0))];

	const teacherEmail = await signUpViaApi(page);
	const st1Email = `recall-st1-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@student.local`;
	await seedStudent({
		teacherEmail,
		name: STUDENT_1,
		email: st1Email,
		onboarded: true,
	});
	await seedStudent({ teacherEmail, name: STUDENT_2 });
	await seedUserViaE2e(request, {
		email: st1Email,
		name: STUDENT_1,
		role: "student",
		emailVerified: true,
	});

	// 1. Tạo lớp có lịch hôm nay + thêm & kích hoạt 2 học viên
	await page.getByText("Lớp học", { exact: true }).first().click();
	await page.getByRole("button", { name: "+ Tạo lớp" }).click();
	const classDialog = page.getByRole("dialog");
	await classDialog.getByLabel("Tên lớp *").fill(CLASS_NAME);
	await classDialog
		.getByRole("button", { name: "Writing", exact: true })
		.click();
	await classDialog
		.getByRole("button", { name: todayLabel, exact: true })
		.click();
	await classDialog
		.getByRole("button", { name: "Tạo lớp", exact: true })
		.click();
	await expect(classDialog).toBeHidden();

	await page.getByText(CLASS_NAME).click();
	await expect(page).toHaveURL(/\/classes\/[a-zA-Z0-9_-]+$/);
	const classUrl = page.url();

	await page.getByRole("tab", { name: "Học viên", exact: true }).click();
	for (const studentName of [STUDENT_1, STUDENT_2]) {
		await page.getByRole("button", { name: "+ Thêm học viên vào lớp" }).click();
		const enrollDialog = page.getByRole("dialog");
		await enrollDialog.getByRole("option", { name: studentName }).click();
		await enrollDialog
			.getByRole("button", { name: "Lưu", exact: true })
			.click();
		await expect(enrollDialog).toBeHidden();
	}
	// Kích hoạt STUDENT_2 (STUDENT_1 onboarded nhưng enrollment vẫn cần kích hoạt 2 lượt nếu chưa active)
	while ((await page.getByRole("button", { name: "Kích hoạt" }).count()) > 0) {
		await page.getByRole("button", { name: "Kích hoạt" }).first().click();
		const confirmModal = page
			.getByRole("dialog")
			.filter({ hasText: "Kích hoạt học viên?" });
		await expect(confirmModal).toBeVisible();
		await confirmModal.getByRole("button", { name: "Kích hoạt" }).click();
		await expect(confirmModal).toBeHidden();
	}

	// 2. Tạo 2 đề sẵn sàng trong Ngân hàng bài tập
	for (const promptTitle of [PROMPT_DUP, PROMPT_SUBMITTED]) {
		await page.goto("/teacher/assignments/new");
		await selectWritingTask2(page);
		await page.getByLabel("Tiêu đề").fill(promptTitle);
		await fillRichEditor(
			page,
			"Nội dung đề",
			`Write an academic paragraph for ${promptTitle}.`,
		);
		await page
			.getByRole("button", { name: "Lưu vào ngân hàng" })
			.first()
			.click();
		await expect(
			page.getByRole("heading", { name: "Đã thêm vào ngân hàng" }),
		).toBeVisible();
	}

	// 3. Giao PROMPT_DUP 2 lần (lượt trùng 0/2) + PROMPT_SUBMITTED 1 lần
	await page.goto(classUrl);
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();

	async function assignPrompt(promptTitle: string, isFirst: boolean) {
		await page
			.getByRole("button", {
				name: isFirst ? "Giao bài tập" : "+ Giao bài tập",
				exact: true,
			})
			.click();
		const assignDialog = page.getByRole("dialog", {
			name: new RegExp(`Giao bài tập · ${CLASS_NAME}`),
		});
		await expect(assignDialog).toBeVisible();
		await assignDialog.getByLabel("Tìm đề sẵn sàng").fill(promptTitle);
		await assignDialog
			.getByRole("button", { name: new RegExp(promptTitle) })
			.click();
		const createResPromise = page.waitForResponse(
			(r) =>
				r.url().includes("/api/classes/") &&
				r.url().endsWith("/assignments") &&
				r.request().method() === "POST",
		);
		await assignDialog
			.getByRole("button", { name: "Giao bài tập", exact: true })
			.click();
		const createRes = await createResPromise;
		expect(createRes.status()).toBe(201);
		const body = (await createRes.json()) as { id: string };
		await expect(assignDialog).toBeHidden();
		return body.id;
	}

	const dup1Id = await assignPrompt(PROMPT_DUP, true);
	const dup2Id = await assignPrompt(PROMPT_DUP, false);
	const submittedAssignmentId = await assignPrompt(PROMPT_SUBMITTED, false);

	// 4. Học viên tạo bản nháp in_progress ở dup2Id và nộp bài ở submittedAssignmentId
	const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
	try {
		const signInRes = await studentContext.request.post(
			`${API_ORIGIN}/api/auth/sign-in/email`,
			{
				headers: {
					"Content-Type": "application/json",
					Origin: LMS_ORIGIN,
				},
				data: {
					email: st1Email,
					password: "password-8chars",
				},
			},
		);
		expect(signInRes.status()).toBe(200);

		const dup1BeforeRes = await studentContext.request.get(
			`${API_ORIGIN}/api/student/assignments/${dup1Id}/quiz`,
			{ headers: { Origin: LMS_ORIGIN } },
		);
		expect(dup1BeforeRes.status()).toBe(200);

		const startDraftRes = await studentContext.request.post(
			`${API_ORIGIN}/api/student/assignments/${dup2Id}/quiz/start`,
			{
				headers: {
					"Content-Type": "application/json",
					Origin: LMS_ORIGIN,
				},
				data: {},
			},
		);
		expect(startDraftRes.status()).toBe(201);

		const startSubmitRes = await studentContext.request.post(
			`${API_ORIGIN}/api/student/assignments/${submittedAssignmentId}/quiz/start`,
			{
				headers: {
					"Content-Type": "application/json",
					Origin: LMS_ORIGIN,
				},
				data: {},
			},
		);
		expect(startSubmitRes.status()).toBe(201);
		const { attemptId: submittedAttemptId } = (await startSubmitRes.json()) as {
			attemptId: string;
		};
		const submitRes = await studentContext.request.post(
			`${API_ORIGIN}/api/student/attempts/${submittedAttemptId}/submit`,
			{
				headers: {
					"Content-Type": "application/json",
					Origin: LMS_ORIGIN,
				},
				data: {},
			},
		);
		expect(submitRes.status()).toBe(200);

		// 5. Reload lớp → kiểm tra nút "Thu hồi" chỉ hiện trên 2 lượt 0/2, ẩn ở 1/2
		await page.reload();
		await page
			.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
			.click();
		const assignedList = page.locator("#assigned-list");
		await expect(assignedList.locator("article.assign-item")).toHaveCount(3);
		await expect(
			assignedList.getByTestId(`recall-assignment-btn-${dup1Id}`),
		).toBeVisible();
		await expect(
			assignedList.getByTestId(`recall-assignment-btn-${dup2Id}`),
		).toBeVisible();
		await expect(
			assignedList.getByTestId(
				`recall-assignment-btn-${submittedAssignmentId}`,
			),
		).toHaveCount(0);

		// Kiểm tra reflow 4 viewport × 2 theme Light/Dark + chụp 6 ảnh POT danh sách
		const capturePot = process.env.CAPTURE_POT_1217 === "1";
		const potDir = resolve(REPO_ROOT, "plans/reports");
		if (capturePot) {
			mkdirSync(potDir, { recursive: true });
		}
		const assignedSection = page.locator("section", {
			hasText: "Bài đã giao lớp này",
		});

		for (const vp of [
			{ name: "1440x900", width: 1440, height: 900, capture: true },
			{ name: "768x1024", width: 768, height: 1024, capture: true },
			{ name: "375x812", width: 375, height: 812, capture: true },
			{ name: "320x812", width: 320, height: 812, capture: false },
		] as const) {
			await page.setViewportSize({ width: vp.width, height: vp.height });
			for (const theme of ["light", "dark"] as const) {
				await page.evaluate((t) => {
					if (t === "dark") {
						window.localStorage.setItem("theme", "dark");
						document.documentElement.classList.add("dark");
					} else {
						window.localStorage.removeItem("theme");
						document.documentElement.classList.remove("dark");
					}
				}, theme);

				await assignedSection.scrollIntoViewIfNeeded();
				const metrics = await page.evaluate(() => {
					const docOverflow =
						document.documentElement.scrollWidth > window.innerWidth;
					const list = document.querySelector("#assigned-list");
					const listOverflow = list
						? list.scrollWidth > list.clientWidth + 1
						: true;
					const overlaps = (a: DOMRect, b: DOMRect) =>
						a.left < b.right - 1 &&
						a.right > b.left + 1 &&
						a.top < b.bottom - 1 &&
						a.bottom > b.top + 1;

					const itemErrors: string[] = [];
					for (const item of document.querySelectorAll("article.assign-item")) {
						if (item.scrollWidth > item.clientWidth + 1) {
							itemErrors.push(
								`item overflow ${item.scrollWidth} > ${item.clientWidth}`,
							);
						}
						const title = item.querySelector('[data-testid^="assign-title-"]');
						const meta = item.querySelector('[data-testid^="assign-meta-"]');
						const tags = item.querySelector('[data-testid^="assign-tags-"]');
						const progress = item.querySelector(
							'[data-testid^="assign-progress-"]',
						);
						const chevron = item.querySelector("svg.lucide-chevron-down");
						const recallBtn = item.querySelector(
							'[data-testid^="recall-assignment-btn-"]',
						);
						if (!title || !meta || !tags || !progress || !chevron) {
							itemErrors.push("missing expected layout element");
							continue;
						}
						const rects = [
							{ name: "title", rect: title.getBoundingClientRect() },
							{ name: "meta", rect: meta.getBoundingClientRect() },
							{ name: "tags", rect: tags.getBoundingClientRect() },
							{ name: "progress", rect: progress.getBoundingClientRect() },
							{ name: "chevron", rect: chevron.getBoundingClientRect() },
							...(recallBtn
								? [{ name: "recall", rect: recallBtn.getBoundingClientRect() }]
								: []),
						];
						for (let i = 0; i < rects.length; i++) {
							for (let j = i + 1; j < rects.length; j++) {
								const a = rects[i];
								const b = rects[j];
								if (a && b && overlaps(a.rect, b.rect)) {
									itemErrors.push(`overlap between ${a.name} and ${b.name}`);
								}
							}
						}
					}
					return { docOverflow, listOverflow, itemErrors };
				});

				expect(metrics.docOverflow).toBe(false);
				expect(metrics.listOverflow).toBe(false);
				expect(metrics.itemErrors).toEqual([]);

				if (capturePot && vp.capture) {
					await page.screenshot({
						path: resolve(potDir, `1217-recall-list-${vp.name}-${theme}.png`),
					});
				}
			}
		}

		// Reset theme -> mở modal xác nhận thu hồi lượt có bản nháp & chụp ảnh Light/Dark 1440×900
		await page.evaluate(() => {
			window.localStorage.removeItem("theme");
			document.documentElement.classList.remove("dark");
		});
		await page.setViewportSize({ width: 1440, height: 900 });
		await assignedList.getByTestId(`recall-assignment-btn-${dup2Id}`).click();
		const recallDialog = page.getByRole("dialog", {
			name: "Thu hồi bài tập đã giao?",
		});
		await expect(recallDialog).toBeVisible();
		await expect(recallDialog).toContainText("1 học viên đang làm dở");

		if (capturePot) {
			for (const theme of ["light", "dark"] as const) {
				await page.evaluate((t) => {
					if (t === "dark") {
						window.localStorage.setItem("theme", "dark");
						document.documentElement.classList.add("dark");
					} else {
						window.localStorage.removeItem("theme");
						document.documentElement.classList.remove("dark");
					}
				}, theme);
				await page.screenshot({
					path: resolve(potDir, `1217-recall-modal-1440x900-${theme}.png`),
				});
			}
			await page.evaluate(() => {
				window.localStorage.removeItem("theme");
				document.documentElement.classList.remove("dark");
			});
		}

		// 6. Xác nhận thu hồi dup2Id → mất ở danh sách lớp + Student API 404, dup1Id giữ nguyên
		const deleteDup2Promise = page.waitForResponse(
			(r) =>
				r.url().includes(`/assignments/${dup2Id}`) &&
				r.request().method() === "DELETE",
		);
		await recallDialog
			.getByRole("button", { name: "Thu hồi bài tập", exact: true })
			.click();
		const deleteDup2Res = await deleteDup2Promise;
		expect(deleteDup2Res.status()).toBe(200);
		await expect(recallDialog).toBeHidden();

		await expect(assignedList.locator("article.assign-item")).toHaveCount(2);
		await expect(
			assignedList.getByTestId(`recall-assignment-btn-${dup2Id}`),
		).toHaveCount(0);
		await expect(
			assignedList.getByTestId(`recall-assignment-btn-${dup1Id}`),
		).toBeVisible();
		await expect(assignedList).toContainText("1/2 đã nộp");

		const dup2StudentRes = await studentContext.request.get(
			`${API_ORIGIN}/api/student/assignments/${dup2Id}/quiz`,
			{ headers: { Origin: LMS_ORIGIN } },
		);
		expect(dup2StudentRes.status()).toBe(404);
		const dup1StudentRes = await studentContext.request.get(
			`${API_ORIGIN}/api/student/assignments/${dup1Id}/quiz`,
			{ headers: { Origin: LMS_ORIGIN } },
		);
		expect(dup1StudentRes.status()).toBe(200);

		const overviewRes = await studentContext.request.get(
			`${API_ORIGIN}/api/student/overview`,
			{ headers: { Origin: LMS_ORIGIN } },
		);
		expect(overviewRes.status()).toBe(200);
		const overviewJson = await overviewRes.text();
		expect(overviewJson).not.toContain(dup2Id);
		expect(overviewJson).toContain(dup1Id);
		expect(overviewJson).toContain(submittedAssignmentId);

		// 7. Thu hồi bản trùng còn lại từ /assignments -> tab Lịch sử giao; đề gốc vẫn còn trong Ngân hàng đề
		await page.goto("/teacher/assignments");
		await page.getByRole("button", { name: new RegExp(PROMPT_DUP) }).click();
		await page.getByRole("tab", { name: /Lịch sử giao/ }).click();
		const historyRecallBtn = page.getByTestId(`history-recall-btn-${dup1Id}`);
		await expect(historyRecallBtn).toBeVisible();
		await historyRecallBtn.click();

		const historyRecallDialog = page.getByRole("dialog", {
			name: "Thu hồi bài tập đã giao?",
		});
		await expect(historyRecallDialog).toBeVisible();
		const deleteDup1Promise = page.waitForResponse(
			(r) =>
				r.url().includes(`/assignments/${dup1Id}`) &&
				r.request().method() === "DELETE",
		);
		await historyRecallDialog
			.getByRole("button", { name: "Thu hồi bài tập", exact: true })
			.click();
		const deleteDup1Res = await deleteDup1Promise;
		expect(deleteDup1Res.status()).toBe(200);
		await expect(historyRecallDialog).toBeHidden();
		await expect(page.getByText("Chưa giao cho lớp nào")).toBeVisible();
		await expect(page.getByRole("heading", { name: PROMPT_DUP })).toBeVisible();
	} finally {
		await studentContext.close();
	}
});

test("#1219: teacher selects multiple prompts across filters, previews, assigns in 1 bulk request, and student receives 1 grouped notification", async ({
	page,
	browser,
	request,
}) => {
	const CLASS_NAME = "E2E 1219 Lớp Giao Nhiều Bài";
	const STUDENT_1 = "Minh Học viên 1";
	const STUDENT_2 = "Lan Học viên 2";
	const PROMPT_WRITING = "QC-1219 Writing Task 2";
	const PROMPT_READING_1 = "QC-1219 Reading Passage 1";
	const PROMPT_READING_2 = "QC-1219 Reading Passage 2";

	const teacherEmail = await signUpViaApi(page);
	const st1Email = `minh1219-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@student.local`;
	await seedStudent({
		teacherEmail,
		name: STUDENT_1,
		email: st1Email,
		onboarded: true,
	});
	await seedStudent({ teacherEmail, name: STUDENT_2 });
	await seedUserViaE2e(request, {
		email: st1Email,
		name: STUDENT_1,
		role: "student",
		emailVerified: true,
	});

	// 1. Tạo lớp
	await page.getByText("Lớp học", { exact: true }).first().click();
	await page.getByRole("button", { name: "+ Tạo lớp" }).click();
	const classDialog = page.getByRole("dialog");
	await classDialog.getByLabel("Tên lớp *").fill(CLASS_NAME);
	await classDialog
		.getByRole("button", { name: "Writing", exact: true })
		.click();
	await classDialog.getByRole("button", { name: "T2", exact: true }).click();
	await classDialog
		.getByRole("button", { name: "Tạo lớp", exact: true })
		.click();
	await expect(classDialog).toBeHidden();

	// 2. Thêm & kích hoạt 2 học viên
	await page.getByText(CLASS_NAME).click();
	await page.getByRole("tab", { name: "Học viên", exact: true }).click();
	const confirmModal = page
		.getByRole("dialog")
		.filter({ hasText: "Kích hoạt học viên?" });

	for (const studentName of [STUDENT_1, STUDENT_2]) {
		await page.getByRole("button", { name: "+ Thêm học viên vào lớp" }).click();
		const enrollDialog = page.getByRole("dialog");
		await enrollDialog.getByRole("option", { name: studentName }).click();
		await enrollDialog
			.getByRole("button", { name: "Lưu", exact: true })
			.click();
		await expect(enrollDialog).toBeHidden();

		await page.getByRole("button", { name: "Kích hoạt" }).first().click();
		await expect(confirmModal).toBeVisible();
		await confirmModal.getByRole("button", { name: "Kích hoạt" }).click();
		await expect(confirmModal).toBeHidden();
	}

	// 3. Tạo 3 đề sẵn sàng thuộc 2 kỹ năng (Writing + Reading)
	const promptsToSeed = [
		{
			skill: "writing",
			part: "task2",
			type: "opinion",
			title: PROMPT_WRITING,
			band: "7.0",
			source: "IELTS Bridge W5",
			prompt: "<p>Discuss the impact of technology on education.</p>",
			passage: "",
			intro: "",
			questions: [],
		},
		{
			skill: "reading",
			part: "p1",
			type: "tfng",
			title: PROMPT_READING_1,
			band: "6.5",
			source: "IELTS Bridge W6",
			prompt: "",
			passage: "<p>Passage 1 about urban renting trends.</p>",
			intro: "Do the following statements agree with the passage?",
			questions: [
				{
					stem: "Renting is becoming more common.",
					opts: null,
					answer: "TRUE",
					alts: "",
				},
			],
		},
		{
			skill: "reading",
			part: "p2",
			type: "summary",
			title: PROMPT_READING_2,
			band: "6.5",
			source: "IELTS Bridge W6",
			prompt: "",
			passage: "<p>Passage 2 about matching phrases.</p>",
			intro: "Complete the summary below.",
			questions: [
				{
					stem: "Urban growth increases demand for ____.",
					opts: null,
					answer: "housing",
					alts: "",
				},
			],
		},
	];
	for (const body of promptsToSeed) {
		const res = await page.request.post(
			`${API_ORIGIN}/api/assignments/prompts`,
			{
				headers: { "Content-Type": "application/json", Origin: LMS_ORIGIN },
				data: {
					...body,
					transcript: "",
					cueTopic: "",
					cuePoints: "",
					audioName: "",
					imageUrl: "",
					optionBank: [],
					note: "",
					status: "ready",
				},
			},
		);
		expect(res.status()).toBe(201);
	}

	// 4. Mở modal Giao bài tập trên lớp -> chọn 3 đề xuyên suốt bộ lọc
	await page.goto("/teacher/classes");
	await page.getByText(CLASS_NAME).click();
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	await page.getByRole("button", { name: "Giao bài tập", exact: true }).click();
	const assignDialog = page.getByRole("dialog", {
		name: new RegExp(`Giao bài tập · ${CLASS_NAME}`),
	});
	await expect(assignDialog).toBeVisible();

	const promptGroup = assignDialog.getByRole("group", { name: "Chọn đề" });

	await assignDialog
		.getByRole("button", { name: "Writing", exact: true })
		.click();
	await promptGroup
		.getByRole("button", { name: new RegExp(PROMPT_WRITING) })
		.click();

	await assignDialog
		.getByRole("button", { name: "Reading", exact: true })
		.click();
	await expect(assignDialog.getByText(/Đã chọn 1 đề/)).toBeVisible();
	await expect(assignDialog.getByText(/1 ngoài bộ lọc/)).toBeVisible();

	await promptGroup
		.getByRole("button", { name: new RegExp(PROMPT_READING_1) })
		.click();
	await promptGroup
		.getByRole("button", { name: new RegExp(PROMPT_READING_2) })
		.click();

	await expect(assignDialog.getByText(/Đã chọn 3 đề/)).toBeVisible();
	await expect(
		assignDialog.getByText("Giao 3 đề cho 2 học viên"),
	).toBeVisible();
	const bulkSubmitBtn = assignDialog.getByRole("button", {
		name: "Giao 3 bài tập",
		exact: true,
	});
	await expect(bulkSubmitBtn).toBeEnabled();

	// Bật Chỉ xem đã chọn -> thấy đủ cả 3 đề dù vừa lọc Reading
	const showSelectedBtn = assignDialog.getByRole("button", {
		name: "Chỉ xem đã chọn",
		exact: true,
	});
	await showSelectedBtn.click();
	await expect(showSelectedBtn).toHaveAttribute("aria-pressed", "true");
	await expect(
		promptGroup.getByRole("button", { name: new RegExp(PROMPT_WRITING) }),
	).toBeVisible();
	await expect(
		promptGroup.getByRole("button", { name: new RegExp(PROMPT_READING_1) }),
	).toBeVisible();
	await expect(
		promptGroup.getByRole("button", { name: new RegExp(PROMPT_READING_2) }),
	).toBeVisible();

	// Đổi đề xem trước bằng select
	const previewSelect = assignDialog.getByLabel("Chọn đề để xem trước");
	await expect(previewSelect).toBeVisible();
	const writingOptValue = await previewSelect
		.locator("option", { hasText: PROMPT_WRITING })
		.getAttribute("value");
	expect(writingOptValue).toBeTruthy();
	await previewSelect.selectOption(writingOptValue as string);
	await assignDialog
		.getByRole("button", { name: /Xem trước phía học viên/ })
		.click();
	await expect(
		assignDialog.getByText("Discuss the impact of technology on education."),
	).toBeVisible();

	// 5. Kiểm tra reflow 4 viewport × 2 theme + chụp 6 ảnh POT opt-in
	const capturePot = process.env.CAPTURE_POT_BULK_ASSIGN === "1";
	const potDir = resolve(REPO_ROOT, "plans/reports");
	if (capturePot) {
		mkdirSync(potDir, { recursive: true });
	}
	const modalBody = assignDialog.locator("> div.overflow-y-auto");
	for (const vp of [
		{ name: "1440x900", width: 1440, height: 900, capture: true },
		{ name: "768x1024", width: 768, height: 1024, capture: true },
		{ name: "375x812", width: 375, height: 812, capture: true },
		{ name: "320x812", width: 320, height: 812, capture: false },
	] as const) {
		await page.setViewportSize({ width: vp.width, height: vp.height });
		for (const theme of ["light", "dark"] as const) {
			await page.evaluate((t) => {
				if (t === "dark") {
					window.localStorage.setItem("theme", "dark");
					document.documentElement.classList.add("dark");
				} else {
					window.localStorage.removeItem("theme");
					document.documentElement.classList.remove("dark");
				}
			}, theme);

			const docOverflow = await page.evaluate(
				() => document.documentElement.scrollWidth > window.innerWidth,
			);
			expect(docOverflow).toBe(false);
			const dialogOverflow = await assignDialog.evaluate(
				(el) => el.scrollWidth > el.clientWidth + 1,
			);
			expect(dialogOverflow).toBe(false);
			const bodyOverflow = await modalBody.evaluate(
				(el) => el.scrollWidth > el.clientWidth + 1,
			);
			expect(bodyOverflow).toBe(false);
			const groupOverflow = await promptGroup.evaluate(
				(el) => el.scrollWidth > el.clientWidth + 1,
			);
			expect(groupOverflow).toBe(false);

			if (capturePot && vp.capture) {
				await page.screenshot({
					path: resolve(potDir, `1219-bulk-assign-${vp.name}-${theme}.png`),
				});
			}
		}
	}

	await page.evaluate(() => {
		window.localStorage.removeItem("theme");
		document.documentElement.classList.remove("dark");
	});
	await page.setViewportSize({ width: 1280, height: 800 });

	// 6. Giao hàng loạt -> POST /assignments/bulk (201) -> giữ đúng thứ tự sau reload
	const bulkResPromise = page.waitForResponse(
		(r) =>
			r.url().includes("/api/classes/") &&
			r.url().endsWith("/assignments/bulk") &&
			r.request().method() === "POST",
	);
	await bulkSubmitBtn.click();
	const bulkRes = await bulkResPromise;
	expect(bulkRes.status()).toBe(201);
	const bulkJson = (await bulkRes.json()) as { ids: string[]; count: number };
	expect(bulkJson.count).toBe(3);
	expect(bulkJson.ids).toHaveLength(3);

	await expect(assignDialog).toBeHidden();
	await expect(
		page.getByText("Đã giao 3 bài tập cho 2 học viên."),
	).toBeVisible();

	const assignedItems = page.locator("#assigned-list article.assign-item");
	await expect(assignedItems).toHaveCount(3);
	await expect(assignedItems.nth(0)).toContainText(PROMPT_WRITING);
	await expect(assignedItems.nth(1)).toContainText(PROMPT_READING_1);
	await expect(assignedItems.nth(2)).toContainText(PROMPT_READING_2);
	await expect(
		assignedItems.nth(0).locator("button[aria-expanded]"),
	).toHaveAttribute("aria-expanded", "true");

	await page.reload();
	await page
		.getByRole("tab", { name: "Buổi học & luyện tập", exact: true })
		.click();
	await expect(assignedItems).toHaveCount(3);
	await expect(assignedItems.nth(0)).toContainText(PROMPT_WRITING);
	await expect(assignedItems.nth(1)).toContainText(PROMPT_READING_1);
	await expect(assignedItems.nth(2)).toContainText(PROMPT_READING_2);

	// 7. Học viên chỉ nhận 1 thông báo gộp "3 bài tập mới" & mở /assignments thấy đủ 3 bài
	const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
	try {
		const signInRes = await studentContext.request.post(
			`${API_ORIGIN}/api/auth/sign-in/email`,
			{
				headers: {
					"Content-Type": "application/json",
					Origin: LMS_ORIGIN,
				},
				data: {
					email: st1Email,
					password: "password-8chars",
				},
			},
		);
		expect(signInRes.status()).toBe(200);

		const studentPage = await studentContext.newPage();
		await studentPage.addLocatorHandler(
			studentPage.getByTestId("placement-prompt-modal"),
			async (modal) => {
				await modal.getByRole("button", { name: "Để sau" }).click();
			},
		);
		await studentPage.goto(STUDENT_BASE_URL);
		await studentPage
			.getByRole("button", { name: /mục chưa xử lý|^Thông báo$/ })
			.click();
		const groupedItems = studentPage
			.getByTestId("inbox-item")
			.filter({ hasText: "3 bài tập mới" });
		await expect(groupedItems).toHaveCount(1);
		await groupedItems.click();
		await expect(studentPage).toHaveURL(
			new RegExp(`^${STUDENT_BASE_URL}/assignments$`),
		);
		await expect(studentPage.getByText(PROMPT_WRITING)).toBeVisible();
		await expect(studentPage.getByText(PROMPT_READING_1)).toBeVisible();
		await expect(studentPage.getByText(PROMPT_READING_2)).toBeVisible();
	} finally {
		await studentContext.close();
	}
});
