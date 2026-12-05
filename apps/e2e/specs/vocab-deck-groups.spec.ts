import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Client, createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import { signUpViaApi, verifyStudentEmailFromMailLog } from "./helpers";
import { LMS_ORIGIN, STUDENT_BASE_URL, TEACHER_BASE_URL } from "./origins";

const PASSWORD = "password-8chars";
const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const teacherEmail = `vocabgroups.${runToken}@test.local`;
const sourceClassName = `IELTS Source ${runToken}`;
const targetClassName = `IELTS Target ${runToken}`;

function openDb(): Client {
	const client = createClient({
		url: `file:${new URL("../local.db", import.meta.url).pathname}`,
	});
	void client.execute("PRAGMA busy_timeout = 5000;");
	return client;
}

test.describe
	.serial("vocab deck groups & bulk group picker flow", () => {
		test("teacher manages groups, assigns/filters decks, bulk-clones >500 words across batches with group preserved, and safely deletes group", async ({
			page,
		}) => {
			const potDir = process.env.CAPTURE_POT_DIR?.trim() ?? "";
			if (potDir) {
				mkdirSync(potDir, { recursive: true });
			}

			await signUpViaApi(page, {
				name: "Vocab Group Teacher",
				email: teacherEmail,
				password: PASSWORD,
			});

			let orgId = "";
			const sourceClassId = crypto.randomUUID();
			const targetClassId = crypto.randomUUID();
			const starterDeckId = crypto.randomUUID();
			const ungroupedDeckId = crypto.randomUUID();
			const now = Date.now();

			const db = openDb();
			try {
				for (let attempt = 0; attempt < 30; attempt++) {
					const orgRow = await db.execute({
						sql: `SELECT m.org_id AS id FROM membership m JOIN user u ON u.id = m.user_id
					WHERE lower(u.email) = lower(?) ORDER BY m.created_at, m.id LIMIT 1`,
						args: [teacherEmail],
					});
					const first = orgRow.rows[0];
					if (first && typeof first.id === "string") {
						orgId = first.id;
						break;
					}
					await page.waitForTimeout(300);
				}
				expect(orgId.length, "teacher org bootstrapped").toBeGreaterThan(0);

				await db.execute({
					sql: "INSERT INTO class (id, org_id, name, created_at) VALUES (?,?,?,?)",
					args: [sourceClassId, orgId, sourceClassName, now],
				});
				await db.execute({
					sql: "INSERT INTO class (id, org_id, name, created_at) VALUES (?,?,?,?)",
					args: [targetClassId, orgId, targetClassName, now + 1],
				});

				// Seed 2 starter independent decks on /vocab
				await db.execute({
					sql: `INSERT INTO vocab_deck (id, org_id, class_id, title, lesson_number, topic, lang, created_at, updated_at)
				VALUES (?,?,NULL,?,?,?,?,?,?)`,
					args: [
						starterDeckId,
						orgId,
						"Lesson 01 – Friends & Introductions",
						1,
						"Friends & Introductions",
						"en",
						now,
						now,
					],
				});
				await db.execute({
					sql: `INSERT INTO vocab_deck (id, org_id, class_id, title, lesson_number, topic, lang, created_at, updated_at)
				VALUES (?,?,NULL,?,?,?,?,?,?)`,
					args: [
						ungroupedDeckId,
						orgId,
						"Standalone Unassigned Deck",
						null,
						null,
						"en",
						now + 5,
						now + 5,
					],
				});
			} finally {
				db.close();
			}

			// 1) Visit /teacher/vocab -> open Quản lý nhóm -> create, duplicate check, rename
			await page.setViewportSize({ width: 1440, height: 900 });
			await page.goto(`${TEACHER_BASE_URL}/vocab`);
			await expect(
				page.getByTestId(`vocab-deck-row-${starterDeckId}`),
			).toBeVisible();

			await page.getByTestId("vocab-manage-groups-btn").click();
			await expect(page.getByTestId("vocab-group-list")).toBeVisible();

			await page
				.getByTestId("vocab-group-create-input")
				.fill("IELTS Foundation");
			await page.getByTestId("vocab-group-create-submit").click();
			await expect(page.getByTestId("vocab-group-list")).toContainText(
				"IELTS Foundation",
			);

			// Duplicate case-insensitive check -> inline error
			await page
				.getByTestId("vocab-group-create-input")
				.fill("ielts foundation");
			await page.getByTestId("vocab-group-create-submit").click();
			await expect(page.getByTestId("vocab-group-create-error")).toContainText(
				"đã tồn tại",
			);

			// Create second group and rename it
			await page.getByTestId("vocab-group-create-input").fill("Giao tiếp A1");
			await page.getByTestId("vocab-group-create-submit").click();
			await expect(page.getByTestId("vocab-group-list")).toContainText(
				"Giao tiếp A1",
			);

			let ieltsGroupId = "";
			let commGroupId = "";
			const dbGroups = openDb();
			try {
				const rows = await dbGroups.execute({
					sql: "SELECT id, name FROM vocab_group WHERE org_id = ?",
					args: [orgId],
				});
				ieltsGroupId = String(
					rows.rows.find((r) => String(r.name) === "IELTS Foundation")?.id ??
						"",
				);
				commGroupId = String(
					rows.rows.find((r) => String(r.name) === "Giao tiếp A1")?.id ?? "",
				);
			} finally {
				dbGroups.close();
			}
			expect(ieltsGroupId.length).toBeGreaterThan(0);
			expect(commGroupId.length).toBeGreaterThan(0);

			await page.getByTestId(`vocab-group-rename-btn-${commGroupId}`).click();
			await page
				.getByTestId(`vocab-group-rename-input-${commGroupId}`)
				.fill("Giao tiếp Cơ bản");
			await page
				.getByTestId(`vocab-group-rename-submit-${commGroupId}`)
				.click();
			await expect(
				page.getByTestId(`vocab-group-row-${commGroupId}`),
			).toContainText("Giao tiếp Cơ bản");

			if (potDir) {
				await page.screenshot({
					path: join(potDir, "832-group-manager-desktop-1440x900-light.png"),
				});
			}

			await page.keyboard.press("Escape");
			await expect(page.getByTestId("vocab-group-list")).toHaveCount(0);

			// 2) Edit deck modal -> assign group + screenshot matching user reference
			await page.getByTestId(`vocab-rename-deck-${starterDeckId}`).click();
			await page
				.getByTestId("vocab-edit-deck-group")
				.selectOption(ieltsGroupId);
			if (potDir) {
				await page.screenshot({
					path: join(potDir, "832-edit-deck-group-desktop-1440x900-light.png"),
				});
			}
			await page.getByTestId("vocab-rename-deck-submit").click();
			await expect(
				page.getByTestId(`vocab-deck-group-badge-${starterDeckId}`),
			).toHaveText("IELTS Foundation");

			// Test group filter on /vocab list
			await page
				.getByTestId("vocab-deck-group-filter")
				.selectOption(ieltsGroupId);
			await expect(
				page.getByTestId(`vocab-deck-row-${starterDeckId}`),
			).toBeVisible();
			await expect(
				page.getByTestId(`vocab-deck-row-${ungroupedDeckId}`),
			).toHaveCount(0);

			await page
				.getByTestId("vocab-deck-group-filter")
				.selectOption("ungrouped");
			await expect(
				page.getByTestId(`vocab-deck-row-${ungroupedDeckId}`),
			).toBeVisible();
			await expect(
				page.getByTestId(`vocab-deck-row-${starterDeckId}`),
			).toHaveCount(0);

			await page.getByTestId("vocab-deck-group-filter-clear").click();
			await expect(
				page.getByTestId(`vocab-deck-row-${starterDeckId}`),
			).toBeVisible();

			// 3) Seed 20 decks x 28 words (= 560 words -> 20 + 560 = 580 statements > 500 -> 2 batches!)
			// in IELTS Source under IELTS Foundation + 1 deck under Giao tiếp Cơ bản
			const bulkDeckIds: string[] = [];
			const commDeckId = crypto.randomUUID();
			const dbSeedBulk = openDb();
			try {
				for (let d = 1; d <= 20; d++) {
					const dId = crypto.randomUUID();
					bulkDeckIds.push(dId);
					await dbSeedBulk.execute({
						sql: `INSERT INTO vocab_deck (id, org_id, class_id, group_id, title, lesson_number, topic, lang, created_at, updated_at)
					VALUES (?,?,?,?,?,?,?,?,?,?)`,
						args: [
							dId,
							orgId,
							sourceClassId,
							ieltsGroupId,
							`Foundation Lesson ${String(d).padStart(2, "0")}`,
							d,
							`Topic ${d}`,
							"en",
							now + 100 + d,
							now + 100 + d,
						],
					});
					for (let w = 1; w <= 28; w++) {
						await dbSeedBulk.execute({
							sql: `INSERT INTO vocab_word (id, deck_id, word, entry_type, translation, sort_order, created_at, updated_at)
						VALUES (?,?,?,?,?,?,?,?)`,
							args: [
								crypto.randomUUID(),
								dId,
								`word_${d}_${w}`,
								"word",
								`nghia_${d}_${w}`,
								w - 1,
								now + 100 + d,
								now + 100 + d,
							],
						});
					}
				}

				await dbSeedBulk.execute({
					sql: `INSERT INTO vocab_deck (id, org_id, class_id, group_id, title, lang, created_at, updated_at)
				VALUES (?,?,?,?,?,?,?,?)`,
					args: [
						commDeckId,
						orgId,
						sourceClassId,
						commGroupId,
						"Everyday Greetings",
						"en",
						now + 500,
						now + 500,
					],
				});
			} finally {
				dbSeedBulk.close();
			}

			// 4) Go to IELTS Target class -> Từ vựng tab -> Thêm từ thư viện -> Bộ từ đã tạo
			await page.goto(`${TEACHER_BASE_URL}/classes/${targetClassId}`);
			await page.getByRole("tab", { name: "Từ vựng" }).click();
			await page.getByTestId("vocab-add-from-library").click();
			await page.getByRole("tab", { name: "Bộ từ đã tạo" }).click();
			await expect(page.getByTestId("vocab-teacher-decks-tab")).toBeVisible();

			// Filter by IELTS Foundation + source class -> exact 20 decks (560 words)
			await page
				.getByTestId("vocab-teacher-group-filter")
				.selectOption(`group:${ieltsGroupId}`);
			await page
				.getByTestId("vocab-teacher-source-filter")
				.selectOption(`class:${sourceClassId}`);

			await expect(
				page.getByTestId(`vocab-teacher-deck-${bulkDeckIds[0]}`),
			).toBeVisible();
			await expect(
				page.getByTestId(`vocab-teacher-group-badge-${bulkDeckIds[0]}`),
			).toHaveText("IELTS Foundation");
			await expect(
				page.getByTestId(`vocab-teacher-deck-${commDeckId}`),
			).toHaveCount(0);

			// Select all 20 decks (>500 words -> 2 batches)
			await page.getByTestId("vocab-teacher-select-all").click();
			await expect(
				page.getByTestId("vocab-library-selection-summary"),
			).toContainText("Đã chọn 20 bộ · 560 từ (2 lượt gửi)");
			await expect(page.getByTestId("vocab-library-confirm-btn")).toBeEnabled();

			// Verify 3 viewports (1440x900, 768x1024, 375x812) + 320px reflow + dark mode
			for (const vp of [
				{ width: 1440, height: 900, name: "desktop-1440x900" },
				{ width: 768, height: 1024, name: "tablet-768x1024" },
				{ width: 375, height: 812, name: "mobile-375x812" },
			]) {
				await page.setViewportSize({ width: vp.width, height: vp.height });
				const overflow = await page.evaluate(
					() =>
						document.documentElement.scrollWidth >
						document.documentElement.clientWidth,
				);
				expect(overflow, `no horizontal overflow at ${vp.name}`).toBe(false);
				if (potDir) {
					await page.screenshot({
						path: join(potDir, `832-group-picker-bulk-${vp.name}-light.png`),
					});
				}
			}

			await page.setViewportSize({ width: 320, height: 640 });
			const modalReflow = await page.evaluate(() => {
				const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
				return {
					dialogOverflow: dialog
						? dialog.scrollWidth > dialog.clientWidth
						: true,
				};
			});
			expect(modalReflow.dialogOverflow, "modal fits at 320px").toBe(false);

			await page.setViewportSize({ width: 1440, height: 900 });
			await page.evaluate(() => {
				document.documentElement.classList.add("dark");
			});
			await page.waitForTimeout(300);
			if (potDir) {
				await page.screenshot({
					path: join(potDir, "832-group-picker-bulk-desktop-1440x900-dark.png"),
				});
			}
			await page.evaluate(() => {
				document.documentElement.classList.remove("dark");
			});
			await page.waitForTimeout(200);

			// Confirm bulk clone -> 2 sequential requests, modal closes, all 20 decks + 560 words + group_id preserved!
			await page.getByTestId("vocab-library-confirm-btn").click();
			await expect(page.getByTestId("vocab-teacher-decks-tab")).toHaveCount(0, {
				timeout: 30_000,
			});

			const dbVerifyClone = openDb();
			try {
				const clonedDecks = await dbVerifyClone.execute({
					sql: "SELECT id, group_id, source_deck_id FROM vocab_deck WHERE class_id = ?",
					args: [targetClassId],
				});
				expect(clonedDecks.rows).toHaveLength(20);
				for (const row of clonedDecks.rows) {
					expect(String(row.group_id)).toBe(ieltsGroupId);
				}
				const clonedWordCount = await dbVerifyClone.execute({
					sql: `SELECT COUNT(*) AS cnt FROM vocab_word w
				INNER JOIN vocab_deck d ON d.id = w.deck_id
				WHERE d.class_id = ?`,
					args: [targetClassId],
				});
				expect(Number(clonedWordCount.rows[0]?.cnt)).toBe(560);
			} finally {
				dbVerifyClone.close();
			}

			// 4b) Return to /teacher/vocab hub -> default source filter ("independent") keeps bank decks separate from class clones
			await page.goto(`${TEACHER_BASE_URL}/vocab`);
			await expect(page.getByTestId("vocab-deck-source-filter")).toHaveValue(
				"independent",
			);
			await expect(
				page.getByTestId(`vocab-deck-row-${starterDeckId}`),
			).toBeVisible();
			await expect(
				page.getByTestId(`vocab-deck-row-${bulkDeckIds[0]}`),
			).toHaveCount(0);

			// Filter by IELTS Foundation under default "Ngân hàng riêng" -> shows only 1 bank deck, not 40 class clones
			await page
				.getByTestId("vocab-deck-group-filter")
				.selectOption(ieltsGroupId);
			await expect(
				page.getByTestId("vocab-deck-group-filter-count"),
			).toContainText("1 / 2");
			await expect(
				page.getByTestId(`vocab-deck-row-${bulkDeckIds[0]}`),
			).toHaveCount(0);

			// Check 3 viewports + 320px reflow on /vocab with source + group filters visible
			for (const vp of [
				{ width: 1440, height: 900, name: "desktop-1440x900" },
				{ width: 768, height: 1024, name: "tablet-768x1024" },
				{ width: 375, height: 812, name: "mobile-375x812" },
				{ width: 320, height: 640, name: "reflow-320x640" },
			]) {
				await page.setViewportSize({ width: vp.width, height: vp.height });
				await page.waitForTimeout(250);
				const metrics = await page.evaluate(() => ({
					scrollWidth: document.documentElement.scrollWidth,
					clientWidth: document.documentElement.clientWidth,
				}));
				expect(
					metrics.scrollWidth <= metrics.clientWidth,
					`/vocab no horizontal overflow at ${vp.name} (scrollWidth=${metrics.scrollWidth}, clientWidth=${metrics.clientWidth})`,
				).toBe(true);
			}
			await page.setViewportSize({ width: 1440, height: 900 });

			// Switch source filter to IELTS Source class -> shows its 20 class decks, hides bank deck
			await page
				.getByTestId("vocab-deck-source-filter")
				.selectOption(`class:${sourceClassId}`);
			await expect(
				page.getByTestId(`vocab-deck-row-${bulkDeckIds[0]}`),
			).toBeVisible();
			await expect(
				page.getByTestId(`vocab-deck-row-${starterDeckId}`),
			).toHaveCount(0);

			// Clear filters -> restores default "independent" bank view
			await page.getByTestId("vocab-deck-group-filter-clear").click();
			await expect(page.getByTestId("vocab-deck-source-filter")).toHaveValue(
				"independent",
			);
			await expect(
				page.getByTestId(`vocab-deck-row-${starterDeckId}`),
			).toBeVisible();

			// 5) Delete IELTS Foundation group via UI -> decks preserved with group_id = NULL
			await page.getByTestId("vocab-manage-groups-btn").click();
			await page.getByTestId(`vocab-group-delete-btn-${ieltsGroupId}`).click();
			await expect(
				page.getByTestId(`vocab-group-delete-panel-${ieltsGroupId}`),
			).toContainText("41 bộ từ");
			await page
				.getByTestId(`vocab-group-delete-confirm-${ieltsGroupId}`)
				.click();
			await expect(
				page.getByTestId(`vocab-group-row-${ieltsGroupId}`),
			).toHaveCount(0);

			const dbVerifyDelete = openDb();
			try {
				const remainingTargetDecks = await dbVerifyDelete.execute({
					sql: "SELECT COUNT(*) AS cnt, SUM(CASE WHEN group_id IS NULL THEN 1 ELSE 0 END) AS null_cnt FROM vocab_deck WHERE class_id = ?",
					args: [targetClassId],
				});
				expect(Number(remainingTargetDecks.rows[0]?.cnt)).toBe(20);
				expect(Number(remainingTargetDecks.rows[0]?.null_cnt)).toBe(20);
			} finally {
				dbVerifyDelete.close();
			}
		});
	});

