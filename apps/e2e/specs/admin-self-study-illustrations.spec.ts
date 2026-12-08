import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
	adminSignInViaUi,
	ensureAdminAccount,
	orgIdForTeacherEmail,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
	vietnamTodayISO,
} from "./helpers";
import { seedQuizFixture } from "./helpers-quiz";
import {
	ADMIN_BASE_URL,
	API_ORIGIN,
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	WEB_ORIGIN,
} from "./origins";

const PASSWORD = "password-8chars";
const INITIAL_DISNEY_IMAGE =
	"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp";
const INITIAL_TRAIN_IMAGE =
	"/study-pack-images/first-step-gt2/b03-italys-new-high-speed-train-line.webp";
const SAMPLE_WEBP_FIXTURE = resolve(
	import.meta.dirname,
	"../../../packages/ui/src/assets/study-pack-images/first-step-gt2/b03-italys-new-high-speed-train-line.webp",
);
const CAPTURE_POT = process.env.E2E_CAPTURE_POT === "1";
const REPORT_DIR = resolve(process.cwd(), "../../plans/reports");

async function assertNoHorizontalOverflow(
	page: Page,
	width: number,
	height: number,
): Promise<void> {
	await page.setViewportSize({ width, height });
	await page.waitForTimeout(150);
	const diag = await page.evaluate(() => {
		const clientWidth = document.documentElement.clientWidth;
		const scrollWidth = document.documentElement.scrollWidth;
		if (scrollWidth <= clientWidth + 1) {
			return { overflow: false as const, details: "" };
		}
		const culprits: string[] = [];
		for (const el of document.querySelectorAll("*")) {
			const rect = el.getBoundingClientRect();
			if (rect.right > clientWidth + 1 || rect.width > clientWidth + 1) {
				const tag = el.tagName.toLowerCase();
				const cls =
					typeof el.className === "string" ? el.className.slice(0, 60) : "";
				culprits.push(
					`${tag}${el.id ? `#${el.id}` : ""}(r=${Math.round(rect.right)},w=${Math.round(rect.width)},cls=${cls})`,
				);
				if (culprits.length >= 8) break;
			}
		}
		return {
			overflow: true as const,
			details: `scrollWidth=${scrollWidth}, clientWidth=${clientWidth}, culprits=${culprits.join("; ")}`,
		};
	});
	expect(
		diag.overflow,
		`horizontal overflow at ${width}x${height}: ${diag.details}`,
	).toBe(false);
}

async function assertPreviewDimensions(
	page: Page,
	expectedWidth?: number,
	expectedHeight?: number,
): Promise<string> {
	const img = page.locator(
		'[data-testid="admin-exercise-illustration-preview"] img',
	);
	await expect(img).toBeVisible();
	await expect
		.poll(async () =>
			img.evaluate(
				(el) =>
					el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0,
			),
		)
		.toBe(true);
	const info = await img.evaluate((el) => {
		const image = el as HTMLImageElement;
		return {
			src: image.getAttribute("src") ?? "",
			width: image.naturalWidth,
			height: image.naturalHeight,
		};
	});
	if (expectedWidth !== undefined) {
		expect(info.width).toBe(expectedWidth);
	}
	if (expectedHeight !== undefined) {
		expect(info.height).toBe(expectedHeight);
	}
	return info.src;
}

