import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
	adminSignInViaUi,
	ensureAdminAccount,
	orgIdForTeacherEmail,
	signUpViaApi,
	vietnamTodayISO,
} from "./helpers";
import { seedQuizFixture } from "./helpers-quiz";
import { ADMIN_BASE_URL, API_ORIGIN, LMS_ORIGIN, WEB_ORIGIN } from "./origins";

const CAPTURE_POT = process.env.E2E_CAPTURE_POT === "1";
const REPORT_DIR = resolve(process.cwd(), "../../plans/reports");

function packItemSelectButton(page: Page, exerciseId: string) {
	return page
		.getByTestId(`pack-item-${exerciseId}`)
		.getByRole("button", { name: /^Ngày \d+/ });
}
const READING_IMAGE =
	"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp";
const SAMPLE_WEBP_FIXTURE = resolve(
	import.meta.dirname,
	"../../../packages/ui/src/assets/study-pack-images/first-step-gt2/b03-italys-new-high-speed-train-line.webp",
);

function createValidMp3Buffer(byteLength = 640): Buffer {
	const buf = Buffer.alloc(byteLength, 0);
	// MPEG-1 Layer 3 frame sync header (0xFF 0xFB 0x90 0x00 -> matchesLibraryAudioMagic)
	buf[0] = 0xff;
	buf[1] = 0xfb;
	buf[2] = 0x90;
	buf[3] = 0x00;
	return buf;
}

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
					typeof el.className === "string" ? el.className.slice(0, 50) : "";
				culprits.push(
					`${tag}(r=${Math.round(rect.right)},w=${Math.round(rect.width)},cls=${cls})`,
				);
				if (culprits.length >= 6) break;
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