async function auditResponsiveAndCapture(
	page: Page,
	label: string,
	potPrefix?: string,
): Promise<void> {
	const viewports = [
		{ width: 1440, height: 900, name: "desktop" },
		{ width: 768, height: 1024, name: "tablet" },
		{ width: 375, height: 812, name: "mobile" },
		{ width: 320, height: 640, name: "reflow" },
	] as const;

	const potDir = process.env.CAPTURE_POT_DIR?.trim() ?? "";
	if (potDir) {
		mkdirSync(potDir, { recursive: true });
	}

	try {
		for (const theme of ["light", "dark"] as const) {
			await page.evaluate(
				(isDark) => document.documentElement.classList.toggle("dark", isDark),
				theme === "dark",
			);
			for (const vp of viewports) {
				await page.setViewportSize({ width: vp.width, height: vp.height });
				await page.waitForTimeout(200);
				const metrics = await page.evaluate(() => ({
					scrollWidth: document.documentElement.scrollWidth,
					clientWidth: document.documentElement.clientWidth,
				}));
				expect(
					metrics.scrollWidth <= metrics.clientWidth,
					`${label} no horizontal overflow at ${vp.name}-${theme} (scrollWidth=${metrics.scrollWidth}, clientWidth=${metrics.clientWidth})`,
				).toBe(true);

				if (
					potDir &&
					potPrefix &&
					((theme === "light" && vp.name !== "reflow") ||
						(theme === "dark" && vp.name === "desktop"))
				) {
					await page.screenshot({
						path: join(potDir, `${potPrefix}-${vp.name}-${theme}.png`),
						fullPage: true,
					});
				}
			}
		}
	} finally {
		await page.evaluate(() =>
			document.documentElement.classList.remove("dark"),
		);
		await page.setViewportSize({ width: 1440, height: 900 });
	}
}

