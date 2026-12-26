import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import { expect, type Page, test } from "@playwright/test";
import {
	orgIdForTeacherEmail,
	signUpViaApi,
	verifyStudentEmailFromMailLog,
} from "./helpers";
import {
	LMS_ORIGIN,
	STUDENT_BASE_URL,
	TEACHER_BASE_URL,
	WEB_ORIGIN,
} from "./origins";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const RAW_POT_DIR = process.env.CAPTURE_POT_DIR?.trim() ?? "";
const CAPTURE_POT_DIR = RAW_POT_DIR
	? isAbsolute(RAW_POT_DIR)
		? RAW_POT_DIR
		: resolve(REPO_ROOT, RAW_POT_DIR)
	: "";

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
			const potDir = CAPTURE_POT_DIR;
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

	const potDir = CAPTURE_POT_DIR;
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

test.describe("vocab group detail & copy folder link (#1170)", () => {
	test("teacher opens group detail, copies folder link conditionally, and student opens shared group link with back continuity", async ({
		browser,
	}) => {
		const token = `1170-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
		const teacherEmail = `vocabgroup1170.teacher.${token}@test.local`;
		const studentEmail = `vocabgroup1170.student.${token}@test.local`;

		const classId = crypto.randomUUID();
		const studentId = crypto.randomUUID();
		const grpSharedId = crypto.randomUUID();
		const grpBankOnlyId = crypto.randomUUID();
		const classDeck1Id = crypto.randomUUID();
		const classDeck2Id = crypto.randomUUID();
		const bankDeckId = crypto.randomUUID();
		const ungroupedDeckId = crypto.randomUUID();

		const teacherContext = await browser.newContext({
			baseURL: WEB_ORIGIN,
			permissions: ["clipboard-read", "clipboard-write"],
		});

		let copiedGroupUrl = "";

		try {
			const teacherPage = await teacherContext.newPage();
			await signUpViaApi(teacherPage, {
				name: "Group Detail Teacher",
				email: teacherEmail,
				password: PASSWORD,
			});

			const orgId = await orgIdForTeacherEmail(teacherEmail);
			const now = Date.now();
			const db = openDb();
			try {
				await db.execute({
					sql: "INSERT INTO class (id, org_id, name, created_at) VALUES (?,?,?,?)",
					args: [classId, orgId, `IELTS Masterclass ${token}`, now],
				});
				await db.execute({
					sql: "INSERT INTO student (id, org_id, name, email, onboarding_completed_at, created_at) VALUES (?,?,?,?,?,?)",
					args: [
						studentId,
						orgId,
						"Group Link Student",
						studentEmail,
						now,
						now,
					],
				});
				await db.execute({
					sql: "INSERT INTO enrollment (id, org_id, class_id, student_id, status, created_at) VALUES (?,?,?,?, 'active', ?)",
					args: [crypto.randomUUID(), orgId, classId, studentId, now],
				});
				await db.execute({
					sql: "INSERT INTO vocab_group (id, org_id, name, normalized_name, created_at, updated_at) VALUES (?,?,?,?,?,?)",
					args: [
						grpSharedId,
						orgId,
						"IELTS Core Share",
						"ielts core share",
						now,
						now,
					],
				});
				await db.execute({
					sql: "INSERT INTO vocab_group (id, org_id, name, normalized_name, created_at, updated_at) VALUES (?,?,?,?,?,?)",
					args: [
						grpBankOnlyId,
						orgId,
						"Bank Only Group",
						"bank only group",
						now + 10,
						now + 10,
					],
				});

				await db.execute({
					sql: "INSERT INTO vocab_deck (id, org_id, class_id, group_id, title, lesson_number, topic, lang, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
					args: [
						classDeck1Id,
						orgId,
						classId,
						grpSharedId,
						"Academic Reading Week 1",
						1,
						"Education",
						"en",
						now,
						now,
					],
				});
				await db.execute({
					sql: "INSERT INTO vocab_deck (id, org_id, class_id, group_id, title, lesson_number, topic, lang, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
					args: [
						classDeck2Id,
						orgId,
						classId,
						grpSharedId,
						"Academic Speaking Part 2",
						2,
						"Technology",
						"en",
						now + 20,
						now + 20,
					],
				});
				await db.execute({
					sql: "INSERT INTO vocab_deck (id, org_id, class_id, group_id, title, lesson_number, topic, lang, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
					args: [
						bankDeckId,
						orgId,
						null,
						grpBankOnlyId,
						"Independent Bank Phrases",
						1,
						"Phrases",
						"en",
						now + 30,
						now + 30,
					],
				});
				await db.execute({
					sql: "INSERT INTO vocab_deck (id, org_id, class_id, group_id, title, lesson_number, topic, lang, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
					args: [
						ungroupedDeckId,
						orgId,
						classId,
						null,
						"Ungrouped Class Bonus",
						3,
						"Bonus",
						"en",
						now + 40,
						now + 40,
					],
				});

				await db.execute({
					sql: "INSERT INTO vocab_word (id, deck_id, word, entry_type, translation, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
					args: [
						crypto.randomUUID(),
						classDeck1Id,
						"curriculum",
						"word",
						"chương trình học",
						0,
						now,
						now,
					],
				});
				await db.execute({
					sql: "INSERT INTO vocab_word (id, deck_id, word, entry_type, translation, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
					args: [
						crypto.randomUUID(),
						classDeck1Id,
						"pedagogy",
						"word",
						"phương pháp sư phạm",
						1,
						now,
						now,
					],
				});
				await db.execute({
					sql: "INSERT INTO vocab_word (id, deck_id, word, entry_type, translation, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
					args: [
						crypto.randomUUID(),
						classDeck2Id,
						"breakthrough",
						"word",
						"bước đột phá",
						0,
						now,
						now,
					],
				});
				await db.execute({
					sql: "INSERT INTO vocab_word (id, deck_id, word, entry_type, translation, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
					args: [
						crypto.randomUUID(),
						bankDeckId,
						"serendipity",
						"word",
						"sự tình cờ may mắn",
						0,
						now,
						now,
					],
				});
				await db.execute({
					sql: "INSERT INTO vocab_word (id, deck_id, word, entry_type, translation, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
					args: [
						crypto.randomUUID(),
						ungroupedDeckId,
						"ephemeral",
						"word",
						"phù du",
						0,
						now,
						now,
					],
				});
			} finally {
				db.close();
			}

			// 1. Teacher hub: default "Ngân hàng riêng" shows Bank Only Group without Sao chép link
			await teacherPage.goto(`${TEACHER_BASE_URL}/vocab`);
			await expect(
				teacherPage.getByTestId(`vocab-folder-detail-${grpBankOnlyId}`),
			).toBeVisible({ timeout: 20_000 });
			await expect(
				teacherPage.getByTestId(`vocab-folder-copy-link-${grpBankOnlyId}`),
			).toHaveCount(0);

			// Switch source filter to "all" -> IELTS Core Share (class decks) displays Sao chép link
			await teacherPage
				.getByTestId("vocab-deck-source-filter")
				.selectOption("all");

			await expect(
				teacherPage.getByTestId(`vocab-folder-detail-${grpSharedId}`),
			).toBeVisible();
			const copyFolderBtn = teacherPage.getByTestId(
				`vocab-folder-copy-link-${grpSharedId}`,
			);
			await expect(copyFolderBtn).toBeVisible();

			const ungroupedSection = teacherPage.getByTestId(
				"vocab-folder-section-ungrouped",
			);
			await expect(ungroupedSection).toBeVisible();
			await expect(
				ungroupedSection.locator("[data-testid^='vocab-folder-copy-link-']"),
			).toHaveCount(0);
			await expect(
				ungroupedSection.locator("[data-testid^='vocab-folder-detail-']"),
			).toHaveCount(0);

			await copyFolderBtn.click();
			copiedGroupUrl = await teacherPage.evaluate(() =>
				navigator.clipboard.readText(),
			);
			const parsedCopied = new URL(copiedGroupUrl);
			expect(parsedCopied.origin).toBe(LMS_ORIGIN);
			expect(parsedCopied.pathname).toBe(
				`/student/practice/vocabulary/groups/${grpSharedId}`,
			);
			await expect(
				teacherPage.getByTestId("vocab-copy-live-status"),
			).toContainText(/Đã sao chép/i);

			// 2. Teacher Group Detail route via "Xem chi tiết"
			await teacherPage
				.getByTestId(`vocab-folder-detail-${grpSharedId}`)
				.click();
			await expect(teacherPage).toHaveURL(
				new RegExp(`/teacher/vocab/groups/${grpSharedId}`),
			);
			await expect(
				teacherPage.getByTestId("vocab-group-detail-page"),
			).toBeVisible({ timeout: 20_000 });
			await expect(
				teacherPage.getByRole("heading", { level: 1 }),
			).toContainText("IELTS Core Share");
			await expect(
				teacherPage.getByTestId("vocab-group-detail-copy-link"),
			).toBeVisible();
			await expect(
				teacherPage.getByTestId("vocab-manage-groups-btn"),
			).toHaveCount(0);
			await expect(
				teacherPage.getByTestId("vocab-add-from-library"),
			).toHaveCount(0);
			await expect(
				teacherPage.getByTestId(`vocab-deck-row-${classDeck1Id}`),
			).toBeVisible();
			await expect(
				teacherPage.getByTestId(`vocab-deck-row-${classDeck2Id}`),
			).toBeVisible();
			await expect(
				teacherPage.getByTestId(`vocab-deck-row-${bankDeckId}`),
			).toHaveCount(0);

			await auditResponsiveAndCapture(
				teacherPage,
				"teacher-group-detail-1170",
				"1170-teacher-group-detail",
			);

			await teacherPage.goto(
				`${TEACHER_BASE_URL}/vocab/groups/non-existent-1170`,
			);
			await expect(
				teacherPage.getByTestId("vocab-group-detail-not-found"),
			).toBeVisible({ timeout: 20_000 });
			await teacherPage.getByTestId("vocab-group-detail-back").first().click();
			await expect(teacherPage).toHaveURL(/\/teacher\/vocab(?:\?.*)?$/);
		} finally {
			await teacherContext.close();
		}

		// 3. Student signs up & verifies email in isolated context, then logs in via copied group link
		const studentSignupContext = await browser.newContext({
			baseURL: LMS_ORIGIN,
		});
		try {
			const signupPage = await studentSignupContext.newPage();
			await signupPage.goto("/login?tab=signup");
			await signupPage.locator("#signup-name").fill("Group Link Student");
			await signupPage.locator("#signup-email").fill(studentEmail);
			await signupPage.locator("#signup-password").fill(PASSWORD);
			await signupPage.locator("#signup-confirm-password").fill(PASSWORD);
			await signupPage.locator("#signup-accept-terms").check();
			await signupPage.locator("#panel-signup button[type='submit']").click();
			await verifyStudentEmailFromMailLog(signupPage, studentEmail);
		} finally {
			await studentSignupContext.close();
		}

		const studentLoginContext = await browser.newContext({
			baseURL: LMS_ORIGIN,
		});
		try {
			const studentPage = await studentLoginContext.newPage();
			await studentPage.goto(copiedGroupUrl);
			await expect(studentPage).toHaveURL(
				new RegExp(
					`/login\\?returnUrl=${encodeURIComponent(`/student/practice/vocabulary/groups/${grpSharedId}`)}`,
				),
				{ timeout: 20_000 },
			);
			await studentPage.locator("#tab-signin").click();
			await studentPage.locator("#signin-email").fill(studentEmail);
			await studentPage.locator("#signin-password").fill(PASSWORD);
			await studentPage.locator("#panel-signin button[type='submit']").click();

			await expect(studentPage).toHaveURL(
				new RegExp(`/student/practice/vocabulary/groups/${grpSharedId}`),
				{ timeout: 30_000 },
			);
			await expect(
				studentPage.getByTestId("vocab-group-detail-page"),
			).toBeVisible({ timeout: 20_000 });
			await expect(studentPage.getByTestId("vocab-group-title")).toContainText(
				"IELTS Core Share",
			);
			await expect(
				studentPage.getByTestId("vocab-group-progress-summary"),
			).toBeVisible();
			await expect(
				studentPage.getByTestId(`vocab-deck-card-${classDeck1Id}`),
			).toBeVisible();
			await expect(
				studentPage.getByTestId(`vocab-deck-card-${classDeck2Id}`),
			).toBeVisible();

			// Search & empty filter recovery
			const searchInput = studentPage.getByTestId("vocab-group-deck-search");
			await searchInput.fill("Reading");
			await expect(
				studentPage.getByTestId(`vocab-deck-card-${classDeck1Id}`),
			).toBeVisible();
			await expect(
				studentPage.getByTestId(`vocab-deck-card-${classDeck2Id}`),
			).toHaveCount(0);

			await searchInput.fill("no-such-deck-xyz-1170");
			await expect(
				studentPage.getByTestId("vocab-group-decks-filter-empty"),
			).toBeVisible();
			await studentPage.getByTestId("vocab-group-reset-filters").click();
			await expect(
				studentPage.getByTestId(`vocab-deck-card-${classDeck1Id}`),
			).toBeVisible();
			await expect(
				studentPage.getByTestId(`vocab-deck-card-${classDeck2Id}`),
			).toBeVisible();

			await auditResponsiveAndCapture(
				studentPage,
				"student-group-detail-1170",
				"1170-student-group-detail",
			);

			// Deck ?group= back continuity
			await studentPage
				.getByTestId(`vocab-deck-card-${classDeck1Id}`)
				.getByRole("link")
				.first()
				.click();
			await expect(studentPage).toHaveURL(
				new RegExp(
					`/student/practice/vocabulary/${classDeck1Id}\\?group=${grpSharedId}`,
				),
				{ timeout: 20_000 },
			);
			await studentPage.getByTestId("vocab-deck-back-link").first().click();
			await expect(studentPage).toHaveURL(
				new RegExp(`/student/practice/vocabulary/groups/${grpSharedId}`),
				{ timeout: 20_000 },
			);

			// Back to Overview & navigate back via folder "Xem chi tiết"
			await studentPage.getByTestId("vocab-group-back-link").first().click();
			await expect(studentPage).toHaveURL(
				/\/student\/practice\/vocabulary(?:\?.*)?$/,
				{ timeout: 20_000 },
			);
			const overviewFolderDetail = studentPage.getByTestId(
				`vocab-student-folder-detail-${grpSharedId}`,
			);
			await expect(overviewFolderDetail).toBeVisible({ timeout: 20_000 });
			await overviewFolderDetail.click();
			await expect(studentPage).toHaveURL(
				new RegExp(`/student/practice/vocabulary/groups/${grpSharedId}`),
				{ timeout: 20_000 },
			);

			// Anti-oracle Not Found route
			await studentPage.goto(
				`${STUDENT_BASE_URL}/practice/vocabulary/groups/non-existent-1170`,
			);
			await expect(
				studentPage.getByTestId("vocab-group-not-found"),
			).toBeVisible({ timeout: 20_000 });
			await studentPage.getByTestId("vocab-group-back-link").first().click();
			await expect(studentPage).toHaveURL(
				/\/student\/practice\/vocabulary(?:\?.*)?$/,
			);
		} finally {
			await studentLoginContext.close();
		}
	});
});

test.describe("bidirectional vocab group assignment (#1182)", () => {
	test("assigns whole groups from Hub, Group Detail, and Class Teacher tab, deduplicates duplicates, and displays grouped folders to student across 4 viewports Light/Dark", async ({
		browser,
	}) => {
		const token = `1182-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
		const teacherEmail = `vocab1182.teacher.${token}@test.local`;
		const studentEmail = `vocab1182.student.${token}@test.local`;

		const class1Id = crypto.randomUUID();
		const class2Id = crypto.randomUUID();
		const studentId = crypto.randomUUID();
		const grpGrammarId = crypto.randomUUID();
		const grpSoloId = crypto.randomUUID();
		const deckGram1Id = crypto.randomUUID();
		const deckGram2Id = crypto.randomUUID();
		const deckSolo1Id = crypto.randomUUID();
		const deckSolo2Id = crypto.randomUUID();

		const teacherContext = await browser.newContext({
			baseURL: WEB_ORIGIN,
		});

		try {
			const teacherPage = await teacherContext.newPage();
			await signUpViaApi(teacherPage, {
				name: "Bidirectional Teacher",
				email: teacherEmail,
				password: PASSWORD,
			});
			const orgId = await orgIdForTeacherEmail(teacherEmail);
			const now = Date.now();
			const db = openDb();
			try {
				await db.execute({
					sql: "INSERT INTO class (id, org_id, name, status, created_at) VALUES (?,?,?,?,?), (?,?,?,?,?)",
					args: [
						class1Id,
						orgId,
						`IELTS Class 1 ${token}`,
						"active",
						now,
						class2Id,
						orgId,
						`IELTS Class 2 ${token}`,
						"active",
						now + 1,
					],
				});
				await db.execute({
					sql: "INSERT INTO student (id, org_id, name, email, onboarding_completed_at, created_at) VALUES (?,?,?,?,?,?)",
					args: [studentId, orgId, "Student 1182", studentEmail, now, now],
				});
				await db.execute({
					sql: "INSERT INTO enrollment (id, org_id, class_id, student_id, status, created_at) VALUES (?,?,?,?, 'active', ?)",
					args: [crypto.randomUUID(), orgId, class1Id, studentId, now],
				});
				await db.execute({
					sql: "INSERT INTO vocab_group (id, org_id, name, normalized_name, created_at, updated_at) VALUES (?,?,?,?,?,?), (?,?,?,?,?,?)",
					args: [
						grpGrammarId,
						orgId,
						"Grammar Pack",
						"grammar pack",
						now,
						now,
						grpSoloId,
						orgId,
						"Solo Prep",
						"solo prep",
						now + 1,
						now + 1,
					],
				});
				await db.execute({
					sql: "INSERT INTO vocab_deck (id, org_id, class_id, group_id, title, lang, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?), (?,?,?,?,?,?,?,?), (?,?,?,?,?,?,?,?), (?,?,?,?,?,?,?,?)",
					args: [
						deckGram1Id,
						orgId,
						null,
						grpGrammarId,
						"Tenses Unit 1",
						"en",
						now,
						now,
						deckGram2Id,
						orgId,
						null,
						grpGrammarId,
						"Modals Unit 2",
						"en",
						now + 1,
						now + 1,
						deckSolo1Id,
						orgId,
						null,
						grpSoloId,
						"Solo Root 1",
						"en",
						now + 2,
						now + 2,
						deckSolo2Id,
						orgId,
						null,
						grpSoloId,
						"Solo Root 2",
						"en",
						now + 3,
						now + 3,
					],
				});
				await db.execute({
					sql: "INSERT INTO vocab_word (id, deck_id, word, entry_type, translation, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?), (?,?,?,?,?,?,?,?), (?,?,?,?,?,?,?,?), (?,?,?,?,?,?,?,?)",
					args: [
						crypto.randomUUID(),
						deckGram1Id,
						"present",
						"word",
						"hiện tại",
						0,
						now,
						now,
						crypto.randomUUID(),
						deckGram2Id,
						"modal",
						"word",
						"khuyết thiếu",
						0,
						now,
						now,
						crypto.randomUUID(),
						deckSolo1Id,
						"isolate",
						"word",
						"cô lập",
						0,
						now,
						now,
						crypto.randomUUID(),
						deckSolo2Id,
						"dedicate",
						"word",
						"cống hiến",
						0,
						now,
						now,
					],
				});
			} finally {
				db.close();
			}

			// 1) Hub (/vocab) -> click "Gán vào lớp" on Grammar Pack folder -> preview + capture POT + assign to Class 1
			await teacherPage.goto(`${TEACHER_BASE_URL}/vocab`);
			const hubAssignBtn = teacherPage.getByTestId(
				`vocab-folder-assign-class-${grpGrammarId}`,
			);
			await expect(hubAssignBtn).toBeVisible({ timeout: 20_000 });
			await hubAssignBtn.click();

			const assignModal = teacherPage.getByTestId("vocab-assign-group-modal");
			await expect(assignModal).toBeVisible();
			await teacherPage
				.getByTestId("vocab-assign-group-class")
				.selectOption(class1Id);
			await expect(
				teacherPage.getByTestId("vocab-assign-group-submit"),
			).toContainText("Gán 2 bộ từ");

			await auditResponsiveAndCapture(
				teacherPage,
				"teacher-assign-group-modal-1182",
				"1182-teacher-assign-group-modal",
			);

			await teacherPage.getByTestId("vocab-assign-group-submit").click();
			await expect(
				teacherPage.getByTestId("vocab-assign-group-confirm-link"),
			).toBeVisible({ timeout: 15_000 });
			await teacherPage.keyboard.press("Escape");
			await expect(assignModal).toHaveCount(0);

			// Re-open on same target class -> 0 assignable, skips 2 duplicates
			await hubAssignBtn.click();
			await teacherPage
				.getByTestId("vocab-assign-group-class")
				.selectOption(class1Id);
			await expect(assignModal).toContainText("Bỏ qua 2 bộ đã có");
			await expect(
				teacherPage.getByTestId("vocab-assign-group-submit"),
			).toBeDisabled();
			await teacherPage.keyboard.press("Escape");

			// 2) Group Detail (/vocab/groups/$groupId) -> assign Grammar Pack from Bank to Class 2
			await teacherPage.goto(
				`${TEACHER_BASE_URL}/vocab/groups/${grpGrammarId}`,
			);
			const detailAssignBtn = teacherPage.getByTestId(
				"vocab-group-detail-assign-class",
			);
			await expect(detailAssignBtn).toBeVisible({ timeout: 20_000 });
			await detailAssignBtn.click();
			await teacherPage
				.getByTestId("vocab-assign-group-source")
				.selectOption("independent");
			await teacherPage
				.getByTestId("vocab-assign-group-class")
				.selectOption(class2Id);
			await expect(
				teacherPage.getByTestId("vocab-assign-group-submit"),
			).toContainText("Gán 2 bộ từ");
			await teacherPage.getByTestId("vocab-assign-group-submit").click();
			await expect(
				teacherPage.getByTestId("vocab-assign-group-confirm-link"),
			).toBeVisible({ timeout: 15_000 });
			await teacherPage.keyboard.press("Escape");

			// 3) Class 1 -> Từ vựng tab -> "Thêm từ thư viện" -> "Bộ từ đã tạo" -> 1-click Solo Prep group checkbox
			await teacherPage.goto(
				`${TEACHER_BASE_URL}/classes/${class1Id}?tab=vocab`,
			);
			await teacherPage.getByTestId("vocab-add-from-library").click();
			await teacherPage.getByRole("tab", { name: "Bộ từ đã tạo" }).click();
			await expect(
				teacherPage.getByTestId("vocab-teacher-decks-tab"),
			).toBeVisible();
			// Default filter is "independent" ("Ngân hàng riêng"), Grammar Pack already full in Class 1
			await expect(
				teacherPage.getByTestId(`vocab-teacher-group-section-${grpGrammarId}`),
			).toContainText("Đã đủ trong lớp");
			await expect(
				teacherPage.getByTestId(`vocab-teacher-group-checkbox-${grpGrammarId}`),
			).toBeDisabled();

			await teacherPage
				.getByTestId(`vocab-teacher-group-checkbox-${grpSoloId}`)
				.click();
			await expect(
				teacherPage.getByTestId("vocab-library-selection-summary"),
			).toContainText("Đã chọn 2 bộ");

			await auditResponsiveAndCapture(
				teacherPage,
				"teacher-dialog-group-select-1182",
				"1182-teacher-dialog-group-select",
			);

			await teacherPage.getByTestId("vocab-library-confirm-btn").click();
			await expect(
				teacherPage.getByTestId(`vocab-folder-section-${grpSoloId}`),
			).toBeVisible({ timeout: 20_000 });
		} finally {
			await teacherContext.close();
		}

		// 4) Student in Class 1 logs in -> /practice/vocabulary shows grouped folders -> group detail shows decks
		const studentSignupContext = await browser.newContext({
			baseURL: LMS_ORIGIN,
		});
		try {
			const signupPage = await studentSignupContext.newPage();
			await signupPage.goto("/login?tab=signup");
			await signupPage.locator("#signup-name").fill("Student 1182");
			await signupPage.locator("#signup-email").fill(studentEmail);
			await signupPage.locator("#signup-password").fill(PASSWORD);
			await signupPage.locator("#signup-confirm-password").fill(PASSWORD);
			await signupPage.locator("#signup-accept-terms").check();
			await signupPage.locator("#panel-signup button[type='submit']").click();
			await verifyStudentEmailFromMailLog(signupPage, studentEmail);
		} finally {
			await studentSignupContext.close();
		}

		const studentLoginContext = await browser.newContext({
			baseURL: LMS_ORIGIN,
		});
		try {
			const studentPage = await studentLoginContext.newPage();
			await studentPage.goto(
				`/login?returnUrl=${encodeURIComponent("/student/practice/vocabulary")}`,
			);
			await studentPage.locator("#tab-signin").click();
			await studentPage.locator("#signin-email").fill(studentEmail);
			await studentPage.locator("#signin-password").fill(PASSWORD);
			await studentPage.locator("#panel-signin button[type='submit']").click();
			await expect(studentPage).toHaveURL(/\/student\/practice\/vocabulary/, {
				timeout: 30_000,
			});
			await expect(
				studentPage.getByTestId(`vocab-student-folder-group:${grpGrammarId}`),
			).toBeVisible({ timeout: 20_000 });
			await expect(
				studentPage.getByTestId(`vocab-student-folder-group:${grpSoloId}`),
			).toBeVisible();

			await auditResponsiveAndCapture(
				studentPage,
				"student-overview-groups-1182",
				"1182-student-overview-groups",
			);

			await studentPage
				.getByTestId(`vocab-student-folder-detail-${grpGrammarId}`)
				.click();
			await expect(studentPage).toHaveURL(
				new RegExp(`/student/practice/vocabulary/groups/${grpGrammarId}`),
				{ timeout: 20_000 },
			);
			await expect(studentPage.getByTestId("vocab-group-title")).toContainText(
				"Grammar Pack",
			);
			await auditResponsiveAndCapture(
				studentPage,
				"student-group-detail-1182",
				"1182-student-group-detail",
			);
		} finally {
			await studentLoginContext.close();
		}
	});
});

