import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import { signUpViaApi, verifyStudentEmailFromMailLog } from "./helpers";
import { LMS_ORIGIN, STUDENT_BASE_URL, TEACHER_BASE_URL } from "./origins";

const PASSWORD = "password-8chars";
const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const teacherEmail = `aigen.teacher.${runToken}@test.local`;
const studentEmail = `aigen.student.${runToken}@test.local`;
const studentName = `AI Vocab Student ${runToken}`;

const POT_SCREENSHOT_DIR = fileURLToPath(
	new URL("../../../plans/reports", import.meta.url).href,
);

function openDb(): Client {
	const client = createClient({
		url: `file:${new URL("../local.db", import.meta.url).pathname}`,
	});
	void client.execute("PRAGMA busy_timeout = 5000;");
	return client;
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
	const overflow = await page.evaluate(() => ({
		scrollWidth: document.documentElement.scrollWidth,
		innerWidth: window.innerWidth,
	}));
	expect(
		overflow.scrollWidth,
		`${label}: scrollWidth (${overflow.scrollWidth}) > innerWidth (${overflow.innerWidth})`,
	).toBeLessThanOrEqual(overflow.innerWidth);
}

async function captureEditorShots(page: Page, theme: "light" | "dark") {
	const viewports: Array<[number, number, string]> = [
		[1440, 900, "desktop"],
		[768, 1024, "tablet"],
		[375, 812, "mobile"],
	];
	for (const [width, height, vp] of viewports) {
		await page.setViewportSize({ width, height });
		await page.waitForTimeout(150);
		await assertNoHorizontalOverflow(page, `vocab-ai-image-${vp}-${theme}`);
		if (process.env.SAVE_1171_SCREENSHOTS === "1") {
			mkdirSync(POT_SCREENSHOT_DIR, { recursive: true });
			await page.screenshot({
				path: `${POT_SCREENSHOT_DIR}/1171-vocab-ai-image-${vp}-${theme}.png`,
				fullPage: false,
			});
		}
	}
	await page.setViewportSize({ width: 1440, height: 900 });
}