test.describe("Admin Self Study Plan full edit & R2 audio (#1264)", () => {
	test.setTimeout(120_000);

	test("admin edits pack schedule + reading exercise + listening R2 audio/shadowing, preserves assigned class schedule, propagates content safely, and passes 3-viewport QA", async ({
		browser,
		request,
	}) => {
		const runToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
		const readingTitle = `Reading Ocean (${runToken})`;
		const updatedReadingTitle = `Reading Ocean Updated (${runToken})`;
		const listeningTitle = `Shadowing Greeting (${runToken})`;
		const grammarTitle = `Grammar Past Tense (${runToken})`;
		const createdListeningTitle = `Dialog Listening R2 (${runToken})`;
		const packTitle = `E2E Edit Pack (${runToken})`;
		const updatedPackTitle = `E2E Pack Edited (${runToken})`;

		await ensureAdminAccount(request);

		const setupAdminContext = await browser.newContext({ baseURL: LMS_ORIGIN });
		const page = await setupAdminContext.newPage();

		let readingExId = "";
		let listeningExId = "";
		let grammarExId = "";
		let createdExId = "";
		let isolatedPackId = "";

		try {
			await adminSignInViaUi(page);

			const rRes = await page.request.post(
				`${API_ORIGIN}/api/admin/library/exercises`,
				{
					headers: { Origin: LMS_ORIGIN },
					data: {
						skill: "reading",
						part: "p1",
						type: "tfng",
						title: readingTitle,
						band: "6.5",
						level: "IELTS Foundation",
						intro: "<p>Answer TRUE / FALSE / NOT GIVEN.</p>",
						passage:
							"<p>Coral reefs support nearly a quarter of all marine species across shallow tropical seas.</p>",
						imageUrl: READING_IMAGE,
						questions: [
							{
								stem: "Coral reefs support diverse marine species.",
								opts: null,
								answer: "TRUE",
								alts: "",
								explanation: "<p>Stated in paragraph 1.</p>",
							},
						],
						status: "ready",
					},
				},
			);
			expect(rRes.status()).toBe(201);
			readingExId = ((await rRes.json()) as { exercise: { id: string } })
				.exercise.id;

			const lRes = await page.request.post(
				`${API_ORIGIN}/api/admin/library/exercises`,
				{
					headers: { Origin: LMS_ORIGIN },
					data: {
						skill: "listening",
						part: "s1",
						type: "shadowing",
						title: listeningTitle,
						band: "5.5",
						level: "IELTS Foundation",
						intro: "<p>Listen and repeat each line aloud.</p>",
						transcript: "<p>Good morning everyone.</p>",
						audioUrl: "https://www.listenaminute.com/b/birds.mp3",
						questions: [
							{
								stem: "Good morning everyone.",
								translation: "Chào buổi sáng mọi người.",
								opts: null,
								answer: "PASS",
								alts: "",
								type: "shadowing",
							},
						],
						status: "ready",
					},
				},
			);
			expect(lRes.status()).toBe(201);
			listeningExId = ((await lRes.json()) as { exercise: { id: string } })
				.exercise.id;

			const gRes = await page.request.post(
				`${API_ORIGIN}/api/admin/library/exercises`,
				{
					headers: { Origin: LMS_ORIGIN },
					data: {
						skill: "grammar",
						part: "g1",
						type: "gap",
						title: grammarTitle,
						band: "6.0",
						level: "IELTS Foundation",
						questions: [
							{
								stem: "They ____ the library yesterday.",
								opts: null,
								answer: "visited",
								alts: "",
							},
						],
						status: "ready",
					},
				},
			);
			expect(gRes.status()).toBe(201);
			grammarExId = ((await gRes.json()) as { exercise: { id: string } })
				.exercise.id;

			const pRes = await page.request.post(
				`${API_ORIGIN}/api/admin/library/packs`,
				{
					headers: { Origin: LMS_ORIGIN },
					data: {
						title: packTitle,
						description: "Initial pack description",
						level: "IELTS Foundation",
						status: "ready",
						items: [
							{
								dayIndex: 1,
								sourceKind: "library_exercise",
								sourceId: readingExId,
								note: "Day 1 reading",
							},
							{
								dayIndex: 1,
								sourceKind: "library_exercise",
								sourceId: listeningExId,
								note: "Day 1 listening",
							},
						],
					},
				},
			);
			expect(pRes.status()).toBe(201);
			isolatedPackId = ((await pRes.json()) as { pack: { id: string } }).pack
				.id;

			// Teacher A assigns pack BEFORE admin edits schedule/content
			const teacherACtx = await browser.newContext({ baseURL: WEB_ORIGIN });
			const teacherAPage = await teacherACtx.newPage();
			let classAId = "";
			try {
				const teacherAEmail = await signUpViaApi(teacherAPage, {
					name: "Thầy Pack Edit A",
				});
				const orgA = await orgIdForTeacherEmail(teacherAEmail);
				const fixtureA = await seedQuizFixture({
					orgId: orgA,
					orgName: "unused",
					className: `Lớp A PackEdit ${runToken}`,
					studentName: "Học Viên A",
					studentEmail: `student.a.${runToken}@test.local`,
					prompts: [],
				});
				classAId = fixtureA.classId;
				const assignARes = await teacherAPage.request.post(
					`${API_ORIGIN}/api/classes/${classAId}/study-packs`,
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
				expect([200, 201]).toContain(assignARes.status());

				// Navigate /library/packs -> /library/packs/$packId via UI
				await page.goto(`${ADMIN_BASE_URL}/library/packs`);
				const editPackLink = page.locator(
					`a[href="/platform/library/packs/${isolatedPackId}"], a[href="/library/packs/${isolatedPackId}"]`,
				);
				await expect(editPackLink).toBeVisible();
				await editPackLink.click();
				await expect(page).toHaveURL(
					new RegExp(`${ADMIN_BASE_URL}/library/packs/${isolatedPackId}$`),
				);

				// Edit pack metadata, move Listening to Day 2, add Grammar exercise to Day 2, and save pack
				await page.locator("#pack-meta-title").fill(updatedPackTitle);
				await page
					.locator("#pack-meta-description")
					.fill("Updated pack schedule for new classes");

				const listeningDayInput = page.getByLabel(
					`Ngày của "${listeningTitle}"`,
				);
				await listeningDayInput.fill("2");
				await listeningDayInput.press("Enter");

				await page
					.getByLabel(`Ghi chú cho "${listeningTitle}"`)
					.fill("Luyện shadowing ngày 2");

				await page.locator("#pack-add-day").fill("2");
				await page.locator("#pack-add-exercise").selectOption(grammarExId);
				await page
					.getByRole("button", { name: "Thêm vào lịch buổi học" })
					.click();

				const savePackResPromise = page.waitForResponse(
					(r) =>
						r.url().includes(`/api/admin/library/packs/${isolatedPackId}`) &&
						r.request().method() === "PUT",
				);
				await page.getByRole("button", { name: "Lưu bộ đề" }).click();
				expect((await savePackResPromise).status()).toBe(200);
				await expect(
					page.getByRole("heading", { name: updatedPackTitle }),
				).toBeVisible();

				// Verify Class A kept Day 1 only (2 assignments) while Class B gets new 3-item schedule
				const classAListRes = await teacherAPage.request.get(
					`${API_ORIGIN}/api/classes/${classAId}/study-packs`,
					{ headers: { Origin: WEB_ORIGIN } },
				);
				expect(classAListRes.status()).toBe(200);
				const classAJson = (await classAListRes.json()) as {
					packs: Array<{ assignments: Array<{ title: string }> }>;
				};
				expect(classAJson.packs[0]?.assignments).toHaveLength(2);
			} finally {
				await teacherACtx.close();
			}

			// Select Reading exercise -> edit title (dirty) -> upload Reading illustration -> assert dirty title preserved -> save & check propagation
			await packItemSelectButton(page, readingExId).click();
			const exTitleInput = page.getByPlaceholder(
				"Ví dụ: Passage 1 — Marine Biology",
			);
			await exTitleInput.fill(updatedReadingTitle);

			const uploadImgPromise = page.waitForResponse(
				(r) =>
					r
						.url()
						.endsWith(`/api/admin/library/exercises/${readingExId}/image`) &&
					r.request().method() === "PUT",
			);
			await page
				.locator('input[type="file"][accept*="image"]')
				.setInputFiles(SAMPLE_WEBP_FIXTURE);
			expect((await uploadImgPromise).status()).toBe(200);
			// Mid-edit preservation: dirty title MUST stay after inline image cache update!
			await expect(exTitleInput).toHaveValue(updatedReadingTitle);

			let capturedReadingPutBody: Record<string, unknown> | null = null;
			const saveReadingPromise = page.waitForResponse(async (r) => {
				if (
					r.url().endsWith(`/api/admin/library/exercises/${readingExId}`) &&
					r.request().method() === "PUT"
				) {
					capturedReadingPutBody = r.request().postDataJSON() as Record<
						string,
						unknown
					>;
					return true;
				}
				return false;
			});
			await page.getByRole("button", { name: "Lưu bài tập" }).click();
			expect((await saveReadingPromise).status()).toBe(200);
			expect(capturedReadingPutBody).not.toBeNull();
			expect("imageUrl" in (capturedReadingPutBody ?? {})).toBe(false);
			await expect(
				page.getByText(/Đã lưu bài tập · đã đồng bộ [1-9]\d* bài đã giao/),
			).toBeVisible();

			// Teacher B assigns updated pack AFTER edit -> receives 3 assignments across Day 1 & Day 2
			const teacherBCtx = await browser.newContext({ baseURL: WEB_ORIGIN });
			const teacherBPage = await teacherBCtx.newPage();
			try {
				const teacherBEmail = await signUpViaApi(teacherBPage, {
					name: "Cô Pack Edit B",
				});
				const orgB = await orgIdForTeacherEmail(teacherBEmail);
				const fixtureB = await seedQuizFixture({
					orgId: orgB,
					orgName: "unused",
					className: `Lớp B PackEdit ${runToken}`,
					studentName: "Học Viên B",
					studentEmail: `student.b.${runToken}@test.local`,
					prompts: [],
				});
				const assignBRes = await teacherBPage.request.post(
					`${API_ORIGIN}/api/classes/${fixtureB.classId}/study-packs`,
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
				expect([200, 201]).toContain(assignBRes.status());
				const listB = await teacherBPage.request.get(
					`${API_ORIGIN}/api/classes/${fixtureB.classId}/study-packs`,
					{ headers: { Origin: WEB_ORIGIN } },
				);
				expect(listB.status()).toBe(200);
				const listBJson = (await listB.json()) as {
					packs: Array<{
						assignments: Array<{ title: string; dayIndex: number }>;
					}>;
				};
				expect(listBJson.packs[0]?.assignments).toHaveLength(3);
				expect(
					listBJson.packs[0]?.assignments.some(
						(a) => a.title === updatedReadingTitle,
					),
				).toBe(true);
			} finally {
				await teacherBCtx.close();
			}

			// Select Listening shadowing -> verify ready delete lock, upload R2 MP3, edit translation, save & reload
			await packItemSelectButton(page, listeningExId).click();
			await expect(
				page.getByRole("button", { name: "Xoá audio" }),
			).toBeDisabled();

			const audioUploadPromise = page.waitForResponse(
				(r) =>
					r
						.url()
						.endsWith(`/api/admin/library/exercises/${listeningExId}/audio`) &&
					r.request().method() === "PUT",
			);
			await page.locator('input[type="file"][accept*="audio"]').setInputFiles({
				name: "shadowing-clip.mp3",
				mimeType: "audio/mpeg",
				buffer: createValidMp3Buffer(640),
			});
			expect((await audioUploadPromise).status()).toBe(200);

			await expect(page.getByText("R2 (Đã tải lên)")).toBeVisible();
			await expect(
				page.getByLabel("Hoặc link audio ngoài (HTTPS MP3 allowlist)"),
			).toHaveValue("");

			const audioSrc = await page.locator("audio").getAttribute("src");
			expect(audioSrc).toContain(
				`/api/admin/library/exercises/${listeningExId}/audio`,
			);
			if (audioSrc) {
				const audioStreamRes = await page.request.get(audioSrc);
				expect(audioStreamRes.status()).toBe(200);
			}

			await page
				.locator("#shadowing-translation-0")
				.fill("Chào buổi sáng cả lớp.");
			const saveShadowResPromise = page.waitForResponse(
				(r) =>
					r.url().endsWith(`/api/admin/library/exercises/${listeningExId}`) &&
					r.request().method() === "PUT",
			);
			await page.getByRole("button", { name: "Lưu bài tập" }).click();
			expect((await saveShadowResPromise).status()).toBe(200);

			// Create a new Listening R2 exercise via "Tạo bài tập mới" dialog (3-step create) & auto-attach to pack
			await page.getByRole("button", { name: "Tạo bài tập mới" }).click();
			const createDialog = page.getByRole("dialog");
			await expect(createDialog).toBeVisible();
			await createDialog
				.getByPlaceholder("Ví dụ: Passage 1 — Marine Biology")
				.fill(createdListeningTitle);
			const dialogSkillSelect = createDialog
				.locator("select")
				.filter({ has: page.locator('option[value="listening"]') })
				.first();
			await dialogSkillSelect.selectOption("listening");
			const dialogTypeSelect = createDialog
				.locator("select")
				.filter({ has: page.locator('option[value="shadowing"]') })
				.first();
			await dialogTypeSelect.selectOption("shadowing");
			await createDialog
				.locator("#shadowing-stem-0")
				.fill("Let us practice intonation together.");
			await createDialog
				.locator('input[type="file"][accept*="audio"]')
				.setInputFiles({
					name: "new-r2-clip.mp3",
					mimeType: "audio/mpeg",
					buffer: createValidMp3Buffer(640),
				});

			const createStep1Promise = page.waitForResponse(
				(r) =>
					r.url().endsWith("/api/admin/library/exercises") &&
					r.request().method() === "POST",
			);
			await createDialog.getByRole("button", { name: "Tạo bài tập" }).click();
			const createStep1Res = await createStep1Promise;
			expect(createStep1Res.status()).toBe(201);
			createdExId = (
				(await createStep1Res.json()) as { exercise: { id: string } }
			).exercise.id;
			await expect(createDialog).toHaveCount(0, { timeout: 10_000 });
			await expect(packItemSelectButton(page, createdExId)).toBeVisible();

			// Persist the newly attached exercise in pack & reload
			const savePackWithNewPromise = page.waitForResponse(
				(r) =>
					r.url().includes(`/api/admin/library/packs/${isolatedPackId}`) &&
					r.request().method() === "PUT",
			);
			await page.getByRole("button", { name: "Lưu bộ đề" }).click();
			expect((await savePackWithNewPromise).status()).toBe(200);

			// Reload and assert Reading update + Listening R2 + shadowing translation persisted
			await page.reload();
			await expect(
				page.getByRole("heading", { name: updatedPackTitle }),
			).toBeVisible();
			await expect(packItemSelectButton(page, readingExId)).toContainText(
				updatedReadingTitle,
			);
			await packItemSelectButton(page, listeningExId).click();
			await expect(page.getByText("R2 (Đã tải lên)")).toBeVisible();
			await expect(page.locator("#shadowing-translation-0")).toHaveValue(
				"Chào buổi sáng cả lớp.",
			);

			// Keyboard focus & 3-viewport + Light/Dark POT screenshots
			await page.locator("#pack-meta-title").focus();
			await expect(page.locator("#pack-meta-title")).toBeFocused();
			await page.getByRole("button", { name: "Lưu bộ đề" }).focus();
			await expect(
				page.getByRole("button", { name: "Lưu bộ đề" }),
			).toBeFocused();

			if (CAPTURE_POT) {
				mkdirSync(REPORT_DIR, { recursive: true });
				await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, {
					timeout: 10_000,
				});
			}

			const scrollTop = async () => {
				await page.evaluate(() => window.scrollTo(0, 0));
			};

			await assertNoHorizontalOverflow(page, 1440, 900);
			await scrollTop();
			if (CAPTURE_POT) {
				await page.screenshot({
					path: resolve(REPORT_DIR, "1264-admin-pack-edit-desktop-light.png"),
					fullPage: false,
					animations: "disabled",
				});
			}

			await page.evaluate(() => {
				document.documentElement.classList.add("dark");
			});
			await assertNoHorizontalOverflow(page, 1440, 900);
			await scrollTop();
			if (CAPTURE_POT) {
				await page.screenshot({
					path: resolve(REPORT_DIR, "1264-admin-pack-edit-desktop-dark.png"),
					fullPage: false,
					animations: "disabled",
				});
			}
			await page.evaluate(() => {
				document.documentElement.classList.remove("dark");
			});

			await assertNoHorizontalOverflow(page, 768, 1024);
			await scrollTop();
			if (CAPTURE_POT) {
				await page.screenshot({
					path: resolve(REPORT_DIR, "1264-admin-pack-edit-tablet-light.png"),
					fullPage: false,
					animations: "disabled",
				});
			}

			await assertNoHorizontalOverflow(page, 375, 812);
			await scrollTop();
			if (CAPTURE_POT) {
				await page.screenshot({
					path: resolve(REPORT_DIR, "1264-admin-pack-edit-mobile-light.png"),
					fullPage: false,
					animations: "disabled",
				});
			}
		} finally {
			if (isolatedPackId) {
				await page.request
					.delete(`${API_ORIGIN}/api/admin/library/packs/${isolatedPackId}`, {
						headers: { Origin: LMS_ORIGIN },
					})
					.catch(() => {});
			}
			for (const exId of [
				readingExId,
				listeningExId,
				grammarExId,
				createdExId,
			]) {
				if (!exId) continue;
				await page.request
					.delete(`${API_ORIGIN}/api/admin/library/exercises/${exId}`, {
						headers: { Origin: LMS_ORIGIN },
					})
					.catch(() => {});
			}
			await setupAdminContext.close();
		}
	});
});