test.describe("Admin self-study reading illustrations (#1241)", () => {
	test.setTimeout(120_000);

	test("admin edits, uploads, and AI-generates self-study reading illustrations, propagates to assigned class, and passes 3-viewport QA", async ({
		browser,
		request,
	}) => {
		const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
		const studentEmail = `admin.spex.${runToken}@test.local`;
		const primaryTitle = `Buổi 1 — Yas Island Theme Park (${runToken})`;
		const secondaryTitle = `Buổi 2 — High Speed Rail (${runToken})`;
		const packTitle = `Self Study E2E Pack (${runToken})`;

		await ensureAdminAccount(request);

		// 0. Admin creates an isolated reading exercise pair + system pack keyed by runToken so parallel CI specs never collide on shared seeds
		const setupAdminContext = await browser.newContext({ baseURL: LMS_ORIGIN });
		const setupAdminPage = await setupAdminContext.newPage();
		let isolatedPackId = "";
		let primaryExerciseId = "";
		let secondaryExerciseId = "";

		try {
			await adminSignInViaUi(setupAdminPage);

			const createPrimaryRes = await setupAdminPage.request.post(
				`${API_ORIGIN}/api/admin/library/exercises`,
				{
					headers: { Origin: LMS_ORIGIN },
					data: {
						skill: "reading",
						part: "p3",
						type: "mcq",
						title: primaryTitle,
						band: "5.5",
						intro: "<p>Choose the correct letter A or B.</p>",
						passage:
							"<p>The Walt Disney Company has announced plans to build a modern theme park resort on Yas Island in Abu Dhabi with local partner Miral.</p>",
						imageUrl: INITIAL_DISNEY_IMAGE,
						questions: [
							{
								stem: "Where will the resort be built?",
								opts: ["Yas Island", "Dubai Marina"],
								answer: "A",
								alts: "",
							},
						],
						status: "ready",
					},
				},
			);
			expect(createPrimaryRes.status()).toBe(201);
			primaryExerciseId = (
				(await createPrimaryRes.json()) as { exercise: { id: string } }
			).exercise.id;

			const createSecondaryRes = await setupAdminPage.request.post(
				`${API_ORIGIN}/api/admin/library/exercises`,
				{
					headers: { Origin: LMS_ORIGIN },
					data: {
						skill: "reading",
						part: "p2",
						type: "mcq",
						title: secondaryTitle,
						band: "6.0",
						intro: "<p>Choose the correct letter A or B.</p>",
						passage:
							"<p>Italy has launched a scenic high-speed rail route linking northern cities through sunlit valleys.</p>",
						imageUrl: INITIAL_TRAIN_IMAGE,
						questions: [
							{
								stem: "Where does the scenic rail route run?",
								opts: ["Northern Italy", "Southern France"],
								answer: "A",
								alts: "",
							},
						],
						status: "ready",
					},
				},
			);
			expect(createSecondaryRes.status()).toBe(201);
			secondaryExerciseId = (
				(await createSecondaryRes.json()) as { exercise: { id: string } }
			).exercise.id;

			const createPackRes = await setupAdminPage.request.post(
				`${API_ORIGIN}/api/admin/library/packs`,
				{
					headers: { Origin: LMS_ORIGIN },
					data: {
						title: packTitle,
						description: "Isolated Self Study Plan for E2E verification",
						status: "ready",
						items: [
							{
								dayIndex: 1,
								sourceKind: "library_exercise",
								sourceId: primaryExerciseId,
								note: "",
							},
							{
								dayIndex: 2,
								sourceKind: "library_exercise",
								sourceId: secondaryExerciseId,
								note: "",
							},
						],
					},
				},
			);
			expect(createPackRes.status()).toBe(201);
			isolatedPackId = (
				(await createPackRes.json()) as { pack: { id: string } }
			).pack.id;

			// 1. Teacher seeds a class + student and assigns the isolated pack BEFORE admin edits the illustration
			const teacherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
			const teacherPage = await teacherContext.newPage();
			try {
				const teacherEmail = await signUpViaApi(teacherPage, {
					name: "Cô SelfStudy Admin E2E",
				});
				const orgId = await orgIdForTeacherEmail(teacherEmail);
				const fixture = await seedQuizFixture({
					orgId,
					orgName: "unused",
					className: `Lớp SelfStudy ${runToken}`,
					studentName: "Học Viên SelfStudy",
					studentEmail,
					prompts: [],
				});
				const assignRes = await teacherPage.request.post(
					`${API_ORIGIN}/api/classes/${fixture.classId}/study-packs`,
					{
						headers: { Origin: WEB_ORIGIN },
						data: {
							packId: isolatedPackId,
							startDate: vietnamTodayISO(),
							releaseTime: "00:00",
							dueTime: "23:59",
						},
					},
				);
				expect([200, 201]).toContain(assignRes.status());
			} finally {
				await teacherContext.close();
			}

			// 2. Admin navigates via sidebar "Self Study Plan", edits/uploads/generates illustrations
			const page = setupAdminPage;
			let finalGeneratedImageUrl = "";

			await page
				.getByLabel("Điều hướng quản trị")
				.getByRole("link", { name: "Self Study Plan" })
				.click();
			await expect(page).toHaveURL(
				new RegExp(`^${ADMIN_BASE_URL}/library/packs/?$`),
			);
			await expect(
				page.getByRole("heading", {
					name: "Ảnh minh hoạ bài Reading (Self Study)",
				}),
			).toBeVisible();

			// Filter by the isolated Self Study Plan pack and search primary exercise
			await page
				.getByLabel("Lọc theo bộ Self Study Plan")
				.selectOption(isolatedPackId);
			await page.getByTestId("self-study-image-search").fill(runToken);

			const targetItem = page.getByTestId(
				`self-study-exercise-item-${primaryExerciseId}`,
			);
			await expect(targetItem).toBeVisible();
			await targetItem.click();

			// Initial bundled illustration loads
			await assertPreviewDimensions(page);

			// Generate replacement AI image with custom prompt (force: true)
			await page
				.getByTestId("exercise-image-ai-prompt")
				.fill("Editorial sunlit theme park skyline on Yas Island");
			const aiResPromise = page.waitForResponse(
				(r) =>
					r
						.url()
						.includes(
							`/api/admin/library/exercises/${primaryExerciseId}/image/generate`,
						) && r.request().method() === "POST",
			);
			await page.getByTestId("exercise-image-ai-generate").click();
			const aiRes = await aiResPromise;
			expect(aiRes.status()).toBe(200);
			await expect(page.getByTestId("exercise-image-url-input")).toHaveValue(
				/^\/public\/library-images\/spex-.*\.png$/,
			);
			await expect(
				page.getByText(/đồng bộ [1-9]\d* bài đã gán lớp/),
			).toBeVisible();
			await assertPreviewDimensions(page, 128, 72);

			// Responsive 3-viewport + Light/Dark + keyboard focus QA
			await page.locator("#self-study-pack-filter").focus();
			await expect(page.locator("#self-study-pack-filter")).toBeFocused();
			await page.getByTestId("exercise-image-ai-generate").focus();
			await expect(
				page.getByTestId("exercise-image-ai-generate"),
			).toBeFocused();

			if (CAPTURE_POT) {
				mkdirSync(REPORT_DIR, { recursive: true });
				await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, {
					timeout: 10_000,
				});
			}

			const scrollWorkspaceTop = async () => {
				await page.evaluate(() => {
					document
						.getElementById("self-study-illustrations-workspace")
						?.scrollIntoView({ block: "start" });
				});
			};

			await assertNoHorizontalOverflow(page, 1440, 900);
			await scrollWorkspaceTop();
			if (CAPTURE_POT) {
				await page.screenshot({
					path: resolve(REPORT_DIR, "1241-admin-self-study-desktop-light.png"),
					fullPage: false,
					animations: "disabled",
				});
			}

			await page.evaluate(() => {
				document.documentElement.classList.add("dark");
			});
			await assertNoHorizontalOverflow(page, 1440, 900);
			await scrollWorkspaceTop();
			if (CAPTURE_POT) {
				await page.screenshot({
					path: resolve(REPORT_DIR, "1241-admin-self-study-desktop-dark.png"),
					fullPage: false,
					animations: "disabled",
				});
			}
			await page.evaluate(() => {
				document.documentElement.classList.remove("dark");
			});

			await assertNoHorizontalOverflow(page, 768, 1024);
			await scrollWorkspaceTop();
			if (CAPTURE_POT) {
				await page.screenshot({
					path: resolve(REPORT_DIR, "1241-admin-self-study-tablet-light.png"),
					fullPage: false,
					animations: "disabled",
				});
			}

			await assertNoHorizontalOverflow(page, 375, 812);
			await scrollWorkspaceTop();
			if (CAPTURE_POT) {
				await page.screenshot({
					path: resolve(REPORT_DIR, "1241-admin-self-study-mobile-light.png"),
					fullPage: false,
					animations: "disabled",
				});
			}

			await page.setViewportSize({ width: 1440, height: 900 });

			// Upload WebP file -> spex-*.webp
			const uploadPromise = page.waitForResponse(
				(r) =>
					r
						.url()
						.includes(
							`/api/admin/library/exercises/${primaryExerciseId}/image`,
						) && r.request().method() === "PUT",
			);
			await page
				.getByTestId("exercise-image-file-input")
				.setInputFiles(SAMPLE_WEBP_FIXTURE);
			const uploadRes = await uploadPromise;
			expect(uploadRes.status()).toBe(200);
			await expect(page.getByTestId("exercise-image-url-input")).toHaveValue(
				/^\/public\/library-images\/spex-.*\.webp$/,
			);
			await expect(
				page.getByText(
					/Đã tải ảnh minh hoạ lên \(đồng bộ [1-9]\d* bài đã gán lớp\)/,
				),
			).toBeVisible();
			await assertPreviewDimensions(page);

			// Clear image -> empty placeholder
			const clearPromise = page.waitForResponse(
				(r) =>
					r
						.url()
						.includes(
							`/api/admin/library/exercises/${primaryExerciseId}/image`,
						) && r.request().method() === "PATCH",
			);
			await page.getByTestId("exercise-image-clear").click();
			const clearRes = await clearPromise;
			expect(clearRes.status()).toBe(200);
			await expect(
				page.getByText("Chưa có ảnh minh hoạ — dùng Tạo ảnh AI"),
			).toBeVisible();

			// Restore via "Tạo ảnh AI" (force: false)
			const restorePromise = page.waitForResponse(
				(r) =>
					r
						.url()
						.includes(
							`/api/admin/library/exercises/${primaryExerciseId}/image/generate`,
						) && r.request().method() === "POST",
			);
			await page.getByTestId("exercise-image-ai-generate").click();
			const restoreRes = await restorePromise;
			expect(restoreRes.status()).toBe(200);
			await expect(page.getByTestId("exercise-image-url-input")).toHaveValue(
				/^\/public\/library-images\/spex-.*\.png$/,
			);
			finalGeneratedImageUrl = await page
				.getByTestId("exercise-image-url-input")
				.inputValue();
			await assertPreviewDimensions(page, 128, 72);

			// 3. Student opens the already-assigned Buổi 1 quiz and sees the newly propagated spex-*.png
			const studentContext = await browser.newContext({ baseURL: LMS_ORIGIN });
			const studentPage = await studentContext.newPage();
			try {
				await studentPage.goto(`${LMS_ORIGIN}/login?tab=signup`);
				await studentPage.locator("#signup-name").fill("Học Viên SelfStudy");
				await studentPage.locator("#signup-email").fill(studentEmail);
				await studentPage.locator("#signup-password").fill(PASSWORD);
				await studentPage.locator("#signup-confirm-password").fill(PASSWORD);
				await studentPage.locator("#signup-accept-terms").check();
				await studentPage
					.locator("#panel-signup button[type='submit']")
					.click();
				await expect(
					studentPage.getByText("Email chưa được xác thực"),
				).toBeVisible({ timeout: 15_000 });
				await verifyStudentEmailFromMailLog(studentPage, studentEmail);
				await expect(studentPage).toHaveURL(
					new RegExp(`^${STUDENT_BASE_URL}/?$`),
					{ timeout: 30_000 },
				);

				const dismissPlacement = studentPage.getByRole("button", {
					name: "Để sau",
				});
				if (
					await dismissPlacement
						.isVisible({ timeout: 2_000 })
						.catch(() => false)
				) {
					await dismissPlacement.click();
				}

				await studentPage
					.getByRole("link", { name: `Làm bài: ${primaryTitle}` })
					.click();
				const startDialog = studentPage.getByRole("alertdialog", {
					name: "Bắt đầu làm bài",
				});
				await expect(
					startDialog.or(studentPage.getByTestId("navigator-progress")).first(),
				).toBeVisible();
				if (await startDialog.isVisible()) {
					await startDialog.getByRole("button", { name: "Bắt đầu" }).click();
				}
				await expect(
					studentPage.getByTestId("navigator-progress"),
				).toBeVisible();

				const studentImg = studentPage.locator(
					'[data-testid="reading-passage-illustration"] img',
				);
				await expect(studentImg).toBeVisible();
				await expect
					.poll(async () =>
						studentImg.evaluate((el) =>
							el instanceof HTMLImageElement && el.complete
								? {
										src: el.getAttribute("src") ?? "",
										w: el.naturalWidth,
										h: el.naturalHeight,
									}
								: null,
						),
					)
					.toMatchObject({
						src: expect.stringContaining(finalGeneratedImageUrl),
						w: 128,
						h: 72,
					});
			} finally {
				await studentContext.close();
			}
		} finally {
			if (isolatedPackId) {
				await setupAdminPage.request
					.delete(`${API_ORIGIN}/api/admin/library/packs/${isolatedPackId}`, {
						headers: { Origin: LMS_ORIGIN },
					})
					.catch(() => {});
			}
			for (const exId of [primaryExerciseId, secondaryExerciseId]) {
				if (!exId) continue;
				await setupAdminPage.request
					.delete(`${API_ORIGIN}/api/admin/library/exercises/${exId}`, {
						headers: { Origin: LMS_ORIGIN },
					})
					.catch(() => {});
			}
			await setupAdminContext.close();
		}
	});
});