test.describe
	.serial("custom vocab AI illustration generation (#1171)", () => {
		let orgId = "";
		let studentId = "";
		let deckId = "";
		let wordIds: string[] = [];

		test("teacher generates single, regenerated, and bulk AI images for a custom deck and captures 3-viewport POT", async ({
			page,
		}) => {
			await signUpViaApi(page, {
				name: "AI Vocab Teacher",
				email: teacherEmail,
				password: PASSWORD,
			});

			const db = openDb();
			try {
				let orgIdRow: string | undefined;
				for (let attempt = 0; attempt < 30; attempt++) {
					const orgRow = await db.execute({
						sql: `SELECT m.org_id AS id FROM membership m JOIN user u ON u.id = m.user_id
							WHERE lower(u.email) = lower(?) ORDER BY m.created_at, m.id LIMIT 1`,
						args: [teacherEmail],
					});
					const first = orgRow.rows[0];
					if (
						first &&
						typeof first === "object" &&
						"id" in first &&
						typeof first.id === "string"
					) {
						orgIdRow = first.id;
						break;
					}
					await page.waitForTimeout(400);
				}
				expect(orgIdRow).toBeDefined();
				orgId = orgIdRow as string;

				studentId = crypto.randomUUID();
				const now = Date.now();
				await db.execute({
					sql: `INSERT INTO student (id, org_id, name, email, onboarding_completed_at, created_at)
						VALUES (?,?,?,?,?,?)`,
					args: [studentId, orgId, studentName, studentEmail, now, now],
				});
			} finally {
				db.close();
			}

			await page.goto(`${TEACHER_BASE_URL}/vocab`);
			await expect(
				page.getByRole("button", { name: "Tạo bộ từ" }),
			).toBeVisible();
			await page.getByRole("button", { name: "Tạo bộ từ" }).click();

			const titleInput = page.getByLabel("Tiêu đề bộ từ");
			await expect(titleInput).toBeVisible();
			await titleInput.fill(`AI Custom Deck ${runToken}`);
			await page.getByLabel("Chủ đề").fill("Environment");
			await page.getByTestId("vocab-create-deck-submit").click();

			const db2 = openDb();
			try {
				let foundDeckId: string | undefined;
				for (let attempt = 0; attempt < 20; attempt++) {
					const rows = await db2.execute({
						sql: "SELECT id FROM vocab_deck WHERE org_id = ? AND title = ? LIMIT 1",
						args: [orgId, `AI Custom Deck ${runToken}`],
					});
					const first = rows.rows[0];
					if (
						first &&
						typeof first === "object" &&
						"id" in first &&
						typeof first.id === "string"
					) {
						foundDeckId = first.id;
						break;
					}
					await page.waitForTimeout(300);
				}
				expect(foundDeckId).toBeDefined();
				deckId = foundDeckId as string;
			} finally {
				db2.close();
			}

			await expect(page.getByTestId(`vocab-edit-deck-${deckId}`)).toBeVisible({
				timeout: 15_000,
			});
			await page.getByTestId(`vocab-edit-deck-${deckId}`).click();

			// Add 3 custom words in the editor
			const wordsToAdd = [
				{ word: "sustainable", translation: "bền vững", type: "word" },
				{ word: "habitat", translation: "môi trường sống", type: "word" },
				{
					word: "carbon footprint",
					translation: "dấu chân carbon",
					type: "chunk",
				},
			];

			for (const item of wordsToAdd) {
				await page.getByTestId("vocab-add-word-btn").click();
				const draftRow = page
					.locator('[data-testid^="vocab-word-row-draft-"]')
					.first();
				await expect(draftRow).toBeVisible();
				await draftRow
					.getByLabel("Loại", { exact: true })
					.selectOption(item.type);
				await draftRow.getByLabel("Từ vựng").fill(item.word);
				await draftRow.getByLabel("Nghĩa tiếng Việt").fill(item.translation);
				await draftRow
					.locator('[data-testid^="vocab-save-word-draft-"]')
					.click();
				await expect(draftRow).toHaveCount(0, { timeout: 10_000 });
			}

			const db3 = openDb();
			try {
				const rows = await db3.execute({
					sql: "SELECT id FROM vocab_word WHERE deck_id = ? ORDER BY sort_order ASC, id ASC",
					args: [deckId],
				});
				wordIds = rows.rows.map((r) =>
					String((r as Record<string, unknown>).id ?? ""),
				);
			} finally {
				db3.close();
			}
			expect(wordIds).toHaveLength(3);
			const [w1Id, w2Id, w3Id] = wordIds as [string, string, string];

			// Bulk generate button shows 3 missing words
			const bulkBtn = page.getByTestId("vocab-editor-generate-all-images-btn");
			await expect(bulkBtn).toContainText("Tạo ảnh AI (3 từ thiếu)");

			// 1) Generate single AI image for word 1
			await page.getByTestId(`vocab-generate-image-${w1Id}`).click();
			const w1Preview = page.getByTestId(`vocab-image-preview-${w1Id}`);
			await expect(w1Preview).toBeVisible({ timeout: 15_000 });
			await expect
				.poll(() =>
					w1Preview.evaluate((el) => (el as HTMLImageElement).naturalWidth),
				)
				.toBeGreaterThan(0);
			await expect(
				page.getByTestId(`vocab-generate-image-${w1Id}`),
			).toContainText("Tạo lại AI");
			await expect(bulkBtn).toContainText("Tạo ảnh AI (2 từ thiếu)");

			// 2) Regenerate AI image for word 1
			await page.getByTestId(`vocab-generate-image-${w1Id}`).click();
			await expect(
				page.getByTestId(`vocab-generate-image-${w1Id}`),
			).toContainText("Tạo lại AI", { timeout: 15_000 });
			await expect
				.poll(() =>
					w1Preview.evaluate((el) => (el as HTMLImageElement).naturalWidth),
				)
				.toBeGreaterThan(0);

			// 3) Bulk generate remaining 2 missing words
			await bulkBtn.click();
			const w2Preview = page.getByTestId(`vocab-image-preview-${w2Id}`);
			const w3Preview = page.getByTestId(`vocab-image-preview-${w3Id}`);
			await expect(w2Preview).toBeVisible({ timeout: 15_000 });
			await expect(w3Preview).toBeVisible({ timeout: 15_000 });
			await expect(bulkBtn).toHaveCount(0, { timeout: 15_000 });

			await expect
				.poll(() =>
					w2Preview.evaluate((el) => (el as HTMLImageElement).naturalWidth),
				)
				.toBeGreaterThan(0);
			await expect
				.poll(() =>
					w3Preview.evaluate((el) => (el as HTMLImageElement).naturalWidth),
				)
				.toBeGreaterThan(0);

			// Capture 3-viewport Light & Dark screenshots of the editor with generated images
			await captureEditorShots(page, "light");
			await page.evaluate(() => document.documentElement.classList.add("dark"));
			await captureEditorShots(page, "dark");
			await page.evaluate(() =>
				document.documentElement.classList.remove("dark"),
			);

			await page.getByRole("button", { name: "Hoàn tất" }).click();

			// Suggest deck to student
			await page.getByTestId(`vocab-suggest-deck-${deckId}`).click();
			await page
				.getByTestId("vocab-suggest-student-select")
				.selectOption(studentId);
			await page.getByTestId("vocab-suggest-submit").click();
			await expect(page.getByTestId("vocab-suggestion-list")).toContainText(
				studentName,
				{ timeout: 15_000 },
			);
			await page.getByTestId("vocab-suggest-close").click();
		});

		test("student views generated custom vocab illustrations in deck detail and LearnIntroCard", async ({
			page,
		}) => {
			await page.goto(`${LMS_ORIGIN}/login`);
			await page.locator("#tab-signup").click();
			await page.locator("#signup-name").fill(studentName);
			await page.locator("#signup-email").fill(studentEmail);
			await page.locator("#signup-password").fill(PASSWORD);
			await page.locator("#signup-confirm-password").fill(PASSWORD);
			await page.locator("#signup-accept-terms").check();
			await page.locator("#panel-signup button[type='submit']").click();
			await expect(page.getByText("Email chưa được xác thực")).toBeVisible({
				timeout: 15_000,
			});
			await verifyStudentEmailFromMailLog(page, studentEmail);
			await expect(page.getByTestId("vocab-home-entry")).toBeVisible();

			await page.goto(`${STUDENT_BASE_URL}/practice/vocabulary`);
			const acceptBtn = page.getByRole("button", {
				name: new RegExp(`Bắt đầu học AI Custom Deck ${runToken}`),
			});
			await expect(acceptBtn).toBeVisible({ timeout: 15_000 });
			await acceptBtn.click();

			await expect(page).toHaveURL(
				new RegExp(`/practice/vocabulary/${deckId}$`),
				{ timeout: 15_000 },
			);

			for (const wId of wordIds) {
				const img = page.getByTestId(`vocab-deck-word-image-${wId}`);
				await expect(img).toBeVisible({ timeout: 15_000 });
				await expect
					.poll(() =>
						img.evaluate((el) => (el as HTMLImageElement).naturalWidth),
					)
					.toBeGreaterThan(0);
			}

			await page.getByTestId("vocab-start-learn-btn").click();
			const introImage = page.getByTestId("vocab-intro-image");
			await expect(introImage).toBeVisible({ timeout: 15_000 });
			await expect
				.poll(() =>
					introImage.evaluate((el) => (el as HTMLImageElement).naturalWidth),
				)
				.toBeGreaterThan(0);
		});
	});
