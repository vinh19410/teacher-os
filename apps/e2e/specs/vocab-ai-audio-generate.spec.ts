import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import { signUpViaApi, verifyStudentEmailFromMailLog } from "./helpers";
import { LMS_ORIGIN, STUDENT_BASE_URL, TEACHER_BASE_URL } from "./origins";

const PASSWORD = "password-8chars";
const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const teacherEmail = `vocab.audio.teacher.${runToken}@example.com`;
const studentEmail = `vocab.audio.student.${runToken}@example.com`;
const teacherName = "Giáo viên Mẫu";
const studentName = "Nguyễn Minh An";

const POT_SCREENSHOT_DIR = fileURLToPath(
	new URL("../../../plans/261222-vocab-vieneu-audio/pot", import.meta.url).href,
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

async function maybeSavePot(page: Page, filename: string) {
	if (process.env.SAVE_VIENEU_POT !== "1") return;
	mkdirSync(POT_SCREENSHOT_DIR, { recursive: true });
	await page.screenshot({
		path: `${POT_SCREENSHOT_DIR}/${filename}`,
		fullPage: false,
	});
}

test.describe
	.serial("VieNeu vocab audio generation & anti-overlap playback", () => {
		let orgId = "";
		let studentId = "";
		let deckId = "";
		let wordIds: string[] = [];
		let errorDeckId = "";
		let errorWordIds: {
			fail: string;
			rateLimit: string;
			quota: string;
		} = { fail: "", rateLimit: "", quota: "" };
		let jaDeckId = "";
		let jaWordId = "";

		test("teacher generates, regenerates, bulk-generates, stops, handles errors, and enforces English-only guard", async ({
			page,
		}) => {
			await signUpViaApi(page, {
				name: teacherName,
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

				// Seed an English error-test deck and a non-English Japanese deck
				errorDeckId = crypto.randomUUID();
				await db.execute({
					sql: `INSERT INTO vocab_deck (id, org_id, class_id, title, lang, created_at, updated_at)
						VALUES (?,?,NULL,?,'en',?,?)`,
					args: [errorDeckId, orgId, `Audio Error Deck ${runToken}`, now, now],
				});
				errorWordIds = {
					fail: crypto.randomUUID(),
					rateLimit: crypto.randomUUID(),
					quota: crypto.randomUUID(),
				};
				await db.batch(
					[
						{
							sql: `INSERT INTO vocab_word (id, deck_id, word, entry_type, translation, sort_order, created_at, updated_at)
								VALUES (?,?,'__vieneu_fail__','word','lỗi 502',0,?,?)`,
							args: [errorWordIds.fail, errorDeckId, now, now],
						},
						{
							sql: `INSERT INTO vocab_word (id, deck_id, word, entry_type, translation, sort_order, created_at, updated_at)
								VALUES (?,?,'__vieneu_rate_limit__','word','lỗi 429',1,?,?)`,
							args: [errorWordIds.rateLimit, errorDeckId, now, now],
						},
						{
							sql: `INSERT INTO vocab_word (id, deck_id, word, entry_type, translation, sort_order, created_at, updated_at)
								VALUES (?,?,'__vieneu_quota__','word','hết quota',2,?,?)`,
							args: [errorWordIds.quota, errorDeckId, now, now],
						},
					],
					"write",
				);

				jaDeckId = crypto.randomUUID();
				jaWordId = crypto.randomUUID();
				await db.batch(
					[
						{
							sql: `INSERT INTO vocab_deck (id, org_id, class_id, title, lang, created_at, updated_at)
								VALUES (?,?,NULL,?,'ja',?,?)`,
							args: [jaDeckId, orgId, `Japanese Deck ${runToken}`, now, now],
						},
						{
							sql: `INSERT INTO vocab_word (id, deck_id, word, entry_type, translation, sort_order, created_at, updated_at)
								VALUES (?,?,'こんにちは','word','xin chào',0,?,?)`,
							args: [jaWordId, jaDeckId, now, now],
						},
					],
					"write",
				);
			} finally {
				db.close();
			}

			await page.goto(`${TEACHER_BASE_URL}/vocab`);
			await expect(
				page.getByRole("button", { name: "Tạo bộ từ" }),
			).toBeVisible();
			await page.getByRole("button", { name: "Tạo bộ từ" }).click();
			await page.getByLabel("Tiêu đề bộ từ").fill("IELTS Environment Audio");
			await page.getByLabel("Chủ đề").fill("Environment");
			await page.getByTestId("vocab-create-deck-submit").click();

			const db2 = openDb();
			try {
				let foundDeckId: string | undefined;
				for (let attempt = 0; attempt < 20; attempt++) {
					const rows = await db2.execute({
						sql: "SELECT id FROM vocab_deck WHERE org_id = ? AND title = ? LIMIT 1",
						args: [orgId, "IELTS Environment Audio"],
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

			const wordsToAdd = [
				{ word: "sustainable", translation: "bền vững", type: "word" },
				{ word: "habitat", translation: "môi trường sống", type: "word" },
				{
					word: "carbon footprint",
					translation: "dấu chân carbon",
					type: "chunk",
				},
				{ word: "resilient", translation: "kiên cường", type: "word" },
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
			expect(wordIds).toHaveLength(4);
			const [w1Id, w2Id, w3Id, w4Id] = wordIds as [
				string,
				string,
				string,
				string,
			];

			const bulkAudioBtn = page.getByTestId(
				"vocab-editor-generate-all-audio-btn",
			);
			await expect(bulkAudioBtn).toContainText("Tạo audio (4 từ thiếu)");

			// 1) Single-word generate on word 1
			await page.getByTestId(`vocab-generate-audio-${w1Id}`).click();
			await expect(
				page.getByTestId(`vocab-generate-audio-${w1Id}`),
			).toContainText("Tạo lại audio", { timeout: 15_000 });
			await expect(
				page.getByTestId(`vocab-word-row-${w1Id}`).getByText("Đã có audio"),
			).toBeVisible();
			await expect(
				page.getByTestId(`vocab-preview-audio-${w1Id}`),
			).toBeVisible();
			await expect(bulkAudioBtn).toContainText("Tạo audio (3 từ thiếu)");

			let initialAudioKey = "";
			const db4 = openDb();
			try {
				const rs = await db4.execute({
					sql: "SELECT audio_key FROM vocab_word WHERE id = ?",
					args: [w1Id],
				});
				initialAudioKey = String(
					(rs.rows[0] as Record<string, unknown> | undefined)?.audio_key ?? "",
				);
			} finally {
				db4.close();
			}
			expect(initialAudioKey).toMatch(
				new RegExp(`^vocab/${orgId}/${w1Id}/vieneu-michael-.+\\.mp3$`),
			);

			// Teacher editor POT shots across desktop light/dark, tablet light, mobile light (+ 320px reflow check)
			await page.setViewportSize({ width: 1440, height: 900 });
			await page.waitForTimeout(150);
			await assertNoHorizontalOverflow(page, "teacher-editor-desktop-light");
			await maybeSavePot(page, "teacher-editor-desktop-1440-light.png");

			await page.evaluate(() => document.documentElement.classList.add("dark"));
			await page.waitForTimeout(150);
			await assertNoHorizontalOverflow(page, "teacher-editor-desktop-dark");
			await maybeSavePot(page, "teacher-editor-desktop-1440-dark.png");
			await page.evaluate(() =>
				document.documentElement.classList.remove("dark"),
			);

			await page.setViewportSize({ width: 768, height: 1024 });
			await page.waitForTimeout(150);
			await assertNoHorizontalOverflow(page, "teacher-editor-tablet-light");
			await maybeSavePot(page, "teacher-editor-tablet-768-light.png");

			await page.setViewportSize({ width: 375, height: 812 });
			await page
				.getByTestId(`vocab-generate-audio-${w1Id}`)
				.scrollIntoViewIfNeeded();
			await page.waitForTimeout(150);
			await assertNoHorizontalOverflow(page, "teacher-editor-mobile-light");
			await maybeSavePot(page, "teacher-editor-mobile-375-light.png");

			await page.setViewportSize({ width: 320, height: 568 });
			await page.waitForTimeout(100);
			await assertNoHorizontalOverflow(page, "teacher-editor-reflow-320");
			await page.setViewportSize({ width: 1440, height: 900 });

			// 2) First preview fetch (bytes captured) -> Regenerate -> Second preview uses cache: "no-store" and returns fresh MP3 bytes
			const previewUrlPart = `/api/kernel/vocab/words/${w1Id}/audio`;
			const firstPreviewPromise = page.waitForResponse(
				(r) =>
					r.url().includes(previewUrlPart) && r.request().method() === "GET",
			);
			await page.getByTestId(`vocab-preview-audio-${w1Id}`).click();
			const firstPreviewRes = await firstPreviewPromise;
			expect(firstPreviewRes.status()).toBe(200);
			expect(firstPreviewRes.headers()["content-type"]).toContain("audio/mpeg");
			const firstPreviewBytes = await firstPreviewRes.body();

			// Stop preview by clicking regenerate while preview may still be active
			await page.getByTestId(`vocab-generate-audio-${w1Id}`).click();
			await expect(
				page.getByTestId(`vocab-generate-audio-${w1Id}`),
			).toContainText("Tạo lại audio", { timeout: 15_000 });

			let regeneratedAudioKey = "";
			const db5 = openDb();
			try {
				const rs = await db5.execute({
					sql: "SELECT audio_key FROM vocab_word WHERE id = ?",
					args: [w1Id],
				});
				regeneratedAudioKey = String(
					(rs.rows[0] as Record<string, unknown> | undefined)?.audio_key ?? "",
				);
			} finally {
				db5.close();
			}
			expect(regeneratedAudioKey).toMatch(
				new RegExp(`^vocab/${orgId}/${w1Id}/vieneu-michael-.+\\.mp3$`),
			);
			expect(regeneratedAudioKey).not.toBe(initialAudioKey);

			// Confirm preview fetch sends cache: "no-store" via scoped fetch spy & serves fresh bytes
			const secondPreviewPromise = page.waitForResponse(
				(r) =>
					r.url().includes(previewUrlPart) && r.request().method() === "GET",
			);
			await page.evaluate((urlPart) => {
				const w = window as unknown as {
					__origVocabFetch?: typeof window.fetch;
					__lastVocabAudioPreviewCache?: string | null;
				};
				w.__origVocabFetch = window.fetch;
				w.__lastVocabAudioPreviewCache = null;
				window.fetch = function wrappedVocabFetch(input, init) {
					const reqUrl =
						typeof input === "string"
							? input
							: input instanceof URL
								? input.toString()
								: input.url;
					if (reqUrl.includes(urlPart)) {
						w.__lastVocabAudioPreviewCache = init?.cache ?? null;
					}
					return (w.__origVocabFetch as typeof window.fetch).call(
						this,
						input,
						init,
					);
				};
			}, previewUrlPart);
			let lastCacheMode: string | null = null;
			try {
				await page.getByTestId(`vocab-preview-audio-${w1Id}`).click();
				const secondPreviewRes = await secondPreviewPromise;
				expect(secondPreviewRes.status()).toBe(200);
				const secondPreviewBytes = await secondPreviewRes.body();
				expect(Buffer.compare(firstPreviewBytes, secondPreviewBytes)).not.toBe(
					0,
				);
				lastCacheMode = await page.evaluate(() => {
					const w = window as unknown as {
						__lastVocabAudioPreviewCache?: string | null;
					};
					return w.__lastVocabAudioPreviewCache ?? null;
				});
			} finally {
				await page.evaluate(() => {
					const w = window as unknown as {
						__origVocabFetch?: typeof window.fetch;
						__lastVocabAudioPreviewCache?: string | null;
					};
					if (w.__origVocabFetch) {
						window.fetch = w.__origVocabFetch;
						delete w.__origVocabFetch;
					}
					delete w.__lastVocabAudioPreviewCache;
				});
			}
			expect(lastCacheMode).toBe("no-store");

			// Stop preview before starting bulk generation if still pressed
			const previewBtn = page.getByTestId(`vocab-preview-audio-${w1Id}`);
			if ((await previewBtn.getAttribute("aria-pressed")) === "true") {
				await previewBtn.click();
			}

			// 3) Bulk generate + Stop button
			let releaseHeldRoute: (() => void) | undefined;
			const heldGate = new Promise<void>((resolve) => {
				releaseHeldRoute = resolve;
			});
			await page.route(
				`**/api/kernel/vocab/words/${w2Id}/audio/generate`,
				async (route) => {
					await heldGate;
					await route.abort("aborted").catch(() => undefined);
				},
			);
			await bulkAudioBtn.click();
			await expect(page.getByTestId("vocab-bulk-audio-progress")).toContainText(
				"Đang tạo audio giọng Michael (1/3): habitat",
			);
			await page.getByTestId("vocab-bulk-audio-stop-btn").click();
			releaseHeldRoute?.();
			await expect(page.getByTestId("vocab-bulk-audio-progress")).toHaveCount(
				0,
				{ timeout: 10_000 },
			);
			await page.unroute(`**/api/kernel/vocab/words/${w2Id}/audio/generate`);

			// Finish bulk generation for remaining 3 missing words
			await bulkAudioBtn.click();
			await expect(bulkAudioBtn).toHaveCount(0, { timeout: 20_000 });
			for (const wId of [w2Id, w3Id, w4Id]) {
				await expect(
					page.getByTestId(`vocab-generate-audio-${wId}`),
				).toContainText("Tạo lại audio");
			}
			await page.getByRole("button", { name: "Hoàn tất" }).click();

			// 4) Error handling deck (__vieneu_fail__, __vieneu_rate_limit__, __vieneu_quota__)
			await page.getByTestId(`vocab-edit-deck-${errorDeckId}`).click();
			await expect(
				page.getByTestId(`vocab-word-row-${errorWordIds.fail}`),
			).toBeVisible();

			await page
				.getByTestId(`vocab-generate-audio-${errorWordIds.fail}`)
				.click();
			await expect(
				page.getByText(
					"Không tạo được audio phát âm AI. Bạn có thể thử lại hoặc tải file tay.",
				),
			).toBeVisible({ timeout: 10_000 });

			await page
				.getByTestId(`vocab-generate-audio-${errorWordIds.rateLimit}`)
				.click();
			await expect(
				page.getByText(
					"Dịch vụ tạo audio AI đang bận, vui lòng thử lại sau ít giây.",
				),
			).toBeVisible({ timeout: 10_000 });

			await page
				.getByTestId(`vocab-generate-audio-${errorWordIds.quota}`)
				.click();
			await expect(
				page.getByText(
					"Tài khoản VieNeu đã hết hạn mức token tạo audio AI. Vui lòng nạp thêm hoặc tải file tay.",
				),
			).toBeVisible({ timeout: 10_000 });
			await page.getByRole("button", { name: "Hoàn tất" }).click();

			// 5) Non-English deck hides bulk button and disables row button with tooltip
			await page.getByTestId(`vocab-edit-deck-${jaDeckId}`).click();
			await expect(
				page.getByTestId(`vocab-word-row-${jaWordId}`),
			).toBeVisible();
			await expect(
				page.getByTestId("vocab-editor-generate-all-audio-btn"),
			).toHaveCount(0);
			const jaGenBtn = page.getByTestId(`vocab-generate-audio-${jaWordId}`);
			await expect(jaGenBtn).toBeDisabled();
			await expect(jaGenBtn).toHaveAttribute(
				"title",
				"Giọng đọc Michael hiện chỉ hỗ trợ bộ từ tiếng Anh",
			);
			await page.getByRole("button", { name: "Hoàn tất" }).click();

			// 6) Suggest clean English deck to student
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

		test("student plays real generated audio with single active playback across rows and 1.0x/0.6x speeds", async ({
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

			// Keep the short 0.26s deterministic test MP3 looping during overlap assertions & POT captures
			// while still running real Chromium audio decode and real HTMLMediaElement.play() events.
			await page.addInitScript(() => {
				const origPlay = HTMLMediaElement.prototype.play;
				HTMLMediaElement.prototype.play = function playWithLoop() {
					this.loop = true;
					return origPlay.call(this);
				};
			});

			await page.goto(`${STUDENT_BASE_URL}/practice/vocabulary`);
			const acceptBtn = page.getByRole("button", {
				name: /Bắt đầu học IELTS Environment Audio/,
			});
			await expect(acceptBtn).toBeVisible({ timeout: 15_000 });
			await acceptBtn.click();

			await expect(page).toHaveURL(
				new RegExp(`/practice/vocabulary/${deckId}$`),
				{ timeout: 15_000 },
			);

			const [w1Id, w2Id] = wordIds as [string, string, string, string];
			for (const wId of wordIds) {
				const btn = page.getByTestId(`vocab-deck-word-audio-${wId}-compact`);
				await expect(btn).toBeVisible({ timeout: 15_000 });
				await expect(btn).toHaveAttribute("data-audio-source", "file");
			}

			// Verify real audio fetch returns 200 audio/mpeg and row 1 button turns active (bg-primary)
			const w1AudioResPromise = page.waitForResponse(
				(r) =>
					r.url().includes(`/api/student/vocab/audio/${w1Id}`) &&
					r.request().method() === "GET",
			);
			const btn1 = page.getByTestId(`vocab-deck-word-audio-${w1Id}-compact`);
			const btn2 = page.getByTestId(`vocab-deck-word-audio-${w2Id}-compact`);
			await btn1.click();
			const w1AudioRes = await w1AudioResPromise;
			expect(w1AudioRes.status()).toBe(200);
			expect(w1AudioRes.headers()["content-type"]).toContain("audio/mpeg");
			await expect(btn1).toHaveAttribute("aria-pressed", "true", {
				timeout: 10_000,
			});

			await page.setViewportSize({ width: 1440, height: 900 });
			await page.waitForTimeout(150);
			await assertNoHorizontalOverflow(page, "student-deck-desktop-light");
			await maybeSavePot(page, "student-deck-desktop-1440-light.png");

			// Clicking word 2 stops word 1 (single active playback across rows)
			await btn2.click();
			await expect(btn2).toHaveAttribute("aria-pressed", "true", {
				timeout: 10_000,
			});
			await expect(btn1).toHaveAttribute("aria-pressed", "false");

			// Clicking word 2 again toggles stop
			await btn2.click();
			await expect(btn2).toHaveAttribute("aria-pressed", "false");

			// Learn card: file source, real readyState >= 1, 1.0x -> 0.6x with no overlap
			await page.getByTestId("vocab-start-learn-btn").click();
			const introAudioGroup = page.getByTestId("vocab-intro-audio");
			await expect(introAudioGroup).toBeVisible({ timeout: 15_000 });
			await expect(introAudioGroup).toHaveAttribute(
				"data-audio-source",
				"file",
			);
			await expect
				.poll(() =>
					page.evaluate(() => {
						const el = document.querySelector("audio");
						return el ? el.readyState : 0;
					}),
				)
				.toBeGreaterThanOrEqual(1);

			const normalBtn = page.getByTestId("vocab-intro-audio-normal");
			const slowBtn = page.getByTestId("vocab-intro-audio-slow");

			await normalBtn.click();
			await expect(normalBtn).toHaveAttribute("aria-pressed", "true");
			await expect(slowBtn).toHaveAttribute("aria-pressed", "false");
			expect(
				await page.evaluate(
					() => document.querySelector("audio")?.playbackRate ?? 0,
				),
			).toBe(1);

			await slowBtn.click();
			await expect(slowBtn).toHaveAttribute("aria-pressed", "true");
			await expect(normalBtn).toHaveAttribute("aria-pressed", "false");
			expect(
				await page.evaluate(
					() => document.querySelector("audio")?.playbackRate ?? 0,
				),
			).toBe(0.6);
			const activeAudioCount = await page.evaluate(
				() =>
					Array.from(document.querySelectorAll("audio")).filter(
						(el) => !el.paused,
					).length,
			);
			expect(activeAudioCount).toBeLessThanOrEqual(1);

			await page.setViewportSize({ width: 375, height: 812 });
			await page.evaluate(() => document.documentElement.classList.add("dark"));
			await page.waitForTimeout(150);
			await assertNoHorizontalOverflow(page, "student-learn-card-mobile-dark");
			await maybeSavePot(page, "student-learn-card-mobile-375-dark.png");
		});
	});