test.describe("teacher vocab folders & bulk move (#1164)", () => {
	test("renders collapsible folders, quick-adds inside folder, bulk-moves via tri-state checkbox, and passes 4-viewport light/dark audit", async ({
		browser,
	}) => {
		const context = await browser.newContext();
		const page = await context.newPage();
		const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
		const email = `vocabfolders.teacher.${token}@test.local`;

		try {
			await signUpViaApi(page, {
				name: "Folder Audit Teacher",
				email,
				password: PASSWORD,
			});

			let orgId = "";
			const grpAlphaId = crypto.randomUUID();
			const grpBetaId = crypto.randomUUID();
			const deckAlphaId = crypto.randomUUID();
			const deckBetaId = crypto.randomUUID();
			const deckUngrouped1Id = crypto.randomUUID();
			const deckUngrouped2Id = crypto.randomUUID();
			const now = Date.now();

			const db = openDb();
			try {
				for (let attempt = 0; attempt < 30; attempt++) {
					const row = await db.execute({
						sql: `SELECT m.org_id AS id FROM membership m JOIN user u ON u.id = m.user_id
						WHERE lower(u.email) = lower(?) ORDER BY m.created_at, m.id LIMIT 1`,
						args: [email],
					});
					const first = row.rows[0];
					if (first && typeof first.id === "string") {
						orgId = first.id;
						break;
					}
					await page.waitForTimeout(250);
				}
				expect(orgId.length).toBeGreaterThan(0);

				await db.execute({
					sql: "INSERT INTO vocab_group (id, org_id, name, normalized_name, created_at, updated_at) VALUES (?,?,?,?,?,?)",
					args: [
						grpAlphaId,
						orgId,
						"Academic IELTS",
						"academic ielts",
						now,
						now,
					],
				});
				await db.execute({
					sql: "INSERT INTO vocab_group (id, org_id, name, normalized_name, created_at, updated_at) VALUES (?,?,?,?,?,?)",
					args: [
						grpBetaId,
						orgId,
						"Business English",
						"business english",
						now + 100,
						now + 100,
					],
				});

				for (const [id, groupId, title] of [
					[deckAlphaId, grpAlphaId, "Environment & Climate"],
					[deckBetaId, grpBetaId, "Boardroom Negotiation"],
					[deckUngrouped1Id, null, "Daily Phrasal Verbs"],
					[deckUngrouped2Id, null, "Common Collocations"],
				] as const) {
					await db.execute({
						sql: "INSERT INTO vocab_deck (id, org_id, class_id, group_id, title) VALUES (?,?,?,?,?)",
						args: [id, orgId, null, groupId, title],
					});
					await db.execute({
						sql: "INSERT INTO vocab_word (id, deck_id, word, translation, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
						args: [crypto.randomUUID(), id, "resilient", "bền bỉ", 0, now, now],
					});
				}
			} finally {
				db.close();
			}

			await page.goto(`${TEACHER_BASE_URL}/vocab`);
			await expect(
				page.getByTestId(`vocab-folder-section-${grpAlphaId}`),
			).toBeVisible();
			await expect(
				page.getByTestId(`vocab-folder-section-${grpBetaId}`),
			).toBeVisible();
			await expect(
				page.getByTestId("vocab-folder-section-ungrouped"),
			).toBeVisible();
			await expect(
				page.getByTestId(`vocab-deck-row-${deckBetaId}`),
			).toBeVisible();

			// Toggle single folder collapse and toggle-all collapse/expand
			await page.getByTestId(`vocab-folder-toggle-${grpBetaId}`).click();
			await expect(
				page.getByTestId(`vocab-deck-row-${deckBetaId}`),
			).toHaveCount(0);
			await page.getByTestId("vocab-folders-toggle-all").click();
			await expect(
				page.getByTestId(`vocab-deck-row-${deckAlphaId}`),
			).toHaveCount(0);
			await page.getByTestId("vocab-folders-toggle-all").click();
			await expect(
				page.getByTestId(`vocab-deck-row-${deckAlphaId}`),
			).toBeVisible();
			await expect(
				page.getByTestId(`vocab-deck-row-${deckBetaId}`),
			).toBeVisible();

			// Folder quick-add "Thêm bộ từ" pre-fills groupId
			await page.getByTestId(`vocab-folder-add-deck-${grpAlphaId}`).click();
			await expect(page.getByTestId("vocab-create-deck-group")).toHaveValue(
				grpAlphaId,
			);
			await page.getByLabel("Tiêu đề bộ từ").fill("Quick Folder Deck");
			await page.getByTestId("vocab-create-deck-submit").click();
			await expect(
				page
					.getByTestId(`vocab-folder-section-${grpAlphaId}`)
					.getByText("Quick Folder Deck"),
			).toBeVisible();

			// Audit 4 viewports Light & Dark + capture POT screenshots
			await auditResponsiveAndCapture(
				page,
				"/teacher/vocab folders",
				"1164-vocab-folders-teacher",
			);

			// Partial selection -> tri-state indeterminate -> select whole folder -> bulk move to grpBeta -> move back to ungrouped
			await page.getByTestId(`vocab-deck-select-${deckUngrouped1Id}`).click();
			const ungroupedCb = page.getByTestId("vocab-folder-select-ungrouped");
			await expect
				.poll(() =>
					ungroupedCb.evaluate((el) => (el as HTMLInputElement).indeterminate),
				)
				.toBe(true);

			await ungroupedCb.click();
			await expect(page.getByTestId("vocab-bulk-action-bar")).toContainText(
				"Đã chọn 2 bộ từ",
			);
			await page.getByTestId("vocab-bulk-move-btn").click();
			await expect(page.getByTestId("vocab-bulk-move-modal")).toBeVisible();
			await page.getByTestId("vocab-bulk-move-group").selectOption(grpBetaId);
			await page.getByTestId("vocab-bulk-move-submit").click();

			await expect(page.getByTestId("vocab-bulk-move-modal")).toHaveCount(0);
			await expect(
				page.getByTestId("vocab-folder-section-ungrouped"),
			).toHaveCount(0);
			await expect(
				page
					.getByTestId(`vocab-folder-section-${grpBetaId}`)
					.getByTestId(`vocab-deck-row-${deckUngrouped1Id}`),
			).toBeVisible();

			// Move the two decks back to "Chưa phân nhóm"
			await page.getByTestId(`vocab-deck-select-${deckUngrouped1Id}`).click();
			await page.getByTestId(`vocab-deck-select-${deckUngrouped2Id}`).click();
			await page.getByTestId("vocab-bulk-move-btn").click();
			await page.getByTestId("vocab-bulk-move-group").selectOption("");
			await page.getByTestId("vocab-bulk-move-submit").click();
			await expect(
				page.getByTestId("vocab-folder-section-ungrouped"),
			).toBeVisible();
		} finally {
			await context.close();
		}
	});
});