test.describe("teacher bulk remove vocab decks from class (#1188)", () => {
	test("bulk removes ungrouped decks from class tab, captures 3-viewport light/dark POT, preserves bank deck and review_log", async ({
		browser,
	}) => {
		const context = await browser.newContext();
		const page = await context.newPage();
		const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
		const email = `bulkremove.teacher.${token}@test.local`;

		try {
			await signUpViaApi(page, {
				name: "Bulk Remove Teacher",
				email,
				password: PASSWORD,
			});

			let orgId = "";
			const classId = crypto.randomUUID();
			const studentId = crypto.randomUUID();
			const grpKeepId = crypto.randomUUID();
			const bankDeckId = crypto.randomUUID();
			const clsCloneDeckId = crypto.randomUUID();
			const clsDirectDeckId = crypto.randomUUID();
			const clsKeepDeckId = crypto.randomUUID();
			const reviewLogId = crypto.randomUUID();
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
					sql: "INSERT INTO class (id, org_id, name, created_at) VALUES (?,?,?,?)",
					args: [classId, orgId, `IELTS Bulk Remove ${token}`, now],
				});
				await db.execute({
					sql: "INSERT INTO student (id, org_id, name, email, created_at) VALUES (?,?,?,?,?)",
					args: [
						studentId,
						orgId,
						"Student Bulk Remove",
						`bulkremove.st.${token}@test.local`,
						now,
					],
				});
				await db.execute({
					sql: "INSERT INTO vocab_group (id, org_id, name, normalized_name, created_at, updated_at) VALUES (?,?,?,?,?,?)",
					args: [grpKeepId, orgId, "Academic Core", "academic core", now, now],
				});

				// Bank master deck (must survive class bulk remove)
				await db.execute({
					sql: "INSERT INTO vocab_deck (id, org_id, class_id, group_id, title, created_at, updated_at) VALUES (?,?,NULL,NULL,?,?,?)",
					args: [bankDeckId, orgId, "Bank Master Survive", now, now],
				});
				await db.execute({
					sql: "INSERT INTO vocab_word (id, deck_id, word, translation, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
					args: [
						crypto.randomUUID(),
						bankDeckId,
						"persist",
						"bền vững",
						0,
						now,
						now,
					],
				});

				// 2 ungrouped decks in class (one cloned from bankDeckId, one direct)
				await db.execute({
					sql: "INSERT INTO vocab_deck (id, org_id, class_id, group_id, title, source_deck_id, created_at, updated_at) VALUES (?,?,?,NULL,?,?,?,?)",
					args: [
						clsCloneDeckId,
						orgId,
						classId,
						"Class Clone Ungrouped",
						bankDeckId,
						now + 10,
						now + 10,
					],
				});
				await db.execute({
					sql: "INSERT INTO vocab_word (id, deck_id, word, translation, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
					args: [
						crypto.randomUUID(),
						clsCloneDeckId,
						"persist",
						"bền vững",
						0,
						now + 10,
						now + 10,
					],
				});

				await db.execute({
					sql: "INSERT INTO vocab_deck (id, org_id, class_id, group_id, title, created_at, updated_at) VALUES (?,?,?,NULL,?,?,?)",
					args: [
						clsDirectDeckId,
						orgId,
						classId,
						"Class Direct Ungrouped",
						now + 20,
						now + 20,
					],
				});
				const directWordId = crypto.randomUUID();
				await db.execute({
					sql: "INSERT INTO vocab_word (id, deck_id, word, translation, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
					args: [
						directWordId,
						clsDirectDeckId,
						"ephemeral",
						"ngắn ngủi",
						0,
						now + 20,
						now + 20,
					],
				});

				// 1 grouped deck in class (must remain after ungrouped bulk delete)
				await db.execute({
					sql: "INSERT INTO vocab_deck (id, org_id, class_id, group_id, title, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
					args: [
						clsKeepDeckId,
						orgId,
						classId,
						grpKeepId,
						"Class Grouped Keep",
						now + 30,
						now + 30,
					],
				});
				await db.execute({
					sql: "INSERT INTO vocab_word (id, deck_id, word, translation, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
					args: [
						crypto.randomUUID(),
						clsKeepDeckId,
						"anchor",
						"mỏ neo",
						0,
						now + 30,
						now + 30,
					],
				});

				// Seed vocab_review_log on clsDirectDeckId (must survive bulk delete)
				await db.execute({
					sql: "INSERT INTO vocab_review_log (id, student_id, card_id, deck_id, session_kind, grade, duration_ms, reviewed_at, word, translation) VALUES (?,?,?,?,?,?,?,?,?,?)",
					args: [
						reviewLogId,
						studentId,
						`card-${directWordId}`,
						clsDirectDeckId,
						"review",
						"good",
						1200,
						now + 40,
						"ephemeral",
						"ngắn ngủi",
					],
				});
			} finally {
				db.close();
			}

			await page.goto(`${TEACHER_BASE_URL}/classes/${classId}?tab=vocab`);
			await expect(
				page.getByTestId("vocab-folder-select-ungrouped"),
			).toBeVisible();
			await expect(
				page.getByTestId(`vocab-deck-row-${clsKeepDeckId}`),
			).toBeVisible();

			// Select all ungrouped decks in class -> bulk bar shows "Xoá khỏi lớp"
			await page.getByTestId("vocab-folder-select-ungrouped").click();
			await expect(page.getByTestId("vocab-bulk-action-bar")).toContainText(
				"Đã chọn 2 bộ từ",
			);
			await expect(page.getByTestId("vocab-bulk-delete-btn")).toContainText(
				"Xoá khỏi lớp",
			);

			// Open bulk delete modal and verify responsive layout + 6 POT screenshots
			await page.getByTestId("vocab-bulk-delete-btn").click();
			await expect(page.getByTestId("vocab-bulk-delete-modal")).toBeVisible();
			await expect(page.getByTestId("vocab-bulk-delete-preview")).toContainText(
				"Class Clone Ungrouped",
			);
			await expect(page.getByTestId("vocab-bulk-delete-preview")).toContainText(
				"Class Direct Ungrouped",
			);

			const potDir = CAPTURE_POT_DIR;
			if (potDir) {
				mkdirSync(potDir, { recursive: true });
			}
			const viewports = [
				{ width: 1440, height: 900, name: "desktop" },
				{ width: 768, height: 1024, name: "tablet" },
				{ width: 375, height: 812, name: "mobile" },
				{ width: 320, height: 640, name: "reflow" },
			] as const;

			try {
				for (const theme of ["light", "dark"] as const) {
					await page.evaluate(
						(isDark) =>
							document.documentElement.classList.toggle("dark", isDark),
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
							`bulk-remove-vocab-modal no overflow at ${vp.name}-${theme} (scrollWidth=${metrics.scrollWidth}, clientWidth=${metrics.clientWidth})`,
						).toBe(true);

						if (potDir && vp.name !== "reflow") {
							await page.screenshot({
								path: join(
									potDir,
									`1188-bulk-remove-vocab-${vp.name}-${theme}.png`,
								),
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

			// Confirm bulk delete
			await page.getByTestId("vocab-bulk-delete-submit").click();
			await expect(page.getByTestId("vocab-bulk-delete-modal")).toHaveCount(0);
			await expect(page.getByTestId("vocab-bulk-action-bar")).toHaveCount(0);
			await expect(
				page.getByTestId("vocab-folder-section-ungrouped"),
			).toHaveCount(0);
			await expect(
				page.getByTestId(`vocab-deck-row-${clsKeepDeckId}`),
			).toBeVisible();

			// Persist across reload
			await page.reload();
			await expect(
				page.getByTestId(`vocab-deck-row-${clsKeepDeckId}`),
			).toBeVisible();
			await expect(
				page.getByTestId("vocab-folder-section-ungrouped"),
			).toHaveCount(0);

			// Bank master deck survives on /vocab
			await page.goto(`${TEACHER_BASE_URL}/vocab`);
			await expect(
				page.getByTestId(`vocab-deck-row-${bankDeckId}`),
			).toBeVisible();

			// vocab_review_log survives in SQLite
			const verifyDb = openDb();
			try {
				const logRows = await verifyDb.execute({
					sql: "SELECT id FROM vocab_review_log WHERE id = ?",
					args: [reviewLogId],
				});
				expect(logRows.rows).toHaveLength(1);
			} finally {
				verifyDb.close();
			}
		} finally {
			await context.close();
		}
	});
});