test.describe("student read-only vocab folders & ?g= filter chips (#1164)", () => {
	test("prioritizes due folder on top, persists ?g= chip filter across reload, and passes 4-viewport light/dark audit", async ({
		browser,
	}) => {
		const context = await browser.newContext();
		const page = await context.newPage();
		const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
		const studentEmail = `vocabfolders.student.${token}@test.local`;

		const orgId = crypto.randomUUID();
		const classId = crypto.randomUUID();
		const studentId = crypto.randomUUID();
		const grpGrammarId = crypto.randomUUID();
		const grpDueIeltsId = crypto.randomUUID();
		const grpListeningId = crypto.randomUUID();
		const deckDueId = crypto.randomUUID();
		const deckGrammarId = crypto.randomUUID();
		const deckListeningId = crypto.randomUUID();
		const deckUngroupedId = crypto.randomUUID();
		const now = Date.now();

		const db = openDb();
		try {
			await db.execute({
				sql: "INSERT INTO organization (id, name, created_at) VALUES (?,?,?)",
				args: [orgId, `Folder Student Org ${token}`, now],
			});
			await db.execute({
				sql: "INSERT INTO class (id, org_id, name, created_at) VALUES (?,?,?,?)",
				args: [classId, orgId, `IELTS Intensive ${token}`, now],
			});
			await db.execute({
				sql: `INSERT INTO student (id, org_id, name, email, onboarding_completed_at, created_at)
				VALUES (?,?,?,?,?,?)`,
				args: [studentId, orgId, "Folder Student", studentEmail, now, now],
			});
			await db.execute({
				sql: `INSERT INTO enrollment (id, org_id, class_id, student_id, status, created_at)
				VALUES (?,?,?,?, 'active', ?)`,
				args: [crypto.randomUUID(), orgId, classId, studentId, now],
			});
			await db.execute({
				sql: "INSERT INTO vocab_group (id, org_id, name, normalized_name, created_at, updated_at) VALUES (?,?,?,?,?,?)",
				args: [
					grpGrammarId,
					orgId,
					"Ngữ pháp Cốt lõi",
					"ngữ pháp cốt lõi",
					now,
					now,
				],
			});
			await db.execute({
				sql: "INSERT INTO vocab_group (id, org_id, name, normalized_name, created_at, updated_at) VALUES (?,?,?,?,?,?)",
				args: [
					grpDueIeltsId,
					orgId,
					"IELTS Academic Due",
					"ielts academic due",
					now + 50,
					now + 50,
				],
			});
			await db.execute({
				sql: "INSERT INTO vocab_group (id, org_id, name, normalized_name, created_at, updated_at) VALUES (?,?,?,?,?,?)",
				args: [
					grpListeningId,
					orgId,
					"Listening Practice",
					"listening practice",
					now + 100,
					now + 100,
				],
			});

			for (const [dId, gId, title, cardMode] of [
				[deckGrammarId, grpGrammarId, "Modal Verbs Mastery", "new"],
				[deckDueId, grpDueIeltsId, "Sustainable Cities", "due"],
				[deckListeningId, grpListeningId, "Campus Dialogues", "future"],
				[deckUngroupedId, null, "Misc Idioms", "new"],
			] as const) {
				await db.execute({
					sql: "INSERT INTO vocab_deck (id, org_id, class_id, group_id, title) VALUES (?,?,?,?,?)",
					args: [dId, orgId, classId, gId, title],
				});
				const wId = crypto.randomUUID();
				await db.execute({
					sql: "INSERT INTO vocab_word (id, deck_id, word, translation, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
					args: [wId, dId, `word-${cardMode}`, "nghĩa mẫu", 0, now, now],
				});
				if (cardMode === "due" || cardMode === "future") {
					await db.execute({
						sql: `INSERT INTO vocab_card (id, student_id, word_id, level, state, interval_days, due_at, updated_at)
						VALUES (?,?,?, 2, 'review', 1, ?, ?)`,
						args: [
							crypto.randomUUID(),
							studentId,
							wId,
							cardMode === "due" ? now - 86_400_000 : now + 86_400_000,
							now,
						],
					});
				}
			}
		} finally {
			db.close();
		}

		try {
			await page.goto(`${LMS_ORIGIN}/login`);
			await page.locator("#tab-signup").click();
			await page.locator("#signup-name").fill("Folder Student");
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
			await expect(page.getByTestId("vocab-overview-page")).toBeVisible();
			await expect(page.getByTestId("vocab-folder-filter")).toBeVisible();

			const dueFolder = page.getByTestId(
				`vocab-student-folder-group:${grpDueIeltsId}`,
			);
			const grammarFolder = page.getByTestId(
				`vocab-student-folder-group:${grpGrammarId}`,
			);
			const ungroupedFolder = page.getByTestId(
				"vocab-student-folder-ungrouped",
			);
			await expect(dueFolder).toBeVisible();
			await expect(grammarFolder).toBeVisible();
			await expect(ungroupedFolder).toBeVisible();

			// Due folder appears above non-due grammar & ungrouped folders and defaults open
			const [dueBox, gramBox, ungroupedBox] = await Promise.all([
				dueFolder.boundingBox(),
				grammarFolder.boundingBox(),
				ungroupedFolder.boundingBox(),
			]);
			expect(dueBox).not.toBeNull();
			expect(gramBox).not.toBeNull();
			expect(ungroupedBox).not.toBeNull();
			if (dueBox && gramBox && ungroupedBox) {
				expect(dueBox.y).toBeLessThan(gramBox.y);
				expect(gramBox.y).toBeLessThan(ungroupedBox.y);
			}
			await expect(
				page.getByTestId(`vocab-student-folder-toggle-group:${grpDueIeltsId}`),
			).toHaveAttribute("aria-expanded", "true");
			await expect(
				page.getByTestId(`vocab-deck-card-${deckDueId}`),
			).toBeVisible();

			// Audit 4 viewports Light & Dark + capture POT screenshots
			await auditResponsiveAndCapture(
				page,
				"/student/practice/vocabulary folders",
				"1164-vocab-folders-student",
			);

			// Filter via ?g= chip and confirm URL param persists across reload
			await page.getByTestId(`vocab-folder-chip-group:${grpGrammarId}`).click();
			await expect(
				page.getByTestId(`vocab-folder-chip-group:${grpGrammarId}`),
			).toHaveAttribute("aria-pressed", "true");
			await expect(page).toHaveURL(new RegExp(`g=group%3A${grpGrammarId}`));
			await expect(
				page.getByTestId(`vocab-deck-card-${deckGrammarId}`),
			).toBeVisible();
			await expect(dueFolder).toHaveCount(0);

			await page.reload();
			await expect(
				page.getByTestId(`vocab-folder-chip-group:${grpGrammarId}`),
			).toHaveAttribute("aria-pressed", "true");
			await expect(
				page.getByTestId(`vocab-deck-card-${deckGrammarId}`),
			).toBeVisible();

			// Clear ?g= filter via "Tất cả" chip, then toggle due folder collapse
			await page.getByTestId("vocab-folder-chip-all").click();
			await expect(dueFolder).toBeVisible();
			await page
				.getByTestId(`vocab-student-folder-toggle-group:${grpDueIeltsId}`)
				.click();
			await expect(
				page.getByTestId(`vocab-student-folder-toggle-group:${grpDueIeltsId}`),
			).toHaveAttribute("aria-expanded", "false");
			await expect(
				page.getByTestId(`vocab-deck-card-${deckDueId}`),
			).toHaveCount(0);
		} finally {
			await context.close();
		}
	});
});
